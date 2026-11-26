# Woodland WhatsApp public beta

Use the existing Evolution Woodland instance, existing webhook URL, and n8n workflow `ZVNZSVSogiqU3qoK`. This release starts with the database send mode set to `off`. It does not use a separate workflow or invitation.

## Approval and verification sequence

1. Record the published n8n version and the current Evolution instance webhook configuration privately. Leave the destination, event selection and event URL behavior unchanged. Configure a dedicated `X-Woodland-Webhook-Secret` in the Evolution instance webhook and in an n8n **Header Auth** credential. Use the secure administration screens. Keep the value out of exports, command lines and logs. Evolution 2.3.7 supports per-instance headers. A global webhook without the header must not bypass the protected route.
2. Prepare a private export of the published workflow and apply `prepare-public-beta.mjs <input-export> <inactive-output> <header-auth-credential-id>`. Review the diff and apply it to the existing workflow in place. Do not import it as a second active workflow. The generated patch preserves the webhook path, graph and send credentials. Check that no proxy strips the header and no alternate webhook calls the same ingestion.
3. After approval, apply the migration. Confirm the new beta control is `off`. Change the Evolution instance header and publish the reviewed version in a coordinated window. Confirm missing and incorrect headers are rejected before normalization, and a genuine event from the existing Woodland instance reaches the authenticated webhook. Leave payload retention disabled. With mode `off`, no customer reply should be sent.
4. For the delivery check, set mode to `staff_check` and enter only the verified provider JID of one authorized real staff account, using a parameterized update and approved administration access. The JID must match the authenticated provider event exactly, including `@lid` where applicable. The staff member sends an available-sofas question, asks explicitly for a photo, and requests human help last. Confirm actual receipt on the handset and the provider acknowledgement. Confirm takeover blocks AI replies and that authorized staff resume restores them. Return mode to `off` at the end of testing.
5. Present the recorded results for final public approval. Only then set mode to `public` and clear the staff JID. New genuine WhatsApp senders will be eligible without invitations.

Only the database reply claim supplies the outbound destination. The claim is one-time, bound to the incoming message and sender, checks conversation state again, and expires after two minutes. The receiver allows up to six admitted messages per sender per minute and skips duplicates. The model ranks row IDs; the workflow renders facts from approved Supabase rows. Payment, order, discount and finance-related requests are routed to staff rather than acted on.

## Stop and recover

Immediately set `mode='off'` in the singleton control row. This blocks new admissions and outbound claims. A send already accepted by Evolution cannot be recalled. Pause the n8n workflow if necessary. Restore the recorded n8n version only after confirming it cannot reply publicly; do not reinstate an unauthenticated sending route. Preserve existing messages, handoffs and beta delivery records.

## Isolated checks

Install `@electric-sql/pglite@0.3.10` outside the repository, set `WOODLAND_TEST_NODE_MODULES` to its `node_modules`, and run `node --test automation/whatsapp/public-beta.test.mjs`. The test uses synthetic records and runs the actual SQL in a disposable PostgreSQL engine. It does not use Evolution, open the live webhook or send WhatsApp messages.
