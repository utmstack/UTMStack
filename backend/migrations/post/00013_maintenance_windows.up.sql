INSERT INTO permissions (name, description) VALUES
    ('maintenancewindow.read',  'List and view maintenance windows'),
    ('maintenancewindow.write', 'Create, update and delete maintenance windows')
ON CONFLICT (name) DO NOTHING;

-- Grant to admin role.
INSERT INTO role_permission (role_id, permission_name)
SELECT '00000000-0000-0000-0000-00000000a001', p.name FROM permissions p
WHERE p.name IN ('maintenancewindow.read', 'maintenancewindow.write')
ON CONFLICT DO NOTHING;

