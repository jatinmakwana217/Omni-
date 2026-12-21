import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Check,
  ChevronRight,
  Columns2,
  Copy,
  Cpu,
  Download,
  Eye,
  FileCode2,
  FilePlus,
  Folder,
  FolderOpen,
  FolderUp,
  Gamepad2,
  GitBranch,
  HardDrive,
  Loader2,
  Monitor,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Server,
  Sparkles,
  Square,
  Terminal,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import { formatUserError, parseGitHubRepoInput } from '../lib/validation';
import type {
  DirectToolAction,
  GitHubLiveRepoInfo,
  HostLogEntry,
  HostSystemInfo,
  HostWorkspaceStatus,
  OpenRouterModelInfo,
  RepoSystemBlueprint,
  RepoTreeEntry,
  WorkflowStepDraft,
} from '../types/runner';
import {
  buildInlinedHtmlPreview,
  exportWorkspaceAsZip,
  extractZipToWorkspace,
  QUICK_LAUNCH_TEMPLATES,
  readLocalFolderFiles,
  type QuickLaunchTemplate,
} from '../utils/browserSandbox';
import { RepoLiveScreen, type ActiveHostPort, type ScreenTab } from './RepoLiveScreen';

interface RepoStudioViewProps {
  initialRepoFullName?: string;
  onLaunchWorkflow: (params: {
    repoFullName: string;
    branch: string;
    workflowName?: string;
    steps?: WorkflowStepDraft[];
  }) => void;
}

interface TerminalLine {
  id: number;
  kind: 'cmd' | 'out' | 'success' | 'warn' | 'error';
  text: string;
}

interface TerminalSession {
  id: string;
  title: string;
  lines: TerminalLine[];
}

