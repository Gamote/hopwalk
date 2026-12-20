import { cloudflareRanges } from "@hopwalk/ranges-cloudflare";
import {
  AnomalyClass,
  credential,
  defineProxy,
  type ExtraOfProxy,
  ipRanges,
  type NamesOfProxy,
  specialRanges,
} from "hopwalk";
import { expectTypeOf, test } from "vitest";
import {
  type CloudflareAnomalyCode,
  type CloudflareCodes,
  cloudflare,
  PseudoIpv4,
} from "./index.js";

test("its options and its registered codes", () => {
  cloudflare({
    trust: cloudflareRanges,
    zone: { pseudoIpv4: PseudoIpv4.ADD_HEADER, trueClientIp: true, removeVisitorIpHeaders: false },
    workerZones: ["example.com"],
    required: false,
    treatAsStrong: "the load balancer verifies our origin-pull certificate",
    name: "cf-zone-b",
  });
  cloudflare({ trust: cloudflareRanges, zone: { pseudoIpv4: "OVERWRITE_HEADERS" } });
  cloudflare({ trust: ["173.245.48.0/20"] });
  const cfOriginPull = cloudflare({
    trust: [
      ipRanges(cloudflareRanges),
      credential(
        "origin-pull",
        (input) => input.headers.get("x-client-cert-verified") === "SUCCESS",
      ),
    ],
  });
  expectTypeOf<
    ExtraOfProxy<typeof cfOriginPull>["credentials"]
  >().toEqualTypeOf<"cloudflare.origin-pull">();
  const cfDefault = cloudflare({ trust: cloudflareRanges });
  expectTypeOf<NamesOfProxy<typeof cfDefault>>().toEqualTypeOf<"cloudflare">();
  expectTypeOf<
    ExtraOfProxy<typeof cfOriginPull>["codes"]["FOREIGN_WORKER"]
  >().toEqualTypeOf<"INTEGRITY">();
  expectTypeOf<
    ExtraOfProxy<typeof cfOriginPull>["codes"]["UNEXPECTED_CLOUDFLARE_HEADER"]
  >().toEqualTypeOf<"SUSPICIOUS">();
  expectTypeOf<
    ExtraOfProxy<typeof cfOriginPull>["codes"]["CLOUDFLARE_WORKER"]
  >().toEqualTypeOf<"INFO">();
  expectTypeOf<CloudflareAnomalyCode>().toEqualTypeOf<keyof CloudflareCodes>();
});

test("trust is required, the zone's settings are spelt as Cloudflare spells them", () => {
  // @ts-expect-error trust is required
  cloudflare({});
  // @ts-expect-error a misspelt option
  cloudflare({ name: "cdn", trusst: cloudflareRanges });
  // @ts-expect-error the setting is OverwriteHeaders
  cloudflare({ trust: cloudflareRanges, zone: { pseudoIpv4: PseudoIpv4.Overwrite } });
  // @ts-expect-error the setting is "OVERWRITE_HEADERS"
  cloudflare({ trust: cloudflareRanges, zone: { pseudoIpv4: "overwrite" } });
  // @ts-expect-error a range list inside a list
  cloudflare({ trust: [cloudflareRanges, "10.0.0.0/8"] });
  // @ts-expect-error null is not a trust
  cloudflare({ trust: null });
  // @ts-expect-error required is a boolean or a synchronous function
  cloudflare({ trust: cloudflareRanges, required: async () => true });
  // @ts-expect-error required receives the input without a request
  cloudflare({ trust: cloudflareRanges, required: (input) => input.request !== undefined });
});

// A preset copied outside the library: Cloudflare's Class E pseudo IPv4 read as a parsed address and
// tested against specialRanges, never reported.
test("a copy of the preset compiles against the public entry alone", () => {
  const cloudflareSet = ipRanges(cloudflareRanges);
  defineProxy({
    name: "copied-cloudflare",
    reads: { headers: ["cf-connecting-ip", "cf-connecting-ipv6"], forwardedFor: 1 },
    anomalies: { UNEXPECTED_CLOUDFLARE_HEADER: AnomalyClass.SUSPICIOUS },
    edge: true,
    trust: (at) => at.inRanges(cloudflareSet) ?? at.reject("NOT_TRUSTED"),
    read: (at) => {
      const connecting = at.parsed("cf-connecting-ip");
      if (connecting !== undefined && specialRanges.classE.has(connecting))
        return at.header("cf-connecting-ipv6");
      at.parsedForwardedFor(1);
      return at.header("cf-connecting-ip");
    },
    view: (at) => ({ reported: at.report, connectingIp: at.parsed("cf-connecting-ip") }),
  });
});
