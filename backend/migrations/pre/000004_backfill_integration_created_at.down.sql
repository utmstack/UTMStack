-- Reverts the created_at ordering backfill by nulling the timestamps that the
-- up script wrote (all three tiers: seeded, other system-owned, and custom).
-- Only touches rows whose created_at falls in the 2026-12-17+ window that this
-- migration wrote; other rows are left alone.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = current_schema() AND table_name = 'integrations'
    ) THEN
        RETURN;
    END IF;

    UPDATE integrations
    SET created_at = NULL
    WHERE created_at >= '2026-12-17'::TIMESTAMPTZ
      AND created_at <  '2027-01-01'::TIMESTAMPTZ;
END $$;