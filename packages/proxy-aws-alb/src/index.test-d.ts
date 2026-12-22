import { exclusiveConnection, ipRanges } from "hopwalk";
import { test } from "vitest";
import { awsAlb } from "./index.js";

const ranges2 = ipRanges(["10.0.0.0/8"]);
const albSubnets: readonly string[] = ["10.10.0.0/16"];

test("every option compiles", () => {
  awsAlb({
    trust: ipRanges(albSubnets),
    allowPort: true,
    edge: true,
    required: true,
    treatAsStrong: "security groups admit only the load balancer",
    name: "alb",
  });
  awsAlb({ trust: albSubnets, edge: { allowPrivate: true }, repeats: true });
  awsAlb({ trust: exclusiveConnection("only the load balancer may invoke the function") });
});

test("trust is required, by the grammar, and edge is true or allows private addresses", () => {
  // @ts-expect-error trust is required
  awsAlb({});
  // @ts-expect-error a misspelt option
  awsAlb({ name: "lb", trustt: ranges2 });
  awsAlb({
    // @ts-expect-error an exclusive connection is never in a list
    trust: [ranges2, exclusiveConnection("only the load balancer may invoke the function")],
  });
  // @ts-expect-error edge is true or { allowPrivate: true }
  awsAlb({ trust: ranges2, edge: { allowPrivate: false } });
});
