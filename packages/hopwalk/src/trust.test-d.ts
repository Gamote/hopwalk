import type { IncomingMessage } from "node:http";
import { expectTypeOf, test } from "vitest";
import { credential, exclusiveConnection, type HopwalkInput } from "./index.js";

test("a credential passes only on exactly true, synchronously, and reads a request only when annotated", () => {
  const edgeSecret = credential(
    "edge-secret",
    (input) => input.headers.get("x-edge-secret") === "s",
  );
  expectTypeOf<(typeof edgeSecret)["name"]>().toEqualTypeOf<"edge-secret">();
  credential(
    "client-certificate",
    (input: HopwalkInput<IncomingMessage>) => input.request.socket.remoteAddress !== undefined,
  );
  // @ts-expect-error a promise is never a pass
  credential("x", async () => true);
  // @ts-expect-error a header value is not a boolean
  credential("x", (input) => input.headers.get("authorization"));
  // @ts-expect-error without an annotated request type there is no request
  credential("x", (input) => input.request !== undefined);
});

test("an exclusive connection needs a reason", () => {
  exclusiveConnection("only nginx has access to the socket");
  const fromSettings = "only nginx has access to the socket" as string;
  exclusiveConnection(fromSettings);
  // @ts-expect-error a reason is required
  exclusiveConnection();
  // @ts-expect-error an empty reason
  exclusiveConnection("");
});
