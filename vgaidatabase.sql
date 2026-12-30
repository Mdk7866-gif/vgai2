-- ======================================
-- vgAI Database Schema
-- Canonical schema snapshot for vgai2 and vgai2admin (fresh setup only).
-- Run this in the Supabase SQL Editor (SQL Editor -> New query -> paste -> Run)
-- ======================================

create extension if not exists "pgcrypto";

-- ==========================
-- Enums
-- ==========================

create type scene_density as enum ('small', 'medium', 'high');
create type generation_status as enum ('pending', 'generating', 'completed', 'failed');
create type payment_status as enum ('pending', 'success', 'failed', 'refunded');
create type content_type as enum ('long_videos', 'short_videos');

-- Used by the vgai2admin portal's access control (see the access_control_list /
-- access_system_settings tables below). Enforced by *this* app's backend on
-- every authenticated request, not only at login.
create type access_list_type as enum ('allowed', 'restricted');
create type access_system_mode as enum ('allowed_all', 'allowed_only');

-- ==========================
-- Tables
-- ==========================

-- users.id is the Supabase Auth user id (Google login is the only sign-up
-- path), so it references auth.users directly instead of generating its own.
create table users (
  id uuid primary key references auth.users (id) on delete cascade,

  name varchar(200),
  email varchar(255) not null unique,
  profile_image_url text,

  current_credit_balance numeric not null default 0,
  miscellaneous_credit_spent numeric not null default 0,

  created_at timestamp not null default now(),
  updated_at timestamp not null default now()
);

create table project_expence_tracker (
  id uuid primary key default gen_random_uuid(),

  user_id uuid not null references users (id) on delete cascade,

  -- No FK to projects on purpose: spend history must survive project deletion.
  project_id uuid not null,
  project_name varchar(200) not null,

  llm_credit_spent numeric not null default 0,
  image_credit_spent numeric not null default 0,
  animation_credit_spent numeric not null default 0,
  voiceover_credit_spent numeric not null default 0,

  -- Per-project counterpart to users.miscellaneous_credit_spent. The two are
  -- disjoint by convention, not by constraint: a project-scoped miscellaneous
  -- spend books here (add_project_expense(..., 'miscellaneous', ...)) with
  -- spend_credits(..., p_track_miscellaneous => false), a non-project one does
  -- the reverse. Counting a spend in both would double it in /profile's totals.
  miscellaneous_credit_spent numeric not null default 0,

  created_at timestamp not null default now(),
  updated_at timestamp not null default now()
);

create table projects (
  id uuid primary key default gen_random_uuid(),

  user_id uuid not null references users (id) on delete cascade,

  name varchar(200) not null,
  script text,

  is_liked boolean not null default false,
  -- A per-user organizational preference. Hidden projects remain intact and
  -- can be restored from the sidebar's collapsed Hidden Projects section.
  is_hidden boolean not null default false,

  llm_model_id varchar(200),
  image_model_id varchar(200),
  animation_model_id varchar(200),

  snapshot_styletemplate_name varchar(200),
  snapshot_styletemplate_image_prompt text,
  snapshot_styletemplate_animation_prompt text,
  snapshot_styletemplate_youtube_title_description_tags_prompt text,
  snapshot_styletemplate_youtube_thumbnail_image_prompt text,
  snapshot_styletemplate_description text,
  snapshot_styletemplate_image_aspect_ratio text,
  snapshot_styletemplate_video_aspect_ratio text,
  snapshot_styletemplate_scene_density scene_density,

  thumbnail_prompt text,
  thumbnail_image_url text,

  -- See scenes.image_generation_token below.
  thumbnail_generation_token uuid,

  title_of_video text,
  description_of_video text,
  tags_of_video text,

  vo_voice_id text default '95etAma035P6Ys5iv7Oo',
  vo_model_id text default 'eleven_multilingual_v2',
  vo_stability numeric default 40,
  vo_similarity numeric default 70,
  vo_style numeric default 30,
  vo_speaker_boost boolean default true,
  vo_speed numeric default 0.88,

  created_at timestamp not null default now(),
  updated_at timestamp not null default now()
);

-- If projects already exists in your Supabase project from before the 3
-- style-template aspect-ratio/scene-density snapshot columns were added, run
-- this instead of the create table above (it will fail on an existing table):
--   alter table projects add column snapshot_styletemplate_image_aspect_ratio text;
--   alter table projects add column snapshot_styletemplate_video_aspect_ratio text;
--   alter table projects add column snapshot_styletemplate_scene_density scene_density;
--   alter table projects add column is_hidden boolean not null default false;

create table style_templates (
  id uuid primary key default gen_random_uuid(),

  user_id uuid not null references users (id) on delete cascade,

  name varchar(200) not null,
  is_default boolean not null default false,

  image_prompt text not null,
  animation_prompt text not null,
  youtube_title_description_tags_prompt text,
  youtube_thumbnail_image_prompt text,

  scene_density scene_density not null default 'small',
  image_aspect_ratio text not null,
  video_aspect_ratio text not null,
  description text not null,

  -- Both optional, set from the form's Advanced Settings section.
  -- best_for: content niches this style suits, e.g. 'History, biography,
  -- philosophy'. User-facing only — the scene-splitting brief is in description.
  -- demo_image_url: Cloudinary sample frame, previewed on the template card so
  -- a large library is scannable visually rather than by prompt text.
  best_for text,
  demo_image_url text,
  demo_image_urls text[] not null default '{}' constraint style_templates_demo_gallery_limit
    check (cardinality(demo_image_urls) <= 4),

  created_at timestamp not null default now(),
  updated_at timestamp not null default now()
);

