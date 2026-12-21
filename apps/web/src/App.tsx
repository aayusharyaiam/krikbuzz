import { BrowserRouter, NavLink, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "./auth/AuthContext";
import { AuthPage } from "./pages/AuthPage";
import { MatchPage } from "./pages/MatchPage";

function BrandMark() {
  return (
    <svg viewBox="0 0 32 32" width="28" height="28" aria-hidden="true" className="brand__mark">
      <rect width="32" height="32" rx="8" fill="url(#kb-grad)" />
      <path
        d="M7 20.5c2.6 0 3.2-2.3 4.4-5.4C12.8 11 14 8 17.4 8c2.3 0 3.6 1.2 4.6 3"
        fill="none"
        stroke="#07110d"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <circle cx="22.5" cy="22" r="3" fill="#07110d" />
      <path d="M20.6 20.1l3.8 3.8" stroke="#b8ff3c" strokeWidth="1.1" strokeLinecap="round" />
      <defs>
        <linearGradient id="kb-grad" x1="0" y1="0" x2="32" y2="32" gradientUnits="userSpaceOnUse">
          <stop stopColor="#c8ff4d" />
          <stop offset="1" stopColor="#ffb347" />
        </linearGradient>
      </defs>
    </svg>
  );
}

function Header() {
  const { user, ready, logout } = useAuth();
  return (
    <>
      <a className="skip-link" href="#main">
        Skip to match
      </a>
      <header className="site-header">
        <div className="site-header__inner">
          <NavLink to="/match/demo" className="brand" aria-label="Krikbuzz Live home">
            <BrandMark />
            <span className="brand__text">
              <span className="brand__name">Krikbuzz</span>
              <span className="brand__tag">LIVE</span>
            </span>
          </NavLink>

          <nav className="site-nav" aria-label="Main navigation">
            <NavLink
              to="/match/demo"
              className={({ isActive }) => `nav-link nav-link--centre${isActive ? " nav-link--active" : ""}`}
            >
              Match centre
            </NavLink>
            {ready && user ? (
              <>
                <span className="user-chip" title={`Signed in as ${user.email}`}>
                  <span className="user-chip__dot" aria-hidden="true" />
                  <span className="user-chip__name">{user.name}</span>
                  {user.role === "admin" ? <span className="badge badge--admin">Admin</span> : <span className="user-chip__role">Fan</span>}
                </span>
                <button type="button" className="btn btn--ghost btn--sm" onClick={logout}>
                  Sign out
                </button>
              </>
            ) : ready ? (
              <>
                <NavLink to="/login" className={({ isActive }) => `nav-link nav-link--signin${isActive ? " nav-link--active" : ""}`}>
                  Sign in
                </NavLink>
                <NavLink to="/signup" className="btn btn--primary btn--sm">
                  <span className="nav-cta__long">Join as a fan</span>
                  <span className="nav-cta__short" aria-hidden="true">Join</span>
                </NavLink>
              </>
            ) : null}
          </nav>
        </div>
      </header>
    </>
  );
}

function Footer() {
  return (
    <footer className="site-footer">
      <div className="site-footer__inner">
        <p>
          <strong>Krikbuzz Live</strong> · Real-time cricket, called live. Predictions score 10 for an exact bucket and 3
          for an adjacent one. AI answers are grounded in stored match data.
        </p>
        <p className="muted muted--sm">
          Demo match loops continuously · Keyboard friendly · Works offline with your last saved scorecard.
        </p>
      </div>
    </footer>
  );
}

function NotFound() {
  return (
    <main id="main" className="page" tabIndex={-1}>
      <section className="state-card">
        <div className="state-card__icon" aria-hidden="true">🏏</div>
        <h1>That page doesn&apos;t exist</h1>
        <p className="muted">The match centre lives at /match/demo.</p>
        <div className="state-card__actions">
          <NavLink className="btn btn--primary" to="/match/demo">
            Go to the live match
          </NavLink>
        </div>
      </section>
    </main>
  );
}

export function AppRoutes() {
  return (
    <>
      <Header />
      <Routes>
        <Route path="/" element={<Navigate to="/match/demo" replace />} />
        <Route path="/login" element={<AuthPage mode="login" />} />
        <Route path="/signup" element={<AuthPage mode="signup" />} />
        <Route path="/match/:id" element={<MatchPage />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
      <Footer />
    </>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <div className="app-shell">
          <AppRoutes />
        </div>
      </AuthProvider>
    </BrowserRouter>
  );
}
