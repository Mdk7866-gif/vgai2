"use client";

import { useState, type ReactNode } from "react";
import { StudioDialog } from "./StudioContextDialog";

export default function SheetImportReview({ name, description, match, close, busy, onSave, children }: {
  name: string; description: string; match?: { id: string; name: string }; close: () => void; busy: boolean;
  onSave: (name: string, existingId?: string) => Promise<void>; children?: ReactNode;
}) {
  const [mode, setMode] = useState<"update" | "new">(match ? "update" : "new");
  const [draft, setDraft] = useState(name);
  const [error, setError] = useState("");
  return <StudioDialog title="Review sheet import" close={close} busy={busy}>
    <form className="space-y-4" onSubmit={async e => {
      e.preventDefault(); if (busy || !draft.trim()) return;
      setError("");
      try { await onSave(draft.trim(), mode === "update" ? match?.id : undefined); }
      catch (err) { setError(err instanceof Error ? err.message : "Could not save the import."); }
    }}>
      {match && <label className="block space-y-1 text-sm">Import mode<select className="block w-full rounded-lg border bg-transparent p-2" value={mode} onChange={e => setMode(e.target.value === "update" ? "update" : "new")}><option value="update">Update {match.name}</option><option value="new">Create a separate sheet</option></select></label>}
      <label className="block space-y-1 text-sm">Name<input className="block w-full rounded-lg border bg-transparent p-2" value={draft} maxLength={200} required onChange={e => setDraft(e.target.value)} /></label>
      <p className="max-h-36 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border p-2 text-sm">{description}</p>
      {mode === "update" && <p className="text-sm">Existing preview images are kept.</p>}
      {children}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <button className="studio-primary" disabled={busy || !draft.trim()}>{busy ? "Saving…" : mode === "update" ? "Update sheet" : "Import new sheet"}</button>
    </form>
  </StudioDialog>;
}
