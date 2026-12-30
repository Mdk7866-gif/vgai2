"use client";

import { useState } from "react";
import Image from "next/image";
import { Check, Copy, Pencil, Plus, X } from "lucide-react";
import { StudioDialog } from "@/components/StudioContextDialog";
import EditCharacterCardPopUp, { type CharacterFormValues } from "@/components/characters/EditCharacterCardPopUp";
import { authFetch } from "@/lib/api";
import { copyImagesToClipboard } from "@/lib/download";
import type { VisualSheet } from "@/types/visualSheet";
import type { ProjectCharacter } from "@/types/project";
import type { InvolvedCharacterRef, Scene } from "@/types/scene";
import VideoGalleryEditor from "./VideoGalleryEditor";

export interface ReferenceLink { scene_id: string; sheet_id: string }
export interface VideoReferences { sheets: VisualSheet[]; links: ReferenceLink[] }

type Entry = { id: string; name: string; description: string; urls: string[] } & (
  { kind: "character"; character: ProjectCharacter } | { kind: "object" | "location"; sheet: VisualSheet }
);
const groups = { character: "Characters", object: "Objects", location: "Locations" } as const;
const labels = { character: "Character", object: "Object", location: "Location" } as const;
const muted = "text-xs text-slate-600 dark:text-slate-400";
const thumbClass = "relative block shrink-0 overflow-hidden rounded bg-slate-100 dark:bg-slate-800";

