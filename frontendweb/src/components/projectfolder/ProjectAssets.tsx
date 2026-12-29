"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import Image from "next/image";
import { ArrowRight, CircleCheck, Copy, Download, FolderInput, ImageOff, Pencil, Plus, Sparkles, Star, Trash2, Upload } from "lucide-react";
import { StudioDialog } from "@/components/StudioContextDialog";
import StudioContextDialog from "@/components/StudioContextDialog";
import StudioLoading from "@/components/StudioLoading";
import { CreditCoinIcon } from "@/components/CreditCoinIcon";
import ImageZoomPopUp from "@/components/ImageZoomPopUp";
import MultipleImageViewCardPopUp from "@/components/MultipleImageViewCardPopUp";
import LibraryZipActions, { libraryCardAction } from "@/components/LibraryZipActions";
import LibraryImportButton from "@/components/LibraryImportButton";
import LibrarySearch from "@/components/LibrarySearch";
import Pagination from "@/components/Pagination";
import { useLibraryEditor } from "@/context/LibraryEditorContext";
import { useCreditBalance } from "@/context/CreditBalanceContext";
import { useProjects, type VideoFolder } from "@/context/ProjectsContext";
import { usePagination } from "@/hooks/usePagination";
import { AI_CONTEXT } from "@/lib/aiContext";
import { authFetch } from "@/lib/api";
import { IMAGE_BASE_CREDIT_COST } from "@/lib/credits";
import { buildProjectZips, downloadLibraryZip, librarySheetContext, sheetKindLabels, type LibraryKind } from "@/lib/libraryBundle";
import { assetAsSheet, assetEndpoint, assetKinds, assetTabs, getFolderAssets, imageLimits, type ProjectAsset, type StyleData } from "@/lib/projectAssets";

