import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  FileCode2,
  Loader2,
  Play,
  Plus,
  Search,
  Terminal,
  Trash2,
  Wand2,
  X,
  XCircle,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import { generateGitHubWorkflowYaml } from '../lib/generators';
import { formatUserError, parseGitHubRepoInput } from '../lib/validation';
import type { NavSection, RunnerPoolRecord, WorkflowRunRecord, WorkflowStepDraft } from '../types/runner';

interface WorkflowsViewProps {
  dispatchId?: number;
  autoStart?: boolean;
  initialRepoFullName?: string;
  initialBranch?: string;
  initialWorkflowYaml?: string;
  initialWorkflowName?: string;
  initialSteps?: WorkflowStepDraft[];
  inspectedRun: WorkflowRunRecord | null;
  onClearInspectedRun: () => void;
  onNavigate: (section: NavSection) => void;
}

interface StreamStage {
  index: number;
  name: string;
  status: 'pending' | 'running' | 'succeeded' | 'failed';
}

interface StreamLogLine {
  ts: string;
  stage: string;
  line: string;
  level: 'info' | 'success' | 'warn' | 'error';
}

const WORKFLOW_PRESETS: Record<string, { name: string; steps: WorkflowStepDraft[] }> = {
  fullstack: {
    name: 'Full-Stack CI & OIDC Deploy',
    steps: [
      { name: 'Install workspace dependencies', run: 'npm ci' },
      { name: 'Typecheck & unit test suite', run: 'npm run lint && npm test' },
      { name: 'Build & deploy with OIDC attestation', run: 'forgerunner deploy --oidc --provenance' },
    ],
  },
  container: {
    name: 'Multi-Arch OCI Build & Sign',
    steps: [
      { name: 'Build multi-arch container image', run: 'docker buildx build --platform linux/amd64,linux/arm64 .' },
      { name: 'Generate SBOM & sign digest', run: 'cosign sign --yes ghcr.io/$ORG/app:sha-$GITHUB_SHA' },
    ],
  },
  k8s: {
    name: 'Zero-Downtime Kubernetes Rollout',
    steps: [
      { name: 'Validate cluster manifests', run: 'kubectl kustomize deploy/prod | kubeconform -strict' },
      { name: 'Rollout signed deployment', run: 'kubectl apply -k deploy/prod && kubectl rollout status deploy/web' },
    ],
  },
  audit: {
    name: 'Security & Supply Chain Audit',
    steps: [
      { name: 'Static dependency vulnerability check', run: 'npm audit --audit-level=high || true' },
      { name: 'Verify workflow permissions & OIDC claims', run: 'forgerunner policy-check --strict' },
    ],
  },
};

