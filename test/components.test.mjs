import { authenticatedFetch } from '../scripts/http-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixtures } from '../scripts/component-fixture.mjs';
import { validComponents, validComponentContext, componentState, componentAction, validComponentState } from '../ui/component-contract.js';
import { validSavedWorkspace } from '../ui/workspace-storage.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store.mjs';
import { createUiServer } from '../src/ui-server.mjs';

const program = () => ({ ...structuredClone(fixtures.planner), answer: 'Review the verified requirements.', layout: 'columns' });
test('component programs validate source IDs, fields, layouts and serializable bounded state', () => {
  const plan = program();
  assert.equal(validComponents(plan, fixtures.sources), true);
  assert.equal(validComponents({}), false);
  assert.equal(validComponentContext({ program: [], state: {} }), false);
  assert.equal(validComponents({ ...plan, html: '<script>bad()</script>' }), false);
  assert.equal(validComponents({ ...plan, layout: 'executable' }), false);
  plan.sections[0].items[0].sourceId = 'forged';
  assert.equal(validComponents(plan, fixtures.sources), false);
  const state = componentState(program());
  assert.equal(validComponentState(program(), state), true);
  assert.equal(validComponentState(program(), { ...state, draft: 'x'.repeat(16001) }), false);
  assert.equal(validComponentState(program(), { ...state, values: [] }), false);
});

test('drafts survive layout changes and removed notes remain available as archived text', () => {
  const plan = program();
  let state = componentState(plan);
  state = componentAction(plan, state, { type: 'draft', value: 'My assignment outline' });
  state = componentAction(plan, state, { type: 'value', id: 'notes', value: '<script>Plain text notes</script>' });
  state = componentAction(plan, state, { type: 'value', id: 'calculations', value: true });
  const next = { ...plan, layout: 'tabs', sections: plan.sections.filter(section => section.id !== 'notes') };
  const adapted = componentState(next, plan, state);
  assert.equal(adapted.draft, 'My assignment outline');
  assert.equal(adapted.values.calculations, true);
  assert.deepEqual(adapted.archivedNotes, [{ title: 'Draft notes', text: '<script>Plain text notes</script>' }]);
  assert.equal(validComponentContext({ program: next, state: adapted }), true);
  assert.equal(componentAction(plan, state, { type: 'draft', value: 'x'.repeat(16001) }), state);
  const reorderedKeys = structuredClone(plan);
  reorderedKeys.sections[0].items = reorderedKeys.sections[0].items.map(({ id, text, sourceId }) => ({ sourceId, text, id }));
  assert.equal(componentState(reorderedKeys, plan, state).values.calculations, true);
});

test('saved records bind the draft to its scope, source context and revision', () => {
  const plan = program(), scope = 'a'.repeat(64), id = '6f57927a-cbd6-44a4-a133-a9db4fc83c88';
  const record = { scope, id, key: `${scope}:${id}`, program: plan, state: componentState(plan), revision: 1,
    updated: new Date().toISOString(), course: '103', context: { goal: plan.goal, sourceIds: fixtures.sources.map(source => source.id) } };
  assert.equal(validSavedWorkspace(record), true);
  assert.equal(validSavedWorkspace({ ...record, scope: 'b'.repeat(64) }), false);
  assert.equal(validSavedWorkspace({ ...record, revision: -1 }), false);
});

