import { describe, expect, it } from 'vitest';
import * as v from 'valibot';
import { CompactSign, exportJWK, generateKeyPair, type ProtectedHeaderParameters } from 'jose';
import vectors from './fixtures/access-vectors.json';
import { ReceiptKeySchema, canReplaceReceipt, createPlusReceiptVerifier, receiptHasAccess, type ReceiptClaims } from './plusAccess';

// Public-only vectors produced by the sibling .NET service's AccessReceiptTests.
const key = v.parse(ReceiptKeySchema, vectors.publicJwk);
const verifyDevelopment = createPlusReceiptVerifier({ environment: 'development', keys: [key] });
const subject = vectors.subjectId;
const now = vectors.verifyAt * 1000;

async function signer(kid: string) {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const jwk = v.parse(ReceiptKeySchema, { ...await exportJWK(publicKey), kid });
  return {
    jwk,
    sign: (claims: ReceiptClaims, header: Partial<ProtectedHeaderParameters> = {}) =>
      new CompactSign(new TextEncoder().encode(JSON.stringify(claims)))
        .setProtectedHeader({ alg: 'ES256', typ: 'laterfeed-access+jwt', kid, ...header }).sign(privateKey),
  };
}

describe('server-signed Plus receipts', () => {
  it.each(['receipt', 'paidReceipt', 'manualReceipt'] as const)('verifies the real .NET %s vector and enforces expiry', async name => {
    const claims = await verifyDevelopment(vectors[name], subject, now);
    expect(receiptHasAccess(claims, now)).toBe(true);
    expect(receiptHasAccess(claims, (claims.exp ?? 0) * 1000)).toBe(false);
  });
  it('keeps a signed revocation authoritative over older active decisions', async () => {
    const active = await verifyDevelopment(vectors.receipt, subject, now);
    const revoked = await verifyDevelopment(vectors.revokedReceipt, subject, now);
    expect(receiptHasAccess(revoked, now)).toBe(false);
    expect(canReplaceReceipt(active, revoked)).toBe(true);
    expect(canReplaceReceipt(revoked, active)).toBe(false);
    expect(canReplaceReceipt(active, { ...active, exp: (active.exp ?? 0) + 1 })).toBe(false);
    const paid = await verifyDevelopment(vectors.paidReceipt, subject, now);
    expect(canReplaceReceipt(active, { ...paid, revision: active.revision + 1 })).toBe(true);
  });
  it('rejects tampering and a wrong subject', async () => {
    await expect(verifyDevelopment(vectors.tamperedReceipt, subject, now)).rejects.toThrow();
    await expect(verifyDevelopment(vectors.receipt, '253a0f76-ae95-4c19-b903-02b2463e5a11', now)).rejects.toThrow();
  });

  it('requires both claims to match the build even when the same key signed each receipt', async () => {
    const { jwk, sign } = await signer('claims-test');
    const development = await verifyDevelopment(vectors.receipt, subject, now);
    const production = { ...development, iss: 'urn:laterfeed:access:production', aud: 'laterfeed-extension:production' };
    const [devReceipt, prodReceipt, wrongIssuer, wrongAudience] = await Promise.all([
      sign(development), sign(production),
      sign({ ...production, iss: development.iss }), sign({ ...production, aud: development.aud }),
    ]);
    const developmentBuild = createPlusReceiptVerifier({ environment: 'development', keys: [jwk] });
    const productionBuild = createPlusReceiptVerifier({ environment: 'production', keys: [jwk] });
    await expect(developmentBuild(devReceipt, subject, now)).resolves.toEqual(development);
    await expect(productionBuild(prodReceipt, subject, now)).resolves.toEqual(production);
    await expect(developmentBuild(prodReceipt, subject, now)).rejects.toThrow('Invalid receipt issuer or audience');
    for (const receipt of [devReceipt, wrongIssuer, wrongAudience]) {
      await expect(productionBuild(receipt, subject, now)).rejects.toThrow('Invalid receipt issuer or audience');
    }
  });

  it('trusts both keys during rotation and only verifies with the key named in the protected header', async () => {
    const [previous, next, untrusted] = await Promise.all([signer('previous'), signer('next'), signer('untrusted')]);
    const claims = {
      ...await verifyDevelopment(vectors.paidReceipt, subject, now),
      iss: 'urn:laterfeed:access:production', aud: 'laterfeed-extension:production',
    };
    const production = createPlusReceiptVerifier({ environment: 'production', keys: [previous.jwk, next.jwk] });
    await expect(production(await previous.sign(claims), subject, now)).resolves.toEqual(claims);
    await expect(production(await next.sign(claims), subject, now)).resolves.toEqual(claims);
    await expect(production(await next.sign(claims, { kid: 'previous' }), subject, now)).rejects.toThrow();
    await expect(production(await untrusted.sign(claims, { jwk: untrusted.jwk }), subject, now)).rejects.toThrow();
    const singleKey = createPlusReceiptVerifier({ environment: 'production', keys: [next.jwk] });
    await expect(singleKey(await next.sign(claims, { kid: undefined }), subject, now)).rejects.toThrow('Invalid receipt header');
  });
});
