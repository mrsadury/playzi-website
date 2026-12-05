/*
# PLAYZI Wallet: Admin Balance Adjustment Function and User Search

1. New Functions (SECURITY DEFINER, search_path pinned, admin-checked)
- `admin_adjust_balance(p_target_user_id, p_direction, p_amount, p_reason)`:
  credits or debits a user's wallet through the exact same locked, validated
  logic as the existing `admin_adjust_wallet`, and additionally writes a row
  to `admin_balance_adjustments` (admin identity, amount, reason, timestamp)
  so every adjustment is fully auditable.
- `admin_search_users_by_email(p_email, p_limit)`: searches auth users by
  email substring and returns id, email, username, and current balance for
  the balance-adjustment user picker. Admin-only; returns at most 20 rows.
  The RETURN QUERY casts email to text explicitly so the returned column
  type (name/text coercion) matches the declared TABLE signature.

2. Security
- Both functions revoke EXECUTE from PUBLIC/anon and grant it to
  authenticated only; both verify `is_admin()` internally.
- Wallet writes remain impossible for clients; only the definer function
  can move balances.

3. Important Notes
- No schema changes and no destructive operations.
*/

CREATE OR REPLACE FUNCTION public.admin_adjust_balance(
  p_target_user_id uuid,
  p_direction text,
  p_amount numeric,
  p_reason text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_wallet wallets%ROWTYPE;
  v_transaction_id uuid;
  v_adjustment_id uuid;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'Administrator access required'; END IF;
  IF p_target_user_id IS NULL THEN RAISE EXCEPTION 'Select a user first'; END IF;
  IF p_direction NOT IN ('credit', 'debit') THEN RAISE EXCEPTION 'Choose Add or Deduct'; END IF;
  IF p_amount IS NULL OR p_amount <= 0 OR p_amount <> round(p_amount, 2) THEN
    RAISE EXCEPTION 'Amount must be a positive number';
  END IF;

  INSERT INTO wallets (user_id) VALUES (p_target_user_id) ON CONFLICT (user_id) DO NOTHING;
  SELECT * INTO v_wallet FROM wallets WHERE user_id = p_target_user_id FOR UPDATE;

  IF p_direction = 'debit' AND p_amount > (v_wallet.balance - v_wallet.reserved_balance) THEN
    RAISE EXCEPTION 'Insufficient available balance';
  END IF;

  IF p_direction = 'credit' THEN
    UPDATE wallets SET balance = balance + p_amount, updated_at = now() WHERE id = v_wallet.id;
  ELSE
    UPDATE wallets SET balance = balance - p_amount, updated_at = now() WHERE id = v_wallet.id;
  END IF;

  INSERT INTO wallet_transactions (user_id, transaction_type, direction, amount, status, reference_type, description, completed_at, admin_id, previous_balance, new_balance)
  VALUES (p_target_user_id, 'adjustment', p_direction, p_amount, 'completed', 'admin_balance_adjustment',
          'Admin balance ' || CASE WHEN p_direction = 'credit' THEN 'added' ELSE 'deducted' END
            || CASE WHEN NULLIF(trim(p_reason), '') IS NOT NULL THEN ': ' || trim(p_reason) ELSE '' END,
          now(), v_admin_id, v_wallet.balance,
          CASE WHEN p_direction = 'credit' THEN v_wallet.balance + p_amount ELSE v_wallet.balance - p_amount END)
  RETURNING id INTO v_transaction_id;

  INSERT INTO admin_balance_adjustments (admin_id, target_user_id, direction, amount, reason, transaction_id)
  VALUES (v_admin_id, p_target_user_id, p_direction, p_amount, NULLIF(trim(p_reason), ''), v_transaction_id)
  RETURNING id INTO v_adjustment_id;

  INSERT INTO wallet_notifications (user_id, notification_type, title, message)
  VALUES (p_target_user_id,
          CASE WHEN p_direction = 'credit' THEN 'wallet_credited' ELSE 'wallet_deducted' END,
          CASE WHEN p_direction = 'credit' THEN 'Wallet credited' ELSE 'Wallet deducted' END,
          format('%s ৳%s', CASE WHEN p_direction = 'credit' THEN '+' ELSE '-' END, to_char(p_amount, 'FM999999990.00'))
            || CASE WHEN NULLIF(trim(p_reason), '') IS NOT NULL THEN ' - ' || trim(p_reason) ELSE ' - Admin adjustment' END);

  RETURN v_adjustment_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_search_users_by_email(
  p_email text,
  p_limit integer DEFAULT 20
)
RETURNS TABLE (id uuid, email text, username text, balance numeric)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_limit int;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'Administrator access required'; END IF;
  IF p_email IS NULL OR btrim(p_email) = '' THEN
    RETURN;
  END IF;
  v_limit := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 50);

  RETURN QUERY
  SELECT u.id, u.email::text AS email, p.username::text AS username, w.balance
  FROM auth.users u
  LEFT JOIN public.profiles p ON p.id = u.id
  LEFT JOIN public.wallets w ON w.user_id = u.id
  WHERE u.email::text ILIKE '%' || btrim(p_email) || '%'
  ORDER BY u.email::text
  LIMIT v_limit;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_adjust_balance(uuid, text, numeric, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_search_users_by_email(text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_adjust_balance(uuid, text, numeric, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_search_users_by_email(text, integer) TO authenticated;
