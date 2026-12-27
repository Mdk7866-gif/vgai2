from typing import Literal, cast
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from postgrest.exceptions import APIError
from postgrest.types import ReturnMethod
from pydantic import BaseModel, ConfigDict, Field, field_validator
from supabase_auth.types import User

from app.auth import get_current_user
from app.routes.styletemplates.crud import demo_gallery
from app.routes.visual_sheets import SheetText
from app.schemas.character import character_description_within_word_limit
from app.schemas.styletemplate import StyleTemplateCreate
from app.supabase import supabase

router = APIRouter(prefix="/folders", tags=["folders"])


class FolderSettings(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=120)
    context: str = Field(default="", max_length=12000)
    character_ids: list[UUID] | None = Field(default=None, max_length=100)
    style_id: UUID | None = None
    use_default_style: bool = True


class TextOverride(SheetText):
    id: UUID


class CharacterOverride(TextOverride):
    @field_validator("description")
    @classmethod
    def check_words(cls, value: str) -> str:
        if not character_description_within_word_limit(value):
            raise ValueError("Character descriptions must have at most 500 words.")
        return value


class StyleOverride(StyleTemplateCreate):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    id: UUID
    name: str = Field(min_length=1, max_length=200)
    description: str = Field(min_length=1, max_length=12000)
    image_prompt: str = Field(min_length=1, max_length=12000)
    animation_prompt: str = Field(min_length=1, max_length=12000)
    image_aspect_ratio: Literal["16:9", "9:16"]
    video_aspect_ratio: Literal["16:9", "9:16"]


class FolderBundle(BaseModel):
    model_config = ConfigDict(extra="forbid")
    format: Literal["vgai2-folder-context"]
    version: Literal[1]
    context: str = Field(max_length=12000)
    characters: list[CharacterOverride] = Field(default_factory=list, max_length=100)
    style: StyleOverride | None = None
    objects: list[TextOverride] = Field(default_factory=list, max_length=100)
    locations: list[TextOverride] = Field(default_factory=list, max_length=100)


_STYLE_KEYS = ("name", "description", "image_prompt", "animation_prompt", "scene_density", "image_aspect_ratio",
               "video_aspect_ratio", "best_for", "youtube_title_description_tags_prompt", "youtube_thumbnail_image_prompt")


def apply_folder_overrides(folder: dict, rows: list[dict]) -> list[dict]:
    overrides = folder.get("sheet_overrides", {})
    return [{**row, **overrides.get(row["id"], {})} for row in rows]


def owned_folder(folder_id: str, owner: str) -> dict:
    rows = supabase.table("video_folders").select("*").eq("user_id", owner).eq("id", folder_id).execute().data
    if not rows:
        raise HTTPException(404, "Folder not found")
    return cast(dict, rows[0])


@router.delete("/{folder_id}", status_code=204)
def delete_folder(folder_id: UUID, move_to: UUID | None = None, user: User = Depends(get_current_user)):
    """Remove a folder, never its videos. Existing ownership FKs protect concurrent inserts."""
    source = str(folder_id)
    owned_folder(source, user.id)
    if move_to is not None:
        target = str(move_to)
        if target == source:
            raise HTTPException(422, "Choose a different folder for the videos.")
        owned_folder(target, user.id)
        try:
            (supabase.table("projects").update({"folder_id": target}, returning=ReturnMethod.minimal)
             .eq("folder_id", source).eq("user_id", user.id).execute())
        except APIError as exc:
            if exc.code == "23503":
                raise HTTPException(409, "The destination folder is no longer available. Choose another folder.") from exc
            raise
    try:
        (supabase.table("video_folders").delete(returning=ReturnMethod.minimal)
         .eq("id", source).eq("user_id", user.id).execute())
    except APIError as exc:
        if exc.code == "23503":
            detail = ("A video was added before deletion finished. Retry to move the remaining videos."
                      if move_to else "This folder still contains videos. Choose another folder to move them to first.")
            raise HTTPException(409, {"code": "FOLDER_NOT_EMPTY", "message": detail}) from exc
        raise


def folder_visual_sheets(folder_id: str, owner: str) -> list[dict]:
    rows = (supabase.table("folder_visual_sheets").select("visual_sheets(*)").eq("folder_id", folder_id)
            .eq("user_id", owner).execute().data)
    return [row["visual_sheets"] for row in cast(list[dict], rows) if row["visual_sheets"]]


@router.get("/{folder_id}/visual-sheets")
def list_folder_visual_sheets(folder_id: UUID, user: User = Depends(get_current_user)):
    owned_folder(str(folder_id), user.id)
    return folder_visual_sheets(str(folder_id), user.id)


@router.put("/{folder_id}/visual-sheets/{sheet_id}", status_code=204)
def add_folder_visual_sheet(folder_id: UUID, sheet_id: UUID, user: User = Depends(get_current_user)):
    owned_folder(str(folder_id), user.id)
    rows = supabase.table("visual_sheets").select("id").eq("user_id", user.id).eq("id", str(sheet_id)).execute().data
    if not rows:
        raise HTTPException(404, "Sheet not found")
    supabase.table("folder_visual_sheets").upsert({"folder_id": str(folder_id), "sheet_id": str(sheet_id), "user_id": user.id},
                                                  ignore_duplicates=True).execute()


