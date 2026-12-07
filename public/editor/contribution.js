/**
 * Release editor: one complete Markdown note per section (vertical).
 * Each section owner pastes their whole note in one go; tickets, evidence and
 * testing notes live inside the Markdown. Publishing publishes every section
 * that is ready.
 */
import { bindSourceFiles } from './clipboard.js';
import { publishedRoute } from '../router.js';
import { slugify } from '../lib.js';
import { enhanceProse } from '../ui/prose.js';
import { assistantAvatarMarkup } from '../assistant-avatar.js';

/** Section status relative to the published release snapshot. */
export function sectionStatus(entry, published) {
  if (!entry) return { key: 'empty', label: 'No note yet' };
  if (!entry.submitted) return { key: 'draft', label: 'Draft' };
  const live = published?.release_snapshot?.entries?.find((item) => item.id === entry.id);
  if (live && Date.parse(live.updated_at) >= Date.parse(entry.updated_at))
    return { key: 'published', label: 'Published' };
  return { key: 'ready', label: published ? 'Not published yet' : 'Ready to publish' };
}

/** A note already in the standard format: numbered changes, each with a status line. */
export function inStandardFormat(text) {
  const value = String(text || '');
  const headings = value.match(/^#{3}\s+.*$/gm) || [];
  if (!headings.length) return false;
  // The editor may write "### 1\. Title"; both spellings count.
  if (!headings.every((line) => /^#{3}\s+\d+\\?[.)]\s+\S/.test(line))) return false;
  const statuses = value.match(/^\*\*Status:\*\*/gm) || [];
  return statuses.length >= headings.length && !/^#\s/m.test(value);
}

/** A soft prompt with Hoora Assist's face: format the note first, or continue as it is. */
function askToFormat({ action, onFormat, onContinue }) {
  document.querySelector('.format-prompt')?.remove();
  const dialog = document.createElement('dialog');
  dialog.className = 'format-prompt';
  dialog.setAttribute('aria-labelledby', 'format-prompt-title');
  dialog.innerHTML = `<div class="format-prompt-body"><span class="assistant-inline-avatar format-prompt-avatar" aria-hidden="true">${assistantAvatarMarkup}</span><div><h2 id="format-prompt-title">Format this note first?</h2><p>This note isn't in the standard release-note format yet. Hoora Assist can number the changes and add status, ticket and evidence lines. You can check it, or undo it, before you ${action.toLowerCase()}.</p></div></div><div class="format-prompt-actions"><button type="button" class="btn outline" data-choice="continue">${action} as is</button><button type="button" class="btn primary" data-choice="format">Format with Hoora Assist</button></div>`;
  document.body.append(dialog);
  const close = () => {
    dialog.close();
    dialog.remove();
  };
  dialog.addEventListener('click', (event) => {
    const choice = event.target.closest('[data-choice]')?.dataset.choice;
    if (event.target === dialog) return close();
    if (!choice) return;
    close();
    (choice === 'format' ? onFormat : onContinue)();
  });
  dialog.addEventListener('cancel', () => dialog.remove());
  dialog.showModal();
  dialog.querySelector('[data-choice="format"]').focus();
}

export function createContributionEditor({
  state,
  e,
  icon,
  toneIcon,
  date,
  options,
  editorMenu,
  richToolbar,
  markdown,
  loadRichEditor,
  resolveImage,
  upload,
  db,
  load,
  toast,
  hydrateImages,
  canEdit,
  canEditEntry,
  canPublish,
  onPublished,
  formatNote,
}) {
  let mounted = null;
  const route = (releaseId, sectionKey) =>
    '#/contribute/' + releaseId + (sectionKey ? '?section=' + encodeURIComponent(sectionKey) : '');
  /** Active sections configured for a platform, in their configured order. */
  function sections(projectId, include = []) {
    let choices = state.projectSections
      .filter((section) => section.project_id === projectId && section.active)
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((section) => state.verticals.find((vertical) => vertical.id === section.vertical_id))
      .filter(Boolean);
    // A platform without configured sections still needs a usable release editor.
    // Fall back to every active vertical instead of presenting an empty selector.
    if (!choices.length) choices = [...state.verticals];
    for (const id of include)
      if (id && !choices.some((choice) => choice.id === id))
        choices = [...choices, ...state.verticals.filter((vertical) => vertical.id === id)];
    // "None": a note for the whole platform, with no section. Always available.
    if (state.noSection) choices = [...choices, state.noSection];
    return choices;
  }
  const findSection = (id) =>
    state.verticals.find((item) => item.id === id) ||
    (state.noSection?.id === id ? state.noSection : null);
  /** The section picker for a new release: "None" is selected unless you choose a section. */
  const sectionOptions = (choices) =>
    choices
      .map(
        (item) =>
          `<option value="${e(item.id)}" ${item === state.noSection ? 'selected' : ''}>${e(item === state.noSection ? 'None (no section)' : item.name)}</option>`,
      )
      .join('');
  const releaseLabel = (project, page) =>
    `${project?.name || 'Release'} v${String(page?.version || '').replace(/^v/i, '')}`;

  function sectionNav(releaseId, choices, current, published) {
    return choices
      .map((section) => {
        const entry = state.entries.find(
            (item) => item.release_id === releaseId && item.vertical_id === section.id,
          ),
          status = sectionStatus(entry, published);
        return `<a class="section-link ${section.id === current.id ? 'active' : ''}" href="${route(releaseId, slugify(section.name))}" ${section.id === current.id ? 'aria-current="page"' : ''}>${toneIcon(section.icon, section.color)}<span><strong>${e(section.name)}</strong><small class="section-status status-${status.key}">${e(status.label)}</small></span></a>`;
      })
      .join('');
  }

  function newRelease(projectId) {
    const choices = sections(projectId);
    return `<div class="layout editor-layout release-editor-layout"><aside class="sidebar release-sidebar" aria-label="Release navigation"><div class="rail-label">New release</div></aside><main id="main" class="editor release-editor"><div class="editor-top"><nav class="breadcrumbs"><a href="#/releases">Release notes</a>${icon('chevron')}<span>New release</span></nav><div class="editor-top-actions"><button class="btn outline" type="submit" name="intent" value="draft" form="contribution-form">Save draft</button><button class="btn primary" type="submit" name="intent" value="publish" form="contribution-form">Publish</button></div></div><form id="contribution-form" data-release-id="" data-id="" data-revision="0"><div class="release-setup"><div class="field"><label for="release-project">Platform</label><select id="release-project" required>${options(state.projects, projectId, 'Choose a platform')}</select></div><div class="field"><label for="release-version">Version</label><input id="release-version" required maxlength="80" placeholder="5.12.0" inputmode="decimal" autocomplete="off"></div><div class="field"><label for="entry-vertical">Your section</label><select id="entry-vertical" name="vertical_id" required>${sectionOptions(choices)}</select></div></div>${writing('', '')}</form></main></div>`;
  }

  function writing(body, sectionName) {
    return `<section class="editor-main entry-writing"><div class="editor-mode-tabs entry-write-tabs"><div role="tablist" aria-label="Editor view"><button type="button" role="tab" data-entry-view="visual" class="active" aria-selected="true">Write</button><button type="button" role="tab" data-entry-view="source" aria-selected="false">Markdown</button><button type="button" role="tab" data-entry-view="preview" aria-selected="false">Preview</button></div><span class="editor-upload-status" role="status"></span>${formatNote ? `<button type="button" class="btn outline assist-format" data-action="format-note" title="Hoora Assist rewrites your notes in the standard release-note format"><span class="assistant-inline-avatar assist-format-avatar" aria-hidden="true">${assistantAvatarMarkup}</span><span class="assist-format-label">Format with Hoora Assist</span></button>` : ''}</div><div class="contribution-writing" data-view="visual"><div class="source-editor">${richToolbar()}<div class="rich-canvas" data-rich-canvas></div><label class="sr-only" for="entry-body">Markdown source</label><textarea id="entry-body" name="body" class="rich-source" maxlength="100000" spellcheck="false" placeholder="Paste the complete Markdown note here…">${e(body)}</textarea></div><div id="entry-preview" class="markdown-body release-change-copy live-preview" hidden></div></div><input id="entry-attachment" type="file" hidden accept="image/png,image/jpeg,image/webp,.pdf,.txt,.md,.csv,.docx,.xlsx"><p class="error" role="alert"></p></section>`;
  }

  function view(releaseId, sectionKey, setup = {}) {
    if (setup.create === true) {
      const mayPublish =
        typeof canPublish === 'function'
          ? canPublish(state.member?.role)
          : ['admin', 'publisher', 'manager'].includes(state.member?.role);
      if (!mayPublish) throw Error('Release publishing access is required to start a new release.');
      return newRelease(setup.projectId || '');
    }
    const release = state.releases.find((item) => item.id === releaseId),
      page = state.pages.find((item) => item.id === releaseId);
    if (!release || !page) throw Error('This release is unavailable.');
    // Writing release notes: administrators and Product Team managers only.
    const mayWrite = typeof canPublish === 'function' ? canPublish() : canEdit(state.member?.role);
    if (!mayWrite || page._readOnly)
      throw Error('Only administrators and Product Team managers can edit release notes.');
    const project = state.projects.find((item) => item.id === release.project_id),
      published = state.published.find((item) => item.id === releaseId),
      entries = state.entries.filter((item) => item.release_id === releaseId),
      choices = sections(
        release.project_id,
        entries.map((item) => item.vertical_id),
      );
    if (!choices.length) throw Error('An administrator needs to configure release sections first.');
    const current =
      choices.find((item) => slugify(item.name) === sectionKey) ||
      choices.find((item) =>
        entries.some(
          (entry) => entry.vertical_id === item.id && entry.author_id === state.member.id,
        ),
      ) ||
      // A platform without sections (the dashboards) starts on "None".
      (!state.projectSections.some((s) => s.project_id === release.project_id && s.active) &&
        state.noSection) ||
      choices[0];
    const entry = entries.find((item) => item.vertical_id === current.id);
    const status = sectionStatus(entry, published),
      editable = !entry || canEditEntry(entry),
      publishable = page._canPublish === true,
      label = releaseLabel(project, page),
      publishedLink = published ? publishedRoute(published, state.projects) : '',
      pending =
        published &&
        entries.some((item) => item.submitted && sectionStatus(item, published).key === 'ready');
    const menu =
      (publishedLink
        ? `<a href="${publishedLink}${'?section=' + encodeURIComponent(slugify(current.name))}">${icon('link')}<span>View published</span></a>`
        : '') +
      (state.member.role === 'admin'
        ? `<a href="#/edit/${e(releaseId)}?settings=1">${icon('settings')}<span>Release settings</span></a>`
        : '') +
      (entry && editable
        ? `<button type="button" class="danger" data-action="delete-entry" data-id="${e(entry.id)}">${icon('trash')}<span>Remove ${e(current.name)} note</span></button>`
        : '') +
      (state.member.role === 'admin'
        ? `<button type="button" class="danger" data-action="delete-release" data-id="${e(releaseId)}">${icon('trash')}<span>Delete release</span></button>`
        : '');
    const actions = editable
      ? `<button class="btn outline" type="submit" name="intent" value="draft" form="contribution-form">Save draft</button><button class="btn primary" type="submit" name="intent" value="${publishable ? 'publish' : 'ready'}" form="contribution-form">${publishable ? (published ? 'Publish update' : 'Publish release') : 'Submit for publishing'}</button>`
      : publishable && pending
        ? `<button class="btn primary" type="button" data-action="publish-release" data-id="${e(releaseId)}">Publish update</button>`
        : '';
    const meta = entry
      ? `${e(status.label)} · Updated by ${e(entry.updated_name || entry.author_name || 'a teammate')} on ${date(entry.updated_at)}`
      : 'No note yet for this section';
    const body = editable
      ? `<form id="contribution-form" data-release-id="${e(releaseId)}" data-id="${e(entry?.id || '')}" data-revision="${entry?.revision || 0}" data-section="${e(slugify(current.name))}"><input type="hidden" name="vertical_id" value="${e(current.id)}"><input type="hidden" name="submitted" value="${entry?.submitted ? 'true' : 'false'}">${writing(entry?.body || '', current.name)}<p class="statusbar" id="contribution-save-status" role="status">${entry ? '' : 'Not saved yet'}</p></form>`
      : `<div class="notice">${icon('lock')}<span>${e(entry.author_name || 'Another teammate')} owns this section. They or an administrator can edit it.</span></div><div class="prose release-readonly-note">${markdown(entry.body)}</div>`;
    return `<div class="layout editor-layout release-editor-layout"><aside class="sidebar release-sidebar" aria-label="Release sections"><a class="sidelink" href="${publishedLink || '#/releases'}">${icon('back')}<span>${e(label)}</span></a><div class="rail-label">Sections</div><nav class="section-nav">${sectionNav(releaseId, choices, current, published)}</nav></aside><main id="main" class="editor release-editor"><div class="editor-top"><nav class="breadcrumbs"><a href="#/releases">Release notes</a>${icon('chevron')}<a href="${publishedLink || '#/releases'}">${e(label)}</a></nav><div class="editor-top-actions">${actions}${menu ? editorMenu(icon, menu) : ''}</div></div><nav class="section-tabs" aria-label="Release sections">${choices.map((section) => `<a class="${section.id === current.id ? 'active' : ''}" href="${route(releaseId, slugify(section.name))}">${e(section.name)}</a>`).join('')}</nav><header class="release-editor-heading">${toneIcon(current.icon, current.color)}<div><h1>${e(current.name)}</h1><p>${meta}</p></div></header>${body}</main></div>`;
  }

  const releaseCreations = new WeakMap();
  async function ensureRelease() {
    const form = document.querySelector('#contribution-form');
    if (!form) throw Error('Open the release editor before adding a file.');
    if (form.dataset.releaseId) return form.dataset.releaseId;
    if (releaseCreations.has(form)) return releaseCreations.get(form);
    const project = form.querySelector('#release-project'),
      version = form.querySelector('#release-version'),
      section = form.querySelector('#entry-vertical');
    for (const field of [project, version, section])
      if (!field?.reportValidity()) throw Error('Choose a platform, version and section first.');
    const existing = state.releases.find(
      (item) =>
        item.project_id === project.value &&
        item.version === version.value.trim().replace(/^v(?=\d)/i, ''),
    );
    if (existing) {
      form.dataset.releaseId = existing.id;
      return existing.id;
    }
    project.disabled = true;
    version.readOnly = true;
    const creatingRelease = (async () => {
      const id = await db('rpc/docs_create_release', '', {
        method: 'POST',
        body: { project: project.value, release_version: version.value, description: '' },
      });
      form.dataset.releaseId = id;
      if (!form.isConnected)
        throw Error('This editor was closed. Your draft is available in release notes.');
      state.dirty = true;
      return id;
    })();
    releaseCreations.set(form, creatingRelease);
    try {
      return await creatingRelease;
    } catch (error) {
      project.disabled = false;
      version.readOnly = false;
      throw error;
    } finally {
      releaseCreations.delete(form);
    }
  }

  function mount() {
    mounted?.destroy();
    mounted = null;
    const form = document.querySelector('#contribution-form');
    if (!form) return;
    form.noValidate = true;
    form.querySelector('#release-project')?.addEventListener('change', (event) => {
      form.querySelector('#entry-vertical').innerHTML = sectionOptions(
        sections(event.target.value),
      );
    });
    const root = form.querySelector('.entry-writing'),
      source = form.querySelector('#entry-body'),
      layout = form.querySelector('.contribution-writing'),
      preview = form.querySelector('#entry-preview');
    const renderPreview = () => {
      preview.innerHTML = source.value.trim()
        ? markdown(source.value)
        : '<p class="preview-placeholder">Nothing to preview yet.</p>';
      // The preview reads exactly like the published page.
      delete preview.dataset.enhanced;
      enhanceProse(preview.parentElement);
      hydrateImages();
    };
    let applyingFormat = false;
    let afterFormat = () => {};
    const update = () => {
      state.dirty = true;
      if (!applyingFormat) afterFormat();
      if (!preview.hidden) renderPreview();
    };
    loadRichEditor()
      .then(({ mountRichEditor }) => {
        if (root.isConnected)
          mounted = mountRichEditor({
            root,
            textarea: source,
            resolveImage,
            onChange: update,
            onUpload: async (file) => upload(file, await ensureRelease(), { insert: false }),
            onError: (error) => toast(error.message, true),
          });
      })
      .catch((error) => toast(error.message, true));
    const modes = () => {
      const mode = layout.dataset.view || 'visual';
      source.hidden = mode !== 'source';
      root.querySelector('[data-rich-canvas]').hidden = mode !== 'visual';
      root.querySelector('.rich-toolbar').hidden = mode !== 'visual';
      preview.hidden = mode !== 'preview';
      if (!preview.hidden) renderPreview();
    };
    modes();
    form.querySelectorAll('[data-entry-view]').forEach((b) =>
      b.addEventListener('click', () => {
        if (layout.dataset.view === 'source' && b.dataset.entryView !== 'source')
          mounted?.setMarkdown(source.value);
        layout.dataset.view = b.dataset.entryView;
        form.querySelectorAll('[data-entry-view]').forEach((x) => {
          x.classList.toggle('active', x === b);
          x.setAttribute('aria-selected', String(x === b));
        });
        modes();
      }),
    );
    source.addEventListener('input', update);
    // Hoora Assist rewrites the notes into the standard format; the person reviews the result
    // and can undo it before saving.
    const formatButton = form.querySelector('[data-action="format-note"]');
    const formatLabel = formatButton?.querySelector('.assist-format-label');
    const formatAvatar = formatButton?.querySelector('.assist-format-avatar');
    let beforeFormat = null;
    const setLabel = (text) => {
      if (formatLabel) formatLabel.textContent = text;
    };
    // Any edit after formatting keeps the edit: Undo is offered only until the next change.
    afterFormat = () => {
      if (beforeFormat === null) return;
      beforeFormat = null;
      setLabel('Format with Hoora Assist');
    };
    const setNote = (value) => {
      applyingFormat = true;
      try {
        mounted?.setMarkdown(value);
        // The editor may re-encode characters (& as &amp;); the Markdown keeps the clean text.
        source.value = value;
        update();
      } finally {
        applyingFormat = false;
      }
    };
    const chosen = (field) =>
      field?.value && field.value !== state.noSection?.id
        ? field.selectedOptions?.[0]?.textContent?.trim() || ''
        : '';
    formatButton?.addEventListener('click', async () => {
      if (beforeFormat !== null) {
        setNote(beforeFormat);
        beforeFormat = null;
        setLabel('Format with Hoora Assist');
        toast('Your original notes are back.');
        return;
      }
      const notes = (
        layout.dataset.view === 'visual' && mounted ? mounted.getMarkdown() : source.value
      ).trim();
      if (notes.length < 20) {
        toast('Write or paste the release details first, then format them.', true);
        (layout.dataset.view === 'visual' ? mounted : source)?.focus?.();
        return;
      }
      const release = state.releases.find((item) => item.id === form.dataset.releaseId);
      const platform =
        state.projects.find((item) => item.id === release?.project_id)?.name ||
        chosen(form.querySelector('#release-project'));
      formatButton.disabled = true;
      formatButton.setAttribute('aria-busy', 'true');
      formatAvatar?.classList.add('thinking-avatar');
      setLabel('Formatting…');
      try {
        const result = await formatNote({
          notes,
          platform,
          version: release?.version || form.querySelector('#release-version')?.value.trim() || '',
          section: chosen(form.querySelector('#entry-vertical')) || '',
        });
        if (!form.isConnected) return;
        beforeFormat = notes;
        setNote(result.markdown);
        setLabel('Undo formatting');
        const count = result.changes
          ? `${result.changes} change${result.changes === 1 ? '' : 's'}`
          : 'your notes';
        toast(
          result.warnings?.length
            ? `Formatted ${count}. Please check: ${result.warnings.join(' ')}`
            : `Formatted ${count}. Check it, then save.`,
          Boolean(result.warnings?.length),
        );
      } catch (error) {
        setLabel('Format with Hoora Assist');
        toast(error.message, true);
      } finally {
        formatButton.disabled = false;
        formatButton.removeAttribute('aria-busy');
        formatAvatar?.classList.remove('thinking-avatar');
      }
    });
    bindSourceFiles({
      source,
      upload: async (file) => upload(file, await ensureRelease(), { insert: false }),
      onChange: update,
      onError: (error) => toast(error.message, true),
    });
    form.addEventListener('input', () => (state.dirty = true));
    form.addEventListener('change', () => (state.dirty = true));
    form.querySelector('#entry-attachment').addEventListener('change', (event) => {
      const files = [...event.target.files];
      if (mounted && layout.dataset.view === 'visual') mounted.insertFiles(files);
      else
        (async () => {
          for (const file of files) await upload(file, await ensureRelease());
          update();
        })().catch((error) => toast(error.message, true));
      event.target.value = '';
    });
    let saving = false;
    let publishAsIs = false;
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (saving) return;
      const error = form.querySelector('.error');
      if (form.querySelector('[data-uploading=true]')) {
        error.textContent = 'Wait for the upload to finish before saving.';
        return;
      }
      const intent = event.submitter?.value || 'draft';
      if (layout.dataset.view === 'source') mounted?.setMarkdown(source.value);
      if (!source.value.trim()) {
        error.textContent = 'Paste the release note before saving.';
        return;
      }
      // Publishing a note that is not in the standard format: offer Hoora Assist first.
      if (
        intent !== 'draft' &&
        formatButton &&
        !publishAsIs &&
        beforeFormat === null &&
        !inStandardFormat(source.value)
      ) {
        askToFormat({
          action: intent === 'publish' ? 'Publish' : 'Submit',
          onFormat: () => formatButton.click(),
          onContinue: () => {
            publishAsIs = true;
            form.requestSubmit(event.submitter);
          },
        });
        return;
      }
      saving = true;
      const buttons = [...document.querySelectorAll('[form="contribution-form"]')];
      buttons.forEach((button) => {
        button.disabled = true;
        button.setAttribute('aria-busy', 'true');
      });
      error.textContent = '';
      try {
        const releaseId = await ensureRelease(),
          values = Object.fromEntries(new FormData(form)),
          verticalId = values.vertical_id;
        // A section holds one note: continue an existing note instead of adding a second one.
        let id = form.dataset.id,
          revision = form.dataset.revision;
        if (!id) {
          const existing = await db(
            'docs_entries',
            `?release_id=eq.${releaseId}&vertical_id=eq.${verticalId}&select=id,revision,author_id`,
          );
          if (existing[0] && !canEditEntry(existing[0]))
            throw Error('Another teammate already owns this section in this release.');
          if (existing[0]) [id, revision] = [existing[0].id, existing[0].revision];
        }
        const submitted = intent === 'draft' ? values.submitted === 'true' : true;
        const result = await db('docs_entries', id ? `?id=eq.${id}&revision=eq.${revision}` : '', {
          method: id ? 'PATCH' : 'POST',
          headers: { Prefer: 'return=representation' },
          body: {
            body: source.value,
            vertical_id: verticalId,
            submitted,
            ...(!id ? { release_id: releaseId } : {}),
          },
        });
        if (!result?.length)
          throw Error('This note changed elsewhere. Copy your edits, then reload the page.');
        state.dirty = false;
        if (intent === 'publish') {
          await db('rpc/docs_publish', '', { method: 'POST', body: { page_id: releaseId } });
          onPublished?.(releaseId);
        }
        await load();
        const section = findSection(verticalId);
        const published = state.published.find((page) => page.id === releaseId);
        // Routes are canonicalised to paths, so assigning the hash always re-renders.
        location.hash =
          intent === 'publish' && published
            ? publishedRoute(published, state.projects) +
              '?section=' +
              encodeURIComponent(slugify(section?.name || ''))
            : route(releaseId, slugify(section?.name || ''));
        toast(
          intent === 'publish'
            ? 'Release published. Share the link with your team.'
            : intent === 'ready'
              ? 'Saved. A publisher can now publish this section.'
              : 'Draft saved. It is not published until you publish the release.',
        );
      } catch (failure) {
        if (form.isConnected) error.textContent = failure.message;
        else toast(failure.message, true);
      } finally {
        saving = false;
        buttons.forEach((button) => {
          button.disabled = false;
          button.removeAttribute('aria-busy');
        });
      }
    });
  }
  return {
    view,
    mount,
    route,
    sections,
    ensureRelease,
    get editor() {
      return mounted;
    },
    destroy() {
      mounted?.destroy();
      mounted = null;
    },
  };
}
