// Hoora's one release-note format.
//   - normalizeReleaseNote: puts any note into the format by rule, keeping its words.
//   - formatReleaseNote: Hoora Assist turns rough notes into the format, then the rule pass
//     makes the result exact. The notes are the only source: nothing is invented, and the
//     person reviews the result before saving.
const models = ['openai/gpt-5-mini', 'openai/gpt-5.4-nano'];
const JIRA = 'https://hooratechteam.atlassian.net/browse/';
const KEY = /\b([A-Z][A-Z0-9]{1,9}-\d{1,6})\b/;

/** The format every release section follows. The page already shows platform, version and section. */
export const RELEASE_NOTE_FORMAT = `## Area name (optional, only to group related changes)

### 1. HCUS-1234 — Short, clear title of the change

**Status:** Done · **Ticket:** [Open in Jira](${JIRA}HCUS-1234)

**What changed**

- One outcome per line, in plain words.
- What the user or team can now do, not how it was built.

**Evidence:** [Figma](https://www.figma.com/…) · [QA video](https://…)

### 2. HCUS-1235 — Next change

**Status:** In progress · **Ticket:** [Open in Jira](${JIRA}HCUS-1235)

**What changed**

- …`;

const STATUS_HEADING =
  /^[^a-z0-9]*(released|shipped|done|completed|in progress|work in progress|planned|upcoming|blocked|carried forward|known issues)\s*$/i;
const clean = (text) =>
  String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
