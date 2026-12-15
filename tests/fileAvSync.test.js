const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { buildSharedRelayArgs } = require('../server/lib/ffmpegBuilder');
const { resolveMediaBinaries } = require('../server/lib/mediaBinaries');

test('file and playlist keep a flash aligned to a beep through three loops', t => {
  const { ffmpeg, ffprobe } = resolveMediaBinaries();
  const codecs = spawnSync(ffmpeg, ['-hide_banner', '-encoders'], { encoding: 'utf8' });
  if (!codecs.stdout?.includes('libx264') || spawnSync(ffprobe, ['-version']).status !== 0) {
    return t.skip('Needs FFmpeg with libx264 and ffprobe');
  }
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'streamhub-av-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const saved = process.env.STREAMHUB_NVENC_ENABLED;
  process.env.STREAMHUB_NVENC_ENABLED = '0';
  t.after(() => {
    if (saved === undefined) delete process.env.STREAMHUB_NVENC_ENABLED;
    else process.env.STREAMHUB_NVENC_ENABLED = saved;
  });
  function run(args, program = ffmpeg) {
    const result = spawnSync(program, ['-v', 'error', ...args], { cwd, timeout: 15000, maxBuffer: 8000000 });
    assert.equal(result.status, 0, String(result.error || result.stderr));
    return result.stdout;
  }
  fs.writeFileSync(path.join(cwd, 'list.txt'), "ffconcat version 1.0\nfile 'test.mp4'\n");
  for (const lag of [0.733, 1.333, -0.4]) {
    const video = Math.max(0, lag);
    const audio = Math.max(0, -lag);
    run(['-y', '-itsoffset', String(video), '-f', 'lavfi', '-i',
      `color=black:s=320x180:r=30:d=${4 - video},drawbox=color=white:t=fill:enable='between(t,${1.999 - video},${2.099 - video})'`,
      '-itsoffset', String(audio), '-f', 'lavfi', '-i',
      `aevalsrc='if(between(t,${2 - audio},${2.1 - audio}),0.7*sin(2*PI*1000*t),0)':s=48000:d=${4 - audio}`,
      '-fps_mode', 'passthrough', '-c:v', 'libx264', '-c:a', 'aac', 'test.mp4']);
    for (const type of ['file', 'playlist']) {
      const args = buildSharedRelayArgs(
        { type, sceneId: 'a', path: 'test.mp4', manifestPath: 'list.txt', loop: true },
        [{ outputUrl: 'out.ts' }],
        { video: { outputResolution: '320x180', fps: '30' }, live: { videoEncoder: 'libx264', bitrateKbps: 750 } },
      ).filter(arg => arg !== '-re');
      run(['-y', ...args.slice(0, -3), '-t', '11.9', ...args.slice(-3)]);
      const { streams } = JSON.parse(run(['-show_entries', 'stream=codec_type,start_time', '-of', 'json', 'out.ts'], ffprobe));
      const start = kind => Number(streams.find(s => s.codec_type === kind).start_time);
      const frames = run(['-i', 'out.ts', '-map', '0:v', '-vf', 'scale=1:1', '-pix_fmt', 'gray', '-fps_mode', 'passthrough', '-f', 'rawvideo', '-']);
      const samples = run(['-i', 'out.ts', '-map', '0:a', '-ac', '1', '-ar', '48000', '-f', 's16le', '-']);
      const flashes = [];
      const beeps = [];
      for (let i = 1; i < frames.length; i++) {
        if (frames[i] > 150 && frames[i - 1] <= 150) flashes.push(start('video') + i / 30);
      }
      for (let i = 0; i < samples.length / 2; i++) {
        if (Math.abs(samples.readInt16LE(i * 2)) <= 4000) continue;
        beeps.push(start('audio') + i / 48000);
        i += 12000;
      }
      assert.equal(flashes.length, 3);
      assert.equal(beeps.length, 3);
      const offsets = flashes.map((time, i) => time - beeps[i]);
      assert.ok(offsets.every(offset => Math.abs(offset) <= 1 / 30), JSON.stringify({ type, lag, offsets }));
    }
  }
});
