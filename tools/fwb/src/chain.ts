// Hash chain of a task record (DS-02 5.2).
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { FwbError, sha256 } from "./repo.ts";

export type Stage = "analysis" | "design" | "build" | "verify" | "review" | "merge" | "retro" | "cancelled" | "done"
  | "hypothesis" | "test" | "verdict"; // experiments only (DS-02 5.9)

export interface ChainEntry {
  seq: number; at: number; actor: "agent" | "leader"; stage: Stage; action: string;
  files: Record<string, string>; content_hash: string | null; commit: string; risk: string;
  reason?: string; from?: Stage; prev: string | null; hash: string;
}
export type ChainInput = Omit<ChainEntry, "seq" | "at" | "prev" | "hash">;

// shortcut: covers JSON objects/arrays/strings/integers/booleans/null only (no floats).
// Replace with DS-04 canonicalize (RFC 8785) once packages/approval-verify exists (W0-5).
export function canonicalize(v: unknown): string {
  if (v === null || typeof v !== "object") {
    if (typeof v === "number" && !Number.isInteger(v)) throw new Error("canonicalize: non-integer number");
    return JSON.stringify(v);
  }
  if (Array.isArray(v)) return `[${v.map(canonicalize).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalize(o[k])}`).join(",")}}`;
}

const entryHash = (e: Omit<ChainEntry, "hash">) => sha256(canonicalize(e));

export function readChain(dir: string): ChainEntry[] {
  const f = path.join(dir, "chain.jsonl");
  if (!existsSync(f)) return [];
  return readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

/** Recomputes every link. Returns problems; empty means intact. */
export function verifyChain(dir: string): string[] {
  let entries: ChainEntry[];
  try { entries = readChain(dir); } catch (e) { return [`chain.jsonl is not valid JSON lines: ${(e as Error).message}`]; }
  return verifyEntries(entries);
}

export function verifyEntries(entries: ChainEntry[]): string[] {
  const problems: string[] = [];
  if (!entries.length) problems.push("chain.jsonl is empty or missing");
  entries.forEach((e, i) => {
    const { hash, ...rest } = e;
    if (e.seq !== i + 1) problems.push(`line ${i + 1}: seq ${e.seq}, expected ${i + 1}`);
    if (e.prev !== (i ? entries[i - 1].hash : null)) problems.push(`line ${i + 1}: prev does not match line ${i}`);
    if (entryHash(rest) !== hash) problems.push(`line ${i + 1}: hash does not match content`);
  });
  return problems;
}

export function appendChain(dir: string, input: ChainInput): ChainEntry {
  const problems = verifyChain(dir);
  const entries = readChain(dir);
  if (entries.length && problems.length) throw new FwbError("FWB-CHAIN", `${problems[0]}. Run fwb doctor`);
  const last = entries.at(-1);
  const body = { ...input, seq: entries.length + 1, at: Date.now(), prev: last?.hash ?? null };
  const entry = { ...body, hash: entryHash(body) } as ChainEntry;
  appendFileSync(path.join(dir, "chain.jsonl"), JSON.stringify(entry) + "\n");
  return entry;
}
