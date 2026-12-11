import { useEffect, useState } from "react";
import { Carousel } from "primereact/carousel";
import "./HomeSponsorCarousel.css";

const RESPONSIVE_OPTIONS = [
  { breakpoint: "1199px", numVisible: 3, numScroll: 1 },
  { breakpoint: "900px", numVisible: 2, numScroll: 1 },
  { breakpoint: "560px", numVisible: 1, numScroll: 1 }
];
const DESKTOP_VISIBLE = 4;

const isSafeUrl = (value) => /^https?:\/\//i.test(value) || /^\/(?!\/)/.test(value);

const initialsOf = (name) =>
  String(name || "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0].toUpperCase())
    .join("") || "?";

// The looping carousel needs at least as many cards as it shows, so short lists are repeated.
const fillRow = (list) => {
  const row = [...list];
  while (row.length < DESKTOP_VISIBLE) row.push(...list);
  return row;
};

function usePrefersReducedMotion() {
  const query = "(prefers-reduced-motion: reduce)";
  const [reduced, setReduced] = useState(() => typeof window !== "undefined" && window.matchMedia?.(query).matches);

  useEffect(() => {
    const media = window.matchMedia?.(query);
    if (!media) return undefined;
    const onChange = () => setReduced(media.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  return reduced;
}

function SponsorCard(sponsor, decorative = false) {
  const name = String(sponsor?.name || "").trim();
  const description = String(sponsor?.description || "").trim();
  const logoUrl = String(sponsor?.logoUrl || "").trim();
  const websiteUrl = String(sponsor?.websiteUrl || "").trim();

  const content = (
    <>
      <span className="home-sponsor-logo" aria-hidden="true">
        {logoUrl && isSafeUrl(logoUrl) ? (
          <img src={logoUrl} alt="" width="44" height="44" loading="lazy" />
        ) : (
          initialsOf(name)
        )}
      </span>
      <span className="home-sponsor-text">
        <strong>{name}</strong>
        {description && <span>{description}</span>}
      </span>
    </>
  );

  if (websiteUrl && /^https?:\/\//i.test(websiteUrl)) {
    return (
      <a
        className="home-sponsor-card"
        href={websiteUrl}
        target="_blank"
        rel="noopener noreferrer"
        tabIndex={decorative ? -1 : undefined}
      >
        {content}
      </a>
    );
  }

  return <div className="home-sponsor-card">{content}</div>;
}

// Cards in the second row repeat the first row, so they stay out of the tab order.
const DecorativeSponsorCard = (sponsor) => SponsorCard(sponsor, true);

function HomeSponsorCarousel({ sponsors }) {
  const reducedMotion = usePrefersReducedMotion();
  const [paused, setPaused] = useState(false);

  const valid = (Array.isArray(sponsors) ? sponsors : []).filter((sponsor) => String(sponsor?.name || "").trim());
  if (!valid.length) return null;

  const topRow = fillRow(valid);
  const bottomRow = fillRow([...valid].reverse());
  const animate = !reducedMotion && !paused;

  const sharedProps = {
    numVisible: DESKTOP_VISIBLE,
    numScroll: 1,
    responsiveOptions: RESPONSIVE_OPTIONS,
    circular: true,
    showIndicators: false,
    itemTemplate: SponsorCard
  };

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
        {...sharedProps}
        value={topRow}
        autoplayInterval={animate ? 3000 : 0}
        showNavigators={reducedMotion}
        className="home-sponsor-row"
      />
      {!reducedMotion && (
        // Second row runs the other way: PrimeReact only autoplays forwards, so the track is
        // mirrored and each card is mirrored back.
        <Carousel
          {...sharedProps}
          value={bottomRow}
          autoplayInterval={animate ? 3800 : 0}
          showNavigators={false}
          itemTemplate={DecorativeSponsorCard}
          className="home-sponsor-row home-sponsor-row--reverse"
          aria-hidden="true"
        />
      )}
    </div>
  );
}

export default HomeSponsorCarousel;
