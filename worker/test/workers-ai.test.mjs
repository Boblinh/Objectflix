import test from 'node:test';
import assert from 'node:assert/strict';
import { database, environment, identity, request, app } from './helpers.mjs';
import { DEFAULT_WORKERS_AI_MODEL, buildWorkersAIPrompt, workersAIModel } from '../src/workers_ai_api.js';

const PATH = '/api/ai/workers-ai/chat';
const body = (extra = {}) => ({ messages: [{ role: 'user', content: 'Hello' }], stream: false, ...extra });

test('Workers AI model is configurable server-side and validates values', () => {
  assert.match(DEFAULT_WORKERS_AI_MODEL, /^@cf\//);
  assert.equal(workersAIModel({}), DEFAULT_WORKERS_AI_MODEL);
  assert.equal(workersAIModel({ WORKERS_AI_MODEL: '@cf/meta/llama-3.1-8b-instruct-fp8-fast' }), '@cf/meta/llama-3.1-8b-instruct-fp8-fast');
  assert.equal(workersAIModel({ WORKERS_AI_MODEL: 'evil://model' }), DEFAULT_WORKERS_AI_MODEL);
  const prompt = buildWorkersAIPrompt([{ role: 'system', content: 'SYS' }, { role: 'user', content: 'Hi' }]);
  assert.ok(prompt.includes('System: SYS') && prompt.includes('User: Hi'));
});

test('Workers AI requires a verified session and a configured binding', async (t) => {
  const DB = database(); t.after(() => DB.sqlite.close()); const env = environment(DB);
  assert.equal((await request(env, PATH, { method: 'POST', body: body() })).response.status, 401);
  const auth = await identity(env);
  assert.equal((await request(env, PATH, { auth, method: 'POST', body: body() })).data.code, 'provider_not_configured');
});

test('Workers AI is origin-checked and validates conversations', async (t) => {
  const DB = database(); t.after(() => DB.sqlite.close());
  const env = { ...environment(DB), AI: { run: async () => ({ response_text: 'ok' }) } }; const auth = await identity(env);
  const badOrigin = await app.fetch(new Request(`https://api.example${PATH}`, { method: 'POST', headers: { Authorization: `Bearer ${auth.accessToken}`, 'Content-Type': 'application/json', Origin: 'https://evil.example' }, body: JSON.stringify(body()) }), env);
  assert.equal(badOrigin.status, 403);
  const invalid = [body({ messages: [{ role: 'system', content: 'only system' }] }), body({ stream: true }), body({ model: 'other-model' }), body({ messages: [] })];
  for (const payload of invalid) assert.equal((await request(env, PATH, { auth, method: 'POST', body: payload })).response.status, 400);
});

test('Workers AI uses the server-selected model and preserves system prompt and history', async (t) => {
  const DB = database(); t.after(() => DB.sqlite.close());
  let received;
  const env = { ...environment(DB), AI: { run: async (model, input) => { received = { model, input }; return { response_text: 'Hello, Leafy!' }; } } };
  const auth = await identity(env);
  const messages = [{ role: 'system', content: 'You are an Objectflix assistant.' }, { role: 'user', content: 'hi' }, { role: 'assistant', content: 'hello' }, { role: 'user', content: 'again' }];
  const res = await request(env, PATH, { auth, method: 'POST', body: body({ messages }) });
  assert.equal(res.data.outputText, 'Hello, Leafy!');
  assert.equal(res.data.model, DEFAULT_WORKERS_AI_MODEL);
  assert.equal(received.model, DEFAULT_WORKERS_AI_MODEL);
  assert.ok(received.input.prompt.includes('You are an Objectflix assistant.'));
  assert.ok(received.input.prompt.includes('again'));
  assert.ok(!JSON.stringify(res.data).includes('response_text'));
});

test('Workers AI errors do not expose provider details and never switch models', async (t) => {
  const DB = database(); t.after(() => DB.sqlite.close());
  const env = { ...environment(DB), AI: { run: async () => { throw new Error('secret upstream diagnostic'); } } }; const auth = await identity(env);
  const failed = await request(env, PATH, { auth, method: 'POST', body: body() });
  assert.equal(failed.response.status, 502); assert.equal(failed.data.code, 'workers_ai_unavailable'); assert.ok(!JSON.stringify(failed.data).includes('secret'));
  t.mock.restoreAll();
  const empty = { ...environment(DB), AI: { run: async () => ({ response_text: '   ' }) } }; const auth2 = await identity(empty);
  const incomplete = await request(empty, PATH, { auth: auth2, method: 'POST', body: body() });
  assert.equal(incomplete.data.code, 'workers_ai_incomplete_response');
});

test('Workers AI models route reports configuration without secrets', async (t) => {
  const DB = database(); t.after(() => DB.sqlite.close());
  const env = { ...environment(DB), AI: { run: async () => ({}) } }; const auth = await identity(env);
  const res = await request(env, '/api/ai/workers-ai/models', { auth });
  assert.equal(res.data.configured, true);
  assert.equal(res.data.model, DEFAULT_WORKERS_AI_MODEL);
  assert.ok(!JSON.stringify(res.data).includes('api_key'));
});

test('Workers AI enforces per-user rate limits', async (t) => {
  const DB = database(); t.after(() => DB.sqlite.close());
  const env = { ...environment(DB), AI: { run: async () => ({ response_text: 'ok' }) } }; const auth = await identity(env);
  for (let i = 0; i < 6; i++) assert.equal((await request(env, PATH, { auth, method: 'POST', body: body() })).response.status, 200);
  const limited = await request(env, PATH, { auth, method: 'POST', body: body() });
  assert.equal(limited.response.status, 429);
});
