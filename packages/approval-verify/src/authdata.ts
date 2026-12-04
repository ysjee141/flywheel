// authenticatorData: rpIdHash(32) | flags(1) | signCount(4, big-endian) | ...
export const FLAG_UP = 0x01, FLAG_UV = 0x04, FLAG_AT = 0x40;
export interface AuthData { rpIdHash: Buffer; flags: number; signCount: number }
export function parseAuthData(d: Uint8Array): AuthData | null {
  if (d.length < 37) return null;
  const b = Buffer.from(d.buffer, d.byteOffset, d.byteLength);
  return { rpIdHash: b.subarray(0, 32), flags: b[32], signCount: b.readUInt32BE(33) };
}
