import { Link, NavLink, useLocation } from "react-router-dom";
import { useAuth } from "../auth.js";

export default function NavBar() {
  const { logout } = useAuth();
  const inHistory = /^\/(exercises|knee)/.test(useLocation().pathname);
  return (
    <nav className="topnav">
      <div className="topnav-inner">
        <Link to="/" className="brand">
          life-kit<span className="dot">.</span>
        </Link>
        <div className="tabs">
          <NavLink to="/" end className={({ isActive }) => `tab${isActive ? " active" : ""}`}>
            Workouts
          </NavLink>
          <NavLink
            to="/sessions"
            className={({ isActive }) => `tab${isActive || inHistory ? " active" : ""}`}
          >
            History
          </NavLink>
          <button className="signout" onClick={() => logout().catch((e: Error) => window.alert(e.message))}>
            Out
          </button>
        </div>
      </div>
    </nav>
  );
}
