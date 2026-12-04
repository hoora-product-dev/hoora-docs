import { createPublicKey, createVerify } from 'node:crypto';
import { welcomeCard } from './teams.js';

// Writing to the bot brings the welcome back at most once a week; in between it stays quiet.
const WELCOME_AGAIN = 7 * 24 * 3600e3;
// The bot's secret key (Teams Developer Portal, Hoora Releases bot, Client secrets) stops
// working on this day. Renew it before then, put the new one in Vercel as TEAMS_BOT_SECRET,
// and change this date; Hoora Releases reminds Harsh and Rahul 14 and 3 days before.
export const BOT_KEY_EXPIRES = '2028-11-26';
const KEY_KEEPERS = ['harsh@hoora.me', 'rahul@hoora.me'];
// Release notes are for Hoora staff: work addresses only.
export const WORK_DOMAIN = 'hoora.me';
export const isWorkEmail = (email) =>
  String(email || '')
    .toLowerCase()
    .endsWith('@' + WORK_DOMAIN);

/**
 * Hoora Releases, the bot in Microsoft Teams. It checks that a request really
 * comes from Teams (the Bot Framework signs every one), remembers each person's one-to-one
 * chat when they add the bot, and posts release cards into those chats.
 * Settings (server only): TEAMS_BOT_ID and TEAMS_BOT_SECRET from Teams Developer Portal,
 * and MICROSOFT_TENANT_ID, the Hoora organization in Microsoft.
 */

const OPENID = 'https://login.botframework.com/v1/.well-known/openidconfiguration';
const ISSUER = 'https://api.botframework.com';
const SCOPE = 'https://api.botframework.com/.default';
// Bot Framework allows five minutes of clock difference.
const SKEW = 300;

export const botReady = () => Boolean(process.env.TEAMS_BOT_ID && process.env.TEAMS_BOT_SECRET);
const fail = (status, message) => Object.assign(new Error(message), { status });

async function getJson(url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(15000) });
  const data = await response.json().catch(() => null);
  if (!response.ok)
    throw fail(response.status, data?.error?.message || data?.message || 'Teams request failed.');
  return data;
}

// Bot Framework signing keys, refreshed at least once a day.
let signing = { at: 0, keys: [] };
async function signingKeys() {
  if (signing.keys.length && Date.now() - signing.at < 12 * 3600e3) return signing.keys;
  const { jwks_uri } = await getJson(OPENID);
  const { keys } = await getJson(jwks_uri);
  signing = { at: Date.now(), keys };
  return keys;
}

const decode = (part) => Buffer.from(part, 'base64url');

/**
 * Checks the Bot Framework token on a request from Teams: signed by a current Bot Framework
 * key that is endorsed for the request's channel, issued for this bot, in date, and for the
 * same service address as the request. Throws with status 401 or 403 when it is not genuine.
 */
export async function verifyTeamsRequest(authorization, activity) {
  const token = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/.exec(authorization || '')?.[1];
  if (!token) throw fail(401, 'Missing token.');
  const [head, body, signature] = token.split('.');
  let header, claims;
  try {
    header = JSON.parse(decode(head));
    claims = JSON.parse(decode(body));
  } catch {
    throw fail(401, 'Malformed token.');
  }
  if (header.alg !== 'RS256') throw fail(401, 'Unexpected token algorithm.');
  const key = (await signingKeys()).find((item) => item.kid === header.kid);
  if (!key) throw fail(401, 'Unknown signing key.');
  const publicKey = createPublicKey({ key: { kty: key.kty, n: key.n, e: key.e }, format: 'jwk' });
  if (!createVerify('RSA-SHA256').update(`${head}.${body}`).verify(publicKey, decode(signature)))
    throw fail(401, 'Invalid token signature.');
  const now = Date.now() / 1000;
  if (claims.iss !== ISSUER) throw fail(401, 'Unexpected token issuer.');
  if (claims.aud !== process.env.TEAMS_BOT_ID) throw fail(401, 'Token is for another bot.');
  if (!(claims.exp > now - SKEW) || (claims.nbf && claims.nbf > now + SKEW))
    throw fail(401, 'Token has expired.');
  // Bot Framework names the claim "serviceurl", all lowercase.
  const address = (url) => String(url || '').replace(/\/+$/, '');
  if (!activity?.serviceUrl || address(claims.serviceurl) !== address(activity.serviceUrl))
    throw fail(401, 'Token is for another service address.');
  if (activity.channelId !== 'msteams' || !(key.endorsements || []).includes('msteams'))
    throw fail(403, 'Only Microsoft Teams is accepted.');
}

