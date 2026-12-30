import base64
import json
import unittest
from hashlib import sha256
from io import BytesIO
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4
from zipfile import ZIP_DEFLATED, ZipFile

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from app.routes import library_imports as imports
from app.routes.project import folder_assets as assets

PNG = b"\x89PNG\r\n\x1a\nfixture"
IMAGE = "images/reference.png"
CHARACTER = {"kind": "character", "name": "Mara", "description": "Caretaker", "images": [IMAGE]}
LOCATION = {"kind": "location", "name": "Hall", "description": "Green doors"}
STYLE = {"kind": "style", "name": "Night", "description": "Dim practical light", "image_prompt": "Soft shadows",
         "animation_prompt": "Slow track", "image_aspect_ratio": "16:9", "video_aspect_ratio": "16:9", "images": [IMAGE]}


def bundle(rows, extra=None):
    stream = BytesIO()
    with ZipFile(stream, "w", ZIP_DEFLATED) as archive:
        archive.writestr("manifest.json", json.dumps({"format": "vgai2-library", "version": 1, "sheets": rows}))
        archive.writestr(IMAGE, PNG)
        for path, data in (extra or {}).items():
            archive.writestr(path, data)
    return stream.getvalue()


class LibraryBundleTests(unittest.TestCase):
    def test_mixed_bundle_keeps_all_types_and_independent_images(self):
        object_sheet = {**LOCATION, "kind": "object", "name": "Bag", "images": [IMAGE]}
        rows, issues = imports._parse(bundle([CHARACTER, STYLE, LOCATION, object_sheet]), None)
        self.assertFalse(issues)
        self.assertEqual([row.kind for row in rows.values()], ["character", "style", "location", "object"])
        self.assertEqual(rows[0].images, [PNG])
        self.assertEqual(rows[1].images, [PNG])
        self.assertEqual(rows[1].fields["data"]["image_prompt"], "Soft shadows")
        self.assertEqual(rows[2].images, [])

    def test_object_and_location_zip_galleries_accept_three_images_but_not_four(self):
        paths = [IMAGE, "images/side.png", "images/detail.png", "images/extra.png"]
        archive_images = {path: PNG + bytes([index]) for index, path in enumerate(paths[1:])}
        for kind in ("object", "location"):
            with self.subTest(kind=kind):
                fixture = {**LOCATION, "kind": kind, "images": paths[:3]}
                rows, issues = imports._parse(bundle([fixture], archive_images), kind)
                self.assertFalse(issues)
                self.assertEqual(rows[0].images, [PNG, archive_images[paths[1]], archive_images[paths[2]]])
                rows, issues = imports._parse(bundle([{**fixture, "images": paths}], archive_images), kind)
                self.assertFalse(rows)
                self.assertEqual([issue["index"] for issue in issues], [0])

    def test_scoped_import_skips_other_types_and_invalid_images(self):
        rows, issues = imports._parse(bundle([CHARACTER, LOCATION, {**LOCATION, "images": ["images/missing.png"]}]), "location")
        self.assertEqual(list(rows), [1])
        self.assertEqual([issue["index"] for issue in issues], [0, 2])

    def test_legacy_character_images_and_style_urls(self):
        legacy = {**CHARACTER, "kind": "vgai2-character", "character_sheet": {"data": base64.b64encode(PNG).decode()}}
        rows, _ = imports._parse(json.dumps(legacy).encode(), None)
        self.assertEqual(rows[0].images, [PNG])
        style, _ = imports._parse(json.dumps({**STYLE, "demo_image_url": "https://example.test/untrusted.png"}).encode(), None)
        self.assertEqual(style[0].images, [])
        self.assertNotIn("https:", str(style[0].fields))

    def test_path_traversal_and_archive_limits_are_rejected(self):
        with self.assertRaises(HTTPException) as caught:
            imports._parse(bundle([LOCATION], {"../outside.png": PNG}), None)
        self.assertEqual(caught.exception.status_code, 422)
        with self.assertRaises(HTTPException):
            imports._parse(bundle([LOCATION] * 41), None)
        with patch.object(imports, "MAX_BUNDLE", 100), self.assertRaises(HTTPException):
            imports._parse(bundle([LOCATION]), None)


