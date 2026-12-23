import asyncio
import base64
from typing import cast
from urllib.parse import urlsplit

from fastapi.concurrency import run_in_threadpool
from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from openai import APITimeoutError, omit
from supabase_auth.types import User as SupabaseUser

from app.auth import get_current_user
from app.cloudinary import delete_media, upload_image, upload_image_bytes
from app.config import settings
from app.credits import IMAGE_BASE_CREDIT_COST, refund_misc_credits, reserve_misc_credits
from app.openai_client import OPENAI_IMAGE_BASE_MODEL, openai_client
from app.schemas.styletemplate import (
    GenerateDemoImageRequest,
    GenerateDemoImageResponse,
    StyleTemplate,
    StyleTemplateCreate,
    StyleTemplateUpdate,
)
from app.supabase import supabase

router = APIRouter(prefix="/styletemplates", tags=["styletemplates"])

DEMO_IMAGE_FOLDER = "style_templates"

# Flat cost of one "Generate" demo-image attempt from the Add/Edit Style
# Template popup's Demo Image section -- Base image model at quality="low", same
# tier/price point as characters/generatecharacter.py's base (non-pro)
# character sheet generation.
GENERATE_DEMO_IMAGE_CREDIT_COST = IMAGE_BASE_CREDIT_COST

# The image API requires both edges to be multiples of 16 (see the same note on
# characters/generatecharacter.py's SHEET_IMAGE_SIZE). 1792x1008 reduces to
# exactly 16:9; its transpose, 1008x1792, is the 9:16 portrait counterpart.
DEMO_IMAGE_SIZES: dict[str, str] = {"16:9": "1792x1008", "9:16": "1008x1792"}


def _build_demo_image_prompt(image_prompt: str, best_for: str | None) -> str:
    """Builds the demo-image prompt directly from the form's own fields --
    no separate LLM call to rewrite it first. `image_prompt` already *is* the
    art-style description (it's the same fragment used to generate every
    scene image in this style); `best_for` names the content niches the style
    is aimed at, which nudges the image model toward a representative subject
    when the style itself doesn't imply one.

    The trailing safety clause is deliberate: a style whose own wording leans
    dark (horror, noir, true-crime, war) has a real chance of tripping
    the image model's output moderation on the literal generated image even
    though the *prompt itself* isn't rejected -- steering the model toward
    expressing mood through color/lighting/composition rather than graphic
    subject matter meaningfully cuts that down. _generate_demo_image_bytes()
    below still retries with an even more conservative prompt if this isn't
    enough.
    """
    prompt = f"Generate a demo image in this art style: {image_prompt.strip()}"
    if best_for and best_for.strip():
        prompt += f". Most used categories: {best_for.strip()}"
    prompt += (
        ". No text, lettering, numbers, watermarks, signage, or logos anywhere in the image. "
        "Keep the image tasteful and safe for a general audience: no graphic violence, gore, "
        "blood, weapons pointed at people, nudity, sexual content, or hate symbols -- express "
        "any dark or intense mood through color, lighting, and composition rather than "
        "graphic content."
    )
    return prompt


def _moderation_blocked(error: Exception) -> bool:
    """True if `error` is the image model rejecting the *output* it generated on
    safety grounds (OpenAI's 400 `moderation_blocked` error) -- narrow string
    match rather than an SDK exception-class check, since it has to survive
    whichever concrete openai-python exception type raised it across SDK
    versions, and the code is always present verbatim in the error body.
    """
    return "moderation_blocked" in str(error)


