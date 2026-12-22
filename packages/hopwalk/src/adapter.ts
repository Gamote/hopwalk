import {
  type AccessRefusedError,
  type AllowOnlyOptions,
  allowAllExcept,
  allowOnly,
} from "./access-refused.js";
import type { ClientAddress } from "./client-address.js";
import type { AnyProxy } from "./define-proxy.js";
import { type Engine, findEngine } from "./engine.js";
import type { Hopwalk, ResultOfTypes } from "./hopwalk.js";
import { type HopwalkInput, unreadableInput } from "./input.js";
import type { IpRanges } from "./ip-ranges.js";
import { WarningCode } from "./warnings.js";

/**
 * What a framework adapter builds on: `capture(request)` when a request arrives, then
 * `resolve(request)`, the same as `Hopwalk.resolve` but given the framework's request: `input` turns
 * that request into the input, and the result is kept per request, never per socket. When the settings
 * declare a `requestType`, the request is also passed as `input.request`. `trustsEveryProxy` and
 * `countsProxies`, when given, are asked how the framework trusts proxies, on the first request that can
 * answer it, and a yes warns once.
 * `allowOnly` and `allowAllExcept` give a function for a list of addresses, which returns the error that a
 * refused request ends with, or undefined for one that may go on. They check the list right away, and a
 * mistake in it throws `HopwalkConfigError`.
 * `capture` and `resolve` never throw: an `input` that throws gives the unreadable input, and a request `resolve`
 * sees before `capture` is captured late, with one warning. Something that isn't a request, or that `input`
 * makes no input of, gives a result without a visitor, with one warning of its own.
 */
