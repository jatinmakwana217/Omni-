import { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Camera,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Film,
  ImagePlus,
  Layers,
  Loader2,
  Lock,
  Pipette,
  Play,
  Plus,
  Scissors,
  Search,
  Sparkles,
  Square,
  Trash2,
  Type,
  Unlock,
  Upload,
} from 'lucide-react';
import { downloadSingleFile } from '../utils/codeBlocks';
import {
  ASPECT_MAP,
  applyChromaKeyToCanvas,
  type AspectKey,
  blobToDataUrl,
  type CanvasLayer,
  type ChromaKeyParams,
  drawLayerCompositionToCanvas,
  type GeneratedMediaItem,
  loadImageElement,
  PHOTO_FILTERS,
  type PhotoFilterKey,
  processVideoWithEffects,
} from '../utils/mediaRenderEngine';

/* ============================================================================
 * 1. MULTI-LAYER CANVAS STUDIO (fabric.js / Canvix architecture)
 * ========================================================================== */

interface LayerStudioPanelProps {
  gallery: GeneratedMediaItem[];
  onAddMediaItem: (item: GeneratedMediaItem, saveToHistory?: boolean) => void;
  onAnimateToVideo: (item: GeneratedMediaItem) => void;
}

const BLEND_MODES: Array<{ value: GlobalCompositeOperation; label: string }> = [
  { value: 'source-over', label: 'Normal' },
  { value: 'multiply', label: 'Multiply' },
  { value: 'screen', label: 'Screen' },
  { value: 'overlay', label: 'Overlay' },
  { value: 'soft-light', label: 'Soft Light' },
  { value: 'difference', label: 'Difference' },
  { value: 'color-dodge', label: 'Color Dodge' },
];

