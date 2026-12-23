import { expectTypeOf, test } from "vitest";
import {
  credential,
  type ExtraOfProxy,
  exclusiveConnection,
  type HopwalkInput,
  ipRanges,
  type NamesOfProxy,
  proxy,
  specialRanges,
} from "./index.js";

const ranges = ipRanges(["10.0.0.0/8"]);
const ranges2 = ipRanges(["10.0.0.0/8"]);
const socket = exclusiveConnection("only nginx has access to the socket");
const albSubnets: readonly string[] = ["10.10.0.0/16"];
const token = (input: HopwalkInput) => input.headers.get("x-token") === "s";

test("every option, every form of the trust grammar, and each form of reads compile", () => {
  proxy({
    name: "nginx",
    trust: ipRanges(specialRanges.loopback, { exclusive: "only nginx on this host listens" }),
    reads: { forwardedFor: 1 },
    allowPort: true,
    healthCheck: { userAgent: "nginx-health/1" },
    edge: true,
    required: (input) => input.headers.get("host") !== null,
    treatAsStrong: "only nginx can reach the socket",
  });
  proxy({ name: "cluster", trust: albSubnets, reads: { forwardedFor: 1 }, repeats: true });
  const protocol = "x-forwarded-proto";
  proxy({ name: "h", trust: albSubnets, reads: { forwardedFor: 1, protocol } });
  proxy({ name: "i", trust: albSubnets, reads: { header: "x-real-ip", protocol } });
  proxy({ name: "j", trust: albSubnets, reads: { proxyProtocol: true, protocol } });
  proxy({ name: "k", trust: albSubnets, reads: { forwarded: 1, host: "x-forwarded-host" } });
  const signedEdge = proxy({
    name: "signed-edge",
    trust: [ipRanges(["198.51.100.0/24"]), credential("edge-secret", token)],
    reads: { header: "x-edge-client" },
  });
  expectTypeOf<
    ExtraOfProxy<typeof signedEdge>["credentials"]
  >().toEqualTypeOf<"signed-edge.edge-secret">();
  proxy({
    name: "a",
    trust: credential("edge-only", token),
    reads: { header: "x-edge-client" },
  });
  proxy({ name: "b", trust: ["10.0.0.0/8", "fd00::/8"], reads: { forwardedFor: 1 } });
  proxy({ name: "c", trust: albSubnets, reads: { forwardedFor: 1 } });
  proxy({
    name: "e",
    trust: ipRanges([ranges2, "198.51.100.0/24"]),
    reads: { forwardedFor: 1 },
  });
  proxy({
    name: "f",
    trust: [credential("one", token), credential("two", token)],
    reads: { forwardedFor: 1 },
  });
  proxy({ name: "g", trust: [credential("three", token)], reads: { forwardedFor: 1 } });
  proxy({ name: "nginx", trust: socket, reads: { forwardedFor: 1 } });
  proxy({
    name: "office",
    trust: ranges2,
    reads: { header: "x-office-client", appendsForwardedFor: false },
    edge: { allowPrivate: true },
  });
  proxy({ name: "nlb", trust: ["10.10.0.0/20"], reads: { proxyProtocol: true } });
  expectTypeOf<
    NamesOfProxy<ReturnType<typeof proxy<readonly string[]>>>
  >().toEqualTypeOf<"proxy">();
});

