"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Archive, ArrowLeft, ArrowRight, Clapperboard, Eye, EyeOff, Folder, Heart, Pencil, Plus, Trash2 } from "lucide-react";
import { StudioDialog } from "@/components/StudioContextDialog";
import StudioLoading from "@/components/StudioLoading";
import LibrarySearch from "@/components/LibrarySearch";
import Pagination from "@/components/Pagination";
import { useAuth } from "@/context/AuthContext";
import { useLibraryEditor } from "@/context/LibraryEditorContext";
import { useProjects, type ProjectListItem, type VideoFolder } from "@/context/ProjectsContext";
import { usePagination } from "@/hooks/usePagination";
import { assetKinds, assetTabs, getFolderAssets, type ProjectAsset } from "@/lib/projectAssets";
import type { LibraryKind } from "@/lib/libraryBundle";
import { ProjectAssetCollection, ProjectAssetOverview } from "./ProjectAssets";

const field = "min-h-11 w-full rounded-xl border border-slate-300 bg-background px-3 py-2 dark:border-slate-700";
const panel = "rounded-2xl border border-slate-200 bg-surface p-4 dark:border-slate-800 sm:p-5";
const muted = "text-sm text-slate-600 dark:text-slate-400";
const destructive = "inline-flex min-h-11 items-center justify-center rounded-xl bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50";
const iconButton = "grid size-10 shrink-0 place-items-center rounded-lg text-slate-600 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-brand-500 disabled:opacity-50 dark:text-slate-300 dark:hover:bg-white/10";
const errText = (err: unknown) => err instanceof Error ? err.message : "Could not complete this action.";
type Tab = "videos" | "assets" | LibraryKind;
const tabs: { id: Tab; label: string }[] = [{ id: "videos", label: "Videos" }, { id: "assets", label: "Asset Library" }, ...assetKinds.map(id => ({ id, label: assetTabs[id] }))];