// Teams service addresses: replies only ever go to Microsoft's own hosts.
export function serviceAddress(url) {
  const address = new URL(url);
  if (
    address.protocol !== 'https:' ||
    !/(^|\.)(trafficmanager\.net|botframework\.com|teams\.microsoft\.com)$/.test(address.hostname)
  )
    throw fail(400, 'Unexpected Teams service address.');
  return address.href.replace(/\/?$/, '/');
}

// Access tokens for sending, per sign-in authority. A bot made in Teams Developer Portal signs
// in either through the Hoora organization or through Bot Framework; the one that Teams
// accepts is remembered.
const tokens = new Map();
let authorities = null;
async function accessToken(authority) {
  const cached = tokens.get(authority);
  if (cached && Date.now() < cached.until) return cached.value;
  const data = await getJson(`https://login.microsoftonline.com/${authority}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: process.env.TEAMS_BOT_ID,
      client_secret: process.env.TEAMS_BOT_SECRET,
      scope: SCOPE,
    }),
  });
  tokens.set(authority, {
    value: data.access_token,
    until: Date.now() + (data.expires_in - 300) * 1000,
  });
  return data.access_token;
}

async function connector(url, options = {}) {
  authorities ||= [process.env.MICROSOFT_TENANT_ID, 'botframework.com'].filter(Boolean);
  let lastError;
  for (const authority of [...authorities]) {
    try {
      const data = await getJson(url, {
        ...options,
        headers: {
          ...options.headers,
          'Content-Type': 'application/json',
          Authorization: `Bearer ${await accessToken(authority)}`,
        },
      });
      authorities = [authority, ...authorities.filter((item) => item !== authority)];
      return data;
    } catch (error) {
      lastError = error;
      if (error.status !== 401) throw error;
    }
  }
  throw lastError;
}

/** Posts a message into a one-to-one chat with the bot. */
export function sendToChat(chat, activity) {
  return connector(
    `${serviceAddress(chat.service_url)}v3/conversations/${encodeURIComponent(chat.conversation_id)}/activities`,
    { method: 'POST', body: JSON.stringify(activity) },
  );
}

/** Teams no longer knows a saved chat ("Conversation not found", e.g. after a reset). */
export const chatLost = (error) =>
  error?.status === 404 || /conversation\s*not\s*found/i.test(error?.message || '');

/**
 * Opens the person's one-to-one chat with Hoora Releases again (Bot Framework "create
 * conversation", addressed by their Microsoft Entra object ID) and returns its new ID. Teams
 * refuses (403) only when the app is not installed for the person.
 */
export async function reopenChat(chat) {
  const data = await connector(`${serviceAddress(chat.service_url)}v3/conversations`, {
    method: 'POST',
    body: JSON.stringify({
      bot: { id: `28:${process.env.TEAMS_BOT_ID}` },
      members: [{ id: chat.user_id }],
      channelData: { tenant: { id: chat.tenant_id || process.env.MICROSOFT_TENANT_ID } },
      isGroup: false,
    }),
  });
  if (!data?.id) throw fail(502, 'Teams did not open the chat.');
  return data.id;
}

/** A release card as a Teams message, with the line Teams shows in its notification. */
// alert: Teams also lists the message in the person's Activity feed (the bell), with a pop-up.
export const cardMessage = (card, summary) => ({
  type: 'message',
  summary,
  attachments: [{ contentType: 'application/vnd.microsoft.card.adaptive', content: card }],
  channelData: { notification: { alert: true } },
});

const added = (activity) =>
  (activity.type === 'installationUpdate' && activity.action === 'add') ||
  (activity.type === 'conversationUpdate' &&
    (activity.membersAdded || []).some((member) => member.id === activity.recipient?.id));
const removed = (activity) =>
  (activity.type === 'installationUpdate' && activity.action === 'remove') ||
  (activity.type === 'conversationUpdate' &&
    (activity.membersRemoved || []).some((member) => member.id === activity.recipient?.id));

/**
 * The welcome card, sent into one remembered chat; the date is noted so it is not repeated.
 * A welcome that does not get through stays undated, and the hourly job tries it again.
 */
export async function sendWelcome(chat, call) {
  await sendToChat(chat, cardMessage(welcomeCard(chat.name), 'Welcome to Hoora Releases'));
  await call(`/rest/v1/docs_teams_chats?user_id=eq.${encodeURIComponent(chat.user_id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ welcomed_at: new Date().toISOString() }),
  });
}