-- If style_templates already exists in your Supabase project from before
-- best_for / demo_image_url were added, run vgaidatabase_migration_styletemplate_extras.sql
-- instead of the create table above (it will fail on an existing table).

-- Partial index: only one default style template per user.
create unique index idx_user_default_style
  on style_templates (user_id)
  where is_default = true;

create table characters (
  id uuid primary key default gen_random_uuid(),

  user_id uuid not null references users (id) on delete cascade,
  is_default boolean not null default false,

  name varchar(200) not null,
  description text not null,
  character_sheet_url text not null,

  created_at timestamp not null default now(),
  updated_at timestamp not null default now()
);

-- Keep the legacy cover compatible with ordered personal preview galleries.
create or replace function public.sync_personal_style_gallery()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if new.demo_image_urls is not distinct from old.demo_image_urls
       and new.demo_image_url is distinct from old.demo_image_url then
      new.demo_image_urls := array_remove(new.demo_image_urls, old.demo_image_url);
      if nullif(new.demo_image_url, '') is not null then
        new.demo_image_urls := array_prepend(new.demo_image_url, array_remove(new.demo_image_urls, new.demo_image_url));
      end if;
    end if;
  elsif cardinality(new.demo_image_urls) = 0 and nullif(new.demo_image_url, '') is not null then
    new.demo_image_urls := array[new.demo_image_url];
  end if;
  new.demo_image_url := new.demo_image_urls[1];
  return new;
end;
$$;

create trigger sync_personal_style_gallery before insert or update on public.style_templates
for each row execute function public.sync_personal_style_gallery();

create or replace function public.touch_library_asset()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := timezone('UTC', clock_timestamp());
  return new;
end;
$$;

create trigger touch_library_asset before update on public.style_templates
for each row execute function public.touch_library_asset();
create trigger touch_library_asset before update on public.characters
for each row execute function public.touch_library_asset();

create table public.library_ai_chats (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  kind text not null constraint library_ai_chats_kind_check check (kind in ('style', 'character', 'workspace')),
  title text not null check (char_length(title) between 1 and 200),
  source_id uuid,
  source_updated_at timestamp,
  draft jsonb not null check (jsonb_typeof(draft) = 'object'),
  messages jsonb not null default '[]' check (jsonb_typeof(messages) = 'array'),
  revision integer not null default 0 check (revision >= 0),
  busy_until timestamptz,
  updated_at timestamptz not null default now()
);

create index library_ai_chats_user_kind_recent
  on public.library_ai_chats (user_id, kind, updated_at desc, id desc);
create index library_ai_chats_user_recent
  on public.library_ai_chats (user_id, updated_at desc, id desc);
alter table public.library_ai_chats enable row level security;
revoke all on public.library_ai_chats from public, anon, authenticated;
grant select, insert, update, delete on public.library_ai_chats to service_role;

create table script_templates (
  id uuid primary key default gen_random_uuid(),

  user_id uuid not null references users (id) on delete cascade,

  category varchar(200) not null,
  topic_description text not null,
  script_description text not null,
  content_type content_type not null default 'long_videos',
  target_country varchar(200) not null,
  script_word_length varchar(20) not null,

  -- false = auto-created behind a "Get Top 10 Viral Topics" / generate call the
  -- user never explicitly saved; true = user clicked "Save as Template". The
  -- "My Templates" list only shows is_saved = true rows.
  is_saved boolean not null default false,

  created_at timestamp not null default now(),
  updated_at timestamp not null default now()
);

