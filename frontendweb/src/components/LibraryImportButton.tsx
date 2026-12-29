"use client";

import { useRef, useState } from "react";
import { FileDown } from "lucide-react";
import { CreditCoinIcon } from "@/components/CreditCoinIcon";
import { StudioDialog } from "@/components/StudioContextDialog";
import StudioLoading from "@/components/StudioLoading";
import { useAuth } from "@/context/AuthContext";
import { useCreditBalance } from "@/context/CreditBalanceContext";
import { authFetch } from "@/lib/api";
import { sheetKindLabels, type LibraryKind } from "@/lib/libraryBundle";
import type { ProjectAsset } from "@/lib/projectAssets";

type Issue = { index: number; message: string };
type Reviewed = { index: number; kind: LibraryKind; name: string; images: number; status: "new" | "modified" | "unchanged"; version: string | null; previous_name: string | null };
type Preview = { sheets: Reviewed[]; issues: Issue[]; unit_cost: number };
type Result = { saved: { index: number; item: ProjectAsset }[]; issues: Issue[]; charged: number; unchanged: number[] };
type Choice = "update" | "new" | "skip";

function ImportCost({ amount }: { amount: number }) {
  return <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap"><CreditCoinIcon className="size-4 shrink-0" />{amount} credits</span>;
}

