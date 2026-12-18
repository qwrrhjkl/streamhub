'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { execFileSync } = require('node:child_process');
const { ProcessManager } = require('../server/lib/processManager');
const { LiveDelayBuffer } = require('../server/lib/liveDelayBuffer');
const { mergeSettings } = require('../server/lib/ffmpegBuilder');
const { timestampFields } = require('../server/lib/mpegTsTimeline');

test('two live outputs remain paced through audio changes, reset and a plain refresh', async () => {
  const source = { type:'file', path:'replay.mp4', sceneId:'replay', loop:true };
  const scene = { id: source.sceneId, gainDb:0, offsetMs:0 };
  const clock = { now: 0, timers: new Set() };
  function advance(ms) {
    const end = clock.now + ms;
    while (clock.timers.size) {
      const next = [...clock.timers].sort((a,b) => a.at-b.at)[0];
      if (next.at > end) break;
      clock.now = next.at;
      clock.timers.delete(next);
      next.fn();
    }
    clock.now = end;
  }
  const relay = new LiveDelayBuffer({
    inputTransport:'tcp-server', outputTransport:'tcp-server', packetizeMpegTs:true,
    outputPorts:[31001,31002], paceScenes:true, delaySeconds:0,
    now:()=>clock.now,
    scheduleTimer(fn,delay){const timer={fn,at:clock.now+delay};clock.timers.add(timer);return timer;},
    clearTimer(timer){clock.timers.delete(timer);},
  });
  relay.inputServer = {};
  relay.accepting = true;
  relay.status = 'buffering';
  const outputs = [[],[]];
  for (const [i,out] of outputs.entries()) {
    relay.outputClients.set(31001+i, {write(data,done){
      for (let j=0;j<data.length;j+=188) {
        const fields = timestampFields(data.subarray(j,j+188));
        const pts = fields.find(f=>f.pid===256 && f.kind==='pts');
        if (pts) out.push([clock.now, Number(pts.value)]);
      }
      done();return true;
    }});
  }
  function feed(audio){
    const input = new EventEmitter();
    input.destroy = ()=>{input.destroyed=true;};
    const args = ['-v','error','-f','lavfi','-i','testsrc2=size=160x90:rate=60000/1001',
      '-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','2',
      '-c:v','libx264','-preset','ultrafast','-bf','0','-g','60','-c:a','aac',
      '-af','volume='+audio.gainDb+'dB,adelay='+Math.max(0,audio.offsetMs)+':all=1'];
    if (audio.offsetMs<0) args.push('-vf','tpad=start_mode=clone:start_duration='+(-audio.offsetMs/1000));
    const bytes=execFileSync('ffmpeg',[...args,'-muxdelay','0','-f','mpegts','pipe:1'],{maxBuffer:4000000});
    relay.attachTcpInputClient(input);
    input.emit('data',bytes);
    return {stop(){input.destroy();}};
  }
  const session = {mode:'shared-relay', pipelineId:'p', source, originalSource:source,
    settings:mergeSettings({live:{videoEncoder:'libx264'}}), status:'running',relayBridge:relay,
    program:{sceneId:scene.id,switchedAt:'initial'},pipelineProcess:feed(scene)};
  const manager=Object.assign(Object.create(ProcessManager.prototype),{
    sessions:new Map([['p',session]]),store:{list:()=>[scene],patch(){}},
    ensureEncodingPlanAvailable(){},clearFallbackRecovery(){},
    startSharedRelaySource(s,channels,options){return feed(options.settings.audio);}
  });
  advance(800);
  assert.ok(outputs[0].length>30);
  for (const [offsetMs,gainDb] of [[-20,6.1],[125,-3],[0,0],[0,0]]) {
    manager.stageLiveAudio('p',scene.id,session.program.switchedAt,{offsetMs,gainDb,mute:false});
    const change=manager.refreshLiveScene('p',scene.id);
    await new Promise(resolve=>setImmediate(resolve));
    advance(50);
    const program=await change;
    assert.deepEqual(program.appliedAudio,{offsetMs,gainDb,mute:false});
    advance(800);
  }
  assert.deepEqual(outputs[0],outputs[1]);
  const gaps=outputs[0].slice(1).map(([at,pts],i)=>[at-outputs[0][i][0],pts-outputs[0][i][1]]);
  console.log('frames per output',outputs[0].length,'ms range',Math.min(...gaps.map(g=>g[0])),Math.max(...gaps.map(g=>g[0])));
  assert.ok(gaps.every(([ms,ticks])=>ms>=10&&ms<=25&&ticks>=1450&&ticks<=1550));
  for (const port of relay.outputPorts) assert.equal(relay.droppedBytesForOutput(port),0);
});
