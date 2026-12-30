/**
 * Public/authorized GitHub Actions archive ingestion log *aggregates*, not
 * private log contents. No Drive filenames, IDs or log text leave this helper.
 * This is an observation of the selected workflow run, not D1 checkpoint truth.
 */
export type ArchiveRunMetrics = {
  checkpoint?: {
    checkedMs: number; complete: number; pending: number; missing: number;
    ready: { evidence: number; raw: number; map: number }; work: boolean; percent: number;
  };
  supportedFiles: number;
  pending: { evidence: number; raw: number; map: number };
  processed: { evidence: number; raw: number; map: number };
  selectedPhase: "evidence" | "raw" | "map" | null;
  attempted: number | null;
  failed: number | null;
  pendingOperations: number;
  newFiles: null;
  estimatedRemainingDays: null;
  source: "GitHub Actions Live Archive sync log";
  warning: string;
};
const ROOT = "https://api.github.com/repos/elevatorhelp/elevator-help";
const MAX_LOG_BYTES = 2_000_000;

function matchInt(content: string, pattern: RegExp): number | null {
  const match = content.match(pattern);
  if (!match) return null;
  const n = Number(match[1]);
  return Number.isSafeInteger(n) && n >= 0 && n <= 1_000_000 ? n : null;
}

export function parseArchiveRunMetrics(log: string): ArchiveRunMetrics | null {
  const supportedFiles = matchInt(log, /Found (\d+) supported documents in configured Drive scope/);
  const pending = /Archive backlog \(all pending\): evidence=(\d+), raw=(\d+), map=(\d+)/.exec(log);
  const phase = /Ingestion phase preference: (?:evidence|raw|map); selected: (evidence|raw|map)/.exec(log)?.[1];
  if (supportedFiles === null || !pending || !["evidence","raw","map"].includes(phase || "")) return null;
  const numbers = pending.slice(1,4).map(Number);
  if (numbers.some(n=>!Number.isSafeInteger(n)||n<0||n>supportedFiles)) return null;
  const [evidence,raw,map] = numbers;
  const attempted = matchInt(log,/Done\. Attempted (\d+) file\(s\);/);
  const failed = matchInt(log,/Done\. Attempted \d+ file\(s\); (\d+) failed;/);
  if (attempted!==null && (attempted>supportedFiles || failed!==null && failed>attempted)) return null;
  return {
    supportedFiles,
    pending: { evidence,raw,map },
    processed: { evidence:supportedFiles-evidence,raw:supportedFiles-raw,map:supportedFiles-map },
    selectedPhase: phase as "evidence"|"raw"|"map",
    attempted,failed,
    pendingOperations:evidence+raw+map,
    newFiles:null,
    estimatedRemainingDays:null,
    source:"GitHub Actions Live Archive sync log",
    warning:"Snapshot is from the start of this run, BEFORE its attempted files; pending phases overlap by design. New-file count and ETA require verified historical snapshots and measured successful throughput. Evidence/RAW/Map completion are separate. GitHub job logs may expire.",
  };
}

async function responseTextBounded(response: Response, maxBytes: number): Promise<string | null> {
  const declared = Number(response.headers.get("content-length"));
  if (declared > maxBytes) return null;
  if (!response.body) return null;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      length += next.value.byteLength;
      if (length > maxBytes) { await reader.cancel(); return null; }
      chunks.push(next.value);
    }
    const bytes = new Uint8Array(length);
    let offset=0; for (const c of chunks) { bytes.set(c,offset); offset+=c.length; }
    return new TextDecoder("utf-8").decode(bytes);
  } finally { reader.releaseLock(); }
}

