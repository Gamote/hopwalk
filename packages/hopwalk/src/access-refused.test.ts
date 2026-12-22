import { inspect } from "node:util";
import { describe, expect, it, vi } from "vitest";
import { headersOf, tcp } from "../test/walk-helpers.js";
import {
  AccessRefusedError,
  AccessRefusedReason,
  AnomalyClass,
  type AnyProxy,
  Assurance,
  ConnectionKind,
  createAdapter,
  defineProxy,
  Hopwalk,
  type HopwalkInput,
  ipRanges,
  proxy,
  unreadableInput,
} from "./index.js";

const DOCS = "https://github.com/Gamote/hopwalk/blob/main/docs/reference/codes.md";
const LISTED = "198.51.100.7";
const OTHER = "203.0.113.7";
const FROM_LB = "10.10.3.21";
const LIST = ["198.51.100.0/24", "2001:db8:1::/48"];

const balancer = proxy({
  name: "load-balancer",
  trust: ipRanges(["10.10.0.0/16"], { exclusive: "the firewall lets only the load balancer in" }),
  reads: { forwardedFor: 1 },
  healthCheck: { userAgent: "Health-Check/1" },
});
/** Its ranges are shared, so it makes an address WEAK, and it objects when a stranger wrote one. */
const cdn = defineProxy({
  name: "cdn",
  trust: ["172.64.0.0/13"],
  required: false,
  reads: { forwardedFor: 1, values: ["x-stranger"] },
  anomalies: { STRANGER: AnomalyClass.INTEGRITY },
  read: (at) => {
    if (at.value("x-stranger") !== undefined) at.notFullyTrusted("STRANGER");
    return at.forwardedFor(1);
  },
});
const sent = (address: string, headers: Record<string, string> = {}): HopwalkInput => ({
  connection: tcp(address),
  headers: headersOf(headers),
});
const viaBalancer = (forwardedFor: string, more: Record<string, string> = {}) =>
  sent(FROM_LB, { "x-forwarded-for": forwardedFor, ...more });

function adapterFor(proxies: readonly AnyProxy[], minimumAssurance?: Assurance) {
  const onWarning = vi.fn();
  const adapter = createAdapter(new Hopwalk({ proxies, minimumAssurance, onWarning }), {
    name: "custom",
    input: (request: { readonly input: HopwalkInput }) => request.input,
  });
  /** What the list says to one request. */
  const ask = (
    refuse: ReturnType<typeof adapter.allowAllExcept>,
    input: HopwalkInput,
  ): readonly [AccessRefusedReason, string | undefined] | "goes on" => {
    const request = { input };
    adapter.capture(request);
    const error = refuse(request);
    return error === undefined ? "goes on" : [error.reason, error.clientIp];
  };
  return { adapter, ask, onWarning };
}

const { NO_VISITOR, TOO_WEAK, NOT_IN_LIST, BLOCKED } = AccessRefusedReason;
type Verdict = readonly [AccessRefusedReason, string | undefined] | "goes on";

