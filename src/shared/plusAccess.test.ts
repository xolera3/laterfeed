import { describe, expect, it } from 'vitest';
import * as v from 'valibot';
import vectors from './fixtures/access-vectors.json';
import { ReceiptKeySchema, canReplaceReceipt, receiptHasAccess, verifyPlusReceipt } from './plusAccess';

// Public-only vectors produced by the sibling .NET service's AccessReceiptTests.
const key = v.parse(ReceiptKeySchema, vectors.publicJwk);
const subject = vectors.subjectId;
const now = vectors.verifyAt * 1000;

describe('server-signed Plus receipts', () => {
  it.each(['receipt', 'paidReceipt', 'manualReceipt'] as const)('verifies the real .NET %s vector and enforces expiry', async name => {
    const claims = await verifyPlusReceipt(vectors[name], subject, key, now);
    expect(receiptHasAccess(claims, now)).toBe(true);
    expect(receiptHasAccess(claims, (claims.exp ?? 0) * 1000)).toBe(false);
  });
  it('keeps a signed revocation authoritative over older active decisions', async () => {
    const active = await verifyPlusReceipt(vectors.receipt, subject, key, now);
    const revoked = await verifyPlusReceipt(vectors.revokedReceipt, subject, key, now);
    expect(receiptHasAccess(revoked, now)).toBe(false);
    expect(canReplaceReceipt(active, revoked)).toBe(true);
    expect(canReplaceReceipt(revoked, active)).toBe(false);
    expect(canReplaceReceipt(active, { ...active, exp: (active.exp ?? 0) + 1 })).toBe(false);
    const paid = await verifyPlusReceipt(vectors.paidReceipt, subject, key, now);
    expect(canReplaceReceipt(active, { ...paid, revision: active.revision + 1 })).toBe(true);
  });
  it('rejects tampering, wrong subject and unknown key ID', async () => {
    await expect(verifyPlusReceipt(vectors.receipt.slice(0, -8) + 'AAAAAAAA', subject, key, now)).rejects.toThrow();
    await expect(verifyPlusReceipt(vectors.receipt, '253a0f76-ae95-4c19-b903-02b2463e5a11', key, now)).rejects.toThrow();
    await expect(verifyPlusReceipt(vectors.receipt, subject, { ...key, kid: 'unknown' }, now)).rejects.toThrow();
  });
});
