/**
 * Home: one search (with Hoora Assist beside it), the latest releases and recently updated
 * documents. Each row shows its platform or collection icon.
 * releaseIcon / docIcon: the icon for a release or a document. assist: Hoora Assist's face.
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
  assist = '',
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
  const ask = assist
    ? `<button type="button" class="home-assist" data-assistant="toggle" aria-label="Ask Hoora Assist" title="Ask Hoora Assist">${assist}<span>Ask</span></button>`
    : '';
  return `<main id="main" class="home"><div class="home-intro"><h1>${firstName ? `Hi ${e(firstName)}, what are you looking for?` : 'Hoora knowledge, in one place.'}</h1><form id="home-search-form" class="home-search" action="/search" method="get" role="search">${icon('search')}<label class="sr-only" for="home-query">Search knowledge</label><input id="home-query" name="q" type="search" placeholder="Search releases, SOPs and docs…" maxlength="200" autocomplete="off" aria-controls="home-search-results">${ask}</form></div><section class="home-search-results" id="home-search-results" aria-label="Search results" hidden><p id="home-search-status" class="search-status" role="status" aria-live="polite"></p><div id="home-results" class="search-result-list"></div></section><div id="home-content" class="home-columns">${list(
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
  )}</div></main>`;
}
