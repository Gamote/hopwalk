import { ConfigErrorCode, HopwalkConfigError } from "./config-error.js";
import {
  type AnyProxy,
  type ExtraOfProxy,
  findPosition,
  type HopwalkProxy,
  makeProxy,
  type NamesOfProxy,
  type Position,
  type ProxyDef,
  type ProxyOf,
  type RequestOfProxy,
  type UniqueProxies,
  type ViewsOf,
} from "./define-proxy.js";
import type { NeedsRequest } from "./input.js";
import { isWithin } from "./ip-ranges.js";
import type { Simplify, UnionToIntersection } from "./literal-checks.js";
import { checkName, checkRequired, type RequiredOption, uniqueNames } from "./proxy-spec.js";
import { allNames } from "./settings.js";
import { requiredRanges } from "./trust.js";

/** A `oneOf` position as the library holds it. */
export interface OneOfDef {
  readonly kind: "one-of";
  readonly name: string;
  readonly members: readonly OneOfMemberDef[];
  readonly required: RequiredOption | undefined;
}
/** A member, a single proxy too, as a list: the proxy whose check chooses it, then what is further out. */
type OneOfMemberDef = readonly [ProxyDef, ...Position[]];

/** A `oneOf` position's view: the member whose check passed, by the name of its first proxy. */
export interface OneOfView<Member extends string> {
  readonly chosen: Member | undefined;
}

/** A member of a `oneOf`: a proxy, or a list of them one behind the other, nearest the app first. */
export type OneOfMember = AnyProxy | readonly AnyProxy[];
/** Every proxy of the members, those inside their lists included. */
export type OneOfProxies<M extends readonly unknown[]> = M extends readonly [
  infer First,
  ...infer Rest,
]
  ? First extends readonly AnyProxy[]
    ? [...First, ...OneOfProxies<Rest>]
    : First extends AnyProxy
      ? [First, ...OneOfProxies<Rest>]
      : never
  : [];
/** The name a member is chosen by. A list whose order the compiler doesn't know gives all its names. */
type MemberName<T> = T extends readonly [infer First, ...unknown[]]
  ? NamesOfProxy<First>
  : T extends readonly (infer P)[]
    ? NamesOfProxy<P>
    : NamesOfProxy<T>;

export interface MergeExtra<M extends readonly AnyProxy[]> {
  readonly codes: Simplify<UnionToIntersection<ExtraOfProxy<M[number]>["codes"]>>;
  readonly reasons: ExtraOfProxy<M[number]>["reasons"];
  readonly credentials: ExtraOfProxy<M[number]>["credentials"];
}
type MergeRequest<M extends readonly AnyProxy[]> = UnionToIntersection<
  M[number] extends infer P ? (P extends AnyProxy ? NeedsRequest<RequestOfProxy<P>> : never) : never
>;

/**
 * Two or more members at one position (Cloudflare or another CDN), with a name and a `required` of its
 * own. A member is a proxy, or a list of proxies one behind the other, nearest the app first: a whole
 * way to the app. The check of every member runs, for a list that of its first proxy, and exactly one
 * must pass: none is a failed check at `name`, two or more stop the walk with `AMBIGUOUS_PROXY`. The
 * rest of the chosen list then stands at this position. The proxy that chooses a member takes no
 * `required`; those behind it do. A member at the first position counts as first.
 */
export function oneOf<
  const N extends string,
  const M extends readonly [OneOfMember, OneOfMember, ...OneOfMember[]],
>(options: {
  readonly name: N;
  readonly members: M & UniqueProxies<readonly [HopwalkProxy<N>, ...OneOfProxies<M>]>;
  /**
   * Whether every request must come through a member, default true: a request that skips
   * it is then not fully trusted. With `false`, a mistyped range in `trust` can return the proxy's
   * own address as the visitor's, fully trusted: see {@link RequiredOption}.
   */
  readonly required?: RequiredOption | undefined;
}): ProxyOf<
  ViewsOf<OneOfProxies<M>> & { readonly [K in N]: OneOfView<MemberName<M[number]>> },
  MergeRequest<OneOfProxies<M>>,
  MergeExtra<OneOfProxies<M>>
