# vgAI — project context (hand this to an AI first)

> Starter catalog ordering: the local vgai2admin catalog pages now save drag-and-drop card positions (with numbered positions and earlier/later arrow controls) through POST /admin/default_characters/reorder and /admin/default_style_templates/reorder. New entries append; content edits preserve position. Public catalog endpoints already sort by sort_order then created_at, so their next fetch shows published entries in the admin-defined relative order. No customer-code change or migration is needed. The admin style editor also accepts multiple local demo images in one drop or file selection, up to the remaining three-image gallery slots; its first image remains the only one copied on import.

> Admin starter-catalog limits: vgai2admin now matches the customer library with 500-word character descriptions/generated sheet prompts, 500-word style image prompts, and 300-word animation prompts. Style descriptions and each YouTube prompt remain at 150 words. Admin forms, catalog-write validation, demo-image input, character-generation input, and AI drafting/truncation use these limits; no schema migration is required.

Scene image iteration honors creator intent: an unchanged prompt on an existing image uses AI-assisted **Regenerate** (a fresh style-preserving variation, including its 1-credit prompt rewrite), while an edited image prompt changes the action to **Generate edit** and generates from the creator's exact saved text at the normal image-generation price. Editing still offers the optional 1-credit animation-prompt sync separately.

Payment UI: checkout previews show INR without a hard-coded test-mode label. Successful top-ups and failed attempts with a Razorpay payment ID expose it as a copyable support reference; pending attempts and failed attempts without an ID do not. Failed-payment history shows a clear notice: no credits were added, a debited amount is usually reversed within 5 working days plus bank processing, and the user can contact support with the reference. Browser signature failures only mark still-pending orders failed, preserving any concurrent successful webhook settlement.

Sidebar organization: `projects.is_hidden` is a persisted, non-destructive preference. The customer sidebar's eye-off control moves completed or inactive projects out of its normal list into a collapsed Hidden Projects section, where they can be opened or restored. Hiding never affects project data or generation history; sidebar multi-select deletion covers visible projects only.

The project workspace has a Copy script control beside the current word count. It copies the live editor content, including unsaved edits, rather than only the last autosaved script.

Update 8.12.2026v2: automatic and manual scene splitting follow the project's style template and character sheets, keep each scene on whole sentences, and use a style description's own opening range and later range when it names both. Drawn dates and numbers stay limited to words in that scene. A requested organization logo appears only in a scene whose narration names that organization. The home page shows this update label. No channel, topic, or company is hard-coded in the splitter.

The signed-out home page is also a concise public product landing page: its hero states the script-to-visual-assets outcome, an interactive three-step guide explains the workflow, and a factual capability section highlights scene planning, reusable visual assets, and editable project control. It intentionally uses no invented statistics, testimonials, or fake demo data. The signed-in experience remains a creator dashboard.

The project workspace limits pasted and edited scripts to 4,000 words. The browser tells the creator how many words to remove, and the backend rejects an over-limit direct update as well. The website favicon matches the navbar's violet-and-white vgAI2 mark. The video-metadata thumbnail frame follows the project's snapshotted style-template video ratio: 9:16 for Reels and 16:9 otherwise; its portrait preview uses the same compact 240px cap as scene-card media. Home and Liked Project cards stay 16:9, with portrait thumbnails contained on a neutral background; Home uses a compact four-column desktop grid.

Project names are renamed only inside their workspace; Sidebar project rows navigate on click, expose the complete name and creation date in their hover tooltip, and have a Select mode for a confirmed multi-project deletion. The batch-delete API verifies every selected project belongs to the requester before deleting its Cloudinary media and project row. Manual scene splitting sends the copied prompt to gemini.google.com and instructs creators to use a Gemini Pro model; its JSON parser remains provider-agnostic. Workspace style-template choices display each library template's demo image when present.

