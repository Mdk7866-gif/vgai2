# Project workspace

Start at `frontendweb/src/app/(app)/project_folder/[project_id]/page.tsx` and `src/components/projectfolder/`. Server: `backend/app/routes/project/projectcrud.py`, `generatedscenecard.py` and `backend/app/schemas/{project,scene}.py`.

## Project lifecycle

- `/folders` lists project folders. Each `/folders/[folder_id]` workspace holds folder-local video controls, [asset libraries](libraries.md), and AI Editor. Videos still use `/project_folder/[project_id]`. A folder is required before creating a video or importing a generated script. Leaving the name blank uses the next available `video_N` suggestion. Filter by **Liked** or open **Hidden videos** to restore a draft; the sidebar only links to recent visible videos.
- Deleting a folder with videos requires an owned destination for all of them, including hidden videos. A folder with library assets also requires explicit confirmation to discard them; copy anything needed into another folder first. The database moves videos and deletes the folder atomically. Existing scenes, video settings, media and expense history stay with the video. Deleting an individual video is a separate action.
- New videos snapshot the folder's context and default assets. Character, object and location images are copied to video-owned storage; a failed copy aborts creation. Edit existing videos locally with the character/style pickers and **Video reference settings**. These pickers use the parent folder's library. Sync context and style is explicit and does not update other references or replace scenes or media. See [snapshot rules](shared/catalogs.md).
- The client uses `useParams()` and loads project detail, scenes and imported characters separately from the shared list. `PUT /projects/update/{id}` uses `exclude_unset=True`; send only edited fields. Script autosaves after a short pause in editing or on blur. Save progress and retry appear next to the split controls. Copy uses the current unsaved draft. Over 4,000 words blocks autosave and splitting; `ProjectUpdate` also checks the limit.
- `AdvancedSettingsPopUp` selects tier IDs, not vendor strings. `VoiceOverControllerPopUp` persists ElevenLabs settings only. `voiceovertts.py` isn't registered; no generated voice clips or audio stitching.

## From script to assets

[Scene splitting](scene-generation.md) replaces the batch and metadata. **Script & scene breakdown** groups the script and input settings; after splitting it collapses to an **Edit setup** summary. Re-splitting warns that it replaces media. **Scene images & downloads** is a separate stage shown only when scenes exist and reports how many images are ready. The project header shows the current scene count after either split flow and updates when scenes are inserted or deleted. `SceneCard` handles text, prompts and [media actions](media-generation.md). `generatedscenecard.py` has distinct create and insert paths; preserve unique project/scene numbering and character links. `VideoMetaDataCard` saves title/description/tags explicitly; thumbnail prompt saves on blur. Workspace thumbnail follows the snapshot video ratio, with portrait width capped at 240px.

`src/lib/download.ts` fetches blobs for cross-origin downloads. Download All uses `downloadProject.ts` and `zip.ts`: existing images, animations and thumbnail only, zero-padded scene numbers, folder picker where supported or ZIP fallback. Stop aborts pending fetches; distinguish cancellation from failure. No generation charge.

**Verify:** reload after edits, hide/restore, check both ratios, empty exports and interrupted downloads. Use disposable fixtures for destructive workflows.
