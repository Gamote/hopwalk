import { IncomingMessage } from "node:http";
import { Socket } from "node:net";
import { awsLambdaInput } from "@hopwalk/adapter-aws-lambda";
import { fastifyAdapter } from "@hopwalk/adapter-fastify";
import { nodeInput } from "@hopwalk/adapter-node";
import { awsAlb } from "@hopwalk/proxy-aws-alb";
import { azureFrontDoor } from "@hopwalk/proxy-azure-front-door";
import { CloudflareAnomalyCode, cloudflare } from "@hopwalk/proxy-cloudflare";
import { awsCloudfrontRanges } from "@hopwalk/ranges-aws-cloudfront";
import { azureFrontDoorRanges } from "@hopwalk/ranges-azure-front-door";
import { cloudflareRanges } from "@hopwalk/ranges-cloudflare";
import { fastlyRanges } from "@hopwalk/ranges-fastly";
import Fastify from "fastify";
import {
  AnomalyCode,
  type AnyCredential,
  type AnyProxy,
  Assurance,
  type ClientAddress,
  ConfigErrorCode,
  ConnectionKind,
  createAdapter,
  credential,
  defineProxy,
  type Edge,
  exclusiveConnection,
  Hopwalk,
  type HopwalkInput,
  type IpRanges,
  ipRanges,
  oneOf,
  proxy,
  type ReplaceableRanges,
  replaceableRanges,
  secretHeader,
  specialRanges,
  unreadableInput,
} from "hopwalk";
import { describe, expect, it, vi } from "vitest";

// Deployments through the public entry: first a table of every way visitors arrive, then one test or
// group per kind of chain. Tests of a real socket or a framework's hooks sit beside each adapter.

const tcp = (address: string) => ({ kind: ConnectionKind.TCP, address }) as const;
const codes = (who: { anomalies: readonly { code: string }[] }) =>
  who.anomalies.map((anomaly) => anomaly.code);
const configError = (code: string) => expect.objectContaining({ name: "HopwalkConfigError", code });
const LB = ipRanges(["10.10.0.0/16"], {
  exclusive: "the task security group admits only the load balancer",
});
const web = proxy({
  name: "web",
  trust: credential("token", (input) => input.headers.get("authorization") === "Bearer web"),
  reads: { header: "x-web-visitor-ip" },
  required: false,
});

