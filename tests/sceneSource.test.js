const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { resolveSceneSource } = require('../server/lib/sceneSource');
const { resolvePipelineSource } = require('../server/lib/ffmpegBuilder');

test('scene source resolves a playlist scene into a concat manifest', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'streamhub-scene-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const videoDir = path.join(root, 'data', 'videos');
  fs.mkdirSync(videoDir, { recursive: true });
  const filePath = path.join(videoDir, 'clip.mp4');
  fs.writeFileSync(filePath, 'clip');
  const state = {
    mediaAssets: [{ id: 'media-a', name: 'Clip', path: filePath }],
    scenes: [{ id: 'scene-a', name: 'PGM', sourceType: 'playlist', playlist: ['media-a'], watermarks: [] }],
  };

  const source = resolveSceneSource('scene-a', state, root);
  assert.equal(source.type, 'playlist');
  assert.equal(source.name, '画面场景：PGM');
  assert.deepEqual(source.mediaIds, ['media-a']);
  assert.equal(source.sharedRelay, true);
  assert.ok(fs.existsSync(source.manifestPath));
  assert.match(fs.readFileSync(source.manifestPath, 'utf8'), /file '.*clip\.mp4'/);
});

test('scene source resolves stream scenes as pull inputs', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'streamhub-scene-stream-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const state = {
    mediaAssets: [],
    scenes: [{
      id: 'scene-stream',
      name: 'Remote',
      sourceType: 'stream',
      playlist: [],
      stream: { protocol: 'rtmp', url: 'rtmp://192.168.16.11/live/pgm' },
      watermarks: [],
    }],
  };

  const source = resolveSceneSource('scene-stream', state, root);
  assert.equal(source.type, 'pull');
  assert.equal(source.url, 'rtmp://192.168.16.11/live/pgm');
  assert.equal(source.sceneId, 'scene-stream');
});

test('scene room resolves by ID and follows room availability', () => {
  const state = {
    rooms: [{ id: 'local', name: 'Studio', streamName: 'pgm' }],
    scenes: [{ id: 's', name: 'Main', sourceType: 'room', roomId: 'local' }],
  };
  const source = resolveSceneSource('s', state, os.tmpdir());
  assert.equal(source.roomId, 'local');
  assert.match(source.url, /\/live\/pgm$/);
  state.rooms[0].enabled = false;
  assert.throws(() => resolveSceneSource('s', state, os.tmpdir()), /直播间/);
});

test('scene preview maps embedded DeckLink and separate ALSA audio', () => {
  const { buildDirectPreviewArgs } = require('../server/lib/ffmpegBuilder');
  const scene = { id: 'cam', name: 'PGM', sourceType: 'capture' };
  const args = capture => {
    const source = resolveSceneSource('cam', { scenes: [{ ...scene, capture }] }, os.tmpdir());
    return buildDirectPreviewArgs(source, { format: 'mp4', audio: true });
  };
  const deck = args({ backend: 'decklink', device: 'Duo', formatCode: 'Hp50', rawFormat: 'uyvy422', audioChannels: 8 });
  assert.equal(deck[deck.indexOf('-format_code') + 1], 'Hp50');
  assert.equal(deck[deck.indexOf('-channels') + 1], '8');
  assert.ok(deck.includes('0:a:0?'));
  const usb = args({ backend: 'v4l2', videoDevice: '/dev/video0', audioDevice: 'hw:1,0' });
  assert.ok(usb.includes('1:a:0?'));
  assert.throws(() => args({ backend: 'decklink', device: 'Duo', audioChannels: 5 }), /声道/);
});

test('scene updates, takes and task assignments respect the same capture lease', t => {
  const { StudioManager } = require('../server/lib/studioManager');
  const { StreamHubStore } = require('../server/lib/store');
  const { assertUniqueCaptureInput } = require('../server/lib/captureInputs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'scene-card-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = new StreamHubStore(root);
  const studio = new StudioManager({ rootDir: root, store });
  const camera = device => ({ name: device, sourceType: 'capture', capture: { backend: 'decklink', device } });
  const a = studio.createScene(camera('Duo 1'));
  const b = studio.createScene(camera('Duo 2'));
  const task = scene => ({ name: scene.name, input: { type: 'scene', sceneId: scene.id } });
  const first = store.create('pipelines', task(a), 'pipe');
  store.create('pipelines', task(b), 'pipe');
  assert.throws(() => assertUniqueCaptureInput(store.list('pipelines'), task(a), '', store.getState()), /占用/);
  assert.throws(() => studio.updateScene(b.id, camera('DUO 1')), /占用/);
  assert.throws(() => studio.sceneSnapshot(first.id, b.id), /占用/);
  assert.throws(() => studio.removeScene(a.id), /引用/);
  assert.equal(studio.sceneSnapshot(first.id, a.id).source.capture.device, 'Duo 1');
});

test('pipeline source delegates scene inputs to the runtime resolver', () => {
  let requestedScene = '';
  const source = resolvePipelineSource(
    { input: { type: 'scene', sceneId: 'scene-a' } },
    { scenes: [] },
    {
      resolveSceneSource(sceneId) {
        requestedScene = sceneId;
        return { id: 'scene-source-scene-a', type: 'playlist', manifestPath: '/tmp/list.ffconcat' };
      },
    },
  );

  assert.equal(requestedScene, 'scene-a');
  assert.equal(source.type, 'playlist');
});

test('pipeline source rejects scene input without a runtime resolver', () => {
  assert.throws(
    () => resolvePipelineSource({ input: { type: 'scene', sceneId: 'scene-a' } }, {}),
    /场景输入需要运行环境解析/,
  );
});
