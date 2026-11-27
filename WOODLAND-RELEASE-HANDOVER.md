# Woodland release handover

## Production and rollback

- Products pagination application commit: `acaa39977fb3a9a3329b60e68923396858f0454a`, draft PR #21. Isolated desktop/mobile QA: run 45995104323. The production frontend is READY under `dpl_7ubsmKWxVDbY6gk9r5Zq8nKRA7uZ`. The production hostname serves the tested assets (HTTP 200), and an unauthenticated paginated API request returned HTTP 401. Authenticated browser QA was isolated; request a fresh production staff smoke check.
- Management Edge Function v26 applies only PR #21's Products route delta to live v25. Do not deploy the entire checked-in management file over live. The pre-release Vercel rollback target is `dpl_Ajqu5Zd3rfLErxGdrs2N9DGXFoPh` at `cb7a44c`. The exact v25 source snapshot is in the local encrypted Woodland-Release-Rollback folder, outside Git.
- Importer v11 handles omitted Drive parents via direct-child verification and stores proper photo arrays. The three-photo pilot passed. Bulk vision is ChatGPT-owned. Workflow `TBPL1GX8fRE6hwVp` now reserves one row and loops after each review packet. Synthetic run 765 passed 3/3/1, repeat 766 was blocked. Preserve execution 763's rows until provider usage is reconciled. Do not restart it from Codex.

## Approved independent releases

1. Customers and Leads migration is already installed as `20261127120131` (repo file `20261127190000_lead_customer_conversion.sql`). Direct browser/anon execute denied. Do not reapply. Overlay only the PR #16 feature delta (`13c9eb1..68538e3`) on the current frontend and **live** management v26, preserving pagination and signing. Keep `WOODLAND_LEAD_CONVERSION_ENABLED=false` in Supabase Edge Functions → Secrets until the backend and frontend are deployed and checked. After those checks, enable only that switch and verify authenticated access and an authorized conversion.
2. After Lead conversion passes, take the PR #18 delta (`b0dde4e..2421f3d`) only. Apply `20261127220000_operational_tracking.sql`. Deploy the scoped backend and frontend while `WOODLAND_OPERATIONAL_TRACKING_ENABLED=false`, verify, then enable that switch. Prior authenticated browser QA: run 45974482699. Preserve legitimate assignments, dates and audit history in rollback.
3. Capture the immediately preceding deployed Edge Function source and Vercel deployment before each rollout. If needed disable the affected switch first and restore those app versions. Leave additive schema in place. Avoid a broad migration push or merging PR #19. Ready-Made catalog association remains off.

## Orders and Finance hold

- Orders PR #13 at `adacb8f`; automatic receipt draft PR #20 at `8262d0c` passed isolated run 45980175830. Keep showroom Orders, Finance, automatic receipts and customer notifications disabled.
- Encrypted database and Storage backups were verified locally and in restricted Drive. The Storage backup covers 13 objects. Production now has 16 after the pilot. Refresh backups, then complete the managed Supabase isolated restore covering Auth, roles, private Storage bytes and serving, and Edge Functions. Do not send real records or keys to GitHub artifacts. Winnie still needs an Owner sign-in and linking acceptance check. Production Orders and Finance still require separate release approval.
