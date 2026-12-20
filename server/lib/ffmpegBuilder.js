const crypto = require('node:crypto');
const { resolveEncodingPlan } = require('./encodingPlan');

const DEFAULT_SETTINGS = {
  live: {
    videoEncoder: 'auto',
    audioEncoder: 'aac',
    rateControl: 'cbr',
    bitrateKbps: 8000,
    maxBitrateKbps: 8000,
    bufferSizeKbps: 16000,
    crf: 23,
    keyframeSec: 2,
    preset: 'veryfast',
    tune: 'zerolatency',
    multipass: 'disabled',
    profile: 'high',
    level: 'auto',
    bFrames: 2,
    referenceFrames: 3,
    lookahead: false,
    adaptiveQuantization: true,
    aqStrength: 8,
    sceneDetection: true,
    pixelFormat: 'yuv420p',
    colorRange: 'tv',
    repeatHeaders: true,
    customOptions: '',
    delayEnabled: false,
    delaySeconds: 20,
  },
  video: {
    outputResolution: '1920x1080',
    fps: '59.94',
  },
  audio: {
    sampleRate: '48000',
    channels: 'stereo',
    tracks: [{ bitrateKbps: 320 }],
  },
  watermark: null,
  watermarks: [],
  noSignalImage: null,
  slideshow: {
    images: [],
    intervalMs: 2000,
    transitionMs: 700,
    loop: true,
  },
};

const MAX_OVERLAY_IMAGES = 20;
const SHARED_RELAY_MPEGTS_OPTIONS = 'f=mpegts:mpegts_flags=+initial_discontinuity+resend_headers';

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function settingsValidationError(message) {
  const error = new Error(`Invalid FFmpeg configuration: ${message}`);
  error.statusCode = 400;
  return error;
}

function overlayValidationError(message) {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}

function normalizeOverlayLayout(value) {
  if (!isPlainObject(value)) return undefined;
  const x = value.x;
  const y = value.y;
  const width = value.width;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(width) || width <= 0) return undefined;
  return { x, y, width };
}

function normalizeAssetList(value, label) {
  const assets = (Array.isArray(value) ? value : []).filter(item => item && item.path);
  if (assets.length > MAX_OVERLAY_IMAGES) {
    throw overlayValidationError(`${label}最多添加 ${MAX_OVERLAY_IMAGES} 张图片`);
  }
  return assets.map(item => {
    const { layout: rawLayout, ...asset } = item;
    const layout = normalizeOverlayLayout(rawLayout);
    return {
      ...asset,
      path: String(item.path),
      ...(layout ? { layout } : {}),
    };
  });
}

function normalizeSlideshow(input) {
  const value = isPlainObject(input) ? input : {};
  const layout = normalizeOverlayLayout(value.layout);
  return {
    ...(value.crop ? {crop:value.crop}:{}),
    ...(value.opacity != null ? {opacity:value.opacity} : {}),
    images: normalizeAssetList(value.images, '幻灯片'),
    intervalMs: Number.isFinite(Number(value.intervalMs)) ? Number(value.intervalMs) : 2000,
    transitionMs: Number.isFinite(Number(value.transitionMs)) ? Number(value.transitionMs) : 700,
    loop: true,
    ...(layout ? { layout } : {}),
    ...(value.preparedPath ? { preparedPath: String(value.preparedPath) } : {}),
  };
}

function filterFrameRate(value) {
  const text = String(value || '').trim();
  if (!/^\d+(?:\.\d+)?(?:\/\d+(?:\.\d+)?)?$/.test(text)) return '59.94';
  const [numerator, denominator = '1'] = text.split('/');
  const rate = Number(numerator) / Number(denominator);
  return Number.isFinite(rate) && rate > 0 ? text : '59.94';
}

function formatFilterNumber(value) {
  return String(Number(Number(value).toFixed(10)));
}

function mergeSettings(input) {
  if (input != null && !isPlainObject(input)) {
    throw settingsValidationError('settings must be a plain object');
  }
  const settings = input || {};
  if (Object.prototype.hasOwnProperty.call(settings, 'live') && !isPlainObject(settings.live)) {
    throw settingsValidationError('settings.live must be a plain object');
  }
  const legacyWatermark = settings.watermark && settings.watermark.path
    ? { ...settings.watermark, path: String(settings.watermark.path) }
    : null;
  const watermarks = Array.isArray(settings.watermarks)
    ? normalizeAssetList(settings.watermarks, '静态水印')
    : normalizeAssetList(legacyWatermark ? [legacyWatermark] : [], '静态水印');
  const noSignalImage = isPlainObject(settings.noSignalImage) && String(settings.noSignalImage.path || '').trim()
    ? { ...settings.noSignalImage, path: String(settings.noSignalImage.path).trim() }
    : null;
  const liveInput = settings.live || {};
  const delayEnabled = liveInput.delayEnabled === true;
  const parsedDelaySeconds = Number(liveInput.delaySeconds ?? DEFAULT_SETTINGS.live.delaySeconds);
  const delaySeconds = Number.isInteger(parsedDelaySeconds) ? parsedDelaySeconds : DEFAULT_SETTINGS.live.delaySeconds;
  if (delayEnabled && (delaySeconds < 1 || delaySeconds > 600)) {
    throw settingsValidationError('直播延时必须在 1 至 600 秒之间');
  }
  return {
    live: {
      ...DEFAULT_SETTINGS.live,
      ...liveInput,
      delayEnabled,
      delaySeconds,
    },
    video: { ...DEFAULT_SETTINGS.video, ...(settings.video || {}) },
    audio: {
      ...DEFAULT_SETTINGS.audio,
      ...(settings.audio || {}),
      tracks: (
        Array.isArray(settings.audio && settings.audio.tracks) && settings.audio.tracks.length
          ? settings.audio.tracks
          : DEFAULT_SETTINGS.audio.tracks
      ).map(track => isPlainObject(track) ? { ...track } : track),
    },
    watermark: legacyWatermark,
    watermarks,
    noSignalImage,
    slideshow: normalizeSlideshow(settings.slideshow),
  };
}

function hashId(value) {
  const text = String(value || 'streamhub');
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash >>> 0;
}

function buildDestinationUrl(destination) {
  if (!destination) throw new Error('Destination is required');
  const protocol = String(destination.protocol || destination.type || '').toLowerCase();
  if (destination.url && String(destination.url).trim()) return normalizeDestinationTarget(protocol, String(destination.url).trim());
  const server = normalizeDestinationTarget(protocol, String(destination.server || '').trim());
  const streamKey = String(destination.streamKey || destination.secret || '').trim();
  if (!server || !streamKey) throw new Error('Destination requires url or server + streamKey');
  return `${server.replace(/\/+$/, '')}/${streamKey.replace(/^\/+/, '')}`;
}

function hasUrlScheme(value) {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(String(value || ''));
}

function normalizeDestinationTarget(protocol, value) {
  const text = String(value || '').trim();
  if (!text) return '';
  const type = String(protocol || '').toLowerCase();
  if ((type === 'rtmp' || type === 'rtmps') && !hasUrlScheme(text)) {
    return `${type}://${text.replace(/^\/+/, '')}`;
  }
  if (type === 'srt' && !hasUrlScheme(text)) {
    return `srt://${text.replace(/^\/+/, '')}`;
  }
  return text;
}

