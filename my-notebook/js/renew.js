// Keeps the Google sign-in going, so the app doesn't ask every hour.
//
// Google gives a browser app like this one access that lasts about an hour.
// Before it runs out (or once it has), the app asks Google for a new one
// "silently": no account list, no buttons. Google only shows its sign-in page
// again when its own approval has run out – about once a week while the
// Google project is in "Testing" – or when you have signed out of Google.
//
//  - Pop-up sign-in (Windows, Android, Safari tab): on your next tap in the
//    app, a Google window opens and closes by itself (browsers only allow a
//    pop-up straight after a tap).
//  - Redirect sign-in (iPad home-screen app): when you open or return to the
//    app, it goes to Google and straight back (the page reloads once).

import { state, clientId } from './store.js';
import { requestTokenPopup, startRedirectSignIn, signInMethod, loadGoogleScript } from './auth.js';
import { acceptToken, registry } from './sync.js';

const EARLY = 8 * 60 * 1000;          // renew when less than 8 minutes are left
const POPUP_GAP = 2 * 60 * 1000;      // don't try more than once every 2 minutes
const REDIRECT_GAP = 20 * 60 * 1000;  // or leave the page more than every 20 minutes
const KEY = 'nb-renew-at';

let busy = false;
let lastPopup = 0;
let flush = async () => {};
export function setRenewFlush(fn) { flush = fn; }

// Accounts on this device whose access has run out or will soon.
function needing() {
  return registry().filter(e => {
    const a = state.accounts[e];
    return a && !a.signedOut && (!a.token || a.exp - Date.now() < EARLY);
  });
}

function ready() {
  return clientId() && navigator.onLine && !window.NOTEBOOK_CONFIG?.testMode;
}

// Call from a tap or click (pointerdown).
export function renewOnTap() {
  if (busy || !ready() || signInMethod() !== 'popup') return;
  const list = needing();
  if (!list.length || Date.now() - lastPopup < POPUP_GAP) return;
  if (!window.google?.accounts?.oauth2) { loadGoogleScript().catch(() => {}); return; }
  lastPopup = Date.now();
  busy = true;
  const email = list[0];
  requestTokenPopup({ email, silent: true })
    .then(tok => acceptToken(tok, { expected: email }))
    .catch(() => { /* Google needs you: "Sign in to sync" stays */ })
    .finally(() => { busy = false; });
}

// Call when the app starts or comes back to the screen.
export async function renewOnResume() {
  if (!ready() || signInMethod() !== 'redirect') return;
  const list = needing().filter(e => !state.accounts[e].token || state.accounts[e].exp < Date.now() + 60000);
  if (!list.length) return;
  const last = Number(localStorage.getItem(KEY) || 0);
  if (Date.now() - last < REDIRECT_GAP) return;
  localStorage.setItem(KEY, String(Date.now()));
  try { await flush(); } catch { /* ignore */ }
  startRedirectSignIn({ email: list[0], purpose: 'renew', silent: true });
}
