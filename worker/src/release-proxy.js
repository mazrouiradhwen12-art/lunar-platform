const OWNER="mazrouiradhwen12-art", REPO="lunar-platform";
const API="https://api.github.com/repos/"+OWNER+"/"+REPO;
const ALLOWED=new Set(["api.github.com","github.com","release-assets.githubusercontent.com","objects.githubusercontent.com","github-production-release-asset-2e65be.s3.amazonaws.com"]);
function ghHeaders(env,accept="application/vnd.github+json"){
  const h=new Headers({Accept:accept,"User-Agent":"Lunar-Worker","X-GitHub-Api-Version":"2022-11-28"});
  const token=env.GITHUB_READ_TOKEN||env.GITHUB_TOKEN;
  if(!token) throw Object.assign(new Error("Secret GitHub read token non configurato."),{status:503});
  h.set("Authorization","Bearer "+token); return h;
}
async function ghJson(env,path){
  const key=new Request("https://lunar-edge-cache.invalid/"+path), cache=typeof caches!=="undefined"?caches.default:null;
  if(cache){const hit=await cache.match(key);if(hit)return hit.json();}
  const r=await fetch(API+"/"+path,{headers:ghHeaders(env)});
  if(!r.ok)throw Object.assign(new Error(r.status===403?"GitHub rate limit raggiunto.":"Release GitHub non disponibile."),{status:r.status});
  const data=await r.json(); if(cache)await cache.put(key,Response.json(data,{headers:{"Cache-Control":"public,max-age=300"}})); return data;
}
function findAsset(release,name){return(release.assets||[]).find(a=>a.name===name&&Number(a.id)>0)||null;}
function digest(a){const d=String(a?.digest||"").replace(/^sha256:/i,"").toLowerCase();return/^[a-f0-9]{64}$/.test(d)?d:"";}
async function getDigest(env,release,a){
  const direct=digest(a);if(direct)return direct;
  const sums=findAsset(release,"SHA256SUMS");if(!sums)return "";
  const r=await upstream(env,sums,new Request("https://lunar.invalid/"));if(!r.ok)return "";
  const text=await r.text();if(text.length>256000)return "";
  const escaped=a.name.replace(/[.*+?^$|[\]\\]/g,"\\$&");
  return text.match(new RegExp("^([a-f0-9]{64})\\s+\\*?"+escaped+"$","im"))?.[1]||"";
}
async function upstream(env,a,request){
  let url=new URL(API+"/releases/assets/"+Number(a.id)), method=request.method==="HEAD"?"HEAD":"GET";
  const range=request.headers.get("Range");let h=ghHeaders(env,"application/octet-stream");if(range)h.set("Range",range);
  let r=await fetch(url,{method,headers:h,redirect:"manual"});
  for(let n=0;[301,302,303,307,308].includes(r.status);n++){
    if(n>=3)return new Response("Too many redirects",{status:502});
    const loc=r.headers.get("Location");if(!loc)return new Response("Invalid redirect",{status:502});
    url=new URL(loc,url);if(url.protocol!=="https:"||!ALLOWED.has(url.hostname))return new Response("Host not allowed",{status:502});
    h=new Headers({Accept:"application/octet-stream"});if(range)h.set("Range",range);
    r=await fetch(url,{method,headers:h,redirect:"manual"});
  }return r;
}
async function stream(request,env,a,d,ctx,image=false){
  const range=request.headers.get("Range"),cache=typeof caches!=="undefined"?caches.default:null;
  const key=new Request(new URL("/__lunar_asset_cache__/"+a.id+"/"+d,request.url));
  if(cache&&!range&&request.method==="GET"){const hit=await cache.match(key);if(hit)return hit;}
  const r=await upstream(env,a,request);if(r.status!==200&&r.status!==206)return new Response("Asset unavailable",{status:r.status===404?404:502});
  const type=(r.headers.get("Content-Type")||a.content_type||"").split(";")[0].toLowerCase();
  if(image&&(!type.startsWith("image/")||Number(a.size)>10*1024*1024)){await r.body?.cancel();return new Response("Invalid image",{status:415});}
  const h=new Headers({"Content-Type":image?type:"application/octet-stream","X-Content-Type-Options":"nosniff","Accept-Ranges":"bytes","Cache-Control":range?"private,no-store":"public,max-age=3600,s-maxage=86400,immutable"});
  for(const n of ["Content-Length","Content-Range","ETag","Last-Modified"]){const v=r.headers.get(n);if(v)h.set(n,v);}
  if(!image)h.set("Content-Disposition","attachment; filename=\""+String(a.name).replace(/[^A-Za-z0-9._ -]/g,"_")+"\"");
  const out=new Response(request.method==="HEAD"?null:r.body,{status:r.status,headers:h});
  if(cache&&ctx&&!range&&request.method==="GET"&&out.status===200)ctx.waitUntil(cache.put(key,out.clone()).catch(()=>{}));
  return out;
}
export async function lunarMetadata(request,env){
  try{const r=await ghJson(env,"releases/latest"),origin=new URL(request.url).origin;
    const make=async(a,os)=>{if(!a)return null;const sha=await getDigest(env,r,a);if(!sha)return null;return{name:a.name,size:Number(a.size),sha256:sha,version:r.tag_name,url:origin+"/download/lunar/"+os+"?sha256="+sha};};
    const win=await make(findAsset(r,"Lunar-Setup.exe"),"windows");
    const rpmAsset=(r.assets||[]).find(a=>/\.rpm$/i.test(a.name||"")&&/x86_64\.rpm$/i.test(a.name||""));
    return Response.json({version:r.tag_name,publishedAt:r.published_at,windows:win,rpm:await make(rpmAsset,"rpm")},{headers:{"Cache-Control":"public,max-age=60,stale-while-revalidate=300"}});
  }catch(e){return Response.json({error:e.message},{status:e.status||502});}
}
export async function releaseDownload(request,env,ctx){
  const u=new URL(request.url);if(!["GET","HEAD"].includes(request.method))return new Response("Method not allowed",{status:405});
  const lunar=u.pathname.match(/^\/download\/lunar\/(windows|rpm)$/);
  if(lunar){const r=await ghJson(env,"releases/latest");const a=lunar[1]==="windows"?findAsset(r,"Lunar-Setup.exe"):(r.assets||[]).find(x=>/\.rpm$/i.test(x.name||"")&&/x86_64\.rpm$/i.test(x.name||""));
    if(!a)return new Response("Package unavailable",{status:404});const d=await getDigest(env,r,a);if(!d)return new Response("SHA-256 unavailable",{status:503});
    if(u.searchParams.has("sha256")&&u.searchParams.get("sha256")!==d)return new Response("Checksum changed",{status:409});return stream(request,env,a,d,ctx);}
  const app=u.pathname.match(/^\/download\/apps\/([a-z0-9-]+)\/(windows|rpm)$/);
  if(app){const row=await env.DB.prepare("SELECT manifest_json FROM lunar_apps_v2 WHERE id=? AND status='published'").bind(app[1]).first();if(!row)return new Response("App not found",{status:404});
    const m=JSON.parse(row.manifest_json),p=app[2]==="windows"?m.packages.windows:m.packages.rpm;
    const available=app[2]==="windows"?m.compatibility.windows.available:(m.compatibility.fedora.available||m.compatibility.nobara.available);
    let tag=p?.releaseTag; if(!tag){try{const u=new URL(p?.releaseUrl||"");tag=u.pathname.split("/")[5]||"";}catch{}}
    if(!available||!tag||!p?.fileName||!p?.sha256||u.searchParams.get("sha256")!==p.sha256)return new Response("Package unavailable",{status:404});
    const r=await ghJson(env,"releases/tags/"+encodeURIComponent(tag)),a=findAsset(r,p.fileName),d=a?await getDigest(env,r,a):"";
    if(!a||d!==p.sha256||Number(a.size)!==Number(p.size))return new Response("Package metadata mismatch",{status:409});return stream(request,env,a,d,ctx);}
  const media=u.pathname.match(/^\/media\/([A-Za-z0-9._-]+)\/([^/]+)$/);
  if(media){const name=decodeURIComponent(media[2]);if(!/^[A-Za-z0-9][A-Za-z0-9._-]{0,179}\.(png|jpe?g|webp|gif)$/i.test(name))return new Response("Invalid image name",{status:400});
    const r=await ghJson(env,"releases/tags/"+encodeURIComponent(media[1])),a=findAsset(r,name);
    if(!a||Number(a.size)>10*1024*1024||!String(a.content_type||"").startsWith("image/"))return new Response("Invalid image",{status:415});
    return stream(request,env,a,digest(a)||"image",ctx,true);}
  return new Response("Not found",{status:404});
}
