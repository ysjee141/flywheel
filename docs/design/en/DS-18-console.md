# DS-18 Console

| Item | Value |
|---|---|
| Status | Draft |
| Input | Plan §8.10, §11.5.1, §12.6 rules 7 and 8, §17.1–§17.3, §17.6, §17.7, Appendix E.5 (C) |
| Related decisions | D-10 |
| Work | W1-12 (minimal Console), W1-16 (Knowledge screen, moved to Phase 2: plan Appendix F.1 rule 13), PR 21, 22, 23, 27 |
| Tests | C-01–07, C-11, C-12, X-02 (screen side) |
| Prerequisites | DS-10 (control.sock, events). Screen data comes from DS-11, 12, 15 |
| Followed by | Phase 2 Today, Services, Time screens and dashboards |

`§` refers to sections of the plan ([plan-draft.en.md](../../../plan-draft.en.md)). Sections inside this document are written as "section N".

## 1. Conclusion

The Console is a Next.js app running as the Leader user at `http://127.0.0.1:7700`. The browser talks only to the Console server, and the Console server talks to `fw-core` only through `control.sock`. It never opens DB files (§17.1 rule 1).

Phase 1 has four screens: Tasks, Progress, Results, and Approvals (links only). W1-16 builds the Knowledge screen (search and record view) in Phase 2 (plan Appendix F.1 rule 13). The Console cannot approve. Approvals go to the approval page (DS-04).

## 2. Context

- The Leader does not need to watch runs. The Console shows pending decisions and results; progress opens only when needed (§17.1 rule 4).
- If the Console is off, tasks and services keep running. Every query and action is also available as an `fw` command (§17.1 rule 3).
- A hijacked Console screen could lead to command execution on the PC. So there is no terminal in the browser (§17.3 rule 5).
- Opening the Console by IP address (`127.0.0.1`) is intentional. IP origins cannot request `localhost` passkey signatures (DS-04 section 4.2).

## 3. Scope

| In scope (Phase 1) | Out of scope |
|---|---|
| Login (single-use URL), sessions, CSRF, headers | Today, Services, Company, Time screens, dashboards, decision support (Phases 2–3) |
| Tasks: list, create, edit, `ready`, priority | Knowledge browsing (`index.md`, `log.md`), pending list, code map view (Phase 2) |
| Progress: stage, activity, time, turns, usage, stop, feedback for the next attempt | Phone viewing (optional after Phase 2) |
| Results: 3-column summary, changes, evidence, request changes, open approval page | |
| Approvals: pending plan, design, and deploy approvals with expiry; open approval page | |
| Knowledge: search, record view, add Leader note, request review, propose retirement (W1-16 in Phase 2) | |
| Standard event SSE | |

## 4. Structure

```mermaid
flowchart LR
  BR[Browser] -->|HTTP 127.0.0.1:7700<br/>cookie + CSRF| NX[Console server<br/>Next.js, Leader]
  NX -->|control.sock| CORE[fw-core]
  CORE -->|events| NX
  NX -->|SSE| BR
  BR -.links only.-> APR[Approval page<br/>localhost:7710]
```

## 5. Decisions and Alternatives

### 5.1 Login and Sessions (§17.6)

1. The Leader runs `fw console open` in a terminal. `fw-core` creates a single-use token (256 bits) valid for 60 seconds and opens `http://127.0.0.1:7700/login?t=<token>` in the browser.
2. The Console server confirms the token with `fw-core`. Once confirmed, the token is void at once.
3. Session cookie: `fw_console=<random 256 bits>; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800`. `fw-core` holds the session data. The Console server keeps no store.
4. No `Secure` attribute, because it is `http://127.0.0.1`. Instead it binds only to `127.0.0.1` and checks `Host`.
5. After logout or 8 hours, `fw console open` is needed again.

### 5.2 Request Protection

| Rule | Content |
|---|---|
| `Host` check | Exactly `127.0.0.1:7700`. Otherwise 421 (DNS rebinding protection) |
| `Origin` check | State-changing requests need `Origin` = `http://127.0.0.1:7700` |
| CSRF | A CSRF token per session. State-changing requests carry it in the `X-FW-CSRF` header |
| Idempotency key | The browser creates a key per state-changing request. The same request twice applies once (C-06) |
| Records | Start, stop, and decisions are events with an actor and idempotency key (§17.6 rule 5) |

