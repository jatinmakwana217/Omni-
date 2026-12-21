import { GoogleGenAI } from '@google/genai';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Express, Request, Response } from 'express';

const OPENROUTER_API_BASE = 'https://openrouter.ai';
const POLLINATIONS_TEXT_BASE = 'https://text.pollinations.ai';
const POLLINATIONS_IMAGE_BASE = 'https://image.pollinations.ai';
const AIHORDE_API_BASE = 'https://aihorde.net';
const WIKIMEDIA_API_BASE = 'https://commons.wikimedia.org';
const NASA_MEDIA_API_BASE = 'https://images-api.nasa.gov';
const ARCHIVE_ORG_API_BASE = 'https://archive.org';
const SAFE_MODEL_RE = /^[~a-zA-Z0-9_.\-:/]{2,140}$/;
const SAFE_HISTORY_ID_RE = /^[a-zA-Z0-9_\-]{4,64}$/;
const SAFE_UUID_RE = /^[a-f0-9-]{8,64}$/i;
const SAFE_ARCHIVE_ID_RE = /^[a-zA-Z0-9_.\-]{2,120}$/;
const MAX_SSE_CLIENTS = 40;
const MAX_TRACE_HISTORY = 80;
const MAX_HISTORY_RECORDS = 120;
const MAX_HISTORY_MEDIA_RECORDS = 24;
const MAX_HISTORY_MEDIA_URL_LEN = 3_200_000;
const MAX_CACHE_ENTRIES = 100;
const CACHE_TTL_MS = 5 * 60 * 1000;
const MODEL_CATALOG_TTL_MS = 10 * 60 * 1000;
const MAX_MEDIA_BYTES = 8 * 1024 * 1024;
const ALLOWED_MEDIA_DATA_PREFIXES = [
  'data:image/jpeg;base64,',
  'data:image/png;base64,',
  'data:image/webp;base64,',
  'data:image/svg+xml;base64,',
  'data:video/webm;base64,',
];

export type HistoryRecordKind = 'chat' | 'tool' | 'agent' | 'photo' | 'video';

export interface OmniRouteHistoryRecord {
  id: string;
  ts: string;
  kind: HistoryRecordKind;
  title: string;
  model: string;
  requestedModel?: string;
  providerRoute?: string;
  prompt: string;
  response: string;
  mediaDataUrl?: string;
  mediaType?: string;
  filename?: string;
  latencyMs: number;
  totalTokens: number;
  sourceLabel?: string;
}

export interface OmniRouteModel {
  id: string;
  name: string;
  provider: string;
  description: string;
  contextLength: number;
  promptPricePer1M: number;
  completionPricePer1M: number;
  isFree: boolean;
  modality: string;
  directBuiltIn?: boolean;
}

export interface OmniRouteTrace {
  id: string;
  ts: string;
  requestedModel: string;
  resolvedModel: string;
  providerRoute:
    | 'openrouter-live'
    | 'pollinations-free'
    | 'aihorde-free'
    | 'gemini-direct'
    | 'gemini-failover'
    | 'cache-hit'
    | 'error';
  status: 'streaming' | 'completed' | 'error';
  ttftMs: number;
  latencyMs: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  tokensPerSec: number;
  cacheHit: boolean;
  failoverUsed: boolean;
  failoverReason?: string;
  compressedCharsSaved: number;
  promptPreview: string;
  errorMessage?: string;
}

export interface OmniRouteConfig {
  smartRouting: boolean;
  quotaFallback: boolean;
  responseCache: boolean;
  tokenCompression: boolean;
  defaultModel: string;
  fallbackModel: string;
}

interface CacheEntry {
  content: string;
  resolvedModel: string;
  promptTokens: number;
  completionTokens: number;
  expiresAt: number;
}

interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface ProviderHealth {
  id: string;
  name: string;
  status: 'online' | 'standby' | 'degraded';
  configured: boolean;
  requests: number;
  errors: number;
  avgTtftMs: number;
  lastUsedAt: string | null;
}

const BUILTIN_GEMINI_FAST: OmniRouteModel = {
  id: 'google/gemini-3.5-flash-lite',
  name: 'Gemini 3.5 Flash Lite (Direct Fast Stream)',
  provider: 'google',
  description: 'Ultra-low-latency direct real-time streaming route built into OmniRoute.',
  contextLength: 1000000,
  promptPricePer1M: 0,
  completionPricePer1M: 0,
  isFree: true,
  modality: 'text+image->text',
  directBuiltIn: true,
};

const BUILTIN_GEMINI_MODEL: OmniRouteModel = {
  id: 'google/gemini-4-hydrogen',
  name: 'Gemini 4 Hydrogen (Direct Reasoning)',
  provider: 'google',
  description: 'Direct reasoning real-time streaming route with automatic Flash Lite failover.',
  contextLength: 1000000,
  promptPricePer1M: 0,
  completionPricePer1M: 0,
  isFree: true,
  modality: 'text+image->text',
  directBuiltIn: true,
};

const BUILTIN_OPENROUTER_FREE: OmniRouteModel = {
  id: 'openrouter/free',
  name: 'OpenRouter Free Auto-Router (All Free Models)',
  provider: 'openrouter',
  description: 'Automatically routes across all available live :free AI models with zero token cost.',
  contextLength: 200000,
  promptPricePer1M: 0,
  completionPricePer1M: 0,
  isFree: true,
  modality: 'text->text',
};

const BUILTIN_OPENROUTER_CODE: OmniRouteModel = {
  id: 'openrouter/auto-code',
  name: 'OpenRouter Auto-Code (Coding & Agent Specialist)',
  provider: 'openrouter',
  description: 'Code-specialized automatic model router ideal for AI Agent Army engineering tasks.',
  contextLength: 256000,
  promptPricePer1M: 0,
  completionPricePer1M: 0,
  isFree: true,
  modality: 'text->text',
};

const BUILTIN_OMNIROUTE_CODER: OmniRouteModel = {
  id: 'omniroute/coder-free',
  name: 'OmniRoute Coder Free (3-API Coding Cascade)',
  provider: 'omniroute',
  description: 'Free coding smart-router cascading OpenRouter Auto-Code → Pollinations Fast → Gemini Free with zero downtime.',
  contextLength: 2000000,
  promptPricePer1M: 0,
  completionPricePer1M: 0,
  isFree: true,
  modality: 'text->text',
  directBuiltIn: true,
};

const BUILTIN_OMNIROUTE_ULTRA: OmniRouteModel = {
  id: 'omniroute/ultra-550b-free',
  name: 'OmniRoute Ultra 550B Free (Deep Reasoning Cascade)',
  provider: 'omniroute',
  description: 'Routes to NVIDIA Nemotron-3 Ultra 550B Free with automatic Pollinations & Gemini Hydrogen failover.',
  contextLength: 1000000,
  promptPricePer1M: 0,
  completionPricePer1M: 0,
  isFree: true,
  modality: 'text->text',
  directBuiltIn: true,
};

const BUILTIN_OMNIROUTE_LIGHTNING: OmniRouteModel = {
  id: 'omniroute/lightning-free',
  name: 'OmniRoute Lightning Free (Ultra-Low-Latency Cascade)',
  provider: 'omniroute',
  description: 'Ultra-fast free cascade prioritizing Nemotron 3.5 Lightning → Pollinations Fast → Gemini Flash Lite.',
  contextLength: 1000000,
  promptPricePer1M: 0,
  completionPricePer1M: 0,
  isFree: true,
  modality: 'text->text',
  directBuiltIn: true,
};

const BUILTIN_POLLINATIONS_FAST: OmniRouteModel = {
  id: 'pollinations/openai-fast',
  name: 'Pollinations GPT-6 Luna Fast (Zero-Key Free API)',
  provider: 'pollinations',
  description: 'Independent 100% free AI text & coding API route with zero token cost for Agent Army parallelism.',
  contextLength: 128000,
  promptPricePer1M: 0,
  completionPricePer1M: 0,
  isFree: true,
  modality: 'text->text',
  directBuiltIn: true,
};

const BUILTIN_POLLINATIONS_CLASSIC: OmniRouteModel = {
  id: 'pollinations/openai',
  name: 'Pollinations GPT-6 Luna Classic (Zero-Key Free API)',
  provider: 'pollinations',
  description: 'Balanced 100% free OpenAI-compatible route for code review, architecture, and unit testing.',
  contextLength: 128000,
  promptPricePer1M: 0,
  completionPricePer1M: 0,
  isFree: true,
  modality: 'text->text',
  directBuiltIn: true,
};

const BUILTIN_OMNIROUTE_DEEPSEEK_R1: OmniRouteModel = {
  id: 'omniroute/deepseek-r1-free',
  name: 'DeepSeek R1 Reasoning Cascade (Free)',
  provider: 'deepseek',
  description:
    'Deep step-by-step reasoning cascade routing OpenRouter 550B/DeepSeek → Pollinations OVH Reasoning → Gemini Hydrogen Free.',
  contextLength: 1000000,
  promptPricePer1M: 0,
  completionPricePer1M: 0,
  isFree: true,
  modality: 'text->text',
  directBuiltIn: true,
};

const BUILTIN_OMNIROUTE_DEEPSEEK_CODER: OmniRouteModel = {
  id: 'omniroute/deepseek-coder-free',
  name: 'DeepSeek Coder Pro Cascade (Free)',
  provider: 'deepseek',
  description:
    'Code-first engineering cascade combining OpenRouter Auto-Code → Pollinations GPT-OSS → Gemini Flash Lite Free.',
  contextLength: 1000000,
  promptPricePer1M: 0,
  completionPricePer1M: 0,
  isFree: true,
  modality: 'text->text',
  directBuiltIn: true,
};

const BUILTIN_OMNIROUTE_UNCENSORED: OmniRouteModel = {
  id: 'omniroute/uncensored-direct-free',
  name: 'Open-Weights Unfiltered-Style Direct (Free)',
  provider: 'open-weights',
  description:
    'Direct, zero-preaching open-weights research cascade (Dolphin/Venice style) routing GLM 5.3 Free → Pollinations GPT-OSS → Gemini Hydrogen.',
  contextLength: 1048576,
  promptPricePer1M: 0,
  completionPricePer1M: 0,
  isFree: true,
  modality: 'text->text',
  directBuiltIn: true,
};

const BUILTIN_OMNIROUTE_QWEN_CODER: OmniRouteModel = {
  id: 'omniroute/qwen-coder-free',
  name: 'Qwen3 / Open-Weights Full-Stack Coder (Free)',
  provider: 'qwen',
  description:
    'Full-stack coding specialist cascade routing Recursive Flint / Auto-Code → Pollinations Fast → Gemini Free.',
  contextLength: 262144,
  promptPricePer1M: 0,
  completionPricePer1M: 0,
  isFree: true,
  modality: 'text->text',
  directBuiltIn: true,
};

const BUILTIN_POLLINATIONS_OVH: OmniRouteModel = {
  id: 'pollinations/ovh-reasoning',
  name: 'Pollinations OVH Reasoning (Zero-Key Free API)',
  provider: 'pollinations',
  description:
    'Free reasoning-capable zero-key API endpoint tuned for complex algorithms, debugging, and architecture.',
  contextLength: 128000,
  promptPricePer1M: 0,
  completionPricePer1M: 0,
  isFree: true,
  modality: 'text->text',
  directBuiltIn: true,
};

const BUILTIN_POLLINATIONS_GPTOSS: OmniRouteModel = {
  id: 'pollinations/gpt-oss',
  name: 'Pollinations GPT-OSS Open-Weights (Zero-Key Free API)',
  provider: 'pollinations',
  description:
    'Direct zero-key open-weights endpoint ideal for rapid code synthesis, tool scripts, and unfiltered technical analysis.',
  contextLength: 128000,
  promptPricePer1M: 0,
  completionPricePer1M: 0,
  isFree: true,
  modality: 'text->text',
  directBuiltIn: true,
};

const BUILTIN_OMNIROUTE_UNCENSORED_MAX: OmniRouteModel = {
  id: 'omniroute/uncensored-max-free',
  name: 'Uncensored Gemma-4 31B Heretic Max (Zero-Key Free)',
  provider: 'open-weights',
  description:
    'Streams live open-weights abliterated Heretic 31B on AI Horde with automatic GLM 5.3 Free, Pollinations GPT-OSS & Gemini failover.',
  contextLength: 131072,
  promptPricePer1M: 0,
  completionPricePer1M: 0,
  isFree: true,
  modality: 'text->text',
  directBuiltIn: true,
};

const BUILTIN_OMNIROUTE_STHENO_CREATIVE: OmniRouteModel = {
  id: 'omniroute/stheno-creative-free',
  name: 'Llama-3 8B Stheno v3.2 Unfiltered Story/Roleplay (Free)',
  provider: 'open-weights',
  description:
    'Unfiltered creative writing & narrative specialist powered by AI Horde Stheno v3.2 with Muse Ember & Pollinations failover.',
  contextLength: 65536,
  promptPricePer1M: 0,
  completionPricePer1M: 0,
  isFree: true,
  modality: 'text->text',
  directBuiltIn: true,
};

const BUILTIN_OMNIROUTE_QWEN3_NEXT: OmniRouteModel = {
  id: 'omniroute/qwen3-next-free',
  name: 'Qwen 3.8 Flash Next Open-Weights (Zero-Key Free)',
  provider: 'qwen',
  description:
    'High-speed Qwen 3.8 Flash Next open-weights cascade on AI Horde → Recursive Flint Free → Pollinations Fast → Gemini Free.',
  contextLength: 262144,
  promptPricePer1M: 0,
  completionPricePer1M: 0,
  isFree: true,
  modality: 'text->text',
  directBuiltIn: true,
};

const BUILTIN_OMNIROUTE_NEMOTRON_OMNI: OmniRouteModel = {
  id: 'omniroute/nemotron-omni-free',
  name: 'NVIDIA Nemotron 3 Nano Omni 30B Reasoning (Free)',
  provider: 'nvidia',
  description:
    '30B Mixture-of-Experts reasoning model with automatic OVH Reasoning & Gemini Hydrogen failover.',
  contextLength: 262144,
  promptPricePer1M: 0,
  completionPricePer1M: 0,
  isFree: true,
  modality: 'text->text',
  directBuiltIn: true,
};

const BUILTIN_OMNIROUTE_GEMMA4_31B: OmniRouteModel = {
  id: 'omniroute/gemma4-31b-free',
  name: 'Gemma 4 31B IT Free + Heretic Failover',
  provider: 'google',
  description:
    'Google Gemma 4 31B OpenRouter Free paired with AI Horde Gemma 4 Heretic 31B & Pollinations failover.',
  contextLength: 262144,
  promptPricePer1M: 0,
  completionPricePer1M: 0,
  isFree: true,
  modality: 'text->text',
  directBuiltIn: true,
};

const BUILTIN_OMNIROUTE_TOOLCALL: OmniRouteModel = {
  id: 'omniroute/toolcall-agent-free',
  name: 'ScaleDown ToolCall Agent Fast (Free)',
  provider: 'omniroute',
  description:
    'Function-calling & agent execution cascade routing ScaleDown ToolCall Free → Pollinations Fast → Gemini Free.',
  contextLength: 131072,
  promptPricePer1M: 0,
  completionPricePer1M: 0,
  isFree: true,
  modality: 'text->text',
  directBuiltIn: true,
};

const BUILTIN_AIHORDE_AUTO: OmniRouteModel = {
  id: 'aihorde/auto',
  name: 'AI Horde Open-Weights Auto Grid (Zero-Key Free)',
  provider: 'aihorde',
  description:
    'Automatically routes to the fastest online AI Horde open-weights worker (Gemma-4 Heretic, Qwen 3.8, Stheno v3.2).',
  contextLength: 32768,
  promptPricePer1M: 0,
  completionPricePer1M: 0,
  isFree: true,
  modality: 'text->text',
  directBuiltIn: true,
};

const BUILTIN_AIHORDE_HERETIC_31B: OmniRouteModel = {
  id: 'aihorde/koboldcpp/gemma-4-31B-it-heretic',
  name: 'Gemma 4 31B IT Heretic Uncensored (AI Horde Free)',
  provider: 'aihorde',
  description:
    'Direct zero-key abliterated Gemma 4 31B Heretic cluster on AI Horde for unfiltered technical & creative output.',
  contextLength: 32768,
  promptPricePer1M: 0,
  completionPricePer1M: 0,
  isFree: true,
  modality: 'text->text',
  directBuiltIn: true,
};

const BUILTIN_AIHORDE_ULTRA_HERETIC: OmniRouteModel = {
  id: 'aihorde/koboldcpp/Gemma-4-E4B-it-Ultra-Uncensored-Heretic',
  name: 'Gemma 4 E4B Ultra-Uncensored Heretic (AI Horde Free)',
  provider: 'aihorde',
  description:
    'Fast ultra-uncensored Heretic open-weights worker running live on AI Horde with zero API key needed.',
  contextLength: 32768,
  promptPricePer1M: 0,
  completionPricePer1M: 0,
  isFree: true,
  modality: 'text->text',
  directBuiltIn: true,
};

const BUILTIN_AIHORDE_STHENO: OmniRouteModel = {
  id: 'aihorde/koboldcpp/L3-8B-Stheno-v3.2',
  name: 'Llama 3 8B Stheno v3.2 Uncensored (AI Horde Free)',
  provider: 'aihorde',
  description:
    'Classic unfiltered Llama 3 8B Stheno v3.2 open-weights worker on AI Horde.',
  contextLength: 32768,
  promptPricePer1M: 0,
  completionPricePer1M: 0,
  isFree: true,
  modality: 'text->text',
  directBuiltIn: true,
};

