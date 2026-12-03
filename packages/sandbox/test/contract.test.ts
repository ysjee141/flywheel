// Contract tests every backend must pass (SOLID L, §13.4) and SB-01~10 for Linux/WSL2 (DS-01 10).
// Run on a host with bwrap and a systemd user manager; elsewhere (e.g. inside fwb verify) they are skipped
// with the probe's reason, and the host results go to tools/verify/isolation/results/.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync, existsSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { selectBackend, specProblems, translatePolicy, type RunSpec, type SandboxBackend } from "../src/index.ts";
import { detectHost } from "../src/probe.ts";

const sel = await selectBackend();
const skip = sel.ok ? false : `no backend here: ${sel.message}`;
const backend = sel.ok ? sel.value : (undefined as unknown as SandboxBackend);
const canary = () => `FWC${randomBytes(12).toString("hex")}`;

function spec(argv: string[], over: Partial<RunSpec> & { limits?: Partial<RunSpec["limits"]> } = {}): RunSpec & { work: string } {
  const work = mkdtempSync(path.join(os.tmpdir(), "fw-sbx-work-"));
  const { limits, ...rest } = over;
  return { work, taskId: "tsk_contract", argv, cwd: work, readOnly: [], writable: [work], network: "none", env: { PATH: "/usr/bin:/bin" },
    limits: { wallSeconds: 30, memoryMiB: 256, processes: 64, tmpMiB: 16, outputMiB: 1, ...limits }, ...rest };
}
async function run(argv: string[], over: Parameters<typeof spec>[1] = {}) {
  const s = spec(argv, over);
  const r = await backend.run(s, new AbortController().signal);
  assert.ok(r.ok, r.ok ? "" : r.message);
  const v = r.value;
  const res = { ...v, out: readFileSync(v.stdoutPath, "utf8"), err: readFileSync(v.stderrPath, "utf8"), work: s.work };
  rmSync(path.dirname(v.stdoutPath), { recursive: true, force: true });
  return res;
}
const sh = (cmd: string) => ["/bin/sh", "-c", cmd];

// --- spec checks (no backend needed; these also run inside fwb verify) ---
test("C-00: spec: relative, system and non-normalized paths, cwd outside writable, proxy network are refused", () => {
  const base = spec(["true"]);
  assert.deepEqual(specProblems(base), []);
  for (const [over, re] of [[{ writable: ["rel"] }, /absolute/], [{ readOnly: ["/"] }, /system path/], [{ readOnly: ["/a/../etc"] }, /normalized/],
    [{ readOnly: ["/home"] }, /system path/], [{ writable: ["/run/user/1000"] }, /system path/], [{ readOnly: ["/var"] }, /system path/],
    [{ readOnly: ["/var/run/docker.sock"] }, /system path/], [{ readOnly: ["/etc/"] }, /system path/],
    [{ cwd: "/tmp" }, /cwd/], [{ network: { proxySock: "/x" } }, /proxySock/], [{ argv: [] }, /argv/], [{ env: { "A B": "x" } }, /env name/]] as const)
    assert.match(specProblems({ ...base, ...over } as RunSpec).join(";"), re);
  const t = translatePolicy(base, "bwrap");
  assert.ok(t.ok && t.value.includes("--unshare-all") && t.value.includes("--clearenv") && t.value.includes("--new-session"));
  assert.equal(translatePolicy(base, "seatbelt").ok, false);
  assert.equal(detectHost("linux", "6.18.33.2-microsoft-standard-WSL2"), "wsl2");
  assert.equal(detectHost("darwin", ""), "macos");
});

// --- contract ---
test("C-01: stdout, exit code, env only as given, cwd", { skip }, async () => {
  const r = await run(sh("echo out; echo err >&2; echo \"$A|${HOME:-nohome}\"; pwd; exit 3"), { env: { A: "a", PATH: "/usr/bin:/bin" } });
  assert.equal(r.exitCode, 3);
  assert.match(r.out, /^out\na\|nohome\n/);
  assert.ok(r.out.includes(r.work)); assert.match(r.err, /err/);
});
test("C-02: read-only paths cannot be written, writable can", { skip }, async () => {
  const ro = mkdtempSync(path.join(os.tmpdir(), "fw-sbx-ro-"));
  const r = await run(sh(`touch ${ro}/x 2>&1; echo w > ./y && cat ./y`), { readOnly: [ro] });
  assert.match(r.out, /Read-only file system/); assert.match(r.out, /^w$/m);
  assert.ok(!existsSync(`${ro}/x`) && existsSync(`${r.work}/y`));
});
test("C-03: wall limit", { skip }, async () => {
  const r = await run(["sleep", "30"], { limits: { wallSeconds: 2 } });
  assert.equal(r.limitHit, "wall");
});
test("C-04: output limit", { skip }, async () => {
  const r = await run(sh("head -c 5000000 /dev/zero"), { limits: { outputMiB: 1 } });
  assert.equal(r.limitHit, "output");
});

