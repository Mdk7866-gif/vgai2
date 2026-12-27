import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch
from uuid import uuid4

from fastapi import HTTPException
from postgrest.exceptions import APIError

from app.routes import visual_sheets
from app.routes.project import folders, manual_access, video_references


class VideoReferenceContractTests(unittest.IsolatedAsyncioTestCase):
    async def test_failed_contact_sheet_attempt_refunds_before_saving(self):
        image = AsyncMock(side_effect=RuntimeError("provider fixture"))
        client = Mock()
        client.with_options.return_value.images.generate = image
        user = SimpleNamespace(id=str(uuid4()))
        with (
            patch.object(visual_sheets, "openai_client", client),
            patch.object(visual_sheets, "reserve_misc_credits", return_value=12) as reserve,
            patch.object(visual_sheets, "refund_misc_credits") as refund,
            self.assertRaises(HTTPException) as caught,
        ):
            await visual_sheets.generate_sheet("location", visual_sheets.Generate(name="Front gate", description="A black gate"), user)
        self.assertEqual(caught.exception.status_code, 502)
        reserve.assert_called_once_with(user.id, 5, "generating a location contact sheet")
        refund.assert_called_once_with(user.id, 5)
        self.assertIn("2×2", image.await_args.kwargs["prompt"])

    def test_manual_unlock_uses_deterministic_saved_input_key(self):
        with patch.object(manual_access, "supabase") as db:
            db.rpc.return_value.execute.return_value.data = {"credits_spent": 0, "credits_remaining": 0}
            for content in ("same saved input", "same saved input", "changed input"):
                self.assertEqual(manual_access.unlock("owner", "video", "llm", content, 1)["credits_spent"], 0)
            keys = [call.args[1]["p_key"] for call in db.rpc.call_args_list]
            self.assertEqual(keys[0], keys[1])
            self.assertNotEqual(keys[0], keys[2])
            db.rpc.return_value.execute.side_effect = APIError({"message": "INSUFFICIENT_CREDITS"})
            with self.assertRaises(HTTPException) as caught:
                manual_access.unlock("owner", "video", "llm", "changed input", 1)
            self.assertEqual(caught.exception.status_code, 402)

    def test_bundle_cannot_update_unselected_sheet(self):
        folder_id = uuid4()
        with (
            patch.object(folders, "owned_folder", return_value={"id": str(folder_id)}),
            patch.object(folders, "folder_library", return_value=([], [])),
            patch.object(folders, "folder_visual_sheets", return_value=[]),
            patch.object(folders, "supabase") as db,
            self.assertRaises(HTTPException) as caught,
        ):
            folders.apply_bundle(folder_id, folders.FolderBundle(
                format="vgai2-folder-context", version=1, context="Updated",
                objects=[folders.TextOverride(id=uuid4(), name="Bottle", description="Blue glass")],
            ), SimpleNamespace(id=str(uuid4())))
        self.assertEqual(caught.exception.status_code, 422)
        db.table.assert_not_called()

    def test_delete_nonempty_folder_without_destination_preserves_videos(self):
        folder = uuid4()
        owner = SimpleNamespace(id=str(uuid4()))
        with (
            patch.object(folders, "owned_folder") as owned,
            patch.object(folders, "supabase") as db,
            self.assertRaises(HTTPException) as caught,
        ):
            db.table.return_value.delete.return_value.eq.return_value.eq.return_value.execute.side_effect = APIError({
                "message": "Still referenced", "code": "23503",
            })
            folders.delete_folder(folder, user=owner)
        self.assertEqual(caught.exception.status_code, 409)
        self.assertEqual(caught.exception.detail["code"], "FOLDER_NOT_EMPTY")
        owned.assert_called_once_with(str(folder), owner.id)
        db.table.assert_called_once_with("video_folders")

    def test_folder_move_scopes_both_folders_and_updates_only_membership(self):
        source, destination = uuid4(), uuid4()
        owner = SimpleNamespace(id=str(uuid4()))
        with patch.object(folders, "owned_folder") as owned, patch.object(folders, "supabase") as db:
            rejected = HTTPException(404, "Folder not found")
            owned.side_effect = [{}, rejected]
            with self.assertRaises(HTTPException):
                folders.delete_folder(source, destination, user=owner)
            db.table.assert_not_called()
            owned.reset_mock(side_effect=True)
            folders.delete_folder(source, destination, user=owner)
        self.assertEqual([call.args for call in owned.call_args_list], [(str(source), owner.id), (str(destination), owner.id)])
        table = db.table.return_value
        self.assertEqual(table.update.call_args.args[0], {"folder_id": str(destination)})
        table.update.return_value.eq.assert_called_once_with("folder_id", str(source))
        table.update.return_value.eq.return_value.eq.assert_called_once_with("user_id", owner.id)
        table.delete.return_value.eq.assert_called_once_with("id", str(source))
        self.assertEqual([call.args[0] for call in db.table.call_args_list], ["projects", "video_folders"])

    def test_multi_location_references_keep_distinct_views(self):
        prompt, urls = video_references.visual_prompt("Frame the gate", ["character"], [
            {"kind": "object", "name": "Bag", "description": "Red canvas", "image_urls": ["front"]},
            {"kind": "location", "name": "Gate exterior", "description": "Black metal", "image_urls": ["wide", "reverse"]},
            {"kind": "location", "name": "Gate interior", "description": "Brick courtyard", "image_urls": []},
        ])
        self.assertEqual(urls, ["character", "front", "wide", "reverse"])
        self.assertIn("Gate exterior (reference images: 3, 4)", prompt)
        self.assertIn("Gate interior (reference images: none)", prompt)
        self.assertIn("An angle change is not a location change", prompt)
