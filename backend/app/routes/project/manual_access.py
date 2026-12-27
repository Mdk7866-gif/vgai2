import hashlib
from typing import Literal, cast

from fastapi import HTTPException
from postgrest.exceptions import APIError

from app.supabase import supabase


def unlock(user_id: str, project_id: str, kind: Literal['llm', 'image'], content: str, cost: int) -> dict:
    # The receipt, account debit and project expense commit together, even on concurrent opens.
    try:
        result = supabase.rpc('unlock_manual', {
            'p_user_id': user_id, 'p_project_id': project_id, 'p_kind': kind,
            'p_key': hashlib.sha256(content.encode()).hexdigest(), 'p_cost': cost,
        }).execute()
    except APIError as exc:
        if 'INSUFFICIENT_CREDITS' in str(exc):
            raise HTTPException(402, f'Not enough credits. Unlocking these prompts costs {cost} credits.') from exc
        raise
    return cast(dict, result.data)
