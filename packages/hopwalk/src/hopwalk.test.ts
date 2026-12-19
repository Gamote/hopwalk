import { describe, expect, it, vi } from "vitest";
import { acme, acmeRanges, loadBalancer } from "../test/example-proxies.js";
import { headersOf } from "../test/walk-helpers.js";
import { ConnectionKind, Hopwalk, type HopwalkWarning, ipRanges } from "./index.js";

const LB = ipRanges(["10.10.0.0/16"], {
  exclusive: "the task security group admits only the load balancer",
});
const alb = () => loadBalancer({ trust: LB });
const tcp = (address: string) => ({ kind: ConnectionKind.TCP, address }) as const;
const viaAcme = (extra: Record<string, string> = {}) => ({
  connection: tcp("10.10.3.21"),
  headers: headersOf({
    "x-forwarded-for": "203.0.113.7, 172.68.4.9",
    "acme-client-ip": "203.0.113.7",
    ...extra,
  }),
});
const ours = (onWarning?: (warning: HopwalkWarning) => void) =>
  new Hopwalk({
    proxies: [alb(), acme({ trust: acmeRanges })],
    onWarning,
  });

describe("new Hopwalk()", () => {
  it("with nothing configured gives the connection, strong, fully trusted, and reads no header", () => {
    const get = vi.fn(() => null);
    const who = new Hopwalk().resolve({ connection: tcp("203.0.113.7"), headers: { get } });
    expect(who.client).toEqual({
      ip: "203.0.113.7",
      version: 4,
      via: "connection",
      assurance: "STRONG",
      infrastructure: false,
    });
    expect(who.fullyTrusted).toBe(true);
    expect(get).not.toHaveBeenCalled();
    expect(
      new Hopwalk({}).resolve({ connection: tcp("2001:db8::1"), headers: headersOf() }).client
        ?.version,
    ).toBe(6);
  });

  it("resolves through resolve taken off the instance", () => {
    const { resolve } = ours();
    expect(resolve(viaAcme()).client?.ip).toBe("203.0.113.7");
    expect([viaAcme()].map(ours().resolve)[0]?.client?.via).toBe("acme");
  });

  it("gives two results for two requests on one connection", () => {
    const hopwalk = ours();
    const first = hopwalk.resolve(viaAcme());
    const second = hopwalk.resolve({
      connection: tcp("10.10.3.21"),
      headers: headersOf({
        "x-forwarded-for": "198.51.100.9, 172.68.4.9",
        "acme-client-ip": "198.51.100.9",
      }),
    });
    expect([first.client?.ip, second.client?.ip]).toEqual(["203.0.113.7", "198.51.100.9"]);
  });
});
