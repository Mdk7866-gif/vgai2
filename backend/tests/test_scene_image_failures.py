import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

import httpx
from fastapi import HTTPException
from openai import APIStatusError

from app.routes.project import imagegeneration as route
from app.routes.project import imageregeneration as regenerate
from app.schemas.scene import GenerateImagesManualRequest, GenerateSceneImageRequest, GenerateThumbnailRequest

REFERENCE = "https://example.test/character.jpg"
PREVIOUS = "https://example.test/old.png"
REPLACEMENT = "https://example.test/new.png"


class SceneImageFailureTests(unittest.IsolatedAsyncioTestCase):
    async def test_jpeg_reference_is_sent_as_jpeg(self):
        response = httpx.Response(200, headers={"Content-Type": "image/jpeg"}, content=b"sheet", request=httpx.Request("GET", REFERENCE))
        client = AsyncMock()
        client.__aenter__.return_value.get.return_value = response
        edit = AsyncMock(return_value=SimpleNamespace(data=[SimpleNamespace(b64_json="aW1hZ2U=")]))
        with patch.object(route.httpx, "AsyncClient", return_value=client), patch.object(route, "openai_client", Mock(images=Mock(edit=edit))):
            self.assertEqual(await route._generate_image_bytes("Paint a room", [REFERENCE], "1008x1792", "fixture", "low"), b"image")
        self.assertEqual(edit.await_args.kwargs["image"], [("ref_0.jpg", b"sheet", "image/jpeg")])

    async def test_reference_failure_never_calls_image_provider(self):
        edit = AsyncMock()
        with (
            patch.object(route, "_download_reference", side_effect=httpx.ReadTimeout("private fixture")),
            patch.object(route, "openai_client", Mock(images=Mock(edit=edit))),
            self.assertRaises(HTTPException) as raised,
        ):
            await route._generate_image_bytes("Paint a room", [REFERENCE], "1008x1792", "fixture", "low")
        self.assertEqual(raised.exception.status_code, 502)
        self.assertIn("Could not load a scene reference", raised.exception.detail)
        edit.assert_not_awaited()

    async def test_provider_auth_error_refunds_render_without_touching_previous_image(self):
        response = httpx.Response(401, request=httpx.Request("POST", "https://example.test/generate"))
        generate = AsyncMock(side_effect=APIStatusError("private fixture", response=response, body=None))
        mocks = self.route_mocks()
        with (
            patch.multiple(route, **mocks, openai_client=Mock(images=Mock(generate=generate))),
            self.assertRaises(HTTPException) as raised,
        ):
            await self.run_route()
        self.assertEqual(raised.exception.status_code, 502)
        self.assertIn("not a problem with your vgAI2 login", raised.exception.detail)
        self.assertNotIn("private fixture", raised.exception.detail)
        mocks["reserve_project_credits"].assert_called_once()
        mocks["refund_project_credits"].assert_called_once_with("user", "project", "Fixture", "image", 5)
        mocks["_finish_generation"].assert_called_once_with("scene", "image", "token", {"image_status": "failed"})
        mocks["upload_image_bytes"].assert_not_called()
        mocks["delete_media"].assert_not_awaited()

    async def test_scene_and_thumbnail_reserve_and_refund_selected_tier(self):
        for tier, zero_ref_price, thumbnail_price, model, quality in (
            ("base", 5, 5, route.OPENAI_IMAGE_BASE_MODEL, "low"),
            ("pro", 20, 25, route.OPENAI_IMAGE_PRO_MODEL, "high"),
        ):
            for thumbnail in (False, True):
                with self.subTest(tier=tier, thumbnail=thumbnail):
                    price = thumbnail_price if thumbnail else zero_ref_price
                    mocks = self.route_mocks()
                    mocks["_get_owned_project"].return_value.update(image_model_id=tier, thumbnail_prompt="Paint a room")
                    generate = AsyncMock(side_effect=HTTPException(status_code=502))
                    with patch.multiple(route, **mocks, _generate_image_bytes=generate), self.assertRaises(HTTPException):
                        if thumbnail:
                            await route.generate_thumbnail(GenerateThumbnailRequest(project_id="project"), Mock(), SimpleNamespace(id="user"))
                        else:
                            await self.run_route()
                    self.assertEqual(mocks["reserve_project_credits"].call_args.args[:5], ("user", "project", "Fixture", "image", price))
                    mocks["refund_project_credits"].assert_called_once_with("user", "project", "Fixture", "image", price)
                    self.assertEqual(generate.await_args.args[-2:], (model, quality))

    async def test_scene_passes_character_object_and_location_images_to_openai_edit(self):
        mocks = self.route_mocks()
        mocks["scene_character_sheets"].return_value = [{"id": "cast", "snapshot_name": "Mara", "snapshot_description": "Green coat", "snapshot_character_sheet_url": REFERENCE}]
        mocks["scene_visual_sheets"].return_value = [
            {"kind": "object", "name": "Brass Key", "description": "Old key", "image_urls": ["key.png"]},
            {"kind": "location", "name": "Front Gate", "description": "Blue arch", "image_urls": ["gate.webp"]},
        ]
        payloads = [("mara.jpg", b"cast", "image/jpeg"), ("key.png", b"prop", "image/png"), ("gate.webp", b"place", "image/webp")]
        fetch = AsyncMock(side_effect=payloads)
        edit = AsyncMock(return_value=SimpleNamespace(data=[SimpleNamespace(b64_json="aW1hZ2U=")]))
        generate = AsyncMock()
        mocks["_finish_generation"].return_value = {"id": "scene", "project_id": "project", "scene_number": 1, "scene_text": "Scene",
                                                    "image_status": "completed", "animation_status": "pending",
                                                    "created_at": "2026-12-29T00:00:00Z", "updated_at": "2026-12-29T00:00:00Z"}
        with patch.multiple(route, **mocks, _download_reference=fetch, openai_client=Mock(images=Mock(edit=edit, generate=generate))):
            response = await self.run_route()
        self.assertEqual([call.args for call in fetch.await_args_list], [(REFERENCE, 0), ("key.png", 1), ("gate.webp", 2)])
        self.assertEqual(edit.await_args.kwargs["image"], payloads)
        for label in ("Character Mara (reference images: 1)", "object Brass Key (reference images: 2)", "location Front Gate (reference images: 3)"):
            self.assertIn(label, edit.await_args.kwargs["prompt"])
        generate.assert_not_awaited()
        self.assertEqual(response.credits_spent, 7)
        self.assertEqual(mocks["reserve_project_credits"].call_args.args[4], 7)
        self.assertEqual(response.scene.involved_characters[0].name, "Mara")

    async def test_scene_charges_for_each_file_in_a_gallery_and_not_for_text_only_links(self):
        for tier, prices in (("base", [5, 5, 6, 7]), ("pro", [20, 22, 24, 26])):
            for count, price in enumerate(prices):
                with self.subTest(tier=tier, count=count):
                    mocks = self.route_mocks()
                    mocks["_get_owned_project"].return_value["image_model_id"] = tier
                    urls = [f"https://example.test/room-{i}.png" for i in range(count)]
                    mocks["scene_visual_sheets"].return_value = [
                        {"kind": "location", "name": "Room", "description": "Three angles", "image_urls": urls},
                        {"kind": "object", "name": "Key", "description": "Text only", "image_urls": []},
                    ]
                    provider = AsyncMock(side_effect=HTTPException(502))
                    with patch.multiple(route, **mocks, _generate_image_bytes=provider), self.assertRaises(HTTPException):
                        await self.run_route(max_credits=price)
                    self.assertEqual(mocks["reserve_project_credits"].call_args.args[4], price)
                    self.assertEqual(provider.await_args.args[1], urls)
                    mocks["refund_project_credits"].assert_called_once_with("user", "project", "Fixture", "image", price)

    async def test_old_base_text_only_quote_is_rejected_before_reserving_credits(self):
        mocks = self.route_mocks()
        provider = AsyncMock()
        with patch.multiple(route, **mocks, _generate_image_bytes=provider), self.assertRaises(HTTPException) as caught:
            await self.run_route(max_credits=4)
        self.assertEqual(caught.exception.status_code, 409)
        self.assertIn("5 credits", caught.exception.detail)
        mocks["reserve_project_credits"].assert_not_called()
        mocks["_start_generation"].assert_not_called()
        provider.assert_not_awaited()

    async def test_stale_quote_is_rejected_before_either_render_or_rewrite(self):
        payload = GenerateSceneImageRequest(scene_id="scene", max_credits=25)
        for endpoint, handler in ((route, route.generate_scene_image), (regenerate, regenerate.regenerate_scene_image)):
            with self.subTest(endpoint=endpoint.__name__):
                mocks = self.route_mocks()
                mocks["_get_owned_project"].return_value["image_model_id"] = "pro"
                mocks["_get_owned_scene"].return_value["image_status"] = "completed"
                mocks["scene_visual_sheets"].return_value = [
                    {"kind": "location", "name": "Room", "description": "Three angles", "image_urls": ["one", "two", "three"]},
                ]
                patches = {key: mocks[key] for key in ("_get_owned_project", "_get_owned_scene", "scene_visual_sheets",
                           "scene_character_sheets", "reserve_project_credits", "_start_generation")}
                with patch.multiple(endpoint, **patches), self.assertRaises(HTTPException) as caught:
                    await handler(payload, Mock(), SimpleNamespace(id="user"))
                self.assertEqual(caught.exception.status_code, 409)
                self.assertIn("27 credits" if endpoint is regenerate else "26 credits", caught.exception.detail)
                mocks["reserve_project_credits"].assert_not_called()
                mocks["_start_generation"].assert_not_called()

    async def test_manual_image_unlock_doubles_the_old_rounded_price_without_changing_the_key(self):
        for count, cost in ((1, 2), (5, 2), (6, 4)):
            with self.subTest(count=count):
                db = Mock()
                db.table.return_value.select.return_value.eq.return_value.order.return_value.execute.return_value.data = []
                scenes = [{"scene_number": i + 1, "scene_image_prompt": "Frame", "scene_characters": [], "scene_visual_sheets": []} for i in range(count)]
                table = Mock()
                table.select.return_value.eq.return_value.order.return_value.execute.return_value.data = scenes
                db.table.side_effect = lambda name: table if name == "scenes" else db.table.return_value
                with patch.multiple(route, supabase=db, _get_owned_project=Mock(return_value={"id": "project"})), patch.object(
                    route, "unlock", return_value={"credits_spent": 0, "credits_remaining": 2},
                ) as unlock:
                    result = await route.generate_images_manual(GenerateImagesManualRequest(project_id="project"), SimpleNamespace(id="user"))
                self.assertEqual(result.credits_spent, 0)
                self.assertEqual(unlock.call_args.args[:3], ("user", "project", "image"))
                self.assertEqual(unlock.call_args.args[4], cost)
                self.assertEqual(route.json.loads(unlock.call_args.args[3]), [scenes, [], []])

    async def test_stale_render_deletes_only_its_own_upload_and_is_not_refunded(self):
        mocks = self.route_mocks()
        mocks["_finish_generation"].return_value = None
        with (
            patch.multiple(route, **mocks, _generate_image_bytes=AsyncMock(return_value=b"image")),
            self.assertRaises(HTTPException) as raised,
        ):
            await self.run_route()
        self.assertEqual(raised.exception.status_code, route.CANCELLED_STATUS)
        mocks["delete_media"].assert_awaited_once_with(REPLACEMENT, resource_type="image")
        mocks["refund_project_credits"].assert_not_called()

    @staticmethod
    def route_mocks():
        return dict(
            _get_owned_scene=Mock(return_value={
                "id": "scene", "project_id": "project", "scene_number": 1,
                "generated_image_url": PREVIOUS, "scene_image_prompt": "Paint a room",
            }),
            _get_owned_project=Mock(return_value={"id": "project", "name": "Fixture", "image_model_id": "base"}),
            scene_character_sheets=Mock(return_value=[]), scene_visual_sheets=Mock(return_value=[]),
            supabase=Mock(**{"table.return_value.select.return_value.eq.return_value.execute.return_value.data": []}),
            reserve_project_credits=Mock(return_value=90), refund_project_credits=Mock(),
            _start_generation=Mock(return_value="token"), _finish_generation=Mock(),
            upload_image_bytes=Mock(return_value=REPLACEMENT), delete_media=AsyncMock(),
        )

    @staticmethod
    async def run_route(max_credits=None):
        request = Mock(is_disconnected=AsyncMock(return_value=False))
        return await route.generate_scene_image(GenerateSceneImageRequest(scene_id="scene", max_credits=max_credits), request, SimpleNamespace(id="user"))
