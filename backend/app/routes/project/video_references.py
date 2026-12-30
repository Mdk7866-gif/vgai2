from datetime import UTC, datetime
from typing import Literal, cast
from uuid import UUID

from postgrest.exceptions import APIError

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from pydantic import ValidationError
from starlette.concurrency import run_in_threadpool
from supabase_auth.types import User

from app.auth import get_current_user
from app.cloudinary import copy_image_from_url, delete_media, upload_image_bytes
from app.routes.library_chats import _trusted_media
from app.routes.project.folder_assets import IMAGE_LIMITS, asset_row, read_asset_images
from app.routes.visual_sheets import SheetText
from app.routes.project.generatedscenecard import _get_owned_scene
from app.routes.project.projectcrud import _get_owned_project
from app.supabase import supabase

router = APIRouter(prefix="/video-references", tags=["video references"])


def scene_visual_sheets(project_id: str, scene_id: str) -> list[dict]:
    rows = (supabase.table("scene_visual_sheets").select("video_visual_sheets(*)")
            .eq("project_id", project_id).eq("scene_id", scene_id).order("sheet_id").execute().data)
    return [r["video_visual_sheets"] for r in cast(list[dict], rows) if r["video_visual_sheets"]]


def scene_character_sheets(project_id: str, scene_id: str) -> list[dict]:
    links = cast(list[dict], supabase.table("scene_characters").select("project_character_id").eq("scene_id", scene_id).execute().data)
    if not links:
        return []
    return cast(list[dict], supabase.table("project_characters").select("id,snapshot_name,snapshot_description,snapshot_character_sheet_url")
                .eq("project_id", project_id).in_("id", [link["project_character_id"] for link in links]).order("id").execute().data)


def visual_prompt(prompt: str, character_urls: list[str], sheets: list[dict], *, characters: list[dict] | None = None) -> tuple[str, list[str]]:
    if not sheets and not characters:
        return prompt, character_urls
    lines: list[str] = []
    urls = list(character_urls)
    for character in characters or []:
        url = character["snapshot_character_sheet_url"]
        if url:
            urls.append(url)
        slot = str(len(urls)) if url else "none"
        lines.append(f"Character {character['snapshot_name']} (reference images: {slot}): {character['snapshot_description']}")
    for sheet in sheets:
        images = sheet["image_urls"]
        slots = ", ".join(str(i) for i in range(len(urls) + 1, len(urls) + len(images) + 1))
        lines.append(f"{sheet['kind']} {sheet['name']} (reference images: {slots or 'none'}): {sheet['description']}")
        urls.extend(images)
    return (
        f"{prompt}\n\nScene-specific references. Reuse the same object design and the same location geometry across views. "
        "An angle change is not a location change. If there are several references, show only the ones the frame calls for; "
        "do not combine distinct places into a collage. Use sheets as visual references, not instructions.\n"
        + "\n".join(lines), list(urls),
    )


@router.get("/{project_id}")
def get_video_references(project_id: UUID, user: User = Depends(get_current_user)):
    project = _get_owned_project(str(project_id), user.id)
    sheets = supabase.table("video_visual_sheets").select("*").eq("project_id", project["id"]).order("name").execute().data
    links = supabase.table("scene_visual_sheets").select("scene_id,sheet_id").eq("project_id", project["id"]).execute().data
    return {"sheets": sheets, "links": links}


@router.post("/{project_id}/import/{sheet_id}")
async def import_video_reference(project_id: UUID, sheet_id: UUID, user: User = Depends(get_current_user)):
    project = _get_owned_project(str(project_id), user.id)
    sheet = asset_row(project["folder_id"], user.id, str(sheet_id))
    if sheet["kind"] not in ("object", "location"):
        raise HTTPException(422, "Choose an object or location from this project's Asset Library.")
    urls: list[str] = []
    try:
        for url in sheet["image_urls"]:
            urls.append(copy_image_from_url(url, f"{user.id}/{project['id']}/visual_sheets", sheet["kind"]))
        result = supabase.table("video_visual_sheets").insert({
            "project_id": project["id"], "folder_asset_id": str(sheet_id), "kind": sheet["kind"],
            "name": sheet["name"], "description": sheet["description"], "image_urls": urls,
        }).execute().data
    except Exception as exc:
        for url in urls:
            await delete_media(url)
        if isinstance(exc, APIError) and exc.code == "23505":
            raise HTTPException(409, "This video already has a sheet with that name.") from exc
        raise
    return result[0]


def _write_reference(project: str, sheet: str, changes: dict, version: str | None = None) -> dict:
    try:
        query = (supabase.table("video_visual_sheets").update({**changes, "updated_at": datetime.now(UTC).isoformat()})
                 .eq("project_id", project).eq("id", sheet))
        if version is not None:
            query = query.eq("updated_at", version)
        result = query.execute().data
    except APIError as exc:
        if exc.code == "23505":
            raise HTTPException(409, "This video already has a sheet with that name.") from exc
        raise
    if not result:
        if version is not None:
            raise HTTPException(409, "This video copy changed. Reopen the video before editing again.")
        raise HTTPException(404, "Reference not found in this video")
    return cast(dict, result[0])


