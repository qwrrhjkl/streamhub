const fs = require('node:fs');
const path = require('node:path');
const { createId, ensureDir } = require('./store');
const { resolvePipelineSource } = require('./ffmpegBuilder');
const { normalizeScene } = require('./studioModel');

function sceneSourceError(message) {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}

function escapeConcatPath(filePath) {
  return String(filePath).replace(/'/g, "'\\''");
}

function resolveSceneSource(sceneId, state = {}, rootDir, { describeOnly = false } = {}) {
  const scene = (state.scenes || []).find(item => item.id === sceneId);
  if (!scene) throw sceneSourceError('画面场景不存在');
  if (!rootDir) throw sceneSourceError('画面场景素材目录未配置');

  const normalized = normalizeScene(scene, state, scene);
  if(normalized.sourceType==='image'){
    const file=require('./watermarks').findWatermark(rootDir,normalized.image.id);
    if(!file)throw sceneSourceError('场景图片不存在，请重新上传');
    return {type:'file',still:true,path:file.path,id:'scene-source-'+scene.id,sceneId:scene.id,name:scene.name};
  }
  if (normalized.sourceType !== 'playlist') {
    const input = normalized.sourceType === 'stream'
      ? { type: 'url', url: normalized.stream.url }
      : { type: normalized.sourceType, roomId: normalized.roomId, capture: normalized.capture };
    return {
      ...resolvePipelineSource({ input }, state),
      id: `scene-source-${scene.id}`,
      name: `画面场景：${scene.name}`,
      sceneId: scene.id,
    };
  }

  const mediaIds = normalized.playlist.slice();
  if (describeOnly) return { type: 'playlist', mediaIds, sceneId };
  const lines = ['ffconcat version 1.0'];
  const seekable = mediaIds.every(id => {
    const duration = Number(state.mediaAssets?.find(asset => asset.id === id)?.durationSec);
    return Number.isFinite(duration) && duration > 0;
  });
  for (const mediaId of mediaIds) {
    const asset = (state.mediaAssets || []).find(item => item.id === mediaId);
    if (!asset) throw sceneSourceError(`场景中的视频素材不存在：${mediaId}`);
    const filePath = path.resolve(String(asset.path || ''));
    if (!filePath.startsWith(path.resolve(rootDir, 'data', 'videos') + path.sep)
      || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      throw sceneSourceError(`视频素材文件不存在：${asset.name || asset.id || mediaId}`);
    }
    lines.push(`file '${escapeConcatPath(filePath)}'`);
    if (seekable) lines.push(`duration ${Number(asset.durationSec).toFixed(6)}`);
  }

  const playlistDir = path.join(rootDir, 'data', 'playlists');
  ensureDir(playlistDir);
  const manifestPath = path.join(playlistDir, `${createId('playlist')}.ffconcat`);
  fs.writeFileSync(manifestPath, `${lines.join('\n')}\n`, { flag: 'wx' });

  return {
    id: `scene-source-${scene.id}`,
    name: `画面场景：${scene.name}`,
    type: 'playlist',
    manifestPath,
    seekable,
    loop: normalized.loop,
    mediaIds,
    sceneId: scene.id,
    sharedRelay: true,
  };
}

module.exports = { resolveSceneSource };
