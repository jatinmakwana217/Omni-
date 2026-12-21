import { useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  CheckSquare,
  Clapperboard,
  Code2,
  Copy,
  Download,
  ExternalLink,
  FilePlus,
  Film,
  Image as ImageIcon,
  Layers,
  Loader2,
  Music,
  Play,
  Plus,
  Scissors,
  Search,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Type,
  Upload,
  Wand2,
} from 'lucide-react';
import { downloadSingleFile } from '../utils/codeBlocks';
import {
  ASPECT_MAP,
  type AspectKey,
  type AudioTrackType,
  blobToDataUrl,
  type CaptionPosition,
  exportFilteredImage,
  type GeneratedMediaItem,
  PHOTO_FILTERS,
  type PhotoFilterKey,
  renderKineticMotionWebm,
  renderSplitCompareWebm,
  renderStoryboardToGif,
  renderStoryboardToMp4,
  renderStoryboardToWebm,
  type SceneMotion,
  type StoryboardScene,
  svgToPngDataUrl,
  type VideoTransition,
} from '../utils/mediaRenderEngine';
import {
  MusicVisualizerPanel,
  PhotoRemixPanel,
  PosterMakerPanel,
} from './MediaAdvancedModes';
import {
  GitHubMediaToolsPanel,
  LayerStudioPanel,
  MatteKeyingPanel,
  VideoFxLabPanel,
} from './MediaProTools';

interface MediaStudioProps {
  workspaceFiles: Record<string, string>;
  onSaveToWorkspace: (filePath: string, content: string) => void;
  onOpenInPreviewer: (filePath: string) => void;
}

type StudioMode =
  | 'photo'
  | 'poster'
  | 'remix'
  | 'layers'
  | 'matte'
  | 'video'
  | 'video-fx'
  | 'visualizer'
  | 'stock'
  | 'github';

type PhotoProvider =
  | 'real-stock-photo'
  | 'ai-svg'
  | 'pollinations-sana'
  | 'pollinations-flux'
  | 'pollinations-turbo'
  | 'pollinations-flux-realism';

type VideoEngine =
  | 'ai-vector-cinema'
  | 'hd-stock-cinema'
  | 'beat-reels'
  | 'split-compare'
  | 'kinetic-motion'
  | 'sana-cinema'
  | 'turbo-reel'
  | 'flux-realism-film';

type StockSourceFilter = 'all' | 'nasa' | 'wikimedia' | 'archive';

interface StockMediaItem {
  id: string;
  title: string;
  url: string;
  thumbUrl: string;
  mime: string;
  width: number;
  height: number;
  sizeBytes: number;
  source: string;
}

const VIDEO_STYLES = [
  'Cinematic Film',
  'Cybernetic Sci-Fi',
  'Documentary Aerial',
  'Studio Product',
  'Editorial Anime',
] as const;

const PHOTO_STYLES = [
  { id: 'cinematic photography, dramatic natural lighting, 8k sharp detail', label: 'Photorealistic' },
  { id: 'minimal studio product photography, soft diffused light, clean backdrop', label: 'Product Studio' },
  { id: 'clean isometric technical 3D illustration, crisp metallic detail', label: 'Isometric Tech' },
  { id: 'editorial anime artwork, vibrant cel shading, atmospheric depth', label: 'Anime Art' },
  { id: 'minimalist modern geometric poster design, clean typography balance', label: 'Graphic Poster' },
];

const CAMERA_LENS_MODIFIERS = [
  { label: 'Golden Hour 35mm', suffix: 'shot on 35mm cinema lens, warm golden hour sunlight, shallow depth of field' },
  { label: 'Studio Softbox', suffix: 'dual softbox rim lighting, crisp studio reflection, neutral backdrop' },
  { label: 'Aerial Drone', suffix: 'wide-angle aerial drone vista, crisp atmospheric horizon, high altitude' },
  { label: 'Macro Detail', suffix: '100mm macro photography, fine surface texture, razor-sharp focal plane' },
];

const PHOTO_PRESETS = [
  'Futuristic architectural glass observatory overlooking misty alpine mountains at golden hour',
  'Macro studio photo of a brushed titanium AI server blade with soft amber light reflections',
  'Aerial view of a glowing coastal city harbor at dusk with boats leaving light trails',
];

const VIDEO_PRESETS = [
  'A spacecraft descending through golden clouds onto a sunlit ocean planet',
  'A time-lapse of an architectural glass pavilion transforming from dawn to starry night',
  'An autonomous rover exploring glowing bioluminescent crystal caves',
];

const MOTION_OPTIONS: Array<{ value: SceneMotion; label: string }> = [
  { value: 'zoom-in', label: 'Zoom In' },
  { value: 'zoom-out', label: 'Zoom Out' },
  { value: 'pan-left', label: 'Pan Left' },
  { value: 'pan-right', label: 'Pan Right' },
  { value: 'zoom-punch', label: 'Beat Punch' },
];

async function persistMediaToHistory(item: GeneratedMediaItem): Promise<void> {
  try {
    const isVideo = item.kind === 'video';
    const mediaType = isVideo
      ? item.filename.endsWith('.mp4')
        ? 'video/mp4'
        : 'video/webm'
      : item.kind === 'svg'
        ? 'image/svg+xml'
        : item.filename.endsWith('.gif')
          ? 'image/gif'
          : 'image/png';
    await fetch('/api/omniroute/history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: isVideo ? 'video' : 'photo',
        title: `${isVideo ? 'Video' : 'Media'}: ${item.prompt.slice(0, 72)}`,
        model: item.model,
        providerRoute: item.provider,
        prompt: item.prompt,
        response: `Generated ${item.width}x${item.height} ${item.kind.toUpperCase()} (${item.filename}).`,
        mediaDataUrl: item.dataUrl.length <= 3_000_000 ? item.dataUrl : undefined,
        mediaType,
        filename: item.filename,
        latencyMs: item.latencyMs,
        totalTokens: 0,
        sourceLabel: isVideo ? 'Video Studio' : 'Photo Studio',
      }),
    });
  } catch {
    // non-blocking history sync
  }
}

