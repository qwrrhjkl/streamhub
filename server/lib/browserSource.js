'use strict';
const {saveWatermark,findWatermark}=require('./watermarks');
const fs=require('node:fs/promises');
const crypto=require('node:crypto');
const live=new Map();
const clamp=(n,max)=>Math.min(max,Math.max(0,Math.round(Number(n)||0)));
const {lookup}=require('node:dns').promises;
const {BlockList,isIP}=require('node:net');
const blocked=new BlockList();
for(const [addr,bits] of [['0.0.0.0',8],['127.0.0.0',8],['169.254.0.0',16],['100.100.100.200',32],['168.63.129.16',32],['224.0.0.0',3]])blocked.addSubnet(addr,bits);
blocked.addAddress('::1','ipv6');
blocked.addAddress('::','ipv6');
blocked.addSubnet('fe80::',10,'ipv6');
for(const list of Object.values(require('node:os').networkInterfaces())){
  for(const a of list)blocked.addAddress(a.address,a.family.toLowerCase());
}
async function allowed(url){
  try{
    const u=new URL(url);
    if(!['https:','http:','ws:','wss:'].includes(u.protocol)||u.username||u.password)return false;
    const host=u.hostname.replace(/^\[|\]$/g,'');
    const addresses=isIP(host)?[{address:host}]:await lookup(host,{all:true});
    return addresses.length>0 && addresses.every(({address})=>!blocked.check(address,isIP(address)===6?'ipv6':'ipv4'));
  }catch{return false}
}
const opening = new Set();
function open(root,config,asset){
  const pending = openBrowser(root,config,asset);
  opening.add(pending);
  return pending.finally(()=>opening.delete(pending));
}
async function openBrowser(root,config,asset){
  if(!await allowed(config.url)) throw Error('请输入可解析的 HTTP 或 HTTPS 网页地址，不能指向本机或保留地址');
  if(live.size>=6) throw Error('浏览器源数量达到上限');
  const {chromium}=require('playwright-core');
  const browser=await chromium.launch({chromiumSandbox:true,channel:process.platform==='win32'?'msedge':undefined,executablePath:process.env.STREAMHUB_CHROMIUM||undefined});
  try{
    const page=await browser.newPage({viewport:{width:config.width,height:config.height},serviceWorkers:'block',acceptDownloads:false});
    await page.context().route('**/*',async route=>await allowed(route.request().url())?route.continue():route.abort());
    await page.context().routeWebSocket('**/*',async ws=>{if(await allowed(ws.url()))ws.connectToServer();else ws.close()});
    page.on('popup',popup=>popup.close());
    await page.goto(config.url,{waitUntil:'domcontentloaded',timeout:15000});
    const snap=()=>page.screenshot({omitBackground:true,timeout:5000});
    const png=await snap();
    if(!asset)asset=saveWatermark(root,{name:'网页.png',mimeType:'image/png',data:'data:image/png;base64,'+png.toString('base64')});
    const entry={page,browser,active:false,time:Date.now()};
    live.set(asset.id,entry);
    const temp=asset.path+'.'+crypto.randomUUID();
    async function tick(){
      if(live.get(asset.id)!==entry)return;
      if(page.isClosed()||(!entry.active && Date.now()-entry.time>300000)){
        if(live.get(asset.id)===entry)live.delete(asset.id);
        await browser.close();
        return;
      }
      try{
        await fs.writeFile(temp,await snap());
        await fs.rename(temp,asset.path);
      }catch(e){entry.error=e.message}
      setTimeout(tick,1000/config.fps).unref();
    }
    void tick();
    return {...asset,browser:config,name:new URL(config.url).hostname,layout:{x:0,y:0,width:config.width}};
  }catch(e){await browser.close();throw e}
}
async function control(root,b){
  if(b.action==='create'){
    const config={url:new URL(b.url).href,width:clamp(b.width,1920)||800,height:Number(b.height||600),fps:clamp(b.fps,8)||5};
    if (!Number.isSafeInteger(config.height) || config.height < 32 || config.height > 16384 || config.height * config.width > 16777216) {
      throw Error('网页高度应为 32 到 16384 像素，总像素不能超过 16777216');
    }
    return open(root,config);
  }
  let entry=live.get(b.id);
  if(!entry && b.action==='connect'){
    const file=findWatermark(root,b.id);
    if(!file||file.mimeType!=='image/png')throw Error('网页素材不存在');
    const scene=require('node:fs').readFileSync(require('node:path').join(root,'data','state.json'),'utf8');
    const item=JSON.parse(scene).scenes.flatMap(s=>s.watermarks||[]).find(x=>x.id===b.id&&x.browser);
    if(item)await open(root,item.browser,{...file,id:b.id});
    entry=live.get(b.id);
  }
  if(!entry)throw Error('浏览器会话未连接，请重新载入');
  entry.time=Date.now();
  const p=entry.page;
  if(b.action==='click')await p.mouse.click(clamp(b.x,1920),clamp(b.y,p.viewportSize().height-1));
  if(b.action==='wheel')await p.mouse.wheel(0,Number(b.delta)||0);
  if(b.action==='text')await p.keyboard.insertText(String(b.text).slice(0,2048));
  if(b.action==='key'&&['Enter','Tab','Backspace','ArrowDown','ArrowUp','Escape'].includes(b.key))await p.keyboard.press(b.key);
  if(b.action==='reload')await p.reload({waitUntil:'domcontentloaded'});
  return {ok:true};
}
function activate(root,settings){
  for(const item of settings.watermarks||[])if(item.browser){
    control(root,{action:'connect',id:item.id}).then(()=>{live.get(item.id).active=true}).catch(e=>console.error('网页源启动失败',e.message));
  }
}
async function stopAll(){
  await Promise.allSettled([...opening]);
  const results = await Promise.allSettled([...live].map(async ([id,entry])=>{
    await entry.browser.close();
    if(live.get(id)===entry) live.delete(id);
  }));
  if(results.some(r=>r.status==='rejected'))throw Error('网页数据源未能停止');
}
module.exports={control,activate,live,stopAll};
