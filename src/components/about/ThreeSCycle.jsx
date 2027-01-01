// Vyoma's '3S' as a three-part circle, drawn in SVG so it stays sharp at any size.
// Same layout as the printed About Us sheet: 1 at the bottom, 2 top-left, 3 top-right,
// with arrows going round the outside.
const C = 120; // centre
const R = 92; // circle radius
const RING = 108; // radius of the arrows around it

const SEGMENTS = [
  { number: 1, name: "Saṃskṛtam", start: 30, end: 150, tone: "a" },
  { number: 2, name: "Saṃskṛtiḥ", start: 150, end: 270, tone: "b" },
  { number: 3, name: "Saṃskāraḥ", start: 270, end: 390, tone: "c" }
];

const point = (radius, deg) => {
  const rad = (deg * Math.PI) / 180;
  return [C + radius * Math.cos(rad), C + radius * Math.sin(rad)];
};
const fmt = (n) => Math.round(n * 100) / 100;

function sectorPath(start, end) {
  const [x1, y1] = point(R, start);
  const [x2, y2] = point(R, end);
  return `M ${C} ${C} L ${fmt(x1)} ${fmt(y1)} A ${R} ${R} 0 0 1 ${fmt(x2)} ${fmt(y2)} Z`;
}

// An arc just outside the circle, a little shorter than its segment so the arrowheads don't touch
function arrowPath(start, end) {
  const [x1, y1] = point(RING, start + 14);
  const [x2, y2] = point(RING, end - 10);
  return `M ${fmt(x1)} ${fmt(y1)} A ${RING} ${RING} 0 0 1 ${fmt(x2)} ${fmt(y2)}`;
}

function ThreeSCycle({ className = "" }) {
  return (
    <svg
      className={`three-s-cycle ${className}`.trim()}
      viewBox="0 0 240 240"
      role="img"
      aria-label="The three S's in a cycle: 1 Saṃskṛtam, 2 Saṃskṛtiḥ, 3 Saṃskāraḥ"
    >
      <defs>
        <marker id="three-s-arrow" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" className="three-s-arrowhead" />
        </marker>
      </defs>

      {SEGMENTS.map((s) => (
        <path key={`arc-${s.number}`} d={arrowPath(s.start, s.end)} className="three-s-ring" markerEnd="url(#three-s-arrow)" />
      ))}

      {SEGMENTS.map((s) => (
        <path key={`seg-${s.number}`} d={sectorPath(s.start, s.end)} className={`three-s-segment three-s-segment--${s.tone}`} />
      ))}

      {SEGMENTS.map((s) => {
        const mid = (s.start + s.end) / 2;
        const [x, y] = point(R * 0.55, mid);
        return (
          <text key={`label-${s.number}`} x={fmt(x)} y={fmt(y)} textAnchor="middle" className="three-s-label">
            <tspan x={fmt(x)} dy="-0.35em" className="three-s-label-number">{s.number}</tspan>
            <tspan x={fmt(x)} dy="1.25em">{s.name}</tspan>
          </text>
        );
      })}
    </svg>
  );
}

export default ThreeSCycle;
