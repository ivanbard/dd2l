import { createWidgets } from './widgets.js';
import { appendReading, renderAnswerView } from './answer-renderer.js';
import { startLoading } from './loading.js';
import { externalLink, renderAssignmentWorkspace, renderSourcePreview } from './assignment-workspace.js';
import { createWorkspace } from './workspace.js';
import { validComponents, componentSourceIds } from './component-contract.js';
import { createWorkspaceStore, exportWorkspaceDraft } from './workspace-storage.js';

const token = location.hash.slice(1);
if (/^[\w-]{43}$/.test(token)) {
  history.replaceState(null, '', location.pathname + location.search);
  const response = await fetch('/auth/session', { method: 'POST', headers: { 'X-DD2L-Token': token } });
  if (!response.ok) {
    const message = 'Could not open this workspace. Use the latest dd2l workspace link.';
    document.getElementById('notice').textContent = message;
    document.getElementById('notice').hidden = false;
    throw new Error(message);
  }
}

const $ = id => document.getElementById(id);
const home = document.querySelector('.home');
const navigation = $('navigation-menu');
const canvas = createWorkspace($('canvas-host'), notice, saveWorkspace, exportWorkspaceDraft);
let workspaceStore, storedScope, draftRecord, pendingSaves = 0, saveQueue = Promise.resolve();
const unsavedWork = new Map();
let canvasSources = [];
const refreshWidgets = createWidgets(async (course, title) => {
  try { await load(); } catch (error) { notice(error.message); return; }
  showAssignment(null);
  $('course').value = course;
  $('prompt').value = title;
  search(!title);
});
let demo = false;
let courseworkStatus;
let courses = [];
let request;
let aiRequest;
let assignmentContext;
let taskContext;
let defaultModel = '';
let finishPromptLoading = () => {};

function saveWorkspace(snapshot) {
  const record = draftRecord, store = workspaceStore;
  if (!record || !store) { canvas.setSaveStatus('Autosave unavailable. Export your draft before leaving.'); return; }
  record.program = snapshot.program; record.state = snapshot.state;
  if (record.blocked) {
    unsavedWork.set(record.recoveryId, structuredClone(record));
    canvas.setSaveStatus('Not saved. Export your draft before leaving.');
    refreshSavedWork().catch(error => notice(error.message)); return;
  }
  const value = { ...record, program: snapshot.program, state: snapshot.state };
  pendingSaves++;
  saveQueue = saveQueue.then(async () => {
    if (record.blocked) return;
    const saved = await store.save(value, record.revision);
    record.revision = saved.revision;
  }).catch(error => {
    record.blocked = true;
    record.recoveryId ||= crypto.randomUUID();
    unsavedWork.set(record.recoveryId, structuredClone(record));
    notice(error.message);
  }).finally(() => {
    pendingSaves--;
    if (record === draftRecord) canvas.setSaveStatus(record.blocked ? 'Not saved. Export your draft before leaving.' : pendingSaves ? 'Saving locally…' : 'Saved in this browser');
    if (!pendingSaves) refreshSavedWork().catch(error => notice(error.message));
  });
}

