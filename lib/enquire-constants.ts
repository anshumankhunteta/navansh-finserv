export const PRIVACY_POLICY_VERSION = '2027-01-02'

export const SERVICE_TOPICS = [
  { value: 'mutual-funds', label: 'Mutual Funds & SIP' },
  { value: 'health-mediclaim', label: 'Health Insurance / Mediclaim' },
  { value: 'life-term-insurance', label: 'Life & Term Insurance' },
  { value: 'fd-bonds', label: 'Fixed Deposits & Bonds' },
  { value: 'general-insurance', label: 'General Insurance' },
  { value: 'general-planning', label: 'General Financial Planning' },
] as const

export type ServiceTopicValue = (typeof SERVICE_TOPICS)[number]['value']

export const SERVICE_TOPIC_VALUES = SERVICE_TOPICS.map((t) => t.value) as [
  ServiceTopicValue,
  ...ServiceTopicValue[],
]

export const SERVICE_TOPIC_LABELS: Record<ServiceTopicValue, string> =
  Object.fromEntries(SERVICE_TOPICS.map((t) => [t.value, t.label])) as Record<
    ServiceTopicValue,
    string
  >

export function isValidServiceTopic(
  value: string | null | undefined
): value is ServiceTopicValue {
  if (!value) return false
  return SERVICE_TOPICS.some((t) => t.value === value)
}
