import { useEffect, useRef, useState } from 'react';
import {
  Download,
  Film,
  FlipHorizontal,
  FlipVertical,
  ImagePlus,
  Loader2,
  Music,
  Play,
  RotateCw,
  SlidersHorizontal,
  Sparkles,
  Type,
  Upload,
} from 'lucide-react';
import { downloadSingleFile } from '../utils/codeBlocks';
import {
  ASPECT_MAP,
  applyProShaderEffectsToCanvas,
  type AspectKey,
  type AudioTrackType,
  blobToDataUrl,
  DEFAULT_PHOTO_EDIT,
  DEFAULT_PRO_SHADER,
  drawEditedPhotoToCanvas,
  drawPosterToCanvas,
  type DuotonePreset,
  type GeneratedMediaItem,
  loadImageElement,
  PHOTO_FILTERS,
  type PhotoEditParams,
  type PhotoFilterKey,
  type PosterConfig,
  type PosterLayout,
  type ProShaderParams,
  renderAudioVisualizerWebm,
  type VisualizerStyle,
} from '../utils/mediaRenderEngine';

const ACCENT_PALETTES = [
  { label: 'Cobalt Blue', hex: '#3b82f6' },
  { label: 'Emerald', hex: '#10b981' },
  { label: 'Amber Gold', hex: '#f59e0b' },
  { label: 'Crimson', hex: '#ef4444' },
  { label: 'Crisp White', hex: '#f8fafc' },
];

interface PosterMakerPanelProps {
  gallery: GeneratedMediaItem[];
  onAddMediaItem: (item: GeneratedMediaItem, saveToHistory?: boolean) => void;
  onAnimateToVideo: (item: GeneratedMediaItem) => void;
}