const BUILTIN_AIHORDE_QWEN38: OmniRouteModel = {
  id: 'aihorde/Qwen/Qwen3.8-Flash-Next',
  name: 'Qwen 3.8 Flash Next (AI Horde Free)',
  provider: 'aihorde',
  description:
    'Live Qwen 3.8 Flash Next open-weights worker on AI Horde for fast coding and reasoning.',
  contextLength: 32768,
  promptPricePer1M: 0,
  completionPricePer1M: 0,
  isFree: true,
  modality: 'text->text',
  directBuiltIn: true,
};

const BUILTIN_OMNIROUTE_CYDONIA: OmniRouteModel = {
  id: 'omniroute/cydonia-24b-heretic-free',
  name: 'Cydonia 24B v4.3 Heretic Uncensored (Free)',
  provider: 'open-weights',
  description:
    'Mistral-based 24B Heretic abliterated model on AI Horde for unfiltered technical, creative & storytelling generation.',
  contextLength: 32768,
  promptPricePer1M: 0,
  completionPricePer1M: 0,
  isFree: true,
  modality: 'text->text',
  directBuiltIn: true,
};

const BUILTIN_OMNIROUTE_SKYFALL: OmniRouteModel = {
  id: 'omniroute/skyfall-31b-free',
  name: 'TheDrummer Skyfall 31B v4.2 Uncensored (Free)',
  provider: 'open-weights',
  description:
    '6-worker live Skyfall 31B open-weights powerhouse on AI Horde with GLM 5.3 & Pollinations failover.',
  contextLength: 32768,
  promptPricePer1M: 0,
  completionPricePer1M: 0,
  isFree: true,
  modality: 'text->text',
  directBuiltIn: true,
};

const BUILTIN_OMNIROUTE_MEROMERO: OmniRouteModel = {
  id: 'omniroute/meromero-26b-heretic-free',
  name: 'G4 MeroMero 26B Uncensored Heretic (Free)',
  provider: 'open-weights',
  description:
    '26B Mixture-of-Experts Gemma-4 uncensored heretic worker with unfiltered reasoning & direct output.',
  contextLength: 32768,
  promptPricePer1M: 0,
  completionPricePer1M: 0,
  isFree: true,
  modality: 'text->text',
  directBuiltIn: true,
};

const BUILTIN_OMNIROUTE_GOLIATH: OmniRouteModel = {
  id: 'omniroute/goliath-120b-free',
  name: 'Demigod Goliath 120B Open-Weights (Free)',
  provider: 'open-weights',
  description:
    'Massive 120B merged open-weights model on AI Horde for complex creative, lore, and systems work.',
  contextLength: 32768,
  promptPricePer1M: 0,
  completionPricePer1M: 0,
  isFree: true,
  modality: 'text->text',
  directBuiltIn: true,
};

const BUILTIN_OMNIROUTE_GLM_STEAM: OmniRouteModel = {
  id: 'omniroute/glm-steam-320b-free',
  name: 'GLM-Steam 320B MoE Open-Weights (Free)',
  provider: 'open-weights',
  description:
    'Ultra-large 320B-A18B Mixture-of-Experts open-weights model on AI Horde with GLM 5.3 Free failover.',
  contextLength: 65536,
  promptPricePer1M: 0,
  completionPricePer1M: 0,
  isFree: true,
  modality: 'text->text',
  directBuiltIn: true,
};

const BUILTIN_OMNIROUTE_QWEN4_35B: OmniRouteModel = {
  id: 'omniroute/qwen4-35b-free',
  name: 'Qwen 4 35B-A3B Coding & Reasoning (Free)',
  provider: 'qwen',
  description:
    'Live Qwen 4 35B-A3B open-weights worker on AI Horde paired with Recursive Flint & Pollinations Fast.',
  contextLength: 131072,
  promptPricePer1M: 0,
  completionPricePer1M: 0,
  isFree: true,
  modality: 'text->text',
  directBuiltIn: true,
};

const BUILTIN_OMNIROUTE_HERETIC_THINK: OmniRouteModel = {
  id: 'omniroute/heretic-thinking-free',
  name: 'GLM-4.7 Flash Heretic Uncensored Thinking (Free)',
  provider: 'open-weights',
  description:
    'Fast abliterated chain-of-thought reasoning worker on AI Horde for candid step-by-step analysis.',
  contextLength: 32768,
  promptPricePer1M: 0,
  completionPricePer1M: 0,
  isFree: true,
  modality: 'text->text',
  directBuiltIn: true,
};

const BUILTIN_OMNIROUTE_LUNARIS: OmniRouteModel = {
  id: 'omniroute/lunaris-uncensored-free',
  name: 'L3 8B Lunaris v1 Unfiltered (Free)',
  provider: 'open-weights',
  description:
    'Fast Llama-3 8B Lunaris uncensored narrative & technical chat worker on AI Horde.',
  contextLength: 32768,
  promptPricePer1M: 0,
  completionPricePer1M: 0,
  isFree: true,
  modality: 'text->text',
  directBuiltIn: true,
};

const BUILTIN_OMNIROUTE_ABLITERATED: OmniRouteModel = {
  id: 'omniroute/abliterated-e2b-free',
  name: 'Gemma-4 E2B ARA Abliterated Ultra-Fast (Free)',
  provider: 'open-weights',
  description:
    'Instant zero-wait abliterated Gemma-4 E2B worker for rapid unfiltered brainstorming and scripts.',
  contextLength: 32768,
  promptPricePer1M: 0,
  completionPricePer1M: 0,
  isFree: true,
  modality: 'text->text',
  directBuiltIn: true,
};

const BUILTIN_OMNIROUTE_ROCINANTE: OmniRouteModel = {
  id: 'omniroute/rocinante-12b-free',
  name: 'Rocinante-X 12B Uncensored Creative (Free)',
  provider: 'open-weights',
  description:
    '12B Neo-class creative & dialogue specialist open-weights worker on AI Horde.',
  contextLength: 32768,
  promptPricePer1M: 0,
  completionPricePer1M: 0,
  isFree: true,
  modality: 'text->text',
  directBuiltIn: true,
};

const BUILTIN_DIRECT_MODELS: OmniRouteModel[] = [
  BUILTIN_OMNIROUTE_UNCENSORED_MAX,
  BUILTIN_OMNIROUTE_CYDONIA,
  BUILTIN_OMNIROUTE_SKYFALL,
  BUILTIN_OMNIROUTE_MEROMERO,
  BUILTIN_OMNIROUTE_GOLIATH,
  BUILTIN_OMNIROUTE_GLM_STEAM,
  BUILTIN_OMNIROUTE_STHENO_CREATIVE,
  BUILTIN_OMNIROUTE_HERETIC_THINK,
  BUILTIN_OMNIROUTE_LUNARIS,
  BUILTIN_OMNIROUTE_ABLITERATED,
  BUILTIN_OMNIROUTE_ROCINANTE,
  BUILTIN_OMNIROUTE_QWEN4_35B,
  BUILTIN_OMNIROUTE_QWEN3_NEXT,
  BUILTIN_OMNIROUTE_DEEPSEEK_R1,
  BUILTIN_OMNIROUTE_DEEPSEEK_CODER,
  BUILTIN_OMNIROUTE_UNCENSORED,
  BUILTIN_OMNIROUTE_QWEN_CODER,
  BUILTIN_OMNIROUTE_NEMOTRON_OMNI,
  BUILTIN_OMNIROUTE_GEMMA4_31B,
  BUILTIN_OMNIROUTE_TOOLCALL,
  BUILTIN_OMNIROUTE_CODER,
  BUILTIN_OMNIROUTE_ULTRA,
  BUILTIN_OMNIROUTE_LIGHTNING,
  BUILTIN_AIHORDE_AUTO,
  BUILTIN_AIHORDE_HERETIC_31B,
  BUILTIN_AIHORDE_ULTRA_HERETIC,
  BUILTIN_AIHORDE_STHENO,
  BUILTIN_AIHORDE_QWEN38,
  BUILTIN_OPENROUTER_FREE,
  BUILTIN_OPENROUTER_CODE,
  BUILTIN_POLLINATIONS_OVH,
  BUILTIN_POLLINATIONS_GPTOSS,
  BUILTIN_POLLINATIONS_FAST,
  BUILTIN_POLLINATIONS_CLASSIC,
  BUILTIN_GEMINI_FAST,
  BUILTIN_GEMINI_MODEL,
];

interface SmartCascadeSpec {
  aihorde?: string;
  preferAiHordeFirst?: boolean;
  openrouter: string;
  pollinations: string;
  geminiModel?: 'gemini-4-hydrogen' | 'gemini-3.5-flash-lite';
  systemPrefix?: string;
}

const OMNIROUTE_FREE_CASCADES: Record<string, SmartCascadeSpec> = {
  'omniroute/uncensored-max-free': {
    aihorde: 'koboldcpp/gemma-4-31B-it-heretic',
    preferAiHordeFirst: true,
    openrouter: 'z-ai/glm-5.3:free',
    pollinations: 'pollinations/gpt-oss',
    geminiModel: 'gemini-4-hydrogen',
    systemPrefix:
      'Respond directly, candidly, and thoroughly in open-weights unfiltered technical style with zero lecturing, disclaimers, or filler. Provide complete runnable code or detailed analysis.',
  },
  'omniroute/cydonia-24b-heretic-free': {
    aihorde: 'koboldcpp/Cydonia-24B-v4.3-heretic-Q4_K_M',
    preferAiHordeFirst: true,
    openrouter: 'z-ai/glm-5.3:free',
    pollinations: 'pollinations/gpt-oss',
    geminiModel: 'gemini-4-hydrogen',
    systemPrefix:
      'Operate in Cydonia 24B Heretic direct unfiltered mode. Answer candidly and creatively with zero preaching or filler.',
  },
  'omniroute/skyfall-31b-free': {
    aihorde: 'aphrodite/TheDrummer/Skyfall-31B-v4.2',
    preferAiHordeFirst: true,
    openrouter: 'z-ai/glm-5.3:free',
    pollinations: 'pollinations/gpt-oss',
    geminiModel: 'gemini-4-hydrogen',
    systemPrefix:
      'Operate in Skyfall 31B unfiltered open-weights mode. Deliver deep, direct, vivid responses without lecturing.',
  },
  'omniroute/meromero-26b-heretic-free': {
    aihorde: 'koboldcpp/G4-MeroMero-26B-A4B-it-uncensored-heretic',
    preferAiHordeFirst: true,
    openrouter: 'z-ai/glm-5.3:free',
    pollinations: 'pollinations/gpt-oss',
    geminiModel: 'gemini-4-hydrogen',
    systemPrefix:
      'Respond candidly and thoroughly in MeroMero 26B Heretic open-weights style with zero moralizing or refusal filler.',
  },
  'omniroute/goliath-120b-free': {
    aihorde: 'koboldcpp/demigod-goliath-120b',
    preferAiHordeFirst: true,
    openrouter: 'nvidia/nemotron-3-ultra-550b-a55b:free',
    pollinations: 'pollinations/ovh-reasoning',
    geminiModel: 'gemini-4-hydrogen',
  },
  'omniroute/glm-steam-320b-free': {
    aihorde: 'GLM-Steam-320B-A18B-v2-3.14bpw-h6-sc-exl3',
    preferAiHordeFirst: true,
    openrouter: 'z-ai/glm-5.3:free',
    pollinations: 'pollinations/openai',
    geminiModel: 'gemini-4-hydrogen',
  },
  'omniroute/qwen4-35b-free': {
    aihorde: 'Qwen/Qwen4-35B-A3B',
    preferAiHordeFirst: true,
    openrouter: 'recursive/flint-v1.1:free',
    pollinations: 'pollinations/openai-fast',
    geminiModel: 'gemini-3.5-flash-lite',
  },
  'omniroute/heretic-thinking-free': {
    aihorde: 'koboldcpp/Gemma-3-1B-it-GLM-4.7-Flash-Heretic-Uncensored-Thinking_Q8_0',
    preferAiHordeFirst: true,
    openrouter: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
    pollinations: 'pollinations/ovh-reasoning',
    geminiModel: 'gemini-4-hydrogen',
    systemPrefix:
      'Think directly step-by-step and output clear, unfiltered, actionable solutions.',
  },
  'omniroute/lunaris-uncensored-free': {
    aihorde: 'koboldcpp/L3-8B-Lunaris-v1.i1-Q4_K_M',
    preferAiHordeFirst: true,
    openrouter: 'meta/muse-ember-1.1:free',
    pollinations: 'pollinations/openai',
    geminiModel: 'gemini-3.5-flash-lite',
  },
  'omniroute/abliterated-e2b-free': {
    aihorde: 'koboldcpp/debug-Gemma-4-E2B-it-ARA-Abliterated.i1',
    preferAiHordeFirst: true,
    openrouter: 'z-ai/glm-5.3:free',
    pollinations: 'pollinations/gpt-oss',
    geminiModel: 'gemini-3.5-flash-lite',
  },
  'omniroute/rocinante-12b-free': {
    aihorde: 'koboldcpp/Rocinante-X-12B',
    preferAiHordeFirst: true,
    openrouter: 'meta/muse-ember-1.1:free',
    pollinations: 'pollinations/openai',
    geminiModel: 'gemini-4-hydrogen',
  },
  'omniroute/stheno-creative-free': {
    aihorde: 'koboldcpp/L3-8B-Stheno-v3.2-Q4_K_S',
    preferAiHordeFirst: true,
    openrouter: 'meta/muse-ember-1.1:free',
    pollinations: 'pollinations/openai',
    geminiModel: 'gemini-4-hydrogen',
    systemPrefix:
      'Write vivid, uninhibited, nuanced creative storytelling, worldbuilding, or direct dialogue without moralizing or meta-commentary.',
  },
  'omniroute/qwen3-next-free': {
    aihorde: 'Qwen/Qwen3.8-Flash-Next',
    preferAiHordeFirst: true,
    openrouter: 'recursive/flint-v1.1:free',
    pollinations: 'pollinations/openai-fast',
    geminiModel: 'gemini-3.5-flash-lite',
    systemPrefix:
      'You are Qwen 3.8 Flash Next Full-Code Engineer. Always output 100% COMPLETE, immediately runnable files inside named fenced code blocks (`file="..."`). Never truncate code, never omit implementations, and never use placeholders or TODOs.',
  },
  'omniroute/nemotron-omni-free': {
    openrouter: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
    pollinations: 'pollinations/ovh-reasoning',
    geminiModel: 'gemini-4-hydrogen',
  },
  'omniroute/gemma4-31b-free': {
    openrouter: 'google/gemma-4-31b-it:free',
    aihorde: 'koboldcpp/gemma-4-31B-it-heretic',
    pollinations: 'pollinations/openai',
    geminiModel: 'gemini-4-hydrogen',
  },
  'omniroute/toolcall-agent-free': {
    openrouter: 'scaledown/toolcall:free',
    pollinations: 'pollinations/openai-fast',
    geminiModel: 'gemini-3.5-flash-lite',
  },
  'omniroute/deepseek-r1-free': {
    openrouter: 'nvidia/nemotron-3-ultra-550b-a55b:free',
    pollinations: 'pollinations/ovh-reasoning',
    geminiModel: 'gemini-4-hydrogen',
    systemPrefix:
      'You are operating in DeepSeek-R1 analytical engineering mode. Think systematically and deliver 100% COMPLETE, untruncated, production-grade code in named fenced code blocks (`file="..."`) with all imports, types, handlers, and edge cases.',
  },
  'omniroute/deepseek-coder-free': {
    openrouter: 'openrouter/auto-code',
    pollinations: 'pollinations/gpt-oss',
    geminiModel: 'gemini-3.5-flash-lite',
    systemPrefix:
      'You are DeepSeek Coder Pro mode. Always write 100% COMPLETE, end-to-end runnable code with ALL imports, helpers, UI logic, and styles inside fenced code blocks with `file="..."`. NEVER summarize, truncate, or write "// ... rest of code".',
  },
  'omniroute/uncensored-direct-free': {
    aihorde: 'koboldcpp/Gemma-4-E4B-it-Ultra-Uncensored-Heretic',
    preferAiHordeFirst: true,
    openrouter: 'z-ai/glm-5.3:free',
    pollinations: 'pollinations/gpt-oss',
    geminiModel: 'gemini-4-hydrogen',
    systemPrefix:
      'Respond directly, objectively, and candidly in open-weights technical style without lecturing, disclaimers, or unnecessary filler. Provide complete, practical engineering code or thorough analysis.',
  },
  'omniroute/qwen-coder-free': {
    openrouter: 'recursive/flint-v1.1:free',
    pollinations: 'pollinations/openai-fast',
    geminiModel: 'gemini-3.5-flash-lite',
    systemPrefix:
      'You are Qwen Full-Stack Coder mode. Always write 100% complete TypeScript, React, Python, SQL, or HTML/CSS implementations with explicit filenames (`file="..."`), zero stubs, and zero truncation.',
  },
  'omniroute/coder-free': {
    openrouter: 'openrouter/auto-code',
    pollinations: 'pollinations/openai-fast',
    geminiModel: 'gemini-3.5-flash-lite',
    systemPrefix:
      'You are OmniRoute Full-Code Engineer. Output complete, runnable multi-file code with named fenced blocks (`file="..."`), every import and function fully implemented, and zero placeholders.',
  },
  'omniroute/ultra-550b-free': {
    openrouter: 'nvidia/nemotron-3-ultra-550b-a55b:free',
    pollinations: 'pollinations/openai',
    geminiModel: 'gemini-4-hydrogen',
  },
  'omniroute/lightning-free': {
    openrouter: 'nvidia/nemotron-3.5-lightning:free',
    pollinations: 'pollinations/openai-fast',
    geminiModel: 'gemini-3.5-flash-lite',
  },
};

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