describe("every way visitors arrive", () => {
  const VISITOR = "203.0.113.7";
  const FAKED = "1.1.1.1";
  const EDGE = "172.68.4.9";
  const CLOUDFRONT = "130.176.4.9";
  const FRONT_DOOR = "147.243.0.9";
  const VISITOR_OVER_IPV6 = "2001:db8:85a3::8a2e:370:7334";
  /** The public address of Google's load balancer, which it adds after the visitor's. */
  const GOOGLE_RULE = "198.51.100.5";
  const ORIGIN_SECRET = "3f9c1b7e5a2d4860";

  const straight = new Hopwalk();
  const balancer = new Hopwalk({ proxies: [awsAlb({ trust: LB })] });
  const balancerToLambda = new Hopwalk({
    proxies: [
      awsAlb({ trust: exclusiveConnection("only the load balancer may invoke the function") }),
    ],
  });
  const behindCloudflare = new Hopwalk({ proxies: [cloudflare({ trust: cloudflareRanges })] });
  const sometimesCloudflare = new Hopwalk({
    proxies: [cloudflare({ trust: cloudflareRanges, required: false })],
  });
  // Fastly passes a Fastly-Client-IP the visitor wrote unless the service's VCL overwrites it with
  // client.ip, so this header is only right for a service that does.
  const fastly = proxy({
    name: "fastly",
    trust: ["151.101.0.0/16"],
    reads: { header: "fastly-client-ip" },
  });
  const cdn = new Hopwalk({
    proxies: [oneOf({ name: "cdn", members: [cloudflare({ trust: cloudflareRanges }), fastly] })],
  });
  const cloudFront = new Hopwalk({
    proxies: [
      awsAlb({ trust: LB }),
      proxy({ name: "cloudfront", trust: ["130.176.0.0/17"], reads: { forwardedFor: 1 } }),
    ],
  });
  const cloudFrontToServer = (trust: readonly string[] | readonly [IpRanges, AnyCredential]) =>
    new Hopwalk({
      proxies: [
        proxy({
          name: "cloudfront",
          trust,
          reads: { forwardedFor: 1, protocol: "cloudfront-forwarded-proto" },
          edge: true,
        }),
      ],
    });
  const cloudFrontStraight = cloudFrontToServer(awsCloudfrontRanges);
  const cloudFrontStraightWithSecret = cloudFrontToServer([
    ipRanges(awsCloudfrontRanges),
    secretHeader("x-origin-secret", ORIGIN_SECRET),
  ]);
  const cloudFrontWithSecret = new Hopwalk({
    proxies: [
      awsAlb({ trust: LB }),
      proxy({
        name: "cloudfront",
        trust: [ipRanges(["130.176.0.0/17"]), secretHeader("x-origin-secret", ORIGIN_SECRET)],
        reads: { forwardedFor: 1 },
      }),
    ],
  });
  const profileId = "a0a0a0a0-bbbb-cccc-dddd-e1e1e1e1e1e1";
  const frontDoor = azureFrontDoor({ trust: azureFrontDoorRanges, profileId });
  const behindFrontDoor = new Hopwalk({ proxies: [frontDoor] });
  const frontDoorAndGateway = new Hopwalk({
    proxies: [proxy({ name: "gateway", trust: LB, reads: { forwardedFor: 1 } }), frontDoor],
  });
  /** A copy of the settings on the page about Google's load balancer, for each `trust` that the page has. */
  const google = (trust: string[] | IpRanges | AnyCredential, edge: Edge = true) =>
    proxy({
      name: "google-cloud",
      trust,
      reads: { forwardedFor: 2, protocol: "x-forwarded-proto" },
      edge,
    });
  const proxyOnlySubnet = ipRanges(["10.129.0.0/23"], {
    exclusive: "Google keeps the proxy-only subnet for its load balancers",
  });
  const googleGlobal = new Hopwalk({
    proxies: [google(["35.191.0.0/16", "130.211.0.0/22", "2600:2d00:1:1::/64"])],
  });
  const googleRegional = new Hopwalk({ proxies: [google(proxyOnlySubnet)] });
  const googleWithSecret = new Hopwalk({
    proxies: [google(secretHeader("x-origin-secret", ORIGIN_SECRET))],
  });
  const vercel = new Hopwalk({
    proxies: [
      proxy({
        name: "vercel",
        trust: exclusiveConnection("Vercel runs the function"),
        reads: { forwardedFor: 1 },
      }),
    ],
  });
  const worker = new Hopwalk({
    proxies: [
      proxy({
        name: "cloudflare",
        trust: exclusiveConnection("Cloudflare runs the Worker"),
        reads: { header: "cf-connecting-ip" },
      }),
    ],
  });

  const server = (remoteAddress: string, headers: Record<string, string>) =>
    nodeInput({ socket: { remoteAddress }, rawHeaders: Object.entries(headers).flat() });
  const functionUrl = (sourceIp: string, headers: Record<string, string>) =>
    awsLambdaInput({ requestContext: { http: { sourceIp } }, headers });
  const balancerEvent = (forwardedFor: string[]) =>
    awsLambdaInput({
      requestContext: { elb: {} },
      multiValueHeaders: { "x-forwarded-for": forwardedFor },
    });
  const platform = (name: string, headers: Record<string, string>): HopwalkInput => ({
    connection: { kind: ConnectionKind.PLATFORM, name },
    headers: new Request("https://api.example.com/", { headers }).headers,
  });
  const allFaked = {
    "x-forwarded-for": `${FAKED}, ${EDGE}`,
    "x-real-ip": FAKED,
    "cf-connecting-ip": FAKED,
    "fastly-client-ip": FAKED,
  };
  const viaCloudFront = {
    ...allFaked,
    "x-forwarded-for": `${FAKED}, ${VISITOR}`,
    "cloudfront-forwarded-proto": "https",
  };
  const viaGoogle = {
    ...allFaked,
    "x-forwarded-for": `${FAKED},${VISITOR},${GOOGLE_RULE}`,
    "x-forwarded-proto": "https",
  };
  const viaFrontDoor = {
    ...allFaked,
    "x-forwarded-for": `${FAKED}, ${VISITOR}`,
    "x-azure-clientip": FAKED,
    "x-azure-socketip": VISITOR,
    "x-azure-fdid": profileId,
  };
  const viaCloudflare = {
    "x-forwarded-for": `${FAKED}, ${VISITOR}`,
    "cf-connecting-ip": VISITOR,
    "fastly-client-ip": FAKED,
  };

  it.each<[string, ClientAddress, string, Assurance, string[]?]>([
    [
      "straight to a server",
      straight.resolve(server(VISITOR, allFaked)),
      "connection",
      Assurance.STRONG,
    ],
    [
      "straight to Lambda",
      straight.resolve(functionUrl(VISITOR, allFaked)),
      "connection",
      Assurance.WEAK,
    ],
    [
      "through a load balancer",
      balancer.resolve(
        server("10.10.3.21", { ...allFaked, "x-forwarded-for": `${FAKED}, ${VISITOR}` }),
      ),
      "aws-alb",
      Assurance.STRONG,
    ],
    [
      "through a load balancer that calls Lambda",
      balancerToLambda.resolve(balancerEvent([FAKED, VISITOR])),
      "aws-alb",
      Assurance.WEAK,
    ],
    [
      "through Cloudflare to a server",
      behindCloudflare.resolve(server(EDGE, viaCloudflare)),
      "cloudflare",
      Assurance.WEAK,
    ],
    [
      "sometimes through Cloudflare, this one through it to a server",
      sometimesCloudflare.resolve(server(EDGE, viaCloudflare)),
      "cloudflare",
      Assurance.WEAK,
    ],
    [
      "sometimes through Cloudflare, this one through it to Lambda",
      sometimesCloudflare.resolve(functionUrl(EDGE, viaCloudflare)),
      "cloudflare",
      Assurance.WEAK,
    ],
    [
      "sometimes through Cloudflare, this one through it to Lambda, where AWS appends Cloudflare's address",
      sometimesCloudflare.resolve(
        functionUrl(EDGE, {
          ...viaCloudflare,
          "x-forwarded-for": `${FAKED}, ${VISITOR}, ${EDGE}`,
        }),
      ),
      "cloudflare",
      Assurance.WEAK,
    ],
    [
      "sometimes through Cloudflare, this one straight to a server",
      sometimesCloudflare.resolve(server(VISITOR, allFaked)),
      "connection",
      Assurance.STRONG,
      ["HEADER_WITHOUT_ITS_PROXY"],
    ],
    [
      "sometimes through Cloudflare, this one straight to Lambda",
      sometimesCloudflare.resolve(functionUrl(VISITOR, allFaked)),
      "connection",
      Assurance.WEAK,
      ["HEADER_WITHOUT_ITS_PROXY"],
    ],
    [
      "through Cloudflare or Fastly, this one through Cloudflare",
      cdn.resolve(server(EDGE, viaCloudflare)),
      "cloudflare",
      Assurance.WEAK,
    ],
    [
      "through Cloudflare or Fastly, this one through Fastly",
      cdn.resolve(server("151.101.1.1", { ...allFaked, "fastly-client-ip": VISITOR })),
      "fastly",
      Assurance.WEAK,
    ],
    [
      "through CloudFront and a load balancer",
      cloudFront.resolve(
        server("10.10.3.21", {
          ...allFaked,
          "x-forwarded-for": `${FAKED}, ${VISITOR}, ${CLOUDFRONT}`,
        }),
      ),
      "cloudfront",
      Assurance.WEAK,
    ],
    [
      "through CloudFront, which sends the secret, and a load balancer",
      cloudFrontWithSecret.resolve(
        server("10.10.3.21", {
          "x-forwarded-for": `${FAKED}, ${VISITOR}, ${CLOUDFRONT}`,
          "x-origin-secret": ORIGIN_SECRET,
        }),
      ),
      "cloudfront",
      Assurance.STRONG,
    ],
    [
      "through CloudFront, straight to the server",
      cloudFrontStraight.resolve(server(CLOUDFRONT, viaCloudFront)),
      "cloudfront",
      Assurance.WEAK,
    ],
    [
      "through CloudFront, straight to the server and over IPv6",
      cloudFrontStraight.resolve(server("2600:9000:1000::9", viaCloudFront)),
      "cloudfront",
      Assurance.WEAK,
    ],
    [
      "through CloudFront, which sends the secret straight to the server",
      cloudFrontStraightWithSecret.resolve(
        server(CLOUDFRONT, { ...viaCloudFront, "x-origin-secret": ORIGIN_SECRET }),
      ),
      "cloudfront",
      Assurance.STRONG,
    ],
    [
      "through Azure Front Door",
      behindFrontDoor.resolve(server(FRONT_DOOR, viaFrontDoor)),
      "azure-front-door",
      Assurance.WEAK,
    ],
    [
      "through Azure Front Door and a gateway",
      frontDoorAndGateway.resolve(
        server("10.10.3.21", {
          ...viaFrontDoor,
          "x-forwarded-for": `${FAKED}, ${VISITOR}, ${FRONT_DOOR}`,
        }),
      ),
      "azure-front-door",
      Assurance.WEAK,
    ],
    [
      "through Google's global load balancer",
      googleGlobal.resolve(server("35.191.0.20", viaGoogle)),
      "google-cloud",
      Assurance.WEAK,
    ],
    [
      "through Google's global load balancer, which reaches the server over IPv6",
      googleGlobal.resolve(server("2600:2d00:1:1::20", viaGoogle)),
      "google-cloud",
      Assurance.WEAK,
    ],
    [
      "through Google's regional load balancer",
      googleRegional.resolve(server("10.129.0.9", viaGoogle)),
      "google-cloud",
      Assurance.STRONG,
    ],
    [
      "through Google's load balancer, which sends the secret, to a server elsewhere",
      googleWithSecret.resolve(
        server("34.127.193.4", { ...viaGoogle, "x-origin-secret": ORIGIN_SECRET }),
      ),
      "google-cloud",
      Assurance.STRONG,
    ],
    [
      "to Vercel, which overwrites X-Forwarded-For",
      vercel.resolve(platform("vercel", { ...allFaked, "x-forwarded-for": VISITOR })),
      "vercel",
      Assurance.WEAK,
    ],
    [
      "to a Cloudflare Worker",
      worker.resolve(platform("cloudflare-workers", viaCloudflare)),
      "cloudflare",
      Assurance.WEAK,
    ],
  ])("%s: the visitor, whatever the headers claim", (_, who, via, assurance, reported = []) => {
    expect(who.clientWith({ minimumAssurance: Assurance.WEAK })).toMatchObject({
      ip: VISITOR,
      via,
      assurance,
    });
    expect(codes(who)).toEqual(reported);
  });

  it.each<[string, ClientAddress]>([
    ["the server behind a load balancer", balancer.resolve(server(VISITOR, allFaked))],
    ["the server behind Cloudflare", behindCloudflare.resolve(server(VISITOR, allFaked))],
    ["the function behind Cloudflare", behindCloudflare.resolve(functionUrl(VISITOR, allFaked))],
    ["the server behind Cloudflare or Fastly", cdn.resolve(server(VISITOR, allFaked))],
    [
      "the load balancer behind CloudFront",
      cloudFront.resolve(
        server("10.10.3.21", {
          ...allFaked,
          "x-forwarded-for": `${FAKED}, ${CLOUDFRONT}, ${VISITOR}`,
        }),
      ),
    ],
    [
      "the server straight behind CloudFront",
      cloudFrontStraight.resolve(server(VISITOR, { ...viaCloudFront, "x-forwarded-for": FAKED })),
    ],
    [
      "the server straight behind CloudFront, knowing the secret",
      cloudFrontStraightWithSecret.resolve(
        server(VISITOR, {
          ...viaCloudFront,
          "x-forwarded-for": FAKED,
          "x-origin-secret": ORIGIN_SECRET,
        }),
      ),
    ],
    [
      "the server behind Azure Front Door, knowing its ID",
      behindFrontDoor.resolve(server(VISITOR, { ...viaFrontDoor, "x-forwarded-for": FAKED })),
    ],
    [
      "the gateway behind Azure Front Door, knowing its ID",
      frontDoorAndGateway.resolve(
        server("10.10.3.21", {
          ...viaFrontDoor,
          "x-forwarded-for": `${FAKED}, ${FRONT_DOOR}, ${VISITOR}`,
        }),
      ),
    ],
    [
      "the server behind Google's global load balancer",
      googleGlobal.resolve(server(VISITOR, { ...viaGoogle, "x-forwarded-for": `${FAKED},::1` })),
    ],
    [
      "the server behind Google's regional load balancer",
      googleRegional.resolve(server(VISITOR, { ...viaGoogle, "x-forwarded-for": `${FAKED},::1` })),
    ],
    [
      "the server elsewhere behind Google's load balancer, with a wrong secret",
      googleWithSecret.resolve(
        server(VISITOR, {
          ...viaGoogle,
          "x-forwarded-for": `${FAKED},::1`,
          "x-origin-secret": "guessed",
        }),
      ),
    ],
    ["a server given the settings for Vercel", vercel.resolve(server(VISITOR, allFaked))],
    ["a server given the settings for a Worker", worker.resolve(server(VISITOR, allFaked))],
  ])(
    "someone who goes around the proxy to %s: not accepted, reported, and never the faked address",
    (_, who) => {
      expect(who.clientWith({ minimumAssurance: Assurance.WEAK })).toBeUndefined();
      expect(who.client?.ip).toBe(VISITOR);
      expect(codes(who)).toEqual(["REQUIRED_PROXY_NOT_TRUSTED"]);
    },
  );

  it.each([
    [
      "CloudFront in front of a load balancer",
      cloudFrontWithSecret.resolve(
        server("10.10.3.21", {
          "x-forwarded-for": `${FAKED}, ${CLOUDFRONT}`,
          "x-origin-secret": "guessed",
        }),
      ),
      "cloudfront",
    ],
    [
      "CloudFront straight to the server",
      cloudFrontStraightWithSecret.resolve(
        server(CLOUDFRONT, {
          ...viaCloudFront,
          "x-forwarded-for": FAKED,
          "x-origin-secret": "guessed",
        }),
      ),
      "cloudfront",
    ],
    [
      "Google Cloud",
      googleWithSecret.resolve(
        server("34.127.193.4", {
          ...viaGoogle,
          "x-forwarded-for": `${FAKED},${GOOGLE_RULE}`,
          "x-origin-secret": "guessed",
        }),
      ),
      "google-cloud",
    ],
  ])("another customer of %s, who does not know the secret: not accepted", (_, who, name) => {
    expect(who.clientWith({ minimumAssurance: Assurance.WEAK })).toBeUndefined();
    expect(who.stoppedAt).toEqual({ proxy: name, reason: "NOT_TRUSTED" });
  });

  type Sent = Record<string, string>;
  it.each<[string, Sent, string, (sent: Sent) => ClientAddress]>([
    [
      "CloudFront straight to the server",
      viaCloudFront,
      VISITOR_OVER_IPV6,
      (sent) => cloudFrontStraight.resolve(server(CLOUDFRONT, sent)),
    ],
    [
      "CloudFront with a secret, straight to the server",
      { ...viaCloudFront, "x-origin-secret": ORIGIN_SECRET },
      VISITOR_OVER_IPV6,
      (sent) => cloudFrontStraightWithSecret.resolve(server(CLOUDFRONT, sent)),
    ],
    [
      "Google's global load balancer",
      viaGoogle,
      `${VISITOR_OVER_IPV6},${GOOGLE_RULE}`,
      (sent) => googleGlobal.resolve(server("35.191.0.20", sent)),
    ],
    [
      "Google's regional load balancer",
      viaGoogle,
      `${VISITOR_OVER_IPV6},${GOOGLE_RULE}`,
      (sent) => googleRegional.resolve(server("10.129.0.9", sent)),
    ],
    [
      "Google's load balancer with a secret",
      { ...viaGoogle, "x-origin-secret": ORIGIN_SECRET },
      `${VISITOR_OVER_IPV6},${GOOGLE_RULE}`,
      (sent) => googleWithSecret.resolve(server("34.127.193.4", sent)),
    ],
  ])(
    "%s: a visitor over IPv6 and https, and nobody when X-Forwarded-For is missing",
    (_, sent, forwardedFor, through) => {
      const { "x-forwarded-for": _missing, ...others } = sent;
      const visitor = through({ ...others, "x-forwarded-for": forwardedFor });
      expect(visitor.client?.ip).toBe(VISITOR_OVER_IPV6);
      expect(visitor.protocol).toBe("https");
      const missing = through(others);
      expect(missing.stoppedAt?.reason).toBe("REPORT_MISSING");
      expect(missing.client).toBeUndefined();
    },
  );

  const viaInternalGoogle = (forwardedFor: string, own = {}) =>
    server("10.129.0.9", {
      ...viaGoogle,
      ...own,
      "x-forwarded-for": `${forwardedFor},10.1.2.99`,
    });

  it("Google's internal load balancer: a colleague's private address, only WEAK when they send an X-Forwarded-For of their own", () => {
    const onWarning = vi.fn();
    const internal = new Hopwalk({
      proxies: [google(proxyOnlySubnet, { allowPrivate: true })],
      onWarning,
    });
    expect(internal.resolve(viaInternalGoogle("10.20.0.7")).visitor?.ip).toBe("10.20.0.7");
    expect(onWarning).not.toHaveBeenCalled();
    const withTheirOwn = internal.resolve(viaInternalGoogle(`${FAKED},10.20.0.7`));
    expect(withTheirOwn.client).toMatchObject({ ip: "10.20.0.7", assurance: Assurance.WEAK });
    expect(withTheirOwn.visitor).toBeUndefined();
    expect(onWarning.mock.calls.map(([{ code }]) => code)).toEqual(["PROXY_NOT_IN_SETTINGS"]);
    expect(googleRegional.resolve(viaInternalGoogle("10.20.0.7")).visitor).toBeUndefined();
  });

  it("Google's internal load balancer behind a gateway of ours: the address in the header that the gateway writes, and nobody around the gateway", () => {
    const gateway = proxy({
      name: "gateway",
      trust: ipRanges(["10.30.0.0/24"], { exclusive: "only the gateway is in this subnet" }),
      reads: { header: "x-original-client-ip" },
      edge: true,
    });
    const both = new Hopwalk({
      proxies: [
        proxy({ name: "google-cloud", trust: proxyOnlySubnet, reads: { forwardedFor: 2 } }),
        gateway,
      ],
    });
    const written = (address: string) => ({ "x-original-client-ip": address });
    expect(both.resolve(viaInternalGoogle("10.30.0.5", written(VISITOR))).visitor?.ip).toBe(
      VISITOR,
    );
    expect(both.resolve(viaInternalGoogle("10.20.0.7", written(FAKED))).visitor).toBeUndefined();
  });

  it("a load balancer that calls Lambda, with the settings of one in front of a server: no client, since the event has no address to check", () => {
    const who = balancer.resolve(balancerEvent([FAKED, VISITOR]));
    expect(who.client).toBeUndefined();
    expect(who.stoppedAt).toEqual({ proxy: "connection", reason: "NO_CONNECTION" });
  });

  it("the wrong object in place of the input: no client and INTERNAL_ERROR, never an address from a header", async () => {
    const hopwalk = new Hopwalk({ proxies: [awsAlb({ trust: LB })], onWarning: vi.fn() });
    const hopwalkFastify = fastifyAdapter(hopwalk);
    const event = { requestContext: { http: { sourceIp: VISITOR } }, headers: allFaked };
    const nodeRequest = Object.assign(new IncomingMessage(new Socket()), {
      rawHeaders: Object.entries(allFaked).flat(),
    });
    const results: Record<string, ClientAddress> = {
      "Node's request": hopwalk.resolve(nodeRequest as never),
      "a Web Request": hopwalk.resolve(
        new Request("https://api.example.com/", { headers: allFaked }) as never,
      ),
      "a Lambda event": hopwalk.resolve(event as never),
      "a Lambda event's requestContext": hopwalk.resolve(
        awsLambdaInput(event.requestContext as never),
      ),
    };
    const app = Fastify();
    await app.register(hopwalkFastify);
    app.get("/", (request, reply) => {
      results["Fastify's request"] = hopwalk.resolve(request as never);
      results["Fastify's request to nodeInput"] = hopwalk.resolve(nodeInput(request as never));
      results["Node's request to the Fastify adapter"] = hopwalkFastify.resolve(
        request.raw as never,
      );
      results["Fastify's reply to the Fastify adapter"] = hopwalkFastify.resolve(reply as never);
      results["Fastify's headers, which have no get"] = hopwalk.resolve({
        connection: tcp("10.10.3.21"),
        headers: request.headers as never,
      });
      return "done";
    });
    const response = await app.inject({ method: "GET", url: "/", headers: allFaked });
    await app.close();
    expect(response.body).toBe("done");
    expect(Object.keys(results)).toHaveLength(9);
    for (const [given, who] of Object.entries(results)) {
      expect(who.client, given).toBeUndefined();
      expect(codes(who), given).toEqual(["INTERNAL_ERROR"]);
    }
  });
});

