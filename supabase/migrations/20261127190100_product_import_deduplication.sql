alter table woodland.product_import_items
  add column image_sha256 text check (image_sha256 ~ '^[0-9a-f]{64}$');

-- Existing imports remain valid with an unknown checksum until bytes are reconciled.
create unique index product_import_image_sha256_idx
  on woodland.product_import_items(image_sha256)
  where status = 'draft_created' and image_sha256 is not null;

-- A changed revision is reviewed against the original draft rather than imported again.
create unique index product_import_one_draft_per_drive_file_idx
  on woodland.product_import_items(external_file_id)
  where status = 'draft_created';
