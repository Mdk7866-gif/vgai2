"use client";

import { useState } from "react";
import Image from "next/image";
import { Images } from "lucide-react";
import StudioContextDialog from "@/components/StudioContextDialog";
import StudioLoading from "@/components/StudioLoading";
import type { VisualSheet } from "@/types/visualSheet";
import { authFetch } from "@/lib/api";
import type { ProjectCharacter } from "@/types/project";
import type { InvolvedCharacterRef, Scene } from "@/types/scene";

export interface ReferenceLink { scene_id: string; sheet_id: string }
export interface VideoReferences { sheets: VisualSheet[]; links: ReferenceLink[] }

export default function SceneReferences({ scene, characters, prompt, references, onChange, onCharacters }: {
  scene: Scene; characters: ProjectCharacter[]; prompt: string; references: VideoReferences;
  onChange: (id: string, checked: boolean) => void; onCharacters: (rows: InvolvedCharacterRef[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const selected = new Set(references.links.filter(link => link.scene_id === scene.id).map(link => link.sheet_id));
  const characterIds = new Set(scene.involved_characters.map(ref => ref.id));
  const sheets = references.sheets.filter(sheet => selected.has(sheet.id));
  const involved = characters.filter(c => characterIds.has(c.id));
  const entries = [
    ...involved.map(c => ({ id: c.id, label: "Character", name: c.snapshot_name, description: c.snapshot_description, urls: c.snapshot_character_sheet_url ? [c.snapshot_character_sheet_url] : [] })),
    ...sheets.map(s => ({ id: s.id, label: s.kind === "object" ? "Object" : "Location", name: s.name, description: s.description, urls: s.image_urls })),
  ];
  const images = entries.flatMap(entry => entry.urls.map((url, i) => ({ url, label: `${entry.label} · ${entry.name}${entry.urls.length > 1 ? ` · ${i + 1}` : ""}` })));
  const text = [prompt, ...entries.map(entry => `${entry.label}: ${entry.name}\n${entry.description}`)].filter(Boolean).join("\n\n");

  async function toggle(id: string, checked: boolean, character?: ProjectCharacter) {
    if (busy) return;
    setBusy(true); setError("");
    try {
      await authFetch(`/video-references/scenes/${scene.id}/${character ? "characters/" : ""}${id}`, { method: checked ? "PUT" : "DELETE" });
      if (character) onCharacters(checked ? [...scene.involved_characters, { id, name: character.snapshot_name }] : scene.involved_characters.filter(row => row.id !== id));
      else onChange(id, checked);
    } catch (err) { setError(err instanceof Error ? err.message : "Could not save the reference."); }
    finally { setBusy(false); }
  }

  return <section aria-label={`Scene ${scene.scene_number} references`} className="min-w-0 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-900/40">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><h3 className="text-sm font-semibold">Visual references</h3><p className="text-xs text-slate-500 dark:text-slate-400">{images.length ? `${images.length} ${images.length === 1 ? "image" : "images"} attached to the next render` : "No reference images attached"}</p></div>
      <button type="button" className="studio-secondary" onClick={() => { setError(""); setOpen(true); }}><Images aria-hidden="true" className="size-4" />{entries.length ? "Manage references" : "Add references"}</button>
    </div>
    {!!entries.length && <ul className="flex flex-wrap gap-2">{entries.map(entry => <li key={entry.id} className="flex max-w-full items-center gap-2 rounded-lg border border-slate-200 bg-surface px-2 py-1.5 dark:border-slate-700">
      {entry.urls[0] && <div className="relative size-10 shrink-0 overflow-hidden rounded bg-slate-100 dark:bg-slate-800"><Image src={entry.urls[0]} alt={`${entry.name} reference`} fill unoptimized sizes="40px" className="object-contain" /></div>}
      <div className="min-w-0 break-words text-xs"><p className="font-semibold">{entry.name}</p><p className="text-slate-500 dark:text-slate-400">{entry.label}{!entry.urls.length ? " · Text only" : entry.urls.length > 1 ? ` · ${entry.urls.length} images` : ""}</p></div>
    </li>)}</ul>}
    {!entries.length && <p className="text-xs text-slate-600 dark:text-slate-400">Add the characters, objects, and locations that appear in this shot. Video library assets aren’t sent unless they’re linked to the scene.</p>}
    {open && <StudioContextDialog title={`Scene ${scene.scene_number} · Visual references`} text={text} images={images} close={() => { if (!busy) setOpen(false); }}>
      <p className="mb-3 text-sm text-slate-600 dark:text-slate-400">Check the references that appear in this shot. They’ll be sent with the next image generation. Existing images and animations won’t change.</p>
      <div className="mb-4 grid gap-2 sm:grid-cols-3">
        <fieldset disabled={busy} className="min-w-0 space-y-2 rounded-xl border border-slate-300 p-3 text-sm dark:border-slate-700"><legend className="px-1 font-medium">Characters</legend>
          {characters.length ? characters.map(c => <label key={c.id} className="flex items-start gap-2"><input className="mt-1" type="checkbox" checked={characterIds.has(c.id)} onChange={event => void toggle(c.id, event.target.checked, c)} /><span className="min-w-0 break-words">{c.snapshot_name}</span></label>) : <p>No characters in this video. Add them in Script &amp; scene breakdown.</p>}
        </fieldset>
        {(["object", "location"] as const).map(kind => {
          const library = references.sheets.filter(sheet => sheet.kind === kind);
          return <fieldset key={kind} disabled={busy} className="min-w-0 space-y-2 rounded-xl border border-slate-300 p-3 text-sm dark:border-slate-700"><legend className="px-1 font-medium">{kind === "object" ? "Objects" : "Locations"}</legend>
            {library.length ? library.map(s => <label key={s.id} className="flex items-start gap-2"><input className="mt-1" type="checkbox" checked={selected.has(s.id)} onChange={event => void toggle(s.id, event.target.checked)} /><span className="min-w-0 break-words">{s.name}</span></label>) : <p>No {kind}s in this video. Add them in Script &amp; scene breakdown.</p>}
          </fieldset>;
        })}
      </div>
      {busy && <StudioLoading title="Saving scene references…" />}
      {error && <p role="alert" className="mb-3 text-sm text-red-700 dark:text-red-300">{error}</p>}
    </StudioContextDialog>}
  </section>;
}
