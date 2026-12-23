import { Assurance } from "./assurance.js";
import { ConfigErrorCode, HopwalkConfigError } from "./config-error.js";
import {
  type AnyProxy,
  type AnyProxyExtra,
  APPENDS,
  findPosition,
  type NamesOfProxy,
  type Position,
  type ProxyDef,
  type ProxyOf,
  type RequestOfProxy,
  type UniqueProxies,
} from "./define-proxy.js";
import { ENTRY_HEADER_KEYS, ENTRY_HEADERS } from "./headers.js";
import { HostNames } from "./host-names.js";
import { isWithin } from "./ip-ranges.js";
import type { Problem } from "./literal-checks.js";
import type { OneOfView } from "./one-of.js";
import { WhenNotFirst } from "./proxy-spec.js";
import { requiredRanges } from "./trust.js";
import type { HopwalkWarning } from "./warnings.js";

declare const REQUEST_TYPE_BRAND: unique symbol;

/** The marker `requestType<T>()` makes, the one source of the request type. */
export interface RequestType<Req> {
  readonly [REQUEST_TYPE_BRAND]: (request: Req) => Req;
}

type Covers<Req, Need> = unknown extends Need ? true : [Req] extends [Need] ? true : false;
/** The name a position goes by: a oneOf's own name, not its members'. */
type PositionName<T> =
  T extends ProxyOf<infer V, never, AnyProxyExtra>
    ? { [K in keyof V]: V[K] extends OneOfView<string> ? K : never }[keyof V] extends infer O
      ? [O] extends [never]
        ? NamesOfProxy<T>
        : O & string
      : never
    : never;
type UncoveredProxies<T, Req> = T extends AnyProxy
  ? Covers<Req, RequestOfProxy<T>> extends true
    ? never
    : PositionName<T>
  : never;
type CoveredProxies<Proxies extends readonly AnyProxy[], Req> = [
  UncoveredProxies<Proxies[number], Req>,
] extends [never]
  ? unknown
  : Problem<`hopwalk: the proxy ${UncoveredProxies<Proxies[number], Req>} has a check that reads input.request as a type the settings do not declare; add requestType: requestType<T>() with that type`>;

/**
 * The settings, every key optional. `requestType` is the only source of the request type: it types
 * `resolve`'s input and the adapters, and a check annotated with `HopwalkInput<T>` is refused unless
 * the settings declare `T` or a subtype.
 */
export interface HopwalkSettings<Proxies extends readonly AnyProxy[], Req> {
  /**
   * The proxies in front of the app as a chain, nearest the app first: a request comes through all of
   * them. For alternatives, where it comes through one or another, or by one of two ways with proxies of
   * their own, use `oneOf`; for one that only some requests come through, `required: false` on it.
   */
  readonly proxies?:
    | (Proxies & UniqueProxies<Proxies> & CoveredProxies<Proxies, NoInfer<Req>>)
    | undefined;
  /**
   * How sure hopwalk has to be of an address before it gives it as the `visitor` of a result. Default
   * `STRONG`. Written out, `STRONG` stops the app at start when these settings can never give it.
   */
  readonly minimumAssurance?: Assurance | undefined;
  /**
   * The names of the app, for `host` of a result: `shop.example`, `*.shops.example` for one more part in
   * front, or `localhost:3000` with a port other than those of `http` and `https`. `"*"` takes any name.
   * Your app has to check it then, because nothing else does.
   */
  readonly hosts?: readonly string[] | undefined;
  readonly onWarning?: ((warning: HopwalkWarning) => void) | undefined;
  readonly requestType?: RequestType<Req> | undefined;
}

/** The settings after the construction checks. */
export interface Settings {
  readonly positions: readonly Position[];
  /** The settings declare `requestType`, so the adapters pass the framework's request. */
  readonly passesRequest: boolean;
  /** What `visitor` asks for; undefined when the app left it out. */
  readonly minimumAssurance: Assurance | undefined;
  readonly hosts: HostNames | undefined;
}

