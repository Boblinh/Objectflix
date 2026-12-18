import test from 'node:test';
import assert from 'node:assert/strict';
import { database, environment, identity, request, app } from './helpers.mjs';
import { readFileSync } from 'node:fs';
import { createSubmissionGuard, stripFishCues } from '../../src/voice-mode.js';
import { OAAK_CHAT_COMPLETIONS_URL } from '../../src/oaak-models.js';
import { FISH_ALLOWED_CUES, FISH_EMOTIONS, FISH_ASSISTANT_EMOTIONS, applyFishEmotions, stripDisallowedFishCues } from '../../src/fish-emotions.js';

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

// ---- Fish emotions (voice only)
test('supported Fish emotion catalogue is explicit for the model prompt', () => {
  for (const cue of ['happy', 'excited', 'calm', 'curious', 'empathetic', 'confident', 'surprised', 'grateful']) assert.ok(FISH_EMOTIONS.includes(cue), cue);
  assert.ok(FISH_EMOTIONS.length >= 49);
  assert.ok(FISH_ALLOWED_CUES.includes('emphasis') && FISH_ALLOWED_CUES.includes('whispering') && FISH_ALLOWED_CUES.includes('laughing'));
  // Every assistant has its own preferred palette, drawn only from supported cues.
  for (const [assistant, cues] of Object.entries(FISH_ASSISTANT_EMOTIONS)) {
    assert.ok(cues.length >= 5, assistant);
    for (const cue of cues) assert.ok(FISH_ALLOWED_CUES.includes(cue), `${assistant}:${cue}`);
  }
  assert.ok(FISH_ASSISTANT_EMOTIONS.one.includes('mysterious') && FISH_ASSISTANT_EMOTIONS.one.includes('whispering'));
  assert.ok(FISH_ASSISTANT_EMOTIONS.four.includes('shouting'));
  assert.ok(FISH_ASSISTANT_EMOTIONS.x.includes('nervous'));
});

test('applyFishEmotions fills character defaults and preserves supported cues only', () => {
  assert.match(applyFishEmotions('Hello there.', 'firey'), /^\[excited\] Hello there\./);
  assert.match(applyFishEmotions('Hello there.', 'leafy'), /^\[calm\] Hello there\./);
  assert.equal(applyFishEmotions('[happy] Great news! Would you like to watch?', 'leafy'), '[happy] Great news! [curious] Would you like to watch?');
  assert.equal(applyFishEmotions('[totally-invented] Hello.', 'leafy'), '[calm] Hello.');
  assert.equal(stripDisallowedFishCues('[made-up-cue] Hi <script>x</script>'), 'Hi x');
  assert.equal(stripDisallowedFishCues('<emphasis>really</emphasis> important'), '<emphasis>really</emphasis> important');
  assert.equal(stripFishCues('[excited] Hello <emphasis>there</emphasis>!'), 'Hello there!');
  // Markdown emphasis must be spoken as plain words, never as literal "star"
  assert.equal(applyFishEmotions('FOUR HAS ARRIVED. *Ahem.* Hello **there**.', 'four'), '[confident] FOUR HAS ARRIVED. Ahem. Hello there.');
  // Asterisk stage directions are dropped entirely, not spoken
  assert.equal(applyFishEmotions('*waves hesitantly* Are you looking for something?', 'x'), '[curious] Are you looking for something?');
});