async function refreshSavedWork() {
  const store = workspaceStore;
  if (!store) { $('saved-work').hidden = true; return; }
  const records = await store.list().catch(error => { notice(error.message); return []; });
  const recoveries = [...unsavedWork.entries()].filter(([, record]) => record.scope === storedScope);
  if (store !== workspaceStore) return;
  $('saved-work-list').replaceChildren(); $('saved-work').hidden = !records.length && !recoveries.length;
  for (const [key, record] of recoveries) {
    const row = element('div', undefined, 'saved-work-row');
    const download = element('button', 'Export unsaved draft'); download.type = 'button'; download.addEventListener('click', () => exportWorkspaceDraft(record));
    const discard = element('button', 'Discard unsaved copy'); discard.type = 'button';
    discard.addEventListener('click', () => {
      if (!confirm('Discard this unsaved copy? Export it first if you need to keep it.')) return;
      unsavedWork.delete(key);
      if (draftRecord?.recoveryId === key) reset();
      refreshSavedWork().catch(error => notice(error.message));
    });
    row.append(element('strong', `Unsaved copy: ${record.program.title}`), download, discard); $('saved-work-list').append(row);
  }
  for (const record of records) {
    const row = element('div', undefined, 'saved-work-row');
    const open = element('button', record.program.title); open.type = 'button';
    open.addEventListener('click', async () => {
      try {
        await saveQueue; await load();
        if (store !== workspaceStore) throw new Error('The school account changed. Open work saved for this account.');
        const fresh = (await store.list()).find(item => item.id === record.id);
        if (!fresh) throw new Error('This saved workspace was removed in another tab.');
        clearAnswer();
        const current = request = new AbortController();
        const data = await api(`/api/workspace-sources?${new URLSearchParams({ ids: fresh.context.sourceIds.join(','), course: fresh.course })}`, current.signal);
        if (request !== current) return;
        if (data.scope !== storedScope || !validComponents(fresh.program, data.sources)) throw new Error('The saved workspace no longer matches the accessible coursework. Export its draft to keep working.');
        draftRecord = fresh; taskContext = fresh.context; assignmentContext = undefined;
        $('course').value = fresh.course; canvasSources = data.sources;
        showAssignment({ kind: 'task', title: fresh.program.title, goal: fresh.context.goal, question: '', context: fresh.context,
          catalogueCount: data.sources.length, total: data.sources.length, sections: [{ title: 'Sources', purpose: 'Accessible coursework for this saved workspace.',
            sources: data.sources.map(source => ({ ...source, text: source.excerpt })) }] }, demo);
        canvas.render(fresh.program, data.sources, fresh.state, fresh.program);
        showCanvas(fresh.program); notice();
      } catch (error) { if (error.name !== 'AbortError') notice(error.message); }
    });
    const download = element('button', 'Export draft'); download.type = 'button';
    download.setAttribute('aria-label', `Export draft: ${record.program.title}`);
    download.addEventListener('click', () => exportWorkspaceDraft(record));
    const remove = element('button', 'Delete'); remove.type = 'button'; remove.setAttribute('aria-label', `Delete saved work: ${record.program.title}`);
    remove.addEventListener('click', async () => {
      if (!confirm(`Delete saved work “${record.program.title}” and its draft from this browser?`)) return;
      try {
        await saveQueue;
        const fresh = (await store.list()).find(item => item.id === record.id);
        if (!fresh) return refreshSavedWork();
        await store.remove(fresh);
        if (draftRecord?.id === fresh.id) { draftRecord = undefined; reset(); }
        await refreshSavedWork();
      } catch (error) { notice(error.message); }
    });
    row.append(open, element('small', `Saved ${date(record.updated)}`), download, remove); $('saved-work-list').append(row);
  }
}

addEventListener('beforeunload', event => {
  if (pendingSaves || unsavedWork.size) { event.preventDefault(); event.returnValue = ''; }
});

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

async function api(path, signal) {
  const response = await fetch(path, { signal });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Could not read the local inventory.');
  return data;
}

async function aiAction(action, body = {}, signal, onProgress) {
  const headers = { 'Content-Type': 'application/json' };
  if (onProgress) headers.Accept = 'application/x-ndjson';
  const response = await fetch(`/api/llm/${action}`, { method: 'POST', headers, body: JSON.stringify(body), signal });
  if (response.headers.get('content-type') === 'application/x-ndjson') {
    let pending = '', result;
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      const lines = (pending + chunk).split('\n');
      pending = lines.pop();
      for (const line of lines) {
        const event = JSON.parse(line);
        if (event.type === 'result') result = event;
        else onProgress?.(event);
      }
    }
    if (!result) throw new Error('The response ended before the answer was ready. Please retry.');
    if (result.status >= 400) throw new Error(result.data.error || 'AI request failed.');
    return result.data;
  }
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'AI request failed.');
  return data;
}

async function loadAI() {
  clearAnswer();
  $('model').replaceChildren(new Option('Local search', ''));
  defaultModel = '';
  updateComposer();
  const connection = await api('/api/llm/status');
  if (connection.active) {
    const { models } = await api('/api/llm/models');
    const group = element('optgroup');
    group.label = 'ChatGPT';
    group.append(...models.map(m => new Option(m.name, m.id)));
    $('model').append(group);
    defaultModel = models[0]?.id || '';
    $('model').value = defaultModel;
  }
  updateComposer();
}

function updateComposer() {
  const model = $('model').value;
  $('send').disabled = !$('prompt').value.trim() || !$('busy').hidden;
  $('send').setAttribute('aria-label', model ? `Ask ${$('model').selectedOptions[0].textContent}` : 'Search locally');
}

function setBusy(busy, label = 'Searching…') {
  finishPromptLoading();
  $('busy').hidden = !busy;
  if (busy) finishPromptLoading = startLoading($('busy'), label);
  if (busy) $('search-form').setAttribute('aria-busy', 'true');
  else $('search-form').removeAttribute('aria-busy');
  updateComposer();
}

