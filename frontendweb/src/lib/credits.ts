/**
 * Credit costs mirrored from the backend so the UI can subtract a generation's
 * cost the moment it starts, matching the backend reserving it up front (see
 * backend/app/credits.py).
 *
 * These MUST stay numerically in sync with their backend constants — nothing
 * enforces it automatically:
 *   IMAGE_*     -> IMAGE_BASE_CREDIT_COST / IMAGE_PRO_CREDIT_COST (app/credits.py)
 *   LIBRARY_CHAT_TEXT_COST -> MODELS (app/routes/library_chats.py)
 *   STUDIO_HELP_CREDIT_COST -> HELP_CREDIT_COST (app/routes/studio_help.py)
 *   ANIMATION_* -> ANIMATION_BASE_CREDIT_COST / ANIMATION_PRO_CREDIT_COST
 *                  (app/routes/project/animationgeneration.py)
 *   PROMPT_REWRITE_CREDIT_COST -> REWRITE_CREDIT_COST
 *                  (app/routes/project/imageregeneration.py)
 *
 * Drift is self-correcting rather than dangerous: every response carries the
 * authoritative `credits_remaining`, and a cancelled or failed call re-reads the
 * balance — so a wrong constant here is visible only until the call settles.
 */

export const IMAGE_BASE_CREDIT_COST = 5;
export const IMAGE_PRO_CREDIT_COST = 25;
export const LIBRARY_CHAT_TEXT_COST = { "gpt-6-luna": 3, "gpt-6.2-sol": 6, "gpt-6.3-astra": 25 } as const;
export const STUDIO_HELP_CREDIT_COST = 2;
const ANIMATION_BASE_CREDIT_COST = 20;
const ANIMATION_PRO_CREDIT_COST = 40;

/** Cost of one in-app image generation for the selected tier. */
export const imageCreditCost = (imageModelId?: string | null) =>
  imageModelId === "pro" ? IMAGE_PRO_CREDIT_COST : IMAGE_BASE_CREDIT_COST;

/** Cost of one scene-animation generation for a project's animation tier. */
export const animationCreditCost = (animationModelId?: string | null) =>
  animationModelId === "pro" ? ANIMATION_PRO_CREDIT_COST : ANIMATION_BASE_CREDIT_COST;

/** Flat cost of either LLM prompt-rewrite step in imageregeneration.py — syncing
 * the animation prompt to a hand-edited image prompt, or rewriting both prompts
 * before a "Regenerate" (on top of which the normal image-generation cost above
 * still applies). */
export const PROMPT_REWRITE_CREDIT_COST = 1;
