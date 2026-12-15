'use strict';

function captureInputResource(pipeline, state = {}) {
  let input = pipeline?.input || (state.sources || []).find(item => item.id === pipeline?.sourceId);
  if (input?.type === 'scene') {
    const scene = (state.scenes || []).find(item => item.id === input.sceneId);
    input = scene?.sourceType === 'capture' ? { type: 'capture', capture: scene.capture } : null;
  }
  if (!input || input.type !== 'capture') return null;
  const capture = input.capture || {};
  const backend = String(capture.backend || 'v4l2').trim().toLowerCase() === 'decklink'
    ? 'decklink'
    : 'v4l2';
  const value = String(backend === 'decklink' ? capture.device : capture.videoDevice || '').trim();
  if (!value) return null;
  const canonicalValue = backend === 'decklink' ? value.toLocaleLowerCase('en-US') : value;
  return {
    backend,
    value,
    key: `${backend}:${canonicalValue}`,
    label: backend === 'decklink' ? `DeckLink 设备“${value}”` : `视频设备“${value}”`,
  };
}

function findCaptureInputConflict(pipelines, candidate, excludeId = '', state = {}) {
  const resource = captureInputResource(candidate, state);
  if (!resource) return null;
  const pipeline = (pipelines || []).find(item => (
    String(item && item.id || '') !== String(excludeId || '')
    && captureInputResource(item, state)?.key === resource.key
  ));
  return pipeline ? { pipeline, resource } : null;
}

function assertUniqueCaptureInput(pipelines, candidate, excludeId = '', state = {}) {
  const conflict = findCaptureInputConflict(pipelines, candidate, excludeId, state);
  if (!conflict) return;
  const error = new Error(
    `${conflict.resource.label}已被分发任务“${conflict.pipeline.name || conflict.pipeline.id}”占用，请选择其他采集接口`,
  );
  error.statusCode = 409;
  throw error;
}

module.exports = {
  captureInputResource,
  findCaptureInputConflict,
  assertUniqueCaptureInput,
};
