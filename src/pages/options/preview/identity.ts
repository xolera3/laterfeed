import { mount } from 'svelte';
import IdentityPanel from '../plus/IdentityPanel.svelte';
import '../plus/plus.css';
import { initializeOptionsLayout } from '../layout';
import { LaterFeedIdentity } from '../../background/identity';
import * as v from 'valibot';
import type { IdentityStore } from '../../background/identityStore';
import { logger } from '../../../shared/logger';
import { LaterFeedSessionSchema, type LaterFeedAuthAction } from '../../../shared/laterfeedAuth';

/** Isolated preview origin and fake credentials; never calls extension APIs or a service. */
async function start() {
  const params = new URLSearchParams(location.search);
  await initializeOptionsLayout(params.get('surface') === 'popup' ? 'popup' : 'full');
  const target = document.getElementById('app');
  if (!target) throw new Error('Missing identity preview target');
  const key = 'laterfeed.identity-ui-preview.v3';
  const store: IdentityStore = {
    updatePlusIfCurrent: async (token, plus) => {
      const current = await store.load();
      if (current?.accessToken !== token) return false;
      await store.save({ ...current, plus });
      return true;
    },
    load: async () => {
      const raw = localStorage.getItem(key);
      return raw ? v.parse(LaterFeedSessionSchema, JSON.parse(raw)) : null;
    },
    save: async session => { localStorage.setItem(key, JSON.stringify(session)); },
    updateStatusIfCurrent: async (token, { account, renewAfter }) => {
      const current = await store.load();
      if (current?.accessToken === token) await store.save({ ...current, account, renewAfter });
    },
    updateRenewalIfCurrent: async (token, renewal) => {
      const current = await store.load();
      if (current?.accessToken === token && Date.parse(renewal.expiresAt) >= Date.parse(current.expiresAt)) {
        await store.save({ ...current, ...renewal });
      }
    },
    removeIfCurrent: async token => {
      if ((await store.load())?.accessToken === token) localStorage.removeItem(key);
    },
  };
  let clientState = '';
  const expiresAt = new Date(Date.now() + 60 * 60_000).toISOString();
  const scenario = params.get('scenario');
  const email = scenario === 'no-email' ? null : scenario === 'long-email'
    ? `${'long.account.name.'.repeat(8)}@example.com` : 'alex@example.com';
  const session = { accessToken: 'preview-only-token', subjectId: '253a0f76-ae95-4c19-b903-02b2463e5a11', expiresAt, renewAfter: 30, account: { email } };
  if (scenario !== 'resume') {
    localStorage.removeItem(key);
    if (['signed-in', 'session-unavailable', 'no-email', 'long-email'].includes(scenario ?? '')) await store.save(session);
  }
  const service = new LaterFeedIdentity({
    origin: 'https://identity-preview.invalid',
    createAuthAttempt: async input => {
      if (scenario === 'unavailable') return { ok: false, error: { kind: 'server', status: 503 } };
      clientState = input.clientState;
      return { ok: true, value: {
        authorizationUrl: 'https://identity-preview.invalid/v1/auth/google?attempt=preview',
        expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
      } };
    },
    exchangeCode: async () => ({ ok: true, value: session }),
    getSession: async () => scenario === 'unavailable' || scenario === 'session-unavailable'
      ? { ok: false, error: { kind: 'server', status: 503 } }
      : { ok: true, value: { subjectId: session.subjectId, account: session.account, renewAfter: session.renewAfter } },
    renewSession: async () => scenario === 'unavailable' || scenario === 'session-unavailable'
      ? { ok: false, error: { kind: 'server', status: 503 } }
      : { ok: true, value: { expiresAt: new Date(Date.now() + 60 * 60_000).toISOString(), renewAfter: session.renewAfter } },
    revokeSession: async () => scenario === 'unavailable'
      ? { ok: false, error: { kind: 'server', status: 503 } } : { ok: true, value: undefined },
  }, store, {
    getRedirectURL: () => 'https://preview.invalid/',
    launchWebAuthFlow: async () => {
      if (scenario === 'cancelled') throw new Error('The user did not approve access.');
      if (scenario === 'busy') return new Promise<string>(() => {});
      return `https://preview.invalid/?code=preview-code&state=${clientState}`;
    },
  }, async () => {});
  mount(IdentityPanel, { target, props: {
    request: (action: LaterFeedAuthAction) => service.handle(action), subscribe: () => () => {},
  } });
}
void start().catch(() => logger.error('Identity preview initialization failed'));