describe("a host that runs the app", () => {
  const VISITOR = "203.0.113.7";
  const FAKED = "1.1.1.1";
  const weakly = (...proxies: AnyProxy[]) =>
    new Hopwalk({ proxies, minimumAssurance: Assurance.WEAK });
  const got = (who: ClientAddress) => [who.visitor?.ip, who.stoppedAt?.reason];

  it("Netlify: the address that it hands over, WEAK and with https on its server, and nobody when it is empty", async () => {
    const netlify = new Hopwalk({ minimumAssurance: Assurance.WEAK });
    const headers = { "x-forwarded-for": FAKED, "x-forwarded-proto": "http" };
    const from = (address: string | undefined) =>
      ({ kind: ConnectionKind.PLATFORM, name: "netlify", address }) as const;
    const inFunction = (ip: string) =>
      netlify.resolve({ connection: from(ip), headers: new Headers(headers) });
    expect(inFunction(VISITOR).visitor).toMatchObject({ ip: VISITOR, assurance: Assurance.WEAK });
    expect(inFunction("").visitor).toBeUndefined();
    expect(inFunction("").stoppedAt?.reason).toBe("NO_CONNECTION");

    const hopwalkFastify = fastifyAdapter(netlify, {
      input: (request) => ({
        ...nodeInput(request),
        connection: from(request.socket.remoteAddress),
        protocol: "https",
      }),
    });
    const app = Fastify();
    await app.register(hopwalkFastify);
    app.get("/", (request) => ({
      ...hopwalkFastify.resolve(request).visitor,
      protocol: request.protocol,
    }));
    const response = await app.inject({ url: "/", remoteAddress: VISITOR, headers });
    await app.close();
    expect(response.json()).toMatchObject({
      ip: VISITOR,
      assurance: Assurance.WEAK,
      protocol: "https",
    });
  });

  describe("Azure App Service", () => {
    const appService = {
      name: "app-service",
      trust: ipRanges([specialRanges.privateIpv4, specialRanges.linkLocal]),
      allowPort: true,
    };
    const from = (address: string, headers: Record<string, string>) => ({
      connection: tcp(address),
      headers: new Headers(headers),
    });

    it.each([
      ["with a port", `${VISITOR}:63546`, VISITOR],
      ["without one", VISITOR, VISITOR],
      ["over IPv6, with a port", "[2001:db8:cafe::7]:63546", "2001:db8:cafe::7"],
    ])("the address in Client-IP, %s, and nobody around App Service", (_, written, visitor) => {
      const direct = weakly(proxy({ ...appService, reads: { header: "client-ip" }, edge: true }));
      const headers = { "client-ip": written, "x-forwarded-for": FAKED };
      expect(got(direct.resolve(from("169.254.130.1", headers)))).toEqual([visitor, undefined]);
      expect(got(direct.resolve(from("198.51.100.9", headers)))).toEqual([
        undefined,
        "NOT_TRUSTED",
      ]);
    });

    it("called through a named pipe, which has no address: the visitor, only WEAK", () => {
      const onWindows = weakly(
        proxy({
          ...appService,
          trust: exclusiveConnection("App Service calls this app"),
          reads: { header: "client-ip" },
          edge: true,
        }),
      );
      const { visitor } = onWindows.resolve({
        connection: { kind: ConnectionKind.PLATFORM, name: "app-service" },
        headers: new Headers({ "client-ip": `${VISITOR}:63546`, "x-forwarded-for": FAKED }),
      });
      expect(visitor).toMatchObject({ ip: VISITOR, assurance: Assurance.WEAK });
    });

    it("behind Application Gateway: the visitor, and nobody for a request that didn't pass the gateway", () => {
      const behindGateway = weakly(
        proxy({ ...appService, reads: { forwardedFor: 1 } }),
        proxy({
          name: "application-gateway",
          trust: ["10.20.1.0/24"],
          reads: { forwardedFor: 1 },
          allowPort: true,
          edge: true,
        }),
      );
      const through = (forwardedFor: string) =>
        got(behindGateway.resolve(from("169.254.130.1", { "x-forwarded-for": forwardedFor })));
      expect(through(`${FAKED}, ${VISITOR}:37894, 10.20.1.4`)).toEqual([VISITOR, undefined]);
      expect(through(`${FAKED}, 10.20.1.4, 198.51.100.9:2`)).toEqual([undefined, "NOT_TRUSTED"]);
    });
  });

  it.each([
    ["Cloudflare's address last", `${FAKED}, ${VISITOR}, 172.68.4.9`],
    ["one of its own after it", `${FAKED}, ${VISITOR}, 172.68.4.9, 10.244.9.2`],
  ])("Sevalla, which sends its Worker's zone and %s: the visitor", (_, forwardedFor) => {
    const sevalla = weakly(
      proxy({
        name: "sevalla",
        trust: ["10.244.0.0/16"],
        reads: { forwardedFor: 1 },
        repeats: true,
      }),
      cloudflare({ trust: cloudflareRanges, workerZones: ["sevalla.app"] }),
    );
    const { visitor, protocol } = sevalla.resolve({
      connection: tcp("10.244.3.7"),
      headers: new Headers({
        "x-forwarded-for": forwardedFor,
        "cf-connecting-ip": VISITOR,
        "cf-visitor": '{"scheme":"https"}',
        "cf-worker": "sevalla.app",
      }),
    });
    expect([visitor?.ip, protocol]).toEqual([VISITOR, "https"]);
  });

  it("Clever Cloud, which passes on a visitor's own X-Forwarded-Proto: the protocol that it wrote last in Forwarded", () => {
    const cleverCloud = weakly(
      defineProxy({
        name: "clever-cloud",
        trust: ["198.51.100.10"],
        reads: { forwardedFor: 1, values: ["forwarded"] },
        edge: true,
        read: (at) => at.forwardedFor(1),
        protocol: (at) => {
          const last = at.value("forwarded")?.split(",").at(-1) ?? "";
          return /(?:^|;)\s*proto=(https?)\s*(?:;|$)/i.exec(last)?.[1];
        },
      }),
    );
    const { visitor, protocol } = cleverCloud.resolve({
      connection: tcp("198.51.100.10"),
      headers: new Headers({
        "x-forwarded-for": `${FAKED}, ${VISITOR}`,
        "x-forwarded-proto": "https",
        forwarded: `proto=https;for="${FAKED}:1", proto=http;for="${VISITOR}:62560";by=198.51.100.10`,
      }),
    });
    expect([visitor?.ip, protocol]).toEqual([VISITOR, "http"]);
  });
});

