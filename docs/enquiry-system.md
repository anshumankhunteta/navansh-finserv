# Enquiry & Lead Capture System — Feature Documentation

> Server-action-driven lead intake pipeline with DPDP Act 2023 consent logging, honeypot protection, multi-tier rate limiting, duplicate detection, and dual Discord/Telegram notifications.

---

## Table of Contents

- [Overview](#overview)
- [Architecture](#architecture)
- [Form Validation (Zod Schema)](#form-validation-zod-schema)
- [Rate Limiting & Anti-Spam](#rate-limiting--anti-spam)
- [Duplicate Detection](#duplicate-detection)
- [Lead Notifications (Discord + Telegram)](#lead-notifications-discord--telegram)
- [Persona Tracking](#persona-tracking)
- [Database Schema](#database-schema)
- [File Structure](#file-structure)
- [Gotchas & Notes](#gotchas--notes)

---

## Overview

The enquiry system captures consultation leads through `ContactForm` on `/enquire` and processes them entirely via a Next.js Server Action (`app/enquire/actions.ts`) — no API routes involved. It supports pre-selected service topics from `?service=` links, calculator share links, DPDP Act 2023 consent audit fields, IP/country attribution, and redundant internal alerting.

---

## Architecture

```
User fills ContactForm (Client Component)
  │
  │ React Hook Form (client validation)
  │ startTransition(formAction) → React 19 useActionState
  │
  ▼
submitEnquiry() — Server Action (app/enquire/actions.ts)
  │
  ├── 0. Honeypot check (`website` field must be empty)
  ├── 1. Parse FormData + Zod validation (server-side source of truth)
  ├── 2. Normalize Indian phone numbers to E.164 (`+91XXXXXXXXXX`)
  ├── 3. Resolve client IP, country (`x-vercel-ip-country` / `ipapi.co`), and `navansh_persona`
  ├── 4. Duplicate check (`full_name` + phone/email within 48h)
  ├── 5. Multi-tier rate limiting (1min / 1hr / 24hr)
  ├── 6. Insert into `leads` table (including `consent_given_at` + `consent_version`)
  ├── 7. Log to `rate_limit_log` table
  ├── 8. Dispatch Discord + Telegram notifications via `Promise.allSettled`
  └── 9. Best-effort update of `leads.notification_status`
```

---

## Form Validation (Zod Schema)

Server-side validation in `app/enquire/actions.ts` is the source of truth:

| Field           | Rules                                                                                       |
| --------------- | ------------------------------------------------------------------------------------------- |
| `fullName`      | 2–80 chars, sanitized, letters/spaces/periods/hyphens/apostrophes, ≥2 letters, no 4+ repeat |
| `serviceTopic`  | Required enum from `SERVICE_TOPICS` (`lib/enquire-constants.ts`)                            |
| `contactMethod` | Array of `whatsapp` / `call` / `mail` — at least 1 required                                 |
| `phone`         | 10-digit Indian mobile (optional unless `whatsapp` or `call` selected; saved as `+91...`)   |
| `email`         | Valid email (optional unless `mail` selected; lowercased before saving)                     |
| `message`       | Optional, max 500 chars, HTML tags stripped                                                 |
| `consent`       | Must be `'on'` (explicit DPDP Act 2023 consent checkbox)                                    |

---

## Rate Limiting & Anti-Spam

- **Honeypot**: hidden `website` input; non-empty values return a silent success response without DB writes or notifications.
- **Database-backed rate limiting** via `rate_limit_log`, keyed by client IP:

| Tier       | Window        | Limit           | User Message                                                 |
| ---------- | ------------- | --------------- | ------------------------------------------------------------ |
| **Tier 1** | Last 1 minute | 1 submission    | "Please wait a minute before submitting another enquiry."    |
| **Tier 2** | Last 1 hour   | 30 submissions  | "Too many submissions. Please try again later."              |
| **Tier 3** | Last 24 hours | 360 submissions | "Daily submission limit reached. Please try again tomorrow." |

### IP Resolution Priority

1. `x-vercel-forwarded-for` (trusted Vercel header)
2. `x-real-ip`
3. `x-forwarded-for` (first IP in chain)
4. Fallback: `127.0.0.1` (local dev)

---

## Duplicate Detection

Before rate limiting checks, the system checks `leads` for an existing entry within the last **48 hours** matching:

- Same `full_name` (case-insensitive, ILIKE metacharacters escaped)
- Same `phone` (checks both E.164 `+91XXXXXXXXXX` and legacy 10-digit format) **OR** same `email` (case-insensitive)

If found, the submission is rejected with a generic message to avoid exposing exact timestamps or prior lead profiles.

---

## Lead Notifications (Discord + Telegram)

Notifications are dispatched in parallel using `Promise.allSettled`, so a failure in one channel never blocks the other or rolls back the saved lead.

| Channel      | Env Variables                            | Notes                                                              |
| ------------ | ---------------------------------------- | ------------------------------------------------------------------ |
| **Discord**  | `DISCORD_WEBHOOK_URL`                    | Embed with `allowed_mentions: { parse: [] }` and markdown escaping |
| **Telegram** | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | HTML parse mode with full HTML escaping and clickable action links |

Each channel returns `'sent' | 'failed' | 'skipped'`, recorded in `leads.notification_status` (JSONB).

---

## Persona Tracking

The `navansh_persona` cookie tracks passive browsing interest across the site and is stored in `leads.persona`. Explicit form intent is stored separately in `leads.service_topic`.

---

## Database Schema

Schema file: `app/enquire/schema.sql`
Upgrade migration: `supabase/migrations/20270102000000_enquire_overhaul.sql`

Key columns on `leads`:

- `full_name TEXT NOT NULL` (legacy `first_name` / `last_name` retained nullable for historical rows)
- `email TEXT`, `phone TEXT` (E.164 for new rows)
- `message TEXT`, `service_topic TEXT`, `contact_method TEXT[] NOT NULL`
- `country TEXT`, `persona TEXT`
- `consent_given_at TIMESTAMPTZ`, `consent_version TEXT` (synced to `PRIVACY_POLICY_VERSION` in `lib/enquire-constants.ts`)
- `notification_status JSONB`
- `age INTEGER`, `gender TEXT` (legacy nullable columns)

`rate_limit_log` remains RLS-enabled with no public policies (service role only).

---

## File Structure

```
lib/
  enquire-constants.ts                          # PRIVACY_POLICY_VERSION + SERVICE_TOPICS
app/enquire/
  actions.ts                                    # Server Action: validation, rate limit, DB, Discord/Telegram
  schema.sql                                    # Target DB schema (leads + rate_limit_log)
  page.tsx                                      # Enquiry page (Server Component shell)
  EnquireContent.tsx                            # Client shell: calculator URL restore + ContactForm
components/custom/
  ContactForm.tsx                               # Streamlined RHF + Server Action form with DPDP consent
supabase/migrations/
  20270102000000_enquire_overhaul.sql           # Expand-and-contract migration for existing DBs
```

---

## Gotchas & Notes

- **Update `PRIVACY_POLICY_VERSION`** in `lib/enquire-constants.ts` whenever `app/privacy/page.tsx` changes materially so `leads.consent_version` accurately reflects the version users accepted.
- **No RLS read policy on `leads`** — only the server-side service role client queries or updates `leads`.
- **Legacy phone compatibility** — duplicate checks look up both `+91XXXXXXXXXX` and raw 10-digit values so pre-migration rows still match.
- **Calculator share links land on `/enquire`** — `EnquireContent.tsx` calls `restoreFromUrl()` from `lib/calculator-store.ts` and pre-fills `serviceTopic` when `?service=` matches a known topic.
