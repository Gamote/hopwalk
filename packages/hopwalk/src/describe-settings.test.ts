import { describe, expect, it } from "vitest";
import { acme, acmeRanges, loadBalancer } from "../test/example-proxies.js";
import {
  Assurance,
  credential,
  defineProxy,
  exclusiveConnection,
  Hopwalk,
  type HopwalkWarning,
  ipRanges,
  oneOf,
  proxy,
  specialRanges,
} from "./index.js";

const LB = ipRanges(["10.10.0.0/16"], {
  exclusive: "the task security group admits only the load balancer",
});
const alb = () => loadBalancer({ trust: LB });
const ours = (onWarning?: (warning: HopwalkWarning) => void) =>
  new Hopwalk({
    proxies: [alb(), acme({ trust: acmeRanges })],
    onWarning,
  });
/** The lines of a description, without their indentation. */
const lines = (text: string) => text.split("\n").map((line) => line.trim());

describe("describeSettings()", () => {
  it("says there are no proxies", () => {
    const text = new Hopwalk().describeSettings();
    expect(text).toContain("no proxies: the client is the connection");
    expect(text.split("\n")).toEqual([
      "no proxies: the client is the connection",
      "a fully trusted client can come via: connection (STRONG)",
      "on a platform such as AWS Lambda, no client is STRONG unless the connection says treatAsStrong",
      "visitor needs a STRONG address, because minimumAssurance is left out",
    ]);
  });

  it.each([
    [Assurance.STRONG, "visitor needs a STRONG address"],
    [Assurance.WEAK, "visitor may have a WEAK address"],
  ])("says how sure visitor has to be: %s", (minimumAssurance, line) => {
    expect(lines(new Hopwalk({ minimumAssurance }).describeSettings()).at(-1)).toBe(line);
  });

  it("says what a platform changes only when the settings can give a STRONG client", () => {
    const platforms = expect.stringContaining("on a platform such as AWS Lambda");
    const strong = new Hopwalk({ proxies: [alb()] }).describeSettings();
    const weak = ours().describeSettings();
    const optional = new Hopwalk({
      proxies: [acme({ trust: acmeRanges, required: false })],
    }).describeSettings();
    expect(strong).toEqual(platforms);
    expect(weak).not.toEqual(platforms);
    expect(optional).toEqual(platforms);
  });

  it("prints every proxy with its check and what its assurance rests on, and what can be fully trusted", () => {
    const text = ours().describeSettings();
    expect(text).toContain("load-balancer");
    expect(text).toContain(
      "exclusive: STRONG, because the task security group admits only the load balancer",
    );
    expect(text).toContain("shared: WEAK");
    expect(text).toContain("a fully trusted client can come via: acme (WEAK)");
    expect(text).not.toContain("load-balancer (STRONG)");
  });

  it.each([
    [
      "headers, values and X-Forwarded-For entries",
      defineProxy({
        name: "gateway",
        reads: {
          headers: ["x-gateway-client", "x-gateway-host"],
          values: ["x-gateway-zone", "x-gateway-id"],
          forwardedFor: 1,
        },
        trust: ["10.20.0.0/16"],
        read: (at) => at.forwardedFor(1),
      }),
      "headers x-gateway-client, x-gateway-host; values x-gateway-zone, x-gateway-id; X-Forwarded-For, 1 entry",
    ],
    [
      "X-Forwarded-For entries alone",
      proxy({ name: "ingress", trust: ["10.0.0.0/8"], reads: { forwardedFor: 2 } }),
      "X-Forwarded-For, 2 entries",
    ],
    [
      "Forwarded, which has the protocol as well",
      proxy({ name: "ingress", trust: ["10.0.0.0/8"], reads: { forwarded: 1 } }),
      "Forwarded, 1 entry, with its proto",
    ],
    [
      "Forwarded beside the protocol in a header",
      proxy({
        name: "ingress",
        trust: ["10.0.0.0/8"],
        reads: { forwarded: 2, protocol: "x-forwarded-proto" },
      }),
      "Forwarded, 2 entries; the protocol in x-forwarded-proto",
    ],
    [
      "the PROXY protocol source",
      proxy({ name: "nlb", trust: ["10.0.0.0/8"], reads: { proxyProtocol: true } }),
      "the PROXY protocol source",
    ],
    [
      "the protocol in a header",
      proxy({
        name: "nginx",
        trust: ["10.0.0.0/8"],
        reads: { forwardedFor: 1, protocol: "X-Forwarded-Proto" },
      }),
      "X-Forwarded-For, 1 entry; the protocol in x-forwarded-proto",
    ],
    [
      "the protocol by a function, which wins over a header",
      defineProxy({
        name: "gateway",
        trust: ["10.0.0.0/8"],
        reads: { forwardedFor: 1, values: ["x-kind"], protocol: "x-forwarded-proto" },
        read: (at) => at.forwardedFor(1),
        protocol: (at) => at.value("x-kind"),
      }),
      "values x-kind; X-Forwarded-For, 1 entry; the protocol by its own function",
    ],
    [
      "the host in a header",
      proxy({
        name: "gateway",
        trust: ["10.0.0.0/8"],
        reads: { forwardedFor: 1, host: "X-Forwarded-Host" },
      }),
      "X-Forwarded-For, 1 entry; the host in x-forwarded-host",
    ],
    [
      "nothing",
      defineProxy({
        name: "gate",
        reads: {},
        trust: ["10.0.0.0/8"],
        read: (at) => at.stop("REPORT_MISSING"),
      }),
      "nothing",
    ],
  ])("prints what a proxy reads: %s", (_, reader, read) => {
    expect(lines(new Hopwalk({ proxies: [reader] }).describeSettings())).toContain(
      `reads: ${read}`,
    );
  });

  it.each<[string, readonly string[] | undefined, readonly string[]]>([
    ["nothing without hosts", undefined, []],
    [
      "the names in the form in which they are compared",
      ["Shop.example:443", "*.shops.example"],
      ["host is one of: shop.example, *.shops.example"],
    ],
    [
      "that * takes any name",
      ["shop.example", "*"],
      ["host may be any name, because hosts has *, so your app has to check it"],
    ],
  ])("says about the host: %s", (_, hosts, expected) => {
    const said = lines(new Hopwalk({ hosts }).describeSettings());
    expect(said.filter((line) => line.startsWith("host"))).toEqual(expected);
  });

  it("names the proxies that leave the protocol out, where a visitor can come through them last", () => {
    const reads = { forwardedFor: 1 } as const;
    const says = { forwardedFor: 1, protocol: "x-forwarded-proto" } as const;
    const inner = proxy({
      name: "inner",
      trust: ["10.1.0.0/16"],
      reads: { ...reads, appendsForwarded: false },
    });
    const outer = (name: string, trust: string, protocol: boolean) =>
      proxy({ name, trust: [trust], reads: protocol ? says : reads });
    const said = (proxies: ConstructorParameters<typeof Hopwalk>[0]) =>
      lines(new Hopwalk(proxies).describeSettings()).filter((line) => line.includes("protocol is"));
    expect(said({ proxies: [inner, outer("cdn", "10.2.0.0/16", true)] })).toEqual([]);
    expect(said({ proxies: [] })).toEqual([]);
    const ways = oneOf({
      name: "way-in",
      members: [
        outer("a", "10.3.0.0/16", false),
        outer("b", "10.4.0.0/16", true),
        outer("c", "10.5.0.0/16", false),
        proxy({ name: "e", trust: ["10.7.0.0/16"], reads: { forwarded: 1 } }),
        defineProxy({
          name: "d",
          trust: ["10.6.0.0/16"],
          reads,
          read: (at) => at.forwardedFor(1),
          protocol: () => "https",
        }),
      ],
    });
    expect(said({ proxies: [inner, ways] })).toEqual([
      "protocol is undefined for a client via: a, c, because reads.protocol is left out",
    ]);
  });

  it("prints the declarations that silently change results when wrong", () => {
    const nginx = proxy({
      name: "nginx",
      trust: ipRanges(specialRanges.loopback),
      reads: { header: "x-real-ip", appendsForwardedFor: false },
    });
    const office = proxy({
      name: "office",
      trust: ["10.8.0.0/16"],
      reads: { header: "x-office" },
      edge: { allowPrivate: true },
    });
    const cdn = acme({ trust: acmeRanges, required: () => true });
    expect(new Hopwalk({ proxies: [nginx, alb(), cdn] }).describeSettings()).toContain(
      "appendsForwardedFor: false",
    );
    expect(new Hopwalk({ proxies: [office] }).describeSettings()).toContain("allowPrivate: true");
    expect(new Hopwalk({ proxies: [alb(), cdn] }).describeSettings()).toContain(
      "required is a function",
    );
    expect(new Hopwalk({ proxies: [alb(), cdn] }).describeSettings()).not.toContain("appends");
    const ingress = proxy({
      name: "ingress",
      trust: ["10.0.0.0/8"],
      reads: { forwardedFor: 1, appendsForwarded: false },
    });
    const outer = proxy({ name: "outer", trust: ["192.0.2.0/24"], reads: { forwarded: 1 } });
    const line = "declares appendsForwarded: false: it appends nothing to Forwarded";
    expect(lines(new Hopwalk({ proxies: [ingress, outer] }).describeSettings())).toContain(line);
    expect(lines(new Hopwalk({ proxies: [ingress] }).describeSettings())).not.toContain(line);
    const pods = { trust: ["10.0.0.0/16"], reads: { forwardedFor: 1 } } as const;
    const described = (repeats: boolean) =>
      lines(new Hopwalk({ proxies: [proxy({ ...pods, repeats })] }).describeSettings());
    expect(described(true)).toContain("repeats: one or more of them, one behind the other");
    expect(described(false).join()).not.toContain("repeats");
    const probed = proxy({
      name: "ingress",
      trust: ["10.0.0.0/8"],
      reads: { forwardedFor: 1 },
      healthCheck: { userAgent: "kube-probe/1.31" },
    });
    expect(lines(new Hopwalk({ proxies: [probed, alb()] }).describeSettings())).toEqual(
      expect.arrayContaining([
        'health check: User-Agent "kube-probe/1.31"',
        'health check: User-Agent "Health-Check/1", when first',
      ]),
    );
  });

  it.each([
    [
      "a proxy by default",
      proxy({ name: "lb", trust: ["10.0.0.0/8"], reads: { forwardedFor: 1 } }),
      "required",
    ],
    [
      "a proxy with required: false",
      proxy({ name: "lb", trust: ["10.0.0.0/8"], reads: { forwardedFor: 1 }, required: false }),
      "not required: a request may go around it",
    ],
    [
      "a proxy with a required function",
      proxy({
        name: "lb",
        trust: ["10.0.0.0/8"],
        reads: { forwardedFor: 1 },
        required: () => true,
      }),
      "required is a function of the request: a request may go around it only when that returns false",
    ],
    [
      "a oneOf with required: false, said once and not per member",
      oneOf({
        name: "cdn",
        members: [
          acme({ trust: acmeRanges }),
          proxy({
            name: "fastly",
            trust: ["151.101.0.0/16"],
            reads: { header: "fastly-client-ip" },
          }),
        ],
        required: false,
      }),
      "not required: a request may go around it",
    ],
  ])("says whether a request may go around it, for %s", (_, position, said) => {
    const text = lines(new Hopwalk({ proxies: [position] }).describeSettings());
    expect(text.filter((line) => line.includes("required"))).toEqual([said]);
  });

  it("prints treatAsStrong reasons, and credential names, never a function body", () => {
    const signed = proxy({
      name: "edge",
      trust: [
        ipRanges(["198.51.100.0/24"]),
        credential("signature", (input) => input.headers.get("x-sig") === "secret-value"),
      ],
      reads: { forwardedFor: 1 },
      treatAsStrong: "the edge signs every request",
    });
    const text = new Hopwalk({ proxies: [signed] }).describeSettings();
    expect(text).toContain("credential edge.signature");
    expect(text).toContain("treated as strong: the edge signs every request");
    expect(text).not.toContain("secret-value");
    const checked = defineProxy({
      name: "gateway",
      reads: { forwardedFor: 1 },
      credentials: ["token", "cert"],
      trust: (at) =>
        at.all(
          at.credential("token", (input) => input.headers.get("x-sig") === "secret-value"),
          at.credential("cert", (input) => input.headers.get("x-cert") === "secret-cert"),
        ),
      read: (at) => at.forwardedFor(1),
    });
    const checkedText = new Hopwalk({ proxies: [checked] }).describeSettings();
    expect(lines(checkedText)).toContain(
      "trusted by: a trust function, with the credentials gateway.token, gateway.cert; its assurance is known only per request",
    );
    expect(checkedText).not.toContain("secret-value");
    const ranged = defineProxy({
      name: "gateway",
      reads: { forwardedFor: 1 },
      trust: (at) => at.inRanges(ipRanges(["10.20.0.0/16"])),
      read: (at) => at.forwardedFor(1),
    });
    expect(lines(new Hopwalk({ proxies: [ranged] }).describeSettings())).toContain(
      "trusted by: a trust function; its assurance is known only per request",
    );
  });

  it("prints the lists of a oneOf in full, a oneOf inside one too", () => {
    const at = (name: string, range: string, required?: false) =>
      proxy({ name, trust: [range], reads: { forwardedFor: 1 }, required });
    const text = new Hopwalk({
      proxies: [
        oneOf({
          name: "way-in",
          members: [
            [
              at("inner", "10.10.0.0/16"),
              oneOf({
                name: "cdn",
                members: [
                  [at("shield", "192.0.2.0/25"), at("edge", "198.51.100.0/24", false)],
                  at("other", "192.0.2.128/25"),
                ],
              }),
            ],
            at("gateway", "10.50.0.0/16"),
          ],
        }),
      ],
    }).describeSettings();
    const names = text.split("\n").filter((line) => !/trusted by|come via|platform/.test(line));
    expect(names).toEqual([
      "proxies, nearest the app first:",
      "  1. way-in, one of:",
      "     - inner",
      "         reads: X-Forwarded-For, 1 entry",
      "       then cdn, one of:",
      "            - shield",
      "                reads: X-Forwarded-For, 1 entry",
      "              then edge",
      "                     reads: X-Forwarded-For, 1 entry",
      "                     not required: a request may go around it",
      "            - other",
      "                reads: X-Forwarded-For, 1 entry",
      "            required",
      "     - gateway",
      "         reads: X-Forwarded-For, 1 entry",
      "     required",
      "protocol is undefined for a client via: shield, edge, other, gateway, because reads.protocol is left out",
      "visitor needs a STRONG address, because minimumAssurance is left out",
    ]);
    expect(text).toContain(
      "a fully trusted client can come via: shield (WEAK), edge (WEAK), other (WEAK), gateway (WEAK)",
    );
  });

  it("names a oneOf's members and an exclusive connection's reason", () => {
    const fastly = proxy({
      name: "fastly",
      trust: ["151.101.0.0/16"],
      reads: { header: "fastly-client-ip" },
    });
    const text = new Hopwalk({
      proxies: [
        loadBalancer({
          trust: exclusiveConnection("only the load balancer may invoke the function"),
        }),
        oneOf({ name: "cdn", members: [acme({ trust: acmeRanges }), fastly] }),
      ],
    }).describeSettings();
    expect(text).toContain("cdn, one of:");
    expect(text.split("\n")).toEqual(
      expect.arrayContaining([
        "  1. load-balancer",
        "       trusted by: an exclusive connection: STRONG, because only the load balancer may invoke the function",
        "  2. cdn, one of:",
      ]),
    );
  });
});