describe("allowOnly and allowAllExcept with the same list", () => {
  it.each<[string, HopwalkInput, Verdict, Verdict]>([
    ["a visitor in the list", viaBalancer(LISTED), "goes on", [BLOCKED, LISTED]],
    ["another visitor", viaBalancer(OTHER), [NOT_IN_LIST, OTHER], "goes on"],
    [
      "a visitor in the list, over IPv6",
      viaBalancer("2001:db8:1::7"),
      "goes on",
      [BLOCKED, "2001:db8:1::7"],
    ],
    [
      "a visitor in the list whose address is only WEAK",
      viaBalancer(`${LISTED}, 172.68.4.9`),
      [TOO_WEAK, LISTED],
      [BLOCKED, LISTED],
    ],
    [
      "another visitor whose address is only WEAK",
      viaBalancer(`${OTHER}, 172.68.4.9`),
      [TOO_WEAK, OTHER],
      "goes on",
    ],
    [
      "somebody in the list who went around the proxy",
      sent(LISTED, { "x-forwarded-for": OTHER }),
      [NO_VISITOR, LISTED],
      [NO_VISITOR, LISTED],
    ],
    [
      "somebody around the proxy who makes up an address of the list",
      sent(OTHER, { "x-forwarded-for": LISTED }),
      [NO_VISITOR, OTHER],
      [NO_VISITOR, OTHER],
    ],
    [
      "an address that a proxy objected to, which the log must not name",
      viaBalancer(`${LISTED}, 172.68.4.9`, { "x-stranger": "1" }),
      [NO_VISITOR, undefined],
      [NO_VISITOR, undefined],
    ],
    ["no address", sent(FROM_LB), [NO_VISITOR, undefined], [NO_VISITOR, undefined]],
    [
      "a health check",
      sent(FROM_LB, { "user-agent": "Health-Check/1" }),
      [NO_VISITOR, FROM_LB],
      [NO_VISITOR, FROM_LB],
    ],
    [
      "a request that can't be read",
      unreadableInput(),
      [NO_VISITOR, undefined],
      [NO_VISITOR, undefined],
    ],
  ])("%s", (_, input, only, except) => {
    const { adapter, ask, onWarning } = adapterFor([balancer, cdn]);
    expect(ask(adapter.allowOnly(LIST), input)).toEqual(only);
    expect(ask(adapter.allowAllExcept(LIST), input)).toEqual(except);
    expect(onWarning.mock.calls.map(([warning]) => warning.code)).toEqual(
      input.connection.kind === ConnectionKind.UNREADABLE ? ["INPUT_UNREADABLE"] : [],
    );
  });

  it.each<[string, string, readonly string[], Verdict, Verdict]>([
    ["counts as that one", "64:ff9b::c633:6407", LIST, "goes on", [BLOCKED, "64:ff9b::c633:6407"]],
    [
      "is in a list that names the IPv6 form",
      "64:ff9b::cb00:7107",
      ["64:ff9b::/96"],
      "goes on",
      [BLOCKED, "64:ff9b::cb00:7107"],
    ],
    [
      "is nobody else's",
      "64:ff9b::cb00:7107",
      LIST,
      [NOT_IN_LIST, "64:ff9b::cb00:7107"],
      "goes on",
    ],
  ])("an IPv4 address that arrives inside an IPv6 one %s", (_, address, list, only, except) => {
    const { adapter, ask } = adapterFor([]);
    expect(ask(adapter.allowOnly(list), sent(address))).toEqual(only);
    expect(ask(adapter.allowAllExcept(list), sent(address))).toEqual(except);
  });

  it("take a set, and sets in a list", () => {
    const { adapter, ask } = adapterFor([balancer]);
    const office = ipRanges(LIST);
    for (const list of [office, [office, OTHER]]) {
      expect(ask(adapter.allowOnly(list), viaBalancer(LISTED))).toBe("goes on");
      expect(ask(adapter.allowAllExcept(list), viaBalancer(LISTED))).toEqual([BLOCKED, LISTED]);
    }
  });
});

describe("the strength that allowOnly asks for", () => {
  const throughCdn = viaBalancer(`${LISTED}, 172.68.4.9`);

  it("is STRONG, also when the settings accept WEAK for the visitor", () => {
    const { adapter, ask } = adapterFor([balancer, cdn], Assurance.WEAK);
    for (const options of [undefined, {}, { minimumAssurance: undefined }])
      expect(ask(adapter.allowOnly(LIST, options), throughCdn)).toEqual([TOO_WEAK, LISTED]);
  });

  it("is WEAK when the list says so, whatever the settings say", () => {
    const { adapter, ask } = adapterFor([balancer, cdn]);
    const list = adapter.allowOnly(LIST, { minimumAssurance: Assurance.WEAK });
    expect(ask(list, throughCdn)).toBe("goes on");
    expect(ask(list, viaBalancer(`${OTHER}, 172.68.4.9`))).toEqual([NOT_IN_LIST, OTHER]);
    expect(ask(list, sent(LISTED))).toEqual([NO_VISITOR, LISTED]);
  });

  it("refuses everyone on a platform, which only a request shows", () => {
    const { adapter, ask } = adapterFor([]);
    const input: HopwalkInput = {
      connection: { kind: ConnectionKind.PLATFORM, name: "lambda", address: LISTED },
      headers: headersOf(),
    };
    expect(ask(adapter.allowOnly(LIST), input)).toEqual([TOO_WEAK, LISTED]);
  });
});

