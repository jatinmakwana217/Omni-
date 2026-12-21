import JSZip from 'jszip';

export interface QuickLaunchTemplate {
  id: string;
  name: string;
  slug: string;
  stack: string;
  description: string;
  entryFile: string;
  preferredScreen: 'localhost' | 'gui' | 'html';
  files: Record<string, string>;
}

const IGNORED_PATH_RE = /(^|\/)(\.git|node_modules|dist|build|\.next|__pycache__|\.venv)(\/|$)/i;
const TEXT_EXT_RE =
  /\.(html?|css|scss|less|js|mjs|cjs|jsx|ts|tsx|json|md|txt|py|sh|yml|yaml|toml|env|example|xml|svg|sql|c|h|cpp|hpp|rs|go|java|php|rb|lua|makefile|dockerfile)$/i;

function sanitizeRelativePath(raw: string): string | null {
  const normalized = raw.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
  if (!normalized || normalized.includes('..') || normalized.includes('\0')) return null;
  if (IGNORED_PATH_RE.test(normalized)) return null;
  return normalized;
}

function stripSharedTopFolder(paths: string[]): Map<string, string> {
  const map = new Map<string, string>();
  if (paths.length === 0) return map;
  const firstSegments = paths.map((p) => (p.includes('/') ? p.split('/')[0] : ''));
  const candidate = firstSegments[0];
  const allSharePrefix = Boolean(candidate) && firstSegments.every((seg) => seg === candidate);
  for (const p of paths) {
    map.set(p, allSharePrefix ? p.slice(candidate.length + 1) : p);
  }
  return map;
}

function isLikelyTextFile(name: string): boolean {
  const base = name.split('/').pop() || name;
  if (/^(dockerfile|makefile|readme|license|\.env.*|\.gitignore)$/i.test(base)) return true;
  return TEXT_EXT_RE.test(base);
}

export async function extractZipToWorkspace(file: File): Promise<{
  projectSlug: string;
  files: Record<string, string>;
}> {
  const zip = await JSZip.loadAsync(file);
  const rawPaths: string[] = [];
  zip.forEach((relPath, entry) => {
    if (!entry.dir) {
      const clean = sanitizeRelativePath(relPath);
      if (clean && isLikelyTextFile(clean)) {
        rawPaths.push(clean);
      }
    }
  });

  const stripped = stripSharedTopFolder(rawPaths);
  const files: Record<string, string> = {};
  let count = 0;

  for (const [origPath, cleanPath] of stripped.entries()) {
    if (!cleanPath || count >= 120) continue;
    const entry = zip.file(origPath);
    if (!entry) continue;
    const content = await entry.async('string');
    if (content.length > 400_000) continue;
    files[cleanPath] = content;
    count += 1;
  }

  const slug =
    file.name
      .replace(/\.zip$/i, '')
      .replace(/[^a-zA-Z0-9_.-]+/g, '-')
      .replace(/^[-.]+|[-.]+$/g, '')
      .slice(0, 48) || 'uploaded-zip';

  return { projectSlug: slug, files };
}

export async function readLocalFolderFiles(fileList: FileList): Promise<{
  projectSlug: string;
  files: Record<string, string>;
}> {
  const items = Array.from(fileList);
  const pathPairs: Array<{ file: File; rawPath: string }> = [];
  for (const f of items) {
    const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
    const clean = sanitizeRelativePath(rel);
    if (clean && isLikelyTextFile(clean) && f.size <= 400_000) {
      pathPairs.push({ file: f, rawPath: clean });
    }
  }

  const stripped = stripSharedTopFolder(pathPairs.map((p) => p.rawPath));
  const files: Record<string, string> = {};
  let count = 0;

  for (const item of pathPairs) {
    if (count >= 120) break;
    const cleanPath = stripped.get(item.rawPath);
    if (!cleanPath) continue;
    files[cleanPath] = await item.file.text();
    count += 1;
  }

  const firstRel = (items[0] as File & { webkitRelativePath?: string } | undefined)?.webkitRelativePath || '';
  const folderName = firstRel.includes('/') ? firstRel.split('/')[0] : 'local-folder';
  const slug =
    folderName
      .replace(/[^a-zA-Z0-9_.-]+/g, '-')
      .replace(/^[-.]+|[-.]+$/g, '')
      .slice(0, 48) || 'local-folder';

  return { projectSlug: slug, files };
}