/** Welcomes everyone who has Hoora Releases but no welcome yet, up to 100 at a time. */
export async function welcomeWaiting(call) {
  const waiting = (
    await call(
      '/rest/v1/docs_teams_chats?removed_at=is.null&welcomed_at=is.null&select=*&limit=100',
    )
  ).filter((chat) => isWorkEmail(chat.email));
  let welcomed = 0;
  const welcome = async (chat) => {
    // Taken over first, so two runs never welcome the same person.
    const row = `/rest/v1/docs_teams_chats?user_id=eq.${encodeURIComponent(chat.user_id)}`;
    const [mine] = await call(`${row}&welcomed_at=is.null`, {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({ welcomed_at: new Date().toISOString() }),
    });
    if (!mine) return;
    try {
      await sendToChat(chat, cardMessage(welcomeCard(chat.name), 'Welcome to Hoora Releases'));
      welcomed++;
    } catch (error) {
      console.error('Teams welcome failed:', chat.email, error.message);
      await call(row, { method: 'PATCH', body: JSON.stringify({ welcomed_at: null }) });
    }
  };
  for (let i = 0; i < waiting.length; i += 8)
    await Promise.all(waiting.slice(i, i + 8).map((chat) => welcome(chat).catch(() => {})));
  return welcomed;
}

/**
 * Reminds Harsh and Rahul in Teams that the bot's secret key runs out, 14 and 3 days before.
 * Run once a day.
 */
export async function keyReminder(call, today = new Date()) {
  const days = Math.round((new Date(BOT_KEY_EXPIRES + 'T00:00:00Z') - today) / (24 * 3600e3));
  if (days !== 14 && days !== 3) return 0;
  const chats = await call(
    `/rest/v1/docs_teams_chats?removed_at=is.null&email=in.(${KEY_KEEPERS.join(',')})&select=*`,
  );
  const date = new Date(BOT_KEY_EXPIRES).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  for (const chat of chats)
    await sendToChat(chat, {
      type: 'message',
      text: `Reminder: the Hoora Releases bot key stops working on ${date} (in ${days} days). After that, no Teams messages go out. To renew (2 minutes): Teams Developer Portal → Tools → Bot management → Hoora Releases → Client secrets → Add a client secret. Then put the new value in Vercel (hoora-docs → Settings → Environment Variables → TEAMS_BOT_SECRET) and redeploy.`,
    }).catch((error) => console.error('Teams key reminder failed:', chat.email, error.message));
  return chats.length;
}

/**
 * Handles a verified request from Teams. When someone adds Hoora Releases, or writes to it,
 * it remembers their one-to-one chat (with their work email, from Teams) and welcomes them:
 * once when they add it, and at most once a week when they write to it. When they remove it,
 * it stops sending to them. What people write is never stored.
 */
