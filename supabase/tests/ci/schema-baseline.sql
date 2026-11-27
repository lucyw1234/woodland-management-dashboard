-- Schema-only baseline for Woodland Orders QA. Apply only to a disposable project.
-- No production rows, identities or tokens are included.
create schema woodland;
revoke all on schema woodland from public,anon,authenticated;
create sequence woodland.order_number_seq;
create sequence woodland.ready_made_code_seq;
create table woodland."business_events" (
  "id" uuid default gen_random_uuid() not null,
  "event_key" text not null,
  "event_type" text not null,
  "aggregate_type" text not null,
  "aggregate_id" uuid not null,
  "payload" jsonb default '{}'::jsonb not null,
  "status" text default 'pending'::text not null,
  "created_at" timestamp with time zone default now() not null,
  "processed_at" timestamp with time zone,
  "last_error" text,
  "attempts" integer default 0 not null,
  "next_attempt_at" timestamp with time zone
);
alter table woodland."business_events" enable row level security;

create table woodland."conversations" (
  "id" uuid default gen_random_uuid() not null,
  "lead_id" uuid not null,
  "whatsapp_jid" text not null,
  "control_state" text default 'ai_paused'::text not null,
  "escalation_reason" text,
  "assigned_to" text,
  "last_message_at" timestamp with time zone,
  "human_taken_over_at" timestamp with time zone,
  "updated_at" timestamp with time zone default now() not null
);
alter table woodland."conversations" enable row level security;

create table woodland."customers" (
  "id" uuid default gen_random_uuid() not null,
  "full_name" text not null,
  "phone" text,
  "email" text,
  "notes" text,
  "source" text default 'dashboard'::text not null,
  "created_by" uuid,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);
alter table woodland."customers" enable row level security;

create table woodland."delivery_attempts" (
  "id" uuid default gen_random_uuid() not null,
  "event_id" uuid not null,
  "action_type" text not null,
  "idempotency_key" text not null,
  "status" text default 'held'::text not null,
  "destination_reference" text,
  "provider_transaction_id" text,
  "provider_result" jsonb,
  "attempt_count" integer default 0 not null,
  "last_error" text,
  "updated_at" timestamp with time zone default now() not null,
  "created_at" timestamp with time zone default now() not null
);
alter table woodland."delivery_attempts" enable row level security;

create table woodland."fundi_assignments" (
  "id" uuid default gen_random_uuid() not null,
  "order_id" uuid not null,
  "worker_name" text not null,
  "role" text,
  "agreed_amount_kes" numeric(12,2),
  "advances_kes" numeric(12,2) default 0 not null,
  "status" text default 'assigned'::text not null,
  "notes" text,
  "created_at" timestamp with time zone default now() not null
);
alter table woodland."fundi_assignments" enable row level security;

create table woodland."handoff_requests" (
  "id" uuid default gen_random_uuid() not null,
  "conversation_id" uuid not null,
  "reason" text not null,
  "request_status" text default 'pending'::text not null,
  "assigned_to" text,
  "human_notes" text,
  "created_at" timestamp with time zone default now() not null,
  "resolved_at" timestamp with time zone
);
alter table woodland."handoff_requests" enable row level security;

create table woodland."leads" (
  "id" uuid default gen_random_uuid() not null,
  "airtable_record_id" text,
  "customer_name" text,
  "whatsapp_jid" text not null,
  "phone_e164" text,
  "first_message" text,
  "source" text default 'whatsapp'::text not null,
  "stage" text default 'new'::text not null,
  "assigned_to" text,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);
alter table woodland."leads" enable row level security;

create table woodland."message_events" (
  "id" uuid default gen_random_uuid() not null,
  "conversation_id" uuid not null,
  "provider_message_id" text not null,
  "direction" text not null,
  "message_type" text default 'text'::text not null,
  "message_text" text,
  "event_timestamp" timestamp with time zone,
  "processing_status" text default 'received'::text not null,
  "created_at" timestamp with time zone default now() not null
);
alter table woodland."message_events" enable row level security;

