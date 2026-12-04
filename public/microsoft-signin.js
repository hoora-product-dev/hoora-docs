/**
 * Microsoft sign-in that never touches the supabase.co address, so it also works on networks
 * that block it (some Indian providers do, at DNS level).
 *
 *   1. The browser goes to Microsoft (authorization code + PKCE, no secret) and comes back to
 *      release.hoora.in/login, registered in Entra as a single-page-application address.
 *   2. The browser trades the code for Microsoft's ID token at login.microsoftonline.com.
 *   3. Supabase turns that ID token into a session (grant_type=id_token, provider azure),
 *      reached through release.hoora.in/sb. It is the same Microsoft app registration Supabase
 *      already uses, so everyone lands in their existing account.
 */
const STORE = 'hoora-ms-signin';
const SCOPES = 'openid profile email https://graph.microsoft.com/User.Read';

const base64url = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
const random = (size = 32) => base64url(crypto.getRandomValues(new Uint8Array(size)));
const sha256 = (text) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
const hex = (bytes) =>
  [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');

/** Only where Entra knows the return address; elsewhere the Supabase sign-in is used. */
export const directSignInAvailable = (config) =>
  Boolean(config.microsoftClientId && config.microsoftTenantId) &&
  location.origin === 'https://release.hoora.in';

const redirectUri = () => `${location.origin}/login`;

export async function startDirectSignIn(config) {
  const verifier = random(48);
  const state = random(24);
  const nonce = random(24);
  sessionStorage.setItem(STORE, JSON.stringify({ state, verifier, nonce, at: Date.now() }));
  const query = new URLSearchParams({
    client_id: config.microsoftClientId,
    response_type: 'code',
    response_mode: 'query',
    redirect_uri: redirectUri(),
    scope: SCOPES,
    state,
    // Microsoft puts the nonce in the ID token as given; Supabase checks it equals sha256(nonce).
    nonce: hex(await sha256(nonce)),
    code_challenge: base64url(await sha256(verifier)),
    code_challenge_method: 'S256',
    prompt: 'select_account',
  });
  location.assign(
    `https://login.microsoftonline.com/${encodeURIComponent(config.microsoftTenantId)}/oauth2/v2.0/authorize?${query}`,
  );
}

/** This page load is Microsoft returning from startDirectSignIn. */
export function isDirectReturn(params) {
  if (!params.has('state') || !(params.has('code') || params.has('error'))) return false;
  try {
    return JSON.parse(sessionStorage.getItem(STORE) || 'null')?.state === params.get('state');
  } catch {
    return false;
  }
}

/** Returns { session, providerToken }; throws a readable error. */
export async function completeDirectSignIn(params, config) {
  let saved = null;
  try {
    saved = JSON.parse(sessionStorage.getItem(STORE) || 'null');
  } finally {
    sessionStorage.removeItem(STORE);
  }
  if (!saved || saved.state !== params.get('state') || Date.now() - saved.at > 15 * 60e3)
    throw new Error('That sign-in link has expired. Please sign in again.');
  if (params.has('error'))
    throw new Error(
      params.get('error_description')?.split('\n')[0] || 'Microsoft sign-in was cancelled.',
    );
  // 2. Code → Microsoft tokens (single-page-application flow: PKCE, no secret).
  const tokenResponse = await fetch(
    `https://login.microsoftonline.com/${encodeURIComponent(config.microsoftTenantId)}/oauth2/v2.0/token`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: config.microsoftClientId,
        grant_type: 'authorization_code',
        code: params.get('code'),
        redirect_uri: redirectUri(),
        code_verifier: saved.verifier,
        scope: SCOPES,
      }),
      signal: AbortSignal.timeout(20000),
    },
  );
  const microsoft = await tokenResponse.json().catch(() => ({}));
  if (!tokenResponse.ok || !microsoft.id_token)
    throw new Error(
      microsoft.error_description?.split('\n')[0] || 'Microsoft could not complete the sign-in.',
    );
  // 3. Microsoft ID token → Supabase session, through release.hoora.in/sb.
  const supabaseResponse = await fetch(`${config.url}/auth/v1/token?grant_type=id_token`, {
    method: 'POST',
    headers: { apikey: config.key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: 'azure', id_token: microsoft.id_token, nonce: saved.nonce }),
    signal: AbortSignal.timeout(20000),
  });
  const session = await supabaseResponse.json().catch(() => ({}));
  if (!supabaseResponse.ok || !session.access_token)
    throw new Error(session.msg || session.error_description || 'Sign-in could not be completed.');
  return {
    session: {
      ...session,
      expires_at: Math.floor(Date.now() / 1000) + (session.expires_in || 3600),
    },
    providerToken: microsoft.access_token,
  };
}
