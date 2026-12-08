import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { readInventory, searchInventory, homeInventory, shortcutInventory } from './ui-data.mjs';
import { demoInventory } from './ui-demo.mjs';
import { ChatGPT } from './llm.mjs';
import { assignmentWorkspace, namedCourseIds } from './assignment-workspace.mjs';
import { requirementsAssignment, composeAssignmentRequirements, composeTaskWorkspace, validTaskContext, taskCatalogue, readingProgram } from './task-workspace.mjs';
import { validCanvasContext, validCanvas } from '../ui/canvas-contract.js';
import { canvasDocument } from './canvas.mjs';
import { createResearch } from './research.mjs';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { validComponents, validComponentContext } from '../ui/component-contract.js';
import { componentDocument } from './component-frame.mjs';
import { weeklyBrief, WeeklyBriefError, weeklyCourseIds, weeklyMarkdown } from './weekly-brief.mjs';

const root = fileURLToPath(new URL('../ui/', import.meta.url));
const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const workspaceScope = inventory => inventory.scope ? createHash('sha256').update(JSON.stringify([inventory.scope, inventory.origin || 'demo'])).digest('hex') : null;
const sourceAvailability = (before, after, course) => {
  if (workspaceScope(before) !== workspaceScope(after)) return null;
  const currentSources = new Map(taskCatalogue(after, course).map(source => [source.id, source]));
  return source => {
    const current = currentSources.get(source.id);
    return current && (current.status === source.status || !['missing', 'inaccessible', 'not_configured'].includes(current.status));
  };
};
const previewCards = sources => sources.map(({ id, title, url, courseName, stale, excerpt }) =>
  ({ id, title, url, courseName, stale, excerpt: excerpt.length > 420 ? `${excerpt.slice(0, 420).trimEnd()}…` : excerpt }));