create table woodland."notification_outbox" (
  "id" uuid default gen_random_uuid() not null,
  "handoff_id" uuid not null,
  "conversation_id" uuid not null,
  "channel" text not null,
  "recipient" text,
  "notification_text" text not null,
  "status" text default 'waiting_recipient'::text not null,
  "attempts" integer default 0 not null,
  "provider_message_id" text,
  "last_error" text,
  "created_at" timestamp with time zone default now() not null,
  "sent_at" timestamp with time zone
);
alter table woodland."notification_outbox" enable row level security;

create table woodland."operations_change_audit" (
  "id" uuid default gen_random_uuid() not null,
  "entity_type" text not null,
  "entity_id" uuid not null,
  "operation" text not null,
  "staff_id" uuid,
  "details" jsonb default '{}'::jsonb not null,
  "created_at" timestamp with time zone default now() not null
);
alter table woodland."operations_change_audit" enable row level security;

create table woodland."order_payments" (
  "id" uuid default gen_random_uuid() not null,
  "order_id" uuid not null,
  "external_payment_reference" text,
  "payment_method" text,
  "amount_kes" numeric(12,2) not null,
  "payment_date" timestamp with time zone,
  "verification_status" text default 'pending'::text not null,
  "verified_by" uuid,
  "verified_at" timestamp with time zone,
  "notes" text,
  "created_at" timestamp with time zone default now() not null
);
alter table woodland."order_payments" enable row level security;

create table woodland."orders" (
  "id" uuid default gen_random_uuid() not null,
  "airtable_record_id" text,
  "external_order_id" text,
  "lead_id" uuid,
  "product_id" uuid,
  "status" text default 'draft'::text not null,
  "quoted_total_kes" numeric(12,2),
  "verified_amount_paid_kes" numeric(12,2) default 0 not null,
  "payment_verified_by" text,
  "customer_specifications" jsonb default '{}'::jsonb not null,
  "delivery_date" timestamp with time zone,
  "updated_at" timestamp with time zone default now() not null,
  "created_at" timestamp with time zone default now() not null,
  "customer_id" uuid,
  "confirmed_at" timestamp with time zone,
  "confirmed_by" uuid,
  "cancelled_at" timestamp with time zone,
  "cancelled_by" uuid,
  "cancellation_reason" text
);
alter table woodland."orders" enable row level security;

create table woodland."payment_action_audit" (
  "id" uuid default gen_random_uuid() not null,
  "payment_id" uuid not null,
  "order_id" uuid not null,
  "action" text not null,
  "staff_id" uuid,
  "reason" text,
  "created_at" timestamp with time zone default now() not null
);
alter table woodland."payment_action_audit" enable row level security;

create table woodland."product_approval_audit" (
  "id" uuid default gen_random_uuid() not null,
  "product_id" uuid not null,
  "staff_id" uuid not null,
  "approval_basis" text not null,
  "price_at_approval" numeric(12,2),
  "created_at" timestamp with time zone default now() not null
);
alter table woodland."product_approval_audit" enable row level security;

create table woodland."production_steps" (
  "id" uuid default gen_random_uuid() not null,
  "order_id" uuid not null,
  "step_name" text not null,
  "sort_order" integer default 0 not null,
  "status" text default 'pending'::text not null,
  "assigned_staff_id" uuid,
  "target_date" date,
  "completed_at" timestamp with time zone,
  "notes" text,
  "updated_at" timestamp with time zone default now() not null
);
alter table woodland."production_steps" enable row level security;

create table woodland."products" (
  "id" uuid default gen_random_uuid() not null,
  "airtable_record_id" text,
  "product_code" text,
  "name" text not null,
  "category" text,
  "description" text,
  "starting_price_kes" numeric(12,2),
  "pricing_type" text default 'quote_required'::text not null,
  "availability" text default 'unverified'::text not null,
  "image_urls" jsonb default '[]'::jsonb not null,
  "specifications" jsonb default '{}'::jsonb not null,
  "catalog_approved" boolean default false not null,
  "ai_visible" boolean default false not null,
  "verified_at" timestamp with time zone,
  "updated_at" timestamp with time zone default now() not null,
  "published_image_urls" jsonb default '[]'::jsonb not null
);
alter table woodland."products" enable row level security;

