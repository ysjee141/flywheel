// A stored public key (DS-04 6.2). The effective list is the Executor's; the approval page has a copy.
export interface StoredCredential {
  id: string;            // base64url credential ID
  label: string;
  spki_der: string;      // base64url SubjectPublicKeyInfo, P-256
  sign_count: number;
  created_at: number;
  revoked_at: number | null;
  fingerprint: string;   // first 16 hex of SHA-256(SPKI)
}
