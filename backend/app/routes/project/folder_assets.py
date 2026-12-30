"""Folder-owned production assets. Video workspaces take independent snapshots."""
from hashlib import sha256
from typing import Literal, cast
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from postgrest.exceptions import APIError
from pydantic import BaseModel, Field, ValidationError
from starlette.concurrency import run_in_threadpool
from supabase_auth.types import User

from app.auth import get_current_user
from app.cloudinary import copy_image_from_url, delete_media, upload_image_bytes
from app.routes.library_chats import _image_mime, _trusted_media
from app.routes.styletemplates.crud import demo_gallery
from app.routes.visual_sheets import MAX_IMAGE_BYTES, Generate, SheetText, generate_sheet
from app.schemas.character import character_description_within_word_limit
from app.schemas.styletemplate import StyleTemplateCreate
from app.supabase import supabase

Kind = Literal["character", "style", "object", "location"]
IMAGE_LIMITS = {"character": 1, "style": 4, "object": 3, "location": 3}
STYLE_FIELDS = ("image_prompt", "animation_prompt", "image_aspect_ratio", "video_aspect_ratio", "scene_density",
                "best_for", "youtube_title_description_tags_prompt", "youtube_thumbnail_image_prompt")
router = APIRouter(prefix="/folders/{folder_id}/assets", tags=["folder assets"])


class AssetStyle(StyleTemplateCreate):
    image_aspect_ratio: Literal["16:9", "9:16"]
    video_aspect_ratio: Literal["16:9", "9:16"]
    image_prompt: str = Field(min_length=1, max_length=12000)
    animation_prompt: str = Field(min_length=1, max_length=12000)


def content(kind: Kind, raw: dict) -> dict:
    text = SheetText.model_validate({"name": raw.get("name"), "description": raw.get("description")})
    if kind == "character" and not character_description_within_word_limit(text.description):
        raise ValueError("Character descriptions must have at most 500 words.")
    data = {}
    if kind == "style":
        style = AssetStyle.model_validate({**text.model_dump(), **{key: raw[key] for key in STYLE_FIELDS if key in raw}})
        data = style.model_dump(include=set(STYLE_FIELDS))
    return {**text.model_dump(), "data": data}


def owned_folder(folder_id: str, owner: str) -> dict:
    rows = supabase.table("video_folders").select("*").eq("user_id", owner).eq("id", folder_id).execute().data
    if not rows:
        raise HTTPException(404, "Project folder not found.")
    return cast(dict, rows[0])


def scoped_assets(folder: str, owner: str):
    return supabase.table("folder_assets").select("*").eq("folder_id", folder).eq("user_id", owner)


def asset_rows(folder: str, owner: str, *, kind: Kind | None = None, defaults: bool = False) -> list[dict]:
    query = scoped_assets(folder, owner)
    if kind:
        query = query.eq("kind", kind)
    if defaults:
        query = query.eq("is_default", True)
    rows: list[dict] = []
    while True:
        page = cast(list[dict], query.order("id").range(len(rows), len(rows) + 499).execute().data)
        rows.extend(page)
        if len(page) < 500:
            return sorted(rows, key=lambda row: (row["name"].casefold(), row["id"]))
        query = scoped_assets(folder, owner)
        if kind:
            query = query.eq("kind", kind)
        if defaults:
            query = query.eq("is_default", True)


def asset_row(folder: str, owner: str, identifier: str, kind: Kind | None = None) -> dict:
    query = scoped_assets(folder, owner).eq("id", identifier)
    if kind:
        query = query.eq("kind", kind)
    rows = query.execute().data
    if not rows:
        raise HTTPException(404, "Asset not found in this project folder.")
    return cast(dict, rows[0])


def as_library_row(row: dict) -> dict:
    # The video import and AI Editor use the existing character/style field names.
    imgs = row["image_urls"]
    return {**row, **row["data"], "character_sheet_url": imgs[0] if imgs else None,
            "demo_image_url": imgs[0] if imgs else None, "demo_image_urls": imgs}


def pack(row: dict) -> dict:
    return {key: value for key, value in row.items() if key not in {"user_id", "legacy_source_id", "image_hashes"}}


def storage(owner: str, folder: str) -> str:
    return f"{owner}/folder_assets/{folder}"


async def cleanup_images(owner: str, folder: str, urls: list[str]) -> None:
    # Migration shares legacy image URLs. Never delete those or another folder's images.
    for url in set(urls):
        if _trusted_media(url) and f"/{storage(owner, folder)}/" in url:
            await delete_media(url)


