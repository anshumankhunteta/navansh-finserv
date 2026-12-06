'use server'

import { createServiceClient } from '@/lib/supabase/server'
import { cookies, headers } from 'next/headers'
import { isIP } from 'node:net'
import { z } from 'zod'

function isPrivateOrReservedIP(ip: string): boolean {
  const lower = ip.toLowerCase()
  if (
    lower === '::1' ||
    lower === '::' ||
    lower.startsWith('fe80:') ||
    lower.startsWith('fc') ||
    lower.startsWith('fd')
  ) {
    return true
  }
  const parts = ip.split('.').map(Number)
  if (parts.length === 4 && parts.every((n) => !Number.isNaN(n))) {
    const [a, b] = parts
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    ) {
      return true
    }
  }
  return false
}

// Helper: Get country from IP using Vercel headers or fallback API
async function getCountryFromIP(): Promise<string | null> {
  try {
    // Method 1: Vercel's built-in headers (production)
    const headersList = await headers()
    const country = headersList.get('x-vercel-ip-country')

    if (country && /^[A-Z]{2}$/i.test(country.trim())) {
      return country.trim().toUpperCase()
    }

    // Method 2: Fallback for local dev - use free API (rate limited to 45 req/min)
    const candidateIp =
      headersList.get('x-vercel-forwarded-for')?.split(',')[0].trim() ||
      headersList.get('x-real-ip')?.trim() ||
      headersList.get('x-forwarded-for')?.split(',')[0].trim()

    if (
      candidateIp &&
      isIP(candidateIp) !== 0 &&
      !isPrivateOrReservedIP(candidateIp)
    ) {
      const response = await fetch(
        `https://ipapi.co/${encodeURIComponent(candidateIp)}/country/`,
        {
          next: { revalidate: 3600 }, // Cache for 1 hour
          signal: AbortSignal.timeout(3000),
        }
      )
      if (response.ok) {
        const countryText = (await response.text()).trim()
        if (/^[A-Z]{2}$/i.test(countryText)) {
          return countryText.toUpperCase()
        }
      }
    }

    return null // Return null if all methods fail
  } catch (error) {
    console.error('Geolocation error:', error)
    return null // Don't fail submission if geolocation fails
  }
}

// Helper: Get client IP address
async function getClientIP(): Promise<string> {
  const headersList = await headers()

  const candidates = [
    headersList.get('x-vercel-forwarded-for')?.split(',')[0].trim(),
    headersList.get('x-real-ip')?.trim(),
    headersList.get('x-forwarded-for')?.split(',')[0].trim(),
  ]

  for (const candidate of candidates) {
    if (candidate && isIP(candidate) !== 0) {
      return candidate
    }
  }

  // Fallback for local development
  return '127.0.0.1'
}

// Helper: Convert country code to flag emoji
function getCountryFlag(countryCode: string): string {
  return countryCode
    .toUpperCase()
    .split('')
    .map((char) => String.fromCodePoint(127397 + char.charCodeAt(0)))
    .join('')
}

