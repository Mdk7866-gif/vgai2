export type VisualKind = "object" | "location";
export interface VisualSheet {
  id: string;
  kind: VisualKind;
  name: string;
  description: string;
  image_urls: string[];
  folder_asset_id?: string | null;
  updated_at?: string;
  slug?: string;
}
export type SheetText = Pick<VisualSheet, "name" | "description">;
