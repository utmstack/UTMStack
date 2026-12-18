DELETE FROM role_permission WHERE permission_name IN ('maintenancewindow.read', 'maintenancewindow.write');
DELETE FROM permissions WHERE name IN ('maintenancewindow.read', 'maintenancewindow.write');