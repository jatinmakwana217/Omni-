import { useMemo, useRef, useState } from 'react';
import {
  ArrowRightLeft,
  Bug,
  Check,
  Code2,
  Copy,
  Database,
  Download,
  Eye,
  FileCode2,
  FilePlus,
  FileText,
  FlaskConical,
  Loader2,
  Play,
  ShieldCheck,
  Square,
  Wrench,
} from 'lucide-react';
import { downloadSingleFile, splitMarkdownCodeSegments } from '../utils/codeBlocks';

interface FreeModelOption {
  id: string;
  name: string;
  isFree: boolean;
}

interface AiDevToolsProps {
  models: FreeModelOption[];
  workspaceFiles: Record<string, string>;
  onSaveToWorkspace: (filePath: string, content: string) => void;
  onPreviewFile: (filePath: string, content: string) => void;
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

type DevToolId =
  | 'code-gen'
  | 'bug-fixer'
  | 'converter'
  | 'unit-tests'
  | 'sql-regex'
  | 'json-schema'
  | 'security-audit'
  | 'docs-commit';

interface ToolDefinition {
  id: DevToolId;
  name: string;
  shortDesc: string;
  defaultModel: string;
  inputLabel: string;
  placeholder: string;
  sampleInput: string;
  secondaryLabel?: string;
  secondaryOptions?: string[];
  defaultSecondary?: string;
  buildSystemPrompt: (secondary: string) => string;
  buildUserPrompt: (input: string, extra: string, secondary: string) => string;
}

const DEV_TOOLS: ToolDefinition[] = [
  {
    id: 'code-gen',
    name: 'Code & App Generator',
    shortDesc: 'Generate complete runnable components, scripts, or web apps with named file blocks',
    defaultModel: 'omniroute/coder-free',
    inputLabel: 'What do you want to build?',
    placeholder: 'Describe the app, CLI script, API, or component...',
    sampleInput:
      'Build a responsive Pomodoro & Focus Timer web app with sound notifications, session history, and dark mode in a single runnable index.html.',
    secondaryLabel: 'Target Stack',
    secondaryOptions: [
      'HTML5 + CSS + Vanilla JS',
      'React + TypeScript + Tailwind',
      'Node.js + Express + TypeScript',
      'Python 3.12 + FastAPI',
      'Go (net/http)',
      'Rust (CLI)',
      'Bash / Shell Utility',
    ],
    defaultSecondary: 'HTML5 + CSS + Vanilla JS',
    buildSystemPrompt: (stack) =>
      `You are a Principal Software Engineer specializing in ${stack}. Write 100% COMPLETE, production-ready, immediately runnable code with ALL imports, types, functions, UI handlers, styles, and edge cases fully implemented inside markdown fenced blocks with explicit filenames like \`\`\`html file="index.html" or \`\`\`ts file="app.ts". NEVER use placeholders, TODOs, stubs, or "// ... rest of code" omissions.`,
    buildUserPrompt: (input, extra, stack) =>
      `Target stack: ${stack}\nRequirements: ${input}${extra ? `\nAdditional constraints: ${extra}` : ''}\n\nGenerate the complete, full-length runnable implementation now without truncating any file.`,
  },
  {
    id: 'bug-fixer',
    name: 'Bug Fixer & Refactorer',
    shortDesc: 'Diagnose bugs, fix runtime errors, and return clean refactored files',
    defaultModel: 'omniroute/coder-free',
    inputLabel: 'Paste buggy code or load a file from Workspace',
    placeholder: 'Paste your code here...',
    sampleInput: `async function fetchUsers(ids) {\n  const results = [];\n  ids.forEach(async (id) => {\n    const res = await fetch('/api/users/' + id);\n    results.push(await res.json());\n  });\n  return results;\n}`,
    secondaryLabel: 'Refactor Goal',
    secondaryOptions: [
      'Fix Bugs & Edge Cases',
      'Optimize Performance',
      'Add Strict TypeScript Types',
      'Simplify & Clean Architecture',
    ],
    defaultSecondary: 'Fix Bugs & Edge Cases',
    buildSystemPrompt: (goal) =>
      `You are a Staff Debugging Engineer. Goal: ${goal}. Briefly explain each root cause in bullets, then output the complete fixed file inside a fenced code block with an explicit filename like \`\`\`ts file="fixed.ts".`,
    buildUserPrompt: (input, extra, goal) =>
      `Goal: ${goal}${extra ? `\nError / Symptoms: ${extra}` : ''}\n\nCode to fix:\n${input}`,
  },
  {
    id: 'converter',
    name: 'Code Translator',
    shortDesc: 'Convert code cleanly between TypeScript, Python, Go, Rust, C++, Java & SQL',
    defaultModel: 'openrouter/auto-code',
    inputLabel: 'Source Code',
    placeholder: 'Paste code in any language to translate...',
    sampleInput: `def group_by_category(items):\n    grouped = {}\n    for item in items:\n        cat = item.get("category", "other")\n        grouped.setdefault(cat, []).append(item)\n    return grouped`,
    secondaryLabel: 'Convert To',
    secondaryOptions: ['TypeScript', 'Python', 'Go', 'Rust', 'JavaScript (ESM)', 'Java', 'C++'],
    defaultSecondary: 'TypeScript',
    buildSystemPrompt: (target) =>
      `You are an expert polyglot compiler engineer. Translate the provided code into idiomatic, strongly-typed ${target}. Output the converted code in a fenced code block with a proper filename (e.g. \`\`\`ts file="converted.ts") followed by a brief 3-bullet summary of idiomatic changes.`,
    buildUserPrompt: (input, extra, target) =>
      `Translate this code to idiomatic ${target}:${extra ? `\nNotes: ${extra}` : ''}\n\n${input}`,
  },
  {
    id: 'unit-tests',
    name: 'Unit Test Generator',
    shortDesc: 'Generate runnable Vitest, Jest, Pytest, or Node test suites covering edge cases',
    defaultModel: 'pollinations/openai-fast',
    inputLabel: 'Code to Test (or load a Workspace File)',
    placeholder: 'Paste function, class, or API handler...',
    sampleInput: `export function calculateDiscount(price: number, code?: string): number {\n  if (price < 0) throw new Error('Invalid price');\n  if (code === 'SAVE20') return Number((price * 0.8).toFixed(2));\n  if (code === 'HALF') return Number((price * 0.5).toFixed(2));\n  return price;\n}`,
    secondaryLabel: 'Test Framework',
    secondaryOptions: ['Vitest', 'Jest', 'Node built-in test', 'Pytest', 'Go testing'],
    defaultSecondary: 'Vitest',
    buildSystemPrompt: (fw) =>
      `You are a QA Automation Engineer. Write a thorough, runnable ${fw} unit test suite covering happy paths, boundary conditions, null/empty inputs, and error cases. Put tests in a fenced code block with filename like \`\`\`ts file="module.test.ts".`,
    buildUserPrompt: (input, extra, fw) =>
      `Generate comprehensive ${fw} tests for:${extra ? `\nFocus areas: ${extra}` : ''}\n\n${input}`,
  },
  {
    id: 'sql-regex',
    name: 'SQL, Regex & Cron Builder',
    shortDesc: 'Turn plain English into production SQL queries, tested Regex patterns, or Cron expressions',
    defaultModel: 'omniroute/lightning-free',
    inputLabel: 'Describe the query, pattern, or schedule',
    placeholder: 'e.g. Find top 10 customers by 30-day revenue excluding refunded orders...',
    sampleInput:
      'Match valid semantic version strings like 1.2.3 or 2.0.0-beta.1 with named capture groups for major, minor, patch, and prerelease.',
    secondaryLabel: 'Output Mode',
    secondaryOptions: [
      'Regex + Test Examples',
      'PostgreSQL Query + Index Hint',
      'SQLite / Drizzle Query',
      'Cron Expression + Schedule Breakdown',
    ],
    defaultSecondary: 'Regex + Test Examples',
    buildSystemPrompt: (mode) =>
      `You are a Principal Data & Systems Engineer. Mode: ${mode}. Provide the exact production expression/query inside a named fenced code block (e.g. \`\`\`sql file="query.sql" or \`\`\`js file="regex-test.js") plus concise usage notes and edge cases.`,
    buildUserPrompt: (input, extra, mode) =>
      `Mode: ${mode}\nRequest: ${input}${extra ? `\nSchema / Sample Data: ${extra}` : ''}`,
  },
  {
    id: 'json-schema',
    name: 'JSON → TS, Zod & OpenAPI',
    shortDesc: 'Convert any JSON payload into strict TypeScript types, Zod validators, and OpenAPI specs',
    defaultModel: 'omniroute/coder-free',
    inputLabel: 'Paste Sample JSON Payload',
    placeholder: '{"id": "usr_123", "email": "dev@example.com", ...}',
    sampleInput: `{\n  "id": "ord_9841",\n  "status": "paid",\n  "totalCents": 4900,\n  "customer": { "name": "Maya Lin", "email": "maya@example.com" },\n  "items": [{ "sku": "PRO-YR", "qty": 1, "unitCents": 4900 }]\n}`,
    secondaryLabel: 'Generate Target',
    secondaryOptions: [
      'TypeScript Interfaces + Zod Schema',
      'TypeScript Interfaces Only',
      'OpenAPI 3.1 YAML Schema',
      'JSON Schema (Draft 2020-12)',
    ],
    defaultSecondary: 'TypeScript Interfaces + Zod Schema',
    buildSystemPrompt: (target) =>
      `You are an API Architecture Specialist. Convert the JSON sample into ${target}. Use strict types, clear naming, and output complete named file blocks like \`\`\`ts file="schema.ts" or \`\`\`yaml file="openapi.yaml".`,
    buildUserPrompt: (input, extra, target) =>
      `Output format: ${target}${extra ? `\nRoot type name / notes: ${extra}` : ''}\n\nJSON Payload:\n${input}`,
  },
  {
    id: 'security-audit',
    name: 'Security & Performance Audit',
    shortDesc: 'Scan code for injection flaws, auth bugs, XSS, and bottlenecks with hardened patches',
    defaultModel: 'omniroute/ultra-550b-free',
    inputLabel: 'Code to Audit (or load a Workspace File)',
    placeholder: 'Paste server route, SQL query, React component, or script...',
    sampleInput: `app.get('/api/profile', async (req, res) => {\n  const user = await db.query("SELECT * FROM users WHERE id = '" + req.query.id + "'");\n  res.send('<h1>Welcome ' + req.query.name + '</h1>');\n});`,
    secondaryLabel: 'Audit Depth',
    secondaryOptions: [
      'Full Security + Hardened Patch',
      'OWASP Injection & XSS Check',
      'Performance & Memory Bottlenecks',
    ],
    defaultSecondary: 'Full Security + Hardened Patch',
    buildSystemPrompt: (depth) =>
      `You are a Principal Application Security Engineer. Audit focus: ${depth}. List every finding by severity (Critical/High/Medium), explain the impact concisely, and output the complete hardened replacement code in a named fenced code block like \`\`\`ts file="hardened.ts".`,
    buildUserPrompt: (input, extra, depth) =>
      `Audit Focus: ${depth}${extra ? `\nRuntime context: ${extra}` : ''}\n\nCode:\n${input}`,
  },
  {
    id: 'docs-commit',
    name: 'Docs, README & PR Writer',
    shortDesc: 'Generate polished README.md, API docs, or Conventional Commit & PR descriptions',
    defaultModel: 'google/gemini-3.5-flash-lite',
    inputLabel: 'Paste code, diff, or project summary (or load Workspace File)',
    placeholder: 'Paste git diff, file contents, or feature summary...',
    sampleInput:
      'Added multi-provider SSE streaming router with automatic OpenRouter, Pollinations, and Gemini failover, 12-agent coding squad, universal file previewer, and binary ZIP export.',
    secondaryLabel: 'Document Type',
    secondaryOptions: [
      'Complete README.md',
      'Conventional Commit + PR Description',
      'API Reference Documentation (Markdown)',
      'Inline JSDoc / Docstrings',
    ],
    defaultSecondary: 'Complete README.md',
    buildSystemPrompt: (docType) =>
      `You are a Developer Relations Technical Writer. Produce a crisp, well-structured ${docType}. When producing markdown docs, wrap the full file inside \`\`\`md file="README.md" (or appropriate filename) so the user can save and preview it in 1 click.`,
    buildUserPrompt: (input, extra, docType) =>
      `Document type: ${docType}${extra ? `\nAudience / Notes: ${extra}` : ''}\n\nSource material:\n${input}`,
  },
];

const TOOL_ICONS: Record<DevToolId, typeof Code2> = {
  'code-gen': Code2,
  'bug-fixer': Bug,
  converter: ArrowRightLeft,
  'unit-tests': FlaskConical,
  'sql-regex': Database,
  'json-schema': FileCode2,
  'security-audit': ShieldCheck,
  'docs-commit': FileText,
};

export function AiDevTools({
  models,
  workspaceFiles,
  onSaveToWorkspace,
  onPreviewFile,
  consumeStream,
  quotaFallback,
  responseCache,
  tokenCompression,
}: AiDevToolsProps) {
  const [selectedToolId, setSelectedToolId] = useState<DevToolId>('code-gen');
  const activeTool = useMemo(
    () => DEV_TOOLS.find((t) => t.id === selectedToolId) ?? DEV_TOOLS[0],
    [selectedToolId]
  );

  const [selectedModel, setSelectedModel] = useState<string>(DEV_TOOLS[0].defaultModel);
  const [secondaryOpt, setSecondaryOpt] = useState<string>(DEV_TOOLS[0].defaultSecondary || '');
  const [mainInput, setMainInput] = useState<string>(DEV_TOOLS[0].sampleInput);
  const [extraNotes, setExtraNotes] = useState<string>('');

  // Live Interactive Regex Tester (shown inside SQL/Regex tool)
  const [regexPattern, setRegexPattern] = useState(
    '^(?<major>0|[1-9]\\d*)\\.(?<minor>0|[1-9]\\d*)\\.(?<patch>0|[1-9]\\d*)(?:-(?<pre>[0-9A-Za-z.-]+))?$'
  );
  const [regexFlags, setRegexFlags] = useState('gm');
  const [regexSample, setRegexSample] = useState('1.2.3\n2.0.0-beta.1\ninvalid.version');

  const [running, setRunning] = useState(false);
  const [output, setOutput] = useState('');
  const [metaInfo, setMetaInfo] = useState<{
    resolvedModel?: string;
    providerRoute?: string;
    ttftMs?: number;
    latencyMs?: number;
    tokensPerSec?: number;
  }>({});
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const freeModels = useMemo(() => {
    const list = models.filter((m) => m.isFree);
    return list.length > 0
      ? list
      : [
          { id: 'omniroute/coder-free', name: 'OmniRoute Coder Free Router', isFree: true },
          { id: 'omniroute/ultra-550b-free', name: 'OmniRoute Ultra 550B Free', isFree: true },
          { id: 'omniroute/lightning-free', name: 'OmniRoute Lightning Free', isFree: true },
          { id: 'openrouter/free', name: 'OpenRouter Free', isFree: true },
          { id: 'openrouter/auto-code', name: 'OpenRouter Auto-Code', isFree: true },
          { id: 'pollinations/openai-fast', name: 'Pollinations Free Fast', isFree: true },
          { id: 'google/gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash Lite', isFree: true },
        ];
  }, [models]);

  const workspaceFileNames = useMemo(() => Object.keys(workspaceFiles).sort(), [workspaceFiles]);

  const regexEval = useMemo(() => {
    try {
      const safeFlags = regexFlags.replace(/[^gimsuy]/g, '');
      const re = new RegExp(regexPattern, safeFlags);
      const matches: string[] = [];
      let m: RegExpExecArray | null;
      if (safeFlags.includes('g')) {
        let guard = 0;
        while ((m = re.exec(regexSample)) !== null && guard < 30) {
          matches.push(m[0]);
          if (m[0].length === 0) re.lastIndex += 1;
          guard += 1;
        }
      } else {
        m = re.exec(regexSample);
        if (m) matches.push(m[0]);
      }
      return { ok: true as const, matches };
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : 'Invalid regex' };
    }
  }, [regexPattern, regexFlags, regexSample]);

