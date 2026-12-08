import { useEffect, useState } from "react";
import axios from "axios";
import { MailCheck } from "lucide-react";
import { useAuth } from "../../hooks/useAuth";
import { useToast } from "../../hooks/useToast";
import "./EmailVerifyCard.css";

// New accounts confirm their email on the Create Account page. This card is for
// accounts made before that, or at guest checkout: shown in My Account while
// the email is unverified, it emails a 6-digit code and checks it. Shopping
// works either way.
function EmailVerifyCard() {
  const { user, token, updateProfileState } = useAuth();
  const { showToast } = useToast();
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);
  const [sent, setSent] = useState(false);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (wait <= 0) return undefined;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  if (!user || user.isEmailVerified !== false) return null;

  const auth = { headers: { Authorization: `Bearer ${token}` } };

  const resend = async () => {
    setError("");
    setNotice("");
    setSending(true);
    try {
      const res = await axios.post("/api/auth/email-verification/send", {}, auth);
      if (res.data?.alreadyVerified) {
        updateProfileState({ ...user, isEmailVerified: true, token });
        return;
      }
      setNotice(res.data?.message || "We've emailed you a new code.");
      setSent(true);
      setWait(60);
    } catch (err) {
      const retryAfter = Number(err?.response?.data?.retryAfter || 0);
      if (retryAfter > 0) {
        setWait(retryAfter);
        setSent(true); // a code went out less than a minute ago
      }
      setError(err?.response?.data?.message || "Couldn't send the code. Please try again.");
    } finally {
      setSending(false);
    }
  };

  const verify = async (e) => {
    e.preventDefault();
    setError("");
    setNotice("");
    setBusy(true);
    try {
      await axios.post("/api/auth/email-verification/verify", { code }, auth);
      updateProfileState({ ...user, isEmailVerified: true, token });
      showToast("Thank you, your email is verified.", "success", 3000);
    } catch (err) {
      setError(err?.response?.data?.message || "Couldn't check the code. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="email-verify-card" role="region" aria-label="Verify your email">
      <div className="email-verify-head">
        <MailCheck size={20} aria-hidden="true" />
        <div>
          <strong>Verify your email</strong>
          {sent ? (
            <p>
              We sent a 6-digit code to <b>{user.email}</b>. Enter it here to confirm this email is yours.
            </p>
          ) : (
            <p>
              Confirm that <b>{user.email}</b> is yours, so order updates, invoices and course access reach you.
            </p>
          )}
        </div>
      </div>

      {!sent ? (
        <div className="email-verify-form">
          <button type="button" className="email-verify-primary" onClick={resend} disabled={sending}>
            {sending ? "Sending..." : "Email me a code"}
          </button>
        </div>
      ) : (
      <form className="email-verify-form" onSubmit={verify}>
        <input
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          placeholder="6-digit code"
          aria-label="6-digit code"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
        />
        <button type="submit" className="email-verify-primary" disabled={busy || code.length !== 6}>
          {busy ? "Checking..." : "Verify"}
        </button>
      </form>
      )}

      {error && <p className="email-verify-error" role="alert">{error}</p>}
      {notice && <p className="email-verify-notice">{notice}</p>}

      <div className="email-verify-links">
        {sent && (
          <button type="button" onClick={resend} disabled={wait > 0 || sending}>
            {wait > 0 ? `Send a new code in ${wait}s` : "Didn't get it? Send a new code"}
          </button>
        )}
      </div>
    </div>
  );
}

export default EmailVerifyCard;
