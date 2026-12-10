// The OnDemand purchase steps, shown at the top of each page of the flow.
const DEVICE_STEPS = ["Device", "Products", "Review", "Checkout"];
const PRINT_STEPS = ["Printed book", "Checkout"];

function OnDemandSteps({ current = 1, printOnly = false }) {
  const steps = printOnly ? PRINT_STEPS : DEVICE_STEPS;
  return (
    <ol className="od-steps-bar" aria-label="Purchase steps">
      {steps.map((label, i) => {
        const n = i + 1;
        const state = n < current ? "is-done" : n === current ? "is-current" : "";
        return (
          <li key={label} className={state} aria-current={n === current ? "step" : undefined}>
            <span className="od-steps-no">{n}</span>
            <span className="od-steps-label">{label}</span>
          </li>
        );
      })}
    </ol>
  );
}

export default OnDemandSteps;
