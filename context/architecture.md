# Customer architecture

## Trace a request

1. Next.js App Router pages in `frontendweb/src/app/(app)/` use components, manually maintained `src/types/` and `src/lib/api.ts`. Authenticated requests go through `authFetch`; public catalog reads don't require a token. The browser gets public Supabase config from `src/lib/supabaseClient.ts`.
2. `backend/app/main.py` creates FastAPI and mounts `routes/router.py`. Register resource routers there, with literal routes before dynamic IDs. For example, script research and `/generatedscripts` must not be captured by `/{scripttemplate_id}`. Check `/openapi.json` on the correct local API for the actual registered paths, not just file names.
3. Pydantic request/response shapes live in `backend/app/schemas/`. Check both sides of a contract and any import/export parser. Don't replace partial `ProjectUpdate` writes with full form saves. Preserve multipart boundaries for file uploads.
4. `app/auth.py` resolves the Supabase token and enforces access. `app/supabase.py` is privileged: scope reads, updates and deletes to the authenticated user. Follow `_get_owned_project` and `_get_owned_scene` (the latter checks the parent); reject missing or foreign resources without disclosing them. Validate the entire selection before batch mutations. See [access](shared/access.md) for public exceptions.

## Session and configuration

- Google OAuth is client-side. `AuthContext` syncs the account through `POST /users/sync`; `GET /users/me` refreshes profile/balance. Successful OAuth alone does not establish product access.
- `authFetch` shares a token refresh across requests rejected with the same invalid-session token and retries each replayable request once with a new token for the same user. Only the auth dependency's pre-handler token rejection triggers a retry; revoked access is still a 403, and Supabase verification outages return 503 rather than looking like expired logins.
- Keep `backend/app/config.py`, `backend/env.example` and deployment `.env.example` aligned when settings change. Local process files and production configuration are distinct. Never log keys, bearer headers or raw payment payloads.
- Widespread bare 404s after sign-in? Check `NEXT_PUBLIC_BACKEND_URL`, CORS and which API owns `/health` and `/openapi.json`. Admin serves `/admin/*`, not customer routes. Production nginx strips `/api/`; local FastAPI paths have no `/api` prefix. See [setup](../README.md).

**Check changes:** exercise allowed, signed-out and wrong-owner paths, distinguish 401 from 403 and 404, and check the UI handles errors without overwriting existing state. Use fixtures rather than shared accounts.