const statusWord = (text) => {
  const value = clean(String(text || '').replace(/[`*_]/g, ''));
  if (!value) return '';
  if (/^(done|released|shipped|complete|completed|closed|live|resolved)$/i.test(value))
    return 'Done';
  if (/progress|review|qa|testing|development|dev\b/i.test(value)) return 'In progress';
  if (/blocked/i.test(value)) return 'Blocked';
  return value[0].toUpperCase() + value.slice(1);
};
const fromJira = (ticket) =>
  !ticket
    ? ''
    : ticket.category === 'done'
      ? 'Done'
      : ticket.category === 'new'
        ? 'To do'
        : 'In progress';

/** "[HCUS-1](url) · Title", "HCUS-1 — Title", "Title" → { key, title }. */
function parseChangeHeading(text) {
  let rest = clean(text).replace(/^\d+[.)]\s*/, '');
  let key = '';
  const linked = rest.match(/^\[([A-Z][A-Z0-9]{1,9}-\d{1,6})\]\([^)]*\)\s*/);
  if (linked) {
    key = linked[1];
    rest = rest.slice(linked[0].length);
  } else {
    const plain = rest.match(/^([A-Z][A-Z0-9]{1,9}-\d{1,6})\b\s*/);
    if (plain) {
      key = plain[1];
      rest = rest.slice(plain[0].length);
    }
  }
  const title = rest
    .replace(/^[·•|:—–-]\s*/, '')
    .replace(/^clone\s*-\s*/i, '')
    .trim();
  return { key, title: title || key };
}

/** Sentences of a paragraph as bullets (keeps the words). */
const sentences = (text) =>
  clean(text)
    .split(/(?<=[.!?])\s+(?=[A-Z0-9*"“(])/)
    .map((s) => s.trim())
    .filter(Boolean);

/**
 * Any release note → the standard format, keeping its words. tickets: { KEY: { summary,
 * status, category } } from Jira (read only), used only for missing titles and statuses.
 * Running it again on its own output changes nothing.
 */
export function normalizeReleaseNote(markdown, tickets = {}) {
  const lines = String(markdown || '')
    .replace(/\r\n?/g, '\n')
    .replace(/&amp;/g, '&')
    .split('\n');
  const intro = []; // summary text before the first change
  const blocks = []; // { type: 'group', title } | { type: 'change', key, title, status, body: [] }
  let current = null;
  let groupStatus = '';
  let skipping = false; // inside a dropped "Contributors" footer
  let introLabel = '';
  let collecting = ''; // inside a list of links under "Evidence", "References" or "Figma"
  const LINK_LABEL =
    /^(evidence|references|evidence\s*\/\s*references|figma|design|links|proof)\b[^a-z]*$/i;
  const addLinks = (text, label) => {
    for (const [, name, url] of text.matchAll(/\[([^\]]+)\]\(([^)\s]+)\)/g)) {
      if (current.links.some((link) => link.url === url)) continue;
      let title = clean(name);
      if (/figma|design/i.test(label) && !/figma/i.test(title)) title = 'Figma';
      current.links.push({ title, url });
    }
  };
  const push = (line) => {
    if (current) current.body.push(line);
    else intro.push(line);
  };
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      const level = heading[1].length,
        text = clean(heading[2]);
      skipping = false;
      collecting = '';
      if (current && level >= 3 && LINK_LABEL.test(text)) {
        collecting = text;
        continue;
      }
      // The note's own title ("Release Notes – 5.12.0"); the page shows it. Other top
      // headings are areas.
      if (level === 1 && /release|sprint|notes/i.test(text)) continue;
      if (level === 1) {
        blocks.push({ type: 'group', title: text });
        groupStatus = ''; // a new area starts without a status group
        current = null;
        continue;
      }
      if (/^contributors$/i.test(text)) {
        skipping = true;
        continue;
      }
      if (STATUS_HEADING.test(text)) {
        groupStatus = statusWord(text.replace(/^[^a-z]*/i, ''));
        if (/known issues/i.test(text)) groupStatus = '';
        current = null;
        continue;
      }
      if (/^(key updates|changes|what'?s new|release notes?)$/i.test(text)) {
        current = null;
        continue;
      }
      if (/^(overview|summary|impact)$/i.test(text) && !current) {
        introLabel = text[0].toUpperCase() + text.slice(1).toLowerCase();
        intro.push('', `**${introLabel}**`, '');
        continue;
      }
      if (/^(overview|summary|impact)$/i.test(text)) {
        current = null;
        intro.push('', `**${text[0].toUpperCase() + text.slice(1).toLowerCase()}**`, '');
        continue;
      }
      if (level === 2 && !KEY.test(text) && !/^\d+[.)]/.test(text)) {
        blocks.push({ type: 'group', title: text });
        groupStatus = ''; // a new area starts without a status group
        current = null;
        continue;
      }
      const { key, title } = parseChangeHeading(text);
      current = { type: 'change', key, title, status: '', group: groupStatus, body: [], links: [] };
      blocks.push(current);
      continue;
    }
    if (skipping) continue;
    if (collecting && current) {
      if (!line.trim()) continue;
      if (/^\s*[-*]\s+\[[^\]]+\]\([^)]+\)\s*$/.test(line)) {
        addLinks(line, collecting);
        continue;
      }
      collecting = '';
    }
    const label = line.match(/^\s*\*\*([^*]+?)\s*:?\s*\*\*\s*:?\s*(.*)$/);
    if (current && label && LINK_LABEL.test(clean(label[1]))) {
      if (label[2].trim()) addLinks(label[2], label[1]);
      else collecting = label[1];
      continue;
    }
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) continue; // dividers
    if (/^\s*[*_]?sprint\b.*[*_]?\s*$/i.test(line) && !current) continue; // "*Sprint 5.13.0 · …*"
    if (/^\s*©/.test(line)) continue;
    // "**HADM-735 (Done) -** text": a change written as one paragraph.
    const inline = line.match(
      /^\*\*\s*([A-Z][A-Z0-9]{1,9}-\d{1,6})\s*(?:\(([^)]*)\))?\s*[-–—:]?\s*\*\*\s*[-–—:]?\s*(.*)$/,
    );
    if (inline) {
      const [, key, status, text] = inline;
      current = {
        type: 'change',
        key,
        title:
          clean(tickets[key]?.summary).replace(/^clone\s*-\s*/i, '') ||
          sentences(text)[0]?.replace(/[.]$/, '') ||
          key,
        status: statusWord(status),
        group: groupStatus,
        body: ['**What changed**', '', ...sentences(text).map((s) => '- ' + s)],
        links: [],
      };
      blocks.push(current);
      current = null; // following lines are separate paragraphs
      continue;
    }
    // "**Status:** Done · **Ticket:** [Open in Jira](…)": rewritten below from the parsed values.
    const meta = line.match(/^\s*\*\*status:?\*\*:?\s*(.*)$/i);
    if (meta && current) {
      const [value] = meta[1].split(/\s*·\s*/);
      current.status = statusWord(value);
      continue;
    }
    push(line);
  }

  const out = [];
  const tidy = (body) => {
    const text = body
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    return text ? text.split('\n') : [];
  };
  const introText = tidy(intro);
  if (introText.length) out.push(...introText, '');
  let number = 0;
  for (const block of blocks) {
    if (block.type === 'group') {
      out.push(`## ${block.title}`, '');
      continue;
    }
    number += 1;
    const ticket = tickets[block.key];
    const status = block.status || block.group || fromJira(ticket) || 'Done';
    out.push(`### ${number}. ${block.key ? `${block.key} — ` : ''}${block.title}`, '');
    out.push(
      `**Status:** ${status}${block.key ? ` · **Ticket:** [Open in Jira](${JIRA}${block.key})` : ''}`,
      '',
    );
    const body = tidy(block.body);
    const firstContent = body.findIndex((l) => l.trim());
    const labelled = body.some((l) => /^\s*\*\*what changed\*\*\s*$/i.test(l));
    if (!labelled && firstContent >= 0 && !/^\s*\*\*evidence:?\*\*/i.test(body[firstContent]))
      body.splice(firstContent, 0, '**What changed**', '');
    if (body.length) out.push(...body, '');
    if (block.links.length) {
      // Two links with the same name ("Figma", "Figma") read as "Figma 1", "Figma 2".
      const base = (title) => title.replace(/\s+\d+$/, '');
      const counts = {};
      for (const link of block.links)
        counts[base(link.title)] = (counts[base(link.title)] || 0) + 1;
      const seen = {};
      const names = block.links.map((link) => {
        const name = base(link.title);
        if (counts[name] < 2) return link.title;
        seen[name] = (seen[name] || 0) + 1;
        return `${name} ${seen[name]}`;
      });
      out.push(
        '**Evidence:** ' + block.links.map((link, i) => `[${names[i]}](${link.url})`).join(' · '),
        '',
      );
    }
  }
  // Groups left without changes (e.g. a trailing area heading) are dropped.
  const text = out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text.replace(/^## [^\n]+\n\n(?=## |$)/gm, '').trim() + '\n';
}

const instructions = `You format release notes for Hoora's internal release site. Rewrite the notes you are given into exactly this Markdown format:

${RELEASE_NOTE_FORMAT}

Rules:
- Use only facts in the notes. Never invent tickets, links, statuses, changes, people or dates. If a ticket key is missing, write "### N. Title" and leave the ticket out.
- Do not add a release, platform or sprint title, and no contributors or copyright footer; the page shows those.
- Number every change 1, 2, 3 … through the whole note. Heading: "### N. KEY — Title".
- "## Area" headings are optional, only when the notes group changes by area. Never use status headings such as "Released".
- Status is Done, In progress or Blocked (Done unless the notes say otherwise).
- The Jira link is ${JIRA}KEY.
- "What changed": 1 to 5 bullets, each one outcome in plain English, at most about 25 words. Keep important specifics (screens, flows, cities, prices, limits) from the notes.
- Put Figma, QA videos and other links on one "**Evidence:**" line as named links separated by " · ".
- Each link belongs only to the change it is written under in the notes. Never copy a link onto other changes; leave out "**Evidence:**" for a change that has no link of its own.
- Keep the exact meaning. "Same as before" or "kept" means retained, never "restored" or "fixed". Do not upgrade or soften what was done.
- Professional and neutral. No emojis. Output only the Markdown.`;

/** notes: the section's Markdown as written; context: platform, version, section names. */
export async function formatReleaseNote({ notes, platform = '', version = '', section = '' }) {
  const token = process.env.AI_GATEWAY_API_KEY || process.env.VERCEL_OIDC_TOKEN;
  if (!token) throw new Error('Hoora Assist is not configured yet.');
  const source = String(notes || '').trim();
  if (source.length < 20) throw new Error('Write or paste the notes first, then format them.');
  // Notes already written as numbered changes ("### 1. HCUS-1 — Title") only need tidying by
  // rule, which keeps every word and is instant. Anything rougher goes to Hoora Assist.
  const changeHeadings = source.match(/^#{2,4}\s+\d+[.)]\s+\S/gm) || [];
  const keyLines =
    source.match(/^\*\*[A-Z][A-Z0-9]{1,9}-\d{1,6}\s*(\([^)]*\))?\s*[-–—:]?\*\*/gm) || [];
  if (changeHeadings.length + keyLines.length >= 1) return normalizeReleaseNote(source);
  const context = [
    platform && `Platform: ${platform}`,
    version && `Version: ${version}`,
    section && `Section: ${section}`,
  ]
    .filter(Boolean)
    .join('\n');
  for (const model of models) {
    try {
      const response = await fetch('https://ai-gateway.vercel.sh/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: instructions },
            { role: 'user', content: `${context}\n\nNotes:\n${source.slice(0, 60000)}` },
          ],
          reasoning: { effort: 'minimal' },
          max_tokens: 16000,
        }),
        signal: AbortSignal.timeout(110000),
      });
      if (!response.ok) continue;
      const result = await response.json();
      const markdown = cleanMarkdown(result.choices?.[0]?.message?.content);
      if (markdown) return normalizeReleaseNote(markdown);
    } catch {
      // Try the next model.
    }
  }
  throw new Error('Hoora Assist could not format these notes right now. Please try again.');
}

/** The model's answer without code fences; null unless it has at least one change. */
export function cleanMarkdown(text) {
  const markdown = String(text || '')
    .trim()
    .replace(/^```(?:markdown|md)?\s*\n/i, '')
    .replace(/\n```\s*$/, '')
    .trim();
  return /^###\s/m.test(markdown) ? markdown : null;
}
