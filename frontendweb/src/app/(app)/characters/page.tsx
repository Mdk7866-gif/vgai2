"use client";

import React, { useEffect, useMemo, useState } from "react";
import { FileDown, Users, LogIn, Library, Plus } from "lucide-react";
import CardGridSkeleton from "@/components/CardGridSkeleton";
import LibrarySearch from "@/components/LibrarySearch";
import { LibraryChatCard } from "@/components/LibraryAIChat";
import { LIBRARY_CARD_GRID } from "@/components/LibraryWorkspace";
import Pagination from "@/components/Pagination";
import { usePagination } from "@/hooks/usePagination";
import { useAuth } from "@/context/AuthContext";
import { useLibraryEditor } from "@/context/LibraryEditorContext";
import { authFetch } from "@/lib/api";
import { parseCharacterImport } from "@/lib/characterShare";
import SheetImportReview from "@/components/SheetImportReview";
import type { Character, DefaultCharacter } from "@/types/character";
import CharacterCard from "@/components/characters/CharacterCard";
import DefaultCharacterCardPopUp from "@/components/characters/DefaultCharacterCardPopUp";
import EditCharacterCardPopUp, {
  CharacterFormValues,
} from "@/components/characters/EditCharacterCardPopUp";
import ConformationMessagePopUp from "@/components/ConformationMessagePopUp";
import AlertMessagePopUp from "@/components/AlertMessagePopUp";

const PAGE_SIZE = 10;

// A character counts as "imported from this catalog entry" if these still
// match, which is how the "In library" badge survives a page reload without any
// separate DB column: nothing is persisted, it's re-derived from data already
// on both sides. It stops matching (and the card reverts to "Add to Library")
// the moment the user edits their copy, since it's then a genuinely different
// character — the correct behavior, not a bug.
//
// character_sheet_url is deliberately NOT one of these, unlike the style
// catalog's equivalent list: import makes a real Cloudinary copy into the
// user's own folder, so the URL is different by design on every import.
const IMPORT_MATCH_FIELDS = ["name", "description"] as const;

function matchesDefault(character: Character, def: DefaultCharacter): boolean {
  return IMPORT_MATCH_FIELDS.every((field) => (character[field] ?? null) === (def[field] ?? null));
}

