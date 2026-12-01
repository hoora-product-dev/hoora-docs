/**
 * Home: a greeting for the time of day with today's date, one search, a card for each platform
 * (its latest version and date, opening that platform's releases), then the latest releases
 * and recently updated documents. With both, they sit side by side; with only one
 * kind, that list takes the full width in two columns; with neither, a short note.
 * releaseIcon / docIcon: the icon for a release or a document.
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
  platforms = [],
}) {
  // The database only returns documents this member can open.
  const accessiblePublished = state.member ? state.published : [];
  const allReleases = accessiblePublished.filter((page) => page.kind === 'release'),
    allDocuments = accessiblePublished
      .filter((page) => page.kind !== 'release')
      .sort(
        (a, b) =>
          new Date(b.updated_at || b.published_at) - new Date(a.updated_at || a.published_at),
      );
  // One kind only: it gets the whole width, so show an even six (two columns of three).
  const single = !allReleases.length !== !allDocuments.length;
  const releases = allReleases.slice(0, single ? 6 : 5),
    documents = allDocuments.slice(0, single ? 6 : 5);
  const list = (title, href, items, row) =>
    items.length
      ? `<section class="home-list${single ? ' wide' : ''}"><div><h2>${title}</h2><a href="${href}">View all ${icon('chevron')}</a></div>${items.map(row).join('')}</section>`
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
  const lists = `${list('Latest releases', '#/releases', releases, (page) =>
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
  )}`;
  const platformCards = platforms.length
    ? `<section class="home-platforms" aria-labelledby="home-platforms-title"><div class="home-section-heading"><h2 id="home-platforms-title">Platforms</h2><a href="#/releases">All release notes ${icon('chevron')}</a></div><div class="platform-grid">${platforms
        .map(
          (p) =>
            `<a class="platform-card" href="${p.href}">${p.icon}<span class="platform-card-copy"><strong>${e(p.name)}</strong><span>v${e(p.version)}<small> · ${e(p.date)}</small></span></span><small class="platform-card-count">${p.count} ${p.count === 1 ? 'release' : 'releases'}</small></a>`,
        )
        .join('')}</div></section>`
    : '';
  const empty =
    state.member && !lists
      ? `<section class="home-empty">${icon('book')}<h2>Nothing here yet</h2><p>Release notes, SOPs and documents will show up here as soon as they are published.</p></section>`
      : '';
  return `<main id="main" class="home"><div class="home-intro">${state.member ? `<p class="home-date">${today}</p>` : ''}<h1>${firstName ? `${greeting}, ${e(firstName)}` : 'Hoora knowledge, in one place.'}</h1><form id="home-search-form" class="home-search" action="/search" method="get" role="search">${icon('search')}<label class="sr-only" for="home-query">Search knowledge</label><input id="home-query" name="q" type="search" placeholder="Search releases, SOPs and docs…" maxlength="200" autocomplete="off" aria-controls="home-search-results"></form></div><section class="home-search-results" id="home-search-results" aria-label="Search results" hidden><p id="home-search-status" class="search-status" role="status" aria-live="polite"></p><div id="home-results" class="search-result-list"></div></section><div id="home-content">${platformCards}<div class="home-columns${single ? ' single' : ''}">${lists}${empty}</div></div></main>`;
}
