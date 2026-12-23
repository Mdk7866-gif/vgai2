"use client";

import { useCallback, useEffect, useId, useRef, useState, type DragEvent, type ReactNode } from "react";
import { ArrowUp, ChevronRight, GripVertical, History, ImagePlus, Loader2, Paperclip, Plus, Sparkles, Trash2, X } from "lucide-react";
import Image from "next/image";
import ConformationMessagePopUp from "@/components/ConformationMessagePopUp";
import ImageZoomPopUp from "@/components/ImageZoomPopUp";
import CreditCoinIcon from "@/components/CreditCoinIcon";
import { useCreditBalance } from "@/context/CreditBalanceContext";
import { authFetch } from "@/lib/api";
import { IMAGE_BASE_CREDIT_COST as IMAGE_COST, LIBRARY_CHAT_TEXT_COST } from "@/lib/credits";
import { parseStyleTemplateImport } from "@/lib/styleTemplateImport";
import type { Character } from "@/types/character";
import type { StyleTemplate } from "@/types/styletemplate";

export type LibraryChatKind = "style" | "character";
export type LibraryChatAttachment = { source: "library" | "starter"; identifier: string };
type Option = { id: string; name: string };
type ChatSummary = { id: string; title: string; updated_at: string };
type Message = {
  role: "user" | "assistant" | "event";
  content: string;
  model?: keyof typeof MODELS;
  credits?: number;
  changes?: Record<string, { before: string | null; after: string | null }>;
  images?: string[];
};
type Draft = {
  name: string;
  description: string;
  image_prompt?: string;
  animation_prompt?: string;
  image_aspect_ratio?: string;
  scene_density?: string;
  best_for?: string | null;
  youtube_title_description_tags_prompt?: string | null;
  youtube_thumbnail_image_prompt?: string | null;
  demo_image_urls?: string[];
  character_sheet_url?: string;
  preview_stale: boolean;
};
type Chat = ChatSummary & { revision: number; draft: Draft; can_apply: boolean; messages: Message[]; busy: boolean };
type Reply<T> = { chat: Chat; credits_remaining?: number; item?: T };

const MODELS = {
  "gpt-6-luna": { name: "GPT-6 Luna", cost: LIBRARY_CHAT_TEXT_COST["gpt-6-luna"] },
  "gpt-6.2-sol": { name: "GPT-6.2 Sol", cost: LIBRARY_CHAT_TEXT_COST["gpt-6.2-sol"] },
} as const;
const DRAG_TYPE = "application/x-vgai-library-item";
const STYLE_PREVIEW_PENDING = "Generating demo images…";
const acceptsDrop = (transfer: DataTransfer) => Array.from(transfer.types).some((type) => type === "Files" || type === DRAG_TYPE);
const FIELD_LABEL: Record<string, string> = {
  name: "Name", description: "Description", image_prompt: "Image prompt", animation_prompt: "Animation prompt",
  image_aspect_ratio: "Aspect ratio", video_aspect_ratio: "Video aspect ratio", scene_density: "Scene density",
  best_for: "Best for", youtube_title_description_tags_prompt: "YouTube metadata prompt",
  youtube_thumbnail_image_prompt: "YouTube thumbnail prompt",
};
const SECONDARY = "inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-white/15 dark:text-slate-200 dark:hover:bg-white/10";
const DELETE_BUTTON = `${SECONDARY} shrink-0 hover:border-red-300 hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-950/50 dark:hover:text-red-300`;
const PRIMARY = "inline-flex items-center justify-center gap-1.5 rounded-lg bg-action px-3 py-2 text-xs font-semibold text-action-foreground hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-50";
const INPUT = "rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-900 dark:border-white/15 dark:bg-slate-900 dark:text-slate-100";
const MUTE = "text-slate-500 dark:text-slate-400";

const post = <T,>(path: string, body: object): Promise<T> => authFetch(path, {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
}).then((res) => res.json());

