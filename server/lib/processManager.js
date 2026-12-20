const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const {
  buildInputArgs,
  buildOutputArgs,
  buildSharedRelayArgs,
  buildRelayOutputArgs,
  createRelayChannels,
  createPreviewMirrorChannel,
  createRecordingMirrorChannel,
  createLiveDelayChannel,
  createFallbackSource,
  mergeSettings,
  slideshowLayerSize,
  resolveEncodingPlan,
  resolvePipelineSource,
  sourceFingerprint,
} = require('./ffmpegBuilder');
const { captureInputResource } = require('./captureInputs');
const { effectiveSceneSettings } = require('./studioModel');
const { resolveSceneSource } = require('./sceneSource');
const { checkEncoderAvailability, checkNvencAvailability } = require('./encoderCapabilities');
const {
  parseFFmpegStatsLine,
  parseFFmpegStreamInfoLine,
  createFFmpegProgressAccumulator,
  mergeFFmpegProgressSnapshot,
  secondsToHuman,
  isReportableFFmpegError,
  isRelayTransportWarning,
} = require('./metrics');
const {
  MonitorHistoryStore,
  HISTORY_RETENTION_MS,
  downsample,
  sanitizeMonitorPoint,
  projectMonitorHistoryPoint,
} = require('./monitorHistoryStore');
const { MonitorHistoryQueryCoordinator } = require('./monitorHistoryQueryCoordinator');
const { createId, ensureDir } = require('./store');
const { prepareSlideshowCache, backgroundRunner } = require('./slideshowCache');
const { prepareFallbackImage: prepareFallbackImageAsset } = require('./fallbackImageCache');
const { resolveMediaBinaries } = require('./mediaBinaries');
const { checkDecklinkAvailability } = require('./decklink');
const { compactUtcTimestamp, createRotatingLogWriter } = require('./rotatingLogWriter');
const {
  TcpSocketStatsCollector,
  destinationSupportsTcpStats,
} = require('./tcpSocketStats');
const {
  LiveDelayBuffer,
  LiveDelayMemoryBudget,
  DEFAULT_MAX_BUFFERED_BYTES,
} = require('./liveDelayBuffer');

const BYTE_RATE_WINDOW_MS = 5 * 1000;
const BYTE_RATE_ANCHOR_TOLERANCE_MS = 5000;
const BITRATE_SHORTFALL_WARNING_PERCENT = 30;
const TRANSPORT_STARTUP_GRACE_MS = 7500;
const RELAY_METRIC_MAX_AGE_MS = 5 * 1000;
const RECOVERY_INTERVAL_MS = 3 * 1000;
const SOURCE_FAILURE_DEBOUNCE_MS = 4 * 1000;
const STARTUP_FALLBACK_GRACE_MS = 45 * 1000;
const STARTUP_SOURCE_RETRY_LIMIT = 12;
const STARTUP_SOURCE_RETRY_DELAY_MS = 1000;
const DECKLINK_CHECK_TTL_MS = 30 * 1000;
const FALLBACK_SWITCH_TIMEOUT_MS = 30 * 1000;
const FALLBACK_RETRY_DELAY_MS = 3 * 1000;
const OUTPUT_RESTART_DELAY_MS = 3 * 1000;
const LOG_FINALIZE_TIMEOUT_MS = 30 * 1000;
const FPS_SPIKE_CAP_MULTIPLIER = 1.5;

const COPY_ENCODER_METRIC_KEYS = [
  'speed',
  'dup',
  'drop',
  'rawDroppedFrames',
  'rawDropCounterPresent',
  'encoderSpeed',
];

function isRtmpPull(source) {
  return /^rtmps?:\/\//i.test(source?.url || source?.input || source?.target || '');
}

function sourceFailureFallbackDelay(session = {}, now = Date.now()) {
  if (isRtmpPull(session.source)) return 250;
  const startedAt = Number(session.startedAt) || now;
  const remainingStartupGrace = Math.max(0, STARTUP_FALLBACK_GRACE_MS - (now - startedAt));
  return session.status === 'running'
    ? Math.max(SOURCE_FAILURE_DEBOUNCE_MS, remainingStartupGrace)
    : SOURCE_FAILURE_DEBOUNCE_MS;
}

function finiteNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function positiveFinite(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

function isSourceFailureMessage(value) {
  return /no (?:input )?signal|input\/output error|end of file|error opening input|failed to open input|connection reset|connection timed out|timed out/i.test(String(value || ''));
}

function sanitizeCopyMetrics(metrics) {
  const sanitized = { ...(metrics || {}) };
  for (const key of COPY_ENCODER_METRIC_KEYS) delete sanitized[key];
  return sanitized;
}

function publicDestinationDescriptor(destination = {}) {
  return {
    id: String(destination.id || ''),
    name: String(destination.name || ''),
    protocol: String(destination.protocol || destination.type || ''),
    enabled: destination.enabled !== false,
  };
}

function validateStaticWatermarkFiles(settings) {
  for (const watermark of settings.watermarks || []) {
    const filePath = String(watermark.path || '');
    let stat;
    try {
      stat = fs.statSync(filePath);
    } catch {
      const error = new Error(`静态水印文件不存在：${path.basename(filePath) || filePath}`);
      error.statusCode = 400;
      throw error;
    }
    if (!stat.isFile()) {
      const error = new Error(`静态水印路径不是文件：${path.basename(filePath) || filePath}`);
      error.statusCode = 400;
      throw error;
    }
  }
}

function outputTargetFps(settings) {
  const fps = Number.parseFloat(settings && settings.video && settings.video.fps);
  return Number.isFinite(fps) && fps > 0 ? fps : 0;
}

function outputExpectedBitrateKbps(settings) {
  const live = settings && settings.live || {};
  const forcedEncode = Boolean(
    settings && (
      (Array.isArray(settings.watermarks) && settings.watermarks.some(item => item && item.path)) ||
      (settings.watermark && settings.watermark.path) ||
      (settings.slideshow && Array.isArray(settings.slideshow.images) && settings.slideshow.images.some(item => item && item.path))
    )
  );
  if (live.videoEncoder === 'copy' && !forcedEncode) return 0;
  const bitrate = Number(live.bitrateKbps);
  return Number.isFinite(bitrate) && bitrate > 0 ? bitrate : 0;
}

function explicitEncodingMode(videoEncoder) {
  if (videoEncoder === 'copy') return 'copy';
  if (videoEncoder === 'h264_nvenc') return 'nvenc';
  if (videoEncoder === 'libx264') return 'cpu';
  return undefined;
}

function hasFiniteMetric(metrics, key) {
  return metrics && metrics[key] !== undefined && metrics[key] !== null && Number.isFinite(Number(metrics[key]));
}

function isBitrateShortfallWarning(value) {
  const percent = Number(value);
  return Number.isFinite(percent) && Math.round(percent * 1000) / 1000 >= BITRATE_SHORTFALL_WARNING_PERCENT;
}

function outputCountersReset(previousPoint, metrics) {
  if (metrics && metrics.sessionBoundary) return true;
  if (!previousPoint) return false;
  if (
    previousPoint.rawDropCounterPresent &&
    hasFiniteMetric(previousPoint, 'rawDroppedFrames') &&
    hasFiniteMetric(metrics, 'drop') &&
    Number(metrics.drop) < Number(previousPoint.rawDroppedFrames)
  ) return true;
  return ['sizeBytes', 'frame', 'timeSec', 'tcpSentBytes', 'tcpAckedBytes'].some(key => (
    hasFiniteMetric(previousPoint, key) &&
    hasFiniteMetric(metrics, key) &&
    Number(metrics[key]) < Number(previousPoint[key])
  ));
}

function transportDeliveryMetrics(history, metrics, timestamp) {
  const source = String(metrics && metrics.transportMetricSource || '');
  const sampleAvailable = Boolean(metrics && metrics.transportSampleAvailable);
  const currentAckedBytes = Number(metrics && metrics.tcpAckedBytes);
  if (source !== 'tcp-acked' || !sampleAvailable || !Number.isFinite(currentAckedBytes)) {
    return {
      status: metrics && metrics.transportSampleStatus === 'sampling' ? 'sampling' : 'unavailable',
      bitrateKbps: null,
      sampleElapsedSec: 0,
      transportShortfallPercent: null,
    };
  }
  if (!history.length) {
    return { status: 'sampling', bitrateKbps: null, sampleElapsedSec: 0, transportShortfallPercent: null };
  }
  const previousPoint = history[history.length - 1];
  if (outputCountersReset(previousPoint, metrics)) {
    return { status: 'sampling', bitrateKbps: null, sampleElapsedSec: 0, transportShortfallPercent: null };
  }

  const targetTime = Number(timestamp) - BYTE_RATE_WINDOW_MS;
  const processSessionId = String(metrics && metrics.processSessionId || '');
  let anchor = null;
  let anchorDistance = Number.POSITIVE_INFINITY;
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const point = history[index];
    if (String(point.processSessionId || '') !== processSessionId) break;
    if (
      point.transportMetricSource === 'tcp-acked' &&
      Number.isFinite(Number(point.tcpAckedBytes)) &&
      Number(point.tcpAckedBytes) <= currentAckedBytes &&
      Number(point.time) < Number(timestamp)
    ) {
      const distance = Math.abs(Number(point.time) - targetTime);
      if (distance < anchorDistance) {
        anchor = point;
        anchorDistance = distance;
      }
    }
    if (point.counterReset || point.sessionBoundary) break;
  }
  if (!anchor || Number(timestamp) - Number(anchor.time) < BYTE_RATE_WINDOW_MS - 500 || anchorDistance > BYTE_RATE_ANCHOR_TOLERANCE_MS) {
    return { status: 'sampling', bitrateKbps: null, sampleElapsedSec: 0, transportShortfallPercent: null };
  }

  const elapsedMs = Number(timestamp) - Number(anchor.time);
  if (elapsedMs <= 0) {
    return { status: 'sampling', bitrateKbps: null, sampleElapsedSec: 0, transportShortfallPercent: null };
  }
  const bitrateKbps = ((currentAckedBytes - Number(anchor.tcpAckedBytes)) * 8) / elapsedMs;
  const expectedBitrateKbps = finiteNumber(metrics && metrics.expectedBitrateKbps);
  if (expectedBitrateKbps <= 0) {
    return {
      status: 'available',
      bitrateKbps,
      sampleElapsedSec: elapsedMs / 1000,
      transportShortfallPercent: null,
    };
  }

  const deliveryRatio = Math.max(0, Math.min(1, bitrateKbps / expectedBitrateKbps));
  return {
    status: 'available',
    bitrateKbps,
    deliveryRatio,
    transportShortfallPercent: (1 - deliveryRatio) * 100,
    sampleElapsedSec: elapsedMs / 1000,
  };
}

function filterMemoryHistory(points, { now = Date.now(), rangeSec = 900, from, to, maxPoints = 1200 } = {}) {
  const exact = Number.isFinite(Number(from)) && Number.isFinite(Number(to));
  const end = exact ? Number(to) : Number(now);
  const start = exact ? Number(from) : end - Math.max(0, Number(rangeSec) || 0) * 1000;
  return downsample(
    (points || []).filter(point => Number(point.time) >= start && Number(point.time) <= end),
    maxPoints,
  ).map(sanitizeMonitorPoint);
}

function recentDropToleranceFrames(expectedFrameDelta) {
  const expected = finiteNumber(expectedFrameDelta);
  if (expected <= 0) return 0;
  return Math.max(3, Math.round(expected * 0.02));
}

function latestRawDropPoint(history, metrics) {
  if (!history.length || metrics.sessionBoundary) return null;
  const processSessionId = metrics.processSessionId ? String(metrics.processSessionId) : undefined;
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const point = history[index];
    if (processSessionId) {
      if (point.processSessionId !== processSessionId) break;
    } else if (point.processSessionId) {
      break;
    }
    if (point.rawDropCounterPresent && hasFiniteMetric(point, 'rawDroppedFrames')) return point;
    if (point.sessionBoundary || point.counterReset) break;
  }
  return null;
}

function networkDropMetrics(previousPoint, metrics, timestamp, counterReset = false, transport = null) {
  const currentSessionId = String(metrics && metrics.processSessionId || '');
  const previousSessionId = String(previousPoint && previousPoint.processSessionId || '');
  const compatiblePrevious = Boolean(
    previousPoint &&
    Number(previousPoint.dropMetricVersion) === 2 &&
    !counterReset &&
    currentSessionId === previousSessionId
  );
  const previousDroppedExact = compatiblePrevious
    ? finiteNumber(previousPoint.networkDroppedFramesExact, finiteNumber(previousPoint.networkDroppedFrames))
    : 0;
  const previousExpected = compatiblePrevious ? finiteNumber(previousPoint.networkExpectedFrames) : 0;
  const previousDelivered = compatiblePrevious ? finiteNumber(previousPoint.networkDeliveredFrames) : 0;
  let networkDropDeltaExact = 0;
  let expectedFrameDelta = 0;
  let deliveredFrameDelta = 0;
  const relayTransport = Boolean(metrics && metrics.relayTransport);
  const targetFps = finiteNumber(metrics && metrics.targetFps);
  const expectedBitrateKbps = finiteNumber(metrics && metrics.expectedBitrateKbps);
  const currentRelayDroppedBytes = finiteNumber(metrics && metrics.relayDroppedBytes, Number.NaN);
  const previousRelayDroppedBytes = finiteNumber(previousPoint && previousPoint.relayDroppedBytes, Number.NaN);
  const networkDropAvailable = Boolean(
    relayTransport
    && Number.isFinite(currentRelayDroppedBytes)
    && targetFps > 0
    && expectedBitrateKbps > 0
  );

  if (compatiblePrevious && targetFps > 0) {
    const elapsedMs = Number(timestamp) - Number(previousPoint.time);
    if (elapsedMs >= 250 && elapsedMs <= 2500) {
      expectedFrameDelta = targetFps * elapsedMs / 1000;
    }
  }

  if (
    compatiblePrevious
    && networkDropAvailable
    && Number.isFinite(previousRelayDroppedBytes)
    && currentRelayDroppedBytes >= previousRelayDroppedBytes
  ) {
    const skippedBytes = currentRelayDroppedBytes - previousRelayDroppedBytes;
    const bytesPerFrame = expectedBitrateKbps * 1000 / 8 / targetFps;
    if (bytesPerFrame > 0) networkDropDeltaExact = skippedBytes / bytesPerFrame;
  }
  expectedFrameDelta = Math.max(expectedFrameDelta, networkDropDeltaExact);
  deliveredFrameDelta = Math.max(0, expectedFrameDelta - networkDropDeltaExact);
  const networkLossActive = networkDropDeltaExact > 0;

  const networkDroppedFramesExact = previousDroppedExact + networkDropDeltaExact;
  const networkDroppedFrames = Math.round(networkDroppedFramesExact);
  const previousDropped = Math.round(previousDroppedExact);
  const networkDropDelta = Math.max(0, networkDroppedFrames - previousDropped);
  const networkExpectedFrames = previousExpected + expectedFrameDelta;
  const networkDeliveredFrames = previousDelivered + deliveredFrameDelta;
  return {
    networkDropDelta,
    networkDropDeltaExact,
    networkExpectedDelta: expectedFrameDelta,
    networkDeliveredDelta: deliveredFrameDelta,
    networkDroppedFrames,
    networkDroppedFramesExact,
    networkExpectedFrames,
    networkDeliveredFrames,
    networkEstimateReady: networkDropAvailable,
    networkDropAvailable,
    networkLossActive,
    networkDropRatePercent: networkExpectedFrames > 0
      ? (networkDroppedFramesExact / networkExpectedFrames) * 100
      : 0,
  };
}

function outputDropMetrics(previousPoint, metrics, previousRawPoint = null) {
  const targetFps = finiteNumber(metrics && metrics.targetFps);
  let counterReset = outputCountersReset(previousPoint, metrics);
  if (
    !counterReset &&
    hasFiniteMetric(metrics, 'drop') &&
    previousRawPoint &&
    Number(metrics.drop) < Number(previousRawPoint.rawDroppedFrames)
  ) counterReset = true;
  const previousDropped = counterReset ? 0 : finiteNumber(previousPoint && previousPoint.totalDroppedFrames);
  const hasRawDropCounter = hasFiniteMetric(metrics, 'drop');
  const frame = hasFiniteMetric(metrics, 'frame') ? Number(metrics.frame) : Number.NaN;

  if (hasRawDropCounter) {
    const droppedFrames = Math.max(0, Number(metrics.drop));
    const previousRaw = !counterReset && previousRawPoint
      ? finiteNumber(previousRawPoint.rawDroppedFrames)
      : 0;
    const dropDelta = Math.max(0, droppedFrames - previousRaw);
    const deliveredFrames = Number.isFinite(frame)
      ? Math.max(0, frame)
      : (counterReset ? 0 : finiteNumber(previousPoint && previousPoint.deliveredFrames));
    const totalFrames = deliveredFrames + droppedFrames;
    return {
      droppedFrames,
      dropRatePercent: totalFrames > 0 ? (droppedFrames / totalFrames) * 100 : 0,
      dropDelta,
      frameDelta: Number.isFinite(frame) && !counterReset && hasFiniteMetric(previousPoint, 'frame')
        ? Math.max(0, frame - Number(previousPoint.frame))
        : 0,
      deliveredFrames,
      rawDropCounterPresent: true,
      counterReset,
    };
  }

  const timeSec = hasFiniteMetric(metrics, 'timeSec') ? Number(metrics.timeSec) : Number.NaN;
  if (targetFps > 0 && Number.isFinite(frame) && Number.isFinite(timeSec)) {
    const previousFrame = Number.isFinite(finiteNumber(previousPoint && previousPoint.frame, Number.NaN))
      ? finiteNumber(previousPoint && previousPoint.frame)
      : 0;
    const previousTimeSec = Number.isFinite(finiteNumber(previousPoint && previousPoint.timeSec, Number.NaN))
      ? finiteNumber(previousPoint && previousPoint.timeSec)
      : 0;
    const frameDelta = Math.max(0, frame - previousFrame);
    const timeDelta = Math.max(0, timeSec - previousTimeSec);
    const expectedDelta = Math.max(0, Math.round(timeDelta * targetFps));
    const dropDelta = Math.max(0, expectedDelta - frameDelta);
    const droppedFrames = previousDropped + dropDelta;
    const deliveredFrames = counterReset ? Math.max(0, frame) : finiteNumber(previousPoint && previousPoint.deliveredFrames) + frameDelta;
    const totalFrames = deliveredFrames + droppedFrames;
    return {
      droppedFrames,
      dropRatePercent: totalFrames > 0 ? (droppedFrames / totalFrames) * 100 : 0,
      dropDelta,
      frameDelta,
      expectedFrameDelta: expectedDelta,
      deliveredFrames,
      rawDropCounterPresent: false,
      counterReset,
    };
  }

  return {
    droppedFrames: previousDropped,
    dropRatePercent: finiteNumber(previousPoint && previousPoint.totalDropRatePercent),
    dropDelta: 0,
    frameDelta: 0,
    deliveredFrames: counterReset ? 0 : finiteNumber(previousPoint && previousPoint.deliveredFrames),
    rawDropCounterPresent: false,
    counterReset,
  };
}

