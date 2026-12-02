import type { ApiResult, CheckoutStatus, LaterFeedApi } from '../../shared/laterfeedApi';
import type { LaterFeedPlusState } from '../../shared/laterfeedPlus';
import type { IdentitySession, IdentityStore } from './identityStore';
import { AccessError, freshPlus } from './plusEntitlement';

type CheckoutState = LaterFeedPlusState['checkout'];
interface CheckoutDependencies {
  api: Pick<LaterFeedApi, 'createCheckout' | 'getCheckout'>;
  store: IdentityStore;
  readResult(session: IdentitySession, result: ApiResult<CheckoutStatus>): Promise<CheckoutStatus>;
  confirmAccess(session: IdentitySession): Promise<void>;
  openCheckout(url: string): Promise<void>;
}

/** Continues one durable key until a verified completion or explicit terminal replacement. */
export async function continueCheckout(deps: CheckoutDependencies, session: IdentitySession, mode: 'read' | 'open' | 'restart'): Promise<CheckoutState> {
  const { api, store, readResult, confirmAccess, openCheckout } = deps;
  const plus = session.plus ?? freshPlus();
  const open = mode !== 'read';
  if (!plus.checkout && !open) return 'none';
  // Restart requires a server-confirmed terminal attempt and an explicit user action.
  if (mode === 'restart') {
    if (!plus.checkout) return 'none';
    const current = await continueCheckout(deps, session, 'read');
    if (current !== 'expired' && current !== 'failed') return current;
    if (!await store.updatePlusIfCurrent(session.accessToken, { ...plus, checkout: null })) throw new AccessError('signed-out');
    return continueCheckout(deps, { ...session, plus: { ...plus, checkout: null } }, 'open');
  }
  let pending = plus.checkout ?? { key: crypto.randomUUID(), attemptId: null };
  // Persist before POST. Response loss/restart replays this key, never creates another purchase.
  if (!await store.updatePlusIfCurrent(session.accessToken, { ...plus, checkout: pending })) throw new AccessError('signed-out');
  // Product choice: briefly follow preparation, never poll payment or repeat a provider create.
  const preparationDeadline = Date.now() + 8_000;
  const read = async () => {
    const options = { timeoutMs: open ? Math.max(1, preparationDeadline - Date.now()) : 8_000 };
    const result = pending.attemptId
      ? await api.getCheckout(session.accessToken, pending.attemptId, options)
      : await api.createCheckout(session.accessToken, pending.key, { ...options, returnOrigin: chrome.runtime.getURL('') });
    if (!pending.attemptId && !result.ok && result.error.kind === 'checkout-paused') {
      // The server honors accepted keys during a pause, so this key was declined.
      if (!await store.updatePlusIfCurrent(session.accessToken, { ...plus, checkout: null })) throw new AccessError('signed-out');
      throw new AccessError('checkout-paused');
    }
    const status = await readResult(session, result);
    if (pending.attemptId && status.attemptId !== pending.attemptId) throw new AccessError('invalid-response');
    pending = { ...pending, attemptId: status.attemptId };
    if (!await store.updatePlusIfCurrent(session.accessToken, { ...plus, checkout: pending })) throw new AccessError('signed-out');
    return status;
  };
  let status = await read();
  for (const delayMs of [750, 1_500, 3_000]) {
    if (!open || status.paymentOutcome !== 'Unconfirmed' || (status.state !== 'Pending' && status.state !== 'Unknown')) break;
    if (Date.now() + delayMs >= preparationDeadline) break;
    await new Promise(resolve => setTimeout(resolve, delayMs));
    status = await read();
  }
  if (status.paymentOutcome === 'Completed') {
    await confirmAccess({ ...session, plus: { ...plus, checkout: pending } });
    return 'completed';
  }
  if (status.paymentOutcome === 'Expired') return 'expired';
  if (status.state === 'Failed') return 'failed';
  if (status.state !== 'Ready') return status.state === 'Unknown' ? 'unknown' : 'pending';
  if (!status.checkoutUrl) throw new AccessError('invalid-response');
  if (!open) return 'ready';
  try { await openCheckout(status.checkoutUrl); }
  catch { throw new AccessError('checkout'); }
  return 'ready';
}