function signInPage(connected, first = false) {
  const title = connected ? (first ? "You're using your ChatGPT plan" : 'ChatGPT connected') : 'Sign-in did not complete';
  const message = connected
    ? 'Eligible AI requests use your ChatGPT plan. You can manage limits in ChatGPT Settings → Usage.'
    : 'Return to dd2l and open Settings to try signing in again.';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark"><title>${title} · dd2l</title>
<link rel="icon" href="/assets/logo.svg" type="image/svg+xml"><link rel="stylesheet" href="/style.css"></head>
<body class="auth-page"><main class="auth-content" aria-labelledby="auth-heading">
<a class="auth-brand" href="/" aria-label="dd2l home"><img src="/assets/logo.svg" width="40" height="40" alt=""><span>dd2l</span></a>
<p class="auth-status">${connected ? 'Account connected' : 'Connection interrupted'}</p>
<h1 id="auth-heading">${title}</h1><p class="auth-message">${message}</p>
<a class="auth-return" href="/">${connected && first ? 'Got it — return to dd2l' : 'Return to dd2l'} <span aria-hidden="true">→</span></a>
${connected ? '<a class="auth-usage" href="https://chatgpt.com/settings/usage" target="_blank" rel="noopener noreferrer">Manage usage in ChatGPT ↗</a>' : ''}
</main></body></html>`;
}

export function createUiServer({ demo = false, connector, shutdownSignal, inventoryPath = connector?.store.path || join(process.env.LOCALAPPDATA || '', 'dd2l', 'inventory.sqlite'),
  llm = demo ? null : new ChatGPT(join(process.env.LOCALAPPDATA || '', 'dd2l')) } = {}) {
  const token = randomBytes(32).toString('base64url');
  const authorized = value => typeof value === 'string' && /^[\w-]{43}$/.test(value) &&
    timingSafeEqual(Buffer.from(value), Buffer.from(token));
  const server = createServer(async (req, res) => {
    const authority = `127.0.0.1:${res.socket.localPort}`;
    const cookieName = `dd2l_session_${res.socket.localPort}`;
    let streaming = false;
    const headers = (status, type, policy) => {
      res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin', 'X-Frame-Options': policy ? 'SAMEORIGIN' : 'DENY',
        'Content-Security-Policy': policy || "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'" });
    };
    const send = (status, body, type = 'application/json', policy) => {
      if (res.destroyed || res.writableEnded) return;
      if (streaming) { res.end(`${JSON.stringify({ type: 'result', status, data: body })}\n`); return; }
      headers(status, type, policy);
      res.end(type === 'application/json' ? JSON.stringify(body) : body);
    };
    const callback = req.method === 'GET' && req.url.startsWith('/auth/callback?');
    if (req.headers.host !== authority || (!callback && ((req.headers.origin && req.headers.origin !== `http://${authority}`) || req.headers['sec-fetch-site'] === 'cross-site'))) {
      send(403, { error: 'Open dd2l using its local URL.' }); return;
    }
    try {
      const url = new URL(req.url, `http://${authority}`);
      if (url.pathname === '/auth/session') {
        if (req.method !== 'POST' || req.headers.origin !== `http://${authority}` || !authorized(req.headers['x-dd2l-token'])) {
          send(403, { error: 'Open dd2l using its workspace link.' }); return;
        }
        res.writeHead(204, { 'Set-Cookie': `${cookieName}=${token}; HttpOnly; SameSite=Strict; Path=/`, 'Cache-Control': 'no-store' });
        res.end(); return;
      }
      if (url.pathname.startsWith('/api/') || ['/canvas-frame', '/component-frame'].includes(url.pathname)) {
        const cookies = (req.headers.cookie || '').split(';').map(value => value.trim());
        const session = cookies.find(value => value.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
        if (!authorized(session)) { send(401, { error: 'Open dd2l using its workspace link.' }); return; }
      }
      if (callback) {
        try {
          if (!llm || demo) throw new Error('disabled');
          const result = await llm.callback(url.searchParams);
          send(200, signInPage(true, result.first), 'text/html; charset=utf-8');
        } catch { send(400, signInPage(false), 'text/html; charset=utf-8'); }
        return;
      }
      if (url.pathname.startsWith('/api/llm/')) {
        if (!llm || demo) { send(200, { disabled: true, accounts: [], active: null }); return; }
        if (req.method === 'GET' && url.pathname === '/api/llm/status') { send(200, await llm.status()); return; }
        if (req.method === 'GET' && url.pathname === '/api/llm/models') { send(200, await llm.models()); return; }
        if (req.method !== 'POST') { send(405, { error: 'Use POST for AI actions.' }); return; }
        if (req.headers.origin !== `http://${authority}` || !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) { send(403, { error: 'AI actions require a local JSON request.' }); return; }
        const chunks = [];
        let bytes = 0;
        for await (const chunk of req) {
          bytes += chunk.length;
          if (bytes > (url.pathname === '/api/llm/answer' ? 1_000_000 : 8192)) { send(413, { error: 'Request too large.' }); return; }
          chunks.push(chunk);
        }
        let data;
        try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { send(400, { error: 'Invalid JSON.' }); return; }
        if (!data || typeof data !== 'object' || Array.isArray(data)) { send(400, { error: 'Invalid request.' }); return; }
        if (['login', 'select'].includes(url.pathname.split('/').at(-1)) && data.id !== undefined && (typeof data.id !== 'string' || data.id.length > 300)) { send(400, { error: 'Invalid account.' }); return; }
        if (url.pathname === '/api/llm/login') send(200, await llm.login(`http://${authority}/auth/callback`, data.id));
        else if (url.pathname === '/api/llm/select') send(200, await llm.select(data.id));
        else if (url.pathname === '/api/llm/logout') send(200, await llm.logout());
        else if (url.pathname === '/api/llm/answer') {
          const { q, course = '', assignment = '', context = null, canvas = null, components = null, model, consent } = data;
          if (typeof q !== 'string' || !q.trim() || q.length > 500 || typeof course !== 'string' || (course && !/^\d+$/.test(course)) || typeof model !== 'string' || !model || model.length > 200 || consent !== true) {
            send(400, { error: 'Provide a question, course, model and permission to share coursework and workspace progress with OpenAI.' }); return;
          }
          if (typeof assignment !== 'string' || (assignment && (!/^\d+$/.test(assignment) || !course))) { send(400, { error: 'Invalid assignment context.' }); return; }
          if (!validTaskContext(context)) { send(400, { error: 'Invalid workspace context.' }); return; }
          if (!validCanvasContext(canvas)) { send(400, { error: 'Invalid canvas state.' }); return; }
          if (!validComponentContext(components) || (components && canvas)) { send(400, { error: 'Invalid component workspace.' }); return; }
          const refreshInventory = () => readInventory(inventoryPath, undefined, course);
          const named = !course && !components && !canvas && !context?.sourceIds.length
            ? namedCourseIds(readInventory(inventoryPath, 'courses').courses, q) : [];
          const inventory = named.length === 1 ? readInventory(inventoryPath, undefined, named[0]) : refreshInventory();
          if (components && data.scope !== workspaceScope(inventory)) { send(409, { error: 'The school account changed. Reopen your saved work for this account.' }); return; }
          if (components && !validComponents(components.program, taskCatalogue(inventory, course))) { send(404, { error: 'Some workspace sources are no longer accessible. Your saved draft remains on this device.' }); return; }
          if (course && !inventory.courses.some(c => c.id === course)) { send(404, { error: 'Course is not available in this inventory.' }); return; }
          const selected = assignment && inventory.assignments?.find(item => item.course === course && item.id === assignment);
          if (assignment && !selected) { send(404, { error: 'Assignment is not available in this inventory.' }); return; }
          const request = selected ? `${q}\nSelected assignment: ${selected.title.slice(0, 160)}` : q;
          const controller = new AbortController();
          const abort = () => controller.abort();
          res.on('close', abort);
          try {
            const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(300_000), ...(shutdownSignal ? [shutdownSignal] : [])]);
            const publish = req.headers.accept === 'application/x-ndjson' ? (current, event) => {
              if (res.destroyed || signal.aborted) return;
              if (!streaming) {
                headers(200, 'application/x-ndjson');
                streaming = true;
              }
              res.write(`${JSON.stringify({ ...event, scope: workspaceScope(current) })}\n`);
            } : undefined;
            let previewSources = [];
            const onSources = publish && ((current, candidates) => {
              if (previewSources.length || !candidates.length) return;
              previewSources = candidates.slice(0, 2);
              publish(current, { type: 'sources', sources: previewCards(previewSources) });
            });
            const onProgress = publish && ((current, candidates, reading) => {
              if (reading.type === 'workspace') { publish(current, reading); return; }
              const sources = candidates.filter(source => reading.sourceIds.includes(source.id))
                .map(({ id, title, url, stale }) => ({ id, title, url, stale }));
              publish(current, { type: 'reading', text: reading.text, sources });
            });
            const target = requirementsAssignment(inventory, q, course);
            const direct = target && await composeAssignmentRequirements(inventory, target, q,
              () => readInventory(inventoryPath, undefined, target.course),
              createResearch({ connector, inventoryPath, scope: target.course, accountScope: inventory.scope || '',
                signal: AbortSignal.any([signal, AbortSignal.timeout(8_000)]) }), { signal, onSources });
            const result = direct ||
              await composeTaskWorkspace(llm, inventory, request, model, course, context, signal, refreshInventory,
                createResearch({ connector, inventoryPath, scope: course, accountScope: inventory.scope || '', signal }),
                { previous: components || canvas, onSources, onProgress });
            const { task } = result;
            const evidenceInventory = result.inventory || inventory;
            if (task.workspace.question) {
              const current = refreshInventory();
              const choice = !selected && workspaceScope(current) === workspaceScope(evidenceInventory) && assignmentWorkspace(current, q, course);
              const choices = choice?.status === 'choose' ? choice.choices.filter(item => !course || item.course === course) : [];
              if (choices.length > 1) task.workspace.choices = choices;
              send(200, task); return;
            }
            const evidence = [...task.sources, ...previewSources];
            const firstCourse = evidence[0]?.course;
            const evidenceCourse = evidence.every(source => source.course === firstCourse) ? firstCourse : course;
            const refreshEvidence = () => readInventory(inventoryPath, undefined, evidenceCourse);
            const checkEvidence = current => sourceAvailability(evidenceInventory, current, course);
            try {
              if (result.warning) {
                const available = checkEvidence(refreshEvidence());
                if (!available || !task.sources.every(available)) {
                  send(409, { error: 'Coursework access changed during generation. Refresh before continuing.' }); return;
                }
                send(200, { ...task, answerWarning: result.warning }); return;
              }
              const generated = direct ? readingProgram(task.workspace.title, task.workspace.goal,
                await llm.explainAssignmentRequirements(q, model, task.sources, signal,
                  onProgress && (event => onProgress(evidenceInventory, task.sources, event)))) : result.program;
              const standard = validComponents(generated, task.sources);
              if (!standard && !validCanvas(generated)) throw new Error('Invalid generated workspace');
              const currentInventory = refreshEvidence();
              const available = checkEvidence(currentInventory);
              if (!available || !task.sources.every(available)) {
                send(409, { error: 'Coursework access changed during generation. Refresh before continuing.' }); return;
              }
              send(200, { [standard ? 'components' : 'canvas']: generated, answer: generated.answer,
                scope: workspaceScope(currentInventory), brief: result.brief,
                ...(publish && { previewSources: previewCards(previewSources.filter(available)) }), ...task });
            } catch (error) {
              if (controller.signal.aborted) throw error;
              const available = checkEvidence(refreshEvidence());
              if (!available || !task.sources.every(available)) {
                send(409, { error: 'Coursework access changed. Refresh before continuing.' }); return;
              }
              send(200, { ...task, answerWarning: error.public ? error.message : 'AI explanation is unavailable. Your selected sources are available below.' });
            }
          }
          finally { res.off('close', abort); }
        } else send(404, { error: 'Not found.' });
        return;
      }
      if (req.method !== 'GET') { send(405, { error: 'This route is read-only.' }); return; }
      if (url.pathname === '/api/weekly-brief') {
        try {
          const ids = weeklyCourseIds(url.searchParams.getAll('course'));
          const now = Date.now();
          const inventory = demo ? demoInventory({ brief: true, now }) : readInventory(inventoryPath, 'weekly-brief', ids);
          if (url.searchParams.has('scope') && (url.searchParams.get('scope') || null) !== workspaceScope(inventory)) {
            send(409, { error: 'The school account changed. Close and reopen the weekly brief.' }); return;
          }
          send(200, { markdown: weeklyMarkdown(weeklyBrief(inventory, ids, now)) });
        } catch (error) {
          if (!(error instanceof WeeklyBriefError)) throw error;
          send(400, { error: error.message });
        }
        return;
      }
      if (url.pathname.startsWith('/api/')) {
        if (!['/api/status', '/api/courses', '/api/search', '/api/home', '/api/home/shortcuts', '/api/source', '/api/workspace-sources'].includes(url.pathname)) { send(404, { error: 'Not found.' }); return; }
        const query = url.searchParams.get('q') || '';
        const course = url.searchParams.get('course') || '';
        const assignment = url.searchParams.get('assignment') || '';
        if (assignment && (!/^\d+$/.test(assignment) || !course)) { send(400, { error: 'Invalid assignment context.' }); return; }
        if (query.length > 500 || (course && !/^\d+$/.test(course))) { send(400, { error: 'Use a query of at most 500 characters and a valid course.' }); return; }
        const view = url.pathname === '/api/courses' ? 'courses' : url.pathname === '/api/home' ? 'home' : undefined;
        const inventory = demo ? demoInventory({ now: Date.now() }) : readInventory(inventoryPath, view);
        if (course && !inventory.courses.some(item => item.id === course)) { send(404, { error: 'Course is not available in this inventory.' }); return; }
        if (url.pathname === '/api/workspace-sources') {
          const ids = (url.searchParams.get('ids') || '').split(',');
          if (!ids.length || ids.length > 24 || ids.some(id => !/^[\w-]{24}$/.test(id))) { send(400, { error: 'Invalid workspace source references.' }); return; }
          const catalogue = taskCatalogue(inventory, course);
          const selected = ids.map(id => catalogue.find(source => source.id === id));
          if (selected.some(source => !source)) { send(404, { error: 'Some coursework is no longer accessible. You can still export your draft from Saved work.' }); return; }
          send(200, { scope: workspaceScope(inventory), sources: selected.map(({ id, title, courseName, category, course, text, dueDate, stale, url, lastSuccess }) =>
            ({ id, title, courseName, category, course, excerpt: text.slice(0, 8000), dueDate, stale, url, lastSuccess })) });
        }
        else if (url.pathname === '/api/source') {
          const id = url.searchParams.get('id') || '';
          if (!/^[\w-]{24}$/.test(id)) { send(400, { error: 'Invalid source reference.' }); return; }
          const source = taskCatalogue(inventory, course).find(source => source.id === id);
          if (!source) { send(404, { error: 'This source is no longer available. Refresh the workspace.' }); return; }
          send(200, { id: source.id, title: source.title, courseName: source.courseName, text: source.text.slice(0, 100_000),
            url: source.url, stale: !!source.stale, lastSuccess: source.lastSuccess || null });
        }
        else if (url.pathname === '/api/status') send(200, { demo, scope: workspaceScope(inventory), state: inventory.state,
          courseCount: inventory.courses.length, sourceCount: inventory.sources.length,
          lastSuccess: inventory.sources.map(source => source.lastSuccess).filter(Boolean).sort().at(-1) || null });
        else if (url.pathname === '/api/home') send(200, { ...homeInventory(inventory), demo });
        else if (url.pathname === '/api/home/shortcuts') send(200, shortcutInventory(inventory));
        else if (view === 'courses') send(200, { courses: inventory.courses, demo, scope: workspaceScope(inventory) });
        else send(200, { ...searchInventory(inventory, query, course), workspace: query ? assignmentWorkspace(inventory, query, course, assignment) : null, demo });
        return;
      }
      if (url.pathname === '/canvas-frame') {
        const frame = canvasDocument();
        send(200, frame.html, 'text/html; charset=utf-8', frame.policy); return;
      }
      if (url.pathname === '/component-frame') {
        const frame = await componentDocument();
        send(200, frame.html, 'text/html; charset=utf-8', frame.policy); return;
      }
      const path = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      if (!/^(?:index\.html|app\.js|canvas\.js|canvas-contract\.js|component-contract\.js|workspace-plan\.js|workspace\.js|workspace-storage\.js|widgets\.js|widget-layout\.js|assignment-workspace\.js|answer-view\.js|answer-renderer\.js|loading\.js|(?:style|typography)\.css|assets\/(?:[a-z-]+\.(?:svg|png)|manrope-(?:regular|semibold|bold)\.woff2))$/.test(path)) { send(404, { error: 'Not found.' }); return; }
      send(200, await readFile(join(root, path)), mime[extname(path)]);
    } catch (error) {
      send(error.code === 'ENOENT' ? 404 : 503, { error: error.public ? error.message : error.code === 'ENOENT' ? 'Not found.' : 'Local data or AI service is unavailable. Retry after the current operation finishes.' });
    }
  });
  server.accessToken = token;
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { demo: { type: 'boolean' }, port: { type: 'string', default: '4173' } } });
  const port = Number(values.port);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Port must be between 1024 and 65535.');
  if (!values.demo && !process.env.LOCALAPPDATA) throw new Error('Live inventory requires Windows LOCALAPPDATA. Use --demo for sample data.');
  const controller = new AbortController();
  const server = createUiServer({ demo: values.demo, shutdownSignal: controller.signal });
  server.on('error', error => { console.error(`Could not start UI: ${error.code}`); process.exitCode = 1; });
  server.listen(port, '127.0.0.1', () => console.log(`dd2l ${values.demo ? 'DEMO (sample data)' : '(local cached coursework)'}: http://127.0.0.1:${port}/#${server.accessToken}`));
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { controller.abort(); server.close(); server.closeAllConnections(); });
}