function buildInputArgs(source, { forProbe = false } = {}) {
  if (!source) throw new Error('Source is required');
  if(source.still && source.type==='file'){
    if(forProbe)return ['-i',source.path];
    return ['-re','-loop','1','-framerate','30','-i',source.path,'-re','-f','lavfi','-i','anullsrc=r=48000:cl=stereo'];
  }
  if (source.type === 'fallback') {
    const settings = mergeSettings(source.settings);
    const channels = settings.audio.channels === 'mono' ? 'mono' : 'stereo';
    if (source.captureHold) {
      return ['-f','h264','-framerate',filterFrameRate(settings.video.fps),'-i','pipe:0',
        '-re','-readrate_initial_burst','0.25','-f','lavfi','-i',
        `anullsrc=channel_layout=${channels}:sample_rate=${settings.audio.sampleRate || '48000'}`];
    }
    const imagePath = settings.noSignalImage && settings.noSignalImage.path;
    if (imagePath) {
      return [
        '-re', '-loop', '1', '-framerate', filterFrameRate(settings.video.fps), '-i', imagePath,
        '-re', '-f', 'lavfi', '-i', `anullsrc=channel_layout=${channels}:sample_rate=${settings.audio.sampleRate || '48000'}`,
      ];
    }
    return [
      '-re', '-f', 'lavfi', '-i', `color=c=black:s=${settings.video.outputResolution}:r=${filterFrameRate(settings.video.fps)}`,
      '-re', '-f', 'lavfi', '-i', `anullsrc=channel_layout=${channels}:sample_rate=${settings.audio.sampleRate || '48000'}`,
    ];
  }
  if (source.inputUrl) return ['-i', source.inputUrl];

  if (source.type === 'playlist') {
    const manifestPath = String(source.manifestPath || '').trim();
    if (!manifestPath) throw new Error('Playlist source requires a concat manifest');
    return [...(source.loop === false ? [] : ['-stream_loop', '-1']), '-re', ...(process.env.STREAMHUB_NVENC_ENABLED === '0' ? [] : ['-hwaccel', 'cuda']), '-f', 'concat', '-safe', '0', ...(source.resumeSec > 0 ? ['-ss',String(source.resumeSec)] : []), '-i', manifestPath];
  }

  if (source.type === 'capture') {
    const capture = source.capture || {};
    const backend = capture.backend || 'v4l2';
    if (backend === 'decklink') {
      const device = String(capture.device || '').trim();
      if (!device) throw new Error('DeckLink 设备名称不能为空');
      const formatCode = String(capture.formatCode || 'auto').trim();
      const rawFormat = String(capture.rawFormat || 'uyvy422').trim().toLowerCase();
      const allowedRawFormats = new Set(['auto', 'uyvy422', 'yuv422p10', 'argb', 'bgra', 'rgb10']);
      if (!allowedRawFormats.has(rawFormat)) throw new Error(`DeckLink 像素格式不受支持：${rawFormat}`);
      const audioChannels = Number(capture.audioChannels === undefined ? 2 : capture.audioChannels);
      if (![2, 8, 16].includes(audioChannels)) throw new Error(`DeckLink 音频声道数不受支持：${capture.audioChannels}`);
      const args = forProbe ? ['-f', 'decklink'] : ['-thread_queue_size', '1024', '-f', 'decklink'];
      if (formatCode && formatCode.toLowerCase() !== 'auto') args.push('-format_code', formatCode);
      if (rawFormat !== 'auto') args.push('-raw_format', rawFormat);
      if (!forProbe) args.push('-signal_loss_action', 'repeat');
      args.push('-channels', String(audioChannels), '-i', device);
      return args;
    }
    if (backend !== 'v4l2') throw new Error(`采集接口不受支持：${backend}`);
    const args = [
      '-thread_queue_size', '1024',
      '-f', 'v4l2',
      '-framerate', String(capture.fps || '59.94'),
      '-video_size', String(capture.resolution || '1920x1080'),
      '-i', String(capture.videoDevice || source.device || '/dev/video0'),
    ];
    if (capture.audioDevice && capture.audioDevice !== 'disabled') {
      args.push('-thread_queue_size', '1024', '-f', 'alsa', '-i', String(capture.audioDevice));
    }
    return args;
  }

  if (source.type === 'file') {
    const args = [];
    if (source.loop) args.push('-stream_loop', '-1');
    if (source.loop || source.resumeSec > 0) args.push('-re');
    if (source.resumeSec > 0) args.push('-ss', String(source.resumeSec));
    args.push('-i', String(source.path || source.url));
    return args;
  }

  const url = source.url || source.target || source.input;
  if (!url) throw new Error('Source url is required');
  // A silent RTMP peer must release the source so the fallback handler can run.
  if (/^rtmps?:\/\//i.test(String(url))) {
    return ['-rw_timeout', '5000000', '-i', String(url)];
  }
  return ['-i', String(url)];
}

function createFallbackSource(settings, { imagePrepared = false } = {}) {
  const merged = mergeSettings(settings);
  return {
    id: 'fallback-source',
    name: '输入信号不可用，黑屏静音回退',
    type: 'fallback',
    isFallback: true,
    fallbackKind: merged.noSignalImage ? 'custom' : 'black',
    fallbackImagePrepared: Boolean(merged.noSignalImage && imagePrepared),
    settings: merged,
  };
}

function roomPlaybackUrl(room, state = {}) {
  const port = Number(state.settings && state.settings.rtmpPort || 1935);
  return `rtmp://127.0.0.1:${port}/live/${room.streamName}`;
}

function resolvePipelineSource(pipeline, state = {}, options = {}) {
  if (!pipeline) throw new Error('Pipeline is required');
  const input = pipeline.input || null;

  if (input && input.type === 'room') {
    const room = (state.rooms || []).find(item => item.id === input.roomId);
    if (!room) throw new Error('本地直播间不存在');
    if (room.enabled === false) throw new Error('本地直播间已禁用');
    return {
      id: `room-source-${room.id}`,
      name: `本地直播间：${room.name}`,
      type: 'pull',
      url: roomPlaybackUrl(room, state),
      roomId: room.id,
      sharedRelay: true,
    };
  }

  if (input && input.type === 'url') {
    if (!input.url) throw new Error('URL 输入源需要填写地址');
    return {
      id: 'inline-url',
      name: input.name || 'URL 输入源',
      type: 'pull',
      url: input.url,
      sharedRelay: true,
    };
  }

  if (input && input.type === 'scene') {
    if (typeof options.resolveSceneSource !== 'function') {
      throw new Error('场景输入需要运行环境解析');
    }
    return options.resolveSceneSource(input.sceneId, state);
  }

  if (input && input.type === 'file') {
    const media = input.mediaId
      ? (state.mediaAssets || []).find(item => item.id === input.mediaId)
      : null;
    const filePath = input.path || (media && media.path) || input.url || '';
    if (!filePath) throw new Error('本地视频文件需要选择有效素材');
    const fileSource = {
      id: 'inline-file',
      name: input.name || (media && media.name) || '本地视频文件',
      type: 'file',
      path: filePath,
      ...(input.mediaId ? { mediaIds: [input.mediaId] } : {}),
      loop: input.loop !== false,
      sharedRelay: true,
    };
    if (input.url) fileSource.url = input.url;
    return fileSource;
  }

  if (input && input.type === 'capture') {
    const capture = input.capture || {};
    const backend = capture.backend || 'v4l2';
    if (backend === 'decklink') {
      return {
        id: 'inline-capture',
        name: input.name || 'DeckLink 采集信号',
        type: 'capture',
        capture: {
          ...capture,
          backend,
          device: capture.device || '',
          formatCode: capture.formatCode || 'auto',
          rawFormat: capture.rawFormat || 'uyvy422',
          audioChannels: Number(capture.audioChannels || 2),
        },
        sharedRelay: true,
      };
    }
    return {
      id: 'inline-capture',
      name: input.name || '采集卡信号',
      type: 'capture',
      capture: {
        ...capture,
        backend,
        videoDevice: capture.videoDevice || '/dev/video0',
        audioDevice: capture.audioDevice || 'disabled',
        resolution: capture.resolution || '1920x1080',
        fps: capture.fps || '59.94',
      },
      sharedRelay: true,
    };
  }

  if (pipeline.sourceId) {
    const source = (state.sources || []).find(item => item.id === pipeline.sourceId);
    if (!source) throw new Error('管线没有有效输入源');
    if (source.type === 'capture') {
      const capture = source.capture || {};
      return {
        ...source,
        capture: { ...capture, backend: capture.backend || 'v4l2' },
      };
    }
    return source;
  }

  throw new Error('管线没有配置输入源');
}

