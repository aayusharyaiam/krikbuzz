import { BrowserRouter, NavLink, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "./auth/AuthContext";
import { AuthPage } from "./pages/AuthPage";
import { MatchPage } from "./pages/MatchPage";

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
            Krikbuzz
          </NavLink>

          <nav className="site-nav" aria-label="Main navigation">
            {ready && user ? (
              <>
                <span className="site-nav__user" title={`Signed in as ${user.email}`}>
                  {user.name}
                  {user.role === "admin" ? " (admin)" : ""}
                </span>
                <button type="button" onClick={logout}>
                  Sign out
                </button>
              </>
            ) : ready ? (
              <>
                <NavLink to="/login">Sign in</NavLink>
                <NavLink to="/signup">Join</NavLink>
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
      <p>
        Krikbuzz shows a simulated T20 that never stops. Teams and players are used for illustration; scores are not
        from real matches.
      </p>
    </footer>
  );
}

function NotFound() {
  return (
    <main id="main" className="page" tabIndex={-1}>
      <section className="box state-card">
        <h1>Page not found</h1>
        <p className="muted">There is one match on right now.</p>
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