Character descriptions have a uniform 500-word maximum: manual create/update and AI-generation input reject longer text, while the generated image prompt is instructed and hard-capped to 500 words before image generation and later acceptance as the saved description. Style-template image prompts allow 500 words and animation prompts allow 300 words; the editor, JSON import validation, AI drafting/truncation, demo-image request, and backend create/update validation use the same ceilings. Generated Script cards likewise show and enforce a 300-word Topic Description limit in both the browser and `GeneratedScriptUpdate` API.

OpenAI text-model mapping uses `gpt-6-luna` at medium reasoning effort for Base automatic scene splitting and low reasoning effort for character-sheet prompt drafting, style-template drafting, and scene-prompt rewrites. Pro automatic scene splitting uses `gpt-6.2-sol` at medium reasoning effort. OpenAI image generation uses `gpt-image-2.6-flare` at low quality for Base and `gpt-image-2.6-sunburst` at high quality for Pro. This applies to project images, thumbnails, and character sheets; style-template demo images use Flare. The customer backend's shared constants are in `backend/app/openai_client.py`; routes use those constants rather than hard-coding model IDs.

Script generation and feedback-driven Improvise rewrites use `anthropic/claude-sonnet-5.5` via OpenRouter. Topic research still uses `perplexity/sonar-pro`.

Scene animation uses OpenRouter's Video API: Base is `x-ai/grok-imagine-video-1.5-lite` (5 seconds, 20 credits) and Pro is `alibaba/happywan` (6 seconds, 40 credits). Both animate an existing scene image as the first frame in 16:9 or 9:16.

`vgai2admin/migration/006_generated_script_topic_word_limit.sql` has been applied manually in the shared Supabase SQL Editor. It widened `generated_scripts.topic_name` from 300 characters to `text`, which is required for the 300-word rule.

Docker Hub deployment: use [DOCKERHUB_DEPLOY.md](./DOCKERHUB_DEPLOY.md) and
`compose.deploy.yaml` to pull `mdk7866/vgai2-backend` and
`mdk7866/vgai2-frontend` on EC2 without server-side builds. The runbook covers
first deployment and moving production to a different AWS account, including
DNS cutover and issuing a certificate while retaining Supabase and Cloudinary.
The existing Dockerfiles and .dockerignore files remain in each application
directory.

# Launch update — vgAI2.com (15 Sep 2026)

The visible customer and admin brand is **vgAI2**; internal `vgai2` identifiers remain unchanged. The customer product will deploy at `https://vgai2.com`; its frontend provides public SEO metadata, `robots.txt`, sitemap, manifest, pricing, terms-and-conditions, cancellation-refund-policy, privacy-policy, about, and contact routes. `hello@vgai2.com` is the public support/legal email.

Razorpay Live checkout uses both browser signature verification and the signed server webhook at `https://vgai2.com/api/payments/webhook` (`payment.captured`, `payment.failed`). Before enabling it, run `vgai2admin/migration/004_atomic_razorpay_credit_settlement.sql` manually in the shared Supabase SQL Editor. The `settle_credit_topup()` function locks an order so concurrent browser/webhook deliveries cannot credit it twice. Purchased credits do not expire and are non-refundable; cancelled generations remain charged once their provider work begins, while provider failures are refunded.

Customer Profile → Payment History shows a copyable Razorpay payment ID for a completed payment and, when present, a failed attempt. The local-only vgai2admin `/payment` support lookup uses that ID to display the matching shared transaction and user; it alone may display the stored checkout signature.

New vgAI2 accounts receive a one-time **20-credit welcome bonus** at the first
backend sign-in. The database creates the user, updates the balance, and records
a `welcome` grant atomically, so duplicate login callbacks cannot award it twice.
It appears in Profile history as “Welcome bonus — your first login” and never
counts as a Razorpay purchase.

A single self-contained briefing on **both** halves of this product. Written to
be pasted or attached at the start of a conversation so an assistant understands
the setup before touching anything.

Everything below is true as of **11 Sep 2026**.

---

## 1. There are two websites, not one

