import { useMemo, useState } from 'react';
import {
  Check,
  Clock,
  Code2,
  Copy,
  Download,
  Eye,
  FilePlus,
  Film,
  Image as ImageIcon,
  Play,
  RefreshCw,
  Search,
  Trash2,
  Users,
  Wrench,
  Zap,
} from 'lucide-react';
import { downloadSingleFile, splitMarkdownCodeSegments } from '../utils/codeBlocks';

export type HistoryRecordKind = 'chat' | 'tool' | 'agent' | 'photo' | 'video';

export interface HistoryRecordItem {
  id: string;
  ts: string;
  kind: HistoryRecordKind;
  title: string;
  model: string;
  requestedModel?: string;
  providerRoute?: string;
  prompt: string;
  response: string;
  mediaDataUrl?: string;
  mediaType?: string;
  filename?: string;
  latencyMs: number;
  totalTokens: number;
  sourceLabel?: string;
}

interface HistoryRecordPanelProps {
  records: HistoryRecordItem[];
  loading: boolean;
  onRefresh: () => void;
  onDeleteRecord: (id: string) => void;
  onClearAll: () => void;
  onRerunInStream: (prompt: string, model?: string) => void;
  onSaveToWorkspace: (filePath: string, content: string) => void;
  onPreviewFile: (filePath: string, content: string) => void;
}

const KIND_LABELS: Record<HistoryRecordKind, string> = {
  chat: 'Chat Stream',
  tool: 'AI Tool',
  agent: 'Agent Army',
  photo: 'Photo / SVG',
  video: 'Video Clip',
};

const KIND_ICONS: Record<HistoryRecordKind, typeof Zap> = {
  chat: Zap,
  tool: Wrench,
  agent: Users,
  photo: ImageIcon,
  video: Film,
};

