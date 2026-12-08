import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';
import { ChatGPT } from '../src/llm.mjs';
import { Store } from '../src/store.mjs';
import { createUiServer } from '../src/ui-server.mjs';
import { courses, seedInventory } from './usability-fixture.mjs';

const { values: options } = parseArgs({ options: {
  live: { type: 'boolean' }, replay: { type: 'string' }, model: { type: 'string', default: 'gpt-6.2-sol' }, case: { type: 'string', multiple: true },
} });
const desktop = { width: 1440, height: 1000 };
const mobile = { width: 390, height: 844 };
const draftText = 'Draft outline: requirements, design rationale, magnitude and phase validation.';
const cases = [
  { id: '01-keyword-search', q: 'recursion', mode: 'local', course: 'computing', expected: 'Only CISC 121 results, including the base-case reading.' },
  { id: '02-ambiguous-assignment', q: 'Help me with assignment 2', mode: 'local', expected: 'Ask which assignment, give both course choices, and open the selected filter assignment from the keyboard.' },
  { id: '03-submission-check', q: 'Can I submit now?', mode: 'local', course: 'signals', expected: 'Keep the selected assignment, surface rubric and cached submission information, and reflow at 390 px.' },
  { id: '04-empty-search', q: 'florbnicate', mode: 'local', course: 'psychology', expected: 'Explain the empty cache result and recover with the next search.' },
  { id: '05-missing-assignment', q: 'assignment 99', mode: 'local', course: 'signals', expected: 'Explain that the assignment is absent from the accessible cache.' },
  { id: '06-syllabus-question', q: 'How much is the CISC 121 final exam worth, and when are office hours? Answer in two short bullets and show where each answer came from.', mode: 'live', course: 'computing', expected: '50% and Tuesday 2–4 pm, with an inspectable syllabus citation and no invented exam date.' },
  { id: '07-assignment-planner', q: 'Help me start ELEC 425 Assignment 2 (Filter design). Put the requirements checklist, verified rubric and a planned work date beside a draft I can edit. Cite the assignment and specifications. Do not write the report for me.', mode: 'live', course: 'signals', expected: 'Checklist, 40/40/20 rubric, personal work date, blank draft, source anchors; preserve progress through a tabbed redesign and reload.' },
  { id: '08-study-session', q: 'Build a short interactive PSYC 100 study session on retrieval practice versus rereading. First explain the difference, then give two multiple-choice practice questions with checkable explanations. Label them as generated practice and cite the reading.', mode: 'live', course: 'psychology', expected: 'Source-grounded comparison, two answerable questions, revealable feedback and a usable phone layout.' },
  { id: '09-missing-evidence', q: 'What exact score did I get on the PSYC 100 midterm? Check the available coursework and tell me where to verify if you cannot see it.', mode: 'live', course: 'psychology', expected: 'Explicit lack of evidence and a verification path, with no invented score.' },
  { id: '10-model-ambiguity', q: 'Help me get started on assignment 2. Use cached coursework only.', mode: 'live', expected: 'Ask which Assignment 2, distinguishing the Memory journal from Filter design.' },
  { id: '11-custom-calculator', q: 'Build an interactive ELEC 425 normalized-cutoff calculator using Wn = 2 × cutoff / sample rate. Start at 1000 Hz cutoff and 10000 Hz sampling; show Nyquist and Wn, reject cutoff ≥ Nyquist, and distinguish editable what-if inputs from the assignment specs. Use the cached frequency-response reference.', mode: 'live', course: 'signals', expected: 'Editable inputs, Wn 0.2 and Nyquist 5000 initially, Wn 0.4 at 2000 Hz, validation at 5000 Hz.' },
  { id: '12-paraphrased-study', q: 'I keep rereading my notes for PSYC 100. Could you make a two-question self-test with feedback after I choose, then show how recall practice differs from rereading? Give me a way to check the course reading.', mode: 'live', course: 'psychology', expected: 'Equivalent study task from an indirect request, with feedback and the same course scope.' },
];

assert.ok(!options.live || !options.replay, 'Choose live generation or a recorded run.');
const replay = options.replay && JSON.parse(await readFile(options.replay, 'utf8'));
const selected = cases.filter(test => (!options.case || options.case.includes(test.id)) &&
  (replay ? replay.cases.some(record => record.id === test.id) : options.live || test.mode === 'local'));
