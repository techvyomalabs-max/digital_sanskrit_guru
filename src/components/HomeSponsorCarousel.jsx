import { useEffect, useState } from "react";
import { Carousel } from "primereact/carousel";
import "./HomeSponsorCarousel.css";

const DESKTOP_VISIBLE = 5;
const RESPONSIVE_OPTIONS = [
  { breakpoint: "1199px", numVisible: 4, numScroll: 1 },
  { breakpoint: "900px", numVisible: 3, numScroll: 1 },
  { breakpoint: "640px", numVisible: 2, numScroll: 1 }
];

const isSafeUrl = (value) => /^https?:\/\//i.test(value) || /^\/(?!\/)/.test(value);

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

function SponsorTile(sponsor) {
  const name = String(sponsor?.name || "").trim();
  const description = String(sponsor?.description || "").trim();
  const logoUrl = String(sponsor?.logoUrl || "").trim();
  const websiteUrl = String(sponsor?.websiteUrl || "").trim();
  const hasLogo = Boolean(logoUrl) && isSafeUrl(logoUrl);

  const content = hasLogo ? (
    <img src={logoUrl} alt={name} loading="lazy" className="home-sponsor-tile-logo" />
  ) : (
    <span className="home-sponsor-tile-name">
      <strong>{name}</strong>
      {description && <span>{description}</span>}
    </span>
  );

  if (/^https?:\/\//i.test(websiteUrl)) {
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

function HomeSponsorCarousel({ sponsors }) {
  const reducedMotion = usePrefersReducedMotion();
  const [paused, setPaused] = useState(false);

  const valid = (Array.isArray(sponsors) ? sponsors : []).filter((sponsor) => String(sponsor?.name || "").trim());
  if (!valid.length) return null;

  // Too few sponsors to fill a row: show them centred instead of scrolling the same logos round.
  if (valid.length < DESKTOP_VISIBLE) {
    return (
      <ul className="home-sponsor-static" aria-label="Our sponsors and partners">
        {valid.map((sponsor, index) => (
          <li key={sponsor._id || `${sponsor.name}-${index}`}>{SponsorTile(sponsor)}</li>
        ))}
      </ul>
    );
  }

  return (
    <div
      className="home-sponsor-carousel"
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
        itemTemplate={SponsorTile}
        numVisible={DESKTOP_VISIBLE}
        numScroll={1}
        responsiveOptions={RESPONSIVE_OPTIONS}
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
