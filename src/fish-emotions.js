// Objectflix: Fish Audio S3 Pro delivery cues, shared by the browser prompt and the Worker.
// The model is only ever instructed to use these exact cues; the Worker strips anything else.

export const FISH_EMOTIONS = Object.freeze([
  'happy', 'sad', 'angry', 'excited', 'calm', 'nervous', 'confident', 'surprised',
  'satisfied', 'delighted', 'scared', 'worried', 'upset', 'frustrated', 'depressed',
  'empathetic', 'embarrassed', 'disgusted', 'moved', 'proud', 'relaxed', 'grateful',
  'curious', 'sarcastic', 'disdainful', 'unhappy', 'anxious', 'hysterical', 'indifferent',
  'uncertain', 'doubtful', 'confused', 'disappointed', 'regretful', 'guilty', 'ashamed',
  'jealous', 'envious', 'hopeful', 'optimistic', 'pessimistic', 'nostalgic', 'lonely',
  'bored', 'contemptuous', 'sympathetic', 'compassionate', 'determined', 'resigned',
  'friendly', 'enthusiastic', 'encouraging', 'mysterious', 'relieved',
]);

export const FISH_TONES = Object.freeze([
  'in a hurry tone', 'shouting', 'screaming', 'whispering', 'soft tone', 'emphasis',
]);

export const FISH_EFFECTS = Object.freeze([
  'laughing', 'chuckling', 'sobbing', 'crying loudly', 'sighing', 'groaning', 'panting',
  'gasping', 'yawning', 'snoring', 'clear throat', 'audience laughing',
  'background laughter', 'crowd laughing', 'break', 'long-break',
]);

export const FISH_ALLOWED_CUES = Object.freeze([...FISH_EMOTIONS, ...FISH_TONES, ...FISH_EFFECTS]);

// Per-assistant preferred palette: the model is told to reach for these first.
// Every entry must already exist in FISH_ALLOWED_CUES (enforced by tests).
export const FISH_ASSISTANT_EMOTIONS = Object.freeze({
  firey: Object.freeze(['excited', 'confident', 'happy', 'enthusiastic', 'delighted', 'proud', 'surprised', 'shouting']),
  leafy: Object.freeze(['calm', 'empathetic', 'happy', 'grateful', 'hopeful', 'relieved', 'sympathetic', 'soft tone']),
  book: Object.freeze(['confident', 'curious', 'calm', 'satisfied', 'proud', 'empathetic', 'emphasis']),
  four: Object.freeze(['confident', 'shouting', 'excited', 'surprised', 'proud', 'delighted', 'angry']),
  x: Object.freeze(['nervous', 'anxious', 'curious', 'happy', 'hopeful', 'embarrassed', 'excited']),
  two: Object.freeze(['happy', 'excited', 'enthusiastic', 'relaxed', 'laughing', 'curious', 'delighted']),
  one: Object.freeze(['calm', 'confident', 'mysterious', 'whispering', 'satisfied', 'sarcastic', 'soft tone']),
});
export const FISH_SCOPED_TAGS = Object.freeze(['whisper', 'emphasis', 'soft', 'fast', 'slow', 'stress', 'forceful']);

const allowedCues = new Set(FISH_ALLOWED_CUES);
const allowedTags = new Set(FISH_SCOPED_TAGS);

function normalizeCue(raw) {
  return String(raw || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

// Removes Fish cues/tags the model must never emit so an invented cue cannot break synthesis.
export function stripDisallowedFishCues(text) {
  return String(text || '')
    .replace(/\[ACTION:[^\]]*\]/g, ' ')
    .replace(/<\|[^|]*\|>/g, ' ')
    .replace(/<\/?([a-z]+)>/gi, (_match, tag) => (allowedTags.has(String(tag).toLowerCase()) ? _match : ' '))
    .replace(/\[([^\]\n]{1,60})\]/g, (match, cue) => (allowedCues.has(normalizeCue(cue)) ? match : ' '))
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ ([.!?,;])/g, '$1')
    .trim();
}

