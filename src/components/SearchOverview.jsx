import { useEffect, useMemo, useState } from "react";
import { ArrowUpRight, ChevronDown, Sparkles } from "lucide-react";
import { Link } from "react-router-dom";
import { apiBaseUrl } from "../lib/api";
import { readOverview } from "../utils/searchOverview";
import { detectIndicScript } from "../utils/indicSearch";
import { isSearchOverviewEnabled } from "../utils/chatbotEnabled";
import { relatedReferences } from "../../backend/utils/searchOverview.mjs";

const labels = {
  English: ["AI Overview", "Preparing an overview…", "Sources", "On other Vyoma sites"],
  Hindi: ["AI सारांश", "सारांश तैयार हो रहा है…", "स्रोत", "व्योम की अन्य साइटों पर"],
  Sanskrit: ["AI सारांशः", "सारांशः सज्जीक्रियते…", "स्रोतांसि", "व्योमस्य अन्येषु जालस्थलेषु"],
  Kannada: ["AI ಸಾರಾಂಶ", "ಸಾರಾಂಶ ಸಿದ್ಧವಾಗುತ್ತಿದೆ…", "ಮೂಲಗಳು", "ವ್ಯೋಮದ ಇತರ ತಾಣಗಳಲ್ಲಿ"],
  Tamil: ["AI சுருக்கம்", "சுருக்கம் தயாராகிறது…", "ஆதாரங்கள்", "வியோமாவின் பிற தளங்களில்"],
  Telugu: ["AI సారాంశం", "సారాంశం సిద్ధమవుతోంది…", "మూలాలు", "వ్యోమ ఇతర సైట్లలో"]
};

function References({ title, items }) {
  if (!items.length) return null;
  return (
    <div className="search-overview-links">
      <strong>{title}</strong>
      {items.map(ref => {
        const url = new URL(ref.url);
        return ref.platform_id === "dsg" ? (
          <Link key={ref.url} to={url.pathname}>{ref.title}</Link>
        ) : (
          <a key={ref.url} href={ref.url} target="_blank" rel="noopener noreferrer">
            {ref.title} · {url.hostname} <ArrowUpRight size={14} aria-hidden="true" />
          </a>
        );
      })}
    </div>
  );
}

function useSearchResponse(query, resource, timeoutMs) {
  const [result, setResult] = useState();
  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      controller.abort();
      setResult(null);
    }, timeoutMs);

    // Coalesce rapid navigation and React Strict Mode's initial effect replay.
    const start = setTimeout(async () => {
      try {
        const response = await fetch(apiBaseUrl + "/api/search/" + resource, {
          method: "POST",
          credentials: "omit",
          referrerPolicy: "no-referrer",
          cache: "no-store",
          redirect: "error",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ query }),
          signal: controller.signal
        });
        const data = response.status === 200 ? await response.json() : null;
        if (!controller.signal.aborted) setResult(data);
      } catch {
        if (!controller.signal.aborted) setResult(null);
      } finally {
        clearTimeout(timeout);
      }
    }, 150);
    return () => {
      clearTimeout(start);
      clearTimeout(timeout);
      controller.abort();
    };
  }, [query, resource, timeoutMs]);
  return result;
}

// The page keys this component by query. Changing the department or sort
// keeps both requests alive and returning to All restores the same results.
export default function SearchOverview({ query, products, language, filtered }) {
  // An empty or failed product catalogue supplies no local language hint.
  const locale = language || detectIndicScript(query).language;
  const [title, loading, sources, related] = labels[locale] || labels.English;
  const catalogue = useSearchResponse(query, "related", 5500);
  const ask = isSearchOverviewEnabled && Boolean(products);
  const answer = useSearchResponse(ask ? query : "", "overview", 15000);
  const result = useMemo(() => products && readOverview(answer, products), [answer, products]);
  const links = relatedReferences(catalogue?.related, result?.sources);
  if (filtered) return null;
  return (
    <>
      {ask && answer === undefined && <div className="search-overview-loading" role="status">{loading}</div>}
      {result && (
        <details className="search-overview" open>
          <summary>
            <Sparkles size={18} aria-hidden="true" /> {title}
            <ChevronDown size={18} aria-hidden="true" />
          </summary>
          <div className="search-overview-body">
            <p dir="auto">{result.text}</p>
            <References title={sources} items={result.sources} />
          </div>
        </details>
      )}
      {links.length > 0 && (
        <section className="search-related" aria-label={related}>
          <References title={related} items={links} />
        </section>
      )}
    </>
  );
}
