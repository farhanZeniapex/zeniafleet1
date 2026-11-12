-- Run on fleet_ops BEFORE the migrate chain (see docs/one-platform/DEPLOY-CHECKLIST.md, 17 Oct).
-- 1. Console label only: the seeder matches templates by name, so the rename stops a duplicate.
UPDATE notif_templates SET name = 'Welcome to the rider portal' WHERE name = 'Welcome to Pulpit';
-- 2. Tenants 2 and 5 still carry Pulpit's carousel template and images: switch theirs off. Tenant 1 untouched.
UPDATE notif_carousels SET status = 0, fire_on_search = 0 WHERE tenant_id IN (2, 5);