export default function SceneReferences({ scene, characters, references, onChange, onCharacters, onCharacterUpdated, onSheetUpdated }: {
  scene: Scene; characters: ProjectCharacter[]; references: VideoReferences;
  onChange: (id: string, checked: boolean) => void; onCharacters: (rows: InvolvedCharacterRef[]) => void;
  onCharacterUpdated: (character: ProjectCharacter) => void; onSheetUpdated: (sheet: VisualSheet) => void;
}) {
  const [picker, setPicker] = useState(false);
  const [query, setQuery] = useState("");
  const [preview, setPreview] = useState<{ id: string; kind: Entry["kind"]; index: number }>();
  const [editing, setEditing] = useState(false);
  const [savingCharacter, setSavingCharacter] = useState(false);
  const [pending, setPending] = useState<string>();
  const [error, setError] = useState("");
  const [copyState, setCopyState] = useState<"copying" | "copied" | "failed">();
  const entries: Entry[] = [
    ...characters.map((c): Entry => ({ kind: "character", id: c.id, character: c, name: c.snapshot_name, description: c.snapshot_description, urls: c.snapshot_character_sheet_url ? [c.snapshot_character_sheet_url] : [] })),
    ...references.sheets.map((s): Entry => ({ kind: s.kind, id: s.id, sheet: s, name: s.name, description: s.description, urls: s.image_urls })),
  ];
  const selected = new Set(references.links.filter(link => link.scene_id === scene.id).map(link => link.sheet_id));
  const characterIds = new Set(scene.involved_characters.map(ref => ref.id));
  const attached = (entry: Entry) => (entry.kind === "character" ? characterIds : selected).has(entry.id);
  const activeEntries = entries.filter(attached);
  const shown = preview && entries.find(entry => entry.id === preview.id && entry.kind === preview.kind);
  const shownIndex = preview ? Math.min(preview.index, (shown?.urls.length ?? 1) - 1) : 0;
  const shownUrl = shown?.urls[shownIndex];
  const onDisplay = entries.filter(entry => `${entry.name} ${entry.description}`.toLowerCase().includes(query.trim().toLowerCase()));
  const openPreview = (entry: Entry, index: number) => { setCopyState(undefined); setPreview({ kind: entry.kind, id: entry.id, index }); };

  async function toggle(entry: Entry, checked: boolean) {
    if (pending) return;
    setPending(entry.id); setError("");
    try {
      await authFetch(`/video-references/scenes/${scene.id}/${entry.kind === "character" ? "characters/" : ""}${entry.id}`, { method: checked ? "PUT" : "DELETE" });
      if (entry.kind === "character") onCharacters(checked ? [...scene.involved_characters, { id: entry.id, name: entry.name }] : scene.involved_characters.filter(row => row.id !== entry.id));
      else onChange(entry.id, checked);
    } catch (err) { setError(err instanceof Error ? err.message : "Could not update this scene’s references."); }
    finally { setPending(undefined); }
  }

  async function saveCharacter(character: ProjectCharacter, values: CharacterFormValues) {
    setSavingCharacter(true);
    try {
      const body = new FormData();
      body.set("name", values.name); body.set("description", values.description);
      if (values.imageFile) body.set("character_sheet", values.imageFile);
      const edited: ProjectCharacter = await authFetch(`/projects/${scene.project_id}/characters/${character.id}`, { method: "PUT", body }).then(r => r.json());
      onCharacterUpdated(edited); setEditing(false);
    } finally { setSavingCharacter(false); }
  }

  async function copyImage(url: string) {
    setCopyState("copying");
    try { await copyImagesToClipboard([url]); setCopyState("copied"); }
    catch { setCopyState("failed"); }
  }

  function thumbnails(entry: Entry, compact: boolean) {
    return entry.urls.map((url, index) => <button key={index} type="button" aria-label={`Preview ${entry.name} image ${index + 1} of ${entry.urls.length}`}
      className={`${thumbClass} ${compact ? "h-7 w-9" : "h-14 w-20"} hover:ring-2 hover:ring-brand-500`} onClick={() => openPreview(entry, index)}>
      <Image src={url} alt={`${entry.name} · image ${index + 1}`} fill unoptimized sizes={compact ? "36px" : "80px"} className="object-contain" />
    </button>);
  }

  return <section aria-label={`Scene ${scene.scene_number} references`} className="basis-full min-w-0">
    <div className="flex flex-wrap items-center gap-2">
      <p className="mr-1 text-xs font-semibold">References</p>
      {activeEntries.map(entry => <div key={`${entry.kind}-${entry.id}`} className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-1.5 py-1 dark:border-slate-700 dark:bg-slate-900/50">
        <div className="flex flex-wrap gap-1">{thumbnails(entry, true)}</div>
        <button type="button" onClick={() => openPreview(entry, 0)} className="min-w-0 break-words text-left text-xs hover:underline"><span className="font-semibold">{entry.name}</span><span className={`ml-1 ${muted}`}>{labels[entry.kind]}{entry.urls.length ? "" : " · Text only"}</span></button>
        <button type="button" disabled={!!pending} onClick={() => void toggle(entry, false)} aria-label={`Detach ${entry.name} from scene`} title="Detach from this scene" className="grid size-7 shrink-0 place-items-center rounded hover:bg-red-100 hover:text-red-700 disabled:opacity-50 dark:hover:bg-red-950 dark:hover:text-red-200"><X aria-hidden="true" className="size-4" /></button>
      </div>)}
      {!activeEntries.length && <p className={muted}>None attached</p>}
      <button type="button" onClick={() => { setError(""); setQuery(""); setPicker(true); }} disabled={!!pending} aria-label="Add scene references" title="Add scene references" className="grid size-8 shrink-0 place-items-center rounded-lg border border-slate-300 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800"><Plus aria-hidden="true" className="size-4" /></button>
    </div>
    {!picker && pending && <p role="status" className={`mt-1 ${muted}`}>Updating scene references…</p>}
    {!picker && error && <p role="alert" className="mt-1 text-xs text-red-700 dark:text-red-300">{error}</p>}

    {picker && !shown && <StudioDialog title={`Scene ${scene.scene_number} · Add references`} close={() => setPicker(false)} busy={!!pending}>
      <p className={`mb-3 ${muted}`}>Choose from assets already in this video. Every image on an attached sheet is used for the next image render. Use × on the Scene Card to detach without deleting the video asset.</p>
      <input aria-label="Search video assets" placeholder="Search video assets" value={query} onChange={event => setQuery(event.target.value)} className="mb-3 w-full rounded-lg border border-slate-300 bg-background px-3 py-2 text-sm dark:border-slate-700" />
      {pending && <p role="status" className="mb-3 text-sm">Attaching reference…</p>}
      {error && <p role="alert" className="mb-3 text-sm text-red-700 dark:text-red-300">{error}</p>}
      {(Object.keys(groups) as Entry["kind"][]).map(kind => <section key={kind} aria-label={groups[kind]} className="mb-4 space-y-2">
        <h3 className="font-semibold">{groups[kind]}</h3>
        {onDisplay.some(entry => entry.kind === kind) ? <ul className="grid gap-2 sm:grid-cols-2">{onDisplay.filter(entry => entry.kind === kind).map(entry => <li key={entry.id} className="min-w-0 space-y-2 rounded-xl border border-slate-200 p-2 dark:border-slate-700">
          <div className="flex flex-wrap gap-1">{thumbnails(entry, false)}</div>
          <button type="button" className="block break-words text-left text-sm font-semibold hover:underline" onClick={() => openPreview(entry, 0)}>{entry.name}</button>
          <p className={`line-clamp-2 break-words ${muted}`}>{entry.description}</p>
          <button type="button" className="studio-secondary" disabled={!!pending || attached(entry)} onClick={() => void toggle(entry, true)} aria-label={`${attached(entry) ? "Attached" : "Attach"} ${entry.name}`}>
            {attached(entry) ? <><Check aria-hidden="true" className="size-4" />Attached</> : <><Plus aria-hidden="true" className="size-4" />Attach{entry.urls.length ? ` · ${entry.urls.length} ${entry.urls.length === 1 ? "image" : "images"}` : " · text only"}</>}
          </button>
        </li>)}</ul> : <p className={muted}>{query.trim() ? "No matches." : `None in this video. Add ${groups[kind].toLowerCase()} in Script & scene breakdown.`}</p>}
      </section>)}
      <button type="button" className="studio-primary" disabled={!!pending} onClick={() => setPicker(false)}>Done</button>
    </StudioDialog>}

    {shown && !editing && <StudioDialog title={`${labels[shown.kind]} · ${shown.name}`} close={() => setPreview(undefined)}>
      {shownUrl && <>
        <a href={shownUrl} target="_blank" rel="noreferrer" title="Open full-size image" className="relative block h-[min(42dvh,420px)] overflow-hidden rounded-xl bg-slate-100 dark:bg-slate-900">
          <Image src={shownUrl} alt={`${shown.name} enlarged image ${shownIndex + 1}`} fill unoptimized sizes="(max-width: 640px) 90vw, 620px" className="object-contain" />
        </a>
        {shown.urls.length > 1 && <div className="mt-2 flex flex-wrap items-center gap-2"><p className={muted}>Image {shownIndex + 1} of {shown.urls.length}</p>{thumbnails(shown, false)}</div>}
      </>}
      <p className={`mt-3 ${muted}`}>{attached(shown) ? (shown.urls.length ? "All images on this sheet are attached to the scene." : "This text-only reference is attached to the scene.") : "Not attached to this scene."}</p>
      <p className="my-3 whitespace-pre-wrap break-words text-sm">{shown.description}</p>
      <div className="flex flex-wrap gap-2">
        {shownUrl && <button type="button" className="studio-secondary" disabled={copyState === "copying"} onClick={() => void copyImage(shownUrl)}>{copyState === "copied" ? <><Check className="size-4 text-emerald-600" />Copied</> : <><Copy className="size-4" />{copyState === "copying" ? "Copying…" : "Copy image"}</>}</button>}
        <button type="button" className="studio-secondary" onClick={() => setEditing(true)}><Pencil aria-hidden="true" className="size-4" />Edit video copy</button>
      </div>
      {copyState === "failed" && <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">Could not copy. Open the full-size image to save it instead.</p>}
    </StudioDialog>}

    {shown && editing && (shown.kind === "character" ? <EditCharacterCardPopUp key={shown.id} isOpen mode="edit" scope="project" submitting={savingCharacter}
      character={{ id: shown.id, name: shown.name, description: shown.description, character_sheet_url: shown.urls[0] ?? "", user_id: "", is_default: false, created_at: shown.character.created_at, updated_at: shown.character.updated_at }}
      onClose={() => { if (!savingCharacter) setEditing(false); }} onSubmit={values => saveCharacter(shown.character, values)} />
      : <VideoGalleryEditor projectId={scene.project_id} sheet={shown.sheet} close={() => setEditing(false)} onSaved={sheet => { onSheetUpdated(sheet); setCopyState(undefined); setEditing(false); }} />)}
  </section>;
}