export function LibraryChatCard({ children, kind, id, name, onAttach, onDragItem }: {
  children: ReactNode; kind: LibraryChatKind; id: string; name: string;
  onAttach: (item: LibraryChatAttachment) => void; onDragItem: () => void;
}) {
  return (
    <div draggable className="flex min-w-0 flex-col gap-2" onDragStart={(event) => {
      event.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ kind, identifier: id }));
      event.dataTransfer.effectAllowed = "copy";
      onDragItem();
    }}>
      <div className="min-w-0 flex-1">{children}</div>
      <button type="button" draggable onClick={() => onAttach({ source: "library", identifier: id })}
        className={`${SECONDARY} self-start lg:cursor-grab lg:active:cursor-grabbing`} aria-label={`Edit ${name} with AI`}
        title="Drag this card to the AI editor, or click to attach it">
        <GripVertical className="hidden size-3.5 text-slate-400 lg:block" aria-hidden="true" />
        <Sparkles className="size-3.5" aria-hidden="true" /> Edit with AI
      </button>
    </div>
  );
}

export function LibraryChatToggle({ onOpen }: { onOpen: () => void }) {
  return <button type="button" data-library-chat-toggle onClick={onOpen} className={`${SECONDARY} px-5 py-2.5 text-sm`}>
    <Sparkles className="size-4 text-brand-600 dark:text-brand-400" /> AI Editor
  </button>;
}

type Props<T> = {
  kind: LibraryChatKind;
  open: boolean | null;
  onClose: () => void;
  userId?: string;
  requireAuth: () => boolean;
  requested: (LibraryChatAttachment & { requestId: number }) | null;
  library: Option[];
  starters: Option[];
  onSaved: (item: T) => void;
};