function clearLiveAnswer() {
  $('live-answer').hidden = true;
  $('live-answer-text').replaceChildren();
  $('live-answer-status').hidden = false;
  $('live-answer-heading').textContent = 'Answer';
}

function setWorkspacePhase(phase = '', handoff = 'workspace') {
  const stage = $('workspace-stage'), placeholder = $('workspace-placeholder');
  if (phase) stage.dataset.phase = phase;
  else delete stage.dataset.phase;
  if (phase === 'mounting' || phase === 'ready') stage.dataset.handoff = handoff;
  else delete stage.dataset.handoff;
  placeholder.hidden = !phase || handoff === 'answer';
  placeholder.setAttribute('aria-hidden', String(phase === 'ready'));
  $('canvas-workspace').inert = phase === 'mounting';
  $('live-answer').inert = phase === 'ready' && handoff === 'answer';
  if (phase) $('live-answer-status').hidden = true;
}

function revealWorkspace(current, handoff) {
  const workspace = $('canvas-workspace');
  const reveal = () => {
    if (aiRequest !== current || current.signal.aborted) return;
    setWorkspacePhase('ready', handoff);
    $('canvas-title').focus({ preventScroll: true });
  };
  const margin = parseFloat(getComputedStyle(workspace).scrollMarginTop);
  const root = document.scrollingElement;
  const destination = Math.min(root.scrollHeight - root.clientHeight,
    Math.max(0, scrollY + workspace.getBoundingClientRect().top - margin));
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || Math.abs(scrollY - destination) < 1) {
    scrollTo({ top: destination, behavior: 'instant' });
    reveal();
    return;
  }
  const listeners = new AbortController();
  const finish = () => {
    clearTimeout(timer);
    listeners.abort();
    if (current.signal.aborted) {
      scrollTo({ top: scrollY, behavior: 'instant' });
      return;
    }
    reveal();
  };
  // Give browsers without scrollend a bounded fallback.
  const timer = setTimeout(finish, 1200);
  document.addEventListener('scrollend', finish, { once: true, signal: listeners.signal });
  current.signal.addEventListener('abort', finish, { once: true, signal: listeners.signal });
  scrollTo({ top: destination, behavior: 'smooth' });
}

function clearAnswer() {
  aiRequest?.abort();
  request?.abort();
  aiRequest = request = undefined;
  clearLiveAnswer();
  setWorkspacePhase();
  renderSourcePreview($('source-preview'), []);
  setBusy(false);
  $('ai-answer').hidden = true;
  $('answer-text').textContent = '';
  $('answer-view').replaceChildren();
  $('answer-view').hidden = true;
  $('ai-answer-title').textContent = 'Your answer';
  $('answer-sources').replaceChildren();
}

