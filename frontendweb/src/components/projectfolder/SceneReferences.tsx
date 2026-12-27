"use client";

import { useState } from "react";
import { Images } from "lucide-react";
import StudioContextDialog from "@/components/StudioContextDialog";
import type { VisualSheet } from "@/components/VisualSheetLibrary";
import { authFetch } from "@/lib/api";
import type { ProjectCharacter } from "@/types/project";
import type { Scene } from "@/types/scene";

export interface ReferenceLink { scene_id: string; sheet_id: string }
export interface VideoReferences { sheets: VisualSheet[]; links: ReferenceLink[] }

export default function SceneReferences({ scene, characters, prompt, references, onChange }: {
  scene: Scene; characters: ProjectCharacter[]; prompt: string; references: VideoReferences;
  onChange: (id: string, checked: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const selected = new Set(references.links.filter(link => link.scene_id === scene.id).map(link => link.sheet_id));
  const sheets = references.sheets.filter(sheet => selected.has(sheet.id));
  const involved = characters.filter(c => scene.involved_characters.some(ref => ref.id === c.id));
  const objectCount = sheets.filter(s => s.kind === "object").length;
  const locationCount = sheets.filter(s => s.kind === "location").length;
  const images = [
    ...involved.flatMap(c => c.snapshot_character_sheet_url ? [{ url: c.snapshot_character_sheet_url, label: `Character · ${c.snapshot_name}` }] : []),
    ...sheets.flatMap(s => s.image_urls.map((url, i) => ({ url, label: `${s.kind === "object" ? "Object" : "Location"} · ${s.name} · ${i + 1}` }))),
  ];
  const text = [prompt, ...sheets.map(s => `${s.kind}: ${s.name}\n${s.description}`)].filter(Boolean).join("\n\n");
  async function toggle(id: string, checked: boolean) {
    if (busy) return;
    setBusy(true); setError("");
    try {
      await authFetch(`/video-references/scenes/${scene.id}/${id}`, { method: checked ? "PUT" : "DELETE" });
      onChange(id, checked);
    } catch (err) { setError(err instanceof Error ? err.message : "Could not save the reference."); }
    finally { setBusy(false); }
  }
  return <>
    <button type="button" className="studio-secondary" onClick={() => setOpen(true)}><Images className="size-4" />References <span className="text-xs opacity-80">{involved.length} cast · {objectCount} objects · {locationCount} locations</span></button>
    {open && <StudioContextDialog title={`Scene ${scene.scene_number} · Visual references`} text={text} images={images} close={() => { if (!busy) setOpen(false); }}>
      <fieldset disabled={busy} className="mb-4 space-y-2 rounded-xl border border-slate-300 p-3 text-sm dark:border-slate-700"><legend className="px-1 font-medium">Objects and locations in this scene</legend>
        {references.sheets.length > 0 ? references.sheets.map(s => <label key={s.id} className="flex items-center gap-2"><input type="checkbox" checked={selected.has(s.id)} onChange={e => void toggle(s.id, e.target.checked)} /><span>{s.name} <span className="opacity-70">· {s.kind}</span></span></label>) : <p>This video has no object or location sheets.</p>}
        {error && <p role="alert" className="text-red-600">{error}</p>}
      </fieldset>
    </StudioContextDialog>}
  </>;
}
