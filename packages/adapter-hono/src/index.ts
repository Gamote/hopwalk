import { type NodeRequestLike, nodeInput } from "@hopwalk/adapter-node";
import type { MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import {
  type AccessRefusedError,
  type AllowOnlyOptions,
  type AnyProxy,
  ConnectionKind,
  createAdapter,
  type HeaderSource,
  type Hopwalk,
  type HopwalkInput,
  type IpRanges,
  type ResultOfTypes,
  unreadableInput,
} from "hopwalk";

/** Hono's context, by the members the adapter reads. Typed structurally, so it fits an app's own bindings. */
export interface HonoContextLike {
  /** What the app passed to `app.fetch` as the second argument. */
  readonly env: unknown;
  readonly req: { readonly raw: { readonly headers: HeaderSource; readonly url?: string } };
}

type HonoCompatible<Req> = unknown extends Req
  ? unknown
  : Req extends HonoContextLike
    ? unknown
    : {
        readonly problem: "hopwalk (hono adapter): the settings declare a request type that Hono does not pass; declare requestType<Context>()";
      };

/** A Hono middleware for `app.use`, or for a route in front of its handler. */
export type HonoMiddleware = (
  c: HonoContextLike,
  next: () => Promise<void>,
) => ReturnType<MiddlewareHandler>;

export interface HonoAdapterOptions {
  /**
   * Called when the request arrives, with Hono's context. Without it, the connection comes from Node, Bun or
   * Deno. A throw from it gives the unreadable input.
   */
  readonly input?: ((c: HonoContextLike) => HopwalkInput) | undefined;
}

/** A Hono middleware for `app.use`, with `resolve` for a request's result, and more for lists of addresses. */
export interface HonoAdapter<Proxies extends readonly AnyProxy[]> extends HonoMiddleware {
  /** The result for this request: resolved on the first call and the same after; never throws. */
  resolve(c: HonoContextLike): ResultOfTypes<Proxies>;
  /**
   * A middleware that lets in only visitors with an address in the list, and ends every other request with
   * Hono's `HTTPException`, a 403 whose `cause` is the `AccessRefusedError`. It goes before the routes that it
   * protects. The address has to be `STRONG`, whatever the settings say, unless the options say `WEAK`. When
   * the settings can't give a `STRONG` one, this throws, so the app doesn't start.
   */
  allowOnly(
    ranges: readonly (string | IpRanges)[] | IpRanges,
    options?: AllowOnlyOptions,
  ): HonoMiddleware;
  /**
   * A middleware that refuses visitors with an address in the list in the same way, and also every request
   * without a visitor, such as a health check. A `WEAK` address is enough.
   */
  allowAllExcept(ranges: readonly (string | IpRanges)[] | IpRanges): HonoMiddleware;
}

/** The server that `Bun.serve` passes to `fetch`, by the members the adapter reads. */
interface BunServerLike {
  requestIP(request: object): { readonly address: string } | null;
  readonly url: { readonly protocol: string };
}

/** What `Deno.serve` passes to `fetch` about the connection. */
interface DenoServeInfoLike {
  readonly remoteAddr: { readonly transport: string; readonly hostname?: string };
}

/**
 * The Hono middleware: `const hopwalkHono = honoAdapter(hopwalk)`, `app.use(hopwalkHono)` before the routes
 * and before any other middleware, then `hopwalkHono.resolve(c)` in a route. It captures the input when each
 * request arrives, before the visitor can leave. `resolve(c)` builds the input late, and warns once, for a
 * request the middleware did not see. It reads the connection on Node with `@hono/node-server`, on Bun and on
 * Deno, and needs the option `input` anywhere else. With a declared `requestType`, Hono's context is passed as
 * `input.request`.
 */
export function honoAdapter<Proxies extends readonly AnyProxy[], Req>(
  hopwalk: Hopwalk<Proxies, Req> & HonoCompatible<Req>,
  options?: HonoAdapterOptions,
): HonoAdapter<Proxies> {
  const adapter = createAdapter(hopwalk as Hopwalk<Proxies>, {
    name: "hono",
    input: options?.input ?? honoInput,
  });
  const middleware: HonoMiddleware = (c, next) => {
    adapter.capture(c);
    return next();
  };
  const guard =
    (refuse: (c: HonoContextLike) => AccessRefusedError | undefined): HonoMiddleware =>
    async (c, next) => {
      const refused = refuse(c);
      // Hono answers with a 500 when an error isn't its own.
      if (refused) throw new HTTPException(403, { message: refused.message, cause: refused });
      await next();
    };
  return Object.assign(middleware, {
    resolve: (c: HonoContextLike) => adapter.resolve(c),
    allowOnly: (...list: Parameters<typeof adapter.allowOnly>) => guard(adapter.allowOnly(...list)),
    allowAllExcept: (...list: Parameters<typeof adapter.allowAllExcept>) =>
      guard(adapter.allowAllExcept(...list)),
  });
}

function honoInput(c: HonoContextLike): HopwalkInput {
  if ((c as Partial<HonoContextLike>).req?.raw === undefined) return unreadableInput(); // not the context
  const server = serverUnderHono(c.env);
  if ("incoming" in server) return nodeInput(server.incoming as NodeRequestLike);
  if ("requestIP" in server) return bunInput(c.req.raw, server as BunServerLike);
  if ("remoteAddr" in server) return denoInput(c.req.raw, server as DenoServeInfoLike);
  throw new TypeError(
    "Hono was given no connection. Pass on the second argument of fetch, as in app.fetch(request, env), or give the adapter an input for your platform",
  );
}

/** Some apps pass the server as `{ server }`, a form that Hono's own helpers read too. */
function serverUnderHono(env: unknown): object {
  if (typeof env !== "object" || env === null) return {};
  const server = "server" in env ? env.server : env;
  return typeof server === "object" && server !== null ? server : {};
}

function bunInput(request: HonoContextLike["req"]["raw"], server: BunServerLike): HopwalkInput {
  const { headers } = request;
  const { protocol } = server.url;
  if (protocol === "unix:") return { connection: { kind: ConnectionKind.UNIX_SOCKET }, headers };
  const address = server.requestIP(request)?.address;
  return {
    connection: { kind: ConnectionKind.TCP, address },
    headers,
    protocol: protocol === "https:" ? "https" : "http",
  };
}

function denoInput(request: HonoContextLike["req"]["raw"], info: DenoServeInfoLike): HopwalkInput {
  const headers = withHost(request);
  const { transport, hostname } = info.remoteAddr;
  if (transport === "unix") return { connection: { kind: ConnectionKind.UNIX_SOCKET }, headers };
  if (transport !== "tcp") return unreadableInput();
  // Without a protocol: Deno tells it only in request.url, where a visitor can write it.
  return { connection: { kind: ConnectionKind.TCP, address: hostname }, headers };
}

/**
 * For a request over HTTP/2, Deno gives the name of the site only in its address. A visitor can send `Host` as
 * well, and then two that differ are both given. Over HTTP/1, Deno copies `Host` into the address.
 */
function withHost({ headers, url = "" }: HonoContextLike["req"]["raw"]): HeaderSource {
  return {
    get(name: string): string | null {
      const value = headers.get(name);
      if (name.toLowerCase() !== "host") return value;
      const inAddress = /^https?:\/\/(?:[^/?#]*@)?([^/?#]+)/i.exec(url)?.[1] ?? null;
      const names = new Set([inAddress, value].filter((host) => host !== null));
      return names.size === 0 ? null : [...names].join(", ");
    },
  };
}
