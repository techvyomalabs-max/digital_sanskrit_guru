import { useEffect, useState } from "react";
import { ArrowUpRight, ChevronDown, Sparkles } from "lucide-react";
import { Link } from "react-router-dom";
import { apiBaseUrl } from "../lib/api";
import { readOverview } from "../utils/searchOverview";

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

// Keyed by the submitted query. Sort and department changes keep this instance
// alive, so returning to All restores the same answer without a second request.
export default function SearchOverview({ query, products, language, filtered }) {
  const [result, setResult] = useState(undefined);
  const [title, loading, sources, related] = labels[language] || labels.English;

  useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      controller.abort();
      setResult(null);
    }, 15000);

    // Coalesce rapid navigation and React Strict Mode's initial effect replay.
    const start = setTimeout(async () => {
      try {
        const response = await fetch(apiBaseUrl + "/api/search/overview", {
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
        if (!controller.signal.aborted) setResult(readOverview(data, products));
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
  }, [query, products]);

  if (filtered || result === null) return null;
  if (!result) return <div className="search-overview-loading" role="status">{loading}</div>;

  return (
    <details className="search-overview" open>
      <summary>
        <Sparkles size={18} aria-hidden="true" /> {title}
        <ChevronDown size={18} aria-hidden="true" />
      </summary>
      <div className="search-overview-body">
        <p dir="auto">{result.text}</p>
        <References title={sources} items={result.sources} />
        <References title={related} items={result.related} />
      </div>
    </details>
  );
}