/** Every proxy, whichever way to the app it is on. */
export function proxyDefs(positions: readonly Position[]): readonly ProxyDef[] {
  return positions.flatMap((position) =>
    position.kind === "one-of" ? position.members.flatMap(proxyDefs) : [position],
  );
}

export function allNames(positions: readonly Position[]): readonly string[] {
  return positions.flatMap((position) =>
    position.kind === "one-of"
      ? [position.name, ...position.members.flatMap(allNames)]
      : [position.name],
  );
}

/** A proxy, and those that can be nearer to the app on a way through it. */
interface Placed {
  readonly proxy: ProxyDef;
  readonly nearer: readonly ProxyDef[];
  /** The one directly before it on that way; undefined for the first. */
  readonly nearest: Position | undefined;
}

function placed(
  positions: readonly Position[],
  nearer: readonly ProxyDef[] = [],
  nearest?: Position,
): Placed[] {
  let before = nearer;
  return positions.flatMap((position, index) => {
    const here = before;
    const nearestHere = index === 0 ? nearest : positions[index - 1];
    before = [...before, ...proxyDefs([position])];
    return position.kind === "one-of"
      ? position.members.flatMap((member) => placed(member, here, nearestHere))
      : [{ proxy: position, nearer: here, nearest: nearestHere }];
  });
}

function credentialNames(positions: readonly Position[]): readonly string[] {
  return proxyDefs(positions).flatMap((proxy) =>
    proxy.credentials.map((credential) => `${proxy.name}.${credential}`),
  );
}