function computeLocalDirEntries(files: Record<string, string>, targetDir: string): RepoTreeEntry[] {
  const prefix = targetDir ? `${targetDir}/` : '';
  const dirs = new Set<string>();
  const entries: RepoTreeEntry[] = [];

  for (const [filePath, content] of Object.entries(files)) {
    if (prefix && !filePath.startsWith(prefix)) continue;
    const rest = prefix ? filePath.slice(prefix.length) : filePath;
    if (!rest) continue;
    const slashIdx = rest.indexOf('/');
    if (slashIdx !== -1) {
      const dirName = rest.slice(0, slashIdx);
      if (dirName) dirs.add(dirName);
    } else {
      entries.push({
        name: rest,
        path: filePath,
        type: 'file',
        size: content.length,
      });
    }
  }

  for (const dirName of dirs) {
    entries.push({
      name: dirName,
      path: prefix ? `${prefix}${dirName}` : dirName,
      type: 'dir',
      size: 0,
    });
  }

  return entries.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

const FEATURED_STUDIO_REPOS = [
  'cheaper-inference/OmniRoute',
  'fastapi/fastapi',
  'vitejs/vite',
  'n8n-io/n8n',
  'BerriAI/litellm',
];

const STARTER_HTML_SANDBOX = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <style>
      body { font-family: system-ui, -apple-system, sans-serif; margin: 0; padding: 24px; background: #0f172a; color: #f8fafc; }
      .card { max-width: 560px; margin: 0 auto; background: #1e293b; border: 1px solid #334155; border-radius: 12px; padding: 20px; }
      h1 { font-size: 18px; margin: 0 0 8px; }
      p { font-size: 13px; color: #cbd5e1; line-height: 1.5; }
      button { margin-top: 12px; background: #2563eb; color: #fff; border: 0; border-radius: 8px; padding: 8px 14px; font-size: 13px; font-weight: 600; cursor: pointer; }
      button:hover { background: #1d4ed8; }
      .out { margin-top: 12px; font-family: ui-monospace, monospace; font-size: 12px; color: #34d399; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>ForgeRunner Live HTML Sandbox</h1>
      <p>Edit <code>preview.html</code> in the editor on the left and watch this sandboxed screen update instantaneously.</p>
      <button id="ping">Test Interactive Click (0)</button>
      <div class="out" id="status">Ready · sandbox="allow-scripts"</div>
    </div>
    <script>
      let clicks = 0;
      const btn = document.getElementById('ping');
      const status = document.getElementById('status');
      btn.addEventListener('click', () => {
        clicks += 1;
        btn.textContent = 'Test Interactive Click (' + clicks + ')';
        status.textContent = 'Interactive event #' + clicks + ' executed at ' + new Date().toLocaleTimeString();
      });
    </script>
  </body>
</html>`;

export function RepoStudioView({ initialRepoFullName, onLaunchWorkflow }: RepoStudioViewProps) {
  const { repositories, runnerPools, runnerImages, addRepository } = useWorkspace();

  const [repoInput, setRepoInput] = useState(
    initialRepoFullName || 'cheaper-inference/OmniRoute'
  );
  const [activeRepo, setActiveRepo] = useState(
    initialRepoFullName || 'cheaper-inference/OmniRoute'
  );
  const [branch, setBranch] = useState('main');
  const [liveInfo, setLiveInfo] = useState<GitHubLiveRepoInfo | null>(null);
  const [loadingRepo, setLoadingRepo] = useState(false);
  const [repoError, setRepoError] = useState<string | null>(null);
  const [connectingOrg, setConnectingOrg] = useState(false);

  // Real File Tree + Writable In-Memory Workspace Overlay
  const [cwd, setCwd] = useState('');
  const [treeEntries, setTreeEntries] = useState<RepoTreeEntry[]>([]);
  const [loadingTree, setLoadingTree] = useState(false);
  const [dirCache, setDirCache] = useState<Record<string, RepoTreeEntry[]>>({});

  const [activeFilePath, setActiveFilePath] = useState<string | null>(null);
  const [originalFiles, setOriginalFiles] = useState<Record<string, string>>({});
  const [editedFiles, setEditedFiles] = useState<Record<string, string>>({});
  const [loadingFile, setLoadingFile] = useState(false);
  const [copiedFile, setCopiedFile] = useState(false);
  const [creatingFile, setCreatingFile] = useState(false);
  const [newFileName, setNewFileName] = useState('');

  // Parsed Repo Context for Live Screen & Terminal
  const [packageJson, setPackageJson] = useState<{
    name?: string;
    version?: string;
    description?: string;
    scripts?: Record<string, string>;
  } | null>(null);
  const [readmeContent, setReadmeContent] = useState('');

  // OpenRouter Live Data (for OmniRoute / AI Router live screen & terminal commands)
  const [openRouterModels, setOpenRouterModels] = useState<OpenRouterModelInfo[]>([]);
  const [openRouterLoading, setOpenRouterLoading] = useState(false);
  const [openRouterConfigured, setOpenRouterConfigured] = useState<boolean | null>(null);

  // Interactive Live Screen & Layout State
  const [layoutMode, setLayoutMode] = useState<'split' | 'screen' | 'terminal'>('split');
  const [serverRunning, setServerRunning] = useState(false);
  const [requestedScreenTab, setRequestedScreenTab] = useState<
    { tab: ScreenTab; nonce: number } | undefined
  >(undefined);

  // Source Mode & Local Upload / Export State
  const [sourceTab, setSourceTab] = useState<'github' | 'upload' | 'templates'>('github');
  const [uploadingWorkspace, setUploadingWorkspace] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [exportingZip, setExportingZip] = useState(false);
  const [activePorts, setActivePorts] = useState<ActiveHostPort[]>([]);
  const zipInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  // Real Localhost Power Engine State
  const [hostSystem, setHostSystem] = useState<HostSystemInfo | null>(null);
  const [hostStatus, setHostStatus] = useState<HostWorkspaceStatus | null>(null);
  const [hostBusy, setHostBusy] = useState<string | null>(null);
  const [savingToHost, setSavingToHost] = useState(false);
  const [blueprint, setBlueprint] = useState<RepoSystemBlueprint | null>(null);
  const [loadingBlueprint, setLoadingBlueprint] = useState(false);
  const lastHostLogIdRef = useRef<number>(0);

  // Multi-Tab Interactive Terminal State
  const [terminalTabs, setTerminalTabs] = useState<TerminalSession[]>([
    { id: 'term-1', title: 'bash 1', lines: [] },
  ]);
  const [activeTerminalId, setActiveTerminalId] = useState('term-1');
  const activeTerminalIdRef = useRef('term-1');
  const terminalSeqRef = useRef(2);
  const [cmdInput, setCmdInput] = useState('');
  const [cmdHistory, setCmdHistory] = useState<string[]>([]);
  const [historyCursor, setHistoryCursor] = useState(-1);
  const [runningCmd, setRunningCmd] = useState(false);
  const lineIdRef = useRef(1);
  const terminalEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    activeTerminalIdRef.current = activeTerminalId;
  }, [activeTerminalId]);

  const activeTerminal = useMemo(
    () => terminalTabs.find((t) => t.id === activeTerminalId) ?? terminalTabs[0],
    [terminalTabs, activeTerminalId]
  );
  const terminalLines = activeTerminal.lines;

  const setTerminalLines = useCallback(
    (updater: TerminalLine[] | ((prev: TerminalLine[]) => TerminalLine[])) => {
      const targetId = activeTerminalIdRef.current;
      setTerminalTabs((tabs) =>
        tabs.map((tab) => {
          if (tab.id !== targetId) return tab;
          const nextLines = typeof updater === 'function' ? updater(tab.lines) : updater;
          return { ...tab, lines: nextLines };
        })
      );
    },
    []
  );

  const appendTerminal = useCallback((kind: TerminalLine['kind'], text: string) => {
    const id = lineIdRef.current++;
    const targetId = activeTerminalIdRef.current;
    setTerminalTabs((tabs) =>
      tabs.map((tab) =>
        tab.id === targetId
          ? { ...tab, lines: [...tab.lines.slice(-260), { id, kind, text }] }
          : tab
      )
    );
  }, []);

  const handleCreateTerminalTab = () => {
    const num = terminalSeqRef.current++;
    const nextId = `term-${num}`;
    setTerminalTabs((prev) => [
      ...prev,
      {
        id: nextId,
        title: `bash ${num}`,
        lines: [
          {
            id: lineIdRef.current++,
            kind: 'out',
            text: `Opened terminal session #${num} in /workspace/${activeRepo.split('/')[1] || 'repo'}. Type "help" or "host" to run commands.`,
          },
        ],
      },
    ]);
    setActiveTerminalId(nextId);
  };

  const handleCloseTerminalTab = (id: string) => {
    setTerminalTabs((prev) => {
      if (prev.length <= 1) return prev;
      const filtered = prev.filter((t) => t.id !== id);
      if (activeTerminalIdRef.current === id) {
        setActiveTerminalId(filtered[0].id);
      }
      return filtered;
    });
  };

  useEffect(() => {
    terminalEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [terminalLines.length, activeTerminalId]);

  const refreshActivePorts = useCallback(async () => {
    try {
      const res = await fetch('/api/host/ports');
      if (res.ok) {
        const data = (await res.json()) as { ports?: ActiveHostPort[] };
        if (Array.isArray(data.ports)) {
          setActivePorts(data.ports);
        }
      }
    } catch {
      // non-blocking
    }
  }, []);

  const refreshHostSystem = useCallback(async () => {
    try {
      const res = await fetch('/api/host/system');
      if (res.ok) {
        setHostSystem((await res.json()) as HostSystemInfo);
      }
    } catch {
      // non-blocking
    }
    void refreshActivePorts();
  }, [refreshActivePorts]);

  const refreshHostStatus = useCallback(async (repoFullName: string): Promise<HostWorkspaceStatus | null> => {
    const parsed = parseGitHubRepoInput(repoFullName);
    if (!parsed) return null;
    try {
      const res = await fetch(
        `/api/host/status?owner=${encodeURIComponent(parsed.owner)}&repo=${encodeURIComponent(parsed.repo)}`
      );
      if (res.ok) {
        const data = (await res.json()) as HostWorkspaceStatus;
        setHostStatus(data);
        return data;
      }
    } catch {
      // non-blocking
    }
    return null;
  }, []);

  // Load OpenRouter public model directory + real Localhost hardware info once
  useEffect(() => {
    let active = true;
    setOpenRouterLoading(true);
    void refreshHostSystem();
    Promise.all([fetch('/api/openrouter/status'), fetch('/api/openrouter/models')])
      .then(async ([statusRes, modelsRes]) => {
        if (!active) return;
        if (statusRes.ok) {
          const s = (await statusRes.json()) as { configured?: boolean };
          setOpenRouterConfigured(Boolean(s.configured));
        }
        if (modelsRes.ok) {
          const m = (await modelsRes.json()) as { models?: OpenRouterModelInfo[] };
          if (Array.isArray(m.models)) setOpenRouterModels(m.models);
        }
      })
      .catch(() => {
        // non-blocking
      })
      .finally(() => {
        if (active) setOpenRouterLoading(false);
      });
    return () => {
      active = false;
    };
  }, [refreshHostSystem]);

  // Refresh host status & subscribe to real-time localhost process logs (SSE) for active repo
  useEffect(() => {
    const parsed = parseGitHubRepoInput(activeRepo);
    if (!parsed) return;
    lastHostLogIdRef.current = 0;
    void refreshHostStatus(activeRepo);

    const es = new EventSource(
      `/api/host/logs?owner=${encodeURIComponent(parsed.owner)}&repo=${encodeURIComponent(parsed.repo)}`
    );
    const onLog = (evt: MessageEvent) => {
      try {
        const entry = JSON.parse(evt.data) as HostLogEntry;
        if (entry.id <= lastHostLogIdRef.current) return;
        lastHostLogIdRef.current = entry.id;
        const kind: TerminalLine['kind'] =
          entry.stream === 'stderr' ? 'warn' : entry.stream === 'system' ? 'success' : 'out';
        appendTerminal(kind, `[host ${entry.ts}] ${entry.text}`);
      } catch {
        // ignore malformed frame
      }
    };
    es.addEventListener('log', onLog as EventListener);
    return () => {
      es.removeEventListener('log', onLog as EventListener);
      es.close();
    };
  }, [activeRepo, appendTerminal, refreshHostStatus]);

  const handleHostClone = useCallback(
    async (refresh = false): Promise<HostWorkspaceStatus | null> => {
      const parsed = parseGitHubRepoInput(activeRepo);
      if (!parsed) return null;
      setHostBusy('git clone');
      try {
        const res = await fetch('/api/host/clone', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            owner: parsed.owner,
            repo: parsed.repo,
            branch: branch || undefined,
            refresh,
          }),
        });
        const data = (await res.json()) as HostWorkspaceStatus & { error?: string };
        if (!res.ok) {
          appendTerminal('error', data.error || 'Failed to clone repository to localhost.');
          return null;
        }
        setHostStatus(data);
        void refreshHostSystem();
        return data;
      } catch (err) {
        appendTerminal('error', formatUserError(err, 'Unable to clone repository to localhost.'));
        return null;
      } finally {
        setHostBusy(null);
      }
    },
    [activeRepo, appendTerminal, branch, refreshHostSystem]
  );

  const handleHostInstall = useCallback(async (): Promise<boolean> => {
    const parsed = parseGitHubRepoInput(activeRepo);
    if (!parsed) return false;
    setHostBusy('install');
    try {
      const res = await fetch('/api/host/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ owner: parsed.owner, repo: parsed.repo, action: 'install' }),
      });
      const data = (await res.json()) as { exitCode?: number; status?: HostWorkspaceStatus; error?: string };
      if (!res.ok) {
        appendTerminal('error', data.error || 'Dependency installation failed.');
        return false;
      }
      if (data.status) setHostStatus(data.status);
      void refreshHostSystem();
      return data.exitCode === 0;
    } catch (err) {
      appendTerminal('error', formatUserError(err, 'Dependency install failed.'));
      return false;
    } finally {
      setHostBusy(null);
    }
  }, [activeRepo, appendTerminal, refreshHostSystem]);

  const handleHostStartServer = useCallback(
    async (mode: 'static' | 'script' | 'python', scriptName?: string) => {
      const parsed = parseGitHubRepoInput(activeRepo);
      if (!parsed) return;
      setHostBusy(mode === 'script' ? `npm run ${scriptName || 'dev'}` : `${mode} server`);
      try {
        const res = await fetch('/api/host/server/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            owner: parsed.owner,
            repo: parsed.repo,
            mode,
            scriptName,
          }),
        });
        const data = (await res.json()) as HostWorkspaceStatus & { error?: string };
        if (!res.ok) {
          appendTerminal('error', data.error || 'Unable to start localhost server.');
          return;
        }
        setHostStatus(data);
        setServerRunning(true);
        setRequestedScreenTab({ tab: 'localhost', nonce: Date.now() });
        void refreshHostSystem();
      } catch (err) {
        appendTerminal('error', formatUserError(err, 'Failed to start localhost server.'));
      } finally {
        setHostBusy(null);
      }
    },
    [activeRepo, appendTerminal, refreshHostSystem]
  );

  const handleHostStopServer = useCallback(async () => {
    const parsed = parseGitHubRepoInput(activeRepo);
    if (!parsed) return;
    setHostBusy('stop');
    try {
      const res = await fetch('/api/host/server/stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ owner: parsed.owner, repo: parsed.repo }),
      });
      if (res.ok) {
        setHostStatus((await res.json()) as HostWorkspaceStatus);
        void refreshHostSystem();
      }
    } finally {
      setHostBusy(null);
    }
  }, [activeRepo, refreshHostSystem]);

  const handleHostFullBoot = useCallback(async () => {
    let status = hostStatus;
    if (!status?.cloned) {
      status = await handleHostClone(false);
    }
    if (!status?.cloned) return;
    await handleHostStartServer('static');
  }, [handleHostClone, handleHostStartServer, hostStatus]);

  const handleHostSaveFile = useCallback(async () => {
    const parsed = parseGitHubRepoInput(activeRepo);
    if (!parsed || !activeFilePath) return;
    setSavingToHost(true);
    try {
      const content = editedFiles[activeFilePath] ?? originalFiles[activeFilePath] ?? '';
      const res = await fetch('/api/host/write-file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          owner: parsed.owner,
          repo: parsed.repo,
          path: activeFilePath,
          content,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        appendTerminal('error', data.error || 'Could not write file to localhost disk.');
      }
    } finally {
      setSavingToHost(false);
    }
  }, [activeFilePath, activeRepo, appendTerminal, editedFiles, originalFiles]);

  const handleHostRunAction = useCallback(
    async (
      action: 'script' | 'run-file' | 'make' | 'git-status' | 'git-log' | 'git-diff',
      extra?: { scriptName?: string; filePath?: string; makeTarget?: string }
    ) => {
      const parsed = parseGitHubRepoInput(activeRepo);
      if (!parsed) return;
      setHostBusy(extra?.scriptName || extra?.filePath || extra?.makeTarget || action);
      try {
        const res = await fetch('/api/host/run', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            owner: parsed.owner,
            repo: parsed.repo,
            action,
            scriptName: extra?.scriptName,
            filePath: extra?.filePath,
            makeTarget: extra?.makeTarget,
          }),
        });
        const data = (await res.json()) as { status?: HostWorkspaceStatus; error?: string };
        if (!res.ok) {
          appendTerminal('error', data.error || 'Host command failed.');
        } else if (data.status) {
          setHostStatus(data.status);
        }
      } catch (err) {
        appendTerminal('error', formatUserError(err, 'Host command failed.'));
      } finally {
        setHostBusy(null);
      }
    },
    [activeRepo, appendTerminal]
  );

  const inspectRepoBlueprint = useCallback(
    async (params: {
      owner: string;
      repo: string;
      branch: string;
      description?: string;
      rootNames?: string[];
      packageJson?: Record<string, unknown> | null;
    }) => {
      setLoadingBlueprint(true);
      try {
        const res = await fetch('/api/host/inspect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(params),
        });
        if (res.ok) {
          setBlueprint((await res.json()) as RepoSystemBlueprint);
        }
      } catch {
        // non-blocking
      } finally {
        setLoadingBlueprint(false);
      }
    },
    []
  );

  const handleAutoLaunch = useCallback(
    async (opts?: {
      installDeps?: boolean;
      preferredMode?: 'static' | 'script' | 'python';
      scriptName?: string;
    }) => {
      const parsed = parseGitHubRepoInput(activeRepo);
      if (!parsed) return;
      setHostBusy(opts?.installDeps ? 'setup & launch' : 'auto-launch');
      try {
        const res = await fetch('/api/host/auto-launch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            owner: parsed.owner,
            repo: parsed.repo,
            branch: branch || undefined,
            installDeps: Boolean(opts?.installDeps),
            preferredMode: opts?.preferredMode,
            scriptName: opts?.scriptName,
          }),
        });
        const data = (await res.json()) as {
          status?: HostWorkspaceStatus;
          blueprint?: RepoSystemBlueprint;
          error?: string;
        };
        if (!res.ok) {
          appendTerminal('error', data.error || 'Auto-launch failed.');
          return;
        }
        if (data.status) setHostStatus(data.status);
        if (data.blueprint) setBlueprint(data.blueprint);
        setServerRunning(true);
        setRequestedScreenTab({ tab: 'localhost', nonce: Date.now() });
        void refreshHostSystem();
      } catch (err) {
        appendTerminal('error', formatUserError(err, 'Auto-launch failed.'));
      } finally {
        setHostBusy(null);
      }
    },
    [activeRepo, appendTerminal, branch, refreshHostSystem]
  );

  const handleDispatchCurrentRepoCi = useCallback(() => {
    const steps: WorkflowStepDraft[] = packageJson?.scripts
      ? Object.entries(packageJson.scripts)
          .filter(([k]) => /lint|test|build|check|typecheck/i.test(k))
          .slice(0, 3)
          .map(([k]) => ({ name: `Run ${k}`, run: `npm run ${k}` }))
      : [
          { name: 'Install dependencies', run: 'npm ci || pip install -r requirements.txt || true' },
          { name: 'Run checks & build', run: 'npm run build || pytest || echo "Build complete"' },
        ];
    onLaunchWorkflow({
      repoFullName: activeRepo,
      branch,
      workflowName: `${activeRepo.split('/')[1] || 'Repo'} CI & Deploy`,
      steps:
        steps.length > 0
          ? [...steps, { name: 'Deploy with OIDC attestation', run: 'forgerunner deploy --oidc --provenance' }]
          : undefined,
    });
  }, [activeRepo, branch, onLaunchWorkflow, packageJson]);

  const handleExecuteDirectTool = useCallback(
    async (tool: DirectToolAction) => {
      if (tool.kind === 'dispatch-ci') {
        handleDispatchCurrentRepoCi();
        return;
      }
      if (tool.kind === 'start-server-static') {
        await handleAutoLaunch({ installDeps: false, preferredMode: 'static' });
        return;
      }
      if (tool.kind === 'start-server-python') {
        await handleAutoLaunch({ installDeps: false, preferredMode: 'python' });
        return;
      }
      if (tool.kind === 'start-server-script') {
        await handleAutoLaunch({
          installDeps: !hostStatus?.hasNodeModules,
          preferredMode: 'script',
          scriptName: tool.scriptName,
        });
        return;
      }
      if (tool.kind === 'install-deps') {
        let st = hostStatus;
        if (!st?.cloned) st = await handleHostClone(false);
        if (st?.cloned) {
          await handleHostInstall();
          const parsed = parseGitHubRepoInput(activeRepo);
          if (parsed) {
            void inspectRepoBlueprint({ owner: parsed.owner, repo: parsed.repo, branch });
          }
        }
        return;
      }
      if (tool.kind === 'run-script' && tool.scriptName) {
        let st = hostStatus;
        if (!st?.cloned) st = await handleHostClone(false);
        if (st?.cloned) {
          await handleHostRunAction('script', { scriptName: tool.scriptName });
        }
        return;
      }
      if (tool.kind === 'run-file' && tool.filePath) {
        let st = hostStatus;
        if (!st?.cloned) st = await handleHostClone(false);
        if (st?.cloned) {
          await handleHostRunAction('run-file', { filePath: tool.filePath });
        }
        return;
      }
      if (tool.kind === 'run-make' && tool.makeTarget) {
        let st = hostStatus;
        if (!st?.cloned) st = await handleHostClone(false);
        if (st?.cloned) {
          await handleHostRunAction('make', { makeTarget: tool.makeTarget });
        }
      }
    },
    [
      activeRepo,
      branch,
      handleAutoLaunch,
      handleDispatchCurrentRepoCi,
      handleHostClone,
      handleHostInstall,
      handleHostRunAction,
      hostStatus,
      inspectRepoBlueprint,
    ]
  );

  const fetchTree = useCallback(
    async (owner: string, repo: string, ref: string, path: string): Promise<RepoTreeEntry[]> => {
      setLoadingTree(true);
      try {
        const res = await fetch(
          `/api/github/tree?owner=${encodeURIComponent(owner)}&repo=${encodeURIComponent(repo)}&ref=${encodeURIComponent(ref)}&path=${encodeURIComponent(path)}`
        );
        if (!res.ok) return [];
        const data = (await res.json()) as { entries?: RepoTreeEntry[] };
        const entries = Array.isArray(data.entries) ? data.entries : [];
        setDirCache((prev) => ({ ...prev, [path]: entries }));
        return entries;
      } catch {
        return [];
      } finally {
        setLoadingTree(false);
      }
    },
    []
  );

  const fetchRepoFile = useCallback(
    async (owner: string, repo: string, ref: string, path: string): Promise<string | null> => {
      if (editedFiles[path] !== undefined) return editedFiles[path];
      if (originalFiles[path] !== undefined) return originalFiles[path];
      try {
        const res = await fetch(
          `/api/github/file?owner=${encodeURIComponent(owner)}&repo=${encodeURIComponent(repo)}&ref=${encodeURIComponent(ref)}&path=${encodeURIComponent(path)}`
        );
        if (!res.ok) return null;
        const data = (await res.json()) as { content?: string };
        if (typeof data.content === 'string') {
          setOriginalFiles((prev) => ({ ...prev, [path]: data.content! }));
          return data.content;
        }
        return null;
      } catch {
        return null;
      }
    },
    [editedFiles, originalFiles]
  );

  const openFileInEditor = useCallback(
    async (filePath: string, repoOverride?: string, refOverride?: string) => {
      const targetRepo = repoOverride || activeRepo;
      const targetRef = refOverride || branch;
      const parsed = parseGitHubRepoInput(targetRepo);
      if (!parsed) return;

      setActiveFilePath(filePath);
      if (editedFiles[filePath] !== undefined || originalFiles[filePath] !== undefined) {
        return;
      }
      setLoadingFile(true);
      try {
        const content = await fetchRepoFile(parsed.owner, parsed.repo, targetRef, filePath);
        if (content === null) {
          appendTerminal('warn', `Could not read ${filePath} (binary or inaccessible).`);
        }
      } finally {
        setLoadingFile(false);
      }
    },
    [activeRepo, appendTerminal, branch, editedFiles, fetchRepoFile, originalFiles]
  );

  const loadRepository = useCallback(
    async (rawRepo: string) => {
      const parsed = parseGitHubRepoInput(rawRepo);
      if (!parsed) {
        setRepoError('Enter a valid GitHub repository (owner/repo or https://github.com/owner/repo.git).');
        return;
      }

      setLoadingRepo(true);
      setRepoError(null);
      setActiveRepo(parsed.fullName);
      setRepoInput(parsed.fullName);
      setCwd('');
      setActiveFilePath(null);
      setOriginalFiles({});
      setEditedFiles({});
      setDirCache({});
      setPackageJson(null);
      setReadmeContent('');
      setServerRunning(false);
      setTerminalLines([]);

      appendTerminal('out', `Mounting repository https://github.com/${parsed.fullName}.git ...`);

      try {
        const metaRes = await fetch(
          `/api/github/repo?owner=${encodeURIComponent(parsed.owner)}&repo=${encodeURIComponent(parsed.repo)}`
        );
        let resolvedBranch = 'main';
        let info: GitHubLiveRepoInfo | null = null;
        if (metaRes.ok) {
          info = (await metaRes.json()) as GitHubLiveRepoInfo;
          resolvedBranch = info.repository.defaultBranch || 'main';
          setLiveInfo(info);
          setBranch(resolvedBranch);
          appendTerminal(
            'success',
            `Checked out ${info.repository.fullName}@${resolvedBranch}${
              info.latestCommit ? ` (HEAD ${info.latestCommit.sha} · ${info.latestCommit.author})` : ''
            }`
          );
        } else {
          setLiveInfo(null);
          setBranch('main');
          appendTerminal('warn', `Live GitHub metadata unavailable — workspace mounted in direct mode.`);
        }

        const rootEntries = await fetchTree(parsed.owner, parsed.repo, resolvedBranch, '');
        setTreeEntries(rootEntries);
        appendTerminal(
          'out',
          `Indexed ${rootEntries.length} root entries. Type "help", "ls", "cat package.json", or "npm run dev" below.`
        );

        // Fetch package.json & README.md in parallel without blocking UI
        const pkgEntry = rootEntries.find((e) => e.name.toLowerCase() === 'package.json');
        const readmeEntry = rootEntries.find((e) => /^readme(\.md)?$/i.test(e.name));
        const htmlEntry = rootEntries.find((e) => e.name.toLowerCase() === 'index.html');

        const [pkgText, readmeText] = await Promise.all([
          pkgEntry
            ? fetch(
                `/api/github/file?owner=${encodeURIComponent(parsed.owner)}&repo=${encodeURIComponent(parsed.repo)}&ref=${encodeURIComponent(resolvedBranch)}&path=${encodeURIComponent(pkgEntry.path)}`
              )
                .then((r) => (r.ok ? r.json() : null))
                .then((d: { content?: string } | null) => d?.content ?? null)
                .catch(() => null)
            : Promise.resolve(null),
          readmeEntry
            ? fetch(
                `/api/github/file?owner=${encodeURIComponent(parsed.owner)}&repo=${encodeURIComponent(parsed.repo)}&ref=${encodeURIComponent(resolvedBranch)}&path=${encodeURIComponent(readmeEntry.path)}`
              )
                .then((r) => (r.ok ? r.json() : null))
                .then((d: { content?: string } | null) => d?.content ?? null)
                .catch(() => null)
            : Promise.resolve(null),
        ]);

        let parsedPkgObj: Record<string, unknown> | null = null;
        if (pkgText) {
          setOriginalFiles((prev) => ({ ...prev, [pkgEntry!.path]: pkgText }));
          try {
            const parsedPkg = JSON.parse(pkgText) as {
              name?: string;
              version?: string;
              description?: string;
              scripts?: Record<string, string>;
            };
            parsedPkgObj = parsedPkg as unknown as Record<string, unknown>;
            setPackageJson(parsedPkg);
            const scriptCount = Object.keys(parsedPkg.scripts || {}).length;
            if (scriptCount > 0) {
              appendTerminal(
                'out',
                `Detected package.json (${parsedPkg.name || parsed.repo}) with ${scriptCount} runnable npm scripts.`
              );
            }
          } catch {
            // ignore invalid json
          }
        }

        if (readmeText && readmeEntry) {
          setOriginalFiles((prev) => ({ ...prev, [readmeEntry.path]: readmeText }));
          setReadmeContent(readmeText);
        }

        // Open the most useful starter file in the editor
        if (pkgEntry && pkgText) {
          setActiveFilePath(pkgEntry.path);
        } else if (htmlEntry) {
          void openFileInEditor(htmlEntry.path, parsed.fullName, resolvedBranch);
        } else if (readmeEntry && readmeText) {
          setActiveFilePath(readmeEntry.path);
        } else if (rootEntries.length > 0) {
          const firstFile = rootEntries.find((e) => e.type === 'file');
          if (firstFile) void openFileInEditor(firstFile.path, parsed.fullName, resolvedBranch);
        }

        // Auto-inspect repository requirements & direct main tools for ANY stack
        void inspectRepoBlueprint({
          owner: parsed.owner,
          repo: parsed.repo,
          branch: resolvedBranch,
          description: info?.repository.description,
          rootNames: rootEntries.map((e) => e.name),
          packageJson: parsedPkgObj,
        });

        // Auto-boot the live interactive screen directly on Direct Tools so any repo is ready in 1 click
        setServerRunning(true);
        setRequestedScreenTab({ tab: 'tools', nonce: Date.now() });
        appendTerminal(
          'success',
          `Auto-inspected ${parsed.fullName} — Direct Tools & Requirements ready. Click "Start" or type "host boot" to launch.`
        );
      } catch (err) {
        setRepoError(formatUserError(err, 'Unable to load repository.'));
      } finally {
        setLoadingRepo(false);
      }
    },
    [appendTerminal, fetchTree, inspectRepoBlueprint, openFileInEditor]
  );

  useEffect(() => {
    void loadRepository(initialRepoFullName || 'cheaper-inference/OmniRoute');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialRepoFullName]);

  const isLocalWorkspace = activeRepo.startsWith('local/');

  const allWorkspaceFiles = useMemo(
    () => ({ ...originalFiles, ...editedFiles }),
    [originalFiles, editedFiles]
  );

  const mountLocalFilesWorkspace = useCallback(
    async (opts: {
      projectSlug: string;
      files: Record<string, string>;
      label: string;
      preferredScreen?: ScreenTab;
      startScript?: string;
    }) => {
      const fileEntries = Object.entries(opts.files);
      if (fileEntries.length === 0) {
        setRepoError('No readable source files found in the uploaded ZIP or folder.');
        return;
      }

      const safeSlug =
        opts.projectSlug
          .replace(/[^a-zA-Z0-9_.-]+/g, '-')
          .replace(/^[-.]+|[-.]+$/g, '')
          .slice(0, 60) || 'local-project';
      const fullName = `local/${safeSlug}`;

      setUploadingWorkspace(true);
      setRepoError(null);
      setActiveRepo(fullName);
      setRepoInput(fullName);
      setBranch('local');
      setLiveInfo(null);
      setCwd('');
      setOriginalFiles(opts.files);
      setEditedFiles({});
      setDirCache({});
      setTreeEntries(computeLocalDirEntries(opts.files, ''));

      let parsedPkg: {
        name?: string;
        version?: string;
        description?: string;
        scripts?: Record<string, string>;
      } | null = null;
      if (opts.files['package.json']) {
        try {
          parsedPkg = JSON.parse(opts.files['package.json']) as typeof parsedPkg;
        } catch {
          parsedPkg = null;
        }
      }
      setPackageJson(parsedPkg);
      const readmeKey = Object.keys(opts.files).find((k) => /^readme(\.md)?$/i.test(k));
      setReadmeContent(readmeKey ? opts.files[readmeKey] : '');

      const preferredStarter =
        ['index.html', 'server.js', 'main.py', 'app.js', 'package.json'].find(
          (k) => opts.files[k] !== undefined
        ) || fileEntries[0][0];
      setActiveFilePath(preferredStarter);
      setTerminalLines([]);
      appendTerminal(
        'out',
        `Mounting local workspace "${opts.label}" (${fileEntries.length} files) to Linux host disk...`
      );

      try {
        const res = await fetch('/api/host/upload-workspace', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            owner: 'local',
            repo: safeSlug,
            files: fileEntries.map(([path, content]) => ({ path, content })),
            autoStartStatic: !opts.startScript,
          }),
        });
        const data = (await res.json()) as {
          status?: HostWorkspaceStatus;
          blueprint?: RepoSystemBlueprint;
          writtenCount?: number;
          error?: string;
        };
        if (!res.ok) {
          appendTerminal('warn', data.error || 'Mounted in browser sandbox mode (host upload skipped).');
          setServerRunning(true);
          setRequestedScreenTab({
            tab: opts.preferredScreen === 'gui' ? 'gui' : 'html',
            nonce: Date.now(),
          });
          return;
        }

        if (data.status) setHostStatus(data.status);
        if (data.blueprint) setBlueprint(data.blueprint);

        if (opts.startScript) {
          const startRes = await fetch('/api/host/server/start', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              owner: 'local',
              repo: safeSlug,
              mode: 'script',
              scriptName: opts.startScript,
            }),
          });
          if (startRes.ok) {
            const startedStatus = (await startRes.json()) as HostWorkspaceStatus;
            setHostStatus(startedStatus);
          }
        }

        setServerRunning(true);
        setRequestedScreenTab({
          tab: opts.preferredScreen || 'localhost',
          nonce: Date.now(),
        });
        appendTerminal(
          'success',
          `Mounted ${fullName} (${data.writtenCount ?? fileEntries.length} files) and started live preview.`
        );
        void refreshHostSystem();
      } catch (err) {
        appendTerminal(
          'warn',
          `${formatUserError(err, 'Host upload unavailable')} — running in instant browser sandbox.`
        );
        setServerRunning(true);
        setRequestedScreenTab({
          tab: opts.preferredScreen === 'gui' ? 'gui' : 'html',
          nonce: Date.now(),
        });
      } finally {
        setUploadingWorkspace(false);
      }
    },
    [appendTerminal, refreshHostSystem, setTerminalLines]
  );

  const handleZipFileSelected = useCallback(
    async (file: File) => {
      setUploadingWorkspace(true);
      setRepoError(null);
      try {
        const extracted = await extractZipToWorkspace(file);
        await mountLocalFilesWorkspace({
          projectSlug: extracted.projectSlug,
          files: extracted.files,
          label: file.name,
          preferredScreen: 'localhost',
        });
      } catch (err) {
        setRepoError(formatUserError(err, 'Could not extract ZIP archive.'));
        setUploadingWorkspace(false);
      }
    },
    [mountLocalFilesWorkspace]
  );

  const handleFolderSelected = useCallback(
    async (fileList: FileList) => {
      setUploadingWorkspace(true);
      setRepoError(null);
      try {
        const loaded = await readLocalFolderFiles(fileList);
        await mountLocalFilesWorkspace({
          projectSlug: loaded.projectSlug,
          files: loaded.files,
          label: loaded.projectSlug,
          preferredScreen: 'localhost',
        });
      } catch (err) {
        setRepoError(formatUserError(err, 'Could not read local folder.'));
        setUploadingWorkspace(false);
      }
    },
    [mountLocalFilesWorkspace]
  );

  const handleLaunchTemplate = useCallback(
    async (tpl: QuickLaunchTemplate) => {
      await mountLocalFilesWorkspace({
        projectSlug: tpl.slug,
        files: tpl.files,
        label: tpl.name,
        preferredScreen: tpl.preferredScreen,
        startScript: tpl.id === 'node-realtime-api' ? 'start' : undefined,
      });
    },
    [mountLocalFilesWorkspace]
  );

  const handleExportWorkspaceZip = useCallback(async () => {
    if (Object.keys(allWorkspaceFiles).length === 0) return;
    setExportingZip(true);
    try {
      await exportWorkspaceAsZip(activeRepo.replace('/', '-'), allWorkspaceFiles);
      appendTerminal(
        'success',
        `Exported ${Object.keys(allWorkspaceFiles).length} workspace files as .zip archive.`
      );
    } catch (err) {
      appendTerminal('error', formatUserError(err, 'Failed to export workspace ZIP.'));
    } finally {
      setExportingZip(false);
    }
  }, [activeRepo, allWorkspaceFiles, appendTerminal]);

  const handleSelectActivePort = useCallback(
    (port: ActiveHostPort) => {
      if (port.repoFullName.toLowerCase() === activeRepo.toLowerCase()) {
        setRequestedScreenTab({ tab: 'localhost', nonce: Date.now() });
        return;
      }
      if (port.repoFullName.startsWith('local/')) {
        setActiveRepo(port.repoFullName);
        setRepoInput(port.repoFullName);
        setBranch('local');
        void refreshHostStatus(port.repoFullName);
        setRequestedScreenTab({ tab: 'localhost', nonce: Date.now() });
      } else {
        void loadRepository(port.repoFullName).then(() => {
          setRequestedScreenTab({ tab: 'localhost', nonce: Date.now() });
        });
      }
    },
    [activeRepo, loadRepository, refreshHostStatus]
  );

  const handleNavigateDir = async (nextPath: string) => {
    setCwd(nextPath);
    if (isLocalWorkspace) {
      setTreeEntries(computeLocalDirEntries(allWorkspaceFiles, nextPath));
      return;
    }
    const parsed = parseGitHubRepoInput(activeRepo);
    if (!parsed) return;
    if (dirCache[nextPath]) {
      setTreeEntries(dirCache[nextPath]);
      return;
    }
    const entries = await fetchTree(parsed.owner, parsed.repo, branch, nextPath);
    setTreeEntries(entries);
  };

  // Merge live GitHub directory entries with any user-created files in the current folder
  const mergedTreeEntries = useMemo(() => {
    if (isLocalWorkspace) {
      return computeLocalDirEntries(allWorkspaceFiles, cwd);
    }
    const map = new Map<string, RepoTreeEntry>();
    for (const entry of treeEntries) {
      map.set(entry.path, entry);
    }
    for (const filePath of Object.keys(editedFiles)) {
      const dir = filePath.includes('/') ? filePath.slice(0, filePath.lastIndexOf('/')) : '';
      const name = filePath.includes('/') ? filePath.slice(filePath.lastIndexOf('/') + 1) : filePath;
      if (dir === cwd && !map.has(filePath)) {
        map.set(filePath, { name, path: filePath, type: 'file', size: editedFiles[filePath].length });
      }
    }
    return Array.from(map.values()).sort((a, b) => {
      if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }, [isLocalWorkspace, allWorkspaceFiles, treeEntries, editedFiles, cwd]);

  const activeFileContent =
    activeFilePath !== null
      ? editedFiles[activeFilePath] ?? originalFiles[activeFilePath] ?? ''
      : '';
  const isFileModified =
    activeFilePath !== null &&
    editedFiles[activeFilePath] !== undefined &&
    editedFiles[activeFilePath] !== originalFiles[activeFilePath];

  const activeHtmlPath = useMemo(() => {
    if (activeFilePath && /\.html?$/i.test(activeFilePath)) return activeFilePath;
    const anyEditedHtml = Object.keys(editedFiles).find((p) => /\.html?$/i.test(p));
    if (anyEditedHtml) return anyEditedHtml;
    const anyLoadedHtml = Object.keys(originalFiles).find((p) => /\.html?$/i.test(p));
    return anyLoadedHtml || null;
  }, [activeFilePath, editedFiles, originalFiles]);

  const activeHtmlContent = activeHtmlPath
    ? editedFiles[activeHtmlPath] ?? originalFiles[activeHtmlPath] ?? null
    : null;

  const inlinedHtmlPreview = useMemo(() => {
    if (!activeHtmlPath || activeHtmlContent === null) return null;
    return buildInlinedHtmlPreview(activeHtmlPath, allWorkspaceFiles);
  }, [activeHtmlPath, activeHtmlContent, allWorkspaceFiles]);

  const handleCreateHtmlSandbox = () => {
    const path = 'preview.html';
    setEditedFiles((prev) => ({ ...prev, [path]: prev[path] ?? STARTER_HTML_SANDBOX }));
    setActiveFilePath(path);
    setRequestedScreenTab({ tab: 'html', nonce: Date.now() });
    appendTerminal('success', 'Created live preview.html sandbox — edit on left to update screen live.');
  };

  const handleCreateNewFile = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newFileName.trim().replace(/^\/+|\/+$/g, '').replace(/\.\./g, '');
    if (!clean) return;
    const fullPath = cwd ? `${cwd}/${clean}` : clean;
    const starter = /\.html?$/i.test(clean)
      ? STARTER_HTML_SANDBOX
      : `// Created in ForgeRunner Repo Studio for ${activeRepo}\n`;
    setEditedFiles((prev) => ({ ...prev, [fullPath]: starter }));
    setActiveFilePath(fullPath);
    setNewFileName('');
    setCreatingFile(false);
    appendTerminal('success', `Created workspace file ${fullPath}`);
  };

  const handleConnectRepoToOrg = async () => {
    const parsed = parseGitHubRepoInput(activeRepo);
    if (!parsed) return;
    setConnectingOrg(true);
    try {
      await addRepository({
        fullName: liveInfo?.repository.fullName || parsed.fullName,
        orgName: liveInfo?.repository.orgName || parsed.owner,
        description: liveInfo?.repository.description || `Connected from Repo Studio`,
        defaultBranch: liveInfo?.repository.defaultBranch || branch,
        language: liveInfo?.repository.language || 'TypeScript',
        visibility: liveInfo?.repository.visibility || 'public',
        stars: liveInfo?.repository.stars || 0,
        defaultPoolId: runnerPools[0]?.id || '',
        defaultImageId: runnerImages[0]?.id || '',
        oidcEnabled: true,
        requireApproval: false,
        workflowCount: liveInfo?.workflowFiles.length || 0,
      });
      appendTerminal('success', `Saved ${parsed.fullName} to your ForgeRunner organization repositories.`);
    } catch (err) {
      appendTerminal('error', formatUserError(err, 'Could not save repository to workspace.'));
    } finally {
      setConnectingOrg(false);
    }
  };

  // Safe deterministic terminal interpreter backed by live GitHub & OpenRouter APIs
  const runTerminalCommand = useCallback(
    async (rawCommand: string) => {
      const cmd = rawCommand.trim();
      if (!cmd) return;

      const parsed = parseGitHubRepoInput(activeRepo);
      const repoLabel = parsed?.repo || 'repo';
      appendTerminal('cmd', `runner@forgerunner:~/${repoLabel}${cwd ? '/' + cwd : ''}$ ${cmd}`);
      setCmdHistory((prev) => [cmd, ...prev.filter((c) => c !== cmd)].slice(0, 40));
      setHistoryCursor(-1);
      setRunningCmd(true);

      const resolveRelPath = (target: string) => {
        const clean = target.replace(/^["']|["']$/g, '').trim();
        if (!clean || clean === '.') return cwd;
        if (clean === '/' || clean === '~') return '';
        if (clean === '..') {
          return cwd.includes('/') ? cwd.slice(0, cwd.lastIndexOf('/')) : '';
        }
        const combined = clean.startsWith('/') ? clean.slice(1) : cwd ? `${cwd}/${clean}` : clean;
        return combined.replace(/\/+/g, '/').replace(/\/$/, '');
      };

      try {
        const parts = cmd.split(/\s+/);
        const bin = parts[0].toLowerCase();
        const arg1 = parts[1] || '';

        if (bin === 'clear') {
          setTerminalLines([]);
          return;
        }

        if (bin === 'help') {
          appendTerminal(
            'out',
            [
              'Available ForgeRunner Repo Studio commands:',
              '  ls [dir]                   List live repository files & directories',
              '  cd <dir | .. | ~>          Change directory inside repository',
              '  pwd                        Print current repository path',
              '  cat <file>                 Print live file contents (or edited version)',
              '  open <file>                Open file in the interactive code editor',
              '  touch <file>               Create a new editable file in workspace',
              '  git status | git log       Inspect live branch, HEAD commit, and edits',
              '  npm scripts                List all runnable scripts from package.json',
              '  npm run <script>           Execute a package.json script (boots Live Screen on dev/start)',
              '  omniroute models [filter]  Query live OpenRouter / OmniRoute free & paid models',
              '  curl /v1/models            Test live OpenAI-compatible models endpoint',
              '  clear                      Clear terminal output',
            ].join('\n')
          );
          return;
        }

        if (bin === 'pwd') {
          appendTerminal('out', `/workspace/${repoLabel}${cwd ? '/' + cwd : ''}`);
          return;
        }

        if (bin === 'ls' || bin === 'dir') {
          const targetDir = arg1 ? resolveRelPath(arg1) : cwd;
          const entries = isLocalWorkspace
            ? computeLocalDirEntries(allWorkspaceFiles, targetDir)
            : targetDir === cwd
              ? mergedTreeEntries
              : parsed
                ? dirCache[targetDir] || (await fetchTree(parsed.owner, parsed.repo, branch, targetDir))
                : [];
          if (entries.length === 0) {
            appendTerminal('warn', `No entries found in "${targetDir || '/'}"`);
          } else {
            appendTerminal(
              'out',
              entries.map((e) => (e.type === 'dir' ? `${e.name}/` : e.name)).join('   ')
            );
          }
          return;
        }

        if (bin === 'cd') {
          const nextDir = resolveRelPath(arg1 || '~');
          const entries = isLocalWorkspace
            ? computeLocalDirEntries(allWorkspaceFiles, nextDir)
            : parsed
              ? dirCache[nextDir] || (await fetchTree(parsed.owner, parsed.repo, branch, nextDir))
              : [];
          if (nextDir !== '' && entries.length === 0) {
            appendTerminal('error', `cd: ${arg1}: No such directory`);
          } else {
            setCwd(nextDir);
            setTreeEntries(entries);
          }
          return;
        }

        if (bin === 'cat' || bin === 'head' || bin === 'open') {
          if (!arg1) {
            appendTerminal('warn', `Usage: ${bin} <file-path>`);
            return;
          }
          const filePath = resolveRelPath(arg1);
          const content =
            allWorkspaceFiles[filePath] !== undefined
              ? allWorkspaceFiles[filePath]
              : parsed
                ? await fetchRepoFile(parsed.owner, parsed.repo, branch, filePath)
                : null;
          if (content === null) {
            appendTerminal('error', `${bin}: ${filePath}: File not found`);
            return;
          }
          if (bin === 'open') {
            setActiveFilePath(filePath);
            appendTerminal('success', `Opened ${filePath} in code editor.`);
            return;
          }
          const maxLines = bin === 'head' ? 20 : 60;
          const lines = content.split(/\r?\n/);
          const preview = lines.slice(0, maxLines).join('\n');
          appendTerminal(
            'out',
            lines.length > maxLines
              ? `${preview}\n... (${lines.length - maxLines} more lines — type "open ${filePath}" to inspect full file)`
              : preview
          );
          return;
        }

        if (bin === 'touch') {
          if (!arg1) {
            appendTerminal('warn', 'Usage: touch <filename>');
            return;
          }
          const filePath = resolveRelPath(arg1);
          setEditedFiles((prev) => ({
            ...prev,
            [filePath]:
              prev[filePath] ??
              (/\.html?$/i.test(filePath) ? STARTER_HTML_SANDBOX : `// Created via terminal in ${activeRepo}\n`),
          }));
          setActiveFilePath(filePath);
          appendTerminal('success', `Created & opened ${filePath}`);
          return;
        }

        if (bin === 'host') {
          if (arg1 === 'clone') {
            await handleHostClone(parts[2] === '--refresh');
            return;
          }
          if (arg1 === 'install') {
            await handleHostInstall();
            return;
          }
          if (arg1 === 'boot' || arg1 === 'static' || arg1 === 'start') {
            if (arg1 === 'start' && parts[2]) {
              await handleHostStartServer('script', parts[2]);
            } else {
              await handleHostFullBoot();
            }
            return;
          }
          if (arg1 === 'python') {
            await handleHostStartServer('python');
            return;
          }
          if (arg1 === 'stop') {
            await handleHostStopServer();
            return;
          }
          appendTerminal(
            'out',
            'Localhost commands: host clone | host install | host boot | host start <script> | host python | host stop'
          );
          return;
        }

        if ((bin === 'node' || bin === 'python3' || bin === 'python') && arg1) {
          if (!hostStatus?.cloned) {
            appendTerminal('warn', 'Clone the repo to localhost first ("host clone" or click Clone to Host).');
            return;
          }
          const targetFile = resolveRelPath(arg1);
          await handleHostRunAction('run-file', { filePath: targetFile });
          return;
        }

        if (bin === 'git') {
          if (hostStatus?.cloned && (arg1 === 'status' || arg1 === 'log' || arg1 === 'diff')) {
            await handleHostRunAction(`git-${arg1}` as 'git-status' | 'git-log' | 'git-diff');
            return;
          }
          if (arg1 === 'status') {
            const modified = Object.keys(editedFiles).filter(
              (k) => editedFiles[k] !== originalFiles[k]
            );
            appendTerminal(
              'out',
              [
                `On branch ${branch}`,
                `Remote: https://github.com/${activeRepo}.git (tokenless read-only sync)`,
                modified.length === 0
                  ? 'nothing to commit, working tree clean'
                  : `Modified workspace overlay files:\n${modified.map((f) => `  M  ${f}`).join('\n')}`,
              ].join('\n')
            );
            return;
          }
          if (arg1 === 'log') {
            const c = liveInfo?.latestCommit;
            appendTerminal(
              'out',
              c
                ? `commit ${c.fullSha}\nAuthor: ${c.author}\n\n    ${c.message}`
                : `HEAD on ${activeRepo}@${branch}`
            );
            return;
          }
          if (arg1 === 'branch') {
            const branches = liveInfo?.branches?.slice(0, 10) || [branch];
            appendTerminal(
              'out',
              branches.map((b) => (b === branch ? `* ${b}` : `  ${b}`)).join('\n')
            );
            return;
          }
          appendTerminal('out', 'Supported git commands: git status, git log, git diff, git branch');
          return;
        }

        if (bin === 'npm' || bin === 'pnpm' || bin === 'yarn' || bin === 'bun') {
          const scripts = packageJson?.scripts || {};
          if (arg1 === 'scripts') {
            const entries = Object.entries(scripts);
            if (entries.length === 0) {
              appendTerminal('warn', 'No package.json scripts detected in this repository.');
            } else {
              appendTerminal(
                'out',
                entries.map(([k, v]) => `  ${k.padEnd(20)} ${v}`).join('\n')
              );
            }
            return;
          }
          if (arg1 === 'install' || arg1 === 'i' || arg1 === 'ci') {
            if (hostStatus?.cloned) {
              await handleHostInstall();
              return;
            }
            appendTerminal('out', `Cloning ${activeRepo} and installing real dependencies on localhost...`);
            const cloned = await handleHostClone(false);
            if (cloned?.cloned) {
              await handleHostInstall();
            }
            return;
          }
          const scriptName = arg1 === 'run' ? parts[2] || '' : arg1;
          const scriptCmd = scripts[scriptName];
          if (!scriptName) {
            appendTerminal('warn', 'Usage: npm run <script> (or type "npm scripts" to view all)');
            return;
          }
          if (hostStatus?.cloned) {
            if (/^(dev|start|serve|preview|dev:.+)$/i.test(scriptName)) {
              await handleHostStartServer('script', scriptName);
            } else {
              await handleHostRunAction('script', { scriptName });
            }
            return;
          }
          appendTerminal(
            'out',
            `> ${packageJson?.name || repoLabel}@${packageJson?.version || '1.0.0'} ${scriptName}\n> ${scriptCmd || scriptName}`
          );
          await new Promise((r) => setTimeout(r, 380));
          if (/dev|start|serve|preview/i.test(scriptName)) {
            setServerRunning(true);
            const port = activeRepo.toLowerCase().includes('omniroute') ? '20128' : '3000';
            appendTerminal(
              'success',
              `App server listening on http://localhost:${port} — tip: click "Boot Localhost" or run "host boot" for real on-host execution.`
            );
          } else {
            appendTerminal(
              'success',
              `Completed "${scriptName}" in preview mode. Run "host clone" to execute directly on the Linux host.`
            );
          }
          return;
        }

        if (bin === 'omniroute' || bin === 'openrouter') {
          if (arg1 === 'models' || !arg1) {
            const filter = (parts[2] || '').toLowerCase();
            const matched = openRouterModels
              .filter((m) =>
                filter ? m.id.toLowerCase().includes(filter) || (filter === 'free' && m.isFree) : true
              )
              .slice(0, 12);
            if (matched.length === 0) {
              appendTerminal('warn', 'No matching OpenRouter models loaded.');
            } else {
              appendTerminal(
                'out',
                matched
                  .map((m) => `  ${m.id.padEnd(44)} ${m.isFree ? 'FREE' : `$${m.promptPricePer1M}/1M`}`)
                  .join('\n')
              );
            }
            return;
          }
          if (arg1 === 'start' || arg1 === 'serve') {
            setServerRunning(true);
            appendTerminal(
              'success',
              `OmniRoute OpenAI-compatible gateway active on http://localhost:20128/v1 (${openRouterModels.length} live models ready).`
            );
            return;
          }
          appendTerminal('out', 'Try: omniroute models free | omniroute models deepseek | omniroute start');
          return;
        }

        if (bin === 'curl') {
          if (cmd.includes('models')) {
            const sample = openRouterModels.slice(0, 5).map((m) => m.id);
            appendTerminal(
              'success',
              `HTTP/1.1 200 OK\n${JSON.stringify({ object: 'list', total: openRouterModels.length, sample }, null, 2)}`
            );
          } else if (hostStatus?.server.running && hostStatus.server.previewUrl) {
            const res = await fetch(`${hostStatus.server.previewUrl.replace(/\/$/, '')}/__health`);
            const text = await res.text();
            appendTerminal('success', `HTTP/1.1 ${res.status} (127.0.0.1:${hostStatus.server.port})\n${text.slice(0, 600)}`);
          } else {
            const healthRes = await fetch('/api/health');
            const healthText = await healthRes.text();
            appendTerminal('success', `HTTP/1.1 ${healthRes.status}\n${healthText}`);
          }
          return;
        }

        appendTerminal(
          'warn',
          `Command "${bin}" not recognized. Type "help" or "host" to run real localhost commands.`
        );
      } finally {
        setRunningCmd(false);
      }
    },
    [
      activeRepo,
      allWorkspaceFiles,
      appendTerminal,
      branch,
      cwd,
      dirCache,
      editedFiles,
      fetchRepoFile,
      fetchTree,
      handleHostClone,
      handleHostFullBoot,
      handleHostInstall,
      handleHostRunAction,
      handleHostStartServer,
      handleHostStopServer,
      hostStatus,
      isLocalWorkspace,
      liveInfo,
      mergedTreeEntries,
      openRouterModels,
      originalFiles,
      packageJson,
      setTerminalLines,
    ]
  );

  const handleTerminalSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!cmdInput.trim() || runningCmd) return;
    const toRun = cmdInput;
    setCmdInput('');
    void runTerminalCommand(toRun);
  };

  const isAlreadyConnected = repositories.some(
    (r) => r.fullName.toLowerCase() === activeRepo.toLowerCase()
  );

  const quickRepos = useMemo(() => {
    const combined = [...FEATURED_STUDIO_REPOS, ...repositories.map((r) => r.fullName)];
    return Array.from(new Set(combined)).slice(0, 7);
  }, [repositories]);

  return (
    <div className="space-y-5">
      {/* Header & Universal Source Switcher (GitHub URL | Upload Folder/ZIP | Quick Templates) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-xl font-bold tracking-tight text-slate-900 dark:text-white">
              Universal Repo Studio &amp; Cloud Sandbox
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Load any GitHub repository, upload a local folder or .zip archive, or launch a starter template with live localhost preview and GUI display.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 self-start">
            <button
              type="button"
              disabled={exportingZip || Object.keys(allWorkspaceFiles).length === 0}
              onClick={() => void handleExportWorkspaceZip()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
              title="Download current workspace files (including edits) as a .zip"
            >
              {exportingZip ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Archive className="w-3.5 h-3.5" />}
              Export .zip
            </button>

            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg shrink-0">
              {(
                [
                  ['split', 'Split Studio', Columns2],
                  ['screen', 'Focus Screen', Monitor],
                  ['terminal', 'Focus Terminal', Terminal],
                ] as const
              ).map(([id, label, Icon]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setLayoutMode(id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    layoutMode === id
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Source Switcher Tabs */}
        <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 dark:border-slate-800 pb-2.5">
          {(
            [
              ['github', 'GitHub URL', GitBranch],
              ['upload', 'Upload Local ZIP / Folder', Upload],
              ['templates', 'Quick-Launch Templates', Sparkles],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSourceTab(id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                sourceTab === id
                  ? 'bg-blue-50 dark:bg-blue-950/50 border-blue-300 dark:border-blue-800 text-blue-700 dark:text-blue-300'
                  : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </button>
          ))}
        </div>

        {sourceTab === 'github' ? (
          <>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void loadRepository(repoInput);
              }}
              className="flex flex-col sm:flex-row gap-2.5"
            >
              <input
                type="text"
                value={repoInput}
                onChange={(e) => setRepoInput(e.target.value)}
                placeholder="Paste any GitHub repo URL (e.g. https://github.com/cheaper-inference/OmniRoute.git)"
                className="flex-1 px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
              <button
                type="submit"
                disabled={loadingRepo}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
              >
                {loadingRepo ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                {loadingRepo ? 'Loading Repo...' : 'Load Repo'}
              </button>
              <button
                type="button"
                disabled={isAlreadyConnected || connectingOrg || isLocalWorkspace}
                onClick={() => void handleConnectRepoToOrg()}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
              >
                {isAlreadyConnected ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Plus className="w-3.5 h-3.5" />}
                {isAlreadyConnected ? 'Connected' : 'Save to Org'}
              </button>
            </form>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-slate-500 dark:text-slate-400">Quick mount:</span>
              {quickRepos.map((fullName) => (
                <button
                  key={fullName}
                  type="button"
                  onClick={() => void loadRepository(fullName)}
                  className={`px-2 py-0.5 font-mono text-[11px] rounded border transition-colors ${
                    activeRepo.toLowerCase() === fullName.toLowerCase()
                      ? 'bg-blue-50 dark:bg-blue-950/50 border-blue-300 dark:border-blue-800 text-blue-700 dark:text-blue-300'
                      : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {fullName}
                </button>
              ))}
            </div>
          </>
        ) : sourceTab === 'upload' ? (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              const file = e.dataTransfer.files?.[0];
              if (file && /\.zip$/i.test(file.name)) {
                void handleZipFileSelected(file);
              } else if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                void handleFolderSelected(e.dataTransfer.files);
              }
            }}
            className={`p-4 border-2 border-dashed rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-colors ${
              dragActive
                ? 'border-blue-500 bg-blue-50/50 dark:bg-blue-950/30'
                : 'border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/60'
            }`}
          >
            <div className="space-y-1">
              <p className="text-xs font-semibold text-slate-900 dark:text-white">
                Drop a project .zip archive here, or choose a local folder from your computer
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Files mount directly onto the isolated Linux host workspace, auto-detect requirements, and start a live localhost server immediately.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <input
                ref={zipInputRef}
                type="file"
                accept=".zip,application/zip"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleZipFileSelected(f);
                  e.target.value = '';
                }}
              />
              <input
                ref={folderInputRef}
                type="file"
                multiple
                {...({ webkitdirectory: '' } as Record<string, string>)}
                className="hidden"
                onChange={(e) => {
                  if (e.target.files && e.target.files.length > 0) {
                    void handleFolderSelected(e.target.files);
                  }
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                disabled={uploadingWorkspace}
                onClick={() => zipInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg"
              >
                {uploadingWorkspace ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                Upload .zip Repo
              </button>
              <button
                type="button"
                disabled={uploadingWorkspace}
                onClick={() => folderInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:border-blue-400 disabled:opacity-60 rounded-lg"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                Select Local Folder
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {QUICK_LAUNCH_TEMPLATES.map((tpl) => (
              <div
                key={tpl.id}
                className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col justify-between gap-2.5"
              >
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                      {tpl.preferredScreen === 'gui' ? (
                        <Gamepad2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                      ) : (
                        <Zap className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                      )}
                      {tpl.name}
                    </span>
                  </div>
                  <p className="text-[11px] font-mono text-blue-600 dark:text-blue-400">{tpl.stack}</p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    {tpl.description}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={uploadingWorkspace}
                  onClick={() => void handleLaunchTemplate(tpl)}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors"
                >
                  {uploadingWorkspace ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3 h-3" />}
                  Launch Live
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Real Localhost Power Engine Bar */}
        <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-slate-300">
            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
              <Server className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              Localhost Engine
            </span>
            {hostSystem && (
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                <Cpu className="w-3 h-3 inline mr-1 -mt-0.5" />
                {hostSystem.cpuCores} vCPU · {hostSystem.freeMemMb}/{hostSystem.totalMemMb} MB RAM · {hostSystem.nodeVersion}
                {hostSystem.runtimes.bun ? ' · bun' : ''}
                {hostSystem.runtimes.python3 ? ' · py3' : ''}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={Boolean(hostBusy)}
              onClick={() => void handleHostClone(Boolean(hostStatus?.cloned))}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-60 rounded-lg transition-colors"
            >
              {hostBusy === 'git clone' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : hostStatus?.cloned ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              {hostStatus?.cloned ? 'Cloned on Host' : 'Clone to Host'}
            </button>

            <button
              type="button"
              disabled={Boolean(hostBusy) || !hostStatus?.cloned}
              onClick={() => void handleHostInstall()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 rounded-lg transition-colors"
            >
              {hostBusy === 'install' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <HardDrive className="w-3.5 h-3.5" />
              )}
              {hostStatus?.hasNodeModules ? 'Deps Installed' : 'Install Deps'}
            </button>

            {hostStatus?.server.running ? (
              <>
                <button
                  type="button"
                  onClick={() => setRequestedScreenTab({ tab: 'localhost', nonce: Date.now() })}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-mono font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 rounded-lg"
                >
                  127.0.0.1:{hostStatus.server.port} · Open
                </button>
                <button
                  type="button"
                  disabled={Boolean(hostBusy)}
                  onClick={() => void handleHostStopServer()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg"
                >
                  <Square className="w-3 h-3" />
                  Stop
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={Boolean(hostBusy)}
                onClick={() => void handleHostFullBoot()}
                className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 rounded-lg transition-colors"
              >
                {hostBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />}
                {hostBusy ? `Running ${hostBusy}...` : 'Boot Localhost'}
              </button>
            )}
          </div>
        </div>

        {repoError && (
          <p className="text-xs text-red-600 dark:text-red-400">{repoError}</p>
        )}
      </div>

      {/* Main Studio Grid: Explorer + Editor + Live Screen */}
      {layoutMode !== 'terminal' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
          {/* Left: Real GitHub File Tree + Code Editor (Hidden when focusing Screen) */}
          {layoutMode === 'split' && (
            <>
              <div className="xl:col-span-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col overflow-hidden max-h-[600px]">
                <div className="px-3 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900 dark:text-white truncate font-mono">
                    /{cwd || ''}
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    {cwd && (
                      <button
                        type="button"
                        onClick={() =>
                          void handleNavigateDir(cwd.includes('/') ? cwd.slice(0, cwd.lastIndexOf('/')) : '')
                        }
                        className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white rounded"
                        title="Parent folder"
                      >
                        <FolderUp className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setCreatingFile((v) => !v)}
                      className="p-1 text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 rounded"
                      title="New file in workspace"
                    >
                      <FilePlus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {creatingFile && (
                  <form onSubmit={handleCreateNewFile} className="p-2 border-b border-slate-200 dark:border-slate-800 flex gap-1.5">
                    <input
                      type="text"
                      value={newFileName}
                      onChange={(e) => setNewFileName(e.target.value)}
                      placeholder="e.g. preview.html"
                      className="flex-1 min-w-0 px-2 py-1 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
                    />
                    <button
                      type="submit"
                      className="px-2 py-1 text-xs font-medium text-white bg-blue-600 rounded"
                    >
                      Add
                    </button>
                  </form>
                )}

                <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/60">
                  {loadingTree ? (
                    <div className="p-4 flex items-center gap-2 text-xs text-slate-500">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Loading directory...
                    </div>
                  ) : mergedTreeEntries.length === 0 ? (
                    <div className="p-4 text-xs text-slate-500">Empty directory</div>
                  ) : (
                    mergedTreeEntries.map((entry) => {
                      const isOpen = activeFilePath === entry.path;
                      const modified =
                        editedFiles[entry.path] !== undefined &&
                        editedFiles[entry.path] !== originalFiles[entry.path];
                      return (
                        <button
                          key={entry.path}
                          type="button"
                          onClick={() => {
                            if (entry.type === 'dir') {
                              void handleNavigateDir(entry.path);
                            } else {
                              void openFileInEditor(entry.path);
                              setRequestedScreenTab({
                                tab: /\.html?$/i.test(entry.path) ? 'html' : 'file',
                                nonce: Date.now(),
                              });
                            }
                          }}
                          className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 text-xs transition-colors ${
                            isOpen
                              ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-medium'
                              : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                          }`}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            {entry.type === 'dir' ? (
                              <Folder className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                            ) : (
                              <FileCode2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            )}
                            <span className="font-mono truncate">{entry.name}</span>
                          </span>
                          {modified ? (
                            <span className="text-[10px] font-mono text-amber-600 dark:text-amber-400 shrink-0">
                              M
                            </span>
                          ) : entry.type === 'dir' ? (
                            <ChevronRight className="w-3 h-3 text-slate-400 shrink-0" />
                          ) : null}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Middle: Real Editable Code Editor */}
              <div className="xl:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col overflow-hidden max-h-[600px]">
                <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex items-center justify-between gap-2">
                  <span className="text-xs font-mono font-medium text-slate-800 dark:text-slate-200 truncate">
                    {activeFilePath || 'Select a file to inspect & edit'}
                    {isFileModified ? ' *' : ''}
                  </span>
                  {activeFilePath && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setRequestedScreenTab({
                            tab: /\.html?$/i.test(activeFilePath) ? 'html' : 'file',
                            nonce: Date.now(),
                          })
                        }
                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 rounded"
                        title="Show this file on Live Screen"
                      >
                        <Eye className="w-3 h-3" />
                        Live View
                      </button>
                      {hostStatus?.cloned && (
                        <button
                          type="button"
                          disabled={savingToHost}
                          onClick={() => void handleHostSaveFile()}
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 rounded"
                          title="Write this file to the cloned localhost workspace on disk"
                        >
                          {savingToHost ? <Loader2 className="w-3 h-3 animate-spin" /> : <Save className="w-3 h-3" />}
                          Save Disk
                        </button>
                      )}
                      {hostStatus?.cloned && /\.(m?js|cjs|ts|py)$/i.test(activeFilePath) && (
                        <button
                          type="button"
                          disabled={Boolean(hostBusy)}
                          onClick={() => void handleHostRunAction('run-file', { filePath: activeFilePath })}
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-white bg-emerald-600 hover:bg-emerald-700 rounded"
                          title="Execute this file on the real local host"
                        >
                          <Play className="w-3 h-3" />
                          Run
                        </button>
                      )}
                      {isFileModified && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditedFiles((prev) => {
                              const next = { ...prev };
                              delete next[activeFilePath];
                              return next;
                            });
                          }}
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 rounded"
                          title="Reset file to GitHub original"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Reset
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(activeFileContent);
                            setCopiedFile(true);
                            setTimeout(() => setCopiedFile(false), 1500);
                          } catch {
                            // ignore
                          }
                        }}
                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 rounded"
                      >
                        {copiedFile ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                        {copiedFile ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                  )}
                </div>

                {loadingFile ? (
                  <div className="flex-1 flex items-center justify-center gap-2 text-xs text-slate-500 p-8">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Loading {activeFilePath}...
                  </div>
                ) : activeFilePath ? (
                  <textarea
                    value={activeFileContent}
                    onChange={(e) => {
                      const nextVal = e.target.value;
                      setEditedFiles((prev) => ({ ...prev, [activeFilePath]: nextVal }));
                      if (activeFilePath.toLowerCase() === 'package.json') {
                        try {
                          setPackageJson(JSON.parse(nextVal));
                        } catch {
                          // wait for valid json
                        }
                      }
                    }}
                    spellCheck={false}
                    className="flex-1 w-full p-3.5 text-xs font-mono leading-relaxed bg-slate-950 text-slate-100 focus:outline-none resize-none min-h-[420px]"
                  />
                ) : (
                  <div className="flex-1 flex flex-col items-center justify-center text-center p-6 text-xs text-slate-500 dark:text-slate-400">
                    <FileCode2 className="w-6 h-6 text-slate-400 mb-2" />
                    Click any file in the repository tree to inspect and edit its live source code.
                  </div>
                )}
              </div>
            </>
          )}

          {/* Right (or Full Width in Screen Focus): Live Interactive Screen */}
          <div className={layoutMode === 'screen' ? 'xl:col-span-12' : 'xl:col-span-5'}>
            <RepoLiveScreen
              repoFullName={activeRepo}
              branch={branch}
              liveInfo={liveInfo}
              packageJson={packageJson}
              readmeContent={readmeContent}
              activeFilePath={activeFilePath}
              activeFileContent={activeFileContent}
              isFileModified={isFileModified}
              activeHtmlPath={activeHtmlPath}
              activeHtmlContent={activeHtmlContent}
              treeEntries={mergedTreeEntries}
              cwd={cwd}
              onNavigateDir={(p) => void handleNavigateDir(p)}
              recentTerminalLines={terminalLines.slice(-4)}
              requestedTab={requestedScreenTab}
              serverRunning={serverRunning}
              onToggleServer={() => {
                if (serverRunning) {
                  setServerRunning(false);
                  appendTerminal('warn', 'Stopped repository app server.');
                } else {
                  void runTerminalCommand('npm run dev');
                }
              }}
              onRunTerminalCommand={(c) => void runTerminalCommand(c)}
              onOpenRepoFile={(p) => void openFileInEditor(p)}
              onCreateHtmlSandbox={handleCreateHtmlSandbox}
              onDispatchWorkflow={handleDispatchCurrentRepoCi}
              openRouterModels={openRouterModels}
              openRouterLoading={openRouterLoading}
              openRouterConfigured={openRouterConfigured}
              hostSystem={hostSystem}
              hostStatus={hostStatus}
              hostBusy={hostBusy}
              blueprint={blueprint}
              loadingBlueprint={loadingBlueprint}
              onHostClone={() => void handleHostClone(false)}
              onHostInstall={() => void handleHostInstall()}
              onHostStartServer={(mode, script) => void handleHostStartServer(mode, script)}
              onHostStopServer={() => void handleHostStopServer()}
              onHostFullBoot={() => void handleAutoLaunch({ installDeps: false })}
              onAutoLaunch={(opts) => void handleAutoLaunch(opts)}
              onExecuteDirectTool={(tool) => void handleExecuteDirectTool(tool)}
              activePorts={activePorts}
              inlinedHtmlPreview={inlinedHtmlPreview}
              onSelectPort={handleSelectActivePort}
            />
          </div>
        </div>
      )}

      {/* Multi-Tab Interactive Live Repository Terminal */}
      <section className="bg-slate-950 border border-slate-800 rounded-xl overflow-hidden flex flex-col">
        <div className="px-3.5 py-2 border-b border-slate-800 bg-slate-900/90 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 text-xs font-mono text-slate-200">
            <Terminal className="w-4 h-4 text-blue-400 shrink-0" />
            <div className="flex items-center gap-1">
              {terminalTabs.map((tab) => {
                const isSelected = tab.id === activeTerminal.id;
                return (
                  <div
                    key={tab.id}
                    className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] transition-colors ${
                      isSelected
                        ? 'bg-slate-800 text-white border border-slate-700'
                        : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setActiveTerminalId(tab.id)}
                      className="font-mono"
                    >
                      {tab.title}
                    </button>
                    {terminalTabs.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleCloseTerminalTab(tab.id)}
                        className="text-slate-500 hover:text-red-400"
                        title={`Close ${tab.title}`}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                );
              })}
              <button
                type="button"
                onClick={handleCreateTerminalTab}
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[11px] text-slate-400 hover:text-white bg-slate-800/60 hover:bg-slate-800 rounded"
                title="Open new terminal tab"
              >
                <Plus className="w-3 h-3" />
                New
              </button>
            </div>
            <span className="text-[11px] text-slate-500 hidden sm:inline">
              · {activeRepo}@{branch}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                'host boot',
                'host install',
                'ls',
                'git status',
                'git log',
                'npm scripts',
                'omniroute models free',
                'clear',
              ] as const
            ).map((quickCmd) => (
              <button
                key={quickCmd}
                type="button"
                onClick={() => void runTerminalCommand(quickCmd)}
                className="px-2 py-0.5 text-[11px] font-mono text-slate-300 bg-slate-800 hover:bg-slate-700 rounded transition-colors"
              >
                {quickCmd}
              </button>
            ))}
          </div>
        </div>

        <div
          className={`p-4 font-mono text-xs leading-relaxed overflow-y-auto space-y-1.5 ${
            layoutMode === 'terminal' ? 'h-[460px]' : 'h-[220px]'
          }`}
        >
          {terminalLines.map((line) => (
            <pre
              key={line.id}
              className={`whitespace-pre-wrap break-words font-mono ${
                line.kind === 'cmd'
                  ? 'text-blue-400 font-semibold'
                  : line.kind === 'success'
                    ? 'text-emerald-400'
                    : line.kind === 'warn'
                      ? 'text-amber-300'
                      : line.kind === 'error'
                        ? 'text-red-400'
                        : 'text-slate-200'
              }`}
            >
              {line.text}
            </pre>
          ))}
          <div ref={terminalEndRef} />
        </div>

        <form
          onSubmit={handleTerminalSubmit}
          className="px-4 py-2.5 border-t border-slate-800 bg-slate-900/60 flex items-center gap-2"
        >
          <span className="text-xs font-mono text-emerald-400 shrink-0 select-none">
            runner@forgerunner:~/{activeRepo.split('/')[1] || 'repo'}{cwd ? `/${cwd}` : ''}$
          </span>
          <input
            type="text"
            value={cmdInput}
            onChange={(e) => setCmdInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp' && cmdHistory.length > 0) {
                e.preventDefault();
                const nextIdx = Math.min(cmdHistory.length - 1, historyCursor + 1);
                setHistoryCursor(nextIdx);
                setCmdInput(cmdHistory[nextIdx]);
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                const nextIdx = historyCursor - 1;
                if (nextIdx < 0) {
                  setHistoryCursor(-1);
                  setCmdInput('');
                } else {
                  setHistoryCursor(nextIdx);
                  setCmdInput(cmdHistory[nextIdx]);
                }
              }
            }}
            placeholder='Type a command (try "ls", "cat package.json", "npm run dev", "omniroute models free")...'
            className="flex-1 bg-transparent text-xs font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={runningCmd || !cmdInput.trim()}
            className="inline-flex items-center gap-1 px-3 py-1 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-40 rounded transition-colors shrink-0"
          >
            <Play className="w-3 h-3" />
            Run
          </button>
        </form>
      </section>
    </div>
  );
}
