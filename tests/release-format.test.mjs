import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeReleaseNote, cleanMarkdown } from '../server/release-format.js';

const jira = 'https://hooratechteam.atlassian.net/browse/';

test('Older notes take the standard format and keep every word', () => {
  const before = `## Car wash and packages

### 1. [HCUS-1538](${jira}HCUS-1538) · Instant Wash Convergence

- Integrated Instant Wash into the regular booking journey.

**Evidence:** [QA Video](https://example.com/v)`;
  const after = normalizeReleaseNote(before);
  assert.equal(
    after,
    `## Car wash and packages

### 1. HCUS-1538 — Instant Wash Convergence

**Status:** Done · **Ticket:** [Open in Jira](${jira}HCUS-1538)

**What changed**

- Integrated Instant Wash into the regular booking journey.

**Evidence:** [QA Video](https://example.com/v)
`,
  );
});

test('Note titles, sprint lines, status groups, dividers and footers are removed; numbering runs on', () => {
  const before = `# Hoora Customer App — Release 5.13.0

*Sprint 5.13.0 · Customer App*

## ✅ Released

### 1. HCUS-1 — First &amp; best

**Status:** \`Done\`  ·  **Ticket:** [Open in Jira](${jira}HCUS-1)

**What changed**

- One.

---

## 🚧 In progress

### 1. HCUS-2 — Second

- Two.

## Contributors

Product & Tech Team

© Hoora`;
  const after = normalizeReleaseNote(before);
  assert.match(after, /^### 1\. HCUS-1 — First & best$/m);
  assert.match(after, /^### 2\. HCUS-2 — Second$/m);
  assert.match(after, /^\*\*Status:\*\* In progress · \*\*Ticket:\*\*/m);
  for (const gone of ['# Hoora', 'Sprint', 'Released', 'Contributors', '©', '---'])
    assert.ok(!after.includes(gone), gone);
});

test('Paragraph-style changes get their title from Jira and their text as bullets', () => {
  const after = normalizeReleaseNote(
    '## HADM – Admin Panel\n\n**HADM-735 (Done) -** Added tiers. Partners see their tier.',
    { 'HADM-735': { summary: 'CLONE - Partner Tiering', category: 'done' } },
  );
  assert.match(after, /^### 1\. HADM-735 — Partner Tiering$/m);
  assert.match(after, /^- Added tiers\.$/m);
  assert.match(after, /^- Partners see their tier\.$/m);
});

test('Jira only fills a missing status; a status written in the note wins', () => {
  const tickets = { 'HCUS-9': { category: 'indeterminate' }, 'HCUS-8': { category: 'new' } };
  const after = normalizeReleaseNote(
    `### 1. HCUS-9 — A\n\n- a\n\n### 2. HCUS-8 — B\n\n**Status:** Done\n\n- b`,
    tickets,
  );
  assert.match(after, /HCUS-9 — A\n\n\*\*Status:\*\* In progress/);
  assert.match(after, /HCUS-8 — B\n\n\*\*Status:\*\* Done/);
});

test('Formatting twice changes nothing', () => {
  const once = normalizeReleaseNote(
    '### 1. Garage onboarding\n\n- Added OTP.\n\n## Impact\n\nFaster.',
  );
  assert.equal(normalizeReleaseNote(once), once);
  assert.match(once, /^### 1\. Garage onboarding$/m);
});

test('Only a model answer with changes is accepted', () => {
  assert.equal(cleanMarkdown('Sorry, I cannot help.'), null);
  assert.equal(cleanMarkdown('```markdown\n### 1. A\n```'), '### 1. A');
});

test('Link lists become the change’s one Evidence line, never a change of their own', () => {
  const after = normalizeReleaseNote(`## ⏭️ Carried Forward

### 1. HCUS-5 — Callback

- Added callback.

**Figma**

- [Open design](https://figma.com/a)
- [Open design](https://figma.com/b)

### Evidence / References

- [Proof 1](https://example.com/p)

---

# HPOR – Sales Dashboard

### 2. HPOR-9 — Leads

- Leads.`);
  assert.equal((after.match(/^### /gm) || []).length, 2);
  assert.match(after, /HCUS-5 — Callback\n\n\*\*Status:\*\* Carried forward/i);
  assert.match(after, /HPOR-9 — Leads\n\n\*\*Status:\*\* Done/);
  assert.match(
    after,
    /^\*\*Evidence:\*\* \[Figma 1\]\(https:\/\/figma\.com\/a\) · \[Figma 2\]\(https:\/\/figma\.com\/b\) · \[Proof 1\]\(https:\/\/example\.com\/p\)$/m,
  );
  assert.match(after, /^## HPOR – Sales Dashboard$/m);
  assert.equal(normalizeReleaseNote(after), after);
});

test('The publish prompt appears only for notes that are not in the standard format', async () => {
  const { inStandardFormat } = await import('../public/editor/contribution.js');
  const formatted = normalizeReleaseNote(
    'HCUS-1 — Title\n\n- Did a thing.'.replace(/^/, '### 1. '),
  );
  assert.equal(inStandardFormat(formatted), true);
  assert.equal(inStandardFormat(formatted.replace('### 1.', '### 1\\.')), true);
  assert.equal(inStandardFormat('HCUS-1 banners done, challan same as before'), false);
  assert.equal(inStandardFormat('### HCUS-1 — Title\n\n- Did a thing.'), false);
  assert.equal(inStandardFormat(''), false);
});

test('Markdown pasted into the visual editor as text is repaired, then formatted', () => {
  const broken = [
    '**## ✅ Released**',
    '',
    '**### 1. HCUS-1816 — Headlight Replacement**',
    '',
    '**Status:** Done · **Ticket:** \[Open in Jira\]([<u>https://hooratechteam.atlassian.net/browse/HCUS-1816</u>](https://hooratechteam.atlassian.net/browse/HCUS-1816))',
    '',
    '- Added the bottom sheet.',
    '',
    '**Figma**',
    '',
    '- \[Open design\]([<u>https://figma.com/a</u>](https://figma.com/a))',
    '',
    '### 2. HCUS-1931 — Job Card PDF',
    '',
    '- Added the download.',
  ].join('\n');
  const after = normalizeReleaseNote(broken);
  assert.equal((after.match(/^### \d+\. /gm) || []).length, 2);
  assert.match(after, /^### 1\. HCUS-1816 — Headlight Replacement$/m);
  assert.match(after, /^\*\*Evidence:\*\* \[Figma\]\(https:\/\/figma\.com\/a\)$/m);
  for (const leftover of ['\\[', '<u>', '**#', 'Released'])
    assert.ok(!after.includes(leftover), leftover);
});
