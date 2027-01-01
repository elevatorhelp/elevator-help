// Test-only, Node 22. Construct before isolation; only the synthetic document
// and this harness cross into the private browser namespace.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const {spawn, execFileSync} = require("node:child_process");
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const url = "https://native-search.invalid/";
const sha = data => crypto.createHash("sha256").update(data).digest("hex");

function construct() {
  const ts = require("typescript");
  const lock = JSON.parse(fs.readFileSync("package-lock.json")).packages;
  const modules = {};
  for (const [id, file] of Object.entries({
    react:"react/cjs/react", "react/jsx-runtime":"react/cjs/react-jsx-runtime",
    "react-dom":"react-dom/cjs/react-dom", "react-dom/client":"react-dom/cjs/react-dom-client",
    scheduler:"scheduler/cjs/scheduler"
  })) {
    const pkg = id.split("/")[0];
    const dir = path.dirname(require.resolve(pkg + "/package.json"));
    assert.equal(require(pkg + "/package.json").version, lock["node_modules/" + pkg].version);
    modules[id] = fs.readFileSync(path.join(path.dirname(dir), file+".production.js"), "utf8");
  }
  assert.equal(ts.version, lock["node_modules/typescript"].version);
  for (const id of ["page","native-search","conversation-context","safe-markdown","starter-actions","conversation-edit"]) {
    const name = id === "page" ? "app/page.tsx" : "app/lib/"+id+".ts";
    const source = fs.readFileSync(name,"utf8");
    const result = ts.transpileModule(source,{fileName:name,reportDiagnostics:true,compilerOptions:{
      target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX
    }});
    assert.equal(result.diagnostics.length,0);
    modules[id === "page" ? id : "./lib/"+id] = result.outputText;
  }
  const fixture = fs.readFileSync("app/lib/native-search.ts","utf8").split(String.fromCharCode(96))[1];
  assert.equal(sha(fixture+'    <a class="chip" href="LINK">LABEL</a>\n  </div>\n</div>\n'),
    "79f3a2df868b5f56c255baaac13171c855da48800a979cfb29c81f81d9d57989");
  const css = fs.readFileSync("app/globals.css","utf8");
  assert.doesNotMatch(css, /@import|url\s*\(|<\/style/i);
  const defs = Object.entries(modules).map(([id,js]) =>
    JSON.stringify(id)+":function(exports,require,process){"+js+"\n}").join(",\n");
  const code = "("+client.toString()+")({"+defs+"},"+JSON.stringify(fixture)+");";
  const csp = "default-src 'none'; script-src 'nonce-synthetic'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
  return '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+csp+
    '"><link rel="icon" href="data:,"><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+
    '</style><body><main id="root"></main><script nonce="synthetic">'+code.replace(/<\/script/gi,"<\\/script")+"</script>";
}

function client(modules, prefix) {
  const auth = {isLoaded:true,isSignedIn:true,userId:"fixture",sessionId:"A",getToken:async()=>"synthetic"};
  const cache = {"@clerk/nextjs":{useAuth:()=>auth, UserButton:()=>null,SignInButton:()=>null,SignUpButton:()=>null}};
  function require(id) {
    if (!Object.hasOwn(cache,id)) modules[id](cache[id]={},require,{env:{NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY:"fixture"}});
    return cache[id];
  }
  const React=require("react"), Page=require("page").default;
  const root=require("react-dom/client").createRoot(document.getElementById("root"));
  const render=()=>require("react-dom").flushSync(()=>root.render(React.createElement(Page)));
  const text=" پاسخ می\u200cرسد.\r\n\tالف\u200dب.\n";
  const label=i=>"نمونه\u200cها الف\u200dب "+i;
  const href=i=>"https://vertexaisearch.cloud.google.com/grounding-api-redirect/SYNTHETIC_"+i;
  const chip=i=>'    <a class="chip" href="'+href(i)+'">'+label(i)+'</a>\n';
  const widget=n=>prefix+Array.from({length:n},(_,i)=>chip(i)).join("")+"  </div>\n</div>\n";
  let violations=0, calls=0, late, signal, next;
  for (const event of ["securitypolicyviolation","error","unhandledrejection"])
    window.addEventListener(event,()=>violations++);
  const check=(ok,code)=>{if(!ok){violations++;throw Error(code)}};
  const wait=async (fn,code)=>{
    for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setTimeout(r,20))}
    throw Error(code);
  };
  window.fetch=async (target,init)=>{
    calls++;
    check(target==="/api/ask" && init.method==="POST" && init.headers["X-Search-Display"]==="native-pair-v1","transport");
    check(!init.body.includes("SYNTHETIC_")&&!init.body.includes("می\u200cرسد"),"history");
    const response=Response.json({answer:text,mode:"gemini_web",protocol:"native-pair-v1",widget:next,label:"Fixture source"});
    if(next==="late"){
      signal=init.signal;
      return new Promise(resolve=>{late=()=>resolve(Response.json({answer:text,mode:"gemini_web",
        protocol:"native-pair-v1",widget:widget(1),label:"Fixture source"}))});
    }
    return response;
  };
  async function submit(value){
    next=value;
    const field=document.querySelector(".composer textarea");
    check(field&&!field.disabled,"composer");
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(field,"Synthetic question");
    field.dispatchEvent(new Event("input",{bubbles:true}));
    await wait(()=>!field.form.querySelector(".sendButton").disabled,"input");
    const before=calls;
    field.form.requestSubmit();
    await wait(()=>calls===before+1,"submit");
  }
  window.verify=async(width,dark)=>{
    calls=0; late=signal=next=undefined; auth.sessionId="start-"+width;
    check(matchMedia("(prefers-color-scheme: light)").matches===!dark,"light media");
    check(innerWidth===width&&matchMedia("(prefers-color-scheme: dark)").matches===dark,"viewport/theme");
    render();
    const answer=()=>document.querySelector(".assistant .messageText");
    for(const n of [1,5]){
      await submit(widget(n));
      await wait(()=>answer()?.nextElementSibling?.shadowRoot?.querySelectorAll("a").length===n,"mount");
      const a=answer(),host=a.nextElementSibling,shadow=host.shadowRoot,box=shadow.querySelector(".container");
      const size=el=>el.getBoundingClientRect();
      check(!host.hidden&&a.checkVisibility({opacityProperty:true,visibilityProperty:true})&&size(a).height>0&&size(box).height>0&&a.textContent===text&&
        getComputedStyle(a).whiteSpace==="pre-wrap"&&a.previousElementSibling.textContent==="Fixture source","pair");
      check(size(box).width>0&&size(box).left>=-1&&size(box).right<=width+1&&
        document.documentElement.scrollWidth<=width+1,"overflow");
      check(getComputedStyle(box).backgroundColor===(dark?"rgb(31, 31, 31)":"rgb(250, 250, 250)"),"palette");
      const logos=[...shadow.querySelectorAll("svg")].filter(el=>size(el).width>0);
      check(logos.length===1&&logos[0].classList.contains(dark?"logo-dark":"logo-light")&&
        size(logos[0]).width===18&&size(logos[0]).height===18,"logo");
      const carousel=shadow.querySelector(".carousel");
      for(const [i,link] of [...shadow.querySelectorAll("a")].entries()){
        link.scrollIntoView({block:"nearest",inline:"nearest",behavior:"instant"});
        check(link.checkVisibility({opacityProperty:true,visibilityProperty:true})&&link.textContent===label(i)&&link.getAttribute("href")===href(i)&&size(link).width>0&&
          size(link).left>=size(carousel).left-1&&size(link).right<=size(carousel).right+1&&
          getComputedStyle(link).borderRadius==="16px","chip");
      }
    }
    for(const bad of [widget(1).replace("<svg",'<svg onload="window.injected=1"'),undefined]){
      await submit(bad);
      await wait(()=>document.querySelector(".chatError,.errorBox")&&!document.querySelector(".composer textarea").disabled,"reject");
      check(!answer()&&!document.body.innerText.includes(text.trim()),"unpaired");
    }
    await submit("late");await wait(()=>late,"pending");
    auth.sessionId="B";render();
    check(signal.aborted,"abort");late();
    await new Promise(r=>setTimeout(r,100));
    check(!answer()&&!document.querySelector(".messageRow")&&calls===5,"stale reply");
    check(!violations&&!window.injected&&!performance.getEntriesByType("resource").length,"unexpected activity");
    return "PASS";
  };
}


