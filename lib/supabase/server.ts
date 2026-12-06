import { createServerClient } from '@supabase/ssr'
import {
  createClient as createSupabaseClient,
  type User,
} from '@supabase/supabase-js'
import { cookies } from 'next/headers'

type CookieOptions = {
  name: string
  value: string
  options?: Record<string, unknown>
}

function getAdminEmails(): Set<string> {
  const raw = process.env.ADMIN_EMAILS ?? ''
  return new Set(
    raw
      .split(',')
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean)
  )
}

/**
 * Verifies that an authenticated Supabase user is explicitly authorized as a blog admin.
 * Checks `app_metadata.role === 'admin'` (never `user_metadata`, which is user-editable)
 * or membership in the server-only `ADMIN_EMAILS` allowlist. Fails closed if neither matches.
 */
export function isAdminUser(user: User | null | undefined): boolean {
  if (!user) return false
  if (user.app_metadata?.role === 'admin') return true

  const allowedEmails = getAdminEmails()
  if (allowedEmails.size > 0 && user.email) {
    return allowedEmails.has(user.email.toLowerCase())
  }

  return false
}

/**
 * Validates the current request's Supabase session via `getUser()` and verifies admin status.
 * Throws `'Unauthorized'` if unauthenticated or not an authorized admin.
 */
export async function requireAdminUser(): Promise<User> {
  const authClient = await createClient()
  const {
    data: { user },
    error,
  } = await authClient.auth.getUser()

  if (error || !user || !isAdminUser(user)) {
    throw new Error('Unauthorized')
  }

  return user
}

// For server actions that need to bypass RLS (like form submissions)
export function createServiceClient() {
  return createSupabaseClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    }
  )
}

// For truly public data fetching that can be statically cached (e.g., ISR)
export function createPublicClient() {
  return createSupabaseClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      auth: {
        persistSession: false,
      },
    }
  )
}

// For regular server components with RLS
export async function createClient() {
  const cookieStore = await cookies()

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll()
        },
        setAll(cookiesToSet: CookieOptions[]) {
          try {
            cookiesToSet.forEach(({ name, value, options }: CookieOptions) =>
              cookieStore.set(name, value, options)
            )
          } catch {
            // The `setAll` method was called from a Server Component.
            // This can be ignored if you have middleware refreshing
            // user sessions.
          }
        },
      },
    }
  )
}