function sourceInputLayout(source) {
  if(source?.still)return {audioInputIndex:1,firstVisualInputIndex:2};
  if (source && source.type === 'fallback') {
    return { audioInputIndex: 1, firstVisualInputIndex: 2 };
  }
  const capture = source && source.type === 'capture' ? source.capture || {} : {};
  const hasSeparateAudio = capture.backend !== 'decklink' && Boolean(capture.audioDevice && capture.audioDevice !== 'disabled');
  return {
    audioInputIndex: hasSeparateAudio ? 1 : 0,
    firstVisualInputIndex: hasSeparateAudio ? 2 : 1,
  };
}

function normalizeInputTimeline(source, encodingPlan) {
  return Boolean(
    source
    && ['pull', 'file', 'playlist'].includes(source.type)
    && encodingPlan
    && encodingPlan.videoEncoder !== 'copy'
    && encodingPlan.audioEncoder !== 'copy'
  );
}

function slideshowLayerSize(resolution, layout) {
  const [w, h] = resolution.split('x').map(Number);
  const fraction = layout ? layout.width / 1920 : 1;
  const even = value => Math.max(2, Math.round(value * fraction / 2) * 2);
  return { width: even(w), height: even(h) };
}

function visualOverlayPlan(settings, source, { resetInputTimeline = false, switchable = false, capturePreroll = 0 } = {}) {
  const merged = mergeSettings(settings);
  const { firstVisualInputIndex } = sourceInputLayout(source);
  const customFallback = source && source.type === 'fallback' && source.fallbackKind === 'custom';
  const layers = [
    ...merged.watermarks.map(item => ({ ...item, kind: 'static' })),
    ...(merged.slideshow.preparedPath
      ? [{
        path: merged.slideshow.preparedPath, opacity: merged.slideshow.opacity,
        crop: merged.slideshow.crop, layout: merged.slideshow.layout,
        kind: merged.slideshow.images.length > 1 ? 'slideshow-cache' : 'static-slide',
      }]
      : merged.slideshow.images.length === 1
        ? [{ ...merged.slideshow.images[0], opacity: merged.slideshow.opacity, crop: merged.slideshow.crop, layout: merged.slideshow.layout, kind: 'static-slide' }]
        : []),
  ];
  const transform = !customFallback && merged.video.sourceLayout;
  const advance = source?.type !== 'fallback' && merged.audio.offsetMs < 0 ? -merged.audio.offsetMs : 0;
  if (!advance && !transform && !layers.length && !customFallback && !resetInputTimeline && !switchable) return null;

  const inputArgs = [];
  const localVideo = ['playlist', 'file'].includes(source?.type);
  const alignSlides = localVideo && layers.some(layer => layer.kind === 'slideshow-cache');
  const fps = filterFrameRate(merged.video.fps);
  const size = /^(\d+)x(\d+)$/.exec(merged.video.outputResolution);
  const outputScale = (alignSlides || switchable) && size ? `scale=${size[1]}:${size[2]},setsar=1,` : '';
  // DeckLink can supply repeated black frames until the receiver locks.
  // Trim before fps conversion, compositing and tpad (which clones the first frame).
  const captureStart = capturePreroll
    ? `setpts=PTS-STARTPTS,trim=start=${capturePreroll},setpts=PTS-STARTPTS,` : '';
  const sourceFilter = source?.captureHold
    ? `[0:v]loop=loop=-1:size=1:start=0,settb=AVTB,setpts=N/(${fps}*TB),fps=${fps},setsar=1[source0]`
    : customFallback
    ? (() => {
      if (source.fallbackImagePrepared) {
        return `[0:v]setsar=1,fps=${filterFrameRate(merged.video.fps)},settb=AVTB[source0]`;
      }
      const [width, height] = String(merged.video.outputResolution || '1920x1080').split('x').map(Number);
      const safeWidth = Number.isFinite(width) && width > 0 ? width : 1920;
      const safeHeight = Number.isFinite(height) && height > 0 ? height : 1080;
      return `[0:v]scale=${safeWidth}:${safeHeight}:force_original_aspect_ratio=decrease,pad=${safeWidth}:${safeHeight}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=${filterFrameRate(merged.video.fps)},settb=AVTB,setpts=PTS-STARTPTS[source0]`;
    })()
    // File and concat timestamps already share the demuxer's origin. Pad a
    // late first frame instead of moving it ahead of its matching audio.
    : localVideo
      ? `[0:v]fps=${fps}:start_time=0,${outputScale}settb=AVTB[source0]`
      : `[0:v]${captureStart}fps=${fps},${outputScale}settb=AVTB${resetInputTimeline ? ',setpts=PTS-STARTPTS' : ''}[source0]`;
  const filters = [sourceFilter];
  if(transform){
    const {width,x,y,crop={}}=transform;
    const W=Number(size?.[1])||1920,H=Number(size?.[2])||1080;
    const w=Math.round(width*W/1920),h=Math.round(width*H/1920);
    const l=Math.round(w*(crop.left||0)),t=Math.round(h*(crop.top||0));
    const cw=w-l-Math.round(w*(crop.right||0)),ch=h-t-Math.round(h*(crop.bottom||0));
    const px=Math.round(x*W/1920)+l,py=Math.round(y*H/1080)+t;
    if(![w,h,l,t,cw,ch,px,py].every(Number.isFinite)||w<2||w>W*3||h>H*3||cw<1||cw>w||ch<1||ch>h||Math.abs(px)>W*4||Math.abs(py)>H*4)throw settingsValidationError('画面源布局无效');
    filters[0]=sourceFilter.replace('[source0]','[unframed]');
    filters.push(`[unframed]scale=${w}:${h},setsar=1,crop=${cw}:${ch}:${l}:${t}:exact=1,pad=${2*Math.ceil((Math.max(W,px+cw)-Math.min(0,px))/2)}:${2*Math.ceil((Math.max(H,py+ch)-Math.min(0,py))/2)}:${Math.max(0,px)}:${Math.max(0,py)}:black,crop=${W}:${H}:${Math.max(0,-px)}:${Math.max(0,-py)}:exact=1[source0]`);
  }
  let sourceLabel = 'source0';
  layers.forEach((layer, index) => {
    if (layer.kind === 'slideshow-cache') inputArgs.push('-stream_loop', '-1', '-i', String(layer.path));
    else if (layer.liveComposite) {
      inputArgs.push('-re','-threads','1','-thread_queue_size','1','-f','image2','-analyzeduration','1','-probesize','32','-pattern_type','none','-loop','1','-framerate','12','-i',String(layer.path));
    } else if (layer.browser) {
      // image2 reopens the atomically replaced PNG for every frame.
      inputArgs.push('-f', 'image2', '-analyzeduration', '1', '-probesize', '32', '-pattern_type', 'none', '-loop', '1', '-framerate', '8', '-i', String(layer.path));
    } else inputArgs.push('-loop', '1', '-framerate', '1', '-i', String(layer.path));
    const inputIndex = firstVisualInputIndex + index;
    const layout = normalizeOverlayLayout(layer.layout);
    // In scale2ref, iw is the reference video width and main_a is the image aspect.
    // The overlay filter below uses main_w/main_h for the reference video instead.
    const positionedLogo = layer.kind === 'static' && layout;
    const scaleWidth = positionedLogo ? `'max(1,round(iw*${formatFilterNumber(layout.width / 1920)}))'`
      : layout ? `main_w*${formatFilterNumber(layout.width / 1920)}` : 'main_w';
    const scaleHeight = positionedLogo ? "'max(1,round(ow/main_a))'" : layout ? '-1' : 'main_h';
    const overlayX = layout ? `main_w*${formatFilterNumber(layout.x / 1920)}` : '0';
    const overlayY = layout ? `main_h*${formatFilterNumber(layout.y / 1080)}` : '0';
    // Cache and output use the same frame rate. Keep both clocks continuous across MOV loops.
    const layerClock = alignSlides && layer.kind === 'slideshow-cache' ? `N/(${fps}*TB)` : 'PTS-STARTPTS';
    filters.push(`[${inputIndex}:v]settb=AVTB,setpts=${layerClock}[layerInput${index}]`);
    const fixedSlide = switchable && size && layer.kind === 'slideshow-cache';
    if (fixedSlide) {
      // The cache already matches the output aspect ratio. Scale only the overlay.
      const { width, height } = slideshowLayerSize(merged.video.outputResolution, layout);
      filters.push(`[layerInput${index}]scale=${width}:${height},format=yuva420p[layer${index}]`);
    } else if (layer.kind === 'static-slide' && layout) {
      filters.push(
        `[layerInput${index}][${sourceLabel}]scale2ref=w=main_w:h=main_h:force_original_aspect_ratio=decrease[slideFit${index}][slideBase${index}]`,
        `[slideFit${index}]format=rgba,pad=w='if(gt(a,16/9),iw,ih*16/9)':h='if(gt(a,16/9),iw/(16/9),ih)':x=(ow-iw)/2:y=(oh-ih)/2:color=black@0[slideFrame${index}]`,
        `[slideFrame${index}][slideBase${index}]scale2ref=w=${scaleWidth}:h=${scaleHeight}[layer${index}][base${index}]`,
      );
    } else {
      filters.push(
        `[layerInput${index}][${sourceLabel}]scale2ref=w=${scaleWidth}:h=${scaleHeight}[layer${index}][base${index}]`,
      );
    }
    let visible = 'layer'+index;
    if (layer.crop) {
      const [l,t,r,b] = ['left','top','right','bottom'].map(k=>Math.min(.98,Math.max(0,Number(layer.crop[k])||0)));
      if (l+r<1 && t+b<1 && l+t+r+b>0) {
        visible='trimmed'+index;
        filters.push(`[layer${index}]format=rgba,crop=w='max(1,iw*${1-l-r})':h='max(1,ih*${1-t-b})':x=iw*${l}:y=ih*${t}:exact=1,pad=ceil(iw/${1-l-r}):ceil(ih/${1-t-b}):round(iw*${l}/${1-l-r}):round(ih*${t}/${1-t-b}):color=black@0[${visible}]`);
      }
    }
    // Multiply the asset's existing alpha after sizing and cropping. Text is already rendered with alpha.
    const opacity = Number(layer.opacity ?? 100);
    if (!layer.letter && !layer.browser && Number.isFinite(opacity) && opacity < 100) {
      filters.push(`[${visible}]format=rgba,colorchannelmixer=aa=${formatFilterNumber(Math.max(0, opacity) / 100)}[alpha${index}]`);
      visible = 'alpha' + index;
    }
    const base = fixedSlide ? sourceLabel : `base${index}`;
    const overlayFormat = switchable ? 'yuv420' : 'auto';
    const isLast = index === layers.length - 1;
    const outputLabel = isLast ? 'vout' : `composite${index}`;
    filters.push(
      `[${base}][${visible}]overlay=${overlayX}:${overlayY}:format=${overlayFormat}:shortest=0:eof_action=repeat:repeatlast=1${isLast ? ',format=yuv420p' : ''}[${outputLabel}]`,
    );
    sourceLabel = outputLabel;
  });
  if (!layers.length) filters.push('[source0]format=yuv420p[vout]');
  return {
    layers,
    args: [...inputArgs, '-filter_complex', filters.join(';').replace(/\[vout\]$/, advance
      ? ',tpad=start_mode=clone:start_duration=' + (advance/1000) + '[vout]' : '[vout]')],
    overlayActive: Boolean(layers.length || customFallback),
  };
}

