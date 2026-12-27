"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Palette, LogIn, Library, FileDown, Plus } from "lucide-react";
import CardGridSkeleton from "@/components/CardGridSkeleton";
import LibrarySearch from "@/components/LibrarySearch";
import { LibraryChatCard } from "@/components/LibraryAIChat";
import { LIBRARY_CARD_GRID } from "@/components/LibraryWorkspace";
import Pagination from "@/components/Pagination";
import { usePagination } from "@/hooks/usePagination";
import { useAuth } from "@/context/AuthContext";
import { useLibraryEditor } from "@/context/LibraryEditorContext";
import { authFetch } from "@/lib/api";
import type { DefaultStyleTemplate, StyleTemplate } from "@/types/styletemplate";
import StyleTemplateCard from "@/components/styletemplates/StyleTemplateCard";
import DefaultStyleTemplateCardPopUp from "@/components/styletemplates/DefaultStyleTemplateCardPopUp";
import EditStyleTemplateCardPopUp, {
  StyleTemplateFormValues,
} from "@/components/styletemplates/EditStyleTemplateCardPopUp";
import ConformationMessagePopUp from "@/components/ConformationMessagePopUp";
import AlertMessagePopUp from "@/components/AlertMessagePopUp";
import { parseStyleTemplateImport } from "@/lib/styleTemplateImport";
import SheetImportReview from "@/components/SheetImportReview";

const PAGE_SIZE = 10;

// The exact fields defaults.py's import_default_style_template() copies
// verbatim from a catalog entry into the new row (see _IMPORTABLE_FIELDS in
// app/routes/styletemplates/defaults.py) — a template counts as "imported
// from this catalog entry" if every one of these still matches, which is how
// the "Added" badge survives a page reload without any separate DB column:
// nothing needs to be persisted, it's re-derived from data already on both
// sides. It stops matching (and the card reverts to "Add to Library") the
// moment the user edits the imported copy, since it's then a genuinely
// different template — which is the correct behavior, not a bug.
//
// `demo_image_url` is deliberately NOT here, and must not be added back: the
// import makes a real Cloudinary copy into the user's own folder, so the URL
// differs from the catalog's on every import by design. Matching on it would
// mean the badge never matches at all.
const IMPORT_MATCH_FIELDS = [
  "name",
  "description",
  "image_prompt",
  "animation_prompt",
  "youtube_title_description_tags_prompt",
  "youtube_thumbnail_image_prompt",
  "scene_density",
  "image_aspect_ratio",
  "video_aspect_ratio",
  "best_for",
] as const;

function matchesDefault(template: StyleTemplate, def: DefaultStyleTemplate): boolean {
  return IMPORT_MATCH_FIELDS.every((field) => (template[field] ?? null) === (def[field] ?? null));
}

type AspectFilter = "all" | "16:9" | "9:16";

const ASPECT_FILTER_OPTIONS: { value: AspectFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "16:9", label: "16:9 · Long Video" },
  { value: "9:16", label: "9:16 · Reels" },
];

