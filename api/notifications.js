import { serverClient, requireMember } from '../server/supabase.js';
import { announcement, highlightSections } from '../server/email.js';
import { releaseHighlights } from '../server/highlights.js';
import {
  releaseSigners,
  teamsCard,
  teamsPayload,
  teamsPreview,
  SENDER,
  FLOW_RECIPIENT,
} from '../server/teams.js';
import { waitUntil } from '@vercel/functions';
import {
  botReady,
  cardMessage,
  chatLost,
  reopenChat,
  sendToChat,
  isWorkEmail,
  teamsEndpoint,
  welcomeWaiting,
} from '../server/teams-bot.js';

export const maxDuration = 60;

// A Power Automate flow that posts the card as the Workflows bot, to Rahul only: a way to see
// the card in Teams on a local copy, before the Hoora Releases bot is in Teams. Its address
// works like a password, so it lives only in the server's environment.
const teamsHook = () => {
  const hook = process.env.TEAMS_WORKFLOW_URL || '';
  return /^https:\/\/[^/]+\.(logic\.azure\.com|powerplatform\.com)(:\d+)?\//.test(hook) ? hook : '';
};
// How Teams messages go out: from the Hoora Releases bot, or through the test flow when a
// local copy is set to TEAMS_DELIVERY=workflow (or has no bot).
const teamsMode = () => {
  if (process.env.TEAMS_DELIVERY === 'workflow' && teamsHook()) return 'flow';
  if (botReady()) return 'bot';
  return teamsHook() ? 'flow' : null;
};
const TEST_LIMIT = 10;
const DAY = 24 * 3600e3;

// Administrators and managers of the Product Team send releases on Teams.
async function canSendTeams(call, member) {
  if (member.role === 'admin') return true;
  return (
    (await call('/rest/v1/rpc/docs_can_send_teams', {
      method: 'POST',
      body: JSON.stringify({ member: member.id }),
    })) === true
  );
}

// Who published the release and who wrote each part of it, with their work email from their
// Hoora Releases account: [{ name, email }], publisher first. Someone without an account keeps
// their name only.
async function releaseWriters(call, page) {
  const names = [
    ...new Set(
      (page.release_snapshot?.entries || [])
        .map((entry) => String(entry.author || '').trim())
        .filter(Boolean),
    ),
  ];
  const quoted = names.map((name) => `"${name.replace(/["\\]/g, '\\$&')}"`).join(',');
  const members = [
    ...(page.published_by
      ? await call(
          `/rest/v1/docs_members?id=eq.${encodeURIComponent(page.published_by)}&select=id,name,email`,
        )
      : []),
    ...(names.length
      ? await call(
          `/rest/v1/docs_members?name=in.(${encodeURIComponent(quoted)})&select=id,name,email`,
        )
      : []),
  ];
  const person = (member, name) => ({
    name: member?.name || name,
    email: member?.email ? String(member.email).toLowerCase() : undefined,
  });
  const publisher = members.find((member) => member.id === page.published_by);
  return [
    ...(publisher || page.published_by_name ? [person(publisher, page.published_by_name)] : []),
    ...names.map((name) =>
      person(
        members.find((member) => member.name?.trim().toLowerCase() === name.toLowerCase()),
        name,
      ),
    ),
  ].filter((writer) => writer.name);
}

const SITE = 'https://release.hoora.in';
const HOUR = 3600e3;
const sendRow = (id) => `/rest/v1/docs_teams_sends?page_id=eq.${id}`;
const patch = (call, path, body, headers) =>
  call(path, { method: 'PATCH', headers, body: JSON.stringify(body) });

// Everyone who has Hoora Releases in Teams, always in the same order, so a send that is cut
// off carries on where it stopped. since: only the people who had it when the send started.
// Hoora staff only (work addresses), checked again here so nothing reaches a guest.
const activeChats = async (call, since) =>
  (
    await call(
      `/rest/v1/docs_teams_chats?removed_at=is.null${since ? `&installed_at=lte.${encodeURIComponent(since)}` : ''}&select=user_id,email,conversation_id,service_url,tenant_id&order=user_id.asc`,
    )
  ).filter((chat) => isWorkEmail(chat.email));

