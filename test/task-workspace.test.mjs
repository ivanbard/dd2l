import test from 'node:test';
import assert from 'node:assert/strict';
import { taskCatalogue, selectCoursework, buildTaskWorkspace, composeTaskWorkspace, validTaskContext } from '../src/task-workspace.mjs';
import { demoInventory } from '../src/ui-demo.mjs';
import { projectInventory } from '../src/ui-data.mjs';

const plan = (sources, goal = 'Prepare for my seminar') => ({ title: 'Seminar preparation', goal, question: '',
  sections: [{ title: 'Understand and practice', purpose: 'Read these before preparing questions', sourceIds: sources.map(source => source.id) }] });

test('one response sees varied coursework without an assignment matcher or exact query overlap', async () => {
  const inventory = demoInventory();
  const request = 'I feel behind and want to make the best use of my afternoon';
  let planned = false;
  const { task: result } = await composeTaskWorkspace({ respondWorkspace: async (q, model, input, context) => {
    planned = true;
    assert.equal(q, request);
    assert.equal(model, 'selected-model');
    assert.equal(context, null);
    const elec = input.sources.find(source => source.courseName.includes('ELEC 425'));
    const psyc = input.sources.find(source => source.courseName.includes('PSYC 100'));
    assert.ok(elec && psyc);
    return { title: 'Prioritize coursework across my classes', reading: { text: 'Review upcoming work', sourceIds: [elec.id, psyc.id] } };
  } }, inventory, request, 'selected-model', '', null);
  assert.ok(planned);
  assert.equal(result.workspace.kind, 'task');
  assert.equal(result.workspace.goal, request);
  assert.equal(new Set(result.sources.map(source => source.course)).size, 2);
  assert.equal(result.workspace.sections[0].title, 'Sources');
  assert.ok(result.sources.every(source => source.excerpt && source.url));
});

test('course scope is enforced and generated IDs, URLs, unsupported properties and ungrounded plans are rejected', () => {
  const catalogue = taskCatalogue(demoInventory(), '103');
  assert.ok(catalogue.every(source => source.course === '103'));
  const forged = plan([{ id: 'invented' }]);
  assert.throws(() => buildTaskWorkspace(forged, catalogue, catalogue.length, catalogue.length), /verified/);
  const value = plan(catalogue.slice(0, 1));
  value.sections[0].url = 'javascript:alert(1)';
  assert.throws(() => buildTaskWorkspace(value, catalogue, 1, 1), /verified/);
  assert.throws(() => buildTaskWorkspace({ ...plan([]), sections: [] }, catalogue, 1, 1), /sources or a clarifying question/);
  const foreign = taskCatalogue(demoInventory(), '102')[0];
  assert.throws(() => buildTaskWorkspace(plan([foreign]), catalogue, catalogue.length, catalogue.length), /verified/);
  assert.equal(validTaskContext({ goal: 'Study', sourceIds: ['known'] }), true);
  assert.equal(validTaskContext({ goal: 'Study', sourceIds: ['known'], summary: 'Previous study steps' }), true);
  assert.equal(validTaskContext({ goal: 'Study', sourceIds: [], summary: 'x'.repeat(12001) }), false);
  assert.equal(validTaskContext({ goal: 'Study', sourceIds: ['known'], admin: true }), false);
  assert.equal(validTaskContext({ goal: 'x'.repeat(1001), sourceIds: [] }), false);
});

test('follow-up context reaches the model and can be replaced by a new goal', async () => {
  const inventory = demoInventory();
  const first = taskCatalogue(inventory).find(source => source.category === 'rubric');
  const context = { goal: 'Finish the filter design report', sourceIds: [first.id] };
  const query = 'Actually help me prepare for psychology instead';
  const { task: result } = await composeTaskWorkspace({ respondWorkspace: async (q, model, { sources }, previous) => {
    assert.deepEqual(previous, context);
    assert.equal(q, 'Actually help me prepare for psychology instead');
    const ids = sources.filter(source => source.courseName.includes('PSYC')).map(source => source.id);
    return { title: 'Prepare for psychology', reading: { text: 'Review the notes', sourceIds: ids } };
  } }, inventory, query, 'model', '', context);
  assert.equal(result.workspace.context.goal, query);
  assert.ok(result.sources.every(source => source.course === '102'));
});