> {
  if (typeof options !== "object" || options === null)
    throw new HopwalkConfigError(ConfigErrorCode.INVALID_OPTION, "oneOf takes { name, members }");
  const { members, required } = options;
  const name = checkName(options.name, "oneOf");
  if (!Array.isArray(members))
    throw new HopwalkConfigError(
      ConfigErrorCode.INVALID_OPTION,
      `members of ${name} must be a list of proxies`,
    );
  if (members.length < 2)
    throw new HopwalkConfigError(
      ConfigErrorCode.ONE_OF_TOO_SMALL,
      `${name} holds fewer than two members${Array.isArray(members[0]) ? "; a list is one member, with its proxies one behind the other" : ""}`,
    );
  // Array.from also visits a gap between two commas, which map leaves out.
  const defs = Array.from(members, (member: unknown) => memberDef(member, name));
  uniqueNames([name, ...defs.flatMap(allNames)], "name", name);
  refuseUnreachable(defs, name);
  const def: OneOfDef = Object.freeze({
    kind: "one-of",
    name,
    members: defs,
    required: checkRequired(required, name),
  });
  return makeProxy(def);
}

function memberDef(member: unknown, name: string): OneOfMemberDef {
  const list: readonly unknown[] = Array.isArray(member) ? member : [member];
  const [first, ...further] = Array.from(list, (item) => {
    const position = findPosition(item);
    if (position !== undefined) return position;
    throw new HopwalkConfigError(
      ConfigErrorCode.INVALID_OPTION,
      `a member of ${name} is neither a proxy nor a list of proxies`,
    );
  });
  if (first === undefined)
    throw new HopwalkConfigError(
      ConfigErrorCode.INVALID_OPTION,
      `a member of ${name} is an empty list`,
    );
  if (first.kind !== "proxy")
    throw new HopwalkConfigError(
      ConfigErrorCode.INVALID_OPTION,
      `a member of ${name} begins with the oneOf ${first.name}; it begins with a single proxy, whose check chooses it`,
    );
  if (first.required !== undefined)
    throw new HopwalkConfigError(
      ConfigErrorCode.ONE_OF_MEMBER_REQUIRED,
      `${first.name} in ${name} has its own required; give it to the oneOf`,
    );
  return [first, ...further];
}

/**
 * Refuses a member that can never be chosen, because wherever it passes another one passes too: one with
 * an exclusive connection as well, or, at each of its addresses, one that is trusted by ranges alone. A
 * credential of its own doesn't help it then: the other one still passes.
 */
function refuseUnreachable(members: readonly OneOfMemberDef[], name: string): void {
  const proxies = members.map(([first]) => first);
  const [one, two] = proxies.filter(({ trust }) => trust?.kind === "exclusive-connection");
  if (one !== undefined && two !== undefined)
    throw new HopwalkConfigError(
      ConfigErrorCode.ONE_OF_MEMBER_UNREACHABLE,
      `${one.name} and ${two.name} in ${name} can never be chosen, because both use exclusiveConnection, which fits every Unix socket and every platform, so a request always fits both; let one member stand for both, give each a trust function that looks at at.connection, or run an app with settings of its own for each`,
    );
  for (const { name: member, trust } of proxies) {
    const ranges = requiredRanges(trust);
    if (ranges === undefined) continue;
    const coveredBy = (others: readonly ProxyDef[]) =>
      isWithin(
        ranges,
        others.flatMap((other) => (other.trust?.kind === "ranges" ? [other.trust.ranges] : [])),
      );
    const others = proxies.filter((other) => other.name !== member);
    if (!coveredBy(others)) continue;
    const needed = others.reduce((kept, other) => {
      const without = kept.filter((one) => one !== other);
      return coveredBy(without) ? without : kept;
    }, others);
    throw new HopwalkConfigError(
      ConfigErrorCode.ONE_OF_MEMBER_UNREACHABLE,
      `${member} in ${name} can never be chosen, because every address in its trust is also in the trust of ${needed.map((other) => other.name).join(" or ")}; correct the ranges, or give each of them a credential of its own`,
    );
  }
}
