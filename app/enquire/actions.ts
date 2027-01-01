'use server'

import {
  PRIVACY_POLICY_VERSION,
  SERVICE_TOPIC_LABELS,
  SERVICE_TOPIC_VALUES,
  type ServiceTopicValue,
} from '@/lib/enquire-constants'
import { createServiceClient } from '@/lib/supabase/server'
import { cookies, headers } from 'next/headers'
import { isIP } from 'node:net'
import { z } from 'zod'

type NotificationChannelStatus = 'sent' | 'failed' | 'skipped'

interface NotificationStatusMap {
  discord: NotificationChannelStatus
  telegram: NotificationChannelStatus
}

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
    const headersList = await headers()
    const country = headersList.get('x-vercel-ip-country')

    if (country && /^[A-Z]{2}$/i.test(country.trim())) {
      return country.trim().toUpperCase()
    }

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
          next: { revalidate: 3600 },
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

    return null
  } catch (error) {
    console.error('Geolocation error:', error)
    return null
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

// Helper: Escape HTML special characters for Telegram HTML parse mode
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

// Helper: Sanitize text input to prevent HTML/XSS injection
function sanitizeText(text: string): string {
  return text
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

// Helper: Normalize 10-digit Indian phone numbers to E.164 (+91XXXXXXXXXX)
function normalizeIndianPhone(rawPhone: string): string {
  const digits = rawPhone.replace(/\D/g, '')
  if (digits.length === 10) {
    return `+91${digits}`
  }
  if (digits.length === 12 && digits.startsWith('91')) {
    return `+${digits}`
  }
  return digits
}

// Helper: Create a simple non-cryptographic hash for rate-limit analytics
function createFingerprint(fullName: string): string {
  const normalized = fullName.toLowerCase().trim().replace(/\s+/g, '-')
  let hash = 0
  for (let i = 0; i < normalized.length; i++) {
    const char = normalized.charCodeAt(i)
    hash = (hash << 5) - hash + char
    hash = hash & hash
  }
  return hash.toString(36)
}

function escapeIlikePattern(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&')
}

// Zod schema with conditional validation and DPDP consent
const enquirySchema = z
  .object({
    fullName: z
      .string()
      .transform(sanitizeText)
      .pipe(
        z
          .string()
          .min(2, 'Please enter your full name')
          .max(80, 'Name must be 80 characters or fewer')
          .regex(
            /^[\p{L}\s.'-]+$/u,
            'Name can only contain letters, spaces, periods, hyphens, and apostrophes'
          )
          .refine(
            (val) => (val.match(/\p{L}/gu) || []).length >= 2,
            'Please enter at least 2 letters'
          )
          .refine((val) => !/(.)\1{3,}/u.test(val), 'Please enter a valid name')
      ),

    serviceTopic: z.enum(SERVICE_TOPIC_VALUES, {
      message: 'Please select a topic',
    }),

    phone: z
      .string()
      .transform((val) => val.replace(/\D/g, ''))
      .transform((digits) =>
        digits.length === 12 && digits.startsWith('91')
          ? digits.slice(2)
          : digits
      )
      .pipe(
        z
          .string()
          .regex(/^\d{10}$/, 'Please enter a valid 10-digit mobile number')
          .or(z.literal(''))
      )
      .optional(),

    email: z
      .string()
      .trim()
      .email('Please enter a valid email address')
      .optional()
      .or(z.literal('')),

    message: z
      .string()
      .transform(sanitizeText)
      .pipe(
        z
          .string()
          .max(500, 'Message must be 500 characters or fewer')
          .or(z.literal(''))
      )
      .optional(),

    contactMethod: z
      .array(z.enum(['whatsapp', 'call', 'mail']))
      .min(1, 'Please select at least one contact method'),

    consent: z.literal('on', {
      message: 'Please accept the privacy notice to submit your enquiry',
    }),
  })
  .refine(
    (data) => {
      if (data.contactMethod.includes('mail')) {
        return Boolean(data.email && data.email.length > 0)
      }
      return true
    },
    {
      message: 'Email is required when Email is selected',
      path: ['email'],
    }
  )
  .refine(
    (data) => {
      if (
        data.contactMethod.includes('whatsapp') ||
        data.contactMethod.includes('call')
      ) {
        return Boolean(data.phone && data.phone.length > 0)
      }
      return true
    },
    {
      message: 'Mobile number is required for WhatsApp or Phone Call',
      path: ['phone'],
    }
  )

export type FormState = {
  success: boolean
  message: string
  referenceId?: string
  errors?: {
    fullName?: string[]
    serviceTopic?: string[]
    email?: string[]
    phone?: string[]
    message?: string[]
    contactMethod?: string[]
    consent?: string[]
  }
}

interface LeadNotificationPayload {
  fullName: string
  serviceTopic: ServiceTopicValue
  phoneDisplay: string | null
  phoneDigits: string | null
  email: string | null
  message: string | null
  contactMethod: ('whatsapp' | 'call' | 'mail')[]
  country: string | null
  persona: string | null
  consentVersion: string
  referenceId: string | null
}

function buildQuickActionLinks(data: LeadNotificationPayload) {
  const digits = data.phoneDigits
  const firstWord = data.fullName.split(' ')[0] || data.fullName
  const waLink = digits
    ? `https://wa.me/91${digits}?text=${encodeURIComponent(`Hello ${firstWord}, thank you for contacting Navansh Finserv regarding ${SERVICE_TOPIC_LABELS[data.serviceTopic]}.`)}`
    : null
  const safeMail = data.email ? data.email.replace(/[()\s<>]/g, '') : null
  const mailLink = safeMail
    ? `mailto:${safeMail}?subject=${encodeURIComponent(`Regarding your ${SERVICE_TOPIC_LABELS[data.serviceTopic]} enquiry at Navansh Finserv`)}`
    : null
  const telLink = digits ? `tel:+91${digits}` : null

  return { waLink, mailLink, telLink }
}

async function sendDiscordNotification(
  data: LeadNotificationPayload
): Promise<NotificationChannelStatus> {
  const discordWebhookUrl = process.env.DISCORD_WEBHOOK_URL
  if (!discordWebhookUrl) return 'skipped'

  const { waLink, mailLink, telLink } = buildQuickActionLinks(data)
  const actionLinks: string[] = []
  if (data.contactMethod.includes('whatsapp') && waLink) {
    actionLinks.push(`[**Chat on WhatsApp**](${waLink})`)
  }
  if (data.contactMethod.includes('call') && telLink) {
    actionLinks.push(`[**Call Now**](${telLink})`)
  }
  if (data.contactMethod.includes('mail') && mailLink) {
    actionLinks.push(`[**Send Email**](${mailLink})`)
  }
  if (actionLinks.length === 0) {
    if (waLink) actionLinks.push(`[Chat on WhatsApp](${waLink})`)
    if (mailLink) actionLinks.push(`[Send Email](${mailLink})`)
  }

  const methodLabels = data.contactMethod.map((m) => {
    if (m === 'whatsapp') return 'WhatsApp'
    if (m === 'call') return 'Phone Call'
    return 'Email'
  })

  const safeName = escapeDiscordMarkdown(data.fullName)
  const safeMessage = data.message ? escapeDiscordMarkdown(data.message) : null
  const safePersona = data.persona ? escapeDiscordMarkdown(data.persona) : null
  const topicLabel = SERVICE_TOPIC_LABELS[data.serviceTopic]

  const payload = {
    allowed_mentions: { parse: [] },
    embeds: [
      {
        title: `New Enquiry — ${topicLabel}`,
        color: 0x1f6f43,
        fields: [
          {
            name: 'Name',
            value: `**${safeName}**`,
            inline: true,
          },
          {
            name: 'Topic',
            value: topicLabel,
            inline: true,
          },
          {
            name: 'Location',
            value: data.country
              ? `${getCountryFlag(data.country)} ${data.country}`
              : 'Unknown',
            inline: true,
          },
          {
            name: 'Mobile',
            value:
              data.phoneDisplay && telLink
                ? `[${data.phoneDisplay}](${telLink})`
                : 'N/A',
            inline: true,
          },
          {
            name: 'Email',
            value:
              data.email && mailLink
                ? `[${escapeDiscordMarkdown(data.email)}](${mailLink})`
                : 'N/A',
            inline: true,
          },
          {
            name: 'Preferred Contact',
            value: methodLabels.join(', '),
            inline: true,
          },
          {
            name: 'Message',
            value: safeMessage
              ? `>>> ${safeMessage}`
              : '_No additional message_',
            inline: false,
          },
          {
            name: 'Persona / Journey',
            value: safePersona
              ? safePersona.split(',').join(' → ')
              : '_Direct visitor_',
            inline: false,
          },
          {
            name: 'Quick Actions',
            value: actionLinks.join(' • ') || 'No actions available',
            inline: false,
          },
        ],
        timestamp: new Date().toISOString(),
        footer: {
          text: `Navansh Finserv • Consent v${data.consentVersion}${data.referenceId ? ` • Ref ${data.referenceId}` : ''}`,
        },
      },
    ],
  }

  try {
    const response = await fetch(discordWebhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5000),
    })
    if (!response.ok) {
      throw new Error(`HTTP error ${response.status}`)
    }
    return 'sent'
  } catch (error) {
    console.error('Discord webhook failed:', {
      referenceId: data.referenceId,
      error,
    })
    return 'failed'
  }
}

async function sendTelegramNotification(
  data: LeadNotificationPayload
): Promise<NotificationChannelStatus> {
  const botToken = process.env.TELEGRAM_BOT_TOKEN
  const chatId = process.env.TELEGRAM_CHAT_ID
  if (!botToken || !chatId) return 'skipped'

  const { waLink, mailLink, telLink } = buildQuickActionLinks(data)
  const topicLabel = SERVICE_TOPIC_LABELS[data.serviceTopic]
  const methodLabels = data.contactMethod.map((m) => {
    if (m === 'whatsapp') return 'WhatsApp'
    if (m === 'call') return 'Phone Call'
    return 'Email'
  })

  const lines: string[] = [
    `<b>New Enquiry — ${escapeHtml(topicLabel)}</b>`,
    '',
    `<b>Name:</b> ${escapeHtml(data.fullName)}`,
    `<b>Topic:</b> ${escapeHtml(topicLabel)}`,
    `<b>Location:</b> ${data.country ? `${getCountryFlag(data.country)} ${escapeHtml(data.country)}` : 'Unknown'}`,
    `<b>Mobile:</b> ${data.phoneDisplay ? escapeHtml(data.phoneDisplay) : 'N/A'}`,
    `<b>Email:</b> ${data.email ? escapeHtml(data.email) : 'N/A'}`,
    `<b>Contact via:</b> ${escapeHtml(methodLabels.join(', '))}`,
  ]

  if (data.message) {
    lines.push('', `<b>Message:</b>\n${escapeHtml(data.message)}`)
  }
  if (data.persona) {
    lines.push(
      '',
      `<b>Persona:</b> ${escapeHtml(data.persona.split(',').join(' → '))}`
    )
  }

  const actions: string[] = []
  if (waLink && data.contactMethod.includes('whatsapp')) {
    actions.push(`<a href="${escapeHtml(waLink)}">Chat on WhatsApp</a>`)
  }
  if (telLink && data.contactMethod.includes('call')) {
    actions.push(`<a href="${escapeHtml(telLink)}">Call Now</a>`)
  }
  if (mailLink && data.contactMethod.includes('mail')) {
    actions.push(`<a href="${escapeHtml(mailLink)}">Send Email</a>`)
  }
  if (actions.length > 0) {
    lines.push('', actions.join(' | '))
  }

  lines.push(
    '',
    `<i>Consent v${escapeHtml(data.consentVersion)}${data.referenceId ? ` • Ref ${escapeHtml(data.referenceId)}` : ''}</i>`
  )

  try {
    const response = await fetch(
      `https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendMessage`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text: lines.join('\n'),
          parse_mode: 'HTML',
          disable_web_page_preview: true,
        }),
        signal: AbortSignal.timeout(5000),
      }
    )
    if (!response.ok) {
      throw new Error(`HTTP error ${response.status}`)
    }
    return 'sent'
  } catch (error) {
    console.error('Telegram notification failed:', {
      referenceId: data.referenceId,
      error,
    })
    return 'failed'
  }
}