export default function LibraryAIChat<T extends StyleTemplate | Character>({
  kind, open, onClose, userId, requireAuth, requested, library, starters, onSaved,
}: Props<T>) {
  const headingId = useId();
  const { balance, setBalance, refreshBalance } = useCreditBalance();
  const [chat, setChat] = useState<Chat | null>(null);
  const [history, setHistory] = useState<ChatSummary[]>([]);
  const [historyPage, setHistoryPage] = useState(0);
  const [moreHistory, setMoreHistory] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ChatSummary | null>(null);
  const [model, setModel] = useState<keyof typeof MODELS>("gpt-6-luna");
  const [instruction, setInstruction] = useState("");
  const [count, setCount] = useState(1);
  const [showPreviews, setShowPreviews] = useState(false);
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [zoom, setZoom] = useState("");
  const [selected, setSelected] = useState("");
  const [dragging, setDragging] = useState(false);
  const busy = useRef(false);
  const requestSeen = useRef(0);
  const historyRequest = useRef(0);
  const historyButton = useRef<HTMLButtonElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const path = `/library-chats/${kind}`;
  const isStyle = kind === "style";
  const itemName = isStyle ? "style template" : "character sheet";
  const previewCost = (isStyle ? count : 1) * IMAGE_COST;
  const locked = Boolean(pending || chat?.busy);
  const generatingStyle = isStyle && pending === STYLE_PREVIEW_PENDING;
  const draft = chat?.draft;
  const images = draft?.demo_image_urls ?? (draft?.character_sheet_url ? [draft.character_sheet_url] : []);
  const unavailable = (cost: number) => balance !== null && balance < cost;

  const loadHistory = useCallback(async (page = 0, signal?: AbortSignal) => {
    const requestId = ++historyRequest.current;
    const isCurrent = () => !signal?.aborted && requestId === historyRequest.current;
    setLoadingHistory(true);
    setHistoryError("");
    try {
      const res = await authFetch(`${path}?page=${page}`, { signal });
      const data: { items: ChatSummary[]; has_more: boolean } = await res.json();
      if (!isCurrent()) return;
      setHistory((prev) => page === 0 ? data.items : [...prev, ...data.items.filter((item) => !prev.some(({ id }) => id === item.id))]);
      setHistoryPage(page);
      setMoreHistory(data.has_more);
    } catch (err) {
      if (isCurrent()) setHistoryError(err instanceof Error ? err.message : "Couldn't load chats.");
    } finally {
      if (isCurrent()) setLoadingHistory(false);
    }
  }, [path]);

  useEffect(() => {
    if (!userId) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => void loadHistory(0, controller.signal), 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [userId, loadHistory]);

  useEffect(() => {
    if (open === true && !window.matchMedia("(min-width: 64rem)").matches) {
      closeButton.current?.focus({ preventScroll: true });
    }
  }, [open]);

  useEffect(() => {
    const region = scroll.current;
    if (region) region.scrollTop = region.scrollHeight;
  }, [chat?.id, chat?.messages.length, pending, showHistory, showPreviews]);

  useEffect(() => {
    if (!dragging) return;
    const clear = () => setDragging(false);
    window.addEventListener("dragend", clear);
    window.addEventListener("drop", clear);
    return () => {
      window.removeEventListener("dragend", clear);
      window.removeEventListener("drop", clear);
    };
  }, [dragging]);

  useEffect(() => {
    if (!chat?.busy) return;
    const id = chat.id;
    const controller = new AbortController();
    const timer = window.setInterval(async () => {
      try {
        const next: Chat = await authFetch(`${path}/${id}`, { signal: controller.signal }).then((res) => res.json());
        if (!controller.signal.aborted && !next.busy) {
          setChat((current) => current?.id === id ? next : current);
          void refreshBalance();
          void loadHistory();
        }
      } catch { /* The persisted chat stays available to reload manually. */ }
    }, 4000);
    return () => { window.clearInterval(timer); controller.abort(); };
  }, [chat?.busy, chat?.id, path, loadHistory, refreshBalance]);

  const perform = useCallback(async (label: string, action: () => Promise<void>, recoverId?: string) => {
    if (busy.current) return;
    busy.current = true;
    setPending(label);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Try again.");
      if (recoverId) {
        try {
          const fresh: Chat = await authFetch(`${path}/${recoverId}`).then((res) => res.json());
          setChat(fresh);
        } catch { /* Keep the last visible draft if the network is down. */ }
        void refreshBalance();
      }
    } finally {
      setPending("");
      busy.current = false;
    }
  }, [path, refreshBalance]);

  const openChat = useCallback((next: Chat) => {
    setChat(next);
    setInstruction("");
    setShowHistory(false);
    setShowPreviews(false);
    setCount(1);
    setSelected("");
    const previous = [...next.messages].reverse().find((message) => message.model)?.model;
    setModel(previous ?? "gpt-6-luna");
  }, []);

  const attach = useCallback((item: LibraryChatAttachment) => {
    if (!userId) return;
    void perform("Attaching draft…", async () => {
      openChat(await post<Chat>(path, item));
      void loadHistory();
    });
  }, [userId, perform, openChat, path, loadHistory]);

  useEffect(() => {
    if (!requested || requestSeen.current === requested.requestId || pending) return;
    const timer = window.setTimeout(() => {
      requestSeen.current = requested.requestId;
      attach({ source: requested.source, identifier: requested.identifier });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [requested, attach, pending]);

  const attachFile = (picked: File | undefined) => {
    if (!picked || !requireAuth()) return;
    void perform("Attaching file…", async () => {
      if (isStyle) {
        if (picked.size > 256 * 1024) throw new Error("Choose a style template JSON or TXT file under 256 KB.");
        const style = parseStyleTemplateImport(await picked.text());
        openChat(await post<Chat>(path, { source: "file", style }));
      } else {
        if (picked.size > 10 * 1024 * 1024) throw new Error("Choose a character image up to 10 MB.");
        const body = new FormData();
        body.append("sheet", picked);
        body.append("name", picked.name.replace(/\.[^.]+$/, "").trim().slice(0, 200) || "Character");
        const res = await authFetch(`${path}/upload`, { method: "POST", body });
        openChat(await res.json());
      }
      void loadHistory();
    });
  };

  const drop = (event: DragEvent<HTMLElement>) => {
    if (!acceptsDrop(event.dataTransfer)) return;
    event.preventDefault();
    setDragging(false);
    if (busy.current || !requireAuth()) return;
    // An in-app card takes priority even if a browser also includes image data.
    const card = event.dataTransfer.getData(DRAG_TYPE);
    if (!card) {
      const dropped = event.dataTransfer.files[0];
      if (dropped) attachFile(dropped);
      return;
    }
    try {
      const item = JSON.parse(card);
      if (item.kind !== kind || typeof item.identifier !== "string") throw new Error();
      attach({ source: "library", identifier: item.identifier });
    } catch { setError(`Drop a ${itemName} from this library.`); }
  };

  const run = (action: "messages" | "previews" | "save", label: string, data: object) => {
    if (!chat || locked || busy.current) return;
    if (action === "previews") setShowPreviews(false);
    void perform(label, async () => {
      const response = await post<Reply<T>>(`${path}/${chat.id}/${action}`, { ...data, revision: chat.revision });
      setChat(response.chat);
      if (response.credits_remaining !== undefined) setBalance(response.credits_remaining);
      if (action === "messages") setInstruction("");
      if (response.item) {
        onSaved(response.item);
        setNotice("Saved to your library. Existing projects are unchanged.");
      }
      void loadHistory();
    }, chat.id);
  };

  const confirmDelete = () => {
    if (!deleteTarget || busy.current) return;
    const id = deleteTarget.id;
    void perform("Deleting chat and images…", async () => {
      try {
        await authFetch(`${path}/${id}`, { method: "DELETE" });
        if (chat?.id === id) {
          setChat(null);
          setInstruction("");
          setShowPreviews(false);
          setZoom("");
        }
        setHistory((items) => items.filter((item) => item.id !== id));
        setNotice("Chat deleted. Saved library items are unchanged.");
        void loadHistory();
        window.requestAnimationFrame(() => historyButton.current?.focus({ preventScroll: true }));
      } finally {
        setDeleteTarget(null);
      }
    });
  };

  const send = () => {
    if (!instruction.trim() || unavailable(MODELS[model].cost)) return;
    run("messages", "Editing the draft…", { instruction, model });
  };

  const thumbnails = (urls: string[], label: string) => (
    <div className="mt-2 grid grid-cols-2 gap-1.5">
      {urls.map((url, index) => <button type="button" key={`${index}-${url}`} onClick={() => setZoom(url)}
        aria-label={`Open ${label} ${index + 1}`} className="relative aspect-video overflow-hidden rounded-lg border border-slate-200 bg-slate-100 dark:border-white/10 dark:bg-slate-950">
        <Image src={url} alt={`${label} ${index + 1}`} fill unoptimized className="object-contain" />
      </button>)}
    </div>
  );

  return (
    <aside aria-labelledby={headingId} onDrop={drop}
      onDragOver={(event) => {
        if (acceptsDrop(event.dataTransfer)) {
          event.preventDefault();
          event.dataTransfer.dropEffect = busy.current ? "none" : "copy";
          if (!busy.current) setDragging(true);
        }
      }}
      onDragLeave={(event) => {
        const { left, top, right, bottom } = event.currentTarget.getBoundingClientRect();
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
        if (event.clientX > left && event.clientX < right && event.clientY > top && event.clientY < bottom) return;
        setDragging(false);
      }}
      className={`min-h-0 min-w-0 ${open === false ? "hidden" : open === null ? "hidden lg:block" : "block"}`}>
      <div className="relative isolate flex h-full min-h-0 flex-col overflow-hidden border-slate-200 bg-white dark:border-white/10 dark:bg-surface lg:border-l">
        {dragging && <div className="pointer-events-none absolute inset-0 z-20 grid place-items-center border-2 border-brand-500 bg-brand-50/95 text-sm font-semibold text-brand-700 dark:bg-slate-950/95 dark:text-brand-300">Drop to start a new draft</div>}
        <header className="flex shrink-0 items-start justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-white/10">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="rounded-xl bg-brand-50 p-2 text-brand-600 dark:bg-brand-500/15 dark:text-brand-300"><Sparkles className="size-4" /></span>
            <div className="min-w-0">
              <h2 id={headingId} className="text-sm font-bold text-slate-900 dark:text-white">{isStyle ? "Style AI Editor" : "Character AI Editor"}</h2>
              <p className={`truncate text-xs ${MUTE}`}>{chat?.title ?? "Edit a draft before saving"}</p>
            </div>
          </div>
          <div className="flex items-center gap-1">
            {userId && <>
              <button ref={historyButton} type="button" aria-label="Chat history" aria-pressed={showHistory} title="Chat history" className={SECONDARY} disabled={Boolean(pending)} onClick={() => setShowHistory(!showHistory)}><History className="size-4" /></button>
              <button type="button" aria-label="New chat" title="New chat" className={SECONDARY} disabled={Boolean(pending)} onClick={() => {
                setChat(null); setInstruction(""); setShowHistory(false); setShowPreviews(false); setSelected(""); setError(""); setNotice(""); setModel("gpt-6-luna");
              }}><Plus className="size-4" /></button>
            </>}
            <button ref={closeButton} type="button" aria-label="Close AI editor" title="Close" className={SECONDARY} onClick={() => {
              onClose();
              window.requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-library-chat-toggle]")?.focus({ preventScroll: true }));
            }}><X className="size-4" /></button>
          </div>
        </header>

        {!userId ? (
          <div className="grid flex-1 place-items-center p-6 text-center text-sm">
            <div><p className={`mb-3 ${MUTE}`}>Sign in to edit your {isStyle ? "styles" : "characters"} and pick up your chats later.</p><button type="button" className={PRIMARY} onClick={requireAuth}>Sign in</button></div>
          </div>
        ) : (
          <>
            <input ref={file} type="file" accept={isStyle ? ".json,.txt,application/json,text/plain" : "image/png,image/jpeg,image/webp"}
              className="hidden" onChange={(event) => { attachFile(event.target.files?.[0]); event.target.value = ""; }} />
            <div ref={scroll} role="region" aria-label="Conversation and preview history" tabIndex={0} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4">
              {(!chat || showHistory) && (
                <div className="space-y-4">
                  {!showHistory && <div className="rounded-2xl border border-dashed border-brand-200 bg-brand-50/60 p-4 dark:border-brand-500/30 dark:bg-brand-500/5">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">Start with a {itemName}</p>
                    <p className={`mt-1 text-xs leading-relaxed ${MUTE}`}>
                      <span className="hidden lg:inline">Drag a card here, choose a library item, or </span><span className="lg:hidden">Choose a library item, or </span>attach {isStyle ? "a JSON or TXT template" : "a PNG, JPG, or WebP"}. Your original stays unchanged until you apply the draft.
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <select aria-label={`Choose a ${itemName}`} value={selected} onChange={(event) => setSelected(event.target.value)} className={`${INPUT} min-w-0 flex-1`} disabled={Boolean(pending)}>
                        <option value="">Choose an item…</option>
                        {library.length > 0 && <optgroup label="My library">{library.map((item) => <option key={item.id} value={`library:${item.id}`}>{item.name}</option>)}</optgroup>}
                        {starters.length > 0 && <optgroup label="Starter catalog">{starters.map((item) => <option key={item.id} value={`starter:${item.id}`}>{item.name}</option>)}</optgroup>}
                      </select>
                      <button type="button" className={PRIMARY} disabled={!selected || Boolean(pending)} onClick={() => {
                        const split = selected.indexOf(":");
                        attach({ source: selected.startsWith("library:") ? "library" : "starter", identifier: selected.slice(split + 1) });
                      }}>Attach</button>
                    </div>
                    <button type="button" className={`${SECONDARY} mt-2`} disabled={Boolean(pending)} onClick={() => file.current?.click()}><Paperclip className="size-3.5" /> Attach file</button>
                  </div>}
                  <div>
                    <h3 className={`mb-2 text-xs font-bold uppercase tracking-wider ${MUTE}`}>Recent chats</h3>
                    {loadingHistory && !history.length && <p className={`text-xs ${MUTE}`}>Loading chats…</p>}
                    {!history.length && !historyError && !loadingHistory && <p className={`text-xs ${MUTE}`}>Your saved chats will appear here.</p>}
                    {historyError && <p role="alert" className="text-xs text-red-600 dark:text-red-400">{historyError} <button type="button" className="underline" onClick={() => void loadHistory()}>Retry</button></p>}
                    <ul className="space-y-1">
                      {history.map((item) => <li key={item.id} className="flex gap-1.5">
                        <button type="button" className={`${SECONDARY} min-w-0 flex-1 justify-between text-left`} disabled={Boolean(pending)} onClick={() => void perform("Opening chat…", async () => {
                          openChat(await authFetch(`${path}/${item.id}`).then((res) => res.json()));
                        })}>
                          <span className="min-w-0 truncate">{item.title}</span><time className={`ml-auto shrink-0 font-normal ${MUTE}`} dateTime={item.updated_at}>{new Date(item.updated_at).toLocaleDateString()}</time><ChevronRight className="size-3 shrink-0" />
                        </button>
                        <button type="button" className={DELETE_BUTTON} aria-label={`Delete chat: ${item.title}`} title="Delete chat"
                          disabled={Boolean(pending || (chat?.id === item.id && chat.busy))} onClick={() => setDeleteTarget(item)}>
                          <Trash2 className="size-3.5" aria-hidden="true" />
                        </button>
                      </li>)}
                    </ul>
                    {moreHistory && <button type="button" className={`${SECONDARY} mt-2`} disabled={loadingHistory} onClick={() => void loadHistory(historyPage + 1)}>{loadingHistory ? "Loading…" : "Load older chats"}</button>}
                  </div>
                </div>
              )}
              {draft && !showHistory && (
                <>
                  <div className="mb-3 space-y-2 rounded-2xl border border-slate-200 bg-slate-50 p-3 dark:border-white/10 dark:bg-slate-950/40">
                    <div className="flex items-center gap-2">
                      <Paperclip className={`size-3.5 shrink-0 ${MUTE}`} />
                      <p className="min-w-0 truncate text-sm font-semibold" title={draft.name}>{draft.name}</p>
                      <span className="ml-auto rounded-full bg-brand-100 px-2 py-0.5 text-[10px] font-bold uppercase text-brand-700 dark:bg-brand-500/20 dark:text-brand-300">Draft</span>
                      <button type="button" className={DELETE_BUTTON} aria-label="Delete this chat" title="Delete chat" disabled={locked} onClick={() => setDeleteTarget(chat)}>
                        <Trash2 className="size-3.5" aria-hidden="true" />
                      </button>
                    </div>
                    <details className={`text-xs ${MUTE}`}>
                      <summary className="cursor-pointer font-semibold">View current {isStyle ? "template" : "character brief"}</summary>
                      {Object.entries(FIELD_LABEL).filter(([key]) => key !== "name" && key !== "video_aspect_ratio" && draft[key as keyof Draft]).map(([key, label]) => (
                        <div key={key} className="mt-2"><p className="font-semibold text-slate-700 dark:text-slate-200">{label}</p><p className="whitespace-pre-wrap break-words">{String(draft[key as keyof Draft])}</p></div>
                      ))}
                    </details>
                    {images.length > 0 && thumbnails(images, isStyle ? "Demo image" : "Character sheet")}
                    {draft.preview_stale && <p className="text-xs text-amber-800 dark:text-amber-300">{isStyle ? "Existing previews are from an earlier version of this draft." : "Render the sheet to preview the latest brief before saving."}</p>}
                  </div>
                  {!chat.messages.length && <p className={`px-1 pb-3 text-xs leading-relaxed ${MUTE}`}>{isStyle ? "Try: ‘Make the lighting feel warmer and keep the same animation style.’" : "Try: ‘Give the character a blue raincoat, but keep their face and hairstyle.’"}</p>}
                  <ol className="space-y-3" aria-label="Chat messages">
                    {chat.messages.map((message, index) => (
                      <li key={index} className={`rounded-2xl p-3 text-sm ${message.role === "user" ? "ml-5 bg-brand-50 dark:bg-brand-500/15" : "mr-3 border border-slate-200 dark:border-white/10"}`}>
                        <div className={`mb-1 flex items-center justify-between gap-2 text-[11px] font-semibold ${MUTE}`}>
                          <span>{message.role === "user" ? "You" : message.model ? MODELS[message.model]?.name ?? "AI editor" : "Preview"}</span>
                          {message.credits !== undefined && <span>{message.credits} {message.credits === 1 ? "credit" : "credits"}</span>}
                        </div>
                        <p className="whitespace-pre-wrap break-words leading-relaxed text-slate-800 dark:text-slate-100">{message.content}</p>
                        {message.changes && Object.keys(message.changes).length > 0 && <details className={`mt-2 text-xs ${MUTE}`}>
                          <summary className="cursor-pointer font-semibold text-brand-700 dark:text-brand-300">Review changes ({Object.keys(message.changes).length})</summary>
                          {Object.entries(message.changes).map(([key, change]) => <div key={key} className="mt-2 space-y-1">
                            <p className="font-bold text-slate-700 dark:text-slate-200">{FIELD_LABEL[key] ?? key}</p>
                            <p className="whitespace-pre-wrap break-words rounded bg-rose-50 p-1.5 dark:bg-rose-950/40"><strong>Before: </strong>{change.before || "—"}</p>
                            <p className="whitespace-pre-wrap break-words rounded bg-emerald-50 p-1.5 dark:bg-emerald-950/40"><strong>After: </strong>{change.after || "—"}</p>
                          </div>)}
                        </details>}
                        {message.images?.length ? thumbnails(message.images, "Generated preview") : null}
                      </li>
                    ))}
                  </ol>
                </>
              )}
              {(pending || chat?.busy) && <div role="status" className={`mt-3 rounded-xl border border-slate-200 p-3 text-xs dark:border-white/10 ${MUTE}`}>
                <p className="flex items-center gap-2 font-medium"><Loader2 className="size-4 motion-safe:animate-spin" />
                  {generatingStyle ? count > 1 ? `Rendering ${count} demos in parallel…` : "Rendering a demo image…" : pending || "Finishing work from another tab…"}
                </p>
                {generatingStyle && <>
                  <div aria-hidden="true" className="mt-2 grid grid-cols-2 gap-2">
                    {Array.from({ length: count }, (_, index) => <div key={index} className="aspect-video rounded-lg bg-slate-100 motion-safe:animate-pulse dark:bg-white/10" />)}
                  </div>
                  <p className="mt-2">The gallery appears when all renders finish.</p>
                </>}
              </div>}
            </div>
            {(error || notice) && <p role={error ? "alert" : "status"} className={`shrink-0 px-4 py-1.5 text-xs ${error ? "text-red-700 dark:text-red-300" : "text-emerald-700 dark:text-emerald-300"}`}>{error || notice}</p>}
            {chat && draft && !showHistory && (
              <footer className="shrink-0 border-t border-slate-200 dark:border-white/10">
                <div className="max-h-[38dvh] space-y-2 overflow-y-auto overscroll-contain px-4 py-3">
                {(isStyle ? Boolean(draft.image_prompt) : Boolean(draft.description)) && (
                  <div>
                    <button type="button" className={`${SECONDARY} text-brand-700 dark:text-brand-300`} aria-expanded={showPreviews} disabled={locked} onClick={() => setShowPreviews(!showPreviews)}>
                      <ImagePlus className="size-3.5" /> {isStyle ? "Generate demo images" : "Render character sheet"}
                    </button>
                    {showPreviews && <div className="mt-2 rounded-xl bg-slate-50 p-2 dark:bg-slate-950/50">
                      <p className={`mb-2 text-xs ${MUTE}`}>{isStyle ? "Demos render in parallel. A new batch replaces the draft gallery; earlier images stay in chat history." : "Uses the attached sheet as a reference and applies your latest brief."}</p>
                      <div className="flex flex-wrap items-center gap-2">
                        {isStyle && <select aria-label="Number of demo images" className={INPUT} value={count} onChange={(event) => setCount(Number(event.target.value))} disabled={locked}>
                          {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n} {n === 1 ? "image" : "images"}</option>)}
                        </select>}
                        <button type="button" className={PRIMARY} disabled={locked || unavailable(previewCost)} onClick={() => run("previews", isStyle ? STYLE_PREVIEW_PENDING : "Rendering character sheet…", { count: isStyle ? count : 1 })}>
                          Generate · {previewCost} credits
                        </button>
                        {unavailable(previewCost) && <span className="text-xs text-red-700 dark:text-red-300">Not enough credits</span>}
                      </div>
                    </div>}
                  </div>
                )}
                <form onSubmit={(event) => { event.preventDefault(); send(); }}>
                  <textarea aria-label="What would you like to change?" placeholder="What would you like to change?" maxLength={4000} rows={2}
                    className={`${INPUT} block w-full resize-none text-sm`} value={instruction} disabled={locked} onChange={(event) => setInstruction(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) { event.preventDefault(); send(); }
                    }} />
                  <div className="mt-1 flex flex-wrap items-center justify-between gap-1.5">
                    <select aria-label="AI model, medium reasoning" title="Both models use medium reasoning" className={`${INPUT} max-w-full text-xs`} value={model} disabled={locked} onChange={(event) => setModel(event.target.value as keyof typeof MODELS)}>
                      {Object.entries(MODELS).map(([id, info]) => <option key={id} value={id}>{info.name} · {info.cost} credits</option>)}
                    </select>
                    <button type="submit" className={PRIMARY} disabled={locked || !instruction.trim() || unavailable(MODELS[model].cost)}>
                      <ArrowUp className="size-3.5" /> Send · {MODELS[model].cost} credits
                    </button>
                  </div>
                </form>
                </div>
                <div role="group" aria-label="Draft save actions" className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2.5 dark:border-white/10 dark:bg-slate-950/30">
                  <span className={`flex items-center gap-1 text-xs ${MUTE}`}><CreditCoinIcon className="size-3.5" /> {balance === null ? "Credits" : `${balance} available`}</span>
                  <div className="ml-auto flex flex-wrap gap-1.5">
                    {chat.can_apply && <button type="button" className={SECONDARY} disabled={locked || (!isStyle && (draft.preview_stale || !draft.description))} onClick={() => run("save", "Applying to the library…", { mode: "apply" })}>Apply to original</button>}
                    <button type="button" className={SECONDARY} disabled={locked || (!isStyle && (draft.preview_stale || !draft.description))} onClick={() => run("save", "Saving a new library copy…", { mode: "copy" })}>Save as new</button>
                  </div>
                </div>
              </footer>
            )}
          </>
        )}
      </div>
      {zoom && <ImageZoomPopUp isOpen onClose={() => setZoom("")} imageUrl={zoom} alt="Draft preview" />}
      {userId && deleteTarget && <ConformationMessagePopUp isOpen title="Delete this chat?" confirmText="Delete chat" isDestructive
        message={`This permanently deletes “${deleteTarget.title}”, its conversation and its chat images. Saved library items and existing projects will not change.`}
        confirming={Boolean(pending)} onClose={() => setDeleteTarget(null)} onConfirm={confirmDelete} />}
    </aside>
  );
}
