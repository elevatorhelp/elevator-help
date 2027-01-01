import assert from "node:assert/strict";
import test from "node:test";
import { readArchiveSnapshot } from "../app/lib/admin-archive-run-metrics.ts";

const checkedAt = "2026-12-30T10:45:03.692Z";
const stamp = Date.parse(checkedAt);
const start = "2026-12-30T10:45:00Z", end = "2026-12-30T10:45:03Z";
const repository = {full_name:"elevatorhelp/elevator-help"};
const done = {status:"completed",conclusion:"success"};
const run = {...done, id:42, run_number:6, run_attempt:1, head_sha:"a".repeat(40),
  head_branch:"main", repository, head_repository:repository, event:"schedule",
  workflow_id:357091951, path:".github/workflows/drive-ingestion.yml",
  created_at:start, run_started_at:start, updated_at:end};
const step = {...done, number:7, name:"Archive supervisor (scheduled, read-only)", started_at:start, completed_at:end};
const job = {...done, id:90, run_id:42, run_attempt:1, head_sha:run.head_sha,
  name:"ingest", started_at:start, completed_at:end, steps:[step]};
const fields = {checkedMs:stamp,total:10,complete:4,pending:6,missing:11,evidence:2,raw:4,map:5,
  readyEvidence:2,readyRaw:3,readyMap:1,work:1,percent:40};
const line = (changes={}) => "ARCHIVE_COUNTS_V1 "+Object.entries({...fields,...changes})
  .map(([k,v])=>k+"="+v).join(" ");
const companion = "ARCHIVE_SUPERVISOR "+JSON.stringify({status:"WORK_REQUIRED",total:10,complete:4,
  pending:6,missing:11,evidence:2,raw:4,map:5,ready:{evidence:2,raw:3,map:1},workRequired:true,percent:40,checkedAt});
const legacy = "Found 10 supported documents in configured Drive scope\nArchive backlog (all pending): evidence=2, raw=4, map=5\nIngestion phase preference: map; selected: raw";
async function read({log=line(), now=stamp+5000, runs=[run], jobs=[job], total=jobs.length}={}) {
  const calls=[];
  const result=await readArchiveSnapshot({workflow_runs:runs},{now,fetchImpl:async url=>{
    calls.push(url.split("/actions/")[1]);
    return calls.length===1 ? Response.json({total_count:total,jobs}) : new Response(log);
  }});
  assert.deepEqual(calls,["runs/42/attempts/1/jobs?per_page=100","jobs/90/logs"].slice(0,calls.length));
  return result;
}
async function unavailable(args) {
  const result=await read(args);
  assert.equal(result.state,"unavailable");
  assert.equal(result.metrics,null);
}

