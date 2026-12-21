# Fenlo Vercel Functions fallback preparation

This branch extracts the existing Express application from its standalone listener so Vercel can build it as one Node function. The existing frontend, current API hosting and production traffic are unchanged.

## Isolated Preview setup

- Use a dedicated protected Vercel deployment with Root Directory `backend`, Express preset, no output directory override, and Node 22 or newer.
- Do not set `DATABASE_URL`, `GROQ_API_KEY`, or `GEMINI_API_KEY` on this deployment. `GET /health` is a process smoke check, returns `ready: false`, and never probes the database.
- Optionally set `FENLO_PREVIEW_SMOKE_TOKEN` to a random secret of at least 32 bytes on **Preview only**. Keep it server-side and use it as a bearer header for fixture-only POSTs to `/api/parse` and `/api/export`. Do not embed it in the frontend. Every other application route remains closed. A Production-target deployment cannot enable these handlers.
- Run `npm ci` then `npm test` from `backend` for the local HTTP smoke suite. It uses synthetic data only. Preview uploads cap the file at 4 MiB to leave room for multipart overhead under the default 4.5 MB Vercel request limit.

## Before switching live traffic

Do not attach a production database or AI provider to this preview. A production cutover requires server-verified Neon Auth identity, a verified guest policy (or required sign-in), and server-owned plan states. Use two synthetic accounts to test access isolation for submissions and quotas.

Use an isolated Neon staging branch for authenticated tests, and fail closed on database errors instead of using the process-local memory store in Functions. Verify account history, generation with configured credentials, parsing and exports with real-size fixtures, and protect input and AI endpoints with quotas/rate limits. For files over the Vercel request cap, add direct private object-storage uploads and a separately verified processing flow; a storage integration is not included here. After all checks, deploy and point the frontend `API_URL` to the verified HTTPS API, allow the exact frontend origin, and preserve the previous configuration for rollback.

## Managed account verification (preview only)

The branch no longer trusts `X-Fenlo-User-Id` on either entry point. The web
client uses `@neon/auth` to obtain a short-lived account token, and the API
validates it against the configured branch's JWKS using the issuer and audience
reported by the [Neon Managed Auth JWT contract](https://neon.com/docs/auth/guides/plugins/jwt).
Record ownership is derived from the authenticated `sub`; guests can browse
the web UI but cannot access a durable history, upload, export, or generate.
Old local guest IDs have no proof of ownership and are not promoted into accounts.

For an isolated **Vercel Preview**, set `FENLO_ACCOUNTS_PREVIEW=1` on the API,
`NEON_AUTH_URL` to the disposable branch auth URL, `DATABASE_URL` to a
TLS-enabled disposable database containing the Fenlo schema and fixtures only,
and `ALLOWED_ORIGINS` to the exact frontend preview URL. Use the same
`NEON_AUTH_URL` in the frontend preview, set `API_URL` to the API preview,
and authorize the exact frontend origin in that isolated Neon Auth config.
Do not attach production secrets/data to a preview. Do not set
`FENLO_PREVIEW_SMOKE_TOKEN` in accounts mode. Production Vercel deployments
of this branch remain closed by default and generation/regeneration are
unmounted in every hosted deployment. Self-service plan changes are disabled.

Before cutover: run `cd backend && npm ci && npm test`. In a disposable deployed
preview, sign in with two independent fixtures, confirm each account sees its
own records and receives not-found for the other account, and verify logout/
reload, email sign-in and the actual managed Google callback. Validate the
existing rows are mapped to real Neon user IDs without reassigning any guest
records; prior header-based writes do not establish ownership provenance.
Decide how to handle preexisting rows before opening them on production. Run
the protected Vercel API browser smoke before any front-end routing changes.
Generation requires an independently verified, concurrency-safe quota and a
configured provider without fake-response fallback. No usage key/email/payment
provider needs to be enabled to test the account routes.
