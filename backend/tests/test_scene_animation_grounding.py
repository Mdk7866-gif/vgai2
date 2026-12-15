import unittest
from contextlib import contextmanager
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

from fastapi import HTTPException

from app.routes.project import animationgeneration as route
from app.schemas.scene import GenerateSceneAnimationRequest

FRAME = "https://example.test/scene.png"
MOTION = "Lisa sings, Alex walks, Raju dances, and Sam waves. Keep the camera still."
BRIEF = "Lisa wears blue, Alex wears red, Raju wears a hat, and Sam holds an umbrella."
GROUNDED = (
    "The woman in blue sings. The man in red walks. The man in the hat dances. "
    "The person with the umbrella waves. Keep the camera still."
)


class SceneAnimationGroundingTests(unittest.IsolatedAsyncioTestCase):
    async def test_grounding_sees_the_actual_first_frame_and_both_prompts(self):
        with patch.object(route, "ChatOpenAI") as model:
            invoke = AsyncMock(return_value=route._GroundedAnimationPrompt(animation_prompt=GROUNDED))
            model.return_value.with_structured_output.return_value.ainvoke = invoke
            self.assertEqual(await route._ground_animation_prompt(FRAME, MOTION, BRIEF), GROUNDED)
        content = invoke.await_args.args[0][1].content
        self.assertIn(MOTION, content[0]["text"])
        self.assertIn(BRIEF, content[0]["text"])
        self.assertEqual(content[1]["image_url"]["url"], FRAME)

    async def test_video_receives_grounded_prompt_without_overwriting_saved_motion(self):
        with self.mock_route() as mocks:
            mocks["generate_video_from_image_url"].side_effect = HTTPException(502, "fixture stop")
            with self.assertRaises(HTTPException):
                await self.run_route()
            mocks["_ground_animation_prompt"].assert_awaited_once_with(FRAME, MOTION, BRIEF)
            self.assertEqual(mocks["generate_video_from_image_url"].await_args.args[1:3], (FRAME, GROUNDED))
            self.assertEqual(mocks["_finish_generation"].call_args.args[3], {"animation_status": "failed"})

    async def test_cancelled_or_superseded_during_grounding_refunds_without_video(self):
        with self.mock_route(active=False) as mocks, self.assertRaises(HTTPException) as raised:
            await self.run_route()
        self.assertEqual(raised.exception.status_code, route.CANCELLED_STATUS)
        mocks["generate_video_from_image_url"].assert_not_awaited()
        mocks["refund_project_credits"].assert_called_once()

    async def test_grounding_failure_refunds_without_video(self):
        with self.mock_route() as mocks:
            mocks["_ground_animation_prompt"].side_effect = ValueError("fixture failure")
            with self.assertRaises(HTTPException) as raised:
                await self.run_route()
            self.assertEqual(raised.exception.status_code, 502)
            mocks["generate_video_from_image_url"].assert_not_awaited()
            mocks["refund_project_credits"].assert_called_once()

    @staticmethod
    @contextmanager
    def mock_route(active=True):
        scene = {
            "id": "scene", "project_id": "project", "generated_image_url": FRAME,
            "scene_animation_prompt": MOTION, "scene_image_prompt": BRIEF,
        }
        project = {"id": "project", "name": "Fixture", "animation_model_id": "base"}
        query = Mock()
        query.select.return_value = query
        query.eq.return_value = query
        query.execute.return_value.data = [{"id": "scene"}] if active else []
        mocks = dict(
            _get_owned_scene=Mock(return_value=scene), _get_owned_project=Mock(return_value=project),
            reserve_project_credits=Mock(return_value=80), refund_project_credits=Mock(),
            _start_generation=Mock(return_value="token"), _finish_generation=Mock(),
            _ground_animation_prompt=AsyncMock(return_value=GROUNDED), generate_video_from_image_url=AsyncMock(),
            supabase=Mock(**{"table.return_value": query}),
        )
        with patch.multiple(route, **mocks):
            yield mocks

    @staticmethod
    async def run_route():
        request = Mock(is_disconnected=AsyncMock(return_value=False))
        return await route.generate_scene_animation(
            GenerateSceneAnimationRequest(scene_id="scene"), request, SimpleNamespace(id="user"),
        )
