# Scene splitting

Under `backend/app/routes/project/`, `scenesplitcommon.py` owns `SceneSplitDraft`, the system message, style/character formatting, pricing helpers and `persist_scene_split`. The manual prompt is **a second implementation** in `frontendweb/src/components/projectfolder/GenerateScenesManualPopUp.tsx`. Change and review both together.

## Inputs and output

- Automatic: `paidscripttoscenesplitter.py` loads the owned project, script, style snapshot and character names/descriptions and requests structured output. It doesn't attach the actual sheet images to the text call.
- Manual: `freescripttoscenesplitter.py` checks prerequisites and charges at `generate_manual_charge`. The popup gives the creator instructions for Gemini Pro at `gemini.google.com`, including copying individual sheets. `generate_manual` parses and saves pasted JSON without charging again. Preserve careful handling of fences, obvious inner quotes and a repeated complete object. Don't repair truncated narration by silently inventing or dropping text.
- Both flows use the saved project script; the UI waits for script autosave before enabling either action. Automatic splitting checks whether the saved script changed while the model was working.
- Both paths expect `scenes` with `scene_number`, `scene_text`, `scene_image_prompt`, `scene_animation_prompt`, `involved_character_names`; `metadata` with `title`, `description`, `tags`, `thumbnail_prompt`; and **both** `compact_image_prompt` and `compact_animation_prompt`. The backend schema is authoritative.

## Creative rules to preserve

Both prompts require contiguous, verbatim slices of the full script in order. Keep exact spelling, quotes, punctuation, numbers, and whitespace inside each slice. No skips, repeats, rewrites, or additions; an outro belongs in the pasted script, not the style instructions. The backend checks this independently, ignoring whitespace only at scene boundaries and storing each slice without that padding. Whole sentences and density remain prompt guidance: if the description specifies opening and later lengths, use them instead, transitioning after roughly 10–15 scenes. Don't hard-code a channel, host or company.

Use exact imported names only when needed. If a character description is a roster, prompts must use those exact labels and looks to choose the person, without asking the scene image to print the name unless that scene or the style requires visible text. Keep a consistent described appearance for other named people without linking them as imported characters. Visible numbers, dates, labels and names come from that scene. Show an organization logo only if the style requests it and that scene names it. Keep the reusable image prefix free of scene-specific subjects, logos and captions. Preserve these constraints during prompt rewrites in `imageregeneration.py`. In animation prompts, describe each moving person by distinct cues from the proposed shot (clothes, hair, prop, or starting position), not names alone, even if several people come from one sheet. The actual frame is checked again at [animation time](media-generation.md).

## Destructive boundary

Persistence replaces old scenes, removes their media and clears the old thumbnail and generation token. It resequences scene numbers, prepends the respective compact prompts, maps characters and writes metadata. This is not a merge or a single database transaction. Narration validation runs before any existing scenes, metadata, or Cloudinary media are touched. A manual mismatch returns the first problem and preserves the pasted JSON for correction and retry without a second charge. An automatic mismatch preserves the existing batch and refunds the split. Test omitted lines (including the last line), reordered or duplicated scenes, changed punctuation, extra narration, exact valid splits, and malformed manual JSON with fixtures. See [billing](billing.md) for costs.
