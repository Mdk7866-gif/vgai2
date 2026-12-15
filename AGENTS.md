# vgAI2 · customer app

This is `vgai2`, the public creator studio. Creators research or paste a script, split it into editable scenes, reuse character/style snapshots, then generate or upload media and download assets for an external editor. Voiceover settings save; TTS is not implemented.

## Start here

1. Read [context/README.md](context/README.md). For an orientation request, these two files are enough. Summarize the project and wait for the task; don't read the entire tree.
2. For a task, open only the matching guide(s) and the source they point to. Verify behavior against registered routes, schemas, UI and tests. Check `git status` first. Paths in prose are repo-relative unless noted.
3. Use [README.md](README.md) for setup/checks. Before Next.js edits follow [frontendweb/AGENTS.md](frontendweb/AGENTS.md) and the relevant installed Next.js docs. Read [DOCKERHUB_DEPLOY.md](DOCKERHUB_DEPLOY.md) before deployment advice or changes.

## Boundaries

- Next.js `frontendweb/` :3000 → FastAPI `backend/` :8000. Sibling `../vgai2admin` is a separate, **local-only** admin app (:3001 → :8001). Do not touch the unrelated desktop MVP.
- Both backends use the same Supabase and Cloudinary. Service-role access bypasses RLS: enforce customer ownership. Never expose secrets or admin endpoints. Prefer mocks; no live mutations, paid generation, migrations, pushes or deployments without authorization.
- Reserve credits before provider work. Check cancellation and old-media cleanup before changing generation. Re-splitting replaces existing media. Imported assets must outlive their originals.

## Before finishing every task

- Check the diff and run the project's own checks directly; do not use `no-mistakes` in this repository. Update the owning guide **in the same task** if behavior, contracts, setup, troubleshooting or conventions changed. Replace obsolete text; no dated appendices, copied code inventories, secrets or customer examples. No documentation churn for unchanged behavior.
- Update the index when a guide's scope or location changes. Keep this file short. For shared changes follow [the cross-repo checklist](context/shared/database.md); read the sibling's AGENTS before editing there. Keep commits separate.
- Report checks, context updated (or why none was needed), and any unverified steps. If a sibling is unavailable, state what remains instead of assuming it changed.
