"use client";

import { useState } from "react";
import { Download, Loader2, Share2 } from "lucide-react";
import { StudioDialog } from "./StudioContextDialog";
import StudioLoading from "./StudioLoading";
import { buildLibraryZip, downloadLibraryZip, type BundleSheet } from "@/lib/libraryBundle";

export const libraryCardAction = "rounded-full bg-white/95 p-2 text-slate-600 shadow-sm transition hover:text-brand-600 focus-visible:outline-2 focus-visible:outline-brand-500 disabled:opacity-60 dark:bg-slate-800/95 dark:text-slate-200 dark:hover:text-brand-300";

export default function LibraryZipActions({ sheet, images, onError }: { sheet: BundleSheet; images: readonly string[]; onError: (message: string) => void }) {
  const [busy, setBusy] = useState<"download" | "share">();
  const [shareOpen, setShareOpen] = useState(false);
  const [file, setFile] = useState<File>();
  const [error, setError] = useState("");
  async function prepare(mode: "download" | "share") {
    if (busy) return;
    setBusy(mode); setError("");
    if (mode === "share") { setShareOpen(true); setFile(undefined); }
    try {
      const zip = await buildLibraryZip(sheet, images);
      if (mode === "share") setFile(zip);
      else downloadLibraryZip(zip);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not prepare this ZIP.";
      if (mode === "share") setError(message);
      else onError(message);
    } finally { setBusy(undefined); }
  }
  const data = file ? { files: [file], title: `${sheet.name} — vgAI2` } : undefined;
  const canShare = !!data && typeof navigator.share === "function" && navigator.canShare?.(data);
  return <>
    <button type="button" className={libraryCardAction} aria-label={`Download ${sheet.name}`} title="Download ZIP" disabled={!!busy} onClick={e => { e.stopPropagation(); void prepare("download"); }}>{busy === "download" ? <Loader2 className="size-4 motion-safe:animate-spin" /> : <Download className="size-4" />}</button>
    {busy === "download" && <span role="status" className="sr-only">Preparing ZIP for {sheet.name}…</span>}
    <button type="button" className={libraryCardAction} aria-label={`Share ${sheet.name}`} title="Share ZIP" disabled={!!busy} onClick={e => { e.stopPropagation(); void prepare("share"); }}><Share2 className="size-4" /></button>
    {shareOpen && <StudioDialog title={`Share · ${sheet.name}`} close={() => setShareOpen(false)} busy={busy === "share"}>
      <p className="text-sm">Share an importable ZIP with the sheet text and any reference images.</p>
      {busy === "share" && <div className="mt-3"><StudioLoading title="Preparing ZIP…" detail="The file will be ready to download or share when its images are collected." /></div>}
      {error && <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-300">{error}</p>}
      {file && <div className="mt-4 flex flex-wrap gap-2">
        {canShare && <button type="button" className="studio-primary" onClick={async () => {
          try { await navigator.share(data); }
          catch (err) { if (!(err instanceof DOMException && err.name === "AbortError")) setError("Could not share this ZIP directly. Download it and attach it manually."); }
        }}><Share2 className="size-4" />Share ZIP</button>}
        <button type="button" className={canShare ? "studio-secondary" : "studio-primary"} onClick={() => downloadLibraryZip(file)}><Download className="size-4" />{canShare ? "Download ZIP" : "Download ZIP to share"}</button>
      </div>}
    </StudioDialog>}
  </>;
}