test("a trust outside the grammar does not compile", () => {
  proxy({
    name: "x",
    // @ts-expect-error a range list mixed with a credential
    trust: ["10.0.0.0/8", credential("x", token)],
    reads: { forwardedFor: 1 },
  });
  proxy({
    name: "x",
    // @ts-expect-error an exclusive connection is never in a list
    trust: [socket, credential("x", token)],
    reads: { forwardedFor: 1 },
  });
  // @ts-expect-error an exclusive connection is never in a list
  proxy({ name: "x", trust: [socket], reads: { forwardedFor: 1 } });
  // @ts-expect-error an exclusive connection is never in a list
  proxy({ name: "x", trust: [socket, "10.0.0.0/8"], reads: { forwardedFor: 1 } });
  // @ts-expect-error an empty list
  proxy({ name: "x", trust: [], reads: { forwardedFor: 1 } });
  proxy({
    name: "x",
    // @ts-expect-error two IpRanges in one list
    trust: [ranges2, ranges, credential("x", token)],
    reads: { forwardedFor: 1 },
  });
  // @ts-expect-error a set alone needs no list
  proxy({ name: "x", trust: [ranges2], reads: { forwardedFor: 1 } });
  // @ts-expect-error a string
  proxy({ name: "x", trust: "connection", reads: { forwardedFor: 1 } });
  // @ts-expect-error a misspelt option
  proxy({ name: "x", trusts: ["10.0.0.0/8"], reads: { forwardedFor: 1 } });
  proxy({
    name: "x",
    // @ts-expect-error a hand-made set
    trust: { has: () => true, exclusive: undefined },
    reads: { forwardedFor: 1 },
  });
  // @ts-expect-error a hand-made credential
  proxy({ name: "x", trust: { name: "x" }, reads: { forwardedFor: 1 } });
  // @ts-expect-error trust is required
  proxy({ name: "x", reads: { forwardedFor: 1 } });
  // @ts-expect-error two IpRanges in one list
  proxy({ name: "x", trust: [ranges2, ranges], reads: { forwardedFor: 1 } });
  // @ts-expect-error null is not a trust
  proxy({ name: "x", trust: null, reads: { forwardedFor: 1 } });
  proxy({
    name: "x",
    // @ts-expect-error an exclusive connection is never in a list
    trust: [credential("x", token), socket],
    reads: { forwardedFor: 1 },
  });
  proxy({
    name: "a",
    // @ts-expect-error two credential checks with one name
    trust: [credential("token", token), credential("token", token)],
    reads: { header: "x-a" },
  });
});

test("reads takes one form, and each option its own type", () => {
  // @ts-expect-error reads has no default
  proxy({ name: "x", trust: ranges2 });
  // @ts-expect-error one form of reads
  proxy({ name: "x", trust: ranges2, reads: { forwardedFor: 1, header: "x-real-ip" } });
  // @ts-expect-error one form of reads
  proxy({ name: "x", trust: ranges2, reads: { header: "x-real-ip", proxyProtocol: true } });
  proxy({
    name: "x",
    trust: ranges2,
    // @ts-expect-error appendsForwardedFor can only be false
    reads: { header: "x-real-ip", appendsForwardedFor: true },
  });
  // @ts-expect-error appendsForwardedFor goes with another header
  proxy({ name: "x", trust: ranges2, reads: { forwardedFor: 1, appendsForwardedFor: false } });
  proxy({ name: "x", trust: ranges2, reads: { forwarded: 1, appendsForwardedFor: false } });
  proxy({ name: "x", trust: ranges2, reads: { forwardedFor: 1, appendsForwarded: false } });
  // @ts-expect-error appendsForwarded goes with another header
  proxy({ name: "x", trust: ranges2, reads: { forwarded: 1, appendsForwarded: false } });
  // @ts-expect-error one form of reads
  proxy({ name: "x", trust: ranges2, reads: { forwarded: 1, forwardedFor: 1 } });
  // @ts-expect-error edge is true or { allowPrivate: true }
  proxy({ name: "x", trust: ranges2, reads: { forwardedFor: 1 }, edge: false });
  // @ts-expect-error an empty reason
  proxy({ name: "nginx", trust: albSubnets, reads: { forwardedFor: 1 }, treatAsStrong: "" });
  // @ts-expect-error required is a boolean or a synchronous function
  proxy({ name: "x", trust: ranges2, reads: { forwardedFor: 1 }, required: async () => true });
  proxy({
    name: "x",
    trust: ranges2,
    reads: { forwardedFor: 1 },
    // @ts-expect-error required receives the input without a request
    required: (input) => input.request !== undefined,
  });
});
