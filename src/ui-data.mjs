import { DatabaseSync } from 'node:sqlite';
import { htmlContent } from './documents.mjs';
import { SCHOOL, schoolOrigin } from './client.mjs';
import { createHash } from 'node:crypto';
import { projectAssignments } from './assignment-workspace.mjs';

const categories = new Set(['content', 'overview', 'syllabus_source', 'assignments', 'quizzes', 'announcements',
  'calendar', 'calendar_occurrences', 'content_file', 'assignment_file', 'linked_content', 'video_transcript',
  'quiz_details', 'own_quiz_attempts', 'grades', 'own_feedback', 'feedback_file', 'rubrics',
  'discussion_forums', 'discussion_topics', 'discussion_posts', 'discussion_file']);
const deadlineCategories = new Set(['assignments', 'quizzes', 'quiz_details', 'calendar', 'calendar_occurrences']);
// Assignment details can hide entries that are still present in the assignment list.
const homeCategories = ['enrollments', 'announcements', 'assignment_detail', ...deadlineCategories];
const briefCoverageCategories = ['enrollments', 'assignments', 'quizzes', 'calendar', 'announcements'];
const textFields = new Set(['Title', 'Name', 'Subject', 'Text', 'Html', 'text', 'Description', 'Instructions',
  'Body', 'Content', 'StartDate', 'EndDate', 'DueDate', 'StartDateTime', 'EndDateTime',
  'DisplayedGrade', 'PointsNumerator', 'PointsDenominator', 'WeightedNumerator', 'WeightedDenominator',
  'Feedback', 'FeedbackText', 'Score', 'Points', 'MaxPoints', 'CompletionDate', 'TimeLimit']);

// Open for each request so logout, revoked access and new syncs are reflected immediately.
export function readInventory(path, view, course = '') {
  let db;
  try {
    db = new DatabaseSync(path, { readOnly: true });
    db.exec('PRAGMA busy_timeout=3000; BEGIN');
    const meta = key => {
      const row = db.prepare('SELECT value FROM meta WHERE key=?').get(key);
      return row ? JSON.parse(row.value) : null;
    };
    const state = meta('state');
    const brief = view === 'weekly-brief';
    const selected = view === 'courses' ? ['enrollments'] : view === 'home' || brief ? homeCategories : [];
    const courses = Array.isArray(course) ? course : course ? [course] : [];
    const filters = [];
    if (selected.length) filters.push(`category IN (${selected.map(() => '?').join(',')})`);
    if (courses.length) filters.push(`(course IN (${courses.map(() => '?').join(',')}) OR category = 'enrollments')`);
    const filter = filters.length ? ` WHERE ${filters.join(' AND ')}` : '';
    // The UI projects extracted text and metadata, so keep retained file bytes in SQLite.
    const rows = db.prepare(`SELECT key,course,category,json_remove(data, '$.base64') AS data,last_success,checked_at,outcome
      FROM resources${filter}`).all(...selected, ...courses)
      .map(row => ({ ...row, data: JSON.parse(row.data) }));
    const account = meta('account');
    return { ...projectInventory(rows, state, meta('school_origin') ?? SCHOOL, { brief }), scope: account ? createHash('sha256').update(account).digest('hex') : null };
  } catch (error) {
    if (error.code === 'ERR_SQLITE_ERROR' && /unable to open database/.test(error.message)) {
      return { courses: [], sources: [], state: null };
    }
    throw error;
  } finally { db?.close(); }
}

