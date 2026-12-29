"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { authFetch } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";

export interface VideoFolder {
  id: string;
  name: string;
  context: string;
}

export interface ProjectListItem {
  id: string;
  folder_id: string;
  name: string;
  is_liked: boolean;
  is_hidden: boolean;
  thumbnail_image_url: string | null;
  snapshot_styletemplate_video_aspect_ratio: string | null;
  created_at: string;
}

interface ProjectsContextType {
  projects: ProjectListItem[];
  loading: boolean;
  refresh: () => Promise<void>;
  folders: VideoFolder[];
  saveFolder: (settings: Partial<Omit<VideoFolder, "id">>, id?: string) => Promise<VideoFolder>;
  removeFolder: (id: string, destination?: string, discardAssets?: boolean) => Promise<void>;
  scriptToImport: { name: string; script: string } | null;
  stageScript: (draft: { name: string; script: string } | null) => void;
  createProject: (folderId: string, name: string, script?: string) => Promise<ProjectListItem>;
  renameProject: (id: string, name: string) => Promise<void>;
  removeProject: (id: string) => Promise<void>;
  removeProjects: (ids: string[]) => Promise<void>;
  toggleLike: (id: string, liked: boolean) => Promise<void>;
  setProjectHidden: (id: string, hidden: boolean) => Promise<void>;
}

interface ProjectRow {
  id: string;
  folder_id: string;
  name: string;
  is_liked: boolean;
  is_hidden: boolean;
  thumbnail_image_url: string | null;
  snapshot_styletemplate_video_aspect_ratio: string | null;
  created_at: string;
}

const toListItem = (p: ProjectRow): ProjectListItem => ({
  id: p.id,
  folder_id: p.folder_id,
  name: p.name,
  is_liked: p.is_liked,
  is_hidden: p.is_hidden,
  thumbnail_image_url: p.thumbnail_image_url,
  snapshot_styletemplate_video_aspect_ratio: p.snapshot_styletemplate_video_aspect_ratio,
  created_at: p.created_at,
});

const ProjectsContext = createContext<ProjectsContextType | undefined>(undefined);

