import base64
import json
import logging
import math
from typing import Any, Literal, cast
from uuid import uuid4

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from openai import APIStatusError
from supabase_auth.types import User as SupabaseUser

from app.auth import get_current_user
from app.cloudinary import delete_media, upload_image_bytes
from app.credits import IMAGE_BASE_CREDIT_COST, IMAGE_PRO_CREDIT_COST, refund_project_credits, reserve_project_credits
from app.openai_client import OPENAI_IMAGE_BASE_MODEL, OPENAI_IMAGE_PRO_MODEL, openai_client
from app.routes.project.generatedscenecard import _finish_generation, _get_owned_scene, _start_generation
from app.routes.project.manual_access import unlock
from app.routes.project.projectcrud import _get_owned_project
from app.routes.project.video_references import scene_visual_sheets, visual_prompt
from app.schemas.scene import (
    GenerateImagesManualRequest,
    GenerateImagesManualResponse,
    GenerateSceneImageRequest,
    GenerateSceneImageResponse,
    GenerateThumbnailRequest,
    GenerateThumbnailResponse,
    InvolvedCharacterRef,
    Scene,
)
from app.supabase import supabase

router = APIRouter(prefix="/projects/image", tags=["projects-image"])
logger = logging.getLogger(__name__)

# Manual image generation (ManualImageGenerationPromptCopyPopUp.tsx) never calls
# an image provider — the user copies batched prompts + character sheets and
# generates on meta.ai themselves — so it's priced flat per scene rather than
# per-tier like IMAGE_BASE/PRO_CREDIT_COST above. Mirrors WORDS_PER_CREDIT_MANUAL's
# reasoning in scenesplitcommon.py: no provider is billed, but credits are still
# reserved since this still tracks as real project-scoped usage.
SCENES_PER_CREDIT_MANUAL = 5

# The image API requires both edges to be multiples of 16 — same reasoning as
# characters/generatecharacter.py's SHEET_IMAGE_SIZE.
IMAGE_SIZE_BY_ASPECT_RATIO = {"16:9": "1792x1008", "9:16": "1008x1792"}
DEFAULT_IMAGE_SIZE = "1792x1008"

# Raised as an HTTP status when a generation's result is thrown away because the
# user cancelled it or superseded it — a nginx-ism, but the closest thing to "the
# client gave up on this request" and already what animationgeneration.py returns.
CANCELLED_STATUS = 499


def _image_size_for(aspect_ratio: str | None) -> str:
    return IMAGE_SIZE_BY_ASPECT_RATIO.get(aspect_ratio or "", DEFAULT_IMAGE_SIZE)


def _model_quality_and_cost(image_model_id: str) -> tuple[str, Literal["low", "high"], int]:
    if image_model_id == "pro":
        return OPENAI_IMAGE_PRO_MODEL, "high", IMAGE_PRO_CREDIT_COST
    return OPENAI_IMAGE_BASE_MODEL, "low", IMAGE_BASE_CREDIT_COST


