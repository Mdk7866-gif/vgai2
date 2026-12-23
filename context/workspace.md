# Project workspace

Start at `frontendweb/src/app/(app)/project_folder/[project_id]/page.tsx` and `src/components/projectfolder/`. Server: `backend/app/routes/project/projectcrud.py`, `generatedscenecard.py` and `backend/app/schemas/{project,scene}.py`.

## Project lifecycle

- `ProjectsContext` coordinates list operations. Rename in the workspace only. Sidebar rows open projects; the tooltip includes name and date. `is_hidden` moves a folder to Hidden Projects without changing its contents or likes. Select mode works on visible projects only. `POST /projects/delete/batch` validates all owners before deletion; project media is cleaned up but usage history survives.
- Creation snapshots default characters and the default style. `ChooseCharacterPopUp` and `ChooseStyleTemplatePopUp` show project copies even if originals disappear. Reused edit forms use project scope: character changes target the project character ID; style changes target `snapshot_styletemplate_*` fields only. See [snapshot rules](shared/catalogs.md).
- The client uses `useParams()` and loads project detail, scenes and imported characters separately from the shared list. `PUT /projects/update/{id}` uses `exclude_unset=True`; send only edited fields. Script autosaves after a short pause in editing or on blur. Save progress and retry appear next to the split controls. Copy uses the current unsaved draft. Over 4,000 words blocks autosave and splitting; `ProjectUpdate` also checks the limit.
- `AdvancedSettingsPopUp` selects tier IDs, not vendor strings. `VoiceOverControllerPopUp` persists ElevenLabs settings only. `voiceovertts.py` isn't registered; no generated voice clips or audio stitching.

## From script to assets

[Scene splitting](scene-generation.md) replaces the batch and metadata. **Script & scene breakdown** groups the script and input settings; after splitting it collapses to an **Edit setup** summary. Re-splitting warns that it replaces media. **Scene images & downloads** is a separate stage shown only when scenes exist and reports how many images are ready. The project header shows the current scene count after either split flow and updates when scenes are inserted or deleted. `SceneCard` handles text, prompts and [media actions](media-generation.md). `generatedscenecard.py` has distinct create and insert paths; preserve unique project/scene numbering and character links. `VideoMetaDataCard` saves title/description/tags explicitly; thumbnail prompt saves on blur. Workspace thumbnail follows the snapshot video ratio, with portrait width capped at 240px.

`src/lib/download.ts` fetches blobs for cross-origin downloads. Download All uses `downloadProject.ts` and `zip.ts`: existing images, animations and thumbnail only, zero-padded scene numbers, folder picker where supported or ZIP fallback. Stop aborts pending fetches; distinguish cancellation from failure. No generation charge.

**Verify:** reload after edits, hide/restore, check both ratios, empty exports and interrupted downloads. Use disposable fixtures for destructive workflows.
