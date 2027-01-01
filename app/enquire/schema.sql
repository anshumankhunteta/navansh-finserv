CREATE TABLE IF NOT EXISTS leads (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  full_name TEXT NOT NULL,
  first_name TEXT, -- Legacy column kept nullable for historical rows
  last_name TEXT, -- Legacy column kept nullable for historical rows
  email TEXT,
  phone TEXT, -- Normalized E.164 format for new rows (e.g., '+919876543210')
  message TEXT,
  service_topic TEXT, -- Explicit enquiry topic selected by the user
  contact_method TEXT[] NOT NULL,
  country TEXT, -- Two-letter ISO country code (e.g., 'IN', 'US')
  age INTEGER, -- Legacy optional demographic field
  gender TEXT, -- Legacy optional demographic field
  persona TEXT, -- Comma-separated interest history from cookie
  consent_given_at TIMESTAMP WITH TIME ZONE, -- DPDP Act 2023 consent timestamp
  consent_version TEXT, -- Privacy Policy version accepted by the user
  notification_status JSONB, -- Delivery outcome per channel (discord/telegram)
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Create an index on created_at for faster querying
CREATE INDEX IF NOT EXISTS idx_leads_created_at ON leads(created_at DESC);

-- Enable Row Level Security (RLS)
ALTER TABLE leads ENABLE ROW LEVEL SECURITY;


-- Rate limiting table for IP-based spam prevention
CREATE TABLE IF NOT EXISTS rate_limit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_ip TEXT NOT NULL,
  country TEXT, -- Track country for analytics
  fingerprint TEXT, -- Non-cryptographic hash of normalized full name
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Index for fast lookups by IP and timestamp
CREATE INDEX IF NOT EXISTS idx_rate_limit_ip_time ON rate_limit_log(client_ip, created_at DESC);

-- Enable Row Level Security (RLS)
-- rate_limit_log is written/read exclusively via the server-side service role key.
-- Do NOT grant public anon/authenticated INSERT policies on rate_limit_log.
ALTER TABLE rate_limit_log ENABLE ROW LEVEL SECURITY;

-- See supabase/migrations/20270102000000_enquire_overhaul.sql for upgrading
-- existing databases safely using expand-and-contract.
