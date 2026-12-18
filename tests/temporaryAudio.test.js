'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { ProcessManager } = require('../server/lib/processManager');
const { mergeSettings } = require('../server/lib/ffmpegBuilder');
const { effectiveSceneSettings } = require('../server/lib/studioModel');

test('temporary audio survives refresh and failed take, then clears on A → B → A', async () => {
  const a = {id:'a', gainDb:0, offsetMs:0, mute:true};
  const b = {id:'b', gainDb:-2, offsetMs:15, mute:false};
  const audio = {gainDb:6.1, offsetMs:-20, mute:false};
  const snapshot = scene => ({
    sceneId:scene.id, source:{type:'file', name:scene.id, path:scene.id+'.mp4', sceneId:scene.id, loop:true},
    settings:mergeSettings(effectiveSceneSettings({live:{videoEncoder:'libx264'}},scene)),
  });
  const first = snapshot(a);
  const session = {
    pipelineId:'p',mode:'shared-relay',status:'running',program:{sceneId:'a',switchedAt:'first'},
    settings:first.settings,pipelineOriginalSettings:first.settings,source:first.source,originalSource:first.source,
    pipelineOriginalSource:first.source,pipelineProcess:{stop(){}},
  };
  let rejectTake = false;
  const sent = [];
  const manager = Object.assign(Object.create(ProcessManager.prototype), {
    sessions:new Map([['p',session]]),
    store:{list:()=>[a,b],patch(key){assert.equal(key,'pipelines');}},
    ensureDecklinkAvailable(){},ensureEncodingPlanAvailable(){},clearFallbackRecovery(){},
    relayBufferFor:()=>({beginInputSwitch:()=>({
      ready:Promise.resolve(),abort(){},async commit(){if(rejectTake)throw new Error('take failed');},
    })}),
    startSharedRelaySource(s,channels,{settings}){
      const {offsetMs,gainDb,mute}=settings.audio;
      sent.push({offsetMs,gainDb,mute});
      return {stop(){}};
    },
  });
  function stage(value){return manager.stageLiveAudio('p','a',session.program.switchedAt,value);}
  const initial = manager.programState('p').appliedAudio;
  assert.equal(initial.mute,true);
  assert.deepEqual(stage(audio).appliedAudio,initial);
  assert.equal(sent.length,0);
  await manager.refreshLiveScene('p','a');
  assert.deepEqual(sent.at(-1),audio);
  assert.equal(manager.programState('p').pendingAudio,undefined);
  await manager.refreshLiveScene('p','a');
  assert.deepEqual(sent.at(-1),audio);
  const stale = session.program.switchedAt;
  stage({...audio,gainDb:3});
  rejectTake=true;
  await assert.rejects(manager.switchProgram('p',snapshot(b)),/take failed/);
  assert.deepEqual(manager.programState('p').appliedAudio,audio);
  assert.equal(manager.programState('p').pendingAudio.gainDb,3);
  rejectTake=false;
  const second=await manager.switchProgram('p',snapshot(b));
  assert.deepEqual(second.appliedAudio,{gainDb:-2,offsetMs:15,mute:false});
  assert.equal(second.pendingAudio,undefined);
  assert.throws(()=>manager.stageLiveAudio('p','a',stale,audio),{statusCode:409});
  const returned=await manager.switchProgram('p',snapshot(a));
  assert.deepEqual(returned.appliedAudio,initial);
  assert.deepEqual(sent.at(-1),initial);
  assert.equal(returned.pendingAudio,undefined);
  assert.throws(()=>manager.stageLiveAudio('p','a','first',audio),{statusCode:409});
  stage(audio);
  await manager.refreshLiveScene('p','a');
  await manager.switchProgram('p',{kind:'media',source:{type:'file',path:'insert.mp4'},settings:snapshot(b).settings});
  await manager.restoreProgram('p');
  assert.deepEqual(sent.at(-1),initial);
});
