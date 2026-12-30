import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from langchain_core.messages import AIMessage

from app.routes import studio_help as route


class StudioHelpTests(unittest.TestCase):
    def setUp(self):
        app = FastAPI()
        app.include_router(route.router)
        app.dependency_overrides[route.get_current_user] = lambda: SimpleNamespace(id="user")
        self.app = app
        self.client = self.enterContext(TestClient(app))
        self.enterContext(patch.object(route, "settings", SimpleNamespace(CHATGPT_PAID_API_KEY="fixture")))
        self.reserve = self.enterContext(patch.object(route, "reserve_misc_credits", return_value=19))
        self.refund = self.enterContext(patch.object(route, "refund_misc_credits"))
        self.invoke = AsyncMock(return_value=AIMessage(content="AI Editor खोलें और किरदार का वर्णन करें।"))
        self.model = self.enterContext(patch.object(route, "ChatOpenAI", return_value=Mock(ainvoke=self.invoke)))

    def ask(self, **data):
        return self.client.post("/studio-help/messages", json={"question": "Character kaise banega?", **data})

    def test_reserves_two_credits_and_uses_only_bounded_public_context(self):
        response = self.ask(page="Characters", history=[{"question": "Can I make one?", "answer": "Yes, use the AI Editor."}])
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"answer": "AI Editor खोलें और किरदार का वर्णन करें।", "credits_remaining": 19})
        self.reserve.assert_called_once_with("user", 2, "asking vgAI2 Help")
        self.refund.assert_not_called()
        self.assertEqual(self.model.call_args.kwargs["model"], "gpt-6-luna")
        self.assertEqual(self.model.call_args.kwargs["max_retries"], 0)
        self.invoke.assert_awaited_once()
        messages = self.invoke.call_args.args[0]
        self.assertIn("Hinglish", messages[0].content)
        self.assertIn("Characters.", messages[0].content)
        self.assertEqual([m.type for m in messages], ["system", "human", "ai", "human"])
        self.assertEqual(messages[-1].content, "Character kaise banega?")

    def test_project_folder_help_contains_current_workflows(self):
        response = self.ask(question="How do I reuse assets?", page="Project folders")
        self.assertEqual(response.status_code, 200)
        prompt = self.invoke.call_args.args[0][0].content
        self.assertIn("Project folders.", prompt)
        self.assertIn("creates independent assets and images", prompt)
        self.assertIn("ZIP contains the saved context", prompt)
        self.assertIn("Copy image or Download image for the start frame", prompt)
        self.assertIn("Delete project and all contents", prompt)
        self.assertNotIn("choose or create another folder to move them", prompt)

    def test_invalid_payloads_do_not_reserve_or_invoke(self):
        for data in (
            {"question": "  "}, {"question": "q" * 1201}, {"page": "/project_folder/private-id"},
            {"history": [{"question": "Q", "answer": "A"}] * 4}, {"model": "gpt-6.2-sol"},
        ):
            with self.subTest(data=data):
                self.assertEqual(self.ask(**data).status_code, 422)
        self.reserve.assert_not_called()
        self.invoke.assert_not_awaited()

    def test_unauthenticated_or_insufficient_balance_does_not_invoke(self):
        self.app.dependency_overrides.clear()
        self.assertEqual(self.ask().status_code, 401)
        self.reserve.assert_not_called()
        self.app.dependency_overrides[route.get_current_user] = lambda: SimpleNamespace(id="user")
        self.reserve.side_effect = HTTPException(status_code=402, detail="Not enough credits")
        self.assertEqual(self.ask().status_code, 402)
        self.invoke.assert_not_awaited()
        self.refund.assert_not_called()

    def test_failure_and_empty_answer_refund_without_retries(self):
        self.invoke.side_effect = [RuntimeError("private provider detail"), AIMessage(content="  ")]
        for _ in range(2):
            with self.assertLogs(route.logger.name, level="WARNING"):
                response = self.ask()
            self.assertEqual(response.status_code, 502)
            self.assertIn("refunded", response.json()["detail"])
            self.assertNotIn("private provider detail", response.text)
        self.assertEqual(self.invoke.await_count, 2)
        self.assertEqual([call.args for call in self.refund.call_args_list], [("user", 2), ("user", 2)])
