-- Smart SOS session upload token (short-lived, for direct browser clip uploads) and merged recording name.
ALTER TABLE safety_incidents ADD COLUMN IF NOT EXISTS smart_sos_upload_token TEXT;
ALTER TABLE safety_incidents ADD COLUMN IF NOT EXISTS smart_sos_upload_expires_at TIMESTAMPTZ;
ALTER TABLE safety_incidents ADD COLUMN IF NOT EXISTS recording_file TEXT;