export default function VideoFolders({ folderId, tab }: { folderId?: string; tab?: string }) {
  const { user, loading: authLoading, requireAuth } = useAuth();
  const { folders, projects, loading, saveFolder, scriptToImport, stageScript } = useProjects();
  const router = useRouter();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const folder = folders.find(f => f.id === folderId);

  async function create(event: FormEvent) {
    event.preventDefault(); if (busy || !name.trim() || !requireAuth()) return;
    setBusy(true); setError("");
    try { const saved = await saveFolder({ name: name.trim(), context: "" }); router.push(`/folders/${saved.id}`); }
    catch (err) { setError(errText(err)); }
    finally { setBusy(false); }
  }

  if (authLoading || (user && loading)) return <StudioLoading title="Loading project folders…" />;
  if (!user) return <div className={panel}><h1 className="text-xl font-semibold">Project folders</h1><p className={`my-3 ${muted}`}>Sign in to manage your videos and assets together.</p><button type="button" className="studio-primary" onClick={() => requireAuth()}>Sign in</button></div>;
  if (folderId && !folder) return <div className={panel}><h1 className="font-semibold">Project folder not found</h1><Link className="studio-secondary mt-3" href="/folders">See your project folders</Link></div>;
  if (folder) return <FolderDetail key={`${user.id}:${folder.id}`} folder={folder} tab={tabs.find(item => item.id === tab)?.id ?? "videos"} />;

  const shown = folders.filter(row => row.name.toLowerCase().includes(search.trim().toLowerCase()));
  const visible = new Map<string, number>();
  for (const video of projects) if (!video.is_hidden) visible.set(video.folder_id, (visible.get(video.folder_id) ?? 0) + 1);
  return <section className="mx-auto max-w-5xl space-y-5">
    <header><p className="eyebrow">Your studio</p><h1 className="mt-2 text-3xl font-semibold sm:text-4xl">Project folders</h1><p className={`mt-2 ${muted}`}>Give each channel, series, or client one home for its videos and assets.</p></header>
    {scriptToImport && <div className={panel}><p>Choose or create a folder for <strong className="break-words">{scriptToImport.name}</strong>.</p><button type="button" className="studio-secondary mt-2" onClick={() => stageScript(null)}>Cancel script import</button></div>}
    <form className={`${panel} grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_auto]`} onSubmit={create}>
      <label className="block min-w-0 space-y-1 text-sm font-medium">Folder name<input className={field} maxLength={120} value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Product demos" required /></label>
      <button type="submit" className="studio-primary min-h-11 justify-center" disabled={busy || !name.trim()}><Plus className="size-4" />{busy ? "Creating…" : "Create folder"}</button>
      {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
    </form>
    {folders.length > 6 && <LibrarySearch label="Search project folders" value={search} onChange={setSearch} count={shown.length} />}
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{shown.map(row => <Link key={row.id} className={`${panel} flex min-h-20 min-w-0 items-center gap-3 hover:border-brand-400`} href={`/folders/${row.id}`}><Folder className="size-6 shrink-0 text-brand-500" /><div className="min-w-0 flex-1"><h2 className="break-words font-semibold">{row.name}</h2><p className={muted}>{visible.get(row.id) ?? 0} visible videos</p></div><ArrowRight className="size-4 shrink-0 text-slate-500" /></Link>)}</div>
    {!shown.length && <p className={muted}>{search ? "No matching folders." : "Your first project folder will appear here."}</p>}
  </section>;
}

function FolderDetail({ folder, tab }: { folder: VideoFolder; tab: Tab }) {
  const router = useRouter();
  const { projects } = useProjects();
  const { subscribeSaved } = useLibraryEditor();
  const [assets, setAssets] = useState<ProjectAsset[]>();
  const [status, setStatus] = useState("");
  const [modal, setModal] = useState<"rename" | "delete">();
  const folderPath = `/folders/${folder.id}`;
  const merge = useCallback((items: ProjectAsset[]) => setAssets(current => {
    const updates = new Set(items.map(row => row.id));
    const selectedStyle = items.find(row => row.kind === "style" && row.is_default);
    return [...(current ?? []).filter(row => !updates.has(row.id)).map(row => selectedStyle && row.kind === "style" ? { ...row, is_default: false } : row), ...items].sort((a, b) => a.name.localeCompare(b.name));
  }), []);
  const refresh = useCallback(async () => {
    try { setAssets(await getFolderAssets(folder.id)); setStatus(""); }
    catch (err) { setStatus(errText(err)); }
  }, [folder.id]);
  useEffect(() => {
    const controller = new AbortController();
    getFolderAssets(folder.id, undefined, controller.signal).then(rows => { if (!controller.signal.aborted) setAssets(rows); }).catch(err => { if (!controller.signal.aborted) setStatus(errText(err)); });
    return () => controller.abort();
  }, [folder.id]);
  useEffect(() => subscribeSaved(({ item }) => {
    if ("folder_id" in item && item.folder_id === folder.id) merge([item]);
  }), [subscribeSaved, merge, folder.id]);
  const videos = projects.filter(p => p.folder_id === folder.id);
  const targetTab = tab;
  const assetCounts = { character: 0, style: 0, object: 0, location: 0 };
  for (const asset of assets ?? []) assetCounts[asset.kind]++;

  return <section className="mx-auto max-w-6xl space-y-4">
    <Link href="/folders" className="inline-flex min-h-10 items-center gap-2 text-sm font-semibold text-brand-700 dark:text-brand-300"><ArrowLeft className="size-4" />All project folders</Link>
    <header className={`${panel} flex flex-wrap items-start justify-between gap-3`}><div className="min-w-0"><p className="eyebrow">Project folder</p><h1 className="mt-1 break-words text-2xl font-semibold sm:text-4xl">{folder.name}</h1></div><div className="flex gap-2">
      <button type="button" className="studio-secondary min-h-11" onClick={() => setModal("rename")}><Pencil className="size-4" />Rename<span className="sr-only"> folder</span></button>
      <button type="button" className="studio-secondary min-h-11 text-red-700 dark:text-red-300" onClick={() => setModal("delete")}><Trash2 className="size-4" />Delete<span className="sr-only"> project</span></button>
    </div></header>
    <nav aria-label="Project workspace" className="grid grid-cols-2 gap-1.5 rounded-2xl border border-slate-200 bg-surface p-1.5 dark:border-slate-800 sm:flex sm:flex-wrap">
      {tabs.map(item => <Link key={item.id} href={item.id === "videos" ? folderPath : `${folderPath}?tab=${item.id}`} aria-current={targetTab === item.id ? "page" : undefined} className="inline-flex min-h-11 items-center justify-center rounded-xl px-3 py-2 text-center text-sm font-medium hover:bg-slate-100 aria-[current=page]:bg-brand-100 aria-[current=page]:text-brand-800 dark:hover:bg-white/10 dark:aria-[current=page]:bg-brand-400/15 dark:aria-[current=page]:text-brand-200">{item.label}{assets && item.id !== "videos" && item.id !== "assets" ? ` (${assetCounts[item.id]})` : ""}</Link>)}
    </nav>
    {targetTab === "videos" ? <FolderVideos folder={folder} videos={videos} hasStyle={assets?.some(asset => asset.kind === "style" && asset.is_default)} /> :
      status ? <div className={panel}><p role="alert" className={muted}>{status}</p><button type="button" className="studio-secondary mt-3" onClick={() => void refresh()}>Retry</button></div> :
        !assets ? <StudioLoading title="Loading project assets…" /> : targetTab === "assets"
          ? <ProjectAssetOverview folder={folder} assets={assets} merge={merge} refresh={refresh} openTab={kind => router.push(`${folderPath}?tab=${kind}`)} />
          : <ProjectAssetCollection key={targetTab} folder={folder} kind={targetTab} assets={assets} merge={merge} refresh={refresh} />}
    {modal === "rename" && <RenameFolder folder={folder} close={() => setModal(undefined)} />}
    {modal === "delete" && <DeleteFolder folder={folder} videoCount={videos.length} hiddenCount={videos.filter(video => video.is_hidden).length} assetCount={assets?.length} close={() => setModal(undefined)} />}
  </section>;
}

function FolderVideos({ folder, videos, hasStyle }: { folder: VideoFolder; videos: ProjectListItem[]; hasStyle?: boolean }) {
  const { createProject, stageScript, scriptToImport, toggleLike, setProjectHidden, removeProject } = useProjects();
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [liked, setLiked] = useState(false);
  const [search, setSearch] = useState("");
  const [working, setWorking] = useState<string>();
  const [deleteTarget, setDeleteTarget] = useState<ProjectListItem>();
  const [deleteError, setDeleteError] = useState("");
  const visible = videos.filter(video => !video.is_hidden);
  const hidden = videos.filter(video => video.is_hidden);
  const likes = visible.filter(video => video.is_liked).length;
  const pagination = usePagination(visible.filter(video => (!liked || video.is_liked) && video.name.toLowerCase().includes(search.trim().toLowerCase())), 12);
  const used = new Set(videos.map(video => video.name.toLowerCase()));
  let n = videos.length + 1;
  while (used.has(`video_${n}`)) n++;
  const suggested = scriptToImport?.name ?? `video_${n}`;

  async function create(e: FormEvent) {
    e.preventDefault(); if (creating) return;
    setCreating(true); setError("");
    try { const video = await createProject(folder.id, (name.trim() || suggested).slice(0, 200), scriptToImport?.script); stageScript(null); router.push(`/project_folder/${video.id}`); }
    catch (err) { setError(errText(err)); }
    finally { setCreating(false); }
  }
  async function change(video: ProjectListItem, task: "like" | "visibility" | "delete") {
    if (working) return;
    setWorking(video.id); setError(""); setDeleteError("");
    try {
      if (task === "like") await toggleLike(video.id, !video.is_liked);
      if (task === "visibility") await setProjectHidden(video.id, !video.is_hidden);
      if (task === "delete") { await removeProject(video.id); setDeleteTarget(undefined); }
    } catch (err) { (task === "delete" ? setDeleteError : setError)(errText(err)); }
    finally { setWorking(undefined); }
  }
  function actions(video: ProjectListItem) {
    return <>
      {!video.is_hidden && <button type="button" className={iconButton} disabled={!!working} aria-pressed={video.is_liked} title={video.is_liked ? "Unlike" : "Like"} aria-label={`${video.is_liked ? "Unlike" : "Like"} ${video.name}`} onClick={() => void change(video, "like")}><Heart className={`size-4 ${video.is_liked ? "fill-rose-500 text-rose-500" : ""}`} /></button>}
      <button type="button" className={iconButton} disabled={!!working} title={video.is_hidden ? "Restore" : "Hide"} aria-label={`${video.is_hidden ? "Restore" : "Hide"} ${video.name}`} onClick={() => void change(video, "visibility")}>{video.is_hidden ? <Eye className="size-4" /> : <EyeOff className="size-4" />}</button>
      <button type="button" className={`${iconButton} hover:!text-red-700 dark:hover:!text-red-300`} disabled={!!working} title="Delete" aria-label={`Delete ${video.name}`} onClick={() => { setDeleteError(""); setDeleteTarget(video); }}><Trash2 className="size-4" /></button>
    </>;
  }
  return <div className="space-y-4">
    <form onSubmit={create} className={`${panel} space-y-3`}>
      <div><h2 className="text-lg font-semibold">Create a video</h2><p className={muted}>New videos start with this folder’s default assets. You’ll write or paste your script in the video workspace.</p></div>
      {scriptToImport && <p className="text-sm">Importing <strong className="break-words">{scriptToImport.name}</strong> <button type="button" className="ml-1 underline" onClick={() => stageScript(null)}>Cancel import</button></p>}
      <div className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_auto]"><label className="space-y-1 text-sm font-medium">Video name <span className={muted}>(optional)</span><input className={field} maxLength={200} value={name} placeholder={suggested} onChange={e => setName(e.target.value)} /></label><button className="studio-primary min-h-11 justify-center" type="submit" disabled={creating}><Plus className="size-4" />{creating ? "Creating…" : "Create video"}</button></div>
      {hasStyle === false && <p className={muted}>No default style yet. You can choose one under <Link href={`/folders/${folder.id}?tab=style`} className="underline">Style templates</Link> or select a style later in your video.</p>}
    </form>
    {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
    <div className="flex flex-wrap items-center gap-2" aria-label="Video filters"><h2 className="mr-auto text-xl font-semibold">Videos</h2><button type="button" className="studio-secondary aria-pressed:border-brand-400" aria-pressed={!liked} onClick={() => { setLiked(false); pagination.setPage(1); }}>All videos ({visible.length})</button><button type="button" className="studio-secondary aria-pressed:border-brand-400" aria-pressed={liked} onClick={() => { setLiked(true); pagination.setPage(1); }}><Heart className="size-4" />Liked ({likes})</button></div>
    {visible.length > 5 && <LibrarySearch label="Search videos in this folder" value={search} count={pagination.totalItems} onChange={value => { setSearch(value); pagination.setPage(1); }} />}
    {!pagination.pageItems.length ? <div className={`${panel} text-center`}><Clapperboard className="mx-auto mb-2 size-6 text-brand-500" /><p className="font-semibold">{search ? "No matching videos" : liked ? "No liked videos" : "No visible videos yet"}</p><p className={muted}>{search ? "Try a different search." : liked ? "Tap the heart on a video to find it here later." : hidden.length ? "Restore a hidden video below, or create a new one." : "Create a video to start building scenes."}</p></div> :
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{pagination.pageItems.map(video => <article key={video.id} className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-surface dark:border-slate-800">
        <Link className="block hover:text-brand-600" href={`/project_folder/${video.id}`}><div className="relative flex aspect-video items-center justify-center bg-slate-100 dark:bg-slate-900">{video.thumbnail_image_url ? <Image unoptimized src={video.thumbnail_image_url} alt="" fill sizes="(max-width: 640px) 95vw, 360px" className="object-contain" /> : <Clapperboard className="size-8 text-brand-500" aria-hidden="true" />}</div><h3 className="min-w-0 break-words px-4 pt-3 font-semibold">{video.name}</h3></Link>
        <div className="flex justify-end gap-1 px-2 pb-2">{actions(video)}</div>
      </article>)}</div>}
    <Pagination page={pagination.page} pageCount={pagination.pageCount} totalItems={pagination.totalItems} pageSize={12} onChange={pagination.setPage} itemLabel="videos" />
    {!!hidden.length && <details className={panel}><summary className="min-h-8 cursor-pointer font-semibold"><Archive className="ml-1 mr-2 inline size-4" />Hidden videos ({hidden.length})</summary><p className={`my-2 ${muted}`}>Hidden videos stay in this folder but don’t appear in the main list or sidebar.</p><ul className="divide-y divide-slate-200 dark:divide-slate-700">{hidden.map(video => <li key={video.id} className="flex min-w-0 items-center justify-between gap-2 py-1"><Link className="min-w-0 break-words text-sm hover:underline" href={`/project_folder/${video.id}`}>{video.name}</Link><span className="flex shrink-0 gap-1">{actions(video)}</span></li>)}</ul></details>}
    {deleteTarget && <StudioDialog title={`Delete ${deleteTarget.name}?`} close={() => setDeleteTarget(undefined)} busy={!!working}><p className={muted}>This permanently deletes this video, its scenes, and its media. The folder’s assets and other videos are kept.</p>{deleteError && <p role="alert" className="mt-3 text-sm text-red-700">{deleteError}</p>}<div className="mt-4 flex flex-wrap justify-end gap-2"><button type="button" className="studio-secondary" disabled={!!working} onClick={() => setDeleteTarget(undefined)}>Cancel</button><button type="button" className={destructive} disabled={!!working} onClick={() => void change(deleteTarget, "delete")}>{working ? "Deleting…" : "Delete video"}</button></div></StudioDialog>}
  </div>;
}

function RenameFolder({ folder, close }: { folder: VideoFolder; close: () => void }) {
  const { saveFolder } = useProjects();
  const [name, setName] = useState(folder.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError("");
    try { await saveFolder({ name: name.trim() }, folder.id); close(); }
    catch (err) { setError(errText(err)); }
    finally { setBusy(false); }
  }
  return <StudioDialog title="Rename project folder" close={close} busy={busy}><form className="space-y-3" onSubmit={submit}><label className="block space-y-1 text-sm font-medium">Folder name<input className={field} value={name} maxLength={120} required onChange={e => setName(e.target.value)} /></label>{error && <p role="alert" className="text-sm text-red-700">{error}</p>}<div className="flex justify-end gap-2"><button type="button" className="studio-secondary" disabled={busy} onClick={close}>Cancel</button><button type="submit" className="studio-primary" disabled={busy || !name.trim() || name.trim() === folder.name}>{busy ? "Saving…" : "Save name"}</button></div></form></StudioDialog>;
}

function DeleteFolder({ folder, close, videoCount, hiddenCount, assetCount }: {
  folder: VideoFolder; close: () => void; videoCount: number; hiddenCount: number; assetCount?: number;
}) {
  const { removeFolder } = useProjects();
  const router = useRouter();
  const [confirmation, setConfirmation] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const confirmed = confirmation === folder.name;
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (pending || !confirmed) return;
    setPending(true); setError("");
    try {
      await removeFolder(folder.id, confirmation);
      router.replace("/folders");
      close();
    } catch (err) { setError(errText(err)); }
    finally { setPending(false); }
  }
  return <StudioDialog title="Delete project and all contents?" close={close} busy={pending}><form onSubmit={submit} className="space-y-4">
    <div className="space-y-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-900 dark:border-red-400/30 dark:bg-red-950/40 dark:text-red-100">
      <p className="font-semibold">This cannot be undone.</p>
      <ul className="list-disc space-y-1 pl-5">
        <li>All {videoCount} {videoCount === 1 ? "video" : "videos"}{hiddenCount > 0 ? ` (${hiddenCount} hidden)` : ""}, including their scenes and generated media</li>
        <li>{assetCount === undefined ? "All library assets" : `All ${assetCount} library ${assetCount === 1 ? "asset" : "assets"}`}</li>
        <li>Project context and AI Editor chats</li>
      </ul>
    </div>
    <p className={muted}>Assets you’ve already copied to other projects and your credit history are kept.</p>
    <label className="block space-y-2 text-sm font-medium">
      <span className="block">Type this project name to confirm:</span>
      <strong dir="auto" className="block w-fit max-w-full break-words rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-base font-bold text-red-900 dark:border-red-400/30 dark:bg-red-950/40 dark:text-red-100">{folder.name}</strong>
      <input className={field} placeholder="Enter project name" value={confirmation} onChange={e => setConfirmation(e.target.value)} maxLength={120} autoComplete="off" spellCheck={false} required disabled={pending} />
    </label>
    {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
    {pending && <StudioLoading title="Deleting project and its contents…" detail="Keep this page open until you return to your project folders." />}
    <div className="flex flex-wrap justify-end gap-2">
      <button type="button" className="studio-secondary" disabled={pending} onClick={close}>Cancel</button>
      <button type="submit" className={destructive} disabled={pending || !confirmed}>{pending ? "Deleting…" : "Delete project and all contents"}</button>
    </div>
  </form></StudioDialog>;
}