class ProjectImportApiTests(unittest.TestCase):
    def setUp(self):
        self.folder = str(uuid4())
        app = FastAPI()
        app.include_router(imports.router)
        app.dependency_overrides[imports.get_current_user] = lambda: SimpleNamespace(id="owner")
        self.client = self.enterContext(TestClient(app))
        self.path = f"/folders/{self.folder}/library-imports"
        self.owned = self.enterContext(patch.object(imports, "owned_folder", return_value={"id": self.folder}))
        self.reserve = self.enterContext(patch.object(imports, "reserve_misc_credits"))
        self.refund = self.enterContext(patch.object(imports, "refund_misc_credits"))
        self.save = self.enterContext(patch.object(imports, "save_asset", new_callable=AsyncMock))

    def test_preview_is_free_and_partial_failure_refunds(self):
        upload = bundle([CHARACTER, LOCATION])
        self.save.side_effect = [{"id": "new", "name": "Mara"}, RuntimeError("fixture error")]
        preview = self.client.post(self.path + "/preview", content=upload)
        self.assertEqual(preview.status_code, 200)
        self.assertEqual(preview.json()["unit_cost"], 2)
        self.assertEqual(len(preview.json()["sheets"]), 2)
        self.owned.assert_called_once_with(self.folder, "owner")
        self.reserve.assert_not_called()
        self.save.assert_not_awaited()
        with self.assertLogs(imports.logger, "ERROR"):
            response = self.client.post(self.path + "/commit?selected=0&selected=1", content=upload)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["charged"], 2)
        self.assertEqual(response.json()["saved"][0]["item"]["id"], "new")
        self.reserve.assert_called_once_with("owner", 4, "importing project assets")
        self.refund.assert_called_once_with("owner", 2)

    def test_no_write_on_unauthorized_invalid_or_insufficient_credits(self):
        upload = bundle([CHARACTER, LOCATION])
        self.owned.side_effect = HTTPException(404, "Not found")
        self.assertEqual(self.client.post(self.path + "/commit?selected=0", content=upload).status_code, 404)
        self.owned.side_effect = None
        self.assertEqual(self.client.post(self.path + "/commit?kind=location&selected=0", content=upload).status_code, 422)
        self.reserve.assert_not_called()
        self.reserve.side_effect = HTTPException(402, "Insufficient credits")
        self.assertEqual(self.client.post(self.path + "/commit?selected=0", content=upload).status_code, 402)
        self.save.assert_not_awaited()

    def test_round_trip_skips_unchanged_and_updates_only_with_current_version(self):
        identifier = str(uuid4())
        old = {"id": identifier, "image_urls": ["original"], "image_hashes": [sha256(PNG).hexdigest()], "updated_at": "version1",
               "name": CHARACTER["name"], "description": CHARACTER["description"], "data": {}}
        upload = bundle([{**CHARACTER, "asset_id": identifier}])
        revised = bundle([{**CHARACTER, "asset_id": identifier, "description": "Changed coat"}])
        self.save.return_value = {"id": identifier}
        with patch.object(imports, "asset_row", return_value=old) as original:
            preview = self.client.post(self.path + "/preview", content=upload)
            self.assertEqual(preview.json()["sheets"][0]["status"], "unchanged")
            original.assert_called_once_with(self.folder, "owner", identifier, "character")
            response = self.client.post(self.path + "/commit?selected=0", content=upload)
            self.assertEqual(response.json()["charged"], 0)
            self.assertEqual(response.json()["unchanged"], [0])
            response = self.client.post(self.path + "/commit?selected=0&revise=0&versions=older", content=revised)
            self.assertEqual(response.json()["charged"], 0)
            self.reserve.assert_not_called()
            self.save.assert_not_called()
            response = self.client.post(self.path + "/commit?selected=0&revise=0&versions=version1", content=revised)
        self.assertEqual(response.json()["charged"], 2)
        call = self.save.await_args
        self.assertEqual(call.args[:3], (self.folder, "owner", "character"))
        self.assertEqual(call.args[3]["description"], "Changed coat")
        self.assertIsNone(call.kwargs["images"])
        self.assertEqual(call.kwargs["existing"], old)


class ProjectAssetSaveTests(unittest.IsolatedAsyncioTestCase):
    async def test_original_folder_ids_are_not_taken_from_the_file(self):
        db = MagicMock()
        db.table.return_value.insert.return_value.execute.return_value.data = [{"id": "new"}]
        path = "https://res.cloudinary.com/fixture/new.png"
        with (patch.object(assets, "supabase", db), patch.object(assets, "available_name", return_value="Mara (2)"),
              patch.object(assets, "upload_image_bytes", return_value=path) as upload):
            saved = await assets.save_asset("folder", "owner", "character", assets.content("character", CHARACTER), images=[PNG], suffix=True)
        upload.assert_called_once_with(PNG, "owner/folder_assets/folder", "character")
        inserted = db.table.return_value.insert.call_args.args[0]
        self.assertEqual((inserted["folder_id"], inserted["user_id"], inserted["name"]), ("folder", "owner", "Mara (2)"))
        self.assertEqual(inserted["image_hashes"], [sha256(PNG).hexdigest()])
        db.table.return_value.update.assert_not_called()
        self.assertEqual(saved["id"], "new")

    async def test_cleanup_on_failed_write_never_deletes_a_legacy_or_unowned_url(self):
        legacy = "https://example.test/owner/characters/legacy.png"
        owned = "https://example.test/owner/folder_assets/folder/new.png"
        with (patch.object(assets, "_trusted_media", return_value=True),
              patch.object(assets, "write_asset", side_effect=RuntimeError("DB error")),
              patch.object(assets, "upload_image_bytes", return_value=owned),
              patch.object(assets, "delete_media", new=AsyncMock()) as delete):
            await assets.cleanup_images("owner", "folder", [legacy])
            delete.assert_not_awaited()
            with self.assertRaises(RuntimeError):
                await assets.save_asset("folder", "owner", "location", assets.content("location", LOCATION), images=[PNG])
            delete.assert_awaited_once_with(owned)