async def _download_reference(url: str, index: int) -> tuple[str, bytes, str]:
    async with httpx.AsyncClient(timeout=30.0) as client:
        response = await client.get(url)
        response.raise_for_status()
    mime = response.headers.get("content-type", "").partition(";")[0].strip().lower()
    if mime in {"", "application/octet-stream"}:
        mime = "image/png"  # legacy fallback for responses without an image type
    extension = {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp"}.get(mime)
    if not extension:
        raise HTTPException(
            status_code=502,
            detail="A character reference is not a PNG, JPEG or WebP image. Replace that character sheet before retrying.",
        )
    return f"ref_{index}.{extension}", response.content, mime


def _guard_scene_prompt(prompt: str, has_references: bool) -> str:
    """Keep sheet labels and anatomy mistakes out of ordinary scene images."""
    rules = (
        "Draw only the finished scene, not a character sheet. Keep each depicted body coherent: "
        "no extra, missing, or fused hands, arms, legs, or feet, unless that character's own design has a different body."
    )
    if has_references:
        rules += (
            " Treat attached sheets as references only. Match the relevant people, props and locations rather than copying the full sheets. "
            "Do not copy the sheet grid, borders, or any name printed on it. Do not write character names or labels on this image "
            "unless the scene prompt explicitly asks for that visible text."
        )
    return f"{rules}\n\n{prompt}"


async def _generate_image_bytes(
    prompt: str, reference_urls: list[str], size: str, model: str, quality: Literal["low", "high"]
) -> bytes:
    """Generates one image, referencing character sheets via a multi-image edit
    call when any are given, or a plain generate call otherwise."""
    prompt = _guard_scene_prompt(prompt, bool(reference_urls))
    if openai_client is None:
        raise HTTPException(status_code=500, detail="OpenAI is not configured on the backend.")

    try:
        references = [
            await _download_reference(url, i) for i, url in enumerate(reference_urls)
        ]
    except (httpx.HTTPError, httpx.InvalidURL) as exc:
        status = exc.response.status_code if isinstance(exc, httpx.HTTPStatusError) else None
        logger.warning("Image reference download failed: %s (status=%s)", type(exc).__name__, status)
        raise HTTPException(
            status_code=502,
            detail="Could not load a character reference image. Try again, or check the character sheet if this keeps happening.",
        ) from exc

    try:
        if references:
            result = await openai_client.images.edit(
                model=model, image=references, prompt=prompt, size=size, quality=quality
            )
        else:
            result = await openai_client.images.generate(
                model=model, prompt=prompt, size=size, quality=quality
            )
    except APIStatusError as exc:
        # Keep raw provider errors (which may contain request data) out of responses and logs.
        logger.warning(
            "Image provider rejected request: model=%s status=%s request_id=%s",
            model, exc.status_code, exc.request_id,
        )
        detail = "The image provider is temporarily unavailable. Please try again shortly."
        if exc.code in {"moderation_blocked", "content_policy_violation"}:
            detail = "The image provider rejected the content. Review the image prompt and any character references before retrying."
        elif exc.status_code == 429:
            detail = "The image provider hit a usage limit. Wait a moment before retrying."
        elif exc.status_code in {401, 403, 404}:
            detail = "The image service could not access the selected model. This is not a problem with your vgAI2 login."
        elif exc.status_code in {400, 413, 422}:
            detail = "The image provider rejected the request. Check the prompt and any character references before retrying."
        raise HTTPException(status_code=502, detail=detail) from exc
    except Exception as exc:
        logger.warning("Image provider call failed: model=%s error=%s", model, type(exc).__name__)
        raise HTTPException(
            status_code=502, detail="The image provider did not respond successfully. Please try again shortly."
        ) from exc

    if not result.data or not result.data[0].b64_json:
        raise HTTPException(status_code=502, detail="Image generation returned no image. Please try again.")

    try:
        return base64.b64decode(result.data[0].b64_json, validate=True)
    except ValueError as exc:
        logger.warning("Image provider returned invalid base64: model=%s", model)
        raise HTTPException(status_code=502, detail="The image provider returned an unreadable image. Please try again.") from exc


@router.post("/generate_and_save", response_model=GenerateSceneImageResponse)
async def generate_scene_image(
    payload: GenerateSceneImageRequest,
    request: Request,
    current_user: SupabaseUser = Depends(get_current_user),
):
    """Generates a scene's image.

    Credits are reserved before the OpenAI call and refunded only if that call
    fails — cancelling stays charged, because OpenAI bills us either way (see
    app/credits.py). Cancelling does mean the image is discarded rather than saved:
    unlike animation there's no way to abandon a single blocking provider call
    mid-flight, so this request runs to completion and then throws the result away
    if its generation token is no longer the scene's current one.
    """
    scene = _get_owned_scene(payload.scene_id, current_user.id)
    project = _get_owned_project(scene["project_id"], current_user.id)

    if not scene.get("scene_image_prompt"):
        raise HTTPException(status_code=400, detail="This scene has no image prompt yet.")

    model, quality, cost = _model_quality_and_cost(project["image_model_id"])

    links = (
        supabase.table("scene_characters")
        .select("project_character_id")
        .eq("scene_id", scene["id"])
        .execute()
        .data
    )
    reference_urls: list[str] = []
    involved: list[InvolvedCharacterRef] = []
    if links:
        character_ids = [link["project_character_id"] for link in links]
        characters = (
            supabase.table("project_characters")
            .select("id, snapshot_name, snapshot_character_sheet_url")
            .in_("id", character_ids)
            .execute()
            .data
        )
        reference_urls = [c["snapshot_character_sheet_url"] for c in characters]
        involved = [InvolvedCharacterRef(id=c["id"], name=c["snapshot_name"]) for c in characters]

    prompt, reference_urls = visual_prompt(scene["scene_image_prompt"], reference_urls,
                                           scene_visual_sheets(project["id"], scene["id"]))
    size = _image_size_for(project.get("snapshot_styletemplate_image_aspect_ratio"))
    previous_image_url = scene.get("generated_image_url")

    new_balance = reserve_project_credits(
        current_user.id, project["id"], project["name"], "image", cost, "generating a scene image"
    )
    token = _start_generation(scene["id"], "image")

    synced_prompt: str | None = None
    try:
        if payload.sync_animation and previous_image_url:
            from app.routes.project.imageregeneration import draft_synced_animation

            synced_prompt = await draft_synced_animation(project, scene)
        image_bytes = await _generate_image_bytes(prompt, reference_urls, size, model, quality)
    except HTTPException:
        _finish_generation(scene["id"], "image", token, {"image_status": "failed"})
        new_balance = refund_project_credits(current_user.id, project["id"], project["name"], "image", cost)
        raise

    # Skip the upload entirely when we already know the result is unwanted; the
    # token check below is the authoritative one, this just avoids a pointless
    # Cloudinary round trip in the common cancel case.
    if await request.is_disconnected():
        _finish_generation(scene["id"], "image", token, {"image_status": "pending"})
        raise HTTPException(status_code=CANCELLED_STATUS, detail="Image generation cancelled.")

    image_url = upload_image_bytes(
        image_bytes,
        folder=f"{current_user.id}/{project['id']}/scene_images",
        public_id_prefix=f"scene_{scene['scene_number']}",
    )

    fields = {"generated_image_url": image_url, "image_status": "completed"}
    if synced_prompt is not None:
        fields["scene_animation_prompt"] = synced_prompt
    updated = _finish_generation(scene["id"], "image", token, fields)
    if updated is None:
        # Cancelled or superseded while we were generating — bin the image we just
        # uploaded rather than leaving it orphaned in Cloudinary.
        await delete_media(image_url, resource_type="image")
        raise HTTPException(status_code=CANCELLED_STATUS, detail="Image generation cancelled.")

    if previous_image_url and previous_image_url != image_url:
        await delete_media(previous_image_url, resource_type="image")

    return GenerateSceneImageResponse(
        scene=Scene(**cast(dict[str, Any], updated), involved_characters=involved),
        credits_spent=cost,
        credits_remaining=new_balance,
    )


@router.post("/generate_thumbnail_and_save", response_model=GenerateThumbnailResponse)
async def generate_thumbnail(
    payload: GenerateThumbnailRequest,
    request: Request,
    current_user: SupabaseUser = Depends(get_current_user),
):
    """Generates the project's YouTube thumbnail. Same reserve-first / discard-on-
    cancel handling as generate_scene_image above, with the generation token kept
    on the projects row instead of a scene."""
    project = _get_owned_project(payload.project_id, current_user.id)
    if not project.get("thumbnail_prompt"):
        raise HTTPException(status_code=400, detail="Generate scenes first so a thumbnail prompt exists.")

    model, quality, cost = _model_quality_and_cost(project["image_model_id"])

    characters = (
        supabase.table("project_characters")
        .select("snapshot_character_sheet_url")
        .eq("project_id", project["id"])
        .execute()
        .data
    )
    reference_urls = [c["snapshot_character_sheet_url"] for c in characters]
    size = _image_size_for(project.get("snapshot_styletemplate_image_aspect_ratio"))
    previous_thumbnail_url = project.get("thumbnail_image_url")

    new_balance = reserve_project_credits(
        current_user.id, project["id"], project["name"], "image", cost, "generating a thumbnail"
    )
    token = str(uuid4())
    supabase.table("projects").update({"thumbnail_generation_token": token}).eq("id", project["id"]).execute()

    try:
        image_bytes = await _generate_image_bytes(project["thumbnail_prompt"], reference_urls, size, model, quality)
    except HTTPException:
        new_balance = refund_project_credits(current_user.id, project["id"], project["name"], "image", cost)
        raise

    if await request.is_disconnected():
        raise HTTPException(status_code=CANCELLED_STATUS, detail="Thumbnail generation cancelled.")

    image_url = upload_image_bytes(
        image_bytes,
        folder=f"{current_user.id}/{project['id']}/thumbnail_image",
        public_id_prefix="thumbnail",
    )

    saved = (
        supabase.table("projects")
        .update({"thumbnail_image_url": image_url, "thumbnail_generation_token": None})
        .eq("id", project["id"])
        .eq("thumbnail_generation_token", token)
        .execute()
    )
    if not saved.data:
        await delete_media(image_url, resource_type="image")
        raise HTTPException(status_code=CANCELLED_STATUS, detail="Thumbnail generation cancelled.")

    if previous_thumbnail_url and previous_thumbnail_url != image_url:
        await delete_media(previous_thumbnail_url, resource_type="image")

    return GenerateThumbnailResponse(
        thumbnail_image_url=image_url, credits_spent=cost, credits_remaining=new_balance
    )


@router.post("/generate_manual", response_model=GenerateImagesManualResponse)
async def generate_images_manual(
    payload: GenerateImagesManualRequest,
    current_user: SupabaseUser = Depends(get_current_user),
):
    """Charges for the manual/paste-into-meta.ai image generation flow. No
    provider call happens here — ManualImageGenerationPromptCopyPopUp.tsx builds
    the batched prompts and character-sheet copy buttons entirely client-side,
    the user pastes them into meta.ai themselves, and there's no structured
    response to parse back (unlike freescripttoscenesplitter.py's manual scene
    split), so this endpoint's only job is the credit charge. Scene count is
    read from the DB rather than trusted from the client, same reasoning as the
    /generate_script flow re-reading its own fields."""
    project = _get_owned_project(payload.project_id, current_user.id)

    scenes = (
        supabase.table("scenes").select("scene_number,scene_image_prompt,scene_characters(project_character_id),scene_visual_sheets(sheet_id)")
        .eq("project_id", project["id"]).order("scene_number").execute().data
    )
    if not scenes:
        raise HTTPException(status_code=400, detail="Generate scenes before using manual image generation.")

    cost = math.ceil(len(scenes) / SCENES_PER_CREDIT_MANUAL)

    references = (
        supabase.table("project_characters").select("id,snapshot_name,snapshot_character_sheet_url")
        .eq("project_id", project["id"]).order("id").execute().data
    )
    for scene in scenes:
        scene["scene_characters"] = sorted(link["project_character_id"] for link in scene["scene_characters"])
        scene["scene_visual_sheets"] = sorted(link["sheet_id"] for link in scene["scene_visual_sheets"])
    visual_sheets = (supabase.table("video_visual_sheets").select("id,kind,name,description,image_urls")
                     .eq("project_id", project["id"]).order("id").execute().data)
    key = json.dumps([scenes, references, visual_sheets], sort_keys=True)
    return GenerateImagesManualResponse(**unlock(current_user.id, project["id"], "image", key, cost))
