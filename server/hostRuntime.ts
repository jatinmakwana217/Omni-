import { spawn, type ChildProcess } from 'node:child_process';
import express, { type Express, type Request, type Response } from 'express';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const HOST_WORKSPACES_ROOT = path.resolve('/tmp/forgerunner-host-workspaces');
const SAFE_SEGMENT_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}$/;
const SAFE_BRANCH_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.\-/]{0,99}$/;
const RUNNABLE_FILE_EXT_RE = /\.(m?js|cjs|ts|py)$/i;
const MAX_ACTIVE_SERVERS = 2;
const PORT_POOL_START = 4100;
const PORT_POOL_END = 4140;
const MAX_LOGS_PER_WORKSPACE = 250;

const BINARIES = {
  git: fs.existsSync('/usr/bin/git') ? '/usr/bin/git' : 'git',
  node: fs.existsSync('/usr/local/bin/node') ? '/usr/local/bin/node' : process.execPath,
  npm: fs.existsSync('/usr/local/bin/npm') ? '/usr/local/bin/npm' : 'npm',
  bun: fs.existsSync('/usr/local/bin/bun') ? '/usr/local/bin/bun' : '',
  python3: fs.existsSync('/usr/bin/python3') ? '/usr/bin/python3' : '',
  make: fs.existsSync('/usr/bin/make') ? '/usr/bin/make' : '',
};

const SAFE_MAKE_TARGET_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,48}$/;
const GITHUB_RAW_BASE = 'https://raw.githubusercontent.com';

export interface HostLogEntry {
  id: number;
  ts: string;
  stream: 'stdout' | 'stderr' | 'system';
  text: string;
}

interface ManagedHostServer {
  workspaceKey: string;
  repoFullName: string;
  mode: 'script' | 'static' | 'python';
  scriptName: string;
  port: number;
  detectedPort: number | null;
  startedAt: string;
  pid: number | null;
  ready: boolean;
  child: ChildProcess | null;
  staticServer: http.Server | null;
}

interface WorkspaceLogHub {
  logs: HostLogEntry[];
  subscribers: Set<Response>;
  nextId: number;
  busyAction: string | null;
}

const runningServers = new Map<string, ManagedHostServer>();
const logHubs = new Map<string, WorkspaceLogHub>();

function getLogHub(workspaceKey: string): WorkspaceLogHub {
  let hub = logHubs.get(workspaceKey);
  if (!hub) {
    hub = { logs: [], subscribers: new Set(), nextId: 1, busyAction: null };
    logHubs.set(workspaceKey, hub);
  }
  return hub;
}

function pushWorkspaceLog(workspaceKey: string, stream: HostLogEntry['stream'], rawText: string): void {
  const hub = getLogHub(workspaceKey);
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  for (const line of lines) {
    const clean = line.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '').trimEnd();
    if (!clean) continue;
    const entry: HostLogEntry = {
      id: hub.nextId++,
      ts: new Date().toISOString().slice(11, 19),
      stream,
      text: clean.slice(0, 1200),
    };
    hub.logs.push(entry);
    if (hub.logs.length > MAX_LOGS_PER_WORKSPACE) {
      hub.logs.splice(0, hub.logs.length - MAX_LOGS_PER_WORKSPACE);
    }
    const frame = `event: log\ndata: ${JSON.stringify(entry)}\n\n`;
    for (const res of hub.subscribers) {
      try {
        res.write(frame);
      } catch {
        hub.subscribers.delete(res);
      }
    }
  }
}

function parseValidatedRepo(ownerRaw: unknown, repoRaw: unknown): {
  owner: string;
  repo: string;
  fullName: string;
  workspaceKey: string;
  workspaceDir: string;
} | null {
  const owner = String(ownerRaw ?? '').trim();
  const repo = String(repoRaw ?? '').trim().replace(/\.git$/i, '');
  if (!SAFE_SEGMENT_RE.test(owner) || !SAFE_SEGMENT_RE.test(repo)) return null;
  if (owner.includes('..') || repo.includes('..')) return null;

  const workspaceKey = `${owner}__${repo}`;
  const workspaceDir = path.resolve(HOST_WORKSPACES_ROOT, workspaceKey);
  if (!workspaceDir.startsWith(HOST_WORKSPACES_ROOT + path.sep)) return null;

  return { owner, repo, fullName: `${owner}/${repo}`, workspaceKey, workspaceDir };
}

function resolveConfinedFile(workspaceDir: string, relPathRaw: string): string | null {
  const cleaned = String(relPathRaw ?? '')
    .trim()
    .replace(/^\/+/, '');
  if (!cleaned || cleaned.includes('\0') || cleaned.includes('\\')) return null;
  const segments = cleaned.split('/');
  if (segments.some((s) => !s || s === '.' || s === '..' || s === '.git')) return null;

  const resolved = path.resolve(workspaceDir, cleaned);
  if (!resolved.startsWith(workspaceDir + path.sep)) return null;
  return resolved;
}

function buildSanitizedEnv(workspaceDir: string, port?: number): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
    HOME: workspaceDir,
    TMPDIR: '/tmp',
    LANG: 'C.UTF-8',
    NODE_ENV: 'development',
    CI: 'false',
    FORCE_COLOR: '0',
    NEXT_TELEMETRY_DISABLED: '1',
    NPM_CONFIG_UPDATE_NOTIFIER: 'false',
    NPM_CONFIG_FUND: 'false',
    NPM_CONFIG_AUDIT: 'false',
  };
  if (port) {
    env.PORT = String(port);
    env.HOST = '127.0.0.1';
    env.HOSTNAME = '127.0.0.1';
  }
  return env;
}

function checkPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', () => resolve(false));
    srv.listen(port, '127.0.0.1', () => {
      srv.close(() => resolve(true));
    });
  });
}

async function allocateManagedPort(): Promise<number> {
  const used = new Set<number>();
  for (const srv of runningServers.values()) {
    used.add(srv.port);
    if (srv.detectedPort) used.add(srv.detectedPort);
  }
  for (let p = PORT_POOL_START; p <= PORT_POOL_END; p++) {
    if (used.has(p)) continue;
    if (await checkPortFree(p)) return p;
  }
  throw new Error('All local host runtime ports are busy. Stop an active server first.');
}

function probeLocalPort(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: '127.0.0.1', port });
    const timer = setTimeout(() => {
      socket.destroy();
      resolve(false);
    }, 350);
    socket.on('connect', () => {
      clearTimeout(timer);
      socket.destroy();
      resolve(true);
    });
    socket.on('error', () => {
      clearTimeout(timer);
      resolve(false);
    });
  });
}

