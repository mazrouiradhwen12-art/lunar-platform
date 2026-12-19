const OWNER = "mazrouiradhwen12-art";
const REPO = "lunar-platform";
const API = "https://api.github.com/repos/" + OWNER + "/" + REPO;
const REDIRECT_HOSTS = new Set(["api.github.com","github.com","release-assets.githubusercontent.com","objects.githubusercontent.com","github-production-release-asset-2e65be.s3.amazonaws.com"]);
function headers(env, accept = "application/vnd.github+json") {
  const h = new Headers({Accept:accept,"User-Agent":"Lunar-Worker","X-GitHub-Api-Version":"2022-11-28"});
  const token = env.GITHUB_READ_TOKEN || env.GITHUB_TOKEN;
  if (token) h.set("Authorization","Bearer "+token);
  return h;
}
async function ghJson(env,path) {
  if (!(env.GITHUB_READ_TOKEN || env.GITHUB_TOKEN)) throw Object.assign(new Error("Secret GITHUB_READ_TOKEN o GITHUB_TOKEN non configurato."),{status:503});
  const key = new Request("https://lunar-edge-cache.invalid/"+path);
  const cache = typeof caches!=="undefined" ? caches.default : null;
  if (cache) { const hit=await cache.match(key); if(hit) return hit.json(); }
  const response=await fetch(API+"/"+path,{headers:headers(env)});
  if(!response.ok) throw Object.assign(new Error(response.status===403?"GitHub rate limit o accesso negato.":"Release GitHub non disponibile."),{status:response.status});
  const data=await response.json();
  if(cache) await cache.put(key,Response.json(data,{headers:{"Cache-Control":"public, max-age=300"}}));
  return data;
}
function asset(release,name) { return (release.assets||[]).find(a=>a.name===name&&Number(a.id)>0)||null; }
function sha(a) { const d=String(a?.digest||"").replace(/^sha256:/i,"").toLowerCase(); return /^[a-f0-9]{64}$/.test(d)?d:""; }
async function upstream(env,a,request) {
  let url=new URL(API+"/releases/assets/"+Number(a.id));
  const method=request.method==="HEAD"?"HEAD":"GET", range=request.headers.get("Range");
  let h=headers(env,"application/octet-stream"); if(range) h.set("Range",range);
  let response=await fetch(url,{method,headers:h,redirect:"manual"});
  for(let n=0;[301,302,303,307,308].includes(response.status);n++) {
    if(n>=3) return new Response("Troppi redirect",{status:502});
    const location=response.headers.get("Location"); if(!location) return new Response("Redirect non valido",{status:502});
    url=new URL(location,url);
    if(url.protocol!=="https:"||!REDIRECT_HOSTS.has(url.hostname)) return new Response("Host non autorizzato",{status:502});
    h=new Headers({Accept:"application/octet-stream"}); if(range) h.set("Range",range);
    response=await fetch(url,{method,headers:h,redirect:"manual"});
  }
  return response;
}
async function sumsDigest(env,release,a) {
  const direct=sha(a); if(direct) return direct;
  const sums=asset(release,"SHA256SUMS"); if(!sums) return "";
  const response=await upstream(env,sums,new Request("https://lunar.invalid/"));
  if(!response.ok) return "";
  const body=await response.text(); if(body.length>256000) return "";
  const escaped=a.name.replace(/[.*+?^$|[\]\\]/g,"\\$&");
  return body.match(new RegExp("^([a-f0-9]{64})\\s+\\*?"+escaped+"$","im"))?.[1]||"";
}
function safeName(name) { return String(name||"download").replace(/[^A-Za-z0-9._ -]/g,"_").replace(/["\r\n]/g,"_"); }
async function stream(request,env,a,digest,ctx,image=false) {
  const range=request.headers.get("Range"), cache=typeof caches!=="undefined"?caches.default:null;
  const key=new Request(new URL("/__lunar_asset_cache__/"+a.id+"/"+digest,request.url));
  if(cache&&!range&&request.method==="GET") { const hit=await cache.match(key); if(hit) return hit; }
  const response=await upstream(env,a,request);
  if(response.status!==200&&response.status!==206) return new Response("Asset non disponibile",{status:response.status===404?404:502});
  const type=(response.headers.get("Content-Type")||a.content_type||"").split(";")[0].toLowerCase();
  if(image&&(!type.startsWith("image/")||Number(a.size)>10*1024*1024)) { await response.body?.cancel(); return new Response("Immagine non valida",{status:415}); }
  const out=new Headers({"Content-Type":image?type:"application/octet-stream","X-Content-Type-Options":"nosniff","Accept-Ranges":"bytes","Cache-Control":range?"private, no-store":"public, max-age=3600, s-maxage=86400, immutable"});
  for(const name of ["Content-Length","Content-Range","ETag","Last-Modified"]) { const v=response.headers.get(name); if(v) out.set(name,v); }
  if(!image) out.set("Content-Disposition","attachment; filename=\""+safeName(a.name)+"\"");
  const result=new Response(request.method==="HEAD"?null:response.body,{status:response.status,headers:out});
  if(cache&&ctx&&!range&&request.method==="GET"&&result.status===200) ctx.waitUntil(cache.put(key,result.clone()).catch(()=>{}));
  return result;
}
export async function lunarMetadata(request,env) {
  try {
    const release=await ghJson(env,"releases/latest"), origin=new URL(request.url).origin;
    const build=async(a,os)=>{ if(!a) return null; const digest=await sumsDigest(env,release,a); if(!/^[a-f0-9]{64}$/.test(digest)) return null; return {name:a.name,size:Number(a.size),sha256:digest,version:release.tag_name,url:origin+"/download/lunar/"+os+"?sha256="+digest}; };
    const windows=await build(asset(release,"Lunar-Setup.exe"),"windows");
    const rpmAsset=(release.assets||[]).find(a=>/\.rpm$/i.test(a.name||"")&&/x86_64\.rpm$/i.test(a.name||""));
    const rpm=await build(rpmAsset,"rpm");
    return Response.json({version:release.tag_name,publishedAt:release.published_at,windows,rpm},{headers:{"Cache-Control":"public, max-age=60, stale-while-revalidate=300"}});
  } catch(e) { return Response.json({error:e.message},{status:e.status||502}); }
}
export async function releaseDownload(request,env,ctx) {
  const u=new URL(request.url), method=request.method;
  if(method!=="GET"&&method!=="HEAD") return new Response("Method not allowed",{status:405});
  const lunar=u.pathname.match(/^\/download\/lunar\/(windows|rpm)$/);
  if(lunar) {
    const r=await ghJson(env,"releases/latest");
    const a=lunar[1]==="windows"?asset(r,"Lunar-Setup.exe"):(r.assets||[]).find(x=>/\.rpm$/i.test(x.name||"")&&/x86_64\.rpm$/i.test(x.name||""));
    if(!a) return new Response("Pacchetto non pubblicato",{status:404});
    const d=await sumsDigest(env,r,a); if(!d) return new Response("SHA-256 mancante",{status:503});
    if(u.searchParams.has("sha256")&&u.searchParams.get("sha256")!==d) return new Response("Checksum aggiornato",{status:409});
    return stream(request,env,a,d,ctx);
  }
  const app=u.pathname.match(/^\/download\/apps\/([a-z0-9-]+)\/(windows|rpm)$/);
  if(app) {
    const row=await env.DB.prepare("SELECT manifest_json FROM lunar_apps_v2 WHERE id=? AND status='published'").bind(app[1]).first();
    if(!row) return new Response("App non trovata",{status:404});
    const m=JSON.parse(row.manifest_json), p=app[2]==="windows"?m.packages.windows:m.packages.rpm;
    const available=app[2]==="windows"?m.compatibility.windows.available:(m.compatibility.fedora.available||m.compatibility.nobara.available);
    const releaseTag=p?.releaseTag||(()=>{try{return new URL(p?.releaseUrl||"").pathname.split("/")[5]||""}catch{return ""}})();
    if(!available||!releaseTag||!p?.fileName||!p?.sha256) return new Response("Pacchetto non disponibile",{status:404});
    if(u.searchParams.get("sha256")!==p.sha256) return new Response("Manifest aggiornato",{status:409});
    const r=await ghJson(env,"releases/tags/"+encodeURIComponent(releaseTag)), a=asset(r,p.fileName), d=a?await sumsDigest(env,r,a):"";
    if(!a||d!==p.sha256||Number(a.size)!==Number(p.size)||(p.assetId&&Number(a.id)!==Number(p.assetId))) return new Response("Asset non corrispondente al catalogo",{status:409});
    return stream(request,env,a,d,ctx);
  }
  const rel=u.pathname.match(/^\/download\/release\/([A-Za-z0-9._-]+)\/([^/]+)$/);
  if(rel) {
    const name=decodeURIComponent(rel[2]);
    if(!/^[A-Za-z0-9][A-Za-z0-9._+() -]{0,179}\.(exe|rpm)$/i.test(name)) return new Response("Asset non consentito",{status:400});
    const r=await ghJson(env,"releases/tags/"+encodeURIComponent(rel[1])), a=asset(r,name), d=a?await sumsDigest(env,r,a):"";
    if(!a||!d) return new Response("Asset o checksum non disponibile",{status:404});
    return stream(request,env,a,d,ctx);
  }
  const media=u.pathname.match(/^\/media\/([A-Za-z0-9._-]+)\/([^/]+)$/);
  if(media) {
    const name=decodeURIComponent(media[2]);
    if(!/^[A-Za-z0-9][A-Za-z0-9._-]{0,179}\.(png|jpe?g|webp|gif)$/i.test(name)) return new Response("Immagine non consentita",{status:400});
    const r=await ghJson(env,"releases/tags/"+encodeURIComponent(media[1])), a=asset(r,name);
    if(!a||Number(a.size)>10*1024*1024||!String(a.content_type||"").startsWith("image/")) return new Response("Immagine non valida",{status:415});
    return stream(request,env,a,sha(a)||"image",ctx,true);
  }
  return new Response("Not found",{status:404});
}
