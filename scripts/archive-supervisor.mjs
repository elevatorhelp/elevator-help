import {appendFileSync} from "node:fs";
import {inspectArchiveInventory} from "./drive-ingest.mjs";

// A separate aggregate for readers that cannot consume masked JSON delimiters.
function archiveCounts(report) {
  const {status,total,complete,pending,missing,evidence,raw,map,ready,workRequired,percent,checkedAt}=report;
  const checkedMs=Date.parse(checkedAt);
  const count=n=>Number.isSafeInteger(n)&&n>=0&&n<=1_000_000;
  if (!Number.isSafeInteger(checkedMs)||checkedMs<=0||new Date(checkedMs).toISOString()!==checkedAt||
      !ready||typeof ready!=="object"||Array.isArray(ready)||
      ![total,complete,pending,missing,evidence,raw,map,ready.evidence,ready.raw,ready.map,percent].every(count)||
      total===0||complete+pending!==total||percent!==Math.floor(100*complete/total)||
      Math.max(evidence,raw,map)>pending||evidence+raw+map<pending||
      ready.evidence!==evidence||ready.raw>raw||ready.map>map||raw-ready.raw>evidence||
      ready.evidence+ready.raw+ready.map!==pending||
      typeof workRequired!=="boolean"||status!==(workRequired?"WORK_REQUIRED":"STANDBY")||
      (!workRequired&&(pending>0||missing>0))) return null;

  return `ARCHIVE_COUNTS_V1 checkedMs=${checkedMs} total=${total} complete=${complete} pending=${pending}`+
    ` missing=${missing} evidence=${evidence} raw=${raw} map=${map}`+
    ` readyEvidence=${ready.evidence} readyRaw=${ready.raw} readyMap=${ready.map}`+
    ` work=${Number(workRequired)} percent=${percent}`;
}

try {
  if(!process.env.GITHUB_OUTPUT||!process.env.GITHUB_STEP_SUMMARY)throw Error("MISSING_OUTPUT");
  const s=await inspectArchiveInventory();
  const status=s.workRequired?"WORK_REQUIRED":"STANDBY";
  const pct=Math.floor(100*s.complete/s.total);
  const report={status,...s,percent:pct,checkedAt:new Date().toISOString()};
  console.log("ARCHIVE_SUPERVISOR "+JSON.stringify(report));
  appendFileSync(process.env.GITHUB_STEP_SUMMARY,
    "## Archive supervisor — "+status+"\n\n"+
    "Complete: "+s.complete+"/"+s.total+" ("+pct+"%) · Pending documents: "+s.pending+" · Missing source records: "+s.missing+"\n\n"+
    "Phase backlog (overlapping counts): Evidence "+s.evidence+", RAW "+s.raw+", Map "+s.map+"\n\n"+
    "Eligible now (distinct documents): Evidence "+s.ready.evidence+", RAW "+s.ready.raw+", Map "+s.ready.map+"\n\n"+
    "Gemini calls by supervisor: 0\n");
  appendFileSync(process.env.GITHUB_OUTPUT,"work_required="+s.workRequired+"\n");
  // Optional reporting must never change the supervisor decision or exit.
  try {
    const line=archiveCounts(report);
    if(line!==null) console.log(line);
  } catch { /* Leave metrics unavailable. */ }
} catch {
  console.error("::error::ARCHIVE_SUPERVISOR_SCAN_FAILED_CLOSED");
  process.exitCode=1;
}
