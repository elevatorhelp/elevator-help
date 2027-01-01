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
const runtime={GEMINI_API_KEY:"fake"};
let capture;
let current;
const env={CORTEX_LEARNING_ENABLED:"true",CORTEX_DB:{prepare(sql){
  assert.match(sql,/INSERT INTO learning_candidates/);
  return {bind(){return {async run(){current.upserts++}}}};
}}};
const mocks={
  cloudflare:{getCloudflareContext:()=>({env})}, server:{NextResponse:Response},
  "request-auth":{authorizeChatRequest:async()=>({ok:true,userId:current?.anonymous?null:"fixture"})},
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
 if(current?.helper)return helperTransport(url,init);
 if(capture && url==="https://elevator.help/api/ask"){
  capture.order.push("proxy");
  return capture.proxy();
 }
 if(url !== "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:generateContent?key=fake" ||
    init?.method !== "POST") denied();
 const c=current,b=JSON.parse(init.body),prompt=b.contents[0].parts[0].text;
 if(prompt.includes("WEB_PRIVATE_SENTINEL"))denied();
 let text=c.raw??copy[c.lang],groundingMetadata,parts;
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
  if(c.timing){
   c.started();
   await c.pending;
   c.timing.push("outcome");
  }
  if(c.kind==="failure"&&c.search===1)return new Response("mock unavailable",{status:503});
  const g={searchEntryPoint:{renderedContent:c.widget},webSearchQueries:Object.hasOwn(c,"queries")?c.queries:["Synthetic label"],groundingChunks:[{web:{uri:"https://example.org/public"}}]};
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
 }else {
  c.direct++;
  if(capture?.failure){
   capture.order.push("direct");
   return capture.failure();
  }
 }
 return Response.json({candidates:[{finishReason:c.reason||"STOP",content:{parts:parts || [{text}]},groundingMetadata}]});
};
function load(filename){
  if(cache[filename])return cache[filename];
  const src=fs.readFileSync(path.join(root,filename),"utf8")+(filename==="api/ask/route.ts"?"\nexport {validateWebSupport,callGeminiResult};":"");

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
  const record=(...args)=>capture?.logs.push(require("node:util").inspect(args,{depth:null}));
  const watch=(level,...args)=>{
    if(current?.timing&&args[0]==="Gemini request budget"){
     current.timing.push("budget");
     current.snapshot=args[1];
    }
    if(current?.helper)current.events.push([level,...args]);
    else if(level==="error"&&!capture)errors.push(args.map(String).join(" ").slice(0,160));
    else record(...args);
  };
  new Function("exports","require","process","fetch","console",js)(exp,get,{env:runtime},fake,
    {log:(...a)=>watch("log",...a),info:(...a)=>watch("info",...a),
     warn:(...a)=>watch("warn",...a),error:(...a)=>watch("error",...a)});
  return exp;
}
const router=load("lib/router.ts");
mocks.router={...router,routeQuestion:(...args)=>{
  if(current.routing==="forcedAbsent")throw Error("forced no-route diagnostic");
  return router.routeQuestion(...args);
}};
const {POST,validateWebSupport,callGeminiResult}=load("api/ask/route.ts");

