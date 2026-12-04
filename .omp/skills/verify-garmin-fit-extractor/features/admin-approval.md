# Admin approval of users (recipe only, not scripted)

New Google users are `Pending`; every data API returns `403 ACCOUNT_NOT_APPROVED` until an admin approves them.

## Sub-features
- Admin PWA at `/admin/` (separate Vite app `apps/admin`); approve, suspend, reactivate, delete with typed-email confirmation; audit log.

## How to get to it (user POV)
`/admin/` → sign in with `ADMIN_USERNAME` / password.

## Driving it with Playwright
launch.sh configures `e2e-admin` / `e2e-admin-password` but serves only the main SPA build. To drive it, run `cd apps/admin && bunx --no-env-file vite build --outDir ../web/.e2e-dist-verify-3199/admin` after launch (the API serves `<static dir>/admin`), create a pending user with `curl -c /dev/null "$VERIFY_URL/api/v1/auth/test-login?user=p1&status=Pending"`, then follow `apps/admin/e2e/admin.spec.ts`. Unverified here.

## Gotchas
- Without ADMIN_* env every `/api/admin/*` is `503 ADMIN_NOT_CONFIGURED`.
- This recipe was not run by the skill author; treat it as a lead, and fix this file when you run it.