export function PosterMakerPanel({
  gallery,
  onAddMediaItem,
  onAnimateToVideo,
}: PosterMakerPanelProps) {
  const imageItems = gallery.filter((g) => g.kind === 'photo' || g.kind === 'svg');
  const [selectedBgId, setSelectedBgId] = useState<string>('gradient');
  const [uploadedBgUrl, setUploadedBgUrl] = useState<string | null>(null);
  const [config, setConfig] = useState<PosterConfig>({
    headline: 'Next-Gen Cloud Inference',
    subheadline: 'Real-time streaming · Zero token cost · Open-weights control plane',
    tag: 'OMNIROUTE STUDIO',
    layout: 'cinema-lower',
    aspect: '16:9',
    accentHex: '#3b82f6',
    filterId: 'cinema',
    backdropGradient: 'ocean',
  });
  const [saving, setSaving] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const uploadRef = useRef<HTMLInputElement | null>(null);

  const activeBgSrc =
    selectedBgId === 'uploaded'
      ? uploadedBgUrl
      : selectedBgId === 'gradient'
        ? null
        : imageItems.find((i) => i.id === selectedBgId)?.dataUrl ?? null;

  useEffect(() => {
    let cancelled = false;
    const draw = async () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      let img: HTMLImageElement | null = null;
      if (activeBgSrc) {
        img = await loadImageElement(activeBgSrc).catch(() => null);
      }
      if (!cancelled) {
        drawPosterToCanvas(canvas, img, config);
      }
    };
    void draw();
    return () => {
      cancelled = true;
    };
  }, [activeBgSrc, config]);

  const exportCanvasUrl = (format: 'image/png' | 'image/jpeg' | 'image/webp'): string | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    return canvas.toDataURL(format, 0.94);
  };

  const handleSavePoster = (animateAfter = false) => {
    const dataUrl = exportCanvasUrl('image/png');
    if (!dataUrl) return;
    setSaving(true);
    const dims = ASPECT_MAP[config.aspect];
    const slug =
      config.headline
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 28) || 'poster';
    const item: GeneratedMediaItem = {
      id: `poster-${Date.now()}`,
      kind: 'photo',
      prompt: `Poster: ${config.headline}`,
      provider: 'poster-maker',
      model: `Poster Composer (${config.layout})`,
      filename: `media/${slug}-poster-${Date.now().toString().slice(-4)}.png`,
      dataUrl,
      width: dims.w,
      height: dims.h,
      latencyMs: 40,
      createdAt: new Date().toLocaleTimeString(),
    };
    onAddMediaItem(item, true);
    setSaving(false);
    if (animateAfter) onAnimateToVideo(item);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-1 items-start">
      <div className="lg:col-span-5 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div className="sm:col-span-2">
            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
              Headline Typography
            </label>
            <input
              type="text"
              value={config.headline}
              onChange={(e) => setConfig((c) => ({ ...c, headline: e.target.value }))}
              className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
              Subheadline
            </label>
            <input
              type="text"
              value={config.subheadline}
              onChange={(e) => setConfig((c) => ({ ...c, subheadline: e.target.value }))}
              className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
              Corner Kicker / Tag
            </label>
            <input
              type="text"
              value={config.tag}
              onChange={(e) => setConfig((c) => ({ ...c, tag: e.target.value }))}
              className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
              Layout Frame
            </label>
            <select
              value={config.layout}
              onChange={(e) => setConfig((c) => ({ ...c, layout: e.target.value as PosterLayout }))}
              className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            >
              <option value="cinema-lower">Cinema Lower-Third</option>
              <option value="magazine-center">Magazine Cover Center</option>
              <option value="youtube-bold">YouTube Thumbnail Bold</option>
              <option value="split-hero">Split-Screen Editorial</option>
              <option value="minimal-card">Minimal Framed Card</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
              Aspect Ratio
            </label>
            <select
              value={config.aspect}
              onChange={(e) => setConfig((c) => ({ ...c, aspect: e.target.value as AspectKey }))}
              className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            >
              {(Object.keys(ASPECT_MAP) as AspectKey[]).map((k) => (
                <option key={k} value={k}>
                  {ASPECT_MAP[k].label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
              Photo LUT Filter
            </label>
            <select
              value={config.filterId}
              onChange={(e) =>
                setConfig((c) => ({ ...c, filterId: e.target.value as PhotoFilterKey }))
              }
              className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            >
              {PHOTO_FILTERS.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-[11px] text-slate-500 dark:text-slate-400">
              Background Source
            </label>
            <button
              type="button"
              onClick={() => uploadRef.current?.click()}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
            >
              <Upload className="w-3 h-3" />
              Upload Photo
            </button>
            <input
              ref={uploadRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) {
                  void blobToDataUrl(f).then((u) => {
                    setUploadedBgUrl(u);
                    setSelectedBgId('uploaded');
                  });
                }
                e.target.value = '';
              }}
            />
          </div>

          <select
            value={selectedBgId}
            onChange={(e) => setSelectedBgId(e.target.value)}
            className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
          >
            <option value="gradient">Studio Gradient Backdrop</option>
            {uploadedBgUrl && <option value="uploaded">Uploaded Photo Backdrop</option>}
            {imageItems.map((it) => (
              <option key={it.id} value={it.id}>
                Gallery: {it.prompt.slice(0, 44)}
              </option>
            ))}
          </select>

          {selectedBgId === 'gradient' && (
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['ocean', 'Ocean Slate'],
                  ['ember', 'Ember Dusk'],
                  ['emerald', 'Forest Emerald'],
                  ['midnight', 'Midnight'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setConfig((c) => ({ ...c, backdropGradient: id }))}
                  className={`px-2 py-1 text-[11px] rounded border ${
                    config.backdropGradient === id
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">Accent:</span>
          {ACCENT_PALETTES.map((p) => (
            <button
              key={p.hex}
              type="button"
              onClick={() => setConfig((c) => ({ ...c, accentHex: p.hex }))}
              title={p.label}
              className={`w-5 h-5 rounded-full border-2 transition-transform ${
                config.accentHex === p.hex
                  ? 'border-slate-900 dark:border-white scale-110'
                  : 'border-slate-300 dark:border-slate-700'
              }`}
              style={{ backgroundColor: p.hex }}
            />
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            disabled={saving}
            onClick={() => handleSavePoster(false)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg whitespace-nowrap"
          >
            <Type className="w-3.5 h-3.5" />
            Save Poster to Gallery
          </button>
          <button
            type="button"
            onClick={() => handleSavePoster(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg whitespace-nowrap"
          >
            <Film className="w-3.5 h-3.5" />
            Animate Poster Video
          </button>
          <button
            type="button"
            onClick={() => {
              const url = exportCanvasUrl('image/png');
              if (url) downloadSingleFile(`media/poster-${Date.now()}.png`, url);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 rounded-lg whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            PNG
          </button>
          <button
            type="button"
            onClick={() => {
              const url = exportCanvasUrl('image/jpeg');
              if (url) downloadSingleFile(`media/poster-${Date.now()}.jpg`, url);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 rounded-lg whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            JPG
          </button>
        </div>
      </div>

      <div className="lg:col-span-7 bg-slate-950 border border-slate-800 rounded-xl p-3 flex flex-col items-center justify-center min-h-[300px]">
        <canvas ref={canvasRef} className="max-w-full max-h-[380px] rounded-lg object-contain" />
        <p className="text-[11px] font-mono text-slate-400 mt-2 tabular-nums">
          Live Canvas · {ASPECT_MAP[config.aspect].w}×{ASPECT_MAP[config.aspect].h} px
        </p>
      </div>
    </div>
  );
}

interface PhotoRemixPanelProps {
  gallery: GeneratedMediaItem[];
  onAddMediaItem: (item: GeneratedMediaItem, saveToHistory?: boolean) => void;
  onAnimateToVideo: (item: GeneratedMediaItem) => void;
}

export function PhotoRemixPanel({
  gallery,
  onAddMediaItem,
  onAnimateToVideo,
}: PhotoRemixPanelProps) {
  const imageItems = gallery.filter((g) => g.kind === 'photo' || g.kind === 'svg');
  const [selectedId, setSelectedId] = useState<string>(() => imageItems[0]?.id ?? '');
  const [uploadedSrc, setUploadedSrc] = useState<string | null>(null);
  const [edit, setEdit] = useState<PhotoEditParams>(DEFAULT_PHOTO_EDIT);
  const [shader, setShader] = useState<ProShaderParams>(DEFAULT_PRO_SHADER);
  const [showOriginal, setShowOriginal] = useState(false);
  const [dims, setDims] = useState({ width: 0, height: 0 });
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const activeItem = imageItems.find((i) => i.id === selectedId) ?? imageItems[0] ?? null;
  const activeSrc = selectedId === 'uploaded' ? uploadedSrc : activeItem?.dataUrl ?? uploadedSrc;

  useEffect(() => {
    let cancelled = false;
    const render = async () => {
      const canvas = canvasRef.current;
      if (!canvas || !activeSrc) return;
      const img = await loadImageElement(activeSrc).catch(() => null);
      if (img && !cancelled) {
        const res = drawEditedPhotoToCanvas(
          canvas,
          img,
          showOriginal ? DEFAULT_PHOTO_EDIT : edit
        );
        if (!showOriginal) {
          applyProShaderEffectsToCanvas(canvas, shader);
        }
        setDims(res);
      }
    };
    void render();
    return () => {
      cancelled = true;
    };
  }, [activeSrc, edit, shader, showOriginal]);

  const exportDataUrl = (fmt: 'image/png' | 'image/jpeg' | 'image/webp'): string | null => {
    const canvas = canvasRef.current;
    if (!canvas || !activeSrc) return null;
    return canvas.toDataURL(fmt, 0.92);
  };

  const handleSaveCopy = (animateAfter = false) => {
    const dataUrl = exportDataUrl('image/png');
    if (!dataUrl) return;
    const baseName = (activeItem?.prompt || 'photo-remix')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 28);
    const item: GeneratedMediaItem = {
      id: `remix-${Date.now()}`,
      kind: 'photo',
      prompt: `Remixed: ${activeItem?.prompt || 'Uploaded Photo'}`,
      provider: 'photo-remix-studio',
      model: `Canvas Editor (${edit.targetAspect}, ${edit.rotateDeg}deg)`,
      filename: `media/${baseName || 'remix'}-${Date.now().toString().slice(-4)}.png`,
      dataUrl,
      width: dims.width,
      height: dims.height,
      latencyMs: 25,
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
            value={selectedId || (uploadedSrc ? 'uploaded' : '')}
            onChange={(e) => setSelectedId(e.target.value)}
            className="flex-1 min-w-[180px] px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
          >
            {imageItems.length === 0 && !uploadedSrc && (
              <option value="">Generate or upload a photo first...</option>
            )}
            {uploadedSrc && <option value="uploaded">Uploaded Photo</option>}
            {imageItems.map((it) => (
              <option key={it.id} value={it.id}>
                Gallery: {it.prompt.slice(0, 48)}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg whitespace-nowrap"
          >
            <ImagePlus className="w-3.5 h-3.5" />
            Upload
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) {
                void blobToDataUrl(f).then((u) => {
                  setUploadedSrc(u);
                  setSelectedId('uploaded');
                });
              }
              e.target.value = '';
            }}
          />
        </div>

        {/* Sliders */}
        <div className="grid grid-cols-2 gap-2.5 text-[11px]">
          {(
            [
              ['Brightness', 'brightness', 50, 150, '%'],
              ['Contrast', 'contrast', 50, 160, '%'],
              ['Saturation', 'saturation', 0, 200, '%'],
              ['Sepia Warmth', 'sepia', 0, 100, '%'],
              ['Soft Blur', 'blur', 0, 10, 'px'],
              ['Edge Vignette', 'vignette', 0, 100, '%'],
            ] as const
          ).map(([label, key, min, max, unit]) => (
            <label key={key} className="space-y-1 text-slate-600 dark:text-slate-300">
              <div className="flex justify-between font-mono tabular-nums">
                <span>{label}</span>
                <span>
                  {edit[key]}
                  {unit}
                </span>
              </div>
              <input
                type="range"
                min={min}
                max={max}
                value={edit[key]}
                onChange={(e) => setEdit((p) => ({ ...p, [key]: Number(e.target.value) }))}
                className="w-full accent-blue-600"
              />
            </label>
          ))}
        </div>

        {/* Transform & Crop Controls */}
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          <button
            type="button"
            onClick={() =>
              setEdit((p) => ({ ...p, rotateDeg: ((p.rotateDeg + 90) % 360) as 0 | 90 | 180 | 270 }))
            }
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-md"
          >
            <RotateCw className="w-3.5 h-3.5" />
            Rotate ({edit.rotateDeg}°)
          </button>
          <button
            type="button"
            onClick={() => setEdit((p) => ({ ...p, flipH: !p.flipH }))}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-md border ${
              edit.flipH
                ? 'bg-blue-600 text-white border-blue-600'
                : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
            }`}
          >
            <FlipHorizontal className="w-3.5 h-3.5" />
            Flip H
          </button>
          <button
            type="button"
            onClick={() => setEdit((p) => ({ ...p, flipV: !p.flipV }))}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-md border ${
              edit.flipV
                ? 'bg-blue-600 text-white border-blue-600'
                : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
            }`}
          >
            <FlipVertical className="w-3.5 h-3.5" />
            Flip V
          </button>

          <select
            value={edit.targetAspect}
            onChange={(e) =>
              setEdit((p) => ({ ...p, targetAspect: e.target.value as 'original' | AspectKey }))
            }
            className="px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
          >
            <option value="original">Crop: Original</option>
            <option value="16:9">Crop: 16:9 HD</option>
            <option value="1:1">Crop: 1:1 Square</option>
            <option value="4:3">Crop: 4:3 Photo</option>
            <option value="9:16">Crop: 9:16 Vertical</option>
          </select>

          <button
            type="button"
            onClick={() => {
              setEdit(DEFAULT_PHOTO_EDIT);
              setShader(DEFAULT_PRO_SHADER);
              setShowOriginal(false);
            }}
            className="px-2.5 py-1.5 text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white"
          >
            Reset All
          </button>
        </div>

        {/* Pro Shader & Pixel FX */}
        <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2 text-[11px]">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-slate-800 dark:text-slate-200">
              Pro Shader FX (RGB · Bloom · Grain · Duotone)
            </span>
            <select
              value={shader.duotone}
              onChange={(e) =>
                setShader((p) => ({ ...p, duotone: e.target.value as DuotonePreset }))
              }
              className="px-2 py-0.5 text-[11px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
            >
              <option value="none">Duotone: Off</option>
              <option value="cyber-gold">Cyber Gold</option>
              <option value="arctic-cobalt">Arctic Cobalt</option>
              <option value="infrared">Infrared Rose</option>
              <option value="emerald-noir">Emerald Noir</option>
            </select>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 font-mono tabular-nums text-slate-600 dark:text-slate-300">
            {(
              [
                ['RGB Split', 'chromaticAberration', 0, 14, 'px'],
                ['Bloom Glow', 'bloomGlow', 0, 100, '%'],
                ['Film Grain', 'filmGrain', 0, 50, ''],
                ['Tilt-Shift', 'tiltShift', 0, 100, '%'],
                ['Pixelate', 'pixelate', 1, 24, 'px'],
                ['Emboss', 'embossEdge', 0, 100, '%'],
              ] as const
            ).map(([label, key, min, max, unit]) => (
              <label key={key} className="space-y-0.5">
                <div className="flex justify-between">
                  <span>{label}</span>
                  <span>
                    {shader[key]}
                    {unit}
                  </span>
                </div>
                <input
                  type="range"
                  min={min}
                  max={max}
                  value={shader[key]}
                  onChange={(e) =>
                    setShader((p) => ({ ...p, [key]: Number(e.target.value) }))
                  }
                  className="w-full accent-blue-600"
                />
              </label>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            disabled={!activeSrc}
            onClick={() => handleSaveCopy(false)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg whitespace-nowrap"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            Save Remixed Photo
          </button>
          <button
            type="button"
            disabled={!activeSrc}
            onClick={() => handleSaveCopy(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 rounded-lg whitespace-nowrap"
          >
            <Film className="w-3.5 h-3.5" />
            To Video
          </button>
          {(
            [
              ['image/png', 'png', 'PNG'],
              ['image/jpeg', 'jpg', 'JPG'],
              ['image/webp', 'webp', 'WebP'],
            ] as const
          ).map(([mime, ext, label]) => (
            <button
              key={ext}
              type="button"
              disabled={!activeSrc}
              onClick={() => {
                const u = exportDataUrl(mime);
                if (u) downloadSingleFile(`media/remix-${Date.now()}.${ext}`, u);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 disabled:opacity-50 rounded-lg"
            >
              <Download className="w-3 h-3" />
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="lg:col-span-7 bg-slate-950 border border-slate-800 rounded-xl p-3 flex flex-col items-center justify-center min-h-[300px]">
        {activeSrc ? (
          <>
            <canvas ref={canvasRef} className="max-w-full max-h-[380px] rounded-lg object-contain" />
            <div className="w-full flex flex-wrap items-center justify-between gap-2 mt-2 px-1">
              <p className="text-[11px] font-mono text-slate-400 tabular-nums">
                Output {dims.width}×{dims.height} px {showOriginal ? '(Original Preview)' : '(Live FX)'}
              </p>
              <button
                type="button"
                onClick={() => setShowOriginal((v) => !v)}
                className={`px-2.5 py-1 text-[11px] font-medium rounded border whitespace-nowrap ${
                  showOriginal
                    ? 'bg-amber-600 text-white border-amber-500'
                    : 'bg-slate-900 text-slate-300 border-slate-700 hover:border-slate-500'
                }`}
              >
                {showOriginal ? 'Showing Original · Switch to FX' : 'Compare Original'}
              </button>
            </div>
          </>
        ) : (
          <div className="text-center space-y-2 py-12">
            <Sparkles className="w-6 h-6 text-slate-500 mx-auto" />
            <p className="text-xs text-slate-400">
              Generate an AI photo or upload a local image to crop, rotate, grade, apply pro shaders, and export.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

interface MusicVisualizerPanelProps {
  gallery: GeneratedMediaItem[];
  onAddMediaItem: (item: GeneratedMediaItem, saveToHistory?: boolean) => void;
}

export function MusicVisualizerPanel({ gallery, onAddMediaItem }: MusicVisualizerPanelProps) {
  const imageItems = gallery.filter((g) => g.kind === 'photo' || g.kind === 'svg');
  const [title, setTitle] = useState('Midnight Telemetry');
  const [artist, setArtist] = useState('OmniRoute Sound Engine');
  const [style, setStyle] = useState<VisualizerStyle>('circular');
  const [accentHex, setAccentHex] = useState('#3b82f6');
  const [aspect, setAspect] = useState<AspectKey>('16:9');
  const [durationSec, setDurationSec] = useState<6 | 10 | 15>(10);
  const [audioTrack, setAudioTrack] = useState<AudioTrackType>('synthwave');
  const [customAudioFile, setCustomAudioFile] = useState<File | null>(null);
  const [bgId, setBgId] = useState<string>('none');
  const [rendering, setRendering] = useState(false);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState('');
  const [error, setError] = useState<string | null>(null);

  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);

  const bgDataUrl = bgId === 'none' ? null : imageItems.find((i) => i.id === bgId)?.dataUrl ?? null;

  // Lightweight live preview animation on the preview canvas
  useEffect(() => {
    let raf = 0;
    let tick = 0;
    const drawFrame = () => {
      const canvas = previewCanvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      tick += 0.04;
      const w = canvas.width;
      const h = canvas.height;
      ctx.fillStyle = '#020617';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = accentHex;
      ctx.strokeStyle = accentHex;

      const count = 40;
      if (style === 'bars') {
        const bw = (w * 0.78) / count - 3;
        for (let i = 0; i < count; i += 1) {
          const amp = (0.25 + 0.75 * Math.abs(Math.sin(tick * 2.2 + i * 0.35))) * h * 0.42;
          ctx.fillRect(w * 0.11 + i * (bw + 3), h * 0.68 - amp, bw, amp);
        }
      } else if (style === 'mirror') {
        const bw = (w * 0.78) / count - 3;
        for (let i = 0; i < count; i += 1) {
          const amp = (0.2 + 0.8 * Math.abs(Math.cos(tick * 2.4 + i * 0.3))) * h * 0.22;
          ctx.fillRect(w * 0.11 + i * (bw + 3), h * 0.48 - amp, bw, amp * 2);
        }
      } else if (style === 'circular') {
        const cx = w / 2;
        const cy = h * 0.45;
        const r = Math.min(w, h) * 0.19;
        ctx.lineWidth = 2.5;
        for (let i = 0; i < count; i += 1) {
          const ang = (i / count) * Math.PI * 2 - Math.PI / 2;
          const amp = 8 + Math.abs(Math.sin(tick * 2.6 + i * 0.4)) * r * 0.85;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(ang) * r, cy + Math.sin(ang) * r);
          ctx.lineTo(cx + Math.cos(ang) * (r + amp), cy + Math.sin(ang) * (r + amp));
          ctx.stroke();
        }
      } else {
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        for (let i = 0; i < count; i += 1) {
          const px = w * 0.1 + (i / (count - 1)) * w * 0.8;
          const py = h * 0.46 + Math.sin(tick * 3.2 + i * 0.45) * h * 0.18;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
      }
      ctx.textAlign = 'center';
      ctx.font = '700 18px system-ui, sans-serif';
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(title.trim() || 'OmniRoute Soundscape', w / 2, h * 0.82);
      ctx.font = '500 11px monospace';
      ctx.fillStyle = '#94a3b8';
      ctx.fillText(artist.trim() || 'Synthesized Live WebAudio', w / 2, h * 0.9);
      raf = requestAnimationFrame(drawFrame);
    };
    raf = requestAnimationFrame(drawFrame);
    return () => cancelAnimationFrame(raf);
  }, [style, accentHex, title, artist]);

  const handleRender = async () => {
    if (rendering) return;
    setRendering(true);
    setError(null);
    setProgress(10);
    setStatus('Initializing WebAudio spectrum & MediaRecorder...');
    const startedAt = Date.now();
    const renderW = aspect === '9:16' ? 540 : aspect === '1:1' ? 640 : 854;
    const renderH = aspect === '9:16' ? 960 : aspect === '1:1' ? 640 : 480;

    try {
      const dataUrl = await renderAudioVisualizerWebm({
        title,
        artist,
        style,
        accentHex,
        width: renderW,
        height: renderH,
        durationSec,
        audioTrack,
        customAudioFile,
        backgroundDataUrl: bgDataUrl,
        onProgress: (pct, lbl) => {
          setProgress(pct);
          setStatus(lbl);
        },
      });
      const slug =
        title
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 26) || 'music-video';
      const item: GeneratedMediaItem = {
        id: `vid-viz-${Date.now()}`,
        kind: 'video',
        prompt: `Music Video: ${title} (${style})`,
        provider: 'audio-visualizer-engine',
        model: `${customAudioFile ? customAudioFile.name : audioTrack} + ${style} WebM`,
        filename: `media/${slug}-visualizer-${Date.now().toString().slice(-4)}.webm`,
        dataUrl,
        width: renderW,
        height: renderH,
        latencyMs: Date.now() - startedAt,
        createdAt: new Date().toLocaleTimeString(),
      };
      onAddMediaItem(item, true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Audio visualizer render failed.');
    } finally {
      setRendering(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-1 items-start">
      <div className="lg:col-span-6 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div>
            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
              Track Title
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
              Artist / Label
            </label>
            <input
              type="text"
              value={artist}
              onChange={(e) => setArtist(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
              Visualizer Mode
            </label>
            <select
              value={style}
              onChange={(e) => setStyle(e.target.value as VisualizerStyle)}
              className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            >
              <option value="circular">Circular Orbital Spectrum</option>
              <option value="bars">Studio Frequency Bars</option>
              <option value="mirror">Dual Mirror Waveform</option>
              <option value="oscilloscope">Analog Oscilloscope</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
              Audio Source
            </label>
            <select
              value={customAudioFile ? 'custom' : audioTrack}
              onChange={(e) => {
                if (e.target.value === 'custom') {
                  audioInputRef.current?.click();
                } else {
                  setCustomAudioFile(null);
                  setAudioTrack(e.target.value as AudioTrackType);
                }
              }}
              className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            >
              <option value="synthwave">Synthwave Bass &amp; Arp</option>
              <option value="pulse">Cyber Pulse Beat</option>
              <option value="ambient">Ambient Cinema Pad</option>
              <option value="lofi">Warm Lo-Fi Chord</option>
              {customAudioFile && <option value="custom">File: {customAudioFile.name}</option>}
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
              Aspect &amp; Duration
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              <select
                value={aspect}
                onChange={(e) => setAspect(e.target.value as AspectKey)}
                className="px-2 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              >
                <option value="16:9">16:9 HD</option>
                <option value="9:16">9:16 Reels</option>
                <option value="1:1">1:1 Square</option>
              </select>
              <select
                value={durationSec}
                onChange={(e) => setDurationSec(Number(e.target.value) as 6 | 10 | 15)}
                className="px-2 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              >
                <option value={6}>6s clip</option>
                <option value={10}>10s clip</option>
                <option value={15}>15s clip</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
              Background Cover Art
            </label>
            <select
              value={bgId}
              onChange={(e) => setBgId(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            >
              <option value="none">Dark Studio Canvas</option>
              {imageItems.map((it) => (
                <option key={it.id} value={it.id}>
                  {it.prompt.slice(0, 40)}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-slate-500 dark:text-slate-400">Waveform Accent:</span>
            {ACCENT_PALETTES.map((p) => (
              <button
                key={p.hex}
                type="button"
                onClick={() => setAccentHex(p.hex)}
                className={`w-5 h-5 rounded-full border-2 ${
                  accentHex === p.hex
                    ? 'border-slate-900 dark:border-white scale-110'
                    : 'border-slate-300 dark:border-slate-700'
                }`}
                style={{ backgroundColor: p.hex }}
              />
            ))}
          </div>

          <button
            type="button"
            onClick={() => audioInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md"
          >
            <Music className="w-3 h-3 text-emerald-500" />
            {customAudioFile ? 'Change Audio File' : 'Upload MP3 / WAV'}
          </button>
          <input
            ref={audioInputRef}
            type="file"
            accept="audio/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) setCustomAudioFile(f);
              e.target.value = '';
            }}
          />
        </div>

        {rendering && (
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

        <button
          type="button"
          disabled={rendering}
          onClick={() => void handleRender()}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg whitespace-nowrap"
        >
          {rendering ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Recording Audio Video...
            </>
          ) : (
            <>
              <Play className="w-3.5 h-3.5" />
              Render Music Video (.webm)
            </>
          )}
        </button>
      </div>

      <div className="lg:col-span-6 bg-slate-950 border border-slate-800 rounded-xl p-3 flex flex-col items-center justify-center">
        <canvas
          ref={previewCanvasRef}
          width={560}
          height={315}
          className="w-full max-w-[560px] rounded-lg"
        />
        <p className="text-[11px] font-mono text-slate-400 mt-2">
          Live Audio-Reactive Preview · Syncs WebAudio frequency spectrum to WebM
        </p>
      </div>
    </div>
  );
}
