"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Image from "next/image";
import { Download, FileDown, Library, LogIn, MapPin, Package, Plus, Sparkles } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useCreditBalance } from "@/context/CreditBalanceContext";
import { useLibraryEditor } from "@/context/LibraryEditorContext";
import { authFetch } from "@/lib/api";
import { IMAGE_BASE_CREDIT_COST } from "@/lib/credits";
import { usePagination } from "@/hooks/usePagination";
import { asPortable, parseVisualSheetFile, VISUAL_SHEET_IMPORT_LIMIT, type SheetText, type VisualKind, type VisualSheet } from "@/lib/visualSheetShare";
import CardGridSkeleton from "./CardGridSkeleton";
import LibrarySearch from "./LibrarySearch";
import { LIBRARY_CARD_GRID } from "./LibraryWorkspace";
import Pagination from "./Pagination";
import StudioContextDialog, { StudioDialog } from "./StudioContextDialog";
import VisualSheetCard from "./VisualSheetCard";

export type { VisualSheet } from "@/lib/visualSheetShare";
const PAGE_SIZE = 12;
type EditorDraft = { text: SheetText; existing?: VisualSheet; imported?: boolean; importedImages?: File[] };
const input = "w-full rounded-xl border border-slate-300 bg-transparent px-3 py-2 dark:border-slate-700";
const muted = "text-sm text-slate-600 dark:text-slate-400";

