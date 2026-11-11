-- Migration 008: Distributed Refresh Token Rotation with Dedicated Families & Envelopes
--
-- Adds refresh_token_families as the authoritative parent entity for token rotation chains.
-- Introduces AES-256-GCM replacement envelope columns for distributed multi-replica concurrency.
-- Enforces atomic lock ordering: users -> refresh_token_families -> refresh_tokens.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Lock table to block concurrent INSERT/UPDATE/DELETE during preflight and backfill
LOCK TABLE refresh_tokens IN SHARE ROW EXCLUSIVE MODE;

-- -----------------------------------------------------------------------------
-- 1. PREFLIGHT VALIDATION SUITE
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  v_self_refs       int;
  v_dangling_refs   int;
  v_fork_refs       int;
  v_cross_user_refs int;
  v_cycle_count     int;
BEGIN
  -- Check 1: Self-references
  SELECT COUNT(*) INTO v_self_refs FROM refresh_tokens WHERE rotated_to = id;
  IF v_self_refs > 0 THEN
    RAISE EXCEPTION 'MIGRATION 008 PREFLIGHT FAILED: % self-referential tokens detected.', v_self_refs;
  END IF;

  -- Check 2: Dangling rotated_to references
  SELECT COUNT(*) INTO v_dangling_refs
  FROM refresh_tokens r
  LEFT JOIN refresh_tokens target ON r.rotated_to = target.id
  WHERE r.rotated_to IS NOT NULL AND target.id IS NULL;
  IF v_dangling_refs > 0 THEN
    RAISE EXCEPTION 'MIGRATION 008 PREFLIGHT FAILED: % dangling rotated_to pointers detected.', v_dangling_refs;
  END IF;

  -- Check 3: Forked lineages (multiple incoming parents)
  SELECT COUNT(*) INTO v_fork_refs
  FROM (
    SELECT rotated_to FROM refresh_tokens WHERE rotated_to IS NOT NULL GROUP BY rotated_to HAVING COUNT(*) > 1
  ) forks;
  IF v_fork_refs > 0 THEN
    RAISE EXCEPTION 'MIGRATION 008 PREFLIGHT FAILED: % tokens have multiple parents (forked chains).', v_fork_refs;
  END IF;

  -- Check 4: Cross-user rotation links
  SELECT COUNT(*) INTO v_cross_user_refs
  FROM refresh_tokens parent
  JOIN refresh_tokens child ON parent.rotated_to = child.id
  WHERE parent.user_id <> child.user_id;
  IF v_cross_user_refs > 0 THEN
    RAISE EXCEPTION 'MIGRATION 008 PREFLIGHT FAILED: % cross-user rotation links detected.', v_cross_user_refs;
  END IF;

  -- Check 5: Cycles of any length using native PostgreSQL 16 CYCLE clause
  WITH RECURSIVE lineage_tracker AS (
    SELECT id, rotated_to FROM refresh_tokens WHERE rotated_to IS NOT NULL
    UNION ALL
    SELECT child.id, child.rotated_to
    FROM refresh_tokens child
    JOIN lineage_tracker parent ON parent.rotated_to = child.id
  )
  CYCLE id SET is_cycle USING path
  SELECT COUNT(*) INTO v_cycle_count FROM lineage_tracker WHERE is_cycle = true;

  IF v_cycle_count > 0 THEN
    RAISE EXCEPTION 'MIGRATION 008 PREFLIGHT FAILED: Circular token lineage graph detected (% cycles).', v_cycle_count;
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 2. SCHEMA EVOLUTION
-- -----------------------------------------------------------------------------
CREATE TABLE refresh_token_families (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  revoked_at  timestamptz
);

ALTER TABLE refresh_tokens
  ADD COLUMN family_id uuid REFERENCES refresh_token_families(id) ON DELETE CASCADE,
  ADD COLUMN replacement_envelope text,
  ADD COLUMN envelope_expires_at timestamptz,
  ADD COLUMN envelope_kid varchar(32) DEFAULT 'v1';

-- -----------------------------------------------------------------------------
-- 3. RECURSIVE BACKFILL
-- -----------------------------------------------------------------------------
-- Insert family anchors for all root tokens
INSERT INTO refresh_token_families (id, user_id, created_at, revoked_at)
SELECT id, user_id, created_at, NULL
FROM refresh_tokens
WHERE id NOT IN (SELECT rotated_to FROM refresh_tokens WHERE rotated_to IS NOT NULL);

-- Traverse lineages and assign family_id
WITH RECURSIVE lineage_cte AS (
  SELECT id AS root_id, id AS token_id
  FROM refresh_tokens
  WHERE id NOT IN (SELECT rotated_to FROM refresh_tokens WHERE rotated_to IS NOT NULL)
  UNION ALL
  SELECT l.root_id, r.rotated_to AS token_id
  FROM lineage_cte l
  JOIN refresh_tokens r ON r.id = l.token_id
  WHERE r.rotated_to IS NOT NULL
)
UPDATE refresh_tokens rt
SET family_id = lc.root_id
FROM lineage_cte lc
WHERE rt.id = lc.token_id;

-- Fallback for disconnected records
INSERT INTO refresh_token_families (id, user_id, created_at, revoked_at)
SELECT rt.id, rt.user_id, rt.created_at, rt.revoked_at
FROM refresh_tokens rt
WHERE rt.family_id IS NULL;

UPDATE refresh_tokens SET family_id = id WHERE family_id IS NULL;

-- Synchronize family revocation state for fully-revoked chains
UPDATE refresh_token_families f
SET revoked_at = sub.max_revoked
FROM (
  SELECT family_id, max(revoked_at) AS max_revoked, count(*) FILTER (WHERE revoked_at IS NULL) AS active_count
  FROM refresh_tokens
  GROUP BY family_id
) sub
WHERE f.id = sub.family_id AND sub.active_count = 0;

ALTER TABLE refresh_tokens ALTER COLUMN family_id SET NOT NULL;

-- -----------------------------------------------------------------------------
-- 4. INDEXES
-- -----------------------------------------------------------------------------
CREATE INDEX idx_refresh_token_families_user ON refresh_token_families (user_id);
CREATE INDEX idx_refresh_token_families_active ON refresh_token_families (id) WHERE revoked_at IS NULL;
CREATE INDEX idx_refresh_tokens_family ON refresh_tokens (family_id);
CREATE INDEX idx_refresh_tokens_family_active ON refresh_tokens (family_id) WHERE revoked_at IS NULL;
CREATE INDEX idx_refresh_tokens_envelope_expiry ON refresh_tokens (envelope_expires_at) WHERE envelope_expires_at IS NOT NULL;
