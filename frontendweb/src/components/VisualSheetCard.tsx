"use client";

import { useEffect, useState, type DragEvent } from "react";
import Image from "next/image";
import { Copy, Download, Loader2, MapPin, Package, Pencil, Plus, Share2, Sparkles, Trash2, ZoomIn } from "lucide-react";
import ImageZoomPopUp from "./ImageZoomPopUp";
import MultipleImageViewCardPopUp from "./MultipleImageViewCardPopUp";
import { StudioDialog } from "./StudioContextDialog";
import { buildVisualSheetFile, downloadVisualSheet, visualSheetShareData, type VisualSheet } from "@/lib/visualSheetShare";

const action = "rounded-full bg-white/95 p-2 text-slate-600 shadow-sm transition hover:text-brand-600 focus-visible:outline-2 focus-visible:outline-brand-500 disabled:opacity-60 dark:bg-slate-800/95 dark:text-slate-200 dark:hover:text-brand-300";
const errorMessage = (err: unknown) => err instanceof Error ? err.message : "Could not prepare this sheet.";

type Props = { sheet: VisualSheet; onContext: () => void; onError: (message: string) => void } & (
  { mode: "personal"; onDrag: (event: DragEvent<HTMLElement>) => void; onEdit: () => void; onDelete: () => void; onAI: () => void }
  | { mode: "starter"; onAdd: () => void; importing: boolean; disabled: boolean }
);

export default function VisualSheetCard(props: Props) {
  const { sheet, onContext, onError } = props;
  const [preview, setPreview] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const SheetIcon = sheet.kind === "object" ? Package : MapPin;
  const cover = sheet.image_urls[0];

  async function download() {
    if (downloading) return;
    setDownloading(true);
    try { downloadVisualSheet(sheet, await buildVisualSheetFile(sheet, AbortSignal.timeout(20_000))); }
    catch (err) { onError(errorMessage(err)); }
    finally { setDownloading(false); }
  }

  return <article draggable={props.mode === "personal"} onDragStart={props.mode === "personal" ? props.onDrag : undefined}
    className="group flex h-full min-w-0 flex-col overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-sm transition duration-200 hover:border-brand-300 hover:shadow-xl hover:shadow-brand-950/10 motion-safe:hover:-translate-y-1 dark:border-white/10 dark:bg-surface dark:hover:border-brand-400/40">
    <div className="relative aspect-video w-full bg-slate-100 dark:bg-slate-900">
      {cover ? <button type="button" onClick={() => setPreview(true)} aria-label={`Preview ${sheet.name}`} className="absolute inset-0 cursor-zoom-in focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-brand-500">
        <Image src={cover} alt={`${sheet.name} contact sheet`} fill unoptimized draggable={false} sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw" className="object-contain p-2" />
        <span className="absolute bottom-2.5 left-2.5 inline-flex items-center gap-1 rounded-full bg-slate-950/75 px-2 py-1 text-[11px] text-white"><ZoomIn className="size-3" aria-hidden="true" />{sheet.image_urls.length} {sheet.image_urls.length === 1 ? "sheet" : "sheets"}</span>
      </button> : <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-sm text-slate-600 dark:text-slate-400">
        <SheetIcon aria-hidden="true" className="size-9 rounded-xl bg-brand-500/10 p-2 text-brand-600 dark:text-brand-300" />Text reference
      </div>}
      <div className="absolute right-2.5 top-2.5 flex flex-wrap justify-end gap-1.5">
        <button type="button" className={action} onClick={() => void download()} disabled={downloading} aria-label={`Download ${sheet.name}`} title="Download sheet with images">
          {downloading ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Download className="size-4" aria-hidden="true" />}
        </button>
        <button type="button" className={action} onClick={() => setSharing(true)} aria-label={`Share ${sheet.name}`} title="Share sheet">
          <Share2 className="size-4" aria-hidden="true" />
        </button>
        {props.mode === "personal" && <>
          <button type="button" className={action} onClick={props.onEdit} aria-label={`Edit ${sheet.name}`} title="Edit sheet"><Pencil className="size-4" aria-hidden="true" /></button>
          <button type="button" className={`${action} hover:!text-red-600 dark:hover:!text-red-400`} onClick={props.onDelete} aria-label={`Delete ${sheet.name}`} title="Delete sheet"><Trash2 className="size-4" aria-hidden="true" /></button>
        </>}
      </div>
    </div>
    <div className="flex flex-1 flex-col p-4 sm:p-5">
      <h2 title={sheet.name} className="truncate text-[15px] font-semibold text-slate-900 dark:text-slate-100">{sheet.name}</h2>
      <p className="mt-1 line-clamp-3 break-words text-[13px] leading-relaxed text-slate-600 dark:text-slate-400">{sheet.description}</p>
      <div className="mt-auto flex flex-wrap gap-2 pt-4">
        <button type="button" className="studio-secondary" onClick={onContext}><Copy className="size-4" aria-hidden="true" />Copy context</button>
        {props.mode === "starter" ? <button type="button" className="studio-primary" disabled={props.disabled} onClick={props.onAdd}>
          {props.importing ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Plus className="size-4" aria-hidden="true" />}{props.importing ? "Adding…" : "Add to library"}
        </button> : <button type="button" className="studio-secondary" onClick={props.onAI}><Sparkles className="size-4" aria-hidden="true" />Edit with AI</button>}
      </div>
    </div>
    {preview && cover && (sheet.image_urls.length > 1 ? <MultipleImageViewCardPopUp isOpen title={sheet.name} imageLabel="Contact sheet" imageUrls={sheet.image_urls} onClose={() => setPreview(false)} />
      : <ImageZoomPopUp isOpen imageUrl={cover} alt={`${sheet.name} contact sheet`} onClose={() => setPreview(false)} />)}
    {sharing && <ShareSheet sheet={sheet} close={() => setSharing(false)} />}
  </article>;
}

function ShareSheet({ sheet, close }: { sheet: VisualSheet; close: () => void }) {
  const [json, setJson] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    buildVisualSheetFile(sheet, AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)])).then(result => {
      if (!controller.signal.aborted) setJson(result);
    }).catch(err => { if (!controller.signal.aborted) setError(errorMessage(err)); });
    return () => controller.abort();
  }, [sheet]);

  const data = json ? visualSheetShareData(sheet, json) : null;
  const nativeShare = data && typeof navigator.share === "function" && navigator.canShare?.(data);
  async function share() {
    if (!data) return;
    setError("");
    try { await navigator.share(data); }
    catch (err) { if (!(err instanceof DOMException && err.name === "AbortError")) setError("Sharing was unavailable. Download the file and attach it manually."); }
  }
  return <StudioDialog title={`Share · ${sheet.name}`} close={close}>
    <p className="text-sm text-slate-600 dark:text-slate-400">Share an importable file with the description and any contact sheets. The recipient can use Import in their vgAI2 library.</p>
    {!json && !error && <p className="mt-3 text-sm" role="status">Preparing sheet…</p>}
    {error && <p className="mt-3 text-sm text-red-600" role="alert">{error}</p>}
    {json && <div className="mt-4 flex flex-wrap gap-2">
      {nativeShare && <button type="button" className="studio-primary" onClick={() => void share()}><Share2 className="size-4" aria-hidden="true" />Share file</button>}
      <button type="button" className={nativeShare ? "studio-secondary" : "studio-primary"} onClick={() => downloadVisualSheet(sheet, json)}><Download className="size-4" aria-hidden="true" />Download {nativeShare ? "JSON" : "to share"}</button>
    </div>}
  </StudioDialog>;
}
