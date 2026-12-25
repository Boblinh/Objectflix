// Objectflix fullscreen voice mode. User → Groq Whisper Large v3 → NVIDIA NIM → Fish Audio S3 Pro → User.
// No provider key touches the browser; only a verified session bearer is sent to Objectflix.
import { stripMarkdownForSpeech } from './fish-emotions.js';

const MAX_AUDIO_BYTES = 15 * 1024 * 1024;
const MAX_DURATION_MS = 120_000;



// Pure submission/interruption guard, tested without a DOM.
export function createSubmissionGuard() {
  let busy = false; let pushed = false; let id = 0;
  return {
    begin() { if (busy) return null; busy = true; id++; return id; },
    end() { busy = false; },
    markPushed() { if (pushed) return false; pushed = true; return true; },
    resetTurn() { pushed = false; },
    invalidate() { id++; busy = false; },
    current() { return id; },
    isBusy() { return busy; },
    isCurrent(token) { return token === id; },
  };
}

// Removes Fish Audio delivery cues for display/storage; the spoken copy keeps them.
export function stripFishCues(text) {
  return String(text || '')
    .replace(/^\s*DEAL:.*$/gm, ' ')
    .replace(/<\|[^|]*\|>/g, ' ')
    .replace(/<\/?(whisper|emphasis|soft|fast|slow|stress|forceful)>/gi, '')
    .replace(/\[[^\]\n]{1,60}\]/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ ([.!?,;])/g, '$1')
    .trim();
}

const voiceIcon = (id) => `<svg class="avm-icon" aria-hidden="true"><use href="./assets/ui/icons.svg#${id}"></use></svg>`;

// Assistant profile picture from assets/assistants/<id>.webp (decorative; the name is always adjacent).
// One's PFP frames the character small in a wide scene, so it gets a CSS zoom (see .avm-pfp--one).
const voiceAvatar = (id) => `<img class="avm-pfp${id === 'one' ? ' avm-pfp--one' : ''}" src="./assets/assistants/${id}.webp" alt="" decoding="async">`;

function injectStyles() {
  if (document.getElementById('voiceModeStyles')) return;
  const link = document.createElement('link');
  link.id = 'voiceModeStyles';
  link.rel = 'stylesheet';
  link.href = new URL('./voice-mode.css', import.meta.url).href;
  document.head.appendChild(link);
}

const STATE_LABELS = { idle: 'Idle', listening: 'Listening', thinking: 'Thinking', speaking: 'Speaking', error: 'Error' };
let openingOrClosing = false;

