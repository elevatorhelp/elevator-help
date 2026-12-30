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
