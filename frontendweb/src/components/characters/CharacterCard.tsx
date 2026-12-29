"use client";

import React, { useState } from "react";
import Image from "next/image";
import { Copy, Loader2, Pencil, Star, Trash2 } from "lucide-react";
import LibraryZipActions, { libraryCardAction } from "@/components/LibraryZipActions";
import { librarySheetContext, type BundleSheet } from "@/lib/libraryBundle";
import type { Character } from "@/types/character";
import ImageZoomPopUp from "@/components/ImageZoomPopUp";
import StudioContextDialog from "@/components/StudioContextDialog";

interface CharacterCardProps {
  character: Character;
  onEdit: (character: Character) => void;
  onDelete: (character: Character) => void;
  onToggleDefault: (character: Character) => void;
  onShareError?: (message: string) => void;
  togglingDefault?: boolean;
}

export const CharacterCard = ({
  character,
  onEdit,
  onDelete,
  onToggleDefault,
  onShareError,
  togglingDefault = false,
}: CharacterCardProps) => {
  const [zoomOpen, setZoomOpen] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const sheet: BundleSheet = { kind: "character", name: character.name, description: character.description };
  const images = [character.character_sheet_url];

  return (
    <div className="group bg-white dark:bg-surface border border-slate-200/80 dark:border-white/10 rounded-3xl overflow-hidden shadow-sm hover:border-brand-300 dark:hover:border-brand-400/40 hover:shadow-xl hover:shadow-brand-950/10 motion-safe:hover:-translate-y-1 transition-all duration-200">
      <div
        className="relative w-full aspect-video bg-slate-100 dark:bg-slate-900 cursor-zoom-in"

      >
        <button type="button" onClick={() => setZoomOpen(true)} aria-label={`Preview ${character.name} character sheet`} className="absolute inset-0 cursor-zoom-in">
        <Image
          src={character.character_sheet_url}
          alt={character.name}
          draggable={false}
          fill
          sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 25vw"
          className="object-contain p-2"
        />
        </button>

        <button
          onClick={(e) => {
            e.stopPropagation();
            onToggleDefault(character);
          }}
          disabled={togglingDefault}
          aria-label={character.is_default ? `Remove ${character.name} as default` : `Mark ${character.name} as default`}
          className={`absolute top-2.5 left-2.5 flex items-center gap-1 text-[11px] font-semibold px-2 py-1 rounded-full shadow-sm transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
            character.is_default
              ? "bg-amber-500/95 text-white hover:bg-amber-500"
              : "bg-white/90 dark:bg-slate-800/90 text-slate-600 dark:text-slate-200 hover:text-amber-600 dark:hover:text-amber-400"
          }`}
        >
          {togglingDefault ? (
            <Loader2 className="w-3 h-3 animate-spin" />
          ) : (
            <Star className={`w-3 h-3 ${character.is_default ? "fill-current" : ""}`} />
          )}
          {character.is_default ? "Default" : "Set default"}
        </button>

        <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5">
          <LibraryZipActions sheet={sheet} images={images} onError={message => onShareError?.(message)} />
          <button
            onClick={(e) => {
              e.stopPropagation();
              onEdit(character);
            }}
            aria-label={`Edit ${character.name}`}
            title="Edit sheet"
            className={libraryCardAction}
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation();
              onDelete(character);
            }}
            aria-label={`Delete ${character.name}`}
            title="Delete sheet"
            className={`${libraryCardAction} hover:!text-red-600 dark:hover:!text-red-400`}
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <ImageZoomPopUp
        isOpen={zoomOpen}
        onClose={() => setZoomOpen(false)}
        imageUrl={character.character_sheet_url}
        alt={character.name}
      />

      <div className="p-5">
        <h3 className="font-semibold text-[15px] text-slate-900 dark:text-slate-100 truncate">
          {character.name}
        </h3>
        <p className="mt-1 text-[13px] text-slate-500 dark:text-slate-400 line-clamp-2 leading-relaxed">
          {character.description}
        </p>
        <button type="button" className="studio-secondary mt-3" onClick={() => setContextOpen(true)}><Copy className="size-4" />Copy context</button>
        {contextOpen && <StudioContextDialog title={`Copy context · ${character.name}`} close={() => setContextOpen(false)} images={[{ url: character.character_sheet_url, label: character.name }]} libraryMode text={librarySheetContext(sheet, images.length)} />}
      </div>
    </div>
  );
};

export default CharacterCard;