test('clarification and missing evidence remain workspaces instead of fabricated answers', () => {
  const result = buildTaskWorkspace({ title: 'Choose a course', goal: 'Prepare for an exam',
    question: 'Which course and exam are you preparing for?', sections: [] }, [], 0, 0);
  assert.match(result.workspace.question, /Which course/);
  assert.deepEqual(result.sources, []);
  assert.deepEqual(result.workspace.context.sourceIds, []);
});

test('a bounded shortlist retains cross-course coverage and ranks numbered titles without a prompt-specific rule', () => {
  const sources = Array.from({ length: 600 }, (_, index) => ({ id: `${index}`, course: '1', courseName: 'Large course',
    category: 'content', title: `Lecture ${index}`, text: 'Calculus', url: 'https://school.example' }));
  sources.push({ id: 'small', course: '2', courseName: 'Small course', category: 'quizzes', title: 'Midterm', text: 'Memory' });
  const courses = [{ id: '1', name: 'MATH 101' }, { id: '2', name: 'PSYC 102' }];
  const selected = selectCoursework(sources, 'Calculus', courses);
  assert.equal(selected.length, 12);
  assert.ok(selected.some(source => source.id === 'small'));
  assert.equal(selectCoursework(sources, 'info on lecture21 in MATH 101', courses)[0].title, 'Lecture 21');
});

test('source identities survive unrelated inventory additions', () => {
  const inventory = demoInventory();
  const original = taskCatalogue(inventory);
  const changed = structuredClone(inventory);
  changed.sources.unshift({ ...changed.sources[0], id: 'new-key#0', title: 'New unrelated source' });
  assert.deepEqual(taskCatalogue(changed).slice(1).map(source => source.id), original.map(source => source.id));
});

test('quiz details, released grades and feedback are available without raw API fields or hidden data', () => {
  const enrollment = { category: 'enrollments', data: [{ OrgUnit: { Id: 1, Name: 'Course' }, Access: { CanAccess: true } }] };
  const inventory = projectInventory([enrollment,
    { key: 'quiz', course: '1', category: 'quiz_details', outcome: 'available', data: { Name: 'Midterm', Description: { Text: 'Review memory.' }, token: 'private-token' } },
    { key: 'grade', course: '1', category: 'grades', outcome: 'available', data: [{ Name: 'Midterm', PointsNumerator: 18, PointsDenominator: 20 }] },
    { key: 'feedback', course: '1', category: 'own_feedback', outcome: 'available', data: { Feedback: { Text: 'Explain your reasoning.' } } },
    { key: 'hidden', course: '1', category: 'quiz_details', outcome: 'available', data: { Name: 'hidden-secret', IsHidden: true } },
    { key: 'hidden/attempts', course: '1', category: 'own_quiz_attempts', outcome: 'available', data: { Name: 'hidden-attempt-secret', CompletionDate: '2026-11-02' } },
  ], null);
  const sources = taskCatalogue(inventory);
  assert.ok(sources.some(source => source.category === 'quiz_details'));
  assert.ok(sources.some(source => source.text.includes('PointsNumerator: 18')));
  assert.ok(sources.some(source => source.text.includes('Explain your reasoning.')));
  assert.doesNotMatch(JSON.stringify(sources), /private-token|hidden-secret|hidden-attempt-secret/);
});

test('cached children of a hidden or removed assignment cannot re-enter the model catalogue', () => {
  const inventory = demoInventory();
  inventory.assignments = inventory.assignments.filter(assignment => assignment.id !== '202');
  const catalogue = taskCatalogue(inventory);
  assert.ok(!catalogue.some(source => source.category === 'assignment_file'));
  assert.ok(!catalogue.some(source => source.title === 'Filter design rubric'));
});

test('identically named topics remain distinct and native IDs survive topic insertion', () => {
  const enrollment = { category: 'enrollments', data: [{ OrgUnit: { Id: 1, Name: 'Course' }, Access: { CanAccess: true } }] };
  const row = { key: 'toc', course: '1', category: 'content', outcome: 'available', data: { Topics: [
    { TopicId: 1, Title: 'Overview', Description: { Text: 'First topic' } },
    { TopicId: 2, Title: 'Overview', Description: { Text: 'Second topic' } },
  ] } };
  const original = taskCatalogue(projectInventory([enrollment, row], null));
  assert.equal(new Set(original.map(source => source.id)).size, 2);
  row.data.Topics.unshift({ TopicId: 3, Title: 'Introduction', Description: { Text: 'New topic' } });
  assert.deepEqual(taskCatalogue(projectInventory([enrollment, row], null)).slice(1).map(source => source.id), original.map(source => source.id));
});
