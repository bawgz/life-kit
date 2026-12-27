import { Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "./auth.js";
import ExerciseHistory from "./pages/ExerciseHistory.js";
import Exercises from "./pages/Exercises.js";
import KneeTrend from "./pages/KneeTrend.js";
import StatusBanner from "./components/StatusBanner.js";
import NavBar from "./components/NavBar.js";
import Login from "./pages/Login.js";
import Plans from "./pages/Plans.js";
import PlanDetail from "./pages/PlanDetail.js";
import Sessions from "./pages/Sessions.js";
import SessionDetail from "./pages/SessionDetail.js";

function AppRoutes() {
  const { status } = useAuth();

  if (status === "checking") return <p className="centered-page">Loading...</p>;
  if (status === "unauthenticated") return <Login />;

  return (
    <>
      <NavBar />
      <StatusBanner />
      <main className="content">
        <Routes>
          <Route path="/" element={<Plans />} />
          <Route path="/plans/:id" element={<PlanDetail />} />
          <Route path="/sessions" element={<Sessions />} />
          <Route path="/sessions/:id" element={<SessionDetail />} />
          <Route path="/exercises" element={<Exercises />} />
          <Route path="/exercises/history" element={<ExerciseHistory />} />
          <Route path="/knee" element={<KneeTrend />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AppRoutes />
    </AuthProvider>
  );
}
