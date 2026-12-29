"use client";

import { useId, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Image from "next/image";
import { Copy, Download, X } from "lucide-react";
import { useDialogFocus } from "@/hooks/useDialogFocus";
import { copyImagesToClipboard, downloadAsset, getFileExtension } from "@/lib/download";
import { ZipWriter } from "@/lib/zip";

export function StudioDialog({ title, close, busy = false, children }: { title: string; close: () => void; busy?: boolean; children: ReactNode }) {
  const titleId = useId();
  const ref = useDialogFocus(true, () => { if (!busy) close(); });
  return createPortal(<div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/60 p-3 sm:p-6" onClick={event => { if (!busy && event.target === event.currentTarget) close(); }}>
    <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} className="max-h-[90dvh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-700 dark:bg-surface sm:p-6">
      <header className="mb-4 flex items-start justify-between gap-3"><h2 id={titleId} className="text-xl font-semibold">{title}</h2><button type="button" disabled={busy} aria-label="Close dialog" className="rounded-lg p-1 hover:bg-slate-100 dark:hover:bg-white/10" onClick={close}><X className="size-5" /></button></header>
      {children}
    </div>
  </div>, document.body);
}

export default function StudioContextDialog({ title, text, images, close, children, libraryMode = false }: { title: string; text: string; images: { url: string; label: string }[]; close: () => void; children?: ReactNode; libraryMode?: boolean }) {
  const [notice, setNotice] = useState("");
  const [zipping, setZipping] = useState(false);
  async function downloadAll() {
    if (zipping) return;
    setZipping(true); setNotice("");
    try {
      const zip = new ZipWriter();
      zip.addFile("context.txt", new TextEncoder().encode(text));
      let total = 0;
      for (const [i, image] of images.entries()) {
        const response = await fetch(image.url, { signal: AbortSignal.timeout(20_000) });
        if (!response.ok) throw new Error("Image unavailable.");
        const bytes = await response.arrayBuffer();
        total += bytes.byteLength;
        if (total > 128 * 1024 * 1024) throw new Error("The image bundle is too large. Download images individually.");
        const label = image.label.replace(/[^a-z0-9_-]/gi, "-").slice(0, 80);
        zip.addFile(`references/${i + 1}-${label}.${getFileExtension(image.url, "png")}`, new Uint8Array(bytes));
      }
      const url = URL.createObjectURL(zip.build());
      const link = document.createElement("a"); link.href = url; link.download = "vgai2-context.zip"; link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice("Context bundle downloaded.");
    } catch (err) { setNotice(err instanceof Error ? err.message : "Could not download the context bundle."); }
    finally { setZipping(false); }
  }
  async function copy(action: () => Promise<void>, success: string) {
    try { await action(); setNotice(success); }
    catch { setNotice("Could not copy or download. Try selecting the text or opening the image directly."); }
  }
  return <StudioDialog title={title} close={close} busy={zipping}>
    {children}
    <p className="mb-3 text-sm text-slate-600 dark:text-slate-400">{libraryMode ? "Copy the text into your AI tool, then copy the images you want it to use." : "Copy the text into your AI tool, then drag, copy or download reference images separately."}</p>
    <textarea readOnly aria-label="Context to copy" value={text} rows={8} className="w-full rounded-xl border border-slate-300 bg-transparent p-3 text-sm dark:border-slate-700" />
    <div className="mt-2 flex flex-wrap gap-2"><button type="button" className="studio-primary" onClick={() => void copy(() => navigator.clipboard.writeText(text), "Context copied.")}><Copy className="size-4" />Copy context</button>
      {!libraryMode && images.length > 0 && <button type="button" className="studio-secondary" disabled={zipping} onClick={() => void downloadAll()}><Download className="size-4" />{zipping ? "Preparing download…" : "Download context and images"}</button>}
    </div>
    {images.length > 0 && <ul className="mt-4 grid gap-3 sm:grid-cols-2">{images.map(({ url, label }, i) => <li key={`${label}-${i}`} className="min-w-0 space-y-2 rounded-xl border border-slate-200 p-2 dark:border-slate-700"><a href={url} target="_blank" rel="noreferrer" className="relative block aspect-square overflow-hidden rounded-lg bg-slate-100 dark:bg-black/20"><Image src={url} alt={label} draggable fill unoptimized sizes="(max-width: 640px) 100vw, 300px" className="object-contain" /></a><p className="break-words text-sm font-medium">{label}</p><div className="flex flex-wrap gap-2"><button className="studio-secondary" type="button" onClick={() => void copy(() => copyImagesToClipboard([url]), "Image copied.")}><Copy className="size-4" />Copy image</button>{!libraryMode && <button className="studio-secondary" type="button" onClick={() => void copy(() => downloadAsset(url, `${label.replace(/[^a-z0-9_-]/gi, "-")}.${getFileExtension(url, "png")}`), "Download started.")}><Download className="size-4" />Download</button>}</div></li>)}</ul>}
    <p className="mt-2 text-sm" role="status">{notice}</p>
  </StudioDialog>;
}