describe("an optional proxy that the request didn't come through, with others after it", () => {
  const VISITOR = "203.0.113.7";
  const AROUND = "198.51.100.4";
  const FAKED = "192.0.2.1";
  const CLOUDFLARE = "172.68.4.9";
  const LB_1 = "10.10.3.21";
  const LB_2 = "10.10.0.9";
  const range = ["10.10.0.0/16"] as const;
  const twoBalancers = [
    proxy({ name: "lb-1", trust: range, reads: { forwardedFor: 1 } }),
    proxy({ name: "lb-2", trust: range, reads: { forwardedFor: 1 }, required: false }),
    cloudflare({ trust: cloudflareRanges }),
  ];
  const nginxFirst = [
    proxy({
      name: "nginx",
      trust: ["127.0.0.1"],
      reads: { forwardedFor: 1 },
      required: false,
    }),
    awsAlb({ trust: range }),
  ];
  const bothOptional = [
    awsAlb({ trust: range, required: false }),
    cloudflare({ trust: cloudflareRanges, required: false }),
  ];
  const viaCloudflare = { "cf-connecting-ip": VISITOR };
  const madeUp = { "cf-connecting-ip": FAKED };

  interface Case {
    readonly proxies: readonly AnyProxy[];
    readonly from: string;
    readonly forwardedFor?: string;
    readonly headers?: Record<string, string>;
    /** The visitor's address and its strength; none when `clientWith` has to give nothing. */
    readonly client?: readonly [ip: string, assurance: string];
    readonly stoppedAt?: readonly [proxy: string, reason: string];
    readonly codes?: readonly string[];
  }
  const missed = ["REQUIRED_PROXY_NOT_TRUSTED"];
  it.each<[string, Case]>([
    [
      "through both load balancers",
      {
        proxies: twoBalancers,
        from: LB_1,
        forwardedFor: `${VISITOR}, ${CLOUDFLARE}, ${LB_2}`,
        headers: viaCloudflare,
        client: [VISITOR, "WEAK"],
      },
    ],
    [
      "through the first load balancer only",
      {
        proxies: twoBalancers,
        from: LB_1,
        forwardedFor: `${VISITOR}, ${CLOUDFLARE}`,
        headers: viaCloudflare,
        client: [VISITOR, "WEAK"],
      },
    ],
    [
      "around Cloudflare, through the first load balancer only",
      {
        proxies: twoBalancers,
        from: LB_1,
        forwardedFor: `${FAKED}, ${AROUND}`,
        headers: madeUp,
        stoppedAt: ["cloudflare", "NOT_TRUSTED"],
        codes: missed,
      },
    ],
    [
      "around Cloudflare, through both load balancers",
      {
        proxies: twoBalancers,
        from: LB_1,
        forwardedFor: `${FAKED}, ${AROUND}, ${LB_2}`,
        headers: madeUp,
        stoppedAt: ["cloudflare", "NOT_TRUSTED"],
        codes: missed,
      },
    ],
    [
      "around everything",
      {
        proxies: twoBalancers,
        from: AROUND,
        forwardedFor: FAKED,
        headers: madeUp,
        stoppedAt: ["lb-1", "NOT_TRUSTED"],
        codes: missed,
      },
    ],
    [
      "through a load balancer that isn't in the settings",
      {
        proxies: twoBalancers,
        from: LB_1,
        forwardedFor: `${VISITOR}, ${CLOUDFLARE}, 10.20.0.7`,
        headers: viaCloudflare,
        stoppedAt: ["cloudflare", "NOT_TRUSTED"],
        codes: missed,
      },
    ],
    [
      "through the optional nginx",
      {
        proxies: nginxFirst,
        from: "127.0.0.1",
        forwardedFor: `${VISITOR}, ${LB_1}`,
        client: [VISITOR, "WEAK"],
      },
    ],
    [
      "without the optional nginx",
      { proxies: nginxFirst, from: LB_1, forwardedFor: VISITOR, client: [VISITOR, "WEAK"] },
    ],
    [
      "around the optional nginx and the load balancer",
      {
        proxies: nginxFirst,
        from: AROUND,
        forwardedFor: FAKED,
        stoppedAt: ["aws-alb", "NOT_TRUSTED"],
        codes: missed,
      },
    ],
    [
      "the load balancer's health check, without the optional nginx",
      {
        proxies: nginxFirst,
        from: LB_1,
        headers: { "user-agent": "ELB-HealthChecker/2.0" },
        stoppedAt: ["aws-alb", "STARTED_AT_PROXY"],
        codes: ["STARTED_AT_PROXY"],
      },
    ],
    [
      "directly, with both optional",
      {
        proxies: bothOptional,
        from: VISITOR,
        headers: madeUp,
        client: [VISITOR, "STRONG"],
        stoppedAt: ["cloudflare", "NOT_TRUSTED"],
        codes: ["HEADER_WITHOUT_ITS_PROXY"],
      },
    ],
    [
      "through Cloudflare only, with both optional",
      {
        proxies: bothOptional,
        from: CLOUDFLARE,
        forwardedFor: VISITOR,
        headers: viaCloudflare,
        client: [VISITOR, "WEAK"],
      },
    ],
    [
      "through the load balancer only, with both optional",
      {
        proxies: bothOptional,
        from: LB_1,
        forwardedFor: `${FAKED}, ${VISITOR}`,
        headers: madeUp,
        client: [VISITOR, "WEAK"],
        stoppedAt: ["cloudflare", "NOT_TRUSTED"],
        codes: ["HEADER_WITHOUT_ITS_PROXY"],
      },
    ],
  ])("%s", (_, { proxies, from, forwardedFor, headers, client, stoppedAt, codes = [] }) => {
    const who = new Hopwalk({ proxies }).resolve({
      connection: { kind: ConnectionKind.TCP, address: from },
      headers: new Headers({
        ...headers,
        ...(forwardedFor === undefined ? {} : { "x-forwarded-for": forwardedFor }),
      }),
    });
    const accepted = who.clientWith({ minimumAssurance: Assurance.WEAK });
    expect(accepted && [accepted.ip, accepted.assurance]).toEqual(client);
    expect(who.stoppedAt && [who.stoppedAt.proxy, who.stoppedAt.reason]).toEqual(stoppedAt);
    expect(who.anomalies.map(({ code }) => code)).toEqual(codes);
  });

  it.each<[string, readonly AnyProxy[], string]>([
    ["two load balancers", twoBalancers, "cloudflare (WEAK)"],
    ["nginx first", nginxFirst, "aws-alb (WEAK)"],
    ["both optional", bothOptional, "connection (STRONG), aws-alb (WEAK), cloudflare (WEAK)"],
  ])("describeSettings() names only the ways that a visitor can come: %s", (_, proxies, vias) => {
    expect(new Hopwalk({ proxies }).describeSettings()).toContain(
      `a fully trusted client can come via: ${vias}`,
    );
  });

  it("warns that nobody can have a strong address, when the optional proxy isn't the weak one", () => {
    const onWarning = vi.fn();
    const who = new Hopwalk({ proxies: nginxFirst, onWarning }).resolve({
      connection: { kind: ConnectionKind.TCP, address: LB_1 },
      headers: new Headers({ "x-forwarded-for": VISITOR }),
    });
    expect(who.clientWith({ minimumAssurance: Assurance.STRONG })).toBeUndefined();
    expect(onWarning.mock.calls.map(([{ message }]) => message)).toEqual([
      expect.stringContaining("returns nothing on every request"),
    ]);
  });
});

describe("the protocol, and the headers for the next service", () => {
  const VISITOR = "203.0.113.7";
  const EDGE = "172.68.4.9";
  const CLOUDFRONT = "130.176.4.9";
  const OUTER = "10.20.0.9";
  const near = awsAlb({ trust: ["10.10.0.0/16"] });
  const far = awsAlb({ name: "outer-alb", trust: ["10.20.0.0/16"] });
  const cdn = cloudflare({ trust: cloudflareRanges });
  const scheme = (protocol: string) => `{"scheme":"${protocol}"}`;
  /** What each of them sends for a visitor on `https`, whose request goes on over `http`. */
  const viaCloudflare = {
    "cf-connecting-ip": VISITOR,
    "cf-visitor": scheme("https"),
    "x-forwarded-proto": "http",
  };
  const onServer = (headers: Record<string, string>) => ({
    connection: tcp("10.10.3.21"),
    headers: new Headers(headers),
    protocol: "http" as const,
  });

  it.each<[string, readonly AnyProxy[], HopwalkInput, string | undefined, string[]]>([
    [
      "two load balancers in a row, which start, where the nearer one hides what the visitor used",
      [near, far],
      onServer({ "x-forwarded-for": `${VISITOR}, ${OUTER}`, "x-forwarded-proto": "http" }),
      undefined,
      ["PROTOCOL_MISSING"],
    ],
    [
      "Cloudflare in front of these two, with a header of its own",
      [near, far, cdn],
      onServer({ ...viaCloudflare, "x-forwarded-for": `${VISITOR}, ${EDGE}, ${OUTER}` }),
      "https",
      [],
    ],
    [
      "nginx behind a load balancer, whose header it passes on",
      [proxy({ name: "nginx", trust: specialRanges.loopback, reads: { forwardedFor: 1 } }), near],
      {
        connection: tcp("127.0.0.1"),
        headers: new Headers({
          "x-forwarded-for": `${VISITOR}, 10.10.3.21`,
          "x-forwarded-proto": "https",
        }),
      },
      "https",
      [],
    ],
    [
      "CloudFront in front of a load balancer, with the header that a policy adds",
      [
        near,
        proxy({
          name: "cloudfront",
          trust: ["130.176.0.0/17"],
          reads: { forwardedFor: 1, protocol: "cloudfront-forwarded-proto" },
        }),
      ],
      onServer({
        "x-forwarded-for": `${VISITOR}, ${CLOUDFRONT}`,
        "cloudfront-forwarded-proto": "https",
        "x-forwarded-proto": "http",
      }),
      "https",
      [],
    ],
    [
      "a function URL",
      [],
      awsLambdaInput({ requestContext: { http: { sourceIp: VISITOR } }, headers: {} }),
      "https",
      [],
    ],
    [
      "Cloudflare in front of a function URL, for a visitor on http",
      [cdn],
      awsLambdaInput({
        requestContext: { http: { sourceIp: EDGE } },
        headers: { ...viaCloudflare, "cf-visitor": scheme("http"), "x-forwarded-proto": "https" },
      }),
      "http",
      [],
    ],
    [
      "a load balancer that calls Lambda",
      [awsAlb({ trust: exclusiveConnection("only the load balancer may invoke the function") })],
      awsLambdaInput({
        requestContext: { elb: {} },
        headers: { "x-forwarded-for": VISITOR, "x-forwarded-proto": "http" },
      }),
      "http",
      [],
    ],
  ])("the visitor's protocol: %s", (_, proxies, input, protocol, warnings) => {
    const onWarning = vi.fn();
    const hopwalk = new Hopwalk({ proxies, minimumAssurance: Assurance.WEAK, onWarning });
    const result = hopwalk.resolve(input);
    expect(result.visitor?.ip).toBe(VISITOR);
    expect(result.protocol).toBe(protocol);
    expect(onWarning.mock.calls.map(([{ code }]) => code)).toEqual(warnings);
  });

  it("the next service finds the same visitor and protocol, and nobody for a request that went around the proxies", () => {
    const app = new Hopwalk({ proxies: [near, cdn], minimumAssurance: Assurance.WEAK });
    const next = new Hopwalk({
      proxies: [
        proxy({
          name: "app",
          trust: ["10.30.0.0/16"],
          reads: { forwardedFor: 1, protocol: "x-forwarded-proto" },
        }),
      ],
      minimumAssurance: Assurance.WEAK,
    });
    const madeUp = { "x-forwarded-host": "evil.example", "x-real-ip": "192.0.2.1" };
    const passedOn = (input: HopwalkInput, incoming: Headers) => {
      const headers = new Headers(app.resolve(input).headersForNextService(incoming));
      const { visitor, protocol } = next.resolve({ connection: tcp("10.30.0.5"), headers });
      return [visitor?.ip, protocol, [...headers.keys()]];
    };
    const honest = new Headers({
      ...viaCloudflare,
      ...madeUp,
      "x-forwarded-for": `192.0.2.1, ${VISITOR}, ${EDGE}`,
      accept: "text/html",
    });
    expect(passedOn({ connection: tcp("10.10.3.21"), headers: honest }, honest)).toEqual([
      VISITOR,
      "https",
      ["accept", "x-forwarded-for", "x-forwarded-proto"],
    ]);
    expect(passedOn({ connection: tcp("198.51.100.4"), headers: honest }, honest)).toEqual([
      undefined,
      undefined,
      ["accept"],
    ]);
  });
});

