const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store","access-control-allow-origin":"*","access-control-allow-headers":"authorization,content-type","access-control-allow-methods":"GET,POST,OPTIONS"}});
const auth=(r,e)=>{const h=r.headers.get("authorization")||"";return !!e.ADMIN_TOKEN&&h==="Bearer "+e.ADMIN_TOKEN};
const slug=s=>String(s||"").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,70);
export default {async fetch(request,env){
const u=new URL(request.url),p=u.pathname;
if(request.method==="OPTIONS")return new Response(null,{status:204,headers:{"access-control-allow-origin":"*","access-control-allow-headers":"authorization,content-type","access-control-allow-methods":"GET,POST,OPTIONS"}});
if(p==="/api/health")return json({ok:true,service:"lunar-catalog"});
if(p==="/api/catalog"&&request.method==="GET"){
try{const {results}=await env.DB.prepare("SELECT id,name,version,category,subtitle,description,icon,windows_url,rpm_url,windows_sha256,rpm_sha256,published,updated_at FROM apps WHERE published=1 ORDER BY name COLLATE NOCASE").all();return json({apps:results.map(x=>({id:x.id,name:x.name,version:x.version,category:x.category,subtitle:x.subtitle,description:x.description,icon:x.icon,published:!!x.published,platforms:{windows:x.windows_url?{url:x.windows_url,sha256:x.windows_sha256}:null,rpm:x.rpm_url?{url:x.rpm_url,sha256:x.rpm_sha256}:null},updatedAt:x.updated_at}))})}catch(e){return json({error:"Catalogo non inizializzato",detail:String(e)},503)}}
if(p==="/api/admin/session"&&request.method==="POST")return auth(request,env)?json({ok:true}):json({error:"Unauthorized"},401);
if(p==="/api/admin/apps"&&request.method==="POST"){
if(!auth(request,env))return json({error:"Unauthorized"},401);
let b;try{b=await request.json()}catch{return json({error:"JSON non valido"},400)}
if(!b.name||!b.version||!b.category||!b.description)return json({error:"Nome, versione, categoria e descrizione sono obbligatori"},400);
const id=slug(b.id||b.name);if(!id)return json({error:"ID non valido"},400);
for(const k of ["windowsUrl","rpmUrl"])if(b[k]){try{if(new URL(b[k]).protocol!=="https:")throw 0}catch{return json({error:"I download devono usare URL HTTPS validi"},400)}}
try{await env.DB.prepare(`INSERT INTO apps (id,name,version,category,subtitle,description,icon,windows_url,rpm_url,windows_sha256,rpm_sha256,published,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(id) DO UPDATE SET name=excluded.name,version=excluded.version,category=excluded.category,subtitle=excluded.subtitle,description=excluded.description,icon=excluded.icon,windows_url=excluded.windows_url,rpm_url=excluded.rpm_url,windows_sha256=excluded.windows_sha256,rpm_sha256=excluded.rpm_sha256,published=excluded.published,updated_at=CURRENT_TIMESTAMP`).bind(id,String(b.name).slice(0,100),String(b.version).slice(0,40),String(b.category).slice(0,60),String(b.subtitle||"").slice(0,140),String(b.description).slice(0,2000),String(b.icon||"").slice(0,500),b.windowsUrl||null,b.rpmUrl||null,String(b.windowsSha256||"").slice(0,64),String(b.rpmSha256||"").slice(0,64),b.published?1:0).run();return json({ok:true,id})}catch(e){return json({error:"Database error",detail:String(e)},500)}}
return json({error:"Not found"},404)
}};