-- Phase 6: commercial multi-tenant SaaS architecture + subscription foundation.
--
-- Tenancy model:
-- - companies: the tenant. users can hold memberships in many companies with
--   company-level roles (owner > company_admin > project_manager > member).
-- - Platform administration is separate: users.role gains
--   'platform_super_admin' (never grantable through public registration; the
--   bootstrap path is api/src/scripts/bootstrap-super-admin.ts, which needs
--   direct DB access to run). The Phase-5 'admin' value keeps working as a
--   platform-admin alias so existing deployments are not broken.
-- - Every tenant-owned resource gains a company_id. projects are migrated:
--   each pre-existing user receives a personal workspace (owner membership +
--   14-day trial) and their projects move into it, so all Phase 1–5 data
--   stays accessible.
-- - metric_definitions.company_id NULL = global template (read-only for
--   companies, manageable by platform admins); non-NULL = company-owned.
-- - Billing is provider-agnostic: plans/subscriptions/subscription_events/
--   usage_records/invoices/payment_events. No prices are hardcoded; no payment
--   provider is integrated in this phase. The subscription row is the single
--   source of truth for trial state ('trialing' + trial_ends_at).
ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
  CHECK (role IN ('user', 'admin', 'platform_super_admin'));

CREATE TABLE companies (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  status      text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  created_by  uuid NOT NULL REFERENCES users (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_companies_status ON companies (status);

CREATE TABLE company_memberships (
  company_id uuid NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  role       text NOT NULL CHECK (role IN ('owner','company_admin','project_manager','member')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, user_id)
);
CREATE INDEX idx_memberships_user ON company_memberships (user_id);

-- ---------- tenant scoping of existing resources ----------

ALTER TABLE projects ADD COLUMN company_id uuid REFERENCES companies (id) ON DELETE CASCADE;
CREATE INDEX idx_projects_company ON projects (company_id, created_at DESC);

-- Backfill: one personal workspace per pre-existing user; their projects
-- move into it. Idempotent in effect (guarded by NOT EXISTS).
DO $$
DECLARE
  u record;
  c uuid;
BEGIN
  FOR u IN SELECT id, email FROM users LOOP
    IF NOT EXISTS (SELECT 1 FROM company_memberships m WHERE m.user_id = u.id) THEN
      INSERT INTO companies (name, created_by)
      VALUES (split_part(u.email, '@', 1) || '''s workspace', u.id)
      RETURNING id INTO c;
      INSERT INTO company_memberships (company_id, user_id, role) VALUES (c, u.id, 'owner');
    END IF;
  END LOOP;
END $$;

-- Move any project whose company is null into the owner's first company.
UPDATE projects p
SET company_id = m.company_id
FROM company_memberships m
WHERE p.company_id IS NULL AND m.user_id = p.user_id AND m.role = 'owner';
UPDATE projects p
SET company_id = m.company_id
FROM company_memberships m
WHERE p.company_id IS NULL AND m.user_id = p.user_id;

-- Every project must belong to exactly one tenant from here on.
ALTER TABLE projects ALTER COLUMN company_id SET NOT NULL;

-- ---------- metric templates vs company metrics ----------

ALTER TABLE metric_definitions ADD COLUMN company_id uuid REFERENCES companies (id) ON DELETE CASCADE;
ALTER TABLE metric_definitions DROP CONSTRAINT metric_definitions_key_key;
-- NULL company = global template; uniqueness is per tenant (NULLS share one slot).
CREATE UNIQUE INDEX idx_metric_definitions_key_scope
  ON metric_definitions (coalesce(company_id, '00000000-0000-0000-0000-000000000000'::uuid), key);
CREATE INDEX idx_metric_definitions_company ON metric_definitions (company_id);

-- ---------- billing foundation (provider-agnostic, no prices hardcoded) ----------

CREATE TABLE plans (
  id         text PRIMARY KEY,           -- stable plan key, e.g. 'trial', 'starter'
  name       text NOT NULL,
  features   jsonb NOT NULL DEFAULT '{}'::jsonb,  -- e.g. {"cpm": true, "exports": false}
  limits     jsonb NOT NULL DEFAULT '{}'::jsonb,  -- e.g. {"projects": 3, "users": 5, "monthly_uploads": 10, "storage_mb": 100}
  price_cents int,                       -- NULL = price not configured yet
  currency   text,
  is_default boolean NOT NULL DEFAULT false,
  active     boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE subscriptions (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id        uuid NOT NULL UNIQUE REFERENCES companies (id) ON DELETE CASCADE,
  plan_id           text NOT NULL REFERENCES plans (id),
  status            text NOT NULL DEFAULT 'trialing'
                    CHECK (status IN ('trialing','active','past_due','expired','canceled')),
  trial_ends_at     timestamptz,
  current_period_end timestamptz,
  provider          text,                -- e.g. 'razorpay' | 'stripe' — set when a gateway is integrated
  provider_customer_id     text,
  provider_subscription_id text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_subscriptions_status ON subscriptions (status, trial_ends_at);

CREATE TABLE subscription_events (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
  user_id    uuid REFERENCES users (id),
  action     text NOT NULL,   -- trial_started, trial_reminder_3d, trial_reminder_1d,
                              -- trial_expired, subscription_activated, subscription_canceled,
                              -- company_suspended, company_reactivated, plan_changed
  details    jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_subscription_events_company ON subscription_events (company_id, created_at DESC);
-- idempotent lifecycle milestones (reminders/expiry fire once per state)
CREATE UNIQUE INDEX idx_subscription_events_milestone
  ON subscription_events (company_id, action)
  WHERE action IN ('trial_reminder_3d','trial_reminder_1d','trial_expired');

CREATE TABLE usage_records (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   uuid NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
  dimension    text NOT NULL CHECK (dimension IN ('projects','users','monthly_uploads','storage_bytes')),
  period_start date NOT NULL,
  value        bigint NOT NULL DEFAULT 0,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, dimension, period_start)
);

CREATE TABLE invoices (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id         uuid NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
  subscription_id    uuid REFERENCES subscriptions (id) ON DELETE SET NULL,
  provider           text,
  provider_invoice_id text,
  amount_cents       int,
  currency           text,
  status             text NOT NULL DEFAULT 'open' CHECK (status IN ('open','paid','void','uncollectible')),
  issued_at          timestamptz,
  due_at             timestamptz,
  paid_at            timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_invoice_id)
);

CREATE TABLE payment_events (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid REFERENCES companies (id) ON DELETE SET NULL,
  provider   text,
  event_type text NOT NULL,
  payload    jsonb,               -- raw provider webhook payload; card data must NEVER be stored here
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_payment_events_company ON payment_events (company_id, created_at DESC);

-- Default trial plan: limits are configurable per plan and editable by the
-- platform admin at runtime (PATCH /api/platform/plans/:id).
INSERT INTO plans (id, name, features, limits, is_default)
VALUES (
  'trial', 'Free Trial',
  '{"cpm": true, "formula_management": true}'::jsonb,
  '{"projects": 5, "users": 10, "monthly_uploads": 50, "storage_mb": 500}'::jsonb,
  true
) ON CONFLICT (id) DO NOTHING;

-- Backfill subscriptions: every existing workspace starts a 14-day trial now.
INSERT INTO subscriptions (company_id, plan_id, status, trial_ends_at)
SELECT c.id, 'trial', 'trialing', now() + interval '14 days'
FROM companies c
WHERE NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.company_id = c.id);
