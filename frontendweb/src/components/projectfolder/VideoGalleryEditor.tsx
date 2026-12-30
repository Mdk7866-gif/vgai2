"use client";

import { useRef, useState } from "react";
import Image from "next/image";
import { StudioDialog } from "@/components/StudioContextDialog";
import StudioLoading from "@/components/StudioLoading";
import { authFetch } from "@/lib/api";
import { imageLimits } from "@/lib/projectAssets";
import type { VisualSheet } from "@/types/visualSheet";

const field = "w-full rounded-xl border border-slate-300 bg-background px-3 py-2 text-sm dark:border-slate-700";

export default function VideoGalleryEditor({ projectId, sheet, close, onSaved }: {
  projectId: string; sheet: VisualSheet; close: () => void; onSaved: (sheet: VisualSheet) => void;
}) {
  const [name, setName] = useState(sheet.name);
  const [description, setDescription] = useState(sheet.description);
  const [keep, setKeep] = useState(sheet.image_urls.map((_, index) => index));
  const [images, setImages] = useState<File[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const limit = imageLimits[sheet.kind];
  const total = keep.length + images.length;
  const canSave = !saving && !!name.trim() && !!description.trim() && total <= limit;

  async function save() {
    if (!canSave) return;
    if (!sheet.updated_at) { setError("Video galleries are unavailable. Update the database and reload the video."); return; }
    setSaving(true); setError("");
    try {
      const body = new FormData();
      body.set("payload", JSON.stringify({ name, description }));
      body.set("version", sheet.updated_at);
      keep.forEach(index => body.append("keep", String(index)));
      images.forEach(image => body.append("images", image));
      const updated: VisualSheet = await authFetch(`/video-references/${projectId}/items/${sheet.id}/gallery`, { method: "PUT", body }).then(response => response.json());
      onSaved(updated);
    } catch (err) { setError(err instanceof Error ? err.message : "Could not save the video copy."); }
    finally { setSaving(false); }
  }

  return <StudioDialog title={`Edit video copy · ${sheet.name}`} close={close} busy={saving}>
    <form className="space-y-3" onSubmit={event => { event.preventDefault(); void save(); }}>
      <p className="text-sm text-slate-600 dark:text-slate-400">Changes apply to this video and its linked scenes, not the project library or existing renders.</p>
      <label className="block text-sm">Reference name<input className={field} maxLength={200} value={name} required disabled={saving} onChange={event => setName(event.target.value)} /></label>
      <label className="block text-sm">Reference description<textarea className={field} rows={4} maxLength={12000} required value={description} disabled={saving} onChange={event => setDescription(event.target.value)} /></label>
      {!!sheet.image_urls.length && <fieldset disabled={saving} className="grid gap-2 sm:grid-cols-3"><legend className="mb-2 text-sm font-medium">Keep existing images</legend>
        {sheet.image_urls.map((url, index) => <label key={index} className="space-y-1 rounded border border-slate-200 p-1.5 text-xs dark:border-slate-700">
          <span className="relative block aspect-video"><Image src={url} alt="" fill unoptimized sizes="170px" className="object-contain" /></span>
          <span className="flex items-center gap-1"><input type="checkbox" checked={keep.includes(index)} onChange={event => setKeep(indices => event.target.checked ? [...indices, index].sort((a, b) => a - b) : indices.filter(i => i !== index))} />Keep image {index + 1}</span>
        </label>)}
      </fieldset>}
      <label className="block space-y-1 text-sm"><span className="block font-medium">Add images</span><input ref={inputRef} className="block w-full text-sm" type="file" multiple accept="image/png,image/jpeg,image/webp" disabled={saving} onChange={event => {
        const files = Array.from(event.target.files ?? []);
        if (files.length > limit || files.some(file => file.size > 10 * 1024 * 1024)) {
          setError(`Choose up to ${limit} PNG, JPEG or WebP images of 10 MB each.`); event.target.value = ""; setImages([]); return;
        }
        setImages(files); setError("");
      }} /></label>
      {!!images.length && <button type="button" className="studio-secondary" disabled={saving} onClick={() => { if (inputRef.current) inputRef.current.value = ""; setImages([]); setError(""); }}>Clear new images</button>}
      <p className="text-sm text-slate-600 dark:text-slate-400">{total} / {limit} images after save. Unchecked images will be removed from this video copy.</p>
      {total > limit && <p role="alert" className="text-sm text-red-700 dark:text-red-300">Uncheck an existing image or choose fewer new images.</p>}
      {saving && <StudioLoading title="Saving video copy…" />}
      {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
      <div className="flex flex-wrap gap-2"><button type="submit" className="studio-primary" disabled={!canSave}>Save copy</button><button type="button" className="studio-secondary" disabled={saving} onClick={close}>Cancel</button></div>
    </form>
  </StudioDialog>;
}
