'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const limit = 32 * 1024 * 1024;
const fixed = ['app/index.html','app/app.js','app/styles.css','app/livePreview.js','server/index.js'];
const supported = f => fixed.includes(f) || (/^server\/lib\/[a-zA-Z][a-zA-Z0-9_-]*\.js$/.test(f) && f !== 'server/lib/githubUpdater.js');
function listFiles(root) {
  return fixed.concat(fs.readdirSync(path.join(root,'server/lib')).sort().map(f=>'server/lib/'+f).filter(supported));
}
function check(ok, message, statusCode=400) {
  if (!ok) throw Object.assign(new Error(message),{statusCode});
}
function verify(blob,key,current) {
  check(blob.length<=limit && blob.length>64 && crypto.verify(null,blob.subarray(64),key,blob.subarray(0,64)), '补丁签名无效或文件损坏');
  const pkg = JSON.parse(blob.subarray(64).toString('utf8'));
  check(pkg.format==='HeroStream/Linux-x64/1','不支持的应用补丁格式');
  check(pkg.from===current,'此补丁要求的起始版本与本机不符',409);
  const number = v=>typeof v==='string' && /^(\d{1,7})\.(\d{1,7})\.(\d{1,7})(?:\+[a-zA-Z0-9.-]{1,64})?$/.exec(v);
  const a = number(current), b = number(pkg.version);
  const i = a && b && [1,2,3].find(i=>Number(b[i])!==Number(a[i]));
  check(i && Number(b[i])>Number(a[i]), '补丁版本必须高于当前版本',409);
  check(typeof pkg.notes==='string' && pkg.notes.trim() && pkg.notes.length<=1500,'更新说明无效');
  const files = pkg.files;
  check(files && typeof files==='object' && !Array.isArray(files) &&
    [...fixed,'server/lib/offlinePatch.js','server/lib/license.js','server/lib/auth.js'].every(f=>Object.hasOwn(files,f)), '应用补丁不完整');
  for (const [f,bytes] of Object.entries(files)) {
    check(supported(f) && typeof bytes==='string' && bytes.length && Buffer.from(bytes,'base64').toString('base64')===bytes,'补丁包含不支持的文件');
  }
  const id = crypto.createHash('sha256').update(blob).digest('hex');
  return {id,from:current,version:pkg.version,notes:pkg.notes,files};
}
function atomic(file,data,mode=0o600) {
  const temp = file+'.'+crypto.randomUUID();
  fs.writeFileSync(temp,data,{mode,flag:'wx',flush:true});
  fs.renameSync(temp,file);
}
function read(file,max=limit) {
  const fd = fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
  try {
    const stat=fs.fstatSync(fd);
    check(stat.isFile() && stat.size<=max,'文件无效或过大',413);
    const buf=Buffer.alloc(stat.size);
    check(fs.readSync(fd,buf,0,stat.size,0)===stat.size,'文件读取不完整');
    return buf;
  } finally {fs.closeSync(fd)}
}
function liveBlocker(state) {
  const task = state.pipelines?.find(p=>['starting','running','draining','fallback','reconnecting'].includes(p.status));
  if (task) return '请先停止分发任务「'+(task.name || task.id)+'」';
  const room = state.rooms?.find(r=>r.status==='live');
  if (room) return '直播间「'+(room.name || room.id)+'」正在接流，请先停止上游推送';
  if (state.recordingJobs?.some(j=>['recording','finalizing'].includes(j.status))) return '录制尚未结束，请等待文件保存完成';
  return '';
}
function hasLive(state) { return Boolean(liveBlocker(state)); }
function createPatch({rootDir,version,dir='/var/lib/hero-patch',key='/usr/local/lib/hero-patch/patch.pub',
  launch=()=>promisify(execFile)('/usr/bin/systemctl',['start','--no-block','streamhub-update.service'],{timeout:5000})}) {
  const pkg = path.join(rootDir,'data','offline.hup');
  const job = path.join(rootDir,'data','offline-request.json');
  const statusFile = path.join(dir,'status.json');
  let pending = null, uploading = false;
  function status() {
    const saved = fs.existsSync(statusFile)?JSON.parse(read(statusFile,65536)):{state:'idle'};
    if (pending && saved.job!==pending.job && Date.now()-pending.created<30000) return {...pending,currentVersion:version};
    pending=null;
    return {...saved,currentVersion:version};
  }
  const busy = ()=>['queued','running'].includes(status().state);
  async function upload(req) {
    check(!uploading && !busy(),'正在处理其他补丁',409);
    uploading=true;
    try {
      const chunks=[];
      let n=0;
      for await(const part of req) {
        n+=part.length;
        check(n<=limit,'应用补丁不能超过 32 MB',413);
        chunks.push(part);
      }
      const blob=Buffer.concat(chunks);
      const {files,...info}=verify(blob,fs.readFileSync(key),version);
      atomic(pkg,blob);
      return info;
    } finally {uploading=false}
  }
  async function start(body,blocked) {
    check(body?.confirm===true && ['install','rollback'].includes(body.action),'请明确确认操作');
    check(!uploading && !busy(),'正在处理其他补丁',409);
    const reason=blocked();
    check(!reason,typeof reason==='string'?reason:'其他操作正在进行，请稍后重试',409);
    const target=body.action==='rollback'?status().previous:verify(read(pkg),fs.readFileSync(key),version).id;
    check(target && target===body.target && body.currentVersion===version,'补丁或版本已变更，请重新确认',409);
    const request={job:crypto.randomUUID(),action:body.action,target,version,created:Date.now()};
    atomic(job,JSON.stringify(request));
    pending={job:request.job,created:request.created,state:'queued',message:'正在启动升级服务'};
    try { const result=pending;await launch();return result }
    catch {pending=null;fs.rmSync(job,{force:true});check(false,'无法启动升级服务',503)}
  }
  return {status,upload,start,busy};
}
module.exports={verify,listFiles,createPatch,atomic,read,hasLive,liveBlocker};