function formatTimestamp(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} · ${d.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })}`;
  } catch {
    return iso;
  }
}

export function HistoryRecordPanel({
  records,
  loading,
  onRefresh,
  onDeleteRecord,
  onClearAll,
  onRerunInStream,
  onSaveToWorkspace,
  onPreviewFile,
}: HistoryRecordPanelProps) {
  const [kindFilter, setKindFilter] = useState<'all' | HistoryRecordKind>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const counts = useMemo(() => {
    const map: Record<'all' | HistoryRecordKind, number> = {
      all: records.length,
      chat: 0,
      tool: 0,
      agent: 0,
      photo: 0,
      video: 0,
    };
    for (const r of records) {
      map[r.kind] = (map[r.kind] || 0) + 1;
    }
    return map;
  }, [records]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return records.filter((r) => {
      if (kindFilter !== 'all' && r.kind !== kindFilter) return false;
      if (!q) return true;
      return (
        r.title.toLowerCase().includes(q) ||
        r.prompt.toLowerCase().includes(q) ||
        r.model.toLowerCase().includes(q) ||
        (r.sourceLabel && r.sourceLabel.toLowerCase().includes(q)) ||
        (r.filename && r.filename.toLowerCase().includes(q))
      );
    });
  }, [records, kindFilter, searchQuery]);

  const activeRecord = useMemo(() => {
    if (filtered.length === 0) return null;
    if (selectedId) {
      const found = filtered.find((r) => r.id === selectedId);
      if (found) return found;
    }
    return filtered[0];
  }, [filtered, selectedId]);

  const handleCopy = (key: string, text: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 1500);
  };

  const handleExportJson = () => {
    const payload = JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        total: records.length,
        records,
      },
      null,
      2
    );
    downloadSingleFile(
      `omniroute-history-${new Date().toISOString().slice(0, 10)}.json`,
      payload
    );
  };

  return (
    <div className="space-y-4">
      {/* Top Filter & Actions Toolbar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Clock className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              Persistent History Record
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
              {records.length} saved runs across Chat Streams, AI Tools &amp; Agent Army · Auto-persisted on server &amp; browser
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Sync
            </button>
            <button
              type="button"
              onClick={handleExportJson}
              disabled={records.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 rounded-lg whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Export JSON
            </button>
            {records.length > 0 &&
              (confirmClear ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      onClearAll();
                      setConfirmClear(false);
                      setSelectedId(null);
                    }}
                    className="px-2.5 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg whitespace-nowrap"
                  >
                    Confirm Clear All
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="px-2.5 py-1.5 text-xs text-slate-600 dark:text-slate-300 hover:underline whitespace-nowrap"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 hover:bg-red-100 dark:hover:bg-red-950/70 rounded-lg whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Clear All
                </button>
              ))}
          </div>
        </div>

        {/* Search + Segmented Kind Filter */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search history by prompt, model, tool, or filename..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
            {(
              [
                ['all', `All (${counts.all})`],
                ['chat', `Chat (${counts.chat})`],
                ['tool', `Tools (${counts.tool})`],
                ['agent', `Agents (${counts.agent})`],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setKindFilter(id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap tabular-nums ${
                  kindFilter === id
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Main 2-Column Split: History List + Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left 4 cols: Compact Record List */}
        <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-800 dark:text-slate-200">
              Recorded Runs
            </span>
            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              {filtered.length} shown
            </span>
          </div>

          <div className="max-h-[600px] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80">
            {filtered.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <Clock className="w-7 h-7 text-slate-400 mx-auto" />
                <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  {records.length === 0 ? 'No history records yet' : 'No matching history records'}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {records.length === 0
                    ? 'Run any coding prompt, AI tool, or Agent Army mission to save it automatically.'
                    : 'Try clearing your search or switching category filters.'}
                </p>
              </div>
            ) : (
              filtered.map((rec) => {
                const Icon = KIND_ICONS[rec.kind];
                const isSelected = activeRecord?.id === rec.id;
                return (
                  <button
                    key={rec.id}
                    type="button"
                    onClick={() => setSelectedId(rec.id)}
                    className={`w-full text-left px-3.5 py-3 transition-colors space-y-1.5 ${
                      isSelected
                        ? 'bg-blue-50/70 dark:bg-blue-950/35'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <Icon className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                        <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                          {rec.title}
                        </span>
                      </div>
                      {rec.mediaDataUrl && rec.kind === 'photo' && (
                        <img
                          src={rec.mediaDataUrl}
                          alt={rec.title}
                          referrerPolicy="no-referrer"
                          className="w-9 h-7 rounded object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                        />
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      <span>{KIND_LABELS[rec.kind]}</span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate max-w-[155px] text-slate-700 dark:text-slate-300">
                        {rec.model}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-slate-400 dark:text-slate-500 font-mono tabular-nums">
                      <span>{formatTimestamp(rec.ts)}</span>
                      <span>
                        {rec.latencyMs > 0 ? `${rec.latencyMs}ms` : ''}
                        {rec.totalTokens > 0 ? ` · ${rec.totalTokens} tok` : ''}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right 8 cols: Full Record Inspector */}
        <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden min-h-[540px] flex flex-col">
          {!activeRecord ? (
            <div className="flex-1 flex flex-col items-center justify-center p-10 text-center space-y-2">
              <Code2 className="w-8 h-8 text-slate-400" />
              <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                Select a history record to inspect
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md">
                Every model response and generated code block can be inspected, copied, previewed, saved to workspace, or re-run in one click.
              </p>
            </div>
          ) : (
            <>
              {/* Inspector Header */}
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                    {activeRecord.title}
                  </h3>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                    <span>{KIND_LABELS[activeRecord.kind]}</span>
                    <span aria-hidden="true">·</span>
                    <span className="text-slate-800 dark:text-slate-200">{activeRecord.model}</span>
                    {activeRecord.providerRoute && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{activeRecord.providerRoute}</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span>{formatTimestamp(activeRecord.ts)}</span>
                    {activeRecord.latencyMs > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{activeRecord.latencyMs}ms</span>
                      </>
                    )}
                    {activeRecord.totalTokens > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{activeRecord.totalTokens} tok</span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {(activeRecord.kind === 'chat' ||
                    activeRecord.kind === 'tool' ||
                    activeRecord.kind === 'agent') && (
                    <button
                      type="button"
                      onClick={() =>
                        onRerunInStream(
                          activeRecord.prompt,
                          activeRecord.requestedModel || activeRecord.model
                        )
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg whitespace-nowrap"
                    >
                      <Play className="w-3 h-3" />
                      Re-run in Stream
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleCopy(`prompt-${activeRecord.id}`, activeRecord.prompt)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-blue-400 rounded-lg whitespace-nowrap"
                  >
                    {copiedKey === `prompt-${activeRecord.id}` ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        Copy Prompt
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onDeleteRecord(activeRecord.id);
                      setSelectedId(null);
                    }}
                    className="p-1.5 text-slate-500 hover:text-red-600 dark:hover:text-red-400 rounded-lg"
                    title="Delete record"
                    aria-label="Delete history record"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Inspector Body */}
              <div className="p-4 space-y-4 overflow-y-auto max-h-[540px]">
                {/* Prompt Section */}
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    Prompt / Input
                  </p>
                  <pre className="p-3 text-xs font-sans bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed max-h-44 overflow-y-auto">
                    {activeRecord.prompt}
                  </pre>
                </div>

                {/* Media Preview Section (for Photos, SVGs, Videos) */}
                {activeRecord.mediaDataUrl && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                        Generated Media {activeRecord.filename ? `· ${activeRecord.filename}` : ''}
                      </p>
                      <div className="flex items-center gap-1.5">
                        {activeRecord.filename && (
                          <button
                            type="button"
                            onClick={() => {
                              const content =
                                activeRecord.mediaType === 'image/svg+xml' && activeRecord.response
                                  ? activeRecord.response
                                  : activeRecord.mediaDataUrl || '';
                              onSaveToWorkspace(activeRecord.filename!, content);
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded"
                          >
                            <FilePlus className="w-3 h-3" />
                            Save File
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            downloadSingleFile(
                              activeRecord.filename || `omniroute-media-${activeRecord.id}.bin`,
                              activeRecord.mediaDataUrl!
                            )
                          }
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded"
                        >
                          <Download className="w-3 h-3" />
                          Download
                        </button>
                      </div>
                    </div>

                    <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-950 flex items-center justify-center">
                      {activeRecord.kind === 'video' ||
                      activeRecord.mediaDataUrl.startsWith('data:video/') ? (
                        <video
                          src={activeRecord.mediaDataUrl}
                          controls
                          playsInline
                          className="w-full max-h-[340px] object-contain"
                        />
                      ) : (
                        <img
                          src={activeRecord.mediaDataUrl}
                          alt={activeRecord.title}
                          referrerPolicy="no-referrer"
                          className="w-full max-h-[340px] object-contain"
                        />
                      )}
                    </div>
                  </div>
                )}

                {/* Response / Code Output Section */}
                {activeRecord.response && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                        Model Response / Output
                      </p>
                      <button
                        type="button"
                        onClick={() => handleCopy(`resp-${activeRecord.id}`, activeRecord.response)}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded"
                      >
                        {copiedKey === `resp-${activeRecord.id}` ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-500" />
                            Copied Output
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            Copy Output
                          </>
                        )}
                      </button>
                    </div>

                    {activeRecord.response.includes('```') ? (
                      <div className="space-y-2.5">
                        {splitMarkdownCodeSegments(activeRecord.response).map((seg, idx) => {
                          if (seg.type === 'text') {
                            return (
                              <pre
                                key={idx}
                                className="text-xs font-sans text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed"
                              >
                                {seg.content}
                              </pre>
                            );
                          }
                          const fname = seg.filename || `history-snippet-${idx + 1}.${seg.language || 'txt'}`;
                          return (
                            <div
                              key={idx}
                              className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden bg-slate-950"
                            >
                              <div className="px-3 py-1.5 bg-slate-900 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                                <span className="text-slate-300 truncate">{fname}</span>
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => handleCopy(`code-${activeRecord.id}-${idx}`, seg.content)}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 text-slate-200 hover:bg-slate-800 rounded"
                                  >
                                    {copiedKey === `code-${activeRecord.id}-${idx}` ? (
                                      <Check className="w-3 h-3 text-emerald-400" />
                                    ) : (
                                      <Copy className="w-3 h-3" />
                                    )}
                                    Copy
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onPreviewFile(fname, seg.content)}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 text-blue-300 hover:bg-slate-800 rounded"
                                  >
                                    <Eye className="w-3 h-3" />
                                    Preview
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onSaveToWorkspace(fname, seg.content)}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 text-emerald-300 hover:bg-slate-800 rounded"
                                  >
                                    <FilePlus className="w-3 h-3" />
                                    Save
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => downloadSingleFile(fname, seg.content)}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 text-slate-200 hover:bg-slate-800 rounded"
                                  >
                                    <Download className="w-3 h-3" />
                                    Download
                                  </button>
                                </div>
                              </div>
                              <pre className="p-3 text-[11px] font-mono text-slate-100 overflow-x-auto max-h-64 leading-relaxed">
                                {seg.content}
                              </pre>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <pre className="p-3 text-xs font-sans bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                        {activeRecord.response}
                      </pre>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
