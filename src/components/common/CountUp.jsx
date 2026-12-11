import { useEffect, useRef, useState } from "react";

const canAnimateCount = () =>
  typeof window !== "undefined" &&
  typeof IntersectionObserver !== "undefined" &&
  !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

const defaultFormat = (value) => Math.round(value).toLocaleString("en-IN");

// Counts up from 0 the first time the number scrolls into view. Shows the final number
// straight away with reduced motion or without IntersectionObserver; screen readers
// always get the final number.
function CountUp({ value, suffix = "", format = defaultFormat, duration = 1400, className = "" }) {
  const ref = useRef(null);
  const [animate] = useState(canAnimateCount);
  const [shown, setShown] = useState(() => (animate ? 0 : value));

  useEffect(() => {
    const node = ref.current;
    if (!node || !animate) return undefined;

    let frame = 0;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        const start = performance.now();
        const tick = (now) => {
          const progress = Math.min((now - start) / duration, 1);
          setShown(value * (1 - Math.pow(1 - progress, 3)));
          if (progress < 1) frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
      },
      { threshold: 0.4 }
    );
    observer.observe(node);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [animate, duration, value]);

  return (
    <span ref={ref} className={className}>
      <span aria-hidden="true">{format(shown)}{suffix}</span>
      <span className="count-up-sr-only">{format(value)}{suffix}</span>
    </span>
  );
}

export default CountUp;
