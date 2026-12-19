import { type NodeRequestLike, nodeInput } from "@hopwalk/adapter-node";
import {
  type AnyProxy,
  createAdapter,
  type Hopwalk,
  type HopwalkInput,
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

/** An Express middleware for `app.use`, with `resolve` for a request's result. */
export interface ExpressAdapter<Proxies extends readonly AnyProxy[], Req> {
  (req: NodeRequestLike, res: unknown, next: (error?: unknown) => void): void;
  /** The result for this request: resolved on the first call and the same after; never throws. */
  resolve(req: ExpressAdapterRequest<Req>): ResultOfTypes<Proxies>;
}

/**
 * The Express middleware: `const hopwalkExpress = expressAdapter(hopwalk)`, `app.use(hopwalkExpress)`
 * before the routes, then `hopwalkExpress.resolve(req)` in a route. It captures the input when each
 * request arrives, before the client can leave. `resolve(req)` builds the input late, and warns once,
 * for a request the middleware did not see. With a declared `requestType`, Express's request is
 * passed as `input.request`. On the first request it warns when Express trusts every proxy, since
 * `req.ip` is then whatever the client sends.
 */
export function expressAdapter<Proxies extends readonly AnyProxy[], Req>(
  hopwalk: Hopwalk<Proxies, Req> & ExpressCompatible<Req>,
  options?: ExpressAdapterOptions<NoInfer<Req>>,
): ExpressAdapter<Proxies, Req> {
  const adapter = createAdapter(hopwalk as Hopwalk<Proxies>, {
    name: "express",
    input: (options?.input ?? nodeInput) as (req: NodeRequestLike) => HopwalkInput,
    trustsEveryProxy: (req) => {
      const app = (req as { app?: { get?: unknown } }).app;
      if (typeof app?.get !== "function") return false;
      const setting: unknown = app.get.call(app, "trust proxy");
      return setting === true || typeof setting === "function";
    },
  });
  const middleware = (req: NodeRequestLike, _res: unknown, next: (error?: unknown) => void) => {
    adapter.capture(req);
    next();
  };
  return Object.assign(middleware, {
    resolve: (req: ExpressAdapterRequest<Req>) => adapter.resolve(req),
  });
}
