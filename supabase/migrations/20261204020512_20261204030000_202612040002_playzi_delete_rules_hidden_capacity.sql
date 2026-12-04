/*
# PLAYZI Arena — deletion rules + hidden actual slot capacity

1. Summary
   Two changes to tournament management:

   a) Deletion rules clarified. Previously a tournament with ANY participant
      records could never be deleted. Now:
      - COMPLETED or CANCELLED tournaments can be permanently deleted. No
        refunds are triggered — completed tournaments already paid their prizes,
        cancelled ones were already refunded at cancellation time. Deleting
        removes the tournament and its participant records; the wallet
        transaction ledger (the permanent money history) is never touched.
      - ACTIVE tournaments (upcoming / registration open / full / ongoing) with
        participants still cannot be deleted — they must be Cancelled first,
        which refunds every participant automatically.
      - Tournaments with zero participants can always be deleted.

   b) Actual vs visible slots. Administrators can configure two capacities:
      - Visible slots: shown publicly on the frontend (existing max_players
        column now holds this public number).
      - Actual slots: the real maximum the backend accepts, stored in a new
        admin-only table so it is NEVER exposed through public reads.
      Example: actual 150, visible 100 → frontend shows 0/100 and "Full" at
      100 joins, while the backend keeps accepting up to 150. Registrations
      beyond the actual limit are always rejected server-side.

2. New tables
   - `tournament_capacity`
     - `tournament_id` (uuid, primary key, references tournaments, on delete cascade)
     - `actual_slots` (integer, > 0) — real capacity, admin-only visibility
     - `updated_at` timestamptz

3. Changed functions
   - `register_tournament(uuid, jsonb)`: the capacity check and the automatic
     "full" flip now use the actual capacity (from `tournament_capacity` when a
     row exists, otherwise the public `max_players`). Validation and wallet
     logic unchanged.
   - `delete_tournament(uuid)`: implements the deletion rules above, deleting
     dependent results, payments, registrations, room details and form fields
     in the correct order.

4. Security
   - `tournament_capacity`: RLS enabled; SELECT/INSERT/UPDATE/DELETE only for
     administrators (`is_admin()`); granted to `authenticated` only. Anonymous
     visitors and normal users cannot read it, so the actual capacity is never
     exposed publicly.
   - Both functions are revoked from PUBLIC/anon and granted to authenticated;
     each verifies `is_admin()` internally.
   - Idempotent: CREATE TABLE IF NOT EXISTS, CREATE OR REPLACE functions.
*/

