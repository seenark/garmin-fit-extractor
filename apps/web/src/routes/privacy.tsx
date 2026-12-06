import { createFileRoute } from "@tanstack/react-router";
import { PrivacyPolicy } from "../components/privacy-policy";

// Public: the policy must be readable before sign-in.
export const Route = createFileRoute("/privacy")({ component: PrivacyPolicy });