export function LayerStudioPanel({
  gallery,
  onAddMediaItem,
  onAnimateToVideo,
}: LayerStudioPanelProps) {
  const imageItems = gallery.filter((g) => g.kind === 'photo' || g.kind === 'svg');
  const [aspect, setAspect] = useState<AspectKey>('16:9');
  const [canvasBg, setCanvasBg] = useState('#0f172a');
  const [layers, setLayers] = useState<CanvasLayer[]>([
    {
      id: 'layer-shape-1',
      type: 'shape',
      name: 'Accent Backdrop Panel',
      x: 0.5,
      y: 0.78,
      scale: 1,
      rotationDeg: 0,
      opacity: 0.85,
      blendMode: 'source-over',
      visible: true,
      locked: false,
      shapeKind: 'rect',
      widthPct: 0.84,
      heightPct: 0.28,
      bgColor: '#1e293b',
    },
    {
      id: 'layer-badge-1',
      type: 'badge',
      name: 'Studio Kicker',
      x: 0.5,
      y: 0.67,
      scale: 1,
      rotationDeg: 0,
      opacity: 1,
      blendMode: 'source-over',
      visible: true,
      locked: false,
      text: 'OMNIROUTE LAYER STUDIO',
      fontSize: 15,
      color: '#ffffff',
      bgColor: '#2563eb',
    },
    {
      id: 'layer-text-1',
      type: 'text',
      name: 'Main Title',
      x: 0.5,
      y: 0.81,
      scale: 1,
      rotationDeg: 0,
      opacity: 1,
      blendMode: 'source-over',
      visible: true,
      locked: false,
      text: 'Multi-Layer Pro Composition',
      fontSize: 40,
      color: '#f8fafc',
    },
  ]);
  const [selectedId, setSelectedId] = useState<string>('layer-text-1');
  const [dragging, setDragging] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  const dims = ASPECT_MAP[aspect];
  const selectedLayer = layers.find((l) => l.id === selectedId) ?? null;

  useEffect(() => {
    let cancelled = false;
    const render = async () => {
      const c = canvasRef.current;
      if (!c || cancelled) return;
      await drawLayerCompositionToCanvas(c, layers, dims.w, dims.h, canvasBg, selectedId);
    };
    void render();
    return () => {
      cancelled = true;
    };
  }, [layers, dims.w, dims.h, canvasBg, selectedId]);

  const updateLayer = (id: string, patch: Partial<CanvasLayer>) => {
    setLayers((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  };

  const moveLayer = (idx: number, dir: -1 | 1) => {
    const nextIdx = idx + dir;
    setLayers((prev) => {
      if (nextIdx < 0 || nextIdx >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, item);
      return copy;
    });
  };

  const handlePointerCanvas = (e: React.PointerEvent<HTMLCanvasElement>, isStart: boolean) => {
    if (!selectedLayer || selectedLayer.locked) return;
    if (isStart) setDragging(true);
    if (!isStart && !dragging) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = Math.min(0.98, Math.max(0.02, (e.clientX - rect.left) / rect.width));
    const ny = Math.min(0.98, Math.max(0.02, (e.clientY - rect.top) / rect.height));
    updateLayer(selectedLayer.id, { x: Number(nx.toFixed(3)), y: Number(ny.toFixed(3)) });
  };

  const exportCleanDataUrl = async (
    fmt: 'image/png' | 'image/jpeg' | 'image/webp'
  ): Promise<string | null> => {
    const offscreen = document.createElement('canvas');
    await drawLayerCompositionToCanvas(offscreen, layers, dims.w, dims.h, canvasBg, null);
    return offscreen.toDataURL(fmt, 0.94);
  };

  const handleSaveLayerArtwork = async (animateAfter = false) => {
    const url = await exportCleanDataUrl('image/png');
    if (!url) return;
    const item: GeneratedMediaItem = {
      id: `layer-${Date.now()}`,
      kind: 'photo',
      prompt: `Layer Studio (${layers.length} layers)`,
      provider: 'layer-compositor',
      model: `Multi-Layer Canvas (${aspect})`,
      filename: `media/layer-comp-${Date.now().toString().slice(-4)}.png`,
      dataUrl: url,
      width: dims.w,
      height: dims.h,
      latencyMs: 35,
      createdAt: new Date().toLocaleTimeString(),
    };
    onAddMediaItem(item, true);
    if (animateAfter) onAnimateToVideo(item);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-1 items-start">
      <div className="lg:col-span-5 space-y-3">
        {/* Add Layer Actions */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              const id = `layer-txt-${Date.now()}`;
              setLayers((p) => [
                ...p,
                {
                  id,
                  type: 'text',
                  name: 'Text Overlay',
                  x: 0.5,
                  y: 0.3,
                  scale: 1,
                  rotationDeg: 0,
                  opacity: 1,
                  blendMode: 'source-over',
                  visible: true,
                  locked: false,
                  text: 'New Typography',
                  fontSize: 38,
                  color: '#ffffff',
                },
              ]);
              setSelectedId(id);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-md whitespace-nowrap"
          >
            <Type className="w-3.5 h-3.5 text-blue-500" />+ Text
          </button>
          <button
            type="button"
            onClick={() => {
              const id = `layer-shp-${Date.now()}`;
              setLayers((p) => [
                ...p,
                {
                  id,
                  type: 'shape',
                  name: 'Circle Shape',
                  x: 0.5,
                  y: 0.45,
                  scale: 1,
                  rotationDeg: 0,
                  opacity: 0.75,
                  blendMode: 'screen',
                  visible: true,
                  locked: false,
                  shapeKind: 'circle',
                  widthPct: 0.28,
                  heightPct: 0.28,
                  bgColor: '#3b82f6',
                },
              ]);
              setSelectedId(id);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-md whitespace-nowrap"
          >
            <Square className="w-3.5 h-3.5 text-emerald-500" />+ Shape
          </button>
          <button
            type="button"
            onClick={() => uploadInputRef.current?.click()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-md whitespace-nowrap"
          >
            <ImagePlus className="w-3.5 h-3.5 text-amber-500" />+ Upload Image
          </button>
          <input
            ref={uploadInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) {
                void blobToDataUrl(f).then((u) => {
                  const id = `layer-img-${Date.now()}`;
                  setLayers((p) => [
                    {
                      id,
                      type: 'image',
                      name: f.name.slice(0, 22),
                      x: 0.5,
                      y: 0.45,
                      scale: 1,
                      rotationDeg: 0,
                      opacity: 1,
                      blendMode: 'source-over',
                      visible: true,
                      locked: false,
                      imageUrl: u,
                    },
                    ...p,
                  ]);
                  setSelectedId(id);
                });
              }
              e.target.value = '';
            }}
          />
          {imageItems.length > 0 && (
            <select
              value=""
              onChange={(e) => {
                const picked = imageItems.find((it) => it.id === e.target.value);
                if (!picked) return;
                const id = `layer-gal-${Date.now()}`;
                setLayers((p) => [
                  {
                    id,
                    type: 'image',
                    name: picked.prompt.slice(0, 22),
                    x: 0.5,
                    y: 0.42,
                    scale: 1,
                    rotationDeg: 0,
                    opacity: 1,
                    blendMode: 'source-over',
                    visible: true,
                    locked: false,
                    imageUrl: picked.dataUrl,
                  },
                  ...p,
                ]);
                setSelectedId(id);
              }}
              className="px-2 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 max-w-[170px]"
            >
              <option value="">+ From Gallery ({imageItems.length})</option>
              {imageItems.map((it) => (
                <option key={it.id} value={it.id}>
                  {it.prompt.slice(0, 32)}
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Canvas Aspect & Background */}
        <div className="grid grid-cols-2 gap-2 text-xs">
          <select
            value={aspect}
            onChange={(e) => setAspect(e.target.value as AspectKey)}
            className="px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
          >
            {(Object.keys(ASPECT_MAP) as AspectKey[]).map((k) => (
              <option key={k} value={k}>
                {ASPECT_MAP[k].label}
              </option>
            ))}
          </select>
          <label className="flex items-center justify-between px-2.5 py-1 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-300">
            <span>Backdrop</span>
            <input
              type="color"
              value={canvasBg}
              onChange={(e) => setCanvasBg(e.target.value)}
              className="w-6 h-5 rounded cursor-pointer bg-transparent border-0"
            />
          </label>
        </div>

        {/* Layer Stack */}
        <div className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-200 dark:divide-slate-800 max-h-[190px] overflow-y-auto">
          {layers.map((layer, idx) => (
            <div
              key={layer.id}
              onClick={() => setSelectedId(layer.id)}
              className={`flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs cursor-pointer ${
                selectedId === layer.id
                  ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-800 dark:text-blue-200'
                  : 'bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-900'
              }`}
            >
              <span className="truncate font-medium">
                {idx + 1}. {layer.name}
              </span>
              <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  onClick={() => updateLayer(layer.id, { visible: !layer.visible })}
                  className="p-1 hover:text-blue-500"
                  title="Toggle visibility"
                >
                  {layer.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                </button>
                <button
                  type="button"
                  onClick={() => updateLayer(layer.id, { locked: !layer.locked })}
                  className="p-1 hover:text-amber-500"
                  title="Lock/Unlock position"
                >
                  {layer.locked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                </button>
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={() => moveLayer(idx, -1)}
                  className="p-1 disabled:opacity-30"
                >
                  <ArrowUp className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  disabled={idx === layers.length - 1}
                  onClick={() => moveLayer(idx, 1)}
                  className="p-1 disabled:opacity-30"
                >
                  <ArrowDown className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => setLayers((p) => p.filter((x) => x.id !== layer.id))}
                  className="p-1 hover:text-red-500"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* Selected Layer Inspector */}
        {selectedLayer && (
          <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2 text-[11px]">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                Editing: {selectedLayer.name}
              </span>
              <select
                value={selectedLayer.blendMode}
                onChange={(e) =>
                  updateLayer(selectedLayer.id, {
                    blendMode: e.target.value as GlobalCompositeOperation,
                  })
                }
                className="px-2 py-0.5 text-[11px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded"
              >
                {BLEND_MODES.map((bm) => (
                  <option key={bm.value} value={bm.value}>
                    Blend: {bm.label}
                  </option>
                ))}
              </select>
            </div>

            {(selectedLayer.type === 'text' || selectedLayer.type === 'badge') && (
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={selectedLayer.text || ''}
                  onChange={(e) => updateLayer(selectedLayer.id, { text: e.target.value })}
                  className="flex-1 px-2 py-1 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded"
                />
                <input
                  type="color"
                  value={selectedLayer.color || '#ffffff'}
                  onChange={(e) => updateLayer(selectedLayer.id, { color: e.target.value })}
                  className="w-7 h-6 rounded border-0 cursor-pointer"
                  title="Text Color"
                />
                {selectedLayer.type === 'badge' && (
                  <input
                    type="color"
                    value={selectedLayer.bgColor || '#2563eb'}
                    onChange={(e) => updateLayer(selectedLayer.id, { bgColor: e.target.value })}
                    className="w-7 h-6 rounded border-0 cursor-pointer"
                    title="Badge Background"
                  />
                )}
              </div>
            )}

            {selectedLayer.type === 'shape' && (
              <div className="flex items-center gap-2">
                <select
                  value={selectedLayer.shapeKind || 'rect'}
                  onChange={(e) =>
                    updateLayer(selectedLayer.id, {
                      shapeKind: e.target.value as 'rect' | 'circle' | 'banner',
                    })
                  }
                  className="px-2 py-1 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded"
                >
                  <option value="rect">Rectangle</option>
                  <option value="circle">Circle</option>
                </select>
                <input
                  type="color"
                  value={selectedLayer.bgColor || '#3b82f6'}
                  onChange={(e) => updateLayer(selectedLayer.id, { bgColor: e.target.value })}
                  className="w-7 h-6 rounded border-0 cursor-pointer"
                />
              </div>
            )}

            <div className="grid grid-cols-3 gap-2 font-mono tabular-nums">
              <label className="space-y-0.5">
                <span>Scale {Math.round(selectedLayer.scale * 100)}%</span>
                <input
                  type="range"
                  min={20}
                  max={240}
                  value={Math.round(selectedLayer.scale * 100)}
                  onChange={(e) =>
                    updateLayer(selectedLayer.id, { scale: Number(e.target.value) / 100 })
                  }
                  className="w-full accent-blue-600"
                />
              </label>
              <label className="space-y-0.5">
                <span>Opacity {Math.round(selectedLayer.opacity * 100)}%</span>
                <input
                  type="range"
                  min={5}
                  max={100}
                  value={Math.round(selectedLayer.opacity * 100)}
                  onChange={(e) =>
                    updateLayer(selectedLayer.id, { opacity: Number(e.target.value) / 100 })
                  }
                  className="w-full accent-blue-600"
                />
              </label>
              <label className="space-y-0.5">
                <span>Rotate {selectedLayer.rotationDeg}°</span>
                <input
                  type="range"
                  min={-180}
                  max={180}
                  value={selectedLayer.rotationDeg}
                  onChange={(e) =>
                    updateLayer(selectedLayer.id, { rotationDeg: Number(e.target.value) })
                  }
                  className="w-full accent-blue-600"
                />
              </label>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            onClick={() => void handleSaveLayerArtwork(false)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg whitespace-nowrap"
          >
            <Layers className="w-3.5 h-3.5" />
            Save Composite
          </button>
          <button
            type="button"
            onClick={() => void handleSaveLayerArtwork(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg whitespace-nowrap"
          >
            <Film className="w-3.5 h-3.5" />
            Animate
          </button>
          <button
            type="button"
            onClick={() => {
              void exportCleanDataUrl('image/png').then((u) => {
                if (u) downloadSingleFile(`media/layers-${Date.now()}.png`, u);
              });
            }}
            className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 rounded-lg whitespace-nowrap"
          >
            <Download className="w-3 h-3" />
            PNG
          </button>
        </div>
      </div>

      <div className="lg:col-span-7 bg-slate-950 border border-slate-800 rounded-xl p-3 flex flex-col items-center justify-center min-h-[320px]">
        <canvas
          ref={canvasRef}
          onPointerDown={(e) => handlePointerCanvas(e, true)}
          onPointerMove={(e) => handlePointerCanvas(e, false)}
          onPointerUp={() => setDragging(false)}
          onPointerLeave={() => setDragging(false)}
          className="max-w-full max-h-[400px] rounded-lg object-contain cursor-crosshair touch-none"
        />
        <p className="text-[11px] font-mono text-slate-400 mt-2 tabular-nums">
          Click &amp; drag directly on canvas to reposition the selected layer · {dims.w}×{dims.h} px
        </p>
      </div>
    </div>
  );
}

/* ============================================================================
 * 2. GREEN SCREEN CHROMA KEY & MATTE LAB (bhj/gl-chromakey inspired)
 * ========================================================================== */

interface MatteKeyingPanelProps {
  gallery: GeneratedMediaItem[];
  onAddMediaItem: (item: GeneratedMediaItem, saveToHistory?: boolean) => void;
  onAnimateToVideo: (item: GeneratedMediaItem) => void;
}

export function MatteKeyingPanel({
  gallery,
  onAddMediaItem,
  onAnimateToVideo,
}: MatteKeyingPanelProps) {
  const imageItems = gallery.filter((g) => g.kind === 'photo' || g.kind === 'svg');
  const [fgId, setFgId] = useState<string>(() => imageItems[0]?.id ?? '');
  const [fgUpload, setFgUpload] = useState<string | null>(null);
  const [bgMode, setBgMode] = useState<'transparent' | 'gradient' | 'image'>('transparent');
  const [bgGradient, setBgGradient] = useState<'ocean' | 'ember' | 'emerald' | 'studio'>('ocean');
  const [bgImageId, setBgImageId] = useState<string>('');
  const [eyedropperActive, setEyedropperActive] = useState(false);
  const [chroma, setChroma] = useState<ChromaKeyParams>({
    keyColorHex: '#00b140',
    threshold: 65,
    smoothness: 24,
    spillSuppression: 55,
    invertKey: false,
  });
  const [dims, setDims] = useState({ width: 0, height: 0 });
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fgInputRef = useRef<HTMLInputElement | null>(null);

  const fgSrc =
    fgId === 'uploaded'
      ? fgUpload
      : imageItems.find((i) => i.id === fgId)?.dataUrl ?? imageItems[0]?.dataUrl ?? fgUpload;
  const bgSrc =
    bgMode === 'image'
      ? imageItems.find((i) => i.id === bgImageId)?.dataUrl ?? null
      : null;

  useEffect(() => {
    let cancelled = false;
    const render = async () => {
      const canvas = canvasRef.current;
      if (!canvas || !fgSrc) return;
      const [fgImg, bgImg] = await Promise.all([
        loadImageElement(fgSrc).catch(() => null),
        bgSrc ? loadImageElement(bgSrc).catch(() => null) : Promise.resolve(null),
      ]);
      if (fgImg && !cancelled) {
        const res = applyChromaKeyToCanvas(canvas, fgImg, bgImg, bgMode, bgGradient, chroma);
        setDims(res);
      }
    };
    void render();
    return () => {
      cancelled = true;
    };
  }, [fgSrc, bgSrc, bgMode, bgGradient, chroma]);

  const handleCanvasPick = async (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!eyedropperActive || !fgSrc) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const img = await loadImageElement(fgSrc).catch(() => null);
    if (!img) return;
    const sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = dims.width || img.width;
    sampleCanvas.height = dims.height || img.height;
    const sctx = sampleCanvas.getContext('2d');
    if (!sctx) return;
    sctx.drawImage(img, 0, 0, sampleCanvas.width, sampleCanvas.height);
    const px = Math.min(
      sampleCanvas.width - 1,
      Math.max(0, Math.round(((e.clientX - rect.left) / rect.width) * sampleCanvas.width))
    );
    const py = Math.min(
      sampleCanvas.height - 1,
      Math.max(0, Math.round(((e.clientY - rect.top) / rect.height) * sampleCanvas.height))
    );
    const d = sctx.getImageData(px, py, 1, 1).data;
    const hex = `#${[d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
    setChroma((p) => ({ ...p, keyColorHex: hex }));
    setEyedropperActive(false);
  };

  const handleSaveCutout = (animateAfter = false) => {
    const canvas = canvasRef.current;
    if (!canvas || !fgSrc) return;
    const dataUrl = canvas.toDataURL('image/png');
    const item: GeneratedMediaItem = {
      id: `matte-${Date.now()}`,
      kind: 'photo',
      prompt: `Chroma Matte (${chroma.keyColorHex})`,
      provider: 'chroma-key-engine',
      model: `Chroma Keyer (thresh ${chroma.threshold}, spill ${chroma.spillSuppression}%)`,
      filename: `media/chroma-cutout-${Date.now().toString().slice(-4)}.png`,
      dataUrl,
      width: dims.width,
      height: dims.height,
      latencyMs: 30,
      createdAt: new Date().toLocaleTimeString(),
    };
    onAddMediaItem(item, true);
    if (animateAfter) onAnimateToVideo(item);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-1 items-start">
      <div className="lg:col-span-5 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={fgId || (fgUpload ? 'uploaded' : '')}
            onChange={(e) => setFgId(e.target.value)}
            className="flex-1 min-w-[170px] px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
          >
            {imageItems.length === 0 && !fgUpload && (
              <option value="">Upload or generate an image first...</option>
            )}
            {fgUpload && <option value="uploaded">Uploaded Source Image</option>}
            {imageItems.map((it) => (
              <option key={it.id} value={it.id}>
                Gallery: {it.prompt.slice(0, 40)}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => fgInputRef.current?.click()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-lg whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            Upload
          </button>
          <input
            ref={fgInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) {
                void blobToDataUrl(f).then((u) => {
                  setFgUpload(u);
                  setFgId('uploaded');
                });
              }
              e.target.value = '';
            }}
          />
        </div>

        {/* Key Presets + Eyedropper */}
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          {(
            [
              ['#00b140', 'Green Screen'],
              ['#0047bb', 'Blue Screen'],
              ['#ffffff', 'White Key'],
              ['#050505', 'Black Luma'],
            ] as const
          ).map(([hex, label]) => (
            <button
              key={hex}
              type="button"
              onClick={() => setChroma((p) => ({ ...p, keyColorHex: hex }))}
              className={`px-2 py-1 rounded border whitespace-nowrap ${
                chroma.keyColorHex.toLowerCase() === hex
                  ? 'bg-blue-600 text-white border-blue-600'
                  : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
              }`}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setEyedropperActive((v) => !v)}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded border whitespace-nowrap ${
              eyedropperActive
                ? 'bg-amber-600 text-white border-amber-600'
                : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
            }`}
          >
            <Pipette className="w-3 h-3" />
            {eyedropperActive ? 'Click Image...' : 'Pick Color'}
          </button>
          <input
            type="color"
            value={chroma.keyColorHex}
            onChange={(e) => setChroma((p) => ({ ...p, keyColorHex: e.target.value }))}
            className="w-6 h-6 rounded border-0 cursor-pointer"
          />
        </div>

        {/* Keying Sliders */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-[11px]">
          <label className="space-y-1 text-slate-600 dark:text-slate-300">
            <div className="flex justify-between font-mono tabular-nums">
              <span>Similarity</span>
              <span>{chroma.threshold}</span>
            </div>
            <input
              type="range"
              min={12}
              max={175}
              value={chroma.threshold}
              onChange={(e) => setChroma((p) => ({ ...p, threshold: Number(e.target.value) }))}
              className="w-full accent-blue-600"
            />
          </label>
          <label className="space-y-1 text-slate-600 dark:text-slate-300">
            <div className="flex justify-between font-mono tabular-nums">
              <span>Edge Smooth</span>
              <span>{chroma.smoothness}</span>
            </div>
            <input
              type="range"
              min={1}
              max={65}
              value={chroma.smoothness}
              onChange={(e) => setChroma((p) => ({ ...p, smoothness: Number(e.target.value) }))}
              className="w-full accent-blue-600"
            />
          </label>
          <label className="space-y-1 text-slate-600 dark:text-slate-300">
            <div className="flex justify-between font-mono tabular-nums">
              <span>Spill Suppress</span>
              <span>{chroma.spillSuppression}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={chroma.spillSuppression}
              onChange={(e) =>
                setChroma((p) => ({ ...p, spillSuppression: Number(e.target.value) }))
              }
              className="w-full accent-blue-600"
            />
          </label>
        </div>

        {/* Backdrop Replacement */}
        <div className="grid grid-cols-2 gap-2 text-xs">
          <select
            value={bgMode}
            onChange={(e) =>
              setBgMode(e.target.value as 'transparent' | 'gradient' | 'image')
            }
            className="px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
          >
            <option value="transparent">Transparent Alpha PNG</option>
            <option value="gradient">Replace: Studio Gradient</option>
            <option value="image">Replace: Gallery Photo</option>
          </select>

          {bgMode === 'gradient' ? (
            <select
              value={bgGradient}
              onChange={(e) =>
                setBgGradient(e.target.value as 'ocean' | 'ember' | 'emerald' | 'studio')
              }
              className="px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            >
              <option value="ocean">Ocean Blue</option>
              <option value="ember">Ember Dusk</option>
              <option value="emerald">Emerald Deep</option>
              <option value="studio">Dark Slate</option>
            </select>
          ) : bgMode === 'image' ? (
            <select
              value={bgImageId}
              onChange={(e) => setBgImageId(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            >
              <option value="">Choose backdrop photo...</option>
              {imageItems.map((it) => (
                <option key={it.id} value={it.id}>
                  {it.prompt.slice(0, 32)}
                </option>
              ))}
            </select>
          ) : (
            <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs text-slate-600 dark:text-slate-300">
              <input
                type="checkbox"
                checked={chroma.invertKey}
                onChange={(e) => setChroma((p) => ({ ...p, invertKey: e.target.checked }))}
              />
              Invert Matte Mask
            </label>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            disabled={!fgSrc}
            onClick={() => handleSaveCutout(false)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg whitespace-nowrap"
          >
            <Scissors className="w-3.5 h-3.5" />
            Save Keyed Cutout
          </button>
          <button
            type="button"
            disabled={!fgSrc}
            onClick={() => handleSaveCutout(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 rounded-lg whitespace-nowrap"
          >
            <Film className="w-3.5 h-3.5" />
            Animate Cutout
          </button>
          <button
            type="button"
            disabled={!fgSrc}
            onClick={() => {
              const url = canvasRef.current?.toDataURL('image/png');
              if (url) downloadSingleFile(`media/chroma-matte-${Date.now()}.png`, url);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 disabled:opacity-50 rounded-lg whitespace-nowrap"
          >
            <Download className="w-3 h-3" />
            Alpha PNG
          </button>
        </div>
      </div>

      <div
        className="lg:col-span-7 border border-slate-800 rounded-xl p-3 flex flex-col items-center justify-center min-h-[300px]"
        style={{
          backgroundImage:
            bgMode === 'transparent'
              ? 'linear-gradient(45deg, #0f172a 25%, #1e293b 25%, #1e293b 50%, #0f172a 50%, #0f172a 75%, #1e293b 75%, #1e293b 100%)'
              : undefined,
          backgroundSize: bgMode === 'transparent' ? '24px 24px' : undefined,
          backgroundColor: '#020617',
        }}
      >
        {fgSrc ? (
          <>
            <canvas
              ref={canvasRef}
              onClick={(e) => void handleCanvasPick(e)}
              className={`max-w-full max-h-[380px] rounded-lg object-contain ${
                eyedropperActive ? 'cursor-crosshair' : ''
              }`}
            />
            <p className="text-[11px] font-mono text-slate-300 mt-2 tabular-nums">
              Key {chroma.keyColorHex} · {dims.width}×{dims.height} px
            </p>
          </>
        ) : (
          <div className="text-center space-y-2 py-12">
            <Scissors className="w-6 h-6 text-slate-400 mx-auto" />
            <p className="text-xs text-slate-300">
              Generate or upload any photo to remove backgrounds or green screens cleanly.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

/* ============================================================================
 * 3. VIDEO FX, FRAME GRABBER & GIF/WEBM TRANSCODER (gifenc + Canvas FX)
 * ========================================================================== */

interface VideoFxLabPanelProps {
  gallery: GeneratedMediaItem[];
  onAddMediaItem: (item: GeneratedMediaItem, saveToHistory?: boolean) => void;
}

export function VideoFxLabPanel({ gallery, onAddMediaItem }: VideoFxLabPanelProps) {
  const videoItems = gallery.filter((g) => g.kind === 'video');
  const [selectedVideoId, setSelectedVideoId] = useState<string>(() => videoItems[0]?.id ?? '');
  const [uploadedVideoUrl, setUploadedVideoUrl] = useState<string | null>(null);
  const [colorGrade, setColorGrade] = useState<PhotoFilterKey>('cinema');
  const [letterbox, setLetterbox] = useState(true);
  const [watermarkText, setWatermarkText] = useState('OMNIROUTE STUDIO');
  const [playbackSpeed, setPlaybackSpeed] = useState<0.5 | 1 | 1.5 | 2>(1);
  const [filmGrain, setFilmGrain] = useState(18);
  const [exportFormat, setExportFormat] = useState<'webm' | 'gif'>('gif');
  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState('');
  const [error, setError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeVideoUrl =
    selectedVideoId === 'uploaded'
      ? uploadedVideoUrl
      : videoItems.find((v) => v.id === selectedVideoId)?.dataUrl ??
        videoItems[0]?.dataUrl ??
        uploadedVideoUrl;

  const activeCssFilter = PHOTO_FILTERS.find((f) => f.id === colorGrade)?.css ?? 'none';

  const handleCaptureFreezeFrame = () => {
    const vid = videoRef.current;
    if (!vid || !activeVideoUrl) return;
    const w = vid.videoWidth || 854;
    const h = vid.videoHeight || 480;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    if (activeCssFilter !== 'none') ctx.filter = activeCssFilter;
    ctx.drawImage(vid, 0, 0, w, h);
    const dataUrl = canvas.toDataURL('image/png');
    onAddMediaItem(
      {
        id: `frame-${Date.now()}`,
        kind: 'photo',
        prompt: `Freeze Frame (${vid.currentTime.toFixed(1)}s)`,
        provider: 'video-frame-grabber',
        model: `Still Frame (${colorGrade})`,
        filename: `media/frame-${Date.now().toString().slice(-4)}.png`,
        dataUrl,
        width: w,
        height: h,
        latencyMs: 15,
        createdAt: new Date().toLocaleTimeString(),
      },
      true
    );
  };

  const handleExportProcessed = async () => {
    if (!activeVideoUrl || processing) return;
    setProcessing(true);
    setError(null);
    setProgress(8);
    setStatus(`Preparing ${exportFormat.toUpperCase()} export...`);
    const startedAt = Date.now();
    try {
      const res = await processVideoWithEffects({
        sourceUrl: activeVideoUrl,
        colorGrade,
        letterbox,
        watermarkText,
        playbackSpeed,
        filmGrain,
        exportFormat,
        onProgress: (pct, lbl) => {
          setProgress(pct);
          setStatus(lbl);
        },
      });
      if (res.filenameExt === 'gif') {
        onAddMediaItem(
          {
            id: `gif-${Date.now()}`,
            kind: 'photo',
            prompt: `Animated GIF (${playbackSpeed}x, ${colorGrade})`,
            provider: 'gifenc-encoder',
            model: `gifenc 10fps Animated GIF`,
            filename: `media/fx-loop-${Date.now().toString().slice(-4)}.gif`,
            dataUrl: res.dataUrl,
            width: res.width,
            height: res.height,
            latencyMs: Date.now() - startedAt,
            createdAt: new Date().toLocaleTimeString(),
          },
          true
        );
      } else {
        onAddMediaItem(
          {
            id: `vid-fx-${Date.now()}`,
            kind: 'video',
            prompt: `Graded Video (${colorGrade}, ${playbackSpeed}x)`,
            provider: 'video-fx-engine',
            model: `Cinema Video FX (${colorGrade})`,
            filename: `media/fx-video-${Date.now().toString().slice(-4)}.webm`,
            dataUrl: res.dataUrl,
            width: res.width,
            height: res.height,
            latencyMs: Date.now() - startedAt,
            createdAt: new Date().toLocaleTimeString(),
          },
          true
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Video FX processing failed.');
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-1 items-start">
      <div className="lg:col-span-5 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedVideoId || (uploadedVideoUrl ? 'uploaded' : '')}
            onChange={(e) => setSelectedVideoId(e.target.value)}
            className="flex-1 min-w-[180px] px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
          >
            {videoItems.length === 0 && !uploadedVideoUrl && (
              <option value="">Generate or upload a video first...</option>
            )}
            {uploadedVideoUrl && <option value="uploaded">Uploaded Video File</option>}
            {videoItems.map((v) => (
              <option key={v.id} value={v.id}>
                Gallery: {v.prompt.slice(0, 40)}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-lg whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            Upload Video
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="video/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) {
                const url = URL.createObjectURL(f);
                setUploadedVideoUrl(url);
                setSelectedVideoId('uploaded');
              }
              e.target.value = '';
            }}
          />
        </div>

        <div className="grid grid-cols-2 gap-2.5 text-xs">
          <div>
            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
              LUT Color Grade
            </label>
            <select
              value={colorGrade}
              onChange={(e) => setColorGrade(e.target.value as PhotoFilterKey)}
              className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            >
              {PHOTO_FILTERS.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
              Speed Multiplier
            </label>
            <select
              value={playbackSpeed}
              onChange={(e) => setPlaybackSpeed(Number(e.target.value) as 0.5 | 1 | 1.5 | 2)}
              className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            >
              <option value={0.5}>0.5x Slow Motion</option>
              <option value={1}>1.0x Normal Speed</option>
              <option value={1.5}>1.5x Fast Pace</option>
              <option value={2}>2.0x Time-Lapse</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
              Corner Watermark
            </label>
            <input
              type="text"
              value={watermarkText}
              onChange={(e) => setWatermarkText(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
              Export Format
            </label>
            <select
              value={exportFormat}
              onChange={(e) => setExportFormat(e.target.value as 'webm' | 'gif')}
              className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            >
              <option value="gif">Animated GIF (gifenc)</option>
              <option value="webm">Graded Video (.webm)</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
            <input
              type="checkbox"
              checked={letterbox}
              onChange={(e) => setLetterbox(e.target.checked)}
            />
            2.39:1 Anamorphic Bars
          </label>
          <label className="flex items-center gap-2 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
            <span>Film Grain {filmGrain}</span>
            <input
              type="range"
              min={0}
              max={60}
              value={filmGrain}
              onChange={(e) => setFilmGrain(Number(e.target.value))}
              className="w-24 accent-blue-600"
            />
          </label>
        </div>

        {processing && (
          <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-500" />
                {status}
              </span>
              <span className="font-mono text-blue-600 dark:text-blue-400 tabular-nums">
                {progress}%
              </span>
            </div>
            <div className="w-full h-1.5 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
              <div className="h-full bg-blue-600 transition-all" style={{ width: `${progress}%` }} />
            </div>
          </div>
        )}

        {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            disabled={!activeVideoUrl || processing}
            onClick={() => void handleExportProcessed()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" />
            Export {exportFormat === 'gif' ? 'Animated GIF' : 'Graded WebM'}
          </button>
          <button
            type="button"
            disabled={!activeVideoUrl}
            onClick={handleCaptureFreezeFrame}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 rounded-lg whitespace-nowrap"
          >
            <Camera className="w-3.5 h-3.5" />
            Freeze Frame to Gallery
          </button>
        </div>
      </div>

      <div className="lg:col-span-7 bg-slate-950 border border-slate-800 rounded-xl p-3 flex flex-col items-center justify-center min-h-[300px]">
        {activeVideoUrl ? (
          <div className="relative w-full max-w-[600px] aspect-video bg-black rounded-lg overflow-hidden">
            <video
              ref={videoRef}
              src={activeVideoUrl}
              controls
              playsInline
              loop
              style={activeCssFilter !== 'none' ? { filter: activeCssFilter } : undefined}
              className="w-full h-full object-contain"
            />
            {letterbox && (
              <>
                <div className="pointer-events-none absolute top-0 inset-x-0 h-[11%] bg-black" />
                <div className="pointer-events-none absolute bottom-0 inset-x-0 h-[11%] bg-black" />
              </>
            )}
          </div>
        ) : (
          <div className="text-center space-y-2 py-12">
            <Film className="w-6 h-6 text-slate-500 mx-auto" />
            <p className="text-xs text-slate-400">
              Generate an AI Video or upload a local video clip to grade colors, adjust speed, grab stills, or export an animated GIF.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

/* ============================================================================
 * 4. LIVE GITHUB OPEN-SOURCE MEDIA TOOL EXPLORER
 * ========================================================================== */

interface GitHubToolRepo {
  id: number;
  fullName: string;
  name: string;
  owner: string;
  description: string;
  stars: number;
  forks: number;
  language: string;
  license: string;
  topics: string[];
  htmlUrl: string;
  homepage: string;
  category: 'video' | 'photo' | 'canvas' | 'ai-media';
  studioModeHint?: string;
}

interface GitHubMediaToolsPanelProps {
  onLaunchStudioMode: (mode: string) => void;
}

export function GitHubMediaToolsPanel({ onLaunchStudioMode }: GitHubMediaToolsPanelProps) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<'all' | 'video' | 'photo' | 'canvas' | 'ai-media'>('all');
  const [loading, setLoading] = useState(false);
  const [live, setLive] = useState(true);
  const [items, setItems] = useState<GitHubToolRepo[]>([]);
  const [error, setError] = useState<string | null>(null);

  const runSearch = async (qVal = query, catVal = category) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/omniroute/github/search?q=${encodeURIComponent(qVal.trim())}&category=${encodeURIComponent(catVal)}`
      );
      const data = (await res.json()) as {
        items?: GitHubToolRepo[];
        live?: boolean;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'GitHub search failed.');
      setItems(data.items ?? []);
      setLive(Boolean(data.live));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'GitHub lookup failed.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void runSearch('', 'all');
  }, []);

  return (
    <div className="space-y-3 pt-1">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void runSearch(query, category);
        }}
        className="flex flex-wrap items-center gap-2"
      >
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search GitHub open-source photo & video engines (e.g. webcodecs, ffmpeg.wasm, background-removal, shader, canvas)..."
          className="flex-1 min-w-[230px] px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
        />
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
          {(
            [
              ['all', 'All Tools'],
              ['video', 'Video & Codecs'],
              ['photo', 'Photo & Shaders'],
              ['canvas', 'Layer Canvas'],
              ['ai-media', 'AI Upscale & Matte'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setCategory(id);
                void runSearch(query, id);
              }}
              className={`px-2.5 py-1 text-xs rounded whitespace-nowrap ${
                category === id
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-medium'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="submit"
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg whitespace-nowrap"
        >
          {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
          Search GitHub
        </button>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
        <span>
          {live
            ? 'Live GitHub Repository Search · Ranked by stars'
            : 'Curated Verified Open-Source Media Repositories'}
        </span>
        <span className="font-mono tabular-nums">{items.length} repositories</span>
      </div>

      {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
        {items.map((repo) => (
          <div
            key={repo.id}
            className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex flex-col justify-between gap-3"
          >
            <div className="space-y-1.5">
              <div className="flex items-start justify-between gap-2">
                <a
                  href={repo.htmlUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs font-semibold text-slate-900 dark:text-white hover:text-blue-600 dark:hover:text-blue-400 truncate"
                >
                  {repo.fullName}
                </a>
                <span className="text-[11px] font-mono text-amber-600 dark:text-amber-400 tabular-nums shrink-0">
                  ★ {repo.stars >= 1000 ? `${(repo.stars / 1000).toFixed(1)}k` : repo.stars}
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">
                {repo.description}
              </p>
              <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono text-slate-500 dark:text-slate-400">
                <span>{repo.language}</span>
                <span aria-hidden="true">·</span>
                <span>{repo.license}</span>
                {repo.topics.slice(0, 2).map((t) => (
                  <span key={t}>· #{t}</span>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              {repo.studioModeHint && (
                <button
                  type="button"
                  onClick={() => onLaunchStudioMode(repo.studioModeHint!)}
                  className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 hover:border-blue-400 rounded whitespace-nowrap"
                >
                  <Sparkles className="w-3 h-3" />
                  Use Equivalent Engine
                </button>
              )}
              <a
                href={repo.htmlUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-blue-400 rounded whitespace-nowrap"
              >
                GitHub
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