Response headers:

```text
Content-Security-Policy: default-src 'self'; script-src 'self' 'nonce-<per request>'; style-src 'self' 'nonce-<per request>'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
Cross-Origin-Opener-Policy: same-origin
Cache-Control: no-store
```

- Next.js inline scripts are allowed only with a per-request nonce made by middleware.
- No external fonts, scripts, or images. CSP blocks outbound connections (§17.6 rule 3).

### 5.3 Screens and `control.sock` Methods

| Screen | Shows | Actions → method |
|---|---|---|
| Tasks | State, goal, acceptance criteria, risk grade, plan | Create `task.create`, edit `task.update` (`draft` only), `ready` `task.ready`, priority `task.priority` |
| Progress | Stage, activity (tool names and results), time, turns, usage | Stop `task.stop`, feedback for the next attempt `feedback.add` (DS-22) |
| Results | 3-column summary (section 5.5), changed files, test and review evidence | Request changes `task.request_changes`, open approval page (link) |
| Approvals | Pending approvals: kind, target, time left to expiry | Open approval page (link) only |
| Decisions | Open decision requests: condition number, question, options with the cost of each, evidence, the stopped task, time elapsed (section 5.8) | Choose an answer `decision.answer` → signing via the approval page link |
| Plans | Plan list and state, current step per feature, step records, cap usage, stop cause (section 5.8) | Request resume `plan.request_resume`, cancel `plan.cancel`, new request `request.create` |
| Knowledge | Section 5.6 | Add note `memory.save_leader`, request review `memory.request_review`, propose retirement `memory.propose_retire` |

- The Console server's `control.sock` calls use only allowlisted methods. Methods for approval, policy changes, lowering risk grades, or reading credentials are not on the list (§17.1 rule 2, C-05).
- Risk grades can only be raised on screen. There is no lower button.

### 5.4 Live Progress (§17.3)

- `GET /api/events?task=<id>` opens SSE. The Console server relays `fw-core`'s event subscription.
- Events are DS-12's standard events. Secret values are masked before storing and sending (§17.3 rule 3). Message bodies are not sent, only activity summaries.
- On reconnect, it resumes from `Last-Event-ID`. If numbers are missing, the screen shows "n events missing" (C-01).
- Interactive terminal sessions show only tools and stages sent by Hooks (§17.3 rule 1).
- Target: p95 2 seconds from event to screen (C-01). If it stays over, consider switching the progress screen to polling (5 seconds) (D-10 revisit condition).

### 5.5 Three-column Task Summary (§17.3 rule 6)

| Column | Content | Built by |
|---|---|---|
| Facts | Changed files, test results, review verdicts, time, usage. Each item links to evidence | Code (`fw-core` aggregation) |
| AI explanation | Why it changed, remaining risks, what was tried. Marked "reference" | Role output envelope |
| My actions | Up to 3 things to check, with expected time | Code rules (decision requests, sample audit targets, pending change requests) |

- Items without evidence show "not verified" (C-07). AI explanations never fill the facts column.

### 5.6 Knowledge Screen (§17.7)

W1-16 builds this section in Phase 2 (plan Appendix F.1 rule 13).

| Feature | Content |
|---|---|
| Search | Full-text search (the same function as `fw memory search`). Filters: project, scope, kind, trust level, status. Finds Korean particle variants (trigram) |
| Record view | Body, trust level and status, verbatim quote, evidence links (task, PR, transcript location), promotion score and evidence details, supersession (old → new version) |

