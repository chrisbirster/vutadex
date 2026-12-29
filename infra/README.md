# Deploy Vutadex to Cloudflare

Use the root README to preview locally. The production steps here create Cloudflare resources and can incur charges. Run them from the project root on a trusted machine with Node 22.18 or newer. Keep the private export outside the frontend folder.

## Account setup

1. Use a free subdomain to test the deployment. The production apex uses a route over the existing Cloudflare Worker. Enable R2 and D1 for this account. SST stores its deployment state in Cloudflare. No AWS account or credentials are needed.
2. Set up [Cloudflare Email Sending](https://developers.cloudflare.com/email-service/get-started/send-emails/) for the sender domain. Verify the owner's destination mailbox. Closed mode restricts delivery to the owner. For public signup, use Workers Paid with the sending domain enabled and configure PUBLIC_SIGNUP=1. The [sending binding](https://developers.cloudflare.com/email-service/configuration/send-bindings/) restricts the sender and allows other recipients. There is a separate public delivery limit of 500 per day and 100 per hour. Confirm the domain and destination in the dashboard before trying the first link.
3. Create a scoped API token for the selected account and zone. Start with the [SST Cloudflare setup](https://sst.dev/docs/cloudflare/) for Workers, including script editing, Workers KV, zone lookup, DNS and route management. Include D1 and Workers R2 Storage edit permissions. Anyone with this token or sufficient Cloudflare admin privileges can read the underlying data.
4. Supply these environment variables from a private shell or CI secret manager. Keep credentials and the owner mailbox out of source control, frontend files, shell history and screenshots.

| Variable | Value |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | Scoped deployment token |
| `CLOUDFLARE_DEFAULT_ACCOUNT_ID` | 32-character account ID for SST |
| `CLOUDFLARE_ACCOUNT_ID` | Same account ID if set. The migration runner supplies this to Wrangler. |
| `APP_ORIGIN` | Use `https://closet.vutadex.com` for initial testing or `https://vutadex.com` for the live closet |
| `MAIL_FROM` | Plain sender mailbox on the enabled sending domain |
| `OWNER_EMAIL` | Single verified owner mailbox matching the private export |
| `PUBLIC_SIGNUP` | Set to `1` for public email signup and multi-user login. An unset value restricts logins and sessions to the original owner. |
| `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` | Live [Plus checkout](stripe.md) credentials. Supply both together with the portal ID through SST or store both as Cloudflare Worker secrets. SST preserves existing secret bindings on the same Worker. |
| `STRIPE_PORTAL_CONFIGURATION_ID` | Dedicated Vutadex Plus portal ID (`bpc_…`). Supply through SST or as a Cloudflare Worker secret. Required for sales and portal access. |

SST binds Workers AI as AI. The model runs only for an explicit Plus request and is subject to provider usage charges. Recheck the API limits and paid plan before opening signups. Verify the previous release's settings before redeploying. A missing signing key disables subscription access and checkout and does not cancel subscriptions.

Cloudflare stores the owner address as a Worker secret and in closed mode as destination binding metadata. Account administrators can see the destination. Changing the email does not transfer wardrobe ownership.

## Production at vutadex.com

Run `npm ci` and `npm --prefix frontend ci` in the project root. Put the private export directory next to this project's package.json. Check the Cloudflare dashboard first for a previous Worker on the domain and any existing mail configuration. Preserve existing mail and DNS records. Provide the account ID, token and owner email from the private environment. The deployment command defaults to https://vutadex.com and no-reply@mail.vutadex.com. Set MAIL_FROM to an enabled sender if it differs.

1. Keep the existing flashcard Worker, the apex custom domain, its DNS, app.vutadex.com and all mail records in place. Check that no competing route serves the apex.
2. For the first rollout, set `APP_ORIGIN=https://closet.vutadex.com` and run the command below. Confirm delivery and redemption of a sign-in link, verify the item count and check that signed-out visitors cannot access photos.
3. Set `APP_ORIGIN=https://vutadex.com` and run the same command again. The production stage attaches the exact `vutadex.com/*` Worker route to the closet and retires its temporary domain. The route takes precedence over the flashcard Worker and excludes subdomains. Previous sign-in links and cookies use the test host. Request a fresh link on the live site.
4. To roll back, set `APP_ORIGIN=https://closet.vutadex.com` again, inspect `npx sst diff --stage production` and redeploy. This removes the closet's apex route and returns the old homepage to service. In an emergency, remove only the `vutadex.com/*` route for the closet in Cloudflare first. Keep the production stage, D1 database and private R2 bucket intact.

```sh
npm run deploy:production
```

This checks the owner and local photo files, runs the test suites, deploys the Worker with SST, and verifies the live sign-in page and anonymous data denial before importing private photos. Repeated imports check current references and preserve edits and deletions. No actual email is sent by the deployment script. Check delivery in the owner inbox after requesting a link from the app.

## Manual provision and import

```sh
npm ci
npm --prefix frontend ci
node --test infra/helpers.test.mjs
npx sst install
npx sst diff --stage production
```

Review the account, custom domain or apex route, private R2 bucket, D1 database, schema command and Worker in the plan. When ready, run the deployment.

```sh
npx sst deploy --stage production
```

SST builds the public client and checks its files before upload. The Worker runs first on every request. It receives the frontend via `ASSETS`, D1 via `DB`, private R2 via `BUCKET` and Cloudflare Email via `EMAIL`. The public R2 development URL and Worker development URL are disabled. Keep the photo bucket free of custom domains. The production stage is protected and data resources are retained on removal.

A local command runs [Wrangler D1 migrations](https://developers.cloudflare.com/workers/wrangler/commands/d1/) against the provisioned database before the new Worker is activated. Add new, numbered SQL files under `migrations/` for future schema changes. Wrangler tracks applied filenames. Use backwards-compatible migrations because the previous Worker can still serve requests while updates run.

After a successful production deploy, verify the stage, account, URL and resource IDs in the private `.sst/outputs.json`. The authenticated import script requires this file and the original `private/` export on the same machine. Run the first import once.

```sh
npm run import:closet -- --remote
```

The script uses the Cloudflare API directly from the trusted machine. It checks the account, owner fingerprint, origin, stage and public access settings before uploading. No import route is exposed. Keep the export as a private backup.

## Verify the live app

Open the custom domain in a private window. Confirm the catalog stays inaccessible until a link arrives in the owner's inbox and is redeemed. Confirm the same link cannot be reused. Try a photo URL in another signed-out browser and verify no image is returned. Sign out and check the same URL again. Confirm the R2 bucket still has no public access in the dashboard.

## Public signup smoke test

Verify that a logged-out GET to /api/closet returns HTTP 401 with signup set to true. Request a link to an independent mailbox, verify the recipient displayed on the confirmation page, and confirm the new account has a different ID, an empty closet and Free status. Signed-out images must return 401. A signed-in account requesting a different user's image must get 404. Existing account counts and wardrobe revisions must be preserved. A Plus request should show a model-selected outfit or an explicit fallback. Complete billing checks using [the Stripe runbook](stripe.md). Never use the owner account as proof of a paid subscription.
