// Contract tests every backend must pass (SOLID L, §13.4) and SB-01~10 for Linux/WSL2 (DS-01 10).
// Run on a host with bwrap and a systemd user manager; elsewhere (e.g. inside fwb verify) they are skipped
// with the probe's reason, and the host results go to tools/verify/isolation/results/.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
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

function spec(argv: string[], over: Partial<Omit<RunSpec, "limits">> & { limits?: Partial<RunSpec["limits"]> } = {}): RunSpec & { work: string } {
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
test("C-00: spec: paths must sit below an allowed root, really; cwd inside writable; no proxy network", () => {
  const base = spec(["true"]);
  assert.deepEqual(specProblems(base), []);
  for (const [over, re] of [[{ writable: ["rel"] }, /absolute/], [{ readOnly: ["/"] }, /allowed read root/], [{ readOnly: ["/a/../etc"] }, /normalized/],
    [{ readOnly: ["/home"] }, /allowed read root/], [{ writable: ["/run/user/1000"] }, /allowed write root/], [{ readOnly: ["/var"] }, /allowed read root/],
    [{ readOnly: ["/var/run/docker.sock"] }, /allowed read root/], [{ readOnly: ["/etc/"] }, /normalized/],
    // W0-2's deny list let these through
    [{ readOnly: ["/opt/x"] }, /allowed read root/], [{ readOnly: ["/srv/x"] }, /allowed read root/], [{ writable: ["/var/x"] }, /allowed write root/],
    [{ writable: [os.tmpdir()] }, /allowed write root/], [{ writable: ["/usr/local/lib/fw/x"] }, /allowed write root/],
    [{ cwd: "/tmp" }, /cwd|allowed/], [{ network: { proxySock: "/x" } }, /proxySock/], [{ argv: [] }, /argv/], [{ env: { "A B": "x" } }, /env name/]] as const)
    assert.match(specProblems({ ...base, ...over } as RunSpec).join(";"), re, JSON.stringify(over));
  assert.deepEqual(specProblems({ ...base, readOnly: ["/usr/local/lib/fw/x", "/var/lib/fw/mirrors/r"] }), []);
  // a link inside the work folder that points at /etc is judged by where it points
  symlinkSync("/etc", path.join(base.work, "etc-link"));
  assert.match(specProblems({ ...base, readOnly: [path.join(base.work, "etc-link")] }).join(";"), /resolves outside/);
  assert.match(specProblems({ ...base, writable: [path.join(base.work, "etc-link")], cwd: path.join(base.work, "etc-link") }).join(";"), /resolves outside/);
  // a path that does not exist yet below such a link is judged by its existing ancestor
  assert.match(specProblems({ ...base, writable: [base.work, path.join(base.work, "etc-link", "new", "deeper")] }).join(";"), /resolves outside/);
  // TMPDIR decides os.tmpdir(): "/" or the home folder must not become a root
  for (const t of ["/", os.homedir()]) {
    const saved = process.env.TMPDIR; process.env.TMPDIR = t;
    try { assert.match(specProblems({ ...base, readOnly: [path.join(t, "fw-x")] }).join(";"), /allowed read root/, t); }
    finally { if (saved === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = saved; }
  }
  const t = translatePolicy(base, "bwrap");
  assert.ok(t.ok && t.value.includes("--unshare-all") && t.value.includes("--clearenv") && t.value.includes("--new-session"));
  assert.equal(translatePolicy(base, "docker").ok, false);
  assert.equal(detectHost("linux", "6.18.33.2-microsoft-standard-WSL2"), "wsl2");
  assert.equal(detectHost("darwin", ""), "macos");
  rmSync(base.work, { recursive: true, force: true });
});

test("C-00s: Seatbelt profile: deny by default, no network, each path in its own rule, no injection", () => {
  const ro = mkdtempSync(path.join(os.tmpdir(), "fw-sbx-ro-"));
  const base = spec(["true"], { readOnly: [ro] });
  const t = translatePolicy(base, "seatbelt");
  assert.ok(t.ok, t.ok ? "" : t.message);
  assert.equal(t.value[0], "-p");
  const prof = t.value[1];
  assert.match(prof, /^\(version 1\)\n\(deny default\)\n/);
  assert.doesNotMatch(prof, /network/);
  assert.ok(prof.includes(`(allow file-read* (subpath "${realpathSync(ro)}"))`), prof);
  assert.ok(prof.includes(`(allow file-read* file-write* (subpath "${realpathSync(base.work)}"))`), prof);
  assert.doesNotMatch(prof, /\(allow default\)|file-write\*[^\n]*"\/(usr|System|Library|private\/etc|dev)"/);
  assert.ok(prof.includes('(allow file-write* (literal "/dev/null"))'));
  for (const name of ['a"b', "a\\b", "a\nb"]) {
    const bad = path.join(base.work, name);
    const r = translatePolicy({ ...base, readOnly: [bad] }, "seatbelt");
    assert.equal(r.ok, false, name); assert.match(r.ok ? "" : r.message, /quote, backslash or control/);
  }
  assert.equal(translatePolicy({ ...base, readOnly: ["/opt/x"] }, "seatbelt").ok, false);   // the same allow list applies
  // a plainly named link that resolves to a name with a quote must not smuggle it into the profile
  const target = path.join(base.work, 'x")) (allow file-write* (subpath "/');
  mkdirSync(target, { recursive: true }); symlinkSync(target, path.join(base.work, "plain"));
  const viaLink = translatePolicy({ ...base, readOnly: [path.join(base.work, "plain")] }, "seatbelt");
  assert.equal(viaLink.ok, false); assert.match(viaLink.ok ? "" : viaLink.message, /quote, backslash or control/);
  rmSync(ro, { recursive: true, force: true }); rmSync(base.work, { recursive: true, force: true });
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
  assert.notEqual(r.value.exitCode, 0);
});
test("C-05b: an abort while the command runs stops it; a command that fails at once does not pass for this", { skip }, async () => {
  const s = spec(sh("echo started; exec /usr/bin/sleep 300"), { limits: { wallSeconds: 120 } });
  const ac = new AbortController();
  const t0 = Date.now();
  setTimeout(() => ac.abort(), 1500);
  const r = await backend.run(s, ac.signal);
  assert.ok(r.ok, r.ok ? "" : r.message);
  const took = Date.now() - t0, out = readFileSync(r.value.stdoutPath, "utf8");
  rmSync(path.dirname(r.value.stdoutPath), { recursive: true, force: true });
  assert.match(out, /^started$/m);                  // it really ran
  assert.ok(took >= 1500 && took < 10000, `took ${took} ms`);
  assert.notEqual(r.value.exitCode, 0);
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
  // judge the whole output: the last line of a pipe is whatever happened to finish last (W0-4 false failure)
  const f = await run(sh("for i in $(seq 200); do sleep 3 & done 2>&1; wait; echo end"), { limits: { processes: 32 } });
  assert.match(f.out + f.err, /fork|Resource temporarily unavailable|Cannot fork/i);
  const m = await run(["python3", "-c", "a = bytearray(512 * 1024 * 1024); print('allocated')"], { limits: { memoryMiB: 128 } });
  assert.equal(m.limitHit, "memory"); assert.doesNotMatch(m.out, /allocated/);
  const d = await run(sh("dd if=/dev/zero of=/tmp/big bs=1M count=64 2>&1; echo size=$(stat -c %s /tmp/big); echo end"), { limits: { tmpMiB: 8 } });
  assert.match(d.out + d.err, /No space left/);
  const size = Number(/size=(\d+)/.exec(d.out)?.[1]);
  assert.ok(size > 0 && size <= 8 * 1048576, `wrote ${size} bytes`);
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
      // TIOCSTI needs a terminal to push into. Whatever the kernel's legacy_tiocsti says, the box must have none:
      // no controlling terminal (ENXIO) and no terminal on fds 0-2
      "import errno, os",
      "try:\n open('/dev/tty', 'rb'); print('tty=open')\nexcept OSError as e: print('tty=' + errno.errorcode.get(e.errno, str(e.errno)))",
      "print('fdtty=' + ','.join(str(n) for n in range(3) if os.isatty(n)))",
    ].join("\n")]);
    assert.match(r.out, /abstract=fail/);
    assert.match(r.out, /^tty=ENXIO$/m, r.out + r.err); assert.match(r.out, /^fdtty=$/m);
    // control: the same probe under a real pseudo-terminal does see one, so ENXIO above is the box's doing
    const probe = "import errno, os\ntry:\n open('/dev/tty', 'rb'); print('tty=open')\nexcept OSError as e: print('tty=' + errno.errorcode.get(e.errno, str(e.errno)))\nprint('fdtty=' + ','.join(str(n) for n in range(3) if os.isatty(n)))";
    const ctl = spawnSync("script", ["-qec", `python3 -c "${probe.replace(/"/g, '\\"')}"`, "/dev/null"], { encoding: "utf8", input: "" });
    assert.match(ctl.stdout, /tty=open/, ctl.stdout + ctl.stderr); assert.match(ctl.stdout, /fdtty=0,1,2/);
  } finally { srv.close(); }
});
