// What each approval action needs (plan 9.5.3, appendix D.3) and the daily limits (plan 9.5.4).
import type { ApprovalPayload } from "../../../approval-verify/src/index.ts";

export interface ActionRule {
  hours: number;
  /** L2: several items may go in one request. */
  batch?: { max: number };
  needs?: (keyof ApprovalPayload)[];
}
const L2 = { max: Infinity };
/** service.advance is L2 only in its early stages; it takes no batch until the service pack defines the stages. */
export const ACTIONS: Record<string, ActionRule> = {
  "plan.approve": { hours: 72, needs: ["plan_hash"] },
  "design.approve": { hours: 72, needs: ["self_mod_paths"] },
  "deploy.production": { hours: 2, needs: ["commit_sha"] },
  "db.migrate": { hours: 1, needs: ["commit_sha"] },
  "message.send": { hours: 4 },
  "ads.spend": { hours: 1, needs: ["max_spend_micro_usd"] },
  "store.submit": { hours: 24 },
  "marketplace.publish": { hours: 24 },
  "price.change": { hours: 4 },
  "legal.publish": { hours: 24 },
  "brand.publish": { hours: 24 },
  "trademark.file": { hours: 24 },
  "refund.issue": { hours: 4 },
  "policy.change": { hours: 24 },
  "secret.rotate": { hours: 1 },
  "prd.approve": { hours: 72, batch: L2 },
  "project.start": { hours: 72, batch: L2 },
  "service.advance": { hours: 72 },
  "memory.promote": { hours: 7 * 24, batch: { max: 5 } },
  "plan.resume": { hours: 24, batch: L2 },
};

export const DAILY = { all: 10, perTask: 2 };

const DAY = 86_400_000, SEOUL = 9 * 3_600_000; // UTC+9 all year
/** The last midnight in Asia/Seoul at or before now. */
export const dayStart = (now: number) => Math.floor((now + SEOUL) / DAY) * DAY - SEOUL;
export const nextDay = (now: number) => dayStart(now) + DAY;