export async function handleActivity(activity, call) {
  const tenant = activity.channelData?.tenant?.id || activity.conversation?.tenantId;
  if (!tenant || tenant !== process.env.MICROSOFT_TENANT_ID)
    throw fail(403, 'Only the Hoora organization is accepted.');
  if (activity.conversation?.conversationType !== 'personal') return 'ignored';
  const userId = activity.from?.aadObjectId;
  if (!userId || !/^[0-9a-f-]{36}$/i.test(userId)) return 'ignored';
  const filter = `user_id=eq.${encodeURIComponent(userId)}`;
  if (removed(activity)) {
    await call(`/rest/v1/docs_teams_chats?${filter}`, {
      method: 'PATCH',
      // Adding it again later brings a new welcome.
      body: JSON.stringify({ removed_at: new Date().toISOString(), welcomed_at: null }),
    });
    return 'removed';
  }
  const message = activity.type === 'message';
  if (!added(activity) && !message) return 'ignored';
  const serviceUrl = serviceAddress(activity.serviceUrl);
  const [before] = await call(`/rest/v1/docs_teams_chats?${filter}&select=removed_at,welcomed_at`);
  const fresh = !before || Boolean(before.removed_at);
  const member = await connector(
    `${serviceUrl}v3/conversations/${encodeURIComponent(activity.conversation.id)}/members/${encodeURIComponent(activity.from.id)}`,
  );
  const email = String(member.email || member.userPrincipalName || '').toLowerCase();
  // Hoora staff only: guests (outlook.com and other outside addresses) are not registered,
  // welcomed or sent release notes.
  if (!isWorkEmail(email)) return 'not staff';
  const now = new Date().toISOString();
  const chat = {
    user_id: userId,
    email,
    name: member.name || activity.from.name || null,
    conversation_id: activity.conversation.id,
    service_url: serviceUrl,
    tenant_id: tenant,
    // The install date sets a person's place in a send; writing to the bot keeps it.
    ...(fresh ? { installed_at: now } : {}),
    removed_at: null,
    updated_at: now,
  };
  await call('/rest/v1/docs_teams_chats?on_conflict=user_id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify(chat),
  });
  // Teams sends two events at the same moment when the bot is added, so the welcome is claimed
  // in the database first: only one request can take it, and only that one sends it. An install
  // welcomes someone not yet welcomed; writing to the bot, someone last welcomed a week ago.
  const weekAgo = new Date(Date.now() - WELCOME_AGAIN).toISOString();
  const due = message
    ? `or=(welcomed_at.is.null,welcomed_at.lt.${weekAgo})`
    : 'welcomed_at=is.null';
  const [claimed] = await call(`/rest/v1/docs_teams_chats?${filter}&${due}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ welcomed_at: new Date().toISOString() }),
  });
  if (claimed)
    try {
      await sendToChat(chat, cardMessage(welcomeCard(chat.name), 'Welcome to Hoora Releases'));
    } catch (error) {
      // Not delivered: hand it back (the hourly job retries an install welcome).
      await call(`/rest/v1/docs_teams_chats?${filter}`, {
        method: 'PATCH',
        body: JSON.stringify({ welcomed_at: fresh ? null : before?.welcomed_at || null }),
      });
      throw error;
    }
  return message ? 'remembered' : 'added';
}

/** For tests: forget cached keys and tokens. */
export function resetTeamsBot() {
  signing = { at: 0, keys: [] };
  tokens.clear();
  authorities = null;
}

/**
 * The address Teams calls for the Hoora Releases bot, https://release.hoora.in/api/teams (set
 * in Teams Developer Portal). vercel.json routes it to the notifications function, as the
 * Hobby plan allows 12 server functions. Only requests signed by Microsoft for this bot, from
 * the Hoora organization, are accepted.
 */
export async function teamsEndpoint(req, res, call) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!botReady()) return res.status(503).json({ error: 'The Teams bot is not set up.' });
  try {
    const activity = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
    await verifyTeamsRequest(req.headers?.authorization, activity);
    return res.status(200).json({ result: await handleActivity(activity, call()) });
  } catch (error) {
    // Every refusal is logged, so a call Teams makes that is turned away is seen at once.
    console[!error.status || error.status >= 500 ? 'error' : 'warn']('Teams bot:', error.message);
    return res.status(error.status || 500).json({ error: error.message });
  }
}
