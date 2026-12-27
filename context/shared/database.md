# Shared database and cross-repo checklist

`vgai2` (customer) and `vgai2admin` (operator) are **separate Git repositories**, normally siblings under `~/projects/other_websites/`. Both read and write one Supabase Postgres database and Cloudinary account. A local server is not a sandbox. Keep the admin private. Do not copy `.env` files into context or output.

## Which source answers which question?

- [Customer SQL snapshot](../../vgaidatabase.sql): full schema, indexes, foreign keys, RLS and RPC definitions for fresh setup. Not an upgrade script. Never replay over an existing database.
- Maintain **only the SQL snapshot** for both apps. Generate DBML or diagram layouts locally from SQL only when requested. Do not commit generated diagrams or use them to reconstruct PostgreSQL functions, policies or constraints.
- [Admin migration ledger](../../../vgai2admin/migration/README.md): incremental order and last recorded application status. [Older customer migrations](../../migration/) cover credits/tokens and style extras. Neither backend's REST client applies DDL. A committed file does not prove the live database has it.
- For actual usage inspect `backend/app/routes/`, `backend/app/schemas/` and `frontendweb/src/types/` **in the affected app(s)**. Data shared in storage does not mean identical public and privileged responses.

## Folder rollout

Run pending [010](../../../vgai2admin/migration/010_video_folders.sql) then [011](../../../vgai2admin/migration/011_visual_sheets.sql) during a coordinated customer app update. Existing `projects` IDs remain the video workspace IDs consumed by both apps. `folder_id` becomes mandatory, so stop old customer writes during the migration and do not reopen them until both updated customer services are ready. 011 preserves library IDs while suffixing later duplicates. Neither migration deletes Cloudinary files or resets customer data. The admin's read-only project lookup can continue using `projects` IDs.

## When a change crosses the boundary

1. Identify writers, readers and data owners. See [access](access.md), [catalogs](catalogs.md), [media](media.md) and [ledger](ledger.md) as relevant. Read the other repository's AGENTS before modifying it. Don't expand a purely local edit unnecessarily.
2. For a schema change create **one** numbered, idempotent migration under `vgai2admin/migration/`. Add a pending entry to its README. Update `vgai2/vgaidatabase.sql`, including constraints, functions, indexes and references. Plan for existing rows, rollout order and compatibility with the other app.
3. Test both halves with isolated fixtures. Use a disposable database for SQL verification. Application to the shared project is a separate manual Supabase SQL Editor step; mark applied only with evidence. Don't infer live state from source.
4. Edit the single owning shared guide here. Update app-specific guides only for changes to their own behavior. Verify relative links from both working directories. Keep commits separate and flag any missing checkout, unavailable verification or outstanding operator step.
