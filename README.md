# Vutadex · Private closet

The production app uses SolidJS 2, Solid Router and Tailwind CSS. SST provisions the frontend assets, Worker, D1, private R2 storage and email binding on Cloudflare. The source repository excludes personal files. To use the initial 144-photo catalog, copy the entire private/ directory from your original Vutadex-Cloudflare.zip export into this directory before starting. The first inventory shows 143 items. Photos 75 and 76 start as two sides of one item and can be separated.

**Keep the original export and your local data private.** The `private/` directory contains personal data. Never publish it, serve the project root as static files or commit the archive. Only the output of the frontend build is suitable for public assets. No deployment credentials are included.

## Open the email-login version locally

Use a trusted computer with Node.js 22.18 or newer and npm. The tested Node version is 24.24. Open a terminal in the extracted directory.

```sh
npm ci
npm --prefix frontend ci
npm start
```

1. Open [Vutadex on localhost](http://localhost:8787) in Chrome. Use this exact hostname.
2. Select **Sign in**, enter `owner@example.test` and select **Email me a sign-in link**. The local test inbox displays the private one-time link in the terminal. No email leaves your computer.
3. Open that link and select **Sign in to Vutadex**. Each link expires in 10 minutes. Wait at least one minute between requests.
4. Open an item to change seasons, location or storage status, or log a wear. Use the selection control to update a group of items together. Use **Build outfit** to save a combination. **Planner** works with the conditions you choose. **Stats** shows recorded wear history.

Use Control-C to stop the local server. Once initialized, `npm run dev` starts it again. The server binds only to the local loopback address. Keep local state in `.wrangler/state` private. The developer harness uses the same Worker handler and local Cloudflare storage emulation with simulated email. The production Worker has no local inbox or login override.

## Launch page and outfit ideas

Guests at `/` can mix nine original sample garments, try the stylist, compare proposed plans or join the waitlist. Members can sign in at `/login`. The indexable landing page uses a reviewed public image with a pinned SHA-256 digest in the asset check. Never replace it with photos from a private closet.

Signed-in members can open **Outfits**, choose a season, weather and occasion and build around one garment. Suggestions use eligible pieces, color, team tags, favorites and wear history. Members can try alternatives, customize, save and log a wear. No AI or automatic forecast service is called.

Apply migration 0003 before deploying this Worker. Waitlist signup and removal are rate-limited, same-origin requests. The waitlist stores only email, the first selected plan, signup time and consent version. A waitlist entry never grants account access. No customer billing, launch mail or public account creation is enabled. The prices and capacity limits are proposals.

To count unique current opt-ins in D1 without exporting contact information, use this query.

```sql
SELECT plan, COUNT(*) AS opt_ins FROM waitlist GROUP BY plan ORDER BY plan;
```

## Managing items

In **Add item**, select a JPEG, PNG or WebP and enter the name, category, color, status, location, tags and notes. Separate tags with commas. Tap a saved tag to find matching items. Use selection mode to add or remove tags across multiple pieces. Edit an item to replace its photo. New uploads are resized locally and saved without automatic retouching.

**Retire item** keeps the item and wear history. **Delete item** shows which outfits and trips will change, then asks you to confirm. It removes the item and its wear history, drops empty outfits, and preserves your trip dates. Removing an unsplit front/back pair removes both views. A successful save revokes access to detached pictures in D1 immediately. If R2 cleanup fails, the server retries on the next closet visit. These actions do not delete the original Google Photos, your private export or separate preview copies.

## Deploy on Cloudflare

Follow [the SST deployment guide](infra/README.md). Use the existing private owner's mailbox for production. The trusted CLI rejects a different mailbox, a wrong stage, a mismatched account or an R2 bucket with a public domain. Deploying the Worker does not import personal files. The separate import step creates the owner, verifies all image bytes and inserts the ownership rows. Until it completes, the closet is unavailable.

The ChatGPT preview, this local copy and your Cloudflare account each have separate storage and identities. Changes made in one do not sync into another. The archive captures the original inventory, with no invented wear history. Preserve subsequent edits before switching environments.

## Access model

- The server issues links only to an already provisioned owner. There is no signup or automatic claim by the first visitor.
- A random one-use link is redeemed by a deliberate confirmation. Tokens and sessions are hashed in D1. Sessions expire after 14 days and can be revoked by signing out.
- Every photo has a required `photos.user_id` foreign key. The Worker uses the authenticated ID for database checks and R2 paths. The client cannot specify the owner. Direct image requests require an active session.
- A private link grants access to anyone who redeems it first. Protect the mailbox, Cloudflare admin account, local backups and browser. Access restrictions in Vutadex do not change sharing permissions on the source Google Photos album.

## Verification

After the build, run the API, infrastructure and UI suites.

```sh
npm test
npm --prefix frontend test
```

On a fresh local import, stop the preview server and run `npm run verify:local` to check all 144 files against D1 and R2. This check signs into the local test account, saves the unchanged inventory once, checks replay and anonymous denial and signs out. It advances the local revision. It never contacts a production database.

The deployment checks in the infrastructure guide require the actual Cloudflare account and a verified sending domain. A successful local simulation does not confirm inbox delivery or a production deployment.
