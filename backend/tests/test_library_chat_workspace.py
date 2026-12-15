import base64
import json
import unittest
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
from uuid import uuid4

import httpx
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from postgrest import SyncPostgrestClient

from app.routes import library_chat_workspace as workspace
from app.routes import library_chats as legacy
from app.routes.router import api_router

STAMP = "2026-12-15T08:00:00+00:00"
PNG = b"\x89PNG\r\n\x1a\nfixture"
STYLE = {
    "name": "Book illustration", "description": "Quiet villages", "image_prompt": "Use ink on paper",
    "animation_prompt": "Use slow pans", "image_aspect_ratio": "16:9", "video_aspect_ratio": "16:9",
    "scene_density": "medium",
}


class LibraryWorkspaceTests(unittest.TestCase):
    def setUp(self):
        self.user = str(uuid4())
        self.other_user = str(uuid4())
        self.tables: dict[str, list[dict]] = {table: [] for table in (
            "library_ai_chats", "characters", "style_templates", "default_characters", "default_style_templates",
            "project_characters",
        )}
        self.chats = self.tables["library_ai_chats"]
        self.operations: list[tuple[str, str, dict, dict]] = []
        self.racing_table: str | None = None
        http = self.enterContext(httpx.Client(transport=httpx.MockTransport(self.postgrest)))
        db = SyncPostgrestClient("https://fixture.invalid/rest/v1", http_client=http)
        fixture = SimpleNamespace(CLOUDINARY_FOLDER_NAME="studio", NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME="fixture",
                                  CLOUDINARY_API_KEY="fixture", CLOUDINARY_API_SECRET="fixture", CHATGPT_PAID_API_KEY="fixture")
        for module in (workspace, legacy):
            self.enterContext(patch.object(module, "supabase", db))
            self.enterContext(patch.object(module, "settings", fixture))
        self.copy = self.enterContext(patch.object(legacy, "_copy", side_effect=lambda url, folder: self.url(folder)))
        self.clean = self.enterContext(patch.object(legacy, "_clean"))
        self.clean_original = self.enterContext(patch.object(workspace, "delete_media"))
        self.upload = self.enterContext(patch.object(workspace, "upload_image_bytes", side_effect=self.fake_upload))
        self.delete_prefix = self.enterContext(patch.object(legacy.cloudinary_api, "delete_resources_by_prefix",
                                                            return_value={"deleted": {}, "partial": False}))
        self.reserve = self.enterContext(patch.object(workspace, "reserve_misc_credits", return_value=39))
        self.refund = self.enterContext(patch.object(workspace, "refund_misc_credits"))
        self.image_client = self.enterContext(patch.object(workspace, "openai_client"))
        self.render = self.image_client.with_options.return_value.images
        generated = SimpleNamespace(data=[SimpleNamespace(b64_json=base64.b64encode(PNG).decode())])
        self.render.generate = AsyncMock(return_value=generated)
        self.render.edit = AsyncMock(return_value=generated)
        self.download = self.enterContext(patch.object(legacy, "_read_reference", side_effect=lambda _: (PNG, "image/png")))
        self.demos = self.enterContext(patch.object(workspace, "generate_demo_gallery"))
        model = self.enterContext(patch.object(workspace, "ChatOpenAI"))
        self.invoke = AsyncMock()
        model.return_value.with_structured_output.return_value.ainvoke = self.invoke
        self.app = FastAPI()
        self.app.include_router(api_router)
        self.app.dependency_overrides[workspace.get_current_user] = lambda: SimpleNamespace(id=self.user)
        self.client = self.enterContext(TestClient(self.app))

    @staticmethod
    def url(folder: str) -> str:
        return f"https://res.cloudinary.com/fixture/image/upload/v123/studio/{folder}/{uuid4()}.png"

    def fake_upload(self, content, folder, prefix):
        self.assertEqual(content, PNG)
        return self.url(folder)

    def postgrest(self, request: httpx.Request):
        table = request.url.path.rsplit("/", 1)[-1]
        rows = self.tables[table]
        query = request.url.params
        filters = {key: value.removeprefix("eq.") for key, value in query.items() if value.startswith("eq.")}
        body = json.loads(request.content) if request.content else {}
        self.operations.append((table, request.method, filters, body))
        if self.racing_table == table and request.method == "PATCH":
            if table == "library_ai_chats":
                rows[0]["revision"] += 1
            else:
                rows[0]["updated_at"] = "2026-12-16T01:00:00+00:00"
            self.racing_table = None
        matches = [row for row in rows if all(str(row.get(key)).lower() == value.lower() for key, value in filters.items())]
        if request.method == "POST":
            row = {"id": str(uuid4()), "updated_at": STAMP} | body
            if table == "library_ai_chats":
                row = {"busy_until": None, "revision": 0, "messages": [], "source_id": None, "source_updated_at": None} | row
            rows.append(row)
            matches = [row]
        if request.method == "PATCH":
            for row in matches:
                row.update(body)
        if request.method == "DELETE":
            self.tables[table][:] = [row for row in rows if row not in matches]
        if query.get("order"):
            matches.sort(key=lambda row: (row["updated_at"], row["id"]), reverse=True)
        start = int(query.get("offset", 0))
        matches = matches[start:start + int(query.get("limit", len(matches)))]
        columns = query.get("select", "*")
        if columns != "*":
            matches = [{key: row[key] for key in columns.split(",")} for row in matches]
        return httpx.Response(200, json=matches)

    def ok(self, response: httpx.Response) -> dict:
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def create(self) -> tuple[str, dict]:
        body = self.ok(self.client.post("/library-workspaces", json={}))
        return f"/library-workspaces/{body['id']}", body

    def current(self, path: str) -> dict:
        return self.ok(self.client.get(path))

    def upload_file(self, path: str, chat: dict, role: str, name: str, data: bytes = PNG) -> httpx.Response:
        return self.client.post(path + "/uploads", data={"revision": chat["revision"], "role": role, "name": name},
                                files={"sheet": ("file.png", data, "image/png")})

    def act(self, path: str, chat: dict, action: str, **fields) -> httpx.Response:
        return self.client.post(f"{path}/{action}", json={"revision": chat["revision"], **fields})

    def asset_action(self, path: str, chat: dict, asset: dict, action: str, **fields) -> httpx.Response:
        return self.act(path, chat, f"assets/{asset['id']}/{action}", **fields)

    def character_row(self, *, owner=None, **fields) -> dict:
        user = owner or self.user
        return {"id": str(uuid4()), "user_id": user, "name": "Scout", "description": "Green jacket",
                "updated_at": STAMP, "character_sheet_url": self.url(f"{user}/characters"), "is_default": True} | fields

    def legacy_row(self, *, owner=None) -> dict:
        chat_id = str(uuid4())
        character = self.character_row()
        sheet = self.url(f"{self.user}/library_chats/{chat_id}")
        return {
            "id": chat_id, "user_id": owner or self.user, "kind": "character", "busy_until": None, "revision": 5,
            "source_id": character["id"], "source_updated_at": character["updated_at"], "title": "Old edit", "updated_at": STAMP,
            "draft": {"name": "Old edit", "description": "Blue jacket", "character_sheet_url": sheet, "preview_stale": True},
            "messages": [{"role": "assistant", "content": "Updated.", "changes": {"description": {"before": "Green", "after": "Blue"}}}],
        }

    @staticmethod
    def patch_asset(asset: dict, **fields) -> workspace.AssetPatch:
        return workspace.AssetPatch.model_validate({key: None for key in workspace.AssetPatch.model_fields} | {"id": asset["id"], **fields})

    def test_history_is_owner_scoped_and_legacy_resume_keeps_id_draft_and_messages(self):
        owned = self.legacy_row()
        other = self.legacy_row(owner=self.other_user)
        self.chats.extend([owned, other])
        original_draft, original_messages, original_source = owned["draft"], owned["messages"], owned["source_id"]
        ws_path, created = self.create()
        self.assertEqual((created["assets"], created["references"], created["revision"]), ([], [], 0))
        with patch.object(legacy, "PAGE_SIZE", 1):
            first = self.ok(self.client.get("/library-workspaces?page=0"))
            second = self.ok(self.client.get("/library-workspaces?page=1"))
        self.assertTrue(first["has_more"])
        self.assertFalse(second["has_more"])
        self.assertEqual({first["items"][0]["kind"], second["items"][0]["kind"]}, {"workspace", "character"})
        self.assertEqual(set(first["items"][0]), {"id", "title", "updated_at", "kind"})
        self.assertEqual(self.client.get("/library-workspaces?page=-1").status_code, 422)
        path = f"/library-workspaces/{owned['id']}"
        self.assertEqual(self.client.get(f"/library-workspaces/{other['id']}").status_code, 404)
        projected = self.current(path)
        self.assertEqual(projected["assets"][0]["draft"], original_draft)
        self.assertEqual(owned["kind"], "character")
        owned["busy_until"] = (datetime.now(UTC) + timedelta(minutes=1)).isoformat()
        self.assertEqual(self.client.post(path + "/resume", json={}).status_code, 409)
        owned["busy_until"] = None
        promoted = self.ok(self.client.post(path + "/resume", json={}))
        self.assertEqual(promoted["id"], owned["id"])
        self.assertEqual(promoted["assets"], projected["assets"])
        self.assertEqual(promoted["messages"], original_messages)
        self.assertFalse(promoted["busy"])
        self.assertEqual(owned["draft"]["assets"][0]["source_id"], original_source)
        self.assertEqual(owned["kind"], "workspace")
        self.assertEqual(promoted, self.ok(self.client.post(path + "/resume", json={})))
        self.assertEqual(404, self.client.get(f"/library-chats/character/{owned['id']}").status_code)
        self.assertEqual(204, self.client.delete(path).status_code)
        self.delete_prefix.assert_called_once()
        self.assertEqual(self.delete_prefix.call_args.args, (f"studio/{self.user}/library_chats/{owned['id']}/",))
        self.assertEqual(self.current(ws_path), created)
        self.copy.assert_not_called()

    def test_unpromoted_delete_and_ownership(self):
        owned = self.legacy_row()
        other = self.legacy_row(owner=self.other_user)
        self.chats.extend([owned, other])
        self.assertEqual(self.client.delete(f"/library-workspaces/{other['id']}").status_code, 404)
        self.assertEqual(self.client.post(f"/library-workspaces/{other['id']}/resume", json={}).status_code, 404)
        self.delete_prefix.assert_not_called()
        self.assertEqual(self.client.delete(f"/library-workspaces/{owned['id']}").status_code, 204)
        self.assertEqual(self.chats, [other])

    def test_auth_revision_and_attachment_ownership(self):
        path, chat = self.create()
        self.app.dependency_overrides.clear()
        self.assertEqual(self.client.get(path).status_code, 401)
        self.app.dependency_overrides[workspace.get_current_user] = lambda: SimpleNamespace(id=self.user)
        outsider = self.character_row(owner=self.other_user)
        self.tables["characters"].append(outsider)
        self.assertEqual(self.act(path, chat, "attachments", kind="character", source="library", identifier=outsider["id"]).status_code, 404)
        self.copy.assert_not_called()
        self.assertEqual(self.upload_file(path, chat, "reference", "Stale").status_code, 409)
        chat = self.current(path)
        self.racing_table = "library_ai_chats"
        self.assertEqual(self.upload_file(path, chat, "reference", "Race").status_code, 409)
        self.upload.assert_not_called()
        chat = self.current(path)
        uploaded = self.ok(self.upload_file(path, chat, "reference", "  Color  "))
        ref = uploaded["references"][0]
        self.assertEqual(ref["name"], "Color")
        self.assertEqual(self.upload_file(path, uploaded, "reference", "Invalid", data=b"html").status_code, 422)
        chat = self.current(path)
        removed = self.ok(self.client.delete(f"{path}/references/{ref['id']}", params={"revision": chat["revision"]}))
        self.assertEqual(removed["references"], [])
        self.delete_prefix.assert_not_called()

    def test_style_file_and_published_starter_and_limits(self):
        path, chat = self.create()
        style = STYLE | {"demo_image_url": self.url(f"{self.other_user}/style_templates")}
        chat = self.ok(self.act(path, chat, "attachments", kind="style", source="file", style=style))
        self.assertEqual(chat["assets"][0]["draft"]["demo_image_urls"], [])
        self.assertEqual(self.act(path, chat, "attachments", kind="style", source="file", style=STYLE).status_code, 422)
        self.copy.assert_not_called()
        starter = {"slug": "scout", "is_published": False, "name": "Trail scout", "description": "Yellow jacket",
                   "character_sheet_url": self.url("default_characters")}
        self.tables["default_characters"].append(starter)
        chat = self.current(path)
        self.assertEqual(self.act(path, chat, "attachments", kind="character", source="starter", identifier="scout").status_code, 404)
        starter["is_published"] = True
        chat = self.ok(self.act(path, self.current(path), "attachments", kind="character", source="starter", identifier="scout"))
        self.assertFalse(chat["assets"][-1]["can_apply"])
        for i in range(workspace.MAX_CHARACTERS - 1):
            chat = self.ok(self.upload_file(path, chat, "character", f"Character {i}"))
        self.assertEqual(len(chat["assets"]), workspace.MAX_CHARACTERS + 1)
        self.assertEqual(self.upload_file(path, chat, "character", "One too many").status_code, 422)
        chat = self.current(path)
        for i in range(workspace.MAX_REFERENCES):
            chat = self.ok(self.upload_file(path, chat, "reference", f"Reference {i}"))
        self.assertEqual(self.upload_file(path, chat, "reference", "One too many").status_code, 422)
        self.copy.assert_called_once()

    def test_one_multimodal_edit_updates_multiple_drafts_and_explicit_render_selects_images(self):
        original = self.character_row()
        self.tables["characters"].append(original)
        path, chat = self.create()
        chat = self.ok(self.act(path, chat, "attachments", kind="character", source="library", identifier=original["id"]))
        chat = self.ok(self.act(path, chat, "attachments", kind="style", source="file", style=STYLE))
        chat = self.ok(self.upload_file(path, chat, "reference", "Collars"))
        chat = self.ok(self.upload_file(path, chat, "reference", "Places"))
        char, style = chat["assets"]
        chosen, unused = chat["references"]
        self.invoke.return_value = workspace.WorkspaceEdit(summary="ठीक है।", patches=[
            self.patch_asset(char, description="Green jacket with a round collar", reference_ids=[chosen["id"]]),
            self.patch_asset(style, image_prompt="Use warm colors and ink on paper"),
        ], new_characters=[workspace.NewCharacter(name="Clerk", description="Round glasses", reference_ids=[])])
        reply = self.ok(self.act(path, chat, "messages", model="gpt-6.2-sol", instruction="Collar badal do."))
        self.assertEqual(reply["credits_remaining"], 39)
        update = reply["chat"]
        self.assertEqual(update["messages"][0]["content"], "Collar badal do.")
        changes = update["messages"][1]["asset_changes"]
        char_after, style_after, new = update["assets"]
        self.assertTrue(char_after["dirty"] and style_after["dirty"])
        self.assertEqual([group["id"] for group in changes], [char["id"], style["id"], new["id"]])
        self.assertEqual(changes[0]["changes"]["description"]["before"], "Green jacket")
        self.assertTrue(update["messages"][1]["content"].startswith("ठीक है।\n\nMeasured:"))
        self.invoke.assert_awaited_once()
        self.reserve.assert_called_once_with(self.user, 2, "editing a library workspace with AI")
        blocks = self.invoke.call_args.args[0][-1].content
        self.assertEqual([block["image_url"]["url"] for block in blocks if block["type"] == "image_url"],
                         [char["draft"]["character_sheet_url"], chosen["url"], unused["url"]])
        self.assertIn(STYLE["image_prompt"], blocks[0]["text"])
        self.assertIsNone(new["draft"]["character_sheet_url"])
        self.render.edit.assert_not_called()
        self.render.generate.assert_not_called()
        self.assertEqual(self.asset_action(path, update, char, "save", mode="apply").status_code, 422)
        reply = self.ok(self.asset_action(path, self.current(path), char, "previews", count=1))
        update = reply["chat"]
        self.render.edit.assert_awaited_once()
        self.assertEqual([call.args[0] for call in self.download.await_args_list], [char["draft"]["character_sheet_url"], chosen["url"]])
        self.assertFalse(update["assets"][0]["draft"]["preview_stale"])
        self.assertEqual(self.reserve.call_args.args[1], 4)
        # A new sheet without references uses generate, and sharing images is never automatic.
        self.ok(self.asset_action(path, update, new, "previews", count=1))
        self.render.generate.assert_awaited_once()
        self.refund.assert_not_called()

    def test_apply_compare_and_set_copy_and_discard(self):
        original = self.character_row()
        self.tables["characters"].append(original)
        path, chat = self.create()
        chat = self.ok(self.act(path, chat, "attachments", kind="character", source="library", identifier=original["id"]))
        asset = chat["assets"][0]
        self.racing_table = "characters"
        self.assertEqual(self.asset_action(path, chat, asset, "save", mode="apply").status_code, 409)
        orphan = self.clean.await_args.args[0][0]
        self.assertIn(f"/{self.user}/characters/", orphan)
        self.assertNotEqual(orphan, original["character_sheet_url"])
        before = self.copy.await_count
        chat = self.current(path)
        self.assertEqual(self.asset_action(path, chat, asset, "save", mode="apply").status_code, 409)
        self.assertEqual(self.copy.await_count, before)
        saved = self.ok(self.asset_action(path, self.current(path), asset, "save", mode="copy"))
        self.assertEqual(len(self.tables["characters"]), 2)
        item = saved["item"]
        self.assertFalse(item["is_default"])
        self.assertTrue(original["is_default"])
        self.assertIn(f"/{self.user}/characters/", item["character_sheet_url"])
        self.assertNotEqual(item["character_sheet_url"], asset["draft"]["character_sheet_url"])
        self.assertEqual(saved["chat"]["assets"][0], asset)
        self.invoke.return_value = workspace.WorkspaceEdit(summary="Rename.", patches=[self.patch_asset(asset, name="Explorer")], new_characters=[])
        chat = self.ok(self.act(path, saved["chat"], "messages", instruction="Rename to Explorer"))["chat"]
        self.assertTrue(chat["assets"][0]["dirty"])
        self.assertEqual(chat["assets"][0]["draft"]["name"], "Explorer")
        chat = self.ok(self.asset_action(path, chat, asset, "discard"))
        self.assertEqual(chat["assets"][0], asset)
        # A legacy project snapshot using this library URL must remain usable.
        self.tables["project_characters"].append({"id": str(uuid4()), "snapshot_character_sheet_url": item["character_sheet_url"]})
        applied = self.ok(self.asset_action(path, chat, asset, "save", mode="apply"))
        self.assertEqual(applied["item"]["id"], item["id"])
        self.clean_original.assert_not_awaited()
        self.assertFalse(any(table == "project_characters" and method != "GET" for table, method, _, _ in self.operations))
        chat = self.ok(self.client.delete(f"{path}/assets/{asset['id']}", params={"revision": applied["chat"]["revision"]}))
        self.assertEqual(chat["assets"], [])
        self.assertEqual(len(self.tables["characters"]), 2)

    def test_explicit_word_cap_is_enforced_even_when_the_model_returns_a_longer_brief(self):
        character = self.character_row(description=" ".join(f"{i}. CHAR {i:02d} long look notes." for i in range(1, 9)))
        self.tables["characters"].append(character)
        path, chat = self.create()
        chat = self.ok(self.act(path, chat, "attachments", kind="character", source="library", identifier=character["id"]))
        asset = chat["assets"][0]
        long_text = " ".join(["word"] * 40)
        self.invoke.return_value = workspace.WorkspaceEdit(
            summary="Shortened.", patches=[self.patch_asset(asset, description=long_text)], new_characters=[],
        )
        updated = self.ok(self.act(path, chat, "messages", instruction="make the description less than 12 words"))["chat"]
        self.assertLessEqual(len(updated["assets"][0]["draft"]["description"].split()), 11)
        self.assertIn("11", updated["messages"][1]["content"])

    def test_invalid_model_edits_and_failed_preview_refund_without_committing(self):
        path, chat = self.create()
        chat = self.ok(self.act(path, chat, "attachments", kind="style", source="file", style=STYLE))
        asset = chat["assets"][0]
        for patch_ in (
            self.patch_asset(asset, image_prompt="नई रोशनी"),
            self.patch_asset({"id": str(uuid4())}, name="Other"),
            self.patch_asset(asset, image_prompt=" ".join(["word"] * 801)),
        ):
            self.invoke.return_value = workspace.WorkspaceEdit(summary="Failed.", patches=[patch_], new_characters=[])
            self.assertEqual(self.act(path, chat, "messages", instruction="Change it").status_code, 502)
            chat = self.current(path)
            self.assertFalse(chat["busy"])
            self.assertEqual(chat["assets"], [asset])
            self.assertEqual(chat["messages"], [])
            self.refund.assert_called_with(self.user, 1)
        self.reserve.side_effect = HTTPException(status_code=402)
        self.assertEqual(self.act(path, chat, "messages", instruction="Change it").status_code, 402)
        self.assertEqual(self.invoke.await_count, 3)
        self.assertEqual(self.refund.call_count, 3)
        self.reserve.side_effect = None
        self.demos.side_effect = HTTPException(status_code=502)
        chat = self.current(path)
        self.assertEqual(self.asset_action(path, chat, asset, "previews", count=3).status_code, 502)
        self.refund.assert_called_with(self.user, 12)
        chat = self.current(path)
        self.assertFalse(chat["busy"])
        self.assertEqual(chat["assets"], [asset])
        self.demos.side_effect = None
        self.demos.return_value = [self.url(f"{self.user}/library_chats/{chat['id']}") for _ in range(2)]
        reply = self.ok(self.asset_action(path, chat, asset, "previews", count=2))
        self.assertEqual(reply["chat"]["assets"][0]["draft"]["demo_image_urls"], self.demos.return_value)
        self.assertEqual(reply["chat"]["messages"][0]["credits"], 8)