| | Folder | What it is | Deployed? |
|---|---|---|---|
| **vgAI** | `C:\Users\ASUS\OneDrive\Desktop\vgai2` | The customer-facing product | **Yes** — running on AWS EC2 with Docker; `DOCKERHUB_DEPLOY.md` covers first deployment and account migration. |
| **vgAI Admin** | `C:\Users\ASUS\OneDrive\Desktop\vgai2admin` | Internal portal for running vgAI | **No — local only, by design** |

They are **two separate git repos**. There is no parent repo above them.

### vgAI — the product

An AI studio SaaS for **faceless video creators** and long-form storytelling
channels (educational, financial, historical, story-based). Instead of
generating a whole video from one uneditable click, it gives creators a granular
workspace — **script → scenes → media assets** — with control at every step, for
both long-form and short-form (Shorts/Reels).

The loop: research a topic and write/generate a script → split it into visual
scenes → reuse saved **character** and **style-template** libraries for
consistency → generate an image, then an animation, per scene → export and stitch
in Premiere/CapCut. (Voiceover is specced and partly wired — settings save, TTS
generation is not built.)

Billing uses an internal currency, **credits** (100 credits = $1), topped up via
Razorpay. Credits are **reserved before** the AI provider is called, never
deducted after success — providers bill the moment work starts, so charging only
on success meant absorbing the cost of abandoned work. Cancelling does not
refund; credits return only when the provider produced nothing.

### vgAI Admin — this repo

The internal back office. It has **no login of its own** and is **never
deployed** — it runs on the operator's machine only. Its backend holds the shared
Supabase **service-role key**, so it can read and write every user's data. That,
plus never exposing it publicly, is the entire security model.

What it covers: every signed-up **user** (balance, purchased, granted, joined,
last login, with search + sort); **access control** (§3); that user's
**characters**, **style templates**, **payment history**, **usage history**, and
a read-only view of a single **project**; **granting free credits** (recorded
separately from purchases so they never inflate revenue figures); and CRUD on the
two **starter catalogs** every vgAI user imports from — the **default style
templates** and the **default characters**; and the **contact submissions**
users send through vgAI's support form. The two catalogs are the only places
here whose writes are product-wide rather than scoped to one user: an edit
changes what *everyone* sees on their next visit.

---

## 2. The most important fact: they share one database

Both apps point at the **same Supabase Postgres project** and the **same
Cloudinary account** — one `users` table, one `credit_topups` table, one set of
media folders. Deliberate, not a misconfiguration.

What that means in practice:

- A schema change is applied **once**, to the one shared DB.
- An admin-side edit to a character or style template writes rows vgAI's users
  read. vgAI's invariants (one default style template per user; style-template
  word-count ceilings) bind admin writes too — **nothing in the schema enforces
  them**.
- A feature can be half-built without looking it. See §3.

---

## 3. Access control spans both repos

The easiest thing here to misdiagnose, because its two halves live in different
folders:

- **The admin writes the rules** — a mode (`allowed_all` or `allowed_only`) plus
  an allowed list and a restricted list, in `access_control_list` /
  `access_system_settings`.
- **vgAI enforces them** — `vgai2/backend/app/access_control.py`, called from
  `app/auth.py::get_current_user`, the single dependency every protected route
  already goes through (including `POST /users/sync` right after login).

Two behaviours to know before debugging:

- **Signing in is not gated.** Supabase auth is client-side and never touches the
  backend. A blocked user completes Google login normally and is rejected on
  their *first backend call* (403 `ACCESS_REVOKED`), at which point vgAI's
  frontend signs them out and explains. **"They were able to log in" is expected,
  not a bug.**
- **Switching to `allowed_only` with an empty allowed list is refused** (409).
  That guard is the single most important thing in the feature — it's what stops
  one click from locking every user, including the operator, out of the product.
- **Invite requests are only for signed-out visitors in `allowed_only`.** Home
  shows signed-in users and everyone in `allowed_all` a welcome panel instead.
  The admin can approve or deny requests, then permanently delete reviewed
  history; pending rows cannot be deleted, and deleting approved history never
  removes the user's separate allowed-list entry.