async function fetchSafeRawGitHubText(
  owner: string,
  repo: string,
  branch: string,
  filePath: string
): Promise<string | null> {
  if (!SAFE_SEGMENT_RE.test(owner) || !SAFE_SEGMENT_RE.test(repo)) return null;
  if (!branch || !SAFE_BRANCH_RE.test(branch) || branch.includes('..')) return null;
  const cleanPath = filePath.replace(/^\/+/, '');
  if (!cleanPath || cleanPath.includes('..') || cleanPath.includes('\\')) return null;
  const encodedBranch = branch
    .split('/')
    .map((s) => encodeURIComponent(s))
    .join('/');
  const encodedPath = cleanPath
    .split('/')
    .map((s) => encodeURIComponent(s))
    .join('/');
  const url = new URL(`/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodedBranch}/${encodedPath}`, GITHUB_RAW_BASE);
  if (url.origin !== GITHUB_RAW_BASE) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch(url.toString(), {
      headers: { 'User-Agent': 'ForgeRunner-HostRuntime/1.0' },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const text = await res.text();
    return text.slice(0, 60_000);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function readWorkspaceOrGitHubText(
  cloned: boolean,
  workspaceDir: string,
  owner: string,
  repo: string,
  branch: string,
  relPath: string
): Promise<string | null> {
  if (cloned) {
    const resolved = resolveConfinedFile(workspaceDir, relPath);
    if (resolved && fs.existsSync(resolved)) {
      try {
        return (await fsp.readFile(resolved, 'utf8')).slice(0, 60_000);
      } catch {
        return null;
      }
    }
    return null;
  }
  return fetchSafeRawGitHubText(owner, repo, branch, relPath);
}

function parseMakeTargets(makefileText: string): string[] {
  const targets: string[] = [];
  const regex = /^([A-Za-z0-9][A-Za-z0-9_.-]{0,48}):(?!=)/gm;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(makefileText)) !== null) {
    const t = m[1];
    if (!t.startsWith('.') && !targets.includes(t)) {
      targets.push(t);
    }
    if (targets.length >= 12) break;
  }
  return targets;
}

function parseEnvVarNames(envText: string): string[] {
  const vars: string[] = [];
  for (const line of envText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const m = trimmed.match(/^([A-Z][A-Z0-9_]{1,60})=/);
    if (m && !vars.includes(m[1])) {
      vars.push(m[1]);
    }
    if (vars.length >= 14) break;
  }
  return vars;
}

function isWorkspaceMounted(workspaceDir: string): boolean {
  return (
    fs.existsSync(workspaceDir) &&
    (fs.existsSync(path.join(workspaceDir, '.git')) ||
      fs.existsSync(path.join(workspaceDir, '.local-workspace')))
  );
}

async function buildUniversalBlueprint(params: {
  owner: string;
  repo: string;
  branch: string;
  workspaceKey: string;
  workspaceDir: string;
  description?: string;
  rootNames?: string[];
  packageJsonOverride?: {
    name?: string;
    version?: string;
    description?: string;
    engines?: Record<string, string>;
    scripts?: Record<string, string>;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    bin?: string | Record<string, string>;
  } | null;
}) {
  const { owner, repo, branch, workspaceDir, description } = params;
  const fullName = `${owner}/${repo}`;
  const cloned = isWorkspaceMounted(workspaceDir);
  const hasNodeModules = cloned && fs.existsSync(path.join(workspaceDir, 'node_modules'));

  let rootNames: string[] = Array.isArray(params.rootNames) ? params.rootNames : [];
  if (cloned) {
    try {
      const entries = await fsp.readdir(workspaceDir);
      rootNames = entries.filter((n) => n !== '.git' && n !== 'node_modules' && n !== '.local-workspace');
    } catch {
      // fallback
    }
  }
  const lowerMap = new Map<string, string>();
  for (const n of rootNames) lowerMap.set(n.toLowerCase(), n);

  const hasFile = (name: string) => lowerMap.has(name.toLowerCase());
  const exactFile = (name: string) => lowerMap.get(name.toLowerCase()) || name;

  const [pkgRaw, reqTxt, pyprojectTxt, envExampleTxt, makefileTxt] = await Promise.all([
    !params.packageJsonOverride && (hasFile('package.json') || cloned)
      ? readWorkspaceOrGitHubText(cloned, workspaceDir, owner, repo, branch, exactFile('package.json'))
      : Promise.resolve(null),
    hasFile('requirements.txt')
      ? readWorkspaceOrGitHubText(cloned, workspaceDir, owner, repo, branch, exactFile('requirements.txt'))
      : Promise.resolve(null),
    hasFile('pyproject.toml')
      ? readWorkspaceOrGitHubText(cloned, workspaceDir, owner, repo, branch, exactFile('pyproject.toml'))
      : Promise.resolve(null),
    hasFile('.env.example')
      ? readWorkspaceOrGitHubText(cloned, workspaceDir, owner, repo, branch, exactFile('.env.example'))
      : hasFile('.env.sample')
        ? readWorkspaceOrGitHubText(cloned, workspaceDir, owner, repo, branch, exactFile('.env.sample'))
        : Promise.resolve(null),
    hasFile('Makefile')
      ? readWorkspaceOrGitHubText(cloned, workspaceDir, owner, repo, branch, exactFile('Makefile'))
      : Promise.resolve(null),
  ]);

  let pkg = params.packageJsonOverride || null;
  if (!pkg && pkgRaw) {
    try {
      pkg = JSON.parse(pkgRaw);
    } catch {
      pkg = null;
    }
  }

  const allDeps = {
    ...(pkg?.dependencies || {}),
    ...(pkg?.devDependencies || {}),
  };
  const depKeys = Object.keys(allDeps);
  const scripts = pkg?.scripts || {};
  const scriptNames = Object.keys(scripts);

  const hasPackageJson = Boolean(pkg) || hasFile('package.json');
  const hasPython = hasFile('requirements.txt') || hasFile('pyproject.toml') || hasFile('setup.py') || rootNames.some((n) => /\.py$/i.test(n));
  const hasGo = hasFile('go.mod');
  const hasRust = hasFile('Cargo.toml');
  const hasDocker = hasFile('Dockerfile') || hasFile('docker-compose.yml') || hasFile('docker-compose.yaml') || hasFile('compose.yml');
  const hasStaticHtml = hasFile('index.html') || hasFile('preview.html');
  const envVars = envExampleTxt ? parseEnvVarNames(envExampleTxt) : [];
  const makeTargets = makefileTxt ? parseMakeTargets(makefileTxt) : [];

  const lowerDesc = `${fullName} ${description || ''} ${pkg?.description || ''}`.toLowerCase();
  const isAiRouter =
    lowerDesc.includes('omniroute') ||
    lowerDesc.includes('openrouter') ||
    lowerDesc.includes('litellm') ||
    lowerDesc.includes('model router') ||
    lowerDesc.includes('ai gateway');

  // Determine Stack Label & System Family
  let stackLabel = 'Universal Repository Workspace';
  let systemFamily: 'node' | 'python' | 'web-static' | 'go' | 'rust' | 'docker' | 'multi' = 'multi';

  if (hasPackageJson) {
    systemFamily = 'node';
    const frameworks: string[] = [];
    if (allDeps.next) frameworks.push('Next.js');
    else if (allDeps.vite) frameworks.push('Vite');
    if (allDeps.react) frameworks.push('React');
    if (allDeps.express || allDeps.fastify || allDeps.hono) frameworks.push('Node API');
    if (isAiRouter) frameworks.push('AI Model Router');
    stackLabel = frameworks.length > 0 ? `${frameworks.join(' · ')} (Node.js)` : 'Node.js / JavaScript System';
  } else if (hasPython) {
    systemFamily = 'python';
    const pyText = `${reqTxt || ''} ${pyprojectTxt || ''}`.toLowerCase();
    const pyFrameworks: string[] = [];
    if (pyText.includes('fastapi')) pyFrameworks.push('FastAPI');
    if (pyText.includes('flask')) pyFrameworks.push('Flask');
    if (pyText.includes('streamlit')) pyFrameworks.push('Streamlit');
    if (pyText.includes('django')) pyFrameworks.push('Django');
    if (pyText.includes('torch') || pyText.includes('transformers')) pyFrameworks.push('PyTorch / AI');
    stackLabel = pyFrameworks.length > 0 ? `Python 3 · ${pyFrameworks.join(' / ')}` : 'Python 3 System';
  } else if (hasStaticHtml) {
    systemFamily = 'web-static';
    stackLabel = 'Static HTML / Web Application';
  } else if (hasGo) {
    systemFamily = 'go';
    stackLabel = 'Go System';
  } else if (hasRust) {
    systemFamily = 'rust';
    stackLabel = 'Rust / Cargo System';
  } else if (hasDocker) {
    systemFamily = 'docker';
    stackLabel = 'Docker Container Service';
  }

  // Build Live Requirements Checklist
  const requirements: Array<{
    id: string;
    label: string;
    required: string;
    hostValue: string;
    status: 'ready' | 'needs-install' | 'runner-pool' | 'optional';
  }> = [];

  if (hasPackageJson) {
    requirements.push({
      id: 'node-runtime',
      label: 'Node.js Runtime',
      required: pkg?.engines?.node ? `Node ${pkg.engines.node}` : 'Node.js 18+',
      hostValue: `${process.version}${BINARIES.bun ? ' + Bun' : ''}`,
      status: 'ready',
    });
    requirements.push({
      id: 'node-deps',
      label: 'Project Dependencies',
      required: `${depKeys.length} packages in package.json`,
      hostValue: hasNodeModules ? 'Installed on host disk' : 'Ready for 1-click install',
      status: hasNodeModules ? 'ready' : 'needs-install',
    });
  }

  if (hasPython) {
    const pyLines = (reqTxt || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));
    requirements.push({
      id: 'python-runtime',
      label: 'Python Runtime',
      required: 'Python 3.9+',
      hostValue: BINARIES.python3 ? 'Python 3.11 ready on host' : 'Runner Pool',
      status: BINARIES.python3 ? 'ready' : 'runner-pool',
    });
    if (pyLines.length > 0 || pyprojectTxt) {
      requirements.push({
        id: 'python-deps',
        label: 'Python Packages',
        required: pyLines.length > 0 ? `${pyLines.length} packages in requirements.txt` : 'pyproject.toml dependencies',
        hostValue: 'ForgeRunner Python Pool / Stdlib Local',
        status: 'runner-pool',
      });
    }
  }

  if (hasGo) {
    requirements.push({
      id: 'go-toolchain',
      label: 'Go Toolchain',
      required: 'go.mod compiler',
      hostValue: 'Use ForgeRunner Container Pool',
      status: 'runner-pool',
    });
  }

  if (hasRust) {
    requirements.push({
      id: 'rust-toolchain',
      label: 'Rust / Cargo',
      required: 'Cargo.toml toolchain',
      hostValue: 'Use ForgeRunner Container Pool',
      status: 'runner-pool',
    });
  }

  if (hasDocker) {
    requirements.push({
      id: 'docker-spec',
      label: 'Container Spec',
      required: hasFile('Dockerfile') ? 'Dockerfile detected' : 'Docker Compose detected',
      hostValue: 'ForgeRunner Rootless Runner Pool',
      status: 'optional',
    });
  }

  if (makefileTxt && makeTargets.length > 0) {
    requirements.push({
      id: 'makefile',
      label: 'Makefile Tasks',
      required: `${makeTargets.length} automation targets`,
      hostValue: BINARIES.make ? 'GNU make ready on host' : 'Unavailable',
      status: BINARIES.make ? 'ready' : 'runner-pool',
    });
  }

  if (envVars.length > 0) {
    requirements.push({
      id: 'env-vars',
      label: 'Config Keys (.env.example)',
      required: `${envVars.length} optional/required env vars`,
      hostValue: envVars.slice(0, 3).join(', ') + (envVars.length > 3 ? ` +${envVars.length - 3}` : ''),
      status: 'optional',
    });
  }

  if (requirements.length === 0) {
    requirements.push({
      id: 'static-host',
      label: 'Localhost HTTP Host',
      required: 'Zero extra dependencies',
      hostValue: `Node ${process.version} HTTP ready`,
      status: 'ready',
    });
  }

  // Pick Primary 1-Click Launch Strategy
  const devScript = ['dev', 'start', 'preview', 'serve'].find((k) =>
    Object.prototype.hasOwnProperty.call(scripts, k)
  );
  const primaryLaunch =
    hasPackageJson && devScript && hasNodeModules
      ? {
          label: `Start Main App (npm run ${devScript})`,
          description: `Dependencies are installed — boot the real ${stackLabel} server directly on localhost.`,
          mode: 'script' as const,
          scriptName: devScript,
          needsInstall: false,
        }
      : hasStaticHtml
        ? {
            label: 'Start Live Web App on Localhost',
            description: 'Zero-setup launch: clone and serve the live web app directly on 127.0.0.1.',
            mode: 'static' as const,
            needsInstall: false,
          }
        : hasPython && !hasPackageJson
          ? {
              label: 'Start Localhost Python Workspace Server',
              description: 'Clone onto this host and launch a live Python 3 HTTP workspace on 127.0.0.1.',
              mode: 'python' as const,
              needsInstall: false,
            }
          : {
              label: hasPackageJson && devScript ? 'Start Instant Localhost Workspace' : 'Clone & Launch Localhost Server',
              description:
                hasPackageJson && devScript
                  ? `Instant zero-wait localhost server on 127.0.0.1 (or click Install Deps to run "npm run ${devScript}").`
                  : 'Clone repository directly to host disk and serve live files & tools on 127.0.0.1.',
              mode: 'static' as const,
              scriptName: devScript,
              needsInstall: Boolean(hasPackageJson && !hasNodeModules),
            };

  // Build Prioritized Direct Main Tools (Easy 1-Click Cards for the User)
  const directTools: Array<{
    id: string;
    title: string;
    description: string;
    commandLabel: string;
    category: 'launch' | 'install' | 'run' | 'build' | 'test' | 'api' | 'ci';
    kind:
      | 'auto-launch'
      | 'start-server-static'
      | 'start-server-script'
      | 'start-server-python'
      | 'install-deps'
      | 'run-script'
      | 'run-file'
      | 'run-make'
      | 'open-app-screen'
      | 'dispatch-ci';
    scriptName?: string;
    filePath?: string;
    makeTarget?: string;
  }> = [];

  if (isAiRouter) {
    directTools.push({
      id: 'tool-ai-router',
      title: 'Use Live AI Router & Model Switcher',
      description: 'Send live prompts through 440+ models, toggle smart routing/fallback, and copy Claude Code / Cursor config.',
      commandLabel: 'POST /v1/chat/completions',
      category: 'api',
      kind: 'open-app-screen',
    });
  }

  if (hasPackageJson && devScript) {
    directTools.push({
      id: `tool-dev-${devScript}`,
      title: `Launch Dev Server (${devScript})`,
      description: `Start the repository's native "${devScript}" script on a live managed localhost port.`,
      commandLabel: `npm run ${devScript}`,
      category: 'launch',
      kind: 'start-server-script',
      scriptName: devScript,
    });
  }

  directTools.push({
    id: 'tool-instant-http',
    title: 'Instant Localhost File & Web Server',
    description: 'Serve built HTML, public assets, and cloned repository explorer immediately on 127.0.0.1.',
    commandLabel: '127.0.0.1:<port>',
    category: 'launch',
    kind: 'start-server-static',
  });

  if (hasPackageJson) {
    directTools.push({
      id: 'tool-install-deps',
      title: hasNodeModules ? 'Re-Sync Node Dependencies' : 'Install All Project Requirements',
      description: `Install all ${depKeys.length} packages from package.json directly onto this host with ${BINARIES.bun ? 'Bun' : 'npm'}.`,
      commandLabel: BINARIES.bun ? 'bun install' : 'npm install',
      category: 'install',
      kind: 'install-deps',
    });
  }

  const buildScript = scriptNames.find((s) => /^build$/i.test(s)) || scriptNames.find((s) => /build|compile/i.test(s));
  if (buildScript) {
    directTools.push({
      id: `tool-build-${buildScript}`,
      title: `Build Project (${buildScript})`,
      description: `Compile production bundle using package.json "${buildScript}" script on the host.`,
      commandLabel: `npm run ${buildScript}`,
      category: 'build',
      kind: 'run-script',
      scriptName: buildScript,
    });
  }

  const testScript = scriptNames.find((s) => /^(test|lint|check|typecheck)$/i.test(s));
  if (testScript) {
    directTools.push({
      id: `tool-test-${testScript}`,
      title: `Run Verification (${testScript})`,
      description: `Execute the repository's "${testScript}" verification suite directly on localhost.`,
      commandLabel: `npm run ${testScript}`,
      category: 'test',
      kind: 'run-script',
      scriptName: testScript,
    });
  }

  // Detect direct runnable entry files (main.py, app.py, server.py, index.js, server.ts, cli.js)
  const runnableEntries = rootNames
    .filter((n) => /^(main|app|server|index|cli|run|start)\.(py|js|mjs|ts)$/i.test(n))
    .slice(0, 2);
  for (const entry of runnableEntries) {
    const isPy = /\.py$/i.test(entry);
    directTools.push({
      id: `tool-file-${entry}`,
      title: `Run ${entry} Directly`,
      description: `Execute ${entry} directly with ${isPy ? 'Python 3' : 'Node/Bun'} and stream output to the terminal.`,
      commandLabel: isPy ? `python3 ${entry}` : `node ${entry}`,
      category: 'run',
      kind: 'run-file',
      filePath: entry,
    });
  }

  if (hasPython && BINARIES.python3) {
    directTools.push({
      id: 'tool-py-http',
      title: 'Boot Python 3 HTTP Server',
      description: 'Serve this Python repository directory directly using Python 3 on 127.0.0.1.',
      commandLabel: 'python3 -m http.server',
      category: 'launch',
      kind: 'start-server-python',
    });
  }

  if (BINARIES.make && makeTargets.length > 0) {
    const favoredTarget =
      makeTargets.find((t) => /^(dev|run|start|build|test)$/i.test(t)) || makeTargets[0];
    directTools.push({
      id: `tool-make-${favoredTarget}`,
      title: `Run Makefile Target (${favoredTarget})`,
      description: `Execute the detected "${favoredTarget}" automation target from Makefile directly on the host.`,
      commandLabel: `make ${favoredTarget}`,
      category: 'run',
      kind: 'run-make',
      makeTarget: favoredTarget,
    });
  }

  directTools.push({
    id: 'tool-dispatch-ci',
    title: 'Run Full Pipeline on ForgeRunner Pool',
    description: 'Dispatch full CI/CD build, test, or Docker container jobs on an ephemeral autoscaling runner pool.',
    commandLabel: 'forgerunner dispatch',
    category: 'ci',
    kind: 'dispatch-ci',
  });

  const summary =
    description?.trim() ||
    pkg?.description?.trim() ||
    `${stackLabel} ready to inspect, install requirements, and run directly.`;

  return {
    repoFullName: fullName,
    branch,
    stackLabel,
    systemFamily,
    summary,
    cloned,
    hasNodeModules,
    envVars,
    requirements,
    primaryLaunch,
    directTools: directTools.slice(0, 8),
  };
}

