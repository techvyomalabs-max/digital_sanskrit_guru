import { useCallback, useEffect, useRef, useState } from "react";
import axios from "axios";
import { clearSelection, readSelection } from "../../utils/onDemand";
import { refreshOnDemandCart } from "../../utils/onDemandCart";
import { clearUnconfirmed, findPaymentStatus, paymentRef, readUnconfirmed, saveUnconfirmed, waitedTooLong } from "./unconfirmedPayment";

const refText = (note) => {
  const { label, value } = paymentRef(note);
  return `${label}: ${value}`;
};

/**
 * Checkout's side of an unconfirmed payment. While `note` is set, checkout shows the "We're
 * checking your payment" panel instead of Pay. Looks the order up in My Orders; never confirms
 * or charges anything itself. `notice` is a message to show next to Pay once Pay is back.
 */
export function useUnconfirmedPayment({ token, userId, onPlaced }) {
  const [note, setNote] = useState(() => readUnconfirmed(userId));
  const [checking, setChecking] = useState(""); // "", "check", or "last" (the one before Pay comes back)
  const [result, setResult] = useState("");
  const [notice, setNotice] = useState("");
  const checkSeq = useRef(0); // only the newest check counts
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Before the confirm call, so a refresh while it runs is covered too
  const remember = useCallback(
    ({ orderId, paymentId, savedBundleId }) => {
      const next = { orderId, paymentId, userId, savedBundleId, selection: JSON.stringify(readSelection()), at: Date.now() };
      saveUnconfirmed(next);
      return next;
    },
    [userId]
  );

  // The order is paid: the same tidy-up however we found out
  const finish = useCallback(
    (paid) => {
      checkSeq.current += 1;
      // Keep a different bundle the customer has started since
      if (JSON.stringify(readSelection()) === paid.selection) clearSelection();
      // Bought from the cart: take it out of the cart
      if (paid.savedBundleId) {
        axios
          .delete(`/api/ondemand/bundles/${encodeURIComponent(paid.savedBundleId)}`, { headers: { Authorization: `Bearer ${token}` } })
          .then(refreshOnDemandCart)
          .catch(() => {});
      }
      clearUnconfirmed(paid.orderId);
      setNote((current) => (current?.orderId === paid.orderId ? null : current));
      setChecking("");
      onPlaced(paid.orderId);
    },
    [token, onPlaced]
  );

  const check = useCallback(
    async (kind = "check") => {
      const seq = ++checkSeq.current;
      setChecking(kind);
      setResult("");
      let status = "";
      let failed = false;
      try {
        status = await findPaymentStatus(token, note.orderId);
      } catch {
        failed = true;
      }
      // Overtaken by a newer check, or the customer left: the note stays for next time
      if (seq !== checkSeq.current || !mounted.current) return;
      setChecking("");

      const bringPayBack = (text) => {
        clearUnconfirmed(note.orderId);
        setNote(null);
        setNotice(text);
      };
      if (status === "Paid") finish(note);
      else if (status === "Refunded") bringPayBack("This payment was refunded. You can order again.");
      else if (kind === "last") bringPayBack(`If your bank or UPI app shows this payment was taken, contact us instead of paying again. ${refText(note)}`);
      else if (failed) setResult("We couldn't check just now. Check your connection and try again.");
      else if (waitedTooLong(note)) bringPayBack(`We couldn't confirm an earlier payment. If money was taken, contact us. ${refText(note)}`);
      else setResult("We haven't found your order yet. Please check again in a few minutes.");
    },
    [token, note, finish]
  );

  // One check by itself when the panel first shows, also after a refresh
  const autoChecked = useRef("");
  useEffect(() => {
    if (!note) return undefined;
    const timer = setTimeout(() => {
      if (autoChecked.current === note.orderId) return;
      autoChecked.current = note.orderId;
      check();
    }, 0);
    return () => clearTimeout(timer);
  }, [note, check]);

  return { note, checking, result, notice, clearNotice: () => setNotice(""), remember, show: setNote, finish, check };
}