describe("a list that can't work stops the app at start", () => {
  const shared = proxy({ name: "ingress", trust: ["10.0.0.0/16"], reads: { forwardedFor: 1 } });
  const { adapter } = adapterFor([balancer]);

  it.each<[string, () => unknown, string, string]>([
    [
      "settings that can't give a STRONG address",
      () => adapterFor([balancer, shared], Assurance.WEAK).adapter.allowOnly(LIST),
      "MINIMUM_ASSURANCE_UNREACHABLE",
      "allowOnly lets in only visitors with a STRONG address, but no visitor can have a STRONG address with these settings, because of the trust of ingress. If WEAK is enough for what the list protects, write allowOnly(list, { minimumAssurance: Assurance.WEAK }). Otherwise give each of them a trust that makes the address STRONG",
    ],
    [
      "a strength that doesn't exist",
      () => adapter.allowOnly(LIST, { minimumAssurance: "strong" as Assurance }),
      "INVALID_OPTION",
      "minimumAssurance of allowOnly takes Assurance.STRONG or Assurance.WEAK",
    ],
    ["an empty allow-list", () => adapter.allowOnly([]), "EMPTY_RANGES", "the range list is empty"],
    [
      "an empty block list",
      () => adapter.allowAllExcept([" "]),
      "EMPTY_RANGES",
      "the range list is empty",
    ],
    [
      "a list as wide as a country",
      () => adapter.allowAllExcept(["11.0.0.0/8", "12.0.0.0/8"]),
      "RANGE_TOO_WIDE",
      "the ranges 11.0.0.0/8, 12.0.0.0/8 hold more global addresses than a /8 (IPv4) or a /16 (IPv6); a set that wide would trust, let in or refuse almost anyone",
    ],
    [
      "a list that isn't one",
      () => adapter.allowAllExcept(undefined as never),
      "INVALID_RANGE",
      "a range list holds range strings and IpRanges only",
    ],
  ])("%s", (_, make, code, problem) => {
    expect(make).toThrow(
      expect.objectContaining({
        name: "HopwalkConfigError",
        code,
        message: `hopwalk: ${problem}. See ${DOCS}#${code.toLowerCase()}`,
      }),
    );
  });

  it("but not an allow-list for WEAK with these settings, nor a block list", () => {
    const weak = adapterFor([shared]);
    const options = { minimumAssurance: Assurance.WEAK };
    const input = sent("10.0.0.9", { "x-forwarded-for": LISTED });
    expect(weak.ask(weak.adapter.allowOnly(LIST, options), input)).toBe("goes on");
    expect(weak.ask(weak.adapter.allowAllExcept(LIST), input)).toEqual([BLOCKED, LISTED]);
  });
});

describe("AccessRefusedError", () => {
  const error = new AccessRefusedError(NOT_IN_LIST, OTHER);

  it("is an error with the status 403, whose text says nothing about the visitor", () => {
    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({
      name: "AccessRefusedError",
      status: 403,
      statusCode: 403,
      expose: true,
      message: "Forbidden",
    });
    expect(`${error}`).toBe("AccessRefusedError: Forbidden");
    expect(error.stack).not.toContain(OTHER);
  });

  it("prints as its reason and the address, without the lines of a stack", () => {
    const printed = inspect(error);
    expect(printed).toContain("[AccessRefusedError: Forbidden (NOT_IN_LIST)]");
    expect(printed).toContain(`clientIp: '${OTHER}'`);
    expect(printed).not.toContain("    at ");
  });
});