function driverDiagnostic(method, endpoint, status, value) {
  const phase = method === "POST" && endpoint === "/session" ? "create"
    : method === "POST" && /^\/session\/[^/]+\/execute\/async$/.test(endpoint) ? "execute"
    : method === "DELETE" && /^\/session\/[^/]+$/.test(endpoint) ? "cleanup"
    : method === "GET" && endpoint === "/status" ? "ready" : "unknown";
  const categories = ["session not created","invalid session id","invalid argument",
    "javascript error","script timeout","timeout","unsupported operation",
    "no such window","unknown command","unknown error"];
  const category = categories.find(c=>c===value?.error) ?? "unknown";
  const message = typeof value?.message === "string" ? value.message.slice(0,8192) : "";
  const flags = [
    ["sandbox",/no usable sandbox|failed to move to new namespace|sandbox initialization failed/i],
    ["binary",/cannot find chrome binary|no chrome binary at/i],
    ["library",/error while loading shared libraries|cannot open shared object file/i],
    ["profile",/user data directory is already in use|cannot create default profile directory/i],
    ["devtools",/DevToolsActivePort file doesn't exist|unable to discover open pages/i],
    ["crash",/chrome failed to start: crashed|tab crashed/i],
    ["exited",/chrome instance exited/i],
    ["unsupported",/only supports Chrome version|unsupported protocol version/i]
  ].filter(([,pattern])=>pattern.test(message)).map(([flag])=>flag).join(",") || "unknown";
  const http = Number.isInteger(status) && status >= 100 && status <= 599 ? status : "unknown";
  return "WebDriver phase="+phase+" http="+http+" category="+category+" signals="+flags;
}

async function driverRequest(method, endpoint, body) {
  const res=await fetch("http://127.0.0.1:9515"+endpoint,{
    method,headers:{"Content-Type":"application/json"},redirect:"error",
    signal:AbortSignal.timeout(10000),body:body===undefined?undefined:JSON.stringify(body)
  });
  if(!res.ok){
    const body=await res.json().catch(()=>null);
    const summary=driverDiagnostic(method,endpoint,res.status,body?.value);
    // Keep an earlier failure visible even if session cleanup also fails.
    if(method==="POST")console.error(summary);
    throw Error(summary);
  }
  return (await res.json()).value;
}

async function browser(dark, html) {
  const profile=fs.mkdtempSync("/tmp/browser-");
  const session=await driverRequest("POST","/session",{capabilities:{alwaysMatch:{
    browserName:"chrome",webSocketUrl:true,
    "goog:chromeOptions":{binary:"/opt/google/chrome/chrome",args:[
      "--headless=new","--user-data-dir="+profile,"--no-first-run","--disable-sync",
      "--disable-background-networking","--disable-component-update","--disable-extensions",
      ...(dark?["--force-dark-mode"]:[])
    ]}
  }}});
  const base="/session/"+session.sessionId;
  let ws;
  try {
    assert.equal(session.capabilities.browserVersion.split(".")[0],"159");
    const address=new URL(session.capabilities.webSocketUrl);
    assert.ok(address.protocol==="ws:"&&["localhost","127.0.0.1","[::1]"].includes(address.hostname));
    ws=new WebSocket(address);
    const pending=new Map();
    let seq=0, served=0, violations=0, fatal=false;
    function send(method,params){
      return new Promise((resolve,reject)=>{
        const id=++seq;
        const timer=setTimeout(()=>{pending.delete(id);reject(Error("BiDi timeout: "+method))},10000);
        pending.set(id,packet=>{
          clearTimeout(timer);
          if(packet.type==="success")resolve(packet.result);
          else reject(Error("BiDi command failed: "+method));
        });
        ws.send(JSON.stringify({id,method,params}));
      });
    }
    ws.onmessage=event=>{
      const packet=JSON.parse(event.data);
      if(packet.id!==undefined){
        pending.get(packet.id)?.(packet); pending.delete(packet.id); return;
      }
      if(packet.method!=="network.beforeRequestSent")return;
      const {isBlocked,request}=packet.params;
      if(!isBlocked){fatal=true;return}
      const args={request:request.request};
      if(request.method==="GET"&&request.url===url&&served===0){
        served++;
        send("network.provideResponse",{...args,statusCode:200,
          headers:[{name:"Content-Type",value:{type:"string",value:"text/html; charset=utf-8"}},
                   {name:"Cache-Control",value:{type:"string",value:"no-store"}}],
          body:{type:"base64",value:html.toString("base64")}
        }).catch(()=>{fatal=true});
      }else{
        violations++;
        send("network.failRequest",args).catch(()=>{fatal=true});
      }
    };
    await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error("BiDi startup timeout")),10000);
      ws.onopen=()=>{clearTimeout(timer);resolve()};
      ws.onerror=()=>{clearTimeout(timer);fatal=true;reject(Error("BiDi connection failed"))};
    });
    await send("session.subscribe",{events:["network.beforeRequestSent"]});
    await send("network.addIntercept",{phases:["beforeRequestSent"]});
    const {contexts}=await send("browsingContext.getTree",{maxDepth:0});
    assert.equal(contexts.length,1);
    const context=contexts[0].context;
    for(const width of [320,960]){
      await send("browsingContext.setViewport",{context,viewport:{width,height:900},devicePixelRatio:1});
      if(!served)await send("browsingContext.navigate",{context,url,wait:"complete"});
      assert.equal(served,1);
      const status=await driverRequest("POST",base+"/execute/async",{
        script:"const done=arguments[2]; window.verify(arguments[0],arguments[1]).then(done,e=>done(String(e.message).slice(0,40)))",
        args:[width,dark]
      });
      if(status!=="PASS")throw Error("fixture assertion: "+String(status).replace(/[^a-z /-]/gi,"").slice(0,40));
      assert.ok(!fatal&&!violations&&!pending.size&&ws.readyState===1,"unexpected browser activity");
      console.log("Verified",width,dark?"dark":"light");
    }
  } finally {
    ws?.close();
    await driverRequest("DELETE",base);
    fs.rmSync(profile,{recursive:true});
  }
}