export function createAdapter<Proxies extends readonly AnyProxy[], Req, R extends object>(
  hopwalk: Hopwalk<Proxies, Req> &
    (unknown extends Req
      ? unknown
      : R extends Req
        ? unknown
        : {
            readonly problem: "hopwalk: the settings declare a request type that the adapter's input does not take";
          }),
  options: {
    /** Names the adapter in warnings: `hopwalk (<name> adapter): ...`. */
    readonly name: string;
    /** Builds the input when the request arrives. */
    readonly input: (request: R) => HopwalkInput;
    /**
     * Whether the framework trusts every proxy, so that its own client address is whatever the client sends.
     * Undefined when this request can't tell.
     */
    readonly trustsEveryProxy?: ((request: R) => boolean | undefined) | undefined;
    /**
     * Whether the framework trusts proxies by their number, without checking who connects. Undefined when this
     * request can't tell.
     */
    readonly countsProxies?: ((request: R) => boolean | undefined) | undefined;
  },
): {
  capture(request: R): void;
  resolve(request: R): ResultOfTypes<Proxies>;
  /** Refuses every request but those of visitors in the list, whose address has to be `STRONG` by default. */
  allowOnly(
    ranges: readonly (string | IpRanges)[] | IpRanges,
    options?: AllowOnlyOptions,
  ): (request: R) => AccessRefusedError | undefined;
  /** Refuses visitors in the list, and requests without a visitor. */
  allowAllExcept(
    ranges: readonly (string | IpRanges)[] | IpRanges,
  ): (request: R) => AccessRefusedError | undefined;
} {
  const engine: Engine | undefined = findEngine(hopwalk);
  if (engine === undefined) throw new TypeError("hopwalk: createAdapter takes a Hopwalk instance");
  const { name, input, trustsEveryProxy, countsProxies } = (options ?? {}) as Partial<
    typeof options
  >;
  if (typeof name !== "string" || typeof input !== "function")
    throw new TypeError("hopwalk: createAdapter takes { name, input }, a string and a function");
  /** Holds each input for as long as its request lives, also for the result, which only looks for it. */
  const inputs = new WeakMap<R, HopwalkInput>();
  const results = new WeakMap<R, ResultOfTypes<Proxies>>();

  const warnUnreadable = () =>
    engine.warnings.warn(
      WarningCode.INPUT_UNREADABLE,
      `hopwalk (${name} adapter): got something that isn't a request, or one that can't be read, so there is no visitor. Give resolve() the object that the framework passes to your routes, its request or its context, and not a part of it. Where there is only Node's own request, as when a WebSocket opens, call hopwalk.resolve(nodeInput(request)) instead. If the request is the right one, the adapter needs an input function that can read it`,
    );
  const warnLate = () =>
    engine.warnings.warn(
      WarningCode.ADAPTER_REGISTERED_LATE,
      `hopwalk (${name} adapter): a request reached resolve() before the adapter captured it; register the adapter before the routes, on the app that serves them. A request that opens a WebSocket may never reach the adapter. Its result is right if you ask as soon as it opens, and then you can ignore this`,
    );
  /** Stands for the input of a request whose `input` threw, which has its own warning. */
  const failed = unreadableInput();
  const build = (request: R): HopwalkInput => {
    try {
      const built = input(request);
      return engine.settings.passesRequest ? ({ ...built, request } as HopwalkInput) : built;
    } catch (error) {
      engine.warnings.failed(`the input function of the ${name} adapter`, error);
      return failed;
    }
  };
  const resolveInput = (built: HopwalkInput, isLate: boolean) => {
    let isUnreadable = false;
    const result = engine.resolve(built, () => {
      isUnreadable = built !== failed;
    });
    if (isUnreadable) warnUnreadable();
    else if (isLate) warnLate();
    return result as ResultOfTypes<Proxies>;
  };
  /** What to ask about the framework's own setting for proxies, until a request can answer it. */
  let questions = [
    {
      ask: trustsEveryProxy,
      warn: () =>
        engine.warnings.warn(
          WarningCode.FRAMEWORK_TRUSTS_EVERY_PROXY,
          `hopwalk (${name} adapter): the framework trusts every proxy, or decides by a function the adapter cannot inspect, so its own client address may be whatever the client sends; never use it, use the adapter's resolve()`,
        ),
    },
    {
      ask: countsProxies,
      warn: () =>
        engine.warnings.warn(
          WarningCode.FRAMEWORK_COUNTS_PROXIES,
          `hopwalk (${name} adapter): the framework trusts proxies by a number, and a number doesn't check who connects. Its own client address may be your proxy's, or one that the visitor chose. Never use it, use the adapter's resolve()`,
        ),
    },
  ];
  const askAboutProxies = (request: R) => {
    questions = questions.filter(({ ask, warn }) => {
      if (ask === undefined) return false;
      try {
        const answer = ask(request);
        if (answer === true) warn();
        return answer === undefined;
      } catch {
        return true;
      }
    });
  };

  const adapter = Object.freeze({
    capture(request: R): void {
      try {
        askAboutProxies(request);
        if (!inputs.has(request)) inputs.set(request, build(request));
      } catch {
        // The adapter must never fail a request; resolve() builds the input late if this did not.
      }
    },
    resolve(request: R) {
      if (typeof request !== "object" || request === null)
        return resolveInput(unreadableInput(), false);
      const known = results.get(request);
      if (known !== undefined) return known;
      const isLate = !inputs.has(request);
      if (isLate) {
        askAboutProxies(request);
        inputs.set(request, build(request));
      }
      const result = resolveInput(inputs.get(request) as HopwalkInput, isLate);
      results.set(request, result);
      return result;
    },
    allowOnly(ranges: readonly (string | IpRanges)[] | IpRanges, options?: AllowOnlyOptions) {
      return checked(allowOnly(engine, ranges, options));
    },
    allowAllExcept(ranges: readonly (string | IpRanges)[] | IpRanges) {
      return checked(allowAllExcept(ranges));
    },
  });
  const checked =
    (check: (result: ClientAddress) => AccessRefusedError | undefined) => (request: R) =>
      check(adapter.resolve(request) as unknown as ClientAddress);
  return adapter;
}
