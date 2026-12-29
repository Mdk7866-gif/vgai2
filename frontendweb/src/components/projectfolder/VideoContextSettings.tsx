"use client";

import { useState } from "react";
import { StudioDialog } from "@/components/StudioContextDialog";
import StudioLoading from "@/components/StudioLoading";
import { authFetch } from "@/lib/api";
import type { Project } from "@/types/project";

export default function VideoContextSettings({ project, close, onSaved }: { project: Project; close: () => void; onSaved: (project: Project) => void }) {
  const [context, setContext] = useState(project.folder_context);
  const [syncConfirmed, setSyncConfirmed] = useState(false);
  const [busy, setBusy] = useState<"save" | "sync">();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function save(action: "save" | "sync") {
    if (busy || (action === "sync" && !syncConfirmed)) return;
    setBusy(action); setError(""); setNotice("");
    try {
      const response = action === "sync" ? await authFetch(`/projects/${project.id}/sync-folder-settings`, { method: "POST" }) :
        await authFetch(`/projects/update/${project.id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ folder_context: context }) });
      const updated: Project = await response.json();
      onSaved(updated); setContext(updated.folder_context); setSyncConfirmed(false);
      setNotice(action === "sync" ? "Project context and style synced." : "Video context saved.");
    } catch (err) { setError(err instanceof Error ? err.message : "Could not save your video settings."); }
    finally { setBusy(undefined); }
  }

  return <StudioDialog title="Video context" close={close} busy={!!busy}>
    <form className="space-y-3" onSubmit={event => { event.preventDefault(); void save("save"); }}>
      <label className="block text-sm font-medium">Context for this video
        <textarea className="mt-1 w-full rounded-xl border border-slate-300 bg-transparent p-2 text-sm dark:border-slate-700" rows={4} maxLength={12000} value={context} disabled={!!busy} onChange={event => setContext(event.target.value)} />
      </label>
      <button type="submit" className="studio-primary" disabled={!!busy || context === project.folder_context}>Save video context</button>
    </form>
    <div className="my-4 space-y-2 rounded-xl border border-slate-300 p-3 dark:border-slate-700">
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={syncConfirmed} disabled={!!busy} onChange={event => setSyncConfirmed(event.target.checked)} className="mt-1" />Replace this video’s context and style with the project’s saved context and default style (if set). Existing scenes and media stay unchanged.</label>
      <button type="button" className="studio-secondary" disabled={!!busy || !syncConfirmed} onClick={() => void save("sync")}>Sync context and style</button>
    </div>
    {busy && <StudioLoading title={busy === "sync" ? "Syncing context and style…" : "Saving video context…"} />}
    {notice && <p role="status" className="text-sm">{notice}</p>}
    {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
  </StudioDialog>;
}
