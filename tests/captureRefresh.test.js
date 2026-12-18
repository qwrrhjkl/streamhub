'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const {once} = require('node:events');
const {spawn,execFileSync} = require('node:child_process');
const {setTimeout:wait} = require('node:timers/promises');
const {ProcessManager} = require('../server/lib/processManager');
const {LiveDelayBuffer} = require('../server/lib/liveDelayBuffer');
const {mergeSettings,resolveEncodingPlan} = require('../server/lib/ffmpegBuilder');
const {MpegTsPlayout} = require('../server/lib/mpegTsPlayout');

test('no usable capture frame cancels the reservation without closing the clock',async()=>{
  const clock=new MpegTsPlayout({scheduleTimer:setTimeout,clearTimer:clearTimeout,now:Date.now});
  const ticket=clock.reserveCaptureFrame(20);
  await assert.rejects(ticket.picture,/关键帧/);
  assert.equal(await ticket.onAir,false);
  assert.ok(!clock.closed && !clock.reservation);
  const next=clock.reserveCaptureFrame(500);
  clock.close();
  await assert.rejects(next.picture);
  assert.equal(await next.onAir,false);
});

for (const simulateLock of [false, true]) test(simulateLock
  ? 'DeckLink lock-on black frames never reach either output during capture refresh'
  : 'capture refresh: two feeds hold the on-air picture, then resume with audio and FPS changes',
  {timeout:35000},async t=>{
  const source={type:'capture',sceneId:'scene',capture:{backend:'decklink',device:'Test card'}};
  const settings=mergeSettings({video:{outputResolution:'320x180',fps:'59.94'},
    live:{videoEncoder:'libx264',preset:'veryfast',tune:'zerolatency',keyframeSec:0.5,bitrateKbps:900,maxBitrateKbps:900,bufferSizeKbps:1800,bFrames:2,referenceFrames:2}});
  const bridge=new LiveDelayBuffer({inputTransport:'tcp-server',outputTransport:'tcp-server',packetizeMpegTs:true,paceScenes:true,delaySeconds:0,outputPorts:[32001,32002]});
  const server=net.createServer(sock=>bridge.attachTcpInputClient(sock));
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  bridge.inputServer=server;
  bridge.accepting=true;
  bridge.status='buffering';
  const clients=[[],[]], times=[], children=new Set(), log=[];
  t.after(()=>{
    bridge.scenePlayout?.close();
    bridge.inputClient?.destroy();
    bridge.inputTransition?.socket?.destroy();
    for(const p of children)p.kill('SIGKILL');
    server.close();
  });
  clients.forEach((arr,i)=>bridge.outputClients.set(32001+i,{write(data,done){
    arr.push(data);
    if(!i)times.push(Date.now());
    done();return true;
  }}));
  const session={pipelineId:'p',source,originalSource:source,mode:'shared-relay',status:'running',outputs:new Map(),
    settings,pipelineOriginalSettings:settings,encodingPlan:resolveEncodingPlan(source,settings),relayBridge:bridge,
    program:{sceneId:'scene',switchedAt:'first'},liveDelayChannel:{outputUrl:'tcp://127.0.0.1:'+server.address().port}};
  const task={id:'p',settings};
  const statuses=[];
  let held=0,cardOpen=false,openCount=0,failOpen=false;
  const manager=Object.assign(Object.create(ProcessManager.prototype),{
    sessions:new Map([['p',session]]),store:{list:n=>n==='pipelines'?[task]:[{id:'scene'}],patch(n,id,p){Object.assign(task,p);statuses.push(p.status)}},
    ensureEncodingPlanAvailable(){},clearFallbackRecovery(){},startRelayMetricSampler(){},
    runLogWriterFor(){return {}},appendLog(s,line){if(/Error|Invalid|Unknown|Failed|Unrecognized/i.test(line))log.push(line.slice(0,180))},
    mediaBinaries:{ffmpeg:'ffmpeg'},
    spawnProcess(bin,args,options){
      const capture=args.includes('decklink');
      if(capture){
        assert.ok(!cardOpen,'concurrent access to exclusive device');
        if(failOpen){failOpen=false;throw Error('simulated candidate failure');}
        cardOpen=true;
        const color=['red','lime','blue','yellow','cyan','magenta','white','red'][openCount++];
        const invalidFrames = openCount === 4 ? 42 : 17;
        const blackout=!simulateLock || openCount===1?'':",drawbox=x=0:y=0:w=iw:h=ih:color=black:t=fill:enable='lt(n,"+invalidFrames+")'";
        // Substitute only the physical device, leaving the actual filter graph and output untouched.
        args.splice(args.indexOf('-thread_queue_size'),args.indexOf('Test card')-args.indexOf('-thread_queue_size')+1,
          '-re','-f','lavfi','-i','color='+color+':s=320x180:r=60000/1001,drawbox=x=0:y=0:w=40:h=40:color=white:t=fill'+blackout+'[out0];sine=frequency=500:sample_rate=48000[out1]');
      }else{
        assert.ok(args.includes('pipe:0') && args.includes('h264'),'ordinary fallback during refresh');
        held++;
      }
      const p=spawn(bin,args,options);
      if (capture && simulateLock && openCount === 4) {
        // The device may take longer than the normal preroll to acquire SDI.
        const lost = setTimeout(() => p.stderr.emit('data',Buffer.from('Frame received (#1) - No input signal detected\n')),10);
        const back = setTimeout(() => p.stderr.emit('data',Buffer.from('Frame received (#43) - Input returned\n')),700);
        p.once('exit',()=>{clearTimeout(lost);clearTimeout(back);});
      }
      children.add(p);
      p.once('exit',()=>{children.delete(p);if(capture)cardOpen=false;});
      return p;
    }
  });
  manager.startSharedRelaySource(session,[session.liveDelayChannel]);
  const ready=async()=>{
    for(let n=0;n<100&&!clients[0].length;n++)await wait(40);
    assert.ok(clients[0].length,log.join(' '));
  };
  await ready();
  try{
    if (simulateLock) {
      manager.stageLiveAudio('p','scene','first',{mute:false,offsetMs:-600,gainDb:-6});
      const state=await manager.refreshLiveScene('p','scene','first');
      assert.equal(state.appliedAudio.gainDb,-6);
      await wait(850);
      for (const audio of [{gainDb:0,offsetMs:0,mute:false},{gainDb:4,offsetMs:100,mute:false},{gainDb:0,offsetMs:0,mute:true}]){
        manager.stageLiveAudio('p','scene',session.program.switchedAt,audio);
        const result=await manager.refreshLiveScene('p','scene',session.program.switchedAt);
        assert.deepEqual(result.appliedAudio,audio);
        await wait(220);
      }
      await manager.applyLiveEncoding('p','scene',session.program.switchedAt,{fps:'30',bitrateKbps:700,maxBitrateKbps:700});
      await wait(600);
      assert.equal(session.targetFps,30);
      assert.equal(task.settings.live.bitrateKbps,700);
      await manager.applyLiveEncoding('p','scene',session.program.switchedAt,{bitrateKbps:800,maxBitrateKbps:800});
      await wait(300);
      await manager.applyLiveEncoding('p','scene',session.program.switchedAt,{fps:'59.94'});
      await wait(450);
      assert.equal(session.targetFps,59.94);

    } else {
      manager.stageLiveAudio('p','scene','first',{mute:false,offsetMs:50,gainDb:-6});
      const state=await manager.refreshLiveScene('p','scene','first');
      assert.equal(state.appliedAudio.gainDb,-6);
      await wait(290);
      await manager.applyLiveEncoding('p','scene',session.program.switchedAt,{fps:'30',bitrateKbps:700,maxBitrateKbps:700});
      await wait(600);
      assert.equal(session.targetFps,30);
      assert.equal(task.settings.live.bitrateKbps,700);
      failOpen=true;
      await assert.rejects(manager.applyLiveEncoding('p','scene',session.program.switchedAt,{fps:'25'}),/simulated candidate failure/);
      assert.equal(session.targetFps,30);
      assert.equal(task.settings.video.fps,'30');
      await wait(500);
    }
  }catch(e){console.error(log);throw e}
  assert.equal(held,simulateLock ? 7 : 3);
  assert.ok(!statuses.includes('fallback'));
  assert.equal(session.status,'running');
  assert.ok(cardOpen);
  assert.deepEqual(clients[0],clients[1]);
  for(const p of bridge.outputPorts)assert.equal(bridge.droppedBytesForOutput(p),0);
  const raw=execFileSync('ffmpeg',['-v','error','-xerror','-f','mpegts','-i','pipe:0','-map','0:v:0','-vf','scale=16:9,settb=1/60000,setpts=N*1000','-enc_time_base','1:60000','-fps_mode','passthrough','-pix_fmt','rgb24','-f','rawvideo','pipe:1'],{input:Buffer.concat(clients[0]),maxBuffer:8000000});
  const seq=[];
  const counts={};
  for(let off=0;off<raw.length;off+=16*9*3){
    const [r,g,b]=raw.subarray(off+240,off+243);
    const color=(r>140?'r':'')+(g>140?'g':'')+(b>140?'b':'');
    assert.ok(color,'black frame at '+off/432);
    if(seq.at(-1)!==color)seq.push(color);
    counts[color]=(counts[color]||0)+1;
    assert.ok(raw[off]>145 && raw[off+1]>145 && raw[off+2]>145,'lost on-air corner');
  }
  console.log('frames per destination',raw.length/432,'colors',counts,'longest send gap ms',Math.max(...times.slice(1).map((x,i)=>x-times[i])));
  assert.deepEqual(seq,simulateLock ? ['r','g','b','rg','gb','rb','rgb','r'] : ['r','g','b','rg']);
});
