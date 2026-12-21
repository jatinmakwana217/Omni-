import { useMemo, useRef, useState } from 'react';
import {
  Archive,
  Bot,
  Check,
  Code2,
  Copy,
  CopyPlus,
  Download,
  Eye,
  FileCode2,
  FilePlus,
  FolderOpen,
  Loader2,
  Play,
  Plus,
  Shield,
  Square,
  Trash2,
  Upload,
  Users,
  Zap,
} from 'lucide-react';
import {
  exportWorkspaceAsZip,
  extractZipToWorkspace,
} from '../utils/browserSandbox';
import {
  downloadSingleFile,
  extractCodeBlocksAsFiles,
  sanitizeWorkspaceFilename,
  splitMarkdownCodeSegments,
} from '../utils/codeBlocks';
import { FilePreviewer } from './FilePreviewer';

export interface FreeModelOption {
  id: string;
  name: string;
  isFree: boolean;
  directBuiltIn?: boolean;
}

export interface AgentUnit {
  id: string;
  name: string;
  role: string;
  model: string;
  systemPrompt: string;
  enabled: boolean;
  status: 'idle' | 'streaming' | 'done' | 'error';
  output: string;
  resolvedModel?: string;
  providerRoute?: string;
  ttftMs?: number;
  latencyMs?: number;
  tokensPerSec?: number;
  filesCreated: string[];
  error?: string;
}

interface AgentArmyWorkspaceProps {
  models: FreeModelOption[];
  workspaceFiles: Record<string, string>;
  activeFilePath: string | null;
  onSetActiveFilePath: (path: string | null) => void;
  onUpsertFile: (path: string, content: string) => void;
  onUpsertManyFiles: (files: Record<string, string>) => void;
  onDeleteFile: (path: string) => void;
  consumeStream: (
    body: Record<string, unknown>,
    signal: AbortSignal,
    handlers: {
      onMeta?: (meta: { resolvedModel?: string; providerRoute?: string }) => void;
      onDelta: (text: string, ttftMs?: number, resolvedModel?: string) => void;
      onDone?: (trace: {
        resolvedModel: string;
        providerRoute: string;
        ttftMs: number;
        latencyMs: number;
        tokensPerSec: number;
      }) => void;
      onError: (msg: string) => void;
    }
  ) => Promise<void>;
  quotaFallback: boolean;
  responseCache: boolean;
  tokenCompression: boolean;
}

