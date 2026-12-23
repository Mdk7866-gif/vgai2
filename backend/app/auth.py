import logging

from fastapi import Depends, HTTPException, status
from fastapi.concurrency import run_in_threadpool
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from supabase_auth.errors import AuthApiError, AuthInvalidJwtError, AuthSessionMissingError
from supabase_auth.types import User

from app.access_control import enforce_access
from app.supabase import supabase

bearer_scheme = HTTPBearer()
logger = logging.getLogger(__name__)


def _invalid_token() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Invalid or expired authentication token",
        headers={"WWW-Authenticate": "Bearer"},
    )


def _verification_unavailable(exc: Exception) -> HTTPException:
    # Don't log the upstream exception body or bearer token.
    logger.warning("Supabase user verification failed: %s (status=%s)", type(exc).__name__, getattr(exc, "status", None))
    return HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail="Sign-in verification is temporarily unavailable. Please try again shortly.",
    )


async def get_current_user(
    credentials: HTTPAuthorizationCredentials = Depends(bearer_scheme),
) -> User:
    """Verifies the Supabase-issued access token and returns the authenticated user."""
    try:
        response = await run_in_threadpool(supabase.auth.get_user, credentials.credentials)
    except (AuthInvalidJwtError, AuthSessionMissingError) as exc:
        raise _invalid_token() from exc
    except AuthApiError as exc:
        if exc.status in {401, 403} or exc.code in {"bad_jwt", "session_not_found", "session_expired", "user_not_found"}:
            raise _invalid_token() from exc
        raise _verification_unavailable(exc) from exc
    except Exception as exc:
        raise _verification_unavailable(exc) from exc

    if response is None or response.user is None:
        raise _invalid_token()

    # Every authenticated request goes through this dependency (including
    # /users/sync, called right after login), so this is both the login-time
    # rejection and the ongoing per-request enforcement in one place.
    enforce_access(response.user.email)

    return response.user
