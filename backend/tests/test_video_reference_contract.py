import json
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch
from uuid import uuid4

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from postgrest.exceptions import APIError

from app.routes import visual_sheets
from app.routes.project import folders, manual_access, projectcrud, video_references
from app.schemas.project import ProjectCreate


class VideoGalleryTests(unittest.TestCase):
    def setUp(self):
        self.project, self.sheet = str(uuid4()), str(uuid4())
        self.storage = f"owner/{self.project}/visual_sheets"
        self.path = f"/video-references/{self.project}/items/{self.sheet}/gallery"
        self.kept = f"https://example.test/{self.storage}/kept.png"
        self.removed = f"https://example.test/{self.storage}/removed.png"
        self.shared = "https://example.test/other/gallery.png"
        self.new = [f"https://example.test/{self.storage}/new-{i}.png" for i in range(2)]
        self.old = {"kind": "location", "image_urls": [self.removed, self.kept, self.shared], "updated_at": "current"}
        self.fields = {"name": "Gate", "description": "Brick wall"}
        app = FastAPI()
        app.include_router(video_references.router)
        app.dependency_overrides[video_references.get_current_user] = lambda: SimpleNamespace(id="owner")
        self.client = self.enterContext(TestClient(app))
        db = self.enterContext(patch.object(video_references, "supabase"))
        self.lookup = db.table.return_value.select.return_value
        self.lookup.eq.return_value.eq.return_value.execute.return_value.data = [self.old]
        self.owned = self.enterContext(patch.object(video_references, "_get_owned_project", return_value={"id": self.project}))
        self.upload = self.enterContext(patch.object(video_references, "upload_image_bytes", side_effect=self.new))
        self.write = self.enterContext(patch.object(video_references, "_write_reference", return_value={**self.fields, "image_urls": [self.kept, *self.new]}))
        self.delete = self.enterContext(patch.object(video_references, "delete_media", new_callable=AsyncMock))
        self.enterContext(patch.object(video_references, "_trusted_media", return_value=True))

    def save_gallery(self, *, keep=(1,), version="current", uploads=2):
        return self.client.put(self.path, data={"payload": json.dumps(self.fields), "version": version, "keep": [str(i) for i in keep]},
                               files=[("images", (f"{i}.png", b"\x89PNG\r\n\x1a\nfixture", "image/png")) for i in range(uploads)])

    def test_replaces_and_appends_images_without_changing_the_sheet_id_or_shared_media(self):
        response = self.save_gallery()
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["image_urls"], [self.kept, *self.new])
        self.owned.assert_called_once_with(self.project, "owner")
        self.lookup.eq.assert_called_once_with("project_id", self.project)
        self.lookup.eq.return_value.eq.assert_called_once_with("id", self.sheet)
        self.write.assert_called_once_with(self.project, self.sheet, {**self.fields, "image_urls": [self.kept, *self.new]}, "current")
        self.delete.assert_awaited_once_with(self.removed)

    def test_stale_or_oversized_edits_do_not_upload_or_delete(self):
        self.assertEqual(self.save_gallery(version="stale").status_code, 409)
        self.assertEqual(self.save_gallery(keep=(0, 1)).status_code, 422)
        self.upload.assert_not_called()
        self.write.assert_not_called()
        self.delete.assert_not_awaited()

    def test_write_conflict_cleans_new_uploads_only(self):
        self.write.side_effect = HTTPException(409, "Conflict")
        self.assertEqual(self.save_gallery().status_code, 409)
        self.assertEqual([call.args[0] for call in self.delete.await_args_list], self.new)


