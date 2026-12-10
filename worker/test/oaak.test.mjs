import test from 'node:test';
import assert from 'node:assert/strict';
import { database, environment, identity, request, app } from './helpers.mjs';
import { consumeResponsesStream } from '../../src/responses-stream.js';
import { OAAK_MODELS, OAAK_MODEL_IDS, OAAK_CHAT_COMPLETIONS_URL, OAAK_MODELS_URL } from '../../src/oaak-models.js';

const body = (extra = {}) => ({ model: 'gpt-6-luna:free', messages: [{ role: 'user', content: 'Hello' }], stream: false, ...extra });

function streamOf(chunks, size = 1) {
  const bytes = new TextEncoder().encode(chunks);
  return new ReadableStream({
    start(controller) { for (let i = 0; i < bytes.length; i += size) controller.enqueue(bytes.slice(i, i + size)); controller.close(); },
  });
}

const chatStream = [
  'data: {"choices":[{"delta":{"content":"Hello, "}}]}\n\n',
  'data: {"choices":[{"delta":{"content":"Leafy"}}]}\n\n',
  'data: [DONE]\n\n',
].join('');

test('OAAK requires a verified session and a Worker-side key', async (t) => {
  const DB = database(); t.after(() => DB.sqlite.close()); const env = environment(DB);
  assert.equal((await request(env, '/api/ai/oaak/chat', { method: 'POST', body: body() })).response.status, 401);
  const auth = await identity(env);
  const unconfigured = await request(env, '/api/ai/oaak/chat', { auth, method: 'POST', body: body() });
  assert.equal(unconfigured.response.status, 503);
  assert.equal(unconfigured.data.code, 'provider_not_configured');
});

test('OAAK catalogue is shared, grouped and configurable without provider rewrites', () => {
  assert.equal(OAAK_MODELS.length, 12);
  assert.equal(OAAK_MODEL_IDS.length, 12);
  assert.equal(new Set(OAAK_MODEL_IDS).size, 12);
  for (const model of OAAK_MODELS) {
    assert.ok(model.name && model.provider && model.use && model.description);
    assert.equal(typeof model.catalogueVerified, 'boolean');
  }
  assert.equal(OAAK_MODELS.find((m) => m.id === 'gpt-6-luna:free').use, 'Balanced');
  assert.equal(OAAK_MODELS.find((m) => m.id === 'gemini-4-neon:free').catalogueVerified, false);
});

test('OAAK uses the server key, forwards history, and never exposes the key', async (t) => {
  const DB = database(); t.after(() => DB.sqlite.close());
  const env = { ...environment(DB), OAAK_API_KEY: 'oaak_test_fixture' }; const auth = await identity(env);
  let received;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    received = { url, init, payload: JSON.parse(init.body) };
    return Response.json({ choices: [{ message: { content: 'x = -29/8' } }] });
  });
  const messages = [
    { role: 'system', content: 'You are an Objectflix assistant.' },
    { role: 'user', content: 'solve 8x + 31 = 2' },
    { role: 'assistant', content: 'Set up the equation.' },
    { role: 'user', content: 'and then?' },
  ];
  const response = await request(env, '/api/ai/oaak/chat', { auth, method: 'POST', body: body({ messages }) });
  assert.equal(response.data.outputText, 'x = -29/8');
  assert.equal(response.data.model, 'gpt-6-luna:free');
  assert.equal(received.url, OAAK_CHAT_COMPLETIONS_URL);
  assert.equal(received.init.headers.Authorization, 'Bearer oaak_test_fixture');
  assert.equal(received.payload.model, 'gpt-6-luna:free');
  assert.deepEqual(received.payload.messages, messages);
  assert.equal(received.payload.max_tokens, 4096);
  assert.ok(!JSON.stringify(response.data).includes('oaak_test_fixture'));
});

test('OAAK rejects unknown models and malformed conversations before any upstream call', async (t) => {
  const DB = database(); t.after(() => DB.sqlite.close());
  const env = { ...environment(DB), OAAK_API_KEY: 'oaak_test_fixture' }; const auth = await identity(env);
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => { calls++; return Response.json({ choices: [{ message: { content: 'ok' } }] }); });
  const invalid = [
    body({ model: 'not-a-real-model' }),
    body({ messages: [{ role: 'user', content: 'Hi' }], endpoint: 'https://evil.example' }),
    body({ messages: [{ role: 'system', content: 'Only a system turn' }] }),
    body({ messages: [{ role: 'user', content: '' }] }),
    body({ apiKey: 'browser-supplied-key' }),
  ];
  for (const payload of invalid) {
    const response = await request(env, '/api/ai/oaak/chat', { auth, method: 'POST', body: payload });
    assert.equal(response.response.status, 400, JSON.stringify(response.data));
  }
  assert.equal(calls, 0);
});

