export { ConfigErrorCode, HopwalkConfigError } from "./config-error.js";
export type {
  BaseInput,
  Connection,
  HeaderSource,
  HopwalkInput,
  NeedsRequest,
  PlatformConnection,
  ProxyProtocolConnection,
  TcpConnection,
  TrustConnection,
  UnixSocketConnection,
  UnreadableConnection,
} from "./input.js";
export { ConnectionKind, unreadableInput } from "./input.js";
export { parseIp } from "./ip-parse.js";
export type { IpRanges } from "./ip-ranges.js";
export { ipRanges } from "./ip-ranges.js";
export type { SpecialRanges } from "./ip-special.js";
export { specialRanges } from "./ip-special.js";
export type { NonEmptyReason, UnionToIntersection } from "./literal-checks.js";