async function isolated(){
  assert.notEqual(process.getuid(),0);
  assert.notEqual(fs.readlinkSync("/proc/self/ns/net"),process.argv[3]);
  assert.deepEqual(fs.readFileSync("/proc/net/dev","utf8").trimEnd().split("\n").slice(2).map(row=>row.split(":")[0].trim()),["lo"]);
  assert.deepEqual(Object.keys(os.networkInterfaces()),["lo"]);
  assert.ok(os.networkInterfaces().lo.every(i=>i.internal));
  assert.equal(fs.readFileSync("/proc/net/route","utf8").trim().split("\n").length,1);
  assert.equal(process.versions.node.split(".")[0],"22");
  for(const exe of ["/opt/google/chrome/chrome","/driver"]){
    const version=execFileSync(exe,["--version"],{timeout:5000,encoding:"utf8"});
    assert.match(version,/^(Google Chrome|ChromeDriver) 159\./);
    console.log(version.split(" ").find(v=>v.startsWith("159.")));
  }
  const html=fs.readFileSync("/fixture");
  assert.equal(sha(html),process.argv[4]);
  const driver=spawn("/driver",["--port=9515"],{stdio:"ignore"});
  const exit=new Promise((resolve,reject)=>{driver.once("exit",resolve);driver.once("error",reject)});
  try {
    let ready=false;
    for(let i=0;i<40&&!ready;i++){
      assert.equal(driver.exitCode,null);
      try {ready=(await driverRequest("GET","/status")).ready} catch {await delay(100)}
    }
    assert.ok(ready,"ChromeDriver unavailable");
    await browser(false,html);
    await browser(true,html);
  } finally {
    assert.ok(driver.kill("SIGTERM"));
    await exit;
  }
}

