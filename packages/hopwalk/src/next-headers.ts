import { FORWARDED_FOR, FORWARDED_HOST, FORWARDED_PROTO, VISITOR_HEADERS } from "./headers.js";
import type { Protocol } from "./input.js";

/** A request's headers: an object, as in Node, Fastify and Express, or pairs, as in Fetch's `Headers`. */
export type HeadersLike =
  | Iterable<readonly [string, string]>
  | { readonly [name: string]: string | readonly string[] | undefined };

/** The form in which names are compared: some servers read `X_Forwarded_For` as `X-Forwarded-For`. */
export function comparableName(name: string): string {
  return name.toLowerCase().replaceAll("_", "-");
}

/** A proxy on the way drops every header that `Connection` names, and a visitor can write it too. */
const REMOVED: ReadonlySet<string> = new Set([...VISITOR_HEADERS, "connection"]);

/**
 * The headers for a service behind the app: `incoming` without every header that names a visitor, without
 * `Connection` and without those in `alsoRemoved`, whoever wrote them, and what hopwalk found out in their
 * place.
 */
export function nextHeaders(
  incoming: unknown,
  alsoRemoved: ReadonlySet<string>,
  found: {
    readonly ip: string | undefined;
    readonly protocol: Protocol | undefined;
    readonly host: string | undefined;
  },
): Record<string, string> {
  const kept = [...headerTexts(incoming)].filter(([name]) => {
    const compared = comparableName(name);
    return (
      !compared.startsWith("x-forwarded") && !REMOVED.has(compared) && !alsoRemoved.has(compared)
    );
  });
  const written = [
    [FORWARDED_FOR, found.ip],
    [FORWARDED_PROTO, found.protocol],
    [FORWARDED_HOST, found.host],
  ].filter(([, value]) => value !== undefined);
  return Object.fromEntries([...kept, ...written]);
}

/** Each header as one text, by its lower-case name; none for something that isn't a set of headers. */
function headerTexts(incoming: unknown): ReadonlyMap<string, string> {
  const texts = new Map<string, string>();
  if (typeof incoming !== "object" || incoming === null) return texts;
  const pairs = Symbol.iterator in incoming ? incoming : Object.entries(incoming);
  for (const [given, value] of pairs as Iterable<[unknown, unknown]>) {
    const name = String(given).toLowerCase();
    // HTTP/2 has the method and the path among its headers, and other requests refuse them there.
    if (value === undefined || value === null || name.startsWith(":")) continue;
    const parts = [texts.get(name) ?? [], value].flat();
    texts.set(name, parts.join(name === "cookie" ? "; " : ", "));
  }
  return texts;
}
