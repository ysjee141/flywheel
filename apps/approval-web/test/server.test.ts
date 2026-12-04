import assert from "node:assert/strict";
import { test } from "node:test";
import { SECURITY_HEADERS } from "../src/server.ts";
import { post, req, serve } from "./helpers.ts";

test("extra-3: wrong Host is 421, POST without or with another Origin is 403", async () => {
  const { port } = await serve();
  for (const host of ["evil.example:" + port, "127.0.0.1:" + port, "localhost", "localhost:1"])
    assert.equal((await req(port, "GET", "/app.js", { headers: { Host: host } })).status, 421, host);
  assert.equal((await post(port, "/api/approvals/apr_1/options", {}, { Origin: "" })).status, 403, "no Origin");
  for (const o of ["http://127.0.0.1:7700", "http://localhost:5173", "null"])
    assert.equal((await post(port, "/api/approvals/apr_1/options", {}, { Origin: o })).status, 403, o);
});

test("non-JSON POST is 415, a body over 64 KiB is 413, a non-object body is 400", async () => {
  const { port } = await serve();
  assert.equal((await req(port, "POST", "/api/approvals/apr_1/options", { headers: { "Content-Type": "text/plain" }, body: "{}" })).status, 415);
  assert.equal((await req(port, "POST", "/api/approvals/apr_1/options", { headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "a=1" })).status, 415);
  assert.equal((await req(port, "POST", "/api/approvals/apr_1/options", { body: `{"a":"${"x".repeat(65 * 1024)}"}` })).status, 413);
  assert.equal((await req(port, "POST", "/api/approvals/apr_1/options", { body: "[1]" })).status, 400);
  assert.equal((await req(port, "POST", "/api/approvals/apr_1/options", { body: '{"a":1,"a":2}' })).status, 400);
});

test("every response has the security headers and no cookie", async () => {
  const { port } = await serve();
  const all = [await req(port, "GET", "/a/apr_1"), await req(port, "GET", "/app.js"), await req(port, "GET", "/api/approvals/apr_1"),
    await req(port, "GET", "/nope"), await req(port, "GET", "/", { headers: { Host: "x" } }), await post(port, "/x", {}, { Origin: "" }),
    await req(port, "PUT", "/a/apr_1")];
  assert.deepEqual(all.map((r) => r.status), [200, 200, 404, 404, 421, 403, 405]);
  for (const r of all) {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) assert.equal(r.headers[k.toLowerCase()], v, `${r.status} ${k}`);
    assert.equal(r.headers["set-cookie"], undefined);
  }
  assert.match(SECURITY_HEADERS["Content-Security-Policy"], /frame-ancestors 'none'/);   // extra-5 is the browser's part
});

test("paths outside the ID patterns are 404, encoded separators are not decoded", async () => {
  const { port } = await serve();
  for (const p of ["/a/..%2f..%2fetc", "/a/apr_1%2f..", "/api/approvals/..%2fx", "/a/apr_", "/register/short", "/public/app.js", "/../app.js"])
    assert.equal((await req(port, "GET", p)).status, 404, p);
});
