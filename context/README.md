# Customer context · topic finder

Start with [AGENTS.md](../AGENTS.md). This index is a map, not a reading list. Pick the smallest set of guides that covers the task. Each guide owns the behavior described here; inspect the named source files for exact values. Paths inside guides are relative to `vgai2/` unless they are Markdown links.

## Repository map

This is the customer app. Next.js (`frontendweb/`) calls FastAPI (`backend/`), which talks to Supabase, Cloudinary, and AI providers. The local-only admin app lives in a separate checkout, `../vgai2admin/`.

```text
vgai2/
├── AGENTS.md                         # Instructions for agents starting a task
├── README.md                         # Local setup and checks
├── context/                          # Feature and architecture guides
│   └── shared/                       # Contracts used by both customer and admin apps
├── frontendweb/                      # Next.js customer app
│   └── src/                          # Frontend source
│       ├── app/                      # Pages, layouts, and SEO metadata
│       │   └── (app)/                # Main site routes; (app) is not part of the URL
│       ├── components/              # Shared UI and feature components
│       ├── context/                  # Client state providers, not documentation
│       ├── hooks/                    # Reusable React hooks
│       ├── lib/                      # API client, Supabase client, and utilities
│       └── types/                    # TypeScript models and API types
├── backend/                          # FastAPI customer API
│   ├── app/                          # Backend source
│   │   ├── main.py                   # Application setup and router registration
│   │   ├── routes/                   # API handlers; start with routes/router.py
│   │   └── schemas/                  # Pydantic request and response models
│   └── tests/                        # Backend behavior tests with provider fixtures
├── migration/                        # Older customer migrations; see the database guide
├── vgaidatabase.sql                  # Full schema snapshot, not an upgrade script
├── docker-compose.yml                # Full stack built from source
├── compose.deploy.yaml               # Production stack that pulls Docker Hub images
└── nginx/templates/                  # Reverse-proxy configuration
```

For a UI change, start at the page under `frontendweb/src/app/`. For an API change, start at `backend/app/routes/router.py` and follow the registered handler and schema. Use the guide below for behavior and tests rather than reading every file in the tree.

## Follow the creator's workflow

| Open this guide | When to read or update it |
|---|---|
| [Architecture](architecture.md) | Adding an API, changing ownership checks, configuring local services, or tracing a request from the Next.js page through FastAPI to Supabase. Includes route ordering, auth state and debugging wrong-server 404s. |
| [Frontend](frontend.md) | Changing the shell, navigation, home, SEO, studio launchers or Help, shared state, themes, dialogs, search or pagination. Covers hydration, accessible loading and the distinction between a project list and a full workspace. |
| [Scripts](scripts.md) | Researching topics, saving a session as a template, generating or improving a script, persisting character lists, or importing a result into a new project. |
| [Libraries](libraries.md) | Editing character sheets and style templates, reviewing AI drafts, selecting defaults, sharing/importing JSON, or adjusting preview behavior. For writing actual template content use the [authoring brief](../styletemplate_context.md). |
| [Workspace](workspace.md) | Project creation, renaming, hiding, deletion, script autosave, snapshot edits, metadata, scene cards, voice settings and export. Read before changing what survives an edit. |
| [Scene splitting](scene-generation.md) | Automatic vs manual prompt parity, narration fidelity, pacing, Gemini paste-back, character matching, structured output and destructive replacement of a scene batch. |
| [Media generation](media-generation.md) | Choosing Generate edit vs Regenerate, syncing prompts, uploading/replacing assets, bulk generation, stopping in-flight work and rejecting stale results. |
| [AI providers](ai-providers.md) | Finding actual model IDs, reasoning/quality and duration settings, moving between providers or debugging image references and video polling. For pricing use the next guide. |
| [Billing](billing.md) | Changing credit calculations, manual charges, reservation/refund boundaries, checkout, webhook verification or the customer profile. Includes where the frontend mirrors backend prices. |

## Shared contracts · also used by the admin portal

- [Database and cross-repo changes](shared/database.md): deciding whether both apps must change, distinguishing the SQL snapshot from incremental migrations, and verifying schema status.
- [Access and support](shared/access.md): sign-in vs authorization, allow/restrict modes, invitation decisions, revocation and signed-out support submissions.
- [Catalogs and imports](shared/catalogs.md): published ordering, immutable slugs, default rules, limits, gallery priority and library-to-project isolation.
- [Media ownership](shared/media.md): Cloudinary folders, copying vs referencing, deletion guards and cleanup scope.
- [Money and usage](shared/ledger.md): distinguishing purchases, welcome grants, operator grants and project spend; avoiding double counts across dashboards.

## Operations

[Local setup](../README.md) · [First deploy, migration, DNS and HTTPS](../DOCKERHUB_DEPLOY.md) · [Routine image updates](../QUICK_DEPLOYMENT.md) · [Admin topic index](../../vgai2admin/context/README.md).

Example: for a new animation model, start with AI providers; add media generation if request behavior changes and billing only if charges change. Don't load database snapshots for a tier-label edit.
