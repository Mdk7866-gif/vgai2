# Customer libraries

Routes `/characters` and `/style_templates` pair pages in `frontendweb/src/app/(app)/` with `src/components/characters/` and `src/components/styletemplates/`. FastAPI routes live under `backend/app/routes/characters/` and `styletemplates/`. Read [shared catalog rules](shared/catalogs.md) for imports, defaults and cross-app field constraints.

## Create and edit

- The grid owns the list and modal key. The edit popup submits to ordinary CRUD. The AI popup requests an **unsaved draft** and shows a review; acceptance sends the edited draft through normal creation. This differs from [scripts](scripts.md). Rejecting a generated draft doesn't refund completed work.
- `generatecharacter.py` drafts a labeled multi-view/expression sheet on white, optionally using a reference. The generated prompt becomes the description, so truncate before rendering. The sheet is returned as base64 for review and uploaded on acceptance.
- `generatetemplate.py` uses different briefs for long-form and Reels. One picker sets both aspect ratios. Truncate drafts to form limits. Advanced settings include density, split instructions, packaging prompts, optional `best_for` and a sample image. The last two don't become project fields.
- Style previews may be pasted URLs, uploads or generated images. `styletemplates/crud.py` handles standalone demo generation from the image prompt and optional `best_for`; the draft flow reuses the helper. Demo generation can upload **before** template acceptance, unlike character preview. Don't assume rejecting a draft removes uploads. Guard deletion by [asset ownership](shared/media.md).

## Sharing and previews

`src/lib/styleTemplateShare.ts` exports portable JSON without ownership/default identifiers. Native sharing may wrap identical content in `.txt`, fall back to text then download. `styleTemplateImport.ts` validates required strings, lengths, density, matching aspect ratios and optional URL before creating a new copy. Keep the parser aligned with the form. Don't confuse portable imports with server-side starter catalog copies.

**Check:** test create/edit/reject, repeated import, default switching, portrait previews, over-limit input and JSON round-trip. Confirm project-scoped edits never mutate a library row. For copy-ready template values use the [authoring brief](../styletemplate_context.md).
