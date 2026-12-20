const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const { findWatermark } = require('./watermarks');
const { normalizeScene, effectiveSceneSettings } = require('./studioModel');
const { mergeSettings } = require('./ffmpegBuilder');
const fail = message => { throw Object.assign(new Error(message), {statusCode:409}); };
const clean = dir => fs.rm(dir,{recursive:true,force:true},()=>{});
function validate(root, settings) {
  for (const item of [...settings.watermarks,...settings.slideshow.images]) {
    const file = findWatermark(root,item.id);
    if (!file || file.path !== item.path || item.browser || fs.realpathSync(file.path)!==file.path)
      fail('直播叠加仅支持素材库中的图片、文字和幻灯片');
    const c=item.crop || {};
    for (const k of ['left','right','top','bottom'])
      if (c[k]!=null && !(Number.isFinite(c[k]) && c[k]>=0 && c[k]<1)) fail('裁剪参数无效');
  }
  if(settings.slideshow.transitionMs && settings.slideshow.images.length>1) fail('直播叠加暂不支持淡入淡出');
}
function render(root, settings, dir, sync) {
  validate(root,settings);
  const input=JSON.stringify({watermarks:settings.watermarks,slideshow:settings.slideshow});
  const args=['-n','10','python3',path.join(__dirname,'renderLiveLayers.py'),dir];
  if(sync) return cp.execFileSync('nice',args,{input,timeout:8000});
  return new Promise((resolve,reject)=>{
    const child=cp.execFile('nice',args,{timeout:20000},err=>err?reject(new Error('图层生成失败，请检查图片及尺寸')):resolve());
    child.stdin.on('error',()=>{});
    child.stdin.end(input);
  });
}
function open(root, source, settings) {
  if(process.platform!=='linux' || !source.sceneId || source.type==='fallback' ||
     !fs.existsSync(path.join(root,'data','watermarks'))) return;
  const dir=fs.mkdtempSync(path.join(root,'data','live-layers-'));
  let current, timer, closed=false;
  const file=path.join(dir,'live.png');
  function publish(folder,index) {
    const tmp=file+'.next';
    fs.rmSync(tmp,{force:true});
    fs.linkSync(path.join(folder,index+'.png'),tmp);
    fs.renameSync(tmp,file);
  }
  function install(folder,slides,commit) {
    let i=0;
    if(current) fs.linkSync(file,file+'.old');
    try {
      publish(folder,0);
      commit?.();
    } catch(err) {
      if(current) fs.renameSync(file+'.old',file);
      throw err;
    }
    clearInterval(timer);
    if(current) { fs.unlinkSync(file+'.old'); clean(current); }
    current=folder;
    if(slides.images.length>1) timer=setInterval(()=>{
      try { publish(folder,++i%slides.images.length); }
      catch(err) { clearInterval(timer); console.error('幻灯片轮播失败',err.message); }
    },slides.intervalMs).unref();
  }
  function close(){ closed=true; clearInterval(timer); clean(dir); }
  try {
    const initial=fs.mkdtempSync(path.join(dir,'frames-'));
    render(root,settings,initial,true);
    install(initial,settings.slideshow);
  } catch(err) { close(); return; }
  return {close,settings:{...settings,watermarks:[{path:file,liveComposite:true,layout:{x:0,y:0,width:1920}}],slideshow:{images:[]}},
    async replace(next,check,commit) {
      const folder=fs.mkdtempSync(path.join(dir,'frames-'));
      try {
        await render(root,next,folder,false);
        if(closed) fail('任务已停止');
        check();
        install(folder,next.slideshow,commit);
      } catch(err) {clean(folder);throw err;}
    }};
}
async function update(manager,id,body) {
  const {pipelineId,switchedAt,watermarks,slideshow,updatedAt}=body;
  const s=manager.sessions.get(pipelineId);
  const channel=s?.pipelineProcess?.liveLayers;
  const getScene=()=>manager.store.list('scenes').find(x=>x.id===id);
  const old=getScene();
  function check(){
    if(!channel || !old || !switchedAt || manager.sessions.get(pipelineId)!==s ||
      s.status!=='running' || s.intentionalStop || s.transitioning || s.pipelineProcess?.liveLayers!==channel ||
      s.program?.sceneId!==id || s.program.switchedAt!==switchedAt || getScene()?.updatedAt!==updatedAt)
      fail('直播状态或场景已变化，请刷新后重试');
  }
  check();
  if(channel.busy) fail('正在同步，请稍候');
  if(!Array.isArray(watermarks)||!Array.isArray(slideshow?.images)) fail('缺少叠加内容');
  const state=manager.store.getState();
  const scene=normalizeScene({watermarks,slideshow},state,old);
  const task=state.pipelines.find(x=>x.id===pipelineId);
  const next=mergeSettings(effectiveSceneSettings(task.settings,scene));
  const patch={watermarks:scene.watermarks,slideshow:scene.slideshow,updatedAt:new Date().toISOString()};
  let saved;
  channel.busy=true;
  try {
    await channel.replace(next,check,()=>{
      saved=manager.store.patch('scenes',id,patch);
      for(const target of [s.settings,s.pipelineOriginalSource?.sceneId===id && s.pipelineOriginalSettings]){
        if(target) Object.assign(target,{watermarks:next.watermarks,slideshow:next.slideshow});
      }
    });
    return saved;
  } finally {channel.busy=false;}
}
module.exports={open,update};
