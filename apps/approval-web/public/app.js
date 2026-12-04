// Approval page script. Text only goes in through textContent (DS-04 5.6 rule 1, 14 rule 2).
"use strict";
const main = document.getElementById("main");
const b64u = {
  enc: (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""),
  dec: (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)),
};
function el(tag, text, cls) { const e = document.createElement(tag); if (text !== undefined) e.textContent = String(text); if (cls) e.className = cls; return e; }
function clear() { main.replaceChildren(); }
function status(text, ok) { const p = el("p", text, ok ? "ok" : "err"); p.setAttribute("role", "status"); main.append(p); return p; }
async function api(path, body) {
  const r = await fetch(path, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${r.status} ${j.error ?? ""} ${j.message ?? j.detail ?? ""}`.trim());
  return j;
}
function rows(pairs) {
  const dl = el("dl");
  for (const [k, v, cls] of pairs) { dl.append(el("dt", k)); dl.append(el("dd", v, cls)); }
  return dl;
}

// OQ-01, OQ-02: what this browser offers
document.getElementById("env").textContent =
  `보안 컨텍스트: ${window.isSecureContext ? "예" : "아니오"} · WebAuthn: ${window.PublicKeyCredential ? "있음" : "없음"} · ` +
  `getPublicKey: ${typeof AuthenticatorAttestationResponse !== "undefined" && "getPublicKey" in AuthenticatorAttestationResponse.prototype ? "있음" : "없음"} · ` +
  `getAuthenticatorData: ${typeof AuthenticatorAttestationResponse !== "undefined" && "getAuthenticatorData" in AuthenticatorAttestationResponse.prototype ? "있음" : "없음"}`;

async function approval(id) {
  let a;
  try { a = await api(`/api/approvals/${id}`); } catch (e) { clear(); status(`열 수 없음: ${e.message}`); return; }
  clear();
  const p = a.payload, v = a.view ?? {};
  main.append(el("h2", "승인 요청"));
  main.append(rows([
    ["무엇을", v.what ?? p.action], ["왜", v.why ?? "-"], ["되돌리는 방법", v.undo ?? "-"], ["위험", v.risk ?? "-"],
    ["종류", p.action], ["대상", p.target], ["작업", p.task_id], ["커밋", p.commit_sha ?? "-"],
    ["만료", new Date(p.expires_at).toLocaleString()], ["승인 ID", p.approval_id], ["내용 해시", a.payload_hash, "hash"],
  ]));
  main.append(el("h3", "params")); main.append(el("pre", JSON.stringify(p.params, null, 2)));
  if (a.decided) { status("이미 서명됨", true); return; }
  if (a.expired) { status("만료됨"); return; }
  if (!window.PublicKeyCredential) { status("이 브라우저는 패스키(WebAuthn)를 지원하지 않습니다. 다른 승인 경로는 없습니다."); return; }
  const btn = el("button", "휴대폰 패스키로 승인"); main.append(btn);
  btn.addEventListener("click", async () => {
    btn.disabled = true;
    try {
      const o = await api(`/api/approvals/${id}/options`, {});
      const cred = await navigator.credentials.get({ publicKey: { challenge: b64u.dec(o.challenge), rpId: o.rpId,
        allowCredentials: o.allowCredentials.map((c) => ({ ...c, id: b64u.dec(c.id) })), userVerification: o.userVerification, timeout: o.timeout } });
      const r = cred.response;
      await api(`/api/approvals/${id}/assertion`, { credentialId: cred.id, clientDataJSON: b64u.enc(r.clientDataJSON),
        authenticatorData: b64u.enc(r.authenticatorData), signature: b64u.enc(r.signature) });
      status("서명이 저장되었습니다(미리 검증 통과).", true);
    } catch (e) { status(`실패: ${e.message}`); btn.disabled = false; }
  });
}

async function register(token) {
  let t;
  try { t = await api(`/api/register/${token}`); } catch (e) { clear(); status(`등록할 수 없음: ${e.message}`); return; }
  clear();
  main.append(el("h2", "패스키 등록"));
  main.append(rows([["기기 이름", t.label]]));
  main.append(el("p", "휴대폰으로 만드세요. 브라우저가 QR 코드를 보여 주면 휴대폰 카메라로 찍습니다. 이 PC(Windows Hello)에 저장하지 마세요."));
  const btn = el("button", "패스키 만들기"); main.append(btn);
  btn.addEventListener("click", async () => {
    btn.disabled = true;
    try {
      const o = await api(`/api/register/${token}/options`, {});
      const cred = await navigator.credentials.create({ publicKey: { ...o, challenge: b64u.dec(o.challenge), user: { ...o.user, id: b64u.dec(o.user.id) } } });
      const r = cred.response;
      if (typeof r.getPublicKey !== "function" || typeof r.getAuthenticatorData !== "function")
        throw new Error("이 브라우저는 getPublicKey()/getAuthenticatorData()를 지원하지 않습니다(OQ-01)");
      const pk = r.getPublicKey();
      if (!pk) throw new Error("getPublicKey()가 공개 키를 주지 않았습니다(ES256이 아님)");
      const res = await api(`/api/register/${token}/complete`, { credentialId: cred.id, clientDataJSON: b64u.enc(r.clientDataJSON),
        authenticatorData: b64u.enc(r.getAuthenticatorData()), publicKey: b64u.enc(pk), publicKeyAlgorithm: r.getPublicKeyAlgorithm() });
      clear();
      main.append(el("h2", "등록 후보가 만들어졌습니다"));
      main.append(el("p", "아직 효력이 없습니다. 터미널에서 accept를 실행하고 아래 지문이 같은지 확인하세요."));
      main.append(el("p", res.fingerprint, "big"));
      main.append(el("pre", `accept ${res.candidate}`));
    } catch (e) { status(`실패: ${e.message}`); btn.disabled = false; }
  });
}

const m = location.pathname.match(/^\/(a|register)\/([A-Za-z0-9_-]+)$/);
if (!m) { clear(); status("잘못된 주소"); } else if (m[1] === "a") approval(m[2]); else register(m[2]);
