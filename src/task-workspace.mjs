import { createHash } from 'node:crypto';
import { matches } from '../ui/answer-view.js';
import { researchActions } from './research.mjs';
import { assignmentNumberOf, assignmentWorkspace, namedCourseIds } from './assignment-workspace.mjs';
import { componentSourceIds, validComponents } from '../ui/component-contract.js';
import { validCanvas } from '../ui/canvas-contract.js';

const text = maxLength => ({ type: 'string', maxLength });
const object = properties => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const list = (items, maxItems, minItems = 0) => ({ type: 'array', items, minItems, maxItems });
export const workspacePlanSchema = object({
  title: text(160), goal: text(1000), question: text(500),
  sections: list(object({ title: text(160), purpose: text(500), sourceIds: list(text(80), 24, 1) }), 8),
});

const fail = message => Object.assign(new Error(message), { public: true });
const excerpt = (value, length) => value.length > length ? `${value.slice(0, length)}\n[Excerpt truncated.]` : value;
const sourceId = ref => createHash('sha256').update(ref).digest('base64url').slice(0, 24);
const terms = value => value.toLowerCase().match(/[\p{L}]+|\p{N}+/gu) || [];
const stopWords = new Set('a an and are about can could did do for from have how i in info information is it me my of on or our please the this to was were what when where which who will with would you'.split(' '));

export function selectCoursework(sources, query, courses, context, preferred = new Set()) {
  const named = new Set(namedCourseIds(courses, query));
  const words = terms(query);
  const labels = words.flatMap((word, index) => /^[a-z]+$/.test(word) && /^\d+$/.test(words[index + 1]) ? [` ${word} ${words[index + 1]} `] : []);
  const courseLabels = new Set(labels.filter(label => namedCourseIds(courses, label).length));
  const courseWords = new Set([...courseLabels].flatMap(terms));
  const keywords = [...new Set(words.filter(word => !stopWords.has(word) && !courseWords.has(word)))];
  const previous = new Set(context?.sourceIds);
  const ranked = sources.map(source => {
    const title = ` ${terms(source.title).join(' ')} `;
    const body = ` ${terms(source.text.slice(0, 16000)).join(' ')} `;
    const score = keywords.reduce((total, word) => total + (title.includes(` ${word} `) ? 5 : body.includes(` ${word} `) ? 1 : 0), 0)
      + labels.reduce((total, label) => total + (courseLabels.has(label) ? 0 : title.includes(label) ? 14 : body.includes(label) ? 3 : 0), 0);
    return { source, score: score + (named.has(source.course) ? 20 : 0) + (previous.has(source.id) ? 5 : 0)
      + (preferred.has(source.resourceKey) ? 40 : 0) - (source.stale ? 3 : 0) };
  }).sort((a, b) => b.score - a.score);
  const selected = new Map();
  const add = source => selected.set(source.id, source);
  const files = new Set(sources.filter(source => source.category === 'content_file' && source.url?.includes('/viewContent/')).map(source => source.url));
  const eligible = ranked.filter(({ source }) => (!source.status || ['available', 'stale'].includes(source.status)) &&
    !(source.category === 'content' && source.text.trim() === source.title.trim() && files.has(source.url)));
  for (const { source } of eligible.slice(0, named.size ? 10 : 6)) add(source);
  if (!named.size) {
    const represented = new Set([...selected.values()].map(source => source.course));
    for (const { source } of eligible) {
      if (selected.size >= 10) break;
      if (represented.has(source.course)) continue;
      represented.add(source.course);
      add(source);
    }
  }
  for (const { source } of eligible) {
    if (selected.size >= 12) break;
    add(source);
  }
  return [...selected.values()].map(({ text, ...source }) => ({ ...source, excerpt: excerpt(text, 2200) }));
}