const panel = "rounded-2xl border border-slate-200 bg-surface p-4 dark:border-slate-800 sm:p-5";
const field = "mt-1 w-full min-h-11 rounded-xl border border-slate-300 bg-background px-3 py-2 text-sm dark:border-slate-700";
const muted = "text-sm text-slate-600 dark:text-slate-400";
const danger = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50";
const json = (body: unknown) => ({ headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const errorText = (err: unknown) => err instanceof Error ? err.message : "Something went wrong. Please try again.";

type Props = { folder: VideoFolder; assets: ProjectAsset[]; merge: (rows: ProjectAsset[]) => void; refresh: () => Promise<void> };

export function ProjectAssetOverview({ folder, assets, merge, openTab }: Props & { openTab: (kind: LibraryKind) => void }) {
  const { folders, saveFolder } = useProjects();
  const [context, setContext] = useState(folder.context);
  const [saving, setSaving] = useState(false);
  const [exportStatus, setExportStatus] = useState("");
  const [parts, setParts] = useState<File[]>([]);
  const [copying, setCopying] = useState(false);
  const [copiedAssets, setCopiedAssets] = useState<ProjectAsset[]>([]);
  const [showContext, setShowContext] = useState(false);
  const [copiedBrief, setCopiedBrief] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const projectContext = `${folder.name}\n\n${folder.context || "(No project context saved yet.)"}`;
  const brief = `${AI_CONTEXT}\n\n## Current project\n${projectContext}\n\n## Current assets (text only; get actual images and paths from the exported ZIP)\n${JSON.stringify(assets.map(asset => ({ ...assetAsSheet(asset, true), inherited_by_new_videos: asset.is_default })), null, 2)}`;
  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving || context === folder.context) return;
    setSaving(true); setError(""); setNotice("");
    try { const saved = await saveFolder({ context }, folder.id); setContext(saved.context); setNotice("Project context saved for future videos and AI chats."); }
    catch (err) { setError(errorText(err)); }
    finally { setSaving(false); }
  }
  async function copy() {
    setError(""); setNotice(""); setCopiedBrief(null);
    try { await navigator.clipboard.writeText(brief); setCopiedBrief(brief); setNotice("AI context copied. Paste it into your AI chat."); }
    catch { setShowContext(true); }
  }
  async function exportAll() {
    if (exportStatus || !assets.length) return;
    setExportStatus(`Preparing 0 of ${assets.length} assets…`); setError(""); setParts([]);
    try {
      const files = await buildProjectZips(folder.name, assets.map(asset => ({ sheet: assetAsSheet(asset, true), urls: asset.image_urls })),
        { text: projectContext, instructions: AI_CONTEXT }, count => setExportStatus(`Preparing ${count} of ${assets.length} assets…`));
      if (files.length === 1) { downloadLibraryZip(files[0]); setNotice("Asset ZIP is ready."); }
      else setParts(files);
    } catch (err) { setError(errorText(err)); }
    finally { setExportStatus(""); }
  }

  return <div className="space-y-4">
    <form onSubmit={save} className={`${panel} space-y-3`}>
      <div><h2 className="text-lg font-semibold">Project context</h2><p className={muted}>Describe the audience, story world, brand, or visual rules that should stay consistent.</p></div>
      <textarea className={field} aria-label="Project context" rows={4} maxLength={12000} value={context} onChange={e => setContext(e.target.value)} placeholder="E.g. Hindi moral stories for children, set in one recurring village." />
      <button type="submit" className="studio-primary" disabled={saving || context === folder.context}>{saving ? "Saving…" : "Save context"}</button>
    </form>
    <section className={`${panel} space-y-3`}><div><h2 className="text-lg font-semibold">Create with external AI</h2><p className={muted}>Paste the project brief into ChatGPT or Gemini. Export a ZIP when the assistant needs the actual reference images. Import the finished assets here.</p></div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="studio-primary" onClick={() => void copy()}>{copiedBrief === brief ? <><CircleCheck aria-hidden="true" className="size-4 rounded-full bg-emerald-100 text-emerald-800" />AI context copied</> : <><Copy aria-hidden="true" className="size-4" />Copy AI context</>}</button>
        <button type="button" className="studio-secondary" disabled={!assets.length || !!exportStatus} onClick={() => void exportAll()}><Download className="size-4" />{exportStatus ? "Preparing export…" : "Export asset library"}</button>
        <LibraryImportButton folderId={folder.id} onImported={merge} />
      </div>
      <p className={`flex flex-wrap items-center gap-1.5 ${muted}`}><CreditCoinIcon className="size-4 shrink-0" />2 credits per saved asset. Unchanged assets are skipped.</p>
      {exportStatus && <StudioLoading title={exportStatus} detail="We’re collecting the references for your ZIP." />}
      {!!parts.length && <div className="space-y-2"><p className={muted}>This library was split into smaller ZIPs. Download each part.</p><div className="flex flex-wrap gap-2">{parts.map((file, i) => <button key={file.name} type="button" className="studio-secondary" onClick={() => downloadLibraryZip(file)}><Download className="size-4" />Part {i + 1} of {parts.length}</button>)}</div></div>}
    </section>
    <section className={`${panel} space-y-3`}>
      <div><h2 className="text-lg font-semibold">Reuse another project’s assets</h2><p className={muted}>Copy the assets you need without linking the two projects. Copying is free.</p></div>
      <button type="button" className="studio-secondary" disabled={!folders.some(f => f.id !== folder.id)} onClick={() => { setCopiedAssets([]); setCopying(true); }}><FolderInput className="size-4" />Copy from another project</button>
      {!copying && copiedAssets.length > 0 && <>
        <CopySuccess assets={copiedAssets} folderName={folder.name} />
        <div className="flex flex-wrap gap-2">{assetKinds.filter(kind => copiedAssets.some(asset => asset.kind === kind)).map(kind => (
          <button key={kind} type="button" className="studio-secondary" onClick={() => openTab(kind)}>View {assetTabs[kind]} <ArrowRight aria-hidden="true" className="size-4" /></button>
        ))}</div>
      </>}
    </section>
    {notice && <p role="status" className={muted}>{notice}</p>}{error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
    {showContext && <StudioContextDialog title="Project AI context" text={brief} images={[]} libraryMode close={() => setShowContext(false)} />}
    {copying && <CopyAssets folder={folder} close={() => setCopying(false)} onCopied={rows => { merge(rows); setCopiedAssets(rows); }} />}
  </div>;
}

export function ProjectAssetCollection({ folder, assets, kind, merge, refresh }: Props & { kind: LibraryKind }) {
  const { requestAttach } = useLibraryEditor();
  const [query, setQuery] = useState("");
  const [form, setForm] = useState<{ asset?: ProjectAsset }>();
  const [starter, setStarter] = useState(false);
  const [deleting, setDeleting] = useState<ProjectAsset>();
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState("");
  const [deleteError, setDeleteError] = useState("");
  const rows = assets.filter(a => a.kind === kind);
  const pagination = usePagination(rows.filter(row => `${row.name} ${row.description}`.toLowerCase().includes(query.trim().toLowerCase())), 12);
  const base = assetEndpoint(folder.id);
  const singular = sheetKindLabels[kind];

  async function mark(asset: ProjectAsset) {
    setBusy(asset.id); setError("");
    try {
      const changed: ProjectAsset = await authFetch(`${base}/items/${asset.id}/default`, { method: "PUT", ...json({ value: !asset.is_default }) }).then(r => r.json());
      merge([changed]);
      if (kind === "style") await refresh();
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(undefined); }
  }
  async function remove(asset: ProjectAsset) {
    setBusy(asset.id); setDeleteError("");
    try { await authFetch(`${base}/items/${asset.id}`, { method: "DELETE" }); await refresh(); setDeleting(undefined); }
    catch (err) { setDeleteError(errorText(err)); }
    finally { setBusy(undefined); }
  }
  function saved(items: ProjectAsset[]) { merge(items); setQuery(""); pagination.setPage(1); }

  return <section className="min-w-0 space-y-4">
    <div className={`${panel} space-y-3`}><div><h2 className="text-xl font-semibold">{assetTabs[kind]}</h2><p className={muted}>{kind === "style" ? "Choose one default style for new videos. The other styles stay available when you edit a video." : "Mark the recurring assets you want new videos to include. Existing videos are not changed."}</p></div>
      <div className="flex flex-wrap gap-2"><button type="button" className="studio-primary" onClick={() => setForm({})}><Plus className="size-4" />Add {singular.toLowerCase()}</button><button type="button" className="studio-secondary" onClick={() => setStarter(true)}>Browse starters</button><LibraryImportButton folderId={folder.id} kind={kind} onImported={saved} /></div>
    </div>
    {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
    {!!rows.length && <LibrarySearch label={`Search ${assetTabs[kind].toLowerCase()}`} value={query} onChange={value => { setQuery(value); pagination.setPage(1); }} count={pagination.totalItems} />}
    {!pagination.pageItems.length ? <div className={`${panel} text-center`}><h3 className="font-semibold">{query ? "No matching assets" : `No ${assetTabs[kind].toLowerCase()} yet`}</h3><p className={`mt-1 ${muted}`}>{query ? "Try another search." : "Add one manually, copy a starter, or import the ZIP from your AI assistant."}</p></div> :
      <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 2xl:grid-cols-3">{pagination.pageItems.map(asset => <AssetCard key={asset.id} asset={asset} locking={!!busy} edit={() => setForm({ asset })} remove={() => { setDeleteError(""); setDeleting(asset); }} mark={() => void mark(asset)} onError={setError} ai={() => requestAttach({ kind, source: "library", identifier: asset.id, folderId: folder.id })} />)}</div>}
    {pagination.pageCount > 1 && <Pagination page={pagination.page} pageCount={pagination.pageCount} totalItems={pagination.totalItems} pageSize={12} onChange={pagination.setPage} itemLabel={assetTabs[kind].toLowerCase()} />}
    {form && <AssetForm folderId={folder.id} kind={kind} existing={form.asset} close={() => setForm(undefined)} saved={asset => { saved([asset]); setForm(undefined); }} />}
    {starter && <StarterPicker folderId={folder.id} kind={kind} close={() => setStarter(false)} onSaved={asset => { saved([asset]); setStarter(false); }} />}
    {deleting && <StudioDialog title={`Delete ${deleting.name}?`} close={() => setDeleting(undefined)} busy={!!busy}>
      <p className={muted}>This removes the asset from this project library. Copies in existing videos or other folders stay intact.</p>
      {deleteError && <p role="alert" className="mt-3 text-sm text-red-600">{deleteError}</p>}
      {busy && <div className="mt-3"><StudioLoading title="Deleting asset…" /></div>}
      <div className="mt-4 flex flex-wrap justify-end gap-2"><button type="button" className="studio-secondary" disabled={!!busy} onClick={() => setDeleting(undefined)}>Cancel</button><button type="button" className={danger} disabled={!!busy} onClick={() => void remove(deleting)}>{busy ? "Deleting…" : "Delete asset"}</button></div>
    </StudioDialog>}
  </section>;
}

function AssetCard({ asset, edit, remove, mark, ai, onError, locking }: { asset: ProjectAsset; edit: () => void; remove: () => void; mark: () => void; ai: () => void; onError: (s: string) => void; locking: boolean }) {
  const [zoom, setZoom] = useState(false);
  const [context, setContext] = useState(false);
  const sheet = assetAsSheet(asset);
  const cover = asset.image_urls[0];
  return <article className="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-surface dark:border-white/10">
    <div className="relative aspect-video bg-slate-100 dark:bg-slate-900">
      {cover ? <button type="button" className="absolute inset-0 cursor-zoom-in" aria-label={`Preview ${asset.name}`} onClick={() => setZoom(true)}><Image src={cover} alt={asset.name} fill sizes="(max-width: 640px) 95vw, 400px" className="object-contain p-2" unoptimized /></button> : <div className={`absolute inset-0 grid place-content-center justify-items-center gap-2 ${muted}`}><ImageOff className="size-6" />Text-only asset</div>}
      <div className="absolute right-2 top-2 flex gap-1.5">
        <LibraryZipActions sheet={sheet} images={asset.image_urls} onError={onError} />
        <button type="button" className={`${libraryCardAction} min-h-9 min-w-9`} aria-label={`Edit ${asset.name}`} title="Edit" onClick={edit}><Pencil className="mx-auto size-4" /></button>
        <button type="button" className={`${libraryCardAction} min-h-9 min-w-9 hover:!text-red-700`} aria-label={`Delete ${asset.name}`} title="Delete" onClick={remove}><Trash2 className="mx-auto size-4" /></button>
      </div>
    </div>
    <div className="flex flex-1 flex-col gap-3 p-4"><div><h3 className="break-words leading-snug font-semibold">{asset.name}</h3><p className={`mt-1 line-clamp-3 break-words ${muted}`}>{asset.description}</p></div>
      <div className="mt-auto flex flex-wrap gap-2"><button type="button" className="studio-secondary" aria-pressed={asset.is_default} disabled={locking} onClick={mark}><Star className={`size-4 ${asset.is_default ? "fill-amber-400 text-amber-600" : ""}`} />{asset.is_default ? "Default" : "Set default"}</button><button type="button" className="studio-secondary" onClick={() => setContext(true)}><Copy className="size-4" />Copy context</button><button type="button" className="studio-secondary" onClick={ai}><Sparkles className="size-4" />Edit with AI</button></div>
    </div>
    {zoom && cover && (asset.image_urls.length === 1 ? <ImageZoomPopUp isOpen imageUrl={cover} alt={asset.name} onClose={() => setZoom(false)} /> : <MultipleImageViewCardPopUp isOpen imageUrls={asset.image_urls} title={asset.name} onClose={() => setZoom(false)} />)}
    {context && <StudioContextDialog libraryMode title={`Copy context · ${asset.name}`} close={() => setContext(false)} text={librarySheetContext(sheet, asset.image_urls.length)} images={asset.image_urls.map((url, i) => ({ url, label: `${asset.name} · Image ${i + 1}` }))} />}
  </article>;
}

function AssetForm({ folderId, kind, existing, close, saved }: { folderId: string; kind: LibraryKind; existing?: ProjectAsset; close: () => void; saved: (row: ProjectAsset) => void }) {
  const [name, setName] = useState(existing?.name ?? "");
  const [description, setDescription] = useState(existing?.description ?? "");
  const [style, setStyle] = useState<StyleData>({ image_prompt: "", animation_prompt: "", image_aspect_ratio: "16:9", video_aspect_ratio: "16:9", scene_density: "medium", best_for: null, youtube_title_description_tags_prompt: null, youtube_thumbnail_image_prompt: null, ...existing?.data });
  const [files, setFiles] = useState<File[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const fileHelpId = useId();
  const [generated, setGenerated] = useState<File[]>([]);
  const [removeImages, setRemoveImages] = useState(false);
  const [layout, setLayout] = useState<"overview" | "detail">("overview");
  const [busy, setBusy] = useState<"save" | "generate">();
  const [error, setError] = useState("");
  const { balance, setBalance, refreshBalance } = useCreditBalance();
  const limit = imageLimits[kind];
  const base = assetEndpoint(folderId);
  const title = sheetKindLabels[kind].toLowerCase();
  const wordCount = (value: string) => value.trim().split(/\s+/).filter(Boolean).length;
  const characterWords = wordCount(description);
  const styleValid = !!style.image_prompt.trim() && !!style.animation_prompt.trim() && wordCount(style.image_prompt) <= 800 && wordCount(style.animation_prompt) <= 500;
  async function submit(e: FormEvent) {
    e.preventDefault(); if (busy) return;
    setBusy("save"); setError("");
    try {
      const body = new FormData();
      body.set("payload", JSON.stringify({ name, description, ...(kind === "style" ? style : {}) }));
      [...files, ...generated].forEach(file => body.append("images", file));
      if (existing) { body.set("version", existing.updated_at); body.set("replace_images", String(removeImages)); }
      saved(await authFetch(`${base}/${kind}${existing ? `/${existing.id}` : ""}`, { method: existing ? "PUT" : "POST", body }).then(r => r.json()));
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(undefined); }
  }
  async function generate() {
    if (busy) return;
    setBusy("generate"); setError("");
    try {
      const data: { image_data: string; credits_remaining: number } = await authFetch(`${base}/actions/generate/${kind}`, { method: "POST", ...json({ name, description, layout }) }).then(r => r.json());
      setBalance(data.credits_remaining);
      const blob = await fetch(data.image_data).then(r => r.blob());
      setGenerated(prev => [...prev, new File([blob], `${layout}-sheet.png`, { type: "image/png" })]); setLayout("detail");
    } catch (err) { setError(errorText(err)); void refreshBalance(); }
    finally { setBusy(undefined); }
  }
  return <StudioDialog title={`${existing ? "Edit" : "Add"} ${title}`} close={close} busy={!!busy}>
    <form className="space-y-4" onSubmit={submit}>
      <label className="block text-sm font-medium">Name<input className={field} value={name} maxLength={200} required onChange={e => setName(e.target.value)} /></label>
      <label className="block text-sm font-medium">Description<textarea className={field} value={description} rows={4} maxLength={12000} required onChange={e => setDescription(e.target.value)} />{kind === "character" && <span className={`text-xs ${characterWords > 500 ? "text-red-600" : "text-slate-500"}`}>{characterWords}/500 words</span>}</label>
      {kind === "style" && <>
        <label className="block text-sm font-medium">Image prompt<textarea className={field} required rows={4} maxLength={12000} value={style.image_prompt} onChange={e => setStyle({ ...style, image_prompt: e.target.value })} /><span className={muted}>{wordCount(style.image_prompt)}/800 words</span></label>
        <label className="block text-sm font-medium">Animation prompt<textarea className={field} required rows={4} maxLength={12000} value={style.animation_prompt} onChange={e => setStyle({ ...style, animation_prompt: e.target.value })} /><span className={muted}>{wordCount(style.animation_prompt)}/500 words</span></label>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><label className="text-sm font-medium">Aspect ratio<select className={field} value={style.image_aspect_ratio} onChange={e => setStyle({ ...style, image_aspect_ratio: e.target.value, video_aspect_ratio: e.target.value })}><option value="16:9">16:9 · Landscape</option><option value="9:16">9:16 · Vertical</option></select></label>
          <label className="text-sm font-medium">Scene density<select className={field} value={style.scene_density} onChange={e => setStyle({ ...style, scene_density: e.target.value as StyleData["scene_density"] })}><option value="small">Fewer scenes</option><option value="medium">Balanced</option><option value="high">More scenes</option></select></label></div>
        <details className="space-y-2"><summary className="cursor-pointer text-sm font-medium">Optional style details</summary>
          <label className="block text-sm">Best for<input className={field} maxLength={200} value={style.best_for ?? ""} onChange={e => setStyle({ ...style, best_for: e.target.value || null })} /></label>
          <label className="block text-sm">YouTube title, description and tags prompt<textarea className={field} rows={2} value={style.youtube_title_description_tags_prompt ?? ""} onChange={e => setStyle({ ...style, youtube_title_description_tags_prompt: e.target.value || null })} /></label>
          <label className="block text-sm">YouTube thumbnail prompt<textarea className={field} rows={2} value={style.youtube_thumbnail_image_prompt ?? ""} onChange={e => setStyle({ ...style, youtube_thumbnail_image_prompt: e.target.value || null })} /></label>
        </details>
      </>}
      <fieldset disabled={!!busy} className="space-y-2 rounded-xl border border-slate-200 p-3 dark:border-slate-700">
        <legend className="px-1 text-sm font-medium">Reference images</legend>
        <p id={fileHelpId} className={muted}>{kind === "character" ? "One character sheet is required. New AI-generated sheets use a 16:9 landscape canvas." : `Optional: up to ${limit} images.`} PNG, JPG or WebP; up to 10 MB each. {existing?.image_urls.length ? "New images replace the current images when you save." : ""}</p>
        <input ref={fileInput} type="file" hidden accept="image/png,image/jpeg,image/webp" multiple={limit > 1} onChange={e => {
          const picked = [...(e.currentTarget.files ?? [])];
          e.currentTarget.value = "";
          if (!picked.length) return;
          if (picked.length + generated.length > limit || picked.some(file => file.size > 10 * 1024 * 1024)) {
            setError(`Choose up to ${limit} images total, at most 10 MB each.`);
            return;
          }
          setError(""); setFiles(picked);
        }} />
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="studio-primary" aria-describedby={fileHelpId} onClick={() => fileInput.current?.click()}>
            <Upload aria-hidden="true" className="size-4" />{files.length ? "Change selection" : limit > 1 ? "Choose images" : "Choose image"}
          </button>
          {files.length > 0 && <button type="button" className="studio-secondary" onClick={() => { setFiles([]); setError(""); }}>Clear selection</button>}
        </div>
        <div role="status" className={muted}>
          {files.length ? <><p className="font-medium">{files.length} {files.length === 1 ? "image" : "images"} selected</p><ul className="mt-1 space-y-1 break-all">{files.map((file, index) => <li key={`${file.name}-${index}`}>{file.name}</li>)}</ul></> : "No new images selected."}
        </div>
        {kind !== "character" && !!existing?.image_urls.length && !files.length && !generated.length && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={removeImages} onChange={e => setRemoveImages(e.target.checked)} />Remove existing images</label>}
        {(kind === "object" || kind === "location") && <div className="flex flex-wrap gap-2">
          <select aria-label="Contact sheet view" className="rounded-lg border border-slate-300 bg-background px-2 text-sm dark:border-slate-700" value={layout} onChange={e => setLayout(e.target.value === "detail" ? "detail" : "overview")}><option value="overview">Overview views</option><option value="detail">Detail views</option></select>
          <button type="button" className="studio-secondary" disabled={!name.trim() || !description.trim() || files.length + generated.length >= limit || (balance !== null && balance < IMAGE_BASE_CREDIT_COST)} onClick={() => void generate()}>Generate 16:9 contact sheet <CreditCoinIcon className="size-4" />{IMAGE_BASE_CREDIT_COST} credits</button>
        </div>}
        {generated.map((file, i) => <div key={`${file.name}-${i}`} className={`flex items-center justify-between gap-2 ${muted}`}>{file.name}<button type="button" className="studio-secondary" onClick={() => setGenerated(rows => rows.filter((_, index) => i !== index))}>Remove draft</button></div>)}
      </fieldset>
      {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
      {busy === "generate" && <StudioLoading title="Generating your contact sheet…" detail="This can take a little while. The draft will appear here when it’s ready." />}
      {busy === "save" && <StudioLoading title="Saving asset…" detail="We’re saving your changes and any new images." />}
      <div className="flex flex-wrap justify-end gap-2"><button type="button" className="studio-secondary" disabled={!!busy} onClick={close}>Cancel</button><button className="studio-primary" type="submit" disabled={!!busy || !name.trim() || !description.trim() || (kind === "style" && !styleValid) || (kind === "character" && (characterWords > 500 || (!files.length && !existing?.image_urls.length)))}>{busy === "save" ? "Saving…" : "Save asset"}</button></div>
    </form>
  </StudioDialog>;
}

function StarterPicker({ folderId, kind, close, onSaved }: { folderId: string; kind: LibraryKind; close: () => void; onSaved: (asset: ProjectAsset) => void }) {
  type Starter = { slug: string; name: string; description: string; image_urls: string[] };
  const [items, setItems] = useState<Starter[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const base = `${assetEndpoint(folderId)}/starters/${kind}`;
  useEffect(() => {
    const controller = new AbortController();
    authFetch(base, { signal: controller.signal }).then(r => r.json()).then(setItems).catch(err => { if (!controller.signal.aborted) setError(errorText(err)); });
    return () => controller.abort();
  }, [base]);
  async function add(slug: string) {
    setBusy(true); setError("");
    try { onSaved(await authFetch(`${base}/${encodeURIComponent(slug)}`, { method: "POST" }).then(r => r.json())); }
    catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }
  return <StudioDialog title={`Starter ${assetTabs[kind].toLowerCase()}`} close={close} busy={busy}>
    <p className={muted}>Copy a starter into this folder for free, then make it your own.</p>
    {((!items && !error) || busy) && <div className="mt-3"><StudioLoading title={busy ? "Copying starter into this project…" : "Loading starters…"} /></div>}
    {items?.length === 0 && <p className={`mt-3 ${muted}`}>No starters are published for this type yet.</p>}
    {error && <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-300">{error}</p>}
    <div className="mt-3 grid gap-3 sm:grid-cols-2">{items?.map(item => <article key={item.slug} className={`${panel} space-y-2`}>
      {item.image_urls[0] && <div className="relative aspect-video"><Image fill unoptimized src={item.image_urls[0]} alt={item.name} sizes="260px" className="rounded-lg object-contain" /></div>}
      <h3 className="font-semibold break-words">{item.name}</h3><p className={`line-clamp-3 ${muted}`}>{item.description}</p>
      <button type="button" disabled={busy} className="studio-secondary" onClick={() => void add(item.slug)}><Plus className="size-4" />Add to project</button>
    </article>)}</div>
  </StudioDialog>;
}

function CopySuccess({ assets, folderName }: { assets: ProjectAsset[]; folderName: string }) {
  return <div role="status" className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-100">
    <CircleCheck aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
    <div className="min-w-0 break-words">
      <p className="font-semibold">{assets.length === 1 ? `Copied ${assets[0].name}` : `Copied ${assets.length} assets`}</p>
      <p>{assets.length === 1 ? "It’s" : "They’re"} now in <strong>{folderName}</strong>’s Asset Library.</p>
    </div>
  </div>;
}

function CopyAssets({ folder, close, onCopied }: { folder: VideoFolder; close: () => void; onCopied: (rows: ProjectAsset[]) => void }) {
  const { folders } = useProjects();
  const [source, setSource] = useState("");
  const [result, setResult] = useState<{ source: string; rows: ProjectAsset[] }>();
  const [selected, setSelected] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState<ProjectAsset[]>([]);
  const ready = result?.source === source;
  const shown = (ready ? result?.rows ?? [] : []).filter(asset => `${asset.name} ${assetTabs[asset.kind]}`.toLowerCase().includes(query.trim().toLowerCase()));
  useEffect(() => {
    if (!source) return;
    const controller = new AbortController();
    getFolderAssets(source, undefined, controller.signal).then(rows => { if (!controller.signal.aborted) setResult({ source, rows }); }).catch(err => { if (!controller.signal.aborted) setError(errorText(err)); });
    return () => controller.abort();
  }, [source]);
  async function copy() {
    setBusy(true); setError(""); setCopied([]);
    try {
      const response: { saved: ProjectAsset[]; failed: string[] } = await authFetch(`${assetEndpoint(folder.id)}/actions/copy`, { method: "POST", ...json({ source_folder_id: source, asset_ids: selected }) }).then(r => r.json());
      if (response.saved.length) {
        onCopied(response.saved);
        setCopied(response.saved);
        setSelected([]);
      }
      if (response.failed.length) setError(`${response.saved.length ? "Could not copy" : "No assets were copied"}: ${response.failed.join(", ")}.`);
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }
  return <StudioDialog title="Copy from another project" close={close} busy={busy}><div className="space-y-3">
    <label className="block text-sm font-medium">Source folder<select className={field} disabled={busy} value={source} onChange={e => { setSource(e.target.value); setSelected([]); setError(""); setQuery(""); setCopied([]); }}><option value="">Choose a project folder</option>{folders.filter(f => f.id !== folder.id).map(f => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
    {source && !ready && !error && <StudioLoading title="Loading assets from this project…" />}
    {ready && <><input className={field} aria-label="Search assets to copy" placeholder="Search assets to copy" value={query} onChange={e => setQuery(e.target.value)} />
      {!shown.length && <p className={muted}>No matching assets.</p>}
      <ul className="max-h-60 divide-y divide-slate-200 overflow-y-auto dark:divide-slate-700">{shown.map(row => <li key={row.id}><label className="flex min-h-10 items-center gap-2 py-2 text-sm"><input type="checkbox" checked={selected.includes(row.id)} disabled={busy || (selected.length >= 40 && !selected.includes(row.id))} onChange={e => setSelected(prev => e.target.checked ? [...prev, row.id] : prev.filter(id => id !== row.id))} /><span className="min-w-0 break-words">{row.name} · <span className={muted}>{sheetKindLabels[row.kind]}</span></span></label></li>)}</ul>
    </>}
    {busy && <StudioLoading title={`Copying ${selected.length} ${selected.length === 1 ? "asset" : "assets"}…`} detail="We’re making independent copies of the selected assets and their images." />}
    {copied.length > 0 && <CopySuccess assets={copied} folderName={folder.name} />}
    {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
    <div className="flex flex-wrap justify-end gap-2">
      <button type="button" className={copied.length && !selected.length ? "studio-primary" : "studio-secondary"} disabled={busy} onClick={close}>{copied.length ? "Done" : "Close"}</button>
      {(!copied.length || selected.length > 0) && <button type="button" className="studio-primary" disabled={busy || !ready || !selected.length} onClick={() => void copy()}>{busy ? "Copying…" : `Copy selected (${selected.length}/40)`}</button>}
    </div>
  </div></StudioDialog>;
}
