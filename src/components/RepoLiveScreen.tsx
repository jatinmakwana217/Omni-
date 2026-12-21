import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  Eye,
  FileCode2,
  FileJson,
  FileText,
  Folder,
  FolderUp,
  Gamepad2,
  Globe,
  HardDrive,
  Image as ImageIcon,
  Laptop,
  Layers,
  Loader2,
  Monitor,
  Play,
  RefreshCw,
  Route,
  Send,
  Server,
  Smartphone,
  Square,
  Tablet,
  Terminal,
  Trash2,
  Workflow,
  Zap,
} from 'lucide-react';
import type {
  DirectToolAction,
  GitHubLiveRepoInfo,
  HostSystemInfo,
  HostWorkspaceStatus,
  OpenRouterModelInfo,
  RepoSystemBlueprint,
  RepoTreeEntry,
} from '../types/runner';
import { DirectToolLauncher } from './DirectToolLauncher';

export type ScreenTab = 'tools' | 'localhost' | 'gui' | 'app' | 'file' | 'html' | 'readme';

export interface ActiveHostPort {
  workspaceKey: string;
  repoFullName: string;
  port: number;
  mode: string;
  scriptName: string;
  ready: boolean;
  previewUrl: string;
}

interface PreviewConsoleEntry {
  id: number;
  level: 'log' | 'info' | 'warn' | 'error';
  text: string;
  ts: string;
}

type ViewportSize = 'full' | 'desktop' | 'tablet' | 'mobile';

function parseSafeHttpUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

interface RepoLiveScreenProps {
  repoFullName: string;
  branch: string;
  liveInfo: GitHubLiveRepoInfo | null;
  packageJson: {
    name?: string;
    version?: string;
    description?: string;
    scripts?: Record<string, string>;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  } | null;
  readmeContent: string;
  activeFilePath: string | null;
  activeFileContent: string;
  isFileModified: boolean;
  activeHtmlPath: string | null;
  activeHtmlContent: string | null;
  treeEntries: RepoTreeEntry[];
  cwd: string;
  onNavigateDir: (path: string) => void;
  recentTerminalLines: Array<{ id: number; kind: string; text: string }>;
  requestedTab?: { tab: ScreenTab; nonce: number };
  serverRunning: boolean;
  onToggleServer: () => void;
  onRunTerminalCommand: (cmd: string) => void;
  onOpenRepoFile: (path: string) => void;
  onCreateHtmlSandbox: () => void;
  onDispatchWorkflow: () => void;
  openRouterModels: OpenRouterModelInfo[];
  openRouterLoading: boolean;
  openRouterConfigured: boolean | null;
  hostSystem: HostSystemInfo | null;
  hostStatus: HostWorkspaceStatus | null;
  hostBusy: string | null;
  blueprint: RepoSystemBlueprint | null;
  loadingBlueprint: boolean;
  onHostClone: () => void;
  onHostInstall: () => void;
  onHostStartServer: (mode: 'static' | 'script' | 'python', scriptName?: string) => void;
  onHostStopServer: () => void;
  onHostFullBoot: () => void;
  onAutoLaunch: (opts?: { installDeps?: boolean; preferredMode?: 'static' | 'script' | 'python'; scriptName?: string }) => void;
  onExecuteDirectTool: (tool: DirectToolAction) => void;
  activePorts?: ActiveHostPort[];
  inlinedHtmlPreview?: string | null;
  onSelectPort?: (port: ActiveHostPort) => void;
}

type ClientTarget = 'claude-code' | 'cursor' | 'cline' | 'codex' | 'copilot';

const CLIENT_TARGETS: Array<{ id: ClientTarget; label: string }> = [
  { id: 'claude-code', label: 'Claude Code' },
  { id: 'cursor', label: 'Cursor' },
  { id: 'cline', label: 'Cline' },
  { id: 'codex', label: 'Codex' },
  { id: 'copilot', label: 'Copilot' },
];

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|svg|ico)$/i;
const MARKDOWN_EXT_RE = /\.(md|mdx|markdown)$/i;
const HTML_EXT_RE = /\.html?$/i;
const JSON_EXT_RE = /\.json$/i;
const YAML_EXT_RE = /\.ya?ml$/i;
const SAFE_SEGMENT_RE = /^[A-Za-z0-9._-]+$/;

type MarkdownBlock = { type: 'h1' | 'h2' | 'h3' | 'code' | 'list' | 'p'; text: string };

