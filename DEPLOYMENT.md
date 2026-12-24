# Deployment on Render

This project runs locally with SQLite and can be deployed to Render Free with PostgreSQL hosted remotely on Neon or Supabase.

## Current deployment model

- Runtime: Node.js + Express
- Database in production: PostgreSQL via `pg`
- Database in local fallback mode: SQLite via `better-sqlite3`
- Default local database path: `./data/hours.db`
- Render start command: `npm start`
- Render build command: `npm ci --omit=dev`

## Environment variables

- `PORT`: HTTP port used by the Express server
- `DB_PATH`: SQLite database path
- `DATABASE_URL`: PostgreSQL connection string

Example local values:

```env
PORT=3000
DB_PATH=./data/hours.db
DATABASE_URL=
```

## Files added for deployment

- `.env.example`
- `render.yaml`
- `DEPLOYMENT.md`

## GitHub steps

1. Create a GitHub repository for the project.
2. Commit the project without local database files.
3. Push the repository to GitHub.

Suggested commands:

```bash
git init
git add .
git commit -m "Prepare app_hours for Render deployment"
git branch -M main
git remote add origin <your-repo-url>
git push -u origin main
```

## Render deployment step by step

1. Sign in to Render.
2. Click `New` -> `Web Service`.
3. Connect the GitHub repository.
4. Confirm these settings:
   - Runtime: `Node`
   - Build Command: `npm ci --omit=dev`
   - Start Command: `npm start`
   - Health Check Path: `/healthz`
   - Instance Type: `Free`
5. Add or confirm environment variables:
   - `NODE_ENV=production`
   - `DATABASE_URL=postgresql://...`
6. Deploy the service.
7. Test:
   - `/healthz`
   - main app page
   - login/register flow
   - PWA install prompt on HTTPS

## Important SQLite limitation on Render free tier

Render free web services use an ephemeral filesystem by default. That means the SQLite file is lost when the service:

- redeploys
- restarts
- spins down on idle

This makes SQLite on a free Render web service unsuitable if you want to keep accounts and data between deploys.
The app now supports remote PostgreSQL specifically to solve that constraint.

Official Render docs:

- Web services: https://render.com/docs/web-services
- Free tier limitations: https://render.com/docs/free
- Persistent disks: https://render.com/docs/disks

Inference from those docs: free web services are fine for demonstrating the app, but not for durable SQLite storage.

## Neon free database

1. Create a free Neon project.
2. Copy the Postgres connection string.
3. Add it to Render as `DATABASE_URL`.

Official Neon docs:

- https://neon.tech/docs/connect/connect-from-any-app

## Supabase free database

1. Create a Supabase project.
2. Open `Project Settings` -> `Database`.
3. Copy the Postgres connection string.
4. Add it to Render as `DATABASE_URL`.

Official Supabase docs:

- https://supabase.com/docs/guides/database/connecting-to-postgres

## Local behavior

Local behavior remains unchanged:

- if `DATABASE_URL` is set, the app uses PostgreSQL
- if `DATABASE_URL` is not set outside production, the app uses SQLite with `DB_PATH`
- with `NODE_ENV=production`, startup refuses to run without `DATABASE_URL`; it never falls back to ephemeral SQLite
- the `data` directory is created automatically if missing
- the database file is created automatically on first start

## PWA in production

The repository contains the PWA integration:

- `public/manifest.json` declares standalone display, app scope, and SVG/PNG icons, including 192×192 and 512×512 PNG assets
- the authentication pages register `public/sw.js`
- the service worker caches an explicit allowlist of static assets; it does not cache authenticated pages or API responses

This repository state does not verify the live HTTPS setup or installation behavior on target browsers/devices. The PWA is not a complete offline application: saving entries, loading account data, and using timers require a network connection.

The checks in `test/pwa-assets.test.js` validate repository assets and markup; they do not confirm installation or service-worker updates in a deployed environment.

## Recommended future production improvements

The repository currently includes:

- a `/healthz` route and graceful server shutdown
- security headers on dynamic and static responses, plus `no-store` on dynamic responses
- server-side timer persistence
- PostgreSQL schema migration v2, including shared, hashed authentication rate-limit buckets
- web-session tokens hashed in the database, with compatibility for existing plaintext session rows

Use the [production readiness checklist](docs/production-readiness.md) to record the evidence for each gate.

Before a public launch:

1. Apply `npm run migrate:postgres:schema` with the migrator role before starting the application with an app role that has no DDL permissions.
2. Configure encrypted, durable database backups and run isolated restore exercises; the local synthetic drill does not prove provider backups or production restore.
3. Verify HTTPS, certificate validation, HSTS ownership, and the domain actually used. This repository does not establish the hosted TLS state.
4. Configure alerting and an incident/rollback procedure, then verify them against the selected host.
5. Test login limits across multiple running instances and verify session expiry, logout, and legacy session compatibility in the hosted preproduction environment.
6. Verify installation and service-worker updates on supported browsers and devices.

## Optional migration from SQLite to PostgreSQL

To import local SQLite data into PostgreSQL:

```bash
DATABASE_URL=postgresql://... npm run migrate:postgres
```

Optional custom SQLite source path:

```bash
SQLITE_DB_PATH=./data/hours.db DATABASE_URL=postgresql://... npm run migrate:postgres
```

The migration script imports:

- users
- per-user clients
- work entries
- pay-period salaries
