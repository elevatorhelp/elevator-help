#!/usr/bin/env bash
# Issue105 isolated bounded paid test; same runtime as verified run 39.
set -Eeuo pipefail
umask 077
[[ "${GITHUB_ACTIONS:-}" == true &&
   "${GITHUB_EVENT_NAME:-}" == workflow_dispatch &&
   "${GITHUB_REF:-}" == refs/heads/qa/issue105-ordinary-ask-zero-model &&
   "${QA105_POSITIVE_CONFIRMATION:-}" == QA105_APPROVE_FOUR_GEMINI_CALLS &&
   -z "${QA105_PAID_APPROVAL:-}" &&
   -z "${QA105_PAID_GEMINI_KEY:-}" &&
   -z "${GEMINI_API_KEY:-}" &&
   -z "${GEMINI_BENCHMARK_API_KEY:-}" &&
   -z "${CLERK_SECRET_KEY:-}" &&
   -n "${QA105_ORDINARY_GEMINI_KEY:-}" ]] || {
 echo "::error::QA105_POSITIVE_CONTEXT_DENIED";exit 1
}
for key in CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID RUNNER_TEMP
 do [[ -n "$(printenv "$key")" ]] || {
 echo "::error::QA105_POSITIVE_QA_ENV_MISSING";exit 1; }; done
test -s .open-next/worker.js
ROOT="$(mktemp -d "$RUNNER_TEMP/qa105-clerk-test.XXXXXXXX")"
export QA105_PRIVATE_DEV_VARS="$ROOT/.dev.vars"
source scripts/qa-issue106-worker-process-group.sh
pid=""
cleanup(){
 local rc="$?"
 trap - EXIT
 [[ -z "$pid" ]] || qa106_stop_worker_group "$pid" || rc=1
 rm -f .dev.vars
 rm -rf "$ROOT"
 exit "$rc"
}
trap cleanup EXIT
[[ ! -e .dev.vars && ! -L .dev.vars ]] || {
 echo "::error::QA105_POSITIVE_EXISTING_DEV_VARS_DENIED";exit 1
}
node scripts/qa105-ordinary-ask-paid.mjs preflight
node scripts/qa105-ordinary-ask-paid.mjs prepare-vars
ln -s "$QA105_PRIVATE_DEV_VARS" .dev.vars
# Run the Worker locally with explicit remote QA bindings, rather than legacy
# whole-worker remote preview. Keep the compatibility date and all QA IDs.
node - "$ROOT/wrangler.qa.json" <<'JS'
const fs=require("node:fs"),path=require("node:path");
const c=JSON.parse(fs.readFileSync("wrangler.qa-pr100-v2.json","utf8"));
if(c.d1_databases.length!==1||c.d1_databases[0].database_id!=="02716877-15e3-4478-9e24-f1ba6e5dfb00"||c.vectorize.map(v=>v.index_name).join(",")!=="elevator-help-staging-test,elevator-help-staging-test-v2")throw Error("QA_BINDINGS_DENIED");
c.main=path.resolve(c.main);c.assets.directory=path.resolve(c.assets.directory);
delete c.$schema;
for(const b of [...c.d1_databases,...c.vectorize])b.remote=true;
delete c.ai;
fs.writeFileSync(process.argv[2],JSON.stringify(c),{mode:0o600});
JS

# No real Clerk secret or JWT on process command lines. QA-only bindings.
pid="$(qa106_spawn_worker_group "$ROOT/worker.log" \
 npx wrangler dev --config "$ROOT/wrangler.qa.json" \
 --ip 127.0.0.1 --port 8797)"
qa106_assert_worker_group "$pid"
# On the first request the Worker can return 503 while cold-starting;
# the preflight remains model-free and avoids exposing any authorization.
ready=0
last_code=none
for i in $(seq 1 30);do
  code="$(curl -sS --max-time 4 -o "$ROOT/readiness-response" -w '%{http_code}' \
   -X POST -H 'Content-Type: application/json' \
   --data '{"question":"Was bedeutet QA-4711 im Abschnitt QA-1.2.3?"}' \
   http://127.0.0.1:8797/api/ask 2>/dev/null || true)"
  if [[ "$code" != "$last_code" ]]; then
    printf "QA105_STARTUP_HTTP_STATUS=%s\n" "${code:-000}"
    last_code="$code"
  fi
  if [[ "$code" == 401 ]];then ready=1;break;fi
  if [[ "$code" == 500 && "$i" -gt 10 ]];then break;fi
  if ! kill -0 "$pid" 2>/dev/null;then break;fi
  sleep 2
