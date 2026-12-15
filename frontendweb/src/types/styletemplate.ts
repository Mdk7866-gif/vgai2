export type SceneDensity = "small" | "medium" | "high";

/**
 * One entry of the read-only starter catalog served by GET /styletemplates/defaults.
 * Not DB-backed — it has a `slug` instead of an `id` and no `user_id`/timestamps,
 * since nothing exists in style_templates until the user imports it.
 */
export interface DefaultStyleTemplate {
  slug: string;
  name: string;
  description: string;
  image_prompt: string;
  animation_prompt: string;
  youtube_title_description_tags_prompt: string | null;
  youtube_thumbnail_image_prompt: string | null;
  scene_density: SceneDensity;
  image_aspect_ratio: string;
  video_aspect_ratio: string;
  best_for: string | null;
  demo_image_url: string | null;
  /** Ordered catalog gallery; only index 0 is copied on import. */
  demo_image_urls: string[];
}

export interface StyleTemplate {
  id: string;
  user_id: string;
  name: string;
  is_default: boolean;
  image_prompt: string;
  animation_prompt: string;
  youtube_title_description_tags_prompt: string | null;
  youtube_thumbnail_image_prompt: string | null;
  scene_density: SceneDensity;
  image_aspect_ratio: string;
  video_aspect_ratio: string;
  description: string;
  /** Content niches this style suits, e.g. "History, biography, philosophy". */
  best_for: string | null;
  /** Cover (first preview), retained for older readers. */
  demo_image_url: string | null;
  /** Up to four ordered previews. Absent on project snapshots and old responses. */
  demo_image_urls?: string[];
  created_at: string;
  updated_at: string;
}
