const {test} = require("node:test");
const assert = require("node:assert/strict");
const {createHmac} = require("node:crypto");
const {freshPublicRead} = require("../utils/publicCatalogueRead");

test("fresh public reads require an explicit opt-in and a separate purpose proof", () => {
  const key = "k".repeat(36);
  const proof = createHmac("sha256", key).update("public-catalogue-read:dsg").digest("hex");
  const env = {VYOMA_CHATBOT_CHANGE_KEY: key};
  const request = value => ({headers: {"x-vyoma-catalogue-read": value}});
  const headers = {};
  const response = {setHeader: (k,v) => {headers[k] = v;}};
  assert.equal(freshPublicRead(request(proof), response, env), false);
  env.VYOMA_CHATBOT_REALTIME_PUBLIC_CONTENT = "true";
  for (const invalid of [undefined, "bad", "0".repeat(64), key]) {
    assert.equal(freshPublicRead(request(invalid), response, env), false);
  }
  assert.deepEqual(headers, {});
  assert.equal(freshPublicRead(request(proof), response, env), true);
  assert.equal(headers["X-Vyoma-Catalogue-Fresh"], "1");
});