create table woodland."ready_made_status_audit" (
  "id" uuid default gen_random_uuid() not null,
  "ready_made_id" uuid not null,
  "old_status" text,
  "new_status" text not null,
  "changed_by" uuid,
  "reservation_reference" text,
  "reason" text,
  "changed_at" timestamp with time zone default now() not null
);
alter table woodland."ready_made_status_audit" enable row level security;

create table woodland."ready_mades" (
  "id" uuid default gen_random_uuid() not null,
  "airtable_record_id" text,
  "item_code" text default ('RM-'::text || lpad((nextval('woodland.ready_made_code_seq'::regclass))::text, 6, '0'::text)),
  "product_id" uuid,
  "name" text not null,
  "colour" text,
  "status" text default 'Available'::text not null,
  "selling_price_kes" numeric(12,2),
  "date_added" date,
  "date_sold" date,
  "excel_row_key" text,
  "source" text default 'dashboard'::text not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "reservation_reference" text,
  "reserved_at" timestamp with time zone,
  "reserved_by" uuid
);
alter table woodland."ready_mades" enable row level security;

create table woodland."receipts" (
  "id" uuid default gen_random_uuid() not null,
  "order_id" uuid not null,
  "payment_id" uuid,
  "receipt_request_key" text not null,
  "receipt_number" text,
  "document_url" text,
  "document_provider" text,
  "status" text default 'draft'::text not null,
  "approved_by" uuid,
  "approved_at" timestamp with time zone,
  "generated_at" timestamp with time zone,
  "created_at" timestamp with time zone default now() not null
);
alter table woodland."receipts" enable row level security;

create table woodland."staff_accounts" (
  "id" uuid default gen_random_uuid() not null,
  "auth_user_id" uuid,
  "email" text not null,
  "display_name" text not null,
  "role" text not null,
  "active" boolean default false not null,
  "whatsapp_jid" text,
  "whatsapp_notifications_enabled" boolean default false not null,
  "created_at" timestamp with time zone default now() not null
);
alter table woodland."staff_accounts" enable row level security;

create table woodland."staff_outbound_messages" (
  "id" uuid default gen_random_uuid() not null,
  "conversation_id" uuid not null,
  "author_staff_id" uuid not null,
  "body" text not null,
  "status" text default 'draft'::text not null,
  "provider_message_id" text,
  "attempts" integer default 0 not null,
  "last_error" text,
  "created_at" timestamp with time zone default now() not null,
  "sent_at" timestamp with time zone
);
alter table woodland."staff_outbound_messages" enable row level security;

