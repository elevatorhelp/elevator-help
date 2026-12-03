import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {ordinaryPhaseFetch,QA105_ORDINARY_APPROVAL as approval,QA105_ORDINARY_SCHEMA as schema} from "../app/lib/qa105-ordinary-budget.ts";
const sqlite=new DatabaseSync(":memory:");sqlite.exec(schema);
const db={prepare(sql){return {bind(...args){return {async first(){return sqlite.prepare(sql).get(...args)}}}}}};
let calls=0;
const transport=async()=>{calls++;return new Response("{}")};
const url="https://generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:generateContent";
const init={method:"POST"};
for(const lang of ["de","it"])for(const phase of ["route","answer"]){
 const f=ordinaryPhaseFetch(db,approval,lang,phase,transport);
 await f(url,init);
 await assert.rejects(f(url,init));
 await assert.rejects(ordinaryPhaseFetch(db,approval,lang,phase,transport)(url,init));
}
await assert.rejects(ordinaryPhaseFetch(db,"other","de","route",transport)(url,init));
await assert.rejects(ordinaryPhaseFetch(db,approval,"fr","route",transport)(url,init));
await assert.rejects(ordinaryPhaseFetch(db,approval,"de","embedding",transport)(url,init));
await assert.rejects(ordinaryPhaseFetch(db,approval,"de","route",transport)("https://example.com",init));
assert.equal(calls,4);
assert.equal(sqlite.prepare("SELECT count(*) AS n FROM qa105_ordinary_reservations").get().n,4);
const second=new DatabaseSync(":memory:");second.exec(schema);
const d2={prepare(sql){return {bind(...args){return {async first(){return second.prepare(sql).get(...args)}}}}}};
await assert.rejects(ordinaryPhaseFetch(d2,approval,"de","route",async()=>{throw Error("uncertain transport")})(url,init));
await assert.rejects(ordinaryPhaseFetch(d2,approval,"de","route",transport)(url,init));
assert.equal(calls,4);
console.log("PASS:QA105_FOUR_DURABLE_SLOTS_NO_RETRY_NO_NETWORK");
