const fs=require('node:fs'),crypto=require('node:crypto'),path=require('node:path');
const pub="-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAhBIotfh9te9myq0f1/5crP4jL2aZoY/q1KTZSnKZd84=\n-----END PUBLIC KEY-----\n";
const license=path.join(process.env.STATE_DIRECTORY,'hero.lic');
function machine(){
 const uuid=fs.readFileSync(path.join(process.env.CREDENTIALS_DIRECTORY,'product_uuid'),'utf8').trim().toLowerCase();
 const id=fs.readFileSync('/etc/machine-id','utf8').trim();
 if(!uuid||!id)throw Error('设备标识不可用');
 return 'HS1-'+crypto.createHash('sha256').update('HeroStream/v1|'+uuid+'|'+id).digest('hex').toUpperCase();
}
function verify(token,device=machine(),now=Date.now()/1000){
 if(!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{86}$/.test(token))throw Error('授权格式错误');
 const [msg,sig]=token.split('.');
 const raw=Buffer.from(sig,'base64url');
 if(raw.toString('base64url')!==sig||!crypto.verify(null,Buffer.from(msg),pub,raw))throw Error('签名无效');
 const obj=JSON.parse(Buffer.from(msg,'base64url'));
 if(obj.product!=='HeroStream-1'||obj.device!==device)throw Error('授权与设备不匹配');
 if(!Number.isSafeInteger(obj.exp)||obj.issued>now+300||(obj.exp&&now>=obj.exp))throw Error('授权已过期或系统时间错误');
 return obj;
}
function status(){
 try{const x=verify(fs.readFileSync(license,'utf8').trim());return {active:true,exp:x.exp}}
 catch(e){return {active:false,message:e.code?'设备未激活':e.message}}
}
function activate(token){
 const x=verify(token);
 const tmp=license+'.'+crypto.randomUUID();
 fs.writeFileSync(tmp,token,{flag:'wx',mode:0o600});
 fs.renameSync(tmp,license);
 return {active:true,exp:x.exp};
}
function revision(){
 return crypto.createHash('sha256').update(fs.readFileSync(license)).digest('hex');
}
function clear(expected){
 if(!expected || revision()!==expected)throw Error('授权已变化，请刷新后重试');
 fs.unlinkSync(license);
}
module.exports={machine,verify,status,activate,revision,clear};
