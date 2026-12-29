export type VisualKind = "object" | "location";
export interface VisualSheet {
  id: string;
  kind: VisualKind;
  name: string;
  description: string;
  image_urls: string[];
  slug?: string;
}
export type SheetText = Pick<VisualSheet, "name" | "description">;
