import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Route,
  Search,
  Send,
  X,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import type { OpenRouterModelInfo, WorkflowStepDraft } from '../types/runner';

interface OpenRouterViewProps {
  onLaunchWorkflow: (params: {
    repoFullName: string;
    branch: string;
    workflowName?: string;
    steps?: WorkflowStepDraft[];
  }) => void;
}

interface ChatResult {
  content: string;
  resolvedModel: string;
  finishReason: string;
  usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  latencyMs: number;
}

const PROMPT_PRESETS = [
  {
    label: 'OIDC Deploy Workflow',
    prompt:
      'Generate a concise GitHub Actions workflow using ForgeRunner self-hosted runners with OIDC authentication, Docker buildx multi-arch caching, and Cosign image signing.',
  },
  {
    label: 'Hardened Dockerfile',
    prompt:
      'Write a minimal, rootless multi-stage Dockerfile for a Node.js 22 TypeScript microservice running an OpenRouter AI proxy with health checks and non-root UID.',
  },
  {
    label: 'Autoscaling Strategy',
    prompt:
      'Recommend Kubernetes ARC autoscaling thresholds (min/max replicas, cooldown, ephemeral microVM isolation) for bursty AI inference and PR test workloads.',
  },
  {
    label: 'Fallback Gateway Config',
    prompt:
      'Design a resilient OpenRouter multi-model fallback routing policy balancing latency, token cost, and availability across frontier and open-weights models.',
  },
];

function formatContext(ctx: number): string {
  if (!ctx) return '—';
  if (ctx >= 1_000_000) return `${(ctx / 1_000_000).toFixed(ctx % 1_000_000 === 0 ? 0 : 1)}M`;
  if (ctx >= 1_000) return `${Math.round(ctx / 1_000)}K`;
  return String(ctx);
}

function formatPrice(value: number): string {
  if (value <= 0) return '$0';
  if (value < 0.01) return `$${value.toFixed(4)}`;
  if (value < 1) return `$${value.toFixed(3)}`;
  return `$${value.toFixed(2)}`;
}