function dropMetricsForSpan(firstPoint, lastPoint, targetFps, windowSec) {
  const first = firstPoint || {};
  const last = lastPoint || {};
  if (Number(last.dropMetricVersion) === 2) {
    const sameSession = String(first.processSessionId || '') === String(last.processSessionId || '');
    const firstDropped = sameSession && Number(first.dropMetricVersion) === 2
      ? finiteNumber(first.networkDroppedFrames)
      : 0;
    const firstExpected = sameSession && Number(first.dropMetricVersion) === 2
      ? finiteNumber(first.networkExpectedFrames)
      : 0;
    const droppedFrames = Math.max(0, finiteNumber(last.networkDroppedFrames) - firstDropped);
    const expectedFrameDelta = Math.max(0, finiteNumber(last.networkExpectedFrames) - firstExpected);
    const firstFrame = finiteNumber(first.frame, Number.NaN);
    const lastFrame = finiteNumber(last.frame, Number.NaN);
    const firstTimeSec = finiteNumber(first.timeSec, Number.NaN);
    const lastTimeSec = finiteNumber(last.timeSec, Number.NaN);
    const frameDelta = Number.isFinite(firstFrame) && Number.isFinite(lastFrame) && lastFrame >= firstFrame
      ? lastFrame - firstFrame
      : Math.max(0, expectedFrameDelta - droppedFrames);
    const spanSec = Number.isFinite(firstTimeSec) && Number.isFinite(lastTimeSec) && lastTimeSec > firstTimeSec
      ? lastTimeSec - firstTimeSec
      : Math.max(0, (Number(last.time) - Number(first.time)) / 1000);
    return {
      droppedFrames,
      dropRatePercent: expectedFrameDelta > 0 ? (droppedFrames / expectedFrameDelta) * 100 : 0,
      frameDelta,
      expectedFrameDelta,
      measuredFps: spanSec > 0 ? frameDelta / spanSec : finiteNumber(last.measuredFps || last.fps),
      spanSec,
      windowSec,
    };
  }
  if (last.rawDropCounterPresent) {
    const firstDrop = first.rawDropCounterPresent ? finiteNumber(first.rawDroppedFrames) : 0;
    const droppedFrames = Math.max(0, finiteNumber(last.rawDroppedFrames) - firstDrop);
    const firstFrame = finiteNumber(first.frame, Number.NaN);
    const lastFrame = finiteNumber(last.frame, Number.NaN);
    const firstTimeSec = finiteNumber(first.timeSec, Number.NaN);
    const lastTimeSec = finiteNumber(last.timeSec, Number.NaN);
    const frameDelta = Number.isFinite(firstFrame) && Number.isFinite(lastFrame) && lastFrame >= firstFrame
      ? lastFrame - firstFrame
      : 0;
    const timeDelta = Number.isFinite(firstTimeSec) && Number.isFinite(lastTimeSec) && lastTimeSec > firstTimeSec
      ? lastTimeSec - firstTimeSec
      : 0;
    const totalFrames = frameDelta + droppedFrames;
    return {
      droppedFrames,
      dropRatePercent: totalFrames > 0 ? (droppedFrames / totalFrames) * 100 : 0,
      frameDelta,
      expectedFrameDelta: frameDelta + droppedFrames,
      measuredFps: timeDelta > 0 ? frameDelta / timeDelta : finiteNumber(last.measuredFps || last.fps),
      spanSec: timeDelta,
      windowSec,
    };
  }
  const fps = finiteNumber(targetFps || last.targetFps);
  if (fps <= 0) {
    return {
      droppedFrames: finiteNumber(last.dropDelta),
      dropRatePercent: finiteNumber(last.dropRatePercent),
      frameDelta: finiteNumber(last.frameDelta),
      expectedFrameDelta: finiteNumber(last.expectedFrameDelta),
      measuredFps: finiteNumber(last.fps),
      windowSec,
    };
  }

  const firstFrame = finiteNumber(first.frame, Number.NaN);
  const lastFrame = finiteNumber(last.frame, Number.NaN);
  const firstTimeSec = finiteNumber(first.timeSec, Number.NaN);
  const lastTimeSec = finiteNumber(last.timeSec, Number.NaN);
  if (
    Number.isFinite(firstFrame) &&
    Number.isFinite(lastFrame) &&
    Number.isFinite(firstTimeSec) &&
    Number.isFinite(lastTimeSec) &&
    lastFrame >= firstFrame &&
    lastTimeSec > firstTimeSec
  ) {
    const timeDelta = lastTimeSec - firstTimeSec;
    const frameDelta = Math.max(0, lastFrame - firstFrame);
    const expectedFrameDelta = Math.max(0, Math.round(timeDelta * fps));
    const rawDroppedFrames = Math.max(0, expectedFrameDelta - frameDelta);
    const toleranceFrames = recentDropToleranceFrames(expectedFrameDelta);
    const droppedFrames = rawDroppedFrames <= toleranceFrames ? 0 : rawDroppedFrames;
    return {
      droppedFrames,
      dropRatePercent: expectedFrameDelta > 0 ? (droppedFrames / expectedFrameDelta) * 100 : 0,
      frameDelta,
      expectedFrameDelta,
      measuredFps: timeDelta > 0 ? frameDelta / timeDelta : 0,
      spanSec: timeDelta,
      windowSec,
    };
  }

  return {
    droppedFrames: finiteNumber(last.dropDelta),
    dropRatePercent: finiteNumber(last.dropRatePercent),
    frameDelta: finiteNumber(last.frameDelta),
    expectedFrameDelta: finiteNumber(last.expectedFrameDelta),
    measuredFps: finiteNumber(last.fps),
    windowSec,
  };
}

const encodingRanges = {
  bitrateKbps:[100,200000], maxBitrateKbps:[100,400000], bufferSizeKbps:[100,800000],
  audioBitrateKbps:[64,512], crf:[0,51], keyframeSec:[0.5,10,0.5], bFrames:[0,4], referenceFrames:[1,16],
};
const encodingChoices = {
  videoEncoder:['auto','libx264','h264_nvenc','h264_qsv','h264_amf'],
  rateControl:['cbr','vbr','abr','crf'], outputResolution:['640x360','854x480','1280x720','1920x1080'],
  fps:['25','30','50','59.94','60'], profile:['baseline','main','high'],
  level:['auto','3.1','4.0','4.1','4.2','5.0','5.1','5.2','6.0','6.1','6.2'],
  preset:['p1','p2','p3','p4','p5','p6','p7','ultrafast','superfast','veryfast','faster','fast','medium','slow','slower','veryslow','speed','balanced','quality'],
  tune:['none','ll','ull','hq','lossless','zerolatency','film','animation','grain'],
  multipass:['disabled','qres','fullres'],
};

function encodingChanges(changes) {
  const fail = message => { throw Object.assign(new Error(message),{statusCode:400}); };
  if (!changes || typeof changes !== 'object' || Array.isArray(changes) || !Object.keys(changes).length) fail('没有可应用的编码修改');
  const live = {}, video = {};
  for (const [key,value] of Object.entries(changes)) {
    if (Object.hasOwn(encodingRanges,key)) {
      const [min,max,step=1] = encodingRanges[key];
      if (!Number.isFinite(value) || value<min || value>max || !Number.isInteger(value/step)) fail('编码参数超出可用范围');
    } else if (!Object.hasOwn(encodingChoices,key) || !encodingChoices[key].includes(value)) {
      fail('该参数不能在当前直播连接中修改');
    }
    if (key==='audioBitrateKbps') continue;
    if (key==='outputResolution' || key==='fps') video[key]=value;
    else live[key]=value;
  }
  return base => {
    const result={...base,live:{...base?.live,...live},video:{...base?.video,...video}};
    if (changes.audioBitrateKbps!==undefined) {
      const tracks=[...(base?.audio?.tracks || [])];
      tracks[0]={...tracks[0],bitrateKbps:changes.audioBitrateKbps};
      result.audio={...base?.audio,tracks};
    }
    return result;
  };
}

