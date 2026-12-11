import { request } from "node:https";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { stripTypeScriptTypes } from "node:module";
import { hasAttributedWebSpan } from "../app/lib/web-grounding-proof.ts";

const quote = value => JSON.stringify(value).replaceAll("<", "\\u003c");

function rendersInChrome(markup) {
  const renderer = stripTypeScriptTypes(readFileSync(new URL("../app/lib/google-search-suggestions.ts", import.meta.url), "utf8"))
    .replace("export function googleSuggestionsFragment", "function googleSuggestionsFragment");
  const source = renderer + "\n" +
    "const markup=" + quote(markup) + ";\n" +
    "const fragment=googleSuggestionsFragment(markup,document);" +
    "if(fragment){const host=document.body.appendChild(document.createElement('div'));" +
    "const root=host.attachShadow({mode:'open'}); root.append(fragment);" +
    "const links=[...root.querySelectorAll('a')];" +
    "if(links.length&&links.every(a=>a.getBoundingClientRect().width>0&&a.getBoundingClientRect().height>0))" +
    "document.body.appendChild(document.createElement('output')).textContent='QA_WIDGET_VISIBLE';}";
  const html = '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'"><body><script>' + source + '</script>';
  const dir = mkdtempSync(join(tmpdir(), "qa-grounding-chrome-"));
  const childEnv = {...process.env};
  delete childEnv.QA_GEMINI_KEY;
  try {
    const run = spawnSync("google-chrome", ["--headless", "--no-sandbox", "--disable-dev-shm-usage",
      "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND", "--no-first-run",
      "--user-data-dir="+dir, "--dump-dom", "data:text/html;base64,"+Buffer.from(html).toString("base64")],
      {env:childEnv, encoding:"utf8", timeout:16000, maxBuffer:512000});
    return run.status === 0 && run.stdout.includes("<output>QA_WIDGET_VISIBLE</output>");
  } finally { rmSync(dir,{recursive:true,force:true}); }
}

if (process.argv[2] === "--self-check") {
  const fixture = '<style>.chip { margin: 3px; }</style><div><a class="chip" href="https://www.google.com/search?q=example">Example</a></div>';
  if (!rendersInChrome(fixture) || rendersInChrome("<div>Empty</div>")) {
    console.error("PREFLIGHT_BROWSER_FAILED: no provider request attempted");
    process.exit(1);
  }
  console.info("PREFLIGHT_OK: exact preview renderer visible; no provider request attempted");
  process.exit(0);
}

const key = process.env.QA_GEMINI_KEY;
if (!key) { console.error("NO_ISOLATED_KEY: no provider request attempted"); process.exit(1); }
const model = "gemini-3.6-flash";
const data = JSON.stringify({
  contents:[{role:"user",parts:[{text:"Please use Google Search to find the official EUR-Lex page for Directive 2014/33/EU. Use one narrowly focused public query. In one or two sentences, identify the publishing platform and the document number. Do not give engineering, safety or legal-applicability guidance."}]}],
  tools:[{google_search:{}}],
  generationConfig:{temperature:0.25,maxOutputTokens:3000},
});

async function oneRequest() {
  return new Promise((resolve,reject) => {
    const req=request({
      hostname:"generativelanguage.googleapis.com",
      path:"/v1beta/models/"+model+":generateContent",
      method:"POST", agent:false,
      headers:{"content-type":"application/json","content-length":Buffer.byteLength(data),"x-goog-api-key":key},
    }, response => {
      let body="";
      response.setEncoding("utf8");
      response.on("data", chunk=>{body+=chunk;if(body.length>1000000)response.destroy();});
      response.on("error",reject);
      response.on("end",()=>resolve({status:response.statusCode,body}));
    });
    req.on("error",reject);
    req.setTimeout(30000,()=>req.destroy());
    console.info("ONE_REQUEST_ATTEMPT");
    req.end(data);
  });
}

let result;
try { result=await oneRequest(); }
catch { console.error("ONE_ATTEMPT_TRANSPORT_ERROR: no retry");process.exit(1); }
if (result.status !== 200) { console.error("PROVIDER_HTTP_" + result.status + ": no retry");process.exit(1); }
let payload;
try { payload=JSON.parse(result.body); } catch { console.error("PROVIDER_RESPONSE_INVALID");process.exit(1); }
const c=payload?.candidates?.[0];
const meta=c?.groundingMetadata;
const parts=Array.isArray(c?.content?.parts) ? c.content.parts.map(p=>typeof p?.text==="string"&&!p?.thought?p.text:"") : [];
const widget=meta?.searchEntryPoint?.renderedContent;
const attributed=hasAttributedWebSpan(parts,meta);
const render=typeof widget==="string" && widget.length<=64000 && widget.length>0 && rendersInChrome(widget);
const usage=payload?.usageMetadata??{};
console.info(JSON.stringify({
  model, httpStatus:result.status, answerPresent:parts.join("").trim().length>0,
  attributed, searchEntryPointPresent:typeof widget==="string"&&widget.length>0, exactUiRendered:render,
  inputTokens:Number(usage.promptTokenCount)||0, outputTokens:Number(usage.candidatesTokenCount)||0,
  thinkingTokens:Number(usage.thoughtsTokenCount)||0,
  surfacedSearchQueries:Array.isArray(meta?.webSearchQueries)?meta.webSearchQueries.length:0,
}));
if (!attributed || !render) process.exitCode=1;
