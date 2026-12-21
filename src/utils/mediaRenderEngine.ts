import { GIFEncoder, applyPalette, quantize } from 'gifenc';
import {
  BufferTarget,
  CanvasSource,
  Mp4OutputFormat,
  Output,
  canEncodeVideo,
} from 'mediabunny';

export type AspectKey = '16:9' | '1:1' | '4:3' | '9:16';
export type AudioTrackType = 'none' | 'ambient' | 'pulse' | 'lofi' | 'synthwave';
export type VideoTransition = 'crossfade' | 'slide' | 'zoom-dissolve' | 'wipe-reveal' | 'beat-flash';
export type PhotoFilterKey = 'none' | 'cinema' | 'warm' | 'noir' | 'vivid' | 'cool';
export type CaptionPosition = 'bottom' | 'center' | 'top' | 'none';
export type SceneMotion = 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right' | 'zoom-punch';
export type VisualizerStyle = 'bars' | 'circular' | 'mirror' | 'oscilloscope';
export type PosterLayout =
  | 'cinema-lower'
  | 'magazine-center'
  | 'youtube-bold'
  | 'split-hero'
  | 'minimal-card';

export interface GeneratedMediaItem {
  id: string;
  kind: 'photo' | 'svg' | 'video';
  prompt: string;
  provider: string;
  model: string;
  filename: string;
  dataUrl: string;
  rawText?: string;
  width: number;
  height: number;
  latencyMs: number;
  createdAt: string;
}

export interface StoryboardScene {
  caption: string;
  imagePrompt: string;
  motion: SceneMotion;
  imageDataUrl?: string;
  durationSec?: number;
}

export interface PhotoEditParams {
  brightness: number; // 50-150 (100 default)
  contrast: number; // 50-160 (100 default)
  saturation: number; // 0-200 (100 default)
  sepia: number; // 0-100 (0 default)
  blur: number; // 0-12 (0 default)
  vignette: number; // 0-100 (0 default)
  rotateDeg: 0 | 90 | 180 | 270;
  flipH: boolean;
  flipV: boolean;
  targetAspect: 'original' | AspectKey;
}

export const DEFAULT_PHOTO_EDIT: PhotoEditParams = {
  brightness: 100,
  contrast: 100,
  saturation: 100,
  sepia: 0,
  blur: 0,
  vignette: 0,
  rotateDeg: 0,
  flipH: false,
  flipV: false,
  targetAspect: 'original',
};

export interface PosterConfig {
  headline: string;
  subheadline: string;
  tag: string;
  layout: PosterLayout;
  aspect: AspectKey;
  accentHex: string;
  filterId: PhotoFilterKey;
  backdropGradient: string;
}

export const ASPECT_MAP: Record<AspectKey, { w: number; h: number; label: string }> = {
  '16:9': { w: 1024, h: 576, label: '16:9 Landscape' },
  '1:1': { w: 768, h: 768, label: '1:1 Square' },
  '4:3': { w: 896, h: 672, label: '4:3 Editorial' },
  '9:16': { w: 576, h: 1024, label: '9:16 Vertical' },
};

export const PHOTO_FILTERS: Array<{ id: PhotoFilterKey; label: string; css: string }> = [
  { id: 'none', label: 'Original', css: 'none' },
  { id: 'cinema', label: 'Cinema Contrast', css: 'contrast(1.18) saturate(1.14) brightness(0.97)' },
  { id: 'warm', label: 'Warm Gold', css: 'sepia(0.24) saturate(1.28) brightness(1.03)' },
  { id: 'noir', label: 'Monochrome Noir', css: 'grayscale(1) contrast(1.25) brightness(0.96)' },
  { id: 'vivid', label: 'Vivid HDR', css: 'saturate(1.45) contrast(1.1) brightness(1.02)' },
  { id: 'cool', label: 'Cyber Cool', css: 'saturate(1.15) contrast(1.08) hue-rotate(185deg)' },
];

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode media frame.'));
    img.src = src;
  });
}

export async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Failed to encode media blob.'));
    };
    reader.onerror = () => reject(new Error('Failed to read media blob.'));
    reader.readAsDataURL(blob);
  });
}

export async function svgToPngDataUrl(svgDataUrl: string, width = 1280, height = 800): Promise<string> {
  const img = await loadImageElement(svgDataUrl);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  ctx.fillStyle = '#020617';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
  return canvas.toDataURL('image/png');
}

export async function exportFilteredImage(
  srcDataUrl: string,
  filterCss: string,
  format: 'image/png' | 'image/jpeg' | 'image/webp',
  width = 1280,
  height = 800
): Promise<string> {
  const img = await loadImageElement(srcDataUrl);
  const w = img.naturalWidth || width;
  const h = img.naturalHeight || height;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  if (format === 'image/jpeg') {
    ctx.fillStyle = '#020617';
    ctx.fillRect(0, 0, w, h);
  }
  ctx.filter = filterCss === 'none' ? 'none' : filterCss;
  ctx.drawImage(img, 0, 0, w, h);
  return canvas.toDataURL(format, 0.92);
}

