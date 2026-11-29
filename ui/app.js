import { createWidgets } from './widgets.js';
import { renderAnswerView } from './answer-renderer.js';
import { startLoading } from './loading.js';
import { externalLink, renderAssignmentWorkspace } from './assignment-workspace.js';
import { createWorkspace } from './workspace.js';
import { validComponents, componentSourceIds } from './component-contract.js';
import { createWorkspaceStore, exportWorkspaceDraft } from './workspace-storage.js';

const $ = id => document.getElementById(id);
const home = document.querySelector('.home');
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
let status;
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
            sources: data.sources.map(source => ({ ...source, text: source.excerpt })) }] }, status.demo);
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

async function aiAction(action, body = {}, signal) {
  const response = await fetch(`/api/llm/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'AI request failed.');
  return data;
}

async function loadAI() {
  const finish = startLoading($('model-loading'), 'Loading models');
  try {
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
  } finally { finish(); }
}

function updateComposer() {
  const model = $('model').value;
  $('model-sharing').hidden = !model;
  $('adaptive-help').hidden = !!model;
  $('model').setAttribute('aria-describedby', model ? 'model-sharing' : 'adaptive-help');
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

function clearAnswer() {
  aiRequest?.abort();
  request?.abort();
  aiRequest = request = undefined;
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
  clearAnswer();
  const current = aiRequest = new AbortController();
  setBusy(true, 'Thinking…');
  $('results').hidden = true;
  notice();
  try {
    const previousCanvas = await canvas.snapshot();
    if (aiRequest !== current) return;
    const componentPrevious = previousCanvas && validComponents(previousCanvas.program);
    const data = await aiAction('answer', { q: $('prompt').value.trim(), course: $('course').value,
      ...(assignmentContext?.course === $('course').value ? { assignment: assignmentContext.id } : {}),
      context: taskContext || null, canvas: componentPrevious ? null : previousCanvas,
      components: componentPrevious ? previousCanvas : null, scope: storedScope,
      model: $('model').value, consent: true }, current.signal);
    if (aiRequest !== current) return;
    showResultsMode();
    if (data.workspace) {
      showAssignment(data.workspace, status?.demo || false);
      const stopped = data.workspace.research?.find(item => item.message);
      if (stopped && !data.workspace.question && !data.components && !data.canvas) notice(stopped.message);
      if (data.workspace.kind === 'task') taskContext.summary = JSON.stringify({
        question: data.workspace.question,
        sections: data.workspace.sections.map(({ title, purpose }) => ({ title, purpose })),
        answer: data.answer || '', view: data.view || null,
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
      canvas.render(program, data.sources, previous?.state || {}, previous?.program);
      canvasSources = data.sources; draftRecord = nextRecord;
      if (draftRecord) {
        draftRecord.context = { goal: taskContext.goal, sourceIds: [...new Set([...taskContext.sourceIds, ...componentSourceIds(program)])] };
        draftRecord.course = $('course').value;
      }
      showCanvas(program);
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
      setBusy(false);
    }
  }
}

function notice(text = '') {
  $('notice').textContent = text;
  $('notice').hidden = !text;
}

function showResultsMode(active = true) {
  const workspace = $('workspace');
  if (workspace.classList.contains('has-results') === active) return;
  workspace.classList.toggle('has-results', active);
  $('saved-work').open = !active;
  if (active) workspace.append(home);
  else workspace.prepend(home);
}

function showCanvas(program) {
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
  $('canvas-title').focus();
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
  const finish = startLoading($('course-loading'), 'Loading courses');
  try {
    [status, { courses }] = await Promise.all([api('/api/status'), api('/api/courses')]);
    if (storedScope !== status.scope) {
      if (storedScope !== undefined) { canvas.clear(); draftRecord = undefined; taskContext = undefined; $('canvas-workspace').hidden = true; }
      storedScope = status.scope;
      workspaceStore = storedScope ? createWorkspaceStore(storedScope) : undefined;
    }
    await refreshSavedWork().catch(error => notice(error.message));
    const selected = $('course').value;
    $('course').replaceChildren(new Option('All courses', ''), ...courseOptions(courses));
    if (courses.some(course => course.id === selected)) $('course').value = selected;
    $('demo-badge').hidden = !status.demo;
    if (!courses.length) notice('No cached courses yet. If setup or start is running, collection is in progress. Otherwise run npx @ivanbard/dd2l setup (npm run setup from source).');
  } finally { finish(); }
}

function reset() {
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

async function showStatus() {
  openPanel('Connection status');
  const finish = startLoading($('panel-loading'), 'Loading connection status');
  try {
    await load();
    $('panel-body').replaceChildren(
      element('p', status.demo ? 'Demo mode · fictional sample coursework. No school account is connected to this view.' : 'Local inventory · read-only. Local search stays on this device. Sending with a ChatGPT model shares your request, course previews, selected materials and workspace progress with OpenAI.'),
      element('p', `${status.courseCount} courses · ${status.sourceCount} searchable sources`),
      element('p', `Connector: ${status.state?.state || 'Not synced'} · Last successful source: ${date(status.lastSuccess)}`),
      element('p', 'Select a ChatGPT model to build adaptive workspaces around your goals. Local mode uses keyword matching and assignment records. Missing sources and access restrictions mean coverage may be incomplete.'),
      element('p', 'Setup and start collect coursework automatically while the terminal stays open.'),
      element('p', 'If sign-in has expired, stop the app and run npx @ivanbard/dd2l setup (npm run setup from source). For later launches use npx @ivanbard/dd2l start (npm start -- start from source). Reopen Courses or search again to read the latest cache.'),
    );
    const connection = await api('/api/llm/status');
    $('panel-body').append(element('h3', 'Use your ChatGPT plan'));
    if (connection.disabled) { $('panel-body').append(element('p', 'Provider sign-in is disabled in demo mode. Start the live UI to connect ChatGPT.')); return; }
    $('panel-body').append(element('p', 'Eligible workspace requests use your ChatGPT plan and its usage limits. Sending shares your request, course previews, selected materials and local workspace progress with OpenAI.'));
    const action = (label, handler) => {
      const button = element('button', label, 'account-action');
      button.type = 'button';
      button.addEventListener('click', async () => {
        button.disabled = true;
        const finishAction = startLoading(button, `${label} in progress`);
        try { await handler(); } catch (error) { $('panel-body').append(element('p', error.message)); }
        finally { finishAction(); button.disabled = false; }
      });
      $('panel-body').append(button);
    };
    for (const account of connection.accounts) {
      $('panel-body').append(element('p', `${account.label}${account.id === connection.active ? ' · Active' : ''}`));
      action(account.connected ? 'Use this account' : 'Continue with ChatGPT', async () => {
        if (account.connected) { clearAnswer(); await aiAction('select', { id: account.id }); await loadAI(); await showStatus(); }
        else location.assign((await aiAction('login', { id: account.id })).url);
      });
      if (account.connected) action('Sign in again to this account', async () => location.assign((await aiAction('login', { id: account.id })).url));
    }
    action('Continue with ChatGPT', async () => location.assign((await aiAction('login')).url));
    if (connection.active) action('Sign out of active ChatGPT account', async () => {
      clearAnswer();
      const result = await aiAction('logout');
      await loadAI();
      await showStatus();
      $('panel-body').append(element('p', result.message));
    });
    const usage = element('a', 'Manage usage in ChatGPT');
    usage.href = 'https://chatgpt.com/settings/usage'; usage.target = '_blank'; usage.rel = 'noopener noreferrer';
    $('panel-body').append(usage);
  } catch (error) { $('panel-body').replaceChildren(element('p', error.message)); }
  finally { finish(); }
}

$('prompt').addEventListener('input', clearAnswer);
$('navigation-menu').addEventListener('click', event => {
  if (event.target.closest('button')) $('navigation-menu').hidePopover();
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
$('settings-nav').addEventListener('click', showStatus);
$('profile').addEventListener('click', showStatus);
$('refresh-widgets').addEventListener('click', refreshWidgets);
$('close-panel').addEventListener('click', () => $('panel').close());
$('panel').addEventListener('click', event => { if (event.target === $('panel')) {
  const rect = $('panel').getBoundingClientRect();
  if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) $('panel').close();
} });
load().then(refreshWidgets).catch(error => notice(error.message));
loadAI().catch(error => notice(error.message));
