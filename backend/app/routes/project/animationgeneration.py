from fastapi import APIRouter, Depends, HTTPException, Request
from langchain_core.messages import HumanMessage, SystemMessage
from langchain_openai import ChatOpenAI
from pydantic import BaseModel, SecretStr
from supabase_auth.types import User as SupabaseUser

from app.auth import get_current_user
from app.cloudinary import delete_media, upload_video_bytes
from app.config import settings
from app.credits import refund_project_credits, reserve_project_credits
from app.openai_client import OPENAI_TEXT_MODEL, OPENAI_TEXT_REASONING_EFFORT
from app.openrouter_video import (
    ANIMATION_BASE_DURATION_SECONDS,
    ANIMATION_BASE_MODEL,
    ANIMATION_PRO_DURATION_SECONDS,
    ANIMATION_PRO_MODEL,
    OpenRouterVideoGenerationCancelled,
    generate_video_from_image_url,
)
from app.routes.project.generatedscenecard import (
    _attach_involved_characters,
    _finish_generation,
    _get_owned_scene,
    _start_generation,
)
from app.routes.project.imagegeneration import CANCELLED_STATUS
from app.routes.project.projectcrud import _get_owned_project
from app.schemas.scene import GenerateSceneAnimationRequest, GenerateSceneAnimationResponse, Scene
from app.supabase import supabase

router = APIRouter(prefix="/projects/animation", tags=["projects-animation"])

# The Base and Pro prices are independent of the OpenRouter model mapping.
ANIMATION_BASE_CREDIT_COST = 20
ANIMATION_PRO_CREDIT_COST = 40
DEFAULT_VIDEO_ASPECT_RATIO = "16:9"


def _model_duration_and_cost(animation_model_id: str) -> tuple[str, int, int]:
    if animation_model_id == "pro":
        return ANIMATION_PRO_MODEL, ANIMATION_PRO_DURATION_SECONDS, ANIMATION_PRO_CREDIT_COST
    return ANIMATION_BASE_MODEL, ANIMATION_BASE_DURATION_SECONDS, ANIMATION_BASE_CREDIT_COST


class _GroundedAnimationPrompt(BaseModel):
    animation_prompt: str


async def _ground_animation_prompt(image_url: str, motion_prompt: str, image_prompt: str) -> str:
    """Resolve character references against the exact frame sent to video generation."""
    llm = ChatOpenAI(
        model=OPENAI_TEXT_MODEL,
        api_key=SecretStr(settings.CHATGPT_PAID_API_KEY or ""),
        reasoning_effort=OPENAI_TEXT_REASONING_EFFORT,
        timeout=60,
        max_retries=0,
    )
    result = await llm.with_structured_output(_GroundedAnimationPrompt, method="json_schema", strict=True).ainvoke([
        SystemMessage(content=(
            "Adapt the requested motion for an image-to-video model that sees only the attached first frame "
            "and your final prompt, not the character sheet or cast names. Preserve the requested actions, "
            "timing, camera, style, stillness, and specific safeguards against artifacts such as pupil duplication "
            "or face warping. Use the original image brief only to map "
            "names to appearances. The actual frame controls visible details. Identify each person by distinct "
            "visible cues (clothes, hair, held prop) and their starting position from the viewer's perspective. "
            "For example: The girl in blue at the microphone sings; the boy in a red jacket on the right walks. "
            "Never use a name alone to identify someone. Do not add or swap actions, guess an ambiguous mapping, "
            "animate someone absent, invent wardrobe details, or suggest printing cast names. Keep any existing "
            "instructions for intentional on-screen text. If an actor cannot be reliably identified, omit that "
            "actor's motion instead of assigning it to someone else. Return only the final animation prompt."
        )),
        HumanMessage(content=[
            {"type": "text", "text": f"Requested motion:\n{motion_prompt}\n\nOriginal image brief:\n{image_prompt}"},
            {"type": "image_url", "image_url": {"url": image_url}},
        ]),
    ])
    if not isinstance(result, _GroundedAnimationPrompt) or not result.animation_prompt.strip():
        raise ValueError("No usable animation prompt was returned.")
    return result.animation_prompt.strip()


