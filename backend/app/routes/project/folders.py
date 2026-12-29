from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from postgrest.exceptions import APIError
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool
from supabase_auth.types import User

from app.auth import get_current_user
from app.routes.project.folder_assets import cleanup_images, owned_folder
from app.supabase import supabase

router = APIRouter(prefix="/folders", tags=["folders"])


class FolderCreate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=120)
    context: str = Field(default="", max_length=12000)


class FolderEdit(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str | None = Field(default=None, min_length=1, max_length=120)
    context: str | None = Field(default=None, max_length=12000)


@router.get("/")
def list_folders(user: User = Depends(get_current_user)):
    return supabase.table("video_folders").select("id,name,context").eq("user_id", user.id).order("created_at").execute().data


def _folder_write(query):
    try:
        rows = query.execute().data
    except APIError as exc:
        if exc.code == "23505":
            raise HTTPException(409, "You already have a project folder with this name.") from exc
        raise
    if not rows:
        raise HTTPException(404, "Project folder not found.")
    return {key: rows[0][key] for key in ("id", "name", "context")}


@router.post("/")
def create_folder(payload: FolderCreate, user: User = Depends(get_current_user)):
    return _folder_write(supabase.table("video_folders").insert({**payload.model_dump(), "user_id": user.id,
                         "character_ids": [], "use_default_style": False}))


@router.patch("/{folder_id}")
def edit_folder(folder_id: UUID, payload: FolderEdit, user: User = Depends(get_current_user)):
    changes = payload.model_dump(exclude_none=True)
    if not changes:
        return {key: owned_folder(str(folder_id), user.id)[key] for key in ("id", "name", "context")}
    return _folder_write(supabase.table("video_folders").update(changes).eq("user_id", user.id).eq("id", str(folder_id)))


@router.delete("/{folder_id}", status_code=204)
async def delete_folder(folder_id: UUID, move_to: UUID | None = None, discard_assets: bool = False,
                        user: User = Depends(get_current_user)):
    source = str(folder_id)
    try:
        urls = await run_in_threadpool(lambda: supabase.rpc("delete_project_folder", {
            "p_owner": user.id, "p_folder": source, "p_destination": str(move_to) if move_to else None,
            "p_discard_assets": discard_assets,
        }).execute().data)
    except APIError as exc:
        if exc.message == "FOLDER_NOT_FOUND":
            raise HTTPException(404, "Project folder not found.") from exc
        if exc.message == "INVALID_DESTINATION":
            raise HTTPException(422, "Choose another folder you own for the videos.") from exc
        if exc.message == "FOLDER_NOT_EMPTY" or exc.code == "23503":
            raise HTTPException(409, {"code": "FOLDER_NOT_EMPTY", "message": "Move all videos before deleting this folder."}) from exc
        if exc.message == "FOLDER_HAS_ASSETS":
            raise HTTPException(409, {"code": "FOLDER_HAS_ASSETS", "message": "Confirm removal of this folder’s assets before deleting it."}) from exc
        raise
    if isinstance(urls, list):
        await cleanup_images(user.id, source, [url for url in urls if isinstance(url, str)])
