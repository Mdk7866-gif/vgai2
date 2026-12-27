"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUp, CircleHelp, Loader2, X } from "lucide-react";
import CreditCoinIcon from "@/components/CreditCoinIcon";
import { useCreditBalance } from "@/context/CreditBalanceContext";
import { authFetch } from "@/lib/api";
import { handleChatEnter } from "@/lib/chatComposer";
import { STUDIO_HELP_CREDIT_COST } from "@/lib/credits";

type HelpTurn = { question: string; answer: string };
type Reply = { answer: string; credits_remaining: number };
const MAX_VISIBLE_TURNS = 25;
const PAGES: Record<string, string> = {
  "/": "Overview", "/characters": "Characters", "/style_templates": "Style Templates",
  "/folders": "Project folders", "/objects": "Objects", "/locations": "Locations",
  "/generate_script": "Generate Scripts", "/profile": "Profile", "/pricing": "Pricing",
};
const EXAMPLES = ["How do I split a script into scenes?", "How do I create a character sheet?", "Credits kaise use hote hain?"];

export default function StudioHelp({ open, pathname, userId, requireAuth, onClose }: {
  open: boolean; pathname: string; userId?: string; requireAuth: () => boolean; onClose: () => void;
}) {
  const { balance, setBalance, refreshBalance } = useCreditBalance();
  const [turns, setTurns] = useState<HelpTurn[]>([]);
  const [question, setQuestion] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const lowBalance = balance !== null && balance < STUDIO_HELP_CREDIT_COST;

  useEffect(() => {
    if (open && transcript.current) transcript.current.scrollTop = transcript.current.scrollHeight;
  }, [open, turns, pending]);

  useEffect(() => () => request.current?.abort(), []);

  const send = async () => {
    const text = question.trim();
    if (!text || !userId || request.current || lowBalance) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError("");
    try {
      const page = pathname.startsWith("/project_folder/") ? "Project workspace" : pathname.startsWith("/folders/") ? "Project folders" : PAGES[pathname];
      const res = await authFetch("/studio-help/messages", {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: controller.signal,
        body: JSON.stringify({ question: text, history: turns.slice(-3), page }),
      });
      const reply: Reply = await res.json();
      if (controller.signal.aborted) return;
      setTurns((previous) => [...previous, { question: text, answer: reply.answer }].slice(-MAX_VISIBLE_TURNS));
      setQuestion("");
      setBalance(reply.credits_remaining);
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(err instanceof Error ? err.message : "Could not get an answer. Try again.");
        void refreshBalance();
      }
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setPending(false);
    }
  };

  return <section id="studio-help-panel" aria-labelledby="studio-help-heading" className={`${open ? "flex" : "hidden"} min-h-0 flex-1 flex-col bg-white dark:bg-slate-950`}>
    <header className="flex items-start justify-between gap-3 border-b border-slate-200 p-3 dark:border-white/10">
      <div>
        <h2 id="studio-help-heading" tabIndex={-1} className="flex items-center gap-1.5 text-sm font-bold focus:outline-none"><CircleHelp className="size-4 text-brand-500" /> vgAI2 Help</h2>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Ask how vgAI2 works in English, Hindi, or Hinglish.</p>
      </div>
      <button type="button" aria-label="Close Help" onClick={onClose} className="rounded-lg border border-slate-200 p-1.5 hover:bg-slate-100 dark:border-white/15 dark:hover:bg-white/10"><X className="size-4" /></button>
    </header>
    <div ref={transcript} className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-3" role="log" aria-label="Help conversation">
      {!turns.length && <div className="space-y-3 rounded-xl border border-slate-200 p-3 text-sm dark:border-white/10">
        <p className="font-semibold">What would you like help with?</p>
        <p className="text-xs text-slate-500 dark:text-slate-400">Help explains the website and cannot make changes to your projects. This conversation clears when you refresh.</p>
        {!!userId && <div className="flex flex-col gap-2">{EXAMPLES.map((example) => <button type="button" key={example} disabled={pending} onClick={() => { setQuestion(example); composer.current?.focus(); }} className="rounded-lg border border-slate-200 px-2 py-1.5 text-left text-xs hover:bg-slate-100 disabled:opacity-50 dark:border-white/15 dark:hover:bg-white/10">{example}</button>)}</div>}
      </div>}
      {turns.map(({ question, answer }, index) => <div key={index} className="space-y-2 text-sm">
        <p className="ml-4 whitespace-pre-wrap break-words rounded-xl bg-brand-50 p-3 dark:bg-brand-500/15"><span className="mb-1 block text-xs font-semibold">You</span>{question}</p>
        <p className="whitespace-pre-wrap break-words rounded-xl border border-slate-200 p-3 dark:border-white/10"><span className="mb-1 block text-xs font-semibold">vgAI2 Help</span>{answer}</p>
      </div>)}
      {pending && <p role="status" className="flex items-center gap-2 text-xs"><Loader2 className="size-4 animate-spin" /> Finding an answer…</p>}
    </div>
    <footer className="space-y-2 border-t border-slate-200 p-3 dark:border-white/10">
      {error && <p role="alert" className="text-xs text-red-700 dark:text-red-300">{error}</p>}
      {userId ? <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void send(); }}>
        <textarea ref={composer} aria-label="Ask vgAI2 Help" value={question} readOnly={pending} onChange={(event) => setQuestion(event.target.value)}
          onKeyDown={(event) => handleChatEnter(event, () => { void send(); })}
          maxLength={1200} rows={2} placeholder="Ask a question about vgAI2…" className="w-full resize-none rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm dark:border-white/15 dark:bg-slate-900" />
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-slate-500 dark:text-slate-400">{lowBalance ? "Not enough credits to send." : "Luna · Enter to send · Shift+Enter for a new line"}</p>
          <button type="submit" disabled={!question.trim() || pending || lowBalance} className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-action px-3 py-2 text-xs font-semibold text-action-foreground hover:bg-action-hover disabled:opacity-50"><ArrowUp className="size-3.5" /> Send <CreditCoinIcon className="size-4" /> {STUDIO_HELP_CREDIT_COST} credits</button>
        </div>
      </form> : <button type="button" onClick={requireAuth} className="rounded-lg bg-action px-3 py-2 text-xs font-semibold text-action-foreground hover:bg-action-hover">Sign in to ask Help</button>}
    </footer>
  </section>;
}