def available_name(folder: str, owner: str, kind: Kind, name: str) -> str:
    for number in range(1, 1001):
        suffix = f" ({number})" if number > 1 else ""
        candidate = name[:200-len(suffix)].rstrip() + suffix
        escaped = candidate.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        if not scoped_assets(folder, owner).eq("kind", kind).ilike("name", escaped).limit(1).execute().data:
            return candidate
    raise HTTPException(409, "Choose a different asset name.")


async def save_asset(folder: str, owner: str, kind: Kind, fields: dict, *, images: list[bytes] | None = None,
                     copied_urls: list[str] | None = None, existing: dict | None = None, suffix: bool = False) -> dict:
    new_urls: list[str] = []
    replacing = images is not None or copied_urls is not None
    changes = dict(fields)
    if suffix and not existing:
        changes["name"] = await run_in_threadpool(available_name, folder, owner, kind, fields["name"])
    if kind == "character" and not (images or copied_urls or (not replacing and existing and existing["image_urls"])):
        raise HTTPException(422, "A character needs one reference sheet image.")
    try:
        for img in images or []:
            new_urls.append(await run_in_threadpool(upload_image_bytes, img, storage(owner, folder), kind))
        for url in copied_urls or []:
            if not _trusted_media(url):
                raise HTTPException(422, "This asset has an image outside studio storage. Upload it as a file instead.")
            new_urls.append(await run_in_threadpool(copy_image_from_url, url, storage(owner, folder), kind))
        if replacing:
            changes.update(image_urls=new_urls, image_hashes=[sha256(img).hexdigest() for img in images or []])
        row = await run_in_threadpool(write_asset, folder, owner, kind, changes, existing)
    except Exception:
        await cleanup_images(owner, folder, new_urls)
        raise
    if replacing and existing:
        await cleanup_images(owner, folder, existing["image_urls"])
    return row


def write_asset(folder: str, owner: str, kind: Kind, fields: dict, existing: dict | None = None) -> dict:
    from datetime import UTC, datetime

    table = supabase.table("folder_assets")
    try:
        if existing:
            rows = (table.update({**fields, "updated_at": datetime.now(UTC).isoformat()}).eq("id", existing["id"])
                    .eq("folder_id", folder).eq("user_id", owner).eq("updated_at", existing["updated_at"]).execute().data)
        else:
            rows = table.insert({**fields, "kind": kind, "user_id": owner, "folder_id": folder}).execute().data
    except APIError as exc:
        if exc.code == "23505":
            raise HTTPException(409, "This project already has an asset of this type with that name.") from exc
        raise
    if not rows:
        raise HTTPException(409, "The asset changed or was removed. Refresh and review it again.")
    return cast(dict, rows[0])


@router.get("")
def list_assets(folder_id: UUID, kind: Kind | None = None, user: User = Depends(get_current_user)):
    folder = str(folder_id)
    owned_folder(folder, user.id)
    return [pack(row) for row in asset_rows(folder, user.id, kind=kind)]


async def _form(kind: Kind, payload: str, uploads: list[UploadFile]) -> tuple[dict, list[bytes]]:
    import json

    try:
        raw = json.loads(payload)
        if not isinstance(raw, dict):
            raise ValueError("Enter asset details.")
        fields = content(kind, raw)
    except (ValueError, TypeError) as exc:
        message = exc.errors()[0]["msg"] if isinstance(exc, ValidationError) else str(exc)
        raise HTTPException(422, message) from exc
    return fields, await read_asset_images(kind, uploads)


async def read_asset_images(kind: Kind, uploads: list[UploadFile]) -> list[bytes]:
    if len(uploads) > IMAGE_LIMITS[kind]:
        raise HTTPException(422, f"Use at most {IMAGE_LIMITS[kind]} images for this asset.")
    images = []
    for upload in uploads:
        data = await upload.read(MAX_IMAGE_BYTES + 1)
        if len(data) > MAX_IMAGE_BYTES or not _image_mime(data):
            raise HTTPException(422, "Each image must be a PNG, JPEG or WebP up to 10 MB.")
        images.append(data)
    return images


@router.post("/{kind}")
async def create(folder_id: UUID, kind: Kind, payload: str = Form(..., max_length=64000),
                 images: list[UploadFile] = File(default=[]), user: User = Depends(get_current_user)):
    folder = str(folder_id)
    owned_folder(folder, user.id)
    fields, image_data = await _form(kind, payload, images)
    return pack(await save_asset(folder, user.id, kind, fields, images=image_data))