async def _generate_demo_image_bytes(prompt: str, aspect_ratio: str, *, retry_moderation: bool = True) -> bytes:
    """Calls the Base image model, retrying once with a stricter, more conservative
    prompt if the first attempt is blocked by output moderation -- a style
    described with dark/intense language (horror, noir, war, true-crime)
    occasionally produces an image the model itself flags, even though the
    prompt is perfectly generatable in the abstract. Raises a clear 422 (not
    the raw OpenAI error) if even the safer retry is blocked, since at that
    point it's actionable feedback for the user, not a server-side failure.
    """

    if openai_client is None:
        raise HTTPException(status_code=503, detail="Image generation is not configured.")
    # A batch already has up to four concurrent renders. Do not silently
    # resubmit an individual render after a timeout or rate limit. JPEG keeps
    # the demo payload smaller on both the provider and upload legs.
    batch = not retry_moderation
    client = openai_client.with_options(timeout=150, max_retries=0) if batch else openai_client

    async def _call(p: str) -> bytes:
        result = await client.images.generate(
            model=OPENAI_IMAGE_BASE_MODEL,
            prompt=p,
            size=DEMO_IMAGE_SIZES[aspect_ratio],
            quality="low",
            output_format="jpeg" if batch else omit,
            output_compression=85 if batch else omit,
        )
        if not result.data or not result.data[0].b64_json:
            raise HTTPException(status_code=502, detail="Image generation returned no image.")
        return base64.b64decode(result.data[0].b64_json)

    try:
        return await _call(prompt)
    except HTTPException:
        raise
    except APITimeoutError as exc:
        raise HTTPException(status_code=504, detail="The image provider took too long. Please try again.") from exc
    except Exception as e:
        if not _moderation_blocked(e):
            raise HTTPException(status_code=502, detail="Image generation failed. Please try again.") from e
        if not retry_moderation:
            raise HTTPException(status_code=422, detail="This demo was blocked by the image provider. Review the style prompt and try again.") from e

        safer_prompt = (
            f"{prompt}\n\nThe previous attempt was blocked by an automatic image safety filter. "
            "Regenerate a strictly safe-for-work, non-graphic, non-violent, non-sexual version: "
            "keep only the abstract art style, color palette, and lighting, expressed through a "
            "simple, calm, inoffensive subject (e.g. a still-life object, an empty landscape, or "
            "a single calm figure seen from a distance) rather than anything intense or dramatic."
        )
        try:
            return await _call(safer_prompt)
        except HTTPException:
            raise
        except Exception as retry_error:
            if not _moderation_blocked(retry_error):
                raise HTTPException(status_code=502, detail=f"Failed to generate demo image: {retry_error}")
            raise HTTPException(
                status_code=422,
                detail=(
                    "This style's demo image was blocked by OpenAI's safety system, even after "
                    "a safer retry. Try softening graphic, violent, or disturbing language in "
                    "the Image Prompt or Best For fields, then generate again."
                ),
            )


def _get_owned_template(template_id: str, user_id: str) -> dict:
    result = supabase.table("style_templates").select("*").eq("id", template_id).eq("user_id", user_id).execute()
    if not result.data:
        raise HTTPException(status_code=404, detail="Style template not found")
    return cast(dict, result.data[0])


def _owns_demo_image(url: str | None, user_id: str) -> bool:
    """True only when `url` points at an asset under this user's own folder.

    Imports no longer create the hazard this guard was originally written for:
    defaults.py's import now makes a real Cloudinary *copy* into
    <user_id>/style_templates/, so an imported template owns its preview and
    this correctly returns True for it -- deleting the template cleans up its
    own copy, which is what should happen.

    The guard stays because two other cases still reference assets this user
    does not own: a demo_image_url pasted in from somewhere else, and any row
    imported *before* that fix that still points straight at the catalog's
    shared default_style_templates/ asset (the production backfill converted
    the ones that existed, but a restored backup or another environment could
    reintroduce one). Deleting either would blank an image outside this user's
    ownership -- the same trap project_characters had.
    """
    if not url:
        return False
    try:
        parsed = urlsplit(url)
    except ValueError:
        return False
    root = settings.CLOUDINARY_FOLDER_NAME or "vgAI"
    prefix = f"/{settings.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME}/image/upload/"
    path = parsed.path.removeprefix(prefix).split("/")
    if path[0].startswith("v") and path[0][1:].isdigit():
        path = path[1:]
    return (
        parsed.scheme == "https" and parsed.netloc == "res.cloudinary.com"
        and parsed.path.startswith(prefix) and len(path) == 4
        and path[:3] == [root, str(user_id), DEMO_IMAGE_FOLDER]
    )


