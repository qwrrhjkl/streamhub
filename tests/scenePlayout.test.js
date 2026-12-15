'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { MpegTsPlayout } = require('../server/lib/mpegTsPlayout');
const { MpegTsSwitchGate } = require('../server/lib/mpegTsSwitchGate');
const { MpegTsTimelineNormalizer, timestampFields, TIMESTAMP_MODULUS } = require('../server/lib/mpegTsTimeline');
const { previewMime, mediaOperation } = require('../app/livePreview');

function pes(pid, pts, nal = 1) {
  const packet = Buffer.alloc(188, 0xff);
  const t = BigInt(pts) % TIMESTAMP_MODULUS;
  packet.set([0x47, 0x40 | (pid >> 8), pid & 255, 0x10, 0, 0, 1, pid === 256 ? 0xe0 : 0xc0,
    0, 0, 0x80, 0x80, 5,
    0x21 | Number((t >> 29n) & 14n), Number((t >> 22n) & 255n),
    Number((t >> 14n) & 254n) | 1, Number((t >> 7n) & 255n), Number((t << 1n) & 254n) | 1]);
  if (pid === 256) {
    if (nal === 5) packet.set([0,0,1,7,0xaa,0,0,1,8,0xaa,0,0,1,5], 18);
    else packet.set([0,0,1,nal], 18);
  }
  return packet;
}

function tables() {
  const pat = Buffer.alloc(188, 0xff);
  pat.set([0x47,0x40,0,0x10,0, 0,0xb0,13, 0,1,0xc1,0,0, 0,1,0xf0,0]);
  const pmt = Buffer.alloc(188, 0xff);
  pmt.set([0x47,0x50,0,0x10,0, 2,0xb0,23, 0,1,0xc1,0,0,0xe1,0,0xf0,0,
    0x1b,0xe1,0,0xf0,0, 0x0f,0xe1,1,0xf0,0]);
  return Buffer.concat([pat,pmt]);
}

test('candidate warms through both tracks and ignores non-IDR video', () => {
  const gate = new MpegTsSwitchGate({ warmupMs: 100 });
  gate.push(tables());
  gate.push(pes(256, 0));
  gate.push(pes(257, 0));
  assert.equal(gate.randomAccessStarted, false);
  gate.push(pes(256, 1800, 5));
  gate.push(pes(257, 1920));
  for (let i = 1; i <= 7; i++) gate.push(pes(256, 1800 + 1500 * i));
  assert.equal(gate.ready, false);
  for (let i = 2; i <= 6; i++) gate.push(pes(257, i * 1920));
  assert.equal(gate.ready, true);
  assert.equal(gate.takeCleanBuffer().length % 188, 0);
});

test('a candidate cannot qualify by jumping its clock', () => {
  const gate = new MpegTsSwitchGate({ warmupMs: 180 });
  gate.push(tables());
  gate.push(pes(256, 0, 5));
  assert.throws(() => gate.push(pes(256, 90000)), /时间戳/);
  assert.equal(gate.ready, false);
});

test('two takes retain exact picture cadence and one AAC packet step without repeated priming', () => {
  const clock = new MpegTsTimelineNormalizer();
  clock.observe(Buffer.concat([pes(256, 0), pes(257, 0), pes(256, 1500), pes(257, 1920)]));
  for (let i = 0; i < 2; i++) {
    const before = new Map(clock.lastByKey);
    const result = clock.normalizeCandidate(Buffer.concat([
      pes(256, 1920, 5), pes(257, 0), pes(257, 1920), pes(256, 3420), pes(257, 3840),
      pes(256, 4920), pes(257, 5760), pes(256, 6420), pes(257, 7680),
    ]), { manual: true });
    const fields = [];
    for (let j = 0; j < result.length; j += 188) fields.push(...timestampFields(result.subarray(j, j + 188)));
    const videos = fields.filter(f => f.pid === 256);
    const audio = fields.filter(f => f.pid === 257);
    assert.equal(videos[0].value - before.get('256:pts'), 1500n);
    assert.equal(audio[0].value - before.get('257:pts'), 1920n);
    assert.ok(audio.length < 5);
    // After removing priming packets the first retained AAC may correspond to
    // a later picture. Compare the shift of the two source clocks.
    const skipped = 5 - audio.length;
    const sourceOffset = (skipped - 1) * 1920;
    assert.ok(Math.abs(Number(audio[0].value - videos[0].value) - sourceOffset) <= 960);
  }
});

function testPlayout(options = {}) {
  let now = 0;
  let timer;
  const sent = [];
  const queue = new MpegTsPlayout({
    videoPid: 256, maxBytes: 100000, fail: assert.fail, socket: {},
    now: () => now, scheduleTimer(fn, delay) { timer = { fn, delay }; return timer; },
    clearTimer() { timer = null; },
    deliver(data, due) { sent.push({ now, data, due }); },
    ...options,
  });
  const advance = (extra = 0) => {
    const t = timer;
    timer = null;
    if (!t) return false;
    now += t.delay + extra;
    t.fn();
    return true;
  };
  return { queue, sent, advance };
}