describe("the key of a rate limit, for every anomaly that a proxy can raise", () => {
  const VISITOR = "203.0.113.7";
  const AROUND = "198.51.100.4";
  const CHOSEN = "192.0.2.1";
  const EDGE = "172.68.4.9";
  const FROM_LB = "10.10.3.21";
  const balancer = awsAlb({ trust: ["10.10.0.0/16"] });
  const cdn = cloudflare({ trust: cloudflareRanges });
  const both = [balancer, cdn];
  const sent = (from: string, headers: Record<string, string>): HopwalkInput => ({
    connection: tcp(from),
    headers: new Headers(headers),
  });
  const viaBoth = (headers: Record<string, string> = {}) =>
    sent(FROM_LB, {
      "x-forwarded-for": `${CHOSEN}, ${VISITOR}, ${EDGE}`,
      "cf-connecting-ip": VISITOR,
      ...headers,
    });
  const failing = proxy({
    name: "failing",
    trust: credential("secret", () => {
      throw new Error("broken");
    }),
    reads: { header: "x-visitor" },
  });

  const cases: [string[], string, readonly AnyProxy[], HopwalkInput, string][] = [
    [[], "a visitor", both, viaBoth(), VISITOR],
    [
      ["REQUIRED_PROXY_NOT_TRUSTED"],
      "somebody around Cloudflare",
      both,
      sent(FROM_LB, { "x-forwarded-for": `${CHOSEN}, ${AROUND}`, "cf-connecting-ip": CHOSEN }),
      AROUND,
    ],
    [
      ["REQUIRED_PROXY_NOT_TRUSTED"],
      "somebody around everything",
      both,
      sent(AROUND, { "x-forwarded-for": `${CHOSEN}, ${EDGE}`, "cf-connecting-ip": CHOSEN }),
      AROUND,
    ],
    [
      ["REPORT_MISSING"],
      "Cloudflare without an address",
      both,
      sent(FROM_LB, { "x-forwarded-for": `${CHOSEN}, ${EDGE}` }),
      FROM_LB,
    ],
    [
      ["REPORT_INVALID"],
      "a load balancer that writes no address",
      both,
      sent(FROM_LB, { "x-forwarded-for": `${CHOSEN}, unknown` }),
      FROM_LB,
    ],
    [
      ["AMBIGUOUS_PROXY"],
      "two CDNs that both could be it",
      [
        oneOf({
          name: "cdn",
          members: [
            proxy({ name: "a", trust: ["10.10.0.0/16"], reads: { forwardedFor: 1 } }),
            proxy({ name: "b", trust: ["10.10.3.0/24", "10.20.0.0/16"], reads: { header: "x-b" } }),
          ],
        }),
      ],
      sent(FROM_LB, { "x-forwarded-for": VISITOR, "x-b": CHOSEN }),
      FROM_LB,
    ],
    [
      ["TRUST_CHECK_ERROR", "REQUIRED_PROXY_NOT_TRUSTED"],
      "a check that fails with an error",
      [balancer, failing],
      sent(FROM_LB, { "x-forwarded-for": AROUND, "x-visitor": CHOSEN }),
      AROUND,
    ],
    [
      ["PROXY_HEADER_UNREAD"],
      "a PROXY header that no setting reads",
      both,
      {
        connection: { kind: ConnectionKind.PROXY_PROTOCOL, address: FROM_LB, source: CHOSEN },
        headers: new Headers(),
      },
      FROM_LB,
    ],
    [
      ["HEADER_WITHOUT_ITS_PROXY"],
      "a made-up header of an optional Cloudflare",
      [cloudflare({ trust: cloudflareRanges, required: false })],
      sent(AROUND, { "cf-connecting-ip": CHOSEN }),
      AROUND,
    ],
    [["INTERNAL_ERROR"], "a request that can't be read", both, unreadableInput(), "unknown"],
    [
      ["DUPLICATE_HEADER", "CLOUDFLARE_HEADERS_DISAGREE"],
      "two addresses in a header that is only compared",
      [balancer, cloudflare({ trust: cloudflareRanges, zone: { trueClientIp: true } })],
      viaBoth({ "true-client-ip": `${CHOSEN}, ${VISITOR}` }),
      VISITOR,
    ],
    [
      ["DUPLICATE_HEADER", "REPORT_INVALID"],
      "two addresses in the header that is read",
      both,
      viaBoth({ "cf-connecting-ip": `${VISITOR}, ${CHOSEN}` }),
      FROM_LB,
    ],
    [
      ["STARTED_AT_PROXY"],
      "a health check",
      both,
      sent(FROM_LB, { "user-agent": "ELB-HealthChecker/2.0" }),
      FROM_LB,
    ],
    [
      ["FOREIGN_WORKER", "CLOUDFLARE_HEADERS_DISAGREE"],
      "somebody else's Worker that makes up an address",
      both,
      viaBoth({ "cf-worker": "stranger.example", "cf-connecting-ip": CHOSEN }),
      FROM_LB,
    ],
    [
      ["CLOUDFLARE_WORKER"],
      "a Worker's own address, which every Worker shares",
      both,
      viaBoth({ "cf-connecting-ip": "2a06:98c0:3600::103" }),
      "2a06:98c0:3600::/64",
    ],
    [
      ["UNEXPECTED_CLOUDFLARE_HEADER"],
      "a header that the zone doesn't send",
      both,
      viaBoth({ "true-client-ip": CHOSEN }),
      VISITOR,
    ],
  ];

  it.each(cases)("%j, %s", (expected, _, proxies, input, key) => {
    const result = new Hopwalk({ proxies, onWarning: () => {} }).resolve(input);
    expect(codes(result)).toEqual(expected);
    expect(result.rateLimitKey()).toBe(key);
  });

  it("leaves no code out", () => {
    const all = Object.values({ ...AnomalyCode, ...CloudflareAnomalyCode });
    expect(new Set(cases.flatMap(([raised]) => raised))).toEqual(new Set(all));
  });
});

describe("an allow-list and a block list in every set-up", () => {
  const LISTED = "198.51.100.7";
  const OTHER = "203.0.113.7";
  const LIST = ["198.51.100.0/24"];
  const EDGE = "172.68.4.9";
  const balancer = awsAlb({ trust: LB, edge: true });
  const tcpInput = (from: string, headers: Record<string, string>): HopwalkInput => ({
    connection: tcp(from),
    headers: new Headers(headers),
  });
  const forwarded = (from: string) => (visitor: string) =>
    tcpInput(from, { "x-forwarded-for": `192.0.2.1, ${visitor}` });

  /** Settings, whether they can give STRONG, how a visitor comes, and how somebody goes around it. */
  it.each<
    [
      string,
      readonly AnyProxy[],
      boolean,
      (visitor: string) => HopwalkInput,
      ((sender: string) => HopwalkInput)?,
    ]
  >([
    ["no proxy", [], true, (visitor) => tcpInput(visitor, { "x-forwarded-for": LISTED })],
    [
      "nginx on the same machine",
      [
        proxy({
          name: "nginx",
          trust: ipRanges(specialRanges.loopback, { exclusive: "only nginx connects" }),
          reads: { forwardedFor: 1 },
          edge: true,
        }),
      ],
      true,
      forwarded("127.0.0.1"),
      (sender) => tcpInput(sender, { "x-forwarded-for": LISTED }),
    ],
    [
      "an AWS load balancer",
      [balancer],
      true,
      forwarded("10.10.3.21"),
      (sender) => tcpInput(sender, { "x-forwarded-for": LISTED }),
    ],
    [
      "Cloudflare and a load balancer",
      [awsAlb({ trust: LB }), cloudflare({ trust: cloudflareRanges })],
      false,
      (visitor) =>
        tcpInput("10.10.3.21", {
          "x-forwarded-for": `${visitor}, ${EDGE}`,
          "cf-connecting-ip": visitor,
        }),
      (sender) =>
        tcpInput("10.10.3.21", {
          "x-forwarded-for": `${LISTED}, ${sender}`,
          "cf-connecting-ip": LISTED,
        }),
    ],
    [
      "Kubernetes",
      [proxy({ name: "ingress", trust: ["10.0.0.0/16"], reads: { forwardedFor: 1 }, edge: true })],
      false,
      forwarded("10.0.4.9"),
      (sender) => tcpInput(sender, { "x-forwarded-for": LISTED }),
    ],
    [
      "AWS Lambda with a reason for STRONG",
      [],
      true,
      (sourceIp) =>
        awsLambdaInput(
          { requestContext: { http: { sourceIp } }, headers: { "x-forwarded-for": LISTED } },
          { treatAsStrong: "only this function's own URL can invoke it" },
        ),
    ],
  ])("%s", (_, proxies, canBeStrong, from, around) => {
    const adapter = createAdapter(new Hopwalk({ proxies }), {
      name: "custom",
      input: (request: { readonly input: HopwalkInput }) => request.input,
    });
    const problem = () => {
      try {
        adapter.allowOnly(LIST);
        return undefined;
      } catch (error) {
        return (error as { code?: unknown }).code;
      }
    };
    expect(problem()).toBe(canBeStrong ? undefined : ConfigErrorCode.MINIMUM_ASSURANCE_UNREACHABLE);
    const minimumAssurance = canBeStrong ? Assurance.STRONG : Assurance.WEAK;
    const only = adapter.allowOnly(LIST, { minimumAssurance });
    const except = adapter.allowAllExcept(LIST);
    const ask = (input: HopwalkInput) => {
      const request = { input };
      adapter.capture(request);
      return [only(request)?.reason, except(request)?.reason];
    };
    expect(ask(from(LISTED))).toEqual([undefined, "BLOCKED"]);
    expect(ask(from(OTHER))).toEqual(["NOT_IN_LIST", undefined]);
    for (const sender of around === undefined ? [] : [LISTED, OTHER])
      expect(ask(around?.(sender) ?? unreadableInput())).toEqual(["NO_VISITOR", "NO_VISITOR"]);
  });

  it("nobody gets in through a proxy missing from the settings, when the outermost one has edge: true", () => {
    const adapter = createAdapter(new Hopwalk({ proxies: [balancer] }), {
      name: "custom",
      input: () => forwarded("10.10.3.21")("10.20.0.7"),
    });
    const request = {};
    adapter.capture(request);
    expect(adapter.allowOnly(["10.0.0.0/8"])(request)?.reason).toBe("NO_VISITOR");
    expect(adapter.allowAllExcept(LIST)(request)?.reason).toBe("NO_VISITOR");
  });
});

