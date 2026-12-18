'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {once}=require('node:events');
const {createServer}=require('../server/index');
const {createAuthManager}=require('../server/lib/auth');
async function fixture(t) {
 const rootDir=fs.mkdtempSync(path.join(os.tmpdir(),'streamhub-clear-'));
 const prior=process.env.STATE_DIRECTORY;
 process.env.STATE_DIRECTORY=rootDir;
 delete require.cache[require.resolve('../server/lib/license')];
 const file=require('../server/lib/license');
 if(prior==null)delete process.env.STATE_DIRECTORY;else process.env.STATE_DIRECTORY=prior;
 const license=path.join(rootDir,'hero.lic');
 fs.writeFileSync(license,'temporary-license');
 const events=[];
 const licensing={...file,status:()=>fs.existsSync(license)?{active:true,exp:0}:{active:false,message:'设备未激活'},machine:()=> 'test-device',
  verify(token){if(token!=='fixture')throw Error('invalid');return {exp:0}},
  activate(token){this.verify(token);fs.writeFileSync(license,token);return this.status()}};
 const room={id:'room',status:'live',publisher:{name:'capture'}};
 const fake={events,license,fail:false};
 const auth=createAuthManager({username:'admin',password:'temporary-fixture-4931',filePath:path.join(rootDir,'auth.json')});
 const store={list:n=>n==='rooms'?[room]:[],patch(n,id,patch){assert.equal(n,'rooms');Object.assign(room,patch)}};
 const manager={sessions:new Map([['p',{}]]),pendingPipelineRestarts:new Map([['pending',{}]]),
  async stopPipeline(id,options){assert.equal(options.waitForExit,true);assert.equal(options.mode,'discard');events.push('pipeline');this.sessions.delete(id)}};
 const previewManager={sessions:new Map([['v',{}]]),async stopAndWait(id){events.push('preview');this.sessions.delete(id)}};
 const studio={activeRecordings:new Map([['r',{}]]),async stopRecording(id){events.push('recording');this.activeRecordings.delete(id);if(fake.pause)await fake.pause.promise}};
 const server=createServer({rootDir,licensing,auth,manager,previewManager,studio,store,logManager:{},systemStatus:{},mediaAssets:{},githubUpdater:{},
   stopBrowsers:async()=>events.push('browser'),ingest:async action=>{events.push(action);if(fake.fail)throw Error('service failure')}});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 t.after(()=>{server.closeAllConnections();server.close();fs.rmSync(rootDir,{recursive:true,force:true})});
 async function request(route,body,cookie=''){
   const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/'+route,{
    method:body?'POST':'GET',headers:{cookie,'content-type':'application/json'},body:body?JSON.stringify(body):undefined});
   return {status:res.status,data:await res.text(),cookie:res.headers.get('set-cookie')?.split(';')[0]};
 }
 const login=()=>request('auth/login',{username:'admin',password:'temporary-fixture-4931'});
 const cookie=(await login()).cookie;
 assert.ok(cookie);
 return Object.assign(fake,{request,cookie,login,room,manager,revision:file.revision()});
}
test('only an administrator with explicit confirmation can clear the displayed license',async t=>{
 const {request,cookie,revision,events,license}=await fixture(t);
 assert.equal(JSON.parse((await request('license')).data).revision,undefined);
 assert.equal(JSON.parse((await request('license',null,cookie)).data).revision,revision);
 const body={confirm:true,revision};
 assert.equal((await request('license/clear',body)).status,403);
 assert.equal((await request('license/clear',{revision},cookie)).status,400);
 fs.writeFileSync(license,'replacement');
 assert.equal((await request('license/clear',body,cookie)).status,409);
 assert.deepEqual(events,[]);
 assert.equal(fs.readFileSync(license,'utf8'),'replacement');
});
test('clear waits for recording, blocks new work, ends sessions, allows activation and a fresh login',async t=>{
 const f=await fixture(t);
 const {request,cookie,revision,events,license,login}=f;
 f.pause=Promise.withResolvers();
 const clearing=request('license/clear',{confirm:true,revision},cookie);
 for(let i=0;!events.length&&i<50;i++)await new Promise(r=>setTimeout(r,10));
 assert.deepEqual(events,['recording']);
 assert.equal((await request('pipelines/p/start',{},cookie)).status,409);
 assert.equal((await request('license/clear',{confirm:true,revision},cookie)).status,409);
 f.pause.resolve();
 const result=await clearing;
 assert.equal(result.status,200,result.data);
 assert.equal(result.cookie,'streamhub_session=');
 assert.deepEqual(events,['recording','pipeline','preview','browser','stop']);
 assert.equal(f.manager.pendingPipelineRestarts.size,0);
 assert.equal(f.room.status,'idle');
 assert.equal(fs.existsSync(license),false);
 assert.equal((await login()).status,403);
 assert.equal((await request('rtmp/on_publish',{})).status,403);
 assert.equal((await request('license',{token:'fixture'})).status,200);
 assert.equal(events.at(-1),'start');
 assert.equal(JSON.parse((await request('auth/session',null,cookie)).data).authenticated,false);
 assert.equal((await login()).status,200);
});
test('failure stopping ingest leaves authorization intact and can be retried',async t=>{
 const f=await fixture(t);
 f.fail=true;
 const go=()=>f.request('license/clear',{confirm:true,revision:f.revision},f.cookie);
 assert.equal((await go()).status,500);
 assert.equal(fs.existsSync(f.license),true);
 f.fail=false;
 assert.equal((await go()).status,200);
 assert.equal(fs.existsSync(f.license),false);
});