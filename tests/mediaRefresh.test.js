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

const {resolveSceneSource}=require('../server/lib/sceneSource');
const path=require('node:path'),fs=require('node:fs'),os=require('node:os');
process.env.STREAMHUB_NVENC_ENABLED='0';
for (const multi of [true,false]) test('no backward jump on live refresh of '+(multi?'playlist':'single clip'), {timeout:22000},async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'media-position-'));
  const folder=path.join(root,'data','videos');
  fs.mkdirSync(folder,{recursive:true});
  t.after(()=>{try{fs.rmSync(root,{recursive:true,force:true})}catch{}});
  const assets=[];
  const fps=30;
  for(let i=0;i<(multi?2:1);i++){
    const file=path.join(folder,i+'.mp4');
    const duration=multi?2:4;
    const frames=Buffer.concat(Array.from({length:duration*fps},(_,n)=>Buffer.alloc(160*90,30+Math.round(1.6*(n+60*i)))));
    execFileSync('ffmpeg',['-v','error','-f','rawvideo','-pix_fmt','gray','-s','160x90','-r','30','-i','pipe:0','-f','lavfi','-i','sine=frequency=600:sample_rate=48000','-t',String(duration),'-c:v','libx264','-g','30','-pix_fmt','yuv420p','-c:a','aac',file],{input:frames});
    assets.push({id:'x'+i,name:'x'+i,path:file,durationSec:duration});
  }
  const source=resolveSceneSource('scene',{mediaAssets:assets,scenes:[{id:'scene',name:'test',sourceType:'playlist',playlist:assets.map(x=>x.id),loop:true}]},root);
  const settings=mergeSettings({video:{outputResolution:'160x90',fps:'30'},
    live:{videoEncoder:'libx264',preset:'veryfast',tune:'zerolatency',keyframeSec:1,bitrateKbps:500,maxBitrateKbps:500,bufferSizeKbps:1000,bFrames:2,referenceFrames:2}});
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
  
  const manager=Object.assign(Object.create(ProcessManager.prototype),{
    sessions:new Map([['p',session]]),store:{list:n=>n==='pipelines'?[task]:n==='mediaAssets'?assets:[{id:'scene'}],patch(n,id,p){Object.assign(task,p);statuses.push(p.status)}},
    ensureEncodingPlanAvailable(){},clearFallbackRecovery(){},startRelayMetricSampler(){},
    runLogWriterFor(){return {}},appendLog(s,line){if(/Error|Invalid|Unknown|Failed|Unrecognized/i.test(line))log.push(line.slice(0,180))},
    mediaBinaries:{ffmpeg:'ffmpeg'},
    spawnProcess(bin,args,options){
      const p=spawn(bin,args,options);
      children.add(p);
      p.once('exit',()=>children.delete(p));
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
    await wait(370);
    manager.stageLiveAudio('p','scene','first',{mute:false,offsetMs:0,gainDb:-4});
    await manager.refreshLiveScene('p','scene','first');
    await wait(660);
    await manager.applyLiveEncoding('p','scene',session.program.switchedAt,{bitrateKbps:600,maxBitrateKbps:600});
    await wait(2000);
  }catch(e){console.log(log.slice(-5));throw e}
  assert.deepEqual(clients[0],clients[1]);
  const raw=execFileSync('ffmpeg',['-v','error','-xerror','-f','mpegts','-i','pipe:0','-map','0:v:0','-vf','scale=4:4,settb=1/60000,setpts=N*2000','-fps_mode','passthrough','-pix_fmt','gray','-f','rawvideo','pipe:1'],{input:Buffer.concat(clients[0])});
  const values=Array.from({length:raw.length/16},(_,i)=>raw[i*16]);
  const jumps=values.flatMap((value,i)=>i && (value<values[i-1]-2 || value>values[i-1]+9)?[[i,values[i-1],value]]:[]);
  console.log(multi?'list':'single',values.length,jumps.slice(0,12),'max gap',Math.max(...times.slice(1).map((x,i)=>x-times[i])),'last resume',session.resumeSec);
  assert.ok(values.length>128);
  assert.equal(jumps.length,1);
  assert.ok(jumps[0][1]>206 && jumps[0][2]<41,'natural loop only');
});