// One message from Hoora Releases. Teams may ask to slow down; it is then tried once more.
// If Teams has lost the person's chat, the chat is opened again, saved, and the message resent,
// so a reset chat never stops release notes from arriving.
const deliver = (chat, card, summary, call) =>
  sendToChat(chat, cardMessage(card, summary)).catch(async (error) => {
    if (error.status === 429) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      return sendToChat(chat, cardMessage(card, summary));
    }
    if (!chatLost(error)) throw error;
    const conversationId = await reopenChat(chat);
    const fresh = { ...chat, conversation_id: conversationId };
    if (call)
      await call(`/rest/v1/docs_teams_chats?user_id=eq.${encodeURIComponent(chat.user_id)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          conversation_id: conversationId,
          updated_at: new Date().toISOString(),
        }),
      });
    return sendToChat(fresh, cardMessage(card, summary));
  });

// Sends to each chat, eight at a time. after(count, missed) runs after every group of eight,
// with the people it could not reach. Returns everyone it could not reach.
async function deliverAll(chats, card, summary, after = async () => {}, call = null) {
  const failed = [];
  for (let i = 0; i < chats.length; i += 8) {
    const group = chats.slice(i, i + 8);
    const missed = (
      await Promise.all(
        group.map((chat) =>
          deliver(chat, card, summary, call).then(
            () => null,
            (error) => {
              console.error('Teams send failed:', chat.email, error.message);
              return chat.user_id;
            },
          ),
        ),
      )
    ).filter(Boolean);
    failed.push(...missed);
    await after(group.length, missed);
  }
  return failed;
}

// Work that carries on after the reply, so the sender can close the page. Tests wait for it.
let running = Promise.resolve();
export const teamsBackground = () => running;
function inBackground(task) {
  const work = task().catch((error) => console.error('Teams background:', error.message));
  running = running.then(() => work);
  waitUntil(work);
}

// A release as the email and the Teams card, the same wherever it is sent from.
async function releaseMessage(call, page, origin = SITE) {
  // Short written highlights, cached per published version of the release.
  const highlights = await releaseHighlights(
    `${page.id}:${page.updated_at || page.published_at || ''}`,
    highlightSections(page),
  );
  return {
    email: announcement(page, origin, highlights),
    card: teamsCard(page, highlights, releaseSigners(page, await releaseWriters(call, page))),
  };
}

/**
 * Sends a claimed release to everyone, from where it stopped, saving how far it got after
 * every eight people. The people it could not reach get one more try an hour later.
 */
async function runSend(call, page) {
  const { email, card } = await releaseMessage(call, page);
  const [row] = await call(sendRow(page.id) + '&select=started_at,progress,delivered,failed_ids');
  const chats = await activeChats(call, row.started_at);
  let done = row.progress || 0,
    delivered = row.delivered || 0;
  const failedIds = [...(row.failed_ids || [])];
  await deliverAll(
    chats.slice(done),
    card,
    email.subject,
    async (count, missed) => {
      done += count;
      delivered += count - missed.length;
      failedIds.push(...missed);
      await patch(call, sendRow(page.id), {
        progress: done,
        delivered,
        failed: failedIds.length,
        failed_ids: failedIds.length ? failedIds : null,
        sending_since: new Date().toISOString(),
      });
    },
    call,
  );
  if (!delivered) {
    // Nothing reached Teams: the release can be sent again straight away.
    await patch(call, sendRow(page.id), {
      sending_since: null,
      started_at: null,
      progress: null,
      total: null,
      delivered: null,
      failed: null,
      failed_ids: null,
    });
    throw new Error('Teams did not accept the message.');
  }
  const now = Date.now();
  await patch(call, sendRow(page.id), {
    sent_at: new Date(now).toISOString(),
    sending_since: null,
    progress: null,
    total: done,
    delivered,
    failed: failedIds.length,
    failed_ids: failedIds.length ? failedIds : null,
    retry_at: failedIds.length ? new Date(now + HOUR).toISOString() : null,
  });
}

/** Claims a release's send to everyone, or explains why it cannot be sent now. */
async function claimTeamsSend(call, page) {
  const claim = await call('/rest/v1/rpc/docs_teams_claim', {
    method: 'POST',
    body: JSON.stringify({ target: page.id }),
  });
  if (!claim?.ok)
    throw tooSoon(
      claim?.sending
        ? 'This release is being sent on Teams right now.'
        : `Already sent on Teams${claim?.sent_by_name ? ' by ' + claim.sent_by_name.replace(/\s+/g, ' ') : ''} at ${when(claim?.sent_at)}. It can be sent again after ${when(claim?.next_at)}.`,
    );
  return claim;
}

const releaseById = async (call, id) =>
  (await call(`/rest/v1/docs_published?id=eq.${id}&select=*`))[0];

/**
 * Teams work that is due, run every hour: a send that was cut off carries on, the people a send
 * could not reach get their one retry, and welcomes that did not get through are sent. Each
 * piece is taken over in the database first, so two runs never do the same work.
 */
export async function teamsDue(call) {
  const done = { resumed: 0, retried: 0, welcomed: 0 };
  const stale = new Date(Date.now() - 5 * 60e3).toISOString();
  for (const { page_id } of await call(
    `/rest/v1/docs_teams_sends?progress=not.is.null&sending_since=lt.${stale}&select=page_id`,
  )) {
    const [mine] = await patch(
      call,
      `${sendRow(page_id)}&progress=not.is.null&sending_since=lt.${stale}`,
      { sending_since: new Date().toISOString() },
      { Prefer: 'return=representation' },
    );
    const page = mine && (await releaseById(call, page_id));
    if (!page) continue;
    await runSend(call, page).catch((error) => console.error('Teams resume:', error.message));
    done.resumed++;
  }
  const now = new Date().toISOString();
  for (const { page_id } of await call(
    `/rest/v1/docs_teams_sends?retry_at=lte.${now}&select=page_id`,
  )) {
    const [mine] = await patch(
      call,
      `${sendRow(page_id)}&retry_at=lte.${now}`,
      { retry_at: null },
      { Prefer: 'return=representation' },
    );
    const page = mine?.failed_ids?.length && (await releaseById(call, page_id));
    if (!page) continue;
    const chats = (await activeChats(call)).filter((chat) =>
      mine.failed_ids.includes(chat.user_id),
    );
    const { email, card } = await releaseMessage(call, page);
    const reached =
      chats.length - (await deliverAll(chats, card, email.subject, undefined, call)).length;
    // One retry only: whoever it still misses gets the next release.
    await patch(call, sendRow(page_id), {
      delivered: (mine.delivered || 0) + reached,
      failed: mine.failed_ids.length - reached,
      failed_ids: null,
    });
    done.retried += reached;
  }
  done.welcomed = await welcomeWaiting(call);
  return done;
}

// The test flow: posts the card as the Workflows bot, to Rahul only.
async function sendFromFlow(card) {
  const sent = await fetch(teamsHook(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(teamsPayload(card)),
    signal: AbortSignal.timeout(20000),
  });
  if (!sent.ok) throw new Error(`Teams did not accept the message (${sent.status}).`);
  return { sent: [FLOW_RECIPIENT], failed: [] };
}

// The release's send to everyone, kept for good: who sent it, when, how many it reached, and
// a send still running. next: while it blocks another send (24 hours). If it cannot be read,
// the button still shows; the send itself is always checked.
async function lastTeamsSend(call, id) {
  const [row] = await call(
    `${sendRow(id)}&select=sent_at,sent_by_name,total,progress,delivered,failed`,
  ).catch(() => []);
  const sending = row && row.progress !== null && row.progress !== undefined;
  if (!row?.sent_at && !sending) return null;
  const next = row.sent_at && new Date(new Date(row.sent_at).getTime() + DAY);
  return {
    at: row.sent_at,
    by: row.sent_by_name,
    next: next && next > new Date() ? next.toISOString() : null,
    total: row.total,
    delivered: row.delivered,
    failed: row.failed,
    sending: sending ? { done: row.progress, total: row.total } : null,
  };
}

// What the Teams buttons need: where messages go, and what is still allowed.
async function teamsStatus(call, member, page) {
  const mode = teamsMode();
  const [chats, tests] = await Promise.all([
    mode === 'bot' ? activeChats(call).catch(() => []) : [],
    call(
      `/rest/v1/docs_teams_tests?member_id=eq.${member.id}&sent_at=gt.${new Date(Date.now() - DAY).toISOString()}&select=id`,
    ).catch(() => []),
  ]);
  return {
    allowed: true,
    ready: Boolean(mode),
    sender: mode === 'flow' ? 'Workflows (test flow)' : SENDER,
    // Who "Send on Teams" reaches: everyone with Hoora Releases, or Rahul through the flow.
    everyone: mode === 'bot' ? { people: chats.length } : { only: FLOW_RECIPIENT },
    tests: { used: tests.length, limit: TEST_LIMIT },
    last: await lastTeamsSend(call, page.id),
  };
}

// "4:30 pm, 28 Nov" in India time.
const when = (value) =>
  value
    ? new Date(value).toLocaleString('en-IN', {
        hour: 'numeric',
        minute: '2-digit',
        day: 'numeric',
        month: 'short',
        timeZone: 'Asia/Kolkata',
      })
    : 'recently';
const tooSoon = (message) => Object.assign(new Error(message), { status: 429 });

// A test card says so at the top: it went to the sender only.
const testCard = (card) => ({
  ...card,
  body: [
    {
      type: 'TextBlock',
      text: 'Test message: only you received this.',
      size: 'Small',
      color: 'Attention',
      wrap: true,
    },
    ...card.body,
  ],
});

// Release announcements, for administrators and Product Team managers. The email is never
// sent from here: the page shows it to copy into Outlook. The Teams message is sent from here:
// as a test to the sender (10 a day each), or to everyone (once a day per release).
export default async function handler(req, res) {
  // Teams calling the Hoora Releases bot (/api/teams, routed here by vercel.json).
  if (req.query?.source === 'teams') return teamsEndpoint(req, res, serverClient);
  // The hourly job (Supabase cron): finishes Teams work that is already due. It takes no input
  // and only does what is due, once, so it needs no sign-in.
  if (req.query?.source === 'teams-due') {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    // Only the database scheduler holds this token (Supabase Vault, see
    // 202612070002_request_guards.sql); the database checks it.
    const token = /^Bearer (\S+)$/.exec(String(req.headers?.authorization || ''))?.[1] || '';
    const call = serverClient();
    const valid =
      token.length >= 32 &&
      (await call('/rest/v1/rpc/docs_teams_job_valid', {
        method: 'POST',
        body: JSON.stringify({ token }),
      }).catch(() => false));
    if (valid !== true) return res.status(401).json({ error: 'Scheduled job only.' });
    if (!botReady()) return res.status(200).json({ ok: true, skipped: true });
    inBackground(() => teamsDue(call));
    return res.status(202).json({ ok: true });
  }
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const call = serverClient(),
      { member } = await requireMember(req, call);
    const b = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
    if (!(await canSendTeams(call, member))) {
      // The release page asks quietly; the answer only hides the buttons.
      if (b.action === 'teams-status') return res.status(200).json({ allowed: false });
      return res.status(403).json({
        error: 'Only administrators and Product Team managers can announce releases.',
      });
    }
    if (!['preview', 'teams-send', 'teams-test', 'teams-status'].includes(b.action))
      throw new Error('Invalid action.');
    if (!/^[a-f0-9-]{36}$/i.test(b.id || '')) throw new Error('Invalid release.');
    const [page] = await call(`/rest/v1/docs_published?id=eq.${b.id}&select=*`);
    if (!page || page.kind !== 'release')
      throw new Error('Choose a published release to announce.');
    if (b.action === 'teams-status')
      return res.status(200).json(await teamsStatus(call, member, page));
    const mode = teamsMode();
    if (b.action === 'teams-send' && mode === 'bot') {
      const chats = await activeChats(call);
      if (!chats.length) throw new Error('Nobody has Hoora Releases in Teams yet.');
      // One successful send per release per 24 hours, whoever presses the button: claim the
      // send first, so two people pressing at once cannot both send.
      const claim = await claimTeamsSend(call, page);
      const now = new Date().toISOString();
      // Who it goes to is fixed now. The message (with its AI highlights) is built and sent in
      // the background, so Send answers at once and the sender can close the page; the release
      // page shows how far it got.
      await patch(call, sendRow(page.id), {
        sent_by: member.id,
        sent_by_name: member.name || member.email || null,
        started_at: now,
        total: chats.length,
        progress: 0,
        delivered: 0,
        failed: 0,
        failed_ids: null,
        retry_at: null,
        sending_since: now,
      });
      inBackground(() => runSend(call, page));
      return res.status(202).json({ sending: true, total: chats.length });
    }
    // Local previews point images and links at the local site; everything else uses production.
    const host = String(req.headers?.host || '');
    const origin = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)
      ? 'http://' + host
      : 'https://release.hoora.in';
    const { email, card } = await releaseMessage(call, page, origin);
    if ((b.action === 'teams-test' || b.action === 'teams-send') && !mode)
      throw new Error('Teams sending is not set up yet.');

    if (b.action === 'teams-test') {
      // The card to the sender's own chat, up to 10 times in 24 hours.
      const mine = String(member.email || '').toLowerCase();
      const chats =
        mode === 'bot'
          ? (await activeChats(call)).filter((chat) => String(chat.email).toLowerCase() === mine)
          : [];
      if (mode === 'bot' && !chats.length)
        throw new Error('Add Hoora Releases in Teams first. Test messages go to your own chat.');
      const claim = await call('/rest/v1/rpc/docs_teams_test_claim', {
        method: 'POST',
        body: JSON.stringify({ member: member.id, target: page.id }),
      });
      if (!claim?.ok)
        throw tooSoon(
          `You have used your ${TEST_LIMIT} test messages for today. You can test again after ${when(claim?.next_at)}.`,
        );
      try {
        if (mode === 'bot') {
          const missed = await deliverAll(
            chats,
            testCard(card),
            `Test: ${email.subject}`,
            undefined,
            call,
          );
          if (missed.length) throw new Error('Teams did not accept the message.');
        } else await sendFromFlow(testCard(card));
        return res.status(200).json({ sent: 1, used: claim.used, limit: TEST_LIMIT });
      } catch (error) {
        // A test that did not reach Teams does not count.
        await call(`/rest/v1/docs_teams_tests?id=eq.${claim.id}`, { method: 'DELETE' }).catch(
          () => {},
        );
        throw error;
      }
    }

    if (b.action === 'teams-send') {
      // The Teams workflow (one recipient): sent here, straight away.
      await claimTeamsSend(call, page);
      const now = new Date().toISOString();
      const by = { sent_by: member.id, sent_by_name: member.name || member.email || null };
      try {
        await sendFromFlow(card);
        await patch(call, sendRow(page.id), {
          ...by,
          sent_at: now,
          sending_since: null,
          total: 1,
          delivered: 1,
          failed: 0,
        });
        return res.status(200).json({ sending: false, total: 1, delivered: 1 });
      } catch (error) {
        // Nothing reached Teams: release the claim, so it can be tried again.
        await patch(call, sendRow(page.id), { sending_since: null }).catch(() => {});
        throw error;
      }
    }

    return res.status(200).json({
      ...email,
      teams: { ...(await teamsStatus(call, member, page)), preview: teamsPreview(card, origin) },
    });
  } catch (error) {
    return res.status(error.status || 400).json({ error: error.message });
  }
}