-- If script_templates already exists in your Supabase project from before
-- target_country/script_word_length/is_saved were added, run this instead of
-- the create table above (it will fail on an existing table):
--   alter table script_templates add column target_country varchar(200) not null default '';
--   alter table script_templates add column script_word_length varchar(20) not null default '';
--   alter table script_templates alter column target_country drop default;
--   alter table script_templates alter column script_word_length drop default;
--   alter table script_templates add column is_saved boolean not null default true;
-- (default true on backfill so your existing rows -- all of which you saved
-- deliberately before is_saved existed -- keep showing up in "My Templates";
-- the column's default for *new* rows going forward is false, set above.)

create table researched_topics (
  id uuid primary key default gen_random_uuid(),

  script_template_id uuid not null references script_templates (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,

  -- 1-10, one slot per topic in a "Get Top 10 Viral Topics" batch. Re-researching
  -- the same script_template updates these 10 rows in place rather than creating
  -- new ones, so a template always has at most 10 researched_topics rows.
  topic_number int not null,

  topic_name varchar(300) not null,
  brief_description text not null,

  created_at timestamp not null default now(),
  updated_at timestamp not null default now(),

  unique (script_template_id, topic_number)
);

create table generated_scripts (
  id uuid primary key default gen_random_uuid(),

  script_template_id uuid not null references script_templates (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,

  -- Denormalized, not a FK to researched_topics -- a script must survive even
  -- after its originating topic batch gets replaced by a later research call.
  topic_name text not null,
  script_text text not null,

  -- Characters involved, serialized as delimited text (characters joined by
  -- "|||", each character's fields joined by "::") and parsed back into
  -- structured objects by the backend on read.
  character_involved text,

  created_at timestamp not null default now(),
  updated_at timestamp not null default now()
);

create table project_characters (
  id uuid primary key default gen_random_uuid(),

  project_id uuid not null references projects (id) on delete cascade,

  snapshot_name varchar(200) not null,
  snapshot_description text not null,
  snapshot_character_sheet_url text not null,

  created_at timestamp not null default now(),
  updated_at timestamp not null default now()
);

create table scenes (
  id uuid primary key default gen_random_uuid(),

  project_id uuid not null references projects (id) on delete cascade,

  scene_number int not null,
  scene_text text not null,

  scene_image_prompt text,
  scene_animation_prompt text,

  generated_image_url text,
  generated_animation_url text,

  image_status generation_status not null default 'pending',
  animation_status generation_status not null default 'pending',

  -- Stamped with a fresh uuid when a generation starts. The write-back at the end
  -- of generation is guarded on the token still matching, so a generation the user
  -- cancelled -- or one superseded by a later click after they edited the prompt --
  -- can never land its stale image/animation on top of the newer one.
  image_generation_token uuid,
  animation_generation_token uuid,

  created_at timestamp not null default now(),
  updated_at timestamp not null default now(),

  unique (project_id, scene_number)
);

create table scene_characters (
  id uuid primary key default gen_random_uuid(),

  scene_id uuid not null references scenes (id) on delete cascade,
  project_character_id uuid not null references project_characters (id) on delete cascade,

  created_at timestamp not null default now(),
  updated_at timestamp not null default now(),

  unique (scene_id, project_character_id)
);

create table project_voiceovers (
  id uuid primary key default gen_random_uuid(),

  project_id uuid not null references projects (id) on delete cascade,

  voiceover_number int not null,
  voiceover_url text not null,

  created_at timestamp not null default now(),
  updated_at timestamp not null default now(),

  unique (project_id, voiceover_number)
);

create table credit_topups (
  id uuid primary key default gen_random_uuid(),

  user_id uuid not null references users (id) on delete cascade,

  razorpay_order_id varchar(255) not null unique,
  razorpay_payment_id varchar(255),
  razorpay_signature text,

  amount_paid numeric not null,
  currency varchar(10) not null default 'INR',

  credits_added numeric not null,
  credits_balance_after numeric not null,

  payment_status payment_status not null default 'pending',

  created_at timestamp not null default now(),
  updated_at timestamp not null default now()
);

-- ==========================
-- vgai2admin (shared DB)
-- ==========================
-- Both applications use these tables. See context/shared/ for the access,
-- grant, catalog and support contracts and ../vgai2admin/migration/ for upgrades.

-- One table for both email lists rather than separate allowed_users /
-- restricted_users tables -- identical columns and CRUD, and one admin popup
-- component serves both. Entries are emails, not user ids, so an address can be
-- listed before that person ever signs up. Stored lowercased/trimmed: Google
-- addresses are case-insensitive, so Foo@gmail.com must block foo@gmail.com.
create table access_control_list (
  id uuid primary key default gen_random_uuid(),

  email varchar(255) not null,
  list_type access_list_type not null,

  note text,

  created_at timestamp not null default now(),

  unique (email, list_type)
);

create index idx_acl_lookup on access_control_list (list_type, email);

-- Singleton -- the check constraint makes a second row impossible, so the
-- active mode is never ambiguous. Read on every authenticated request rather
-- than only at login: a JWT issued before a user was restricted stays valid
-- until it expires, so a login-only check would let an already-signed-in user
-- keep working indefinitely.
create table access_system_settings (
  id int primary key default 1 check (id = 1),
  mode access_system_mode not null default 'allowed_all',
  updated_at timestamp not null default now()
);

insert into access_system_settings (id, mode) values (1, 'allowed_all');

-- Access requests submitted from vgAI's public home page while the site is in
-- allowed_only mode. Approval also adds the email to access_control_list.
create table user_access_requests (
  id uuid primary key default gen_random_uuid(),
  email varchar(320) not null unique,
  purpose text,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'denied')),
  requested_at timestamp not null default now(),
  reviewed_at timestamp,
  updated_at timestamp not null default now()
);

create index idx_user_access_requests_status
  on user_access_requests (status, requested_at desc);

create index idx_user_access_requests_requested
  on user_access_requests (requested_at desc);

-- Admin-granted free credits. Deliberately not extra credit_topups rows: that
-- table requires a unique razorpay_order_id, so a grant would need a fabricated
-- one polluting payment history and Razorpay reconciliation. Keeping them apart
-- also keeps "total purchased" honest -- a granted credit isn't a bought one.
-- The balance change goes through refund_credits() (an unguarded increment,
-- exactly a grant) so a concurrent generation can't clobber it; this is the
-- audit trail.
create table admin_credit_grants (
  id uuid primary key default gen_random_uuid(),

  user_id uuid not null references users (id) on delete cascade,

  credits_granted numeric not null check (credits_granted > 0),
  credits_balance_after numeric not null,

  reason text,

  -- `welcome` is the automatic, one-time new-account bonus. `admin` is a
  -- support/operator grant. Welcome rows are unique per user below.
  grant_kind varchar(20) not null default 'admin'
    check (grant_kind in ('admin', 'welcome')),

  created_at timestamp not null default now()
);

create index idx_admin_credit_grants_user
  on admin_credit_grants (user_id, created_at desc);

create unique index idx_admin_credit_grants_one_welcome_per_user
  on admin_credit_grants (user_id)
  where grant_kind = 'welcome';

-- The starter style-template catalog, replacing the bundled
-- backend/app/routes/styletemplates/default_style_templates.json so it can be
-- edited from the admin portal without a redeploy. Column names match that
-- JSON's keys and defaults.py's _IMPORTABLE_FIELDS exactly -- the frontend
-- derives its "In library" badge by matching a user's templates against catalog
-- entries field-by-field, so renaming one silently breaks that badge. `slug` is
-- an API contract (POST /styletemplates/defaults/{slug}/import reads every
-- field server-side from it), so treat it as immutable once an entry is live.
create table default_style_templates (
  id uuid primary key default gen_random_uuid(),

  slug varchar(200) not null unique,
  name varchar(200) not null,

  image_prompt text not null,
  animation_prompt text not null,
  youtube_title_description_tags_prompt text,
  youtube_thumbnail_image_prompt text,

  scene_density scene_density not null default 'small',
  image_aspect_ratio text not null,
  video_aspect_ratio text not null,
  description text not null,

  best_for text,
  demo_image_url text,
  -- Ordered catalog gallery; only the first preview is copied on import.
  demo_image_urls jsonb not null default '[]'::jsonb,

  is_published boolean not null default true,
  sort_order int not null default 0,

  created_at timestamp not null default now(),
  updated_at timestamp not null default now()
);

create index idx_default_style_templates_published
  on default_style_templates (is_published, sort_order);

alter table default_style_templates
  add constraint default_style_templates_demo_image_urls_count
  check (jsonb_typeof(demo_image_urls) = 'array' and jsonb_array_length(demo_image_urls) <= 3);

-- The character-library counterpart of default_style_templates: the starter
-- catalog behind GET /characters/defaults, edited from the admin portal.
-- `slug` is likewise an API contract (POST /characters/defaults/{slug}/import
-- reads every field server-side from it), so treat it as immutable once live.
-- character_sheet_url is not-null here -- for a character the sheet *is* the
-- content, not a preview, and characters.character_sheet_url is not-null too,
-- so an entry without one could never produce a valid row on import.
create table default_characters (
  id uuid primary key default gen_random_uuid(),

  slug varchar(200) not null unique,
  name varchar(200) not null,
  description text not null,
  character_sheet_url text not null,

  best_for text,

  is_published boolean not null default true,
  sort_order int not null default 0,

  created_at timestamp not null default now(),
  updated_at timestamp not null default now()
);

create index idx_default_characters_published
  on default_characters (is_published, sort_order);

-- Backs vgAI's /contact form; read and triaged from the vgai2admin portal.
-- user_id is nullable with `on delete set null` (not cascade) because the form
-- is reachable signed-out, a revoked user is exactly who most needs it, and a
-- report should outlive the account it came from. `contact` is free text since
-- the form accepts an email OR a mobile number.
create table contact_submissions (
  id uuid primary key default gen_random_uuid(),

  user_id uuid references users (id) on delete set null,

  name varchar(200) not null,
  contact varchar(320) not null,
  issue_description text not null,

  -- Cloudinary URL under <root>/contacts/ -- product-wide, not per-user, since
  -- a signed-out submitter has no user folder.
  screenshot_url text,

  status text not null default 'new'
    check (status in ('new', 'in_progress', 'resolved')),
  admin_note text,

  created_at timestamp not null default now(),
  updated_at timestamp not null default now()
);

create index idx_contact_submissions_status
  on contact_submissions (status, created_at desc);

create index idx_contact_submissions_created
  on contact_submissions (created_at desc);

-- ==========================
-- Credit accounting (atomic)
-- ==========================
-- Credits are reserved BEFORE a provider call starts, not after it succeeds: the
-- provider bills us the moment the work begins, so a user who starts a generation
-- and then cancels must still pay for it. Credits come back only when the call
-- never produced anything we were billed for. See backend/app/credits.py.
--
-- These are database functions rather than a SELECT-then-UPDATE pair in Python
-- because a user can fire many generations at once (one per scene card). Separate
-- round trips all read the same starting balance and the last write wins, so N
-- concurrent generations get charged once. A single guarded UPDATE takes a row
-- lock, so concurrent callers serialize and each one sees the previous deduction.

-- Deducts p_amount, refusing to go negative. Raises INSUFFICIENT_CREDITS when the
-- balance guard fails (or the user doesn't exist); the caller maps that to a 402.
create or replace function spend_credits(
  p_user_id uuid,
  p_amount numeric,
  p_track_miscellaneous boolean default false
)
returns numeric
language plpgsql
security definer
set search_path = public
as $$
declare
  v_new_balance numeric;
begin
  update users
     set current_credit_balance = current_credit_balance - p_amount,
         miscellaneous_credit_spent =
           miscellaneous_credit_spent + case when p_track_miscellaneous then p_amount else 0 end,
         updated_at = now()
   where id = p_user_id
     and current_credit_balance >= p_amount
  returning current_credit_balance into v_new_balance;

  if not found then
    raise exception 'INSUFFICIENT_CREDITS';
  end if;

  return v_new_balance;
end;
$$;

-- Reverses spend_credits for a generation that never happened. No balance guard --
-- putting credits back can't overdraw.
create or replace function refund_credits(
  p_user_id uuid,
  p_amount numeric,
  p_track_miscellaneous boolean default false
)
returns numeric
language plpgsql
security definer
set search_path = public
as $$
declare
  v_new_balance numeric;
begin
  update users
     set current_credit_balance = current_credit_balance + p_amount,
         miscellaneous_credit_spent =
           miscellaneous_credit_spent - case when p_track_miscellaneous then p_amount else 0 end,
         updated_at = now()
   where id = p_user_id
  returning current_credit_balance into v_new_balance;

  return v_new_balance;
end;
$$;

-- One running-total row per project (not one row per spend event), so this is a
-- fetch-or-create-then-increment -- which has the same lost-update race as the
-- balance did. Done as a single upsert so concurrent generations can't clobber
-- each other's increments. Pass a negative p_amount to reverse a reservation.
create unique index if not exists idx_project_expense_project
  on project_expence_tracker (project_id);

create or replace function add_project_expense(
  p_user_id uuid,
  p_project_id uuid,
  p_project_name varchar,
  p_kind text,
  p_amount numeric
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_kind not in ('llm', 'image', 'animation', 'voiceover', 'miscellaneous') then
    raise exception 'UNKNOWN_EXPENSE_KIND: %', p_kind;
  end if;

  insert into project_expence_tracker as t (
    user_id, project_id, project_name,
    llm_credit_spent, image_credit_spent, animation_credit_spent,
    voiceover_credit_spent, miscellaneous_credit_spent
  )
  values (
    p_user_id, p_project_id, p_project_name,
    case when p_kind = 'llm'           then p_amount else 0 end,
    case when p_kind = 'image'         then p_amount else 0 end,
    case when p_kind = 'animation'     then p_amount else 0 end,
    case when p_kind = 'voiceover'     then p_amount else 0 end,
    case when p_kind = 'miscellaneous' then p_amount else 0 end
  )
  on conflict (project_id) do update
     set llm_credit_spent           = t.llm_credit_spent           + excluded.llm_credit_spent,
         image_credit_spent         = t.image_credit_spent         + excluded.image_credit_spent,
         animation_credit_spent     = t.animation_credit_spent     + excluded.animation_credit_spent,
         voiceover_credit_spent     = t.voiceover_credit_spent     + excluded.voiceover_credit_spent,
         miscellaneous_credit_spent = t.miscellaneous_credit_spent + excluded.miscellaneous_credit_spent,
         project_name               = excluded.project_name,
         updated_at                 = now();
end;
$$;

-- If your Supabase project predates the generation-token columns above, run this
-- once (the create table statements will fail on existing tables):
--   alter table scenes add column image_generation_token uuid;
--   alter table scenes add column animation_generation_token uuid;
--   alter table projects add column thumbnail_generation_token uuid;
-- The unique index and the three functions above are safe to re-run as-is. If the
-- index errors, you have duplicate project_expence_tracker rows for one project
-- from before it existed -- collapse them first:
--   with merged as (
--     select project_id,
--            min(id) as keep_id,
--            sum(llm_credit_spent) as llm,
--            sum(image_credit_spent) as image,
--            sum(animation_credit_spent) as animation,
--            sum(voiceover_credit_spent) as voiceover
--       from project_expence_tracker group by project_id having count(*) > 1
--   )
--   update project_expence_tracker t
--      set llm_credit_spent = m.llm, image_credit_spent = m.image,
--          animation_credit_spent = m.animation, voiceover_credit_spent = m.voiceover
--     from merged m where t.id = m.keep_id;
--   delete from project_expence_tracker t using merged m
--    where t.project_id = m.project_id and t.id <> m.keep_id;

-- Atomically settles a successful Razorpay credit top-up. Both the signed
-- browser callback and Razorpay's payment.captured webhook call this function;
-- locking the order row makes those concurrent paths safe and idempotent.
create or replace function settle_credit_topup(
  p_order_id varchar,
  p_payment_id varchar,
  p_signature text default null
)
returns numeric
language plpgsql
security definer
set search_path = public
as $$
declare
  v_topup credit_topups%rowtype;
  v_new_balance numeric;
begin
  select * into v_topup
    from credit_topups
   where razorpay_order_id = p_order_id
   for update;

  -- Razorpay may deliver an event for an order that was not created by this
  -- application. Acknowledging it is safer than retrying forever.
  if not found then
    return null;
  end if;

  if v_topup.payment_status = 'success' then
    select current_credit_balance into v_new_balance
      from users where id = v_topup.user_id;
    return v_new_balance;
  end if;

  update users
     set current_credit_balance = current_credit_balance + v_topup.credits_added,
         updated_at = now()
   where id = v_topup.user_id
  returning current_credit_balance into v_new_balance;

  update credit_topups
     set payment_status = 'success',
         razorpay_payment_id = p_payment_id,
         razorpay_signature = coalesce(p_signature, razorpay_signature),
         credits_balance_after = v_new_balance,
         updated_at = now()
   where id = v_topup.id;

  return v_new_balance;
end;
$$;

-- Creates a product user and its 30-credit welcome bonus as one operation.
-- The conflict path returns the existing account unchanged, making duplicate
-- Supabase SIGNED_IN callbacks safe. The grant row doubles as the account
-- history record shown in Profile and enforces one welcome bonus per user.
create or replace function public.create_user_with_welcome_bonus(
  p_user_id uuid,
  p_email varchar,
  p_name varchar default null,
  p_profile_image_url text default null
)
returns setof public.users
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_welcome_credits constant numeric := 30;
  v_created_count integer;
  v_balance numeric;
begin
  insert into public.users (id, email, name, profile_image_url)
  values (p_user_id, p_email, p_name, p_profile_image_url)
  on conflict (id) do nothing;

  get diagnostics v_created_count = row_count;

  if v_created_count = 1 then
    update public.users
       set current_credit_balance = current_credit_balance + v_welcome_credits,
           updated_at = now()
     where id = p_user_id
     returning current_credit_balance into v_balance;

    insert into public.admin_credit_grants (
      user_id, credits_granted, credits_balance_after, reason, grant_kind
    ) values (
      p_user_id, v_welcome_credits, v_balance, 'Welcome bonus — your first login', 'welcome'
    );
  end if;

  return query select * from public.users where id = p_user_id;
end;
$$;

revoke all on function public.create_user_with_welcome_bonus(uuid, varchar, varchar, text) from public, anon, authenticated;
grant execute on function public.create_user_with_welcome_bonus(uuid, varchar, varchar, text) to service_role;

-- ==========================
-- Row Level Security
-- ==========================
-- The FastAPI backend talks to Supabase with the service-role key, which
-- bypasses RLS entirely. Nothing else (the frontend, the anon/publishable
-- key) should be able to read or write these tables directly, so RLS is
-- enabled with no policies -- a default-deny lockout for every role except
-- the service role.

alter table users enable row level security;
alter table project_expence_tracker enable row level security;
alter table projects enable row level security;
alter table style_templates enable row level security;
alter table characters enable row level security;
alter table script_templates enable row level security;
alter table researched_topics enable row level security;
alter table generated_scripts enable row level security;
alter table project_characters enable row level security;
alter table scenes enable row level security;
alter table scene_characters enable row level security;
alter table project_voiceovers enable row level security;
alter table credit_topups enable row level security;

-- vgai2admin's tables, same default-deny lockout. Both backends reach these
-- with the service-role key, which bypasses RLS.
alter table access_control_list enable row level security;
alter table access_system_settings enable row level security;
alter table user_access_requests enable row level security;
alter table admin_credit_grants enable row level security;
alter table default_style_templates enable row level security;
alter table default_characters enable row level security;
alter table contact_submissions enable row level security;

create table video_folders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 120),
  context text not null default '' check (length(context) <= 12000),
  character_ids uuid[],
  style_id uuid references style_templates(id) on delete set null,
  use_default_style boolean not null default true,
  created_at timestamptz not null default now(),
  unique (user_id, id)
);
alter table video_folders add column sheet_overrides jsonb not null default '{}';
alter table video_folders enable row level security;
create unique index video_folder_names on video_folders(user_id, lower(btrim(name)));
alter table projects add column folder_id uuid not null,
  add column folder_context text not null default '',
  add constraint video_folder_owner foreign key(user_id, folder_id) references video_folders(user_id, id);
create index projects_by_folder on projects(user_id, folder_id);
create table manual_unlocks (
  project_id uuid not null references projects(id) on delete cascade,
  kind text not null check (kind in ('image','llm')),
  fingerprint text not null,
  primary key (project_id, kind, fingerprint)
);
alter table manual_unlocks enable row level security;
revoke all on public.video_folders, public.manual_unlocks from public, anon, authenticated;
grant select, insert, update, delete on public.video_folders, public.manual_unlocks to service_role;
create or replace function public.unlock_manual(p_user_id uuid, p_project_id uuid, p_kind text, p_key text, p_cost integer)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  v_name varchar;
  v_balance numeric;
  v_paid integer := 0;
begin
  select name into strict v_name from projects where id=p_project_id and user_id=p_user_id for update;
  if p_cost is null or p_cost < 1 then raise exception 'INVALID_COST'; end if;
  insert into manual_unlocks values (p_project_id, p_kind, p_key) on conflict do nothing;
  if found then
    v_balance := spend_credits(p_user_id, p_cost, false);
    perform add_project_expense(p_user_id, p_project_id, v_name, p_kind, p_cost);
    v_paid := p_cost;
  else
    select current_credit_balance into strict v_balance from users where id=p_user_id;
  end if;
  return jsonb_build_object('credits_remaining', v_balance, 'credits_spent', v_paid);
end $$;
revoke all on function public.unlock_manual(uuid,uuid,text,text,integer) from public, anon, authenticated;
grant execute on function public.unlock_manual(uuid,uuid,text,text,integer) to service_role;

create unique index characters_owner_sheet_name on characters(user_id, lower(btrim(name)));
create unique index style_templates_owner_sheet_name on style_templates(user_id, lower(btrim(name)));
create table visual_sheets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  kind text not null check (kind in ('object', 'location')),
  name text not null check (length(btrim(name)) between 1 and 200),
  description text not null check (length(btrim(description)) between 1 and 12000),
  image_urls text[] not null default '{}' check (cardinality(image_urls) <= 2),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, id)
);
create unique index visual_sheets_owner_kind_name on visual_sheets(user_id, kind, lower(btrim(name)));
create table starter_visual_sheets (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('object', 'location')),
  slug text not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text not null check (length(btrim(name)) between 1 and 200),
  description text not null check (length(btrim(description)) between 1 and 12000),
  image_urls text[] not null default '{}' check (cardinality(image_urls) <= 2),
  is_published boolean not null default false,
  sort_order integer not null default 0,
  unique (kind, slug)
);
create index starter_visual_sheets_published on starter_visual_sheets(kind, sort_order) where is_published;
insert into public.starter_visual_sheets(kind, slug, name, description, is_published, sort_order) values
  ('object', 'reusable-water-bottle', 'Reusable Water Bottle', 'Matte teal 750 mL steel bottle. Cylindrical body, subtly rounded shoulder, black screw cap with a loop and a narrow brushed-steel band at the base. No branding or text. All views show the same cap, proportions and materials.', true, 0),
  ('location', 'residential-front-gate', 'Residential Front Gate', 'Quiet residential street. A cream house faces the street behind a low terracotta wall and a black iron gate. A broad tree stands street-side to the left when facing the gate. Keep the conversation outside; reverse views show the same street and gate surroundings without entering the house.', true, 0)
