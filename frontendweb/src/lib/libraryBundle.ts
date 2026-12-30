import { REFERENCE_IMAGE_FRAMING } from "./aiContext";
import { ZipWriter } from "./zip";

export const sheetKindLabels = { character: "Character", style: "Style Template", object: "Object", location: "Location" } as const;
export type LibraryKind = keyof typeof sheetKindLabels;
export type BundleSheet = { kind: LibraryKind; name: string; description: string } & Record<string, unknown>;

export function libraryManifest(sheet: BundleSheet, images: string[] = []) {
  return { format: "vgai2-library", version: 1, sheets: [{ ...sheet, images }] };
}

export function librarySheetContext(sheet: BundleSheet, imageCount: number) {
  const images = Array.from({ length: imageCount }, (_, i) => `images/reference-${i + 1}.png`);
  const framing = sheet.kind === "style" ? "" : `\n\n${REFERENCE_IMAGE_FRAMING}`;
  return `Revise this vgAI2 ${sheetKindLabels[sheet.kind]} as I direct. Keep unrelated details consistent. Deliver a downloadable ZIP with the following version 1 manifest.json at its root, revised to match the request. Attach actual PNG, JPEG or WebP files inside images/ and make the paths match exactly; use the images I provide as references. Do not claim a ZIP or image is attached unless it exists. I will import this as a new sheet, not overwrite the original.${framing}\n\n${JSON.stringify(libraryManifest(sheet, images), null, 2)}`;
}

const encoder = new TextEncoder();
const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 100) || "project-assets";
const BUNDLE_BYTES = 78 * 1024 * 1024; // Headroom for manifest, context and ZIP overhead.

async function bundleImages(urls: readonly string[], prefix: string, label: string) {
  const files: { path: string; bytes: Uint8Array<ArrayBuffer> }[] = [];
  for (const [i, url] of urls.entries()) {
    const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new Error(`Could not read a reference image for ${label}.`);
    const blob = await response.blob();
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const extension = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff ? "jpg" :
      bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 ? "png" :
        String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP" ? "webp" : null;
    if (!extension || bytes.length > 10 * 1024 * 1024) throw new Error(`Images for ${label} must be PNG, JPEG or WebP, up to 10 MB each.`);
    files.push({ path: `images/${prefix}-${i + 1}.${extension}`, bytes });
  }
  return files;
}

export async function buildLibraryZip(sheet: BundleSheet, urls: readonly string[]): Promise<File> {
  return (await buildProjectZips(sheet.name, [{ sheet, urls }]))[0];
}

export async function buildProjectZips(name: string, assets: { sheet: BundleSheet; urls: readonly string[] }[], context?: { text: string; instructions: string }, progress?: (count: number) => void): Promise<File[]> {
  const parts: Blob[] = [];
  let zip = new ZipWriter();
  let sheets: BundleSheet[] = [];
  let size = 0;
  const finish = () => {
    if (sheets.length) zip.addFile("manifest.json", encoder.encode(JSON.stringify({ format: "vgai2-library", version: 1, sheets }, null, 2)));
    if (context) {
      zip.addFile("project_context.txt", encoder.encode(context.text));
      zip.addFile("ai_instructions.txt", encoder.encode(context.instructions));
    }
    parts.push(zip.build()); zip = new ZipWriter(); sheets = []; size = 0;
  };
  for (const [i, asset] of assets.entries()) {
    const files = await bundleImages(asset.urls, `${i + 1}-${slug(asset.sheet.name)}`, asset.sheet.name);
    const row = { ...asset.sheet, images: files.map(file => file.path) };
    const rowBytes = encoder.encode(JSON.stringify(row, null, 2)).length;
    const byteCount = files.reduce((sum, file) => sum + file.bytes.length, rowBytes);
    if (sheets.length && (sheets.length >= 40 || size + byteCount > BUNDLE_BYTES || encoder.encode(JSON.stringify(sheets, null, 2)).length + rowBytes > 960_000)) finish();
    files.forEach(file => zip.addFile(file.path, file.bytes));
    sheets.push(row); size += byteCount; progress?.(i + 1);
  }
  if (sheets.length || (context && parts.length === 0)) finish();
  return parts.map((part, i) => new File([part], `${slug(name)}${parts.length > 1 ? `-part-${i + 1}` : ""}.vgai2.zip`, { type: "application/zip" }));
}

export function downloadLibraryZip(file: File) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url; link.download = file.name; link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
