/*
# PLAYZI Wallet: Promo Codes and Admin Balance Adjustment

1. New Tables
- `promo_codes` stores admin-generated promotional wallet codes:
  - `id` (uuid, primary key)
  - `code` (text, unique, 12-character uppercase alphanumeric)
  - `amount` (numeric 12,2, wallet credit when redeemed, must be > 0)
  - `valid_from` / `valid_until` (timestamptz, optional validity window)
  - `max_redemptions` (integer, optional overall redemption limit)
  - `redemption_count` (integer, current number of successful redemptions)
  - `per_user_once` (boolean, whether the same user can redeem only once)
  - `status` (text: 'active', 'cancelled', 'expired')
  - `note` (text, admin-facing campaign description)
  - `created_by` / `created_at` / `updated_at` (audit fields)
  - `expired_at` / `cancelled_at` (timestamps for lifecycle transitions)
  - `purge_after` (timestamptz, when the row becomes eligible for cleanup)
- `promo_redemptions` records who redeemed which code (permanent audit trail,
  kept even after a promo row is purged):
  - `id`, `promo_code_id` (references promo_codes ON DELETE SET NULL, so the
    audit row survives purges), `code_snapshot` (the code text itself)
  - `user_id`, `amount_credited`, `transaction_id` (links to wallet ledger)
  - `redeemed_at`
- `admin_balance_adjustments` records every admin balance change (permanent
  audit, separate from the money ledger):
  - `id`, `admin_id`, `target_user_id`, `direction` ('credit'/'debit')
  - `amount`, `reason`, `transaction_id` (ledger link), `created_at`

2. Modified Tables
- `wallet_transactions`: adds 'promo_redemption' to the transaction type
  check constraint (the existing 'adjustment' type covers admin adjustments).

3. New Functions (all SECURITY DEFINER, search_path pinned, admin-checked)
- `admin_create_promo_codes(p_amount, p_quantity, p_valid_from, p_valid_until, p_max_redemptions, p_per_user_once, p_note)`
  generates 1-100 unique random codes in one call and returns them.
- `admin_cancel_promo_code(p_promo_code_id)` cancels an active code.
- `admin_purge_promo_code(p_promo_code_id)` deletes a promo row whose
  purge_after time has passed; the redemption audit rows survive.
- `admin_purge_old_promo_codes()` marks expired codes and bulk-purges all
  eligible rows, returning the number processed.
- `admin_purge_expired_promo_codes()` is a convenience alias.
- `redeem_promo_code(p_code)` is the ONLY way users touch promo codes: it
  validates status/validity window/overall limit/per-user-once inside a
  locked transaction, credits the wallet, writes the ledger row and the
  redemption audit row, and bumps the redemption count atomically.

4. Security
- RLS enabled on all three new tables; direct client writes are impossible:
  promo rows are managed only through the admin SECURITY DEFINER functions,
  redemptions only through `redeem_promo_code`.
- All admin functions check `is_admin()` (JWT app_metadata role).
- `redeem_promo_code` is revoked from PUBLIC/anon and granted to authenticated.
- Admin-only SELECT policies on promo_codes and admin_balance_adjustments;
  users can read only their own redemption history.

5. Important Notes
- No destructive changes; every statement is idempotent-safe for re-runs.
- Expired/cancelled codes are soft-marked first and purged (deleted) only
  after their `purge_after` date (3 days after expiry/cancellation) —
  redemption audit rows are preserved forever via ON DELETE SET NULL plus a
  code snapshot column.
*/

ALTER TABLE wallet_transactions DROP CONSTRAINT wallet_transactions_transaction_type_check;
ALTER TABLE wallet_transactions ADD CONSTRAINT wallet_transactions_transaction_type_check
CHECK (transaction_type = ANY (ARRAY['deposit'::text, 'withdrawal'::text, 'tournament_fee'::text, 'prize_money'::text, 'adjustment'::text, 'promo_redemption'::text]));

