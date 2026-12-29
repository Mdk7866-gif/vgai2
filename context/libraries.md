# Project asset libraries

Open `/folders/[folder_id]` and select **Asset Library**, **Characters**, **Style Templates**, **Objects**, or **Locations**. The four asset tabs show live totals for that project, including non-default assets. Old global library and AI context URLs redirect to `/folders`. `ProjectAssets.tsx` and `backend/app/routes/project/folder_assets.py` own the customer library. See [shared catalog rules](shared/catalogs.md) for starter and video snapshot contracts.

## Create, copy and reuse

- Manually create or edit assets for free. Characters require one image; a wide turnaround sheet is recommended. Styles contain image and animation prompts, ratio, density and an optional gallery (up to four previews). **Choose images** lists the files selected for upload. In an edit, uploaded files replace the current gallery only after saving; clearing a pending selection does not remove existing images. Objects and locations accept text only, ordinary photos, or up to two contact sheets. Generate a 2×2 contact sheet for 5 credits per image. Use genuinely different views for the second sheet.
- Copy a published starter or copy from another owned folder for free. These actions save independent rows and images. Cross-project copy confirms what was added, reports any failed items separately, and leaves shortcuts to the relevant tabs after closing the dialog. Use **Set default** to include assets in future videos: multiple characters/objects/locations but only one style. Copies and portable imports are not defaults unless explicitly selected. Text or image edits never rewrite existing video snapshots.
- Use **Copy context** on a card for its portable brief and separate image copy controls. The card can also download or share a single-asset ZIP. The project’s Asset Library holds editable project context, external AI instructions and the full library export. Context is saved independently of imports.

## External AI and ZIP exchange

**Copy AI context** contains the project brief, instructions, and asset text and IDs. **Export asset library** includes those instructions and context plus the actual reference images. Large libraries are split into independently importable ZIPs. The importer does not update folder context or create videos/scenes.

ZIP v1 uses root `manifest.json` with `format: "vgai2-library"`, `version: 1`, and `sheets`. Each sheet contains its kind, name, description, any style fields, and local paths under `images/`. Preserve an exported `asset_id` to propose editing the same asset in its original project. Per ZIP: 40 sheets, 80 MB uploaded/expanded, up to 10 MB per PNG/JPEG/WebP image. Legacy JSON/TXT sheets are also accepted where sufficient; remote image URLs are not fetched.

Import shows separate **Checking your file** and **Importing assets** wait states, so the review and confirmed save are distinct. Export shows how many assets have been collected; copy, save, and contact sheet generation also show when they’re in progress. Review is free and shows the selection and total with the gold credit coin. A known, unchanged asset is skipped. For a modified asset in the same folder choose **Update existing**, **Save as new**, or **Skip**. Update checks the version shown at review; a stale update does not overwrite newer edits. Unknown IDs and ordinary imports become independent assets, with numeric suffixes when names conflict. Only successfully saved sheets cost **2 credits each**, regardless of image count; failures after reservation are refunded. The type tabs restrict import to that type; Asset Library allows mixed ZIPs.

## AI Editor

Open the launcher within a project folder or choose **Edit with AI** on an asset. Chats and asset attachments are scoped to the active folder; Help is separate and available elsewhere. The workspace supports one style and up to eight each of characters, objects and locations. Attach reference images by pasting or dragging them into the composer. Object and location drafts edit text only; generate replacement sheets in their library tabs.

New or visually changed characters and styles can render images automatically. Ask to preserve images for text-only edits. Style previews can be extended with **2 more demos** without replacing the cover. Review changes before **Apply changes** or **Save as new**; saving cannot change an existing video or overwrite a newer asset revision. Style template fields are authored in English even when chatting in Hindi or Hinglish. See [billing](billing.md) for limits, prices and refunds. For writing template values see the [authoring brief](../styletemplate_context.md).

Recent chats can be renamed or deleted, including their temporary reference images and drafts. A busy conversation has to finish before deletion. Successful AI work is not refunded because a draft or chat is abandoned. Older chats and assets are retained by migration 012; see [rollout](shared/database.md).

**Verify:** project scope for reads, saves and history; free copies and distinct images; defaults for new videos only; unchanged/modified/mixed ZIPs, stale revisions and partial refunds; browser layout and editor on mobile/desktop. Use fixture accounts and mocked provider/storage calls.
