"use client";

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import type { Character } from "@/types/character";
import type { StyleTemplate } from "@/types/styletemplate";

export type LibraryAssetKind = "style" | "character";
export type LibraryAttachRequest = {
  kind: LibraryAssetKind;
  source: "library" | "starter";
  identifier: string;
  requestId: number;
};
type SavedLibraryItem = { kind: LibraryAssetKind; item: StyleTemplate | Character; eventId: number };
type SaveListener = (saved: SavedLibraryItem) => void;

type LibraryEditorValue = {
  open: boolean | null;
  setOpen: (open: boolean) => void;
  attachment: LibraryAttachRequest | null;
  requestAttach: (item: Omit<LibraryAttachRequest, "requestId">) => void;
  publishSaved: (kind: LibraryAssetKind, item: StyleTemplate | Character) => void;
  subscribeSaved: (listener: SaveListener) => () => void;
};

const LibraryEditorContext = createContext<LibraryEditorValue | null>(null);

export function LibraryEditorProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<boolean | null>(null);
  const [attachment, setAttachment] = useState<LibraryAttachRequest | null>(null);
  const listeners = useRef(new Set<SaveListener>());
  const requestAttach = useCallback((item: Omit<LibraryAttachRequest, "requestId">) => {
    setOpen(true);
    setAttachment((previous) => ({ ...item, requestId: (previous?.requestId ?? 0) + 1 }));
  }, []);
  const publishSaved = useCallback((kind: LibraryAssetKind, item: StyleTemplate | Character) => {
    const saved = { kind, item, eventId: Date.now() };
    listeners.current.forEach((listener) => listener(saved));
  }, []);
  const subscribeSaved = useCallback((listener: SaveListener) => {
    listeners.current.add(listener);
    return () => listeners.current.delete(listener);
  }, []);
  const value = useMemo(() => ({ open, setOpen, attachment, requestAttach, publishSaved, subscribeSaved }),
    [open, attachment, requestAttach, publishSaved, subscribeSaved]);
  return <LibraryEditorContext.Provider value={value}>{children}</LibraryEditorContext.Provider>;
}

export function useLibraryEditor() {
  const value = useContext(LibraryEditorContext);
  if (!value) throw new Error("The library editor is only available inside the studio layout.");
  return value;
}
