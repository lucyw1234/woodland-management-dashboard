# Woodland WhatsApp pilot ingress

This change is limited to the published Woodland WhatsApp Incoming Messages workflow and its pilot database functions. It does not activate the workflow candidate, create invitations or change public access.

## Configure an authenticated boundary

1. Verify the installed Evolution version and identify the **Woodland instance webhook**. Evolution 2.3.7 sends custom headers for the instance webhook. Its global webhook is a separate path and does not carry the instance header. Keep the existing event selection and URL behavior. Confirm the target is HTTPS.
2. Store a new dedicated high-entropy secret in an n8n **Header Auth** credential named **Woodland Evolution Webhook**. Use `X-Woodland-Webhook-Secret` as the header name. Set the same header on the Evolution Woodland instance webhook through its authenticated administration interface. Keep the secret out of exports, browser screenshots, command lines, execution logs and GitHub. Restrict provider administration and do not reuse the outbound API credential.
3. In an isolated n8n instance or an unpublished copy, prepare an inactive candidate with `node automation/whatsapp/prepare-pilot-workflow.mjs <published-export.json> <inactive-candidate.json> <credential-id>`. Use an authorized, private copy of the workflow export and do not commit either export. The patch enables native Header Auth on the trigger, validates the instance and sender format after authentication, disables saving execution payloads, and preserves the existing outbound nodes and connections.
4. Verify the isolated receiver rejects missing and wrong headers at the trigger and passes a correctly authenticated Woodland message to the normalizer. An authenticated event for another instance or a malformed sender must produce no normalized item. Use synthetic fixtures and keep the send nodes disabled during these checks.

## Approved rollout and verification

Record the current n8n version, Evolution webhook settings and database function definitions. With no active pilot, apply the narrow migration and publish the reviewed workflow using its real Header Auth credential. Confirm the live HTTPS webhook requires authentication and that a real Evolution event reaches it with the header. Verify there is no alternate unauthenticated route to the same ingestion. Confirm provider and reverse-proxy logging does not retain headers or message bodies with invitation codes.

For the live verification event, use a pre-agreed confirmation phrase from Joe's own WhatsApp. Without a session, the workflow should return the no-reply result. Use the authorized Evolution message history to match the phrase and message ID to Joe's confirmed number and read the exact provider `remoteJid` privately. Verify authenticated workflow receipt without re-enabling n8n payload retention. If the sender is a LID, keep the LID rather than inferring a phone JID. Do not use Lucy's or another manager's JID.

Only after live verification, create a fresh, cryptographically random one-time token. Store its lowercase SHA-256 digest in `token`, the verified `remoteJid` in `target_jid`, an expiry 20 minutes from issue, and `max_messages=5`. Share the plaintext token privately with Joe. The activation message is `WOODLAND-PILOT:<token>` and produces no reply. He should then ask for available sofas, request an image, and test human handoff last. Text, image, and handoff sends all share the five-reply budget.

To stop the pilot, disable the invitation and expire the Joe session if it exists. Keep the authenticated webhook or pause the workflow during rollback. Restoring an unauthenticated workflow while a pilot is active is unsafe.

## Isolated regression tests

Install `@electric-sql/pglite@0.3.10` in a disposable dependency directory outside the repository, set `WOODLAND_TEST_NODE_MODULES` to that directory's `node_modules`, and run `node --test automation/whatsapp/pilot.test.mjs`. These tests exercise the workflow patch and actual PostgreSQL migration, not a live n8n or Evolution delivery.

- [Evolution 2.3.7 webhook implementation](https://github.com/evolution-foundation/evolution-api/blob/2.3.7/src/api/integrations/event/webhook/webhook.controller.ts)
- [n8n Webhook authentication](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.webhook/)
