import unittest
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4

from fastapi import FastAPI
from fastapi.testclient import TestClient
from postgrest.exceptions import APIError

from app.routes.project import folders


class ProjectFolderDeletionTests(unittest.TestCase):
    def setUp(self):
        self.owner, self.folder = str(uuid4()), str(uuid4())
        application = FastAPI()
        application.include_router(folders.router)
        application.dependency_overrides[folders.get_current_user] = lambda: SimpleNamespace(id=self.owner)
        self.client = self.enterContext(TestClient(application))
        self.path = f"/folders/{self.folder}/delete-all"
        self.db = self.enterContext(patch.object(folders, "supabase"))
        self.assets = self.enterContext(patch.object(folders, "cleanup_images"))
        self.videos = self.enterContext(patch.object(folders, "delete_project_media"))
        self.chats = self.enterContext(patch.object(folders, "_delete_chat_images"))

    def test_deletes_and_cleans_only_the_database_returned_media(self):
        visible, hidden, chat = [str(uuid4()) for _ in range(3)]
        self.db.rpc.return_value.execute.return_value.data = {
            "video_ids": [visible, hidden], "chat_ids": [chat], "asset_urls": ["owned-reference"],
        }
        result = self.client.post(self.path, json={"confirmation": "Old project"})
        self.assertEqual(result.status_code, 204, result.text)
        self.db.rpc.assert_called_once_with("delete_project_with_contents", {
            "p_owner": self.owner, "p_folder": self.folder, "p_confirmation": "Old project",
        })
        self.assets.assert_awaited_once_with(self.owner, self.folder, ["owned-reference"])
        self.assertEqual([call.args for call in self.videos.call_args_list], [(self.owner, visible), (self.owner, hidden)])
        self.chats.assert_called_once_with(self.owner, chat)

    def test_rejected_delete_never_touches_media(self):
        self.assertEqual(self.client.post(self.path, json={}).status_code, 422)
        self.assertEqual(self.client.post(self.path, json={"confirmation": "", "owner": "other"}).status_code, 422)
        self.db.rpc.assert_not_called()
        for code, status in (("FOLDER_NOT_FOUND", 404), ("FOLDER_CONFIRMATION_MISMATCH", 409), ("FOLDER_CHAT_BUSY", 409)):
            self.db.rpc.return_value.execute.side_effect = APIError({"message": code, "code": "P0001"})
            self.assertEqual(self.client.post(self.path, json={"confirmation": "Old project"}).status_code, status)
        self.assets.assert_not_called()
        self.videos.assert_not_called()
        self.chats.assert_not_called()
