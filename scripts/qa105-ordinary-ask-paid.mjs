/**
 * Issue #105 dedicated test-only Clerk positive HTTP probe.
 * Manual-only QA workflow, absolutely NO Gemini or Workers AI.
 * Never prints or persists token, source body, Clerk claims or secrets.
 */
import {readFileSync,writeFileSync,chmodSync} from "node:fs";
import {verifyToken} from "@clerk/backend";

const denied=code=>{throw Error("QA105_POSITIVE_"+code);};
const mode=process.argv[2];
const expectedOrigin="http://127.0.0.1:8797";
const secret=process.env.QA105_CLERK_TEST_SECRET_KEY;
const identity=process.env.QA105_CLERK_TEST_USER_ID;
const paidKey=process.env.QA105_ORDINARY_GEMINI_KEY?.trim();
function guard(){
 const event=process.env.GITHUB_EVENT_NAME;
 const permittedTrigger=event==="workflow_dispatch";
 if(process.env.GITHUB_ACTIONS!=="true"||
    !permittedTrigger||
    process.env.GITHUB_REF!=="refs/heads/qa/issue105-ordinary-ask-zero-model"||
    process.env.QA105_POSITIVE_CONFIRMATION!=="QA105_APPROVE_FOUR_GEMINI_CALLS"||
    process.env.QA105_PAID_APPROVAL!==undefined||
    process.env.QA105_PAID_GEMINI_KEY!==undefined||
    process.env.GEMINI_API_KEY!==undefined||
    process.env.GEMINI_BENCHMARK_API_KEY!==undefined||
    process.env.CLERK_SECRET_KEY!==undefined||
    process.env.QA105_CLERK_TEST_SESSION_JWT!==undefined||
    !["preflight","prepare-vars","probe"].includes(mode)||
    !/^[1-9][0-9]{5,19}$/.test(process.env.GITHUB_RUN_ID||""))
   denied("CONTEXT_DENIED");
 const config=JSON.parse(readFileSync("wrangler.qa-pr100-v2.json","utf8"));
 if(config.d1_databases?.length!==1||
    config.d1_databases[0].database_id!=="02716877-15e3-4478-9e24-f1ba6e5dfb00"||
    config.d1_databases[0].database_name!=="elevator-help-lease-test-01"||
    config.vectorize?.length!==2||
    config.vectorize[0].index_name!=="elevator-help-staging-test"||
    config.vectorize[1].index_name!=="elevator-help-staging-test-v2"||
    config.vars?.AUTH_REQUIRED!=="false"||
    config.vars?.QA106_ISOLATED_BINDINGS!=="qa106-pr100-v2-only")
   denied("NON_QA_BINDINGS");
 if(typeof paidKey!=="string"||!paidKey.trim())denied("PAID_KEY_NOT_INJECTED");
 // Treat provider credentials as opaque tokens; do not assume a legacy prefix.
 // Never print or classify secret contents beyond safe serialization checks.
 // Provider authentication is authoritative; credentials are opaque.
 if(paidKey.length>4096||/[\x00-\x1f\x7f]/.test(paidKey))denied("PAID_KEY_CONTROL_CHARACTER_OR_TOO_LONG");
 if(typeof secret!=="string"||!/^sk_test_[A-Za-z0-9_-]{12,}$/.test(secret)||
    !/^user_[A-Za-z0-9]{8,100}$/.test(identity||""))
   denied("REVIEWED_CLERK_TEST_SECRETS_MISSING");
 // Only a TEST Clerk secret and explicitly matching account; do not
 // parse/trust unverified JWT claims here. The real Clerk verifier decides.
 const dirname=process.env.RUNNER_TEMP||"";
 const path=process.env.QA105_PRIVATE_DEV_VARS||"";
 if(!dirname||!path.startsWith(dirname+"/")||!path.endsWith("/.dev.vars"))
   denied("PRIVATE_PATH_DENIED");
}
// Clerk's officially documented TEST-only Backend API path. A JWT is
// minted immediately before each HTTP probe, never stored as a GitHub secret.
const base="https://api.clerk.com/v1";
async function bapi(path,body={}){
 let response;
 try{response=await fetch(base+path,{
  method:"POST",
  headers:{Authorization:"Bearer "+secret,
   "Content-Type":"application/json",Accept:"application/json"},
  body:JSON.stringify(body),
  signal:AbortSignal.timeout(20000),
 });}catch{denied("CLERK_TEST_TRANSPORT_FAILED");}
 if(!response.ok)denied("CLERK_TEST_API_REJECTED");
 const data=await response.json().catch(()=>null);
 if(!data||typeof data!=="object")denied("CLERK_TEST_BAD_RESPONSE");
 return data;
}
async function startTestSession(){
 const session=await bapi("/sessions",{user_id:identity});
 if(!/^sess_[A-Za-z0-9]{8,}$/.test(session.id||"")||
    session.user_id!==identity||session.status!=="active")
  denied("CLERK_TEST_SESSION_NOT_ACTIVE");
 return session.id;
}
async function freshToken(sessionId){
 const result=await bapi("/sessions/"+sessionId+"/tokens",{});
 const jwt=result.jwt;
 if(typeof jwt!=="string"||jwt.split(".").length!==3||
    jwt.length<90||jwt.length>10000)
  denied("CLERK_TEST_SESSION_JWT_INVALID");
 return jwt;
}
async function locallyVerifyToken(jwt){
 // Check exactly the same signed JWT verifier as app/lib/request-auth.ts.
 // On any failure only a fixed enum is printed, never the token, claims or
 // arbitrary Clerk error messages.
 const verify=async options=>{
  try{return await verifyToken(jwt,options);}
  catch{return null;}
 };
 const usable=result=>{
  if(!result||typeof result!=="object"||
     result.errors!==undefined&&result.errors!==null)return false;
  const c="data" in result?result.data:result;
  return c?.sub===identity&&typeof c?.sid==="string"&&
    c.sid.startsWith("sess_");
 };
 const strict=await verify({secretKey:secret,authorizedParties:[expectedOrigin]});
 if(usable(strict)){console.log("PASS:QA105_LOCAL_CLERK_TEST_JWT_STRICTLY_VERIFIED");return;}
 const basic=await verify({secretKey:secret});
 if(usable(basic))denied("TEST_SESSION_AUTHORIZED_PARTY_MISMATCH");
 denied("TEST_SESSION_SIGNATURE_OR_CLAIMS_NOT_VERIFIED");
}
/**
 * Obtain an origin-bound session through Clerk's documented Frontend API
 * sign-in ticket flow. The Backend JWT is used ONLY to discover the
 * cryptographically-verified development FAPI issuer, NEVER for QA auth.
 * FAPI's ticket is single-use. Neither ticket nor cookies leave this process.
 */
