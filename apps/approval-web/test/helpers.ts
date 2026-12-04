import { request } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";
import { startServer } from "../src/server.ts";

export interface Res { status: number; headers: Record<string, string | string[] | undefined>; body: string; json: any }
export function req(port: number, method: string, path: string, o: { headers?: Record<string, string>; body?: string | Buffer } = {}): Promise<Res> {
  const headers: Record<string, string | number> = { Host: `localhost:${port}`, ...o.headers };
  if (method === "POST" && !o.headers?.Origin && o.headers?.Origin !== "") headers.Origin = `http://localhost:${port}`;
  if (method === "POST" && !o.headers?.["Content-Type"]) headers["Content-Type"] = "application/json";
  for (const [k, v] of Object.entries(headers)) if (v === "") delete headers[k];   // "" means: leave this header out
  return new Promise((resolve, reject) => {
    const r = request({ host: "127.0.0.1", port, method, path, headers }, (res) => {
      const c: Buffer[] = [];
      res.on("data", (d) => c.push(d));
      res.on("end", () => { const body = Buffer.concat(c).toString("utf8"); let json; try { json = JSON.parse(body); } catch { json = undefined; }
        resolve({ status: res.statusCode!, headers: res.headers, body, json }); });
    });
    r.on("error", reject);
    if (o.body !== undefined) r.write(o.body);
    r.end();
  });
}
export const post = (port: number, path: string, body: unknown, headers?: Record<string, string>) => req(port, "POST", path, { headers, body: JSON.stringify(body) });

/** a server on a free port over a fresh folder; the clock can be moved */
export async function serve() {
  const dir = mkdtempSync(join(tmpdir(), "approval-web-"));
  const clock = { now: 1_800_000_000_000 };
  const { server, port } = await startServer({ port: 0, dir, clock: () => clock.now });
  after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });
  return { dir, port, clock };
}