async function readPackageJsonFromDisk(workspaceDir: string): Promise<{
  name?: string;
  version?: string;
  description?: string;
  scripts?: Record<string, string>;
} | null> {
  try {
    const raw = await fsp.readFile(path.join(workspaceDir, 'package.json'), 'utf8');
    return JSON.parse(raw) as {
      name?: string;
      version?: string;
      description?: string;
      scripts?: Record<string, string>;
    };
  } catch {
    return null;
  }
}

async function inspectWorkspaceOnDisk(workspaceKey: string, workspaceDir: string, repoFullName: string) {
  const cloned = isWorkspaceMounted(workspaceDir);
  const hasNodeModules = cloned && fs.existsSync(path.join(workspaceDir, 'node_modules'));
  const hasBunLock = cloned && (fs.existsSync(path.join(workspaceDir, 'bun.lock')) || fs.existsSync(path.join(workspaceDir, 'bun.lockb')));
  const hasPkgLock = cloned && fs.existsSync(path.join(workspaceDir, 'package-lock.json'));
  const hasPythonReq = cloned && (fs.existsSync(path.join(workspaceDir, 'requirements.txt')) || fs.existsSync(path.join(workspaceDir, 'pyproject.toml')));
  const pkg = cloned ? await readPackageJsonFromDisk(workspaceDir) : null;
  const scripts = pkg?.scripts ? Object.keys(pkg.scripts) : [];
  const serverScripts = scripts.filter((s) => /^(dev|start|serve|preview|dev:.+)$/i.test(s));

  const activeServer = runningServers.get(workspaceKey) || null;
  if (activeServer && !activeServer.ready) {
    const portToProbe = activeServer.detectedPort || activeServer.port;
    activeServer.ready = await probeLocalPort(portToProbe);
  }

  const hub = getLogHub(workspaceKey);

  return {
    workspaceKey,
    repoFullName,
    cloned,
    workspacePath: cloned ? workspaceDir : null,
    hasNodeModules,
    packageManager: hasBunLock && BINARIES.bun ? 'bun' : hasPkgLock ? 'npm' : BINARIES.bun ? 'bun' : 'npm',
    hasPythonProject: hasPythonReq,
    scripts,
    serverScripts,
    busyAction: hub.busyAction,
    server: activeServer
      ? {
          running: true,
          mode: activeServer.mode,
          scriptName: activeServer.scriptName,
          port: activeServer.detectedPort || activeServer.port,
          ready: activeServer.ready,
          pid: activeServer.pid,
          startedAt: activeServer.startedAt,
          previewUrl: `/host-preview/${workspaceKey}/`,
        }
      : {
          running: false,
          mode: null,
          scriptName: null,
          port: null,
          ready: false,
          pid: null,
          startedAt: null,
          previewUrl: null,
        },
    logs: hub.logs.slice(-60),
  };
}

