import { useEffect, useState } from "react";
import { Carousel } from "primereact/carousel";
import { resolveLogoUrl, resolveWebsiteUrl } from "../utils/sponsorLinks";
import "./HomeSponsorCarousel.css";

// Full width: 5 tiles on desktop. Compact (half of the Support section): 3.
const LAYOUTS = {
  wide: {
    visible: 5,
    responsive: [
      { breakpoint: "1199px", numVisible: 4, numScroll: 1 },
      { breakpoint: "900px", numVisible: 3, numScroll: 1 },
      { breakpoint: "640px", numVisible: 2, numScroll: 1 }
    ]
  },
  compact: {
    visible: 3,
    responsive: [{ breakpoint: "640px", numVisible: 2, numScroll: 1 }]
  }
};

function usePrefersReducedMotion() {
  const query = "(prefers-reduced-motion: reduce)";
  const [reduced, setReduced] = useState(() => typeof window !== "undefined" && Boolean(window.matchMedia?.(query).matches));

  useEffect(() => {
    const media = window.matchMedia?.(query);
    if (!media) return undefined;
    const onChange = () => setReduced(media.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  return reduced;
}

function SponsorTile({ sponsor }) {
  const name = String(sponsor?.name || "").trim();
  const description = String(sponsor?.description || "").trim();
  const logoUrl = resolveLogoUrl(sponsor?.logoUrl);
  const websiteUrl = resolveWebsiteUrl(sponsor?.websiteUrl);
  const [failedLogo, setFailedLogo] = useState("");
  const hasLogo = Boolean(logoUrl) && failedLogo !== logoUrl;

  const content = hasLogo ? (
    <img
      src={logoUrl}
      alt={name}
      loading="lazy"
      referrerPolicy="no-referrer"
      className="home-sponsor-tile-logo"
      onError={() => setFailedLogo(logoUrl)}
    />
  ) : (
    <span className="home-sponsor-tile-name">
      <strong>{name}</strong>
      {description && <span>{description}</span>}
    </span>
  );

  if (websiteUrl) {
    return (
      <a
        className="home-sponsor-tile"
        href={websiteUrl}
        target="_blank"
        rel="noopener noreferrer"
        title={name}
        aria-label={`${name} (opens in a new tab)`}
      >
        {content}
      </a>
    );
  }

  return (
    <div className="home-sponsor-tile" title={name}>
      {content}
    </div>
  );
}

const renderTile = (sponsor) => <SponsorTile sponsor={sponsor} />;

function HomeSponsorCarousel({ sponsors, compact = false }) {
  const layout = compact ? LAYOUTS.compact : LAYOUTS.wide;
  const reducedMotion = usePrefersReducedMotion();
  const [paused, setPaused] = useState(false);

  const valid = (Array.isArray(sponsors) ? sponsors : []).filter((sponsor) => String(sponsor?.name || "").trim());
  if (!valid.length) return null;

  // Too few sponsors to fill a row: show them centred instead of scrolling the same logos round.
  if (valid.length < layout.visible) {
    return (
      <ul className={`home-sponsor-static${compact ? " is-compact" : ""}`} aria-label="Our sponsors and partners">
        {valid.map((sponsor, index) => (
          <li key={sponsor._id || `${sponsor.name}-${index}`}>
            <SponsorTile sponsor={sponsor} />
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div
      className={`home-sponsor-carousel${compact ? " is-compact" : ""}`}
      role="region"
      aria-label="Our sponsors and partners"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setPaused(false);
      }}
    >
      <Carousel
        value={valid}
        itemTemplate={renderTile}
        numVisible={layout.visible}
        numScroll={1}
        responsiveOptions={layout.responsive}
        circular
        autoplayInterval={reducedMotion || paused ? 0 : 2500}
        showIndicators={false}
        showNavigators={reducedMotion}
        className="home-sponsor-row"
      />
    </div>
  );
}

export default HomeSponsorCarousel;
