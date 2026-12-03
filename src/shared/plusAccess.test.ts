import { describe, expect, it } from 'vitest';
import * as v from 'valibot';
import { CompactSign, exportJWK, generateKeyPair, type ProtectedHeaderParameters } from 'jose';
import vectors from './fixtures/access-vectors.json';
import { ReceiptKeySchema, canReplaceReceipt, createPlusReceiptVerifier, receiptHasAccess, type ReceiptClaims } from './plusAccess';

// Public-only vectors produced by the sibling .NET service's AccessReceiptTests.
const key = v.parse(ReceiptKeySchema, vectors.publicJwk);
const verifyDevelopment = createPlusReceiptVerifier({ allowDevelopmentReceipts: true, keys: [key] });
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
    const claims = await verifyDevelopment(vectors[name], subject);
    expect(receiptHasAccess(claims, now)).toBe(true);
    expect(receiptHasAccess(claims, (claims.exp ?? 0) * 1000)).toBe(false);
  });
  it('keeps a signed revocation authoritative over older active decisions', async () => {
    const active = await verifyDevelopment(vectors.receipt, subject);
    const revoked = await verifyDevelopment(vectors.revokedReceipt, subject);
    expect(receiptHasAccess(revoked, now)).toBe(false);
    expect(canReplaceReceipt(active, revoked)).toBe(true);
    expect(canReplaceReceipt(revoked, active)).toBe(false);
    expect(canReplaceReceipt(active, { ...active, exp: (active.exp ?? 0) + 1 })).toBe(false);
    const paid = await verifyDevelopment(vectors.paidReceipt, subject);
    expect(canReplaceReceipt(active, { ...paid, revision: active.revision + 1 })).toBe(true);
  });
  it('rejects tampering and a wrong subject', async () => {
    await expect(verifyDevelopment(vectors.tamperedReceipt, subject)).rejects.toMatchObject({ code: 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED' });
    await expect(verifyDevelopment(vectors.receipt, '253a0f76-ae95-4c19-b903-02b2463e5a11')).rejects.toThrow('Receipt belongs to a different subject');
  });

  it('accepts production claims in every live build and development claims only where enabled', async () => {
    const { jwk, sign } = await signer('claims-test');
    const development = await verifyDevelopment(vectors.receipt, subject);
    const production = { ...development, iss: 'urn:laterfeed:access:production', aud: 'laterfeed-extension:production' };
    const [devReceipt, prodReceipt, wrongIssuer, wrongAudience] = await Promise.all([
      sign(development), sign(production),
      sign({ ...production, iss: development.iss }), sign({ ...production, aud: development.aud }),
    ]);
    const developmentBuild = createPlusReceiptVerifier({ allowDevelopmentReceipts: true, keys: [jwk] });
    const productionBuild = createPlusReceiptVerifier({ allowDevelopmentReceipts: false, keys: [jwk] });
    await expect(developmentBuild(devReceipt, subject)).resolves.toEqual(development);
    await expect(developmentBuild(prodReceipt, subject)).resolves.toEqual(production);
    await expect(productionBuild(prodReceipt, subject)).resolves.toEqual(production);
    await expect(productionBuild(devReceipt, subject)).rejects.toThrow('Invalid receipt issuer or audience');
    for (const verify of [developmentBuild, productionBuild]) {
      await expect(verify(wrongIssuer, subject)).rejects.toThrow('Invalid receipt issuer or audience');
      await expect(verify(wrongAudience, subject)).rejects.toThrow('Invalid receipt issuer or audience');
    }
  });

  it('trusts both keys during rotation and only verifies with the key named in the protected header', async () => {
    const [previous, next, untrusted] = await Promise.all([signer('previous'), signer('next'), signer('untrusted')]);
    const claims = {
      ...await verifyDevelopment(vectors.paidReceipt, subject),
      iss: 'urn:laterfeed:access:production', aud: 'laterfeed-extension:production',
    };
    const production = createPlusReceiptVerifier({ allowDevelopmentReceipts: false, keys: [previous.jwk, next.jwk] });
    await expect(production(await previous.sign(claims), subject)).resolves.toEqual(claims);
    await expect(production(await next.sign(claims), subject)).resolves.toEqual(claims);
    await expect(production(await next.sign(claims, { kid: 'previous' }), subject)).rejects.toThrow();
    await expect(production(await untrusted.sign(claims, { jwk: untrusted.jwk }), subject)).rejects.toThrow();
    const singleKey = createPlusReceiptVerifier({ allowDevelopmentReceipts: false, keys: [next.jwk] });
    await expect(singleKey(await next.sign(claims, { kid: undefined }), subject)).rejects.toThrow('Invalid receipt header');
  });
});
