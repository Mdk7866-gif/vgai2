# Cloudinary ownership and cleanup

Both `backend/app/cloudinary.py` modules use the same `CLOUDINARY_FOLDER_NAME` root. Pass relative paths to helpers. The folder identifies the cleanup boundary; a URL alone is not proof of ownership.

| Under the root | Scope |
|---|---|
| `default_characters/`, `default_style_templates/` | Product-wide starter assets written by admin. |
| `contacts/` | Customer support uploads, possibly signed out. Admin triage owns deletion. |
| `<user_id>/characters/`, `<user_id>/style_templates/` | Personal library sheets and previews, including independent starter imports. A personal style may keep up to four ordered previews. |
| `<user_id>/folder_assets/<folder_id>/` | Owned media for customer project assets, including starter copies, cross-folder copies, manual uploads, ZIP imports and AI saves. |
| `<user_id>/library_chats/<chat_id>/` | Pasted reference uploads and temporary AI workspace previews. Saving a new asset copies its images into project asset storage. |
| `<user_id>/visual_sheets/` | Personal object/location contact sheets, including independent starter imports. |
| `<user_id>/<project_id>/visual_sheets/` | Independent object/location snapshot galleries for a video. Edits retain chosen images, clean failed uploads, and remove superseded video-owned images after save. Scene links do not take ownership. |
| `<user_id>/<project_id>/project_characters/` | Independent project sheets created at import, default snapshot or replacement. |
| `<user_id>/<project_id>/scene_images/`, `scene_animation/`, `thumbnail_image/` | Scene and thumbnail assets owned by that project. |

- Customer `copy_image_from_url` makes a **real copy** for starter → project, project → project, and project → video. Migration 012 reuses legacy URLs without copying or deleting them. Customer folder cleanup only removes images under the owner/folder prefix. Admin legacy image cleanup must retain images still referenced by `folder_assets`.
- Retain `_owns_*` guards for shared, external or legacy paths. Use the correct image/video resource type. Delete only the intended superseded asset after a generated replacement is safely saved. If the generation token no longer matches, delete the new orphan, not the current asset. `delete_media` is best effort; storage and Postgres are not a single transaction.
- Deleting an AI chat takes its edit/render/save lease, then deletes images by the exact owner/chat public-ID prefix, including earlier renders and unreferenced uploads. It removes the conversation row only after Cloudinary cleanup succeeds. If cleanup fails, retrying can remove any remaining images; CDN copies may still be cached temporarily. The prefix never reaches the library or project copies.
- Complete project deletion commits the database transaction before starting background Cloudinary cleanup for that project’s video prefixes, owned library images and AI Editor chat prefixes. The project can disappear from the app before cleanup finishes. Cleanup is best effort: if Cloudinary fails or the server stops while cleanup is running, some files can remain. There is no durable cleanup queue or automatic retry. Copied assets in other projects and shared legacy URLs are not deleted.
- Re-splitting removes old scene media and the thumbnail, not project characters. Project deletion uses `delete_project_media` scoped to the user's project prefix, never the entire user folder. Contact deletion checks `_owns_screenshot`.

**Verify with fake URLs and mocked storage:** delete or replace a catalog source, then the library source. Existing project copies must remain. Include wrong-owner paths and provider failure cases.
