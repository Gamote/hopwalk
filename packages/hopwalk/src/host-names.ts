import { ConfigErrorCode, HopwalkConfigError } from "./config-error.js";
import { formatAddress, parseAddress } from "./ip-parse.js";

/** A name in small letters, without the dot at its end and without the port of http or https. */
export interface HostName {
  readonly name: string;
  readonly port: string | undefined;
}

/** A name of up to 253 characters or an IPv6 address in brackets, and after either a port. */
const NAME =
  /^(?:(?=.{1,253}(?:$|\.$|\.?:))([a-z0-9_-]+(?:\.[a-z0-9_-]+)*)\.?|\[([0-9a-f:.]+)\])(?::([0-9]{0,5}))?$/i;
/** Browsers leave these out for a site on https and on http, and some proxies write them. */
const LEFT_OUT: ReadonlySet<number> = new Set([80, 443]);
const EXAMPLES = "shop.example, *.shops.example, localhost:3000 or [::1]";

/** The text of a `Host` header as a name; undefined for anything else. */
export function parseHost(text: string): HostName | undefined {
  const [, name, brackets, digits = ""] = NAME.exec(text) ?? [];
  const port = digits === "" ? undefined : Number(digits);
  if (port !== undefined && port > 65_535) return undefined;
  const ip = brackets === undefined ? undefined : parseAddress(brackets);
  const host = ip?.version === 6 ? `[${formatAddress(ip)}]` : name?.toLowerCase();
  if (host === undefined) return undefined;
  return { name: host, port: port === undefined || LEFT_OUT.has(port) ? undefined : String(port) };
}

export function formatHost({ name, port }: HostName): string {
  return port === undefined ? name : `${name}:${port}`;
}

/** The names of the app, as `hosts` lists them. */
export class HostNames {
  /** For `describeSettings()`: each one in the form in which it is compared. */
  readonly entries: ReadonlySet<string>;
  /** Whether `"*"` lets every name through. */
  readonly takesAny: boolean;

  constructor(hosts: unknown) {
    if (!Array.isArray(hosts) || hosts.length === 0)
      throw invalid('hosts is a list of the names of your app, such as ["shop.example"]');
    this.entries = new Set(hosts.map(checkEntry));
    this.takesAny = this.entries.has("*");
  }

  /** Whether the list has this name itself, or the part after its first dot behind a `*`. */
  lists(host: HostName): boolean {
    const text = formatHost(host);
    const dot = text.indexOf(".");
    return this.entries.has(text) || (dot > 0 && this.entries.has(`*${text.slice(dot)}`));
  }
}

function invalid(message: string): HopwalkConfigError {
  return new HopwalkConfigError(ConfigErrorCode.INVALID_OPTION, message);
}

/** An entry in the form in which names are compared; undefined when it can't be one. */
function parseEntry(text: string): string | undefined {
  if (text === "*") return text;
  const isPattern = text.startsWith("*.");
  const host = parseHost(isPattern ? text.slice(2) : text);
  if (host === undefined || (isPattern && host.name.startsWith("["))) return undefined;
  return `${isPattern ? "*." : ""}${formatHost(host)}`;
}

function checkEntry(entry: unknown, index: number): string {
  if (typeof entry !== "string") throw invalid(`hosts[${index}] is not a text`);
  const parsed = parseEntry(entry);
  if (parsed !== undefined) return parsed;
  throw invalid(`${JSON.stringify(entry)} in hosts is no name: ${adviceFor(entry)}`);
}

function adviceFor(entry: string): string {
  const withoutRest = entry.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/[/?#].*$/s, "");
  const meant = parseEntry(withoutRest.replace(/^\./, "*."));
  if (meant !== undefined) return `write ${JSON.stringify(meant)}`;
  if (/[^\0-\x7f]/.test(withoutRest))
    return `browsers send such letters in another form, so write what new URL("https://${withoutRest}").host gives`;
  if (entry.includes("*"))
    return "* stands alone, or for the first part of a name, as in *.shops.example";
  return `write one such as ${EXAMPLES}`;
}
