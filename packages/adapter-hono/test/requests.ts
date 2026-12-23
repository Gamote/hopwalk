import { request as httpRequest, type IncomingMessage, type RequestOptions } from "node:http";
import { text } from "node:stream/consumers";

/** What the app has to answer: a status and a body, which is JSON for an object. */
export type Answer = readonly [status: number, body: string | object];

/** Asks the app for a path with these header lines, names and values in turn, so that one can come twice. */
export async function ask(
  server: Pick<RequestOptions, "port" | "socketPath">,
  path: string,
  lines: readonly string[],
): Promise<Answer> {
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    const headers = ["Host", "app.test", "Connection", "close", ...lines];
    httpRequest({ host: "127.0.0.1", ...server, path, headers, agent: false }, resolve)
      .on("error", reject)
      .end();
  });
  const body = await text(response);
  return [response.statusCode ?? 0, body.startsWith("{") ? JSON.parse(body) : body];
}

const forwardedFor = (...values: readonly string[]) =>
  values.flatMap((value) => ["X-Forwarded-For", value]);
const visitor = {
  ip: "203.0.113.7",
  assurance: "STRONG",
  key: "203.0.113.7",
  host: "app.test",
};

/**
 * The requests that every runtime has to answer in the same way. `ownProtocol` is what the runtime itself
 * says about a connection without TLS, and is missing where it can't be believed.
 */
export const requests = (
  ownProtocol?: "http",
): readonly (readonly [
  title: string,
  path: string,
  lines: readonly string[],
  answer: Answer,
])[] => [
  [
    "the visitor behind the proxy, the protocol and the host",
    "/who",
    [...forwardedFor("203.0.113.7"), "X-Forwarded-Proto", "https"],
    [200, { ...visitor, protocol: "https" }],
  ],
  [
    "the visitor who made up an address in front",
    "/who",
    forwardedFor("6.6.6.6, 203.0.113.7"),
    [200, visitor],
  ],
  [
    "the visitor who made up a line of their own",
    "/who",
    forwardedFor("6.6.6.6", "203.0.113.7"),
    [200, visitor],
  ],
  [
    "nobody when somebody goes around the proxy",
    "/around/who",
    [...forwardedFor("203.0.113.7"), "X-Forwarded-Proto", "https"],
    [200, { reason: "NOT_TRUSTED", ...(ownProtocol && { protocol: ownProtocol }) }],
  ],
  ["a visitor in the list", "/office", forwardedFor("203.0.113.7"), [200, "in"]],
  [
    "a 403 for a visitor who isn't in the list",
    "/office",
    forwardedFor("203.0.113.7, 198.51.100.1"),
    [403, "Forbidden"],
  ],
  [
    "a 403 for somebody who goes around the proxy to the list",
    "/around/office",
    forwardedFor("203.0.113.7"),
    [403, "Forbidden"],
  ],
  ["a visitor who isn't blocked", "/open", forwardedFor("198.51.100.1"), [200, "in"]],
  [
    "a 403 for a blocked visitor",
    "/open",
    forwardedFor("198.51.100.1, 203.0.113.7"),
    [403, "Forbidden"],
  ],
  [
    "a 403 for somebody who goes around the proxy to the block list",
    "/around/open",
    forwardedFor("198.51.100.1"),
    [403, "Forbidden"],
  ],
];

/** Who the app says a visitor was, asked after the answer went out and the connection closed. */
export async function askAfterwards(
  server: Pick<RequestOptions, "port" | "socketPath">,
): Promise<Answer> {
  await ask(server, "/leave", forwardedFor("203.0.113.7"));
  await new Promise((resolve) => setTimeout(resolve, 100));
  return ask(server, "/left", []);
}
