import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const ask=readFileSync("app/api/ask/route.ts","utf8");
const cfg=JSON.parse(readFileSync("wrangler.qa-pr100-v2.json","utf8"));
assert.equal(cfg.vars?.QA106_ISOLATED_BINDINGS,"qa106-pr100-v2-only");
assert.equal(cfg.vars?.GEMINI_MAX_CALLS_PER_INGEST_REQUEST,"0");
const key=ask.indexOf("const key = process.env.GEMINI_API_KEY;");
const isolated=ask.indexOf('QA106_ISOLATED_BINDINGS === "qa106-pr100-v2-only"');
const exit=ask.indexOf('diagnosticCode: "QA106_ISOLATED_NO_MODEL"');
const keyless=ask.indexOf("if (!key) {",exit);
assert.ok(key>0&&isolated>key&&exit>isolated&&keyless>exit,
 "The dedicated isolated QA 503 must precede the general keyless path");
assert.match(ask.slice(isolated,keyless),/status: 503/);
assert.match(ask.slice(keyless),/AI is not configured\.[\s\S]{0,80}status: 503/);
assert.doesNotMatch(ask,/proxyProductionAnswer|https:\/\/elevator\.help\/api\/ask|X-Elevator-Preview-Proxy/iu);
console.log("PASS:QA106_ISOLATED_AND_KEYLESS_ASK_FAIL_CLOSED_NO_PRODUCTION_PROXY");
