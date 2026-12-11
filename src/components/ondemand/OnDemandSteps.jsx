import { Link } from "react-router-dom";
import { Check } from "lucide-react";
import { onDemandProductPath, readSelection } from "../../utils/onDemand";

// The OnDemand purchase steps, shown at the top of each page of the flow.
// Finished steps get a tick and link back so the customer can change them;
// steps still ahead are greyed out.
const DEVICE_STEPS = ["Choose device", "Add products", "Review", "Pay"];
const PRINT_STEPS = ["Choose books", "Pay"];

function stepLink(n, printOnly) {
  if (n === 1) {
    const source = readSelection()?.sourceProduct;
    return source ? onDemandProductPath(source) : "/ondemand";
  }
  if (printOnly) return "";
  if (n === 2) return "/ondemand/courses";
  if (n === 3) return "/ondemand/review";
  return "";
}

function OnDemandSteps({ current = 1, printOnly = false }) {
  const steps = printOnly ? PRINT_STEPS : DEVICE_STEPS;
  return (
    <ol className="od-steps-bar" aria-label="Purchase steps">
      {steps.map((label, i) => {
        const n = i + 1;
        const done = n < current;
        const isCurrent = n === current;
        const to = done ? stepLink(n, printOnly) : "";
        const content = (
          <>
            <span className="od-steps-no" aria-hidden="true">
              {done ? <Check size={14} strokeWidth={3} /> : n}
            </span>
            <span className="od-steps-label">{label}</span>
            {done ? <span className="sr-only"> (done)</span> : null}
          </>
        );
        return (
          <li
            key={label}
            className={done ? "is-done" : isCurrent ? "is-current" : "is-upcoming"}
            aria-current={isCurrent ? "step" : undefined}
          >
            {to ? (
              <Link to={to} className="od-steps-link" title={`Go back to: ${label}`}>
                {content}
              </Link>
            ) : (
              content
            )}
          </li>
        );
      })}
    </ol>
  );
}

export default OnDemandSteps;