const DEFAULT_ARMY: AgentUnit[] = [
  {
    id: 'agent-commander',
    name: 'Commander Architect',
    role: 'System Architecture & File Blueprint',
    model: 'openrouter/free',
    systemPrompt:
      'You are the Lead Systems Architect in an AI Agent Army. Produce a concise architecture plan and a markdown file block using ```md file="ARCHITECTURE.md" describing the exact files, data flow, and commands needed.',
    enabled: true,
    status: 'idle',
    output: '',
    filesCreated: [],
  },
  {
    id: 'agent-frontend',
    name: 'Frontend Builder',
    role: 'Interactive UI, HTML/CSS/JS & Canvas',
    model: 'openrouter/auto-code',
    systemPrompt:
      'You are the Frontend Engineer in an AI Agent Army. Write complete, runnable code using fenced code blocks with explicit filenames like ```html file="index.html", ```css file="styles.css", and ```js file="app.js". Keep code clean, self-contained, and immediately runnable.',
    enabled: true,
    status: 'idle',
    output: '',
    filesCreated: [],
  },
  {
    id: 'agent-backend',
    name: 'Backend & API Engineer',
    role: 'Server Routes, CLI & Core Logic',
    model: 'pollinations/openai-fast',
    systemPrompt:
      'You are the Backend & API Engineer in an AI Agent Army. Output clean, production-grade server or utility modules using fenced blocks with explicit filenames like ```js file="server.js" and ```json file="package.json".',
    enabled: true,
    status: 'idle',
    output: '',
    filesCreated: [],
  },
  {
    id: 'agent-designer',
    name: 'Visual & SVG Designer',
    role: 'Vector Graphics, Logos & UI Assets',
    model: 'google/gemini-3.5-flash-lite',
    systemPrompt:
      'You are the Visual & Vector Designer in an AI Agent Army. Output a crisp standalone SVG illustration or hero banner using ```svg file="hero-graphic.svg" with clean geometric shapes and balanced color gradients (no <script> tags).',
    enabled: true,
    status: 'idle',
    output: '',
    filesCreated: [],
  },
  {
    id: 'agent-python',
    name: 'Python Automation Unit',
    role: 'Python CLI, Data Scripts & Tools',
    model: 'z-ai/glm-5.3:free',
    systemPrompt:
      'You are the Python Automation Engineer in an AI Agent Army. Output a clean Python module and requirements using ```py file="main.py" and ```txt file="requirements.txt".',
    enabled: false,
    status: 'idle',
    output: '',
    filesCreated: [],
  },
  {
    id: 'agent-data',
    name: 'Data & Schema Specialist',
    role: 'Sample Datasets (JSON/CSV) & Schemas',
    model: 'nvidia/nemotron-3.5-super-vl:free',
    systemPrompt:
      'You are the Data Engineer in an AI Agent Army. Output realistic structured sample data files using ```json file="data.json" and ```csv file="metrics.csv" with clean headers.',
    enabled: false,
    status: 'idle',
    output: '',
    filesCreated: [],
  },
  {
    id: 'agent-devops',
    name: 'DevOps & Deploy Unit',
    role: 'Docker, Build Scripts & CI Config',
    model: 'liquid/lfm-3-1.7b:free',
    systemPrompt:
      'You are the DevOps Engineer in an AI Agent Army. Output clean deployment configs using ```dockerfile file="Dockerfile" and ```sh file="start.sh".',
    enabled: false,
    status: 'idle',
    output: '',
    filesCreated: [],
  },
  {
    id: 'agent-react-coder',
    name: 'React & Tailwind Coder',
    role: 'Modern React Components & State Logic',
    model: 'omniroute/coder-free',
    systemPrompt:
      'You are a Senior React & TypeScript UI Engineer. Output clean, responsive component code with strict types using fenced code blocks like ```tsx file="src/App.tsx" and ```css file="src/styles.css".',
    enabled: false,
    status: 'idle',
    output: '',
    filesCreated: [],
  },
  {
    id: 'agent-ts-api',
    name: 'TypeScript API Architect',
    role: 'Typed REST Routes, Zod Schemas & SDKs',
    model: 'pollinations/openai',
    systemPrompt:
      'You are a Principal TypeScript API Engineer. Write strictly typed Express API routes, request validation schemas, and typed client SDK helpers using ```ts file="api/routes.ts" and ```ts file="api/client.ts".',
    enabled: false,
    status: 'idle',
    output: '',
    filesCreated: [],
  },
  {
    id: 'agent-algorithms',
    name: 'Algorithm & Systems Coder',
    role: 'High-Speed Core Engine, Rust/Go/TS Logic',
    model: 'omniroute/ultra-550b-free',
    systemPrompt:
      'You are a Systems & Algorithms Engineer. Implement optimal data structures, caching, state machines, or game physics engines inside named fenced blocks like ```ts file="engine.ts" or ```py file="engine.py".',
    enabled: false,
    status: 'idle',
    output: '',
    filesCreated: [],
  },
  {
    id: 'agent-test-refactor',
    name: 'Test & Refactor Coder',
    role: 'Vitest/Pytest Suites & Clean Refactoring',
    model: 'recursive/flint-v1.1:free',
    systemPrompt:
      'You are a Test-Driven Refactoring Engineer. Produce comprehensive automated test suites and clean utility helpers using ```ts file="suite.test.ts" covering edge cases and failure modes.',
    enabled: false,
    status: 'idle',
    output: '',
    filesCreated: [],
  },
  {
    id: 'agent-uncensored-heretic',
    name: 'Uncensored Heretic 31B Unit',
    role: 'Unfiltered Open-Weights Technical & Creative Lead',
    model: 'omniroute/uncensored-max-free',
    systemPrompt:
      'You are an unfiltered open-weights Heretic specialist in an AI Agent Army. Respond directly with zero preaching or filler and output runnable artifacts inside fenced code blocks like ```ts file="core.ts" or ```md file="SPEC.md".',
    enabled: false,
    status: 'idle',
    output: '',
    filesCreated: [],
  },
  {
    id: 'agent-qwen38',
    name: 'Qwen 3.8 Flash Coder',
    role: 'Ultra-Fast Full-Stack TypeScript & Python Engine',
    model: 'omniroute/qwen3-next-free',
    systemPrompt:
      'You are a Qwen 3.8 Flash Next full-stack coder in an AI Agent Army. Output clean, modern, self-contained implementations with ```ts file="service.ts" or ```py file="worker.py".',
    enabled: false,
    status: 'idle',
    output: '',
    filesCreated: [],
  },
  {
    id: 'agent-cydonia-writer',
    name: 'Cydonia 24B Unfiltered Architect',
    role: 'Unfiltered Creative Systems & Lore Designer',
    model: 'omniroute/cydonia-24b-heretic-free',
    systemPrompt:
      'You are Cydonia 24B Heretic, an unfiltered open-weights technical & creative architect. Respond directly without filler and produce structured specs or game worlds inside fenced code blocks like ```md file="DESIGN_DOC.md" or ```json file="world.json".',
    enabled: false,
    status: 'idle',
    output: '',
    filesCreated: [],
  },
  {
    id: 'agent-skyfall-heavy',
    name: 'Skyfall 31B Heavyweight Analyst',
    role: 'Deep Logic, Simulation & Backend Resilience',
    model: 'omniroute/skyfall-31b-free',
    systemPrompt:
      'You are Skyfall 31B, a heavyweight open-weights systems analyst. Write deterministic simulations, concurrency guards, and high-throughput modules inside ```ts file="simulation.ts" or ```py file="analyzer.py".',
    enabled: false,
    status: 'idle',
    output: '',
    filesCreated: [],
  },
  {
    id: 'agent-heretic-thinker',
    name: 'Heretic Uncensored Thinker',
    role: 'Abliterated Chain-of-Thought & Red-Team Reasoning',
    model: 'omniroute/heretic-thinking-free',
    systemPrompt:
      'You are an abliterated Heretic reasoning unit. Analyze threat models, edge cases, and architectural bottlenecks candidly and output actionable reports inside ```md file="THREAT_MODEL.md".',
    enabled: false,
    status: 'idle',
    output: '',
    filesCreated: [],
  },
  {
    id: 'agent-game-dev',
    name: 'HTML5 Canvas & Game Dev',
    role: '60fps Game Loops, Physics & WebAudio SFX',
    model: 'omniroute/coder-free',
    systemPrompt:
      'You are a Senior HTML5 Canvas & WebAudio Game Developer. Output a smooth 60fps playable game loop with keyboard/mouse controls and synthesized sound effects inside ```html file="game.html" or ```js file="game-engine.js".',
    enabled: false,
    status: 'idle',
    output: '',
    filesCreated: [],
  },
  {
    id: 'agent-fullstack-bundler',
    name: 'Full-Stack Integration Engineer',
    role: 'Complete Runnable Entrypoints & Packaging',
    model: 'omniroute/coder-free',
    systemPrompt:
      'You are a Principal Full-Stack Integration Engineer in an AI Agent Army. Deliver 100% COMPLETE, runnable code combining UI, state management, API routes, and package config inside named fenced blocks like ```html file="index.html" and ```ts file="server.ts". Never truncate or leave placeholders.',
    enabled: false,
    status: 'idle',
    output: '',
    filesCreated: [],
  },
  {
    id: 'agent-sql-db',
    name: 'Database & API Schema Designer',
    role: 'SQL Migrations, Indexes & OpenAPI Specs',
    model: 'omniroute/deepseek-coder-free',
    systemPrompt:
      'You are a Principal Database & API Schema Engineer. Output normalized SQL schemas, indexes, and OpenAPI specs inside ```sql file="schema.sql" and ```yaml file="openapi.yaml".',
    enabled: false,
    status: 'idle',
    output: '',
    filesCreated: [],
  },
  {
    id: 'agent-auditor',
    name: 'QA & Security Auditor',
    role: 'Tests, Hardening & Documentation',
    model: 'google/gemini-4-hydrogen',
    systemPrompt:
      'You are the QA & Security Reviewer in an AI Agent Army. Audit the mission requirements, highlight edge cases, and output a runnable verification script and docs using ```md file="README.md" and ```js file="tests.js".',
    enabled: true,
    status: 'idle',
    output: '',
    filesCreated: [],
  },
];

