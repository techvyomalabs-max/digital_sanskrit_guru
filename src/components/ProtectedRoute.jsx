import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "../hooks/useAuth";

// Pages that need a login. A guest goes to the login page and, after signing in or
// signing up, comes back to the page they asked for (e.g. checkout), not the home page.
function ProtectedRoute({ children }) {
  const { user } = useAuth();
  const location = useLocation();

  if (!user) {
    const back = `${location.pathname}${location.search}${location.hash}`;
    return <Navigate to={`/login?redirect=${encodeURIComponent(back)}`} replace />;
  }

  return children;
}

export default ProtectedRoute;
