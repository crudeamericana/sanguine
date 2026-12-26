// Trusted localhost preview adapter. No ambient profile, external browser or raw command API.
// The OS must additionally isolate network for the proof. Do not expose to agents/widgets directly.
const MAX_TEXT=8192,MAX_ACTIONS=32,TTL=120000;
export async function openPreview({chromium,executablePath,origin,paths,approved=false}={}){
 if(approved!==true)throw Error("browser permission required");
 const u=new URL(origin);
 if(u.protocol!=="http:"||u.hostname!=="127.0.0.1"||u.origin!==origin||!u.port||u.username||u.password)throw Error("only exact loopback preview origin");
 if(!Array.isArray(paths)||paths.length<1||paths.length>10||paths.some(p=>typeof p!=="string"||!/^\/[a-zA-Z0-9/_-]*$/.test(p))||new Set(paths).size!==paths.length)throw Error("invalid preview paths");
 const allowed=new Set(paths.map(p=>origin+p));
 let browser,ctx,page,closed=false,busy=false,steps=0,expires=Date.now()+TTL,timer;
 async function close(){if(closed)return;closed=true;clearTimeout(timer);try{await ctx?.close()}finally{await browser?.close()}}
 try{
  browser=await chromium.launch({executablePath,headless:true});
  ctx=await browser.newContext({acceptDownloads:false,serviceWorkers:"block"});
  await ctx.route("**/*",async r=>{
   const q=r.request();
   if(q.method()!=="GET"||!allowed.has(q.url()))return r.abort();
   // Fetch only this exact destination and never follow HTTP redirects.
   try {
    const response=await r.fetch({maxRedirects:0,timeout:5000});
    if(response.status()>=300&&response.status()<400)return r.abort();
    return r.fulfill({response});
   }catch{return r.abort()}

  });
  await ctx.routeWebSocket("**/*",ws=>ws.close({code:1008,reason:"Preview sockets disabled"}));
  page=await ctx.newPage();
  ctx.on("page",p=>{if(p!==page)p.close().catch(()=>{})});
  page.on("download",d=>d.cancel().catch(()=>{}));
  timer=setTimeout(()=>{close().catch(()=>{})},TTL);timer.unref?.();
 }catch(e){await close();throw e}
 async function run(action,{approved=false}={}){
  if(closed||Date.now()>=expires)throw Error("browser scope expired");
  if(busy||++steps>MAX_ACTIONS)throw Error("browser limit");
  if(!action||typeof action!=="object"||Array.isArray(action))throw Error("invalid action");
  busy=true;
  try{
   const keys=Object.keys(action).sort().join(",");
   if(action.kind==="navigate"&&keys==="kind,path"){
    if(approved!==true||typeof action.path!=="string"||!allowed.has(origin+action.path))throw Error("navigation denied");
    await page.goto(origin+action.path,{waitUntil:"domcontentloaded",timeout:5000});
   }else if(action.kind==="read"&&keys==="kind"){
    if(!allowed.has(page.url()))throw Error("no approved page");
    return {text:await page.locator("body").evaluate(e=>e.innerText.slice(0,8192),undefined,{timeout:5000})};
   }else if(action.kind==="click-link"&&keys==="kind,name"){
    if(approved!==true||!allowed.has(page.url())||typeof action.name!=="string"||action.name.length<1||action.name.length>80)throw Error("click denied");
    const link=page.getByRole("link",{name:action.name,exact:true});
    if(await link.count()!==1)throw Error("ambiguous link");
    const href=await link.getAttribute("href",{timeout:5000});
    if(!href||!allowed.has(new URL(href,page.url()).href))throw Error("link denied");
    await link.click({timeout:5000});
    await page.waitForLoadState("domcontentloaded",{timeout:5000});
   }else throw Error("unsupported browser action");
   if(!allowed.has(page.url()))throw Error("unexpected page");
   return {path:new URL(page.url()).pathname};
  }finally{busy=false}
 }
 return Object.freeze({run,close});
}