// Helper: Escape Discord markdown special characters in untrusted text
function escapeDiscordMarkdown(text: string): string {
  return text.replace(/([\\*_~`>|[\]()])/g, '\\$1')
}

// Helper: Sanitize text input to prevent HTML/XSS injection
function sanitizeText(text: string): string {
  // Strip any HTML tags while preserving valid user characters
  let cleaned = text.replace(/<[^>]*>/g, '')

  // Normalize multiple spaces to single space
  cleaned = cleaned.replace(/\s+/g, ' ')

  // Trim leading/trailing whitespace
  return cleaned.trim()
}

// Helper: Create a simple hash for fingerprinting
function createFingerprint(firstName: string, lastName: string): string {
  const combined = `${firstName.toLowerCase()}-${lastName.toLowerCase()}`
  // Simple hash function (for fingerprinting, not security)
  let hash = 0
  for (let i = 0; i < combined.length; i++) {
    const char = combined.charCodeAt(i)
    hash = (hash << 5) - hash + char
    hash = hash & hash // Convert to 32bit integer
  }
  return hash.toString(36)
}

// Zod schema with conditional validation
const enquirySchema = z
  .object({
    // Name validation: 2-50 chars, letters only, no numbers/special chars
    firstName: z
      .string()
      .min(2, 'First name must be at least 2 characters')
      .max(50, 'First name is too long')
      .transform(sanitizeText) // Sanitize before validation
      .pipe(
        z
          .string()
          .regex(/^[a-zA-Z\s]+$/, 'First name can only contain letters')
          .refine(
            (val) => !val.match(/(.)\1{3,}/), // Reject "aaaa" or "bbbb"
            'First name looks invalid'
          )
          .refine(
            (val) => val.split(' ').every((word) => word.length >= 2),
            'Each name part must be at least 2 characters'
          )
      ),

    lastName: z
      .string()
      .max(50, 'Last name is too long')
      .transform(sanitizeText) // Sanitize before validation
      .pipe(
        z
          .string()
          .regex(/^[a-zA-Z\s]+$/, 'Last name can only contain letters')
          .refine(
            (val) => !val.match(/(.)\1{3,}/), // Reject "aaaa" or "bbbb"
            'Last name looks invalid'
          )
      ),

    // Phone validation: exactly 10 digits
    phone: z
      .string()
      .regex(/^\d{10}$/, 'Phone number must be exactly 10 digits')
      .optional()
      .or(z.literal('')),

    email: z
      .string()
      .email('Invalid email address')
      .optional()
      .or(z.literal('')),
    message: z
      .string()
      .max(500, 'Message is too long (max 500 characters)')
      .transform(sanitizeText) // Sanitize HTML and normalize whitespace
      .optional()
      .or(z.literal('')),

    // Optional demographic fields
    age: z
      .number()
      .int('Age must be a whole number')
      .max(100, 'Please enter a valid age')
      .optional()
      .or(z.nan()),

    gender: z
      .enum(['male', 'female', 'other', 'prefer-not-to-say'])
      .optional()
      .or(z.literal('')),

    contactMethod: z
      .array(z.enum(['whatsapp', 'call', 'mail']))
      .min(1, 'Please select at least one contact method'),
  })
  .refine(
    (data) => {
      // If "mail" is selected, email must be provided and valid
      if (data.contactMethod.includes('mail')) {
        return data.email && data.email.length > 0
      }
      return true
    },
    {
      message: 'Email is required when "Send me a mail" is selected',
      path: ['email'],
    }
  )
  .refine(
    (data) => {
      // If "whatsapp" OR "call" is selected, phone must be provided
      if (
        data.contactMethod.includes('whatsapp') ||
        data.contactMethod.includes('call')
      ) {
        return data.phone && data.phone.length > 0
      }
      return true
    },
    {
      message:
        'Phone number is required when "Text me on Whatsapp" or "Call me" is selected',
      path: ['phone'],
    }
  )

export type FormState = {
  success: boolean
  message: string
  errors?: {
    firstName?: string[]
    lastName?: string[]
    email?: string[]
    phone?: string[]
    message?: string[]
    age?: string[]
    gender?: string[]
    contactMethod?: string[]
  }
}

export async function submitEnquiry(
  _prevState: FormState | null,
  formData: FormData
): Promise<FormState> {
  try {
    // 1. Parse raw FormData into typed object, then validate with Zod
    const rawData = {
      firstName: formData.get('firstName') as string,
      lastName: formData.get('lastName') as string,
      phone: (formData.get('phone') as string) || '',
      email: (formData.get('email') as string) || '',
      message: (formData.get('message') as string) || '',
      age: formData.get('age') ? Number(formData.get('age')) : undefined,
      gender: (formData.get('gender') as string) || '',
      contactMethod: formData.getAll('contactMethod') as (
        'whatsapp' | 'call' | 'mail'
      )[],
    }
    const validatedData = enquirySchema.parse(rawData)

    // 2. Get client IP, country, and persona for analytics
    const clientIP = await getClientIP()
    const country = await getCountryFromIP()
    const fingerprint = createFingerprint(
      validatedData.firstName,
      validatedData.lastName
    )

    // Read persona cookie (set by middleware from ?service= or ?utm_campaign=)
    const cookieStore = await cookies()
    const persona = cookieStore.get('navansh_persona')?.value || null

    // 3. Multi-tier rate limiting using Supabase
    const supabase = createServiceClient()

    // Check for exact name match (case-insensitive) within the last 48 hours,
    // AND at least one contact detail (phone or email) must match to avoid
    // false positives for users who share the same name, age, and gender.
    const fortyEightHoursAgo = new Date(
      Date.now() - 48 * 60 * 60 * 1000
    ).toISOString()

    const validAge =
      typeof validatedData.age === 'number' && !Number.isNaN(validatedData.age)
        ? validatedData.age
        : null
    const validGender = validatedData.gender || null

    const buildDupBaseQuery = () => {
      let q = supabase
        .from('leads')
        .select('id, created_at')
        .ilike('first_name', validatedData.firstName)
        .ilike('last_name', validatedData.lastName)
        .gte('created_at', fortyEightHoursAgo)
        .order('created_at', { ascending: false })
        .limit(1)
      q = validAge !== null ? q.eq('age', validAge) : q.is('age', null)
      q = validGender ? q.eq('gender', validGender) : q.is('gender', null)
      return q
    }

    let existingLead: { id: string; created_at: string } | null = null
    if (validatedData.phone) {
      const { data } = await buildDupBaseQuery().eq(
        'phone',
        validatedData.phone
      )
      if (data && data.length > 0) existingLead = data[0]
    }
    if (!existingLead && validatedData.email) {
      const { data } = await buildDupBaseQuery().eq(
        'email',
        validatedData.email
      )
      if (data && data.length > 0) existingLead = data[0]
    }

    if (existingLead) {
      const resubmitAt = new Date(
        new Date(existingLead.created_at).getTime() + 48 * 60 * 60 * 1000
      ).toLocaleString('en-IN', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
      return {
        success: false,
        message: `You have already submitted an enquiry for this profile. You can resubmit after ${resubmitAt}. Our team will contact you soon!`,
      }
    }

    // Tier 1: Check for submissions from same IP in last 1 minute
    const oneMinuteAgo = new Date(Date.now() - 60 * 1000).toISOString()
    const { data: recentIP } = await supabase
      .from('rate_limit_log')
      .select('id, created_at')
      .eq('client_ip', clientIP)
      .gte('created_at', oneMinuteAgo)
      .limit(1)

    if (recentIP && recentIP.length > 0) {
      return {
        success: false,
        message: 'Please wait a moment before submitting another enquiry.',
      }
    }

    // Tier 2: Check for more than 30 submissions from same IP in last hour
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString()
    const { count: hourlyCount } = await supabase
      .from('rate_limit_log')
      .select('id', { count: 'exact', head: true })
      .eq('client_ip', clientIP)
      .gte('created_at', oneHourAgo)

    if (hourlyCount && hourlyCount >= 30) {
      return {
        success: false,
        message: 'Too many submissions. Please try again later.',
      }
    }

    // Tier 3: Check for more than 360 submissions from same IP in last 24 hours
    const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
    const { count: dailyCount } = await supabase
      .from('rate_limit_log')
      .select('id', { count: 'exact', head: true })
      .eq('client_ip', clientIP)
      .gte('created_at', oneDayAgo)

    if (dailyCount && dailyCount >= 360) {
      return {
        success: false,
        message: 'Daily submission limit reached. Please try again tomorrow.',
      }
    }

    // 4. Insert into Supabase leads table
    const { error: leadInsertError } = await supabase
      .from('leads')
      .insert([
        {
          first_name: validatedData.firstName,
          last_name: validatedData.lastName,
          email: validatedData.email || null,
          phone: validatedData.phone || null,
          message: validatedData.message || null,
          age: validAge,
          gender: validGender,
          contact_method: validatedData.contactMethod,
          country: country,
          persona: persona,
        },
      ])
      .select('id')

    if (leadInsertError) {
      console.error('Supabase leads insert error:', leadInsertError)
      return {
        success: false,
        message: 'Failed to submit enquiry. Please try again.',
      }
    }

    // 5. Log successful submission to rate_limit_log
    const { error: rateLimitError } = await supabase
      .from('rate_limit_log')
      .insert([
        {
          client_ip: clientIP,
          country: country,
          fingerprint: fingerprint,
        },
      ])

    if (rateLimitError) {
      console.error('Supabase rate_limit_log insert error:', rateLimitError)
    }

    // 6. Send Discord notification
    const discordWebhookUrl = process.env.DISCORD_WEBHOOK_URL
    if (discordWebhookUrl) {
      // Helper: Sanitize phone number for links (remove spaces/dashes)
      const rawPhone = validatedData.phone || ''
      const cleanPhone = rawPhone.replace(/\D/g, '')
      const waLink = `https://wa.me/91${cleanPhone}?text=${encodeURIComponent(`Hello ${validatedData.firstName}, we received your inquiry at Navansh Finserv.`)}`
      const safeMailAddress = (validatedData.email || '').replace(
        /[()\s<>]/g,
        ''
      )
      const mailLink = `mailto:${safeMailAddress}?subject=${encodeURIComponent('Regarding your inquiry at Navansh Finserv')}`

      // Helper: Build the "Quick Actions" string based on user selection
      const actionLinks = []
      const methods = validatedData.contactMethod || []

      if (methods.includes('whatsapp') && cleanPhone) {
        actionLinks.push(`[**📱 Chat on WhatsApp**](${waLink})`)
      }
      if (methods.includes('call') && cleanPhone) {
        // Note: 'tel:' links support varies by device, but is standard
        actionLinks.push(`[**📞 Call Now**](tel:${cleanPhone})`)
      }
      if (methods.includes('mail') && validatedData.email) {
        actionLinks.push(`[**✉️ Send Email**](${mailLink})`)
      }

      // Fallback if no specific preference or data missing
      if (actionLinks.length === 0) {
        if (cleanPhone) actionLinks.push(`[Chat on WhatsApp](${waLink})`)
        if (validatedData.email) actionLinks.push(`[Send Email](${mailLink})`)
      }

      const safeFirstName = escapeDiscordMarkdown(validatedData.firstName)
      const safeLastName = escapeDiscordMarkdown(validatedData.lastName)
      const safeMessage = validatedData.message
        ? escapeDiscordMarkdown(validatedData.message)
        : null
      const safePersona = persona ? escapeDiscordMarkdown(persona) : null

      const payload = {
        allowed_mentions: { parse: [] },
        embeds: [
          {
            title: 'New Lead Enquiry',
            color: Math.floor(Math.random() * 16777215), // Random color (0x000000 to 0xFFFFFF)
            fields: [
              {
                name: '👤 Name',
                value: `**${safeFirstName} ${safeLastName}**`,
                inline: true,
              },
              {
                name: '🎂 Age',
                value: validAge !== null ? `${validAge} years` : 'N/A',
                inline: true,
              },
              {
                name: '⚧ Gender',
                value: validGender
                  ? validGender
                      .split('-')
                      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
                      .join(' ')
                  : 'N/A',
                inline: true,
              },
              {
                name: '📞 Phone',
                value: validatedData.phone
                  ? `[${validatedData.phone}](tel:${cleanPhone})`
                  : 'N/A',
                inline: true,
              },
              {
                name: '📧 Email',
                value: validatedData.email
                  ? `[${escapeDiscordMarkdown(validatedData.email)}](${mailLink})`
                  : 'N/A',
                inline: true,
              },
              {
                name: '🌍 Location',
                value: country
                  ? `${getCountryFlag(country)} ${country}`
                  : 'Unknown',
                inline: true,
              },
              {
                name: '💬 Message',
                value: safeMessage
                  ? `>>> ${safeMessage}`
                  : '_No message provided_',
                inline: false,
              },
              {
                name: 'Preferences',
                value:
                  methods
                    .map((m) => {
                      if (m === 'whatsapp') return '✅ WhatsApp'
                      if (m === 'call') return '✅ Call'
                      if (m === 'mail') return '✅ Email'
                      return m
                    })
                    .join('\n') || 'None selected',
                inline: false,
              },
              {
                name: '🧬 Persona',
                value: safePersona
                  ? `**${safePersona.split(',').join('** → **')}**`
                  : '_Unknown visitor_',
                inline: false,
              },
              {
                name: '⚡ Quick Actions',
                value: actionLinks.join(' • ') || 'No actions available',
                inline: false,
              },
            ],
            timestamp: new Date().toISOString(),
            footer: {
              text: 'Navansh Finserv • Lead Bot',
            },
          },
        ],
      }

      // Send to Discord safely and parse the response for potential fallback
      try {
        const response = await fetch(discordWebhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(5000),
        })

        if (!response.ok) {
          throw new Error(`HTTP error! status: ${response.status}`)
        }
      } catch (discordError) {
        console.error(
          'CRITICAL ALERT: Discord webhook failed. Lead saved to database but sales was not notified!',
          {
            firstName: validatedData.firstName,
            timestamp: new Date().toISOString(),
            hasEmail: !!validatedData.email,
            hasPhone: !!validatedData.phone,
            error: discordError,
          }
        )
        // TODO: Implement a secondary fallback (Email via AWS SES or Resend)
        // The lead is already saved to DB, so fallback can query by timestamp/name
      }
    }

    return {
      success: true,
      message:
        'Thank you for your enquiry! We will get back to you within 24 hours.',
    }
  } catch (error) {
    if (error instanceof z.ZodError) {
      const fieldErrors: Record<string, string[]> = {}
      error.issues.forEach((err) => {
        const path = err.path[0] as string
        if (!fieldErrors[path]) {
          fieldErrors[path] = []
        }
        fieldErrors[path].push(err.message)
      })

      return {
        success: false,
        message: 'Please fix the errors in the above fields',
        errors: fieldErrors as FormState['errors'],
      }
    }

    console.error('Unexpected error:', error)
    return {
      success: false,
      message: 'An unexpected error occurred. Please try again.',
    }
  }
}
