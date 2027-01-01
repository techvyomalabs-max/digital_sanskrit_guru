const test = require("node:test");
const assert = require("node:assert/strict");

test("only the exact staging origin uses the preview, without the public client token", async () => {
  const { chatbotTarget } = await import("../../src/utils/chatbotTarget.js");
  const config = { apiBase: "https://example.org", token: "fixture", dev: false };
  const stage = "https://new.digitalsanskritguru.com";
  for (const dev of [false, true]) {
    assert.deepEqual(chatbotTarget(stage, { ...config, dev }), {
      url: "https://cross-platform-chatbot.ai.vyoma.org/staging-chat/v1/chat", token: ""
    });
  }
  for (const origin of ["https://digitalsanskritguru.com", "https://www.digitalsanskritguru.com", stage + ".example.org", "http://new.digitalsanskritguru.com", undefined]) {
    assert.deepEqual(chatbotTarget(origin, config), { url: "https://example.org/v1/chat", token: "fixture" });
  }
  assert.equal(chatbotTarget("http://localhost:5173", { ...config, dev: true }).url, "/chatbot-api/v1/chat");
});
