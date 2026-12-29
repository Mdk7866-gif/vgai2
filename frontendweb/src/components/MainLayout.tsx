"use client";

import React, { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { CircleHelp, Sparkles } from "lucide-react";
import Sidebar from "./Sidebar";
import Navbar from "./Navbar";
import Footer from "./Footer";
import LibraryWorkspaceChat from "./LibraryWorkspaceChat";
import StudioHelp from "./StudioHelp";
import { useAuth } from "@/context/AuthContext";
import { useProjects } from "@/context/ProjectsContext";
import { useLibraryEditor, type StudioPanel } from "@/context/LibraryEditorContext";

export const MainLayout = ({ children }: { children: React.ReactNode }) => {
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const pathname = usePathname();
  const routeFolderId = /^\/folders\/([^/]+)$/.exec(pathname)?.[1];
  const { user, requireAuth } = useAuth();
  const { folders } = useProjects();
  const folder = folders.find(row => row.id === routeFolderId);
  const { panel: currentPanel, setPanel, editorFolderId, openEditor } = useLibraryEditor();
  const panel = currentPanel === "editor" && (!folder || folder.id !== editorFolderId) ? null : currentPanel;
  const requestedFocus = useRef(false);
  const previousPanel = useRef<StudioPanel | null>(null);
  const editorButton = useRef<HTMLButtonElement>(null);
  const helpButton = useRef<HTMLButtonElement>(null);
  const sidebarRef = useRef<HTMLDivElement>(null);

  const togglePanel = (next: StudioPanel) => {
    requestedFocus.current = next !== panel;
    if (next === "editor" && next !== panel && folder) openEditor(folder.id);
    else setPanel(next === panel ? null : next);
  };

  useEffect(() => {
    if (panel && requestedFocus.current) {
      document.getElementById(panel === "editor" ? "studio-editor-heading" : "studio-help-heading")?.focus();
    } else if (!panel && previousPanel.current) {
      (previousPanel.current === "editor" ? editorButton : helpButton).current?.focus();
    }
    requestedFocus.current = false;
    previousPanel.current = panel;
  }, [panel]);

  useEffect(() => {
    if (!isMobileMenuOpen) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    sidebarRef.current?.querySelector<HTMLButtonElement>('button[aria-label="Close menu"]')?.focus();
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Tab" && sidebarRef.current?.contains(document.activeElement)) {
        const items = Array.from(sidebarRef.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled])')).filter((item) => item.getClientRects().length > 0);
        const first = items[0];
        const last = items.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
      if (event.key === "Escape" && sidebarRef.current?.contains(document.activeElement)) {
        event.preventDefault();
        setIsMobileMenuOpen(false);
      }
    };
    const desktop = window.matchMedia("(min-width: 768px)");
    const handleResize = () => { if (desktop.matches) setIsMobileMenuOpen(false); };
    document.addEventListener("keydown", handleKey);
    desktop.addEventListener("change", handleResize);
    return () => {
      document.removeEventListener("keydown", handleKey);
      desktop.removeEventListener("change", handleResize);
      previousFocus?.focus();
    };
  }, [isMobileMenuOpen]);

  return (
    <div className="flex h-dvh w-full max-w-full overflow-hidden bg-background text-slate-800 dark:text-slate-100 font-sans selection:bg-amber-200 selection:text-slate-950 dark:selection:bg-amber-300 dark:selection:text-slate-950">
      <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-xl focus:bg-brand-600 focus:px-5 focus:py-3 focus:text-white">Skip to content</a>
      {/* Mobile Sidebar Overlay */}
      {isMobileMenuOpen && (
        <div 
          className="fixed inset-0 bg-slate-900/20 dark:bg-slate-950/40 backdrop-blur-sm z-40 md:hidden"
          onClick={() => setIsMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar Container */}
      <div
        ref={sidebarRef}
        id="studio-navigation"
        className={`fixed inset-y-0 left-0 z-50 transform transition-transform duration-300 ease-in-out md:relative md:translate-x-0 ${
          isMobileMenuOpen ? "visible translate-x-0" : "invisible -translate-x-full md:visible"
        }`}
      >
        <Sidebar onClose={() => setIsMobileMenuOpen(false)} />
      </div>

      <div inert={isMobileMenuOpen} className="flex-1 flex flex-col min-w-0 h-full">
        <Navbar mobileMenuOpen={isMobileMenuOpen} onMenuClick={() => setIsMobileMenuOpen(true)} />
        
        <div className="relative flex min-h-0 flex-1">
          <main id="main-content" tabIndex={-1} className={`relative min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto ${panel ? "hidden lg:block" : "block"} px-4 py-5 md:px-6 md:py-7 xl:px-8`}>
            <div className="mx-auto h-full w-full min-w-0 max-w-7xl pb-16 2xl:max-w-[100rem]">{children}</div>
          </main>
          <div className={`${panel ? "flex" : "hidden"} min-h-0 w-full min-w-0 flex-col overflow-hidden border-slate-200 dark:border-white/10 lg:w-[min(30rem,36vw)] lg:border-l`}>
            {folder && <LibraryWorkspaceChat key={`editor-${user?.id}-${folder.id}`} open={panel === "editor"} folderId={folder.id} folderName={folder.name} requireAuth={requireAuth} />}
            <StudioHelp key={`help-${user?.id ?? "guest"}`} open={panel === "help"} pathname={pathname} userId={user?.id} requireAuth={requireAuth} onClose={() => setPanel(null)} />
            {panel && <div className="h-14 shrink-0 border-t border-slate-200 bg-background dark:border-white/10" />}
          </div>
          <div className="absolute bottom-2 right-3 z-20 flex items-center gap-2 sm:right-4" aria-label="Studio assistants">
            {folder && <button ref={editorButton} type="button" aria-controls="studio-editor-panel" aria-expanded={panel === "editor"} onClick={() => togglePanel("editor")}
              className={`inline-flex h-10 items-center gap-2 rounded-full border px-3.5 text-sm font-semibold shadow-md ${panel === "editor" ? "border-brand-300 bg-brand-50 text-brand-800 dark:bg-brand-950 dark:text-brand-100" : "border-transparent bg-action text-action-foreground hover:bg-action-hover"}`}>
              <Sparkles className="size-4" /> AI Editor
            </button>}
            <button ref={helpButton} type="button" aria-label="vgAI2 Help" title="vgAI2 Help" aria-controls="studio-help-panel" aria-expanded={panel === "help"} onClick={() => togglePanel("help")}
              className={`grid size-10 place-items-center rounded-full border shadow-md ${panel === "help" ? "border-brand-300 bg-brand-50 text-brand-800 dark:bg-brand-950 dark:text-brand-100" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-white/15 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"}`}>
              <CircleHelp className="size-5" />
            </button>
          </div>
        </div>

        <Footer />
      </div>
    </div>
  );
};

export default MainLayout;
