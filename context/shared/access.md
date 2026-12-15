# Shared access and support

Paths start at the named repo. This is a two-sided contract: **admin writes the rules; customer enforces them**.

## Access

`vgai2admin/backend/app/routes/accesscontrol/crud.py` maintains singleton `access_system_settings` and `access_control_list`. Trim and lowercase email, not user ID; rules can predate signup. `allowed_all` blocks restricted addresses, `allowed_only` admits only allowed addresses. The inactive list has no effect. Check switch impact and refuse switching to an empty allowlist (409). Restriction does not delete data. A restricted-list note can be shown to the blocked customer; never use it for private notes.

Supabase Google OAuth can complete before authorization. `vgai2/backend/app/auth.py` calls `access_control.py` for protected requests including `/users/sync`. The short in-process cache means changes need not appear instantly; lookup exceptions currently fail open. `403 ACCESS_REVOKED` carries mode and optional reason, not a retryable 401. Customer `lib/api.ts` and the sign-in sync dispatch `vgai:access-revoked`; `AuthContext` signs out and shows an acknowledgement dialog. `GET /users/access_status` exposes mode, not lists.

## Invitations

Only signed-out visitors in invite-only mode see the request form on Home. Customer `POST /access-requests/` is public and checks the mode. One normalized email maps to one request; denied requests may return to pending. Pending and approved submissions are idempotent. Admin `/useraccessrequest` uses `/admin/access_requests/`: approval adds the allowed entry; denial doesn't revoke existing access. Only reviewed history may be deleted. Removing approved history does not remove permission; use the ACL.

## Support

Customer `POST /contact/submit` stays available signed out or revoked. Attach user ID best-effort; don't enforce login. `contact_submissions` keeps the supplied name, contact (email or mobile), issue and optional screenshot even if a user is deleted (`ON DELETE SET NULL`). Admin handles triage; there is no automatic email or customer ticket list.

**Check with fixtures:** both modes, mixed-case emails, authenticated-but-blocked sessions, denied resubmission, reviewed deletion, and signed-out support. Don't toggle the shared mode to test.
