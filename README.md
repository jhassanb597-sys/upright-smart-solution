# Upright Smart Solution — Karachi Real Estate Marketplace

A responsive multi-page real-estate marketplace for Karachi, Pakistan, with Supabase authentication, property submissions, and an administrator review workflow.

## Project structure

- `index.html`, `listings.html`, `property-details.html`: public property pages
- `user-dashboard.html`: signed-in users' favorites and submission statuses
- `admin-dashboard.html`: administrator-only submission review and publishing
- `css/`, `js/`, `assets/`: existing frontend styling, browser logic, and media
- `src/`, `server.js`: Express server and protected APIs
- `supabase/schema.sql`: existing schema setup
- `supabase/migrations/`: additive database migrations

## Run locally

Requires Node.js 20 or newer.

1. Run `npm ci`.
2. Copy `.env.example` to `.env` and set `SUPABASE_URL` and `SUPABASE_ANON_KEY` to the project URL and public anon/publishable key. Set `PORT` if needed (default `3000`). Never use a service-role key in the browser or commit secrets.
3. If setting up a new Supabase project, first review and run `supabase/schema.sql`. Then review and apply `supabase/migrations/20261217_secure_property_review.sql` against the target database. The migration adds review metadata, audit logging, functions, grants, and row-level security without dropping tables or records. For an existing project, verify the live table shape before applying it.
4. Create an account and grant administrator access to its user ID:

   ```sql
   insert into public.admin_users (user_id)
   select id from auth.users where email = 'admin@example.com'
   on conflict (user_id) do nothing;
   ```

5. Configure Supabase Authentication's site URL and redirect allow-list for the app domain.
6. Run `npm run build` and `npm start`. Check `/healthz` for server readiness.

Submissions require an authenticated user and are saved as pending, with the authenticated user ID as `submitted_by`. Administrators review the existing submission row; approval updates it in place and publishes it. Public listings are filtered to approved records only. Rejected, pending, and archived records remain private.

## Hostinger Node.js Web App deployment

- Node runtime: 20 or newer
- Build command: `npm ci && npm run build`
- Start command: `npm start` (entry file: `server.js`)
- Static frontend output: `dist` (the runtime also requires `server.js`, `src/`, and installed dependencies)
- Required environment: `SUPABASE_URL`, `SUPABASE_ANON_KEY`; configure `NODE_ENV=production` and Hostinger's assigned `PORT`
- Do not deploy as static files: static hosting cannot enforce the admin-page or API authorization checks.

Before switching production traffic, confirm the Hostinger app environment and domain, apply and verify the SQL migration, and disable the existing GitHub Pages deployment in repository settings. The repository's static Pages deployment workflows are removed so a later merge cannot republish the admin page as unprotected static content. Disabling Pages in settings is still necessary to remove the already-published site. Do not overwrite any live directory until the production target is verified.

## Validation

Run `npm run lint`, `npm test`, and `npm run build` before deployment. Tests use mocked Supabase clients and do not connect to production data.

## Existing features

- Karachi property discovery with filtering by society, type, budget, and size
- Guest and cross-device favorites
- User and administrator dashboards
- PKR mortgage calculator
