-- 000008 was applied on some installs before ROLE_ADMIN was granted apikey.read,
-- so those admins get "missing required permission: apikey.read" on the API keys page.
-- Idempotent where the grant is already there.
INSERT INTO role_permission (role_id, permission_name)
SELECT '00000000-0000-0000-0000-00000000a001', 'apikey.read'
ON CONFLICT DO NOTHING;
