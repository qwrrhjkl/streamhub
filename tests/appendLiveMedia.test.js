'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {execFileSync} = require('node:child_process');
const {ProcessManager} = require('../server/lib/processManager');
const {mergeSettings,buildInputArgs} = require('../server/lib/ffmpegBuilder');

test('live playlist append waits for commit, keeps outputs and audio, restarts at clip one', async t=>{
  const rootDir=fs.mkdtempSync(path.join(os.tmpdir(),'live-playlist-'));
  t.after(()=>fs.rmSync(rootDir,{recursive:true,force:true}));
  const folder=path.join(rootDir,'data','videos');
  fs.mkdirSync(folder,{recursive:true});
  const mediaAssets=['red','blue','green'].map(id=>{
    const file=path.join(folder,id+'.mp4');
    execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=c='+id+':s=64x64:r=5:d=1','-c:v','libx264','-g','5',file]);
    return {id,path:file,name:id};
  });
  const scene={id:'s',name:'Replay',sourceType:'playlist',loop:true,playlist:['red']};
  const state={scenes:[scene],mediaAssets};
  const gate=Promise.withResolvers();
  let failure=true;
  const outputs=new Map([['one',{}],['two',{}]]);
  const s={mode:'shared-relay',pipelineId:'x',status:'running',outputs,resumeSec:24,
    program:{sceneId:'s',switchedAt:'initial',mediaIds:['red'],pendingAudio:{gainDb:7}},
    source:{sceneId:'s',type:'file',resumeSec:24},originalSource:{sceneId:'s',type:'playlist'},
    settings:mergeSettings({live:{videoEncoder:'libx264'},audio:{gainDb:2}}),
    relayBridge:{scenePlayout:{},beginInputSwitch(){return {ready:Promise.resolve(),abort(){},
      async commit(opts){assert.equal(opts.useReadyPrefix,true);if(failure)throw Error('failed');await gate.promise;}};}},
  };
  let candidate;
  const m=Object.assign(Object.create(ProcessManager.prototype),{
    rootDir,sessions:new Map([['x',s]]),store:{getState:()=>state,patch(key,id,patch){
      if(key==='scenes')Object.assign(scene,patch);
    }},clearFallbackRecovery(){},ensureEncodingPlanAvailable(){},
    startSharedRelaySource(a,b,opts){candidate=opts.source;assert.equal(opts.settings.audio.gainDb,2);return {stop(){}};}
  });
  const append=(ids,stamp='initial')=>m.appendLiveMedia('x','s',stamp,ids);
  await assert.rejects(append(['bad']));
  await assert.rejects(append([]));
  await assert.rejects(append(['blue'],'stale'),{statusCode:409});
  await assert.rejects(append(['blue']),/failed/);
  assert.equal(fs.existsSync(candidate.manifestPath),false);
  assert.deepEqual(scene.playlist,['red']);
  failure=false;
  const pending=append(['green','blue']);
  assert.equal(m.isMediaInProgram('blue'),true);
  assert.deepEqual(scene.playlist,['red']);
  await assert.rejects(append(['blue']),{statusCode:409});
  gate.resolve();
  const r=await pending;
  assert.deepEqual(r.playlist,['red','green','blue']);
  assert.deepEqual(scene.playlist,r.playlist);
  assert.equal(s.resumeSec,0);
  assert.equal(s.outputs,outputs);
  assert.equal(s.originalSource,candidate);
  assert.equal(s.pipelineOriginalSource.manifestPath,candidate.manifestPath);
  assert.deepEqual(s.program.mediaIds,r.playlist);
  assert.equal(s.program.pendingAudio.gainDb,7);
  assert.equal(buildInputArgs(candidate).includes('-ss'),false);
  const pictures=execFileSync('ffmpeg',['-v','error','-f','concat','-safe','0','-i',candidate.manifestPath,
    '-vf','fps=1,scale=1:1','-pix_fmt','rgb24','-f','rawvideo','pipe:1']);
  assert.equal(pictures.length,9);
  for(let i=0;i<3;i++){
    const rgb=[...pictures.subarray(i*3,i*3+3)];
    assert.equal(rgb.indexOf(Math.max(...rgb)),i);
  }
  await assert.rejects(append(['green']),{statusCode:409});
});
