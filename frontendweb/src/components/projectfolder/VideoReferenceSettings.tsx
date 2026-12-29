"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { StudioDialog } from "@/components/StudioContextDialog";
import type { VisualSheet } from "@/types/visualSheet";
import { getFolderAssets } from "@/lib/projectAssets";
import { authFetch } from "@/lib/api";
import type { Project } from "@/types/project";

const field = "w-full rounded-xl border border-slate-300 bg-transparent p-2 text-sm dark:border-slate-700";
export default function VideoReferenceSettings({ project, sheets, close, onSheet, onProject }: { project: Project; sheets: VisualSheet[]; close: () => void; onSheet: (sheet: VisualSheet) => void; onProject: (project: Project) => void }) {
  const [library, setLibrary] = useState<VisualSheet[]>([]);
  const [context, setContext] = useState(project.folder_context);
  const [selected, setSelected] = useState("");
  const [edit, setEdit] = useState<VisualSheet | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [syncConfirmed, setSyncConfirmed] = useState(false);
  useEffect(() => {
    let active = true;
    getFolderAssets(project.folder_id).then(rows => {
      if (active) setLibrary(rows.flatMap(row => row.kind === "object" || row.kind === "location" ? [{ ...row, kind: row.kind }] : []));
    }).catch(() => { if (active) setError("Could not load this project’s object and location assets."); });
    return () => { active = false; };
  }, [project.folder_id]);
  async function action(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError("");
    try { await task(); }
    catch (err) { setError(err instanceof Error ? err.message : "Could not save the change."); }
    finally { setBusy(false); }
  }
  return <StudioDialog title="Video reference settings" close={close} busy={busy}>
    <p className="mb-4 text-sm">Changes here apply only to this video. <Link href={`/folders/${project.folder_id}`} className="underline">Open project folder</Link></p>
    <form className="space-y-2" onSubmit={e => { e.preventDefault(); void action(async () => {
      const res = await authFetch(`/projects/update/${project.id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ folder_context: context }) });
      const data: Project = await res.json(); onProject(data);
    }); }}>
      <label className="block text-sm">Video context<textarea className={field} rows={3} maxLength={12000} value={context} onChange={e => setContext(e.target.value)} /></label>
      <button className="studio-secondary" disabled={busy || context === project.folder_context}>Save video context</button>
    </form>
    <div className="my-4 rounded-xl border border-slate-300 p-3 dark:border-slate-700">
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={syncConfirmed} onChange={e => setSyncConfirmed(e.target.checked)} className="mt-1" />Replace this video’s context and style with the folder’s context and selected style (if set). Scenes and existing media will stay unchanged.</label>
      <button type="button" className="studio-secondary mt-2" disabled={busy || !syncConfirmed} onClick={() => void action(async () => {
        const updated: Project = await authFetch(`/projects/${project.id}/sync-folder-settings`, { method: "POST" }).then(r => r.json());
        onProject(updated); setContext(updated.folder_context); setSyncConfirmed(false);
      })}>Sync context and style</button>
    </div>
    <div className="my-4 space-y-2 border-y border-slate-300 py-4 dark:border-slate-700">
      <h3 className="font-semibold">Object and location copies</h3>
      {sheets.map(sheet => <div key={sheet.id} className="flex items-center justify-between gap-2 text-sm"><span>{sheet.name} · {sheet.kind}</span><button disabled={busy} className="studio-secondary" onClick={() => setEdit(sheet)}>Edit copy</button></div>)}
      {edit && <form className="space-y-2" onSubmit={e => { e.preventDefault(); void action(async () => {
        const updated: VisualSheet = await authFetch(`/video-references/${project.id}/items/${edit.id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: edit.name, description: edit.description }) }).then(r => r.json());
        onSheet(updated); setEdit(null);
      }); }}><input aria-label="Reference name" className={field} maxLength={200} value={edit.name} required onChange={e => setEdit({ ...edit, name: e.target.value })} /><textarea aria-label="Reference description" className={field} rows={4} maxLength={12000} required value={edit.description} onChange={e => setEdit({ ...edit, description: e.target.value })} /><button className="studio-primary" disabled={busy}>Save copy</button></form>}
      <form className="flex flex-wrap gap-2" onSubmit={e => { e.preventDefault(); if (!selected) return; void action(async () => {
        const sheet: VisualSheet = await authFetch(`/video-references/${project.id}/import/${selected}`, { method: "POST" }).then(r => r.json());
        onSheet(sheet); setSelected("");
      }); }}><select className={`${field} min-w-48 flex-1`} aria-label="Library sheet to copy" value={selected} onChange={e => setSelected(e.target.value)}><option value="">Choose from this project</option>{library.map(sheet => <option key={sheet.id} value={sheet.id}>{sheet.name} · {sheet.kind}</option>)}</select><button className="studio-secondary" disabled={busy || !selected}>Copy into video</button></form>
    </div>
    {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    {busy && <p role="status" className="text-sm">Saving…</p>}
  </StudioDialog>;
}
