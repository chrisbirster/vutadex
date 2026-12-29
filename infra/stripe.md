# Vutadex Plus billing

The Cloudflare Worker creates Stripe-hosted Checkout sessions for a single recurring **US$5.99 monthly** or **US$49 yearly** membership. Stripe collects the card. Customers manage renewals and payment methods in the hosted customer portal. The original closet owner already has Plus and cannot purchase a second membership.

## Configure Stripe

Use the same merchant account and mode for the API key, event destination and portal. Verify the business, public support contacts, cancellation terms, tax handling and payout setup before offering paid subscriptions. Checkout uses USD card payments, with no trial, coupons or automatic tax calculation. It creates the recurring price inline, so there are no product or price IDs to provision.

1. Enable card payments. Create a separate **Vutadex Plus** [portal configuration](https://docs.stripe.com/api/customer_portal/configurations/create) in the merchant account. Keep the existing default configuration unchanged. Enable invoice history, payment method updates and cancellation at the end of the paid term. Disable subscription updates, including plan switches, quantity changes, coupons and pauses. Set the return URL to `https://vutadex.com/outfits`. Use the standard `checkout.stripe.com` and `billing.stripe.com` domains. Save the active configuration ID (`bpc_…`) as `STRIPE_PORTAL_CONFIGURATION_ID`. Verify that this ID belongs to the dedicated configuration and that its subscription updates remain disabled. The Worker passes this server-selected ID to every portal session.
2. In [Workbench](https://dashboard.stripe.com/webhooks), create an HTTPS event destination for **your account**, using snapshot events. Use `https://vutadex.com/api/billing/webhook` directly, without a redirect, login challenge or browser-only check. Match the pinned SDK API version `2026-12-16.endive`. Select the events below. Store this destination’s signing secret as `STRIPE_WEBHOOK_SECRET`.
3. Create a dedicated [restricted key](https://dashboard.stripe.com/apikeys) for the Worker. Store it as `STRIPE_SECRET_KEY`. Start with the resource permissions below. Verify with a matching sandbox key and Stripe request logs. Stripe can group or include permissions under other resources. Leave unrelated permissions and Connect access disabled.
4. Set `PUBLIC_SIGNUP=1` for the [SST deployment](./README.md). SST applies `migrations/0005_billing.sql` before serving the Worker. Keep credentials out of Git, public build variables, logs, URLs and screenshots. A valid-looking ID or key alone does not verify the merchant or portal settings.

### Deployment options

- **Dashboard-managed** — Add `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` and `STRIPE_PORTAL_CONFIGURATION_ID` as **Secret** bindings on the production Worker. Deploy the version with all three together. Alternatively, provide just the portal ID to SST and store both credentials in Cloudflare.
- **SST-managed** — Provide all three values in the private deployment environment. SST validates their formats and binds all three as secrets. It rejects a partial credential pair or an explicit pair without a portal ID.

SST requests preservation of existing `secret_text` bindings on the same Worker. Omitting the variables on a later deploy does not intentionally remove them. Check the three secret names after deployment. A replacement Worker needs its own bindings. Missing credentials disable paid access and checkout for ordinary users. A missing or malformed portal ID prevents new checkout and portal sessions while allowing existing paid access, sync and signed webhook reconciliation. The Worker never falls back to the merchant’s default portal.

### Event subscriptions

- `checkout.session.completed`
- `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `customer.subscription.paused`, `customer.subscription.resumed`
- `invoice.paid`, `invoice.payment_failed`

### Worker key permissions

| Stripe resource | Access | Purpose |
| --- | --- | --- |
| Customers | Write | Create the closet’s dedicated Stripe customer |
| Checkout Sessions | Write | Create, retrieve and expire hosted sessions with inline product and price data |
| Customer Portal | Write | Create a short-lived management session for the signed-in customer |
| Subscriptions | Read | List subscriptions for the mapped customer |
| Invoices | Read | Expand and inspect the latest invoice |
| Prices and Products | Read | Inspect recurring terms, including any read access bundled with Checkout |

The Worker never calls the payouts, transfers, refunds, webhook administration or account management APIs. If a sandbox call fails with a permissions error, review the exact endpoint and the missing permission in Stripe request logs. Keep unrestricted keys out of routine deployments.

## Verify before launch

1. Run `npm run typecheck` and `node --test tests/billing.test.mjs`. These tests use the real SDK and locally signed fixtures with mocked provider HTTP. They perform no financial transactions.
2. Exercise a separate Stripe sandbox against an isolated local Worker and D1 database. For local Wrangler, set `PUBLIC_SIGNUP=1` and use a test key, the signing secret from the corresponding [Stripe CLI listener](https://docs.stripe.com/stripe-cli/use-cli), and a separate sandbox portal ID in `STRIPE_PORTAL_CONFIGURATION_ID`. Forward events to the local Worker’s `/api/billing/webhook` endpoint. Production and all `vutadex.com` subdomains reject test keys.
3. With a verified non-owner test account, inspect the monthly and yearly totals in Checkout. Switching periods must expire the prior checkout. Use [Stripe test payment methods](https://docs.stripe.com/testing) only in the sandbox. Confirm the signed webhook returns HTTP 200, the correct closet gains Plus and a second closet remains Free. A bare success URL must grant nothing.
4. Check that the portal offers no plan switches and supports cancellation at term end. Check a failed renewal, expiry and duplicate event delivery. Confirm that edits and removals remain available when a closet downgrades over its Free limit. Never test using a real card or a live charge.
5. For production, verify the live key, destination and portal belong to the intended merchant. Confirm unsigned webhook POSTs fail, signed-out checkout is rejected, and both plan selections show the expected terms. Monitor Workbench delivery failures and payment failures after launch.

## How access is granted

The Worker uses the authenticated user ID and a unique D1 customer mapping. Only the selected cadence comes from the browser. Stripe receives the account email and opaque user identifier, with no closet items or photos. D1 stores billing identifiers, an idempotency reservation, limits and the paid-through timestamp. Checkout and portal URLs are temporary credentials and must stay private.

The SDK checks the signature on the original webhook body. Each accepted event triggers a fresh subscription lookup. Active status, customer, user metadata, mode, currency, amount, single-item recurrence, paid invoice and remaining term must match. A stale event cannot reinstate a canceled subscription. Pending and past-due subscriptions block a second checkout. Use the portal to resolve payment issues. Review refunds and disputes in Stripe separately. This integration does not automatically cancel a subscription upon a refund or dispute.

## Pause, recover or roll back

- To pause new sales, block only `POST /api/billing/checkout` on `vutadex.com` at Cloudflare. Expire outstanding hosted Checkout sessions in Stripe if an immediate stop is necessary. Otherwise, previously issued links remain usable for up to two hours. Keep sign-in, portal, sync and webhook routes operating.
- To roll back application code, use a billing-compatible Worker version with the same D1 database, customer mappings, origin and secrets. Preserve the migration and existing wardrobes. Removing credentials, reverting to owner-only login or moving the apex route would disrupt paid customer access. None of those actions stops Stripe renewals.
- For a credential incident, rotate the affected secret, redeploy securely, verify delivery and revoke the old credential. In Workbench, [resend failed events](https://docs.stripe.com/webhooks). Reconciliation uses Stripe’s current state. Confirm one paid account and one Free account before reopening checkout.
- For permanent shutdown, arrange customer communication, assistance, cancellations and any refunds separately with the merchant’s authorization. Keep the portal and event handler available while subscriptions run off.

References include Stripe’s [key safety guidance](https://docs.stripe.com/keys-best-practices), [resource permissions](https://docs.stripe.com/stripe-apps/reference/permissions), [Checkout API](https://docs.stripe.com/api/checkout/sessions/create), [portal configuration](https://docs.stripe.com/customer-management/configure-portal) and [subscription event lifecycle](https://docs.stripe.com/billing/subscriptions/webhooks).