on conflict (kind, slug) do nothing;
create table folder_visual_sheets (
  user_id uuid not null,
  folder_id uuid not null,
  sheet_id uuid not null,
  primary key (folder_id, sheet_id),
  foreign key (user_id, folder_id) references video_folders(user_id, id) on delete cascade,
  foreign key (user_id, sheet_id) references visual_sheets(user_id, id) on delete cascade
);
create table video_visual_sheets (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  source_sheet_id uuid references visual_sheets(id) on delete set null,
  kind text not null check (kind in ('object', 'location')),
  name text not null check (length(btrim(name)) between 1 and 200),
  description text not null check (length(btrim(description)) between 1 and 12000),
  image_urls text[] not null default '{}',
  updated_at timestamptz not null default now(),
  constraint video_visual_sheets_image_limit check (cardinality(image_urls) <= 3),
  unique (project_id, id)
);
create unique index video_visual_sheets_names on video_visual_sheets(project_id, kind, lower(btrim(name)));
create unique index scenes_project_scene_key on scenes(project_id, id);
create table scene_visual_sheets (
  project_id uuid not null,
  scene_id uuid not null,
  sheet_id uuid not null,
  primary key (scene_id, sheet_id),
  foreign key (project_id, scene_id) references scenes(project_id, id) on delete cascade,
  foreign key (project_id, sheet_id) references video_visual_sheets(project_id, id) on delete cascade
);
alter table public.visual_sheets enable row level security;
alter table public.starter_visual_sheets enable row level security;
alter table public.folder_visual_sheets enable row level security;
alter table public.video_visual_sheets enable row level security;
alter table public.scene_visual_sheets enable row level security;
revoke all on public.visual_sheets, public.starter_visual_sheets, public.folder_visual_sheets,
  public.video_visual_sheets, public.scene_visual_sheets from public, anon, authenticated;