export function openVoiceMode(ctx) {
  injectStyles();
  if (openingOrClosing || document.querySelector('.assistant-voice-mode')) return;
  if (ctx.isGuest()) { alert('Sign in with Google or Discord to use voice mode.'); return; }

  openingOrClosing = true;
  const requestedAssistant = ctx.getCurrentAssistant();
  const assistant = ['firey', 'leafy', 'book', 'four', 'x', 'two', 'one'].includes(requestedAssistant) ? requestedAssistant : 'leafy';
  const name = { firey: 'Firey', leafy: 'Leafy', book: 'Book', four: 'Four', x: 'X', two: 'Two', one: 'One' }[assistant];
  const previousOverflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';

  const overlay = document.createElement('div');
  overlay.className = `assistant-voice-mode voice--${assistant}`;
  overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', `${name} voice mode`);
  overlay.dataset.state = 'idle'; overlay.dataset.speech = 'idle';
  overlay.innerHTML = `
    <div class="avm-topbar">
      <div class="avm-identity"><span class="avm-mark">${voiceAvatar(assistant)}</span><span class="avm-name">${name}</span></div>
      <div class="avm-state" id="avmState">Idle</div>
      <div class="avm-controls">
        <button class="avm-iconbtn" id="avmMute" type="button" aria-label="Mute microphone" aria-pressed="false">${voiceIcon('volume')}</button>
        <button class="avm-iconbtn" id="avmStop" type="button" aria-label="Interrupt assistant speech">${voiceIcon('stop')}</button>
        <button class="avm-iconbtn avm-end" id="avmEnd" type="button" aria-label="End voice session">End session</button>
      </div>
    </div>
    <div class="avm-stage">
      <div class="avm-visual"><canvas id="avmCanvas" aria-hidden="true"></canvas><div class="avm-core"></div><span class="avm-deco avm-deco--one" aria-hidden="true">${voiceIcon('sparkles')}</span><span class="avm-deco avm-deco--two" aria-hidden="true">${voiceIcon('sparkles')}</span><span class="avm-deco avm-deco--three" aria-hidden="true">${voiceAvatar(assistant)}</span></div>
      <p class="avm-caption" id="avmCaption">Tap the mic, speak, then tap again to send.</p>
      <p class="avm-error is-hidden" id="avmError" role="alert"></p>
      <audio class="avm-audio" id="avmAudio" controls preload="auto" hidden></audio>
    </div>
    <div class="avm-transcript" id="avmTranscript" aria-live="polite"></div>
    <div class="avm-actions">
      <button class="avm-ptt" id="avmPtt" type="button" aria-pressed="false" aria-label="Push to talk">${voiceIcon('mic')}</button>
      <form class="avm-textform" id="avmTextForm">
        <label class="sr-only" for="avmTextInput">Type a message instead of speaking</label>
        <input class="avm-textinput" id="avmTextInput" type="text" placeholder="Type instead of speaking…" autocomplete="off" maxlength="2000">
        <button class="avm-textsend" type="submit" aria-label="Send typed message">${voiceIcon('arrow-right')}</button>
      </form>
    </div>`;
  document.body.appendChild(overlay);

  const els = {
    state: overlay.querySelector('#avmState'), caption: overlay.querySelector('#avmCaption'),
    error: overlay.querySelector('#avmError'), transcript: overlay.querySelector('#avmTranscript'),
    audio: overlay.querySelector('#avmAudio'), ptt: overlay.querySelector('#avmPtt'),
    stop: overlay.querySelector('#avmStop'), end: overlay.querySelector('#avmEnd'),
    mute: overlay.querySelector('#avmMute'), canvas: overlay.querySelector('#avmCanvas'),
    textForm: overlay.querySelector('#avmTextForm'), textInput: overlay.querySelector('#avmTextInput'),
  };
  const guard = createSubmissionGuard();
  const voice = { state: 'idle', mediaStream: null, recorder: null, chunks: [], audioBlob: null, startedAt: 0, durationMs: 0, timer: null, lastCleanText: '', lastAudioUrl: null, recording: false, muted: false, audioCtx: null, analyser: null, source: null, raf: 0, micLevel: 0, speechToken: 0, closed: false, transitioning: true };

  const apiBaseUrl = ctx.apiBaseUrl || '';
  const session = () => ctx.session?.();
  const histories = ctx.histories;

  function setState(state) { voice.state = state; overlay.dataset.state = state; els.state.textContent = STATE_LABELS[state] || state; }
  function setSpeech(s) { overlay.dataset.speech = s; }
  function showError(message, retry) {
    guard.end(); setState('error'); setSpeech('failed');
    els.error.textContent = message || 'Something went wrong.'; els.error.classList.remove('is-hidden');
    els.caption.textContent = 'Tap the mic to try again.';
    if (retry) { const btn = document.createElement('button'); btn.className = 'avm-iconbtn avm-retry'; btn.type = 'button'; btn.textContent = 'Retry'; btn.addEventListener('click', retry); els.error.appendChild(btn); }
  }
  function clearError() { els.error.textContent = ''; els.error.classList.add('is-hidden'); }
  function addTranscriptLine(kind, text) {
    const row = document.createElement('div'); row.className = 'avm-line';
    const label = document.createElement('span'); label.className = `avm-label avm-label-${kind}`; label.textContent = kind === 'user' ? 'You' : name;
    const body = document.createElement('div'); body.className = 'avm-text'; body.textContent = text;
    row.appendChild(label); row.appendChild(body); els.transcript.appendChild(row);
    els.transcript.scrollTop = els.transcript.scrollHeight; return body;
  }

  // ---- waveform
  function ensureAudioCtx() { if (voice.audioCtx) return voice.audioCtx; const Ctx = window.AudioContext || window.webkitAudioContext; if (!Ctx) return null; voice.audioCtx = new Ctx(); return voice.audioCtx; }
  function setupMicAnalyser(stream) { const ac = ensureAudioCtx(); if (!ac) return; try { voice.source = ac.createMediaStreamSource(stream); voice.analyser = ac.createAnalyser(); voice.analyser.fftSize = 256; voice.source.connect(voice.analyser); } catch {} }
  function setupPlaybackAnalyser() { const ac = ensureAudioCtx(); if (!ac) return; try { const src = ac.createMediaElementSource(els.audio); voice.analyser = ac.createAnalyser(); voice.analyser.fftSize = 256; src.connect(voice.analyser); voice.analyser.connect(ac.destination); } catch {} }
  function startVisual() { cancelAnimationFrame(voice.raf); draw(); }
  function stopVisual() { cancelAnimationFrame(voice.raf); }
  function draw() {
    const canvas = els.canvas; if (!canvas || voice.closed) return;
    const dpr = window.devicePixelRatio || 1, rect = canvas.getBoundingClientRect();
    canvas.width = rect.width * dpr; canvas.height = rect.height * dpr;
    const c = canvas.getContext('2d'); if (!c) return;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const w = rect.width, h = rect.height, cx = w / 2, cy = h / 2;
    c.clearRect(0, 0, w, h);
    let amp = 0;
    if (voice.analyser) { const data = new Uint8Array(voice.analyser.frequencyBinCount); voice.analyser.getByteTimeDomainData(data); let sum = 0; for (let i = 0; i < data.length; i++) sum += Math.abs(data[i] - 128); amp = sum / data.length / 128; }
    voice.micLevel += (amp - voice.micLevel) * 0.2;
    const accent = getComputedStyle(overlay).getPropertyValue('--voice-accent').trim() || '#46d6b0';
    const t = performance.now() / 1000, active = voice.state === 'listening' || voice.state === 'speaking' || voice.state === 'thinking';
    const energy = active ? 1 : 0.35, speed = { firey: 6, four: 5.5, x: 5, book: 3.4, two: 3.2, one: 1.8, leafy: 2.4 }[assistant], bars = 64, radius = Math.min(w, h) * 0.30;
    c.lineWidth = 2;
    for (let i = 0; i < bars; i++) {
      const ang = (i / bars) * Math.PI * 2, wave = Math.sin(ang * 3 + t * speed) * 0.5 + 0.5;
      const lift = (wave * 10 + voice.micLevel * 26 + (active ? 4 : 0)) * energy;
      c.strokeStyle = accent; c.globalAlpha = 0.35 + wave * 0.5;
      c.beginPath(); c.moveTo(cx + Math.cos(ang) * radius, cy + Math.sin(ang) * radius); c.lineTo(cx + Math.cos(ang) * (radius + lift), cy + Math.sin(ang) * (radius + lift)); c.stroke();
    }
    c.globalAlpha = 1; voice.raf = requestAnimationFrame(draw);
  }

  // ---- recording
  async function startRecording() {
    if (guard.isBusy() || voice.transitioning || voice.closed) return;
    stopSpeaking(); clearError(); guard.resetTurn();
    if (!navigator.mediaDevices?.getUserMedia) { showError('Microphone access is not available in this browser.'); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      voice.mediaStream = stream; voice.chunks = [];
      if (!voice.muted) setupMicAnalyser(stream);
      const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'].find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
      const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      voice.recorder = recorder;
      recorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) voice.chunks.push(e.data); };
      recorder.onstop = () => { const blob = new Blob(voice.chunks, { type: recorder.mimeType || 'audio/webm' }); voice.audioBlob = blob; onRecordingStop(blob); };
      voice.startedAt = performance.now(); voice.recording = true;
      recorder.start(); setState('listening'); setSpeech('idle'); els.ptt.setAttribute('aria-pressed', 'true'); els.caption.textContent = 'Listening… tap again to send.';
      voice.timer = setInterval(() => { if (performance.now() - voice.startedAt > MAX_DURATION_MS) stopRecording(); }, 250);
    } catch (err) {
      showError(err?.name === 'NotAllowedError' || err?.name === 'SecurityError' ? 'Microphone access was denied. Enable it and try again.' : 'Microphone is unavailable. Check your device and permissions.');
    }
  }
  function stopRecording() {
    if (!voice.recording) return;
    voice.recording = false; clearInterval(voice.timer); voice.durationMs = performance.now() - voice.startedAt;
    els.ptt.setAttribute('aria-pressed', 'false');
    try { voice.recorder?.stop(); } catch {}
    voice.mediaStream?.getTracks().forEach((t) => t.stop()); voice.mediaStream = null;
    if (voice.source) { try { voice.source.disconnect(); } catch {} voice.source = null; }
  }
  function onRecordingStop(blob) {
    if (blob.size === 0) { showError('No audio was recorded.'); return; }
    if (blob.size > MAX_AUDIO_BYTES) { showError('Recording is too large.'); return; }
    sendVoiceTurn(blob, voice.durationMs);
  }

  // ---- transcribe → NVIDIA NIM → Fish (text shown immediately, speech auto-started on first audio)
  async function sendVoiceTurn(blob, durationMs) {
    if (guard.isBusy() || voice.closed) return;
    const mySession = guard.begin(); if (mySession === null) return;
    stopSpeaking(); setState('thinking'); setSpeech('idle'); els.caption.textContent = 'Transcribing…';
    const auth = session(); if (!auth?.accessToken) { showError('Sign in to use voice mode.'); return; }
    let transcription;
    try {
      const fd = new FormData(); fd.set('file', blob, 'recording.webm'); fd.set('durationMs', String(Math.round(durationMs || 0)));
      const res = await fetch(`${apiBaseUrl}/api/ai/voice/transcribe`, { method: 'POST', headers: { Authorization: `Bearer ${auth.accessToken}` }, body: fd });
      if (!guard.isCurrent(mySession)) return;
      if (!res.ok) { showError(await safeMsg(res, 'Transcription failed.'), () => sendVoiceTurn(blob, durationMs)); return; }
      transcription = ((await res.json()).text || '').trim();
    } catch { if (guard.isCurrent(mySession)) showError('Transcription failed. Try again.', () => sendVoiceTurn(blob, durationMs)); return; }
    // Never send empty speech downstream.
    if (!transcription) { if (guard.isCurrent(mySession)) showError('No speech was detected. Try again.'); return; }
    if (!guard.isCurrent(mySession)) return;

    await runAssistantTurn(transcription, mySession, () => sendVoiceTurn(blob, durationMs));
  }

  // Shared OAAK → Fish path for spoken and typed turns. `retry` re-runs without duplicating history.
  async function runAssistantTurn(transcription, mySession, retry, showUserLine = true) {
    if (showUserLine) addTranscriptLine('user', transcription);
    els.caption.textContent = 'Thinking…';
    const assistantLine = addTranscriptLine('assistant', ''); let streamed = '';
    let clean; let speechText = '';
    try {
      // Voice-only: the model may emit Fish emotion cues; display/storage use the clean copy.
      const reply = await ctx.requestAI(assistant, transcription, ctx.getAppContext(), (partial) => { streamed = partial; assistantLine.textContent = stripMarkdownForSpeech(stripFishCues(ctx.stripActionTags(partial).replace(/\[ACTION:[\s\S]*$/, ''))); }, { providerOverride: 'nvidia', voiceEmotions: true });
      if (!guard.isCurrent(mySession)) return;
      // Execute video actions (play/switch/next) — narrating an action without its tag does nothing.
      const rawReply = reply || streamed;
      const voiceActions = String(rawReply).match(/\[ACTION:[^\]]*\]/g);
      if (voiceActions) voiceActions.forEach((tag) => { try { ctx.executeVideoAction?.(tag); } catch {} });
      speechText = ctx.stripActionTags(rawReply).replace(/^\s*DEAL:.*$/gm, ' ').trim(); // cues kept for Fish Audio; stray DEAL: lines never spoken
      clean = stripFishCues(speechText); assistantLine.textContent = stripMarkdownForSpeech(clean); // text visible before TTS
    } catch (err) {
      if (guard.isCurrent(mySession)) showError(err?.userMessage || err?.message || 'The assistant could not respond.', retry);
      return;
    }
    // One user + one assistant message; no duplicate on retry/playback.
    if (!guard.isCurrent(mySession)) return;
    if (clean && guard.markPushed()) {
      histories[assistant].push({ role: 'user', content: transcription });
      histories[assistant].push({ role: 'assistant', content: clean });
      ctx.saveState(); ctx.renderMessages();
    }
    guard.end(); voice.lastCleanText = clean;
    await speak(speechText, assistant, mySession);
  }

  // Typed turn: skips Whisper entirely, reuses the same OAAK → Fish path and history.
  async function sendTypedTurn(text, showUserLine = true) {
    const cleanText = String(text || '').trim();
    if (!cleanText || guard.isBusy() || voice.closed) return;
    stopSpeaking(); clearError();
    const mySession = guard.begin(); if (mySession === null) return;
    if (!session()?.accessToken) { showError('Sign in to use voice mode.'); return; }
    setState('thinking'); setSpeech('idle');
    await runAssistantTurn(cleanText, mySession, () => sendTypedTurn(cleanText, false), showUserLine);
  }

  async function speak(text, voiceAssistant, mySession) {
    const auth = session(); if (!auth?.accessToken || !text) { setState('idle'); return; }
    const token = ++voice.speechToken; // prevents duplicate playback from repeated events
    setState('speaking'); setSpeech('idle'); els.caption.textContent = 'Speaking…';
    try {
      const res = await fetch(`${apiBaseUrl}/api/ai/voice/speak`, { method: 'POST', headers: { Authorization: `Bearer ${auth.accessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ text, assistant: voiceAssistant }) });
      if (!guard.isCurrent(mySession) || token !== voice.speechToken) return;
      if (!res.ok) { const msg = await safeMsg(res, 'Speech synthesis failed.'); els.caption.textContent = `Text is available; speech failed: ${msg}`; setSpeech('failed'); setState('error'); return; }
      await playAudioResponse(res, token, mySession);
    } catch { els.caption.textContent = 'Text is available; speech synthesis failed.'; setSpeech('failed'); setState('error'); }
  }

  // Streams Fish S3 Pro HTTP audio; playback begins on first chunk, no full-file wait.
  async function playAudioResponse(res, token, mySession) {
    const fallbackRes = res.clone ? res.clone() : res; // keep an untouched copy before streaming
    const mime = (res.headers.get('content-type') || 'audio/mpeg').split(';')[0].trim();
    revokeAudio(); setupPlaybackAnalyser();
    els.audio.onended = () => { if (token === voice.speechToken && voice.state === 'speaking') { setState('idle'); setSpeech('idle'); } };
    els.audio.onpause = () => { if (token === voice.speechToken && voice.state === 'speaking') setSpeech('paused'); };
    els.audio.onplay = () => { if (token === voice.speechToken) setSpeech('idle'); };
    const beginPlayback = async () => { if (token !== voice.speechToken || !guard.isCurrent(mySession)) return; els.audio.hidden = false; try { await els.audio.play(); } catch { els.caption.textContent = 'Press play to hear the response.'; setSpeech('paused'); } };

    if (window.MediaSource && MediaSource.isTypeSupported(mime) && res.body) {
      const ms = new MediaSource(); voice.lastAudioUrl = URL.createObjectURL(ms); els.audio.src = voice.lastAudioUrl;
      await new Promise((resolve, reject) => {
        ms.addEventListener('sourceopen', async () => {
          try {
            const sb = ms.addSourceBuffer(mime), reader = res.body.getReader(); let first = true;
            while (true) {
              const { done, value } = await reader.read();
              if (done) { if (ms.readyState === 'open') ms.endOfStream(); resolve(); return; }
              if (first) { first = false; beginPlayback(); }
              await new Promise((ok) => { sb.addEventListener('updateend', ok, { once: true }); sb.appendBuffer(value); });
            }
          } catch (e) { reject(e); }
        }, { once: true });
      }).catch(() => fallbackBlob(fallbackRes, token, mySession, beginPlayback));
      return;
    }
    await fallbackBlob(fallbackRes, token, mySession, beginPlayback);
  }
  async function fallbackBlob(res, token, mySession, beginPlayback) {
    const blob = await res.blob(); if (!guard.isCurrent(mySession) || token !== voice.speechToken) return;
    voice.lastAudioUrl = URL.createObjectURL(blob); els.audio.src = voice.lastAudioUrl; await beginPlayback();
  }

  function stopSpeaking() {
    voice.speechToken++;
    try { els.audio.pause(); } catch {}
    els.audio.removeAttribute('src'); try { els.audio.load(); } catch {} els.audio.hidden = true; revokeAudio();
    if (voice.state === 'speaking') { setState('idle'); setSpeech('interrupted'); }
  }
  function revokeAudio() { if (voice.lastAudioUrl) { URL.revokeObjectURL(voice.lastAudioUrl); voice.lastAudioUrl = null; } }
  async function safeMsg(res, fallback) { try { return (await res.json())?.error || fallback; } catch { return fallback; } }
  function retrySpeak() { if (voice.lastCleanText) speak(voice.lastCleanText, assistant, guard.current()); }

  function close() {
    if (voice.closed || voice.transitioning) return;
    voice.transitioning = true; guard.invalidate(); stopSpeaking();
    clearInterval(voice.timer); clearInterval(voice.captionTimer);
    if (voice.recorder && voice.recording) { try { voice.recorder.stop(); } catch {} }
    voice.mediaStream?.getTracks().forEach((t) => t.stop()); voice.mediaStream = null;
    if (voice.source) { try { voice.source.disconnect(); } catch {} voice.source = null; }
    stopVisual(); if (voice.audioCtx) { try { voice.audioCtx.close(); } catch {} voice.audioCtx = null; }
    overlay.classList.remove('is-open'); overlay.classList.add('is-closing');
    const finish = () => {
      overlay.remove(); document.body.style.overflow = previousOverflow;
      voice.closed = true; voice.transitioning = false; openingOrClosing = false;
    };
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) finish(); else setTimeout(finish, 480);
  }

  // ---- events
  els.ptt.addEventListener('click', () => { if (voice.recording) stopRecording(); else startRecording(); });
  els.textForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const text = els.textInput.value;
    if (!text.trim()) return;
    els.textInput.value = '';
    sendTypedTurn(text);
  });
  els.stop.addEventListener('click', stopSpeaking);
  els.end.addEventListener('click', close);
  els.mute.addEventListener('click', () => { voice.muted = !voice.muted; els.mute.setAttribute('aria-pressed', String(voice.muted)); els.mute.innerHTML = voiceIcon(voice.muted ? 'volume-off' : 'volume'); if (voice.muted) voice.mediaStream?.getAudioTracks().forEach((t) => { t.enabled = false; }); else voice.mediaStream?.getAudioTracks().forEach((t) => { t.enabled = true; }); });
  overlay.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  els.audio.addEventListener('error', () => { if (tokenIsCurrent()) { setSpeech('failed'); els.caption.textContent = 'Playback failed. Use the manual controls to retry.'; } });
  function tokenIsCurrent() { return true; }

  // Playful idle lines, rotating only while idle.
  const idleLines = {
    firey: ['Tap the mic — let\'s make some noise!', 'I\'m warmed up and ready. You?', 'Hit the mic and bring the heat!'],
    four: ['FOUR AWAITS YOUR COMMAND, CONTESTANT!', 'SPEAK! FOUR IS LISTENING!', 'THE ARENA IS YOURS. BEGIN!'],
    x: ['Um... tap the mic? Whenever you\'re ready!', 'I-I\'m here! Ask me anything, please!', 'Solving for your question... just tap the mic!'],
    two: ['Tap the mic — let\'s roll!', 'I\'m right here! What are we doing today?', 'Hit the mic whenever, I\'m easygoing!'],
    one: ['Tap the mic. I am listening.', 'I have been waiting. Ask away.', 'Go on. I\'m not going anywhere.'],
    book: ['Tap the mic — I have just the page for that.', 'Ready when you are. Ask away.', 'Let me look that up for you... go ahead, ask.'],
    leafy: ['Tap the mic when you\'re ready — no rush.', 'I\'m here, listening softly.', 'Whenever you\'re ready, I\'m right here.'],
  }[assistant];
  let idleIndex = 0;
  voice.captionTimer = setInterval(() => {
    if (voice.closed || voice.state !== 'idle') return;
    idleIndex = (idleIndex + 1) % idleLines.length;
    els.caption.textContent = idleLines[idleIndex];
  }, 3500);

  startVisual();
  setTimeout(() => { if (!voice.closed) { overlay.classList.add('is-open'); voice.transitioning = false; openingOrClosing = false; } }, 20);
  void retrySpeak;
}
