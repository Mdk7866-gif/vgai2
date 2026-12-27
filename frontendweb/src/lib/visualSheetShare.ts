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
type Mime = "image/png" | "image/jpeg" | "image/webp";
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const VISUAL_SHEET_IMPORT_LIMIT = 28 * 1024 * 1024;

export const asPortable = (kind: VisualKind, { name, description }: SheetText) => ({ format: "vgai2-visual-sheet", version: 1, kind, name, description });
const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "sheet";
const hasMime = (value: unknown): value is Mime => value === "image/png" || value === "image/jpeg" || value === "image/webp";

function readBase64(image: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",", 2)[1]);
    reader.onerror = () => reject(new Error("Could not read the contact sheet image."));
    reader.readAsDataURL(image);
  });
}

export async function buildVisualSheetFile(sheet: VisualSheet, signal?: AbortSignal): Promise<string> {
  const images = [];
  for (const url of sheet.image_urls) {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error("A reference image could not be downloaded. Try again.");
    const blob = await response.blob();
    if (!hasMime(blob.type) || !blob.size || blob.size > MAX_IMAGE_BYTES) {
      throw new Error("Reference images must be PNG, JPEG, or WebP and no larger than 10 MB. You can still copy the text from Copy context.");
    }
    images.push({ mime: blob.type, data: await readBase64(blob) });
  }
  return JSON.stringify({ ...asPortable(sheet.kind, sheet), images });
}

export function parseVisualSheetFile(kind: VisualKind, raw: string): { text: SheetText; images: File[] } {
  const data = JSON.parse(raw);
  if (data?.format !== "vgai2-visual-sheet" || data.version !== 1 || data.kind !== kind || typeof data.name !== "string" || typeof data.description !== "string" || !data.name.trim() || !data.description.trim() || data.name.length > 200 || data.description.length > 12000) {
    throw new Error(`Choose a valid vgAI2 ${kind} sheet JSON file.`);
  }
  const references: unknown = data.images ?? [];
  if (!Array.isArray(references) || references.length > 2) throw new Error("The file must contain at most two reference images.");
  const images = references.map((image, i) => {
    if (!image || !hasMime(image.mime) || typeof image.data !== "string" || image.data.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(image.data)) {
      throw new Error(`Reference image ${i + 1} is invalid or exceeds 10 MB.`);
    }
    const decoded = atob(image.data);
    if (decoded.length > MAX_IMAGE_BYTES) throw new Error(`Reference image ${i + 1} exceeds 10 MB.`);
    const bytes = Uint8Array.from(decoded, char => char.charCodeAt(0));
    return new File([bytes], `contact-sheet-${i + 1}.${image.mime === "image/jpeg" ? "jpg" : image.mime.split("/")[1]}`, { type: image.mime });
  });
  return { text: { name: data.name.trim(), description: data.description.trim() }, images };
}

export function downloadVisualSheet(sheet: VisualSheet, json: string) {
  const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${slug(sheet.name)}.vgai2-${sheet.kind}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function visualSheetShareData(sheet: VisualSheet, json: string): ShareData {
  // Native share usually accepts text files but not .json. Import reads the same JSON either way.
  return { title: `${sheet.name} — vgAI2`, files: [new File([json], `${slug(sheet.name)}.vgai2-${sheet.kind}.txt`, { type: "text/plain" })] };
}
