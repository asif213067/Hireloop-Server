# HireLoop — Backend API Server

[![Node.js](https://img.shields.io/badge/Node.js-18%2B-green?style=flat&logo=node.js)](https://nodejs.org/)
[![Express](https://img.shields.io/badge/Express-5.3.0-lightgrey?style=flat&logo=express)](https://expressjs.com/)
[![MongoDB](https://img.shields.io/badge/MongoDB-7.8.0-brightgreen?style=flat&logo=mongodb)](https://www.mongodb.com/)
[![JWT](https://img.shields.io/badge/JWT-jose_EdDSA-black?style=flat&logo=json-web-tokens)](https://jwt.io/)
[![Stripe](https://img.shields.io/badge/Stripe-23.2.0-blue?style=flat&logo=stripe)](https://stripe.com/)

The **HireLoop Backend API Server** is a RESTful service built with Express 5, the native MongoDB driver, Zod validation, and `jose` JWKS verification. It powers job management, applications, saved jobs, seeker/company profiles, Stripe billing & webhooks, role-based notifications, and admin governance for HireLoop.

---

## Project Links

- **Live Site:** [HireLoop](https://hireloop-by-asif.vercel.app/)
- **Live Server:** [HireLoop Server](https://hireloop-server-xvrh.onrender.com)
- **Client Repository:** [HireLoop Client](https://github.com/asif213067/Hireloop-Client)

---

## Table of Contents

- [Architecture & Design Overview](#architecture--design-overview)
- [Key Features](#key-features)
- [Technology Stack](#technology-stack)
- [Project Directory Structure](#project-directory-structure)
- [Installation & Setup](#installation--setup)
- [Environment Variables](#environment-variables)
- [Available Scripts](#available-scripts)
- [API Reference](#api-reference)
  - [Public Routes (`/api/public`)](#public-routes-apipublic)
  - [Account & Profile (`/api/account`)](#account--profile-apiaccount)
  - [Recruiter Jobs (`/api/jobs`)](#recruiter-jobs-apijobs)
  - [Applications (`/api/applications` & `/api/recruiter/applications`)](#applications-apiapplications--apirecruiterapplications)
  - [Saved Jobs (`/api/saved-jobs`)](#saved-jobs-apisaved-jobs)
  - [Notifications (`/api/notifications`)](#notifications-apinotifications)
  - [Payments & Stripe (`/api/payments`)](#payments--stripe-apipayments)
  - [Admin Console (`/api/admin`)](#admin-console-apiadmin)
- [Database Schema & Indexes](#database-schema--indexes)
- [Security & Access Control (RBAC)](#security--access-control-rbac)
- [Deployment](#deployment)
- [Troubleshooting](#troubleshooting)
- [Author](#author)

---

## Architecture & Design Overview

HireLoop uses a decoupled client-server architecture:

```mermaid
flowchart LR
    Client["HireLoop Next.js Client<br>(Better Auth & UI)"] <-->|REST API + Bearer EdDSA JWT| Server["HireLoop Express Server<br>(Port 5000)"]
    Server <-->|MongoDB Native Driver| DB[(MongoDB Atlas / Local)]
    Server <-->|Checkout & Webhooks| Stripe["Stripe Payment Gateway"]
```

- **Next.js Client (`http://localhost:3000`)** handles UI rendering, Better Auth registration/login, and EdDSA JWT issuance.
- **Express Server (`http://localhost:5000`)** verifies JWTs against Better Auth's remote JWKS endpoint (`BETTER_AUTH_URL/api/auth/jwks`), loads the live user record from MongoDB, enforces RBAC and subscription limits, and executes all business logic.

---

## Key Features

1. **Better Auth JWKS Verification & Live DB RBAC:** Every protected request verifies an EdDSA Bearer JWT via `jose` and loads the user's current `role`, `suspended` status, and `subscription` from MongoDB.
2. **Company Profile Guard for Job Posting:** Recruiters must complete required company details (`name`, `industry`, `size`, `location`) before creating jobs (`403 Company profile required`).
3. **Tier-Based Usage Limits:**
   - **Free Plan:** Limited monthly job postings and applications (`src/subscription/subscription.utils.js`).
   - **Pro Plan (Monthly / Yearly):** Unlimited job postings and applications.
4. **Role-Matched Public Job Discovery:**
   - `/api/public/jobs` supports weighted text search, location/remote/type/date filters, sorting, and pagination.
   - `/api/public/jobs/latest` prioritizes up to 6 newest jobs matching a seeker's headline and skills, filling any remaining slots with the newest overall jobs.
   - `/api/public/jobs/:id` returns job details joined with the recruiter's company profile.
5. **Application Lifecycle & Notifications:**
   - Seekers apply and withdraw; recruiters filter applicants and update statuses (`applied`, `reviewing`, `shortlisted`, `interview`, `offered`, `rejected`).
   - Automatic, deduplicated notifications are created on application submission, status updates, company registration, payments, and user signup.
6. **Stripe Checkout & Webhook Fulfillment:**
   - Raw-body webhook handler (`/api/payments/webhook`) verifies Stripe signatures and idempotently records payments and upgrades subscriptions.
7. **Admin Governance APIs:**
   - Real-time platform overview (with 5 latest transactions), user role/suspension/deletion management, company directory & details, job moderation, and paginated payments filtering (`all`, `monthly`, `yearly`).
8. **Automated Startup Index Initialization:**
   - `ensureJobIndexes()` in `src/db.js` initializes indexes for `jobs`, `applications`, `savedJobs`, `payments`, `users`, and `notifications` on server boot.

---

## Technology Stack

| Dependency | Version | Purpose |
| :--- | :--- | :--- |
| **Node.js** | `>= 18.0.0` | Server JavaScript runtime (ESM) |
| **Express** | `^5.3.0` | Web framework, routing, and middleware |
| **MongoDB** | `^7.8.0` | Official native MongoDB driver |
| **jose** | `^6.2.17` | Remote JWKS & EdDSA JWT verification |
| **zod** | `^4.6.7` | Strict request payload & query validation |
| **stripe** | `^23.2.0` | Checkout sessions, webhooks, and subscription management |
| **helmet** | `^8.3.0` | Security HTTP headers |
| **cors** | `^2.8.6` | Origin-allowlist CORS middleware |
| **express-rate-limit** | `^8.7.4` | Global and route-level rate limiting |
| **dotenv** | `^18.0.9` | Environment variable loading |

---

## Project Directory Structure

```text
hireloop-server/
├── index.js                              # Express bootstrap, Helmet, CORS, raw webhook, limiters & routes
├── package.json                          # Server dependencies and scripts
├── .env.example                          # Safe environment variable template
└── src/
    ├── db.js                             # MongoDB connection, collections, and ensureJobIndexes()
    ├── env.js                            # Fail-fast environment validation & config export
    ├── account/
    │   └── account.routes.js             # Profile GET/PUT, company profile, role switching
    ├── admin/
    │   └── admin.routes.js               # Admin overview, users, jobs, companies, payments endpoints
    ├── applications/
    │   ├── applications.routes.js        # Seeker apply, withdraw, list, check, summary
    │   └── recruiterApplications.routes.js # Recruiter applicant list, status updates, summary
    ├── jobs/
    │   ├── jobs.routes.js                # Recruiter job CRUD & company/plan checks
    │   └── jobs.validation.js            # Zod schemas and allowed categories/types/frequencies
    ├── middleware/                       # requireAuth, requireRole, global & per-route rate limiters
    ├── notifications/
    │   ├── notifications.routes.js       # Per-user notifications CRUD & unread count
    │   └── notifications.service.js      # Deduplicated notification & admin alert helpers
    ├── payments/
    │   ├── payments.routes.js            # Stripe checkout, verify, webhook, history, cancel/reactivate
    │   └── stripe.js                     # Stripe SDK initialization
    ├── public/
    │   ├── publicJobs.routes.js          # Public search, latest/matched jobs, job details + company
    │   └── publicProfiles.routes.js      # Public read-only seeker profiles
    ├── saved-jobs/
    │   └── saved-jobs.routes.js          # Save, unsave, list, and saved-IDs endpoints
    └── subscription/
        └── subscription.utils.js         # Free/Pro limits and monthly usage tracking
```

---

## Installation & Setup

### Prerequisites
- **Node.js:** v18.0.0 or higher
- **MongoDB:** MongoDB Atlas URI or local MongoDB instance
- **HireLoop Client:** Running for Better Auth JWKS verification (`BETTER_AUTH_URL`)

### 1. Navigate & Install Dependencies
```bash
cd hireloop-server
npm install
```

### 2. Configure Environment Variables
Copy `.env.example` to `.env` and fill in your values:
```ini
CLIENT_URL=http://localhost:3000
BETTER_AUTH_URL=http://localhost:3000
PORT=5000
TRUST_PROXY=

MONGODB_CLIENT=your_mongodb_connection_uri_here
MONGODB_NAME=hireloopDB

STRIPE_SECRET_KEY=sk_test_your_stripe_secret_key
STRIPE_WEBHOOK_SECRET=whsec_your_webhook_signing_secret
STRIPE_PRICE_SEEKER=price_your_seeker_plan_id
STRIPE_PRICE_RECRUITER=price_your_recruiter_plan_id
```

### 3. Start the Server
```bash
npm run dev
```
The API server will listen at `http://localhost:5000`.

---

## Environment Variables

| Variable | Required | Default | Description |
| :--- | :---: | :--- | :--- |
| `CLIENT_URL` | **Yes** | — | Comma-separated allowed CORS origins |
| `BETTER_AUTH_URL` | **Yes** | — | Client base URL serving `/api/auth/jwks` and JWT `iss`/`aud` |
| `PORT` | **Yes** | — | Integer port for Express |
| `TRUST_PROXY` | Optional | `undefined` | Express `trust proxy` setting (`true`, `1`, hop count, etc.) |
| `MONGODB_CLIENT` | **Yes** | — | MongoDB connection string |
| `MONGODB_NAME` | **Yes** | — | MongoDB database name |
| `STRIPE_SECRET_KEY` | Optional | `""` | Stripe secret API key |
| `STRIPE_WEBHOOK_SECRET` | Optional | `""` | Stripe webhook signing secret |
| `STRIPE_PRICE_SEEKER` | Optional | `""` | Stripe Price ID for Seeker Pro plan |
| `STRIPE_PRICE_RECRUITER` | Optional | `""` | Stripe Price ID for Recruiter Pro plan |

---

## Available Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Start development server with `nodemon index.js` |
| `npm start` | Start production server with `node index.js` |

---

## API Reference

### Public Routes (`/api/public`)
| Method | Endpoint | Access | Description |
| :--- | :--- | :---: | :--- |
| `GET` | `/api/public/jobs` | Public | Search, filter, sort, and paginate open jobs |
| `GET` | `/api/public/jobs/latest` | Public | Latest 6 open jobs (prioritized by optional `headline` & `skills`) |
| `GET` | `/api/public/jobs/:id` | Public | Job details joined with recruiter company info |
| `GET` | `/api/public/profiles/:id` | Public | Public read-only seeker profile |

### Account & Profile (`/api/account`)
| Method | Endpoint | Access | Description |
| :--- | :--- | :---: | :--- |
| `GET` | `/api/account/profile` | Authenticated | Fetch personal, professional, and company profile |
| `PUT` | `/api/account/profile/personal` | Authenticated | Update name, phone, city, country |
| `PUT` | `/api/account/profile/professional` | Authenticated | Update headline, bio, skills, experience, education, projects, languages, links |
| `PUT` | `/api/account/profile/company` | Recruiter | Update company profile (notifies admins on first creation) |
| `PUT` | `/api/account/role` | Authenticated | Switch between `seeker` and `recruiter` |

### Recruiter Jobs (`/api/jobs`)
| Method | Endpoint | Access | Description |
| :--- | :--- | :---: | :--- |
| `GET` | `/api/jobs/mine` | Recruiter | List recruiter's posted jobs with applicant counts |
| `GET` | `/api/jobs/:id` | Recruiter | Get a single owned job |
| `POST` | `/api/jobs` | Recruiter | Create job (requires complete company profile & plan quota) |
| `PUT` | `/api/jobs/:id` | Recruiter | Update owned job |
| `DELETE` | `/api/jobs/:id` | Recruiter | Delete owned job and clean up `savedJobs` |

### Applications (`/api/applications` & `/api/recruiter/applications`)
| Method | Endpoint | Access | Description |
| :--- | :--- | :---: | :--- |
| `POST` | `/api/applications` | Seeker | Apply to an open job (enforces Free limit; notifies seeker & recruiter) |
| `GET` | `/api/applications` | Seeker | List seeker's applications (`active` / `archived`, paginated) |
| `GET` | `/api/applications/summary` | Seeker | Seeker dashboard stats and recent activity |
| `GET` | `/api/applications/check/:jobId` | Seeker | Check if already applied |
| `PATCH` | `/api/applications/:id/withdraw` | Seeker | Withdraw application |
| `GET` | `/api/recruiter/applications` | Recruiter | List applicants across owned jobs with filters & stats |
| `GET` | `/api/recruiter/applications/summary` | Recruiter | Recruiter dashboard stats & recent 5 applicants |
| `PATCH` | `/api/recruiter/applications/:id/status` | Recruiter | Update candidate status (notifies seeker) |

### Saved Jobs (`/api/saved-jobs`)
| Method | Endpoint | Access | Description |
| :--- | :--- | :---: | :--- |
| `GET` | `/api/saved-jobs` | Seeker | Paginated saved jobs |
| `GET` | `/api/saved-jobs/ids` | Seeker | Array of saved job IDs |
| `POST` | `/api/saved-jobs` | Seeker | Save a job |
| `DELETE` | `/api/saved-jobs/:jobId` | Seeker | Remove a saved job |

### Notifications (`/api/notifications`)
| Method | Endpoint | Access | Description |
| :--- | :--- | :---: | :--- |
| `GET` | `/api/notifications` | Authenticated | Paginated notifications & unread count for `req.user.id` |
| `GET` | `/api/notifications/unread-count` | Authenticated | Unread notification count |
| `PATCH` | `/api/notifications/:id/read` | Authenticated | Mark one notification as read |
| `PATCH` | `/api/notifications/read-all` | Authenticated | Mark all notifications as read |
| `DELETE` | `/api/notifications/:id` | Authenticated | Delete a notification |

### Payments & Stripe (`/api/payments`)
| Method | Endpoint | Access | Description |
| :--- | :--- | :---: | :--- |
| `POST` | `/api/payments/webhook` | Stripe | Raw-body Stripe webhook (`express.raw`) |
| `POST` | `/api/payments/create-checkout-session` | Authenticated | Create Stripe Checkout session |
| `POST` | `/api/payments/verify-session` | Authenticated | Verify completed checkout session |
| `GET` | `/api/payments/history` | Authenticated | Subscription status & payment history |
| `POST` | `/api/payments/cancel` | Authenticated | Cancel subscription renewal |
| `POST` | `/api/payments/reactivate` | Authenticated | Reactivate pending-cancellation subscription |

### Admin Console (`/api/admin`)
| Method | Endpoint | Access | Description |
| :--- | :--- | :---: | :--- |
| `GET` | `/api/admin/overview` | Admin | Platform counts, 30-day deltas, and 5 latest transactions |
| `GET` | `/api/admin/users` | Admin | Paginated users (`15`/page) with role filter |
| `PATCH` | `/api/admin/users/:id/role` | Admin | Switch non-admin user between `seeker` and `recruiter` |
| `PATCH` | `/api/admin/users/:id/status` | Admin | Suspend or activate non-admin user |
| `DELETE` | `/api/admin/users/:id` | Admin | Delete non-admin user |
| `GET` | `/api/admin/jobs` | Admin | Paginated jobs (`15`/page) with status/category filters & stats |
| `DELETE` | `/api/admin/jobs/:id` | Admin | Delete job and related `savedJobs` |
| `GET` | `/api/admin/companies` | Admin | Paginated companies (`15`/page) with search, status, and industry filters |
| `GET` | `/api/admin/companies/:id` | Admin | Full company profile, owner info, and job listings |
| `GET` | `/api/admin/payments` | Admin | Revenue stats & paginated transactions (`all\|monthly\|yearly`) |

---

## Database Schema & Indexes

| Collection | Purpose | Key Fields |
| :--- | :--- | :--- |
| `user` | Better Auth users & profiles | `name`, `email`, `role`, `suspended`, `company`, `profile`, `subscription`, `usage` |
| `jobs` | Job postings | `title`, `companyName`, `category`, `jobType`, `isRemote`, `deadline`, `recruiterId`, `status` |
| `applications` | Job applications | `jobId`, `applicantId`, `status`, `jobTitle`, `companyName`, `createdAt` |
| `savedJobs` | Saved job bookmarks | `applicantId`, `jobId`, `createdAt` |
| `payments` | Stripe transaction records | `userId`, `stripeSessionId`, `amount`, `planName`, `billingInterval`, `status` |
| `notifications` | Role-based notifications | `recipient`, `recipientRole`, `title`, `message`, `type`, `link`, `isRead`, `dedupeKey` |

---

## Security & Access Control (RBAC)

1. **JWKS Verification + Live DB Check:** `requireAuth` validates EdDSA JWTs against Better Auth's JWKS and verifies the user exists and is not `suspended` (`403 Account suspended`).
2. **CORS Allowlist & Security Headers:** Helmet + strict origin allowlist from `CLIENT_URL` with `credentials: false`.
3. **Rate Limiting & Payload Validation:** Global and per-route rate limiters, `20kb` JSON body limit, `415` content-type checks, and strict Zod validation.
4. **Raw Stripe Webhook Verification:** `/api/payments/webhook` is mounted with `express.raw({ type: "application/json" })` before `express.json()`.

---

## Deployment

1. Set `NODE_ENV=production` and configure all required environment variables (`CLIENT_URL`, `BETTER_AUTH_URL`, `PORT`, `TRUST_PROXY`, `MONGODB_CLIENT`, `MONGODB_NAME`, Stripe keys).
2. Point your Stripe webhook to `https://your-server-domain/api/payments/webhook`.
3. Start the server with `npm start`.

---

## Troubleshooting

### 1. `Missing required env vars` on startup
- **Cause:** `src/env.js` fails fast if `MONGODB_CLIENT`, `MONGODB_NAME`, `BETTER_AUTH_URL`, `CLIENT_URL`, or `PORT` is missing.
- **Solution:** Verify `.env` exists in `hireloop-server` with all 5 required keys set.

### 2. `401 Unauthorized` from protected endpoints
- **Cause:** `BETTER_AUTH_URL` does not match the client's Better Auth URL, so JWKS/issuer verification fails.
- **Solution:** Align `BETTER_AUTH_URL` across `hireloop-client/.env` and `hireloop-server/.env`.

---

## Author

**Asif Hosen**  
Full-Stack Developer

- Website: https://asif-hosen.vercel.app/
- GitHub: https://github.com/asif213067
- LinkedIn: https://www.linkedin.com/in/asif-hosen/
