import { Navigate } from "@tanstack/react-router";
import { useGenie } from "@/hooks/genie-context";
import { StateNotice } from "./ui";
// Presentation gate only. The Node service owns sessions and authorizes every request.
export function sessionDestination(auth, mode = "private") {
  if (auth?.status === "loading") return null;
  const signedIn = auth?.status === "authenticated" && Boolean(auth?.user);
  if (mode === "guest")
    return signedIn ? (auth.needsProfile ? "/settings" : "/genie") : null;
  return signedIn ? null : "/login";
}
export function SessionBoundary({ children, mode = "private" }) {
  const { auth } = useGenie();
  if (auth?.status === "loading")
    return (
      <main className="standard-page">
        <StateNotice state="loading" message="Checking your account…" />
      </main>
    );
  const destination = sessionDestination(auth, mode);
  return destination ? <Navigate to={destination} replace /> : children;
}
