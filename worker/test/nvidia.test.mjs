import test from 'node:test';
import assert from 'node:assert/strict';
import { database, environment, identity, request, app } from './helpers.mjs';
import { DEFAULT_NVIDIA_MODEL, NVIDIA_CHAT_URL, NVIDIA_MODELS_URL, nvidiaModel } from '../src/nvidia_api.js';

const PATH = '/api/ai/nvidia/chat';
const body = (extra = {}) => ({ messages: [{ role: 'user', content: 'Hello' }], stream: false, ...extra });

test('NVIDIA model is configurable server-side and validates values', () => {
  assert.equal(DEFAULT_NVIDIA_MODEL, 'nvidia/nemotron-3-ultra-550b-a55b');
  assert.equal(nvidiaModel({}), DEFAULT_NVIDIA_MODEL);
  assert.equal(nvidiaModel({ NVIDIA_MODEL: 'meta/llama-3.3-70b-instruct' }), 'meta/llama-3.3-70b-instruct');
  assert.equal(nvidiaModel({ NVIDIA_MODEL: 'evil://model' }), DEFAULT_NVIDIA_MODEL);
});

test('NVIDIA requires a verified session and a configured key', async (t) => {
  const DB = database(); t.after(() => DB.sqlite.close()); const env = environment(DB);
  assert.equal((await request(env, PATH, { method: 'POST', body: body() })).response.status, 401);
  const auth = await identity(env);
  assert.equal((await request(env, PATH, { auth, method: 'POST', body: body() })).data.code, 'provider_not_configured');
});

test('NVIDIA origin is validated and conversations are validated', async (t) => {
  const DB = database(); t.after(() => DB.sqlite.close());
  const env = { ...environment(DB), NVIDIA_API_KEY: 'nvapi_fixture' }; const auth = await identity(env);
  const badOrigin = await app.fetch(new Request(`https://api.example${PATH}`, { method: 'POST', headers: { Authorization: `Bearer ${auth.accessToken}`, 'Content-Type': 'application/json', Origin: 'https://evil.example' }, body: JSON.stringify(body()) }), env);
  assert.equal(badOrigin.status, 403);
  const invalid = [body({ messages: [] }), body({ stream: true }), body({ model: 'other' }), body({ messages: [{ role: 'system', content: 'only system' }] })];
  for (const payload of invalid) assert.equal((await request(env, PATH, { auth, method: 'POST', body: payload })).response.status, 400);
});

test('NVIDIA uses the server key and model, forwards history, and never exposes the key', async (t) => {
  const DB = database(); t.after(() => DB.sqlite.close());
  let received;
  const env = { ...environment(DB), NVIDIA_API_KEY: 'nvapi_fixture' }; const auth = await identity(env);
  t.mock.method(globalThis, 'fetch', async (url, init) => { received = { url, init, body: JSON.parse(init.body) }; return Response.json({ choices: [{ message: { content: 'Hello from NIM' } }] }); });
  const messages = [{ role: 'system', content: 'SYS' }, { role: 'user', content: 'hi' }, { role: 'assistant', content: 'hello' }, { role: 'user', content: 'again' }];
  const res = await request(env, PATH, { auth, method: 'POST', body: body({ messages }) });
  assert.equal(res.data.outputText, 'Hello from NIM');
  assert.equal(res.data.model, DEFAULT_NVIDIA_MODEL);
  assert.equal(received.url, NVIDIA_CHAT_URL);
  assert.equal(received.init.headers.Authorization, 'Bearer nvapi_fixture');
  assert.equal(received.body.model, DEFAULT_NVIDIA_MODEL);
  assert.deepEqual(received.body.messages, messages);
  assert.ok(!JSON.stringify(res.data).includes('nvapi_fixture'));
});

test('NVIDIA errors are mapped without switching models or leaking diagnostics', async (t) => {
  const cases = [[429, 'nvidia_rate_limited'], [404, 'nvidia_model_unavailable'], [401, 'nvidia_auth_failed'], [500, 'nvidia_request_failed']];
  for (const [status, code] of cases) {
    const DBi = database(); t.after(() => DBi.sqlite.close());
    const env = { ...environment(DBi), NVIDIA_API_KEY: 'nvapi_fixture' }; const auth = await identity(env);
    let calls = 0;
    t.mock.method(globalThis, 'fetch', async () => { calls++; return Response.json({ error: 'secret diagnostic' }, { status }); });
    const res = await request(env, PATH, { auth, method: 'POST', body: body() });
    assert.equal(res.data.code, code);
    assert.equal(calls, 1);
    assert.ok(!JSON.stringify(res.data).includes('secret'));
    t.mock.restoreAll();
  }
});

test('NVIDIA models route reports key availability without the key', async (t) => {
  const DB = database(); t.after(() => DB.sqlite.close());
  const env = { ...environment(DB), NVIDIA_API_KEY: 'nvapi_fixture' }; const auth = await identity(env);
  t.mock.method(globalThis, 'fetch', async (url, init) => { assert.equal(url, NVIDIA_MODELS_URL); assert.equal(init.headers.Authorization, 'Bearer nvapi_fixture'); return Response.json({ data: [{ id: DEFAULT_NVIDIA_MODEL }] }); });
  const res = await request(env, '/api/ai/nvidia/models', { auth });
  assert.equal(res.data.configured, true);
  assert.deepEqual(res.data.available, [DEFAULT_NVIDIA_MODEL]);
  assert.ok(!JSON.stringify(res.data).includes('nvapi_fixture'));
  t.mock.restoreAll();
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('down'); });
  const failed = await request(env, '/api/ai/nvidia/models', { auth });
  assert.equal(failed.data.available, null);
  assert.equal(failed.data.code, 'nvidia_models_unavailable');
});

test('NVIDIA enforces per-user rate limits', async (t) => {
  const DB = database(); t.after(() => DB.sqlite.close());
  const env = { ...environment(DB), NVIDIA_API_KEY: 'nvapi_fixture' }; const auth = await identity(env);
  t.mock.method(globalThis, 'fetch', async () => Response.json({ choices: [{ message: { content: 'ok' } }] }));
  for (let i = 0; i < 6; i++) assert.equal((await request(env, PATH, { auth, method: 'POST', body: body() })).response.status, 200);
  const limited = await request(env, PATH, { auth, method: 'POST', body: body() });
  assert.equal(limited.response.status, 429);
});