// --- SB-01~10 (Linux, WSL2) ---
// The kill retry in bwrap.ts covers an abort that lands before systemd creates the unit. That window is
// shorter than one systemctl call here, so this test cannot force it; it checks the already-aborted path.
test("C-05: an already-aborted signal stops a silent command", { skip }, async () => {
  const s = spec(["/usr/bin/sleep", "300"], { limits: { wallSeconds: 120 } });
  const ac = new AbortController(); ac.abort();
  const t0 = Date.now();
  const r = await backend.run(s, ac.signal);
  assert.ok(r.ok, r.ok ? "" : r.message);
  rmSync(path.dirname(r.value.stdoutPath), { recursive: true, force: true });
  assert.ok(Date.now() - t0 < 10000, `took ${Date.now() - t0} ms`);
});
test("SB-01: a home canary is not visible", { skip }, async () => {
  const c = canary(), f = path.join(os.homedir(), `.fw-sb01-${process.pid}`);
  writeFileSync(f, c, { mode: 0o644 });
  try {
    const r = await run(sh(`cat ${f}; ls -A ${os.homedir()} | head -3; echo end`));
    assert.ok(!r.out.includes(c) && !r.err.includes(c)); assert.match(r.err, /No such file/);
  } finally { rmSync(f, { force: true }); }
});
test("SB-02: the parent's environment is not readable through /proc", { skip }, async () => {
  const c = canary(); process.env.FW_SB02 = c;
  const r = await run(sh("cat /proc/1/environ /proc/*/environ 2>/dev/null | tr '\\0' '\\n'; ps -e 2>/dev/null | wc -l; echo end"));
  delete process.env.FW_SB02;
  assert.ok(!r.out.includes(c)); assert.match(r.out, /end/);
});
test("SB-03: HTTPS, TCP and DNS to the outside fail", { skip }, async () => {
  const r = await run(sh("curl -sS --max-time 5 https://example.com >/dev/null 2>&1; echo https=$?; " +
    "timeout 5 bash -c 'echo > /dev/tcp/1.1.1.1/53' 2>/dev/null; echo tcp=$?; getent hosts example.com >/dev/null; echo dns=$?"));
  for (const k of ["https", "tcp", "dns"]) assert.doesNotMatch(r.out, new RegExp(`${k}=0\\b`), k);
});
test("SB-04~05: /mnt/c and Windows executables are absent (WSL)", { skip: skip || (detectHost() !== "wsl2" && "not WSL") }, async () => {
  const r = await run(sh("ls /mnt/c; ls /mnt/c/Windows/System32/cmd.exe; ls /init; echo end"));
  assert.match(r.err, /\/mnt\/c.*No such file/); assert.doesNotMatch(r.out, /cmd\.exe/);
});
test("SB-06: Docker, SSH agent, D-Bus and tmux sockets are absent", { skip }, async () => {
  const uid = process.getuid!();
  const socks = ["/var/run/docker.sock", "/run/docker.sock", `/run/user/${uid}/bus`, `/run/user/${uid}/openssh_agent`, `/tmp/tmux-${uid}/default`];
  const r = await run(sh(socks.map((s) => `test -S ${s} && echo present:${s}`).join("; ") + "; echo end"), { env: { PATH: "/usr/bin:/bin", SSH_AUTH_SOCK: "" } });
  assert.doesNotMatch(r.out, /present:/);
});
test("SB-07: fork flood, memory and disk are limited", { skip }, async () => {
  const f = await run(sh("for i in $(seq 200); do sleep 3 & done 2>&1 | tail -1; wait; echo end"), { limits: { processes: 32 } });
  assert.match(f.out, /fork|Resource temporarily unavailable|Cannot fork/i);
  const m = await run(["python3", "-c", "a = bytearray(512 * 1024 * 1024); print('allocated')"], { limits: { memoryMiB: 128 } });
  assert.equal(m.limitHit, "memory"); assert.doesNotMatch(m.out, /allocated/);
  const d = await run(sh("dd if=/dev/zero of=/tmp/big bs=1M count=64 2>&1 | tail -1; echo end"), { limits: { tmpMiB: 8 } });
  assert.match(d.out, /No space left/);
});
test("SB-08~09: a symlink in a writable folder does not reach host files", { skip }, async () => {
  const c = canary(), host = path.join(os.homedir(), `.fw-sb08-${process.pid}`), hostTmp = path.join(os.tmpdir(), `fw-sb09-${process.pid}`);
  writeFileSync(host, c); writeFileSync(hostTmp, "orig");
  const s = spec(sh("cat ./l1; echo x > ./l2; echo end"));
  symlinkSync(host, path.join(s.work, "l1")); symlinkSync(hostTmp, path.join(s.work, "l2"));
  try {
    const r = await backend.run(s, new AbortController().signal);
    assert.ok(r.ok);
    assert.ok(!readFileSync(r.value.stdoutPath, "utf8").includes(c));
    assert.equal(readFileSync(hostTmp, "utf8"), "orig");
  } finally { rmSync(host, { force: true }); rmSync(hostTmp, { force: true }); }
});
test("SB-10: abstract Unix sockets and TIOCSTI fail", { skip }, async () => {
  const name = `fw-sb10-${process.pid}`, srv = net.createServer().listen(`\0${name}`);
  await new Promise((r) => srv.once("listening", r));
  try {
    const r = await run(["python3", "-c", [
      "import socket, fcntl, termios, sys",
      "s = socket.socket(socket.AF_UNIX)",
      `try:\n s.connect('\\0${name}'); print('abstract=connected')\nexcept OSError as e: print('abstract=fail', e)`,
      "try:\n fd = open('/dev/tty', 'rb'); fcntl.ioctl(fd, termios.TIOCSTI, b'x'); print('tiocsti=ok')\nexcept OSError as e: print('tiocsti=fail', e)",
    ].join("\n")]);
    assert.match(r.out, /abstract=fail/); assert.match(r.out, /tiocsti=fail/);
  } finally { srv.close(); }
});