grant select, insert, update, delete on public.visual_sheets, public.starter_visual_sheets,
  public.folder_visual_sheets, public.video_visual_sheets, public.scene_visual_sheets to service_role;

-- Project-folder asset libraries, isolated from videos and legacy libraries.
create table if not exists public.folder_assets (
  id uuid primary key default gen_random_uuid(),
  folder_id uuid not null,
  user_id uuid not null,
  kind text not null check (kind in ('character','style','object','location')),
  name text not null check (length(btrim(name)) between 1 and 200),
  description text not null,
  data jsonb not null default '{}' check (jsonb_typeof(data) = 'object'),
  image_urls text[] not null default '{}',
  image_hashes text[] not null default '{}',
  is_default boolean not null default false,
  legacy_source_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (user_id, folder_id) references public.video_folders(user_id, id) on delete restrict,
  constraint folder_assets_image_limit check (cardinality(image_urls) <= case kind when 'character' then 1 when 'style' then 4 else 3 end),
  check (cardinality(image_hashes) in (0, cardinality(image_urls)))
);
create unique index if not exists folder_assets_names on public.folder_assets(folder_id,kind,lower(btrim(name)));
create unique index if not exists folder_assets_legacy_source on public.folder_assets(folder_id,kind,legacy_source_id) where legacy_source_id is not null;
create unique index if not exists folder_assets_default_style on public.folder_assets(folder_id) where kind = 'style' and is_default;
create index if not exists folder_assets_image_urls on public.folder_assets using gin(image_urls);
create index if not exists folder_assets_owner on public.folder_assets(user_id,folder_id);
alter table public.folder_assets enable row level security;
revoke all on public.folder_assets from public, anon, authenticated;
grant select, insert, update, delete on public.folder_assets to service_role;