async function frontlineTicketSession(backendSessionId){
 const backendJwt=await freshToken(backendSessionId);
 const result=await verifyToken(backendJwt,{secretKey:secret})
   .catch(()=>null);
 const claims=result&&typeof result==="object"?
   ("data" in result?result.data:result):null;
 if(!claims||claims.sub!==identity||
    typeof claims.sid!=="string"||result.errors)
   denied("TEST_BAPI_ISSUER_NOT_VERIFIED");
 let origin;
 try{
  const url=new URL(claims.iss);
  if(url.protocol!=="https:"||url.port||url.pathname!=="/"||
     !/^[a-z0-9-]+\.clerk\.accounts\.dev$/.test(url.hostname)||
     url.search||url.hash)denied("UNAPPROVED_FAPI_HOST");
  origin=url.origin;
 }catch{denied("UNAPPROVED_FAPI_HOST");}
 // Development FAPI requires its DevBrowser token. This token is
 // limited to TEST, never persisted, printed, or attached to the app URL.
 let devBrowser;
 try{
  const db=await fetch(origin+"/v1/dev_browser",{
   method:"POST",
   headers:{Origin:expectedOrigin,
     Accept:"application/json",
     "Content-Type":"application/x-www-form-urlencoded"},
   body:new URLSearchParams({}),
   signal:AbortSignal.timeout(15000),
  });
  if(!db.ok)denied("FAPI_DEV_BROWSER_ORIGIN_DENIED");
  const j=await db.json();
  devBrowser=j?.token||j?.dev_browser?.token||j?.jwt;
 }catch{denied("FAPI_DEV_BROWSER_UNAVAILABLE")}
 if(typeof devBrowser!=="string"||devBrowser.length<40||
    devBrowser.length>10000)
  denied("FAPI_DEV_BROWSER_TOKEN_UNAVAILABLE");
 const safeFetch=async (path,method,body,cookies="")=>{
  let res;
  try{
   const u=origin+path+(path.includes("?")?"&":"?")+
     "__dev_session="+encodeURIComponent(devBrowser);
   res=await fetch(u,{
    method,
    headers:{
      Origin:expectedOrigin,
      Accept:"application/json",
      ...(method==="POST"?
        {"Content-Type":"application/x-www-form-urlencoded"}:{}),
      Cookie:["__clerk_db_jwt="+devBrowser,cookies].filter(Boolean).join("; "),
    },
    ...(method==="POST"?{body:new URLSearchParams(body)}:{}),
    redirect:"manual",
    signal:AbortSignal.timeout(20000),
   });
  }catch{denied("FAPI_TEST_TRANSPORT_FAILED");}
  const result=await res.json().catch(()=>null);
  if(!res.ok||!result||typeof result!=="object")
    denied(path.includes("/sign_ins")?
      "FAPI_TICKET_SIGNIN_REJECTED":
      path.includes("/tokens")?
        "FAPI_SESSION_TOKEN_REJECTED":"FAPI_CLIENT_UNAVAILABLE");
  const setCookies=res.headers.getSetCookie?.()||[];
  const names=setCookies.map(c=>c.split(";")[0]).filter(c=>
    /^[A-Za-z0-9_]+=[^;]{1,4096}$/.test(c));
  return {result,cookies:names};
 };
 const client=await safeFetch("/v1/client","GET",undefined);
 const cookies=[...client.cookies];
 // Short-lived one-use ticket is requested ONLY after FAPI origin/bootstrap
 // acceptance, and redeemed once. No password or email from the test user.
 const issued=await bapi("/sign_in_tokens",{
   user_id:identity,expires_in_seconds:120,
 });
 const ticket=issued?.token;
 if(typeof ticket!=="string"||ticket.length<40||ticket.length>10000)
   denied("TEST_SIGNIN_TICKET_UNAVAILABLE");
 const sign=await safeFetch("/v1/client/sign_ins","POST",
   {strategy:"ticket",ticket},cookies.join("; "));
 cookies.push(...sign.cookies);
 const resource=sign.result?.response||sign.result?.client||sign.result;
 let id=resource?.created_session_id||resource?.createdSessionId||
  resource?.last_active_session_id||
  resource?.sessions?.[0]?.id||
  sign.result?.client?.sessions?.[0]?.id;
 if(typeof id!=="string"||!/^sess_[A-Za-z0-9]{8,}$/.test(id))
   denied("FAPI_TEST_ACTIVE_SESSION_UNAVAILABLE");
 const token=await safeFetch("/v1/client/sessions/"+
   encodeURIComponent(id)+"/tokens","POST",{},cookies.join("; "));
 const jwt=token.result?.jwt||token.result?.response?.jwt;
 if(typeof jwt!=="string"||jwt.split(".").length!==3)
  denied("FAPI_TEST_SESSION_JWT_MISSING");
 await locallyVerifyToken(jwt);
 console.log("PASS:QA105_FRONTEND_TEST_SESSION_STRICT_ORIGIN_VERIFIED");
 return {jwt,sessionId:id};
}
async function revokeSession(sessionId){
 try{await bapi("/sessions/"+sessionId+"/revoke");}
 catch{console.error("::warning::QA105_TEST_SESSION_REVOKE_UNCONFIRMED");}
}
async function probe(){
 const endpoint=expectedOrigin+"/api/ask";
 const questions=[
  "Was bedeutet QA-4711 im Abschnitt QA-1.2.3?",
  "Cosa indica MOCK-DOOR-12 nella sezione QA-2.4.6?"
 ];
 const post=async(question,jwt)=>{
  const response=await fetch(endpoint,{method:"POST",
   headers:{"Content-Type":"application/json",...(jwt?{Authorization:"Bearer "+jwt}:{})},
   body:JSON.stringify({question}),redirect:"manual",signal:AbortSignal.timeout(110000)});
  return {status:response.status,body:await response.json().catch(()=>null)};
 };
 for(const question of questions){
  const unsigned=await post(question);
  const forged=await post(question,"not.a.valid.clerk.signature");
  if(unsigned.status!==401||forged.status!==401)denied("ORDINARY_ASK_NEGATIVE_AUTH_FAILED");
 }
 const backendSessionId=await startTestSession();
 let frontendSessionId=null;
 try{
  for(const question of questions){
   const frontend=await frontlineTicketSession(backendSessionId);
   frontendSessionId=frontend.sessionId;
   const valid=await post(question,frontend.jwt);
   if(valid.status===401)denied("ORDINARY_ASK_SIGNED_SESSION_REJECTED");
   const page=questions.indexOf(question)+1;
   const section=page===1?"1.2.3":"2.4.6";
   const expectedAnswer=page===1?"Synthetischer QA-Verweis.":"Riferimento sintetico QA.";
   const prefix=page===1?"DE_":"IT_";
   if(valid.status===409){
    const allowed=["QA105_RETRIEVAL_EMPTY","QA105_EXACT_EVIDENCE_MISSING",
      "QA105_GROUNDING_REJECTED","QA105_RETRIEVAL_EXCEPTION","QA105_ROUTING_MISSING"];
    const reason=allowed.includes(valid.body?.diagnosticCode)?valid.body.diagnosticCode:"QA105_UNKNOWN_409";
    denied(prefix+reason);
   }
   if(valid.status!==200)denied(prefix+"HTTP_"+valid.status);
   if(valid.body?.mode!=="internal_evidence")denied(prefix+"MODE_MISMATCH");
   if(typeof valid.body?.answer!=="string"||!valid.body.answer.trim()||!valid.body.answer.includes(page===1?"QA-4711":"MOCK-DOOR-12"))denied(prefix+"ANSWER_MISMATCH");
   if(!Array.isArray(valid.body?.sources))denied(prefix+"SOURCES_MISSING");
   if(valid.body.sources.length!==1)denied(prefix+"SOURCE_COUNT_MISMATCH");
   if(valid.body.sources[0].page!==page)denied(prefix+"PAGE_MISMATCH");
   if(valid.body.sources[0].section!==section)denied(prefix+"SECTION_MISMATCH");
   if(typeof valid.body.sources[0].title!=="string")denied(prefix+"TITLE_MISSING");
   await revokeSession(frontendSessionId); frontendSessionId=null;

  }
 }finally{
  if(frontendSessionId)await revokeSession(frontendSessionId);
  await revokeSession(backendSessionId);
 }
 console.log("PASS:QA105_ORDINARY_ASK_REAL_TEST_AUTH");
 console.log("PASS:QA105_REAL_ANSWER_DE_IT_REAL_ROUTER_IT_ONLY_NOT_FULL_ACCEPTANCE");
}
async function main(){
 guard();
 if(mode==="preflight"){
  console.log("PASS:QA105_TEST_ONLY_CLERK_ENV_CHECKED_NO_SECRETS_EXPOSED");
  return;
 }
 if(mode==="prepare-vars"){
  // Wrangler dev loads .dev.vars from checkout; never pass auth secret
  // on the command line or commit it to git. Restrict file permissions.
  const vars={
   CLERK_SECRET_KEY:secret,
   AUTH_REQUIRED:"true",
   DAILY_QUESTION_LIMIT_ENABLED:"false",
   QA105_AUTH_CITATION_PROBE_ENABLED:"false",
   QA105_AUTH_ORIGIN_DIAG:"true",
   QA105_MOCK_CITATION:"false",
   QA105_ORDINARY_APPROVAL:"qa105-20261203-four-calls-v1",
   QA105_ORDINARY_GEMINI_KEY:paidKey,
   QA105_EXPECTED_CLERK_TEST_USER_ID:identity,
   QA106_ISOLATED_BINDINGS:"qa106-pr100-v2-only",
   INGESTION_PUBLISHED_READS_ENABLED:"true",
   INGESTION_MAP_REVISION_READS_ENABLED:"true",
   GEMINI_MAX_CALLS_PER_INGEST_REQUEST:"0",
  };
  const path=process.env.QA105_PRIVATE_DEV_VARS;
  writeFileSync(path,Object.entries(vars).map(([k,v])=>
   k+"="+JSON.stringify(v)).join("\n")+"\n",{mode:0o600,flag:"wx"});
  chmodSync(path,0o600);
  console.log("PASS:QA105_PRIVATE_TEST_ONLY_ENV_PREPARED");
  return;
 }
 await probe();
}
main().catch(e=>{
 const code=String(e?.message||"");
 console.error("::error::"+(
   /^QA105_POSITIVE_[A-Z0-9_]{3,90}$/.test(code)?code:
    "QA105_POSITIVE_SAFE_ABORT"));
 process.exitCode=1;
});
