import base64
from datetime import UTC, datetime
from typing import Annotated, Literal, cast
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from postgrest.exceptions import APIError
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from supabase_auth.types import User

from app.auth import get_current_user
from app.cloudinary import copy_image_from_url, delete_media, upload_image_bytes
from app.credits import IMAGE_BASE_CREDIT_COST, refund_misc_credits, reserve_misc_credits
from app.openai_client import OPENAI_IMAGE_BASE_MODEL, REFERENCE_SHEET_IMAGE_SIZE, openai_client
from app.supabase import supabase

router = APIRouter(prefix="/visual-sheets", tags=["visual sheets"])
Kind = Literal["object", "location"]
MAX_IMAGE_BYTES = 10 * 1024 * 1024


class SheetText(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=200)
    description: str = Field(min_length=1, max_length=12000)


class Generate(SheetText):
    layout: Literal["overview", "detail"] = "overview"


def _owned(kind: Kind, owner: str, sheet_id: UUID) -> dict:
    rows = (supabase.table("visual_sheets").select("*").eq("kind", kind)
            .eq("user_id", owner).eq("id", str(sheet_id)).execute().data)
    if not rows:
        raise HTTPException(404, "Sheet not found")
    return cast(dict, rows[0])


async def _save(kind: Kind, owner: str, text: SheetText, image_urls: list[str],
                created_urls: list[str], existing: dict | None = None) -> dict:
    table = supabase.table("visual_sheets")
    values = {**text.model_dump(), "image_urls": image_urls}
    try:
        if existing:
            rows = (table.update({**values, "updated_at": datetime.now(UTC).isoformat()})
                    .eq("id", existing["id"]).eq("user_id", owner).eq("updated_at", existing["updated_at"]).execute().data)
            if not rows:
                raise HTTPException(409, "This sheet changed. Refresh before editing again.")
        else:
            rows = table.insert({**values, "kind": kind, "user_id": owner}).execute().data
    except Exception as exc:
        for url in created_urls:
            await delete_media(url)
        if isinstance(exc, APIError) and exc.code == "23505":
            raise HTTPException(409, f"You already have a {kind} sheet with this name.") from exc
        raise
    if existing:
        for url in existing["image_urls"]:
            if url not in image_urls:
                await delete_media(url)
    return cast(dict, rows[0])


async def _uploads(kind: Kind, owner: str, files: list[UploadFile]) -> list[str]:
    if len(files) > 2:
        raise HTTPException(422, "Upload at most two contact sheets per asset.")
    images: list[bytes] = []
    for file in files:
        data = await file.read(MAX_IMAGE_BYTES + 1)
        if not data or len(data) > MAX_IMAGE_BYTES:
            raise HTTPException(422, "Each image must be between 1 byte and 10 MB.")
        if not (data.startswith((b"\x89PNG\r\n\x1a\n", b"\xff\xd8\xff")) or
                (data.startswith(b"RIFF") and data[8:12] == b"WEBP")):
            raise HTTPException(422, "Choose JPEG, PNG or WebP images.")
        images.append(data)
    urls: list[str] = []
    try:
        for data in images:
            urls.append(upload_image_bytes(data, f"{owner}/visual_sheets", kind))
    except Exception:
        for url in urls:
            await delete_media(url)
        raise
    return urls


@router.get("/{kind}")
def list_sheets(kind: Kind, user: User = Depends(get_current_user)):
    return (supabase.table("visual_sheets").select("*").eq("kind", kind)
            .eq("user_id", user.id).order("updated_at", desc=True).execute().data)


@router.get("/{kind}/starters")
def list_starters(kind: Kind):
    return (supabase.table("starter_visual_sheets").select("id,kind,slug,name,description,image_urls")
            .eq("kind", kind).eq("is_published", True).order("sort_order").order("slug").execute().data)


