// clientDataJSON checks shared by registration and assertion
import { timingSafeEqual } from "node:crypto";
import { fail, ok, type Result } from "./result.ts";

export function checkClientData(raw: Uint8Array, type: string, origin: string, challenge: Uint8Array): Result<true> {
  let c: { type?: unknown; origin?: unknown; challenge?: unknown; crossOrigin?: unknown };
  try { c = JSON.parse(Buffer.from(raw).toString("utf8")); } catch { return fail("APV_TYPE", "clientDataJSON is not JSON"); }
  if (typeof c !== "object" || c === null) return fail("APV_TYPE", "clientDataJSON is not an object");
  if (c.type !== type) return fail("APV_TYPE", `type is ${String(c.type)}, want ${type}`);
  if (c.origin !== origin || (c.crossOrigin !== undefined && c.crossOrigin !== false))
    return fail("APV_ORIGIN", `origin ${String(c.origin)}${c.crossOrigin ? " (cross-origin)" : ""}, want ${origin}`);
  const got = typeof c.challenge === "string" && /^[A-Za-z0-9_-]*$/.test(c.challenge) ? Buffer.from(c.challenge, "base64url") : Buffer.alloc(0);
  if (got.length !== challenge.length || !timingSafeEqual(got, challenge)) return fail("APV_CHALLENGE", "challenge does not match the payload and nonce");
  return ok(true);
}
