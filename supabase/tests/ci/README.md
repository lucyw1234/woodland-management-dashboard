supabase/tests/ci/schema-baseline.sql is a schema-only QA fixture. It contains no production rows. This workflow checks out only the dedicated test branch and never links the CLI to a hosted Supabase project.

GitHub requires the dispatch workflow to be registered on the default branch before a manual run can select this development branch. Obtain explicit approval before adding a dispatch entry point to main. Confirm sufficient included Actions compute and a stop-spending budget before starting a run.