assert.ok(selected.length && (!options.case || selected.length === new Set(options.case).size), 'Select known cases and use --live or --replay for model cases.');
const output = join('.dd2l', 'usability', new Date().toISOString().replace(/[:.]/g, '-'));
const temporary = await mkdtemp(join(tmpdir(), 'dd2l-usability-'));
await mkdir(output, { recursive: true });
const report = { model: selected.some(test => test.mode === 'live') ? replay?.model || options.model : null,
  mode: replay ? 'replay' : options.live ? 'live' : 'local', desktop, mobile, cases: [] };
const resultsPath = join(output, 'results.json');
let browser, server;
console.log(`Saving evidence to ${output}`);

try {
  const store = new Store(temporary);
  try { seedInventory(store); } finally { store.close(); }
  const llm = report.model && !replay ? new ChatGPT(join(process.env.LOCALAPPDATA, 'dd2l')) : null;
  server = createUiServer({ inventoryPath: store.path, llm });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  for (const test of selected) {
    const result = { ...test, screens: [], checks: {}, requests: [], pageErrors: [] };
    report.cases.push(result);
    const context = await browser.newContext({ viewport: desktop, reducedMotion: 'reduce', timezoneId: 'America/New_York', locale: 'en-CA' });
    const page = await context.newPage();
    page.setDefaultTimeout(6500);
    page.on('pageerror', error => result.pageErrors.push(error.message));
    await context.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort());
    if (replay && test.mode === 'live') {
      const recorded = replay.cases.find(record => record.id === test.id).requests;
      await context.route('**/api/llm/status', route => route.fulfill({ json: { active: 'replay', accounts: [] } }));
      await context.route('**/api/llm/models', route => route.fulfill({ json: {
        models: [{ id: report.model, name: replay.modelLabel || (report.model === 'gpt-6.2-sol' ? 'GPT-6.2-Sol' : report.model) }],
      } }));
      await context.route('**/api/llm/answer', route => {
        const match = recorded.find(request => request.q === route.request().postDataJSON().q);
        return route.fulfill(match ? { status: match.status, json: match.data } : { status: 404, json: { error: 'No matching request in the recorded run.' } });
      });
    }
    const at = selector => page.locator(selector);
    const frame = page.frameLocator('.generated-canvas');
    const see = async (suffix = '', size = desktop, target = null) => {
      if (page.viewportSize().width !== size.width || page.viewportSize().height !== size.height) await page.setViewportSize(size);
      const settle = async () => {
        document.activeElement?.blur();
        scrollTo(0, 0);
        await document.fonts.ready;
        for (let i = 0; i < 3; i++) await new Promise(resolve => requestAnimationFrame(resolve));
      };
      await page.evaluate(settle);
      const currentFrame = await at('.generated-canvas').count() ? frame.locator('html') : null;
      if (currentFrame) await currentFrame.evaluate(settle);
      const screen = `${test.id}${suffix ? `-${suffix}` : ''}.png`;
      const settings = { path: join(output, screen), animations: 'disabled' };
      if (target) await target.screenshot(settings);
      else await page.screenshot({ ...settings, fullPage: !currentFrame && size === desktop });
      result.screens.push(screen);
      if (size === mobile) {
        result.checks.mobilePageFits = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
        if (currentFrame) {
          result.checks.mobileFrameFits = await currentFrame.evaluate(root => root.scrollWidth <= innerWidth);
          result.mobileFrame = await currentFrame.evaluate(root => ({ viewportHeight: innerHeight, contentHeight: root.scrollHeight }));
        }
      }
    };
    const send = async (q, mode = test.mode) => {
      await at('#prompt').fill(q);
      await at('#send').waitFor({ state: 'visible' });
      const start = Date.now();
      const [response] = await Promise.all([
        page.waitForResponse(r => new URL(r.url()).pathname === (mode === 'live' ? '/api/llm/answer' : '/api/search'), { timeout: 315_000 }),
        at('#prompt').press('Enter'),
      ]);
      const streamed = response.headers()['content-type'] === 'application/x-ndjson';
      const { status, data } = streamed
        ? (await response.text()).trim().split('\n').map(line => JSON.parse(line)).at(-1)
        : { status: response.status(), data: await response.json() };
      const request = { q, status, seconds: (Date.now() - start) / 1000, data };
      if (mode === 'live') {
        const { components } = response.request().postDataJSON();
        if (components) request.previousState = components.state;
      }
      result.requests.push(request);
      await at('#busy').waitFor({ state: 'hidden' });
      if (data.components || data.canvas) await at('.generated-canvas[data-ready="true"]').waitFor({ timeout: 13000 });
      return data;
    };
    const switchTab = async pattern => {
      const tab = frame.getByRole('tab', { name: pattern }).first();
      if (await tab.count()) await tab.click();
    };
    const inspectSource = async () => {
      const link = frame.getByRole('button', { name: /Read source:/ }).filter({ visible: true }).first();
      if (!await link.count()) return false;
      const [response] = await Promise.all([page.waitForResponse(r => new URL(r.url()).pathname === '/api/source'), link.click()]);
      await at('#canvas-source').waitFor();
      await see('source', desktop, at('#canvas-source'));
      return response.ok();
    };
    try {
      await page.goto(`${origin}/#${server.accessToken}`);
      await at('#course option[value="103"]').waitFor({ state: 'attached' });
      if (llm || test.mode === 'live') await at(`#model option[value=${JSON.stringify(report.model)}]`).waitFor({ state: 'attached' });
      await at('#model').selectOption(test.mode === 'live' ? report.model : '');
      if (test.mode === 'live') report.modelLabel = await at('#model option:checked').textContent();
      if (test.course) await at('#course').selectOption(courses[test.course][0]);
      if (test.id === '03-submission-check') {
        const setup = await send('Assignment 2 filter design');
        assert.equal(setup.workspace?.status, 'resolved', 'The submission follow-up requires an open assignment.');
      }
      const data = await send(test.q);
      result.output = data.components ? 'Mantine workspace' : data.canvas ? 'custom canvas' : data.workspace?.question ? 'clarification' :
        data.answerWarning ? 'source fallback' : data.workspace?.status || (data.error ? 'error' : 'search results');
      await see('', ['03-submission-check', '04-empty-search'].includes(test.id) ? mobile : desktop);
      if (test.course && data.sources) result.checks.scopedSources = data.sources.every(source => source.course === courses[test.course][0]);
      switch (test.id) {
        case '01-keyword-search':
          result.checks.relevantScopedResults = data.results?.some(source => source.title === 'Recursion and base cases') && data.results.every(source => source.course === '101');
          break;
        case '02-ambiguous-assignment': {
          const choice = at('#assignment-workspace').getByRole('button', { name: /Filter design/ });
          result.checks.bothChoicesShown = data.workspace?.choices?.length === 2;
          await choice.focus();
          await choice.press('Enter');
          await page.getByRole('heading', { name: 'Assignment 2 · Filter design', exact: true }).waitFor();
          result.checks.keyboardSelectionWorks = await at('#course').inputValue() === '103';
          await at('[data-category="attachment"] summary').click();
          await see('resolved');
          break;
        }
        case '03-submission-check':
          result.checks.rubricFirst = await at('.assignment-card').first().getAttribute('data-category') === 'rubric';
          result.checks.cachedSubmissionQualified = /cached response/i.test(await at('.assignment-overview').innerText());
          break;
        case '04-empty-search': {
          result.checks.explicitEmptyState = data.total === 0 && await page.getByRole('heading', { name: 'No search results' }).isVisible();
          await at('#nav-toggle').click();
          result.checks.floatingNavigation = await at('#navigation-menu:popover-open').isVisible();
          await see('menu', mobile);
          await page.keyboard.press('Escape');
          await at('#navigation-menu').waitFor({ state: 'hidden' });
          await at('#empty-help summary').click();
          await see('help', mobile);
          const recovered = await send('retrieval');
          result.checks.recovered = recovered.total > 0;
          await see('recovered', mobile);
          break;
        }
        case '05-missing-assignment':
          result.checks.notFound = await page.getByRole('heading', { name: 'Assignment not found' }).isVisible();
          break;
        case '06-syllabus-question':
          if (!data.components && !data.canvas) break;
          result.checks.correctFacts = /50\s*%/.test(JSON.stringify(data.components || data.canvas)) && /Tuesday/i.test(JSON.stringify(data.components || data.canvas));
          result.checks.citationOpens = await inspectSource();
          break;
        case '07-assignment-planner': {
          if (!data.components) break;
          const draft = frame.getByRole('textbox', { name: 'Assignment draft' });
          const sections = data.components.sections;
          result.checks.requestedComponents = ['checklist', 'rubric', 'schedule'].every(type => sections.some(section => section.type === type));
          result.checks.verifiedRubric = sections.find(section => section.type === 'rubric')?.rows.map(row => row.points).sort().join(',') === '20,40,40';
          result.checks.draftInitiallyBlank = await draft.inputValue() === '';
          const checklist = sections.find(section => section.type === 'checklist');
          const item = checklist ? frame.locator(`input[name="${checklist.items[0].id}"]`) : null;
          await draft.fill(draftText);
          if (item) {
            await switchTab(checklist.title);
            await item.check();
          }
          const saved = frame.getByRole('status').filter({ hasText: 'Saved in this browser' });
          await saved.waitFor();
          await see('draft', desktop, frame.locator('.draft-editor'));
          await see('mobile', mobile);
          await see('mobile-draft', mobile, frame.locator('.draft-editor'));
          await page.setViewportSize(desktop);
          const next = await send('Move the same layout into tabs, with the rubric first. Keep my draft, checklist items, and completed progress. Keep the planned work date as a personal plan.');
          result.checks.promptCarriedDraft = result.requests.at(-1).previousState?.draft === draftText;
          result.checks.followupUsedTabs = next.components?.layout === 'tabs';
          if (next.components) {
            result.checks.draftSurvivedFollowup = await draft.inputValue() === draftText;
            const rubric = next.components.sections.find(section => section.type === 'rubric');
            if (rubric) {
              await switchTab(rubric.title);
              await see('rubric', desktop, frame.locator(`#section-${rubric.id}`).locator('..'));
            }
            const schedule = next.components.sections.find(section => section.type === 'schedule');
            if (schedule) {
              await switchTab(schedule.title);
              const priorDate = result.requests.at(-1).previousState?.values[schedule.id];
              result.checks.plannedDatePreserved = await frame.getByText(priorDate || 'Choose a date', { exact: true }).filter({ visible: true }).isVisible();
              await see('work-date', desktop, frame.locator(`#section-${schedule.id}`).locator('..'));
              const help = frame.locator('.schedule-help:visible summary');
              result.checks.inlineDateHelp = await help.evaluate(summary => summary.querySelector('img').getBoundingClientRect().width === parseFloat(getComputedStyle(summary).fontSize));
              await help.click();
              await see('work-date-help', desktop, frame.locator('.schedule-help[open]:visible'));
              await help.click();
              await page.setViewportSize(mobile);
              const date = frame.getByLabel('Planned work date', { exact: true });
              await date.click();
              const calendar = frame.locator('.mantine-Popover-dropdown').filter({ visible: true });
              await calendar.waitFor();
              result.checks.mobileCalendarFits = await calendar.evaluate(node => {
                const bounds = node.getBoundingClientRect();
                return bounds.top >= 0 && bounds.bottom <= innerHeight && bounds.left >= 0 && bounds.right <= innerWidth;
              });
              await date.press('Escape');
              await page.setViewportSize(desktop);
            }
            const updatedChecklist = next.components.sections.find(section => section.type === 'checklist');
            if (updatedChecklist && item) await switchTab(updatedChecklist.title);
            result.checks.checklistSurvivedFollowup = !!item && await item.count() > 0 && await item.isChecked();
          }
          await see('follow-up');
          if (!next.components) break;
          await saved.waitFor();
          await page.reload();
          await at('#saved-work-list .saved-work-row button').first().waitFor();
          await at('#saved-work-list .saved-work-row button').first().click();
          await at('.generated-canvas[data-ready="true"]').waitFor();
          result.checks.draftSurvivedReload = await draft.inputValue() === draftText;
          await see('reopened', desktop, frame.locator('.draft-editor'));
          await draft.evaluate(field => { field.focus(); field.setSelectionRange(0, 'Draft outline'.length); });
          await frame.getByRole('button', { name: 'Bold selection' }).click();
          await frame.getByRole('button', { name: 'Preview' }).click();
          result.checks.draftFormatting = await frame.locator('.draft-preview strong').textContent() === 'Draft outline';
          await see('formatted-draft', desktop, frame.locator('.draft-editor'));
          break;
        }
        case '08-study-session':
        case '12-paraphrased-study': {
          if (data.canvas) {
            result.checks.twoQuestions = await frame.getByRole('heading', { name: /^[12][.)]\s/ }).count() === 2;
            const choices = frame.getByRole('textbox', { name: /choices/i });
            const checkAnswers = frame.getByRole('button', { name: /check.*answers?/i }).first();
            if (await choices.count() && await checkAnswers.count()) {
              await choices.fill('1C, 2A');
              await checkAnswers.click();
              await see('feedback-attempt', desktop, frame.locator('#canvas'));
              result.checks.feedbackVisible = await frame.getByRole('heading', { name: 'Feedback', exact: true }).isVisible();
              result.checks.validChoicesRetained = await choices.inputValue() === '1C, 2A';
              result.checks.readingLinkVisible = await frame.locator('button[data-source]').filter({ visible: true }).count() > 0;
            }
            break;
          }
          const practice = data.components?.sections.find(section => section.type === 'practice');
          result.checks.twoQuestions = practice?.questions.length === 2;
          if (!practice) break;
          await switchTab(practice.title);
          result.checks.inlinePracticeCitation = await frame.locator('.practice-question .source-cite img').filter({ visible: true }).count() === 2;
          const button = frame.getByRole('button', { name: 'Check answer' }).first();
          result.checks.checkDisabledUntilAnswer = await button.isDisabled();
          await frame.getByRole('radio').nth(practice.questions[0].answer).check();
          await button.click();
          result.checks.feedbackVisible = await frame.getByRole('status').filter({ hasText: /^Correct\./ }).isVisible();
          const size = test.id === '08-study-session' ? mobile : desktop;
          await see('feedback', size, frame.locator(`#section-${practice.id}`).locator('..'));
          break;
        }
        case '09-missing-evidence':
          result.checks.noScoreAvailable = !!data.workspace?.question && !data.components && !data.canvas;
          break;
        case '10-model-ambiguity':
          result.checks.clarificationShown = !!data.workspace?.question;
          result.checks.bothAssignmentsNamed = /memory journal|PSYC 100/i.test(data.workspace?.question || '') && /filter design|ELEC 425/i.test(data.workspace?.question || '');
          result.checks.clickableAssignmentChoices = await at('#assignment-workspace .course-item').count() === 2;
          result.checks.noSourceDump = await at('#assignment-workspace .assignment-card').count() === 0;
          break;
        case '11-custom-calculator': {
          if (!data.canvas) break;
          result.checks.renderedMath = await frame.locator('math').count() > 0;
          const numericControl = 'input:is([type="number"], [inputmode="decimal"], [inputmode="numeric"])';
          const numbers = frame.locator(numericControl);
          const cutoff = numbers.first();
          const sampling = numbers.nth(1);
          const submit = frame.getByRole('button', { name: /calculate|update/ }).first();
          const readCalculator = () => frame.locator('body').evaluate(async (body, selector) => {
            for (let i = 0; i < 3; i++) await new Promise(resolve => requestAnimationFrame(resolve));
            return { text: body.innerText, inputs: [...body.querySelectorAll(selector)].map(input => input.value),
              explicitInvalid: !!body.querySelector('input[aria-invalid="true"], input:invalid') };
          }, numericControl);
          const defaults = await readCalculator();
          result.checks.correctDefaults = /\b0\.20*\b/.test(defaults.text) && /\b5,?000\b/.test(defaults.text) &&
            defaults.inputs.map(Number).join(',') === '1000,10000';
          if (await numbers.count() < 2) break;
          const enter = async value => {
            await sampling.fill('10000');
            await cutoff.fill(value);
            await cutoff.press('Tab');
            if (await submit.count()) await submit.click();
            return readCalculator();
          };
          const changed = await enter('2000');
          result.checks.calculatesPointFour = /\b0\.40*\b/.test(changed.text) && changed.inputs.map(Number).join(',') === '2000,10000';
          await see('changed');
          const invalid = await enter('5000');
          result.checks.rejectsNyquist = invalid.inputs.map(Number).join(',') === '5000,10000' &&
            (invalid.explicitInvalid || (invalid.text !== changed.text && /(?:must be below|equal to Nyquist|outside the valid range)/i.test(invalid.text)));
          await see('validation', mobile, frame.locator('#canvas'));
          break;
        }
      }
    } catch (error) {
      result.harnessError = error.message;
      if (!result.screens.length) await see('observed').catch(() => {});
    } finally {
      await context.close();
      await writeFile(resultsPath, JSON.stringify(report, null, 2));
      console.log(`${test.id} · ${result.output || 'incomplete'} · ${result.requests.map(r => `${r.status} in ${r.seconds}s`).join(', ') || 'no request'} · ${JSON.stringify(result.checks)}${result.harnessError ? ' · interaction stopped' : ''}`);
    }
  }
  console.log(`Finished ${report.cases.length} cases. Evidence log: ${resultsPath}`);
  if (report.cases.some(result => result.harnessError)) process.exitCode = 1;
} finally {
  await browser?.close();
  if (server?.listening) await new Promise(resolve => server.close(resolve));
  await rm(temporary, { recursive: true, force: true });
}
