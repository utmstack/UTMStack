-- A tenant is no longer reached by its own hostname, so it has no domain to give. An instance that already has
-- the column keeps it as a record, but it can no longer be required or unique: a new tenant leaves it empty.
-- The platform also no longer needs a tenant's consent to work inside it, so the support grant goes.
-- A fresh database never creates either column (the model has neither), so there is nothing to do there.
DO $$
DECLARE
    idx record;
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = current_schema()
          AND table_name = 'tenant'
          AND column_name = 'domain'
    ) THEN
        RETURN;
    END IF;

    ALTER TABLE tenant ALTER COLUMN domain DROP NOT NULL;

    FOR idx IN
        SELECT indexname
        FROM pg_indexes
        WHERE schemaname = current_schema()
          AND tablename = 'tenant'
          AND indexdef ILIKE '%(domain)%'
    LOOP
        EXECUTE format('DROP INDEX IF EXISTS %I', idx.indexname);
    END LOOP;
END $$;

ALTER TABLE IF EXISTS tenant DROP COLUMN IF EXISTS support_access;