export function projectInventory(rows, state, origin = SCHOOL, { brief = false } = {}) {
  origin = schoolOrigin(origin);
  const enrollment = rows.find(row => row.category === 'enrollments' && !['denied', 'not_configured'].includes(row.outcome));
  const courses = (enrollment?.data ?? []).filter(item => item.Access?.CanAccess === true && item.OrgUnit?.Id)
    .map(item => ({ id: String(item.OrgUnit.Id), name: item.OrgUnit.Name || `Course ${item.OrgUnit.Id}`,
      active: item.Access.IsActive === true }));
  const allowed = new Map(courses.map(course => [course.id, course]));
  const assignments = projectAssignments(rows, courses, origin);
  const assignmentParents = new Set(assignments.map(item => `${item.course}:${item.id}`));
  const restrictedQuizzes = rows.filter(row => row.category === 'quiz_details' &&
    (['denied', 'not_configured'].includes(row.outcome) || row.data?.IsHidden || row.data?.IsLocked || row.data?.IsPublished === false));
  const restrictedQuizIds = brief ? new Set(restrictedQuizzes.map(row => `${row.course}:${row.key.split('/').at(-1)}`)) : null;
  const now = Date.now();
  const sources = [];
  for (const row of rows) {
    if (!categories.has(row.category) || !allowed.has(String(row.course)) || ['denied', 'not_configured'].includes(row.outcome)) continue;
    if (brief && row.category === 'assignments') continue;
    const schedule = brief && ['calendar', 'calendar_occurrences'].includes(row.category);
    const assignment = row.key?.match(/\/dropbox\/folders\/(\d+)(?:\/|$)/)?.[1] ||
      (row.category === 'rubrics' ? row.key?.match(/[?&]objectId=(\d+)(?:&|$)/)?.[1] : null);
    if (assignment && !assignmentParents.has(`${row.course}:${assignment}`)) continue;
    if (restrictedQuizzes.some(quiz => String(quiz.course) === String(row.course) && row.key?.startsWith(`${quiz.key}/`))) continue;
    const visit = (value, parentTitle = '', depth = 0, path = '$') => {
      if (!value || typeof value !== 'object' || depth > 15) return;
      if (Array.isArray(value)) {
        for (const [index, item] of value.entries()) {
          const id = item?.TopicId ?? item?.Id ?? item?.NewsId ?? item?.GradeObjectIdentifier ?? (brief ? item?.QuizId : undefined);
          visit(item, parentTitle, depth + 1, `${path}/${/^\d+$/.test(String(id)) ? `id${id}` : index}`);
        }
        return;
      }
      if (value.IsHidden || value.IsLocked || value.IsDeleted || value.IsPublished === false ||
        (!schedule && (Date.parse(value.StartDateTime) > now || Date.parse(value.EndDateTime) < now)) ||
        (row.category === 'announcements' && (Date.parse(value.StartDate) > now || Date.parse(value.EndDate) < now))) return;
      const quizId = brief && (row.category === 'quizzes' ? value.QuizId : row.category === 'quiz_details' ? row.key.split('/').at(-1) : null);
      if (quizId && restrictedQuizIds.has(`${row.course}:${quizId}`)) return;
      const title = String(value.Title || value.Name || value.Subject || value.title || parentTitle || row.category.replaceAll('_', ' '));
      const parts = [];
      const collect = (item, field, level = 0) => {
        if (typeof item === 'number') parts.push(`${field}: ${item}`);
        else if (typeof item === 'string') parts.push(['Html', 'Description', 'Instructions', 'Body', 'Content'].includes(field) ? htmlContent(item).text : item);
        else if (item && typeof item === 'object' && !Array.isArray(item) && level < 3) {
          for (const [key, child] of Object.entries(item)) if (textFields.has(key)) collect(child, key, level + 1);
        }
      };
      for (const [key, child] of Object.entries(value)) if (textFields.has(key)) collect(child, key);
      const text = [...new Set(parts.filter(Boolean))].join('\n').slice(0, 1_000_000);
      const folder = assignment || (row.category === 'assignments' && (path === '$' || /^\$\/id\d+$/.test(path)) ? value.Id : null);
      const topic = (row.category === 'content' ? value.TopicId : null) || row.key?.match(/\/content\/topics\/(\d+)\/file(?:$|[?#])/)?.[1];
      const url = /^\d+$/.test(String(folder ?? '')) ? `${origin}/d2l/lms/dropbox/user/folder_submit_files.d2l?db=${folder}&ou=${row.course}` :
        /^\d+$/.test(String(topic ?? '')) ? `${origin}/d2l/le/content/${row.course}/viewContent/${topic}/View` : `${origin}/d2l/home/${row.course}`;
      if (text) sources.push({ id: `${row.key}#${path}`, resourceKey: row.key, course: String(row.course),
        courseName: allowed.get(String(row.course)).name, title, text, category: row.category,
        lastSuccess: row.last_success, checkedAt: row.checked_at, stale: row.outcome !== 'available',
        dueDate: deadlineCategories.has(row.category) && Number.isFinite(Date.parse(value.DueDate)) ? value.DueDate : null,
        publishedAt: row.category === 'announcements' ? value.PublishedDate || value.StartDate || null : null,
        url, ...(quizId ? { quizId: String(quizId) } : {}) });
      for (const [key, child] of Object.entries(value)) {
        if (!textFields.has(key) && child && typeof child === 'object') visit(child, title, depth + 1, `${path}/${key}`);
      }
    };
    visit(row.data);
  }
  const inventory = { courses, sources, assignments, state, origin };
  if (brief) inventory.coverage = rows.filter(row => briefCoverageCategories.includes(row.category)).map(row => ({
    category: row.category, course: row.course == null ? null : String(row.course),
    outcome: row.outcome, lastSuccess: row.last_success, checkedAt: row.checked_at,
  }));
  return inventory;
}

export function homeInventory(inventory, now = Date.now()) {
  const widgetRow = ({ text, ...source }) => ({ ...source, excerpt: text.slice(0, 300) });
  return { scope: inventory.scope || 'local-empty', courses: inventory.courses,
    deadlines: inventory.sources.filter(source => Date.parse(source.dueDate) >= now)
      .sort((a, b) => Date.parse(a.dueDate) - Date.parse(b.dueDate)).map(widgetRow),
    announcements: inventory.sources.filter(source => source.category === 'announcements')
      .sort((a, b) => (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0)).map(widgetRow) };
}

export function shortcutInventory(inventory) {
  const shortcuts = new Map();
  for (const { course, courseName, category, title } of inventory.sources) {
    const ref = JSON.stringify([course, category, title]);
    shortcuts.set(ref, { ref, course, courseName, title });
  }
  return { scope: inventory.scope || 'local-empty', sources: [...shortcuts.values()] };
}

const stopWords = new Set('a an the what when where which who how are is was were do does did i my me we our you your for of to in on at and or about can could would should please find show tell looking today'.split(' '));

export function searchInventory(inventory, query, course = '') {
  // shortcut: local keyword retrieval only; replace with grounded prompt retrieval when that service exists.
  const terms = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])].filter(term => !stopWords.has(term));
  if (query.trim() && !terms.length) return { results: [], total: 0 };
  const matches = inventory.sources.filter(source => !course || source.course === course).map(source => {
    const title = `${source.title} ${source.courseName}`.toLowerCase();
    const body = source.text.toLowerCase();
    return { source, score: terms.reduce((score, term) => score + (title.includes(term) ? 3 : body.includes(term) ? 1 : 0), 0) };
  }).filter(item => !terms.length || item.score > 0).sort((a, b) => b.score - a.score);
  return { total: matches.length, results: matches.slice(0, 30).map(({ source }) => {
    const lower = source.text.toLowerCase();
    const first = terms.map(term => lower.indexOf(term)).filter(index => index >= 0);
    const start = Math.max(0, (first.length ? Math.min(...first) : 0) - 100);
    const { text, ...metadata } = source;
    return { ...metadata, excerpt: `${start ? '…' : ''}${text.slice(start, start + 700)}${text.length > start + 700 ? '…' : ''}` };
  }) };
}
