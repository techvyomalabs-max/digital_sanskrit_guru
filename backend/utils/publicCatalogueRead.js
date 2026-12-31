const {createHmac, timingSafeEqual} = require("node:crypto");

// This proof only bypasses the application cache on existing public GETs.
// It grants no additional fields, visibility or access to protected routes.
function freshPublicRead(req, res, env = process.env) {
  if (env.VYOMA_CHATBOT_REALTIME_PUBLIC_CONTENT !== "true") return false;
  const key = env.VYOMA_CHATBOT_CHANGE_KEY?.trim();
  const proof = req.headers?.["x-vyoma-catalogue-read"];
  if (!key || key.length < 32 || typeof proof !== "string" || !/^[a-f0-9]{64}$/.test(proof)) return false;
  const expected = createHmac("sha256", key).update("public-catalogue-read:dsg").digest();
  if (!timingSafeEqual(expected, Buffer.from(proof, "hex"))) return false;
  res.setHeader("X-Vyoma-Catalogue-Fresh", "1");
  return true;
}

module.exports = {freshPublicRead};