export default function StyleTemplatesPage() {
  const { user, requireAuth, loading: authLoading } = useAuth();

  const [templates, setTemplates] = useState<StyleTemplate[]>([]);
  const { requestAttach, subscribeSaved, setPanel } = useLibraryEditor();
  const attachToChat = (item: { source: "library" | "starter"; identifier: string }) => {
    if (!requireAuth()) return;
    requestAttach({ kind: "style", ...item });
  };
  useEffect(() => subscribeSaved((saved) => {
    if (saved.kind !== "style") return;
    const item = saved.item as StyleTemplate;
    setTemplates((items) => items.some((current) => current.id === item.id) ? items.map((current) => current.id === item.id ? item : current) : [item, ...items]);
  }), [subscribeSaved]);
  const revealDropTarget = () => {
    if (window.matchMedia("(min-width: 64rem)").matches) setPanel("editor");
  };
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [aspectFilter, setAspectFilter] = useState<AspectFilter>("all");
  const filteredTemplates = useMemo(
    () => templates.filter((t) => (aspectFilter === "all" || t.image_aspect_ratio === aspectFilter) && `${t.name} ${t.description ?? ""}`.toLowerCase().includes(query.trim().toLowerCase())),
    [templates, aspectFilter, query]
  );
  const { page, setPage, pageCount, pageItems, totalItems } = usePagination(filteredTemplates, PAGE_SIZE);

  const [popupOpen, setPopupOpen] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<StyleTemplate | null>(null);
  const [popupKey, setPopupKey] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  // Starter catalog — static, public, and independent of auth, so it loads once
  // on mount rather than alongside the user's own templates.
  const [defaults, setDefaults] = useState<DefaultStyleTemplate[]>([]);
  const [defaultsLoading, setDefaultsLoading] = useState(true);
  const [defaultsPopupOpen, setDefaultsPopupOpen] = useState(false);
  const [importingSlug, setImportingSlug] = useState<string | null>(null);
  // Derived from data, not tracked as its own state — see IMPORT_MATCH_FIELDS
  // above for why this survives a page reload without a dedicated DB column.
  const importedSlugs = useMemo(
    () => defaults.filter((def) => templates.some((t) => matchesDefault(t, def))).map((def) => def.slug),
    [defaults, templates]
  );

  const [deleteTarget, setDeleteTarget] = useState<StyleTemplate | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [togglingDefaultId, setTogglingDefaultId] = useState<string | null>(null);
  const [alert, setAlert] = useState<{ title: string; message: string } | null>(null);

  // Import-from-JSON — a hidden file input triggered by the "Import" header
  // button, so the native file picker still opens off a direct user gesture.
  const importInputRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const [pendingImport, setPendingImport] = useState<ReturnType<typeof parseStyleTemplateImport> | null>(null);

  useEffect(() => {
    // AuthContext's initial getSession() hasn't resolved yet — `user` being
    // null right now doesn't mean logged out, it means "don't know yet." Bail
    // without touching `templates`/`loading` so the page stays on its initial
    // loading state instead of flashing the logged-out view.
    if (authLoading) return;

    let cancelled = false;

    if (!user) {
      const timer = setTimeout(() => {
        setTemplates([]);
        setLoading(false);
      }, 0);
      return () => clearTimeout(timer);
    }

    const startTimer = setTimeout(() => setLoading(true), 0);

    authFetch("/styletemplates/")
      .then((res) => res.json())
      .then((data) => {
        if (!cancelled) setTemplates(data);
      })
      .catch((err) => {
        if (!cancelled) {
          setAlert({
            title: "Failed to load style templates",
            message: err instanceof Error ? err.message : "Something went wrong.",
          });
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      clearTimeout(startTimer);
    };
  }, [user, authLoading]);

  // The catalog is public (GET /styletemplates/defaults needs no token), so this
  // runs once on mount rather than keying off `user` like the effect above —
  // a signed-out visitor sees the starter library too.
  useEffect(() => {
    let cancelled = false;
    authFetch("/styletemplates/defaults")
      .then((res) => res.json())
      .then((data) => {
        if (!cancelled) setDefaults(data);
      })
      // Deliberately silent: the catalog is a nice-to-have next to the user's
      // own library, and an alert here would fire on a page that otherwise
      // loaded fine.
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setDefaultsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleImportDefault = async (template: DefaultStyleTemplate) => {
    if (!requireAuth()) return;
    setImportingSlug(template.slug);
    try {
      const res = await authFetch(`/styletemplates/defaults/${template.slug}/import`, {
        method: "POST",
      });
      const created: StyleTemplate = await res.json();
      // The backend marks a user's first-ever template default, so mirror that
      // locally the same way create/update do.
      setTemplates((prev) => [
        created,
        ...(created.is_default ? prev.map((t) => ({ ...t, is_default: false })) : prev),
      ]);
      setPage(1);
    } catch (err) {
      setAlert({
        title: "Import failed",
        message: err instanceof Error ? err.message : "Something went wrong.",
      });
    } finally {
      setImportingSlug(null);
    }
  };

  const handleImportClick = () => {
    if (!requireAuth()) return;
    importInputRef.current?.click();
  };

  const handleImportFileChange = async (file: File | null) => {
    if (!file) return;
    setImporting(true);
    try {
      setPendingImport(parseStyleTemplateImport(await file.text()));
    } catch (err) {
      setAlert({
        title: "Import failed",
        message: err instanceof Error ? err.message : "Something went wrong.",
      });
    } finally {
      setImporting(false);
      // Clear the input so re-picking the same file after a failure still fires onChange.
      if (importInputRef.current) importInputRef.current.value = "";
    }
  };

  const openStyleForm = (template: StyleTemplate | null) => {
    if (!requireAuth()) return;
    setEditingTemplate(template);
    setPopupKey((k) => k + 1);
    setPopupOpen(true);
  };

  const handleDeleteClick = (template: StyleTemplate) => {
    if (!requireAuth()) return;
    setDeleteTarget(template);
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setDeleting(true);
    try {
      await authFetch(`/styletemplates/delete/${target.id}`, { method: "DELETE" });
      setTemplates((prev) => prev.filter((t) => t.id !== target.id));
    } catch (err) {
      setAlert({
        title: "Delete failed",
        message: err instanceof Error ? err.message : "Something went wrong.",
      });
    } finally {
      setDeleting(false);
      setDeleteTarget(null);
    }
  };

  const handleToggleDefault = async (template: StyleTemplate) => {
    if (!requireAuth()) return;
    setTogglingDefaultId(template.id);
    try {
      const payload = {
        name: template.name,
        description: template.description,
        image_prompt: template.image_prompt,
        animation_prompt: template.animation_prompt,
        youtube_title_description_tags_prompt: template.youtube_title_description_tags_prompt,
        youtube_thumbnail_image_prompt: template.youtube_thumbnail_image_prompt,
        scene_density: template.scene_density,
        image_aspect_ratio: template.image_aspect_ratio,
        video_aspect_ratio: template.video_aspect_ratio,
        best_for: template.best_for,
        demo_image_url: template.demo_image_url,
        is_default: !template.is_default,
      };
      const res = await authFetch(`/styletemplates/update/${template.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const updated: StyleTemplate = await res.json();
      // Only one style template can be default at a time — the backend already
      // cleared the previous default in the DB, mirror that locally.
      setTemplates((prev) =>
        prev.map((t) => {
          if (t.id === updated.id) return updated;
          return updated.is_default ? { ...t, is_default: false } : t;
        })
      );
    } catch (err) {
      setAlert({
        title: "Failed to update default",
        message: err instanceof Error ? err.message : "Something went wrong.",
      });
    } finally {
      setTogglingDefaultId(null);
    }
  };

  const handleFormSubmit = async (values: StyleTemplateFormValues) => {
    if (submitting) return;
    if (values.name.length > 200) throw new Error("Name must be 200 characters or fewer.");
    setSubmitting(true);
    try {
      const payload = {
        name: values.name,
        description: values.description,
        image_prompt: values.imagePrompt,
        animation_prompt: values.animationPrompt,
        youtube_title_description_tags_prompt: values.youtubeTitleDescriptionTagsPrompt || null,
        youtube_thumbnail_image_prompt: values.youtubeThumbnailImagePrompt || null,
        scene_density: values.sceneDensity,
        image_aspect_ratio: values.imageAspectRatio,
        video_aspect_ratio: values.videoAspectRatio,
        best_for: values.bestFor || null,
        demo_image_url: values.demoImageUrl || null,
        demo_image_urls: values.demoImageUrls,
        is_default: values.isDefault,
      };

      if (editingTemplate) {
        const res = await authFetch(`/styletemplates/update/${editingTemplate.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const updated: StyleTemplate = await res.json();
        setTemplates((prev) =>
          prev.map((t) => {
            if (t.id === updated.id) return updated;
            return updated.is_default ? { ...t, is_default: false } : t;
          })
        );
      } else {
        const res = await authFetch("/styletemplates/create", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const created: StyleTemplate = await res.json();
        setTemplates((prev) => [created, ...prev.map((t) =>
          created.is_default && t.is_default ? { ...t, is_default: false } : t
        )]);
        setQuery("");
        setAspectFilter("all");
        setPage(1);
      }
      setPopupOpen(false);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <div className="relative flex flex-col items-start justify-between gap-6 overflow-hidden rounded-3xl border border-brand-200/60 bg-gradient-to-br from-white via-brand-50/70 to-cyan-50/60 p-6 shadow-sm dark:border-white/10 dark:from-surface dark:via-surface dark:to-slate-900 lg:p-8">
        <div>
          <p className="eyebrow mb-3">A signature for every scene</p>
          <h1 className="text-3xl md:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">
            Style Templates
          </h1>
          <p className="mt-2 text-slate-500 dark:text-slate-400 text-[15px] max-w-xl leading-relaxed">
            Save reusable visual styles — prompts, scene density, and aspect ratios — ready to import into any project.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 w-full">
          <button
            type="button"
            onClick={() => openStyleForm(null)}
            disabled={authLoading || (!!user && loading)}
            className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-action px-5 py-2.5 font-medium text-action-foreground shadow-sm transition-colors hover:bg-action-hover disabled:opacity-60 sm:flex-none cursor-pointer"
          >
            <Plus className="size-5" aria-hidden="true" />
            Add Style Template
          </button>
          {/* Reserves the same slot/size whether the catalog is still loading,
              loaded with entries, or (rarely) empty/failed — swapping this in
              only once `defaults.length > 0` resolves caused every page load
              to show the header row without this button and then pop it in a
              moment later, a CLS regression. A skeleton of identical padding/
              icon/text-width dimensions removes the shift for the common case;
              the one remaining shift (skeleton → nothing) only happens on the
              rare empty/failed-fetch outcome. */}
          {defaultsLoading ? (
            <div
              aria-hidden="true"
              className="flex items-center gap-2 px-5 py-2.5 rounded-xl flex-1 sm:flex-none justify-center ring-1 ring-slate-200 dark:ring-slate-700 bg-white dark:bg-slate-800"
            >
              <div className="w-5 h-5 rounded bg-slate-200 dark:bg-slate-700 animate-pulse" />
              <div className="h-4 w-28 rounded bg-slate-200 dark:bg-slate-700 animate-pulse" />
            </div>
          ) : (
            defaults.length > 0 && (
              <button
                onClick={() => setDefaultsPopupOpen(true)}
                className="flex items-center gap-2 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-brand-600 dark:text-brand-400 px-5 py-2.5 rounded-xl font-medium shadow-sm transition-all active:scale-95 flex-1 sm:flex-none justify-center cursor-pointer ring-1 ring-brand-200 dark:ring-brand-500/40"
              >
                <Library className="w-5 h-5" />
                <span>Starter Templates</span>
              </button>
            )
          )}
          <input
            ref={importInputRef}
            type="file"
            // .txt/text/plain accepted alongside .json since the Share
            // button (StyleTemplateCard.tsx / lib/styleTemplateShare.ts)
            // sends the identical JSON content as a .txt attachment — the
            // Web Share API's file-type whitelist doesn't include .json, so
            // a shared style template arrives as a .txt file.
            accept=".json,application/json,.txt,text/plain"
            className="hidden"
            onChange={(e) => handleImportFileChange(e.target.files?.[0] ?? null)}
          />
          <button
            onClick={handleImportClick}
            disabled={importing}
            className="flex items-center gap-2 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-emerald-600 dark:text-emerald-400 px-5 py-2.5 rounded-xl font-medium shadow-sm transition-all active:scale-95 flex-1 sm:flex-none justify-center cursor-pointer ring-1 ring-emerald-200 dark:ring-emerald-500/40 disabled:opacity-60 disabled:cursor-not-allowed"
          >
            <FileDown className="w-5 h-5" />
            <span>{importing ? "Importing…" : "Import"}</span>
          </button>

        </div>
      </div>

      {user && !loading && templates.length > 0 && <LibrarySearch value={query} onChange={(value) => { setQuery(value); setPage(1); }} label="Search style templates" count={totalItems} />}

      {!authLoading && !user ? (
        <div className="flex flex-col items-center justify-center text-center gap-3 py-20 bg-white dark:bg-surface border border-slate-200 dark:border-border rounded-2xl">
          <div className="w-12 h-12 bg-brand-50 dark:bg-brand-500/10 border border-brand-100 dark:border-brand-500/30 text-brand-600 dark:text-brand-400 rounded-xl flex items-center justify-center">
            <Palette className="w-6 h-6" />
          </div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Login to view your style templates</h2>
          <p className="text-slate-500 dark:text-slate-400 text-sm max-w-sm">
            Your style template library is tied to your account.
          </p>
          <button
            onClick={() => requireAuth()}
            className="mt-2 flex items-center gap-2 text-sm font-medium text-brand-600 dark:text-brand-400 hover:text-brand-700 dark:hover:text-brand-300 cursor-pointer"
          >
            <LogIn className="w-4 h-4" />
            Login
          </button>
        </div>
      ) : loading ? (
        <CardGridSkeleton
          variant="panel"
          gridClassName={LIBRARY_CARD_GRID}
          count={PAGE_SIZE}
        />
      ) : templates.length === 0 ? (
        <div className="flex flex-col items-center justify-center text-center gap-3 py-20 bg-white dark:bg-surface border border-slate-200 dark:border-border rounded-2xl">
          <div className="w-12 h-12 bg-brand-50 dark:bg-brand-500/10 border border-brand-100 dark:border-brand-500/30 text-brand-600 dark:text-brand-400 rounded-xl flex items-center justify-center">
            <Palette className="w-6 h-6" />
          </div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">No style templates yet</h2>
          <p className="text-slate-500 dark:text-slate-400 text-sm max-w-sm">
            Write your own prompts with Add Style Template, or create a style with the AI Editor.
          </p>
        </div>
      ) : (
        <div>
          <div className="mb-5 flex flex-wrap items-center gap-2">
            {ASPECT_FILTER_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => {
                  setAspectFilter(opt.value);
                  setPage(1);
                }}
                aria-pressed={aspectFilter === opt.value}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-all cursor-pointer ${
                  aspectFilter === opt.value
                    ? "bg-brand-600 text-white shadow-sm"
                    : "bg-white dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700 hover:border-brand-300 dark:hover:border-brand-500/50"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {filteredTemplates.length === 0 ? (
            <div className="flex flex-col items-center justify-center text-center gap-3 py-20 bg-white dark:bg-surface border border-slate-200 dark:border-border rounded-2xl">
              <div className="w-12 h-12 bg-brand-50 dark:bg-brand-500/10 border border-brand-100 dark:border-brand-500/30 text-brand-600 dark:text-brand-400 rounded-xl flex items-center justify-center">
                <Palette className="w-6 h-6" />
              </div>
              <h2 className="text-lg font-semibold text-slate-900 dark:text-white">No style templates match your filters</h2>
              <p className="text-slate-500 dark:text-slate-400 text-sm max-w-sm">Try a different search or aspect ratio.</p>
              <button onClick={() => { setQuery(""); setAspectFilter("all"); setPage(1); }} className="mt-3 rounded-xl bg-action px-4 py-2 text-sm font-semibold text-action-foreground hover:bg-action-hover">Reset filters</button>
            </div>
          ) : (
            <>
              <div className={LIBRARY_CARD_GRID}>
                {pageItems.map((template) => (
                  <LibraryChatCard key={template.id} id={template.id} name={template.name} kind="style" onAttach={attachToChat} onDragItem={revealDropTarget}>
                    <StyleTemplateCard
                      template={template}
                      onEdit={openStyleForm}
                      onDelete={handleDeleteClick}
                      onToggleDefault={handleToggleDefault}
                      togglingDefault={togglingDefaultId === template.id}
                      onShareError={(message) => setAlert({ title: "Share failed", message })}
                    />
                  </LibraryChatCard>
                ))}
              </div>
              <Pagination
                page={page}
                pageCount={pageCount}
                totalItems={totalItems}
                pageSize={PAGE_SIZE}
                itemLabel="style templates"
                onChange={setPage}
              />
            </>
          )}
        </div>
      )}

      <EditStyleTemplateCardPopUp
        key={`style-form-${popupKey}`}
        isOpen={popupOpen}
        onClose={() => setPopupOpen(false)}
        mode={editingTemplate ? "edit" : "create"}
        template={editingTemplate}
        onSubmit={handleFormSubmit}
        submitting={submitting}
      />

      <DefaultStyleTemplateCardPopUp
        isOpen={defaultsPopupOpen}
        onClose={() => setDefaultsPopupOpen(false)}
        defaults={defaults}
        onImport={handleImportDefault}
        onChat={(item) => {
          if (!requireAuth()) return;
          setDefaultsPopupOpen(false);
          attachToChat({ source: "starter", identifier: item.slug });
        }}
        importingSlug={importingSlug}
        importedSlugs={importedSlugs}
      />

      <ConformationMessagePopUp
        isOpen={!!deleteTarget}
        onClose={() => !deleting && setDeleteTarget(null)}
        onConfirm={confirmDelete}
        title="Delete Style Template"
        message={`Are you sure you want to delete "${deleteTarget?.name}"? This action cannot be undone.`}
        confirmText="Delete"
        cancelText="Cancel"
        isDestructive
        confirming={deleting}
      />

      {pendingImport && <SheetImportReview name={pendingImport.name}
        description={`${pendingImport.description}\n\nImage prompt: ${pendingImport.image_prompt}\n\nAnimation prompt: ${pendingImport.animation_prompt}`}
        match={templates.find(row => row.name.trim().toLowerCase() === pendingImport.name.toLowerCase())}
        close={() => setPendingImport(null)} busy={importing} onSave={async (name, id) => {
          const existing = templates.find(row => row.id === id);
          setImporting(true);
          try {
            const saved: StyleTemplate = await authFetch(existing ? `/styletemplates/update/${existing.id}` : "/styletemplates/create", {
              method: existing ? "PUT" : "POST", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ ...pendingImport, name, is_default: existing?.is_default ?? false, ...(existing ? { demo_image_url: existing.demo_image_url, demo_image_urls: existing.demo_image_urls } : {}) }),
            }).then(r => r.json());
            setTemplates(rows => [saved, ...rows.filter(row => row.id !== saved.id)]);
            setPendingImport(null); setPage(1);
          } finally { setImporting(false); }
        }} />}
      <AlertMessagePopUp
        isOpen={!!alert}
        onClose={() => setAlert(null)}
        title={alert?.title ?? ""}
        message={alert?.message ?? ""}
        type="error"
      />
    </>
  );
}