function runSpawnPromise(
  binary: string,
  args: string[],
  cwd: string,
  workspaceKey: string,
  timeoutMs = 120_000
): Promise<{ exitCode: number; output: string }> {
  return new Promise((resolve) => {
    let settled = false;
    let combined = '';
    const child = spawn(binary, args, {
      cwd,
      shell: false,
      env: buildSanitizedEnv(cwd),
    });

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill('SIGTERM');
        pushWorkspaceLog(workspaceKey, 'stderr', `Command timed out after ${Math.round(timeoutMs / 1000)}s.`);
        resolve({ exitCode: 124, output: combined });
      }
    }, timeoutMs);

    child.stdout?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      combined += text;
      pushWorkspaceLog(workspaceKey, 'stdout', text);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      combined += text;
      pushWorkspaceLog(workspaceKey, 'stderr', text);
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      if (!settled) {
        settled = true;
        pushWorkspaceLog(workspaceKey, 'stderr', err.message);
        resolve({ exitCode: 1, output: combined + '\n' + err.message });
      }
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (!settled) {
        settled = true;
        resolve({ exitCode: code ?? 0, output: combined });
      }
    });
  });
}

async function stopManagedServer(workspaceKey: string): Promise<boolean> {
  const srv = runningServers.get(workspaceKey);
  if (!srv) return false;
  runningServers.delete(workspaceKey);

  if (srv.staticServer) {
    await new Promise<void>((resolve) => srv.staticServer!.close(() => resolve()));
  }
  if (srv.child && !srv.child.killed) {
    try {
      srv.child.kill('SIGTERM');
      setTimeout(() => {
        if (srv.child && !srv.child.killed) {
          try {
            srv.child.kill('SIGKILL');
          } catch {
            // ignore
          }
        }
      }, 1500);
    } catch {
      // ignore
    }
  }
  pushWorkspaceLog(workspaceKey, 'system', `Stopped local host server on 127.0.0.1:${srv.detectedPort || srv.port}.`);
  return true;
}

const MIME_MAP: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function startBuiltInStaticServer(
  workspaceKey: string,
  repoFullName: string,
  workspaceDir: string,
  port: number
): Promise<ManagedHostServer> {
  const candidateRoots = ['dist', 'build', 'out', 'public', 'docs', '']
    .map((sub) => (sub ? path.join(workspaceDir, sub) : workspaceDir))
    .filter((dir) => fs.existsSync(dir));

  const serveRoot =
    candidateRoots.find((dir) => fs.existsSync(path.join(dir, 'index.html'))) ||
    candidateRoots.find((dir) => fs.existsSync(path.join(dir, 'preview.html'))) ||
    workspaceDir;

  const pkg = await readPackageJsonFromDisk(workspaceDir);

  const server = http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${port}`);
      const pathname = decodeURIComponent(reqUrl.pathname);

      if (pathname === '/__health') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(
          JSON.stringify({
            status: 'ok',
            host: `127.0.0.1:${port}`,
            repo: repoFullName,
            serveRoot: path.relative(workspaceDir, serveRoot) || '/',
            nodeVersion: process.version,
          })
        );
        return;
      }

      const rel = pathname.replace(/^\/+/, '');
      const targetPath = rel ? path.resolve(serveRoot, rel) : serveRoot;
      if (targetPath !== serveRoot && !targetPath.startsWith(serveRoot + path.sep)) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        res.end('Forbidden');
        return;
      }

      let fileToServe: string | null = null;
      if (fs.existsSync(targetPath)) {
        const stat = await fsp.stat(targetPath);
        if (stat.isFile()) {
          fileToServe = targetPath;
        } else if (stat.isDirectory()) {
          const idx = path.join(targetPath, 'index.html');
          const preview = path.join(targetPath, 'preview.html');
          if (fs.existsSync(idx)) fileToServe = idx;
          else if (fs.existsSync(preview)) fileToServe = preview;
        }
      }

      if (fileToServe) {
        const ext = path.extname(fileToServe).toLowerCase();
        const contentType = MIME_MAP[ext] || 'application/octet-stream';
        const data = await fsp.readFile(fileToServe);
        res.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-cache' });
        res.end(data);
        return;
      }

      // Render a real live Localhost Workspace Runtime page directly from 127.0.0.1:<port>
      const entries = await fsp.readdir(workspaceDir, { withFileTypes: true });
      const visible = entries
        .filter((e) => e.name !== '.git' && e.name !== 'node_modules')
        .sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name))
        .slice(0, 60);

      const scriptsHtml = pkg?.scripts
        ? Object.entries(pkg.scripts)
            .slice(0, 12)
            .map(
              ([k, v]) =>
                `<div class="row"><span class="k">npm run ${escapeHtml(k)}</span><span class="v">${escapeHtml(v)}</span></div>`
            )
            .join('')
        : '<div class="muted">No package.json scripts found.</div>';

      const filesHtml = visible
        .map((e) => {
          const label = e.isDirectory() ? `${e.name}/` : e.name;
          return e.isDirectory()
            ? `<span class="chip dir">${escapeHtml(label)}</span>`
            : `<a class="chip" href="${encodeURIComponent(e.name)}">${escapeHtml(label)}</a>`;
        })
        .join('');

      const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${escapeHtml(repoFullName)} — Localhost :${port}</title>
<style>
  body{margin:0;padding:24px;font-family:system-ui,-apple-system,sans-serif;background:#0f172a;color:#f8fafc}
  .wrap{max-width:820px;margin:0 auto;display:grid;gap:16px}
  .card{background:#1e293b;border:1px solid #334155;border-radius:12px;padding:18px}
  h1{margin:0;font-size:18px}
  .sub{font-size:12px;color:#94a3b8;margin-top:4px;font-family:ui-monospace,monospace}
  .ok{color:#34d399;font-weight:600}
  .grid{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}
  .chip{display:inline-block;padding:4px 10px;border-radius:6px;background:#0f172a;border:1px solid #334155;color:#e2e8f0;font-size:12px;font-family:ui-monospace,monospace;text-decoration:none}
  .chip:hover{border-color:#3b82f6;color:#93c5fd}
  .chip.dir{color:#60a5fa}
  .row{display:flex;justify-content:space-between;gap:12px;padding:6px 0;border-bottom:1px solid #334155;font-size:12px;font-family:ui-monospace,monospace}
  .row:last-child{border-bottom:0}
  .k{color:#93c5fd;white-space:nowrap}
  .v{color:#cbd5e1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .muted{font-size:12px;color:#94a3b8;margin-top:8px}
</style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <h1>${escapeHtml(pkg?.name || repoFullName)} ${pkg?.version ? `v${escapeHtml(pkg.version)}` : ''}</h1>
      <div class="sub"><span class="ok">LIVE ON http://127.0.0.1:${port}</span> · Cloned on local Linux host · Node ${escapeHtml(process.version)}</div>
      <div class="muted">${escapeHtml(pkg?.description || 'Real local host HTTP server serving cloned repository files directly from disk. Add an index.html or start a package.json dev script to render a custom app.')}</div>
    </div>
    <div class="card">
      <strong>Cloned Repository Files on Disk (${visible.length})</strong>
      <div class="grid">${filesHtml}</div>
    </div>
    <div class="card">
      <strong>Detected package.json Scripts</strong>
      <div style="margin-top:8px">${scriptsHtml}</div>
    </div>
  </div>
</body>
</html>`;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(html);
    } catch {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('Internal static preview error');
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve());
  });

  const managed: ManagedHostServer = {
    workspaceKey,
    repoFullName,
    mode: 'static',
    scriptName: 'static-http',
    port,
    detectedPort: port,
    startedAt: new Date().toISOString(),
    pid: process.pid,
    ready: true,
    child: null,
    staticServer: server,
  };
  runningServers.set(workspaceKey, managed);
  pushWorkspaceLog(
    workspaceKey,
    'system',
    `Localhost HTTP server LIVE on http://127.0.0.1:${port} (serving ${path.relative(workspaceDir, serveRoot) || '/'})`
  );
  return managed;
}

