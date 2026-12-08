import { authenticatedFetch } from '../scripts/http-fixture.mjs';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { lock, Store } from '../src/store.mjs';
import { readInventory } from '../src/ui-data.mjs';
import { createUiServer } from '../src/ui-server.mjs';
import { weeklyBrief, weeklyMarkdown } from '../src/weekly-brief.mjs';

const run = promisify(execFile);
const cli = fileURLToPath(new URL('../bin/dd2l.mjs', import.meta.url));

test('weekly brief reports dated evidence, respects cached access and shares only planning data', async t => {
  const local = await mkdtemp(join(tmpdir(), 'dd2l-brief-'));
  const directory = join(local, 'dd2l');
  await mkdir(directory);
  const store = new Store(directory);
  const chosen = { OrgUnit: { Id: 42, Name: 'Writing' }, Access: { IsActive: true, CanAccess: true } };
  const other = { OrgUnit: { Id: 43, Name: 'Other course' }, Access: { IsActive: true, CanAccess: true } };
  const inactive = { OrgUnit: { Id: 44, Name: 'Historical course' }, Access: { IsActive: false, CanAccess: true } };
  const now = Date.now();
  const at = days => new Date(now + days * 86_400_000).toISOString();
  const row = (category, data, course = 42, key = category) => ({ course: String(course), key, category, outcome: 'available', data });
  const enrollment = courses => ({ key: 'enrollments', category: 'enrollments', outcome: 'available', complete: true, data: courses });
  const enrollments = enrollment([chosen, other, inactive]);
  const identity = { Identifier: 7 };
  const origin = 'https://example.test';
  const commit = (observations, permitted = enrollments, account = identity) => store.commit(account, origin, observations, {}, permitted);
  let client, server, release;
  t.after(async () => {
    await client?.close();
    if (server) await new Promise(resolve => server.close(resolve));
    await release?.();
    store.close();
    await rm(local, { recursive: true, force: true });
  });
  commit([
    enrollments,
    row('assignments', [
      { Id: 11, Name: 'Research report', DueDate: at(2), Instructions: { Text: 'Attach a [summary].' } },
      { Id: 12, Name: 'Closed report', DueDate: at(-1) },
      { Id: 13, Name: 'Outside this week', DueDate: at(7) },
      { Id: 14, Name: 'Ambiguous time', DueDate: at(1).slice(0, -1) },
      { Id: 15, Name: 'Future assignment', DueDate: at(3), StartDate: at(1), Instructions: { Text: 'unreleased instructions' } },
    ]),
    row('assignments', [{ Id: 21, Name: 'Other assignment', DueDate: at(4) }], 43, 'assignments-43'),
    row('assignments', [{ Id: 31, Name: 'Historical assignment', DueDate: at(4) }], 44, 'assignments-44'),
    row('quizzes', [{ QuizId: 5, Name: 'Visible quiz', DueDate: at(5) }, { QuizId: 6, Name: 'Restricted quiz', DueDate: at(1) }]),
    row('quiz_details', { Name: 'Visible quiz', DueDate: at(5) }, 42, '/quizzes/5'),
    row('quiz_details', { Name: 'Restricted quiz', IsLocked: true, DueDate: at(1) }, 42, '/quizzes/6'),
    row('calendar', [{ Title: 'Calendar deadline', StartDateTime: at(6), DueDate: at(6) },
      { Title: 'Class meeting', StartDateTime: at(6), EndDateTime: at(6.1) }]),
    row('announcements', [{ Title: 'Update', Body: { Text: 'Read the new instructions.' }, PublishedDate: at(-1) },
      { Title: 'Old news', PublishedDate: at(-8) }, { Title: 'Undated news' }]),
    row('grades', [{ Title: 'private grade', DisplayedGrade: '99%' }]),
    row('own_feedback', { Text: 'private feedback' }, 42, '/dropbox/folders/11/feedback/'),
    row('own_submissions', [{ Submissions: [{ Id: 555 }] }], 42, '/dropbox/folders/11/submissions/'),
    row('content_file', { text: 'private document content', base64: 'cHJpdmF0ZQ==' }),
  ]);
  store.db.prepare("UPDATE resources SET last_success = ?, checked_at = ?, outcome = 'partial' WHERE key = 'assignments'").run(at(-2), at(-1));
  const inventory = readInventory(store.path, 'weekly-brief', ['42']);
  const brief = weeklyBrief(inventory, ['42'], now);
  assert.equal(brief.window.end, at(7));
  assert.deepEqual(brief.deadlines.map(item => item.title), ['Research report', 'Future assignment', 'Visible quiz', 'Calendar deadline']);
  assert.deepEqual(brief.announcements.map(item => item.title), ['Update']);
  assert.equal(brief.deadlines[0].stale, true);
  assert.equal(brief.deadlines[0].checkedAt, at(-1));
  assert.equal(brief.deadlines[0].requirements.excerpt, 'Attach a [summary].');
  assert.equal(brief.deadlines[1].requirements, null);
  assert.equal(brief.deadlines[2].category, 'quiz_details');
  assert.equal(brief.courses[0].coverage[0].outcome, 'partial');
  assert.match(weeklyMarkdown(brief), /STALE/);
  assert.ok(weeklyMarkdown(brief).includes('Attach a \\[summary\\].'));
  assert.match(weeklyMarkdown(brief), /https:\/\/example\.test\/d2l\/lms\/dropbox\/user/);
  assert.doesNotMatch(JSON.stringify(brief), /private|unreleased|Other course|Historical course|submissionStatus|resourceKey/);
  const all = weeklyBrief(readInventory(store.path, 'weekly-brief'), [], now);
  assert.deepEqual(all.courses.map(course => course.id), ['42', '43']);
  assert.equal(all.courses[1].coverage.find(item => item.category === 'announcements').outcome, 'missing');

  server = createUiServer({ inventoryPath: store.path });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const fetch = authenticatedFetch(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  const { scope } = await (await fetch(`${base}/api/courses`)).json();
  const preview = await fetch(`${base}/api/weekly-brief?course=42&scope=${scope}`);
  assert.equal(preview.status, 200);
  assert.equal(preview.headers.get('cache-control'), 'no-store');
  assert.match((await preview.json()).markdown, /Research report/);
  assert.equal((await fetch(`${base}/api/weekly-brief?course=bad`)).status, 400);
  assert.equal((await fetch(`${base}/api/weekly-brief?course=42&scope=changed`)).status, 409);
  assert.equal((await fetch(`${base}/api/weekly-brief`, { headers: { Origin: 'https://foreign.example' } })).status, 403);

  if (process.platform === 'win32') {
    const env = { ...process.env, LOCALAPPDATA: local };
    release = await lock(directory);
    const { stdout } = await run(process.execPath, [cli, 'brief', '--course', '42', '--course', '44', '--json'], { env });
    assert.deepEqual(JSON.parse(stdout).courses.map(course => course.id), ['42', '44']);
    await assert.rejects(run(process.execPath, [cli, 'mcp'], { env }), /mcp --course/);
    client = new Client({ name: 'dd2l-test', version: '1' });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp', '--course', '42'], env, stderr: 'ignore' }));
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map(tool => [tool.name, tool.annotations.readOnlyHint]), [['weekly_brief', true]]);
    const result = await client.callTool({ name: 'weekly_brief' });
    assert.deepEqual(result.structuredContent.courses.map(course => course.id), ['42']);
    assert.match(result.content[0].text, /Research report/);
    assert.equal((await client.callTool({ name: 'weekly_brief', arguments: { course: '43' } })).isError, true);
  }
  const revoked = enrollment([other, inactive]);
  commit([revoked], revoked);
  assert.equal((await fetch(`${base}/api/weekly-brief?course=42`)).status, 400);
  assert.throws(() => weeklyBrief(readInventory(store.path, 'weekly-brief', ['42']), ['42']), /no longer available/);
  if (client) {
    assert.equal((await client.callTool({ name: 'weekly_brief' })).isError, true);
    store.clear();
    commit([enrollments], enrollments, { Identifier: 8 });
    assert.match((await client.callTool({ name: 'weekly_brief' })).content[0].text, /account changed/);
  }
});
