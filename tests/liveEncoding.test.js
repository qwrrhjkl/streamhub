'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {ProcessManager}=require('../server/lib/processManager');
const {mergeSettings,buildSharedRelayArgs,resolveEncodingPlan}=require('../server/lib/ffmpegBuilder');
const {MpegTsTimelineNormalizer}=require('../server/lib/mpegTsTimeline');
const {MpegTsSwitchGate}=require('../server/lib/mpegTsSwitchGate');
const source={type:'file',name:'clip',path:'clip.mp4',sceneId:'scene',loop:true};
const channel={outputUrl:'tcp://127.0.0.1:9000'};
const initial=()=>mergeSettings({live:{videoEncoder:'libx264',preset:'veryfast',tune:'zerolatency',bFrames:0,bitrateKbps:900,maxBitrateKbps:900,bufferSizeKbps:1800},video:{outputResolution:'640x360',fps:'30'},audio:{tracks:[{bitrateKbps:128}]}});
function generate(settings){
 const args=buildSharedRelayArgs(source,[channel],settings);
 const tail=args.slice(args.indexOf('-i')+2);
 tail[tail.length-1]=tail.at(-1).replace(channel.outputUrl,'pipe:1');
 // Both source tracks must be on input 0.
 const ff=(args,input)=>execFileSync('ffmpeg',['-loglevel','error',...args],{input,maxBuffer:16000000});
 const clip=ff(['-f','lavfi','-i','testsrc2=size=640x360:rate=30','-f','lavfi','-i','sine=sample_rate=48000','-t','2.6','-c:v','libx264','-preset','ultrafast','-c:a','aac','-f','mpegts','pipe:1']);
 return ff(['-filter_complex_threads','2','-f','mpegts','-i','pipe:0',...tail],clip);
}
test('refresh updates actual encoding, metrics and persistent settings only after takeover',async()=>{
 const task={id:'p',settings:initial()};
 const settings=initial();
 settings.audio.gainDb=3;
 const original=initial();
 const old={stop(){this.stopped=true;}};
 const session={mode:'shared-relay',pipelineId:'p',status:'running',source,originalSource:source,
   encodingPlan:resolveEncodingPlan(source,settings),pipelineOriginalSettings:original,settings,
   pipelineProcess:old,program:{sceneId:'scene',switchedAt:'first',pendingAudio:{gainDb:6}},
   outputs:new Map([['a',{}],['b',{}]]),liveDelayChannel:channel};
 let reject=true,candidate;
 const manager=Object.assign(Object.create(ProcessManager.prototype),{
   sessions:new Map([['p',session]]),store:{list:n=>n==='pipelines'?[task]:[{id:'scene'}],
   patch(n,id,value){assert.equal(n,'pipelines');Object.assign(task,value);}},
   ensureEncodingPlanAvailable(){},clearFallbackRecovery(){},
   relayBufferFor:()=>({scenePlayout:{},beginInputSwitch:()=>({ready:Promise.resolve(),abort(){},async commit(opts){
     assert.ok(opts.useReadyPrefix);assert.equal(task.settings.live.bitrateKbps,900);
     if(reject)throw Error('failed candidate');
   }})}),startSharedRelaySource(s,ch,opts){candidate=opts.settings;return {stop(){}};}
 });
 const apply=changes=>manager.applyLiveEncoding('p','scene','first',changes);
 const delta={bitrateKbps:1600,maxBitrateKbps:1600,bFrames:2,referenceFrames:3,keyframeSec:1,outputResolution:'854x480',fps:'25',audioBitrateKbps:192};
 for(const bad of [{delaySeconds:1},{bitrateKbps:-1},{channels:'mono'},{customOptions:'abc'},{bFrames:2,profile:'baseline'}])await assert.rejects(apply(bad));
 await assert.rejects(apply(delta),/failed candidate/);
 assert.equal(task.settings.live.bitrateKbps,900);assert.ok(!old.stopped);
 assert.equal(session.settings,settings);
 reject=false;
 const result=await apply(delta);
 assert.ok(old.stopped);
 assert.equal(session.outputs.size,2);
 assert.equal(session.expectedBitrateKbps,1600);
 assert.equal(session.targetFps,25);
 assert.equal(session.pipelineOriginalSettings.live.bFrames,2);
 assert.equal(result.program.pendingAudio.gainDb,6);
 assert.equal(session.settings.audio.gainDb,3);
 assert.equal(task.settings.audio.gainDb,undefined);
 assert.equal(task.settings.audio.tracks[0].bitrateKbps,192);
 assert.equal(task.settings.video.outputResolution,'854x480');
 assert.equal(task.settings.live.bFrames,2);
 assert.deepEqual(buildSharedRelayArgs(source,[channel],task.settings),buildSharedRelayArgs(source,[channel],session.pipelineOriginalSettings));
 await assert.rejects(apply(delta),{statusCode:409});
 const a=generate(initial()), b=generate(candidate);
 const norm=new MpegTsTimelineNormalizer();
 const first=norm.normalizeActive(a);
 const take=data=>{const gate=new MpegTsSwitchGate({warmupMs:360});gate.push(data);assert.ok(gate.ready);return norm.normalizeCandidate(gate.takeCleanBuffer(),{manual:true});};
 const stream=Buffer.concat([first,take(b),take(b),take(a)]);
 const out=execFileSync('ffmpeg',['-loglevel','error','-xerror','-f','mpegts','-i','pipe:0','-c','copy','-f','flv','pipe:1'],{input:stream,maxBuffer:16000000});
 const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_frames','-show_entries','frame=media_type,pict_type,width,best_effort_timestamp_time,pkt_size','-of','json','pipe:0'],{input:out,maxBuffer:4000000}));
 const frames=probe.frames.filter(f=>f.media_type==='video');
 const rotated=frames.filter(f=>f.width===854);
 const types=rotated.map(f=>f.pict_type).join('');
 assert.ok(types.includes('BB'));assert.equal(frames[0].width,640);assert.equal(frames.at(-1).width,640);
 const audio=probe.frames.filter(f=>f.media_type==='audio');
 const gap=xs=>Math.max(...xs.slice(1).map((f,i)=>Number(f.best_effort_timestamp_time)-Number(xs[i].best_effort_timestamp_time)));
 console.log('Video frames',frames.length,'B pattern',types.slice(0,25),'max gaps seconds',gap(frames),gap(audio));
 assert.ok(gap(frames)<0.18 && gap(audio)<0.18);
 for(const list of [frames,audio])assert.ok(list.every((f,i)=>!i || Number(f.best_effort_timestamp_time)>Number(list[i-1].best_effort_timestamp_time)));
});
test('NVENC with B frames and three references never silently reduces either value',()=>{
 const settings=initial();
 Object.assign(settings.live,{videoEncoder:'h264_nvenc',tune:'ll',preset:'p4',level:'auto',bFrames:2,referenceFrames:3});
 settings.video={outputResolution:'1920x1080',fps:'59.94'};
 const args=buildSharedRelayArgs(source,[channel],settings);
 for(const [key,v] of Object.entries({'-bf':'2','-refs':'3','-zerolatency':'0','-g':'120'}))assert.equal(args[args.indexOf(key)+1],v);
 settings.live.level='4.2';
 assert.throws(()=>buildSharedRelayArgs(source,[channel],settings),/Level 4.2/);
});
