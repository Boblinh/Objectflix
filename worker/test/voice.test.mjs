import test from 'node:test';
import assert from 'node:assert/strict';
import { database, environment, identity, request, app } from './helpers.mjs';
import { createSubmissionGuard } from '../../src/voice-mode.js';
import { OAAK_CHAT_COMPLETIONS_URL } from '../../src/oaak-models.js';

const TRANSCRIBE = '/api/ai/voice/transcribe';
const SPEAK = '/api/ai/voice/speak';

function audioFile(contents = 'RIFF....WAVEfmt ', type = 'audio/webm', name = 'rec.webm') {
  return new File([new TextEncoder().encode(contents)], name, { type });
}
function form(fields = {}) { const fd = new FormData(); for (const [k, v] of Object.entries(fields)) fd.set(k, v); return fd; }
async function rawRequest(env, path, { auth, formData, headers = {}, method = 'POST' } = {}) {
  const h = new Headers(headers); if (auth) h.set('Authorization', `Bearer ${auth.accessToken}`);
  const res = await app.fetch(new Request(`https://api.example${path}`, { method, headers: h, body: formData }), env);
  let data; try { data = await res.json(); } catch { data = null; }
  return { response: res, data };
}

// ---- pure guard (no DOM)
test('submission guard blocks duplicates and supports interruption', () => {
  const g = createSubmissionGuard();
  const a = g.begin(); assert.ok(a); assert.equal(g.begin(), null, 'second begin blocked while busy');
  assert.equal(g.markPushed(), true); assert.equal(g.markPushed(), false, 'no duplicate message');
  g.end(); assert.equal(g.isBusy(), false);
  g.resetTurn(); assert.equal(g.markPushed(), true);
  const token = g.begin(); g.invalidate(); assert.equal(g.isCurrent(token), false, 'invalidated on interruption');
});