alter table woodland."business_events" add constraint "business_events_pkey" PRIMARY KEY (id);
alter table woodland."conversations" add constraint "conversations_pkey" PRIMARY KEY (id);
alter table woodland."customers" add constraint "customers_pkey" PRIMARY KEY (id);
alter table woodland."delivery_attempts" add constraint "delivery_attempts_pkey" PRIMARY KEY (id);
alter table woodland."fundi_assignments" add constraint "fundi_assignments_pkey" PRIMARY KEY (id);
alter table woodland."handoff_requests" add constraint "handoff_requests_pkey" PRIMARY KEY (id);
alter table woodland."leads" add constraint "leads_pkey" PRIMARY KEY (id);
alter table woodland."message_events" add constraint "message_events_pkey" PRIMARY KEY (id);
alter table woodland."notification_outbox" add constraint "notification_outbox_pkey" PRIMARY KEY (id);
alter table woodland."operations_change_audit" add constraint "operations_change_audit_pkey" PRIMARY KEY (id);
alter table woodland."order_payments" add constraint "order_payments_pkey" PRIMARY KEY (id);
alter table woodland."orders" add constraint "orders_pkey" PRIMARY KEY (id);
alter table woodland."payment_action_audit" add constraint "payment_action_audit_pkey" PRIMARY KEY (id);
alter table woodland."product_approval_audit" add constraint "product_approval_audit_pkey" PRIMARY KEY (id);
alter table woodland."production_steps" add constraint "production_steps_pkey" PRIMARY KEY (id);
alter table woodland."products" add constraint "products_pkey" PRIMARY KEY (id);
alter table woodland."ready_made_status_audit" add constraint "ready_made_status_audit_pkey" PRIMARY KEY (id);
alter table woodland."ready_mades" add constraint "ready_mades_pkey" PRIMARY KEY (id);
alter table woodland."receipts" add constraint "receipts_pkey" PRIMARY KEY (id);
alter table woodland."staff_accounts" add constraint "staff_accounts_pkey" PRIMARY KEY (id);
alter table woodland."staff_outbound_messages" add constraint "staff_outbound_messages_pkey" PRIMARY KEY (id);
alter table woodland."business_events" add constraint "business_events_event_key_key" UNIQUE (event_key);
alter table woodland."conversations" add constraint "conversations_whatsapp_jid_key" UNIQUE (whatsapp_jid);
alter table woodland."delivery_attempts" add constraint "delivery_attempts_idempotency_key_key" UNIQUE (idempotency_key);
alter table woodland."leads" add constraint "leads_airtable_record_id_key" UNIQUE (airtable_record_id);
alter table woodland."leads" add constraint "leads_whatsapp_jid_key" UNIQUE (whatsapp_jid);
alter table woodland."message_events" add constraint "message_events_provider_message_id_key" UNIQUE (provider_message_id);
alter table woodland."notification_outbox" add constraint "notification_outbox_handoff_id_channel_key" UNIQUE (handoff_id, channel);
alter table woodland."order_payments" add constraint "order_payments_external_payment_reference_key" UNIQUE (external_payment_reference);
alter table woodland."orders" add constraint "orders_airtable_record_id_key" UNIQUE (airtable_record_id);
alter table woodland."orders" add constraint "orders_external_order_id_key" UNIQUE (external_order_id);
alter table woodland."production_steps" add constraint "production_steps_order_id_step_name_key" UNIQUE (order_id, step_name);
alter table woodland."products" add constraint "products_airtable_record_id_key" UNIQUE (airtable_record_id);
alter table woodland."products" add constraint "products_product_code_key" UNIQUE (product_code);
alter table woodland."ready_mades" add constraint "ready_mades_airtable_record_id_key" UNIQUE (airtable_record_id);
alter table woodland."ready_mades" add constraint "ready_mades_excel_row_key_key" UNIQUE (excel_row_key);
alter table woodland."ready_mades" add constraint "ready_mades_item_code_key" UNIQUE (item_code);
alter table woodland."receipts" add constraint "receipts_receipt_number_key" UNIQUE (receipt_number);
alter table woodland."receipts" add constraint "receipts_receipt_request_key_key" UNIQUE (receipt_request_key);
alter table woodland."staff_accounts" add constraint "staff_accounts_auth_user_id_key" UNIQUE (auth_user_id);
alter table woodland."staff_accounts" add constraint "staff_accounts_email_key" UNIQUE (email);
alter table woodland."business_events" add constraint "business_events_aggregate_type_check" CHECK ((aggregate_type = ANY (ARRAY['order'::text, 'ready_made'::text])));
alter table woodland."business_events" add constraint "business_events_event_type_check" CHECK ((event_type = ANY (ARRAY['ORDER_RECEIVED'::text, 'ORDER_READY'::text, 'ORDER_CHANGED'::text, 'RECEIPT_APPROVED'::text, 'READY_MADE_UPSERT'::text, 'READY_MADE_SOLD'::text, 'PRODUCTION_REVIEW'::text])));
alter table woodland."business_events" add constraint "business_events_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'processing'::text, 'completed'::text, 'failed'::text, 'held'::text, 'cancelled'::text])));
alter table woodland."conversations" add constraint "conversations_control_state_check" CHECK ((control_state = ANY (ARRAY['ai_active'::text, 'needs_human'::text, 'human_handling'::text, 'ai_paused'::text, 'resolved'::text])));
alter table woodland."customers" add constraint "customers_full_name_check" CHECK (((length(TRIM(BOTH FROM full_name)) >= 2) AND (length(TRIM(BOTH FROM full_name)) <= 180)));
alter table woodland."delivery_attempts" add constraint "delivery_attempts_action_type_check" CHECK ((action_type = ANY (ARRAY['sms_received'::text, 'sms_ready'::text, 'excel_sales_upsert'::text, 'excel_ready_mades_upsert'::text, 'receipt_doc'::text])));
alter table woodland."delivery_attempts" add constraint "delivery_attempts_status_check" CHECK ((status = ANY (ARRAY['held'::text, 'pending'::text, 'sending'::text, 'succeeded'::text, 'failed'::text, 'needs_review'::text])));
alter table woodland."fundi_assignments" add constraint "fundi_assignments_advances_kes_check" CHECK ((advances_kes >= (0)::numeric));
alter table woodland."fundi_assignments" add constraint "fundi_assignments_agreed_amount_kes_check" CHECK (((agreed_amount_kes IS NULL) OR (agreed_amount_kes >= (0)::numeric)));
alter table woodland."fundi_assignments" add constraint "fundi_assignments_status_check" CHECK ((status = ANY (ARRAY['assigned'::text, 'in_progress'::text, 'completed'::text, 'closed'::text])));
alter table woodland."handoff_requests" add constraint "handoff_requests_request_status_check" CHECK ((request_status = ANY (ARRAY['pending'::text, 'acknowledged'::text, 'resolved'::text, 'cancelled'::text])));
alter table woodland."message_events" add constraint "message_events_direction_check" CHECK ((direction = ANY (ARRAY['incoming'::text, 'outgoing'::text])));
alter table woodland."notification_outbox" add constraint "notification_outbox_channel_check" CHECK ((channel = ANY (ARRAY['dashboard'::text, 'whatsapp'::text])));
alter table woodland."notification_outbox" add constraint "notification_outbox_status_check" CHECK ((status = ANY (ARRAY['waiting_recipient'::text, 'queued'::text, 'sending'::text, 'sent'::text, 'failed'::text, 'cancelled'::text])));
alter table woodland."operations_change_audit" add constraint "operations_change_audit_entity_type_check" CHECK ((entity_type = ANY (ARRAY['customer'::text, 'order'::text])));
alter table woodland."order_payments" add constraint "order_payments_amount_kes_check" CHECK ((amount_kes > (0)::numeric));
alter table woodland."order_payments" add constraint "order_payments_verification_status_check" CHECK ((verification_status = ANY (ARRAY['pending'::text, 'verified'::text, 'rejected'::text, 'refunded'::text])));
alter table woodland."order_payments" add constraint "payment_verified_consistency" CHECK (((verification_status <> 'verified'::text) OR ((verified_by IS NOT NULL) AND (verified_at IS NOT NULL))));
alter table woodland."orders" add constraint "orders_quoted_total_kes_check" CHECK (((quoted_total_kes IS NULL) OR (quoted_total_kes >= (0)::numeric)));
alter table woodland."orders" add constraint "orders_verified_amount_paid_kes_check" CHECK ((verified_amount_paid_kes >= (0)::numeric));
alter table woodland."payment_action_audit" add constraint "payment_action_audit_action_check" CHECK ((action = ANY (ARRAY['submitted'::text, 'verified'::text, 'rejected'::text, 'receipt_requested'::text])));
alter table woodland."production_steps" add constraint "production_steps_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'in_progress'::text, 'blocked'::text, 'completed'::text])));
alter table woodland."products" add constraint "no_unapproved_ai_products" CHECK (((NOT ai_visible) OR catalog_approved));
alter table woodland."products" add constraint "products_availability_check" CHECK ((availability = ANY (ARRAY['available'::text, 'made_to_order'::text, 'unavailable'::text, 'unverified'::text])));
alter table woodland."products" add constraint "products_pricing_type_check" CHECK ((pricing_type = ANY (ARRAY['fixed'::text, 'starting_from'::text, 'quote_required'::text])));
alter table woodland."products" add constraint "products_starting_price_kes_check" CHECK (((starting_price_kes IS NULL) OR (starting_price_kes >= (0)::numeric)));
alter table woodland."ready_mades" add constraint "ready_mades_selling_price_kes_check" CHECK (((selling_price_kes IS NULL) OR (selling_price_kes >= (0)::numeric)));
alter table woodland."ready_mades" add constraint "ready_mades_status_check" CHECK ((status = ANY (ARRAY['Available'::text, 'Reserved'::text, 'Sold'::text, 'Unavailable'::text])));
alter table woodland."ready_mades" add constraint "sold_date_valid" CHECK (((status = 'Sold'::text) OR (date_sold IS NULL)));
alter table woodland."receipts" add constraint "receipt_approval_required" CHECK (((status <> ALL (ARRAY['approved'::text, 'generating'::text, 'issued'::text])) OR ((approved_by IS NOT NULL) AND (approved_at IS NOT NULL))));
alter table woodland."receipts" add constraint "receipts_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'approved'::text, 'generating'::text, 'issued'::text, 'failed'::text, 'cancelled'::text])));
alter table woodland."staff_accounts" add constraint "staff_accounts_role_check" CHECK ((role = ANY (ARRAY['owner'::text, 'manager'::text, 'sales'::text, 'accounts'::text])));
alter table woodland."staff_outbound_messages" add constraint "staff_outbound_messages_body_check" CHECK (((char_length(body) >= 1) AND (char_length(body) <= 4096)));
alter table woodland."staff_outbound_messages" add constraint "staff_outbound_messages_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'queued'::text, 'sending'::text, 'sent'::text, 'failed'::text, 'cancelled'::text])));
alter table woodland."conversations" add constraint "conversations_lead_id_fkey" FOREIGN KEY (lead_id) REFERENCES woodland.leads(id);
alter table woodland."customers" add constraint "customers_created_by_fkey" FOREIGN KEY (created_by) REFERENCES woodland.staff_accounts(id);
alter table woodland."delivery_attempts" add constraint "delivery_attempts_event_id_fkey" FOREIGN KEY (event_id) REFERENCES woodland.business_events(id);
alter table woodland."fundi_assignments" add constraint "fundi_assignments_order_id_fkey" FOREIGN KEY (order_id) REFERENCES woodland.orders(id);
alter table woodland."handoff_requests" add constraint "handoff_requests_conversation_id_fkey" FOREIGN KEY (conversation_id) REFERENCES woodland.conversations(id);
alter table woodland."message_events" add constraint "message_events_conversation_id_fkey" FOREIGN KEY (conversation_id) REFERENCES woodland.conversations(id);
alter table woodland."notification_outbox" add constraint "notification_outbox_conversation_id_fkey" FOREIGN KEY (conversation_id) REFERENCES woodland.conversations(id);
alter table woodland."notification_outbox" add constraint "notification_outbox_handoff_id_fkey" FOREIGN KEY (handoff_id) REFERENCES woodland.handoff_requests(id);
alter table woodland."operations_change_audit" add constraint "operations_change_audit_staff_id_fkey" FOREIGN KEY (staff_id) REFERENCES woodland.staff_accounts(id);
alter table woodland."order_payments" add constraint "order_payments_order_id_fkey" FOREIGN KEY (order_id) REFERENCES woodland.orders(id);
alter table woodland."order_payments" add constraint "order_payments_verified_by_fkey" FOREIGN KEY (verified_by) REFERENCES woodland.staff_accounts(id);
alter table woodland."orders" add constraint "orders_cancelled_by_fkey" FOREIGN KEY (cancelled_by) REFERENCES woodland.staff_accounts(id);
alter table woodland."orders" add constraint "orders_confirmed_by_fkey" FOREIGN KEY (confirmed_by) REFERENCES woodland.staff_accounts(id);
alter table woodland."orders" add constraint "orders_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES woodland.customers(id);
alter table woodland."orders" add constraint "orders_lead_id_fkey" FOREIGN KEY (lead_id) REFERENCES woodland.leads(id);
alter table woodland."orders" add constraint "orders_product_id_fkey" FOREIGN KEY (product_id) REFERENCES woodland.products(id);
alter table woodland."payment_action_audit" add constraint "payment_action_audit_order_id_fkey" FOREIGN KEY (order_id) REFERENCES woodland.orders(id);
alter table woodland."payment_action_audit" add constraint "payment_action_audit_payment_id_fkey" FOREIGN KEY (payment_id) REFERENCES woodland.order_payments(id);
alter table woodland."payment_action_audit" add constraint "payment_action_audit_staff_id_fkey" FOREIGN KEY (staff_id) REFERENCES woodland.staff_accounts(id);
alter table woodland."product_approval_audit" add constraint "product_approval_audit_product_id_fkey" FOREIGN KEY (product_id) REFERENCES woodland.products(id);
alter table woodland."product_approval_audit" add constraint "product_approval_audit_staff_id_fkey" FOREIGN KEY (staff_id) REFERENCES woodland.staff_accounts(id);
alter table woodland."production_steps" add constraint "production_steps_assigned_staff_id_fkey" FOREIGN KEY (assigned_staff_id) REFERENCES woodland.staff_accounts(id);
alter table woodland."production_steps" add constraint "production_steps_order_id_fkey" FOREIGN KEY (order_id) REFERENCES woodland.orders(id);
alter table woodland."ready_made_status_audit" add constraint "ready_made_status_audit_changed_by_fkey" FOREIGN KEY (changed_by) REFERENCES woodland.staff_accounts(id);
alter table woodland."ready_made_status_audit" add constraint "ready_made_status_audit_ready_made_id_fkey" FOREIGN KEY (ready_made_id) REFERENCES woodland.ready_mades(id);
alter table woodland."ready_mades" add constraint "ready_mades_product_id_fkey" FOREIGN KEY (product_id) REFERENCES woodland.products(id);
alter table woodland."ready_mades" add constraint "ready_mades_reserved_by_fkey" FOREIGN KEY (reserved_by) REFERENCES woodland.staff_accounts(id);
alter table woodland."receipts" add constraint "receipts_approved_by_fkey" FOREIGN KEY (approved_by) REFERENCES woodland.staff_accounts(id);
alter table woodland."receipts" add constraint "receipts_order_id_fkey" FOREIGN KEY (order_id) REFERENCES woodland.orders(id);
alter table woodland."receipts" add constraint "receipts_payment_id_fkey" FOREIGN KEY (payment_id) REFERENCES woodland.order_payments(id);
alter table woodland."staff_outbound_messages" add constraint "staff_outbound_messages_author_staff_id_fkey" FOREIGN KEY (author_staff_id) REFERENCES woodland.staff_accounts(id);
alter table woodland."staff_outbound_messages" add constraint "staff_outbound_messages_conversation_id_fkey" FOREIGN KEY (conversation_id) REFERENCES woodland.conversations(id);

