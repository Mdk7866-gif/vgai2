"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { Check, Copy, ImageOff, Pencil } from "lucide-react";
import { StudioDialog } from "@/components/StudioContextDialog";
import StudioLoading from "@/components/StudioLoading";
import { authFetch } from "@/lib/api";
import { assetTabs, getFolderAssets, type ProjectAsset } from "@/lib/projectAssets";
import type { VisualKind, VisualSheet } from "@/types/visualSheet";
import VideoGalleryEditor from "./VideoGalleryEditor";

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
  const [savedCopy, setSavedCopy] = useState("");
  const busy = !!progress;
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
        } catch (err) { failures.push(`${asset.name}: ${errorText(err)}`); retry.push(asset.id); }
        setProgress({ done: index + 1, total: requested.length });
      }
    } finally { setSelected(retry); setCopied(names); setCopyFailures(failures); setProgress(undefined); }
  }

  if (edit) return <VideoGalleryEditor projectId={projectId} sheet={edit} close={() => setEdit(undefined)} onSaved={sheet => { onSheet(sheet); setEdit(undefined); setSavedCopy(sheet.name); }} />;

  return <StudioDialog title={`Video ${label}`} close={close} busy={busy}>
    <div className="space-y-4">
      <p className={muted}>Preview and edit this video’s copies without changing the project originals. Use <strong>+</strong> on a Scene Card to attach one to a shot.</p>
      <section className="space-y-3" aria-label="In this video">
        <h3 className="font-semibold">In this video ({current.length})</h3>
        {savedCopy && <p role="status" className="flex items-center gap-2 text-sm text-emerald-800 dark:text-emerald-200"><Check aria-hidden="true" className="size-4 shrink-0" />Saved video copy: {savedCopy}.</p>}
        {!current.length && <p className={muted}>None yet. Select {label} from the project below.</p>}
        <ul className="grid gap-3 sm:grid-cols-2">{current.map(sheet => <li key={sheet.id} className="min-w-0 space-y-2 rounded-xl border border-slate-200 p-3 dark:border-slate-700">
          {sheet.image_urls.length ? <div className={`grid gap-1 ${sheet.image_urls.length === 1 ? "grid-cols-1" : "grid-cols-2"}`}>
            {sheet.image_urls.map((url, index) => <a key={index} href={url} target="_blank" rel="noreferrer" className="relative block aspect-video overflow-hidden rounded bg-slate-100 dark:bg-slate-900"><Image src={url} alt={`${sheet.name} · image ${index + 1}`} fill unoptimized sizes="(max-width: 640px) 75vw, 280px" className="object-contain" /></a>)}
          </div> : <p className={`flex items-center gap-2 rounded bg-slate-100 p-3 dark:bg-slate-900 ${muted}`}><ImageOff aria-hidden="true" className="size-4" />No images</p>}
          <h4 className="break-words font-semibold">{sheet.name}</h4>
          <p className={`line-clamp-2 break-words ${muted}`}>{sheet.description}</p>
          <button type="button" className="studio-secondary" disabled={busy} aria-label={`Edit ${sheet.name} copy`} onClick={() => { setEdit(sheet); setSavedCopy(""); }}><Pencil aria-hidden="true" className="size-4" />Edit copy</button>
        </li>)}</ul>
      </section>
      <section className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-700" aria-label={`Choose ${label}`}>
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
                {asset.image_urls[0] && <span className="relative size-12 shrink-0 overflow-hidden rounded"><Image src={asset.image_urls[0]} alt="" fill unoptimized sizes="48px" className="object-contain" /></span>}
                <span className="min-w-0 flex-1 break-words font-medium">{asset.name}<span aria-hidden="true" className={`block ${muted}`}>{asset.image_urls.length ? `${asset.image_urls.length} ${asset.image_urls.length === 1 ? "image" : "images"}` : "Text only"}</span></span>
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
      <div className="flex justify-end"><button type="button" className="studio-secondary" disabled={busy} onClick={close}>Done</button></div>
    </div>
  </StudioDialog>;
}
