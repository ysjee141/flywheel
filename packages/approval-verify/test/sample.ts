export const NOW = 1_800_000_000_000;
export function samplePayload() {
  return { schema: 1 as const, approval_id: "apr_01TEST", action: "deploy.production", task_id: "tsk_01TEST",
    target: "service-x", params: { amount: 100, note: "first" }, artifact_sha256: "a".repeat(64),
    commit_sha: "b".repeat(40), nonce: "Jb3kQ9zXc2Vt7LmN4pRs8w", expires_at: NOW + 3_600_000 };
}