alter table public.video_folders add column if not exists legacy_asset_archive boolean not null default false;
create unique index if not exists legacy_asset_archive_owner on public.video_folders(user_id) where legacy_asset_archive;
alter table public.library_ai_chats add column if not exists folder_id uuid;
create index if not exists library_ai_chats_folder_recent on public.library_ai_chats(user_id, folder_id, updated_at desc);
alter table public.video_visual_sheets add column if not exists folder_asset_id uuid references public.folder_assets(id) on delete set null;

create or replace function public.set_folder_asset_default(p_owner uuid, p_folder uuid, p_asset uuid, p_value boolean)
returns public.folder_assets
language plpgsql set search_path = '' as $$
declare asset public.folder_assets;
begin
  perform 1 from public.video_folders where id = p_folder and user_id = p_owner for update;
  if not found then return null; end if;
  select * into asset from public.folder_assets where id = p_asset and folder_id = p_folder and user_id = p_owner for update;
  if not found then return null; end if;
  if asset.kind = 'style' and p_value then
    update public.folder_assets set is_default = false
    where folder_id = p_folder and user_id = p_owner and kind = 'style' and is_default and id <> p_asset;
  end if;
  update public.folder_assets set is_default = p_value where id = p_asset returning * into asset;
  return asset;
end;
$$;
revoke all on function public.set_folder_asset_default(uuid,uuid,uuid,boolean) from public, anon, authenticated;
grant execute on function public.set_folder_asset_default(uuid,uuid,uuid,boolean) to service_role;

