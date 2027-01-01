import { useCallback, useEffect, useRef, useState } from "react";
import axios from "axios";
import { clearSelection, readSelection } from "../../utils/onDemand";
import { refreshOnDemandCart } from "../../utils/onDemandCart";
import { changeNotes, earlierWarning, loadPaymentStatuses, orderCode, readNotes, waitedTooLong } from "./unconfirmedPayment";

const without = (orderId) => (notes) => notes.filter((n) => n.orderId !== orderId);

/**
 * Checkout's side of unconfirmed payments. While `note` is set, checkout shows the "We're
 * checking your payment" panel instead of Pay. Once the customer chooses to pay again the note is
 * "released": Pay is back, and `warning` stays next to it, also after a refresh, until the payment
 * is found or a newer one is confirmed. Looks orders up in My Orders; never confirms or charges.
 */
export function useUnconfirmedPayment({ token, userId, onPlaced, onBundlePaid }) {
  const [notes, setNotes] = useState(() => readNotes(userId));
  const latest = useRef(notes); // for answers that arrive later
  const [checking, setChecking] = useState(""); // "", "check", or "last" (the one before Pay comes back)
  const [result, setResult] = useState("");
  const [notice, setNotice] = useState("");
  const [payIsBack, setPayIsBack] = useState(false);
  const checkSeq = useRef(0); // only the newest check of the panel counts
  const mounted = useRef(false);

  // confirming (this page only, never saved): still waiting for the confirm call, so no panel yet
  const note = notes.filter((n) => !n.released && !n.confirming).pop() || null;
  const earlier = notes.filter((n) => n.released);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const change = useCallback(
    (fn) => {
      changeNotes(userId, fn);
      latest.current = fn(latest.current);
      setNotes(latest.current);
    },
    [userId]
  );

  // Before the confirm call, so a refresh while it runs is covered too. `selection` is the bundle paid for
  const remember = useCallback(
    ({ orderId, paymentId, savedBundleId, selection }) => {
      const next = { orderId, paymentId, userId, savedBundleId, selection: JSON.stringify(selection), at: Date.now(), released: 0, confirming: true };
      change((list) => [...without(orderId)(list), next]);
      return next;
    },
    [change, userId]
  );

  const show = useCallback((shown) => change((list) => list.map((n) => (n.orderId === shown.orderId ? { ...n, confirming: false } : n))), [change]);

  // The order is paid: the same tidy-up however we found out
  const finish = useCallback(
    (paid) => {
      const wasReleased = latest.current.some((n) => n.orderId === paid.orderId && n.released);
      // Keep a different bundle the customer has started since
      const sameBundle = JSON.stringify(readSelection()) === paid.selection;
      if (sameBundle) clearSelection();
      // Bought from the cart: take it out of the cart
      if (paid.savedBundleId) {
        axios
          .delete(`/api/ondemand/bundles/${encodeURIComponent(paid.savedBundleId)}`, { headers: { Authorization: `Bearer ${token}` } })
          .then(refreshOnDemandCart)
          .catch(() => {});
      }
      // A confirmed payment also ends the warnings about the ones before it
      change((list) => without(paid.orderId)(list).filter((n) => !(n.released && n.at <= paid.at)));
      // "Order is placed" would be wrong while a newer payment is unconfirmed, or next to a different bundle
      if (latest.current.some((n) => !n.released) || (wasReleased && !sameBundle)) {
        setNotice(`Your earlier payment went through. Order ${orderCode(paid.orderId)} is in My OnDemand orders.`);
        if (sameBundle) onBundlePaid();
        return;
      }
      checkSeq.current += 1;
      setChecking("");
      onPlaced(paid.orderId);
    },
    [token, change, onPlaced, onBundlePaid]
  );

  const settleEarlier = useCallback(
    (statusOf) => {
      latest.current
        .filter((n) => n.released)
        .forEach((n) => {
          const status = statusOf(n);
          if (status === "Paid") finish(n);
          else if (status === "Refunded") change(without(n.orderId));
        });
    },
    [finish, change]
  );

  /**
   * Looks for the earlier payments again: when checkout opens, and before a new payment starts.
   * True when one went through, so a new payment shouldn't start without the customer knowing.
   */
  const checkEarlier = useCallback(async () => {
    const before = latest.current.filter((n) => n.released);
    if (!before.length) return false;
    let statusOf = () => "";
    try {
      statusOf = await loadPaymentStatuses(token);
    } catch {
      // Couldn't check: the warning stays, and paying is still the customer's choice
    }
    if (!mounted.current) return true;
    settleEarlier(statusOf);
    return before.some((n) => statusOf(n) !== "Refunded" && !latest.current.some((m) => m.orderId === n.orderId));
  }, [token, settleEarlier]);

  const autoChecked = useRef("");
  const check = useCallback(
    async (kind = "check") => {
      const seq = ++checkSeq.current;
      setChecking(kind);
      setResult("");
      let statusOf = () => "";
      let failed = false;
      try {
        statusOf = await loadPaymentStatuses(token);
      } catch {
        failed = true;
      }
      // Overtaken by a newer check, or the customer left: the note stays for next time
      if (seq !== checkSeq.current || !mounted.current) return;
      setChecking("");
      settleEarlier(statusOf);

      const bringPayBack = () => {
        autoChecked.current = "earlier"; // it was checked just now
        setPayIsBack(true);
      };
      const status = statusOf(note);
      if (status === "Paid") finish(note);
      else if (status === "Refunded") {
        change(without(note.orderId));
        setNotice("This payment was refunded. You can order again.");
        bringPayBack();
      } else if (kind === "last" || (!failed && waitedTooLong(note))) {
        change((list) => list.map((n) => (n.orderId === note.orderId ? { ...n, released: Date.now() } : n)));
        bringPayBack();
      } else if (failed) setResult("We couldn't check just now. Check your connection and try again.");
      else setResult("We haven't found your order yet. Please check again in a few minutes.");
    },
    [token, note, finish, change, settleEarlier]
  );

  // One check by itself when the panel first shows, and when checkout opens with a warning
  useEffect(() => {
    const timer = setTimeout(() => {
      const target = note ? note.orderId : "earlier";
      if (autoChecked.current === target) return;
      autoChecked.current = target;
      if (note) check();
      else checkEarlier();
    }, 0);
    return () => clearTimeout(timer);
  }, [note, check, checkEarlier]);

  const clearNotice = () => {
    setNotice("");
    setPayIsBack(false);
  };

  return { note, earlier, checking, result, notice, warning: earlierWarning(earlier), payIsBack, clearNotice, remember, show, finish, check, checkEarlier };
}
