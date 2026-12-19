import { expectTypeOf, test } from "vitest";
import { acme, acmeRanges } from "../test/example-proxies.js";
import {
  type AnyProxyExtra,
  type NamesOfProxy,
  type OneOfView,
  oneOf,
  type ProxyOf,
  proxy,
} from "./index.js";

type ViewsOfProxy<H> = H extends ProxyOf<infer V, never, AnyProxyExtra> ? V : never;

const albSubnets: readonly string[] = ["10.10.0.0/16"];
const fastly = proxy({
  name: "fastly",
  trust: albSubnets,
  reads: { header: "fastly-client-ip" },
});
const acmeLike = proxy({ name: "acme", trust: albSubnets, reads: { header: "x-acme-client" } });
const acmeDefault = acme({ trust: acmeRanges });

test("a oneOf has two or more members, a name, and a required of its own", () => {
  const cdn = oneOf({ name: "cdn", members: [acmeLike, fastly], required: true });
  expectTypeOf<NamesOfProxy<typeof cdn>>().toEqualTypeOf<"cdn" | "acme" | "fastly">();
  expectTypeOf<ViewsOfProxy<typeof cdn>["cdn"]>().toEqualTypeOf<OneOfView<"acme" | "fastly">>();
  // @ts-expect-error two or more members
  oneOf({ name: "cdn", members: [fastly] });
  // @ts-expect-error two or more members
  oneOf({ name: "cdn", members: [] });
  // @ts-expect-error required is a boolean or a function
  oneOf({ name: "cdn", members: [acmeLike, fastly], required: "yes" });
  oneOf({
    name: "cdn",
    members: [acmeLike, fastly],
    // @ts-expect-error required returns a boolean
    required: (input) => input.headers.get("host"),
  });
  // @ts-expect-error oneOf takes an object
  oneOf("cdn", [acmeLike, fastly]);
});

test("a oneOf's names are unique among its members and its own", () => {
  // @ts-expect-error two members with one name
  oneOf({ name: "cdn", members: [fastly, fastly] });
  // @ts-expect-error the position's name is a member's
  oneOf({ name: "fastly", members: [acmeLike, fastly] });
  // @ts-expect-error two members named acme
  oneOf({ name: "cdn", members: [acmeDefault, acmeDefault] });
  oneOf({
    name: "acme",
    // @ts-expect-error a position named like a member
    members: [acme({ trust: acmeRanges, name: "acme-a" }), acmeDefault],
  });
});
