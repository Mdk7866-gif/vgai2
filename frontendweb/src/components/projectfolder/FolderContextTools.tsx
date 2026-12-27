"use client";

import { useRef, useState } from "react";
import { Copy, FileUp } from "lucide-react";
import StudioContextDialog, { StudioDialog } from "@/components/StudioContextDialog";
import { authFetch } from "@/lib/api";
import { useProjects } from "@/context/ProjectsContext";

interface Bundle {
  format: "vgai2-folder-context";
  version: 1;
  context: string;
  characters: { name: string; id: string }[];
  style: { name: string; id: string } | null;
  objects: { name: string; id: string }[];
  locations: { name: string; id: string }[];
}
interface ExportReply { bundle: Bundle; images: { url: string; label: string }[] }
const editable = (value: unknown): value is Bundle => {
  if (!value || typeof value !== "object") return false;
  const item = value as Bundle;
  const isSheet = (sheet: { id?: unknown; name?: unknown } | null) => !!sheet && typeof sheet.id === "string" && typeof sheet.name === "string";
  return item.format === "vgai2-folder-context" && item.version === 1 && typeof item.context === "string"
    && [item.characters, item.objects, item.locations].every(group => Array.isArray(group) && group.every(isSheet))
    && (item.style === null || isSheet(item.style));
};

export default function FolderContextTools({ folderId }: { folderId: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const { refresh } = useProjects();
  const [exported, setExported] = useState<ExportReply | null>(null);
  const [draft, setDraft] = useState<Bundle | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const path = `/folders/${folderId}/bundle`;
  async function showContext() {
    setBusy(true); setError(""); setNotice("");
    try { setExported(await authFetch(path).then(r => r.json())); }
    catch (err) { setError(err instanceof Error ? err.message : "Could not export folder context."); }
    finally { setBusy(false); }
  }
  async function select(file: File) {
    setError(""); setNotice("");
    try {
      if (file.size > 2_000_000) throw new Error("Folder JSON must be smaller than 2 MB. Attach images separately.");
      const bundle: unknown = JSON.parse(await file.text());
      if (!editable(bundle)) throw new Error("Choose a vgAI2 folder JSON file exported from this folder.");
      setDraft(bundle);
    } catch (err) { setError(err instanceof Error ? err.message : "Could not read the file."); }
  }
  async function apply() {
    if (!draft || busy) return;
    setBusy(true); setError("");
    try {
      await authFetch(path, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(draft) });
      await refresh(); setDraft(null); setNotice("Folder context applied. Existing videos and library originals were not changed.");
    } catch (err) { setError(err instanceof Error ? err.message : "Could not apply bundle."); }
    finally { setBusy(false); }
  }
  return <div className="space-y-2"><div className="flex flex-wrap gap-2">
    <button type="button" className="studio-secondary" disabled={busy} onClick={() => void showContext()}><Copy className="size-4" />Copy full context</button>
    <button type="button" className="studio-secondary" disabled={busy} onClick={() => ref.current?.click()}><FileUp className="size-4" />Import folder JSON</button>
    <input hidden ref={ref} type="file" accept=".json,application/json" onChange={e => {
      const file = e.target.files?.[0]; e.target.value = ""; if (file) void select(file);
    }} />
  </div>
    {!draft && error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    {notice && <p role="status" className="text-sm">{notice}</p>}
    {exported && <StudioContextDialog title="Copy project folder context" close={() => setExported(null)} images={exported.images}
      text={`This is a vgAI2 video project folder. The context describes a channel, series, or client. References guide continuity across camera views. Follow my request and return only valid JSON in the format below. Preserve each sheet ID and its category. Keep unchanged fields and do not invent IDs or add image URLs. Style prompts are in English; character descriptions are at most 500 words. The updated text and context are applied to this folder for future videos only; existing videos, images, and library originals are preserved.\n\n${JSON.stringify(exported.bundle, null, 2)}`} />}
    {draft && <StudioDialog title="Review folder JSON" busy={busy} close={() => setDraft(null)}>
      <p className="mb-3 text-sm">Apply text updates to this folder. Images, existing videos and library originals stay unchanged.</p>
      <textarea readOnly aria-label="Proposed folder JSON" rows={12} value={JSON.stringify(draft, null, 2)} className="w-full rounded-xl border border-slate-300 bg-transparent p-3 text-sm dark:border-slate-700" />
      {error && <p role="alert" className="mt-2 text-sm text-red-600">{error}</p>}
      <button type="button" disabled={busy} className="studio-primary mt-2" onClick={() => void apply()}>{busy ? "Applying…" : "Apply to folder"}</button>
    </StudioDialog>}
  </div>;
}
