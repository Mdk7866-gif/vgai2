"use client";

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import type { Character } from "@/types/character";
import type { StyleTemplate } from "@/types/styletemplate";

import type { VisualSheet } from "@/components/VisualSheetLibrary";

export type LibraryAssetKind = "style" | "character" | "object" | "location";
export type StudioPanel = "editor" | "help";
export type LibraryAttachRequest = {
  kind: LibraryAssetKind;
  source: "library" | "starter";
  identifier: string;
  requestId: number;
};
type LibraryItem = StyleTemplate | Character | VisualSheet;
type SavedLibraryItem = { kind: LibraryAssetKind; item: LibraryItem; eventId: number };
type SaveListener = (saved: SavedLibraryItem) => void;

type LibraryEditorValue = {
  panel: StudioPanel | null;
  setPanel: (panel: StudioPanel | null) => void;
  attachment: LibraryAttachRequest | null;
  folderRequest: { id: string; serial: number } | null;
  requestFolder: (id: string) => void;
  requestAttach: (item: Omit<LibraryAttachRequest, "requestId">) => void;
  publishSaved: (kind: LibraryAssetKind, item: LibraryItem) => void;
  subscribeSaved: (listener: SaveListener) => () => void;
};

const LibraryEditorContext = createContext<LibraryEditorValue | null>(null);

export function LibraryEditorProvider({ children }: { children: ReactNode }) {
  const [panel, setPanel] = useState<StudioPanel | null>(null);
  const [attachment, setAttachment] = useState<LibraryAttachRequest | null>(null);
  const [folderRequest, setFolderRequest] = useState<{ id: string; serial: number } | null>(null);
  const requestFolder = useCallback((id: string) => {
    setPanel("editor");
    setFolderRequest(previous => ({ id, serial: (previous?.serial ?? 0) + 1 }));
  }, []);
  const listeners = useRef(new Set<SaveListener>());
  const requestAttach = useCallback((item: Omit<LibraryAttachRequest, "requestId">) => {
    setPanel("editor");
    setAttachment((previous) => ({ ...item, requestId: (previous?.requestId ?? 0) + 1 }));
  }, []);
  const publishSaved = useCallback((kind: LibraryAssetKind, item: LibraryItem) => {
    const saved = { kind, item, eventId: Date.now() };
    listeners.current.forEach((listener) => listener(saved));
  }, []);
  const subscribeSaved = useCallback((listener: SaveListener) => {
    listeners.current.add(listener);
    return () => listeners.current.delete(listener);
  }, []);
  const value = useMemo(() => ({ panel, setPanel, attachment, folderRequest, requestFolder, requestAttach, publishSaved, subscribeSaved }),
    [panel, attachment, folderRequest, requestFolder, requestAttach, publishSaved, subscribeSaved]);
  return <LibraryEditorContext.Provider value={value}>{children}</LibraryEditorContext.Provider>;
}

export function useLibraryEditor() {
  const value = useContext(LibraryEditorContext);
  if (!value) throw new Error("The library editor is only available inside the studio layout.");
  return value;
}
