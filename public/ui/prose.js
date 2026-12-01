/**
 * Reading pages (release notes and documents): gives the rendered Markdown a clear structure
 * without changing its words.
 *   - Each change ("1. HCUS-1961 — Title" and what follows it) becomes a card, with the
 *     ticket key as a chip.
 *   - "Status: Done · Ticket: Open in Jira" becomes a row with a coloured status chip.
 *   - A paragraph that is only a bold label ("What changed") becomes a small label.
 *   - Status headings ("✅ Released") become section labels; tables scroll on narrow screens.
 * Safe to run more than once.
 */
const TICKET = /\b([A-Z][A-Z0-9]{1,9}-\d{1,6})\b/;
const STATUS_TONE = [
  [/done|released|shipped|live|complete/i, 'good'],
  [/progress|review|testing|qa|pending|planned/i, 'warn'],
  [/blocked|failed|rolled back|reverted|cancel/i, 'bad'],
];

function chipFor(text) {
  const value = text.trim();
  const tone = STATUS_TONE.find(([pattern]) => pattern.test(value))?.[1] || 'neutral';
  const chip = document.createElement('span');
  chip.className = `status-chip status-${tone}`;
  chip.textContent = value;
  return chip;
}

/** "1. HCUS-1961 — Title": the number fades, the key becomes a chip, the title stays. */
function decorateChangeHeading(heading) {
  const text = heading.textContent;
  const key = text.match(TICKET)?.[1];
  const title = text
    .replace(/^\s*\d+[.)]\s*/, '')
    .replace(key || '\u0000', '')
    .replace(/^\s*[·•|—–:-]\s*/, '')
    .trim();
  const parts = [];
  const number = document.createElement('span');
  number.className = 'change-num';
  number.textContent = heading.dataset.number || '';
  if (number.textContent) parts.push(number);
  if (key) {
    const chip = document.createElement('span');
    chip.className = 'ticket-key';
    chip.textContent = key;
    parts.push(chip);
  }
  const name = document.createElement('span');
  name.className = 'change-title';
  name.textContent = title || text.trim();
  parts.push(name);
  heading.replaceChildren(...parts);
}

/** "Status: Done · Ticket: Open in Jira" as a tidy row of labelled values. */
function decorateMeta(paragraph) {
  const labels = [...paragraph.querySelectorAll(':scope > strong')];
  if (!labels.length || !/^status:?$/i.test(labels[0].textContent.trim())) return;
  paragraph.classList.add('change-meta');
  for (const label of labels) {
    label.classList.add('meta-label');
    label.textContent = label.textContent.replace(/:\s*$/, '');
    if (/^status$/i.test(label.textContent.trim())) {
      const value = label.nextSibling;
      if (value?.nodeType === Node.TEXT_NODE) {
        const [status, ...rest] = value.textContent.split('·');
        value.replaceWith(
          chipFor(status),
          ...(rest.length ? [document.createTextNode('·' + rest.join('·'))] : []),
        );
      }
    }
  }
  // The separators between items become spacing.
  for (const node of [...paragraph.childNodes])
    if (node.nodeType === Node.TEXT_NODE && /^\s*·\s*$/.test(node.textContent))
      node.replaceWith(Object.assign(document.createElement('span'), { className: 'meta-gap' }));
}

