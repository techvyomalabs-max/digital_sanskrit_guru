import { useState, useEffect, useMemo } from "react";
import { Link, useNavigate, useLocation } from "react-router-dom";
import { redirectTarget, withRedirect } from "../utils/authRedirect";
import axios from "axios";
import { Eye, EyeOff, CheckCircle2, MessageCircle, ChevronDown, AlertTriangle } from "lucide-react";
import { useAuth } from "../hooks/useAuth";
import TurnstileWidget from "../components/common/TurnstileWidget";
import { validatePhoneNumber } from "../utils/phoneValidation";
import {
  COUNTRY_PHONE_CODES,
  getCountryPhoneData
} from "../utils/countryPhoneCodes";
import WhatsAppOtpModal from "../components/common/WhatsAppOtpModal";
import "./Register.css";

function Register() {
  const { register } = useAuth();
  const navigate = useNavigate();
  const { search } = useLocation();

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [phoneCountry, setPhoneCountry] = useState("India");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [confirmPasswordError, setConfirmPasswordError] = useState("");
  const [rememberMe, setRememberMe] = useState(false);
  const [honeyPot, setHoneyPot] = useState("");
  const [turnstileToken, setTurnstileToken] = useState("");
  const [error, setError] = useState("");
  const [phoneError, setPhoneError] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const currentPhoneData = useMemo(() => getCountryPhoneData(phoneCountry), [phoneCountry]);

  // Store WhatsApp settings
  const [whatsappSettings, setWhatsappSettings] = useState(null);

  // WhatsApp OTP states
  const [isOtpModalOpen, setIsOtpModalOpen] = useState(false);
  const [isPhoneVerified, setIsPhoneVerified] = useState(false);
  const [phoneVerificationToken, setPhoneVerificationToken] = useState("");

  // Email code: sent from this page, entered here, before the account is created
  const [emailCodeSent, setEmailCodeSent] = useState(false);
  const [emailCode, setEmailCode] = useState("");
  const [emailVerificationToken, setEmailVerificationToken] = useState("");
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailNotice, setEmailNotice] = useState("");
  const [emailError, setEmailError] = useState("");
  const [emailWait, setEmailWait] = useState(0);
  const isEmailVerified = Boolean(emailVerificationToken);

  useEffect(() => {
    if (emailWait <= 0) return undefined;
    const t = setTimeout(() => setEmailWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [emailWait]);

  const resetEmailVerification = () => {
    setEmailCodeSent(false);
    setEmailCode("");
    setEmailVerificationToken("");
    setEmailNotice("");
    setEmailError("");
  };

  const handleSendEmailCode = async () => {
    setEmailError("");
    setEmailNotice("");
    const cleanEmail = String(email || "").trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setEmailError("Please enter a valid email address first.");
      return;
    }
    setEmailBusy(true);
    try {
      const res = await axios.post("/api/auth/register/email-code", {
        email: cleanEmail,
        name,
        honey_pot_field: honeyPot
      });
      setEmailCodeSent(true);
      setEmailCode("");
      setEmailNotice(res.data?.message || "We've emailed you a 6-digit code.");
      setEmailWait(60);
    } catch (err) {
      const retryAfter = Number(err?.response?.data?.retryAfter || 0);
      if (retryAfter > 0) {
        setEmailWait(retryAfter);
        setEmailCodeSent(true);
      }
      setEmailError(err?.response?.data?.message || "Couldn't send the code. Please try again.");
    } finally {
      setEmailBusy(false);
    }
  };

  const handleVerifyEmailCode = async () => {
    setEmailError("");
    setEmailNotice("");
    setEmailBusy(true);
    try {
      const res = await axios.post("/api/auth/register/email-code/verify", {
        email: String(email || "").trim(),
        code: emailCode
      });
      setEmailVerificationToken(res.data?.emailVerificationToken || "");
    } catch (err) {
      setEmailError(err?.response?.data?.message || "Couldn't check the code. Please try again.");
    } finally {
      setEmailBusy(false);
    }
  };

  useEffect(() => {
    let active = true;
    const fetchSettings = () => {
      axios
        .get("/api/settings/public")
        .then((res) => {
          if (active && res.data?.whatsappSettings) {
            setWhatsappSettings(res.data.whatsappSettings);
          }
        })
        .catch(() => {});
    };
    fetchSettings();
    window.addEventListener("siteSettingsUpdated", fetchSettings);
    return () => {
      active = false;
      window.removeEventListener("siteSettingsUpdated", fetchSettings);
    };
  }, []);

  const isOtpRequired = Boolean(
    whatsappSettings?.mode === "api" && whatsappSettings?.enableOtpVerification !== false
  );

  const getFullPhoneNumber = () => {
    const clean = String(phone || "").trim();
    if (!clean) return "";
    if (clean.startsWith("+")) return clean;
    return `${currentPhoneData.code} ${clean}`.trim();
  };

  const handleOpenOtpModal = () => {
    const fullPhone = getFullPhoneNumber();
    const phoneValidation = validatePhoneNumber(fullPhone, phoneCountry);
    if (!phoneValidation.isValid) {
      setPhoneError(phoneValidation.message);
      return;
    }
    setPhoneError("");
    setIsOtpModalOpen(true);
  };

  const handleOtpVerified = ({ phone: verifiedPhone, phoneVerificationToken: token }) => {
    setIsPhoneVerified(true);
    setPhoneVerificationToken(token);
    setPhone(verifiedPhone);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setPhoneError("");
    setPasswordError("");
    setConfirmPasswordError("");

    const fullPhone = getFullPhoneNumber();
    const phoneValidation = validatePhoneNumber(fullPhone, phoneCountry);
    if (!phoneValidation.isValid) {
      setPhoneError(phoneValidation.message);
      return;
    }

    if (!isEmailVerified) {
      setEmailError(
        emailCodeSent
          ? "Please enter the 6-digit code from your email and press Verify."
          : "Please verify your email first: press \"Send code\"."
      );
      return;
    }

    if (isOtpRequired && !isPhoneVerified) {
      setIsOtpModalOpen(true);
      return;
    }

    if (!password) {
      setPasswordError("Password is required.");
      return;
    }
    if (password.startsWith(" ") || password.endsWith(" ")) {
      setPasswordError("Password cannot start or end with a space.");
      return;
    }
    if (password.trim().length < 8) {
      setPasswordError("Password must be at least 8 characters long.");
      return;
    }
    if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
      setPasswordError("Password must contain at least one letter and one number.");
      return;
    }
    if (confirmPassword !== password) {
      setConfirmPasswordError("Passwords do not match. Please type the same password again.");
      return;
    }

    if (!turnstileToken) {
      setError("Please complete the security verification before creating an account.");
      return;
    }

    setIsSubmitting(true);
    setError("");

    try {
      await register(
        name,
        email,
        password,
        phoneValidation.cleanPhone || fullPhone,
        rememberMe,
        {
          honey_pot_field: honeyPot,
          turnstileToken,
          phoneVerificationToken,
          emailVerificationToken
        }
      );
      navigate(redirectTarget(search, "/"), { replace: true });
    } catch (err) {
      if (err?.response?.data?.code === "EMAIL_NOT_VERIFIED") resetEmailVerification();
      setError(err?.response?.data?.message || "Registration failed");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="register-page">
      <div className="register-shell">
        <section className="register-brand">
          <p className="register-kicker">Join the platform</p>
          <h1>Create your Digital Sanskrit account</h1>
          <p>
            Save your learning cart, track orders, and keep your Sanskrit study journey in one
            place.
          </p>
        </section>

        <section className="register-card">
          <h2>Create Account</h2>
          {error && <p className="register-error">{error}</p>}

          <form onSubmit={handleSubmit} className="register-form">
            {/* Invisible Honeypot field for bot trapping */}
            <input
              type="text"
              name="honey_pot_field"
              value={honeyPot}
              onChange={(e) => setHoneyPot(e.target.value)}
              style={{ display: "none", position: "absolute", left: "-9999px" }}
              tabIndex="-1"
              autoComplete="off"
            />

            <label htmlFor="register-name">Full Name</label>
            <input
              id="register-name"
              placeholder="Enter your name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />

            <div className="register-label-row">
              <label htmlFor="register-email">Email</label>
              {isEmailVerified && (
                <span className="register-verified-tag">
                  <CheckCircle2 size={13} /> Email verified
                </span>
              )}
            </div>
            <div className="register-email-row">
              <input
                id="register-email"
                type="email"
                placeholder="Enter your email"
                value={email}
                className={emailError ? "invalid-input" : ""}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (emailCodeSent || isEmailVerified || emailError) resetEmailVerification();
                }}
                required
              />
              {!isEmailVerified && (
                <button
                  type="button"
                  className="register-email-code-btn"
                  onClick={handleSendEmailCode}
                  disabled={emailBusy || emailWait > 0}
                >
                  {emailWait > 0 ? `Resend in ${emailWait}s` : emailCodeSent ? "Resend code" : "Send code"}
                </button>
              )}
            </div>
            {emailCodeSent && !isEmailVerified && (
              <div className="register-email-row">
                <input
                  id="register-email-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="6-digit code"
                  aria-label="6-digit code from your email"
                  value={emailCode}
                  onChange={(e) => setEmailCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      if (emailCode.length === 6 && !emailBusy) handleVerifyEmailCode();
                    }
                  }}
                />
                <button
                  type="button"
                  className="register-email-code-btn"
                  onClick={handleVerifyEmailCode}
                  disabled={emailBusy || emailCode.length !== 6}
                >
                  {emailBusy ? "Checking..." : "Verify"}
                </button>
              </div>
            )}
            {emailNotice && !isEmailVerified && <span className="register-field-note">{emailNotice}</span>}
            {emailError && (
              <span className="register-field-error register-field-error-inline">
                <AlertTriangle size={14} className="ui-inline-icon" aria-hidden="true" />{emailError}
              </span>
            )}

            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <label htmlFor="register-phone" style={{ margin: 0 }}>
                Phone Number <span style={{ color: "#ef4444" }}>*</span>
              </label>
              {isOtpRequired && isPhoneVerified ? (
                <span
                  style={{
                    fontSize: "12px",
                    color: "#15803d",
                    fontWeight: "700",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "4px"
                  }}
                >
                  <CheckCircle2 size={13} /> Verified on WhatsApp
                </span>
              ) : null}
            </div>

            <div className="register-phone-field-row">
              <div className={`register-phone-input-group ${phoneError ? "invalid-input" : ""}`}>
                <div
                  className="register-phone-prefix-wrap"
                  title="Click to change country calling code"
                >
                  <span className="register-phone-prefix-display">
                    <span>{currentPhoneData.flag}</span>
                    <span>{currentPhoneData.code}</span>
                    <ChevronDown size={13} className="register-phone-chevron" />
                  </span>
                  <select
                    className="register-phone-select-overlay"
                    value={phoneCountry}
                    onChange={(e) => {
                      setPhoneCountry(e.target.value);
                      if (isPhoneVerified) {
                        setIsPhoneVerified(false);
                        setPhoneVerificationToken("");
                      }
                    }}
                    aria-label="Select Country Phone Code"
                  >
                    {COUNTRY_PHONE_CODES.map((item) => (
                      <option key={`${item.country}-${item.code}`} value={item.country}>
                        {item.flag} {item.code} - {item.country}
                      </option>
                    ))}
                  </select>
                </div>
                <input
                  id="register-phone"
                  type="tel"
                  maxLength={16}
                  placeholder={currentPhoneData.placeholder || "Enter phone number"}
                  value={phone}
                  onChange={(e) => {
                    setPhone(e.target.value.replace(/[^\d+\s-]/g, ""));
                    if (phoneError) setPhoneError("");
                    if (isPhoneVerified) {
                      setIsPhoneVerified(false);
                      setPhoneVerificationToken("");
                    }
                  }}
                  required
                />
              </div>
              {isOtpRequired && !isPhoneVerified && (
                <button
                  type="button"
                  onClick={handleOpenOtpModal}
                  className="register-verify-wa-btn"
                  title="Verify phone number via WhatsApp OTP"
                >
                  <MessageCircle size={15} /> Verify via WhatsApp
                </button>
              )}
            </div>
            {phoneError && (
              <span
                className="register-field-error"
                style={{
                  color: "#dc2626",
                  fontSize: "12px",
                  fontWeight: "600",
                  marginTop: "4px",
                  display: "block"
                }}
              >
                <AlertTriangle size={14} className="ui-inline-icon" aria-hidden="true" />{phoneError}
              </span>
            )}

            <label htmlFor="register-password">Password</label>
            <div className="password-input-wrapper">
              <input
                id="register-password"
                type={showPassword ? "text" : "password"}
                placeholder="At least 8 characters with letter & number"
                autoComplete="new-password"
                value={password}
                className={passwordError ? "invalid-input" : ""}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (passwordError) setPasswordError("");
                }}
                required
              />
              <button
                type="button"
                className="password-toggle-btn"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                title={showPassword ? "Hide password" : "Show password"}
                tabIndex="-1"
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
            {passwordError && (
              <span
                className="register-field-error"
                style={{
                  color: "#dc2626",
                  fontSize: "12px",
                  fontWeight: "600",
                  marginTop: "4px",
                  display: "block"
                }}
              >
                <AlertTriangle size={14} className="ui-inline-icon" aria-hidden="true" />{passwordError}
              </span>
            )}

            <label htmlFor="register-confirm-password">Confirm Password</label>
            <div className="password-input-wrapper">
              <input
                id="register-confirm-password"
                type={showConfirmPassword ? "text" : "password"}
                placeholder="Type the same password again"
                autoComplete="new-password"
                value={confirmPassword}
                className={confirmPasswordError ? "invalid-input" : ""}
                aria-invalid={confirmPasswordError ? "true" : undefined}
                onChange={(e) => {
                  setConfirmPassword(e.target.value);
                  if (confirmPasswordError) setConfirmPasswordError("");
                }}
                required
              />
              <button
                type="button"
                className="password-toggle-btn"
                onClick={() => setShowConfirmPassword((prev) => !prev)}
                aria-label={showConfirmPassword ? "Hide password" : "Show password"}
                title={showConfirmPassword ? "Hide password" : "Show password"}
                tabIndex="-1"
              >
                {showConfirmPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
            {confirmPasswordError && (
              <span
                className="register-field-error"
                role="alert"
                style={{
                  color: "#dc2626",
                  fontSize: "12px",
                  fontWeight: "600",
                  marginTop: "4px",
                  display: "block"
                }}
              >
                <AlertTriangle size={14} className="ui-inline-icon" aria-hidden="true" />{confirmPasswordError}
              </span>
            )}

            <label className="register-remember">
              <input
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
              />
              <span>Remember me on this device</span>
            </label>

            {/* Cloudflare Turnstile Bot Verification */}
            <TurnstileWidget
              onVerify={(token) => setTurnstileToken(token)}
              onExpire={() => setTurnstileToken("")}
            />

            <button type="submit" disabled={isSubmitting || !turnstileToken}>
              {isSubmitting ? "Creating..." : !turnstileToken ? "Verifying Security..." : "Register"}
            </button>
          </form>

          <p className="register-footer-text">
            Already have an account? <Link to={withRedirect("/login", search)}>Login</Link>
          </p>
        </section>
      </div>

      {/* WhatsApp OTP Verification Modal */}
      <WhatsAppOtpModal
        isOpen={isOtpModalOpen}
        phone={getFullPhoneNumber()}
        onClose={() => setIsOtpModalOpen(false)}
        onVerified={handleOtpVerified}
      />
    </div>
  );
}

export default Register;
