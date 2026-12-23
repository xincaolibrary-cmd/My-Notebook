// Connecting Google accounts (first account, extra accounts, signing in again).

import { signInMethod, requestTokenPopup, startRedirectSignIn } from './auth.js';
import { acceptToken, registry } from './sync.js';
import { toast } from './ui.js';
import { clientId, emit } from './store.js';

let flushHook = async () => {};
export function setFlushHook(fn) { flushHook = fn; }

// Call directly from a click/tap handler.
export function connectAccount({ email = '', selectAccount = false, purpose = 'connect' } = {}) {
  if (!clientId()) {
    toast('Google sign-in is not set up yet. Add your Client ID in Settings.');
    emit('open-settings', 'sync');
    return;
  }
  if (!navigator.onLine) { toast('You are offline. Connect to the internet to sign in.'); return; }
  if (signInMethod() === 'redirect') {
    Promise.resolve(flushHook()).finally(() => startRedirectSignIn({ email, selectAccount, purpose }));
    return;
  }
  requestTokenPopup({ email, selectAccount })
    .then(tok => finishConnect(tok, email, purpose))
    .catch(e => toast(e.message, { type: 'error', timeout: 9000 }));
}

async function finishConnect(tok, expected, purpose) {
  const allowNew = purpose === 'add' || registry().length === 0;
  const got = await acceptToken(tok, { allowNew, expected });
  if (expected && got !== expected) {
    toast(`You signed in as ${got}. Records stored in ${expected} still need that account.`, { type: 'error', timeout: 9000 });
  } else if (purpose === 'add') {
    toast(`Added ${got}. New records go to the first account that still has space.`, { timeout: 7000 });
  } else {
    toast(`Signed in as ${got}. Syncing…`);
  }
}

export async function handleRedirectResult(res) {
  // A silent renewal that Google could not complete: just show "Sign in to sync".
  if (res.error && res.purpose === 'renew') return;
  if (res.error) { toast(res.error, { type: 'error', timeout: 9000 }); return; }
  if (res.purpose === 'renew') {
    try { await acceptToken(res, { expected: res.email }); } catch { /* leave "Sign in to sync" */ }
    return;
  }
  try {
    await finishConnect(res, res.email, res.purpose);
  } catch (e) {
    toast(e.message, { type: 'error', timeout: 9000 });
  }
}
