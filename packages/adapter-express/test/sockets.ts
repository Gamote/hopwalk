import net from "node:net";

/**
 * Sends raw HTTP/1.1 requests over one socket, in order, so a test controls every header line (two
 * lines of one header included) and can reuse a keep-alive connection. Returns each response body.
 */
export async function rawRequests<const Requests extends readonly (readonly string[])[]>(
  port: number,
  requests: Requests,
  path = "/who",
): Promise<{ -readonly [K in keyof Requests]: string }> {
  const socket = net.connect(port, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    socket.once("connect", () => resolve());
    socket.once("error", reject);
  });
  let buffer = "";
  socket.on("data", (chunk) => {
    buffer += chunk;
  });
  const bodies: string[] = [];
  for (const [index, lines] of requests.entries()) {
    const last = index === requests.length - 1;
    socket.write(
      `${[`GET ${path} HTTP/1.1`, "Host: api.example.com", `Connection: ${last ? "close" : "keep-alive"}`, ...lines].join("\r\n")}\r\n\r\n`,
    );
    bodies.push(await nextBody());
  }
  socket.destroy();
  return bodies as { -readonly [K in keyof Requests]: string };

  async function nextBody(): Promise<string> {
    for (;;) {
      const end = buffer.indexOf("\r\n\r\n");
      if (end >= 0) {
        const head = buffer.slice(0, end);
        const length = Number(/content-length: (\d+)/i.exec(head)?.[1] ?? "0");
        if (buffer.length >= end + 4 + length) {
          const body = buffer.slice(end + 4, end + 4 + length);
          buffer = buffer.slice(end + 4 + length);
          return body;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }
}
