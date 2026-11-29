# HireLoop Server

The Express 5 + MongoDB REST API powering **HireLoop**. Handles job management, applications, saved jobs, user/company profiles, Stripe billing & webhooks, role-based notifications, and admin management.

> **Frontend Repository / Directory:** See [HireLoop Client README](../hireloop-client/README.md) for the Next.js App Router client documentation.

---

## Tech Stack

- **Runtime & Framework:** Node.js (ESM), Express `5.3.0`
- **Database:** MongoDB (`mongodb ^7.8.0`)
- **Auth Verification:** `jose` (`^6.2.17`) verifying Better Auth EdDSA JWTs against remote JWKS
- **Validation:** `zod` (`^4.6.7`)
- **Security & Rate Limiting:** `helmet`, `cors`, `express-rate-limit`
- **Payments:** `stripe` (`^23.2.0`)
- **Config:** `dotenv` (`^18.0.9`)

---

## Architecture & Security

- **Authentication (`src/middleware/requireAuth.js`):** Verifies `Authorization: Bearer <jwt>` against Better Auth's JWKS endpoint (`BETTER_AUTH_URL/api/auth/jwks`), loads the user record from MongoDB, blocks suspended accounts (`403 Account suspended`), and attaches `req.user`.
- **Authorization (`src/middleware/requireRole.js`):** Enforces role access (`seeker`, `recruiter`, `admin`) from the database-backed `req.user.role`.
- **Rate Limiting:** Global IP limiter (`globalLimiter`) plus route-specific limiters (`accountLimiter`, `profileMutationLimiter`, `perUserJobLimiter`, `perUserJobMutationLimiter`, `applyLimiter`, `saveLimiter`, `publicLimiter`).
- **Validation & Error Handling:** Zod strict schemas on request bodies/queries, JSON content-type checks (`415`), honeypot bot checks, and a centralized error handler that omits stack traces in responses.
- **Database Indexes (`src/db.js`):** Startup index creation for `jobs` (text search + browsing), `applications` (unique `(jobId, applicantId)`), `savedJobs` (unique `(applicantId, jobId)`), `payments` (unique sparse `stripeSessionId`), `users` (Stripe IDs), and `notifications` (`(recipient, createdAt)`, `(recipient, isRead, createdAt)`, unique partial `(recipient, dedupeKey)`).

---

## Folder Structure

```text
hireloop-server/
├── index.js                         # Express app bootstrap, CORS, Helmet, webhook & router mounting
├── src/
│   ├── db.js                        # MongoDB client, collections, indexes, ObjectId helpers
│   ├── env.js                       # Fail-fast environment validation & config export
│   ├── account/
│   │   └── account.routes.js        # Profile GET/PUT, role switching, company profile validation
│   ├── admin/
│   │   └── admin.routes.js          # Admin overview, users, jobs, companies, and payments endpoints
│   ├── applications/
│   │   ├── applications.routes.js   # Seeker apply, withdraw, list, check, summary
│   │   └── recruiterApplications.routes.js # Recruiter applicant list, status updates, summary
│   ├── jobs/
│   │   ├── jobs.routes.js           # Recruiter job CRUD (enforces complete company profile & plan limits)
│   │   └── jobs.validation.js       # Zod schemas and allowed job categories/types/frequencies
│   ├── middleware/                  # requireAuth, requireRole, and rate limiters
│   ├── notifications/
│   │   ├── notifications.routes.js  # Per-user notifications API
│   │   └── notifications.service.js # Deduplicated notification & admin alert helpers
│   ├── payments/
│   │   ├── payments.routes.js       # Stripe checkout, verify, webhook, billing history, cancel/reactivate
│   │   └── stripe.js                # Stripe SDK initialization
│   ├── public/
│   │   ├── publicJobs.routes.js     # Public job search, latest/matched jobs, job details + company info
│   │   └── publicProfiles.routes.js # Public read-only seeker profiles
│   ├── saved-jobs/
│   │   └── saved-jobs.routes.js     # Save, unsave, list, and saved-IDs endpoints
│   └── subscription/
│       └── subscription.utils.js    # Free/Pro usage limits and monthly usage counters
├── .env.example                     # Safe environment variable template
└── package.json
```

---

## API Routes Overview

### Public Routes (IP rate-limited, no login required)
- `GET /api/public/jobs` — Search, filter, sort, and paginate open jobs
- `GET /api/public/jobs/latest` — Latest 6 open jobs (with optional `headline` & `skills` keyword prioritization)
- `GET /api/public/jobs/:id` — Public job details joined with recruiter `company` info
- `GET /api/public/profiles/:id` — Public read-only seeker profile

### Account & Profile (`/api/account`, authenticated)
- `GET /api/account/profile` — Fetch authenticated user's personal, professional, and company profile
- `PUT /api/account/profile/personal` — Update name, phone, city, country
- `PUT /api/account/profile/professional` — Update headline, bio, skills, experience, education, projects, languages, links
- `PUT /api/account/profile/company` — Update recruiter company profile (notifies admins on first creation)
- `PUT /api/account/role` — Switch between `seeker` and `recruiter`

