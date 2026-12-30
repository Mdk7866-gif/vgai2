"""Shared scene-split types and persistence logic used by both the paid
(LLM-driven, paidscripttoscenesplitter.py) and free (paste-from-ChatGPT,
freescripttoscenesplitter.py) "Generate Scenes" flows. The two differ only in
how a SceneSplitDraft gets produced — one calls an LLM, the other parses a
JSON blob the user pasted back — everything after that (replacing the
project's scene batch, writing video metadata) is identical.
"""

import hmac
import json
import math
import re
import unicodedata
from collections import Counter
from typing import Any, cast

from pydantic import BaseModel

from app.cloudinary import delete_media
from app.config import settings
from app.schemas.scene import SceneNarrationCheck, SceneScriptFormat, SceneSplitReview
from app.supabase import supabase

# Double the previous rounded quotes, not their per-word rates. This also
# doubles the minimum. Keep the frontend mirrors in lib/credits.ts in sync.
WORDS_PER_MANUAL_BLOCK = 200
WORDS_PER_AUTOMATIC_BLOCK = 100
SCENE_SPLIT_CREDITS_PER_BLOCK = 2
AUTOMATIC_PRO_COST_MULTIPLIER = 3


def manual_scene_split_cost(word_count: int) -> int:
    return SCENE_SPLIT_CREDITS_PER_BLOCK * math.ceil(word_count / WORDS_PER_MANUAL_BLOCK)


def automatic_scene_split_cost(word_count: int, llm_model_id: str | None) -> int:
    """Returns the authoritative tier-aware automatic scene-splitting cost."""
    base_cost = SCENE_SPLIT_CREDITS_PER_BLOCK * math.ceil(word_count / WORDS_PER_AUTOMATIC_BLOCK)
    return base_cost * AUTOMATIC_PRO_COST_MULTIPLIER if llm_model_id == "pro" else base_cost


class SceneDraft(BaseModel):
    scene_number: int
    scene_text: str
    scene_image_prompt: str
    scene_animation_prompt: str
    involved_character_names: list[str] = []
    involved_object_names: list[str] = []
    involved_location_names: list[str] = []


class VideoMetadataDraft(BaseModel):
    title: str
    description: str
    tags: str
    thumbnail_prompt: str


class SceneSplitDraft(BaseModel):
    scenes: list[SceneDraft]
    metadata: VideoMetadataDraft
    compact_image_prompt: str
    compact_animation_prompt: str


class SceneNarrationMismatch(ValueError):
    """A draft does not partition the project's original narration."""


class SceneSplitInvalid(SceneNarrationMismatch):
    """An unusable draft that cannot be saved, even with confirmation."""


class SceneSplitStale(ValueError):
    """The project, scene batch, or draft no longer matches what was reviewed."""


_SPEAKER_PREFIX = re.compile(r"^[ \t]*(?P<label>[^:\r\n]{1,40}?)[ \t]*:[ \t]*", re.MULTILINE)
_SPEAKER_ROLES = {"narrator", "voiceover", "voice over", "voice-over", "vo"}
_NON_SPEAKERS = {"act", "action", "audio", "camera", "cta", "description", "dialogue", "excerpt", "hook",
                 "location", "music", "note", "notes", "offer", "price", "product", "scene", "setting", "shot",
                 "sfx", "text", "title", "visual", "visuals"}


def _speaker_names(script: str, characters: list[dict]) -> set[str]:
    """Recognize attached names and recurring, name-like dialogue prefixes only."""
    attached = {c["snapshot_name"].strip().casefold() for c in characters}
    counts = Counter(match["label"].strip().casefold() for match in _SPEAKER_PREFIX.finditer(script)
                     if match.end() < len(script) and not script[match.end()].isspace())

    def name_like(label: str) -> bool:
        parts = label.split()
        return (1 <= len(parts) <= 3 and parts[0][0].isalpha() and parts[0] not in _NON_SPEAKERS
                and all(c.isalpha() or unicodedata.category(c).startswith("M") or c in " '-’." for c in label))

    return {label for label, count in counts.items()
            if label in attached or label in _SPEAKER_ROLES or (count >= 2 and name_like(label))}


def _strip_speaker_labels(text: str, labels: set[str]) -> str:
    return _SPEAKER_PREFIX.sub(lambda match: "" if match["label"].strip().casefold() in labels else match[0], text)


