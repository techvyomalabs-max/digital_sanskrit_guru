// Lets other parts of the site talk to the AI chat assistant without loading its code.
// The phone menu's "Ask AI" opens it; the widget reports an unread reply back.

export const CHAT_OPEN_EVENT = "dsg:open-chat";
export const CHAT_UNREAD_EVENT = "dsg:chat-unread";

// The widget loads lazily, so a tap that comes before it has loaded is remembered
let openRequested = false;

export function openChatAssistant() {
  openRequested = true;
  window.dispatchEvent(new Event(CHAT_OPEN_EVENT));
}

/** True once if "Ask AI" was tapped before the widget was listening. */
export function takeChatOpenRequest() {
  const requested = openRequested;
  openRequested = false;
  return requested;
}

export function reportChatUnread(hasUnread) {
  window.dispatchEvent(new CustomEvent(CHAT_UNREAD_EVENT, { detail: Boolean(hasUnread) }));
}
