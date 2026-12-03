// Host detection and backend probing (DS-01 5.6). Order: bwrap, seatbelt, docker; the first that passes wins.
import { readFileSync } from "node:fs";
import { BwrapBackend } from "./backends/bwrap.ts";
import { err, type HostKind, type ProbeResult, type Result, type SandboxBackend } from "./types.ts";

export function detectHost(platform = process.platform, osrelease = readOsRelease()): HostKind {
  if (platform === "darwin") return "macos";
  return /microsoft/i.test(osrelease) ? "wsl2" : "linux";
}

function readOsRelease(): string {
  try { return readFileSync("/proc/sys/kernel/osrelease", "utf8"); } catch { return ""; }
}

export function backendsFor(host: HostKind): SandboxBackend[] {
  // seatbelt (macOS) and docker (all hosts) come with W0-9
  return host === "macos" ? [] : [new BwrapBackend(host)];
}

export async function probeAll(host = detectHost()): Promise<Result<ProbeResult>[]> {
  const list = backendsFor(host);
  if (!list.length) return [err("FW-E-SANDBOX", `no backend for ${host} yet (W0-9)`)];
  return Promise.all(list.map((b) => b.probe()));
}