@router.post("/{kind}/starters/{slug}")
async def import_starter(kind: Kind, slug: str, user: User = Depends(get_current_user)):
    rows = (supabase.table("starter_visual_sheets").select("*").eq("kind", kind)
            .eq("slug", slug).eq("is_published", True).execute().data)
    if not rows:
        raise HTTPException(404, "Starter sheet not found")
    row = cast(dict, rows[0])
    urls: list[str] = []
    try:
        for url in row["image_urls"]:
            urls.append(copy_image_from_url(url, f"{user.id}/visual_sheets", kind))
    except Exception:
        for url in urls:
            await delete_media(url)
        raise
    return await _save(kind, user.id, SheetText(name=row["name"], description=row["description"]), urls, urls)


def _text(name: str, description: str) -> SheetText:
    try:
        return SheetText(name=name, description=description)
    except ValidationError as exc:
        raise HTTPException(422, "Enter a name and a description within the displayed limits.") from exc


@router.post("/{kind}")
async def create_sheet(kind: Kind, name: Annotated[str, Form()], description: Annotated[str, Form()],
                       images: Annotated[list[UploadFile] | None, File()] = None,
                       user: User = Depends(get_current_user)):
    text = _text(name, description)
    urls = await _uploads(kind, user.id, images or [])
    return await _save(kind, user.id, text, urls, urls)


@router.put("/{kind}/items/{sheet_id}")
async def edit_sheet(kind: Kind, sheet_id: UUID, name: Annotated[str, Form()], description: Annotated[str, Form()],
                     images: Annotated[list[UploadFile] | None, File()] = None,
                     replace_images: Annotated[bool, Form()] = False, user: User = Depends(get_current_user)):
    text = _text(name, description)
    existing = _owned(kind, user.id, sheet_id)
    urls = await _uploads(kind, user.id, images or [])
    return await _save(kind, user.id, text, urls if urls or replace_images else existing["image_urls"], urls, existing)


@router.delete("/{kind}/items/{sheet_id}", status_code=204)
async def remove_sheet(kind: Kind, sheet_id: UUID, user: User = Depends(get_current_user)):
    existing = _owned(kind, user.id, sheet_id)
    rows = (supabase.table("visual_sheets").delete().eq("id", str(sheet_id)).eq("user_id", user.id)
            .eq("updated_at", existing["updated_at"]).execute().data)
    if not rows:
        raise HTTPException(409, "This sheet changed. Refresh before deleting again.")
    for url in existing["image_urls"]:
        await delete_media(url)


@router.post("/{kind}/generate")
async def generate_sheet(kind: Kind, payload: Generate, user: User = Depends(get_current_user)):
    views = {
        ("object", "overview"): "front, rear, left three-quarter, right three-quarter",
        ("object", "detail"): "top, bottom, texture close-up, defining detail close-up",
        ("location", "overview"): "wide establishing view, reverse view, left viewpoint, right viewpoint",
        ("location", "detail"): "entrance view, landmark detail, viewpoint toward entrance, wider surroundings",
    }[kind, payload.layout]
    prompt = (
        f"Create one professional 2×2 reference contact sheet of the exact same {kind} in all four cells. "
        "Use a 16:9 landscape canvas for the whole grid. Frame each view within its cell without stretching or cropping essential details. "
        f"Four panels in reading order: {views}. Keep layout, scale, colors, materials, logos and landmarks "
        "consistent across all views. The camera moves, the subject does not change. "
        "Do not invent an interior or alternate location. No cell labels or extra text.\n"
        f"Name: {payload.name}\nVisual description: {payload.description}"
    )
    if openai_client is None:
        raise HTTPException(503, "Image generation is not configured.")
    balance = reserve_misc_credits(user.id, IMAGE_BASE_CREDIT_COST, f"generating a {kind} contact sheet")
    try:
        result = await openai_client.with_options(max_retries=0).images.generate(
            model=OPENAI_IMAGE_BASE_MODEL, prompt=prompt, size=REFERENCE_SHEET_IMAGE_SIZE, quality="low",
        )
        image = result.data[0].b64_json if result.data else None
        if not image:
            raise ValueError("Empty image response")
        base64.b64decode(image, validate=True)
    except Exception as exc:
        refund_misc_credits(user.id, IMAGE_BASE_CREDIT_COST)
        raise HTTPException(502, "Could not generate the contact sheet. Credits were refunded.") from exc
    return {"image_data": f"data:image/png;base64,{image}", "credits_remaining": balance}
