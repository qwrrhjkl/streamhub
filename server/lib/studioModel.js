const crypto = require('node:crypto');

const MAX_SCENE_WATERMARKS = 20;
const STREAM_URL_PATTERN = /^(?:rtmps?|srt|https?):\/\//i;

function validationError(message) {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function clone(value, fallback) {
  if (value === undefined) return fallback;
  return JSON.parse(JSON.stringify(value));
}

function normalizeOpacity(item) {
  if (item.opacity == null) return {};
  const value = Number(item.opacity);
  if (!Number.isFinite(value) || value < 0 || value > 100) throw validationError('不透明度范围为 0 到 100');
  return { opacity: value };
}

function normalizeSceneSlides(value = {}) {
  const images = normalizeWatermarks(value.images);
  const slides = require('./slideshowCache').validateSlideshow({transitionMs:0,...value, images});
  if (value.crop) slides.crop = clone(value.crop,{});
  if (value.layout) slides.layout = clone(value.layout,{});
  return { ...slides, ...normalizeOpacity(value) };
}

function normalizeWatermarks(value) {
  const watermarks = Array.isArray(value) ? value : [];
  if (watermarks.length > MAX_SCENE_WATERMARKS) {
    throw validationError(`Scene watermarks cannot exceed ${MAX_SCENE_WATERMARKS} layers`);
  }
  return watermarks.map(item => {
    if (!isPlainObject(item) || !String(item.path || '').trim()) {
      throw validationError('Scene watermark requires a managed image path');
    }
    return { ...clone(item, {}), ...normalizeOpacity(item) };
  });
}

function normalizeSceneCapture(value) {
  const capture = isPlainObject(value) ? value : {};
  const backend = String(capture.backend || 'v4l2').trim().toLowerCase();
  if (backend === 'decklink') {
    const device = String(capture.device || '').trim();
    const formatCode = String(capture.formatCode || 'auto').trim();
    const rawFormat = String(capture.rawFormat || 'uyvy422').toLowerCase();
    const audioChannels = Number(capture.audioChannels ?? 2);
    if (!device) throw validationError('请选择 DeckLink 设备');
    if (!formatCode || !['auto', 'uyvy422', 'yuv422p10', 'argb', 'bgra', 'rgb10'].includes(rawFormat)
      || ![2, 8, 16].includes(audioChannels)) throw validationError('请检查 DeckLink 输入格式和音频声道');
    return { backend, device, formatCode, rawFormat, audioChannels };
  }
  const videoDevice = String(capture.videoDevice || '').trim();
  const audioDevice = String(capture.audioDevice || 'disabled').trim();
  const resolution = String(capture.resolution || '1920x1080');
  const fps = String(capture.fps || '59.94');
  if (backend !== 'v4l2' || !videoDevice || !/^\d+x\d+$/.test(resolution)
    || !Number.isFinite(Number(fps)) || Number(fps) <= 0) throw validationError('请检查视频设备、采集分辨率和帧率');
  return { backend, videoDevice, audioDevice, resolution, fps };
}

function normalizeScene(payload = {}, state = {}, existing = null) {
  if (!isPlainObject(payload)) throw validationError('Scene payload must be an object');
  const name = String(payload.name ?? (existing && existing.name) ?? '').trim();
  if (!name) throw validationError('Scene name is required');
  const sourceType = String(payload.sourceType ?? (existing && existing.sourceType) ?? 'playlist').toLowerCase();
  if (!['playlist', 'stream', 'room', 'capture', 'image'].includes(sourceType)) {
    throw validationError('请选择有效的场景视频源');
  }

  const normalized = {
    ...(existing ? clone(existing, {}) : {}),
    name,
    sourceType,
    loop: sourceType !== 'playlist' || (payload.loop ?? existing?.loop) !== false,
    roomId: '',
    capture: null,
    offsetMs: existing?.offsetMs ?? 0,
    gainDb: existing?.gainDb ?? 0,
    mute: (payload.mute ?? existing?.mute) === true,
    sourceLayout: payload.sourceLayout === undefined ? existing?.sourceLayout : payload.sourceLayout,
    slideshow: normalizeSceneSlides(payload.slideshow ?? existing?.slideshow),
    watermarks: normalizeWatermarks(payload.watermarks ?? (existing && existing.watermarks)),
  };

  if(sourceType==='image'){
    const image=payload.image??existing?.image;
    if(!/^wm-[a-f0-9]{8}$/i.test(image?.id))throw validationError('请选择图片');
    normalized.image={id:image.id,name:String(image.name||'图片'),url:'/api/watermarks/'+image.id};
    normalized.playlist=[];
    normalized.stream=null;
  } else if (sourceType === 'room' || sourceType === 'capture') {
    normalized.stream = null;
    normalized.playlist = [];
    if (sourceType === 'room') {
      normalized.roomId = String(payload.roomId ?? existing?.roomId ?? '').trim();
      if (!(state.rooms || []).some(room => room.id === normalized.roomId && room.enabled !== false)) {
        throw validationError('请选择有效且已启用的本地直播间');
      }
    } else {
      normalized.capture = normalizeSceneCapture(payload.capture ?? existing?.capture);
    }
  } else if (sourceType === 'playlist') {
    const playlist = clone(payload.playlist ?? (existing && existing.playlist), []);
    if (!Array.isArray(playlist) || !playlist.length) {
      throw validationError('Scene video playlist requires at least one item');
    }
    const known = new Set((state.mediaAssets || []).map(item => item.id));
    for (const mediaId of playlist) {
      if (!known.has(mediaId)) throw validationError(`Scene video asset not found: ${mediaId}`);
    }
    normalized.playlist = playlist.map(String);
    normalized.stream = null;
  } else {
    const input = payload.stream ?? (existing && existing.stream);
    const stream = isPlainObject(input) ? input : {};
    const url = String(stream.url || '').trim();
    if (!STREAM_URL_PATTERN.test(url)) throw validationError('Scene stream URL is invalid');
    let protocol;
    try {
      protocol = new URL(url).protocol.replace(':', '').toLowerCase();
    } catch {
      throw validationError('Scene stream URL is invalid');
    }
    normalized.stream = { protocol, url };
    normalized.playlist = [];
  }

  return normalized;
}

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (!isPlainObject(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, stableValue(value[key])]));
}

