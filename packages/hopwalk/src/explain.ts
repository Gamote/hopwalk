import type { Assurance } from "./assurance.js";
import type { Located, ProxyRecord, ResultData } from "./client-address.js";
import { stopReasonLink } from "./docs-links.js";
import { FORWARDED } from "./headers.js";
import type { HostReading } from "./host.js";
import type { HeaderSource } from "./input.js";
import { formatAddress } from "./ip-parse.js";
import type { ProtocolReading } from "./protocol.js";
import type { ReadLog } from "./request-state.js";

function describeLocated(entry: Located<string, Assurance> | undefined): string {
  if (entry === undefined) return "none";
  return `${entry.ip} via ${entry.via}, ${entry.assurance}${entry.infrastructure ? ", infrastructure" : ""}`;
}

function describeProtocol({ protocol, source, missing }: ProtocolReading): string[] {
  if (missing !== undefined)
    return [`protocol: none via ${missing.proxy}, because ${missing.cause}`];
  return protocol === undefined ? [] : [`protocol: ${protocol} via ${source}`];
}

function describeHost({ host, via, note }: HostReading): string[] {
  if (note === undefined) return [];
  const by = via === undefined ? "" : ` via ${via}`;
  return [`host: ${host ?? "none"}${by}, ${host === undefined ? "because" : "from"} ${note}`];
}

/** How a result came about, line by line: parsed addresses, names, codes and lengths, never a raw header value. */
export function explain(
  data: ResultData,
  client: Located<string, Assurance> | undefined,
  proxies: readonly ProxyRecord<string, string>[],
  unreadHeaders: readonly string[],
): string {
  const lines: string[] = [];
  const connection = data.connection;
  const start = [connection.kind, "name" in connection && connection.name, connection.ip];
  lines.push(
    `connection: ${start.filter(Boolean).join(" ")}${data.treatAsStrong === undefined ? "" : `, treated as strong: ${data.treatAsStrong}`}`,
  );
  for (const { name, status, assurance, reported, reason } of proxies) {
    const times = data.records.get(name)?.times ?? 1;
    const parts = [
      status,
      assurance,
      times > 1 && `${times} in a row`,
      reported && `reported ${reported}`,
      reason !== status && reason && `reason ${reason}`,
    ];
    lines.push(`proxy ${name}: ${parts.filter(Boolean).join(", ")}`);
  }
  lines.push(
    `client: ${describeLocated(client)}`,
    ...describeProtocol(data.protocol),
    ...describeHost(data.host),
  );
  lines.push(`fully trusted: ${data.fullyTrusted ? "yes" : "no"}`);
  if (data.stoppedAt !== undefined) {
    lines.push(`stopped at: ${data.stoppedAt.proxy}, ${data.stoppedAt.reason}`);
    const link = data.isComplete ? undefined : stopReasonLink(data.stoppedAt.reason);
    if (link !== undefined) lines.push(`see ${link}`);
  }
  for (const anomaly of data.anomalies) {
    const concern = Object.entries(anomaly.concern).map(([kind, value]) => `${kind} ${value}`);
    lines.push(`anomaly: ${anomaly.code}, ${anomaly.class} (${concern.join("")})`);
  }
  if (data.anomaliesDropped > 0) lines.push(`anomalies dropped: ${data.anomaliesDropped}`);
  const reads = data.reads.map((entry) => `read ${entry.what}: ${describeRead(entry)}`);
  lines.push(...new Set(reads));
  const unread = present(unreadHeaders, data.headers());
  if (unread.length > 0)
    lines.push(
      `headers that no setting reads: ${unread.join(", ")}; a visitor can send such headers too`,
    );
  return lines.join("\n");
}

/** Those of the names that the request has; none when its headers can no longer be read. */
function present(names: readonly string[], headers: HeaderSource | undefined): readonly string[] {
  try {
    return names.filter((name) => typeof headers?.get(name) === "string");
  } catch {
    return [];
  }
}

function describeRead({ what, read }: ReadLog): string {
  const because = "because" in read ? `, because ${read.because}` : "";
  if (read.kind === "missing")
    return read.entries === undefined
      ? `missing${because}`
      : `${read.entries.found} of ${read.entries.needed} addresses`;
  const text = `${read.kind}, ${read.length} characters${because}`;
  if (read.kind === "address") return `${text}, ${formatAddress(read.ip)}`;
  return what === FORWARDED && because === ""
    ? `${text}. With header, hopwalk reads a single address there. For entries such as for=203.0.113.7, write reads: { forwarded: 1 }`
    : text;
}