const MAX_AGE = 12 * 60 * 60 * 1000;
const STEP = "Archive supervisor (scheduled, read-only)";
type Row = Record<string, unknown>;
const row = (v: unknown): v is Row => !!v && typeof v === "object" && !Array.isArray(v);
const id = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
const success = (v: Row) => v.status === "completed" && v.conclusion === "success";
function time(v: unknown, end = false) {
  if (typeof v !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(v)) return NaN;
  const ms = Date.parse(v);
  return Number.isFinite(ms) && new Date(ms).toISOString() === v.replace("Z",".000Z")
    ? ms + (end ? 1000 : 0) : NaN;
}

const keys = "checkedMs total complete pending missing evidence raw map readyEvidence readyRaw readyMap work percent".split(" ");
const format = new RegExp("^ARCHIVE_COUNTS_V1 " + keys.map(k => k + "=(0|[1-9][0-9]{0,15})").join(" ") + "$");

function supervisor(log: string): ArchiveRunMetrics | null {
  const lines = log.split(/\r?\n/).filter(l => l.includes("ARCHIVE_COUNTS") || l.includes("ARCHIVE_SUPERVISOR "))
    .map(l => l.replace(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3,9}Z /,""));
  const counts = lines.filter(l => l.includes("ARCHIVE_COUNTS"));
  const companions = lines.filter(l => l.includes("ARCHIVE_SUPERVISOR "));
  if (counts.length !== 1 || companions.length > 1) return null;
  const match = format.exec(counts[0]);
  if (!match) return null;
  const values = match.slice(1).map(Number);
  const [checkedMs,total,complete,pending,missing,evidence,raw,map,e,r,m,work,percent] = values;
  if (!id(checkedMs) || checkedMs > 8640000000000000 ||
      !values.slice(1).every(n => Number.isSafeInteger(n) && n <= 1_000_000) ||
      !total || complete + pending !== total || Math.floor(100 * complete / total) !== percent ||
      Math.max(evidence,raw,map) > pending || evidence + raw + map < pending ||
      e !== evidence || r > raw || m > map || raw - r > evidence || e + r + m !== pending ||
      work > 1 || (!work && (pending || missing))) return null;

  const ready = {evidence:e, raw:r, map:m};
  // Match the exact producer serialization. Never reconstruct redacted JSON.
  if (companions.length) {
    const expected = JSON.stringify({status:work ? "WORK_REQUIRED" : "STANDBY",total,complete,pending,
      missing,evidence,raw,map,ready,workRequired:!!work,percent,checkedAt:new Date(checkedMs).toISOString()});
    const line = companions[0];
    if (!line.startsWith("ARCHIVE_SUPERVISOR ***") && line !== "ARCHIVE_SUPERVISOR " + expected) return null;
  }
  return {
    supportedFiles:total, pending:{evidence,raw,map},
    processed:{evidence:total-evidence,raw:total-raw,map:total-map},
    checkpoint:{checkedMs,complete,pending,missing,ready,work:!!work,percent},
    selectedPhase:null, attempted:null, failed:null, pendingOperations:evidence+raw+map,
    newFiles:null, estimatedRemainingDays:null, source:"GitHub Actions Live Archive sync log",
    warning:"Pre-run inventory. Pending stages overlap. Eligible queues are distinct."
  };
}

type Origin = { run: number; number: number; attempt: number; sha: string; created: string; job?: number };
export type ArchiveSnapshot = {
  origin: Origin | null; state: "unavailable" | "stale" | "verified";
  metrics: ArchiveRunMetrics | null; expiresAt?: number;
};