test("attempt-scoped snapshot inside the final second; separate from latest failed activity",async()=>{
  for(const other of ["",companion,"ARCHIVE_SUPERVISOR ***masked***"]){
    const log=other+"\r\n2026-12-30T10:45:03.8000000Z "+line()+"\r\n";
    const result=await read({log,runs:[{...run,id:45,conclusion:"failure"},run]});
    assert.equal(result.state,"verified");
    assert.equal(result.origin.job,90);
    assert.deepEqual(result.metrics.checkpoint,{checkedMs:stamp,complete:4,pending:6,missing:11,
      ready:{evidence:2,raw:3,map:1},work:true,percent:40});
    assert.equal(result.metrics.pendingOperations,11);
    assert.deepEqual(result.metrics.processed,{evidence:8,raw:6,map:5});
    for(const k of ["selectedPhase","attempted","failed","estimatedRemainingDays","newFiles"])
      assert.equal(result.metrics[k],null);
    assert.ok(!JSON.stringify(result).includes("ARCHIVE_"));
  }
});
test("no older success or different attempt, job, step or head",async()=>{
  for(const patch of [{workflow_id:1},{path:"other"},{head_sha:"short"},{run_attempt:null},
    {repository:{}},{head_repository:{}},{created_at:end.replace("03Z","04Z")}])
    await unavailable({runs:[{...run,...patch},run]});
  await unavailable({jobs:[job,job]});
  await unavailable({total:2});
  for(const patch of [{run_id:3},{run_attempt:2},{head_sha:"b".repeat(40)},{name:"other"},
    {steps:[]},{steps:[step,step]},{conclusion:"failure"},{completed_at:start}])
    await unavailable({jobs:[{...job,...patch}]});
  for(const patch of [{name:"other"},{number:8},{completed_at:start},{conclusion:"failure"},{status:"queued"}])
    await unavailable({jobs:[{...job,steps:[{...step,...patch}]}]});
});
test("time bounds and freshness",async()=>{
  await unavailable({now:stamp-1});
  await unavailable({log:line({checkedMs:Date.parse(end)+1000})});
  await unavailable({log:line({checkedMs:Date.parse(start)-1})});
  const cutoff=stamp+43_200_000;
  assert.equal((await read({now:cutoff-1})).state,"verified");
  const stale=await read({now:cutoff});
  assert.equal(stale.state,"stale");
  assert.equal(stale.metrics,null);
  assert.equal(stale.origin.number,6);
});
test("reject ambiguous, invalid, masked and oversize inputs",async()=>{
  for(const bad of ["",legacy,companion,line()+" extra",line()+"\n"+line(),
    line()+"\nARCHIVE_COUNTS_V1 ***",line()+"\nARCHIVE_COUNTS_V2 n=1",
    line().replace("total=10","total=010"),line().replace("work=1","work=***"),
    line()+"\n"+companion.replace("692Z","691Z"),line()+"\n"+companion.replace("true","false"),
    line()+"\n"+companion.replace("WORK_REQUIRED","STANDBY"),line()+"\n"+"x".repeat(2000000)])
    await unavailable({log:bad});
  for(const patch of [{missing:1000001},{map:7},{total:0},{pending:5},{complete:3},{raw:6},
    {readyEvidence:1,readyRaw:4},{readyMap:2},{map:0},{raw:2},{work:0},{percent:41},{work:2}])
    await unavailable({log:line(patch)});
});
test("reconciliation with no ready documents; manual inventory unavailable",async()=>{
  const empty={complete:10,pending:0,evidence:0,raw:0,map:0,readyEvidence:0,readyRaw:0,readyMap:0,percent:100};
  for(const [work,missing] of [[1,0],[1,11],[0,0]])
    assert.equal((await read({log:line({...empty,work,missing})})).metrics.checkpoint.work,!!work);
  await unavailable({log:line({...empty,work:0})});
  const runs=[{...run,event:"workflow_dispatch"}];
  await unavailable({runs,log:legacy});
  await unavailable({runs,log:legacy+"\n"+line()});
});

test("canonical provenance excludes manual folders and shards, never ambiguous successes", async()=>{
  const manual={...run,id:88,event:"workflow_dispatch"};
  const alternate=legacy.replace("10 supported","37 supported");
  for (const log of [alternate,alternate+"\n"+legacy]) {
    let calls=0;
    const result=await readArchiveSnapshot({workflow_runs:[manual]},{
      now:stamp+5000,fetchImpl:async()=>{calls++;return new Response(log);}
    });
    assert.equal(result.state,"unavailable");
    assert.equal(calls,0);
  }
  const selected=await read({runs:[manual,{...run,id:87,head_branch:"release/other"},run]});
  assert.equal(selected.state,"verified");
  assert.equal(selected.origin.run,42);
  assert.equal(selected.origin.attempt,1);
  for(const patch of [{event:undefined},{event:"unknown"},{event:4},{head_branch:undefined},
    {head_branch:null},{head_branch:"main "},{head_branch:"bad..branch"},{head_branch:""},
    {run_attempt:2}]){
    let calls=0;
    const result=await readArchiveSnapshot({workflow_runs:[{...run,...patch},run]},{
      now:stamp+5000,fetchImpl:async()=>{calls++;return Response.json({});}
    });
    assert.equal(result.state,"unavailable");
    assert.equal(calls,0);
  }
});

