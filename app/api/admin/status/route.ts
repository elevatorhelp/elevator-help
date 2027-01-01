import { NextResponse } from "next/server";
import { authorizeAdminRequest } from "../../../lib/admin-authorization";
import { readEdgeTraffic } from "../../../lib/admin-cloudflare-analytics";
import { readPublishedEvidenceInventory } from "../../../lib/admin-archive-inventory";
import { readActiveQuestionUsers } from "../../../lib/admin-active-question-users";
import { readArchiveSnapshot } from "../../../lib/admin-archive-run-metrics";
import { getCloudflareContext } from "@opennextjs/cloudflare";

export const dynamic = "force-dynamic";

type Run = { id: number; name: string; status: string; conclusion: string | null; html_url: string; head_sha: string; created_at: string };
const githubHeaders = { "Accept": "application/vnd.github+json", "User-Agent": "elevator-help-admin-console" };
const repo = "elevatorhelp/elevator-help";

const lists = {
  recent: "https://api.github.com/repos/" + repo + "/actions/runs?per_page=40",
  archive: "https://api.github.com/repos/" + repo + "/actions/workflows/drive-ingestion.yml/runs?per_page=10",
} as const;

async function readList(kind: keyof typeof lists, token?: string) {
  const failed = (state: "rate-limited" | "permission-denied" | "timeout" | "invalid" | "unavailable") =>
    ({ state, value: null });
  const headers: Record<string,string> = { ...githubHeaders };
  if (token) headers.Authorization = "Bearer " + token;
  const signal = AbortSignal.timeout(8000);
  try {
    const res = await fetch(lists[kind], { headers, signal, cache: "no-store", redirect: "manual" });
    if (res.status === 429 || (res.status === 403 && res.headers.get("x-ratelimit-remaining") === "0"))
      return failed("rate-limited");
    if (res.status === 401 || res.status === 403) return failed("permission-denied");
    if (!res.ok || res.redirected) return failed("unavailable");
    const value: unknown = await res.json();
    if (!value || typeof value !== "object" || !("workflow_runs" in value) ||
        !Array.isArray(value.workflow_runs) || !value.workflow_runs.every(r => safeRun(r) !== null))
      return failed("invalid");
    return { state: value.workflow_runs.length ? "available" : "empty", value };
  } catch (error) {
    if (signal.aborted || (error instanceof Error && error.name === "TimeoutError")) return failed("timeout");
    return failed(error instanceof SyntaxError ? "invalid" : "unavailable");
  }
}