@router.put("/{kind}/{asset_id}")
async def edit(folder_id: UUID, kind: Kind, asset_id: UUID, payload: str = Form(..., max_length=64000),
               version: str = Form(...), replace_images: bool = Form(False), images: list[UploadFile] = File(default=[]),
               user: User = Depends(get_current_user)):
    folder = str(folder_id)
    old = asset_row(folder, user.id, str(asset_id), kind)
    if old["updated_at"] != version:
        raise HTTPException(409, "This asset changed. Close and reopen the editor to load the latest version.")
    fields, image_data = await _form(kind, payload, images)
    return pack(await save_asset(folder, user.id, kind, fields, images=image_data if image_data or replace_images else None, existing=old))


@router.delete("/items/{asset_id}", status_code=204)
async def remove(folder_id: UUID, asset_id: UUID, user: User = Depends(get_current_user)):
    folder = str(folder_id)
    identifier = str(asset_id)
    old = asset_row(folder, user.id, identifier)
    rows = (supabase.table("folder_assets").delete().eq("id", identifier).eq("folder_id", folder)
            .eq("user_id", user.id).eq("updated_at", old["updated_at"]).execute().data)
    if not rows:
        raise HTTPException(409, "This asset changed. Refresh before deleting.")
    await cleanup_images(user.id, folder, old["image_urls"])


class DefaultUpdate(BaseModel):
    value: bool


@router.put("/items/{asset_id}/default")
def set_default(folder_id: UUID, asset_id: UUID, body: DefaultUpdate, user: User = Depends(get_current_user)):
    result = supabase.rpc("set_folder_asset_default", {"p_folder": str(folder_id), "p_owner": user.id,
                          "p_asset": str(asset_id), "p_value": body.value}).execute().data
    if not result or (isinstance(result, dict) and not result.get("id")):
        raise HTTPException(404, "Asset not found in this project folder.")
    return pack(cast(dict, result[0] if isinstance(result, list) else result))


class CopyRequest(BaseModel):
    source_folder_id: UUID
    asset_ids: list[UUID] = Field(min_length=1, max_length=40)


@router.post("/actions/copy")
async def copy_assets(folder_id: UUID, body: CopyRequest, user: User = Depends(get_current_user)):
    folder, source = str(folder_id), str(body.source_folder_id)
    if folder == source:
        raise HTTPException(422, "Choose a different project folder.")
    owned_folder(folder, user.id)
    owned_folder(source, user.id)
    originals = [asset_row(source, user.id, str(identifier)) for identifier in dict.fromkeys(body.asset_ids)]
    saved, failed = [], []
    for row in originals:
        fields = {key: row[key] for key in ("name", "description", "data")}
        try:
            saved.append(pack(await save_asset(folder, user.id, row["kind"], fields, copied_urls=row["image_urls"], suffix=True)))
        except Exception:
            failed.append(row["name"])
    return {"saved": saved, "failed": failed}


@router.post("/actions/generate/{kind}")
async def generate_contact_sheet(folder_id: UUID, kind: Literal["object", "location"], payload: Generate,
                                 user: User = Depends(get_current_user)):
    owned_folder(str(folder_id), user.id)
    return await generate_sheet(kind, payload, user)


def _starter_table(kind: Kind) -> str:
    return {"character": "default_characters", "style": "default_style_templates"}.get(kind, "starter_visual_sheets")


@router.get("/starters/{kind}")
def list_starters(folder_id: UUID, kind: Kind, user: User = Depends(get_current_user)):
    owned_folder(str(folder_id), user.id)
    query = supabase.table(_starter_table(kind)).select("*").eq("is_published", True)
    if kind in ("object", "location"):
        query = query.eq("kind", kind)
    return [{"slug": row["slug"], "name": row["name"], "description": row["description"],
             "image_urls": _starter_images(kind, row)} for row in cast(list[dict], query.order("sort_order").execute().data)]


def _starter_images(kind: Kind, row: dict) -> list[str]:
    if kind == "character":
        return [row["character_sheet_url"]] if row.get("character_sheet_url") else []
    if kind == "style":
        return demo_gallery(row)
    return row["image_urls"]


@router.post("/starters/{kind}/{slug}")
async def add_starter(folder_id: UUID, kind: Kind, slug: str, user: User = Depends(get_current_user)):
    owned_folder(str(folder_id), user.id)
    query = supabase.table(_starter_table(kind)).select("*").eq("slug", slug).eq("is_published", True)
    if kind in ("object", "location"):
        query = query.eq("kind", kind)
    rows = query.execute().data
    if not rows:
        raise HTTPException(404, "Starter asset not found.")
    row = cast(dict, rows[0])
    return pack(await save_asset(str(folder_id), user.id, kind, content(kind, row), copied_urls=_starter_images(kind, row), suffix=True))
