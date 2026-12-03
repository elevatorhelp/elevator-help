export const QA105_ORDINARY_APPROVAL="qa105-20261203-four-calls-v1";
export const QA105_ORDINARY_SCHEMA=`CREATE TABLE IF NOT EXISTS qa105_ordinary_reservations (
 approval TEXT NOT NULL, language TEXT NOT NULL CHECK(language IN ('de','it')),
 phase TEXT NOT NULL CHECK(phase IN ('route','answer')), reserved_at_ms INTEGER NOT NULL,
 PRIMARY KEY(approval,language,phase))`;
export function ordinaryPhaseFetch(db:any,approval:string,language:string,phase:string,transport:typeof fetch=fetch):typeof fetch{
 let attempted=false;
 return async(input,init)=>{
  const url=new URL(typeof input==="string"?input:input instanceof URL?input.href:input.url);
  if(approval!==QA105_ORDINARY_APPROVAL||!["de","it"].includes(language)||
     !["route","answer"].includes(phase)||attempted||
     url.origin!=="https://generativelanguage.googleapis.com"||
     url.pathname!=="/v1beta/models/gemini-3.6-flash:generateContent"||init?.method!=="POST")
    throw Error("QA105_ORDINARY_TRANSPORT_DENIED");
  attempted=true;
  const row=await db.prepare(`INSERT INTO qa105_ordinary_reservations
   (approval,language,phase,reserved_at_ms) VALUES (?,?,?,?)
   ON CONFLICT(approval,language,phase) DO NOTHING RETURNING phase`)
   .bind(approval,language,phase,Date.now()).first();
  if(row?.phase!==phase)throw Error("QA105_ORDINARY_SLOT_ALREADY_USED");
  return transport(input,{...init,redirect:"error",signal:AbortSignal.timeout(45000)});
 };
}