test('a take inherits the outgoing frame slot and limits catch-up after a stall', () => {
  const { queue, sent, advance } = testPlayout({ firstDue: 50 });
  queue.push(Buffer.concat(Array.from({ length: 30 }, (_, index) => pes(256, index * 1500))));
  assert.equal(sent.length, 0);
  assert.ok(advance(70));
  assert.equal(sent[0].due, 50);
  assert.equal(sent[0].now, 120);
  while (advance()) assert.ok(sent.length <= 29);
  assert.equal(sent.length, 29);
  for (let i = 1; i < sent.length; i++) {
    assert.ok(sent[i].now - sent[i - 1].now >= 10);
    assert.ok(Math.abs(sent[i].due - (50 + i * 1000 / 60)) < 0.01);
  }
  assert.ok(Math.abs(sent.at(-1).now - sent.at(-1).due) < 1);
});

test('switchable scenes limit both filter pools even without a slideshow', () => {
  const { buildSharedRelayArgs } = require('../server/lib/ffmpegBuilder');
  for (const slideshow of [{}, { preparedPath: 'slides.mov', images: [{ path: 'a.png' }, { path: 'b.png' }] }]) {
    const args = buildSharedRelayArgs({ type: 'file', path: 'movie.mp4', sceneId: 'test' },
      [{ outputUrl: 'tcp://127.0.0.1:18082' }], { live: { videoEncoder: 'libx264' }, slideshow });
    assert.equal(args[args.indexOf('-filter_complex_threads') + 1], '4');
    if (slideshow.preparedPath) assert.match(args[args.indexOf('-filter_complex') + 1], /format=yuva420p/);
  }
});

test('frame release is paced across a timestamp wrap, arbitrary chunks and late timer callbacks', () => {
  const { queue, sent, advance } = testPlayout();
  const start = TIMESTAMP_MODULUS - 3000n;
  const input = Buffer.concat(Array.from({ length: 61 }, (_, i) => pes(256, start + BigInt(i * 1500))));
  queue.push(input.subarray(0, 188));
  queue.push(input.subarray(188));
  assert.equal(sent.length, 1);
  for (let i = 1; i < 60; i++) assert.ok(advance(i % 3 === 0 ? 5 : 0));
  assert.equal(sent.length, 60);
  assert.ok(Math.abs(sent.at(-1).now - 59 * 1000 / 60) < 2);
  assert.deepEqual(Buffer.concat(sent.map(o => o.data)), input.subarray(0, 188 * 60));
  queue.close();
  assert.equal(queue.queuedBytes, 0);
  assert.equal(advance(), false);
});

test('replacing a scene cancels its old frames and timer', () => {
  const { queue, sent, advance } = testPlayout();
  queue.push(Buffer.concat([pes(256, 0), pes(256, 1500), pes(256, 3000)]));
  queue.close();
  assert.equal(advance(), false);
  assert.equal(sent.length, 1);
  assert.equal(queue.push(pes(256, 4500)), false);
});

test('live preview waits for the initialization segment and discovers the actual codec', () => {
  const moov = Buffer.alloc(32);
  moov.writeUInt32BE(32);
  moov.write('moov', 4);
  moov.write('avcC', 8);
  moov.set([1, 100, 0, 42], 12);
  assert.equal(previewMime(moov.subarray(0, 19)), null);
  assert.equal(previewMime(moov), 'video/mp4; codecs="avc1.64002a"');
  moov.write('mp4a', 22);
  assert.equal(previewMime(moov), 'video/mp4; codecs="avc1.64002a, mp4a.40.2"');
  assert.throws(() => previewMime(new Uint8Array(8)), /Invalid/);
});

test('closing the preview releases an outstanding source buffer append', async () => {
  const abort = new AbortController();
  const pending = mediaOperation(new EventTarget(), 'updateend', abort.signal, () => {});
  abort.abort();
  await assert.rejects(pending, /interrupted/);
});

test('the first on-air scene uses its PMT and starts with a bounded jitter buffer', () => {
  let now = 0;
  let timer;
  const delivered = [];
  const queue = new MpegTsPlayout({
    socket: {}, maxBytes: 100000, fail: assert.fail, now: () => now,
    scheduleTimer(callback, ms) { timer = { callback, ms }; return timer; },
    clearTimer() { timer = null; }, deliver(frame) { delivered.push(frame); },
  });
  const prefix = Buffer.concat([tables(), pes(256, 0, 5), pes(257, 0)]);
  queue.push(prefix);
  queue.push(pes(256, 1500));
  assert.equal(delivered.length, 0);
  assert.equal(timer.ms, 140);
  now += timer.ms;
  timer.callback();
  assert.deepEqual(delivered, [prefix]);
  queue.close();
});

test('an invalid scene with no picture boundary cannot grow the queue indefinitely', () => {
  const { queue, sent } = testPlayout();
  let error;
  queue.maxBytes = 188 * 2;
  queue.fail = e => { error = e; };
  queue.push(Buffer.concat([pes(257, 0), pes(257, 1920), pes(257, 3840)]));
  assert.ok(error);
  assert.equal(queue.queuedBytes, 0);
  assert.equal(sent.length, 0);
  assert.equal(queue.closed, true);
});
