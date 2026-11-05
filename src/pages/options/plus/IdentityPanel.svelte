<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { LATERFEED_AUTH_CHANGED_KEY, type LaterFeedAuthState, type LaterFeedAuthAction, type LaterFeedAuthResult, type LaterFeedAuthError } from '../../../shared/laterfeedAuth';
  import { withStorageVersion } from '../../../shared/storageAccess';

  const { request = (action: LaterFeedAuthAction): Promise<LaterFeedAuthResult> =>
    chrome.runtime.sendMessage(withStorageVersion({ type: action })), subscribe = watchChanges }: {
    request?: (action: LaterFeedAuthAction) => Promise<LaterFeedAuthResult>;
    subscribe?: (refresh: () => void) => () => void;
  } = $props();

  function watchChanges(refresh: () => void): () => void {
    const changed = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'session' && changes[LATERFEED_AUTH_CHANGED_KEY]) refresh();
    };
    chrome.storage.onChanged.addListener(changed);
    return () => chrome.storage.onChanged.removeListener(changed);
  }

  let auth = $state<LaterFeedAuthState>({ configured: false, account: null, busy: false });
  let root: HTMLDivElement;
  let loading = $state(true);
  let error = $state('');
  let revision = 0;
  let operationPending = false;
  const errors: Record<LaterFeedAuthError, string> = {
    unconfigured: 'Sign-in isn’t available in this build.',
    busy: 'A sign-in operation is already in progress.',
    cancelled: 'Sign-in was closed or could not finish. You can try again.',
    'invalid-response': 'Sign-in could not be verified. Please start again.',
    expired: 'This sign-in attempt has expired. Please start again.',
    rejected: 'The service rejected this sign-in attempt. Please start again.',
    'rate-limited': 'Too many sign-in attempts. Please wait before trying again.',
    unavailable: 'The sign-in service is unavailable. Please try again later.',
    storage: 'The LaterFeed session could not be saved or read.',
    failed: 'The sign-in request could not finish. Please try again.',
  };

  async function run(action: LaterFeedAuthAction) {
    const current = ++revision;
    loading = true;
    error = '';
    const mutation = action !== 'LATERFEED_AUTH_STATE';
    const restoreFocus = mutation && root?.contains(document.activeElement);
    if (mutation) operationPending = true;
    try {
      // Typed extension-owned IPC; credentials are never included in this response.
      const response = await request(action);
      if (current !== revision) return;
      if (response.ok) auth = response.state;
      // The shared background readiness/version gate can reject before the auth handler.
      else {
        if (response.state) auth = response.state;
        error = errors[response.error] ?? 'The extension could not complete this request. Please reload this page and try again.';
      }
    } catch {
      if (current === revision) error = 'The extension could not complete this request. Please try again.';
    } finally {
      if (mutation) operationPending = false;
      if (current === revision) loading = false;
      if (current === revision && restoreFocus) {
        await tick();
        root?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
      }
    }
  }

  onMount(() => {
    void run('LATERFEED_AUTH_STATE');
    // Our own mutation returns its outcome. Its notification must not overtake
    // that response and erase a cancellation/error; other surfaces still refresh.
    const unsubscribe = subscribe(() => { if (!operationPending) void run('LATERFEED_AUTH_STATE'); });
    return () => { revision++; unsubscribe(); };
  });
</script>

<div class="plus-identity" bind:this={root} aria-busy={loading || auth.busy}>
  {#if auth.account}
    <p class="plus-description">{error ? 'Saved LaterFeed account' : 'Signed in to LaterFeed'}</p>
    <p class="plus-account-id">{auth.account.email ?? 'Google account — email unavailable'}</p>
    <p class="plus-description">This account is separate from your YouTube profile. Sign-in alone doesn’t activate Plus.</p>
    <button class="plus-text-button" type="button" disabled={loading || auth.busy} onclick={() => run('LATERFEED_SIGN_OUT')}>Sign out</button>
  {:else if auth.configured}
    <p class="plus-description">Use Google to sign in to your LaterFeed account. Your YouTube profile stays separate.</p>
    <button class="btn btn-primary plus-main-action" type="button" disabled={loading || auth.busy} onclick={() => run('LATERFEED_SIGN_IN')}>
      {loading || auth.busy ? 'Signing in…' : 'Continue with Google'}
    </button>
  {:else if !loading && !error}
    <p class="plus-description">Sign-in isn’t available in this build.</p>
  {/if}
  {#if loading}<p class="plus-description" role="status">{auth.configured ? 'Completing your request…' : 'Checking sign-in…'}</p>{/if}
  {#if error}
    <p class="plus-error" role="alert">{error}</p>
    <button class="plus-text-button" type="button" disabled={loading} onclick={() => run('LATERFEED_AUTH_STATE')}>Check sign-in again</button>
  {/if}
</div>

<style>
  .plus-identity { display: grid; gap: 12px; margin-block: 16px; }
  .plus-account-id { font-size: 12px; overflow-wrap: anywhere; }
</style>
