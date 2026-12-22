// An app written against the installed package. scripts/check-package.ts compiles it with
// declarations, so every exported value makes the compiler write a hopwalk type into app.d.ts,
// then runs it.

import { awsLambdaInput } from "@hopwalk/adapter-aws-lambda";
import { expressAdapter } from "@hopwalk/adapter-express";
import { fastifyAdapter } from "@hopwalk/adapter-fastify";
import { honoAdapter } from "@hopwalk/adapter-hono";
import { koaAdapter } from "@hopwalk/adapter-koa";
import { nodeInput } from "@hopwalk/adapter-node";
import { awsAlb } from "@hopwalk/proxy-aws-alb";
import { azureFrontDoor } from "@hopwalk/proxy-azure-front-door";
import { cloudflare } from "@hopwalk/proxy-cloudflare";
import { azureFrontDoorRanges } from "@hopwalk/ranges-azure-front-door";
import { cloudflareRanges } from "@hopwalk/ranges-cloudflare";
import express from "express";
import Fastify from "fastify";
import { Hono } from "hono";
import {
  AnomalyCode,
  type AnyProxy,
  Assurance,
  type CheckTrust,
  ConfigErrorCode,
  ConnectionKind,
  createAdapter,
  credential,
  defineProxy,
  exclusiveConnection,
  Hopwalk,
  HopwalkConfigError,
  type HopwalkInput,
  ipRanges,
  oneOf,
  parseIp,
  proxy,
  type ResultOf,
  requestType,
  specialRanges,
  type Trust,
  unreadableInput,
} from "hopwalk";
import Koa from "koa";

const lb = ipRanges(["10.10.0.0/16"], { exclusive: "only the load balancer" });
export const alb = awsAlb({ trust: lb });
export const cf = cloudflare({ trust: cloudflareRanges });
const profileId = "a0a0a0a0-bbbb-cccc-dddd-e1e1e1e1e1e1";
export const frontDoor = azureFrontDoor({ trust: azureFrontDoorRanges, profileId });
export const token = credential("token", () => true);
export const gateway = defineProxy({
  name: "gateway",
  reads: { headers: ["x-gateway-client"] },
  reasons: ["outside"],
  trust: (at) => at.inRanges(lb) ?? at.reject("outside"),
  read: (at) => at.header("x-gateway-client"),
  view: (at) => ({ seen: at.report }),
});
export const cdn = oneOf({ name: "cdn", members: [cf, gateway] });
export const frontDoorReason = new Hopwalk({ proxies: [frontDoor] }).resolve(unreadableInput())
  .stoppedAt?.reason;
export const nginx = proxy({ name: "nginx", trust: lb, reads: { forwardedFor: 1 } });
const office = proxy({ name: "office", trust: ["10.50.0.0/16"], reads: { forwardedFor: 1 } });
export const wayIn = oneOf({ name: "way-in", members: [[nginx, cf], office] });
export const fromWayIn = new Hopwalk({ proxies: [wayIn] });
export const onlyNginx = exclusiveConnection("only nginx has access to the socket");
export const socket = proxy({ name: "socket", trust: onlyNginx, reads: { forwardedFor: 1 } });
export const edge = proxy({
  name: "edge",
  trust: [lb, token],
  reads: { forwardedFor: 1 },
  healthCheck: { userAgent: "Probe/1" },
  treatAsStrong: "the edge checks mTLS",
});

export const hopwalk = new Hopwalk({ proxies: [alb, cdn] });
export const who = hopwalk.resolve({
  connection: { kind: ConnectionKind.TCP, address: "10.10.3.21" },
  headers: { get: () => null },
});
export const client = who.client;
export const accepted = who.clientWith({ minimumAssurance: Assurance.WEAK });
export const record = who.at("cdn");
export const fields = who.logFields();

export const full = new Hopwalk({ proxies: [edge, cdn] });
export const result = full.resolve(unreadableInput());
export const connection = result.connection;
export const stoppedAt = result.stoppedAt;
export const proxies = result.proxies;
export const anomalies = result.anomalies;
export const atEdge = result.at("edge");
export const atCloudflare = result.at("cloudflare");
export const strict = result.clientWith({
  minimumAssurance: Assurance.STRONG,
  requireFullyTrusted: false,
});
export const json = result.toJSON();
export const explained = result.explain();
export const described = full.describeSettings();
export type FullResult = ResultOf<typeof full>;

