import {
  ConnectionKind,
  type HeaderSource,
  type HopwalkInput,
  type NonEmptyReason,
  parseIp,
  unreadableInput,
} from "hopwalk";

/**
 * The members of a Lambda event that `awsLambdaInput` reads. The events of function URLs, API Gateway
 * (REST and HTTP APIs) and Application Load Balancers satisfy it.
 */
export interface AwsLambdaEventLike {
  readonly requestContext:
    | { readonly http: { readonly sourceIp: string } }
    | { readonly identity: { readonly sourceIp: string } }
    | { readonly elb: object };
  readonly headers?: { readonly [name: string]: string | undefined } | null | undefined;
  readonly multiValueHeaders?:
    | { readonly [name: string]: readonly string[] | undefined }
    | null
    | undefined;
}

/**
 * The input for a request that AWS Lambda hands to a function as an event. The address is `sourceIp`,
 * which AWS fills in, never a header. When AWS appended that address to `X-Forwarded-For` too, the
 * entry is counted as AWS's, so a proxy in front of the function, such as Cloudflare, reads its own.
 * A load balancer's event has no `sourceIp`: put `awsAlb({ trust: exclusiveConnection("reason") })` in
 * the settings, and the address is the one the load balancer reports. Never throws: an event it cannot
 * read gives the unreadable input.
 */
export function awsLambdaInput<const W extends string = never>(
  event: AwsLambdaEventLike,
  options?: {
    /**
     * Declares that the client is `STRONG`, with the reason nobody else can invoke the function, such
     * as "only the function URL may invoke the function".
     */
    readonly treatAsStrong?: NonEmptyReason<W> | undefined;
  },
): HopwalkInput {
  try {
    const address = readSourceIp(event.requestContext);
    const texts = new Map([...headerTexts(event.headers), ...headerTexts(event.multiValueHeaders)]);
    return {
      connection: {
        kind: ConnectionKind.PLATFORM,
        name: "aws-lambda",
        address,
        treatAsStrong: options?.treatAsStrong,
        forwardedFor: awsAppended(texts.get("x-forwarded-for")?.[0], address) ? 1 : 0,
      },
      headers: headerSource(texts),
      // A function URL and API Gateway take only HTTPS. A load balancer says in a header what it was.
      ...(address === undefined ? {} : { protocol: "https" }),
    };
  } catch {
    return unreadableInput();
  }
}

/** The address AWS saw the request come from; undefined for a load balancer's event. */
function readSourceIp(context: object): string | undefined {
  const { http, identity, elb } = context as { http?: unknown; identity?: unknown; elb?: unknown };
  if (typeof elb === "object" && elb !== null) return undefined;
  const { sourceIp } = (http ?? identity) as { sourceIp?: unknown };
  if (typeof sourceIp !== "string") throw new TypeError("the event has no source address");
  return sourceIp;
}

/**
 * Whether the last X-Forwarded-For entry is the address AWS saw, so AWS appended it. Only the last one
 * is compared: a visitor can write any entry before it.
 */
function awsAppended(forwardedFor = "", address = ""): boolean {
  const seen = parseIp(address);
  const last = forwardedFor.slice(forwardedFor.lastIndexOf(",") + 1);
  return seen !== undefined && parseIp(last) === seen;
}

/** Each header's lines joined, by lower-case name: one text per spelling the event has the name under. */
function headerTexts(headers: unknown): Map<string, string[]> {
  if (typeof (headers ?? {}) !== "object") throw new TypeError("the headers are not an object");
  const texts = new Map<string, string[]>();
  for (const [spelling, value] of Object.entries(headers ?? {})) {
    const lines: unknown[] = [value ?? []].flat();
    if (lines.length === 0) continue;
    if (lines.some((line) => typeof line !== "string")) throw new TypeError("a header is not text");
    const name = spelling.toLowerCase();
    texts.set(name, [...(texts.get(name) ?? []), lines.join(", ")]);
  }
  return texts;
}

function headerSource(texts: ReadonlyMap<string, readonly string[]>): HeaderSource {
  return {
    get(name: string): string | null {
      const [text, ...others] = texts.get(name.toLowerCase()) ?? [];
      // An event does not keep the order of its headers, so joining two spellings could put a
      // visitor's line after the one the last proxy wrote.
      if (others.length > 0) throw new Error(`the event has ${name} under two spellings`);
      return text ?? null;
    },
  };
}