async function askAI() {
  if (!$('prompt').value.trim()) { notice('Enter a coursework question first.'); return; }
  if (!$('model').value) return search();
  selectNavigation('search-nav');
  clearAnswer();
  const current = aiRequest = new AbortController();
  setBusy(true, 'Looking up coursework…');
  $('results').hidden = true;
  $('live-answer').hidden = false;
  showResultsMode();
  notice();
  const streamed = [];
  let keepBrief = false, workspaceHandoff = false;
  try {
    const previousCanvas = await canvas.snapshot();
    if (aiRequest !== current) return;
    const componentPrevious = previousCanvas && validComponents(previousCanvas.program);
    const data = await aiAction('answer', { q: $('prompt').value.trim(), course: $('course').value,
      ...(assignmentContext?.course === $('course').value ? { assignment: assignmentContext.id } : {}),
      context: taskContext || null, canvas: componentPrevious ? null : previousCanvas,
      components: componentPrevious ? previousCanvas : null, scope: storedScope,
      model: $('model').value, consent: true }, current.signal, ({ type, scope, sources, text }) => {
      if (aiRequest !== current || scope !== storedScope) return;
      if (type === 'sources') renderSourcePreview($('source-preview'), sources, demo);
      if (type === 'workspace') setWorkspacePhase('loading');
      if (type === 'reading') {
        streamed.push(text);
        appendReading($('live-answer-text'), text, sources);
      }
    });
    if (aiRequest !== current) return;
    showResultsMode();
    if (data.workspace) {
      showAssignment(data.workspace, demo);
      const stopped = data.workspace.research?.find(item => item.message);
      if (stopped && !data.workspace.question && !data.components && !data.canvas) notice(stopped.message);
      if (data.workspace.kind === 'task') taskContext.summary = JSON.stringify({
        question: data.workspace.question,
        sections: data.workspace.sections.map(({ title, purpose }) => ({ title, purpose })),
        answer: [data.brief?.map(block => block.text).join('\n\n'), data.answer].filter(Boolean).join('\n\n'), view: data.view || null,
      }).slice(0, 12_000);
      if (data.workspace.question || data.answerWarning) {
        $('canvas-workspace').hidden = true;
        if (data.answerWarning) notice(data.answerWarning);
        $('assignment-heading').focus();
        return;
      }
    }
    if (data.canvas || data.components) {
      const latestCanvas = await canvas.snapshot();
      if (aiRequest !== current) return;
      const program = data.components || data.canvas;
      let nextRecord;
      if (data.components) {
        if (data.scope && data.scope !== storedScope) { await load(); throw new Error('The school account changed. Reopen your saved workspace.'); }
        if (aiRequest !== current) return;
        if (data.scope !== storedScope) throw new Error('The school account changed. Reopen your saved workspace.');
        nextRecord = draftRecord || { id: crypto.randomUUID(), scope: storedScope, revision: 0 };
      }
      const previous = latestCanvas || previousCanvas;
      const interactive = !!data.canvas || Array.isArray(data.brief) || program.sections.some(section => section.type !== 'reading');
      const handoff = interactive ? 'workspace' : 'answer';
      canvas.render(program, data.sources, previous?.state || {}, previous?.program, ready => {
        if (aiRequest !== current) return;
        if (ready) revealWorkspace(current, handoff);
        else setWorkspacePhase();
      });
      setWorkspacePhase('mounting', handoff);
      workspaceHandoff = true;
      keepBrief = !interactive;
      renderSourcePreview($('source-preview'), data.scope === storedScope ? data.previewSources ?? [] : [], demo);
      canvasSources = data.sources; draftRecord = nextRecord;
      if (draftRecord) {
        draftRecord.context = { goal: taskContext.goal, sourceIds: [...new Set([...taskContext.sourceIds, ...componentSourceIds(program)])] };
        draftRecord.course = $('course').value;
      }
      if (data.scope === storedScope && data.brief?.length) {
        if (data.brief.length !== streamed.length || data.brief.some((block, index) => block.text !== streamed[index])) {
          $('live-answer-text').replaceChildren();
          for (const { text } of data.brief) appendReading($('live-answer-text'), text, data.sources);
        }
        $('live-answer-heading').textContent = 'Brief';
        $('live-answer-status').hidden = true;
        keepBrief = true;
      }
      showCanvas(program, false);
      return;
    }
    $('answer-text').textContent = data.answer;
    const rendered = renderAnswerView($('answer-view'), data.view, data.sources);
    $('answer-view').hidden = !rendered || !data.view.sections.length;
    $('ai-answer-title').textContent = rendered ? data.view.title || data.workspace?.title || 'Your answer' : data.workspace?.title || 'Your answer';
    if (data.viewWarning) notice(data.viewWarning);
    $('answer-sources').replaceChildren();
    $('ai-answer').querySelector('.answer-sources-heading').hidden = data.workspace?.kind === 'task';
    for (const [i, source] of data.sources.entries()) {
      if (data.workspace?.kind === 'task') continue;
      const article = element('article', undefined, 'source');
      article.id = `answer-source-${i + 1}`;
      article.tabIndex = -1;
      article.append(element('h3', `[${i + 1}] ${source.title}`), element('p', source.excerpt),
        element('p', `${source.courseName} · ${source.stale ? 'Stale cache' : 'Cached'} · ${date(source.lastSuccess)}`, 'source-meta'));
      article.querySelector('h3').className = 'source-title';
      article.querySelector('h3').append(externalLink(source.url, `Open ${source.title} in Brightspace`));
      $('answer-sources').append(article);
    }
    $('ai-answer').hidden = false;
    $('ai-answer').querySelector('h2').focus();
  } catch (error) { if (error.name !== 'AbortError' && aiRequest === current) notice(error.message); }
  finally {
    if (aiRequest === current) {
      if (!keepBrief) clearLiveAnswer();
      if (!workspaceHandoff) {
        setWorkspacePhase();
        renderSourcePreview($('source-preview'), []);
      }
      setBusy(false);
    }
  }
}