export async function readArchiveSnapshot(input: unknown, options: {
  token?: string; fetchImpl?: typeof fetch; now?: number;
} = {}): Promise<ArchiveSnapshot> {
  const unavailable: ArchiveSnapshot = {origin:null,state:"unavailable",metrics:null};
  try {
    if (!row(input) || !Array.isArray(input.workflow_runs)) return unavailable;
    // Dedicated endpoint, newest first. Never retry a prior success on a broken snapshot.
    let run: Row | undefined;
    for (const entry of input.workflow_runs) {
      if (!row(entry)) return unavailable;
      if (entry.conclusion !== "success") continue;
      // Only proven exclusions may be skipped. Manual runs can target a different folder.
      const branch = entry.head_branch;
      if ((entry.event !== "schedule" && entry.event !== "workflow_dispatch") ||
          typeof branch !== "string" || !/^[A-Za-z0-9_][A-Za-z0-9_./-]*$/.test(branch) ||
          branch.includes("..") || branch.includes("//") || branch.endsWith("/") ||
          branch.split("/").some(part => part.startsWith(".") || part.endsWith(".lock")) ||
          branch.endsWith(".")) return unavailable;
      if (entry.event === "workflow_dispatch" || branch !== "main") continue;
      run = entry;
      break;
    }
    if (!row(run) || !success(run) || run.workflow_id !== 357091951 ||
        run.path !== ".github/workflows/drive-ingestion.yml" ||
        !row(run.repository) || run.repository.full_name !== "elevatorhelp/elevator-help" ||
        !row(run.head_repository) || run.head_repository.full_name !== run.repository.full_name ||
        !id(run.id) || !id(run.run_number) || run.run_attempt !== 1 ||
        typeof run.head_sha !== "string" || !/^[0-9a-f]{40}$/.test(run.head_sha) ||
        typeof run.created_at !== "string" || !Number.isFinite(time(run.created_at))) return unavailable;
    const origin: Origin = {run:run.id, number:run.run_number, attempt:run.run_attempt,
      sha:run.head_sha, created:run.created_at};
    unavailable.origin = origin;
    const fetcher = options.fetchImpl ?? fetch;
    const headers: Record<string,string> = {
      Accept:"application/vnd.github+json", "User-Agent":"elevator-help-admin-metrics",
    };
    if (options.token) headers.Authorization="Bearer "+options.token;
    const jobs = await fetcher(`${ROOT}/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`, {
      headers, cache:"no-store", signal:AbortSignal.timeout(8000),
    });
    if (!jobs.ok) return unavailable;
    const data: unknown = await jobs.json();
    if (!row(data) || !Array.isArray(data.jobs) || data.total_count !== data.jobs.length ||
        data.jobs.length > 100 || !data.jobs.every((j: unknown) => row(j) && j.run_id === run.id &&
          j.run_attempt === run.run_attempt && j.head_sha === run.head_sha)) return unavailable;
    const matches = data.jobs.filter(j => j.name === "ingest");
    const job: unknown = matches[0];
    if (matches.length !== 1 || !row(job) || !success(job) || !id(job.id)) return unavailable;
    origin.job = job.id;
    let start = Math.max(time(run.created_at),time(run.run_started_at),time(job.started_at));
    let end = Math.min(time(run.updated_at,true),time(job.completed_at,true));
    if (!Array.isArray(job.steps)) return unavailable;
    const steps = job.steps.filter(s => row(s) && (s.name === STEP || s.number === 7));
    const step: unknown = steps[0];
    if (steps.length !== 1 || !row(step) || step.name !== STEP || step.number !== 7 ||
        !success(step)) return unavailable;
    start = Math.max(start,time(step.started_at));
    end = Math.min(end,time(step.completed_at,true));
    if (!(start < end)) return unavailable;
    const res = await fetcher(`${ROOT}/actions/jobs/${job.id}/logs`, {
      headers, cache:"no-store", signal:AbortSignal.timeout(10000),
    });
    if (!res.ok) return unavailable;
    const log = await responseTextBounded(res, MAX_LOG_BYTES);
    if (!log) return unavailable;
    const metrics = supervisor(log);
    if (!metrics) return unavailable;
    const observed = metrics.checkpoint?.checkedMs;
    const now = options.now ?? Date.now();
    if (observed === undefined || observed < start || observed >= end || observed > now) return unavailable;
    const expiresAt = observed + MAX_AGE;
    if (now >= expiresAt) return {...unavailable,state:"stale"};
    return {origin,state:"verified",metrics,expiresAt};
  } catch { return unavailable; }
}
