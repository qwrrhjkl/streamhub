const { execFile, spawnSync } = require('node:child_process');
const { resolveMediaBinaries } = require('./mediaBinaries');

const ENCODERS = [
  { id: 'libx264', label: 'x264 软件编码', hardware: false },
  { id: 'h264_nvenc', label: 'NVIDIA NVENC', hardware: true },
  { id: 'h264_qsv', label: 'Intel Quick Sync', hardware: true },
  { id: 'h264_amf', label: 'AMD AMF', hardware: true },
];

function diagnosticText(result) {
  const text = String(result && (result.error?.message || result.stderr) || '').trim();
  const hardwareLine = text.split(/\r?\n/).find(line => (
    /cuda|nvidia|libcuda|no device|driver|quick sync|qsv|amf/i.test(line)
  ));
  if (!hardwareLine) return text.slice(-500);
  const marker = hardwareLine.trim().slice(0, 220);
  const tail = text.slice(-260);
  return `${marker}\n${tail}`.slice(0, 500);
}

const PROBE_OPTIONS = { encoding: 'utf8', timeout: 10000, windowsHide: true };
const LIST_ARGS = ['-hide_banner', '-encoders'];

function compiledEncoders(result) {
  const output = `${result.stdout || ''}\n${result.stderr || ''}`;
  return new Set(ENCODERS.filter(item => new RegExp(`\\b${item.id}\\b`).test(output)).map(item => item.id));
}

function listCompiledEncoders(run = spawnSync, binaries = resolveMediaBinaries()) {
  try {
    return compiledEncoders(run(binaries.ffmpeg, LIST_ARGS, PROBE_OPTIONS));
  } catch {
    return new Set();
  }
}

function probeArgs(id) {
  return [
    '-hide_banner',
    '-loglevel', 'error',
    '-f', 'lavfi',
    '-i', 'color=c=black:s=256x256:r=1',
    '-frames:v', '1',
    '-an',
    '-c:v', id,
    '-f', 'null',
    '-',
  ];
}

function checkEncoderAvailability(encoder, run = spawnSync, binaries = resolveMediaBinaries()) {
  const id = String(encoder || '').trim();
  try {
    const result = run(binaries.ffmpeg, probeArgs(id), PROBE_OPTIONS);
    return {
      ok: result.status === 0 && !result.error,
      diagnostic: diagnosticText(result),
    };
  } catch (error) {
    return {
      ok: false,
      diagnostic: String(error?.message || error || '').trim().slice(-500),
    };
  }
}

function checkNvencAvailability(run = spawnSync, binaries = resolveMediaBinaries()) {
  return checkEncoderAvailability('h264_nvenc', run, binaries);
}

function hardwareFailureReason(id, diagnostic) {
  const text = String(diagnostic || '');
  if (id === 'h264_nvenc' && /cuda|nvidia|libcuda|no device|driver/i.test(text)) {
    return 'NVIDIA 驱动未就绪或 GPU 不可见';
  }
  if (id === 'h264_qsv') return 'Intel QSV 设备或驱动未就绪';
  if (id === 'h264_amf') return 'AMD AMF 设备或驱动未就绪';
  return '硬件编码预检失败';
}

function staticCapability(item, compiled, options) {
  if (!compiled.has(item.id)) {
    return { ...item, available: false, reason: '当前 FFmpeg 未编译此编码器' };
  }
  if (!item.hardware) return { ...item, available: true, reason: '' };
  if (item.id === 'h264_nvenc' && options.nvencEnabled === false) {
    return { ...item, available: false, reason: '当前主机已禁用 NVIDIA NVENC' };
  }
  return null;
}

function hardwareCapability(item, { ok, diagnostic }) {
  return { ...item, available: Boolean(ok), reason: ok ? '' : hardwareFailureReason(item.id, diagnostic) };
}

function detectEncoderCapabilities(run = spawnSync, binaries = resolveMediaBinaries(), options = {}) {
  const compiled = listCompiledEncoders(run, binaries);
  return ENCODERS.map(item => staticCapability(item, compiled, options)
    || hardwareCapability(item, checkEncoderAvailability(item.id, run, binaries)));
}

function runProbe(command, args) {
  return new Promise(resolve => {
    execFile(command, args, PROBE_OPTIONS, (error, stdout, stderr) => {
      resolve({ status: error ? 1 : 0, stdout, stderr, error: error && !stderr ? error : null });
    });
  });
}

// HTTP requests share one asynchronous probe. Never block the relay's per-frame timers.
function createEncoderCapabilityProbe(binaries = resolveMediaBinaries(), options = {}, run = runProbe) {
  let pending;
  async function detect() {
    const compiled = compiledEncoders(await run(binaries.ffmpeg, LIST_ARGS));
    const results = [];
    for (const item of ENCODERS) {
      const known = staticCapability(item, compiled, options);
      if (known) results.push(known);
      else {
        const probe = await run(binaries.ffmpeg, probeArgs(item.id));
        results.push(hardwareCapability(item, {
          ok: probe.status === 0 && !probe.error,
          diagnostic: diagnosticText(probe),
        }));
      }
    }
    return results;
  }
  return () => {
    if (!pending) pending = detect().finally(() => { pending = null; });
    return pending;
  };
}

module.exports = {
  ENCODERS,
  createEncoderCapabilityProbe,
  checkEncoderAvailability,
  checkNvencAvailability,
  detectEncoderCapabilities,
  listCompiledEncoders,
};
