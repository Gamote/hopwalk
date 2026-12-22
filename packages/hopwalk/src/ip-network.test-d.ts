import { expectTypeOf, test } from "vitest";
import { ipNetwork, type NetworkSize, type NetworkSizes } from "./index.js";

test("the sizes of a network are ones that a network has", () => {
  const known = { ipv4: 32, ipv6: 64 };
  const sizes: NetworkSizes = known;
  const ip = "203.0.113.7";
  expectTypeOf(ipNetwork(ip, { ipv4: 24, ipv6: 48 })).toEqualTypeOf<string | undefined>();
  ipNetwork(undefined, { ipv4: 1, ipv6: 1 });
  ipNetwork(ip, { ipv4: 32, ipv6: 128 });
  ipNetwork(ip, known);
  ipNetwork(ip, sizes);
  ipNetwork(ip, { ipv4: 24, ipv6: Number("48") });
  ipNetwork(ip, { ipv4: 24, ipv6: known.ipv4 > 24 ? 48 : 56 });
  expectTypeOf<NetworkSize<24, 32>>().toEqualTypeOf<24>();
  // @ts-expect-error nothing
  ipNetwork(ip, { ipv4: 0, ipv6: 48 });
  // @ts-expect-error more than IPv4 has
  ipNetwork(ip, { ipv4: 33, ipv6: 48 });
  // @ts-expect-error more than IPv6 has
  ipNetwork(ip, { ipv4: 24, ipv6: 129 });
  // @ts-expect-error half a bit
  ipNetwork(ip, { ipv4: 24, ipv6: 47.5 });
  // @ts-expect-error one of the two is wrong
  ipNetwork(ip, { ipv4: 24, ipv6: known.ipv4 > 24 ? 200 : 48 });
  // @ts-expect-error a text
  ipNetwork(ip, { ipv4: 24, ipv6: "48" });
  // @ts-expect-error a size left out
  ipNetwork(ip, { ipv4: 24 });
  // @ts-expect-error no sizes
  ipNetwork(ip);
});
