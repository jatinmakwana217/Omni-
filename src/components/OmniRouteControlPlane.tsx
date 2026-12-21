import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Archive,
  ArrowRightLeft,
  Check,
  Clock,
  Code2,
  Copy,
  Cpu,
  Database,
  Download,
  Eye,
  FilePlus,
  Layers,
  Loader2,
  Moon,
  Play,
  RefreshCw,
  Route,
  Search,
  Send,
  Square,
  Sun,
  Terminal,
  Trash2,
  Users,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AgentArmyWorkspace } from './AgentArmyWorkspace';
import { AiDevTools } from './AiDevTools';
import { FilePreviewer } from './FilePreviewer';
import { HistoryRecordPanel, type HistoryRecordItem } from './HistoryRecordPanel';
import { exportWorkspaceAsZip } from '../utils/browserSandbox';
import {
  downloadSingleFile,
  extractCodeBlocksAsFiles,
  splitMarkdownCodeSegments,
} from '../utils/codeBlocks';

interface OmniRouteModel {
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

interface OmniRouteTrace {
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

interface GatewayConfig {
  smartRouting: boolean;
  quotaFallback: boolean;
  responseCache: boolean;
  tokenCompression: boolean;
  defaultModel: string;
  fallbackModel: string;
}

interface GatewaySnapshot {
  uptimeSec: number;
  activeStreams: number;
  connectedClients: number;
  totalRequests: number;
  totalErrors: number;
  totalCacheHits: number;
  cacheHitRate: number;
  totalFailovers: number;
  totalTokensProcessed: number;
  totalCharsSaved: number;
  avgTtftMs: number;
  avgTokensPerSec: number;
  cacheEntries: number;
  memoryMb: number;
  cpuCores: number;
  openRouterConfigured: boolean;
  geminiConfigured: boolean;
  config: GatewayConfig;
  providers: ProviderHealth[];
  traces: OmniRouteTrace[];
}

interface ChatTurn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  streaming?: boolean;
  resolvedModel?: string;
  providerRoute?: OmniRouteTrace['providerRoute'];
  ttftMs?: number;
  latencyMs?: number;
  tokensPerSec?: number;
  totalTokens?: number;
  cacheHit?: boolean;
  failoverUsed?: boolean;
  failoverReason?: string;
  error?: string;
}

interface RaceColumnState {
  model: string;
  resolvedModel: string;
  providerRoute?: string;
  content: string;
  streaming: boolean;
  ttftMs: number;
  latencyMs: number;
  tokensPerSec: number;
  cacheHit: boolean;
  error?: string;
}

type ActiveTab = 'stream' | 'army' | 'tools' | 'history' | 'models' | 'telemetry' | 'api';
type ClientSnippetId = 'curl' | 'claude-code' | 'cursor' | 'cline' | 'codex' | 'openai-sdk';
const HISTORY_BACKUP_KEY = 'omniroute_history_backup_v1';

const QUICK_PROMPTS = [
  'Build a complete, interactive single-file Neon Pong game in ```html file="pong.html" with full HTML, CSS, canvas physics, AI paddle, SFX, and scoreboard.',
  'Build a complete multi-file Expense Tracker web app using ```html file="index.html", ```css file="styles.css", and ```js file="app.js" with localStorage persistence and charts.',
  'Write a complete Express + TypeScript REST API with Zod validation and in-memory CRUD in ```ts file="server.ts" and ```json file="package.json".',
  'Write a complete Python 3 FastAPI + SQLite URL shortener microservice in ```py file="main.py" with full routes, error handling, and tests.',
];

function formatUptime(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function formatRouteLabel(route?: string): string {
  if (route === 'openrouter-live') return 'OpenRouter Live';
  if (route === 'pollinations-free') return 'Pollinations Free';
  if (route === 'aihorde-free') return 'AI Horde Open-Weights';
  if (route === 'gemini-direct') return 'Gemini Free';
  if (route === 'gemini-failover') return 'Auto Failover';
  if (route === 'cache-hit') return 'Edge Cache Hit';
  if (route === 'error') return 'Error';
  return 'Routing';
}

async function consumeOmniRouteSse(
  body: Record<string, unknown>,
  signal: AbortSignal,
  handlers: {
    onMeta?: (meta: {
      resolvedModel?: string;
      providerRoute?: OmniRouteTrace['providerRoute'];
      cacheHit?: boolean;
      failoverUsed?: boolean;
      failoverReason?: string;
    }) => void;
    onDelta: (text: string, ttftMs?: number, resolvedModel?: string) => void;
    onDone?: (trace: OmniRouteTrace) => void;
    onError: (msg: string) => void;
  }
): Promise<void> {
  const res = await fetch('/api/omniroute/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });

  if (!res.ok || !res.body) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    handlers.onError(data.error || `Gateway returned HTTP ${res.status}`);
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const frames = buffer.split('\n\n');
    buffer = frames.pop() ?? '';

    for (const frame of frames) {
      let eventType = 'message';
      let dataStr = '';
      for (const rawLine of frame.split('\n')) {
        if (rawLine.startsWith('event:')) {
          eventType = rawLine.slice(6).trim();
        } else if (rawLine.startsWith('data:')) {
          dataStr += rawLine.slice(5).trim();
        }
      }
      if (!dataStr) continue;
      try {
        const payload = JSON.parse(dataStr) as Record<string, unknown>;
        if (eventType === 'meta') {
          handlers.onMeta?.({
            resolvedModel: typeof payload.resolvedModel === 'string' ? payload.resolvedModel : undefined,
            providerRoute: payload.providerRoute as OmniRouteTrace['providerRoute'] | undefined,
            cacheHit: Boolean(payload.cacheHit),
            failoverUsed: Boolean(payload.failoverUsed),
            failoverReason:
              typeof payload.failoverReason === 'string' ? payload.failoverReason : undefined,
          });
        } else if (eventType === 'delta') {
          const text = typeof payload.text === 'string' ? payload.text : '';
          const ttftMs = typeof payload.ttftMs === 'number' ? payload.ttftMs : undefined;
          const resolvedModel =
            typeof payload.resolvedModel === 'string' ? payload.resolvedModel : undefined;
          if (text) handlers.onDelta(text, ttftMs, resolvedModel);
        } else if (eventType === 'done' && payload.trace) {
          handlers.onDone?.(payload.trace as OmniRouteTrace);
        } else if (eventType === 'error') {
          handlers.onError(
            typeof payload.error === 'string' ? payload.error : 'Stream terminated with an error.'
          );
        }
      } catch {
        // ignore partial/comment SSE frames
      }
    }
  }
}

export function OmniRouteControlPlane() {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    const saved = localStorage.getItem('omniroute-theme');
    return saved ? saved === 'dark' : true;
  });

  const [activeTab, setActiveTab] = useState<ActiveTab>('stream');
  const [snapshot, setSnapshot] = useState<GatewaySnapshot | null>(null);
  const [sseConnected, setSseConnected] = useState(false);

  // Live Model Catalog
  const [models, setModels] = useState<OmniRouteModel[]>([]);
  const [providers, setProviders] = useState<string[]>([]);
  const [loadingModels, setLoadingModels] = useState(true);
  const [modelSearch, setModelSearch] = useState('');
  const [providerFilter, setProviderFilter] = useState('all');
  const [freeOnly, setFreeOnly] = useState(true);
  const [uncensoredOnly, setUncensoredOnly] = useState(false);

  // Active Routing Selection
  const [primaryModel, setPrimaryModel] = useState('openrouter/auto');
  const [fallbackModel, setFallbackModel] = useState('google/gemini-3.5-flash-lite');
  const [smartRouting, setSmartRouting] = useState(true);
  const [quotaFallback, setQuotaFallback] = useState(true);
  const [responseCache, setResponseCache] = useState(true);
  const [tokenCompression, setTokenCompression] = useState(true);
  const [fullCodeMode, setFullCodeMode] = useState(true);
  const [systemPrompt, setSystemPrompt] = useState(
    'You are running on OmniRoute Full-Code AI Gateway. When writing code, ALWAYS output 100% COMPLETE, immediately runnable files with ALL imports, types, functions, UI logic, and styles inside named fenced blocks like ```html file="index.html" or ```ts file="app.ts". Never truncate code, never omit implementations, and never use "// ... rest of code" or TODO placeholders.'
  );

