


// OAAK is server-side only: the key lives in a Cloudflare Worker secret.
// Its model catalogue lives in ./oaak-models.js, shared with the backend.
const OAAK_PROVIDER = Object.freeze({
  id: "oaak",
  name: "One AI API Key",
  protocol: "oaak-chat",
  serverSide: true,
  keySource: "worker-secret",
  endpoint: "/api/ai/oaak/chat",
  modelsEndpoint: "/api/ai/oaak/models",
  catalogueModule: "./oaak-models.js",
});

// Cloudflare Workers AI is server-side through the Worker's AI binding; no external key.
const WORKERS_AI_PROVIDER = Object.freeze({
  id: "workers-ai",
  name: "Cloudflare Workers AI",
  protocol: "workers-ai",
  serverSide: true,
  endpoint: "/api/ai/workers-ai/chat",
  modelsEndpoint: "/api/ai/workers-ai/models",
});

// NVIDIA NIM is server-side; the Worker owns the key and the model selection.
const NVIDIA_PROVIDER = Object.freeze({
  id: "nvidia",
  name: "NVIDIA NIM",
  protocol: "nvidia-chat",
  serverSide: true,
  endpoint: "/api/ai/nvidia/chat",
  modelsEndpoint: "/api/ai/nvidia/models",
});

