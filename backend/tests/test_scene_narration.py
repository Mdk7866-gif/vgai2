import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

from fastapi import HTTPException

from app.routes.project import freescripttoscenesplitter as manual
from app.routes.project import paidscripttoscenesplitter as automatic
from app.routes.project import scenesplitcommon as common
from app.schemas.scene import GenerateScenesAutomaticRequest, GenerateScenesManualRequest


LINES = (
    'The guide said, “We’ll stop here.”',
    'Move the marker over just a little.',
    'The next sign read “$130.78.”',
    'Then we left.',
)
SCRIPT = f"{LINES[0]}  {LINES[1]}\n\n{LINES[2]} {LINES[3]}"


def make_draft(lines: tuple[str, ...]) -> common.SceneSplitDraft:
    return common.SceneSplitDraft(
        scenes=[common.SceneDraft(scene_number=i, scene_text=line, scene_image_prompt="Frame", scene_animation_prompt="Pan")
                for i, line in enumerate(lines, 1)],
        metadata=common.VideoMetadataDraft(title="Title", description="Description", tags="tags", thumbnail_prompt="Cover"),
        compact_image_prompt="Ink", compact_animation_prompt="Slow",
    )


class SceneNarrationTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.project = {"id": "project", "name": "Project", "script": SCRIPT, "llm_model_id": "base",
                        "snapshot_styletemplate_name": "Ink", "thumbnail_image_url": "fixture-thumbnail"}
        self.user = SimpleNamespace(id="owner")
        self.storage = self.enterContext(patch.object(common, "supabase"))
        self.remove_asset = self.enterContext(patch.object(common, "delete_media", new_callable=AsyncMock))
        self.character_db = Mock()
        self.character_db.table.return_value.select.return_value.eq.return_value.execute.return_value.data = []
        self.enterContext(patch.object(manual, "supabase", self.character_db))
        self.enterContext(patch.object(automatic, "supabase", self.character_db))
        self.enterContext(patch.object(manual, "_get_owned_project", return_value=self.project))
        self.get_automatic_project = self.enterContext(patch.object(automatic, "_get_owned_project", return_value=self.project))
        self.reserve = self.enterContext(patch.object(automatic, "reserve_project_credits", return_value=8))
        self.refund = self.enterContext(patch.object(automatic, "refund_project_credits", return_value=9))

    async def test_manual_rejects_json_with_missing_short_scene_before_cleanup(self):
        draft = make_draft((LINES[0], LINES[2], LINES[3]))
        payload = GenerateScenesManualRequest(project_id="project", raw_response=f"```json\n{draft.model_dump_json()}\n```")
        with self.assertRaises(HTTPException) as error:
            await manual.generate_scenes_manual(payload, self.user)
        self.assertEqual(error.exception.status_code, 422)
        self.assertIn("Scene 2", error.exception.detail)
        self.assertIn(LINES[1], error.exception.detail)
        self.storage.table.assert_not_called()
        self.remove_asset.assert_not_awaited()

    async def test_automatic_rejects_missing_tail_and_refunds_without_cleanup(self):
        with patch.object(automatic, "_build_scene_split_draft", return_value=make_draft(LINES[:-1])):
            with self.assertRaises(HTTPException) as error:
                await automatic.generate_scenes_automatic(GenerateScenesAutomaticRequest(project_id="project"), self.user)
        self.assertEqual(error.exception.status_code, 502)
        self.assertIn(LINES[-1], error.exception.detail)
        cost = common.automatic_scene_split_cost(len(SCRIPT.split()), "base")
        self.reserve.assert_called_once()
        self.refund.assert_called_once_with("owner", "project", "Project", "llm", cost)
        self.storage.table.assert_not_called()
        self.remove_asset.assert_not_awaited()

    async def test_automatic_refunds_if_script_changed_while_ai_worked(self):
        self.get_automatic_project.side_effect = [self.project, {**self.project, "script": "A newer script."}]
        with patch.object(automatic, "_build_scene_split_draft", return_value=make_draft(LINES)):
            with self.assertRaises(HTTPException) as error:
                await automatic.generate_scenes_automatic(GenerateScenesAutomaticRequest(project_id="project"), self.user)
        self.assertEqual(error.exception.status_code, 409)
        self.refund.assert_called_once()
        self.storage.table.assert_not_called()
        self.remove_asset.assert_not_awaited()

    async def test_persistence_stores_exact_source_slices_with_internal_line_breaks(self):
        expected = (LINES[0], f"{LINES[1]}\n\n{LINES[2]}", LINES[3])
        table = self.storage.table.return_value
        table.select.return_value.eq.return_value.execute.return_value.data = []
        table.insert.return_value.execute.return_value.data = []
        draft = make_draft(("  " + expected[0], expected[1], expected[2] + "\n"))
        await common.persist_scene_split(self.project, [], draft)
        rows = table.insert.call_args.args[0]
        self.assertEqual(tuple(row["scene_text"] for row in rows), expected)
        self.assertEqual([row["scene_number"] for row in rows], [1, 2, 3])
        self.remove_asset.assert_awaited_once_with("fixture-thumbnail", resource_type="image")

    async def test_multiline_style_prefixes_are_preserved_on_every_scene(self):
        table = self.storage.table.return_value
        table.select.return_value.eq.return_value.execute.return_value.data = []
        table.insert.return_value.execute.return_value.data = []
        draft = make_draft(LINES)
        draft.compact_image_prompt = "Flat sitcom cartoon.\nOne pupil dot per visible open eye."
        draft.compact_animation_prompt = "Locked camera.\nPreserve the first frame's eye design"
        await common.persist_scene_split(self.project, [], draft)
        for row in table.insert.call_args.args[0]:
            self.assertEqual(row["scene_image_prompt"], draft.compact_image_prompt + " Frame")
            self.assertEqual(row["scene_animation_prompt"], draft.compact_animation_prompt + ". Pan")

    async def test_bad_splits_cannot_reach_storage(self):
        for invalid in (
            (), (" \t", *LINES), (LINES[1], LINES[0], *LINES[2:]), (LINES[0], *LINES),
            (*LINES, "Remember to subscribe."), (LINES[0].replace("’", "'"), *LINES[1:]),
            (LINES[0], f"{LINES[1]} {LINES[2]}", LINES[3]), (LINES[0][:2], LINES[0][2:], *LINES[1:]),
        ):
            with self.subTest(invalid=invalid), self.assertRaises(common.SceneNarrationMismatch):
                await common.persist_scene_split(self.project, [], make_draft(invalid))
        self.storage.table.assert_not_called()
        self.remove_asset.assert_not_awaited()
