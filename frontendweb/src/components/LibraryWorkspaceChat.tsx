"use client";

import { useCallback, useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { ArrowUp, ChevronRight, History, ImagePlus, Loader2, MessageSquare, Paperclip, Pencil, Plus, Sparkles, Trash2, X } from "lucide-react";
import Image from "next/image";
import ConformationMessagePopUp from "@/components/ConformationMessagePopUp";
import CreditCoinIcon from "@/components/CreditCoinIcon";
import ImageZoomPopUp from "@/components/ImageZoomPopUp";
import { useCreditBalance } from "@/context/CreditBalanceContext";
import { useLibraryEditor, type LibraryAssetKind } from "@/context/LibraryEditorContext";
import { ApiRequestError, authFetch } from "@/lib/api";
import { handleChatEnter } from "@/lib/chatComposer";
import { IMAGE_BASE_CREDIT_COST as IMAGE_COST, LIBRARY_CHAT_TEXT_COST } from "@/lib/credits";
import { parseStyleTemplateImport } from "@/lib/styleTemplateImport";
import type { Character } from "@/types/character";
import type { StyleTemplate } from "@/types/styletemplate";

import type { VisualSheet } from "@/components/VisualSheetLibrary";

type Summary = { id: string; title: string; updated_at: string; kind: string };
type Change = { before: string | null; after: string | null };
type Message = { role: string; content: string; credits?: number; asset_changes?: { id: string; name: string; changes: Record<string, Change> }[] };
type Asset = { id: string; kind: LibraryAssetKind; draft: Record<string, string | string[] | boolean | null>; can_apply: boolean; dirty: boolean };
type Reference = { id: string; name: string; url: string };
type Chat = Summary & { revision: number; busy: boolean; folder_id?: string | null; messages: Message[]; assets: Asset[]; references: Reference[] };
type Reply = { chat: Chat; credits_remaining?: number; item?: StyleTemplate | Character | VisualSheet };
type Attachment = { kind: LibraryAssetKind; source: "library" | "starter" | "file"; identifier?: string; style?: object };
type StagedImage = { id: string; file: File; url: string };
const MODELS = {
  "gpt-6-luna": { name: "Luna", cost: LIBRARY_CHAT_TEXT_COST["gpt-6-luna"] },
  "gpt-6.2-sol": { name: "Sol", cost: LIBRARY_CHAT_TEXT_COST["gpt-6.2-sol"] },
  "gpt-6.3-astra": { name: "Astra", cost: LIBRARY_CHAT_TEXT_COST["gpt-6.3-astra"] },
} as const;
const MAX_AUTO_IMAGES = 4;
const DRAG_TYPE = "application/x-vgai-library-item";
const FIELD_LABEL: Record<string, string> = {
  description: "Description", image_prompt: "Image prompt", animation_prompt: "Animation prompt",
  image_aspect_ratio: "Aspect ratio", scene_density: "Scene density", best_for: "Best for",
  youtube_title_description_tags_prompt: "YouTube metadata", youtube_thumbnail_image_prompt: "Thumbnail prompt",
};
const WORD_LIMIT: Record<string, number> = { image_prompt: 800, animation_prompt: 500, youtube_title_description_tags_prompt: 150, youtube_thumbnail_image_prompt: 150 };
const SECONDARY = "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/15 dark:text-slate-200 dark:hover:bg-white/10";
const PRIMARY = "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-action px-3 py-2 text-xs font-semibold text-action-foreground hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-50";
const INPUT = "rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm dark:border-white/15 dark:bg-slate-900 dark:text-slate-100";
const MUTED = "text-xs text-slate-500 dark:text-slate-400";
const post = (path: string, body: object) => authFetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((res) => res.json());
const readChat = (id: string): Promise<Chat> => authFetch(`/library-workspaces/${id}`, { signal: AbortSignal.timeout(10_000) }).then((res) => res.json());
const needsSheet = (asset: Asset) => asset.kind === "character" && Boolean(asset.draft.preview_stale || !asset.draft.character_sheet_url);

function DraftPreview({ asset, zoom }: { asset: Asset; zoom: (url: string) => void }) {
  const urls = asset.kind === "style" ? (asset.draft.demo_image_urls as string[] | undefined) ?? []
    : asset.draft.character_sheet_url ? [String(asset.draft.character_sheet_url)] : (asset.draft.image_urls as string[] | undefined) ?? [];
  return <div className="space-y-3 text-sm">
    {urls.length > 0 && <div className={`grid gap-1.5 ${urls.length > 1 ? "grid-cols-2" : ""}`}>
      {urls.map((url, i) => <button type="button" key={url} onClick={() => zoom(url)}
        className={`relative cursor-zoom-in overflow-hidden rounded-xl bg-slate-100 dark:bg-slate-900 ${asset.draft.image_aspect_ratio === "9:16" ? "aspect-[9/16] max-h-64 justify-self-center w-full" : "aspect-video"}`}>
        <Image src={url} alt={`${asset.draft.name} preview ${i + 1}`} fill unoptimized className="object-contain" />
      </button>)}
    </div>}
    {Object.entries(FIELD_LABEL).filter(([key]) => asset.draft[key]).map(([key, label]) => {
      const text = String(asset.draft[key]);
      const limit = key === "description" ? (asset.kind === "character" ? 500 : asset.kind === "style" ? 150 : undefined) : WORD_LIMIT[key];
      const heading = <>{label} {limit && <span className={MUTED}>· {text.trim().split(/\s+/).length}/{limit} words</span>}</>;
      const content = <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed">{text}</p>;
      return key === "description" ? <div key={key}><strong>{heading}</strong>{content}</div> :
        <details key={key} className="border-t border-slate-100 pt-2 dark:border-white/10"><summary className="cursor-pointer text-xs font-semibold">{heading}</summary>{content}</details>;
    })}
  </div>;
}

export default function LibraryWorkspaceChat({ userId, requireAuth }: { userId?: string; requireAuth: () => boolean }) {
  const { panel, setPanel, attachment, folderRequest, publishSaved } = useLibraryEditor();
  const open = panel === "editor";
  const { balance, setBalance, refreshBalance } = useCreditBalance();
  const [chat, setChat] = useState<Chat | null>(null);
  const currentId = useRef("");
  const [history, setHistory] = useState<Summary[]>([]);
  const [historyPage, setHistoryPage] = useState(0);
  const [moreHistory, setMoreHistory] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [conversation, setConversation] = useState(false);
  const [model, setModel] = useState<keyof typeof MODELS>("gpt-6-luna");
  const [instruction, setInstruction] = useState("");
  const [pastes, setPastes] = useState<StagedImage[]>([]);
  const objectUrls = useRef(new Set<string>());
  const [active, setActive] = useState("");
  const [applyBlocked, setApplyBlocked] = useState<string[]>([]);
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [syncNeeded, setSyncNeeded] = useState(false);
  const [zoom, setZoom] = useState("");
  const [dragging, setDragging] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Summary | null>(null);
  const [renaming, setRenaming] = useState<Summary | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const busy = useRef(false);
  const seen = useRef(0);
  const scroll = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const locked = Boolean(pending || chat?.busy || syncNeeded);
  const activeAsset = chat?.assets.find((asset) => asset.id === active) ?? chat?.assets[0];
  const lowBalance = balance !== null && balance < MODELS[model].cost;
  const canApply = !!activeAsset?.can_apply && !applyBlocked.includes(activeAsset.id);
  const saveNeedsCredits = !!activeAsset && needsSheet(activeAsset) && balance !== null && balance < IMAGE_COST;

  const loadHistory = useCallback(async (page = 0) => {
    const data: { items: Summary[]; has_more: boolean } = await authFetch(`/library-workspaces?page=${page}`).then((res) => res.json());
    setHistory((prev) => page ? [...prev, ...data.items.filter((item) => !prev.some(({ id }) => id === item.id))] : data.items);
    setHistoryPage(page);
    setMoreHistory(data.has_more);
  }, []);

  useEffect(() => {
    const urls = objectUrls.current;
    return () => { urls.forEach((url) => URL.revokeObjectURL(url)); urls.clear(); };
  }, []);

  useEffect(() => {
    const region = scroll.current;
    if (region) region.scrollTop = conversation ? region.scrollHeight : 0;
  }, [chat?.id, chat?.revision, active, conversation, showHistory]);

  const switchChat = useCallback((next: Chat | null) => {
    currentId.current = next?.id ?? "";
    setChat(next); setActive(""); setInstruction(""); setShowHistory(false);
    setConversation(false); setSyncNeeded(false); setApplyBlocked([]); setError(""); setNotice("");
    objectUrls.current.forEach((url) => URL.revokeObjectURL(url));
    objectUrls.current.clear(); setPastes([]);
  }, []);

  // Only GETs here. A lease can outlive the original tab; never replay a paid
  // mutation to check its result. Stop polling after a minute or a read failure.
  useEffect(() => {
    if (!chat?.busy || syncNeeded || showHistory || !open) return;
    const id = chat.id;
    let stopped = false;
    let checks = 0;
    const deadline = Date.now() + 60_000;
    let timer: number;
    const check = async () => {
      try {
        const next = await readChat(id);
        if (stopped || currentId.current !== id) return;
        if (!next.busy) {
          setChat(next); setError(""); setNotice("Drafts updated."); void refreshBalance();
        } else if (++checks < 12 && Date.now() + 5000 < deadline) timer = window.setTimeout(check, 5000);
        else setSyncNeeded(true);
      } catch { if (!stopped) setSyncNeeded(true); }
    };
    timer = window.setTimeout(check, 3000);
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [chat?.busy, chat?.id, syncNeeded, showHistory, open, refreshBalance]);

  const perform = useCallback(async (label: string, action: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true; setPending(label); setError(""); setNotice("");
    try { await action(); } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Try again.");
      void refreshBalance();
      // A failed claim handler still advances the revision. Re-read it before
      // enabling Save as new, without erasing the user's prompt or starting work.
      const id = currentId.current;
      if (id) {
        try { setChat(await readChat(id)); setSyncNeeded(false); }
        catch { setSyncNeeded(true); }
      }
    } finally { busy.current = false; setPending(""); }
  }, [refreshBalance]);

  const ensure = useCallback(async () => {
    if (chat) return chat;
    const created: Chat = await post("/library-workspaces", {});
    currentId.current = created.id; setChat(created);
    return created;
  }, [chat]);

  const attach = useCallback((item: Attachment) => {
    if (!requireAuth() || locked) return;
    void perform("Attaching…", async () => {
      const current = await ensure();
      const next: Chat = await post(`/library-workspaces/${current.id}/attachments`, { revision: current.revision, ...item });
      setChat(next); setActive(next.assets.at(-1)?.id ?? ""); setConversation(false); setShowHistory(false);
    });
  }, [ensure, locked, perform, requireAuth]);

  useEffect(() => {
    if (!attachment || seen.current === attachment.requestId || locked) return;
    const timer = window.setTimeout(() => { seen.current = attachment.requestId; attach(attachment); }, 0);
    return () => window.clearTimeout(timer);
  }, [attachment, attach, locked]);

  const seenFolder = useRef(0);
  useEffect(() => {
    if (!folderRequest || seenFolder.current === folderRequest.serial || locked) return;
    const timer = window.setTimeout(() => {
      seenFolder.current = folderRequest.serial;
      if (!requireAuth()) return;
      void perform("Opening folder workspace…", async () => {
        const created: Chat = await post("/library-workspaces", {});
        currentId.current = created.id; setChat(created);
        const next: Chat = await post(`/library-workspaces/${created.id}/folder`, { revision: created.revision, folder_id: folderRequest.id });
        setChat(next); setActive(next.assets[0]?.id ?? ""); setConversation(false); setShowHistory(false);
        setInstruction(""); setNotice("Folder context and reference sheets attached. Apply to folder updates text for future videos and leaves images unchanged.");
      });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [folderRequest, locked, perform, requireAuth]);

  const stageImages = (files: File[]) => {
    if (!requireAuth() || locked) return;
    const images = files.filter((item) => item.type.startsWith("image/"));
    if (images.length + pastes.length + (chat?.references.length ?? 0) > 8) {
      setError("Keep up to eight reference images. Remove one before adding more."); return;
    }
    if (images.some((item) => !["image/png", "image/jpeg", "image/webp"].includes(item.type) || item.size > 10 * 1024 * 1024)) {
      setError("Choose PNG, JPEG or WebP images up to 10 MB each."); return;
    }
    const staged = images.map((file) => {
      const url = URL.createObjectURL(file); objectUrls.current.add(url);
      return { id: crypto.randomUUID(), file, url };
    });
    setPastes((prev) => [...prev, ...staged]); setError(""); setShowHistory(false);
  };
  const removeStaged = (image: StagedImage) => {
    URL.revokeObjectURL(image.url); objectUrls.current.delete(image.url);
    setPastes((prev) => prev.filter((item) => item.id !== image.id));
  };
  const paste = (event: ClipboardEvent) => {
    const fromItems = Array.from(event.clipboardData.items).filter((item) => item.kind === "file" && item.type.startsWith("image/"))
      .map((item) => item.getAsFile()).filter((item): item is File => !!item);
    // Some clipboard implementations expose the same image in both lists.
    const images = fromItems.length ? fromItems : Array.from(event.clipboardData.files).filter((item) => item.type.startsWith("image/"));
    if (images.length) { event.preventDefault(); stageImages(images); }
  };
  const addFiles = async (files: File[]) => {
    if (!files.length || locked) return;
    if (files.some((item) => item.type.startsWith("image/"))) { stageImages(files); return; }
    try { attach({ kind: "style", source: "file", style: parseStyleTemplateImport(await files[0].text()) }); }
    catch (err) { setError(err instanceof Error ? err.message : "Check the style file."); }
  };
  const drop = (event: DragEvent) => {
    event.preventDefault(); setDragging(false);
    if (locked) return;
    const card = event.dataTransfer.getData(DRAG_TYPE);
    if (card) {
      try {
        const item = JSON.parse(card) as Attachment;
        attach({ kind: item.kind, source: "library", identifier: item.identifier });
      } catch { setError("Choose a sheet from one of your studio libraries."); }
    } else void addFiles(Array.from(event.dataTransfer.files));
  };

  // Only an explicit Send click or keyboard shortcut can start a model call.
  const send = () => {
    if (locked || !instruction.trim() || lowBalance || !requireAuth()) return;
    void perform("Updating drafts and preparing previews…", async () => {
      let current = await ensure();
      for (const image of pastes) {
        const body = new FormData();
        body.append("revision", String(current.revision)); body.append("role", "reference");
        body.append("name", image.file.name.replace(/\.[^.]+$/, "").slice(0, 200) || "Reference");
        body.append("sheet", image.file);
        current = await authFetch(`/library-workspaces/${current.id}/uploads`, { method: "POST", body }).then((res) => res.json());
        setChat(current); removeStaged(image);
      }
      const response: Reply = await post(`/library-workspaces/${current.id}/messages`, {
        revision: current.revision, instruction, model, auto_render: !current.folder_id, active_asset_id: activeAsset?.id,
      });
      setChat(response.chat); setInstruction("");
      const reply = response.chat.messages.at(-1);
      const changed = reply?.asset_changes ?? [];
      if (changed.length) {
        setActive(changed.find((group) => group.id === activeAsset?.id)?.id ?? changed[0].id);
        setNotice(`${changed.length} ${changed.length === 1 ? "draft" : "drafts"} updated · ${reply?.credits} credits`);
      }
      setConversation(!changed.length);
      if (response.credits_remaining !== undefined) setBalance(response.credits_remaining);
    });
  };

  const save = (asset: Asset, mode: "apply" | "copy") => void perform(mode === "apply" ? "Applying changes…" : "Saving a new copy…", async () => {
    if (!chat) return;
    let response: Reply;
    try {
      response = await post(`/library-workspaces/${chat.id}/assets/${asset.id}/save`, {
        revision: chat.revision, mode, render_if_stale: needsSheet(asset),
      });
    } catch (err) {
      if (err instanceof ApiRequestError && err.code === "LIBRARY_ORIGINAL_CHANGED") {
        setApplyBlocked((ids) => [...ids, asset.id]);
      }
      throw err;
    }
    setApplyBlocked((ids) => ids.filter((id) => id !== asset.id));
    setChat(response.chat);
    if (response.credits_remaining !== undefined) setBalance(response.credits_remaining);
    if (response.item) { publishSaved(asset.kind, response.item); setNotice("Saved to your library. Existing projects are unchanged."); }
    else if (chat.folder_id && mode === "apply") setNotice("Text applied to the folder. Images and existing videos are unchanged.");
  });

  const remove = (kind: "assets" | "references", id: string) => void perform("Removing…", async () => {
    if (!chat) return;
    const res = await authFetch(`/library-workspaces/${chat.id}/${kind}/${id}?revision=${chat.revision}`, { method: "DELETE" });
    setChat(await res.json());
  });

  const moreDemos = (asset: Asset) => void perform("Creating two different demos…", async () => {
    if (!chat) return;
    const response: Reply = await post(`/library-workspaces/${chat.id}/assets/${asset.id}/previews`, { revision: chat.revision, count: 2, append: true });
    setChat(response.chat);
    if (response.credits_remaining !== undefined) setBalance(response.credits_remaining);
  });

  return <aside id="studio-editor-panel" aria-labelledby="studio-editor-heading" onDragOver={(event) => { if (event.dataTransfer.types.length) { event.preventDefault(); setDragging(!locked); } }} onDragLeave={() => setDragging(false)} onDrop={drop}
    className={`min-h-0 min-w-0 flex-1 ${open ? "block" : "hidden"}`}>
    <div className="relative flex h-full min-h-0 w-full max-w-full flex-col overflow-hidden border-slate-200 bg-white text-slate-900 dark:border-white/10 dark:bg-slate-950 dark:text-slate-100 lg:border-l">
      {dragging && <div className="pointer-events-none absolute inset-0 z-20 grid place-items-center bg-brand-50/95 text-sm font-semibold text-brand-700 dark:bg-slate-950/95 dark:text-brand-200">Drop a sheet, template, or image</div>}
      <header className="flex items-center justify-between gap-2 border-b border-slate-200 px-3 py-3 dark:border-white/10">
        <div className="min-w-0"><h2 id="studio-editor-heading" tabIndex={-1} className="flex items-center gap-1.5 text-sm font-bold focus:outline-none"><Sparkles className="size-4 text-brand-500" />AI Editor</h2><p className={MUTED}>Edit characters, objects, locations, and styles.</p>{chat && <p className={`truncate font-medium ${MUTED}`}>{chat.title}</p>}</div>
        <div className="flex shrink-0 gap-1">
          <button type="button" className={SECONDARY} disabled={!userId || !!pending} title="Recent chats" aria-label="Recent chats" aria-pressed={showHistory} onClick={() => {
            if (!showHistory) void perform("Loading chats…", () => loadHistory());
            setShowHistory(!showHistory); setRenaming(null);
          }}>{showHistory ? "Back" : <History className="size-4" />}</button>
          <button type="button" className={SECONDARY} disabled={!!pending} title="New chat" aria-label="New chat" onClick={() => switchChat(null)}><Plus className="size-4" /></button>
          <button type="button" className={SECONDARY} aria-label="Close AI editor" onClick={() => setPanel(null)}><X className="size-4" /></button>
        </div>
      </header>
      {!userId ? <div className="grid flex-1 place-items-center p-6 text-center text-sm"><button type="button" className={PRIMARY} onClick={requireAuth}>Sign in to use the editor</button></div> : <>
        <input ref={file} hidden multiple type="file" accept="image/png,image/jpeg,image/webp,.json,.txt,application/json,text/plain" onChange={(event) => {
          void addFiles(Array.from(event.target.files ?? [])); event.target.value = "";
        }} />
        {!showHistory && chat && (chat.assets.length > 0 || chat.messages.length > 0) && <div className="flex shrink-0 items-center gap-1.5 border-b border-slate-200 p-2 dark:border-white/10" aria-label="Drafts and conversation">
          {chat.assets.length > 2 ? <label className="flex min-w-0 flex-1 items-center gap-1.5">
            <span className={`shrink-0 ${MUTED}`}>Drafts ({chat.assets.length})</span>
            <select aria-label={`Switch draft (${chat.assets.length} drafts)`} className={`${INPUT} min-w-0 flex-1 truncate`}
              value={conversation ? "" : activeAsset?.id ?? ""} onChange={(event) => { setActive(event.target.value); setConversation(false); setNotice(""); }}>
              <option value="" disabled>Choose a draft</option>
              {chat.assets.map((asset, index) => <option key={asset.id} value={asset.id}>
                {index + 1}. {asset.dirty ? "Unsaved · " : ""}{String(asset.draft.name || "Untitled")}
              </option>)}
            </select>
          </label> : <div className="grid min-w-0 flex-1 grid-cols-2 gap-1.5">
            {chat.assets.map((asset) => <button type="button" key={asset.id} aria-pressed={!conversation && asset.id === activeAsset?.id}
              onClick={() => { setActive(asset.id); setConversation(false); setNotice(""); }} title={String(asset.draft.name || "Untitled")}
              className={`${SECONDARY} min-w-0 aria-pressed:border-brand-400 aria-pressed:bg-brand-50 aria-pressed:text-brand-800 dark:aria-pressed:bg-brand-500/20 dark:aria-pressed:text-brand-200`}>
              <span className="truncate">{String(asset.draft.name || "Untitled")}</span>
              {asset.dirty && <span aria-label="Unsaved" title="Unsaved" className="size-1.5 shrink-0 rounded-full bg-amber-500" />}
            </button>)}
          </div>}
          {chat.messages.length > 0 && <button type="button" aria-pressed={conversation} className={`${SECONDARY} shrink-0`} onClick={() => setConversation(!conversation)}><MessageSquare className="size-3.5" />{conversation ? "Hide chat" : "Show chat"}</button>}
        </div>}
        <div ref={scroll} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3">
          {showHistory ? <div className="space-y-2">
            <h3 className="text-xs font-bold uppercase text-slate-500">Recent chats</h3>
            {!pending && !history.length && <p className={MUTED}>No saved conversations yet.</p>}
            {history.map((item) => <div key={item.id} className="flex gap-1">{renaming?.id === item.id ? (
              <form className="flex min-w-0 flex-1 gap-1" onSubmit={(event) => {
                event.preventDefault(); const title = renameValue.trim(); if (!title) return;
                void perform("Renaming chat…", async () => {
                  const renamed: Chat = await authFetch(`/library-workspaces/${item.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title }) }).then((res) => res.json());
                  setHistory((items) => items.map((entry) => entry.id === item.id ? { ...entry, title: renamed.title, kind: "workspace" } : entry));
                  setChat((current) => current?.id === item.id ? renamed : current); setRenaming(null);
                });
              }}>
                <input aria-label={`Rename ${item.title}`} value={renameValue} maxLength={200} autoFocus className={`${INPUT} min-w-0 flex-1`} onChange={(event) => setRenameValue(event.target.value)} />
                <button type="submit" className={PRIMARY} disabled={!renameValue.trim() || !!pending}>Save</button>
                <button type="button" className={SECONDARY} onClick={() => setRenaming(null)}>Cancel</button>
              </form>
            ) : <>
              <button type="button" disabled={!!pending} className={`${SECONDARY} min-w-0 flex-1 justify-between`} onClick={() => void perform("Opening chat…", async () => {
                const opened: Chat = item.kind === "workspace" ? await readChat(item.id) : await post(`/library-workspaces/${item.id}/resume`, {});
                switchChat(opened);
              })}><span className="truncate">{item.title}</span><ChevronRight className="size-3" /></button>
              <button type="button" disabled={!!pending} className={SECONDARY} aria-label={`Rename chat: ${item.title}`} title="Rename chat" onClick={() => { setRenaming(item); setRenameValue(item.title); }}><Pencil className="size-3.5" /></button>
              <button type="button" disabled={!!pending} className={SECONDARY} aria-label={`Delete chat: ${item.title}`} onClick={() => setDeleteTarget(item)}><Trash2 className="size-3.5" /></button>
            </>}</div>)}
            {moreHistory && <button type="button" className={SECONDARY} disabled={!!pending} onClick={() => void perform("Loading chats…", () => loadHistory(historyPage + 1))}>Load older chats</button>}
          </div> : conversation && chat ? <ol className="space-y-2" aria-label="Conversation">
            {chat.messages.map((message, index) => <li key={index} className={`rounded-2xl p-3 text-sm ${message.role === "user" ? "ml-4 bg-brand-50 dark:bg-brand-500/15" : "border border-slate-200 dark:border-white/10"}`}>
              <p className={`mb-1 ${MUTED}`}>{message.role === "user" ? "You" : "AI Editor"}{message.credits ? ` · ${message.credits} credits` : ""}</p>
              <p className="whitespace-pre-wrap break-words">{message.content}</p>
              {message.asset_changes?.map((group) => <details key={group.id} className="mt-2 text-xs"><summary className="cursor-pointer">{group.name}: review changes</summary>{Object.entries(group.changes).map(([key, change]) => <p key={key} className="mt-1 break-words"><strong>{FIELD_LABEL[key] ?? key}: </strong>{change.before || "—"} → {change.after || "—"}</p>)}</details>)}
            </li>)}
          </ol> : activeAsset ? <section aria-label="Current draft">
            <div className="mb-3 flex items-center gap-2">
              <div className="min-w-0"><p className={MUTED}>{{ character: "Character sheet", style: "Style template", object: "Object sheet", location: "Location sheet" }[activeAsset.kind]}{activeAsset.dirty ? " · Unsaved" : ""}</p>
                <h3 className="break-words text-sm font-bold">{String(activeAsset.draft.name || "Untitled")}</h3></div>
              <button type="button" disabled={locked} className={`${SECONDARY} ml-auto shrink-0`} onClick={() => remove("assets", activeAsset.id)}>Detach</button>
            </div>
            <DraftPreview key={activeAsset.id} asset={activeAsset} zoom={setZoom} />
          </section> : <div className="space-y-3 py-4">
            <h3 className="text-base font-semibold">What would you like to create?</h3>
            <p className={`${MUTED} leading-relaxed`}>Describe a new character sheet or style template below. To edit an existing one, drag it here or choose Edit with AI.</p>
            <p className={`${MUTED} leading-relaxed`}>Attach up to eight each of characters, objects, and locations, plus one style. Use the draft switcher to review each one.</p>
          </div>}
        </div>
        {!showHistory && !conversation && activeAsset && chat && <div className="shrink-0 space-y-2 border-t border-slate-200 bg-slate-50 p-2.5 dark:border-white/10 dark:bg-slate-900">
          {needsSheet(activeAsset) && <p className={MUTED}>{saveNeedsCredits ? `You need ${IMAGE_COST} credits to create the sheet and save.` : `This draft needs a new sheet. Saving will create it for ${IMAGE_COST} credits.`}</p>}
          <div className="flex flex-wrap items-center gap-1.5">
            {activeAsset.dirty && <>
              <button type="button" className={canApply ? SECONDARY : PRIMARY} disabled={locked || saveNeedsCredits} onClick={() => save(activeAsset, "copy")}>Save as new{needsSheet(activeAsset) && <><CreditCoinIcon className="size-4 shrink-0" />{IMAGE_COST} credits</>}</button>
              {canApply && <button type="button" className={PRIMARY} disabled={locked || (!chat.folder_id && saveNeedsCredits)} onClick={() => save(activeAsset, "apply")}>{chat.folder_id ? "Apply text to folder" : "Apply changes"}{!chat.folder_id && needsSheet(activeAsset) && <><CreditCoinIcon className="size-4 shrink-0" />{IMAGE_COST} credits</>}</button>}
            </>}
            {activeAsset.kind === "style" && <button type="button" className={SECONDARY} disabled={locked || (balance !== null && balance < 2 * IMAGE_COST)} onClick={() => moreDemos(activeAsset)}><ImagePlus className="size-3.5" />2 more demos <CreditCoinIcon className="size-4 shrink-0" />{2 * IMAGE_COST} credits</button>}
            {activeAsset.dirty && activeAsset.can_apply && <button type="button" className={`ml-auto cursor-pointer underline ${MUTED}`} disabled={locked} onClick={() => void perform("Restoring…", async () => setChat(await post(`/library-workspaces/${chat.id}/assets/${activeAsset.id}/discard`, { revision: chat.revision })))}>Undo edits</button>}
          </div>
        </div>}
        {(pending || (chat?.busy && !showHistory && !syncNeeded)) && <p role="status" className={`flex items-center gap-2 px-3 py-2 ${MUTED}`}><Loader2 className="size-4 animate-spin" />{pending || "Finishing an earlier edit…"}</p>}
        {(error || notice) && <p role={error ? "alert" : "status"} className={`px-3 py-2 text-xs ${error ? "text-red-700 dark:text-red-300" : "text-emerald-700 dark:text-emerald-300"}`}>{error || notice}</p>}
        {syncNeeded && chat && !showHistory && <button type="button" className={SECONDARY} disabled={!!pending} onClick={() => void perform("Checking saved drafts…", async () => {
          const next = await readChat(chat.id); setChat(next); setSyncNeeded(next.busy);
          if (next.busy) setNotice("Still working. Check again shortly.");
        })}>Check saved drafts · free</button>}
        {!showHistory && <footer className="shrink-0 border-t border-slate-200 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] dark:border-white/10">
          {!!chat?.references.length && <details className={`mb-2 ${MUTED}`}><summary className="cursor-pointer">Reference images ({chat.references.length})</summary>
            <div className="flex gap-2 overflow-x-auto py-1">{chat.references.map((ref) => <span key={ref.id} className="relative size-12 shrink-0">
              <button type="button" onClick={() => setZoom(ref.url)} className="relative size-full overflow-hidden rounded-lg"><Image src={ref.url} alt={ref.name} fill unoptimized className="object-cover" /></button>
              <button type="button" disabled={locked} aria-label={`Remove ${ref.name}`} className="absolute right-0 top-0 rounded-full bg-slate-900 p-1 text-white" onClick={() => remove("references", ref.id)}><X className="size-3" /></button>
            </span>)}</div>
          </details>}
          {pastes.length > 0 && <div className="mb-2 flex gap-2 overflow-x-auto">{pastes.map((image) => <span key={image.id} className="relative size-12 shrink-0"><Image src={image.url} alt={image.file.name} fill unoptimized className="rounded-lg border object-cover" /><button type="button" disabled={locked} aria-label={`Remove ${image.file.name}`} className="absolute right-0 top-0 rounded-full bg-slate-900 p-1 text-white" onClick={() => removeStaged(image)}><X className="size-3" /></button></span>)}</div>}
          <textarea aria-label="Ask the AI editor" value={instruction} readOnly={!!pending} onPaste={paste} onChange={(event) => setInstruction(event.target.value)} rows={2} maxLength={4000}
            placeholder={activeAsset ? "Describe a change or ask a question…" : "Create a character sheet or a style template…"}
            className={`${INPUT} w-full resize-none`} onKeyDown={(event) => handleChatEnter(event, send)} />
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <button type="button" disabled={locked} className={SECONDARY} aria-label="Attach images or style file" title="Attach images or style file" onClick={() => file.current?.click()}><Paperclip className="size-4" /></button>
            <select aria-label="AI model" disabled={locked} className={INPUT} value={model} onChange={(event) => setModel(event.target.value as keyof typeof MODELS)}>{Object.entries(MODELS).map(([id, info]) => <option key={id} value={id}>{info.name} · {info.cost} credits</option>)}</select>
            <button type="button" className={`${PRIMARY} ml-auto`} disabled={locked || !instruction.trim() || lowBalance} onClick={send}><ArrowUp className="size-3.5" />Send <CreditCoinIcon className="size-4 shrink-0" />{MODELS[model].cost} + images</button>
          </div>
          <p className={`mt-1.5 ${MUTED}`}>{lowBalance ? "Not enough credits to send." : `${MODELS[model].cost} for text${chat?.folder_id ? " · folder edits preserve reference images" : ` + ${IMAGE_COST} per automatic image. Max ${MODELS[model].cost + IMAGE_COST * MAX_AUTO_IMAGES} credits per send.`}`}</p>
          <p className={`mt-1 ${MUTED}`}>Enter to send · Shift+Enter for a new line</p>
        </footer>}
      </>}
    </div>
    {zoom && <ImageZoomPopUp isOpen onClose={() => setZoom("")} imageUrl={zoom} alt="Reference" />}
    {deleteTarget && <ConformationMessagePopUp isOpen title="Delete this chat?" confirmText="Delete chat" isDestructive confirming={Boolean(pending)} onClose={() => setDeleteTarget(null)} onConfirm={() => {
      const id = deleteTarget.id;
      void perform("Deleting…", async () => {
        try {
          await authFetch(`/library-workspaces/${id}`, { method: "DELETE" });
          if (chat?.id === id) switchChat(null);
          setHistory((items) => items.filter((item) => item.id !== id));
        } finally { setDeleteTarget(null); }
      });
    }} message="This deletes the conversation, reference uploads and draft images. Saved library items and projects stay unchanged." />}
  </aside>;
}
