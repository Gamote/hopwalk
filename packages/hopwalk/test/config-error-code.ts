import { HopwalkConfigError } from "../src/config-error.js";

/** The code of the settings error `make` throws, or undefined when it throws nothing. Any other error is thrown on. */
export function configErrorCode(make: () => unknown): string | undefined {
  try {
    make();
  } catch (error) {
    if (error instanceof HopwalkConfigError) return error.code;
    throw error;
  }
  return undefined;
}
