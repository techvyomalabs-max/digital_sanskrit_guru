import { overviewQuery, publicReferences } from "../../backend/utils/searchOverview.mjs";
import { getPrivateTopicReply, parseChatMarkdown } from "./chatbotApi.js";
import { productPath } from "./productLink.js";

export function getOverviewQuery(raw) {
  const query = overviewQuery(raw);
  return query && !getPrivateTopicReply(query) ? query : "";
}

// Render the answer as text. Only the separate, validated citations are clickable.
// A Markdown link must point to one of those citations, never just a related hit.
function answerText(message, sources) {
  let valid = true;
  function inline(segments) {
    return segments.map(segment => {
      if (segment.children) return inline(segment.children);
      if (segment.type !== "link") return segment.text;
      const source = sources.find(ref => ref.url === segment.url);
      if (!source) {
        valid = false;
        return "";
      }
      return segment.text === segment.url ? source.title : segment.text;
    }).join("");
  }
  const text = parseChatMarkdown(message).map(block => {
    if (block.type === "paragraph") return inline(block.segments);
    return block.items.map((item, i) =>
      (block.type === "numbers" ? (i + 1) + ". " : "• ") + inline(item)
    ).join("\n");
  }).join("\n\n");
  return valid && !/https?:\/\/|<[^>]+>/i.test(text) ? text.trim() : "";
}

export function readOverview(data, products) {
  if (typeof data?.message !== "string" || data.message.length > 4000) return null;
  const sources = publicReferences(data.sources);
  if (!sources.length) return null;

  // The assistant's index can lag behind a catalogue edit or a product withdrawal.
  const paths = new Set(products.map(productPath));
  for (const ref of sources) {
    if (ref.platform_id !== "dsg") continue;
    const path = new URL(ref.url).pathname.replace(/\/$/, "");
    if (path.startsWith("/product/") && !paths.has(path)) return null;
  }

  const text = answerText(data.message, sources);
  if (!text) return null;
  return { text, sources, related: publicReferences(data.related).filter(ref => ref.platform_id !== "dsg") };
}
