# Shared database and cross-repo checklist

`vgai2` (customer) and `vgai2admin` (operator) are **separate Git repositories**, normally siblings under `~/projects/other_websites/`. Both read and write one Supabase Postgres database and Cloudinary account. A local server is not a sandbox. Keep the admin private. Do not copy `.env` files into context or output.

## Which source answers which question?

- [Customer SQL snapshot](../../vgaidatabase.sql): full schema, indexes, foreign keys, RLS and RPC definitions for fresh setup. Not an upgrade script. Never replay over an existing database.
- Maintain **only the SQL snapshot** for both apps. Generate DBML or diagram layouts locally from SQL only when requested. Do not commit generated diagrams or use them to reconstruct PostgreSQL functions, policies or constraints.
- [Admin migration ledger](../../../vgai2admin/migration/README.md): incremental order and last recorded application status. [Older customer migrations](../../migration/) cover credits/tokens and style extras. Neither backend's REST client applies DDL. A committed file does not prove the live database has it.
- For actual usage inspect `backend/app/routes/`, `backend/app/schemas/` and `frontendweb/src/types/` **in the affected app(s)**. Data shared in storage does not mean identical public and privileged responses.

## Folder rollout

Run pending [010](../../../vgai2admin/migration/010_video_folders.sql) then [011](../../../vgai2admin/migration/011_visual_sheets.sql) during a coordinated customer app update. Existing `projects` IDs remain the video workspace IDs consumed by both apps. `folder_id` becomes mandatory, so stop old customer writes during the migration and do not reopen them until both updated customer services are ready. 011 preserves library IDs while suffixing later duplicates. Neither migration deletes Cloudinary files or resets customer data. The admin's read-only project lookup can continue using `projects` IDs.

Project libraries require [012](../../../vgai2admin/migration/012_folder_asset_libraries.sql) after 011. Pause customer and admin writes, verify the target schema and back up, then run 012 from the Supabase SQL Editor. Roll out the folder-scoped customer services and the admin legacy-image guard before resuming writes. The one-time backfill puts personal assets and older chats in **My Existing Assets** (suffixing conflicts), copies prior folder selections and text overrides into those projects, and keeps explicitly linked chats with their folders when valid. The migration retains legacy rows/URLs and does not rewrite videos, scenes, credit records, or Cloudinary files. Verify folder/default counts, representative videos, and chat history before reopening writes.

Complete project deletion requires [013](../../../vgai2admin/migration/013_delete_project_with_contents.sql) after 012. The migration itself deletes no rows; it installs the service-role-only operation and enforces folder ownership for new chat references. Applying 013 does not require rerunning 012.

The three-image gallery release requires [014](../../../vgai2admin/migration/014_reference_galleries.sql). It widens the folder asset and video snapshot constraints and adds a version to video sheets for stale-edit protection. It does not change existing gallery URLs, scene links, or the legacy personal/starter limits. No admin application change is required.

Apply [015](../../../vgai2admin/migration/015_welcome_bonus_30_credits.sql) for the 30-credit new-account bonus. It supersedes the 005 welcome routine, ensures the grant-audit prerequisites, and makes the RPC service-role only. It does not credit existing users again or change their recorded grants. Do not replay 005 afterward.

## When a change crosses the boundary

1. Identify writers, readers and data owners. See [access](access.md), [catalogs](catalogs.md), [media](media.md) and [ledger](ledger.md) as relevant. Read the other repository's AGENTS before modifying it. Don't expand a purely local edit unnecessarily.
2. For a schema change create **one** numbered, idempotent migration under `vgai2admin/migration/`. Add a pending entry to its README. Update `vgai2/vgaidatabase.sql`, including constraints, functions, indexes and references. Plan for existing rows, rollout order and compatibility with the other app.
3. Test both halves with isolated fixtures. Use a disposable database for SQL verification. Application to the shared project is a separate manual Supabase SQL Editor step; mark applied only with evidence. Don't infer live state from source.
4. Edit the single owning shared guide here. Update app-specific guides only for changes to their own behavior. Verify relative links from both working directories. Keep commits separate and flag any missing checkout, unavailable verification or outstanding operator step.
