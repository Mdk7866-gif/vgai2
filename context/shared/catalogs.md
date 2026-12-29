# Starter catalogs, project libraries and video snapshots

Three scopes are distinct. An edit in one should not rewrite existing copies in another.

1. **Catalog:** admin owns `default_characters`, `default_style_templates` and the shared published starter data. Customer project starter lists only return published entries, and copies resolve the starter slug on the server. Admin edits affect later catalog reads, not copies. No signup seeding. The style catalog supports three ordered previews; the singular demo URL is the legacy fallback.
2. **Project folder:** the customer stores reusable rows in `folder_assets`. Starter and cross-folder copies own independent images. Explicit defaults are scoped to the folder: multiple characters, objects and locations, but at most one style. Copies and imports do not become defaults automatically. Legacy personal rows remain in storage for operator tooling and migration preservation; they are not the customer’s active library.
3. **Video:** `projects` is the video row. Creation snapshots folder defaults. Character details and copied images land in `project_characters`, object/location copies in `video_visual_sheets`, and style prompts, ratio, density and packaging prompts in `projects.snapshot_styletemplate_*`. Generation reads video snapshots. Existing scene references use video-local IDs. Editing or deleting a folder asset never modifies those snapshots.

**Limits to keep aligned:** character description/generated sheet prompt 500 words; style image prompt 800, motion 500, description and each YouTube prompt 150. Project styles support four ordered previews. One picker sets both ratios (16:9 or 9:16). Check customer schemas/forms, video editors, portable import, AI drafting/truncation, and admin catalog editors. Not every limit is enforced by every API or the database. See the [authoring brief](../../styletemplate_context.md) for content guidance.

**Verify:** unpublished starters cannot be listed or copied, editing or deleting a source does not break existing copies, and changing defaults affects only later videos.
