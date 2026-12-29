/// <reference path="./.sst/platform/config.d.ts" />

export default $config({
  app(input) {
    return {
      name: "vutadex",
      // This version supports native Worker assets with an ASSETS binding.
      version: "4.17.2",
      home: "cloudflare",
      providers: { cloudflare: "6.25.0", command: "1.3.0" },
      protect: input.stage === "production",
      removal: "retain",
    };
  },
  async run() {
    const { readConfig, buildClient, migrationDigest } = await import("./infra/helpers.mjs");
    const { accountId, origin, hostname, sender, owner } = readConfig(process.env);
    // The existing flashcard Worker remains the origin for the root hostname.
    // An exact route can be removed independently to restore that homepage.
    const apex = hostname === "vutadex.com";
    if (apex && $app.stage !== "production") {
      throw new Error("Only the production stage may serve vutadex.com.");
    }
    const zone = apex
      ? await cloudflare.getZone({ filter: { name: hostname, account: { id: accountId } } })
      : undefined;
    if (apex && (!zone || zone.name !== hostname || zone.account.id !== accountId ||
        zone.status !== "active" || zone.paused)) {
      throw new Error("Expected the active vutadex.com zone in the configured Cloudflare account.");
    }
    const root = $cli.paths.root;
    const directory = buildClient(root, owner);
    const digest = migrationDigest(root);

    const db = new sst.cloudflare.D1("DB", {
      accountId,
      transform: { database(_, opts) { opts.retainOnDelete = true; } },
    });
    const photos = new sst.cloudflare.Bucket("BUCKET", {
      accountId,
      transform: { bucket(_, opts) { opts.retainOnDelete = true; } },
    });
    const privatePhotos = new cloudflare.R2ManagedDomain("NoPublicPhotos", {
      accountId, bucketName: photos.name, enabled: false,
    });

    // Only schema is applied on deploy. No seed data, owner records, or photo
    // objects are put in the public assets, deployment output, or SST source.
    const migrations = new command.local.Command("Schema", {
      dir: root,
      create: "node infra/migrate.mjs",
      environment: {
        CLOUDFLARE_ACCOUNT_ID: accountId,
        VUTA_DB_ID: db.databaseId,
        VUTA_DB_NAME: db.nodes.database.name,
      },
      triggers: [db.databaseId, digest],
      addPreviousOutputInEnv: false,
    });

    const address = $util.secret(owner);
    const signup = process.env.PUBLIC_SIGNUP === "1";
    const stripeKey = process.env.STRIPE_SECRET_KEY?.trim();
    const webhookKey = process.env.STRIPE_WEBHOOK_SECRET?.trim();
    const portalId = process.env.STRIPE_PORTAL_CONFIGURATION_ID?.trim();
    if ((portalId && !/^bpc_[A-Za-z0-9]+$/.test(portalId)) || (stripeKey && !portalId))
      throw new Error("Supply the dedicated Stripe portal configuration ID (bpc_…) with live credentials.");
    if (!!stripeKey !== !!webhookKey ||
        (stripeKey && (!/^(?:sk|rk)_live_[A-Za-z0-9]+$/.test(stripeKey) ||
          !/^whsec_[A-Za-z0-9]+$/.test(webhookKey!))))
      throw new Error("Configure both live Stripe secrets together or leave both unset.");
    const payments = stripeKey && webhookKey ? [
      { name: "STRIPE_SECRET_KEY", type: "secret_text", text: $util.secret(stripeKey) },
      { name: "STRIPE_WEBHOOK_SECRET", type: "secret_text", text: $util.secret(webhookKey) },
    ] : [];
    if (portalId) payments.push({
      name: "STRIPE_PORTAL_CONFIGURATION_ID", type: "secret_text", text: $util.secret(portalId),
    });
    const app = new sst.cloudflare.Worker("Closet", {
      handler: "worker/index.ts",
      accountId,
      domain: apex ? undefined : hostname,
      url: false,
      compatibility: { date: "2026-08-01", flags: ["nodejs_compat"] },
      // SST creates env.DB, env.BUCKET and env.ASSETS from these declarations.
      link: [db, photos],
      assets: {
        directory,
        notFoundHandling: "single-page-application",
        runWorkerFirst: true,
      },
      environment: { APP_ORIGIN: origin, MAIL_FROM: sender, PUBLIC_SIGNUP: signup ? "1" : "0", PUBLIC_EMAIL_DAILY_LIMIT: "500" },
      transform: {
        worker(args) {
          // Keep dashboard-managed secrets not supplied by this deployment.
          // Explicitly supplied values take precedence for rotation.
          args.keepBindings = ["secret_text"];
          // Preserve the resource and static asset bindings SST assembled.
          args.bindings = $resolve({ base: args.bindings, email: address, payments }).apply(
            ({ base, email, payments }) => [
              ...(base ?? []),
              { type: "secret_text", name: "OWNER_EMAIL", text: email },
              { type: "ai", name: "AI" },
              ...payments,
              signup
                ? { type: "send_email", name: "EMAIL", allowedSenderAddresses: [sender] }
                : { type: "send_email", name: "EMAIL", destinationAddress: email },
            ],
          );
        },
      },
    }, { dependsOn: [migrations, privatePhotos] });

    if (zone) {
      new cloudflare.WorkersRoute("ClosetApex", {
        zoneId: zone.id,
        pattern: "vutadex.com/*",
        script: app.nodes.worker.scriptName,
      }, { dependsOn: [app] });
    }

    return {
      url: origin,
      databaseId: db.databaseId,
      databaseName: db.nodes.database.name,
      bucketName: photos.name,
      workerName: app.nodes.worker.scriptName,
      accountId,
      stage: $app.stage,
    };
  },
});