function inputTimelineAudioArgs(source, encodingPlan, audio) {
  const base = baseAudioTimeline(source, encodingPlan, audio.mute);
  if (source.type === 'fallback' || audio.mute) return base;
  const filters = base.length ? [base[1]] : [];
  if (audio.gainDb) filters.push('volume=' + Number(audio.gainDb) + 'dB');
  if (audio.gainDb > 0) filters.push('alimiter=limit=0.95:level=false:latency=true');
  if (audio.offsetMs > 0) filters.push('adelay=' + Number(audio.offsetMs) + ':all=1');
  return filters.length ? ['-filter:a:0', filters.join(',')] : [];
}

function baseAudioTimeline(source, encodingPlan, mute) {
  if (encodingPlan?.audioEncoder !== 'copy' && /^rtmps?:\/\//i.test(source?.url || source?.input || source?.target || '')) {
    return ['-filter:a:0', 'aresample=async=1000:first_pts=0' + (mute ? ',volume=0' : '')];
  }
  if (mute) return ['-filter:a:0','aresample=async=1:first_pts=0,volume=0'];
  if (!normalizeInputTimeline(source, encodingPlan)) return [];
  const filter = ['file', 'playlist'].includes(source.type)
    ? 'aresample=async=1:first_pts=0'
    : 'asetpts=PTS-STARTPTS';
  return ['-filter:a:0', filter];
}

function mapArgs(source, hasWatermark = false) {
  const { audioInputIndex } = sourceInputLayout(source);
  return ['-map', hasWatermark ? '[vout]' : '0:v:0?', '-map', `${audioInputIndex}:a:0?`];
}

function audioArgs(settings, encodingPlan) {
  const merged = mergeSettings(settings);
  const audio = merged.audio;
  const bitrate = audio.tracks && audio.tracks[0] && audio.tracks[0].bitrateKbps ? audio.tracks[0].bitrateKbps : 320;
  const channels = audio.channels === 'mono' ? '1' : '2';
  if (audio.mute) return ['-c:a','aac','-ar',String(audio.sampleRate || '48000'),'-ac',channels,'-b:a',bitrate+'k'];
  if (encodingPlan.audioEncoder === 'copy') return ['-c:a', 'copy'];
  return ['-c:a', encodingPlan.audioEncoder, '-ar', String(audio.sampleRate || '48000'), '-ac', channels, '-b:a', `${bitrate}k`];
}