window.OBJECTFLIX_CONFIG = Object.freeze({
  
  apiBaseUrl: window.OBJECTFLIX_PUBLIC_CONFIG?.apiBaseUrl || "https://objectflix-api.boblinh.workers.dev",

  
  

  
  requestTimeoutMs: 10000,

  endpoints: Object.freeze({
    shows: "/api/shows",
    // Build the API path for one show.
    show: (id) => `/api/shows/${id}`,
    // Build the API path for a show's seasons.
    showSeasons: (id) => `/api/shows/${id}/seasons`,
    // Build the API path for a season's episodes.
    seasonEpisodes: (id) => `/api/seasons/${id}/episodes`,
    // Build the API path for one episode.
    episode: (id) => `/api/episodes/${id}`,
    // Build the API path for an episode's subtitle tracks.
    episodeSubtitles: (id) => `/api/episodes/${id}/subtitles`,
    // Build a media status URL with its key safely encoded.
    mediaStatus: (key) => `/api/media/status?key=${encodeURIComponent(key)}`,
    // Build a search URL with the query safely encoded.
    search: (query) => `/api/search?q=${encodeURIComponent(query)}`,
    communityRequests: "/api/community/requests",
    communityFeedback: "/api/community/feedback",
    // Build the reviews URL for one episode.
    communityReviews: (episodeId) => `/api/community/reviews?episodeId=${encodeURIComponent(episodeId)}`,
    communityReviewCreate: "/api/community/reviews",
    subtitleReports: "/api/subtitle-workshop/reports",
    subtitleSubmissions: "/api/subtitle-workshop/submissions",
    subtitleMine: "/api/subtitle-workshop/mine",
    subtitleAdminReports: "/api/subtitle-workshop/admin/reports",
    subtitleAdminSubmissions: "/api/subtitle-workshop/admin/submissions",
    profiles: "/api/profiles",
    // Build the API path for one profile.
    profile: (id) => `/api/profiles/${id}`,
    adminCommunityRequests: "/api/admin/community/requests",
    adminCommunityFeedback: "/api/admin/community/feedback",
  }),

  
  
  
  
  arg: Object.freeze({
    logoClicksRequired: 5,
    clickWindowMs: 4000,
    headerName: "x-objectflix-unlock",

    storageKey: "objectflix.argUnlocked",
    hiddenEpisodes: Object.freeze([
      Object.freeze({
        id: "f855fc40-5d4b-4d9f-ab37-722a8c82bca5",
        title: "BFDI 26: Flower's Revenge",
      }),
      Object.freeze({
        id: "c7506d25-b99c-4e7b-abd8-c1158ae124c7",
        title: "BFDI 26: Flower's Revenge (Story Accurate)",
        fakeDuration: "1:53:10:02",
      }),
    ]),
  }),

  upcoming: Object.freeze({
    episodes: Object.freeze([]),
  }),

  ai: Object.freeze({
    // OAAK primary is retired in favour of server-side NVIDIA NIM (its key lacks access to the default model).
    provider: (() => { const requested = String(window.OBJECTFLIX_PUBLIC_CONFIG?.aiProvider || "").trim().toLowerCase(); return requested === "oaak" || !requested ? "nvidia" : requested; })(),
    models: Object.freeze([
      "gemini-3.7-flash",
      "gemini-3.6-flash",
      "gemini-3.5-flash",
      "gemini-3.5-flash-lite",
      "gemini-3.1-flash-lite"
    ]),
    // OAAK is server-side only: the key lives in a Cloudflare Worker secret.
    // Its model catalogue lives in ./oaak-models.js, shared with the backend.
    oaak: OAAK_PROVIDER,
    workersAI: WORKERS_AI_PROVIDER,
    nvidia: NVIDIA_PROVIDER,
    
    
    
    fallbacks: Object.freeze([
      Object.freeze({
        id: "azure",
        name: "Azure OpenAI",
        protocol: "azure-responses",
        serverSide: true,
        models: Object.freeze(["gpt-5-mini"]),
      }),
      Object.freeze({
        id: "groq",
        name: "Groq",
        serverSide: true,
        protocol: "worker-legacy",
        endpoint: "/api/ai/legacy/groq/chat",
        models: Object.freeze([
          "openai/gpt-oss-120b",
          "openai/gpt-oss-20b",
          "groq/compound",
          "groq/compound-mini",
          "llama-3.3-70b-versatile",
          "llama-3.1-8b-instant",
        ]),
      }),
      Object.freeze({
        id: "ares",
        name: "Project Ares",
        serverSide: true,
        protocol: "worker-legacy",
        endpoint: "/api/ai/legacy/ares/chat",
        models: Object.freeze([
          "gpt-5.6-luna",
          "gpt-5",
          "claude-sonnet-4-20250514",
          "ares-mock",
        ]),
      }),
      Object.freeze({
        id: "callmissed",
        name: "CallMissed",
        serverSide: true,
        protocol: "worker-legacy",
        endpoint: "/api/ai/legacy/callmissed/chat",
        models: Object.freeze([
          "gpt-5.6-luna",
          "kimi-k2.5",
          "glm-5",
        ]),
      }),
      Object.freeze({
        id: "cerebras",
        name: "Cerebras",
        serverSide: true,
        protocol: "worker-legacy",
        endpoint: "/api/ai/legacy/cerebras/chat",
        models: Object.freeze([
          "llama-3.3-70b",
          "llama-3.1-8b",
        ]),
      }),
      Object.freeze({
        id: "mistral",
        name: "Mistral",
        serverSide: true,
        protocol: "worker-legacy",
        endpoint: "/api/ai/legacy/mistral/chat",
        models: Object.freeze([
          "mistral-small-latest",
          "open-mistral-nemo",
        ]),
      }),
      // Server-side NVIDIA NIM first (primary provider); model selected in the Worker, no client key.
      NVIDIA_PROVIDER,
      // Server-side Workers AI; model selected in the Worker, no client key.
      WORKERS_AI_PROVIDER,
      // Server-side OAAK provider last; no client key. Models come from ./oaak-models.js.
      OAAK_PROVIDER,
    ]),
  }),

  
  
  
  catalog: Object.freeze({
    showPrefixes: Object.freeze({
      BFDI: "bfdi",
      BFDIA: "bfdia",
      BFB: "bfb",
      TPOT: "tpot",
      BFDIE: "bfdie",
      "Inanimate Insanity": "ii",
      "Battle for Dream Island": "bfdi",
      "Battle for Dream Island Again": "bfdia",
      "Battle for BFDI": "bfb",
      "Battle for Dream Island: The Power of Two": "tpot",
      "Battle for Dream Island Elsewhere": "bfdie",
      "dnalsI maerD rof elttaB": "idfb",
      IDFB: "idfb",
    }),
  }),

  
  admin: Object.freeze({
    catalogKey: "objectflix_admin_catalog",
    queueKey: "objectflix_admin_upload_queue",
    activityKey: "objectflix_admin_activity",
    settingsKey: "objectflix_admin_settings",
    requestKey: "objectflix_community_requests",
    feedbackKey: "objectflix_community_feedback",
  }),

  
  
  
  
  
  
  
  
  
  
  
  b2: Object.freeze({
    uploadEndpoint: "https://objectflix-api.boblinh.workers.dev/api/admin/uploads/sign",
    storageEndpoint: "https://objectflix-api.boblinh.workers.dev/api/admin/storage",
    
    
    accountId: "", 
    applicationKey: "", 
    mediaBase: "https://objectflix-api.boblinh.workers.dev/media",
    maxRetries: 2,
    buckets: Object.freeze([
      Object.freeze({
        name: "objectflix-videos",
        region: "us-west-004",
        purpose: "Episode video files served through the Objectflix API",
        default: true,
      }),
    ]),
  }),
});
