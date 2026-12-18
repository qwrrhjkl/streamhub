'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const {tmpdir} = require('node:os');
const {normalizeScene, effectiveSceneSettings} = require('../server/lib/studioModel');
const {ProcessManager} = require('../server/lib/processManager');
const {mergeSettings, buildSharedRelayArgs, buildDirectPreviewArgs} = require('../server/lib/ffmpegBuilder');
const {prepareSlideshowCache} = require('../server/lib/slideshowCache');

test('scene opacity survives save, alpha compositing, slideshow preparation and preview', async t => {
  const rootDir = fs.mkdtempSync(path.join(tmpdir(),'opacity-check-'));
  t.after(()=>fs.rmSync(rootDir,{recursive:true,force:true}));
  const ff = args=>execFileSync('ffmpeg',['-v','error',...args],{maxBuffer:5000000});
  const file = path.join(rootDir,'white.png');
  const translucent = path.join(rootDir,'half.png');
  const src = {sceneId:'s', type:'file', path:path.join(rootDir,'base.mp4')};
  for (const [p,alpha] of [[file,1],[translucent,0.5]]) {
    ff(['-f','lavfi','-i','color=white@'+alpha+':size=320x180,format=rgba','-frames:v','1',p]);
  }
  ff(['-f','lavfi','-i','color=black:size=320x180:rate=30','-f','lavfi','-i','anullsrc','-t','1','-c:v','libx264','-c:a','aac',src.path]);
  const layer={path:file,name:'white'};
  const mgr=Object.assign(Object.create(ProcessManager.prototype),{rootDir,mediaBinaries:{ffmpeg:'ffmpeg'},prepareSlideshow:prepareSlideshowCache});
  for(const kind of ['logo','single','multi','alpha']){
    const levels=[];
    for (const opacity of [0,50,100]){
      const data={name:'t',sourceType:'image',image:{id:'wm-12345678'},...(
        kind==='logo'||kind==='alpha'?{watermarks:[{path:kind==='alpha'?translucent:file,opacity}]}:
        {slideshow:{images:kind==='single'?[layer]:[layer,layer],intervalMs:500,opacity}})};
      const scene=normalizeScene({}, {}, JSON.parse(JSON.stringify(normalizeScene(data))));
      const settings=mergeSettings(effectiveSceneSettings({video:{fps:'30',outputResolution:'320x180'},live:{videoEncoder:'libx264',preset:'veryfast',tune:'zerolatency',bFrames:0}},scene));
      await mgr.prepareSceneSlides(settings,'shared-relay',src,{background:true});
      const args=buildSharedRelayArgs(src,[{outputUrl:'pipe:1'}],settings);
      const preview=buildDirectPreviewArgs(src,{sceneLayers:settings});
      for(const plan of [args,preview]){
        const last=plan.indexOf('-filter_complex')+1;
        assert.ok(last>0);
        const graph=plan.slice(0,last+1);
        graph[last]=graph[last].split(';[vout]')[0];
        const pix=ff([...graph,'-map','[vout]','-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','pipe:1']);
        const val=pix[Math.floor(pix.length/2)+30];
        assert.ok(Math.abs(val-255*opacity/100*(kind==='alpha'?0.5:1))<6,kind+' '+opacity+' '+val);
        if(plan===args) levels.push(val);
      }
    }
    console.log(kind,levels);
  }
});

test('long-lived remuxer follows the current rate even after several minutes',()=>{
 const mgr=Object.assign(Object.create(ProcessManager.prototype),{outputHistory:new Map(),historyMaxAgeMs:600000,historyStore:{append(){}}});
 const add=(time,frame,targetFps)=>mgr.recordOutputMetric('out',{relayTransport:true,processSessionId:'alive',encodingMode:'nvenc',targetFps,frame,timeSec:time,fps:60},time*1000);
 add(400,24000,60);
 add(401,24060,30);
 add(402,24090,30);
 assert.equal(mgr.outputHistory.get('out').at(-1).fps,30);
 add(403,24120,30);
 add(404,24180,59.94);
 add(405,24240,59.94);
 assert.equal(mgr.outputHistory.get('out').at(-1).fps,60);
});
