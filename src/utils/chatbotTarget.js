// Only the deployed staging origin opts in. The gateway accepts published
// questions without a dashboard login or a production client credential.
export function chatbotTarget(origin, { dev, apiBase, token }) {
  if (origin === "https://new.digitalsanskritguru.com") {
    return { url: "https://cross-platform-chatbot.ai.vyoma.org/staging-chat/v1/chat", token: "" };
  }
  return { url: dev ? "/chatbot-api/v1/chat" : apiBase + "/v1/chat", token };
}
