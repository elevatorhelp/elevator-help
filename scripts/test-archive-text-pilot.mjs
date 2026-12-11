import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createArchiveTextPilot } from "../app/lib/archive-text-pilot.ts";
import { answerStandardsQuestion } from "../app/lib/cortex-standards-engine.ts";
const db=new DatabaseSync(":memory:");
const sql=n=>readFileSync(new URL("../migrations-optional/"+n,import.meta.url),"utf8");
db.exec(sql("0006_isolated_archive_text_pilot.sql"));
db.exec(`INSERT INTO archive_text_pilot_snapshot(slot,snapshot) VALUES(1,'fixture-2026');
INSERT INTO archive_chunks(slot,id,text,source_file_id,file_name,source_path,page,chunk_index,content_type) VALUES(1,'fixture-standard','4.2 QB 401-1 laboratory shield clearance test only','eligible-demo','QB 401-1.pdf','/fictional',2,1,'standard');`);
// Own-word account of Annex I, point 4.5 in the 29 March 2014 Official
// Journal, not a quotation and not a finding of current applicability.
const ojSource="https://eur-lex.europa.eu/eli/dir/2014/33/oj/eng/pdf#page=23";
const ojReference="Directive 2014/33/EU (OJ 29 March 2014), Annex I";
const ojNote="A lift car needs two-way communication to keep a rescue service reachable.";
db.prepare(`INSERT INTO archive_chunks(slot,id,text,source_file_id,file_name,source_path,page,chunk_index,content_type,public_reference)
  VALUES(2,'eu-oj',?,'eu-oj','OJ L 96/273',?,23,1,'standard',?)`)
  .run("Annex I, 4.5. "+ojNote,ojSource,ojReference);
assert.throws(()=>db.exec("INSERT INTO archive_chunks(slot,id,text,source_file_id,file_name,source_path,page,chunk_index,content_type) SELECT 129,id||'x',text,source_file_id,file_name,source_path,page,chunk_index,content_type FROM archive_chunks WHERE slot=1"),/CHECK constraint/u);
db.exec(sql("0005_archive_text_search.sql"));
const q="What laboratory shield clearance is required?";
const spy={reservations:0,vocabulary:0,ranks:0};
const bound={prepare(query){return {bind(...args){return {
  async first(){
    spy.reservations++;
    await Promise.resolve();
    return db.prepare(query).get(...args);
  },
  async all(){
    if(query.includes("text_vocab"))spy.vocabulary++;
    if(query.includes("bm25("))spy.ranks++;
    return {results:db.prepare(query).all(...args)};
  },
};}};}};
const env={ARCHIVE_TEXT_SEARCH_ENABLED:"true",ARCHIVE_TEXT_PILOT_USER_ID:"user_Expected",
  ARCHIVE_TEXT_PILOT_SNAPSHOT:"fixture-2026",ARCHIVE_TEXT_PILOT_EXPIRES_AT:"2026-12-11T00:01:00Z",
  ARCHIVE_TEXT_PILOT_DB:bound, CORTEX_DB:{prepare(){throw Error("pilot must not query live archive");}}};
let time="2026-12-10T23:59:58Z";
const now=()=>new Date(time);
const make=(override={},user="user_Expected")=>createArchiveTextPilot({...env,...override},user,now);
assert.equal(make({ARCHIVE_TEXT_SEARCH_ENABLED:"false"}),undefined);
assert.equal(make({},null),undefined);
assert.equal(make({},"user_Wrong"),undefined);
assert.equal(make({CORTEX_DB:bound}),undefined);
assert.deepEqual(await make()(q,[]),[],"unsealed snapshot must not admit");
assert.equal(spy.vocabulary,0);
db.exec("UPDATE archive_text_pilot_snapshot SET sealed=1 WHERE slot=1");
assert.throws(()=>db.exec("UPDATE archive_chunks SET text='changed'"),/pilot sealed/u);
assert.throws(()=>db.exec("INSERT OR REPLACE INTO archive_text_pilot_snapshot VALUES(1,'other',0)"),/pilot sealed/u);
assert.deepEqual(await make({ARCHIVE_TEXT_PILOT_SNAPSHOT:"different-snapshot"})(q,[]),[]);
const parallel=await Promise.all(Array.from({length:20},()=>make()(q,[])));
assert.equal(parallel.filter(x=>x[0]?.id==="fixture-standard").length,5);
assert.equal(spy.ranks,5);
assert.equal(db.prepare("SELECT attempts FROM archive_text_pilot_usage").get().attempts,5);
time="2026-12-11T00:00:01Z";
const once=make();
assert.equal((await once(q,[]))[0]?.id,"fixture-standard");
assert.deepEqual(await once(q,[]),[]);
const noDb=make({ARCHIVE_TEXT_PILOT_DB:{prepare(){throw Error("unavailable");}}});
assert.deepEqual(await noDb(q,[]),[]);
let modelCalls=0;
const mockedVerifier=async(_url,init)=>{
  modelCalls++;
  assert.match(JSON.parse(init.body).contents[0].parts[0].text,/laboratory shield clearance/u);
  return Response.json({candidates:[{content:{parts:[{text:JSON.stringify({claims:[{
    standard:"QB 401-1",clause:"4.2",text:"Laboratory shield clearance test only",evidenceIndex:1,evidenceQuote:"laboratory shield clearance test only"
  }]})}]}}]});
};
const matched=await answerStandardsQuestion(q,{questionLanguage:"en",archiveTextSearch:make()},"offline",null,null,undefined,mockedVerifier,mockedVerifier,null);
assert.equal(matched.verifiedClaims[0]?.evidenceId,"fixture-standard");
assert.equal(modelCalls,1);
const unverified=await answerStandardsQuestion(q,{questionLanguage:"en",archiveTextSearch:noDb},"offline",null,null,undefined,mockedVerifier,mockedVerifier,null);
assert.equal(unverified.sufficient,false);
assert.equal(modelCalls,1);
const ojQuery="What rescue service communication does the lift car need under the directive?";
const ojVerifier=async(_url,init)=>{
  const prompt=JSON.parse(init.body).contents[0].parts[0].text;
  assert.ok(prompt.includes(ojNote));
  assert.ok(!prompt.includes("laboratory shield"));
  return Response.json({candidates:[{content:{parts:[{text:JSON.stringify({claims:[{
    standard:ojReference,clause:"4.5",text:"The car needs a two-way link to a rescue service.",evidenceIndex:1,evidenceQuote:ojNote,
  }]})}]}}]});
};
const cited=await answerStandardsQuestion(ojQuery,{questionLanguage:"en",archiveTextSearch:make()},"offline",null,null,undefined,ojVerifier,ojVerifier,null);
assert.equal(cited.verifiedClaims[0]?.evidenceId,"eu-oj");
assert.ok(cited.answer.includes(ojReference+", 4.5"));
assert.doesNotMatch(cited.answer,/eu-oj|archive|\/fictional/u);
time="2026-12-11T00:01:00Z";
assert.deepEqual(await make()(q,[]),[]);
assert.equal(spy.ranks,8);
console.log("PASS isolated pilot: seal, bound source size, owner, no live DB, 20-way atomic cap, no refund, UTC reset, per-request cap, expiry, fail closed, standards lookup.");