test('the production API composes components, binds prior drafts to account scope and rechecks revoked sources', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'dd2l-components-'));
  const store = new Store(directory), identity = { Identifier: 4 }, origin = 'https://school.example';
  const enrollments = { key: 'enrollments', category: 'enrollments', complete: true, outcome: 'available',
    data: [{ OrgUnit: { Id: 1, Name: 'Course' }, Access: { CanAccess: true } }] };
  const reading = { key: 'reading', category: 'content_file', course: '1', outcome: 'available', data: { text: 'Verified report requirement.' } };
  const extra = { ...reading, key: 'extra', data: { text: 'Additional reference.' } };
  store.commit(identity, origin, [enrollments, reading, extra], {}, enrollments);
  let revoke = false, revokeExtra = false, responseGate;
  const server = createUiServer({ inventoryPath: store.path, llm: {
    respondWorkspace: async (q, model, { sources }, context, previous, signal, onProgress) => {
      if (previous) assert.equal(previous.state.draft, 'My outline');
      const brief = { text: `Read the report requirements [${sources[0].id}].`, sourceIds: [sources[0].id] };
      onProgress?.({ type: 'workspace' });
      onProgress?.({ type: 'reading', ...brief });
      await responseGate;
      if (revoke) store.commit(identity, origin, [{ ...reading, outcome: 'denied', data: null }], {}, enrollments);
      if (revokeExtra) store.commit(identity, origin, [{ ...extra, outcome: 'denied', data: null }], {}, enrollments);
      return { brief: [brief], program: { title: 'Report', goal: q, answer: 'Review the evidence.', layout: 'columns', sections: [
        { id: 'requirements', type: 'reading', title: 'Requirements', text: sources[0].excerpt, sourceIds: [sources[0].id] },
      ] } };
    },
  } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const fetch = authenticatedFetch(server);
  t.after(async () => { server.close(); server.closeAllConnections(); store.close(); await rm(directory, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (body, accept = 'application/json') => fetch(`${base}/api/llm/answer`, { method: 'POST',
    signal: AbortSignal.timeout(5_000), headers: { Origin: base, 'Content-Type': 'application/json', Accept: accept },
    body: JSON.stringify({ q: 'Finish the report', model: 'model', consent: true, course: '1', ...body }) });
  const first = await (await post({})).json();
  assert.equal(first.components.layout, 'columns');
  const components = { program: first.components, state: componentState(first.components) };
  components.state.draft = 'My outline';
  assert.equal((await post({ components, scope: 'wrong' })).status, 409);
  assert.equal((await post({ components, scope: first.scope })).status, 200);
  const gate = Promise.withResolvers();
  responseGate = gate.promise;
  try {
    assert.equal((await post({ consent: false }, 'application/x-ndjson')).status, 400);
    const stream = await post({}, 'application/x-ndjson');
    assert.equal(stream.headers.get('content-type'), 'application/x-ndjson');
    const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader();
    let received = '';
    while (received.split('\n').length < 4) {
      const { value, done } = await reader.read();
      assert.equal(done, false);
      received += value;
    }
    const [preview, building, reading] = received.split('\n').slice(0, 3).map(line => JSON.parse(line));
    assert.equal(preview.type, 'sources');
    assert.equal(preview.scope, first.scope);
    assert.equal(preview.sources[0].excerpt, 'Verified report requirement.');
    assert.equal(building.type, 'workspace');
    assert.equal(reading.type, 'reading');
    assert.equal(reading.text, first.brief[0].text);
    assert.equal(reading.sources[0].url, first.sources[0].url);
    gate.resolve();
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      received += value;
    }
    const final = JSON.parse(received.trim().split('\n').at(-1));
    assert.equal(final.type, 'result');
    assert.equal(final.status, 200);
    assert.deepEqual(final.data.components, first.components);
    assert.deepEqual(final.data.brief, first.brief);
    assert.equal(final.data.sources.length, 1);
    assert.equal(preview.sources.length, 2);
    assert.deepEqual(final.data.previewSources, preview.sources);
  } finally {
    gate.resolve();
    responseGate = undefined;
  }
  const ids = first.sources.map(source => source.id).join(',');
  assert.equal((await fetch(`${base}/api/workspace-sources?ids=${ids}&course=1`)).status, 200);
  revokeExtra = true;
  const updated = (await (await post({}, 'application/x-ndjson')).text()).trim().split('\n').map(line => JSON.parse(line)).at(-1);
  assert.equal(updated.status, 200);
  assert.deepEqual(updated.data.previewSources.map(source => source.excerpt), ['Verified report requirement.']);
  revoke = true;
  const revoked = await post({ components, scope: first.scope });
  assert.equal(revoked.status, 409);
  assert.doesNotMatch(await revoked.text(), /Verified report requirement/);
  assert.equal((await fetch(`${base}/api/workspace-sources?ids=${ids}&course=1`)).status, 404);
});
