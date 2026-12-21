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
