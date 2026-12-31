// The fw CLI (plan 8.6, DS-10 7). It never opens state.db: every command is a request on $FW_DATA/run/control.sock.
// Exit codes as plan 10.12 rule 1: 0 success, 2 input, 3 refused, 4 conflict, 5 not found, 6 fw-core unreachable, 70 internal.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { parseStrictYaml } from "../../../packages/schemas/src/yaml.ts";
import { Framer, frame, type Response } from "../../../packages/core/src/adapters/socket/protocol.ts";

const EXIT: Record<string, number> = {
  "FW-E-INPUT": 2, "FW-E-UNSUPPORTED": 2, "FW-E-RISK-LOWER": 3, "FW-E-TAINT": 3, "FW-E-AUTH": 3, "FW-E-READONLY": 3,
  "FW-E-CONFLICT": 4, "FW-E-TRANSITION": 4, "FW-E-NOTFOUND": 5, "FW-E-RATE": 6,
};
const USAGE = "usage: fw task create --file <task.yaml> | fw task ready <id> | fw status | fw events <id>   [--json]";

class Exit extends Error { code: number; constructor(code: number, message: string) { super(message); this.code = code; } }

function call(sock: string, method: string, params: Record<string, unknown>, write: boolean): Promise<Response> {
  return new Promise((res, rej) => {
    const c = net.connect(sock), framer = new Framer();
    c.once("error", (e: NodeJS.ErrnoException) => rej(new Exit(6, `fw-core is not reachable at ${sock} (${e.code})`)));
    c.once("close", () => rej(new Exit(6, "fw-core closed the connection")));
    c.on("data", (b: Buffer) => {
      const m = framer.push(b)?.[0];
      if (m) { res(JSON.parse(m.toString("utf8")) as Response); c.destroy(); }
    });
    c.write(frame({ id: "1", method, params, ...(write && { idempotency_key: randomUUID() }) }));
  });
}

function request(args: string[]): [method: string, params: Record<string, unknown>, write: boolean] {
  const [a, b, c, d] = args;
  if (a === "task" && b === "create" && c === "--file" && d && args.length === 4) {
    let text;
    try { text = readFileSync(d, "utf8"); } catch (e) { throw new Exit(2, `FW-E-INPUT: cannot read ${d} (${(e as NodeJS.ErrnoException).code})`); }
    const spec = parseStrictYaml(text);
    if (!spec.ok) throw new Exit(2, `FW-E-INPUT: ${d}: ${spec.issues.map((i) => i.message).join("; ")}`);
    return ["task.create", { spec: spec.value }, true];
  }
  if (a === "task" && b === "ready" && c && args.length === 3) return ["task.ready", { id: c }, true];
  if (a === "status" && args.length === 1) return ["task.list", {}, false];
  if (a === "events" && b && args.length === 2) return ["task.events", { id: b }, false];
  throw new Exit(2, USAGE);
}

function show(value: unknown): string {
  const rows = Array.isArray(value) ? value : [value];
  return rows.map((r: Record<string, unknown>) => "seq" in r ? `${r.seq} ${new Date(Number(r.at)).toISOString()} ${r.type} ${JSON.stringify(r.payload)}`
    : `${r.id} ${r.state}${r.resume_state ? `(${r.resume_state})` : ""} v${r.version}`).join("\n");
}

async function main(argv: string[]) {
  const json = argv.includes("--json"), args = argv.filter((x) => x !== "--json");
  const data = process.env.FW_DATA;
  if (!data || !path.isAbsolute(data)) throw new Exit(2, "FW-E-INPUT: set FW_DATA to an absolute path");
  const r = await call(path.join(data, "run", "control.sock"), ...request(args));
  if (!r.ok) throw new Exit(EXIT[r.code] ?? 70, json ? JSON.stringify(r) : `${r.code}: ${r.message}. ${r.next}`);
  process.stdout.write(`${json ? JSON.stringify(r.value) : show(r.value)}\n`);
}

main(process.argv.slice(2)).catch((e: unknown) => {
  process.stderr.write(`${e instanceof Exit ? e.message : `fw: ${(e as Error | null)?.message}`}\n`);
  process.exitCode = e instanceof Exit ? e.code : 70;
});
