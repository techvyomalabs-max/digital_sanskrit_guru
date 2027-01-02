// To checkout, which needs a login. A guest is sent back here after logging in; the bundle
// itself is already saved for this tab, and logging in does not clear it.
import { takePendingAction } from "../../utils/onDemand";

const CHECKOUT = "/ondemand/checkout";

export function goToCheckout(navigate, token) {
  if (token) {
    navigate(CHECKOUT);
    return;
  }
  // Forget a "Save to cart" the guest started earlier, or it would run after this login
  takePendingAction("cart");
  navigate(`/login?redirect=${CHECKOUT}`);
}
