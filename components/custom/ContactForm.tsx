'use client'

import { submitEnquiry } from '@/app/enquire/actions'
import {
  isValidServiceTopic,
  SERVICE_TOPICS,
  type ServiceTopicValue,
} from '@/lib/enquire-constants'
import { cn } from '@/lib/utils'
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Loader2,
  Mail,
  MessageCircle,
  Phone,
  ShieldCheck,
  X,
} from 'lucide-react'
import Link from 'next/link'
import { startTransition, useActionState, useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import Whatsapp from '../icons/Whatsapp'
import { Button } from '../ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu'

type ContactMethod = 'whatsapp' | 'call' | 'mail'

type FormValues = {
  fullName: string
  serviceTopic: ServiceTopicValue | ''
  contactMethod: ContactMethod[]
  phone: string
  email: string
  message: string
  consent: boolean
}

const CONTACT_OPTIONS: {
  value: ContactMethod
  label: string
  icon: React.ComponentType<{ className?: string }>
}[] = [
  { value: 'whatsapp', label: 'WhatsApp', icon: MessageCircle },
  { value: 'call', label: 'Phone Call', icon: Phone },
  { value: 'mail', label: 'Email', icon: Mail },
]

const MESSAGE_MAX_LENGTH = 500

interface ContactFormProps {
  externalMessage?: string
  initialService?: string
}

export function ContactForm({
  externalMessage,
  initialService,
}: ContactFormProps) {
  const [actionState, formAction, isPending] = useActionState(
    submitEnquiry,
    null
  )
  const [submittedRef, setSubmittedRef] = useState<string | null>(null)
  const [showSuccessCard, setShowSuccessCard] = useState(false)

  const defaultTopic: ServiceTopicValue | '' = isValidServiceTopic(
    initialService
  )
    ? initialService
    : ''

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors },
    reset,
  } = useForm<FormValues>({
    defaultValues: {
      fullName: '',
      serviceTopic: defaultTopic,
      contactMethod: ['whatsapp'],
      phone: '',
      email: '',
      message: '',
      consent: false,
    },
  })

  // Keep topic synced if URL query param changes
  useEffect(() => {
    if (isValidServiceTopic(initialService)) {
      setValue('serviceTopic', initialService)
    }
  }, [initialService, setValue])

  // Auto-inject external message (from calculator consult buttons)
  useEffect(() => {
    if (externalMessage) {
      setValue('message', externalMessage.slice(0, MESSAGE_MAX_LENGTH), {
        shouldValidate: true,
      })
    }
  }, [externalMessage, setValue])

  const contactMethod = watch('contactMethod') || []
  const serviceTopic = watch('serviceTopic') || ''
  const messageValue = watch('message') || ''
  const needsPhone =
    contactMethod.includes('whatsapp') || contactMethod.includes('call')
  const needsEmail = contactMethod.includes('mail')

  // React to server action state changes
  useEffect(() => {
    if (!actionState) return
    if (actionState.success) {
      setSubmittedRef(actionState.referenceId ?? null)
      setShowSuccessCard(true)
      reset({
        fullName: '',
        serviceTopic: defaultTopic,
        contactMethod: ['whatsapp'],
        phone: '',
        email: '',
        message: '',
        consent: false,
      })
    }
  }, [actionState, reset, defaultTopic])

  const resetToNewEnquiry = () => {
    setShowSuccessCard(false)
    setSubmittedRef(null)
  }

  const businessPhone = process.env.NEXT_PUBLIC_PHONE_NUMBER || ''
  const whatsappDirectLink = businessPhone
    ? `https://wa.me/${businessPhone.replace(/\D/g, '')}?text=${encodeURIComponent(
        submittedRef
          ? `Hello Navansh Finserv, I just submitted enquiry #${submittedRef}.`
          : 'Hello Navansh Finserv, I would like to discuss my enquiry.'
      )}`
    : null

  if (showSuccessCard) {
    return (
      <div
        id="contact-form"
        className="border-border bg-card mx-auto w-full max-w-2xl rounded-2xl border p-8 text-center shadow-sm sm:p-10"
      >
        <div className="mb-5 flex justify-center">
          <div className="bg-primary/10 rounded-full p-4">
            <CheckCircle2 className="text-primary h-12 w-12" />
          </div>
        </div>
        <h2 className="text-foreground mb-2 text-2xl font-bold tracking-tight">
          Enquiry Received
        </h2>
        <p className="text-muted-foreground mx-auto mb-6 max-w-md text-sm leading-relaxed sm:text-base">
          Thank you for reaching out to Navansh Finserv. Our advisory team will
          review your enquiry and respond within{' '}
          <span className="text-foreground font-medium">24 business hours</span>
          .
        </p>

        {submittedRef && (
          <div className="bg-muted/60 border-border mx-auto mb-6 inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-sm">
            <span className="text-muted-foreground">Reference ID:</span>
            <span className="text-foreground font-mono font-semibold">
              #{submittedRef}
            </span>
          </div>
        )}

        <div className="flex flex-col items-center justify-center gap-3 sm:flex-row">
          {whatsappDirectLink && (
            <Button asChild size="lg" className="w-full sm:w-auto">
              <Link
                href={whatsappDirectLink}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Whatsapp className="h-4 w-4" />
                Message us on WhatsApp
              </Link>
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="lg"
            onClick={resetToNewEnquiry}
            className="w-full sm:w-auto"
          >
            Submit Another Enquiry
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div
      id="contact-form"
      className="border-border bg-card mx-auto mb-10 w-full max-w-2xl rounded-2xl border p-6 shadow-sm sm:p-8"
    >
      <div className="mb-6">
        <h1 className="text-foreground text-2xl font-bold tracking-tight md:text-3xl">
          Request a Consultation
        </h1>
        <p className="text-muted-foreground mt-1.5 text-sm">
          Share a few details and an advisor will reach out personally.
        </p>
      </div>

      <form
        noValidate
        action={formAction}
        onSubmit={(e) => {
          const form = e.currentTarget
          handleSubmit(() => {
            startTransition(() => formAction(new FormData(form)))
          })(e)
        }}
        className="space-y-5"
      >
        {/* Honeypot field for automated bots */}
        <div
          className="pointer-events-none absolute -left-[9999px] opacity-0"
          aria-hidden="true"
        >
          <label htmlFor="website">Website</label>
          <input
            id="website"
            name="website"
            type="text"
            tabIndex={-1}
            autoComplete="off"
          />
        </div>

        {/* Full Name */}
        <div>
          <label
            htmlFor="fullName"
            className="text-foreground mb-1.5 block text-sm font-medium"
          >
            Full Name <span className="text-destructive">*</span>
          </label>
          <input
            id="fullName"
            type="text"
            disabled={isPending}
            autoComplete="name"
            maxLength={80}
            {...register('fullName', {
              required: 'Please enter your full name',
              minLength: {
                value: 2,
                message: 'Name must be at least 2 characters',
              },
              maxLength: {
                value: 80,
                message: 'Name must be 80 characters or fewer',
              },
            })}
            className="border-border bg-input text-foreground placeholder:text-muted-foreground focus:border-primary focus:ring-primary/20 w-full rounded-lg border px-4 py-2.5 text-sm transition-colors focus:ring-2 focus:outline-none disabled:opacity-60"
            placeholder="e.g. Rajesh Sharma"
          />
          {errors.fullName && (
            <p className="text-destructive mt-1.5 text-xs">
              {errors.fullName.message}
            </p>
          )}
          {!errors.fullName && actionState?.errors?.fullName && (
            <p className="text-destructive mt-1.5 text-xs">
              {actionState.errors.fullName[0]}
            </p>
          )}
        </div>

        {/* Service / Enquiry Topic */}
        <div>
          <label
            htmlFor="serviceTopicTrigger"
            className="text-foreground mb-1.5 block text-sm font-medium"
          >
            What can we help you with?{' '}
            <span className="text-destructive">*</span>
          </label>
          <input
            type="hidden"
            {...register('serviceTopic', {
              required: 'Please select a topic',
            })}
          />
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <button
                id="serviceTopicTrigger"
                type="button"
                disabled={isPending}
                className="border-border bg-input text-foreground focus:border-primary focus:ring-primary/20 flex w-full items-center justify-between rounded-lg border px-4 py-2.5 text-left text-sm transition-colors focus:ring-2 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
              >
                <span
                  className={cn(
                    serviceTopic ? 'text-foreground' : 'text-muted-foreground'
                  )}
                >
                  {serviceTopic
                    ? SERVICE_TOPICS.find((t) => t.value === serviceTopic)
                        ?.label
                    : 'Select a topic'}
                </span>
                <ChevronDown className="text-muted-foreground h-4 w-4 shrink-0" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              className="bg-popover border-border min-w-[var(--radix-dropdown-menu-trigger-width)] border shadow-lg"
            >
              {SERVICE_TOPICS.map((topic) => (
                <DropdownMenuItem
                  key={topic.value}
                  onSelect={() =>
                    setValue('serviceTopic', topic.value, {
                      shouldValidate: true,
                    })
                  }
                  className={cn(
                    'flex cursor-pointer items-center justify-between text-sm',
                    serviceTopic === topic.value && 'text-primary font-medium'
                  )}
                >
                  <span>{topic.label}</span>
                  {serviceTopic === topic.value && (
                    <Check className="h-3.5 w-3.5" />
                  )}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          {errors.serviceTopic && (
            <p className="text-destructive mt-1.5 text-xs">
              {errors.serviceTopic.message}
            </p>
          )}
          {!errors.serviceTopic && actionState?.errors?.serviceTopic && (
            <p className="text-destructive mt-1.5 text-xs">
              {actionState.errors.serviceTopic[0]}
            </p>
          )}
        </div>

        {/* Preferred Contact Method (drives dynamic fields below) */}
        <fieldset>
          <legend className="text-foreground mb-2 block text-sm font-medium">
            How should we reach you? <span className="text-destructive">*</span>
          </legend>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {CONTACT_OPTIONS.map(({ value, label, icon: Icon }) => {
              const checked = contactMethod.includes(value)
              return (
                <label
                  key={value}
                  className={cn(
                    'flex cursor-pointer items-center gap-2.5 rounded-lg border px-3.5 py-2.5 text-sm font-medium transition-colors',
                    checked
                      ? 'border-primary bg-primary/10 text-foreground'
                      : 'border-border bg-input text-muted-foreground hover:border-primary/60 hover:text-foreground',
                    isPending && 'cursor-not-allowed opacity-60'
                  )}
                >
                  <input
                    type="checkbox"
                    disabled={isPending}
                    value={value}
                    {...register('contactMethod', {
                      validate: (val) =>
                        (val && val.length > 0) ||
                        'Please select at least one contact method',
                    })}
                    className="peer sr-only"
                  />
                  <span
                    className={cn(
                      'flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-offset-2',
                      checked
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-muted-foreground/50 bg-transparent'
                    )}
                    aria-hidden="true"
                  >
                    {checked && <Check className="h-3 w-3 stroke-[3]" />}
                  </span>
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{label}</span>
                </label>
              )
            })}
          </div>
          {errors.contactMethod && (
            <p className="text-destructive mt-1.5 text-xs">
              {errors.contactMethod.message}
            </p>
          )}
          {!errors.contactMethod && actionState?.errors?.contactMethod && (
            <p className="text-destructive mt-1.5 text-xs">
              {actionState.errors.contactMethod[0]}
            </p>
          )}
        </fieldset>

        {/* Dynamic Contact Inputs */}
        {!needsPhone && !needsEmail ? (
          <p className="border-border bg-muted/40 text-muted-foreground rounded-lg border border-dashed px-4 py-3 text-xs">
            Select at least one option above so we know where to reach you.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {needsPhone && (
              <div className={cn(!needsEmail && 'sm:col-span-2')}>
                <label
                  htmlFor="phone"
                  className="text-foreground mb-1.5 block text-sm font-medium"
                >
                  Mobile Number <span className="text-destructive">*</span>
                </label>
                <div className="border-border bg-input focus-within:border-primary focus-within:ring-primary/20 flex overflow-hidden rounded-lg border transition-colors focus-within:ring-2">
                  <span className="border-border bg-muted/50 text-muted-foreground flex items-center border-r px-3 text-sm font-medium select-none">
                    +91
                  </span>
                  <input
                    id="phone"
                    type="tel"
                    inputMode="numeric"
                    disabled={isPending}
                    autoComplete="tel-national"
                    maxLength={10}
                    {...register('phone', {
                      required: needsPhone
                        ? 'Please enter your 10-digit mobile number'
                        : false,
                      pattern: {
                        value: /^\d{10}$/,
                        message: 'Enter a valid 10-digit mobile number',
                      },
                    })}
                    className="text-foreground placeholder:text-muted-foreground w-full bg-transparent px-3.5 py-2.5 text-sm focus:outline-none disabled:opacity-60"
                    placeholder="9876543210"
                  />
                </div>
                {errors.phone && (
                  <p className="text-destructive mt-1.5 text-xs">
                    {errors.phone.message}
                  </p>
                )}
                {!errors.phone && actionState?.errors?.phone && (
                  <p className="text-destructive mt-1.5 text-xs">
                    {actionState.errors.phone[0]}
                  </p>
                )}
              </div>
            )}

            {needsEmail && (
              <div className={cn(!needsPhone && 'sm:col-span-2')}>
                <label
                  htmlFor="email"
                  className="text-foreground mb-1.5 block text-sm font-medium"
                >
                  Email Address <span className="text-destructive">*</span>
                </label>
                <div className="relative">
                  <Mail className="text-muted-foreground pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2" />
                  <input
                    id="email"
                    type="email"
                    disabled={isPending}
                    autoComplete="email"
                    {...register('email', {
                      required: needsEmail
                        ? 'Please enter your email address'
                        : false,
                      pattern: {
                        value: /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i,
                        message: 'Enter a valid email address',
                      },
                    })}
                    className="border-border bg-input text-foreground placeholder:text-muted-foreground focus:border-primary focus:ring-primary/20 w-full rounded-lg border py-2.5 pr-4 pl-10 text-sm transition-colors focus:ring-2 focus:outline-none disabled:opacity-60"
                    placeholder="name@example.com"
                  />
                </div>
                {errors.email && (
                  <p className="text-destructive mt-1.5 text-xs">
                    {errors.email.message}
                  </p>
                )}
                {!errors.email && actionState?.errors?.email && (
                  <p className="text-destructive mt-1.5 text-xs">
                    {actionState.errors.email[0]}
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {/* Message (Optional) */}
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <label
              htmlFor="message"
              className="text-foreground text-sm font-medium"
            >
              Message{' '}
              <span className="text-muted-foreground text-xs font-normal">
                (Optional)
              </span>
            </label>
            <span className="text-muted-foreground text-xs tabular-nums">
              {messageValue.length} / {MESSAGE_MAX_LENGTH}
            </span>
          </div>
          <div className="relative">
            <textarea
              id="message"
              rows={4}
              maxLength={MESSAGE_MAX_LENGTH}
              disabled={isPending}
              {...register('message', {
                maxLength: {
                  value: MESSAGE_MAX_LENGTH,
                  message: `Message must be ${MESSAGE_MAX_LENGTH} characters or fewer`,
                },
              })}
              className="border-border bg-input text-foreground placeholder:text-muted-foreground focus:border-primary focus:ring-primary/20 w-full resize-none rounded-lg border py-2.5 pr-10 pl-4 text-sm transition-colors focus:ring-2 focus:outline-none disabled:opacity-60"
              placeholder="Briefly share your goal or question (e.g. starting a ₹10,000/month SIP or reviewing family health cover)."
            />
            {messageValue && (
              <button
                type="button"
                disabled={isPending}
                onClick={() =>
                  setValue('message', '', { shouldValidate: true })
                }
                className="text-muted-foreground hover:bg-muted hover:text-foreground focus:ring-primary/20 absolute top-2.5 right-2.5 rounded-full p-1 transition-colors focus:ring-2 focus:outline-none"
                aria-label="Clear message"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
          {errors.message && (
            <p className="text-destructive mt-1.5 text-xs">
              {errors.message.message}
            </p>
          )}
          {!errors.message && actionState?.errors?.message && (
            <p className="text-destructive mt-1.5 text-xs">
              {actionState.errors.message[0]}
            </p>
          )}
        </div>

        {/* DPDP Act 2023 Consent Checkbox */}
        <div>
          <label className="flex cursor-pointer items-start gap-2.5 text-xs leading-relaxed">
            <input
              type="checkbox"
              disabled={isPending}
              {...register('consent', {
                required:
                  'Please accept the privacy notice to submit your enquiry',
              })}
              className="border-border accent-primary focus:ring-primary/30 mt-0.5 h-4 w-4 shrink-0 rounded focus:ring-2"
            />
            <span className="text-muted-foreground">
              I agree to Navansh Finserv collecting and using these details
              solely to respond to this enquiry, in line with the{' '}
              <Link
                href="/privacy"
                className="text-primary font-medium underline-offset-2 hover:underline"
              >
                Privacy Policy
              </Link>{' '}
              and{' '}
              <Link
                href="/terms"
                className="text-primary font-medium underline-offset-2 hover:underline"
              >
                Terms of Service
              </Link>
              . <span className="text-destructive">*</span>
            </span>
          </label>
          {errors.consent && (
            <p className="text-destructive mt-1.5 text-xs">
              {errors.consent.message}
            </p>
          )}
          {!errors.consent && actionState?.errors?.consent && (
            <p className="text-destructive mt-1.5 text-xs">
              {actionState.errors.consent[0]}
            </p>
          )}
        </div>

        {/* Server Error Banner */}
        {actionState && !actionState.success && (
          <div
            role="alert"
            className="border-destructive/30 bg-destructive/10 text-destructive rounded-lg border px-4 py-3 text-sm"
          >
            {actionState.message}
          </div>
        )}

        {/* Submit Button */}
        <Button
          type="submit"
          size="lg"
          disabled={isPending}
          className="h-11 w-full text-sm font-semibold disabled:opacity-75"
        >
          {isPending ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Submitting...
            </>
          ) : (
            'Request Callback'
          )}
        </Button>

        {/* Trust & SLA reassurance */}
        <p className="text-muted-foreground flex items-center justify-center gap-1.5 text-center text-xs">
          <ShieldCheck className="text-primary h-3.5 w-3.5 shrink-0" />
          <span>
            Free initial consultation &bull; No spam &bull; Response within 24
            business hours
          </span>
        </p>
      </form>
    </div>
  )
}
