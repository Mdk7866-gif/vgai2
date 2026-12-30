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

    def test_scene_split_pricing_doubles_rounded_costs_in_all_modes(self):
        for words, expected in ((0, (0, 0, 0)), (1, (2, 2, 6)), (100, (2, 2, 6)),
                                (101, (2, 4, 12)), (200, (2, 4, 12)), (201, (4, 6, 18))):
            with self.subTest(words=words):
                actual = (common.manual_scene_split_cost(words), common.automatic_scene_split_cost(words, "base"),
                          common.automatic_scene_split_cost(words, "pro"))
                self.assertEqual(actual, expected)
                if words:
                    _, manual_cost = manual._validate_manual_preconditions({**self.project, "script": "word " * words})
                    self.assertEqual(manual_cost, expected[0])

    async def test_split_links_named_references_to_the_saved_scene_number(self):
        draft = make_draft(LINES)
        draft.scenes[0].involved_character_names = ["“Mara”", " MARA ", "Unknown"]
        draft.scenes[1].involved_object_names = ["Brass   key", "brass key"]
        draft.scenes[3].involved_location_names = ["FRONT GATE"]
        tables = {name: Mock() for name in ("scenes", "scene_characters", "scene_visual_sheets", "projects")}
        self.storage.table.side_effect = tables.__getitem__
        tables["scenes"].select.return_value.eq.return_value.execute.return_value.data = []
        tables["scenes"].insert.return_value.execute.return_value.data = [{"scene_number": i, "id": f"s{i}"} for i in (4, 2, 1, 3)]
        scenes, _, _ = await common.persist_scene_split(self.project, [{"id": "cast", "snapshot_name": "Mara"}], draft, visual_sheets=[
            {"kind": "object", "id": "key", "name": "Brass Key"}, {"kind": "location", "id": "gate", "name": "Front Gate"},
        ])
        self.assertEqual([row["id"] for row in scenes], ["s1", "s2", "s3", "s4"])
        tables["scene_characters"].insert.assert_called_once_with([{"scene_id": "s1", "project_character_id": "cast"}])
        tables["scene_visual_sheets"].insert.assert_called_once_with([
            {"project_id": "project", "scene_id": "s2", "sheet_id": "key"}, {"project_id": "project", "scene_id": "s4", "sheet_id": "gate"},
        ])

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

    async def test_automatic_review_reuses_the_paid_draft_without_a_second_call(self):
        table = self.storage.table.return_value
        table.select.return_value.eq.return_value.execute.return_value.data = []
        table.insert.return_value.execute.return_value.data = []
        with (
            patch.object(automatic, "_build_scene_split_draft", return_value=make_draft(LINES[:-1])) as build,
            patch.object(manual, "get_balance", return_value=8),
            patch.object(manual, "unlock") as manual_charge,
        ):
            review = await automatic.generate_scenes_automatic(
                GenerateScenesAutomaticRequest(project_id="project", review_narration_mismatch=True), self.user,
            )
            self.assertEqual(review.status, "review_required")
            self.assertIn(LINES[-1], review.message)
            table.delete.assert_not_called()
            table.update.assert_not_called()
            self.remove_asset.assert_not_awaited()
            saved = await manual.generate_scenes_manual(GenerateScenesManualRequest(
                project_id="project", raw_response=review.raw_response,
                narration_confirmation=review.narration_confirmation,
            ), self.user)
        self.assertEqual(saved.narration_check, "approved_mismatch")
        build.assert_called_once()
        self.reserve.assert_called_once()
        self.refund.assert_not_called()
        manual_charge.assert_not_called()
        table.delete.assert_called_once()
        self.assertEqual([row["scene_text"] for row in table.insert.call_args.args[0]], list(LINES[:-1]))
        self.assertNotIn("script", table.update.call_args.args[0])

    async def test_review_rejects_a_stale_script_changed_media_or_different_draft(self):
        table = self.storage.table.return_value
        current = table.select.return_value.eq.return_value.execute.return_value
        current.data = [{"id": "old", "generated_image_url": "old-image"}]
        draft = make_draft((LINES[0].replace("’", "'"), *LINES[1:]))
        with patch.object(manual, "get_balance", return_value=10):
            review = await manual.generate_scenes_manual(GenerateScenesManualRequest(
                project_id="project", raw_response=draft.model_dump_json(), review_narration_mismatch=True,
            ), self.user)
        self.assertEqual(review.status, "review_required")
        self.assertIn("Saved script:", review.message)
        self.assertIn("Breakdown:", review.message)
        altered_draft = make_draft(LINES[:-1]).model_dump_json()
        original_script = self.project["script"]
        for case in ("script", "media", "draft", "project", "format"):
            with self.subTest(case=case):
                self.project["script"] = "A changed script." if case == "script" else original_script
                self.project["id"] = "another-project" if case == "project" else "project"
                current.data[0]["generated_image_url"] = "new" if case == "media" else "old-image"
                with self.assertRaises(HTTPException) as caught:
                    await manual.generate_scenes_manual(GenerateScenesManualRequest(
                        project_id=self.project["id"],
                        raw_response=altered_draft if case == "draft" else review.raw_response,
                        narration_confirmation=review.narration_confirmation,
                        script_format="dialogue" if case == "format" else "narration",
                    ), self.user)
                self.assertEqual(caught.exception.status_code, 409)
        table.delete.assert_not_called()
        table.update.assert_not_called()
        self.remove_asset.assert_not_awaited()

    async def test_invalid_manual_payload_cannot_be_reviewed(self):
        for raw in ('{"scenes":', '{"scenes": []}', make_draft(()).model_dump_json(), make_draft((" ",)).model_dump_json()):
            with self.subTest(raw=raw), self.assertRaises(HTTPException) as caught:
                await manual.generate_scenes_manual(GenerateScenesManualRequest(
                    project_id="project", raw_response=raw, review_narration_mismatch=True,
                ), self.user)
            self.assertEqual(caught.exception.status_code, 422)
        self.storage.table.assert_not_called()
        self.remove_asset.assert_not_awaited()

    async def test_dialogue_preserves_spoken_names_and_headings_and_keeps_the_original_script(self):
        labeled = (
            "Sana: Ayesha, tu aaj itni chup kyun hai? Kya hua?",
            "Ayesha: Sana, yaad hai: woh din?",
            "Sana: Haan, Ayesha.",
            "Ayesha: Accha.",
            "Offer: Buy one, get one.",
            "Narrator: Order today.",
        )
        spoken = (
            "Ayesha, tu aaj itni chup kyun hai? Kya hua?", "Sana, yaad hai: woh din?",
            "Haan, Ayesha.", "Accha.", "Offer: Buy one, get one.", "Order today.",
        )
        self.project["script"] = "\r\n".join(labeled)
        table = self.storage.table.return_value
        table.select.return_value.eq.return_value.execute.return_value.data = []
        table.insert.return_value.execute.return_value.data = []
        for lines in (labeled, spoken):
            with self.subTest(lines=lines):
                _, _, narration_check = await common.persist_scene_split(
                    self.project, [], make_draft(lines), script_format="dialogue",
                )
                self.assertEqual(narration_check, "speaker_labels_omitted")
                self.assertEqual(tuple(row["scene_text"] for row in table.insert.call_args.args[0]), spoken)
                self.assertNotIn("script", table.update.call_args.args[0])
        self.assertEqual(self.project["script"], "\r\n".join(labeled))

    async def test_attached_speaker_used_once_and_inline_colon_are_distinct(self):
        self.project["script"] = "Sana: Offer ends at 9:30. Tell Sana: leave now."
        table = self.storage.table.return_value
        table.select.return_value.eq.return_value.execute.return_value.data = []
        table.insert.return_value.execute.return_value.data = []
        await common.persist_scene_split(self.project, [{"id": "sana", "snapshot_name": "Sana"}],
                                         make_draft(("Offer ends at 9:30.", "Tell Sana: leave now.")),
                                         script_format="dialogue")
        self.assertEqual(table.insert.call_args.args[0][1]["scene_text"], "Tell Sana: leave now.")

    async def test_narration_requires_review_if_the_model_drops_repeated_finance_headings(self):
        self.project["script"] = "Interest Rate: Keep it at 4.5%.\nInterest Rate: Compare it each month."
        draft = make_draft(("Keep it at 4.5%.", "Compare it each month."))
        table = self.storage.table.return_value
        table.select.return_value.eq.return_value.execute.return_value.data = []
        with patch.object(manual, "get_balance", return_value=10):
            review = await manual.generate_scenes_manual(GenerateScenesManualRequest(
                project_id="project", raw_response=draft.model_dump_json(), review_narration_mismatch=True,
            ), self.user)
        self.assertEqual(review.status, "review_required")
        self.assertIn("Interest Rate:", review.message)
        table.delete.assert_not_called()
        self.remove_asset.assert_not_awaited()

    async def test_dialogue_review_still_flags_changed_words_and_saves_the_reviewed_text(self):
        self.project["script"] = "Sana: Ayesha, I saw three deer.\nSana: We went home."
        draft = make_draft(("Ayesha, I saw two deer.", "We went home."))
        table = self.storage.table.return_value
        table.select.return_value.eq.return_value.execute.return_value.data = []
        table.insert.return_value.execute.return_value.data = []
        with patch.object(manual, "get_balance", return_value=10):
            review = await manual.generate_scenes_manual(GenerateScenesManualRequest(
                project_id="project", raw_response=draft.model_dump_json(), review_narration_mismatch=True, script_format="dialogue",
            ), self.user)
            self.assertEqual(review.status, "review_required")
            self.assertIn("Saved script:", review.message)
            self.assertIn("Breakdown:", review.message)
            table.delete.assert_not_called()
            self.remove_asset.assert_not_awaited()
            saved = await manual.generate_scenes_manual(GenerateScenesManualRequest(
                project_id="project", raw_response=review.raw_response, script_format="dialogue",
                narration_confirmation=review.narration_confirmation,
            ), self.user)
        self.assertEqual(saved.narration_check, "approved_mismatch")
        self.assertEqual(table.insert.call_args.args[0][0]["scene_text"], "Ayesha, I saw two deer.")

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
