import { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileCode2,
  Film,
  Image as ImageIcon,
  Maximize2,
  Minimize2,
  Monitor,
  RefreshCw,
  Smartphone,
  Table2,
  Tablet,
  X,
} from 'lucide-react';
import { buildInlinedHtmlPreview } from '../utils/browserSandbox';
import { downloadSingleFile, splitMarkdownCodeSegments } from '../utils/codeBlocks';

interface FilePreviewerProps {
  filePath: string;
  content: string;
  workspaceFiles: Record<string, string>;
  compact?: boolean;
}

type DetectedFileKind = 'html' | 'image' | 'svg' | 'video' | 'markdown' | 'json' | 'csv' | 'code';
type ViewportSize = 'desktop' | 'tablet' | 'mobile';

function detectFileKind(filePath: string, content: string): DetectedFileKind {
  const lower = filePath.toLowerCase();
  const trimmed = content.trim();
  if (trimmed.startsWith('data:image/svg+xml') || lower.endsWith('.svg') || trimmed.startsWith('<svg')) {
    return 'svg';
  }
  if (
    trimmed.startsWith('data:image/') ||
    /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(lower)
  ) {
    return 'image';
  }
  if (
    trimmed.startsWith('data:video/') ||
    /\.(webm|mp4|ogv|mov)$/i.test(lower)
  ) {
    return 'video';
  }
  if (lower.endsWith('.html') || lower.endsWith('.htm')) {
    return 'html';
  }
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) {
    return 'markdown';
  }
  if (lower.endsWith('.json')) {
    return 'json';
  }
  if (lower.endsWith('.csv') || lower.endsWith('.tsv')) {
    return 'csv';
  }
  return 'code';
}

function isSafeMediaSrc(val: string): boolean {
  const s = val.trim();
  return (
    s.startsWith('data:image/') ||
    s.startsWith('data:video/') ||
    s.startsWith('blob:') ||
    s.startsWith('https://upload.wikimedia.org/') ||
    s.startsWith('https://images-assets.nasa.gov/') ||
    s.startsWith('https://archive.org/download/')
  );
}

