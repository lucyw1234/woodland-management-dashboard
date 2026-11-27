# Woodland product photo imports

The five MCP actions keep the existing Supabase staff sign-in. Managers can read and work on their own import jobs, while the owner can review all jobs. Every Drive download checks the file's direct parent, size, media type and download permission using the Google Drive API. Drafts remain private and unpriced.

## Enable a manager's folder

1. Enable the Google Drive API in the Google Cloud project for a dedicated Woodland service account. Make that account a Viewer on the existing import folder and each additional approved folder. For Joe, obtain the exact folder ID and have the folder owner share it with the service account.
2. Set the Supabase Edge Function secret `WOODLAND_DRIVE_SERVICE_ACCOUNT` to the service account JSON. Set `WOODLAND_DRIVE_FOLDER_GRANTS` to a JSON object keyed by verified Supabase Auth user UUID, with arrays of explicitly approved direct folder IDs as values. The existing folder remains available to active managers and the owner.
3. Deploy `woodland-product-import` with its existing JWT gateway setting. In ChatGPT, sign in to the Woodland connector as the authorized staff member and provide the approved folder ID to `queue_drive_images`. No Google token belongs in the MCP request.
4. Before rollout, test the legacy folder and Joe's folder with their authorized accounts. Verify a file from outside the approved folder is rejected, and that creating a draft leaves price, approval and publication untouched.

For dashboard uploads, use Products and choose JPEG, PNG or WebP files up to 4 MB each on the draft form.

## Folder monitoring draft

Import the inactive `n8n/woodland-drive-image-monitor.json` into a QA workspace after an approved Google Drive OAuth or service account connection is available. Set the workflow's approved-folder variable, attach the credential to both triggers, and test upload and revision events with disposable JPEG, PNG, and WebP files. The draft makes validated queue batches. Delivery into the importer requires a scoped server-side authentication design. Keep the workflow inactive until that connection and the visual review step pass end to end.

The Ready-Made association migration prepares a staff-only database operation to link an existing open stock row to an approved catalog product with verified availability. An association does not change the item's stock status or publish a draft. The staff dashboard action is gated by WOODLAND_READY_MADE_CATALOG_LINK_ENABLED. Keep it off until authenticated staff browser acceptance passes.

## Vision QA lane

The inactive monitor includes a bounded QA lane. Keep the vision switch unset until the approved Drive and OpenAI credentials are attached. Set WOODLAND_DRIVE_VISION_QA_FILES to three to five approved file IDs and enable WOODLAND_DRIVE_VISION_QA_ENABLED only for the bounded QA run. The request uses image bytes and strict structured output. It sends only unique bytes within that run and never sends source IDs to the model. The output is a private review packet containing visible observations and proposed groups. Staff review precedes the authenticated importer call that creates a draft. Never use model observations as verified pricing, dimensions, or availability.
