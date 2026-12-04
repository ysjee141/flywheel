// node apps/approval-web/src/cli.ts <serve|register|sample|accept|check> --dir D [--port 7710] ...
import { createInterface } from "node:readline/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { acceptCandidate, newRegistration, newSample, origin, recheck } from "./admin.ts";
import { paths, readJson } from "./files.ts";
import { startServer } from "./server.ts";

const { values: v, positionals: [cmd, arg] } = parseArgs({ allowPositionals: true,
  options: { dir: { type: "string" }, port: { type: "string", default: "7710" }, label: { type: "string" } } });
// an empty --dir (an unset shell variable) would write into the current folder
const dir = v.dir ? resolve(v.dir) : fail("--dir is required"), port = Number(v.port);
function fail(m: string): never { console.error(m); process.exit(2); }

try {
switch (cmd) {
  case "serve": {
    await startServer({ port, dir });
    console.log(`approval page: ${origin(port)} (127.0.0.1 only, dir ${dir}). Ctrl+C to stop.`);
    break;
  }
  case "register": {
    const t = newRegistration(dir, v.label ?? fail("--label is required"));
    console.log(`${origin(port)}/register/${t}\n(one-time, valid 10 minutes, dir ${dir})`);
    break;
  }
  case "sample": console.log(`${origin(port)}/a/${newSample(dir)}\n(dir ${dir})`); break;
  case "accept": {
    const c = readJson(paths(dir).candidate(arg ?? fail("candidate ID is required"))) as { label: string; fingerprint: string } | null;
    if (!c) fail(`no candidate ${arg}`);
    console.log(`label: ${c.label}\nfingerprint: ${c.fingerprint}\nCompare the fingerprint with the browser page.`);
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const ok = (await rl.question("Accept this key? Type yes: ")) === "yes"; rl.close();
    if (!ok) fail("not accepted");
    acceptCandidate(dir, arg!);
    console.log("accepted");
    break;
  }
  case "check": {
    const r = recheck(dir, arg ?? fail("approval ID is required"), port);
    console.log(`stored assertion: ${r.original.ok ? "ok" : r.original.code}\none byte changed in the signature: ${r.tampered.ok ? "ok (WRONG)" : r.tampered.code}`);
    process.exit(r.original.ok && !r.tampered.ok && r.tampered.code === "APV_SIGNATURE" ? 0 : 1);
  }
  default: fail("usage: cli.ts <serve|register|sample|accept|check> --dir D [--port 7710] [--label L] [ID]");
}
} catch (e) { fail((e as Error).message); }
