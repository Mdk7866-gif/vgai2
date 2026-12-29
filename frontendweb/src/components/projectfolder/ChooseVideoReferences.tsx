"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Check, Copy } from "lucide-react";
import { StudioDialog } from "@/components/StudioContextDialog";
import StudioLoading from "@/components/StudioLoading";
import { authFetch } from "@/lib/api";
import { assetTabs, getFolderAssets, type ProjectAsset } from "@/lib/projectAssets";
import type { VisualKind, VisualSheet } from "@/types/visualSheet";

const field = "w-full rounded-xl border border-slate-300 bg-background px-3 py-2 text-sm dark:border-slate-700";
const muted = "text-sm text-slate-600 dark:text-slate-400";
const errorText = (err: unknown) => err instanceof Error ? err.message : "Could not save the reference.";

export default function ChooseVideoReferences({ projectId, folderId, kind, sheets, close, onSheet }: {
  projectId: string; folderId: string; kind: VisualKind; sheets: VisualSheet[]; close: () => void; onSheet: (sheet: VisualSheet) => void;
}) {
  const [library, setLibrary] = useState<ProjectAsset[]>();
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [copied, setCopied] = useState<string[]>([]);
  const [copyFailures, setCopyFailures] = useState<string[]>([]);
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const [edit, setEdit] = useState<VisualSheet>();
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState("");
  const busy = !!progress || saving;
  const label = assetTabs[kind].toLowerCase();
  const current = sheets.filter(item => item.kind === kind);
  const available = (library ?? []).filter(asset => `${asset.name} ${asset.description}`.toLowerCase().includes(query.trim().toLowerCase()));
  const isCopied = (asset: ProjectAsset) => current.some(item => item.folder_asset_id === asset.id || (!item.folder_asset_id && item.name.trim().toLowerCase() === asset.name.trim().toLowerCase()));

  useEffect(() => {
    const controller = new AbortController();
    getFolderAssets(folderId, kind, controller.signal).then(rows => {
      if (!controller.signal.aborted) setLibrary(rows);
    }).catch(err => { if (!controller.signal.aborted) setLoadError(errorText(err)); });
    return () => controller.abort();
  }, [folderId, kind, attempt]);

  async function copy() {
    if (busy || !selected.length) return;
    const requested = (library ?? []).filter(asset => selected.includes(asset.id) && !isCopied(asset));
    if (!requested.length) return;
    const names: string[] = [], failures: string[] = [], retry: string[] = [];
    setProgress({ done: 0, total: requested.length }); setCopied([]); setCopyFailures([]);
    try {
      for (const [index, asset] of requested.entries()) {
        try {
          const sheet: VisualSheet = await authFetch(`/video-references/${projectId}/import/${asset.id}`, { method: "POST" }).then(response => response.json());
          onSheet(sheet); names.push(sheet.name);
        } catch (err) {
          failures.push(`${asset.name}: ${errorText(err)}`); retry.push(asset.id);
        }
        setProgress({ done: index + 1, total: requested.length });
      }
    } finally {
      setSelected(retry); setCopied(names); setCopyFailures(failures); setProgress(undefined);
    }
  }

  async function saveCopy() {
    if (!edit || busy || !edit.name.trim() || !edit.description.trim()) return;
    setSaving(true); setEditError("");
    try {
      const sheet: VisualSheet = await authFetch(`/video-references/${projectId}/items/${edit.id}`, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: edit.name, description: edit.description }),
      }).then(response => response.json());
      onSheet(sheet); setEdit(undefined);
    } catch (err) { setEditError(errorText(err)); }
    finally { setSaving(false); }
  }

  return <StudioDialog title={`Video ${label}`} close={close} busy={busy}>
    <div className="space-y-4">
      <p className={muted}>Optional. Copy {label} from this project into the video, then assign them to individual scenes in <strong>References</strong>. Copies can be edited without changing the originals.</p>
      <section className="space-y-3" aria-label={`Choose ${label}`}>
        <h3 className="font-semibold">Choose from project</h3>
        {!library && !loadError && <StudioLoading title={`Loading ${label}…`} />}
        {loadError && <div className="space-y-2"><p role="alert" className="text-sm text-red-700 dark:text-red-300">{loadError}</p><button type="button" className="studio-secondary" onClick={() => { setLoadError(""); setAttempt(value => value + 1); }}>Retry</button></div>}
        {library?.length === 0 && <p className={muted}>No {label} in this project yet. <Link href={`/folders/${folderId}?tab=${kind}`} className="font-semibold underline">Open {label} in the project library</Link></p>}
        {!!library?.length && <>
          <input className={field} aria-label={`Search ${label}`} placeholder={`Search ${label}`} value={query} disabled={busy} onChange={event => setQuery(event.target.value)} />
          {available.length ? <ul className="max-h-52 divide-y divide-slate-200 overflow-y-auto rounded-xl border border-slate-200 dark:divide-slate-700 dark:border-slate-700">
            {available.map(asset => {
              const added = isCopied(asset);
              return <li key={asset.id}><label className="flex min-h-11 items-center gap-3 px-3 py-2 text-sm">
                <input type="checkbox" checked={added || selected.includes(asset.id)} disabled={busy || added} onChange={event => setSelected(items => event.target.checked ? [...items, asset.id] : items.filter(id => id !== asset.id))} />
                <span className="min-w-0 flex-1 break-words font-medium">{asset.name}</span>
                {added && <span className={`shrink-0 ${muted}`}>In this video</span>}
              </label></li>;
            })}
          </ul> : <p className={muted}>No matching {label}.</p>}
          {progress && <StudioLoading title={`Copying ${label}…`} detail={`${progress.done} of ${progress.total} processed. Keep this window open.`} />}
          {!!copied.length && <p role="status" className="flex items-start gap-2 break-words rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-100"><Check aria-hidden="true" className="size-5 shrink-0" /><span>Copied into this video: {copied.join(", ")}.</span></p>}
          {!!copyFailures.length && <ul role="alert" className="space-y-1 break-words text-sm text-red-700 dark:text-red-300">{copyFailures.map(message => <li key={message}>{message}</li>)}</ul>}
          <button type="button" className="studio-primary" disabled={busy || !selected.length} onClick={() => void copy()}><Copy aria-hidden="true" className="size-4" />Copy selected ({selected.length}) into video</button>
        </>}
      </section>
      <section className="space-y-2 border-t border-slate-200 pt-4 dark:border-slate-700" aria-label="In this video">
        <h3 className="font-semibold">In this video ({current.length})</h3>
        {!current.length && <p className={muted}>None added yet.</p>}
        {current.map(sheet => <div key={sheet.id} className="flex items-center justify-between gap-2 text-sm"><span className="min-w-0 break-words">{sheet.name}</span><button type="button" className="studio-secondary shrink-0" disabled={busy} aria-label={`Edit ${sheet.name} copy`} onClick={() => { setEdit(sheet); setEditError(""); }}>Edit copy</button></div>)}
        {edit && <form className="space-y-2 rounded-xl border border-slate-200 p-3 dark:border-slate-700" onSubmit={event => { event.preventDefault(); void saveCopy(); }}>
          <input aria-label="Reference name" className={field} maxLength={200} value={edit.name} required disabled={busy} onChange={event => setEdit({ ...edit, name: event.target.value })} />
          <textarea aria-label="Reference description" className={field} rows={3} maxLength={12000} required value={edit.description} disabled={busy} onChange={event => setEdit({ ...edit, description: event.target.value })} />
          {saving && <StudioLoading title="Saving video copy…" />}
          {editError && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{editError}</p>}
          <div className="flex flex-wrap gap-2"><button type="submit" className="studio-primary" disabled={busy || !edit.name.trim() || !edit.description.trim()}>Save copy</button><button type="button" className="studio-secondary" disabled={busy} onClick={() => setEdit(undefined)}>Cancel edit</button></div>
        </form>}
      </section>
      <div className="flex justify-end"><button type="button" className="studio-secondary" disabled={busy} onClick={close}>Done</button></div>
    </div>
  </StudioDialog>;
}