export function MediaStudio({
  workspaceFiles,
  onSaveToWorkspace,
  onOpenInPreviewer,
}: MediaStudioProps) {
  const [mode, setMode] = useState<StudioMode>('photo');

  // Photo Studio State
  const [photoPrompt, setPhotoPrompt] = useState(PHOTO_PRESETS[0]);
  const [photoProvider, setPhotoProvider] = useState<PhotoProvider>('pollinations-sana');
  const [photoStyle, setPhotoStyle] = useState(PHOTO_STYLES[0].id);
  const [photoAspect, setPhotoAspect] = useState<AspectKey>('16:9');
  const [batchCount, setBatchCount] = useState<1 | 2 | 4>(1);
  const [generatingPhoto, setGeneratingPhoto] = useState(false);
  const [enhancingPhoto, setEnhancingPhoto] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);

  // Video & Timeline Studio State
  const [videoPrompt, setVideoPrompt] = useState(VIDEO_PRESETS[0]);
  const [videoEngine, setVideoEngine] = useState<VideoEngine>('ai-vector-cinema');
  const [videoStyle, setVideoStyle] = useState<string>(VIDEO_STYLES[0]);
  const [videoAspect, setVideoAspect] = useState<AspectKey>('16:9');
  const [sceneCount, setSceneCount] = useState<3 | 4 | 6>(3);
  const [secondsPerScene, setSecondsPerScene] = useState<2 | 3 | 4>(3);
  const [videoFps, setVideoFps] = useState<24 | 30>(30);
  const [videoTransition, setVideoTransition] = useState<VideoTransition>('crossfade');
  const [videoAudioTrack, setVideoAudioTrack] = useState<AudioTrackType>('ambient');
  const [videoColorGrade, setVideoColorGrade] = useState<PhotoFilterKey>('none');
  const [videoCaptionPos, setVideoCaptionPos] = useState<CaptionPosition>('bottom');
  const [videoExportFormat, setVideoExportFormat] = useState<'webm' | 'mp4' | 'gif'>('webm');
  const [generatingVideo, setGeneratingVideo] = useState(false);
  const [enhancingVideo, setEnhancingVideo] = useState(false);
  const [videoProgress, setVideoProgress] = useState(0);
  const [videoStatus, setVideoStatus] = useState('');
  const [videoScenes, setVideoScenes] = useState<StoryboardScene[]>([]);
  const [videoError, setVideoError] = useState<string | null>(null);

  // Split-Compare Video Mode State
  const [splitLeftId, setSplitLeftId] = useState<string>('uploaded-a');
  const [splitRightId, setSplitRightId] = useState<string>('uploaded-b');
  const [splitLeftUpload, setSplitLeftUpload] = useState<string | null>(null);
  const [splitRightUpload, setSplitRightUpload] = useState<string | null>(null);
  const [splitLeftLabel, setSplitLeftLabel] = useState('Frame A · Before');
  const [splitRightLabel, setSplitRightLabel] = useState('Frame B · After');
  const [splitDuration, setSplitDuration] = useState<4 | 6 | 8>(6);
  const splitLeftInputRef = useRef<HTMLInputElement | null>(null);
  const splitRightInputRef = useRef<HTMLInputElement | null>(null);

  // Stock Open-License Video & Photo API State
  const [stockQuery, setStockQuery] = useState('ocean waves');
  const [stockType, setStockType] = useState<'video' | 'photo'>('video');
  const [stockSource, setStockSource] = useState<StockSourceFilter>('all');
  const [stockLoading, setStockLoading] = useState(false);
  const [stockItems, setStockItems] = useState<StockMediaItem[]>([]);
  const [stockImportingId, setStockImportingId] = useState<string | null>(null);
  const [stockError, setStockError] = useState<string | null>(null);

  // Gallery of generated Photos, SVGs, Videos + Filter & Multi-Photo Reel Stitcher
  const [gallery, setGallery] = useState<GeneratedMediaItem[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [selectedForReel, setSelectedForReel] = useState<string[]>([]);
  const [itemFilters, setItemFilters] = useState<Record<string, PhotoFilterKey>>({});
  const [openFilterId, setOpenFilterId] = useState<string | null>(null);
  const fileUploadRef = useRef<HTMLInputElement | null>(null);
  const sceneFileInputRef = useRef<HTMLInputElement | null>(null);
  const [sceneSwapIndex, setSceneSwapIndex] = useState<number | null>(null);

  const galleryImages = gallery.filter((g) => g.kind === 'photo' || g.kind === 'svg');

  const addMediaItem = (item: GeneratedMediaItem, saveToHistory = true) => {
    setGallery((prev) => [item, ...prev]);
    if (saveToHistory) {
      void persistMediaToHistory(item);
    }
  };

  const handleEnhancePrompt = async (kind: 'photo' | 'video') => {
    const raw = (kind === 'photo' ? photoPrompt : videoPrompt).trim();
    if (!raw) return;
    if (kind === 'photo') {
      if (enhancingPhoto) return;
      setEnhancingPhoto(true);
      setPhotoError(null);
    } else {
      if (enhancingVideo) return;
      setEnhancingVideo(true);
      setVideoError(null);
    }
    try {
      const res = await fetch('/api/omniroute/media/enhance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: raw, kind }),
      });
      const data = (await res.json()) as {
        enhancedPrompt?: string;
        enhanced?: string;
        error?: string;
      };
      const nextPrompt = (data.enhancedPrompt || data.enhanced || '').trim();
      if (!res.ok || !nextPrompt) {
        throw new Error(data.error || 'Could not enhance prompt.');
      }
      if (kind === 'photo') setPhotoPrompt(nextPrompt);
      else setVideoPrompt(nextPrompt);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Prompt enhancement failed.';
      if (kind === 'photo') setPhotoError(msg);
      else setVideoError(msg);
    } finally {
      if (kind === 'photo') setEnhancingPhoto(false);
      else setEnhancingVideo(false);
    }
  };

  const handleGeneratePhoto = async () => {
    const prompt = photoPrompt.trim();
    if (!prompt || generatingPhoto) return;
    setGeneratingPhoto(true);
    setPhotoError(null);
    const dims = ASPECT_MAP[photoAspect];

    try {
      const requests = Array.from({ length: batchCount }, (_, i) =>
        fetch('/api/omniroute/media/photo', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt,
            provider: photoProvider,
            style:
              photoProvider === 'ai-svg' || photoProvider === 'real-stock-photo' ? '' : photoStyle,
            width: dims.w,
            height: dims.h,
            seed: Math.floor(Math.random() * 900000) + i * 137,
          }),
        }).then(async (res) => {
          const data = (await res.json()) as {
            ok?: boolean;
            error?: string;
            provider?: string;
            model?: string;
            width?: number;
            height?: number;
            filename?: string;
            dataUrl?: string;
            svgCode?: string;
            latencyMs?: number;
          };
          if (!res.ok || !data.dataUrl) {
            throw new Error(data.error || `Photo API returned HTTP ${res.status}`);
          }
          return data;
        })
      );

      const results = await Promise.all(requests);
      const newItems: GeneratedMediaItem[] = results.map((r, idx) => ({
        id: `media-${Date.now()}-${idx}`,
        kind: r.provider === 'ai-svg' ? 'svg' : 'photo',
        prompt,
        provider: r.provider || photoProvider,
        model: r.model || photoProvider,
        filename: r.filename || `media/photo-${Date.now()}-${idx}.jpg`,
        dataUrl: r.dataUrl || '',
        rawText: r.svgCode,
        width: r.width || dims.w,
        height: r.height || dims.h,
        latencyMs: r.latencyMs || 0,
        createdAt: new Date().toLocaleTimeString(),
      }));

      setGallery((prev) => [...newItems, ...prev]);
      if (newItems[0]) void persistMediaToHistory(newItems[0]);
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : 'Photo generation failed.');
    } finally {
      setGeneratingPhoto(false);
    }
  };

  const prepareStoryboardScenes = async (
    prompt: string,
    engine: VideoEngine
  ): Promise<{ title: string; model: string; scenes: Array<StoryboardScene & { imageDataUrl: string }> }> => {
    const dims = ASPECT_MAP[videoAspect];
    const effectiveCount = engine === 'beat-reels' ? Math.max(4, sceneCount) : sceneCount;

    if (engine === 'hd-stock-cinema') {
      setVideoStatus(
        `Step 1/3: Scripting ${effectiveCount}-scene documentary storyboard & querying Stock APIs...`
      );
      const [sbRes, stockRes] = await Promise.all([
        fetch('/api/omniroute/media/storyboard', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt, scenes: effectiveCount, videoStyle }),
        }),
        fetch(`/api/omniroute/media/stock?q=${encodeURIComponent(prompt)}&type=photo&limit=10`),
      ]);
      const sbData = (await sbRes.json()) as {
        error?: string;
        title?: string;
        model?: string;
        scenes?: StoryboardScene[];
      };
      if (!sbRes.ok || !sbData.scenes?.length) {
        throw new Error(sbData.error || 'Could not plan HD stock video storyboard.');
      }
      const stockJson = (await stockRes.json().catch(() => ({}))) as { items?: StockMediaItem[] };
      const stockPhotos = stockJson.items ?? [];
      const planned = sbData.scenes.map((sc) => ({ ...sc, durationSec: secondsPerScene }));
      setVideoScenes(planned);
      setVideoProgress(25);

      const completed: Array<StoryboardScene & { imageDataUrl: string }> = [];
      for (let i = 0; i < planned.length; i += 1) {
        const sc = planned[i];
        let frameDataUrl = '';
        const candidate = stockPhotos[i % Math.max(1, stockPhotos.length)];
        if (candidate?.url) {
          try {
            const proxyRes = await fetch(
              `/api/omniroute/media/proxy-image?url=${encodeURIComponent(candidate.url)}`
            );
            if (proxyRes.ok) {
              frameDataUrl = await blobToDataUrl(await proxyRes.blob());
            }
          } catch {
            frameDataUrl = '';
          }
        }
        if (!frameDataUrl) {
          const svgRes = await fetch('/api/omniroute/media/photo', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              prompt: sc.imagePrompt,
              provider: 'ai-svg',
              width: dims.w,
              height: dims.h,
            }),
          });
          const svgData = (await svgRes.json()) as { dataUrl?: string; error?: string };
          if (!svgRes.ok || !svgData.dataUrl) {
            throw new Error(svgData.error || `Stock scene ${i + 1} unavailable.`);
          }
          frameDataUrl = svgData.dataUrl;
        }
        const enriched = { ...sc, imageDataUrl: frameDataUrl };
        completed.push(enriched);
        setVideoScenes((prev) => prev.map((item, idx) => (idx === i ? enriched : item)));
        setVideoProgress(25 + Math.round(((i + 1) / planned.length) * 30));
        setVideoStatus(`Step 2/3: Prepared HD frame ${i + 1}/${planned.length}...`);
      }
      return {
        title: sbData.title || prompt.slice(0, 40),
        model: `${sbData.model || 'Director'} + HD Stock + WebM`,
        scenes: completed,
      };
    }

    const frameProvider: PhotoProvider =
      engine === 'ai-vector-cinema'
        ? 'ai-svg'
        : engine === 'turbo-reel' || engine === 'beat-reels'
          ? 'pollinations-turbo'
          : engine === 'flux-realism-film'
            ? 'pollinations-flux-realism'
            : 'pollinations-sana';

    const frameLabel =
      engine === 'ai-vector-cinema'
        ? 'AI Vector SVG'
        : engine === 'turbo-reel' || engine === 'beat-reels'
          ? 'SDXL Turbo'
          : engine === 'flux-realism-film'
            ? 'Flux Realism'
            : 'SANA';

    setVideoStatus(`Step 1/3: AI Director scripting ${effectiveCount}-scene ${videoStyle} storyboard...`);
    const sbRes = await fetch('/api/omniroute/media/storyboard', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, scenes: effectiveCount, videoStyle }),
    });
    const sbData = (await sbRes.json()) as {
      error?: string;
      title?: string;
      model?: string;
      scenes?: StoryboardScene[];
    };
    if (!sbRes.ok || !sbData.scenes?.length) {
      throw new Error(sbData.error || 'Could not plan video storyboard.');
    }

    const defaultDur = engine === 'beat-reels' ? 2 : secondsPerScene;
    const planned = sbData.scenes.map((sc, idx) => ({
      ...sc,
      motion: engine === 'beat-reels' && idx % 2 === 0 ? ('zoom-punch' as SceneMotion) : sc.motion,
      durationSec: defaultDur,
    }));
    setVideoScenes(planned);
    setVideoProgress(20);
    setVideoStatus(`Step 2/3: Generating ${planned.length} keyframes via ${frameLabel}...`);

    const completed: Array<StoryboardScene & { imageDataUrl: string }> = [];
    for (let i = 0; i < planned.length; i += 1) {
      const sc = planned[i];
      const frameRes = await fetch('/api/omniroute/media/photo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: sc.imagePrompt,
          provider: frameProvider,
          style:
            frameProvider === 'ai-svg'
              ? ''
              : `${videoStyle}, atmospheric lighting, sharp 4k detail`,
          width: dims.w,
          height: dims.h,
          seed: Math.floor(Math.random() * 900000) + i * 97,
        }),
      });
      const frameData = (await frameRes.json()) as { error?: string; dataUrl?: string };
      if (!frameRes.ok || !frameData.dataUrl) {
        throw new Error(frameData.error || `Keyframe ${i + 1} failed.`);
      }
      const enriched = { ...sc, imageDataUrl: frameData.dataUrl };
      completed.push(enriched);
      setVideoScenes((prev) => prev.map((item, idx) => (idx === i ? enriched : item)));
      setVideoProgress(20 + Math.round(((i + 1) / planned.length) * 35));
      setVideoStatus(`Step 2/3: Generated keyframe ${i + 1}/${planned.length}...`);
    }

    return {
      title: sbData.title || prompt.slice(0, 40),
      model: `${sbData.model || 'pollinations/openai-fast'} + ${frameLabel} + WebM`,
      scenes: completed,
    };
  };

  const handleDraftEditableTimeline = async () => {
    const prompt = videoPrompt.trim();
    if (!prompt || generatingVideo) return;
    setGeneratingVideo(true);
    setVideoError(null);
    setVideoProgress(8);
    try {
      const prepared = await prepareStoryboardScenes(
        prompt,
        videoEngine === 'kinetic-motion' || videoEngine === 'split-compare'
          ? 'ai-vector-cinema'
          : videoEngine
      );
      setVideoScenes(prepared.scenes);
      setVideoProgress(100);
      setVideoStatus('Storyboard ready — edit captions, motions, order, or durations below, then click Render Timeline.');
    } catch (err) {
      setVideoError(err instanceof Error ? err.message : 'Storyboard preparation failed.');
    } finally {
      setGeneratingVideo(false);
    }
  };

  const handleRenderEditedTimeline = async () => {
    const readyScenes = videoScenes.filter(
      (sc): sc is StoryboardScene & { imageDataUrl: string } => Boolean(sc.imageDataUrl)
    );
    if (readyScenes.length === 0 || generatingVideo) return;
    setGeneratingVideo(true);
    setVideoError(null);
    setVideoProgress(45);
    setVideoStatus(
      `Encoding ${readyScenes.length}-scene timeline as .${videoExportFormat} at ${videoFps}fps...`
    );
    const startedAt = Date.now();
    const renderW = videoAspect === '9:16' ? 540 : videoAspect === '1:1' ? 640 : 854;
    const renderH = videoAspect === '9:16' ? 960 : videoAspect === '1:1' ? 640 : 480;
    const title = videoPrompt.trim().slice(0, 42) || 'Timeline Edit';
    const slug =
      videoPrompt
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 28) || 'timeline-edit';

    try {
      if (videoExportFormat === 'gif') {
        const gifUrl = await renderStoryboardToGif({
          title,
          scenes: readyScenes,
          width: renderW,
          height: renderH,
          secondsPerScene,
          colorGrade: videoColorGrade,
          captionPosition: videoCaptionPos,
          onProgress: (pct, lbl) => {
            setVideoProgress(pct);
            setVideoStatus(lbl);
          },
        });
        addMediaItem(
          {
            id: `gif-tl-${Date.now()}`,
            kind: 'photo',
            prompt: `Timeline GIF: ${videoPrompt.trim() || `${readyScenes.length} scenes`}`,
            provider: 'gifenc-timeline',
            model: 'Animated GIF (gifenc 10fps)',
            filename: `media/${slug}-timeline-${Date.now().toString().slice(-4)}.gif`,
            dataUrl: gifUrl,
            width: renderW,
            height: renderH,
            latencyMs: Date.now() - startedAt,
            createdAt: new Date().toLocaleTimeString(),
          },
          true
        );
        return;
      }

      if (videoExportFormat === 'mp4') {
        const mp4Res = await renderStoryboardToMp4({
          title,
          scenes: readyScenes,
          width: renderW,
          height: renderH,
          secondsPerScene,
          fps: videoFps,
          transition: videoTransition,
          colorGrade: videoColorGrade,
          captionPosition: videoCaptionPos,
          onProgress: (pct, lbl) => {
            setVideoProgress(pct);
            setVideoStatus(lbl);
          },
        });
        addMediaItem(
          {
            id: `vid-tl-${Date.now()}`,
            kind: 'video',
            prompt: `Timeline Edit: ${videoPrompt.trim() || `${readyScenes.length} scenes`}`,
            provider: 'mediabunny-timeline',
            model: `Timeline ${videoFps}fps ${mp4Res.filenameExt.toUpperCase()}`,
            filename: `media/${slug}-timeline-${Date.now().toString().slice(-4)}.${mp4Res.filenameExt}`,
            dataUrl: mp4Res.dataUrl,
            width: renderW,
            height: renderH,
            latencyMs: Date.now() - startedAt,
            createdAt: new Date().toLocaleTimeString(),
          },
          true
        );
        return;
      }

      const webmDataUrl = await renderStoryboardToWebm({
        title,
        scenes: readyScenes,
        width: renderW,
        height: renderH,
        secondsPerScene,
        fps: videoFps,
        transition: videoTransition,
        colorGrade: videoColorGrade,
        captionPosition: videoCaptionPos,
        audioTrack: videoAudioTrack,
        onProgress: (pct, lbl) => {
          setVideoProgress(pct);
          setVideoStatus(lbl);
        },
      });
      const item: GeneratedMediaItem = {
        id: `vid-tl-${Date.now()}`,
        kind: 'video',
        prompt: `Timeline Edit: ${videoPrompt.trim() || `${readyScenes.length} scenes`}`,
        provider: 'timeline-editor',
        model: `Timeline ${videoFps}fps WebM (${videoTransition})`,
        filename: `media/${slug}-timeline-${Date.now().toString().slice(-4)}.webm`,
        dataUrl: webmDataUrl,
        width: renderW,
        height: renderH,
        latencyMs: Date.now() - startedAt,
        createdAt: new Date().toLocaleTimeString(),
      };
      addMediaItem(item, true);
    } catch (err) {
      setVideoError(err instanceof Error ? err.message : 'Timeline render failed.');
    } finally {
      setGeneratingVideo(false);
    }
  };

  const handleRenderSplitCompare = async () => {
    const leftUrl =
      splitLeftId === 'uploaded-a'
        ? splitLeftUpload
        : galleryImages.find((g) => g.id === splitLeftId)?.dataUrl ?? splitLeftUpload;
    const rightUrl =
      splitRightId === 'uploaded-b'
        ? splitRightUpload
        : galleryImages.find((g) => g.id === splitRightId)?.dataUrl ?? splitRightUpload;

    if (!leftUrl || !rightUrl) {
      setVideoError('Select or upload both Frame A and Frame B to render a Split Comparison video.');
      return;
    }
    if (generatingVideo) return;

    setGeneratingVideo(true);
    setVideoError(null);
    setVideoProgress(15);
    setVideoStatus('Rendering Split-Screen Wipe Comparison (.webm)...');
    const startedAt = Date.now();
    const renderW = videoAspect === '9:16' ? 540 : videoAspect === '1:1' ? 640 : 854;
    const renderH = videoAspect === '9:16' ? 960 : videoAspect === '1:1' ? 640 : 480;

    try {
      const dataUrl = await renderSplitCompareWebm({
        title: `${splitLeftLabel} vs ${splitRightLabel}`,
        leftImageUrl: leftUrl,
        rightImageUrl: rightUrl,
        leftLabel: splitLeftLabel,
        rightLabel: splitRightLabel,
        width: renderW,
        height: renderH,
        durationSec: splitDuration,
        audioTrack: videoAudioTrack,
        onProgress: (pct, lbl) => {
          setVideoProgress(pct);
          setVideoStatus(lbl);
        },
      });
      const item: GeneratedMediaItem = {
        id: `vid-split-${Date.now()}`,
        kind: 'video',
        prompt: `Split Compare: ${splitLeftLabel} vs ${splitRightLabel}`,
        provider: 'split-compare-engine',
        model: `Animated Wipe Compare WebM (${splitDuration}s)`,
        filename: `media/split-compare-${Date.now().toString().slice(-4)}.webm`,
        dataUrl,
        width: renderW,
        height: renderH,
        latencyMs: Date.now() - startedAt,
        createdAt: new Date().toLocaleTimeString(),
      };
      addMediaItem(item, true);
    } catch (err) {
      setVideoError(err instanceof Error ? err.message : 'Split comparison render failed.');
    } finally {
      setGeneratingVideo(false);
    }
  };

  const handleGenerateVideo = async () => {
    if (videoEngine === 'split-compare') {
      await handleRenderSplitCompare();
      return;
    }
    const prompt = videoPrompt.trim();
    if (!prompt || generatingVideo) return;
    setGeneratingVideo(true);
    setVideoError(null);
    setVideoScenes([]);
    setVideoProgress(8);
    const startedAt = Date.now();
    const renderW = videoAspect === '9:16' ? 540 : videoAspect === '1:1' ? 640 : 854;
    const renderH = videoAspect === '9:16' ? 960 : videoAspect === '1:1' ? 640 : 480;

    try {
      const slug =
        prompt
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 32) || 'ai-video';

      if (videoEngine === 'kinetic-motion') {
        setVideoStatus('Rendering 30fps generative kinetic motion graphic video...');
        const webmDataUrl = await renderKineticMotionWebm({
          title: prompt,
          subtitle: `OmniRoute Kinetic Studio · ${videoStyle}`,
          width: renderW,
          height: renderH,
          durationSec: Math.min(10, Math.max(4, sceneCount * 2)),
          audioTrack: videoAudioTrack,
          onProgress: (pct, label) => {
            setVideoProgress(pct);
            setVideoStatus(label);
          },
        });
        const videoItem: GeneratedMediaItem = {
          id: `vid-${Date.now()}`,
          kind: 'video',
          prompt,
          provider: 'kinetic-motion-engine',
          model: 'OmniRoute Generative Canvas WebM',
          filename: `media/${slug}-kinetic-${Date.now().toString().slice(-4)}.webm`,
          dataUrl: webmDataUrl,
          width: renderW,
          height: renderH,
          latencyMs: Date.now() - startedAt,
          createdAt: new Date().toLocaleTimeString(),
        };
        addMediaItem(videoItem, true);
        return;
      }

      const prepared = await prepareStoryboardScenes(prompt, videoEngine);
      const isBeatReels = videoEngine === 'beat-reels';
      const activeTransition: VideoTransition = isBeatReels ? 'beat-flash' : videoTransition;
      const activeAudio: AudioTrackType =
        isBeatReels && videoAudioTrack === 'none' ? 'synthwave' : videoAudioTrack;

      setVideoStatus(
        `Step 3/3: Rendering ${videoFps}fps ${activeTransition} transitions as .${videoExportFormat}...`
      );

      if (videoExportFormat === 'gif') {
        const gifUrl = await renderStoryboardToGif({
          title: prepared.title,
          scenes: prepared.scenes,
          width: renderW,
          height: renderH,
          secondsPerScene: isBeatReels ? 2 : secondsPerScene,
          colorGrade: videoColorGrade,
          captionPosition: videoCaptionPos,
          onProgress: (pct, label) => {
            setVideoProgress(pct);
            setVideoStatus(label);
          },
        });
        addMediaItem(
          {
            id: `gif-${Date.now()}`,
            kind: 'photo',
            prompt,
            provider: `ai-gif-${videoEngine}`,
            model: `${prepared.model} (Animated GIF)`,
            filename: `media/${slug}-${Date.now().toString().slice(-4)}.gif`,
            dataUrl: gifUrl,
            width: renderW,
            height: renderH,
            latencyMs: Date.now() - startedAt,
            createdAt: new Date().toLocaleTimeString(),
          },
          true
        );
      } else if (videoExportFormat === 'mp4') {
        const mp4Res = await renderStoryboardToMp4({
          title: prepared.title,
          scenes: prepared.scenes,
          width: renderW,
          height: renderH,
          secondsPerScene: isBeatReels ? 2 : secondsPerScene,
          fps: videoFps,
          transition: activeTransition,
          colorGrade: videoColorGrade,
          captionPosition: videoCaptionPos,
          onProgress: (pct, label) => {
            setVideoProgress(pct);
            setVideoStatus(label);
          },
        });
        addMediaItem(
          {
            id: `vid-${Date.now()}`,
            kind: 'video',
            prompt,
            provider: `ai-mp4-${videoEngine}`,
            model: `${prepared.model} (${mp4Res.filenameExt.toUpperCase()})`,
            filename: `media/${slug}-${Date.now().toString().slice(-4)}.${mp4Res.filenameExt}`,
            dataUrl: mp4Res.dataUrl,
            width: renderW,
            height: renderH,
            latencyMs: Date.now() - startedAt,
            createdAt: new Date().toLocaleTimeString(),
          },
          true
        );
      } else {
        const webmDataUrl = await renderStoryboardToWebm({
          title: prepared.title,
          scenes: prepared.scenes,
          width: renderW,
          height: renderH,
          secondsPerScene: isBeatReels ? 2 : secondsPerScene,
          fps: videoFps,
          transition: activeTransition,
          colorGrade: videoColorGrade,
          captionPosition: videoCaptionPos,
          audioTrack: activeAudio,
          onProgress: (pct, label) => {
            setVideoProgress(pct);
            setVideoStatus(label);
          },
        });

        const videoItem: GeneratedMediaItem = {
          id: `vid-${Date.now()}`,
          kind: 'video',
          prompt,
          provider: `ai-motion-${videoEngine}`,
          model: prepared.model,
          filename: `media/${slug}-${Date.now().toString().slice(-4)}.webm`,
          dataUrl: webmDataUrl,
          width: renderW,
          height: renderH,
          latencyMs: Date.now() - startedAt,
          createdAt: new Date().toLocaleTimeString(),
        };

        addMediaItem(videoItem, true);
      }
    } catch (err) {
      setVideoError(err instanceof Error ? err.message : 'Video generation failed.');
    } finally {
      setGeneratingVideo(false);
    }
  };

  const handleAnimatePhotoToVideo = async (item: GeneratedMediaItem) => {
    if (generatingVideo) return;
    setMode('video');
    setVideoPrompt(item.prompt);
    setGeneratingVideo(true);
    setVideoError(null);
    setVideoProgress(30);
    setVideoStatus('Animating photo into 6s Ken Burns WebM motion clip...');
    const startedAt = Date.now();
    try {
      const scenes: Array<StoryboardScene & { imageDataUrl: string }> = [
        {
          caption: item.prompt.slice(0, 68),
          imagePrompt: item.prompt,
          motion: 'zoom-in',
          durationSec: 3,
          imageDataUrl: item.dataUrl,
        },
        {
          caption: 'OmniRoute Motion Camera Sweep',
          imagePrompt: item.prompt,
          motion: 'pan-right',
          durationSec: 3,
          imageDataUrl: item.dataUrl,
        },
      ];
      setVideoScenes(scenes);
      const webmDataUrl = await renderStoryboardToWebm({
        title: item.prompt.slice(0, 42),
        scenes,
        width: 854,
        height: 480,
        secondsPerScene: 3,
        fps: videoFps,
        transition: videoTransition,
        colorGrade: videoColorGrade,
        captionPosition: videoCaptionPos,
        audioTrack: videoAudioTrack,
        onProgress: (pct, label) => {
          setVideoProgress(pct);
          setVideoStatus(label);
        },
      });
      const base = item.filename.replace(/\.[^.]+$/, '');
      const animItem: GeneratedMediaItem = {
        id: `vid-anim-${Date.now()}`,
        kind: 'video',
        prompt: `Animated: ${item.prompt}`,
        provider: 'photo-to-video',
        model: 'Canvas Ken Burns WebM Engine',
        filename: `${base}-motion.webm`,
        dataUrl: webmDataUrl,
        width: 854,
        height: 480,
        latencyMs: Date.now() - startedAt,
        createdAt: new Date().toLocaleTimeString(),
      };
      addMediaItem(animItem, true);
    } catch (err) {
      setVideoError(err instanceof Error ? err.message : 'Photo animation failed.');
    } finally {
      setGeneratingVideo(false);
    }
  };

  const handleStitchSelectedToVideo = async () => {
    const selectedItems = gallery.filter(
      (g) => (g.kind === 'photo' || g.kind === 'svg') && selectedForReel.includes(g.id)
    );
    if (selectedItems.length < 2 || generatingVideo) return;
    setMode('video');
    setGeneratingVideo(true);
    setVideoError(null);
    setVideoProgress(25);
    setVideoStatus(`Stitching ${selectedItems.length} selected frames into ${videoFps}fps .webm reel...`);
    const startedAt = Date.now();
    const motions: SceneMotion[] = ['zoom-in', 'pan-right', 'zoom-out', 'pan-left', 'zoom-punch'];

    try {
      const scenes = selectedItems.map((it, idx) => ({
        caption: it.prompt.slice(0, 66),
        imagePrompt: it.prompt,
        motion: motions[idx % motions.length],
        durationSec: secondsPerScene,
        imageDataUrl: it.dataUrl,
      }));
      setVideoScenes(scenes);
      const webmDataUrl = await renderStoryboardToWebm({
        title: `Story Reel (${selectedItems.length} scenes)`,
        scenes,
        width: 854,
        height: 480,
        secondsPerScene,
        fps: videoFps,
        transition: videoTransition,
        colorGrade: videoColorGrade,
        captionPosition: videoCaptionPos,
        audioTrack: videoAudioTrack,
        onProgress: (pct, label) => {
          setVideoProgress(pct);
          setVideoStatus(label);
        },
      });
      const reelItem: GeneratedMediaItem = {
        id: `vid-reel-${Date.now()}`,
        kind: 'video',
        prompt: `Stitched ${selectedItems.length}-Scene Reel: ${selectedItems[0].prompt.slice(0, 48)}`,
        provider: 'gallery-reel-stitcher',
        model: `Canvas Multi-Scene WebM (${videoTransition}${videoAudioTrack !== 'none' ? ` + ${videoAudioTrack}` : ''})`,
        filename: `media/story-reel-${Date.now().toString().slice(-4)}.webm`,
        dataUrl: webmDataUrl,
        width: 854,
        height: 480,
        latencyMs: Date.now() - startedAt,
        createdAt: new Date().toLocaleTimeString(),
      };
      addMediaItem(reelItem, true);
      setSelectedForReel([]);
    } catch (err) {
      setVideoError(err instanceof Error ? err.message : 'Story reel stitching failed.');
    } finally {
      setGeneratingVideo(false);
    }
  };

  const handleLoadGalleryToTimeline = () => {
    if (galleryImages.length === 0) {
      setVideoError('Generate or upload at least 1 photo first to load into the timeline.');
      return;
    }
    setVideoError(null);
    const motions: SceneMotion[] = ['zoom-in', 'pan-right', 'zoom-out', 'pan-left', 'zoom-punch'];
    setVideoScenes(
      galleryImages.slice(0, 8).map((it, idx) => ({
        caption: it.prompt.slice(0, 68),
        imagePrompt: it.prompt,
        motion: motions[idx % motions.length],
        durationSec: secondsPerScene,
        imageDataUrl: it.dataUrl,
      }))
    );
    setVideoStatus(`Loaded ${Math.min(8, galleryImages.length)} gallery photos into editable timeline.`);
  };

  const handleSearchStock = async (
    queryOverride?: string,
    typeOverride?: 'video' | 'photo',
    sourceOverride?: StockSourceFilter
  ) => {
    const q = (queryOverride ?? stockQuery).trim();
    const t = typeOverride ?? stockType;
    const src = sourceOverride ?? stockSource;
    if (!q || stockLoading) return;
    setStockLoading(true);
    setStockError(null);
    try {
      const res = await fetch(
        `/api/omniroute/media/stock?q=${encodeURIComponent(q)}&type=${encodeURIComponent(t)}&source=${encodeURIComponent(src)}&limit=10`
      );
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        items?: StockMediaItem[];
      };
      if (!res.ok) throw new Error(data.error || `Stock API returned HTTP ${res.status}`);
      setStockItems(data.items ?? []);
    } catch (err) {
      setStockError(err instanceof Error ? err.message : 'Stock search failed.');
    } finally {
      setStockLoading(false);
    }
  };

  const handleImportStockPhotoToGallery = async (item: StockMediaItem) => {
    if (stockImportingId) return;
    setStockImportingId(item.id);
    setStockError(null);
    try {
      const res = await fetch(
        `/api/omniroute/media/proxy-image?url=${encodeURIComponent(item.url)}`
      );
      if (!res.ok) throw new Error(`Proxy returned HTTP ${res.status}`);
      const dataUrl = await blobToDataUrl(await res.blob());
      const slug =
        item.title
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 32) || 'stock-photo';
      const newItem: GeneratedMediaItem = {
        id: `stock-${Date.now()}`,
        kind: 'photo',
        prompt: item.title,
        provider: item.source.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        model: `${item.source} Open Media`,
        filename: `media/${slug}.jpg`,
        dataUrl,
        width: item.width || 1024,
        height: item.height || 576,
        latencyMs: 0,
        createdAt: new Date().toLocaleTimeString(),
      };
      addMediaItem(newItem, true);
    } catch (err) {
      setStockError(err instanceof Error ? err.message : 'Could not import stock image.');
    } finally {
      setStockImportingId(null);
    }
  };

  const handleUploadLocalMedia = async (file: File) => {
    if (file.size > 15 * 1024 * 1024) {
      setPhotoError('File exceeds 15MB browser upload limit.');
      return;
    }
    const dataUrl = await blobToDataUrl(file);
    const isVideo = file.type.startsWith('video/');
    const isSvg = file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg');
    const cleanName = `media/${file.name.replace(/[^a-zA-Z0-9._-]+/g, '-')}`;
    onSaveToWorkspace(cleanName, isSvg ? await file.text() : dataUrl);
    addMediaItem(
      {
        id: `upload-${Date.now()}`,
        kind: isVideo ? 'video' : isSvg ? 'svg' : 'photo',
        prompt: `Uploaded: ${file.name}`,
        provider: 'local-upload',
        model: file.type || 'local',
        filename: cleanName,
        dataUrl,
        width: 0,
        height: 0,
        latencyMs: 0,
        createdAt: new Date().toLocaleTimeString(),
      },
      false
    );
  };

  const moveTimelineScene = (idx: number, dir: -1 | 1) => {
    const nextIdx = idx + dir;
    setVideoScenes((prev) => {
      if (nextIdx < 0 || nextIdx >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, moved);
      return copy;
    });
  };

  return (
    <div className="space-y-5">
      {/* Mode Switcher & Studio Controls */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Clapperboard className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              OmniRoute Creative Photo &amp; Video Studio
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              6 Photo APIs · Shader FX · Multi-Layer Studio · Chroma Matte · Video Timeline (MP4/WebM/GIF) · Video FX Lab · GitHub Explorer
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
              {(
                [
                  ['photo', 'AI Photo & SVG', ImageIcon],
                  ['poster', 'Poster Maker', Type],
                  ['remix', 'Photo Remix & FX', SlidersHorizontal],
                  ['layers', 'Layer Studio', Layers],
                  ['matte', 'Chroma Matte', Scissors],
                  ['video', 'Video & Timeline', Film],
                  ['video-fx', 'Video FX & GIF', Wand2],
                  ['visualizer', 'Music Video', Music],
                  ['stock', 'HD Stock API', Search],
                  ['github', 'GitHub Tools', Code2],
                ] as const
              ).map(([id, label, Icon]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setMode(id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    mode === id
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => fileUploadRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg whitespace-nowrap"
            >
              <FilePlus className="w-3.5 h-3.5" />
              Upload Media
            </button>
            <input
              ref={fileUploadRef}
              type="file"
              accept="image/*,video/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleUploadLocalMedia(f);
                e.target.value = '';
              }}
            />
          </div>
        </div>

        {/* MODE 1: AI PHOTO & SVG GENERATOR */}
        {mode === 'photo' && (
          <div className="space-y-3 pt-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">Presets:</span>
              {PHOTO_PRESETS.map((p, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setPhotoPrompt(p)}
                  className="px-2.5 py-1 text-[11px] text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 hover:border-blue-400 rounded-md truncate max-w-[240px]"
                >
                  {p.slice(0, 38)}...
                </button>
              ))}
              <span className="text-[11px] text-slate-500 dark:text-slate-400 ml-1">Lens:</span>
              {CAMERA_LENS_MODIFIERS.map((m) => (
                <button
                  key={m.label}
                  type="button"
                  onClick={() =>
                    setPhotoPrompt((prev) =>
                      prev.includes(m.suffix) ? prev : `${prev.trim().replace(/,$/, '')}, ${m.suffix}`
                    )
                  }
                  className="px-2 py-1 text-[11px] text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/70 hover:border-blue-400 rounded-md whitespace-nowrap"
                >
                  + {m.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
              <div className="lg:col-span-7">
                <textarea
                  rows={2}
                  value={photoPrompt}
                  onChange={(e) => setPhotoPrompt(e.target.value)}
                  placeholder="Describe any photo, product shot, landscape, or vector SVG graphic..."
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500 resize-none"
                />
              </div>

              <div className="lg:col-span-5 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 gap-2">
                <select
                  value={photoProvider}
                  onChange={(e) => setPhotoProvider(e.target.value as PhotoProvider)}
                  className="px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                >
                  <option value="ai-svg">Unlimited AI Vector SVG (Free)</option>
                  <option value="real-stock-photo">Real HD Open-License Photo (NASA/Wiki/Archive)</option>
                  <option value="pollinations-sana">Pollinations SANA (+SVG Failover)</option>
                  <option value="pollinations-flux">Pollinations Flux (+SVG Failover)</option>
                  <option value="pollinations-turbo">Pollinations SDXL Turbo (+SVG Failover)</option>
                  <option value="pollinations-flux-realism">Pollinations Realism (+SVG Failover)</option>
                </select>

                <select
                  value={photoAspect}
                  onChange={(e) => setPhotoAspect(e.target.value as AspectKey)}
                  className="px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                >
                  {(Object.keys(ASPECT_MAP) as AspectKey[]).map((k) => (
                    <option key={k} value={k}>
                      {ASPECT_MAP[k].label}
                    </option>
                  ))}
                </select>

                <select
                  value={photoStyle}
                  onChange={(e) => setPhotoStyle(e.target.value)}
                  disabled={photoProvider === 'ai-svg' || photoProvider === 'real-stock-photo'}
                  className="px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 disabled:opacity-50"
                >
                  {PHOTO_STYLES.map((s) => (
                    <option key={s.label} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>

                <div className="flex items-center gap-1">
                  {([1, 2, 4] as const).map((cnt) => (
                    <button
                      key={cnt}
                      type="button"
                      onClick={() => setBatchCount(cnt)}
                      className={`flex-1 py-1.5 text-xs font-mono rounded-lg border ${
                        batchCount === cnt
                          ? 'bg-blue-50 dark:bg-blue-950/50 border-blue-400 text-blue-700 dark:text-blue-300 font-semibold'
                          : 'bg-slate-50 dark:bg-slate-950 border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {cnt}x
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              {photoError ? (
                <p className="text-xs text-red-600 dark:text-red-400">{photoError}</p>
              ) : (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Server-proxied free photo engine · Send generated photos directly into Poster Maker, Photo Remix, or Video Timeline
                </p>
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={enhancingPhoto || !photoPrompt.trim()}
                  onClick={() => void handleEnhancePrompt('photo')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 rounded-lg whitespace-nowrap"
                >
                  {enhancingPhoto ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-500" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5 text-blue-500" />
                  )}
                  AI Enhance
                </button>
                <button
                  type="button"
                  disabled={generatingPhoto || !photoPrompt.trim()}
                  onClick={() => void handleGeneratePhoto()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg whitespace-nowrap"
                >
                  {generatingPhoto ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Generating {batchCount} {photoProvider === 'ai-svg' ? 'SVG' : 'Photo'}...
                    </>
                  ) : (
                    <>
                      <Wand2 className="w-3.5 h-3.5" />
                      Generate {batchCount > 1 ? `${batchCount} Photos` : photoProvider === 'ai-svg' ? 'Vector SVG' : 'AI Photo'}
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* MODE 2: POSTER & THUMBNAIL MAKER */}
        {mode === 'poster' && (
          <PosterMakerPanel
            gallery={gallery}
            onAddMediaItem={addMediaItem}
            onAnimateToVideo={(item) => void handleAnimatePhotoToVideo(item)}
          />
        )}

        {/* MODE 3: PHOTO REMIX & PRO SHADER FX */}
        {mode === 'remix' && (
          <PhotoRemixPanel
            gallery={gallery}
            onAddMediaItem={addMediaItem}
            onAnimateToVideo={(item) => void handleAnimatePhotoToVideo(item)}
          />
        )}

        {/* MODE 3B: MULTI-LAYER CANVAS STUDIO */}
        {mode === 'layers' && (
          <LayerStudioPanel
            gallery={gallery}
            onAddMediaItem={addMediaItem}
            onAnimateToVideo={(item) => void handleAnimatePhotoToVideo(item)}
          />
        )}

        {/* MODE 3C: GREEN SCREEN CHROMA KEY & MATTE LAB */}
        {mode === 'matte' && (
          <MatteKeyingPanel
            gallery={gallery}
            onAddMediaItem={addMediaItem}
            onAnimateToVideo={(item) => void handleAnimatePhotoToVideo(item)}
          />
        )}

        {/* MODE 4: AI MOTION VIDEO & INTERACTIVE TIMELINE STUDIO */}
        {mode === 'video' && (
          <div className="space-y-3 pt-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">Video prompts:</span>
              {VIDEO_PRESETS.map((p, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setVideoPrompt(p)}
                  className="px-2.5 py-1 text-[11px] text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 hover:border-blue-400 rounded-md truncate max-w-[240px]"
                >
                  {p.slice(0, 40)}...
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
              <div className="lg:col-span-6">
                <textarea
                  rows={2}
                  value={videoPrompt}
                  onChange={(e) => setVideoPrompt(e.target.value)}
                  placeholder="Describe your video story — script AI scenes, customize the interactive timeline, or render a split comparison / beat reel..."
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500 resize-none"
                />
              </div>

              <div className="lg:col-span-6 grid grid-cols-2 sm:grid-cols-5 gap-2">
                <select
                  value={videoEngine}
                  onChange={(e) => setVideoEngine(e.target.value as VideoEngine)}
                  className="col-span-2 px-2 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                >
                  <option value="ai-vector-cinema">AI Vector Cinema (.webm Unlimited)</option>
                  <option value="hd-stock-cinema">HD Stock Photo Cinema (.webm Free)</option>
                  <option value="beat-reels">Beat-Sync Reels / Shorts (.webm)</option>
                  <option value="split-compare">Split-Screen Wipe Compare (.webm)</option>
                  <option value="kinetic-motion">Instant Kinetic Motion (.webm)</option>
                  <option value="sana-cinema">SANA Cinema (+SVG Failover)</option>
                  <option value="turbo-reel">SDXL Turbo Reel (+SVG Failover)</option>
                  <option value="flux-realism-film">Flux Realism Film (+SVG Failover)</option>
                </select>
                <select
                  value={videoStyle}
                  onChange={(e) => setVideoStyle(e.target.value)}
                  className="px-2 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                >
                  {VIDEO_STYLES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
                <select
                  value={videoAspect}
                  onChange={(e) => setVideoAspect(e.target.value as AspectKey)}
                  className="px-2 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                >
                  <option value="16:9">16:9 HD</option>
                  <option value="9:16">9:16 Reel</option>
                  <option value="1:1">1:1 Square</option>
                </select>
                <div className="grid grid-cols-2 gap-1">
                  <select
                    value={sceneCount}
                    onChange={(e) => setSceneCount(Number(e.target.value) as 3 | 4 | 6)}
                    className="px-1.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  >
                    <option value={3}>3 Sc</option>
                    <option value={4}>4 Sc</option>
                    <option value={6}>6 Sc</option>
                  </select>
                  <select
                    value={secondsPerScene}
                    onChange={(e) => setSecondsPerScene(Number(e.target.value) as 2 | 3 | 4)}
                    className="px-1.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  >
                    <option value={2}>2s/sc</option>
                    <option value={3}>3s/sc</option>
                    <option value={4}>4s/sc</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Rendering & Grading Controls */}
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                <Film className="w-3.5 h-3.5 text-blue-500" />
                Transition:
                <select
                  value={videoTransition}
                  onChange={(e) => setVideoTransition(e.target.value as VideoTransition)}
                  className="px-2 py-1 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                >
                  <option value="crossfade">Cinema Crossfade</option>
                  <option value="slide">Dynamic Slide</option>
                  <option value="zoom-dissolve">Zoom Dissolve</option>
                  <option value="wipe-reveal">Wipe Reveal</option>
                  <option value="beat-flash">Beat Flash Cut</option>
                </select>
              </label>

              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                <Music className="w-3.5 h-3.5 text-emerald-500" />
                Audio:
                <select
                  value={videoAudioTrack}
                  onChange={(e) => setVideoAudioTrack(e.target.value as AudioTrackType)}
                  className="px-2 py-1 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                >
                  <option value="ambient">Ambient Cinema Pad</option>
                  <option value="synthwave">Synthwave Bass &amp; Arp</option>
                  <option value="pulse">Cyber Pulse Synth</option>
                  <option value="lofi">Warm Lo-Fi Chord</option>
                  <option value="none">Silent Video Only</option>
                </select>
              </label>

              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                LUT Grade:
                <select
                  value={videoColorGrade}
                  onChange={(e) => setVideoColorGrade(e.target.value as PhotoFilterKey)}
                  className="px-2 py-1 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                >
                  {PHOTO_FILTERS.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                Captions:
                <select
                  value={videoCaptionPos}
                  onChange={(e) => setVideoCaptionPos(e.target.value as CaptionPosition)}
                  className="px-2 py-1 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                >
                  <option value="bottom">Lower Third</option>
                  <option value="center">Center Title</option>
                  <option value="top">Top Headline</option>
                  <option value="none">No Captions</option>
                </select>
              </label>

              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                FPS:
                <select
                  value={videoFps}
                  onChange={(e) => setVideoFps(Number(e.target.value) as 24 | 30)}
                  className="px-2 py-1 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                >
                  <option value={30}>30 fps</option>
                  <option value={24}>24 fps Cinema</option>
                </select>
              </label>

              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                Format:
                <select
                  value={videoExportFormat}
                  onChange={(e) =>
                    setVideoExportFormat(e.target.value as 'webm' | 'mp4' | 'gif')
                  }
                  className="px-2 py-1 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                >
                  <option value="webm">WebM Video (Audio)</option>
                  <option value="mp4">MP4 H.264 (Mediabunny)</option>
                  <option value="gif">Animated GIF (gifenc)</option>
                </select>
              </label>
            </div>

            {/* Split-Screen Wipe Comparison Controls */}
            {videoEngine === 'split-compare' && (
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Split-Screen Wipe Comparison Setup (Before vs After)
                  </span>
                  <select
                    value={splitDuration}
                    onChange={(e) => setSplitDuration(Number(e.target.value) as 4 | 6 | 8)}
                    className="px-2 py-1 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
                  >
                    <option value={4}>4s Sweep</option>
                    <option value={6}>6s Sweep</option>
                    <option value={8}>8s Sweep</option>
                  </select>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span>Frame A (Left)</span>
                      <button
                        type="button"
                        onClick={() => splitLeftInputRef.current?.click()}
                        className="text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1"
                      >
                        <Upload className="w-3 h-3" />
                        Upload A
                      </button>
                      <input
                        ref={splitLeftInputRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) {
                            void blobToDataUrl(f).then((u) => {
                              setSplitLeftUpload(u);
                              setSplitLeftId('uploaded-a');
                            });
                          }
                          e.target.value = '';
                        }}
                      />
                    </div>
                    <select
                      value={splitLeftId}
                      onChange={(e) => setSplitLeftId(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
                    >
                      <option value="uploaded-a">
                        {splitLeftUpload ? 'Uploaded Frame A' : 'Upload or pick Gallery frame...'}
                      </option>
                      {galleryImages.map((g) => (
                        <option key={g.id} value={g.id}>
                          Gallery: {g.prompt.slice(0, 42)}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={splitLeftLabel}
                      onChange={(e) => setSplitLeftLabel(e.target.value)}
                      placeholder="Left label..."
                      className="w-full px-2.5 py-1 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span>Frame B (Right)</span>
                      <button
                        type="button"
                        onClick={() => splitRightInputRef.current?.click()}
                        className="text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1"
                      >
                        <Upload className="w-3 h-3" />
                        Upload B
                      </button>
                      <input
                        ref={splitRightInputRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) {
                            void blobToDataUrl(f).then((u) => {
                              setSplitRightUpload(u);
                              setSplitRightId('uploaded-b');
                            });
                          }
                          e.target.value = '';
                        }}
                      />
                    </div>
                    <select
                      value={splitRightId}
                      onChange={(e) => setSplitRightId(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
                    >
                      <option value="uploaded-b">
                        {splitRightUpload ? 'Uploaded Frame B' : 'Upload or pick Gallery frame...'}
                      </option>
                      {galleryImages.map((g) => (
                        <option key={g.id} value={g.id}>
                          Gallery: {g.prompt.slice(0, 42)}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={splitRightLabel}
                      onChange={(e) => setSplitRightLabel(e.target.value)}
                      placeholder="Right label..."
                      className="w-full px-2.5 py-1 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Progress Bar */}
            {(generatingVideo || (videoProgress > 0 && videoProgress < 100)) && (
              <div className="space-y-2 p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-700 dark:text-slate-200 flex items-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-500" />
                    {videoStatus}
                  </span>
                  <span className="font-mono text-blue-600 dark:text-blue-400 tabular-nums">
                    {videoProgress}%
                  </span>
                </div>
                <div className="w-full h-1.5 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-blue-600 transition-all duration-300"
                    style={{ width: `${videoProgress}%` }}
                  />
                </div>
              </div>
            )}

            {/* Interactive Timeline Scene Editor */}
            {videoScenes.length > 0 && videoEngine !== 'split-compare' && videoEngine !== 'kinetic-motion' && (
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-slate-900 dark:text-white">
                      Interactive Timeline Scene Editor ({videoScenes.length} scenes)
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Edit captions, camera motions, per-scene durations, reorder shots, or upload custom frames before rendering.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {galleryImages[0] && (
                      <button
                        type="button"
                        onClick={() =>
                          setVideoScenes((prev) => [
                            ...prev,
                            {
                              caption: galleryImages[0].prompt.slice(0, 64),
                              imagePrompt: galleryImages[0].prompt,
                              motion: 'zoom-in',
                              durationSec: secondsPerScene,
                              imageDataUrl: galleryImages[0].dataUrl,
                            },
                          ])
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:border-blue-400 rounded-md whitespace-nowrap"
                      >
                        <Plus className="w-3 h-3" />
                        Add Scene
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={generatingVideo}
                      onClick={() => void handleRenderEditedTimeline()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-md whitespace-nowrap"
                    >
                      <Play className="w-3 h-3" />
                      Render Edited Timeline (.{videoExportFormat})
                    </button>
                  </div>
                </div>

                <input
                  ref={sceneFileInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    const targetIdx = sceneSwapIndex;
                    if (f && targetIdx !== null) {
                      void blobToDataUrl(f).then((u) => {
                        setVideoScenes((prev) =>
                          prev.map((sc, i) => (i === targetIdx ? { ...sc, imageDataUrl: u } : sc))
                        );
                      });
                    }
                    e.target.value = '';
                  }}
                />

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {videoScenes.map((sc, idx) => (
                    <div
                      key={idx}
                      className="flex gap-2.5 p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 items-start"
                    >
                      <div className="w-24 aspect-video rounded bg-slate-950 overflow-hidden shrink-0 relative group">
                        {sc.imageDataUrl ? (
                          <img
                            src={sc.imageDataUrl}
                            alt={sc.caption}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center">
                            <Loader2 className="w-4 h-4 text-slate-500 animate-spin" />
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setSceneSwapIndex(idx);
                            sceneFileInputRef.current?.click();
                          }}
                          title="Replace frame image"
                          className="absolute inset-0 bg-slate-950/65 text-white text-[10px] font-medium opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-1"
                        >
                          <Upload className="w-3 h-3" />
                          Swap
                        </button>
                      </div>

                      <div className="flex-1 min-w-0 space-y-1.5">
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[10px] font-mono text-slate-400">
                            SCENE {idx + 1}
                          </span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => moveTimelineScene(idx, -1)}
                              className="p-0.5 text-slate-500 hover:text-slate-900 dark:hover:text-white disabled:opacity-30"
                              title="Move up"
                            >
                              <ArrowUp className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === videoScenes.length - 1}
                              onClick={() => moveTimelineScene(idx, 1)}
                              className="p-0.5 text-slate-500 hover:text-slate-900 dark:hover:text-white disabled:opacity-30"
                              title="Move down"
                            >
                              <ArrowDown className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              disabled={videoScenes.length <= 1}
                              onClick={() =>
                                setVideoScenes((prev) => prev.filter((_, i) => i !== idx))
                              }
                              className="p-0.5 text-slate-500 hover:text-red-500 disabled:opacity-30"
                              title="Remove scene"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>

                        <input
                          type="text"
                          value={sc.caption}
                          onChange={(e) =>
                            setVideoScenes((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, caption: e.target.value } : item
                              )
                            )
                          }
                          className="w-full px-2 py-1 text-[11px] bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
                        />

                        <div className="flex items-center gap-1.5">
                          <select
                            value={sc.motion}
                            onChange={(e) =>
                              setVideoScenes((prev) =>
                                prev.map((item, i) =>
                                  i === idx
                                    ? { ...item, motion: e.target.value as SceneMotion }
                                    : item
                                )
                              )
                            }
                            className="flex-1 px-1.5 py-0.5 text-[10px] bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
                          >
                            {MOTION_OPTIONS.map((m) => (
                              <option key={m.value} value={m.value}>
                                {m.label}
                              </option>
                            ))}
                          </select>
                          <select
                            value={sc.durationSec ?? secondsPerScene}
                            onChange={(e) =>
                              setVideoScenes((prev) =>
                                prev.map((item, i) =>
                                  i === idx
                                    ? { ...item, durationSec: Number(e.target.value) }
                                    : item
                                )
                              )
                            }
                            className="px-1.5 py-0.5 text-[10px] font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
                          >
                            {[1, 2, 3, 4, 5, 6].map((sec) => (
                              <option key={sec} value={sec}>
                                {sec}s
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              {videoError ? (
                <p className="text-xs text-red-600 dark:text-red-400">{videoError}</p>
              ) : (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {videoStatus ||
                    'Render directly or draft an editable multi-scene timeline with LUT grading, FPS, transitions & WebAudio'}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={enhancingVideo || generatingVideo || !videoPrompt.trim()}
                  onClick={() => void handleEnhancePrompt('video')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 rounded-lg whitespace-nowrap"
                >
                  {enhancingVideo ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-500" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5 text-blue-500" />
                  )}
                  AI Enhance
                </button>
                {videoEngine !== 'split-compare' && videoEngine !== 'kinetic-motion' && (
                  <>
                    <button
                      type="button"
                      disabled={generatingVideo || !videoPrompt.trim()}
                      onClick={() => void handleDraftEditableTimeline()}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 rounded-lg whitespace-nowrap"
                    >
                      <Layers className="w-3.5 h-3.5 text-emerald-500" />
                      Draft Editable Timeline
                    </button>
                    {galleryImages.length > 0 && (
                      <button
                        type="button"
                        disabled={generatingVideo}
                        onClick={handleLoadGalleryToTimeline}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 rounded-lg whitespace-nowrap"
                      >
                        <ImageIcon className="w-3.5 h-3.5 text-blue-500" />
                        Load Gallery ({galleryImages.length})
                      </button>
                    )}
                  </>
                )}
                <button
                  type="button"
                  disabled={
                    generatingVideo ||
                    (videoEngine !== 'split-compare' && !videoPrompt.trim())
                  }
                  onClick={() => void handleGenerateVideo()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg whitespace-nowrap"
                >
                  {generatingVideo ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Rendering Video...
                    </>
                  ) : (
                    <>
                      <Play className="w-3.5 h-3.5" />
                      {videoEngine === 'split-compare'
                        ? 'Render Split Compare (.webm)'
                        : `Generate AI Video (.${videoExportFormat})`}
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* MODE 4B: VIDEO FX LAB & GIF TRANSCODER */}
        {mode === 'video-fx' && (
          <VideoFxLabPanel gallery={gallery} onAddMediaItem={addMediaItem} />
        )}

        {/* MODE 5: MUSIC & AUDIO REACTIVE VIDEO VISUALIZER */}
        {mode === 'visualizer' && (
          <MusicVisualizerPanel gallery={gallery} onAddMediaItem={addMediaItem} />
        )}

        {/* MODE 7: LIVE GITHUB OPEN-SOURCE MEDIA TOOLS */}
        {mode === 'github' && (
          <GitHubMediaToolsPanel
            onLaunchStudioMode={(hint) => {
              const allowed: StudioMode[] = [
                'photo',
                'poster',
                'remix',
                'layers',
                'matte',
                'video',
                'video-fx',
                'visualizer',
                'stock',
                'github',
              ];
              setMode(
                allowed.includes(hint as StudioMode) ? (hint as StudioMode) : 'video'
              );
            }}
          />
        )}

        {/* MODE 6: LIVE OPEN-LICENSE HD STOCK VIDEO & PHOTO API */}
        {mode === 'stock' && (
          <div className="space-y-3 pt-1">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSearchStock();
              }}
              className="flex flex-wrap items-center gap-2"
            >
              <input
                type="text"
                value={stockQuery}
                onChange={(e) => setStockQuery(e.target.value)}
                placeholder="Search open-license HD videos or photos (e.g. ocean waves, space launch, city timelapse, nature)..."
                className="flex-1 min-w-[220px] px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
                <button
                  type="button"
                  onClick={() => {
                    setStockType('video');
                    void handleSearchStock(stockQuery, 'video');
                  }}
                  className={`px-2.5 py-1 text-xs rounded ${
                    stockType === 'video'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-medium'
                      : 'text-slate-500'
                  }`}
                >
                  Videos
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStockType('photo');
                    void handleSearchStock(stockQuery, 'photo', stockSource);
                  }}
                  className={`px-2.5 py-1 text-xs rounded ${
                    stockType === 'photo'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-medium'
                      : 'text-slate-500'
                  }`}
                >
                  Photos
                </button>
              </div>
              <select
                value={stockSource}
                onChange={(e) => {
                  const next = e.target.value as StockSourceFilter;
                  setStockSource(next);
                  void handleSearchStock(stockQuery, stockType, next);
                }}
                className="px-2.5 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              >
                <option value="all">All Free APIs</option>
                <option value="nasa">NASA Open Media</option>
                <option value="wikimedia">Wikimedia Commons</option>
                <option value="archive">Internet Archive</option>
              </select>
              <button
                type="submit"
                disabled={stockLoading || !stockQuery.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg whitespace-nowrap"
              >
                {stockLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                Search Live API
              </button>
            </form>

            {stockError && <p className="text-xs text-red-600 dark:text-red-400">{stockError}</p>}

            {stockItems.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3 pt-1">
                {stockItems.map((item) => {
                  const isVid = item.mime.startsWith('video/');
                  const safeFilename = `media/${item.title.replace(/[^a-zA-Z0-9._-]+/g, '-').slice(0, 48)}`;
                  const saved = Boolean(workspaceFiles[safeFilename]);
                  const importing = stockImportingId === item.id;
                  return (
                    <div
                      key={item.id}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 overflow-hidden flex flex-col"
                    >
                      <div className="aspect-video bg-black flex items-center justify-center overflow-hidden">
                        {isVid ? (
                          <video
                            src={item.url}
                            controls
                            playsInline
                            preload="metadata"
                            className="w-full h-full object-contain"
                          />
                        ) : (
                          <img
                            src={item.thumbUrl}
                            alt={item.title}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        )}
                      </div>
                      <div className="p-3 space-y-2 flex-1 flex flex-col justify-between">
                        <div>
                          <p className="text-xs font-medium text-slate-900 dark:text-white truncate" title={item.title}>
                            {item.title}
                          </p>
                          <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400 tabular-nums truncate">
                            {item.source} · {item.mime}
                            {item.sizeBytes > 0 ? ` · ${(item.sizeBytes / (1024 * 1024)).toFixed(1)} MB` : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              onSaveToWorkspace(safeFilename, item.url);
                              onOpenInPreviewer(safeFilename);
                            }}
                            className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 rounded whitespace-nowrap"
                          >
                            <FilePlus className="w-3 h-3" />
                            {saved ? 'Preview' : 'Save & Preview'}
                          </button>
                          {!isVid && (
                            <button
                              type="button"
                              disabled={importing}
                              onClick={() => void handleImportStockPhotoToGallery(item)}
                              title="Import into Studio Gallery for Poster Maker, Photo Remix & Video Timeline"
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 rounded whitespace-nowrap"
                            >
                              {importing ? <Loader2 className="w-3 h-3 animate-spin" /> : <Plus className="w-3 h-3" />}
                              Studio
                            </button>
                          )}
                          <a
                            href={item.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="p-1.5 text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded hover:border-blue-400"
                            title="Open raw media"
                          >
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Generated Media Gallery (Photos, Posters, Remixes, SVGs, WebM Videos) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
              Generated Photos, Posters, Vectors &amp; Videos ({gallery.length})
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {selectedForReel.length >= 2 && (
              <button
                type="button"
                disabled={generatingVideo}
                onClick={() => void handleStitchSelectedToVideo()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg whitespace-nowrap"
              >
                <Film className="w-3.5 h-3.5" />
                Stitch {selectedForReel.length} Photos to Video (.webm)
              </button>
            )}
            {gallery.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setGallery([]);
                  setSelectedForReel([]);
                }}
                className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-red-500"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Clear Gallery
              </button>
            )}
          </div>
        </div>

        {gallery.length === 0 ? (
          <div className="py-12 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-xl space-y-2">
            <Sparkles className="w-7 h-7 mx-auto text-slate-400" />
            <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Your generated AI photos, posters, remixed images, and WebM videos appear here
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Switch between AI Photo, Poster Maker, Photo Remix, Video Timeline, Music Video, or HD Stock API above.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {gallery.map((item) => {
              const saved = Boolean(workspaceFiles[item.filename]);
              const isPhotoOrSvg = item.kind === 'photo' || item.kind === 'svg';
              const isSelectedReel = selectedForReel.includes(item.id);
              const filterId = itemFilters[item.id] ?? 'none';
              const filterCss = PHOTO_FILTERS.find((f) => f.id === filterId)?.css ?? 'none';
              const filterOpen = openFilterId === item.id;
              return (
                <div
                  key={item.id}
                  className={`rounded-xl border overflow-hidden flex flex-col bg-slate-50 dark:bg-slate-950 ${
                    isSelectedReel
                      ? 'border-blue-500 dark:border-blue-600'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div className="aspect-video bg-slate-950 flex items-center justify-center overflow-hidden relative">
                    {item.kind === 'video' ? (
                      <video
                        src={item.dataUrl}
                        controls
                        playsInline
                        loop
                        className="w-full h-full object-contain"
                      />
                    ) : (
                      <img
                        src={item.dataUrl}
                        alt={item.prompt}
                        referrerPolicy="no-referrer"
                        style={filterCss !== 'none' ? { filter: filterCss } : undefined}
                        className="w-full h-full object-contain transition-all"
                      />
                    )}
                    {isPhotoOrSvg && (
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedForReel((prev) =>
                            prev.includes(item.id)
                              ? prev.filter((x) => x !== item.id)
                              : [...prev, item.id]
                          )
                        }
                        title="Select frame to stitch into multi-photo WebM video reel"
                        className="absolute top-2 left-2 p-1 rounded bg-slate-950/80 text-white hover:bg-blue-600 transition-colors"
                      >
                        {isSelectedReel ? (
                          <CheckSquare className="w-3.5 h-3.5 text-blue-300" />
                        ) : (
                          <Square className="w-3.5 h-3.5 text-slate-300" />
                        )}
                      </button>
                    )}
                  </div>
                  <div className="p-3 space-y-2.5 flex-1 flex flex-col justify-between">
                    <div className="space-y-1">
                      <p className="text-xs font-medium text-slate-900 dark:text-white line-clamp-2">
                        {item.prompt}
                      </p>
                      <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400 tabular-nums truncate">
                        {item.model} · {item.width > 0 ? `${item.width}x${item.height} · ` : ''}
                        {item.latencyMs > 0 ? `${(item.latencyMs / 1000).toFixed(1)}s · ` : ''}
                        {item.createdAt}
                      </p>
                    </div>

                    {isPhotoOrSvg && filterOpen && (
                      <div className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
                        <div className="flex flex-wrap gap-1">
                          {PHOTO_FILTERS.map((f) => (
                            <button
                              key={f.id}
                              type="button"
                              onClick={() =>
                                setItemFilters((prev) => ({ ...prev, [item.id]: f.id }))
                              }
                              className={`px-2 py-0.5 text-[10px] rounded border ${
                                filterId === f.id
                                  ? 'bg-blue-600 text-white border-blue-600'
                                  : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                              }`}
                            >
                              {f.label}
                            </button>
                          ))}
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {(
                            [
                              ['image/png', 'png', 'Export PNG'],
                              ['image/jpeg', 'jpg', 'Export JPG'],
                              ['image/webp', 'webp', 'Export WebP'],
                            ] as const
                          ).map(([mime, ext, label]) => (
                            <button
                              key={ext}
                              type="button"
                              onClick={() => {
                                void exportFilteredImage(item.dataUrl, filterCss, mime).then(
                                  (outUrl) =>
                                    downloadSingleFile(
                                      item.filename.replace(/\.[^.]+$/, `.${ext}`),
                                      outUrl
                                    )
                                );
                              }}
                              className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 rounded"
                            >
                              <Download className="w-2.5 h-2.5" />
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          onSaveToWorkspace(
                            item.filename,
                            item.kind === 'svg' && item.rawText ? item.rawText : item.dataUrl
                          );
                          onOpenInPreviewer(item.filename);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 hover:border-emerald-400 rounded whitespace-nowrap"
                      >
                        <FilePlus className="w-3 h-3" />
                        {saved ? 'Open Preview' : 'Save & Preview'}
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          downloadSingleFile(
                            item.filename,
                            item.kind === 'svg' && item.rawText ? item.rawText : item.dataUrl
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 hover:border-blue-400 rounded whitespace-nowrap"
                      >
                        <Download className="w-3 h-3" />
                        Download
                      </button>

                      {isPhotoOrSvg && (
                        <>
                          <button
                            type="button"
                            disabled={generatingVideo}
                            onClick={() => void handleAnimatePhotoToVideo(item)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-blue-400 rounded whitespace-nowrap"
                          >
                            <Film className="w-3 h-3" />
                            To Video
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              setOpenFilterId((curr) => (curr === item.id ? null : item.id))
                            }
                            className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium border rounded whitespace-nowrap ${
                              filterOpen || filterId !== 'none'
                                ? 'bg-blue-50 dark:bg-blue-950/50 border-blue-400 text-blue-700 dark:text-blue-300'
                                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-blue-400'
                            }`}
                          >
                            <SlidersHorizontal className="w-3 h-3" />
                            Filter
                          </button>
                        </>
                      )}

                      {item.kind === 'svg' && !filterOpen && (
                        <button
                          type="button"
                          onClick={() => {
                            void svgToPngDataUrl(item.dataUrl).then((pngUrl) =>
                              downloadSingleFile(item.filename.replace(/\.svg$/i, '.png'), pngUrl)
                            );
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-blue-400 rounded whitespace-nowrap"
                        >
                          <Download className="w-3 h-3" />
                          PNG
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(
                            item.kind === 'svg' && item.rawText ? item.rawText : item.dataUrl
                          );
                          setCopiedId(item.id);
                          setTimeout(() => setCopiedId(null), 1400);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-blue-400 rounded whitespace-nowrap"
                      >
                        {copiedId === item.id ? (
                          <Check className="w-3 h-3 text-emerald-500" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        {copiedId === item.id ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