function parseSafeMarkdownBlocks(content: string, maxLines = 280): MarkdownBlock[] {
  if (!content) return [];
  const lines = content.split(/\r?\n/);
  const blocks: MarkdownBlock[] = [];
  let inCode = false;
  let codeBuf: string[] = [];

  for (const line of lines.slice(0, maxLines)) {
    if (line.trim().startsWith('```')) {
      if (inCode) {
        blocks.push({ type: 'code', text: codeBuf.join('\n') });
        codeBuf = [];
        inCode = false;
      } else {
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      codeBuf.push(line);
      continue;
    }
    const trimmed = line.trim();
    if (
      !trimmed ||
      trimmed.startsWith('<!--') ||
      trimmed.startsWith('<p ') ||
      trimmed.startsWith('<div') ||
      trimmed.startsWith('</') ||
      trimmed.startsWith('<img') ||
      trimmed.startsWith('<a ')
    ) {
      continue;
    }
    if (trimmed.startsWith('### ')) {
      blocks.push({ type: 'h3', text: trimmed.slice(4) });
    } else if (trimmed.startsWith('## ')) {
      blocks.push({ type: 'h2', text: trimmed.slice(3) });
    } else if (trimmed.startsWith('# ')) {
      blocks.push({ type: 'h1', text: trimmed.slice(2) });
    } else if (/^[-*+]\s+/.test(trimmed)) {
      blocks.push({ type: 'list', text: trimmed.replace(/^[-*+]\s+/, '') });
    } else {
      blocks.push({ type: 'p', text: trimmed });
    }
  }
  if (codeBuf.length > 0) {
    blocks.push({ type: 'code', text: codeBuf.join('\n') });
  }
  return blocks;
}

function buildSafeRawGitHubUrl(repoFullName: string, branch: string, filePath: string): string | null {
  const [owner, repo] = repoFullName.split('/');
  if (!owner || !repo || !SAFE_SEGMENT_RE.test(owner) || !SAFE_SEGMENT_RE.test(repo)) {
    return null;
  }
  if (!branch || branch.includes('..')) return null;
  const segments = filePath.split('/').filter(Boolean);
  if (segments.length === 0 || segments.some((s) => s === '..' || s === '.')) {
    return null;
  }
  const encodedBranch = branch
    .split('/')
    .map((s) => encodeURIComponent(s))
    .join('/');
  const encodedPath = segments.map((s) => encodeURIComponent(s)).join('/');
  return `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodedBranch}/${encodedPath}`;
}

function extractCodeSymbols(content: string): string[] {
  const symbols: string[] = [];
  const patterns = [
    /export\s+(?:async\s+)?(?:function|const|class|interface|type)\s+([A-Za-z0-9_]+)/g,
    /^\s*(?:async\s+)?def\s+([A-Za-z0-9_]+)/gm,
    /^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z0-9_]+)/gm,
    /app\.(?:get|post|put|patch|delete)\(\s*['"`]([^'"`]+)['"`]/g,
  ];
  for (const re of patterns) {
    let match: RegExpExecArray | null;
    while ((match = re.exec(content)) !== null) {
      if (match[1] && !symbols.includes(match[1])) {
        symbols.push(match[1]);
      }
      if (symbols.length >= 16) return symbols;
    }
  }
  return symbols;
}

function parseYamlWorkflowSummary(content: string): {
  name: string;
  triggers: string[];
  jobs: string[];
  commands: string[];
} {
  const nameMatch = content.match(/^name:\s*['"]?([^'"\n]+)['"]?/m);
  const triggers: string[] = [];
  const onInline = content.match(/^on:\s*\[([^\]]+)\]/m);
  if (onInline) {
    triggers.push(
      ...onInline[1]
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    );
  } else {
    const onMatches = content.match(/^  (push|pull_request|workflow_dispatch|schedule|release):/gm);
    if (onMatches) {
      triggers.push(...onMatches.map((m) => m.trim().replace(/:$/, '')));
    }
  }
  const jobs: string[] = [];
  const jobsSection = content.split(/^jobs:\s*$/m)[1];
  if (jobsSection) {
    const jobMatches = jobsSection.match(/^  ([A-Za-z0-9_-]+):\s*$/gm);
    if (jobMatches) {
      jobs.push(...jobMatches.map((m) => m.trim().replace(/:$/, '')).slice(0, 8));
    }
  }
  const commands: string[] = [];
  const runRegex = /^\s*-?\s*run:\s*([^\n|]+)/gm;
  let m: RegExpExecArray | null;
  while ((m = runRegex.exec(content)) !== null) {
    const cmd = m[1].trim();
    if (cmd && cmd !== '|' && cmd !== '>') {
      commands.push(cmd);
    }
    if (commands.length >= 8) break;
  }
  return {
    name: nameMatch ? nameMatch[1].trim() : 'YAML Configuration',
    triggers: Array.from(new Set(triggers)),
    jobs,
    commands,
  };
}

function getFileExtensionLabel(filePath: string): string {
  const name = filePath.split('/').pop() || filePath;
  if (name.toLowerCase() === 'dockerfile') return 'Docker';
  const dot = name.lastIndexOf('.');
  if (dot === -1) return 'Text';
  return name.slice(dot + 1).toUpperCase();
}

export function RepoLiveScreen({
  repoFullName,
  branch,
  liveInfo,
  packageJson,
  readmeContent,
  activeFilePath,
  activeFileContent,
  isFileModified,
  activeHtmlPath,
  activeHtmlContent,
  treeEntries,
  cwd,
  onNavigateDir,
  recentTerminalLines,
  requestedTab,
  serverRunning,
  onToggleServer,
  onRunTerminalCommand,
  onOpenRepoFile,
  onCreateHtmlSandbox,
  onDispatchWorkflow,
  openRouterModels,
  openRouterLoading,
  openRouterConfigured,
  hostSystem,
  hostStatus,
  hostBusy,
  blueprint,
  loadingBlueprint,
  onHostClone,
  onHostInstall,
  onHostStartServer,
  onHostStopServer,
  onHostFullBoot,
  onAutoLaunch,
  onExecuteDirectTool,
  activePorts = [],
  inlinedHtmlPreview = null,
  onSelectPort,
}: RepoLiveScreenProps) {
  const [screenTab, setScreenTab] = useState<ScreenTab>('tools');
  const [imageError, setImageError] = useState(false);
  const [localhostSubPath, setLocalhostSubPath] = useState('/');
  const [localhostFrameNonce, setLocalhostFrameNonce] = useState(1);
  const [viewportSize, setViewportSize] = useState<ViewportSize>('full');
  const [consoleLogs, setConsoleLogs] = useState<PreviewConsoleEntry[]>([]);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const consoleIdRef = useRef(1);

  // GUI / Game & Self-Hosted X11 noVNC state
  const [guiEngine, setGuiEngine] = useState<'canvas' | 'x11'>('canvas');
  const [novncInput, setNovncInput] = useState('http://localhost:6080/vnc.html?autoconnect=1&resize=scale');
  const [activeNovncUrl, setActiveNovncUrl] = useState<string | null>(null);
  const [novncError, setNovncError] = useState<string | null>(null);
  const [copiedDockerCmd, setCopiedDockerCmd] = useState(false);

  // Interactive OmniRoute / AI Router controls
  const [smartRouting, setSmartRouting] = useState(true);
  const [quotaFallback, setQuotaFallback] = useState(true);
  const [responseCache, setResponseCache] = useState(true);
  const [tokenCompression, setTokenCompression] = useState(true);
  const [freeOnly, setFreeOnly] = useState(true);
  const [selectedModel, setSelectedModel] = useState('openrouter/auto');
  const [selectedFallback, setSelectedFallback] = useState('');
  const [clientTarget, setClientTarget] = useState<ClientTarget>('claude-code');
  const [copiedConfig, setCopiedConfig] = useState(false);

  // Live endpoint test state
  const [testPrompt, setTestPrompt] = useState(
    'Summarize how quota-aware model fallback reduces latency and token spend in 3 concise bullets.'
  );
  const [testingEndpoint, setTestingEndpoint] = useState(false);
  const [endpointError, setEndpointError] = useState<string | null>(null);
  const [endpointReply, setEndpointReply] = useState<{
    content: string;
    resolvedModel: string;
    providerRoute: string;
    latencyMs: number;
    totalTokens: number;
  } | null>(null);

  useEffect(() => {
    setImageError(false);
  }, [activeFilePath, repoFullName, branch]);

  useEffect(() => {
    if (requestedTab) {
      setScreenTab(requestedTab.tab);
    }
  }, [requestedTab]);

  // Capture live console.log/warn/error messages from sandboxed localhost & HTML previews
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const payload = event.data as
        | { source?: string; level?: string; text?: string }
        | null
        | undefined;
      if (!payload || typeof payload !== 'object' || payload.source !== 'forgerunner-preview') {
        return;
      }
      const rawLevel = payload.level;
      const level: PreviewConsoleEntry['level'] =
        rawLevel === 'error' || rawLevel === 'warn' || rawLevel === 'info' ? rawLevel : 'log';
      const text = typeof payload.text === 'string' ? payload.text.slice(0, 800) : '';
      if (!text) return;
      const entry: PreviewConsoleEntry = {
        id: consoleIdRef.current++,
        level,
        text,
        ts: new Date().toLocaleTimeString(),
      };
      setConsoleLogs((prev) => [...prev.slice(-79), entry]);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const isRouterRepo = useMemo(() => {
    const lower = `${repoFullName} ${liveInfo?.repository.description || ''}`.toLowerCase();
    return (
      lower.includes('omniroute') ||
      lower.includes('openrouter') ||
      lower.includes('litellm') ||
      lower.includes('gateway') ||
      lower.includes('model router') ||
      lower.includes('openai-compatible')
    );
  }, [repoFullName, liveInfo]);

  const filteredModels = useMemo(
    () => (freeOnly ? openRouterModels.filter((m) => m.isFree) : openRouterModels),
    [openRouterModels, freeOnly]
  );

  useEffect(() => {
    if (filteredModels.length === 0) return;
    if (!filteredModels.some((m) => m.id === selectedModel)) {
      setSelectedModel(filteredModels[0].id);
      if (filteredModels[1]) setSelectedFallback(filteredModels[1].id);
    }
  }, [filteredModels, selectedModel]);

  const freeModelsCount = useMemo(
    () => openRouterModels.filter((m) => m.isFree).length,
    [openRouterModels]
  );
  const providerCount = useMemo(
    () => new Set(openRouterModels.map((m) => m.provider)).size,
    [openRouterModels]
  );

  const clientSnippet = useMemo(() => {
    const baseUrl = serverRunning ? 'http://localhost:20128/v1' : 'https://openrouter.ai/api/v1';
    if (clientTarget === 'claude-code') {
      return `export ANTHROPIC_BASE_URL="${baseUrl}"\nexport ANTHROPIC_MODEL="${selectedModel}"\nclaude "Inspect repository architecture and run tests"`;
    }
    if (clientTarget === 'cursor') {
      return `{\n  "openai.baseUrl": "${baseUrl}",\n  "model": "${selectedModel}",\n  "fallback": "${selectedFallback || 'auto'}",\n  "smartRouting": ${smartRouting},\n  "tokenCompression": ${tokenCompression}\n}`;
    }
    if (clientTarget === 'cline') {
      return `API Provider: OpenAI Compatible\nBase URL: ${baseUrl}\nModel ID: ${selectedModel}\nFallback: ${selectedFallback || 'quota-aware auto'}`;
    }
    if (clientTarget === 'codex') {
      return `OPENAI_BASE_URL="${baseUrl}" \\\nOPENAI_MODEL="${selectedModel}" \\\ncodex --approval-mode suggest`;
    }
    return `{\n  "github.copilot.chat.customEndpoint": "${baseUrl}/chat/completions",\n  "model": "${selectedModel}",\n  "cache": ${responseCache}\n}`;
  }, [
    clientTarget,
    responseCache,
    selectedFallback,
    selectedModel,
    serverRunning,
    smartRouting,
    tokenCompression,
  ]);

  const handleCopyClientConfig = async () => {
    try {
      await navigator.clipboard.writeText(clientSnippet);
      setCopiedConfig(true);
      setTimeout(() => setCopiedConfig(false), 1600);
    } catch {
      // Clipboard unavailable
    }
  };

  const handleSendTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testPrompt.trim()) return;
    setTestingEndpoint(true);
    setEndpointError(null);
    try {
      const res = await fetch('/api/studio/route-preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repoFullName,
          model: selectedModel,
          fallbackModels: quotaFallback && selectedFallback ? [selectedFallback] : [],
          prompt: testPrompt.trim(),
          smartRouting,
          tokenCompression,
          responseCache,
        }),
      });
      const data = (await res.json()) as {
        content?: string;
        resolvedModel?: string;
        providerRoute?: string;
        latencyMs?: number;
        usage?: { totalTokens?: number };
        error?: string;
      };
      if (!res.ok) {
        setEndpointError(data.error || 'Router completion failed.');
      } else {
        setEndpointReply({
          content: data.content || '',
          resolvedModel: data.resolvedModel || selectedModel,
          providerRoute: data.providerRoute || 'live',
          latencyMs: data.latencyMs || 0,
          totalTokens: data.usage?.totalTokens || 0,
        });
      }
    } catch (err) {
      setEndpointError(err instanceof Error ? err.message : 'Network error testing router.');
    } finally {
      setTestingEndpoint(false);
    }
  };

  const scriptEntries = useMemo(
    () => Object.entries(packageJson?.scripts || {}).slice(0, 14),
    [packageJson]
  );

  const readmeBlocks = useMemo(() => parseSafeMarkdownBlocks(readmeContent), [readmeContent]);

  const activeFileMeta = useMemo(() => {
    if (!activeFilePath) return null;
    const isHtml = HTML_EXT_RE.test(activeFilePath);
    const isImage = IMAGE_EXT_RE.test(activeFilePath);
    const isMarkdown = MARKDOWN_EXT_RE.test(activeFilePath);
    const isJson = JSON_EXT_RE.test(activeFilePath);
    const isYaml = YAML_EXT_RE.test(activeFilePath);
    const lines = activeFileContent ? activeFileContent.split(/\r?\n/) : [];

    let parsedJson: Record<string, unknown> | null = null;
    let jsonParseError = false;
    if (isJson && activeFileContent.trim()) {
      try {
        const val = JSON.parse(activeFileContent);
        if (val && typeof val === 'object' && !Array.isArray(val)) {
          parsedJson = val as Record<string, unknown>;
        }
      } catch {
        jsonParseError = true;
      }
    }

    return {
      isHtml,
      isImage,
      isMarkdown,
      isJson,
      isYaml,
      lines,
      bytes: activeFileContent.length,
      extLabel: getFileExtensionLabel(activeFilePath),
      rawImageUrl: isImage ? buildSafeRawGitHubUrl(repoFullName, branch, activeFilePath) : null,
      markdownBlocks: isMarkdown ? parseSafeMarkdownBlocks(activeFileContent, 340) : [],
      parsedJson,
      jsonParseError,
      yamlSummary: isYaml ? parseYamlWorkflowSummary(activeFileContent) : null,
      codeSymbols: !isHtml && !isImage && !isMarkdown && !isJson ? extractCodeSymbols(activeFileContent) : [],
    };
  }, [activeFilePath, activeFileContent, repoFullName, branch]);

  const addressBarLabel = useMemo(() => {
    if (screenTab === 'localhost') {
      if (hostStatus?.server.running && hostStatus.server.port) {
        return `http://127.0.0.1:${hostStatus.server.port}${localhostSubPath}`;
      }
      return `localhost://ready · ${repoFullName}`;
    }
    if (screenTab === 'gui') {
      return guiEngine === 'x11'
        ? activeNovncUrl || 'x11://DISPLAY=:99 · websockify :6080'
        : `gui://${repoFullName} · 60 FPS Canvas / Interactive Viewport`;
    }
    if (screenTab === 'file' && activeFilePath) {
      return `live://${repoFullName}/${activeFilePath}${isFileModified ? ' (edited)' : ''}`;
    }
    if (screenTab === 'html' && activeHtmlPath) {
      return `sandbox://${repoFullName}/${activeHtmlPath}`;
    }
    if (screenTab === 'readme') {
      return `docs://${repoFullName}@${branch}/README.md`;
    }
    if (hostStatus?.server.running && hostStatus.server.port) {
      return `http://127.0.0.1:${hostStatus.server.port} · ${repoFullName}`;
    }
    if (serverRunning) {
      return `http://localhost:${isRouterRepo ? '20128' : '3000'} · ${repoFullName}`;
    }
    return `app://${repoFullName}@${branch}`;
  }, [
    screenTab,
    guiEngine,
    activeNovncUrl,
    hostStatus,
    localhostSubPath,
    activeFilePath,
    isFileModified,
    activeHtmlPath,
    repoFullName,
    branch,
    serverRunning,
    isRouterRepo,
  ]);

  const viewportWidthClass =
    viewportSize === 'mobile'
      ? 'max-w-[375px]'
      : viewportSize === 'tablet'
        ? 'max-w-[768px]'
        : viewportSize === 'desktop'
          ? 'max-w-[1440px]'
          : 'max-w-none';

  const resolvedHtmlDoc = inlinedHtmlPreview ?? activeHtmlContent;

  const renderDevToolsConsole = () => (
    <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden bg-slate-950">
      <div className="px-3 py-1.5 bg-slate-900 border-b border-slate-800 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setConsoleOpen((v) => !v)}
          className="inline-flex items-center gap-1.5 text-[11px] font-mono text-slate-200 hover:text-white"
        >
          {consoleOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
          <span>DevTools Console</span>
          <span className="text-slate-400 tabular-nums">({consoleLogs.length})</span>
        </button>
        {consoleLogs.length > 0 && (
          <button
            type="button"
            onClick={() => setConsoleLogs([])}
            className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-400 hover:text-slate-200"
          >
            <Trash2 className="w-3 h-3" />
            Clear
          </button>
        )}
      </div>
      {consoleOpen && (
        <div className="max-h-[140px] overflow-y-auto p-2.5 space-y-1 font-mono text-[11px]">
          {consoleLogs.length === 0 ? (
            <p className="text-slate-500">
              Listening for console.log, console.warn, console.error, and runtime exceptions from the preview...
            </p>
          ) : (
            consoleLogs.map((entry) => (
              <div
                key={entry.id}
                className={`flex items-start gap-2 ${
                  entry.level === 'error'
                    ? 'text-red-400'
                    : entry.level === 'warn'
                      ? 'text-amber-300'
                      : entry.level === 'info'
                        ? 'text-sky-300'
                        : 'text-slate-200'
                }`}
              >
                <span className="text-slate-500 shrink-0 tabular-nums">{entry.ts}</span>
                <span className="uppercase text-[10px] shrink-0 w-10">{entry.level}</span>
                <span className="break-all whitespace-pre-wrap">{entry.text}</span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );

  const renderMarkdownBlockList = (blocks: MarkdownBlock[]) => (
    <div className="space-y-3 max-w-none">
      {blocks.map((block, idx) => {
        if (block.type === 'h1') {
          return (
            <h2 key={idx} className="font-display text-lg font-bold text-slate-900 dark:text-white pt-1">
              {block.text}
            </h2>
          );
        }
        if (block.type === 'h2') {
          return (
            <h3
              key={idx}
              className="font-display text-sm font-semibold text-slate-900 dark:text-white pt-2 border-t border-slate-200 dark:border-slate-800"
            >
              {block.text}
            </h3>
          );
        }
        if (block.type === 'h3') {
          return (
            <h4 key={idx} className="text-xs font-semibold text-slate-800 dark:text-slate-200 pt-1">
              {block.text}
            </h4>
          );
        }
        if (block.type === 'code') {
          return (
            <pre
              key={idx}
              className="p-3 text-[11px] font-mono bg-slate-950 text-slate-100 rounded-lg overflow-x-auto"
            >
              {block.text}
            </pre>
          );
        }
        if (block.type === 'list') {
          return (
            <p key={idx} className="text-xs text-slate-600 dark:text-slate-300 pl-3">
              • {block.text}
            </p>
          );
        }
        return (
          <p key={idx} className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            {block.text}
          </p>
        );
      })}
    </div>
  );

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col overflow-hidden h-full min-h-[540px]">
      {/* Browser / Live Screen Top Chrome */}
      <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <Monitor className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
          <div className="flex items-center gap-2 px-2.5 py-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md text-xs font-mono text-slate-600 dark:text-slate-300 truncate flex-1 max-w-md">
            <Globe className="w-3 h-3 text-slate-400 shrink-0" />
            <span className="truncate">{addressBarLabel}</span>
          </div>
          <button
            type="button"
            onClick={onToggleServer}
            className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              serverRunning
                ? 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900'
                : 'text-white bg-blue-600 hover:bg-blue-700'
            }`}
          >
            {serverRunning ? 'Live Server On · Stop' : 'Start Live Server'}
          </button>
        </div>

        <div className="flex items-center gap-1 p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-lg shrink-0 overflow-x-auto">
          {(
            [
              ['tools', 'Direct Tools'],
              ['localhost', hostStatus?.server.running ? `Localhost :${hostStatus.server.port}` : 'Localhost Live'],
              ['gui', 'GUI / Game'],
              ['app', 'App Screen'],
              ['file', 'File Live'],
              ['html', 'HTML'],
              ['readme', 'README'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setScreenTab(id)}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                screenTab === id
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Live Repo Files Quick Explorer Strip (always visible so the screen shows files directly) */}
      <div className="px-3.5 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex items-center gap-1.5 overflow-x-auto">
        <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 shrink-0 mr-1">
          /{cwd || ''}
        </span>
        {cwd && (
          <button
            type="button"
            onClick={() => onNavigateDir(cwd.includes('/') ? cwd.slice(0, cwd.lastIndexOf('/')) : '')}
            className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-400 rounded shrink-0"
            title="Parent folder"
          >
            <FolderUp className="w-3 h-3" />
            ..
          </button>
        )}
        {treeEntries.slice(0, 24).map((entry) => {
          const isActive = activeFilePath === entry.path;
          return (
            <button
              key={entry.path}
              type="button"
              onClick={() => {
                if (entry.type === 'dir') {
                  onNavigateDir(entry.path);
                } else {
                  onOpenRepoFile(entry.path);
                  setScreenTab(HTML_EXT_RE.test(entry.path) ? 'html' : 'file');
                }
              }}
              className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono rounded border transition-colors shrink-0 ${
                isActive
                  ? 'bg-blue-50 dark:bg-blue-950/50 border-blue-300 dark:border-blue-800 text-blue-700 dark:text-blue-300 font-medium'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-blue-400'
              }`}
            >
              {entry.type === 'dir' ? (
                <Folder className="w-3 h-3 text-blue-500 shrink-0" />
              ) : (
                <FileCode2 className="w-3 h-3 text-slate-400 shrink-0" />
              )}
              <span>{entry.name}</span>
            </button>
          );
        })}
      </div>

      {/* Screen Viewport Content */}
      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {screenTab === 'tools' ? (
          <DirectToolLauncher
            blueprint={blueprint}
            loadingBlueprint={loadingBlueprint}
            hostStatus={hostStatus}
            hostBusy={hostBusy}
            onAutoLaunch={onAutoLaunch}
            onExecuteTool={(tool) => {
              if (tool.kind === 'open-app-screen') {
                setScreenTab('app');
                return;
              }
              onExecuteDirectTool(tool);
            }}
            onOpenLocalhostTab={() => setScreenTab('localhost')}
            onStopServer={onHostStopServer}
          />
        ) : screenTab === 'localhost' ? (
          <div className="h-full min-h-[420px] flex flex-col gap-3">
            {activePorts.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 px-2.5 py-1.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-[11px]">
                <span className="font-mono text-slate-500 dark:text-slate-400 shrink-0">Active ports:</span>
                {activePorts.map((p) => {
                  const isCurrent = hostStatus?.workspaceKey === p.workspaceKey;
                  return (
                    <button
                      key={p.workspaceKey}
                      type="button"
                      onClick={() => onSelectPort?.(p)}
                      className={`px-2 py-0.5 font-mono rounded border transition-colors ${
                        isCurrent
                          ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 font-semibold'
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-blue-400'
                      }`}
                    >
                      :{p.port} · {p.repoFullName.split('/')[1] || p.repoFullName}
                    </button>
                  );
                })}
              </div>
            )}

            {hostStatus?.server.running && hostStatus.server.previewUrl ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      setLocalhostFrameNonce((n) => n + 1);
                    }}
                    className="flex items-center gap-2 flex-1 min-w-[200px]"
                  >
                    <span className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400 shrink-0 tabular-nums">
                      127.0.0.1:{hostStatus.server.port}
                    </span>
                    <input
                      type="text"
                      value={localhostSubPath}
                      onChange={(e) => setLocalhostSubPath(e.target.value.startsWith('/') ? e.target.value : `/${e.target.value}`)}
                      className="flex-1 px-2 py-1 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
                      placeholder="/"
                    />
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-blue-400 rounded"
                      title="Hard reload preview"
                    >
                      <RefreshCw className="w-3 h-3" />
                    </button>
                  </form>

                  <div className="flex items-center gap-1 p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-md shrink-0">
                    {(
                      [
                        ['full', '100%', Monitor],
                        ['desktop', '1440', Laptop],
                        ['tablet', '768', Tablet],
                        ['mobile', '375', Smartphone],
                      ] as const
                    ).map(([id, label, Icon]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setViewportSize(id)}
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-mono rounded transition-colors ${
                          viewportSize === id
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                        title={`Viewport ${label}`}
                      >
                        <Icon className="w-3 h-3" />
                        <span className="hidden sm:inline">{label}</span>
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    <a
                      href={`${hostStatus.server.previewUrl.replace(/\/$/, '')}${localhostSubPath.startsWith('/') ? localhostSubPath : `/${localhostSubPath}`}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-blue-400 rounded"
                      title="Open live preview in new browser tab"
                    >
                      <ExternalLink className="w-3 h-3" />
                    </a>
                    <button
                      type="button"
                      onClick={onHostStopServer}
                      className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded"
                    >
                      <Square className="w-3 h-3" />
                      Stop
                    </button>
                  </div>
                </div>

                <div className="flex-1 min-h-[360px] bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-1.5 flex justify-center overflow-auto">
                  <iframe
                    key={`${hostStatus.workspaceKey}-${hostStatus.server.port}-${localhostFrameNonce}`}
                    title={`Localhost ${repoFullName} on port ${hostStatus.server.port}`}
                    sandbox="allow-scripts allow-forms"
                    src={`${hostStatus.server.previewUrl.replace(/\/$/, '')}${localhostSubPath.startsWith('/') ? localhostSubPath : `/${localhostSubPath}`}`}
                    className={`w-full ${viewportWidthClass} min-h-[360px] bg-white border border-slate-200 dark:border-slate-700 rounded transition-all`}
                  />
                </div>

                {renderDevToolsConsole()}
              </>
            ) : (
              <div className="space-y-4">
                <div className="p-4 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Server className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                      <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                        Real Localhost Execution Engine
                      </h3>
                    </div>
                    <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      {hostStatus?.cloned ? 'Cloned on local disk' : 'Ready to clone & execute'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    Clone <span className="font-mono text-slate-800 dark:text-slate-200">{repoFullName}</span> directly onto this Linux host, install real packages with Bun or npm, run real repository scripts, and stream the live <code className="font-mono">127.0.0.1</code> web server right into this screen.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={Boolean(hostBusy)}
                      onClick={onHostFullBoot}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors"
                    >
                      {hostBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />}
                      {hostBusy ? `Running ${hostBusy}...` : 'Clone & Boot Localhost Server'}
                    </button>
                    {!hostStatus?.cloned && (
                      <button
                        type="button"
                        disabled={Boolean(hostBusy)}
                        onClick={onHostClone}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:border-blue-400 rounded-lg"
                      >
                        <Download className="w-3.5 h-3.5" />
                        git clone only
                      </button>
                    )}
                    {hostStatus?.cloned && (
                      <button
                        type="button"
                        disabled={Boolean(hostBusy)}
                        onClick={onHostInstall}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:border-blue-400 rounded-lg"
                      >
                        <HardDrive className="w-3.5 h-3.5" />
                        {hostStatus.hasNodeModules ? 'Reinstall Deps' : `Install Deps (${hostStatus.packageManager})`}
                      </button>
                    )}
                  </div>
                </div>

                {hostSystem && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <div className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1">
                        <Cpu className="w-3 h-3" /> CPU Cores
                      </p>
                      <p className="font-display text-base font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                        {hostSystem.cpuCores} vCPU
                      </p>
                    </div>
                    <div className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">Free Memory</p>
                      <p className="font-display text-base font-bold text-emerald-600 dark:text-emerald-400 tabular-nums mt-0.5">
                        {hostSystem.freeMemMb} MB
                      </p>
                    </div>
                    <div className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">Node Runtime</p>
                      <p className="font-display text-base font-bold text-slate-900 dark:text-white font-mono mt-0.5">
                        {hostSystem.nodeVersion}
                      </p>
                    </div>
                    <div className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">Host Toolchains</p>
                      <p className="text-xs font-mono font-semibold text-slate-800 dark:text-slate-200 mt-1">
                        {[
                          hostSystem.runtimes.git && 'git',
                          hostSystem.runtimes.bun && 'bun',
                          hostSystem.runtimes.npm && 'npm',
                          hostSystem.runtimes.python3 && 'py3',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>
                  </div>
                )}

                {hostStatus?.cloned && (
                  <div className="p-4 border border-slate-200 dark:border-slate-800 rounded-xl space-y-2.5">
                    <p className="text-xs font-semibold text-slate-900 dark:text-white">
                      Launch Server Mode on Cloned Repository
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={Boolean(hostBusy)}
                        onClick={() => onHostStartServer('static')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
                      >
                        <Play className="w-3 h-3" />
                        Instant Node HTTP Server
                      </button>
                      {hostSystem?.runtimes.python3 && (
                        <button
                          type="button"
                          disabled={Boolean(hostBusy)}
                          onClick={() => onHostStartServer('python')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg"
                        >
                          <Play className="w-3 h-3" />
                          python3 -m http.server
                        </button>
                      )}
                      {hostStatus.serverScripts.slice(0, 4).map((script) => (
                        <button
                          key={script}
                          type="button"
                          disabled={Boolean(hostBusy)}
                          onClick={() => onHostStartServer('script', script)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 hover:bg-blue-100 dark:hover:bg-blue-950/70 rounded-lg"
                        >
                          <Play className="w-3 h-3" />
                          npm run {script}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        ) : screenTab === 'gui' ? (
          <div className="h-full min-h-[420px] flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
              <div className="flex items-center gap-2">
                <Gamepad2 className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                <span className="text-xs font-semibold text-slate-900 dark:text-white">
                  GUI &amp; Game Display Engine
                </span>
              </div>
              <div className="flex items-center gap-1 p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-md">
                <button
                  type="button"
                  onClick={() => setGuiEngine('canvas')}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors ${
                    guiEngine === 'canvas'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Canvas / WebGL Screen
                </button>
                <button
                  type="button"
                  onClick={() => setGuiEngine('x11')}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors ${
                    guiEngine === 'x11'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  X11 Desktop (noVNC :6080)
                </button>
              </div>
            </div>

            {guiEngine === 'canvas' ? (
              hostStatus?.server.running && hostStatus.server.previewUrl ? (
                <>
                  <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 dark:text-slate-400 px-1">
                    <span>Click inside the display to capture keyboard &amp; pointer controls</span>
                    <button
                      type="button"
                      onClick={() => setLocalhostFrameNonce((n) => n + 1)}
                      className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      <RefreshCw className="w-3 h-3" />
                      Restart Frame
                    </button>
                  </div>
                  <div className="flex-1 min-h-[380px] bg-slate-950 border border-slate-800 rounded-xl overflow-hidden flex">
                    <iframe
                      key={`gui-${hostStatus.workspaceKey}-${hostStatus.server.port}-${localhostFrameNonce}`}
                      title={`GUI Display ${repoFullName}`}
                      sandbox="allow-scripts allow-forms"
                      src={hostStatus.server.previewUrl}
                      className="w-full flex-1 min-h-[380px] bg-slate-950"
                    />
                  </div>
                  {renderDevToolsConsole()}
                </>
              ) : resolvedHtmlDoc ? (
                <>
                  <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 dark:text-slate-400 px-1">
                    <span>Live Browser Canvas Viewport · {activeHtmlPath}</span>
                    <span>60 FPS local execution</span>
                  </div>
                  <div className="flex-1 min-h-[380px] bg-slate-950 border border-slate-800 rounded-xl overflow-hidden flex">
                    <iframe
                      title={`GUI Canvas ${activeHtmlPath}`}
                      sandbox="allow-scripts allow-forms"
                      srcDoc={resolvedHtmlDoc}
                      className="w-full flex-1 min-h-[380px] bg-slate-950"
                    />
                  </div>
                  {renderDevToolsConsole()}
                </>
              ) : (
                <div className="p-6 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-center space-y-3">
                  <Gamepad2 className="w-8 h-8 mx-auto text-slate-400" />
                  <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                    No Graphical Canvas or Game Server Active Yet
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                    Boot this repository on Localhost, open a Quick-Launch Game Template from the Studio header, or upload a local HTML5/Canvas/WebGL folder to play live here.
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      disabled={Boolean(hostBusy)}
                      onClick={onHostFullBoot}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg"
                    >
                      <Zap className="w-3.5 h-3.5" />
                      Boot Current Repo on Localhost
                    </button>
                    <button
                      type="button"
                      onClick={onCreateHtmlSandbox}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg"
                    >
                      <Play className="w-3.5 h-3.5" />
                      Create Interactive Canvas Sandbox
                    </button>
                  </div>
                </div>
              )
            ) : (
              <div className="space-y-3 flex-1 flex flex-col">
                <div className="p-3.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-slate-900 dark:text-white">
                      Connect Self-Hosted X11 / noVNC Virtual Desktop (Xvfb DISPLAY=:99)
                    </p>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText('docker compose up --build');
                          setCopiedDockerCmd(true);
                          setTimeout(() => setCopiedDockerCmd(false), 1600);
                        } catch {
                          // clipboard unavailable
                        }
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-mono text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      {copiedDockerCmd ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      {copiedDockerCmd ? 'Copied docker compose up --build' : 'Copy docker compose up --build'}
                    </button>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    Run native Pygame, SDL2, Tkinter, OpenGL, or desktop Linux apps using the included <code className="font-mono">docker/Dockerfile.sandbox</code> and <code className="font-mono">docker-compose.yml</code>, then connect the container&apos;s <code className="font-mono">:6080</code> noVNC stream below.
                  </p>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const safeUrl = parseSafeHttpUrl(novncInput);
                      if (!safeUrl) {
                        setNovncError('Enter a valid http:// or https:// noVNC endpoint URL.');
                        return;
                      }
                      setNovncError(null);
                      setActiveNovncUrl(safeUrl);
                    }}
                    className="flex flex-col sm:flex-row gap-2"
                  >
                    <input
                      type="url"
                      value={novncInput}
                      onChange={(e) => setNovncInput(e.target.value)}
                      placeholder="http://localhost:6080/vnc.html?autoconnect=1&resize=scale"
                      className="flex-1 px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                    />
                    <button
                      type="submit"
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg whitespace-nowrap"
                    >
                      Connect X11 Stream
                    </button>
                    {activeNovncUrl && (
                      <button
                        type="button"
                        onClick={() => setActiveNovncUrl(null)}
                        className="px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg"
                      >
                        Disconnect
                      </button>
                    )}
                  </form>
                  {novncError && <p className="text-xs text-red-600 dark:text-red-400">{novncError}</p>}
                </div>

                {activeNovncUrl ? (
                  <iframe
                    title="X11 noVNC Virtual Desktop"
                    sandbox="allow-scripts allow-forms"
                    src={activeNovncUrl}
                    className="w-full flex-1 min-h-[360px] bg-slate-950 border border-slate-800 rounded-xl"
                  />
                ) : (
                  <div className="flex-1 min-h-[240px] p-4 bg-slate-950 border border-slate-800 rounded-xl font-mono text-[11px] text-slate-300 space-y-2">
                    <p className="text-emerald-400"># Included Docker Polyglot X11 Sandbox Stack</p>
                    <p>1. docker/Dockerfile.sandbox  — Ubuntu 24.04 + Node 22 + Python 3 + Go + Rust + GCC + Xvfb + Fluxbox + x11vnc + noVNC</p>
                    <p>2. docker/entrypoint.sh       — Boots DISPLAY=:99 (1280x720x24), x11vnc (loopback), websockify on :6080</p>
                    <p>3. docker-compose.yml         — Hardened non-root sandbox (cap_drop: ALL, 2 vCPU, 4GB RAM)</p>
                    <p className="text-slate-400 pt-1">Start locally with: docker compose up --build</p>
                  </div>
                )}
              </div>
            )}
          </div>
        ) : screenTab === 'file' ? (
          activeFilePath && activeFileMeta ? (
            <div className="space-y-4">
              {/* Active File Live Banner */}
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  {activeFileMeta.isImage ? (
                    <ImageIcon className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                  ) : activeFileMeta.isJson ? (
                    <FileJson className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                  ) : activeFileMeta.isYaml ? (
                    <Workflow className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                  ) : activeFileMeta.isMarkdown ? (
                    <FileText className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                  ) : (
                    <Code2 className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                  )}
                  <span className="font-mono text-xs font-semibold text-slate-900 dark:text-white truncate">
                    {activeFilePath}
                  </span>
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 shrink-0">
                    {activeFileMeta.extLabel} · {activeFileMeta.lines.length} lines ·{' '}
                    {activeFileMeta.bytes.toLocaleString()} B
                  </span>
                  {isFileModified && (
                    <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400 shrink-0">
                      · Live edited
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onRunTerminalCommand(`cat ${activeFilePath}`)}
                    className="px-2.5 py-1 text-[11px] font-mono text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-400 rounded-md"
                  >
                    cat in terminal
                  </button>
                  <button
                    type="button"
                    onClick={() => setScreenTab('app')}
                    className="px-2.5 py-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    Back to App Screen
                  </button>
                </div>
              </div>

              {/* 1. HTML File -> Live Sandboxed Interactive Iframe */}
              {activeFileMeta.isHtml && (
                <div className="flex flex-col gap-2">
                  <iframe
                    title={`Live preview ${activeFilePath}`}
                    sandbox="allow-scripts"
                    srcDoc={activeFileContent}
                    className="w-full min-h-[380px] bg-white border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
              )}

              {/* 2. Image File -> Allowlisted Raw GitHub Live Render */}
              {activeFileMeta.isImage && (
                <div className="p-6 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col items-center justify-center gap-3 min-h-[320px]">
                  {activeFileMeta.rawImageUrl && !imageError ? (
                    <img
                      src={activeFileMeta.rawImageUrl}
                      alt={activeFilePath}
                      referrerPolicy="no-referrer"
                      onError={() => setImageError(true)}
                      className="max-h-[360px] max-w-full object-contain rounded border border-slate-200 dark:border-slate-800 bg-white"
                    />
                  ) : (
                    <div className="text-center text-xs text-slate-500 dark:text-slate-400 space-y-1">
                      <ImageIcon className="w-7 h-7 mx-auto text-slate-400" />
                      <p>Image asset preview unavailable for {activeFilePath}.</p>
                    </div>
                  )}
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    {repoFullName}@{branch}/{activeFilePath}
                  </span>
                </div>
              )}

              {/* 3. Markdown File -> Safe Formatted Live Document */}
              {activeFileMeta.isMarkdown && (
                <div className="p-4 border border-slate-200 dark:border-slate-800 rounded-xl">
                  {activeFileMeta.markdownBlocks.length > 0 ? (
                    renderMarkdownBlockList(activeFileMeta.markdownBlocks)
                  ) : (
                    <pre className="text-xs font-mono text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
                      {activeFileContent}
                    </pre>
                  )}
                </div>
              )}

              {/* 4. JSON File -> Live Structured Visual Inspector + Clickable Scripts */}
              {activeFileMeta.isJson && (
                <div className="space-y-4">
                  {activeFileMeta.jsonParseError ? (
                    <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-200">
                      JSON syntax error while editing — live structured view will refresh as soon as JSON is valid.
                    </div>
                  ) : activeFileMeta.parsedJson ? (
                    <>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                        <div className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">Top-Level Keys</p>
                          <p className="font-display text-base font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                            {Object.keys(activeFileMeta.parsedJson).length}
                          </p>
                        </div>
                        {typeof activeFileMeta.parsedJson.scripts === 'object' &&
                          activeFileMeta.parsedJson.scripts !== null && (
                            <div className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
                              <p className="text-[11px] text-slate-500 dark:text-slate-400">Runnable Scripts</p>
                              <p className="font-display text-base font-bold text-blue-600 dark:text-blue-400 tabular-nums mt-0.5">
                                {Object.keys(activeFileMeta.parsedJson.scripts as Record<string, unknown>).length}
                              </p>
                            </div>
                          )}
                        {typeof activeFileMeta.parsedJson.dependencies === 'object' &&
                          activeFileMeta.parsedJson.dependencies !== null && (
                            <div className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
                              <p className="text-[11px] text-slate-500 dark:text-slate-400">Dependencies</p>
                              <p className="font-display text-base font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                                {Object.keys(activeFileMeta.parsedJson.dependencies as Record<string, unknown>).length}
                              </p>
                            </div>
                          )}
                      </div>

                      {typeof activeFileMeta.parsedJson.scripts === 'object' &&
                        activeFileMeta.parsedJson.scripts !== null && (
                          <div className="p-3.5 border border-slate-200 dark:border-slate-800 rounded-xl space-y-2.5">
                            <p className="text-xs font-semibold text-slate-900 dark:text-white">
                              Click any script to run it live in the terminal
                            </p>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              {Object.entries(activeFileMeta.parsedJson.scripts as Record<string, string>)
                                .slice(0, 12)
                                .map(([name, cmd]) => (
                                  <button
                                    key={name}
                                    type="button"
                                    onClick={() => onRunTerminalCommand(`npm run ${name}`)}
                                    className="px-3 py-2 text-left bg-slate-50 dark:bg-slate-950 hover:bg-blue-50 dark:hover:bg-blue-950/30 border border-slate-200 dark:border-slate-800 rounded-lg transition-colors"
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="text-xs font-mono font-semibold text-slate-900 dark:text-white">
                                        npm run {name}
                                      </span>
                                      <Play className="w-3 h-3 text-blue-600 shrink-0" />
                                    </div>
                                    <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                                      {String(cmd)}
                                    </p>
                                  </button>
                                ))}
                            </div>
                          </div>
                        )}

                      <div className="border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800/70">
                        {Object.entries(activeFileMeta.parsedJson)
                          .slice(0, 18)
                          .map(([key, val]) => (
                            <div key={key} className="px-3.5 py-2 flex items-start justify-between gap-4 text-xs">
                              <span className="font-mono font-medium text-slate-900 dark:text-slate-100 shrink-0">
                                {key}
                              </span>
                              <span className="font-mono text-slate-500 dark:text-slate-400 truncate text-right">
                                {typeof val === 'object' && val !== null
                                  ? Array.isArray(val)
                                    ? `[${val.length} items]`
                                    : `{${Object.keys(val as Record<string, unknown>).length} keys}`
                                  : String(val)}
                              </span>
                            </div>
                          ))}
                      </div>
                    </>
                  ) : null}
                </div>
              )}

              {/* 5. YAML / GitHub Actions Workflow File -> Visual Pipeline Preview */}
              {activeFileMeta.isYaml && activeFileMeta.yamlSummary && (
                <div className="p-4 border border-slate-200 dark:border-slate-800 rounded-xl space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold text-slate-900 dark:text-white">
                        {activeFileMeta.yamlSummary.name}
                      </p>
                      {activeFileMeta.yamlSummary.triggers.length > 0 && (
                        <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                          Triggers: {activeFileMeta.yamlSummary.triggers.join(', ')}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={onDispatchWorkflow}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
                    >
                      <Play className="w-3.5 h-3.5" />
                      Run on ForgeRunner
                    </button>
                  </div>
                  {activeFileMeta.yamlSummary.jobs.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="text-slate-500 dark:text-slate-400">Jobs:</span>
                      {activeFileMeta.yamlSummary.jobs.map((job) => (
                        <span
                          key={job}
                          className="px-2 py-0.5 font-mono text-[11px] bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 rounded"
                        >
                          {job}
                        </span>
                      ))}
                    </div>
                  )}
                  {activeFileMeta.yamlSummary.commands.length > 0 && (
                    <div className="space-y-1">
                      <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Detected Run Commands
                      </p>
                      {activeFileMeta.yamlSummary.commands.map((cmd, i) => (
                        <div
                          key={i}
                          className="px-2.5 py-1.5 font-mono text-[11px] bg-slate-950 text-slate-100 rounded"
                        >
                          $ {cmd}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* 6. Live Code Outline + Line-Numbered Live File Screen (for code, YAML, JSON source) */}
              {!activeFileMeta.isHtml && !activeFileMeta.isImage && !activeFileMeta.isMarkdown && (
                <div className="space-y-3">
                  {activeFileMeta.codeSymbols.length > 0 && (
                    <div className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl space-y-1.5">
                      <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                        <Layers className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                        Detected Exports, Functions & Routes
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {activeFileMeta.codeSymbols.map((sym) => (
                          <span
                            key={sym}
                            className="px-2 py-0.5 font-mono text-[11px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 rounded"
                          >
                            {sym}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="bg-slate-950 border border-slate-800 rounded-xl overflow-hidden">
                    <div className="px-3 py-1.5 bg-slate-900 border-b border-slate-800 flex items-center justify-between text-[11px] font-mono text-slate-400">
                      <span>Live Source Screen · {activeFilePath}</span>
                      <span>
                        {activeFileMeta.lines.length > 180
                          ? `Showing first 180 of ${activeFileMeta.lines.length} lines`
                          : `${activeFileMeta.lines.length} lines`}
                      </span>
                    </div>
                    <div className="overflow-x-auto max-h-[340px] overflow-y-auto py-2">
                      {activeFileMeta.lines.slice(0, 180).map((line, i) => (
                        <div
                          key={i}
                          className="px-3 flex gap-3 text-[11px] font-mono leading-5 hover:bg-slate-900/80"
                        >
                          <span className="w-8 text-right text-slate-600 select-none shrink-0 tabular-nums">
                            {i + 1}
                          </span>
                          <span className="text-slate-100 whitespace-pre">{line || ' '}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="h-full min-h-[340px] flex flex-col items-center justify-center text-center px-6 py-10 space-y-3">
              <Eye className="w-8 h-8 text-slate-400" />
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                Click any file above or in the tree to view it live
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md">
                HTML pages render interactively, images display live, Markdown renders formatted docs, package.json exposes clickable scripts, and source code shows live edits and exports.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                {treeEntries
                  .filter((e) => e.type === 'file')
                  .slice(0, 4)
                  .map((entry) => (
                    <button
                      key={entry.path}
                      type="button"
                      onClick={() => onOpenRepoFile(entry.path)}
                      className="px-3 py-1.5 text-xs font-mono text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-blue-950/40 rounded-lg"
                    >
                      {entry.name}
                    </button>
                  ))}
              </div>
            </div>
          )
        ) : screenTab === 'html' ? (
          resolvedHtmlDoc !== null ? (
            <div className="h-full min-h-[380px] flex flex-col gap-2">
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span className="font-mono">Live Sandboxed Preview · {activeHtmlPath}</span>
                <span>Relative CSS &amp; JS auto-inlined · edits update live</span>
              </div>
              <iframe
                title={`Preview ${activeHtmlPath}`}
                sandbox="allow-scripts allow-forms"
                srcDoc={resolvedHtmlDoc}
                className="w-full flex-1 min-h-[340px] bg-white border border-slate-200 dark:border-slate-700 rounded-lg"
              />
              {renderDevToolsConsole()}
            </div>
          ) : (
            <div className="h-full min-h-[340px] flex flex-col items-center justify-center text-center px-6 py-10 space-y-3">
              <FileCode2 className="w-8 h-8 text-slate-400" />
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                No HTML file selected for live iframe preview
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md">
                Open any <code className="font-mono">.html</code> file from the repository tree, or spin up an instant interactive HTML sandbox inside this workspace.
              </p>
              <button
                type="button"
                onClick={onCreateHtmlSandbox}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors"
              >
                <Play className="w-3.5 h-3.5" />
                Create Live preview.html Sandbox
              </button>
            </div>
          )
        ) : screenTab === 'readme' ? (
          readmeBlocks.length > 0 ? (
            renderMarkdownBlockList(readmeBlocks)
          ) : (
            <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              README.md not loaded yet or unavailable for this repository.
            </div>
          )
        ) : (
          /* Interactive App Screen Mode */
          <div className="space-y-5">
            {/* Repo Live Header Banner */}
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-display text-sm font-bold text-slate-900 dark:text-white truncate">
                    {packageJson?.name || liveInfo?.repository.name || repoFullName}
                  </span>
                  {packageJson?.version && (
                    <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                      v{packageJson.version}
                    </span>
                  )}
                  <span className="text-xs font-mono text-blue-600 dark:text-blue-400">
                    · {branch}
                  </span>
                  {activeFilePath && (
                    <button
                      type="button"
                      onClick={() => setScreenTab('file')}
                      className="text-[11px] font-mono text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 underline underline-offset-2"
                    >
                      Inspect {activeFilePath}
                    </button>
                  )}
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                  {liveInfo?.repository.description || packageJson?.description || 'Interactive repository workspace'}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={onDispatchWorkflow}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5" />
                  Run CI Pipeline
                </button>
              </div>
            </div>

            {isRouterRepo && (
              <>
                {/* Live OmniRoute / Model Router Telemetry */}
                <div className="grid grid-cols-3 gap-3">
                  <div className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">Live Models</p>
                    <p className="font-display text-lg font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                      {openRouterLoading ? '—' : openRouterModels.length}
                    </p>
                  </div>
                  <div className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">Free Models</p>
                    <p className="font-display text-lg font-bold text-emerald-600 dark:text-emerald-400 tabular-nums mt-0.5">
                      {openRouterLoading ? '—' : freeModelsCount}
                    </p>
                  </div>
                  <div className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">Providers</p>
                    <p className="font-display text-lg font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                      {openRouterLoading ? '—' : providerCount}
                    </p>
                  </div>
                </div>

                {/* Touchable OmniRoute Feature Switches */}
                <div className="p-4 border border-slate-200 dark:border-slate-800 rounded-xl space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Route className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                      <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                        Interactive Router Controls
                      </h3>
                    </div>
                    <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={freeOnly}
                        onChange={(e) => setFreeOnly(e.target.checked)}
                        className="rounded border-slate-300 text-blue-600"
                      />
                      Free models only
                    </label>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {(
                      [
                        ['Smart Routing', smartRouting, setSmartRouting],
                        ['Quota Fallback', quotaFallback, setQuotaFallback],
                        ['Prompt Cache', responseCache, setResponseCache],
                        ['Compression', tokenCompression, setTokenCompression],
                      ] as const
                    ).map(([label, enabled, setter]) => (
                      <button
                        key={label}
                        type="button"
                        onClick={() => setter(!enabled)}
                        className={`px-2.5 py-2 text-xs font-medium rounded-lg border text-left transition-colors ${
                          enabled
                            ? 'bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300'
                            : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-500'
                        }`}
                      >
                        {label} · {enabled ? 'On' : 'Off'}
                      </button>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                        Active Primary Model
                      </label>
                      <select
                        value={selectedModel}
                        onChange={(e) => setSelectedModel(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                      >
                        {filteredModels.slice(0, 80).map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.id} {m.isFree ? '(free)' : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                        Quota-Aware Fallback Model
                      </label>
                      <select
                        value={selectedFallback}
                        onChange={(e) => setSelectedFallback(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                      >
                        <option value="">Auto failover</option>
                        {filteredModels.slice(0, 80).map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.id}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Live OpenAI-compatible Endpoint Tester (Zero-Setup Working Route) */}
                  <form onSubmit={handleSendTest} className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="font-mono">POST /v1/chat/completions</span>
                      <span className="text-emerald-600 dark:text-emerald-400">
                        {openRouterConfigured
                          ? 'OpenRouter live key active'
                          : 'Live endpoint ready (auto-failover)'}
                      </span>
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={testPrompt}
                        onChange={(e) => setTestPrompt(e.target.value)}
                        placeholder="Send a live prompt through this model router..."
                        className="flex-1 px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                      />
                      <button
                        type="submit"
                        disabled={testingEndpoint}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg whitespace-nowrap"
                      >
                        {testingEndpoint ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Send className="w-3.5 h-3.5" />
                        )}
                        Send
                      </button>
                    </div>
                    {endpointError && (
                      <p className="text-xs text-amber-700 dark:text-amber-300">{endpointError}</p>
                    )}
                    {endpointReply && (
                      <div className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                          <span>{endpointReply.resolvedModel}</span>
                          <span>
                            {endpointReply.providerRoute} · {endpointReply.latencyMs}ms ·{' '}
                            {endpointReply.totalTokens} tokens
                          </span>
                        </div>
                        <pre className="text-xs text-slate-800 dark:text-slate-200 whitespace-pre-wrap font-sans leading-relaxed">
                          {endpointReply.content}
                        </pre>
                      </div>
                    )}
                  </form>
                </div>

                {/* Connect Claude Code / Cursor / Cline / Codex / Copilot */}
                <div className="p-4 border border-slate-200 dark:border-slate-800 rounded-xl space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1">
                      {CLIENT_TARGETS.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => setClientTarget(c.id)}
                          className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                            clientTarget === c.id
                              ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          {c.label}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopyClientConfig()}
                      className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      {copiedConfig ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedConfig ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  <pre className="p-3 text-[11px] font-mono bg-slate-950 text-slate-100 rounded-lg overflow-x-auto">
                    {clientSnippet}
                  </pre>
                </div>
              </>
            )}

            {/* Real Package.json Scripts Launcher (Touchable Features of ANY Repo) */}
            {scriptEntries.length > 0 && (
              <div className="p-4 border border-slate-200 dark:border-slate-800 rounded-xl space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <Terminal className="w-3.5 h-3.5 text-blue-600" />
                    Executable Repository Scripts (package.json)
                  </h3>
                  <button
                    type="button"
                    onClick={() => {
                      onOpenRepoFile('package.json');
                      setScreenTab('file');
                    }}
                    className="text-xs text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    View package.json live
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {scriptEntries.map(([name, cmd]) => (
                    <button
                      key={name}
                      type="button"
                      onClick={() => onRunTerminalCommand(`npm run ${name}`)}
                      className="px-3 py-2 text-left bg-slate-50 dark:bg-slate-950 hover:bg-blue-50 dark:hover:bg-blue-950/30 border border-slate-200 dark:border-slate-800 rounded-lg transition-colors group"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-mono font-semibold text-slate-900 dark:text-white group-hover:text-blue-600 dark:group-hover:text-blue-400">
                          npm run {name}
                        </span>
                        <Play className="w-3 h-3 text-slate-400 group-hover:text-blue-600 shrink-0" />
                      </div>
                      <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {cmd}
                      </p>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Real GitHub Workflows Quick Inspector */}
            {liveInfo && liveInfo.workflowFiles.length > 0 && (
              <div className="p-4 border border-slate-200 dark:border-slate-800 rounded-xl space-y-2.5">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                  Detected Repository Workflows ({liveInfo.workflowFiles.length})
                </h3>
                <div className="flex flex-wrap gap-2">
                  {liveInfo.workflowFiles.slice(0, 10).map((wf) => (
                    <button
                      key={wf.path}
                      type="button"
                      onClick={() => {
                        onOpenRepoFile(wf.path);
                        setScreenTab('file');
                      }}
                      className="px-2.5 py-1 text-xs font-mono text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 hover:border-blue-400 rounded-md transition-colors"
                    >
                      {wf.name}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {!isRouterRepo && scriptEntries.length === 0 && (
              <div className="p-5 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                    Interactive Sandbox Screen Ready
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Click any file in the strip above to inspect it live, read the README, run commands in the terminal, or launch an interactive HTML sandbox.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onCreateHtmlSandbox}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-800 hover:bg-blue-50 dark:hover:bg-blue-950/40 rounded-lg whitespace-nowrap shrink-0"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Launch HTML Sandbox
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Live Terminal Activity Feed Footer (shows latest running activity right inside the screen) */}
      {recentTerminalLines.length > 0 && (
        <div className="px-3.5 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-950 text-[11px] font-mono space-y-0.5">
          {recentTerminalLines.slice(-3).map((line) => (
            <div
              key={line.id}
              className={`truncate ${
                line.kind === 'cmd'
                  ? 'text-blue-400'
                  : line.kind === 'success'
                    ? 'text-emerald-400'
                    : line.kind === 'warn'
                      ? 'text-amber-300'
                      : line.kind === 'error'
                        ? 'text-red-400'
                        : 'text-slate-300'
              }`}
            >
              {line.text.split('\n')[0]}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
