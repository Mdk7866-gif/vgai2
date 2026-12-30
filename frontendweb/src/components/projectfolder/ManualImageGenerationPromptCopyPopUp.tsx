"use client";

import React, { useId, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import Image from "next/image";
import { Check, Copy, ImageIcon, Layers, Loader2, X } from "lucide-react";
import { copyImagesToClipboard } from "@/lib/download";
import { useDialogFocus } from "@/hooks/useDialogFocus";
import type { ProjectCharacter } from "@/types/project";
import type { Scene } from "@/types/scene";
import type { VideoReferences } from "./SceneReferences";

const BATCH_SIZE_OPTIONS = [5, 10, 20] as const;
const DEFAULT_BATCH_SIZE = 10;

type CopyStatus = "idle" | "copying" | "copied" | "failed";

interface ManualImageGenerationPromptCopyPopUpProps {
  isOpen: boolean;
  onClose: () => void;
  scenes: Scene[];
  projectCharacters: ProjectCharacter[];
  references: VideoReferences;
}

const referenceGroups = { character: "Characters", object: "Objects", location: "Locations" } as const;
type ReferenceEntry = {
  id: string;
  kind: keyof typeof referenceGroups;
  name: string;
  description: string;
  urls: string[];
  sceneIds: Set<string>;
};

function buildReferenceEntries(scenes: Scene[], characters: ProjectCharacter[], references: VideoReferences): ReferenceEntry[] {
  const characterScenes = new Map<string, Set<string>>();
  const visualScenes = new Map<string, Set<string>>();
  function link(map: Map<string, Set<string>>, id: string, sceneId: string) {
    const ids = map.get(id) ?? new Set<string>();
    ids.add(sceneId);
    map.set(id, ids);
  }
  for (const scene of scenes) for (const character of scene.involved_characters) link(characterScenes, character.id, scene.id);
  for (const row of references.links) link(visualScenes, row.sheet_id, row.scene_id);
  return [
    ...characters.map((c): ReferenceEntry => ({
      id: c.id, kind: "character", name: c.snapshot_name, description: c.snapshot_description,
      urls: c.snapshot_character_sheet_url ? [c.snapshot_character_sheet_url] : [], sceneIds: characterScenes.get(c.id) ?? new Set(),
    })),
    ...references.sheets.map((s): ReferenceEntry => ({
      id: s.id, kind: s.kind, name: s.name, description: s.description, urls: s.image_urls,
      sceneIds: visualScenes.get(s.id) ?? new Set(),
    })),
  ];
}

function imageLabel(entry: ReferenceEntry, index: number) {
  return `${entry.kind}: ${entry.name}${entry.urls.length > 1 ? ` · image ${index + 1} of ${entry.urls.length}` : ""}`;
}

function buildBatchPrompt(batchScenes: Scene[], entries: ReferenceEntry[]): string {
  const filenames = batchScenes.map((scene) => `scene_${scene.scene_number}.png`);
  const sceneIds = new Set(batchScenes.map(scene => scene.id));
  const attachments = entries.filter(entry => [...entry.sceneIds].some(id => sceneIds.has(id)))
    .flatMap(entry => entry.urls.map((_, index) => `- ${imageLabel(entry, index)}`));
  const header =
    `Generate ${batchScenes.length} separate images from the prompts below, one image per prompt, in order. ` +
    `Use the supplied character, object, and location images only in the scenes that list those references below. Keep people, props, and landmarks consistent across camera angles. ` +
    `If a character sheet shows several named people, use the name to choose the right person. Do not copy contact-sheet grids or print reference labels on the artwork. ` +
    `Keep normal anatomy: no extra, missing, or fused hands, arms, legs, or feet unless that character's design has a different body. ` +
    `Output every image as a .png file only — never .webp or any other format. ` +
    `Use the exact Scene Card number in each downloadable filename. Do not generate titles, descriptive filenames, dates, random suffixes or new batch numbering. ` +
    `If the image tool creates automatic names, rename the actual PNG files before delivery. If supported, also return a ZIP containing the correctly named files. ` +
    `If you cannot rename downloads, give the exact filename as a link label or separate line beside each result, outside the artwork. ` +
    `Do not add any text, watermark, or label onto the images themselves (no scene numbers, no captions) — generate purely what each prompt describes; the file name is the only place the scene number should appear.\n`;

  const body = batchScenes
    .map((scene) => {
      const names = scene.involved_characters.map((c) => c.name);
      const charLine =
        names.length > 0 ? names.join(", ") : "None (no characters — object / environment / graphic only)";
      const visuals = entries.filter(entry => entry.kind !== "character" && entry.sceneIds.has(scene.id))
        .map(entry => `${entry.kind} ${entry.name} (${entry.urls.length ? `${entry.urls.length} reference ${entry.urls.length === 1 ? "image" : "images"}` : "text only"}): ${entry.description}`).join("\n");
      return (
        `--- Scene ${scene.scene_number} ---\n` +
        `File name: scene_${scene.scene_number}.png\n` +
        `Character reference sheets: ${charLine}\n` +
        (visuals ? `Maintain the same props and locations from these references. Camera angles do not change the location.\n${visuals}\n` : "") +
        `Prompt: ${scene.scene_image_prompt || "(no image prompt)"}`
      );
    })
    .join("\n\n");

  const checklist = attachments.length ? `Reference images for this batch (use these labels to match the attachments):\n${attachments.join("\n")}` : "No reference images are needed for this batch.";
  return `${header}\n${checklist}\n\n${body}\n\nBefore delivery, verify one PNG per Scene Card against this exact filename list, in order:\n${filenames.join("\n")}`;
}

/** Pure copy-paste tool — the credit charge for this flow happens once, up
 * front, when the trigger button on the project page is clicked (before this
 * popup even opens, see page.tsx's handleOpenManualImages). This component
 * does nothing paid: it copies reference images and batch prompts for the
 * user to paste into their external image tool. */
export const ManualImageGenerationPromptCopyPopUp = ({
  isOpen,
  onClose,
  scenes,
  projectCharacters,
  references,
}: ManualImageGenerationPromptCopyPopUpProps) => {
  const [batchSize, setBatchSize] = useState<number>(DEFAULT_BATCH_SIZE);
  const [statusByBatch, setStatusByBatch] = useState<Record<number, CopyStatus>>({});
  const [copyingImageId, setCopyingImageId] = useState<string | null>(null);
  const [copiedImage, setCopiedImage] = useState<{ id: string; label: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const titleId = useId();
  const focusRef = useDialogFocus(isOpen, handleClose);
  const entries = useMemo(() => buildReferenceEntries(scenes, projectCharacters, references), [scenes, projectCharacters, references]);

  const batches = useMemo(() => {
    const groups: Scene[][] = [];
    for (let i = 0; i < scenes.length; i += batchSize) {
      groups.push(scenes.slice(i, i + batchSize));
    }
    return groups;
  }, [scenes, batchSize]);

  function handleClose() {
    setError(null);
    setStatusByBatch({});
    setCopiedImage(null);
    onClose();
  }

  async function handleCopyImage(id: string, label: string, url: string) {
    if (copyingImageId !== null) return;
    setError(null);
    setCopiedImage(null);
    setCopyingImageId(id);
    try {
      await copyImagesToClipboard([url]);
      setCopiedImage({ id, label });
    } catch {
      setError(`Couldn't copy ${label}. Check your browser’s clipboard permissions and try again.`);
    } finally {
      setCopyingImageId(null);
    }
  }

  const handleCopyBatch = async (batchIndex: number, batchScenes: Scene[]) => {
    setStatusByBatch((prev) => ({ ...prev, [batchIndex]: "copying" }));
    try {
      await navigator.clipboard.writeText(buildBatchPrompt(batchScenes, entries));
      setCopiedImage(null);
      setStatusByBatch((prev) => ({ ...prev, [batchIndex]: "copied" }));
    } catch {
      setStatusByBatch((prev) => ({ ...prev, [batchIndex]: "failed" }));
    } finally {
      setTimeout(() => setStatusByBatch((prev) => ({ ...prev, [batchIndex]: "idle" })), 2000);
    }
  };

  if (!isOpen) return null;

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="absolute inset-0 bg-black/50 dark:bg-black/70 backdrop-blur-md" onClick={handleClose} />

      <div ref={focusRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={titleId} className="relative w-full sm:max-w-2xl overflow-hidden rounded-t-3xl sm:rounded-3xl bg-white dark:bg-surface shadow-2xl dark:shadow-slate-950/80 ring-1 ring-slate-200/80 dark:ring-border max-h-[90vh] flex flex-col">
        <div className="px-6 py-5 border-b border-slate-100 dark:border-slate-700/60 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 flex-shrink-0 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-100 dark:border-emerald-500/30 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
              <ImageIcon className="w-4.5 h-4.5" />
            </div>
            <h2 id={titleId} className="text-lg font-semibold text-slate-900 dark:text-white">Generate Images (Manual)</h2>
          </div>
          <button
            onClick={handleClose}
            aria-label="Close"
            className="p-1.5 rounded-lg text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700/70 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-6 py-5 overflow-y-auto flex flex-col gap-5">
          <ol className="flex flex-col gap-1.5 text-[13px] text-slate-600 dark:text-slate-300 list-decimal list-inside">
            <li>Copy one batch prompt and paste it into your image tool.</li>
            <li>Paste each character, object, and location image listed for that batch before sending. Use the thumbnail labels to identify each attachment. If the tool retains images in the same chat, you can reuse them.</li>
            <li>Save each PNG by Scene Card number (for example, scene_12.png). If the tool picks a title instead, use the filename beside the image.</li>
          </ol>

          <div>
            <div className="flex items-center justify-between flex-wrap gap-2 mb-1">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide">
                <Layers className="w-3.5 h-3.5" />
                Copy prompts in batches
              </h3>
              <span className="text-[11px] text-slate-400 dark:text-slate-500">
                {scenes.length} scene{scenes.length !== 1 ? "s" : ""} · {batches.length} batch
                {batches.length !== 1 ? "es" : ""} of {batchSize}
              </span>
            </div>
            <p className="text-[12px] text-slate-400 dark:text-slate-500 mb-2.5">
              Each batch includes its scene prompts and an attachment checklist. Only references linked to those scenes are listed.
            </p>

            <div className="flex items-center gap-2 mb-3">
              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Batch size:</span>
              {BATCH_SIZE_OPTIONS.map((size) => (
                <button
                  key={size}
                  onClick={() => {
                    setBatchSize(size);
                    setStatusByBatch({});
                  }}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-bold border transition-colors cursor-pointer ${
                    batchSize === size
                      ? "bg-brand-600 border-brand-600 text-white"
                      : "bg-white dark:bg-slate-900/60 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700/60"
                  }`}
                >
                  {size}
                </button>
              ))}
            </div>

            {batches.length === 0 ? (
              <p className="text-sm text-slate-400 dark:text-slate-500 text-center py-4">No scenes to copy yet.</p>
            ) : (
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5">
                {batches.map((batchScenes, idx) => {
                  const first = batchScenes[0].scene_number;
                  const last = batchScenes[batchScenes.length - 1].scene_number;
                  const status = statusByBatch[idx] || "idle";
                  return (
                    <button
                      key={idx}
                      onClick={() => handleCopyBatch(idx, batchScenes)}
                      disabled={status === "copying" || copyingImageId !== null}
                      className={`flex flex-col items-center justify-center gap-1 px-3 py-2.5 rounded-xl border text-sm font-bold transition-all active:scale-95 cursor-pointer ${
                        status === "copied"
                          ? "bg-emerald-50 dark:bg-emerald-500/10 border-emerald-300 dark:border-emerald-500/40 text-emerald-700 dark:text-emerald-400"
                          : status === "failed"
                          ? "bg-red-50 dark:bg-red-500/10 border-red-300 dark:border-red-500/40 text-red-700 dark:text-red-400"
                          : "bg-white dark:bg-slate-900/60 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-brand-300 dark:hover:border-brand-500/50 hover:text-brand-700 dark:hover:text-brand-400"
                      }`}
                    >
                      {status === "copied" ? (
                        <Check className="w-4 h-4" />
                      ) : status === "failed" ? (
                        <X className="w-4 h-4" />
                      ) : (
                        <Copy className="w-4 h-4" />
                      )}
                      <span>
                        {first}-{last}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {entries.length > 0 && <div className="space-y-4">
            <div>
              <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                <ImageIcon className="size-3.5" /> Reference images in this video
              </h3>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">Click or tap a thumbnail to copy that image. Skip references not used in your batch.</p>
            </div>
            {Object.entries(referenceGroups).map(([kind, heading]) => {
              const group = entries.filter(entry => entry.kind === kind);
              if (!group.length) return null;
              return <section key={kind} aria-label={heading} className="space-y-2">
                <h4 className="text-sm font-semibold">{heading}</h4>
                <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {group.flatMap(entry => {
                    const numbers = scenes.filter(scene => entry.sceneIds.has(scene.id)).map(scene => scene.scene_number);
                    const usage = numbers.length ? `Scenes: ${numbers.join(", ")}` : "Not linked to any scene";
                    if (!entry.urls.length) return [<li key={`${entry.kind}-${entry.id}`} className="min-w-0 rounded-lg border border-slate-200 p-2 text-xs dark:border-slate-700">
                      <p className="break-words font-medium">{entry.name}</p>
                      <p className="text-slate-600 dark:text-slate-400">Text only · {usage}</p>
                    </li>];
                    return entry.urls.map((url, index) => {
                      const id = `${entry.kind}-${entry.id}-${index}`;
                      const label = imageLabel(entry, index);
                      const copied = copiedImage?.id === id;
                      const copying = copyingImageId === id;
                      const StatusIcon = copied ? Check : copying ? Loader2 : Copy;
                      return <li key={id} className="min-w-0 space-y-1 rounded-lg border border-slate-200 p-2 dark:border-slate-700">
                        <button type="button" aria-label={`Copy image: ${label}`} aria-disabled={copyingImageId !== null}
                          onClick={() => void handleCopyImage(id, label, url)}
                          className={`relative block aspect-video w-full cursor-copy overflow-hidden rounded-lg bg-slate-100 hover:ring-2 hover:ring-brand-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 dark:bg-slate-900 ${copied ? "ring-2 ring-emerald-500" : ""}`}>
                          <Image src={url} alt={label} fill unoptimized sizes="(max-width: 640px) 44vw, 200px" className="object-contain" />
                          <span aria-hidden="true" className={`absolute bottom-1 right-1 inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-white ${copied ? "bg-emerald-700" : "bg-slate-950/85"}`}>
                            <StatusIcon className={`size-3.5 ${copying ? "animate-spin" : ""}`} />{copied ? "Copied!" : copying ? "Copying…" : "Copy"}
                          </span>
                        </button>
                        <p className="break-words text-xs font-medium">{label}</p>
                        <p className="text-xs text-slate-600 dark:text-slate-400">{usage}</p>
                      </li>;
                    });
                  })}
                </ul>
              </section>;
            })}
            <p className="sr-only" role="status">{copiedImage ? `Copied ${copiedImage.label} to the clipboard.` : ""}</p>
          </div>}
          {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
        </div>
      </div>
    </div>,
    document.body
  );
};

export default ManualImageGenerationPromptCopyPopUp;
