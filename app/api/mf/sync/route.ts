import {
  calculateReturns,
  isGrowthRegular,
  type MFApiLatestResponse,
  parseMfApiDate,
} from '@/lib/mf-utils'
import { createServiceClient } from '@/lib/supabase/server'
import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'

function isValidCronSecret(provided: string | null, expected: string): boolean {
  if (!provided) return false
  const a = Buffer.from(provided, 'utf8')
  const b = Buffer.from(expected, 'utf8')
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

// ---- Config -------------------------------------------------------

const MF_API_BASE = 'https://api.mfapi.in/mf'
const CONCURRENCY = 20
const MAX_RETRIES = 3
const STALE_MONTHS = 6 // funds with no NAV newer than this are pruned

// ---- Helpers ------------------------------------------------------

async function fetchWithRetry<T>(
  url: string,
  retries = MAX_RETRIES
): Promise<T | null> {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(10_000),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return (await res.json()) as T
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err)
      if (attempt === retries) {
        console.error(
          `[mf/sync] fetchWithRetry failed after ${retries} attempts for ${url}: ${errMsg}`
        )
        return null
      }
      await new Promise((r) => setTimeout(r, 1000 * Math.pow(2, attempt - 1)))
    }
  }
  return null
}

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size))
  return out
}

/**
 * Returns true if the scheme's latest NAV date (DD-MM-YYYY from the API)
 * is older than STALE_MONTHS from today.
 */
function isSchemeStale(latestDateDDMMYYYY: string): boolean {
  const iso = parseMfApiDate(latestDateDDMMYYYY)
  if (!iso) return true
  const cutoff = new Date()
  cutoff.setMonth(cutoff.getMonth() - STALE_MONTHS)
  return new Date(iso) < cutoff
}

// ---- Route handler ------------------------------------------------

