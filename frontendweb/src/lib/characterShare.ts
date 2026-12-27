import type { Character } from "@/types/character";

export type PortableCharacter = {
  kind: "vgai2-character";
  name: string;
  description: string;
  character_sheet: { mime: "image/png" | "image/jpeg" | "image/webp"; data: string };
};

export class CharacterImportError extends Error {}

const NAME_MAX = 200;
const DESCRIPTION_MAX_WORDS = 500;
const FILE_MAX_BYTES = 14 * 1024 * 1024;

const slugify = (name: string) => name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-+|-+$)/g, "") || "character";

export function parseCharacterImport(raw: string): { name: string; description: string; sheet?: File } {
  if (new Blob([raw]).size > FILE_MAX_BYTES) throw new CharacterImportError("This character file is larger than 14 MB.");
  let data: unknown;
  try { data = JSON.parse(raw); } catch { throw new CharacterImportError("This file isn't valid JSON."); }
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw new CharacterImportError("This file doesn't contain a character.");
  }
  const obj = data as Record<string, unknown>;
  if (obj.kind !== "vgai2-character") throw new CharacterImportError("This is not a vgAI2 character file.");
  if (typeof obj.name !== "string" || !obj.name.trim() || obj.name.trim().length > NAME_MAX) {
    throw new CharacterImportError("The character name is missing or too long.");
  }
  if (typeof obj.description !== "string" || !obj.description.trim()) {
    throw new CharacterImportError("The character description is missing.");
  }
  if (obj.description.trim().split(/\s+/).length > DESCRIPTION_MAX_WORDS) {
    throw new CharacterImportError(`The description must be ${DESCRIPTION_MAX_WORDS} words or fewer.`);
  }
  const sheet = obj.character_sheet;
  if (sheet == null) return { name: obj.name.trim(), description: obj.description.trim() };
  if (typeof sheet !== "object") throw new CharacterImportError("The character sheet image is not valid.");
  const image = sheet as Record<string, unknown>;
  if (image.mime !== "image/png" && image.mime !== "image/jpeg" && image.mime !== "image/webp") {
    throw new CharacterImportError("The character sheet must be a PNG, JPEG, or WebP image.");
  }
  if (typeof image.data !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(image.data)) {
    throw new CharacterImportError("The character sheet image is not valid.");
  }
  const bytes = Uint8Array.from(atob(image.data), (char) => char.charCodeAt(0));
  if (bytes.length > 10 * 1024 * 1024) throw new CharacterImportError("The character sheet is larger than 10 MB.");
  const extension = image.mime === "image/png" ? "png" : image.mime === "image/webp" ? "webp" : "jpg";
  return {
    name: obj.name.trim(),
    description: obj.description.trim(),
    sheet: new File([bytes], `${slugify(obj.name)}.${extension}`, { type: image.mime }),
  };
}

const fileName = (character: Pick<Character, "name">, extension: "json" | "txt") => `${slugify(character.name)}.vgai2-character.${extension}`;

export function downloadCharacterFile(payload: PortableCharacter, name: string) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName({ name }, "json");
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export async function shareCharacterFile(payload: PortableCharacter, name: string) {
  const file = new File([JSON.stringify(payload, null, 2)], fileName({ name }, "txt"), { type: "text/plain" });
  const nav = navigator as Navigator & { canShare?: (data?: ShareData & { files?: File[] }) => boolean; share?: (data: ShareData & { files?: File[] }) => Promise<void> };
  if (!nav.canShare?.({ files: [file] }) || !nav.share) {
    downloadCharacterFile(payload, name);
    return;
  }
  await nav.share({ files: [file], title: name });
}
