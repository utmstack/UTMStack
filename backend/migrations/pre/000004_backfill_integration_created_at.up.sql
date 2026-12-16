-- Backfills created_at on the integrations table in three tiers:
-- 1. The 33 seeded integrations (system_owner = TRUE, specific names) → earliest
-- 2. Other system-owner integrations (system_owner = TRUE, not in the seed list) → middle
-- 3. Custom integrations (system_owner = FALSE) → latest
-- Safe to run on both fresh and upgraded databases; guards on table existence.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = current_schema() AND table_name = 'integrations'
    ) THEN
        RETURN;
    END IF;

    ALTER TABLE integrations ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now();

    WITH custom_order(name, ord) AS (
        SELECT * FROM UNNEST(ARRAY[
            'WINDOWS_AGENT', 'LINUX_AGENT', 'MACOS', 'VMWARE', 'NETFLOW',
            'AWS_IAM_USER', 'AZURE', 'O365', 'GCP', 'KASPERSKY', 'ESET',
            'BITDEFENDER', 'SENTINEL_ONE', 'SOPHOS', 'CROWDSTRIKE', 'CISCO',
            'MERAKI', 'FIRE_POWER', 'CISCO_SWITCH', 'FORTIGATE', 'FORTIWEB',
            'SOPHOS_XG', 'PALO_ALTO', 'SONIC_WALL', 'PFSENSE', 'MIKROTIK',
            'AIX', 'AS_400', 'ORACLE', 'SURICATA', 'DECEPTIVE_BYTES',
            'GITHUB', 'UTMSTACK'
        ]) WITH ORDINALITY
    )
    UPDATE integrations i
    SET created_at = '2026-12-15 00:00:00+00'::TIMESTAMPTZ + (c.ord * INTERVAL '1 minute')
    FROM custom_order c
    WHERE i.name = c.name
      AND i.system_owner = TRUE;

    -- Tier 2: Other system-owner integrations get middle timestamps.
    WITH numbered AS (
        SELECT id, ROW_NUMBER() OVER (ORDER BY name) AS rn
        FROM integrations
        WHERE system_owner = TRUE
          AND name NOT IN (
            'WINDOWS_AGENT', 'LINUX_AGENT', 'MACOS', 'VMWARE', 'NETFLOW',
            'AWS_IAM_USER', 'AZURE', 'O365', 'GCP', 'KASPERSKY', 'ESET',
            'BITDEFENDER', 'SENTINEL_ONE', 'SOPHOS', 'CROWDSTRIKE', 'CISCO',
            'MERAKI', 'FIRE_POWER', 'CISCO_SWITCH', 'FORTIGATE', 'FORTIWEB',
            'SOPHOS_XG', 'PALO_ALTO', 'SONIC_WALL', 'PFSENSE', 'MIKROTIK',
            'AIX', 'AS_400', 'ORACLE', 'SURICATA', 'DECEPTIVE_BYTES',
            'GITHUB', 'UTMSTACK'
          )
    )
    UPDATE integrations i
    SET created_at = '2026-12-16 01:00:00+00'::TIMESTAMPTZ + (n.rn * INTERVAL '1 minute')
    FROM numbered n
    WHERE i.id = n.id;

    -- Tier 3: Custom integrations get the latest timestamps.
    WITH numbered AS (
        SELECT id, ROW_NUMBER() OVER (ORDER BY name) AS rn
        FROM integrations
        WHERE system_owner = FALSE
    )
    UPDATE integrations i
    SET created_at = '2026-12-17 02:00:00+00'::TIMESTAMPTZ + (n.rn * INTERVAL '1 minute')
    FROM numbered n
    WHERE i.id = n.id;
END $$;
