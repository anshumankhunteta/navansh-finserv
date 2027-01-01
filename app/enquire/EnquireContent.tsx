'use client'

import {
  CalculatorCarousel,
  type CalcKey,
} from '@/components/custom/CalculatorCarousel'
import { ContactForm } from '@/components/custom/ContactForm'
import { Button } from '@/components/ui/button'
import { restoreFromUrl } from '@/lib/calculator-store'
import { ArrowLeft, ArrowRight } from 'lucide-react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { useCallback, useMemo, useState } from 'react'

// ── Service → Calculator mapping ──
const SERVICE_CALC_MAP: Record<string, CalcKey[]> = {
  'mutual-funds': ['sip', 'swp'],
  'health-mediclaim': ['mediclaim'],
  'general-insurance': ['mediclaim', 'education', 'swp', 'hlv', 'fd', 'sip'],
  'life-term-insurance': ['hlv', 'education'],
  'fd-bonds': ['fd'],
}

export function EnquireContent() {
  const searchParams = useSearchParams()
  const service = searchParams.get('service')
  const [consultMessage, setConsultMessage] = useState('')

  // ── URL-based state restore (shared link) ──
  const initialCalcKey = useMemo(() => {
    // Read ?calc= from URL and restore store values
    const restored = restoreFromUrl(searchParams)
    // Also check the legacy ?calculator= param from the preview redirect
    if (!restored) {
      const legacy = searchParams.get('calculator') as CalcKey | null
      return legacy
    }
    return restored
  }, [searchParams])

  // Determine which calculators to show
  const activeKeys: CalcKey[] | undefined =
    service && SERVICE_CALC_MAP[service] ? SERVICE_CALC_MAP[service] : undefined // undefined = show all (default in CalculatorCarousel)

  const handleConsult = useCallback((msg: string) => {
    setConsultMessage(msg)
    setTimeout(() => {
      const el = document.getElementById('contact-form')
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' })
        setTimeout(() => {
          const textarea = el.querySelector('textarea')
          if (textarea) textarea.focus()
        }, 600)
      }
    }, 100)
  }, [])

  return (
    <div className="flex flex-col">
      <div className="container mx-auto px-4 pt-6 sm:px-6 md:pt-10 lg:px-8">
        <div className="mx-auto grid w-full grid-cols-1 items-start gap-8 xl:grid-cols-2 xl:gap-16">
          {/* Contact Form */}
          <div className="mx-auto w-full">
            <ContactForm
              externalMessage={consultMessage}
              initialService={service ?? undefined}
            />
          </div>
          {/* Calculator(s) */}
          <div className="mx-auto w-full pb-12">
            <CalculatorCarousel
              calculatorKeys={activeKeys}
              mode="full"
              onConsult={handleConsult}
              initialCalcKey={initialCalcKey ?? undefined}
            />
          </div>
        </div>
      </div>
      <section className="py-12 md:py-16">
        <div className="container mx-auto px-4 text-center sm:px-6 lg:px-8">
          <h2 className="text-primary mb-3 text-2xl font-bold md:text-3xl">
            <span className="text-foreground">Contact us </span>
            Directly
          </h2>
          <p className="text-muted-foreground mx-auto mb-6 max-w-2xl text-base">
            Prefer reaching out directly? Call, email, or message us from our
            contact page.
          </p>
          <div className="flex items-center justify-center gap-4">
            <Button asChild variant="link" size="lg">
              <Link href="/services">
                <ArrowLeft className="text-primary" />
                <span className="text-primary">Explore Services </span>
              </Link>
            </Button>
            <Button asChild size="lg">
              <Link href="/contact">
                <span className="">Contact Page </span>
                <ArrowRight />
              </Link>
            </Button>
          </div>
        </div>
      </section>
    </div>
  )
}
