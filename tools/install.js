'use strict';
const fs=require('node:fs'), path=require('node:path'), vm=require('node:vm');
const {execFileSync}=require('node:child_process');
const {verify,read,atomic,hasLive,listFiles}=require(require.main===module?'./offlinePatch':'../server/lib/offlinePatch');
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const ensure=(yes,msg)=>{if(!yes) throw Error(msg)};
const control=action=>execFileSync('/usr/bin/systemctl',[action,'streamhub.service'],{timeout:100000});
async function healthy(version) {
  let consecutive=0;
  for(let n=0;n<32;n++){
    await pause(450);
    try {
      const hit=async route=>(await fetch('http://127.0.0.1:18080/'+route,{signal:AbortSignal.timeout(1200)})).json();
      const h=await hit('api/health');
      ensure(h.ok && h.version===version && (await hit('api/license')).active,'健康检查未通过');
      if(++consecutive===3)return;
    } catch {consecutive=0}
  }
  throw Error('服务未通过启动检查');
}
async function install({root='/opt/StreamHub',dir='/var/lib/hero-patch',archive='/var/backups/streamhub',
    key=path.join(__dirname,'patch.pub'),service=control,health=healthy}={}) {
  const at=f=>path.join(root,f), data=f=>at('data/'+f);
  const status=path.join(dir,'status.json');
  const old=fs.existsSync(status)?JSON.parse(read(status,65536)):{};
  const request=data('offline-request.json');
  const job=JSON.parse(read(request,4096));
  fs.unlinkSync(request);
  ensure(/^[a-f0-9-]{36}$/.test(job.job) && Date.now()-job.created>=0 && Date.now()-job.created<60000,'无效或过期的升级请求');
  const current=read(at('VERSION'),128).toString().trim();
  const backup=path.join(archive,'hup-'+job.job);
  const set=(state,message,extra={})=>atomic(status,JSON.stringify({...old,job:job.job,state,message,
    updatedAt:new Date().toISOString(),...extra}),0o644);
  const snapshot=()=>Object.fromEntries(listFiles(root).map(f=>[f,read(at(f)).toString('base64')]));
  const loadState=()=>JSON.parse(read(data('state.json'),256*1024*1024));
  function put(files,version) {
    for(const [name,encoded] of Object.entries(files))atomic(at(name),Buffer.from(encoded,'base64'),0o644);
    for(const f of listFiles(root))if(!Object.hasOwn(files,f))fs.unlinkSync(at(f));
    atomic(at('VERSION'),version+'\n',0o644);
  }
  const restoreData=f=>{
    const dest=data(f), stat=fs.lstatSync(dest);
    ensure(stat.isFile(),'配置路径无效');
    const temp=dest+'.restore-'+job.job;
    const fd=fs.openSync(temp,'wx',0o600);
    try {
      fs.writeFileSync(fd,read(path.join(backup,f),256*1024*1024));
      fs.fchownSync(fd,stat.uid,stat.gid);
      fs.fchmodSync(fd,stat.mode&0o770);
    } finally {fs.closeSync(fd)}
    fs.renameSync(temp,dest);
  };
  let stopped=false,changed=false,original;
  set('running','正在核验补丁及运行任务');
  try {
    ensure(current===job.version && !hasLive(loadState()),'当前版本已改变或仍有活动任务');
    let target;
    if(job.action==='install'){
      target=verify(read(data('offline.hup')),read(key),current);
      ensure(target.id===job.target,'补丁已被替换');
    } else {
      ensure(job.action==='rollback' && old.previous && old.previous===job.target && old.installed===current &&
        /^[a-f0-9-]{36}$/.test(old.backup),'没有对应的回退版本');
      target=JSON.parse(read(path.join(archive,'hup-'+old.backup,'program.json'),64*1024*1024));
      ensure(target.version===job.target,'备份版本不匹配');
    }
    for(const [name,encoded] of Object.entries(target.files)) {
      if(name.endsWith('.js'))new vm.Script(Buffer.from(encoded,'base64').toString(),{filename:name});
    }
    for(const folder of [archive,root]) {
      const disk=fs.statfsSync(folder);
      ensure(disk.bavail*disk.bsize>256*1024*1024,'可用空间不足');
    }
    original={version:current,files:snapshot()};
    fs.mkdirSync(backup,{mode:0o700});
    atomic(path.join(backup,'program.json'),JSON.stringify(original));
    ensure(!hasLive(loadState()),'仍有活动任务');
    set('running','正在备份数据并安装应用');
    await service('stop');
    stopped=true;
    ensure(!hasLive(loadState()),'仍有活动任务');
    for(const f of ['state.json','auth.json'])atomic(path.join(backup,f),read(data(f),256*1024*1024));
    changed=true;
    put(target.files,target.version);
    await service('start');
    await health(target.version);
    set('success',job.action==='install'?'升级完成，服务检查通过':'回退完成，服务检查通过',
      {previous:job.action==='install'?current:null,backup:job.job,installed:target.version,
       history:[{from:current,to:target.version,at:new Date().toISOString()},...(old.history||[])].slice(0,10)});
  } catch (error) {
    console.error(error.message);
    if(stopped){
      try {
        if(changed){
          await service('stop');
          put(original.files,current);
          for(const f of ['state.json','auth.json'])restoreData(f);
        }
        await service('start');
        await health(current);
        set('rolled-back','升级未完成，原版本已恢复');
        return;
      } catch(err) {
        console.error(err.message);
        set('failed','自动恢复未通过检查，请联系管理员');
        throw err;
      }
    }
    set('failed','升级前检查未通过，请确认补丁版本、磁盘及运行任务');
    throw error;
  }
}
if(require.main===module)install().catch(e=>{console.error(e.message);process.exitCode=1});
module.exports={install};
