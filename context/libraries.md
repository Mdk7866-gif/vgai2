# Customer libraries

Routes `/characters` and `/style_templates` pair pages in `frontendweb/src/app/(app)/` with `src/components/characters/` and `src/components/styletemplates/`. FastAPI routes live under `backend/app/routes/characters/` and `styletemplates/`. Read [shared catalog rules](shared/catalogs.md) for imports, defaults and cross-app field constraints.

## Create and edit

- The grid owns the list and modal key. The edit popup submits to ordinary CRUD. The AI popup requests an **unsaved draft** and shows a review; acceptance sends the edited draft through normal creation. This differs from [scripts](scripts.md). Rejecting a generated draft doesn't refund completed work.
- `generatecharacter.py` drafts a labeled multi-view/expression sheet on white, optionally using a reference. The generated prompt becomes the description, so truncate before rendering. The sheet is returned as base64 for review and uploaded on acceptance.
- `generatetemplate.py` uses different briefs for long-form and Reels. One picker sets both aspect ratios. Truncate drafts to form limits. Advanced settings include density, split instructions, packaging prompts, optional `best_for` and a sample image. The last two don't become project fields.
- A personal style editor accepts uploaded previews or generates 1–4 distinct scenes based on the template brief, image prompt and `best_for`. The editor and chat use the same parallel Flare batch; generation and upload overlap, and the gallery appears in intended order once every image finishes. A failed batch preserves the existing gallery, removes any new uploads and refunds the batch. A successfully generated but abandoned draft can leave uploads behind. Follow [asset ownership](shared/media.md).

## AI editor

`LibraryAIChat` opens a private, resumable draft. On desktop `LibraryWorkspace` docks it to the far right; the library and conversation scroll independently and draft save actions stay in view. On narrow screens the editor replaces the library until closed. Drag a personal card or its grip into the open panel, drop a supported file, or use **Edit with AI** or the attachment picker. Text edits stay in `library_ai_chats` until **Apply to original** or **Save as new**; starters and files initially save as a new copy. Apply checks the source `updated_at` and refuses a stale overwrite. GPT-6 Luna costs 1 credit and GPT-6.2 Sol costs 2; both use medium reasoning. Style demo batches are optional, 1–4 distinct scenes at 4 credits each. A changed character brief must be rendered, also for 4 credits, before saving. Migration 008 owns the chat table and personal style gallery.

Each conversation and each entry in **Recent chats** has a delete action. Confirming deletes the entire transcript, unsaved draft, and [its Cloudinary images](shared/media.md), not the original attachment, saved library copies, or project assets. A busy conversation must finish before it can be deleted. If storage cleanup fails, the chat stays in history so deletion can be retried. Deleting a conversation does not refund completed work.

## Sharing and previews

`src/lib/styleTemplateShare.ts` exports portable JSON without ownership/default identifiers. Native sharing may wrap identical content in `.txt`, fall back to text then download. `styleTemplateImport.ts` validates required strings, lengths, density, matching aspect ratios and optional URL before creating a new copy. Keep the parser aligned with the form. Don't confuse portable imports with server-side starter catalog copies.

**Check:** on both library routes, drag from the card image and drop a file, open and close the narrow-screen editor, and verify save actions stay above the site footer during a long chat and while rendering. Run `python -m unittest discover -s tests` from `backend/` with fixture Supabase settings to check batch concurrency, refunds, and owner-scoped chat deletion without paid calls. In both editors, cancel a deletion, then delete one chat without affecting another; verify a storage error leaves the chat available to retry. Also test create/edit/reject, repeated import, default switching, portrait previews, over-limit input and JSON round-trip. Confirm project-scoped edits never mutate a library row. For copy-ready template values use the [authoring brief](../styletemplate_context.md).