import ts from "typescript";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../app/api/admin/status/route.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {compilerOptions:{
  target:ts.ScriptTarget.ES2022, module:ts.ModuleKind.CommonJS
}});
const root = "https://api.github.com/repos/elevatorhelp/elevator-help";
const recent = root+"/actions/runs?per_page=40";
const dedicated = root+"/actions/workflows/drive-ingestion.yml/runs?per_page=10";
const pr = root+"/pulls/63";

async function admin({token="fixture-only",failure,which=dedicated,age=5000,authorized=true,denyJobs=false}={}) {
  const calls=[];
  const fetchMock=async (url,init)=>{
    calls.push({url,init});
    if(url===pr)return new Response(null,{status:403});
    if(url===recent||url===dedicated){
      if((url===which || which==="both") && failure)return failure();
      if(!new Headers(init.headers).has("Authorization"))return new Response(null,{status:403});
      return Response.json({workflow_runs:[{...run,name:"Live Archive sync (schedule)"}]});
    }
    if(url===root+"/actions/runs/42/attempts/1/jobs?per_page=100")
      return denyJobs ? new Response(null,{status:403}) : Response.json({total_count:1,jobs:[job]});
    if(url===root+"/actions/jobs/90/logs")return new Response(line());
    throw Error("unexpected request");
  };
  const modules={
    "next/server":{NextResponse:Response},
    "@opennextjs/cloudflare":{getCloudflareContext:()=>({env:{CORTEX_DB:{}}})},
    "../../../lib/admin-authorization":{authorizeAdminRequest:async()=>({ok:authorized,status:401})},
    "../../../lib/admin-cloudflare-analytics":{readEdgeTraffic:async()=>null},
    "../../../lib/admin-archive-inventory":{readPublishedEvidenceInventory:async()=>({indexedEvidenceFiles:7})},
    "../../../lib/admin-active-question-users":{readActiveQuestionUsers:async()=>3},
    "../../../lib/admin-archive-run-metrics":{readArchiveSnapshot:(input,opts)=>
      readArchiveSnapshot(input,{...opts,fetchImpl:fetchMock,now:stamp+age})}
  };
  const target={};
  new Function("exports","require","fetch","process",outputText)(
    target,id=>{assert.ok(Object.hasOwn(modules,id));return modules[id]},fetchMock,
    {env:{GITHUB_ACTIONS_READ_TOKEN:token}});
  const response=await target.GET(new Request("https://fixture.invalid/api/admin/status"));
  assert.equal(response.status,authorized?200:401);
  assert.match(response.headers.get("cache-control"),/private, no-store/);
  const data=await response.json();
  assert.doesNotMatch(JSON.stringify(data),/fixture-only|private-detail/);
  if(authorized){
    assert.equal(data.archiveInventory.indexedEvidenceFiles,7);
    assert.equal(data.activeQuestionUsers,3);
  }
  return {data,calls};
}

test("admin GET confines credentials, preserves strict snapshot and independent metrics",async()=>{
  const {data,calls}=await admin();
  assert.equal(data.recentRuns.length,1);
  assert.equal(data.archiveSnapshot.state,"verified");
  assert.equal(data.pr63.state,"unknown");
  assert.deepEqual(data.actions,{access:"configured",recent:"available",archive:"available"});
  assert.deepEqual(calls.map(c=>c.url),[recent,pr,dedicated,root+"/actions/runs/42/attempts/1/jobs?per_page=100",root+"/actions/jobs/90/logs"]);
  for(const {url,init} of calls){
    assert.equal(new Headers(init.headers).get("authorization"),url===pr?null:"Bearer fixture-only");
    assert.equal(init.cache,"no-store");
    if([recent,dedicated].includes(url))assert.equal(init.redirect,"manual");
  }
  assert.equal((await admin({authorized:false})).calls.length,0);
  assert.equal((await admin({age:43200000})).data.archiveSnapshot.state,"stale");
  const missing=await admin({token:""});
  assert.equal(missing.data.actions.access,"not configured (public only)");
  assert.ok(missing.calls.every(c=>!new Headers(c.init.headers).has("Authorization")));
  assert.equal(missing.data.archiveSnapshot.state,"unavailable");
  const partial=await admin({which:recent,failure:()=>new Response(null,{status:429})});
  assert.equal(partial.data.actions.recent,"rate-limited");
  assert.equal(partial.data.archiveSnapshot.state,"verified");
});

