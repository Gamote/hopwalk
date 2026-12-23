import { Call, callUser, type ProxyEnv } from "./call-user.js";
import { readSingle } from "./headers.js";
import { formatAddress, type IpBytes } from "./ip-parse.js";

/** The context a proxy's `view` receives. `view` runs only when the read gave a report. */
export interface ViewContext<H extends string, V extends string> {
  /** The proxy's report. */
  readonly report: string;
  value(name: H | V): string | undefined;
  parsed(name: H): string | undefined;
  /** The X-Forwarded-For entries this proxy's read passed, nearest first, those that parse. */
  passedForwardedFor(): readonly string[];
}

/** Runs a proxy's view on its report, once the walk moved the cursor past what it read: the view, or `{ failed }` when the function threw or returned a promise. */
export function runView(
  env: ProxyEnv,
  reported: IpBytes,
  cursorBefore: number,
): { readonly value: unknown } | { readonly failed: true } {
  const { state, def } = env;
  if (def.view === undefined) return { value: undefined };
  const call = new Call(env, "view");
  const cursorAfter = state.cursors.forwardedFor;
  const context: ViewContext<string, string> = {
    report: formatAddress(reported),
    value(name: string): string | undefined {
      return state.headers.get(call.header(name, true)) ?? undefined;
    },
    parsed(name: string): string | undefined {
      const read = readSingle(state.headers.get(call.header(name, false)));
      return read.kind === "address" ? formatAddress(read.ip) : undefined;
    },
    passedForwardedFor(): readonly string[] {
      const passed: string[] = [];
      for (let index = cursorBefore; index < cursorAfter; index++) {
        const read = state.forwardedFor().read(index);
        if (read.kind === "address") passed.push(formatAddress(read.ip));
      }
      return Object.freeze(passed);
    },
  };
  const view = def.view;
  const result = callUser(state, call.what, () => {
    const value = view(context);
    return typeof value === "object" && value !== null ? Object.freeze(value) : value;
  });
  if (!result.ok || call.violation) return { failed: true };
  return { value: result.value };
}
