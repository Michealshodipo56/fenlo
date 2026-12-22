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
