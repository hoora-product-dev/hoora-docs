import test from 'node:test';
import assert from 'node:assert/strict';
import { chatLost, reopenChat, resetTeamsBot } from '../server/teams-bot.js';

test('A chat Teams no longer knows is recognised', () => {
  assert.equal(chatLost({ status: 404, message: 'x' }), true);
  assert.equal(chatLost({ status: 400, message: 'Conversation not found.' }), true);
  assert.equal(chatLost({ status: 403, message: 'Forbidden' }), false);
  assert.equal(chatLost({ status: 429, message: 'Too many requests' }), false);
});

test('A lost chat is opened again for the same person, by their Entra object ID', async () => {
  process.env.TEAMS_BOT_ID = 'bot-app-id';
  process.env.TEAMS_BOT_SECRET = 'secret';
  process.env.MICROSOFT_TENANT_ID = 'tenant-1';
  resetTeamsBot();
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status });
    if (url.startsWith('https://login.microsoftonline.com/'))
      return json({ access_token: 'bot-token', expires_in: 3600 });
    calls.push({
      url,
      body: JSON.parse(options.body || '{}'),
      auth: options.headers?.Authorization,
    });
    return json({ id: 'a:new-chat' });
  };
  try {
    const id = await reopenChat({
      user_id: '9a2ec6c5-7fea-4c2b-9d7e-1234567890ab',
      tenant_id: 'tenant-1',
      service_url: 'https://smba.trafficmanager.net/in/tenant-1/',
    });
    assert.equal(id, 'a:new-chat');
    assert.equal(calls.length, 1);
    assert.match(
      calls[0].url,
      /^https:\/\/smba\.trafficmanager\.net\/in\/tenant-1\/v3\/conversations$/,
    );
    assert.equal(calls[0].auth, 'Bearer bot-token');
    assert.deepEqual(calls[0].body.members, [{ id: '9a2ec6c5-7fea-4c2b-9d7e-1234567890ab' }]);
    assert.equal(calls[0].body.bot.id, '28:bot-app-id');
    assert.equal(calls[0].body.channelData.tenant.id, 'tenant-1');
  } finally {
    globalThis.fetch = original;
    resetTeamsBot();
  }
});