export async function POST(request: Request) {
  // 1. Auth check
  if (!process.env.CRON_SECRET) {
    return NextResponse.json(
      { error: 'Cron secret is not configured on the server' },
      { status: 503 }
    )
  }
  const secret = request.headers.get('x-cron-secret')
  if (!isValidCronSecret(secret, process.env.CRON_SECRET)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const t0 = Date.now()
  const supabase = createServiceClient()
  let updated = 0
  let failed = 0
  let pruned = 0

  // 2. Load all scheme codes
  const { data: schemes, error: schemeErr } = await supabase
    .from('mf_schemes')
    .select('scheme_code')

  if (schemeErr || !schemes) {
    console.error('[mf/sync] Failed to load schemes:', schemeErr?.message)
    return NextResponse.json(
      { error: 'Failed to load schemes' },
      { status: 500 }
    )
  }

  // 3. Fetch latest NAV in batches of CONCURRENCY
  const batches = chunk(schemes, CONCURRENCY)

  for (const batch of batches) {
    const results = await Promise.allSettled(
      batch.map((s) =>
        fetchWithRetry<MFApiLatestResponse>(
          `${MF_API_BASE}/${s.scheme_code}/latest`
        )
      )
    )

    const navRows: { scheme_code: number; nav_date: string; nav: number }[] = []
    const metaUpdates: {
      scheme_code: number
      scheme_name: string
      fund_house: string
      scheme_type: string
      scheme_category: string
      isin_growth: string
      latest_nav: number | null
    }[] = []

    for (let i = 0; i < results.length; i++) {
      const result = results[i]
      if (result.status === 'rejected') {
        failed++
        continue
      }
      const data = result.value
      if (!data || data.status !== 'SUCCESS' || !data.data?.length) {
        failed++
        continue
      }

      const { meta } = data

      // Collect latest NAV
      const latestNavPoint = data.data[0]

      // Prune dead funds — if latest NAV is older than STALE_MONTHS, delete
      if (isSchemeStale(latestNavPoint.date)) {
        const { error: delNavErr } = await supabase
          .from('mf_nav')
          .delete()
          .eq('scheme_code', meta.scheme_code)
        if (delNavErr) {
          console.error(
            `   ⚠ Failed to delete NAV rows for stale scheme ${meta.scheme_code}:`,
            delNavErr.message
          )
          failed++
          continue // don't delete mf_schemes if mf_nav deletion failed
        }
        const { error: delSchemeErr } = await supabase
          .from('mf_schemes')
          .delete()
          .eq('scheme_code', meta.scheme_code)
        if (delSchemeErr) {
          console.error(
            `   ⚠ Failed to delete stale scheme ${meta.scheme_code}:`,
            delSchemeErr.message
          )
          failed++
        } else {
          pruned++ // only count after both deletions succeed
        }
        continue
      }

      // Prune non-Growth-Regular variants (Direct, IDCW, Dividend) — safety net
      if (!isGrowthRegular(meta.scheme_name)) {
        const { error: delNavErr } = await supabase
          .from('mf_nav')
          .delete()
          .eq('scheme_code', meta.scheme_code)
        if (delNavErr) {
          console.error(
            `   ⚠ Failed to delete NAV rows for non-Growth scheme ${meta.scheme_code}:`,
            delNavErr.message
          )
          failed++
          continue // don't delete mf_schemes if mf_nav deletion failed
        }
        const { error: delSchemeErr } = await supabase
          .from('mf_schemes')
          .delete()
          .eq('scheme_code', meta.scheme_code)
        if (delSchemeErr) {
          console.error(
            `   ⚠ Failed to delete non-Growth scheme ${meta.scheme_code}:`,
            delSchemeErr.message
          )
          failed++
        } else {
          pruned++ // only count after both deletions succeed
        }
        continue
      }

      const latestNavValue = parseFloat(latestNavPoint.nav)

      // Update scheme metadata (including denormalized latest_nav)
      metaUpdates.push({
        scheme_code: meta.scheme_code,
        scheme_name: meta.scheme_name,
        fund_house: meta.fund_house,
        scheme_type: meta.scheme_type,
        scheme_category: meta.scheme_category,
        isin_growth: meta.isin_growth,
        latest_nav: isNaN(latestNavValue) ? null : latestNavValue,
      })

      const isoDate = parseMfApiDate(latestNavPoint.date)
      const navValue = parseFloat(latestNavPoint.nav)

      if (isoDate && !isNaN(navValue)) {
        navRows.push({
          scheme_code: meta.scheme_code,
          nav_date: isoDate,
          nav: navValue,
        })
      }
    }

    // Upsert scheme metadata
    if (metaUpdates.length > 0) {
      const { error: metaErr } = await supabase
        .from('mf_schemes')
        .upsert(metaUpdates, {
          onConflict: 'scheme_code',
          ignoreDuplicates: false,
        })
      if (metaErr) {
        console.error('[mf/sync] metaUpdates upsert error:', metaErr.message)
        failed += metaUpdates.length
      }
    }

    // Upsert NAV rows
    if (navRows.length > 0) {
      const { error } = await supabase.from('mf_nav').upsert(navRows, {
        onConflict: 'scheme_code,nav_date',
        ignoreDuplicates: false,
      })
      if (!error) updated += navRows.length
      else failed += navRows.length
    }
  }

  // 4. Recalculate returns for all schemes — fetch ALL nav rows once, group in-memory
  const { data: allNavRows, error: allNavErr } = await supabase
    .from('mf_nav')
    .select('scheme_code, nav_date, nav')

  if (allNavErr) {
    console.error(
      '[mf/sync] Failed to fetch all NAV rows for returns calculation:',
      allNavErr.message
    )
  } else if (allNavRows && allNavRows.length > 0) {
    // Group nav rows by scheme_code
    const navByScheme = new Map<number, typeof allNavRows>()
    for (const row of allNavRows) {
      const group = navByScheme.get(row.scheme_code) ?? []
      group.push(row)
      navByScheme.set(row.scheme_code, group)
    }

    // Calculate returns for each scheme and batch-upsert
    const returnUpdates: {
      scheme_code: number
      return_1y: number | null
      return_3y: number | null
      return_5y: number | null
      updated_at: string
    }[] = []

    for (const [scheme_code, navGroup] of navByScheme.entries()) {
      if (navGroup.length === 0) continue
      const returns = calculateReturns(navGroup)
      returnUpdates.push({
        scheme_code,
        return_1y: returns.return_1y,
        return_3y: returns.return_3y,
        return_5y: returns.return_5y,
        updated_at: new Date().toISOString(),
      })
    }

    if (returnUpdates.length > 0) {
      const { error: returnsErr } = await supabase
        .from('mf_schemes')
        .upsert(returnUpdates, {
          onConflict: 'scheme_code',
          ignoreDuplicates: false,
        })
      if (returnsErr) {
        console.error('[mf/sync] Returns upsert error:', returnsErr.message)
      }
    }
  }

  // 5. Summary
  const duration_ms = Date.now() - t0
  return NextResponse.json({ updated, failed, pruned, duration_ms })
}
