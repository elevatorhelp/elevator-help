export function qa105RouteIsValid(route:any,fixture:{code:string;section:string;language:string}):boolean{
 if(!route||route.evidenceNeed!=="internal"||route.intent==="standard"||
    route.needsClarification||route.questionLanguage!==fixture.language||
    typeof route.normalizedQuestion!=="string")return false;
 const normalized=route.normalizedQuestion.normalize("NFKC").toUpperCase();
 return normalized.includes(fixture.code.toUpperCase())&&normalized.includes(fixture.section.toUpperCase());
}