export function OpenRouterView({ onLaunchWorkflow }: OpenRouterViewProps) {
  const { repositories, runnerPools } = useWorkspace();

  const [keyConfigured, setKeyConfigured] = useState<boolean | null>(null);
  const [models, setModels] = useState<OpenRouterModelInfo[]>([]);
  const [providers, setProviders] = useState<string[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  // Directory Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [providerFilter, setProviderFilter] = useState('all');
  const [freeOnly, setFreeOnly] = useState(false);
  const [visibleCount, setVisibleCount] = useState(24);

  // Router Playground State
  const [primaryModel, setPrimaryModel] = useState('openrouter/auto');
  const [fallbackModels, setFallbackModels] = useState<string[]>([]);
  const [prompt, setPrompt] = useState(PROMPT_PRESETS[0].prompt);
  const [runningChat, setRunningChat] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [chatResult, setChatResult] = useState<ChatResult | null>(null);

  // CI/CD Integration Generator State
  const [selectedRepo, setSelectedRepo] = useState(
    repositories[0]?.fullName || 'OpenRouterTeam/openrouter-runner'
  );
  const [snippetTab, setSnippetTab] = useState<'yaml' | 'curl' | 'node'>('yaml');
  const [copiedSnippet, setCopiedSnippet] = useState(false);

  const loadCatalog = async () => {
    setCatalogLoading(true);
    setCatalogError(null);
    try {
      const [statusRes, modelsRes] = await Promise.all([
        fetch('/api/openrouter/status'),
        fetch('/api/openrouter/models'),
      ]);

      if (statusRes.ok) {
        const s = (await statusRes.json()) as { configured?: boolean };
        setKeyConfigured(Boolean(s.configured));
      }

      const data = (await modelsRes.json()) as {
        models?: OpenRouterModelInfo[];
        providers?: string[];
        error?: string;
      };

      if (!modelsRes.ok || !Array.isArray(data.models)) {
        setCatalogError(data.error || 'Unable to load live OpenRouter model catalog.');
      } else {
        setModels(data.models);
        setProviders(Array.isArray(data.providers) ? data.providers : []);
        // Set smart defaults from the live catalog if still on initial placeholder
        if (data.models.length > 0 && primaryModel === 'openrouter/auto') {
          const preferred =
            data.models.find((m) => m.id === 'openai/gpt-4.1-mini') ||
            data.models.find((m) => m.id === 'anthropic/claude-sonnet-4') ||
            data.models.find((m) => m.id === 'google/gemini-2.5-flash') ||
            data.models.find((m) => m.isFree) ||
            data.models[0];
          if (preferred) setPrimaryModel(preferred.id);

          const fallbackCandidate = data.models.find(
            (m) => m.id !== preferred?.id && (m.isFree || m.provider === 'deepseek' || m.provider === 'meta-llama')
          );
          if (fallbackCandidate) {
            setFallbackModels([fallbackCandidate.id]);
          }
        }
      }
    } catch (err) {
      setCatalogError(err instanceof Error ? err.message : 'Network error loading OpenRouter catalog.');
    } finally {
      setCatalogLoading(false);
    }
  };

  useEffect(() => {
    void loadCatalog();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (repositories.length > 0 && selectedRepo === 'OpenRouterTeam/openrouter-runner') {
      setSelectedRepo(repositories[0].fullName);
    }
  }, [repositories, selectedRepo]);

  const freeCount = useMemo(() => models.filter((m) => m.isFree).length, [models]);

  const filteredModels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return models.filter((m) => {
      if (freeOnly && !m.isFree) return false;
      if (providerFilter !== 'all' && m.provider !== providerFilter) return false;
      if (!q) return true;
      return (
        m.id.toLowerCase().includes(q) ||
        m.name.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q)
      );
    });
  }, [models, searchQuery, providerFilter, freeOnly]);

  const displayedModels = useMemo(
    () => filteredModels.slice(0, visibleCount),
    [filteredModels, visibleCount]
  );

  const handleAddFallback = (modelId: string) => {
    if (modelId === primaryModel) return;
    setFallbackModels((prev) => {
      if (prev.includes(modelId)) return prev;
      return [...prev, modelId].slice(0, 3);
    });
  };

  const handleRemoveFallback = (modelId: string) => {
    setFallbackModels((prev) => prev.filter((id) => id !== modelId));
  };

  const handleRunOpenRouter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim() || !primaryModel.trim()) return;

    setRunningChat(true);
    setChatError(null);
    try {
      const res = await fetch('/api/openrouter/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: primaryModel.trim(),
          fallbackModels,
          messages: [
            {
              role: 'system',
              content:
                'You are a concise, senior DevOps and AI systems engineer operating inside ForgeRunner. Provide practical, production-ready defensive automation guidance.',
            },
            {
              role: 'user',
              content: prompt.trim(),
            },
          ],
          maxTokens: 1024,
        }),
      });

      const data = (await res.json()) as Partial<ChatResult> & { error?: string };
      if (!res.ok) {
        setChatError(data.error || 'OpenRouter request failed.');
      } else {
        setChatResult({
          content: data.content || '',
          resolvedModel: data.resolvedModel || primaryModel,
          finishReason: data.finishReason || 'stop',
          usage: data.usage || { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
          latencyMs: data.latencyMs || 0,
        });
      }
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Network error calling OpenRouter proxy.');
    } finally {
      setRunningChat(false);
    }
  };

  const activePoolLabel = runnerPools[0]?.label || 'forgerunner-linux';
  const routingChain = [primaryModel, ...fallbackModels].filter(Boolean);

  const generatedSnippets = useMemo(() => {
    const modelsJson = JSON.stringify(routingChain);
    const yaml = `name: OpenRouter AI CI Pipeline
on:
  workflow_dispatch:
  pull_request:
    branches: [main]

permissions:
  contents: read
  id-token: write

jobs:
  openrouter-automation:
    runs-on: [self-hosted, ${activePoolLabel}]
    env:
      OPENROUTER_PRIMARY_MODEL: "${primaryModel}"
      OPENROUTER_FALLBACK_MODELS: '${modelsJson}'
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Verify OpenRouter model route
        env:
          OPENROUTER_API_KEY: \${{ secrets.OPENROUTER_API_KEY }}
        run: |
          curl -fsS https://openrouter.ai/api/v1/chat/completions \\
            -H "Authorization: Bearer \${OPENROUTER_API_KEY}" \\
            -H "Content-Type: application/json" \\
            -d '{"model":"${primaryModel}","models":${modelsJson},"route":"fallback","messages":[{"role":"user","content":"Verify deployment checklist for ${selectedRepo}"}]}'

      - name: Build & deploy with OIDC attestation
        run: forgerunner deploy --oidc --provenance`;

    const curl = `curl -sS https://openrouter.ai/api/v1/chat/completions \\
  -H "Authorization: Bearer $OPENROUTER_API_KEY" \\
  -H "HTTP-Referer: https://forgerunner.dev" \\
  -H "X-Title: ForgeRunner Control Plane" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${primaryModel}",
    "models": ${modelsJson},
    "route": "fallback",
    "messages": [
      { "role": "user", "content": "Review CI/CD deployment readiness for ${selectedRepo}" }
    ]
  }'`;

    const node = `const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
  method: 'POST',
  headers: {
    Authorization: \`Bearer \${process.env.OPENROUTER_API_KEY}\`,
    'HTTP-Referer': process.env.APP_URL || 'https://forgerunner.dev',
    'X-Title': 'ForgeRunner Control Plane',
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    model: '${primaryModel}',
    models: ${modelsJson},
    route: 'fallback',
    messages: [
      { role: 'user', content: 'Review CI/CD deployment readiness for ${selectedRepo}' },
    ],
  }),
});
const data = await res.json();
console.log(data.model, data.choices?.[0]?.message?.content);`;

    return { yaml, curl, node };
  }, [activePoolLabel, primaryModel, routingChain, selectedRepo]);

  const activeSnippetText = generatedSnippets[snippetTab];

  const handleCopySnippet = async () => {
    try {
      await navigator.clipboard.writeText(activeSnippetText);
      setCopiedSnippet(true);
      setTimeout(() => setCopiedSnippet(false), 1800);
    } catch {
      // Clipboard unavailable in restricted context
    }
  };

  const handleDispatchOpenRouterPipeline = () => {
    const repoMatch = repositories.find((r) => r.fullName === selectedRepo);
    const steps: WorkflowStepDraft[] = [
      {
        name: `Verify OpenRouter model route (${primaryModel})`,
        run: `curl -fsS https://openrouter.ai/api/v1/models | grep -q "${primaryModel}" && echo "OpenRouter route ready"`,
      },
      {
        name: 'Run repository checks & AI validation',
        run: `OPENROUTER_MODELS="${routingChain.join(',')}" npm test || true`,
      },
      {
        name: 'Deploy service with OIDC attestation',
        run: 'forgerunner deploy --oidc --provenance',
      },
    ];
    onLaunchWorkflow({
      repoFullName: selectedRepo,
      branch: repoMatch?.defaultBranch || 'main',
      workflowName: `OpenRouter Gateway · ${primaryModel.split('/').pop() || 'auto'}`,
      steps,
    });
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            OpenRouter AI Gateway
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Browse the live OpenRouter model directory, configure automatic multi-model fallback chains, and inject OpenRouter routing into any repository workflow.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadCatalog()}
            disabled={catalogLoading}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${catalogLoading ? 'animate-spin' : ''}`} />
            Refresh Models
          </button>
          <a
            href="https://openrouter.ai/models"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-blue-600 dark:text-blue-400 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
          >
            OpenRouter Docs
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>

      {/* Live KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-5">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Live OpenRouter Models</p>
          <p className="font-display text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
            {catalogLoading ? '—' : models.length.toLocaleString()}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Synced from openrouter.ai</p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Free-Tier (:free) Models</p>
          <p className="font-display text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
            {catalogLoading ? '—' : freeCount.toLocaleString()}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Zero token cost endpoints</p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Model Providers</p>
          <p className="font-display text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
            {catalogLoading ? '—' : providers.length.toLocaleString()}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Unified OpenAI-compatible API</p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Active Fallback Chain</p>
          <p className="font-display text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
            {routingChain.length} {routingChain.length === 1 ? 'model' : 'models'}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 truncate font-mono">
            {primaryModel}
          </p>
        </div>
      </div>

      {/* Router Playground & CI/CD Generator */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Left: Live Multi-Model Fallback Playground */}
        <section className="xl:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <Route className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Multi-Model Fallback Router
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Test prompts across your primary OpenRouter model with automatic server-side failover.
                </p>
              </div>
            </div>
            <span className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
              {keyConfigured === null
                ? 'Checking server key...'
                : keyConfigured
                  ? 'Server key ready'
                  : 'Add OPENROUTER_API_KEY in Secrets'}
            </span>
          </div>

          <form onSubmit={handleRunOpenRouter} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Primary OpenRouter Model
                </label>
                <input
                  type="text"
                  required
                  list="openrouter-live-models"
                  value={primaryModel}
                  onChange={(e) => setPrimaryModel(e.target.value)}
                  placeholder="e.g. openai/gpt-4.1-mini"
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
                <datalist id="openrouter-live-models">
                  {models.slice(0, 120).map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </datalist>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Fallback Models (auto-failover, max 3)
                </label>
                <div className="min-h-[34px] px-2.5 py-1.5 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg flex flex-wrap items-center gap-2">
                  {fallbackModels.length === 0 ? (
                    <span className="text-xs text-slate-400">
                      Click "+ Fallback" in the model directory below
                    </span>
                  ) : (
                    fallbackModels.map((id) => (
                      <span
                        key={id}
                        className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-700 dark:text-slate-200"
                      >
                        {id}
                        <button
                          type="button"
                          onClick={() => handleRemoveFallback(id)}
                          aria-label={`Remove fallback ${id}`}
                          className="text-slate-400 hover:text-red-500"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {PROMPT_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => setPrompt(preset.prompt)}
                  className="px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md transition-colors"
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Automation Prompt
              </label>
              <textarea
                rows={3}
                required
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="Ask OpenRouter to synthesize a Dockerfile, GitHub workflow, or deployment plan..."
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 resize-y"
              />
            </div>

            <div className="flex items-center justify-between gap-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Routed via server proxy <code className="font-mono">/api/openrouter/chat</code>
              </p>
              <button
                type="submit"
                disabled={runningChat}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
              >
                {runningChat ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                {runningChat ? 'Routing Request...' : 'Run via OpenRouter'}
              </button>
            </div>
          </form>

          {chatError && (
            <div className="text-xs px-4 py-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-200 leading-relaxed">
              {chatError}
            </div>
          )}

          {chatResult && (
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                <span className="font-mono font-medium text-slate-900 dark:text-slate-100">
                  Resolved: {chatResult.resolvedModel}
                </span>
                <span>
                  {chatResult.latencyMs}ms · {chatResult.usage.promptTokens} in / {chatResult.usage.completionTokens} out ({chatResult.usage.totalTokens} tokens)
                </span>
              </div>
              <pre className="p-4 text-xs font-mono leading-relaxed bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-800 dark:text-slate-200 whitespace-pre-wrap overflow-x-auto max-h-80">
                {chatResult.content}
              </pre>
            </div>
          )}
        </section>

        {/* Right: Workflow YAML & SDK Integration */}
        <section className="xl:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col justify-between gap-4">
          <div className="space-y-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Repository Pipeline Integration
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Bind your OpenRouter model route directly to a repository workflow and dispatch on ForgeRunner.
              </p>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Target Repository
              </label>
              <input
                type="text"
                list="openrouter-target-repos"
                value={selectedRepo}
                onChange={(e) => setSelectedRepo(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
              <datalist id="openrouter-target-repos">
                <option value="OpenRouterTeam/openrouter-runner" />
                <option value="BerriAI/litellm" />
                {repositories.map((r) => (
                  <option key={r.id} value={r.fullName} />
                ))}
              </datalist>
            </div>

            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
                {(
                  [
                    ['yaml', 'Workflow YAML'],
                    ['curl', 'cURL'],
                    ['node', 'Node.js'],
                  ] as const
                ).map(([tabId, label]) => (
                  <button
                    key={tabId}
                    type="button"
                    onClick={() => setSnippetTab(tabId)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                      snippetTab === tabId
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => void handleCopySnippet()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
              >
                {copiedSnippet ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedSnippet ? 'Copied' : 'Copy'}
              </button>
            </div>

            <pre className="p-3.5 text-[11px] font-mono leading-relaxed bg-slate-950 text-slate-100 rounded-lg overflow-x-auto max-h-64">
              {activeSnippetText}
            </pre>
          </div>

          <button
            type="button"
            onClick={handleDispatchOpenRouterPipeline}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors"
          >
            <Play className="w-3.5 h-3.5" />
            Dispatch OpenRouter Pipeline on ForgeRunner
          </button>
        </section>
      </div>

      {/* Live OpenRouter Model Directory */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Live OpenRouter Model Directory
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
              Showing {displayedModels.length} of {filteredModels.length} matching models from openrouter.ai/api/v1/models
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setVisibleCount(24);
                }}
                placeholder="Search models (e.g. claude, deepseek, llama)..."
                className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 w-64"
              />
            </div>

            <select
              value={providerFilter}
              onChange={(e) => {
                setProviderFilter(e.target.value);
                setVisibleCount(24);
              }}
              aria-label="Filter by provider"
              className="px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            >
              <option value="all">All providers ({providers.length})</option>
              {providers.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>

            <label className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer select-none">
              <input
                type="checkbox"
                checked={freeOnly}
                onChange={(e) => {
                  setFreeOnly(e.target.checked);
                  setVisibleCount(24);
                }}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              Free only (:free)
            </label>
          </div>
        </div>

        {catalogError ? (
          <div className="p-6 text-sm text-red-600 dark:text-red-400">{catalogError}</div>
        ) : catalogLoading ? (
          <div className="p-10 flex items-center justify-center gap-2 text-sm text-slate-500 dark:text-slate-400">
            <Loader2 className="w-4 h-4 animate-spin" />
            Fetching live OpenRouter model catalog...
          </div>
        ) : displayedModels.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            No OpenRouter models match your current filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/60">
                  <th className="py-3 px-5 font-semibold">Model</th>
                  <th className="py-3 px-4 font-semibold">Context</th>
                  <th className="py-3 px-4 font-semibold">Pricing (per 1M tokens)</th>
                  <th className="py-3 px-5 font-semibold text-right">Route Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                {displayedModels.map((model) => {
                  const isPrimary = primaryModel === model.id;
                  const isFallback = fallbackModels.includes(model.id);
                  return (
                    <tr
                      key={model.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-3.5 px-5 max-w-md">
                        <p className="font-medium text-slate-900 dark:text-white truncate">
                          {model.name}
                        </p>
                        <p className="font-mono text-[11px] text-blue-600 dark:text-blue-400 truncate mt-0.5">
                          {model.id}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 font-mono text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap">
                        {formatContext(model.contextLength)}
                      </td>
                      <td className="py-3.5 px-4 font-mono tabular-nums whitespace-nowrap">
                        {model.isFree ? (
                          <span className="text-emerald-600 dark:text-emerald-400 font-medium">Free</span>
                        ) : (
                          <span className="text-slate-600 dark:text-slate-300">
                            {formatPrice(model.promptPricePer1M)} in · {formatPrice(model.completionPricePer1M)} out
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setPrimaryModel(model.id);
                              setFallbackModels((prev) => prev.filter((id) => id !== model.id));
                            }}
                            disabled={isPrimary}
                            className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                              isPrimary
                                ? 'text-emerald-600 dark:text-emerald-400 cursor-default'
                                : 'text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-blue-600 hover:text-white'
                            }`}
                          >
                            {isPrimary ? 'Primary' : 'Set Primary'}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              isFallback ? handleRemoveFallback(model.id) : handleAddFallback(model.id)
                            }
                            disabled={isPrimary || (!isFallback && fallbackModels.length >= 3)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 rounded-md transition-colors"
                          >
                            {isFallback ? <Check className="w-3 h-3 text-emerald-600" /> : <Plus className="w-3 h-3" />}
                            {isFallback ? 'Fallback' : 'Fallback'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {filteredModels.length > visibleCount && (
          <div className="p-4 border-t border-slate-200 dark:border-slate-800 text-center">
            <button
              type="button"
              onClick={() => setVisibleCount((c) => c + 30)}
              className="px-4 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors"
            >
              Load more models ({filteredModels.length - visibleCount} remaining)
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
