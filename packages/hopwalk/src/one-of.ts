import { ConfigErrorCode, HopwalkConfigError } from "./config-error.js";
import {
  type AnyProxy,
  type ExtraOfProxy,
  findPosition,
  type HopwalkProxy,
  makeProxy,
  type ProxyDef,
  type ProxyNames,
  type ProxyOf,
  type RequestOfProxy,
  type UniqueProxies,
  type ViewsOf,
} from "./define-proxy.js";
import type { NeedsRequest } from "./input.js";
import type { Simplify, UnionToIntersection } from "./literal-checks.js";
import { checkName, checkRequired, type RequiredOption, uniqueNames } from "./proxy-spec.js";

/** A `oneOf` position as the library holds it. */
export interface OneOfDef {
  readonly kind: "one-of";
  readonly name: string;
  readonly members: readonly ProxyDef[];
  readonly required: RequiredOption | undefined;
}

/** A `oneOf` position's view: the member whose check passed. */
export interface OneOfView<Member extends string> {
  readonly chosen: Member | undefined;
}

export interface MergeExtra<M extends readonly AnyProxy[]> {
  readonly codes: Simplify<UnionToIntersection<ExtraOfProxy<M[number]>["codes"]>>;
  readonly reasons: ExtraOfProxy<M[number]>["reasons"];
  readonly credentials: ExtraOfProxy<M[number]>["credentials"];
}
type MergeRequest<M extends readonly AnyProxy[]> = UnionToIntersection<
  M[number] extends infer P ? (P extends AnyProxy ? NeedsRequest<RequestOfProxy<P>> : never) : never
>;

/**
 * Two or more proxies at one position (Cloudflare or another CDN), with a name and a `required` of its
 * own; members take none. Every member's check runs and exactly one must pass: none is a failed check
 * at `name`, two or more stop the walk with `AMBIGUOUS_PROXY`. A member at the first position counts as first.
 */
export function oneOf<
  const N extends string,
  const M extends readonly [AnyProxy, AnyProxy, ...AnyProxy[]],
>(options: {
  readonly name: N;
  readonly members: M & UniqueProxies<readonly [HopwalkProxy<N>, ...M]>;
  /**
   * Whether every request must come through a member, default true: a request that skips
   * it is then not fully trusted. With `false`, a mistyped range in `trust` can return the proxy's
   * own address as the visitor's, fully trusted: see {@link RequiredOption}.
   */
  readonly required?: RequiredOption | undefined;
}): ProxyOf<
  ViewsOf<M> & { readonly [K in N]: OneOfView<ProxyNames<M>> },
  MergeRequest<M>,
  MergeExtra<M>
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
      `${name} holds fewer than two proxies`,
    );
  const defs = members.map((member) => {
    const position = findPosition(member);
    if (position === undefined || position.kind !== "proxy") {
      throw new HopwalkConfigError(
        ConfigErrorCode.INVALID_OPTION,
        `a member of ${name} is not a single proxy`,
      );
    }
    if (position.required !== undefined) {
      throw new HopwalkConfigError(
        ConfigErrorCode.ONE_OF_MEMBER_REQUIRED,
        `${position.name} in ${name} has its own required; give it to the oneOf`,
      );
    }
    return position;
  });
  uniqueNames([name, ...defs.map((def) => def.name)], "name", name);
  const def: OneOfDef = Object.freeze({
    kind: "one-of",
    name,
    members: defs,
    required: checkRequired(required, name),
  });
  return makeProxy(def);
}
