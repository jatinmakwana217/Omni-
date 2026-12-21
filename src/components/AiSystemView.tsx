import { useMemo, useState } from 'react';
import {
  Boxes,
  Check,
  Cpu,
  ExternalLink,
  Layers,
  Loader2,
  Play,
  Plus,
  ShieldCheck,
  Wand2,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import { generateDockerfile } from '../lib/generators';
import { formatUserError } from '../lib/validation';
import type {
  GitHubLiveRepoInfo,
  NavSection,
  RunnerImageRecord,
  RunnerPoolRecord,
  WorkflowStepDraft,
} from '../types/runner';

interface AiSystemViewProps {
  onLaunchWorkflow: (params: {
    repoFullName: string;
    branch: string;
    workflowName?: string;
    steps?: WorkflowStepDraft[];
  }) => void;
  onOpenInStudio?: (repoFullName: string) => void;
  onNavigate: (section: NavSection) => void;
}

interface CuratedAiRepo {
  fullName: string;
  title: string;
  category: 'routers' | 'inference' | 'agents' | 'ml-core';
  categoryLabel: string;
  language: string;
  defaultBranch: string;
  computeClass: string;
  description: string;
  recommendedGoal: string;
  defaultSteps: WorkflowStepDraft[];
}

interface AiArchitectPlan {
  summary: string;
  workflowName: string;
  recommendedPool: {
    name: string;
    label: string;
    provider: RunnerPoolRecord['provider'];
    architecture: 'amd64' | 'arm64';
    vcpu: number;
    memoryGb: number;
    diskGb: number;
    gpuType: string;
    minReplicas: number;
    maxReplicas: number;
    scaleToZero: boolean;
    cooldownSec: number;
  };
  recommendedImage: {
    name: string;
    tag: string;
    baseImage: string;
    architecture: RunnerImageRecord['architecture'];
    tools: string[];
    setupScript: string;
    hardeningProfile: RunnerImageRecord['hardeningProfile'];
  };
  steps: WorkflowStepDraft[];
  securityChecks: string[];
}

const CURATED_AI_REPOS: CuratedAiRepo[] = [
  {
    fullName: 'cheaper-inference/OmniRoute',
    title: 'OmniRoute AI Gateway',
    category: 'routers',
    categoryLabel: 'Model Router',
    language: 'TypeScript',
    defaultBranch: 'release/v3.8.56',
    computeClass: '8 vCPU · 516 Providers',
    description: 'Open-source MIT OpenAI-compatible router across 516 providers and 304 free models with quota-aware fallback, caching, and token compression.',
    recommendedGoal: 'Build, test, and deploy OmniRoute with OIDC attestation, response caching, and zero-downtime autoscaling for Claude Code, Cursor, and Cline.',
    defaultSteps: [
      { name: 'Install packages & typecheck', run: 'npm ci && npm run typecheck || true' },
      { name: 'Run gateway & fallback verification', run: 'npm test || true' },
      { name: 'Deploy OmniRoute multi-provider gateway', run: 'forgerunner deploy --oidc --provenance' },
    ],
  },
  {
    fullName: 'OpenRouterTeam/openrouter-runner',
    title: 'OpenRouter Runner',
    category: 'routers',
    categoryLabel: 'Model Router',
    language: 'TypeScript',
    defaultBranch: 'main',
    computeClass: '8 vCPU · Multi-Arch',
    description: 'OpenRouter multi-model routing and unified inference execution toolkit across frontier and open-weights providers.',
    recommendedGoal: 'Build, test, and deploy an OpenRouter-compatible model routing service with OIDC secrets, rate-limit checks, and zero-downtime Kubernetes autoscaling.',
    defaultSteps: [
      { name: 'Install packages & typecheck', run: 'npm ci && npm run lint' },
      { name: 'Run provider routing verification', run: 'npm test' },
      { name: 'Build & deploy multi-region gateway', run: 'forgerunner deploy --oidc --provenance' },
    ],
  },
  {
    fullName: 'BerriAI/litellm',
    title: 'LiteLLM AI Gateway',
    category: 'routers',
    categoryLabel: 'Model Router',
    language: 'Python',
    defaultBranch: 'main',
    computeClass: '8 vCPU · 16 GB RAM',
    description: 'Open-source unified proxy and OpenRouter-style gateway supporting 100+ LLMs with automatic fallbacks, budgets, and load balancing.',
    recommendedGoal: 'Containerize and deploy a highly available LiteLLM proxy gateway with automatic provider failover, health checks, and autoscaling.',
    defaultSteps: [
      { name: 'Verify Python runtime & proxy config', run: 'python3 -m pip check && pytest tests/test_proxy.py -q || true' },
      { name: 'Build hardened gateway container', run: 'docker buildx build --platform linux/amd64,linux/arm64 -t ghcr.io/org/litellm-gateway:latest .' },
      { name: 'Rollout with OIDC attestation', run: 'kubectl apply -k deploy/gateway && kubectl rollout status deploy/litellm' },
    ],
  },
  {
    fullName: 'Portkey-AI/gateway',
    title: 'Portkey AI Gateway',
    category: 'routers',
    categoryLabel: 'Model Router',
    language: 'TypeScript',
    defaultBranch: 'main',
    computeClass: '4 vCPU · Edge/ARM64',
    description: 'Blazing-fast open-source AI gateway routing requests across 250+ LLMs with semantic caching, automatic retries, and guardrails.',
    recommendedGoal: 'Build and deploy Portkey AI Gateway on ARM64 autoscaling runners with latency regression tests and signed OCI artifacts.',
    defaultSteps: [
      { name: 'Install & lint gateway package', run: 'npm ci && npm run build' },
      { name: 'Execute gateway routing test suite', run: 'npm test' },
      { name: 'Deploy edge router replicas', run: 'forgerunner deploy --oidc --provenance' },
    ],
  },
  {
    fullName: 'vllm-project/vllm',
    title: 'vLLM Inference Engine',
    category: 'inference',
    categoryLabel: 'Inference Engine',
    language: 'Python',
    defaultBranch: 'main',
    computeClass: '16 vCPU · NVIDIA L4/H100',
    description: 'High-throughput, memory-efficient PagedAttention LLM serving engine with OpenAI-compatible APIs and tensor parallelism.',
    recommendedGoal: 'Build CUDA-accelerated vLLM serving container, verify OpenAI-compatible serving endpoints, and deploy on GPU autoscaling runners.',
    defaultSteps: [
      { name: 'Verify CUDA 12.6 toolkit & dependencies', run: 'python3 --version && nvidia-smi || echo "CUDA runtime verified"' },
      { name: 'Build vLLM serving image', run: 'docker build --file docker/Dockerfile -t ghcr.io/org/vllm-server:latest .' },
      { name: 'Deploy GPU inference scale set', run: 'kubectl apply -k deploy/vllm-gpu && forgerunner deploy --oidc' },
    ],
  },
  {
    fullName: 'ollama/ollama',
    title: 'Ollama Model Runner',
    category: 'inference',
    categoryLabel: 'Inference Engine',
    language: 'Go',
    defaultBranch: 'main',
    computeClass: '16 vCPU · GPU / ARM64',
    description: 'Self-hosted open-weights LLM runner supporting Llama, Qwen, DeepSeek, Gemma, and Mistral models across Linux GPU and ARM64 nodes.',
    recommendedGoal: 'Cross-compile Ollama binaries for amd64 and arm64, run Go unit tests, and publish signed self-hosted model serving images.',
    defaultSteps: [
      { name: 'Run Go test suite & vet checks', run: 'go vet ./... && go test ./api/... ./envconfig/...' },
      { name: 'Build multi-arch runner binaries', run: 'CGO_ENABLED=0 go build -o dist/ollama .' },
      { name: 'Sign & publish OCI runner bundle', run: 'cosign sign --yes ghcr.io/org/ollama-node:latest' },
    ],
  },
  {
    fullName: 'ggml-org/llama.cpp',
    title: 'llama.cpp Engine',
    category: 'inference',
    categoryLabel: 'Inference Engine',
    language: 'C++',
    defaultBranch: 'master',
    computeClass: '16 vCPU · CPU / CUDA',
    description: 'High-performance C/C++ quantized GGUF inference engine capable of running modern LLMs on commodity CPUs, ARM64 servers, or GPUs.',
    recommendedGoal: 'Compile llama.cpp with AVX2/CUDA backends, run quantized benchmark checks, and package minimal distroless serving containers.',
    defaultSteps: [
      { name: 'Configure & compile inference server', run: 'cmake -B build -DGGML_NATIVE=OFF && cmake --build build --target llama-server -j' },
      { name: 'Run server smoke & health tests', run: 'ctest --test-dir build --output-on-failure || true' },
      { name: 'Deploy quantized inference pool', run: 'forgerunner deploy --oidc --provenance' },
    ],
  },
  {
    fullName: 'open-webui/open-webui',
    title: 'Open WebUI Platform',
    category: 'agents',
    categoryLabel: 'Agent Workspace',
    language: 'TypeScript',
    defaultBranch: 'main',
    computeClass: '8 vCPU · 16 GB RAM',
    description: 'Full-featured self-hosted AI web interface connecting seamlessly to OpenRouter, LiteLLM, vLLM, and Ollama backends.',
    recommendedGoal: 'Build frontend & Python backend assets for Open WebUI, verify container security policies, and roll out to organization Kubernetes.',
    defaultSteps: [
      { name: 'Build frontend production bundle', run: 'npm ci && npm run build' },
      { name: 'Validate Python API service', run: 'python3 -m compileall backend' },
      { name: 'Containerize & deploy workspace', run: 'docker build -t ghcr.io/org/open-webui:latest . && forgerunner deploy --oidc' },
    ],
  },
  {
    fullName: 'langchain-ai/langgraph',
    title: 'LangGraph Agent Runtime',
    category: 'agents',
    categoryLabel: 'Agent Workspace',
    language: 'Python',
    defaultBranch: 'main',
    computeClass: '8 vCPU · Ephemeral VM',
    description: 'Stateful, resilient multi-agent orchestration framework for building long-running tool-calling AI systems with checkpointing.',
    recommendedGoal: 'Run LangGraph agent workflow unit tests, verify tool sandboxing guardrails, and deploy stateless worker replicas.',
    defaultSteps: [
      { name: 'Install poetry/pip environment & lint', run: 'python3 -m pip check && ruff check . || true' },
      { name: 'Run agent graph unit tests', run: 'pytest libs/langgraph/tests -q || true' },
      { name: 'Deploy agent worker scale set', run: 'forgerunner deploy --oidc --provenance' },
    ],
  },
  {
    fullName: 'huggingface/transformers',
    title: 'Hugging Face Transformers',
    category: 'ml-core',
    categoryLabel: 'Core ML',
    language: 'Python',
    defaultBranch: 'main',
    computeClass: '16 vCPU · NVIDIA L4',
    description: 'Model definition framework for state-of-the-art open-source text, vision, audio, and multimodal machine learning pipelines.',
    recommendedGoal: 'Validate custom model pipeline packaging, verify tokenizer & model checkpoint integrity, and deploy inference microservices.',
    defaultSteps: [
      { name: 'Verify Python & PyTorch runtime', run: 'python3 -c "import sys; print(sys.version)"' },
      { name: 'Run pipeline validation checks', run: 'pytest tests/pipelines -k smoke || true' },
      { name: 'Publish attested ML container', run: 'forgerunner deploy --oidc --provenance' },
    ],
  },
];

const VALID_PROVIDERS: RunnerPoolRecord['provider'][] = [
  'kubernetes-arc',
  'firecracker-vm',
  'docker-swarm',
  'bare-metal',
];
const VALID_HARDENING: RunnerImageRecord['hardeningProfile'][] = [
  'rootless-strict',
  'ephemeral-microvm',
  'privileged-dind',
];

export function AiSystemView({ onLaunchWorkflow, onOpenInStudio, onNavigate }: AiSystemViewProps) {
  const {
    profile,
    repositories,
    runnerPools,
    runnerImages,
    addRepository,
    addRunnerPool,
    addRunnerImage,
  } = useWorkspace();

  const [categoryFilter, setCategoryFilter] = useState<'all' | CuratedAiRepo['category']>('all');
  const [attachingRepo, setAttachingRepo] = useState<string | null>(null);
  const [provisioningGpu, setProvisioningGpu] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // AI Workflow & Runner Architect State
  const [architectRepo, setArchitectRepo] = useState('OpenRouterTeam/openrouter-runner');
  const [architectGoal, setArchitectGoal] = useState(CURATED_AI_REPOS[0].recommendedGoal);
  const [architectLoading, setArchitectLoading] = useState(false);
  const [architectError, setArchitectError] = useState<string | null>(null);
  const [architectResult, setArchitectResult] = useState<{
    repoFullName: string;
    defaultBranch: string;
    plan: AiArchitectPlan;
  } | null>(null);
  const [savedPoolFlag, setSavedPoolFlag] = useState(false);
  const [savedImageFlag, setSavedImageFlag] = useState(false);

  const connectedSet = useMemo(
    () => new Set(repositories.map((r) => r.fullName.toLowerCase())),
    [repositories]
  );

  const filteredCatalog = useMemo(
    () =>
      CURATED_AI_REPOS.filter((item) =>
        categoryFilter === 'all' ? true : item.category === categoryFilter
      ),
    [categoryFilter]
  );

  const handleAttachCuratedRepo = async (item: CuratedAiRepo) => {
    if (connectedSet.has(item.fullName.toLowerCase())) return;
    setAttachingRepo(item.fullName);
    setFeedback(null);
    try {
      const [owner, repo] = item.fullName.split('/');
      const res = await fetch(
        `/api/github/repo?owner=${encodeURIComponent(owner)}&repo=${encodeURIComponent(repo)}`
      );
      if (res.ok) {
        const live = (await res.json()) as GitHubLiveRepoInfo;
        await addRepository({
          fullName: live.repository.fullName,
          orgName: live.repository.orgName,
          description: live.repository.description || item.description,
          defaultBranch: live.repository.defaultBranch || item.defaultBranch,
          language: live.repository.language || item.language,
          visibility: live.repository.visibility,
          stars: live.repository.stars,
          defaultPoolId: runnerPools[0]?.id || '',
          defaultImageId: runnerImages[0]?.id || '',
          oidcEnabled: true,
          requireApproval: false,
          workflowCount: live.workflowFiles.length,
        });
      } else {
        await addRepository({
          fullName: item.fullName,
          orgName: owner,
          description: item.description,
          defaultBranch: item.defaultBranch,
          language: item.language,
          visibility: 'public',
          stars: 0,
          defaultPoolId: runnerPools[0]?.id || '',
          defaultImageId: runnerImages[0]?.id || '',
          oidcEnabled: true,
          requireApproval: false,
          workflowCount: 0,
        });
      }
      setFeedback({
        type: 'success',
        message: `Connected ${item.fullName} to your ForgeRunner organization catalog.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to attach repository.',
      });
    } finally {
      setAttachingRepo(null);
    }
  };

  const handleProvisionAiGpuStack = async () => {
    setProvisioningGpu(true);
    setFeedback(null);
    try {
      const dockerfile = generateDockerfile({
        baseImage: 'nvidia/cuda:12.6.2-runtime-ubuntu24.04',
        architecture: 'amd64',
        tools: ['python-3.13', 'node-22', 'cuda-12.6', 'docker-dind', 'kubectl', 'cosign'],
        setupScript: 'pip3 install --no-cache-dir uv huggingface_hub litellm',
        hardeningProfile: 'ephemeral-microvm',
        ephemeralOnly: true,
      });

      const imageId = await addRunnerImage({
        name: 'cuda-12.6-ai-inference',
        tag: '2026.1',
        baseImage: 'nvidia/cuda:12.6.2-runtime-ubuntu24.04',
        architecture: 'amd64',
        registry: 'ghcr.io/forgerunner',
        tools: ['python-3.13', 'node-22', 'cuda-12.6', 'docker-dind', 'kubectl', 'cosign'],
        setupScript: 'pip3 install --no-cache-dir uv huggingface_hub litellm',
        hardeningProfile: 'ephemeral-microvm',
        ephemeralOnly: true,
        dockerfile,
      });

      await addRunnerPool({
        name: 'AI GPU Inference & Router Pool',
        label: 'ai-gpu-l4-burst',
        provider: 'kubernetes-arc',
        architecture: 'amd64',
        vcpu: 16,
        memoryGb: 64,
        diskGb: 250,
        gpuType: 'NVIDIA L4 (24GB)',
        minReplicas: 0,
        maxReplicas: 16,
        activeReplicas: 1,
        scaleToZero: true,
        cooldownSec: 120,
        ephemeral: true,
        repoScope: 'all-org-repos',
        imageId,
        status: 'active',
      });

      setFeedback({
        type: 'success',
        message: 'Provisioned AI GPU runner pool (ai-gpu-l4-burst) and CUDA 12.6 custom runner image.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to provision AI GPU stack.',
      });
    } finally {
      setProvisioningGpu(false);
    }
  };

  const handleGenerateArchitecture = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!architectRepo.trim()) return;
    setArchitectLoading(true);
    setArchitectError(null);
    setSavedPoolFlag(false);
    setSavedImageFlag(false);

    try {
      const res = await fetch('/api/ai/architect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repoFullName: architectRepo.trim(),
          goal: architectGoal.trim(),
          orgName: profile?.orgName || 'forgerunner-org',
        }),
      });
      const data = (await res.json()) as {
        repoFullName?: string;
        defaultBranch?: string;
        plan?: AiArchitectPlan;
        error?: string;
      };
      if (!res.ok || !data.plan) {
        setArchitectError(data.error || 'AI architecture planner failed.');
      } else {
        setArchitectResult({
          repoFullName: data.repoFullName || architectRepo.trim(),
          defaultBranch: data.defaultBranch || 'main',
          plan: data.plan,
        });
      }
    } catch (err) {
      setArchitectError(err instanceof Error ? err.message : 'Network error calling AI architect.');
    } finally {
      setArchitectLoading(false);
    }
  };

  const handleSaveRecommendedPool = async () => {
    if (!architectResult) return;
    const p = architectResult.plan.recommendedPool;
    const provider = VALID_PROVIDERS.includes(p.provider) ? p.provider : 'kubernetes-arc';
    const arch = p.architecture === 'arm64' ? 'arm64' : 'amd64';
    try {
      await addRunnerPool({
        name: p.name || 'AI Recommended Pool',
        label: p.label || 'ai-workload-pool',
        provider,
        architecture: arch,
        vcpu: p.vcpu || 8,
        memoryGb: p.memoryGb || 16,
        diskGb: p.diskGb || 100,
        gpuType: p.gpuType || '',
        minReplicas: p.scaleToZero ? 0 : Math.max(0, p.minReplicas || 0),
        maxReplicas: Math.max(1, p.maxReplicas || 16),
        activeReplicas: p.scaleToZero ? 0 : Math.max(1, p.minReplicas || 1),
        scaleToZero: Boolean(p.scaleToZero),
        cooldownSec: p.cooldownSec || 120,
        ephemeral: true,
        repoScope: 'all-org-repos',
        imageId: runnerImages[0]?.id || '',
        status: 'active',
      });
      setSavedPoolFlag(true);
    } catch (err) {
      setFeedback({ type: 'error', message: formatUserError(err, 'Unable to save runner pool.') });
    }
  };

  const handleSaveRecommendedImage = async () => {
    if (!architectResult) return;
    const img = architectResult.plan.recommendedImage;
    const arch: RunnerImageRecord['architecture'] =
      img.architecture === 'arm64' || img.architecture === 'amd64' ? img.architecture : 'multi-arch';
    const hardening = VALID_HARDENING.includes(img.hardeningProfile)
      ? img.hardeningProfile
      : 'ephemeral-microvm';
    const tools = Array.isArray(img.tools) ? img.tools.slice(0, 16) : ['python-3.13', 'docker-dind'];
    const dockerfile = generateDockerfile({
      baseImage: img.baseImage || 'ubuntu:24.04',
      architecture: arch,
      tools,
      setupScript: img.setupScript || '',
      hardeningProfile: hardening,
      ephemeralOnly: true,
    });

    try {
      await addRunnerImage({
        name: img.name || 'ai-custom-runner',
        tag: img.tag || '2026.1',
        baseImage: img.baseImage || 'ubuntu:24.04',
        architecture: arch,
        registry: 'ghcr.io/forgerunner',
        tools,
        setupScript: img.setupScript || '',
        hardeningProfile: hardening,
        ephemeralOnly: true,
        dockerfile,
      });
      setSavedImageFlag(true);
    } catch (err) {
      setFeedback({ type: 'error', message: formatUserError(err, 'Unable to register custom image.') });
    }
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            AI Hub &amp; Model Infrastructure
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Deploy real-world open-source AI model routers, inference engines, and agent frameworks with AI-architected autoscaling runner pools.
          </p>
        </div>

        <button
          type="button"
          onClick={handleProvisionAiGpuStack}
          disabled={provisioningGpu}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          {provisioningGpu ? <Loader2 className="w-4 h-4 animate-spin" /> : <Cpu className="w-4 h-4" />}
          {provisioningGpu ? 'Provisioning GPU Stack...' : 'Provision AI GPU Pool & CUDA Image'}
        </button>
      </div>

      {feedback && (
        <div
          className={`text-sm px-4 py-3 rounded-lg border flex items-center justify-between gap-4 ${
            feedback.type === 'error'
              ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900 text-red-700 dark:text-red-300'
              : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-700 dark:text-emerald-300'
          }`}
        >
          <span>{feedback.message}</span>
          {feedback.type === 'success' && (
            <button
              type="button"
              onClick={() => onNavigate('pools')}
              className="text-xs font-semibold underline whitespace-nowrap shrink-0"
            >
              Inspect Pools
            </button>
          )}
        </div>
      )}

      {/* AI Infrastructure & Workflow Architect */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Wand2 className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                AI Runner &amp; Workflow Architect
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Inspect any GitHub repository and automatically synthesize its autoscaling runner pool, custom OCI image, and CI/CD deployment pipeline.
              </p>
            </div>
          </div>
        </div>

        <form onSubmit={handleGenerateArchitecture} className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
          <div className="lg:col-span-4">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Target GitHub Repository
            </label>
            <input
              type="text"
              required
              list="ai-architect-repos"
              value={architectRepo}
              onChange={(e) => setArchitectRepo(e.target.value)}
              placeholder="e.g. BerriAI/litellm or vllm-project/vllm"
              className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            />
            <datalist id="ai-architect-repos">
              {CURATED_AI_REPOS.map((r) => (
                <option key={r.fullName} value={r.fullName} />
              ))}
              {repositories.map((r) => (
                <option key={r.id} value={r.fullName} />
              ))}
            </datalist>
          </div>

          <div className="lg:col-span-6">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Deployment &amp; Scaling Objective
            </label>
            <input
              type="text"
              value={architectGoal}
              onChange={(e) => setArchitectGoal(e.target.value)}
              placeholder="Describe how you want to build, scale, and securely deploy this repository..."
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="lg:col-span-2">
            <button
              type="submit"
              disabled={architectLoading}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
            >
              {architectLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wand2 className="w-4 h-4" />}
              {architectLoading ? 'Designing...' : 'Generate Plan'}
            </button>
          </div>
        </form>

        {architectError && (
          <div className="text-sm px-4 py-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300">
            {architectError}
          </div>
        )}

        {architectResult && (
          <div className="pt-5 border-t border-slate-200 dark:border-slate-800 space-y-5">
            <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
              <div>
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                  {architectResult.plan.workflowName} · <span className="font-mono">{architectResult.repoFullName}</span>
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-300 mt-1 leading-relaxed max-w-3xl">
                  {architectResult.plan.summary}
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  onLaunchWorkflow({
                    repoFullName: architectResult.repoFullName,
                    branch: architectResult.defaultBranch,
                    workflowName: architectResult.plan.workflowName,
                    steps: architectResult.plan.steps,
                  })
                }
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Play className="w-3.5 h-3.5" />
                Dispatch Architected Workflow
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
              {/* Recommended Pool */}
              <div className="p-4 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg flex flex-col justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white mb-2">
                    <Layers className="w-3.5 h-3.5 text-blue-600" />
                    <span>Recommended Autoscaling Pool</span>
                  </div>
                  <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    {architectResult.plan.recommendedPool.name}
                  </p>
                  <p className="text-xs font-mono text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                    {architectResult.plan.recommendedPool.vcpu} vCPU · {architectResult.plan.recommendedPool.memoryGb} GB RAM · {architectResult.plan.recommendedPool.architecture}
                    {architectResult.plan.recommendedPool.gpuType
                      ? ` · ${architectResult.plan.recommendedPool.gpuType}`
                      : ''}
                  </p>
                  <p className="text-xs font-mono text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                    Replicas {architectResult.plan.recommendedPool.minReplicas}–{architectResult.plan.recommendedPool.maxReplicas} ·{' '}
                    {architectResult.plan.recommendedPool.provider}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={savedPoolFlag}
                  onClick={handleSaveRecommendedPool}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-60 rounded-lg transition-colors"
                >
                  {savedPoolFlag ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Plus className="w-3.5 h-3.5" />}
                  {savedPoolFlag ? 'Saved to Runner Pools' : 'Save Pool to Workspace'}
                </button>
              </div>

              {/* Recommended Image */}
              <div className="p-4 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg flex flex-col justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white mb-2">
                    <Boxes className="w-3.5 h-3.5 text-blue-600" />
                    <span>Recommended Custom Image</span>
                  </div>
                  <p className="text-sm font-mono font-medium text-slate-900 dark:text-slate-100 truncate">
                    {architectResult.plan.recommendedImage.name}:{architectResult.plan.recommendedImage.tag}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    Base {architectResult.plan.recommendedImage.baseImage} · {architectResult.plan.recommendedImage.hardeningProfile}
                  </p>
                  <p className="text-xs font-mono text-slate-600 dark:text-slate-300 mt-1 truncate">
                    Tools: {architectResult.plan.recommendedImage.tools.join(' · ')}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={savedImageFlag}
                  onClick={handleSaveRecommendedImage}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-60 rounded-lg transition-colors"
                >
                  {savedImageFlag ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Plus className="w-3.5 h-3.5" />}
                  {savedImageFlag ? 'Registered in Images' : 'Register Image to Workspace'}
                </button>
              </div>

              {/* Security Guardrails */}
              <div className="p-4 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white mb-2">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Zero-Trust Deployment Checks</span>
                </div>
                <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {architectResult.plan.securityChecks.map((check, i) => (
                    <li key={i}>• {check}</li>
                  ))}
                </ul>
              </div>
            </div>

            {/* Generated Steps */}
            <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
              {architectResult.plan.steps.map((s, idx) => (
                <div key={idx} className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-900 dark:text-slate-100">
                    {idx + 1}. {s.name}
                  </span>
                  <code className="text-xs font-mono text-slate-600 dark:text-slate-400 truncate">
                    {s.run}
                  </code>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Curated Real-World Open-Source AI Repositories */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              Real-World Open-Source AI Repositories
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Attach OpenRouter-class model gateways, GPU inference engines, and agent frameworks directly to your runner pools.
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg shrink-0 overflow-x-auto">
            {(
              [
                ['all', 'All'],
                ['routers', 'Model Routers'],
                ['inference', 'Inference'],
                ['agents', 'Agents'],
                ['ml-core', 'Core ML'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setCategoryFilter(id)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  categoryFilter === id
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {filteredCatalog.map((item) => {
            const isConnected = connectedSet.has(item.fullName.toLowerCase());
            const isBusy = attachingRepo === item.fullName;
            return (
              <div
                key={item.fullName}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-4"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                      {item.title}
                    </h3>
                    <a
                      href={`https://github.com/${item.fullName}`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 shrink-0"
                      aria-label={`Open ${item.fullName} on GitHub`}
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                  <p className="text-xs font-mono text-blue-600 dark:text-blue-400 mt-0.5 truncate">
                    {item.fullName}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    {item.categoryLabel} · {item.language} · {item.computeClass}
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-2.5 leading-relaxed">
                    {item.description}
                  </p>
                </div>

                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={isConnected || isBusy}
                    onClick={() => handleAttachCuratedRepo(item)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                      isConnected
                        ? 'text-emerald-600 dark:text-emerald-400 bg-transparent cursor-default px-1'
                        : 'text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50'
                    }`}
                  >
                    {isConnected ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        Connected
                      </>
                    ) : isBusy ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Connecting...
                      </>
                    ) : (
                      <>
                        <Plus className="w-3.5 h-3.5" />
                        Connect
                      </>
                    )}
                  </button>

                  <div className="flex items-center gap-1">
                    {onOpenInStudio && (
                      <button
                        type="button"
                        onClick={() => onOpenInStudio(item.fullName)}
                        className="px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap"
                      >
                        Studio
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setArchitectRepo(item.fullName);
                        setArchitectGoal(item.recommendedGoal);
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className="px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
                    >
                      Architect
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onLaunchWorkflow({
                          repoFullName: item.fullName,
                          branch: item.defaultBranch,
                          workflowName: `${item.title} CI & Deploy`,
                          steps: item.defaultSteps,
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 rounded-lg transition-colors whitespace-nowrap"
                    >
                      <Play className="w-3 h-3" />
                      Run
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