test("dedicated list errors stay bounded without retry or borrowing recent runs",async()=>{
  for(const [state,failure] of [
    ["permission-denied",()=>new Response("private-detail",{status:403})],
    ["rate-limited",()=>new Response(null,{status:403,headers:{"X-RateLimit-Remaining":"0"}})],
    ["rate-limited",()=>new Response(null,{status:429})],
    ["timeout",()=>{throw new DOMException("private-detail","TimeoutError")}],
    ["invalid",()=>new Response("{")],
    ["invalid",()=>Response.json({workflow_runs:[null]})],
    ["empty",()=>Response.json({workflow_runs:[]})],
    ["unavailable",()=>Response.redirect("https://elsewhere.invalid/")],
    ["unavailable",()=>{throw Error("private-detail")}]
  ]){
    const {calls,data}=await admin({failure});
    assert.deepEqual(calls.map(c=>c.url),[recent,pr,dedicated]);
    assert.equal(data.actions.archive,state);
    assert.equal(data.actions.recent,"available");
    assert.equal(data.archiveSnapshot.state,"unavailable");
    assert.equal(data.archiveRunMetrics,null);
  }
});

import * as jsx from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";

test("archive card separates run provenance, list outages and snapshot freshness", async () => {
  const page = readFileSync(new URL("../app/admin/page.tsx", import.meta.url), "utf8");
  const compiled = ts.transpileModule(page + "\nexport { ArchiveCard };", {
    fileName: "page.tsx", compilerOptions: {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX
    }
  });
  const target = {};
  new Function("exports", "require", compiled.outputText)(target, id => {
    if (id === "react/jsx-runtime") return jsx;
    assert.ok(["react", "@clerk/nextjs"].includes(id));
    return {};
  });
  const render = (data, state = data.archiveSnapshot.state) =>
    renderToStaticMarkup(jsx.jsx(target.ArchiveCard, {data, state}));
  const denied = () => new Response(null, {status:403});
  const empty = () => Response.json({workflow_runs:[]});
  const down = await admin({which:"both",failure:denied});
  assert.equal(down.data.archiveSource,"none");
  assert.match(render(down.data),/Archive run list unavailable/);
  assert.doesNotMatch(render(down.data),/No runs|No recent|href=/);
  const fallback = await admin({failure:denied});
  assert.equal(fallback.data.archiveSource,"recent");
  assert.match(render(fallback.data),/SUCCESS.*Archive run list unavailable.*Recent list only.*unconfirmed/);
  assert.doesNotMatch(render(fallback.data),/verified|href=/i);
  assert.match(render((await admin({which:"both",failure:empty})).data),/No runs in returned archive list/);
  assert.match(render((await admin({failure:empty})).data),/No runs in returned archive list.*Recent list only/);
  const record = {...run,name:"Live Archive sync",html_url:root.replace("api.github.com/repos","github.com")+"/actions/runs/42"};
  const failed = await admin({failure:()=>Response.json({workflow_runs:[
    {...record,id:43,conclusion:"failure",html_url:record.html_url.replace(/42$/,"43")},record
  ]})});
  assert.equal(failed.data.archiveSource,"dedicated");
  assert.equal(failed.data.archiveSnapshot.origin.run,42);
  assert.match(render(failed.data),/FAILURE.*Different run · snapshot verified.*runs\/43/);
  const missing = await admin({denyJobs:true});
  assert.equal(missing.calls.length,4);
  assert.match(render(missing.data),/SUCCESS.*Same run · snapshot unavailable/);
  const current = (await admin()).data;
  assert.match(render(current),/Same run · snapshot verified/);
  assert.match(render(current,"stale"),/Same run · snapshot stale/);
  assert.match(render((await admin({age:43200000})).data),/Same run · snapshot stale/);
  for (const archiveSource of [undefined,"unknown","recent","none"]) {
    const html = render({...failed.data,archiveSource});
    assert.match(html,/Not available.*Snapshot relationship unavailable/);
    assert.doesNotMatch(html,/FAILURE|verified|href=/i);
  }
});
