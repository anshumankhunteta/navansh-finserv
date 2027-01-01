---
trigger: always_on
---

---

# Project Context

## Stack
TypeScript | React 19 / Next.js 16.1.7+ (App Router) | TailwindCSS 4 | Supabase SSR | Zustand (Persist) | Zod & Hook Form

## Folder Structure
- `app`: Next.js App Router root (pages, server components, layouts, API routes)
- `components/custom`: Domain-specific components (calculators, complex forms)
- `components/ui`: Generic headless/reusable UI components (Shadcn/Radix)
- `components/providers`: Global context wrappers (Theme, Lenis smooth scroll)
- `components/landing`: Distinct sections for the marketing homepage
- `components/layout`: Structural UI parts (Navbar, Footer)
- `lib/supabase`: Next.js SSR Supabase client instantiators
- `lib`: Business logic (Zustand stores, math utils, schemas, generic helpers)

## Architecture & Patterns
- [Data Fetching & Auth] → Server Components fetch data & session via `@supabase/ssr` (`createClient()` in `lib/supabase/server.ts`).
- [State Management] → `zustand` with `persist` middleware storing to `sessionStorage`. Hydrated manually via `useHydrateStore()` to avoid Next.js mismatches.
- [Form Handling] → React Hook Form + Zod on the client wrapper; submit handlers use `startTransition(formAction)` binding to React 19 `useActionState` Server Actions.
- [Styling] → Pure TailwindCSS 4 using `cn()` (`clsx` + `tailwind-merge`); no raw CSS besides `globals.css` patterns.
- [Animations] → Framer Motion client wrappers (like `RefractiveContainer`) heavily used to animate Server Components.
- [Routing] → Everything defaults to Server Components; explicitly mark `"use client"` only at the interactive leaf nodes.

## Code Quality Rules
- Strict TypeScript (`strict: true`); avoid `any` completely.
- Import paths use absolute aliases (`@/components`, `@/lib`).
- Prettier formatting with `prettier-plugin-tailwindcss` sorting.
- ESLint strictly configured using `eslint-config-next/core-web-vitals`.
- Enforced clean Git commits via Husky and `lint-staged` pre-commit hooks.
- Prefix unused variables or arguments with `_` conventionally.

## Key Abstractions (reuse, don't recreate)
| Name | Type | Purpose |
|------|------|---------|
| `useCalculatorStore` | Zustand Store | Centralized, persistent state for all 6 calculators; handles complex URL parse/serialize logic. |
| `ContactForm` | Client Component | Reusable RHF + Server Action enquiry form with DPDP Act 2023 consent, topic selector, dynamic contact fields, and honeypot protection. |
| `RefractiveContainer` | Client Component | Reusable Framer Motion wrapper adding glow, blur, and scroll-reveal effects to containers. |
| `cn` | Utility function | Safe merging of conditional Tailwind classes (`clsx` + `twMerge`). |
| `AuthGuard` | Client Component | Wrapper validating Supabase sessions to protect admin routes on the client side. |

## Feature Inventory
- Landing Page: High-conversion hero, bento-grid services, animated calculator preview — `app/page.tsx`
- Financial Calculators: SIP, FD, SWP, HLV, Education, Mediclaim calculators with URL-sharing capabilities — `lib/calculator-store.ts` & `components/custom/calculators`
- Contact/Enquiry Flow: Minimal lead capture form with DPDP consent logging, honeypot, rate limiting, and Discord/Telegram notifications — `components/custom/ContactForm.tsx`, `lib/enquire-constants.ts`, & `app/enquire`
- Blog/CMS: Blogs and Articles Page. Admin dashboard with native image upload and Supabase auth guard — `app/blog/admin`
- Mutual Fund Screener: Full-featured fund discovery tool at `/mf` with search, category/AMC filters, virtualized table, NAV chart modal, and scheme detail pages (`/mf/[schemeCode]`). Data pipeline: `seed-mf.ts` (discovery) → `backfill-returns.ts` (full history + pruning) → `/api/mf/sync` (daily cron). Schema in `app/mf/schema.sql`; shared types + CAGR logic in `lib/mf-utils.ts`.

## Gotchas & Non-obvious Rules
- Zustand `persist` uses `sessionStorage`. Client components reading the store MUST call `useHydrateStore()` first to avoid SSR hydration mismatch.
- Form submissions with RHF require calling `handleSubmit` to trigger client validation, then dispatching the form data to the Server Action inside `startTransition()`.
- Calculator sharing works by encoding the entire calculator state into URL search params (e.g. `?calc=sip&amt=10000`), handled uniquely by functions in `calculator-store.ts`.
- **Enquiry consent versioning**: Keep `PRIVACY_POLICY_VERSION` in `lib/enquire-constants.ts` in sync with `app/privacy/page.tsx` whenever the privacy policy changes materially (`leads.consent_version` records what users accepted).
- Always use `lib/supabase/server.ts` for database access in Server Components/Actions, never the standard `@supabase/supabase-js` client directly.
- **Blog admin authorization**: All `/blog/admin` routes and Server Actions must enforce `requireAdminUser()` / `isAdminUser()` from `lib/supabase/server.ts` (checks `app_metadata.role === 'admin'` or `ADMIN_EMAILS` allowlist) rather than trusting any authenticated Supabase session.
- **MF dead-fund pruning**: Both `backfill-returns.ts` and `/api/mf/sync` check the latest NAV date from the API response (`data.data[0].date`). If it is older than `STALE_MONTHS` (default 6, defined at the top of each file), the fund is deleted from `mf_nav` and `mf_schemes` before any upserts. Adjust the constant in both files to change the threshold.
- **MF sync avoids N+1**: The sync route fetches all `mf_nav` rows in a single query, groups them in-memory by `scheme_code` with a `Map`, calculates CAGR for each group via `calculateReturns()`, then performs a single batched upsert back to `mf_schemes`. Never add per-scheme queries inside the recalculation loop.

## Documentation Map
- `docs/CONTRIBUTING.md`: Contributor onboarding, env setup, workflow, and links to feature docs
- `docs/mutual-funds.md`: Mutual Fund Screener feature — data pipeline, scripts, schema, API routes
- `docs/calculators.md`: Calculator suite — Zustand store, URL sharing, hydration, math utilities
- `docs/blog-cms.md`: Blog CMS — admin auth, BlockNote editor, image upload, RLS policies
- `docs/enquiry-system.md`: Enquiry/Lead capture — form validation, rate limiting, Discord webhooks

---

> **AGENT INSTRUCTION — Context File**: Update this `navansh-context.md` file **IF AND ONLY IF** you are implementing or modifying a new Pattern, Abstraction, Major Feature, or Gotcha. Do not update this file for minor bug fixes or localized component changes.

> **AGENT INSTRUCTION — Documentation**: When you create a new feature, add a new schema, add/change an API route, or modify an existing feature's architecture, you MUST update or create the corresponding documentation in `docs/`. Each major feature should have its own `docs/<feature-name>.md` file following the structure established in `docs/mutual-funds.md` (Overview → Architecture → Schema → File Structure → Gotchas). Also update `docs/CONTRIBUTING.md` if setup steps, env vars, or the schema list changes. Update the Documentation Map above when adding new doc files.