"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "next/navigation";
import {
  ChevronDown,
  Check,
  ClipboardList,
  Copy,
  Download,
  ImageIcon,
  Loader2,
  MapPin,
  Mic,
  Package,
  Palette,
  Pencil,
  Settings,
  Sparkles,
  Users,
} from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useCreditBalance } from "@/context/CreditBalanceContext";
import { useProjects } from "@/context/ProjectsContext";
import { authFetch } from "@/lib/api";
import { automaticSceneSplitCost, manualImagePromptCost, manualSceneSplitCost, sceneImageCreditCost } from "@/lib/credits";
import {
  buildDownloadTasks,
  runProjectDownload,
  supportsDirectoryPicker,
  type DownloadProgress as DownloadAllProgress,
} from "@/lib/downloadProject";
import CreditCoinIcon from "@/components/CreditCoinIcon";
import AlertMessagePopUp from "@/components/AlertMessagePopUp";
import ConformationMessagePopUp from "@/components/ConformationMessagePopUp";
import ChooseCharacterPopUp from "@/components/projectfolder/ChooseCharacterPopUp";
import ChooseStyleTemplatePopUp from "@/components/projectfolder/ChooseStyleTemplatePopUp";
import VoiceOverControllerPopUp from "@/components/projectfolder/VoiceOverControllerPopUp";
import AdvancedSettingsPopUp from "@/components/projectfolder/AdvancedSettingsPopUp";
import GenerateScenesManualPopUp from "@/components/projectfolder/GenerateScenesManualPopUp";
import ManualImageGenerationPromptCopyPopUp from "@/components/projectfolder/ManualImageGenerationPromptCopyPopUp";
import SceneCard from "@/components/projectfolder/SceneCard";
import type { VideoReferences } from "@/components/projectfolder/SceneReferences";
import ChooseVideoReferences from "@/components/projectfolder/ChooseVideoReferences";
import VideoContextSettings from "@/components/projectfolder/VideoContextSettings";
import type { VisualKind, VisualSheet } from "@/types/visualSheet";
import VideoMetaDataCard from "@/components/projectfolder/VideoMetaDataCard";
import type { Project, ProjectCharacter } from "@/types/project";
import type {
  Scene,
  GenerateScenesResponse,
  SceneScriptFormat,
  SceneSplitResult,
  SceneSplitReview,
  GenerateImagesManualResponse,
  GenerateScenesManualChargeResponse,
} from "@/types/scene";

const BASE_GENERATION_SECONDS_PER_1000_WORDS = 30;
const MAX_SCRIPT_WORDS = 4000;
const SCRIPT_AUTOSAVE_DELAY_MS = 600;

// "Generate All Images (Automatic)" pacing — no backend endpoint governs this,
// it's purely a client-side throttle so a big project doesn't fire 40+ OpenAI
// image calls at once and trip a provider rate limit. Also shared with each
// SceneCard's own Generate button via onAcquireImageSlot/onReleaseImageSlot, so
// the two can't together exceed the cap either.
const MAX_CONCURRENT_IMAGE_GENERATIONS = 5;
const BULK_IMAGE_BATCH_SIZE = 5;
const BULK_IMAGE_BATCH_BREAK_MS = 10_000;
const BULK_IMAGE_MEGA_BREAK_EVERY = 50;
const BULK_IMAGE_MEGA_BREAK_MS = 60_000;
const BULK_IMAGE_MAX_CONSECUTIVE_FAILURES = 5;