function notice(text = '') {
  $('notice').textContent = text;
  $('notice').hidden = !text;
}

function selectNavigation(id) {
  const current = navigation.querySelector('[aria-current]');
  if (current?.id === id) return;
  current?.removeAttribute('aria-current');
  $(id).setAttribute('aria-current', 'true');
}

function showResultsMode(active = true) {
  const workspace = $('workspace');
  if (workspace.classList.contains('has-results') === active) return;
  workspace.classList.toggle('has-results', active);
  $('saved-work').open = !active;
  if (active) workspace.append(home);
  else workspace.prepend(home);
}

function showCanvas(program, focus = true) {
  const target = $('canvas-workspace');
  const readingOnly = program.sections?.every(section => section.type === 'reading');
  target.dataset.view = readingOnly ? 'answer' : program.sections ? 'workspace' : 'tool';
  target.classList.toggle('centered-output', readingOnly || !program.sections);
  $('canvas-title').textContent = program.title;
  target.hidden = false;
  $('assignment-workspace').hidden = $('results').hidden = true;
  $('canvas-sources').disabled = false;
  $('canvas-sources').setAttribute('aria-expanded', 'false');
  showResultsMode();
  if (focus) $('canvas-title').focus();
}

function courseOptions(courses) {
  const codes = courses.map(({ name, id }) => {
    const match = String(name).match(/\b([A-Z]{2,10})[\s-]*(\d{3,4}[A-Z]?)\b/);
    return match ? `${match[1]} ${match[2]}` : `Course ${id}`;
  });
  const duplicates = new Set(codes.filter((code, index) => codes.indexOf(code) !== index));
  return courses.map(({ id, name }, index) => {
    const option = new Option(codes[index], id);
    option.title = name;
    if (!duplicates.has(codes[index])) return option;
    const group = element('optgroup'); group.label = name; group.append(option);
    return group;
  });
}

function date(value) {
  const stamp = new Date(value);
  return value && !Number.isNaN(stamp.valueOf()) ? stamp.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'Unknown';
}

async function load() {
  const cached = await api('/api/courses');
  ({ courses, demo } = cached);
  const { scope } = cached;
  if (storedScope !== scope) {
    if (storedScope !== undefined) { canvas.clear(); draftRecord = undefined; taskContext = undefined; $('canvas-workspace').hidden = true; }
    storedScope = scope;
    workspaceStore = storedScope ? createWorkspaceStore(storedScope) : undefined;
    courseworkStatus = undefined;
  }
  await refreshSavedWork().catch(error => notice(error.message));
  const selected = $('course').value;
  $('course').replaceChildren(new Option('All courses', ''), ...courseOptions(courses));
  if (courses.some(course => course.id === selected)) $('course').value = selected;
  $('demo-badge').hidden = !demo;
  if (!courses.length) notice('No cached courses yet. If setup or start is running, collection is in progress. Otherwise run npx @ivanbard/dd2l setup (npm run setup from source).');
}

function reset() {
  selectNavigation('search-nav');
  clearAnswer();
  showAssignment(null);
  $('prompt').value = '';
  $('model').value = defaultModel;
  updateComposer();
  $('results').hidden = true;
  $('result-list').replaceChildren();
  showResultsMode(false);
  $('prompt').focus();
}

function searchParams(query) {
  return new URLSearchParams({ q: query, course: $('course').value, assignment: assignmentContext?.course === $('course').value ? assignmentContext.id : '' });
}

function showAssignment(workspace, demo = false) {
  if (!workspace || workspace.kind !== 'task') {
    draftRecord = undefined;
    canvas.clear(); canvasSources = [];
    $('canvas-workspace').hidden = true;
  }
  taskContext = workspace?.kind === 'task' ? workspace.context : workspace?.status === 'resolved'
    ? { goal: `Work on ${workspace.title} in ${workspace.courseName}`, sourceIds: [] } : undefined;
  assignmentContext = workspace?.status === 'resolved' ? { id: workspace.id, course: workspace.course } : undefined;
  if (assignmentContext) $('course').value = assignmentContext.course;
  renderAssignmentWorkspace($('assignment-workspace'), workspace, demo, choice => {
    assignmentContext = { id: choice.id, course: choice.course };
    $('course').value = choice.course;
    if ($('model').value) askAI(); else search();
  });
  if (workspace) showResultsMode();
}

