import { isNetworkSize, type NetworkSizes } from "./ip-network.js";
import { WarningCode, type Warnings } from "./warnings.js";

/** The largest size there is, and the one that counts when the app gives none or a wrong one. */
const SIZES = {
  ipv4: { most: 32, usual: 32 },
  ipv6: { most: 128, usual: 64 },
} as const;

/** The sizes for `rateLimitKey`, which is called for every request, so a wrong one warns and never throws. */
export function rateLimitSizes(
  given: Partial<NetworkSizes> | undefined,
  warnings: Warnings,
): NetworkSizes {
  return {
    ipv4: sizeOrUsual(given, "ipv4", warnings),
    ipv6: sizeOrUsual(given, "ipv6", warnings),
  };
}

function sizeOrUsual(
  given: Partial<NetworkSizes> | undefined,
  name: keyof NetworkSizes,
  warnings: Warnings,
): number {
  const { most, usual } = SIZES[name];
  let problem: string;
  try {
    const size: unknown = given?.[name];
    if (size === undefined) return usual;
    if (isNetworkSize(size, most)) return size;
    const shown = typeof size === "number" || size === null;
    problem = `got ${shown ? size : `a value of type ${typeof size}`} for ${name}`;
  } catch {
    problem = `couldn't read ${name}`;
  }
  warnings.warnAt(
    name,
    WarningCode.RATE_LIMIT_SIZE_INVALID,
    () =>
      `hopwalk: rateLimitKey ${problem}. A size is a whole number from 1 to ${most}, so it uses ${usual} instead`,
  );
  return usual;
}