export function registerHostRuntimeRoutes(app: Express): void {
  fs.mkdirSync(HOST_WORKSPACES_ROOT, { recursive: true });

  // Clean up child processes cleanly on server shutdown
  const cleanupAll = () => {
    for (const key of Array.from(runningServers.keys())) {
      void stopManagedServer(key);
    }
  };
  process.once('SIGTERM', cleanupAll);
  process.once('SIGINT', cleanupAll);

  // 1. Real Host Machine Hardware & Runtime Telemetry
  app.get('/api/host/system', (_req: Request, res: Response) => {
    const cpus = os.cpus();
    const totalMemMb = Math.round(os.totalmem() / (1024 * 1024));
    const freeMemMb = Math.round(os.freemem() / (1024 * 1024));
    const clonedWorkspaces = fs.existsSync(HOST_WORKSPACES_ROOT)
      ? fs
          .readdirSync(HOST_WORKSPACES_ROOT, { withFileTypes: true })
          .filter((d) => d.isDirectory() && fs.existsSync(path.join(HOST_WORKSPACES_ROOT, d.name, '.git')))
          .map((d) => d.name.replace('__', '/'))
      : [];

    res.json({
      hostname: os.hostname(),
      platform: `${os.platform()}/${os.arch()}`,
      cpuCores: cpus.length,
      cpuModel: cpus[0]?.model?.trim() || 'Linux Virtual CPU',
      loadAvg1m: Number(os.loadavg()[0]?.toFixed(2) || 0),
      totalMemMb,
      freeMemMb,
      usedMemMb: totalMemMb - freeMemMb,
      uptimeSec: Math.round(os.uptime()),
      nodeVersion: process.version,
      runtimes: {
        git: Boolean(BINARIES.git),
        node: true,
        npm: Boolean(BINARIES.npm),
        bun: Boolean(BINARIES.bun),
        python3: Boolean(BINARIES.python3),
      },
      clonedWorkspaces,
      activeServers: Array.from(runningServers.values()).map((s) => ({
        workspaceKey: s.workspaceKey,
        repoFullName: s.repoFullName,
        port: s.detectedPort || s.port,
        mode: s.mode,
        scriptName: s.scriptName,
        ready: s.ready,
        previewUrl: `/host-preview/${s.workspaceKey}/`,
      })),
    });
  });

  // 2. Inspect Workspace Localhost Status
  app.get('/api/host/status', async (req: Request, res: Response) => {
    const target = parseValidatedRepo(req.query.owner, req.query.repo);
    if (!target) {
      res.status(400).json({ error: 'Invalid owner or repository name.' });
      return;
    }
    const status = await inspectWorkspaceOnDisk(target.workspaceKey, target.workspaceDir, target.fullName);
    res.json(status);
  });

  // 3. Live SSE Log Stream for Localhost Processes
  app.get('/api/host/logs', (req: Request, res: Response) => {
    const target = parseValidatedRepo(req.query.owner, req.query.repo);
    if (!target) {
      res.status(400).json({ error: 'Invalid owner or repository name.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const hub = getLogHub(target.workspaceKey);
    hub.subscribers.add(res);

    // Send recent backlog immediately
    for (const entry of hub.logs.slice(-40)) {
      res.write(`event: log\ndata: ${JSON.stringify(entry)}\n\n`);
    }

    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(heartbeat);
      }
    }, 15_000);

    req.on('close', () => {
      clearInterval(heartbeat);
      hub.subscribers.delete(res);
    });
  });

  // 4. Real `git clone --depth 1` onto Localhost Disk
  app.post('/api/host/clone', async (req: Request, res: Response) => {
    const body = req.body as { owner?: string; repo?: string; branch?: string; refresh?: boolean };
    const target = parseValidatedRepo(body.owner, body.repo);
    if (!target) {
      res.status(400).json({ error: 'Invalid owner or repository name.' });
      return;
    }

    const branch = String(body.branch ?? '').trim();
    if (branch && (!SAFE_BRANCH_RE.test(branch) || branch.includes('..'))) {
      res.status(400).json({ error: 'Invalid branch name.' });
      return;
    }

    const hub = getLogHub(target.workspaceKey);
    if (hub.busyAction) {
      res.status(409).json({ error: `Workspace is currently running "${hub.busyAction}".` });
      return;
    }

    hub.busyAction = 'git clone';
    try {
      const alreadyCloned = fs.existsSync(path.join(target.workspaceDir, '.git'));
      if (alreadyCloned && !body.refresh) {
        pushWorkspaceLog(target.workspaceKey, 'system', `Repository already cloned at ${target.workspaceDir}.`);
      } else {
        if (alreadyCloned && body.refresh) {
          await stopManagedServer(target.workspaceKey);
          await fsp.rm(target.workspaceDir, { recursive: true, force: true });
        } else if (fs.existsSync(target.workspaceDir)) {
          await fsp.rm(target.workspaceDir, { recursive: true, force: true });
        }

        const repoUrl = `https://github.com/${target.owner}/${target.repo}.git`;
        const args = ['clone', '--depth', '1', '--single-branch'];
        if (branch) args.push('--branch', branch);
        args.push('--', repoUrl, target.workspaceDir);

        pushWorkspaceLog(target.workspaceKey, 'system', `$ git clone --depth 1 ${repoUrl}`);
        const result = await runSpawnPromise(BINARIES.git, args, HOST_WORKSPACES_ROOT, target.workspaceKey, 90_000);
        if (result.exitCode !== 0) {
          res.status(502).json({
            error: `git clone failed (exit ${result.exitCode}). Check repository visibility or branch.`,
            output: result.output.slice(-2000),
          });
          return;
        }
        pushWorkspaceLog(target.workspaceKey, 'system', `Cloned ${target.fullName} cleanly onto local host disk.`);
      }

      const status = await inspectWorkspaceOnDisk(target.workspaceKey, target.workspaceDir, target.fullName);
      res.json(status);
    } finally {
      hub.busyAction = null;
    }
  });

  // 5. Write Editor Changes Directly to Cloned Localhost Workspace Disk
  app.post('/api/host/write-file', async (req: Request, res: Response) => {
    const body = req.body as { owner?: string; repo?: string; path?: string; content?: string };
    const target = parseValidatedRepo(body.owner, body.repo);
    if (!target) {
      res.status(400).json({ error: 'Invalid owner or repository name.' });
      return;
    }
    if (!fs.existsSync(target.workspaceDir)) {
      res.status(404).json({ error: 'Clone the repository to localhost first before writing files to disk.' });
      return;
    }
    const resolvedFile = resolveConfinedFile(target.workspaceDir, String(body.path ?? ''));
    if (!resolvedFile) {
      res.status(400).json({ error: 'Invalid or restricted file path.' });
      return;
    }
    const content = typeof body.content === 'string' ? body.content : '';
    if (content.length > 1_000_000) {
      res.status(413).json({ error: 'File exceeds 1MB localhost write limit.' });
      return;
    }
    await fsp.mkdir(path.dirname(resolvedFile), { recursive: true });
    await fsp.writeFile(resolvedFile, content, 'utf8');
    pushWorkspaceLog(target.workspaceKey, 'system', `Saved ${body.path} (${content.length} bytes) to local host disk.`);
    res.json({ ok: true, path: body.path, bytes: content.length });
  });

  // 6. Execute Real Allowlisted Localhost Actions (install, npm script, run file, make, git)
  app.post('/api/host/run', async (req: Request, res: Response) => {
    const body = req.body as {
      owner?: string;
      repo?: string;
      action?: 'install' | 'script' | 'run-file' | 'make' | 'git-status' | 'git-log' | 'git-diff';
      scriptName?: string;
      filePath?: string;
      makeTarget?: string;
    };
    const target = parseValidatedRepo(body.owner, body.repo);
    if (!target) {
      res.status(400).json({ error: 'Invalid owner or repository name.' });
      return;
    }
    if (!isWorkspaceMounted(target.workspaceDir)) {
      res.status(400).json({ error: 'Clone or mount the repository to localhost first.' });
      return;
    }

    const hub = getLogHub(target.workspaceKey);
    if (hub.busyAction) {
      res.status(409).json({ error: `Workspace is busy running "${hub.busyAction}".` });
      return;
    }

    const action = body.action;
    hub.busyAction = action || 'run';
    try {
      let binary = '';
      let args: string[] = [];
      let label = '';

      if (action === 'install') {
        const hasPkg = fs.existsSync(path.join(target.workspaceDir, 'package.json'));
        if (!hasPkg) {
          res.status(400).json({ error: 'No package.json found in cloned repository.' });
          return;
        }
        if (BINARIES.bun) {
          binary = BINARIES.bun;
          args = ['install'];
          label = 'bun install';
        } else {
          binary = BINARIES.npm;
          args = ['install', '--no-audit', '--no-fund'];
          label = 'npm install';
        }
      } else if (action === 'script') {
        const scriptName = String(body.scriptName ?? '').trim();
        const pkg = await readPackageJsonFromDisk(target.workspaceDir);
        if (!pkg?.scripts || !Object.prototype.hasOwnProperty.call(pkg.scripts, scriptName)) {
          res.status(400).json({ error: `Script "${scriptName}" not found in cloned package.json.` });
          return;
        }
        binary = BINARIES.npm;
        args = ['run', scriptName];
        label = `npm run ${scriptName}`;
      } else if (action === 'make') {
        const makeTarget = String(body.makeTarget ?? '').trim();
        if (!BINARIES.make) {
          res.status(400).json({ error: 'GNU make is not available on this host.' });
          return;
        }
        const makefilePath = path.join(target.workspaceDir, 'Makefile');
        if (!fs.existsSync(makefilePath) || !SAFE_MAKE_TARGET_RE.test(makeTarget)) {
          res.status(400).json({ error: 'Invalid Makefile target.' });
          return;
        }
        const rawMake = await fsp.readFile(makefilePath, 'utf8');
        const validTargets = parseMakeTargets(rawMake);
        if (!validTargets.includes(makeTarget)) {
          res.status(400).json({ error: `Target "${makeTarget}" not found in Makefile.` });
          return;
        }
        binary = BINARIES.make;
        args = [makeTarget];
        label = `make ${makeTarget}`;
      } else if (action === 'run-file') {
        const relFile = String(body.filePath ?? '').trim();
        const resolved = resolveConfinedFile(target.workspaceDir, relFile);
        if (!resolved || !RUNNABLE_FILE_EXT_RE.test(resolved) || !fs.existsSync(resolved)) {
          res.status(400).json({ error: 'Provide an existing .js, .mjs, .cjs, .ts, or .py file inside the cloned repo.' });
          return;
        }
        if (/\.py$/i.test(resolved)) {
          if (!BINARIES.python3) {
            res.status(400).json({ error: 'python3 runtime is not installed on host.' });
            return;
          }
          binary = BINARIES.python3;
          args = [resolved];
          label = `python3 ${relFile}`;
        } else if (/\.ts$/i.test(resolved) && BINARIES.bun) {
          binary = BINARIES.bun;
          args = ['run', resolved];
          label = `bun run ${relFile}`;
        } else {
          binary = BINARIES.node;
          args = [resolved];
          label = `node ${relFile}`;
        }
      } else if (action === 'git-status') {
        binary = BINARIES.git;
        args = ['status', '--short', '--branch'];
        label = 'git status';
      } else if (action === 'git-log') {
        binary = BINARIES.git;
        args = ['log', '-n', '10', '--oneline', '--decorate'];
        label = 'git log';
      } else if (action === 'git-diff') {
        binary = BINARIES.git;
        args = ['diff', '--stat'];
        label = 'git diff --stat';
      } else {
        res.status(400).json({ error: 'Unsupported host action.' });
        return;
      }

      pushWorkspaceLog(target.workspaceKey, 'system', `$ ${label}`);
      const result = await runSpawnPromise(binary, args, target.workspaceDir, target.workspaceKey, 150_000);
      pushWorkspaceLog(target.workspaceKey, 'system', `Process exited with code ${result.exitCode}.`);
      const status = await inspectWorkspaceOnDisk(target.workspaceKey, target.workspaceDir, target.fullName);
      res.json({ exitCode: result.exitCode, output: result.output.slice(-6000), status });
    } finally {
      hub.busyAction = null;
    }
  });

  // 7. Boot Real Localhost Server for Cloned Repository
  app.post('/api/host/server/start', async (req: Request, res: Response) => {
    const body = req.body as {
      owner?: string;
      repo?: string;
      mode?: 'static' | 'script' | 'python';
      scriptName?: string;
    };
    const target = parseValidatedRepo(body.owner, body.repo);
    if (!target) {
      res.status(400).json({ error: 'Invalid owner or repository name.' });
      return;
    }
    if (!isWorkspaceMounted(target.workspaceDir)) {
      res.status(400).json({ error: 'Clone or mount the repository to localhost first.' });
      return;
    }

    // Stop existing server for this repo; enforce concurrency cap across other workspaces
    await stopManagedServer(target.workspaceKey);
    if (runningServers.size >= MAX_ACTIVE_SERVERS) {
      const oldestKey = runningServers.keys().next().value;
      if (oldestKey) await stopManagedServer(oldestKey);
    }

    const port = await allocateManagedPort();
    const mode = body.mode || 'static';

    if (mode === 'static') {
      await startBuiltInStaticServer(target.workspaceKey, target.fullName, target.workspaceDir, port);
      const status = await inspectWorkspaceOnDisk(target.workspaceKey, target.workspaceDir, target.fullName);
      res.json(status);
      return;
    }

    if (mode === 'python') {
      if (!BINARIES.python3) {
        res.status(400).json({ error: 'python3 is not available on this host.' });
        return;
      }
      const child = spawn(BINARIES.python3, ['-m', 'http.server', String(port), '--bind', '127.0.0.1'], {
        cwd: target.workspaceDir,
        shell: false,
        env: buildSanitizedEnv(target.workspaceDir, port),
      });
      const managed: ManagedHostServer = {
        workspaceKey: target.workspaceKey,
        repoFullName: target.fullName,
        mode: 'python',
        scriptName: 'python3 -m http.server',
        port,
        detectedPort: port,
        startedAt: new Date().toISOString(),
        pid: child.pid ?? null,
        ready: false,
        child,
        staticServer: null,
      };
      runningServers.set(target.workspaceKey, managed);
      pushWorkspaceLog(target.workspaceKey, 'system', `$ python3 -m http.server ${port} --bind 127.0.0.1`);
      child.stdout?.on('data', (c: Buffer) => pushWorkspaceLog(target.workspaceKey, 'stdout', c.toString('utf8')));
      child.stderr?.on('data', (c: Buffer) => pushWorkspaceLog(target.workspaceKey, 'stderr', c.toString('utf8')));
      child.on('exit', (code) => {
        if (runningServers.get(target.workspaceKey)?.child === child) {
          runningServers.delete(target.workspaceKey);
        }
        pushWorkspaceLog(target.workspaceKey, 'system', `Python HTTP server exited (code ${code ?? 0}).`);
      });

      for (let i = 0; i < 8; i++) {
        if (await probeLocalPort(port)) {
          managed.ready = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 250));
      }
      const status = await inspectWorkspaceOnDisk(target.workspaceKey, target.workspaceDir, target.fullName);
      res.json(status);
      return;
    }

    // mode === 'script'
    const pkg = await readPackageJsonFromDisk(target.workspaceDir);
    const requestedScript = String(body.scriptName ?? '').trim();
    const fallbackScript = pkg?.scripts
      ? ['dev', 'start', 'preview', 'serve'].find((k) => Object.prototype.hasOwnProperty.call(pkg.scripts, k))
      : undefined;
    const scriptName = requestedScript || fallbackScript || '';
    if (!scriptName || !pkg?.scripts || !Object.prototype.hasOwnProperty.call(pkg.scripts, scriptName)) {
      res.status(400).json({ error: 'No matching dev/start script found in package.json. Use Static HTTP Server mode instead.' });
      return;
    }

    const scriptCmd = pkg.scripts[scriptName] || '';
    const args = ['run', scriptName];
    if (/\bvite\b/i.test(scriptCmd) && !scriptCmd.includes('--port')) {
      args.push('--', '--port', String(port), '--host', '127.0.0.1');
    } else if (/\bnext\s+dev\b/i.test(scriptCmd) && !scriptCmd.includes('-p ')) {
      args.push('--', '-p', String(port), '-H', '127.0.0.1');
    }

    const child = spawn(BINARIES.npm, args, {
      cwd: target.workspaceDir,
      shell: false,
      env: buildSanitizedEnv(target.workspaceDir, port),
    });

    const managed: ManagedHostServer = {
      workspaceKey: target.workspaceKey,
      repoFullName: target.fullName,
      mode: 'script',
      scriptName,
      port,
      detectedPort: null,
      startedAt: new Date().toISOString(),
      pid: child.pid ?? null,
      ready: false,
      child,
      staticServer: null,
    };
    runningServers.set(target.workspaceKey, managed);
    pushWorkspaceLog(target.workspaceKey, 'system', `$ PORT=${port} npm ${args.join(' ')}`);

    const scanOutputForPort = (text: string) => {
      const m = text.match(/(?:localhost|127\.0\.0\.1|0\.0\.0\.0):(\d{4,5})/i);
      if (m) {
        const parsedPort = Number(m[1]);
        if (parsedPort >= 1024 && parsedPort <= 65535 && parsedPort !== 3000) {
          managed.detectedPort = parsedPort;
          managed.ready = true;
        }
      }
    };

    child.stdout?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      scanOutputForPort(text);
      pushWorkspaceLog(target.workspaceKey, 'stdout', text);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      scanOutputForPort(text);
      pushWorkspaceLog(target.workspaceKey, 'stderr', text);
    });
    child.on('exit', (code) => {
      if (runningServers.get(target.workspaceKey)?.child === child) {
        runningServers.delete(target.workspaceKey);
      }
      pushWorkspaceLog(target.workspaceKey, 'system', `Local server "${scriptName}" exited (code ${code ?? 0}).`);
    });

    // Wait briefly (up to 3.5s) to detect fast boot readiness without hanging HTTP response
    for (let i = 0; i < 10; i++) {
      if (!runningServers.has(target.workspaceKey)) break;
      const probePort = managed.detectedPort || managed.port;
      if (await probeLocalPort(probePort)) {
        managed.ready = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 350));
    }

    const status = await inspectWorkspaceOnDisk(target.workspaceKey, target.workspaceDir, target.fullName);
    res.json(status);
  });

  // 8. Stop Running Localhost Server
  app.post('/api/host/server/stop', async (req: Request, res: Response) => {
    const body = req.body as { owner?: string; repo?: string };
    const target = parseValidatedRepo(body.owner, body.repo);
    if (!target) {
      res.status(400).json({ error: 'Invalid owner or repository name.' });
      return;
    }
    await stopManagedServer(target.workspaceKey);
    const status = await inspectWorkspaceOnDisk(target.workspaceKey, target.workspaceDir, target.fullName);
    res.json(status);
  });

  // 8b. Universal Repo Requirements & Direct Tools Inspector (works for ANY repo before or after clone)
  app.post('/api/host/inspect', async (req: Request, res: Response) => {
    const body = req.body as {
      owner?: string;
      repo?: string;
      branch?: string;
      description?: string;
      rootNames?: string[];
      packageJson?: Record<string, unknown> | null;
    };
    const target = parseValidatedRepo(body.owner, body.repo);
    if (!target) {
      res.status(400).json({ error: 'Invalid owner or repository name.' });
      return;
    }
    const branch = String(body.branch ?? 'main').trim() || 'main';
    if (!SAFE_BRANCH_RE.test(branch) || branch.includes('..')) {
      res.status(400).json({ error: 'Invalid branch name.' });
      return;
    }

    const blueprint = await buildUniversalBlueprint({
      owner: target.owner,
      repo: target.repo,
      branch,
      workspaceKey: target.workspaceKey,
      workspaceDir: target.workspaceDir,
      description: typeof body.description === 'string' ? body.description : undefined,
      rootNames: Array.isArray(body.rootNames) ? body.rootNames.map((n) => String(n)).slice(0, 200) : undefined,
      packageJsonOverride:
        body.packageJson && typeof body.packageJson === 'object'
          ? (body.packageJson as {
              name?: string;
              version?: string;
              description?: string;
              engines?: Record<string, string>;
              scripts?: Record<string, string>;
              dependencies?: Record<string, string>;
              devDependencies?: Record<string, string>;
            })
          : null,
    });
    res.json(blueprint);
  });

  // 8c. 1-Click Universal Auto-Launch: clones if needed, optionally installs deps, boots optimal localhost server
  app.post('/api/host/auto-launch', async (req: Request, res: Response) => {
    const body = req.body as {
      owner?: string;
      repo?: string;
      branch?: string;
      installDeps?: boolean;
      preferredMode?: 'static' | 'script' | 'python';
      scriptName?: string;
    };
    const target = parseValidatedRepo(body.owner, body.repo);
    if (!target) {
      res.status(400).json({ error: 'Invalid owner or repository name.' });
      return;
    }
    const branch = String(body.branch ?? '').trim();
    if (branch && (!SAFE_BRANCH_RE.test(branch) || branch.includes('..'))) {
      res.status(400).json({ error: 'Invalid branch name.' });
      return;
    }

    const hub = getLogHub(target.workspaceKey);
    if (hub.busyAction) {
      res.status(409).json({ error: `Workspace is busy running "${hub.busyAction}".` });
      return;
    }

    hub.busyAction = 'auto-launch';
    try {
      // Step 1: Ensure mounted on host disk (skip git clone for local uploaded/template workspaces)
      if (!isWorkspaceMounted(target.workspaceDir)) {
        if (target.owner === 'local') {
          res.status(400).json({ error: 'Upload or mount the local workspace first.' });
          return;
        }
        if (fs.existsSync(target.workspaceDir)) {
          await fsp.rm(target.workspaceDir, { recursive: true, force: true });
        }
        const repoUrl = `https://github.com/${target.owner}/${target.repo}.git`;
        const cloneArgs = ['clone', '--depth', '1', '--single-branch'];
        if (branch) cloneArgs.push('--branch', branch);
        cloneArgs.push('--', repoUrl, target.workspaceDir);
        pushWorkspaceLog(target.workspaceKey, 'system', `$ git clone --depth 1 ${repoUrl}`);
        const cloneRes = await runSpawnPromise(BINARIES.git, cloneArgs, HOST_WORKSPACES_ROOT, target.workspaceKey, 90_000);
        if (cloneRes.exitCode !== 0) {
          res.status(502).json({ error: `Unable to clone ${target.fullName} (exit ${cloneRes.exitCode}).` });
          return;
        }
      }

      // Step 2: Optional dependency install when requested and package.json exists
      const hasPkg = fs.existsSync(path.join(target.workspaceDir, 'package.json'));
      const hasMods = fs.existsSync(path.join(target.workspaceDir, 'node_modules'));
      if (body.installDeps && hasPkg && !hasMods) {
        const bin = BINARIES.bun || BINARIES.npm;
        const args = BINARIES.bun ? ['install'] : ['install', '--no-audit', '--no-fund'];
        pushWorkspaceLog(target.workspaceKey, 'system', `$ ${BINARIES.bun ? 'bun' : 'npm'} install`);
        await runSpawnPromise(bin, args, target.workspaceDir, target.workspaceKey, 150_000);
      }

      // Step 3: Inspect & launch best available localhost server
      const blueprint = await buildUniversalBlueprint({
        owner: target.owner,
        repo: target.repo,
        branch: branch || 'main',
        workspaceKey: target.workspaceKey,
        workspaceDir: target.workspaceDir,
      });

      const launchMode = body.preferredMode || blueprint.primaryLaunch.mode;
      await stopManagedServer(target.workspaceKey);
      if (runningServers.size >= MAX_ACTIVE_SERVERS) {
        const oldestKey = runningServers.keys().next().value;
        if (oldestKey) await stopManagedServer(oldestKey);
      }

      const port = await allocateManagedPort();
      if (launchMode === 'python' && BINARIES.python3) {
        const child = spawn(BINARIES.python3, ['-m', 'http.server', String(port), '--bind', '127.0.0.1'], {
          cwd: target.workspaceDir,
          shell: false,
          env: buildSanitizedEnv(target.workspaceDir, port),
        });
        const managed: ManagedHostServer = {
          workspaceKey: target.workspaceKey,
          repoFullName: target.fullName,
          mode: 'python',
          scriptName: 'python3 -m http.server',
          port,
          detectedPort: port,
          startedAt: new Date().toISOString(),
          pid: child.pid ?? null,
          ready: false,
          child,
          staticServer: null,
        };
        runningServers.set(target.workspaceKey, managed);
        pushWorkspaceLog(target.workspaceKey, 'system', `$ python3 -m http.server ${port} --bind 127.0.0.1`);
        child.stdout?.on('data', (c: Buffer) => pushWorkspaceLog(target.workspaceKey, 'stdout', c.toString('utf8')));
        child.stderr?.on('data', (c: Buffer) => pushWorkspaceLog(target.workspaceKey, 'stderr', c.toString('utf8')));
        child.on('exit', () => {
          if (runningServers.get(target.workspaceKey)?.child === child) runningServers.delete(target.workspaceKey);
        });
        for (let i = 0; i < 8; i++) {
          if (await probeLocalPort(port)) {
            managed.ready = true;
            break;
          }
          await new Promise((r) => setTimeout(r, 250));
        }
      } else if (launchMode === 'script' && hasPkg && fs.existsSync(path.join(target.workspaceDir, 'node_modules'))) {
        const pkg = await readPackageJsonFromDisk(target.workspaceDir);
        const scriptName = body.scriptName || blueprint.primaryLaunch.scriptName || 'dev';
        if (pkg?.scripts && Object.prototype.hasOwnProperty.call(pkg.scripts, scriptName)) {
          const scriptCmd = pkg.scripts[scriptName] || '';
          const args = ['run', scriptName];
          if (/\bvite\b/i.test(scriptCmd) && !scriptCmd.includes('--port')) {
            args.push('--', '--port', String(port), '--host', '127.0.0.1');
          } else if (/\bnext\s+dev\b/i.test(scriptCmd) && !scriptCmd.includes('-p ')) {
            args.push('--', '-p', String(port), '-H', '127.0.0.1');
          }
          const child = spawn(BINARIES.npm, args, {
            cwd: target.workspaceDir,
            shell: false,
            env: buildSanitizedEnv(target.workspaceDir, port),
          });
          const managed: ManagedHostServer = {
            workspaceKey: target.workspaceKey,
            repoFullName: target.fullName,
            mode: 'script',
            scriptName,
            port,
            detectedPort: null,
            startedAt: new Date().toISOString(),
            pid: child.pid ?? null,
            ready: false,
            child,
            staticServer: null,
          };
          runningServers.set(target.workspaceKey, managed);
          pushWorkspaceLog(target.workspaceKey, 'system', `$ PORT=${port} npm ${args.join(' ')}`);
          const scanPort = (txt: string) => {
            const m = txt.match(/(?:localhost|127\.0\.0\.1|0\.0\.0\.0):(\d{4,5})/i);
            if (m) {
              const p = Number(m[1]);
              if (p >= 1024 && p <= 65535 && p !== 3000) {
                managed.detectedPort = p;
                managed.ready = true;
              }
            }
          };
          child.stdout?.on('data', (c: Buffer) => {
            const t = c.toString('utf8');
            scanPort(t);
            pushWorkspaceLog(target.workspaceKey, 'stdout', t);
          });
          child.stderr?.on('data', (c: Buffer) => {
            const t = c.toString('utf8');
            scanPort(t);
            pushWorkspaceLog(target.workspaceKey, 'stderr', t);
          });
          child.on('exit', () => {
            if (runningServers.get(target.workspaceKey)?.child === child) runningServers.delete(target.workspaceKey);
          });
          for (let i = 0; i < 8; i++) {
            if (await probeLocalPort(managed.detectedPort || managed.port)) {
              managed.ready = true;
              break;
            }
            await new Promise((r) => setTimeout(r, 350));
          }
        } else {
          await startBuiltInStaticServer(target.workspaceKey, target.fullName, target.workspaceDir, port);
        }
      } else {
        await startBuiltInStaticServer(target.workspaceKey, target.fullName, target.workspaceDir, port);
      }

      const [status, refreshedBlueprint] = await Promise.all([
        inspectWorkspaceOnDisk(target.workspaceKey, target.workspaceDir, target.fullName),
        buildUniversalBlueprint({
          owner: target.owner,
          repo: target.repo,
          branch: branch || 'main',
          workspaceKey: target.workspaceKey,
          workspaceDir: target.workspaceDir,
        }),
      ]);
      res.json({ status, blueprint: refreshedBlueprint });
    } finally {
      hub.busyAction = null;
    }
  });

  // 8d. Upload Local Folder / ZIP / Template Workspace Directly onto Host Disk
  app.post('/api/host/upload-workspace', async (req: Request, res: Response) => {
    const body = req.body as {
      owner?: string;
      repo?: string;
      files?: Array<{ path?: string; content?: string }>;
      autoStartStatic?: boolean;
    };
    const target = parseValidatedRepo(body.owner || 'local', body.repo);
    if (!target) {
      res.status(400).json({ error: 'Invalid workspace name.' });
      return;
    }
    const rawFiles = Array.isArray(body.files) ? body.files : [];
    if (rawFiles.length === 0 || rawFiles.length > 150) {
      res.status(400).json({ error: 'Provide between 1 and 150 files for local workspace mount.' });
      return;
    }

    await stopManagedServer(target.workspaceKey);
    await fsp.rm(target.workspaceDir, { recursive: true, force: true });
    await fsp.mkdir(target.workspaceDir, { recursive: true });

    let totalBytes = 0;
    let writtenCount = 0;
    for (const f of rawFiles) {
      const rel = String(f.path ?? '').trim();
      const content = typeof f.content === 'string' ? f.content : '';
      if (!rel || content.length > 512_000) continue;
      totalBytes += content.length;
      if (totalBytes > 6_000_000) break;
      const resolved = resolveConfinedFile(target.workspaceDir, rel);
      if (!resolved) continue;
      await fsp.mkdir(path.dirname(resolved), { recursive: true });
      await fsp.writeFile(resolved, content, 'utf8');
      writtenCount += 1;
    }

    await fsp.writeFile(
      path.join(target.workspaceDir, '.local-workspace'),
      JSON.stringify({ repo: target.fullName, mountedAt: new Date().toISOString(), files: writtenCount }),
      'utf8'
    );
    pushWorkspaceLog(
      target.workspaceKey,
      'system',
      `Mounted local workspace ${target.fullName} (${writtenCount} files, ${Math.round(totalBytes / 1024)} KB) on host disk.`
    );

    if (body.autoStartStatic) {
      if (runningServers.size >= MAX_ACTIVE_SERVERS) {
        const oldestKey = runningServers.keys().next().value;
        if (oldestKey) await stopManagedServer(oldestKey);
      }
      const port = await allocateManagedPort();
      await startBuiltInStaticServer(target.workspaceKey, target.fullName, target.workspaceDir, port);
    }

    const [status, blueprint] = await Promise.all([
      inspectWorkspaceOnDisk(target.workspaceKey, target.workspaceDir, target.fullName),
      buildUniversalBlueprint({
        owner: target.owner,
        repo: target.repo,
        branch: 'local',
        workspaceKey: target.workspaceKey,
        workspaceDir: target.workspaceDir,
      }),
    ]);
    res.json({ status, blueprint, writtenCount });
  });

  // 8e. Live Managed Port Scanner (lists all active localhost ports across workspaces)
  app.get('/api/host/ports', async (_req: Request, res: Response) => {
    const active = await Promise.all(
      Array.from(runningServers.values()).map(async (srv) => {
        const port = srv.detectedPort || srv.port;
        const ready = await probeLocalPort(port);
        srv.ready = ready;
        return {
          workspaceKey: srv.workspaceKey,
          repoFullName: srv.repoFullName,
          port,
          mode: srv.mode,
          scriptName: srv.scriptName,
          ready,
          previewUrl: `/host-preview/${srv.workspaceKey}/`,
        };
      })
    );
    res.json({ ports: active });
  });

  // 9. Safe Localhost Preview Reverse Proxy (Zero SSRF — ONLY registered managed localhost ports)
  const previewRouter = express.Router();
  const CONSOLE_BRIDGE_SCRIPT = `<script>(function(){if(window.__frConsoleHooked)return;window.__frConsoleHooked=true;function send(level,args){try{var text=Array.prototype.slice.call(args).map(function(a){if(typeof a==='string')return a;try{return JSON.stringify(a);}catch(_){return String(a);}}).join(' ');window.parent.postMessage({source:'forgerunner-preview',level:level,text:text.slice(0,800)},'*');}catch(_){}}['log','info','warn','error'].forEach(function(lv){var orig=console[lv];console[lv]=function(){send(lv,arguments);if(orig)orig.apply(console,arguments);};});window.addEventListener('error',function(e){send('error',[e.message||'Runtime error']);});})();</script>`;

  const handleLocalPreview = async (req: Request, res: Response) => {
    const workspaceKey = String(req.params.workspaceKey ?? '');
    const managed = runningServers.get(workspaceKey);
    if (!managed) {
      res.status(404).send(
        '<!doctype html><html><body style="font-family:system-ui;background:#0f172a;color:#e2e8f0;padding:32px"><h3>No active localhost server for this workspace</h3><p>Click "Boot Localhost Server" to launch the live server.</p></body></html>'
      );
      return;
    }

    const targetPort = managed.detectedPort || managed.port;
    const prefix = `/host-preview/${workspaceKey}`;
    const originalUrl = req.originalUrl;
    const remainder = originalUrl.startsWith(prefix) ? originalUrl.slice(prefix.length) : '/';
    const forwardPath = remainder.startsWith('/') ? remainder : `/${remainder}`;

    const upstreamUrl = new URL(forwardPath, `http://127.0.0.1:${targetPort}`);
    if (upstreamUrl.hostname !== '127.0.0.1' || Number(upstreamUrl.port) !== targetPort) {
      res.status(400).send('Invalid preview path');
      return;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      const headers: Record<string, string> = {};
      if (typeof req.headers.accept === 'string') headers.accept = req.headers.accept;
      if (typeof req.headers['content-type'] === 'string') headers['content-type'] = req.headers['content-type'];

      const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
      const upstream = await fetch(upstreamUrl.toString(), {
        method: req.method,
        headers,
        body: hasBody && req.body !== undefined ? JSON.stringify(req.body) : undefined,
        redirect: 'manual',
        signal: controller.signal,
      });

      const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
      res.status(upstream.status);
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'no-cache');

      const location = upstream.headers.get('location');
      if (location && location.startsWith('/')) {
        res.setHeader('Location', `${prefix}${location}`);
      }

      if (contentType.includes('text/html')) {
        let html = await upstream.text();
        const baseTag = `<base href="${prefix}/" />`;
        if (!/<base\s/i.test(html)) {
          if (/<head[^>]*>/i.test(html)) {
            html = html.replace(/<head([^>]*)>/i, `<head$1>${baseTag}${CONSOLE_BRIDGE_SCRIPT}`);
          } else {
            html = `${baseTag}${CONSOLE_BRIDGE_SCRIPT}${html}`;
          }
        } else if (/<head[^>]*>/i.test(html)) {
          html = html.replace(/<head([^>]*)>/i, `<head$1>${CONSOLE_BRIDGE_SCRIPT}`);
        }
        // Rewrite root-relative src="/..." and href="/..." so local framework assets resolve cleanly through the proxy
        html = html.replace(/(src|href)=(["'])\/(?!\/|host-preview\/)/gi, `$1=$2${prefix}/`);
        res.send(html);
        return;
      }

      const buf = Buffer.from(await upstream.arrayBuffer());
      res.send(buf);
    } catch {
      res.status(502).send(
        `<!doctype html><html><body style="font-family:system-ui;background:#0f172a;color:#e2e8f0;padding:32px"><h3>Localhost server on 127.0.0.1:${targetPort} is still booting...</h3><p>Watch the live terminal below and click Refresh once ready.</p></body></html>`
      );
    } finally {
      clearTimeout(timeout);
    }
  };

  previewRouter.all('/:workspaceKey', handleLocalPreview);
  previewRouter.all('/:workspaceKey/*', handleLocalPreview);

  app.use('/host-preview', previewRouter);
}
