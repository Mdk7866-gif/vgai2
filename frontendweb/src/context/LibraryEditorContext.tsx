"use client";

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import type { Character } from "@/types/character";
import type { StyleTemplate } from "@/types/styletemplate";

import type { ProjectAsset } from "@/lib/projectAssets";

export type LibraryAssetKind = "style" | "character" | "object" | "location";
export type StudioPanel = "editor" | "help";
export type LibraryAttachRequest = {
  kind: LibraryAssetKind;
  source: "library" | "starter";
  identifier: string;
  folderId: string;
  requestId: number;
};
type LibraryItem = StyleTemplate | Character | ProjectAsset;
type SavedLibraryItem = { kind: LibraryAssetKind; item: LibraryItem; eventId: number };
type SaveListener = (saved: SavedLibraryItem) => void;

type LibraryEditorValue = {
  panel: StudioPanel | null;
  setPanel: (panel: StudioPanel | null) => void;
  editorFolderId: string | null;
  openEditor: (folderId: string) => void;
  clearAttachment: (requestId: number) => void;
  attachment: LibraryAttachRequest | null;
  requestAttach: (item: Omit<LibraryAttachRequest, "requestId">) => void;
  publishSaved: (kind: LibraryAssetKind, item: LibraryItem) => void;
  subscribeSaved: (listener: SaveListener) => () => void;
};

const LibraryEditorContext = createContext<LibraryEditorValue | null>(null);

export function LibraryEditorProvider({ children }: { children: ReactNode }) {
  const [panel, setPanel] = useState<StudioPanel | null>(null);
  const [attachment, setAttachment] = useState<LibraryAttachRequest | null>(null);
  const [editorFolderId, setEditorFolderId] = useState<string | null>(null);
  const serial = useRef(0);
  const listeners = useRef(new Set<SaveListener>());
  const openEditor = useCallback((folderId: string) => { setEditorFolderId(folderId); setPanel("editor"); }, []);
  const clearAttachment = useCallback((requestId: number) => setAttachment(current => current?.requestId === requestId ? null : current), []);
  const requestAttach = useCallback((item: Omit<LibraryAttachRequest, "requestId">) => {
    openEditor(item.folderId);
    setAttachment({ ...item, requestId: ++serial.current });
  }, [openEditor]);
  const publishSaved = useCallback((kind: LibraryAssetKind, item: LibraryItem) => {
    const saved = { kind, item, eventId: Date.now() };
    listeners.current.forEach((listener) => listener(saved));
  }, []);
  const subscribeSaved = useCallback((listener: SaveListener) => {
    listeners.current.add(listener);
    return () => listeners.current.delete(listener);
  }, []);
  const value = useMemo(() => ({ panel, setPanel, editorFolderId, openEditor, clearAttachment, attachment, requestAttach, publishSaved, subscribeSaved }),
    [panel, editorFolderId, openEditor, clearAttachment, attachment, requestAttach, publishSaved, subscribeSaved]);
  return <LibraryEditorContext.Provider value={value}>{children}</LibraryEditorContext.Provider>;
}

export function useLibraryEditor() {
  const value = useContext(LibraryEditorContext);
  if (!value) throw new Error("The library editor is only available inside the studio layout.");
  return value;
}
