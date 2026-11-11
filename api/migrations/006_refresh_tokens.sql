-- Phase 8: refresh-token sessions. Tokens are stored hashed (sha256 hex);
-- rotation links the replacement token; revocation supports replay detection
-- (a revoked token being presented = theft → revoke the whole family) and
-- logout/session revocation.
CREATE TABLE refresh_tokens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  char(64) NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  revoked_at  timestamptz,
  rotated_to  uuid REFERENCES refresh_tokens(id),
  created_ip  text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_refresh_tokens_user ON refresh_tokens (user_id);
CREATE INDEX idx_refresh_tokens_expiry ON refresh_tokens (expires_at) WHERE revoked_at IS NULL;
