import asyncio
import base64
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

from fastapi import HTTPException
from httpx import Request
from openai import APITimeoutError

from app.routes.styletemplates import crud
from app.schemas.styletemplate import GenerateDemoImageRequest


class StyleDemoGalleryTests(unittest.IsolatedAsyncioTestCase):
    async def test_four_renders_start_together_and_gallery_keeps_requested_order(self):
        all_started = asyncio.Event()
        finished_slots = [asyncio.Event() for _ in range(4)]
        started = []
        finished = []

        async def render(**request):
            index = len(started)
            started.append(request)
            if len(started) == 4:
                all_started.set()
            await asyncio.wait_for(all_started.wait(), timeout=2)
            if index < 3:
                await asyncio.wait_for(finished_slots[index + 1].wait(), timeout=2)
            finished.append(index)
            finished_slots[index].set()
            return SimpleNamespace(data=[SimpleNamespace(b64_json=base64.b64encode(bytes([index])))])

        images = SimpleNamespace(generate=AsyncMock(side_effect=render))
        provider = Mock()
        provider.with_options.return_value = SimpleNamespace(images=images)
        payload = GenerateDemoImageRequest(image_prompt="Soft woodland storybook illustrations", count=4)

        with (
            patch.object(crud, "openai_client", provider),
            patch.object(crud, "upload_image_bytes", side_effect=lambda image, *_: f"demo-{image[0]}") as upload,
            patch.object(crud, "reserve_misc_credits", return_value=80) as reserve,
        ):
            result = await crud.generate_demo_image(payload, SimpleNamespace(id="user"))

        self.assertEqual(finished, [3, 2, 1, 0])
        self.assertEqual(len({request["prompt"] for request in started}), 4)
        self.assertEqual({request["model"] for request in started}, {crud.OPENAI_IMAGE_BASE_MODEL})
        self.assertEqual({request["output_format"] for request in started}, {"jpeg"})
        self.assertEqual(upload.call_count, 4)
        self.assertEqual(provider.with_options.call_count, 4)
        self.assertTrue(all(call.kwargs["max_retries"] == 0 for call in provider.with_options.call_args_list))
        self.assertEqual(result.demo_image_urls, ["demo-0", "demo-1", "demo-2", "demo-3"])
        self.assertEqual(result.demo_image_url, "demo-0")
        self.assertEqual(result.credits_spent, 20)
        self.assertEqual(reserve.call_args.args[:2], ("user", 20))

    async def test_timeout_removes_successful_sibling_and_refunds_the_whole_batch(self):
        ok = SimpleNamespace(data=[SimpleNamespace(b64_json="AA==")])
        timeout = APITimeoutError(Request("POST", "https://provider.example/images"))
        image_api = SimpleNamespace(generate=AsyncMock(side_effect=[ok, timeout]))
        provider = Mock()
        provider.with_options.return_value = SimpleNamespace(images=image_api)
        payload = GenerateDemoImageRequest(image_prompt="Ink sketches", count=2)

        with (
            patch.object(crud, "openai_client", provider),
            patch.object(crud, "upload_image_bytes", return_value="demo-0"),
            patch.object(crud, "delete_media", new_callable=AsyncMock) as delete,
            patch.object(crud, "reserve_misc_credits", return_value=90),
            patch.object(crud, "refund_misc_credits") as refund,
        ):
            with self.assertRaises(HTTPException) as error:
                await crud.generate_demo_image(payload, SimpleNamespace(id="user"))

        self.assertEqual(error.exception.status_code, 504)
        delete.assert_awaited_once_with("demo-0", resource_type="image")
        refund.assert_called_once_with("user", 10)
        self.assertEqual(image_api.generate.await_count, 2)