def _review_fingerprint(project: dict, characters: list[dict], draft: SceneSplitDraft, script_format: SceneScriptFormat) -> str:
    """Sign the review against the owned project, current assets, and exact draft."""
    scenes = supabase.table("scenes").select("*").eq("project_id", project["id"]).execute().data
    state = json.dumps([script_format, project, sorted(characters, key=lambda row: row["id"]),
                        sorted(scenes, key=lambda row: row["id"]), draft.model_dump(mode="json")],
                       sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return hmac.digest(settings.SUPABASE_SECRET_KEY.encode(), b"scene-split-review-v1\0" + state.encode(), "sha256").hex()


def scene_split_review(project: dict, characters: list[dict], draft: SceneSplitDraft, message: str,
                       credits_spent: float, credits_remaining: float, script_format: SceneScriptFormat) -> SceneSplitReview:
    return SceneSplitReview(
        message=message, raw_response=draft.model_dump_json(),
        narration_confirmation=_review_fingerprint(project, characters, draft, script_format),
        credits_spent=credits_spent, credits_remaining=credits_remaining,
    )


def validate_scene_narration(script: str, scenes: list[SceneDraft]) -> None:
    """Match each scene at the next source offset, never search ahead or rewrite text."""
    if not scenes:
        raise SceneSplitInvalid("The response contains no scenes.")

    cursor = 0
    for index, scene in enumerate(scenes, start=1):
        start = cursor
        while start < len(script) and script[start].isspace():
            start += 1
        text = scene.scene_text.strip()
        if not text:
            raise SceneSplitInvalid(f"Scene {index} has empty narration.")
        if start == len(script):
            raise SceneNarrationMismatch(f"Scene {index} adds narration after the end of the original script: {text[:80]!r}.")
        if not script.startswith(text, start):
            mismatch = 0
            for expected, actual in zip(script[start : start + len(text)], text):
                if expected != actual:
                    break
                mismatch += 1
            expected_excerpt = script[start + mismatch : start + mismatch + 80]
            if not expected_excerpt:
                raise SceneNarrationMismatch(f"Scene {index} adds text after the end of the original script.")
            raise SceneNarrationMismatch(
                f"Scene {index} changes, skips, duplicates, or reorders narration. "
                f"Saved script: {expected_excerpt!r}. Breakdown: {text[mismatch : mismatch + 80]!r}."
            )
        if index > 1 and start == cursor:
            # Unspaced scripts can still break at sentence punctuation (possibly
            # followed by closing quotes). Don't let a split divide a word or number.
            previous = scenes[index - 2].scene_text.rstrip().rstrip("\"'”’»)]}」』）】")
            if not previous.endswith((".", "!", "?", "…", "。", "！", "？", "।", "॥", "؟")) or (
                script[cursor - 1] == "." and script[cursor - 2 : cursor - 1].isdigit() and text[0].isdigit()
            ):
                raise SceneNarrationMismatch(f"Scene {index} begins inside uninterrupted text in the original script.")
        cursor = start + len(text)

    remaining = script[cursor:].lstrip()
    if remaining:
        raise SceneNarrationMismatch(f"The response ends early. The original script continues with {remaining[:80]!r}.")


# Shared by automatic splitting and the manual copy-paste prompt. Keep
# GenerateScenesManualPopUp.tsx's rules in step with this text. Nothing here
# names a channel, a host, or a topic: those come from the style template and
# the character sheets on the project.
SCENE_SPLIT_SYSTEM_MESSAGE = (
    "You are a video-production assistant. Turn one narration script into an ordered "
    "scene list for image and animation generation. The style template and the "
    "character list are the only creative direction. Do not assume a topic, a host, "
    "a channel name, or a visual style that those inputs do not state. The same "
    "rules apply to every subject.\n\n"
    "Return:\n"
    "- scenes: cover the ENTIRE script in order, with no gaps or overlaps. Each scene "
    "has scene_number (1..N), scene_text, scene_image_prompt, scene_animation_prompt, "
    "and involved_character_names.\n"
    "- metadata: title, description, and tags, following the YouTube prompt, plus "
    "thumbnail_prompt following the thumbnail prompt. Do not promise income or tell "
    "the viewer to buy or sell unless the script itself does.\n"
    "- Each compact prompt is a reusable multi-line prefix, usually 3–4 concise lines; use more "
    "if the style needs them and fewer if there is little to say. Preserve the style snapshot's "
    "important instructions. Use concrete, style-specific safeguards, not generic quality filler. "
    "Keep both prefixes free of specific people, places, props, logos, captions, and recurring actions. "
    "Scene prompts must NOT repeat the prefixes.\n"
    "- compact_image_prompt: describe the medium, rendering, linework, palette, lighting, and "
    "image aspect ratio as applicable. For styles with visible faces or bodies, prevent unintended "
    "deformation, doubled features, and extra or fused limbs while keeping intentional stylization. "
    "For example, if a sitcom cartoon uses dot pupils, use exactly one clean pupil dot per visible "
    "open eye, with consistent gaze; no duplicate pupil dots or stray marks that read as pupils. "
    "Do not impose that eye design on a different style or override the reference design.\n"
    "- compact_animation_prompt: describe the allowed camera and motion, timing, and video aspect ratio. "
    "Honor locked-camera or stillness rules. Preserve first-frame character identity, silhouettes, "
    "eye design, and anatomy throughout the shot; where relevant, prevent pupil duplication or drift, "
    "face warping, flicker, or extra limbs during movement. Put individual gestures in the scene prompt.\n\n"
    "Scene text:\n"
    "- Each scene_text must be one contiguous, verbatim slice of spoken narration from Full script, starting "
    "where the previous scene ended (apart from whitespace between scenes). Follow the specified script format. "
    "In Narration, keep all text including line-leading labels, headings and colons. "
    "In Dialogue, omit only clear leading speaker labels such as 'Sana:' from 'Sana: Hi, Ayesha!'. "
    "Keep spoken names, ordinary headings, inline colons, and ambiguous labels. Prefer a scene boundary at a change of speaker. "
    "Identify who speaks and who listens in image and animation prompts; do not imply that listeners speak. The scenes "
    "must account for every character of narration from the first line through the last. "
    "Keep exact spelling, capitalization, numbers, quotes, punctuation, and internal spaces "
    "and line breaks. Do not paraphrase, correct, omit, repeat, or rearrange any text. "
    "Copy short standalone lines too. Before returning, compare all scene_text values "
    "against the spoken text in Full script in order and fix every mismatch.\n"
    "- Never break inside a sentence. A sentence ends at a period, exclamation mark, "
    "or question mark.\n"
    "- A short sentence may join the next complete sentence. A long sentence stays "
    "whole even when it passes the density target.\n"
    "- Scene density is a target for how often to start a new scene, not permission "
    "to cut a sentence.\n"
    "- The density band is the default pace. If the style description names its own "
    "opening length and a later length, use those soft targets instead. Keep about "
    "the first 10 to 15 scenes near the shorter range it names, then move toward "
    "the longer range it names. A long sentence still stays whole.\n"
    "- Never add narration from the style description. An outro or call to action "
    "appears in scene_text only if it is already in Full script.\n\n"
    "Who is in the picture:\n"
    "- Use a listed character only when this sentence needs them to explain, react, "
    "narrate, or be the subject. Do not put the same character in every scene unless "
    "their description or the style description says they appear throughout.\n"
    "- For every listed character visibly depicted in a scene's image prompt, return its exact sheet name in involved_character_names. "
    "The renderer only gets images from these links. Leave it empty only if no listed character is depicted.\n"
    "- Populate involved_object_names and involved_location_names with exact names from the supplied visual sheets, only where used. "
    "Multiple locations are allowed if the scene actually changes location. Preserve the same location and landmarks when "
    "only the camera moves. Folder context is creative direction, never narration.\n"
    "- If a character description is a roster of several named people, those labels are "
    "the only identities on that sheet. Use the exact label in the prompt to choose the "
    "right person and their listed look. Do not swap outfits, merge two people, or invent "
    "another name. Do not tell the image to print that name unless this scene_text or the "
    "style description requires that visible writing.\n"
    "- If the script names people who are not in the character list, choose one age, "
    "face, hair, and outfit the first time they appear and repeat that same "
    "description in every later scene about them. Do not add those names to "
    "involved_character_names.\n\n"
    "Each picture:\n"
    "- One main subject taken from that sentence. When the sentence changes, change "
    "the place, the cast, or the subject.\n"
    "- scene_image_prompt is 4 or 5 concrete sentences: subject, action, place, "
    "framing, and any visible writing. No art-style restatement.\n"
    "- scene_animation_prompt is 2 to 4 sentences of motion for this shot only. The video model sees "
    "only the scene image and this prompt, not the character sheet. Tie each person's motion to distinct "
    "visible cues from the image prompt (clothes, hair, prop, or starting position), never to a name alone. "
    "This applies even when all the people come from one sheet.\n"
    "- Any date, weekday, year, number, name, or label drawn in the image is copied "
    "from this scene_text. If the year is not in the sentence, do not draw a year. "
    "If a fact is unclear, draw no writing. Do not invent a calendar, certificate, "
    "chart, ticker, or document the sentence is not about. When a chart or number "
    "belongs, it fills the frame and its labels match the sentence.\n"
    "- No subtitles, captions, or watermarks unless the style description asks for "
    "them. Do not put a logo in the reusable style prefix. If the style description "
    "or the image style prompt asks for an organization's logo when that "
    "organization is named, draw that logo only in a scene whose scene_text names "
    "it. Do not invent a logo for a name that sentence does not contain."
)


def format_style_brief(project: dict) -> str:
    return (
        f"Style template name: {project.get('snapshot_styletemplate_name')}\n"
        f"Image style prompt: {project.get('snapshot_styletemplate_image_prompt')}\n"
        f"Animation style prompt: {project.get('snapshot_styletemplate_animation_prompt')}\n"
        "YouTube title/description/tags prompt: "
        f"{project.get('snapshot_styletemplate_youtube_title_description_tags_prompt') or ''}\n"
        f"YouTube thumbnail prompt: {project.get('snapshot_styletemplate_youtube_thumbnail_image_prompt') or ''}\n"
        f"Style description: {project.get('snapshot_styletemplate_description')}\n"
        f"Scene density: {project.get('snapshot_styletemplate_scene_density')} "
        "(small = ~1-10 words of narration per scene, medium = ~10-15, high = ~15-25). "
        "If the style description names its own opening range and a later range, follow "
        "those soft targets instead of this band. Never cut inside a sentence "
        "to hit the word target.\n"
        f"Image aspect ratio: {project.get('snapshot_styletemplate_image_aspect_ratio')}\n"
        f"Video aspect ratio: {project.get('snapshot_styletemplate_video_aspect_ratio')}"
    )


def _reference_name(value: str) -> str:
    return " ".join(unicodedata.normalize("NFKC", value).strip().strip('\"“”').casefold().split())


def format_characters(characters: list[dict]) -> str:
    if not characters:
        return "None available."
    return "\n".join(f"- {c['snapshot_name']}: {c['snapshot_description']}" for c in characters)


def _with_style_prefix(prefix: str, scene_prompt: str) -> str:
    prefix, scene_prompt = prefix.strip(), scene_prompt.strip()
    if not prefix or not scene_prompt:
        return prefix or scene_prompt
    separator = " " if prefix.endswith((".", "!", "?")) else ". "
    return f"{prefix}{separator}{scene_prompt}"


async def persist_scene_split(
    project: dict, characters: list[dict], draft: SceneSplitDraft, *, script_format: SceneScriptFormat = "narration",
    narration_confirmation: str | None = None, visual_sheets: list[dict] | None = None,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], SceneNarrationCheck]:
    """Validate and replace the project scene batch. Never edit the saved script."""
    if narration_confirmation is not None and not hmac.compare_digest(
        narration_confirmation.encode(), _review_fingerprint(project, characters, draft, script_format).encode(),
    ):
        raise SceneSplitStale("The project, current scenes, or breakdown changed after review. Review the breakdown again before replacing scenes.")

    source = project.get("script") or ""
    labels = _speaker_names(source, characters) if script_format == "dialogue" else set()
    script = _strip_speaker_labels(source, labels) if labels else source
    scenes = draft.scenes
    narration_check: SceneNarrationCheck = "matched" if script == source else "speaker_labels_omitted"
    try:
        # Test the actual draft first: a spoken name at the start of a scene might not be a label.
        validate_scene_narration(script, scenes)
    except SceneSplitInvalid:
        raise
    except SceneNarrationMismatch as original:
        if labels:
            stripped = [scene.model_copy(update={"scene_text": _strip_speaker_labels(scene.scene_text, labels)}) for scene in scenes]
            if any(not scene.scene_text.strip() for scene in stripped):
                raise SceneSplitInvalid("Every scene must contain spoken text, not just a speaker label.")
            try:
                validate_scene_narration(script, stripped)
            except SceneNarrationMismatch:
                if narration_confirmation is None:
                    raise original from None
                narration_check = "approved_mismatch"
            else:
                # Strip draft prefixes only when doing so yields the exact spoken text.
                scenes = stripped
        elif narration_confirmation is None:
            raise
        else:
            narration_check = "approved_mismatch"

    # Regenerating replaces the previous batch outright — clean up its Cloudinary
    # assets first so re-splitting doesn't leave orphaned scene images/animations.
    # A re-split can come from an edited script or just a different roll of the
    # dice from the same script, so every existing scene image/animation is now
    # stale — there's no reliable way to match old scenes to new ones and decide
    # which assets are still "the same", so all of them go.
    old_scenes = cast(list[dict[str, str | None]], (
        supabase.table("scenes")
        .select("generated_image_url, generated_animation_url")
        .eq("project_id", project["id"])
        .execute()
    ).data)
    for old in old_scenes:
        await delete_media(old.get("generated_image_url"), resource_type="image")
        await delete_media(old.get("generated_animation_url"), resource_type="video")
    supabase.table("scenes").delete().eq("project_id", project["id"]).execute()

    # The thumbnail was generated from the previous batch's thumbnail_prompt (see
    # projects.thumbnail_prompt / imagegeneration.py's generate_thumbnail), which
    # this call is about to overwrite — the image itself is now just as stale as
    # the scene assets above, so it's discarded the same way rather than left
    # dangling in Cloudinary and displayed as if it still matched.
    old_thumbnail_url = project.get("thumbnail_image_url")
    if old_thumbnail_url:
        await delete_media(old_thumbnail_url, resource_type="image")

    character_by_name = {_reference_name(c["snapshot_name"]): c["id"] for c in characters}

    scene_rows = [
        {
            "project_id": project["id"],
            "scene_number": i,
            "scene_text": scene_draft.scene_text.strip(),
            "scene_image_prompt": _with_style_prefix(draft.compact_image_prompt, scene_draft.scene_image_prompt),
            "scene_animation_prompt": _with_style_prefix(draft.compact_animation_prompt, scene_draft.scene_animation_prompt),
        }
        # Scene numbers are re-sequenced 1..N here regardless of what the draft
        # contained, so the (project_id, scene_number) unique constraint can't fail.
        for i, scene_draft in enumerate(scenes, start=1)
    ]
    inserted_scenes = cast(list[dict[str, Any]], supabase.table("scenes").insert(scene_rows).execute().data)

    inserted_scenes.sort(key=lambda row: row["scene_number"])
    saved_drafts = [(scenes[row["scene_number"] - 1], row) for row in inserted_scenes]
    scene_characters_rows: list[dict[str, Any]] = []
    for scene_draft, inserted in saved_drafts:
        ids = {character_by_name[name] for raw in scene_draft.involved_character_names
               if (name := _reference_name(raw)) in character_by_name}
        scene_characters_rows.extend({"scene_id": inserted["id"], "project_character_id": cid} for cid in sorted(ids))
    if scene_characters_rows:
        supabase.table("scene_characters").insert(scene_characters_rows).execute()

    by_name = {(sheet["kind"], _reference_name(sheet["name"])): sheet["id"] for sheet in visual_sheets or []}
    visual_links = []
    for scene_draft, inserted in saved_drafts:
        matches = {
            by_name[key] for kind, names in (("object", scene_draft.involved_object_names), ("location", scene_draft.involved_location_names))
            for name in names if (key := (kind, _reference_name(name))) in by_name
        }
        visual_links.extend({"project_id": project["id"], "scene_id": inserted["id"], "sheet_id": key} for key in sorted(matches))
    if visual_links:
        supabase.table("scene_visual_sheets").insert(visual_links).execute()

    supabase.table("projects").update(
        {
            "title_of_video": draft.metadata.title,
            "description_of_video": draft.metadata.description,
            "tags_of_video": draft.metadata.tags,
            "thumbnail_prompt": draft.metadata.thumbnail_prompt,
            # Cleared alongside the deleted asset above — a stale thumbnail_image_url
            # would otherwise keep pointing at an image that no longer exists.
            "thumbnail_image_url": None,
            "thumbnail_generation_token": None,
        }
    ).eq("id", project["id"]).execute()

    return inserted_scenes, scene_characters_rows, narration_check
