# LaundryFlow notification outbox

## Database contract

The Supabase migrations `018_notification_outbox`, `019_fix_order_created_payload_items`, and `020_harden_notification_rpc_role_check` add a private, durable notification queue.

Events are created transactionally by Postgres triggers:

- `order.created`: created after the order line-item INSERT statement completes; payload includes all items and the calculated total.
- `order.status_changed`: emitted only when the order status actually changes.
- `payment.received`: emitted only when a payment row is `completed`. The existing payment RPC marks staff-recorded payments completed. M-Pesa provider callback verification is a separate future integration.

The outbox table is `private.notification_outbox`. It has RLS enabled and no direct grants to browser roles or service_role. Workers must use the two restricted RPCs:

- `POST /rest/v1/rpc/claim_notification_events` with JSON body `{"p_limit":20}`
- `POST /rest/v1/rpc/acknowledge_notification_event` with JSON body `{"p_event_id":"<uuid>","p_success":true,"p_error":null}`

Both RPCs require a Supabase service-role JWT. Never put the service-role key in a frontend or commit it to this repository.

## n8n credentials

Create a Header Auth credential named `LaundryFlow Supabase Service Role` with:

- Header name: `Authorization`
- Value: `Bearer <legacy service_role JWT>` from Supabase Dashboard → Project Settings → API Keys → Legacy API Keys.

In each Supabase RPC HTTP Request node, add these additional headers:
- `apikey: <publishable key>` (the publishable key is safe for client-side use)
- `Content-Type: application/json`

Use the legacy `service_role` JWT for the Bearer token because the database RPCs explicitly verify the JWT role claim. Do not substitute a modern `sb_secret_...` key in the Bearer field. Keep the privileged key only in the encrypted n8n credential; never paste it into workflow JSON, chat, Git, or the business portal.

The existing `WAHA API` credential remains a separate Header Auth credential using `X-Api-Key`.

## Worker flow

Use a Schedule Trigger (every 10 seconds) and process a small batch (20):

1. POST to `https://wmoakebxvodswsokccmp.supabase.co/rest/v1/rpc/claim_notification_events` with `{"p_limit":20}`.
2. Split the returned JSON array into individual event items.
3. Build the WhatsApp destination from `payload.customer_phone`: strip all non-digits; if the number begins with `0`, replace that prefix with `254`; append `@c.us`. If it begins with `+`, strip the plus before appending.
4. Format messages by event type:
   - `order.created`: order number, itemized services/quantities, total in KSh, and a note that staff will confirm collection/delivery arrangements. Do not ask the customer to select delivery/pickup until the inbound preference workflow is implemented.
   - `order.status_changed`: customer-friendly status text for pending, processing, ready, collected, delivered, or cancelled.
   - `payment.received`: amount received, payment method, cumulative amount paid, and remaining balance.
5. POST to `http://laundryflow-waha:3000/api/sendText` with the `WAHA API` credential and body:
   `{"session":"default","chatId":"<phone>@c.us","text":"<message>"}`
6. On successful WAHA response, POST to `https://wmoakebxvodswsokccmp.supabase.co/rest/v1/rpc/acknowledge_notification_event` with `p_success:true`.
7. On a delivery error, call the same acknowledgment RPC with `p_success:false` and `p_error` set to the error text. The database retries with exponential backoff, up to 8 attempts, then moves the event to `dead`.

The claim RPC uses row locks with `SKIP LOCKED` and a three-minute lease, so multiple workers will not normally claim the same event. If a worker crashes after WhatsApp accepts a message but before acknowledgment, the event can be retried; WhatsApp delivery is therefore at-least-once, not exactly-once. Keep message text concise and include the order number so a rare duplicate is recognizable.

## Current scope

The outbox is live in the Supabase project. Customer-facing delivery/pickup selection and inbound WhatsApp replies are not implemented yet. Payment messages reflect completed payment records; automated M-Pesa STK Push/callback verification is not implemented yet.

## Import the ready-made n8n workflow

Import `infrastructure/automation/workflows/laundryflow-notification-worker.json` into the LaundryFlow n8n instance at `http://localhost:5679`.

After import, open the credential selector on each HTTP Request node and select the saved credentials:
- **Claim notification events**, **Acknowledge delivery**, and **Record delivery failure**: `LaundryFlow Supabase Service Role`.
- **Send WhatsApp via WAHA**: `WAHA API`.

If n8n does not automatically match credentials by name during import, select them manually in those nodes. The workflow JSON intentionally contains no privileged credential values.

The workflow is imported inactive. Save it, execute it once manually to verify it runs without errors, then activate it. It polls every 10 seconds and claims at most 20 events per run. The customer phone number is normalized to Kenya's `254...` format before adding WAHA's `@c.us` suffix.

The worker routes invalid/missing phone numbers and WAHA send errors to the failure acknowledgment RPC. Successful WAHA responses go to the success acknowledgment RPC. If an acknowledgment request itself fails, the database's three-minute claim lease allows the event to be reclaimed after expiry.

**Demo test:** create a test laundry order using a customer phone number whose WhatsApp account you can access, then check the n8n execution and the WhatsApp message. A completed payment record and an order status change should produce their own messages. Do not create fake payment-completed records in a production business.