async function search(browse = false) {
  clearAnswer();
  const query = $('prompt').value.trim();
  if (!browse && !query) return;
  selectNavigation(browse ? 'courses-nav' : 'search-nav');
  request?.abort();
  const current = request = new AbortController();
  setBusy(true);
  notice();
  try {
    const data = await api(`/api/search?${searchParams(browse ? '' : query)}`, current.signal);
    if (request !== current) return;
    showAssignment(data.workspace, data.demo);
    if (data.workspace) {
      $('results').hidden = true;
      $('assignment-heading').focus();
      return;
    }
    showResultsMode();
    $('results').hidden = false;
    $('results').classList.toggle('centered-output', !data.total);
    $('results-title').textContent = !data.total ? 'No search results' : browse ? 'Course materials' : 'Search results';
    $('result-count').textContent = data.total ? `${Math.min(30, data.total)} of ${data.total} sources` : '';
    $('empty-help').hidden = !!data.total;
    $('empty-help').open = false;
    $('result-list').replaceChildren();
    for (const source of data.results) {
      const article = element('article', undefined, 'source');
      const title = element('h3', source.title, 'source-title');
      if (!data.demo) title.append(externalLink(source.url, `Open ${source.title} in onQ`));
      article.append(element('div', `${source.courseName} · ${source.category.replaceAll('_', ' ')}`, 'source-meta'),
        title, element('p', source.excerpt));
      const meta = element('div', `${source.stale ? 'Stale cache · ' : 'Cached · '}${date(source.lastSuccess)}`, `source-meta${source.stale ? ' stale' : ''}`);
      article.append(meta);
      $('result-list').append(article);
    }
    $('results-title').focus();
  } catch (error) {
    if (error.name !== 'AbortError' && request === current) {
      $('results').hidden = true;
      notice(error.message);
    }
  } finally {
    if (request === current) {
      setBusy(false);
    }
  }
}

function openPanel(title) {
  $('panel-title').textContent = title;
  $('panel-body').replaceChildren();
  if (!$('panel').open) $('panel').showModal();
}

async function showWeeklyBrief() {
  openPanel('Weekly brief');
  const body = $('panel-body');
  const status = element('p', 'Loading cached courses…');
  status.setAttribute('role', 'status');
  body.append(status);
  const active = () => $('panel').open && body.contains(status);
  try {
    const { courses, scope } = await api('/api/courses');
    if (!active()) return;
    if (!courses.length) { status.textContent = 'Sync coursework in dd2l to build a weekly brief.'; return; }
    const choices = element('fieldset', undefined, 'brief-courses');
    choices.append(element('legend', 'Courses to include'));
    for (const course of courses) {
      const label = element('label');
      const input = element('input');
      input.type = 'checkbox'; input.value = course.id; input.checked = course.active;
      label.append(input, course.name); choices.append(label);
    }
    const preview = element('textarea', undefined, 'brief-preview');
    preview.readOnly = true; preview.rows = 9; preview.hidden = true;
    preview.setAttribute('aria-label', 'Weekly brief preview');
    const copy = element('button', 'Copy weekly brief', 'connect');
    copy.type = 'button'; copy.disabled = true;
    body.prepend(element('p', 'Preview the coursework you’ll share when you paste this brief into your agent.'), choices);
    body.append(preview, copy);
    let pending;
    async function refresh() {
      pending?.abort();
      const params = new URLSearchParams({ scope: scope || '' });
      for (const input of choices.querySelectorAll('input:checked')) params.append('course', input.value);
      preview.hidden = true; preview.value = ''; copy.disabled = true;
      if (!params.has('course')) { status.textContent = 'Select at least one course.'; return; }
      const controller = pending = new AbortController();
      status.textContent = 'Building the brief from local coursework…';
      try {
        const { markdown } = await api(`/api/weekly-brief?${params}`, controller.signal);
        if (controller.signal.aborted || !active()) return;
        preview.value = markdown; preview.hidden = false; copy.disabled = false;
        status.textContent = '';
      } catch (error) { if (!controller.signal.aborted && active()) status.textContent = error.message; }
    }
    choices.addEventListener('change', refresh);
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(preview.value); status.textContent = 'Weekly brief copied.'; }
      catch { preview.focus(); preview.select(); status.textContent = 'Clipboard unavailable. Copy the selected brief manually.'; }
    });
    await refresh();
  } catch (error) { if (active()) status.textContent = error.message; }
}

