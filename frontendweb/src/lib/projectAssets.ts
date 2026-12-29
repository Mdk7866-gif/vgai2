import { authFetch } from "./api";
import type { BundleSheet, LibraryKind } from "./libraryBundle";
import type { Character } from "@/types/character";
import type { StyleTemplate } from "@/types/styletemplate";

export type StyleData = Pick<StyleTemplate, "image_prompt" | "animation_prompt" | "scene_density" | "image_aspect_ratio" | "video_aspect_ratio" | "best_for" | "youtube_title_description_tags_prompt" | "youtube_thumbnail_image_prompt">;
export type ProjectAsset = {
  id: string;
  folder_id: string;
  kind: LibraryKind;
  name: string;
  description: string;
  data: Partial<StyleData>;
  image_urls: string[];
  is_default: boolean;
  created_at: string;
  updated_at: string;
};
export const assetTabs = { character: "Characters", style: "Style templates", object: "Objects", location: "Locations" } as const;
export const assetKinds = Object.keys(assetTabs) as LibraryKind[];
export const imageLimits = { character: 1, style: 4, object: 2, location: 2 };
export const assetEndpoint = (folder: string) => `/folders/${folder}/assets`;
export const assetAsSheet = (asset: ProjectAsset, includeId = false): BundleSheet => ({
  ...asset.data, kind: asset.kind, name: asset.name, description: asset.description, ...(includeId ? { asset_id: asset.id } : {}),
});
export async function getFolderAssets(folder: string, kind?: LibraryKind, signal?: AbortSignal): Promise<ProjectAsset[]> {
  return authFetch(`${assetEndpoint(folder)}${kind ? `?kind=${kind}` : ""}`, { signal }).then(r => r.json());
}
export async function getFolderCharacters(folder: string): Promise<Character[]> {
  const rows = await getFolderAssets(folder, "character");
  return rows.filter(row => row.image_urls[0]).map(row => ({ ...row, user_id: "", character_sheet_url: row.image_urls[0] }));
}
export async function getFolderStyles(folder: string): Promise<StyleTemplate[]> {
  return (await getFolderAssets(folder, "style")).map(row => ({
    ...row, ...(row.data as StyleData), user_id: "", demo_image_url: row.image_urls[0] ?? null, demo_image_urls: row.image_urls,
  }));
}