const countWords = (text: string) => {
  const trimmed = text.trim();
  return trimmed === "" ? 0 : trimmed.split(/\s+/).length;
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

interface BulkImageProgress {
  totalScenes: number; // every scene in the project at run start, e.g. 120
  startAlready: number; // scenes that already had a generated image before this run, e.g. 25
  targetCount: number; // scenes this run will actually attempt, e.g. 95
  completed: number; // newly generated so far *this run* — headline count is startAlready + completed
  failed: number;
  cancelled: number;
  batchIndex: number; // 1-based index of the batch currently in flight
  batchCount: number; // total number of batches this run will process
  batchSize: number; // size of the batch currently in flight
  pausingUntil: number | null;
  stopping: boolean;
}

export default function ProjectFolderPage() {
  const { project_id: projectId } = useParams<{ project_id: string }>();
  return <ProjectWorkspace key={projectId} projectId={projectId} />;
}

function ProjectWorkspace({ projectId }: { projectId: string }) {
  const { requireAuth } = useAuth();
  const { setBalance, reserveBalance, refreshBalance } = useCreditBalance();
  const { renameProject } = useProjects();

  const [project, setProject] = useState<Project | null>(null);
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [references, setReferences] = useState<VideoReferences>({ sheets: [], links: [] });
  const [referenceKind, setReferenceKind] = useState<VisualKind>();
  const [videoContextOpen, setVideoContextOpen] = useState(false);
  const [projectCharacters, setProjectCharacters] = useState<ProjectCharacter[]>([]);
  const [loading, setLoading] = useState(true);

  const [scriptDraft, setScriptDraft] = useState("");
  const [savingScript, setSavingScript] = useState(false);
  const scriptSaveInFlight = useRef(false);
  const [failedScriptSave, setFailedScriptSave] = useState<{ draft: string; message: string } | null>(null);
  const [scriptCopied, setScriptCopied] = useState(false);

  const [nameEditing, setNameEditing] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [savingName, setSavingName] = useState(false);

  const [charactersPopupOpen, setCharactersPopupOpen] = useState(false);
  const [styleTemplatePopupOpen, setStyleTemplatePopupOpen] = useState(false);
  const [voiceoverPopupOpen, setVoiceoverPopupOpen] = useState(false);
  const [advancedSettingsPopupOpen, setAdvancedSettingsPopupOpen] = useState(false);
  const [manualScenesPopupOpen, setManualScenesPopupOpen] = useState(false);
  const [manualImagesPopupOpen, setManualImagesPopupOpen] = useState(false);

  const [setupCollapsed, setSetupCollapsed] = useState(false);
  const [generatingScenes, setGeneratingScenes] = useState(false);
  const [splitFormat, setSplitFormat] = useState<{ projectId: string; format: SceneScriptFormat } | null>(null);
  const scriptFormat = splitFormat?.projectId === projectId ? splitFormat.format : "narration";
  const [sceneReview, setSceneReview] = useState<{ projectId: string; draft: SceneSplitReview; format: SceneScriptFormat } | null>(null);
  const [narrationReport, setNarrationReport] = useState<{ projectId: string; message: string } | null>(null);
  const [sceneReviewError, setSceneReviewError] = useState("");
  const [savingSceneReview, setSavingSceneReview] = useState(false);
  const sceneReviewInFlight = useRef(false);
  const [chargingManualScenes, setChargingManualScenes] = useState(false);
  const [chargingManualImages, setChargingManualImages] = useState(false);
  const [alert, setAlert] = useState<{
    title: string;
    message: string;
    type?: "success" | "error" | "warning" | "info";
  } | null>(null);

  // Shared image-generation concurrency pool — see MAX_CONCURRENT_IMAGE_GENERATIONS.
  const activeImageGenerationsRef = useRef(0);
  const [bulkImageProgress, setBulkImageProgress] = useState<BulkImageProgress | null>(null);
  const bulkImageStopRef = useRef(false);
  // Scene id -> the AbortController for that scene's currently in-flight
  // /generate_and_save call, so Stop can abort exactly what's running right now
  // instead of only preventing new requests from starting.
  const bulkImageInFlightRef = useRef<Map<string, AbortController>>(new Map());
  const [nowTick, setNowTick] = useState(() => Date.now());

  // "Download All" -- see lib/downloadProject.ts for the folder-picker /
  // zip-fallback split. A single AbortController for the whole run (not one
  // per file) both stops new fetches from starting and cancels whatever's
  // currently in flight the moment Stop is clicked.
  const [downloadProgress, setDownloadProgress] = useState<DownloadAllProgress | null>(null);
  const downloadAbortRef = useRef<AbortController | null>(null);

  const cancelSceneImageGeneration = useCallback(async (sceneId: string) => {
    try {
      await authFetch("/projects/scenes/cancel_generation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scene_id: sceneId, kind: "image" }),
      });
    } catch {
      // Best-effort, same as SceneCard's own cancelGeneration — a failed cancel
      // only risks the abandoned result still being saved server-side.
    }
  }, []);

  useEffect(() => {
    return () => {
      // Stop firing new requests if the user navigates away mid-run, and abort
      // whatever's currently in flight rather than letting it run to completion
      // in the background — credits already reserved for those still aren't
      // refunded (see app/credits.py), but nothing new should start or save.
      bulkImageStopRef.current = true;
      // bulkImageInFlightRef is a plain mutable Map we own, not a DOM ref —
      // reading .current at cleanup time (not a stale snapshot from mount) is
      // exactly what's wanted here.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      bulkImageInFlightRef.current.forEach((controller, sceneId) => {
        controller.abort();
        void cancelSceneImageGeneration(sceneId);
      });
      // Same idea for a "Download All" run in progress -- nothing here is
      // credit-charged the way image generation is, so there's no cancel
      // callback to fire, just the fetches to stop.
      downloadAbortRef.current?.abort();
    };
  }, [cancelSceneImageGeneration]);

  useEffect(() => {
    if (!bulkImageProgress?.pausingUntil) return;
    const id = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, [bulkImageProgress?.pausingUntil]);

  const tryAcquireImageSlot = useCallback(() => {
    if (activeImageGenerationsRef.current >= MAX_CONCURRENT_IMAGE_GENERATIONS) return false;
    activeImageGenerationsRef.current += 1;
    return true;
  }, []);

  const releaseImageSlot = useCallback(() => {
    activeImageGenerationsRef.current = Math.max(0, activeImageGenerationsRef.current - 1);
  }, []);

  const handleImageConcurrencyLimitReached = useCallback(() => {
    setAlert({
      type: "warning",
      title: "Too many images generating",
      message: `You can only generate up to ${MAX_CONCURRENT_IMAGE_GENERATIONS} images at once — wait for one to finish before starting another.`,
    });
  }, []);

  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;

    (async () => {
      setLoading(true);
      try {
        const [projectRes, scenesRes, charactersRes, referencesRes] = await Promise.all([
          authFetch(`/projects/${projectId}`),
          authFetch(`/projects/scenes/?project_id=${projectId}`),
          authFetch(`/projects/${projectId}/characters`),
          authFetch(`/video-references/${projectId}`),
        ]);
        const [projectData, scenesData, charactersData, referencesData] = await Promise.all([
          projectRes.json(),
          scenesRes.json(),
          charactersRes.json(),
          referencesRes.json(),
        ]);
        if (cancelled) return;
        setProject(projectData);
        setScriptDraft(projectData.script ?? "");
        setScenes(scenesData);
        setSetupCollapsed(scenesData.length > 0);
        setProjectCharacters(charactersData);
        setReferences(referencesData);
      } catch (err) {
        if (!cancelled) {
          setAlert({ title: "Failed to load project", message: err instanceof Error ? err.message : "Something went wrong." });
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const wordCount = useMemo(() => countWords(scriptDraft), [scriptDraft]);
  const scriptWordsOverLimit = Math.max(0, wordCount - MAX_SCRIPT_WORDS);
  const isProSceneSplit = project?.llm_model_id === "pro";
  const automaticCost = automaticSceneSplitCost(wordCount, project?.llm_model_id);
  const estimatedAutomaticSeconds = Math.max(
    BASE_GENERATION_SECONDS_PER_1000_WORDS,
    Math.ceil(wordCount / 1000) * BASE_GENERATION_SECONDS_PER_1000_WORDS,
  ) * (isProSceneSplit ? 2 : 1);
  const estimatedAutomaticWait = estimatedAutomaticSeconds >= 60
    ? `${Math.floor(estimatedAutomaticSeconds / 60)} minute${Math.floor(estimatedAutomaticSeconds / 60) === 1 ? "" : "s"}${estimatedAutomaticSeconds % 60 ? ` ${estimatedAutomaticSeconds % 60} seconds` : ""}`
    : `${estimatedAutomaticSeconds} seconds`;
  const manualCost = manualSceneSplitCost(wordCount);
  const manualImageCost = manualImagePromptCost(scenes.length);
  const hasStyleTemplate = !!project?.snapshot_styletemplate_name;
  // A lost save response can leave the server with a different script even
  // if the user has since reverted to the last confirmed draft.
  const scriptDirty = !!project && (scriptDraft !== (project.script ?? "") || failedScriptSave !== null);
  const scriptSaveError = scriptDirty && failedScriptSave?.draft === scriptDraft ? failedScriptSave.message : null;
  const scriptSavePending = savingScript || (scriptDirty && scriptWordsOverLimit === 0 && !scriptSaveError);
  const setupOpen = !scenes.length || !setupCollapsed || !!scriptSaveError || scriptWordsOverLimit > 0;
  const canSplitScenes = !scriptDirty && !savingScript && wordCount > 0 && scriptWordsOverLimit === 0 && hasStyleTemplate && !generatingScenes && !chargingManualScenes && sceneReview?.projectId !== projectId && !bulkImageProgress;

  // Scenes "Generate All Images (Automatic)" will actually touch — already-
  // generated scenes are skipped, and so are scenes with no image prompt (that
  // request would just 400 server-side, not a real generation attempt).
  const pendingImageScenes = useMemo(
    () => scenes.filter((s) => !s.generated_image_url && (s.scene_image_prompt ?? "").trim()),
    [scenes]
  );
  const referenceImageCounts = useMemo(() => {
    const counts = new Map<string, number>();
    const charactersWithImage = new Set(projectCharacters.filter(c => c.snapshot_character_sheet_url).map(c => c.id));
    const sheetImageCounts = new Map(references.sheets.map(sheet => [sheet.id, sheet.image_urls.length]));
    for (const scene of scenes) {
      counts.set(scene.id, scene.involved_characters.filter(ref => charactersWithImage.has(ref.id)).length);
    }
    for (const link of references.links) {
      counts.set(link.scene_id, (counts.get(link.scene_id) ?? 0) + (sheetImageCounts.get(link.sheet_id) ?? 0));
    }
    return counts;
  }, [scenes, projectCharacters, references]);
  const bulkImageCost = pendingImageScenes.reduce((total, scene) => total + sceneImageCreditCost(project?.image_model_id, referenceImageCounts.get(scene.id) ?? 0), 0);

  // Everything currently downloadable: generated scene images/animations plus
  // the video thumbnail if one exists. Voiceover is deliberately absent — see
  // lib/downloadProject.ts's module docstring for why. Recomputed whenever
  // scenes/project change so the button's file count and disabled state stay
  // accurate as generations complete.
  const downloadTasks = useMemo(
    () => (project ? buildDownloadTasks(project, scenes) : []),
    [project, scenes]
  );

  const saveScript = useCallback(async () => {
    if (!scriptDirty || scriptWordsOverLimit > 0 || scriptSaveInFlight.current) return;
    // Blur and the debounce can fire close together. Serialize writes so a
    // slower response for an older draft cannot overwrite a newer save.
    scriptSaveInFlight.current = true;
    setSavingScript(true);
    setFailedScriptSave(null);
    try {
      const res = await authFetch(`/projects/update/${projectId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ script: scriptDraft }),
      });
      const data: Project = await res.json();
      setProject((prev) => prev ? { ...prev, script: data.script } : prev);
    } catch (err) {
      setFailedScriptSave({ draft: scriptDraft, message: err instanceof Error ? err.message : "Something went wrong." });
    } finally {
      scriptSaveInFlight.current = false;
      setSavingScript(false);
    }
  }, [projectId, scriptDirty, scriptDraft, scriptWordsOverLimit]);

  useEffect(() => {
    if (!scriptDirty || scriptWordsOverLimit > 0 || savingScript || scriptSaveError) return;
    const timer = window.setTimeout(saveScript, SCRIPT_AUTOSAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [saveScript, savingScript, scriptDirty, scriptSaveError, scriptWordsOverLimit]);

  const handleCopyScript = async () => {
    if (!scriptDraft.trim()) return;
    try {
      await navigator.clipboard.writeText(scriptDraft);
      setScriptCopied(true);
      window.setTimeout(() => setScriptCopied(false), 1500);
    } catch {
      setAlert({
        title: "Couldn't copy script",
        message: "Your browser blocked clipboard access. Select the script and copy it manually instead.",
      });
    }
  };

  const startNameEditing = () => {
    if (!project) return;
    setNameDraft(project.name);
    setNameEditing(true);
  };

  const saveName = async () => {
    if (!project) return;
    const name = nameDraft.trim();
    if (!name || name === project.name) {
      setNameEditing(false);
      return;
    }
    setSavingName(true);
    try {
      await renameProject(project.id, name);
      setProject((prev) => prev ? { ...prev, name } : prev);
      setNameEditing(false);
    } catch (err) {
      setAlert({ title: "Failed to rename project", message: err instanceof Error ? err.message : "Something went wrong." });
    } finally {
      setSavingName(false);
    }
  };

  const handleGenerateScenesAutomatic = async () => {
    if (!project || !canSplitScenes || !requireAuth()) return;
    setGeneratingScenes(true);
    try {
      const liveBalance = await refreshBalance();
      if (liveBalance !== null && liveBalance < automaticCost) {
        setAlert({
          title: "Not enough credits",
          message: `Splitting this script into scenes costs ${automaticCost} credits, you have ${liveBalance}.`,
        });
        return;
      }
      // The backend reserves the cost before calling the LLM, so drop the balance now.
      reserveBalance(automaticCost);
      const res = await authFetch("/projects/scenes/generate_automatic", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ project_id: project.id, script_format: scriptFormat, review_narration_mismatch: true }),
      });
      const data: SceneSplitResult = await res.json();
      setBalance(data.credits_remaining);
      if ("status" in data) {
        setSceneReviewError("");
        setSceneReview({ projectId: project.id, draft: data, format: scriptFormat });
        return;
      }
      handleScenesGenerated(data);
    } catch (err) {
      setAlert({ title: "Failed to generate scenes", message: err instanceof Error ? err.message : "Something went wrong." });
      // Refunded, or rejected before anything was reserved — only the backend knows.
      void refreshBalance();
    } finally {
      setGeneratingScenes(false);
    }
  };

  const handleScenesGenerated = (data: GenerateScenesResponse) => {
    const message = data.narration_check === "speaker_labels_omitted"
      ? "Spoken text matches the saved script. Only recognized speaker labels were omitted from the scenes."
      : data.narration_check === "approved_mismatch"
        ? "Saved with the narration differences you approved. The original script is unchanged."
        : data.narration_check === "matched"
          ? "Scene text matches the saved script."
          : null;
    setNarrationReport(message ? { projectId, message } : null);
    setScenes(data.scenes);
    void authFetch(`/video-references/${projectId}`).then(r => r.json()).then(setReferences).catch(() => {
      setAlert({ title: "References not refreshed", message: "Reload this video to see the latest scene references." });
    });
    setSetupCollapsed(true);
    setProject((prev) =>
      prev
        ? {
            ...prev,
            title_of_video: data.title_of_video,
            description_of_video: data.description_of_video,
            tags_of_video: data.tags_of_video,
            thumbnail_prompt: data.thumbnail_prompt,
            // Re-splitting discards the previous batch's thumbnail server-side too.
            thumbnail_image_url: data.thumbnail_image_url,
          }
        : prev
    );
  };

  const handleConfirmSceneReview = async () => {
    if (!sceneReview || sceneReview.projectId !== projectId || sceneReviewInFlight.current) return;
    sceneReviewInFlight.current = true;
    setSavingSceneReview(true);
    setSceneReviewError("");
    try {
      const res = await authFetch("/projects/scenes/generate_manual", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          project_id: sceneReview.projectId, raw_response: sceneReview.draft.raw_response, script_format: sceneReview.format,
          narration_confirmation: sceneReview.draft.narration_confirmation,
        }),
      });
      const data: GenerateScenesResponse = await res.json();
      setBalance(data.credits_remaining);
      handleScenesGenerated(data);
      setSceneReview(null);
    } catch (err) {
      setSceneReviewError(err instanceof Error ? err.message : "The breakdown could not be saved.");
    } finally {
      sceneReviewInFlight.current = false;
      setSavingSceneReview(false);
    }
  };

  const handleOpenManualScenes = async () => {
    if (!project || !canSplitScenes || !requireAuth()) return;
    setChargingManualScenes(true);
    try {
      // The server determines whether the saved inputs are already unlocked.
      const res = await authFetch("/projects/scenes/generate_manual_charge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ project_id: project.id }),
      });
      const data: GenerateScenesManualChargeResponse = await res.json();
      setBalance(data.credits_remaining);
      setManualScenesPopupOpen(true);
    } catch (err) {
      setAlert({
        title: "Failed to charge for manual scene generation",
        message: err instanceof Error ? err.message : "Something went wrong.",
      });
      void refreshBalance();
    } finally {
      setChargingManualScenes(false);
    }
  };

  const handleOpenManualImages = async () => {
    if (!project || !requireAuth()) return;
    setChargingManualImages(true);
    try {
      const res = await authFetch("/projects/image/generate_manual", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ project_id: project.id }),
      });
      const data: GenerateImagesManualResponse = await res.json();
      setBalance(data.credits_remaining);
      setManualImagesPopupOpen(true);
    } catch (err) {
      setAlert({
        title: "Failed to charge for manual image generation",
        message: err instanceof Error ? err.message : "Something went wrong.",
      });
      void refreshBalance();
    } finally {
      setChargingManualImages(false);
    }
  };

  type SceneImageResult = { status: "success" } | { status: "failed"; message: string } | { status: "aborted" };

  const generateOneSceneImage = async (scene: Scene, signal: AbortSignal): Promise<SceneImageResult> => {
    if (!project) return { status: "failed", message: "Project not loaded." };
    // Mirror the backend reserving the cost up front — same as SceneCard's own
    // individual Generate button.
    const cost = sceneImageCreditCost(project.image_model_id, referenceImageCounts.get(scene.id) ?? 0);
    reserveBalance(cost);
    try {
      const res = await authFetch("/projects/image/generate_and_save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scene_id: scene.id, max_credits: cost }),
        signal,
      });
      const data = await res.json();
      setScenes((prev) => prev.map((s) => (s.id === data.scene.id ? data.scene : s)));
      setBalance(data.credits_remaining);
      return { status: "success" };
    } catch (err) {
      // Could be a refunded failure or a rejection before anything was
      // reserved — only the backend knows which.
      void refreshBalance();
      if (signal.aborted) return { status: "aborted" };
      return { status: "failed", message: err instanceof Error ? err.message : "Failed to generate image." };
    }
  };

  // Poll-based interruptible wait for the between-chunk cooldowns — a plain
  // sleep(breakMs) would leave Stop unresponsive for up to a full 60s if
  // clicked mid-break.
  const interruptibleSleep = async (ms: number) => {
    const stepMs = 250;
    let waited = 0;
    while (waited < ms && !bulkImageStopRef.current) {
      const step = Math.min(stepMs, ms - waited);
      await sleep(step);
      waited += step;
    }
  };

  const handleStopBulkImages = () => {
    bulkImageStopRef.current = true;
    setBulkImageProgress((prev) => (prev ? { ...prev, stopping: true } : prev));
    // Abort exactly what's running right now — the whole point of Stop is that
    // scenes still mid-generation get cut off (and stay charged, since the
    // backend already reserved their credits) rather than finishing in the
    // background. Mirrors SceneCard's own per-scene Cancel button.
    bulkImageInFlightRef.current.forEach((controller, sceneId) => {
      controller.abort();
      void cancelSceneImageGeneration(sceneId);
    });
  };

  const handleGenerateAllImagesAutomatic = async () => {
    if (!project || !requireAuth() || bulkImageProgress) return;
    const targets = pendingImageScenes;
    if (targets.length === 0) return;

    const liveBalance = await refreshBalance();
    if (liveBalance !== null && liveBalance < bulkImageCost) {
      setAlert({
        title: "Not enough credits",
        message: `Generating all ${targets.length} remaining scene images costs ${bulkImageCost} credits, you have ${liveBalance}.`,
      });
      return;
    }

    // Headline progress is against the whole project (e.g. 25/120), not just
    // what this run will attempt — scenes already generated before this run
    // started count toward the numerator from the first render.
    const totalScenes = scenes.length;
    const startAlready = scenes.filter((s) => !!s.generated_image_url).length;
    const batchCount = Math.ceil(targets.length / BULK_IMAGE_BATCH_SIZE);

    bulkImageStopRef.current = false;
    let consecutiveFailures = 0;
    let completed = 0;
    let failed = 0;
    let cancelled = 0;
    const errors: { sceneNumber: number; message: string }[] = [];

    setBulkImageProgress({
      totalScenes,
      startAlready,
      targetCount: targets.length,
      completed: 0,
      failed: 0,
      cancelled: 0,
      batchIndex: 1,
      batchCount,
      batchSize: Math.min(BULK_IMAGE_BATCH_SIZE, targets.length),
      pausingUntil: null,
      stopping: false,
    });

    for (let i = 0; i < targets.length && !bulkImageStopRef.current; i += BULK_IMAGE_BATCH_SIZE) {
      const chunk = targets.slice(i, i + BULK_IMAGE_BATCH_SIZE);
      const batchIndex = Math.floor(i / BULK_IMAGE_BATCH_SIZE) + 1;

      setBulkImageProgress((prev) =>
        prev ? { ...prev, batchIndex, batchSize: chunk.length, pausingUntil: null } : prev
      );

      // Each member of the chunk waits for its own slot rather than assuming
      // all 5 are free — a SceneCard's own Generate button can be holding one
      // or more of them at the same time.
      const results = await Promise.all(
        chunk.map(async (scene) => {
          while (!tryAcquireImageSlot()) {
            if (bulkImageStopRef.current) return null;
            await sleep(300);
          }
          if (bulkImageStopRef.current) {
            releaseImageSlot();
            return null;
          }
          const controller = new AbortController();
          bulkImageInFlightRef.current.set(scene.id, controller);
          try {
            return await generateOneSceneImage(scene, controller.signal);
          } finally {
            bulkImageInFlightRef.current.delete(scene.id);
            releaseImageSlot();
          }
        })
      );

      results.forEach((result, idx) => {
        if (result === null) return; // never started — stop was requested while queued
        if (result.status === "success") {
          completed += 1;
          consecutiveFailures = 0;
        } else if (result.status === "aborted") {
          cancelled += 1;
        } else {
          failed += 1;
          consecutiveFailures += 1;
          errors.push({ sceneNumber: chunk[idx].scene_number, message: result.message });
        }
      });

      setBulkImageProgress((prev) =>
        prev ? { ...prev, completed, failed, cancelled, pausingUntil: null, stopping: bulkImageStopRef.current } : prev
      );

      // 5 failures in a row is a strong signal something is systemically wrong
      // (bad API key, exhausted quota, policy block) rather than one-off image
      // failures — stop spending credits on a run that's unlikely to recover.
      if (consecutiveFailures >= BULK_IMAGE_MAX_CONSECUTIVE_FAILURES) {
        bulkImageStopRef.current = true;
        break;
      }

      const isLastChunk = i + BULK_IMAGE_BATCH_SIZE >= targets.length;
      if (!isLastChunk && !bulkImageStopRef.current) {
        const doneSoFar = completed + failed;
        const breakMs =
          doneSoFar > 0 && doneSoFar % BULK_IMAGE_MEGA_BREAK_EVERY === 0
            ? BULK_IMAGE_MEGA_BREAK_MS
            : BULK_IMAGE_BATCH_BREAK_MS;
        setBulkImageProgress((prev) => (prev ? { ...prev, pausingUntil: Date.now() + breakMs } : prev));
        await interruptibleSleep(breakMs);
      }
    }

    setBulkImageProgress(null);

    const summaryParts: string[] = [];
    if (completed > 0) summaryParts.push(`${completed} generated`);
    if (cancelled > 0) summaryParts.push(`${cancelled} cancelled (already charged since generation had started)`);
    if (failed > 0) summaryParts.push(`${failed} failed`);

    if (cancelled > 0 || failed > 0) {
      setAlert({
        type: cancelled > 0 && failed === 0 ? "info" : "warning",
        title: cancelled > 0
          ? "Generation stopped"
          : consecutiveFailures >= BULK_IMAGE_MAX_CONSECUTIVE_FAILURES
          ? `Stopped after ${BULK_IMAGE_MAX_CONSECUTIVE_FAILURES} images failed in a row`
          : "Some images failed to generate",
        message: [summaryParts.join(", "), errors.length > 0 ? errors.map((e) => `Scene ${e.sceneNumber}: ${e.message}`).join("\n") : null]
          .filter(Boolean)
          .join("\n\n"),
      });
    } else if (completed > 0) {
      setAlert({
        type: "success",
        title: "All images generated",
        message: `Generated ${completed} image${completed !== 1 ? "s" : ""} successfully.`,
      });
    }
  };

  const handleStopDownload = () => {
    downloadAbortRef.current?.abort();
    setDownloadProgress((prev) => (prev ? { ...prev, stopping: true } : prev));
  };

  const handleDownloadAll = async () => {
    if (!project || downloadProgress || downloadTasks.length === 0) return;

    const controller = new AbortController();
    downloadAbortRef.current = controller;
    setDownloadProgress({ total: downloadTasks.length, completed: 0, failed: 0, currentFiles: [], stopping: false });

    try {
      const result = await runProjectDownload(downloadTasks, project.name, setDownloadProgress, controller.signal);

      if (result === null) {
        // User closed the OS folder picker without choosing anything -- not
        // an error, nothing happened, no alert needed.
        return;
      }

      const summaryParts: string[] = [];
      if (result.succeeded > 0) summaryParts.push(`${result.succeeded} file${result.succeeded !== 1 ? "s" : ""} saved`);
      if (result.cancelled > 0) summaryParts.push(`${result.cancelled} cancelled`);
      if (result.failed.length > 0) summaryParts.push(`${result.failed.length} failed`);
      const destinationLabel =
        result.destination === "directory" ? `into "${result.destinationName}"` : `as ${result.destinationName}`;

      setAlert({
        type: result.failed.length > 0 ? "warning" : result.cancelled > 0 ? "info" : "success",
        title:
          result.failed.length > 0
            ? "Download finished with some failures"
            : result.cancelled > 0
            ? "Download stopped"
            : "Download complete",
        message: [
          `${summaryParts.join(", ")} ${destinationLabel}.`,
          result.failed.length > 0 ? result.failed.map((f) => `${f.filename}: ${f.message}`).join("\n") : null,
        ]
          .filter(Boolean)
          .join("\n\n"),
      });
    } catch (err) {
      setAlert({ title: "Download failed", message: err instanceof Error ? err.message : "Something went wrong." });
    } finally {
      setDownloadProgress(null);
      downloadAbortRef.current = null;
    }
  };

  if (loading) {
    // Scene count varies per project, so a pixel-exact skeleton isn't
    // possible the way it is for the fixed-shape card grids elsewhere — but
    // the header/script/menu/action-row section above the scene list is the
    // same fixed height on every project, and reserving that (plus a couple
    // scene-card-shaped placeholders as a "more is coming" signal) still cuts
    // out most of the jump a bare centered spinner leaves behind.
    return (
      <div className="flex flex-col gap-6 pb-16 animate-pulse" aria-hidden="true">
        <div className="h-8 w-64 max-w-full rounded bg-slate-100 dark:bg-slate-700/40" />

        <div className="flex flex-col lg:flex-row gap-4">
          <div className="flex-1 min-h-[320px] rounded-2xl bg-slate-100 dark:bg-slate-700/40" />
          <div className="lg:w-64 flex-shrink-0 flex flex-col gap-2.5">
            {Array.from({ length: 4 }).map((_, index) => (
              <div key={index} className="h-[52px] rounded-xl bg-slate-100 dark:bg-slate-700/40" />
            ))}
          </div>
        </div>

        <div className="flex flex-wrap gap-3">
          <div className="h-11 w-56 rounded-xl bg-slate-100 dark:bg-slate-700/40" />
          <div className="h-11 w-56 rounded-xl bg-slate-100 dark:bg-slate-700/40" />
        </div>

        {Array.from({ length: 2 }).map((_, index) => (
          <div
            key={index}
            className="rounded-2xl border border-slate-200 dark:border-border overflow-hidden"
          >
            <div className="h-11 border-b border-slate-100 dark:border-slate-700/60 bg-slate-50 dark:bg-slate-800/60" />
            <div className="p-4 h-64 bg-slate-100 dark:bg-slate-700/40" />
          </div>
        ))}
      </div>
    );
  }

  if (!project) {
    return (
      <div className="flex flex-col items-center justify-center text-center gap-3 py-20">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Project not found</h2>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-6 pb-16 animate-in fade-in duration-500">
      {/* Header */}
      <div className="flex min-w-0 flex-wrap items-center gap-3 rounded-3xl border border-brand-200/60 bg-gradient-to-r from-white to-brand-50 p-4 sm:p-6 dark:border-white/10 dark:from-surface dark:to-slate-900">
        <p className="eyebrow w-full">Video workspace</p>
        {nameEditing ? (
          <>
            <input
              autoFocus
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") saveName();
                if (e.key === "Escape") setNameEditing(false);
              }}
              onBlur={saveName}
              disabled={savingName}
              aria-label="Project name"
              className="w-full text-2xl md:text-3xl font-bold tracking-tight min-w-0 max-w-full text-slate-900 dark:text-white bg-transparent border-b-2 border-brand-400 focus:outline-none"
            />
            {savingName && <Loader2 className="w-4 h-4 animate-spin text-brand-500" />}
          </>
        ) : (
          <>
            <h1 className="max-w-full text-2xl md:text-3xl font-bold tracking-tight break-words min-w-0 text-slate-900 dark:text-white">{project.name}</h1>
            <button
              onClick={startNameEditing}
              aria-label="Rename project"
              className="p-1.5 text-slate-400 dark:text-slate-500 hover:text-brand-600 dark:hover:text-brand-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-all cursor-pointer"
            >
              <Pencil className="w-4 h-4" />
            </button>
          </>
        )}
        <span role="status" className="inline-flex items-center gap-1.5 rounded-full bg-brand-100 px-3 py-1 text-sm font-medium text-brand-800 dark:bg-brand-500/15 dark:text-brand-200">
          <ClipboardList aria-hidden="true" className="h-4 w-4" />
          {scenes.length.toLocaleString()} {scenes.length === 1 ? "scene" : "scenes"}
        </span>
      </div>

      <section aria-labelledby="script-stage" className="overflow-hidden rounded-2xl border border-brand-200 bg-white dark:border-brand-500/30 dark:bg-surface">
        <div className="flex flex-wrap items-center gap-3 bg-brand-50 px-4 py-4 dark:bg-brand-500/10 sm:px-5">
          <span aria-hidden="true" className="grid size-8 place-items-center rounded-full bg-brand-700 text-sm font-bold text-white">1</span>
          <div className="min-w-0 flex-1">
            <h2 id="script-stage" className="font-semibold text-slate-900 dark:text-white">Script &amp; scene breakdown</h2>
            <p className="mt-0.5 break-words text-xs text-slate-600 dark:text-slate-300">
              {setupOpen ? "Choose a style to split your script. Characters, objects, and locations are optional." : `${wordCount.toLocaleString()} words · ${project.snapshot_styletemplate_name ?? "No style"} · ${projectCharacters.length} characters · ${references.sheets.filter(sheet => sheet.kind === "object").length} objects · ${references.sheets.filter(sheet => sheet.kind === "location").length} locations`}
            </p>
          </div>
          {scenes.length > 0 && <button type="button" aria-controls="project-setup" aria-expanded={setupOpen}
            disabled={generatingScenes || chargingManualScenes || scriptSavePending || !!scriptSaveError || scriptWordsOverLimit > 0}
            onClick={() => setSetupCollapsed(setupOpen)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-brand-200 bg-white px-3 py-2 text-xs font-semibold text-brand-800 disabled:opacity-60 dark:border-white/15 dark:bg-surface dark:text-brand-200">
            {setupOpen ? "Collapse" : "Edit setup"}<ChevronDown className={`size-4 ${setupOpen ? "rotate-180" : ""}`} />
          </button>}
        </div>
        {narrationReport?.projectId === projectId && (
          <p role="status" className="border-t border-brand-100 px-4 py-2.5 text-xs text-slate-700 dark:border-white/10 dark:text-slate-300 sm:px-5">
            {narrationReport.message}
          </p>
        )}
        <div id="project-setup" hidden={!setupOpen} className="space-y-4 p-4 sm:p-5">
      <div className="flex flex-col lg:flex-row gap-4">
        <div className="flex-1 flex flex-col gap-1.5 min-w-0">
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="project-script" className="text-sm font-medium text-slate-700 dark:text-slate-300">Your script</label>
            <button
              type="button"
              onClick={handleCopyScript}
              disabled={!scriptDraft.trim()}
              aria-label={scriptCopied ? "Script copied" : "Copy script"}
              className="ml-auto inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-brand-700 dark:text-brand-300 hover:bg-brand-50 dark:hover:bg-brand-500/10 disabled:cursor-not-allowed disabled:opacity-50 transition-colors cursor-pointer"
            >
              {scriptCopied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span aria-live="polite">{scriptCopied ? "Copied" : "Copy script"}</span>
            </button>
            <span className="text-xs text-slate-400 dark:text-slate-500">
              {wordCount.toLocaleString()} words
            </span>
          </div>
          <p id="script-save-help" className="text-xs leading-5 text-slate-500 dark:text-slate-400">Changes save automatically (4,000 words maximum). The saved script is not changed by scene splitting.</p>
          {scriptWordsOverLimit > 0 && (
            <p role="alert" aria-live="polite" className="text-xs font-medium leading-5 text-red-600 dark:text-red-400">
              Please reduce your script by {scriptWordsOverLimit.toLocaleString()} words. Scripts are limited to 4,000 words.
            </p>
          )}
          <textarea
            id="project-script"
            aria-describedby="script-save-help"
            value={scriptDraft}
            onChange={(e) => setScriptDraft(e.target.value)}
            onBlur={() => { if (!scriptSaveError) void saveScript(); }}
            readOnly={generatingScenes || chargingManualScenes || savingSceneReview}
            placeholder="Paste your script here…"
            rows={16}
            className="w-full flex-1 min-h-[320px] px-4 py-3 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/60 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-brand-500/50 focus:border-brand-400 transition-all resize-none leading-relaxed"
          />
        </div>

        <div className="lg:w-64 flex-shrink-0 flex flex-col gap-2.5">
          <button
            onClick={() => requireAuth() && setCharactersPopupOpen(true)}
            className="flex items-center gap-3 px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-surface hover:border-brand-300 dark:hover:border-brand-500/50 transition-all cursor-pointer text-left"
          >
            <Users className="w-4.5 h-4.5 text-brand-500 flex-shrink-0" />
            <span className="flex-1 min-w-0 text-[13.5px] font-medium text-slate-700 dark:text-slate-200">Characters</span>
            <span className="text-xs text-slate-400 dark:text-slate-500 flex-shrink-0">{projectCharacters.length}</span>
          </button>

          <button
            onClick={() => requireAuth() && setStyleTemplatePopupOpen(true)}
            className="flex items-center gap-3 px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-surface hover:border-brand-300 dark:hover:border-brand-500/50 transition-all cursor-pointer text-left"
          >
            <Palette className="w-4.5 h-4.5 text-brand-500 flex-shrink-0" />
            <span className="min-w-0 flex-1 text-[13.5px] font-medium text-slate-700 dark:text-slate-200">
              Style template
              {project.snapshot_styletemplate_name && <span className="block truncate text-xs font-normal text-slate-500 dark:text-slate-400">{project.snapshot_styletemplate_name}</span>}
            </span>
            {!hasStyleTemplate && <span className="shrink-0 text-xs font-semibold text-brand-700 dark:text-brand-300">Required</span>}
          </button>

          {([{ kind: "object", label: "Objects", Icon: Package }, { kind: "location", label: "Locations", Icon: MapPin }] as const).map(({ kind, label, Icon }) => (
            <button key={kind} type="button" onClick={() => requireAuth() && setReferenceKind(kind)}
              className="flex items-center gap-3 px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-surface hover:border-brand-300 dark:hover:border-brand-500/50 transition-all cursor-pointer text-left">
              <Icon aria-hidden="true" className="w-4.5 h-4.5 shrink-0 text-brand-500" />
              <span className="flex-1 text-[13.5px] font-medium text-slate-700 dark:text-slate-200">{label}</span>
              <span className="shrink-0 text-xs text-slate-500 dark:text-slate-400">{references.sheets.filter(sheet => sheet.kind === kind).length}</span>
            </button>
          ))}

          <button
            onClick={() => requireAuth() && setVoiceoverPopupOpen(true)}
            className="flex items-center gap-3 px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-surface hover:border-brand-300 dark:hover:border-brand-500/50 transition-all cursor-pointer text-left"
          >
            <Mic className="w-4.5 h-4.5 text-emerald-500 flex-shrink-0" />
            <span className="flex-1 min-w-0 text-[13.5px] font-medium text-slate-700 dark:text-slate-200">Voiceover settings</span>
          </button>

          <button
            onClick={() => requireAuth() && setAdvancedSettingsPopupOpen(true)}
            className="flex items-center gap-3 px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-surface hover:border-brand-300 dark:hover:border-brand-500/50 transition-all cursor-pointer text-left"
          >
            <Settings className="w-4.5 h-4.5 text-slate-500 flex-shrink-0" />
            <span className="flex-1 min-w-0 text-[13.5px] font-medium text-slate-700 dark:text-slate-200">Advanced Settings</span>
          </button>
          <button type="button" className="min-h-10 self-start rounded-lg px-3 text-sm font-medium text-brand-700 underline-offset-4 hover:underline dark:text-brand-300" onClick={() => requireAuth() && setVideoContextOpen(true)}>Video context</button>
        </div>
      </div>

      <div className="max-w-xl space-y-1.5">
        <label htmlFor="scene-script-format" className="block text-sm font-medium text-slate-700 dark:text-slate-200">Script format</label>
        <select
          id="scene-script-format"
          aria-describedby="scene-script-format-help"
          value={scriptFormat}
          onChange={(event) => setSplitFormat({ projectId, format: event.target.value === "dialogue" ? "dialogue" : "narration" })}
          disabled={generatingScenes || chargingManualScenes || manualScenesPopupOpen || sceneReview?.projectId === projectId || savingSceneReview}
          className="max-w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-border dark:bg-surface dark:text-slate-100"
        >
          <option value="narration">Narration — keep every word</option>
          <option value="dialogue">Dialogue — omit speaker labels only</option>
        </select>
        <p id="scene-script-format-help" className="text-xs text-slate-500 dark:text-slate-400">
          {scriptFormat === "dialogue"
            ? "For stories, skits, or ads. Start each turn on a new line, like “Sana: …”. Speaker labels stay in the original script."
            : "For explainers, finance videos, or any script you want copied verbatim, including headings and colons."}
          {" Any narration difference requires review before replacing scenes."}
        </p>
      </div>

      {!hasStyleTemplate && (
        <p className="text-xs text-amber-600 dark:text-amber-400">Import a style template before generating scenes.</p>
      )}

      {scenes.length > 0 && <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
        {bulkImageProgress ? "Finish or stop image generation before splitting again." : "Splitting again replaces all current scenes, images, animations and the thumbnail."}
      </p>}
      <div className="flex flex-wrap items-center gap-3 border-t border-slate-200 pt-4 dark:border-white/10">
        <button
          onClick={handleGenerateScenesAutomatic}
          disabled={!canSplitScenes}
          className="flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-action-foreground bg-action hover:bg-action-hover rounded-xl shadow-md shadow-brand-200 dark:shadow-brand-900/40 transition-all active:scale-95 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {generatingScenes ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
          {generatingScenes ? "Splitting script…" : "Split script automatically"}
          {wordCount > 0 && (
            <span className="flex items-center gap-1 pl-2 ml-1 border-l border-white/30 text-white/90">
              <CreditCoinIcon className="w-3.5 h-3.5" />
              {automaticCost}
            </span>
          )}
        </button>

        {generatingScenes && (
          <p role="status" className="basis-full text-xs text-brand-700 dark:text-brand-300">
            Generating scenes with {isProSceneSplit ? "Pro" : "Base"} model. This script usually takes about {estimatedAutomaticWait}; please wait.
          </p>
        )}

        <button
          onClick={handleOpenManualScenes}
          disabled={!canSplitScenes}
          className="flex items-center gap-2 rounded-xl border border-brand-300 px-5 py-2.5 text-sm font-semibold text-brand-800 hover:bg-brand-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-brand-500/40 dark:text-brand-200 dark:hover:bg-brand-500/10"
        >
          {chargingManualScenes ? <Loader2 className="w-4 h-4 animate-spin" /> : <ClipboardList className="w-4 h-4" />}
          Split script manually
          {wordCount > 0 && (
            <span className="flex items-center gap-1 pl-2 ml-1 border-l border-emerald-200 dark:border-emerald-500/30">
              <CreditCoinIcon className="w-3.5 h-3.5" />
              {manualCost} first unlock
            </span>
          )}
        </button>

        <p className="basis-full text-xs text-slate-500 dark:text-slate-400">
          If an AI breakdown needs review, you pay for the draft even if you discard it. Confirming that draft costs nothing extra.
        </p>
        <div role="status" className="basis-full empty:hidden">
          {scriptSavePending && (
            <p className="flex items-center gap-2 text-sm text-brand-700 dark:text-brand-300">
              <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
              Saving your script… You can generate scenes once it&apos;s saved.
            </p>
          )}
          {scriptSaveError && (
            <div className="flex flex-wrap items-center gap-2 text-sm text-red-600 dark:text-red-400">
              <span>Couldn&apos;t save your script. {scriptSaveError}</span>
              <button type="button" onClick={saveScript} className="font-semibold underline cursor-pointer">
                Retry save
              </button>
            </div>
          )}
        </div>
      </div>

        </div>
      </section>

      {scenes.length > 0 && (
        <section aria-labelledby="image-stage" className="rounded-2xl border border-teal-200 bg-teal-50/70 p-4 dark:border-teal-500/30 dark:bg-teal-500/5 sm:p-5">
          <div className="mb-4 flex items-center gap-3">
            <span aria-hidden="true" className="grid size-8 place-items-center rounded-full bg-teal-700 text-sm font-bold text-white">2</span>
            <div>
              <h2 id="image-stage" className="font-semibold text-slate-900 dark:text-white">Scene images &amp; downloads</h2>
              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">{scenes.filter((scene) => scene.generated_image_url).length} of {scenes.length} images ready. Automatic generation skips existing images.</p>
            </div>
          </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            onClick={handleGenerateAllImagesAutomatic}
            disabled={generatingScenes || chargingManualScenes || !!bulkImageProgress || pendingImageScenes.length === 0}
            title={pendingImageScenes.length === 0 ? "All scene images are already generated" : undefined}
            className="flex items-center gap-2 rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {bulkImageProgress ? <Loader2 className="w-4 h-4 animate-spin" /> : <ImageIcon className="w-4 h-4" />}
            {bulkImageProgress ? "Creating images…" : "Generate missing images"}
            {pendingImageScenes.length > 0 && (
              <span className="flex items-center gap-1 pl-2 ml-1 border-l border-white/30 text-white/90">
                <CreditCoinIcon className="w-3.5 h-3.5" />
                {bulkImageCost}
              </span>
            )}
          </button>

          <button
            onClick={handleOpenManualImages}
            disabled={chargingManualImages || generatingScenes || chargingManualScenes}
            className="flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10 hover:bg-emerald-100 dark:hover:bg-emerald-500/20 border border-emerald-100 dark:border-emerald-500/30 rounded-xl transition-all active:scale-95 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {chargingManualImages ? <Loader2 className="w-4 h-4 animate-spin" /> : <ImageIcon className="w-4 h-4" />}
            Copy image prompts (manual)
            <span className="flex items-center gap-1 pl-2 ml-1 border-l border-emerald-200 dark:border-emerald-500/30">
              <CreditCoinIcon className="w-3.5 h-3.5" />
              {manualImageCost} first unlock
            </span>
          </button>

          <button
            onClick={handleDownloadAll}
            disabled={!!downloadProgress || downloadTasks.length === 0}
            title={
              downloadTasks.length === 0
                ? "Nothing generated yet — there are no images, animations, or a thumbnail to download."
                : supportsDirectoryPicker()
                ? "Choose a folder — images go in images/, animations in animation/, and the thumbnail in the folder itself."
                : "Your browser can't choose a folder directly, so this downloads everything as one .zip instead. Use Chrome or Edge to save straight to a folder."
            }
            className="flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10 hover:bg-emerald-100 dark:hover:bg-emerald-500/20 border border-emerald-100 dark:border-emerald-500/30 rounded-xl transition-all active:scale-95 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {downloadProgress ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            Download All
            {downloadTasks.length > 0 && (
              <span className="pl-2 ml-1 border-l border-emerald-200 dark:border-emerald-500/30 text-emerald-600/80 dark:text-emerald-400/80 font-normal">
                {downloadTasks.length} file{downloadTasks.length !== 1 ? "s" : ""}
              </span>
            )}
          </button>
        </div>
        </section>
      )}

      {downloadProgress && (
        <div className="rounded-xl border border-emerald-100 dark:border-emerald-500/30 bg-emerald-50/70 dark:bg-emerald-500/10 px-4 py-3 flex flex-col gap-2">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex flex-col gap-0.5">
              <span className="flex items-center gap-2 text-[13px] font-medium text-emerald-700 dark:text-emerald-300">
                <Loader2 className="w-4 h-4 animate-spin" />
                {downloadProgress.completed}/{downloadProgress.total} files saved
                {downloadProgress.failed > 0 && (
                  <span className="text-red-600 dark:text-red-400">· {downloadProgress.failed} failed</span>
                )}
              </span>
              <span className="text-[12px] text-emerald-600/80 dark:text-emerald-400/80 pl-6">
                {downloadProgress.stopping
                  ? "Stopping — finishing what's already in flight…"
                  : downloadProgress.currentFiles.length > 0
                  ? `Downloading ${downloadProgress.currentFiles.slice(0, 2).join(", ")}${
                      downloadProgress.currentFiles.length > 2
                        ? ` +${downloadProgress.currentFiles.length - 2} more`
                        : ""
                    }…`
                  : "Starting…"}
              </span>
            </div>
            <button
              onClick={handleStopDownload}
              disabled={downloadProgress.stopping}
              className="text-[12px] font-semibold text-red-600 dark:text-red-400 hover:underline cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed disabled:no-underline"
            >
              {downloadProgress.stopping ? "Stopping…" : "Stop"}
            </button>
          </div>
          <div className="h-1.5 rounded-full bg-emerald-100 dark:bg-emerald-950/50 overflow-hidden">
            <div
              className="h-full bg-emerald-600 transition-all duration-300"
              style={{
                width: `${Math.min(100, (downloadProgress.completed / Math.max(1, downloadProgress.total)) * 100)}%`,
              }}
            />
          </div>
        </div>
      )}

      {bulkImageProgress && (
        <div className="rounded-xl border border-brand-100 dark:border-brand-500/30 bg-brand-50/70 dark:bg-brand-500/10 px-4 py-3 flex flex-col gap-2">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex flex-col gap-0.5">
              <span className="flex items-center gap-2 text-[13px] font-medium text-brand-700 dark:text-brand-300">
                <Loader2 className="w-4 h-4 animate-spin" />
                {bulkImageProgress.startAlready + bulkImageProgress.completed}/{bulkImageProgress.totalScenes} images
                generated
                {bulkImageProgress.failed > 0 && (
                  <span className="text-red-600 dark:text-red-400">· {bulkImageProgress.failed} failed</span>
                )}
                {bulkImageProgress.cancelled > 0 && (
                  <span className="text-slate-500 dark:text-slate-400">· {bulkImageProgress.cancelled} cancelled</span>
                )}
              </span>
              <span className="text-[12px] text-brand-600/80 dark:text-brand-400/80 pl-6">
                {bulkImageProgress.stopping
                  ? "Stopping — cancelling images in progress…"
                  : bulkImageProgress.pausingUntil
                  ? `Pausing ${Math.max(0, Math.ceil((bulkImageProgress.pausingUntil - nowTick) / 1000))}s to avoid rate limits…`
                  : `Generating batch ${bulkImageProgress.batchIndex}/${bulkImageProgress.batchCount} (${bulkImageProgress.batchSize} image${bulkImageProgress.batchSize !== 1 ? "s" : ""})…`}
              </span>
            </div>
            <button
              onClick={handleStopBulkImages}
              disabled={bulkImageProgress.stopping}
              className="text-[12px] font-semibold text-red-600 dark:text-red-400 hover:underline cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed disabled:no-underline"
            >
              {bulkImageProgress.stopping ? "Stopping…" : "Stop"}
            </button>
          </div>
          <div className="h-1.5 rounded-full bg-brand-100 dark:bg-brand-950/50 overflow-hidden">
            <div
              className="h-full bg-brand-600 transition-all duration-300"
              style={{
                width: `${Math.min(
                  100,
                  ((bulkImageProgress.startAlready + bulkImageProgress.completed) / bulkImageProgress.totalScenes) * 100
                )}%`,
              }}
            />
          </div>
        </div>
      )}

      {project.title_of_video && (
        <VideoMetaDataCard
          project={project}
          onThumbnailGenerated={(url) => setProject((prev) => (prev ? { ...prev, thumbnail_image_url: url } : prev))}
          onMetadataSaved={(updated) => setProject(updated)}
        />
      )}

      {scenes.length > 0 && (
        <div className="flex flex-col gap-5">
          {scenes.map((scene) => (
            <SceneCard
              key={`${scene.id}:${scene.generated_image_url ?? "no-image"}`}
              scene={scene}
              projectCharacters={projectCharacters}
              references={references}
              onSceneCharactersChanged={rows => setScenes(previous => previous.map(item => item.id === scene.id ? { ...item, involved_characters: rows } : item))}
              onCharacterUpdated={updated => setProjectCharacters(prev => prev.map(c => c.id === updated.id ? updated : c))}
              onSheetUpdated={sheet => setReferences(previous => ({ ...previous, sheets: previous.sheets.map(item => item.id === sheet.id ? sheet : item) }))}
              onReferenceChange={(id, checked) => setReferences(previous => ({ ...previous, links: checked
                ? [...previous.links, { scene_id: scene.id, sheet_id: id }]
                : previous.links.filter(link => link.scene_id !== scene.id || link.sheet_id !== id) }))}
              videoAspectRatio={project.snapshot_styletemplate_video_aspect_ratio}
              imageModelId={project.image_model_id}
              referenceImageCount={referenceImageCounts.get(scene.id) ?? 0}
              animationModelId={project.animation_model_id}
              onUpdated={(updated) => setScenes((prev) => prev.map((s) => (s.id === updated.id ? updated : s)))}
              onDeleted={(id) => setScenes((prev) => prev.filter((s) => s.id !== id))}
              onInserted={(updatedScenes) => setScenes(updatedScenes)}
              onAcquireImageSlot={tryAcquireImageSlot}
              onReleaseImageSlot={releaseImageSlot}
              onImageConcurrencyLimitReached={handleImageConcurrencyLimitReached}
            />
          ))}
        </div>
      )}

      {referenceKind && <ChooseVideoReferences key={`${project.id}:${referenceKind}`} projectId={project.id} folderId={project.folder_id} kind={referenceKind} sheets={references.sheets} close={() => setReferenceKind(undefined)}
        onSheet={(sheet: VisualSheet) => setReferences(previous => ({ ...previous, sheets: [...previous.sheets.filter(item => item.id !== sheet.id), sheet] }))} />}
      {videoContextOpen && <VideoContextSettings key={project.id} project={project} close={() => setVideoContextOpen(false)}
        onSaved={updated => setProject(previous => previous?.id === updated.id ? { ...previous, ...updated, script: previous.script } : previous)} />}
      <ChooseCharacterPopUp
        isOpen={charactersPopupOpen}
        onClose={() => setCharactersPopupOpen(false)}
        projectId={project.id}
        folderId={project.folder_id}
        importedCharacters={projectCharacters}
        onImported={(chars) => setProjectCharacters(chars)}
        onRemoved={(id) => setProjectCharacters((prev) => prev.filter((c) => c.id !== id))}
        onCharacterUpdated={(updated) =>
          setProjectCharacters((prev) => prev.map((c) => (c.id === updated.id ? updated : c)))
        }
      />

      <ChooseStyleTemplatePopUp
        isOpen={styleTemplatePopupOpen}
        onClose={() => setStyleTemplatePopupOpen(false)}
        projectId={project.id}
        project={project}
        onImported={(updated) => setProject(updated)}
      />

      <VoiceOverControllerPopUp
        isOpen={voiceoverPopupOpen}
        onClose={() => setVoiceoverPopupOpen(false)}
        projectId={project.id}
        initialSettings={{
          vo_voice_id: project.vo_voice_id ?? "95etAma035P6Ys5iv7Oo",
          vo_model_id: project.vo_model_id ?? "eleven_multilingual_v2",
          vo_stability: project.vo_stability ?? 40,
          vo_similarity: project.vo_similarity ?? 70,
          vo_style: project.vo_style ?? 30,
          vo_speaker_boost: project.vo_speaker_boost ?? true,
          vo_speed: project.vo_speed ?? 0.88,
        }}
        onSaved={(updated) => setProject(updated)}
      />

      <AdvancedSettingsPopUp
        isOpen={advancedSettingsPopupOpen}
        onClose={() => setAdvancedSettingsPopupOpen(false)}
        projectId={project.id}
        currentLlmModelId={project.llm_model_id}
        currentImageModelId={project.image_model_id}
        currentAnimationModelId={project.animation_model_id}
        onSaved={(updated) => setProject(updated)}
      />

      <ConformationMessagePopUp
        isOpen={sceneReview?.projectId === projectId}
        onClose={() => setSceneReview(null)}
        onConfirm={() => void handleConfirmSceneReview()}
        title="The breakdown differs from your saved script"
        message={sceneReview ? `${sceneReview.draft.message} The AI split used ${sceneReview.draft.credits_spent} ${sceneReview.draft.credits_spent === 1 ? "credit" : "credits"}; saving this draft costs nothing more. Existing scenes and media will be replaced only if you continue. Your original script stays unchanged.${sceneReviewError ? ` ${sceneReviewError}` : ""}` : ""}
        confirmText="Use this breakdown anyway"
        cancelText="Keep current scenes"
        confirming={savingSceneReview}
        isDestructive
      />

      <GenerateScenesManualPopUp
        visualSheets={references.sheets}
        isOpen={manualScenesPopupOpen}
        onClose={() => setManualScenesPopupOpen(false)}
        project={project}
        projectCharacters={projectCharacters}
        scriptFormat={scriptFormat}
        onGenerated={handleScenesGenerated}
      />

      <ManualImageGenerationPromptCopyPopUp
        references={references}
        isOpen={manualImagesPopupOpen}
        onClose={() => setManualImagesPopupOpen(false)}
        scenes={scenes}
        projectCharacters={projectCharacters}
      />

      <AlertMessagePopUp
        isOpen={!!alert}
        onClose={() => setAlert(null)}
        title={alert?.title ?? ""}
        message={alert?.message ?? ""}
        type={alert?.type ?? "error"}
      />
    </div>
  );
}