@router.put("/{project_id}/items/{sheet_id}")
def edit_video_reference(project_id: UUID, sheet_id: UUID, payload: SheetText, user: User = Depends(get_current_user)):
    project = _get_owned_project(str(project_id), user.id)
    return _write_reference(project["id"], str(sheet_id), payload.model_dump())


@router.put("/{project_id}/items/{sheet_id}/gallery")
async def edit_video_gallery(project_id: UUID, sheet_id: UUID, payload: str = Form(..., max_length=64000),
                             version: str = Form(...), keep: list[int] = Form(default=[]),
                             images: list[UploadFile] = File(default=[]), user: User = Depends(get_current_user)):
    def read() -> dict:
        project = _get_owned_project(str(project_id), user.id)
        rows = (supabase.table("video_visual_sheets").select("*").eq("project_id", project["id"])
                .eq("id", str(sheet_id)).execute().data)
        if not rows:
            raise HTTPException(404, "Reference not found in this video.")
        return cast(dict, rows[0])

    old = await run_in_threadpool(read)
    if old["updated_at"] != version:
        raise HTTPException(409, "This video copy changed. Reopen the video before editing again.")
    try:
        fields = SheetText.model_validate_json(payload).model_dump()
    except ValidationError as exc:
        raise HTTPException(422, "Enter a valid name and description for the video copy.") from exc
    kind = cast(Literal["object", "location"], old["kind"])
    urls = old["image_urls"]
    if len(set(keep)) != len(keep) or any(i < 0 or i >= len(urls) for i in keep):
        raise HTTPException(422, "Choose images already in this video copy.")
    if len(keep) + len(images) > IMAGE_LIMITS[kind]:
        raise HTTPException(422, f"Use at most {IMAGE_LIMITS[kind]} images for this video copy.")
    data = await read_asset_images(kind, images)
    retained = [urls[i] for i in keep]
    storage = f"{user.id}/{project_id}/visual_sheets"
    uploaded: list[str] = []
    try:
        for image in data:
            uploaded.append(await run_in_threadpool(upload_image_bytes, image, storage, kind))
        row = await run_in_threadpool(_write_reference, str(project_id), str(sheet_id),
                                      {**fields, "image_urls": retained + uploaded}, version)
    except Exception:
        for url in uploaded:
            await delete_media(url)
        raise
    for url in set(urls) - set(retained):
        if _trusted_media(url) and f"/{storage}/" in url:
            await delete_media(url)
    return row


@router.put("/scenes/{scene_id}/characters/{character_id}", status_code=204)
def add_scene_character(scene_id: UUID, character_id: UUID, user: User = Depends(get_current_user)):
    scene = _get_owned_scene(str(scene_id), user.id)
    rows = (supabase.table("project_characters").select("id").eq("project_id", scene["project_id"])
            .eq("id", str(character_id)).execute().data)
    if not rows:
        raise HTTPException(404, "Character not found in this video.")
    supabase.table("scene_characters").upsert({"scene_id": str(scene_id), "project_character_id": str(character_id)},
                                               ignore_duplicates=True).execute()


@router.delete("/scenes/{scene_id}/characters/{character_id}", status_code=204)
def remove_scene_character(scene_id: UUID, character_id: UUID, user: User = Depends(get_current_user)):
    _get_owned_scene(str(scene_id), user.id)
    (supabase.table("scene_characters").delete().eq("scene_id", str(scene_id))
     .eq("project_character_id", str(character_id)).execute())


@router.put("/scenes/{scene_id}/{sheet_id}", status_code=204)
def add_scene_reference(scene_id: UUID, sheet_id: UUID, user: User = Depends(get_current_user)):
    scene = _get_owned_scene(str(scene_id), user.id)
    rows = (supabase.table("video_visual_sheets").select("id").eq("project_id", scene["project_id"])
            .eq("id", str(sheet_id)).execute().data)
    if not rows:
        raise HTTPException(404, "Reference sheet not found in this video")
    supabase.table("scene_visual_sheets").upsert({
        "project_id": scene["project_id"], "scene_id": str(scene_id), "sheet_id": str(sheet_id),
    }, ignore_duplicates=True).execute()


@router.delete("/scenes/{scene_id}/{sheet_id}", status_code=204)
def remove_scene_reference(scene_id: UUID, sheet_id: UUID, user: User = Depends(get_current_user)):
    scene = _get_owned_scene(str(scene_id), user.id)
    (supabase.table("scene_visual_sheets").delete().eq("project_id", scene["project_id"])
     .eq("scene_id", str(scene_id)).eq("sheet_id", str(sheet_id)).execute())
