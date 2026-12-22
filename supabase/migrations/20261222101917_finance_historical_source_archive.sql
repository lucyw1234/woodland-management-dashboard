-- Read-only historical evidence, never operational orders, payments or stock.
create table woodland_finance.historical_import_batches (
  source_digest text primary key check(source_digest ~ '^[a-f0-9]{64}$'),
  source_label text not null,
  imported_at timestamptz not null default clock_timestamp()
);
create table woodland_finance.historical_source_rows (
  source_digest text not null references woodland_finance.historical_import_batches(source_digest) on delete restrict,
  source_sheet text not null check(source_sheet in ('sales','expenses','stock')),
  source_row integer not null check(source_row>=2),
  source_month date check(source_month is null or extract(day from source_month)=1),
  source_date_raw text,
  payload jsonb not null check(jsonb_typeof(payload)='object'),
  flags text[] not null,
  primary key(source_digest,source_sheet,source_row)
);
alter table woodland_finance.historical_import_batches enable row level security;
alter table woodland_finance.historical_source_rows enable row level security;
revoke all on woodland_finance.historical_import_batches,woodland_finance.historical_source_rows from public,anon,authenticated,service_role;
