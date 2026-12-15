const test = require('node:test');
const assert = require('node:assert/strict');
const { ProcessManager } = require('../server/lib/processManager');
const { buildRelayPreviewArgs, buildSharedRelayArgs } = require('../server/lib/ffmpegBuilder');

test('running and warming signals are reserved across tasks', () => {
  const manager = Object.create(ProcessManager.prototype);
  const session = {
    pipelineId: 'a', name: 'A', status: 'running',
    source: { type: 'pull', roomId: 'room', url: 'rtmp://local/source', sceneId: 'first' },
    pendingProgramSource: { type: 'playlist', sceneId: 'next', mediaIds: ['clip'] },
  };
  manager.sessions = new Map([['a', session]]);
  for (const input of [{ sceneId: 'first' }, { roomId: 'room' }, { url: 'rtmp://local/source' }, { mediaIds: ['clip'] }]) {
    assert.throws(() => manager.assertProgramAvailable(input, 'other'), { statusCode: 409 });
    manager.assertProgramAvailable(input, 'a');
  }
  session.intentionalStop = true;
  manager.assertProgramAvailable({ sceneId: 'first' }, 'other');
});

for (const success of [true, false]) {
  test('manual take keeps the live encoder until commit ' + (success ? 'succeeds' : 'fails'), async () => {
    const manager = Object.create(ProcessManager.prototype);
    const stopped = [];
    const old = { stop() { stopped.push('old'); } };
    const candidate = { stop() { stopped.push('candidate'); } };
    const slideshow = { images: [{ path: 'a' }, { path: 'b' }], intervalMs: 2000, preparedPath: 'cached.mov' };
    const session = {
      pipelineId: 'task', source: { type: 'file', path: 'a.mp4' }, status: 'running',
      pipelineOriginalSettings: { slideshow }, pipelineProcess: old, program: { sceneId: 'a' },
    };
    const commit = Promise.withResolvers();
    let cache;
    const transition = {
      ready: Promise.resolve(), abort() {},
      commit(options) { assert.equal(options.useReadyPrefix, true); return commit.promise; },
    };
    Object.assign(manager, {
      sessions: new Map([['task', session]]), store: { patch() {} },
      ensureDecklinkAvailable() {}, ensureEncodingPlanAvailable() {}, clearFallbackRecovery() {},
      relayBufferFor: () => ({ beginInputSwitch: () => transition }),
      startSharedRelaySource(_, __, options) { cache = options.settings.slideshow.preparedPath; return candidate; },
    });
    const pending = manager.transitionProgram(session, {
      source: { type: 'file', path: 'b.mp4', sceneId: 'b' },
      settings: { live: { videoEncoder: 'libx264' }, slideshow: { ...slideshow, preparedPath: '' } },
      program: { sceneId: 'b' },
    });
    await Promise.resolve();
    assert.equal(cache, 'cached.mov');
    assert.deepEqual(stopped, []);
    assert.equal(session.program.sceneId, 'a');
    if (success) {
      commit.resolve();
      await pending;
    } else {
      commit.reject(new Error('timeout'));
      await assert.rejects(pending, /timeout/);
    }
    assert.deepEqual(stopped, [success ? 'old' : 'candidate']);
    assert.equal(session.program.sceneId, success ? 'b' : 'a');
    assert.equal(session.pendingProgramSource, null);
    assert.equal(session.transitioning, false);
  });
}

test('scene relay avoids frame reordering and preview flushes short fragments', () => {
  const args = buildSharedRelayArgs({ type: 'file', path: 'clip.mp4', sceneId: 'a' },
    [{ outputUrl: 'tcp://127.0.0.1:19900' }], { live: { videoEncoder: 'libx264', bFrames: 2 } });
  assert.equal(args[args.indexOf('-bf') + 1], '0');
  assert.match(args.at(-1), /pes_payload_size=0/);
  const preview = buildRelayPreviewArgs({ inputUrl: 'udp://127.0.0.1:19800' }, { format: 'mp4', audio: true });
  assert.equal(preview[preview.indexOf('-frag_duration') + 1], '200000');
  assert.equal(preview[preview.indexOf('-flush_packets') + 1], '1');
});

test('capture preview reuses the on-air port across formats and during fallback', () => {
  const manager = Object.create(ProcessManager.prototype);
  const originalSource = { type: 'capture', capture: { backend: 'decklink', device: 'SDI A', formatCode: 'Hp59' } };
  const session = { pipelineId: 'a', status: 'running', mode: 'shared-relay', previewMirror: {},
    relayBridge: { subscribePreview() {} }, source: originalSource, originalSource };
  manager.sessions = new Map([['a', session]]);
  const request = { type: 'capture', capture: { backend: 'decklink', device: 'sdi a', formatCode: 'auto' } };
  for (const status of ['running', 'fallback']) {
    session.status = status;
    if (status === 'fallback') session.source = { type: 'fallback' };
    assert.equal(typeof manager.findPreviewSource(request).subscribe, 'function');
    assert.throws(() => manager.assertCaptureAvailable(request), { statusCode: 409 });
  }
});

test('lost capture cannot commit, and recovery requires a fresh keyframe', async () => {
  const { LiveDelayBuffer } = require('../server/lib/liveDelayBuffer');
  const { EventEmitter } = require('node:events');
  const bridge = new LiveDelayBuffer({ inputTransport: 'tcp-server', switchGateFactory: () => ({
    push(data) { this.ready = data.toString() === 'idr'; },
    takeCleanBuffer() { return Buffer.alloc(0); },
  }) });
  bridge.inputServer = {};
  const previous = new EventEmitter();
  bridge.inputClient = previous;
  const transition = bridge.beginInputSwitch();
  const candidate = new EventEmitter();
  bridge.attachTcpInputClient(candidate);
  transition.setSignalLost(true);
  candidate.emit('data', Buffer.from('idr'));
  assert.throws(() => transition.commit(), /尚未准备/);
  transition.setSignalLost(false);
  candidate.emit('data', Buffer.from('delta'));
  assert.throws(() => transition.commit(), /尚未准备/);
  candidate.emit('data', Buffer.from('idr'));
  await transition.ready;
  transition.setSignalLost(true);
  assert.throws(() => transition.commit(), /尚未准备/);
  assert.equal(bridge.inputClient, previous);
});

test('slow preview is isolated from the live feed and other previews', () => {
  const { LiveDelayBuffer } = require('../server/lib/liveDelayBuffer');
  const { PassThrough } = require('node:stream');
  const bridge = new LiveDelayBuffer();
  bridge.accepting = true;
  const slow = new PassThrough();
  const fast = new PassThrough();
  bridge.subscribePreview(slow);
  const remove = bridge.subscribePreview(fast);
  slow.write(Buffer.alloc(5 * 1024 * 1024));
  bridge.writePreviews(Buffer.alloc(188));
  assert.equal(slow.destroyed, true);
  assert.equal(fast.destroyed, false);
  assert.equal(bridge.previewWriters.size, 1);
  remove();
  assert.equal(bridge.previewWriters.size, 0);
});
