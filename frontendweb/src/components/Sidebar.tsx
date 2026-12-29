"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Clapperboard, Folder, FolderKanban, House, Plus, Sparkles, X } from "lucide-react";
import Logo from "./Logo";
import { useAuth } from "@/context/AuthContext";
import { useProjects } from "@/context/ProjectsContext";

const nav = "flex min-h-10 min-w-0 items-center gap-2 rounded-xl px-3 py-2 text-sm text-slate-700 hover:bg-slate-100 aria-[current=page]:bg-brand-100 aria-[current=page]:font-semibold aria-[current=page]:text-brand-700 dark:text-slate-200 dark:hover:bg-white/5 dark:aria-[current=page]:bg-brand-400/15 dark:aria-[current=page]:text-brand-200";

export default function Sidebar({ onClose }: { onClose?: () => void }) {
  const path = usePathname();
  const router = useRouter();
  const { user, requireAuth, loading: authLoading } = useAuth();
  const { folders, projects, loading, saveFolder } = useProjects();
  const [name, setName] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const visible = projects.filter(video => !video.is_hidden).slice(0, 8);
  const currentVideo = projects.find(video => path === `/project_folder/${video.id}`);
  const activeFolder = currentVideo?.folder_id ?? (/^\/folders\/([^/]+)$/.exec(path)?.[1]);

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending || !name.trim() || !requireAuth()) return;
    setPending(true); setError("");
    try {
      const folder = await saveFolder({ name: name.trim(), context: "" });
      setName(""); onClose?.(); router.push(`/folders/${folder.id}`);
    } catch (err) { setError(err instanceof Error ? err.message : "Could not create this folder."); }
    finally { setPending(false); }
  }

  return <aside className="flex h-dvh w-[min(19rem,90vw)] flex-col border-r border-slate-200 bg-surface dark:border-white/10 md:w-56 xl:w-64">
    <header className="flex h-16 shrink-0 items-center justify-between border-b border-slate-200 px-4 dark:border-white/10">
      <div onClick={onClose}><Logo /></div>
      <button type="button" onClick={onClose} aria-label="Close menu" className="grid size-10 place-items-center rounded-xl hover:bg-slate-100 dark:hover:bg-white/10 md:hidden"><X className="size-5" /></button>
    </header>
    <nav aria-label="Studio" className="min-h-0 flex-1 space-y-5 overflow-y-auto px-3 py-4">
      <div className="space-y-1"><p className="eyebrow px-3 pb-1">Your studio</p>
        <Link href="/" className={nav} aria-current={path === "/" ? "page" : undefined} onClick={onClose}><House className="size-4 shrink-0" />Overview</Link>
        <Link href="/generate_script" className={nav} aria-current={path === "/generate_script" ? "page" : undefined} onClick={onClose}><Sparkles className="size-4 shrink-0" />Generate scripts</Link>
      </div>
      <div className="space-y-1">
        <Link href="/folders" className={nav} aria-current={path === "/folders" ? "page" : undefined} onClick={onClose}><FolderKanban className="size-4 shrink-0" /><span className="font-semibold">Project folders</span></Link>
        {user && loading && <p role="status" className="px-3 text-xs text-slate-500">Loading folders…</p>}
        {folders.map(folder => <Link key={folder.id} href={`/folders/${folder.id}`} className={nav} aria-current={activeFolder === folder.id ? "page" : undefined} onClick={onClose}><Folder className="size-4 shrink-0 text-brand-500" /><span title={folder.name} className="truncate">{folder.name}</span></Link>)}
        {!authLoading && !user && <button type="button" className={nav} onClick={() => { onClose?.(); requireAuth(); }}>Sign in to see your folders</button>}
      </div>
      {!!visible.length && <div className="space-y-1"><p className="eyebrow px-3 pb-1">Recent videos</p>{visible.map(video => <Link key={video.id} href={`/project_folder/${video.id}`} className={nav} aria-current={path === `/project_folder/${video.id}` ? "page" : undefined} onClick={onClose}><Clapperboard className="size-4 shrink-0 text-slate-500" /><span title={video.name} className="truncate">{video.name}</span></Link>)}</div>}
    </nav>
    {user && <form onSubmit={create} className="shrink-0 space-y-2 border-t border-slate-200 p-3 dark:border-white/10">
      <label className="sr-only" htmlFor="sidebar-folder-name">New project folder name</label>
      <div className="flex items-stretch gap-1.5">
        <input id="sidebar-folder-name" placeholder="New folder name" maxLength={120} value={name} onChange={e => setName(e.target.value)} className="min-h-10 min-w-0 flex-1 rounded-lg border border-slate-200 bg-background px-2 text-sm dark:border-white/15" />
        <button type="submit" title="Create folder" aria-label="Create project folder" className="studio-primary justify-center px-2" disabled={pending || !name.trim()}><Plus className="size-4 shrink-0" /><span className="sr-only xl:not-sr-only">Create</span></button>
      </div>
      {error && <p role="alert" className="text-xs text-red-600 dark:text-red-300">{error}</p>}
    </form>}
  </aside>;
}
