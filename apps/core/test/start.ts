// Starts fw-core as a child process; shared with the CLI tests.
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";

export const MAIN = path.join(import.meta.dirname, "../src/main.ts");

export function tmpData(t: TestContext): string {
  const d = mkdtempSync(path.join(os.tmpdir(), "fw-data-"));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  return path.join(d, "data");
}

export interface Run { child: ChildProcess; exit: Promise<number | null>; stdout: string; stderr: string }

/** Spawns fw-core and resolves once it reports ready or exits, whichever is first. */
export async function startCore(t: TestContext, env: Record<string, string | undefined>): Promise<Run> {
  const child = spawn(process.execPath, [MAIN], { env: { PATH: process.env.PATH, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  const run: Run = { child, stdout: "", stderr: "", exit: new Promise((res) => child.once("exit", (code) => res(code))) };
  t.after(() => { child.kill("SIGKILL"); });
  child.stderr!.on("data", (b: Buffer) => { run.stderr += b; });
  await new Promise<void>((res) => {
    child.stdout!.on("data", (b: Buffer) => { run.stdout += b; if (run.stdout.includes("\n")) res(); });
    void run.exit.then(() => res());
  });
  return run;
}