export function taskCatalogue(inventory, course = '') {
  const allowed = new Set(inventory.courses.filter(item => !course || item.id === course).map(item => item.id));
  const parents = new Set((inventory.assignments || []).map(assignment => `${assignment.course}:${assignment.id}`));
  const sources = inventory.sources.filter(source => {
    const assignment = source.id.match(/\/dropbox\/folders\/(\d+)(?:\/|#|$)/)?.[1] ||
      (source.category === 'rubrics' ? source.id.match(/[?&]objectId=(\d+)(?:&|#|$)/)?.[1] : null);
    return allowed.has(source.course) && (!assignment || parents.has(`${source.course}:${assignment}`));
  }).map(source => ({ ...source,
    ref: JSON.stringify([source.course, source.category, source.id, source.title]),
  }));
  for (const assignment of inventory.assignments || []) {
    if (!allowed.has(assignment.course)) continue;
    const parent = `${assignment.course}:${assignment.id}`;
    sources.push({ ...assignment, category: 'assignment', ref: `${parent}:overview`,
      text: `Due: ${assignment.dueDate || 'Not retrieved'}\nOpens: ${assignment.startDate || 'Not retrieved'}\nCloses: ${assignment.endDate || 'Not retrieved'}\n${assignment.submissionStatus}`,
      records: undefined, parent });
    for (const record of assignment.records) sources.push({ ...record, title: `${assignment.title} · ${record.title}`,
      text: record.text || `${record.title}: ${record.status}. No readable text retrieved.`, ref: record.id, parent });
  }
  return sources.map(({ ref, records, ...source }) => ({ ...source, id: sourceId(ref) }));
}

export function buildTaskWorkspace(plan, sources, catalogueCount, total) {
  const byId = new Map(sources.map(source => [source.id, source]));
  if (!matches(plan, workspacePlanSchema) || !plan.title.trim() || !plan.goal.trim() || plan.sections.some(section => !section.sourceIds.length ||
    section.sourceIds.some(id => !byId.has(id)))) throw fail('The workspace plan could not be verified. Please retry.');
  const ids = [...new Set(plan.sections.flatMap(section => section.sourceIds))];
  if (ids.length > 24 || (!ids.length && !plan.question.trim())) throw fail('The workspace plan needs sources or a clarifying question. Please retry.');
  const evidence = ids.map(id => {
    const { text, ...source } = byId.get(id);
    return { ...source, excerpt: excerpt(text, 8000) };
  });
  return { workspace: { kind: 'task', title: plan.title, goal: plan.goal, question: plan.question,
    sections: plan.sections.map(section => ({ ...section, sources: section.sourceIds.map(id => {
      const source = byId.get(id);
      return { id, title: source.title, category: source.category, courseName: source.courseName,
        text: excerpt(source.text, 30_000), url: source.url, dueDate: source.dueDate || null,
        stale: !!source.stale, status: source.status || 'available', lastSuccess: source.lastSuccess || null };
    }) })),
    context: { goal: plan.goal, sourceIds: ids }, catalogueCount, total }, sources: evidence };
}

export function requirementsAssignment(inventory, query, course) {
  if (!/^\s*(?:please\s+)?(?:requirements|what\s+(?:(?:are|were)\s+(?:the\s+)?requirements|(?:should|do|did)\s+(?:i|we)\s+(?:(?:have|need)\s+to\s+)?(?:include|submit)))\b/i.test(query) ||
    /\b(?:verify|confirm|current|latest|updated?|changed?|still|today|compare|across|both|checklist|calculator|draft|workspace)\b/i.test(query)) return null;
  const target = assignmentWorkspace(inventory, query, course, '', { explicitTarget: true });
  return target?.status === 'resolved' && (!course || target.course === course) ? target : null;
}

function assignmentEvidence(inventory, target, query, incomplete = false) {
  const parent = `${target.course}:${target.id}`;
  const supporting = target.supporting.filter(source => source.reason !== 'Course policy reference');
  const requirements = target.records.filter(record => ['instructions', 'rubric', 'attachment'].includes(record.category));
  const primary = new Set(requirements.filter(record => record.text.trim() && !record.stale).map(record => sourceId(record.id)));
  const catalogue = taskCatalogue({ ...inventory, sources: supporting }, target.course);
  const overview = catalogue.find(source => source.parent === parent && source.category === 'assignment');
  const number = assignmentNumberOf(target.title);
  const handout = supporting.some(source => !source.stale && ['content_file', 'linked_content'].includes(source.category) &&
    source.text.trim() !== source.title.trim() && assignmentNumberOf(source.title) === number);
  if (!incomplete && (target.stale || (!primary.size && !handout) || requirements.some(record => record.stale ||
    (record.category === 'attachment' && (record.status !== 'available' || !record.text.trim()))))) return null;
  const records = catalogue.filter(source => primary.has(source.id));
  const sources = (incomplete ? [overview, ...records] : [
    ...records, overview, ...catalogue.filter(source => !source.parent),
  ]).slice(0, 24);
  return buildTaskWorkspace({ title: target.title.slice(0, 160), goal: query, question: '', sections: [
    { title: 'Assignment sources', purpose: incomplete ? 'View the assignment record in Brightspace.' : 'Coursework for this assignment.',
      sourceIds: sources.map(source => source.id) },
  ] }, sources, sources.length, sources.length);
}

function attachResearch(task, research) {
  if (research?.history.length) task.workspace.research = research.history.map(({ action, result }) => ({ action: action.action,
    section: action.section || 'resource', outcome: result.outcome, message: result.message || '', outcomes: result.outcomes || [] }));
  return task;
}

export async function composeAssignmentRequirements(inventory, target, query, refresh, research, { signal, onSources } = {}) {
  const cached = assignmentEvidence(inventory, target, query);
  onSources?.(inventory, (cached || assignmentEvidence(inventory, target, query, true)).sources);
  if (cached) return { task: cached };
  const number = assignmentNumberOf(target.title);
  const browse = section => research.execute({ action: 'browse', course: target.course, section, query: `assignment ${number}` });
  const read = item => research.execute({ action: 'read', resource: item.resource });
  let current = inventory, assignment = target, task, timedOut = false;
  const updateEvidence = () => {
    current = refresh();
    if (current.scope !== inventory.scope) throw fail('School account changed. Start a new request.');
    assignment = assignmentWorkspace(current, query, target.course, '', { explicitTarget: true });
    if (assignment?.id !== target.id) throw fail('This assignment is no longer available in the accessible coursework.');
    task = assignmentEvidence(current, assignment, query);
  };
  try {
    const listing = await browse('assignments');
    const matches = listing.resources.filter(item => item.kind === 'assignment' && item.title === target.title.slice(0, 200));
    if (research.available && matches.length === 1) {
      const detail = await read(matches[0]);
      for (const item of detail.resources.slice(0, 3)) {
        if (!research.available) break;
        await read(item);
      }
    }
    updateEvidence();
    if (!task && research.available) {
      const content = await browse('content');
      for (const item of content.resources.filter(item => assignmentNumberOf(item.title) === number).slice(0, 2)) {
        if (!research.available) break;
        await read(item);
      }
      updateEvidence();
    }
  } catch (error) {
    signal?.throwIfAborted();
    if (error.name !== 'TimeoutError') throw error;
    timedOut = true;
    updateEvidence();
  }
  if (task) return { task: attachResearch(task, research) };
  const stopped = research.history.find(({ result }) => result.message)?.result;
  const reason = timedOut ? 'The Brightspace check took too long.' : stopped?.outcome === 'busy'
    ? 'Another dd2l process is using the Brightspace connector.' : stopped?.message
    || 'The Brightspace connector found no readable instructions, rubric, or handout for this assignment.';
  return { task: attachResearch(assignmentEvidence(current, assignment, query, true), research),
    warning: `${reason} Open the assignment from the source below.` };
}

export function validTaskContext(context) {
  if (context === null) return true;
  if (!context || typeof context !== 'object' || Array.isArray(context)) return false;
  const { summary, ...references } = context;
  return matches(references, object({ goal: text(1000), sourceIds: list(text(80), 24) })) &&
    (summary === undefined || (typeof summary === 'string' && summary.length <= 12_000));
}

export const readingProgram = (title, goal, reading) => ({ title, goal, answer: '', layout: 'stack',
  sections: [{ id: 'reading', title: 'Answer', type: 'reading', ...reading }] });

export async function composeTaskWorkspace(llm, inventory, query, model, course, context, signal, refresh = () => inventory, research = null,
  { previous = null, onSources, onProgress } = {}) {
  let accountScope = inventory.scope;
  const checkedInventory = value => {
    if (accountScope && value.scope !== accountScope) throw fail('School account changed or its cache was cleared. Start a new request.');
    accountScope ||= value.scope;
    return value;
  };
  for (let round = 0; round <= 4; round++) {
    signal?.throwIfAborted();
    const current = checkedInventory(round ? refresh() : inventory);
    const all = taskCatalogue(current, course);
    const courses = current.courses.filter(item => !course || item.id === course);
    const sources = selectCoursework(all, query, courses, context, research?.keys);
    onSources?.(current, sources);
    const workspace = (title, goal, question, selection) => attachResearch(buildTaskWorkspace({ title, goal, question, sections: selection.length ? [
      { title: 'Sources', purpose: 'Coursework for this request.', sourceIds: selection.map(source => source.id) },
    ] : [] }, all, sources.length, all.length), research);
    let reply;
    try {
      reply = await llm.respondWorkspace(query, model, { sources, courses, now: new Date().toISOString(),
        ...(research ? { browsing: { available: round < 4 && research.available, remaining: round < 4 ? research.remaining : 0, history: research.history } } : {}),
      }, context, previous, signal, onProgress && (event => onProgress(current, sources, event)));
    } catch (error) {
      signal?.throwIfAborted();
      if (!sources.length) throw error;
      return { task: workspace('Coursework sources', query, '', sources), inventory: current,
        warning: error.public ? error.message : 'An AI answer is unavailable. The coursework sources are below.' };
    }
    if (reply.requests?.length) {
      if (!matches(reply.requests, researchActions)) throw fail('The model returned invalid Brightspace read requests.');
      if (!research || round === 4 || !research.available) throw fail('The model exceeded the live reading budget. Please narrow your request.');
      for (const action of reply.requests) {
        if (!research.available) break;
        await research.execute(action);
      }
      continue;
    }
    const program = reply.reading ? readingProgram(reply.title, query, reply.reading) : reply.program;
    const title = program?.title || reply.title;
    const question = reply.question || '';
    const standard = program && validComponents(program, sources);
    if (!question && !standard && !validCanvas(program)) throw fail('The generated workspace could not be verified. Please retry.');
    const ids = standard ? new Set([...componentSourceIds(program),
      ...(reply.brief || []).flatMap(block => block.sourceIds),
      ...[...JSON.stringify(program).matchAll(/\[([\w-]{24})\]/g)].map(match => match[1])]) : new Set();
    const selection = question ? [] : ids.size ? sources.filter(source => ids.has(source.id)) : sources;
    return { task: workspace(title, program?.goal || query, question, selection), program, brief: reply.brief, inventory: current };
  }
}