def demo_gallery(row: dict) -> list[str]:
    return row.get("demo_image_urls") or ([row["demo_image_url"]] if row.get("demo_image_url") else [])


async def cleanup_removed_demos(existing: dict, current: dict, user_id: str) -> None:
    for url in set(demo_gallery(existing)) - set(demo_gallery(current)):
        if not _owns_demo_image(url, user_id):
            continue
        # Legacy imports or pasted links can reference an image from another row.
        linked = supabase.table("style_templates").select("id").contains("demo_image_urls", [url]).limit(1).execute()
        if not linked.data:
            await delete_media(url, resource_type="image")


def style_write_fields(payload: StyleTemplateCreate) -> dict:
    fields = payload.model_dump()
    if payload.demo_image_urls is None:
        fields.pop("demo_image_urls")
    else:
        gallery = list(dict.fromkeys(filter(None, payload.demo_image_urls)))
        fields.update(demo_image_urls=gallery, demo_image_url=gallery[0] if gallery else None)
    return fields


def _clear_existing_default(user_id: str, exclude_id: str | None = None) -> None:
    """Unsets is_default on the user's other templates so at most one stays
    default, matching the partial unique index (idx_user_default_style)."""
    query = (
        supabase.table("style_templates")
        .update({"is_default": False})
        .eq("user_id", user_id)
        .eq("is_default", True)
    )
    if exclude_id:
        query = query.neq("id", exclude_id)
    query.execute()


@router.get("/", response_model=list[StyleTemplate])
async def list_style_templates(current_user: SupabaseUser = Depends(get_current_user)):
    result = (
        supabase.table("style_templates")
        .select("*")
        .eq("user_id", current_user.id)
        .order("created_at", desc=True)
        .execute()
    )
    return result.data


@router.post("/create", response_model=StyleTemplate)
async def create_style_template(
    payload: StyleTemplateCreate,
    current_user: SupabaseUser = Depends(get_current_user),
):
    if payload.is_default:
        _clear_existing_default(current_user.id)
    new_template = {**style_write_fields(payload), "user_id": current_user.id}
    created = supabase.table("style_templates").insert(new_template).execute()
    return created.data[0]


@router.post("/upload_demo_image")
async def upload_demo_image(
    demo_image: UploadFile = File(...),
    current_user: SupabaseUser = Depends(get_current_user),
):
    """Uploads a demo/preview frame and returns its URL for the form to submit
    as `demo_image_url` on the normal JSON create/update call.

    Split out as its own endpoint rather than making create/update multipart
    (the way characters/crud.py does) because the template form is otherwise
    pure JSON, and the image is optional on both create and edit -- a multipart
    conversion would touch the generate flow and every caller for one nullable
    field. Orphan risk is accepted: uploading then abandoning the form leaves an
    unreferenced asset, which is cheap and invisible.
    """
    url = await upload_image(
        demo_image,
        folder=f"{current_user.id}/{DEMO_IMAGE_FOLDER}",
        public_id_prefix="demo",
    )
    return {"url": url}


DEMO_DIRECTIONS = (
    "Establishing wide shot: a setting or world central to the niche, with strong scale and depth. The setting is the subject.",
    "Intimate close-up: a single niche-relevant character, creature, or meaningful object, foregrounded against a simple background. Do not use the establishing location.",
    "Medium action shot: an interaction or activity common to this niche, with a new cast or subject in a different environment and a bold diagonal composition.",
    "Overhead or highly graphic composition: a different setting and focal subject, using a quiet moment or a visual metaphor native to this niche.",
)


