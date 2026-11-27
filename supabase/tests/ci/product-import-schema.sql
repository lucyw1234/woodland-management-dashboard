create table woodland.product_import_jobs(
  id uuid primary key default gen_random_uuid(),
  source_folder_id text,
  status text not null default 'pending',
  requested_by uuid,
  total_files integer not null default 0,
  processed_files integer not null default 0,
  error_summary text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table woodland.product_import_items(
  id uuid primary key default gen_random_uuid(),
  import_job_id uuid not null references woodland.product_import_jobs(id),
  external_file_id text not null,
  external_revision text,
  original_filename text,
  product_id uuid references woodland.products(id),
  image_storage_path text,
  proposed_fields jsonb not null default '{}',
  status text not null default 'pending',
  error_message text,
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  unique(import_job_id,external_file_id)
);
create unique index product_import_fixture_revision_idx
  on woodland.product_import_items(external_file_id,coalesce(external_revision,''))
  where status='draft_created';
alter table woodland.product_import_jobs enable row level security;
alter table woodland.product_import_items enable row level security;
