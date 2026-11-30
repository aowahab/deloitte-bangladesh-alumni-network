# NUFHAS Alumni

A professional network for current and former members of Nurul Faruk Hasan & Co. (Deloitte Bangladesh).

The public site shows announcements and upcoming events. An administrator reviews new registrations before members can sign in. Verified members can opt into the directory, submit community posts and job listings for review, and RSVP for events.

See the [alumni product roadmap](docs/alumni-roadmap.md) for launch requirements and growth stages.

Verified members can share categorized community posts, choose which professional profile sections appear in the directory, and send private message requests. Jobs support workplace and employment filters, external application links, and Easy Apply. Easy Apply sends a private profile snapshot, cover letter, and PDF CV (up to 2 MB) to the job poster’s Job Applications folder. Application packages are available to the applicant and job poster inside the app.

## Run locally

Use Node.js 24 and a PostgreSQL database. A local instance or a Neon connection string works. The historical `supabase/migrations` path contains ordinary PostgreSQL migrations.

1. Copy `.env.example` to `.env`. Set `DATABASE_URL` and generate `AUTH_SECRET` with `openssl rand -hex 32`.
2. Run `npm ci` and `npm run migrate`.
3. In Bash, create an administrator account using a dedicated email you control. The command reads its password from stdin.

   ```bash
   read -rsp 'Administrator password: ' alumni_password
   printf '%s' "$alumni_password" | npm run admin -- admin@example.org "Alumni Admin"
   unset alumni_password
   ```

4. Run `npm run api` and `npm run dev` in separate terminals. Open http://localhost:5173. Vite proxies API requests to port 3000.

Approval represents a manual membership review. The administrator should verify affiliation and control of the submitted address through the organisation's existing process before approving an account. The app does not send email. Administrators publish the approved committee roster from the dashboard. The Contact page links to Deloitte Bangladesh’s official Alumni enquiries form and Dhaka office listing.

## Validate

```bash
npm run build
npm test
TEST_DATABASE_URL=postgres://alumni:YOUR_PASSWORD@localhost:5432/alumni_test npm run test:integration
```

Use a dedicated test database. The integration test applies migrations and creates sample accounts and content. GitHub Actions provisions a disposable PostgreSQL service for these checks.

## Deploy

The Dockerfile builds the frontend and serves it alongside the API from one Node.js process. Deploy to a Node.js container host behind HTTPS with `DATABASE_URL`, `AUTH_SECRET`, and `APP_ORIGIN` supplied at runtime. Set `APP_ORIGIN` to the exact HTTPS origin without a trailing slash. Configure ingress rate limits for `POST /api/signin` and `POST /api/register`.

On Vercel, explicitly select the Container framework preset so it uses the root Dockerfile and serves both the SPA and API. Use a pooled PostgreSQL URL for the app and a direct PostgreSQL URL for migrations.

Run `node server/migrate.mjs` as a release step before starting the service. Bootstrap an administrator using `node server/create-admin.mjs` with the same arguments and stdin procedure shown above. Use `GET /api/health` for the database-backed health check. Production sessions use secure, HTTP-only cookies.

## Gmail for account email

Use a dedicated Gmail or Google Workspace sender with two-step verification and an [App Password](https://support.google.com/accounts/answer/185833). Some Workspace accounts disallow app passwords. Configure `GMAIL_SMTP_USER` and `GMAIL_SMTP_APP_PASSWORD` directly in the Vercel production environment and redeploy. Store the app password as a sensitive variable.

When enabled, new registrants verify email with an OTP, choose their password on a separate page and submit their membership application before administrator review. A pending applicant can sign in to complete the application or check its status. Previously approved members can use the verification code to enroll for account recovery. Verification codes are single-use and expire after five minutes, with at most five guesses per code. Successful verification opens a separate password step that expires after 15 minutes. A new verification code can be requested after 70 seconds and supersedes the previous code. Password reset links are single-use and expire after one hour. Self-service recovery is available to verified member accounts. Administrators use the operator-managed recovery process. Apply all migrations before switching on account email.