async function readJson(url: string): Promise<unknown> {
  const res = await fetch(url, { headers: githubHeaders, redirect: "error", signal: AbortSignal.timeout(8000), cache: "no-store" });
  if (!res.ok) throw new Error("upstream_status_" + res.status);
  return res.json();
}
function safeRun(value: unknown) {
  if (!value || typeof value !== "object") return null;
  const r = value as Partial<Run>;
  if (typeof r.name !== "string" || typeof r.id !== "number") return null;
  return {
    id: r.id, name: r.name, status: String(r.status || "unknown"),
    conclusion: r.conclusion === null ? null : String(r.conclusion || "unknown"),
    createdAt: typeof r.created_at === "string" ? r.created_at : null,
    sha: typeof r.head_sha === "string" ? r.head_sha.slice(0,12) : null,
    url: typeof r.html_url === "string" && /^https:\/\/github\.com\/elevatorhelp\/elevator-help\/actions\/runs\/\d+$/.test(r.html_url) ? r.html_url : null,
  };
}
export async function GET(request: Request) {
  const auth = await authorizeAdminRequest(request, {
    secret: process.env.CLERK_SECRET_KEY,
    allowedIds: process.env.ADMIN_USER_IDS,
  });
  const headers = { "Cache-Control": "private, no-store, max-age=0", "X-Content-Type-Options": "nosniff" };
  if (!auth.ok) return NextResponse.json({ error: auth.status === 503 ? "Admin access is not configured" : "Access denied" }, { status: auth.status, headers });

  try {
    // Optional read-only D1 summary. If Worker context/binding is absent, report N/A.
    let archiveInventory = null;
    let activeQuestionUsers = null;
    try {
      const { env } = getCloudflareContext();
      const db = (env as unknown as { CORTEX_DB?: Parameters<typeof readPublishedEvidenceInventory>[0] }).CORTEX_DB;
      if (db) [archiveInventory, activeQuestionUsers] = await Promise.all([
        // A missing archive table must not erase independently available usage metrics.
        readPublishedEvidenceInventory(db).catch(() => null),
        // A missing quota table must not erase independently available archive metrics.
        readActiveQuestionUsers(db as unknown as Parameters<typeof readActiveQuestionUsers>[0]).catch(() => null),
      ]);
    } catch {
      archiveInventory = null;
      activeQuestionUsers = null;
    }
    const token = process.env.GITHUB_ACTIONS_READ_TOKEN?.trim();
    const [recent, prRaw, edgeTraffic, dedicated] = await Promise.all([
      // GitHub outage or rate limit must not blank independent D1/Cloudflare metrics.
      readList("recent", token),
      // PR63 is optional dashboard context: an upstream 404/403/timeout must not hide all other metrics.
      readJson("https://api.github.com/repos/" + repo + "/pulls/63").catch(() => null),
      readEdgeTraffic({
        zoneId: process.env.CLOUDFLARE_ZONE_ID,
        token: process.env.CLOUDFLARE_ANALYTICS_TOKEN,
      }),
      // Dedicated workflow endpoint: numerous unrelated CI runs must not hide archive sync.
      readList("archive", token),
    ]);
    const runsRaw = recent.value;
    const archiveRunsRaw = dedicated.value;
    const list = runsRaw && typeof runsRaw === "object" && Array.isArray((runsRaw as {workflow_runs?:unknown[]}).workflow_runs)
      ? (runsRaw as {workflow_runs:unknown[]}).workflow_runs : [];
    const runs = list.map(safeRun).filter((r): r is NonNullable<typeof r> => r !== null);
    const pr = prRaw && typeof prRaw === "object" ? prRaw as Record<string, unknown> : {};
    const head = pr.head && typeof pr.head === "object" ? pr.head as Record<string, unknown> : {};
    const archiveRuns = archiveRunsRaw && typeof archiveRunsRaw === "object" &&
      Array.isArray((archiveRunsRaw as { workflow_runs?: unknown[] }).workflow_runs)
        ? (archiveRunsRaw as { workflow_runs: unknown[] }).workflow_runs
            .map(safeRun).filter((r): r is NonNullable<typeof r> => r !== null)
        : [];
    const archive = archiveRuns[0] || runs.find(r => r.name.startsWith("Live Archive sync")) || null;
    // Only the dedicated workflow response can establish snapshot provenance.
    const { metrics: archiveRunMetrics, ...archiveSnapshot } = await readArchiveSnapshot(
      archiveRunsRaw, { token }
    );
    const deploy = runs.find(r => r.name === "Deploy production") || null;
    const build = runs.find(r => r.name === "Build Check") || null;
    return NextResponse.json({
      checkedAt: new Date().toISOString(),
      actions: { access: token ? "configured" : "not configured (public only)", recent: recent.state, archive: dedicated.state },
      deploy, build, archive,
      archiveSource: archiveRuns[0] ? "dedicated" : archive ? "recent" : "none",
      pr63: { draft: pr.draft === true, state: typeof pr.state === "string" ? pr.state : "unknown",
        sha: typeof head.sha === "string" ? head.sha.slice(0,12) : null,
        url: "https://github.com/elevatorhelp/elevator-help/pull/63" },
      recentRuns: runs.slice(0, 12),
      edgeTraffic,
      archiveInventory,
      archiveRunMetrics, archiveSnapshot,
      activeQuestionUsers,
      agents: { worker: "not_connected", supervisor: "not_connected", manager: "not_connected" },
      metrics: { users: null, requests: null, latencyP95: null, geminiCost: null, archiveProgress: null },
      sources: { github: runsRaw ? "GitHub Actions REST API" : "GitHub Actions REST API unavailable; workflow status may be incomplete", agents: "not connected", usage: "not instrumented" },
    }, { headers });
  } catch {
    return NextResponse.json({ error: "GitHub status temporarily unavailable" }, { status: 502, headers });
  }
}
