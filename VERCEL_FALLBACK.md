# Fenlo Vercel API fallback

The backend is a Vercel Express function from the `backend` root. Use the
Express preset, no output directory override, and Vercel Node.js 22+.

## Safe staging

With no environment changes, `GET /health` returns verification-only
(`ready:false`). App routes remain unavailable. Optionally configure
`FENLO_PREVIEW_SMOKE_TOKEN` (random, at least 32 bytes, server-side Preview
only) for fixture parse/export with **no database or AI keys configured**.
The endpoint accepts uploads up to 4 MiB on Vercel to leave multipart headroom.
Larger uploads would need a separate private object-storage flow.

For authenticated QA, use a disposable Neon Auth + database branch with
synthetic accounts/data, `NEON_AUTH_URL`, `DATABASE_URL`, exact
comma-separated HTTPS `ALLOWED_ORIGINS`, and `FENLO_ACCOUNTS_PREVIEW=1`.
There is no automatic fallback to in-memory storage when a database is
configured, and Vercel never uses it. Frontend uses the same Auth URL, requires
a managed signed-in account for API work, and sends a short-lived Neon JWT.
There are no guest account records in this mode. The API uses the verified
`sub`, never the browser's claimed account ID. Set frontend `API_URL` to
the verified HTTPS API endpoint; allow the frontend origin in Neon Auth.

## Generation and quotas

Generation is off until you set **all** of these on the API:

- `FENLO_GENERATION_ENABLED=1`, `FENLO_AI_PROVIDER=groq` **or** `gemini`
- A corresponding provider key and exact configured model (no fallback model).
- Both positive `FENLO_GENERATION_MONTHLY_CAP` (per account) and
  `FENLO_GENERATION_GLOBAL_MONTHLY_CAP` (all provider attempts).
- Apply the additive `backend/sql/20261222-generation-budget.sql` to an
  existing database. On a new QA database apply `backend/sql/schema.sql`.

One database transaction reserves both quotas before a provider call. Further
parallel requests are rejected at the cap. The service-wide cap charges attempts
including timeouts (provider may still bill) while handled failures release the
account reservation. If a process dies mid-request or cannot restore a credit
because the database is down, the reservation remains conservative until recovery
or the UTC monthly reset. No provider key, user submission, or provider error body
is logged. The use of a provider's private responses, unconfigured fallback AI,
and demo text are all disabled.

Self-service plan changes remain unavailable, and legacy `usage.plan` values
can never raise a limit: the old client could set those values, so they are not
proof of an entitlement. Existing rows are not rewritten. Create a separate
audited entitlement source before re-enabling product tiers.

## Live cutover checklist

1. Keep `FENLO_ACCOUNTS_PRODUCTION` unset until staging has passed; the production
   Vercel function remains closed otherwise. Test backend with `npm ci && npm test`;
   the suite uses disposable Postgres and make-believe provider responses only.
2. Verify real staged sign-in, session restore, and sign-out; verify two managed
   accounts only read their own records and cannot regenerate each other's.
   Verify parsing and export, and if authorized, a real provider call on QA data.
   Sign-out ends the app session; an issued bearer only expires at its JWT TTL.
3. Audit ownership provenance in the existing DB without returning user records
   to support chat. Match existing rows to the exact Neon branch users; mapping
   is not historical proof, because the old API accepted claimed IDs. Do not
   adopt guest IDs or change account identifiers. Back up data and decide how
   to handle historical rows before connecting production.
4. Apply the additive migration after backup/approval and configure exact live
   frontend origin and provider limits, then explicitly enable
   `FENLO_ACCOUNTS_PRODUCTION=1`. Disable the old header-trusting API before
   exposing the recovered history. Verify original records with a controlled
   account and preserve the previous frontend configuration for rollback
   without re-exposing the insecure API.

## One-origin Preview (optional)

On **Preview only**, set `FENLO_SAME_ORIGIN_PREVIEW=1` and keep the Express
project root at `backend`. The build needs access to the sibling `frontend/`
source (enable Vercel's monorepo option to include files outside the root if
necessary). `npm run build:preview` copies frontend inputs to a scratch directory,
builds the SPA with a relative API URL, and publishes the result as
`backend/public/`. The original frontend is not modified. Vercel serves static
assets directly from `public/`, rewrites the known SPA routes, and leaves
`/api/*` and `/health` on the Express function. If the CDN does not collect
generated static assets, Express serves the same exact assets from its traced,
build-generated module. Only the preview build emits asset bytes; do not commit
the generated manifest. Preview HTML and robots exclude indexing; production
canonical metadata is retained.

Use the exact generated `https://${VERCEL_URL}` Preview link, not an arbitrary
alias, and add that exact HTTPS origin to the **disposable** Neon Auth branch.
For authenticated staging also use the settings above, including
`FENLO_ACCOUNTS_PREVIEW=1`, `NEON_AUTH_URL` and `DATABASE_URL`. The API derives
the exact same-origin allowlist from Vercel's trusted deployment environment URL;
it does not use incoming Host headers. Continue to use an explicit
`ALLOWED_ORIGINS` on split deployments. The combined build refuses to generate
frontend files when `VERCEL_ENV=production`; existing standalone frontend
build and API-only default are unchanged.

Local reproduction (without real DB or provider keys):
`cd backend; FENLO_SAME_ORIGIN_PREVIEW=1 npm run build:preview;
FENLO_SAME_ORIGIN_PREVIEW=1 VERCEL_ENV=preview npm start`.
Check `/`, `/history`, `/result/example`, `/assets/js/core/config.js` and
`/health`. The API must stay unavailable without account configuration.

## One-request provider acceptance smoke

This opt-in test runs only in a protected Vercel Preview with the exact disposable Fenlo QA Neon auth endpoint and database; never use production, copied production data, or real users. Confirm QA email verification is disabled before creating the synthetic account. Set branch-scoped `FENLO_RUN_PROVIDER_SMOKE=1`, `FENLO_ACCOUNTS_PREVIEW=1`, the approved provider and exact model, and supply its credential through the approved secret transfer. Leave `FENLO_RUN_LIVE_SMOKE`, `FENLO_GENERATION_ENABLED` and production activation unset. The child process enables generation only for its loopback test; hosted generation stays off.

An atomic QA marker and durable global budget gate one synthetic provider attempt. The runner verifies managed sign-in, arithmetic output, persisted ownership, and quota. It deletes only the synthetic submission and usage rows, invalidates the temporary session, and preserves the marker and global budget so a retry or deploy cannot spend twice. A blank synthetic Auth user can remain in the disposable project for admin cleanup. No passwords, tokens, output, key values, or provider error bodies are logged. Turn off the smoke flag after the first result and do not manually retry a possible charge.