export default function VisualSheetLibrary({ kind }: { kind: VisualKind }) {
  const { user, requireAuth, loading: authLoading } = useAuth();
  const { requestAttach, setPanel, subscribeSaved } = useLibraryEditor();
  const userId = user?.id;
  const [result, setResult] = useState<{ owner: string; rows: VisualSheet[]; error?: string } | null>(null);
  const [starters, setStarters] = useState<VisualSheet[] | null>(null);
  const [tab, setTab] = useState<"mine" | "starter">("mine");
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [editor, setEditor] = useState<EditorDraft | null>(null);
  const [context, setContext] = useState<VisualSheet | null>(null);
  const [deleting, setDeleting] = useState<VisualSheet | null>(null);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState<string | null>(null);
  const [readingFile, setReadingFile] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const rows = result?.owner === userId ? result?.rows ?? [] : [];
  const base = `/visual-sheets/${kind}`;
  const title = kind === "object" ? "Objects" : "Locations";
  const label = kind === "object" ? "Object" : "Location";
  const SheetIcon = kind === "object" ? Package : MapPin;
  const search = query.trim().toLowerCase();
  const shown = (tab === "mine" ? rows : starters ?? []).filter(r => `${r.name} ${r.description}`.toLowerCase().includes(search));
  const { page, pageCount, pageItems, setPage, totalItems } = usePagination(shown, PAGE_SIZE);
  const loading = tab === "mine" ? authLoading || (!!userId && result?.owner !== userId) : !starters && !error;

  function switchTab(next: "mine" | "starter") {
    setTab(next); setPage(1); setQuery(""); setError("");
  }
  useEffect(() => subscribeSaved(({ kind: savedKind, item }) => {
    if (savedKind !== kind || !userId) return;
    const row = item as VisualSheet;
    setResult(previous => ({ owner: userId, rows: [row, ...(previous?.owner === userId ? previous.rows : []).filter(r => r.id !== row.id)] }));
  }), [kind, subscribeSaved, userId]);
  useEffect(() => {
    if (!userId) return;
    let active = true;
    authFetch(base).then(r => r.json()).then(rows => { if (active) setResult({ owner: userId, rows }); }).catch(err => { if (active) setResult({ owner: userId, rows: [], error: err.message }); });
    return () => { active = false; };
  }, [base, userId]);
  useEffect(() => {
    if (tab !== "starter") return;
    let active = true;
    authFetch(`${base}/starters`).then(r => r.json()).then(rows => { if (active) setStarters(rows); }).catch(err => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [base, tab]);
  function upsert(row: VisualSheet) {
    if (!userId) return;
    setResult(previous => ({ owner: userId, rows: [row, ...(previous?.owner === userId ? previous.rows : []).filter(item => item.id !== row.id)] }));
    switchTab("mine");
  }
  async function readImport(f: File) {
    if (readingFile) return;
    setReadingFile(true); setError("");
    try {
      if (f.size > VISUAL_SHEET_IMPORT_LIMIT) throw new Error("Choose a sheet file smaller than 28 MB.");
      const { text, images } = parseVisualSheetFile(kind, await f.text());
      const existing = rows.find(r => r.name.trim().toLowerCase() === text.name.toLowerCase());
      setEditor({ text, existing, imported: true, importedImages: images });
    } catch (err) { setError(err instanceof Error ? err.message : "Could not read the file."); }
    finally { setReadingFile(false); }
  }
  async function addStarter(sheet: VisualSheet) {
    if (!requireAuth() || adding) return;
    setAdding(sheet.id); setError("");
    try { upsert(await authFetch(`${base}/starters/${encodeURIComponent(sheet.slug ?? "")}`, { method: "POST" }).then(r => r.json())); }
    catch (err) { setError(err instanceof Error ? err.message : "Could not import starter."); }
    finally { setAdding(null); }
  }
  async function remove() {
    if (!deleting || busy || !userId) return;
    const id = deleting.id;
    setBusy(true); setError("");
    try {
      await authFetch(`${base}/items/${id}`, { method: "DELETE" });
      setResult(previous => ({ owner: userId, rows: (previous?.owner === userId ? previous.rows : []).filter(item => item.id !== id) }));
      setDeleting(null);
    } catch (err) { setError(err instanceof Error ? err.message : "Could not remove sheet."); }
    finally { setBusy(false); }
  }
  return <section className="space-y-5 pb-8">
    <header className="flex flex-col items-start gap-6 rounded-3xl border border-brand-200/60 bg-gradient-to-br from-white via-brand-50/70 to-cyan-50/60 p-6 shadow-sm lg:p-8 dark:border-white/10 dark:from-surface dark:via-surface dark:to-slate-900">
      <div><p className="eyebrow mb-3">{kind === "object" ? "Your recurring props" : "Your recurring settings"}</p>
        <h1 className="text-3xl font-bold tracking-tight text-slate-900 md:text-4xl dark:text-white">{label} Library</h1>
        <p className={`mt-2 max-w-xl leading-relaxed ${muted}`}>{kind === "object" ? "Keep products and recurring props recognizable across scenes." : "Keep the same layout and landmarks when the camera angle changes."}</p>
      </div>
      <div className="flex w-full flex-wrap gap-3">
        <button type="button" className="studio-primary" disabled={authLoading} onClick={() => { if (requireAuth()) setEditor({ text: { name: "", description: "" } }); }}><Plus className="size-5" aria-hidden="true" />Add {label}</button>
        <button type="button" className="studio-secondary" aria-pressed={tab === "starter"} onClick={() => switchTab(tab === "starter" ? "mine" : "starter")}><Library className="size-5" aria-hidden="true" />{tab === "starter" ? `My ${title}` : `Starter ${title}`}</button>
        <button type="button" className="studio-secondary" disabled={authLoading || readingFile || (!!userId && result?.owner !== userId)} onClick={() => { if (requireAuth()) file.current?.click(); }}><FileDown className="size-5" aria-hidden="true" />{readingFile ? "Reading file…" : "Import"}</button>
        <input ref={file} type="file" hidden accept=".json,.txt,application/json,text/plain" onChange={e => { const selected = e.target.files?.[0]; e.target.value = ""; if (selected) void readImport(selected); }} />
      </div>
    </header>
    {tab === "starter" && <h2 className="text-lg font-semibold">Starter {title}</h2>}
    {!deleting && (error || (tab === "mine" && result?.owner === userId && result?.error)) && <p className="text-sm text-red-600" role="alert">{error || result?.error}</p>}
    {loading ? <div aria-busy="true" aria-label={`Loading ${title.toLowerCase()}`}><CardGridSkeleton variant="media" gridClassName={LIBRARY_CARD_GRID} /></div> : <>
      {(tab === "mine" ? rows.length : starters?.length) ? <LibrarySearch value={query} onChange={value => { setQuery(value); setPage(1); }} label={`Search ${tab === "starter" ? "starter " : ""}${title.toLowerCase()}`} count={totalItems} /> : null}
      {shown.length === 0 ? <div className="flex flex-col items-center gap-3 rounded-2xl border border-slate-200 bg-white py-14 text-center dark:border-border dark:bg-surface">
        <SheetIcon className="size-11 rounded-xl bg-brand-500/10 p-2.5 text-brand-600 dark:text-brand-300" aria-hidden="true" />
        <h2 className="text-lg font-semibold">{search ? "No matching sheets" : tab === "starter" ? "No starter sheets available" : !userId ? `Sign in to view your ${title.toLowerCase()}` : `No ${title.toLowerCase()} yet`}</h2>
        {tab === "mine" && !search && (userId ? <p className={muted}>Create a sheet or start with one from the starter library.</p> : <button type="button" className="studio-secondary" onClick={() => requireAuth()}><LogIn className="size-4" aria-hidden="true" />Sign in</button>)}
      </div> : <>
        <div className={LIBRARY_CARD_GRID}>{pageItems.map(sheet => {
          const common = { sheet, onContext: () => setContext(sheet), onError: setError };
          return tab === "starter" ? <VisualSheetCard key={sheet.id} {...common} mode="starter" importing={adding === sheet.id} disabled={!!adding} onAdd={() => void addStarter(sheet)} /> : <VisualSheetCard key={sheet.id} {...common} mode="personal"
            onEdit={() => setEditor({ text: sheet, existing: sheet })} onDelete={() => { setError(""); setDeleting(sheet); }}
            onAI={() => requestAttach({ kind, source: "library", identifier: sheet.id })}
            onDrag={event => {
              event.dataTransfer.setData("application/x-vgai-library-item", JSON.stringify({ kind, identifier: sheet.id }));
              event.dataTransfer.effectAllowed = "copy";
              if (window.matchMedia("(min-width: 64rem)").matches) setPanel("editor");
            }} />;
        })}</div>
        <Pagination page={page} pageCount={pageCount} totalItems={totalItems} pageSize={PAGE_SIZE} itemLabel={title.toLowerCase()} onChange={setPage} />
      </>}
    </>}
    {editor && <SheetEditor kind={kind} base={base} initial={editor} close={() => setEditor(null)} onSaved={row => { upsert(row); setEditor(null); }} />}
    {context && <StudioContextDialog title={`Copy context · ${context.name}`} close={() => setContext(null)} images={context.image_urls.map((url, i) => ({ url, label: `${context.name} · Sheet ${i + 1}` }))} text={`Update the following vgAI2 ${kind} reference. Follow my requested changes, preserve unchanged details, and return only valid JSON with exactly the shown keys. Do not generate or change image URLs in the JSON; images are handled separately.\n\n${JSON.stringify(asPortable(kind, context), null, 2)}`} />}
    {deleting && <StudioDialog busy={busy} title={`Delete ${deleting.name}?`} close={() => setDeleting(null)}><p className={muted}>This removes the library original, not independent copies already saved in videos.</p>{error && <p role="alert" className="mt-2 text-sm text-red-600">{error}</p>}<div className="mt-4 flex gap-2"><button className="studio-secondary" disabled={busy} onClick={() => setDeleting(null)}>Cancel</button><button className="studio-primary" disabled={busy} onClick={() => void remove()}>{busy ? "Deleting…" : "Delete sheet"}</button></div></StudioDialog>}
  </section>;
}

function SheetEditor({ kind, base, initial, close, onSaved }: { kind: VisualKind; base: string; initial: EditorDraft; close: () => void; onSaved: (row: VisualSheet) => void }) {
  const { balance, setBalance, refreshBalance } = useCreditBalance();
  const [name, setName] = useState(initial.text.name);
  const [description, setDescription] = useState(initial.text.description);
  const [update, setUpdate] = useState(!!initial.existing);
  const [files, setFiles] = useState<File[]>([]);
  const [generated, setGenerated] = useState<string[]>([]);
  const [mode, setMode] = useState<"overview" | "detail">("overview");
  const [busy, setBusy] = useState<"save" | "generate" | null>(null);
  const [error, setError] = useState("");
  const [removeImages, setRemoveImages] = useState(false);
  const [replaceWithImport, setReplaceWithImport] = useState(false);
  const imported = initial.importedImages ?? [];
  const useImported = imported.length > 0 && !files.length && !generated.length && (!update || replaceWithImport);
  const valid = name.trim() && description.trim();
  async function generate() {
    if (!valid || busy || files.length + generated.length >= 2) return;
    setBusy("generate"); setError("");
    try {
      const response = await authFetch(`${base}/generate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, description, layout: mode }) }).then(r => r.json());
      setBalance(response.credits_remaining);
      setGenerated(prev => [...prev, response.image_data]);
      setMode("detail");
    } catch (err) { setError(err instanceof Error ? err.message : "Generation failed."); void refreshBalance(); }
    finally { setBusy(null); }
  }
  async function save(event: FormEvent) {
    event.preventDefault(); if (!valid || busy) return;
    setBusy("save"); setError("");
    try {
      const form = new FormData(); form.set("name", name); form.set("description", description);
      for (const image of useImported ? imported : files) form.append("images", image);
      for (const [i, data] of generated.entries()) form.append("images", await fetch(data).then(r => r.blob()), `contact-sheet-${i + 1}.png`);
      const id = update ? initial.existing?.id : undefined;
      if (id && removeImages) form.set("replace_images", "true");
      onSaved(await authFetch(id ? `${base}/items/${id}` : base, { method: id ? "PUT" : "POST", body: form }).then(r => r.json()));
    } catch (err) { setError(err instanceof Error ? err.message : "Could not save sheet."); }
    finally { setBusy(null); }
  }
  const downloadJson = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(asPortable(kind, { name, description }), null, 2)], { type: "application/json" }));
    const link = document.createElement("a"); link.href = url; link.download = `vgai2-${kind}.json`; link.click(); URL.revokeObjectURL(url);
  };
  return <StudioDialog title={initial.imported ? "Review imported sheet" : initial.existing ? `Edit ${kind}` : `Add ${kind}`} close={close} busy={!!busy}>
    <form className="space-y-4" onSubmit={save}>
      {initial.imported && initial.existing && <label className="block text-sm">Import mode<select className={input} value={update ? "update" : "new"} onChange={e => setUpdate(e.target.value === "update")}><option value="update">Update {initial.existing.name}</option><option value="new">Create new (choose a unique name)</option></select></label>}
      <label className="block space-y-1 text-sm">Name<input className={input} value={name} onChange={e => setName(e.target.value)} maxLength={200} required /></label>
      <label className="block space-y-1 text-sm">Description<textarea className={input} rows={5} value={description} maxLength={12000} onChange={e => setDescription(e.target.value)} required /></label>
      <fieldset className="space-y-2 rounded-xl border border-slate-300 p-3 dark:border-slate-700"><legend className="px-1 font-medium">Reference contact sheets</legend><p className={muted}>Add up to two images. Each can show four views in one 2×2 grid. {update ? "New uploads or renders replace the existing images; text-only edits preserve them." : "Images are optional."}</p>
        <input type="file" multiple accept="image/png,image/jpeg,image/webp" aria-label="Upload reference sheets" disabled={!!busy} onChange={e => { const selected = Array.from(e.target.files ?? []); if (selected.length + generated.length > 2) { e.target.value = ""; setFiles([]); setError("Choose at most two images in total."); return; } setFiles(selected); }} className="block max-w-full text-sm" />
        {imported.length > 0 && !files.length && !generated.length && (update ? <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={replaceWithImport} onChange={e => { setReplaceWithImport(e.target.checked); setRemoveImages(false); }} />Replace existing images with {imported.length} imported {imported.length === 1 ? "sheet" : "sheets"}</label> : <p className={muted}>{imported.length} {imported.length === 1 ? "sheet is" : "sheets are"} included in the import.</p>)}
        {update && !useImported && !files.length && !generated.length && (initial.existing?.image_urls.length ?? 0) > 0 && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={removeImages} onChange={e => setRemoveImages(e.target.checked)} />Remove existing images</label>}
        <div className="flex flex-wrap gap-2"><select className="rounded-lg border border-slate-300 bg-transparent px-2 text-sm dark:border-slate-700" aria-label="Contact sheet views" value={mode} onChange={e => setMode(e.target.value === "detail" ? "detail" : "overview")}><option value="overview">Overview views</option><option value="detail">Detail views</option></select><button type="button" className="studio-secondary" disabled={!!busy || !valid || files.length + generated.length >= 2 || (balance !== null && balance < IMAGE_BASE_CREDIT_COST)} onClick={() => void generate()}><Sparkles className="size-4" />{busy === "generate" ? "Generating…" : `Generate 2×2 sheet · ${IMAGE_BASE_CREDIT_COST} credits`}</button></div>
        {generated.length > 0 && <div className="grid grid-cols-2 gap-3">{generated.map((src, i) => <div key={i}><div className="relative aspect-square"><Image src={src} alt={`Generated contact sheet ${i + 1}`} fill unoptimized className="object-contain" /></div><button type="button" className="studio-secondary mt-1" disabled={!!busy} onClick={() => setGenerated(prev => prev.filter((_, j) => i !== j))}>Remove draft {i + 1}</button></div>)}</div>}
      </fieldset>
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
      <div className="flex flex-wrap gap-2"><button className="studio-primary" disabled={!!busy || !valid}>{busy === "save" ? "Saving…" : "Save sheet"}</button><button className="studio-secondary" type="button" disabled={!valid || !!busy} onClick={downloadJson}><Download className="size-4" />Export text JSON</button></div>
    </form>
  </StudioDialog>;
}