function sentenceEmotion(sentence, assistant, isFirst) {
  const lower = sentence.toLowerCase();
  const firey = assistant === 'firey';
  const book = assistant === 'book';
  if (/\b(sorry|apolog|unfortunately|miss you|hard time|struggling)\b/.test(lower)) return 'empathetic';
  if (/\b(thank|thanks|appreciate)\b/.test(lower)) return 'grateful';
  if (/\b(wow|amazing|wonderful|fantastic|incredible|awesome)\b/.test(lower)) return firey ? 'excited' : 'delighted';
  if (sentence.includes('?')) return firey ? 'excited' : 'curious';
  if (sentence.includes('!')) return firey ? 'excited' : 'happy';
  if (/\b(ha+|lol|haha)\b/.test(lower)) return 'laughing';
  if (isFirst) {
    if (firey) return 'excited';
    if (assistant === 'four') return 'confident';
    if (assistant === 'x') return 'nervous';
    if (assistant === 'two') return 'happy';
    if (assistant === 'one') return 'calm';
    return book ? 'confident' : 'calm';
  }
  return null;
}

const STAGE_ACTION_VERBS = new Set([
  'wave', 'waves', 'waved', 'waving', 'nod', 'nods', 'nodded', 'shrug', 'shrugs', 'shrugged',
  'smile', 'smiles', 'smiled', 'grin', 'grins', 'grinned', 'giggle', 'giggles', 'giggled',
  'chuckle', 'chuckles', 'chuckled', 'laugh', 'laughs', 'laughed', 'sigh', 'sighs', 'sighed',
  'gasp', 'gasps', 'gasped', 'blush', 'blushes', 'blushed', 'tilt', 'tilts', 'lean', 'leans',
  'leaned', 'raise', 'raises', 'raised', 'lower', 'lowers', 'walk', 'walks', 'run', 'runs',
  'jump', 'jumps', 'sit', 'sits', 'stand', 'stands', 'look', 'looks', 'glance', 'glances',
  'stare', 'stares', 'point', 'points', 'clap', 'claps', 'cheer', 'cheers', 'bow', 'bows',
]);

// Removes Markdown so TTS never speaks literal symbols like "*" (read aloud as "star"),
// and drops asterisk stage directions (*waves hesitantly*) instead of speaking them.
export function stripMarkdownForSpeech(text) {
  return String(text || '')
    .replace(/```[a-zA-Z0-9_-]*\n?/g, ' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\((?:https?:\/\/|www\.|mailto:)[^)]*\)/gi, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s{0,3}>\s?/gm, '')
    .replace(/^\s*[-*+]\s+(?:\[[ xX]\]\s+)?/gm, '')
    .replace(/^\s*[-=_]{3,}\s*$/gm, ' ')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*\n]+)\*/g, (match, phrase) => {
      const firstWord = phrase.trim().toLowerCase().split(/[\s,.!?]+/)[0];
      return STAGE_ACTION_VERBS.has(firstWord) ? ' ' : phrase;
    })
    .replace(/(^|\W)_([^_\n]+)_(\W|$)/g, '$1$2$3')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/[*`]/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ ([.!?,;:])/g, '$1')
    .trim();
}

// Keeps supported model cues and fills unmarked sentences with a character-appropriate cue.
export function applyFishEmotions(text, assistant = 'leafy') {
  const cleaned = stripMarkdownForSpeech(stripDisallowedFishCues(text));
  if (!cleaned) return cleaned;
  const sentences = cleaned.match(/[^.!?\n]+[.!?]+(?:\s|$)|[^.!?\n]+$/g) || [cleaned];
  return sentences.map((raw, index) => {
    const sentence = raw.trim();
    if (!sentence) return raw;
    if (/^\s*(\[[^\]]{1,60}\]\s*)+/.test(sentence)) return sentence; // already cued by the model
    const emotion = sentenceEmotion(sentence, assistant, index === 0);
    return emotion ? `[${emotion}] ${sentence}` : sentence;
  }).join(' ').replace(/[ \t]{2,}/g, ' ').trim();
}