async def generate_demo_gallery(payload: GenerateDemoImageRequest, folder: str, *, start_index: int = 0) -> list[str]:
    """Generate distinct scenes, never variations or edits of the same image.

    The caller owns the reservation and any cleanup after a persistence error.
    A partial provider/upload failure cleans up successful siblings here.
    """
    prompt = _build_demo_image_prompt(payload.image_prompt, payload.best_for)
    context = f"Template: {payload.name}\nTemplate brief: {payload.description}"

    async def generate(direction: str) -> str:
        image = await _generate_demo_image_bytes(
            f"{prompt}\n\n{context}\nGenerate one standalone scene, not a contact sheet. "
            f"Infer the actual genre and audience from the template; choose subjects appropriate to that niche. "
            f"Preserve the rendering style, palette, and mood, not a particular example subject. {direction}",
            payload.aspect_ratio, retry_moderation=False,
        )
        return await run_in_threadpool(upload_image_bytes, image, folder, "demo")

    # Start every render immediately, with no text model call or dependency on
    # a previous image. Upload each result as soon as that render finishes.
    # gather preserves the intended cover order, not the completion order.
    results = await asyncio.gather(
        *(generate(DEMO_DIRECTIONS[(start_index + i) % len(DEMO_DIRECTIONS)]) for i in range(payload.count)),
        return_exceptions=True,
    )
    urls = [result for result in results if isinstance(result, str)]
    if len(urls) != payload.count:
        for url in urls:
            await delete_media(url, resource_type="image")
        for status in (422, 504):
            failure = next((result for result in results if isinstance(result, HTTPException) and result.status_code == status), None)
            if failure:
                raise failure
        raise HTTPException(status_code=502, detail="Could not finish the demo gallery. Please try again.")
    return urls


@router.post("/generate_demo_image", response_model=GenerateDemoImageResponse)
async def generate_demo_image(
    payload: GenerateDemoImageRequest,
    current_user: SupabaseUser = Depends(get_current_user),
):
    """Fill the editor's gallery with 1–4 draft previews; save is separate."""
    if openai_client is None:
        raise HTTPException(status_code=503, detail="Image generation is not configured.")
    if not payload.image_prompt.strip():
        raise HTTPException(status_code=422, detail="Image prompt is required to generate demo images.")

    cost = payload.count * GENERATE_DEMO_IMAGE_CREDIT_COST
    balance = reserve_misc_credits(current_user.id, cost, "generating style template demos")
    try:
        urls = await generate_demo_gallery(payload, f"{current_user.id}/{DEMO_IMAGE_FOLDER}")
    except Exception:
        refund_misc_credits(current_user.id, cost)
        raise
    return GenerateDemoImageResponse(
        demo_image_url=urls[0], demo_image_urls=urls, credits_spent=cost, credits_remaining=balance,
    )


@router.put("/update/{styletemplate_id}", response_model=StyleTemplate)
async def update_style_template(
    styletemplate_id: str,
    payload: StyleTemplateUpdate,
    current_user: SupabaseUser = Depends(get_current_user),
):
    existing = _get_owned_template(styletemplate_id, current_user.id)
    if payload.is_default:
        _clear_existing_default(current_user.id, exclude_id=styletemplate_id)
    updated = (
        supabase.table("style_templates")
        .update(style_write_fields(payload))
        .eq("id", styletemplate_id).eq("user_id", current_user.id)
        .execute()
    )

    if not updated.data:
        raise HTTPException(status_code=404, detail="Style template not found")
    item = cast(dict, updated.data[0])
    await cleanup_removed_demos(existing, item, current_user.id)
    return item


@router.delete("/delete/{styletemplate_id}")
async def delete_style_template(
    styletemplate_id: str,
    current_user: SupabaseUser = Depends(get_current_user),
):
    existing = _get_owned_template(styletemplate_id, current_user.id)
    supabase.table("style_templates").delete().eq("id", styletemplate_id).eq("user_id", current_user.id).execute()
    await cleanup_removed_demos(existing, {}, current_user.id)
    return {"success": True}
