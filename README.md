# vgAI2 · creator studio

[vgAI2](https://vgai2.com) turns scripts into editable scenes and downloadable visual assets for landscape videos and vertical Shorts/Reels. Creators can research topics, write scripts, build reusable libraries, generate scene images and animations, upload their own media, and export assets for final assembly elsewhere.

**Agents:** start at [AGENTS.md](AGENTS.md), then use the [repository tree and feature guides](context/README.md#repository-map) to find the files for your task. The [admin portal](../vgai2admin/README.md) is a separate local application, not a route on this site.

## Local setup

Use Ubuntu/WSL, Git, uv, Node.js and npm. From the repo root, in separate terminals:

```bash
cd backend
uv sync
# First setup only: copy env.example to .env and fill in credentials privately.
uv run dev
```

```bash
cd frontendweb
npm ci
# Configure .env.local as below before starting Next.js.
npm run dev
```

- API: `http://localhost:8000/health`. See [settings](backend/app/config.py) and [local example](backend/env.example). Allow the frontend origin in `ALLOWED_ORIGINS`.
- Web: `http://localhost:3000`. Set `NEXT_PUBLIC_BACKEND_URL=http://localhost:8000`, `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` (public key only). Allow localhost in Supabase Auth redirects. No service-role or provider secret belongs in the browser.
- Local credentials may target real shared data. Use isolated fixtures for writes. Never commit environment files.

## Checks

From `backend/`: `uv run ruff check .` and `uv run mypy .`. From `frontendweb/`: `npm run lint` and `npm run build`. See the relevant topic's verification notes for behavior that static checks miss.

## Reference

- [Credits and payments](context/billing.md) · [Media storage](context/shared/media.md) (formerly README §§2 and 9).
- [Style authoring brief](styletemplate_context.md) · [Shared schema and migration workflow](context/shared/database.md).
- [Deployment and account migration](DOCKERHUB_DEPLOY.md) · [Routine updates](QUICK_DEPLOYMENT.md). A Git push alone does not publish new application images.
