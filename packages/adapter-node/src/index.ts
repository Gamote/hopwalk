import {
  type Connection,
  ConnectionKind,
  type HeaderSource,
  type HopwalkInput,
  unreadableInput,
} from "hopwalk";

/** The members of Node's `IncomingMessage` that `nodeInput` reads. Node's request satisfies it. */
export interface NodeRequestLike {
  readonly socket: {
    readonly remoteAddress?: string | undefined;
    /** True on a TLS connection, which Node's own type names only there. */
    readonly encrypted?: unknown;
  };
  readonly rawHeaders: readonly string[];
}

/**
 * The input for a Node request (`node:http`, `https`, HTTP/2's compatibility API; Express's and
 * Fastify's raw request). The connection is a Unix socket only when the server that received the
 * request listens on one, so a closed server, Fastify's `inject` or a socket handed over as a file
 * descriptor give TCP, never a Unix socket. Headers come from `rawHeaders`, every line of a name
 * joined in order with ", ", never from `req.headers`, which keeps one of two `User-Agent`,
 * `Authorization` or `Host` lines. Never throws: a request it cannot read gives the unreadable input.
 */
export function nodeInput(req: NodeRequestLike): HopwalkInput {
  try {
    const socket: unknown = req?.socket;
    if (typeof socket !== "object" || socket === null) return unreadableInput();
    const rawHeaders: unknown = req.rawHeaders;
    if (!Array.isArray(rawHeaders) || rawHeaders.some((item) => typeof item !== "string"))
      return unreadableInput();
    return {
      connection: socketConnection(socket),
      headers: rawHeadersSource(rawHeaders as readonly string[]),
      protocol: (socket as { encrypted?: unknown }).encrypted === true ? "https" : "http",
    };
  } catch {
    return unreadableInput();
  }
}

function socketConnection(socket: object): Connection {
  if (listensOnUnixSocket(socket)) return { kind: ConnectionKind.UNIX_SOCKET };
  const { remoteAddress } = socket as { remoteAddress?: unknown };
  // Empty when a framework makes up a request inside the app, as Nuxt does for `useFetch`.
  return typeof remoteAddress === "string" && remoteAddress !== ""
    ? { kind: ConnectionKind.TCP, address: remoteAddress }
    : { kind: ConnectionKind.TCP };
}

/** True only when the socket's server answers `address()` with a string, a socket path. */
function listensOnUnixSocket(socket: object): boolean {
  try {
    const server = (socket as { server?: unknown }).server;
    if (typeof server !== "object" || server === null) return false;
    const address = (server as { address?: unknown }).address;
    return typeof address === "function" && typeof address.call(server) === "string";
  } catch {
    return false;
  }
}

/**
 * Fetch's `get` over Node's raw header lines, indexed on the first read. HTTP/2 has the name of the site in
 * `:authority`, which `Host` stands for here. A visitor can send both, and then two that differ are both given.
 */
function rawHeadersSource(rawHeaders: readonly string[]): HeaderSource {
  let lines: Map<string, string[]> | undefined;
  return {
    get(name: string): string | null {
      if (lines === undefined) {
        lines = new Map();
        for (let i = 0; ; i += 2) {
          const name = rawHeaders[i];
          const value = rawHeaders[i + 1];
          if (name === undefined || value === undefined) break;
          const lineName = name.toLowerCase();
          const values = lines.get(lineName);
          if (values === undefined) lines.set(lineName, [value]);
          else values.push(value);
        }
      }
      const asked = name.toLowerCase();
      const values = lines.get(asked);
      const authority = asked === "host" ? lines.get(":authority") : undefined;
      if (authority === undefined) return values?.join(", ") ?? null;
      return [...new Set([...authority, ...(values ?? [])])].join(", ");
    },
  };
}
