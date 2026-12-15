const test = require('node:test');
const assert = require('node:assert/strict');

const {
  captureInputResource,
  findCaptureInputConflict,
  assertUniqueCaptureInput,
} = require('../server/lib/captureInputs');

const v4l2Pipeline = (id, name, device) => ({
  id,
  name,
  input: { type: 'capture', capture: { backend: 'v4l2', videoDevice: device } },
});

const decklinkPipeline = (id, name, device) => ({
  id,
  name,
  input: { type: 'capture', capture: { backend: 'decklink', device } },
});

test('capture resource keys distinguish backends and normalize DeckLink names', () => {
  assert.equal(captureInputResource(v4l2Pipeline('a', 'A', '/dev/video0')).key, 'v4l2:/dev/video0');
  assert.equal(captureInputResource(decklinkPipeline('b', 'B', 'DeckLink Duo (1)')).key, 'decklink:decklink duo (1)');
  assert.equal(captureInputResource({ input: { type: 'url', url: 'rtmp://example/live' } }), null);
});

test('capture conflicts identify the occupying task while allowing the current task', () => {
  const pipelines = [
    v4l2Pipeline('pipe-a', '采集任务 A', '/dev/video0'),
    decklinkPipeline('pipe-b', '采集任务 B', 'DeckLink Duo (1)'),
  ];

  assert.equal(findCaptureInputConflict(pipelines, v4l2Pipeline('new', 'New', '/dev/video0')).pipeline.id, 'pipe-a');
  assert.equal(findCaptureInputConflict(pipelines, decklinkPipeline('new', 'New', 'decklink duo (1)')).pipeline.id, 'pipe-b');
  assert.equal(findCaptureInputConflict(pipelines, v4l2Pipeline('pipe-a', 'A', '/dev/video0'), 'pipe-a'), null);
  assert.equal(findCaptureInputConflict(pipelines, v4l2Pipeline('new', 'New', '/dev/video1')), null);
});

test('duplicate capture input errors are conflict responses with an actionable message', () => {
  const pipelines = [v4l2Pipeline('pipe-a', '主采集任务', '/dev/video0')];
  assert.throws(
    () => assertUniqueCaptureInput(pipelines, v4l2Pipeline('pipe-b', '备用任务', '/dev/video0')),
    error => error.statusCode === 409 && /主采集任务/.test(error.message) && /占用/.test(error.message),
  );
});
