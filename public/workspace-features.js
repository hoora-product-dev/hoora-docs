import { publishedRoute } from './router.js';
import { teamsNote } from './ui/teams-note.js';
import { isReleaseManager } from './access.js';
export function workspaceFeatures({
  state,
  db,
  e,
  dialog,
  confirmTyped,
  modal,
  toast,
  load,
  render,
  row,
  access,
  appApi,
  pwa,
  icon,
}) {
  // Releases: administrators and Product Team managers; other documents by access level.
  const canNotify = (p) =>
    p?.kind === 'release' ? isReleaseManager(state) : access.levels.page(p?.id) >= 3;
  const canDelete = (p) =>
    p?.kind === 'release' ? isReleaseManager(state) : access.levels.page(p?.id) >= 4;
  const noticeTitle = (p) =>
    p?.kind === 'release' && p.release_snapshot?.project
      ? `${p.release_snapshot.project}${p.version ? ' v' + String(p.version).replace(/^v/i, '') : ''} released`
      : p?.title || 'New Hoora Releases update';
  let showAllNotices = false;
  // Teams, for administrators and Product Team managers (the server decides; the buttons stay
  // hidden until it says yes). Test on Teams sends the card to yourself, 10 times a day.
  // Send on Teams sends it to everyone, once per release in 24 hours, whoever presses it.
  const canAskTeams = (p) => p?.kind === 'release' && isReleaseManager(state);
  const teamsTime = (value) =>
    new Date(value).toLocaleString('en-IN', {
      hour: 'numeric',
      minute: '2-digit',
      day: 'numeric',
      month: 'short',
    });
  const teamsStatus = (id) =>
    appApi('/api/notifications', { id, action: 'teams-status' }, { readOnly: true });
  const teamsAudience = (status) =>
    status.everyone?.people !== undefined
      ? `everyone at Hoora who has Hoora Releases in Teams (${status.everyone.people} ${status.everyone.people === 1 ? 'person' : 'people'})`
      : `${status.everyone?.only} (test flow)`;
  function showTeamsStatus(group, status) {
    group.teamsStatus = status;
    group.hidden = !status.allowed;
    if (!status.allowed) return;
    const test = group.querySelector('[data-hub-action="teams-test"]');
    const send = group.querySelector('[data-hub-action="teams"]');
    const { used = 0, limit = 10 } = status.tests || {};
    test.disabled = !status.ready || used >= limit;
    test.title = !status.ready
      ? 'Teams sending is not set up yet.'
      : `Sends this release to you only, to check how it looks. ${used} of ${limit} tests used in the last 24 hours.`;
    const last = status.last;
    send.disabled = !status.ready || Boolean(last?.next || last?.sending);
    send.querySelector('.label').textContent = last?.sending
      ? 'Sending on Teams…'
      : last?.next
        ? 'Sent on Teams'
        : 'Send on Teams';
    send.title = !status.ready
      ? 'Teams sending is not set up yet.'
      : last?.sending
        ? 'This release is being sent on Teams right now.'
        : last?.next
          ? `Sent${last.by ? ' by ' + last.by.replace(/\s+/g, ' ') : ''} at ${teamsTime(last.at)}. It can be sent again after ${teamsTime(last.next)}.`
          : `Sends this release to ${teamsAudience(status)}.`;
    // Below the buttons: who sent it, when and to how many, kept for good.
    const note = document.querySelector(`[data-teams-note="${group.dataset.teamsStatus}"]`);
    if (note) {
      note.hidden = false;
      note.querySelector('.label').textContent = teamsNote(last, teamsTime);
    }
    // While it sends, the page follows along.
    clearTimeout(group.follow);
    if (last?.sending)
      group.follow = setTimeout(
        () =>
          group.isConnected &&
          teamsStatus(group.dataset.teamsStatus)
            .then((next) => group.isConnected && showTeamsStatus(group, next))
            .catch(() => {}),
        4000,
      );
  }
  function pageTools(p) {
    if (!state.member) return '';
    // Page actions: small buttons, each with an icon and a short name.
    const tool = (action, name, label, extra = '') =>
      `<button class="btn text page-tool${extra}" data-hub-action="${action}" data-id="${p.id}">${icon(name)}<span class="label">${label}</span></button>`;
    return `<section class="related-knowledge" data-related-page="${p.id}"></section><div class="knowledge-page-tools">${canNotify(p) ? tool('notify', 'bell', 'App notification') : ''}${canAskTeams(p) ? `<span class="teams-actions" data-teams-status="${p.id}" hidden>${tool('teams-test', 'user', 'Test on Teams')}${tool('teams', 'chat', 'Send on Teams')}</span>` : ''}${state.pages.some((d) => d.id === p.id && !d._readOnly) && (p.kind !== 'release' || isReleaseManager(state)) ? tool('related', 'link', 'Related pages') : ''}${canDelete(p) ? tool('delete', 'trash', 'Delete', ' danger') : ''}</div>${canAskTeams(p) ? `<p class="teams-note" data-teams-note="${p.id}" hidden>${icon('chat')}<span class="label"></span></p>` : ''}`;
  }
  async function hydrate() {
    for (const group of document.querySelectorAll('[data-teams-status]'))
      teamsStatus(group.dataset.teamsStatus)
        .then((status) => group.isConnected && showTeamsStatus(group, status))
        .catch(() => {});
    for (const root of document.querySelectorAll('[data-related-page]')) {
      try {
        const id = root.dataset.relatedPage,
          relations = await db(
            'docs_relationships',
            `?or=(source_id.eq.${id},target_id.eq.${id})&select=*`,
          );
        const ids = relations.map((r) => (r.source_id === id ? r.target_id : r.source_id)),
          pages = state.published.filter((p) => ids.includes(p.id));
        if (root.isConnected)
          root.innerHTML = pages.length
            ? `<h2>Related</h2><div class="related-grid">${pages.map((p) => `<a href="${publishedRoute(p, state.projects)}"><small>${e(state.types.find((t) => t.key === p.kind)?.name || p.kind)}</small><strong>${e(p.title)}</strong></a>`).join('')}</div>`
            : '';
      } catch {
        if (root.isConnected)
          root.innerHTML = '<p class="small">Related knowledge is temporarily unavailable.</p>';
      }
    }
  }
  async function inbox() {
    const [notices, reads] = await Promise.all([
      db('docs_notices', '?select=*&order=created_at.desc&limit=100'),
      db('docs_notice_reads', '?select=notice_id'),
    ]);
    const seen = new Set(reads.map((r) => r.notice_id));
    const unread = notices.filter(
        (n) => !seen.has(n.id) && state.published.some((p) => p.id === n.page_id),
      ),
      visible = (showAllNotices ? notices : unread).filter((n) =>
        state.published.some((p) => p.id === n.page_id),
      );
    state.unreadNoticeCount = unread.length;
    const push = (await pwa.status?.()) || {
        supported: false,
        installed: false,
        permission: 'unsupported',
        subscribed: false,
      },
      pushAction = push.subscribed
        ? '<button class="btn outline" data-hub-action="push-disable">Turn off</button>'
        : push.supported && push.permission !== 'denied'
          ? '<button class="btn dark" data-hub-action="push-enable">Turn on</button>'
          : '';
    return `<main id="main" class="settings-content notifications-page"><div class="notice-heading"><h1>Notifications</h1>${unread.length ? '<button class="btn text" data-hub-action="mark-all-read">Mark all as read</button>' : ''}</div><nav class="notice-tabs" aria-label="Notifications"><button type="button" class="${showAllNotices ? '' : 'active'}" data-hub-action="show-unread" aria-pressed="${!showAllNotices}">Unread${unread.length ? ` <span>${unread.length}</span>` : ''}</button><button type="button" class="${showAllNotices ? 'active' : ''}" data-hub-action="show-all" aria-pressed="${showAllNotices}">All</button></nav><div class="notice-list">${
      visible
        .map((n) => {
          const p = state.published.find((p) => p.id === n.page_id);
          return p
            ? `<a class="notice-item ${seen.has(n.id) ? '' : 'unread'}" href="${publishedRoute(p, state.projects)}" data-notice-read="${n.id}"><span class="notice-dot"></span><div><h2>${e(noticeTitle(p))}</h2><p>Sent by ${e(n.sender_name)} · ${new Date(n.created_at).toLocaleString('en-IN')}</p></div><span class="notice-state">${seen.has(n.id) ? 'Read' : 'New'}</span>${icon('chevron')}</a>`
            : '';
        })
        .join('') ||
      `<div class="empty notice-empty"><h2>${showAllNotices ? 'No notifications yet' : 'You’re all caught up'}</h2><p>${showAllNotices ? 'Updates shared with you will appear here.' : 'New updates will appear here when a manager shares them.'}</p></div>`
    }</div><section class="notification-setting" aria-label="Notification settings"><div><strong>Alerts on this device</strong><p>${push.subscribed ? 'On. You get an alert when a release or document is shared with you.' : push.permission === 'denied' ? 'Blocked in this browser’s settings.' : 'Get an alert when a release or document is shared with you.'}</p></div>${pushAction}</section></main>`;
  }
  function contributions() {
    const mine = state.pages.filter(
      (p) =>
        !p._readOnly &&
        (p.created_by === state.member.id ||
          state.entries.some((n) => n.release_id === p.id && n.author_id === state.member.id)),
    );
    const published = mine.filter((p) => state.published.some((x) => x.id === p.id));
    return `<main id="main" class="settings-content"><div class="view-heading"><div><h1>My contributions</h1><p>${published.length} published · ${mine.length - published.length} drafts</p></div><a href="#/new" class="btn dark">New document</a></div><div class="document-table">${
      mine
        .filter((p) => !p.deleted_at)
        .map((p) => row(p, true))
        .join('') ||
      '<div class="empty"><h2>Your contributions start here</h2><p>Create a guide or add your notes to an application release.</p></div>'
    }</div></main>`;
  }
  async function activity() {
    if (state.member.role !== 'admin') throw Error('Administrator access required.');
    const [records, people, devices] = await Promise.all([
      db('docs_audit_log', '?select=*&order=created_at.desc&limit=200'),
      db('docs_members', '?select=id,name,email'),
      pwa.deviceStats().catch(() => null),
    ]);
    const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
    const stat = (label, s) =>
      `<div class="device-stat"><span>${label}</span><strong>${count(s.active, 'device')}</strong><small>${count(s.people, 'person').replace('persons', 'people')}${s.total > s.active ? ` · ${s.total - s.active} inactive` : ''}</small></div>`;
    const deviceSummary = devices
      ? `<section class="device-stats" aria-label="Devices active in the last ${devices.activeDays} days">${stat('Installed app', devices.installs)}${stat('Notifications on', devices.notifications)}<p>Counted from devices that opened Hoora Releases in the last ${devices.activeDays} days. Uninstalled apps stop counting after that.</p></section>`
      : '';
    return `<main id="main" class="settings-content"><div class="view-heading"><div><h1>Workspace activity</h1><p>Recent changes, access updates and document use. Edit snapshots are not retained.</p></div></div>${deviceSummary}<div class="tablewrap"><table><thead><tr><th>Action</th><th>Person</th><th>Document</th><th>When</th></tr></thead><tbody>${records.map((r) => `<tr><td>${e(r.action.replace(/_/g, ' '))}</td><td>${e(people.find((p) => p.id === r.user_id)?.name || 'System / removed member')}</td><td>${e(state.pages.find((p) => p.id === r.page_id)?.title || '—')}</td><td>${new Date(r.created_at).toLocaleString('en-IN')}</td></tr>`).join('')}</tbody></table></div></main>`;
  }
  async function action(button) {
    const type = button.dataset.hubAction,
      id = button.dataset.id,
      p = state.published.find((p) => p.id === id) || state.pages.find((p) => p.id === id);
    if (type === 'show-unread' || type === 'show-all') {
      showAllNotices = type === 'show-all';
      await render();
      return;
    }
    if (type === 'mark-all-read') {
      const notices = await db('docs_notices', '?select=id'),
        reads = await db('docs_notice_reads', '?select=notice_id'),
        seen = new Set(reads.map((r) => r.notice_id)),
        unread = notices.filter((n) => !seen.has(n.id));
      await Promise.all(
        unread.map((n) =>
          db('docs_notice_reads', '', {
            method: 'POST',
            headers: { Prefer: 'resolution=ignore-duplicates' },
            body: { notice_id: n.id, user_id: state.member.id },
          }),
        ),
      );
      state.unreadNoticeCount = 0;
      showAllNotices = false;
      await render();
      toast('All notifications marked as read.');
      return;
    }
    if (type === 'push-enable') {
      await pwa.enable();
      await render();
      return;
    }
    if (type === 'push-disable') {
      await pwa.disable();
      await render();
      return;
    }
    if (type === 'teams-test' || type === 'teams') {
      const group = button.closest('[data-teams-status]');
      const status = group.teamsStatus || (await teamsStatus(id));
      showTeamsStatus(group, status);
      if (button.disabled) return toast(button.title, true);
      const refresh = async () => showTeamsStatus(group, await teamsStatus(id).catch(() => status));
      if (type === 'teams-test') {
        // A test goes to yourself only, but like every send it is confirmed first.
        const { used = 0, limit = 10 } = status.tests || {};
        confirmTyped(
          'Send a test to yourself on Teams?',
          `“${noticeTitle(p)}” goes only to you, in your ${status.sender} chat, exactly as everyone would see it. You have ${limit - used} of ${limit} tests left today.`,
          async () => {
            const result = await appApi(
              '/api/notifications',
              { id, action: 'teams-test' },
              { readOnly: true },
            );
            toast(
              `Test sent to you on Teams (${result.used} of ${result.limit} in the last 24 hours).`,
            );
            await refresh();
          },
          'Send test',
        );
        return;
      }
      confirmTyped(
        'Send to everyone on Teams?',
        `Are you sure you want to send “${noticeTitle(p)}” to ${teamsAudience(status)}? It arrives as a one-to-one Teams chat from ${status.sender}. A release can be sent to everyone once every 24 hours, so use Test on Teams first.`,
        async () => {
          const { total = 0, sending } = await appApi(
            '/api/notifications',
            { id, action: 'teams-send' },
            { readOnly: true },
          );
          toast(
            sending
              ? `Sending to ${total} ${total === 1 ? 'person' : 'people'} on Teams. You can close this page.`
              : 'Sent on Teams.',
          );
          await refresh();
        },
      );
      return;
    }
    if (type === 'notify') {
      confirmTyped(
        'Send an app notification?',
        `Are you sure you want to send “${noticeTitle(p)}” as a Hoora Releases app notification? It goes to everyone who can see this release and has notifications turned on, on their phone or computer. Your name is shown as the sender. It can be sent once every 3 hours. No email is sent.`,
        async () => {
          const result = await appApi('/api/push', { action: 'notify', id });
          toast(
            result.delivered
              ? `Sent to ${result.people} ${result.people === 1 ? 'person' : 'people'} on ${result.delivered} ${result.delivered === 1 ? 'device' : 'devices'}.${result.removed ? ` Removed ${result.removed} expired.` : ''}`
              : 'Nobody with access has notifications turned on yet.',
          );
        },
        'Send notification',
      );
      return;
    }
    if (type === 'delete') {
      confirmTyped(
        'Delete this document?',
        `“${p.title}”: the draft, the published copy and its attached files are removed for good. This cannot be undone.`,
        async () => {
          await appApi('/api/content', { action: 'delete', id });
          await load();
          location.hash = p.kind === 'release' ? '#/releases' : '#/workspace';
          await render();
          toast('Document deleted.');
        },
        'Delete permanently',
        { danger: true },
      );
      return;
    }
    if (type === 'related') {
      const relations = await db(
          'docs_relationships',
          `?or=(source_id.eq.${id},target_id.eq.${id})&select=*`,
        ),
        ids = new Set(relations.map((r) => (r.source_id === id ? r.target_id : r.source_id)));
      dialog(
        `<h2>Related knowledge</h2><p class="small">Connections appear on both pages. Readers only see documents they can access.</p><form><div class="related-options">${
          state.published
            .filter((a) => a.id !== id)
            .map(
              (a) =>
                `<label><input type="checkbox" name="related" value="${a.id}" ${ids.has(a.id) ? 'checked' : ''}><span>${e(a.title)}</span></label>`,
            )
            .join('') || '<p>No other published pages yet.</p>'
        }</div><p class="error" role="alert"></p><div class="dialog-actions"><button type="button" class="btn outline" data-close>Cancel</button><button class="btn dark">Save connections</button></div></form>`,
        async (f) => {
          const selected = new Set(f.getAll('related'));
          for (const r of relations) {
            const other = r.source_id === id ? r.target_id : r.source_id;
            if (!selected.has(other))
              await db(
                'docs_relationships',
                `?source_id=eq.${r.source_id}&target_id=eq.${r.target_id}`,
                { method: 'DELETE' },
              );
          }
          for (const other of selected) {
            if (!ids.has(other)) {
              const [source_id, target_id] = [id, other].sort();
              await db('docs_relationships', '', {
                method: 'POST',
                body: { source_id, target_id, created_by: state.member.id },
              });
            }
          }
          await render();
          toast('Related knowledge updated.');
        },
      );
    }
  }
  async function markRead(id) {
    await db('docs_notice_reads', '', {
      method: 'POST',
      headers: { Prefer: 'resolution=ignore-duplicates' },
      body: { notice_id: id, user_id: state.member.id },
    });
    state.unreadNoticeCount = Math.max(0, state.unreadNoticeCount - 1);
  }
  return { pageTools, hydrate, inbox, contributions, activity, action, markRead };
}
