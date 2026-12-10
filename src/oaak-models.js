// Objectflix: shared OAAK provider catalogue, imported by the browser and the Worker.
// One file defines the ids, display names and intended use so adding a model never
// means editing provider logic in several places.

export const OAAK_BASE_URL = 'https://api.oneaiapikey.com/v1';
export const OAAK_CHAT_COMPLETIONS_URL = `${OAAK_BASE_URL}/chat/completions`;
export const OAAK_MODELS_URL = `${OAAK_BASE_URL}/models`;
export const OAAK_MODEL_STORAGE_KEY = 'objectflix_oaak_model';
export const DEFAULT_OAAK_MODEL = 'gpt-6-luna:free';

// catalogueVerified records whether the id appeared in OAAK's public model list at
// integration time. An unverified id is still selectable, but the UI flags it and
// the backend reports an explicit error if the provider rejects it.
export const OAAK_MODELS = Object.freeze([
  Object.freeze({
    id: 'gpt-6-luna:free', name: 'GPT-6 Luna', provider: 'OpenAI', use: 'Balanced', tier: 'balanced',
    description: 'A balanced all-rounder and OAAK’s suggested starting point for everyday chat.',
    contextWindow: null, capabilities: Object.freeze(['chat', 'balanced']), catalogueVerified: true,
  }),
  Object.freeze({
    id: 'gemini-4-neon:free', name: 'Gemini 4 Neon', provider: 'Google', use: 'Unverified', tier: 'unknown',
    description: 'Not in OAAK’s public catalogue. Only use it when your key’s /v1/models list includes it.',
    contextWindow: null, capabilities: Object.freeze(['chat']), catalogueVerified: false,
  }),
  Object.freeze({
    id: 'step-5:free', name: 'Step 5', provider: 'StepFun', use: 'Long context', tier: 'flagship',
    description: 'A large-context model for long conversations and detailed answers.',
    contextWindow: 1020000, capabilities: Object.freeze(['chat', 'long-context']), catalogueVerified: true,
  }),
  Object.freeze({
    id: 'nvidia-deepseek-v4-1-flash:free', name: 'DeepSeek V4.1 Flash', provider: 'NVIDIA', use: 'Fast', tier: 'fast',
    description: 'A quick DeepSeek variant for short answers and lightweight follow-ups.',
    contextWindow: 131000, capabilities: Object.freeze(['chat', 'fast']), catalogueVerified: true,
  }),
  Object.freeze({
    id: 'deepseek-v4-flash-0731-thinking:free', name: 'DeepSeek V4 Flash Thinking', provider: 'DeepSeek', use: 'Reasoning', tier: 'reasoning',
    description: 'Thinks through a problem before answering. Best for puzzles and careful reasoning, slower for chat.',
    contextWindow: null, capabilities: Object.freeze(['chat', 'reasoning']), catalogueVerified: true,
  }),
  Object.freeze({
    id: 'moonshotai-kimi-k3.1-pro:free', name: 'Kimi K3.1 Pro', provider: 'Moonshot AI', use: 'Long context', tier: 'flagship',
    description: 'A careful flagship model with a large context window, suited to long histories.',
    contextWindow: 1050000, capabilities: Object.freeze(['chat', 'long-context']), catalogueVerified: true,
  }),
  Object.freeze({
    id: 'z-ai-glm-5.3:free', name: 'GLM 5.3', provider: 'Z.ai', use: 'Balanced', tier: 'balanced',
    description: 'A steady general-purpose model with a generous context window.',
    contextWindow: 262000, capabilities: Object.freeze(['chat', 'balanced']), catalogueVerified: true,
  }),
  Object.freeze({
    id: 'qwen-qwen3.8-27b:free', name: 'Qwen3.8 27B', provider: 'Qwen', use: 'Balanced', tier: 'balanced',
    description: 'OAAK’s other recommended starting point. Reliable for chat and show recommendations.',
    contextWindow: 256000, capabilities: Object.freeze(['chat', 'balanced']), catalogueVerified: true,
  }),
  Object.freeze({
    id: 'minimaxai-minimax-m3-1-flash:free', name: 'MiniMax M3.1 Flash', provider: 'MiniMax', use: 'Fast', tier: 'fast',
    description: 'A fast model for brief replies and summaries when speed matters more than depth.',
    contextWindow: 131000, capabilities: Object.freeze(['chat', 'fast']), catalogueVerified: true,
  }),
  Object.freeze({
    id: 'grok-4.7-fast:free', name: 'Grok 4.7 Fast', provider: 'xAI', use: 'Fast', tier: 'fast',
    description: 'A quick, lively model for short conversations and playful answers.',
    contextWindow: null, capabilities: Object.freeze(['chat', 'fast']), catalogueVerified: true,
  }),
  Object.freeze({
    id: 'gemma-4-31b-it:free', name: 'Gemma 4 31B IT', provider: 'Google', use: 'General', tier: 'balanced',
    description: 'An instruct model for straightforward, general-purpose chat.',
    contextWindow: null, capabilities: Object.freeze(['chat']), catalogueVerified: true,
  }),
  Object.freeze({
    id: 'nemotron-3-5-lightning:free', name: 'Nemotron 3.5 Lightning', provider: 'NVIDIA', use: 'Fast, long context', tier: 'fast',
    description: 'Fast responses with a large context window. Useful for long threads that need quick turns.',
    contextWindow: 1000000, capabilities: Object.freeze(['chat', 'fast', 'long-context']), catalogueVerified: true,
  }),
]);

export const OAAK_MODEL_IDS = Object.freeze(OAAK_MODELS.map((model) => model.id));

// Returns one catalogue entry by exact id, or null for an unknown model.
export function getOaakModel(id) {
  return OAAK_MODELS.find((model) => model.id === id) || null;
}

// Groups the catalogue by provider for the admin model picker.
export function groupOaakModels() {
  const groups = new Map();
  for (const model of OAAK_MODELS) {
    if (!groups.has(model.provider)) groups.set(model.provider, []);
    groups.get(model.provider).push(model);
  }
  return groups;
}

// Returns the saved model when it is still a valid catalogue id, else the default.
export function getSelectedOaakModel() {
  try {
    const saved = typeof localStorage === 'undefined' ? null : localStorage.getItem(OAAK_MODEL_STORAGE_KEY);
    return getOaakModel(saved) ? saved : DEFAULT_OAAK_MODEL;
  } catch {
    return DEFAULT_OAAK_MODEL;
  }
}

// Persists a model choice after validating it against the catalogue.
export function setSelectedOaakModel(id) {
  if (!getOaakModel(id)) throw new Error('Unknown OAAK model.');
  if (typeof localStorage === 'undefined') return id;
  localStorage.setItem(OAAK_MODEL_STORAGE_KEY, id);
  return id;
}
