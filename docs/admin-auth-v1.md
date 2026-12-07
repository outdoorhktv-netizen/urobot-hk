# UROBOT.HK Admin Authentication v1

## Scope

This release adds administrator sign-in, one-time initial administrator setup, server-side sessions, login throttling, and authenticated draft preview. It does not add public registration, article editing, or publishing controls.

Existing public routes remain published-only:
- `GET /api/categories`
- `GET /api/resources` — always filters `status = 'published'`

Protected routes:
- `GET /api/auth/status`
- `POST /api/auth/bootstrap` — only succeeds while no `admin` role exists and requires the `ADMIN_BOOTSTRAP_TOKEN` Worker secret
- `POST /api/auth/login`
- `GET /api/auth/me`
- `POST /api/auth/logout`
- `GET /api/admin/resources?status=draft`
- `GET /api/admin/resources/:id`

## Security controls

- Passwords are hashed with PBKDF2-HMAC-SHA-256 (310,000 iterations) and a per-password random salt.
- Sessions use cryptographically random opaque tokens. Only SHA-256 token hashes are stored in D1.
- Session cookies are HttpOnly, Secure, SameSite=Lax, and expire after 12 hours.
- The Pages Function at `/api/*` proxies requests to the Worker, making the cookie first-party on the Pages site rather than relying on third-party cookies.
- State-changing authentication requests require an allowed Origin and the `X-Requested-With: urobot-admin` header.
- Failed logins are throttled per email after five attempts in a 15-minute window.
- Every protected content endpoint checks the active user's `role = 'admin'` on the server.
- Draft article text is rendered with DOM `textContent`, not injected as HTML.
- The initial setup route permanently closes after the first administrator role is created.

## Deployment prerequisites

1. Apply `migrations/0003_admin_auth.sql` to the existing `urobot-db` D1 database. It creates `auth_sessions` and `auth_login_attempts`; it does not alter or delete users or resources.
2. Keep the Worker D1 binding named `DB` and pointing to `urobot-db`.
3. Add a Worker secret named `ADMIN_BOOTSTRAP_TOKEN` containing a unique high-entropy value. Never commit the value to GitHub or enter it into a public chat.
4. Deploy `worker/index.js` as the source for the existing `urobot-api` Worker.
5. Merge this branch into `main` and allow Cloudflare Pages to deploy. The Pages Functions proxy and admin page are then available at `/api/*` and `/admin.html`.

## Verification checklist

- `/api/health` reports database connected.
- `/api/categories` still returns all 12 categories.
- Public `/api/resources` returns only published resources (the 24 drafts remain hidden).
- Before initial setup, `/api/auth/status` reports `bootstrap_available: true`.
- An incorrect setup token is rejected; a correct token creates one admin and a session.
- A second bootstrap attempt is rejected.
- Admin login works and logout revokes the session.
- Unauthenticated requests to `/api/admin/resources` return 401.
- An authenticated admin can preview the 24 draft resources.
- After logout, draft API requests return 401 again.

## Rollback

If a deployment issue occurs, restore the previous Worker source and/or revert the Pages deployment. The migration is additive and leaves existing public data untouched. Do not drop the new auth tables as part of a routine rollback; active sessions can simply be revoked by deleting rows from `auth_sessions`.
