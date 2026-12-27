"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Folder, Plus, Settings, Trash2 } from "lucide-react";
import { StudioDialog } from "@/components/StudioContextDialog";
import { useAuth } from "@/context/AuthContext";
import { useLibraryEditor } from "@/context/LibraryEditorContext";
import { useProjects, type VideoFolder } from "@/context/ProjectsContext";
import { ApiRequestError, authFetch } from "@/lib/api";
import FolderContextTools from "./FolderContextTools";

const input = "w-full rounded-xl border border-slate-300 bg-transparent px-3 py-2 dark:border-slate-700";
const panel = "rounded-2xl border border-slate-200 bg-surface p-5 dark:border-slate-800";
const muted = "text-sm text-slate-600 dark:text-slate-400";
const initial = { name: "", context: "", character_ids: null, style_id: null, use_default_style: true };
type Choice = { id: string; name: string };

export default function VideoFolders({ folderId }: { folderId?: string }) {
  const { user, loading: authLoading, requireAuth } = useAuth();
  const { folders, projects, loading, saveFolder, scriptToImport, stageScript } = useProjects();
  const router = useRouter();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<VideoFolder | null>(null);
  const folder = folders.find(f => f.id === folderId);

  async function create(event: FormEvent) {
    event.preventDefault();
    if (busy || !name.trim() || !requireAuth()) return;
    setBusy(true); setError("");
    try {
      const saved = await saveFolder({ ...initial, name: name.trim() });
      router.push(`/folders/${saved.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create folder.");
    } finally { setBusy(false); }
  }

  if (authLoading || (user && loading)) return <p role="status" className={muted}>Loading project folders…</p>;
  if (!user) return <div className={panel}><h1 className="text-xl font-semibold">Project folders</h1><p className={`my-3 ${muted}`}>Sign in to group videos by channel, series, or client.</p><button className="studio-primary" onClick={() => requireAuth()}>Sign in</button></div>;
  if (folderId && !folder) return <div className={panel}><p>Folder not found.</p><Link className="studio-secondary mt-3" href="/folders">See all folders</Link></div>;
  const deleteDialog = deleteTarget && <DeleteFolderDialog folder={deleteTarget} close={() => setDeleteTarget(null)} onDeleted={() => {
    setDeleteTarget(null);
    if (folderId === deleteTarget.id) router.replace("/folders");
  }} />;
  if (folder) return <><FolderDetail key={folder.id} folder={folder} onDelete={() => setDeleteTarget(folder)} />{deleteDialog}</>;

  return <section className="mx-auto max-w-4xl space-y-6">
    <header><p className="eyebrow">Your studio</p><h1 className="mt-2 text-3xl font-semibold">Project folders</h1><p className={`mt-2 ${muted}`}>Keep each channel, series, or client in its own folder. Create videos from inside a folder.</p></header>
    {scriptToImport && <div className={panel}><p>Choose a folder for <strong>{scriptToImport.name}</strong>.</p><button className="studio-secondary mt-2" onClick={() => stageScript(null)}>Cancel script import</button></div>}
    <form className={`${panel} flex flex-wrap items-end gap-3`} onSubmit={create}>
      <label className="min-w-48 flex-1 space-y-1 text-sm font-medium">Folder name<input className={input} maxLength={120} value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Product demos" required /></label>
      <button className="studio-primary" disabled={busy || !name.trim()}><Plus className="size-4" />{busy ? "Creating…" : "Create folder"}</button>
      {error && <p role="alert" className="w-full text-sm text-red-600">{error}</p>}
    </form>
    <div className="grid gap-3 sm:grid-cols-2">
      {folders.map(f => <div key={f.id} className={`${panel} flex min-w-0 items-center gap-3 hover:border-brand-400`}>
        <Link className="flex min-w-0 flex-1 items-center gap-3" href={`/folders/${f.id}`}><Folder className="size-5 shrink-0 text-brand-500" /><div className="min-w-0"><h2 className="truncate font-semibold">{f.name}</h2><p className={muted}>{projects.filter(p => p.folder_id === f.id && !p.is_hidden).length} visible videos</p></div></Link>
        <button type="button" className="shrink-0 rounded-lg p-2 text-slate-500 hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-500/15 dark:hover:text-red-300" aria-label={`Delete folder ${f.name}`} title="Delete folder" onClick={() => setDeleteTarget(f)}><Trash2 className="size-4" aria-hidden="true" /></button>
      </div>)}
    </div>
    {deleteDialog}
  </section>;
}

function FolderDetail({ folder, onDelete }: { folder: VideoFolder; onDelete: () => void }) {
  const { projects, createProject, stageScript, scriptToImport, setProjectHidden } = useProjects();
  const { requestFolder } = useLibraryEditor();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [settings, setSettings] = useState(false);
  const [showHidden, setShowHidden] = useState(false);
  const [videoName, setVideoName] = useState("");
  const [error, setError] = useState("");
  const videos = projects.filter(p => p.folder_id === folder.id);
  const used = new Set(videos.map(v => v.name.toLowerCase()));
  let n = videos.length + 1;
  while (used.has(`video_${n}`)) n++;
  const suggested = scriptToImport?.name ?? `video_${n}`;
  async function create(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError("");
    try {
      const created = await createProject(folder.id, (videoName.trim() || suggested).slice(0, 200), scriptToImport?.script);
      stageScript(null);
      router.push(`/project_folder/${created.id}`);
    } catch (err) { setError(err instanceof Error ? err.message : "Could not create video."); }
    finally { setBusy(false); }
  }
  async function hide(id: string, hidden: boolean) {
    setError("");
    try { await setProjectHidden(id, hidden); }
    catch (err) { setError(err instanceof Error ? err.message : "Could not update visibility."); }
  }
  return <section className="mx-auto max-w-4xl space-y-5">
    <Link href="/folders" className="studio-secondary"><ArrowLeft className="size-4" />All folders</Link>
    <header className="flex flex-wrap items-center justify-between gap-3"><div className="min-w-0"><p className="eyebrow">Project folder</p><h1 className="break-words text-3xl font-semibold">{folder.name}</h1></div><div className="flex flex-wrap gap-2"><button className="studio-secondary" onClick={() => requestFolder(folder.id)}>Open folder in AI Editor</button><button className="studio-secondary" aria-expanded={settings} onClick={() => setSettings(v => !v)}><Settings className="size-4" />Folder settings</button><button type="button" className="studio-secondary text-red-700 dark:text-red-300" disabled={busy} onClick={onDelete}><Trash2 className="size-4" aria-hidden="true" />Delete folder</button></div></header>
    {settings && <SettingsForm key={`${folder.id}:${folder.context}`} folder={folder} onSaved={() => setSettings(false)} />}
    <FolderContextTools folderId={folder.id} />
    <form onSubmit={create} className={`${panel} flex flex-wrap items-end gap-3`}>
      {scriptToImport && <p className={`w-full ${muted}`}>Importing script: <strong>{scriptToImport.name}</strong> <button type="button" className="ml-2 underline" onClick={() => stageScript(null)}>Cancel import</button></p>}
      <label className="min-w-48 flex-1 space-y-1 text-sm font-medium">Video name <span className={muted}>(optional)</span><input className={input} maxLength={200} value={videoName} placeholder={suggested} onChange={e => setVideoName(e.target.value)} /></label>
      <button className="studio-primary" disabled={busy}><Plus className="size-4" />{busy ? "Creating…" : "Create video"}</button>
    </form>
    {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    <div className="flex items-center justify-between"><h2 className="text-xl font-semibold">Videos</h2>{videos.some(v => v.is_hidden) && <button className="studio-secondary" onClick={() => setShowHidden(h => !h)} aria-pressed={showHidden}>{showHidden ? "Hide hidden videos" : "Show hidden videos"}</button>}</div>
    {videos.filter(v => showHidden || !v.is_hidden).map(v => <div key={v.id} className={`${panel} flex min-w-0 items-center justify-between gap-3 py-3`}><Link href={`/project_folder/${v.id}`} className="truncate font-medium hover:underline">{v.name}{v.is_hidden && " (hidden)"}</Link><button className="studio-secondary shrink-0" aria-label={`${v.is_hidden ? "Restore" : "Hide"} ${v.name}`} onClick={() => void hide(v.id, !v.is_hidden)}>{v.is_hidden ? "Restore" : "Hide"}</button></div>)}
    {videos.length === 0 && <p className={muted}>No videos yet. Create your first video above.</p>}
  </section>;
}

function DeleteFolderDialog({ folder, close, onDeleted }: { folder: VideoFolder; close: () => void; onDeleted: () => void }) {
  const { folders, projects, saveFolder, removeFolder } = useProjects();
  const [target, setTarget] = useState("");
  const [newName, setNewName] = useState("");
  const [confirmedDestinationNeeded, setConfirmedDestinationNeeded] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const alternatives = folders.filter(candidate => candidate.id !== folder.id);
  const hasVideos = projects.some(project => project.folder_id === folder.id);
  const mustMove = hasVideos || confirmedDestinationNeeded;
  const createTarget = target === "new";

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending || (mustMove && !target) || (createTarget && !newName.trim())) return;
    setPending(true); setError("");
    try {
      let destination = target || undefined;
      if (createTarget) {
        const saved = await saveFolder({ ...initial, name: newName.trim() });
        destination = saved.id;
        setTarget(saved.id); // If deletion fails, reuse this folder on retry.
      }
      await removeFolder(folder.id, destination);
      onDeleted();
    } catch (err) {
      if (err instanceof ApiRequestError && err.code === "FOLDER_NOT_EMPTY") setConfirmedDestinationNeeded(true);
      setError(err instanceof Error ? err.message : "Could not delete the folder.");
    } finally {
      setPending(false);
    }
  }

  return <StudioDialog title={`Delete “${folder.name}”?`} close={close} busy={pending}>
    <form onSubmit={submit} className="space-y-4">
      <p className={muted}>The folder and its settings will be permanently removed. Your library sheets won’t be deleted.</p>
      {mustMove && <>
        <p className={muted}>Move all videos in this folder, including hidden ones, before deleting it. Their scenes, settings, and media will stay intact.</p>
        <label className="block space-y-1 text-sm font-medium">Move videos to
          <select className={input} value={target} disabled={pending} required onChange={e => setTarget(e.target.value)}>
            <option value="">Choose a destination</option>
            {alternatives.map(candidate => <option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}
            <option value="new">Create a new folder…</option>
          </select>
        </label>
        {createTarget && <label className="block space-y-1 text-sm font-medium">New folder name<input className={input} required maxLength={120} disabled={pending} value={newName} onChange={e => setNewName(e.target.value)} /></label>}
      </>}
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2"><button type="button" className="studio-secondary" disabled={pending} onClick={close}>Cancel</button><button type="submit" className="rounded-xl bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50" disabled={pending || (mustMove && !target) || (createTarget && !newName.trim())}>{pending ? "Deleting…" : mustMove ? "Move videos and delete folder" : "Delete folder"}</button></div>
    </form>
  </StudioDialog>;
}

function SettingsForm({ folder, onSaved }: { folder: VideoFolder; onSaved: () => void }) {
  const { saveFolder } = useProjects();
  const [draft, setDraft] = useState<Omit<VideoFolder, "id">>({ name: folder.name, context: folder.context, character_ids: folder.character_ids, style_id: folder.style_id, use_default_style: folder.use_default_style });
  const [catalog, setCatalog] = useState<{ characters: Choice[]; styles: Choice[]; sheets: (Choice & { kind: string })[] } | null>(null);
  const [selectedSheets, setSelectedSheets] = useState<string[]>([]);
  const [changingSheet, setChangingSheet] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let alive = true;
    const paths = ["/characters/", "/styletemplates/", "/visual-sheets/object", "/visual-sheets/location", `/folders/${folder.id}/visual-sheets`];
    Promise.all(paths.map(path => authFetch(path).then(r => r.json()))).then(([characters, styles, objects, locations, selected]) => {
      if (alive) {
        setCatalog({ characters, styles, sheets: [...objects, ...locations] });
        setSelectedSheets(selected.map((row: Choice) => row.id));
      }
    }).catch(() => { if (alive) setError("Could not load your library. Reopen settings to retry."); });
    return () => { alive = false; };
  }, [folder.id]);
  async function changeSheet(id: string, checked: boolean) {
    setChangingSheet(true); setError("");
    try {
      await authFetch(`/folders/${folder.id}/visual-sheets/${id}`, { method: checked ? "PUT" : "DELETE" });
      setSelectedSheets(previous => checked ? [...previous, id] : previous.filter(s => s !== id));
    } catch (err) { setError(err instanceof Error ? err.message : "Could not update the selection."); }
    finally { setChangingSheet(false); }
  }
  async function save(event: FormEvent) {
    event.preventDefault(); if (saving || !catalog) return;
    setSaving(true); setError("");
    try { await saveFolder(draft, folder.id); onSaved(); }
    catch (err) { setError(err instanceof Error ? err.message : "Could not save settings."); }
    finally { setSaving(false); }
  }
  return <form onSubmit={save} className={`${panel} space-y-4`}>
    <h2 className="text-xl font-semibold">Folder settings</h2><p className={muted}>New videos copy these settings. Existing videos and their media are unchanged.</p>
    <label className="block space-y-1 text-sm">Folder name<input className={input} value={draft.name} onChange={e => setDraft(d => ({ ...d, name: e.target.value }))} maxLength={120} required /></label>
    <label className="block space-y-1 text-sm">Project context<textarea className={input} rows={4} value={draft.context} maxLength={12000} onChange={e => setDraft(d => ({ ...d, context: e.target.value }))} placeholder="Audience, recurring visual details, and what should stay consistent" /></label>
    {catalog && <>
      <label className="block space-y-1 text-sm">Style template<select className={input} value={draft.use_default_style ? "default" : draft.style_id ?? ""} onChange={e => { const value = e.target.value; setDraft(d => ({ ...d, use_default_style: value === "default", style_id: value && value !== "default" ? value : null })); }}><option value="default">Use my library default</option><option value="">No style selected</option>{catalog.styles.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <fieldset className="space-y-2 text-sm"><legend className="font-medium">Characters</legend><label className="flex items-center gap-2"><input type="checkbox" checked={draft.character_ids === null} onChange={e => { const checked = e.target.checked; setDraft(d => ({ ...d, character_ids: checked ? null : [] })); }} />Use my default characters</label>{draft.character_ids !== null && catalog.characters.map(c => <label className="flex items-center gap-2" key={c.id}><input type="checkbox" checked={draft.character_ids?.includes(c.id)} onChange={e => { const checked = e.target.checked; setDraft(d => ({ ...d, character_ids: checked ? [...(d.character_ids ?? []), c.id] : (d.character_ids ?? []).filter(id => id !== c.id) })); }} />{c.name}</label>)}</fieldset>
      <fieldset disabled={changingSheet || saving} className="space-y-2 rounded-xl border border-slate-300 p-3 text-sm dark:border-slate-700"><legend className="px-1 font-medium">Objects and locations</legend><p className={muted}>These selections save immediately and are copied to new videos.</p>{catalog.sheets.length === 0 ? <p className={muted}>Add sheets in <Link className="underline" href="/objects">Objects</Link> or <Link className="underline" href="/locations">Locations</Link> first.</p> : catalog.sheets.map(s => <label key={s.id} className="flex items-center gap-2"><input type="checkbox" checked={selectedSheets.includes(s.id)} onChange={e => void changeSheet(s.id, e.target.checked)} />{s.name} <span className={muted}>· {s.kind}</span></label>)}</fieldset>
    </>}
    {!catalog && !error && <p role="status" className={muted}>Loading library…</p>}
    {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    <button className="studio-primary" disabled={saving || !catalog || !draft.name.trim()}>{saving ? "Saving…" : "Save folder settings"}</button>
  </form>;
}