describe("a CDN's list that the app replaces while it runs", () => {
  const NEW = "198.51.100.0/24";
  const edge = "198.51.100.9";
  const headers = {
    "x-forwarded-for": `203.0.113.7, ${edge}`,
    "cf-connecting-ip": "203.0.113.7",
    "x-secret": "right",
  };
  const secret = credential("secret", (input) => input.headers.get("x-secret") === "right");
  const other = proxy({
    name: "other",
    trust: ["192.0.2.0/24"],
    reads: { header: "x-other" },
  });

  it.each<[string, (trust: ReplaceableRanges) => AnyProxy]>([
    ["in cloudflare", (trust) => cloudflare({ trust })],
    ["next to a secret", (trust) => cloudflare({ trust: [trust, secret] })],
    ["in a oneOf", (trust) => oneOf({ name: "cdn", members: [cloudflare({ trust }), other] })],
    [
      "in a proxy that repeats",
      (trust) => proxy({ name: "cdn", trust, reads: { forwardedFor: 1 }, repeats: true }),
    ],
    [
      "asked by a function",
      (trust) =>
        defineProxy({
          name: "cdn",
          trust: (at) => at.inRanges(trust),
          reads: { headers: ["cf-connecting-ip"] },
          read: (at) => at.header("cf-connecting-ip"),
        }),
    ],
  ])("believes a new range from the next request on, %s", (_, behind) => {
    const ranges = replaceableRanges(cloudflareRanges);
    const hopwalk = new Hopwalk({
      proxies: [awsAlb({ trust: LB }), behind(ranges)],
      minimumAssurance: Assurance.WEAK,
      onWarning: () => {},
    });
    const visitor = () =>
      hopwalk.resolve({ connection: tcp("10.10.3.21"), headers: new Headers(headers) }).visitor?.ip;
    expect(visitor()).toBeUndefined();
    expect(ranges.replace([...cloudflareRanges, NEW]).replaced).toBe(true);
    expect(visitor()).toBe("203.0.113.7");
    ranges.replace(cloudflareRanges);
    expect(visitor()).toBeUndefined();
  });

  const older = cloudflareRanges.flatMap((range) => {
    if (range === "104.16.0.0/13") return ["104.16.0.0/12"];
    return range === "104.24.0.0/14" ? [] : [range];
  });
  it.each<[string, readonly string[], readonly string[], boolean]>([
    ["Cloudflare gave up part of a /12, as in 2021", older, cloudflareRanges, true],
    [
      "Cloudflare's IPv4 page ends two lines early",
      cloudflareRanges,
      cloudflareRanges.filter((range) => range !== "172.64.0.0/13" && range !== "131.0.72.0/22"),
      false,
    ],
    ["the list is CloudFront's", cloudflareRanges, awsCloudfrontRanges, false],
    [
      "all but one of Cloudflare's ranges are new",
      cloudflareRanges.slice(0, 1),
      cloudflareRanges,
      true,
    ],
    [
      "all but one of CloudFront's are new",
      awsCloudfrontRanges.slice(0, 1),
      awsCloudfrontRanges,
      true,
    ],
    ["all but one of Fastly's are new", fastlyRanges.slice(0, 1), fastlyRanges, true],
    [
      "all but one of Azure Front Door's are new",
      azureFrontDoorRanges.slice(0, 1),
      azureFrontDoorRanges,
      true,
    ],
  ])("%s", (_, old, next, replaced) => {
    expect(replaceableRanges(old).replace(next).replaced).toBe(replaced);
  });
});