export default function LibraryImportButton({ folderId, kind, onImported }: { folderId: string; kind?: LibraryKind; onImported: (items: ProjectAsset[]) => void }) {
  const { user, requireAuth, loading } = useAuth();
  const { balance, refreshBalance } = useCreditBalance();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File>();
  const [owner, setOwner] = useState<string>();
  const [preview, setPreview] = useState<Preview>();
  const [choices, setChoices] = useState<Record<number, Choice>>({});
  const [result, setResult] = useState<Result>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const endpoint = `/folders/${folderId}/library-imports`;
  const selected = preview?.sheets.filter(sheet => sheet.status !== "unchanged" && choices[sheet.index] !== "skip") ?? [];
  const total = (preview?.unit_cost ?? 0) * selected.length;
  const names = new Map(preview?.sheets.map(row => [row.index, row.name]));
  function close() { setFile(undefined); setPreview(undefined); setResult(undefined); setError(""); setChoices({}); }
  const makeQuery = () => new URLSearchParams(kind ? { kind } : {});

  async function inspect(chosen: File) {
    close(); setFile(chosen); setOwner(user?.id); setBusy(true);
    try {
      if (chosen.size > 80 * 1024 * 1024) throw new Error("Choose a bundle under 80 MB.");
      const data: Preview = await authFetch(`${endpoint}/preview?${makeQuery()}`, { method: "POST", body: chosen }).then(r => r.json());
      setPreview(data);
      setChoices(Object.fromEntries(data.sheets.map(sheet => [sheet.index, sheet.status === "modified" ? "update" : sheet.status === "new" ? "new" : "skip"])));
    } catch (err) { setError(err instanceof Error ? err.message : "Could not review this file."); }
    finally { setBusy(false); }
  }

  async function commit() {
    if (!file || !selected.length || busy || user?.id !== owner) return;
    setBusy(true); setError("");
    try {
      const query = makeQuery();
      for (const sheet of selected) {
        query.append("selected", String(sheet.index));
        if (choices[sheet.index] === "update" && sheet.version) {
          query.append("revise", String(sheet.index)); query.append("versions", sheet.version);
        }
      }
      const data: Result = await authFetch(`${endpoint}/commit?${query}`, { method: "POST", body: file }).then(r => r.json());
      setResult(data);
      if (data.saved.length) onImported(data.saved.map(row => row.item));
    } catch (err) { setError(err instanceof Error ? err.message : "Could not confirm import. Check your project library before retrying."); }
    finally { void refreshBalance(); setBusy(false); }
  }

  return <>
    <input ref={input} type="file" hidden accept=".zip,.json,.txt,application/zip,application/json,text/plain" onChange={e => { const chosen = e.target.files?.[0]; e.target.value = ""; if (chosen && user) void inspect(chosen); }} />
    <button className="studio-secondary" type="button" disabled={loading || busy} onClick={() => { if (requireAuth()) input.current?.click(); }}><FileDown className="size-4" aria-hidden="true" />Import ZIP</button>
    {file && owner === user?.id && <StudioDialog title={result ? "Import results" : "Review library import"} close={close} busy={busy}>
      <div className="space-y-4 text-sm">
        <p className="break-all text-slate-500 dark:text-slate-400">{file.name}</p>
        {error && <p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
        {busy ? <StudioLoading
          title={preview ? `Importing ${selected.length} ${selected.length === 1 ? "asset" : "assets"}…` : "Checking your file…"}
          detail={preview ? "We’re saving your selected assets and images. Keep this page open for the results." : "We’re checking what’s inside. You’ll review the assets and price before anything is saved or charged."}
        /> : result ? <>
          <p role="status">Saved {result.saved.length} {result.saved.length === 1 ? "asset" : "assets"}. Charged <strong><ImportCost amount={result.charged} /></strong>.</p>
          {!!result.saved.length && <ul className="space-y-1">{result.saved.map(row => <li key={row.index} className="break-words">{row.item.name} · {sheetKindLabels[row.item.kind]}</li>)}</ul>}
          {!!result.issues.length && <ul className="space-y-1 text-red-700 dark:text-red-300">{result.issues.map(issue => <li key={issue.index}>{names.get(issue.index) ?? `Asset ${issue.index + 1}`} — {issue.message} No charge.</li>)}</ul>}
          {!!result.unchanged.length && <p>{result.unchanged.length} no longer needed changes. No charge.</p>}
          <button type="button" className="studio-primary" onClick={close}>Done</button>
        </> : preview && <>
          <p>Unchanged assets are skipped for free. Updates affect this folder only; existing videos keep their own copies.</p>
          {!!preview.sheets.length && <ul className="divide-y divide-slate-200 dark:divide-slate-700">
            {preview.sheets.map(row => <li key={row.index} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 py-3">
              <span className="min-w-0 break-words"><strong>{row.name}</strong><span className="block text-slate-500 dark:text-slate-400">{sheetKindLabels[row.kind]} · {row.status}{row.status === "modified" && row.previous_name !== row.name ? ` · Was ${row.previous_name}` : ""} · {row.images} {row.images === 1 ? "image" : "images"}</span></span>
              {row.status === "unchanged" || choices[row.index] === "skip" ? <span className="text-xs text-slate-500 dark:text-slate-400">No charge</span> : <ImportCost amount={preview.unit_cost} />}
              {row.status !== "unchanged" && <label className="col-span-2 sm:col-span-1"><span className="sr-only">Import action for {row.name}</span><select className="min-h-10 max-w-full rounded-lg border border-slate-300 bg-background px-2 dark:border-slate-700" value={choices[row.index]} onChange={e => setChoices(current => ({ ...current, [row.index]: e.target.value as Choice }))}>
                {row.status === "modified" && <option value="update">Update existing</option>}<option value="new">Save as new</option><option value="skip">Skip</option>
              </select></label>}
            </li>)}
          </ul>}
          {!!preview.issues.length && <ul className="space-y-1 text-red-700 dark:text-red-300">{preview.issues.map(issue => <li key={issue.index}>Asset {issue.index + 1} skipped: {issue.message}</li>)}</ul>}
          <p><strong className="inline-flex items-center gap-2" aria-live="polite">Total: <ImportCost amount={total} /></strong>{balance !== null && total > balance ? " · Not enough credits" : ""}</p>
          <div className="flex flex-wrap gap-2"><button type="button" className="studio-primary" disabled={!selected.length || (balance !== null && total > balance)} onClick={() => void commit()}>Import selected <ImportCost amount={total} /></button><button type="button" className="studio-secondary" onClick={close}>{selected.length ? "Cancel" : "Close"}</button></div>
        </>}
        {!busy && !preview && error && <button type="button" className="studio-secondary" onClick={close}>Close</button>}
      </div>
    </StudioDialog>}
  </>;
}
