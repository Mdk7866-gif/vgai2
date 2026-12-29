import { Loader2 } from "lucide-react";

export default function StudioLoading({ title, detail }: { title: string; detail?: string }) {
  return <div role="status" className="flex min-w-0 items-start gap-3 rounded-xl border border-brand-200 bg-brand-50 p-3 text-sm text-slate-900 dark:border-brand-400/25 dark:bg-brand-400/10 dark:text-slate-100">
    <Loader2 aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-brand-600 motion-safe:animate-spin dark:text-brand-300" />
    <div className="min-w-0 break-words">
      <p className="font-semibold">{title}</p>
      {detail && <p className="mt-0.5 text-slate-600 dark:text-slate-300">{detail}</p>}
    </div>
  </div>;
}