test('OAAK maps provider errors without switching models or leaking diagnostics', async (t) => {
  const cases = [
    [{ status: 404, body: { error: { code: 'model_not_found', message: 'secret model detail' } } }, 404, 'oaak_model_not_found'],
    [{ status: 503, body: { error: { code: 'model_not_found', message: 'secret account detail' } } }, 503, 'oaak_model_not_available'],
    [{ status: 403, body: { error: { message: 'secret token detail' } } }, 403, 'oaak_model_forbidden'],
    [{ status: 400, body: { error: { code: 'model_price_error', message: 'secret price detail' } } }, 400, 'oaak_model_not_ready'],
    [{ status: 429, body: { error: { code: 'daily_limit_free', message: 'secret quota detail' } } }, 429, 'oaak_free_quota_exhausted'],
    [{ status: 429, body: { error: { code: 'rate_limit', message: 'secret rate detail' } } }, 429, 'oaak_rate_limited'],
    [{ status: 401, body: { error: { message: 'secret key detail' } } }, 502, 'oaak_auth_failed'],
    [{ status: 500, body: { error: { message: 'secret server detail' } } }, 502, 'oaak_request_failed'],
  ];
  for (const [upstream, status, code] of cases) {
    // A fresh database keeps each case below the per-user rate limit.
    const DB = database(); t.after(() => DB.sqlite.close());
    const env = { ...environment(DB), OAAK_API_KEY: 'oaak_test_fixture' }; const auth = await identity(env);
    let calls = 0;
    t.mock.method(globalThis, 'fetch', async () => { calls++; return Response.json(upstream.body, { status: upstream.status }); });
    const response = await request(env, '/api/ai/oaak/chat', { auth, method: 'POST', body: body() });
    assert.equal(response.response.status, status, code);
    assert.equal(response.data.code, code);
    assert.equal(calls, 1, 'must not retry with a different model');
    const text = JSON.stringify(response.data);
    assert.ok(!text.includes('secret'), text);
    assert.ok(!text.includes('oaak_test_fixture'), text);
    t.mock.restoreAll();
  }
});

test('OAAK streaming is translated into the existing Responses SSE format', async (t) => {
  const DB = database(); t.after(() => DB.sqlite.close());
  const env = { ...environment(DB), OAAK_API_KEY: 'oaak_test_fixture' }; const auth = await identity(env);
  t.mock.method(globalThis, 'fetch', async () => new Response(streamOf(chatStream), { headers: { 'Content-Type': 'text/event-stream' } }));
  const response = await app.fetch(new Request('https://api.example/api/ai/oaak/chat', {
    method: 'POST',
    headers: { Authorization: `Bearer ${auth.accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body({ stream: true })),
  }), env);
  assert.ok(response.headers.get('Content-Type').includes('text/event-stream'));
  const updates = [];
  assert.equal(await consumeResponsesStream(response.body, (partial) => updates.push(partial)), 'Hello, Leafy');
  assert.deepEqual(updates, ['Hello, ', 'Hello, Leafy']);
});

test('OAAK rejects a truncated stream instead of returning partial text', async (t) => {
  const DB = database(); t.after(() => DB.sqlite.close());
  const env = { ...environment(DB), OAAK_API_KEY: 'oaak_test_fixture' }; const auth = await identity(env);
  const truncated = 'data: {"choices":[{"delta":{"content":"partial reply"}}]}\n\n';
  t.mock.method(globalThis, 'fetch', async () => new Response(streamOf(truncated), { headers: { 'Content-Type': 'text/event-stream' } }));
  const response = await app.fetch(new Request('https://api.example/api/ai/oaak/chat', {
    method: 'POST',
    headers: { Authorization: `Bearer ${auth.accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body({ stream: true })),
  }), env);
  await assert.rejects(consumeResponsesStream(response.body), /did not complete|before completion/);
});

test('OAAK models route reports key availability without returning the key', async (t) => {
  const DB = database(); t.after(() => DB.sqlite.close());
  const env = { ...environment(DB), OAAK_API_KEY: 'oaak_test_fixture' }; const auth = await identity(env);
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, OAAK_MODELS_URL);
    assert.equal(init.headers.Authorization, 'Bearer oaak_test_fixture');
    return Response.json({ data: [{ id: 'gpt-6-luna:free' }, { id: 'step-5:free' }] });
  });
  const result = await request(env, '/api/ai/oaak/models', { auth });
  assert.equal(result.data.configured, true);
  assert.deepEqual(result.data.available, ['gpt-6-luna:free', 'step-5:free']);
  assert.equal(result.data.catalogue.length, 12);
  assert.ok(!JSON.stringify(result.data).includes('oaak_test_fixture'));

  t.mock.method(globalThis, 'fetch', async () => { throw new Error('network down'); });
  const failed = await request(env, '/api/ai/oaak/models', { auth });
  assert.equal(failed.data.available, null);
  assert.equal(failed.data.code, 'oaak_models_unavailable');
});

test('OAAK enforces per-user rate limits', async (t) => {
  const DB = database(); t.after(() => DB.sqlite.close());
  const env = { ...environment(DB), OAAK_API_KEY: 'oaak_test_fixture' }; const auth = await identity(env);
  t.mock.method(globalThis, 'fetch', async () => Response.json({ choices: [{ message: { content: 'ok' } }] }));
  for (let i = 0; i < 6; i++) assert.equal((await request(env, '/api/ai/oaak/chat', { auth, method: 'POST', body: body() })).response.status, 200);
  const limited = await request(env, '/api/ai/oaak/chat', { auth, method: 'POST', body: body() });
  assert.equal(limited.response.status, 429);
  assert.equal(limited.data.code, 'rate_limited');
});
