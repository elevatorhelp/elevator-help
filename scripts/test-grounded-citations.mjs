import assert from "node:assert/strict";
import {buildGroundedCitations} from "../app/lib/grounded-citations.ts";
const evidence=[
 {text:"QA-4711 is a synthetic reference in QA-1.2.3.",citation:{title:"private/folder/Fixture A.pdf",page:1}},
 {text:"MOCK-DOOR-12 is a synthetic reference in QA-2.4.6.",citation:{title:"Fixture A.pdf",page:2}},
 {text:"A semantic result without verified page metadata."},
];
const de={index:1,quote:evidence[0].text};
const it={index:2,quote:evidence[1].text};
assert.deepEqual(buildGroundedCitations(evidence,[de,de],"Was bedeutet QA-4711 in QA-1.2.3?"),[{title:"Fixture A.pdf · p. 1 · § 1.2.3",page:1,section:"1.2.3"}]);
assert.deepEqual(buildGroundedCitations(evidence,[it],"Cosa indica MOCK-DOOR-12 in QA-2.4.6?"),[{title:"Fixture A.pdf · p. 2 · § 2.4.6",page:2,section:"2.4.6"}]);
assert.deepEqual(buildGroundedCitations(evidence,[{...de,index:2},{...de,index:0},{...de,quote:"invented technical instruction"},{index:3,quote:evidence[2].text}],"QA-1.2.3"),[]);
assert.deepEqual(buildGroundedCitations(evidence,[de],"QA-9.9.9"),[{title:"Fixture A.pdf · p. 1",page:1}]);
assert.deepEqual(buildGroundedCitations([{...evidence[0],citation:{title:"Fixture A.pdf",page:0}}],[de],"QA-1.2.3"),[]);
console.log("PASS:GROUNDED_CITATIONS_EXACT_PAGE_SECTION_AND_NO_FABRICATION");