export const resolveFn = full.resolve;
export const clientWithFn = result.clientWith.bind(result);
export const atFn = result.at.bind(result);
export const { rateLimitKey } = result;
export const makeCloudflare = cloudflare;
export const makeAlb = awsAlb;
export const makeFrontDoor = azureFrontDoor;
export function resolveAgain(input: Parameters<typeof hopwalk.resolve>[0]) {
  return hopwalk.resolve(input);
}
export function makeProxy<N extends string>(name: N) {
  return proxy({ name, trust: lb, reads: { forwardedFor: 1 } });
}
export function resolveWith<P extends readonly AnyProxy[]>(
  instance: Hopwalk<P>,
  input: HopwalkInput,
) {
  return instance.resolve(input);
}
export function clientOf<P extends readonly AnyProxy[]>(instance: Hopwalk<P>, input: HopwalkInput) {
  const resolved = instance.resolve(input);
  return {
    client: resolved.client,
    proxies: resolved.proxies,
    accepted: resolved.clientWith({ minimumAssurance: Assurance.STRONG }),
  };
}

interface AppRequest {
  readonly tls: { readonly verified: boolean };
}
export const withRequest = new Hopwalk({
  requestType: requestType<AppRequest>(),
  proxies: [nginx],
});
export const requestResult = withRequest.resolve({
  connection: { kind: ConnectionKind.TCP, address: "10.10.3.21" },
  headers: { get: () => null },
  request: { tls: { verified: true } },
});

export const lambdaInput = awsLambdaInput(
  { requestContext: { http: { sourceIp: "203.0.113.7" } }, headers: {} },
  { treatAsStrong: "only the function URL may invoke the function" },
);
export const makeLambdaInput = awsLambdaInput;

export const hopwalkExpress = expressAdapter(hopwalk);
export const hopwalkExpressWithInput = expressAdapter(full, { input: nodeInput });
export const hopwalkHono = honoAdapter(hopwalk);
export const officeOnHono = hopwalkHono.allowAllExcept(["203.0.113.0/24"]);
export const hono = new Hono().use(hopwalkHono).get("/", officeOnHono, (c) => c.text("hello"));
export const hopwalkKoa = koaAdapter(hopwalk);
export const officeOnKoa = hopwalkKoa.allowAllExcept(["203.0.113.0/24"]);
export const koaApp = new Koa().use(hopwalkKoa).use(officeOnKoa);
const app = express();
app.use(hopwalkExpress);
export const plugin = fastifyAdapter(hopwalk);
const fastify = Fastify();
void fastify.register(plugin);
export const koa = createAdapter(hopwalk, {
  name: "koa",
  input: (request: { headers: Record<string, string> }) => ({
    connection: { kind: ConnectionKind.TCP, address: "10.10.3.21" },
    headers: { get: (name: string) => request.headers[name] ?? null },
  }),
});

export const parsed = parseIp("203.0.113.7");
export const special = specialRanges;
export const code = AnomalyCode.DUPLICATE_HEADER;
export const error = new HopwalkConfigError(ConfigErrorCode.INVALID_OPTION, "hopwalk: an example");

// Proxies made inside an app's own generic functions, so the compiler writes their types with the
// trust left open.
export const viaHeader = <C extends Trust, N extends string>(name: N, trust: C & CheckTrust<C>) =>
  proxy({ name, trust, reads: { header: "x-client" } });
export const viaAlb = <C extends Trust>(trust: C & CheckTrust<C>) => awsAlb({ trust });
export const viaCloudflare = <C extends Trust>(trust: C & CheckTrust<C>) => cloudflare({ trust });
export const viaFrontDoor = <C extends Trust>(trust: C & CheckTrust<C>) =>
  azureFrontDoor({ trust, profileId });
export const eitherOf = <C extends Trust>(trust: C & CheckTrust<C>) =>
  oneOf({ name: "either", members: [viaHeader("a", trust), viaHeader("b", trust)] });