function enhance(prose) {
  if (prose.dataset.enhanced) return;
  prose.dataset.enhanced = 'true';
  for (const p of prose.querySelectorAll('p')) {
    const only = p.children.length === 1 && p.firstElementChild.tagName === 'STRONG';
    if (only && p.textContent.trim() === p.firstElementChild.textContent.trim())
      p.classList.add('prose-label');
    else if (
      /^\s*(evidence|references|figma|links)\b/i.test(p.firstElementChild?.textContent || '') &&
      p.firstChild === p.firstElementChild
    )
      p.classList.add('change-links');
    else decorateMeta(p);
  }
  for (const h of prose.querySelectorAll('h2, h3'))
    if (
      /^[^a-z]*(released|shipped|in progress|planned|upcoming|known issues|fixed|bug fixes)\b/i.test(
        h.textContent,
      )
    ) {
      h.classList.add('prose-status');
      if (/in progress|planned|upcoming/i.test(h.textContent)) h.classList.add('prose-status-warn');
      else if (/known issues/i.test(h.textContent)) h.classList.add('prose-status-bad');
    }
  // A change: a heading with a ticket key (or, in a release note, any numbered "### N. Title"),
  // and everything after it up to the next heading or rule. Changes are numbered 1, 2, 3 ….
  const release = prose.classList.contains('release-change-copy');
  let number = 0;
  for (const heading of [...prose.querySelectorAll('h3, h4')]) {
    const text = heading.textContent;
    const isChange =
      TICKET.test(text) || (release && heading.tagName === 'H4' && /^\s*\d+[.)]\s/.test(text));
    if (!isChange || heading.closest('.change-card')) {
      if (release && heading.tagName === 'H3' && !heading.classList.contains('prose-status'))
        heading.classList.add('change-group');
      continue;
    }
    number += 1;
    heading.dataset.number = String(number);
    const card = document.createElement('section');
    card.className = 'change-card';
    heading.before(card);
    let next = heading.nextSibling;
    card.append(heading);
    while (next && !(next.nodeType === 1 && /^(H1|H2|H3|H4|HR)$/.test(next.tagName))) {
      const after = next.nextSibling;
      card.append(next);
      next = after;
    }
    if (next?.tagName === 'HR') next.remove();
    heading.classList.add('change-heading');
    decorateChangeHeading(heading);
  }
  // A closing "Contributors" block (and a "© Hoora" line) is a quiet footer, not a heading.
  const credits = [...prose.querySelectorAll(':scope > h2, :scope > h3')].find((h) =>
    /^\s*contributors\s*$/i.test(h.textContent),
  );
  if (credits) {
    const footer = document.createElement('footer');
    footer.className = 'note-footer';
    credits.before(footer);
    let next = credits;
    while (next && !(next !== credits && next.nodeType === 1 && /^H[1-4]$/.test(next.tagName))) {
      const after = next.nextSibling;
      footer.append(next);
      next = after;
    }
  }
  for (const table of prose.querySelectorAll('table')) {
    if (table.parentElement.classList.contains('table-scroll')) continue;
    const wrap = document.createElement('div');
    wrap.className = 'table-scroll';
    table.before(wrap);
    wrap.append(table);
  }
}

export function enhanceProse(root = document) {
  for (const prose of root.querySelectorAll(
    '.release-change-copy, .document-prose, .upcoming-ticket-description',
  ))
    enhance(prose);
}

/**
 * Release pages: an "On this page" list of every change, grouped by section, beside the text
 * on wide screens. It highlights the change being read.
 */
let tocObserver = null;
export function releaseToc(root = document) {
  const body = root.querySelector('.native-release-body');
  if (!body || body.querySelector(':scope > .release-toc')) return;
  tocObserver?.disconnect();
  tocObserver = null;
  const used = new Set();
  const groups = [...body.querySelectorAll(':scope > .release-section')]
    .map((section) => {
      const name = section.querySelector('.release-section-heading h2')?.textContent.trim() || '';
      const items = [...section.querySelectorAll('.change-card')].map((card) => {
        const key = card.querySelector('.ticket-key')?.textContent.trim() || '';
        let id = 'change-' + (key || 'item').toLowerCase().replace(/[^a-z0-9]+/g, '-');
        while (used.has(id)) id += '-x';
        used.add(id);
        card.id = id;
        return { id, title: card.querySelector('.change-title')?.textContent.trim() || key };
      });
      return { name, items };
    })
    .filter((group) => group.items.length);
  if (groups.reduce((sum, group) => sum + group.items.length, 0) < 2) return;
  const nav = document.createElement('nav');
  nav.className = 'release-toc';
  nav.setAttribute('aria-label', 'On this page');
  const heading = document.createElement('p');
  heading.className = 'release-toc-heading';
  heading.textContent = 'On this page';
  nav.append(heading);
  for (const group of groups) {
    if (groups.length > 1) {
      const label = document.createElement('p');
      label.className = 'release-toc-group';
      label.textContent = group.name;
      nav.append(label);
    }
    const list = document.createElement('ul');
    for (const item of group.items) {
      const li = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.target = item.id;
      button.title = item.title;
      button.textContent = item.title;
      li.append(button);
      list.append(li);
    }
    nav.append(list);
  }
  nav.addEventListener('click', (event) => {
    const target = event.target.closest('button[data-target]');
    if (!target) return;
    document.getElementById(target.dataset.target)?.scrollIntoView({
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      block: 'start',
    });
  });
  body.prepend(nav);
  if (!('IntersectionObserver' in window)) return;
  const buttons = new Map([...nav.querySelectorAll('button')].map((b) => [b.dataset.target, b]));
  tocObserver = new IntersectionObserver(
    (entries) => {
      const visible = entries.filter((entry) => entry.isIntersecting);
      if (!visible.length) return;
      visible.sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
      for (const button of buttons.values()) button.classList.remove('active');
      const active = buttons.get(visible[0].target.id);
      if (!active) return;
      active.classList.add('active');
      const box = nav.getBoundingClientRect(),
        row = active.getBoundingClientRect();
      if (row.top < box.top || row.bottom > box.bottom)
        nav.scrollTop += row.top - box.top - box.height / 3;
    },
    { rootMargin: '-120px 0px -60% 0px' },
  );
  for (const id of buttons.keys()) {
    const card = document.getElementById(id);
    if (card) tocObserver.observe(card);
  }
}
