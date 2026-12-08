import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { mkdir } from 'node:fs/promises';
import { readFile } from 'node:fs/promises';
import { createUiServer } from '../src/ui-server.mjs';
import { fixtures } from './component-fixture.mjs';
import { buildTaskWorkspace, readingProgram, taskCatalogue } from '../src/task-workspace.mjs';
import { demoInventory } from '../src/ui-demo.mjs';

const server = createUiServer({ demo: true });
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
let browser, page;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 1400, height: 1000 }, reducedMotion: 'reduce', acceptDownloads: true });
  page = await context.newPage();
  const navigate = async selector => { await page.locator('#nav-toggle').click(); await page.locator(selector).click(); };
  const errors = [], external = [], requests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => { if (!request.url().startsWith(origin) && !request.url().startsWith('blob:')) external.push(request.url()); });
  await context.route('**/api/llm/status', route => route.fulfill({ json: { active: 'model', accounts: [] } }));
  await context.route('**/api/llm/models', route => route.fulfill({ json: { models: [{ id: 'model', name: 'Test model' }] } }));
  let scope = (await (await fetch(`${origin}/api/status`, { headers: { Cookie: `dd2l_session_${server.address().port}=${server.accessToken}` } })).json()).scope;
  const ids = fixtures.sources.map(source => source.id);
  const catalogue = taskCatalogue(demoInventory());
  const task = buildTaskWorkspace({ title: 'Filter design', goal: fixtures.planner.goal, question: '',
    sections: [{ title: 'Requirements and rubric', purpose: 'Finish the report', sourceIds: ids }] }, catalogue, catalogue.length, catalogue.length);
  let program = { ...structuredClone(fixtures.planner), answer: `- **Check the requirements** and begin a draft [${ids[0]}].`, layout: 'columns' };
  const reading = { text: `Include calculations and frequency response plots [${ids[0]}].`, sourceIds: [ids[0]] };
  const readingQuestion = 'What goes in the filter report?';
  const previewSources = task.sources.slice(0, 2);
  let release, started;
  await context.route('**/api/llm/answer', async route => {
    requests.push(route.request().postDataJSON());
    if (requests.length === 2) { started(); await new Promise(resolve => { release = resolve; }); }
    const readingOnly = requests.at(-1).q === readingQuestion;
    const output = readingOnly ? readingProgram('Filter report requirements', readingQuestion, reading) : program;
    const sources = readingOnly ? task.sources.filter(source => reading.sourceIds.includes(source.id)) : task.sources;
    const data = { ...task, components: output, answer: output.answer, scope, sources };
    if (requests.length === 1 || readingOnly) {
      const events = [{ type: 'sources', scope, sources: previewSources },
        readingOnly ? { type: 'reading', scope, text: reading.text, sources } : { type: 'workspace', scope },
        { type: 'result', status: 200, data: { ...data, previewSources } }];
      await route.fulfill({ contentType: 'application/x-ndjson', body: events.map(event => JSON.stringify(event) + '\n').join('') });
    } else await route.fulfill({ json: data });
  });
  await page.goto(`${origin}/#${server.accessToken}`);
  await page.locator('#model option[value="model"]').waitFor({ state: 'attached' });
  const send = async text => {
    const nextFrame = page.getByTitle(program.title, { exact: true }).and(page.locator('.generated-components[data-ready="true"]'));
    await page.locator('#prompt').fill(text);
    await page.locator('#prompt').press('Enter');
    await nextFrame.waitFor();
  };
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const watchHandoff = placeholder => page.evaluate(placeholder => {
    const handoff = window.workspaceHandoff = { transitions: [] };
    document.addEventListener('scrollend', () => {
      handoff.arrival = {
        top: document.querySelector('#canvas-workspace').getBoundingClientRect().top,
        placeholderOpacity: Number(getComputedStyle(document.getElementById(placeholder)).opacity),
      };
    }, { once: true });
    document.querySelector('#workspace-stage').addEventListener('transitionrun', event => {
      if (event.propertyName === 'opacity') handoff.transitions.push(event.target.id);
    }, { signal: (window.handoffObserver = new AbortController()).signal });
  }, placeholder);
  const checkHandoff = async placeholder => {
    await page.waitForFunction(() => window.workspaceHandoff.arrival && window.workspaceHandoff.transitions.length >= 2, undefined, { timeout: 5_000 });
    const { arrival, transitions } = await page.evaluate(() => window.workspaceHandoff);
    assert.ok(arrival.top >= 0 && arrival.top <= 25, JSON.stringify(arrival));
    assert.equal(arrival.placeholderOpacity, 1, 'The glass tile should still be visible when the scroll arrives.');
    assert.deepEqual(new Set(transitions), new Set([placeholder, 'canvas-workspace']));
    await page.locator(`#${placeholder}`).waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#source-preview').isVisible(), true);
    assert.ok(await page.locator('#source-preview').evaluate(section => section.getBoundingClientRect().bottom <= 0));
    await page.evaluate(() => window.handoffObserver.abort());
  };
  await watchHandoff('workspace-placeholder');
  await send('Help me finish the filter report');
  await checkHandoff('workspace-placeholder');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const frame = () => page.frameLocator('.generated-components');
  await frame().locator('li strong').getByText('Check the requirements', { exact: true }).waitFor();
  assert.match(await frame().getByRole('heading', { name: 'Requirements', exact: true }).evaluate(element => getComputedStyle(element).fontFamily), /^"?Manrope\b/);
  const draftFont = await frame().getByRole('textbox', { name: 'Assignment draft' }).evaluate(element => getComputedStyle(element).font);
  assert.match(draftFont, /^600 .*Manrope\b/);
  await frame().locator('html').evaluate(async () => {
    const fonts = await Promise.all(['600 16px Manrope', '700 16px Manrope']
      .map(font => document.fonts.load(font)));
    if (fonts.some(([font]) => font?.status !== 'loaded')) throw new Error('Bundled workspace fonts did not load');
  });
  assert.doesNotMatch(await frame().locator('.workspace-prose').first().textContent(), /\*\*|\[[\w-]{24}\]/);
  assert.equal(await frame().getByRole('heading', { name: program.title, exact: true }).count(), 0);
  await frame().getByRole('textbox', { name: 'Assignment draft' }).fill('My report outline: introduce the design and explain the calculations.');
  await frame().getByRole('textbox', { name: 'Draft notes' }).fill('Check phase plot labels.');
  await frame().getByRole('checkbox').first().check();
  await frame().getByRole('status').filter({ hasText: 'Saved in this browser' }).waitFor();
  const draftBox = await frame().getByRole('textbox', { name: 'Assignment draft' }).boundingBox();
  const requirementsBox = await frame().getByRole('heading', { name: 'Requirements', exact: true }).boundingBox();
  assert.ok(draftBox.x > requirementsBox.x + 100);
  const dimensions = await frame().locator('#root').evaluate(root => ({ width: root.getBoundingClientRect().width,
    draft: root.querySelector('.draft-editor').getBoundingClientRect().width }));
  assert.ok(dimensions.width > 700 && dimensions.draft > 350, JSON.stringify(dimensions));
  await page.setViewportSize({ width: 1400, height: 1700 });
  await page.evaluate(() => scrollTo(0, 0));
  await frame().locator('html').evaluate(() => scrollTo(0, 0));
  await mkdir('.dd2l', { recursive: true });
  await page.screenshot({ path: '.dd2l/ui-components-columns.png', fullPage: true });
  await page.setViewportSize({ width: 1400, height: 1000 });
  await frame().getByRole('button', { name: /Read source:/ }).first().click();
  await page.locator('#canvas-source').waitFor();
  assert.match(await page.locator('#canvas-source a').getAttribute('href'), /dropbox/);
  const began = new Promise(resolve => { started = resolve; });
  program = { ...program, title: 'Report workspace with tabs', layout: 'tabs', sections: program.sections.filter(section => section.type !== 'notes') };
  const followup = send('Use tabs and keep my draft and notes');
  await began;
  await frame().getByRole('textbox', { name: 'Assignment draft' }).pressSequentially(' Updated while generating.');
  release(); await followup;
  await page.locator('#canvas-title').getByText('Report workspace with tabs', { exact: true }).waitFor();
  await frame().getByRole('tab', { name: 'Requirements' }).waitFor();
  assert.match(await frame().getByRole('textbox', { name: 'Assignment draft' }).inputValue(), /Updated while generating/);
  await frame().getByRole('button', { name: 'Notes from earlier layouts' }).click();
  await frame().getByText('Check phase plot labels.', { exact: true }).waitFor();
  assert.match(requests[1].components.state.draft, /My report outline/);
  assert.equal(requests[1].canvas, null);
  await frame().getByRole('status').filter({ hasText: 'Saved in this browser' }).waitFor();
  const record = await page.evaluate(async scope => {
    const { createWorkspaceStore } = await import('/workspace-storage.js');
    return (await createWorkspaceStore(scope).list())[0];
  }, scope);
  assert.match(record.state.draft, /Updated while generating/);
  await page.reload();
  await page.locator('#saved-work').waitFor();
  await page.locator('#saved-work-list').getByRole('button', { name: program.title, exact: true }).click();
  await page.locator('.generated-components[data-ready="true"]').waitFor();
  assert.equal(await frame().getByRole('textbox', { name: 'Assignment draft' }).inputValue(), record.state.draft);
  assert.equal(await frame().getByRole('checkbox').first().isChecked(), true);
  const editor = frame().getByRole('textbox', { name: 'Assignment draft' });
  for (const [start, length, button] of [[0, 2, 'Bold'], [7, 6, 'Underline'], [17, 7, 'Highlight']]) {
    await editor.evaluate((field, [start, length]) => { field.focus(); field.setSelectionRange(start, start + length); }, [start, length]);
    await frame().getByRole('button', { name: `${button} selection` }).click();
  }
  await frame().getByRole('button', { name: 'Preview' }).click();
  for (const markup of ['strong', 'u', 'mark']) assert.equal(await frame().locator(`.draft-preview ${markup}`).count(), 1);
  assert.match(await frame().locator('.draft-editor').textContent(), /\d+ words · \d+ characters/);
  await frame().getByRole('button', { name: 'Edit', exact: true }).click();
  await editor.fill(record.state.draft);
  await page.getByRole('button', { name: 'Restart progress' }).click();
  await frame().locator('input[name="calculations"]:not(:checked)').waitFor({ state: 'attached' });
  await page.locator('.generated-components[data-ready="true"]').waitFor();
  assert.equal(await frame().getByRole('checkbox').first().isChecked(), false);
  assert.equal(await frame().getByRole('textbox', { name: 'Assignment draft' }).inputValue(), record.state.draft);
  await frame().getByRole('status').filter({ hasText: 'Saved in this browser' }).waitFor();
  // A stale writer cannot replace work from another tab or storage transaction.
  const conflict = await page.evaluate(async record => {
    const { createWorkspaceStore } = await import('/workspace-storage.js');
    try { await createWorkspaceStore(record.scope).save(record, 0); return false; } catch { return true; }
  }, record);
  assert.equal(conflict, true);
  const otherScope = await page.evaluate(async () => {
    const { createWorkspaceStore } = await import('/workspace-storage.js');
    return createWorkspaceStore('b'.repeat(64)).list();
  });
  assert.deepEqual(otherScope, []);
  const concurrent = await page.evaluate(async record => {
    const { createWorkspaceStore } = await import('/workspace-storage.js');
    const scope = 'c'.repeat(64), first = createWorkspaceStore(scope), second = createWorkspaceStore(scope);
    const next = { ...record, id: crypto.randomUUID(), scope, revision: 0 };
    const results = await Promise.allSettled([first.save(next, 0), second.save(next, 0)]);
    return results.map(result => result.status).sort();
  }, record);
  assert.deepEqual(concurrent, ['fulfilled', 'rejected']);
  await page.route('**/api/workspace-sources?**', route => route.fulfill({ status: 404, json: { error: 'Access revoked. Export your draft from Saved work.' } }));
  await navigate('#new-chat');
  await page.locator('#saved-work-list').getByRole('button', { name: program.title, exact: true }).click();
  await page.getByText('Access revoked. Export your draft from Saved work.', { exact: true }).waitFor();
  assert.equal(await page.locator('.generated-components').count(), 0);
  await page.unroute('**/api/workspace-sources?**');
  await page.locator('#saved-work-list').getByRole('button', { name: program.title, exact: true }).click();
  await page.locator('.generated-components[data-ready="true"]').waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await frame().locator('html').evaluate(element => element.scrollWidth <= innerWidth));
  assert.ok(await page.locator('html').evaluate(element => element.scrollWidth <= innerWidth));
  const download = page.waitForEvent('download');
  await frame().getByRole('button', { name: 'Export draft', exact: true }).click();
  assert.equal((await download).suggestedFilename(), 'dd2l-draft.txt');
  await mkdir('.dd2l', { recursive: true });
  await page.setViewportSize({ width: 390, height: 2400 });
  await frame().locator('html').evaluate(() => scrollTo(0, 0));
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: '.dd2l/ui-components-mobile.png', fullPage: true });
  await page.setViewportSize({ width: 1400, height: 1700 });
  await frame().locator('html').evaluate(() => scrollTo(0, 0));
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: '.dd2l/ui-components-desktop.png', fullPage: true });
  await frame().getByRole('status').filter({ hasText: 'Saved in this browser' }).waitFor();
  await page.evaluate(scope => {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (record) {
      if (record.scope === scope) throw new DOMException('Storage full', 'QuotaExceededError');
      return original.call(this, record);
    };
  }, scope);
  await frame().getByRole('textbox', { name: 'Assignment draft' }).fill('Unsaved text must remain exportable after leaving the workspace.');
  await frame().getByRole('status').filter({ hasText: 'Not saved.' }).waitFor();
  await navigate('#new-chat');
  const recovery = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export unsaved draft', exact: true }).click();
  assert.match(await readFile(await (await recovery).path(), 'utf8'), /Unsaved text must remain exportable/);
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Discard unsaved copy', exact: true }).click();
  await page.setViewportSize({ width: 1400, height: 1000 });
  await page.reload();
  await page.locator('#model option[value="model"]').waitFor({ state: 'attached' });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await watchHandoff('live-answer');
  await page.locator('#prompt').fill(readingQuestion);
  await page.locator('#prompt').press('Enter');
  await frame().getByText('Include calculations and frequency response plots', { exact: false }).waitFor();
  assert.equal(await page.locator('#source-preview').isVisible(), true, 'The finished reading answer should keep the cached coursework.');
  await checkHandoff('live-answer');
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  await page.locator('#source-preview').getByText(previewSources[1].title, { exact: true }).waitFor();
  await navigate('#new-chat');
  await page.evaluate(() => {
    document.addEventListener('scroll', function cancelHandoff() {
      if (document.getElementById('workspace-stage').dataset.phase !== 'mounting') return;
      document.removeEventListener('scroll', cancelHandoff);
      document.getElementById('new-chat').click();
    });
  });
  await page.locator('#prompt').fill(readingQuestion);
  await page.locator('#prompt').press('Enter');
  await page.waitForFunction(() => !document.getElementById('prompt').value);
  assert.equal(await page.locator('#workspace-stage').getAttribute('data-phase'), null);
  assert.equal(await page.locator('#source-preview').isVisible(), false);
  assert.equal(await page.locator('.generated-components').count(), 0);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('#prompt').fill(readingQuestion);
  await page.locator('#prompt').press('Enter');
  await page.locator('#workspace-stage[data-phase="ready"]').waitFor();
  assert.equal(await page.locator('#live-answer').isVisible(), false);
  assert.ok(await page.locator('#source-preview').evaluate(section => !section.hidden && section.getBoundingClientRect().bottom <= 0));
  assert.deepEqual(errors, []); assert.deepEqual(external, []);
  console.log('Mantine workspace checks passed: reading and interactive handoffs, reduced motion, cancellation, draft autosave/reopen/export, follow-ups, notes, source access, account isolation, concurrency and mobile.');
} catch (error) {
  if (page) console.error(await page.locator('#notice').textContent().catch(() => 'Page unavailable'));
  throw error;
} finally {
  await browser?.close(); await new Promise(resolve => server.close(resolve));
}
