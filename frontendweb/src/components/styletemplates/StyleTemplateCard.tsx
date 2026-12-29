"use client";

import { useState } from "react";
import Image from "next/image";
import { Copy, ImageOff, Loader2, Pencil, Star, Trash2, ZoomIn } from "lucide-react";
import type { StyleTemplate } from "@/types/styletemplate";
import ImageZoomPopUp from "@/components/ImageZoomPopUp";
import MultipleImageViewCardPopUp from "@/components/MultipleImageViewCardPopUp";
import LibraryZipActions, { libraryCardAction } from "@/components/LibraryZipActions";
import StudioContextDialog from "@/components/StudioContextDialog";
import { librarySheetContext, type BundleSheet } from "@/lib/libraryBundle";

interface StyleTemplateCardProps {
  template: StyleTemplate;
  onEdit: (template: StyleTemplate) => void;
  onDelete: (template: StyleTemplate) => void;
  onToggleDefault: (template: StyleTemplate) => void;
  togglingDefault?: boolean;
  onShareError?: (message: string) => void;
}

export const StyleTemplateCard = ({ template, onEdit, onDelete, onToggleDefault, togglingDefault, onShareError }: StyleTemplateCardProps) => {
  const [zoomOpen, setZoomOpen] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const demos = template.demo_image_urls?.length ? template.demo_image_urls : template.demo_image_url ? [template.demo_image_url] : [];
  const cover = demos[0];
  const { name, description, image_prompt, animation_prompt, youtube_title_description_tags_prompt,
    youtube_thumbnail_image_prompt, scene_density, image_aspect_ratio, video_aspect_ratio, best_for } = template;
  const sheet: BundleSheet = { kind: "style", name, description, image_prompt, animation_prompt, youtube_title_description_tags_prompt,
    youtube_thumbnail_image_prompt, scene_density, image_aspect_ratio, video_aspect_ratio, best_for };

  return <article className="group flex h-full min-w-0 flex-col overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-sm transition duration-200 hover:border-brand-300 hover:shadow-xl hover:shadow-brand-950/10 motion-safe:hover:-translate-y-1 dark:border-white/10 dark:bg-surface dark:hover:border-brand-400/40">
    <div className="relative aspect-video w-full bg-slate-100 dark:bg-slate-900">
      {cover ? <button type="button" onClick={() => setZoomOpen(true)} aria-label={`Preview ${name}`} className="absolute inset-0 cursor-zoom-in focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-brand-500">
        <Image src={cover} alt={`${name} demo frame`} fill unoptimized draggable={false} sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw" className="object-contain p-2" />
        <span className="absolute bottom-2.5 left-2.5 inline-flex items-center gap-1 rounded-full bg-slate-950/75 px-2 py-1 text-[11px] text-white"><ZoomIn className="size-3" aria-hidden="true" />{demos.length} {demos.length === 1 ? "demo" : "demos"}</span>
      </button> : <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-sm text-slate-600 dark:text-slate-400"><ImageOff className="size-9 rounded-xl bg-brand-500/10 p-2 text-brand-600 dark:text-brand-300" aria-hidden="true" />Text reference</div>}
      <button type="button" onClick={() => onToggleDefault(template)} disabled={togglingDefault} aria-label={template.is_default ? `Remove ${name} as default` : `Mark ${name} as default`}
        className={`absolute left-2.5 top-2.5 flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-semibold shadow-sm disabled:opacity-60 ${template.is_default ? "bg-amber-500/95 text-white" : "bg-white/95 text-slate-700 dark:bg-slate-800/95 dark:text-slate-200"}`}>
        {togglingDefault ? <Loader2 className="size-3 animate-spin" /> : <Star className={`size-3 ${template.is_default ? "fill-current" : ""}`} />} {template.is_default ? "Default" : "Set default"}
      </button>
      <div className="absolute right-2.5 top-2.5 flex items-center gap-1.5">
        <LibraryZipActions sheet={sheet} images={demos} onError={message => onShareError?.(message)} />
        <button type="button" className={libraryCardAction} title="Edit sheet" aria-label={`Edit ${name}`} onClick={() => onEdit(template)}><Pencil className="size-4" /></button>
        <button type="button" className={`${libraryCardAction} hover:!text-red-600 dark:hover:!text-red-400`} title="Delete sheet" aria-label={`Delete ${name}`} onClick={() => onDelete(template)}><Trash2 className="size-4" /></button>
      </div>
    </div>
    <div className="flex flex-1 flex-col p-4 sm:p-5">
      <h2 title={name} className="truncate text-[15px] font-semibold text-slate-900 dark:text-slate-100">{name}</h2>
      <p className="mt-1 line-clamp-3 break-words text-[13px] leading-relaxed text-slate-600 dark:text-slate-400">{description || image_prompt}</p>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
        <span className="rounded-full bg-brand-500/10 px-2 py-0.5 font-medium">{image_aspect_ratio}</span>{best_for && <span className="min-w-0 truncate" title={best_for}>Best for: {best_for}</span>}
      </div>
      <div className="mt-auto pt-4"><button type="button" className="studio-secondary" onClick={() => setContextOpen(true)}><Copy className="size-4" />Copy context</button></div>
    </div>
    {contextOpen && <StudioContextDialog title={`Copy context · ${name}`} close={() => setContextOpen(false)} images={demos.map((url, i) => ({ url, label: `${name} · preview ${i + 1}` }))} libraryMode text={librarySheetContext(sheet, demos.length)} />}
    {zoomOpen && cover && (demos.length > 1
      ? <MultipleImageViewCardPopUp isOpen onClose={() => setZoomOpen(false)} imageUrls={demos} title={name} />
      : <ImageZoomPopUp isOpen onClose={() => setZoomOpen(false)} imageUrl={cover} alt={`${name} demo frame`} />)}
  </article>;
};

export default StyleTemplateCard;