CREATE OR REPLACE FUNCTION woodland.enqueue_order_status_event()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'woodland', 'pg_temp'
AS $function$
declare v_kind text;
begin
 if tg_op='UPDATE' and new.status is not distinct from old.status then return new; end if;
 if new.status='Received' then v_kind:='ORDER_RECEIVED';
 elsif new.status='Ready' then v_kind:='ORDER_READY';
 else return new; end if;
 insert into woodland.business_events(event_key,event_type,aggregate_type,aggregate_id,payload,status)
 values('order:'||new.id||':'||v_kind||':'||gen_random_uuid(),v_kind,'order',new.id,
 jsonb_build_object('order_id',new.id,'airtable_id',new.airtable_record_id,'order_number',new.external_order_id,
 'status',new.status,'total_sale_price',new.quoted_total_kes,'verified_paid',new.verified_amount_paid_kes,
 'lead_id',new.lead_id,'product_id',new.product_id),'held');
 return new;
end $function$;

CREATE OR REPLACE FUNCTION woodland.enqueue_receipt_approval()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'woodland', 'pg_temp'
AS $function$
begin
 if new.status='approved' and (tg_op='INSERT' or old.status is distinct from 'approved') then
 insert into woodland.business_events(event_key,event_type,aggregate_type,aggregate_id,payload,status)
 values('receipt:'||new.receipt_request_key,'RECEIPT_APPROVED','order',new.order_id,
 jsonb_build_object('receipt_id',new.id,'receipt_request_key',new.receipt_request_key,'order_id',new.order_id,
 'payment_id',new.payment_id),'held')
 on conflict(event_key) do nothing;
 end if;
 return new;
