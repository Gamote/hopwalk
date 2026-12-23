import { Assurance } from "./assurance.js";
import { APPENDS, type Position, type ProxyDef } from "./define-proxy.js";
import { ENTRY_HEADER_KEYS, ENTRY_HEADERS, type EntryHeader } from "./headers.js";
import { saysProtocolThere } from "./protocol.js";
import { WhenNotFirst } from "./proxy-spec.js";
import { type Reachability, strongIsReachable } from "./reachability.js";
import { proxyDefs, type Settings } from "./settings.js";
import { describeTrust } from "./trust.js";

function describeReads(proxy: ProxyDef): string {
  const parts: string[] = [];
  if (proxy.reads.headers.length > 0) parts.push(`headers ${proxy.reads.headers.join(", ")}`);
  if (proxy.reads.values.length > 0) parts.push(`values ${proxy.reads.values.join(", ")}`);
  for (const key of ENTRY_HEADER_KEYS) {
    const entries = proxy.reads[key];
    if (entries > 0)
      parts.push(
        `${ENTRY_HEADERS[key]}, ${entries} ${entries === 1 ? "entry" : "entries"}${key === "forwarded" && saysProtocolThere(proxy) ? ", with its proto" : ""}`,
      );
  }
  if (proxy.reads.proxyProtocol) parts.push("the PROXY protocol source");
  if (proxy.protocol !== undefined) parts.push("the protocol by its own function");
  else if (proxy.reads.protocol !== undefined)
    parts.push(`the protocol in ${proxy.reads.protocol}`);
  if (proxy.reads.host !== undefined) parts.push(`the host in ${proxy.reads.host}`);
  return parts.length === 0 ? "nothing" : parts.join("; ");
}

function describeProxy(
  proxy: ProxyDef,
  required: Position["required"],
  head: string,
  indent: string,
  readByPosition: readonly EntryHeader[],
): string[] {
  const lines = [`${head}${proxy.name}`];
  const check =
    proxy.trust === undefined
      ? `a trust function${proxy.credentials.length > 0 ? `, with the credentials ${proxy.credentials.map((name) => `${proxy.name}.${name}`).join(", ")}` : ""}; its assurance is known only per request`
      : describeTrust(proxy.trust, proxy.treatAsStrong, proxy.name);
  lines.push(`${indent}  trusted by: ${check}`);
  lines.push(`${indent}  reads: ${describeReads(proxy)}`);
  if (proxy.healthCheck !== undefined) {
    lines.push(
      `${indent}  health check: User-Agent ${JSON.stringify(proxy.healthCheck.userAgent)}${proxy.healthCheck.whenNotFirst === WhenNotFirst.IGNORE ? ", when first" : ""}`,
    );
  }
  if (proxy.repeats !== undefined)
    lines.push(`${indent}  repeats: one or more of them, one behind the other`);
  if (proxy.edge !== undefined)
    lines.push(
      `${indent}  edge${proxy.edge.allowPrivate ? ": { allowPrivate: true }, so its report may be private" : ""}`,
    );
  for (const key of readByPosition)
    if (proxy.reads.appendsNothing[key])
      lines.push(
        `${indent}  declares ${APPENDS[key]}: false: it appends nothing to ${ENTRY_HEADERS[key]}`,
      );
  if (required !== undefined) lines.push(`${indent}  ${describeRequired(required)}`);
  return lines;
}

function describeRequired(required: Position["required"]): string {
  if (required === false) return "not required: a request may go around it";
  if (typeof required === "function")
    return "required is a function of the request: a request may go around it only when that returns false";
  return "required";
}

function describePosition(
  position: Position,
  head: string,
  indent: string,
  readByPosition: readonly EntryHeader[],
): string[] {
  if (position.kind === "proxy")
    return describeProxy(position, position.required ?? true, head, indent, readByPosition);
  return [
    `${head}${position.name}, one of:`,
    ...position.members.flatMap(([first, ...further]) => [
      ...describeProxy(first, undefined, `${indent}- `, `${indent}  `, readByPosition),
      ...further.flatMap((next) =>
        describePosition(next, `${indent}  then `, `${indent}       `, readByPosition),
      ),
    ]),
    `${indent}${describeRequired(position.required)}`,
  ];
}

export function describeSettings(settings: Settings, reachability: Reachability): string {
  const lines: string[] = [];
  const proxies = proxyDefs(settings.positions);
  const readByPosition = ENTRY_HEADER_KEYS.filter((key) =>
    proxies.some(({ reads }) => reads[key] > 0),
  );
  if (settings.positions.length === 0) {
    lines.push("no proxies: the client is the connection");
  } else {
    lines.push("proxies, nearest the app first:");
    settings.positions.forEach((position, index) => {
      lines.push(...describePosition(position, `  ${index + 1}. `, "     ", readByPosition));
    });
  }
  const vias = [...reachability].map(
    ([via, assurances]) => `${via} (${[...assurances].join(" or ")})`,
  );
  lines.push(`a fully trusted client can come via: ${vias.join(", ")}`);
  if (strongIsReachable(reachability))
    lines.push(
      `on a platform such as AWS Lambda, no client is ${Assurance.STRONG} unless the connection says treatAsStrong`,
    );
  const silent = proxies
    .filter(
      (proxy) =>
        reachability.has(proxy.name) &&
        proxy.protocol === undefined &&
        proxy.reads.protocol === undefined &&
        !saysProtocolThere(proxy),
    )
    .map(({ name }) => name);
  if (silent.length > 0)
    lines.push(
      `protocol is undefined for a client via: ${silent.join(", ")}, because reads.protocol is left out`,
    );
  if (settings.hosts !== undefined)
    lines.push(
      settings.hosts.takesAny
        ? "host may be any name, because hosts has *, so your app has to check it"
        : `host is one of: ${[...settings.hosts.entries].join(", ")}`,
    );
  lines.push(
    settings.minimumAssurance === Assurance.WEAK
      ? "visitor may have a WEAK address"
      : `visitor needs a STRONG address${settings.minimumAssurance === undefined ? ", because minimumAssurance is left out" : ""}`,
  );
  return lines.join("\n");
}
