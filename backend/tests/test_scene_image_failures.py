import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

import httpx
from fastapi import HTTPException
from openai import APIStatusError

from app.routes.project import imagegeneration as route
from app.schemas.scene import GenerateSceneImageRequest, GenerateThumbnailRequest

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
        self.assertIn("Could not load a character reference", raised.exception.detail)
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
        mocks["refund_project_credits"].assert_called_once_with("user", "project", "Fixture", "image", route.IMAGE_BASE_CREDIT_COST)
        mocks["_finish_generation"].assert_called_once_with("scene", "image", "token", {"image_status": "failed"})
        mocks["upload_image_bytes"].assert_not_called()
        mocks["delete_media"].assert_not_awaited()

    async def test_scene_and_thumbnail_reserve_and_refund_selected_tier(self):
        for tier, price, model, quality in (
            ("base", 5, route.OPENAI_IMAGE_BASE_MODEL, "low"),
            ("pro", 25, route.OPENAI_IMAGE_PRO_MODEL, "high"),
        ):
            for thumbnail in (False, True):
                with self.subTest(tier=tier, thumbnail=thumbnail):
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
            scene_visual_sheets=Mock(return_value=[]),
            supabase=Mock(**{"table.return_value.select.return_value.eq.return_value.execute.return_value.data": []}),
            reserve_project_credits=Mock(return_value=90), refund_project_credits=Mock(),
            _start_generation=Mock(return_value="token"), _finish_generation=Mock(),
            upload_image_bytes=Mock(return_value=REPLACEMENT), delete_media=AsyncMock(),
        )

    @staticmethod
    async def run_route():
        request = Mock(is_disconnected=AsyncMock(return_value=False))
        return await route.generate_scene_image(GenerateSceneImageRequest(scene_id="scene"), request, SimpleNamespace(id="user"))
