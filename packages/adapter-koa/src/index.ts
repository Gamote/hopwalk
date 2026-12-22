import { type NodeRequestLike, nodeInput } from "@hopwalk/adapter-node";
import {
  type AccessRefusedError,
  type AllowOnlyOptions,
  type AnyProxy,
  createAdapter,
  type Hopwalk,
  type HopwalkInput,
  type IpRanges,
  type ResultOfTypes,
} from "hopwalk";

/** Koa's context, by the members the adapter reads. Typed structurally, so it fits an app's own state. */
export interface KoaContextLike {
  /** Node's request. */
  readonly req: NodeRequestLike;
  /** Koa's request. */
  readonly request: object;
  /** The app, whose settings the adapter warns about. */
  readonly app: object;
}

type KoaCompatible<Req> = unknown extends Req
  ? unknown
  : Req extends KoaContextLike
    ? unknown
    : {
        readonly problem: "hopwalk (koa adapter): the settings declare a request type that Koa does not pass; declare requestType<Context>()";
      };

export interface KoaAdapterOptions {
  /** Called when the request arrives, with Koa's context; default `nodeInput(ctx.req)`. A throw from it gives the unreadable input. */
  readonly input?: ((ctx: KoaContextLike) => HopwalkInput) | undefined;
}

/** A Koa middleware for `app.use`, with `resolve` for a request's result, and more for lists of addresses. */
export interface KoaAdapter<Proxies extends readonly AnyProxy[]> {
  (ctx: KoaContextLike, next: () => Promise<void>): Promise<void>;
  /** The result for this request: resolved on the first call and the same after; never throws. */
  resolve(ctx: KoaContextLike): ResultOfTypes<Proxies>;
  /**
   * A middleware that lets in only visitors with an address in the list, and ends every other request with
   * `AccessRefusedError`, a 403. It goes before what it protects. The address has to be `STRONG`, whatever the
   * settings say, unless the options say `WEAK`. When the settings can't give a `STRONG` one, this throws, so
   * the app doesn't start.
   */
  allowOnly(
    ranges: readonly (string | IpRanges)[] | IpRanges,
    options?: AllowOnlyOptions,
  ): (ctx: KoaContextLike, next: () => Promise<void>) => Promise<void>;
  /**
   * A middleware that refuses visitors with an address in the list in the same way, and also every request
   * without a visitor, such as a health check. A `WEAK` address is enough.
   */
  allowAllExcept(
    ranges: readonly (string | IpRanges)[] | IpRanges,
  ): (ctx: KoaContextLike, next: () => Promise<void>) => Promise<void>;
}

/** Koa's requests whose `protocol` is an adapter's answer. */
const withProtocol = new WeakSet<object>();

/** Whether Koa's `proxy` is on, and whether its `maxIpsCount` limits which entry of the header it takes. */
function proxySetting(ctx: KoaContextLike): { trusts: boolean; counts: boolean } {
  const { proxy, maxIpsCount } = ctx.app as { proxy?: unknown; maxIpsCount?: unknown };
  return { trusts: Boolean(proxy), counts: Number(maxIpsCount) > 0 };
}

/**
 * The Koa middleware: `const hopwalkKoa = koaAdapter(hopwalk)`, `app.use(hopwalkKoa)` before every other
 * middleware, then `hopwalkKoa.resolve(ctx)` where the app needs it. It captures the input when each request
 * arrives, before the client can leave. `resolve(ctx)` builds the input late, and warns once, for a request
 * the middleware did not see. `ctx.protocol`, and with it `ctx.secure`, `ctx.href` and the cookies, say what
 * the visitor used, and stay Koa's or the app's own where hopwalk doesn't know it; after two adapters they
 * are the first one's. With a declared `requestType`, Koa's context is passed as `input.request`. On the
 * first request it warns when Koa's `proxy` is on, since the client can then choose what `ctx.ip` says.
 */
export function koaAdapter<Proxies extends readonly AnyProxy[], Req>(
  hopwalk: Hopwalk<Proxies, Req> & KoaCompatible<Req>,
  options?: KoaAdapterOptions,
): KoaAdapter<Proxies> {
  const adapter = createAdapter(hopwalk as Hopwalk<Proxies>, {
    name: "koa",
    input: options?.input ?? ((ctx: KoaContextLike) => nodeInput(ctx.req)),
    trustsEveryProxy: (ctx) => {
      const { trusts, counts } = proxySetting(ctx);
      return trusts && !counts;
    },
    countsProxies: (ctx) => {
      const { trusts, counts } = proxySetting(ctx);
      return trusts && counts;
    },
  });
  const middleware = (ctx: KoaContextLike, next: () => Promise<void>) => {
    adapter.capture(ctx);
    const { request } = ctx;
    // From the first adapter only: a session reads it after the route, and it must not change until then.
    if (!withProtocol.has(request)) {
      withProtocol.add(request);
      const own = Object.getOwnPropertyDescriptor(request, "protocol");
      const before = own
        ? Object.defineProperty({}, "protocol", own)
        : Object.getPrototypeOf(request);
      // Leaves one of the app's own that can't be replaced, where Object.defineProperty would throw.
      Reflect.defineProperty(request, "protocol", {
        configurable: true,
        get: () => adapter.resolve(ctx).protocol ?? Reflect.get(before, "protocol", request),
      });
    }
    return next();
  };
  const guard =
    (refuse: (ctx: KoaContextLike) => AccessRefusedError | undefined) =>
    async (ctx: KoaContextLike, next: () => Promise<void>) => {
      const refused = refuse(ctx);
      if (refused) throw refused;
      await next();
    };
  return Object.assign(middleware, {
    resolve: (ctx: KoaContextLike) => adapter.resolve(ctx),
    allowOnly: (...list: Parameters<typeof adapter.allowOnly>) => guard(adapter.allowOnly(...list)),
    allowAllExcept: (...list: Parameters<typeof adapter.allowAllExcept>) =>
      guard(adapter.allowAllExcept(...list)),
  });
}