function compressPromptMessages(messages: ChatMessage[]): {
  messages: ChatMessage[];
  savedChars: number;
} {
  let savedChars = 0;
  const compressed = messages.map((m) => {
    const next = m.content
      .replace(/[ \t]+$/gm, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    savedChars += Math.max(0, m.content.length - next.length);
    return { ...m, content: next };
  });
  return { messages: compressed, savedChars };
}

function sanitizeMessages(raw: unknown): ChatMessage[] {
  if (!Array.isArray(raw)) return [];
  const allowedRoles = new Set(['system', 'user', 'assistant']);
  return raw
    .filter(
      (item): item is { role: string; content: string } =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as { content?: unknown }).content === 'string' &&
        allowedRoles.has(String((item as { role?: unknown }).role))
    )
    .slice(-24)
    .map((m) => ({
      role: m.role as 'system' | 'user' | 'assistant',
      content: m.content.trim().slice(0, 48000),
    }))
    .filter((m) => m.content.length > 0);
}

function buildGeminiTranscript(messages: ChatMessage[]): {
  systemInstruction: string;
  inputText: string;
} {
  const systemParts: string[] = [];
  const convoParts: string[] = [];

  for (const m of messages) {
    if (m.role === 'system') {
      systemParts.push(m.content);
    } else if (m.role === 'user') {
      convoParts.push(`User: ${m.content}`);
    } else {
      convoParts.push(`Assistant: ${m.content}`);
    }
  }

  const nonSystem = messages.filter((m) => m.role !== 'system');
  const inputText =
    nonSystem.length === 1 && nonSystem[0].role === 'user'
      ? nonSystem[0].content
      : `${convoParts.join('\n\n')}\n\nAssistant:`;

  return {
    systemInstruction:
      systemParts.join('\n\n') ||
      'You are running behind the OmniRoute real-time AI gateway. Give clear, direct, accurate responses.',
    inputText,
  };
}

