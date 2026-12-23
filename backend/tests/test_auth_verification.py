import unittest
from types import SimpleNamespace
from unittest.mock import patch

import httpx
from fastapi import HTTPException
from fastapi.security import HTTPAuthorizationCredentials
from supabase_auth.errors import AuthApiError, AuthRetryableError

from app import auth

CREDENTIALS = HTTPAuthorizationCredentials(scheme="Bearer", credentials="fixture-token")


class AuthVerificationTests(unittest.IsolatedAsyncioTestCase):
    async def test_token_rejection_is_distinct_from_a_verification_outage(self):
        cases = (
            (AuthApiError("expired", 401, "bad_jwt"), 401),
            (AuthApiError("missing session", 400, "session_not_found"), 401),
            (AuthApiError("rate limit", 429, None), 503),
            (AuthRetryableError("gateway error", 502), 503),
            (httpx.ReadTimeout("timeout"), 503),
        )
        for error, status in cases:
            with (
                self.subTest(error=type(error).__name__, status=status),
                patch.object(auth.supabase.auth, "get_user", side_effect=error),
                patch.object(auth, "enforce_access") as enforce,
                self.assertRaises(HTTPException) as raised,
            ):
                await auth.get_current_user(CREDENTIALS)
            self.assertEqual(raised.exception.status_code, status)
            if status == 401:
                self.assertEqual(raised.exception.detail, "Invalid or expired authentication token")
            enforce.assert_not_called()

    async def test_verified_user_still_goes_through_access_control(self):
        user = SimpleNamespace(email="test@example.test")
        denied = HTTPException(status_code=403, detail={"code": "ACCESS_REVOKED"})
        with (
            patch.object(auth.supabase.auth, "get_user", return_value=SimpleNamespace(user=user)) as verify,
            patch.object(auth, "enforce_access", side_effect=denied) as enforce,
            self.assertRaises(HTTPException) as raised,
        ):
            await auth.get_current_user(CREDENTIALS)
        verify.assert_called_once_with(CREDENTIALS.credentials)
        enforce.assert_called_once_with(user.email)
        self.assertIs(raised.exception, denied)