export async function submitEnquiry(
  _prevState: FormState | null,
  formData: FormData
): Promise<FormState> {
  try {
    // 0. Honeypot check — silently succeed if filled by automated bots
    const honeypot = (formData.get('website') as string) || ''
    if (honeypot.trim().length > 0) {
      return {
        success: true,
        message:
          'Thank you for your enquiry. Our team will get back to you within 24 business hours.',
      }
    }

    // 1. Parse raw FormData into typed object, then validate with Zod
    const rawData = {
      fullName: (formData.get('fullName') as string) || '',
      serviceTopic: (formData.get('serviceTopic') as string) || '',
      phone: (formData.get('phone') as string) || '',
      email: (formData.get('email') as string) || '',
      message: (formData.get('message') as string) || '',
      contactMethod: formData.getAll('contactMethod') as (
        'whatsapp' | 'call' | 'mail'
      )[],
      consent: (formData.get('consent') as string) || '',
    }

    const validatedData = enquirySchema.parse(rawData)
    const rawPhoneDigits = validatedData.phone || ''
    const normalizedPhone = rawPhoneDigits
      ? normalizeIndianPhone(rawPhoneDigits)
      : null
    const cleanEmail = validatedData.email
      ? validatedData.email.toLowerCase()
      : null

    // 2. Get client IP, country, and persona cookie
    const clientIP = await getClientIP()
    const country = await getCountryFromIP()
    const fingerprint = createFingerprint(validatedData.fullName)

    const cookieStore = await cookies()
    const persona = cookieStore.get('navansh_persona')?.value || null

    // 3. Duplicate check + multi-tier rate limiting via Supabase service role
    const supabase = createServiceClient()
    const fortyEightHoursAgo = new Date(
      Date.now() - 48 * 60 * 60 * 1000
    ).toISOString()

    // Check duplicates by full_name + matching contact (supports both E.164 and legacy 10-digit phones)
    let isDuplicate = false
    const safeNamePattern = escapeIlikePattern(validatedData.fullName)

    if (normalizedPhone && rawPhoneDigits) {
      const { data } = await supabase
        .from('leads')
        .select('id')
        .ilike('full_name', safeNamePattern)
        .in('phone', [normalizedPhone, rawPhoneDigits])
        .gte('created_at', fortyEightHoursAgo)
        .limit(1)
      if (data && data.length > 0) isDuplicate = true
    }

    if (!isDuplicate && cleanEmail) {
      const { data } = await supabase
        .from('leads')
        .select('id')
        .ilike('full_name', safeNamePattern)
        .ilike('email', escapeIlikePattern(cleanEmail))
        .gte('created_at', fortyEightHoursAgo)
        .limit(1)
      if (data && data.length > 0) isDuplicate = true
    }

    if (isDuplicate) {
      return {
        success: false,
        message:
          'We have already received a recent enquiry with these details. Our team will get back to you shortly.',
      }
    }

    // Tier 1: max 1 submission per IP in last 1 minute
    const oneMinuteAgo = new Date(Date.now() - 60 * 1000).toISOString()
    const { data: recentIP } = await supabase
      .from('rate_limit_log')
      .select('id')
      .eq('client_ip', clientIP)
      .gte('created_at', oneMinuteAgo)
      .limit(1)

    if (recentIP && recentIP.length > 0) {
      return {
        success: false,
        message: 'Please wait a minute before submitting another enquiry.',
      }
    }

    // Tier 2: max 30 submissions per IP in last hour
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

    // Tier 3: max 360 submissions per IP in last 24 hours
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

    // 4. Insert lead into Supabase
    const consentGivenAt = new Date().toISOString()
    const { data: insertedRows, error: leadInsertError } = await supabase
      .from('leads')
      .insert([
        {
          full_name: validatedData.fullName,
          email: cleanEmail,
          phone: normalizedPhone,
          message: validatedData.message || null,
          service_topic: validatedData.serviceTopic,
          contact_method: validatedData.contactMethod,
          country,
          persona,
          consent_given_at: consentGivenAt,
          consent_version: PRIVACY_POLICY_VERSION,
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

    const insertedId: string | null = insertedRows?.[0]?.id ?? null
    const referenceId = insertedId ? insertedId.slice(0, 8).toUpperCase() : null

    // 5. Log successful submission to rate_limit_log
    const { error: rateLimitError } = await supabase
      .from('rate_limit_log')
      .insert([
        {
          client_ip: clientIP,
          country,
          fingerprint,
        },
      ])

    if (rateLimitError) {
      console.error('Supabase rate_limit_log insert error:', rateLimitError)
    }

    // 6. Dispatch independent notifications (Discord + Telegram)
    const notificationPayload: LeadNotificationPayload = {
      fullName: validatedData.fullName,
      serviceTopic: validatedData.serviceTopic,
      phoneDisplay: normalizedPhone ? `+91 ${rawPhoneDigits}` : null,
      phoneDigits: rawPhoneDigits || null,
      email: cleanEmail,
      message: validatedData.message || null,
      contactMethod: validatedData.contactMethod,
      country,
      persona,
      consentVersion: PRIVACY_POLICY_VERSION,
      referenceId,
    }

    const [discordResult, telegramResult] = await Promise.allSettled([
      sendDiscordNotification(notificationPayload),
      sendTelegramNotification(notificationPayload),
    ])

    const notificationStatus: NotificationStatusMap = {
      discord:
        discordResult.status === 'fulfilled' ? discordResult.value : 'failed',
      telegram:
        telegramResult.status === 'fulfilled' ? telegramResult.value : 'failed',
    }

    if (
      notificationStatus.discord !== 'sent' &&
      notificationStatus.telegram !== 'sent'
    ) {
      console.error(
        'CRITICAL ALERT: No lead notification channel succeeded. Lead is saved in DB.',
        {
          referenceId,
          notificationStatus,
          timestamp: consentGivenAt,
        }
      )
    }

    // Persist delivery status (best-effort)
    if (insertedId) {
      const { error: statusUpdateError } = await supabase
        .from('leads')
        .update({ notification_status: notificationStatus })
        .eq('id', insertedId)

      if (statusUpdateError) {
        console.error(
          'Failed to update notification_status on lead:',
          statusUpdateError
        )
      }
    }

    return {
      success: true,
      referenceId: referenceId ?? undefined,
      message:
        'Thank you for your enquiry. Our team will review your details and reach out within 24 business hours.',
    }
  } catch (error) {
    if (error instanceof z.ZodError) {
      const fieldErrors: Record<string, string[]> = {}
      error.issues.forEach((err) => {
        const path = String(err.path[0] ?? '')
        if (!path) return
        if (!fieldErrors[path]) {
          fieldErrors[path] = []
        }
        fieldErrors[path].push(err.message)
      })

      return {
        success: false,
        message: 'Please review the highlighted fields and try again.',
        errors: fieldErrors as FormState['errors'],
      }
    }

    console.error('Unexpected enquiry error:', error)
    return {
      success: false,
      message: 'An unexpected error occurred. Please try again.',
    }
  }
}
