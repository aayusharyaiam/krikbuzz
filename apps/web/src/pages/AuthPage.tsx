import { useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { ApiError } from "../lib/api";
import { useAuth } from "../auth/AuthContext";

interface AuthPageProps {
  mode: "login" | "signup";
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function AuthPage({ mode }: AuthPageProps) {
  const { user, ready, login, signup } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const next = (() => {
    const raw = searchParams.get("next");
    return raw && raw.startsWith("/") && !raw.startsWith("//") ? raw : "/match/demo";
  })();

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ name?: string; email?: string; password?: string }>({});

  if (ready && user) return <Navigate to={next} replace />;

  const validate = () => {
    const errors: { name?: string; email?: string; password?: string } = {};
    if (mode === "signup" && (name.trim().length < 2 || name.trim().length > 40)) {
      errors.name = "Name must be between 2 and 40 characters.";
    }
    if (!EMAIL_PATTERN.test(email.trim())) errors.email = "Enter a valid email address.";
    if (mode === "signup" && password.length < 8) errors.password = "Password must be at least 8 characters.";
    if (mode === "login" && password.length === 0) errors.password = "Enter your password.";
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!validate()) return;
    setSubmitting(true);
    try {
      if (mode === "login") await login(email.trim(), password);
      else await signup(name.trim(), email.trim(), password);
      navigate(next, { replace: true });
    } catch (err) {
      if (err instanceof ApiError) setError(err.message);
      else setError("Something went wrong. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const otherLink = `${mode === "login" ? "/signup" : "/login"}${
    searchParams.get("next") ? `?next=${encodeURIComponent(next)}` : ""
  }`;

  return (
    <main id="main" className="auth" tabIndex={-1}>
      <section className="box auth__card" aria-labelledby="auth-title">
        <h1 id="auth-title" className="auth__title">
          {mode === "login" ? "Sign in" : "Create an account"}
        </h1>
        <p className="muted muted--sm">
          {mode === "login"
            ? "Predict overs, chat and see where you stand on the leaderboard."
            : "You need one to predict overs and chat. Watching is free for everyone."}
        </p>

        <form className="auth__form" onSubmit={submit} noValidate>
          {mode === "signup" ? (
            <div className="field">
              <label htmlFor="auth-name">Display name</label>
              <input
                id="auth-name"
                className="input"
                type="text"
                value={name}
                onChange={(event) => setName(event.target.value)}
                autoComplete="nickname"
                placeholder="e.g. Priya"
                maxLength={40}
                aria-invalid={fieldErrors.name ? true : undefined}
                aria-describedby={fieldErrors.name ? "auth-name-error" : undefined}
                required
              />
              {fieldErrors.name ? (
                <p id="auth-name-error" className="form-error">
                  {fieldErrors.name}
                </p>
              ) : null}
            </div>
          ) : null}

          <div className="field">
            <label htmlFor="auth-email">Email</label>
            <input
              id="auth-email"
              className="input"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="email"
              placeholder="you@example.com"
              inputMode="email"
              aria-invalid={fieldErrors.email ? true : undefined}
              aria-describedby={fieldErrors.email ? "auth-email-error" : undefined}
              required
            />
            {fieldErrors.email ? (
              <p id="auth-email-error" className="form-error">
                {fieldErrors.email}
              </p>
            ) : null}
          </div>

          <div className="field">
            <label htmlFor="auth-password">Password</label>
            <div className="input-group">
              <input
                id="auth-password"
                className="input"
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete={mode === "login" ? "current-password" : "new-password"}
                placeholder={mode === "signup" ? "At least 8 characters" : "Your password"}
                aria-invalid={fieldErrors.password ? true : undefined}
                aria-describedby={fieldErrors.password ? "auth-password-error" : undefined}
                required
              />
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => setShowPassword((value) => !value)}
                aria-pressed={showPassword}
              >
                {showPassword ? "Hide" : "Show"}
              </button>
            </div>
            {fieldErrors.password ? (
              <p id="auth-password-error" className="form-error">
                {fieldErrors.password}
              </p>
            ) : null}
          </div>

          <div aria-live="assertive">
            {error ? (
              <p className="form-error form-error--box" role="alert">
                {error}
              </p>
            ) : null}
          </div>

          <button type="submit" className="btn btn--primary" disabled={submitting}>
            {submitting ? (mode === "login" ? "Signing in…" : "Creating account…") : mode === "login" ? "Sign in" : "Create account"}
          </button>
        </form>

        <p className="auth__switch muted muted--sm">
          {mode === "login" ? (
            <>
              New to Krikbuzz? <Link to={otherLink}>Create an account</Link>
            </>
          ) : (
            <>
              Already have an account? <Link to={otherLink}>Sign in</Link>
            </>
          )}
        </p>
        <p className="auth__switch">
          <Link to="/match/demo" className="link-btn">
            Back to the match
          </Link>
        </p>
      </section>
    </main>
  );
}