  const handleSelectTool = (tool: ToolDefinition) => {
    setSelectedToolId(tool.id);
    setSelectedModel(tool.defaultModel);
    setSecondaryOpt(tool.defaultSecondary || '');
    setMainInput(tool.sampleInput);
    setExtraNotes('');
    setOutput('');
    setErrorMsg(null);
    setMetaInfo({});
  };

  const handleCopy = (key: string, text: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((c) => (c === key ? null : c)), 1400);
  };

  const handleRunTool = async () => {
    if (!mainInput.trim() || running) return;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setRunning(true);
    setOutput('');
    setErrorMsg(null);
    setMetaInfo({});

    try {
      await consumeStream(
        {
          model: selectedModel,
          messages: [
            {
              role: 'system',
              content: `${activeTool.buildSystemPrompt(secondaryOpt)}\n\nSTRICT COMPLETION RULE: Output 100% complete, untruncated, runnable code. Never skip lines or use placeholders like "// ... rest of code".`,
            },
            { role: 'user', content: activeTool.buildUserPrompt(mainInput, extraNotes, secondaryOpt) },
          ],
          quotaFallback,
          responseCache,
          tokenCompression,
          maxTokens: 16384,
          source: 'tool',
          sourceLabel: activeTool.name,
        },
        ctrl.signal,
        {
          onMeta: (m) => setMetaInfo((prev) => ({ ...prev, ...m })),
          onDelta: (chunk, ttftMs, resolvedModel) => {
            setOutput((prev) => prev + chunk);
            setMetaInfo((prev) => ({
              ...prev,
              ttftMs: ttftMs ?? prev.ttftMs,
              resolvedModel: resolvedModel ?? prev.resolvedModel,
            }));
          },
          onDone: (trace) => {
            setMetaInfo({
              resolvedModel: trace.resolvedModel,
              providerRoute: trace.providerRoute,
              ttftMs: trace.ttftMs,
              latencyMs: trace.latencyMs,
              tokensPerSec: trace.tokensPerSec,
            });
          },
          onError: (msg) => setErrorMsg(msg),
        }
      );
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        setErrorMsg(err instanceof Error ? err.message : 'Tool execution failed.');
      }
    } finally {
      setRunning(false);
    }
  };

  const handleContinueTool = async () => {
    if (!output.trim() || running) return;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setRunning(true);
    setErrorMsg(null);

    const tail = output.slice(-6000);
    try {
      await consumeStream(
        {
          model: selectedModel,
          messages: [
            {
              role: 'system',
              content: `${activeTool.buildSystemPrompt(secondaryOpt)}\n\nContinue seamlessly from the exact end without repeating earlier lines or using placeholders.`,
            },
            {
              role: 'user',
              content: `Continue generating the remaining code cleanly from the exact point where this output ended and close any open fenced blocks:\n\n${tail}`,
            },
          ],
          quotaFallback,
          responseCache: false,
          tokenCompression,
          maxTokens: 16384,
          source: 'tool',
          sourceLabel: `${activeTool.name} (Continue Code)`,
        },
        ctrl.signal,
        {
          onDelta: (chunk, ttftMs, resolvedModel) => {
            setOutput((prev) => prev + chunk);
            setMetaInfo((prev) => ({
              ...prev,
              ttftMs: prev.ttftMs ?? ttftMs,
              resolvedModel: resolvedModel ?? prev.resolvedModel,
            }));
          },
          onDone: (trace) => {
            setMetaInfo({
              resolvedModel: trace.resolvedModel,
              providerRoute: trace.providerRoute,
              ttftMs: trace.ttftMs,
              latencyMs: trace.latencyMs,
              tokensPerSec: trace.tokensPerSec,
            });
          },
          onError: (msg) => setErrorMsg(msg),
        }
      );
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        setErrorMsg(err instanceof Error ? err.message : 'Continuation failed.');
      }
    } finally {
      setRunning(false);
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
    setRunning(false);
  };

  const segments = useMemo(() => splitMarkdownCodeSegments(output), [output]);
  const codeBlockCount = useMemo(
    () => segments.filter((s) => s.type === 'code').length,
    [segments]
  );

  const handleSaveAllOutputBlocks = () => {
    let savedFirst: string | null = null;
    segments.forEach((seg, idx) => {
      if (seg.type === 'code' && seg.content.trim()) {
        const fname = seg.filename || `${activeTool.id}-${idx + 1}.txt`;
        onSaveToWorkspace(fname, seg.content);
        if (!savedFirst) savedFirst = fname;
      }
    });
    if (savedFirst) {
      setCopiedKey('saved-all');
      setTimeout(() => setCopiedKey((c) => (c === 'saved-all' ? null : c)), 1500);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Left 3 cols: 8 Free AI Coding & Developer Tools Selector */}
      <div className="lg:col-span-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
            <Wrench className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            AI Developer Tools (8)
          </span>
        </div>
        <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
          {DEV_TOOLS.map((tool) => {
            const Icon = TOOL_ICONS[tool.id];
            const active = tool.id === selectedToolId;
            return (
              <button
                key={tool.id}
                type="button"
                onClick={() => handleSelectTool(tool)}
                className={`w-full px-3.5 py-2.5 text-left transition-colors flex items-start gap-2.5 ${
                  active
                    ? 'bg-blue-50/80 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                }`}
              >
                <Icon
                  className={`w-4 h-4 mt-0.5 shrink-0 ${
                    active ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400'
                  }`}
                />
                <div className="min-w-0">
                  <p className="text-xs font-semibold truncate">{tool.name}</p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2 mt-0.5 leading-snug">
                    {tool.shortDesc}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Right 9 cols: Active Tool Workbench + Live Streaming Result */}
      <div className="lg:col-span-9 space-y-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                {activeTool.name}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {activeTool.shortDesc}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selectedModel}
                onChange={(e) => setSelectedModel(e.target.value)}
                className="px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 max-w-[240px]"
                title="Free AI Model for this tool"
              >
                {freeModels.slice(0, 40).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.id}
                  </option>
                ))}
              </select>

              {activeTool.secondaryOptions && (
                <select
                  value={secondaryOpt}
                  onChange={(e) => setSecondaryOpt(e.target.value)}
                  className="px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                >
                  {activeTool.secondaryOptions.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          {/* Load any existing Workspace File directly into the tool */}
          {workspaceFileNames.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="text-slate-500 dark:text-slate-400">Load from Workspace:</span>
              {workspaceFileNames.slice(0, 8).map((fname) => (
                <button
                  key={fname}
                  type="button"
                  onClick={() => {
                    const content = workspaceFiles[fname] || '';
                    if (content.startsWith('data:')) return;
                    setMainInput(`// File: ${fname}\n${content}`);
                  }}
                  className="px-2 py-0.5 font-mono text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:border-blue-400 border border-slate-200 dark:border-slate-700 rounded"
                >
                  {fname}
                </button>
              ))}
            </div>
          )}

          <div className="space-y-2">
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
              {activeTool.inputLabel}
            </label>
            <textarea
              rows={6}
              value={mainInput}
              onChange={(e) => setMainInput(e.target.value)}
              placeholder={activeTool.placeholder}
              spellCheck={false}
              className="w-full p-3 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={extraNotes}
              onChange={(e) => setExtraNotes(e.target.value)}
              placeholder="Optional extra instructions, error trace, or target constraints..."
              className="flex-1 min-w-[200px] px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            />
            {running ? (
              <button
                type="button"
                onClick={handleStop}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg whitespace-nowrap"
              >
                <Square className="w-3.5 h-3.5" />
                Stop
              </button>
            ) : (
              <button
                type="button"
                disabled={!mainInput.trim()}
                onClick={() => void handleRunTool()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5" />
                Run {activeTool.name}
              </button>
            )}
          </div>

          {/* Built-in Live Interactive Regex Sandbox when using SQL/Regex Tool */}
          {selectedToolId === 'sql-regex' && (
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
              <div className="flex items-center justify-between text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                <span>Live Regex Tester</span>
                <span className="font-mono text-emerald-600 dark:text-emerald-400 tabular-nums">
                  {regexEval.ok ? `${regexEval.matches.length} matches` : regexEval.error}
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-12 gap-2">
                <input
                  type="text"
                  value={regexPattern}
                  onChange={(e) => setRegexPattern(e.target.value)}
                  className="md:col-span-9 px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
                  placeholder="Regex pattern..."
                />
                <input
                  type="text"
                  value={regexFlags}
                  onChange={(e) => setRegexFlags(e.target.value)}
                  className="md:col-span-3 px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
                  placeholder="Flags (gm)"
                />
              </div>
              <textarea
                rows={2}
                value={regexSample}
                onChange={(e) => setRegexSample(e.target.value)}
                className="w-full p-2 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
              />
              {regexEval.ok && regexEval.matches.length > 0 && (
                <p className="text-[11px] font-mono text-slate-600 dark:text-slate-300">
                  Matched: {regexEval.matches.join(' · ')}
                </p>
              )}
            </div>
          )}
        </div>

        {/* Real-Time Output Viewport with Copy / Save File / Live Preview / Download */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-mono min-w-0">
              {running ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-500 shrink-0" />
              ) : (
                <Code2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
              )}
              <span className="font-semibold text-slate-900 dark:text-white truncate">
                {metaInfo.resolvedModel || selectedModel}
              </span>
              {metaInfo.ttftMs && (
                <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                  · TTFT {metaInfo.ttftMs}ms
                  {metaInfo.tokensPerSec ? ` · ${metaInfo.tokensPerSec} tok/s` : ''}
                </span>
              )}
            </div>

            {output && (
              <div className="flex items-center gap-1.5 shrink-0">
                {!running && (
                  <button
                    type="button"
                    onClick={() => void handleContinueTool()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 hover:border-blue-400 rounded-md whitespace-nowrap"
                  >
                    <Play className="w-3 h-3" />
                    Continue Code
                  </button>
                )}
                {codeBlockCount > 0 && (
                  <button
                    type="button"
                    onClick={handleSaveAllOutputBlocks}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 rounded-md"
                  >
                    {copiedKey === 'saved-all' ? (
                      <Check className="w-3 h-3" />
                    ) : (
                      <FilePlus className="w-3 h-3" />
                    )}
                    {copiedKey === 'saved-all'
                      ? 'Saved to Files'
                      : `Save All Files (${codeBlockCount})`}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleCopy('tool-full', output)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md"
                >
                  {copiedKey === 'tool-full' ? (
                    <Check className="w-3 h-3 text-emerald-500" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                  {copiedKey === 'tool-full' ? 'Copied' : 'Copy All'}
                </button>
              </div>
            )}
          </div>

          <div className="p-4 min-h-[260px] max-h-[540px] overflow-y-auto space-y-3">
            {errorMsg && <p className="text-xs text-red-600 dark:text-red-400">{errorMsg}</p>}
            {!output && !running && !errorMsg ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Click &quot;Run {activeTool.name}&quot; to stream real-time code, fixes, tests, or documentation using your chosen free AI model.
              </p>
            ) : (
              segments.map((seg, idx) => {
                if (seg.type === 'text') {
                  return (
                    <pre
                      key={idx}
                      className="text-xs font-sans text-slate-800 dark:text-slate-100 whitespace-pre-wrap leading-relaxed"
                    >
                      {seg.content}
                    </pre>
                  );
                }
                const filename = seg.filename || `${activeTool.id}-${idx + 1}.txt`;
                const blockKey = `tool-blk-${idx}`;
                return (
                  <div
                    key={idx}
                    className="rounded-lg border border-slate-700 bg-slate-950 overflow-hidden"
                  >
                    <div className="px-3 py-1.5 bg-slate-900 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-[11px] text-slate-200 truncate">
                        {filename}{' '}
                        <span className="text-slate-500">({seg.language || 'text'})</span>
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleCopy(blockKey, seg.content)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono text-slate-200 bg-slate-800 hover:bg-slate-700 rounded"
                        >
                          {copiedKey === blockKey ? (
                            <Check className="w-3 h-3 text-emerald-400" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          {copiedKey === blockKey ? 'Copied' : 'Copy Code'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onSaveToWorkspace(filename, seg.content);
                            onPreviewFile(filename, seg.content);
                          }}
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono text-sky-300 bg-sky-950/70 hover:bg-sky-900/70 border border-sky-800/70 rounded"
                        >
                          <Eye className="w-3 h-3" />
                          Preview
                        </button>
                        <button
                          type="button"
                          onClick={() => onSaveToWorkspace(filename, seg.content)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono text-emerald-300 bg-emerald-950/70 hover:bg-emerald-900/70 border border-emerald-800/70 rounded"
                        >
                          <FilePlus className="w-3 h-3" />
                          Save File
                        </button>
                        <button
                          type="button"
                          onClick={() => downloadSingleFile(filename, seg.content)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono text-blue-300 bg-blue-950/70 hover:bg-blue-900/70 border border-blue-800/70 rounded"
                        >
                          <Download className="w-3 h-3" />
                          Download
                        </button>
                      </div>
                    </div>
                    <pre className="p-3 text-[11px] font-mono text-slate-100 overflow-x-auto max-h-80 leading-relaxed">
                      {seg.content}
                    </pre>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
