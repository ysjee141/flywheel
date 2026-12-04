// Plan §5.7 rule 7. Approval failures are never retryable: the same input fails the same way.
export type ApvErrorCode =
  | "APV_CANON" | "APV_SCHEMA" | "APV_CREDENTIAL" | "APV_EXPIRED" | "APV_PAYLOAD" | "APV_TYPE"
  | "APV_ORIGIN" | "APV_CHALLENGE" | "APV_AUTHDATA" | "APV_RPID" | "APV_FLAGS"
  | "APV_SIGNATURE" | "APV_COUNTER";
export type Result<T> = { ok: true; value: T } | { ok: false; code: ApvErrorCode; retryable: false; message: string };
export const ok = <T>(value: T): Result<T> => ({ ok: true, value });
export const fail = <T = never>(code: ApvErrorCode, message: string): Result<T> => ({ ok: false, code, retryable: false, message });