export const ProjectsProvider = ({ children }: { children: React.ReactNode }) => {
  const { user, loading: authLoading } = useAuth();
  const [projects, setProjects] = useState<ProjectListItem[]>([]);
  const [folders, setFolders] = useState<VideoFolder[]>([]);
  const [staged, setStaged] = useState<{ owner: string; name: string; script: string } | null>(null);
  const [loadedOwner, setLoadedOwner] = useState<string>();
  const userId = user?.id;
  const stageScript = useCallback((draft: { name: string; script: string } | null) => {
    setStaged(draft && userId ? { ...draft, owner: userId } : null);
  }, [userId]);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    if (!userId) return;
    try {
      const [rows, folders] = await Promise.all([authFetch("/projects/").then(r => r.json()), authFetch("/folders/").then(r => r.json())]);
      setProjects(rows.map(toListItem));
      setFolders(folders);
      setLoadedOwner(userId);
    } catch {
      // Non-fatal: sidebar just shows whatever it last had.
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    // AuthContext's initial getSession() hasn't resolved yet — `user` being
    // null right now doesn't mean logged out, it means "don't know yet." Bail
    // without touching `projects`/`loading`, so Sidebar/`/liked_projects` stay
    // on their loading state on a hard refresh instead of flashing the
    // logged-out view and then popping the real projects in a moment later.
    if (authLoading) return;

    if (!userId) {
      const timer = setTimeout(() => {
        setProjects([]);
        setFolders([]);
        setLoadedOwner(undefined);
        setStaged(null);
        setLoading(false);
      }, 0);
      return () => clearTimeout(timer);
    }

    let cancelled = false;
    Promise.all([authFetch("/projects/").then(r => r.json()), authFetch("/folders/").then(r => r.json())])
      .then(([rows, folders]) => {
        if (!cancelled) {
          setProjects(rows.map(toListItem));
          setFolders(folders);
          setLoadedOwner(userId);
        }
      })
      .catch(() => {
        // Non-fatal: sidebar just shows whatever it last had.
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [userId, authLoading]);

  const saveFolder = useCallback(async (settings: Partial<Omit<VideoFolder, "id">>, id?: string) => {
    const res = await authFetch(id ? `/folders/${id}` : "/folders/", {
      method: id ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(settings),
    });
    const folder: VideoFolder = await res.json();
    setFolders(rows => id ? rows.map(row => row.id === id ? folder : row) : [...rows, folder]);
    return folder;
  }, []);

  const removeFolder = useCallback(async (id: string, destination?: string, discardAssets?: boolean) => {
    const query = new URLSearchParams();
    if (destination) query.set("move_to", destination);
    if (discardAssets) query.set("discard_assets", "true");
    const path = `/folders/${id}?${query}`;
    try {
      await authFetch(path, { method: "DELETE" });
    } catch (err) {
      // Folder membership can change in another tab while the dialog is open.
      await refresh();
      throw err;
    }
    setFolders(rows => rows.filter(row => row.id !== id));
    if (destination) {
      setProjects(rows => rows.map(row => row.folder_id === id ? { ...row, folder_id: destination } : row));
    }
  }, [refresh]);

  const createProject = useCallback(async (folderId: string, name: string, script?: string) => {
    const res = await authFetch("/projects/create", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ folder_id: folderId, name, script }),
    });
    const created: ProjectRow = await res.json();
    const item = toListItem(created);
    setProjects((prev) => [item, ...prev]);
    return item;
  }, []);

  const renameProject = useCallback(async (id: string, name: string) => {
    await authFetch(`/projects/update/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    setProjects((prev) => prev.map((p) => (p.id === id ? { ...p, name } : p)));
  }, []);

  const removeProject = useCallback(async (id: string) => {
    await authFetch(`/projects/delete/${id}`, { method: "DELETE" });
    setProjects((prev) => prev.filter((p) => p.id !== id));
  }, []);

  const removeProjects = useCallback(async (ids: string[]) => {
    if (ids.length === 0) return;
    const uniqueIds = [...new Set(ids)];
    await authFetch("/projects/delete/batch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ project_ids: uniqueIds }),
    });
    const deleted = new Set(uniqueIds);
    setProjects((prev) => prev.filter((p) => !deleted.has(p.id)));
  }, []);

  // Single source of truth for is_liked -- the sidebar and /liked_projects both
  // read from this same context, so an optimistic update here is what keeps them
  // in sync with no lag rather than each page holding its own copy.
  const toggleLike = useCallback(async (id: string, liked: boolean) => {
    setProjects((prev) => prev.map((p) => (p.id === id ? { ...p, is_liked: liked } : p)));
    try {
      await authFetch(`/projects/update/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ is_liked: liked }),
      });
    } catch (err) {
      setProjects((prev) => prev.map((p) => (p.id === id ? { ...p, is_liked: !liked } : p)));
      throw err;
    }
  }, []);

  const setProjectHidden = useCallback(async (id: string, hidden: boolean) => {
    setProjects((prev) => prev.map((p) => (p.id === id ? { ...p, is_hidden: hidden } : p)));
    try {
      await authFetch(`/projects/update/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ is_hidden: hidden }),
      });
    } catch (err) {
      setProjects((prev) => prev.map((p) => (p.id === id ? { ...p, is_hidden: !hidden } : p)));
      throw err;
    }
  }, []);

  return (
    <ProjectsContext.Provider
      value={{ projects: loadedOwner === userId ? projects : [], folders: loadedOwner === userId ? folders : [],
        loading: authLoading || loading, refresh, saveFolder, removeFolder, scriptToImport: staged?.owner === userId ? staged : null, stageScript, createProject, renameProject, removeProject, removeProjects, toggleLike, setProjectHidden }}
    >
      {children}
    </ProjectsContext.Provider>
  );
};

export const useProjects = () => {
  const context = useContext(ProjectsContext);
  if (!context) {
    throw new Error("useProjects must be used within a ProjectsProvider");
  }
  return context;
};
