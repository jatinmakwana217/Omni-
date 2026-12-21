export interface ParsedCodeBlock {
  id: string;
  language: string;
  filename: string;
  code: string;
}

export interface MarkdownSegment {
  type: 'text' | 'code';
  content: string;
  language?: string;
  filename?: string;
  blockIndex?: number;
}

const LANG_TO_EXT: Record<string, string> = {
  ts: 'ts',
  typescript: 'ts',
  tsx: 'tsx',
  js: 'js',
  javascript: 'js',
  jsx: 'jsx',
  py: 'py',
  python: 'py',
  html: 'html',
  css: 'css',
  scss: 'scss',
  json: 'json',
  md: 'md',
  markdown: 'md',
  sh: 'sh',
  bash: 'sh',
  shell: 'sh',
  yaml: 'yml',
  yml: 'yml',
  sql: 'sql',
  go: 'go',
  rust: 'rs',
  rs: 'rs',
  java: 'java',
  cpp: 'cpp',
  c: 'c',
  dockerfile: 'Dockerfile',
  docker: 'Dockerfile',
};

export function sanitizeWorkspaceFilename(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/^['"`]+|['"`]+$/g, '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .replace(/\/+/g, '/')
    .replace(/\0/g, '');

  const parts = cleaned
    .split('/')
    .map((p) => p.trim())
    .filter((p) => p && p !== '.' && p !== '..');

  if (parts.length === 0) return 'snippet.txt';
  return parts
    .map((p) => p.replace(/[^a-zA-Z0-9_.-]/g, '_'))
    .join('/')
    .slice(0, 120);
}

function inferFilenameFromHeader(header: string, code: string, index: number): {
  language: string;
  filename: string;
} {
  const trimmed = header.trim();
  // Match patterns like: `ts file="src/app.ts"`, `html:index.html`, `python main.py`, `file:src/api.ts`
  const fileAttr = trimmed.match(/(?:file|filename|path)\s*[:=]\s*["']?([^\s"']+)["']?/i);
  const colonMatch = trimmed.match(/^([a-zA-Z0-9_+-]+):([^\s]+)$/);
  const tokens = trimmed.split(/\s+/).filter(Boolean);

  let language = 'text';
  let rawPath = '';

  if (fileAttr && fileAttr[1]) {
    rawPath = fileAttr[1];
    language = (tokens[0] && !tokens[0].includes('=') && !tokens[0].includes(':')
      ? tokens[0]
      : rawPath.split('.').pop() || 'text'
    ).toLowerCase();
  } else if (colonMatch) {
    language = colonMatch[1].toLowerCase();
    rawPath = colonMatch[2];
  } else if (tokens.length >= 2 && tokens[1].includes('.')) {
    language = tokens[0].toLowerCase();
    rawPath = tokens[1];
  } else if (tokens.length === 1 && tokens[0].includes('.')) {
    rawPath = tokens[0];
    language = (rawPath.split('.').pop() || 'text').toLowerCase();
  } else if (tokens.length >= 1) {
    language = tokens[0].toLowerCase();
  }

  // Also check first line comment hint like `// file: src/index.ts` or `# file: app.py` or `<!-- file: index.html -->`
  if (!rawPath) {
    const firstLine = code.split(/\r?\n/, 1)[0]?.trim() || '';
    const commentHint = firstLine.match(
      /^(?:\/\/|#|\/\*|<!--)\s*(?:file|filename|path)\s*[:=]\s*([^\s*<>]+?)(?:\s*\*\/|\s*-->)?$/i
    );
    if (commentHint && commentHint[1]) {
      rawPath = commentHint[1];
    }
  }

  if (rawPath) {
    return {
      language,
      filename: sanitizeWorkspaceFilename(rawPath),
    };
  }

  const ext = LANG_TO_EXT[language] || 'txt';
  if (ext === 'Dockerfile') {
    return { language: 'dockerfile', filename: 'Dockerfile' };
  }
  const defaultBase =
    ext === 'html'
      ? index === 0
        ? 'index'
        : `page-${index + 1}`
      : ext === 'css'
        ? 'styles'
        : ext === 'py'
          ? index === 0
            ? 'main'
            : `module-${index + 1}`
          : ext === 'json'
            ? 'config'
            : `snippet-${index + 1}`;
  return {
    language,
    filename: `${defaultBase}.${ext}`,
  };
}

export function splitMarkdownCodeSegments(markdown: string): MarkdownSegment[] {
  if (!markdown) return [];
  const segments: MarkdownSegment[] = [];
  const fenceRe = /```([^\n]*)\n([\s\S]*?)```/g;
  let lastIndex = 0;
  let blockIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = fenceRe.exec(markdown)) !== null) {
    if (match.index > lastIndex) {
      const textChunk = markdown.slice(lastIndex, match.index);
      if (textChunk.trim()) {
        segments.push({ type: 'text', content: textChunk });
      }
    }
    const header = match[1] || '';
    const code = match[2].replace(/\n$/, '');
    const inferred = inferFilenameFromHeader(header, code, blockIndex);
    segments.push({
      type: 'code',
      content: code,
      language: inferred.language,
      filename: inferred.filename,
      blockIndex,
    });
    blockIndex += 1;
    lastIndex = fenceRe.lastIndex;
  }

  if (lastIndex < markdown.length) {
    const tail = markdown.slice(lastIndex);
    if (tail.trim()) {
      segments.push({ type: 'text', content: tail });
    }
  }

  return segments;
}

export function extractCodeBlocksAsFiles(markdown: string): ParsedCodeBlock[] {
  const segments = splitMarkdownCodeSegments(markdown);
  const blocks: ParsedCodeBlock[] = [];
  for (const seg of segments) {
    if (seg.type === 'code' && seg.content.trim().length > 0) {
      blocks.push({
        id: `blk-${seg.blockIndex ?? blocks.length}`,
        language: seg.language || 'text',
        filename: seg.filename || `file-${blocks.length + 1}.txt`,
        code: seg.content,
      });
    }
  }
  return blocks;
}

export function downloadSingleFile(filename: string, content: string): void {
  const safeName = filename.split('/').pop() || 'code.txt';
  const dataUrlMatch = content.match(/^data:([^;,]+)(?:;[^;,]+)*;base64,([A-Za-z0-9+/=]+)$/);
  let blob: Blob;
  if (dataUrlMatch) {
    const mime = dataUrlMatch[1];
    const binary = atob(dataUrlMatch[2]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    blob = new Blob([bytes], { type: mime });
  } else {
    blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