class VideoReferenceContractTests(unittest.IsolatedAsyncioTestCase):
    async def test_object_and_location_contacts_request_exact_landscape_canvas(self):
        image = AsyncMock(return_value=SimpleNamespace(data=[SimpleNamespace(b64_json="aW1hZ2U=")]))
        client = Mock()
        client.with_options.return_value.images.generate = image
        user = SimpleNamespace(id=str(uuid4()))
        with patch.object(visual_sheets, "openai_client", client), patch.object(visual_sheets, "reserve_misc_credits", return_value=12):
            for kind in ("object", "location"):
                with self.subTest(kind=kind):
                    result = await visual_sheets.generate_sheet(kind, visual_sheets.Generate(name="Reference", description="A visual reference"), user)
                    self.assertEqual(result["credits_remaining"], 12)
                    self.assertEqual(image.await_args.kwargs["size"], "1792x1008")
                    self.assertIn("16:9 landscape canvas", image.await_args.kwargs["prompt"])
                    self.assertIn("2×2", image.await_args.kwargs["prompt"])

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

    async def test_video_import_checks_that_the_asset_belongs_to_the_parent_folder(self):
        video, asset, folder = str(uuid4()), str(uuid4()), str(uuid4())
        user = SimpleNamespace(id=str(uuid4()))
        with (patch.object(video_references, "_get_owned_project", return_value={"id": video, "folder_id": folder}),
              patch.object(video_references, "asset_row", side_effect=HTTPException(404, "Not in folder")) as read,
              patch.object(video_references, "copy_image_from_url") as copy, self.assertRaises(HTTPException)):
            await video_references.import_video_reference(video, asset, user)
        read.assert_called_once_with(folder, user.id, asset)
        copy.assert_not_called()

    async def test_delete_refuses_to_discard_videos_and_assets_without_confirmation(self):
        folder = uuid4()
        owner = SimpleNamespace(id=str(uuid4()))
        with patch.object(folders, "supabase") as db, patch.object(folders, "cleanup_images") as cleanup:
            for code in ("FOLDER_NOT_EMPTY", "FOLDER_HAS_ASSETS"):
                db.rpc.return_value.execute.side_effect = APIError({"message": code, "code": "P0001"})
                with self.assertRaises(HTTPException) as caught:
                    await folders.delete_folder(folder, user=owner)
                self.assertEqual(caught.exception.status_code, 409)
                self.assertEqual(caught.exception.detail["code"], code)
            cleanup.assert_not_called()

    async def test_folder_delete_passes_owner_destination_and_consent_to_atomic_rpc(self):
        source, dest = uuid4(), uuid4()
        owner = SimpleNamespace(id=str(uuid4()))
        with patch.object(folders, "supabase") as db, patch.object(folders, "cleanup_images") as cleanup:
            db.rpc.return_value.execute.return_value.data = ["image"]
            await folders.delete_folder(source, dest, True, owner)
        db.rpc.assert_called_once_with("delete_project_folder", {"p_owner": owner.id, "p_folder": str(source),
                                       "p_destination": str(dest), "p_discard_assets": True})
        cleanup.assert_awaited_once_with(owner.id, str(source), ["image"])

    async def test_new_video_snapshots_defaults_to_video_owned_storage(self):
        folder = uuid4()
        owner = SimpleNamespace(id=str(uuid4()))
        folder_asset = {"id": str(uuid4()), "kind": "location", "name": "Gate", "description": "Black metal",
                        "image_urls": ["folder-image"], "data": {}}
        with (patch.object(projectcrud, "owned_folder", return_value={"id": str(folder), "context": "Series"}),
              patch.object(projectcrud, "asset_rows", return_value=[folder_asset]) as read,
              patch.object(projectcrud, "supabase") as db, patch.object(projectcrud, "copy_image_from_url", return_value="video-image") as copy):
            db.table.return_value.insert.return_value.execute.return_value.data = [{"id": "new-video"}]
            await projectcrud.create_project(ProjectCreate(name="Video", folder_id=folder), owner)
        read.assert_called_once_with(str(folder), owner.id, defaults=True)
        copy.assert_called_once_with("folder-image", f"{owner.id}/new-video/visual_sheets", "location")
        self.assertEqual(db.table.return_value.insert.call_args.args[0][0]["folder_asset_id"], folder_asset["id"])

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