// ---- auth + origin
test('voice endpoints require a verified session and valid origin', async (t) => {
  const DB = database(); t.after(() => DB.sqlite.close());
  const env = { ...environment(DB), FISH_API_KEY: 'fish_fixture', FISH_VOICE_ID_LEAFY: 'leafy_voice' };
  const fd = form({ file: audioFile() });
  assert.equal((await rawRequest(env, TRANSCRIBE, { formData: fd })).response.status, 401); // no auth
  const auth = await identity(env);
  // authenticated but invalid JSON body -> 400
  const res = await app.fetch(new Request(`https://api.example${SPEAK}`, { method: 'POST', headers: { Authorization: `Bearer ${auth.accessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({}) }), env);
  assert.equal(res.status, 400);
});

test('voice origin is validated', async (t) => {
  const DB = database(); t.after(() => DB.sqlite.close());
  const env = { ...environment(DB), GROQ_API_KEY: 'groq_fixture', FISH_API_KEY: 'fish_fixture', FISH_VOICE_ID_LEAFY: 'leafy_voice' }; const auth = await identity(env);
  t.mock.method(globalThis, 'fetch', async () => new Response(new Uint8Array([1, 2, 3]), { headers: { 'Content-Type': 'audio/mpeg' } }));
  const bad = await app.fetch(new Request(`https://api.example${SPEAK}`, { method: 'POST', headers: { Authorization: `Bearer ${auth.accessToken}`, 'Content-Type': 'application/json', Origin: 'https://evil.example' }, body: JSON.stringify({ text: 'hi', assistant: 'leafy' }) }), env);
  assert.equal(bad.status, 403);
});

// ---- transcription
test('Groq Whisper Large v3 transcription success; key stays server-side', async (t) => {
  const DB = database(); t.after(() => DB.sqlite.close());
  const env = { ...environment(DB), GROQ_API_KEY: 'groq_fixture' }; const auth = await identity(env);
  let received;
  t.mock.method(globalThis, 'fetch', async (url, init) => { received = { url, init }; return Response.json({ text: '  hello there  ' }); });
  const res = await rawRequest(env, TRANSCRIBE, { auth, formData: form({ file: audioFile(), durationMs: '1500' }) });
  assert.equal(res.data.text, 'hello there');
  assert.equal(res.data.model, 'whisper-large-v3');
  assert.equal(received.url, 'https://api.groq.com/openai/v1/audio/transcriptions');
  assert.equal(received.init.headers.Authorization, 'Bearer groq_fixture');
  const sent = received.init.body; assert.ok(sent instanceof FormData); assert.equal(sent.get('model'), 'whisper-large-v3');
  assert.ok(!JSON.stringify(res.data).includes('groq_fixture'));
});

test('transcription is not configured without GROQ_API_KEY', async (t) => {
  const DB = database(); t.after(() => DB.sqlite.close()); const env = environment(DB); const auth = await identity(env);
  assert.equal((await rawRequest(env, TRANSCRIBE, { auth, formData: form({ file: audioFile() }) })).data.code, 'provider_not_configured');
});

test('transcription validation rejects missing/empty/oversize/type/long audio before calling Groq', async (t) => {
  const DB = database(); t.after(() => DB.sqlite.close()); const env = { ...environment(DB), GROQ_API_KEY: 'groq_fixture' }; const auth = await identity(env);
  let calls = 0; t.mock.method(globalThis, 'fetch', async () => { calls++; return Response.json({ text: 'x' }); });
  const big = new File([new Uint8Array(16 * 1024 * 1024)], 'big.webm', { type: 'audio/webm' });
  const cases = [
    [form(), 400], // no file
    [form({ file: new File([], 'empty.webm', { type: 'audio/webm' }) }), 400], // empty
    [form({ file: big }), 413], // too large
    [form({ file: new File([new TextEncoder().encode('x')], 'x.txt', { type: 'text/plain' }) }), 415], // bad type
    [form({ file: audioFile(), durationMs: String(121_000) }), 413], // too long
  ];
  for (const [fd, status] of cases) assert.equal((await rawRequest(env, TRANSCRIBE, { auth, formData: fd })).response.status, status);
  assert.equal(calls, 0);
});

test('transcription failure is not passed downstream as an empty message', async (t) => {
  const DB = database(); t.after(() => DB.sqlite.close()); const env = { ...environment(DB), GROQ_API_KEY: 'groq_fixture' }; const auth = await identity(env);
  t.mock.method(globalThis, 'fetch', async () => Response.json({ error: 'secret provider diagnostic' }, { status: 500 }));
  const failed = await rawRequest(env, TRANSCRIBE, { auth, formData: form({ file: audioFile() }) });
  assert.equal(failed.response.status, 502); assert.equal(failed.data.code, 'transcription_failed'); assert.ok(!JSON.stringify(failed.data).includes('secret'));
  t.mock.restoreAll();
  t.mock.method(globalThis, 'fetch', async () => Response.json({ text: '   ' }));
  const empty = await rawRequest(env, TRANSCRIBE, { auth, formData: form({ file: audioFile() }) });
  assert.equal(empty.response.status, 422); assert.equal(empty.data.code, 'transcription_empty');
});

// ---- TTS
test('Fish Audio S3 Pro speech; per-assistant voice id from secrets; key not exposed', async (t) => {
  const DB = database(); t.after(() => DB.sqlite.close());
  const env = { ...environment(DB), FISH_API_KEY: 'fish_fixture', FISH_VOICE_ID_FIREY: 'firey_voice', FISH_VOICE_ID_LEAFY: 'leafy_voice' }; const auth = await identity(env);
  let received;
  t.mock.method(globalThis, 'fetch', async (url, init) => { received = { url, init, body: JSON.parse(init.body) }; return new Response(new Uint8Array([9, 9]), { headers: { 'Content-Type': 'audio/mpeg' } }); });
  const res = await app.fetch(new Request(`https://api.example${SPEAK}`, { method: 'POST', headers: { Authorization: `Bearer ${auth.accessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'hi', assistant: 'firey' }) }), env);
  assert.equal(res.headers.get('Content-Type'), 'audio/mpeg');
  assert.equal(received.url, 'https://api.fish.audio/v1/tts');
  assert.equal(received.init.headers.Authorization, 'Bearer fish_fixture');
  assert.equal(received.body.model, 's3-pro');
  assert.equal(received.body.reference_id, 'firey_voice'); // server-side, not returned
  assert.ok(!received.body.text.includes('fish_fixture'));
});

test('speak uses Leafy voice id and rejects unknown fields / missing config', async (t) => {
  const DB = database(); t.after(() => DB.sqlite.close());
  const env = { ...environment(DB), FISH_API_KEY: 'fish_fixture', FISH_VOICE_ID_LEAFY: 'leafy_voice', FISH_VOICE_ID_FIREY: 'firey_voice' }; const auth = await identity(env);
  let ref;
  t.mock.method(globalThis, 'fetch', async (u, init) => { ref = JSON.parse(init.body).reference_id; return new Response(new Uint8Array([1]), { headers: { 'Content-Type': 'audio/mpeg' } }); });
  const leafy = await app.fetch(new Request(`https://api.example${SPEAK}`, { method: 'POST', headers: { Authorization: `Bearer ${auth.accessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'hi', assistant: 'leafy' }) }), env);
  assert.equal(leafy.status, 200); assert.equal(ref, 'leafy_voice');
  // reject client-supplied raw voice id
  const injected = await app.fetch(new Request(`https://api.example${SPEAK}`, { method: 'POST', headers: { Authorization: `Bearer ${auth.accessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'hi', assistant: 'leafy', reference_id: 'evil' }) }), env);
  assert.equal(injected.status, 400);
  // no key
  const noKey = await app.fetch(new Request(`https://api.example${SPEAK}`, { method: 'POST', headers: { Authorization: `Bearer ${auth.accessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'hi' }) }), { ...environment(DB), FISH_VOICE_ID_LEAFY: 'x' });
  assert.equal(noKey.status, 503);
});

test('TTS failure does not erase the assistant text path; no silent provider switch', async (t) => {
  const DB = database(); t.after(() => DB.sqlite.close());
  const env = { ...environment(DB), FISH_API_KEY: 'fish_fixture', FISH_VOICE_ID_LEAFY: 'leafy_voice' }; const auth = await identity(env);
  let calls = 0; t.mock.method(globalThis, 'fetch', async () => { calls++; return Response.json({ error: 'secret' }, { status: 500 }); });
  const res = await app.fetch(new Request(`https://api.example${SPEAK}`, { method: 'POST', headers: { Authorization: `Bearer ${auth.accessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'hi', assistant: 'leafy' }) }), env);
  assert.equal(res.status, 502); assert.equal(calls, 1); const data = await res.json(); assert.ok(!JSON.stringify(data).includes('secret'));
});

// ---- OAAK in the voice flow uses existing provider + history, no silent model switch
test('voice turn reuses OAAK provider with preserved history and selected model', async (t) => {
  const DB = database(); t.after(() => DB.sqlite.close());
  const env = { ...environment(DB), OAAK_API_KEY: 'oaak_fixture' }; const auth = await identity(env);
  let received;
  t.mock.method(globalThis, 'fetch', async (url, init) => { received = { url, init, body: JSON.parse(init.body) }; return Response.json({ choices: [{ message: { content: 'ok' } }] }); });
  const messages = [{ role: 'system', content: 'SYS' }, { role: 'user', content: 'hi' }, { role: 'assistant', content: 'hello' }, { role: 'user', content: 'voice turn' }];
  const res = await app.fetch(new Request('https://api.example/api/ai/oaak/chat', { method: 'POST', headers: { Authorization: `Bearer ${auth.accessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'gpt-6-luna:free', messages, stream: false }) }), env);
  assert.equal(res.status, 200);
  assert.equal(received.url, OAAK_CHAT_COMPLETIONS_URL);
  assert.equal(received.body.model, 'gpt-6-luna:free');
  assert.deepEqual(received.body.messages, messages);
  assert.ok(!JSON.stringify(await res.json()).includes('oaak_fixture'));
});