---

## 4. Ports — never let the two apps collide

| | vgAI (`vgai2`) | Admin (`vgai2admin`) |
|---|---|---|
| Backend | **8000** | **8001** |
| Frontend | **3000** | **3001** |

Both projects were on 8000/3000 once, and it took vgAI down for real users while
giving no useful signal. **Windows lets two processes bind the same TCP port
without raising an error** — there is no "address already in use" to notice. The
admin backend quietly answered vgAI's requests; its router only serves
`/admin/*`, so every vgAI call (`/users/me`, `/users/sync`, `/payments/...`)
matched nothing and returned FastAPI's default `{"detail":"Not Found"}`. Users
signed in fine and landed in a fully rendered, completely dead app.

Access control silently died with it: `enforce_access` only runs inside vgAI's
`get_current_user`, which was never reached — so blocked emails got a 404 instead
of the 403 the frontend signs people out on, and **blocked users appeared to have
access**. The lists and the enforcement code were correct the whole time.

> **Debugging rule: if vgAI returns a bare "Not Found" for everything, check what
> is actually listening on port 8000 before investigating anything else.**

Do not reintroduce a `?? "http://localhost:8000"` fallback in this repo's
`frontendweb/src/lib/api.ts` — a missing `.env.local` would recreate the whole
bug. Full write-up: this repo's `README.md` §10.3.

---

## 5. Running them

All four servers can run at once — that's the point of the port split. A frontend
page that calls its backend needs **both** of that app's servers up.

```bash
# vgAI (the product) — http://localhost:3000
cd C:\Users\ASUS\OneDrive\Desktop\vgai2\backend      && uv sync && uv run dev       # :8000
cd C:\Users\ASUS\OneDrive\Desktop\vgai2\frontendweb  && npm install && npm run dev  # :3000

# vgAI Admin — http://localhost:3001
cd C:\Users\ASUS\OneDrive\Desktop\vgai2admin\backend     && uv sync && uv run dev      # :8001
cd C:\Users\ASUS\OneDrive\Desktop\vgai2admin\frontendweb && npm install && npm run dev # :3001
```

Credentials live in each app's own `backend/.env` and `frontendweb/.env.local`.
Both are gitignored, so they don't travel with a fresh clone.

**Stack**, shared by both: Next.js (App Router) + Tailwind + TypeScript on the
frontend, FastAPI + uv on the backend, Supabase (Postgres + Google OAuth) for
data and auth, Cloudinary for media. vgAI additionally integrates OpenAI, Gemini,
OpenRouter (Perplexity / Claude / image-to-video), ElevenLabs, and Razorpay.

---

## 6. Deeper docs, if the assistant can read files

Each repo's own docs are **authoritative for that repo**; this file is only the
layer above them.

