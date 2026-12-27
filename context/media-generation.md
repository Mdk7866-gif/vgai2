# Scene media lifecycle

Server paths below are in `backend/app/routes/project/`. UI: `frontendweb/src/components/projectfolder/SceneCard.tsx`, `VideoMetaDataCard.tsx` and the [workspace page](workspace.md).

## Distinguish intent

- First generation or **Generate edit** uses `imagegeneration.py` → `generate_and_save` with the saved prompt. A replacement from an edited image prompt uses that image prompt as written and synchronizes the animation prompt within the image price. Both save together if generation succeeds. Character, object and location references come from that scene's selections; never copy their contact-sheet grid or printed labels into the frame. Generation also asks for coherent limbs.
- **Regenerate** on an existing image with an unchanged prompt uses `imageregeneration.py` → `regenerate_and_save`. Rewrite both prompts while preserving style, then generate from the new text. A hand edit is free. The Animation tab offers a separate confirmed 1-credit `sync_animation_prompt`; never charge for it on blur.
- `generate_thumbnail_and_save` uses the saved project thumbnail prompt. For animation, `animationgeneration.py` grounds the saved motion prompt against the actual first frame (generated or uploaded), using the image brief to help match names to appearances. The video model receives that frame and a render-only prompt that identifies people by visible cues, not character-sheet labels. The Scene Card's editable prompt is unchanged. Grounding is included in the animation price; failure or cancellation before video submission refunds the reservation. See [AI routing](ai-providers.md) and [charges](billing.md).
- Manual scene uploads and asset deletion use `generatedscenecard.py`, not AI routes. Reject conflicts with in-progress generation. Replacing existing media is destructive; preserve the UI warning. Preserve [Cloudinary ownership](shared/media.md).

On Scene Cards, portrait Image and Animation previews share a header row when side by side, so their top edges align even when one toolbar wraps. Narrow screens stack the previews. Generate and Regenerate show the coin and total cost; uploads do not charge generation credits.

## Image failures

Scene renders send each character reference with its actual image type when the storage response provides it. A reference download failure, model access issue, rate limit or rejected render gets its own message rather than leaking the raw provider error. Render failures refund the rendering reservation; see [billing](billing.md) for the separate prompt rewrite fee. The browser does not automatically repeat a paid render after a gateway error: check the project for a saved result before retrying. If the gateway failure persists, compare proxy and backend logs; for provider status failures, the backend logs the model, status and provider request ID.

## Concurrency and cancellation

`_start_generation` sets a fresh token. `_finish_generation` conditionally writes only if it still matches. Cancel invalidates the token; browser abort alone cannot stop provider work. Discard and delete stale uploads instead of overwriting a newer result. Keep the previous successful asset until its generated replacement is saved. Thumbnail generation has a project-level token. Video polling also checks disconnects. Do not mistake cancellation for a refundable provider failure.

The workspace owns a shared five-slot image pool for bulk and individual actions. Bulk targets missing images, reports progress from the existing count, pauses between batches and stops after consecutive failures. Inspect `BULK_IMAGE_*` constants for timing. Stop aborts active requests and calls the cancellation endpoint. Manual image mode hands over copyable prompts with per-scene reference descriptions and character sheets for external image tools. Open an individual Scene Card's References dialog to copy its object/location contact sheets and image prompt. The batch lists exact PNG filenames using the Scene Card numbers (not the batch index), requests real files or a ZIP when supported, and asks for matching labels if the tool cannot rename downloads. vgAI2 does not rename external downloads or parse the results.

**Verify:** mock success, failure, cancellation followed by quick retry, a late stale upload, edited vs unchanged prompts, and a full slot pool. Assert saved URLs, deletion targets and credit effects, not just button labels.