- Allowed actions are viewing, adding Leader notes (new `leader` records), requesting review, and proposing retirement. No editing, deleting, or approving (C-12).
- `external` and `agent` records are marked with text and warnings, not color.
- Personal data formats are shown masked (the same rules as DS-15's scanner).

### 5.7 Display Rules

1. AI and external text is plain text. Only React's default escaping is used; no `dangerouslySetInnerHTML` (C-04).
2. Links and images never open automatically. Links show the address as text, and the Leader copies it to open. The only exception is the approval page link (`http://localhost:7710/a/<id>`).
3. Control and bidirectional characters get the same warnings as DS-04 section 5.6.
4. Actual, forecast, and simulated values are distinguished by text and shape, not color (tested in Phase 2 dashboards as C-08).
5. Accessibility: WCAG 2.2 AA (§12.6 rule 7). Every action works by keyboard. No horizontal overflow at 1080 px and 1440 px widths (C-11).

| Alternative | Why not |
|---|---|
| The Console reads the DB directly | More write paths and blurred permission boundaries (§17.1 rule 1) |
| A terminal in the browser | Screen hijacking becomes command execution on the PC (§17.3 rule 5) |
| Approve in the Console | Cookies are not separated by port, and a Console hijack would become an approval (§9.5.5 rule 2) |

### 5.8 Decision Request and Plan Screens (Phase 1)

In plan-approved autonomous execution (§8.10), the Leader steps in at decision requests. So Phase 1 has two screens.

1. **Decision screen:** shows open decision requests, those over 48 hours first, then oldest first. The question, options, cost of each option, and evidence (file list, signature diff) are values made by the core and are plain text. When the Leader picks an option, `decision.answer` fills the draft decision record and creates a `design.approve` approval request. The screen shows only the approval page link. Signing happens on the approval page (section 13 item 1).
2. **Plan screen:** for each plan, shows the state, the current step per feature (`task_step`), cap usage (time, usage, number of tasks), stop cause, and judgment records from the progress record (DS-11 section 5.11). Resume uses `plan.request_resume` to create a `plan.resume` approval request.
3. **Request:** `request.create` takes the Leader's request and creates an artifact task (`prd`) (DS-11 section 5.10). The starting stage can be chosen.
4. The methods of both screens are also on the allow list. Methods for approving itself, lowering risk, or editing plan content are still absent (C-05).
5. Screen polish: Console screen work gets a trial polish step with the borrowed Skill unslop after the deterministic gates (§12.6) (DS-21 section 5.7). These are operation screens, so consistency and scanning come first (§12.5).
6. Record events for when the decision screen opens and when an answer is chosen. They feed the KPI-07 approximation (DS-24 section 5.6, D-28).

## 6. Data Model

The Console has no store of its own. Added to `fw-core`:

| Table | Fields |
|---|---|
| `console_session` | `id_hash`, `csrf_hash`, `created_at`, `expires_at`, `revoked_at` |
| `console_login_token` | `token_hash`, `expires_at`, `used_at` |

## 7. Interface Signatures

```ts
// apps/console/src/server/core-client.ts
export type ConsoleMethod =
  | "task.list" | "task.get" | "task.create" | "task.update" | "task.ready" | "task.priority"
  | "task.stop" | "task.request_changes" | "task.summary" | "approval.list_pending"
  | "memory.search" | "memory.show" | "memory.save_leader" | "memory.request_review" | "memory.propose_retire"
  | "feedback.add" | "events.subscribe" | "session.check";
export function call<M extends ConsoleMethod>(method: M, params: ParamsOf<M>, session: SessionRef): Promise<Result<ResultOf<M>>>;

// apps/console/src/middleware.ts
export function guard(req: NextRequest): NextResponse | null;   // Host, Origin, session, CSRF, CSP nonce
```

- Methods outside `ConsoleMethod` cannot be called from the Console server. `fw-core` applies the same allowlist to requests that come in with a Console session (double check).

## 8. Error Handling

| Situation | Behavior |
|---|---|
| `fw-core` connection failure | "Core is off" screen; reconnect every 5 seconds |
| Session expired | Login guidance (`fw console open`) |
| `Host`, `Origin`, or CSRF failure | 421 or 403, event recorded |
| SSE disconnected | Automatic reconnect; missing events shown |
| Method not on the allowlist | 403, recorded as a code bug |

## 9. Security Considerations

1. What a hijacked Console still cannot do: approve, change policy, lower risk grades, read credentials, run commands. What it can do: create and stop tasks, add notes. The method allowlist sets this range.
2. Agents' web tools deny `localhost` and `127.0.0.1` (DS-03 section 5.5.2). The sandbox blocks the network.
3. Single-use URLs come only from the terminal. Console links are never sent to Discord.

## 10. Test Cases

| ID | Input | Expected result |
|---|---|---|
| C-01 | 1,000 events with a disconnect in the middle | p95 ≤ 2 seconds; after reconnect 0 duplicates or gaps (gaps shown if any) |
| C-02 | Kill the Console server while a task runs | Task state does not change |
| C-03 | POST from another site, a request from the sandbox, an expired login URL | Rejected |
| C-04 | HTML, links, control characters, and synthetic secrets in AI explanations | Nothing executes; secrets not on screen or in records |
| C-05 | Call approval, policy change, risk lowering, and credential read methods from developer tools | 403 |
| C-06 | The same "stop" request twice | Applied once |
| C-07 | A result without evidence | "Not verified" |
| C-11 | 1080 px and 1440 px widths, every action by keyboard only | No horizontal overflow; every action works |
| C-12 | Try editing, deleting, approving on the Knowledge screen; an `external` record; a record containing a phone number | Nothing happens; text warning; number masked |
| Extra-1 | Two decision requests (one over 48 hours), choose an option | The overdue one is on top; an approval request is created; no sign button on the screen |
| Extra-2 | Try calling `plan.update` from the plan screen; request resume of a `stopped` plan | 403 / a `plan.resume` approval request is created |

## 11. Change Scope

| Path | Role |
|---|---|
| `apps/console/src/app/{tasks,progress,results,approvals,decisions,plans,knowledge,login}/**` | Screens |
| `apps/console/src/server/{core-client,sse,session}.ts` | Server-side relay |
| `apps/console/src/middleware.ts` | Protection rules |
| `apps/console/src/components/**` | Plain text renderer, warnings, 3-column summary |
| `packages/core/src/usecases/console.ts`, `packages/db/migrations/00xx_console.sql` | Sessions, login tokens, allowlist |
| `apps/cli/src/console/open.ts` | `fw console open` |
| `apps/console/test/**` (including Playwright) | Section 10 |
| `tools/install/fw-console.service`, `com.flywheel.console.plist` | Service definitions |

**Allowed directories:** `apps/console/`, `packages/core/src/usecases/`, `packages/db/migrations/`, `apps/cli/src/console/`, `tools/install/`.

## 12. Step Verification

| Step | Verification |
|---|---|
| 1. Standard events, masking, SSE (PR 21) | → verify: C-01, C-04 (masking) |
| 2. Login, sessions, protection rules, Tasks and Results screens (PR 22) | → verify: C-02, C-03, C-05, C-07, C-11 |
| 3. Start and stop, approval links (PR 23) | → verify: C-05, C-06 |
| 4. Knowledge screen (PR 27, W1-16 in Phase 2) | → verify: C-12 |
| 5. Decision request and plan screens | → verify: Extra-1, Extra-2, C-05 (including new methods) |

## 13. Do Not

1. No approve buttons, signature requests, or browser terminals in the Console.
2. No `dangerouslySetInnerHTML`, external resources, or inline scripts without a nonce.
3. The Console server never opens DB or vault files directly.
4. Never distinguish states or trust levels by color alone.

## 14. Consequences

- **Gains:** The Leader sees and decides on one screen. Even if the screen is hijacked, approval and command execution are blocked.
- **Costs:** A Next.js app runs alongside a separate approval page. More security tests.
- **Revisit when:** Phone viewing opens, or live display exceeds C-01 (D-10).

## 15. Open Questions

| ID | Question | How to check | Work |
|---|---|---|---|
| OQ-01 | On WSL2, does a Windows browser reach the WSL service at `127.0.0.1:7700` (difference between `localhost` forwarding and IP addresses)? | Measure. If not, consider WSL mirrored networking | W1-12 |
| OQ-02 | Does per-request nonce CSP work with static pages in the pinned Next.js version? | Measure | W1-12 |