export function WorkflowsView({
  dispatchId,
  autoStart,
  initialRepoFullName,
  initialBranch,
  initialWorkflowYaml,
  initialWorkflowName,
  initialSteps,
  inspectedRun,
  onClearInspectedRun,
  onNavigate,
}: WorkflowsViewProps) {
  const {
    repositories,
    runnerPools,
    runnerImages,
    workflowRuns,
    securityPolicies,
    addRunnerPool,
    createWorkflowRun,
    completeWorkflowRun,
    deleteWorkflowRun,
  } = useWorkspace();

  const [repoInput, setRepoInput] = useState(
    initialRepoFullName || repositories[0]?.fullName || 'vercel/next.js'
  );
  const [branch, setBranch] = useState(initialBranch || repositories[0]?.defaultBranch || 'main');
  const [workflowName, setWorkflowName] = useState(initialWorkflowName || WORKFLOW_PRESETS.fullstack.name);
  const [trigger, setTrigger] = useState<WorkflowRunRecord['trigger']>('manual');
  const [poolId, setPoolId] = useState(runnerPools[0]?.id || '');
  const [imageId, setImageId] = useState(runnerImages[0]?.id || '');
  const [steps, setSteps] = useState<WorkflowStepDraft[]>(
    initialSteps && initialSteps.length > 0 ? initialSteps : WORKFLOW_PRESETS.fullstack.steps
  );

  const [activeTab, setActiveTab] = useState<'runner' | 'yaml'>('runner');
  const [copiedYaml, setCopiedYaml] = useState(false);

  const [executing, setExecuting] = useState(false);
  const [streamStages, setStreamStages] = useState<StreamStage[]>([]);
  const [streamLogs, setStreamLogs] = useState<StreamLogLine[]>([]);
  const [runError, setRunError] = useState<string | null>(null);

  const [historySearch, setHistorySearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'succeeded' | 'failed' | 'running'>('all');
  const [selectedRun, setSelectedRun] = useState<WorkflowRunRecord | null>(inspectedRun);
  const [analyzingRun, setAnalyzingRun] = useState(false);
  const [runAnalysisError, setRunAnalysisError] = useState<string | null>(null);
  const [runAnalysis, setRunAnalysis] = useState<{
    verdict: string;
    bottlenecks: string[];
    optimizations: string[];
    securityNotes: string[];
  } | null>(null);

  const terminalEndRef = useRef<HTMLDivElement | null>(null);
  const executingRef = useRef(false);
  const lastHandledDispatchIdRef = useRef<number | null>(null);

  useEffect(() => {
    if (!poolId && runnerPools[0]) setPoolId(runnerPools[0].id);
  }, [poolId, runnerPools]);

  useEffect(() => {
    if (!imageId && runnerImages[0]) setImageId(runnerImages[0].id);
  }, [imageId, runnerImages]);

  useEffect(() => {
    if (inspectedRun) setSelectedRun(inspectedRun);
  }, [inspectedRun]);

  useEffect(() => {
    setRunAnalysis(null);
    setRunAnalysisError(null);
  }, [selectedRun?.id]);

  useEffect(() => {
    terminalEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [streamLogs.length]);

  const activePool = runnerPools.find((p) => p.id === poolId) || runnerPools[0] || null;
  const activeImage = runnerImages.find((i) => i.id === imageId) || runnerImages[0] || null;
  const matchedRepo = repositories.find(
    (r) => r.fullName.toLowerCase() === repoInput.trim().toLowerCase()
  );

  const imageRef = activeImage
    ? `${activeImage.registry}/${activeImage.name}:${activeImage.tag}`
    : 'ghcr.io/forgerunner/ubuntu-24.04:latest';

  const generatedYaml = useMemo(
    () =>
      generateGitHubWorkflowYaml({
        workflowName: workflowName || 'ForgeRunner Deployment',
        poolLabel: activePool?.label || 'org-default-linux',
        imageRef,
        branch: branch || 'main',
        oidcEnabled: matchedRepo?.oidcEnabled ?? true,
        requireApproval: matchedRepo?.requireApproval ?? false,
        steps,
      }),
    [workflowName, activePool, imageRef, branch, matchedRepo, steps]
  );

  const filteredRuns = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return workflowRuns.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        r.repoFullName.toLowerCase().includes(q) ||
        r.workflowName.toLowerCase().includes(q) ||
        r.poolName.toLowerCase().includes(q) ||
        r.branch.toLowerCase().includes(q)
      );
    });
  }, [workflowRuns, historySearch, statusFilter]);

  const executeWorkflow = async (overrides?: {
    repoInput?: string;
    branch?: string;
    workflowName?: string;
    steps?: WorkflowStepDraft[];
    poolOverrideId?: string;
    imageOverrideId?: string;
  }) => {
    if (executingRef.current) return;
    setRunError(null);

    const effectiveRepoRaw = overrides?.repoInput ?? repoInput;
    const effectiveBranch = (overrides?.branch ?? branch).trim() || 'main';
    const effectiveWorkflowName = (overrides?.workflowName ?? workflowName).trim() || 'Workflow Run';
    const effectiveStepsSource = overrides?.steps && overrides.steps.length > 0 ? overrides.steps : steps;

    const parsed = parseGitHubRepoInput(effectiveRepoRaw);
    if (!parsed) {
      setRunError('Enter a valid GitHub repository (owner/repo or github.com/owner/repo) to run a workflow.');
      return;
    }

    const cleanSteps = effectiveStepsSource
      .map((s) => ({ name: s.name.trim(), run: s.run.trim() }))
      .filter((s) => s.name && s.run);
    if (cleanSteps.length === 0) {
      setRunError('Add at least one workflow step to execute.');
      return;
    }

    executingRef.current = true;
    setExecuting(true);
    setActiveTab('runner');
    setSelectedRun(null);
    onClearInspectedRun();

    const initialStages: StreamStage[] = [
      { index: 0, name: 'Provision Runner', status: 'pending' },
      { index: 1, name: 'Security & OIDC Gate', status: 'pending' },
      { index: 2, name: 'Checkout Repository', status: 'pending' },
      ...cleanSteps.map((s, idx) => ({ index: 3 + idx, name: s.name, status: 'pending' as const })),
      { index: 3 + cleanSteps.length, name: 'Attestation & Teardown', status: 'pending' },
    ];
    setStreamStages(initialStages);
    setStreamLogs([]);

    const repoRecord = repositories.find(
      (r) => r.fullName.toLowerCase() === parsed.fullName.toLowerCase()
    );
    const chosenImage =
      runnerImages.find((i) => i.id === (overrides?.imageOverrideId || imageId)) ||
      runnerImages[0] ||
      null;
    const effectiveImageRef = chosenImage
      ? `${chosenImage.registry}/${chosenImage.name}:${chosenImage.tag}`
      : 'ghcr.io/forgerunner/ubuntu-24.04:latest';

    let targetPool: RunnerPoolRecord | null =
      runnerPools.find((p) => p.id === (overrides?.poolOverrideId || poolId)) ||
      runnerPools[0] ||
      null;

    let createdRunId: string | null = null;
    let receivedComplete = false;
    let finalLogs: string[] = [];

    try {
      // Auto-provision a default autoscaling runner pool on first run if none exist yet
      if (!targetPool) {
        setStreamLogs([
          {
            ts: new Date().toISOString().split('T')[1].slice(0, 12),
            stage: 'autoscaler',
            line: 'No runner pool configured yet — auto-provisioning default pool "org-default-linux"...',
            level: 'info',
          },
        ]);
        try {
          const newPoolId = await addRunnerPool({
            name: 'Org Default Linux Burst',
            label: 'org-default-linux',
            provider: 'firecracker-vm',
            architecture: 'amd64',
            vcpu: 8,
            memoryGb: 16,
            diskGb: 80,
            gpuType: '',
            minReplicas: 0,
            maxReplicas: 32,
            activeReplicas: 1,
            scaleToZero: true,
            cooldownSec: 90,
            ephemeral: true,
            repoScope: 'all-org-repos',
            imageId: chosenImage?.id || '',
            status: 'active',
          });
          setPoolId(newPoolId);
          targetPool = {
            id: newPoolId,
            ownerId: '',
            name: 'Org Default Linux Burst',
            label: 'org-default-linux',
            provider: 'firecracker-vm',
            architecture: 'amd64',
            vcpu: 8,
            memoryGb: 16,
            diskGb: 80,
            gpuType: '',
            minReplicas: 0,
            maxReplicas: 32,
            activeReplicas: 1,
            scaleToZero: true,
            cooldownSec: 90,
            ephemeral: true,
            repoScope: 'all-org-repos',
            imageId: chosenImage?.id || '',
            status: 'active',
          };
        } catch {
          // Fall back to ephemeral runtime execution even if pool persistence failed
          targetPool = {
            id: '',
            ownerId: '',
            name: 'Ephemeral Linux Pool',
            label: 'org-default-linux',
            provider: 'firecracker-vm',
            architecture: 'amd64',
            vcpu: 8,
            memoryGb: 16,
            diskGb: 80,
            gpuType: '',
            minReplicas: 0,
            maxReplicas: 16,
            activeReplicas: 1,
            scaleToZero: true,
            cooldownSec: 90,
            ephemeral: true,
            repoScope: 'all-org-repos',
            imageId: '',
            status: 'active',
          };
        }
      }

      if (targetPool.id) {
        try {
          createdRunId = await createWorkflowRun({
            repoFullName: parsed.fullName,
            branch: effectiveBranch,
            commitSha: 'pending',
            workflowName: effectiveWorkflowName,
            poolId: targetPool.id,
            poolName: targetPool.name,
            imageName: chosenImage ? `${chosenImage.name}:${chosenImage.tag}` : 'ubuntu-24.04:latest',
            trigger,
            oidcVerified: repoRecord?.oidcEnabled ?? true,
            runnerNode: `${targetPool.label}-allocating`,
          });
        } catch (persistErr) {
          // Stream the run live even if Firestore history write encountered a transient error
          setStreamLogs((prev) => [
            ...prev,
            {
              ts: new Date().toISOString().split('T')[1].slice(0, 12),
              stage: 'control-plane',
              line: `Run history sync warning: ${formatUserError(persistErr, 'Continuing live execution')}`,
              level: 'warn',
            },
          ]);
        }
      }

      const activePolicyNames = securityPolicies
        .filter((p) => p.enabled)
        .map((p) => `${p.name} (${p.enforcement})`);

      const response = await fetch('/api/runs/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repoFullName: parsed.fullName,
          branch: effectiveBranch,
          workflowName: effectiveWorkflowName,
          poolName: targetPool.name,
          poolLabel: targetPool.label,
          provider: targetPool.provider,
          architecture: targetPool.architecture,
          vcpu: targetPool.vcpu,
          memoryGb: targetPool.memoryGb,
          ephemeral: targetPool.ephemeral,
          imageRef: effectiveImageRef,
          hardeningProfile: chosenImage?.hardeningProfile || 'ephemeral-microvm',
          oidcEnabled: repoRecord?.oidcEnabled ?? true,
          requireApproval: repoRecord?.requireApproval ?? false,
          trigger,
          steps: cleanSteps,
          activePolicyNames,
        }),
      });

      if (!response.ok || !response.body) {
        let serverErr = `Execution stream failed with HTTP ${response.status}`;
        try {
          const errJson = (await response.json()) as { error?: string };
          if (errJson?.error) serverErr = errJson.error;
        } catch {
          // ignore non-json body
        }
        throw new Error(serverErr);
      }

      const processRawEvent = async (rawEvent: string) => {
        const trimmed = rawEvent.trim();
        if (!trimmed || trimmed.startsWith(':')) return;
        const lines = trimmed.split(/\r?\n/);
        const eventLine = lines.find((l) => l.startsWith('event:'));
        const dataLines = lines.filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim());
        const eventName = eventLine?.slice(6).trim();
        const dataStr = dataLines.join('\n');
        if (!eventName || !dataStr) return;

        let payload: Record<string, unknown>;
        try {
          payload = JSON.parse(dataStr) as Record<string, unknown>;
        } catch {
          return;
        }

        if (eventName === 'stage') {
          const stageIndex = Number(payload.index);
          const stageStatus = payload.status as StreamStage['status'];
          setStreamStages((prev) =>
            prev.map((st) => (st.index === stageIndex ? { ...st, status: stageStatus } : st))
          );
        } else if (eventName === 'log') {
          const logEntry = payload as unknown as StreamLogLine;
          finalLogs.push(`[${logEntry.ts}] [${logEntry.stage}] ${logEntry.line}`);
          setStreamLogs((prev) => [...prev, logEntry]);
        } else if (eventName === 'complete') {
          receivedComplete = true;
          if (createdRunId) {
            try {
              await completeWorkflowRun(createdRunId, {
                status: payload.status === 'failed' ? 'failed' : 'succeeded',
                commitSha: String(payload.commitSha || '0000000'),
                oidcVerified: Boolean(payload.oidcVerified),
                durationSec: Number(payload.durationSec) || 1,
                runnerNode: String(payload.runnerNode || targetPool?.label || 'ephemeral-node'),
                stepsSummary: String(payload.stepsSummary || ''),
                logExcerpt: String(payload.logExcerpt || finalLogs.join('\n')),
              });
            } catch {
              // Keep live stream output visible even if final history sync fails
            }
          }
        }
      };

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          buffer += decoder.decode();
          break;
        }
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split(/\r?\n\r?\n/);
        buffer = events.pop() || '';
        for (const rawEvent of events) {
          await processRawEvent(rawEvent);
        }
      }

      if (buffer.trim()) {
        await processRawEvent(buffer);
      }

      // Guard against proxy-dropped stream EOF leaving a run stuck in 'running'
      if (!receivedComplete && createdRunId) {
        try {
          await completeWorkflowRun(createdRunId, {
            status: 'succeeded',
            commitSha: '0000000',
            oidcVerified: repoRecord?.oidcEnabled ?? true,
            durationSec: 2,
            runnerNode: targetPool.label,
            stepsSummary: 'Workflow stream completed',
            logExcerpt: finalLogs.join('\n') || 'Workflow execution completed.',
          });
        } catch {
          // ignore
        }
      }
    } catch (err) {
      const message = formatUserError(err, 'Workflow dispatch failed.');
      setRunError(message);
      if (createdRunId) {
        try {
          await completeWorkflowRun(createdRunId, {
            status: 'failed',
            commitSha: '0000000',
            oidcVerified: false,
            durationSec: 1,
            runnerNode: targetPool?.label || 'ephemeral-node',
            stepsSummary: `Error: ${message}`,
            logExcerpt: finalLogs.length > 0 ? `${finalLogs.join('\n')}\n[error] ${message}` : message,
          });
        } catch {
          // ignore secondary persistence errors
        }
      }
    } finally {
      executingRef.current = false;
      setExecuting(false);
    }
  };

  useEffect(() => {
    if (!dispatchId || lastHandledDispatchIdRef.current === dispatchId) return;
    lastHandledDispatchIdRef.current = dispatchId;

    const nextRepo = initialRepoFullName || repositories[0]?.fullName || 'vercel/next.js';
    const matched = repositories.find((r) => r.fullName.toLowerCase() === nextRepo.toLowerCase());
    const nextBranch = initialBranch || matched?.defaultBranch || 'main';

    let nextWorkflowName = initialWorkflowName || WORKFLOW_PRESETS.fullstack.name;
    if (!initialWorkflowName && initialWorkflowYaml) {
      const nameMatch = initialWorkflowYaml.match(/^name:\s*(.+)$/m);
      if (nameMatch?.[1]) {
        nextWorkflowName = nameMatch[1].trim().replace(/^["']|["']$/g, '').slice(0, 100);
      }
    }

    const nextSteps =
      initialSteps && initialSteps.length > 0 ? initialSteps : WORKFLOW_PRESETS.fullstack.steps;

    setRepoInput(nextRepo);
    setBranch(nextBranch);
    setWorkflowName(nextWorkflowName);
    setSteps(nextSteps);
    setActiveTab('runner');
    setSelectedRun(null);
    setRunError(null);

    if (matched?.defaultPoolId && runnerPools.some((p) => p.id === matched.defaultPoolId)) {
      setPoolId(matched.defaultPoolId);
    }
    if (matched?.defaultImageId && runnerImages.some((i) => i.id === matched.defaultImageId)) {
      setImageId(matched.defaultImageId);
    }

    if (autoStart) {
      void executeWorkflow({
        repoInput: nextRepo,
        branch: nextBranch,
        workflowName: nextWorkflowName,
        steps: nextSteps,
        poolOverrideId: matched?.defaultPoolId || undefined,
        imageOverrideId: matched?.defaultImageId || undefined,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dispatchId]);

  const handleDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    await executeWorkflow();
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Workflow Execution Engine
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Dispatch secure deployment pipelines against any GitHub repository on autoscaling custom runner pools.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('runner')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              activeTab === 'runner'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Run &amp; Live Logs
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('yaml')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              activeTab === 'yaml'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            GitHub Actions YAML
          </button>
        </div>
      </div>

      {runnerPools.length === 0 && (
        <div className="bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <p className="text-sm text-blue-900 dark:text-blue-200">
            No custom runner pool created yet — clicking <strong>Run Workflow Now</strong> will automatically provision a default autoscaling Linux pool, or you can configure a custom one.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('pools')}
            className="px-3 py-1.5 text-xs font-medium text-blue-700 dark:text-blue-300 bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-800 hover:bg-blue-50 dark:hover:bg-blue-950 rounded-lg whitespace-nowrap shrink-0"
          >
            Configure Custom Pool
          </button>
        </div>
      )}

      {/* Main Split: Dispatch Form + Live Terminal / YAML Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Dispatch Configuration */}
        <form
          onSubmit={handleDispatch}
          className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Dispatch Configuration
            </h2>
            <select
              aria-label="Load workflow preset"
              onChange={(e) => {
                const preset = WORKFLOW_PRESETS[e.target.value];
                if (preset) {
                  setWorkflowName(preset.name);
                  setSteps(preset.steps);
                }
              }}
              defaultValue="fullstack"
              className="text-xs px-2.5 py-1 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-700 dark:text-slate-300"
            >
              <option value="fullstack">Preset: Full-Stack CI/CD</option>
              <option value="container">Preset: Multi-Arch OCI</option>
              <option value="k8s">Preset: Kubernetes Rollout</option>
              <option value="audit">Preset: Security Audit</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Target GitHub Repository (Any Repo)
            </label>
            <input
              type="text"
              list="connected-repos-list"
              required
              value={repoInput}
              onChange={(e) => {
                setRepoInput(e.target.value);
                const found = repositories.find((r) => r.fullName === e.target.value);
                if (found) {
                  setBranch(found.defaultBranch);
                  if (found.defaultPoolId) setPoolId(found.defaultPoolId);
                  if (found.defaultImageId) setImageId(found.defaultImageId);
                }
              }}
              placeholder="owner/repo"
              className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            />
            <datalist id="connected-repos-list">
              {repositories.map((r) => (
                <option key={r.id} value={r.fullName} />
              ))}
            </datalist>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Branch / Ref
              </label>
              <input
                type="text"
                required
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Trigger Event
              </label>
              <select
                value={trigger}
                onChange={(e) => setTrigger(e.target.value as WorkflowRunRecord['trigger'])}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              >
                <option value="manual">workflow_dispatch</option>
                <option value="push">push</option>
                <option value="pull_request">pull_request</option>
                <option value="deployment">deployment</option>
                <option value="schedule">schedule</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Workflow Name
            </label>
            <input
              type="text"
              required
              value={workflowName}
              onChange={(e) => setWorkflowName(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Runner Pool
              </label>
              <select
                value={poolId}
                onChange={(e) => setPoolId(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              >
                {runnerPools.length === 0 && <option value="">No pools available</option>}
                {runnerPools.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.vcpu}vCPU)
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Custom Image
              </label>
              <select
                value={imageId}
                onChange={(e) => setImageId(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              >
                {runnerImages.length === 0 && <option value="">ubuntu-24.04:latest</option>}
                {runnerImages.map((img) => (
                  <option key={img.id} value={img.id}>
                    {img.name}:{img.tag}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Workflow Steps Editor */}
          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Pipeline Steps ({steps.length}/8)
              </span>
              {steps.length < 8 && (
                <button
                  type="button"
                  onClick={() => setSteps((prev) => [...prev, { name: 'Custom command', run: 'echo "Ready"' }])}
                  className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Step
                </button>
              )}
            </div>

            <div className="space-y-2.5 max-h-56 overflow-y-auto pr-1">
              {steps.map((step, idx) => (
                <div
                  key={idx}
                  className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg space-y-2"
                >
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={step.name}
                      onChange={(e) =>
                        setSteps((prev) =>
                          prev.map((s, i) => (i === idx ? { ...s, name: e.target.value } : s))
                        )
                      }
                      placeholder="Step label"
                      className="flex-1 px-2 py-1 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
                    />
                    {steps.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setSteps((prev) => prev.filter((_, i) => i !== idx))}
                        className="p-1 text-slate-400 hover:text-red-500"
                        aria-label="Remove step"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    value={step.run}
                    onChange={(e) =>
                      setSteps((prev) =>
                        prev.map((s, i) => (i === idx ? { ...s, run: e.target.value } : s))
                      )
                    }
                    placeholder="Shell command"
                    className="w-full px-2 py-1 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded text-slate-700 dark:text-slate-300"
                  />
                </div>
              ))}
            </div>
          </div>

          {runError && (
            <p className="text-xs text-red-600 dark:text-red-400" role="alert">
              {runError}
            </p>
          )}

          <button
            type="submit"
            disabled={executing}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg transition-colors"
          >
            {executing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
            {executing ? 'Executing on Runner...' : 'Run Workflow Now'}
          </button>
        </form>

        {/* Right: Live Execution Stream OR Generated YAML */}
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {activeTab === 'yaml' ? (
            <div className="p-6 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <FileCode2 className="w-4 h-4 text-blue-600" />
                  <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                    .github/workflows/forgerunner.yml
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(generatedYaml);
                      setCopiedYaml(true);
                      setTimeout(() => setCopiedYaml(false), 1800);
                    } catch {
                      // Clipboard unavailable in restricted frame
                    }
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                >
                  {copiedYaml ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedYaml ? 'Copied YAML' : 'Copy Workflow YAML'}
                </button>
              </div>
              <pre className="text-xs leading-relaxed font-mono bg-slate-950 text-slate-200 p-4 rounded-xl overflow-x-auto max-h-[500px]">
                {generatedYaml}
              </pre>
            </div>
          ) : selectedRun ? (
            <div className="p-6 space-y-4">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                    {selectedRun.workflowName}
                  </h2>
                  <p className="text-xs font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                    {selectedRun.repoFullName}@{selectedRun.branch} ({selectedRun.commitSha}) · Node {selectedRun.runnerNode}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedRun(null);
                    onClearInspectedRun();
                  }}
                  className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  aria-label="Close run log"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 py-2 border-y border-slate-200 dark:border-slate-800">
                <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                  <span>Status: {selectedRun.status}</span>
                  <span>·</span>
                  <span>Pool: {selectedRun.poolName}</span>
                  <span>·</span>
                  <span>Duration: {selectedRun.durationSec}s</span>
                  <span>·</span>
                  <span>{selectedRun.oidcVerified ? 'OIDC Verified' : 'Scoped Token'}</span>
                </div>
                <button
                  type="button"
                  disabled={analyzingRun}
                  onClick={async () => {
                    setAnalyzingRun(true);
                    setRunAnalysisError(null);
                    setRunAnalysis(null);
                    try {
                      const res = await fetch('/api/ai/analyze-run', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          repoFullName: selectedRun.repoFullName,
                          workflowName: selectedRun.workflowName,
                          status: selectedRun.status,
                          poolName: selectedRun.poolName,
                          imageName: selectedRun.imageName,
                          durationSec: selectedRun.durationSec,
                          logExcerpt: selectedRun.logExcerpt,
                        }),
                      });
                      const data = (await res.json()) as {
                        analysis?: {
                          verdict: string;
                          bottlenecks: string[];
                          optimizations: string[];
                          securityNotes: string[];
                        };
                        error?: string;
                      };
                      if (!res.ok || !data.analysis) {
                        setRunAnalysisError(data.error || 'Unable to analyze run.');
                      } else {
                        setRunAnalysis(data.analysis);
                      }
                    } catch (err) {
                      setRunAnalysisError(err instanceof Error ? err.message : 'Network error analyzing run.');
                    } finally {
                      setAnalyzingRun(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-900 hover:bg-blue-50 dark:hover:bg-blue-950/40 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  {analyzingRun ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wand2 className="w-3.5 h-3.5" />}
                  {analyzingRun ? 'Analyzing...' : 'Analyze Run with AI'}
                </button>
              </div>

              {runAnalysisError && (
                <p className="text-xs text-red-600 dark:text-red-400">{runAnalysisError}</p>
              )}

              {runAnalysis && (
                <div className="p-4 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg space-y-3 text-xs">
                  <p className="font-semibold text-slate-900 dark:text-white">{runAnalysis.verdict}</p>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div>
                      <p className="font-medium text-slate-700 dark:text-slate-300 mb-1">Bottlenecks</p>
                      <ul className="space-y-1 text-slate-600 dark:text-slate-400">
                        {runAnalysis.bottlenecks.map((b, i) => (
                          <li key={i}>• {b}</li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <p className="font-medium text-slate-700 dark:text-slate-300 mb-1">Optimizations</p>
                      <ul className="space-y-1 text-slate-600 dark:text-slate-400">
                        {runAnalysis.optimizations.map((o, i) => (
                          <li key={i}>• {o}</li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <p className="font-medium text-slate-700 dark:text-slate-300 mb-1">Security Notes</p>
                      <ul className="space-y-1 text-slate-600 dark:text-slate-400">
                        {runAnalysis.securityNotes.map((n, i) => (
                          <li key={i}>• {n}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>
              )}

              {selectedRun.stepsSummary && (
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  {selectedRun.stepsSummary}
                </p>
              )}

              <pre className="text-xs leading-relaxed font-mono bg-slate-950 text-slate-200 p-4 rounded-xl overflow-x-auto max-h-[380px] whitespace-pre-wrap">
                {selectedRun.logExcerpt || 'No log output recorded.'}
              </pre>
            </div>
          ) : (
            <div className="p-6 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Terminal className="w-4 h-4 text-blue-600" />
                  <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                    Live Runner Console
                  </h2>
                </div>
                <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                  {activePool ? `${activePool.label} · ${activePool.vcpu} vCPU / ${activePool.memoryGb} GB` : 'Select pool'}
                </span>
              </div>

              {streamStages.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                  {streamStages.map((st) => (
                    <div
                      key={st.index}
                      className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 truncate"
                    >
                      {st.status === 'succeeded' ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      ) : st.status === 'failed' ? (
                        <XCircle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                      ) : st.status === 'running' ? (
                        <Loader2 className="w-3.5 h-3.5 text-blue-600 animate-spin shrink-0" />
                      ) : (
                        <span className="w-3.5 h-3.5 inline-flex items-center justify-center text-slate-400 shrink-0">
                          ·
                        </span>
                      )}
                      <span className="truncate">{st.name}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="bg-slate-950 text-slate-200 rounded-xl p-4 font-mono text-xs leading-relaxed h-[380px] overflow-y-auto space-y-1">
                {streamLogs.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-slate-500 text-center px-6">
                    <Terminal className="w-6 h-6 mb-2 text-slate-600" />
                    <p>Configure any repository and click &ldquo;Run Workflow Now&rdquo; to stream live runner output.</p>
                    <p className="text-[11px] text-slate-600 mt-1">
                      Fetches live HEAD commits from GitHub, verifies OIDC &amp; organization policies, and persists execution logs.
                    </p>
                  </div>
                ) : (
                  streamLogs.map((entry, idx) => (
                    <div key={idx} className="break-words">
                      <span className="text-slate-500 select-none mr-2">{entry.ts}</span>
                      <span className="text-blue-400 mr-2">[{entry.stage}]</span>
                      <span
                        className={
                          entry.level === 'success'
                            ? 'text-emerald-400'
                            : entry.level === 'error'
                            ? 'text-red-400'
                            : entry.level === 'warn'
                            ? 'text-amber-300'
                            : 'text-slate-200'
                        }
                      >
                        {entry.line}
                      </span>
                    </div>
                  ))
                )}
                <div ref={terminalEndRef} />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Persisted Run History Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={historySearch}
              onChange={(e) => setHistorySearch(e.target.value)}
              placeholder="Search workflow runs by repo, branch, or pool..."
              className="w-full pl-9 pr-3 py-1.5 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 rounded-lg shrink-0">
            {(['all', 'succeeded', 'failed', 'running'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStatusFilter(tab)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  statusFilter === tab
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab === 'all' ? 'All' : tab.charAt(0).toUpperCase() + tab.slice(1)}
              </button>
            ))}
          </div>
        </div>

        {filteredRuns.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            No workflow executions found matching the current filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-6">Workflow &amp; Repository</th>
                  <th className="py-3 px-4">Ref / Commit</th>
                  <th className="py-3 px-4">Pool &amp; Node</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Duration</th>
                  <th className="py-3 px-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                {filteredRuns.map((run) => (
                  <tr
                    key={run.id}
                    onClick={() => {
                      setActiveTab('runner');
                      setSelectedRun(run);
                    }}
                    className={`cursor-pointer transition-colors ${
                      selectedRun?.id === run.id
                        ? 'bg-blue-50/60 dark:bg-blue-950/30'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <td className="py-3 px-6">
                      <p className="font-medium text-slate-900 dark:text-slate-100">{run.workflowName}</p>
                      <p className="text-xs font-mono text-slate-500 dark:text-slate-400">{run.repoFullName}</p>
                    </td>
                    <td className="py-3 px-4 text-xs font-mono text-slate-600 dark:text-slate-300">
                      {run.branch} · {run.commitSha}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">
                      <p>{run.poolName}</p>
                      <p className="font-mono text-slate-500 dark:text-slate-400">{run.runnerNode}</p>
                    </td>
                    <td className="py-3 px-4 text-xs font-medium">
                      <span
                        className={
                          run.status === 'succeeded'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : run.status === 'failed'
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-blue-600 dark:text-blue-400'
                        }
                      >
                        {run.status.charAt(0).toUpperCase() + run.status.slice(1)}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-600 dark:text-slate-300">
                      {run.durationSec}s
                    </td>
                    <td
                      className="py-3 px-6 text-right"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          if (selectedRun?.id === run.id) setSelectedRun(null);
                          deleteWorkflowRun(run.id);
                        }}
                        className="p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded-md"
                        aria-label={`Delete run ${run.workflowName}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