### Recruiter Jobs (`/api/jobs`, recruiter only)
- `GET /api/jobs/mine` — List recruiter's posted jobs with applicant counts
- `GET /api/jobs/:id` — Get single owned job
- `POST /api/jobs` — Create job (requires complete company profile; enforces Free plan monthly limit)
- `PUT /api/jobs/:id` — Update owned job
- `DELETE /api/jobs/:id` — Delete owned job and clean up saved-job entries

### Applications & Saved Jobs
- `POST /api/applications` — Seeker applies to a job (enforces Free plan limit; notifies seeker & recruiter)
- `GET /api/applications` — Seeker's applications (`active` / `archived`, paginated)
- `GET /api/applications/summary` — Seeker dashboard stats and recent activity
- `GET /api/applications/check/:jobId` — Check if seeker already applied
- `PATCH /api/applications/:id/withdraw` — Withdraw application
- `GET /api/recruiter/applications` — Recruiter's applicants across jobs with filters & stats
- `GET /api/recruiter/applications/summary` — Recruiter dashboard stats & recent applicants
- `PATCH /api/recruiter/applications/:id/status` — Update candidate status (notifies seeker)
- `GET /api/saved-jobs`, `GET /api/saved-jobs/ids`, `POST /api/saved-jobs`, `DELETE /api/saved-jobs/:jobId`

### Notifications (`/api/notifications`, authenticated)
- `GET /api/notifications` — Paginated notifications & unread count for `req.user.id`
- `GET /api/notifications/unread-count` — Unread notification count
- `PATCH /api/notifications/:id/read` — Mark a notification read
- `PATCH /api/notifications/read-all` — Mark all notifications read
- `DELETE /api/notifications/:id` — Delete a notification

### Payments & Stripe (`/api/payments`)
- `POST /api/payments/webhook` — Raw-body Stripe webhook (`express.raw`) for signature verification
- `POST /api/payments/create-checkout-session`, `POST /api/payments/verify-session`, `GET /api/payments/history`, `POST /api/payments/cancel`, `POST /api/payments/reactivate`

### Admin (`/api/admin`, admin only)
- `GET /api/admin/overview` — Platform stats, 30-day growth, and 5 most recent transactions
- `GET /api/admin/users`, `PATCH /api/admin/users/:id/role`, `PATCH /api/admin/users/:id/status`, `DELETE /api/admin/users/:id`
- `GET /api/admin/jobs`, `DELETE /api/admin/jobs/:id`
- `GET /api/admin/companies`, `GET /api/admin/companies/:id`
- `GET /api/admin/payments` — Revenue metrics, `all|monthly|yearly` plan filters, and paginated transactions

---

## Environment Variables

`src/env.js` validates required variables at startup and exits if any are missing. Copy `.env.example` to `.env` (never commit `.env`):

| Variable | Required | Description |
| --- | --- | --- |
| `CLIENT_URL` | Yes | Comma-separated allowed CORS origins (e.g., `http://localhost:3000`) |
| `BETTER_AUTH_URL` | Yes | Base URL of the client running Better Auth (used for JWT `iss`/`aud` and JWKS URL) |
| `PORT` | Yes | Integer port for Express to listen on (e.g., `5000`) |
| `TRUST_PROXY` | Optional | Express `trust proxy` setting (`true`, `1`, hop count, `loopback`, `linklocal`, `uniquelocal`) |
| `MONGODB_CLIENT` | Yes | MongoDB connection URI |
| `MONGODB_NAME` | Yes | MongoDB database name |
| `STRIPE_SECRET_KEY` | Optional | Stripe secret API key for checkout & subscription management |
| `STRIPE_WEBHOOK_SECRET` | Optional | Stripe webhook signing secret for `/api/payments/webhook` |
| `STRIPE_PRICE_SEEKER` | Optional | Stripe Price ID for Seeker Pro plan |
| `STRIPE_PRICE_RECRUITER` | Optional | Stripe Price ID for Recruiter Pro plan |

---

## Getting Started

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Configure environment:**
   Create `.env` from `.env.example` and configure MongoDB, `CLIENT_URL`, and `BETTER_AUTH_URL`.

3. **Run in development or production:**
   ```bash
   npm run dev     # Starts nodemon index.js
   npm start       # Starts node index.js
   ```

---

## Deployment

- Ensure `NODE_ENV=production`, `TRUST_PROXY` (e.g., `1` behind a reverse proxy like Render/Railway/Nginx), `CLIENT_URL`, `BETTER_AUTH_URL`, and Stripe webhook secrets are configured.
- Mount `/api/payments/webhook` in Stripe Dashboard pointing to `https://your-server-domain/api/payments/webhook`.
- Start the server with `npm start`.
