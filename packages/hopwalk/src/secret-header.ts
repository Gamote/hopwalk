import { ConfigErrorCode, HopwalkConfigError } from "./config-error.js";
import type { Position, ProxyDef } from "./define-proxy.js";
import { isToken } from "./headers.js";
import { type AnyCredential, type Credential, credential } from "./trust.js";
import { WarningCode, type Warnings } from "./warnings.js";

/** Low enough for CDNs that limit the length of the secret: KeyCDN allows 15 letters and digits. */
const SHORT_BELOW = 12;

/** Every credential made here, with what is wrong with its secrets. Kept until a request needs them, because a build has no secrets and must not fail. */
const problems = new WeakMap<AnyCredential, "SECRET_MISSING" | "SECRET_TOO_SHORT" | undefined>();

/**
 * For `trust`: the proxy proves itself with a secret that it sends in this header on every request. Only
 * the proxy and the app may know it, and the proxy has to overwrite what a visitor sends under the name.
 *
 * With a list, each secret in it counts, so that a new one can replace an old one while the app runs.
 * Spaces and line ends around a secret don't count. A missing or empty secret is never accepted: without
 * any other, nobody is trusted, a proxy with `required: false` is required, and the warning
 * `SECRET_MISSING` says so at the first request that needs the secret. One with fewer than 12 characters
 * works, with the warning `SECRET_TOO_SHORT`.
 */
export function secretHeader<const H extends string>(
  header: H,
  secret: string | undefined | readonly (string | undefined)[],
): Credential<H> {
  // The message leaves out what was given, because it can be the secret in the wrong place.
  if (!isToken(header))
    throw new HopwalkConfigError(
      ConfigErrorCode.INVALID_NAME,
      "secretHeader takes the name of a header first, and then the secret",
    );
  const given: readonly unknown[] = Array.isArray(secret) ? secret : [secret];
  const texts = given.map((item) => item ?? "");
  if (!texts.every((text) => typeof text === "string"))
    throw new HopwalkConfigError(
      ConfigErrorCode.INVALID_TRUST,
      `the secret for ${header} must be text, or a list of texts`,
    );
  // A file often ends with a line end, which no header can carry there. Most servers also take spaces off a
  // header's value, but not all do, so the check takes them off what was sent as well.
  const secrets = texts.map((text) => text.trim()).filter((text) => text !== "");
  const made = credential(header, ({ headers }) => {
    const sent = (headers.get(header) ?? "").trim();
    return secrets.map((known) => isSame(sent, known)).includes(true);
  });
  const hasShort = secrets.some(({ length }) => length < SHORT_BELOW);
  const problem = hasShort ? WarningCode.SECRET_TOO_SHORT : undefined;
  problems.set(made, secrets.length === 0 ? WarningCode.SECRET_MISSING : problem);
  return made;
}

/** The names of the headers in which this proxy sends a secret. */
export function secretHeaderNames({ trust }: ProxyDef): readonly string[] {
  if (trust?.kind !== "parts") return [];
  return trust.credentials.filter((part) => problems.has(part)).map(({ name }) => name);
}

/** Compares two texts in a time that depends only on `sent`, so that it tells nothing about the secret. */
function isSame(sent: string, secret: string): boolean {
  let difference = sent.length ^ secret.length;
  for (let i = 0; i < sent.length; i++)
    difference |= sent.charCodeAt(i) ^ secret.charCodeAt(i % secret.length);
  return difference === 0;
}

/** Whether a secret is missing here, so that this proxy can't be recognized. */
export function lacksSecret(position: Position): boolean {
  if (position.kind === "one-of") return position.members.some(([member]) => lacksSecret(member));
  const { trust } = position;
  return (
    trust?.kind === "parts" &&
    trust.credentials.some((part) => problems.get(part) === WarningCode.SECRET_MISSING)
  );
}

/** Warns once about each secret of this proxy that is missing or short. */
export function warnAboutSecrets({ name, trust }: ProxyDef, warnings: Warnings): void {
  if (trust?.kind !== "parts") return;
  for (const part of trust.credentials) {
    const problem = problems.get(part);
    if (problem === undefined) continue;
    const message =
      problem === WarningCode.SECRET_MISSING
        ? `the secret for ${part.name} is missing where your app runs, so hopwalk can't find the address of anyone who comes through "${name}". Often an environment variable isn't set`
        : `a secret for ${part.name}, which "${name}" sends, has fewer than ${SHORT_BELOW} characters. That is easy to guess, and whoever guesses it can pass for "${name}"`;
    warnings.warnAt(`${name}.${part.name}`, problem, () => `hopwalk: ${message}`);
  }
}
