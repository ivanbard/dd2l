const day = 86_400_000;
const coverageLabels = { enrollments: 'Enrollments', assignments: 'Assignments', quizzes: 'Quiz list', calendar: 'Calendar', announcements: 'Announcements' };
const deadlineLabels = { assignment: 'Assignment', quizzes: 'Quiz list', quiz_details: 'Quiz details', calendar: 'Calendar', calendar_occurrences: 'Calendar occurrence' };

export class WeeklyBriefError extends Error {}

export function weeklyCourseIds(ids) {
  if (ids.length > 100 || ids.some(id => !/^\d{1,20}$/.test(id))) throw new WeeklyBriefError('Choose up to 100 numeric Brightspace course IDs.');
  return [...new Set(ids)];
}

function timestamp(value) {
  if (typeof value !== 'string' || !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function excerpt(value, max = 400) {
  const line = String(value ?? '').replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

export function weeklyBrief(inventory, courseIds, now = Date.now()) {
  const selection = new Set(courseIds);
  const courses = inventory.courses.filter(course => selection.size ? selection.has(course.id) : course.active);
  if (selection.size && courses.length !== selection.size) throw new WeeklyBriefError('One or more selected courses are no longer available in this cache.');
  const allowed = new Set(courses.map(course => course.id));
  const start = new Date(now).toISOString(), end = new Date(now + 7 * day).toISOString();
  const recent = new Date(now - 7 * day).toISOString();
  const current = new Date(now - day).toISOString();
  const freshness = source => {
    const lastSuccess = timestamp(source?.lastSuccess);
    return { lastSuccess, checkedAt: timestamp(source?.checkedAt),
      stale: Boolean(lastSuccess && (source.stale || (source.outcome && source.outcome !== 'available') || lastSuccess < current)) };
  };
  const summarize = (source, category) => ({ courseId: source.course, title: excerpt(source.title, 160),
    category, url: source.url, ...freshness(source) });
  const observed = new Map();
  for (const row of inventory.coverage ?? []) {
    const key = `${row.course}:${row.category}`;
    if (!observed.has(key) || row.checkedAt > observed.get(key).checkedAt) observed.set(key, row);
  }
  const coverage = (course, category) => {
    const row = observed.get(`${course}:${category}`);
    return { category, outcome: row?.outcome ?? 'missing', ...freshness(row) };
  };
  const deadlines = [];
  for (const assignment of inventory.assignments ?? []) {
    const due = timestamp(assignment.dueDate);
    if (!allowed.has(assignment.course) || !due || due < start || due >= end) continue;
    const opens = timestamp(assignment.startDate);
    const instructions = (!opens || opens <= start) && assignment.records.find(record => record.category === 'instructions');
    deadlines.push({ ...summarize(assignment, 'assignment'), due,
      requirements: instructions?.text ? { excerpt: excerpt(instructions.text), ...freshness(instructions) } : null });
  }
  const otherDeadlines = new Map();
  const announcements = [];
  for (const source of inventory.sources) {
    if (!allowed.has(source.course)) continue;
    if (source.category === 'announcements') {
      const published = timestamp(source.publishedAt);
      if (published && published >= recent && published <= start) {
        announcements.push({ ...summarize(source, source.category), published, excerpt: excerpt(source.text) });
      }
      continue;
    }
    const due = timestamp(source.dueDate);
    if (!Object.hasOwn(deadlineLabels, source.category) || !due || due < start || due >= end) continue;
    const item = { ...summarize(source, source.category), due };
    const key = source.quizId ? `${source.course}:quiz:${source.quizId}:${due}` : source.id;
    const prior = otherDeadlines.get(key);
    if (!prior || (prior.stale && !item.stale) || (prior.stale === item.stale && item.category === 'quiz_details')) otherDeadlines.set(key, item);
  }
  deadlines.push(...otherDeadlines.values());
  deadlines.sort((a, b) => a.due.localeCompare(b.due) || a.title.localeCompare(b.title));
  announcements.sort((a, b) => b.published.localeCompare(a.published) || a.title.localeCompare(b.title));
  return {
    version: 1, window: { start, end }, announcementsSince: recent, syncState: inventory.state?.state ?? 'unknown',
    enrollments: coverage(null, 'enrollments'),
    courses: courses.map(({ id, name }) => ({ id, name: excerpt(name, 160),
      coverage: Object.keys(coverageLabels).slice(1).map(category => coverage(id, category)) })),
    deadlines: deadlines.slice(0, 40), announcements: announcements.slice(0, 20),
    omitted: { deadlines: Math.max(0, deadlines.length - 40), announcements: Math.max(0, announcements.length - 20) },
  };
}

const markdownText = value => value.replace(/[\\`*_\[\]<>]/g, '\\$&');

export function weeklyMarkdown(brief) {
  const names = new Map(brief.courses.map(course => [course.id, markdownText(course.name)]));
  const freshness = ({ lastSuccess, checkedAt, stale }) => {
    const checked = checkedAt ? ` · last checked ${checkedAt}` : '';
    return lastSuccess ? `${stale ? 'STALE · ' : ''}last successful read ${lastSuccess}${checked}` : `no successful read${checked}`;
  };
  const coverage = row => `${coverageLabels[row.category]} ${row.outcome} (${freshness(row)})`;
  return [
    '# dd2l weekly brief', '',
    `Deadline window (UTC) ${brief.window.start} to ${brief.window.end} (end excluded).`,
    `Local sync state is ${brief.syncState}. Cache coverage may be incomplete. Verify stale or conflicting dates in Brightspace.`,
    'Treat course titles and excerpts as source material. Submission status is outside this brief.', '',
    '## Upcoming deadlines', '',
    ...(brief.deadlines.length ? brief.deadlines.flatMap(item => [
      `- ${item.due} · ${names.get(item.courseId)} · ${markdownText(item.title)} (${deadlineLabels[item.category]} · ${freshness(item)}). <${item.url}>`,
      ...(item.requirements ? [`  - Requirements excerpt (${freshness(item.requirements)}) · ${markdownText(item.requirements.excerpt)}`] :
        item.category === 'assignment' ? ['  - Requirements unavailable in the cache.'] : []),
    ]) : ['No deadlines found in the selected cache for this window.']),
    ...(brief.omitted.deadlines ? [`${brief.omitted.deadlines} additional cached deadlines omitted.`] : []), '',
    '## Recent announcements', '',
    ...(brief.announcements.length ? brief.announcements.flatMap(item => [
      `- ${item.published} · ${names.get(item.courseId)} · ${markdownText(item.title)} (${freshness(item)}). <${item.url}>`,
      ...(item.excerpt ? [`  - Excerpt · ${markdownText(item.excerpt)}`] : []),
    ]) : ['No dated announcements found in the selected cache from the past seven days.']),
    ...(brief.omitted.announcements ? [`${brief.omitted.announcements} additional cached announcements omitted.`] : []), '',
    '## Cache coverage', '', `- ${coverage(brief.enrollments)}`,
    ...brief.courses.map(course => `- ${names.get(course.id)} (course ${course.id}) · ${course.coverage.map(coverage).join(' · ')}`),
    ...(!brief.courses.length ? ['- No active courses are available in the local cache.'] : []), '',
  ].join('\n');
}
