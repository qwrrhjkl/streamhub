const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const { PreviewManager } = require('../server/lib/previewManager');

function createChild() {
  const child = new EventEmitter();
  child.pid = 4321;
  child.stdout = new EventEmitter();
  child.stdout.paused = false;
  child.stdout.pause = () => {
    child.stdout.paused = true;
    return child.stdout;
  };
  child.stdout.resume = () => {
    child.stdout.paused = false;
    return child.stdout;
  };
  child.stderr = new EventEmitter();
  child.killCalls = 0;
  child.kill = () => {
    child.killCalls += 1;
    child.killed = true;
  };
  return child;
}

function createResponse() {
  return {
    writes: [],
    ended: false,
    writeHead(status, headers) {
      this.status = status;
      this.headers = headers;
    },
    write(chunk) {
      this.writes.push(Buffer.from(chunk).toString('utf8'));
      return true;
    },
    end() {
      this.ended = true;
    },
  };
}

function createPreviewHarness({ previewSource = null } = {}) {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'streamhub-preview-'));
  const child = createChild();
  const spawned = [];
  const timers = [];
  const clearedTimers = [];
  let sequence = 0;
  const previews = new PreviewManager({
    rootDir,
    store: {
      getState() {
        return { settings: {}, rooms: [], sources: [], destinations: [], pipelines: [] };
      },
    },
    processManager: {
      findPreviewSource() {
        return previewSource;
      },
    },
    mediaBinaries: { ffmpeg: '/opt/ffmpeg', ffprobe: '/opt/ffprobe' },
    createId: () => `preview-${++sequence}`,
    spawnProcess(command, args, options) {
      spawned.push({ command, args, options });
      return child;
    },
    scheduleTimeout(callback, delay) {
      const timer = { callback, delay, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearScheduledTimeout(timer) {
      timer.cleared = true;
      clearedTimers.push(timer);
    },
  });
  return { previews, child, spawned, timers, clearedTimers };
}

test('reuses one preview process for identical normalized input', () => {
  const { previews, spawned } = createPreviewHarness();
  const first = previews.start({ input: { type: 'url', url: 'rtmp://origin.example.com/live/pgm' } });
  const second = previews.start({ input: { type: 'url', url: 'rtmp://origin.example.com/live/pgm' } });

  assert.equal(first.id, second.id);
  assert.equal(spawned.length, 1);
});

test('program preview copies compatible video without changing 1 fps thumbnails', () => {
  const { previews, spawned } = createPreviewHarness();
  previews.processManager.findProgramPreviewSource = () => ({
    kind: 'relay', previewMirror: { inputUrl: 'udp://127.0.0.1:56123' }, copyPreviewVideo: true,
  });
  previews.start({ pipelineId: 'live', format: 'mp4', audio: true });
  previews.start({ pipelineId: 'live', format: 'mjpeg', monitor: true });
  const [video, card] = spawned.map(process => process.args);
  assert.equal(video[video.indexOf('-c:v') + 1], 'copy');
  assert.equal(video.includes('-vf'), false);
  assert.equal(video.includes('-r'), false);
  assert.equal(card[card.indexOf('-c:v') + 1], 'mjpeg');
  assert.match(card[card.indexOf('-vf') + 1], /^fps=1,scale=/);
});

test('starts a separate fragmented MP4 preview and serves it with the matching media type', () => {
  const { previews, spawned } = createPreviewHarness();
  const input = { type: 'url', url: 'rtmp://origin.example.com/live/pgm' };
  const mjpeg = previews.start({ input });
  const mp4 = previews.start({ input, format: 'mp4' });
  const response = createResponse();

  assert.notEqual(mjpeg.id, mp4.id);
  assert.equal(spawned.length, 2);
  assert.equal(spawned[0].args.includes('-c:v'), true);
  assert.equal(spawned[0].args.includes('mpjpeg'), true);
  assert.equal(spawned[1].args.includes('frag_keyframe+empty_moov+default_base_moof'), true);
  previews.attach(mp4.id, response);
  assert.equal(response.headers['content-type'], 'video/mp4');
});

test('buffers preview output until the first stream client attaches', () => {
  const { previews, child } = createPreviewHarness();
  const preview = previews.start({
    input: { type: 'url', url: 'rtmp://origin.example.com/live/pgm' },
    format: 'mp4',
    audio: true,
  });

  child.stdout.emit('data', Buffer.from('mp4-init-segment'));

  const response = createResponse();
  previews.attach(preview.id, response);
  assert.equal(response.writes.join(''), 'mp4-init-segment');

  child.stdout.emit('data', Buffer.from('live-fragment'));
  assert.equal(response.writes.join(''), 'mp4-init-segmentlive-fragment');
});

test('uses a running shared-relay mirror instead of reopening the source', () => {
  const mirror = {
    id: 'preview-mirror',
    inputUrl: 'udp://127.0.0.1:50123?fifo_size=4096&overrun_nonfatal=1&buffer_size=1048576',
    outputUrl: 'udp://127.0.0.1:50123?pkt_size=1316',
  };
  const { previews, spawned } = createPreviewHarness({ previewSource: { kind: 'relay', previewMirror: mirror } });

  previews.start({ input: { type: 'url', url: 'rtmp://origin.example.com/live/pgm' } });

  assert.equal(spawned[0].args.includes(mirror.inputUrl), true);
  assert.equal(spawned[0].args.includes('rtmp://origin.example.com/live/pgm'), false);
});

test('uses a direct fallback generator instead of reopening the unavailable source', () => {
  const fallback = {
    type: 'fallback',
    settings: {
      video: { outputResolution: '1280x720', fps: '30' },
      audio: { sampleRate: '48000', channels: 'stereo' },
    },
  };
  const { previews, spawned } = createPreviewHarness({ previewSource: { kind: 'fallback', source: fallback } });

  previews.start({ input: { type: 'url', url: 'rtmp://origin.example.com/live/pgm' } });

  assert.equal(spawned[0].args.includes('color=c=black:s=1280x720:r=30'), true);
  assert.equal(spawned[0].args.includes('rtmp://origin.example.com/live/pgm'), false);
});

test('refuses a second reader for an active direct capture task', () => {
  const { previews, spawned } = createPreviewHarness({ previewSource: { kind: 'direct-capture' } });

  assert.throws(
    () => previews.start({ input: { type: 'capture', capture: { backend: 'decklink', device: 'DeckLink Duo 2 (1)' } } }),
    error => error.statusCode === 409 && /共享转推/.test(error.message),
  );
  assert.equal(spawned.length, 0);
});

test('fans out one MJPEG process to attached clients and cleans it up after thirty idle seconds', () => {
  const { previews, child, timers, clearedTimers } = createPreviewHarness();
  const preview = previews.start({ input: { type: 'url', url: 'rtmp://origin.example.com/live/pgm' } });
  const first = createResponse();
  const second = createResponse();

  previews.attach(preview.id, first);
  previews.attach(preview.id, second);
  child.stdout.emit('data', Buffer.from('frame-data'));
  previews.detach(preview.id, first);
  child.stdout.emit('data', Buffer.from('next-frame'));
  previews.detach(preview.id, second);

  assert.equal(first.status, 200);
  assert.equal(first.headers['content-type'], 'multipart/x-mixed-replace; boundary=streamhub-preview');
  assert.deepEqual(first.writes, ['frame-data']);
  assert.deepEqual(second.writes, ['frame-data', 'next-frame']);
  assert.equal(clearedTimers.length >= 1, true);
  assert.equal(timers.at(-1).delay, 30_000);
  timers.at(-1).callback();
  assert.equal(child.killCalls, 1);
  assert.throws(() => previews.describe(preview.id), error => error.statusCode === 404);
});

test('explicit release waits for the final attached client before stopping a shared preview', () => {
  const { previews, child } = createPreviewHarness();
  const preview = previews.start({ input: { type: 'url', url: 'rtmp://origin.example.com/live/pgm' } });
  const response = createResponse();

  previews.attach(preview.id, response);
  assert.deepEqual(previews.stop(preview.id), { ok: true, status: 'in-use' });
  assert.equal(child.killCalls, 0);
  previews.detach(preview.id, response);

  assert.equal(child.killCalls, 1);
  assert.throws(() => previews.describe(preview.id), error => error.statusCode === 404);
});

test('publishes bounded Chinese diagnostics without source addresses or process arguments', () => {
  const { previews, child } = createPreviewHarness();
  const preview = previews.start({ input: { type: 'url', url: 'rtmp://origin.example.com/live/pgm?token=secret' } });
  child.stderr.emit('data', Buffer.from('Error opening input rtmp://origin.example.com/live/pgm?token=secret\n'));

  const descriptor = previews.describe(preview.id);

  assert.deepEqual(Object.keys(descriptor).sort(), [
    'audioCodec', 'audioState', 'bitrateKbps', 'bitrateSource', 'fps', 'height', 'id',
    'latencyMs', 'message', 'sourceLabel', 'state', 'videoCodec', 'width',
  ]);
  assert.equal(descriptor.state, 'failed');
  assert.match(descriptor.message, /预览进程启动失败/);
  assert.doesNotMatch(JSON.stringify(descriptor), /origin|secret|args/i);
});

test('monitor preview is a separate 1 fps session and publishes input metadata', () => {
  const { previews, child, spawned } = createPreviewHarness();
  const input = { type: 'url', url: 'rtmp://origin.example.com/live/pgm' };
  const full = previews.start({ input });
  const monitor = previews.start({ input, monitor: true });

  assert.notEqual(full.id, monitor.id);
  assert.equal(spawned.length, 2);
  assert.match(spawned[1].args[spawned[1].args.indexOf('-vf') + 1], /^fps=1,scale=.*480/);
  child.stderr.emit('data', Buffer.from('Stream #0:0: Video: h264, yuv420p, 1920x1080, 8000 kb/s, 59.94 fps\n'));
  child.stderr.emit('data', Buffer.from('Output #0, mpjpeg, to pipe:1:\n'));
  child.stderr.emit('data', Buffer.from('frame=    1 fps=1.0 q=8.0 size=       8KiB time=00:00:01.00 bitrate=  65.5kbits/s speed=1x\n'));
  const descriptor = previews.describe(monitor.id);
  assert.equal(descriptor.width, 1920);
  assert.equal(descriptor.height, 1080);
  assert.equal(descriptor.fps, 59.94);
  assert.equal(descriptor.bitrateKbps, 65.5);
  assert.equal(descriptor.bitrateSource, 'preview');
  assert.equal(descriptor.videoCodec, 'h264');
  assert.equal(descriptor.latencyMs, 1500);
  assert.equal(descriptor.audioState, 'disabled');
});

test('full DeckLink preview reports encoded preview bandwidth instead of raw UYVY throughput', () => {
  const { previews, child } = createPreviewHarness();
  const preview = previews.start({
    input: { type: 'capture', capture: { backend: 'decklink', device: '81:610e9870:00000000' } },
    format: 'mp4',
  });
  child.stderr.emit('data', Buffer.from('Stream #0:1: Video: rawvideo (UYVY / 0x59565955), uyvy422(progressive), 1920x1080, 1988667 kb/s, 59.94 fps\n'));
  child.stderr.emit('data', Buffer.from('frame=    1 fps=1.0 q=8.0 size=      12KiB time=00:00:01.00 bitrate= 100.2kbits/s speed=1x\n'));

  const descriptor = previews.describe(preview.id);
  assert.equal(descriptor.bitrateKbps, 100.2);
  assert.equal(descriptor.bitrateSource, 'preview');
});
test('audio preview reports present and absent input tracks without making audio mandatory', () => {
  const withAudio = createPreviewHarness();
  const present = withAudio.previews.start({
    input: { type: 'url', url: 'rtmp://origin.example.com/live/with-audio' },
    format: 'mp4',
    audio: true,
  });
  withAudio.child.stderr.emit('data', Buffer.from([
    'Stream #0:1: Audio: aac, 48000 Hz, stereo, fltp, 128 kb/s',
    'Output #0, mp4, to pipe:1:',
    '',
  ].join('\n')));
  assert.equal(withAudio.previews.describe(present.id).audioState, 'present');
  assert.equal(withAudio.previews.describe(present.id).audioCodec, 'aac');

  const withoutAudio = createPreviewHarness();
  const absent = withoutAudio.previews.start({
    input: { type: 'url', url: 'rtmp://origin.example.com/live/video-only' },
    format: 'mp4',
    audio: true,
  });
  withoutAudio.child.stderr.emit('data', Buffer.from('Output #0, mp4, to pipe:1:\n'));
  assert.equal(withoutAudio.previews.describe(absent.id).audioState, 'absent');
  assert.equal(withoutAudio.spawned[0].args.includes('0:a:0?'), true);
});

test('relay preview ignores transient H264 attach errors while direct input still reports them', () => {
  const mirror = {
    inputUrl: 'udp://127.0.0.1:50123?fifo_size=4096&overrun_nonfatal=1&buffer_size=1048576',
    outputUrl: 'udp://127.0.0.1:50123?pkt_size=1316',
  };
  const relay = createPreviewHarness({ previewSource: { kind: 'relay', previewMirror: mirror } });
  const relayPreview = relay.previews.start({ input: { type: 'url', url: 'rtmp://origin.example.com/live/pgm' } });
  relay.child.stderr.emit('data', Buffer.from('[h264 @ 0x123] decode_slice_header error\n'));
  assert.equal(relay.previews.describe(relayPreview.id).state, 'connecting');

  const direct = createPreviewHarness();
  const directPreview = direct.previews.start({ input: { type: 'url', url: 'rtmp://origin.example.com/live/pgm' } });
  direct.child.stderr.emit('data', Buffer.from('[h264 @ 0x123] decode_slice_header error\n'));
  assert.equal(direct.previews.describe(directPreview.id).state, 'failed');
});

test('an isolated relay diagnostic does not blank a flowing preview', () => {
  const relay = createPreviewHarness({ previewSource: { kind: 'relay', previewMirror: { inputUrl: 'udp://127.0.0.1:56000' } } });
  const preview = relay.previews.start({ input: { type: 'url', url: 'rtmp://example/live/a' }, format: 'mp4' });
  relay.child.stderr.emit('data', Buffer.from('frame=   30 fps=30.0 q=8.0 size=      12KiB time=00:00:01.00 bitrate= 100.2kbits/s speed=1x\n'));
  relay.child.stdout.emit('data', Buffer.from('fragment'));
  relay.child.stderr.emit('data', Buffer.from('Error while decoding stream #0:0\n'));
  assert.equal(relay.previews.describe(preview.id).state, 'receiving');
  relay.previews.sessions.get(preview.id).lastOutputAt -= 3000;
  relay.child.stderr.emit('data', Buffer.from('Error while decoding stream #0:0\n'));
  assert.equal(relay.previews.describe(preview.id).state, 'failed');
});

test('classifies a missing input signal separately from a failed process', () => {
  const { previews, child } = createPreviewHarness();
  const preview = previews.start({ input: { type: 'capture', capture: { backend: 'decklink', device: 'DeckLink Duo 2 (1)' } } });
  child.stderr.emit('data', Buffer.from('No input signal detected\n'));

  const descriptor = previews.describe(preview.id);
  assert.equal(descriptor.state, 'no-signal');
  assert.equal(descriptor.message, '暂无输入源');
});

test('classifies the DeckLink autodetect message as no input source', () => {
  const { previews, child } = createPreviewHarness();
  const preview = previews.start({ input: { type: 'capture', capture: { backend: 'decklink', device: 'DeckLink Duo 2 (1)' } } });
  child.stderr.emit('data', Buffer.from([
    '[decklink] Cannot Autodetect input stream or No signal',
    '[in#0] Error opening input: Input/output error',
    'Error opening input files: Input/output error',
    '',
  ].join('\n')));

  const descriptor = previews.describe(preview.id);
  assert.equal(descriptor.state, 'no-signal');
  assert.equal(descriptor.message, '暂无输入源');
});

test('retries a DeckLink preview that fails autodetect before receiving any frame', () => {
  const { previews, child, spawned, timers } = createPreviewHarness();
  const preview = previews.start({ input: { type: 'capture', capture: { backend: 'decklink', device: 'DeckLink Duo 2 (1)' } } });
  child.stderr.emit('data', Buffer.from('[decklink] Cannot Autodetect input stream or No signal\n'));
  assert.equal(previews.describe(preview.id).state, 'no-signal');

  child.emit('exit');
  assert.equal(previews.describe(preview.id).state, 'connecting');

  const retryTimer = timers.at(-1);
  retryTimer.callback();
  assert.equal(spawned.length, 2);

  child.stderr.emit('data', Buffer.from('frame=    1 fps=1.0 q=8.0 size=       8KiB time=00:00:01.00 bitrate=  65.5kbits/s speed=1x\n'));
  assert.equal(previews.describe(preview.id).state, 'receiving');
});

test('retries a DeckLink preview that exits while the device is busy', () => {
  const { previews, child, spawned, timers } = createPreviewHarness();
  const preview = previews.start({ input: { type: 'capture', capture: { backend: 'decklink', device: 'DeckLink Duo 2 (1)' } } });
  child.stderr.emit('data', Buffer.from('Device or resource busy\n'));
  assert.equal(previews.describe(preview.id).state, 'failed');
  assert.match(previews.describe(preview.id).message, /占用/);

  child.emit('exit');
  assert.equal(previews.describe(preview.id).state, 'connecting');

  const retryTimer = timers.at(-1);
  assert.equal(retryTimer.delay, 1_000);
  retryTimer.callback();
  assert.equal(spawned.length, 2);
});

test('retries a preview that exits after it had already received frames', () => {
  const { previews, child, spawned, timers } = createPreviewHarness();
  const preview = previews.start({ input: { type: 'url', url: 'rtmp://origin.example.com/live/pgm' } });
  child.stderr.emit('data', Buffer.from('frame=    1 fps=1.0 q=8.0 size=       8KiB time=00:00:01.00 bitrate=  65.5kbits/s speed=1x\n'));
  assert.equal(previews.describe(preview.id).state, 'receiving');

  child.emit('exit');
  assert.equal(previews.describe(preview.id).state, 'connecting');

  const retryTimer = timers.at(-1);
  assert.equal(retryTimer.delay, 1_000);
  retryTimer.callback();
  assert.equal(spawned.length, 2);
});

test('does not retry a preview that fails on input permission', () => {
  const { previews, child, spawned } = createPreviewHarness();
  const preview = previews.start({ input: { type: 'url', url: 'rtmp://origin.example.com/live/pgm' } });
  child.stderr.emit('data', Buffer.from('Permission denied\n'));
  assert.equal(previews.describe(preview.id).state, 'failed');

  child.emit('exit');
  assert.equal(previews.describe(preview.id).state, 'failed');
  assert.match(previews.describe(preview.id).message, /预览进程已结束/);
  assert.equal(spawned.length, 1);
});

test('rebuilds a dead preview session instead of reusing its failed state', () => {
  const { previews, child, spawned } = createPreviewHarness();
  const input = { type: 'url', url: 'rtmp://origin.example.com/live/pgm' };
  const first = previews.start({ input });
  child.stderr.emit('data', Buffer.from('Permission denied\n'));
  child.emit('exit');
  assert.equal(previews.describe(first.id).state, 'failed');

  const second = previews.start({ input });
  assert.notEqual(first.id, second.id);
  assert.equal(spawned.length, 2);
  assert.equal(previews.describe(second.id).state, 'connecting');
});

const captureInput = { type: 'capture', capture: { backend: 'decklink', device: 'Card A' } };

test('start waits even when a closing thumbnail has already left the session map', async () => {
  const { previews, child } = createPreviewHarness();
  const card = previews.start({ input: captureInput, monitor: true });
  const closed = previews.stopAndWait(card.id);
  let started = false;
  const pending = previews.withCaptureInput(captureInput, () => { started = true; });
  await Promise.resolve();
  assert.equal(started, false);
  assert.throws(() => previews.start({ input: captureInput, monitor: true }), { statusCode: 409 });
  child.emit('exit');
  await Promise.all([closed, pending]);
  assert.equal(started, true);
  assert.equal(previews.captureReleases.size, 0);
});

test('foreground preview takes over a thumbnail and ignores repeated frames during signal loss', async () => {
  const { previews, child, spawned } = createPreviewHarness();
  previews.start({ input: captureInput, monitor: true });
  const pending = previews.startPreview({ input: captureInput, format: 'mp4', audio: true });
  assert.equal(child.killCalls, 1);
  assert.equal(spawned.length, 1);
  child.emit('exit');
  const preview = await pending;
  assert.equal(spawned.length, 2);
  assert.throws(() => previews.start({ input: captureInput, monitor: true }), { statusCode: 409 });
  const progress = 'frame=   15 fps=30.0 q=8.0 size= 12KiB time=00:00:01.00 bitrate= 100.2kbits/s speed=1x\n';
  child.stderr.emit('data', Buffer.from('No input signal detected\n' + progress));
  assert.equal(previews.describe(preview.id).state, 'no-signal');
  child.stderr.emit('data', Buffer.from('Input returned\n' + progress));
  assert.equal(previews.describe(preview.id).state, 'receiving');
});

test('an MP4 join always gets an independent initialization segment', () => {
  const { previews } = createPreviewHarness();
  const request = { input: { type: 'url', url: 'rtmp://example.org/live/pgm' }, format: 'mp4' };
  const first = previews.start(request);
  const second = previews.start(request);
  assert.notEqual(first.id, second.id);
  previews.attach(first.id, createResponse());
  assert.throws(() => previews.attach(first.id, createResponse()), { statusCode: 409 });
});
