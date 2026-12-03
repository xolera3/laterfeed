import * as v from 'valibot';
import { compactVerify, createLocalJWKSet } from 'jose';
import type { AccessSnapshot } from './laterfeedPlus';

export const ReceiptKeySchema = v.strictObject({
  kty: v.literal('EC'), crv: v.literal('P-256'),
  x: v.pipe(v.string(), v.regex(/^[A-Za-z0-9_-]{43}$/)),
  y: v.pipe(v.string(), v.regex(/^[A-Za-z0-9_-]{43}$/)),
  kid: v.pipe(v.string(), v.minLength(1)),
  alg: v.optional(v.literal('ES256')), use: v.optional(v.literal('sig')),
});
export interface ReceiptTrust {
  allowDevelopmentReceipts: boolean;
  keys: v.InferOutput<typeof ReceiptKeySchema>[];
}
const integer = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const positive = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const claimsSchema = v.object({
  iss: v.string(), aud: v.string(),
  schemaVersion: v.literal(1), sub: v.pipe(v.string(), v.uuid()), entitlementId: v.pipe(v.string(), v.uuid()),
  epoch: positive, revision: positive, iat: integer,
  exp: v.optional(integer), plan: v.picklist(['plus', 'free']), state: v.picklist(['active', 'revoked']),
  basis: v.array(v.picklist(['trial', 'paid', 'manual'])),
});
export type ReceiptClaims = v.InferOutput<typeof claimsSchema>;

/** Verify even expired receipts: their signed version must still prevent rollback. */
export function createPlusReceiptVerifier({ allowDevelopmentReceipts, keys }: ReceiptTrust) {
  const resolveKey = createLocalJWKSet({ keys });
  return async (receipt: string, subject: string): Promise<ReceiptClaims> => {
    const verified = await compactVerify(receipt, header => {
      if (header.typ !== 'laterfeed-access+jwt' || typeof header.kid !== 'string' || !header.kid) {
        throw new Error('Invalid receipt header');
      }
      return resolveKey(header);
    }, { algorithms: ['ES256'] });
    const raw: unknown = JSON.parse(new TextDecoder().decode(verified.payload));
    const claims = v.parse(claimsSchema, raw);
    const isProduction = claims.iss === 'urn:laterfeed:access:production' && claims.aud === 'laterfeed-extension:production';
    const isDevelopment = claims.iss === 'urn:laterfeed:access:development' && claims.aud === 'laterfeed-extension:development';
    if (!isProduction && !(allowDevelopmentReceipts && isDevelopment)) throw new Error('Invalid receipt issuer or audience');
    if (claims.sub !== subject) throw new Error('Receipt belongs to a different subject');
    if (claims.state === 'active') {
      if (claims.plan !== 'plus' || claims.basis.length !== 1 || claims.exp === undefined || claims.exp <= claims.iat) throw new Error('Invalid active receipt');
    } else if (claims.plan !== 'free' || claims.basis.length !== 0 || claims.exp !== undefined) throw new Error('Invalid revocation receipt');
    return claims;
  };
}

export function receiptHasAccess(claims: ReceiptClaims, now = Date.now()): boolean {
  return claims.state === 'active' && claims.exp !== undefined && claims.exp * 1000 > now;
}

export function receiptMatchesSnapshot(claims: ReceiptClaims, snapshot: AccessSnapshot): boolean {
  return claims.sub === snapshot.subjectId && claims.entitlementId === snapshot.entitlementId
    && claims.epoch === snapshot.version?.epoch && claims.revision === snapshot.version.revision
    && claims.plan === snapshot.plan && claims.state === snapshot.state
    && claims.basis.join() === snapshot.basis.join()
    && (claims.basis[0] !== 'trial' || (snapshot.trial.endsAt !== null && claims.exp === Date.parse(snapshot.trial.endsAt) / 1000));
}

/** A refund can become effective after the fallback trial ends, without a new access event. */
export function canReplaceReceipt(previous: ReceiptClaims, next: ReceiptClaims): boolean {
  if (previous.sub !== next.sub || previous.entitlementId !== next.entitlementId) return false;
  if (previous.epoch !== next.epoch) return next.epoch > previous.epoch;
  if (previous.revision !== next.revision) return next.revision > previous.revision;
  if (next.iat < previous.iat) return false;
  if (previous.state === 'active' && previous.basis[0] === 'trial' && previous.exp !== undefined
    && next.state === 'revoked' && next.iat >= previous.exp) return true;
  return next.state === previous.state && next.basis.join() === previous.basis.join()
    && (previous.basis[0] !== 'trial' || next.exp === previous.exp);
}
