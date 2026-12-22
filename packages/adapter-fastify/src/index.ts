import { type NodeRequestLike, nodeInput } from "@hopwalk/adapter-node";
import {
  type AllowOnlyOptions,
  type AnyProxy,
  createAdapter,
  type Hopwalk,
  type HopwalkInput,
  type IpRanges,
  type ResultOfTypes,
} from "hopwalk";

/** Fastify's request, by its raw Node request. Typed structurally, so no Fastify types are needed. */
export interface FastifyRequestLike {
  readonly raw: NodeRequestLike;
}
/** Fastify's instance, by the one method the plugin uses. */
export interface FastifyLike {
  addHook(
    name: "onRequest",
    hook: (request: FastifyRequestLike, reply: unknown, done: (error?: Error) => void) => void,
  ): unknown;
}

export type FastifyAdapterRequest<Req> = unknown extends Req
  ? FastifyRequestLike
  : Req & FastifyRequestLike;

type FastifyCompatible<Req> = unknown extends Req
  ? unknown
  : Req extends FastifyRequestLike
    ? unknown
    : {
        readonly problem: "hopwalk (fastify adapter): the settings declare a request type that Fastify does not pass; declare requestType<FastifyRequest>()";
      };

export interface FastifyAdapterOptions {
  /** Called when the request arrives, with `request.raw`; default `nodeInput`. A throw from it gives the unreadable input. */
  readonly input?: ((req: NodeRequestLike) => HopwalkInput) | undefined;
}

/** A Fastify plugin for `register`, with `resolve` for a request's result, and hooks for lists of addresses. */
export interface FastifyAdapter<Proxies extends readonly AnyProxy[], Req> {
  (instance: FastifyLike, options: unknown, done: (error?: Error) => void): void;
  /** The result for this request: resolved on the first call and the same after; never throws. */
  resolve(request: FastifyAdapterRequest<Req>): ResultOfTypes<Proxies>;
  /**
   * An `onRequest` hook that lets in only visitors with an address in the list, and ends every other request
   * with `AccessRefusedError`, a 403. The address has to be `STRONG`, whatever the settings say, unless the
   * options say `WEAK`. When the settings can't give a `STRONG` one, this throws, so the app doesn't start.
   */
  allowOnly(
    ranges: readonly (string | IpRanges)[] | IpRanges,
    options?: AllowOnlyOptions,
  ): (request: FastifyRequestLike, reply: unknown, done: (error?: Error) => void) => void;
  /**
   * An `onRequest` hook that refuses visitors with an address in the list in the same way, and also every
   * request without a visitor, such as a health check. A `WEAK` address is enough.
   */
  allowAllExcept(
    ranges: readonly (string | IpRanges)[] | IpRanges,
  ): (request: FastifyRequestLike, reply: unknown, done: (error?: Error) => void) => void;
}

// Fastify reads this symbol to apply a plugin to the instance that registers it rather than to a
// child scope of its own, so that the hook runs for every route, those of child scopes included.
const SKIP_OVERRIDE = Symbol.for("skip-override");

/** What the app set as Fastify's `trustProxy`. */
function trustProxySetting(app: FastifyLike): unknown {
  // Fastify leaves it out of its public `initialConfig`; its options sit under a symbol.
  const optionsKey = Object.getOwnPropertySymbols(app).find(
    (key) => key.description === "fastify.options",
  );
  if (optionsKey === undefined) return undefined;
  const options = (app as unknown as Record<symbol, { trustProxy?: unknown } | undefined>)[
    optionsKey
  ];
  return options?.trustProxy;
}

/**
 * The Fastify plugin: `const hopwalkFastify = fastifyAdapter(hopwalk)`, `await
 * fastify.register(hopwalkFastify)` before the routes, then `hopwalkFastify.resolve(request)` in a
 * route or a hook. It adds an `onRequest` hook to the instance that registers it, outside
 * encapsulation, so routes in child scopes are covered too; a request the hook did not see is built
 * late, with one warning. `request.protocol` says what the visitor used, `"http"` or `"https"`, and stays
 * Fastify's own where hopwalk doesn't know it. With a declared `requestType`, Fastify's request is passed as
 * `input.request`. On the first request it warns when Fastify trusts every proxy, or is given a number
 * of them.
 */
export function fastifyAdapter<Proxies extends readonly AnyProxy[], Req>(
  hopwalk: Hopwalk<Proxies, Req> & FastifyCompatible<Req>,
  options?: FastifyAdapterOptions,
): FastifyAdapter<Proxies, Req> {
  const input = options?.input ?? nodeInput;
  let registeredOn: FastifyLike | undefined;
  const adapter = createAdapter(hopwalk as Hopwalk<Proxies>, {
    name: "fastify",
    input: (request: FastifyRequestLike) => input(request.raw),
    trustsEveryProxy: () => {
      if (registeredOn === undefined) return undefined;
      const setting = trustProxySetting(registeredOn);
      return setting === true || typeof setting === "function";
    },
    countsProxies: () => {
      if (registeredOn === undefined) return undefined;
      const setting = trustProxySetting(registeredOn);
      return typeof setting === "number" && setting > 0;
    },
  });
  const plugin = (instance: FastifyLike, _options: unknown, done: (error?: Error) => void) => {
    registeredOn = instance;
    instance.addHook("onRequest", (request, _reply, next) => {
      adapter.capture(request);
      const own = Object.getOwnPropertyDescriptor(request, "protocol");
      const before = own
        ? Object.defineProperty({}, "protocol", own)
        : Object.getPrototypeOf(request);
      // On each request, because Fastify refuses a decorator of this name when `trustProxy` is on. It
      // leaves one of the app's own that can't be replaced, where Object.defineProperty would throw.
      Reflect.defineProperty(request, "protocol", {
        configurable: true,
        get: () => adapter.resolve(request).protocol ?? Reflect.get(before, "protocol", request),
      });
      next();
    });
    done();
  };
  const hook =
    (refuse: (request: FastifyRequestLike) => Error | undefined) =>
    (request: FastifyRequestLike, _reply: unknown, done: (error?: Error) => void) =>
      done(refuse(request));
  return Object.assign(plugin, {
    resolve: (request: FastifyAdapterRequest<Req>) => adapter.resolve(request),
    allowOnly: (...list: Parameters<typeof adapter.allowOnly>) => hook(adapter.allowOnly(...list)),
    allowAllExcept: (...list: Parameters<typeof adapter.allowAllExcept>) =>
      hook(adapter.allowAllExcept(...list)),
    [SKIP_OVERRIDE]: true,
  });
}
