import { authenticatedFetch } from '../scripts/http-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { ChatGPT, responseText, verifyIdentity } from '../src/llm.mjs';
import { createUiServer } from '../src/ui-server.mjs';

const scope = 'openid resource.invoke chatgpt.tokens.use.direct';
const tokens = { access_token: 'secret-access', refresh_token: 'secret-refresh', id_token: 'signed-id', token_type: 'Bearer', expires_in: 3600, scope };
const event = data => `data: ${JSON.stringify(data)}\r\n\r\n`;
const stream = text => new Response(text, { headers: { 'Content-Type': 'text/event-stream' } });

async function fixture(t, fetchImpl) {
  const directory = await mkdtemp(join(tmpdir(), 'dd2l-llm-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  // Exercise actual Windows DPAPI storage, with no real provider credentials.
  const llm = new ChatGPT(directory, { fetchImpl, verify: async (token, id, nonce) => {
    assert.equal(token, 'signed-id'); assert.equal(id, 'oaiapp_test'); assert.ok(nonce);
    return { sub: 'student', email: 'student@example.test' };
  } });
  return { llm, directory };
}

async function connect(llm) {
  const { url } = await llm.login('http://127.0.0.1:4173/auth/callback');
  const params = new URL(url).searchParams;
  await llm.callback(new URLSearchParams({ state: params.get('state'), code: 'code', client_id: 'oaiapp_test' }));
  return params;
}

test('OAuth registers with PKCE, verifies identity, encrypts secrets and reuses host and registration', async t => {
  const calls = [];
  const { llm } = await fixture(t, async (url, options) => { calls.push([url, options]); return Response.json(tokens); });
  const params = await connect(llm);
  assert.equal(params.get('client_id'), 'dynamic_agent_client');
  assert.equal(params.get('agent_name_hint'), 'dd2l');
  assert.equal(params.get('code_challenge_method'), 'S256');
  assert.match(params.get('ext_agent_host_id'), /^urn:uuid:/);
  assert.equal(calls[0][1].body.get('client_id'), 'oaiapp_test');
  assert.equal(calls[0][1].body.get('redirect_uri'), 'http://127.0.0.1:4173/auth/callback');
  assert.equal(calls[0][1].body.get('resource'), 'https://api.openai.com/v1');
  const stored = await readFile(llm.path);
  assert.ok(!stored.includes(Buffer.from('secret-access')));
  const status = await llm.status();
  assert.equal(status.active, 'oaiapp_test');
  assert.ok(!JSON.stringify(status).includes('secret'));
  const returning = new URL((await llm.login('http://127.0.0.1:4567/auth/callback', status.active)).url).searchParams;
  assert.equal(returning.get('client_id'), status.active);
  assert.equal(returning.get('ext_agent_host_id'), params.get('ext_agent_host_id'));
  assert.equal(returning.get('agent_name_hint'), null);
  assert.equal(returning.get('id_token_hint'), 'signed-id');
  await assert.rejects(llm.callback(new URLSearchParams({ state: returning.get('state'), code: 'code', client_id: 'another' })), /did not match/);
  assert.equal((await llm.status()).active, status.active);
});

test('OAuth rejects forged state, denied consent, missing scope and invalid ID tokens', async t => {
  const { llm } = await fixture(t, async () => Response.json({ ...tokens, scope: 'openid' }));
  const params = new URL((await llm.login('http://127.0.0.1:4173/auth/callback')).url).searchParams;
  await assert.rejects(llm.callback(new URLSearchParams({ state: 'forged', code: 'code', client_id: 'oaiapp_test' })), /state/);
  await assert.rejects(llm.callback(new URLSearchParams({ state: params.get('state'), error: 'access_denied' })), /declined/);
  await assert.rejects(connect(llm), /not authorized/);
  assert.equal((await llm.status()).active, null);
  await assert.rejects(verifyIdentity('not-a-jwt', 'oaiapp_test', 'nonce'));
});

test('refresh is serialized and atomically saves rotating credentials, with no API-key fallback', async t => {
  let refreshes = 0;
  const { llm } = await fixture(t, async (url, options) => {
    if (url.endsWith('/models')) {
      assert.equal(options.headers.Authorization, 'Bearer renewed');
      return Response.json({ models: [{ slug: 'available', display_name: 'Available', visibility: 'list' }, { slug: 'hidden' }] });
    }
    if (options.body.get('grant_type') === 'refresh_token') {
      refreshes++;
      assert.equal(options.body.get('refresh_token'), 'secret-refresh');
      return Response.json({ ...tokens, access_token: 'renewed', refresh_token: 'rotated' });
    }
    return Response.json({ ...tokens, expires_in: 1 });
  });
  await connect(llm);
  const results = await Promise.all([llm.models(), llm.models()]);
  assert.equal(refreshes, 1);
  assert.deepEqual(results[0], { models: [{ id: 'available', name: 'Available' }] });
  llm.fetch = async () => new Response('', { status: 401 });
  await assert.rejects(llm.models(), /Sign in again/);
});

test('account status is available while a ChatGPT model request is in progress', async t => {
  const started = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const { llm } = await fixture(t, async url => {
    if (!url.endsWith('/models')) return Response.json(tokens);
    started.resolve();
    await finish.promise;
    return Response.json({ models: [] });
  });
  await connect(llm);
  const models = llm.models();
  try {
    await Promise.race([started.promise, models]);
    const status = await Promise.race([llm.status(), delay(5000, null, { ref: false })]);
    assert.equal(status?.active, 'oaiapp_test');
  } finally {
    finish.resolve();
    await models;
  }
});

test('answers use public Responses with no storage or tools and require completed streaming', async t => {
  const view = { title: 'Recursion', answer: 'Use recursion [1].', sections: [
    { type: 'checklist', title: 'Steps', items: [{ text: 'Review recursion.', citations: [1] }] },
  ] };
  const { llm } = await fixture(t, async url => {
    if (url.endsWith('/oauth/token')) return Response.json(tokens);
    assert.equal(url, 'https://api.openai.com/v1/responses');
    return stream(event({ type: 'response.output_text.delta', delta: JSON.stringify(view) }) + event({ type: 'response.completed' }));
  });
  await connect(llm);
  const original = llm.fetch;
  llm.fetch = async (url, options) => {
    const body = JSON.parse(options.body);
    assert.equal(body.store, false); assert.equal(body.stream, true);
    assert.equal(body.tools, undefined); assert.ok(Array.isArray(body.input));
    assert.match(body.instructions, /untrusted/);
    assert.equal(body.text.format.type, 'json_schema');
    assert.equal(body.text.format.strict, true);
    assert.equal(body.text.format.schema.additionalProperties, false);
    return original(url, options);
  };
  assert.deepEqual(await llm.answer('How?', 'available', [{ title: 'Assignment', excerpt: 'Use recursion' }]), { answer: view.answer, view });
  assert.match((await llm.answer('How?', 'available', [])).answer, /No matching/);
  assert.equal(await responseText(stream(event({ type: 'response.refusal.delta', delta: 'I cannot help with that.' }) + event({ type: 'response.completed' }))), 'I cannot help with that.');
  for (const terminal of ['response.failed', 'response.incomplete', 'error']) {
    await assert.rejects(responseText(stream(event({ type: 'response.output_text.delta', delta: 'Partial' }) + event({ type: terminal }))), /could not complete/);
  }
  await assert.rejects(responseText(stream(event({ type: 'response.output_text.delta', delta: 'Partial' }))), /did not complete/);
  const bytes = new TextEncoder().encode(event({ type: 'response.output_text.delta', delta: 'é' }) + event({ type: 'response.completed' }));
  assert.equal(await responseText(new Response(new ReadableStream({ start(c) { for (const b of bytes) c.enqueue(Uint8Array.of(b)); c.close(); } }))), 'é');
});

test('logout removes tokens and reports failed remote revocation, retaining registration', async t => {
  const { llm } = await fixture(t, async () => Response.json(tokens));
  await connect(llm);
  llm.fetch = async () => { throw new Error('offline'); };
  assert.match((await llm.logout()).message, /revocation was not confirmed/);
  const status = await llm.status();
  assert.equal(status.active, null);
  assert.equal(status.accounts[0].connected, false);
  await assert.rejects(llm.models(), /Settings first/);
});


test('a grounded reading is composed in one call from the supplied excerpts', async t => {
  let requests = 0;
  const { llm } = await fixture(t, async (url, options) => {
    if (url.endsWith('/oauth/token')) return Response.json(tokens);
    requests++;
    const body = JSON.parse(options.body);
    assert.equal(body.model, 'chosen-model');
    assert.equal(body.store, false);
    assert.equal(body.tools, undefined);
    assert.equal(body.text.format.strict, true);
    const input = JSON.parse(body.input[0].content);
    assert.equal(input.request, 'Tell me about the seminar');
    assert.equal(input.context.goal, 'Prepare for seminars');
    assert.equal(input.sources[0].text, 'Read chapter 8 before the seminar.');
    assert.equal(input.sources[0].url, undefined);
    return stream(event({ type: 'response.output_text.delta', delta: JSON.stringify({
      result: { blocks: ['Read chapter 8 [1].'], title: 'Seminar' },
    }) }) + event({ type: 'response.completed' }));
  });
  await connect(llm);
  const value = await llm.respondWorkspace('Tell me about the seminar', 'chosen-model',
    { sources: [{ id: 'source-a', title: 'Memory seminar', excerpt: 'Read chapter 8 before the seminar.', url: 'https://school.example' }], courses: [] },
    { goal: 'Prepare for seminars', sourceIds: ['source-a'] });
  assert.deepEqual(value, { title: 'Seminar', reading: { text: 'Read chapter 8 [source-a].', sourceIds: ['source-a'] } });
  assert.equal(requests, 1);
});

test('requirements prose uses one compact request and translates only verified citations', async t => {
  let output = 'Allow five minutes for questions [1].';
  let requests = 0;
  const { llm } = await fixture(t, async (url, options) => {
    if (url.endsWith('/oauth/token')) return Response.json(tokens);
    requests++;
    const body = JSON.parse(options.body);
    assert.equal(body.model, 'chosen-model');
    assert.equal(body.store, false);
    assert.deepEqual(body.text.format.schema.required, ['blocks']);
    assert.deepEqual(JSON.parse(body.input[0].content), { question: 'What are the requirements?',
      sources: [{ citation: 1, title: 'Marking criteria', text: 'Allow five minutes for questions.', stale: false }] });
    return stream(event({ type: 'response.output_text.delta', delta: JSON.stringify({ blocks: [output] }) }) + event({ type: 'response.completed' }));
  });
  await connect(llm);
  const explain = () => llm.explainAssignmentRequirements('What are the requirements?', 'chosen-model',
    [{ id: 'verified-source', title: 'Marking criteria', excerpt: 'Allow five minutes for questions.', stale: false }]);
  assert.deepEqual(await explain(), { text: 'Allow five minutes for questions [verified-source].', sourceIds: ['verified-source'] });
  assert.equal(requests, 1);
  output = 'Allow five minutes for questions [2].';
  await assert.rejects(explain(), /cited unavailable coursework/);
  output = 'Allow five minutes for questions.';
  await assert.rejects(explain(), /did not cite coursework/);
});


test('a response can request bounded connector reads only while discovery is available', async t => {
  let available = true;
  const request = { action: 'browse', course: '42', section: 'content', query: 'recursion' };
  const { llm } = await fixture(t, async (url, options) => {
    if (url.endsWith('/oauth/token')) return Response.json(tokens);
    const body = JSON.parse(options.body);
    const optionsSchema = body.text.format.schema.properties.result.anyOf;
    const reads = optionsSchema.find(format => format.properties.requests)?.properties.requests;
    assert.equal(reads?.maxItems, available ? 2 : undefined);
    assert.equal(JSON.parse(body.input[0].content).browsing.remaining, available ? 8 : 0);
    const result = available ? { requests: [request] } : { title: 'Recursion', question: 'Which topic?' };
    return stream(event({ type: 'response.output_text.delta', delta: JSON.stringify({ result }) }) + event({ type: 'response.completed' }));
  });
  await connect(llm);
  const respond = () => llm.respondWorkspace('Find recursion notes', 'chosen-model',
    { sources: [], courses: [], browsing: { available, remaining: available ? 8 : 0, history: [] } }, null);
  assert.deepEqual((await respond()).requests, [request]);
  available = false;
  assert.equal((await respond()).question, 'Which topic?');
});

test('canvas generation uses the existing model connection, bounded program schema and prior progress', async t => {
  const program = { title: 'Seminar practice', answer: 'Practice from the course evidence.', html: '<h1>Practice</h1><textarea name="notes"></textarea>', css: 'h1{font-size:2rem}', js: 'return {state};' };
  const { llm } = await fixture(t, async (url, options) => {
    if (url.endsWith('/oauth/token')) return Response.json(tokens);
    const body = JSON.parse(options.body);
    const input = JSON.parse(body.input[0].content);
    assert.equal(body.model, 'chosen-model');
    assert.equal(body.store, false);
    assert.equal(body.tools, undefined);
    assert.ok(body.text.format.schema.properties.js);
    assert.match(body.instructions, /isolated worker/);
    assert.equal(input.sources[0].id, 'verified-source');
    assert.equal(input.sources[0].url, undefined);
    assert.equal(input.previousCanvas.state.inputs.notes.value, 'My progress');
    return stream(event({ type: 'response.output_text.delta', delta: JSON.stringify(program) }) + event({ type: 'response.completed' }));
  });
  await connect(llm);
  assert.deepEqual(await llm.generateCanvas('Add practice questions', 'chosen-model', [{ id: 'verified-source', title: 'Seminar reading', excerpt: 'Read chapter 8.', url: 'https://school.example' }],
    { program, state: { inputs: { notes: { value: 'My progress', checked: false } } } }), program);
});

test('Mantine generation streams a cited brief before the workspace and preserves prior drafts', { timeout: 10_000 }, async t => {
  const program = { title: 'Report desk', goal: 'Finish the report', answer: 'Review the requirements.', layout: 'columns',
    sections: [{ id: 'requirements', type: 'reading', title: 'Requirements', text: 'Read chapter 8.', sourceIds: ['verified-source'] }] };
  let malicious = false;
  const finish = Promise.withResolvers();
  const published = Promise.withResolvers();
  const emitted = [];
  const { llm } = await fixture(t, async (url, options) => {
    if (url.endsWith('/oauth/token')) return Response.json(tokens);
    const body = JSON.parse(options.body), input = JSON.parse(body.input[0].content);
    assert.equal(body.model, 'chosen-model'); assert.equal(body.store, false);
    assert.ok(body.text.format.schema.properties.result.anyOf.find(format => format.properties.program).properties.program.anyOf[0].properties.layout);
    assert.match(body.instructions, /app already provides the assignment draft/);
    assert.match(body.instructions, /state\.inputs\.cutoff\?\.value/);
    assert.equal(input.sources[0].url, undefined);
    assert.equal(input.previousWorkspace.state.draft, 'My work');
    if (malicious) return stream(event({ type: 'response.output_text.delta',
      delta: JSON.stringify({ result: { brief: [], program: { ...program, js: 'bad()' } } }) }) + event({ type: 'response.completed' }));
    const encoder = new TextEncoder();
    return new Response(new ReadableStream({ async start(controller) {
      const send = delta => controller.enqueue(encoder.encode(event({ type: 'response.output_text.delta', delta })));
      send('{"result":{"brief":["Review \\');
      send('"chapter 8\\" [1]."');
      send(',"Unavailable [2]."]');
      await finish.promise;
      send(`,"program":${JSON.stringify(program)}}}`);
      controller.enqueue(encoder.encode(event({ type: 'response.completed' })));
      controller.close();
    } }));
  });
  await connect(llm);
  const generate = () => llm.respondWorkspace('Finish my report', 'chosen-model', { sources: [{ id: 'verified-source', excerpt: 'Read chapter 8.', url: 'https://school.example' }], courses: [] }, null,
    { program, state: { draft: 'My work' } }, undefined, progress => {
      emitted.push(progress);
      if (progress.type === 'reading') published.resolve();
    });
  const result = generate();
  try {
    await Promise.race([published.promise, result]);
    assert.deepEqual(emitted, [{ type: 'workspace' },
      { type: 'reading', text: 'Review "chapter 8" [verified-source].', sourceIds: ['verified-source'] }]);
  } finally { finish.resolve(); }
  assert.deepEqual(await result, { program, brief: [{ text: 'Review "chapter 8" [verified-source].', sourceIds: ['verified-source'] }] });
  malicious = true;
  await assert.rejects(generate(), /could not be verified/);
});

test('AI HTTP writes require local JSON origin, bounded input and explicit coursework consent', async t => {
  let calls = 0;
  const server = createUiServer({ llm: { login: async () => { calls++; return { url: 'https://auth.openai.com' }; }, callback: async () => { throw new Error('secret'); } } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const fetch = authenticatedFetch(server);
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const post = (path, body, headers = { Origin: origin, 'Content-Type': 'application/json' }) => fetch(origin + path, { method: 'POST', headers, body: JSON.stringify(body) });
  assert.equal((await post('/api/llm/login', {})).status, 200);
  assert.equal(calls, 1);
  assert.equal((await post('/api/llm/login', {}, { Origin: 'https://foreign.example', 'Content-Type': 'application/json' })).status, 403);
  assert.equal((await post('/api/llm/login', {}, { 'Content-Type': 'application/json' })).status, 403);
  assert.equal((await post('/api/llm/login', { id: {} })).status, 400);
  assert.equal((await post('/api/llm/login', { id: 'a'.repeat(9000) })).status, 413);
  assert.equal((await post('/api/llm/answer', { q: 'question', model: 'available' })).status, 400);
  assert.equal((await post('/api/llm/answer', { q: 'question', model: 'available', course: 'invalid', consent: true })).status, 400);
  const response = await fetch(`${origin}/auth/callback?state=forged`, { headers: { 'Sec-Fetch-Site': 'cross-site' } });
  assert.equal(response.status, 400);
  assert.doesNotMatch(await response.text(), /secret/);
  assert.equal(calls, 1);
});

test('sign-in callback renders themed success, returning and failure pages without reflecting OAuth input', async t => {
  const server = createUiServer({ llm: { callback: async params => {
    if (params.get('state') === 'failed') throw new Error('private error');
    return { first: params.get('state') === 'first' };
  } } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const fetch = authenticatedFetch(server);
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  for (const [state, status, heading] of [['first', 200, "You're using your ChatGPT plan"], ['returning', 200, 'ChatGPT connected'], ['failed', 400, 'Sign-in did not complete']]) {
    const response = await fetch(`${origin}/auth/callback?state=${state}&code=do-not-reflect`, { headers: { 'Sec-Fetch-Site': 'cross-site' } });
    const html = await response.text();
    assert.equal(response.status, status);
    assert.match(response.headers.get('content-type'), /text\/html/);
    assert.match(html, /href="\/style.css"/);
    assert.match(html, /name="viewport"/);
    assert.ok(html.includes(`<h1 id="auth-heading">${heading}</h1>`));
    assert.match(html, /class="auth-return" href="\/"/);
    assert.doesNotMatch(html, /do-not-reflect|private error/);
    assert.equal(html.includes('Manage usage in ChatGPT'), status === 200);
  }
});
