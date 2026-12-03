import fs from "node:fs";
import path from "node:path";
// QA-only generated bundle patch. Never substitute an empty manifest,
// skip middleware, or modify the installed framework/security checks.
if(process.env.QA105_MANIFEST_PATCH_TEST!=="true")throw Error("QA_ONLY");
const root=".open-next/server-functions/default";
const file=path.join(root,"handler.mjs");
const manifestPath=".next/server/functions-config-manifest.json";
const data=JSON.parse(fs.readFileSync(manifestPath,"utf8"));
if(!data||typeof data!=="object"||Array.isArray(data))throw Error("INVALID_MANIFEST");
let source=fs.readFileSync(file,"utf8");
// Restrict to the getMiddlewareConfig method and the manifest require.
// Capture the actual minified loader identifier, not an arbitrary call.
const method=/getMiddlewareConfig\s*\(\)\s*\{/g;
const hits=[...source.matchAll(method)];
if(hits.length!==1)throw Error("UNEXPECTED_METHOD_COUNT_"+hits.length);
const start=hits[0].index+hits[0][0].length;
const window=source.slice(start,start+1800);
// Exact expression observed in run 37, scoped to getMiddlewareConfig.
const expression='require((0,_path.join)(this.distDir,"server",_constants.FUNCTIONS_CONFIG_MANIFEST))';
const first=window.indexOf(expression);
if(first<0||window.indexOf(expression,first+expression.length)!==-1||
   !window.slice(first+expression.length).startsWith('.functions["/_middleware"]'))
 throw Error("QA105_MANIFEST_EXPRESSION_NOT_UNIQUE_OR_CHANGED");
if(!data.functions||typeof data.functions!=="object"||Array.isArray(data.functions))
 throw Error("QA105_MANIFEST_FUNCTIONS_INVALID");
const offset=start+first;
source=source.slice(0,offset)+"("+JSON.stringify(data)+")"+source.slice(offset+expression.length);
fs.writeFileSync(file,source);
console.log("PASS:QA105_EXACT_GENERATED_FUNCTIONS_MANIFEST_INLINED");