export function drawEditedPhotoToCanvas(
  canvas: HTMLCanvasElement,
  img: HTMLImageElement,
  params: PhotoEditParams
): { width: number; height: number } {
  const srcW = img.naturalWidth || img.width || 1024;
  const srcH = img.naturalHeight || img.height || 576;
  const swapped = params.rotateDeg === 90 || params.rotateDeg === 270;
  const effW = swapped ? srcH : srcW;
  const effH = swapped ? srcW : srcH;

  let outW = effW;
  let outH = effH;
  if (params.targetAspect !== 'original') {
    const map = ASPECT_MAP[params.targetAspect];
    const ratio = map.w / map.h;
    if (effW / effH > ratio) {
      outH = effH;
      outW = Math.round(effH * ratio);
    } else {
      outW = effW;
      outH = Math.round(effW / ratio);
    }
  }
  // Cap max canvas dimensions to avoid memory spike
  const maxDim = 1440;
  if (outW > maxDim || outH > maxDim) {
    const scale = maxDim / Math.max(outW, outH);
    outW = Math.round(outW * scale);
    outH = Math.round(outH * scale);
  }

  canvas.width = Math.max(64, outW);
  canvas.height = Math.max(64, outH);
  const ctx = canvas.getContext('2d');
  if (!ctx) return { width: outW, height: outH };

  ctx.save();
  ctx.fillStyle = '#020617';
  ctx.fillRect(0, 0, outW, outH);

  ctx.filter = [
    `brightness(${params.brightness}%)`,
    `contrast(${params.contrast}%)`,
    `saturate(${params.saturation}%)`,
    params.sepia > 0 ? `sepia(${params.sepia}%)` : '',
    params.blur > 0 ? `blur(${params.blur}px)` : '',
  ]
    .filter(Boolean)
    .join(' ');

  const coverScale = Math.max(outW / effW, outH / effH);
  ctx.translate(outW / 2, outH / 2);
  ctx.rotate((params.rotateDeg * Math.PI) / 180);
  ctx.scale(params.flipH ? -coverScale : coverScale, params.flipV ? -coverScale : coverScale);
  ctx.drawImage(img, -srcW / 2, -srcH / 2, srcW, srcH);
  ctx.restore();

  if (params.vignette > 0) {
    const strength = Math.min(0.9, params.vignette / 100);
    const rOuter = Math.hypot(outW, outH) * 0.56;
    const grad = ctx.createRadialGradient(outW / 2, outH / 2, rOuter * 0.35, outW / 2, outH / 2, rOuter);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, `rgba(2,6,23,${strength})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, outW, outH);
  }

  return { width: outW, height: outH };
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const candidate = line ? `${line} ${w}` : w;
    if (ctx.measureText(candidate).width > maxWidth && line) {
      lines.push(line);
      line = w;
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  return lines.slice(0, 4);
}

export function drawPosterToCanvas(
  canvas: HTMLCanvasElement,
  bgImg: HTMLImageElement | null,
  cfg: PosterConfig
): { width: number; height: number } {
  const dims = ASPECT_MAP[cfg.aspect];
  const w = dims.w;
  const h = dims.h;
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return { width: w, height: h };

  const filterCss = PHOTO_FILTERS.find((f) => f.id === cfg.filterId)?.css ?? 'none';

  // Backdrop
  const gradStops =
    cfg.backdropGradient === 'ocean'
      ? ['#020617', '#0f172a', '#0c4a6e']
      : cfg.backdropGradient === 'ember'
        ? ['#09090b', '#27131a', '#7c2d12']
        : cfg.backdropGradient === 'emerald'
          ? ['#020617', '#052e16', '#064e3b']
          : ['#020617', '#111827', '#1e293b'];
  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, gradStops[0]);
  bg.addColorStop(0.55, gradStops[1]);
  bg.addColorStop(1, gradStops[2]);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  if (bgImg) {
    ctx.save();
    ctx.filter = filterCss === 'none' ? 'none' : filterCss;
    if (cfg.layout === 'split-hero') {
      const targetX = w * 0.45;
      const targetW = w * 0.55;
      const scale = Math.max(targetW / bgImg.width, h / bgImg.height);
      const dw = bgImg.width * scale;
      const dh = bgImg.height * scale;
      ctx.beginPath();
      ctx.rect(targetX, 0, targetW, h);
      ctx.clip();
      ctx.drawImage(bgImg, targetX + (targetW - dw) / 2, (h - dh) / 2, dw, dh);
    } else {
      const scale = Math.max(w / bgImg.width, h / bgImg.height);
      const dw = bgImg.width * scale;
      const dh = bgImg.height * scale;
      ctx.drawImage(bgImg, (w - dw) / 2, (h - dh) / 2, dw, dh);
    }
    ctx.restore();
  }

  // Contrast scrim based on layout
  if (cfg.layout === 'cinema-lower' || cfg.layout === 'youtube-bold') {
    const scrim = ctx.createLinearGradient(0, h * 0.25, 0, h);
    scrim.addColorStop(0, 'rgba(2, 6, 23, 0.12)');
    scrim.addColorStop(1, 'rgba(2, 6, 23, 0.92)');
    ctx.fillStyle = scrim;
    ctx.fillRect(0, 0, w, h);
  } else if (cfg.layout === 'magazine-center') {
    ctx.fillStyle = 'rgba(2, 6, 23, 0.56)';
    ctx.fillRect(0, 0, w, h);
  } else if (cfg.layout === 'minimal-card') {
    ctx.fillStyle = 'rgba(2, 6, 23, 0.45)';
    ctx.fillRect(0, 0, w, h);
    const pad = Math.round(w * 0.08);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.86)';
    ctx.strokeStyle = cfg.accentHex;
    ctx.lineWidth = 2;
    ctx.fillRect(pad, h * 0.56, w - pad * 2, h * 0.34);
    ctx.strokeRect(pad, h * 0.56, w - pad * 2, h * 0.34);
  } else if (cfg.layout === 'split-hero') {
    const splitScrim = ctx.createLinearGradient(0, 0, w * 0.65, 0);
    splitScrim.addColorStop(0, 'rgba(2, 6, 23, 0.98)');
    splitScrim.addColorStop(0.7, 'rgba(2, 6, 23, 0.92)');
    splitScrim.addColorStop(1, 'rgba(2, 6, 23, 0)');
    ctx.fillStyle = splitScrim;
    ctx.fillRect(0, 0, w * 0.65, h);
  }

  // Accent bar / frame line
  const padX = Math.round(w * 0.065);
  const titleSize = Math.max(
    28,
    Math.round(w * (cfg.layout === 'youtube-bold' ? 0.068 : 0.052))
  );
  const subSize = Math.max(14, Math.round(titleSize * 0.42));

  if (cfg.layout === 'magazine-center') {
    ctx.textAlign = 'center';
    if (cfg.tag.trim()) {
      ctx.font = `600 ${Math.max(12, Math.round(subSize * 0.82))}px monospace`;
      ctx.fillStyle = cfg.accentHex;
      ctx.fillText(cfg.tag.trim().toUpperCase(), w / 2, h * 0.36);
    }
    ctx.font = `700 ${titleSize}px system-ui, -apple-system, sans-serif`;
    const lines = wrapCanvasText(ctx, cfg.headline.trim() || 'OmniRoute Studio', w * 0.82);
    ctx.fillStyle = '#f8fafc';
    lines.forEach((ln, i) => {
      ctx.fillText(ln, w / 2, h * 0.46 + i * titleSize * 1.15);
    });
    if (cfg.subheadline.trim()) {
      ctx.font = `400 ${subSize}px system-ui, -apple-system, sans-serif`;
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText(
        cfg.subheadline.trim(),
        w / 2,
        h * 0.46 + lines.length * titleSize * 1.15 + subSize * 0.9
      );
    }
  } else {
    ctx.textAlign = 'left';
    const maxTextW = cfg.layout === 'split-hero' ? w * 0.44 : w - padX * 2;
    ctx.font = `700 ${titleSize}px system-ui, -apple-system, sans-serif`;
    const lines = wrapCanvasText(ctx, cfg.headline.trim() || 'OmniRoute Studio', maxTextW);

    const anchorY =
      cfg.layout === 'split-hero'
        ? h * 0.38
        : cfg.layout === 'minimal-card'
          ? h * 0.68
          : h * 0.66 - (lines.length - 1) * titleSize * 0.55;

    if (cfg.tag.trim()) {
      const tagW = Math.min(maxTextW, ctx.measureText(cfg.tag.trim()).width * 0.45 + 24);
      ctx.fillStyle = cfg.accentHex;
      ctx.fillRect(padX, anchorY - titleSize * 1.15, Math.max(90, tagW), 6);
      ctx.font = `600 ${Math.max(12, Math.round(subSize * 0.78))}px monospace`;
      ctx.fillStyle = cfg.accentHex;
      ctx.fillText(cfg.tag.trim(), padX, anchorY - titleSize * 0.78);
    }

    ctx.font = `700 ${titleSize}px system-ui, -apple-system, sans-serif`;
    ctx.fillStyle = '#f8fafc';
    lines.forEach((ln, i) => {
      ctx.fillText(ln, padX, anchorY + i * titleSize * 1.15);
    });

    if (cfg.subheadline.trim()) {
      ctx.font = `400 ${subSize}px system-ui, -apple-system, sans-serif`;
      ctx.fillStyle = '#cbd5e1';
      const subLines = wrapCanvasText(ctx, cfg.subheadline.trim(), maxTextW);
      subLines.slice(0, 2).forEach((sl, j) => {
        ctx.fillText(
          sl,
          padX,
          anchorY + lines.length * titleSize * 1.15 + subSize * (0.75 + j * 1.25)
        );
      });
    }
  }

  return { width: w, height: h };
}

export function createSynthesizedAudioStream(
  track: AudioTrackType,
  durationSec: number
): { audioTrack: MediaStreamTrack | null; analyser: AnalyserNode | null; cleanup: () => void } {
  if (track === 'none' || typeof window === 'undefined') {
    return { audioTrack: null, analyser: null, cleanup: () => {} };
  }
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    return { audioTrack: null, analyser: null, cleanup: () => {} };
  }

  try {
    const ctx = new AudioCtx();
    const dest = ctx.createMediaStreamDestination();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 128;
    analyser.smoothingTimeConstant = 0.8;

    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0.001, ctx.currentTime);
    masterGain.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + 0.5);
    if (durationSec > 1.2) {
      masterGain.gain.setValueAtTime(0.18, ctx.currentTime + Math.max(0.7, durationSec - 0.8));
      masterGain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + durationSec + 0.2);
    }

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(
      track === 'pulse' || track === 'synthwave' ? 1650 : track === 'lofi' ? 920 : 1200,
      ctx.currentTime
    );
    filter.connect(masterGain);
    masterGain.connect(analyser);
    analyser.connect(dest);

    const stopCallbacks: Array<() => void> = [];

    const freqs =
      track === 'ambient'
        ? [130.81, 196.0, 246.94, 293.66]
        : track === 'pulse'
          ? [110.0, 164.81, 220.0, 329.63]
          : track === 'synthwave'
            ? [87.31, 130.81, 174.61, 261.63, 349.23]
            : [146.83, 220.0, 261.63, 329.63];

    freqs.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const oscGain = ctx.createGain();
      osc.type =
        track === 'pulse' || track === 'synthwave'
          ? idx % 2 === 0
            ? 'triangle'
            : 'sawtooth'
          : 'sine';
      osc.frequency.setValueAtTime(freq, ctx.currentTime);
      oscGain.gain.setValueAtTime(0.26 / freqs.length, ctx.currentTime);

      if (track === 'pulse' || track === 'synthwave') {
        const lfo = ctx.createOscillator();
        const lfoGain = ctx.createGain();
        lfo.frequency.setValueAtTime(track === 'synthwave' ? 4 + idx * 0.5 : 2 + idx * 0.5, ctx.currentTime);
        lfoGain.gain.setValueAtTime(0.1, ctx.currentTime);
        lfo.connect(lfoGain);
        lfoGain.connect(oscGain.gain);
        lfo.start();
        stopCallbacks.push(() => {
          try {
            lfo.stop();
          } catch {
            // ignore
          }
        });
      }

      osc.connect(oscGain);
      oscGain.connect(filter);
      osc.start();
      stopCallbacks.push(() => {
        try {
          osc.stop();
        } catch {
          // ignore
        }
      });
    });

    const audioTrack = dest.stream.getAudioTracks()[0] || null;
    const cleanup = () => {
      stopCallbacks.forEach((fn) => fn());
      try {
        dest.stream.getTracks().forEach((t) => t.stop());
      } catch {
        // ignore
      }
      void ctx.close().catch(() => {});
    };

    return { audioTrack, analyser, cleanup };
  } catch {
    return { audioTrack: null, analyser: null, cleanup: () => {} };
  }
}

export async function createAudioBufferStream(
  file: File,
  durationSec: number
): Promise<{ audioTrack: MediaStreamTrack | null; analyser: AnalyserNode | null; cleanup: () => void }> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('WebAudio API unavailable in this browser.');
  }
  const arrayBuf = await file.arrayBuffer();
  const ctx = new AudioCtx();
  const decoded = await ctx.decodeAudioData(arrayBuf);
  const src = ctx.createBufferSource();
  src.buffer = decoded;
  src.loop = decoded.duration < durationSec;

  const analyser = ctx.createAnalyser();
  analyser.fftSize = 128;
  analyser.smoothingTimeConstant = 0.78;

  const dest = ctx.createMediaStreamDestination();
  src.connect(analyser);
  analyser.connect(dest);
  src.start(0);

  const audioTrack = dest.stream.getAudioTracks()[0] || null;
  const cleanup = () => {
    try {
      src.stop();
    } catch {
      // ignore
    }
    try {
      dest.stream.getTracks().forEach((t) => t.stop());
    } catch {
      // ignore
    }
    void ctx.close().catch(() => {});
  };
  return { audioTrack, analyser, cleanup };
}

export async function renderStoryboardToWebm(params: {
  title: string;
  scenes: Array<StoryboardScene & { imageDataUrl: string }>;
  width: number;
  height: number;
  secondsPerScene: number;
  fps?: 24 | 30;
  transition?: VideoTransition;
  colorGrade?: PhotoFilterKey;
  captionPosition?: CaptionPosition;
  audioTrack?: AudioTrackType;
  onProgress: (pct: number, label: string) => void;
}): Promise<string> {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('This browser does not support MediaRecorder WebM video synthesis.');
  }

  const loadedImages = await Promise.all(
    params.scenes.map((s) => loadImageElement(s.imageDataUrl))
  );

  const canvas = document.createElement('canvas');
  canvas.width = params.width;
  canvas.height = params.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');

  const fps = params.fps ?? 30;
  const sceneFrameCounts = params.scenes.map((s) =>
    Math.max(24, Math.round((s.durationSec || params.secondsPerScene) * fps))
  );
  const totalFrames = sceneFrameCounts.reduce((acc, n) => acc + n, 0);
  const totalSec = Math.max(2, totalFrames / fps);

  const synth = createSynthesizedAudioStream(params.audioTrack ?? 'none', totalSec);
  const videoStream = canvas.captureStream(fps);
  const tracks = synth.audioTrack
    ? [...videoStream.getVideoTracks(), synth.audioTrack]
    : [...videoStream.getVideoTracks()];
  const combinedStream = new MediaStream(tracks);

  const mimeCandidates = synth.audioTrack
    ? ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8', 'video/webm']
    : ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  const supportedMime =
    mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || 'video/webm';

  const recorder = new MediaRecorder(combinedStream, {
    mimeType: supportedMime,
    videoBitsPerSecond: 2_800_000,
  });

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  const stopped = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' }));
    recorder.onerror = () => reject(new Error('MediaRecorder failed during video render.'));
  });

  const transitionMode: VideoTransition = params.transition ?? 'crossfade';
  const gradeCss = PHOTO_FILTERS.find((f) => f.id === (params.colorGrade ?? 'none'))?.css ?? 'none';
  const capPos: CaptionPosition = params.captionPosition ?? 'bottom';

  const drawSceneFrame = (
    img: HTMLImageElement,
    motion: SceneMotion,
    progress: number,
    alpha: number,
    slideShiftX = 0,
    extraScale = 1,
    clipRightRatio?: number
  ) => {
    ctx.save();
    ctx.globalAlpha = alpha;
    if (clipRightRatio !== undefined) {
      ctx.beginPath();
      ctx.rect(0, 0, canvas.width * clipRightRatio, canvas.height);
      ctx.clip();
    }
    if (gradeCss !== 'none') {
      ctx.filter = gradeCss;
    }
    const baseScale = Math.max(canvas.width / img.width, canvas.height / img.height);
    let scale = baseScale * 1.12 * extraScale;
    let offsetX = slideShiftX;
    let offsetY = 0;

    if (motion === 'zoom-in') {
      scale = baseScale * (1.03 + 0.14 * progress) * extraScale;
    } else if (motion === 'zoom-out') {
      scale = baseScale * (1.17 - 0.14 * progress) * extraScale;
    } else if (motion === 'pan-left') {
      scale = baseScale * 1.16 * extraScale;
      offsetX += (0.5 - progress) * canvas.width * 0.1;
    } else if (motion === 'zoom-punch') {
      const punch = Math.sin(Math.min(1, progress * 3.5) * Math.PI) * 0.08;
      scale = baseScale * (1.06 + punch + progress * 0.1) * extraScale;
    } else {
      scale = baseScale * 1.16 * extraScale;
      offsetX += (progress - 0.5) * canvas.width * 0.1;
    }

    const drawW = img.width * scale;
    const drawH = img.height * scale;
    const x = (canvas.width - drawW) / 2 + offsetX;
    const y = (canvas.height - drawH) / 2 + offsetY;
    ctx.drawImage(img, x, y, drawW, drawH);
    ctx.restore();
  };

  try {
    recorder.start(100);

    let globalFrame = 0;
    for (let sceneIdx = 0; sceneIdx < loadedImages.length; sceneIdx += 1) {
      const framesHere = sceneFrameCounts[sceneIdx];
      const transitionFrames = Math.min(20, Math.floor(framesHere * 0.28));
      const scene = params.scenes[sceneIdx];

      for (let localFrame = 0; localFrame < framesHere; localFrame += 1) {
        globalFrame += 1;
        const progress = localFrame / framesHere;

        ctx.fillStyle = '#020617';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        const inTransition = sceneIdx > 0 && localFrame < transitionFrames;
        const tPct = inTransition ? localFrame / transitionFrames : 1;

        if (inTransition && transitionMode === 'slide') {
          drawSceneFrame(
            loadedImages[sceneIdx - 1],
            params.scenes[sceneIdx - 1].motion,
            1,
            1 - tPct * 0.35,
            -tPct * canvas.width
          );
          drawSceneFrame(loadedImages[sceneIdx], scene.motion, progress, 1, (1 - tPct) * canvas.width);
        } else if (inTransition && transitionMode === 'zoom-dissolve') {
          drawSceneFrame(
            loadedImages[sceneIdx - 1],
            params.scenes[sceneIdx - 1].motion,
            1,
            1 - tPct,
            0,
            1 + tPct * 0.14
          );
          drawSceneFrame(loadedImages[sceneIdx], scene.motion, progress, tPct, 0, 1.14 - tPct * 0.14);
        } else if (inTransition && transitionMode === 'wipe-reveal') {
          drawSceneFrame(loadedImages[sceneIdx - 1], params.scenes[sceneIdx - 1].motion, 1, 1);
          drawSceneFrame(loadedImages[sceneIdx], scene.motion, progress, 1, 0, 1, tPct);
          ctx.fillStyle = 'rgba(248, 250, 252, 0.85)';
          ctx.fillRect(canvas.width * tPct - 1.5, 0, 3, canvas.height);
        } else if (inTransition && transitionMode === 'beat-flash') {
          drawSceneFrame(loadedImages[sceneIdx], scene.motion, progress, 1, 0, 1 + (1 - tPct) * 0.08);
          ctx.fillStyle = `rgba(248, 250, 252, ${Math.max(0, (1 - tPct) * 0.55)})`;
          ctx.fillRect(0, 0, canvas.width, canvas.height);
        } else {
          drawSceneFrame(loadedImages[sceneIdx], scene.motion, progress, 1);
          if (inTransition) {
            drawSceneFrame(loadedImages[sceneIdx - 1], params.scenes[sceneIdx - 1].motion, 1, 1 - tPct);
          }
        }

        if (capPos !== 'none') {
          const fontSize = Math.max(16, Math.round(canvas.width * 0.024));
          if (capPos === 'bottom') {
            const scrimGrad = ctx.createLinearGradient(0, canvas.height * 0.68, 0, canvas.height);
            scrimGrad.addColorStop(0, 'rgba(2, 6, 23, 0)');
            scrimGrad.addColorStop(1, 'rgba(2, 6, 23, 0.86)');
            ctx.fillStyle = scrimGrad;
            ctx.fillRect(0, canvas.height * 0.68, canvas.width, canvas.height * 0.32);

            ctx.font = `600 ${fontSize}px system-ui, -apple-system, sans-serif`;
            ctx.fillStyle = '#f8fafc';
            ctx.textAlign = 'left';
            ctx.fillText(scene.caption, Math.round(canvas.width * 0.045), canvas.height - Math.round(canvas.height * 0.07));

            ctx.font = `500 ${Math.max(11, Math.round(fontSize * 0.62))}px monospace`;
            ctx.fillStyle = 'rgba(148, 163, 184, 0.9)';
            ctx.fillText(
              `${params.title} · Scene ${sceneIdx + 1}/${loadedImages.length}`,
              Math.round(canvas.width * 0.045),
              canvas.height - Math.round(canvas.height * 0.13)
            );
          } else if (capPos === 'top') {
            ctx.fillStyle = 'rgba(2, 6, 23, 0.8)';
            ctx.fillRect(0, 0, canvas.width, Math.round(canvas.height * 0.15));
            ctx.font = `600 ${fontSize}px system-ui, -apple-system, sans-serif`;
            ctx.fillStyle = '#f8fafc';
            ctx.textAlign = 'left';
            ctx.fillText(scene.caption, Math.round(canvas.width * 0.045), Math.round(canvas.height * 0.095));
          } else {
            ctx.fillStyle = 'rgba(2, 6, 23, 0.42)';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.font = `700 ${Math.round(fontSize * 1.35)}px system-ui, -apple-system, sans-serif`;
            ctx.fillStyle = '#f8fafc';
            ctx.textAlign = 'center';
            ctx.fillText(scene.caption, canvas.width / 2, canvas.height / 2 + fontSize * 0.4);
          }
        }

        const globalPct = globalFrame / totalFrames;
        ctx.fillStyle = 'rgba(59, 130, 246, 0.95)';
        ctx.fillRect(0, canvas.height - 4, canvas.width * globalPct, 4);

        if (globalFrame % 6 === 0) {
          params.onProgress(
            Math.round(55 + globalPct * 43),
            `Encoding WebM frame ${globalFrame}/${totalFrames}...`
          );
        }

        await new Promise((r) => setTimeout(r, Math.round(1000 / fps)));
      }
    }

    recorder.stop();
    const webmBlob = await stopped;
    params.onProgress(100, 'Video ready');
    return blobToDataUrl(webmBlob);
  } finally {
    combinedStream.getTracks().forEach((t) => t.stop());
    synth.cleanup();
  }
}

export async function renderSplitCompareWebm(params: {
  title: string;
  leftImageUrl: string;
  rightImageUrl: string;
  leftLabel: string;
  rightLabel: string;
  width: number;
  height: number;
  durationSec: number;
  audioTrack?: AudioTrackType;
  onProgress: (pct: number, label: string) => void;
}): Promise<string> {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('This browser does not support MediaRecorder WebM video synthesis.');
  }

  const [leftImg, rightImg] = await Promise.all([
    loadImageElement(params.leftImageUrl),
    loadImageElement(params.rightImageUrl),
  ]);

  const canvas = document.createElement('canvas');
  canvas.width = params.width;
  canvas.height = params.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');

  const synth = createSynthesizedAudioStream(params.audioTrack ?? 'none', params.durationSec);
  const fps = 30;
  const totalFrames = Math.max(60, Math.round(params.durationSec * fps));
  const videoStream = canvas.captureStream(fps);
  const tracks = synth.audioTrack
    ? [...videoStream.getVideoTracks(), synth.audioTrack]
    : [...videoStream.getVideoTracks()];
  const stream = new MediaStream(tracks);
  const mimeCandidates = synth.audioTrack
    ? ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm']
    : ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  const supportedMime =
    mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || 'video/webm';

  const recorder = new MediaRecorder(stream, { mimeType: supportedMime, videoBitsPerSecond: 2_600_000 });
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };
  const stopped = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' }));
    recorder.onerror = () => reject(new Error('MediaRecorder failed during split-screen render.'));
  });

  const drawCover = (img: HTMLImageElement, scaleBoost = 1) => {
    const s = Math.max(canvas.width / img.width, canvas.height / img.height) * scaleBoost;
    const dw = img.width * s;
    const dh = img.height * s;
    ctx.drawImage(img, (canvas.width - dw) / 2, (canvas.height - dh) / 2, dw, dh);
  };

  try {
    recorder.start(100);
    for (let frame = 0; frame < totalFrames; frame += 1) {
      const t = frame / totalFrames;
      const divider = 0.5 + 0.36 * Math.sin(t * Math.PI * 2 - Math.PI / 2);
      const splitX = canvas.width * divider;

      ctx.fillStyle = '#020617';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      // Right side (B)
      drawCover(rightImg, 1 + t * 0.06);

      // Left side (A) clipped to splitX
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, splitX, canvas.height);
      ctx.clip();
      drawCover(leftImg, 1 + t * 0.06);
      ctx.restore();

      // Divider line & handle
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(splitX - 2, 0, 4, canvas.height);
      ctx.beginPath();
      ctx.arc(splitX, canvas.height / 2, 16, 0, Math.PI * 2);
      ctx.fillStyle = '#0f172a';
      ctx.fill();
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 2.5;
      ctx.stroke();

      // Labels
      ctx.font = '600 14px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = 'rgba(2, 6, 23, 0.78)';
      ctx.fillRect(16, 16, 160, 30);
      ctx.fillRect(canvas.width - 176, 16, 160, 30);
      ctx.fillStyle = '#f8fafc';
      ctx.textAlign = 'left';
      ctx.fillText(params.leftLabel.slice(0, 18), 26, 36);
      ctx.textAlign = 'right';
      ctx.fillText(params.rightLabel.slice(0, 18), canvas.width - 26, 36);

      ctx.fillStyle = 'rgba(59, 130, 246, 0.95)';
      ctx.fillRect(0, canvas.height - 4, canvas.width * t, 4);

      if (frame % 6 === 0) {
        params.onProgress(Math.round(50 + t * 48), `Rendering split wipe frame ${frame + 1}/${totalFrames}...`);
      }
      await new Promise((r) => setTimeout(r, Math.round(1000 / fps)));
    }
    recorder.stop();
    const blob = await stopped;
    params.onProgress(100, 'Split comparison video ready');
    return blobToDataUrl(blob);
  } finally {
    stream.getTracks().forEach((tr) => tr.stop());
    synth.cleanup();
  }
}

export async function renderKineticMotionWebm(params: {
  title: string;
  subtitle: string;
  width: number;
  height: number;
  durationSec: number;
  audioTrack?: AudioTrackType;
  accentHex?: string;
  onProgress: (pct: number, label: string) => void;
}): Promise<string> {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('This browser does not support MediaRecorder WebM video synthesis.');
  }

  const canvas = document.createElement('canvas');
  canvas.width = params.width;
  canvas.height = params.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');

  const synth = createSynthesizedAudioStream(params.audioTrack ?? 'none', params.durationSec);
  const fps = 30;
  const totalFrames = Math.max(60, Math.round(params.durationSec * fps));
  const videoStream = canvas.captureStream(fps);
  const tracks = synth.audioTrack
    ? [...videoStream.getVideoTracks(), synth.audioTrack]
    : [...videoStream.getVideoTracks()];
  const stream = new MediaStream(tracks);
  const mimeCandidates = synth.audioTrack
    ? ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8', 'video/webm']
    : ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  const supportedMime =
    mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || 'video/webm';

  const recorder = new MediaRecorder(stream, {
    mimeType: supportedMime,
    videoBitsPerSecond: 2_400_000,
  });

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };
  const stopped = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' }));
    recorder.onerror = () => reject(new Error('MediaRecorder failed during kinetic render.'));
  });

  const words = params.title.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    if ((current + ' ' + w).trim().length > 26 && current) {
      lines.push(current);
      current = w;
    } else {
      current = (current + ' ' + w).trim();
    }
  }
  if (current) lines.push(current);
  const displayLines = lines.slice(0, 3);
  const accent = params.accentHex || '#3b82f6';

  try {
    recorder.start(100);

    for (let frame = 0; frame < totalFrames; frame += 1) {
      const t = frame / totalFrames;
      const rad = t * Math.PI * 2;

      const bg = ctx.createLinearGradient(
        0,
        0,
        canvas.width * (0.6 + 0.4 * Math.cos(rad)),
        canvas.height
      );
      bg.addColorStop(0, '#020617');
      bg.addColorStop(0.5, '#0f172a');
      bg.addColorStop(1, '#1e293b');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      ctx.save();
      ctx.strokeStyle = 'rgba(59, 130, 246, 0.22)';
      ctx.lineWidth = 1.5;
      for (let i = 0; i < 9; i += 1) {
        ctx.beginPath();
        const baseY = canvas.height * (0.2 + i * 0.08);
        for (let x = 0; x <= canvas.width; x += 28) {
          const y =
            baseY +
            Math.sin(x * 0.012 + rad * 2 + i * 0.7) * 24 +
            Math.cos(x * 0.006 - rad) * 12;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }

      for (let r = 0; r < 3; r += 1) {
        const cx = canvas.width * (0.5 + 0.18 * Math.cos(rad + r * 2.1));
        const cy = canvas.height * (0.5 + 0.14 * Math.sin(rad * 1.2 + r * 1.7));
        const radius = Math.min(canvas.width, canvas.height) * (0.22 + r * 0.09);
        const glow = ctx.createRadialGradient(cx, cy, 4, cx, cy, radius);
        glow.addColorStop(0, r === 0 ? 'rgba(56, 189, 248, 0.28)' : 'rgba(99, 102, 241, 0.2)');
        glow.addColorStop(1, 'rgba(2, 6, 23, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      const titleSize = Math.max(26, Math.round(canvas.width * 0.052));
      ctx.font = `700 ${titleSize}px system-ui, -apple-system, sans-serif`;
      ctx.textAlign = 'center';
      const startY = canvas.height * 0.44 - ((displayLines.length - 1) * titleSize * 0.6);

      displayLines.forEach((line, idx) => {
        const reveal = Math.min(1, Math.max(0, t * 3.2 - idx * 0.28));
        const ease = 1 - Math.pow(1 - reveal, 3);
        ctx.save();
        ctx.globalAlpha = ease;
        ctx.fillStyle = '#f8fafc';
        ctx.fillText(line, canvas.width / 2, startY + idx * titleSize * 1.25 + (1 - ease) * 28);
        ctx.restore();
      });

      ctx.font = `500 ${Math.max(13, Math.round(canvas.width * 0.018))}px monospace`;
      ctx.fillStyle = 'rgba(148, 163, 184, 0.9)';
      ctx.fillText(params.subtitle, canvas.width / 2, canvas.height * 0.82);

      ctx.fillStyle = accent;
      ctx.fillRect(0, canvas.height - 4, canvas.width * t, 4);

      if (frame % 6 === 0) {
        params.onProgress(Math.round(15 + t * 83), `Rendering kinetic frame ${frame + 1}/${totalFrames}...`);
      }

      await new Promise((r) => setTimeout(r, Math.round(1000 / fps)));
    }

    recorder.stop();
    const webmBlob = await stopped;
    params.onProgress(100, 'Kinetic video ready');
    return blobToDataUrl(webmBlob);
  } finally {
    stream.getTracks().forEach((tr) => tr.stop());
    synth.cleanup();
  }
}

export async function renderAudioVisualizerWebm(params: {
  title: string;
  artist: string;
  style: VisualizerStyle;
  accentHex: string;
  width: number;
  height: number;
  durationSec: number;
  audioTrack: AudioTrackType;
  customAudioFile: File | null;
  backgroundDataUrl: string | null;
  onProgress: (pct: number, label: string) => void;
}): Promise<string> {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('This browser does not support MediaRecorder WebM video synthesis.');
  }

  const canvas = document.createElement('canvas');
  canvas.width = params.width;
  canvas.height = params.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');

  const bgImg = params.backgroundDataUrl
    ? await loadImageElement(params.backgroundDataUrl).catch(() => null)
    : null;

  const audioNode = params.customAudioFile
    ? await createAudioBufferStream(params.customAudioFile, params.durationSec)
    : createSynthesizedAudioStream(
        params.audioTrack === 'none' ? 'synthwave' : params.audioTrack,
        params.durationSec
      );

  const fps = 30;
  const totalFrames = Math.max(60, Math.round(params.durationSec * fps));
  const videoStream = canvas.captureStream(fps);
  const tracks = audioNode.audioTrack
    ? [...videoStream.getVideoTracks(), audioNode.audioTrack]
    : [...videoStream.getVideoTracks()];
  const stream = new MediaStream(tracks);
  const mimeCandidates = audioNode.audioTrack
    ? ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm']
    : ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  const supportedMime =
    mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || 'video/webm';

  const recorder = new MediaRecorder(stream, { mimeType: supportedMime, videoBitsPerSecond: 2_600_000 });
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };
  const stopped = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' }));
    recorder.onerror = () => reject(new Error('MediaRecorder failed during audio visualizer render.'));
  });

  const freqBins = new Uint8Array(audioNode.analyser ? audioNode.analyser.frequencyBinCount : 64);

  try {
    recorder.start(100);
    for (let frame = 0; frame < totalFrames; frame += 1) {
      const t = frame / totalFrames;
      if (audioNode.analyser) {
        if (params.style === 'oscilloscope') {
          audioNode.analyser.getByteTimeDomainData(freqBins);
        } else {
          audioNode.analyser.getByteFrequencyData(freqBins);
        }
      }

      // Draw background
      ctx.fillStyle = '#020617';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      if (bgImg) {
        const s = Math.max(canvas.width / bgImg.width, canvas.height / bgImg.height) * (1.04 + 0.04 * Math.sin(t * Math.PI * 2));
        const dw = bgImg.width * s;
        const dh = bgImg.height * s;
        ctx.save();
        ctx.globalAlpha = 0.42;
        ctx.drawImage(bgImg, (canvas.width - dw) / 2, (canvas.height - dh) / 2, dw, dh);
        ctx.restore();
      }
      const shade = ctx.createRadialGradient(
        canvas.width / 2,
        canvas.height / 2,
        40,
        canvas.width / 2,
        canvas.height / 2,
        Math.max(canvas.width, canvas.height) * 0.65
      );
      shade.addColorStop(0, 'rgba(15, 23, 42, 0.3)');
      shade.addColorStop(1, 'rgba(2, 6, 23, 0.92)');
      ctx.fillStyle = shade;
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      // Compute fallback energy if analyser returns silence on initial frames
      const barCount = 48;
      const getVal = (idx: number) => {
        const raw = freqBins[idx % freqBins.length] || 0;
        const synthWave = Math.abs(Math.sin(t * Math.PI * 8 + idx * 0.35)) * 110 + 40;
        return Math.max(raw, synthWave * 0.45) / 255;
      };

      ctx.fillStyle = params.accentHex;
      ctx.strokeStyle = params.accentHex;

      if (params.style === 'bars') {
        const usableW = canvas.width * 0.78;
        const startX = canvas.width * 0.11;
        const gap = 4;
        const bw = Math.max(3, usableW / barCount - gap);
        const baseY = canvas.height * 0.72;
        for (let b = 0; b < barCount; b += 1) {
          const amp = getVal(b);
          const bh = Math.max(6, amp * canvas.height * 0.42);
          ctx.fillRect(startX + b * (bw + gap), baseY - bh, bw, bh);
        }
      } else if (params.style === 'mirror') {
        const usableW = canvas.width * 0.78;
        const startX = canvas.width * 0.11;
        const gap = 4;
        const bw = Math.max(3, usableW / barCount - gap);
        const midY = canvas.height * 0.52;
        for (let b = 0; b < barCount; b += 1) {
          const amp = getVal(b);
          const bh = Math.max(4, amp * canvas.height * 0.24);
          ctx.fillRect(startX + b * (bw + gap), midY - bh, bw, bh * 2);
        }
      } else if (params.style === 'circular') {
        const cx = canvas.width / 2;
        const cy = canvas.height * 0.48;
        const radius = Math.min(canvas.width, canvas.height) * 0.19;
        ctx.lineWidth = 3;
        for (let b = 0; b < barCount; b += 1) {
          const angle = (b / barCount) * Math.PI * 2 - Math.PI / 2;
          const amp = getVal(b);
          const len = radius + 8 + amp * radius * 0.9;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius);
          ctx.lineTo(cx + Math.cos(angle) * len, cy + Math.sin(angle) * len);
          ctx.stroke();
        }
      } else {
        ctx.lineWidth = 3;
        ctx.beginPath();
        for (let x = 0; x < barCount; x += 1) {
          const raw = freqBins[x % freqBins.length] || 128;
          const norm = raw / 128 - 1;
          const px = canvas.width * 0.1 + (x / (barCount - 1)) * canvas.width * 0.8;
          const py =
            canvas.height * 0.5 +
            (Math.abs(norm) > 0.02 ? norm : Math.sin(t * Math.PI * 10 + x * 0.4) * 0.25) *
              canvas.height *
              0.24;
          if (x === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
      }

      // Title & Artist
      ctx.textAlign = 'center';
      ctx.font = `700 ${Math.max(22, Math.round(canvas.width * 0.036))}px system-ui, -apple-system, sans-serif`;
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(params.title.trim() || 'OmniRoute Soundscape', canvas.width / 2, canvas.height * 0.84);
      ctx.font = `500 ${Math.max(12, Math.round(canvas.width * 0.017))}px monospace`;
      ctx.fillStyle = '#94a3b8';
      ctx.fillText(params.artist.trim() || 'Synthesized Live WebAudio', canvas.width / 2, canvas.height * 0.9);

      ctx.fillStyle = params.accentHex;
      ctx.fillRect(0, canvas.height - 4, canvas.width * t, 4);

      if (frame % 6 === 0) {
        params.onProgress(Math.round(20 + t * 78), `Recording audio visualizer frame ${frame + 1}/${totalFrames}...`);
      }
      await new Promise((r) => setTimeout(r, Math.round(1000 / fps)));
    }
    recorder.stop();
    const blob = await stopped;
    params.onProgress(100, 'Music visualizer video ready');
    return blobToDataUrl(blob);
  } finally {
    stream.getTracks().forEach((tr) => tr.stop());
    audioNode.cleanup();
  }
}

/* ============================================================================
 * PRO GITHUB-POWERED CREATION ENGINES
 * 1. Pro Shader FX (evanw/webgl-filter & photo.gl inspired)
 * 2. Green Screen Chroma Key Matte (bhj/gl-chromakey inspired)
 * 3. Multi-Layer Canvas Compositor (fabricjs/fabric.js inspired)
 * 4. Animated GIF Export (mattdesl/gifenc)
 * 5. WebCodecs H.264 MP4 Export (Vanilagy/mediabunny)
 * 6. Video FX Processor (LUT + 2.39:1 Letterbox + Speed + Watermark + MP4/GIF/WebM)
 * ========================================================================== */

export type DuotonePreset = 'none' | 'cyber-gold' | 'arctic-cobalt' | 'infrared' | 'emerald-noir';

export interface ProShaderParams {
  chromaticAberration: number; // 0-16 px
  filmGrain: number; // 0-60
  bloomGlow: number; // 0-100
  pixelate: number; // 1-32 block size
  posterize: number; // 0 (off) or 2-12 levels
  embossEdge: number; // 0-100
  duotone: DuotonePreset;
  tiltShift: number; // 0-100
}

export const DEFAULT_PRO_SHADER: ProShaderParams = {
  chromaticAberration: 0,
  filmGrain: 0,
  bloomGlow: 0,
  pixelate: 1,
  posterize: 0,
  embossEdge: 0,
  duotone: 'none',
  tiltShift: 0,
};

export function applyProShaderEffectsToCanvas(
  canvas: HTMLCanvasElement,
  fx: ProShaderParams
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  if (w <= 0 || h <= 0) return;

  const hasPixelOps =
    fx.chromaticAberration > 0 ||
    fx.filmGrain > 0 ||
    fx.posterize >= 2 ||
    fx.embossEdge > 0 ||
    fx.duotone !== 'none';

  // 1. Pixelate / Mosaic (fast downscale/upscale)
  if (fx.pixelate > 1) {
    const tmp = document.createElement('canvas');
    const pw = Math.max(8, Math.floor(w / fx.pixelate));
    const ph = Math.max(8, Math.floor(h / fx.pixelate));
    tmp.width = pw;
    tmp.height = ph;
    const tctx = tmp.getContext('2d');
    if (tctx) {
      tctx.drawImage(canvas, 0, 0, pw, ph);
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(tmp, 0, 0, w, h);
      ctx.restore();
    }
  }

  // 2. Bloom / Halation soft glow pass
  if (fx.bloomGlow > 0) {
    const tmp = document.createElement('canvas');
    tmp.width = Math.max(64, Math.floor(w / 2));
    tmp.height = Math.max(64, Math.floor(h / 2));
    const tctx = tmp.getContext('2d');
    if (tctx) {
      tctx.filter = `blur(${Math.max(4, Math.round(fx.bloomGlow * 0.18))}px) brightness(1.3)`;
      tctx.drawImage(canvas, 0, 0, tmp.width, tmp.height);
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = Math.min(0.65, fx.bloomGlow / 135);
      ctx.drawImage(tmp, 0, 0, w, h);
      ctx.restore();
    }
  }

  // 3. Tilt-shift horizontal focus band blur
  if (fx.tiltShift > 0) {
    const blurred = document.createElement('canvas');
    blurred.width = w;
    blurred.height = h;
    const bctx = blurred.getContext('2d');
    if (bctx) {
      bctx.filter = `blur(${Math.max(2, Math.round(fx.tiltShift * 0.1))}px)`;
      bctx.drawImage(canvas, 0, 0);

      const mask = document.createElement('canvas');
      mask.width = w;
      mask.height = h;
      const mctx = mask.getContext('2d');
      if (mctx) {
        const g = mctx.createLinearGradient(0, 0, 0, h);
        g.addColorStop(0, 'rgba(0,0,0,1)');
        g.addColorStop(0.32, 'rgba(0,0,0,0)');
        g.addColorStop(0.68, 'rgba(0,0,0,0)');
        g.addColorStop(1, 'rgba(0,0,0,1)');
        mctx.fillStyle = g;
        mctx.fillRect(0, 0, w, h);

        bctx.globalCompositeOperation = 'destination-in';
        bctx.drawImage(mask, 0, 0);
        ctx.drawImage(blurred, 0, 0);
      }
    }
  }

  if (!hasPixelOps) return;

  const imgData = ctx.getImageData(0, 0, w, h);
  const src = new Uint8ClampedArray(imgData.data);
  const dst = imgData.data;

  const duotonePairs: Record<DuotonePreset, [[number, number, number], [number, number, number]]> = {
    none: [[0, 0, 0], [255, 255, 255]],
    'cyber-gold': [[15, 23, 42], [251, 191, 36]],
    'arctic-cobalt': [[10, 18, 42], [56, 189, 248]],
    infrared: [[24, 6, 36], [244, 63, 94]],
    'emerald-noir': [[6, 20, 14], [52, 211, 153]],
  };
  const [darkRgb, lightRgb] = duotonePairs[fx.duotone];
  const shift = Math.round(fx.chromaticAberration);
  const grainAmp = fx.filmGrain * 1.4;
  const levels = fx.posterize >= 2 ? fx.posterize : 0;
  const embossMix = fx.embossEdge / 100;

  for (let y = 0; y < h; y += 1) {
    const rowOff = y * w;
    for (let x = 0; x < w; x += 1) {
      const i = (rowOff + x) * 4;
      let r = src[i];
      let g = src[i + 1];
      let b = src[i + 2];

      // Chromatic aberration RGB channel offset
      if (shift > 0) {
        const rx = Math.min(w - 1, Math.max(0, x - shift));
        const bx = Math.min(w - 1, Math.max(0, x + shift));
        r = src[(rowOff + rx) * 4];
        b = src[(rowOff + bx) * 4 + 2];
      }

      // Edge emboss / micro-sharpen
      if (embossMix > 0 && x > 0 && y > 0) {
        const prevIdx = ((y - 1) * w + (x - 1)) * 4;
        const dr = 128 + (r - src[prevIdx]) * 2;
        const dg = 128 + (g - src[prevIdx + 1]) * 2;
        const db = 128 + (b - src[prevIdx + 2]) * 2;
        r = r * (1 - embossMix) + dr * embossMix;
        g = g * (1 - embossMix) + dg * embossMix;
        b = b * (1 - embossMix) + db * embossMix;
      }

      // Posterize quantization
      if (levels >= 2) {
        const step = 255 / (levels - 1);
        r = Math.round(r / step) * step;
        g = Math.round(g / step) * step;
        b = Math.round(b / step) * step;
      }

      // Duotone shadow/highlight ramp
      if (fx.duotone !== 'none') {
        const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
        r = darkRgb[0] + (lightRgb[0] - darkRgb[0]) * lum;
        g = darkRgb[1] + (lightRgb[1] - darkRgb[1]) * lum;
        b = darkRgb[2] + (lightRgb[2] - darkRgb[2]) * lum;
      }

      // Film grain
      if (grainAmp > 0) {
        const noise = (Math.random() - 0.5) * grainAmp;
        r += noise;
        g += noise;
        b += noise;
      }

      dst[i] = Math.min(255, Math.max(0, r));
      dst[i + 1] = Math.min(255, Math.max(0, g));
      dst[i + 2] = Math.min(255, Math.max(0, b));
    }
  }
  ctx.putImageData(imgData, 0, 0);
}

export interface ChromaKeyParams {
  keyColorHex: string;
  threshold: number; // 15-170
  smoothness: number; // 1-65
  spillSuppression: number; // 0-100
  invertKey: boolean;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    return [
      parseInt(clean[0] + clean[0], 16) || 0,
      parseInt(clean[1] + clean[1], 16) || 0,
      parseInt(clean[2] + clean[2], 16) || 0,
    ];
  }
  if (clean.length === 6) {
    return [
      parseInt(clean.slice(0, 2), 16) || 0,
      parseInt(clean.slice(2, 4), 16) || 0,
      parseInt(clean.slice(4, 6), 16) || 0,
    ];
  }
  return [0, 177, 64];
}

export function applyChromaKeyToCanvas(
  canvas: HTMLCanvasElement,
  fgImg: HTMLImageElement,
  bgImg: HTMLImageElement | null,
  bgMode: 'transparent' | 'gradient' | 'image',
  bgGradient: 'ocean' | 'ember' | 'emerald' | 'studio',
  chroma: ChromaKeyParams
): { width: number; height: number } {
  const w = Math.min(1280, fgImg.naturalWidth || fgImg.width || 1024);
  const h = Math.min(960, fgImg.naturalHeight || fgImg.height || 576);
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return { width: w, height: h };

  // Extract foreground into offscreen canvas for pixel keying
  const fgCanvas = document.createElement('canvas');
  fgCanvas.width = w;
  fgCanvas.height = h;
  const fgCtx = fgCanvas.getContext('2d');
  if (!fgCtx) return { width: w, height: h };
  fgCtx.drawImage(fgImg, 0, 0, w, h);

  const imgData = fgCtx.getImageData(0, 0, w, h);
  const d = imgData.data;
  const [kr, kg, kb] = hexToRgb(chroma.keyColorHex);
  const thresh = chroma.threshold;
  const smooth = Math.max(1, chroma.smoothness);
  const spill = chroma.spillSuppression / 100;

  for (let i = 0; i < d.length; i += 4) {
    let r = d[i];
    let g = d[i + 1];
    let b = d[i + 2];

    const dr = r - kr;
    const dg = g - kg;
    const db = b - kb;
    const dist = Math.sqrt(dr * dr + dg * dg + db * db);

    let alphaFactor = Math.min(1, Math.max(0, (dist - thresh) / smooth));
    if (chroma.invertKey) {
      alphaFactor = 1 - alphaFactor;
    }

    // Spill suppression on green/blue fringes
    if (spill > 0 && alphaFactor > 0.05) {
      if (kg >= kr && kg >= kb) {
        const rbMax = Math.max(r, b);
        if (g > rbMax) g = g - (g - rbMax) * spill;
      } else if (kb >= kr && kb >= kg) {
        const rgMax = Math.max(r, g);
        if (b > rgMax) b = b - (b - rgMax) * spill;
      }
    }

    d[i] = r;
    d[i + 1] = g;
    d[i + 2] = b;
    d[i + 3] = Math.round(d[i + 3] * alphaFactor);
  }
  fgCtx.putImageData(imgData, 0, 0);

  // Composite onto target canvas
  ctx.clearRect(0, 0, w, h);
  if (bgMode === 'gradient') {
    const stops =
      bgGradient === 'ocean'
        ? ['#020617', '#0c4a6e']
        : bgGradient === 'ember'
          ? ['#18181b', '#7c2d12']
          : bgGradient === 'emerald'
            ? ['#022c22', '#065f46']
            : ['#0f172a', '#1e293b'];
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, stops[0]);
    grad.addColorStop(1, stops[1]);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  } else if (bgMode === 'image' && bgImg) {
    const s = Math.max(w / bgImg.width, h / bgImg.height);
    const dw = bgImg.width * s;
    const dh = bgImg.height * s;
    ctx.drawImage(bgImg, (w - dw) / 2, (h - dh) / 2, dw, dh);
  }

  ctx.drawImage(fgCanvas, 0, 0);
  return { width: w, height: h };
}

export interface CanvasLayer {
  id: string;
  type: 'image' | 'text' | 'shape' | 'badge';
  name: string;
  x: number; // 0..1 normalized center X
  y: number; // 0..1 normalized center Y
  scale: number; // 0.2..2.5
  rotationDeg: number;
  opacity: number; // 0..1
  blendMode: GlobalCompositeOperation;
  visible: boolean;
  locked: boolean;
  // Image properties
  imageUrl?: string;
  // Text / Badge properties
  text?: string;
  fontSize?: number;
  color?: string;
  bgColor?: string;
  fontFamily?: string;
  // Shape properties
  shapeKind?: 'rect' | 'circle' | 'banner';
  widthPct?: number;
  heightPct?: number;
}

export async function drawLayerCompositionToCanvas(
  canvas: HTMLCanvasElement,
  layers: CanvasLayer[],
  width: number,
  height: number,
  bgHex: string,
  selectedLayerId?: string | null
): Promise<void> {
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, width, height);

  const imageCache = new Map<string, HTMLImageElement>();
  const urls = Array.from(
    new Set(layers.filter((l) => l.visible && l.type === 'image' && l.imageUrl).map((l) => l.imageUrl!))
  );
  await Promise.all(
    urls.map(async (u) => {
      const img = await loadImageElement(u).catch(() => null);
      if (img) imageCache.set(u, img);
    })
  );

  for (const layer of layers) {
    if (!layer.visible) continue;
    ctx.save();
    ctx.globalAlpha = Math.min(1, Math.max(0, layer.opacity));
    ctx.globalCompositeOperation = layer.blendMode || 'source-over';
    const cx = layer.x * width;
    const cy = layer.y * height;
    ctx.translate(cx, cy);
    ctx.rotate((layer.rotationDeg * Math.PI) / 180);
    ctx.scale(layer.scale, layer.scale);

    let boxW = 160;
    let boxH = 80;

    if (layer.type === 'image' && layer.imageUrl) {
      const img = imageCache.get(layer.imageUrl);
      if (img) {
        const fit = Math.min((width * 0.72) / img.width, (height * 0.72) / img.height);
        boxW = img.width * fit;
        boxH = img.height * fit;
        ctx.drawImage(img, -boxW / 2, -boxH / 2, boxW, boxH);
      }
    } else if (layer.type === 'shape') {
      boxW = width * (layer.widthPct ?? 0.35);
      boxH = height * (layer.heightPct ?? 0.22);
      ctx.fillStyle = layer.bgColor || '#3b82f6';
      if (layer.shapeKind === 'circle') {
        const r = Math.min(boxW, boxH) / 2;
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillRect(-boxW / 2, -boxH / 2, boxW, boxH);
      }
    } else if (layer.type === 'badge') {
      const txt = (layer.text || 'STUDIO PRO').toUpperCase();
      const fSize = layer.fontSize || 18;
      ctx.font = `700 ${fSize}px monospace`;
      const metrics = ctx.measureText(txt);
      boxW = metrics.width + 28;
      boxH = fSize + 18;
      ctx.fillStyle = layer.bgColor || '#2563eb';
      ctx.fillRect(-boxW / 2, -boxH / 2, boxW, boxH);
      ctx.fillStyle = layer.color || '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(txt, 0, 1);
    } else if (layer.type === 'text') {
      const txt = layer.text || 'Headline Layer';
      const fSize = layer.fontSize || 42;
      ctx.font = `700 ${fSize}px ${layer.fontFamily || 'system-ui, -apple-system, sans-serif'}`;
      ctx.fillStyle = layer.color || '#f8fafc';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const metrics = ctx.measureText(txt);
      boxW = metrics.width + 20;
      boxH = fSize * 1.25;
      ctx.fillText(txt, 0, 0);
    }

    if (selectedLayerId && selectedLayerId === layer.id) {
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 0.9;
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2 / Math.max(0.4, layer.scale);
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(-boxW / 2 - 4, -boxH / 2 - 4, boxW + 8, boxH + 8);
    }
    ctx.restore();
  }
}

export async function renderStoryboardToGif(params: {
  title: string;
  scenes: Array<StoryboardScene & { imageDataUrl: string }>;
  width: number;
  height: number;
  secondsPerScene: number;
  colorGrade?: PhotoFilterKey;
  captionPosition?: CaptionPosition;
  onProgress: (pct: number, label: string) => void;
}): Promise<string> {
  const loadedImages = await Promise.all(
    params.scenes.map((s) => loadImageElement(s.imageDataUrl))
  );
  // Cap GIF resolution for snappy browser encoding
  const scaleDown = Math.min(1, 560 / Math.max(params.width, params.height));
  const w = Math.max(160, Math.round((params.width * scaleDown) / 2) * 2);
  const h = Math.max(120, Math.round((params.height * scaleDown) / 2) * 2);

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D context unavailable.');

  const fps = 10;
  const delayMs = Math.round(1000 / fps);
  const encoder = GIFEncoder();
  const gradeCss = PHOTO_FILTERS.find((f) => f.id === (params.colorGrade ?? 'none'))?.css ?? 'none';
  const capPos: CaptionPosition = params.captionPosition ?? 'bottom';

  const totalFrames = params.scenes.reduce(
    (sum, s) => sum + Math.max(6, Math.round((s.durationSec || params.secondsPerScene) * fps)),
    0
  );
  let frameCounter = 0;

  for (let sIdx = 0; sIdx < loadedImages.length; sIdx += 1) {
    const sc = params.scenes[sIdx];
    const img = loadedImages[sIdx];
    const framesHere = Math.max(6, Math.round((sc.durationSec || params.secondsPerScene) * fps));

    for (let f = 0; f < framesHere; f += 1) {
      const progress = f / framesHere;
      frameCounter += 1;

      ctx.fillStyle = '#020617';
      ctx.fillRect(0, 0, w, h);

      ctx.save();
      if (gradeCss !== 'none') ctx.filter = gradeCss;
      const baseScale = Math.max(w / img.width, h / img.height);
      let scScale = baseScale * (1.04 + 0.12 * progress);
      let ox = 0;
      if (sc.motion === 'zoom-out') scScale = baseScale * (1.16 - 0.12 * progress);
      else if (sc.motion === 'pan-left') {
        scScale = baseScale * 1.14;
        ox = (0.5 - progress) * w * 0.08;
      } else if (sc.motion === 'pan-right') {
        scScale = baseScale * 1.14;
        ox = (progress - 0.5) * w * 0.08;
      }
      const dw = img.width * scScale;
      const dh = img.height * scScale;
      ctx.drawImage(img, (w - dw) / 2 + ox, (h - dh) / 2, dw, dh);
      ctx.restore();

      if (capPos !== 'none') {
        ctx.fillStyle = 'rgba(2, 6, 23, 0.72)';
        const barH = Math.round(h * 0.16);
        const yPos = capPos === 'top' ? 0 : h - barH;
        ctx.fillRect(0, yPos, w, barH);
        ctx.font = `600 ${Math.max(12, Math.round(w * 0.028))}px system-ui, sans-serif`;
        ctx.fillStyle = '#f8fafc';
        ctx.textAlign = 'left';
        ctx.fillText(sc.caption.slice(0, 48), Math.round(w * 0.04), yPos + barH * 0.62);
      }

      const rgba = ctx.getImageData(0, 0, w, h).data;
      const palette = quantize(rgba, 128);
      const indexed = applyPalette(rgba, palette);
      encoder.writeFrame(indexed, w, h, {
        palette,
        delay: delayMs,
        repeat: 0,
      });

      if (frameCounter % 5 === 0) {
        params.onProgress(
          Math.round(35 + (frameCounter / totalFrames) * 60),
          `Encoding Animated GIF frame ${frameCounter}/${totalFrames}...`
        );
        await new Promise((r) => setTimeout(r, 0));
      }
    }
  }

  encoder.finish();
  const bytes = encoder.bytes();
  params.onProgress(100, 'Animated GIF ready');
  const blob = new Blob([new Uint8Array(bytes)], { type: 'image/gif' });
  return blobToDataUrl(blob);
}

export async function renderStoryboardToMp4(params: {
  title: string;
  scenes: Array<StoryboardScene & { imageDataUrl: string }>;
  width: number;
  height: number;
  secondsPerScene: number;
  fps?: 24 | 30;
  transition?: VideoTransition;
  colorGrade?: PhotoFilterKey;
  captionPosition?: CaptionPosition;
  onProgress: (pct: number, label: string) => void;
}): Promise<{ dataUrl: string; mime: 'video/mp4' | 'video/webm'; filenameExt: 'mp4' | 'webm' }> {
  const hasWebCodecs = typeof VideoEncoder !== 'undefined';
  const avcSupported = hasWebCodecs
    ? await canEncodeVideo('avc', { width: params.width, height: params.height }).catch(() => false)
    : false;

  if (!avcSupported) {
    // Graceful WebM fallback if browser lacks WebCodecs H.264 encoder
    const webmUrl = await renderStoryboardToWebm(params);
    return { dataUrl: webmUrl, mime: 'video/webm', filenameExt: 'webm' };
  }

  const loadedImages = await Promise.all(
    params.scenes.map((s) => loadImageElement(s.imageDataUrl))
  );
  // H.264 requires even dimensions
  const w = params.width % 2 === 0 ? params.width : params.width + 1;
  const h = params.height % 2 === 0 ? params.height : params.height + 1;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');

  const fps = params.fps ?? 30;
  const frameDuration = 1 / fps;
  const target = new BufferTarget();
  const output = new Output({
    format: new Mp4OutputFormat(),
    target,
  });

  const videoSource = new CanvasSource(canvas, {
    codec: 'avc',
    bitrate: 2_600_000,
  });
  output.addVideoTrack(videoSource, { frameRate: fps });
  await output.start();

  const gradeCss = PHOTO_FILTERS.find((f) => f.id === (params.colorGrade ?? 'none'))?.css ?? 'none';
  const capPos: CaptionPosition = params.captionPosition ?? 'bottom';
  const sceneFrameCounts = params.scenes.map((s) =>
    Math.max(24, Math.round((s.durationSec || params.secondsPerScene) * fps))
  );
  const totalFrames = sceneFrameCounts.reduce((a, b) => a + b, 0);
  let globalFrame = 0;

  for (let sIdx = 0; sIdx < loadedImages.length; sIdx += 1) {
    const img = loadedImages[sIdx];
    const sc = params.scenes[sIdx];
    const framesHere = sceneFrameCounts[sIdx];
    for (let f = 0; f < framesHere; f += 1) {
      const progress = f / framesHere;
      ctx.fillStyle = '#020617';
      ctx.fillRect(0, 0, w, h);

      ctx.save();
      if (gradeCss !== 'none') ctx.filter = gradeCss;
      const baseScale = Math.max(w / img.width, h / img.height);
      const scale =
        sc.motion === 'zoom-out'
          ? baseScale * (1.16 - 0.13 * progress)
          : baseScale * (1.03 + 0.13 * progress);
      const dw = img.width * scale;
      const dh = img.height * scale;
      ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
      ctx.restore();

      if (capPos !== 'none') {
        ctx.fillStyle = 'rgba(2, 6, 23, 0.78)';
        const barH = Math.round(h * 0.16);
        const yPos = capPos === 'top' ? 0 : h - barH;
        ctx.fillRect(0, yPos, w, barH);
        ctx.font = `600 ${Math.max(16, Math.round(w * 0.024))}px system-ui, sans-serif`;
        ctx.fillStyle = '#f8fafc';
        ctx.textAlign = 'left';
        ctx.fillText(sc.caption, Math.round(w * 0.045), yPos + barH * 0.62);
      }

      await videoSource.add(globalFrame * frameDuration, frameDuration);
      globalFrame += 1;
      if (globalFrame % 8 === 0) {
        params.onProgress(
          Math.round(30 + (globalFrame / totalFrames) * 65),
          `Encoding H.264 MP4 frame ${globalFrame}/${totalFrames}...`
        );
      }
    }
  }

  videoSource.close();
  await output.finalize();
  if (!target.buffer) {
    throw new Error('Mediabunny MP4 finalization returned empty buffer.');
  }
  params.onProgress(100, 'MP4 video ready');
  const blob = new Blob([target.buffer], { type: 'video/mp4' });
  return {
    dataUrl: await blobToDataUrl(blob),
    mime: 'video/mp4',
    filenameExt: 'mp4',
  };
}

export async function processVideoWithEffects(params: {
  sourceUrl: string;
  colorGrade: PhotoFilterKey;
  letterbox: boolean;
  watermarkText: string;
  playbackSpeed: 0.5 | 1 | 1.5 | 2;
  filmGrain: number;
  exportFormat: 'webm' | 'gif';
  onProgress: (pct: number, label: string) => void;
}): Promise<{ dataUrl: string; filenameExt: 'webm' | 'gif'; width: number; height: number }> {
  const video = document.createElement('video');
  video.crossOrigin = 'anonymous';
  video.muted = true;
  video.playsInline = true;
  video.src = params.sourceUrl;

  await new Promise<void>((resolve, reject) => {
    video.onloadedmetadata = () => resolve();
    video.onerror = () => reject(new Error('Could not decode source video file.'));
  });

  const rawW = video.videoWidth || 854;
  const rawH = video.videoHeight || 480;
  const scale = params.exportFormat === 'gif' ? Math.min(1, 520 / Math.max(rawW, rawH)) : Math.min(1, 960 / Math.max(rawW, rawH));
  const w = Math.max(160, Math.round((rawW * scale) / 2) * 2);
  const h = Math.max(120, Math.round((rawH * scale) / 2) * 2);

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D context unavailable.');

  const duration = Math.min(14, Math.max(1.5, video.duration || 5));
  const outDuration = duration / params.playbackSpeed;
  const gradeCss = PHOTO_FILTERS.find((f) => f.id === params.colorGrade)?.css ?? 'none';

  const drawProcessedFrame = () => {
    ctx.fillStyle = '#020617';
    ctx.fillRect(0, 0, w, h);
    ctx.save();
    if (gradeCss !== 'none') ctx.filter = gradeCss;
    ctx.drawImage(video, 0, 0, w, h);
    ctx.restore();

    if (params.filmGrain > 0) {
      ctx.save();
      ctx.fillStyle = `rgba(255,255,255,${Math.min(0.08, params.filmGrain / 400)})`;
      for (let g = 0; g < 140; g += 1) {
        ctx.fillRect(Math.random() * w, Math.random() * h, 1.5, 1.5);
      }
      ctx.restore();
    }

    if (params.letterbox) {
      const barH = Math.round(h * 0.11);
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, w, barH);
      ctx.fillRect(0, h - barH, w, barH);
    }

    if (params.watermarkText.trim()) {
      ctx.font = `600 ${Math.max(12, Math.round(w * 0.022))}px monospace`;
      ctx.fillStyle = 'rgba(248, 250, 252, 0.85)';
      ctx.textAlign = 'right';
      ctx.fillText(params.watermarkText.trim(), w - 18, h - (params.letterbox ? Math.round(h * 0.14) : 18));
    }
  };

  if (params.exportFormat === 'gif') {
    const fps = 10;
    const totalFrames = Math.min(90, Math.max(8, Math.round(outDuration * fps)));
    const encoder = GIFEncoder();

    for (let f = 0; f < totalFrames; f += 1) {
      const targetTime = Math.min(duration - 0.05, (f / totalFrames) * duration);
      video.currentTime = targetTime;
      await new Promise<void>((res) => {
        const handler = () => {
          video.removeEventListener('seeked', handler);
          res();
        };
        video.addEventListener('seeked', handler);
      });
      drawProcessedFrame();
      const rgba = ctx.getImageData(0, 0, w, h).data;
      const palette = quantize(rgba, 128);
      const indexed = applyPalette(rgba, palette);
      encoder.writeFrame(indexed, w, h, { palette, delay: Math.round(1000 / fps), repeat: 0 });
      params.onProgress(Math.round(15 + (f / totalFrames) * 80), `Encoding GIF frame ${f + 1}/${totalFrames}...`);
    }
    encoder.finish();
    const gifBlob = new Blob([new Uint8Array(encoder.bytes())], { type: 'image/gif' });
    params.onProgress(100, 'GIF ready');
    return { dataUrl: await blobToDataUrl(gifBlob), filenameExt: 'gif', width: w, height: h };
  }

  // WebM re-encode via MediaRecorder
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('MediaRecorder unavailable for WebM video export.');
  }
  const stream = canvas.captureStream(30);
  const mime =
    ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((m) =>
      MediaRecorder.isTypeSupported(m)
    ) || 'video/webm';
  const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 2_600_000 });
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };
  const stopped = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' }));
    recorder.onerror = () => reject(new Error('WebM re-encode failed.'));
  });

  video.playbackRate = params.playbackSpeed;
  video.currentTime = 0;
  recorder.start(100);
  await video.play();

  const startMs = Date.now();
  const maxMs = outDuration * 1000;
  while (!video.ended && Date.now() - startMs < maxMs + 300) {
    drawProcessedFrame();
    const pct = Math.min(95, Math.round(10 + ((Date.now() - startMs) / maxMs) * 85));
    params.onProgress(pct, `Processing video effects (${pct}%)...`);
    await new Promise((r) => setTimeout(r, 33));
  }
  video.pause();
  recorder.stop();
  const blob = await stopped;
  stream.getTracks().forEach((t) => t.stop());
  params.onProgress(100, 'Processed WebM video ready');
  return { dataUrl: await blobToDataUrl(blob), filenameExt: 'webm', width: w, height: h };
}

export type CinemaCameraMove =
  | 'dolly-push'
  | 'orbit-left'
  | 'orbit-right'
  | 'crane-tilt'
  | 'rack-focus'
  | 'drone-pullback';

export async function renderImageToVideoClip(params: {
  imageUrl: string;
  title: string;
  caption?: string;
  cameraMove: CinemaCameraMove;
  lensMm: '24mm' | '35mm' | '50mm' | '85mm';
  width: number;
  height: number;
  durationSec: number;
  fps?: 24 | 30;
  colorGrade?: PhotoFilterKey;
  audioTrack?: AudioTrackType;
  exportFormat: 'mp4' | 'webm' | 'gif';
  onProgress: (pct: number, label: string) => void;
}): Promise<{ dataUrl: string; filenameExt: 'mp4' | 'webm' | 'gif' }> {
  const img = await loadImageElement(params.imageUrl);
  const w = params.width % 2 === 0 ? params.width : params.width + 1;
  const h = params.height % 2 === 0 ? params.height : params.height + 1;
  const fps = params.fps ?? 30;
  const dur = Math.min(10, Math.max(2, params.durationSec || 4));
  const gradeCss = PHOTO_FILTERS.find((f) => f.id === (params.colorGrade ?? 'none'))?.css ?? 'none';

  const drawCameraFrame = (ctx: CanvasRenderingContext2D, t: number, cw: number, ch: number) => {
    ctx.fillStyle = '#020617';
    ctx.fillRect(0, 0, cw, ch);

    const baseScale = Math.max(cw / img.width, ch / img.height);
    const lensZoom =
      params.lensMm === '85mm'
        ? 1.18
        : params.lensMm === '50mm'
          ? 1.12
          : params.lensMm === '35mm'
            ? 1.07
            : 1.03;

    let scale = baseScale * lensZoom;
    let dx = 0;
    let dy = 0;
    let blurPx = 0;

    if (params.cameraMove === 'dolly-push') {
      scale = baseScale * lensZoom * (1 + t * 0.16);
    } else if (params.cameraMove === 'drone-pullback') {
      scale = baseScale * lensZoom * (1.2 - t * 0.16);
    } else if (params.cameraMove === 'orbit-left') {
      scale = baseScale * lensZoom * 1.15;
      dx = (0.5 - t) * cw * 0.12;
      dy = Math.sin(t * Math.PI) * ch * 0.025;
    } else if (params.cameraMove === 'orbit-right') {
      scale = baseScale * lensZoom * 1.15;
      dx = (t - 0.5) * cw * 0.12;
      dy = Math.sin(t * Math.PI) * ch * 0.025;
    } else if (params.cameraMove === 'crane-tilt') {
      scale = baseScale * lensZoom * (1.14 + t * 0.05);
      dy = (0.5 - t) * ch * 0.1;
    } else if (params.cameraMove === 'rack-focus') {
      scale = baseScale * lensZoom * (1.06 + t * 0.08);
      blurPx = t < 0.35 ? (1 - t / 0.35) * 4.5 : 0;
    }

    ctx.save();
    const filterParts = [
      gradeCss !== 'none' ? gradeCss : '',
      blurPx > 0.1 ? `blur(${blurPx.toFixed(1)}px)` : '',
    ].filter(Boolean);
    if (filterParts.length > 0) ctx.filter = filterParts.join(' ');

    const dw = img.width * scale;
    const dh = img.height * scale;
    ctx.drawImage(img, (cw - dw) / 2 + dx, (ch - dh) / 2 + dy, dw, dh);
    ctx.restore();

    // Subtle cinema optical vignette
    const vig = ctx.createRadialGradient(cw / 2, ch / 2, cw * 0.25, cw / 2, ch / 2, cw * 0.72);
    vig.addColorStop(0, 'rgba(2, 6, 23, 0)');
    vig.addColorStop(1, 'rgba(2, 6, 23, 0.42)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, cw, ch);

    // Subtle floating dust motes for depth
    ctx.save();
    ctx.fillStyle = 'rgba(248, 250, 252, 0.22)';
    for (let i = 0; i < 16; i += 1) {
      const mx = ((i * 173 + t * cw * (0.15 + (i % 3) * 0.08)) % cw);
      const my = ((i * 97 - t * ch * 0.12 + ch) % ch);
      ctx.beginPath();
      ctx.arc(mx, my, 1 + (i % 2), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    if (params.caption && params.caption.trim()) {
      const scrim = ctx.createLinearGradient(0, ch * 0.72, 0, ch);
      scrim.addColorStop(0, 'rgba(2, 6, 23, 0)');
      scrim.addColorStop(1, 'rgba(2, 6, 23, 0.84)');
      ctx.fillStyle = scrim;
      ctx.fillRect(0, ch * 0.72, cw, ch * 0.28);

      const fontSize = Math.max(15, Math.round(cw * 0.023));
      ctx.font = `600 ${fontSize}px system-ui, -apple-system, sans-serif`;
      ctx.fillStyle = '#f8fafc';
      ctx.textAlign = 'left';
      ctx.fillText(params.caption.trim().slice(0, 72), Math.round(cw * 0.045), ch - Math.round(ch * 0.065));
    }
  };

  if (params.exportFormat === 'gif') {
    const gifFps = 12;
    const scale = Math.min(1, 560 / Math.max(w, h));
    const gw = Math.max(160, Math.round((w * scale) / 2) * 2);
    const gh = Math.max(120, Math.round((h * scale) / 2) * 2);
    const canvas = document.createElement('canvas');
    canvas.width = gw;
    canvas.height = gh;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas 2D context unavailable.');
    const encoder = GIFEncoder();
    const totalFrames = Math.min(72, Math.max(12, Math.round(dur * gifFps)));

    for (let f = 0; f < totalFrames; f += 1) {
      drawCameraFrame(ctx, f / totalFrames, gw, gh);
      const rgba = ctx.getImageData(0, 0, gw, gh).data;
      const palette = quantize(rgba, 128);
      const indexed = applyPalette(rgba, palette);
      encoder.writeFrame(indexed, gw, gh, { palette, delay: Math.round(1000 / gifFps), repeat: 0 });
      params.onProgress(Math.round(15 + (f / totalFrames) * 80), `Encoding GIF frame ${f + 1}/${totalFrames}...`);
    }
    encoder.finish();
    const gifBlob = new Blob([new Uint8Array(encoder.bytes())], { type: 'image/gif' });
    params.onProgress(100, 'GIF ready');
    return { dataUrl: await blobToDataUrl(gifBlob), filenameExt: 'gif' };
  }

  if (params.exportFormat === 'mp4' && typeof VideoEncoder !== 'undefined') {
    const avcSupported = await canEncodeVideo('avc', { width: w, height: h }).catch(() => false);
    if (avcSupported) {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D context unavailable.');

      const totalFrames = Math.round(dur * fps);
      const frameDuration = 1 / fps;
      const target = new BufferTarget();
      const output = new Output({ format: new Mp4OutputFormat(), target });
      const videoSource = new CanvasSource(canvas, { codec: 'avc', bitrate: 2_800_000 });
      output.addVideoTrack(videoSource, { frameRate: fps });
      await output.start();

      for (let f = 0; f < totalFrames; f += 1) {
        drawCameraFrame(ctx, f / totalFrames, w, h);
        await videoSource.add(f * frameDuration, frameDuration);
        if (f % 8 === 0) {
          params.onProgress(Math.round(15 + (f / totalFrames) * 80), `Encoding MP4 frame ${f}/${totalFrames}...`);
        }
      }
      videoSource.close();
      await output.finalize();
      if (target.buffer) {
        params.onProgress(100, 'MP4 video ready');
        return {
          dataUrl: await blobToDataUrl(new Blob([target.buffer], { type: 'video/mp4' })),
          filenameExt: 'mp4',
        };
      }
    }
  }

  if (typeof MediaRecorder === 'undefined') {
    throw new Error('MediaRecorder unavailable in this browser.');
  }

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');

  const totalFrames = Math.round(dur * fps);
  const synth = createSynthesizedAudioStream(params.audioTrack ?? 'ambient', dur);
  const videoStream = canvas.captureStream(fps);
  const tracks = synth.audioTrack
    ? [...videoStream.getVideoTracks(), synth.audioTrack]
    : [...videoStream.getVideoTracks()];
  const combined = new MediaStream(tracks);
  const mime =
    ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8', 'video/webm'].find(
      (m) => MediaRecorder.isTypeSupported(m)
    ) || 'video/webm';

  const recorder = new MediaRecorder(combined, { mimeType: mime, videoBitsPerSecond: 2_800_000 });
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };
  const stopped = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' }));
    recorder.onerror = () => reject(new Error('Image-to-Video WebM capture failed.'));
  });

  try {
    recorder.start(100);
    for (let f = 0; f < totalFrames; f += 1) {
      drawCameraFrame(ctx, f / totalFrames, w, h);
      if (f % 6 === 0) {
        params.onProgress(Math.round(15 + (f / totalFrames) * 82), `Rendering camera move ${f}/${totalFrames}...`);
      }
      await new Promise((r) => setTimeout(r, Math.round(1000 / fps)));
    }
    recorder.stop();
    const blob = await stopped;
    params.onProgress(100, 'Image-to-Video ready');
    return { dataUrl: await blobToDataUrl(blob), filenameExt: 'webm' };
  } finally {
    combined.getTracks().forEach((t) => t.stop());
    synth.cleanup();
  }
}

export async function renderLipSyncVideoWebm(params: {
  portraitUrl: string;
  dialogue: string;
  audioUrl?: string | null;
  width: number;
  height: number;
  durationSec: number;
  colorGrade?: PhotoFilterKey;
  onProgress: (pct: number, label: string) => void;
}): Promise<string> {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('MediaRecorder unavailable for Lip-Sync video synthesis.');
  }

  const img = await loadImageElement(params.portraitUrl);
  const w = params.width % 2 === 0 ? params.width : params.width + 1;
  const h = params.height % 2 === 0 ? params.height : params.height + 1;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');

  const fps = 30;
  const words = params.dialogue.trim().split(/\s+/).filter(Boolean);
  const estDur = Math.min(18, Math.max(3, params.durationSec || Math.max(4, Math.ceil(words.length / 2.6))));
  const gradeCss = PHOTO_FILTERS.find((f) => f.id === (params.colorGrade ?? 'none'))?.css ?? 'none';

  let audioCtx: AudioContext | null = null;
  let audioEl: HTMLAudioElement | null = null;
  let analyser: AnalyserNode | null = null;
  let audioTrack: MediaStreamTrack | null = null;
  let synthCleanup: (() => void) | null = null;

  if (params.audioUrl) {
    try {
      audioCtx = new AudioContext();
      audioEl = new Audio(params.audioUrl);
      audioEl.crossOrigin = 'anonymous';
      await new Promise<void>((resolve, reject) => {
        if (!audioEl) return resolve();
        audioEl.onloadedmetadata = () => resolve();
        audioEl.onerror = () => reject(new Error('Could not decode uploaded audio file.'));
      });
      const src = audioCtx.createMediaElementSource(audioEl);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 128;
      const dest = audioCtx.createMediaStreamDestination();
      src.connect(analyser);
      analyser.connect(dest);
      audioTrack = dest.stream.getAudioTracks()[0] ?? null;
    } catch {
      audioTrack = null;
    }
  }

  if (!audioTrack) {
    const synth = createSynthesizedAudioStream('ambient', estDur);
    audioTrack = synth.audioTrack;
    analyser = synth.analyser;
    synthCleanup = synth.cleanup;
  }

  const videoStream = canvas.captureStream(fps);
  const combined = new MediaStream(
    audioTrack ? [...videoStream.getVideoTracks(), audioTrack] : [...videoStream.getVideoTracks()]
  );

  const mime =
    ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8', 'video/webm'].find(
      (m) => MediaRecorder.isTypeSupported(m)
    ) || 'video/webm';
  const recorder = new MediaRecorder(combined, { mimeType: mime, videoBitsPerSecond: 2_800_000 });
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };
  const stopped = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' }));
    recorder.onerror = () => reject(new Error('Lip-Sync WebM capture failed.'));
  });

  const freqBins = analyser ? new Uint8Array(analyser.frequencyBinCount) : null;
  const targetDur = audioEl && Number.isFinite(audioEl.duration) && audioEl.duration > 0.5
    ? Math.min(20, audioEl.duration)
    : estDur;
  const totalFrames = Math.round(targetDur * fps);

  try {
    recorder.start(100);
    if (audioEl) {
      audioEl.currentTime = 0;
      await audioEl.play().catch(() => {});
    }

    for (let f = 0; f < totalFrames; f += 1) {
      const t = f / totalFrames;
      const elapsedSec = f / fps;

      // Measure real audio energy or deterministic syllable cadence
      let mouthOpen = 0;
      if (analyser && freqBins && params.audioUrl) {
        analyser.getByteFrequencyData(freqBins);
        let sum = 0;
        for (let b = 1; b < Math.min(18, freqBins.length); b += 1) sum += freqBins[b];
        mouthOpen = Math.min(1, sum / (17 * 135));
      } else {
        const syllableWave =
          Math.abs(Math.sin(elapsedSec * 9.5)) * 0.65 + Math.abs(Math.sin(elapsedSec * 15.2)) * 0.35;
        const wordIdx = Math.floor(t * Math.max(1, words.length));
        const activeWord = words[wordIdx] ?? '';
        const pauseFactor = activeWord.endsWith('.') || activeWord.endsWith(',') ? 0.25 : 1;
        mouthOpen = Math.min(1, syllableWave * pauseFactor);
      }

      ctx.fillStyle = '#020617';
      ctx.fillRect(0, 0, w, h);

      // Subtle head breathing + micro tilt
      const headSwayX = Math.sin(elapsedSec * 1.4) * w * 0.008;
      const headSwayY = Math.sin(elapsedSec * 2.1) * h * 0.006;
      const baseScale = Math.max(w / img.width, h / img.height) * 1.06;
      const dw = img.width * baseScale;
      const dh = img.height * baseScale;

      ctx.save();
      if (gradeCss !== 'none') ctx.filter = gradeCss;
      ctx.drawImage(img, (w - dw) / 2 + headSwayX, (h - dh) / 2 + headSwayY, dw, dh);
      ctx.restore();

      // Subtle vocal mouth-region animation overlay + dynamic audio waveform halo
      const mouthX = w * 0.5 + headSwayX;
      const mouthY = h * 0.56 + headSwayY;
      const openH = Math.max(2, mouthOpen * h * 0.022);
      ctx.save();
      ctx.fillStyle = `rgba(15, 23, 42, ${0.28 + mouthOpen * 0.36})`;
      ctx.beginPath();
      ctx.ellipse(mouthX, mouthY, w * 0.026, openH, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Audio-reactive studio EQ bar strip above captions
      const eqCount = 24;
      const eqW = w * 0.34;
      const eqStartX = (w - eqW) / 2;
      ctx.fillStyle = 'rgba(56, 189, 248, 0.85)';
      for (let i = 0; i < eqCount; i += 1) {
        const amp = 0.25 + mouthOpen * (0.4 + 0.6 * Math.abs(Math.sin(elapsedSec * 8 + i * 0.7)));
        const bh = Math.max(3, amp * h * 0.038);
        ctx.fillRect(eqStartX + i * (eqW / eqCount), h * 0.78 - bh / 2, Math.max(2, eqW / eqCount - 3), bh);
      }

      // Karaoke subtitle overlay
      if (words.length > 0) {
        const scrim = ctx.createLinearGradient(0, h * 0.76, 0, h);
        scrim.addColorStop(0, 'rgba(2, 6, 23, 0)');
        scrim.addColorStop(1, 'rgba(2, 6, 23, 0.88)');
        ctx.fillStyle = scrim;
        ctx.fillRect(0, h * 0.76, w, h * 0.24);

        const activeWordIdx = Math.min(words.length - 1, Math.floor(t * words.length));
        const chunkStart = Math.max(0, activeWordIdx - 3);
        const visiblePhrase = words.slice(chunkStart, chunkStart + 7).join(' ');
        ctx.font = `700 ${Math.max(16, Math.round(w * 0.026))}px system-ui, sans-serif`;
        ctx.fillStyle = '#f8fafc';
        ctx.textAlign = 'center';
        ctx.fillText(visiblePhrase, w / 2, h * 0.91);
      }

      if (f % 6 === 0) {
        params.onProgress(Math.round(12 + t * 84), `Rendering Lip-Sync frame ${f}/${totalFrames}...`);
      }
      await new Promise((r) => setTimeout(r, Math.round(1000 / fps)));
    }

    if (audioEl) audioEl.pause();
    recorder.stop();
    const blob = await stopped;
    params.onProgress(100, 'Lip-Sync video ready');
    return blobToDataUrl(blob);
  } finally {
    combined.getTracks().forEach((t) => t.stop());
    if (synthCleanup) synthCleanup();
    if (audioCtx) void audioCtx.close().catch(() => {});
  }
}

export type SpeakerFraming = 'center' | 'left' | 'right' | 'auto-pan';

export async function renderVerticalClipperWebm(params: {
  sourceUrl: string;
  hookTitle: string;
  startSec: number;
  endSec: number;
  framing: SpeakerFraming;
  colorGrade: PhotoFilterKey;
  exportFormat: 'webm' | 'gif';
  onProgress: (pct: number, label: string) => void;
}): Promise<{ dataUrl: string; filenameExt: 'webm' | 'gif'; width: number; height: number }> {
  const video = document.createElement('video');
  video.crossOrigin = 'anonymous';
  video.muted = true;
  video.playsInline = true;
  video.src = params.sourceUrl;

  await new Promise<void>((resolve, reject) => {
    video.onloadedmetadata = () => resolve();
    video.onerror = () => reject(new Error('Could not decode video for Vertical Clipper.'));
  });

  const totalDur = Math.max(2, video.duration || 6);
  const start = Math.max(0, Math.min(totalDur - 1.5, params.startSec));
  const end = Math.max(start + 1.5, Math.min(totalDur, params.endSec, start + 15));
  const clipDur = end - start;

  const w = params.exportFormat === 'gif' ? 360 : 576;
  const h = params.exportFormat === 'gif' ? 640 : 1024;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D context unavailable.');

  const gradeCss = PHOTO_FILTERS.find((f) => f.id === params.colorGrade)?.css ?? 'none';

  const drawVerticalFrame = (progress: number) => {
    ctx.fillStyle = '#020617';
    ctx.fillRect(0, 0, w, h);

    const vw = video.videoWidth || 1280;
    const vh = video.videoHeight || 720;
    const coverScale = Math.max(w / vw, h / vh);
    const dw = vw * coverScale;
    const dh = vh * coverScale;

    let panRatio = 0.5;
    if (params.framing === 'left') panRatio = 0.25;
    else if (params.framing === 'right') panRatio = 0.75;
    else if (params.framing === 'auto-pan') panRatio = 0.3 + 0.4 * Math.sin(progress * Math.PI);

    const maxShift = Math.max(0, dw - w);
    const drawX = -maxShift * panRatio;
    const drawY = (h - dh) / 2;

    ctx.save();
    if (gradeCss !== 'none') ctx.filter = gradeCss;
    ctx.drawImage(video, drawX, drawY, dw, dh);
    ctx.restore();

    if (params.hookTitle.trim()) {
      const topScrim = ctx.createLinearGradient(0, 0, 0, h * 0.22);
      topScrim.addColorStop(0, 'rgba(2, 6, 23, 0.85)');
      topScrim.addColorStop(1, 'rgba(2, 6, 23, 0)');
      ctx.fillStyle = topScrim;
      ctx.fillRect(0, 0, w, h * 0.22);

      ctx.font = `700 ${Math.round(w * 0.048)}px system-ui, sans-serif`;
      ctx.fillStyle = '#f8fafc';
      ctx.textAlign = 'center';
      ctx.fillText(params.hookTitle.trim().slice(0, 38), w / 2, h * 0.11);
    }

    // Bottom progress bar
    ctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.fillRect(24, h - 22, w - 48, 4);
    ctx.fillStyle = '#3b82f6';
    ctx.fillRect(24, h - 22, (w - 48) * progress, 4);
  };

  if (params.exportFormat === 'gif') {
    const fps = 10;
    const totalFrames = Math.min(80, Math.max(10, Math.round(clipDur * fps)));
    const encoder = GIFEncoder();
    for (let f = 0; f < totalFrames; f += 1) {
      const tNorm = f / totalFrames;
      video.currentTime = Math.min(totalDur - 0.04, start + tNorm * clipDur);
      await new Promise<void>((res) => {
        const handler = () => {
          video.removeEventListener('seeked', handler);
          res();
        };
        video.addEventListener('seeked', handler);
      });
      drawVerticalFrame(tNorm);
      const rgba = ctx.getImageData(0, 0, w, h).data;
      const palette = quantize(rgba, 128);
      const indexed = applyPalette(rgba, palette);
      encoder.writeFrame(indexed, w, h, { palette, delay: Math.round(1000 / fps), repeat: 0 });
      params.onProgress(Math.round(15 + tNorm * 80), `Clipping vertical GIF ${f + 1}/${totalFrames}...`);
    }
    encoder.finish();
    const blob = new Blob([new Uint8Array(encoder.bytes())], { type: 'image/gif' });
    params.onProgress(100, '9:16 GIF clip ready');
    return { dataUrl: await blobToDataUrl(blob), filenameExt: 'gif', width: w, height: h };
  }

  if (typeof MediaRecorder === 'undefined') {
    throw new Error('MediaRecorder unavailable for 9:16 clip export.');
  }
  const stream = canvas.captureStream(30);
  const mime =
    ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((m) =>
      MediaRecorder.isTypeSupported(m)
    ) || 'video/webm';
  const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 2_600_000 });
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };
  const stopped = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' }));
    recorder.onerror = () => reject(new Error('9:16 Vertical clip export failed.'));
  });

  video.currentTime = start;
  await new Promise<void>((res) => {
    const hnd = () => {
      video.removeEventListener('seeked', hnd);
      res();
    };
    video.addEventListener('seeked', hnd);
  });

  recorder.start(100);
  await video.play();
  const startMs = Date.now();
  const maxMs = clipDur * 1000;
  while (!video.ended && Date.now() - startMs < maxMs + 150) {
    const p = Math.min(1, (Date.now() - startMs) / maxMs);
    drawVerticalFrame(p);
    params.onProgress(Math.min(95, Math.round(10 + p * 85)), `Rendering 9:16 short (${Math.round(p * 100)}%)...`);
    await new Promise((r) => setTimeout(r, 33));
  }
  video.pause();
  recorder.stop();
  const blob = await stopped;
  stream.getTracks().forEach((t) => t.stop());
  params.onProgress(100, '9:16 Short ready');
  return { dataUrl: await blobToDataUrl(blob), filenameExt: 'webm', width: w, height: h };
}