function boundedNumber(value, fallback, label, min, max, integer = false) {
  const parsed = Number(value ?? fallback);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max || (integer && !Number.isInteger(parsed))) {
    throw settingsValidationError(`${label}必须在 ${min} 至 ${max} 之间`);
  }
  return parsed;
}

function normalizeChoice(value, fallback, allowed, label) {
  const normalized = String(value ?? fallback).trim().toLowerCase();
  if (!allowed.includes(normalized)) {
    throw settingsValidationError(`${label}不受支持：${normalized || '空值'}`);
  }
  return normalized;
}

function parseCustomEncoderOptions(value) {
  const input = String(value || '').trim();
  if (!input) return [];
  if (input.length > 2048) throw settingsValidationError('编码器自定义参数不能超过 2048 个字符');
  const tokens = [];
  let token = '';
  let quote = '';
  let escaping = false;
  for (const character of input) {
    if (escaping) {
      token += character;
      escaping = false;
      continue;
    }
    if (character === '\\') {
      escaping = true;
      continue;
    }
    if (quote) {
      if (character === quote) quote = '';
      else token += character;
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      continue;
    }
    if (/\s/.test(character)) {
      if (token) {
        tokens.push(token);
        token = '';
      }
      continue;
    }
    token += character;
  }
  if (escaping || quote) throw settingsValidationError('编码器自定义参数存在未闭合的引号或转义符');
  if (token) tokens.push(token);
  if (tokens.length > 40) throw settingsValidationError('编码器自定义参数最多允许 40 个参数项');

  const forbidden = new Set([
    '-i', '-f', '-map', '-filter_complex', '-filter:v', '-vf', '-filter:a', '-af',
    '-c', '-c:v', '-codec', '-codec:v', '-y', '-n', '-progress', '-report', '-loglevel',
    '-nostdin', '-stdin', '-passlogfile',
  ]);
  for (let index = 0; index < tokens.length; index += 1) {
    const option = tokens[index];
    if (!option.startsWith('-')) {
      throw settingsValidationError(`编码器自定义参数“${option}”缺少选项名称`);
    }
    const key = option.split('=')[0].toLowerCase();
    if (forbidden.has(key)) {
      throw settingsValidationError(`编码器自定义参数不能覆盖结构性选项 ${key}`);
    }
    if (!option.includes('=') && tokens[index + 1] && !tokens[index + 1].startsWith('-')) index += 1;
  }
  return tokens;
}