| File | Read it for |
|---|---|
| `vgai2\README.md` | vgAI's full product spec: every route, page-by-page behavior, the credit system, tech stack, full DB schema. |
| `vgai2\AGENTS.md` | What is *actually implemented* in vgAI vs. specced, plus its architecture and conventions. |
| `vgai2admin\README.md` | The admin's spec with a **Built / Not built** status per route, the access-control data model, the resolved-decisions log. |
| `vgai2admin\AGENTS.md` | The admin's architecture and cross-repo rules. |
| `vgai2\vgaidatabase.dbml` | Canonical DB schema. |
| `vgai2\vgaidatabase.sql` | The sole canonical runnable DDL snapshot for the shared database, including credit-accounting functions. There is deliberately no duplicate in `vgai2admin`; admin migrations must update this file and the canonical DBML. |
| `vgai2admin\migration\` | The primary home for schema changes: `vgai2admin_migration.sql` (the original, already applied) plus numbered ones since. Each idempotent, each run by hand in Supabase. (`vgai2\migration\` holds vgAI's own two earlier migrations, both applied — put new ones here.) |
| `vgai2\DOCKERHUB_DEPLOY.md` | vgAI's deployment runbook — EC2 + Docker + nginx + Let's Encrypt, first deployment and new-account migration. Read it before answering any deployment question; don't reconstruct the setup from `compose.deploy.yaml` alone. |
| `vgai2\QUICK_DEPLOYMENT.md` | Repeatable Windows-to-EC2 update guide for current `vgai2-*` images. Initial setup and new-account migration live in `DOCKERHUB_DEPLOY.md`; the nginx template is required. |

---

## 7. Standing rules for anyone working on this

1. **Don't assume a feature exists because it's documented.** Both READMEs
   describe intended behavior and can drift from the code. Each `AGENTS.md`
   tracks what is implemented —
   check the actual route/component first.
2. **When a task spans both repos, say so and do both halves** — or flag the
   missing half clearly. Shipping only the admin side changes rows and nothing
   else.
3. **Never give `vgai2admin` a deployment path** without revisiting auth first.
   No login + service-role key + local-only is the whole security model.
4. **Next.js version drift is real in both frontends** — notably `params` is a
   `Promise` even where you wouldn't expect it (server layouts `await params`;
   client pages use `useParams()`). Read that repo's
   `frontendweb\node_modules\next\dist\docs\` before writing Next.js code.
5. **Commit each repo separately.** They're independent; there is no umbrella
   repo.
6. **Schema changes go in `vgai2admin/migration/`**, numbered and idempotent,
   and are run **by hand** in the Supabase SQL Editor. Neither backend can
   execute DDL — they hold the Supabase REST service-role key, not a Postgres
   connection string. So an assistant can write a migration but cannot apply
   it; say so rather than assuming a table exists. (`vgai2admin_migration.sql`
   in that folder is the original, already-applied one.)
7. **vgAI's `/contact` form is intentionally unauthenticated** — the single
   ungated write in the product. A revoked user is signed out the moment the
   backend rejects them, and someone who cannot sign in at all still has to be
   able to report that, so gating it would lock out exactly the people it
   exists for. Don't "tidy" it onto the normal auth dependency; that would run
   `enforce_access()` against them.
8. **A starter catalog's images are shared product assets — copy them on
   import, don't reference them.** Both catalogs live in root-level Cloudinary
   folders (`default_style_templates/`, `default_characters/`), not under any
   user. A starter style template may show an ordered gallery of up to three
   examples, browsed through `MultipleImageViewCardPopUp` (previous/next
   buttons, ←/→ keys, thumbnails, and a counter), but vgAI copies only its
   first-priority image into the importer's own folder. The admin generates
   gallery examples concurrently as a single-subject, multi-subject, and
   environment-led set so they demonstrate the style's range rather than one
   repeated protagonist. When vgAI imports from **either** catalog, it makes that real
   Cloudinary *copy*, so deleting a catalog entry can never blank an image
   someone already imported. This was learned the hard way twice
   already: `project_characters` used to store a copy of the *URL string*, so
   deleting a library character blanked it in every project that had imported
   it; the style-template catalog had the same flaw for its demo image and was
   fixed later, with the affected rows backfilled. Any future "import from a
   shared asset" path should copy, not reference — and note the two guards
   named `_owns_demo_image` / `_owns_character_sheet` only *avoid deleting*
   someone else's asset, which is not the same as owning your own.
<!-- Image preview behavior, updated September 2026 -->
Single-image previews in both apps use `ImageZoomPopUp` with direct image URLs (`unoptimized`) so already-cached originals can be reused. Loading is tracked by URL and checked against the mounted image's completion state; reopening does not force a loading reset. The viewer supports pinch/scroll/double-tap zoom, dragging, +/−/0 keyboard controls, a bottom toolbar, an image title and scale indicator, focus containment/restoration, and a retryable error state. Starter style galleries continue using `MultipleImageViewCardPopUp` for previous/next navigation. A first uncached image still requires a network download.