/** The configuration checks that need the whole settings. Each throws `HopwalkConfigError`. */
export function checkSettings(raw: unknown): {
  settings: Settings;
  onWarning: ((warning: HopwalkWarning) => void) | undefined;
} {
  if (raw !== undefined && (typeof raw !== "object" || raw === null))
    throw new HopwalkConfigError(ConfigErrorCode.INVALID_OPTION, "the settings are an object");
  const options = (raw ?? {}) as Record<string, unknown>;
  const positions = listOf(options, "proxies", findPosition, "a proxy");
  const onWarning = options["onWarning"];
  if (onWarning !== undefined && typeof onWarning !== "function")
    throw new HopwalkConfigError(ConfigErrorCode.INVALID_OPTION, "onWarning is a function");
  const minimumAssurance = options["minimumAssurance"];
  if (
    minimumAssurance !== undefined &&
    minimumAssurance !== Assurance.STRONG &&
    minimumAssurance !== Assurance.WEAK
  )
    throw new HopwalkConfigError(
      ConfigErrorCode.INVALID_OPTION,
      "minimumAssurance is Assurance.STRONG or Assurance.WEAK",
    );

  const names = [...allNames(positions), ...credentialNames(positions)];
  const repeated = names.find((name, index) => names.indexOf(name) !== index);
  if (repeated !== undefined) {
    throw new HopwalkConfigError(
      ConfigErrorCode.DUPLICATE_NAME,
      `the name ${repeated} is used twice; proxies and credential checks share one name space`,
    );
  }

  const everywhere = placed(positions);
  for (const { proxy, nearest } of everywhere) {
    const ranges = requiredRanges(proxy.trust);
    if (nearest?.kind !== "proxy" || nearest.repeats === undefined || ranges === undefined)
      continue;
    // Only directly behind it: a proxy between the two can report an address in these ranges.
    if (isWithin(ranges, [nearest.repeats]))
      throw new HopwalkConfigError(
        ConfigErrorCode.INVALID_OPTION,
        `${proxy.name} can never be used, because every address in its trust is also in the trust of ${nearest.name}, which repeats and takes them all; take ${proxy.name} out, or correct the ranges`,
      );
  }
  for (const { proxy, nearer } of everywhere) {
    if (nearer.length === 0) continue;
    const firstOnly =
      proxy.trust?.kind === "exclusive-connection"
        ? "trust: exclusiveConnection(...)"
        : proxy.reads.proxyProtocol
          ? "proxyProtocol"
          : proxy.healthCheck?.whenNotFirst === WhenNotFirst.REFUSE
            ? "healthCheck"
            : undefined;
    if (firstOnly !== undefined) {
      throw new HopwalkConfigError(
        ConfigErrorCode.FIRST_PROXY_ONLY,
        `${proxy.name} declares ${firstOnly}, which only the first proxy (nearest the app) may`,
      );
    }
  }

  const positional = ENTRY_HEADER_KEYS.flatMap((key) =>
    everywhere.filter(({ proxy }) => proxy.reads[key] > 0).map((place) => ({ ...place, key })),
  );
  for (const { proxy, nearer, key } of positional) {
    const edge = nearer.find((before) => before.edge !== undefined);
    if (edge !== undefined) {
      throw new HopwalkConfigError(
        ConfigErrorCode.POSITIONAL_READ_BEYOND,
        `${proxy.name} reads ${ENTRY_HEADERS[key]} by position further out than the edge ${edge.name}; proxies are listed nearest the app first: was the list written outermost first?`,
      );
    }
  }
  for (const { proxy, nearer, key } of positional) {
    const other = key === "forwarded" ? "forwardedFor" : "forwarded";
    const single = nearer.find(
      ({ reads }) =>
        reads[key] === 0 &&
        !reads.appendsNothing[key] &&
        // Beside the PROXY protocol, a text header isn't where the address comes from.
        (reads[other] > 0 ||
          reads.headers.length > 0 ||
          (reads.values.length > 0 && !reads.proxyProtocol)),
    );
    if (single !== undefined) {
      const read = single.reads[other] > 0 ? ENTRY_HEADERS[other] : "a single header";
      throw new HopwalkConfigError(
        ConfigErrorCode.HEADER_READ_BEFORE_POSITIONAL,
        `${single.name} reads ${read} while ${proxy.name}, further out, reads ${ENTRY_HEADERS[key]} by position; read ${single.name} with ${key}, or declare ${APPENDS[key]}: false if it adds nothing there`,
      );
    }
  }

  const classes = new Map<string, { proxy: string; anomalyClass: string }>();
  for (const proxy of proxyDefs(positions)) {
    for (const [code, anomalyClass] of proxy.anomalies) {
      const seen = classes.get(code);
      if (seen !== undefined && seen.anomalyClass !== anomalyClass) {
        throw new HopwalkConfigError(
          ConfigErrorCode.CODE_CONFLICT,
          `${seen.proxy} and ${proxy.name} register ${code} with different classes`,
        );
      }
      classes.set(code, { proxy: proxy.name, anomalyClass });
    }
  }

  return {
    settings: {
      positions,
      passesRequest: options["requestType"] !== undefined,
      minimumAssurance,
      hosts: options["hosts"] === undefined ? undefined : new HostNames(options["hosts"]),
    },
    onWarning: onWarning as ((warning: HopwalkWarning) => void) | undefined,
  };
}

/** A list of library-made values, each found by `find`, or no list at all. */
function listOf<T>(
  options: Record<string, unknown>,
  key: string,
  find: (value: unknown) => T | undefined,
  what: string,
): T[] {
  const list = options[key] ?? [];
  if (!Array.isArray(list))
    throw new HopwalkConfigError(ConfigErrorCode.INVALID_OPTION, `${key} is a list`);
  return list.map((value, index) => {
    const found = find(value);
    if (found === undefined)
      throw new HopwalkConfigError(
        ConfigErrorCode.INVALID_OPTION,
        `${key}[${index}] is not ${what}`,
      );
    return found;
  });
}

/**
 * The marker that declares the framework request the checks may read, in the settings:
 * `requestType: requestType<FastifyRequest>()`. It makes `request` required in `resolve`'s input and
 * has the adapters pass the framework's request. It holds nothing at run time.
 */
export function requestType<Req>(): RequestType<Req> {
  return {} as RequestType<Req>;
}