done
[[ "$ready" == 1 ]] || {
 # Output fixed diagnostic labels only, never raw logs or secrets.
 python3 - "$ROOT/worker.log" "$ROOT/readiness-response" <<'PY'
import re,sys,json,os
s=open(sys.argv[1],errors="replace").read()
body=open(sys.argv[2],errors="replace").read() if os.path.exists(sys.argv[2]) else ""
try:
 obj=json.loads(body)
 print("QA105_RESPONSE_JSON_OBJECT="+str(isinstance(obj,dict)).lower())
except Exception: print("QA105_RESPONSE_JSON_OBJECT=false")
# Only emit fixed labels, not arbitrary response or error strings.
for label,pattern in [("CONTEXT_MISSING",r"getCloudflareContext|Cloudflare context|cloudflare context"),("CONFIG_DENIED",r"QA configuration denied"),("AUTH_CONFIG",r"authentication.{0,30}configur|CLERK_SECRET_KEY"),("NEXT_INTERNAL",r"Internal Server Error|NEXT_HTTP_ERROR"),("MODULE_ERROR",r"Cannot find module|Module not found"),("TYPE_ERROR",r"TypeError|is not a function|Cannot read properties"),("REFERENCE_ERROR",r"ReferenceError|is not defined"),("CF_1101",r"1101|Worker threw exception"),("CF_1102",r"1102|resource limit"),("COMPATIBILITY",r"compatibility.flag|compatibility.date|nodejs_compat"),("OPENNEXT",r"OpenNext|open-next"),("ASSETS",r"ASSETS|asset binding"),("ASK_FAILURE",r"ASK_FAILURE"),("ENV_ERROR",r"process.env|environment variable"),("CRYPTO",r"crypto|subtle"),("DYNAMIC_IMPORT",r"dynamic import|import\(\)")]:
 if re.search(pattern,body,re.I):print("QA105_RESPONSE_"+label)

for label,pattern in [
 ("REMOTE_DEV_UNSUPPORTED",r"remote.{0,60}(?:not supported|deprecated|removed|unsupported)"),
 ("REMOTE_SESSION_ERROR",r"(?:remote preview|preview session|remote session).{0,80}(?:failed|error|unable)"),
 ("CONFIG_ERROR",r"(?:invalid configuration|configuration file|unknown argument|unrecognized argument)"),
 ("WORKER_START_ERROR",r"(?:failed to start|unable to start|runtime failed|startup failed)"),
 ("BINDING_ERROR",r"(?:binding.{0,60}(?:error|failed|not found|missing)|no such binding)"),
 ("BUILD_ERROR",r"(?:build failed|could not resolve|module not found|cannot find module)"),
 ("AUTH_ERROR",r"(?:authentication error|unauthorized|permission denied|invalid api token)"),
 ("CLOUDFLARE_API_ERROR",r"(?:cloudflare api.{0,60}(?:failed|error)|request to the cloudflare api)"),
 ("LISTEN_READY",r"(?:ready on|listening on|started server)"),
 ("NETWORK_ERROR",r"(?:econnrefused|etimedout|enotfound|fetch failed)"),
 ("JS_EXCEPTION",r"(?:TypeError|ReferenceError|SyntaxError|Unhandled Promise Rejection)"),
 ("VARS_WARNING",r"(?:\.dev\.vars|environment variables).{0,80}(?:not found|missing|invalid|failed)")
]:
 if re.search(pattern,s,re.I):print("QA105_STARTUP_"+label)
print("QA105_STARTUP_LOG_PRESENT="+str(bool(s.strip())).lower())

PY
 echo "::error::QA105_POSITIVE_AUTH_WORKER_NOT_READY";exit 1
}
node scripts/qa105-ordinary-ask-paid.mjs probe
echo "PASS:QA105_ORDINARY_ASK_PAID_FINISHED"