function encodeSvgDataUrl(svgText: string): string {
  const trimmed = svgText.trim();
  if (trimmed.startsWith('data:image/svg+xml')) return trimmed;
  const safe = trimmed
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, '');
  try {
    const bytes = new TextEncoder().encode(safe);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 1) {
      binary += String.fromCharCode(bytes[i]);
    }
    return `data:image/svg+xml;base64,${btoa(binary)}`;
  } catch {
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(safe)}`;
  }
}

function parseDelimitedRows(content: string, isTsv: boolean): string[][] {
  const delim = isTsv ? '\t' : ',';
  const lines = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 120);

  return lines.map((line) => {
    const cells: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delim && !inQuotes) {
        cells.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    cells.push(current.trim());
    return cells;
  });
}

function SafeMarkdownView({ content }: { content: string }) {
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const segments = useMemo(() => splitMarkdownCodeSegments(content), [content]);

  return (
    <div className="p-4 space-y-3 text-xs text-slate-800 dark:text-slate-100 leading-relaxed">
      {segments.map((seg, idx) => {
        if (seg.type === 'code') {
          return (
            <div key={idx} className="rounded-lg border border-slate-700 bg-slate-950 overflow-hidden">
              <div className="px-3 py-1.5 bg-slate-900 border-b border-slate-800 flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] text-slate-300">
                  {seg.filename || seg.language || 'code'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(seg.content);
                    setCopiedIdx(idx);
                    setTimeout(() => setCopiedIdx(null), 1400);
                  }}
                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono text-slate-200 bg-slate-800 hover:bg-slate-700 rounded"
                >
                  {copiedIdx === idx ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  {copiedIdx === idx ? 'Copied' : 'Copy'}
                </button>
              </div>
              <pre className="p-3 text-[11px] font-mono text-slate-100 overflow-x-auto">{seg.content}</pre>
            </div>
          );
        }

        const lines = seg.content.split('\n');
        return (
          <div key={idx} className="space-y-1.5">
            {lines.map((line, lIdx) => {
              const trimmed = line.trim();
              if (!trimmed) return <div key={lIdx} className="h-1" />;
              if (trimmed.startsWith('### ')) {
                return (
                  <h4 key={lIdx} className="font-display text-xs font-bold text-slate-900 dark:text-white pt-1">
                    {trimmed.slice(4)}
                  </h4>
                );
              }
              if (trimmed.startsWith('## ')) {
                return (
                  <h3 key={lIdx} className="font-display text-sm font-bold text-slate-900 dark:text-white pt-1.5 border-b border-slate-200 dark:border-slate-800 pb-1">
                    {trimmed.slice(3)}
                  </h3>
                );
              }
              if (trimmed.startsWith('# ')) {
                return (
                  <h2 key={lIdx} className="font-display text-base font-bold text-slate-900 dark:text-white pt-1">
                    {trimmed.slice(2)}
                  </h2>
                );
              }
              if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
                return (
                  <div key={lIdx} className="flex items-start gap-2 pl-2">
                    <span className="text-blue-500 mt-0.5">•</span>
                    <span>{trimmed.slice(2)}</span>
                  </div>
                );
              }
              return (
                <p key={lIdx} className="text-slate-700 dark:text-slate-200">
                  {trimmed}
                </p>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

export function FilePreviewer({
  filePath,
  content,
  workspaceFiles,
  compact = false,
}: FilePreviewerProps) {
  const kind = useMemo(() => detectFileKind(filePath, content), [filePath, content]);
  const [viewport, setViewport] = useState<ViewportSize>('desktop');
  const [reloadNonce, setReloadNonce] = useState(0);
  const [imageZoom, setImageZoom] = useState<'fit' | '100' | '150'>('fit');
  const [fullscreen, setFullscreen] = useState(false);
  const [copied, setCopied] = useState(false);

  const htmlSrcDoc = useMemo(() => {
    if (kind !== 'html') return '';
    return buildInlinedHtmlPreview(filePath, { ...workspaceFiles, [filePath]: content });
  }, [kind, filePath, content, workspaceFiles]);

  const parsedJson = useMemo(() => {
    if (kind !== 'json') return null;
    try {
      const obj = JSON.parse(content) as unknown;
      return { ok: true as const, formatted: JSON.stringify(obj, null, 2) };
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : 'Invalid JSON' };
    }
  }, [kind, content]);

  const csvRows = useMemo(() => {
    if (kind !== 'csv') return [];
    return parseDelimitedRows(content, filePath.toLowerCase().endsWith('.tsv'));
  }, [kind, content, filePath]);

  const svgDataUrl = useMemo(() => {
    if (kind !== 'svg') return '';
    return encodeSvgDataUrl(content);
  }, [kind, content]);

  const viewportWidthClass =
    viewport === 'mobile' ? 'max-w-[375px]' : viewport === 'tablet' ? 'max-w-[768px]' : 'w-full';

  const handleCopy = () => {
    void navigator.clipboard.writeText(
      kind === 'json' && parsedJson?.ok ? parsedJson.formatted : content
    );
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  const renderPreviewSurface = (isFullModal: boolean) => {
    const heightClass = isFullModal ? 'h-[82vh]' : compact ? 'h-[360px]' : 'h-[430px]';

    if (kind === 'html') {
      return (
        <div className={`${heightClass} bg-slate-200 dark:bg-slate-950 p-2 overflow-auto flex justify-center`}>
          <iframe
            key={`${filePath}-${reloadNonce}`}
            title={`Preview ${filePath}`}
            sandbox="allow-scripts allow-forms"
            srcDoc={htmlSrcDoc}
            className={`${viewportWidthClass} h-full bg-white rounded-lg border border-slate-300 dark:border-slate-700`}
          />
        </div>
      );
    }

    if (kind === 'svg') {
      return (
        <div
          className={`${heightClass} overflow-auto flex items-center justify-center p-4 bg-slate-100 dark:bg-slate-950`}
          style={{
            backgroundImage:
              'radial-gradient(rgba(148,163,184,0.22) 1px, transparent 1px)',
            backgroundSize: '16px 16px',
          }}
        >
          <img
            src={svgDataUrl}
            alt={filePath}
            referrerPolicy="no-referrer"
            className={
              imageZoom === 'fit'
                ? 'max-w-full max-h-full object-contain rounded-lg border border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90'
                : imageZoom === '150'
                  ? 'w-[150%] max-w-none rounded-lg'
                  : 'w-auto max-w-none rounded-lg'
            }
          />
        </div>
      );
    }

    if (kind === 'image') {
      const safeSrc = isSafeMediaSrc(content) ? content.trim() : '';
      return (
        <div className={`${heightClass} overflow-auto flex items-center justify-center p-4 bg-slate-950`}>
          {safeSrc ? (
            <img
              src={safeSrc}
              alt={filePath}
              referrerPolicy="no-referrer"
              className={
                imageZoom === 'fit'
                  ? 'max-w-full max-h-full object-contain rounded-lg'
                  : imageZoom === '150'
                    ? 'w-[150%] max-w-none rounded-lg'
                    : 'w-auto max-w-none rounded-lg'
              }
            />
          ) : (
            <div className="text-center space-y-2 text-slate-400 text-xs">
              <ImageIcon className="w-8 h-8 mx-auto opacity-60" />
              <p>Binary image reference saved. Generate or upload a photo to view pixels live.</p>
            </div>
          )}
        </div>
      );
    }

    if (kind === 'video') {
      const safeSrc = isSafeMediaSrc(content) ? content.trim() : '';
      return (
        <div className={`${heightClass} flex items-center justify-center p-4 bg-slate-950`}>
          {safeSrc ? (
            <video
              src={safeSrc}
              controls
              playsInline
              loop
              className="max-w-full max-h-full rounded-lg border border-slate-800 bg-black"
            />
          ) : (
            <div className="text-center space-y-2 text-slate-400 text-xs">
              <Film className="w-8 h-8 mx-auto opacity-60" />
              <p>No playable video source found for this entry.</p>
            </div>
          )}
        </div>
      );
    }

    if (kind === 'markdown') {
      return (
        <div className={`${heightClass} overflow-y-auto bg-white dark:bg-slate-900`}>
          <SafeMarkdownView content={content} />
        </div>
      );
    }

    if (kind === 'json') {
      return (
        <div className={`${heightClass} overflow-auto bg-slate-950 p-3.5`}>
          {parsedJson?.ok ? (
            <pre className="text-xs font-mono text-emerald-300 leading-relaxed whitespace-pre">
              {parsedJson.formatted}
            </pre>
          ) : (
            <div className="space-y-2">
              <p className="text-xs font-mono text-red-400">
                JSON Parse Error: {parsedJson?.error}
              </p>
              <pre className="text-xs font-mono text-slate-300 whitespace-pre-wrap">{content}</pre>
            </div>
          )}
        </div>
      );
    }

    if (kind === 'csv') {
      const headers = csvRows[0] ?? [];
      const bodyRows = csvRows.slice(1);
      return (
        <div className={`${heightClass} overflow-auto bg-white dark:bg-slate-900`}>
          {headers.length === 0 ? (
            <p className="p-4 text-xs text-slate-500">Empty CSV file.</p>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-slate-100 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  {headers.map((h, i) => (
                    <th key={i} className="px-3 py-2 font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {bodyRows.map((row, rIdx) => (
                  <tr key={rIdx} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    {headers.map((_, cIdx) => (
                      <td key={cIdx} className="px-3 py-1.5 font-mono text-[11px] text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                        {row[cIdx] ?? ''}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      );
    }

    const lines = content.split('\n');
    return (
      <div className={`${heightClass} overflow-auto bg-slate-950 p-3 font-mono text-[11px]`}>
        <table className="w-full border-collapse">
          <tbody>
            {lines.map((line, i) => (
              <tr key={i} className="hover:bg-slate-900/70">
                <td className="pr-3 text-right select-none text-slate-600 tabular-nums w-10 align-top">
                  {i + 1}
                </td>
                <td className="text-slate-100 whitespace-pre">{line || ' '}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  };

  const kindLabel: Record<DetectedFileKind, string> = {
    html: 'Live HTML App',
    svg: 'SVG Vector',
    image: 'Photo Preview',
    video: 'Video Player',
    markdown: 'Markdown Reader',
    json: 'JSON Inspector',
    csv: 'Data Table',
    code: 'Code Viewer',
  };

  const toolbar = (isFullModal: boolean) => (
    <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-2 min-w-0">
        {kind === 'video' ? (
          <Film className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
        ) : kind === 'image' || kind === 'svg' ? (
          <ImageIcon className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
        ) : kind === 'csv' ? (
          <Table2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
        ) : kind === 'code' ? (
          <FileCode2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
        ) : (
          <Eye className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
        )}
        <span className="font-mono text-[11px] font-semibold text-slate-900 dark:text-white truncate">
          {filePath}
        </span>
        <span className="text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
          · {kindLabel[kind]}
        </span>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        {kind === 'html' && (
          <div className="flex items-center gap-0.5 p-0.5 bg-slate-200/70 dark:bg-slate-900 rounded-md border border-slate-200 dark:border-slate-800">
            {(
              [
                ['desktop', Monitor, 'Desktop'],
                ['tablet', Tablet, 'Tablet'],
                ['mobile', Smartphone, 'Mobile'],
              ] as const
            ).map(([id, Icon, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setViewport(id)}
                title={label}
                className={`p-1 rounded ${
                  viewport === id
                    ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400'
                    : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Icon className="w-3 h-3" />
              </button>
            ))}
            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              title="Reload HTML Preview"
              className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white rounded"
            >
              <RefreshCw className="w-3 h-3" />
            </button>
          </div>
        )}

        {(kind === 'image' || kind === 'svg') && (
          <div className="flex items-center gap-0.5 p-0.5 bg-slate-200/70 dark:bg-slate-900 rounded-md border border-slate-200 dark:border-slate-800 text-[10px] font-mono">
            {(['fit', '100', '150'] as const).map((z) => (
              <button
                key={z}
                type="button"
                onClick={() => setImageZoom(z)}
                className={`px-1.5 py-0.5 rounded ${
                  imageZoom === z
                    ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 font-semibold'
                    : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {z === 'fit' ? 'Fit' : `${z}%`}
              </button>
            ))}
          </div>
        )}

        {kind === 'video' &&
          (content.trim().startsWith('https://upload.wikimedia.org/') ||
            content.trim().startsWith('https://images-assets.nasa.gov/') ||
            content.trim().startsWith('https://archive.org/download/')) && (
          <a
            href={content.trim()}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-blue-400 rounded"
          >
            <ExternalLink className="w-3 h-3" />
            Source
          </a>
        )}

        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-blue-400 rounded"
        >
          {copied ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
          {copied ? 'Copied' : 'Copy'}
        </button>

        <button
          type="button"
          onClick={() => downloadSingleFile(filePath, content)}
          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 hover:border-blue-400 rounded"
        >
          <Download className="w-3 h-3" />
          Download
        </button>

        <button
          type="button"
          onClick={() => setFullscreen(!isFullModal)}
          title={isFullModal ? 'Exit Fullscreen' : 'Fullscreen Preview'}
          className="p-1 text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-blue-400 rounded"
        >
          {isFullModal ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
        </button>

        {isFullModal && (
          <button
            type="button"
            onClick={() => setFullscreen(false)}
            className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white rounded"
            aria-label="Close fullscreen preview"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>
    </div>
  );

  return (
    <>
      <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden bg-white dark:bg-slate-900">
        {toolbar(false)}
        {renderPreviewSurface(false)}
      </div>

      {fullscreen && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs p-4 sm:p-6 flex items-center justify-center">
          <div className="w-full max-w-6xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden shadow-2xl">
            {toolbar(true)}
            {renderPreviewSurface(true)}
          </div>
        </div>
      )}
    </>
  );
}