async function showCourses() {
  openPanel('Courses');
  const finish = startLoading($('panel-loading'), 'Loading cached courses');
  try {
    await load();
    $('panel-body').replaceChildren(element('p', 'Browse materials already collected from onQ.'));
    for (const course of courses) {
      const button = element('button', course.name, 'course-item');
      button.type = 'button';
      button.append(element('small', course.active ? 'Active course' : 'Historical course'));
      button.addEventListener('click', () => {
        showAssignment(null);
        $('course').value = course.id;
        $('prompt').value = '';
        $('panel').close();
        search(true);
      });
      $('panel-body').append(button);
    }
    if (!courses.length) $('panel-body').append(element('p', 'No cached courses yet. Let setup finish collecting, then reopen Courses. To connect onQ, run npx @ivanbard/dd2l setup (npm run setup from source).'));
  } catch (error) { $('panel-body').replaceChildren(element('p', error.message)); }
  finally { finish(); }
}

async function showCourseworkSettings(section, accountStatus) {
  const info = element('div');
  const help = element('details');
  const summary = element('summary');
  const setup = element('p', 'To sign in to your school, close dd2l and run ');
  setup.append(element('code', 'npx @ivanbard/dd2l setup'), ' (', element('code', 'npm run setup'), ' from the source folder).');
  help.append(summary,
    element('p', 'Keep the dd2l terminal open for automatic updates. Search again to see newly saved materials.'), setup);
  help.hidden = true;
  section.append(info, help);

  const render = ({ demo, courseCount, sourceCount, lastSuccess, state }) => {
    help.hidden = demo;
    if (demo) {
      info.replaceChildren(element('p', 'Demo mode uses sample coursework.'));
      return;
    }
    info.replaceChildren(element('p', `${courseCount} ${courseCount === 1 ? 'course' : 'courses'} · ${sourceCount} searchable ${sourceCount === 1 ? 'item' : 'items'}`));
    if (lastSuccess) info.append(element('p', `Latest material saved ${date(lastSuccess)}`));
    else if (!sourceCount) info.append(element('p', 'No materials saved yet.'));

    const syncState = state?.state;
    if (syncState === 'syncing') info.append(element('p', 'Checking for coursework updates…'));
    if (syncState === 'retry_wait') info.append(element('p', 'Coursework updates are paused.'));
    if (syncState === 'needs_login') info.append(element('p', 'School sign-in required to resume updates.'));
    summary.textContent = syncState === 'needs_login' ? 'How to sign in' : 'How to update coursework';
  };
  if (courseworkStatus) render(courseworkStatus);
  else if (demo) render({ demo });
  else info.append(element('p', 'Checking coursework status…'));
  await accountStatus;
  if (!section.isConnected || !$('panel').open) return;
  try {
    const current = await api('/api/status');
    if (!section.isConnected) return;
    courseworkStatus = current;
    render(current);
  } catch {
    info.replaceChildren(element('p', 'Could not load coursework status. Reopen Settings to try again.'));
  }
}

