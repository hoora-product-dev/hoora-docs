/**
 * Home, a minimal dashboard: a header banner (today's date, the notification bell, a greeting,
 * one line about the page and the search), then compact cards: each platform's latest release,
 * and recently updated documents when there are any.
 * docIcon: the icon for a document.
 */
export function homePage({ state, e, icon, link, docIcon = () => '', platforms = [] }) {
  // The database only returns documents this member can open.
  const accessiblePublished = state.member ? state.published : [];
  const documents = accessiblePublished
    .filter((page) => page.kind !== 'release')
    .sort(
      (a, b) => new Date(b.updated_at || b.published_at) - new Date(a.updated_at || a.published_at),
    )
    .slice(0, 6);
  // One panel per section: a heading row, then one tidy line per item (like a dashboard table).
  const panel = (id, title, href, label, rows) =>
    `<section class="home-panel" aria-labelledby="${id}"><div class="home-panel-head"><h2 id="${id}">${title}</h2><a href="${href}">${label} ${icon('chevron')}</a></div><div class="home-panel-rows">${rows}</div></section>`;
  const platformCards = platforms.length
    ? panel(
        'home-platforms-title',
        'Platforms',
        '#/releases',
        'All release notes',
        platforms
          .map(
            (p) =>
              `<a class="home-panel-row" href="${p.href}">${p.icon}<strong>${e(p.name)}</strong><span class="home-panel-meta">v${e(p.version)}</span><span class="home-panel-date">${e(p.date)}</span>${icon('chevron')}</a>`,
          )
          .join(''),
      )
    : '';
  const recent = documents.length
    ? panel(
        'home-recent-title',
        'Recently updated',
        state.pages.some((page) => !page._readOnly) ? '#/workspace' : '#/browse',
        'Library',
        documents
          .map(
            (page) =>
              `<a class="home-panel-row" href="${link(page)}">${docIcon(page)}<strong>${e(page.title)}</strong><span class="home-panel-meta">${e(state.types.find((type) => type.key === page.kind)?.name || 'Document')}</span><span class="home-panel-date"></span>${icon('chevron')}</a>`,
          )
          .join(''),
      )
    : '';
  const empty =
    state.member && !platformCards && !recent
      ? `<section class="home-empty">${icon('book')}<h2>Nothing here yet</h2><p>Release notes, SOPs and documents will show up here as soon as they are published.</p></section>`
      : '';
  const firstName = String(state.member?.name || '')
    .trim()
    .split(/\s+/)[0];
  const now = new Date(),
    hour = now.getHours();
  const greeting =
    hour >= 5 && hour < 12
      ? 'Good morning'
      : hour >= 12 && hour < 17
        ? 'Good afternoon'
        : 'Good evening';
  const today = now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });
  const unread = state.unreadNoticeCount || 0;
  const bell = state.member
    ? `<a class="iconbtn home-bell" href="#/notifications" aria-label="Notifications${unread ? `, ${unread} unread` : ''}" title="Notifications">${icon('bell')}${unread ? `<span class="notification-count" aria-hidden="true">${unread > 99 ? '99+' : unread}</span>` : ''}</a>`
    : '';
  return `<main id="main" class="home"><div class="home-body"><div class="home-intro home-hero"><div class="home-hero-top">${state.member ? `<p class="home-date">${today}</p>` : '<span></span>'}${bell}</div><h1>${firstName ? `${greeting}, ${e(firstName)}` : 'Hoora knowledge, in one place.'}</h1><p class="home-hero-line">Releases, SOPs and documents across Hoora, in one place.</p><form id="home-search-form" class="home-search" action="/search" method="get" role="search">${icon('search')}<label class="sr-only" for="home-query">Search knowledge</label><input id="home-query" name="q" type="search" placeholder="Search releases, SOPs and docs…" maxlength="200" autocomplete="off" aria-controls="home-search-results"></form></div><section class="home-search-results" id="home-search-results" aria-label="Search results" hidden><p id="home-search-status" class="search-status" role="status" aria-live="polite"></p><div id="home-results" class="search-result-list"></div></section><div id="home-content">${platformCards}${recent}${empty}</div></div></main>`;
}