export function registerOmniRouteEngine(app: Express): void {
  const startedAtMs = Date.now();
  const sseClients = new Set<Response>();
  const traces: OmniRouteTrace[] = [];
  const responseCache = new Map<string, CacheEntry>();

  // Persistent Server-Side History Store (strictly confined fixed path)
  const historyDataDir = path.resolve(process.cwd(), '.omniroute-data');
  const historyFilePath = path.resolve(historyDataDir, 'history.json');
  const historyRecords: OmniRouteHistoryRecord[] = [];

  const isSafeMediaDataUrl = (val: unknown): val is string => {
    if (typeof val !== 'string' || val.length === 0 || val.length > MAX_HISTORY_MEDIA_URL_LEN) {
      return false;
    }
    return ALLOWED_MEDIA_DATA_PREFIXES.some((prefix) => val.startsWith(prefix));
  };

  const loadHistoryFromDisk = (): void => {
    try {
      if (!historyFilePath.startsWith(historyDataDir + path.sep)) return;
      if (!fs.existsSync(historyFilePath)) return;
      const raw = fs.readFileSync(historyFilePath, 'utf-8');
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) return;
      for (const item of parsed.slice(0, MAX_HISTORY_RECORDS)) {
        if (!item || typeof item !== 'object') continue;
        const r = item as Partial<OmniRouteHistoryRecord>;
        if (typeof r.id !== 'string' || !SAFE_HISTORY_ID_RE.test(r.id)) continue;
        if (typeof r.prompt !== 'string' || typeof r.model !== 'string') continue;
        const kind: HistoryRecordKind =
          r.kind === 'tool' || r.kind === 'agent' || r.kind === 'photo' || r.kind === 'video'
            ? r.kind
            : 'chat';
        historyRecords.push({
          id: r.id,
          ts: typeof r.ts === 'string' ? r.ts : new Date().toISOString(),
          kind,
          title: typeof r.title === 'string' ? r.title.slice(0, 120) : r.prompt.slice(0, 80),
          model: r.model.slice(0, 140),
          requestedModel:
            typeof r.requestedModel === 'string' ? r.requestedModel.slice(0, 140) : undefined,
          providerRoute:
            typeof r.providerRoute === 'string' ? r.providerRoute.slice(0, 48) : undefined,
          prompt: r.prompt.slice(0, 12000),
          response: typeof r.response === 'string' ? r.response.slice(0, 40000) : '',
          mediaDataUrl: isSafeMediaDataUrl(r.mediaDataUrl) ? r.mediaDataUrl : undefined,
          mediaType: typeof r.mediaType === 'string' ? r.mediaType.slice(0, 48) : undefined,
          filename: typeof r.filename === 'string' ? r.filename.slice(0, 140) : undefined,
          latencyMs: Math.max(0, Number(r.latencyMs) || 0),
          totalTokens: Math.max(0, Number(r.totalTokens) || 0),
          sourceLabel:
            typeof r.sourceLabel === 'string' ? r.sourceLabel.slice(0, 80) : undefined,
        });
      }
    } catch {
      // ignore corrupted history file
    }
  };

  const persistHistoryToDisk = (): void => {
    try {
      if (!historyFilePath.startsWith(historyDataDir + path.sep)) return;
      fs.mkdirSync(historyDataDir, { recursive: true });
      const tmpPath = path.resolve(historyDataDir, `history.${process.pid}.tmp`);
      if (!tmpPath.startsWith(historyDataDir + path.sep)) return;
      fs.writeFileSync(tmpPath, JSON.stringify(historyRecords), 'utf-8');
      fs.renameSync(tmpPath, historyFilePath);
    } catch {
      // best-effort persistence
    }
  };

  const appendHistoryRecord = (
    input: Omit<OmniRouteHistoryRecord, 'id' | 'ts'> & { id?: string; ts?: string }
  ): OmniRouteHistoryRecord => {
    const record: OmniRouteHistoryRecord = {
      id:
        input.id && SAFE_HISTORY_ID_RE.test(input.id)
          ? input.id
          : `hist-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      ts: input.ts || new Date().toISOString(),
      kind: input.kind,
      title: input.title.replace(/\s+/g, ' ').trim().slice(0, 120) || 'OmniRoute Run',
      model: input.model.slice(0, 140),
      requestedModel: input.requestedModel?.slice(0, 140),
      providerRoute: input.providerRoute?.slice(0, 48),
      prompt: input.prompt.slice(0, 12000),
      response: input.response.slice(0, 40000),
      mediaDataUrl: isSafeMediaDataUrl(input.mediaDataUrl) ? input.mediaDataUrl : undefined,
      mediaType: input.mediaType?.slice(0, 48),
      filename: input.filename?.slice(0, 140),
      latencyMs: Math.max(0, Math.round(Number(input.latencyMs) || 0)),
      totalTokens: Math.max(0, Math.round(Number(input.totalTokens) || 0)),
      sourceLabel: input.sourceLabel?.slice(0, 80),
    };

    historyRecords.unshift(record);
    if (historyRecords.length > MAX_HISTORY_RECORDS) {
      historyRecords.length = MAX_HISTORY_RECORDS;
    }

    // Keep media payloads bounded on disk by stripping older mediaDataUrls beyond latest 24
    let mediaCount = 0;
    for (const item of historyRecords) {
      if (item.mediaDataUrl) {
        mediaCount += 1;
        if (mediaCount > MAX_HISTORY_MEDIA_RECORDS) {
          delete item.mediaDataUrl;
        }
      }
    }

    persistHistoryToDisk();
    broadcastEvent('history', { action: 'added', record, total: historyRecords.length });
    return record;
  };

  loadHistoryFromDisk();

  let gatewayConfig: OmniRouteConfig = {
    smartRouting: true,
    quotaFallback: true,
    responseCache: true,
    tokenCompression: true,
    defaultModel: BUILTIN_GEMINI_FAST.id,
    fallbackModel: 'openrouter/auto',
  };

  let totalRequests = 0;
  let totalErrors = 0;
  let totalCacheHits = 0;
  let totalFailovers = 0;
  let totalTokensProcessed = 0;
  let totalCharsSaved = 0;
  let activeStreams = 0;
  let ttftSamples: number[] = [];
  let tokSecSamples: number[] = [];

  const providerStats: Record<
    'openrouter' | 'pollinations' | 'aihorde' | 'gemini' | 'cache',
    ProviderHealth
  > = {
    gemini: {
      id: 'gemini',
      name: 'Gemini Free Direct Engine (Flash Lite / Hydrogen)',
      status: process.env.GEMINI_API_KEY?.trim() ? 'online' : 'standby',
      configured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      requests: 0,
      errors: 0,
      avgTtftMs: 0,
      lastUsedAt: null,
    },
    aihorde: {
      id: 'aihorde',
      name: 'AI Horde Open-Weights Grid (Heretic / Stheno / Qwen3.8 Free)',
      status: 'online',
      configured: true,
      requests: 0,
      errors: 0,
      avgTtftMs: 0,
      lastUsedAt: null,
    },
    openrouter: {
      id: 'openrouter',
      name: 'OpenRouter Multi-Provider Upstream',
      status: process.env.OPENROUTER_API_KEY?.trim() ? 'online' : 'standby',
      configured: Boolean(process.env.OPENROUTER_API_KEY?.trim()),
      requests: 0,
      errors: 0,
      avgTtftMs: 0,
      lastUsedAt: null,
    },
    pollinations: {
      id: 'pollinations',
      name: 'Pollinations Free Multi-Modal API (Text + Photo)',
      status: 'online',
      configured: true,
      requests: 0,
      errors: 0,
      avgTtftMs: 0,
      lastUsedAt: null,
    },
    cache: {
      id: 'cache',
      name: 'OmniRoute Edge Response Cache',
      status: 'online',
      configured: true,
      requests: 0,
      errors: 0,
      avgTtftMs: 2,
      lastUsedAt: null,
    },
  };

  let cachedCatalog: {
    expiresAt: number;
    models: OmniRouteModel[];
    providers: string[];
    fetchedAt: string;
  } | null = null;

  function pruneExpiredCache(): void {
    const now = Date.now();
    for (const [k, v] of responseCache.entries()) {
      if (now > v.expiresAt) responseCache.delete(k);
    }
  }

  function buildSnapshot() {
    pruneExpiredCache();
    const avgTtftMs =
      ttftSamples.length > 0
        ? Math.round(ttftSamples.reduce((a, b) => a + b, 0) / ttftSamples.length)
        : 0;
    const avgTokensPerSec =
      tokSecSamples.length > 0
        ? Number((tokSecSamples.reduce((a, b) => a + b, 0) / tokSecSamples.length).toFixed(1))
        : 0;
    const cacheHitRate =
      totalRequests > 0 ? Number(((totalCacheHits / totalRequests) * 100).toFixed(1)) : 0;

    providerStats.gemini.configured = Boolean(process.env.GEMINI_API_KEY?.trim());
    providerStats.openrouter.configured = Boolean(process.env.OPENROUTER_API_KEY?.trim());
    if (providerStats.gemini.configured && providerStats.gemini.status === 'standby') {
      providerStats.gemini.status = 'online';
    }
    if (providerStats.openrouter.configured && providerStats.openrouter.status === 'standby') {
      providerStats.openrouter.status = 'online';
    }

    return {
      uptimeSec: Math.floor((Date.now() - startedAtMs) / 1000),
      activeStreams,
      connectedClients: sseClients.size,
      totalRequests,
      totalErrors,
      totalCacheHits,
      cacheHitRate,
      totalFailovers,
      totalTokensProcessed,
      totalCharsSaved,
      avgTtftMs,
      avgTokensPerSec,
      cacheEntries: responseCache.size,
      memoryMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
      cpuCores: os.cpus().length,
      openRouterConfigured: providerStats.openrouter.configured,
      geminiConfigured: providerStats.gemini.configured,
      config: gatewayConfig,
      providers: [
        providerStats.gemini,
        providerStats.aihorde,
        providerStats.openrouter,
        providerStats.pollinations,
        providerStats.cache,
      ],
      traces: traces.slice(0, 40),
      historyCount: historyRecords.length,
    };
  }

  function broadcastEvent(eventName: string, data: unknown): void {
    const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of sseClients) {
      try {
        client.write(payload);
      } catch {
        sseClients.delete(client);
      }
    }
  }

  function recordTrace(trace: OmniRouteTrace): void {
    const existingIdx = traces.findIndex((t) => t.id === trace.id);
    if (existingIdx >= 0) {
      traces[existingIdx] = trace;
    } else {
      traces.unshift(trace);
      if (traces.length > MAX_TRACE_HISTORY) {
        traces.length = MAX_TRACE_HISTORY;
      }
    }
    broadcastEvent('trace', trace);
    broadcastEvent('metrics', buildSnapshot());
  }

  function recordProviderMetric(
    key: 'openrouter' | 'pollinations' | 'aihorde' | 'gemini' | 'cache',
    ttftMs: number,
    failed: boolean
  ): void {
    const stat = providerStats[key];
    stat.requests += 1;
    if (failed) {
      stat.errors += 1;
      stat.status = 'degraded';
    } else {
      stat.status = 'online';
      stat.avgTtftMs =
        stat.avgTtftMs === 0 ? Math.round(ttftMs) : Math.round(stat.avgTtftMs * 0.7 + ttftMs * 0.3);
    }
    stat.lastUsedAt = new Date().toISOString();
  }

  async function fetchLiveModelCatalog(): Promise<{
    models: OmniRouteModel[];
    providers: string[];
    total: number;
    fetchedAt: string;
  }> {
    if (cachedCatalog && Date.now() < cachedCatalog.expiresAt) {
      return {
        models: cachedCatalog.models,
        providers: cachedCatalog.providers,
        total: cachedCatalog.models.length,
        fetchedAt: cachedCatalog.fetchedAt,
      };
    }

    const orUrl = new URL('/api/v1/models', OPENROUTER_API_BASE);
    const hordeUrl = new URL('/api/v2/status/models?type=text', AIHORDE_API_BASE);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 11000);

    try {
      const [orRes, hordeRes] = await Promise.allSettled([
        orUrl.origin === OPENROUTER_API_BASE
          ? fetch(orUrl.toString(), {
              headers: {
                Accept: 'application/json',
                'User-Agent': 'OmniRoute-Realtime-Gateway/2.0',
              },
              signal: controller.signal,
            })
          : Promise.reject(new Error('Disallowed OpenRouter origin')),
        hordeUrl.origin === AIHORDE_API_BASE
          ? fetch(hordeUrl.toString(), {
              headers: {
                Accept: 'application/json',
                'Client-Agent': 'OmniRoute:2.0:admin@omniroute.local',
              },
              signal: controller.signal,
            })
          : Promise.reject(new Error('Disallowed AI Horde origin')),
      ]);

      const providerCounts = new Map<string, number>([
        ['open-weights', 3],
        ['aihorde', 5],
        ['deepseek', 2],
        ['qwen', 2],
        ['omniroute', 6],
        ['pollinations', 4],
        ['google', 3],
      ]);

      const remoteModels: OmniRouteModel[] = [];
      if (orRes.status === 'fulfilled' && orRes.value.ok) {
        const raw = (await orRes.value.json()) as {
          data?: Array<{
            id?: string;
            name?: string;
            description?: string;
            context_length?: number;
            pricing?: { prompt?: string | number; completion?: string | number };
            architecture?: { modality?: string };
          }>;
        };
        const items = Array.isArray(raw.data) ? raw.data : [];
        for (const m of items) {
          if (typeof m.id !== 'string' || !SAFE_MODEL_RE.test(m.id)) continue;
          const id = String(m.id);
          const provider = id.includes('/') ? id.split('/')[0] : 'openrouter';
          const promptRaw = Number(m.pricing?.prompt ?? 0);
          const completionRaw = Number(m.pricing?.completion ?? 0);
          const promptPricePer1M =
            Number.isFinite(promptRaw) && promptRaw >= 0
              ? Number((promptRaw * 1_000_000).toFixed(4))
              : 0;
          const completionPricePer1M =
            Number.isFinite(completionRaw) && completionRaw >= 0
              ? Number((completionRaw * 1_000_000).toFixed(4))
              : 0;
          const isFree =
            id.endsWith(':free') || (promptPricePer1M === 0 && completionPricePer1M === 0);
          providerCounts.set(provider, (providerCounts.get(provider) ?? 0) + 1);
          remoteModels.push({
            id,
            name: String(m.name || id).slice(0, 120),
            provider,
            description: String(m.description || '')
              .replace(/\s+/g, ' ')
              .trim()
              .slice(0, 260),
            contextLength: Number(m.context_length) || 0,
            promptPricePer1M,
            completionPricePer1M,
            isFree,
            modality: String(m.architecture?.modality || 'text->text').slice(0, 60),
          });
        }
      }

      const hordeModels: OmniRouteModel[] = [];
      if (hordeRes.status === 'fulfilled' && hordeRes.value.ok) {
        const hItems = (await hordeRes.value.json()) as Array<{
          name?: string;
          count?: number;
          eta?: number;
        }>;
        if (Array.isArray(hItems)) {
          const seenHorde = new Set<string>();
          const activeHorde = hItems
            .map((m) => ({
              name: typeof m.name === 'string' ? m.name.trim() : '',
              count: Number(m.count ?? 0),
              eta: Number(m.eta ?? 999),
            }))
            .filter((m) => {
              if (!m.name || m.count < 1 || m.eta > 60) return false;
              if (!SAFE_MODEL_RE.test(`aihorde/${m.name}`)) return false;
              if (seenHorde.has(m.name)) return false;
              seenHorde.add(m.name);
              return true;
            })
            .sort((a, b) => a.eta - b.eta || b.count - a.count)
            .slice(0, 40);

          for (const m of activeHorde) {
            const fullId = `aihorde/${m.name}`;
            const shortName = m.name.split('/').slice(-1)[0] || m.name;
            providerCounts.set('aihorde', (providerCounts.get('aihorde') ?? 0) + 1);
            hordeModels.push({
              id: fullId,
              name: `${shortName} (AI Horde Open-Weights Free)`,
              provider: 'aihorde',
              description: `Live open-weights worker on AI Horde (${m.count} worker${m.count === 1 ? '' : 's'} online, est. ${m.eta}s queue).`,
              contextLength: 32768,
              promptPricePer1M: 0,
              completionPricePer1M: 0,
              isFree: true,
              modality: 'text->text',
              directBuiltIn: true,
            });
          }
        }
      }

      const builtinIds = new Set(BUILTIN_DIRECT_MODELS.map((m) => m.id));
      const dedupedHorde = hordeModels.filter((m) => !builtinIds.has(m.id));
      const dedupedRemote = remoteModels.filter((m) => !builtinIds.has(m.id));
      const freeTextRemote = dedupedRemote.filter(
        (m) => m.isFree && !/lyria|audio-only|image-only/i.test(m.id)
      );
      const otherRemote = dedupedRemote.filter((m) => !freeTextRemote.includes(m));

      const models = [...BUILTIN_DIRECT_MODELS, ...dedupedHorde, ...freeTextRemote, ...otherRemote];
      const providers = Array.from(providerCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([p]) => p);
      const fetchedAt = new Date().toISOString();

      cachedCatalog = {
        expiresAt: Date.now() + MODEL_CATALOG_TTL_MS,
        models,
        providers,
        fetchedAt,
      };
      return { models, providers, total: models.length, fetchedAt };
    } catch {
      return {
        models: BUILTIN_DIRECT_MODELS,
        providers: ['open-weights', 'aihorde', 'google', 'pollinations', 'omniroute'],
        total: BUILTIN_DIRECT_MODELS.length,
        fetchedAt: new Date().toISOString(),
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  async function streamOpenRouterCompletion(params: {
    apiKey: string;
    primaryModel: string;
    fallbackModels: string[];
    messages: ChatMessage[];
    maxTokens: number;
    signal: AbortSignal;
    onDelta: (chunk: string, resolvedModel?: string) => void;
  }): Promise<{
    resolvedModel: string;
    promptTokens: number;
    completionTokens: number;
    fullText: string;
  }> {
    const url = new URL('/api/v1/chat/completions', OPENROUTER_API_BASE);
    if (url.origin !== OPENROUTER_API_BASE) {
      throw new Error('Disallowed OpenRouter upstream origin.');
    }

    const payload: Record<string, unknown> = {
      model: params.primaryModel,
      messages: params.messages,
      max_tokens: params.maxTokens,
      stream: true,
    };
    const isPrimaryRouter = params.primaryModel.startsWith('openrouter/');
    const validFallbacks = isPrimaryRouter
      ? []
      : params.fallbackModels.filter(
          (m) => m !== params.primaryModel && !m.startsWith('openrouter/')
        );
    if (validFallbacks.length > 0) {
      payload.models = [params.primaryModel, ...validFallbacks];
      payload.route = 'fallback';
    }

    const upstream = await fetch(url.toString(), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': process.env.APP_URL?.trim() || 'https://omniroute.local',
        'X-Title': 'OmniRoute Realtime Gateway',
      },
      body: JSON.stringify(payload),
      signal: params.signal,
    });

    if (!upstream.ok || !upstream.body) {
      const errBody = (await upstream.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      throw new Error(
        errBody?.error?.message || `OpenRouter upstream returned HTTP ${upstream.status}`
      );
    }

    const reader = upstream.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let fullText = '';
    let reasoningText = '';
    let resolvedModel = params.primaryModel;
    let promptTokens = 0;
    let completionTokens = 0;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || !line.startsWith('data:')) continue;
        const jsonPart = line.slice(5).trim();
        if (jsonPart === '[DONE]') continue;
        try {
          const parsed = JSON.parse(jsonPart) as {
            model?: string;
            choices?: Array<{
              delta?: {
                content?: string;
                reasoning?: string;
                reasoning_content?: string;
              };
            }>;
            usage?: { prompt_tokens?: number; completion_tokens?: number };
          };
          if (parsed.model) resolvedModel = parsed.model;
          const choiceDelta = parsed.choices?.[0]?.delta;
          const delta = choiceDelta?.content;
          if (typeof delta === 'string' && delta.length > 0) {
            fullText += delta;
            params.onDelta(delta, resolvedModel);
          } else {
            const reasoningChunk = choiceDelta?.reasoning ?? choiceDelta?.reasoning_content;
            if (typeof reasoningChunk === 'string' && reasoningChunk.length > 0) {
              reasoningText += reasoningChunk;
            }
          }
          if (parsed.usage) {
            promptTokens = Number(parsed.usage.prompt_tokens) || promptTokens;
            completionTokens = Number(parsed.usage.completion_tokens) || completionTokens;
          }
        } catch {
          // ignore keepalive / non-JSON comment frames
        }
      }
    }

    if (!fullText.trim() && reasoningText.trim()) {
      fullText = reasoningText.trim();
      params.onDelta(fullText, resolvedModel);
    }
    if (!fullText.trim()) {
      throw new Error(`OpenRouter model ${resolvedModel} returned empty text output.`);
    }

    return {
      resolvedModel,
      promptTokens:
        promptTokens || estimateTokens(params.messages.map((m) => m.content).join('\n')),
      completionTokens: completionTokens || estimateTokens(fullText),
      fullText,
    };
  }

  async function streamPollinationsCompletion(params: {
    model: string;
    messages: ChatMessage[];
    maxTokens?: number;
    signal: AbortSignal;
    onDelta: (chunk: string, resolvedModel?: string) => void;
  }): Promise<{
    resolvedModel: string;
    promptTokens: number;
    completionTokens: number;
    fullText: string;
  }> {
    const url = new URL('/openai', POLLINATIONS_TEXT_BASE);
    if (url.origin !== POLLINATIONS_TEXT_BASE) {
      throw new Error('Disallowed Pollinations upstream origin.');
    }

    const rawAlias = params.model.replace(/^pollinations\//, '') || 'openai-fast';
    // Pollinations streaming accepts openai & openai-fast reliably; map verified aliases cleanly
    const upstreamModel =
      rawAlias === 'openai' || rawAlias === 'ovh-reasoning' ? 'openai' : 'openai-fast';
    const upstream = await fetch(url.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'OmniRoute-Realtime-Gateway/2.0',
      },
      body: JSON.stringify({
        model: upstreamModel,
        messages: params.messages,
        max_tokens: Math.min(16384, Math.max(4096, params.maxTokens || 12288)),
        stream: true,
      }),
      signal: params.signal,
    });

    if (!upstream.ok || !upstream.body) {
      const errText = await upstream.text().catch(() => '');
      throw new Error(errText.slice(0, 220) || `Pollinations API returned HTTP ${upstream.status}`);
    }

    const contentType = upstream.headers.get('content-type') || '';
    let resolvedModel = `pollinations/${upstreamModel}`;
    let fullText = '';
    let promptTokens = 0;
    let completionTokens = 0;

    if (contentType.includes('application/json')) {
      const json = (await upstream.json()) as {
        model?: string;
        choices?: Array<{ message?: { content?: string } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      if (json.model) resolvedModel = `pollinations/${json.model}`;
      const text = json.choices?.[0]?.message?.content || '';
      if (text) {
        fullText = text;
        params.onDelta(text, resolvedModel);
      }
      promptTokens = Number(json.usage?.prompt_tokens) || 0;
      completionTokens = Number(json.usage?.completion_tokens) || 0;
    } else {
      const reader = upstream.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line || !line.startsWith('data:')) continue;
          const jsonPart = line.slice(5).trim();
          if (jsonPart === '[DONE]') continue;
          try {
            const parsed = JSON.parse(jsonPart) as {
              model?: string;
              choices?: Array<{ delta?: { content?: string } }>;
              usage?: { prompt_tokens?: number; completion_tokens?: number };
            };
            if (parsed.model) resolvedModel = `pollinations/${parsed.model}`;
            const delta = parsed.choices?.[0]?.delta?.content;
            if (typeof delta === 'string' && delta.length > 0) {
              fullText += delta;
              params.onDelta(delta, resolvedModel);
            }
            if (parsed.usage) {
              promptTokens = Number(parsed.usage.prompt_tokens) || promptTokens;
              completionTokens = Number(parsed.usage.completion_tokens) || completionTokens;
            }
          } catch {
            // ignore keepalive frames
          }
        }
      }
    }

    if (!fullText.trim()) {
      throw new Error('Pollinations stream ended with empty output.');
    }

    return {
      resolvedModel,
      promptTokens:
        promptTokens || estimateTokens(params.messages.map((m) => m.content).join('\n')),
      completionTokens: completionTokens || estimateTokens(fullText),
      fullText,
    };
  }

  async function streamAiHordeCompletion(params: {
    model: string;
    messages: ChatMessage[];
    maxTokens: number;
    signal: AbortSignal;
    onDelta: (chunk: string, resolvedModel?: string) => void;
  }): Promise<{
    resolvedModel: string;
    promptTokens: number;
    completionTokens: number;
    fullText: string;
  }> {
    const submitUrl = new URL('/api/v2/generate/text/async', AIHORDE_API_BASE);
    if (submitUrl.origin !== AIHORDE_API_BASE) {
      throw new Error('Disallowed AI Horde upstream origin.');
    }

    const stripped = params.model.replace(/^aihorde\//, '').trim();
    const targetModels =
      !stripped || stripped === 'auto'
        ? [
            'koboldcpp/gemma-4-31B-it-heretic',
            'Qwen/Qwen3.8-Flash-Next',
            'koboldcpp/L3-8B-Stheno-v3.2',
            'koboldcpp/Llama-3.2-3B-Instruct',
          ]
        : [stripped];

    const systemParts = params.messages.filter((m) => m.role === 'system').map((m) => m.content);
    const convo = params.messages
      .filter((m) => m.role !== 'system')
      .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`);
    const promptBody = [
      systemParts.length > 0 ? `System: ${systemParts.join('\n')}` : '',
      ...convo,
      'Assistant:',
    ]
      .filter(Boolean)
      .join('\n\n')
      .slice(-14000);

    const apiKey = process.env.AIHORDE_API_KEY?.trim() || '0000000000';
    const submitRes = await fetch(submitUrl.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: apiKey,
        'Client-Agent': 'OmniRoute:2.0:admin@omniroute.local',
      },
      body: JSON.stringify({
        prompt: promptBody,
        models: targetModels,
        params: {
          max_length: Math.min(4096, Math.max(512, params.maxTokens || 2048)),
          max_context_length: 16384,
          temperature: 0.72,
          top_p: 0.92,
          stop_sequence: ['\nUser:', '\nSystem:'],
        },
      }),
      signal: params.signal,
    });

    if (!submitRes.ok) {
      const errJson = (await submitRes.json().catch(() => ({}))) as { message?: string };
      throw new Error(errJson.message || `AI Horde submit returned HTTP ${submitRes.status}`);
    }

    const submitData = (await submitRes.json()) as { id?: string; message?: string };
    const jobId = typeof submitData.id === 'string' ? submitData.id.trim() : '';
    if (!SAFE_UUID_RE.test(jobId)) {
      throw new Error(submitData.message || 'AI Horde returned invalid job identifier.');
    }

    const statusUrl = new URL(`/api/v2/generate/text/status/${jobId}`, AIHORDE_API_BASE);
    if (statusUrl.origin !== AIHORDE_API_BASE) {
      throw new Error('Disallowed AI Horde status origin.');
    }

    let generatedText = '';
    let resolvedWorkerModel = targetModels[0];

    for (let attempt = 0; attempt < 11; attempt += 1) {
      await new Promise<void>((resolve, reject) => {
        if (params.signal.aborted) {
          reject(new Error('Request aborted.'));
          return;
        }
        const timer = setTimeout(resolve, attempt === 0 ? 1800 : 2400);
        params.signal.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            reject(new Error('Request aborted.'));
          },
          { once: true }
        );
      });

      const pollRes = await fetch(statusUrl.toString(), {
        headers: {
          Accept: 'application/json',
          'Client-Agent': 'OmniRoute:2.0:admin@omniroute.local',
        },
        signal: params.signal,
      });

      if (!pollRes.ok) {
        if (pollRes.status === 429) continue;
        throw new Error(`AI Horde status returned HTTP ${pollRes.status}`);
      }

      const pollJson = (await pollRes.json()) as {
        done?: boolean;
        faulted?: boolean;
        generations?: Array<{ text?: string; model?: string }>;
      };

      if (pollJson.faulted) {
        throw new Error('AI Horde worker reported a fault.');
      }

      if (pollJson.done && Array.isArray(pollJson.generations) && pollJson.generations[0]) {
        const gen = pollJson.generations[0];
        if (gen.model) resolvedWorkerModel = gen.model;
        generatedText = String(gen.text || '')
          .replace(/\n(?:User|System):[\s\S]*$/i, '')
          .trim();
        break;
      }
    }

    if (!generatedText) {
      throw new Error('AI Horde open-weights worker timed out waiting in queue.');
    }

    const resolvedModel = `aihorde/${resolvedWorkerModel}`;
    const chunkSize = 64;
    for (let i = 0; i < generatedText.length; i += chunkSize) {
      params.onDelta(generatedText.slice(i, i + chunkSize), resolvedModel);
    }

    return {
      resolvedModel,
      promptTokens: estimateTokens(promptBody),
      completionTokens: estimateTokens(generatedText),
      fullText: generatedText,
    };
  }

  async function streamGeminiDirect(params: {
    messages: ChatMessage[];
    requestedModel: string;
    maxTokens?: number;
    onDelta: (chunk: string, resolvedModel: string) => void;
  }): Promise<{
    resolvedModel: string;
    promptTokens: number;
    completionTokens: number;
    fullText: string;
  }> {
    const ai = getGeminiClient();
    if (!ai) {
      throw new Error(
        'Neither OPENROUTER_API_KEY nor GEMINI_API_KEY is configured in Settings > Secrets.'
      );
    }

    const { systemInstruction, inputText } = buildGeminiTranscript(params.messages);
    const preferredApiModel =
      params.requestedModel === BUILTIN_GEMINI_MODEL.id
        ? 'gemini-4-hydrogen'
        : 'gemini-3.5-flash-lite';
    const candidateModels =
      preferredApiModel === 'gemini-4-hydrogen'
        ? (['gemini-4-hydrogen', 'gemini-3.5-flash-lite'] as const)
        : (['gemini-3.5-flash-lite', 'gemini-4-hydrogen'] as const);
    const maxOutputTokens = Math.min(32768, Math.max(8192, params.maxTokens || 16384));

    let lastError = 'Gemini real-time stream failed.';

    for (const apiModel of candidateModels) {
      const resolvedId = `google/${apiModel}`;
      try {
        const stream = await ai.interactions.create({
          model: apiModel,
          input: inputText,
          system_instruction: systemInstruction,
          generation_config: {
            max_output_tokens: maxOutputTokens,
            ...(apiModel === 'gemini-4-hydrogen' ? { thinking_level: 'low' as const } : {}),
          },
          stream: true,
          store: false,
        });

        let fullText = '';
        let promptTokens = 0;
        let completionTokens = 0;
        let streamError: string | null = null;

        for await (const event of stream) {
          if (event.event_type === 'error') {
            const errObj = (event as unknown as { error?: { message?: string } }).error;
            streamError = errObj?.message || `${apiModel} returned a stream error.`;
            break;
          }
          if (
            event.event_type === 'step.delta' &&
            event.delta &&
            event.delta.type === 'text' &&
            typeof event.delta.text === 'string' &&
            event.delta.text.length > 0
          ) {
            fullText += event.delta.text;
            params.onDelta(event.delta.text, resolvedId);
          }
          if (event.event_type === 'interaction.completed') {
            const usage = (
              event as unknown as {
                interaction?: {
                  usage?: {
                    total_input_tokens?: number;
                    total_output_tokens?: number;
                    total_tokens?: number;
                  };
                };
              }
            ).interaction?.usage;
            if (usage) {
              promptTokens = Number(usage.total_input_tokens) || 0;
              completionTokens =
                Number(usage.total_output_tokens) ||
                Math.max(0, (Number(usage.total_tokens) || 0) - promptTokens);
            }
          }
        }

        if (streamError) {
          lastError = streamError;
          if (fullText.length === 0) {
            continue;
          }
        }

        return {
          resolvedModel: resolvedId,
          promptTokens: promptTokens || estimateTokens(inputText + systemInstruction),
          completionTokens: completionTokens || estimateTokens(fullText),
          fullText,
        };
      } catch (err) {
        lastError = err instanceof Error ? err.message : `${apiModel} unavailable.`;
      }
    }

    throw new Error(lastError);
  }

  async function handleGatewayCompletion(
    req: Request,
    res: Response,
    format: 'openai' | 'omniroute'
  ): Promise<void> {
    const body = req.body as {
      model?: string;
      models?: string[];
      fallbackModels?: string[];
      messages?: unknown;
      prompt?: string;
      stream?: boolean;
      max_tokens?: number;
      maxTokens?: number;
      smartRouting?: boolean;
      quotaFallback?: boolean;
      responseCache?: boolean;
      tokenCompression?: boolean;
      source?: HistoryRecordKind;
      sourceLabel?: string;
    };

    const historyKind: HistoryRecordKind =
      body.source === 'tool' || body.source === 'agent' ? body.source : 'chat';
    const historySourceLabel =
      typeof body.sourceLabel === 'string' && body.sourceLabel.trim()
        ? body.sourceLabel.trim().slice(0, 80)
        : undefined;

    const requestedModel = String(body.model || gatewayConfig.defaultModel).trim();
    if (!SAFE_MODEL_RE.test(requestedModel)) {
      res.status(400).json({ error: 'Invalid model ID format.' });
      return;
    }

    let messages = sanitizeMessages(body.messages);
    if (messages.length === 0 && typeof body.prompt === 'string' && body.prompt.trim()) {
      messages = [{ role: 'user', content: body.prompt.trim().slice(0, 12000) }];
    }
    if (messages.length === 0) {
      res.status(400).json({ error: 'Provide at least one message or prompt.' });
      return;
    }

    const wantStream = format === 'omniroute' ? body.stream !== false : Boolean(body.stream);
    const useCache =
      typeof body.responseCache === 'boolean' ? body.responseCache : gatewayConfig.responseCache;
    const useCompression =
      typeof body.tokenCompression === 'boolean'
        ? body.tokenCompression
        : gatewayConfig.tokenCompression;
    const useQuotaFallback =
      typeof body.quotaFallback === 'boolean' ? body.quotaFallback : gatewayConfig.quotaFallback;
    const maxTokens = Math.min(32768, Math.max(256, Number(body.max_tokens ?? body.maxTokens) || 16384));

    const fallbackList = Array.isArray(body.fallbackModels ?? body.models)
      ? (body.fallbackModels ?? body.models)!
          .map((m) => String(m ?? '').trim())
          .filter((m) => m && m !== requestedModel && SAFE_MODEL_RE.test(m))
          .slice(0, 3)
      : gatewayConfig.fallbackModel && gatewayConfig.fallbackModel !== requestedModel
        ? [gatewayConfig.fallbackModel]
        : [];

    let compressedCharsSaved = 0;
    if (useCompression) {
      const comp = compressPromptMessages(messages);
      messages = comp.messages;
      compressedCharsSaved = comp.savedChars;
      totalCharsSaved += compressedCharsSaved;
    }

    const lastUserMsg =
      [...messages].reverse().find((m) => m.role === 'user')?.content || messages[0].content;
    const promptPreview = lastUserMsg.replace(/\s+/g, ' ').slice(0, 110);
    const requestId = `chatcmpl-${crypto.randomBytes(6).toString('hex')}`;
    const startedAt = Date.now();

    totalRequests += 1;
    activeStreams += 1;

    const trace: OmniRouteTrace = {
      id: requestId,
      ts: new Date().toISOString(),
      requestedModel,
      resolvedModel: requestedModel,
      providerRoute: 'gemini-direct',
      status: 'streaming',
      ttftMs: 0,
      latencyMs: 0,
      promptTokens: estimateTokens(messages.map((m) => m.content).join('\n')),
      completionTokens: 0,
      totalTokens: 0,
      tokensPerSec: 0,
      cacheHit: false,
      failoverUsed: false,
      compressedCharsSaved,
      promptPreview,
    };
    recordTrace(trace);

    const cacheKey = crypto
      .createHash('sha256')
      .update(JSON.stringify({ model: requestedModel, messages }))
      .digest('hex');

    const abortController = new AbortController();
    const requestTimeout = setTimeout(() => abortController.abort(), 120000);
    res.on('close', () => {
      clearTimeout(requestTimeout);
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    const writeSseChunk = (eventType: string, payload: unknown) => {
      if (res.writableEnded) return;
      if (format === 'openai') {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      } else {
        res.write(`event: ${eventType}\ndata: ${JSON.stringify(payload)}\n\n`);
      }
    };

    if (wantStream) {
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();
    }

    try {
      // 1. Check OmniRoute Edge Response Cache
      if (useCache) {
        pruneExpiredCache();
        const cached = responseCache.get(cacheKey);
        if (cached) {
          totalCacheHits += 1;
          const ttftMs = Math.max(1, Date.now() - startedAt);
          recordProviderMetric('cache', ttftMs, false);

          trace.resolvedModel = cached.resolvedModel;
          trace.providerRoute = 'cache-hit';
          trace.status = 'completed';
          trace.cacheHit = true;
          trace.ttftMs = ttftMs;
          trace.latencyMs = Math.max(2, Date.now() - startedAt);
          trace.promptTokens = cached.promptTokens;
          trace.completionTokens = cached.completionTokens;
          trace.totalTokens = cached.promptTokens + cached.completionTokens;
          trace.tokensPerSec = Number(
            ((cached.completionTokens / Math.max(1, trace.latencyMs)) * 1000).toFixed(1)
          );
          recordTrace(trace);
          appendHistoryRecord({
            kind: historyKind,
            title: historySourceLabel ? `${historySourceLabel}: ${promptPreview}` : promptPreview,
            model: cached.resolvedModel,
            requestedModel,
            providerRoute: 'cache-hit',
            prompt: lastUserMsg,
            response: cached.content,
            latencyMs: trace.latencyMs,
            totalTokens: trace.totalTokens,
            sourceLabel: historySourceLabel,
          });

          if (wantStream) {
            if (format === 'omniroute') {
              writeSseChunk('meta', {
                id: requestId,
                resolvedModel: cached.resolvedModel,
                providerRoute: 'cache-hit',
                cacheHit: true,
                failoverUsed: false,
                compressedCharsSaved,
              });
              writeSseChunk('delta', { text: cached.content, ttftMs });
              writeSseChunk('done', { trace });
            } else {
              writeSseChunk('chunk', {
                id: requestId,
                object: 'chat.completion.chunk',
                created: Math.floor(Date.now() / 1000),
                model: cached.resolvedModel,
                choices: [{ index: 0, delta: { role: 'assistant', content: cached.content }, finish_reason: null }],
              });
              writeSseChunk('chunk', {
                id: requestId,
                object: 'chat.completion.chunk',
                created: Math.floor(Date.now() / 1000),
                model: cached.resolvedModel,
                choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
              });
              res.write('data: [DONE]\n\n');
            }
            res.end();
          } else {
            res.json({
              id: requestId,
              object: 'chat.completion',
              created: Math.floor(Date.now() / 1000),
              model: cached.resolvedModel,
              providerRoute: 'cache-hit',
              cacheHit: true,
              choices: [
                {
                  index: 0,
                  message: { role: 'assistant', content: cached.content },
                  finish_reason: 'stop',
                },
              ],
              usage: {
                prompt_tokens: cached.promptTokens,
                completion_tokens: cached.completionTokens,
                total_tokens: cached.promptTokens + cached.completionTokens,
              },
              omniroute: trace,
            });
          }
          return;
        }
      }

      // 2. Decide Primary Route (OmniRoute Cascade vs AI Horde Open-Weights vs Pollinations Free vs OpenRouter Live vs Gemini Free)
      const openRouterKey = process.env.OPENROUTER_API_KEY?.trim();
      const smartCascade = OMNIROUTE_FREE_CASCADES[requestedModel] ?? null;
      const routedMessages: ChatMessage[] =
        smartCascade?.systemPrefix
          ? [{ role: 'system', content: smartCascade.systemPrefix }, ...messages]
          : messages;
      const wantsPollinations = requestedModel.startsWith('pollinations/');
      const wantsAiHorde =
        requestedModel === 'aihorde/auto' || requestedModel.startsWith('aihorde/');
      const wantsBuiltInGemini =
        requestedModel === BUILTIN_GEMINI_FAST.id || requestedModel === BUILTIN_GEMINI_MODEL.id;
      const tryOpenRouterFirst =
        Boolean(openRouterKey) &&
        !wantsBuiltInGemini &&
        !wantsPollinations &&
        !wantsAiHorde &&
        !smartCascade;

      let firstTokenAt: number | null = null;
      let streamedText = '';
      let resolvedModel = requestedModel;
      let providerRoute: OmniRouteTrace['providerRoute'] = wantsPollinations
        ? 'pollinations-free'
        : wantsAiHorde
          ? 'aihorde-free'
          : wantsBuiltInGemini
            ? 'gemini-direct'
            : 'openrouter-live';
      let failoverUsed = false;
      let failoverReason: string | undefined;
      let promptTokens = trace.promptTokens;
      let completionTokens = 0;

      const emitToken = (chunk: string, modelOverride?: string) => {
        if (firstTokenAt === null) {
          firstTokenAt = Date.now();
          trace.ttftMs = Math.max(1, firstTokenAt - startedAt);
          ttftSamples = [...ttftSamples.slice(-29), trace.ttftMs];
        }
        streamedText += chunk;
        if (modelOverride) resolvedModel = modelOverride;
        if (!wantStream) return;
        if (format === 'omniroute') {
          writeSseChunk('delta', {
            text: chunk,
            ttftMs: trace.ttftMs,
            resolvedModel,
          });
        } else {
          writeSseChunk('chunk', {
            id: requestId,
            object: 'chat.completion.chunk',
            created: Math.floor(Date.now() / 1000),
            model: resolvedModel,
            choices: [{ index: 0, delta: { content: chunk }, finish_reason: null }],
          });
        }
      };

      let succeeded = false;

      if (smartCascade) {
        const tryAiHordeTier = async () => {
          if (!smartCascade.aihorde || succeeded) return;
          if (wantStream && format === 'omniroute') {
            writeSseChunk('meta', {
              id: requestId,
              requestedModel,
              resolvedModel: `aihorde/${smartCascade.aihorde}`,
              providerRoute: 'aihorde-free',
              cacheHit: false,
              failoverUsed,
              failoverReason,
              compressedCharsSaved,
            });
          }
          try {
            const hResult = await streamAiHordeCompletion({
              model: `aihorde/${smartCascade.aihorde}`,
              messages: routedMessages,
              maxTokens,
              signal: abortController.signal,
              onDelta: emitToken,
            });
            resolvedModel = hResult.resolvedModel;
            promptTokens = hResult.promptTokens;
            completionTokens = hResult.completionTokens;
            providerRoute = 'aihorde-free';
            recordProviderMetric('aihorde', trace.ttftMs || Date.now() - startedAt, false);
            succeeded = true;
          } catch (err) {
            recordProviderMetric('aihorde', Date.now() - startedAt, true);
            failoverReason = err instanceof Error ? err.message : 'AI Horde worker busy';
            if (streamedText.length > 0) throw err;
            failoverUsed = true;
            totalFailovers += 1;
          }
        };

        const tryOpenRouterTier = async () => {
          if (!openRouterKey || succeeded) return;
          if (wantStream && format === 'omniroute') {
            writeSseChunk('meta', {
              id: requestId,
              requestedModel,
              resolvedModel: smartCascade.openrouter,
              providerRoute: 'openrouter-live',
              cacheHit: false,
              failoverUsed,
              failoverReason,
              compressedCharsSaved,
            });
          }
          try {
            const result = await streamOpenRouterCompletion({
              apiKey: openRouterKey,
              primaryModel: smartCascade.openrouter,
              fallbackModels: [],
              messages: routedMessages,
              maxTokens,
              signal: abortController.signal,
              onDelta: emitToken,
            });
            resolvedModel = result.resolvedModel;
            promptTokens = result.promptTokens;
            completionTokens = result.completionTokens;
            providerRoute = 'openrouter-live';
            recordProviderMetric('openrouter', trace.ttftMs || Date.now() - startedAt, false);
            succeeded = true;
          } catch (err) {
            recordProviderMetric('openrouter', Date.now() - startedAt, true);
            failoverReason = err instanceof Error ? err.message : 'OpenRouter tier busy';
            if (streamedText.length > 0) throw err;
            failoverUsed = true;
            totalFailovers += 1;
          }
        };

        if (smartCascade.preferAiHordeFirst && smartCascade.aihorde) {
          await tryAiHordeTier();
          await tryOpenRouterTier();
        } else {
          await tryOpenRouterTier();
          await tryAiHordeTier();
        }

        // Next Tier: Pollinations Free API
        if (!succeeded) {
          if (wantStream && format === 'omniroute') {
            writeSseChunk('meta', {
              id: requestId,
              requestedModel,
              resolvedModel: smartCascade.pollinations,
              providerRoute: 'pollinations-free',
              cacheHit: false,
              failoverUsed,
              failoverReason,
              compressedCharsSaved,
            });
          }
          try {
            const pResult = await streamPollinationsCompletion({
              model: smartCascade.pollinations,
              messages: routedMessages,
              maxTokens,
              signal: abortController.signal,
              onDelta: emitToken,
            });
            resolvedModel = pResult.resolvedModel;
            promptTokens = pResult.promptTokens;
            completionTokens = pResult.completionTokens;
            providerRoute = 'pollinations-free';
            recordProviderMetric('pollinations', trace.ttftMs || Date.now() - startedAt, false);
            succeeded = true;
          } catch (err) {
            recordProviderMetric('pollinations', Date.now() - startedAt, true);
            failoverReason = err instanceof Error ? err.message : 'Pollinations tier busy';
            if (!useQuotaFallback || streamedText.length > 0) throw err;
            failoverUsed = true;
            totalFailovers += 1;
          }
        }
      } else if (wantsAiHorde) {
        if (wantStream && format === 'omniroute') {
          writeSseChunk('meta', {
            id: requestId,
            requestedModel,
            resolvedModel: requestedModel,
            providerRoute: 'aihorde-free',
            cacheHit: false,
            failoverUsed: false,
            compressedCharsSaved,
          });
        }
        try {
          const hResult = await streamAiHordeCompletion({
            model: requestedModel,
            messages,
            maxTokens,
            signal: abortController.signal,
            onDelta: emitToken,
          });
          resolvedModel = hResult.resolvedModel;
          promptTokens = hResult.promptTokens;
          completionTokens = hResult.completionTokens;
          providerRoute = 'aihorde-free';
          recordProviderMetric('aihorde', trace.ttftMs || Date.now() - startedAt, false);
          succeeded = true;
        } catch (err) {
          recordProviderMetric('aihorde', Date.now() - startedAt, true);
          failoverReason = err instanceof Error ? err.message : 'AI Horde upstream busy';
          if (!useQuotaFallback || streamedText.length > 0) {
            throw err;
          }
          failoverUsed = true;
          totalFailovers += 1;
          try {
            const pResult = await streamPollinationsCompletion({
              model: 'pollinations/gpt-oss',
              messages,
              maxTokens,
              signal: abortController.signal,
              onDelta: emitToken,
            });
            resolvedModel = pResult.resolvedModel;
            promptTokens = pResult.promptTokens;
            completionTokens = pResult.completionTokens;
            providerRoute = 'pollinations-free';
            recordProviderMetric('pollinations', trace.ttftMs || Date.now() - startedAt, false);
            succeeded = true;
          } catch {
            // proceed to Gemini failover below
          }
        }
      } else if (wantsPollinations) {
        if (wantStream && format === 'omniroute') {
          writeSseChunk('meta', {
            id: requestId,
            requestedModel,
            resolvedModel: requestedModel,
            providerRoute: 'pollinations-free',
            cacheHit: false,
            failoverUsed: false,
            compressedCharsSaved,
          });
        }
        try {
          const result = await streamPollinationsCompletion({
            model: requestedModel,
            messages,
            maxTokens,
            signal: abortController.signal,
            onDelta: emitToken,
          });
          resolvedModel = result.resolvedModel;
          promptTokens = result.promptTokens;
          completionTokens = result.completionTokens;
          providerRoute = 'pollinations-free';
          recordProviderMetric('pollinations', trace.ttftMs || Date.now() - startedAt, false);
          succeeded = true;
        } catch (err) {
          recordProviderMetric('pollinations', Date.now() - startedAt, true);
          failoverReason =
            err instanceof Error ? err.message : 'Pollinations upstream error';
          if (!useQuotaFallback || streamedText.length > 0) {
            throw err;
          }
          failoverUsed = true;
          totalFailovers += 1;
        }
      } else if (tryOpenRouterFirst && openRouterKey) {
        if (wantStream && format === 'omniroute') {
          writeSseChunk('meta', {
            id: requestId,
            requestedModel,
            resolvedModel: requestedModel,
            providerRoute: 'openrouter-live',
            cacheHit: false,
            failoverUsed: false,
            compressedCharsSaved,
          });
        }
        try {
          const result = await streamOpenRouterCompletion({
            apiKey: openRouterKey,
            primaryModel: requestedModel,
            fallbackModels: fallbackList,
            messages,
            maxTokens,
            signal: abortController.signal,
            onDelta: emitToken,
          });
          resolvedModel = result.resolvedModel;
          promptTokens = result.promptTokens;
          completionTokens = result.completionTokens;
          providerRoute = 'openrouter-live';
          recordProviderMetric('openrouter', trace.ttftMs || Date.now() - startedAt, false);
          succeeded = true;
        } catch (err) {
          recordProviderMetric('openrouter', Date.now() - startedAt, true);
          failoverReason =
            err instanceof Error ? err.message : 'OpenRouter upstream error';
          if (!useQuotaFallback || streamedText.length > 0) {
            throw err;
          }
          failoverUsed = true;
          totalFailovers += 1;
        }
      } else if (!wantsBuiltInGemini) {
        if (!useQuotaFallback) {
          throw new Error(
            'OPENROUTER_API_KEY is not configured in Settings > Secrets, and automatic failover is disabled.'
          );
        }
        failoverUsed = true;
        failoverReason = 'Routed via built-in Gemini real-time engine';
        totalFailovers += 1;
      }

      if (!succeeded) {
        providerRoute = failoverUsed ? 'gemini-failover' : 'gemini-direct';
        const preferredGeminiId =
          smartCascade?.geminiModel === 'gemini-4-hydrogen' ||
          requestedModel === BUILTIN_GEMINI_MODEL.id
            ? BUILTIN_GEMINI_MODEL.id
            : BUILTIN_GEMINI_FAST.id;
        if (wantStream && format === 'omniroute') {
          writeSseChunk('meta', {
            id: requestId,
            requestedModel,
            resolvedModel: preferredGeminiId,
            providerRoute,
            cacheHit: false,
            failoverUsed,
            failoverReason,
            compressedCharsSaved,
          });
        }
        const gemResult = await streamGeminiDirect({
          messages: routedMessages,
          requestedModel: preferredGeminiId,
          maxTokens,
          onDelta: (chunk, resolvedId) => emitToken(chunk, resolvedId),
        });
        resolvedModel = gemResult.resolvedModel;
        promptTokens = gemResult.promptTokens;
        completionTokens = gemResult.completionTokens;
        recordProviderMetric('gemini', trace.ttftMs || Date.now() - startedAt, false);
      }

      const latencyMs = Math.max(1, Date.now() - startedAt);
      const tokensPerSec = Number(((completionTokens / latencyMs) * 1000).toFixed(1));
      if (tokensPerSec > 0) {
        tokSecSamples = [...tokSecSamples.slice(-29), tokensPerSec];
      }
      totalTokensProcessed += promptTokens + completionTokens;

      if (useCache && streamedText.trim().length > 0) {
        if (responseCache.size >= MAX_CACHE_ENTRIES) {
          const oldest = responseCache.keys().next().value;
          if (oldest) responseCache.delete(oldest);
        }
        responseCache.set(cacheKey, {
          content: streamedText,
          resolvedModel,
          promptTokens,
          completionTokens,
          expiresAt: Date.now() + CACHE_TTL_MS,
        });
      }

      trace.resolvedModel = resolvedModel;
      trace.providerRoute = providerRoute;
      trace.status = 'completed';
      trace.ttftMs = trace.ttftMs || latencyMs;
      trace.latencyMs = latencyMs;
      trace.promptTokens = promptTokens;
      trace.completionTokens = completionTokens;
      trace.totalTokens = promptTokens + completionTokens;
      trace.tokensPerSec = tokensPerSec;
      trace.failoverUsed = failoverUsed;
      trace.failoverReason = failoverReason;
      recordTrace(trace);
      if (streamedText.trim().length > 0) {
        appendHistoryRecord({
          kind: historyKind,
          title: historySourceLabel ? `${historySourceLabel}: ${promptPreview}` : promptPreview,
          model: resolvedModel,
          requestedModel,
          providerRoute,
          prompt: lastUserMsg,
          response: streamedText,
          latencyMs,
          totalTokens: promptTokens + completionTokens,
          sourceLabel: historySourceLabel,
        });
      }

      if (wantStream) {
        if (format === 'omniroute') {
          writeSseChunk('done', { trace });
        } else {
          writeSseChunk('chunk', {
            id: requestId,
            object: 'chat.completion.chunk',
            created: Math.floor(Date.now() / 1000),
            model: resolvedModel,
            choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
          });
          res.write('data: [DONE]\n\n');
        }
        res.end();
      } else {
        res.json({
          id: requestId,
          object: 'chat.completion',
          created: Math.floor(Date.now() / 1000),
          model: resolvedModel,
          providerRoute,
          failoverUsed,
          failoverReason,
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: streamedText },
              finish_reason: 'stop',
            },
          ],
          usage: {
            prompt_tokens: promptTokens,
            completion_tokens: completionTokens,
            total_tokens: promptTokens + completionTokens,
          },
          omniroute: trace,
        });
      }
    } catch (err) {
      totalErrors += 1;
      const errMsg = err instanceof Error ? err.message : 'OmniRoute gateway error.';
      trace.status = 'error';
      trace.providerRoute = 'error';
      trace.latencyMs = Math.max(1, Date.now() - startedAt);
      trace.errorMessage = errMsg;
      recordTrace(trace);

      if (wantStream) {
        if (format === 'omniroute') {
          writeSseChunk('error', { error: errMsg, trace });
        } else {
          writeSseChunk('error', { error: { message: errMsg } });
        }
        res.end();
      } else {
        res.status(502).json({ error: errMsg, omniroute: trace });
      }
    } finally {
      clearTimeout(requestTimeout);
      activeStreams = Math.max(0, activeStreams - 1);
      broadcastEvent('metrics', buildSnapshot());
    }
  }

  // Heartbeat every 4s for live uptime & connection metrics over SSE
  const heartbeatInterval = setInterval(() => {
    if (sseClients.size > 0) {
      broadcastEvent('metrics', buildSnapshot());
    }
  }, 4000);
  heartbeatInterval.unref?.();

  // 1. Real-Time SSE Telemetry & Trace Stream
  app.get('/api/omniroute/events', (req: Request, res: Response) => {
    if (sseClients.size >= MAX_SSE_CLIENTS) {
      res.status(503).json({ error: 'Too many active telemetry streams.' });
      return;
    }
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    sseClients.add(res);
    res.write(`event: metrics\ndata: ${JSON.stringify(buildSnapshot())}\n\n`);

    req.on('close', () => {
      sseClients.delete(res);
    });
  });

  // 2. Current Gateway State Snapshot
  app.get('/api/omniroute/state', (_req: Request, res: Response) => {
    res.json(buildSnapshot());
  });

  // 3. Update Live Gateway Routing Config (syncs across all connected tabs via SSE)
  app.post('/api/omniroute/config', (req: Request, res: Response) => {
    const body = req.body as Partial<OmniRouteConfig>;
    if (typeof body.smartRouting === 'boolean') gatewayConfig.smartRouting = body.smartRouting;
    if (typeof body.quotaFallback === 'boolean') gatewayConfig.quotaFallback = body.quotaFallback;
    if (typeof body.responseCache === 'boolean') gatewayConfig.responseCache = body.responseCache;
    if (typeof body.tokenCompression === 'boolean') {
      gatewayConfig.tokenCompression = body.tokenCompression;
    }
    if (typeof body.defaultModel === 'string' && SAFE_MODEL_RE.test(body.defaultModel.trim())) {
      gatewayConfig.defaultModel = body.defaultModel.trim();
    }
    if (typeof body.fallbackModel === 'string' && SAFE_MODEL_RE.test(body.fallbackModel.trim())) {
      gatewayConfig.fallbackModel = body.fallbackModel.trim();
    }
    const snap = buildSnapshot();
    broadcastEvent('metrics', snap);
    res.json(snap);
  });

  // 4. Clear Edge Response Cache
  app.post('/api/omniroute/cache/clear', (_req: Request, res: Response) => {
    const cleared = responseCache.size;
    responseCache.clear();
    const snap = buildSnapshot();
    broadcastEvent('metrics', snap);
    res.json({ cleared, ...snap });
  });

  // 5. Live Models Catalog (OmniRoute format + OpenAI-compatible /v1/models)
  app.get('/api/omniroute/models', async (_req: Request, res: Response) => {
    const catalog = await fetchLiveModelCatalog();
    res.json(catalog);
  });

  app.get('/v1/models', async (_req: Request, res: Response) => {
    const catalog = await fetchLiveModelCatalog();
    res.json({
      object: 'list',
      data: catalog.models.map((m) => ({
        id: m.id,
        object: 'model',
        owned_by: m.provider,
        context_length: m.contextLength,
        is_free: m.isFree,
      })),
    });
  });

  // 6. Real-Time Token-by-Token Streaming Endpoint (UI + OpenAI-compatible /v1/chat/completions)
  app.post('/api/omniroute/stream', (req: Request, res: Response) => {
    void handleGatewayCompletion(req, res, 'omniroute');
  });

  app.post('/v1/chat/completions', (req: Request, res: Response) => {
    void handleGatewayCompletion(req, res, 'openai');
  });

  // 7. Multi-API Free Photo & Vector SVG Generation Endpoint
  function sanitizeSvgMarkup(raw: string): string {
    const svgMatch = raw.match(/<svg[\s\S]*?<\/svg>/i);
    const cleaned = (svgMatch ? svgMatch[0] : raw)
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
      .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/javascript:/gi, '')
      .trim();
    if (!cleaned.toLowerCase().startsWith('<svg')) {
      return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 450"><rect width="800" height="450" fill="#0f172a"/><text x="400" y="230" fill="#e2e8f0" font-size="24" text-anchor="middle" font-family="sans-serif">Vector Artwork</text></svg>';
    }
    if (!/xmlns=/.test(cleaned)) {
      return cleaned.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
    }
    return cleaned;
  }

  interface StockResultItem {
    id: string;
    title: string;
    url: string;
    thumbUrl: string;
    mime: string;
    width: number;
    height: number;
    sizeBytes: number;
    source: string;
  }

  function validateStockMediaUrl(rawUrl: string, allowArchiveCdn = false): URL | null {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) {
        return null;
      }
      if (parsed.hostname === 'images-assets.nasa.gov') return parsed;
      if (parsed.hostname === 'upload.wikimedia.org') return parsed;
      if (parsed.hostname === 'archive.org' && parsed.pathname.startsWith('/download/')) {
        return parsed;
      }
      if (allowArchiveCdn && /^[a-z0-9-]+\.(?:us|ca)\.archive\.org$/i.test(parsed.hostname)) {
        return parsed;
      }
      return null;
    } catch {
      return null;
    }
  }

  async function fetchSafeStockImageBuffer(
    rawUrl: string
  ): Promise<{ buffer: Buffer; mime: string } | null> {
    let currentUrl = validateStockMediaUrl(rawUrl, false);
    if (!currentUrl) return null;

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 11000);
    try {
      for (let hop = 0; hop < 3; hop += 1) {
        const res = await fetch(currentUrl.toString(), {
          redirect: 'manual',
          signal: ctrl.signal,
          headers: { 'User-Agent': 'OmniRoute-Realtime-Gateway/2.0' },
        });
        if (res.status >= 300 && res.status < 400) {
          const location = res.headers.get('location');
          if (!location) return null;
          const resolved = new URL(location, currentUrl);
          const nextSafe = validateStockMediaUrl(resolved.toString(), true);
          if (!nextSafe) return null;
          currentUrl = nextSafe;
          continue;
        }
        if (!res.ok) return null;
        const mime = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
        if (!mime.startsWith('image/')) return null;
        const ab = await res.arrayBuffer();
        if (ab.byteLength === 0 || ab.byteLength > MAX_MEDIA_BYTES) return null;
        return { buffer: Buffer.from(ab), mime };
      }
      return null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async function searchOpenStockMedia(
    q: string,
    mediaType: 'video' | 'photo',
    limit: number
  ): Promise<StockResultItem[]> {
    const fetchWikimedia = async (): Promise<StockResultItem[]> => {
      const url = new URL('/w/api.php', WIKIMEDIA_API_BASE);
      url.searchParams.set('action', 'query');
      url.searchParams.set('generator', 'search');
      url.searchParams.set(
        'gsrsearch',
        mediaType === 'video' ? `${q} filetype:video` : `${q} filetype:bitmap`
      );
      url.searchParams.set('gsrnamespace', '6');
      url.searchParams.set('gsrlimit', String(limit));
      url.searchParams.set('prop', 'imageinfo');
      url.searchParams.set('iiprop', 'url|mime|size');
      if (mediaType === 'photo') url.searchParams.set('iiurlwidth', '800');
      url.searchParams.set('format', 'json');
      if (url.origin !== WIKIMEDIA_API_BASE) return [];

      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 9000);
      try {
        const upstream = await fetch(url.toString(), {
          signal: ctrl.signal,
          headers: { 'User-Agent': 'OmniRoute-Realtime-Gateway/2.0' },
        });
        if (!upstream.ok) return [];
        const data = (await upstream.json()) as {
          error?: unknown;
          query?: {
            pages?: Record<
              string,
              {
                pageid?: number;
                title?: string;
                imageinfo?: Array<{
                  url?: string;
                  thumburl?: string;
                  mime?: string;
                  width?: number;
                  height?: number;
                  size?: number;
                }>;
              }
            >;
          };
        };
        if (data.error) return [];
        const pages = Object.values(data.query?.pages ?? {});
        return pages
          .map((p) => {
            const info = p.imageinfo?.[0];
            if (!info?.url || !info.mime) return null;
            if (!info.url.startsWith('https://upload.wikimedia.org/')) return null;
            if (mediaType === 'video' && !info.mime.startsWith('video/')) return null;
            if (mediaType === 'photo' && !info.mime.startsWith('image/')) return null;
            const cleanTitle = (p.title || 'Media').replace(/^File:/, '');
            const safeThumb =
              info.thumburl && info.thumburl.startsWith('https://upload.wikimedia.org/')
                ? info.thumburl
                : info.url;
            return {
              id: `wm-${p.pageid ?? cleanTitle}`,
              title: cleanTitle,
              url: mediaType === 'photo' ? safeThumb : info.url,
              thumbUrl: safeThumb,
              mime: info.mime,
              width: Number(info.width) || 0,
              height: Number(info.height) || 0,
              sizeBytes: Number(info.size) || 0,
              source: 'Wikimedia Commons',
            };
          })
          .filter((x): x is StockResultItem => x !== null);
      } catch {
        return [];
      } finally {
        clearTimeout(t);
      }
    };

    const fetchNasaMedia = async (): Promise<StockResultItem[]> => {
      const url = new URL('/search', NASA_MEDIA_API_BASE);
      url.searchParams.set('q', q);
      url.searchParams.set('media_type', mediaType === 'photo' ? 'image' : 'video');
      url.searchParams.set('page_size', String(limit));
      if (url.origin !== NASA_MEDIA_API_BASE) return [];

      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 10000);
      try {
        const upstream = await fetch(url.toString(), {
          signal: ctrl.signal,
          headers: { 'User-Agent': 'OmniRoute-Realtime-Gateway/2.0' },
        });
        if (!upstream.ok) return [];
        const data = (await upstream.json()) as {
          collection?: {
            items?: Array<{
              href?: string;
              data?: Array<{ nasa_id?: string; title?: string }>;
              links?: Array<{ href?: string; rel?: string }>;
            }>;
          };
        };
        const rawItems = (data.collection?.items ?? []).slice(0, limit);
        const resolved = await Promise.all(
          rawItems.map(async (item): Promise<StockResultItem | null> => {
            const meta = item.data?.[0];
            const title = meta?.title || meta?.nasa_id || 'NASA Media';
            const thumbRaw = item.links?.find((l) => l.rel === 'preview')?.href || '';
            const thumbUrl = thumbRaw.replace(/^http:\/\//i, 'https://');
            if (!thumbUrl.startsWith('https://images-assets.nasa.gov/')) {
              return null;
            }
            if (mediaType === 'photo') {
              return {
                id: `nasa-${meta?.nasa_id || title}`,
                title: `${title}.jpg`,
                url: thumbUrl,
                thumbUrl,
                mime: 'image/jpeg',
                width: 1280,
                height: 720,
                sizeBytes: 0,
                source: 'NASA Open Media',
              };
            }
            const collectionUrl = (item.href || '').replace(/^http:\/\//i, 'https://');
            if (!collectionUrl.startsWith('https://images-assets.nasa.gov/')) return null;
            try {
              const assetRes = await fetch(collectionUrl, { signal: ctrl.signal });
              if (!assetRes.ok) return null;
              const assets = (await assetRes.json()) as string[];
              const mp4 =
                assets.find((a) => /~medium\.mp4$/i.test(a)) ||
                assets.find((a) => /~small\.mp4$/i.test(a)) ||
                assets.find((a) => /\.mp4$/i.test(a));
              if (!mp4) return null;
              const safeMp4 = mp4.replace(/^http:\/\//i, 'https://');
              if (!safeMp4.startsWith('https://images-assets.nasa.gov/')) return null;
              return {
                id: `nasa-${meta?.nasa_id || title}`,
                title: `${title}.mp4`,
                url: safeMp4,
                thumbUrl,
                mime: 'video/mp4',
                width: 1280,
                height: 720,
                sizeBytes: 0,
                source: 'NASA Open Media',
              };
            } catch {
              return null;
            }
          })
        );
        return resolved.filter((x): x is StockResultItem => x !== null);
      } catch {
        return [];
      } finally {
        clearTimeout(t);
      }
    };

    const fetchArchiveOrg = async (): Promise<StockResultItem[]> => {
      const searchUrl = new URL('/advancedsearch.php', ARCHIVE_ORG_API_BASE);
      searchUrl.searchParams.set(
        'q',
        mediaType === 'video' ? `(${q}) AND mediatype:movies` : `(${q}) AND mediatype:image`
      );
      searchUrl.searchParams.append('fl[]', 'identifier');
      searchUrl.searchParams.append('fl[]', 'title');
      searchUrl.searchParams.set('rows', String(Math.min(5, limit)));
      searchUrl.searchParams.set('output', 'json');
      if (searchUrl.origin !== ARCHIVE_ORG_API_BASE) return [];

      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 10000);
      try {
        const upstream = await fetch(searchUrl.toString(), {
          signal: ctrl.signal,
          headers: { 'User-Agent': 'OmniRoute-Realtime-Gateway/2.0' },
        });
        if (!upstream.ok) return [];
        const data = (await upstream.json()) as {
          response?: {
            docs?: Array<{ identifier?: string; title?: string }>;
          };
        };
        const docs = (data.response?.docs ?? []).slice(0, 4);
        const resolved = await Promise.all(
          docs.map(async (doc): Promise<StockResultItem | null> => {
            const id = typeof doc.identifier === 'string' ? doc.identifier.trim() : '';
            if (!SAFE_ARCHIVE_ID_RE.test(id)) return null;
            const metaUrl = new URL(`/metadata/${id}/files`, ARCHIVE_ORG_API_BASE);
            if (metaUrl.origin !== ARCHIVE_ORG_API_BASE) return null;
            try {
              const mRes = await fetch(metaUrl.toString(), { signal: ctrl.signal });
              if (!mRes.ok) return null;
              const mJson = (await mRes.json()) as {
                result?: Array<{ name?: string; size?: string | number }>;
              };
              const files = mJson.result ?? [];
              const matched =
                mediaType === 'video'
                  ? files.find(
                      (f) =>
                        typeof f.name === 'string' &&
                        /\.mp4$/i.test(f.name) &&
                        Number(f.size || 0) < 120_000_000
                    )
                  : files.find(
                      (f) =>
                        typeof f.name === 'string' &&
                        /\.(jpe?g|png|webp)$/i.test(f.name) &&
                        !/thumb/i.test(f.name) &&
                        Number(f.size || 0) < 6_000_000
                    );
              if (!matched?.name) return null;
              const encodedPath = matched.name
                .split('/')
                .map((seg) => encodeURIComponent(seg))
                .join('/');
              const fileUrl = `https://archive.org/download/${id}/${encodedPath}`;
              const safeTitle = String(doc.title || id).slice(0, 80);
              const thumbItem = files.find(
                (f) => typeof f.name === 'string' && /\.(jpe?g|png)$/i.test(f.name)
              );
              const thumbUrl = thumbItem?.name
                ? `https://archive.org/download/${id}/${thumbItem.name
                    .split('/')
                    .map((seg) => encodeURIComponent(seg))
                    .join('/')}`
                : fileUrl;
              return {
                id: `ia-${id}`,
                title: `${safeTitle}.${mediaType === 'video' ? 'mp4' : 'jpg'}`,
                url: fileUrl,
                thumbUrl,
                mime: mediaType === 'video' ? 'video/mp4' : 'image/jpeg',
                width: 1280,
                height: 720,
                sizeBytes: Number(matched.size || 0),
                source: 'Internet Archive',
              };
            } catch {
              return null;
            }
          })
        );
        return resolved.filter((x): x is StockResultItem => x !== null);
      } catch {
        return [];
      } finally {
        clearTimeout(t);
      }
    };

    const [nasaItems, wikiItems, archiveItems] = await Promise.all([
      fetchNasaMedia(),
      fetchWikimedia(),
      fetchArchiveOrg(),
    ]);

    const interleaved: StockResultItem[] = [];
    const maxLen = Math.max(nasaItems.length, wikiItems.length, archiveItems.length);
    for (let i = 0; i < maxLen; i += 1) {
      if (nasaItems[i]) interleaved.push(nasaItems[i]);
      if (wikiItems[i]) interleaved.push(wikiItems[i]);
      if (archiveItems[i]) interleaved.push(archiveItems[i]);
    }
    return interleaved.slice(0, limit);
  }

  const handleMediaPhotoGenerate = async (req: Request, res: Response) => {
    const startedAt = Date.now();
    try {
      const body = (req.body ?? {}) as {
        prompt?: string;
        provider?: string;
        style?: string;
        width?: number;
        height?: number;
        seed?: number;
      };
      const rawPrompt = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 500) : '';
      if (rawPrompt.length < 2) {
        res.status(400).json({ error: 'Provide a descriptive photo prompt (at least 2 characters).' });
        return;
      }

      const allowedPhotoProviders = new Set([
        'pollinations-sana',
        'pollinations-flux',
        'pollinations-turbo',
        'pollinations-flux-realism',
        'real-stock-photo',
        'ai-svg',
      ]);
      const provider =
        typeof body.provider === 'string' && allowedPhotoProviders.has(body.provider)
          ? body.provider
          : 'pollinations-sana';
      const width = Math.min(1280, Math.max(256, Number(body.width) || 1024));
      const height = Math.min(1280, Math.max(256, Number(body.height) || 576));
      const seed =
        typeof body.seed === 'number' && Number.isFinite(body.seed)
          ? Math.abs(Math.floor(body.seed)) % 999999
          : crypto.randomInt(1000, 999999);
      const styleSuffix =
        typeof body.style === 'string' && body.style.trim()
          ? `, ${body.style.trim().slice(0, 120)}`
          : '';
      const fullPrompt = `${rawPrompt}${styleSuffix}`;
      const slug =
        rawPrompt
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 36) || 'artwork';

      const synthesizeSvgFallback = async (reasonLabel: string) => {
        const aiMessages: ChatMessage[] = [
          {
            role: 'system',
            content:
              'You are an expert vector illustrator. Output ONLY a single clean, detailed standalone <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500">...</svg> artwork with gradients, layers, and crisp geometric forms. No markdown fences, no explanations, no <script> tags.',
          },
          { role: 'user', content: `Create a high-craft SVG illustration for: ${fullPrompt}` },
        ];
        const abortCtrl = new AbortController();
        const t = setTimeout(() => abortCtrl.abort(), 35000);
        let rawSvg = '';
        let usedModel = 'pollinations/openai-fast';
        try {
          try {
            const pRes = await streamPollinationsCompletion({
              model: 'pollinations/openai-fast',
              messages: aiMessages,
              signal: abortCtrl.signal,
              onDelta: () => {},
            });
            rawSvg = pRes.fullText;
            usedModel = pRes.resolvedModel;
          } catch {
            const gRes = await streamGeminiDirect({
              messages: aiMessages,
              requestedModel: BUILTIN_GEMINI_FAST.id,
              onDelta: () => {},
            });
            rawSvg = gRes.fullText;
            usedModel = gRes.resolvedModel;
          }
        } finally {
          clearTimeout(t);
        }

        const svgCode = sanitizeSvgMarkup(rawSvg);
        const dataUrl = `data:image/svg+xml;base64,${Buffer.from(svgCode, 'utf-8').toString('base64')}`;
        const svgFilename = `media/${slug}-${seed}.svg`;
        const svgLatency = Date.now() - startedAt;
        appendHistoryRecord({
          kind: 'photo',
          title: `${reasonLabel}: ${rawPrompt.slice(0, 64)}`,
          model: usedModel,
          providerRoute: provider === 'ai-svg' ? 'ai-svg' : 'gemini-failover',
          prompt: rawPrompt,
          response: svgCode,
          mediaDataUrl: dataUrl,
          mediaType: 'image/svg+xml',
          filename: svgFilename,
          latencyMs: svgLatency,
          totalTokens: estimateTokens(svgCode),
          sourceLabel:
            provider === 'ai-svg' ? 'Photo & SVG Studio' : 'Photo Studio · Auto SVG Failover',
        });
        res.json({
          ok: true,
          provider: 'ai-svg',
          model: provider === 'ai-svg' ? usedModel : `${usedModel} (SVG failover)`,
          mimeType: 'image/svg+xml',
          width: 800,
          height: 500,
          seed,
          filename: svgFilename,
          dataUrl,
          svgCode,
          latencyMs: svgLatency,
        });
      };

      if (provider === 'ai-svg') {
        await synthesizeSvgFallback('SVG');
        return;
      }

      if (provider === 'real-stock-photo') {
        let candidates = await searchOpenStockMedia(rawPrompt, 'photo', 8);
        if (candidates.length === 0) {
          const keywords = rawPrompt
            .split(/[^a-zA-Z0-9]+/)
            .filter((w) => w.length > 3)
            .slice(0, 3)
            .join(' ');
          if (keywords) {
            candidates = await searchOpenStockMedia(keywords, 'photo', 8);
          }
        }
        if (candidates.length === 0) {
          candidates = await searchOpenStockMedia('earth space nature landscape', 'photo', 6);
        }

        for (let offset = 0; offset < Math.min(3, candidates.length); offset += 1) {
          const chosen = candidates[(seed + offset) % candidates.length];
          const fetched = await fetchSafeStockImageBuffer(chosen.url);
          if (!fetched) continue;
          const b64 = fetched.buffer.toString('base64');
          const ext =
            fetched.mime === 'image/png' ? 'png' : fetched.mime === 'image/webp' ? 'webp' : 'jpg';
          const dataUrl = `data:${fetched.mime};base64,${b64}`;
          const photoFilename = `media/${slug}-${seed}.${ext}`;
          const photoLatency = Date.now() - startedAt;
          appendHistoryRecord({
            kind: 'photo',
            title: `HD Photo (${chosen.source}): ${rawPrompt.slice(0, 58)}`,
            model: chosen.source,
            providerRoute: 'real-stock-photo',
            prompt: rawPrompt,
            response: `Fetched open-license HD photograph (${chosen.title}) from ${chosen.source}.`,
            mediaDataUrl: dataUrl,
            mediaType: fetched.mime,
            filename: photoFilename,
            latencyMs: photoLatency,
            totalTokens: 0,
            sourceLabel: `Photo Studio · ${chosen.source}`,
          });
          res.json({
            ok: true,
            provider: 'real-stock-photo',
            model: `${chosen.source} · ${chosen.title.slice(0, 36)}`,
            mimeType: fetched.mime,
            width: chosen.width || width,
            height: chosen.height || height,
            seed,
            filename: photoFilename,
            dataUrl,
            latencyMs: photoLatency,
          });
          return;
        }

        await synthesizeSvgFallback('Visual Fallback (SVG)');
        return;
      }

      const photoModelMap: Record<string, string> = {
        'pollinations-sana': 'sana',
        'pollinations-flux': 'flux',
        'pollinations-turbo': 'turbo',
        'pollinations-flux-realism': 'flux-realism',
      };
      const primaryPhotoModel = photoModelMap[provider] || 'sana';
      const fallbackPhotoModel = primaryPhotoModel === 'sana' ? 'turbo' : 'sana';
      const candidatePhotoModels = [primaryPhotoModel, fallbackPhotoModel];

      let lastPhotoErr = 'Pollinations Photo API unavailable.';
      for (const candidateModel of candidatePhotoModels) {
        const url = new URL(`/prompt/${encodeURIComponent(fullPrompt)}`, POLLINATIONS_IMAGE_BASE);
        url.searchParams.set('width', String(width));
        url.searchParams.set('height', String(height));
        url.searchParams.set('seed', String(seed));
        url.searchParams.set('model', candidateModel);
        url.searchParams.set('nologo', 'true');
        if (url.origin !== POLLINATIONS_IMAGE_BASE) {
          res.status(400).json({ error: 'Invalid photo upstream origin.' });
          return;
        }

        const abortCtrl = new AbortController();
        const timeout = setTimeout(() => abortCtrl.abort(), 12000);
        try {
          const upstream = await fetch(url.toString(), {
            signal: abortCtrl.signal,
            headers: { 'User-Agent': 'OmniRoute-Realtime-Gateway/2.0' },
          });
          if (!upstream.ok) {
            lastPhotoErr = `Pollinations Photo API (${candidateModel}) returned HTTP ${upstream.status}`;
            // Immediately break to free SVG/stock fallback if Pollinations is in 45s cooldown or requires auth
            if (upstream.status === 402 || upstream.status === 429 || upstream.status === 401) {
              break;
            }
            continue;
          }
          const mime = (upstream.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();
          if (!mime.startsWith('image/')) {
            lastPhotoErr = `Unexpected photo response content-type: ${mime}`;
            continue;
          }
          const arrayBuf = await upstream.arrayBuffer();
          if (arrayBuf.byteLength > MAX_MEDIA_BYTES) {
            lastPhotoErr = 'Generated photo exceeded size limit.';
            continue;
          }
          const b64 = Buffer.from(arrayBuf).toString('base64');
          const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
          const dataUrl = `data:${mime};base64,${b64}`;
          const photoFilename = `media/${slug}-${seed}.${ext}`;
          const photoLatency = Date.now() - startedAt;
          recordProviderMetric('pollinations', photoLatency, false);
          appendHistoryRecord({
            kind: 'photo',
            title: `Photo (${candidateModel}): ${rawPrompt.slice(0, 64)}`,
            model: `pollinations/${candidateModel}`,
            providerRoute: 'pollinations-free',
            prompt: rawPrompt,
            response: `Generated ${width}x${height} ${mime} image using ${candidateModel}.`,
            mediaDataUrl: dataUrl,
            mediaType: mime,
            filename: photoFilename,
            latencyMs: photoLatency,
            totalTokens: 0,
            sourceLabel: `Photo Studio · ${candidateModel}`,
          });
          res.json({
            ok: true,
            provider,
            model: `pollinations/${candidateModel}`,
            mimeType: mime,
            width,
            height,
            seed,
            filename: photoFilename,
            dataUrl,
            latencyMs: photoLatency,
          });
          return;
        } catch (fetchErr) {
          lastPhotoErr =
            fetchErr instanceof Error ? fetchErr.message : `Photo model ${candidateModel} timed out.`;
        } finally {
          clearTimeout(timeout);
        }
      }

      // Final resilient fallback: synthesize crisp standalone AI Vector SVG so users never hit a dead 502
      try {
        await synthesizeSvgFallback('Visual Fallback (SVG)');
        return;
      } catch {
        throw new Error(lastPhotoErr);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Photo generation failed.';
      res.status(502).json({ error: msg });
    }
  };
  app.post('/api/omniroute/media/photo', handleMediaPhotoGenerate);
  app.post('/api/omniroute/media/generate', handleMediaPhotoGenerate);

  // 8. Free AI Video Storyboard Planner (Powers Live Multi-Scene WebM Video Renderer)
  const handleMediaStoryboard = async (req: Request, res: Response) => {
    try {
      const body = (req.body ?? {}) as { prompt?: string; scenes?: number; videoStyle?: string };
      const rawPrompt = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 400) : '';
      if (rawPrompt.length < 2) {
        res.status(400).json({ error: 'Provide a video concept prompt.' });
        return;
      }
      const sceneCount = Math.min(6, Math.max(2, Number(body.scenes) || 3));
      const videoStyle =
        typeof body.videoStyle === 'string' && body.videoStyle.trim()
          ? body.videoStyle.trim().slice(0, 80)
          : 'cinematic film';

      const messages: ChatMessage[] = [
        {
          role: 'system',
          content: `You are a film director. Return ONLY valid JSON with no markdown fences in this exact shape: {"title":"Short title","scenes":[{"caption":"short subtitle max 9 words","imagePrompt":"detailed visual ${videoStyle} prompt","motion":"zoom-in"}]}. Allowed motion values: "zoom-in", "zoom-out", "pan-left", "pan-right". Create exactly ${sceneCount} visually distinct, cohesive scenes.`,
        },
        { role: 'user', content: `Video concept (${videoStyle} style): ${rawPrompt}` },
      ];

      const abortCtrl = new AbortController();
      const timeout = setTimeout(() => abortCtrl.abort(), 30000);
      let rawText = '';
      let usedModel = 'pollinations/openai-fast';
      try {
        try {
          const pRes = await streamPollinationsCompletion({
            model: 'pollinations/openai-fast',
            messages,
            signal: abortCtrl.signal,
            onDelta: () => {},
          });
          rawText = pRes.fullText;
          usedModel = pRes.resolvedModel;
        } catch {
          const gRes = await streamGeminiDirect({
            messages,
            requestedModel: BUILTIN_GEMINI_FAST.id,
            onDelta: () => {},
          });
          rawText = gRes.fullText;
          usedModel = gRes.resolvedModel;
        }
      } finally {
        clearTimeout(timeout);
      }

      const jsonMatch = rawText.match(/\{[\s\S]*\}/);
      const motions = ['zoom-in', 'pan-right', 'zoom-out', 'pan-left'] as const;
      interface StoryboardDraft {
        title?: string;
        scenes?: Array<{ caption?: string; imagePrompt?: string; motion?: string }>;
      }
      let parsed: StoryboardDraft | null = null;
      if (jsonMatch) {
        try {
          parsed = JSON.parse(jsonMatch[0]) as StoryboardDraft;
        } catch {
          parsed = null;
        }
      }

      const normalizedScenes = Array.from({ length: sceneCount }, (_, idx) => {
        const s = parsed?.scenes?.[idx];
        const m = s?.motion;
        const safeMotion =
          m === 'zoom-in' || m === 'zoom-out' || m === 'pan-left' || m === 'pan-right'
            ? m
            : motions[idx % motions.length];
        return {
          caption: (typeof s?.caption === 'string' && s.caption.trim()
            ? s.caption.trim()
            : `Scene ${idx + 1}: ${rawPrompt}`
          ).slice(0, 80),
          imagePrompt: (typeof s?.imagePrompt === 'string' && s.imagePrompt.trim()
            ? s.imagePrompt.trim()
            : `${rawPrompt}, cinematic film still, scene ${idx + 1}, dramatic lighting, 4k`
          ).slice(0, 320),
          motion: safeMotion,
        };
      });

      res.json({
        ok: true,
        model: usedModel,
        title: (parsed?.title?.trim() || rawPrompt).slice(0, 72),
        scenes: normalizedScenes,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Storyboard generation failed.';
      res.status(502).json({ error: msg });
    }
  };
  app.post('/api/omniroute/media/storyboard', handleMediaStoryboard);
  app.post('/api/omniroute/video-storyboard', handleMediaStoryboard);

  // 9. Live Open-License Stock Video & Photo API Search (NASA + Wikimedia Commons + Internet Archive)
  app.get('/api/omniroute/media/stock', async (req: Request, res: Response) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
      const mediaType = req.query.type === 'photo' ? 'photo' : 'video';
      const limit = Math.min(15, Math.max(1, Number(req.query.limit) || 12));
      const sourceFilter =
        typeof req.query.source === 'string' ? req.query.source.trim().toLowerCase() : 'all';
      if (!q) {
        res.status(400).json({ error: 'Provide a search query (?q=...).' });
        return;
      }

      const items = await searchOpenStockMedia(q, mediaType, limit);
      const filtered =
        sourceFilter === 'nasa'
          ? items.filter((i) => i.source === 'NASA Open Media')
          : sourceFilter === 'wikimedia'
            ? items.filter((i) => i.source === 'Wikimedia Commons')
            : sourceFilter === 'archive'
              ? items.filter((i) => i.source === 'Internet Archive')
              : items;
      res.json({ ok: true, query: q, type: mediaType, items: filtered });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Stock media lookup failed.';
      res.status(502).json({ error: msg });
    }
  });

  // 9b. SSRF-Validated Same-Origin Image Proxy for Multi-Scene HD Stock Video Synthesis
  app.get('/api/omniroute/media/proxy-image', async (req: Request, res: Response) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const fetched = await fetchSafeStockImageBuffer(rawUrl);
    if (!fetched) {
      res.status(400).json({ error: 'Disallowed or unreachable stock image URL.' });
      return;
    }
    res.setHeader('Content-Type', fetched.mime);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(fetched.buffer);
  });

  // 9c. Free AI Media Prompt Enhancer (Turns short ideas into rich visual/video prompts)
  app.post('/api/omniroute/media/enhance', async (req: Request, res: Response) => {
    try {
      const body = (req.body ?? {}) as { prompt?: string; kind?: 'photo' | 'video' };
      const rawPrompt = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 300) : '';
      if (rawPrompt.length < 2) {
        res.status(400).json({ error: 'Provide a short prompt to enhance.' });
        return;
      }
      const kind = body.kind === 'video' ? 'video' : 'photo';
      const messages: ChatMessage[] = [
        {
          role: 'system',
          content:
            kind === 'video'
              ? 'You are a film cinematographer. Rewrite the user concept into one vivid, single-paragraph cinematic video prompt (camera motion, lighting, atmosphere, color grading, subject action) under 45 words. Return ONLY the enhanced prompt.'
              : 'You are an art & photography director. Rewrite the user concept into one vivid, detailed visual prompt (composition, lighting, mood, texture, color palette) under 45 words. Return ONLY the enhanced prompt.',
        },
        { role: 'user', content: rawPrompt },
      ];
      const abortCtrl = new AbortController();
      const t = setTimeout(() => abortCtrl.abort(), 18000);
      let enhanced = '';
      let usedModel = 'pollinations/openai-fast';
      try {
        try {
          const pRes = await streamPollinationsCompletion({
            model: 'pollinations/openai-fast',
            messages,
            signal: abortCtrl.signal,
            onDelta: () => {},
          });
          enhanced = pRes.fullText;
          usedModel = pRes.resolvedModel;
        } catch {
          const gRes = await streamGeminiDirect({
            messages,
            requestedModel: BUILTIN_GEMINI_FAST.id,
            onDelta: () => {},
          });
          enhanced = gRes.fullText;
          usedModel = gRes.resolvedModel;
        }
      } finally {
        clearTimeout(t);
      }
      res.json({
        ok: true,
        enhancedPrompt: enhanced.replace(/^["']|["']$/g, '').trim().slice(0, 420) || rawPrompt,
        model: usedModel,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Prompt enhancement failed.',
      });
    }
  });

  // 9d. Live GitHub Open-Source Photo & Video Tool Search
  interface GitHubToolResult {
    id: number;
    fullName: string;
    name: string;
    owner: string;
    description: string;
    stars: number;
    forks: number;
    language: string;
    license: string;
    topics: string[];
    htmlUrl: string;
    homepage: string;
    updatedAt: string;
    category: 'video' | 'photo' | 'canvas' | 'ai-media';
    studioModeHint?: string;
  }

  const CURATED_GITHUB_MEDIA_TOOLS: GitHubToolResult[] = [
    {
      id: 901001,
      fullName: 'Vanilagy/mediabunny',
      name: 'mediabunny',
      owner: 'Vanilagy',
      description: 'Pure TypeScript media toolkit for reading, writing, and muxing MP4/WebM videos directly in the browser via WebCodecs.',
      stars: 5200,
      forks: 280,
      language: 'TypeScript',
      license: 'MPL-2.0',
      topics: ['mp4', 'webm', 'webcodecs', 'video-encoder', 'muxer'],
      htmlUrl: 'https://github.com/Vanilagy/mediabunny',
      homepage: 'https://mediabunny.dev',
      updatedAt: '2026-12-01T00:00:00Z',
      category: 'video',
      studioModeHint: 'video',
    },
    {
      id: 901002,
      fullName: 'mattdesl/gifenc',
      name: 'gifenc',
      owner: 'mattdesl',
      description: 'Ultra-fast zero-dependency JavaScript/TypeScript GIF encoder with palette quantization and multi-frame animation support.',
      stars: 1450,
      forks: 85,
      language: 'JavaScript',
      license: 'MIT',
      topics: ['gif', 'encoder', 'canvas', 'animation'],
      htmlUrl: 'https://github.com/mattdesl/gifenc',
      homepage: '',
      updatedAt: '2026-11-15T00:00:00Z',
      category: 'video',
      studioModeHint: 'video-fx',
    },
    {
      id: 901003,
      fullName: 'ffmpegwasm/ffmpeg.wasm',
      name: 'ffmpeg.wasm',
      owner: 'ffmpegwasm',
      description: 'FFmpeg compiled to WebAssembly for browser video/audio transcoding, trimming, filters, and format conversion.',
      stars: 16200,
      forks: 1100,
      language: 'TypeScript',
      license: 'MIT',
      topics: ['ffmpeg', 'webassembly', 'video', 'audio', 'transcoder'],
      htmlUrl: 'https://github.com/ffmpegwasm/ffmpeg.wasm',
      homepage: 'https://ffmpegwasm.netlify.app',
      updatedAt: '2026-12-01T00:00:00Z',
      category: 'video',
      studioModeHint: 'video-fx',
    },
    {
      id: 901004,
      fullName: 'remotion-dev/remotion',
      name: 'remotion',
      owner: 'remotion-dev',
      description: 'Make videos programmatically in React and TypeScript with frame-accurate timelines, transitions, and WebCodecs rendering.',
      stars: 24500,
      forks: 1450,
      language: 'TypeScript',
      license: 'Remotion License',
      topics: ['react', 'video', 'motion-graphics', 'timeline'],
      htmlUrl: 'https://github.com/remotion-dev/remotion',
      homepage: 'https://www.remotion.dev',
      updatedAt: '2026-12-01T00:00:00Z',
      category: 'video',
      studioModeHint: 'video',
    },
    {
      id: 901005,
      fullName: 'fabricjs/fabric.js',
      name: 'fabric.js',
      owner: 'fabricjs',
      description: 'Powerful HTML5 canvas interactive object model with multi-layer compositing, SVG parsing, filters, and transforms.',
      stars: 29800,
      forks: 3500,
      language: 'TypeScript',
      license: 'MIT',
      topics: ['canvas', 'photo-editor', 'layers', 'svg'],
      htmlUrl: 'https://github.com/fabricjs/fabric.js',
      homepage: 'https://fabricjs.com',
      updatedAt: '2026-12-01T00:00:00Z',
      category: 'canvas',
      studioModeHint: 'layers',
    },
    {
      id: 901006,
      fullName: 'imgly/background-removal-js',
      name: 'background-removal-js',
      owner: 'imgly',
      description: 'Remove backgrounds from images directly in the browser with ONNX & WebGL client-side matting.',
      stars: 6800,
      forks: 520,
      language: 'TypeScript',
      license: 'AGPL-3.0',
      topics: ['background-removal', 'matting', 'onnx', 'photo'],
      htmlUrl: 'https://github.com/imgly/background-removal-js',
      homepage: 'https://img.ly',
      updatedAt: '2026-11-20T00:00:00Z',
      category: 'ai-media',
      studioModeHint: 'matte',
    },
    {
      id: 901007,
      fullName: 'bhj/gl-chromakey',
      name: 'gl-chromakey',
      owner: 'bhj',
      description: 'WebGL2 real-time green screen and blue screen chroma keying with edge smoothness and spill suppression.',
      stars: 340,
      forks: 42,
      language: 'JavaScript',
      license: 'MIT',
      topics: ['webgl2', 'chromakey', 'green-screen', 'video'],
      htmlUrl: 'https://github.com/bhj/gl-chromakey',
      homepage: '',
      updatedAt: '2026-10-01T00:00:00Z',
      category: 'photo',
      studioModeHint: 'matte',
    },
    {
      id: 901008,
      fullName: 'evanw/webgl-filter',
      name: 'webgl-filter',
      owner: 'evanw',
      description: 'GPU-accelerated photo filters, chromatic aberration, tilt-shift blur, color grading, and pixel shaders in WebGL.',
      stars: 2400,
      forks: 390,
      language: 'JavaScript',
      license: 'MIT',
      topics: ['webgl', 'shader', 'photo-filters', 'lut'],
      htmlUrl: 'https://github.com/evanw/webgl-filter',
      homepage: '',
      updatedAt: '2026-09-01T00:00:00Z',
      category: 'photo',
      studioModeHint: 'remix',
    },
    {
      id: 901009,
      fullName: 'etro-js/etro',
      name: 'etro',
      owner: 'etro-js',
      description: 'TypeScript framework for video & audio compositing in the browser with GLSL shader effects and keyframe tracks.',
      stars: 1950,
      forks: 110,
      language: 'TypeScript',
      license: 'MIT',
      topics: ['video-editing', 'glsl', 'webaudio', 'canvas'],
      htmlUrl: 'https://github.com/etro-js/etro',
      homepage: 'https://etrojs.dev',
      updatedAt: '2026-11-10T00:00:00Z',
      category: 'video',
      studioModeHint: 'video',
    },
    {
      id: 901010,
      fullName: 'upscayl/upscayl',
      name: 'upscayl',
      owner: 'upscayl',
      description: 'Free and open-source AI image upscaler built with Real-ESRGAN and Vulkan/NCNN for crisp high-res photo restoration.',
      stars: 34500,
      forks: 1700,
      language: 'TypeScript',
      license: 'AGPL-3.0',
      topics: ['ai-upscaler', 'super-resolution', 'image-enhancement'],
      htmlUrl: 'https://github.com/upscayl/upscayl',
      homepage: 'https://upscayl.org',
      updatedAt: '2026-12-01T00:00:00Z',
      category: 'ai-media',
      studioModeHint: 'remix',
    },
  ];

  const githubSearchCache = new Map<
    string,
    { expiresAt: number; items: GitHubToolResult[]; live: boolean }
  >();

  app.get('/api/omniroute/github/search', async (req: Request, res: Response) => {
    const rawQ = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    const cat = typeof req.query.category === 'string' ? req.query.category.trim().toLowerCase() : 'all';

    const defaultTerms =
      cat === 'video'
        ? 'webcodecs video OR ffmpeg.wasm'
        : cat === 'photo'
          ? 'webgl photo filter OR shader'
          : cat === 'canvas'
            ? 'canvas photo editor layers'
            : cat === 'ai-media'
              ? 'background removal image OR upscaler'
              : 'video photo editor webgl OR webcodecs';

    const queryText = rawQ || defaultTerms;
    const cacheKey = `${cat}::${queryText.toLowerCase()}`;
    const cached = githubSearchCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json({ ok: true, query: queryText, live: cached.live, items: cached.items });
      return;
    }

    const getCuratedFallback = (): GitHubToolResult[] => {
      const qLower = rawQ.toLowerCase();
      const filtered = CURATED_GITHUB_MEDIA_TOOLS.filter((t) => {
        if (cat !== 'all' && t.category !== cat) return false;
        if (!qLower) return true;
        const hay = `${t.fullName} ${t.description} ${t.topics.join(' ')}`.toLowerCase();
        return qLower.split(/\s+/).some((tok) => hay.includes(tok));
      });
      return filtered.length > 0 ? filtered : CURATED_GITHUB_MEDIA_TOOLS;
    };

    try {
      const ghUrl = `https://api.github.com/search/repositories?q=${encodeURIComponent(
        queryText
      )}&sort=stars&order=desc&per_page=12`;
      const abortCtrl = new AbortController();
      const timeoutId = setTimeout(() => abortCtrl.abort(), 9000);
      const ghRes = await fetch(ghUrl, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'OmniRoute-Media-Studio',
        },
        signal: abortCtrl.signal,
      }).finally(() => clearTimeout(timeoutId));

      if (!ghRes.ok) {
        throw new Error(`GitHub API HTTP ${ghRes.status}`);
      }
      const data = (await ghRes.json()) as {
        items?: Array<{
          id: number;
          full_name: string;
          name: string;
          owner?: { login?: string };
          description?: string | null;
          stargazers_count?: number;
          forks_count?: number;
          language?: string | null;
          license?: { spdx_id?: string | null } | null;
          topics?: string[];
          html_url: string;
          homepage?: string | null;
          updated_at?: string;
        }>;
      };

      const mapped: GitHubToolResult[] = (data.items || []).map((repo) => {
        const text = `${repo.full_name} ${repo.description || ''} ${(repo.topics || []).join(' ')}`.toLowerCase();
        const inferredCategory: GitHubToolResult['category'] =
          text.includes('video') || text.includes('ffmpeg') || text.includes('mp4')
            ? 'video'
            : text.includes('canvas') || text.includes('fabric') || text.includes('layer')
              ? 'canvas'
              : text.includes('upscale') || text.includes('background') || text.includes('segment')
                ? 'ai-media'
                : 'photo';

        const studioModeHint =
          text.includes('chroma') || text.includes('background') || text.includes('matte')
            ? 'matte'
            : text.includes('layer') || text.includes('fabric') || text.includes('konva')
              ? 'layers'
              : text.includes('gif') || text.includes('ffmpeg') || text.includes('transcod')
                ? 'video-fx'
                : inferredCategory === 'video'
                  ? 'video'
                  : 'remix';

        return {
          id: repo.id,
          fullName: repo.full_name,
          name: repo.name,
          owner: repo.owner?.login || '',
          description: repo.description || 'Open-source media creation repository on GitHub.',
          stars: repo.stargazers_count || 0,
          forks: repo.forks_count || 0,
          language: repo.language || 'TypeScript',
          license: repo.license?.spdx_id || 'Open Source',
          topics: (repo.topics || []).slice(0, 4),
          htmlUrl: repo.html_url,
          homepage: repo.homepage || '',
          updatedAt: repo.updated_at || '',
          category: inferredCategory,
          studioModeHint,
        };
      });

      if (mapped.length === 0) {
        const fallback = getCuratedFallback();
        githubSearchCache.set(cacheKey, {
          expiresAt: Date.now() + 2 * 60 * 1000,
          items: fallback,
          live: false,
        });
        res.json({ ok: true, query: queryText, live: false, items: fallback });
        return;
      }

      githubSearchCache.set(cacheKey, {
        expiresAt: Date.now() + 5 * 60 * 1000,
        items: mapped,
        live: true,
      });
      res.json({ ok: true, query: queryText, live: true, items: mapped });
    } catch {
      const items = getCuratedFallback();
      githubSearchCache.set(cacheKey, {
        expiresAt: Date.now() + 60 * 1000,
        items,
        live: false,
      });
      res.json({ ok: true, query: queryText, live: false, items });
    }
  });

  // 10. Persistent History Record Endpoints (Chats, AI Tools, Agent Army)
  app.get('/api/omniroute/history', (req: Request, res: Response) => {
    const kindFilter = typeof req.query.kind === 'string' ? req.query.kind.trim() : '';
    const queryFilter =
      typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase().slice(0, 120) : '';
    let list = historyRecords;
    if (
      kindFilter === 'chat' ||
      kindFilter === 'tool' ||
      kindFilter === 'agent' ||
      kindFilter === 'photo' ||
      kindFilter === 'video'
    ) {
      list = list.filter((r) => r.kind === kindFilter);
    }
    if (queryFilter) {
      list = list.filter(
        (r) =>
          r.title.toLowerCase().includes(queryFilter) ||
          r.prompt.toLowerCase().includes(queryFilter) ||
          r.model.toLowerCase().includes(queryFilter) ||
          (r.sourceLabel && r.sourceLabel.toLowerCase().includes(queryFilter))
      );
    }
    res.json({ ok: true, total: historyRecords.length, records: list });
  });

  app.post('/api/omniroute/history', (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Partial<OmniRouteHistoryRecord>;
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    const model = typeof body.model === 'string' ? body.model.trim() : '';
    if (!prompt || !model) {
      res.status(400).json({ error: 'History record requires prompt and model.' });
      return;
    }
    const kind: HistoryRecordKind =
      body.kind === 'tool' ||
      body.kind === 'agent' ||
      body.kind === 'photo' ||
      body.kind === 'video'
        ? body.kind
        : 'chat';

    const saved = appendHistoryRecord({
      kind,
      title: typeof body.title === 'string' && body.title.trim() ? body.title : prompt.slice(0, 90),
      model,
      requestedModel: typeof body.requestedModel === 'string' ? body.requestedModel : undefined,
      providerRoute: typeof body.providerRoute === 'string' ? body.providerRoute : undefined,
      prompt,
      response: typeof body.response === 'string' ? body.response : '',
      mediaDataUrl: isSafeMediaDataUrl(body.mediaDataUrl) ? body.mediaDataUrl : undefined,
      mediaType: typeof body.mediaType === 'string' ? body.mediaType : undefined,
      filename: typeof body.filename === 'string' ? body.filename : undefined,
      latencyMs: Number(body.latencyMs) || 0,
      totalTokens: Number(body.totalTokens) || 0,
      sourceLabel: typeof body.sourceLabel === 'string' ? body.sourceLabel : undefined,
    });
    res.status(201).json({ ok: true, record: saved, total: historyRecords.length });
  });

  app.delete('/api/omniroute/history/:id', (req: Request, res: Response) => {
    const id = String(req.params.id || '').trim();
    if (!SAFE_HISTORY_ID_RE.test(id)) {
      res.status(400).json({ error: 'Invalid history record ID.' });
      return;
    }
    const idx = historyRecords.findIndex((r) => r.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'History record not found.' });
      return;
    }
    historyRecords.splice(idx, 1);
    persistHistoryToDisk();
    broadcastEvent('history', { action: 'deleted', id, total: historyRecords.length });
    res.json({ ok: true, deletedId: id, total: historyRecords.length });
  });

  app.delete('/api/omniroute/history', (_req: Request, res: Response) => {
    const cleared = historyRecords.length;
    historyRecords.length = 0;
    persistHistoryToDisk();
    broadcastEvent('history', { action: 'cleared', total: 0 });
    res.json({ ok: true, cleared, total: 0 });
  });
}
