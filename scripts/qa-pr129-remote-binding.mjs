import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { generateKeyPairSync, sign } from "node:crypto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { startRemoteProxySession, unstable_convertConfigBindingsToStartWorkerBindings as toWorkerBindings } from "wrangler";
const assets = resolve(".open-next/assets");
const remote = process.argv.includes("--real-isolated-d1");
let dbId;
const dbName = "elevator-help-archive-pilot-qa";
const snapshot = remote ? "qa-pr129-dec10" : "fixture-2026";
const stage = { phase: "preflight" };
let proxy, mf;
function testBinding(id) {
  const b = toWorkerBindings({d1_databases:[{
    binding:"ARCHIVE_TEXT_PILOT_DB",database_id:id,database_name:dbName,remote:true,
  }]});
  assert.deepEqual(Object.keys(b),["ARCHIVE_TEXT_PILOT_DB"]);
  assert.equal(b.ARCHIVE_TEXT_PILOT_DB.type,"d1");
  assert.equal(b.ARCHIVE_TEXT_PILOT_DB.database_id,id);
  assert.equal(b.ARCHIVE_TEXT_PILOT_DB.remote,true);
  return b;
}
try {
  assert.ok(!process.env.GEMINI_API_KEY && !process.env.GEMINI_BENCHMARK_API_KEY && !process.env.CLERK_SECRET_KEY);
  testBinding("00000000-0000-4000-8000-000000000001");
  if (remote) {
    const account = process.env.CLOUDFLARE_ACCOUNT_ID;
    const token = process.env.CLOUDFLARE_API_TOKEN;
    assert.ok(/^[0-9a-f]{32}$/u.test(account ?? "") && token);
    const lookupUrl = new URL(`https://api.cloudflare.com/client/v4/accounts/${account}/d1/database`);
    lookupUrl.searchParams.set("name", dbName);
    const found = await fetch(lookupUrl, {
      headers: {authorization:`Bearer ${token}`}, redirect: "error", signal: AbortSignal.timeout(10000)
    });
    assert.ok(found.ok);
    const data = await found.json();
    assert.equal(data.success,true);
    const matches=data.result.filter(x=>x.name===dbName);
    assert.equal(matches.length,1);
    dbId=matches[0].uuid;
    assert.match(dbId,/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u);
    stage.phase="open_qa_d1_session";
    proxy = await startRemoteProxySession(testBinding(dbId));
    await proxy.ready;
    assert.ok(proxy.remoteProxyConnectionString);
    delete process.env.CLOUDFLARE_API_TOKEN;
    delete process.env.CLOUDFLARE_ACCOUNT_ID;
  }
  stage.phase="start_exact_worker";
const { privateKey,publicKey }=generateKeyPairSync("rsa",{modulusLength:2048});
const pub={...publicKey.export({format:"jwk"}),kid:"offline-clerk-key",alg:"RS256",use:"sig"};
let origin;
const now=Math.floor(Date.now()/1000);
const b64=x=>Buffer.from(JSON.stringify(x)).toString("base64url");
const tokenFor=(opts={})=>{
  const msg=b64({kid:pub.kid,alg:"RS256",typ:"JWT"})+"."+b64({iss:"https://clerk.example.test",sub:"user_test",sid:"sess_test",azp:origin,iat:now,nbf:now-5,exp:now+600,...opts});
  return msg+"."+sign("RSA-SHA256",Buffer.from(msg),privateKey).toString("base64url");
};
const q="What rescue service communication does the lift car need under the directive?";
const noMatch="Does the directive prescribe rescue service radio encryption?";
const freshness="What does the current standard require for a lift rescue service?";
const tokenOther=()=>tokenFor({sub:"user_other"});
const expires=new Date(Date.now()+60*60*1000).toISOString().replace(/\.\d+Z$/u,"Z");
const stats={verify:0,web:0,route:0,jwks:0,unexpected:0};
const mock=(text,metadata)=>Response.json({candidates:[{content:{parts:[{text}]},groundingMetadata:metadata}]});
// Own-word fixture, not a quotation or an attestation of current applicability.
const ref="Directive 2014/33/EU (OJ 29 March 2014), Annex I";
const official="https://eur-lex.europa.eu/eli/dir/2014/33/oj/eng/pdf#page=23";
const evidence="A lift car needs two-way communication to keep a rescue service reachable.";
const fixture="Annex I, 4.5. "+evidence;
const worker="pilot";
mf=new Miniflare(convertV4MiniflareOptions({
  host:"127.0.0.1",port:0,cf:false,workers:[{
    name:worker,compatibilityDate:"2026-08-23",compatibilityFlags:["nodejs_compat"],modules:true,
    scriptPath:".open-next/dec10-qa-deploy/worker.js",
    assets:{directory:assets,binding:"ASSETS",run_worker_first:true,routerConfig:{has_user_worker:true,invoke_user_worker_ahead_of_assets:true}},
    d1Databases:{ARCHIVE_TEXT_PILOT_DB:remote ? {id:dbId,remoteProxyConnectionString:proxy.remoteProxyConnectionString} : "synthetic-pilot-dec10-dedicated"},
    bindings:{GEMINI_API_KEY:"fake-key-intercepted",AUTH_REQUIRED:"true",CLERK_SECRET_KEY:"sk_test_offline_fixture",
      QA106_ISOLATED_BINDINGS:"qa106-pr100-v2-only",ARCHIVE_TEXT_SEARCH_ENABLED:"true",ARCHIVE_TEXT_PILOT_SNAPSHOT:snapshot,
      ARCHIVE_TEXT_PILOT_EXPIRES_AT:expires,ARCHIVE_TEXT_PILOT_USER_ID:"user_test"},
    outboundService:async request=>{
      const url=new URL(request.url);
      if(url.hostname==="api.clerk.com"&&url.pathname.endsWith("/jwks")) {stats.jwks++; return Response.json({keys:[pub]});}
      if(url.hostname==="generativelanguage.googleapis.com"){
        const body=await request.json();
        const p=body.contents[0].parts[0].text;
        if(body.tools?.some(t=>t.google_search)) {stats.web++; return mock("Do NOT trust an invented 9999 mm.",{webSearchQueries:["fictional"],groundingChunks:[]});}
        if(p.includes(fixture)){
          if(p.includes(noMatch)) return mock(JSON.stringify({claims:[]}));
          assert.ok(!p.includes("copper"), "Near neighbour must not be used");
          stats.verify++;
          return mock(JSON.stringify({claims:[{standard:ref,clause:"4.5",text:"The lift car needs a two-way link to a rescue service.",evidenceIndex:1,evidenceQuote:evidence}]}));
        }
        stats.route++;
        assert.ok(p.includes(q)||p.includes(noMatch),"Unexpected stub prompt");
        return mock(JSON.stringify({intent:"standard",evidenceNeed:"standard",questionLanguage:"en",preferredSourceLanguage:"en",topics:[],components:[],confidence:"high",needsClarification:false,searchStrategy:"semantic_broad",normalizedQuestion:p.includes(noMatch)?noMatch:q}));
      }
      stats.unexpected++;
      throw new Error("Unexpected outbound request blocked");
    }
  }]
}));
  origin="http://localhost:"+new URL(await mf.ready).port;
  const post=async(question,token)=>{
    const res=await mf.dispatchFetch(origin+"/api/ask",{method:"POST",headers:{"content-type":"application/json",...(token?{authorization:"Bearer "+token}:{})},body:JSON.stringify({question})});
    return {status:res.status,...await res.json()};
  };
  const db=await mf.getD1Database("ARCHIVE_TEXT_PILOT_DB",worker);
    stage.phase="attest_qa_fixture";
  const usage=async()=>Number((await db.prepare("SELECT attempts FROM archive_text_pilot_usage").first())?.attempts??0);
  if (remote) {
    stage.phase="read_qa_fixture_over_binding";
    const report=await db.prepare(`SELECT snapshot, sealed, (SELECT count(*) FROM archive_chunks) AS fixtures,
      (SELECT count(*) FROM archive_text_pilot_usage) AS admissions FROM archive_text_pilot_snapshot WHERE slot=1`).first();
    stage.phase="validate_qa_fixture_and_zero_admissions";
    assert.ok(report?.snapshot===snapshot && report.sealed===1 && report.fixtures===2 && report.admissions===0);
    stage.phase="validate_qa_fixture_citation";
    assert.equal((await db.prepare("SELECT public_reference, page FROM archive_chunks WHERE id='pilot-doc'").first())?.page,23);
  } else {
  const init=async n=>{
    const sql=readFileSync(resolve("migrations-optional",n),"utf8").replace(/^\s*--.*$/gm,"").trim();
    for(const stmt of sql.split(/\n(?=CREATE|INSERT)/))await db.prepare(stmt).run();
  };
  await init("0006_isolated_archive_text_pilot.sql");
  await db.prepare("INSERT INTO archive_text_pilot_snapshot(slot,snapshot) VALUES(1,'fixture-2026')").run();
  await db.prepare("INSERT INTO archive_chunks(slot,id,text,source_file_id,file_name,source_path,page,chunk_index,content_type,public_reference) VALUES(1,'pilot-doc',?,'eu-oj','L 96, 29 March 2014',?,23,1,'standard',?)").bind(fixture,official,ref).run();
  await db.prepare("INSERT INTO archive_chunks(slot,id,text,source_file_id,file_name,source_path,page,chunk_index,content_type,public_reference) VALUES(2,'synthetic-neighbor','9.9 hypothetical copper lift decorative panel','negative-fixture','Not legal evidence','/fictional',1,1,'standard','Synthetic 909-2')").run();
  await init("0005_archive_text_search.sql");
  }
  stage.phase="test_anonymous_wrong_owner_and_edition";
  assert.equal((await post(q)).status,401);
  assert.equal(stats.route,0);
  assert.equal(await usage(),0);
  if (!remote) {
  const unsealed=await post(q,tokenFor());
  assert.equal(unsealed.mode,"standards_web_fallback",JSON.stringify(unsealed));
  assert.equal(await usage(),0);
  await db.prepare("UPDATE archive_text_pilot_snapshot SET sealed=1 WHERE slot=1").run();
  }
  const other=await post(q,tokenOther());
  assert.equal(other.mode,"standards_web_fallback",JSON.stringify(other));
  assert.equal(await usage(),0);
  const newest=await post(freshness,tokenFor());
  assert.equal(newest.mode,"standards_edition_unverified",JSON.stringify(newest));
  assert.equal(await usage(),0);
  stage.phase="test_evidence_and_concurrency";
  const miss=await post(noMatch,tokenFor());
  assert.equal(miss.mode,"standards_web_fallback",JSON.stringify(miss));
  assert.equal(await usage(),1);
  assert.doesNotMatch(miss.answer,/9999|pilot-doc/u);
  const attempts=await Promise.all(Array.from({length:7},()=>post(q,tokenFor())));
  assert.equal(attempts.filter(x=>x.mode==="standards_verified").length,4,JSON.stringify(attempts));
  assert.equal(attempts.filter(x=>x.mode==="standards_web_fallback").length,3,JSON.stringify(attempts));
  assert.equal(await usage(),5);
  assert.equal(stats.verify,4);
  for(const a of attempts.filter(x=>x.mode==="standards_verified")) {assert.ok(a.answer.includes(ref));assert.match(a.answer,/4\.5/);assert.doesNotMatch(a.answer,/eligible|pilot-doc|hypothetical|copper/iu);}
  assert.equal(stats.web,remote ? 5 : 6);
  assert.equal(stats.unexpected,0);
  // Outage path is tested separately by helper; already over cap cannot query.
  console.log(remote ? "PASS: exact application with real isolated D1 and zero provider requests." : "PASS: local harness.");
  console.log("PASS HTTP Worker: authorized real-source paraphrase and exact attributed reference; near-miss falls back without invented number; ambiguous current edition abstains; anonymous/other owner denied pilot; concurrency cap passed; no real providers.");
} catch {
  // Retain only the fixed phase marker; never expose tokens or proxy details.
  console.error(`QA_PR129_FAILED:${stage.phase}`);
  process.exitCode = 1;
} finally {
  await mf?.dispose();
  await proxy?.dispose();
}