create or replace function public.delete_project_folder(p_owner uuid, p_folder uuid, p_destination uuid, p_discard_assets boolean)
returns text[]
language plpgsql set search_path = '' as $$
declare images text[];
begin
  -- Lock endpoints in one order so two cross-folder moves cannot deadlock.
  perform 1 from public.video_folders where user_id = p_owner and id in (p_folder,p_destination) order by id for update;
  if not exists (select 1 from public.video_folders where user_id = p_owner and id = p_folder) then
    raise exception 'FOLDER_NOT_FOUND' using errcode='P0001';
  end if;
  if p_destination is not null then
    if p_destination = p_folder or not exists (select 1 from public.video_folders where user_id = p_owner and id = p_destination) then
      raise exception 'INVALID_DESTINATION' using errcode='P0001';
    end if;
    update public.projects set folder_id = p_destination where user_id = p_owner and folder_id = p_folder;
  elsif exists (select 1 from public.projects where user_id = p_owner and folder_id = p_folder) then
    raise exception 'FOLDER_NOT_EMPTY' using errcode='P0001';
  end if;
  if not p_discard_assets and exists (select 1 from public.folder_assets where user_id = p_owner and folder_id = p_folder) then
    raise exception 'FOLDER_HAS_ASSETS' using errcode='P0001';
  end if;
  with removed as (delete from public.folder_assets where user_id = p_owner and folder_id = p_folder returning image_urls)
  select coalesce(array_agg(url),'{}') into images from removed cross join lateral unnest(image_urls) as url;
  delete from public.video_folders where user_id = p_owner and id = p_folder;
  return images;
