"use client";

import { useCallback, useEffect, useId, useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { ArrowUp, ChevronRight, History, ImagePlus, Loader2, Paperclip, Pencil, Plus, Sparkles, Trash2, X } from "lucide-react";
import Image from "next/image";
import ConformationMessagePopUp from "@/components/ConformationMessagePopUp";
import ImageZoomPopUp from "@/components/ImageZoomPopUp";
import { useCreditBalance } from "@/context/CreditBalanceContext";
import { useLibraryEditor, type LibraryAssetKind } from "@/context/LibraryEditorContext";
import { authFetch } from "@/lib/api";
import { parseStyleTemplateImport } from "@/lib/styleTemplateImport";
import type { Character } from "@/types/character";
import type { StyleTemplate } from "@/types/styletemplate";

type Summary = { id: string; title: string; updated_at: string; kind: string };
type Change = { before: string | null; after: string | null };
type Message = { role: string; content: string; model?: string; credits?: number; images?: string[]; asset_changes?: { id: string; name: string; changes: Record<string, Change> }[]; changes?: Record<string, Change> };
type Asset = { id: string; kind: LibraryAssetKind; draft: Record<string, string | string[] | boolean | null>; can_apply: boolean; dirty: boolean };
type Reference = { id: string; name: string; url: string };
type Chat = Summary & { revision: number; busy: boolean; messages: Message[]; assets: Asset[]; references: Reference[] };
type Reply = { chat: Chat; credits_remaining?: number; item?: StyleTemplate | Character };
const MODELS = { "gpt-6-luna": { name: "GPT-6 Luna", cost: 1 }, "gpt-6.2-sol": { name: "GPT-6.2 Sol", cost: 2 } } as const;
const IMAGE_COST = 4;
type StagedImage = { id: string; file: File; url: string };
const DRAG_TYPE = "application/x-vgai-library-item";
const FIELD_LABEL: Record<string, string> = { description: "Description", image_prompt: "Image prompt", animation_prompt: "Animation prompt", image_aspect_ratio: "Aspect ratio", scene_density: "Scene density", best_for: "Best for" };
const WORD_LIMIT: Record<string, number> = { image_prompt: 800, animation_prompt: 500, youtube_title_description_tags_prompt: 150, youtube_thumbnail_image_prompt: 150 };
const wordCount = (value: string) => value.trim() ? value.trim().split(/\s+/).length : 0;
const SECONDARY = "inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-white/15 dark:text-slate-200 dark:hover:bg-white/10";
const PRIMARY = "inline-flex items-center justify-center gap-1.5 rounded-lg bg-action px-3 py-2 text-xs font-semibold text-action-foreground hover:bg-action-hover disabled:opacity-50";
const INPUT = "rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm dark:border-white/15 dark:bg-slate-900 dark:text-slate-100";

const post = (path: string, body: object) => authFetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((res) => res.json());

export default function LibraryWorkspaceChat({ userId, requireAuth }: { userId?: string; requireAuth: () => boolean }) {
  const headingId = useId();
  const { open, setOpen, attachment, publishSaved } = useLibraryEditor();
  const { balance, setBalance, refreshBalance } = useCreditBalance();
  const [chat, setChat] = useState<Chat | null>(null);
  const [history, setHistory] = useState<Summary[]>([]);
  const [historyPage, setHistoryPage] = useState(0);
  const [moreHistory, setMoreHistory] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [model, setModel] = useState<keyof typeof MODELS>("gpt-6-luna");
  const [instruction, setInstruction] = useState("");
  const [pastes, setPastes] = useState<StagedImage[]>([]);
  const [count, setCount] = useState(1);
  const [active, setActive] = useState("");
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [zoom, setZoom] = useState("");
  const [dragging, setDragging] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Summary | null>(null);
  const [renaming, setRenaming] = useState<Summary | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [showDraftJump, setShowDraftJump] = useState(false);
  const busy = useRef(false);
  const seen = useRef(0);
  const scroll = useRef<HTMLDivElement>(null);
  const drafts = useRef<HTMLElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const locked = Boolean(pending || chat?.busy);
  const activeAsset = chat?.assets.find((asset) => asset.id === active) ?? chat?.assets[0];

  const loadHistory = useCallback(async (page = 0) => {
    const data: { items: Summary[]; has_more: boolean } = await authFetch(`/library-workspaces?page=${page}`).then((res) => res.json());
    setHistory((prev) => page ? [...prev, ...data.items.filter((item) => !prev.some(({ id }) => id === item.id))] : data.items);
    setHistoryPage(page);
    setMoreHistory(data.has_more);
  }, []);

  useEffect(() => {
    if (!userId) return;
    const timer = window.setTimeout(() => void loadHistory().catch(() => setError("Couldn't load chats.")), 0);
    return () => window.clearTimeout(timer);
  }, [userId, loadHistory]);
  useEffect(() => {
    const region = scroll.current;
    if (!region) return;
    region.scrollTop = region.scrollHeight;
    const timer = window.setTimeout(() => setShowDraftJump(region.scrollTop > 140), 0);
    return () => window.clearTimeout(timer);
  }, [chat?.messages.length, pending, pastes.length]);

  const perform = useCallback(async (label: string, action: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true; setPending(label); setError(""); setNotice("");
    try { await action(); } catch (err) { setError(err instanceof Error ? err.message : "Something went wrong. Try again."); void refreshBalance(); }
    finally { busy.current = false; setPending(""); }
  }, [refreshBalance]);

  const ensure = useCallback(async () => {
    if (chat && !showHistory) return chat;
    const created: Chat = await post("/library-workspaces", {});
    setChat(created); setShowHistory(false); void loadHistory();
    return created;
  }, [chat, showHistory, loadHistory]);

  const upload = useCallback(async (current: Chat, role: "reference" | "character", name: string, sheet: File) => {
    const body = new FormData();
    body.append("revision", String(current.revision)); body.append("role", role); body.append("name", name); body.append("sheet", sheet);
    const next: Chat = await authFetch(`/library-workspaces/${current.id}/uploads`, { method: "POST", body }).then((res) => res.json());
    setChat(next);
    return next;
  }, []);

  const attach = useCallback((item: { kind: LibraryAssetKind; source: "library" | "starter" | "file"; identifier?: string; style?: object }, sheet?: File) => {
    if (!requireAuth()) return;
    void perform(sheet && item.source !== "file" ? "Adding image…" : "Attaching…", async () => {
      let current = await ensure();
      if (sheet && item.source !== "file") {
        current = await upload(current, item.kind === "character" && item.source === "library" ? "character" : "reference", item.identifier || "Reference", sheet);
        return;
      }
      const next: Chat = await post(`/library-workspaces/${current.id}/attachments`, { revision: current.revision, ...item });
      setChat(next);
    });
  }, [ensure, perform, requireAuth, upload]);

  useEffect(() => {
    if (!attachment || seen.current === attachment.requestId || pending) return;
    const timer = window.setTimeout(() => { seen.current = attachment.requestId; attach(attachment); }, 0);
    return () => window.clearTimeout(timer);
  }, [attachment, attach, pending]);

  const stageImages = (files: File[]) => {
    const images = files.filter((item, index) => item.type.startsWith("image/") && files.findIndex((other) => other.name === item.name && other.size === item.size && other.type === item.type && other.lastModified === item.lastModified) === index);
    if (!images.length || !requireAuth()) return;
    setPastes((prev) => {
      const room = Math.max(0, 8 - prev.length);
      const next = images.slice(0, room).map((file) => ({ id: crypto.randomUUID(), file, url: URL.createObjectURL(file) }));
      return [...prev, ...next];
    });
  };
  const removeStaged = (id: string) => setPastes((prev) => {
    const removed = prev.find((item) => item.id === id);
    if (removed) URL.revokeObjectURL(removed.url);
    return prev.filter((item) => item.id !== id);
  });

  const paste = (event: ClipboardEvent) => {
    const fromItems = Array.from(event.clipboardData.items)
      .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
      .map((item) => item.getAsFile())
      .filter((item): item is File => Boolean(item));
    const fromFiles = Array.from(event.clipboardData.files).filter((item) => item.type.startsWith("image/"));
    // Windows puts the same pasted image in both lists. Reading both added it twice.
    const images = fromItems.length ? fromItems : fromFiles;
    if (!images.length) return;
    event.preventDefault();
    stageImages(images);
  };

  const drop = (event: DragEvent) => {
    if (![...event.dataTransfer.types].includes(DRAG_TYPE) && !event.dataTransfer.files.length) return;
    event.preventDefault(); setDragging(false);
    if (!requireAuth()) return;
    const card = event.dataTransfer.getData(DRAG_TYPE);
    if (card) {
      const item = JSON.parse(card) as { kind: LibraryAssetKind; identifier: string };
      attach({ kind: item.kind, source: "library", identifier: item.identifier });
      return;
    }
    const dropped = Array.from(event.dataTransfer.files);
    if (dropped.some((item) => item.type.startsWith("image/"))) { stageImages(dropped); return; }
    const styleFile = dropped[0];
    if (!styleFile) return;
    void perform("Attaching style file…", async () => {
      const style = parseStyleTemplateImport(await styleFile.text());
      const current = await ensure();
      setChat(await post(`/library-workspaces/${current.id}/attachments`, { revision: current.revision, kind: "style", source: "file", style }));
    });
  };

  const send = () => {
    if (!instruction.trim() || (balance !== null && balance < MODELS[model].cost)) return;
    void perform("Updating the drafts…", async () => {
      let current = await ensure();
      for (const image of pastes) current = await upload(current, "reference", image.file.name.replace(/\.[^.]+$/, "").slice(0, 200) || "Reference", image.file);
      pastes.forEach((image) => URL.revokeObjectURL(image.url));
      setPastes([]);
      const response: Reply = await post(`/library-workspaces/${current.id}/messages`, { revision: current.revision, instruction, model });
      setChat(response.chat); setInstruction("");
      if (response.credits_remaining !== undefined) setBalance(response.credits_remaining);
    });
  };

  const save = (asset: Asset, mode: "apply" | "copy") => void perform(mode === "apply" ? "Applying…" : "Saving a new copy…", async () => {
    if (!chat) return;
    const response: Reply = await post(`/library-workspaces/${chat.id}/assets/${asset.id}/save`, { revision: chat.revision, mode });
    setChat(response.chat);
    if (response.item) { publishSaved(asset.kind, response.item); setNotice("Saved. Existing projects are unchanged."); }
  });

  const images = (asset: Asset) => asset.kind === "style" ? (asset.draft.demo_image_urls as string[] | undefined) ?? [] : asset.draft.character_sheet_url ? [String(asset.draft.character_sheet_url)] : [];

  return <aside aria-labelledby={headingId} onDragOver={(event) => { if (event.dataTransfer.types.length) { event.preventDefault(); setDragging(true); } }} onDragLeave={() => setDragging(false)} onDrop={drop}
    className={`min-h-0 min-w-0 max-w-full selection:bg-amber-200 selection:text-slate-950 dark:selection:bg-amber-300 dark:selection:text-slate-950 ${open === false ? "hidden" : open === null ? "hidden lg:block" : "block"}`}>
    <div className="relative flex h-full min-h-0 w-full max-w-full flex-col overflow-hidden border-slate-200 bg-white dark:border-white/10 dark:bg-slate-950 lg:border-l">
      {dragging && <div className="pointer-events-none absolute inset-0 z-20 grid place-items-center bg-brand-50/95 text-sm font-semibold text-brand-700 dark:bg-slate-950/95">Drop a style, character, or image</div>}
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-3 py-3 sm:px-4 dark:border-white/10">
        <div className="min-w-0"><h2 id={headingId} className="text-sm font-bold">AI Editor</h2><p className="truncate text-xs text-slate-500">{chat?.title ?? "One style and its characters"}</p></div>
        <div className="flex shrink-0 gap-1">
          <button type="button" className={SECONDARY} aria-label="Chat history" aria-pressed={showHistory} onClick={() => setShowHistory((value) => !value)}><History className="size-4" /></button>
          <button type="button" className={SECONDARY} aria-label="New chat" onClick={() => { setChat(null); setPastes((current) => { current.forEach((image) => URL.revokeObjectURL(image.url)); return []; }); setShowHistory(false); }}><Plus className="size-4" /></button>
          <button type="button" className={SECONDARY} aria-label="Close AI editor" onClick={() => setOpen(false)}><X className="size-4" /></button>
        </div>
      </header>
      {!userId ? <div className="grid flex-1 place-items-center p-6 text-center text-sm"><button type="button" className={PRIMARY} onClick={requireAuth}>Sign in to use the shared editor</button></div> : <>
        <input ref={file} hidden type="file" accept="image/png,image/jpeg,image/webp,.json,.txt,application/json,text/plain" onChange={(event) => {
          const picked = event.target.files?.[0]; event.target.value = "";
          if (!picked || !requireAuth()) return;
          if (picked.type.startsWith("image/")) stageImages([picked]);
          else void perform("Attaching style file…", async () => { const current = await ensure(); setChat(await post(`/library-workspaces/${current.id}/attachments`, { revision: current.revision, kind: "style", source: "file", style: parseStyleTemplateImport(await picked.text()) })); });
        }} />
        <div className="relative min-h-0 flex-1">
        {showDraftJump && chat && !showHistory && <button type="button" className="absolute inset-x-0 top-0 z-10 flex items-center justify-between gap-2 border-b border-amber-300 bg-amber-50 px-4 py-2 text-left text-xs font-semibold text-amber-950 shadow-sm dark:border-amber-300/40 dark:bg-amber-950 dark:text-amber-50" onClick={() => { drafts.current?.scrollIntoView({ block: "start", behavior: "smooth" }); drafts.current?.focus({ preventScroll: true }); }}>
          <span className="min-w-0 truncate">Working drafts{activeAsset ? ` · ${activeAsset.draft.name || "Untitled"}` : ""}</span><span>Back to top</span>
        </button>}
        <div ref={scroll} onScroll={(event) => setShowDraftJump(event.currentTarget.scrollTop > 140)} className="h-full overflow-y-auto p-4">
          {!chat && !showHistory && <p className="text-xs leading-relaxed text-slate-500">Drag a style from Style Templates, then characters from Characters. This chat stays open while you switch pages. Paste or drop reference images here, and remove any you added by mistake. A character sheet can be one person in several poses, or several different characters on one sheet.</p>}
          {showHistory && <div className="mb-4 space-y-2">
            <h3 className="text-xs font-bold uppercase text-slate-500">Recent chats</h3>
            {history.map((item) => <div key={item.id} className="flex gap-1">{renaming?.id === item.id ? (
              <form className="flex min-w-0 flex-1 gap-1" onSubmit={(event) => { event.preventDefault(); const title = renameValue.trim(); if (!title) return; void perform("Renaming chat…", async () => { const renamed: Chat = await authFetch(`/library-workspaces/${item.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title }) }).then((res) => res.json()); setHistory((items) => items.map((entry) => entry.id === item.id ? { ...entry, title: renamed.title } : entry)); setChat((current) => current?.id === item.id ? renamed : current); setRenaming(null); }); }}>
                <input aria-label={`Rename ${item.title}`} value={renameValue} maxLength={200} autoFocus className={`${INPUT} min-w-0 flex-1`} onChange={(event) => setRenameValue(event.target.value)} />
                <button type="submit" className={PRIMARY} disabled={!renameValue.trim()}>Save</button>
                <button type="button" className={SECONDARY} onClick={() => setRenaming(null)}>Cancel</button>
              </form>
            ) : <>
              <button type="button" className={`${SECONDARY} min-w-0 flex-1 justify-between`} onClick={() => void perform("Opening chat…", async () => {
                const path = `/library-workspaces/${item.id}`;
                const opened: Chat = item.kind === "workspace" ? await authFetch(path).then((res) => res.json()) : await post(`${path}/resume`, {});
                setChat(opened); setShowHistory(false);
              })}><span className="truncate">{item.title}</span><ChevronRight className="size-3" /></button>
              <button type="button" className={SECONDARY} aria-label={`Rename chat: ${item.title}`} title="Rename chat" onClick={() => { setRenaming(item); setRenameValue(item.title); }}><Pencil className="size-3.5" /></button>
              <button type="button" className={SECONDARY} aria-label={`Delete chat: ${item.title}`} onClick={() => setDeleteTarget(item)}><Trash2 className="size-3.5" /></button>
            </>}</div>)}
            {moreHistory && <button type="button" className={SECONDARY} onClick={() => void loadHistory(historyPage + 1)}>Load older chats</button>}
          </div>}
          {chat && !showHistory && <>
            <section ref={drafts} tabIndex={-1} aria-label="Working drafts" className="-mx-4 -mt-4 mb-4 scroll-mt-0 border-x-0 border-b border-t-0 border-amber-300 bg-amber-50 p-3 text-amber-950 outline-none focus-visible:ring-2 focus-visible:ring-amber-500 dark:border-amber-300/40 dark:bg-amber-950/40 dark:text-amber-50">
              <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-amber-800 dark:text-amber-200">Working drafts · not chat</p>
              <div className="mb-3 flex gap-2 overflow-x-auto pb-1">{chat.assets.map((asset) => <button type="button" key={asset.id} onClick={() => setActive(asset.id)} className={`shrink-0 rounded-xl border px-2 py-1 text-left text-xs ${asset.kind === "style" ? "border-violet-300 bg-violet-50 text-violet-950 dark:border-violet-300/40 dark:bg-violet-950 dark:text-violet-100" : "border-teal-300 bg-teal-50 text-teal-950 dark:border-teal-300/40 dark:bg-teal-950 dark:text-teal-100"} ${asset.id === activeAsset?.id ? "ring-2 ring-amber-500" : ""}`}>
              <span className="block font-bold uppercase">{asset.kind}</span><span className="block max-w-32 truncate">{String(asset.draft.name || "Untitled")}</span>{asset.dirty && <span className="text-amber-700 dark:text-amber-300">Unsaved</span>}
            </button>)}{chat.references.map((ref) => <span key={ref.id} className="relative size-14 shrink-0"><button type="button" onClick={() => setZoom(ref.url)} className="relative size-full overflow-hidden rounded-lg border border-amber-300"><Image src={ref.url} alt={ref.name} fill unoptimized className="object-cover" /></button><button type="button" aria-label={`Remove ${ref.name}`} title="Remove image" className="absolute -right-1 -top-1 rounded-full bg-slate-900 p-0.5 text-white" onClick={() => chat && void perform("Removing image…", async () => setChat(await authFetch(`/library-workspaces/${chat.id}/references/${ref.id}?revision=${chat.revision}`, { method: "DELETE" }).then((res) => res.json())))}><X className="size-3" /></button></span>)}</div>
            {activeAsset && <div className="rounded-xl border border-amber-200 bg-white/80 p-3 text-xs text-slate-800 dark:border-white/10 dark:bg-slate-950/50 dark:text-slate-100">
              <div className="mb-2 flex items-center gap-2"><Sparkles className="size-3.5" /><strong className="truncate">{String(activeAsset.draft.name || "Untitled draft")}</strong>
                <button type="button" className={`${SECONDARY} ml-auto`} onClick={() => chat && void perform("Removing…", async () => setChat(await authFetch(`/library-workspaces/${chat.id}/assets/${activeAsset.id}?revision=${chat.revision}`, { method: "DELETE" }).then((res) => res.json())))}>Remove</button></div>
              {Object.entries(FIELD_LABEL).filter(([key]) => activeAsset.draft[key]).map(([key, label]) => {
                const text = String(activeAsset.draft[key]);
                const limit = key === "description" ? (activeAsset.kind === "character" ? 500 : 150) : WORD_LIMIT[key];
                return <p key={key} className="mt-1 whitespace-pre-wrap"><strong>{label}{limit ? ` · ${wordCount(text)}/${limit} words` : ""}: </strong>{text}</p>;
              })}
              <div className="mt-2 grid grid-cols-2 gap-1">{images(activeAsset).map((url) => <button type="button" key={url} onClick={() => setZoom(url)} className="relative aspect-video overflow-hidden rounded-lg bg-slate-100"><Image src={url} alt="" fill unoptimized className="object-contain" /></button>)}</div>
              {activeAsset.dirty && <div className="mt-2 flex flex-wrap gap-1"><button type="button" className={SECONDARY} disabled={locked} onClick={() => save(activeAsset, "copy")}>Save as new</button>{activeAsset.can_apply && <button type="button" className={SECONDARY} disabled={locked} onClick={() => save(activeAsset, "apply")}>Apply to original</button>}<button type="button" className={SECONDARY} disabled={locked} onClick={() => chat && void perform("Discarding…", async () => setChat(await post(`/library-workspaces/${chat.id}/assets/${activeAsset.id}/discard`, { revision: chat.revision })))}>Discard changes</button></div>}
              <button type="button" className={`${SECONDARY} mt-2`} disabled={locked || (balance !== null && balance < (activeAsset.kind === "style" ? count : 1) * IMAGE_COST)} onClick={() => chat && void perform("Rendering…", async () => { const response: Reply = await post(`/library-workspaces/${chat.id}/assets/${activeAsset.id}/previews`, { revision: chat.revision, count: activeAsset.kind === "style" ? count : 1 }); setChat(response.chat); if (response.credits_remaining !== undefined) setBalance(response.credits_remaining); })}><ImagePlus className="size-3.5" />{activeAsset.kind === "style" ? `Render ${count} demo${count > 1 ? "s" : ""}` : "Render sheet"} · {(activeAsset.kind === "style" ? count : 1) * IMAGE_COST} credits</button>
              {activeAsset.kind === "style" && <select aria-label="Demo count" className={`${INPUT} ml-2 mt-2 max-w-full sm:mt-0`} value={count} onChange={(event) => setCount(Number(event.target.value))}>{[1, 2, 3, 4].map((n) => <option key={n}>{n}</option>)}</select>}
            </div>}
            </section>
            <ol className="space-y-2" aria-label="Conversation">{chat.messages.map((message, index) => <li key={index} className={`rounded-2xl p-3 text-sm ${message.role === "user" ? "ml-0 sm:ml-6 bg-slate-100 text-slate-900 dark:bg-slate-800 dark:text-slate-100" : "border border-slate-200 bg-white dark:border-white/10 dark:bg-slate-900"}`}>
              <p className="whitespace-pre-wrap">{message.content}</p>
              {message.asset_changes?.map((group) => <details key={group.id} className="mt-2 text-xs"><summary>{group.name}: review changes</summary>{Object.entries(group.changes).map(([key, change]) => <p key={key} className="mt-1"><strong>{FIELD_LABEL[key] ?? key}: </strong>{change.before || "—"} → {change.after || "—"}</p>)}</details>)}
            </li>)}</ol>
          </>}
          {pending && <p role="status" className="mt-3 flex items-center gap-2 text-xs text-slate-500"><Loader2 className="size-4 animate-spin" />{pending}</p>}
        </div>
        </div>
        {(error || notice) && <p role={error ? "alert" : "status"} className={`px-4 text-xs ${error ? "text-red-700" : "text-emerald-700"}`}>{error || notice}</p>}
        <footer className="border-t border-slate-200 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] dark:border-white/10">
          {pastes.length > 0 && <div className="mb-2 flex gap-2 overflow-x-auto">{pastes.map((image) => <span key={image.id} className="relative size-16 shrink-0"><Image src={image.url} alt={image.file.name} fill unoptimized className="rounded-lg border object-cover" /><button type="button" aria-label={`Remove ${image.file.name}`} title="Remove image" className="absolute -right-1 -top-1 rounded-full bg-slate-900 p-0.5 text-white" onClick={() => removeStaged(image.id)}><X className="size-3" /></button></span>)}</div>}
          <textarea aria-label="What should change?" value={instruction} onPaste={paste} onChange={(event) => setInstruction(event.target.value)} rows={2} maxLength={4000} placeholder="Paste or drop a reference image, then describe the changes…" className={`${INPUT} w-full resize-none`} onKeyDown={(event) => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); send(); } }} />
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <button type="button" className={SECONDARY} onClick={() => file.current?.click()}><Paperclip className="size-3.5" />Image or style file</button>
            <select aria-label="AI model" className={INPUT} value={model} onChange={(event) => setModel(event.target.value as keyof typeof MODELS)}><option value="gpt-6-luna">Luna · 1 credit</option><option value="gpt-6.2-sol">Sol · 2 credits</option></select>
            <button type="button" className={PRIMARY} disabled={locked || !instruction.trim()} onClick={send}><ArrowUp className="size-3.5" />Send · {MODELS[model].cost}</button>
          </div>
        </footer>
      </>}
    </div>
    {zoom && <ImageZoomPopUp isOpen onClose={() => setZoom("")} imageUrl={zoom} alt="Reference" />}
    {deleteTarget && <ConformationMessagePopUp isOpen title="Delete this chat?" confirmText="Delete chat" isDestructive confirming={Boolean(pending)} onClose={() => setDeleteTarget(null)} onConfirm={() => { const id = deleteTarget.id; void perform("Deleting…", async () => { await authFetch(`/library-workspaces/${id}`, { method: "DELETE" }); if (chat?.id === id) setChat(null); setHistory((items) => items.filter((item) => item.id !== id)); setDeleteTarget(null); }); }} message="This deletes the conversation and its chat images. Saved library items and projects stay unchanged." />}
  </aside>;
}