describe("deployments", () => {
  it("no proxy: the client is the peer, strong, fully trusted, and no header is read", () => {
    const get = vi.fn(() => "203.0.113.99");
    const who = new Hopwalk().resolve({ connection: tcp("203.0.113.7"), headers: { get } });
    expect(who.client).toMatchObject({ ip: "203.0.113.7", via: "connection", assurance: "STRONG" });
    expect(who.fullyTrusted).toBe(true);
    expect(get).not.toHaveBeenCalled();
  });

  it("a proxy missing from the settings, the only one, two of them or a second one: its address, only weak, so an allow-list for the inside stays closed, and a warning", () => {
    const onWarning = vi.fn();
    const inside = ipRanges([specialRanges.loopback, specialRanges.privateIpv4]);
    const forgotten = new Hopwalk({ onWarning }).resolve({
      connection: tcp("127.0.0.1"),
      headers: new Headers({ "x-forwarded-for": "203.0.113.7" }),
    });
    const twoForgotten = new Hopwalk({ onWarning }).resolve({
      connection: tcp("172.18.0.2"),
      headers: new Headers({ "x-forwarded-for": "203.0.113.7, 10.10.3.21" }),
    });
    const secondMissing = new Hopwalk({ proxies: [awsAlb({ trust: LB })], onWarning }).resolve({
      connection: tcp("10.10.3.21"),
      headers: new Headers({ "x-forwarded-for": "203.0.113.7, 10.10.0.9" }),
    });
    const nginx = proxy({ name: "nginx", trust: LB, reads: { header: "x-real-ip" } });
    const secondMissingByHeader = new Hopwalk({ proxies: [nginx], onWarning }).resolve({
      connection: tcp("10.10.3.21"),
      headers: new Headers({
        "x-real-ip": "10.20.0.9",
        "x-forwarded-for": "203.0.113.7, 10.20.0.9",
      }),
    });
    for (const [who, ip] of [
      [forgotten, "127.0.0.1"],
      [twoForgotten, "172.18.0.2"],
      [secondMissing, "10.10.0.9"],
      [secondMissingByHeader, "10.20.0.9"],
    ] as const) {
      expect(who.clientWith({ minimumAssurance: Assurance.WEAK })?.ip).toBe(ip);
      const strong = who.clientWith({ minimumAssurance: Assurance.STRONG });
      expect(strong !== undefined && inside.has(strong.ip)).toBe(false);
      expect(who.explain()).toContain(`client: ${ip} via `);
      expect(who.client?.assurance).toBe("WEAK");
    }
    expect(onWarning.mock.calls.map(([{ code }]) => code)).toEqual([
      "PROXY_NOT_IN_SETTINGS",
      "PROXY_NOT_IN_SETTINGS",
      "PROXY_NOT_IN_SETTINGS",
      "PROXY_NOT_IN_SETTINGS",
    ]);
  });

  // A proxy at 10.30.0.9 that isn't in the settings and doesn't add the visitor to X-Forwarded-For.
  it.each<[string, readonly AnyProxy[], string | undefined, readonly string[]]>([
    [
      "Cloudflare optional: its address, strong",
      [awsAlb({ trust: LB }), cloudflare({ trust: cloudflareRanges, required: false })],
      "10.30.0.9",
      [],
    ],
    [
      "Cloudflare required: nobody",
      [awsAlb({ trust: LB }), cloudflare({ trust: cloudflareRanges })],
      undefined,
      ["REQUIRED_PROXY_NOT_TRUSTED"],
    ],
    ["the load balancer alone: its address, strong", [awsAlb({ trust: LB })], "10.30.0.9", []],
    [
      "the load balancer alone, as the edge: nobody",
      [awsAlb({ trust: LB, edge: true })],
      undefined,
      ["REPORT_INVALID"],
    ],
  ])("a forgotten proxy that hides the visitor, %s", (_, proxies, ip, anomalies) => {
    const onWarning = vi.fn();
    const who = new Hopwalk({ proxies, onWarning }).resolve({
      connection: tcp("10.10.3.21"),
      headers: new Headers({ "x-forwarded-for": "10.30.0.9" }),
    });
    const client = who.clientWith({ minimumAssurance: Assurance.WEAK });
    expect([client?.ip, client?.assurance]).toEqual([ip, ip && "STRONG"]);
    expect(codes(who)).toEqual(anomalies);
    expect(onWarning).not.toHaveBeenCalled();
  });

  it("forwardedFor higher than what the proxy adds: an honest visitor causes a warning, before anyone sends a made-up address", () => {
    const onWarning = vi.fn();
    const hopwalk = new Hopwalk({
      proxies: [proxy({ name: "load-balancer", trust: LB, reads: { forwardedFor: 2 } })],
      onWarning,
    });
    const ask = (forwardedFor: string) =>
      hopwalk
        .resolve({
          connection: tcp("10.10.3.21"),
          headers: new Headers({ "x-forwarded-for": forwardedFor }),
        })
        .clientWith({ minimumAssurance: Assurance.STRONG })?.ip;
    expect(ask("192.0.2.1, 203.0.113.7")).toBe("192.0.2.1");
    expect(onWarning).not.toHaveBeenCalled();
    expect(ask("203.0.113.7")).toBeUndefined();
    expect(onWarning.mock.calls.map(([{ code }]) => code)).toEqual(["FORWARDED_FOR_TOO_HIGH"]);
  });

  it("an optional CDN with a range missing: its own address, and every such request says so", () => {
    const hopwalk = new Hopwalk({
      proxies: [
        proxy({
          name: "cdn",
          trust: ["172.64.0.0/13"],
          reads: { header: "cf-connecting-ip" },
          required: false,
        }),
      ],
    });
    const ask = (address: string) =>
      hopwalk.resolve({
        connection: tcp(address),
        headers: new Headers({ "cf-connecting-ip": "203.0.113.7" }),
      });
    expect(ask("172.68.4.9").logFields()).toMatchObject({ clientIp: "203.0.113.7", anomalies: [] });
    for (let request = 0; request < 2; request++)
      expect(ask("104.16.0.9").logFields()).toMatchObject({
        clientIp: "104.16.0.9",
        fullyTrusted: true,
        anomalies: ["HEADER_WITHOUT_ITS_PROXY"],
      });
  });

  it("a load balancer that got new addresses: one warning after ten minutes, which names them", () => {
    vi.useFakeTimers();
    try {
      const onWarning = vi.fn();
      const hopwalk = new Hopwalk({
        proxies: [proxy({ name: "load-balancer", trust: LB, reads: { forwardedFor: 1 } })],
        onWarning,
      });
      for (let second = 0; second <= 600; second++) {
        const who = hopwalk.resolve({
          connection: tcp("10.20.0.9"),
          headers: new Headers({ "x-forwarded-for": "203.0.113.7" }),
        });
        expect(who.clientWith({ minimumAssurance: Assurance.WEAK })).toBeUndefined();
        vi.advanceTimersByTime(1000);
      }
      expect(onWarning.mock.calls).toEqual([
        [
          {
            code: "MOST_REQUESTS_WITHOUT_ADDRESS",
            message: expect.stringContaining(
              'most often with NOT_TRUSTED at "load-balancer". Some came from 10.20.0.9.',
            ),
          },
        ],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a frontend server that calls the API for a visitor: named as a proxy, the visitor; without the header, its own address", () => {
    const frontend = {
      name: "frontend",
      trust: ipRanges(["10.0.0.7"], { exclusive: "only the frontend server has this address" }),
      reads: { forwardedFor: 1 },
    } as const;
    const ask = (
      hopwalk: { resolve(input: HopwalkInput): ClientAddress },
      address: string,
      forwardedFor?: string,
    ) =>
      hopwalk
        .resolve({
          connection: tcp(address),
          headers: new Headers(
            forwardedFor === undefined ? {} : { "x-forwarded-for": forwardedFor },
          ),
        })
        .clientWith({ minimumAssurance: Assurance.STRONG })?.ip;
    const direct = new Hopwalk({ proxies: [proxy(frontend)] });
    expect(ask(direct, "10.0.0.7", "203.0.113.7")).toBe("203.0.113.7");
    expect(ask(direct, "10.0.0.7")).toBeUndefined();
    const throughBalancer = new Hopwalk({
      proxies: [awsAlb({ trust: LB }), proxy({ ...frontend, required: false })],
    });
    expect(ask(throughBalancer, "10.10.3.21", "203.0.113.7, 10.0.0.7")).toBe("203.0.113.7");
    expect(ask(throughBalancer, "10.10.3.21", "192.0.2.1, 198.51.100.4")).toBe("198.51.100.4");
    expect(ask(new Hopwalk(), "10.0.0.7")).toBe("10.0.0.7");
  });

  it("nginx on loopback, exclusive, with X-Forwarded-For: the appended entry, strong", () => {
    const nginx = proxy({
      name: "nginx",
      trust: ipRanges(specialRanges.loopback, { exclusive: "only nginx on this host listens" }),
      reads: { forwardedFor: 1 },
    });
    const who = new Hopwalk({ proxies: [nginx] }).resolve({
      connection: tcp("127.0.0.1"),
      headers: new Headers({ "x-forwarded-for": "198.51.100.66, 203.0.113.7" }),
    });
    expect(who.client).toMatchObject({ ip: "203.0.113.7", via: "nginx", assurance: "STRONG" });
  });

  it("nginx with X-Real-IP only, ranges not declared exclusive: the header's value, weak", () => {
    const nginx = proxy({
      name: "nginx",
      trust: ["10.0.0.0/8"],
      reads: { header: "x-real-ip" },
    });
    const who = new Hopwalk({ proxies: [nginx] }).resolve({
      connection: tcp("10.0.0.2"),
      headers: new Headers({ "x-real-ip": "203.0.113.7" }),
    });
    expect(who.client).toMatchObject({ ip: "203.0.113.7", via: "nginx", assurance: "WEAK" });
  });

  it("ingress-nginx on a shared pod network behind a load balancer: via the load balancer's entry, weak; a probe fails the check", () => {
    const ingress = proxy({
      name: "ingress-nginx",
      trust: ipRanges(["10.0.0.0/16"]),
      reads: { forwardedFor: 1 },
    });
    const hopwalk = new Hopwalk({ proxies: [ingress, awsAlb({ trust: ["10.10.0.0/16"] })] });
    const who = hopwalk.resolve({
      connection: tcp("10.0.4.4"),
      headers: new Headers({ "x-forwarded-for": "203.0.113.7, 10.10.3.21" }),
    });
    expect(who.client).toMatchObject({ ip: "203.0.113.7", via: "aws-alb", assurance: "WEAK" });
    const probe = hopwalk.resolve({
      connection: tcp("10.20.1.1"),
      headers: new Headers({ "user-agent": "kube-probe/1.31" }),
    });
    expect(probe.stoppedAt).toEqual({ proxy: "ingress-nginx", reason: "NOT_TRUSTED" });
    expect(probe.fullyTrusted).toBe(false);
  });

  it("an NLB with the PROXY protocol: the source, checked against the peer; with no such proxy, PROXY_HEADER_UNREAD", () => {
    const nlb = proxy({
      name: "nlb",
      trust: ["10.10.0.0/20"],
      reads: { proxyProtocol: true },
    });
    const proxied = {
      connection: {
        kind: ConnectionKind.PROXY_PROTOCOL,
        address: "10.10.0.5",
        source: "203.0.113.7",
      } as const,
      headers: new Headers(),
    };
    expect(new Hopwalk({ proxies: [nlb] }).resolve(proxied).client).toMatchObject({
      ip: "203.0.113.7",
      via: "nlb",
    });
    const unread = new Hopwalk().resolve(proxied);
    expect(unread.client).toBeUndefined();
    expect(codes(unread)).toEqual(["PROXY_HEADER_UNREAD"]);
    expect(unread.fullyTrusted).toBe(false);
  });

  it("a Unix socket only nginx has access to: strong; on TCP, where anyone may connect, nginx is not trusted", () => {
    const nginx = new Hopwalk({
      proxies: [
        proxy({
          name: "nginx",
          trust: exclusiveConnection("only nginx has access to the socket"),
          reads: { forwardedFor: 1 },
        }),
      ],
    });
    const headers = new Headers({ "x-forwarded-for": "203.0.113.7" });
    expect(
      nginx.resolve({ connection: { kind: ConnectionKind.UNIX_SOCKET }, headers }).client,
    ).toMatchObject({
      ip: "203.0.113.7",
      assurance: "STRONG",
    });
    expect(nginx.resolve({ connection: tcp("198.51.100.9"), headers }).stoppedAt).toEqual({
      proxy: "nginx",
      reason: "NOT_TRUSTED",
    });
  });

  describe("Cloudflare on some hostnames", () => {
    const bypass = (host?: string) => ({
      connection: tcp("10.10.3.21"),
      headers: new Headers({
        "x-forwarded-for": "198.51.100.9",
        ...(host === undefined ? {} : { host }),
      }),
    });

    it("required: false: direct requests give the load balancer's report, fully trusted, no anomaly", () => {
      const who = new Hopwalk({
        proxies: [awsAlb({ trust: LB }), cloudflare({ trust: cloudflareRanges, required: false })],
      }).resolve(bypass("anything"));
      expect(who.client).toMatchObject({ ip: "198.51.100.9", via: "aws-alb", assurance: "STRONG" });
      expect(who.fullyTrusted).toBe(true);
      expect(codes(who)).toEqual([]);
    });

    it("a function listing the hosts that skip Cloudflare: the same there; any other host, an empty one or none is required", () => {
      const directHosts = new Set(["direct.example.com"]);
      const hopwalk = new Hopwalk({
        proxies: [
          awsAlb({ trust: LB }),
          cloudflare({
            trust: cloudflareRanges,
            required: (input) => !directHosts.has(input.headers.get("host") ?? ""),
          }),
        ],
      });
      expect(codes(hopwalk.resolve(bypass("direct.example.com")))).toEqual([]);
      for (const host of ["api.example.com", "", undefined]) {
        expect(codes(hopwalk.resolve(bypass(host)))).toEqual(["REQUIRED_PROXY_NOT_TRUSTED"]);
      }
    });

    it("a throw, a promise or any value but false counts as required", () => {
      for (const required of [
        () => {
          throw new Error("x");
        },
        async () => false,
        () => 0,
        () => "false",
      ]) {
        const hopwalk = new Hopwalk({
          proxies: [
            awsAlb({ trust: LB }),
            cloudflare({ trust: cloudflareRanges, required: required as unknown as () => boolean }),
          ],
        });
        expect(codes(hopwalk.resolve(bypass("direct.example.com")))).toContain(
          "REQUIRED_PROXY_NOT_TRUSTED",
        );
      }
    });
  });

  it("Cloudflare or Fastly: the passing member's report; neither: a failed check at cdn; both: AMBIGUOUS_PROXY", () => {
    const fastly = proxy({
      name: "fastly",
      trust: ["151.101.0.0/16"],
      reads: { header: "fastly-client-ip" },
    });
    const hopwalk = new Hopwalk({
      proxies: [
        awsAlb({ trust: LB }),
        oneOf({ name: "cdn", members: [cloudflare({ trust: cloudflareRanges }), fastly] }),
      ],
    });
    const at = (edge: string) =>
      hopwalk.resolve({
        connection: tcp("10.10.3.21"),
        headers: new Headers({
          "x-forwarded-for": `203.0.113.7, ${edge}`,
          "cf-connecting-ip": "203.0.113.7",
          "fastly-client-ip": "198.51.100.7",
        }),
      });
    expect(at("172.68.4.9").client).toMatchObject({ ip: "203.0.113.7", via: "cloudflare" });
    expect(at("151.101.1.1").client).toMatchObject({ ip: "198.51.100.7", via: "fastly" });
    expect(at("192.0.2.1").stoppedAt).toEqual({ proxy: "cdn", reason: "NOT_TRUSTED" });
    const overlapping = proxy({
      name: "fastly",
      trust: ["172.68.0.0/16", "151.101.0.0/16"],
      reads: { header: "fastly-client-ip" },
    });
    const both = new Hopwalk({
      proxies: [
        awsAlb({ trust: LB }),
        oneOf({ name: "cdn", members: [cloudflare({ trust: cloudflareRanges }), overlapping] }),
      ],
    });
    const ambiguous = both.resolve({
      connection: tcp("10.10.3.21"),
      headers: new Headers({
        "x-forwarded-for": "203.0.113.7, 172.68.4.9",
        "cf-connecting-ip": "203.0.113.7",
      }),
    });
    expect(codes(ambiguous)).toEqual(["AMBIGUOUS_PROXY"]);
  });

  it("a health check on a proxy with several declared reads, where one carries a value: an ordinary walk", () => {
    const gateway = defineProxy({
      name: "gateway",
      reads: { headers: ["x-gateway-client", "x-gateway-alt"], forwardedFor: 1 },
      healthCheck: { userAgent: "GatewayProbe/1.0" },
      trust: ["10.20.0.0/16"],
      read: (at) => at.header("x-gateway-client"),
    });
    const hopwalk = new Hopwalk({ proxies: [gateway] });
    const health = hopwalk.resolve({
      connection: tcp("10.20.0.5"),
      headers: new Headers({ "user-agent": "GatewayProbe/1.0" }),
    });
    expect(health.stoppedAt?.reason).toBe("STARTED_AT_PROXY");
    const ordinary = hopwalk.resolve({
      connection: tcp("10.20.0.5"),
      headers: new Headers({ "user-agent": "GatewayProbe/1.0", "x-forwarded-for": "203.0.113.7" }),
    });
    expect(ordinary.stoppedAt).toEqual({ proxy: "gateway", reason: "REPORT_MISSING" });
  });

  it("two requests on one connection with different reports: two results", () => {
    const hopwalk = new Hopwalk({ proxies: [awsAlb({ trust: LB })] });
    const first = hopwalk.resolve({
      connection: tcp("10.10.3.21"),
      headers: new Headers({ "x-forwarded-for": "203.0.113.7" }),
    });
    const second = hopwalk.resolve({
      connection: tcp("10.10.3.21"),
      headers: new Headers({ "x-forwarded-for": "198.51.100.9" }),
    });
    expect([first.client?.ip, second.client?.ip]).toEqual(["203.0.113.7", "198.51.100.9"]);
  });

  it("clientWith with requireFullyTrusted: false on a health check: nothing", () => {
    const who = new Hopwalk({ proxies: [awsAlb({ trust: LB })] }).resolve({
      connection: tcp("10.10.3.21"),
      headers: new Headers({ "user-agent": "ELB-HealthChecker/2.0" }),
    });
    expect(
      who.clientWith({
        minimumAssurance: Assurance.WEAK,
        requireFullyTrusted: false,
      }),
    ).toBeUndefined();
  });

  describe("the trust grammar", () => {
    const token = credential("token", (input) => input.headers.get("x-token") === "s");
    const at = (trust: unknown, extra: Record<string, string> = {}) =>
      new Hopwalk({
        proxies: [proxy({ name: "edge", trust: trust as never, reads: { forwardedFor: 1 } })],
      }).resolve({
        connection: tcp("10.0.0.1"),
        headers: new Headers({ "x-forwarded-for": "203.0.113.7", ...extra }),
      });

    it("an IpRanges and a credential: all must pass, the strongest part", () => {
      expect(at([ipRanges(["10.0.0.0/8"]), token], { "x-token": "s" }).client).toMatchObject({
        ip: "203.0.113.7",
        assurance: "STRONG",
      });
      expect(at([ipRanges(["10.0.0.0/8"]), token]).stoppedAt?.reason).toBe("NOT_TRUSTED");
      expect(at([ipRanges(["192.168.0.0/16"]), token], { "x-token": "s" }).stoppedAt?.reason).toBe(
        "NOT_TRUSTED",
      );
    });

    it("a string list: ranges, shared", () => {
      expect(at(["10.0.0.0/8"]).client?.assurance).toBe("WEAK");
    });

    it("refuses an exclusive connection in a list, two IpRanges, null and a list with no credential", () => {
      const socket = exclusiveConnection("only nginx has access to the socket");
      expect(() => at([socket])).toThrow(configError(ConfigErrorCode.CONNECTION_WITH_OTHERS));
      expect(() => at([socket, token])).toThrow(
        configError(ConfigErrorCode.CONNECTION_WITH_OTHERS),
      );
      expect(() => at([ipRanges(["10.0.0.0/8"]), ipRanges(["192.168.0.0/16"]), token])).toThrow(
        configError(ConfigErrorCode.TRUST_TWO_RANGE_SETS),
      );
      expect(() => at(null)).toThrow(configError(ConfigErrorCode.INVALID_TRUST));
      expect(() => at([ipRanges(["10.0.0.0/8"])])).toThrow(
        configError(ConfigErrorCode.INVALID_TRUST),
      );
    });

    it("cloudflare({ trust: credential(...) }): the credential alone, Cloudflare's ranges no longer checked", () => {
      const cloudflareProxy = cloudflare({
        trust: credential("origin-pull", (input) => input.headers.get("x-cert") === "ok"),
      });
      const who = new Hopwalk({ proxies: [cloudflareProxy] }).resolve({
        connection: tcp("192.0.2.1"),
        headers: new Headers({ "cf-connecting-ip": "203.0.113.7", "x-cert": "ok" }),
      });
      expect(who.client).toMatchObject({ ip: "203.0.113.7", assurance: "STRONG" });
    });
  });

  it("a single-address header as two lines and as one line with a comma, through nodeInput and a Web Headers: the same result; an empty line: REPORT_INVALID", () => {
    const hopwalk = new Hopwalk({
      proxies: [awsAlb({ trust: LB }), cloudflare({ trust: cloudflareRanges })],
    });
    const fromNode = nodeInput({
      socket: { remoteAddress: "10.10.3.21" },
      rawHeaders: [
        "X-Forwarded-For",
        "203.0.113.7, 172.68.4.9",
        "CF-Connecting-IP",
        "203.0.113.7",
        "cf-connecting-ip",
        "198.51.100.9",
      ],
    });
    const web = new Headers();
    web.append("x-forwarded-for", "203.0.113.7, 172.68.4.9");
    web.append("cf-connecting-ip", "203.0.113.7");
    web.append("cf-connecting-ip", "198.51.100.9");
    const comma = new Headers({
      "x-forwarded-for": "203.0.113.7, 172.68.4.9",
      "cf-connecting-ip": "203.0.113.7, 198.51.100.9",
    });
    for (const input of [
      fromNode,
      { connection: tcp("10.10.3.21"), headers: web },
      { connection: tcp("10.10.3.21"), headers: comma },
    ]) {
      const who = hopwalk.resolve(input);
      expect(codes(who)).toEqual(["DUPLICATE_HEADER", "REPORT_INVALID"]);
      expect(who.stoppedAt).toEqual({ proxy: "cloudflare", reason: "REPORT_INVALID" });
    }
    const empty = hopwalk.resolve({
      connection: tcp("10.10.3.21"),
      headers: new Headers({
        "x-forwarded-for": "203.0.113.7, 172.68.4.9",
        "cf-connecting-ip": "",
      }),
    });
    expect(empty.stoppedAt).toEqual({ proxy: "cloudflare", reason: "REPORT_INVALID" });
  });

  it("resolve taken off a constructed instance works", () => {
    const { resolve } = new Hopwalk();
    expect(resolve({ connection: tcp("203.0.113.7"), headers: new Headers() }).client?.ip).toBe(
      "203.0.113.7",
    );
  });

  it("a connection given as a bare string: INTERNAL_ERROR at run time", () => {
    const who = new Hopwalk().resolve({
      connection: "203.0.113.7",
      headers: new Headers(),
    } as unknown as HopwalkInput);
    expect(who.client).toBeUndefined();
    expect(codes(who)).toEqual(["INTERNAL_ERROR"]);
  });

  it("nodeInput on a TCP request whose peer left: NO_CONNECTION, the request not failed", () => {
    const who = new Hopwalk({ proxies: [awsAlb({ trust: LB })] }).resolve(
      nodeInput({ socket: { remoteAddress: undefined }, rawHeaders: [] }),
    );
    expect(who.stoppedAt).toEqual({ proxy: "connection", reason: "NO_CONNECTION" });
  });

  it("the unreadable input with a first proxy on an exclusive connection: no client, INTERNAL_ERROR, never strong", () => {
    const nginx = new Hopwalk({
      proxies: [
        proxy({
          name: "nginx",
          trust: exclusiveConnection("only nginx has access to the socket"),
          reads: { forwardedFor: 1 },
        }),
      ],
    });
    const who = nginx.resolve(unreadableInput());
    expect(who.client).toBeUndefined();
    expect(codes(who)).toEqual(["INTERNAL_ERROR"]);
  });

  it("an edge proxy with allowPrivate reporting a private address; a positional proxy beyond it refused at start", () => {
    const office = proxy({
      name: "office",
      trust: ipRanges(["10.8.0.0/16"]),
      reads: { header: "x-office-client", appendsForwardedFor: false },
      edge: { allowPrivate: true },
    });
    const who = new Hopwalk({ proxies: [office] }).resolve({
      connection: tcp("10.8.0.1"),
      headers: new Headers({ "x-office-client": "192.168.4.4" }),
    });
    expect(who.client?.ip).toBe("192.168.4.4");
    expect(() => new Hopwalk({ proxies: [office, awsAlb({ trust: LB })] })).toThrow(
      configError(ConfigErrorCode.POSITIONAL_READ_BEYOND),
    );
  });

  it("nginx read through X-Real-IP with a load balancer further out: refused, then starts with appendsForwardedFor: false", () => {
    const nginx = (appendsForwardedFor?: false) =>
      proxy({
        name: "nginx",
        trust: ipRanges(specialRanges.loopback),
        reads: { header: "x-real-ip", appendsForwardedFor },
      });
    expect(() => new Hopwalk({ proxies: [nginx(), awsAlb({ trust: LB })] })).toThrow(
      configError(ConfigErrorCode.HEADER_READ_BEFORE_POSITIONAL),
    );
    expect(() => new Hopwalk({ proxies: [nginx(false), awsAlb({ trust: LB })] })).not.toThrow();
  });

  it("behind the default Cloudflare proxy, at least WEAK gives the visitor; at least STRONG gives nothing and warns once", () => {
    const onWarning = vi.fn();
    const hopwalk = new Hopwalk({
      proxies: [awsAlb({ trust: LB }), cloudflare({ trust: cloudflareRanges })],
      onWarning,
    });
    const who = hopwalk.resolve({
      connection: tcp("10.10.3.21"),
      headers: new Headers({
        "x-forwarded-for": "203.0.113.7, 172.68.4.9",
        "cf-connecting-ip": "203.0.113.7",
      }),
    });
    expect(who.clientWith({ minimumAssurance: Assurance.WEAK })?.ip).toBe("203.0.113.7");
    expect(onWarning).not.toHaveBeenCalled();
    expect(who.clientWith({ minimumAssurance: Assurance.STRONG })).toBeUndefined();
    who.clientWith({ minimumAssurance: Assurance.STRONG });
    expect(onWarning.mock.calls.map(([warning]) => warning.code)).toEqual([
      "ASSURANCE_UNREACHABLE",
    ]);
  });

  it("a test with the load balancer's address given through the input runs the real checks: the test token is believed", () => {
    const hopwalk = new Hopwalk({
      proxies: [awsAlb({ trust: LB }), cloudflare({ trust: cloudflareRanges }), web],
    });
    const who = hopwalk.resolve({
      connection: { kind: ConnectionKind.TCP, address: "10.10.3.21" },
      headers: new Headers({
        "x-forwarded-for": "203.0.113.7, 172.68.4.9",
        "cf-connecting-ip": "203.0.113.7",
        authorization: "Bearer web",
        "x-web-visitor-ip": "198.51.100.4",
      }),
    });
    expect(who.client).toMatchObject({ ip: "198.51.100.4", via: "web" });
    expect(who.fullyTrusted).toBe(true);
    expect(codes(who)).toEqual([]);
  });

  it("a connection outside the forms is unreadable, INTERNAL_ERROR", () => {
    const who = new Hopwalk().resolve({
      connection: { kind: "quic", address: "203.0.113.7" },
      headers: new Headers(),
    } as unknown as HopwalkInput);
    expect(who.connection.kind).toBe("UNREADABLE");
    expect(codes(who)).toEqual(["INTERNAL_ERROR"]);
  });
});