function taskWatermarkFingerprint(settings = {}) {
  const slideshow = isPlainObject(settings.slideshow) ? settings.slideshow : {};
  const overlays = {
    watermarks: clone(Array.isArray(settings.watermarks) ? settings.watermarks : [], []),
    slideshow: {
      images: clone(Array.isArray(slideshow.images) ? slideshow.images : [], []),
      intervalMs: slideshow.intervalMs,
      transitionMs: slideshow.transitionMs,
      ...(slideshow.opacity != null && slideshow.opacity !== 100 ? { opacity: slideshow.opacity } : {}),
    },
  };
  return crypto.createHash('sha256').update(JSON.stringify(stableValue(overlays))).digest('hex');
}

function effectiveSceneSettings(taskSettings = {}, scene = {}, asset = null, pipelineId = '') {
  const settings = clone(taskSettings, {});
  settings.audio = { ...settings.audio, mute: scene.mute === true, offsetMs: scene.offsetMs ?? 0, gainDb: scene.gainDb ?? 0 };
  if(scene.sourceLayout)settings.video={...settings.video,sourceLayout:scene.sourceLayout};
  const taskWatermarks = Array.isArray(settings.watermarks) ? settings.watermarks : [];
  const sceneWatermarks = Array.isArray(scene.watermarks) ? clone(scene.watermarks, []) : [];
  const matchingRecording = Boolean(
    asset &&
    asset.sourcePipelineId === pipelineId &&
    asset.watermarkFingerprint &&
    asset.watermarkFingerprint === taskWatermarkFingerprint(taskSettings)
  );

  settings.watermarks = matchingRecording ? [] : [...sceneWatermarks, ...clone(taskWatermarks, [])];
  if (scene.slideshow) settings.slideshow = normalizeSceneSlides(scene.slideshow);
  if (matchingRecording) {
    settings.watermark = null;
    settings.slideshow = { ...(isPlainObject(settings.slideshow) ? settings.slideshow : {}), images: [] };
  }
  return settings;
}

module.exports = {
  MAX_SCENE_WATERMARKS,
  effectiveSceneSettings,
  normalizeScene,
  taskWatermarkFingerprint,
};