function encoderPreset(encoder, value) {
  const requested = String(value || '').trim().toLowerCase();
  if (encoder === 'h264_nvenc') {
    return ['default', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'].includes(requested) ? requested : 'p4';
  }
  if (encoder === 'h264_amf') {
    if (['speed', 'balanced', 'quality'].includes(requested)) return requested;
    return 'balanced';
  }
  if (encoder === 'h264_qsv') {
    return ['veryfast', 'faster', 'fast', 'medium', 'slow', 'slower', 'veryslow'].includes(requested)
      ? requested
      : 'medium';
  }
  return ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium', 'slow', 'slower', 'veryslow'].includes(requested)
    ? requested
    : 'veryfast';
}

function encoderTune(encoder, value) {
  const requested = String(value || '').trim().toLowerCase();
  if (encoder === 'h264_nvenc') {
    if (requested === 'zerolatency' || requested === 'none' || requested === '') return 'll';
    return normalizeChoice(requested, 'll', ['hq', 'll', 'ull', 'lossless'], 'NVENC Tune');
  }
  return requested;
}

function rateControlArgs(encoder, live) {
  const rateControl = normalizeChoice(live.rateControl, 'cbr', ['cbr', 'vbr', 'abr', 'crf'], '码率控制模式');
  const target = boundedNumber(live.bitrateKbps, 8000, '目标码率', 100, 200000, true);
  const maximum = boundedNumber(live.maxBitrateKbps, Math.max(target, 8000), '峰值码率', 100, 400000, true);
  const buffer = boundedNumber(live.bufferSizeKbps, Math.max(target * 2, 1000), '缓冲区', 100, 800000, true);
  const crf = boundedNumber(live.crf, 23, '质量值', 0, 51);
  if (maximum < target && ['cbr', 'vbr'].includes(rateControl)) {
    throw settingsValidationError('峰值码率不能低于目标码率');
  }

  if (encoder === 'libx264') {
    if (rateControl === 'crf') return ['-crf', String(crf), '-maxrate', `${maximum}k`, '-bufsize', `${buffer}k`];
    if (rateControl === 'abr') return ['-b:v', `${target}k`, '-bufsize', `${buffer}k`];
    if (rateControl === 'vbr') return ['-b:v', `${target}k`, '-maxrate', `${maximum}k`, '-bufsize', `${buffer}k`];
    return ['-b:v', `${target}k`, '-minrate', `${target}k`, '-maxrate', `${target}k`, '-bufsize', `${buffer}k`];
  }
  if (encoder === 'h264_nvenc') {
    if (rateControl === 'abr') throw settingsValidationError('NVENC 不支持 ABR，请选择 CBR、VBR 或恒定质量');
    if (rateControl === 'crf') return ['-rc', 'vbr', '-cq', String(crf), '-b:v', '0', '-maxrate', `${maximum}k`, '-bufsize', `${buffer}k`];
    if (rateControl === 'vbr') return ['-rc', 'vbr', '-b:v', `${target}k`, '-maxrate', `${maximum}k`, '-bufsize', `${buffer}k`];
    return ['-rc', 'cbr', '-b:v', `${target}k`, '-minrate', `${target}k`, '-maxrate', `${target}k`, '-bufsize', `${buffer}k`];
  }
  if (encoder === 'h264_qsv') {
    if (rateControl === 'crf') return ['-global_quality', String(crf)];
    if (rateControl === 'abr') return ['-b:v', `${target}k`, '-avbr_accuracy', '1', '-avbr_convergence', '1'];
    if (rateControl === 'vbr') return ['-b:v', `${target}k`, '-maxrate', `${maximum}k`, '-bufsize', `${buffer}k`];
    return ['-b:v', `${target}k`, '-minrate', `${target}k`, '-maxrate', `${target}k`, '-bufsize', `${buffer}k`];
  }
  if (rateControl === 'crf') return ['-rc', 'cqp', '-qp_i', String(crf), '-qp_p', String(crf), '-qp_b', String(crf)];
  if (rateControl === 'abr') return ['-rc', 'vbr_latency', '-b:v', `${target}k`, '-bufsize', `${buffer}k`];
  if (rateControl === 'vbr') return ['-rc', 'vbr_peak', '-b:v', `${target}k`, '-maxrate', `${maximum}k`, '-bufsize', `${buffer}k`];
  return ['-rc', 'cbr', '-b:v', `${target}k`, '-minrate', `${target}k`, '-maxrate', `${target}k`, '-bufsize', `${buffer}k`];
}

function videoArgs(settings, encodingPlan, overlayActive = false) {
  const merged = mergeSettings(settings);
  const live = merged.live;
  const video = merged.video;
  if (encodingPlan.videoEncoder === 'copy') return ['-c:v', 'copy'];
  const encoder = encodingPlan.videoEncoder;
  const pixelFormat = normalizeChoice(live.pixelFormat, 'yuv420p', ['yuv420p', 'nv12', 'p010le', 'yuv422p', 'yuv444p'], '像素格式');
  const colorRange = normalizeChoice(live.colorRange, 'tv', ['tv', 'pc'], '色彩范围');
  const profile = normalizeChoice(live.profile, 'high', ['baseline', 'main', 'high'], '编码档');
  const level = String(live.level || 'auto').trim().toLowerCase();
  if (level !== 'auto' && !/^[1-6](?:\.[0-2])?$/.test(level)) throw settingsValidationError(`编码 Level 不受支持：${level}`);
  const bFrames = boundedNumber(live.bFrames, 2, 'B 帧数', 0, 4, true);
  const referenceFrames = boundedNumber(live.referenceFrames, 3, '参考帧数', 1, 16, true);
  const aqStrength = boundedNumber(live.aqStrength, 8, '自适应量化强度', 1, 15, true);
  const lookahead = live.lookahead === true;
  const adaptiveQuantization = live.adaptiveQuantization !== false;
  const sceneDetection = live.sceneDetection !== false;
  const repeatHeaders = live.repeatHeaders !== false;
  const outputFps = Number.parseFloat(video.fps);
  const nvencFullHd60Level42 = encoder === 'h264_nvenc'
    && level === '4.2'
    && String(video.outputResolution || '').trim().toLowerCase() === '1920x1080'
    && Number.isFinite(outputFps)
    && outputFps >= 59;
  if (nvencFullHd60Level42 && referenceFrames > 2) {
    throw settingsValidationError('NVENC 1080p 59.94/60 下，Level 4.2 最多支持 2 个参考帧。保留 3 个参考帧请选择自动 Level 或 5.0。');
  }
  if (profile === 'baseline' && bFrames > 0) throw settingsValidationError('Baseline 不支持 B 帧，请选择 Main、High 或将 B 帧设为 0');
  const args = [
    '-pix_fmt', pixelFormat,
    '-color_range', colorRange,
    '-c:v', encoder,
    ...rateControlArgs(encoder, live),
    '-profile:v', profile,
    ...(level === 'auto' ? [] : ['-level:v', level]),
    '-bf', String(bFrames),
    '-refs', String(referenceFrames),
  ];
  if (video.outputResolution) args.push('-s', String(video.outputResolution));
  if (video.fps) args.push('-r', String(video.fps));
  if (live.keyframeSec && video.fps) {
    const fps = Number.parseFloat(video.fps);
    if (Number.isFinite(fps)) args.push('-g', String(Math.round(fps * Number(live.keyframeSec))));
  }
  if (encoder === 'libx264') {
    const rateControl = normalizeChoice(live.rateControl, 'cbr', ['cbr', 'vbr', 'abr', 'crf'], '码率控制模式');
    const x264Params = [
      ...(rateControl === 'cbr' ? ['nal-hrd=cbr'] : []),
      'force-cfr=1',
      `repeat-headers=${repeatHeaders ? 1 : 0}`,
      `aq-mode=${adaptiveQuantization ? 1 : 0}`,
      `aq-strength=${Number((aqStrength / 8).toFixed(3))}`,
    ];
    args.push(
      '-preset', encoderPreset(encoder, live.preset),
      ...(String(live.tune || '').trim() && live.tune !== 'none' ? ['-tune', String(live.tune).trim()] : []),
      '-rc-lookahead', lookahead ? '20' : '0',
      '-sc_threshold', sceneDetection ? '40' : '0',
      '-x264-params', x264Params.join(':'),
    );
  }
  if (encoder === 'h264_nvenc') {
    const tune = encoderTune(encoder, live.tune);
    args.push(
      '-preset', encoderPreset(encoder, live.preset),
      '-tune', tune,
      '-multipass', normalizeChoice(live.multipass, 'disabled', ['disabled', 'qres', 'fullres'], 'NVENC 多次编码模式'),
      '-rc-lookahead', lookahead ? '20' : '0',
      '-spatial-aq', adaptiveQuantization ? '1' : '0',
      '-aq-strength', String(aqStrength),
      '-no-scenecut', sceneDetection ? '0' : '1',
      '-zerolatency', !bFrames && ['ll', 'ull'].includes(tune) ? '1' : '0',
    );
  }
  if (encoder === 'h264_qsv') {
    args.push('-preset', encoderPreset(encoder, live.preset));
    if (lookahead) args.push('-look_ahead', '1', '-look_ahead_depth', '20');
    args.push('-adaptive_i', sceneDetection ? '1' : '0');
  }
  if (encoder === 'h264_amf') {
    args.push('-quality', encoderPreset(encoder, live.preset));
    if (lookahead) args.push('-preanalysis', '1');
  }
  if (repeatHeaders) args.push('-bsf:v', 'dump_extra=freq=keyframe');
  args.push(...parseCustomEncoderOptions(live.customOptions));
  return args;
}

function createRelayPlan(source, settings) {
  const merged = mergeSettings(settings);
  const encodingPlan = resolveEncodingPlan(source, merged);
  const hash = hashId(source && source.id);
  const third = (hash % 250) + 1;
  const fourth = ((hash >>> 8) % 250) + 1;
  const port = 24000 + (hash % 10000);
  const group = `239.101.${third}.${fourth}`;
  const outputUrl = `udp://${group}:${port}?pkt_size=1316&ttl=1`;
  const inputUrl = `udp://@${group}:${port}?fifo_size=32768&overrun_nonfatal=1&buffer_size=8388608`;
  const args = [
    '-hide_banner', '-nostdin', '-stats_period', '1',
    ...buildInputArgs(source),
    ...mapArgs(source),
    ...(merged.audio.mute ? ['-af','volume=0'] : []),
    ...videoArgs(merged, encodingPlan),
    ...audioArgs(merged, encodingPlan),
    '-f', 'mpegts', outputUrl,
  ];
  return { inputUrl, outputUrl, args, multicast: group, port };
}

function createRelayChannels(pipelineId, destinations, { transport = 'udp' } = {}) {
  const usedPorts = new Set();
  return (destinations || []).map(destination => {
    if (!destination || !destination.id) throw new Error('Relay destination id is required');
    let port = 30000 + (hashId(`${pipelineId}:${destination.id}`) % 20000);
    while (usedPorts.has(port)) port = port >= 49999 ? 30000 : port + 1;
    usedPorts.add(port);
    return {
      destinationId: destination.id,
      port,
      transport,
      outputUrl: transport === 'tcp' ? '' : `udp://127.0.0.1:${port}?pkt_size=1316`,
      inputUrl: transport === 'tcp'
        ? `tcp://127.0.0.1:${port}`
        : `udp://127.0.0.1:${port}?fifo_size=32768&overrun_nonfatal=1&buffer_size=8388608`,
    };
  });
}

function createPreviewMirrorChannel(pipelineId) {
  const port = 50000 + (hashId(`${pipelineId}:preview`) % 10000);
  return {
    id: 'preview-mirror',
    port,
    outputUrl: `udp://127.0.0.1:${port}?pkt_size=1316`,
    inputUrl: `udp://127.0.0.1:${port}?fifo_size=32768&overrun_nonfatal=1&buffer_size=8388608`,
  };
}

function createRecordingMirrorChannel(pipelineId) {
  const port = 20000 + (hashId(`${pipelineId}:recording`) % 4000);
  return {
    id: 'recording-mirror',
    port,
    outputUrl: `udp://127.0.0.1:${port}?pkt_size=1316`,
    inputUrl: `udp://127.0.0.1:${port}?fifo_size=32768&overrun_nonfatal=1&buffer_size=16777216`,
  };
}

function createLiveDelayChannel(pipelineId) {
  const port = 60000 + (hashId(`${pipelineId}:live-delay`) % 5000);
  return {
    id: 'live-delay',
    port,
    transport: 'tcp',
    outputUrl: `tcp://127.0.0.1:${port}?tcp_nodelay=1`,
  };
}

function sourceFingerprint(source) {
  const capture = source && source.capture || {};
  const value = source && source.type === 'capture'
    ? {
      type: 'capture',
      backend: capture.backend || 'v4l2',
      device: capture.device || '',
      videoDevice: capture.videoDevice || '',
      audioDevice: capture.audioDevice || '',
      formatCode: capture.formatCode || 'auto',
      rawFormat: capture.rawFormat || 'uyvy422',
      audioChannels: Number(capture.audioChannels || 2),
      resolution: capture.resolution || '1920x1080',
      fps: capture.fps || '59.94',
    }
    : source && source.type === 'playlist'
      ? {
        type: 'playlist',
        mediaIds: Array.isArray(source.mediaIds) ? source.mediaIds.map(String) : [],
        manifestPath: String(source.manifestPath || ''),
      }
      : {
      type: source && source.type || 'pull',
      url: source && (source.url || source.inputUrl || source.path) || '',
      loop: Boolean(source && source.loop),
    };
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function outputFormatFor(destination) {
  const protocol = String(destination.protocol || destination.type || '').toLowerCase();
  const url = String(destination.url || destination.server || '');
  if (protocol === 'srt' || url.startsWith('srt://')) return 'mpegts';
  if (protocol === 'file' || destination.kind === 'record') return null;
  return 'flv';
}

function buildOutputArgs(sourceOrRelay, destination, settings) {
  const merged = mergeSettings(settings);
  const encodingPlan = resolveEncodingPlan(sourceOrRelay, merged);
  const overlays = visualOverlayPlan(merged, sourceOrRelay, {
    resetInputTimeline: normalizeInputTimeline(sourceOrRelay, encodingPlan),
  });
  const overlayActive = Boolean(overlays && overlays.overlayActive);
  const format = outputFormatFor(destination);
  const target = destination.kind === 'record' || destination.protocol === 'file'
    ? String(destination.path || destination.url)
    : buildDestinationUrl(destination);
  const args = [
    '-hide_banner', '-nostdin', '-stats_period', '1',
    ...buildInputArgs(sourceOrRelay),
    ...(overlays ? overlays.args : []),
    ...mapArgs(sourceOrRelay, Boolean(overlays)),
    ...videoArgs(merged, encodingPlan, overlayActive),
    ...inputTimelineAudioArgs(sourceOrRelay, encodingPlan, merged.audio),
    ...audioArgs(merged, encodingPlan),
  ];
  if (format) args.push('-f', format);
  args.push(target);
  return args;
}

function buildSharedRelayArgs(
  source,
  channels,
  settings,
  previewMirror = null,
  recordingMirror = null,
  options = {},
) {
  if (!Array.isArray(channels) || !channels.length) throw new Error('Shared relay requires at least one local channel');
  if (previewMirror && !previewMirror.outputUrl) throw new Error('Preview mirror output is required');
  if (recordingMirror && !recordingMirror.outputUrl) throw new Error('Recording mirror output is required');
  const merged = mergeSettings(settings);
  const encodingPlan = resolveEncodingPlan(source, merged);
  // Switch on a warmed IDR. Keep B-frame decode order and packetize each AAC frame.
  const switchable = Boolean(source.sceneId && encodingPlan.videoEncoder !== 'copy');
  if (switchable) merged.live = { ...merged.live, repeatHeaders: true };
  const capturePreroll = options.denseStartupKeyframes && source.type === 'capture' &&
    source.capture?.backend === 'decklink' && encodingPlan.videoEncoder !== 'copy' ? 0.4 : 0;
  const overlays = visualOverlayPlan(merged, source, {
    switchable, capturePreroll,
    resetInputTimeline: !/^rtmps?:\/\//i.test(source?.url || '') && normalizeInputTimeline(source, encodingPlan),
  });
  const overlayActive = Boolean(overlays && overlays.overlayActive);
  const teeChannels = [
    ...channels,
    ...(previewMirror ? [previewMirror] : []),
    ...(recordingMirror ? [recordingMirror] : []),
  ];
  // A continuous FLV/fMP4 consumer keeps the first decoder configuration.
  // Keep the VUI and field order stable across SDI, file and network inputs.
  const hd = Number(String(merged.video.outputResolution).split('x')[1]) >= 720;
  const color = hd ? 'bt709' : 'smpte170m';
  // FFmpeg also applies input -ss on every -stream_loop iteration. Read the
  // remainder once, then join the complete, unseeked playlist for future laps.
  const resumeLoop = switchable && source.resumeSec > 0 && source.loop !== false
    && ['file','playlist'].includes(source.type);
  const inputs = buildInputArgs(resumeLoop ? {...source, loop:false} : source);
  let audioFilters = inputTimelineAudioArgs(source, encodingPlan, merged.audio);
  if (capturePreroll && encodingPlan.audioEncoder !== 'copy') {
    // Discard the same interval on both tracks before applying the requested offset.
    const start = `asetpts=PTS-STARTPTS,atrim=start=${capturePreroll},asetpts=PTS-STARTPTS`;
    audioFilters = ['-filter:a:0', audioFilters.length ? start + ',' + audioFilters[1] : start];
  }
  const maps = mapArgs(source, Boolean(overlays));
  if (resumeLoop) {
    const full = buildInputArgs({...source, loop:true, resumeSec:0});
    const next = 1 + overlays.layers.length;
    const filters = overlays.args.pop().replace(/^\[0:v\]/, '[joinedVideo]');
    overlays.args.pop();
    const af = audioFilters[1] || 'anull';
    const join = `[0:v:0][0:a:0][${next}:v:0][${next}:a:0]concat=n=2:v=1:a=1[joinedVideo][joinedAudio]`;
    overlays.args.push(...full, '-filter_complex', `${join};[joinedAudio]${af}[aout];${filters}`);
    audioFilters.length = 0;
    maps[3] = '[aout]';
  }
  const mux = SHARED_RELAY_MPEGTS_OPTIONS + (switchable ? ':pes_payload_size=0' : '');
  const teeOptions = teeChannels.length === 1 ? mux : `${mux}:onfail=ignore`;
  return [
    '-hide_banner', '-nostdin', '-stats_period', '1',
    // Prevent two simultaneous filter graphs from each creating a full CPU-sized pool.
    ...(switchable ? ['-filter_complex_threads', '4'] : []),
    ...inputs,
    ...(overlays ? overlays.args : []),
    ...maps,
    ...videoArgs(merged, encodingPlan, overlayActive),
    ...(switchable ? [
      '-field_order', 'progressive', '-colorspace', color, '-color_primaries', color, '-color_trc', color,
      '-fps_mode:v', 'cfr',
    ] : []),
    ...(options.denseStartupKeyframes === true && encodingPlan.videoEncoder !== 'copy'
      ? [
        '-force_key_frames', 'expr:if(lt(n_forced,6),gte(t,n_forced*0.5),0)',
        ...(encodingPlan.videoEncoder === 'h264_nvenc' ? ['-forced-idr', '1'] : []),
      ]
      : []),
    ...audioFilters,
    ...audioArgs(merged, encodingPlan),
    '-muxdelay', '0', '-muxpreload', '0',
    '-f', 'tee',
    teeChannels.map(channel => `[${teeOptions}]${escapeTeeTarget(channel.outputUrl)}`).join('|'),
  ];
}

function previewOutputArgs({ audioInputIndex = 0, audio = false, format = 'mpjpeg', monitor = false, copyVideo = false } = {}) {
  const wantsMp4 = String(format || '').toLowerCase() === 'mp4';
  const maxWidth = monitor ? 480 : 1280;
  const cadence = monitor ? 'fps=1,' : '';
  const videoFilter = `${cadence}scale=trunc(min(${maxWidth}\\,iw)/2)*2:-2:force_original_aspect_ratio=decrease`;
  return [
    '-map', '0:v:0?',
    ...(wantsMp4 && audio ? ['-map', `${audioInputIndex}:a:0?`] : ['-an']),
    ...(wantsMp4 ? [] : ['-vf', videoFilter]),
    ...(monitor ? ['-threads', '1'] : []),
    ...(wantsMp4
      ? [
        ...(copyVideo ? ['-c:v', 'copy'] : [
          '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-crf', '16',
          '-pix_fmt', 'yuv420p', '-profile:v', 'baseline', '-fps_mode', 'passthrough',
        ]),
        ...(audio ? ['-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2'] : ['-an']),
        '-max_interleave_delta', '200000',
        '-f', 'mp4', '-movflags', copyVideo
          ? 'frag_keyframe+empty_moov+default_base_moof+delay_moov'
          : 'frag_keyframe+empty_moov+default_base_moof',
        '-frag_duration', '200000', '-flush_packets', '1',
      ]
      : ['-c:v', 'mjpeg', '-q:v', monitor ? '8' : '5', '-f', 'mpjpeg', '-boundary_tag', 'streamhub-preview']),
    'pipe:1',
  ];
}

function buildDirectPreviewArgs(source, options = {}) {
  if (options.sceneLayers?.watermarks?.length || options.sceneLayers?.slideshow?.images?.length || options.sceneLayers?.video?.sourceLayout) {
    const plan = visualOverlayPlan(options.sceneLayers, source);
    const out = previewOutputArgs({...options, audioInputIndex:sourceInputLayout(source).audioInputIndex});
    const vf = out.indexOf('-vf');
    out[out.indexOf('-map')+1] = '[vout]';
    if (vf >= 0) {
      const [,filter] = out.splice(vf,2);
      const last = plan.args.length-1;
      plan.args[last] += ';[vout]'+filter+'[monitorOut]';
      out[out.indexOf('-map')+1] = '[monitorOut]';
    }
    return ['-hide_banner','-nostdin','-stats_period','1',...buildInputArgs(source),...plan.args,...out];
  }
  return [
    '-hide_banner', '-nostdin', '-stats_period', '1',
    ...buildInputArgs(source),
    ...previewOutputArgs({ ...options, audioInputIndex: sourceInputLayout(source).audioInputIndex }),
  ];
}

function buildRelayPreviewArgs(channel, options = {}) {
  if (!channel || !channel.inputUrl) throw new Error('Preview relay channel input is required');
  const probesize = options.monitor ? '1048576' : '5000000';
  const analyzeduration = options.monitor ? '1000000' : '2000000';
  return [
    '-hide_banner', '-nostdin', '-stats_period', '1',
    '-fflags', '+genpts',
    '-flags', 'low_delay',
    '-max_delay', '0',
    '-dts_delta_threshold', '0.1',
    '-probesize', probesize,
    '-analyzeduration', channel.inputUrl === 'pipe:0' ? '500000' : analyzeduration,
    ...(channel.inputUrl === 'pipe:0' ? ['-f', 'mpegts'] : []),
    '-i', channel.inputUrl,
    ...previewOutputArgs(options),
  ];
}

function buildRelayOutputArgs(channel, destination, { paced = false } = {}) {
  if (!channel || !channel.inputUrl) throw new Error('Relay channel input is required');
  const format = outputFormatFor(destination);
  const target = destination.kind === 'record' || destination.protocol === 'file'
    ? String(destination.path || destination.url)
    : buildDestinationUrl(destination);
  const args = [
    '-hide_banner', '-nostdin', '-stats_period', '1',
    '-fflags', '+genpts',
    '-flags', 'low_delay',
    '-max_delay', '0',
    '-f', 'mpegts', '-analyzeduration', '300000', '-probesize', '1048576',
    // A paced scene already arrives in real time. Another fixed clock can stall the TCP reader across takes.
    ...(paced ? [] : ['-readrate', '1', '-readrate_initial_burst', '0.1']),
    '-i', channel.inputUrl,
    '-map', '0:v:0?', '-map', '0:a:0?',
    '-c', 'copy',
    '-flush_packets', '1',
  ];
  if (format) args.push('-f', format);
  args.push(target);
  return args;
}

function teeFormatFor(destination) {
  const format = outputFormatFor(destination);
  return format || 'flv';
}

function escapeTeeTarget(value) {
  return String(value || '').replace(/([\\|\[\]])/g, '\\$1');
}

function teeDestinationSpec(destination) {
  const target = destination.kind === 'record' || destination.protocol === 'file'
    ? String(destination.path || destination.url)
    : buildDestinationUrl(destination);
  if (!target) throw new Error('Tee destination requires a target');
  return `[f=${teeFormatFor(destination)}:onfail=ignore]${escapeTeeTarget(target)}`;
}

function buildTeeOutputArgs(source, destinations, settings) {
  const enabledDestinations = (destinations || []).filter(item => item && item.enabled !== false);
  if (!enabledDestinations.length) throw new Error('Tee output requires at least one destination');
  const merged = mergeSettings(settings);
  const encodingPlan = resolveEncodingPlan(source, merged);
  const overlays = visualOverlayPlan(merged, source, {
    resetInputTimeline: !/^rtmps?:\/\//i.test(source?.url || '') && normalizeInputTimeline(source, encodingPlan),
  });
  const overlayActive = Boolean(overlays && overlays.overlayActive);
  return [
    '-hide_banner', '-nostdin', '-stats_period', '1',
    ...buildInputArgs(source),
    ...(overlays ? overlays.args : []),
    ...mapArgs(source, Boolean(overlays)),
    ...videoArgs(merged, encodingPlan, overlayActive),
    ...inputTimelineAudioArgs(source, encodingPlan, merged.audio),
    ...audioArgs(merged, encodingPlan),
    '-f', 'tee',
    enabledDestinations.map(teeDestinationSpec).join('|'),
  ];
}

module.exports = {
  DEFAULT_SETTINGS,
  slideshowLayerSize,
  mergeSettings,
  buildDestinationUrl,
  buildInputArgs,
  resolvePipelineSource,
  createRelayPlan,
  createRelayChannels,
  createPreviewMirrorChannel,
  createRecordingMirrorChannel,
  createLiveDelayChannel,
  createFallbackSource,
  sourceFingerprint,
  buildOutputArgs,
  buildSharedRelayArgs,
  buildRelayOutputArgs,
  buildDirectPreviewArgs,
  buildRelayPreviewArgs,
  buildTeeOutputArgs,
  parseCustomEncoderOptions,
  resolveEncodingPlan,
};
