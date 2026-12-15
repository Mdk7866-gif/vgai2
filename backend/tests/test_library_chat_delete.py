import json
import unittest
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4

import httpx
from fastapi import FastAPI
from fastapi.testclient import TestClient
from postgrest import SyncPostgrestClient

from app.routes import library_chats


class LibraryChatDeleteTests(unittest.TestCase):
    def setUp(self):
        self.user_id = str(uuid4())
        self.chat_id = str(uuid4())
        self.path = f"/library-chats/style/{self.chat_id}"
        self.prefix = f"studio/{self.user_id}/library_chats/{self.chat_id}/"
        self.rows = [self.chat(self.user_id, self.chat_id), self.chat(self.user_id, str(uuid4()))]
        self.simulate_claim_race = False
        self.requests = []
        http = self.enterContext(httpx.Client(transport=httpx.MockTransport(self.postgrest)))
        db = SyncPostgrestClient("https://fixture.invalid/rest/v1", http_client=http)
        self.enterContext(patch.object(library_chats, "supabase", db))
        self.enterContext(patch.object(library_chats, "settings", SimpleNamespace(
            CLOUDINARY_FOLDER_NAME="studio", NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME="fixture",
            CLOUDINARY_API_KEY="fixture", CLOUDINARY_API_SECRET="fixture",
        )))
        self.delete_images = self.enterContext(patch.object(library_chats.cloudinary_api, "delete_resources_by_prefix"))
        self.app = FastAPI()
        self.app.include_router(library_chats.router)
        self.app.dependency_overrides[library_chats.get_current_user] = lambda: SimpleNamespace(id=self.user_id)
        self.client = self.enterContext(TestClient(self.app))

    def chat(self, user_id, chat_id, *, kind="style"):
        return {
            "id": chat_id, "user_id": user_id, "kind": kind, "revision": 2, "busy_until": None,
            "draft": {"demo_image_urls": [f"https://example.com/{user_id}/style_templates/saved.jpg"]},
            "messages": [{"images": [f"https://example.com/{user_id}/characters/sheet.jpg"]}],
        }

    def postgrest(self, request: httpx.Request):
        self.assertEqual(request.url.path, "/rest/v1/library_ai_chats")
        self.requests.append(request.method)
        filters = {key: value.removeprefix("eq.") for key, value in request.url.params.items() if value.startswith("eq.")}
        if self.simulate_claim_race and request.method == "PATCH":
            self.rows[0]["revision"] = 3
        matches = [row for row in self.rows if all(str(row[key]) == value for key, value in filters.items())]
        if request.method == "PATCH":
            for row in matches:
                row.update(json.loads(request.content))
        elif request.method == "DELETE":
            self.rows[:] = [row for row in self.rows if row not in matches]
        return httpx.Response(200, json=matches)

    def test_deletes_only_target_chat_images_including_unreferenced_uploads(self):
        assets = {
            self.prefix + "preview_original_copy",
            self.prefix + "older_render",
            self.prefix + "latest_render",
            f"studio/{self.user_id}/style_templates/saved",
            f"studio/{self.user_id}/characters/sheet",
            f"studio/{self.user_id}/library_chats/{uuid4()}/other_chat",
            self.prefix.rstrip("/") + "_similarly_named/preview",
        }
        survivors = {asset for asset in assets if not asset.startswith(self.prefix)}

        def delete_prefix(prefix, *, resource_type, next_cursor, timeout):
            self.assertEqual((prefix, resource_type), (self.prefix, "image"))
            self.assertIsNotNone(self.rows[0]["busy_until"])
            self.assertNotIn("DELETE", self.requests)
            matches = sorted(asset for asset in assets if asset.startswith(prefix))[:2]
            assets.difference_update(matches)
            return {"deleted": dict.fromkeys(matches, "deleted"), "partial": next_cursor is None, "next_cursor": "more"}

        self.delete_images.side_effect = delete_prefix
        response = self.client.delete(self.path)
        self.assertEqual(response.status_code, 204)
        self.assertEqual(response.content, b"")
        self.assertEqual(assets, survivors)
        self.assertEqual(self.delete_images.call_count, 2)
        self.assertEqual(self.delete_images.call_args.kwargs["next_cursor"], "more")
        self.assertEqual(len(self.rows), 1)
        self.assertNotEqual(self.rows[0]["id"], self.chat_id)

    def test_rejects_wrong_owner_and_kind_without_cleaning_media(self):
        self.rows[0] = self.chat(str(uuid4()), self.chat_id)
        self.assertEqual(self.client.delete(self.path).status_code, 404)
        self.rows[0] = self.chat(self.user_id, self.chat_id, kind="character")
        self.assertEqual(self.client.delete(self.path).status_code, 404)
        self.assertEqual(self.requests, ["GET", "GET"])
        self.delete_images.assert_not_called()

    def test_busy_chat_and_racing_edit_cannot_delete_media(self):
        self.rows[0]["busy_until"] = (datetime.now(UTC) + timedelta(minutes=1)).isoformat()
        self.assertEqual(self.client.delete(self.path).status_code, 409)
        self.rows[0]["busy_until"] = None
        self.simulate_claim_race = True
        self.assertEqual(self.client.delete(self.path).status_code, 409)
        self.assertNotIn("DELETE", self.requests)
        self.delete_images.assert_not_called()

    def test_character_chat_storage_failure_keeps_chat_retryable(self):
        self.rows[0] = self.chat(self.user_id, self.chat_id, kind="character")
        self.delete_images.side_effect = [
            {"deleted": {self.prefix + "sheet": "error"}, "partial": False},
            {"deleted": {self.prefix + "sheet": "deleted"}, "partial": False},
        ]
        path = f"/library-chats/character/{self.chat_id}"
        with self.assertLogs(library_chats.logger, level="ERROR"):
            self.assertEqual(self.client.delete(path).status_code, 502)
        self.assertNotIn("DELETE", self.requests)
        self.assertIsNone(self.rows[0]["busy_until"])
        self.assertEqual(self.client.delete(path).status_code, 204)
        self.assertEqual(len(self.rows), 1)
