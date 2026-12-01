/**
 * Home, a minimal dashboard: a header bar ("Home" and the notification bell) whose line meets the
 * sidebar's, then today's date and a greeting, one search, and compact cards: each platform's
 * latest release, and recently updated documents when there are any.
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
  const heading = (id, title, href, label) =>
    `<div class="home-section-heading"><h2 id="${id}">${title}</h2><a href="${href}">${label} ${icon('chevron')}</a></div>`;
  const platformCards = platforms.length
    ? `<section class="home-platforms" aria-labelledby="home-platforms-title">${heading('home-platforms-title', 'Platforms', '#/releases', 'All release notes')}<div class="platform-grid">${platforms
        .map(
          (p) =>
            `<a class="platform-card" href="${p.href}">${p.icon}<span class="platform-card-copy"><strong>${e(p.name)}</strong><small>Latest v${e(p.version)} · ${e(p.date)}</small></span>${icon('chevron')}</a>`,
        )
        .join('')}</div></section>`
    : '';
  // One row: icon, the name with its collection underneath, and an arrow.
  const recent = documents.length
    ? `<section class="home-recent" aria-labelledby="home-recent-title">${heading('home-recent-title', 'Recently updated', state.pages.some((page) => !page._readOnly) ? '#/workspace' : '#/browse', 'Library')}<div class="home-recent-list">${documents
        .map(
          (page) =>
            `<a class="home-row" href="${link(page)}">${docIcon(page)}<span class="home-row-copy"><span>${e(page.title)}</span><small>${e(state.types.find((type) => type.key === page.kind)?.name || 'Document')}</small></span>${icon('chevron')}</a>`,
        )
        .join('')}</div></section>`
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
  const topbar = state.member
    ? `<header class="home-topbar"><div class="home-topbar-title">${icon('grid')}<span>Home</span></div><div class="home-topbar-actions">${bell}</div></header>`
    : '';
  return `<main id="main" class="home">${topbar}<div class="home-body"><div class="home-intro">${state.member ? `<p class="home-date">${today}</p>` : ''}<h1>${firstName ? `${greeting}, ${e(firstName)}` : 'Hoora knowledge, in one place.'}</h1><form id="home-search-form" class="home-search" action="/search" method="get" role="search">${icon('search')}<label class="sr-only" for="home-query">Search knowledge</label><input id="home-query" name="q" type="search" placeholder="Search releases, SOPs and docs…" maxlength="200" autocomplete="off" aria-controls="home-search-results"></form></div><section class="home-search-results" id="home-search-results" aria-label="Search results" hidden><p id="home-search-status" class="search-status" role="status" aria-live="polite"></p><div id="home-results" class="search-result-list"></div></section><div id="home-content">${platformCards}${recent}${empty}</div></div></main>`;
}
