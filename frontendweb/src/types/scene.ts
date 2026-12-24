export type GenerationStatus = "pending" | "generating" | "completed" | "failed";

export interface InvolvedCharacterRef {
  id: string;
  name: string;
}

export interface Scene {
  id: string;
  project_id: string;
  scene_number: number;
  scene_text: string;
  scene_image_prompt: string | null;
  scene_animation_prompt: string | null;
  generated_image_url: string | null;
  generated_animation_url: string | null;
  image_status: GenerationStatus;
  animation_status: GenerationStatus;
  involved_characters: InvolvedCharacterRef[];
  created_at: string;
  updated_at: string;
}

export type SceneScriptFormat = "narration" | "dialogue";

/** Shared response shape for both /generate_automatic and /generate_manual —
 * same fields either way, only how the scene split was produced differs. */
export interface GenerateScenesResponse {
  scenes: Scene[];
  title_of_video: string;
  description_of_video: string;
  tags_of_video: string;
  thumbnail_prompt: string;
  /** Always null — re-splitting discards the previous batch's thumbnail. */
  thumbnail_image_url: string | null;
  narration_check?: "matched" | "speaker_labels_omitted" | "approved_mismatch";
  credits_spent: number;
  credits_remaining: number;
}

export interface SceneSplitReview {
  status: "review_required";
  message: string;
  raw_response: string;
  narration_confirmation: string;
  credits_spent: number;
  credits_remaining: number;
}

export type SceneSplitResult = GenerateScenesResponse | SceneSplitReview;

export interface GenerateSceneImageResponse {
  scene: Scene;
  credits_spent: number;
  credits_remaining: number;
}

export interface GenerateSceneAnimationResponse {
  scene: Scene;
  credits_spent: number;
  credits_remaining: number;
}

export interface GenerateThumbnailResponse {
  thumbnail_image_url: string;
  credits_spent: number;
  credits_remaining: number;
}

/** No scene data changes here — the manual image flow is a credit charge only,
 * see ManualImageGenerationPromptCopyPopUp.tsx. */
export interface GenerateImagesManualResponse {
  credits_spent: number;
  credits_remaining: number;
}

/** Charges for manual scene-splitting the instant the trigger button is
 * clicked, before GenerateScenesManualPopUp.tsx opens — see
 * freescripttoscenesplitter.py's generate_scenes_manual_charge. */
export interface GenerateScenesManualChargeResponse {
  credits_spent: number;
  credits_remaining: number;
}