end $function$;

CREATE OR REPLACE FUNCTION woodland.stage_held_delivery_attempts()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'woodland', 'pg_temp'
AS $function$
declare v_action text;
begin
 if new.event_type='ORDER_RECEIVED' then
  foreach v_action in array array['sms_received','excel_sales_upsert'] loop
   insert into woodland.delivery_attempts(event_id,action_type,idempotency_key,status)
   values(new.id,v_action,new.event_key||':'||v_action,'held') on conflict(idempotency_key) do nothing;
  end loop;
 elsif new.event_type='ORDER_READY' then
  foreach v_action in array array['sms_ready','excel_sales_upsert'] loop
   insert into woodland.delivery_attempts(event_id,action_type,idempotency_key,status)
   values(new.id,v_action,new.event_key||':'||v_action,'held') on conflict(idempotency_key) do nothing;
  end loop;
 elsif new.event_type='RECEIPT_APPROVED' then
  insert into woodland.delivery_attempts(event_id,action_type,idempotency_key,status)
  values(new.id,'receipt_doc',new.event_key||':receipt_doc','held') on conflict(idempotency_key) do nothing;
 elsif new.event_type in ('READY_MADE_UPSERT','READY_MADE_SOLD') then
  insert into woodland.delivery_attempts(event_id,action_type,idempotency_key,status)
  values(new.id,'excel_ready_mades_upsert',new.event_key||':excel_ready_mades_upsert','held')
  on conflict(idempotency_key) do nothing;
 end if;
 return new;