async function post(question,history=[]){
 const req=new Request("https://fixture.invalid/api/ask",{method:"POST",headers:current.paired?{"x-search-display":"native-pair-v1",origin:current.foreign?"https://other.invalid":"https://fixture.invalid"}:{},body:JSON.stringify({question,history})});
 req.nextUrl=new URL(req.url);
 const res=await POST(req);current.private=res.headers.get("cache-control")==="private, no-store";return {status:res.status,...await res.json()};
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
   assert.deepEqual([c.search,c.history,c.unverified,c.upserts,c.direct],[0,false,true,0,Number(path==="internal")]);
   assert.equal(c.mode,"gemini_direct_unverified");
   if(path!=="internal")assert.equal(out.answer,unavailable[lang]);
 }
 delete c.follow;
 observations.push(c);
}
const unavailable={ar:"البحث على الويب غير متاح مؤقتًا.",fa:"جست‌وجوی وب موقتاً در دسترس نیست.",de:"Die Websuche ist vorübergehend nicht verfügbar.",es:"La búsqueda web no está disponible temporalmente.",en:"Web search is temporarily unavailable."};
function checkPairUI(widget){
 const src=fs.readFileSync(path.join(root,"page.tsx"),"utf8")+"\nexport {SearchPair};";
 const js=ts.transpileModule(src,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 const element=(type,props,key)=>({type,props,key});
 let visible=false,effect;
 const host={};
 const imports={
   "react/jsx-runtime":{jsx:element,jsxs:element},
   "@clerk/nextjs":{},
   react:{useRef:()=>({current:host}),useLayoutEffect:f=>{effect=f},
     useState:()=>[visible,v=>{visible=v}]},
   "./lib/native-search":load("lib/native-search.ts"),
   "./lib/conversation-context":load("lib/conversation-context.ts"),
   "./lib/conversation-edit":{},"./lib/starter-actions":{},"./lib/safe-markdown":{}
 };
 const exp={};
 new Function("exports","require","process","fetch",js)(exp,id=>imports[id]||denied(),{env:{}},denied);
 const message={text:"Native fixture.",label:"Separate label",widget};
 const render=()=>exp.SearchPair({message}).props.children;
 assert.equal(render()[1].props.hidden,true);
 host.attachShadow=()=>host.shadowRoot={replaceChildren(x){this.tree=x}};
 const cleanup=effect();
 const [pair,container]=render();
 assert.equal(container.props.hidden,false);
 assert.deepEqual(pair.props.children.map(n=>n.props.children),[message.label,message.text]);
 assert.ok(host.shadowRoot.tree);
 cleanup();assert.equal(host.shadowRoot.tree,undefined);
 visible=false;
 host.shadowRoot.replaceChildren=()=>{throw Error("mount failure")};
 render();effect();
 const failed=render();
 assert.equal(failed[1].props.hidden,true);
 assert.equal(JSON.stringify(failed).includes(message.text),false);
}

async function checkMessageIds(widget,protocol){
 const source=fs.readFileSync(path.join(root,"page.tsx"),"utf8");
 const js=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,
   module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 const element=(type,props,key)=>({type,props,key});
 let clock=100,cursor=0,slots=[],cleanup,session="A",release,signal;
 const requests=[];
 const hooks={
   useState(initial){
     const i=cursor++,state=slots;
     if(!(i in state))state[i]=initial;
     return [state[i],value=>{state[i]=typeof value==="function"?value(state[i]):value}];
   },
   useRef(initial){return slots[cursor++]??={current:initial}},
   useLayoutEffect(fn){cleanup??=fn()},useEffect(){}
 };
 const imports={
   "react/jsx-runtime":{jsx:element,jsxs:element},react:hooks,
   "@clerk/nextjs":{useAuth:()=>({isLoaded:true,isSignedIn:true,userId:"fixture",
     sessionId:session,getToken:async()=>"fixture"})},
   "./lib/native-search":load("lib/native-search.ts"),
   "./lib/conversation-context":load("lib/conversation-context.ts"),
   "./lib/conversation-edit":load("lib/conversation-edit.ts"),
   "./lib/starter-actions":load("lib/starter-actions.ts"),"./lib/safe-markdown":{}
 };
 const direct=()=>Response.json({answer:"Local answer.",mode:"gemini_direct"});
 const exp={};
 new Function("exports","require","process","fetch","Date",js)(exp,id=>imports[id]||denied(),
   {env:{NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY:"fixture"}},async(url,init)=>{
     if(url!=="/api/ask")denied();
     const body=JSON.parse(init.body);
     requests.push(body);
     if(body.question==="Pending"){
       signal=init.signal;
       return new Promise(resolve=>{release=()=>resolve(direct())});
     }
     return body.question==="Revised"
       ? Response.json({answer:"Web answer.",mode:"gemini_web",widget,protocol,label:"Web"})
       : direct();
   },class extends Date {static now(){return clock}});
 const home=()=>exp.default().type();
 function render(){cursor=0;const node=home();return node.type(node.props)}
 function find(node,name){
   if(Array.isArray(node))return node.flatMap(item=>find(item,name));
   if(!node?.props)return [];
   return [...(node.type===name||node.type?.name===name||node.props.className===name?[node]:[]),
     ...find(node.props.children,name)];
 }
 const box=()=>find(render(),"SendBox")[0].props;
 // Mount the actual SendBox with its own hook state, refs and post-render focus.
 let child=[],focus;
 const composer=(override={})=>{
   const node=find(render(),"SendBox")[0];
   const parent=slots,layout=hooks.useLayoutEffect,effects=[];
   slots=child;cursor=0;
   hooks.useLayoutEffect=fn=>effects.push(fn);
   const tree=node.type({...node.props,...override});
   slots=parent;hooks.useLayoutEffect=layout;
   for(const el of [...find(tree,"button"),...find(tree,"textarea")]){
     if(el.props.ref)el.props.ref.current={focus:()=>{focus=el.props["aria-label"]||el.props.children}};
   }
   for(const fn of effects)fn();
   return tree;
 };
 const get=(tree,name)=>find(tree,name)[0].props;
 const buttons=(tree,name)=>find(find(tree,name)[0],"button").map(n=>n.props);
 const textarea=()=>get(composer(),"textarea");
 const toggle=()=>get(composer(),"roundButton plusButton");
 const escape=()=>composer().props.onKeyDown({key:"Escape",preventDefault(){}});
 const {starterActions,textStarters}=imports["./lib/starter-actions"];
 assert.doesNotMatch(source,/type="file"|FileReader|\.files\?\.|localStorage|sessionStorage/);
 for(const lock of [{disabled:true},{loading:true}]){
   const tree=composer(lock);
   assert.ok(buttons(tree,"quickPrompts").every(b=>b.disabled));
   assert.ok(get(tree,"roundButton plusButton").disabled);
   assert.ok(buttons(tree,"starterMenu").every(b=>b.disabled));
 }
 const draft="Keep this\nsecond line";
 textarea().onChange({target:{value:draft}});
 assert.equal(textarea().onKeyDown,undefined);
 for(const [index,item] of [...starterActions,...textStarters].entries()){
   const select=()=>{
     if(index<4)return buttons(composer(),"quickPrompts")[index].onClick();
     toggle().onClick();
     assert.equal(toggle()["aria-expanded"],true);
     assert.equal(get(composer(),"starterMenu").hidden,false);
     buttons(composer(),"starterMenu")[index-4].onClick();
   };
   select();
   assert.equal(textarea().value,draft);
   assert.equal(focus,"Cancel");
   get(composer(),"composer").onSubmit({preventDefault(){}});
   if(index%2)escape();else buttons(composer(),"starterPanel")[0].onClick();
   assert.equal(textarea().value,draft);
   assert.equal(focus,"Question");
   select();
   buttons(composer(),"starterPanel")[1].onClick();
   assert.equal(textarea().value,item.initialQuestion);
   assert.equal(focus,"Question");
   assert.equal(find(composer(),"guidedNotice").length,index<4?0:1);
   textarea().onChange({target:{value:draft}});
 }
 toggle().onClick();escape();
 assert.equal(focus,"Text help for a photo or document");
 assert.equal(toggle()["aria-expanded"],false);
 assert.equal(textarea().value,draft);
 assert.equal(requests.length,0);
 const messages=()=>slots.find(Array.isArray);
 const ids=()=>messages().map(m=>m.id);
 const submit=text=>{box().onChange(text);return box().onSubmit()};
 await submit("First");
 clock=101; // Old assistant Date.now()+1 equals the next user's Date.now().
 await submit("Second");
 const original=ids();
 const edit=find(render(),"editMessageButton")[1].props.onClick;
 edit();
 find(render(),"messageEditor")[0].props.children[0].props.onChange({target:{value:"Revised"}});
 find(render(),"messageEditor")[0].props.onSubmit({preventDefault(){}});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(requests[2].question,"Revised");
 assert.deepEqual(requests[2].history.map(m=>m.content),["First","Local answer."],
   "editing second user turn must retain first pair; original IDs "+original.join(","));
 assert.equal(new Set(original).size,4);
 assert.deepEqual(ids().slice(0,3),original.slice(0,3));
 assert.ok(ids()[3]>original[3]);
 assert.equal(find(render(),"SearchPair").length,1);
 await submit("Next");
 assert.equal(new Set(ids()).size,6);
 assert.deepEqual(requests[3].history.at(-1),{role:"assistant",mode:"gemini_web"});
 const pending=submit("Pending");
 await Promise.resolve();
 assert.equal(find(render(),"editMessageButton").length,0);
 assert.equal(box().loading,true);
 assert.equal(toggle().disabled,true);
 const previous=home().key;
 cleanup();session="B";slots=[];cleanup=undefined;
 assert.notEqual(home().key,previous);
 assert.equal(signal.aborted,true);
 render();release();await pending;
 assert.deepEqual(messages(),[]);
 child=[];
 assert.equal(textarea().value,"");
 assert.equal(toggle()["aria-expanded"],false);
 toggle().onClick();
 buttons(composer(),"starterMenu")[0].onClick();
 assert.equal(textarea().value,textStarters[0].initialQuestion);
 const sent=requests.length;
 textarea().onChange({target:{value:"Fresh"}});
 get(composer(),"composer").onSubmit({preventDefault(){}});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(requests.length,sent+1);
 assert.equal(requests.at(-1).question,"Fresh");
 assert.deepEqual(Object.keys(requests.at(-1)).sort(),["history","question"]);
 child=[];
 assert.equal(box().compact,true);
 assert.equal(find(composer(),"quickPrompts").length,0);
 toggle().onClick();
 buttons(composer(),"starterMenu")[1].onClick();
 assert.equal(textarea().value,textStarters[1].initialQuestion);
 assert.equal(requests.length,sent+1);
 console.log("PASS: six draft-safe starters, cancel/Escape, focus, locks, one explicit Send and compact follow-up");
 assert.deepEqual(ids(),original.slice(0,2));
 assert.deepEqual(requests.at(-1).history,[]);
 console.log("PASS: fixed-clock IDs, edit prefix, WEB follow-up, pending and session reset");
}

async function checkSettlement(widget){
 const quota=mocks["daily-question-quota"],original=quota.reserveDailyQuestion;
 const outcomes=[];
 try{
  for(const kind of ["linked","refused","failure","old","direct"]){
   const deferred=kind!=="old"&&kind!=="direct";
   const c=current={path:kind==="direct"?"direct":"ordinary",kind,lang:"en",
    paired:kind!=="old",widget:kind==="refused"?widget+" ":widget,
    router:0,standard:0,search:0,direct:0,upserts:0,timing:[]};
   let resume,remaining=10;
   const started=new Promise(resolve=>{c.started=resolve});
   c.pending=new Promise(resolve=>{resume=resolve});
   quota.reserveDailyQuestion=async()=>{
    c.timing.push("reserve");
    return {status:"reserved",reservation:{limit:10,remaining:--remaining}};
   };
   quota.releaseDailyQuestion=async()=>{c.timing.push("release");remaining++};
   const result=post("Describe the sample.");
   if(deferred){
    await Promise.race([started,result.then(()=>{throw Error("Expected deferred WEB request")})]);
    // Let pending settlement microtasks complete before the transport resolves.
    await new Promise(resolve=>setImmediate(resolve));
   }
   const during=c.timing.slice();
   resume();
   const out=await result;
   assert.equal(out.status,200);
   assert.equal(c.private,true);
   assert.equal(out.mode,kind==="linked"?"gemini_web":kind==="direct"?"gemini_direct":"gemini_direct_unverified");
   assert.equal(out.answer,["linked","direct"].includes(kind)?copy.en:"Web search is temporarily unavailable.");
   assert.deepEqual([c.router,c.search,c.direct,c.standard,c.upserts],[1,Number(deferred),Number(kind==="direct"),0,0]);
   const used=kind==="old"?1:2;
   assert.deepEqual(c.snapshot,{limit:5,used,remaining:5-used});
   assert.deepEqual(out.dailyQuestions,{limit:10,remaining:9});
   outcomes.push({kind,deferred,during,order:c.timing,remaining,reported:out.dailyQuestions.remaining});
   console.log("Settlement",kind,c.timing.join("/"),"balance",remaining,"reported",out.dailyQuestions.remaining);
  }
  for(const x of outcomes){
   if(x.deferred)assert.deepEqual(x.during,["reserve"],x.kind);
   assert.deepEqual(x.order,x.deferred?["reserve","outcome","budget"]:["reserve","budget"],x.kind);
   assert.equal(x.remaining,x.reported,x.kind);
  }
 }finally{
  quota.reserveDailyQuestion=original;
  delete quota.releaseDailyQuestion;
 }
}
async function checkPair(){
 const {nativeChips,mountSuggestions,protocol}=load("lib/native-search.ts");
 const template=fs.readFileSync(path.join(root,"lib/native-search.ts"),"utf8").split(String.fromCharCode(96))[1];
 const url="https://vertexaisearch.cloud.google.com/grounding-api-redirect/SYNTHETIC_123";
 const chip='    <a class="chip" href="'+url+'">Synthetic label</a>\n';
 const widget=(body=chip)=>template+body+"  </div>\n</div>\n";
 const good=widget();
 await checkSettlement(good);
 await checkMessageIds(good,protocol);
 assert.equal(require("node:crypto").createHash("sha256").update(widget('    <a class="chip" href="LINK">LABEL</a>\n')).digest("hex"),"79f3a2df868b5f56c255baaac13171c855da48800a979cfb29c81f81d9d57989");
 assert.equal(template.split("</style>")[0].slice(7).length,1900);
 assert.equal(nativeChips(widget(chip.repeat(5))).length,5);
 assert.equal(nativeChips(widget(chip.replace(url,"https://www.google.com/search?q=synthetic"))).length,1);
 const rejected=[undefined,null,{},widget(""),widget(chip.repeat(6)),good+" ",good.replace("<style>","<style>@import 'x';"),
   good.replace("flex","url(https://example.invalid)"),good.replace("<svg","<svg onload='x'"),good.replace("<path","<image"),
   good.replace("<a ","<a onclick='x' "),good.replace("Synthetic","&#60;"),good.replace("Synthetic","<script>"),
   good.replace("Synthetic","\u202e"),good.replace("Synthetic","\n"),good.replace(url,"javascript:alert(1)"),
   good.replace(url,url+"?target=evil"),good.replace(url,url+"%2f"),good.replace(".com/",".com.evil/"),
   good.replace(url,"https://www.google.com/search?q=x&next=y"),good.replace(url,url+"/../x")];
 for(const bad of rejected)assert.equal(nativeChips(bad),null);
 const nodes=[];
 function node(tag){
   const el={tag,children:[],append(...x){this.children.push(...x)},setAttribute(k,v){this[k]=v},sheet:tag==="style"};
   nodes.push(el);return el;
 }
 globalThis.document={createDocumentFragment:()=>node("fragment"),createElement:node,createElementNS:(ns,t)=>node(t)};
 const host={attachShadow:()=>({replaceChildren(x){this.tree=x}})};
 try{
   checkPairUI(good);
   nodes.length=0;
   assert.equal(mountSuggestions(host,good),true);
   assert.equal(nodes.find(n=>n.tag==="style").textContent,template.split("</style>")[0].slice(7));
   assert.equal(nodes.filter(n=>n.tag==="svg").length,2);
   assert.equal(nodes.filter(n=>n.tag==="path").length,8);
   assert.equal(nodes.filter(n=>n.tag==="circle").length,1);
   const a=nodes.find(n=>n.tag==="a");
   assert.deepEqual([a.href,a.textContent,a.className],[url,"Synthetic label","chip"]);
   const count=nodes.length;
   assert.equal(mountSuggestions(host,rejected[6]),false);
   assert.equal(nodes.length,count);
 }finally{delete globalThis.document}
 async function ask(opts={}){
   const c=current={path:"ordinary",lang:"en",router:0,search:0,direct:0,standard:0,upserts:0,
     kind:"linked",widget:good,paired:true,...opts};
   const out=await post("Describe the sample.");
   assert.equal(c.upserts,0);
   assert.equal(c.search,opts.blocked?0:1);
   assert.equal(c.direct,opts.expectedDirect??0);
   assert.equal(c.private,true);
   return out;
 }
 for(const lang of Object.keys(copy))for(const path of ["ordinary","standard","forced"]){
   const out=await ask({lang,path});
   assert.equal(out.answer,copy[lang]);
   assert.equal(out.widget,good);assert.equal(out.protocol,protocol);
   assert.equal(out.mode,path==="ordinary"?"gemini_web":"standards_web_fallback");
   assert.equal(out.label,load("lib/source-label.ts").webSourceLabel(lang));
 }
 const exact=" پاسخ می\u200cرسد.\r\n\tالف\u200dب.\n";
 const faLabel="نمونه\u200cها الف\u200dب";
 const faWidget=good.replace("Synthetic label",faLabel);
 const localized=await ask({raw:exact,widget:faWidget,queries:[faLabel],lang:"fa"});
 assert.equal(localized.answer,exact);assert.equal(localized.widget,faWidget);
 const two=widget(chip+chip.replace("Synthetic label","Second"));
 assert.equal((await ask({widget:two,queries:["Synthetic label","Second"]})).widget,two);
 for(const opts of [{queries:undefined},{queries:[]},{queries:["different"]},{queries:["Synthetic label","extra"]},
   {widget:two,queries:["Second","Synthetic label"]},{queries:[42]},{raw:"a\rb"},{raw:"a\u0000b"},{raw:"a\u202eb"},
   {raw:"a\u2066b"},{raw:"\tPRIMARY BEHAVIOR: leak\n"},{raw:"https://example.invalid\n"},
   {widget:good.replace("Synthetic","A\u202e"),queries:["A\u202e label"]},
   {path:"internal",widget:undefined}]){
   const out=await ask(opts);
   assert.equal(out.mode,"gemini_direct_unverified");
   assert.equal(out.widget,undefined);assert.equal(out.answer,unavailable.en);
 }
 const old=await ask({path:"internal",paired:false,blocked:true,expectedDirect:1});
 assert.equal(old.mode,"gemini_direct_unverified");assert.equal(old.answer,copy.en);
 console.log("PASS: exact multiline/joiners, ordered pair, 14 rejection controls, old-client direct once");
 for(const opt of [{blocked:true,foreign:true},{blocked:true,anonymous:true},{blocked:true,paired:false},
   {widget:undefined},{widget:rejected[8]},{kind:"partial"},{kind:"suffix"},{kind:"parts"},{kind:"failure"},
   {raw:"<b>unsafe</b>"},{raw:"\tIncomplete:\r\n"},{raw:"Incomplete:"},{reason:"MAX_TOKENS"}]){
   const out=await ask(opt);
   assert.equal(out.mode,"gemini_direct_unverified");
   assert.equal(out.widget,undefined);
   assert.equal(out.answer,unavailable.en);
 }
 console.log("PASS: native shape + 21 rejects, static DOM fidelity, 15 linked cases and 13 guarded responses");
}

async function checkContainment(){
 await assert.rejects(callGeminiResult("fixture","fake",true,denied),/WEB_DISPLAY_UNAVAILABLE/);
 const {historyItem}=load("lib/conversation-context.ts");
 for(const mode of ["gemini_web","standards_web_fallback"]){
   const old={role:"assistant",mode,text:"WEB_PRIVATE_SENTINEL",content:"WEB_PRIVATE_SENTINEL",references:["WEB_PRIVATE_SENTINEL"]};
   assert.deepEqual(historyItem(old),{role:"assistant",mode});
   current={lang:"en",path:"direct",router:0,direct:0,search:0,upserts:0};
   assert.equal((await post("Explain the sample.",[old])).mode,"gemini_direct");
   current.follow=true;
   assert.equal((await post("Where did the answer come from?",[old])).mode,"provenance_answer");
   assert.equal(current.history,true);
 }
 // Test the retained evidence validator directly, never enable a search.
 for(const kind of ["linked","parts","missing","empty","unlinked","index","range","partial","middle","utf16","badText","badPart","badURI","private","unsafe","mixed","suffix","fragment"]){
   current={lang:"ar",kind,search:0};
   const sample=await fake("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:generateContent?key=fake",
     {method:"POST",body:JSON.stringify({contents:[{parts:[{text:"fixture"}]}],tools:[]})});
   const candidate=(await sample.json()).candidates[0];
   if(["linked","parts"].includes(kind))validateWebSupport(candidate);
   else assert.throws(()=>validateWebSupport(candidate));
 }
 await checkSession();
 console.log("PASS: transport interlock, history redaction, 18 isolated validator cases, session switch and late reply");
}

async function checkSession(){
 const src=fs.readFileSync(path.join(root,"page.tsx"),"utf8");
 const js=ts.transpileModule(src,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 const element=(type,props,key)=>({type,props,key});
 let auth={isLoaded:true,isSignedIn:true,userId:"one",sessionId:"session",getToken:async()=>"fixture"};
 let cleanup,submit,finish,signal;
 const writes=[];
 const imports={
   "react/jsx-runtime":{jsx:element,jsxs:element},
   "@clerk/nextjs":{useAuth:()=>auth},
   react:{useRef:current=>({current}),useLayoutEffect:f=>{cleanup=f()},useEffect(){},
     useState:x=>[x===""?"fixture":x,v=>writes.push(v)]},
   "./lib/native-search":load("lib/native-search.ts"),
   "./lib/conversation-context":load("lib/conversation-context.ts"),
   "./lib/conversation-edit":{},"./lib/starter-actions":{starterActions:[]},"./lib/safe-markdown":{}
 };
 const exp={};
 new Function("exports","require","process","fetch",js)(exp,id=>imports[id]||denied(),
   {env:{NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY:"fixture"}},(_,init)=>{
     signal=init.signal;
     return new Promise(resolve=>{finish=resolve});
   });
 const rootElement=exp.default();
 const render=()=>rootElement.type();
 const first=render();
 auth={...auth,sessionId:"other"};assert.notEqual(first.key,render().key);
 auth={...auth,sessionId:"session",userId:"two"};assert.notEqual(first.key,render().key);
 auth={...auth,isSignedIn:false};assert.equal(render().props.canAsk,false);
 function visit(node){
   if(Array.isArray(node))return node.forEach(visit);
   if(!node?.props)return;
   if(node.props.onSubmit)submit=node.props.onSubmit;
   visit(node.props.children);
 }
 visit(first.type(first.props));
 const request=submit();
 await Promise.resolve();
 cleanup();
 assert.equal(signal.aborted,true);
 const count=writes.length;
 finish(Response.json({answer:"late",mode:"gemini_direct"}));
 await request;
 assert.equal(writes.length,count);
}

async function checkLocales(){
 const questions={ar:"كيف يعمل",fa:"چگونه کار می‌کند",de:"Wie funktioniert das",es:"¿Cómo funciona",en:"How does it work"};
 function reset(lang,routing,kind,tag,source){
   current={lang,routing,kind,tag,source,router:0,standard:0,search:0,direct:0,upserts:0};
 }
 async function checkPost(q,lang,routing,kind,standard=false){
   reset(lang,routing,kind,42);
   const out=await post(q);
   assert.deepEqual([out.status,current.router,current.standard,current.search,current.direct],
     [200,routing==="forcedAbsent"?0:1,Number(standard),0,0]);
   assert.equal(out.mode,"gemini_direct_unverified");
   assert.equal(out.answer,unavailable[lang]);
   assert.equal(current.upserts,0);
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
async function checkPrivacy(){
 const quota=mocks["daily-question-quota"],auth=mocks["request-auth"],retrieve=load("lib/internal-retrieval.ts");
 const reserve=quota.reserveDailyQuestion,authorize=auth.authorizeChatRequest,original=retrieve.retrieveInternalEvidence;
 const mark="PRIVATE_FIXTURE_", leaks=[],results=[];
 async function exercise(name,options={}){
  const {proxy,failure,parse,internal,limit,qa,unauthorized}=options;
  const order=[],logs=[];
  capture={proxy,failure,order,logs};
  current={path:internal?"internal":"direct",lang:"en",router:0,direct:0,search:0};
  runtime.GEMINI_API_KEY=proxy||qa?undefined:"fake";
  if(qa)env.QA106_ISOLATED_BINDINGS="qa106-pr100-v2-only";
  auth.authorizeChatRequest=async()=>unauthorized?{ok:false,status:401,error:"Sign in."}:authorize();
  quota.reserveDailyQuestion=async()=>{
   order.push("reserve");
   return limit?{status:"limit_reached",limit:10}:{status:"reserved",reservation:{limit:10,remaining:9}};
  };
  quota.releaseDailyQuestion=async()=>{order.push("release");throw Error(mark+"release")};
  retrieve.retrieveInternalEvidence=async()=>{
   if(internal==="id")return [{id:mark+"id",text:"A synthetic excerpt."}];
   throw Error(mark+"retrieval");
  };
  const req=new Request("https://fixture.invalid/api/ask",{method:"POST",
    body:parse?mark+"invalid":JSON.stringify({question:"Describe the sample."})});
  req.nextUrl=new URL(req.url);
  if(parse==="throw")req.json=async()=>{throw new SyntaxError(mark+"parser")};
  const res=await POST(req),json=await res.json();
  if(JSON.stringify(json).includes(mark))leaks.push(name+" JSON");
  if(logs.some(x=>x.includes(mark)))leaks.push(name+" log");
  results.push({json,status:res.status,cache:res.headers.get("cache-control"),order,logs});
  delete env.QA106_ISOLATED_BINDINGS;
 }
 try{
  await exercise("provider",{failure:()=>Response.json({error:{message:mark+"message",status:mark+"status"}},{status:503})});
  await exercise("exception",{failure:()=>{throw Error(mark+"exception")}});
  await exercise("object",{failure:()=>{throw {detail:mark+"object"}}});
  await exercise("parse",{parse:true});
  await exercise("proxy",{proxy:()=>Response.json({error:mark+"proxy",extra:mark+"extra"},{status:502})});
  await exercise("envelope",{proxy:()=>Response.json({error:mark+"200",answer:"ignored"})});
  await exercise("retrieval",{internal:"throw"});
  await exercise("evidence",{internal:"id"});
  assert.deepEqual(leaks,[]);
  for(const [i,r] of results.slice(0,6).entries()){
   assert.equal(r.status,[500,500,500,500,502,502][i]);
   assert.deepEqual(Object.keys(r.json).sort(),["diagnosticCode","error"]);
   assert.equal(r.json.diagnosticCode,"ASK_FAILURE");
   assert.equal(r.cache,"private, no-store");
   assert.deepEqual(r.order,i===3?[]:["reserve",i<3?"direct":"proxy","release"]);
  }
  assert.ok(results[6].logs.some(x=>x.includes("Internal retrieval unavailable")));
  assert.ok(results[7].logs.some(x=>x.includes("evidenceCount: 1")));
  const proxy=(status,body)=>()=>Response.json(body,{status});
  const dailyQuestions={limit:10,remaining:0};
  const limited={mode:"gemini_web",error:mark+"quota",diagnosticCode:"DAILY_QUESTION_LIMIT_REACHED",dailyQuestions};
  await exercise("web error",{proxy:proxy(429,limited)});
  assert.equal(results.at(-1).status,429);
  assert.equal(results.at(-1).json.diagnosticCode,limited.diagnosticCode);
  assert.deepEqual(results.at(-1).json.dailyQuestions,dailyQuestions);
  for(const limit of [101,-1,1.5,"10",null]){
   await exercise("bad quota",{proxy:proxy(429,{...limited,dailyQuestions:{limit,remaining:0}})});
   assert.equal(results.at(-1).json.diagnosticCode,"ASK_FAILURE");
   assert.equal(results.at(-1).json.dailyQuestions,undefined);
  }
  await exercise("auth",{proxy:proxy(401,{error:mark+"auth",diagnosticCode:"DAILY_QUOTA_AUTH_REQUIRED"})});
  assert.equal(results.at(-1).json.diagnosticCode,"DAILY_QUOTA_AUTH_REQUIRED");
  assert.equal(results.at(-1).json.error,"Please sign in to use your daily question allowance.");
  await exercise("bad proxy",{proxy:()=>new Response(mark+"bad",{status:503})});
  assert.equal(results.at(-1).status,503);
  await exercise("rejected proxy",{proxy:()=>{throw Error(mark+"transport")}});
  assert.equal(results.at(-1).status,502);
  assert.deepEqual(results.at(-1).order,["reserve","proxy","release"]);
  await exercise("parser exception",{parse:"throw"});
  assert.equal(results.at(-1).json.diagnosticCode,"ASK_FAILURE");
  assert.deepEqual(results.at(-1).order,[]);
  await exercise("rate",{proxy:proxy(429,{error:mark+"rate",diagnosticCode:"ASK_RATE_LIMITED"})});
  assert.equal(results.at(-1).json.diagnosticCode,"ASK_RATE_LIMITED");
  await exercise("unknown",{proxy:proxy(401,{error:mark+"error",diagnosticCode:mark+"code"})});
  assert.equal(results.at(-1).json.diagnosticCode,"ASK_FAILURE");
  await exercise("success",{proxy:proxy(200,{answer:"OK",mode:"gemini_direct",sources:[],extra:mark+"unused",dailyQuestions})});
  assert.deepEqual(results.at(-1).json,{answer:"OK",mode:"gemini_direct",sources:[],dailyQuestions});
  const beforeMatrix=results.length;
  for(const mode of ["internal_evidence","standards_verified","planning_with_verified_standards",
    "clarification","provenance_answer","gemini_direct","gemini_direct_unverified"]){
   for(const counted of [false,true]){
    const expected={answer:"Exact answer.\n",mode,sources:[],
     ...(mode==="standards_verified"?{standardsChecked:["TEST A","TEST B"]}:{}),
     ...(counted?{dailyQuestions:{limit:100,remaining:99}}:{})};
    await exercise(mode,{proxy:proxy(200,{standardsChecked:[mark+"irrelevant"],...expected,
     diagnosticProviderMessage:mark+"extra",sources:[mark+"source"]})});
    const result=results.at(-1);
    assert.equal(result.status,200);
    assert.equal(result.cache,"private, no-store");
    assert.deepEqual(result.json,expected);
   }
  }
  for(const mode of ["gemini_web","standards_web_fallback"]){
   await exercise("withheld",{proxy:proxy(200,{mode,answer:mark+"web",widget:mark+"widget"})});
   assert.equal(results.at(-1).status,200);
   assert.deepEqual(results.at(-1).json,{answer:load("lib/source-label.ts").webUnavailable("en"),
    mode:"gemini_direct_unverified",sources:[]});
  }
  const ordinary={answer:mark+"discard",mode:"gemini_direct"};
  for(const [status,body] of [
   [200,null],[200,[]],[200,{}],[200,{...ordinary,mode:"unknown"}],
   [200,{...ordinary,answer:" "}],[200,{...ordinary,answer:42}],
   [200,{...ordinary,error:mark+"explicit"}],[200,{...ordinary,mode:"gemini_web",error:""}],
   [200,{...ordinary,diagnosticCode:"ASK_RATE_LIMITED"}],[503,ordinary],
   [403,{...ordinary,mode:"standards_web_fallback"}],
   [429,{...ordinary,diagnosticCode:"DAILY_QUOTA_AUTH_REQUIRED"}],
   [401,{...limited}],[401,{...ordinary,diagnosticCode:"ASK_RATE_LIMITED"}]
  ]){
   await exercise("invalid envelope",{proxy:proxy(status,body)});
   const result=results.at(-1);
   assert.equal(result.status,status===200?502:status);
   assert.equal(result.cache,"private, no-store");
   assert.deepEqual(Object.keys(result.json).sort(),["diagnosticCode","error"]);
   assert.equal(result.json.diagnosticCode,"ASK_FAILURE");
  }
  for(const result of results.slice(beforeMatrix))assert.deepEqual(result.order,["reserve","proxy","release"]);
  assert.equal(results.length-beforeMatrix,30);
  await exercise("qa",{qa:true});
  assert.equal(results.at(-1).json.diagnosticCode,"QA106_ISOLATED_NO_MODEL");
  await exercise("limit",{limit:true});
  assert.equal(results.at(-1).status,429);
  assert.deepEqual(results.at(-1).order,["reserve"]);
  await exercise("signed out",{unauthorized:true});
  assert.equal(results.at(-1).status,401);
  assert.deepEqual(results.at(-1).order,[]);
  assert.deepEqual(leaks,[]);
  console.log("PASS ask error privacy",results.length);
 }finally{
  capture=undefined;runtime.GEMINI_API_KEY="fake";delete env.QA106_ISOLATED_BINDINGS;
  quota.reserveDailyQuestion=reserve;delete quota.releaseDailyQuestion;
  auth.authorizeChatRequest=authorize;retrieve.retrieveInternalEvidence=original;
 }
}
const marker="PRIVATE_HELPER_";
async function helperTransport(url,init){
 const c=current,body=JSON.parse(init.body);
 if(init.method!=="POST")return denied();
 if(url==="https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:batchEmbedContents"){
  c.calls.push("embed:"+body.requests.length);
  return new Response(marker+c.kind+"_upstream",{status:503});
 }
 if(url!=="https://generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:generateContent?key=fake")return denied();
 if(body.tools){c.calls.push("WEB");return new Response(null,{status:503})}
 const routing=body.contents[0].parts[0].text.includes("Return ONLY valid JSON:");
 c.calls.push(routing?"router":"direct");
 if(!routing&&c.failed)return new Response(null,{status:503});
 const text=routing?JSON.stringify(c.kind==="batch"?
  {intent:"standard",evidenceNeed:"standard",questionLanguage:"en"}:
  {intent:"documentation",evidenceNeed:"internal",questionLanguage:"en",controller:marker+"filter42"}):
  "Synthetic general response.";
 return Response.json({candidates:[{content:{parts:[{text}]}}]});
}

async function checkHelperPrivacy(){
 // Reload real Cortex, retrieval and embedding modules with only injected I/O.
 delete mocks["retrieval-backend"];delete mocks["cortex-standards-engine"];
 for(const name of Object.keys(cache))delete cache[name];
 mocks["archive-evidence-index"].searchArchiveEvidenceIndex=async()=>{
  current.calls.push("index");throw Error(marker+current.kind+"_index");
 };
 const quota=mocks["daily-question-quota"];
 quota.reserveDailyQuestion=async()=>{
  current.calls.push("reserve");return {status:"reserved",reservation:{limit:10,remaining:9}};
 };
 quota.releaseDailyQuestion=async()=>{current.calls.push("release")};
 env.MULTILINGUAL_RETRIEVAL_ENABLED="true";env.VECTORIZE_V2={query:denied};
 env.AI={async run(_,input){
  current.calls.push("legacy:"+input.text.length);
  return {data:input.text.map(()=>[1])};
 }};
 env.VECTORIZE={async query(_,options){
  const stage=options.filter?"filtered":"unfiltered";
  current.calls.push(stage);
  if(current.kind!=="batch"){
   if(!options.filter)return {matches:[]};
   current.filter=options.filter.controller;
  }
  throw Error(marker+current.kind+"_"+stage);
 }};
 const {POST:ask}=load("api/ask/route.ts");
 const seen=new Set(),leaked=new Set(),payloads=new Set();
 for(const kind of ["single","batch","failed"]){
  const batch=kind==="batch",failed=kind==="failed",c=current={helper:true,kind,failed,calls:[],events:[]};
  const req=new Request("https://fixture.invalid/api/ask",{method:"POST",
    headers:{"x-search-display":"native-pair-v1",origin:"https://fixture.invalid"},
    body:JSON.stringify({question:batch?"Describe ZX 410-22.":"Describe model X42."})});
  req.nextUrl=new URL(req.url);
  const res=await ask(req),out=await res.json();
  assert.equal(res.status,failed?500:200);
  assert.equal(res.headers.get("cache-control"),"private, no-store");
  assert.deepEqual(out,failed?
    {error:"The direct AI connection did not respond just now. Please send the same message once more.",diagnosticCode:"ASK_FAILURE"}:batch?
    {answer:"Web search is temporarily unavailable.",mode:"gemini_direct_unverified",sources:[],dailyQuestions:{limit:10,remaining:9}}:
    {answer:"Synthetic general response.",mode:"gemini_direct_unverified",sources:[],dailyQuestions:{limit:10,remaining:9}});
  const n=batch?2:1;
  assert.deepEqual(c.calls,["reserve","router","index","embed:"+n,"legacy:"+n,
    ...Array(n).fill(["filtered","unfiltered"]).flat(),"WEB",...(batch?[]:["direct"]),...(failed?["release"]:[])]);
  if(!batch)assert.equal(c.filter,marker+"filter42");
  const used=batch?3:4;
  assert.deepEqual(c.events.at(-1),["info","Gemini request budget",{limit:5,used,remaining:5-used}]);
  const vectorStages=batch?["Cortex standards metadata filter unavailable","Cortex standards unfiltered retrieval unavailable"]:
   ["Filtered internal retrieval attempt unavailable"];
  const stages=[
   ["warn",batch?"Cortex exact archive index unavailable":"Exact archive evidence lookup unavailable"],
   ["error",batch?"Multilingual batch query embedding unavailable; using legacy retrieval":
    "Multilingual query embedding unavailable; using legacy retrieval"],
   ...Array(n).fill(vectorStages).flat().map(x=>["warn",x])
  ];
  const diagnostics=c.events.filter(([level])=>level==="warn"||level==="error");
  if(failed)assert.deepEqual(diagnostics.splice(-2),[
   ["error","Gemini direct request failed",{httpStatus:503}],["error","Ask API failure"]]);
  assert.deepEqual(diagnostics.map(a=>a.slice(0,2)),stages);
  for(const event of c.events){
   const [level,stage]=event;
   if(diagnostics.includes(event)){
    seen.add(stage);if(event.length!==2)payloads.add(stage);
   }
   if(require("node:util").inspect(event,{depth:null}).includes(marker))leaked.add(stage);
  }
  console.log("Helper fallback contract",kind,c.calls.join("/"),"budget",used);
 }
 assert.equal(seen.size,7);
 console.log("Helper stages",seen.size,"markers",leaked.size,"extra payloads",payloads.size);
 assert.equal(leaked.size,0);
 assert.equal(payloads.size,0);
}
(async()=>{
 await checkPrivacy();
 await checkPair();
 await checkContainment();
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
 await checkHelperPrivacy();
 assert.equal(unexpected,0);
 finished=true;
 console.log("PASS: 53 containment and provenance paths, including 7 forced diagnostics");
})().catch(e=>{console.error(e.stack,current?.helper?current.calls:current,errors.slice(-2));process.exitCode=1});
