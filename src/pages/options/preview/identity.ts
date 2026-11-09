import { mount } from 'svelte';
import IdentityPanel from '../plus/IdentityPanel.svelte';
import '../plus/plus.css';
import { initializeOptionsLayout } from '../layout';
import { LaterFeedIdentity } from '../../background/identity';
import * as v from 'valibot';
import { IdentitySessionSchema, type IdentityStore } from '../../background/identityStore';
import { logger } from '../../../shared/logger';
import type { LaterFeedAuthAction } from '../../../shared/laterfeedAuth';

/** Isolated preview origin and fake credentials; never calls extension APIs or a service. */
async function start() {
  const params = new URLSearchParams(location.search);
  await initializeOptionsLayout(params.get('surface') === 'popup' ? 'popup' : 'full');
  const target = document.getElementById('app');
  if (!target) throw new Error('Missing identity preview target');
  const key = 'laterfeed.identity-ui-preview.v2';
  const store: IdentityStore = {
    updatePlusIfCurrent: async (token, plus) => {
      const current = await store.load();
      if (current?.accessToken !== token) return false;
      await store.save({ ...current, plus });
      return true;
    },
    load: async () => {
      const raw = localStorage.getItem(key);
      return raw ? v.parse(IdentitySessionSchema, JSON.parse(raw)) : null;
    },
    save: async session => { localStorage.setItem(key, JSON.stringify(session)); },
    updateAccountIfCurrent: async (token, account) => {
      const current = await store.load();
      if (current?.accessToken === token) await store.save({ ...current, account });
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
  const session = { accessToken: 'preview-only-token', subjectId: '253a0f76-ae95-4c19-b903-02b2463e5a11', expiresAt, account: { email } };
  if (scenario !== 'resume') {
    localStorage.removeItem(key);
    if (['signed-in', 'session-unavailable', 'no-email', 'long-email'].includes(scenario ?? '')) await store.save(session);
  }
  const service = new LaterFeedIdentity('https://identity-preview.invalid', store, {
    getRedirectURL: () => 'https://preview.invalid/',
    launchWebAuthFlow: async () => {
      if (scenario === 'cancelled') throw new Error('Simulated browser cancellation');
      if (scenario === 'busy') return new Promise<string>(() => {});
      return `https://preview.invalid/?code=preview-code&state=${clientState}`;
    },
  }, async (url, init) => {
    if (scenario === 'unavailable') return new Response(null, { status: 503 });
    if (scenario === 'session-unavailable' && !init?.method) return new Response(null, { status: 503 });
    if (String(url).endsWith('/attempts')) {
      clientState = v.parse(v.object({ clientState: v.string() }), JSON.parse(String(init?.body))).clientState;
      return Response.json({
        authorizationUrl: 'https://identity-preview.invalid/v1/auth/google?attempt=preview',
        expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
      });
    }
    if (String(url).endsWith('/exchange')) return Response.json(session);
    if (init?.method === 'DELETE') return new Response(null, { status: 204 });
    return Response.json({ subjectId: session.subjectId, account: session.account });
  }, async () => {});
  mount(IdentityPanel, { target, props: {
    request: (action: LaterFeedAuthAction) => service.handle(action), subscribe: () => () => {},
  } });
}
void start().catch(() => logger.error('Identity preview initialization failed'));
