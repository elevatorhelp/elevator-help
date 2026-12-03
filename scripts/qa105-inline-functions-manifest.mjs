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
const re=/(?:[A-Za-z_$][\w$]*)\(this\.([A-Za-z_$][\w$]*[Mm]anifest[A-Za-z_$\w]*)\)/g;
const candidates=[...window.matchAll(re)].filter(m=>/function|config/i.test(m[1]));
if(candidates.length!==1) {
 console.log("QA105_MANIFEST_METHOD_CONTEXT",window.slice(0,600));
 throw Error("UNEXPECTED_MANIFEST_CALL_COUNT_"+candidates.length);
}
const m=candidates[0];
const offset=start+m.index;
source=source.slice(0,offset)+"("+JSON.stringify(data)+")"+source.slice(offset+m[0].length);
fs.writeFileSync(file,source);
console.log("PASS:QA105_EXACT_GENERATED_FUNCTIONS_MANIFEST_INLINED");