@router.post("/generate_and_save", response_model=GenerateSceneAnimationResponse)
async def generate_scene_animation(
    payload: GenerateSceneAnimationRequest,
    request: Request,
    current_user: SupabaseUser = Depends(get_current_user),
):
    """Image-to-video animation for a scene via OpenRouter.

    Credits are reserved before first-frame prompt grounding. Cancellation before
    video submission is refundable. Once submitted, the video job is billed even
    if polling is abandoned; the token guard prevents a cancelled clip being saved.
    """
    scene = _get_owned_scene(payload.scene_id, current_user.id)
    project = _get_owned_project(scene["project_id"], current_user.id)

    if not scene.get("generated_image_url"):
        raise HTTPException(status_code=400, detail="Generate the scene's image first.")
    if not scene.get("scene_animation_prompt"):
        raise HTTPException(status_code=400, detail="This scene has no animation prompt yet.")

    model, duration, cost = _model_duration_and_cost(project["animation_model_id"])
    aspect_ratio = project.get("snapshot_styletemplate_video_aspect_ratio") or DEFAULT_VIDEO_ASPECT_RATIO
    previous_animation_url = scene.get("generated_animation_url")

    new_balance = reserve_project_credits(
        current_user.id, project["id"], project["name"], "animation", cost, "generating a scene animation"
    )
    token = _start_generation(scene["id"], "animation")

    def _fail(detail: str, status: int) -> HTTPException:
        _finish_generation(scene["id"], "animation", token, {"animation_status": "failed"})
        refund_project_credits(current_user.id, project["id"], project["name"], "animation", cost)
        return HTTPException(status_code=status, detail=detail)

    image_url = scene["generated_image_url"]
    try:
        grounded_prompt = await _ground_animation_prompt(
            image_url, scene["scene_animation_prompt"], scene.get("scene_image_prompt") or ""
        )
        # Don't submit a billable video if cancelled, superseded, or the first frame was replaced during grounding.
        current = (
            supabase.table("scenes").select("id").eq("id", scene["id"])
            .eq("animation_generation_token", token).eq("generated_image_url", image_url).execute()
        )
        cancelled = not current.data or await request.is_disconnected()
    except Exception:
        raise _fail("Could not match the animation prompt to the scene image. Please try again.", 502)

    if cancelled:
        _finish_generation(scene["id"], "animation", token, {"animation_status": "pending"})
        refund_project_credits(current_user.id, project["id"], project["name"], "animation", cost)
        raise HTTPException(status_code=CANCELLED_STATUS, detail="Animation generation cancelled.")

    try:
        video_bytes = await generate_video_from_image_url(request, image_url, grounded_prompt, model, duration, aspect_ratio)
    except OpenRouterVideoGenerationCancelled:
        # Back to "pending" rather than "failed" — the user cancelled, nothing broke.
        # No refund: the job was already submitted and billed.
        _finish_generation(scene["id"], "animation", token, {"animation_status": "pending"})
        raise HTTPException(status_code=CANCELLED_STATUS, detail="Animation generation cancelled.")
    except HTTPException as e:
        raise _fail(e.detail, e.status_code)
    except Exception as e:
        raise _fail(f"Failed to generate animation: {e}", 502)

    video_url = upload_video_bytes(
        video_bytes,
        folder=f"{current_user.id}/{project['id']}/scene_animation",
        public_id_prefix=f"scene_{scene['scene_number']}",
    )

    updated = _finish_generation(
        scene["id"], "animation", token, {"generated_animation_url": video_url, "animation_status": "completed"}
    )
    if updated is None:
        # Cancelled or superseded while the job ran — discard rather than overwrite
        # whatever the user generated in the meantime.
        await delete_media(video_url, resource_type="video")
        raise HTTPException(status_code=CANCELLED_STATUS, detail="Animation generation cancelled.")

    if previous_animation_url and previous_animation_url != video_url:
        await delete_media(previous_animation_url, resource_type="video")

    scene_with_characters = _attach_involved_characters([updated])[0]

    return GenerateSceneAnimationResponse(
        scene=Scene(**scene_with_characters),
        credits_spent=cost,
        credits_remaining=new_balance,
    )