end $function$;

CREATE TRIGGER trg_order_status_business_event AFTER INSERT OR UPDATE OF status ON woodland.orders FOR EACH ROW EXECUTE FUNCTION woodland.enqueue_order_status_event();
CREATE TRIGGER trg_receipt_approval_event AFTER INSERT OR UPDATE OF status ON woodland.receipts FOR EACH ROW EXECUTE FUNCTION woodland.enqueue_receipt_approval();
CREATE TRIGGER trg_stage_delivery_attempts AFTER INSERT ON woodland.business_events FOR EACH ROW EXECUTE FUNCTION woodland.stage_held_delivery_attempts();

create view woodland.verified_order_balances with (security_invoker=true) as
 SELECT o.id AS order_id,
    o.external_order_id,
    o.quoted_total_kes AS total_price_kes,
    COALESCE(sum(p.amount_kes) FILTER (WHERE p.verification_status = 'verified'::text), 0::numeric)::numeric(12,2) AS verified_payments_kes,
        CASE
            WHEN o.quoted_total_kes IS NULL THEN NULL::numeric
            ELSE o.quoted_total_kes - COALESCE(sum(p.amount_kes) FILTER (WHERE p.verification_status = 'verified'::text), 0::numeric)
        END AS balance_kes,
    count(p.id) FILTER (WHERE p.verification_status = 'pending'::text) AS pending_payment_records
   FROM woodland.orders o
     LEFT JOIN woodland.order_payments p ON p.order_id = o.id
  GROUP BY o.id, o.external_order_id, o.quoted_total_kes;
revoke all on woodland.verified_order_balances from public,anon,authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('woodland-product-photos','woodland-product-photos',false,5242880,array['image/jpeg','image/png','image/webp']);
