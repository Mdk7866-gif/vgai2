# Topic research and script studio

Start at `frontendweb/src/app/(app)/generate_script/page.tsx`, `src/components/generatescript/` and `backend/app/routes/scriptgenerationtemplate/{crud,viralscripttopicresearch}.py` under `/scripttemplates`. Contracts: `backend/app/schemas/scripttemplate.py`.

- `/generatetopics` uses category, audience country, format and descriptions. Research creates or updates a `script_templates` session, then upserts ten `researched_topics` slots by template and topic number. Re-research replaces suggestions, not scripts. Parse the research JSON defensively; script generation uses structured output instead.
- Session state survives reload via `vgai_current_script_template_id` and detail/topics requests. `is_saved` controls visibility in My Templates. Explicit Save reuses a session row where possible; do not duplicate it. Deleting a template cascades to its topics and scripts. Clear the active selection if deleted.
- `/generatescript` inserts a `generated_scripts` row immediately. `/improvise` replaces that script from feedback. These aren't preview-only drafts. Load settings and charge from the owned saved row, not arbitrary client fields. `activeWordLength` keeps the estimate tied to the researched session even if the dropdown changes.
- `/generatedscripts` returns the user's history across sessions. Number from the full list before pagination. Keep `_serialize_characters` and `_parse_characters` paired (`|||` separates characters, `::` separates fields). Topic text is stored independently of suggestion rows. Direct script edits and deletion don't call an AI model. The editable topic description has a 300-word limit, not a 300-character column.
- Import calls `ProjectsContext.createProject` with the topic and script and navigates to a **new** project. It doesn't replace an open workspace.

**Verify:** research twice with fixtures, save/reload, edit, improvise and import. Check pricing against [billing](billing.md) and model selection against [providers](ai-providers.md).