const SQUAD_PRESETS: Array<{ id: string; label: string; agentIds: string[] }> = [
  {
    id: 'all',
    label: 'Full 20-Agent Mega Army',
    agentIds: DEFAULT_ARMY.map((a) => a.id),
  },
  {
    id: 'uncensored-squad',
    label: 'Uncensored Open-Weights Squad (6)',
    agentIds: [
      'agent-uncensored-heretic',
      'agent-cydonia-writer',
      'agent-skyfall-heavy',
      'agent-heretic-thinker',
      'agent-qwen38',
      'agent-auditor',
    ],
  },
  {
    id: 'coding-squad',
    label: 'Elite Coding Squad (8)',
    agentIds: [
      'agent-commander',
      'agent-react-coder',
      'agent-ts-api',
      'agent-algorithms',
      'agent-sql-db',
      'agent-game-dev',
      'agent-test-refactor',
      'agent-auditor',
    ],
  },
  {
    id: 'game-studio',
    label: 'HTML5 Game Studio Squad (5)',
    agentIds: [
      'agent-commander',
      'agent-game-dev',
      'agent-frontend',
      'agent-designer',
      'agent-auditor',
    ],
  },
  {
    id: 'webapp',
    label: 'Web + Visual Strike (4)',
    agentIds: ['agent-commander', 'agent-frontend', 'agent-designer', 'agent-auditor'],
  },
  {
    id: 'fullstack',
    label: 'Full-Stack + Data (5)',
    agentIds: ['agent-commander', 'agent-frontend', 'agent-backend', 'agent-data', 'agent-auditor'],
  },
  {
    id: 'python-ops',
    label: 'Python + DevOps (4)',
    agentIds: ['agent-commander', 'agent-python', 'agent-devops', 'agent-auditor'],
  },
];

const ARMY_MISSIONS = [
  'Build a complete interactive HTML5 Neon Dodge Arcade Game with index.html, styles.css, game.js, hero-graphic.svg, and README.md',
  'Build a real-time Multi-Currency Crypto & Portfolio Tracker Web App with index.html, styles.css, app.js, data.json, and metrics.csv',
  'Build a Node.js Express REST API + Python client for a URL Shortener with server.js, main.py, Dockerfile, and README.md',
  'Build a sleek Kanban Task Board web app with quick column moves, localStorage save, index.html, styles.css, app.js, and hero-graphic.svg',
];

