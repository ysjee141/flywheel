// First verify command, run inside bwrap (BH-12). Fails if the sandbox leaks.
// argv: <leader home>
import { existsSync } from "node:fs";

const problems = [];
const home = process.argv[2];
if (home && existsSync(home)) problems.push(`leader home is visible: ${home}`);
const extra = Object.keys(process.env).filter((k) => !["PATH", "LANG", "TZ", "PWD"].includes(k));
if (extra.length) problems.push(`unexpected env vars: ${extra.join(", ")}`);
try {
  await fetch("https://example.com", { signal: AbortSignal.timeout(3000) });
  problems.push("network is reachable");
} catch { /* expected */ }
if (problems.length) { console.error(problems.join("\n")); process.exit(1); }
console.log("selfcheck ok");
