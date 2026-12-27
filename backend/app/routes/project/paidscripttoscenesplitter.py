from typing import cast

from fastapi import APIRouter, Depends, HTTPException
from langchain_core.messages import HumanMessage, SystemMessage
from langchain_openai import ChatOpenAI
from pydantic import SecretStr
from supabase_auth.types import User as SupabaseUser

from app.auth import get_current_user
from app.config import settings
from app.credits import refund_project_credits, reserve_project_credits
from app.openai_client import (
    OPENAI_BASE_SCENE_SPLIT_REASONING_EFFORT,
    OPENAI_PRO_SCENE_SPLIT_MODEL,
    OPENAI_PRO_SCENE_SPLIT_REASONING_EFFORT,
    OPENAI_TEXT_MODEL,
)
from app.routes.project.projectcrud import _get_owned_project
from app.routes.project.scenesplitcommon import (
    SCENE_SPLIT_SYSTEM_MESSAGE,
    SceneNarrationMismatch,
    SceneSplitDraft,
    SceneSplitInvalid,
    automatic_scene_split_cost,
    format_characters,
    format_style_brief,
    persist_scene_split,
    scene_split_review,
)
from app.schemas.scene import (
    GenerateScenesAutomaticRequest, GenerateScenesResponse, InvolvedCharacterRef, Scene, SceneScriptFormat, SceneSplitReview,
)
from app.supabase import supabase

router = APIRouter(prefix="/projects/scenes", tags=["scenes"])


async def _build_scene_split_draft(
    project: dict, characters: list[dict], script: str, script_format: SceneScriptFormat,
    visual_sheets: list[dict] | None = None,
) -> SceneSplitDraft:
    api_key = SecretStr(settings.CHATGPT_PAID_API_KEY) if settings.CHATGPT_PAID_API_KEY else None
    if project["llm_model_id"] == "pro":
        llm = ChatOpenAI(
            model=OPENAI_PRO_SCENE_SPLIT_MODEL,
            api_key=api_key,
            reasoning_effort=OPENAI_PRO_SCENE_SPLIT_REASONING_EFFORT,
        )
    else:
        llm = ChatOpenAI(
            model=OPENAI_TEXT_MODEL,
            api_key=api_key,
            reasoning_effort=OPENAI_BASE_SCENE_SPLIT_REASONING_EFFORT,
        )

    structured_llm = llm.with_structured_output(SceneSplitDraft)

    visual_brief = "\n".join(f"{row['kind']} {row['name']}: {row['description']}" for row in visual_sheets or [])
    human = (
        f"Video context (not narration): {project.get('folder_context') or 'None'}\n\n"
        f"{format_style_brief(project)}\n\n"
        f"Characters available:\n{format_characters(characters)}\n\n"
        f"Visual sheets available:\n{visual_brief or 'None'}\n\n"
        f"Full script:\n{script}"
    )

    try:
        draft = await structured_llm.ainvoke(
            [SystemMessage(content=f"{SCENE_SPLIT_SYSTEM_MESSAGE}\n\nSelected script format: {script_format}."), HumanMessage(content=human)]
        )
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Failed to split script into scenes: {e}")

    if not isinstance(draft, SceneSplitDraft):
        raise HTTPException(status_code=502, detail="Scene splitting returned an unexpected format.")
    return draft


@router.post("/generate_automatic", response_model=GenerateScenesResponse | SceneSplitReview)
async def generate_scenes_automatic(
    payload: GenerateScenesAutomaticRequest,
    current_user: SupabaseUser = Depends(get_current_user),
):
    """Splits the project's script into scene cards + video metadata via a single
    structured LLM call, replacing any previous scene batch outright."""
    project = _get_owned_project(payload.project_id, current_user.id)

    script = (project.get("script") or "").strip()
    if not script:
        raise HTTPException(status_code=400, detail="Paste a script before generating scenes.")
    if not project.get("snapshot_styletemplate_name"):
        raise HTTPException(status_code=400, detail="Import a style template before generating scenes.")

    word_count = len(script.split())
    cost = automatic_scene_split_cost(word_count, project.get("llm_model_id"))

    characters = cast(list[dict], (
        supabase.table("project_characters")
        .select("id, snapshot_name, snapshot_description")
        .eq("project_id", project["id"])
        .execute()
    ).data)

    visual_sheets = cast(list[dict], supabase.table("video_visual_sheets").select("id,kind,name,description")
                         .eq("project_id", project["id"]).execute().data)

    # Reserved before the LLM call, not after it succeeds — see app/credits.py.
    new_balance = reserve_project_credits(
        current_user.id, project["id"], project["name"], "llm", cost, "splitting the script into scenes"
    )
    try:
        draft = await _build_scene_split_draft(project, characters, script, payload.script_format, visual_sheets)
        latest_project = _get_owned_project(payload.project_id, current_user.id)
        if (latest_project.get("script") or "").strip() != script:
            raise HTTPException(
                status_code=409,
                detail="Your saved script changed during generation. Existing scenes are unchanged. Try again with the new script.",
            )
    except Exception:
        refund_project_credits(current_user.id, project["id"], project["name"], "llm", cost)
        raise

    try:
        inserted_scenes, scene_characters_rows, narration_check = await persist_scene_split(
            latest_project, characters, draft, script_format=payload.script_format, visual_sheets=visual_sheets,
        )
    except SceneSplitInvalid as exc:
        refund_project_credits(current_user.id, project["id"], project["name"], "llm", cost)
        raise HTTPException(status_code=502, detail=f"The AI returned an unusable breakdown. {exc} Credits were refunded.") from exc
    except SceneNarrationMismatch as exc:
        if payload.review_narration_mismatch:
            try:
                return scene_split_review(latest_project, characters, draft, str(exc), cost, new_balance, payload.script_format)
            except Exception:
                refund_project_credits(current_user.id, project["id"], project["name"], "llm", cost)
                raise
        refund_project_credits(current_user.id, project["id"], project["name"], "llm", cost)
        raise HTTPException(
            status_code=502,
            detail=f"The AI’s scenes don’t match your saved script. {exc} Existing scenes are unchanged and your credits were refunded.",
        ) from exc
    id_to_name = {c["id"]: c["snapshot_name"] for c in characters}

    response_scenes = [
        Scene(
            **inserted,
            involved_characters=[
                InvolvedCharacterRef(id=row["project_character_id"], name=id_to_name[row["project_character_id"]])
                for row in scene_characters_rows
                if row["scene_id"] == inserted["id"] and row["project_character_id"] in id_to_name
            ],
        )
        for inserted in inserted_scenes
    ]

    return GenerateScenesResponse(
        scenes=response_scenes,
        title_of_video=draft.metadata.title,
        description_of_video=draft.metadata.description,
        tags_of_video=draft.metadata.tags,
        thumbnail_prompt=draft.metadata.thumbnail_prompt,
        thumbnail_image_url=None,
        narration_check=narration_check,
        credits_spent=cost,
        credits_remaining=new_balance,
    )