@router.delete("/{folder_id}/visual-sheets/{sheet_id}", status_code=204)
def remove_folder_visual_sheet(folder_id: UUID, sheet_id: UUID, user: User = Depends(get_current_user)):
    owned_folder(str(folder_id), user.id)
    (supabase.table("folder_visual_sheets").delete().eq("folder_id", str(folder_id)).eq("user_id", user.id)
     .eq("sheet_id", str(sheet_id)).execute())


def folder_library(settings: dict, owner: str) -> tuple[list[dict], list[dict]]:
    chars = supabase.table("characters").select("*").eq("user_id", owner)
    styles = supabase.table("style_templates").select("*").eq("user_id", owner)
    ids = settings.get("character_ids")
    if ids is None:
        characters = chars.eq("is_default", True).execute().data
    else:
        characters = chars.in_("id", ids).execute().data if ids else []
        if len(characters) != len(ids):
            raise HTTPException(422, "Check the folder's characters for missing or duplicate sheets.")
    if settings.get("use_default_style"):
        style = styles.eq("is_default", True).execute().data
    elif settings.get("style_id"):
        style = styles.eq("id", settings["style_id"]).execute().data
        if not style:
            raise HTTPException(422, "Choose an available style template.")
    else:
        style = []
    return cast(list[dict], characters), cast(list[dict], style)


@router.get("/{folder_id}/bundle")
def get_bundle(folder_id: UUID, user: User = Depends(get_current_user)):
    folder = owned_folder(str(folder_id), user.id)
    characters, styles = folder_library(folder, user.id)
    sheets = folder_visual_sheets(folder["id"], user.id)
    characters = apply_folder_overrides(folder, characters)
    styles = apply_folder_overrides(folder, styles)
    sheets = apply_folder_overrides(folder, sheets)
    style = styles[0] if styles else None

    def brief(row: dict) -> dict:
        return {key: row[key] for key in ("id", "name", "description")}

    return {
        "bundle": {
            "format": "vgai2-folder-context", "version": 1, "context": folder["context"],
            "characters": [brief(row) for row in characters],
            "objects": [brief(row) for row in sheets if row["kind"] == "object"],
            "locations": [brief(row) for row in sheets if row["kind"] == "location"],
            "style": ({key: style.get(key) for key in ("id", *_STYLE_KEYS)} if style else None),
        },
        "images": [
            {"url": row["character_sheet_url"], "label": f"Character · {row['name']}"}
            for row in characters if row.get("character_sheet_url")
        ] + [
            {"url": url, "label": f"{row['kind'].title()} · {row['name']} · {i}"}
            for row in sheets for i, url in enumerate(row["image_urls"], 1)
        ] + ([
            {"url": url, "label": f"Style · {style['name']} · {i}"}
            for i, url in enumerate(demo_gallery(style), 1)
        ] if style else []),
    }


@router.put("/{folder_id}/bundle")
def apply_bundle(folder_id: UUID, payload: FolderBundle, user: User = Depends(get_current_user)):
    folder = owned_folder(str(folder_id), user.id)
    characters, styles = folder_library(folder, user.id)
    sheets = folder_visual_sheets(folder["id"], user.id)
    overrides = dict(folder.get("sheet_overrides", {}))
    groups = (
        (characters, payload.characters),
        ([s for s in sheets if s["kind"] == "object"], payload.objects),
        ([s for s in sheets if s["kind"] == "location"], payload.locations),
        (styles, [payload.style] if payload.style else []),
    )
    for rows, updates in groups:
        ids = {row["id"] for row in rows}
        incoming = [str(row.id) for row in updates]
        if len(set(incoming)) != len(incoming) or not set(incoming) <= ids:
            raise HTTPException(422, "The bundle contains duplicate IDs or references not selected in this folder.")
        for update in updates:
            fields = update.model_dump(mode="json", exclude={"id"})
            overrides[str(update.id)] = {key: value for key, value in fields.items() if key in _STYLE_KEYS}
        names = [row["name"].strip().lower() for row in apply_folder_overrides({"sheet_overrides": overrides}, rows)]
        if len(set(names)) != len(names):
            raise HTTPException(409, "Use distinct names for sheets of the same type.")
    available = {row["id"] for row in [*characters, *styles, *sheets]}
    result = (supabase.table("video_folders").update({
        "context": payload.context, "sheet_overrides": {key: value for key, value in overrides.items() if key in available},
    }).eq("id", folder["id"]).eq("user_id", user.id).execute().data)
    if not result:
        raise HTTPException(404, "Folder not found")
    return result[0]


@router.get("/")
def list_folders(user: User = Depends(get_current_user)):
    return supabase.table("video_folders").select("*").eq("user_id", user.id).order("created_at").execute().data


def save(payload: FolderSettings, owner: str, folder_id: str | None = None):
    values = payload.model_dump(mode="json")
    if values["use_default_style"]:
        values["style_id"] = None
    folder_library(values, owner)
    table = supabase.table("video_folders")
    try:
        if folder_id:
            rows = table.update(values).eq("user_id", owner).eq("id", folder_id).execute().data
        else:
            rows = table.insert({**values, "user_id": owner}).execute().data
    except APIError as exc:
        if exc.code == "23505":
            raise HTTPException(409, "You already have a folder with this name.") from exc
        raise
    if not rows:
        raise HTTPException(404, "Folder not found")
    return rows[0]


@router.post("/")
def create_folder(payload: FolderSettings, user: User = Depends(get_current_user)):
    return save(payload, user.id)


@router.put("/{folder_id}")
def edit_folder(folder_id: UUID, payload: FolderSettings, user: User = Depends(get_current_user)):
    return save(payload, user.id, str(folder_id))