export default function CharactersPage() {
  const { user, requireAuth, loading: authLoading } = useAuth();

  const [characters, setCharacters] = useState<Character[]>([]);
  const { requestAttach, subscribeSaved, setPanel } = useLibraryEditor();
  const importInputRef = React.useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const [pendingImport, setPendingImport] = useState<ReturnType<typeof parseCharacterImport> | null>(null);
  const attachToChat = (item: { source: "library" | "starter"; identifier: string }) => {
    if (!requireAuth()) return;
    requestAttach({ kind: "character", ...item });
  };
  useEffect(() => subscribeSaved((saved) => {
    if (saved.kind !== "character") return;
    const item = saved.item as Character;
    setCharacters((items) => items.some((current) => current.id === item.id) ? items.map((current) => current.id === item.id ? item : current) : [item, ...items]);
  }), [subscribeSaved]);
  const revealDropTarget = () => {
    if (window.matchMedia("(min-width: 64rem)").matches) setPanel("editor");
  };
  const handleImportFile = async (picked: File | null) => {
    if (!picked || !requireAuth()) return;
    setImporting(true);
    try {
      setPendingImport(parseCharacterImport(await picked.text()));
    } catch (err) {
      setAlert({ title: "Import failed", message: err instanceof Error ? err.message : "Could not import this character." });
    } finally {
      setImporting(false);
    }
  };
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const { page, setPage, pageCount, pageItems, totalItems } = usePagination(characters.filter((character) => `${character.name} ${character.description ?? ""}`.toLowerCase().includes(query.trim().toLowerCase())), PAGE_SIZE);

  const [popupOpen, setPopupOpen] = useState(false);
  const [editingCharacter, setEditingCharacter] = useState<Character | null>(null);
  const [popupKey, setPopupKey] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  // Starter catalog — public and independent of auth, so it loads once on
  // mount rather than alongside the user's own characters.
  const [defaults, setDefaults] = useState<DefaultCharacter[]>([]);
  const [defaultsLoading, setDefaultsLoading] = useState(true);
  const [defaultsPopupOpen, setDefaultsPopupOpen] = useState(false);
  const [importingSlug, setImportingSlug] = useState<string | null>(null);
  // Derived from data, not tracked as its own state — see IMPORT_MATCH_FIELDS
  // above for why this survives a page reload without a dedicated DB column.
  const importedSlugs = useMemo(
    () => defaults.filter((def) => characters.some((c) => matchesDefault(c, def))).map((def) => def.slug),
    [defaults, characters]
  );

  const [deleteTarget, setDeleteTarget] = useState<Character | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [togglingDefaultId, setTogglingDefaultId] = useState<string | null>(null);
  const [alert, setAlert] = useState<{ title: string; message: string } | null>(null);

  useEffect(() => {
    // AuthContext's initial getSession() hasn't resolved yet — `user` being
    // null right now doesn't mean logged out, it means "don't know yet." Bail
    // without touching `characters`/`loading` so the page stays on its initial
    // loading state instead of flashing the logged-out view.
    if (authLoading) return;

    let cancelled = false;

    if (!user) {
      const timer = setTimeout(() => {
        setCharacters([]);
        setLoading(false);
      }, 0);
      return () => clearTimeout(timer);
    }

    const startTimer = setTimeout(() => setLoading(true), 0);

    authFetch("/characters/")
      .then((res) => res.json())
      .then((data) => {
        if (!cancelled) setCharacters(data);
      })
      .catch((err) => {
        if (!cancelled) {
          setAlert({
            title: "Failed to load characters",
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

  // The catalog is public (GET /characters/defaults needs no token), so this
  // runs once on mount rather than keying off `user` like the effect above —
  // a signed-out visitor sees the starter library too.
  useEffect(() => {
    let cancelled = false;
    authFetch("/characters/defaults")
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

  const handleImportDefault = async (character: DefaultCharacter) => {
    if (!requireAuth()) return;
    setImportingSlug(character.slug);
    try {
      const res = await authFetch(`/characters/defaults/${character.slug}/import`, {
        method: "POST",
      });
      const created: Character = await res.json();
      // Imports are never auto-defaulted (see defaults.py), so unlike create/
      // update there's no other card's is_default to clear here.
      setCharacters((prev) => [created, ...prev]);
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

  const openCharacterForm = (character: Character | null) => {
    if (!requireAuth()) return;
    setEditingCharacter(character);
    setPopupKey((k) => k + 1);
    setPopupOpen(true);
  };

  const handleDeleteClick = (character: Character) => {
    if (!requireAuth()) return;
    setDeleteTarget(character);
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setDeleting(true);
    try {
      await authFetch(`/characters/delete/${target.id}`, { method: "DELETE" });
      setCharacters((prev) => prev.filter((c) => c.id !== target.id));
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

  const handleToggleDefault = async (character: Character) => {
    if (!requireAuth()) return;
    setTogglingDefaultId(character.id);
    try {
      const formData = new FormData();
      formData.append("name", character.name);
      formData.append("description", character.description);
      formData.append("is_default", String(!character.is_default));
      const res = await authFetch(`/characters/update/${character.id}`, {
        method: "PUT",
        body: formData,
      });
      const updated: Character = await res.json();
      setCharacters((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
    } catch (err) {
      setAlert({
        title: "Failed to update default",
        message: err instanceof Error ? err.message : "Something went wrong.",
      });
    } finally {
      setTogglingDefaultId(null);
    }
  };

  const handleFormSubmit = async (values: CharacterFormValues) => {
    if (submitting) return;
    if (values.name.length > 200) throw new Error("Name must be 200 characters or fewer.");
    setSubmitting(true);
    try {
      const formData = new FormData();
      formData.append("name", values.name);
      formData.append("description", values.description);
      formData.append("is_default", String(values.isDefault));
      if (values.imageFile) formData.append("character_sheet", values.imageFile);

      if (editingCharacter) {
        const res = await authFetch(`/characters/update/${editingCharacter.id}`, {
          method: "PUT",
          body: formData,
        });
        const updated: Character = await res.json();
        setCharacters((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      } else {
        const res = await authFetch("/characters/create", { method: "POST", body: formData });
        const created: Character = await res.json();
        setCharacters((prev) => [created, ...prev]);
        setQuery("");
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
          <p className="eyebrow mb-3">Your recurring cast</p>
          <h1 className="text-3xl md:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">
            Character Library
          </h1>
          <p className="mt-2 text-slate-500 dark:text-slate-400 text-[15px] max-w-xl leading-relaxed">
            Save reusable characters with a consistent look, ready to import into any project.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 w-full">
          <button
            type="button"
            onClick={() => openCharacterForm(null)}
            disabled={authLoading || (!!user && loading)}
            className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-action px-5 py-2.5 font-medium text-action-foreground shadow-sm transition-colors hover:bg-action-hover disabled:opacity-60 sm:flex-none cursor-pointer"
          >
            <Plus className="size-5" aria-hidden="true" />
            Add Character
          </button>
          {/* Reserves the same slot/size whether the catalog is still loading,
              loaded with entries, or (rarely) empty/failed — swapping this in
              only once `defaults.length > 0` resolves would show the header row
              without this button and then pop it in a moment later, a CLS
              regression. Same treatment as the style-templates page. */}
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
                <span>Starter Characters</span>
              </button>
            )
          )}
          <input ref={importInputRef} hidden type="file" accept=".json,application/json,.txt,text/plain" onChange={(event) => { void handleImportFile(event.target.files?.[0] ?? null); event.target.value = ""; }} />
          <button type="button" onClick={() => requireAuth() && importInputRef.current?.click()} disabled={importing} className="flex items-center gap-2 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-emerald-600 dark:text-emerald-400 px-5 py-2.5 rounded-xl font-medium shadow-sm transition-all active:scale-95 flex-1 sm:flex-none justify-center cursor-pointer ring-1 ring-emerald-200 dark:ring-emerald-500/40 disabled:opacity-60">
            <FileDown className="w-5 h-5" /><span>{importing ? "Importing…" : "Import"}</span>
          </button>
        </div>
      </div>

      {user && !loading && characters.length > 0 && <LibrarySearch value={query} onChange={(value) => { setQuery(value); setPage(1); }} label="Search characters" count={totalItems} />}

      {!authLoading && !user ? (
        <div className="flex flex-col items-center justify-center text-center gap-3 py-20 bg-white dark:bg-surface border border-slate-200 dark:border-border rounded-2xl">
          <div className="w-12 h-12 bg-brand-50 dark:bg-brand-500/10 border border-brand-100 dark:border-brand-500/30 text-brand-600 dark:text-brand-400 rounded-xl flex items-center justify-center">
            <Users className="w-6 h-6" />
          </div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Login to view your characters</h2>
          <p className="text-slate-500 dark:text-slate-400 text-sm max-w-sm">
            Your character library is tied to your account.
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
          variant="media"
          gridClassName={LIBRARY_CARD_GRID}
          count={PAGE_SIZE}
        />
      ) : characters.length === 0 ? (
        <div className="flex flex-col items-center justify-center text-center gap-3 py-20 bg-white dark:bg-surface border border-slate-200 dark:border-border rounded-2xl">
          <div className="w-12 h-12 bg-brand-50 dark:bg-brand-500/10 border border-brand-100 dark:border-brand-500/30 text-brand-600 dark:text-brand-400 rounded-xl flex items-center justify-center">
            <Users className="w-6 h-6" />
          </div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">No characters yet</h2>
          <p className="text-slate-500 dark:text-slate-400 text-sm max-w-sm">
            Upload your own character sheet with Add Character, or create one with the AI Editor.
          </p>
        </div>
      ) : totalItems === 0 ? (
        <div className="rounded-3xl border border-dashed border-slate-300 p-10 text-center dark:border-white/15">
          <h2 className="font-semibold text-slate-900 dark:text-white">No characters match your search</h2>
          <p className="mt-2 text-sm text-slate-500">Try a name or a detail from the description.</p>
          <button onClick={() => { setQuery(""); setPage(1); }} className="mt-4 rounded-xl bg-action px-4 py-2 text-sm font-semibold text-action-foreground hover:bg-action-hover">Clear search</button>
        </div>
      ) : (
        <div>
          <div className={LIBRARY_CARD_GRID}>
            {pageItems.map((character) => (
              <LibraryChatCard key={character.id} id={character.id} name={character.name} kind="character" onAttach={attachToChat} onDragItem={revealDropTarget}>
                <CharacterCard
                  character={character}
                  onEdit={openCharacterForm}
                  onDelete={handleDeleteClick}
                  onToggleDefault={handleToggleDefault}
                  onShareError={(message) => setAlert({ title: "Could not share character", message })}
                  togglingDefault={togglingDefaultId === character.id}
                />
              </LibraryChatCard>
            ))}
          </div>
          <Pagination
            page={page}
            pageCount={pageCount}
            totalItems={totalItems}
            pageSize={PAGE_SIZE}
            itemLabel="characters"
            onChange={setPage}
          />
        </div>
      )}

      <EditCharacterCardPopUp
        key={`character-form-${popupKey}`}
        isOpen={popupOpen}
        onClose={() => setPopupOpen(false)}
        mode={editingCharacter ? "edit" : "create"}
        character={editingCharacter}
        onSubmit={handleFormSubmit}
        submitting={submitting}
      />

      <DefaultCharacterCardPopUp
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
        title="Delete Character"
        message={`Are you sure you want to delete "${deleteTarget?.name}"? This action cannot be undone.`}
        confirmText="Delete"
        cancelText="Cancel"
        isDestructive
        confirming={deleting}
      />

      {pendingImport && <SheetImportReview name={pendingImport.name} description={pendingImport.description}
        match={characters.find(row => row.name.trim().toLowerCase() === pendingImport.name.toLowerCase())}
        close={() => setPendingImport(null)} busy={importing} onSave={async (name, id) => {
          const existing = characters.find(row => row.id === id);
          if (!existing && !pendingImport.sheet) throw new Error("A new character needs an image. Export the full character file or use Add Character to upload a sheet.");
          setImporting(true);
          try {
            const body = new FormData();
            body.append("name", name);
            body.append("description", pendingImport.description);
            body.append("is_default", String(existing?.is_default ?? false));
            if (!existing && pendingImport.sheet) body.append("character_sheet", pendingImport.sheet);
            const saved: Character = await authFetch(existing ? `/characters/update/${existing.id}` : "/characters/create", { method: existing ? "PUT" : "POST", body }).then(r => r.json());
            setCharacters(rows => [saved, ...rows.filter(row => row.id !== saved.id)]);
            setPendingImport(null);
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
