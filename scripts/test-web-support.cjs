const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const ts=require("typescript");
const root=path.resolve(__dirname,"../app");
// Node 22 permissions restrict files and processes, not network sockets.
// Inject the only transport and fail even if product code catches a stray fetch.
assert.equal(process.permission.has("fs.write"), false);
assert.equal(process.permission.has("child"), false);
let unexpected = 0, finished = false;
function denied() { unexpected++; throw Error("unexpected transport or import"); }
globalThis.fetch = denied;
process.once("beforeExit", () => { if (!finished || unexpected) process.exitCode = 1; });
const cache={}, errors=[], observations=[];
let current;
const env={CORTEX_LEARNING_ENABLED:"true",CORTEX_DB:{prepare(sql){
  assert.match(sql,/INSERT INTO learning_candidates/);
  return {bind(){return {async run(){current.upserts++}}}};
}}};
const mocks={
  cloudflare:{getCloudflareContext:()=>({env})}, server:{NextResponse:Response},
  "request-auth":{authorizeChatRequest:async()=>({ok:true,userId:"fixture"})},
  "daily-question-quota":{reserveDailyQuestion:async()=>({status:"disabled"})},
  "ingestion-published-reader":{publishedArchiveEnv:e=>e},
  "retrieval-backend":{multilingualRetrievalFromEnv:()=>undefined,
    createQueryBackend:async()=>({vector:[1],vectorize:{query:async()=>({matches:[]})}})},
  "qa105-paid-answer":{}, "archive-evidence-index":{}
};
const engine=load("lib/cortex-standards-engine.ts");
mocks["cortex-standards-engine"]={
 isStandardsQuestion:(...args)=>current.path==="forced" ? false : engine.isStandardsQuestion(...args),
 answerStandardsQuestion:async()=>{ current.standard++;if(current.path==="archive")return {sufficient:true,answer:"Archive fixture.",checkedStandards:["TEST"]};return {sufficient:false,verifiedClaims:[],checkedStandards:[]}; }
};
const copy={de:"Der Test ist abgeschlossen.",en:"The sample is ready.",fa:"نمونه آماده است.",es:"La muestra está lista.",ar:"العينة جاهزة."};
async function fake(url,init){
 if(url !== "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:generateContent?key=fake" ||
    init?.method !== "POST") denied();
 const c=current,b=JSON.parse(init.body),prompt=b.contents[0].parts[0].text;
 let text=copy[c.lang],groundingMetadata,parts;
 if(c.follow){
  c.history=prompt.includes("[response provenance: answered with public-web grounding]");
  c.unverified=prompt.includes("without verified internal or web evidence");
 }else if(prompt.includes("Return ONLY valid JSON:")){
  c.router++;
  if(c.routing==="503")return new Response("mock",{status:503});
  if(c.routing==="json")return Response.json({candidates:[{content:{parts:[{text:"{"}]}}]});
  if(c.routing==="locale")return Response.json({candidates:[{content:{parts:[{text:JSON.stringify({
    intent:"unknown", evidenceNeed:"web_current",questionLanguage:c.tag,preferredSourceLanguage:c.source
  })}]}}]});
  text=JSON.stringify({intent:c.path==="resolved"?"planning":["ordinary","direct"].includes(c.path)?"unknown":c.path==="internal"?"documentation":"standard",
    evidenceNeed:c.path==="ordinary"?"web_current":c.path==="direct"?"direct":c.path==="internal"?"internal":"standard",questionLanguage:c.lang});
 }else if(b.tools){
  c.search++;
  if(c.kind==="failure"&&c.search===1)return new Response("mock unavailable",{status:503});
  const g={webSearchQueries:["public sample"],groundingChunks:[{web:{uri:"https://example.org/public"}}]};
  const support={segment:{startIndex:0,endIndex:Buffer.byteLength(text),text},groundingChunkIndices:[0]};
  if(c.kind==="empty")groundingMetadata={};
  if(c.kind==="unlinked")groundingMetadata=g;
  if(!["missing","empty","unlinked"].includes(c.kind)){
    if(c.kind==="partial")text+=" Unsupported extra fact.";
    if(c.kind==="middle")support.segment.startIndex=1;
    if(c.kind==="utf16")support.segment.endIndex=text.length;
    if(c.kind==="badText")support.segment.text="other";
    if(c.kind==="badPart")support.segment.partIndex=1;
    if(c.kind==="badURI")g.groundingChunks[0].web.uri="https://user:pass@example.org";
    if(c.kind==="private")g.groundingChunks[0].web.uri="https://127.0.0.1/";
    if(c.kind==="unsafe")g.groundingChunks[0].web.uri="javascript:void(0)";
    if(c.kind==="mixed")support.groundingChunkIndices=[0,5];
    if(c.kind==="multiQuery")g.webSearchQueries.push("other");
    if(c.kind==="extraChunk")g.groundingChunks.push({web:{uri:"https://example.org/other"}});
    if(c.kind==="suffix")text+="\nWeb-based";
    if(["parts","fragment"].includes(c.kind)){
      parts=[{text},{text:" Zwei. 🧪"}];
      if(c.kind==="parts")g.second={segment:{partIndex:1,endIndex:Buffer.byteLength(parts[1].text),text:parts[1].text},groundingChunkIndices:[0]};
    }
    if(c.kind==="index")support.groundingChunkIndices=[2];
    if(c.kind==="range")support.segment.endIndex+=90;
    groundingMetadata={...g,groundingSupports:g.second?[support,g.second]:[support]};
  }
 }else c.direct++;
 return Response.json({candidates:[{content:{parts:parts || [{text}]},groundingMetadata}]});
};
function load(filename){
  if(cache[filename])return cache[filename];
  const src=fs.readFileSync(path.join(root,filename));

  const js=ts.transpileModule(src.toString(),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
  const exp=cache[filename]={};
  const get=id=>{
    if(id==="@opennextjs/cloudflare")return mocks.cloudflare;
    if(id==="next/server")return mocks.server;
    if(!/^\.{1,2}\//.test(id))denied();
    const key=path.basename(id,".ts");
    if(Object.hasOwn(mocks,key))return mocks[key];
    const next=path.posix.normalize(path.posix.join(path.posix.dirname(filename),id.replace(/\.ts$/,"")+".ts"));
    if(!/^lib\/[a-z0-9-]+\.ts$/.test(next))denied();
    return load(next);
  };
  new Function("exports","require","process","fetch","console",js)(exp,get,{env:{GEMINI_API_KEY:"fake"}},fake,
    {log(){},info(){},warn(){},error:(...a)=>errors.push(a.map(String).join(" ").slice(0,160))});
  return exp;
}
const router=load("lib/router.ts");
mocks.router={...router,routeQuestion:(...args)=>{
  if(current.routing==="forcedAbsent")throw Error("forced no-route diagnostic");
  return router.routeQuestion(...args);
}};
const {POST}=load("api/ask/route.ts");

async function post(question,history=[]){
 const req=new Request("https://fixture.invalid/api/ask",{method:"POST",body:JSON.stringify({question,history})});
 req.nextUrl=new URL(req.url);
 const res=await POST(req);return {status:res.status,...await res.json()};
}
async function run(path,kind,lang){
 const c=current={path,kind,lang,router:0,standard:0,search:0,direct:0,upserts:0};
 const out=await post("Describe the sample.");
 c.status=out.status;c.mode=out.mode;c.label=out.answer?.split("\n\n").at(-1);
 c.sources=out.sources?.length;
 c.follow=true;
 const follow=await post("Where did the answer come from?",[{role:"assistant",content:out.answer,mode:out.mode}]);
 assert.equal(follow.mode,"provenance_answer");
 assert.equal(typeof c.history,"boolean");
 assert.equal(c.router,1);assert.equal(c.standard,["ordinary","direct","internal"].includes(path)?0:1);
 assert.equal(c.status,200);
 if(path==="archive" || path==="direct"){
   assert.equal(c.mode,path==="archive"?"standards_verified":"gemini_direct");
   assert.equal(c.search+c.upserts,0);
 }else{
   const ok=["linked","parts","suffix","multiQuery","extraChunk"].includes(kind);
   assert.equal(c.search,1);
   assert.equal(c.history,ok);
   assert.equal(c.unverified,!ok);
   assert.equal(c.upserts,Number(ok&&!["multiQuery","extraChunk"].includes(kind)));
   assert.equal(c.direct,Number(path==="internal"&&kind==="failure"));
   if(ok){
     assert.equal(c.mode,["ordinary","resolved"].includes(path)?"gemini_web":"standards_web_fallback");
     assert.ok(out.answer.includes(copy[lang]));
     assert.equal(c.label,{de:"Quelle: Web-Recherche",en:"Source: Web research",es:"Fuente: búsqueda web",ar:"المصدر: بحث على الويب",fa:"منبع: جست‌وجوی وب"}[lang]);
   }else{
     assert.equal(c.mode,"gemini_direct_unverified");
     if(!c.direct){
       assert.ok(!out.answer.includes(copy[lang]));
       assert.ok(out.answer.startsWith({de:"Ich konnte",en:"I couldn't",es:"No pude",ar:"لم أتمكن",fa:"نتوانستم"}[lang]));
     }
   }
 }
 delete c.follow;
 observations.push(c);
}
async function checkLocales(){
 const questions={ar:"كيف يعمل",fa:"چگونه کار می‌کند",de:"Wie funktioniert das",es:"¿Cómo funciona",en:"How does it work"};
 const labels={ar:"المصدر: بحث على الويب",fa:"منبع: جست‌وجوی وب",de:"Quelle: Web-Recherche",es:"Fuente: búsqueda web",en:"Source: Web research"};
 const unavailable={ar:"لم أتمكن",fa:"نتوانستم",de:"Ich konnte",es:"No pude",en:"I couldn't"};
 function reset(lang,routing,kind,tag,source){
   current={lang,routing,kind,tag,source,router:0,standard:0,search:0,direct:0,upserts:0};
 }
 async function checkPost(q,lang,routing,kind,standard=false){
   reset(lang,routing,kind,42);
   const out=await post(q);
   assert.deepEqual([out.status,current.router,current.standard,current.search,current.direct],
     [200,routing==="forcedAbsent"?0:1,Number(standard),1,0]);
   if(kind==="linked"){
     assert.equal(out.mode,standard?"standards_web_fallback":"gemini_web");
     assert.equal(out.answer.split("\n\n").at(-1),labels[lang]);
   }else{
     assert.equal(out.mode,"gemini_direct_unverified");
     assert.ok(out.answer.startsWith(unavailable[lang]));
     assert.equal(current.upserts,0);
   }
 }
 for(const [lang,prefix] of Object.entries(questions)){
   for(const standard of [false,true]){
     const q=prefix+(standard?" EN 81-20":" web");
     for(const routing of ["503","json"]){
       reset(lang,routing);
       const r=await router.routeQuestion(q,[],fake);
       assert.deepEqual([current.router,r.intent,r.questionLanguage,r.preferredSourceLanguage],
         [2,standard?"standard":"general_technical",lang,lang]);
       await checkPost(q,lang,routing,routing==="503"?"linked":"unlinked",standard);
     }
   }
 }
 for(const [tag,source,want,preferred] of [
   ["AR-eg","pt-br","ar-EG","pt-BR"],["zh-hant-tw","de-AT","zh-Hant-TW","de-AT"],
   [42,{}, "ar","ar"],["bad_tag","fr-CA","ar","fr-CA"],[null,null,"ar","ar"],[undefined,[],"ar","ar"]
 ]){
   reset("ar","locale","linked",tag,source);
   const r=await router.routeQuestion(questions.ar,[],fake);
   assert.deepEqual([current.router,r.questionLanguage,r.preferredSourceLanguage],[1,want,preferred]);
 }
 for(const tag of ["und","und-Latn","mul","zxx-US"]){
   for(const [q,want] of [["هل",null],[questions.fa,"fa"]]){
     reset("fa","locale","linked",tag,tag);
     const r=await router.routeQuestion(q,[],fake);
     assert.deepEqual([current.router,r.questionLanguage,r.preferredSourceLanguage],[1,want,want]);
   }
 }
 const {questionLocale}=load("lib/question-locale.ts");
 for(const q of ["هل","كيف چرا","Why wie", "كيف how","سلام","۱۲۳،؟","EN 81-20","HOW-42","wie_23","cable max","🧪","was"])
   assert.equal(questionLocale(q),null);
 assert.equal(questionLocale("What is the max cable length?"),"en");
 await checkPost("web ۱۲۳؟","en","503","unlinked");
 await checkPost(questions.ar+" web","ar","locale","linked");
 // Deliberately escaping the router is a diagnostic only.
 await checkPost(questions.ar+" web","ar","forcedAbsent","linked");
 await checkPost(questions.fa+" web","fa","forcedAbsent","unlinked");
 console.log("PASS: 20 fallback routes + POSTs, 14 normalized routes, unknowns, 2 extra POSTs and 2 forced no-route diagnostics");
}
(async()=>{
 await checkLocales();
 for(const route of ["standard","resolved","ordinary","forced"])
  for(const kind of ["missing","empty","unlinked","index","range","linked","failure"])await run(route,kind,"en");
 for(const lang of ["de","fa","es","ar"])for(const kind of ["missing","linked"])await run("standard",kind,lang);
 for(const kind of ["partial","middle","utf16","badText","badPart","badURI","private","unsafe","mixed","multiQuery","extraChunk","suffix","parts","fragment"])
   await run("standard",kind,"ar");
 await run("archive","control","en");
 await run("direct","control","en");
 await run("internal","failure","en");
 assert.equal(observations.length,53);
 assert.equal(unexpected,0);
 finished=true;
 console.log("PASS: 53 web support and provenance cases, including 7 forced diagnostics");
})().catch(e=>{console.error(e.stack,current,errors.slice(-2));process.exitCode=1});
