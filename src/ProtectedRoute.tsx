import React, { useEffect, useState } from "react";
import { Navigate, Outlet } from "react-router-dom";
import { useSelector } from "react-redux";
import { RootState } from "./Redux/store";
import API_BASE_URL from "./config";
import { useSessionRenewal } from "./hooks/useSessionRenewal";
import { expireSession, isTokenExpired, readStoredToken, restoreSession } from "./utils/session";

const ProtectedRoute: React.FC = () => {
  const reduxToken = useSelector((state: RootState) => state.auth.token);

  // A remembered session can restore its access token from the server cookie.
  const token = reduxToken || readStoredToken();
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    let active = true;
    if (token && !isTokenExpired(token)) {
      void fetch(`${API_BASE_URL}/api/login/session-status`, {
        headers: { Authorization: `Bearer ${token}` },
      }).then(response => {
        if (response.status === 401 || response.status === 403) expireSession();
      }).catch(() => {}).finally(() => { if (active) setChecking(false); });
      return;
    }
    void restoreSession().then(() => { if (active) setChecking(false); });
    return () => { active = false; };
  }, [token]);

  // Renews the token a few minutes before it expires, so a session being
  // worked in does not die at the API's 60-minute mark. Mounted here because
  // this layout route stays mounted across every authenticated screen.
  useSessionRenewal();

  // A token that exists but is past `exp` is not a session: the API refuses it
  // and every [Authorize] call 401s. Checking only for presence is what used
  // to leave the app looking signed in while nothing authenticated worked.
  // The hook clears the stale session and leaves the reason for the login
  // screen to show; this redirect is the same destination either way.
  if (checking) return null;
  if (!token || isTokenExpired(token)) {
    sessionStorage.setItem("returnAfterLogin", window.location.hash.slice(1));
    return <Navigate to="/" replace />;
  }

  return <Outlet />;
};

export default ProtectedRoute;
