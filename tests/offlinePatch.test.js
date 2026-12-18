'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {createPatch,verify,listFiles}=require('../server/lib/offlinePatch');
const {install}=require('../tools/install');
const {createServer}=require('../server/index');
const {once}=require('node:events');
const {Readable}=require('node:stream');
function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'hup-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const file=f=>path.join(root,f);
 for(const d of ['app','server/lib','data','status','backups'])fs.mkdirSync(file(d),{recursive:true});
 const version='0.1.0';
 fs.writeFileSync(file('VERSION'),version);
 for(const f of ['app/index.html','app/app.js','app/styles.css','app/livePreview.js','server/index.js','server/lib/offlinePatch.js','server/lib/license.js','server/lib/auth.js'])fs.writeFileSync(file(f),'// initial');
 for(const f of ['state','auth'])fs.writeFileSync(file('data/'+f+'.json'),'{}');
 const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519');
 const key=file('patch.pub');
 fs.writeFileSync(key,publicKey.export({format:'pem',type:'spki'}));
 const dir=file('status'),events=[];
 const sign=(extra={})=>{
   const files=Object.fromEntries(listFiles(root).map(f=>[f,Buffer.from('// changed').toString('base64')]));
   const body=Buffer.from(JSON.stringify({from:version,version:'0.2.0',format:'HeroStream/Linux-x64/1',notes:'test',files:{...files,...extra}}));
   return Buffer.concat([crypto.sign(null,body,privateKey),body]);
 };
 const options={root,dir,key,archive:file('backups'),service:action=>events.push(action),health:v=>events.push(v)};
 const patch=createPatch({rootDir:root,version,key,dir,launch:async()=>events.push('launch')});
 return {root,file,dir,key,sign,events,options,patch,version};
}
test('signed upload, manual rollback retains current business data',async t=>{
 const {patch,sign,version,options,file,dir,key,root,events}=fixture(t);
 const blob=sign(), info=await patch.upload(Readable.from([blob]));
 const request={action:'install',confirm:true,currentVersion:version,target:info.id};
 await assert.rejects(patch.start({...request,target:'old'},()=>false),/变更/);
 await patch.start(request,()=>false);
 await install(options);
 assert.equal(patch.status().state,'success');
 assert.equal(fs.readFileSync(file('app/app.js'),'utf8'),'// changed');
 fs.writeFileSync(file('data/state.json'),'{"new":true}');
 const next=createPatch({rootDir:root,version:'0.2.0',dir,key,launch:async()=>{}});
 await next.start({action:'rollback',confirm:true,target:version,currentVersion:'0.2.0'},()=>false);
 await install(options);
 assert.equal(fs.readFileSync(file('app/app.js'),'utf8'),'// initial');
 assert.equal(fs.readFileSync(file('data/state.json'),'utf8'),'{"new":true}');
 assert.deepEqual(events,['launch','stop','start','0.2.0','stop','start',version]);
});
test('rejects changed signature, wrong version and unauthorized paths',async t=>{
 const {file,sign,version,key}=fixture(t);
 const blob=sign();blob[90]^=1;
 const pub=fs.readFileSync(key);
 assert.throws(()=>verify(blob,pub,version),/签名/);
 assert.throws(()=>verify(sign(),pub,'0.1.1'),/起始/);
 assert.throws(()=>verify(sign({'../state.json':'YQ=='}),pub,version),/文件/);
});
test('installer re-verifies uploaded package before stopping services',async t=>{
 const {patch,sign,version,options,file,events}=fixture(t);
 const {id}=await patch.upload(Readable.from([sign()]));
 await patch.start({action:'install',target:id,confirm:true,currentVersion:version},()=>false);
 fs.writeFileSync(file('data/offline.hup'),'damaged');
 await assert.rejects(install(options),/签名/);
 assert.deepEqual(events,['launch']);
});
test('health failure restores program and data',async t=>{
 const {patch,sign,version,options,file}=fixture(t);
 const {id}=await patch.upload(Readable.from([sign()]));
 await patch.start({action:'install',target:id,confirm:true,currentVersion:version},()=>false);
 await install({...options,health:v=>{
   if(v!==version){fs.writeFileSync(file('data/state.json'),'{"bad":true}');throw Error('simulated failed health')}
 }});
 assert.equal(patch.status().state,'rolled-back');
 assert.equal(fs.readFileSync(file('data/state.json'),'utf8'),'{}');
 assert.equal(fs.readFileSync(file('app/app.js'),'utf8'),'// initial');
});
test('admin API enforces confirmation, active-work lock and removes repository API',async t=>{
 const {patch,root,version,sign,events}=fixture(t);
 const manager={sessions:new Map([['p',{}]])};
 const state={};
 const gate=Promise.withResolvers(),entered=Promise.withResolvers();
 const previewManager={sessions:new Map([['card1',{}],['card2',{}]]),
  async stopAndWait(){entered.resolve();await gate.promise;return {ok:true}}};
 let role='viewer';
 const srv=createServer({rootDir:root,patch,licensing:{status:()=>({active:true})},manager,
   store:{getState:()=>state},previewManager,studio:{},mediaAssets:{},logManager:{},systemStatus:{},
   auth:{resolve:()=>({role})}});
 srv.listen(0,'127.0.0.1');await once(srv,'listening');
 t.after(()=>{srv.closeAllConnections();srv.close()});
 const send=(p,body)=>fetch('http://127.0.0.1:'+srv.address().port+'/api/'+p,{method:body?'POST':'GET',
  headers:{'content-type':Buffer.isBuffer(body)?'application/octet-stream':'application/json'},body:Buffer.isBuffer(body)?body:JSON.stringify(body)});
 assert.equal((await send('offline-patch/upload',sign())).status,403);
 role='admin';
 assert.equal((await send('system-update-check')).status,404);
 assert.equal((await send('system-update',{confirm:true})).status,404);
 const r=await send('offline-patch/upload',sign());
 assert.equal(r.status,200);
 const request={currentVersion:version,target:(await r.json()).id,action:'install'};
 assert.equal((await send('offline-patch/apply',request)).status,400);
 request.confirm=true;
 assert.equal((await send('offline-patch/apply',request)).status,409);
 manager.sessions.clear();
 for(const [field,job,reason] of [
  ['pipelines',{name:'明星一回放',status:'fallback'},'明星一回放'],
  ['rooms',{name:'PGM',status:'live'},'PGM'],
  ['recordingJobs',{status:'finalizing'},'录制']
 ]){
  state[field]=[job];
  const blocked=await send('offline-patch/apply',request);
  assert.equal(blocked.status,409);
  assert.ok((await blocked.json()).error.includes(reason));
  delete state[field];
 }
 assert.deepEqual(events,[]);
 const stopping=send('previews/card1/stop',{});
 await Promise.race([entered.promise,stopping.then(()=>assert.fail('preview stop did not start'))]);
 try {
   assert.equal((await send('offline-patch/apply',request)).status,202);
 } finally {gate.resolve()}
 assert.equal((await stopping).status,200);
 assert.equal((await send('previews',{})).status,503);
 assert.equal((await send('offline-patch/apply',request)).status,503);
 assert.deepEqual(events,['launch']);
});
