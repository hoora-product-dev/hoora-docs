import { cleanupDeletedFiles } from '../api/content.js';
import { loadEnvFile } from 'node:process';
import assert from 'node:assert/strict';
import { serverClient } from '../server/supabase.js';
loadEnvFile();
const service = serverClient(),
  url = process.env.SUPABASE_URL,
  key = process.env.SUPABASE_ANON_KEY;
if (!url.includes('jrjkxddjwcphdmjeqyfq.'))
  throw Error('This test is restricted to the Hoora Releases project.');
const users = [],
  pages = [],
  teams = [],
  projects = [],
  sections = [],
  paths = [];
let checks = 0;
async function request(path, token, body, method = body === undefined ? 'GET' : 'POST') {
  const r = await fetch(url + path, {
    method,
    headers: {
      apikey: key,
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, data: await r.json().catch(() => null) };
}
async function ok(name, run) {
  await run();
  checks++;
  console.log('PASS ' + name);
}
async function member(role) {
  const email = `hub-test-${crypto.randomUUID()}@hoora.me`,
    password = crypto.randomUUID() + 'Aa!';
  const u = await service('/auth/v1/admin/users', {
    method: 'POST',
    body: JSON.stringify({ email, password, email_confirm: true }),
  });
  users.push(u.id);
  await service('/rest/v1/docs_members', {
    method: 'POST',
    body: JSON.stringify({
      id: u.id,
      email,
      name: 'Temporary ' + role,
      role,
      password_setup_complete: true,
    }),
  });
  const r = await request('/auth/v1/token?grant_type=password', key, { email, password });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return { id: u.id, email, token: r.data.access_token };
}
async function rpc(name, who, body) {
  return request('/rest/v1/rpc/' + name, who.token, body);
}
try {
  const admin = await member('admin'),
    manager = await member('manager'),
    other = await member('manager'),
    viewer = await member('viewer'),
    writer = await member('viewer'),
    grantTarget = await member('viewer');
  const id = crypto.randomUUID();
  teams.push(id);
  await ok('Manager creates their own team', async () => {
    const r = await request('/rest/v1/docs_teams', manager.token, {
      id,
      name: 'Temporary team',
      slug: 'qa-' + id,
      manager_id: manager.id,
    });
    assert.equal(r.status, 201, JSON.stringify(r.data));
  });
  await ok('Manager cannot claim another manager team', async () => {
    const r = await request('/rest/v1/docs_teams', other.token, {
      name: 'Forbidden',
      slug: 'forbidden-' + id,
      manager_id: manager.id,
    });
    assert.ok(r.status >= 400);
  });
  await ok('Manager grants team viewer and publisher without global promotion', async () => {
    const r = await request('/rest/v1/docs_team_members', manager.token, [
      { team_id: id, email: viewer.email, role: 'viewer', added_by: manager.id },
      { team_id: id, email: writer.email, role: 'publisher', added_by: manager.id },
    ]);
    assert.equal(r.status, 201, JSON.stringify(r.data));
  });
  await ok('Viewer can add an equal viewer but cannot elevate team access', async () => {
    const added = await request('/rest/v1/docs_team_members', viewer.token, {
      team_id: id,
      email: grantTarget.email,
      role: 'viewer',
      added_by: viewer.id,
    });
    assert.equal(added.status, 201, JSON.stringify(added.data));
    const elevated = await request(
      '/rest/v1/docs_team_members?team_id=eq.' +
        id +
        '&email=eq.' +
        encodeURIComponent(grantTarget.email),
      viewer.token,
      { role: 'publisher' },
      'PATCH',
    );
    assert.ok(elevated.status >= 400);
  });
  await ok('Publisher can grant an equal publisher role', async () => {
    const changed = await request(
      '/rest/v1/docs_team_members?team_id=eq.' +
        id +
        '&email=eq.' +
        encodeURIComponent(grantTarget.email),
      writer.token,
      { role: 'publisher' },
      'PATCH',
    );
    assert.equal(changed.status, 200, JSON.stringify(changed.data));
  });
  const doc = crypto.randomUUID();
  pages.push(doc);
  await ok('Team publisher creates team-only Markdown', async () => {
    const r = await request('/rest/v1/docs_pages', writer.token, {
      id: doc,
      title: 'Challan payment guide',
      slug: 'qa-guide-' + doc,
      kind: 'sop',
      team_id: id,
      body: 'Resolve court challan payment issues.',
    });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data[0].visibility, 'team');
  });
  await ok('Team manager publishes attributed team knowledge', async () => {
    const r = await rpc('docs_publish', manager, { page_id: doc });
    assert.equal(r.status, 204, JSON.stringify(r.data));
  });
  await ok('Unrelated manager and anonymous cannot read team page', async () => {
    for (const token of [other.token, key]) {
      const r = await request('/rest/v1/docs_published?id=eq.' + doc, token);
      assert.deepEqual(r.data, []);
    }
  });
  await ok('Team viewer reads published page but cannot read drafts or write', async () => {
    assert.equal(
      (await request('/rest/v1/docs_published?id=eq.' + doc, viewer.token)).data.length,
      1,
    );
    assert.deepEqual((await request('/rest/v1/docs_pages?id=eq.' + doc, viewer.token)).data, []);
    assert.ok((await rpc('docs_publish', viewer, { page_id: doc })).status >= 400);
  });
  await ok('Unrelated manager cannot change sharing', async () =>
    assert.ok(
      (await rpc('docs_set_access', other, { document_id: doc, access_mode: 'public' })).status >=
        400,
    ),
  );
  await ok('Selected-email sharing is enforced', async () => {
    assert.equal(
      (
        await rpc('docs_set_access', manager, {
          document_id: doc,
          access_mode: 'restricted',
          allowed_emails: [viewer.email],
        })
      ).status,
      204,
    );
    assert.equal(
      (await request('/rest/v1/docs_published?id=eq.' + doc, viewer.token)).data.length,
      1,
    );
    assert.equal(
      (await request('/rest/v1/docs_published?id=eq.' + doc, writer.token)).data.length,
      1,
      'Document owner retains access',
    );
  });
  await ok('Sharing with another team grants exactly that team', async () => {
    const otherTeam = crypto.randomUUID();
    teams.push(otherTeam);
    const created = await request('/rest/v1/docs_teams', other.token, {
      id: otherTeam,
      name: 'Temporary partner team',
      slug: 'qa-partner-' + otherTeam,
      manager_id: other.id,
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const shared = await rpc('docs_set_access', manager, {
      document_id: doc,
      access_mode: 'restricted',
      team_ids: [otherTeam],
    });
    assert.equal(shared.status, 204, JSON.stringify(shared.data));
    assert.equal(
      (await request('/rest/v1/docs_published?id=eq.' + doc, other.token)).data.length,
      1,
      'Shared team reads the document',
    );
    assert.deepEqual(
      (await request('/rest/v1/docs_published?id=eq.' + doc, viewer.token)).data,
      [],
      'Owning team members are excluded from restricted access unless listed',
    );
  });
  await ok('Organization access reaches every member', async () => {
    assert.equal(
      (await rpc('docs_set_access', manager, { document_id: doc, access_mode: 'private' })).status,
      204,
    );
    assert.equal(
      (await request('/rest/v1/docs_published?id=eq.' + doc, other.token)).data.length,
      1,
    );
    assert.equal(
      (
        await rpc('docs_set_access', manager, {
          document_id: doc,
          access_mode: 'restricted',
          allowed_emails: [viewer.email],
        })
      ).status,
      204,
    );
  });
  await ok('Team manager sends one notice; immediate repeat is denied', async () => {
    assert.equal((await rpc('docs_notify', manager, { document_id: doc })).status, 200);
    assert.ok((await rpc('docs_notify', manager, { document_id: doc })).status >= 400);
    assert.ok((await rpc('docs_notify', viewer, { document_id: doc })).status >= 400);
  });
  await ok('Search finds partial terms and respects document access', async () => {
    const results = await rpc('docs_search', viewer, { query: 'challan pay' });
    assert.equal(results.status, 200, JSON.stringify(results.data));
    assert.ok(results.data.some((r) => r.id === doc));
    assert.ok(
      !(await rpc('docs_search', other, { query: 'challan pay' })).data.some((r) => r.id === doc),
    );
  });
  await ok('Explicit slug change preserves former shared URL', async () => {
    const result = await request(
      '/rest/v1/docs_pages?id=eq.' + doc,
      manager.token,
      { slug: 'qa-renamed-' + doc },
      'PATCH',
    );
    assert.equal(result.status, 200, JSON.stringify(result.data));
    assert.equal((await rpc('docs_publish', manager, { page_id: doc })).status, 204);
    const aliases = await request(
      '/rest/v1/docs_slug_aliases?slug=eq.qa-guide-' + doc,
      viewer.token,
    );
    assert.equal(aliases.data[0].page_id, doc);
  });
  await ok('Archive denies direct reads; restore returns access', async () => {
    assert.equal((await rpc('docs_archive', admin, { document_id: doc })).status, 204);
    assert.deepEqual(
      (await request('/rest/v1/docs_published?id=eq.' + doc, viewer.token)).data,
      [],
    );
    assert.equal(
      (await rpc('docs_archive', admin, { document_id: doc, restore: true })).status,
      204,
    );
    assert.equal(
      (await request('/rest/v1/docs_published?id=eq.' + doc, viewer.token)).data.length,
      1,
    );
  });
  await ok('Removing team membership revokes team-only access', async () => {
    await rpc('docs_set_access', manager, { document_id: doc, access_mode: 'team' });
    await request(
      '/rest/v1/docs_team_members?team_id=eq.' +
        id +
        '&email=eq.' +
        encodeURIComponent(viewer.email),
      manager.token,
      undefined,
      'DELETE',
    );
    assert.deepEqual(
      (await request('/rest/v1/docs_published?id=eq.' + doc, viewer.token)).data,
      [],
    );
  });

  const attachment = doc + '/qa.txt';
  paths.push(attachment);
  let upload = await fetch(url + '/storage/v1/object/hoora-docs/' + attachment, {
    method: 'POST',
    headers: { apikey: key, Authorization: 'Bearer ' + writer.token, 'Content-Type': 'text/plain' },
    body: 'Controlled attachment',
  });
  assert.ok(upload.ok, await upload.text());
  await request(
    '/rest/v1/docs_pages?id=eq.' + doc,
    writer.token,
    { body: '[Attachment](attachment:' + attachment + ')' },
    'PATCH',
  );
  await rpc('docs_publish', manager, { page_id: doc });
  const download = () =>
    fetch(url + '/storage/v1/object/authenticated/hoora-docs/' + attachment, {
      headers: { apikey: key, Authorization: 'Bearer ' + key },
    });
  await ok('Storage follows public, team-only and archive transitions', async () => {
    assert.ok(!(await download()).ok);
    const publicAttempt = await rpc('docs_set_access', manager, {
      document_id: doc,
      access_mode: 'public',
    });
    assert.ok(publicAttempt.status >= 400, 'Organization-only workspaces reject public access');
    assert.ok(!(await download()).ok);
    await rpc('docs_archive', admin, { document_id: doc });
    assert.ok(!(await download()).ok);
    await rpc('docs_archive', admin, { document_id: doc, restore: true });
    assert.ok(!(await download()).ok, 'Restoring keeps organization-only storage private');
    await rpc('docs_set_access', manager, { document_id: doc, access_mode: 'team' });
  });
  const artifact = crypto.randomUUID();
  pages.push(artifact);
  const artifactPath = artifact + '/qa.html';
  paths.push(artifactPath);
  let r = await request('/rest/v1/docs_pages', manager.token, {
    id: artifact,
    title: 'Temporary isolated artifact',
    slug: 'qa-artifact-' + artifact,
    kind: 'documentation',
    team_id: id,
    format: 'html',
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  upload = await fetch(url + '/storage/v1/object/hoora-docs/' + artifactPath, {
    method: 'POST',
    headers: { apikey: key, Authorization: 'Bearer ' + manager.token, 'Content-Type': 'text/html' },
    body: '<!doctype html><html><body><h1>Access test artifact</h1></body></html>',
  });
  assert.ok(upload.ok);
  await request(
    '/rest/v1/docs_pages?id=eq.' + artifact,
    manager.token,
    { artifact_path: artifactPath },
    'PATCH',
  );
  await rpc('docs_publish', manager, { page_id: artifact });
  const api = async (who, body) => {
    const r = await fetch(
      (process.env.HOORA_TEST_BASE_URL || 'http://localhost:3002') + '/api/artifact',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(who ? { Authorization: 'Bearer ' + who.token } : {}),
        },
        body: JSON.stringify(body),
      },
    );
    return { status: r.status, data: await r.json() };
  };
  await ok('Scoped artifact drafts require document edit permission', async () => {
    assert.equal((await api(manager, { id: artifact, draft: true })).status, 200);
    assert.equal((await api(viewer, { id: artifact, draft: true })).status, 403);
    assert.equal((await api(other, { id: artifact, draft: true })).status, 403);
  });
  await ok('Artifact tickets recheck access after sharing changes', async () => {
    const publicAttempt = await rpc('docs_set_access', manager, {
      document_id: artifact,
      access_mode: 'public',
    });
    assert.ok(publicAttempt.status >= 400, 'Public artifact access is disabled');
    await rpc('docs_set_access', manager, {
      document_id: artifact,
      access_mode: 'restricted',
      allowed_emails: [viewer.email],
    });
    const base = process.env.HOORA_TEST_BASE_URL || 'http://localhost:3002';
    assert.ok((await api(null, { id: artifact })).status >= 400);
    const personal = await api(viewer, { id: artifact });
    assert.equal(personal.status, 200, JSON.stringify(personal.data));
    assert.equal((await fetch(base + personal.data.url)).status, 200);
    await rpc('docs_set_access', manager, {
      document_id: artifact,
      access_mode: 'restricted',
      allowed_emails: [manager.email],
    });
    assert.equal((await fetch(base + personal.data.url)).status, 403);
  });
  const publisherA = await member('publisher'),
    publisherB = await member('publisher');
  await service('/rest/v1/docs_members?id=eq.' + publisherA.id, {
    method: 'PATCH',
    body: JSON.stringify({ name: 'Temporary publisher A' }),
  });
  await service('/rest/v1/docs_members?id=eq.' + publisherB.id, {
    method: 'PATCH',
    body: JSON.stringify({ name: 'Temporary publisher B' }),
  });
  const appId = crypto.randomUUID(),
    sectionIds = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  projects.push(appId);
  sections.push(...sectionIds);
  await request('/rest/v1/docs_projects', admin.token, {
    id: appId,
    name: 'Release check ' + appId.slice(0, 8),
    visibility: 'private',
  });
  for (const sectionId of sectionIds) {
    await request('/rest/v1/docs_verticals', admin.token, {
      id: sectionId,
      name: 'Section ' + sectionId.slice(0, 8),
    });
    await request('/rest/v1/docs_project_sections', admin.token, {
      project_id: appId,
      vertical_id: sectionId,
    });
  }
  let releaseId;
  await ok('Application releases receive stable readable version slugs', async () => {
    const r = await rpc('docs_create_release', publisherA, {
      project: appId,
      release_version: '9.8.7',
    });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    releaseId = r.data;
    pages.push(releaseId);
    const [release] = (await request('/rest/v1/docs_pages?id=eq.' + releaseId, publisherA.token))
      .data;
    assert.equal(release.slug, 'release-check-' + appId.slice(0, 8) + '-v9-8-7');
    assert.ok(
      (await rpc('docs_create_release', publisherA, { project: appId, release_version: 'v9.8.7' }))
        .status >= 400,
    );
  });
  await ok('Each section holds one complete note from its owner', async () => {
    for (const [person, label, submitted, sectionId] of [
      [publisherA, 'First team contribution', true, sectionIds[0]],
      [publisherB, 'Second team contribution', true, sectionIds[1]],
      [publisherA, 'Not ready', false, sectionIds[2]],
    ]) {
      const r = await request('/rest/v1/docs_entries', person.token, {
        release_id: releaseId,
        vertical_id: sectionId,
        body: '### 1. ' + label,
        submitted,
      });
      assert.equal(r.status, 201, JSON.stringify(r.data));
    }
    const duplicate = await request('/rest/v1/docs_entries', publisherB.token, {
      release_id: releaseId,
      vertical_id: sectionIds[0],
      body: 'A second note in the same section',
      submitted: true,
    });
    assert.ok(duplicate.status >= 400, 'A section accepts only one note');
  });
  await ok(
    'Publishing includes ready contributions with real authors and separate publisher',
    async () => {
      assert.equal((await rpc('docs_publish', admin, { page_id: releaseId })).status, 204);
      const [p] = (await request('/rest/v1/docs_published?id=eq.' + releaseId, admin.token)).data;
      assert.equal(p.release_snapshot.entries.length, 2);
      assert.deepEqual(
        new Set(p.release_snapshot.entries.map((e) => e.author)),
        new Set(['Temporary publisher A', 'Temporary publisher B']),
      );
      assert.equal(p.published_by, admin.id);
      assert.ok(!p.body.includes('Not ready'));
    },
  );
  await ok('Saving contribution changes does not alter the published release', async () => {
    const [entry] = (
      await request(
        '/rest/v1/docs_entries?release_id=eq.' +
          releaseId +
          '&author_id=eq.' +
          publisherA.id +
          '&submitted=eq.true',
        publisherA.token,
      )
    ).data;
    await request(
      '/rest/v1/docs_entries?id=eq.' + entry.id,
      publisherA.token,
      { body: 'UNPUBLISHED CHANGE' },
      'PATCH',
    );
    const [p] = (await request('/rest/v1/docs_published?id=eq.' + releaseId, admin.token)).data;
    assert.ok(!p.body.includes('UNPUBLISHED CHANGE'));
  });
  await ok('Concurrent notice attempts produce one announcement', async () => {
    await service('/rest/v1/docs_notices?page_id=eq.' + doc, { method: 'DELETE' });
    const attempts = await Promise.all(
      Array.from({ length: 4 }, () => rpc('docs_notify', manager, { document_id: doc })),
    );
    assert.equal(attempts.filter((r) => r.status === 200).length, 1);
  });

  await ok('Removing an author preserves release credit and existing content', async () => {
    const r = await fetch(
      (process.env.HOORA_TEST_BASE_URL || 'http://localhost:3002') + '/api/admin',
      {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + admin.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete', id: publisherA.id }),
      },
    );
    assert.equal(r.status, 200, await r.text());
    users.splice(users.indexOf(publisherA.id), 1);
    const [p] = await service('/rest/v1/docs_published?id=eq.' + releaseId);
    assert.ok(p.release_snapshot.entries.some((e) => e.author === 'Temporary publisher A'));
    const entries = await service('/rest/v1/docs_entries?release_id=eq.' + releaseId);
    assert.ok(
      entries.some((e) => e.author_id === null && e.author_name === 'Temporary publisher A'),
    );
  });
  await ok(
    'Removing a manager retains their team and supports administrator reassignment',
    async () => {
      const r = await fetch(
        (process.env.HOORA_TEST_BASE_URL || 'http://localhost:3002') + '/api/admin',
        {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + admin.token, 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'delete', id: manager.id }),
        },
      );
      assert.equal(r.status, 200, await r.text());
      users.splice(users.indexOf(manager.id), 1);
      const [team] = await service('/rest/v1/docs_teams?id=eq.' + id);
      assert.equal(team.manager_id, null);
      const changed = await request(
        '/rest/v1/docs_teams?id=eq.' + id,
        admin.token,
        { manager_id: other.id },
        'PATCH',
      );
      assert.equal(changed.status, 200, JSON.stringify(changed.data));
      assert.equal(
        (await rpc('docs_set_access', other, { document_id: doc, access_mode: 'team' })).status,
        204,
      );
    },
  );
  console.log(`${checks} live workflow checks passed`);
} finally {
  if (paths.length)
    await service('/storage/v1/object/hoora-docs', {
      method: 'DELETE',
      body: JSON.stringify({ prefixes: paths }),
    });
  for (const id of pages) await service('/rest/v1/docs_pages?id=eq.' + id, { method: 'DELETE' });
  for (const id of projects)
    await service('/rest/v1/docs_projects?id=eq.' + id, { method: 'DELETE' });
  for (const id of sections)
    await service('/rest/v1/docs_verticals?id=eq.' + id, { method: 'DELETE' });
  for (const id of teams) await service('/rest/v1/docs_teams?id=eq.' + id, { method: 'DELETE' });
  await cleanupDeletedFiles(service);
  for (const id of users) await service('/auth/v1/admin/users/' + id, { method: 'DELETE' });
}