// DeckLink logs signal recovery at the input, before the encoder drains the
// invalid pictures already in its queue. On a slow lock, wait for the next
// clean IDR after that queue (and any cloned audio-advance frames) has drained.
function captureSignalGate(transition, source, settings) {
  let lostAt = null;
  let timer;
  const cancel = () => { clearTimeout(timer); timer = undefined; };
  return {
    lost() {
      cancel();
      lostAt = performance.now();
      transition.setSignalLost(true);
    },
    recovered(message) {
      cancel();
      const frame = Number(/#(\d+)/.exec(message || '')?.[1]);
      const slow = lostAt !== null && source.capture?.backend === 'decklink' &&
        (performance.now() - lostAt >= 320 || frame >= 20);
      lostAt = null;
      if (!slow) return transition.setSignalLost(false);
      const clonedMs = Math.max(0, -(settings.audio?.offsetMs || 0));
      const fps = Number(settings.video?.fps) || 30;
      const queueMs = 250 + Math.ceil(1000 * ((settings.live?.lookahead ? 20 : 0) +
        Number(settings.live?.bFrames || 0)) / fps);
      timer = setTimeout(() => transition.setSignalLost(false), queueMs + clonedMs);
      timer.unref?.();
    },
    cancel,
  };
}

function sceneWarmupMs(source, plan) {
  if (!source.sceneId || plan.videoEncoder === 'copy') return 0;
  return source.type === 'capture' ? 180 : 360;
}

function effectiveOutputFps(recentDrop, latestPoint) {
  const measuredFps = finiteNumber(recentDrop && recentDrop.measuredFps);
  const baseFps = measuredFps > 0
    ? measuredFps
    : (finiteNumber(latestPoint && latestPoint.fps) || 0);
  if (baseFps <= 0) return 0;
  const dropRate = finiteNumber(recentDrop && recentDrop.dropRatePercent);
  if (dropRate <= 0) return baseFps;
  return baseFps * Math.max(0, 1 - Math.min(100, dropRate) / 100);
}

function reportInputSnapshot(input = {}) {
  const type = String(input.type || '');
  if (type === 'room') return { type, roomId: input.roomId || '' };
  if (type === 'capture') {
    const capture = input.capture || {};
    return {
      type,
      capture: {
        backend: capture.backend || 'v4l2',
        device: capture.device || '',
        videoDevice: capture.videoDevice || '',
        formatCode: capture.formatCode || 'auto',
      },
    };
  }
  if (type === 'file' || type === 'playlist') {
    return { type, mediaId: input.mediaId || '', mediaIds: (input.mediaIds || []).slice() };
  }
  if (type === 'scene') return { type, sceneId: input.sceneId || '' };
  return { type };
}

function reportPipelineSnapshot(pipeline = {}) {
  return {
    id: pipeline.id || '',
    name: pipeline.name || pipeline.id || '',
    mode: pipeline.mode || '',
    sourceId: pipeline.sourceId || '',
    input: reportInputSnapshot(pipeline.input || {}),
    settings: JSON.parse(JSON.stringify(pipeline.settings || {})),
  };
}

function reportSourceSnapshot(source = {}) {
  return {
    id: source.id || '',
    name: source.name || '',
    type: source.type || '',
    roomId: source.roomId || '',
  };
}

function reportDestinationSnapshot(destination = {}) {
  return {
    id: destination.id || '',
    name: destination.name || destination.id || '',
    protocol: destination.protocol || destination.type || 'rtmp',
    type: destination.type || '',
    enabled: destination.enabled !== false,
  };
}

function sameSignal(a, b) {
  if (!a || !b) return false;
  if (a.sceneId && a.sceneId === b.sceneId) return true;
  if (a.type === 'capture' && b.type === 'capture') {
    const key = captureInputResource({ input: a })?.key;
    return Boolean(key && key === captureInputResource({ input: b })?.key);
  }
  if (a.roomId && a.roomId === b.roomId) return true;
  if (a.url && a.url === b.url) return true;
  if (a.path && a.path === b.path) return true;
  return Boolean(a.mediaIds?.some(id => b.mediaIds?.includes(id)));
}

class ProcessManager {
  constructor({
    rootDir,
    store,
    historyStore = null,
    prepareSlideshow = prepareSlideshowCache,
    prepareFallbackImage = prepareFallbackImageAsset,
    checkNvenc = null,
    checkEncoder = null,
    checkDecklink = null,
    mediaBinaries = resolveMediaBinaries(),
    spawnProcess = spawn,
    scheduleInterval = setInterval,
    clearScheduledInterval = clearInterval,
    scheduleTimeout = setTimeout,
    clearScheduledTimeout = clearTimeout,
    probeSource = null,
    scheduleRecoveryInterval = scheduleInterval,
    clearScheduledRecoveryInterval = clearScheduledInterval,
    now = Date.now,
    tcpStatsCollector = null,
    liveDelayFactory = null,
    liveDelayMemoryBudget = null,
    createLogWriter = createRotatingLogWriter,
    historyQueryCoordinator = null,
  }) {
    this.rootDir = rootDir;
    this.store = store;
    this.logDir = path.join(rootDir, 'data', 'logs');
    ensureDir(this.logDir);
    this.sessions = new Map();
    this.pendingPipelineRestarts = new Map();
    this.pendingPipelineShutdowns = new Map();
    this.outputHistory = new Map();
    this.decklinkCheckCache = new Map();
    this.outputProcessSequence = 0;
    this.activeLogFiles = new Set();
    this.closingLogSessions = new Set();
    this.historyStore = historyStore || new MonitorHistoryStore({ rootDir });
    this.historyQueryCoordinator = historyQueryCoordinator || new MonitorHistoryQueryCoordinator({
      historyDir: path.join(rootDir, 'data', 'monitor-history'),
    });
    this.prepareSlideshow = prepareSlideshow;
    this.prepareFallbackImage = prepareFallbackImage;
    this.mediaBinaries = mediaBinaries;
    this.spawnProcess = spawnProcess;
    this.checkNvenc = checkNvenc || (() => checkNvencAvailability(undefined, this.mediaBinaries));
    this.checkEncoder = checkEncoder || (encoder => checkEncoderAvailability(encoder, undefined, this.mediaBinaries));
    this.checkDecklink = checkDecklink || (source => checkDecklinkAvailability(source, undefined, this.mediaBinaries));
    this.nvencReady = false;
    this.readyHardwareEncoders = new Set();
    this.scheduleInterval = scheduleInterval;
    this.clearScheduledInterval = clearScheduledInterval;
    this.scheduleTimeout = scheduleTimeout;
    this.clearScheduledTimeout = clearScheduledTimeout;
    this.probeSource = probeSource || (source => this.probeSourceWithFFprobe(source));
    this.scheduleRecoveryInterval = scheduleRecoveryInterval;
    this.clearScheduledRecoveryInterval = clearScheduledRecoveryInterval;
    this.now = now;
    this.tcpStatsCollector = tcpStatsCollector || new TcpSocketStatsCollector();
    this.liveDelayFactory = liveDelayFactory || (options => new LiveDelayBuffer(options));
    this.liveDelayMemoryBudget = liveDelayMemoryBudget || new LiveDelayMemoryBudget(DEFAULT_MAX_BUFFERED_BYTES);
    this.createLogWriter = createLogWriter;
    this.historyMaxAgeMs = 60 * 60 * 1000;
    if (typeof this.store.resetTransientPipelineStatuses === 'function') {
      this.store.resetTransientPipelineStatuses();
    }
    this.recoverInterruptedPipelineRuns();
  }

  recoverInterruptedPipelineRuns() {
    if (typeof this.store.update !== 'function') return;
    const currentState = typeof this.store.getState === 'function' ? this.store.getState() : {};
    if (!(currentState.pipelineRuns || []).some(run => run && run.status === 'running')) return;
    const endedAt = new Date(this.now()).toISOString();
    this.store.update(state => {
      state.pipelineRuns = (state.pipelineRuns || []).map(run => (
        run && run.status === 'running'
          ? { ...run, status: 'interrupted', outcome: 'service-restart', endedAt }
          : run
      ));
      return state;
    });
  }

  createPipelineRun(session, pipeline, destinations) {
    const run = {
      id: createId('run'),
      pipelineId: session.pipelineId,
      pipeline: reportPipelineSnapshot(pipeline),
      source: reportSourceSnapshot(session.source),
      destinations: destinations.map(reportDestinationSnapshot),
      startedAt: new Date(session.startedAt).toISOString(),
      endedAt: '',
      status: 'running',
      outcome: '',
      stopMode: '',
      active: null,
      outputs: [],
      program: session.program ? { ...session.program } : null,
    };
    if (typeof this.store.update === 'function') {
      this.store.update(state => {
        state.pipelineRuns = [...(state.pipelineRuns || []), run].slice(-500);
        return state;
      });
    }
    return run.id;
  }

  finalizePipelineRun(session, { stopMode = 'discard', outcome = 'stopped' } = {}) {
    if (!session || !session.runId || session.runFinalized || typeof this.store.update !== 'function') return;
    const endedAtMs = this.now();
    let active = null;
    try { active = this.describeSession(session, { now: endedAtMs, historyMode: 'none' }); } catch {}
    const snapshotOutputs = Array.isArray(session.reportOutputSnapshot) ? session.reportOutputSnapshot : [];
    const outputSource = snapshotOutputs.length ? snapshotOutputs : (active && active.outputs || []);
    const outputs = outputSource.map(({ history, ...output }) => ({
      ...output,
      lastOperationalStatus: output.status || 'running',
      status: 'stopped',
      uptimeSec: Math.max(0, Math.floor((endedAtMs - session.startedAt) / 1000)),
    }));
    const endedAt = new Date(endedAtMs).toISOString();
    this.store.update(state => {
      state.pipelineRuns = (state.pipelineRuns || []).map(run => (
        run.id === session.runId
          ? {
              ...run,
              endedAt,
              status: outcome,
              outcome,
              stopMode,
              active: active ? { ...active, status: outcome, outputs } : null,
              outputs,
              program: active && active.program || run.program || null,
            }
          : run
      ));
      return state;
    });
    session.runFinalized = true;
  }

  appendLog(state, line) {
    if (!state || !state.logWriter) return;
    state.logFile = state.logWriter.append(line);
  }

  runLogWriterFor(session, logName) {
    const prefix = path.basename(String(logName || ''), '.log');
    if (!prefix) throw new Error('日志文件名无效');
    let writer = session && session.logWriters && session.logWriters.get(prefix);
    if (!writer) {
      writer = this.createLogWriter({
        dir: this.logDir,
        prefix,
        now: this.now,
        onRotate: (oldFile, newFile) => {
          if (oldFile) this.activeLogFiles.delete(oldFile);
          this.activeLogFiles.add(newFile);
        },
      });
      if (session && session.logWriters) session.logWriters.set(prefix, writer);
    }
    return writer;
  }

  finalizeRunLogs(session) {
    if (!session || !session.logWriters || !session.logWriters.size) return;
    const endCompact = compactUtcTimestamp(this.now());
    for (const writer of session.logWriters.values()) {
      const currentFile = writer.currentFile;
      if (currentFile && typeof currentFile === 'string' && path.basename(currentFile)) {
        this.activeLogFiles.delete(currentFile);
        if (!/~\d{8}T\d{6}Z\.log$/.test(path.basename(currentFile))) {
          const renamed = currentFile.replace(/\.log$/, `~${endCompact}.log`);
          try { fs.renameSync(currentFile, renamed); } catch {}
        }
      }
      try { writer.close(); } catch {}
    }
    session.logWriters.clear();
  }

  finalizeRunLogsAfter(session, shutdowns = []) {
    if (!session) return Promise.resolve([]);
    this.closingLogSessions.add(session);
    let timeout = null;
    const deadline = new Promise(resolve => {
      timeout = this.scheduleTimeout(() => resolve([]), LOG_FINALIZE_TIMEOUT_MS);
      if (timeout && typeof timeout.unref === 'function') timeout.unref();
    });
    return Promise.race([
      Promise.allSettled(Array.isArray(shutdowns) ? shutdowns : []),
      deadline,
    ]).finally(() => {
      if (timeout) this.clearScheduledTimeout(timeout);
      try { this.finalizeRunLogs(session); } finally {
        this.closingLogSessions.delete(session);
      }
    });
  }

  getActiveLogFiles() {
    const files = new Set();
    const sessions = new Set(this.closingLogSessions);
    for (const session of this.sessions.values()) {
      if (!['stopped', 'error'].includes(session && session.status)) sessions.add(session);
    }
    for (const session of sessions) {
      for (const writer of session && session.logWriters && session.logWriters.values() || []) {
        if (writer && typeof writer.currentFile === 'string' && writer.currentFile) {
          files.add(writer.currentFile);
        }
      }
    }
    return Array.from(files);
  }

  ensureNvencAvailable() {
    this.ensureEncoderAvailable('h264_nvenc');
  }

  ensureEncoderAvailable(encoder) {
    const id = String(encoder || '').trim();
    if (!id || this.readyHardwareEncoders.has(id)) return;
    const result = id === 'h264_nvenc' ? this.checkNvenc() : this.checkEncoder(id);
    if (!result || !result.ok) {
      const diagnostic = String(result && result.diagnostic || '').trim() || '编码测试失败';
      if (id === 'h264_nvenc') {
        throw new Error(`NVIDIA NVENC 不可用：${diagnostic}。请检查驱动、GPU 可见性和 FFmpeg h264_nvenc 支持，或显式选择 libx264 进行 CPU 编码。`);
      }
      const label = {
        h264_qsv: 'Intel Quick Sync',
        h264_amf: 'AMD AMF',
      }[id] || id;
      throw new Error(`${label} 不可用：${diagnostic}。请检查硬件、驱动和 FFmpeg 编码器支持，或选择 libx264 软件编码。`);
    }
    this.readyHardwareEncoders.add(id);
    if (id === 'h264_nvenc') this.nvencReady = true;
  }

  ensureEncodingPlanAvailable(encodingPlan) {
    const encoder = encodingPlan && encodingPlan.videoEncoder;
    if (['h264_nvenc', 'h264_qsv', 'h264_amf'].includes(encoder)) this.ensureEncoderAvailable(encoder);
  }

  ensureDecklinkAvailable(source) {
    if (!source || source.type !== 'capture' || source.capture && source.capture.backend !== 'decklink') return;
    const capture = source.capture || {};
    const cacheKey = `${String(capture.device || '').trim()}|${String(capture.formatCode || 'auto').trim()}`;
    const cached = this.decklinkCheckCache.get(cacheKey);
    // 启动前同步枚举（ffmpeg -sources decklink / -list_formats）会短暂占用 DeckLink，
    // 导致紧接着的 -f decklink -i 打开输入失败（Cannot enable video input），
    // 进而触发 1 秒间隔重试，把启动拖慢到 3 秒以上。
    // 因此缓存未命中时不再重复枚举，设备/格式由 FFmpeg 启动时自行校验；
    // 缓存结果可由 /api/devices 等安全时机填充（见 refreshDecklinkCheckCache）。
    if (!cached || this.now() - cached.at >= DECKLINK_CHECK_TTL_MS) return;
    const result = cached.result;
    if (!result || !result.ok) {
      const diagnostic = String(result && result.diagnostic || '').trim() || '设备或输入格式检测失败';
      throw new Error(`Blackmagic DeckLink 不可用：${diagnostic}。请检查 Desktop Video 驱动、设备连接、输入制式和 FFmpeg DeckLink 支持。`);
    }
  }

  refreshDecklinkCheckCache(source) {
    if (!source || source.type !== 'capture' || source.capture && source.capture.backend !== 'decklink') return;
    const capture = source.capture || {};
    const cacheKey = `${String(capture.device || '').trim()}|${String(capture.formatCode || 'auto').trim()}`;
    try {
      const result = this.checkDecklink(source);
      this.decklinkCheckCache.set(cacheKey, { at: this.now(), result });
    } catch {
      this.decklinkCheckCache.delete(cacheKey);
    }
  }

  probeSourceWithFFprobe(source) {
    return new Promise(resolve => {
      const isDecklink = source && source.type === 'capture'
        && source.capture && source.capture.backend === 'decklink';
      let completed = false;
      let timeout = null;
      const finish = result => {
        if (completed) return;
        completed = true;
        if (timeout) clearTimeout(timeout);
        resolve(Boolean(result));
      };
      let proc;
      try {
        const inputArgs = buildInputArgs(source, { forProbe: true });
        const command = isDecklink ? this.mediaBinaries.ffmpeg : this.mediaBinaries.ffprobe;
        const args = isDecklink
          ? [
            '-nostdin', '-v', 'error',
            ...inputArgs,
            '-map', '0:v:0',
            '-frames:v', '1',
            '-f', 'null', '-',
          ]
          : [
            '-v', 'error',
            '-show_entries', 'stream=codec_type',
            '-of', 'default=nw=1',
            ...inputArgs,
          ];
        proc = this.spawnProcess(command, args, { stdio: ['ignore', 'ignore', 'ignore'] });
      } catch {
        finish(false);
        return;
      }
      timeout = setTimeout(() => {
        try { proc.kill('SIGTERM'); } catch {}
        finish(false);
      }, isDecklink ? 5000 : isRtmpPull(source) ? 8500 : 2000);
      if (timeout && typeof timeout.unref === 'function') timeout.unref();
      proc.once('exit', code => finish(code === 0));
      proc.once('error', () => finish(false));
    });
  }

  spawnFFmpeg(role, id, args, logName, onMetric, onExit, options = {}) {
    const startedAt = Date.now();
    const gracefulStop = options.gracefulStop === true;
    const proc = this.spawnProcess(this.mediaBinaries.ffmpeg, args, {
      stdio: [gracefulStop || options.inputData ? 'pipe' : 'ignore', 'ignore', 'pipe'],
    });
    const state = {
      role,
      id,
      pid: proc.pid,
      status: 'starting',
      args,
      logFile: '',
      startedAt,
      metrics: {},
      lastError: '',
      collectingOutputStreams: false,
      estimatedBitrateKbps: 0,
      estimatedFps: 0,
      udpOverruns: 0,
      corruptPackets: 0,
      progressAccumulator: createFFmpegProgressAccumulator(),
    };
    if (options.inputData) {
      proc.stdin.on('error', () => { /* An encoder which rejects the frame also exits. */ });
      proc.stdin.end(options.inputData);
    }
    const logPrefix = path.basename(String(logName || ''), '.log');
    const sharedLogWriter = options.logWriter;
    if (sharedLogWriter) {
      state.logWriter = sharedLogWriter;
      state.logFile = sharedLogWriter.currentFile || '';
    } else {
      state.logWriter = this.createLogWriter({
        dir: this.logDir,
        prefix: logPrefix,
        now: this.now,
        onRotate: (oldFile, newFile) => {
          if (oldFile) this.activeLogFiles.delete(oldFile);
          this.activeLogFiles.add(newFile);
          state.logFile = newFile;
        },
      });
    }
    let resolveExit;
    state.exitPromise = new Promise(resolve => { resolveExit = resolve; });

    this.appendLog(state, `\n===== ${new Date().toISOString()} START ${role} ${id} args=${args.length} redacted =====\n`);

    const processStderrRecords = records => {
      for (const raw of records) {
        const trimmed = raw.trim();
        if (!/^(?:frame|size)=/.test(trimmed)) this.appendLog(state, `${raw}\n`);
        if (isRelayTransportWarning(role, args, raw)) {
          if (/circular buffer overrun/i.test(raw)) state.udpOverruns += 1;
          if (/packet corrupt|corrupt input packet/i.test(raw)) state.corruptPackets += 1;
        }
        if (/^Output #\d+/.test(trimmed)) {
          state.collectingOutputStreams = true;
          state.estimatedBitrateKbps = 0;
          state.estimatedFps = 0;
        } else if (/^Input #\d+/.test(trimmed) || /^Stream mapping:/.test(trimmed) || /^frame=|^size=/.test(trimmed)) {
          if (!/^size=|^frame=/.test(trimmed)) state.collectingOutputStreams = false;
        }

        if (state.collectingOutputStreams) {
          const streamInfo = parseFFmpegStreamInfoLine(raw);
          if (streamInfo && streamInfo.bitrateKbps) {
            state.estimatedBitrateKbps += streamInfo.bitrateKbps;
          }
          if (streamInfo && streamInfo.type === 'video' && streamInfo.fps) {
            state.estimatedFps = streamInfo.fps;
          }
        }

        const parsed = parseFFmpegStatsLine(raw);
        if (parsed) {
          if (!parsed.bitrateKbps && state.estimatedBitrateKbps) parsed.bitrateKbps = state.estimatedBitrateKbps;
          if (!parsed.fps && state.estimatedFps) parsed.fps = state.estimatedFps;
          state.status = 'running';
          state.lastError = '';
          const previous = state.metrics;
          state.metrics = mergeFFmpegProgressSnapshot(previous, parsed, {
            udpOverruns: state.udpOverruns,
            corruptPackets: state.corruptPackets,
            updatedAt: new Date().toISOString(),
          });
          if (onMetric) onMetric(state.metrics);
        }
        if (isReportableFFmpegError(role, args, raw)) state.lastError = raw.trim().slice(0, 500);
        if (isSourceFailureMessage(raw)) {
          state.lastSourceError = raw.trim().slice(0, 500);
          if (!state.sourceFailureReported && typeof options.onSourceFailure === 'function') {
            state.sourceFailureReported = true;
            queueMicrotask(() => options.onSourceFailure(state, raw));
          }
        }
        if (/input returned/i.test(raw)) {
          state.lastSourceError = '';
          state.sourceFailureReported = false;
          if (typeof options.onSourceRecovered === 'function') {
            queueMicrotask(() => options.onSourceRecovered(state, raw));
          }
        }
      }
    };

    proc.stderr.on('data', chunk => {
      const text = chunk.toString('utf8');
      processStderrRecords(state.progressAccumulator.push(text));
    });
    proc.stderr.once('end', () => processStderrRecords(state.progressAccumulator.flush()));

    proc.on('exit', (code, signal) => {
      state.status = state.stopping ? 'stopped' : 'exited';
      state.exitCode = code;
      state.signal = signal;
      state.endedAt = Date.now();
      this.appendLog(state, `\n===== ${new Date().toISOString()} EXIT code=${code} signal=${signal || ''} =====\n`);
      if (!options.logWriter) {
        this.activeLogFiles.delete(state.logFile);
        state.logWriter.close();
      }
      resolveExit(state);
      if (onExit) onExit(state);
    });

    const terminate = () => {
      if (['stopped', 'exited'].includes(state.status) || state.terminating) return;
      state.terminating = true;
      try { proc.kill('SIGTERM'); } catch {}
      setTimeout(() => {
        if (!['stopped', 'exited'].includes(state.status)) {
          try { proc.kill('SIGKILL'); } catch {}
        }
      }, 5000).unref();
    };

    state.stop = () => {
      if (state.status === 'stopped' || state.status === 'exited') return;
      state.stopping = true;
      state.status = 'stopping';
      if (gracefulStop && proc.stdin && proc.stdin.writable && !proc.stdin.destroyed) {
        try {
          proc.stdin.write('q\n', error => {
            if (error) terminate();
          });
          setTimeout(terminate, 10000).unref();
          return;
        } catch {}
      }
      terminate();
    };

    return state;
  }

  recordOutputMetric(outputId, metrics, timestamp = Date.now()) {
    if (!outputId || !metrics) return;
    const history = this.outputHistory.get(outputId) || [];
    const previousPoint = history[history.length - 1] || null;
    const processSessionId = metrics.processSessionId ? String(metrics.processSessionId) : undefined;
    const previousSessionId = previousPoint && previousPoint.processSessionId;
    const hasSessionInMemory = history.some(point => point.processSessionId === processSessionId);
    const sessionBoundary = Boolean(processSessionId && processSessionId !== previousSessionId && !hasSessionInMemory);
    const currentMetrics = sessionBoundary ? { ...metrics, sessionBoundary: true } : metrics;
    const encodingMode = currentMetrics.encodingMode;
    const copyMode = encodingMode === 'copy';
    const transport = transportDeliveryMetrics(history, currentMetrics, timestamp);
    const versionTwo = Boolean(processSessionId || Number(currentMetrics.dropMetricVersion) === 2);
    const previousRawPoint = versionTwo ? null : latestRawDropPoint(history, currentMetrics);
    const legacyDrop = versionTwo ? null : outputDropMetrics(previousPoint, currentMetrics, previousRawPoint);
    const counterReset = versionTwo ? outputCountersReset(previousPoint, currentMetrics) : Boolean(legacyDrop.counterReset);
    const network = versionTwo ? networkDropMetrics(previousPoint, currentMetrics, timestamp, counterReset, transport) : null;
    const frame = hasFiniteMetric(currentMetrics, 'frame') ? Number(currentMetrics.frame) : undefined;
    const timeSec = hasFiniteMetric(currentMetrics, 'timeSec') ? Number(currentMetrics.timeSec) : undefined;
    const previousFrame = previousPoint ? Number(previousPoint.frame) : Number.NaN;
    const previousTimeSec = previousPoint ? Number(previousPoint.timeSec) : Number.NaN;
    const targetFpsValue = Number(currentMetrics.targetFps) || 0;
    const fpsCap = targetFpsValue > 0 ? targetFpsValue * FPS_SPIKE_CAP_MULTIPLIER : 0;
    const clampFps = value => {
      const numeric = Number.isFinite(Number(value)) ? Number(value) : 0;
      if (fpsCap > 0 && numeric > fpsCap) return fpsCap;
      return numeric;
    };
    const fallbackMeasuredFps = (
      !sessionBoundary && !counterReset &&
      Number.isFinite(previousFrame) &&
      Number.isFinite(previousTimeSec) &&
      Number.isFinite(timeSec) &&
      Number.isFinite(frame) &&
      timeSec > previousTimeSec &&
      frame >= previousFrame
    ) ? (frame - previousFrame) / (timeSec - previousTimeSec) : (Number(currentMetrics.fps) || 0);
    const continuous = versionTwo && !copyMode && currentMetrics.relayTransport && targetFpsValue > 0;
    const newRate = continuous && previousPoint && previousPoint.targetFps !== targetFpsValue;
    const sameClock = previousPoint && !sessionBoundary && !counterReset && previousSessionId === processSessionId;
    // A long-running remuxer reports an average since startup. Only use media after the rate change.
    const measuredFps = continuous && sameClock && newRate ? 0
      : continuous && sameClock && Number.isFinite(frame) && timeSec === previousTimeSec && frame === previousFrame
        ? (timestamp - (previousPoint.lastFrameAt ?? previousPoint.time) < 2000 ? previousPoint.measuredFps : 0)
        : clampFps(fallbackMeasuredFps);
    const versionTwoFrameDelta = versionTwo && Number.isFinite(frame) && Number.isFinite(previousFrame) && !counterReset
      ? Math.max(0, frame - previousFrame)
      : 0;
    const droppedFrames = versionTwo ? network.networkDroppedFrames : legacyDrop.droppedFrames;
    const dropRatePercent = versionTwo ? network.networkDropRatePercent : legacyDrop.dropRatePercent;
    const actualBitrateAvailable = transport.status === 'available';
    const point = {
      time: timestamp,
      bitrateKbps: actualBitrateAvailable ? transport.bitrateKbps : null,
      reportedBitrateKbps: Number(currentMetrics.bitrateKbps) || 0,
      actualBitrateAvailable,
      actualBitrateStatus: transport.status,
      ...(currentMetrics.transportMetricSource ? { transportMetricSource: currentMetrics.transportMetricSource } : {}),
      ...(hasFiniteMetric(currentMetrics, 'tcpSentBytes') ? { tcpSentBytes: Number(currentMetrics.tcpSentBytes) } : {}),
      ...(hasFiniteMetric(currentMetrics, 'tcpAckedBytes') ? { tcpAckedBytes: Number(currentMetrics.tcpAckedBytes) } : {}),
      ...(hasFiniteMetric(currentMetrics, 'tcpRetransBytes') ? { tcpRetransBytes: Number(currentMetrics.tcpRetransBytes) } : {}),
      fps: continuous ? measuredFps
        : versionTwo && timeSec > 0 && frame > 0 ? clampFps(frame / timeSec) : clampFps(Number(currentMetrics.fps) || 0),
      ...(continuous ? {lastFrameAt:sameClock && frame === previousFrame ? (previousPoint?.lastFrameAt ?? previousPoint?.time ?? timestamp) : timestamp} : {}),
      measuredFps,
      targetFps: Number(currentMetrics.targetFps) || 0,
      expectedBitrateKbps: Number(currentMetrics.expectedBitrateKbps) || 0,
      encodingMode,
      ...(hasFiniteMetric(currentMetrics, 'sizeBytes') ? { sizeBytes: Number(currentMetrics.sizeBytes) } : {}),
      transportShortfallPercent: actualBitrateAvailable && Number.isFinite(Number(transport.transportShortfallPercent))
        ? Number(transport.transportShortfallPercent)
        : null,
      sampleElapsedSec: Number(transport.sampleElapsedSec) || 0,
      udpOverruns: Number(currentMetrics.udpOverruns) || 0,
      corruptPackets: Number(currentMetrics.corruptPackets) || 0,
      relayTransport: Boolean(currentMetrics.relayTransport),
      ...(hasFiniteMetric(currentMetrics, 'relayDroppedBytes') ? {
        relayDroppedBytes: Number(currentMetrics.relayDroppedBytes),
      } : {}),
      ...(Number.isFinite(frame) ? { frame } : {}),
      ...(Number.isFinite(timeSec) ? { timeSec } : {}),
      ...(hasFiniteMetric(currentMetrics, 'drop') ? { rawDroppedFrames: Number(currentMetrics.drop) } : {}),
      rawDropCounterPresent: versionTwo
        ? hasFiniteMetric(currentMetrics, 'drop')
        : Boolean(legacyDrop.rawDropCounterPresent),
      deliveredFrames: versionTwo ? network.networkDeliveredFrames : (legacyDrop.deliveredFrames || 0),
      droppedFrames,
      dropRatePercent,
      totalDroppedFrames: droppedFrames,
      totalDropRatePercent: dropRatePercent,
      dropDelta: versionTwo ? network.networkDropDelta : legacyDrop.dropDelta,
      frameDelta: versionTwo ? versionTwoFrameDelta : legacyDrop.frameDelta,
      expectedFrameDelta: versionTwo ? network.networkExpectedDelta : (legacyDrop.expectedFrameDelta || 0),
      ...(versionTwo ? {
        dropMetricVersion: 2,
        ...network,
      } : {}),
      ...(!copyMode && hasFiniteMetric(currentMetrics, 'speed') ? { speed: Number(currentMetrics.speed) } : {}),
      counterReset,
      processSessionId,
      sessionBoundary,
      updatedAt: currentMetrics.updatedAt || new Date(timestamp).toISOString(),
    };
    history.push(point);
    const minTime = timestamp - this.historyMaxAgeMs;
    while (history.length && history[0].time < minTime) history.shift();
    this.outputHistory.set(outputId, history);
    this.historyStore.append(outputId, point);
  }

  startRelayMetricSampler(session, process) {
    if (!process || !process.id || !process.exitPromise) return;
    const relayId = process.id;
    const processSessionId = `${relayId}:${process.startedAt}:${process.pid}`;
    const encodingMode = session && session.encodingMode || 'nvenc';
    let samplerCleared = false;
    let sampler;
    const clearSampler = () => {
      if (samplerCleared) return;
      samplerCleared = true;
      this.clearScheduledInterval(sampler);
    };
    sampler = this.scheduleInterval(() => {
      if (process.status === 'exited' || process.status === 'stopped') {
        clearSampler();
        return;
      }
      const metrics = process.metrics || {};
      if (!Number.isFinite(Date.parse(String(metrics.updatedAt || '')))) return;
      this.recordRelayMetric(relayId, metrics, this.now(), processSessionId, encodingMode);
    }, 1000);
    if (sampler && typeof sampler.unref === 'function') sampler.unref();
    process.exitPromise.then(clearSampler, clearSampler);
    return sampler;
  }

  recordRelayMetric(relayId, metrics, timestamp = Date.now(), processSessionId = undefined, encodingMode = 'nvenc') {
    if (!relayId || !metrics) return;
    const frame = hasFiniteMetric(metrics, 'frame') ? Number(metrics.frame) : undefined;
    const timeSec = hasFiniteMetric(metrics, 'timeSec') ? Number(metrics.timeSec) : undefined;
    const point = {
      time: timestamp,
      bitrateKbps: hasFiniteMetric(metrics, 'bitrateKbps') ? Number(metrics.bitrateKbps) : null,
      fps: hasFiniteMetric(metrics, 'fps') ? Number(metrics.fps) : 0,
      ...(frame !== undefined ? { frame } : {}),
      ...(timeSec !== undefined ? { timeSec } : {}),
      ...(hasFiniteMetric(metrics, 'speed') ? { speed: Number(metrics.speed) } : {}),
      ...(hasFiniteMetric(metrics, 'dup') ? { dup: Number(metrics.dup) } : {}),
      ...(hasFiniteMetric(metrics, 'drop') ? { drop: Number(metrics.drop) } : {}),
      ...(hasFiniteMetric(metrics, 'dropRatePercent') ? { dropRatePercent: Number(metrics.dropRatePercent) } : {}),
      encodingMode,
      relaySource: true,
      ...(processSessionId ? { processSessionId } : {}),
      updatedAt: metrics.updatedAt || new Date(timestamp).toISOString(),
    };
    this.historyStore.append(relayId, point);
  }

  historyForOutput(outputId, options = {}) {
    if (options.historyMode === 'none') return [];
    if (options.historyMode === 'memory') {
      return filterMemoryHistory(this.outputHistory.get(outputId) || [], options);
    }
    const { rangeSec = 0, from, to } = options;
    const now = options.now === undefined && Number.isFinite(Number(to)) ? Number(to) : (options.now || Date.now());
    const exactNow = Number(now);
    return this.historyStore.query(outputId, { now: exactNow, rangeSec, from, to });
  }

  dropDisplayBaseline(outputId) {
    const state = this.store.getState();
    const baselines = state.monitorDisplay && state.monitorDisplay.dropBaselines || {};
    return baselines[outputId] || null;
  }

  applyDropDisplayBaseline(output) {
    if (!output || !output.id) return output;
    const baseline = this.dropDisplayBaseline(output.id);
    const metrics = output.metrics || {};
    const processSessionId = String(metrics.processSessionId || '');
    if (!baseline || String(baseline.processSessionId || '') !== processSessionId) return output;

    if (Number(metrics.dropMetricVersion) === 2) {
      const rawNetworkDropped = finiteNumber(metrics.networkDroppedFrames, finiteNumber(output.totalDroppedFrames));
      const rawNetworkExpected = finiteNumber(metrics.networkExpectedFrames);
      const displayedNetworkDropped = Math.max(0, rawNetworkDropped - finiteNumber(baseline.networkDroppedFrames));
      const displayedNetworkExpected = Math.max(0, rawNetworkExpected - finiteNumber(baseline.networkExpectedFrames));
      return {
        ...output,
        totalDroppedFrames: displayedNetworkDropped,
        totalDropRatePercent: displayedNetworkExpected > 0
          ? (displayedNetworkDropped / displayedNetworkExpected) * 100
          : 0,
        dropDisplayResetAt: Number(baseline.resetAt) || 0,
      };
    }

    const rawDroppedFrames = finiteNumber(metrics.totalDroppedFrames, finiteNumber(output.totalDroppedFrames));
    const rawDeliveredFrames = finiteNumber(metrics.deliveredFrames);
    const displayedDroppedFrames = Math.max(0, rawDroppedFrames - finiteNumber(baseline.totalDroppedFrames));
    const displayedDeliveredFrames = Math.max(0, rawDeliveredFrames - finiteNumber(baseline.deliveredFrames));
    const displayedTotalFrames = displayedDeliveredFrames + displayedDroppedFrames;
    return {
      ...output,
      totalDroppedFrames: displayedDroppedFrames,
      totalDropRatePercent: displayedTotalFrames > 0 ? (displayedDroppedFrames / displayedTotalFrames) * 100 : 0,
      dropDisplayResetAt: Number(baseline.resetAt) || 0,
    };
  }

  outputDescriptorForId(outputId, options = {}) {
    const monitored = this.monitor({ ...options, outputId }).outputs[0];
    if (monitored) return monitored;
    const history = this.historyForOutput(outputId, options);
    const latest = history[history.length - 1] || null;
    if (!latest && !this.historyStore.hasHistory(outputId, {
      now: options.now || Date.now(),
      rangeSec: 259200,
    })) return null;
    const encodingMode = latest && latest.encodingMode;
    const copyMode = encodingMode === 'copy';
    const raw = {
      id: outputId,
      role: 'output',
      status: 'stopped',
      destination: null,
      pipelineId: '',
      pipelineName: '',
      sourceName: '',
      bitrateKbps: null,
      actualBitrateAvailable: false,
      actualBitrateStatus: 'unavailable',
      networkDropAvailable: false,
      fps: 0,
      encodingMode,
      encoderSpeed: copyMode ? 0 : finiteNumber(latest && latest.speed),
      targetFps: finiteNumber(latest && latest.targetFps),
      totalDroppedFrames: finiteNumber(latest && (latest.totalDroppedFrames ?? latest.droppedFrames)),
      totalDropRatePercent: finiteNumber(latest && (latest.totalDropRatePercent ?? latest.dropRatePercent)),
      uptimeSec: 0,
      uptime: '00:00:00',
      metrics: latest || {},
      history,
      lastError: '',
    };
    return this.applyDropDisplayBaseline(raw);
  }

  resetOutputDropDisplay(outputId, now = Date.now()) {
    const running = Array.from(this.sessions.values()).some(session => (
      Array.from(session.outputs.values()).some(output => output.id === outputId)
    ));
    const output = this.outputDescriptorForId(outputId, running
      ? { now, rangeSec: 0, historyMode: 'none' }
      : { now, rangeSec: 259200 });
    if (!output) {
      const error = new Error('未找到推流输出');
      error.statusCode = 404;
      throw error;
    }
    const metrics = output.metrics || {};
    const baseline = Number(metrics.dropMetricVersion) === 2
      ? {
        resetAt: now,
        processSessionId: String(metrics.processSessionId || ''),
        networkDroppedFrames: finiteNumber(metrics.networkDroppedFrames, finiteNumber(output.totalDroppedFrames)),
        networkExpectedFrames: finiteNumber(metrics.networkExpectedFrames),
      }
      : {
        resetAt: now,
        processSessionId: String(metrics.processSessionId || ''),
        totalDroppedFrames: finiteNumber(metrics.totalDroppedFrames, finiteNumber(output.totalDroppedFrames)),
        deliveredFrames: finiteNumber(metrics.deliveredFrames),
      };
    this.store.update(state => {
      if (!state.monitorDisplay) state.monitorDisplay = { dropBaselines: {} };
      if (!state.monitorDisplay.dropBaselines || typeof state.monitorDisplay.dropBaselines !== 'object') {
        state.monitorDisplay.dropBaselines = {};
      }
      state.monitorDisplay.dropBaselines[outputId] = baseline;
      return state;
    });
    return this.applyDropDisplayBaseline(output);
  }

  recentDropForOutput(outputId, { now = Date.now(), windowSec = 30 } = {}) {
    const history = this.outputHistory.get(outputId) || [];
    if (!history.length) {
      return {
        droppedFrames: 0,
        dropRatePercent: 0,
        frameDelta: 0,
        expectedFrameDelta: 0,
        measuredFps: 0,
        windowSec,
      };
    }

    const seconds = Math.max(1, Number(windowSec) || 30);
    const minTime = now - seconds * 1000;
    let points = history.filter(point => point.time >= minTime);
    if (points.length < 2 && history.length >= 2) points = history.slice(-2);
    const resetIndex = points.map(point => Boolean(point.counterReset || point.sessionBoundary)).lastIndexOf(true);
    if (resetIndex >= 0) points = points.slice(resetIndex);
    const latestPoint = points[points.length - 1];
    if (Number(latestPoint && latestPoint.dropMetricVersion) === 2) {
      const processSessionId = String(latestPoint.processSessionId || '');
      points = points.filter(point => (
        Number(point.dropMetricVersion) === 2 &&
        String(point.processSessionId || '') === processSessionId
      ));
      if (latestPoint.relayTransport && latestPoint.encodingMode !== 'copy') {
        const change = points.findLastIndex(point => point.targetFps !== latestPoint.targetFps);
        if (change >= 0) points = points.slice(change + 1);
      }
    } else {
      const rawPoints = points.filter(point => point.rawDropCounterPresent && hasFiniteMetric(point, 'rawDroppedFrames'));
      if (rawPoints.length) points = rawPoints;
    }
    const first = points[0] || history[0];
    const last = points[points.length - 1] || history[history.length - 1];
    return dropMetricsForSpan(first, last, last && last.targetFps, seconds);
  }

  async transportMetricForOutput(output, destination) {
    if (!destinationSupportsTcpStats(destination)) {
      return {
        transportSampleAvailable: false,
        transportSampleStatus: 'unavailable',
      };
    }
    let sample;
    try {
      sample = await this.tcpStatsCollector.sample(output && output.pid);
    } catch {
      sample = { status: 'unavailable' };
    }
    if (sample && sample.status === 'available') {
      return {
        transportMetricSource: 'tcp-acked',
        transportSampleAvailable: true,
        transportSampleStatus: 'available',
        tcpSentBytes: Number(sample.tcpSentBytes),
        tcpAckedBytes: Number(sample.tcpAckedBytes),
        tcpRetransBytes: Number(sample.tcpRetransBytes) || 0,
      };
    }
    const startedAt = Number(output && output.startedAt);
    const ageMs = Number(this.now()) - startedAt;
    const starting = Number.isFinite(startedAt) && Number.isFinite(ageMs) && ageMs >= 0 && ageMs <= TRANSPORT_STARTUP_GRACE_MS;
    return {
      transportMetricSource: 'tcp-acked',
      transportSampleAvailable: false,
      transportSampleStatus: starting ? 'sampling' : 'unavailable',
    };
  }

  startOutputMetricSampler(output, outputId, snapshotProvider, destination) {
    let samplerCleared = false;
    let sampleInFlight = false;
    let sampler;
    const clearSampler = () => {
      if (samplerCleared) return;
      samplerCleared = true;
      this.clearScheduledInterval(sampler);
    };
    sampler = this.scheduleInterval(async () => {
      if (output.status === 'exited' || output.status === 'stopped') {
        clearSampler();
        return;
      }
      if (sampleInFlight) return;
      sampleInFlight = true;
      try {
        const snapshot = snapshotProvider();
        if (!snapshot) return;
        const transport = await this.transportMetricForOutput(output, destination);
        this.recordOutputMetric(outputId, { ...snapshot, ...transport }, this.now());
      } finally {
        sampleInFlight = false;
      }
    }, 1000);
    if (sampler && typeof sampler.unref === 'function') sampler.unref();

    const originalStop = typeof output.stop === 'function' ? output.stop.bind(output) : () => {};
    output.stop = () => {
      clearSampler();
      return originalStop();
    };
    output.metricSampler = sampler;
  }

  startDirectOutput(session, destination, settings, targetFps) {
    const outputId = `${session.pipelineId}-${destination.id}`;
    const processSessionId = `${outputId}:${this.now()}:${++this.outputProcessSequence}`;
    const args = buildOutputArgs(session.source, destination, settings);
    let latestWorkerMetrics = null;
    const output = this.spawnFFmpeg('output', outputId, args, `${session.pipelineId}-${destination.id}.log`, metrics => {
      const copyMetrics = session.encodingMode === 'copy'
        ? Object.fromEntries(Object.entries(metrics).filter(([key]) => !['speed', 'dup', 'drop'].includes(key)))
        : metrics;
      latestWorkerMetrics = {
        ...copyMetrics,
        targetFps,
        expectedBitrateKbps: session.expectedBitrateKbps,
        encodingMode: session.encodingMode,
        processSessionId,
      };
    }, process => this.handleSourceProcessExit(session, process), {
      logWriter: this.runLogWriterFor(session, `${session.pipelineId}-${destination.id}.log`),
    });
    this.startOutputMetricSampler(output, outputId, () => latestWorkerMetrics, destination);
    output.destination = destination;
    output.encodingMode = session.encodingMode;
    session.outputs.set(destination.id, output);
    return output;
  }

  startRelayOutput(session, destination) {
    this.clearOutputRestart(session, destination.id);
    const outputId = `${session.pipelineId}-${destination.id}`;
    const processSessionId = `${outputId}:${this.now()}:${++this.outputProcessSequence}`;
    const channel = session.relayChannels && session.relayChannels.get(destination.id);
    if (!channel) throw new Error(`缺少平台 ${destination.id} 的本机中继通道`);
    const bridge = this.relayBufferFor(session);
    const args = buildRelayOutputArgs(channel, destination, { paced: Boolean(bridge?.paceScenes && !bridge.delayMs) });
    let latestWorkerMetrics = null;
    const output = this.spawnFFmpeg(
      'output',
      outputId,
      args,
      `${session.pipelineId}-${destination.id}.log`,
      metrics => { latestWorkerMetrics = metrics; },
      process => this.handleRelayOutputExit(session, process),
      { logWriter: this.runLogWriterFor(session, `${session.pipelineId}-${destination.id}.log`) },
    );
    this.startOutputMetricSampler(output, outputId, () => {
      if (!latestWorkerMetrics) return null;
      const copyMode = session.encodingMode === 'copy';
      const relayProcess = session.pipelineProcess;
      const relayBuffer = this.relayBufferFor(session);
      const currentRelayMetrics = relayProcess && relayProcess.metrics || {};
      const relayUpdatedAt = Date.parse(String(currentRelayMetrics.updatedAt || ''));
      const relayMetricAgeMs = this.now() - relayUpdatedAt;
      const copyRelayFresh = Boolean(
        relayProcess &&
        relayProcess.status === 'running' &&
        Number.isFinite(relayMetricAgeMs) &&
        relayMetricAgeMs >= 0 &&
        relayMetricAgeMs <= RELAY_METRIC_MAX_AGE_MS
      );
      const relayMetrics = copyMode && !copyRelayFresh ? {} : currentRelayMetrics;
      const relayFps = copyMode
        ? positiveFinite(relayMetrics.fps)
        : (Number(relayMetrics.fps) > 0 ? relayMetrics.fps : 0);
      const relayHasProgressPair = hasFiniteMetric(relayMetrics, 'frame') && hasFiniteMetric(relayMetrics, 'timeSec');
      const relayFallback = {
        ...(relayFps > 0 ? { fps: relayFps } : {}),
        ...(!copyMode && hasFiniteMetric(relayMetrics, 'speed') ? { speed: relayMetrics.speed } : {}),
        ...(!copyMode && hasFiniteMetric(relayMetrics, 'dup') ? { dup: relayMetrics.dup } : {}),
        ...(!copyMode && hasFiniteMetric(relayMetrics, 'drop') ? { drop: relayMetrics.drop } : {}),
        ...(relayHasProgressPair ? {
          frame: relayMetrics.frame,
          timeSec: relayMetrics.timeSec,
        } : {}),
      };
      const workerMetrics = copyMode
        ? Object.fromEntries(Object.entries(latestWorkerMetrics).filter(([key]) => !['speed', 'dup', 'drop'].includes(key)))
        : latestWorkerMetrics;
      // The destination worker survives a scene change. Its frame/time pair
      // stays on one clock while the incoming encoder starts counting at zero.
      const continuousWorker = !copyMode && hasFiniteMetric(workerMetrics, 'frame')
        && hasFiniteMetric(workerMetrics, 'timeSec');
      return {
        ...workerMetrics,
        ...relayFallback,
        ...(continuousWorker ? { frame: workerMetrics.frame, timeSec: workerMetrics.timeSec,
          fps: workerMetrics.fps || relayFps, speed: workerMetrics.speed } : {}),
        targetFps: copyMode ? relayFps : session.targetFps,
        expectedBitrateKbps: copyMode && positiveFinite(relayMetrics.bitrateKbps) > 0
          ? positiveFinite(relayMetrics.bitrateKbps)
          : session.expectedBitrateKbps,
        encodingMode: session.encodingMode,
        relayTransport: true,
        ...(relayBuffer && typeof relayBuffer.droppedBytesForOutput === 'function' ? {
          relayDroppedBytes: relayBuffer.droppedBytesForOutput(channel.port),
        } : {}),
        processSessionId,
      };
    }, destination);
    output.destination = destination;
    output.relayChannel = channel;
    output.encodingMode = session.encodingMode;
    session.outputs.set(destination.id, output);
    return output;
  }

  sessionDestinations(session) {
    const state = this.store.getState();
    const configuredDestinations = (session.configuredDestinationIds || [])
      .map(id => (state.destinations || []).find(item => item.id === id))
      .filter(Boolean);
    return {
      configuredDestinations,
      destinations: configuredDestinations.filter(item => item.enabled !== false),
    };
  }

  setSessionSource(session, source) {
    const encodingPlan = resolveEncodingPlan(source, session.settings);
    session.source = source;
    session.encodingPlan = encodingPlan;
    session.encodingMode = encodingPlan.encodingMode;
    session.targetFps = encodingPlan.encodingMode === 'copy' ? 0 : outputTargetFps(session.settings);
    session.expectedBitrateKbps = encodingPlan.encodingMode === 'copy' ? 0 : outputExpectedBitrateKbps(session.settings);
    return encodingPlan;
  }

  fallbackSourceForSession(session) {
    const settings = session && session.settings || {};
    const image = settings.noSignalImage;
    if (!image || !image.path) return createFallbackSource(settings);
    try {
      const prepared = this.prepareFallbackImage({
        rootDir: this.rootDir,
        sourcePath: image.path,
        resolution: settings.video && settings.video.outputResolution,
        binaries: this.mediaBinaries,
      });
      return createFallbackSource({
        ...settings,
        noSignalImage: { ...image, path: prepared.preparedPath },
      }, { imagePrepared: true });
    } catch {
      return createFallbackSource(settings);
    }
  }

  startSharedRelaySource(session, relayTargets, {
    source = session.source,
    settings = session.settings,
    assign = true,
    inputData = null,
    onExit = null,
    onSourceFailure = null,
    onSourceRecovered = null,
  } = {}) {
    const layers = source.sceneId && resolveEncodingPlan(source,settings).videoEncoder !== 'copy'
      ? require('./liveLayers').open(this.rootDir,source,settings) : null;
    try {
    const args = buildSharedRelayArgs(
      source,
      relayTargets,
      layers?.settings || settings,
      null, null, { denseStartupKeyframes: !assign && source.type === 'capture' },
    );
    const process = this.spawnFFmpeg(
      'pipeline',
      `${session.pipelineId}-relay`,
      args,
      `${session.pipelineId}-relay.log`,
      undefined,
      onExit || (process => this.handleSourceProcessExit(session, process)),
      {
        logWriter: this.runLogWriterFor(session, `${session.pipelineId}-relay.log`),
        inputData,
        onSourceFailure: onSourceFailure
          || ((process, message) => this.handleSourceFailureSignal(session, process, message)),
        onSourceRecovered: onSourceRecovered
          || ((process, message) => this.handleSourceRecoverySignal(session, process, message)),
      },
    );
    if (layers) {
      process.liveLayers=layers;
      process.exitPromise.then(layers.close);
    }
    if (assign) session.pipelineProcess = process;
    this.startRelayMetricSampler(session, process);
    return process;
    } catch(error) {
      layers?.close();
      throw error;
    }
  }

  relayBufferFor(session) {
    return session ? (session.liveDelayBuffer || session.relayBridge || null) : null;
  }

  async transitionSharedRelaySource(session, {
    source,
    settings = session.settings,
    status,
    lastSourceError = '',
    patch = {},
    switchTimeoutMs = 12_000,
    refreshWarmupMs = 0,
    encodingUpdate = null,
    hold = null,
    mediaCut = null,
  }) {
    const relayBuffer = this.relayBufferFor(session);
    if (!relayBuffer || typeof relayBuffer.beginInputSwitch !== 'function') {
      throw new Error('当前共享转推中继不支持原子输入切换');
    }

    const previousProcess = session.pipelineProcess;
    // Fallback and recovery must keep the program clock even if the old device has stopped sending.
    const warmupMs = refreshWarmupMs || (relayBuffer.paceScenes ? 100 : 0);
    const transition = relayBuffer.beginInputSwitch({
      timeoutMs: switchTimeoutMs,
      warmupMs,
    });
    const signal = captureSignalGate(transition, source, settings);
    let candidate = null;
    let committed = false;
    try {
      candidate = this.startSharedRelaySource(session, [session.liveDelayChannel], {
        source,
        settings,
        inputData: hold?.inputData,
        assign: false,
        onExit: process => {
          if (!committed) {
            transition.abort(new Error(`候选输入进程在切换前已退出（code=${process.exitCode ?? 'unknown'}）`));
            return;
          }
          queueMicrotask(() => this.handleSourceProcessExit(session, process));
        },
        onSourceFailure: (process, message) => {
          if (!committed && source.type === 'capture' && /no (?:input )?signal/i.test(message)) {
            signal.lost();
          } else if (committed) this.handleSourceFailureSignal(session, process, message);
        },
        onSourceRecovered: (process, message) => {
          if (!committed) signal.recovered(message);
          else this.handleSourceRecoverySignal(session, process);
        },
      });
      try { await transition.ready; } finally { signal.cancel(); }
      if (mediaCut && (!await mediaCut.ticket.onAir || mediaCut.playout.reservation !== mediaCut.ticket ||
          relayBuffer.scenePlayout !== mediaCut.playout)) throw new Error('视频位置已变化，本次刷新已取消');
      if (hold && (!await hold.ticket.onAir || hold.playout.reservation !== hold.ticket ||
          relayBuffer.scenePlayout !== hold.playout || previousProcess.sourceFailureReported)) {
        throw new Error('采集画面已变化，刷新已取消');
      }
      if (this.sessions.get(session.pipelineId) !== session || session.intentionalStop) {
        throw new Error('分发任务已停止，输入切换已取消');
      }
      // 输入切换（无信号回退 / 信号恢复）要求尽快生效：discardActive 跳过
      // commit-wait-candidate 的无缝对齐分支，避免与 previousProcess.stop()
      // 形成「commit 等待旧流断开、旧流又等 commit 之后才 stop」的循环依赖。
      // 旧依赖只能靠 SWITCH_COMMIT_TIMEOUT_MS 兜底失败，进而导致黑屏候选 socket
      // 被提前 destroy（tee Broken pipe），ffmpeg 未及时退出时 nvenc 码率失控。
      // A refresh must retain picture pacing, including when restoring defaults.
      // If the old source has no playout clock, start the warmed stream immediately.
      await transition.commit(warmupMs > 0
        ? { useReadyPrefix: true, discardActive: Boolean(hold || mediaCut) || !refreshWarmupMs || !relayBuffer.scenePlayout || session.status === 'fallback' }
        : { discardActive: true });
      committed = true;
      if (hold) {
        // Keep the program identity, applied settings and live destination workers untouched.
        session.pipelineProcess = candidate;
        previousProcess.stop();
        return candidate;
      }
      if (encodingUpdate) {
        session.settings = settings;
        session.pipelineOriginalSettings = encodingUpdate.original;
        session.resumeSec = source.resumeSec || 0;
        session.program.switchedAt = new Date(Math.max(Date.now(),(Date.parse(session.program.switchedAt)||0)+1)).toISOString();
      }
      this.setSessionSource(session, source);
      session.pipelineProcess = candidate;
      session.status = status;
      if (status === 'running') {
        session.startedAt = Date.now();
        session.startupSourceRetries = 0;
      }
      session.lastSourceError = lastSourceError;
      if (encodingUpdate) {
        for (const output of session.outputs.values()) output.encodingMode=session.encodingMode;
      }
      try {
        this.store.patch('pipelines', session.pipelineId, { status, ...patch });
        if (encodingUpdate) session.legacyAutoLevel=false;
      } catch (error) {
        if (encodingUpdate) throw new Error('新编码已播出，但任务配置写入失败，请检查存储后重试');
        throw error;
      } finally {
        if (previousProcess && previousProcess !== candidate && typeof previousProcess.stop === 'function') {
          previousProcess.stop();
        }
      }
      return candidate;
    } catch (error) {
      if (!committed) {
        try { transition.abort(error); } catch {}
        try { await transition.ready; } catch {}
        if (candidate && candidate !== previousProcess && typeof candidate.stop === 'function') {
          try { candidate.stop(); } catch {}
          if (source.type === 'capture') await candidate.exitPromise;
        }
      }
      throw error;
    }
  }

  startSessionProcesses(session, { reuseRelayOutputs = false } = {}) {
    const { configuredDestinations, destinations } = this.sessionDestinations(session);
    if (!destinations.length) throw new Error('管线没有启用的输出目标');

    if (session.mode === 'shared-relay') {
      if (!session.relayChannels) {
        const channels = createRelayChannels(session.pipelineId, configuredDestinations, {
          transport: 'tcp',
        });
        session.relayChannels = new Map(channels.map(channel => [channel.destinationId, channel]));
      }
      if (!session.previewMirror) session.previewMirror = createPreviewMirrorChannel(session.pipelineId);
      if (!session.recordingMirror) session.recordingMirror = createRecordingMirrorChannel(session.pipelineId);
      if (!session.liveDelayChannel) session.liveDelayChannel = createLiveDelayChannel(session.pipelineId);
      const delayEnabled = session.settings.live.delayEnabled === true;
      const relayBuffer = this.relayBufferFor(session);
      if (!relayBuffer) {
        const buffer = this.liveDelayFactory({
          delaySeconds: delayEnabled ? session.settings.live.delaySeconds : 0,
          inputPort: session.liveDelayChannel.port,
          // 只把已启用的目标端口交给延时缓冲，禁用目标不会启动转推输出，
          // 否则 outputsReady() 永远等不齐全部端口，延时内容无法下发。
          outputPorts: destinations
            .map(destination => session.relayChannels.get(destination.id))
            .filter(Boolean)
            .map(channel => channel.port),
          udpOutputPorts: [session.previewMirror.port, session.recordingMirror.port],
          memoryBudget: this.liveDelayMemoryBudget,
          inputTransport: 'tcp-server',
          outputTransport: 'tcp-server',
          packetizeMpegTs: true,
          paceScenes: Boolean(session.source.sceneId && session.encodingPlan?.videoEncoder !== 'copy'),
          onOverflow: error => this.handleLiveDelayFailure(session, error),
          onError: error => this.handleLiveDelayFailure(session, error),
          onReady: () => {
            session.liveDelayReady = true;
            if (
              this.sessions.get(session.pipelineId) !== session
              || session.intentionalStop
            ) return;
            this.startSharedRelaySource(session, [session.liveDelayChannel]);
            if (!reuseRelayOutputs) {
              for (const destination of destinations) {
                if (!session.outputs.has(destination.id)) this.startRelayOutput(session, destination);
              }
            }
          },
        });
        if (delayEnabled) session.liveDelayBuffer = buffer;
        else session.relayBridge = buffer;
        buffer.start();
        return;
      }
      this.startSharedRelaySource(session, [session.liveDelayChannel]);
      if (!reuseRelayOutputs) {
        if (session.liveDelayReady) {
          for (const destination of destinations) {
            if (!session.outputs.has(destination.id)) this.startRelayOutput(session, destination);
          }
        }
      }
      return;
    }

    for (const destination of destinations) {
      this.startDirectOutput(session, destination, session.settings, session.targetFps);
    }
  }

  stopSourceProcess(session) {
    this.clearSourceFailureDebounce(session);
    const exits = [];
    if (session.pipelineProcess && session.pipelineProcess.status !== 'exited' && typeof session.pipelineProcess.stop === 'function') {
      if (session.pipelineProcess.exitPromise) exits.push(session.pipelineProcess.exitPromise);
      session.pipelineProcess.stop();
    }
    if (session.relay && session.relay.status !== 'exited' && typeof session.relay.stop === 'function') {
      if (session.relay.exitPromise) exits.push(session.relay.exitPromise);
      session.relay.stop();
    }
    session.pipelineProcess = null;
    session.relay = null;
    return exits;
  }

  stopOutputProcesses(session) {
    const exits = [];
    for (const timer of session.outputRestartTimers && session.outputRestartTimers.values() || []) {
      this.clearScheduledTimeout(timer);
    }
    if (session.outputRestartTimers) session.outputRestartTimers.clear();
    for (const output of session.outputs.values()) {
      if (output.exitPromise) exits.push(output.exitPromise);
      if (!['exited', 'stopped'].includes(output.status) && typeof output.stop === 'function') output.stop();
    }
    session.outputs.clear();
    return exits;
  }

  stopSessionProcesses(session, { discardDelay = true } = {}) {
    const exits = this.stopSourceProcess(session);
    const relayBuffer = this.relayBufferFor(session);
    if (discardDelay && relayBuffer) exits.push(relayBuffer.discard());
    exits.push(...this.stopOutputProcesses(session));
    return exits;
  }

  clearOutputRestart(session, destinationId) {
    const timers = session && session.outputRestartTimers;
    if (!timers || !timers.has(destinationId)) return;
    this.clearScheduledTimeout(timers.get(destinationId));
    timers.delete(destinationId);
  }

  scheduleRelayOutputRestart(session, destination) {
    if (!session.outputRestartTimers) session.outputRestartTimers = new Map();
    if (session.outputRestartTimers.has(destination.id)) return;
    const restart = () => {
      session.outputRestartTimers.delete(destination.id);
      if (
        this.sessions.get(session.pipelineId) !== session
        || session.intentionalStop
        || ['draining', 'stopped', 'error'].includes(session.status)
      ) return;
      if (session.transitioning) {
        this.scheduleRelayOutputRestart(session, destination);
        return;
      }
      const configured = (this.store.getState().destinations || []).find(item => item.id === destination.id);
      if (!configured || configured.enabled === false || session.outputs.has(destination.id)) return;
      try {
        this.startRelayOutput(session, configured);
      } catch {
        this.scheduleRelayOutputRestart(session, configured);
      }
    };
    const timer = this.scheduleTimeout(restart, OUTPUT_RESTART_DELAY_MS);
    session.outputRestartTimers.set(destination.id, timer);
    if (timer && typeof timer.unref === 'function') timer.unref();
  }

  handleRelayOutputExit(session, process) {
    const destination = process && process.destination;
    if (!destination || session.outputs.get(destination.id) !== process) return;
    session.outputs.delete(destination.id);
    if (
      this.sessions.get(session.pipelineId) !== session
      || session.intentionalStop
      || ['draining', 'stopped', 'error'].includes(session.status)
    ) return;
    this.scheduleRelayOutputRestart(session, destination);
  }

  restartDelayedPipeline(session) {
    const pipelineId = session.pipelineId;
    session.intentionalStop = true;
    this.clearFallbackRecovery(session);
    const shutdowns = this.stopSessionProcesses(session);
    this.finalizePipelineRun(session, { stopMode: 'discard', outcome: 'restarted' });
    const shutdownPromise = this.finalizeRunLogsAfter(session, shutdowns);
    session.status = 'stopped';
    this.sessions.delete(pipelineId);
    this.store.patch('pipelines', pipelineId, {
      status: 'starting',
      lastStoppedAt: new Date().toISOString(),
    });

    const token = {};
    this.pendingPipelineRestarts.set(pipelineId, token);
    token.promise = shutdownPromise.then(() => {
      if (this.pendingPipelineRestarts.get(pipelineId) !== token) return;
      this.pendingPipelineRestarts.delete(pipelineId);
      try {
        this.startPipeline(pipelineId);
      } catch (error) {
        this.store.patch('pipelines', pipelineId, {
          status: 'error',
          lastError: `延时直播重启失败：${String(error && error.message || error)}`,
        });
      }
    });
    return token.promise;
  }

  handleLiveDelayFailure(session, error) {
    if (this.sessions.get(session.pipelineId) !== session || session.status === 'error') return;
    session.intentionalStop = true;
    this.clearFallbackRecovery(session);
    const relayBuffer = this.relayBufferFor(session);
    if (relayBuffer && typeof relayBuffer.discard === 'function') {
      relayBuffer.discard();
    }
    const shutdowns = this.stopSourceProcess(session);
    shutdowns.push(...this.stopOutputProcesses(session));
    this.finalizePipelineRun(session, { stopMode: 'discard', outcome: 'error' });
    this.finalizeRunLogsAfter(session, shutdowns);
    session.status = 'error';
    session.lastSourceError = `直播延时缓冲失败：${String(error && error.message || error || '未知错误')}`;
    this.store.patch('pipelines', session.pipelineId, {
      status: 'error',
      lastError: session.lastSourceError,
    });
  }

  clearFallbackRecovery(session) {
    if (!session) return;
    session.fallbackRecoverySuccesses = 0;
    if (session.recoveryTimer) {
      this.clearScheduledRecoveryInterval(session.recoveryTimer);
      session.recoveryTimer = null;
    }
    if (session.fallbackRetryTimer) {
      this.clearScheduledTimeout(session.fallbackRetryTimer);
      session.fallbackRetryTimer = null;
    }
  }

  clearSourceFailureDebounce(session) {
    if (!session) return;
    if (session.sourceFailureTimer) {
      this.clearScheduledTimeout(session.sourceFailureTimer);
      session.sourceFailureTimer = null;
    }
    session.sourceFailureProcess = null;
    if (session.startupSourceRetryTimer) {
      this.clearScheduledTimeout(session.startupSourceRetryTimer);
      session.startupSourceRetryTimer = null;
    }
  }

  canRetryStartupSource(session, process, now = Date.now()) {
    return Boolean(
      session
      && process
      && session.mode === 'shared-relay'
      && session.status === 'running'
      && session.source
      && session.source.type === 'capture'
      && session.liveDelayChannel
      && !session.intentionalStop
      && !session.transitioning
      && Number(session.startupSourceRetries || 0) < STARTUP_SOURCE_RETRY_LIMIT
      && now - (Number(session.startedAt) || now) < STARTUP_FALLBACK_GRACE_MS
    );
  }

  scheduleStartupSourceRetry(session, process) {
    if (!this.canRetryStartupSource(session, process)) return false;
    this.clearSourceFailureDebounce(session);
    session.startupSourceRetries = Number(session.startupSourceRetries || 0) + 1;
    const retry = () => {
      session.startupSourceRetryTimer = null;
      if (
        this.sessions.get(session.pipelineId) !== session
        || session.pipelineProcess !== process
        || session.intentionalStop
        || session.transitioning
        || session.status !== 'running'
      ) return;
      try {
        this.startSharedRelaySource(session, [session.liveDelayChannel]);
        session.lastSourceError = '采集源正在重新连接';
        this.store.patch('pipelines', session.pipelineId, { status: 'running' });
      } catch {
        if (!this.scheduleStartupSourceRetry(session, process)) {
          this.scheduleSourceFailureFallback(session, process);
        }
      }
    };
    // 启动期重试固定 1 秒间隔：DeckLink 打开失败（Cannot enable video input）
    // 多为设备释放/初始化竞态，快速固定重试可更快收敛，避免递增间隔把等待时间
    // 线性放大。仍受 45 秒窗口与重试次数上限保护，超限后才进入无信号回退。
    const retryDelayMs = STARTUP_SOURCE_RETRY_DELAY_MS;
    session.startupSourceRetryTimer = this.scheduleTimeout(retry, retryDelayMs);
    if (session.startupSourceRetryTimer && typeof session.startupSourceRetryTimer.unref === 'function') {
      session.startupSourceRetryTimer.unref();
    }
    return true;
  }

  scheduleFallbackRetry(session) {
    if (!session || session.fallbackRetryTimer) return;
    const retry = async () => {
      session.fallbackRetryTimer = null;
      if (
        this.sessions.get(session.pipelineId) !== session
        || session.intentionalStop
        || session.status === 'fallback'
      ) return;
      await this.enterFallback(session);
    };
    session.fallbackRetryTimer = this.scheduleTimeout(retry, FALLBACK_RETRY_DELAY_MS);
    if (session.fallbackRetryTimer && typeof session.fallbackRetryTimer.unref === 'function') {
      session.fallbackRetryTimer.unref();
    }
  }

  scheduleFallbackRecovery(session) {
    if (session.recoveryTimer || session.status !== 'fallback') return;
    session.recoveryTimer = this.scheduleRecoveryInterval(() => this.probeFallbackSource(session), RECOVERY_INTERVAL_MS);
    if (session.recoveryTimer && typeof session.recoveryTimer.unref === 'function') session.recoveryTimer.unref();
  }

  probeFallbackSource(session) {
    if (this.sessions.get(session.pipelineId) !== session || session.status !== 'fallback' || session.probing) return;
    session.probing = true;
    const complete = async available => {
      if (!available || this.sessions.get(session.pipelineId) !== session || session.status !== 'fallback') {
        session.fallbackRecoverySuccesses = 0;
        session.probing = false;
        return;
      }
      session.fallbackRecoverySuccesses = (session.fallbackRecoverySuccesses || 0) + 1;
      if (!isRtmpPull(session.originalSource) && session.fallbackRecoverySuccesses < 2) {
        session.probing = false;
        return;
      }
      session.fallbackRecoverySuccesses = 0;
      try {
        await this.restoreOriginalSource(session);
      } finally {
        session.probing = false;
      }
    };
    try {
      // The relay keeps fallback on air until the candidate produces a usable stream.
      if (isRtmpPull(session.originalSource) && session.mode === 'shared-relay') {
        return complete(true);
      }
      const result = this.probeSource(session.originalSource);
      if (result && typeof result.then === 'function') return result.then(complete, () => complete(false));
      return complete(result);
    } catch {
      return complete(false);
    }
  }

  async enterFallback(session) {
    if (
      this.sessions.get(session.pipelineId) !== session ||
      session.intentionalStop ||
      session.transitioning ||
      session.status === 'fallback'
    ) return;
    session.transitioning = true;
    session.fallbackRecoverySuccesses = 0;
    session.startupSourceRetries = 0;
    try {
      const fallbackSource = this.fallbackSourceForSession(session);
      const encodingPlan = resolveEncodingPlan(fallbackSource, session.settings);
      this.ensureEncodingPlanAvailable(encodingPlan);
      const lastSourceError = '输入信号不可用，正在推送无信号画面和静音并等待恢复';
      if (session.mode === 'shared-relay') {
        await this.transitionSharedRelaySource(session, {
          source: fallbackSource,
          status: 'fallback',
          lastSourceError,
          switchTimeoutMs: FALLBACK_SWITCH_TIMEOUT_MS,
        });
      } else {
        const exits = this.stopSessionProcesses(session);
        if (exits.length) await Promise.allSettled(exits);
        if (this.sessions.get(session.pipelineId) !== session || session.intentionalStop) return;
        this.setSessionSource(session, fallbackSource);
        session.status = 'fallback';
        session.lastSourceError = lastSourceError;
        this.startSessionProcesses(session);
        this.store.patch('pipelines', session.pipelineId, { status: 'fallback' });
      }
      this.scheduleFallbackRecovery(session);
    } catch {
      this.clearFallbackRecovery(session);
      const relayBuffer = this.relayBufferFor(session);
      const relayStatus = relayBuffer && typeof relayBuffer.describe === 'function'
        ? relayBuffer.describe().status
        : null;
      if (
        session.mode === 'shared-relay'
        && this.sessions.get(session.pipelineId) === session
        && !session.intentionalStop
        && relayBuffer
        && !['error', 'stopped'].includes(relayStatus)
      ) {
        session.status = 'running';
        session.lastSourceError = '输入信号不可用，无信号画面切换正在重试';
        this.store.patch('pipelines', session.pipelineId, { status: 'running' });
        this.scheduleFallbackRetry(session);
        return;
      }
      const shutdowns = this.stopSessionProcesses(session);
      this.finalizePipelineRun(session, { stopMode: 'discard', outcome: 'error' });
      this.finalizeRunLogsAfter(session, shutdowns);
      session.status = 'error';
      session.lastSourceError = '黑屏静音回退启动失败，请检查编码器和输出配置';
      this.store.patch('pipelines', session.pipelineId, { status: 'error' });
    } finally {
      session.transitioning = false;
    }
  }

  async restoreOriginalSource(session) {
    if (this.sessions.get(session.pipelineId) !== session || session.status !== 'fallback' || session.transitioning) return;
    session.transitioning = true;
    if (session.mode === 'shared-relay') {
      try {
        this.ensureDecklinkAvailable(session.originalSource);
        const originalPlan = resolveEncodingPlan(session.originalSource, session.settings);
        this.ensureEncodingPlanAvailable(originalPlan);
        await this.transitionSharedRelaySource(session, {
          source: session.originalSource,
          status: 'running',
          patch: { lastStartedAt: new Date().toISOString() },
        });
        this.clearFallbackRecovery(session);
      } catch {
        session.fallbackRecoverySuccesses = 0;
        session.status = 'fallback';
        session.lastSourceError = '输入信号仍不可用，继续推送无信号画面和静音';
        this.store.patch('pipelines', session.pipelineId, { status: 'fallback' });
        this.scheduleFallbackRecovery(session);
      } finally {
        session.transitioning = false;
      }
      return;
    }

    try {
      this.ensureDecklinkAvailable(session.originalSource);
      const originalPlan = resolveEncodingPlan(session.originalSource, session.settings);
      this.ensureEncodingPlanAvailable(originalPlan);
      this.clearFallbackRecovery(session);
      const exits = this.stopSessionProcesses(session);
      if (exits.length) await Promise.allSettled(exits);
      if (this.sessions.get(session.pipelineId) !== session || session.intentionalStop) return;
      this.setSessionSource(session, session.originalSource);
      session.status = 'running';
      session.startedAt = Date.now();
      session.startupSourceRetries = 0;
      session.lastSourceError = '';
      this.startSessionProcesses(session);
      this.store.patch('pipelines', session.pipelineId, { status: 'running', lastStartedAt: new Date().toISOString() });
    } catch {
      try {
        const exits = this.stopSessionProcesses(session);
        if (exits.length) await Promise.allSettled(exits);
        if (this.sessions.get(session.pipelineId) !== session || session.intentionalStop) return;
        const fallbackPlan = this.setSessionSource(session, this.fallbackSourceForSession(session));
        this.ensureEncodingPlanAvailable(fallbackPlan);
        session.status = 'fallback';
        session.lastSourceError = '输入信号仍不可用，继续推送黑屏和静音';
        this.startSessionProcesses(session);
        this.store.patch('pipelines', session.pipelineId, { status: 'fallback' });
        this.scheduleFallbackRecovery(session);
      } catch {
        const shutdowns = this.stopSessionProcesses(session);
        this.finalizePipelineRun(session, { stopMode: 'discard', outcome: 'error' });
        this.finalizeRunLogsAfter(session, shutdowns);
        session.status = 'error';
        session.lastSourceError = '黑屏静音回退启动失败，请检查编码器和输出配置';
        this.store.patch('pipelines', session.pipelineId, { status: 'error' });
      }
    } finally {
      session.transitioning = false;
    }
  }

  scheduleSourceFailureFallback(session, process) {
    this.clearSourceFailureDebounce(session);
    let timer = null;
    const confirmFailure = async () => {
      if (session.sourceFailureTimer !== timer || session.sourceFailureProcess !== process) return;
      session.sourceFailureTimer = null;
      session.sourceFailureProcess = null;
      if (
        this.sessions.get(session.pipelineId) !== session
        || session.pipelineProcess !== process
        || session.intentionalStop
        || session.transitioning
      ) return;
      await this.enterFallback(session);
    };
    session.sourceFailureProcess = process;
    timer = this.scheduleTimeout(confirmFailure, sourceFailureFallbackDelay(session));
    session.sourceFailureTimer = timer;
    if (timer && typeof timer.unref === 'function') timer.unref();
  }

  handleSourceFailureSignal(session, process, message) {
    if (
      this.sessions.get(session.pipelineId) !== session
      || session.pipelineProcess !== process
      || session.intentionalStop
      || session.transitioning
      || session.source.type !== 'capture'
      || !/no (?:input )?signal|cannot autodetect input stream/i.test(String(message || ''))
    ) return;
    this.scheduleSourceFailureFallback(session, process);
  }

  handleSourceRecoverySignal(session, process) {
    if (
      this.sessions.get(session.pipelineId) !== session
      || session.pipelineProcess !== process
      || session.intentionalStop
      || session.source.type !== 'capture'
    ) return;
    this.clearSourceFailureDebounce(session);
  }

  handleSourceProcessExit(session, process) {
    if (this.sessions.get(session.pipelineId) !== session || session.intentionalStop || session.transitioning) return;
    if (session.mode === 'shared-relay' && session.pipelineProcess !== process) return;
    this.clearSourceFailureDebounce(session);
    if (session.source.type === 'fallback') {
      this.clearFallbackRecovery(session);
      const shutdowns = this.stopSessionProcesses(session);
      this.finalizePipelineRun(session, { stopMode: 'discard', outcome: 'error' });
      this.finalizeRunLogsAfter(session, shutdowns);
      session.status = 'error';
      session.lastSourceError = '黑屏静音回退进程已结束，请检查编码器和输出配置';
      this.store.patch('pipelines', session.pipelineId, { status: 'error' });
      return;
    }
    const failureMessage = process && (process.lastSourceError || process.lastError);
    // 启动竞态：ffmpeg 快速失败时 exit 事件可能先于 stderr 冲刷，lastSourceError 尚为空，
    // 但非零退出码（如 DeckLink 打开失败 251）已经表明采集源异常，需按源失败继续重试/回退。
    const exitCode = process && process.exitCode;
    const captureExitFailure = session.mode === 'shared-relay'
      && session.source
      && session.source.type === 'capture'
      && typeof exitCode === 'number'
      && exitCode !== 0;
    if (!isSourceFailureMessage(failureMessage) && !captureExitFailure) return;
    if (this.scheduleStartupSourceRetry(session, process)) return;
    this.scheduleSourceFailureFallback(session, process);
  }

  startPipeline(pipelineId) {
    if (this.pendingPipelineRestarts.has(pipelineId)) {
      const error = new Error('延时直播正在等待旧进程退出，请稍后重试');
      error.statusCode = 409;
      throw error;
    }
    if (this.pendingPipelineShutdowns.has(pipelineId)) {
      const error = new Error('延时直播正在等待旧进程退出，请稍后重试');
      error.statusCode = 409;
      throw error;
    }
    const state = this.store.getState();
    const pipeline = state.pipelines.find(item => item.id === pipelineId);
    if (!pipeline) throw new Error(`未找到管线 ${pipelineId}`);

    const source = resolvePipelineSource(pipeline, state, {
      resolveSceneSource: (sceneId, sceneState) => resolveSceneSource(sceneId, sceneState, this.rootDir),
    });
    if (source.sceneId || this.signalOwner(source, pipelineId)?.source?.sceneId) this.assertProgramAvailable(source, pipelineId);
    this.assertCaptureAvailable(source, pipelineId);
    this.ensureDecklinkAvailable(source);
    const configuredDestinations = (pipeline.destinationIds || [])
      .map(id => state.destinations.find(item => item.id === id))
      .filter(Boolean);
    const destinations = configuredDestinations.filter(item => item.enabled !== false);
    if (!destinations.length) throw new Error('管线没有启用的输出目标');

    const scene = source.sceneId && state.scenes.find(item => item.id === source.sceneId);
    const settings = mergeSettings(scene ? effectiveSceneSettings(pipeline.settings || {}, scene) : pipeline.settings);
    // A legacy task may have saved 4.2/3 while the old builder forced two references.
    // Preserve the reference count and report the level selection to the editor.
    const legacyAutoLevel = settings.live.level==='4.2' && settings.live.referenceFrames>2 &&
      settings.video.outputResolution==='1920x1080' && Number(settings.video.fps)>=59 &&
      resolveEncodingPlan(source,settings).videoEncoder==='h264_nvenc';
    if (legacyAutoLevel) settings.live.level='auto';
    require('./browserSource').activate(this.rootDir,settings);
    validateStaticWatermarkFiles(settings);
    const encodingPlan = resolveEncodingPlan(source, settings);
    const mode = settings.live.delayEnabled
      ? 'shared-relay'
      : (pipeline.mode || (destinations.length > 1 || source.type === 'capture' ? 'shared-relay' : 'direct'));
    if (encodingPlan.encodingMode === 'copy' && mode === 'direct') {
      const error = new Error('原样复制必须使用共享转推，直连推送只支持 CPU 或 NVENC 编码');
      error.statusCode = 400;
      throw error;
    }
    this.ensureEncodingPlanAvailable(encodingPlan);
    const existingSession = this.sessions.get(pipelineId);
    if (this.relayBufferFor(existingSession)) {
      const error = new Error('共享转推任务正在运行，请先停止后再重新开始');
      error.statusCode = 409;
      throw error;
    }
    if (existingSession) this.stopPipeline(pipelineId);
    this.prepareSceneSlides(settings, mode, source);
    const copyMode = encodingPlan.encodingMode === 'copy';
    const targetFps = copyMode ? 0 : outputTargetFps(settings);
    const expectedBitrateKbps = copyMode ? 0 : outputExpectedBitrateKbps(settings);
    const session = {
      pipelineId,
      name: pipeline.name,
      mode,
      source,
      originalSource: source,
      pipelineOriginalSource: source,
      pipelineOriginalSettings: mergeSettings(settings),
      legacyAutoLevel,
      settings,
      encodingPlan,
      encodingMode: encodingPlan.encodingMode,
      targetFps,
      expectedBitrateKbps,
      sourceFingerprint: sourceFingerprint(source),
      configuredDestinationIds: (pipeline.destinationIds || []).slice(),
      outputs: new Map(),
      outputRestartTimers: new Map(),
      startedAt: Date.now(),
      status: 'running',
      lastSourceError: '',
      recoveryTimer: null,
      fallbackRetryTimer: null,
      sourceFailureTimer: null,
      sourceFailureProcess: null,
      fallbackRecoverySuccesses: 0,
      startupSourceRetries: 0,
      startupSourceRetryTimer: null,
      probing: false,
      transitioning: false,
      intentionalStop: false,
      stopPromise: null,
      runId: '',
      runFinalized: false,
      liveDelayBuffer: null,
      relayBridge: null,
      liveDelayChannel: null,
      liveDelayReady: false,
      logWriters: new Map(),
      program: {
        pipelineId,
        kind: 'original',
        label: scene?.name || '原直播源',
        sceneId: source.sceneId || '',
        sourceLabel: source.name || pipeline.name || '原直播源',
        switchedAt: new Date().toISOString(),
        mediaIds: source.mediaIds || [],
      },
    };

    this.sessions.set(pipelineId, session);
    try {
      this.startSessionProcesses(session);
    } catch (error) {
      session.intentionalStop = true;
      const shutdowns = this.stopSessionProcesses(session);
      this.finalizeRunLogsAfter(session, shutdowns);
      this.sessions.delete(pipelineId);
      throw error;
    }

    session.runId = this.createPipelineRun(session, pipeline, destinations);
    this.store.patch('pipelines', pipelineId, { status: 'running', lastStartedAt: new Date().toISOString() });
    return this.describeSession(session);
  }

  async bindDestination(id, key, attach) {
    const fail = message => { throw Object.assign(new Error(message), {statusCode:409}); };
    const session = this.sessions.get(id);
    const check = () => {
      const state = this.store.getState();
      const task = state.pipelines.find(t => t.id === id);
      const dest = state.destinations.find(d => d.id === key);
      if (!task || !dest || this.sessions.get(id) !== session || session?.intentionalStop || session?.transitioning)
        fail('任务状态已变化，请刷新');
      const ids = task.destinationIds || [];
      if (attach && (!session || !['running','fallback'].includes(session.status) || dest.enabled === false))
        fail('请启用目标并选择在播任务');
      if (attach ? state.pipelines.some(t => t.destinationIds?.includes(key)) : !ids.includes(key))
        fail('关联已变化，请刷新');
      if (!attach && session && !state.destinations.some(d => ids.includes(d.id) && d.id !== key && d.enabled !== false))
        fail('请先添加其他目标，或停播后取消最后一路关联');
      return {dest,ids};
    };
    check();
    const buffer = session && this.relayBufferFor(session);
    if (session?.mode === 'shared-relay' && !session.liveDelayReady) fail('任务正在启动，请稍后重试');
    const port = attach && buffer ? await buffer.addLivePort() : null;
    try {
      const {dest,ids} = check();
      const destinationIds = attach ? [...ids,key] : ids.filter(k => k !== key);
      if (attach && port) {
        session.relayChannels.set(key,{destinationId:key,transport:'tcp',port,inputUrl:'tcp://127.0.0.1:'+port,outputUrl:''});
        this.startRelayOutput(session,dest);
      } else if (attach) this.startDirectOutput(session,dest,session.settings,session.targetFps);
      this.store.patch('pipelines',id,{destinationIds});
      if (session) session.configuredDestinationIds = destinationIds;
      if (!attach && session) {
        this.clearOutputRestart(session,key);
        const output = session.outputs.get(key);
        session.outputs.delete(key);
        const channel = session.relayChannels?.get(key);
        if (channel) buffer?.removeLivePort(channel.port);
        session.relayChannels?.delete(key);
        output?.stop();
      }
      return {ok:true};
    } catch (error) {
      if (port) buffer.removeLivePort(port);
      if (attach && session && !this.store.list('pipelines').some(t => t.id === id && t.destinationIds?.includes(key))) {
        const output = session.outputs.get(key);
        session.outputs.delete(key);
        session.relayChannels?.delete(key);
        output?.stop();
      }
      throw error;
    }
  }

  reconcileDestination(destinationId) {
    const state = this.store.getState();
    const destination = (state.destinations || []).find(item => item.id === destinationId) || null;
    const sessions = Array.from(this.sessions.values());
    const reconciled = [];

    for (const session of sessions) {
      const pipeline = (state.pipelines || []).find(item => item.id === session.pipelineId);
      const configured = Boolean(pipeline && (pipeline.destinationIds || []).includes(destinationId));
      const hasOutput = session.outputs.has(destinationId);
      if (!configured && !hasOutput) continue;

      const enabled = Boolean(configured && destination && destination.enabled !== false);
      if (session.liveDelayBuffer) {
        if (session.intentionalStop || !['running', 'fallback'].includes(session.status)) {
          reconciled.push({ pipelineId: session.pipelineId, destinationId, action: 'ignored-stopping' });
          continue;
        }
        const hasEnabledDestination = (pipeline && pipeline.destinationIds || [])
          .map(id => (state.destinations || []).find(item => item.id === id))
          .some(item => item && item.enabled !== false);
        if (hasEnabledDestination) {
          this.restartDelayedPipeline(session);
          reconciled.push({ pipelineId: session.pipelineId, destinationId, action: 'restarting-pipeline' });
        } else {
          this.stopPipeline(session.pipelineId);
          reconciled.push({ pipelineId: session.pipelineId, destinationId, action: 'stopped' });
        }
        continue;
      }
      if (session.mode === 'shared-relay') {
        const existing = session.outputs.get(destinationId);
        if (existing && typeof existing.stop === 'function') existing.stop();
        if (existing) session.outputs.delete(destinationId);
        if (enabled) this.startRelayOutput(session, destination);
        reconciled.push({ pipelineId: session.pipelineId, destinationId, action: enabled ? 'started' : 'removed' });
        continue;
      }

      const existing = session.outputs.get(destinationId);
      if (existing && typeof existing.stop === 'function') existing.stop();
      if (existing) session.outputs.delete(destinationId);
      if (enabled) {
        const settings = session.settings || mergeSettings(pipeline && pipeline.settings);
        this.startDirectOutput(session, destination, settings, session.targetFps ?? outputTargetFps(settings));
      }
      if (!session.outputs.size) this.stopPipeline(session.pipelineId);
      reconciled.push({ pipelineId: session.pipelineId, destinationId, action: enabled ? 'restarted' : 'removed' });
    }

    return { ok: true, reconciled };
  }

  reconcileRoom(roomId) {
    const state = this.store.getState();
    const room = (state.rooms || []).find(item => item.id === roomId) || null;
    const sessions = Array.from(this.sessions.values());
    const reconciled = [];

    for (const session of sessions) {
      const pipeline = (state.pipelines || []).find(item => item.id === session.pipelineId);
      const usesRoom = session.source && session.source.roomId === roomId
        || pipeline && pipeline.input && pipeline.input.type === 'room' && pipeline.input.roomId === roomId;
      if (!usesRoom) continue;
      if (!room || room.enabled === false) {
        this.stopPipeline(session.pipelineId);
        reconciled.push({ pipelineId: session.pipelineId, roomId, action: 'stopped' });
      } else {
        this.startPipeline(session.pipelineId);
        reconciled.push({ pipelineId: session.pipelineId, roomId, action: 'restarted' });
      }
    }

    return { ok: true, reconciled };
  }

  signalOwner(source, excludeId = '') {
    for (const session of this.sessions.values()) {
      if (session.pipelineId === excludeId || session.intentionalStop || ['error', 'stopped'].includes(session.status)) continue;
      const active = session.status === 'fallback' ? session.originalSource : session.source;
      if ([active, session.pendingProgramSource].some(item => sameSignal(item, source))) return session;
    }
    return null;
  }

  assertProgramAvailable(source, pipelineId) {
    const owner = this.signalOwner(source, pipelineId);
    if (owner) throw Object.assign(new Error(`该信号正在由分发任务“${owner.name || owner.pipelineId}”使用`), { statusCode: 409 });
  }

  assertCaptureAvailable(source, excludeId = '') {
    const resource = captureInputResource({ input: source });
    if (!resource) return;
    for (const session of this.sessions.values()) {
      if (session.pipelineId === excludeId || session.intentionalStop) continue;
      const occupied = [session.source, session.status === 'fallback' && session.originalSource, session.pendingProgramSource]
        .some(input => captureInputResource({ input })?.key === resource.key);
      if (occupied) {
        const error = new Error(`${resource.label}已被分发任务“${session.name || session.pipelineId}”占用`);
        error.statusCode = 409;
        throw error;
      }
    }
  }

  findPreviewSource(source) {
    const fingerprint = sourceFingerprint(source);
    for (const session of this.sessions.values()) {
      if (!['running', 'fallback'].includes(session.status) || session.intentionalStop) continue;
      const active = session.status === 'fallback' ? session.originalSource : session.source;
      const resource = captureInputResource({ input: source });
      if (resource ? resource.key !== captureInputResource({ input: active })?.key
        : session.sourceFingerprint !== fingerprint) continue;
      if (session.mode === 'shared-relay' && session.previewMirror) {
        return this.findProgramPreviewSource(session.pipelineId);
      }
      if (session.status === 'fallback' && session.source.type === 'fallback') {
        return { kind: 'fallback', source: { ...session.source } };
      }
      if (session.mode === 'shared-relay') return { kind: 'relay-restart-required' };
      if (session.mode === 'direct' && session.source.type === 'capture') return { kind: 'direct-capture' };
    }
    return null;
  }

  async appendLiveMedia(pipelineId, sceneId, switchedAt, mediaIds) {
    const session = this.sessions.get(pipelineId);
    const fail = (message, statusCode=409) => { throw Object.assign(new Error(message), {statusCode}); };
    if (!session || session.mode !== 'shared-relay' || session.intentionalStop || session.probing ||
        session.transitioning || !['running','fallback'].includes(session.status) ||
        !sceneId || session.program?.sceneId !== sceneId || session.originalSource?.sceneId !== sceneId ||
        !switchedAt || session.program.switchedAt !== switchedAt) {
      fail('播出场景已变化或正在切换，请刷新后重新添加');
    }
    const state = this.store.getState();
    const scene = state.scenes.find(item => item.id === sceneId);
    if (scene?.sourceType !== 'playlist' || !Array.isArray(scene.playlist)) fail('当前场景不是视频列表');
    if (!Array.isArray(mediaIds) || !mediaIds.length || mediaIds.some(id => typeof id !== 'string' || !id)) {
      fail('请至少选择一个有效的视频素材',400);
    }
    const playlist = [...scene.playlist, ...mediaIds];
    const proposed = {...state, scenes:state.scenes.map(item => item.id===sceneId ? {...item,playlist} : item)};
    this.assertProgramAvailable({type:'playlist',sceneId,mediaIds:playlist},pipelineId);
    const source = resolveSceneSource(sceneId, proposed, this.rootDir);
    session.transitioning = true;
    session.pendingProgramSource = source;
    this.clearFallbackRecovery(session);
    try {
      // Start the new manifest at entry one, retaining the active audio and existing outputs.
      const plan = resolveEncodingPlan(source,session.settings);
      this.ensureEncodingPlanAvailable(plan);
      await this.transitionSharedRelaySource(session,{
        source,settings:session.settings,status:'running',refreshWarmupMs:sceneWarmupMs(source,plan),
      });
      session.resumeSec = 0;
      session.originalSource = source;
      session.pipelineOriginalSource = {...source};
      session.sourceFingerprint = sourceFingerprint(source);
      session.program.mediaIds = playlist.slice();
      session.program.switchedAt = new Date().toISOString();
      this.store.patch('scenes',sceneId,{playlist,updatedAt:session.program.switchedAt});
      return {playlist,program:this.programState(pipelineId)};
    } finally {
      if (session.source !== source && source.manifestPath) {
        try { fs.unlinkSync(source.manifestPath); } catch {}
      }
      session.pendingProgramSource = null;
      session.transitioning = false;
      if (session.status === 'fallback' && !session.intentionalStop) this.scheduleFallbackRecovery(session);
    }
  }

  stageLiveAudio(pipelineId, sceneId, switchedAt, audio) {
    const session = this.sessions.get(pipelineId);
    if (!session || session.intentionalStop || session.transitioning || session.probing ||
        session.mode !== 'shared-relay' || !['running','fallback'].includes(session.status) ||
        !sceneId || sceneId !== session.program?.sceneId || !switchedAt ||
        switchedAt !== session.program.switchedAt) {
      throw Object.assign(new Error('播出场景已变化，请刷新后重新打开高级修改'), {statusCode:409});
    }
    // Only a successful take replaces program. Failed takes keep the pending edit.
    session.program.pendingAudio = { ...audio };
    return this.programState(pipelineId);
  }

  async applyLiveEncoding(pipelineId, sceneId, switchedAt, changes) {
    const session=this.sessions.get(pipelineId);
    if (!session || !switchedAt || session.program?.switchedAt!==switchedAt ||
        session.program.sceneId!==sceneId || session.transitioning || session.probing ||
        session.intentionalStop || session.mode!=='shared-relay' || session.status!=='running') {
      throw Object.assign(new Error('任务状态已变化，请重新打开分发任务'),{statusCode:409});
    }
    const task=this.store.list('pipelines').find(item=>item.id===pipelineId);
    if (!task) throw Object.assign(new Error('任务不存在'),{statusCode:404});
    const apply=encodingChanges(changes);
    const settings=apply(session.settings);
    const original=apply(session.pipelineOriginalSettings || session.settings);
    const saved=apply(task.settings || {});
    if (session.legacyAutoLevel && !Object.hasOwn(changes,'level')) saved.live.level=settings.live.level;
    const plan=resolveEncodingPlan(session.originalSource,settings);
    if (plan.videoEncoder==='copy' || session.encodingPlan?.videoEncoder==='copy' ||
        (changes.audioBitrateKbps!==undefined && plan.audioEncoder!=='aac') ||
        plan.audioEncoder!==session.encodingPlan?.audioEncoder) {
      throw Object.assign(new Error('原样复制或音频格式切换需要停止任务后调整'),{statusCode:409});
    }
    if (changes.preset && !({
      h264_nvenc:/^p[1-7]$/,h264_amf:/^(balanced|speed|quality)$/,
      h264_qsv:/^(veryfast|faster|fast|medium|slow|slower|veryslow)$/,
      libx264:/^(ultrafast|superfast|veryfast|faster|fast|medium|slow|slower|veryslow)$/,
    }[plan.videoEncoder]?.test(changes.preset))) throw Object.assign(new Error('Preset 与编码器不兼容'),{statusCode:400});
    this.ensureEncodingPlanAvailable(plan);
    if (changes.outputResolution || changes.fps) {
      await this.prepareSceneSlides(settings, session.mode, session.originalSource, { background:true });
      if (this.sessions.get(pipelineId) !== session || session.status !== 'running' ||
          session.program?.switchedAt !== switchedAt || session.transitioning || session.intentionalStop) {
        throw Object.assign(new Error('准备幻灯片时节目已变化，请重新打开分发任务'), {statusCode:409});
      }
      original.slideshow=settings.slideshow;
    }
    // Build once before touching any exclusive device or the running relay.
    buildSharedRelayArgs(session.originalSource,[session.liveDelayChannel],settings);
    const program=await this.refreshLiveScene(pipelineId,sceneId,switchedAt,{settings,original,saved});
    return {program,encodingMode:session.encodingMode,delaySeconds:settings.live.delayEnabled?settings.live.delaySeconds:0};
  }

  planMediaRefresh(session, source) {
    const playout = this.relayBufferFor(session)?.scenePlayout;
    if (session.status !== 'running' || source.still || !source.mediaIds?.length ||
        !['playlist','file'].includes(source.type)) return null;
    if (!playout?.reserveMediaCut || !Number.isFinite(playout.presentedMs)) {
      throw new Error('正在等待视频首帧，请稍后刷新');
    }
    const assets = this.store.list('mediaAssets');
    const clips = source.mediaIds.map(id => assets.find(x => x.id === id));
    const durations = clips.map(a => Number(a?.durationSec || a?.duration || a?.durationSeconds));
    if (durations.some(t => !(t > 0) || !Number.isFinite(t))) throw new Error('无法确定视频时长，已保留原播放进度');
    const total = durations.reduce((a,b) => a+b,0);
    // A negative audio offset previously inserted cloned video at the start.
    const padMs = Math.max(0, -(session.settings.audio.offsetMs || 0));
    const fps = Number(session.settings.video.fps) || 30;
    const cutMs = Math.ceil((Math.max(playout.presentedMs, padMs) + 950) * fps / 1000) * 1000 / fps;
    const absolute = (session.resumeSec || 0) + (cutMs - padMs) / 1000;
    if (source.loop === false && absolute > total - 0.65) throw new Error('视频即将结束，已保留原播放进度');
    source.resumeSec = Number((source.loop === false ? absolute : absolute % total).toFixed(6));
    if (source.type === 'playlist' && clips.length > 1 && !source.seekable) {
      throw new Error('视频列表缺少定位信息，已保留原播放进度');
    }
    if (clips.length === 1) {
      source.type = 'file';
      source.path = clips[0].path;
    }
    return {playout, ticket:playout.reserveMediaCut(cutMs)};
  }

  async holdCaptureForRefresh(session) {
    const bridge = this.relayBufferFor(session);
    const playout = bridge?.scenePlayout;
    const old = session.pipelineProcess;
    if (!playout?.reserveCaptureFrame || !old || old.sourceFailureReported) {
      throw new Error('采集信号尚未稳定，请稍后重试');
    }
    const waitMs = Math.min(12000, Math.max(3000, (Number(session.settings.live.keyframeSec) || 2) * 1000 + 1500));
    const ticket = playout.reserveCaptureFrame(waitMs);
    try {
      const inputData = await ticket.picture;
      if (session.intentionalStop || this.sessions.get(session.pipelineId) !== session ||
          bridge.scenePlayout !== playout || old.sourceFailureReported) throw new Error('采集信号已变化，刷新已取消');
      // The selected picture is the final composition. Do not reapply transforms or layers.
      const settings = mergeSettings({
        live:{...session.settings.live, videoEncoder:session.encodingPlan.videoEncoder, lookahead:false},
        video:{...session.settings.video, sourceLayout:null},
        audio:{...session.settings.audio, gainDb:0, offsetMs:0, mute:true},
      });
      const source = {...createFallbackSource(settings), sceneId:session.program.sceneId, captureHold:true};
      await this.transitionSharedRelaySource(session, {
        source, settings, status:'running', switchTimeoutMs:1800, refreshWarmupMs:70,
        hold:{ticket, inputData, playout},
      });
    } finally {
      ticket.release();
    }
    await old.exitPromise;
  }

  async refreshLiveScene(pipelineId, sceneId, switchedAt, encodingUpdate=null) {
    const session = this.sessions.get(pipelineId);
    const fail = message => { throw Object.assign(new Error(message), {statusCode:409}); };
    if (!session || session.mode !== 'shared-relay' || session.transitioning || session.probing ||
        session.intentionalStop || !['running','fallback'].includes(session.status) ||
        !sceneId || session.program?.sceneId !== sceneId ||
        (switchedAt !== undefined && switchedAt !== session.program.switchedAt)) fail('节目已变化或正在切换，请刷新后重试');
    const scene = this.store.list('scenes').find(x => x.id === sceneId);
    if (!scene || session.originalSource?.sceneId !== sceneId) fail('当前节目与场景不匹配');
    const settings = encodingUpdate?.settings || {...session.settings, audio: {...session.settings.audio, ...session.program.pendingAudio}};
    const source = {...session.originalSource};
    const plan = resolveEncodingPlan(source, settings);
    this.ensureEncodingPlanAvailable(plan);
    const captureRefresh = session.status === 'running' && source.type === 'capture';
    session.transitioning = true;
    this.clearFallbackRecovery(session);
    let holding = null, mediaCut = null;
    try {
      mediaCut = this.planMediaRefresh(session, source);
      if (captureRefresh) {
        await this.holdCaptureForRefresh(session);
        holding = session.pipelineProcess;
      }
      if (this.sessions.get(pipelineId) !== session || session.intentionalStop) fail('任务已停止');
      await this.transitionSharedRelaySource(session, {
        source, settings, status: 'running', refreshWarmupMs: sceneWarmupMs(source, plan),
        ...(holding ? {switchTimeoutMs:5000} : {}),
        ...(mediaCut ? {mediaCut,switchTimeoutMs:2400} : {}),
        encodingUpdate,patch:encodingUpdate?{settings:encodingUpdate.saved}:{},
      });
      if (encodingUpdate) return this.programState(pipelineId);
      session.settings = settings;
      session.encodingPlan = plan;
      delete session.program.pendingAudio;
      session.resumeSec = source.resumeSec || 0;
      session.program.switchedAt = new Date().toISOString();
      return this.programState(pipelineId);
    } catch (error) {
      if (holding && session.pipelineProcess === holding && !session.intentionalStop && this.sessions.get(pipelineId) === session) {
        // Reopen with the proven settings first. A real loss must not leave a still on air indefinitely.
        try {
          await this.transitionSharedRelaySource(session, {
            source, settings:session.settings, status:'running', refreshWarmupMs:180, switchTimeoutMs:3500,
          });
        } catch {
          if (session.pipelineProcess === holding && !session.intentionalStop && this.sessions.get(pipelineId) === session) {
            session.transitioning = false;
            await this.enterFallback(session);
          }
        }
      }
      throw error;
    } finally {
      mediaCut?.ticket.release();
      session.transitioning = false;
      if (session.status === 'fallback' && !session.intentionalStop) this.scheduleFallbackRecovery(session);
      if (captureRefresh && !holding && !session.intentionalStop && this.sessions.get(pipelineId) === session) {
        const current = session.pipelineProcess;
        if (current?.sourceFailureReported || current?.status === 'exited') this.scheduleSourceFailureFallback(session,current);
      }
    }
  }

  programState(pipelineId) {
    const session = this.sessions.get(pipelineId);
    return session && session.program ? JSON.parse(JSON.stringify({...session.program, liveLayers:Boolean(session.pipelineProcess?.liveLayers && session.status==='running'),
      ...(session.legacyAutoLevel ? {legacyAutoLevel:true} : {}),appliedAudio:{
      offsetMs:session.settings?.audio?.offsetMs ?? 0, gainDb:session.settings?.audio?.gainDb ?? 0,
      mute:session.settings?.audio?.mute === true
    }})) : null;
  }

  programStates() {
    return Object.fromEntries(Array.from(this.sessions.keys()).map(pipelineId => [pipelineId, this.programState(pipelineId)]));
  }

  findProgramPreviewSource(pipelineId) {
    const session = this.sessions.get(pipelineId);
    if (!session || !['running', 'fallback'].includes(session.status)) return null;
    if (session.mode !== 'shared-relay' || !session.previewMirror) return null;
    const bridge = this.relayBufferFor(session);
    return {
      kind: 'relay',
      subscribe: bridge?.subscribePreview?.bind(bridge),
      previewMirror: { ...session.previewMirror },
      // Only bypass video encoding for a known browser-compatible PGM.
      copyPreviewVideo: ['libx264', 'h264_nvenc', 'h264_qsv', 'h264_amf'].includes(session.encodingPlan?.videoEncoder)
        && ['yuv420p', 'nv12'].includes(session.settings?.live?.pixelFormat || 'yuv420p'),
      sourceLabel: session.program && session.program.label || session.name || '当前节目',
      epoch: session.program && session.program.switchedAt || '',
    };
  }

  recordingInput(pipelineId) {
    const session = this.sessions.get(pipelineId);
    if (!session || !['running', 'fallback'].includes(session.status)) {
      const error = new Error('分发任务当前没有运行，无法录制');
      error.statusCode = 409;
      throw error;
    }
    if (session.mode !== 'shared-relay' || !session.recordingMirror) {
      const error = new Error('录制只支持正在运行的共享转推任务');
      error.statusCode = 409;
      throw error;
    }
    return {
      ...session.recordingMirror,
      bitrateKbps: positiveFinite(session.pipelineProcess && session.pipelineProcess.metrics && session.pipelineProcess.metrics.bitrateKbps),
    };
  }

  isMediaInProgram(mediaId) {
    return Array.from(this.sessions.values()).some(session => (
      session.program?.mediaIds?.includes(mediaId) || session.pendingProgramSource?.mediaIds?.includes(mediaId)
    ));
  }

  prepareSceneSlides(settings, mode, source, { background = false } = {}) {
    if (settings.slideshow.images.length) {
      let resolution = settings.video.outputResolution;
      // Render the transparent layer once at its on-air size. Decoding full-size
      // ARGB frames in both encoders is costly during a scene handoff.
      if (mode === 'shared-relay' && source.sceneId && settings.slideshow.images.length > 1
          && settings.slideshow.layout?.width < 1920 && /^\d+x\d+$/.test(resolution)) {
        const { width, height } = slideshowLayerSize(resolution, settings.slideshow.layout);
        if (width >= 16 && height >= 16) resolution = `${width}x${height}`;
      }
      const prepared = this.prepareSlideshow({
        ...(background ? {runner:backgroundRunner} : {}),
        rootDir: this.rootDir,
        slideshow: settings.slideshow,
        resolution,
        fps: settings.video.fps,
        binaries: this.mediaBinaries,
      });
      const apply = result => { if (result.preparedPath) settings.slideshow.preparedPath = result.preparedPath; };
      if (prepared?.then) return prepared.then(apply);
      apply(prepared);
    }
  }

  async transitionProgram(session, { source, settings, program }) {
    this.assertProgramAvailable(source, session.pipelineId);
    if (session.source?.type === 'capture' && sameSignal(session.source, source)) {
      throw Object.assign(new Error('该采集接口已在当前节目播出'), { statusCode: 409 });
    }
    const nextSettings = mergeSettings(settings);
    if (session.legacyAutoLevel) nextSettings.live.level=session.settings.live.level;
    this.prepareSceneSlides(nextSettings, session.mode, source);
    require('./browserSource').activate(this.rootDir,nextSettings);
    validateStaticWatermarkFiles(nextSettings);
    this.ensureDecklinkAvailable(source);
    const nextPlan = resolveEncodingPlan(source, nextSettings);
    this.ensureEncodingPlanAvailable(nextPlan);

    const relayBuffer = this.relayBufferFor(session);
    if (!relayBuffer || typeof relayBuffer.beginInputSwitch !== 'function') {
      throw new Error('当前共享转推中继不支持原子节目切换');
    }
    const previousProcess = session.pipelineProcess;
    const previousSource = session.source;
    const transition = relayBuffer.beginInputSwitch({
      timeoutMs: 12_000,
      warmupMs: sceneWarmupMs(source, nextPlan),
    });
    const signal = captureSignalGate(transition, source, nextSettings);
    let candidate = null;
    let committed = false;
    session.transitioning = true;
    session.pendingProgramSource = source;
    this.clearFallbackRecovery(session);
    try {
      candidate = this.startSharedRelaySource(session, [session.liveDelayChannel], {
        source,
        settings: nextSettings,
        assign: false,
        onExit: process => {
          if (!committed) {
            transition.abort(new Error(`候选节目进程在切换前已退出（code=${process.exitCode ?? 'unknown'}）`));
            return;
          }
          queueMicrotask(() => this.handleSourceProcessExit(session, process));
        },
        onSourceFailure: (process, message) => {
          if (committed) this.handleSourceFailureSignal(session, process, message);
          else if (source.type === 'capture' && /no (?:input )?signal/i.test(message)) signal.lost();
          else transition.abort(new Error(String(message || '候选节目输入不可用')));
        },
        onSourceRecovered: (process, message) => {
          if (!committed) signal.recovered(message);
          else this.handleSourceRecoverySignal(session, process);
        },
      });
      try { await transition.ready; } finally { signal.cancel(); }
      if (this.sessions.get(session.pipelineId) !== session || session.intentionalStop) {
        throw new Error('分发任务已停止，节目切换已取消');
      }
      await transition.commit({ useReadyPrefix: true });
      committed = true;
      session.resumeSec = 0;
      session.settings = nextSettings;
      this.setSessionSource(session, source);
      session.sourceFingerprint = sourceFingerprint(source);
      session.originalSource = source;
      session.status = 'running';
      session.lastSourceError = '';
      session.pipelineProcess = candidate;
      session.program = {
        pipelineId: session.pipelineId,
        kind: String(program.kind || 'scene'),
        label: String(program.label || '画面场景'),
        sourceLabel: String(program.sourceLabel || source.name || program.label || '画面场景'),
        sceneId: String(program.sceneId || ''),
        mediaId: String(program.mediaId || ''),
        mediaIds: Array.isArray(program.mediaIds) ? program.mediaIds.map(String) : [],
        switchedAt: new Date().toISOString(),
      };
      if (previousProcess && previousProcess !== candidate && typeof previousProcess.stop === 'function') {
        previousProcess.stop();
        if (previousSource?.type === 'capture') await previousProcess.exitPromise;
      }
      if (!session.intentionalStop && this.sessions.get(session.pipelineId) === session) {
        const patch = { status: 'running' };
        if (session.program.kind === 'scene' && session.program.sceneId) {
          patch.input = { type: 'scene', sceneId: session.program.sceneId };
          session.pipelineOriginalSource = { ...source };
          session.pipelineOriginalSettings = nextSettings;
        }
        this.store.patch('pipelines', session.pipelineId, patch);
      }
      return this.programState(session.pipelineId);
    } catch (error) {
      if (!committed) {
        try { transition.abort(error); } catch {}
        try { await transition.ready; } catch {}
        if (candidate && candidate !== previousProcess && typeof candidate.stop === 'function') {
          try { candidate.stop(); } catch {}
          if (source.type === 'capture') await candidate.exitPromise;
        }
      }
      throw error;
    } finally {
      session.transitioning = false;
      session.pendingProgramSource = null;
    }
  }

  switchProgram(pipelineId, snapshot = {}) {
    const session = this.sessions.get(pipelineId);
    if (!session || !['running', 'fallback'].includes(session.status)) {
      const error = new Error('分发任务当前没有运行，无法切换画面');
      error.statusCode = 409;
      throw error;
    }
    if (session.mode !== 'shared-relay') {
      const error = new Error('画面切换只支持共享转推任务');
      error.statusCode = 409;
      throw error;
    }
    if (session.transitioning) {
      const error = new Error('分发任务正在切换画面，请稍后重试');
      error.statusCode = 409;
      throw error;
    }
    if (!snapshot.source) {
      const error = new Error('待切换画面缺少输入源');
      error.statusCode = 400;
      throw error;
    }
    return this.transitionProgram(session, {
      source: { ...snapshot.source },
      settings: snapshot.settings || session.pipelineOriginalSettings,
      program: snapshot,
    });
  }

  restoreProgram(pipelineId) {
    const session = this.sessions.get(pipelineId);
    if (session?.transitioning) throw Object.assign(new Error('分发任务正在切换画面，请稍后重试'), { statusCode: 409 });
    if (!session || !['running', 'fallback'].includes(session.status)) {
      const error = new Error('分发任务当前没有运行，无法恢复直播源');
      error.statusCode = 409;
      throw error;
    }
    if (session.mode !== 'shared-relay') {
      const error = new Error('画面切换只支持共享转推任务');
      error.statusCode = 409;
      throw error;
    }
    return this.transitionProgram(session, {
      source: { ...session.pipelineOriginalSource },
      settings: session.pipelineOriginalSettings,
      program: {
        kind: 'original',
        label: session.pipelineOriginalSource.sceneId ? session.pipelineOriginalSource.name.replace(/^画面场景：/, '') : '原直播源',
        sceneId: session.pipelineOriginalSource.sceneId || '',
        sourceLabel: session.pipelineOriginalSource.name || session.name || '原直播源',
        mediaIds: session.pipelineOriginalSource.mediaIds || [],
      },
    });
  }

  finishPipelineStop(session) {
    if (this.sessions.get(session.pipelineId) !== session) return;
    this.finalizePipelineRun(session, { stopMode: session.reportStopMode || 'drain' });
    this.stopOutputProcesses(session);
    this.finalizeRunLogs(session);
    session.liveDelayBuffer = null;
    session.relayBridge = null;
    session.status = 'stopped';
    this.sessions.delete(session.pipelineId);
    this.store.patch('pipelines', session.pipelineId, {
      status: 'stopped',
      lastStoppedAt: new Date().toISOString(),
    });
  }

  stopPipeline(pipelineId, { mode = 'discard', waitForExit = false } = {}) {
    this.pendingPipelineRestarts.delete(pipelineId);
    const session = this.sessions.get(pipelineId);
    if (!session) {
      try { this.store.patch('pipelines', pipelineId, { status: 'stopped', lastStoppedAt: new Date().toISOString() }); } catch {}
      return { ok: true, status: 'not-running' };
    }

    const drainDelay = mode === 'drain' && session.liveDelayBuffer;
    if (drainDelay) {
      if (session.status === 'draining') {
        return { ok: true, status: 'draining', liveDelay: session.liveDelayBuffer.describe() };
      }
      session.intentionalStop = true;
      session.reportStopMode = 'drain';
      this.clearFallbackRecovery(session);
      // drain 开始前（输出进程仍在运行）先保存输出采样快照，供 finalizePipelineRun
      // 写入 run.outputs，避免排空结束保存快照时输出进程已全部退出导致采样丢失。
      try {
        session.reportOutputSnapshot = (this.describeSession(session, { historyMode: 'none' }) || {}).outputs || [];
      } catch {
        session.reportOutputSnapshot = [];
      }
      session.status = 'draining';
      this.store.patch('pipelines', pipelineId, { status: 'draining' });
      const sourceExits = this.stopSourceProcess(session);
      const outputExits = Array.from(session.outputs.values())
        .map(output => output.exitPromise)
        .filter(Boolean);
      session.stopPromise = (async () => {
        await Promise.allSettled(sourceExits);
        if (this.sessions.get(pipelineId) !== session || session.status !== 'draining') return;
        await session.liveDelayBuffer.beginDrain();
        if (this.sessions.get(pipelineId) !== session || session.status !== 'draining') return;
        await Promise.allSettled(outputExits);
        if (this.sessions.get(pipelineId) !== session || session.status !== 'draining') return;
        this.finishPipelineStop(session);
      })().catch(error => this.handleLiveDelayFailure(session, error));
      return { ok: true, status: 'draining', liveDelay: session.liveDelayBuffer.describe() };
    }

    session.intentionalStop = true;
    session.reportStopMode = mode;
    this.clearFallbackRecovery(session);
    this.finalizePipelineRun(session, { stopMode: mode });
    const delayedShutdown = Boolean(this.relayBufferFor(session));
    const shutdowns = this.stopSessionProcesses(session);
    const shutdownPromise = this.finalizeRunLogsAfter(session, shutdowns);
    if (delayedShutdown) {
      const token = {};
      this.pendingPipelineShutdowns.set(pipelineId, token);
      token.promise = shutdownPromise.finally(() => {
        if (this.pendingPipelineShutdowns.get(pipelineId) === token) {
          this.pendingPipelineShutdowns.delete(pipelineId);
        }
      });
    }
    session.status = 'stopped';
    this.sessions.delete(pipelineId);
    this.store.patch('pipelines', pipelineId, { status: 'stopped', lastStoppedAt: new Date().toISOString() });
    if (waitForExit) return shutdownPromise.then(() => ({ ok: true, status: 'stopped' }));
    return { ok: true, status: 'stopped' };
  }

  describeProcess(proc) {
    const uptimeSec = proc.startedAt ? Math.floor((Date.now() - proc.startedAt) / 1000) : 0;
    return {
      id: proc.id,
      role: proc.role,
      pid: proc.pid,
      status: proc.status,
      uptimeSec,
      uptime: secondsToHuman(uptimeSec),
      logFile: proc.logFile,
      lastError: proc.lastError || '',
      metrics: proc.metrics || {},
      bitrateKbps: proc.metrics && proc.metrics.bitrateKbps ? proc.metrics.bitrateKbps : 0,
      fps: proc.metrics && proc.metrics.fps ? proc.metrics.fps : 0,
      droppedFrames: proc.metrics && proc.metrics.drop ? proc.metrics.drop : 0,
      dropRatePercent: proc.metrics && proc.metrics.dropRatePercent ? proc.metrics.dropRatePercent : 0,
      udpOverruns: proc.metrics && proc.metrics.udpOverruns ? proc.metrics.udpOverruns : 0,
      corruptPackets: proc.metrics && proc.metrics.corruptPackets ? proc.metrics.corruptPackets : 0,
      exitCode: proc.exitCode,
      signal: proc.signal,
    };
  }

  describeOutput(output, options = {}) {
    const history = this.historyForOutput(output.id, options);
    const fullHistory = this.outputHistory.get(output.id) || [];
    const latestFullPoint = fullHistory[fullHistory.length - 1] || null;
    const recentDrop = this.recentDropForOutput(output.id, {
      now: options.now || Date.now(),
      windowSec: options.recentDropWindowSec || 30,
    });
    const effectiveFps = effectiveOutputFps(recentDrop, latestFullPoint);
    if (output.sharedProcess) {
      const described = this.describeProcess(output.sharedProcess);
      const latest = latestFullPoint || history[history.length - 1] || null;
      const encodingMode = output.encodingMode || latest && latest.encodingMode;
      const copyMode = encodingMode === 'copy';
      const combinedMetrics = latest
        ? { ...(described.metrics || {}), ...latest }
        : (described.metrics || {});
      return {
        ...described,
        ...(latest ? {
          metrics: { ...(described.metrics || {}), ...latest },
          bitrateKbps: latest.bitrateKbps,
          actualBitrateAvailable: Boolean(latest.actualBitrateAvailable),
          actualBitrateStatus: latest.actualBitrateStatus || 'unavailable',
          transportMetricSource: latest.transportMetricSource,
          fps: latest.fps,
          targetFps: latest.targetFps,
          totalDroppedFrames: finiteNumber(latest.totalDroppedFrames, finiteNumber(latest.droppedFrames)),
          totalDropRatePercent: finiteNumber(latest.totalDropRatePercent, finiteNumber(latest.dropRatePercent)),
          encoderSpeed: finiteNumber(latest.speed),
        } : {}),
        droppedFrames: recentDrop.droppedFrames,
        dropRatePercent: recentDrop.dropRatePercent,
        recentDroppedFrames: recentDrop.droppedFrames,
        recentDropRatePercent: recentDrop.dropRatePercent,
        recentDropWindowSec: recentDrop.windowSec,
        recentFrameDelta: recentDrop.frameDelta,
        recentExpectedFrameDelta: recentDrop.expectedFrameDelta,
        recentMeasuredFps: recentDrop.measuredFps,
        effectiveFps,
        bitrateKbps: latest && latest.actualBitrateAvailable ? latest.bitrateKbps : null,
        actualBitrateAvailable: Boolean(latest && latest.actualBitrateAvailable),
        actualBitrateStatus: latest && latest.actualBitrateStatus || 'unavailable',
        transportMetricSource: latest && latest.transportMetricSource,
        networkDropAvailable: Boolean(latest && latest.networkDropAvailable),
        networkLossActive: Boolean(latest && latest.networkLossActive),
        transportShortfallPercent: latest && Number.isFinite(Number(latest.transportShortfallPercent))
          ? Number(latest.transportShortfallPercent)
          : null,
        udpOverruns: Number(latest && latest.udpOverruns) || described.udpOverruns || 0,
        corruptPackets: Number(latest && latest.corruptPackets) || described.corruptPackets || 0,
        id: output.id,
        role: output.role || 'output',
        destination: publicDestinationDescriptor(output.destination),
        encodingMode,
        metrics: sanitizeMonitorPoint(copyMode ? sanitizeCopyMetrics(combinedMetrics) : combinedMetrics),
        ...(copyMode ? {
          encoderSpeed: 0,
        } : {}),
        history,
      };
    }
    const described = this.describeProcess(output);
    const latest = latestFullPoint || history[history.length - 1] || null;
    const encodingMode = output.encodingMode || latest && latest.encodingMode;
    const copyMode = encodingMode === 'copy';
    const combinedMetrics = latest
      ? { ...(described.metrics || {}), ...latest }
      : (described.metrics || {});
    return {
      ...described,
      ...(latest ? {
        metrics: { ...(described.metrics || {}), ...latest },
        bitrateKbps: latest.bitrateKbps,
        actualBitrateAvailable: Boolean(latest.actualBitrateAvailable),
        actualBitrateStatus: latest.actualBitrateStatus || 'unavailable',
        transportMetricSource: latest.transportMetricSource,
        fps: latest.fps,
        targetFps: latest.targetFps,
        totalDroppedFrames: finiteNumber(latest.totalDroppedFrames, finiteNumber(latest.droppedFrames)),
        totalDropRatePercent: finiteNumber(latest.totalDropRatePercent, finiteNumber(latest.dropRatePercent)),
        encoderSpeed: finiteNumber(latest.speed),
      } : {}),
      droppedFrames: recentDrop.droppedFrames,
      dropRatePercent: recentDrop.dropRatePercent,
      recentDroppedFrames: recentDrop.droppedFrames,
      recentDropRatePercent: recentDrop.dropRatePercent,
      recentDropWindowSec: recentDrop.windowSec,
      recentFrameDelta: recentDrop.frameDelta,
      recentExpectedFrameDelta: recentDrop.expectedFrameDelta,
      recentMeasuredFps: recentDrop.measuredFps,
      effectiveFps,
      bitrateKbps: latest && latest.actualBitrateAvailable ? latest.bitrateKbps : null,
      actualBitrateAvailable: Boolean(latest && latest.actualBitrateAvailable),
      actualBitrateStatus: latest && latest.actualBitrateStatus || 'unavailable',
      transportMetricSource: latest && latest.transportMetricSource,
      networkDropAvailable: Boolean(latest && latest.networkDropAvailable),
      networkLossActive: Boolean(latest && latest.networkLossActive),
      transportShortfallPercent: latest && Number.isFinite(Number(latest.transportShortfallPercent))
        ? Number(latest.transportShortfallPercent)
        : null,
      udpOverruns: Number(latest && latest.udpOverruns) || described.udpOverruns || 0,
      corruptPackets: Number(latest && latest.corruptPackets) || described.corruptPackets || 0,
      destination: publicDestinationDescriptor(output.destination),
      encodingMode,
      metrics: sanitizeMonitorPoint(copyMode ? sanitizeCopyMetrics(combinedMetrics) : combinedMetrics),
      ...(copyMode ? {
        encoderSpeed: 0,
      } : {}),
      history,
    };
  }

  describeSession(session, options = {}) {
    const liveDelay = session.liveDelayBuffer
      ? session.liveDelayBuffer.describe()
      : {
        enabled: false,
        delaySeconds: 0,
        status: 'disabled',
        bufferedBytes: 0,
        bufferedPackets: 0,
        remainingSeconds: 0,
      };
    return {
      pipelineId: session.pipelineId,
      name: session.name,
      mode: session.mode,
      encodingMode: session.encodingMode,
      status: session.status,
      fallback: session.status === 'fallback',
      message: session.status === 'fallback' ? session.lastSourceError : '',
      liveDelay,
      source: {
        id: session.source.id,
        name: session.source.name,
        type: session.source.type,
        roomId: session.source.roomId || '',
      },
      program: this.programState(session.pipelineId),
      relay: session.pipelineProcess ? this.describeProcess(session.pipelineProcess) : (session.relay ? this.describeProcess(session.relay) : null),
      outputs: Array.from(session.outputs.values()).map(output => this.describeOutput(output, options)),
    };
  }

  monitor(options = {}) {
    const now = Number.isFinite(Number(options.now)) ? Number(options.now) : Date.now();
    const requestedRangeSec = options.rangeSec === undefined ? 900 : Math.max(0, Number(options.rangeSec) || 0);
    const rangeSec = Math.min(259200, requestedRangeSec);
    const hasExactRange = Number.isFinite(Number(options.from)) && Number.isFinite(Number(options.to));
    if (hasExactRange && Number(options.to) < Number(options.from)) throw new Error('结束时间不能早于开始时间');
    const retentionStart = now - HISTORY_RETENTION_MS;
    const from = hasExactRange
      ? Math.max(retentionStart, Number(options.from))
      : now - (rangeSec || 259200) * 1000;
    const to = hasExactRange ? Math.min(now, Number(options.to)) : now;
    const monitorOptions = {
      ...options,
      now,
      rangeSec: hasExactRange ? 0 : rangeSec,
      ...(hasExactRange ? { from, to } : {}),
      recentDropWindowSec: options.recentDropWindowSec || 30,
    };
    const active = Array.from(this.sessions.values()).map(session => this.describeSession(session, monitorOptions));
    const activeOutputs = active.flatMap(session => session.outputs.map(output => ({
      ...output,
      pipelineId: session.pipelineId,
      pipelineName: session.name,
      sourceName: session.source.name,
      pipelineStatus: session.status,
      pipelineMessage: session.message || '',
    })));
    const state = this.store.getState();
    const activeOutputIds = new Set(activeOutputs.map(output => output.id));
    const inactiveOutputs = (state.pipelines || []).flatMap(pipeline => (pipeline.destinationIds || []).map(destinationId => {
      const destination = (state.destinations || []).find(item => item.id === destinationId);
      const id = `${pipeline.id}-${destinationId}`;
      if (!destination || activeOutputIds.has(id)) return null;
      const history = this.historyForOutput(id, monitorOptions);
      const persistentHistory = monitorOptions.historyMode !== 'none' && monitorOptions.historyMode !== 'memory';
      const hasRetainedHistory = history.length > 0 || (
        persistentHistory && this.historyStore.hasHistory(id, { now, rangeSec: 259200 })
      );
      if (persistentHistory && destination.enabled !== false && !hasRetainedHistory) return null;
      const latest = history[history.length - 1] || null;
      const retainedLatest = latest || (
        persistentHistory
          ? this.historyStore.query(id, { now, rangeSec: 259200, maxPoints: 2 }).at(-1)
          : (this.outputHistory.get(id) || []).at(-1)
      ) || null;
      const savedVideoEncoder = pipeline.settings && pipeline.settings.live && pipeline.settings.live.videoEncoder;
      const encodingMode = retainedLatest && retainedLatest.encodingMode || explicitEncodingMode(savedVideoEncoder);
      const copyMode = encodingMode === 'copy';
      return {
        id,
        role: 'output',
        status: destination.enabled === false ? 'disabled' : 'stopped',
        destination: publicDestinationDescriptor(destination),
        pipelineId: pipeline.id,
        pipelineName: pipeline.name,
        sourceName: '',
        bitrateKbps: null,
        actualBitrateAvailable: false,
        actualBitrateStatus: 'unavailable',
        networkDropAvailable: false,
        fps: 0,
        encodingMode,
        encoderSpeed: copyMode ? 0 : Number(latest && latest.speed) || 0,
        targetFps: Number(latest && latest.targetFps) || 0,
        droppedFrames: 0,
        dropRatePercent: 0,
        totalDroppedFrames: Number(latest && (latest.totalDroppedFrames ?? latest.droppedFrames)) || 0,
        totalDropRatePercent: Number(latest && (latest.totalDropRatePercent ?? latest.dropRatePercent)) || 0,
        uptimeSec: 0,
        uptime: '00:00:00',
        metrics: latest || {},
        history,
        lastError: '',
      };
    })).filter(Boolean);
    const allOutputs = [...activeOutputs, ...inactiveOutputs];
    const outputId = String(options.outputId || '');
    const selectedOutputs = outputId ? allOutputs.filter(output => output.id === outputId) : allOutputs;
    const outputs = selectedOutputs.map(output => this.applyDropDisplayBaseline(output));
    const runningOutputs = outputs.filter(output => output.status !== 'disabled' && output.status !== 'stopped');
    return {
      activePipelines: active,
      outputs,
      totals: {
        pipelines: active.length,
        outputs: runningOutputs.length,
        disabledOutputs: outputs.length - runningOutputs.length,
        bitrateKbps: runningOutputs
          .filter(item => item.actualBitrateAvailable)
          .reduce((sum, item) => sum + (Number(item.bitrateKbps) || 0), 0),
        actualBitrateAvailable: runningOutputs.some(item => item.actualBitrateAvailable),
        actualBitrateSampling: runningOutputs.some(item => item.actualBitrateStatus === 'sampling'),
        errors: runningOutputs.filter(item => (
          item.lastError ||
          item.status === 'exited' ||
          (item.actualBitrateAvailable && isBitrateShortfallWarning(item.transportShortfallPercent))
        )).length,
      },
      range: {
        now,
        from,
        to,
        rangeSec: hasExactRange ? Math.max(0, (to - from) / 1000) : rangeSec,
        ...(hasExactRange ? { exact: true } : {}),
      },
    };
  }

  publicMonitor(options = {}) {
    return this.projectPublicMonitor(this.monitor(options));
  }

  projectPublicMonitor(monitor) {
    return {
      ...monitor,
      activePipelines: (monitor.activePipelines || []).map(pipeline => ({
        ...pipeline,
        outputs: (pipeline.outputs || []).map(({ history, ...output }) => output),
      })),
      outputs: (monitor.outputs || []).map(output => ({
        ...output,
        history: (output.history || []).map(projectMonitorHistoryPoint).filter(Boolean),
      })),
    };
  }

  async monitorPersistent(options = {}, { signal } = {}) {
    const now = Number.isFinite(Number(options.now)) ? Number(options.now) : Date.now();
    const requestedRangeSec = options.rangeSec === undefined ? 900 : Math.max(0, Number(options.rangeSec) || 0);
    const rangeSec = Math.min(259200, requestedRangeSec);
    const hasExactRange = Number.isFinite(Number(options.from)) && Number.isFinite(Number(options.to));
    if (hasExactRange && Number(options.to) < Number(options.from)) throw new Error('结束时间不能早于开始时间');
    const retentionFrom = now - HISTORY_RETENTION_MS;
    const from = hasExactRange ? Math.max(retentionFrom, Number(options.from)) : now - (rangeSec || 259200) * 1000;
    const to = hasExactRange ? Math.min(now, Number(options.to)) : now;
    const outputId = String(options.outputId || '');
    const activeOutputIds = new Set(Array.from(this.sessions.values()).flatMap(session => (
      Array.from(session.outputs.values()).map(output => output.id)
    )));
    const state = this.store.getState();
    const configuredOutputIds = (state.pipelines || []).flatMap(pipeline => (
      (pipeline.destinationIds || []).map(destinationId => `${pipeline.id}-${destinationId}`)
    ));
    const outputIds = Array.from(new Set([...configuredOutputIds, ...activeOutputIds]))
      .filter(id => !outputId || id === outputId);
    const historyResults = await this.historyQueryCoordinator.query({
      outputs: outputIds.map(id => ({ id, active: activeOutputIds.has(id) })),
      range: {
        now,
        from,
        to,
        rangeSec: hasExactRange ? Math.max(0, (to - from) / 1000) : rangeSec,
        ...(hasExactRange ? { exact: true } : {}),
      },
      retentionFrom,
      maxPoints: this.historyStore.maxPoints,
    }, { signal });
    const historyById = new Map(historyResults.map(result => [result.id, result]));
    const live = this.monitor({ ...options, now, historyMode: 'none' });
    const destinationsById = new Map((state.destinations || []).map(destination => [destination.id, destination]));
    const outputs = live.outputs.flatMap(output => {
      const historyResult = historyById.get(output.id) || {
        history: [],
        retainedLatest: null,
        hasRetainedHistory: false,
      };
      if (!activeOutputIds.has(output.id)) {
        const destinationId = output.destination && output.destination.id;
        const destination = destinationsById.get(destinationId) || output.destination || {};
        if (destination.enabled !== false && !historyResult.hasRetainedHistory) return [];
      }
      const retained = historyResult.retainedLatest || {};
      if (activeOutputIds.has(output.id)) {
        return [{ ...output, history: historyResult.history || [] }];
      }
      const encodingMode = retained.encodingMode || output.encodingMode;
      const copyMode = encodingMode === 'copy';
      const raw = {
        ...output,
        encodingMode,
        encoderSpeed: copyMode ? 0 : finiteNumber(retained.speed, output.encoderSpeed),
        targetFps: finiteNumber(retained.targetFps, output.targetFps),
        totalDroppedFrames: finiteNumber(retained.totalDroppedFrames, finiteNumber(retained.droppedFrames, output.totalDroppedFrames)),
        totalDropRatePercent: finiteNumber(retained.totalDropRatePercent, finiteNumber(retained.dropRatePercent, output.totalDropRatePercent)),
        networkDropAvailable: Boolean(retained.networkDropAvailable),
        networkLossActive: Boolean(retained.networkLossActive),
        metrics: retained,
        history: historyResult.history || [],
      };
      return [this.applyDropDisplayBaseline(raw)];
    });
    const runningOutputs = outputs.filter(output => output.status !== 'disabled' && output.status !== 'stopped');
    return this.projectPublicMonitor({
      ...live,
      outputs,
      totals: {
        ...live.totals,
        outputs: runningOutputs.length,
        disabledOutputs: outputs.length - runningOutputs.length,
      },
    });
  }

  closeMonitorHistoryQueries() {
    if (this.historyQueryCoordinator && typeof this.historyQueryCoordinator.close === 'function') {
      this.historyQueryCoordinator.close();
    }
  }
}

module.exports = {
  LOG_FINALIZE_TIMEOUT_MS,
  ProcessManager,
  sourceFailureFallbackDelay,
  effectiveOutputFps,
};
