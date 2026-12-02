import type { AccessSnapshot, LaterFeedAccess, PlusError, PlusSession } from '../../shared/laterfeedPlus';
import { canReplaceReceipt, receiptHasAccess, receiptMatchesSnapshot, type createPlusReceiptVerifier, type ReceiptClaims } from '../../shared/plusAccess';
import type { IdentitySession } from './identityStore';

export class AccessError extends Error {
  constructor(readonly code: PlusError, readonly transient = false) { super(code); }
}

export const freshPlus = (): PlusSession => ({ activationPending: false, snapshot: null, checkout: null });
type VerifyReceipt = ReturnType<typeof createPlusReceiptVerifier> | null;

export async function readSavedReceipt(verify: VerifyReceipt, session: IdentitySession): Promise<ReceiptClaims | null> {
  const snapshot = session.plus?.snapshot;
  if (!snapshot?.receipt || !verify) return null;
  const claims = await verify(snapshot.receipt, session.subjectId);
  if (!receiptMatchesSnapshot(claims, snapshot)) throw new AccessError('invalid-response');
  return claims;
}

export function projectPlusAccess(snapshot: AccessSnapshot | null, claims: ReceiptClaims | null, development: boolean): LaterFeedAccess {
  if (development) return { access: 'development' };
  if (claims?.exp !== undefined && receiptHasAccess(claims)) {
    return { access: claims.basis[0] === 'trial' ? 'trial' : 'purchased',
      accessEndsAt: new Date(claims.exp * 1000).toISOString() };
  }
  return { access: 'free', ended: claims !== null || snapshot?.reason === 'trial_expired' || snapshot?.state === 'revoked' };
}

function decision(snapshot: AccessSnapshot | null): string {
  // A renewed issue time alone does not affect what open panels display.
  return JSON.stringify(snapshot && [snapshot.subjectId, snapshot.entitlementId, snapshot.version, snapshot.plan, snapshot.state, snapshot.basis, snapshot.trial.endsAt]);
}

export async function verifyAccessSnapshot(verify: VerifyReceipt, session: IdentitySession, snapshot: AccessSnapshot) {
  if (snapshot.subjectId !== session.subjectId) throw new AccessError('invalid-response');
  const previous = await readSavedReceipt(verify, session);
  let next: ReceiptClaims | null = null;
  if (snapshot.receipt && verify) {
    next = await verify(snapshot.receipt, session.subjectId);
    if (!receiptMatchesSnapshot(next, snapshot)) throw new AccessError('invalid-response');
    if (previous && !canReplaceReceipt(previous, next)) throw new AccessError('invalid-response');
  } else {
    // Only an actual no-access response may omit its receipt. Never erase a signed tombstone.
    if (snapshot.state !== 'none' || snapshot.plan !== 'free' || snapshot.basis.length !== 0 || snapshot.receipt !== null
      || previous && receiptHasAccess(previous)) throw new AccessError('invalid-response');
    if (previous?.state === 'revoked') throw new AccessError('invalid-response');
  }
  if (!next && previous && (snapshot.entitlementId !== previous.entitlementId || snapshot.version?.epoch !== previous.epoch || snapshot.version.revision !== previous.revision)) throw new AccessError('invalid-response');
  const storedSnapshot = next || !previous ? snapshot : session.plus?.snapshot ?? null;
  return { claims: next, snapshot: storedSnapshot, changed: decision(session.plus?.snapshot ?? null) !== decision(storedSnapshot)
    || (next !== null && previous?.exp !== next.exp) };
}
