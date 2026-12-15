import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
from uuid import uuid4

from fastapi import HTTPException

from app.routes import library_chats


class LibraryChatLanguageTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.user = SimpleNamespace(id=str(uuid4()))
        self.chat_id = uuid4()
        self.chat = {
            "draft": {"name": "Woodland", "description": "Soft daylight.", "image_prompt": "An ink drawing."},
            "messages": [],
        }
        self.enterContext(patch.object(library_chats, "settings", SimpleNamespace(CHATGPT_PAID_API_KEY="fixture")))
        self.enterContext(patch.object(library_chats, "_claim", return_value=self.chat))
        self.finish = self.enterContext(patch.object(library_chats, "_finish", side_effect=lambda chat, fields: fields))
        self.release = self.enterContext(patch.object(library_chats, "_release"))
        self.enterContext(patch.object(library_chats, "reserve_misc_credits", return_value=9))
        self.refund = self.enterContext(patch.object(library_chats, "refund_misc_credits"))
        model = self.enterContext(patch.object(library_chats, "ChatOpenAI"))
        self.invoke = AsyncMock()
        model.return_value.with_structured_output.return_value.ainvoke = self.invoke

    def style_change(self, summary: str, image_prompt: str) -> library_chats.StyleChanges:
        return library_chats.StyleChanges(
            summary=summary, image_prompt=image_prompt, name=None, description=None, animation_prompt=None,
            scene_density=None, aspect_ratio=None, best_for=None, youtube_title_description_tags_prompt=None,
            youtube_thumbnail_image_prompt=None,
        )

    async def test_keeps_hinglish_request_and_hindi_reply_outside_style_fields(self):
        request = "Lighting thodi warm karo, ink drawing waise hi rakho."
        summary = "रोशनी को थोड़ा गर्म कर दिया।"
        prompt = "Use warm amber lighting and retain the existing ink-drawing technique."
        self.invoke.return_value = self.style_change(summary, prompt)
        response = await library_chats.send_edit(
            "style", self.chat_id, library_chats.SendEdit(revision=0, instruction=request), self.user,
        )
        saved = response["chat"]
        self.assertEqual(saved["messages"][0]["content"], request)
        self.assertEqual(saved["messages"][1]["content"], summary)
        self.assertEqual(saved["draft"]["image_prompt"], prompt)
        self.assertEqual(saved["draft"]["description"], self.chat["draft"]["description"])
        self.refund.assert_not_called()

    async def test_non_latin_template_text_is_not_saved_and_edit_is_refunded(self):
        for invalid_prompt in ("गर्म और सुनहरी रोशनी", "暖かい光", "Use these digits: १२३"):
            with self.subTest(prompt=invalid_prompt):
                self.invoke.return_value = self.style_change("Lighting change.", invalid_prompt)
                with self.assertRaises(HTTPException) as error:
                    await library_chats.send_edit(
                        "style", self.chat_id, library_chats.SendEdit(revision=0, instruction="Make it warmer."), self.user,
                    )
                self.assertEqual(error.exception.status_code, 502)
        self.finish.assert_not_called()
        self.assertEqual(self.refund.call_count, 3)
        self.refund.assert_called_with(self.user.id, 1)
        self.assertEqual(self.release.call_count, 3)

    async def test_does_not_apply_style_language_rule_to_character_edits(self):
        description = "पीला कोट पहने एक यात्री।"
        self.invoke.return_value = library_chats.CharacterChanges(summary="कोट बदल दिया।", name=None, description=description)
        response = await library_chats.send_edit(
            "character", self.chat_id, library_chats.SendEdit(revision=0, instruction="पीला कोट पहना दो।"), self.user,
        )
        self.assertEqual(response["chat"]["draft"]["description"], description)