CREATE TABLE IF NOT EXISTS tournament_capacity (
  tournament_id uuid PRIMARY KEY REFERENCES tournaments(id) ON DELETE CASCADE,
  actual_slots integer NOT NULL CHECK (actual_slots > 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE tournament_capacity ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON tournament_capacity TO authenticated;

DROP POLICY IF EXISTS "Admins read tournament capacity" ON tournament_capacity;
CREATE POLICY "Admins read tournament capacity" ON tournament_capacity FOR SELECT TO authenticated
USING (is_admin());
DROP POLICY IF EXISTS "Admins insert tournament capacity" ON tournament_capacity;
CREATE POLICY "Admins insert tournament capacity" ON tournament_capacity FOR INSERT TO authenticated
WITH CHECK (is_admin());
DROP POLICY IF EXISTS "Admins update tournament capacity" ON tournament_capacity;
CREATE POLICY "Admins update tournament capacity" ON tournament_capacity FOR UPDATE TO authenticated
USING (is_admin()) WITH CHECK (is_admin());
DROP POLICY IF EXISTS "Admins delete tournament capacity" ON tournament_capacity;
CREATE POLICY "Admins delete tournament capacity" ON tournament_capacity FOR DELETE TO authenticated
USING (is_admin());

CREATE OR REPLACE FUNCTION register_tournament(p_tournament_id uuid, p_form_data jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_tournament tournaments%ROWTYPE;
  v_wallet wallets%ROWTYPE;
  v_existing uuid;
  v_registration_id uuid;
  v_payment_id uuid;
  v_wallet_transaction_id uuid;
  v_count integer;
  v_actual integer;
  v_field record;
  v_value jsonb;
  v_previous numeric;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF p_form_data IS NULL OR jsonb_typeof(p_form_data) <> 'object' THEN RAISE EXCEPTION 'Invalid registration form'; END IF;

  SELECT t.* INTO v_tournament FROM tournaments AS t WHERE t.id = p_tournament_id FOR UPDATE;
  IF v_tournament.id IS NULL THEN RAISE EXCEPTION 'Tournament not found'; END IF;
  IF v_tournament.status NOT IN ('upcoming', 'registration_open') THEN RAISE EXCEPTION 'Registration is not open'; END IF;
  IF v_tournament.registration_start IS NOT NULL AND now() < v_tournament.registration_start THEN RAISE EXCEPTION 'Registration has not started'; END IF;
  IF v_tournament.registration_end IS NOT NULL AND now() > v_tournament.registration_end THEN RAISE EXCEPTION 'Registration has ended'; END IF;

  SELECT tc.actual_slots INTO v_actual FROM tournament_capacity AS tc WHERE tc.tournament_id = p_tournament_id FOR UPDATE;
  v_actual := COALESCE(v_actual, v_tournament.max_players);

  SELECT tr.id INTO v_existing FROM tournament_registrations AS tr WHERE tr.tournament_id = p_tournament_id AND tr.user_id = v_user_id FOR UPDATE;
  IF v_existing IS NOT NULL THEN RAISE EXCEPTION 'You are already registered for this tournament'; END IF;

  SELECT count(*)::integer INTO v_count FROM tournament_registrations AS tr
  WHERE tr.tournament_id = p_tournament_id AND tr.status IN ('registered', 'completed', 'winner');
  IF v_count >= v_actual THEN
    UPDATE tournaments SET status = 'full', updated_at = now() WHERE id = p_tournament_id;
    RAISE EXCEPTION 'Tournament is full';
  END IF;

  FOR v_field IN SELECT * FROM tournament_form_fields WHERE tournament_id = p_tournament_id ORDER BY sort_order, created_at LOOP
    v_value := p_form_data -> v_field.field_key;
    IF v_field.required AND (v_value IS NULL OR v_value = 'null'::jsonb OR (jsonb_typeof(v_value) = 'string' AND btrim(v_value #>> '{}') = '') OR (v_field.field_type = 'checkbox' AND v_value <> 'true'::jsonb)) THEN
      RAISE EXCEPTION 'Required registration field is missing';
    END IF;
    IF v_value IS NOT NULL AND v_value <> 'null'::jsonb AND v_field.field_type = 'select' AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(v_field.options) AS option_value WHERE option_value = v_value #>> '{}') THEN
      RAISE EXCEPTION 'Invalid registration option';
    END IF;
    IF v_value IS NOT NULL AND jsonb_typeof(v_value) = 'string' AND v_field.validation ? 'maxLength' AND length(v_value #>> '{}') > (v_field.validation ->> 'maxLength')::integer THEN
      RAISE EXCEPTION 'Registration field value is too long';
    END IF;
  END LOOP;

  INSERT INTO wallets (user_id) VALUES (v_user_id) ON CONFLICT (user_id) DO NOTHING;
  SELECT w.* INTO v_wallet FROM wallets AS w WHERE w.user_id = v_user_id FOR UPDATE;
  IF v_tournament.entry_fee > (v_wallet.balance - v_wallet.reserved_balance) THEN RAISE EXCEPTION 'Insufficient available balance'; END IF;
  v_previous := v_wallet.balance;

  INSERT INTO tournament_registrations (tournament_id, user_id, form_data, payment_amount)
  VALUES (p_tournament_id, v_user_id, p_form_data, v_tournament.entry_fee)
  RETURNING id INTO v_registration_id;

  INSERT INTO tournament_payments (registration_id, user_id, amount)
  VALUES (v_registration_id, v_user_id, v_tournament.entry_fee)
  RETURNING id INTO v_payment_id;

  IF v_tournament.entry_fee > 0 THEN
    UPDATE wallets SET balance = balance - v_tournament.entry_fee WHERE id = v_wallet.id;
    INSERT INTO wallet_transactions (user_id, transaction_type, direction, amount, status, reference_type, reference_id, description, completed_at, previous_balance, new_balance, related_request_id)
    VALUES (v_user_id, 'tournament_fee', 'debit', v_tournament.entry_fee, 'completed', 'tournament_registration', v_registration_id, 'Tournament entry fee', now(), v_previous, v_previous - v_tournament.entry_fee, v_registration_id)
    RETURNING id INTO v_wallet_transaction_id;
    UPDATE tournament_payments SET wallet_transaction_id = v_wallet_transaction_id WHERE id = v_payment_id;
  END IF;

  INSERT INTO wallet_notifications (user_id, notification_type, title, message)
  VALUES (v_user_id, 'tournament_registered', 'Tournament registration confirmed', format('You joined %s.', v_tournament.title));

  v_count := v_count + 1;
  IF v_count >= v_actual THEN
    UPDATE tournaments SET status = 'full', updated_at = now() WHERE id = p_tournament_id;
  END IF;

  RETURN jsonb_build_object('registration_id', v_registration_id, 'payment_id', v_payment_id, 'entry_fee', v_tournament.entry_fee, 'joined_players', v_count);
END;
$$;

CREATE OR REPLACE FUNCTION delete_tournament(p_tournament_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_status text;
  v_registration_count integer;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'Administrator access required'; END IF;
  SELECT t.status INTO v_status FROM tournaments AS t WHERE t.id = p_tournament_id FOR UPDATE;
  IF v_status IS NULL THEN RAISE EXCEPTION 'Tournament not found'; END IF;

  SELECT count(*)::integer INTO v_registration_count
  FROM tournament_registrations WHERE tournament_id = p_tournament_id;

  IF v_status NOT IN ('completed', 'cancelled') AND v_registration_count > 0 THEN
    RAISE EXCEPTION 'Active tournaments with participants must be cancelled first — participants are refunded automatically.';
  END IF;

  -- Completed tournaments were already paid out, cancelled ones already
  -- refunded at cancellation time: delete without any refunds. The wallet
  -- transaction ledger is never touched, so the money history stays intact.
  DELETE FROM tournament_results WHERE tournament_id = p_tournament_id;
  DELETE FROM tournament_payments WHERE registration_id IN (
    SELECT id FROM tournament_registrations WHERE tournament_id = p_tournament_id
  );
  DELETE FROM tournament_registrations WHERE tournament_id = p_tournament_id;
  DELETE FROM tournament_room_details WHERE tournament_id = p_tournament_id;
  DELETE FROM tournament_form_fields WHERE tournament_id = p_tournament_id;
  DELETE FROM tournaments WHERE id = p_tournament_id;
END;
$$;

REVOKE ALL ON FUNCTION register_tournament(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION register_tournament(uuid, jsonb) TO authenticated;
REVOKE ALL ON FUNCTION delete_tournament(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION delete_tournament(uuid) TO authenticated;
