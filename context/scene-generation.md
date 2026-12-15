# Scene splitting

Under `backend/app/routes/project/`, `scenesplitcommon.py` owns `SceneSplitDraft`, the system message, style/character formatting, pricing helpers and `persist_scene_split`. The manual prompt is **a second implementation** in `frontendweb/src/components/projectfolder/GenerateScenesManualPopUp.tsx`. Change and review both together.

## Inputs and output

- Automatic: `paidscripttoscenesplitter.py` loads the owned project, script, style snapshot and character names/descriptions and requests structured output. It doesn't attach the actual sheet images to the text call.
- Manual: `freescripttoscenesplitter.py` checks prerequisites and charges at `generate_manual_charge`. The popup gives the creator instructions for Gemini Pro at `gemini.google.com`, including copying individual sheets. `generate_manual` parses and saves pasted JSON without charging again. Preserve careful handling of fences, obvious inner quotes and a repeated complete object. Don't repair truncated narration by silently inventing or dropping text.
- Both paths expect `scenes` with `scene_number`, `scene_text`, `scene_image_prompt`, `scene_animation_prompt`, `involved_character_names`; `metadata` with `title`, `description`, `tags`, `thumbnail_prompt`; and **both** `compact_image_prompt` and `compact_animation_prompt`. The backend schema is authoritative.

## Creative rules to preserve

These are instructions to the model, not guarantees made by Pydantic. Keep them topic-neutral. Cover the script verbatim, in order, with whole sentences. Density is a soft target. If the description specifies opening and later lengths, use them instead, transitioning after roughly 10–15 scenes. Add a closing line only when explicitly supplied by the style. Don't hard-code a channel, host or company.

Use exact imported names only when needed. Keep a consistent described appearance for other named people without linking them as imported characters. Visible numbers, dates, labels and names come from that scene. Show an organization logo only if the style requests it and that scene names it. Keep the reusable image prefix free of scene-specific subjects, logos and captions. Preserve these constraints during prompt rewrites in `imageregeneration.py`.

## Destructive boundary

Persistence replaces old scenes, removes their media and clears the old thumbnail and generation token. It resequences scene numbers, prepends the respective compact prompts, maps characters and writes metadata. This is not a merge or a single database transaction. Validate before starting cleanup. Check malformed manual input, repeated paste, long sentences, unknown people, empty character lists and re-split cleanup with fixtures. See [billing](billing.md) for costs.
