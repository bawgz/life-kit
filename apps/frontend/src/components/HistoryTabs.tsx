import { NavLink } from "react-router-dom";

/** Switches the History section between past sessions and per-exercise progress. */
export default function HistoryTabs() {
  return (
    <nav className="segmented" aria-label="History view">
      <NavLink to="/sessions">Sessions</NavLink>
      <NavLink to="/exercises">Exercises</NavLink>
    </nav>
  );
}
