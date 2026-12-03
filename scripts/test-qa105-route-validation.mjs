import assert from "node:assert/strict";
import {qa105RouteIsValid as valid} from "../app/lib/qa105-route-validation.ts";
const fixture={code:"MOCK-DOOR-12",section:"QA-2.4.6",language:"it"};
const route={intent:"documentation",evidenceNeed:"internal",questionLanguage:"it",needsClarification:false,normalizedQuestion:"Spiegare il significato di MOCK-DOOR-12 nella sezione QA-2.4.6."};
assert.equal(valid(route,fixture),true);
for(const patch of [{normalizedQuestion:"MOCK-DOOR-12"},{normalizedQuestion:"QA-2.4.6"},{intent:"standard"},{questionLanguage:"de"},{needsClarification:true},{evidenceNeed:"direct"}])assert.equal(valid({...route,...patch},fixture),false);
console.log("PASS:QA105_ROUTER_NORMALIZATION_PRESERVES_FIXTURE_REFERENCES");