async function showSettings(message) {
  openPanel('Settings');
  const coursework = element('section', undefined, 'settings-section');
  const chatgpt = element('section', undefined, 'settings-section');
  coursework.append(element('h3', 'Coursework'));
  const pending = element('p', 'Checking your ChatGPT connection…');
  pending.setAttribute('role', 'status');
  chatgpt.append(element('h3', 'ChatGPT'), pending);
  $('panel-body').append(coursework, chatgpt);
  const accountStatus = api('/api/llm/status').catch(() => null);
  try {
    showCourseworkSettings(coursework, accountStatus);
    const connection = await accountStatus;
    if (!connection) {
      chatgpt.append(element('p', 'Could not load your ChatGPT connection. Reopen Settings to try again.'));
      return;
    }
    if (connection.disabled) {
      chatgpt.append(element('p', 'ChatGPT is unavailable in demo mode.'));
      return;
    }
    if (!connection.active) chatgpt.append(element('p', 'Not connected.'));
    chatgpt.append(element('p', 'Local search stays on this device. Sending with ChatGPT uses your plan and shares your goal, draft, workspace progress, course previews, selected materials, and retrieved excerpts with OpenAI. The model can request read-only Brightspace discovery.'));
    const feedback = element('p', message);
    feedback.setAttribute('role', 'status');
    const buttons = [];
    const action = (target, label, handler, variant) => {
      const button = element('button', undefined, 'account-action');
      button.type = 'button';
      if (variant) button.classList.add(`account-action--${variant}`);
      button.setAttribute('aria-label', label);
      button.append(element('span', label, 'account-action-label'));
      buttons.push(button);
      button.addEventListener('click', async () => {
        feedback.textContent = '';
        for (const control of buttons) control.disabled = true;
        const finishAction = startLoading(button, `${label} in progress`);
        try { await handler(); } catch (error) { feedback.textContent = error.message; }
        finally {
          finishAction();
          for (const control of buttons) control.disabled = false;
        }
      });
      target.append(button);
    };
    const refresh = async message => {
      await loadAI();
      if (chatgpt.isConnected && $('panel').open) {
        $('close-panel').focus();
        await showSettings(message);
      }
    };
    const accounts = element('div', undefined, 'settings-account-list');
    if (connection.accounts.length) chatgpt.append(accounts);
    for (const account of connection.accounts) {
      const active = account.id === connection.active;
      const row = element('div', undefined, 'settings-account');
      row.setAttribute('role', 'group');
      row.setAttribute('aria-label', account.label);
      const identity = element('div', undefined, 'settings-account-identity');
      identity.append(element('strong', account.label), element('small', active ? 'In use' : account.connected ? 'Connected' : 'Signed out'));
      const actions = element('div', undefined, 'settings-actions');
      row.append(identity, actions);
      accounts.append(row);
      if (account.connected && !active) action(actions, 'Use this account', async () => {
        clearAnswer(); await aiAction('select', { id: account.id }); await refresh();
      });
      action(actions, 'Sign in again', async () => location.assign((await aiAction('login', { id: account.id })).url));
      if (active) action(actions, 'Disconnect', async () => {
        clearAnswer();
        const result = await aiAction('logout');
        await refresh(result.message);
      }, 'disconnect');
    }
    const footer = element('div', undefined, 'settings-account-footer');
    action(footer, connection.accounts.length ? 'Add ChatGPT account' : 'Continue with ChatGPT',
      async () => location.assign((await aiAction('login')).url), 'connect');
    const usage = element('a', 'Manage usage');
    usage.href = 'https://chatgpt.com/settings/usage'; usage.target = '_blank'; usage.rel = 'noopener noreferrer';
    footer.append(usage);
    chatgpt.append(footer, feedback);
  } catch (error) { chatgpt.append(element('p', error.message)); }
  finally { pending.remove(); }
}

$('prompt').addEventListener('input', () => { selectNavigation('search-nav'); clearAnswer(); });
navigation.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.id !== 'new-chat') selectNavigation(button.id);
  navigation.hidePopover();
}, { capture: true });
$('model').addEventListener('change', () => { clearAnswer(); notice(); });
$('search-form').addEventListener('submit', event => { event.preventDefault(); if ($('model').value) askAI(); else search(); });
$('course').addEventListener('change', () => { const browsing = !$('results').hidden || !$('assignment-workspace').hidden || !$('busy').hidden; clearAnswer(); showAssignment(null); if (browsing && !$('model').value) search(!$('prompt').value.trim()); });
$('new-chat').addEventListener('click', reset);
$('canvas-sources').addEventListener('click', () => {
  const show = $('assignment-workspace').hidden;
  $('assignment-workspace').hidden = !show;
  $('canvas-sources').setAttribute('aria-expanded', String(show));
  if (show) $('assignment-heading')?.focus();
});
$('canvas-restart').addEventListener('click', async () => {
  try {
    const current = await canvas.snapshot();
    if (current && validComponents(current.program)) {
      const state = structuredClone(current.state);
      for (const section of current.program.sections) {
        for (const item of section.items || []) state.values[item.id] = false;
        for (const question of section.questions || []) { state.values[question.id] = null; state.revealed[question.id] = false; }
      }
      canvas.render(current.program, canvasSources, state, current.program);
    } else if (current) canvas.render(current.program, canvasSources, {});
  }
  catch (error) { notice(error.message); }
});
$('search-nav').addEventListener('click', () => $('prompt').focus());
$('courses-nav').addEventListener('click', showCourses);
$('settings-nav').addEventListener('click', () => showSettings());
$('weekly-brief').addEventListener('click', showWeeklyBrief);
$('refresh-widgets').addEventListener('click', refreshWidgets);
$('close-panel').addEventListener('click', () => $('panel').close());
$('panel').addEventListener('click', event => { if (event.target === $('panel')) {
  const rect = $('panel').getBoundingClientRect();
  if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) $('panel').close();
} });
load().finally(() => { $('course').disabled = false; }).catch(error => notice(error.message));
loadAI().finally(() => { $('model').disabled = false; }).catch(error => notice(error.message));
refreshWidgets();