end;
$$;
revoke all on function public.delete_project_folder(uuid,uuid,uuid,boolean) from public, anon, authenticated;
grant execute on function public.delete_project_folder(uuid,uuid,uuid,boolean) to service_role;

create table public.folder_asset_migration_log (version integer primary key);
alter table public.folder_asset_migration_log enable row level security;
revoke all on public.folder_asset_migration_log from public, anon, authenticated;
insert into public.folder_asset_migration_log values (12);

alter table public.library_ai_chats add constraint library_ai_chats_folder_owner
  foreign key (user_id, folder_id) references public.video_folders(user_id, id) on delete cascade;

create or replace function public.delete_project_with_contents(p_owner uuid, p_folder uuid, p_confirmation text)
returns jsonb language plpgsql set search_path = '' as $$
declare folder_name text; videos uuid[]; chats uuid[]; images text[];
begin
  select name into folder_name from public.video_folders where user_id = p_owner and id = p_folder for update;
  if not found then raise exception 'FOLDER_NOT_FOUND' using errcode = 'P0001'; end if;
  if p_confirmation is distinct from folder_name then
    raise exception 'FOLDER_CONFIRMATION_MISMATCH' using errcode = 'P0001';
  end if;

  -- Serialize against editor leases, including a request that has just claimed a chat.
  perform 1 from public.library_ai_chats where user_id = p_owner and folder_id = p_folder order by id for update;
  if exists (select 1 from public.library_ai_chats where user_id = p_owner and folder_id = p_folder
             and busy_until > clock_timestamp()) then
    raise exception 'FOLDER_CHAT_BUSY' using errcode = 'P0001';
  end if;
  with removed as (delete from public.library_ai_chats where user_id = p_owner and folder_id = p_folder returning id)
  select coalesce(array_agg(id), '{}') into chats from removed;
  with removed as (delete from public.projects where user_id = p_owner and folder_id = p_folder returning id)
  select coalesce(array_agg(id), '{}') into videos from removed;
  with removed as (delete from public.folder_assets where user_id = p_owner and folder_id = p_folder returning image_urls)
  select coalesce(array_agg(url), '{}') into images from removed cross join lateral unnest(image_urls) as url;
  delete from public.video_folders where user_id = p_owner and id = p_folder;

  return jsonb_build_object('video_ids', videos, 'chat_ids', chats, 'asset_urls', images);
end;
$$;
revoke all on function public.delete_project_with_contents(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.delete_project_with_contents(uuid, uuid, text) to service_role;
