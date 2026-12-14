-- Unified identity/profile foundation shared by Zelda Traveler and Voltes.
-- Existing Zelda players and Voltes riders remain untouched until the user
-- explicitly links them after authenticating both accounts.
create table if not exists public.app_account_profiles (
  id uuid primary key default gen_random_uuid(),
  username text not null,
  normalized_username text not null,
  first_name text,
  last_name text,
  email text,
  normalized_email text,
  email_verified_at timestamptz,
  phone_e164 text,
  phone_verified_at timestamptz,
  display_name_mode text not null default 'nickname'
    check (display_name_mode in ('nickname','first_name','full_name','custom')),
  custom_display_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint app_account_profiles_username_length check (char_length(username) between 3 and 32),
  constraint app_account_profiles_normalized_username_key unique (normalized_username),
  constraint app_account_profiles_email_unique unique (normalized_email),
  constraint app_account_profiles_phone_unique unique (phone_e164),
  constraint app_account_profiles_email_format check (email is null or email ~* '^[^[:space:]@]+@[^[:space:]@]+\\.[^[:space:]@]+$'),
  constraint app_account_profiles_phone_format check (phone_e164 is null or phone_e164 ~ '^\\+[1-9][0-9]{7,14}$'),
  constraint app_account_profiles_custom_display check (display_name_mode <> 'custom' or nullif(btrim(custom_display_name),'') is not null)
);

create table if not exists public.app_account_credentials (
  profile_id uuid primary key references public.app_account_profiles(id) on delete cascade,
  password_hash text not null check (password_hash ~ '^[0-9a-f]{64}$'),
  salt text not null check (salt ~ '^[0-9a-f]{32}$'),
  iterations integer not null check (iterations between 100000 and 600000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.app_account_links (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.app_account_profiles(id) on delete cascade,
  provider text not null check (provider in ('zelda','voltes')),
  external_user_id uuid not null,
  linked_at timestamptz not null default now(),
  constraint app_account_links_provider_user_unique unique (provider, external_user_id),
  constraint app_account_links_profile_provider_unique unique (profile_id, provider)
);

create table if not exists public.app_account_verification_codes (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.app_account_profiles(id) on delete cascade,
  channel text not null check (channel in ('email','phone')),
  destination_hash text not null check (destination_hash ~ '^[0-9a-f]{64}$'),
  code_hash text not null check (code_hash ~ '^[0-9a-f]{64}$'),
  attempts integer not null default 0 check (attempts between 0 and 10),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists app_account_verification_codes_profile_idx
  on public.app_account_verification_codes(profile_id, channel, created_at desc);

alter table public.app_account_profiles enable row level security;
alter table public.app_account_credentials enable row level security;
alter table public.app_account_links enable row level security;
alter table public.app_account_verification_codes enable row level security;

revoke all on public.app_account_profiles, public.app_account_credentials,
  public.app_account_links, public.app_account_verification_codes
  from public, anon, authenticated;
grant all on public.app_account_profiles, public.app_account_credentials,
  public.app_account_links, public.app_account_verification_codes
  to service_role;
