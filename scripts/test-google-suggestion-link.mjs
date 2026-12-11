import assert from "node:assert/strict";
import { isGoogleSuggestionLink } from "../app/lib/google-search-suggestions.ts";

assert.equal(isGoogleSuggestionLink("https://www.google.com/search?q=preview"), true);
assert.equal(isGoogleSuggestionLink("https://vertexaisearch.cloud.google.com/grounding-api-redirect/ExampleOpaqueToken_a-9"), true);
assert.equal(isGoogleSuggestionLink("https://vertexaisearch.cloud.google.com/"), false);
assert.equal(isGoogleSuggestionLink("https://vertexaisearch.cloud.google.com/grounding-api-redirect/Example?q=extra"), false);
assert.equal(isGoogleSuggestionLink("https://vertexaisearch.cloud.google.com/grounding-api-redirect/"), false);
assert.equal(isGoogleSuggestionLink("https://example.com/grounding-api-redirect/Example"), false);
console.log("PASS: direct Google suggestions and official opaque provider redirects are accepted; other routes are refused.");
