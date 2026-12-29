import { useState, useEffect, useMemo, useRef } from "react";
import { Link, useNavigate, useLocation } from "react-router-dom";
import { redirectTarget, withRedirect } from "../utils/authRedirect";
import axios from "axios";
import { Eye, EyeOff, CheckCircle2, MessageCircle, ChevronDown, AlertTriangle, ArrowLeft, MailCheck } from "lucide-react";
import { useAuth } from "../hooks/useAuth";
import TurnstileWidget from "../components/common/TurnstileWidget";
import { validatePhoneNumber } from "../utils/phoneValidation";
import {
  COUNTRY_PHONE_CODES,
  getCountryPhoneData
} from "../utils/countryPhoneCodes";
import WhatsAppOtpModal from "../components/common/WhatsAppOtpModal";
import "./Register.css";

const CODE_LENGTH = 6;

/** Six boxes for the email code: typing moves along, Backspace moves back, pasting fills all. */
function CodeBoxes({ value, onChange, disabled, invalid }) {
  const refs = useRef([]);
  const digits = Array.from({ length: CODE_LENGTH }, (_, i) => value[i] || "");

  const setFrom = (index, text) => {
    const clean = String(text || "").replace(/\D/g, "");
    if (!clean) return;
    const next = (value.slice(0, index) + clean).slice(0, CODE_LENGTH);
    onChange(next);
    refs.current[Math.min(next.length, CODE_LENGTH - 1)]?.focus();
  };

  return (
    <div className="register-code-boxes" role="group" aria-label="6-digit code from your email">
      {digits.map((digit, index) => (
        <input
          key={index}
          ref={(el) => {
            refs.current[index] = el;
          }}
          type="text"
          inputMode="numeric"
          autoComplete={index === 0 ? "one-time-code" : "off"}
          maxLength={CODE_LENGTH}
          aria-label={`Digit ${index + 1}`}
          className={invalid ? "invalid-input" : ""}
          value={digit}
          disabled={disabled}
          autoFocus={index === 0}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setFrom(index, e.target.value)}
          onPaste={(e) => {
            e.preventDefault();
            setFrom(0, e.clipboardData.getData("text"));
          }}
          onKeyDown={(e) => {
            if (e.key === "Backspace") {
              e.preventDefault();
              if (digit) {
                onChange(value.slice(0, index) + value.slice(index + 1));
              } else if (index > 0) {
                onChange(value.slice(0, index - 1) + value.slice(index));
                refs.current[index - 1]?.focus();
              }
            } else if (e.key === "ArrowLeft" && index > 0) {
              refs.current[index - 1]?.focus();
            } else if (e.key === "ArrowRight" && index < CODE_LENGTH - 1) {
              refs.current[index + 1]?.focus();
            }
          }}
        />
      ))}
    </div>
  );
}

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

  // Two steps: the details form, then "Verify your email" with the code we send when
  // the customer presses Register. The account is created once the code is right.
  const [step, setStep] = useState("details");
  const [emailCode, setEmailCode] = useState("");
  const [emailVerificationToken, setEmailVerificationToken] = useState("");
  const [emailNotice, setEmailNotice] = useState("");
  const [emailError, setEmailError] = useState("");
  const [codeError, setCodeError] = useState("");
  const [isSendingCode, setIsSendingCode] = useState(false);
  const [emailWait, setEmailWait] = useState(0);
  const isEmailVerified = Boolean(emailVerificationToken);
  const cleanEmail = String(email || "").trim();

  useEffect(() => {
    if (emailWait <= 0) return undefined;
    const t = setTimeout(() => setEmailWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [emailWait]);

  const resetEmailVerification = () => {
    setEmailCode("");
    setEmailVerificationToken("");
    setEmailNotice("");
    setCodeError("");
  };

  // Sends the code. Returns true when the customer should go on to the code step.
  const sendEmailCode = async () => {
    setEmailError("");
    setCodeError("");
    setIsSendingCode(true);
    try {
      const res = await axios.post("/api/auth/register/email-code", {
        email: cleanEmail,
        name,
        honey_pot_field: honeyPot
      });
      setEmailCode("");
      setEmailNotice(res.data?.message || `We've sent a 6-digit code to ${cleanEmail}.`);
      setEmailWait(60);
      return true;
    } catch (err) {
      const retryAfter = Number(err?.response?.data?.retryAfter || 0);
      if (retryAfter > 0) {
        // A code was sent a moment ago and is still valid: let them enter it
        setEmailWait(retryAfter);
        setEmailNotice(`We've already sent a code to ${cleanEmail}. Enter it below.`);
        return true;
      }
      const message = err?.response?.data?.message || "Couldn't send the code. Please try again.";
      if (step === "verify") setCodeError(message);
      else setEmailError(message);
      return false;
    } finally {
      setIsSendingCode(false);
    }
  };

  // On a step change, bring the card's top into view (on phones the form is long)
  const cardRef = useRef(null);
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    const card = cardRef.current;
    if (card && card.getBoundingClientRect().top < 80) {
      card.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [step]);

  const goBackToDetails = () => {
    setStep("details");
    setCodeError("");
    setError("");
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

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setEmailError("Please enter a valid email address.");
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

    // Everything checks out: email the code and move to the code step
    if (!isEmailVerified) {
      if (await sendEmailCode()) setStep("verify");
      return;
    }

    await createAccount(emailVerificationToken);
  };

  const createAccount = async (verificationToken) => {
    const fullPhone = getFullPhoneNumber();
    const phoneValidation = validatePhoneNumber(fullPhone, phoneCountry);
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
          emailVerificationToken: verificationToken
        }
      );
      navigate(redirectTarget(search, "/"), { replace: true });
    } catch (err) {
      const message = err?.response?.data?.message || "Registration failed";
      if (err?.response?.data?.code === "EMAIL_NOT_VERIFIED") {
        // The verified code ran out: ask for a new one on the code step
        resetEmailVerification();
        setStep("verify");
        setCodeError("Your code has expired. Please press Resend code to get a new one.");
      } else {
        // Something in the details (e.g. phone already used): back to the form to fix it
        setStep("details");
        setError(message);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  // Code step: check the code, then create the account straight away
  const handleVerifyAndCreate = async () => {
    setCodeError("");
    if (emailCode.length !== CODE_LENGTH) {
      setCodeError("Please enter the 6-digit code from your email.");
      return;
    }
    if (!turnstileToken) {
      setCodeError("Please wait a moment for the security check, then try again.");
      return;
    }
    let token = emailVerificationToken;
    if (!token) {
      setIsSubmitting(true);
      try {
        const res = await axios.post("/api/auth/register/email-code/verify", { email: cleanEmail, code: emailCode });
        token = res.data?.emailVerificationToken || "";
        setEmailVerificationToken(token);
      } catch (err) {
        setEmailCode("");
        setCodeError(err?.response?.data?.message || "That code isn't right. Please check and try again.");
        setIsSubmitting(false);
        return;
      }
    }
    await createAccount(token);
  };

  const handleFormSubmit = (e) => {
    if (step === "verify") {
      e.preventDefault();
      handleVerifyAndCreate();
      return;
    }
    handleSubmit(e);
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

        <section className="register-card" ref={cardRef}>
          <h2>{step === "verify" ? "Verify your email" : "Create Account"}</h2>
          {error && step === "details" && <p className="register-error">{error}</p>}

          <form onSubmit={handleFormSubmit} className="register-form" noValidate={step === "verify"}>
            {step === "verify" && (
              <div className="register-verify-step">
                <div className="register-verify-icon" aria-hidden="true">
                  <MailCheck size={26} />
                </div>
                <p className="register-verify-text">
                  We've sent a 6-digit code to <strong>{cleanEmail}</strong>
                </p>
                <button type="button" className="register-link-btn" onClick={goBackToDetails}>
                  <ArrowLeft size={14} aria-hidden="true" /> Change email
                </button>

                <CodeBoxes
                  value={emailCode}
                  onChange={(next) => {
                    setEmailCode(next);
                    if (codeError) setCodeError("");
                  }}
                  disabled={isSubmitting}
                  invalid={Boolean(codeError)}
                />
                {codeError && (
                  <span className="register-field-error register-field-error-inline" role="alert">
                    <AlertTriangle size={14} className="ui-inline-icon" aria-hidden="true" />{codeError}
                  </span>
                )}
                {!codeError && emailNotice && <span className="register-verify-note">The code is valid for 15 minutes.</span>}
              </div>
            )}

            <div className="register-details-step" hidden={step !== "details"}>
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

              <label htmlFor="register-email">Email</label>
              <input
                id="register-email"
                type="email"
                placeholder="Enter your email"
                autoComplete="email"
                value={email}
                className={emailError ? "invalid-input" : ""}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (emailError) setEmailError("");
                  if (emailVerificationToken || emailNotice) resetEmailVerification();
                }}
                required
              />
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
            </div>

            {/* Cloudflare Turnstile Bot Verification: stays on the page for both steps,
                so its token keeps refreshing while the customer finds the code */}
            <TurnstileWidget
              onVerify={(token) => setTurnstileToken(token)}
              onExpire={() => setTurnstileToken("")}
            />

            <button type="submit" disabled={isSubmitting || isSendingCode || !turnstileToken}>
              {!turnstileToken
                ? "Verifying Security..."
                : step === "verify"
                  ? isSubmitting
                    ? "Creating your account..."
                    : "Verify & Create Account"
                  : isSendingCode
                    ? "Sending code..."
                    : isSubmitting
                      ? "Creating..."
                      : "Register"}
            </button>

            {step === "verify" && (
              <div className="register-verify-footer">
                <p>
                  Didn't get it?{" "}
                  {emailWait > 0 ? (
                    <span className="register-resend-wait">
                      Resend code in {Math.floor(emailWait / 60)}:{String(emailWait % 60).padStart(2, "0")}
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="register-link-btn"
                      onClick={sendEmailCode}
                      disabled={isSendingCode || isSubmitting}
                    >
                      {isSendingCode ? "Sending..." : "Resend code"}
                    </button>
                  )}
                </p>
                <p className="register-verify-hint">Can't find it? Check your spam or promotions folder.</p>
              </div>
            )}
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
