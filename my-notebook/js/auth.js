// Google sign-in. Two ways to get a Drive access token:
//  - popup (Windows, Android, iPad in Safari): Google's sign-in window opens and closes
//  - redirect (iPad home-screen app): the app goes to Google's page and comes back
// Tokens last about an hour; renew.js gets a new one without asking (silent
// sign-in). Google only asks again when its own approval runs out.

import { state, clientId } from './store.js';
import { isIOS, isStandalone, uid } from './util.js';

export const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const REDIRECT_KEY = 'nb-oauth-pending';
let gisPromise = null;

export function loadGoogleScript() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (window.NOTEBOOK_CONFIG?.testMode) return Promise.resolve();
  if (!gisPromise) {
    gisPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => { gisPromise = null; reject(new Error('Could not load Google sign-in. Check your internet connection.')); };
      document.head.append(s);
    });
  }
  return gisPromise;
}

export function signInMethod() {
  const p = state.prefs.signIn || 'auto';
  if (p === 'popup' || p === 'redirect') return p;
  return isIOS() && isStandalone() ? 'redirect' : 'popup';
}

export function appBaseUrl() {
  return location.origin + location.pathname.replace(/index\.html$/, '');
}

// Must be called directly inside a click/tap handler (browsers block pop-ups otherwise).
export function requestTokenPopup({ email = '', selectAccount = false, silent = false } = {}) {
  const cfg = window.NOTEBOOK_CONFIG || {};
  if (cfg.testMode) {
    // Used only by automated tests.
    const e = email || window.__nextTestEmail || 'test@example.com';
    return Promise.resolve({ token: 'test:' + e, expiresIn: 3600 });
  }
  if (!window.google?.accounts?.oauth2) {
    loadGoogleScript();
    return Promise.reject(new Error('Google sign-in is still loading. Please tap again in a moment.'));
  }
  return new Promise((resolve, reject) => {
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId(),
      scope: SCOPE,
      login_hint: email || undefined,
      prompt: silent ? 'none' : selectAccount ? 'select_account' : '',
      callback: r => {
        if (r.error) reject(new Error(r.error_description || r.error));
        else resolve({ token: r.access_token, expiresIn: Number(r.expires_in) || 3599 });
      },
      error_callback: e => {
        const t = e?.type;
        if (t === 'popup_closed') reject(new Error('The Google sign-in window was closed before finishing.'));
        else if (t === 'popup_failed_to_open') reject(new Error('The Google sign-in window was blocked. Allow pop-ups for this site, or switch sign-in method to "Redirect" in Settings.'));
        else reject(new Error(e?.message || 'Google sign-in failed.'));
      }
    });
    client.requestAccessToken();
  });
}

export function startRedirectSignIn({ email = '', selectAccount = false, purpose = 'connect', silent = false } = {}) {
  const st = uid('st');
  localStorage.setItem(REDIRECT_KEY, JSON.stringify({ state: st, email, purpose, t: Date.now() }));
  const p = new URLSearchParams({
    client_id: clientId(),
    redirect_uri: appBaseUrl(),
    response_type: 'token',
    scope: SCOPE,
    include_granted_scopes: 'true',
    state: st
  });
  if (silent) p.set('prompt', 'none');
  else if (selectAccount) p.set('prompt', 'select_account');
  if (email) p.set('login_hint', email);
  location.href = 'https://accounts.google.com/o/oauth2/v2/auth?' + p.toString();
}

// Called at start-up: picks up the token if we just came back from Google.
export function consumeRedirectResult() {
  const hash = location.hash || '';
  if (!/access_token=|error=/.test(hash)) return null;
  const p = new URLSearchParams(hash.slice(1));
  history.replaceState(null, '', location.pathname + location.search);
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(REDIRECT_KEY) || 'null'); } catch { /* ignore */ }
  localStorage.removeItem(REDIRECT_KEY);
  if (!saved || p.get('state') !== saved.state) return { error: 'The Google sign-in reply did not match this app. Please try again.' };
  if (p.get('error')) return { error: p.get('error') === 'access_denied' ? 'Google access was not allowed.' : p.get('error'), purpose: saved.purpose, email: saved.email };
  return { token: p.get('access_token'), expiresIn: Number(p.get('expires_in')) || 3599, email: saved.email, purpose: saved.purpose };
}

export function tokenValid(email) {
  const a = state.accounts[email];
  return !!(a && a.token && a.exp > Date.now() + 30000);
}

export function tokenFor(email) {
  return tokenValid(email) ? state.accounts[email].token : null;
}
