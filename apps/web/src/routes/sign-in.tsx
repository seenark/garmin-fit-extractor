import { Navigate, createFileRoute } from "@tanstack/react-router";
import { SignInScreen } from "../components/sign-in-screen";
import { Route as RootRoute } from "./__root";

type SignInSearch = { continue?: string };

// Public. Also where an OAuth client authorization sends a signed-out user, with its handoff token in `continue`.
export const Route = createFileRoute("/sign-in")({
  validateSearch: (search: Record<string, unknown>): SignInSearch => ({
    continue: typeof search.continue === "string" && search.continue ? search.continue : undefined,
  }),
  component: SignInPage,
});

function SignInPage() {
  const { user } = RootRoute.useLoaderData();
  const { authError } = RootRoute.useSearch();
  const { continue: continueToken } = Route.useSearch();
  // A signed-in account that already accepted the policy has nothing to do here; one that must re-accept signs in again.
  if (user && !user.privacyConsentRequired) return <Navigate to="/" replace />;
  return <SignInScreen authError={authError === "AUTH_FAILED"} continueToken={continueToken} />;
}