export async function exportWorkspaceAsZip(
  projectName: string,
  files: Record<string, string>
): Promise<void> {
  const zip = new JSZip();
  for (const [filePath, content] of Object.entries(files)) {
    const clean = sanitizeRelativePath(filePath);
    if (!clean) continue;
    const dataUrlMatch = content.match(/^data:[^;]+;base64,([A-Za-z0-9+/=]+)$/);
    if (dataUrlMatch) {
      zip.file(clean, dataUrlMatch[1], { base64: true });
    } else {
      zip.file(clean, content);
    }
  }
  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeName = projectName.replace(/[^a-zA-Z0-9_.-]+/g, '-').slice(0, 60) || 'workspace';
  a.href = url;
  a.download = `${safeName}.zip`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const CLIENT_CONSOLE_HOOK = `<script>(function(){if(window.__frConsoleHooked)return;window.__frConsoleHooked=true;function send(level,args){try{var text=Array.prototype.slice.call(args).map(function(a){if(typeof a==='string')return a;try{return JSON.stringify(a);}catch(_){return String(a);}}).join(' ');window.parent.postMessage({source:'forgerunner-preview',level:level,text:text.slice(0,800)},'*');}catch(_){}}['log','info','warn','error'].forEach(function(lv){var orig=console[lv];console[lv]=function(){send(lv,arguments);if(orig)orig.apply(console,arguments);};});window.addEventListener('error',function(e){send('error',[e.message||'Runtime error']);});})();</script>`;

export function buildInlinedHtmlPreview(
  entryHtmlPath: string,
  files: Record<string, string>
): string {
  let html = files[entryHtmlPath] ?? '';
  const dirPrefix = entryHtmlPath.includes('/')
    ? entryHtmlPath.slice(0, entryHtmlPath.lastIndexOf('/') + 1)
    : '';

  const resolveVirtualFile = (ref: string): string | null => {
    const clean = ref.replace(/^\.\//, '').replace(/^\//, '').split('?')[0].split('#')[0];
    if (files[dirPrefix + clean] !== undefined) return files[dirPrefix + clean];
    if (files[clean] !== undefined) return files[clean];
    return null;
  };

  // Inline local <link rel="stylesheet" href="...">
  html = html.replace(
    /<link\s+[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["'][^>]*\/?>/gi,
    (match, href: string) => {
      if (/^https?:\/\//i.test(href)) return match;
      const css = resolveVirtualFile(href);
      return css !== null ? `<style>\n${css}\n</style>` : match;
    }
  );

  // Inline local <script src="..."></script>
  html = html.replace(
    /<script\s+[^>]*src=["']([^"']+)["'][^>]*>\s*<\/script>/gi,
    (match, src: string) => {
      if (/^https?:\/\//i.test(src)) return match;
      const js = resolveVirtualFile(src);
      return js !== null ? `<script>\n${js}\n</script>` : match;
    }
  );

  if (/<head[^>]*>/i.test(html)) {
    html = html.replace(/<head([^>]*)>/i, `<head$1>${CLIENT_CONSOLE_HOOK}`);
  } else {
    html = `${CLIENT_CONSOLE_HOOK}${html}`;
  }
  return html;
}

export const QUICK_LAUNCH_TEMPLATES: QuickLaunchTemplate[] = [
  {
    id: 'neon-arcade-game',
    name: 'Space Runner 60FPS Game',
    slug: 'space-runner-game',
    stack: 'HTML5 Canvas / JS Game',
    description: 'Interactive 60 FPS arcade game with keyboard & pointer controls, particles, and live score HUD.',
    entryFile: 'index.html',
    preferredScreen: 'gui',
    files: {
      'index.html': `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Space Runner 60FPS — Live Game Sandbox</title>
  <link rel="stylesheet" href="styles.css" />
</head>
<body>
  <div class="hud">
    <div><strong>SPACE RUNNER</strong> · Use Arrow Keys / W-S / Mouse</div>
    <div id="score">SCORE: 0 · BEST: 0</div>
  </div>
  <canvas id="game" width="760" height="400"></canvas>
  <script src="game.js"></script>
</body>
</html>`,
      'styles.css': `* { box-sizing: border-box; }
body { margin: 0; background: #020617; color: #f8fafc; font-family: system-ui, sans-serif; display: flex; flex-direction: column; align-items: center; justify-content: center; min-height: 100vh; padding: 12px; }
.hud { width: 100%; max-width: 760px; display: flex; justify-content: space-between; font-size: 13px; font-family: ui-monospace, monospace; color: #93c5fd; margin-bottom: 8px; }
canvas { width: 100%; max-width: 760px; height: auto; border: 1px solid #1e293b; border-radius: 10px; background: radial-gradient(circle at 20% 50%, #0f172a, #020617); cursor: crosshair; }`,
      'game.js': `const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const scoreEl = document.getElementById('score');

let player = { x: 80, y: 200, vy: 0, r: 12 };
let keys = {};
let obstacles = [];
let stars = Array.from({ length: 48 }, () => ({ x: Math.random() * 760, y: Math.random() * 400, s: 1 + Math.random() * 2 }));
let score = 0, best = 0, frame = 0, alive = true;

console.log('Space Runner 60FPS engine initialized');

window.addEventListener('keydown', (e) => {
  keys[e.key] = true;
  if (!alive && (e.key === ' ' || e.key === 'Enter')) reset();
});
window.addEventListener('keyup', (e) => (keys[e.key] = false));
canvas.addEventListener('mousemove', (e) => {
  const rect = canvas.getBoundingClientRect();
  player.y = ((e.clientY - rect.top) / rect.height) * canvas.height;
});
canvas.addEventListener('click', () => { if (!alive) reset(); });

function reset() {
  obstacles = []; score = 0; frame = 0; alive = true; player.y = 200;
  console.log('New game started');
}

function loop() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  for (const st of stars) {
    st.x -= st.s * 1.4;
    if (st.x < 0) { st.x = canvas.width; st.y = Math.random() * canvas.height; }
    ctx.fillStyle = 'rgba(148,163,184,0.65)';
    ctx.fillRect(st.x, st.y, st.s, st.s);
  }

  if (alive) {
    frame++;
    if (keys['ArrowUp'] || keys['w']) player.y -= 5.2;
    if (keys['ArrowDown'] || keys['s']) player.y += 5.2;
    player.y = Math.max(16, Math.min(canvas.height - 16, player.y));

    if (frame % 26 === 0) {
      obstacles.push({ x: canvas.width + 20, y: 24 + Math.random() * (canvas.height - 48), r: 12 + Math.random() * 14, vx: 4.2 + Math.min(4, score / 400) });
    }
    score += 1;
    if (score > best) best = score;
    scoreEl.textContent = 'SCORE: ' + score + ' · BEST: ' + best;
  }

  for (let i = obstacles.length - 1; i >= 0; i--) {
    const ob = obstacles[i];
    if (alive) ob.x -= ob.vx;
    ctx.beginPath();
    ctx.arc(ob.x, ob.y, ob.r, 0, Math.PI * 2);
    ctx.fillStyle = '#f97316';
    ctx.fill();
    const dx = player.x - ob.x, dy = player.y - ob.y;
    if (alive && Math.hypot(dx, dy) < player.r + ob.r - 3) {
      alive = false;
      console.warn('Collision at score ' + score + ' — click or press Space to restart');
    }
    if (ob.x < -40) obstacles.splice(i, 1);
  }

  ctx.beginPath();
  ctx.moveTo(player.x + 16, player.y);
  ctx.lineTo(player.x - 12, player.y - 11);
  ctx.lineTo(player.x - 8, player.y);
  ctx.lineTo(player.x - 12, player.y + 11);
  ctx.closePath();
  ctx.fillStyle = alive ? '#38bdf8' : '#ef4444';
  ctx.fill();

  if (!alive) {
    ctx.fillStyle = 'rgba(2,6,23,0.72)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 24px system-ui';
    ctx.textAlign = 'center';
    ctx.fillText('GAME OVER · SCORE ' + score, canvas.width / 2, 185);
    ctx.font = '14px ui-monospace, monospace';
    ctx.fillStyle = '#93c5fd';
    ctx.fillText('Click canvas or press SPACE to play again', canvas.width / 2, 220);
  }
  requestAnimationFrame(loop);
}
loop();`,
    },
  },
  {
    id: 'node-realtime-api',
    name: 'Node.js Live API + Web UI',
    slug: 'node-live-api',
    stack: 'Node.js v22 HTTP Server',
    description: 'Zero-dependency real Node.js API server & interactive web UI booted directly on localhost.',
    entryFile: 'server.js',
    preferredScreen: 'localhost',
    files: {
      'package.json': JSON.stringify(
        {
          name: 'node-live-api',
          version: '1.0.0',
          description: 'Real localhost Node.js API server with live dashboard',
          scripts: {
            start: 'node server.js',
            dev: 'node server.js',
          },
        },
        null,
        2
      ),
      'server.js': `const http = require('node:http');
const os = require('node:os');

const PORT = Number(process.env.PORT) || 4100;
let requestCount = 0;

const server = http.createServer((req, res) => {
  requestCount += 1;
  if (req.url === '/api/ping') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      requestCount,
      nodeVersion: process.version,
      freeMemMb: Math.round(os.freemem() / 1048576),
      timestamp: new Date().toISOString(),
    }));
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(\`<!doctype html><html><head><meta charset="utf-8"><style>
    body{font-family:system-ui;background:#0f172a;color:#f8fafc;padding:28px;margin:0}
    .card{max-width:560px;margin:0 auto;background:#1e293b;border:1px solid #334155;border-radius:12px;padding:20px}
    button{background:#2563eb;color:#fff;border:0;border-radius:8px;padding:8px 14px;font-weight:600;cursor:pointer}
    pre{background:#020617;padding:12px;border-radius:8px;color:#34d399;font-size:12px;overflow:auto}
  </style></head><body><div class="card">
    <h2>Live Node.js Server on 127.0.0.1:\${PORT}</h2>
    <p>Real process PID \${process.pid} · Requests served: \${requestCount}</p>
    <button onclick="ping()">Call GET /api/ping</button>
    <pre id="out">Click button to call live Node API...</pre>
  </div><script>
    async function ping(){
      const r = await fetch('api/ping');
      const d = await r.json();
      console.log('API ping response:', d);
      document.getElementById('out').textContent = JSON.stringify(d, null, 2);
    }
  </script></body></html>\`);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('Node API server listening on http://127.0.0.1:' + PORT);
});`,
    },
  },
  {
    id: 'python-host-tool',
    name: 'Python 3 System Runner',
    slug: 'python-system-tool',
    stack: 'Python 3.11 + HTTP UI',
    description: 'Real Python 3 script executed natively on the host plus an instant Python web page.',
    entryFile: 'main.py',
    preferredScreen: 'localhost',
    files: {
      'main.py': `import os, platform, sys, time

print("=== Python 3 Localhost Execution Engine ===")
print(f"Python:   {sys.version.split()[0]}")
print(f"Platform: {platform.system()} {platform.machine()}")
print(f"CPUs:     {os.cpu_count()}")
print(f"CWD:      {os.getcwd()}")
print(f"Time:     {time.strftime('%Y-%m-%d %H:%M:%S')}")

primes = [n for n in range(2, 80) if all(n % d != 0 for d in range(2, int(n**0.5) + 1))]
print(f"Computed primes (<80): {primes}")
`,
      'index.html': `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Python 3 Workspace</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #0f172a; color: #f8fafc; padding: 28px; margin: 0; }
    .box { max-width: 580px; margin: 0 auto; background: #1e293b; border: 1px solid #334155; border-radius: 12px; padding: 20px; }
    code { color: #38bdf8; font-family: ui-monospace, monospace; }
  </style>
</head>
<body>
  <div class="box">
    <h2>Python 3 Localhost Workspace Ready</h2>
    <p>Click <strong>Run main.py Directly</strong> in Direct Tools or type <code>python3 main.py</code> in the terminal to run real Python 3.11 code on this host.</p>
  </div>
</body>
</html>`,
    },
  },
  {
    id: 'multi-file-web-app',
    name: 'Multi-File Interactive Web App',
    slug: 'interactive-web-app',
    stack: 'HTML5 + CSS3 + ES6 Modules',
    description: 'Multi-file web dashboard demonstrating hot-edit live preview, responsive frames, and console logging.',
    entryFile: 'index.html',
    preferredScreen: 'localhost',
    files: {
      'index.html': `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Live Multi-File Web App</title>
  <link rel="stylesheet" href="styles.css" />
</head>
<body>
  <main class="shell">
    <h1>Multi-File Web Sandbox</h1>
    <p class="lead">Edit <code>index.html</code>, <code>styles.css</code>, or <code>app.js</code> and click Save Disk to watch this localhost app update.</p>
    <div class="row">
      <input id="taskInput" placeholder="Add a quick task..." />
      <button id="addBtn">Add Task</button>
    </div>
    <ul id="list"></ul>
  </main>
  <script src="app.js"></script>
</body>
</html>`,
      'styles.css': `body { margin: 0; padding: 24px; background: #f8fafc; color: #0f172a; font-family: system-ui, sans-serif; }
.shell { max-width: 520px; margin: 0 auto; background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 20px; }
h1 { font-size: 18px; margin: 0 0 6px; }
.lead { font-size: 13px; color: #475569; margin: 0 0 14px; }
.row { display: flex; gap: 8px; }
input { flex: 1; padding: 8px 10px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 13px; }
button { background: #2563eb; color: #fff; border: 0; border-radius: 8px; padding: 8px 14px; font-size: 13px; font-weight: 600; cursor: pointer; }
ul { list-style: none; padding: 0; margin: 14px 0 0; display: grid; gap: 6px; }
li { padding: 8px 10px; background: #f1f5f9; border-radius: 8px; font-size: 13px; display: flex; justify-content: space-between; }`,
      'app.js': `const input = document.getElementById('taskInput');
const btn = document.getElementById('addBtn');
const list = document.getElementById('list');
const tasks = ['Test Responsive Frames (Mobile / Tablet / Desktop)', 'Inspect Console Output in DevTools Drawer'];

function render() {
  list.innerHTML = '';
  tasks.forEach((t, idx) => {
    const li = document.createElement('li');
    li.textContent = t;
    const del = document.createElement('button');
    del.textContent = 'Done';
    del.style.background = '#059669';
    del.style.padding = '4px 8px';
    del.style.fontSize = '11px';
    del.onclick = () => { tasks.splice(idx, 1); console.log('Completed task:', t); render(); };
    li.appendChild(del);
    list.appendChild(li);
  });
}

btn.onclick = () => {
  const val = input.value.trim();
  if (!val) return;
  tasks.unshift(val);
  input.value = '';
  console.log('Added task:', val);
  render();
};

console.info('Interactive Web App booted with ' + tasks.length + ' items');
render();`,
    },
  },
];
