// packages/sandbox: isolated runs for verification (DS-12), review wrappers (DS-13) and fwb (DS-02).
import { backendsFor, detectHost } from "./probe.ts";
import { err, type HostKind, type Result, type SandboxBackend } from "./types.ts";

export * from "./types.ts";
export { translatePolicy, specProblems } from "./policy/translate.ts";
export { detectHost, probeAll } from "./probe.ts";

/** First backend whose probe passes; none -> do not run (DS-01 5.6). */
export async function selectBackend(host: HostKind = detectHost()): Promise<Result<SandboxBackend>> {
  const reasons: string[] = [];
  for (const b of backendsFor(host)) {
    const p = await b.probe();
    if (p.ok) return { ok: true, value: b };
    reasons.push(p.message);
  }
  return err("FW-E-SANDBOX", `no usable sandbox backend on ${host}: ${reasons.join("; ") || "none implemented"}`);
}
