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

/** The request the adapter passes on: Express's, typed by the settings' `requestType` when there is one. */
export type ExpressAdapterRequest<Req> = unknown extends Req
  ? NodeRequestLike
  : Req & NodeRequestLike;

type ExpressCompatible<Req> = unknown extends Req
  ? unknown
  : Req extends NodeRequestLike
    ? unknown
    : {
        readonly problem: "hopwalk (express adapter): the settings declare a request type that Express does not pass; declare requestType<express.Request>()";
      };

export interface ExpressAdapterOptions<Req> {
  /** Called when the request arrives, with Express's request; default `nodeInput`. A throw from it gives the unreadable input. */
  readonly input?: ((req: ExpressAdapterRequest<Req>) => HopwalkInput) | undefined;
}

/** An Express middleware for `app.use`, with `resolve` for a request's result, and more for lists of addresses. */
export interface ExpressAdapter<Proxies extends readonly AnyProxy[], Req> {
  (req: NodeRequestLike, res: unknown, next: (error?: unknown) => void): void;
  /** The result for this request: resolved on the first call and the same after; never throws. */
  resolve(req: ExpressAdapterRequest<Req>): ResultOfTypes<Proxies>;
  /**
   * A middleware that lets in only visitors with an address in the list, and ends every other request with
   * `AccessRefusedError`, a 403. It goes before the routes that it protects. The address has to be `STRONG`,
   * whatever the settings say, unless the options say `WEAK`. When the settings can't give a `STRONG` one,
   * this throws, so the app doesn't start.
   */
  allowOnly(
    ranges: readonly (string | IpRanges)[] | IpRanges,
    options?: AllowOnlyOptions,
  ): (req: NodeRequestLike, res: unknown, next: (error?: unknown) => void) => void;
  /**
   * A middleware that refuses visitors with an address in the list in the same way, and also every request
   * without a visitor, such as a health check. A `WEAK` address is enough.
   */
  allowAllExcept(
    ranges: readonly (string | IpRanges)[] | IpRanges,
  ): (req: NodeRequestLike, res: unknown, next: (error?: unknown) => void) => void;
}

/** The requests whose `protocol` is an adapter's answer. */
const withProtocol = new WeakSet<object>();

/** What the app set as Express's `trust proxy`; undefined for a request that Express didn't see, such as a WebSocket's. */
function trustProxySetting(req: NodeRequestLike): unknown {
  const app = (req as { app?: { get?: unknown } }).app;
  return typeof app?.get === "function" ? app.get.call(app, "trust proxy") : undefined;
}

/**
 * The Express middleware: `const hopwalkExpress = expressAdapter(hopwalk)`, `app.use(hopwalkExpress)`
 * before the routes, then `hopwalkExpress.resolve(req)` in a route. It captures the input when each
 * request arrives, before the client can leave. `resolve(req)` builds the input late, and warns once,
 * for a request the middleware did not see. `req.protocol` and `req.secure` say what the visitor used, and
 * stay Express's own where hopwalk doesn't know it; after two adapters they are the first one's. With a
 * declared `requestType`, Express's request is passed as `input.request`. On the first request that Express
 * handles, it warns when Express trusts every proxy, or a number of them, since the client can then choose
 * what `req.ip` says.
 */
export function expressAdapter<Proxies extends readonly AnyProxy[], Req>(
  hopwalk: Hopwalk<Proxies, Req> & ExpressCompatible<Req>,
  options?: ExpressAdapterOptions<NoInfer<Req>>,
): ExpressAdapter<Proxies, Req> {
  const adapter = createAdapter(hopwalk as Hopwalk<Proxies>, {
    name: "express",
    input: (options?.input ?? nodeInput) as (req: NodeRequestLike) => HopwalkInput,
    trustsEveryProxy: (req) => {
      const setting = trustProxySetting(req);
      return setting === undefined ? undefined : setting === true || typeof setting === "function";
    },
    countsProxies: (req) => {
      const setting = trustProxySetting(req);
      return setting === undefined ? undefined : typeof setting === "number" && setting > 0;
    },
  });
  const middleware = (req: NodeRequestLike, _res: unknown, next: (error?: unknown) => void) => {
    adapter.capture(req);
    // From the first adapter only: a session reads it after the route, and it must not change until then.
    if (!withProtocol.has(req)) {
      withProtocol.add(req);
      const own = Object.getOwnPropertyDescriptor(req, "protocol");
      const before = own ? Object.defineProperty({}, "protocol", own) : Object.getPrototypeOf(req);
      // Leaves one of the app's own that can't be replaced, where Object.defineProperty would throw.
      Reflect.defineProperty(req, "protocol", {
        configurable: true,
        get: () => adapter.resolve(req).protocol ?? Reflect.get(before, "protocol", req),
      });
    }
    next();
  };
  const guard =
    (refuse: (req: NodeRequestLike) => Error | undefined) =>
    (req: NodeRequestLike, _res: unknown, next: (error?: unknown) => void) =>
      next(refuse(req));
  return Object.assign(middleware, {
    resolve: (req: ExpressAdapterRequest<Req>) => adapter.resolve(req),
    allowOnly: (...list: Parameters<typeof adapter.allowOnly>) => guard(adapter.allowOnly(...list)),
    allowAllExcept: (...list: Parameters<typeof adapter.allowAllExcept>) =>
      guard(adapter.allowAllExcept(...list)),
  });
}