  // Live Streaming Chat State
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [promptInput, setPromptInput] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const activeAbortRef = useRef<AbortController | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  // Shared Workspace Files & Copy Feedback (used by Live Stream + Agent Army + AI Tools)
  const [workspaceFiles, setWorkspaceFiles] = useState<Record<string, string>>({});
  const [activeWorkspaceFile, setActiveWorkspaceFile] = useState<string | null>(null);
  const [copiedBlockKey, setCopiedBlockKey] = useState<string | null>(null);
  const [previewModalFile, setPreviewModalFile] = useState<{ path: string; content: string } | null>(
    null
  );

  // Persistent History Records (synced live with /api/omniroute/history + SSE + localStorage backup)
  const [historyRecords, setHistoryRecords] = useState<HistoryRecordItem[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const raw = localStorage.getItem(HISTORY_BACKUP_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed) ? (parsed as HistoryRecordItem[]) : [];
    } catch {
      return [];
    }
  });
  const [loadingHistory, setLoadingHistory] = useState(false);

  const persistHistoryBackup = useCallback((records: HistoryRecordItem[]) => {
    try {
      const compact = records.slice(0, 60).map((r) => ({
        ...r,
        mediaDataUrl:
          r.mediaDataUrl && r.mediaDataUrl.length < 180_000 ? r.mediaDataUrl : undefined,
      }));
      localStorage.setItem(HISTORY_BACKUP_KEY, JSON.stringify(compact));
    } catch {
      // ignore localStorage quota limits
    }
  }, []);

  const loadHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const res = await fetch('/api/omniroute/history');
      if (!res.ok) return;
      const data = (await res.json()) as { records?: HistoryRecordItem[] };
      if (Array.isArray(data.records)) {
        setHistoryRecords(data.records);
        persistHistoryBackup(data.records);
      }
    } catch {
      // keep local backup if offline
    } finally {
      setLoadingHistory(false);
    }
  }, [persistHistoryBackup]);

  const handleDeleteHistoryRecord = useCallback(
    (id: string) => {
      setHistoryRecords((prev) => {
        const next = prev.filter((r) => r.id !== id);
        persistHistoryBackup(next);
        return next;
      });
      void fetch(`/api/omniroute/history/${encodeURIComponent(id)}`, { method: 'DELETE' });
    },
    [persistHistoryBackup]
  );

  const handleClearHistory = useCallback(() => {
    setHistoryRecords([]);
    persistHistoryBackup([]);
    void fetch('/api/omniroute/history', { method: 'DELETE' });
  }, [persistHistoryBackup]);

  const handleRerunFromHistory = useCallback((promptText: string, modelId?: string) => {
    if (modelId) setPrimaryModel(modelId);
    setPromptInput(promptText);
    setActiveTab('stream');
  }, []);

  const handleUpsertWorkspaceFile = useCallback((filePath: string, content: string) => {
    setWorkspaceFiles((prev) => ({ ...prev, [filePath]: content }));
    setActiveWorkspaceFile(filePath);
  }, []);

  const handleUpsertManyWorkspaceFiles = useCallback((incoming: Record<string, string>) => {
    const names = Object.keys(incoming);
    if (names.length === 0) return;
    setWorkspaceFiles((prev) => ({ ...prev, ...incoming }));
    setActiveWorkspaceFile((curr) => curr ?? names[0]);
  }, []);

  const handleDeleteWorkspaceFile = useCallback((filePath: string) => {
    setWorkspaceFiles((prev) => {
      const next = { ...prev };
      delete next[filePath];
      const remaining = Object.keys(next).sort();
      setActiveWorkspaceFile((curr) => (curr === filePath ? remaining[0] ?? null : curr));
      return next;
    });
  }, []);

  const handleCopyBlock = useCallback((key: string, text: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedBlockKey(key);
    setTimeout(() => {
      setCopiedBlockKey((curr) => (curr === key ? null : curr));
    }, 1500);
  }, []);

  const workspaceFileCount = useMemo(() => Object.keys(workspaceFiles).length, [workspaceFiles]);
  const freeModelsList = useMemo(() => models.filter((m) => m.isFree), [models]);

  // Live Side-by-Side Race Mode
  const [raceMode, setRaceMode] = useState(false);
  const [raceLeft, setRaceLeft] = useState<RaceColumnState | null>(null);
  const [raceRight, setRaceRight] = useState<RaceColumnState | null>(null);

  // API & Clients Tab State
  const [clientTab, setClientTab] = useState<ClientSnippetId>('curl');
  const [copiedSnippet, setCopiedSnippet] = useState(false);
  const [rawApiRunning, setRawApiRunning] = useState(false);
  const [rawApiFrames, setRawApiFrames] = useState<string[]>([]);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
      localStorage.setItem('omniroute-theme', 'dark');
    } else {
      root.classList.remove('dark');
      localStorage.setItem('omniroute-theme', 'light');
    }
  }, [darkMode]);

  // Subscribe to real-time SSE telemetry stream
  useEffect(() => {
    let active = true;
    const es = new EventSource('/api/omniroute/events');

    es.onopen = () => {
      if (active) setSseConnected(true);
    };

    es.onerror = () => {
      if (active) setSseConnected(false);
    };

    const onMetrics = (evt: MessageEvent) => {
      try {
        const data = JSON.parse(evt.data) as GatewaySnapshot;
        if (!active) return;
        setSnapshot(data);
        setSseConnected(true);
      } catch {
        // ignore malformed frame
      }
    };

    const onHistory = (evt: MessageEvent) => {
      try {
        const data = JSON.parse(evt.data) as {
          action?: string;
          record?: HistoryRecordItem;
          id?: string;
        };
        if (!active) return;
        if (data.action === 'added' && data.record) {
          setHistoryRecords((prev) => {
            const next = [data.record!, ...prev.filter((r) => r.id !== data.record!.id)].slice(
              0,
              120
            );
            persistHistoryBackup(next);
            return next;
          });
        } else if (data.action === 'deleted' && data.id) {
          setHistoryRecords((prev) => {
            const next = prev.filter((r) => r.id !== data.id);
            persistHistoryBackup(next);
            return next;
          });
        } else if (data.action === 'cleared') {
          setHistoryRecords([]);
          persistHistoryBackup([]);
        }
      } catch {
        // ignore malformed frame
      }
    };

    es.addEventListener('metrics', onMetrics as EventListener);
    es.addEventListener('history', onHistory as EventListener);

    // Also pull initial state snapshot & persisted history immediately
    void loadHistory();
    fetch('/api/omniroute/state')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: GatewaySnapshot | null) => {
        if (active && data) {
          setSnapshot(data);
          setSmartRouting(data.config.smartRouting);
          setQuotaFallback(data.config.quotaFallback);
          setResponseCache(data.config.responseCache);
          setTokenCompression(data.config.tokenCompression);
        }
      })
      .catch(() => {
        // non-blocking
      });

    return () => {
      active = false;
      es.removeEventListener('metrics', onMetrics as EventListener);
      es.removeEventListener('history', onHistory as EventListener);
      es.close();
    };
  }, [loadHistory, persistHistoryBackup]);

  // Load live model catalog
  const loadModels = useCallback(async () => {
    setLoadingModels(true);
    try {
      const res = await fetch('/api/omniroute/models');
      if (res.ok) {
        const data = (await res.json()) as {
          models?: OmniRouteModel[];
          providers?: string[];
        };
        if (Array.isArray(data.models)) setModels(data.models);
        if (Array.isArray(data.providers)) setProviders(data.providers);
      }
    } finally {
      setLoadingModels(false);
    }
  }, []);

  useEffect(() => {
    void loadModels();
  }, [loadModels]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [turns]);

  const syncConfigToServer = useCallback(async (patch: Partial<GatewayConfig>) => {
    try {
      await fetch('/api/omniroute/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
    } catch {
      // non-blocking
    }
  }, []);

  const handleClearCache = async () => {
    try {
      await fetch('/api/omniroute/cache/clear', { method: 'POST' });
    } catch {
      // non-blocking
    }
  };

  const selectableModels = useMemo(() => {
    return freeOnly ? models.filter((m) => m.isFree) : models;
  }, [models, freeOnly]);

  const isUncensoredModel = useCallback((m: OmniRouteModel) => {
    const hay = `${m.id} ${m.name} ${m.description}`.toLowerCase();
    return (
      m.provider === 'open-weights' ||
      m.provider === 'aihorde' ||
      /heretic|uncensored|abliterated|stheno|cydonia|skyfall|meromero|goliath|lunaris|rocinante|glm-steam|unfiltered/.test(
        hay
      )
    );
  }, []);

  const groupedChatModels = useMemo(() => {
    const uncensored: OmniRouteModel[] = [];
    const coding: OmniRouteModel[] = [];
    const horde: OmniRouteModel[] = [];
    const standard: OmniRouteModel[] = [];
    for (const m of selectableModels) {
      if (m.id.startsWith('aihorde/')) {
        horde.push(m);
      } else if (isUncensoredModel(m)) {
        uncensored.push(m);
      } else if (
        /code|coder|deepseek|qwen|flint|toolcall|vision|ultra|nemotron/.test(m.id.toLowerCase())
      ) {
        coding.push(m);
      } else {
        standard.push(m);
      }
    }
    return { uncensored, coding, horde, standard };
  }, [selectableModels, isUncensoredModel]);

  const filteredDirectoryModels = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    return models.filter((m) => {
      if (freeOnly && !m.isFree) return false;
      if (uncensoredOnly && !isUncensoredModel(m)) return false;
      if (providerFilter !== 'all' && m.provider !== providerFilter) return false;
      if (
        q &&
        !m.id.toLowerCase().includes(q) &&
        !m.name.toLowerCase().includes(q) &&
        !m.provider.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [models, freeOnly, uncensoredOnly, providerFilter, modelSearch, isUncensoredModel]);

  const handleStopStreaming = () => {
    activeAbortRef.current?.abort();
    activeAbortRef.current = null;
    setIsStreaming(false);
    setTurns((prev) => prev.map((t) => (t.streaming ? { ...t, streaming: false } : t)));
    setRaceLeft((prev) => (prev ? { ...prev, streaming: false } : null));
    setRaceRight((prev) => (prev ? { ...prev, streaming: false } : null));
  };

  const sendPrompt = async (overridePrompt?: string) => {
    const text = (overridePrompt ?? promptInput).trim();
    if (!text || isStreaming) return;
    if (!overridePrompt) setPromptInput('');

    const controller = new AbortController();
    activeAbortRef.current = controller;
    setIsStreaming(true);

    if (raceMode) {
      const leftModel = primaryModel;
      const rightModel =
        fallbackModel && fallbackModel !== primaryModel
          ? fallbackModel
          : primaryModel === 'google/gemini-4-hydrogen'
            ? 'openrouter/auto'
            : 'google/gemini-4-hydrogen';

      setRaceLeft({
        model: leftModel,
        resolvedModel: leftModel,
        content: '',
        streaming: true,
        ttftMs: 0,
        latencyMs: 0,
        tokensPerSec: 0,
        cacheHit: false,
      });
      setRaceRight({
        model: rightModel,
        resolvedModel: rightModel,
        content: '',
        streaming: true,
        ttftMs: 0,
        latencyMs: 0,
        tokensPerSec: 0,
        cacheHit: false,
      });

      const effectiveSystem = [
        systemPrompt.trim(),
        fullCodeMode
          ? 'STRICT FULL-CODE CONTRACT: Write 100% COMPLETE, end-to-end runnable code with zero placeholders, zero TODOs, and zero "// ..." omissions. Wrap every file in a named code fence like ```ts file="app.ts".'
          : '',
      ]
        .filter(Boolean)
        .join('\n\n');

      const baseMessages = [
        ...(effectiveSystem ? [{ role: 'system', content: effectiveSystem }] : []),
        { role: 'user', content: text },
      ];

      await Promise.allSettled([
        consumeOmniRouteSse(
          {
            model: leftModel,
            fallbackModels: quotaFallback ? [rightModel] : [],
            messages: baseMessages,
            maxTokens: fullCodeMode ? 16384 : 8192,
            smartRouting,
            quotaFallback,
            responseCache,
            tokenCompression,
          },
          controller.signal,
          {
            onMeta: (meta) =>
              setRaceLeft((prev) =>
                prev
                  ? {
                      ...prev,
                      resolvedModel: meta.resolvedModel || prev.resolvedModel,
                      providerRoute: meta.providerRoute,
                      cacheHit: Boolean(meta.cacheHit),
                    }
                  : null
              ),
            onDelta: (chunk, ttftMs, resolvedModel) =>
              setRaceLeft((prev) =>
                prev
                  ? {
                      ...prev,
                      content: prev.content + chunk,
                      ttftMs: prev.ttftMs || ttftMs || 0,
                      resolvedModel: resolvedModel || prev.resolvedModel,
                    }
                  : null
              ),
            onDone: (trace) =>
              setRaceLeft((prev) =>
                prev
                  ? {
                      ...prev,
                      streaming: false,
                      resolvedModel: trace.resolvedModel,
                      providerRoute: trace.providerRoute,
                      ttftMs: trace.ttftMs,
                      latencyMs: trace.latencyMs,
                      tokensPerSec: trace.tokensPerSec,
                      cacheHit: trace.cacheHit,
                    }
                  : null
              ),
            onError: (err) =>
              setRaceLeft((prev) => (prev ? { ...prev, streaming: false, error: err } : null)),
          }
        ),
        consumeOmniRouteSse(
          {
            model: rightModel,
            fallbackModels: quotaFallback ? [leftModel] : [],
            messages: baseMessages,
            maxTokens: fullCodeMode ? 16384 : 8192,
            smartRouting,
            quotaFallback,
            responseCache,
            tokenCompression,
          },
          controller.signal,
          {
            onMeta: (meta) =>
              setRaceRight((prev) =>
                prev
                  ? {
                      ...prev,
                      resolvedModel: meta.resolvedModel || prev.resolvedModel,
                      providerRoute: meta.providerRoute,
                      cacheHit: Boolean(meta.cacheHit),
                    }
                  : null
              ),
            onDelta: (chunk, ttftMs, resolvedModel) =>
              setRaceRight((prev) =>
                prev
                  ? {
                      ...prev,
                      content: prev.content + chunk,
                      ttftMs: prev.ttftMs || ttftMs || 0,
                      resolvedModel: resolvedModel || prev.resolvedModel,
                    }
                  : null
              ),
            onDone: (trace) =>
              setRaceRight((prev) =>
                prev
                  ? {
                      ...prev,
                      streaming: false,
                      resolvedModel: trace.resolvedModel,
                      providerRoute: trace.providerRoute,
                      ttftMs: trace.ttftMs,
                      latencyMs: trace.latencyMs,
                      tokensPerSec: trace.tokensPerSec,
                      cacheHit: trace.cacheHit,
                    }
                  : null
              ),
            onError: (err) =>
              setRaceRight((prev) => (prev ? { ...prev, streaming: false, error: err } : null)),
          }
        ),
      ]);

      setIsStreaming(false);
      activeAbortRef.current = null;
      return;
    }

    const userTurn: ChatTurn = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: text,
    };
    const assistantId = `a-${Date.now() + 1}`;
    const assistantTurn: ChatTurn = {
      id: assistantId,
      role: 'assistant',
      content: '',
      streaming: true,
      resolvedModel: primaryModel,
    };

    const effectiveSystem = [
      systemPrompt.trim(),
      fullCodeMode
        ? 'STRICT FULL-CODE CONTRACT: Write 100% COMPLETE, end-to-end runnable code with zero placeholders, zero TODOs, and zero "// ..." omissions. Wrap every file in a named code fence like ```ts file="app.ts".'
        : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    const historyMessages = [
      ...(effectiveSystem ? [{ role: 'system', content: effectiveSystem }] : []),
      ...turns
        .filter((t) => !t.error && t.content.trim().length > 0)
        .slice(-10)
        .map((t) => ({ role: t.role, content: t.content })),
      { role: 'user', content: text },
    ];

    setTurns((prev) => [...prev, userTurn, assistantTurn]);
    let streamedFullContent = '';

    try {
      await consumeOmniRouteSse(
        {
          model: primaryModel,
          fallbackModels: quotaFallback && fallbackModel ? [fallbackModel] : [],
          messages: historyMessages,
          maxTokens: fullCodeMode ? 16384 : 8192,
          smartRouting,
          quotaFallback,
          responseCache,
          tokenCompression,
        },
        controller.signal,
        {
          onMeta: (meta) => {
            setTurns((prev) =>
              prev.map((t) =>
                t.id === assistantId
                  ? {
                      ...t,
                      resolvedModel: meta.resolvedModel || t.resolvedModel,
                      providerRoute: meta.providerRoute,
                      cacheHit: meta.cacheHit,
                      failoverUsed: meta.failoverUsed,
                      failoverReason: meta.failoverReason,
                    }
                  : t
              )
            );
          },
          onDelta: (chunk, ttftMs, resolvedModel) => {
            streamedFullContent += chunk;
            setTurns((prev) =>
              prev.map((t) =>
                t.id === assistantId
                  ? {
                      ...t,
                      content: t.content + chunk,
                      ttftMs: t.ttftMs || ttftMs,
                      resolvedModel: resolvedModel || t.resolvedModel,
                    }
                  : t
              )
            );
          },
          onDone: (trace) => {
            const extracted = extractCodeBlocksAsFiles(streamedFullContent);
            if (extracted.length > 0) {
              const batch: Record<string, string> = {};
              for (const fileObj of extracted) {
                batch[fileObj.filename] = fileObj.code;
              }
              handleUpsertManyWorkspaceFiles(batch);
            }
            setTurns((prev) =>
              prev.map((t) =>
                t.id === assistantId
                  ? {
                      ...t,
                      streaming: false,
                      resolvedModel: trace.resolvedModel,
                      providerRoute: trace.providerRoute,
                      ttftMs: trace.ttftMs,
                      latencyMs: trace.latencyMs,
                      tokensPerSec: trace.tokensPerSec,
                      totalTokens: trace.totalTokens,
                      cacheHit: trace.cacheHit,
                      failoverUsed: trace.failoverUsed,
                      failoverReason: trace.failoverReason,
                    }
                  : t
              )
            );
          },
          onError: (errMsg) => {
            setTurns((prev) =>
              prev.map((t) =>
                t.id === assistantId
                  ? { ...t, streaming: false, error: errMsg, providerRoute: 'error' }
                  : t
              )
            );
          },
        }
      );
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        const msg = err instanceof Error ? err.message : 'Network error during streaming.';
        setTurns((prev) =>
          prev.map((t) =>
            t.id === assistantId ? { ...t, streaming: false, error: msg, providerRoute: 'error' } : t
          )
        );
      }
    } finally {
      setIsStreaming(false);
      activeAbortRef.current = null;
    }
  };

  const handleContinueTurn = async (turnId: string) => {
    const target = turns.find((t) => t.id === turnId);
    if (!target || !target.content.trim() || isStreaming) return;

    const controller = new AbortController();
    activeAbortRef.current = controller;
    setIsStreaming(true);
    setTurns((prev) =>
      prev.map((t) => (t.id === turnId ? { ...t, streaming: true, error: undefined } : t))
    );

    let appendedContent = target.content;
    const tailSnippet = target.content.slice(-6500);
    const modelToUse = target.resolvedModel || primaryModel;

    try {
      await consumeOmniRouteSse(
        {
          model: modelToUse,
          fallbackModels: quotaFallback && fallbackModel ? [fallbackModel] : [],
          messages: [
            {
              role: 'system',
              content:
                'Continue generating complete runnable code seamlessly from the exact last character without repeating earlier lines or leaving placeholders. Close all open fenced blocks cleanly.',
            },
            {
              role: 'user',
              content: `Continue directly from the exact end of this previous output and finish all remaining code:\n\n${tailSnippet}`,
            },
          ],
          maxTokens: 16384,
          smartRouting,
          quotaFallback,
          responseCache: false,
          tokenCompression,
        },
        controller.signal,
        {
          onDelta: (chunk) => {
            appendedContent += chunk;
            setTurns((prev) =>
              prev.map((t) => (t.id === turnId ? { ...t, content: t.content + chunk } : t))
            );
          },
          onDone: (trace) => {
            const extracted = extractCodeBlocksAsFiles(appendedContent);
            if (extracted.length > 0) {
              const batch: Record<string, string> = {};
              for (const fileObj of extracted) {
                batch[fileObj.filename] = fileObj.code;
              }
              handleUpsertManyWorkspaceFiles(batch);
            }
            setTurns((prev) =>
              prev.map((t) =>
                t.id === turnId
                  ? {
                      ...t,
                      streaming: false,
                      latencyMs: trace.latencyMs,
                      tokensPerSec: trace.tokensPerSec,
                      totalTokens: (t.totalTokens || 0) + trace.totalTokens,
                    }
                  : t
              )
            );
          },
          onError: (errMsg) => {
            setTurns((prev) =>
              prev.map((t) => (t.id === turnId ? { ...t, streaming: false, error: errMsg } : t))
            );
          },
        }
      );
    } finally {
      setIsStreaming(false);
      activeAbortRef.current = null;
    }
  };

  // Live raw /v1/chat/completions OpenAI-compatible wire test
  const handleRunRawOpenAiStreamTest = async () => {
    setRawApiRunning(true);
    setRawApiFrames([]);
    try {
      const res = await fetch('/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: primaryModel,
          stream: true,
          messages: [
            { role: 'user', content: 'Respond with a 1-sentence confirmation that OmniRoute SSE streaming is live.' },
          ],
        }),
      });
      if (!res.ok || !res.body) {
        setRawApiFrames([`HTTP ${res.status} — endpoint error`]);
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        const nonEmpty = lines.map((l) => l.trim()).filter(Boolean);
        if (nonEmpty.length > 0) {
          setRawApiFrames((prev) => [...prev.slice(-40), ...nonEmpty]);
        }
      }
    } catch (err) {
      setRawApiFrames([err instanceof Error ? err.message : 'Request failed']);
    } finally {
      setRawApiRunning(false);
    }
  };

  const gatewayBaseUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/v1` : 'http://localhost:3000/v1';

  const clientSnippet = useMemo(() => {
    if (clientTab === 'curl') {
      return `curl -N ${gatewayBaseUrl}/chat/completions \\\n  -H "Content-Type: application/json" \\\n  -d '{\n    "model": "${primaryModel}",\n    "stream": true,\n    "messages": [{"role": "user", "content": "Hello from OmniRoute real-time gateway!"}]\n  }'`;
    }
    if (clientTab === 'claude-code') {
      return `export ANTHROPIC_BASE_URL="${gatewayBaseUrl}"\nexport OPENAI_BASE_URL="${gatewayBaseUrl}"\nexport OPENAI_MODEL="${primaryModel}"\nclaude "Inspect codebase and propose optimizations"`;
    }
    if (clientTab === 'cursor') {
      return `{\n  "openai.baseUrl": "${gatewayBaseUrl}",\n  "model": "${primaryModel}",\n  "fallback": "${fallbackModel}",\n  "smartRouting": ${smartRouting},\n  "responseCache": ${responseCache}\n}`;
    }
    if (clientTab === 'cline') {
      return `API Provider: OpenAI Compatible\nBase URL: ${gatewayBaseUrl}\nModel ID: ${primaryModel}\nFallback Route: ${fallbackModel}`;
    }
    if (clientTab === 'codex') {
      return `OPENAI_BASE_URL="${gatewayBaseUrl}" \\\nOPENAI_MODEL="${primaryModel}" \\\ncodex --approval-mode suggest`;
    }
    return `import OpenAI from "openai";\n\nconst client = new OpenAI({\n  baseURL: "${gatewayBaseUrl}",\n  apiKey: "omniroute-gateway",\n});\n\nconst stream = await client.chat.completions.create({\n  model: "${primaryModel}",\n  stream: true,\n  messages: [{ role: "user", content: "Stream live tokens through OmniRoute" }],\n});\n\nfor await (const chunk of stream) {\n  process.stdout.write(chunk.choices[0]?.delta?.content ?? "");\n}`;
  }, [clientTab, gatewayBaseUrl, primaryModel, fallbackModel, smartRouting, responseCache]);

  const chartData = useMemo(() => {
    if (!snapshot?.traces) return [];
    return [...snapshot.traces]
      .filter((t) => t.status === 'completed')
      .slice(0, 16)
      .reverse()
      .map((t, idx) => ({
        req: `#${idx + 1}`,
        ttftMs: t.ttftMs,
        tokSec: t.tokensPerSec,
        latencyMs: t.latencyMs,
      }));
  }, [snapshot]);

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Focused OmniRoute Top Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs">
        <div className="max-w-[1380px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0">
              <Route className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
                  OmniRoute
                </span>
                <span className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                  {sseConnected ? '· Realtime SSE' : '· Reconnecting'}
                </span>
              </div>
            </div>
          </div>

          <nav className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg overflow-x-auto">
            {(
              [
                ['stream', 'Live Stream', Zap],
                [
                  'army',
                  workspaceFileCount > 0 ? `Agent Army (${workspaceFileCount} files)` : 'Agent Army & Files',
                  Users,
                ],
                ['tools', 'AI Tools (8)', Wrench],
                [
                  'history',
                  historyRecords.length > 0 ? `History (${historyRecords.length})` : 'History',
                  Clock,
                ],
                ['models', `Models (${models.length || '...'})`, Layers],
                ['telemetry', 'Telemetry', Activity],
                ['api', 'API & Clients', Code2],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  activeTab === id
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            {workspaceFileCount > 0 && (
              <button
                type="button"
                onClick={() => void exportWorkspaceAsZip('omniroute-workspace', workspaceFiles)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors whitespace-nowrap"
                title="Download all workspace files as a ZIP archive"
              >
                <Archive className="w-3.5 h-3.5" />
                Download .zip ({workspaceFileCount})
              </button>
            )}
            <span className="hidden xl:inline font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              {snapshot ? `${snapshot.totalRequests} reqs · ${formatUptime(snapshot.uptimeSec)}` : 'Booting...'}
            </span>
            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              className="p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
              aria-label="Toggle theme"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-[1380px] mx-auto px-4 sm:px-6 py-5 space-y-5">
        {/* Live Realtime KPI Bar (updates live via SSE) */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="p-3.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Active Streams</p>
            <p className="font-display text-lg font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
              {snapshot?.activeStreams ?? 0}
            </p>
          </div>
          <div className="p-3.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Avg TTFT</p>
            <p className="font-display text-lg font-bold text-blue-600 dark:text-blue-400 tabular-nums mt-0.5">
              {snapshot?.avgTtftMs ? `${snapshot.avgTtftMs} ms` : '—'}
            </p>
          </div>
          <div className="p-3.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Throughput</p>
            <p className="font-display text-lg font-bold text-emerald-600 dark:text-emerald-400 tabular-nums mt-0.5">
              {snapshot?.avgTokensPerSec ? `${snapshot.avgTokensPerSec} tok/s` : '—'}
            </p>
          </div>
          <div className="p-3.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Cache Hit Rate</p>
            <p className="font-display text-lg font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
              {snapshot ? `${snapshot.cacheHitRate}%` : '0%'}
            </p>
          </div>
          <div className="p-3.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Live Catalog</p>
            <p className="font-display text-lg font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
              {models.length} models
            </p>
          </div>
          <div className="p-3.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Total Tokens</p>
            <p className="font-display text-lg font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
              {(snapshot?.totalTokensProcessed ?? 0).toLocaleString()}
            </p>
          </div>
        </div>

        {/* TAB 1: LIVE STREAM PLAYGROUND & REALTIME ROUTING */}
        {activeTab === 'stream' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Left 8 cols: Real-time Token-by-Token Stream Chat / Side-by-Side Race */}
            <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col overflow-hidden min-h-[600px]">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <Zap className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                    <span className="text-xs font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                      {raceMode ? 'Dual-Route Race' : 'Select Model & Talk'}
                    </span>
                    <select
                      aria-label="Active chat model"
                      value={primaryModel}
                      onChange={(e) => {
                        setPrimaryModel(e.target.value);
                        void syncConfigToServer({ defaultModel: e.target.value });
                      }}
                      className="flex-1 min-w-[200px] max-w-[380px] px-2.5 py-1 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                    >
                      <option value="openrouter/auto">openrouter/auto (Smart Auto Router)</option>
                      {groupedChatModels.uncensored.length > 0 && (
                        <optgroup label={`Uncensored & Open-Weights (${groupedChatModels.uncensored.length})`}>
                          {groupedChatModels.uncensored.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name} [{m.id}]
                            </option>
                          ))}
                        </optgroup>
                      )}
                      {groupedChatModels.coding.length > 0 && (
                        <optgroup label={`Coding, Reasoning & Vision (${groupedChatModels.coding.length})`}>
                          {groupedChatModels.coding.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name} [{m.id}]
                            </option>
                          ))}
                        </optgroup>
                      )}
                      {groupedChatModels.horde.length > 0 && (
                        <optgroup label={`Live AI Horde Workers (${groupedChatModels.horde.length})`}>
                          {groupedChatModels.horde.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.id}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      {groupedChatModels.standard.length > 0 && (
                        <optgroup label={`Other Live Routes (${groupedChatModels.standard.length})`}>
                          {groupedChatModels.standard.slice(0, 80).map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.id}
                            </option>
                          ))}
                        </optgroup>
                      )}
                    </select>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setFullCodeMode((v) => !v)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                        fullCodeMode
                          ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                      title="Enforces complete untruncated code generation (up to 16K tokens) and auto-saves generated files"
                    >
                      <Code2 className="w-3.5 h-3.5" />
                      {fullCodeMode ? 'Full Code: ON' : 'Full Code: OFF'}
                    </button>

                    <button
                      type="button"
                      onClick={() => setRaceMode((r) => !r)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border transition-colors ${
                        raceMode
                          ? 'bg-blue-50 dark:bg-blue-950/50 border-blue-300 dark:border-blue-800 text-blue-700 dark:text-blue-300'
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-blue-400'
                      }`}
                    >
                      <ArrowRightLeft className="w-3.5 h-3.5" />
                      {raceMode ? 'Race Mode On' : 'Compare 2 Routes'}
                    </button>

                    {turns.length > 0 && !raceMode && (
                      <button
                        type="button"
                        onClick={() => setTurns([])}
                        className="inline-flex items-center gap-1 px-2 py-1 text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Clear
                      </button>
                    )}
                  </div>
                </div>

                {/* 1-Click Uncensored & Coding Model Switch Chips */}
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                    Quick switch:
                  </span>
                  {(
                    [
                      ['omniroute/uncensored-max-free', 'Heretic 31B'],
                      ['omniroute/cydonia-24b-heretic-free', 'Cydonia 24B'],
                      ['omniroute/skyfall-31b-free', 'Skyfall 31B'],
                      ['omniroute/goliath-120b-free', 'Goliath 120B'],
                      ['omniroute/glm-steam-320b-free', 'GLM-Steam 320B'],
                      ['omniroute/qwen4-35b-free', 'Qwen4 35B'],
                      ['omniroute/heretic-thinking-free', 'Heretic Think'],
                      ['omniroute/stheno-creative-free', 'Stheno 8B'],
                      ['omniroute/deepseek-r1-free', 'DeepSeek R1'],
                      ['omniroute/coder-free', 'Coder Cascade'],
                      ['google/gemini-3.5-flash-lite', 'Gemini Flash Lite'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        setPrimaryModel(id);
                        void syncConfigToServer({ defaultModel: id });
                      }}
                      className={`px-2 py-0.5 text-[11px] font-medium rounded border whitespace-nowrap shrink-0 transition-colors ${
                        primaryModel === id
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-blue-400'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Quick Prompts Strip */}
              <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50 flex items-center gap-1.5 overflow-x-auto">
                <span className="text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                  Instant test:
                </span>
                {QUICK_PROMPTS.map((q, idx) => (
                  <button
                    key={idx}
                    type="button"
                    disabled={isStreaming}
                    onClick={() => void sendPrompt(q)}
                    className="px-2.5 py-1 text-[11px] text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-400 disabled:opacity-50 rounded-md whitespace-nowrap shrink-0"
                  >
                    {q.slice(0, 44)}...
                  </button>
                ))}
              </div>

              {/* Stream Output Viewport */}
              {raceMode ? (
                <div className="flex-1 p-4 grid grid-cols-1 md:grid-cols-2 gap-4 overflow-y-auto">
                  {[
                    { label: 'Route A (Primary)', state: raceLeft },
                    { label: 'Route B (Fallback / Direct)', state: raceRight },
                  ].map(({ label, state }) => (
                    <div
                      key={label}
                      className="border border-slate-200 dark:border-slate-800 rounded-xl bg-slate-50 dark:bg-slate-950 flex flex-col overflow-hidden min-h-[360px]"
                    >
                      <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">{label}</p>
                          <p className="text-xs font-mono font-semibold text-slate-900 dark:text-white truncate">
                            {state?.resolvedModel || (label.includes('A') ? primaryModel : fallbackModel)}
                          </p>
                        </div>
                        {state && (
                          <div className="text-right font-mono text-[11px] tabular-nums shrink-0">
                            <p className="text-blue-600 dark:text-blue-400">
                              {state.ttftMs ? `TTFT ${state.ttftMs}ms` : state.streaming ? 'Streaming...' : '—'}
                            </p>
                            <p className="text-emerald-600 dark:text-emerald-400">
                              {state.tokensPerSec ? `${state.tokensPerSec} tok/s` : state.cacheHit ? 'CACHE' : ''}
                            </p>
                          </div>
                        )}
                      </div>
                      <div className="p-3.5 flex-1 overflow-y-auto">
                        {state?.error ? (
                          <p className="text-xs text-red-600 dark:text-red-400">{state.error}</p>
                        ) : state?.content ? (
                          <pre className="text-xs font-sans text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                            {state.content}
                            {state.streaming && <span className="inline-block w-1.5 h-3.5 ml-0.5 bg-blue-500 animate-pulse align-middle" />}
                          </pre>
                        ) : (
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            Send a prompt below to race both routes live token-by-token.
                          </p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex-1 p-4 space-y-4 overflow-y-auto max-h-[460px]">
                  {turns.length === 0 ? (
                    <div className="h-full min-h-[340px] flex flex-col items-center justify-center text-center px-6 space-y-3">
                      <Route className="w-8 h-8 text-blue-600 dark:text-blue-400" />
                      <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                        OmniRoute Real-Time Gateway Ready
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md leading-relaxed">
                        Send any prompt below or click an instant test chip to stream live tokens with real-time TTFT, throughput metrics, automatic quota failover, and edge response caching.
                      </p>
                    </div>
                  ) : (
                    turns.map((turn) => (
                      <div
                        key={turn.id}
                        className={`rounded-xl border p-3.5 space-y-2 ${
                          turn.role === 'user'
                            ? 'bg-blue-50/60 dark:bg-blue-950/25 border-blue-200 dark:border-blue-900/60 ml-8'
                            : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 mr-4'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                          <span className="font-semibold text-slate-700 dark:text-slate-300">
                            {turn.role === 'user' ? 'You' : turn.resolvedModel || 'OmniRoute'}
                          </span>
                          {turn.role === 'assistant' && (
                            <div className="flex items-center gap-2">
                              <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                                {formatRouteLabel(turn.providerRoute)}
                                {turn.ttftMs ? ` · TTFT ${turn.ttftMs}ms` : ''}
                                {turn.latencyMs ? ` · ${turn.latencyMs}ms` : ''}
                                {turn.tokensPerSec ? ` · ${turn.tokensPerSec} tok/s` : ''}
                                {turn.totalTokens ? ` · ${turn.totalTokens} tok` : ''}
                              </span>
                              {turn.content && !turn.streaming && (
                                <>
                                  <button
                                    type="button"
                                    disabled={isStreaming}
                                    onClick={() => void handleContinueTurn(turn.id)}
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 hover:border-blue-400 disabled:opacity-40 rounded whitespace-nowrap"
                                    title="Continue generating if output stopped before finishing the full file"
                                  >
                                    <Play className="w-2.5 h-2.5" />
                                    Continue Code
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleCopyBlock(`turn-${turn.id}`, turn.content)}
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-blue-400 rounded"
                                  >
                                    {copiedBlockKey === `turn-${turn.id}` ? (
                                      <>
                                        <Check className="w-3 h-3 text-emerald-500" />
                                        Copied
                                      </>
                                    ) : (
                                      <>
                                        <Copy className="w-3 h-3" />
                                        Copy
                                      </>
                                    )}
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                        </div>
                        {turn.failoverUsed && turn.failoverReason && (
                          <p className="text-[11px] font-mono text-amber-600 dark:text-amber-400">
                            Failover: {turn.failoverReason}
                          </p>
                        )}
                        {turn.error ? (
                          <p className="text-xs text-red-600 dark:text-red-400">{turn.error}</p>
                        ) : turn.role === 'assistant' && turn.content.includes('```') ? (
                          <div className="space-y-2.5">
                            {splitMarkdownCodeSegments(turn.content).map((seg, segIdx) => {
                              if (seg.type === 'text') {
                                return (
                                  <pre
                                    key={segIdx}
                                    className="text-xs font-sans text-slate-800 dark:text-slate-100 whitespace-pre-wrap leading-relaxed"
                                  >
                                    {seg.content}
                                  </pre>
                                );
                              }
                              const filename = seg.filename || `snippet-${segIdx + 1}.txt`;
                              const language = seg.language || 'text';
                              const blockKey = `${turn.id}-code-${segIdx}`;
                              const savedInWs = Boolean(workspaceFiles[filename]);
                              return (
                                <div
                                  key={segIdx}
                                  className="rounded-lg border border-slate-700 bg-slate-950 overflow-hidden"
                                >
                                  <div className="px-3 py-1.5 bg-slate-900 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                                    <span className="font-mono text-[11px] text-slate-200 truncate">
                                      {filename}{' '}
                                      <span className="text-slate-500">({language})</span>
                                    </span>
                                    <div className="flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => handleCopyBlock(blockKey, seg.content)}
                                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono text-slate-200 bg-slate-800 hover:bg-slate-700 rounded"
                                      >
                                        {copiedBlockKey === blockKey ? (
                                          <>
                                            <Check className="w-3 h-3 text-emerald-400" />
                                            Copied
                                          </>
                                        ) : (
                                          <>
                                            <Copy className="w-3 h-3" />
                                            Copy Code
                                          </>
                                        )}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          handleUpsertWorkspaceFile(filename, seg.content);
                                          setPreviewModalFile({ path: filename, content: seg.content });
                                        }}
                                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono text-sky-300 bg-sky-950/70 hover:bg-sky-900/70 border border-sky-800/70 rounded"
                                      >
                                        <Eye className="w-3 h-3" />
                                        Preview
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleUpsertWorkspaceFile(filename, seg.content)
                                        }
                                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono text-emerald-300 bg-emerald-950/70 hover:bg-emerald-900/70 border border-emerald-800/70 rounded"
                                      >
                                        <FilePlus className="w-3 h-3" />
                                        {savedInWs ? 'Update File' : 'Save File'}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          downloadSingleFile(filename, seg.content)
                                        }
                                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono text-blue-300 bg-blue-950/70 hover:bg-blue-900/70 border border-blue-800/70 rounded"
                                      >
                                        <Download className="w-3 h-3" />
                                        Download
                                      </button>
                                    </div>
                                  </div>
                                  <pre className="p-3 text-[11px] font-mono text-slate-100 overflow-x-auto max-h-72 leading-relaxed">
                                    {seg.content}
                                  </pre>
                                </div>
                              );
                            })}
                            {turn.streaming && (
                              <span className="inline-block w-1.5 h-3.5 bg-blue-500 animate-pulse align-middle" />
                            )}
                          </div>
                        ) : (
                          <pre className="text-xs font-sans text-slate-800 dark:text-slate-100 whitespace-pre-wrap leading-relaxed">
                            {turn.content || (turn.streaming ? 'Connecting stream...' : '')}
                            {turn.streaming && (
                              <span className="inline-block w-1.5 h-3.5 ml-0.5 bg-blue-500 animate-pulse align-middle" />
                            )}
                          </pre>
                        )}
                      </div>
                    ))
                  )}
                  <div ref={chatEndRef} />
                </div>
              )}

              {/* Prompt Composer */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void sendPrompt();
                }}
                className="p-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex gap-2"
              >
                <input
                  type="text"
                  value={promptInput}
                  onChange={(e) => setPromptInput(e.target.value)}
                  placeholder={
                    raceMode
                      ? 'Send one prompt to race Primary vs Fallback routes live...'
                      : 'Ask anything — streams live token-by-token through OmniRoute...'
                  }
                  className="flex-1 px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                />
                {isStreaming ? (
                  <button
                    type="button"
                    onClick={handleStopStreaming}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg shrink-0"
                  >
                    <Square className="w-3.5 h-3.5" />
                    Stop
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={!promptInput.trim()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg shrink-0"
                  >
                    <Send className="w-3.5 h-3.5" />
                    Stream
                  </button>
                )}
              </form>
            </div>

            {/* Right 4 cols: Live Routing Controls + Real-Time SSE Request Stream */}
            <div className="lg:col-span-4 space-y-4">
              <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <Cpu className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    Live Routing Engine
                  </h3>
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={freeOnly}
                      onChange={(e) => setFreeOnly(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    Free routes only
                  </label>
                </div>

                {/* 1-Click Free AI Model Quick-Switch */}
                {freeModelsList.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-500 dark:text-slate-400">
                        Quick Free Models ({freeModelsList.length} live)
                      </span>
                      <button
                        type="button"
                        onClick={() => setActiveTab('models')}
                        className="text-blue-600 dark:text-blue-400 hover:underline font-medium"
                      >
                        Browse all
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {freeModelsList.slice(0, 8).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => {
                            setPrimaryModel(m.id);
                            void syncConfigToServer({ defaultModel: m.id });
                          }}
                          className={`px-2 py-1.5 text-left rounded-md border font-mono text-[10px] truncate transition-colors ${
                            primaryModel === m.id
                              ? 'bg-blue-50 dark:bg-blue-950/50 border-blue-400 dark:border-blue-700 text-blue-700 dark:text-blue-300 font-semibold'
                              : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-blue-400'
                          }`}
                          title={`${m.name} (${m.id})`}
                        >
                          {m.id.replace(':free', '').replace('omniroute/', '')}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="space-y-2.5">
                  <div>
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                      Primary Route Model
                    </label>
                    <select
                      value={primaryModel}
                      onChange={(e) => {
                        setPrimaryModel(e.target.value);
                        void syncConfigToServer({ defaultModel: e.target.value });
                      }}
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                    >
                      <option value="openrouter/auto">openrouter/auto (OpenRouter Smart Auto)</option>
                      {selectableModels.slice(0, 180).map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.id} {m.directBuiltIn ? '(Direct)' : m.isFree ? '(Free)' : `($${m.promptPricePer1M}/1M)`}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                      Fallback Chain Target
                    </label>
                    <select
                      value={fallbackModel}
                      onChange={(e) => {
                        setFallbackModel(e.target.value);
                        void syncConfigToServer({ fallbackModel: e.target.value });
                      }}
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                    >
                      <option value="openrouter/auto">openrouter/auto (Smart Auto)</option>
                      {selectableModels.slice(0, 140).map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.id}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                      Gateway System Instruction
                    </label>
                    <textarea
                      rows={2}
                      value={systemPrompt}
                      onChange={(e) => setSystemPrompt(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 resize-none"
                    />
                  </div>
                </div>

                {/* Live Feature Switches */}
                <div className="grid grid-cols-2 gap-2 pt-1">
                  {(
                    [
                      ['Smart Routing', smartRouting, 'smartRouting', setSmartRouting],
                      ['Quota Failover', quotaFallback, 'quotaFallback', setQuotaFallback],
                      ['Response Cache', responseCache, 'responseCache', setResponseCache],
                      ['Compression', tokenCompression, 'tokenCompression', setTokenCompression],
                    ] as const
                  ).map(([label, enabled, key, setter]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        const next = !enabled;
                        setter(next);
                        void syncConfigToServer({ [key]: next });
                      }}
                      className={`px-2.5 py-2 text-left rounded-lg border text-xs transition-colors ${
                        enabled
                          ? 'bg-blue-50 dark:bg-blue-950/40 border-blue-300 dark:border-blue-800 text-blue-700 dark:text-blue-300 font-medium'
                          : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      <span className="block truncate">{label}</span>
                      <span className="text-[10px] font-mono opacity-80">
                        {enabled ? 'ACTIVE' : 'OFF'}
                      </span>
                    </button>
                  ))}
                </div>

                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  <span className="inline-flex items-center gap-1 tabular-nums">
                    <Database className="w-3 h-3" />
                    Cache: {snapshot?.cacheEntries ?? 0} entries
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleClearCache()}
                    className="text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    Flush Cache
                  </button>
                </div>
              </div>

              {/* Real-Time Live SSE Request Stream */}
              <div className="bg-slate-950 border border-slate-800 rounded-xl overflow-hidden">
                <div className="px-3.5 py-2.5 bg-slate-900 border-b border-slate-800 flex items-center justify-between gap-2">
                  <span className="text-xs font-mono font-semibold text-slate-100 flex items-center gap-1.5">
                    <Activity className="w-3.5 h-3.5 text-emerald-400" />
                    Live Request Stream
                  </span>
                  <span className="text-[10px] font-mono text-slate-400 tabular-nums">
                    {snapshot?.traces.length ?? 0} events
                  </span>
                </div>
                <div className="max-h-[260px] overflow-y-auto divide-y divide-slate-800/80 font-mono text-[11px]">
                  {!snapshot || snapshot.traces.length === 0 ? (
                    <p className="p-4 text-slate-500">
                      Waiting for live requests... send a prompt or hit /v1/chat/completions.
                    </p>
                  ) : (
                    snapshot.traces.slice(0, 12).map((tr) => (
                      <div key={tr.id} className="px-3.5 py-2 space-y-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={
                              tr.status === 'error'
                                ? 'text-red-400'
                                : tr.cacheHit
                                  ? 'text-sky-400'
                                  : tr.status === 'streaming'
                                    ? 'text-amber-300'
                                    : 'text-emerald-400'
                            }
                          >
                            {tr.status === 'streaming' ? 'STREAMING' : formatRouteLabel(tr.providerRoute)}
                          </span>
                          <span className="text-slate-400 tabular-nums">
                            {tr.ttftMs ? `${tr.ttftMs}ms` : '...'}
                            {tr.tokensPerSec ? ` · ${tr.tokensPerSec} t/s` : ''}
                          </span>
                        </div>
                        <p className="text-slate-200 truncate">{tr.resolvedModel}</p>
                        <p className="text-slate-500 truncate">{tr.promptPreview}</p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: AI AGENT ARMY & WORKSPACE FILE MANAGER */}
        {activeTab === 'army' && (
          <AgentArmyWorkspace
            models={models}
            workspaceFiles={workspaceFiles}
            activeFilePath={activeWorkspaceFile}
            onSetActiveFilePath={setActiveWorkspaceFile}
            onUpsertFile={handleUpsertWorkspaceFile}
            onUpsertManyFiles={handleUpsertManyWorkspaceFiles}
            onDeleteFile={handleDeleteWorkspaceFile}
            consumeStream={consumeOmniRouteSse}
            quotaFallback={quotaFallback}
            responseCache={responseCache}
            tokenCompression={tokenCompression}
          />
        )}

        {/* TAB 3: 8-IN-1 AI CODING & DEVELOPER TOOLS */}
        {activeTab === 'tools' && (
          <AiDevTools
            models={models}
            workspaceFiles={workspaceFiles}
            onSaveToWorkspace={handleUpsertWorkspaceFile}
            onPreviewFile={(filePath, content) => setPreviewModalFile({ path: filePath, content })}
            consumeStream={consumeOmniRouteSse}
            quotaFallback={quotaFallback}
            responseCache={responseCache}
            tokenCompression={tokenCompression}
          />
        )}

        {/* TAB 4: PERSISTENT HISTORY RECORD */}
        {activeTab === 'history' && (
          <HistoryRecordPanel
            records={historyRecords}
            loading={loadingHistory}
            onRefresh={() => void loadHistory()}
            onDeleteRecord={handleDeleteHistoryRecord}
            onClearAll={handleClearHistory}
            onRerunInStream={handleRerunFromHistory}
            onSaveToWorkspace={handleUpsertWorkspaceFile}
            onPreviewFile={(filePath, content) => setPreviewModalFile({ path: filePath, content })}
          />
        )}

        {/* TAB 4: LIVE MODELS DIRECTORY */}
        {activeTab === 'models' && (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 flex-1 min-w-[220px]">
                <Search className="w-4 h-4 text-slate-400 shrink-0" />
                <input
                  type="text"
                  value={modelSearch}
                  onChange={(e) => setModelSearch(e.target.value)}
                  placeholder="Search 300+ live models (deepseek, llama, qwen, claude, gemini)..."
                  className="flex-1 px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={providerFilter}
                  onChange={(e) => setProviderFilter(e.target.value)}
                  className="px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                >
                  <option value="all">All Providers ({providers.length})</option>
                  {providers.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>

                <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={freeOnly}
                    onChange={(e) => setFreeOnly(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Free only
                </label>

                <button
                  type="button"
                  onClick={() => setUncensoredOnly((u) => !u)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                    uncensoredOnly
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:border-blue-400'
                  }`}
                >
                  Uncensored / Open-Weights Only
                </button>

                <button
                  type="button"
                  onClick={() => void loadModels()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingModels ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>
            </div>

            <div className="overflow-x-auto max-h-[560px] overflow-y-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 uppercase">
                  <tr>
                    <th className="py-2.5 px-4 font-semibold">Model ID</th>
                    <th className="py-2.5 px-3 font-semibold">Context</th>
                    <th className="py-2.5 px-3 font-semibold">Input / Output (1M)</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Route Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {filteredDirectoryModels.slice(0, 160).map((m) => (
                    <tr key={m.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-2.5 px-4">
                        <p className="font-mono font-semibold text-slate-900 dark:text-white">
                          {m.id}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-md">
                          {m.name}
                        </p>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-600 dark:text-slate-300 tabular-nums">
                        {m.contextLength ? `${Math.round(m.contextLength / 1000)}K` : '—'}
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums">
                        {m.directBuiltIn ? (
                          <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                            Built-in Direct
                          </span>
                        ) : m.isFree ? (
                          <span className="text-emerald-600 dark:text-emerald-400">FREE</span>
                        ) : (
                          <span className="text-slate-600 dark:text-slate-300">
                            ${m.promptPricePer1M} / ${m.completionPricePer1M}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap space-x-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setPrimaryModel(m.id);
                            void syncConfigToServer({ defaultModel: m.id });
                            setActiveTab('stream');
                          }}
                          className={`px-2.5 py-1 text-[11px] font-medium rounded-md ${
                            primaryModel === m.id
                              ? 'bg-blue-600 text-white'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-blue-600 hover:text-white'
                          }`}
                        >
                          {primaryModel === m.id ? 'Active · Talk' : 'Select & Talk'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setFallbackModel(m.id);
                            void syncConfigToServer({ fallbackModel: m.id });
                          }}
                          className={`px-2 py-1 text-[11px] font-medium rounded-md border ${
                            fallbackModel === m.id
                              ? 'border-blue-500 text-blue-600 dark:text-blue-400'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-blue-400'
                          }`}
                        >
                          {fallbackModel === m.id ? 'Fallback' : 'Set Fallback'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 3: LIVE TELEMETRY & REQUEST TRACE LOG */}
        {activeTab === 'telemetry' && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-7 p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                    Live TTFT (ms) &amp; Throughput (tok/s)
                  </h3>
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    Real completed gateway requests
                  </span>
                </div>
                {chartData.length > 0 ? (
                  <div className="h-[240px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={chartData}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.25} />
                        <XAxis dataKey="req" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#0f172a',
                            borderColor: '#334155',
                            fontSize: 11,
                            color: '#f8fafc',
                          }}
                        />
                        <Line
                          type="monotone"
                          dataKey="ttftMs"
                          name="TTFT (ms)"
                          stroke="#3b82f6"
                          strokeWidth={2}
                          dot={{ r: 3 }}
                        />
                        <Line
                          type="monotone"
                          dataKey="tokSec"
                          name="Tokens/sec"
                          stroke="#10b981"
                          strokeWidth={2}
                          dot={{ r: 3 }}
                        />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <div className="h-[240px] flex items-center justify-center text-xs text-slate-500 dark:text-slate-400">
                    Stream a prompt in Live Stream to plot real-time latency and tokens/sec.
                  </div>
                )}
              </div>

              <div className="lg:col-span-5 p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-3">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                  Provider Health Matrix
                </h3>
                <div className="space-y-2.5">
                  {(snapshot?.providers || []).map((p) => (
                    <div
                      key={p.id}
                      className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                          {p.name}
                        </p>
                        <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                          {p.requests} reqs · {p.errors} errs · avg TTFT {p.avgTtftMs || '—'}ms
                        </p>
                      </div>
                      <span
                        className={`text-[11px] font-mono font-semibold shrink-0 uppercase ${
                          p.status === 'online'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : p.status === 'degraded'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-slate-400'
                        }`}
                      >
                        {p.status}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 text-[11px] font-mono text-slate-500 dark:text-slate-400 flex items-center justify-between tabular-nums">
                  <span>Failovers handled: {snapshot?.totalFailovers ?? 0}</span>
                  <span>Prompt chars trimmed: {snapshot?.totalCharsSaved ?? 0}</span>
                </div>
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                  Live Request Trace Log
                </h3>
                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                  {snapshot?.traces.length ?? 0} recorded
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs font-mono">
                  <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                    <tr>
                      <th className="py-2 px-4">Time</th>
                      <th className="py-2 px-3">Route</th>
                      <th className="py-2 px-3">Resolved Model</th>
                      <th className="py-2 px-3">TTFT</th>
                      <th className="py-2 px-3">Latency</th>
                      <th className="py-2 px-3">Speed</th>
                      <th className="py-2 px-4">Prompt</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-[11px]">
                    {!snapshot || snapshot.traces.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-8 text-center text-slate-500 font-sans">
                          No requests yet. Stream a prompt to inspect real-time traces.
                        </td>
                      </tr>
                    ) : (
                      snapshot.traces.map((tr) => (
                        <tr key={tr.id}>
                          <td className="py-2 px-4 text-slate-500 whitespace-nowrap tabular-nums">
                            {new Date(tr.ts).toLocaleTimeString()}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap">
                            <span
                              className={
                                tr.status === 'error'
                                  ? 'text-red-500'
                                  : tr.cacheHit
                                    ? 'text-sky-500'
                                    : 'text-emerald-600 dark:text-emerald-400'
                              }
                            >
                              {formatRouteLabel(tr.providerRoute)}
                            </span>
                          </td>
                          <td className="py-2 px-3 text-slate-800 dark:text-slate-200">
                            {tr.resolvedModel}
                          </td>
                          <td className="py-2 px-3 tabular-nums">{tr.ttftMs}ms</td>
                          <td className="py-2 px-3 tabular-nums">{tr.latencyMs}ms</td>
                          <td className="py-2 px-3 tabular-nums">{tr.tokensPerSec} t/s</td>
                          <td className="py-2 px-4 text-slate-500 truncate max-w-[260px]">
                            {tr.promptPreview}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: LIVE OPENAI-COMPATIBLE API & CLIENTS */}
        {activeTab === 'api' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <div className="lg:col-span-7 p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Live OpenAI-Compatible Gateway Endpoint
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Point any OpenAI-compatible client directly at this live OmniRoute gateway URL for real-time SSE streaming and automatic failover.
                </p>
              </div>

              <div className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg font-mono text-xs flex items-center justify-between gap-2">
                <span className="text-blue-600 dark:text-blue-400 truncate">{gatewayBaseUrl}</span>
                <span className="text-[11px] text-emerald-600 dark:text-emerald-400 shrink-0">
                  /v1/chat/completions · /v1/models
                </span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1">
                  {(
                    [
                      ['curl', 'curl SSE'],
                      ['openai-sdk', 'OpenAI SDK'],
                      ['claude-code', 'Claude Code'],
                      ['cursor', 'Cursor'],
                      ['cline', 'Cline'],
                      ['codex', 'Codex'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setClientTab(id)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                        clientTab === id
                          ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                          : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(clientSnippet);
                      setCopiedSnippet(true);
                      setTimeout(() => setCopiedSnippet(false), 1500);
                    } catch {
                      // ignore
                    }
                  }}
                  className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                >
                  {copiedSnippet ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedSnippet ? 'Copied' : 'Copy'}
                </button>
              </div>

              <pre className="p-3.5 text-xs font-mono bg-slate-950 text-slate-100 rounded-xl overflow-x-auto leading-relaxed">
                {clientSnippet}
              </pre>
            </div>

            {/* Live Raw /v1/chat/completions Wire Inspector */}
            <div className="lg:col-span-5 p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Terminal className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  Live /v1/chat/completions SSE Inspector
                </h3>
                <button
                  type="button"
                  disabled={rawApiRunning}
                  onClick={() => void handleRunRawOpenAiStreamTest()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg"
                >
                  {rawApiRunning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3 h-3" />}
                  {rawApiRunning ? 'Streaming...' : 'Run Live Test'}
                </button>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Calls <code className="font-mono">POST /v1/chat/completions</code> with <code className="font-mono">stream: true</code> and prints every live OpenAI-format SSE chunk as it arrives.
              </p>
              <div className="p-3 bg-slate-950 border border-slate-800 rounded-xl h-[300px] overflow-y-auto font-mono text-[11px] space-y-1 text-emerald-400">
                {rawApiFrames.length === 0 ? (
                  <p className="text-slate-500">
                    Click &quot;Run Live Test&quot; to inspect raw real-time SSE chunks from /v1/chat/completions...
                  </p>
                ) : (
                  rawApiFrames.map((line, i) => (
                    <div key={i} className="break-all">
                      {line}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Instant Live File Preview Modal (triggered from Live Stream code blocks) */}
      {previewModalFile && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs p-4 sm:p-6 flex items-center justify-center">
          <div className="w-full max-w-5xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden shadow-2xl">
            <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 bg-slate-50 dark:bg-slate-950">
              <span className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                <Eye className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                Live File Preview — {previewModalFile.path}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setActiveWorkspaceFile(previewModalFile.path);
                    setPreviewModalFile(null);
                    setActiveTab('army');
                  }}
                  className="px-2.5 py-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                >
                  Open in Workspace Files
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewModalFile(null)}
                  className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white rounded"
                  aria-label="Close file preview"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-3 bg-slate-100 dark:bg-slate-950">
              <FilePreviewer
                filePath={previewModalFile.path}
                content={previewModalFile.content}
                workspaceFiles={workspaceFiles}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
