/**
 * Home: a greeting for the time of day with today's date, one search, quick numbers (unread
 * updates, releases this month, SOPs, platforms), then the latest releases and recently
 * updated documents. releaseIcon / docIcon: the icon for a release or a document.
 */
export function homePage({
  state,
  e,
  icon,
  platformName,
  versionKey,
  date,
  link,
  releaseIcon = () => '',
  docIcon = () => '',
}) {
  // The database only returns documents this member can open.
  const accessiblePublished = state.member ? state.published : [];
  const releases = accessiblePublished.filter((page) => page.kind === 'release').slice(0, 5),
    documents = accessiblePublished
      .filter((page) => page.kind !== 'release')
      .sort(
        (a, b) =>
          new Date(b.updated_at || b.published_at) - new Date(a.updated_at || a.published_at),
      )
      .slice(0, 5);
  const list = (title, href, items, row) =>
    items.length
      ? `<section class="home-list"><div><h2>${title}</h2><a href="${href}">View all ${icon('chevron')}</a></div>${items.map(row).join('')}</section>`
      : '';
  // One row: icon, the name with its detail underneath, and an arrow.
  const row = (href, glyph, name, detail) =>
    `<a class="home-row" href="${href}">${glyph}<span class="home-row-copy"><span>${name}</span><small>${detail}</small></span>${icon('chevron')}</a>`;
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
  // Quick numbers, each opening the place it counts.
  const allReleases = accessiblePublished.filter((page) => page.kind === 'release');
  const thisMonth = allReleases.filter(
    (page) => now - new Date(page.published_at) < 30 * 24 * 60 * 60 * 1000,
  ).length;
  const sops = accessiblePublished.filter((page) => page.kind === 'sop').length;
  const platforms = new Set(
    allReleases.map((page) => page.release_snapshot?.project).filter(Boolean),
  ).size;
  const unread = state.unreadNoticeCount || 0;
  const libraryHref = state.pages.some((page) => !page._readOnly) ? '#/workspace' : '#/browse';
  const stat = (href, glyph, value, label) =>
    `<a class="home-stat" href="${href}"><span class="home-stat-icon">${icon(glyph)}</span><strong>${value}</strong><small>${label}</small></a>`;
  const stats = state.member
    ? `<section class="home-stats" aria-label="At a glance">${stat('#/notifications', 'bell', unread, unread === 1 ? 'Unread update' : 'Unread updates')}${stat('#/releases', 'release', thisMonth, thisMonth === 1 ? 'Release in 30 days' : 'Releases in 30 days')}${stat(`${libraryHref}?kind=sop`, 'sop', sops, sops === 1 ? 'SOP' : 'SOPs')}${stat('#/releases', 'grid', platforms, platforms === 1 ? 'Platform' : 'Platforms')}</section>`
    : '';
  return `<main id="main" class="home"><div class="home-intro">${state.member ? `<p class="home-date">${today}</p>` : ''}<h1>${firstName ? `${greeting}, ${e(firstName)}` : 'Hoora knowledge, in one place.'}</h1><form id="home-search-form" class="home-search" action="/search" method="get" role="search">${icon('search')}<label class="sr-only" for="home-query">Search knowledge</label><input id="home-query" name="q" type="search" placeholder="Search releases, SOPs and docs…" maxlength="200" autocomplete="off" aria-controls="home-search-results"></form></div><section class="home-search-results" id="home-search-results" aria-label="Search results" hidden><p id="home-search-status" class="search-status" role="status" aria-live="polite"></p><div id="home-results" class="search-result-list"></div></section><div id="home-content">${stats}<div class="home-columns">${list(
    'Latest releases',
    '#/releases',
    releases,
    (page) =>
      row(
        link(page),
        releaseIcon(page),
        `${e(platformName(page.release_snapshot?.project || page.title))} <em>v${e(versionKey(page.version))}</em>`,
        date(page.published_at),
      ),
  )}${list(
    'Recently updated',
    state.pages.some((page) => !page._readOnly) ? '#/workspace' : '#/browse',
    documents,
    (page) =>
      row(
        link(page),
        docIcon(page),
        e(page.title),
        e(state.types.find((type) => type.key === page.kind)?.name || 'Document'),
      ),
  )}</div></div></main>`;
}