test('voice turns instruct the model with the exact supported list; text chat does not', () => {
  const assistant = readFileSync(new URL('../../src/assistant.js', import.meta.url), 'utf8');
  const voiceMode = readFileSync(new URL('../../src/voice-mode.js', import.meta.url), 'utf8');
  assert.ok(assistant.includes("import('./fish-emotions.js')"));
  assert.ok(assistant.includes('FISH_ALLOWED_CUES.map'));
  assert.ok(assistant.includes('FISH_ASSISTANT_EMOTIONS'));
  assert.ok(voiceMode.includes('id="avmTextForm"'));
  assert.ok(voiceMode.includes('sendTypedTurn'));
  // Recovery Center + One's Deals wiring
  assert.ok(assistant.includes('parseDealOffer'));
  assert.ok(assistant.includes('data-recover-index'));
  assert.ok(assistant.includes('objectflix_one_deals'));
  assert.ok(assistant.includes('recoverable: true'));
  assert.ok(voiceMode.includes('DEAL:'));
  assert.ok(voiceMode.includes('executeVideoAction'));
  assert.ok(assistant.includes('One owes you a better pick'));
  assert.ok(assistant.includes('Number.parseInt'));
  assert.ok(assistant.includes('options.voiceEmotions'));
  assert.ok(assistant.includes('brevityInstruction'));
  assert.ok(assistant.includes('1 to 3 sentences'));
  assert.ok(assistant.includes('characterLockInstruction'));
  assert.ok(assistant.includes('NEVER use emojis'));
  assert.ok(assistant.includes('NEVER write stage directions'));
  assert.ok(!/[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/u.test(assistant.split('const SYSTEM_PROMPTS')[1]?.split('const systemPrompt')[0] || ''));
  assert.ok(voiceMode.includes('voiceEmotions: true'));
  assert.ok(voiceMode.includes("providerOverride: 'nvidia'"));
  const voiceStyles = readFileSync(new URL('../../src/voice-mode.css', import.meta.url), 'utf8');
  assert.ok(voiceStyles.includes('@keyframes avmDots'));
  assert.ok(voiceStyles.includes('--voice-dot'));
  assert.ok(voiceStyles.includes('@keyframes avmFloat'));
  assert.ok(!voiceMode.includes('VOICE_STYLES'));
});

test('speak sends supported emotions upstream and strips invented cues', async (t) => {
  const DB = database(); t.after(() => DB.sqlite.close());
  const env = { ...environment(DB), FISH_API_KEY: 'fish_fixture', FISH_VOICE_ID_LEAFY: 'leafy_voice', FISH_VOICE_ID_FIREY: 'firey_voice' }; const auth = await identity(env);
  let received;
  t.mock.method(globalThis, 'fetch', async (url, init) => { received = { url, init, body: JSON.parse(init.body) }; return new Response(new Uint8Array([1]), { headers: { 'Content-Type': 'audio/mpeg' } }); });
  const res = await app.fetch(new Request(`https://api.example${SPEAK}`, { method: 'POST', headers: { Authorization: `Bearer ${auth.accessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ text: '[happy] Great news! [totally-invented] Would you like to watch?', assistant: 'leafy' }) }), env);
  assert.equal(res.status, 200);
  assert.equal(received.init.headers.model, 's3-pro');
  assert.equal(received.body.text, '[happy] Great news! [curious] Would you like to watch?');
});

test('Book defaults to confident delivery and uses her own Fish voice id', async (t) => {
  assert.equal(applyFishEmotions('Hello there.', 'book'), '[confident] Hello there.');
  assert.equal(applyFishEmotions('Would you like to watch?', 'book'), '[curious] Would you like to watch?');
  const DB = database(); t.after(() => DB.sqlite.close());
  const env = { ...environment(DB), FISH_API_KEY: 'fish_fixture', FISH_VOICE_ID_BOOK: 'book_voice' }; const auth = await identity(env);
  let received;
  t.mock.method(globalThis, 'fetch', async (url, init) => { received = { body: JSON.parse(init.body) }; return new Response(new Uint8Array([1]), { headers: { 'Content-Type': 'audio/mpeg' } }); });
  const res = await app.fetch(new Request(`https://api.example${SPEAK}`, { method: 'POST', headers: { Authorization: `Bearer ${auth.accessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'Hello there.', assistant: 'book' }) }), env);
  assert.equal(res.status, 200);
  assert.equal(received.body.reference_id, 'book_voice');
  assert.equal(received.body.text, '[confident] Hello there.');
  // lore-accurate prompts: Firey's Dream Island loss and Book's dictionary pride are in the source prompts
  const assistant = readFileSync(new URL('../../src/assistant.js', import.meta.url), 'utf8');
  assert.ok(assistant.includes('formerly Dictionary'));
  assert.ok(assistant.includes('Leafy bought it from the Announcer'));
  assert.ok(assistant.includes("book: `You are Book"));
});

test('Algebralien batch uses separate Fish voice ids and character emotion defaults', async (t) => {
  assert.equal(applyFishEmotions('Hello there.', 'four'), '[confident] Hello there.');
  assert.equal(applyFishEmotions('Hello there.', 'x'), '[nervous] Hello there.');
  assert.equal(applyFishEmotions('Hello there.', 'two'), '[happy] Hello there.');
  assert.equal(applyFishEmotions('Hello there.', 'one'), '[calm] Hello there.');
  const DB = database(); t.after(() => DB.sqlite.close());
  const env = { ...environment(DB), FISH_API_KEY: 'fish_fixture', FISH_VOICE_ID_FOUR: 'four_voice', FISH_VOICE_ID_X: 'x_voice', FISH_VOICE_ID_TWO: 'two_voice', FISH_VOICE_ID_ONE: 'one_voice' }; const auth = await identity(env);
  const seen = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => { seen.push(JSON.parse(init.body).reference_id); return new Response(new Uint8Array([1]), { headers: { 'Content-Type': 'audio/mpeg' } }); });
  for (const assistant of ['four', 'x', 'two', 'one']) {
    const res = await app.fetch(new Request(`https://api.example${SPEAK}`, { method: 'POST', headers: { Authorization: `Bearer ${auth.accessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'Hello there.', assistant }) }), env);
    assert.equal(res.status, 200);
  }
  assert.deepEqual(seen, ['four_voice', 'x_voice', 'two_voice', 'one_voice']);
  const assistant = readFileSync(new URL('../../src/assistant.js', import.meta.url), 'utf8');
  for (const name of ['Four', 'X', 'Two', 'One']) assert.ok(assistant.includes(`You are ${name} from Battle for Dream Island`), name);
  assert.ok(assistant.includes('Algebraliens'));
});

test('speak defaults Firey to an excited delivery when the model adds no cue', async (t) => {
  const DB = database(); t.after(() => DB.sqlite.close());
  const env = { ...environment(DB), FISH_API_KEY: 'fish_fixture', FISH_VOICE_ID_FIREY: 'firey_voice' }; const auth = await identity(env);
  let received;
  t.mock.method(globalThis, 'fetch', async (url, init) => { received = { body: JSON.parse(init.body) }; return new Response(new Uint8Array([1]), { headers: { 'Content-Type': 'audio/mpeg' } }); });
  const res = await app.fetch(new Request(`https://api.example${SPEAK}`, { method: 'POST', headers: { Authorization: `Bearer ${auth.accessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'Hello there.', assistant: 'firey' }) }), env);
  assert.equal(res.status, 200);
  assert.equal(received.body.text, '[excited] Hello there.');
});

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