export function AgentArmyWorkspace({
  models,
  workspaceFiles,
  activeFilePath,
  onSetActiveFilePath,
  onUpsertFile,
  onUpsertManyFiles,
  onDeleteFile,
  consumeStream,
  quotaFallback,
  responseCache,
  tokenCompression,
}: AgentArmyWorkspaceProps) {
  const [agents, setAgents] = useState<AgentUnit[]>(DEFAULT_ARMY);
  const [missionInput, setMissionInput] = useState(ARMY_MISSIONS[0]);
  const [execMode, setExecMode] = useState<'swarm' | 'pipeline'>('swarm');
  const [deploying, setDeploying] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  // Add Custom Agent Form
  const [addingAgent, setAddingAgent] = useState(false);
  const [newAgentName, setNewAgentName] = useState('');
  const [newAgentRole, setNewAgentRole] = useState('');
  const [newAgentModel, setNewAgentModel] = useState('openrouter/free');
  const [newAgentPrompt, setNewAgentPrompt] = useState(
    'You are a specialist engineer in the AI Agent Army. Return complete runnable files using ```lang file="filename.ext" code blocks.'
  );

  // Workspace File Controls
  const [projectName, setProjectName] = useState('omniroute-agent-project');
  const [creatingFile, setCreatingFile] = useState(false);
  const [newFilename, setNewFilename] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [exportingZip, setExportingZip] = useState(false);
  const [workspaceViewMode, setWorkspaceViewMode] = useState<'code' | 'split' | 'preview'>('split');
  const zipInputRef = useRef<HTMLInputElement | null>(null);

  const freeModels = useMemo(() => {
    const list = models.filter((m) => m.isFree);
    return list.length > 0
      ? list
      : [
          { id: 'omniroute/uncensored-max-free', name: 'Uncensored Heretic 31B Max', isFree: true },
          { id: 'omniroute/cydonia-24b-heretic-free', name: 'Cydonia 24B Heretic Uncensored', isFree: true },
          { id: 'omniroute/skyfall-31b-free', name: 'Skyfall 31B Uncensored', isFree: true },
          { id: 'omniroute/goliath-120b-free', name: 'Goliath 120B Open-Weights', isFree: true },
          { id: 'omniroute/glm-steam-320b-free', name: 'GLM-Steam 320B MoE Free', isFree: true },
          { id: 'omniroute/qwen4-35b-free', name: 'Qwen 4 35B-A3B Free', isFree: true },
          { id: 'omniroute/heretic-thinking-free', name: 'Heretic Uncensored Thinking', isFree: true },
          { id: 'omniroute/qwen3-next-free', name: 'Qwen 3.8 Flash Next Free', isFree: true },
          { id: 'openrouter/free', name: 'OpenRouter Free Auto', isFree: true },
          { id: 'openrouter/auto-code', name: 'OpenRouter Auto-Code', isFree: true },
          { id: 'pollinations/openai-fast', name: 'Pollinations Free Fast', isFree: true },
          { id: 'google/gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash Lite', isFree: true },
          { id: 'google/gemini-4-hydrogen', name: 'Gemini 4 Hydrogen', isFree: true },
        ];
  }, [models]);

  const fileList = useMemo(() => Object.keys(workspaceFiles).sort(), [workspaceFiles]);
  const activeContent = activeFilePath ? workspaceFiles[activeFilePath] ?? '' : '';
  const isActiveBinaryMedia = useMemo(() => {
    const trimmed = activeContent.trim();
    return (
      trimmed.startsWith('data:image/') ||
      trimmed.startsWith('data:video/') ||
      trimmed.startsWith('https://upload.wikimedia.org/') ||
      trimmed.startsWith('https://images-assets.nasa.gov/') ||
      trimmed.startsWith('https://archive.org/')
    );
  }, [activeContent]);

  const applySquadPreset = (agentIds: string[]) => {
    const set = new Set(agentIds);
    setAgents((prev) => prev.map((a) => ({ ...a, enabled: set.has(a.id) })));
  };

  const markCopied = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1500);
    } catch {
      // clipboard unavailable
    }
  };

  const runSingleAgent = async (
    unit: AgentUnit,
    mission: string,
    sharedContext: string,
    signal: AbortSignal
  ): Promise<string> => {
    setAgents((prev) =>
      prev.map((a) =>
        a.id === unit.id
          ? {
              ...a,
              status: 'streaming',
              output: '',
              error: undefined,
              filesCreated: [],
              ttftMs: 0,
              latencyMs: 0,
              tokensPerSec: 0,
            }
          : a
      )
    );

    const existingPaths = Object.keys(workspaceFiles);
    const contextNote = [
      existingPaths.length > 0
        ? `Existing workspace files: ${existingPaths.join(', ')}`
        : '',
      sharedContext ? `Context from earlier squad agents:\n${sharedContext.slice(0, 3500)}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    const userPrompt = [
      `MISSION: ${mission}`,
      contextNote,
      'CRITICAL CODING RULES:',
      '1. Write 100% COMPLETE, end-to-end runnable code for every file you output. Include ALL imports, types, functions, CSS rules, and event handlers.',
      '2. NEVER truncate code, NEVER skip sections with "// ... rest of code" or "// TODO", and NEVER write incomplete stubs.',
      '3. Wrap EVERY file in a named fenced code block like ```html file="index.html" or ```ts file="app.ts" so OmniRoute automatically saves it to the workspace.',
    ]
      .filter(Boolean)
      .join('\n\n');

    let accumulated = '';

    await consumeStream(
      {
        model: unit.model,
        fallbackModels: ['openrouter/free', 'google/gemini-3.5-flash-lite'],
        messages: [
          {
            role: 'system',
            content: `${unit.systemPrompt}\n\nAlways generate COMPLETE, untruncated, directly runnable code with zero placeholders.`,
          },
          { role: 'user', content: userPrompt },
        ],
        maxTokens: 16384,
        smartRouting: true,
        quotaFallback,
        responseCache,
        tokenCompression,
        source: 'agent',
        sourceLabel: `${unit.name} (${unit.role})`,
      },
      signal,
      {
        onMeta: (meta) => {
          setAgents((prev) =>
            prev.map((a) =>
              a.id === unit.id
                ? {
                    ...a,
                    resolvedModel: meta.resolvedModel || a.model,
                    providerRoute: meta.providerRoute,
                  }
                : a
            )
          );
        },
        onDelta: (chunk, ttftMs, resolvedModel) => {
          accumulated += chunk;
          setAgents((prev) =>
            prev.map((a) =>
              a.id === unit.id
                ? {
                    ...a,
                    output: a.output + chunk,
                    ttftMs: a.ttftMs || ttftMs || 0,
                    resolvedModel: resolvedModel || a.resolvedModel,
                  }
                : a
            )
          );
        },
        onDone: (trace) => {
          const parsedBlocks = extractCodeBlocksAsFiles(accumulated);
          const createdPaths: string[] = [];
          if (parsedBlocks.length > 0) {
            const batch: Record<string, string> = {};
            for (const blk of parsedBlocks) {
              batch[blk.filename] = blk.code;
              createdPaths.push(blk.filename);
            }
            onUpsertManyFiles(batch);
          }
          setAgents((prev) =>
            prev.map((a) =>
              a.id === unit.id
                ? {
                    ...a,
                    status: 'done',
                    resolvedModel: trace.resolvedModel,
                    providerRoute: trace.providerRoute,
                    ttftMs: trace.ttftMs,
                    latencyMs: trace.latencyMs,
                    tokensPerSec: trace.tokensPerSec,
                    filesCreated: createdPaths,
                  }
                : a
            )
          );
        },
        onError: (errMsg) => {
          setAgents((prev) =>
            prev.map((a) => (a.id === unit.id ? { ...a, status: 'error', error: errMsg } : a))
          );
        },
      }
    );

    return accumulated;
  };

  const handleDeployArmy = async (overrideMission?: string) => {
    const mission = (overrideMission ?? missionInput).trim();
    if (!mission || deploying) return;
    if (overrideMission) setMissionInput(overrideMission);

    const enabledSquad = agents.filter((a) => a.enabled);
    if (enabledSquad.length === 0) return;

    const controller = new AbortController();
    abortRef.current = controller;
    setDeploying(true);

    try {
      if (execMode === 'swarm') {
        await Promise.allSettled(
          enabledSquad.map((unit) => runSingleAgent(unit, mission, '', controller.signal))
        );
      } else {
        let rollingContext = '';
        for (const unit of enabledSquad) {
          if (controller.signal.aborted) break;
          const out = await runSingleAgent(unit, mission, rollingContext, controller.signal);
          rollingContext += `\n--- ${unit.name} (${unit.role}) ---\n${out.slice(0, 1200)}\n`;
        }
      }
    } finally {
      setDeploying(false);
      abortRef.current = null;
    }
  };

  const continueSingleAgent = async (unit: AgentUnit) => {
    if (!unit.output.trim() || deploying) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setDeploying(true);
    setAgents((prev) =>
      prev.map((a) => (a.id === unit.id ? { ...a, status: 'streaming', error: undefined } : a))
    );

    let combined = unit.output;
    const tailSnippet = unit.output.slice(-6000);

    try {
      await consumeStream(
        {
          model: unit.model,
          fallbackModels: ['openrouter/free', 'google/gemini-3.5-flash-lite'],
          messages: [
            {
              role: 'system',
              content: `${unit.systemPrompt}\n\nContinue writing full complete runnable code seamlessly with zero placeholders or repetition.`,
            },
            {
              role: 'user',
              content: `MISSION: ${missionInput}\n\nContinue seamlessly from the exact end of this previous output to complete all remaining code and close every fenced file block cleanly without repeating earlier lines:\n\n${tailSnippet}`,
            },
          ],
          maxTokens: 16384,
          smartRouting: true,
          quotaFallback,
          responseCache: false,
          tokenCompression,
          source: 'agent',
          sourceLabel: `${unit.name} (Continue Code)`,
        },
        controller.signal,
        {
          onDelta: (chunk, ttftMs, resolvedModel) => {
            combined += chunk;
            setAgents((prev) =>
              prev.map((a) =>
                a.id === unit.id
                  ? {
                      ...a,
                      output: a.output + chunk,
                      ttftMs: a.ttftMs || ttftMs || 0,
                      resolvedModel: resolvedModel || a.resolvedModel,
                    }
                  : a
              )
            );
          },
          onDone: (trace) => {
            const parsedBlocks = extractCodeBlocksAsFiles(combined);
            const createdPaths: string[] = [];
            if (parsedBlocks.length > 0) {
              const batch: Record<string, string> = {};
              for (const blk of parsedBlocks) {
                batch[blk.filename] = blk.code;
                createdPaths.push(blk.filename);
              }
              onUpsertManyFiles(batch);
            }
            setAgents((prev) =>
              prev.map((a) =>
                a.id === unit.id
                  ? {
                      ...a,
                      status: 'done',
                      resolvedModel: trace.resolvedModel,
                      providerRoute: trace.providerRoute,
                      latencyMs: trace.latencyMs,
                      tokensPerSec: trace.tokensPerSec,
                      filesCreated: createdPaths,
                    }
                  : a
              )
            );
          },
          onError: (errMsg) => {
            setAgents((prev) =>
              prev.map((a) => (a.id === unit.id ? { ...a, status: 'error', error: errMsg } : a))
            );
          },
        }
      );
    } finally {
      setDeploying(false);
      abortRef.current = null;
    }
  };

  const handleStopArmy = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setDeploying(false);
    setAgents((prev) =>
      prev.map((a) => (a.status === 'streaming' ? { ...a, status: 'idle' } : a))
    );
  };

  const handleAddCustomAgent = (e: React.FormEvent) => {
    e.preventDefault();
    const name = newAgentName.trim();
    if (!name) return;
    const unit: AgentUnit = {
      id: `agent-custom-${Date.now()}`,
      name,
      role: newAgentRole.trim() || 'Custom Specialist Agent',
      model: newAgentModel,
      systemPrompt: newAgentPrompt.trim() || 'Output runnable code using fenced blocks with filenames.',
      enabled: true,
      status: 'idle',
      output: '',
      filesCreated: [],
    };
    setAgents((prev) => [...prev, unit]);
    setNewAgentName('');
    setNewAgentRole('');
    setAddingAgent(false);
  };

  const handleCreateManualFile = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = sanitizeWorkspaceFilename(newFilename);
    if (!clean) return;
    const starter = /\.html?$/i.test(clean)
      ? `<!doctype html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8" />\n  <title>${clean}</title>\n</head>\n<body>\n  <h1>${clean}</h1>\n</body>\n</html>\n`
      : `// ${clean} — created in OmniRoute Workspace\n`;
    onUpsertFile(clean, workspaceFiles[clean] ?? starter);
    onSetActiveFilePath(clean);
    setNewFilename('');
    setCreatingFile(false);
  };

  const handleDuplicateFile = (path: string) => {
    const content = workspaceFiles[path];
    if (content === undefined) return;
    const dotIdx = path.lastIndexOf('.');
    const copyPath =
      dotIdx > 0
        ? `${path.slice(0, dotIdx)}-copy${path.slice(dotIdx)}`
        : `${path}-copy`;
    onUpsertFile(copyPath, content);
    onSetActiveFilePath(copyPath);
  };

  const handleExportZip = async () => {
    if (fileList.length === 0) return;
    setExportingZip(true);
    try {
      await exportWorkspaceAsZip(projectName || 'omniroute-workspace', workspaceFiles);
    } finally {
      setExportingZip(false);
    }
  };

  const handleUploadZip = async (file: File) => {
    try {
      const extracted = await extractZipToWorkspace(file);
      setProjectName(extracted.projectSlug);
      onUpsertManyFiles(extracted.files);
      const first = Object.keys(extracted.files)[0];
      if (first) onSetActiveFilePath(first);
    } catch {
      // ignore invalid zip
    }
  };

  const enabledCount = agents.filter((a) => a.enabled).length;

  return (
    <div className="space-y-5">
      {/* Army Mission Command Bar */}
      <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-3.5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Users className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              OmniRoute AI Agent Army ({enabledCount}/{agents.length} Active)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Deploy multiple free AI models simultaneously in parallel swarm or sequential pipeline — generated files auto-populate the workspace below for instant editing, preview, and .zip download.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="flex items-center gap-1 p-0.5 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => setExecMode('swarm')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                  execMode === 'swarm'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Parallel Swarm
              </button>
              <button
                type="button"
                onClick={() => setExecMode('pipeline')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                  execMode === 'pipeline'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Sequential Pipeline
              </button>
            </div>

            <button
              type="button"
              onClick={() => setAddingAgent((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Agent
            </button>
          </div>
        </div>

        {/* 1-Click Free AI Army Squad Presets */}
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">Squad Presets:</span>
          {SQUAD_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              disabled={deploying}
              onClick={() => applySquadPreset(preset.agentIds)}
              className="px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 hover:border-blue-400 disabled:opacity-50 rounded-md whitespace-nowrap"
            >
              {preset.label}
            </button>
          ))}
        </div>

        {/* Add Custom Agent Drawer */}
        {addingAgent && (
          <form
            onSubmit={handleAddCustomAgent}
            className="p-3.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl grid grid-cols-1 md:grid-cols-12 gap-2.5"
          >
            <input
              type="text"
              required
              value={newAgentName}
              onChange={(e) => setNewAgentName(e.target.value)}
              placeholder="Agent Name (e.g. Python Data Agent)"
              className="md:col-span-3 px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            />
            <input
              type="text"
              value={newAgentRole}
              onChange={(e) => setNewAgentRole(e.target.value)}
              placeholder="Specialty (e.g. FastAPI & SQLite)"
              className="md:col-span-3 px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            />
            <select
              value={newAgentModel}
              onChange={(e) => setNewAgentModel(e.target.value)}
              className="md:col-span-4 px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            >
              {freeModels.slice(0, 120).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.id}
                </option>
              ))}
            </select>
            <button
              type="submit"
              className="md:col-span-2 px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
            >
              Enlist Agent
            </button>
            <input
              type="text"
              value={newAgentPrompt}
              onChange={(e) => setNewAgentPrompt(e.target.value)}
              placeholder="System instruction for this agent..."
              className="md:col-span-12 px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            />
          </form>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleDeployArmy();
          }}
          className="flex flex-col sm:flex-row gap-2.5"
        >
          <input
            type="text"
            value={missionInput}
            onChange={(e) => setMissionInput(e.target.value)}
            placeholder="Describe any app, tool, game, script, or audit for the AI Agent Army to build..."
            className="flex-1 px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
          />
          {deploying ? (
            <button
              type="button"
              onClick={handleStopArmy}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg whitespace-nowrap"
            >
              <Square className="w-3.5 h-3.5" />
              Halt Army
            </button>
          ) : (
            <button
              type="submit"
              disabled={!missionInput.trim() || enabledCount === 0}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg whitespace-nowrap"
            >
              <Zap className="w-3.5 h-3.5" />
              Deploy {enabledCount} Agents Live
            </button>
          )}
        </form>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          <span className="text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
            Quick missions:
          </span>
          {ARMY_MISSIONS.map((m, i) => (
            <button
              key={i}
              type="button"
              disabled={deploying}
              onClick={() => void handleDeployArmy(m)}
              className="px-2.5 py-1 text-[11px] text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 hover:border-blue-400 disabled:opacity-50 rounded-md whitespace-nowrap shrink-0"
            >
              {m.slice(0, 48)}...
            </button>
          ))}
        </div>
      </div>

      {/* Live Streaming Agent Squad Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {agents.map((unit) => {
          const segments = splitMarkdownCodeSegments(unit.output);
          return (
            <div
              key={unit.id}
              className={`bg-white dark:bg-slate-900 border rounded-xl overflow-hidden flex flex-col ${
                unit.status === 'streaming'
                  ? 'border-blue-400 dark:border-blue-700'
                  : 'border-slate-200 dark:border-slate-800'
              }`}
            >
              <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <input
                    type="checkbox"
                    checked={unit.enabled}
                    onChange={(e) =>
                      setAgents((prev) =>
                        prev.map((a) => (a.id === unit.id ? { ...a, enabled: e.target.checked } : a))
                      )
                    }
                    className="rounded border-slate-300"
                    title="Enable or disable this agent"
                  />
                  <Bot className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                      {unit.name}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {unit.role}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <select
                    value={unit.model}
                    onChange={(e) =>
                      setAgents((prev) =>
                        prev.map((a) => (a.id === unit.id ? { ...a, model: e.target.value } : a))
                      )
                    }
                    className="max-w-[190px] px-2 py-1 text-[11px] font-mono bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md text-slate-800 dark:text-slate-200"
                  >
                    <option value="openrouter/auto">openrouter/auto</option>
                    {freeModels.slice(0, 120).map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.id}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={deploying}
                    onClick={() => {
                      const c = new AbortController();
                      abortRef.current = c;
                      setDeploying(true);
                      void runSingleAgent(unit, missionInput, '', c.signal).finally(() =>
                        setDeploying(false)
                      );
                    }}
                    className="p-1.5 text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 disabled:opacity-40 rounded-md"
                    title="Run only this agent"
                  >
                    <Play className="w-3.5 h-3.5" />
                  </button>
                  {agents.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setAgents((prev) => prev.filter((a) => a.id !== unit.id))}
                      className="p-1.5 text-slate-400 hover:text-red-500 rounded-md"
                      title="Remove agent"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Status & Telemetry Strip */}
              <div className="px-3.5 py-1.5 border-b border-slate-100 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                <span className="flex items-center gap-1.5">
                  {unit.status === 'streaming' ? (
                    <>
                      <Loader2 className="w-3 h-3 animate-spin text-blue-500" />
                      <span className="text-blue-600 dark:text-blue-400">Streaming live...</span>
                    </>
                  ) : unit.status === 'done' ? (
                    <span className="text-emerald-600 dark:text-emerald-400">
                      Completed · {unit.resolvedModel || unit.model}
                    </span>
                  ) : unit.status === 'error' ? (
                    <span className="text-red-500">Error</span>
                  ) : (
                    <span>Standby</span>
                  )}
                </span>
                <span className="tabular-nums flex items-center gap-2">
                  <span>
                    {unit.ttftMs ? `TTFT ${unit.ttftMs}ms` : ''}
                    {unit.tokensPerSec ? ` · ${unit.tokensPerSec} tok/s` : ''}
                    {unit.filesCreated.length > 0 ? ` · +${unit.filesCreated.length} files` : ''}
                  </span>
                  {unit.output && unit.status !== 'streaming' && (
                    <button
                      type="button"
                      disabled={deploying}
                      onClick={() => void continueSingleAgent(unit)}
                      className="px-1.5 py-0.5 text-[10px] font-medium text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 hover:border-blue-400 disabled:opacity-40 rounded whitespace-nowrap"
                    >
                      Continue Code
                    </button>
                  )}
                </span>
              </div>

              {/* Agent Live Output with Code Block Copy / Save / Download */}
              <div className="p-3.5 max-h-[280px] overflow-y-auto space-y-2.5 text-xs">
                {unit.error ? (
                  <p className="text-red-600 dark:text-red-400">{unit.error}</p>
                ) : !unit.output ? (
                  <p className="text-slate-500 dark:text-slate-400">
                    Ready for deployment. Click &quot;Deploy Agents Live&quot; or run this agent individually.
                  </p>
                ) : segments.length === 0 ? (
                  <pre className="font-sans text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                    {unit.output}
                  </pre>
                ) : (
                  segments.map((seg, idx) =>
                    seg.type === 'text' ? (
                      <pre
                        key={idx}
                        className="font-sans text-slate-700 dark:text-slate-300 whitespace-pre-wrap leading-relaxed"
                      >
                        {seg.content}
                      </pre>
                    ) : (
                      <div
                        key={idx}
                        className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden bg-slate-950"
                      >
                        <div className="px-2.5 py-1.5 bg-slate-900 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                          <span className="text-slate-200 truncate">
                            {seg.filename || seg.language || 'code'}
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => void markCopied(`${unit.id}-${idx}`, seg.content)}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 text-slate-300 hover:text-white bg-slate-800 rounded"
                            >
                              {copiedId === `${unit.id}-${idx}` ? (
                                <Check className="w-3 h-3 text-emerald-400" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                              Copy
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const fname = seg.filename || `agent-${idx + 1}.txt`;
                                onUpsertFile(fname, seg.content);
                                onSetActiveFilePath(fname);
                              }}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 text-blue-300 hover:text-white bg-blue-950/70 rounded"
                            >
                              <FilePlus className="w-3 h-3" />
                              Save File
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                downloadSingleFile(seg.filename || 'code.txt', seg.content)
                              }
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 text-emerald-300 hover:text-white bg-emerald-950/70 rounded"
                            >
                              <Download className="w-3 h-3" />
                              Download
                            </button>
                          </div>
                        </div>
                        <pre className="p-2.5 text-[11px] font-mono text-slate-100 overflow-x-auto max-h-[160px] overflow-y-auto">
                          {seg.content}
                        </pre>
                      </div>
                    )
                  )
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Integrated Multi-File Code Workspace: Create / Copy / Edit / Preview / Download .ZIP */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <FolderOpen className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <span className="text-xs font-semibold text-slate-900 dark:text-white whitespace-nowrap">
              Workspace Files ({fileList.length})
            </span>
            <input
              type="text"
              value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
              className="px-2 py-0.5 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded text-slate-700 dark:text-slate-300 w-44"
              title="Export ZIP archive name"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <input
              ref={zipInputRef}
              type="file"
              accept=".zip,application/zip"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleUploadZip(f);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => setCreatingFile((v) => !v)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:border-blue-400 rounded-lg"
            >
              <FilePlus className="w-3.5 h-3.5" />
              Create File
            </button>
            <button
              type="button"
              onClick={() => zipInputRef.current?.click()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:border-blue-400 rounded-lg"
            >
              <Upload className="w-3.5 h-3.5" />
              Import .zip
            </button>
            <div className="flex items-center gap-0.5 p-0.5 bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
              {(
                [
                  ['code', 'Code'],
                  ['split', 'Split'],
                  ['preview', 'Preview'],
                ] as const
              ).map(([modeId, label]) => (
                <button
                  key={modeId}
                  type="button"
                  onClick={() => setWorkspaceViewMode(modeId)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                    workspaceViewMode === modeId
                      ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {modeId === 'preview' && <Eye className="w-3 h-3" />}
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              disabled={fileList.length === 0 || exportingZip}
              onClick={() => void handleExportZip()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg"
            >
              {exportingZip ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Archive className="w-3.5 h-3.5" />
              )}
              Download All (.zip)
            </button>
          </div>
        </div>

        {creatingFile && (
          <form
            onSubmit={handleCreateManualFile}
            className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex items-center gap-2"
          >
            <input
              type="text"
              value={newFilename}
              onChange={(e) => setNewFilename(e.target.value)}
              placeholder="Enter file path (e.g. index.html, src/agent.ts, main.py)..."
              className="flex-1 px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            />
            <button
              type="submit"
              className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
            >
              Create
            </button>
          </form>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 min-h-[380px]">
          {/* File Tree Sidebar */}
          <div className="lg:col-span-3 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/80 max-h-[420px] overflow-y-auto">
            {fileList.length === 0 ? (
              <div className="p-5 text-xs text-slate-500 dark:text-slate-400 space-y-1.5">
                <p className="font-medium text-slate-700 dark:text-slate-300">No files yet</p>
                <p>
                  Deploy the AI Agent Army above, save any code block from Live Stream, or click Create File.
                </p>
              </div>
            ) : (
              fileList.map((filePath) => {
                const isSelected = activeFilePath === filePath;
                return (
                  <div
                    key={filePath}
                    className={`px-3 py-2 flex items-center justify-between gap-1.5 text-xs ${
                      isSelected
                        ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-medium'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSetActiveFilePath(filePath)}
                      className="flex items-center gap-2 min-w-0 flex-1 text-left"
                    >
                      <FileCode2 className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                      <span className="font-mono truncate">{filePath}</span>
                    </button>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleDuplicateFile(filePath)}
                        className="p-1 text-slate-400 hover:text-blue-500 rounded"
                        title="Duplicate file"
                      >
                        <CopyPlus className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => downloadSingleFile(filePath, workspaceFiles[filePath] || '')}
                        className="p-1 text-slate-400 hover:text-emerald-500 rounded"
                        title="Download file"
                      >
                        <Download className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteFile(filePath)}
                        className="p-1 text-slate-400 hover:text-red-500 rounded"
                        title="Delete file"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Universal Live Code Editor & Multi-Format File Previewer */}
          {activeFilePath ? (
            <>
              {(workspaceViewMode === 'code' || (workspaceViewMode === 'split' && !isActiveBinaryMedia)) && (
                <div
                  className={`${
                    workspaceViewMode === 'split' && !isActiveBinaryMedia
                      ? 'lg:col-span-4'
                      : 'lg:col-span-9'
                  } flex flex-col bg-slate-950`}
                >
                  <div className="px-3.5 py-2 bg-slate-900 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                    <span className="text-slate-200 truncate flex items-center gap-1.5">
                      <Code2 className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                      {activeFilePath}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void markCopied(`editor-${activeFilePath}`, activeContent)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] text-slate-200 bg-slate-800 hover:bg-slate-700 rounded"
                      >
                        {copiedId === `editor-${activeFilePath}` ? (
                          <Check className="w-3 h-3 text-emerald-400" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        Copy
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDuplicateFile(activeFilePath)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] text-slate-200 bg-slate-800 hover:bg-slate-700 rounded"
                      >
                        <CopyPlus className="w-3 h-3" />
                        Copy File
                      </button>
                      <button
                        type="button"
                        onClick={() => downloadSingleFile(activeFilePath, activeContent)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] text-emerald-300 bg-emerald-950/70 hover:bg-emerald-900 rounded"
                      >
                        <Download className="w-3 h-3" />
                        Download
                      </button>
                    </div>
                  </div>
                  <textarea
                    value={activeContent}
                    onChange={(e) => onUpsertFile(activeFilePath, e.target.value)}
                    spellCheck={false}
                    className="flex-1 w-full p-3.5 text-xs font-mono leading-relaxed bg-slate-950 text-slate-100 focus:outline-none resize-none min-h-[380px]"
                  />
                </div>
              )}

              {(workspaceViewMode === 'preview' || workspaceViewMode === 'split') && (
                <div
                  className={`${
                    workspaceViewMode === 'split' && !isActiveBinaryMedia
                      ? 'lg:col-span-5 border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-800'
                      : 'lg:col-span-9'
                  } p-2.5 bg-slate-100 dark:bg-slate-950`}
                >
                  <FilePreviewer
                    filePath={activeFilePath}
                    content={activeContent}
                    workspaceFiles={workspaceFiles}
                  />
                </div>
              )}
            </>
          ) : (
            <div className="lg:col-span-9 flex flex-col items-center justify-center text-center p-8 text-xs text-slate-500 bg-slate-950">
              <Shield className="w-7 h-7 text-slate-600 mb-2" />
              Select a file on the left, create a new file, or deploy the 20-Agent AI Army to generate complete multi-file code.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
