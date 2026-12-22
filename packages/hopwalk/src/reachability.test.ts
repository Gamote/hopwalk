import { describe, expect, it } from "vitest";
import { defineProxy, exclusiveConnection, ipRanges, oneOf, proxy } from "./index.js";
import { computeReachability } from "./reachability.js";
import { checkSettings } from "./settings.js";

const lb = proxy({
  name: "lb",
  trust: ipRanges(["10.10.0.0/16"], {
    exclusive: "the task security group admits only the load balancer",
  }),
  reads: { forwardedFor: 1 },
});
const socket = proxy({
  name: "socket",
  trust: exclusiveConnection("only nginx has access to the socket"),
  reads: { forwardedFor: 1 },
});
const shared = { trust: ["198.51.100.0/24"], reads: { forwardedFor: 1 } } as const;
const gatewayRanges = ipRanges(["10.20.0.0/16"]);
const gateway = defineProxy({
  name: "gateway",
  reads: { forwardedFor: 1 },
  trust: (at) => at.inRanges(gatewayRanges),
  read: (at) => at.forwardedFor(1),
});

/** Per via, the assurances a fully trusted client can have. */
function reachable(proxies: readonly unknown[]) {
  const byVia = computeReachability(checkSettings({ proxies }).settings.positions);
  return Object.fromEntries([...byVia].map(([via, set]) => [via, [...set].sort()]));
}

describe("which assurances a chain can reach", () => {
  it.each([
    ["no proxies give the connection, STRONG", [], { connection: ["STRONG"] }],
    [
      "a proxy on shared ranges gives WEAK only",
      [proxy({ name: "edge", ...shared })],
      { edge: ["WEAK"] },
    ],
    ["an exclusive connection gives STRONG", [socket], { socket: ["STRONG"] }],
    [
      "a STRONG proxy behind a WEAK one stays WEAK",
      [proxy({ name: "edge", ...shared }), lb],
      { lb: ["WEAK"] },
    ],
    [
      "a proxy that is not required lets the address before it be fully trusted",
      [lb, proxy({ name: "edge", ...shared, required: false })],
      { lb: ["STRONG"], edge: ["WEAK"] },
    ],
    [
      "a proxy whose required is a function may not be required",
      [lb, proxy({ name: "edge", ...shared, required: () => true })],
      { lb: ["STRONG"], edge: ["WEAK"] },
    ],
    [
      "a oneOf gives each member",
      [oneOf({ name: "front", members: [socket, proxy({ name: "edge", ...shared })] })],
      { socket: ["STRONG"], edge: ["WEAK"] },
    ],
    [
      "a list gives its last proxy, and what isn't required there may be skipped",
      [
        oneOf({
          name: "way-in",
          members: [
            [lb, proxy({ name: "edge", ...shared })],
            [socket, proxy({ name: "inner", ...shared, required: false })],
          ],
        }),
      ],
      { edge: ["WEAK"], socket: ["STRONG"], inner: ["WEAK"] },
    ],
    [
      "what follows a oneOf follows each of its lists",
      [
        oneOf({ name: "way-in", members: [[lb, proxy({ name: "edge", ...shared })], gateway] }),
        proxy({ name: "last", trust: ["203.0.113.0/24"], reads: { forwardedFor: 1 } }),
      ],
      { last: ["WEAK"] },
    ],
    [
      "a proxy trusted by a function may give STRONG or WEAK",
      [gateway],
      { gateway: ["STRONG", "WEAK"] },
    ],
  ])("%s", (_, proxies, expected) => {
    expect(reachable(proxies)).toEqual(expected);
  });
});