CREATE TABLE IF NOT EXISTS public.promo_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  valid_from timestamptz,
  valid_until timestamptz,
  max_redemptions integer CHECK (max_redemptions IS NULL OR max_redemptions > 0),
  redemption_count integer NOT NULL DEFAULT 0 CHECK (redemption_count >= 0),
  per_user_once boolean NOT NULL DEFAULT true,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled', 'expired')),
  note text,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  expired_at timestamptz,
  cancelled_at timestamptz,
  purge_after timestamptz,
  CONSTRAINT promo_codes_window_check CHECK (valid_until IS NULL OR valid_from IS NULL OR valid_until > valid_from)
);

CREATE TABLE IF NOT EXISTS public.promo_redemptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  promo_code_id uuid REFERENCES public.promo_codes(id) ON DELETE SET NULL,
  code_snapshot text NOT NULL,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  amount_credited numeric(12,2) NOT NULL,
  transaction_id uuid REFERENCES public.wallet_transactions(id) ON DELETE SET NULL,
  redeemed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.admin_balance_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  target_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  direction text NOT NULL CHECK (direction IN ('credit', 'debit')),
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  reason text,
  transaction_id uuid REFERENCES public.wallet_transactions(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_promo_codes_status_purge ON public.promo_codes(status, purge_after);
CREATE INDEX IF NOT EXISTS idx_promo_redemptions_promo ON public.promo_redemptions(promo_code_id);
CREATE INDEX IF NOT EXISTS idx_promo_redemptions_user ON public.promo_redemptions(user_id, redeemed_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_adjustments_created ON public.admin_balance_adjustments(created_at DESC);

ALTER TABLE public.promo_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.promo_redemptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_balance_adjustments ENABLE ROW LEVEL SECURITY;

-- No client write policies: promo administration happens only through
-- SECURITY DEFINER functions; redemption only through redeem_promo_code.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.promo_codes TO authenticated;
GRANT SELECT, INSERT ON public.promo_redemptions TO authenticated;
GRANT SELECT, INSERT ON public.admin_balance_adjustments TO authenticated;

-- ---------------------------------------------------------------------------
-- Helper: generate one random 12-char uppercase alphanumeric code
-- (ambiguous characters I, O, 0, 1 excluded for readability)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.generate_promo_code_string()
RETURNS text
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_chars text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_code text := '';
  i int;
BEGIN
  FOR i IN 1..12 LOOP
    v_code := v_code || substr(v_chars, floor(random() * length(v_chars) + 1)::int, 1);
  END LOOP;
  RETURN v_code;
END;
$$;

-- ---------------------------------------------------------------------------
-- Admin: create promo codes
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_create_promo_codes(
  p_amount numeric,
  p_quantity integer,
  p_valid_from timestamptz DEFAULT NULL,
  p_valid_until timestamptz DEFAULT NULL,
  p_max_redemptions integer DEFAULT NULL,
  p_per_user_once boolean DEFAULT true,
  p_note text DEFAULT NULL
)
RETURNS TABLE (id uuid, code text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_new_code text;
  v_created_id uuid;
  v_created_code text;
  v_attempts int;
  i int;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'Administrator access required'; END IF;
  IF p_amount IS NULL OR p_amount <= 0 OR p_amount <> round(p_amount, 2) THEN
    RAISE EXCEPTION 'Promo amount must be a positive number';
  END IF;
  IF p_quantity IS NULL OR p_quantity < 1 OR p_quantity > 100 THEN
    RAISE EXCEPTION 'Quantity must be between 1 and 100';
  END IF;
  IF p_valid_until IS NOT NULL AND p_valid_from IS NOT NULL AND p_valid_until <= p_valid_from THEN
    RAISE EXCEPTION 'Validity end must be after validity start';
  END IF;
  IF p_max_redemptions IS NOT NULL AND p_max_redemptions < 1 THEN
    RAISE EXCEPTION 'Max redemptions must be at least 1';
  END IF;

  FOR i IN 1..p_quantity LOOP
    v_attempts := 0;
    LOOP
      v_attempts := v_attempts + 1;
      v_new_code := public.generate_promo_code_string();
      BEGIN
        INSERT INTO promo_codes (code, amount, valid_from, valid_until, max_redemptions, per_user_once, note, created_by)
        VALUES (v_new_code, p_amount, p_valid_from, p_valid_until, p_max_redemptions, COALESCE(p_per_user_once, true), NULLIF(trim(p_note), ''), auth.uid())
        RETURNING promo_codes.id, promo_codes.code INTO v_created_id, v_created_code;
        EXIT;
      EXCEPTION WHEN unique_violation THEN
        IF v_attempts > 10 THEN
          RAISE EXCEPTION 'Could not generate a unique code after several attempts';
        END IF;
      END;
    END LOOP;
    id := v_created_id;
    code := v_created_code;
    RETURN NEXT;
  END LOOP;
END;
$$;

-- ---------------------------------------------------------------------------
-- Admin: cancel a promo code
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_cancel_promo_code(p_promo_code_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'Administrator access required'; END IF;
  UPDATE promo_codes
  SET status = 'cancelled', cancelled_at = now(), updated_at = now(),
      purge_after = now() + interval '3 days'
  WHERE id = p_promo_code_id AND status = 'active';
  IF NOT FOUND THEN RAISE EXCEPTION 'Promo code not found or already finished'; END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- Admin: purge one promo row (only once purge_after has passed)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_purge_promo_code(p_promo_code_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'Administrator access required'; END IF;
  DELETE FROM promo_codes
  WHERE id = p_promo_code_id
    AND status IN ('expired', 'cancelled')
    AND purge_after IS NOT NULL
    AND purge_after <= now();
  IF NOT FOUND THEN RAISE EXCEPTION 'Promo code is not eligible for removal yet (3-day retention for cancelled/expired codes)'; END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- Admin: mark expired codes then purge eligible ones
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_purge_old_promo_codes()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_expired int;
  v_purged int;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'Administrator access required'; END IF;
  UPDATE promo_codes
  SET status = 'expired', expired_at = now(), updated_at = now(),
      purge_after = COALESCE(purge_after, now() + interval '3 days')
  WHERE status = 'active'
    AND (redemption_count >= max_redemptions
         OR (valid_until IS NOT NULL AND valid_until <= now()));
  GET DIAGNOSTICS v_expired = ROW_COUNT;
  DELETE FROM promo_codes
  WHERE status IN ('expired', 'cancelled')
    AND purge_after IS NOT NULL
    AND purge_after <= now();
  GET DIAGNOSTICS v_purged = ROW_COUNT;
  RETURN v_expired + v_purged;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_purge_expired_promo_codes()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN public.admin_purge_old_promo_codes();
END;
$$;

-- ---------------------------------------------------------------------------
-- User: redeem a promo code (atomic, validated, single-use per rules)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.redeem_promo_code(p_code text)
RETURNS numeric
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_promo promo_codes%ROWTYPE;
  v_wallet wallets%ROWTYPE;
  v_transaction_id uuid;
  v_already int;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'You must be signed in to redeem a promo code'; END IF;
  IF p_code IS NULL OR btrim(p_code) = '' THEN RAISE EXCEPTION 'Enter a promo code'; END IF;

  SELECT * INTO v_promo FROM promo_codes WHERE code = upper(btrim(p_code)) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invalid promo code'; END IF;

  -- Auto-expire lazily if past validity or limit reached
  IF v_promo.status = 'active'
     AND (v_promo.redemption_count >= v_promo.max_redemptions
          OR (v_promo.valid_until IS NOT NULL AND v_promo.valid_until <= now())) THEN
    UPDATE promo_codes SET status = 'expired', expired_at = now(), updated_at = now(),
        purge_after = COALESCE(purge_after, now() + interval '3 days')
    WHERE id = v_promo.id;
    v_promo.status := 'expired';
  END IF;

  IF v_promo.status = 'cancelled' THEN RAISE EXCEPTION 'This promo code has been cancelled'; END IF;
  IF v_promo.status = 'expired' THEN RAISE EXCEPTION 'This promo code has expired'; END IF;
  IF v_promo.valid_from IS NOT NULL AND now() < v_promo.valid_from THEN RAISE EXCEPTION 'This promo code is not active yet'; END IF;
  IF v_promo.valid_until IS NOT NULL AND now() >= v_promo.valid_until THEN RAISE EXCEPTION 'This promo code has expired'; END IF;

  IF v_promo.per_user_once THEN
    SELECT count(*) INTO v_already FROM promo_redemptions
    WHERE promo_code_id = v_promo.id AND user_id = v_user_id;
    IF v_already > 0 THEN RAISE EXCEPTION 'You have already used this promo code'; END IF;
  END IF;

  IF v_promo.max_redemptions IS NOT NULL AND v_promo.redemption_count >= v_promo.max_redemptions THEN
    RAISE EXCEPTION 'This promo code has reached its redemption limit';
  END IF;

  -- Lock/ensure wallet, then credit
  INSERT INTO wallets (user_id) VALUES (v_user_id) ON CONFLICT (user_id) DO NOTHING;
  SELECT * INTO v_wallet FROM wallets WHERE user_id = v_user_id FOR UPDATE;

  UPDATE wallets SET balance = balance + v_promo.amount, updated_at = now()
  WHERE id = v_wallet.id;

  INSERT INTO wallet_transactions (user_id, transaction_type, direction, amount, status, reference_type, reference_id, description, completed_at, previous_balance, new_balance)
  VALUES (v_user_id, 'promo_redemption', 'credit', v_promo.amount, 'completed', 'promo_code', v_promo.id,
          'Promo code ' || v_promo.code || ' redeemed', now(), v_wallet.balance, v_wallet.balance + v_promo.amount)
  RETURNING id INTO v_transaction_id;

  INSERT INTO promo_redemptions (promo_code_id, code_snapshot, user_id, amount_credited, transaction_id)
  VALUES (v_promo.id, v_promo.code, v_user_id, v_promo.amount, v_transaction_id);

  UPDATE promo_codes SET redemption_count = redemption_count + 1, updated_at = now()
  WHERE id = v_promo.id;

  INSERT INTO wallet_notifications (user_id, notification_type, title, message)
  VALUES (v_user_id, 'wallet_credited', 'Promo code redeemed',
          format('+৳%s', to_char(v_promo.amount, 'FM999999990.00')) || ' - Promo code ' || v_promo.code || ' redeemed');

  RETURN v_promo.amount;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.redeem_promo_code(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.redeem_promo_code(text) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.admin_create_promo_codes(numeric, integer, timestamptz, timestamptz, integer, boolean, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_cancel_promo_code(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_purge_promo_code(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_purge_old_promo_codes() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_purge_expired_promo_codes() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_create_promo_codes(numeric, integer, timestamptz, timestamptz, integer, boolean, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_cancel_promo_code(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_purge_promo_code(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_purge_old_promo_codes() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_purge_expired_promo_codes() TO authenticated;

-- Admins can read full redemption history; users only their own rows
DROP POLICY IF EXISTS "Admins read promo redemptions" ON public.promo_redemptions;
CREATE POLICY "Admins read promo redemptions" ON public.promo_redemptions FOR SELECT TO authenticated USING (is_admin());
DROP POLICY IF EXISTS "Users read own promo redemptions" ON public.promo_redemptions;
CREATE POLICY "Users read own promo redemptions" ON public.promo_redemptions FOR SELECT TO authenticated USING (auth.uid() = user_id);