async function run(){
  if(process.argv[2]==="--isolated")return isolated();
  if(process.argv[2]==="--construct-only"){
    assert.ok(!process.env.GITHUB_ACTIONS);
    const html=construct();
    assert.equal(html,construct());
    new Function(html.split('<script nonce="synthetic">')[1].split("</script>")[0]);
    console.log("Construction only",sha(html));return;
  }
  if(!process.env.CI&&!process.env.GITHUB_ACTIONS&&process.env.NATIVE_SEARCH_BROWSER!=="1"){
    console.log("Browser case requires isolated Linux runner; local opt-in NATIVE_SEARCH_BROWSER=1");return;
  }
  assert.equal(process.platform,"linux");
  assert.notEqual(process.getuid(),0);
  const tool="/usr/bin/bwrap",chrome="/opt/google/chrome",driver="/usr/local/share/chromedriver-linux64/chromedriver";
  for(const exe of [tool,driver,chrome+"/chrome"]){
    fs.accessSync(exe,fs.constants.X_OK);
    assert.equal(fs.statSync(exe).mode & 0o6000,0,"privileged launcher denied");
  }
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"native-search-"));
  try {
    const html=construct();
    fs.writeFileSync(path.join(tmp,"fixture"),html,{flag:"wx",mode:0o600});
    const bind=(file,to=file)=>["--ro-bind",file,to];
    const args=["--unshare-user","--unshare-net","--unshare-pid","--unshare-ipc","--die-with-parent",
      ...bind("/usr"),"--symlink","usr/lib","/lib","--symlink","usr/lib64","/lib64","--symlink","usr/bin","/bin",
      ...bind(chrome),...bind(driver,"/driver"),...bind(process.execPath,"/node"),...bind(__filename,"/check.cjs"),
      ...bind(path.join(tmp,"fixture"),"/fixture"),...bind("/etc/fonts"),...bind("/etc/ld.so.cache"),
      ...bind("/etc/passwd"),...bind("/etc/nsswitch.conf"),...bind("/etc/alternatives"),
      "--proc","/proc","--dev","/dev","--tmpfs","/dev/shm","--tmpfs","/tmp","--chdir","/tmp",
      "/node","/check.cjs","--isolated",fs.readlinkSync("/proc/self/ns/net"),sha(html)];
    const child=spawn(tool,args,{stdio:["ignore","inherit","inherit"],env:{
      PATH:"/usr/bin:/bin",HOME:"/tmp",TMPDIR:"/tmp",LANG:"C.UTF-8"
    }});
    const timer=setTimeout(()=>child.kill("SIGKILL"),120000);
    try {
      const code=await new Promise((resolve,reject)=>{child.once("exit",resolve);child.once("error",reject)});
      assert.equal(code,0,"isolated browser did not complete");
    } finally {clearTimeout(timer)}
  } finally {fs.rmSync(tmp,{recursive:true})}
}
run().catch(e=>{console.error(e.message);process.exitCode=1});
