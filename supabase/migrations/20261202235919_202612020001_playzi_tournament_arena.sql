/*
# PLAYZI Tournament Arena Foundation

1. New public tables
- `tournament_games` marks published games that are available in the Arena and stores their admin-selected 9:16 poster URL.
- `tournaments` stores public tournament details, schedules, capacity, pricing, banners, and lifecycle status.
- `tournament_form_fields` stores the admin-configured registration form definition for each tournament.
- `tournament_registrations` stores one participant registration per user and tournament, including validated form answers and confirmation data.
- `tournament_payments` records the exact wallet charge and refund state for each registration.
- `tournament_results` stores published placements, prizes, and prize-payment state.
- `tournament_room_details` stores room credentials and private instructions separately from public tournament data.

2. Server-side operations
- `register_tournament` validates the tournament window, capacity, duplicate registration, dynamic required fields, and wallet balance while locking the tournament and wallet rows in one transaction.
- `refund_tournament_registration` safely refunds an eligible participant and marks the registration cancelled.
- `cancel_tournament` cancels a tournament and refunds its paid participants atomically.
- `publish_tournament_result` publishes a result and credits a prize once only.

3. Security
- Public users can read only enabled tournament games, non-cancelled tournament details, form definitions, and published results.
- Participants can read only their own registrations, payments, and released room details. Administrators can manage all Arena records through `is_admin()`.
- Room credentials are isolated from public tournament rows and remain unavailable until their configured release time.
- Registration, wallet debit, payment ledger entry, capacity update, cancellation refund, and prize credit are guarded by SECURITY DEFINER functions with fixed search paths.
- Direct client writes to participant, payment, room, and result records are blocked; administrative updates are limited by RLS.
- Public tournament media uses a dedicated public bucket with administrator-only uploads, replacements, and deletes.
*/

CREATE TABLE IF NOT EXISTS tournament_games (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id uuid NOT NULL UNIQUE REFERENCES games(id) ON DELETE CASCADE,
  poster_url text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_by uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tournaments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id uuid NOT NULL REFERENCES games(id) ON DELETE RESTRICT,
  title text NOT NULL,
  slug text NOT NULL UNIQUE,
  description text NOT NULL DEFAULT '',
  rules text NOT NULL DEFAULT '',
  banner_url text,
  prize_pool numeric(12,2) NOT NULL DEFAULT 0 CHECK (prize_pool >= 0),
  entry_fee numeric(12,2) NOT NULL DEFAULT 0 CHECK (entry_fee >= 0),
  game_mode text NOT NULL DEFAULT 'Solo',
  max_players integer NOT NULL DEFAULT 16 CHECK (max_players > 0 AND max_players <= 100000),
  registration_start timestamptz,
  registration_end timestamptz,
  tournament_at timestamptz,
  expires_at timestamptz,
  status text NOT NULL DEFAULT 'upcoming' CHECK (status IN ('upcoming', 'registration_open', 'full', 'ongoing', 'completed', 'cancelled')),
  created_by uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (registration_end IS NULL OR registration_start IS NULL OR registration_end > registration_start),
  CHECK (expires_at IS NULL OR tournament_at IS NULL OR expires_at >= tournament_at)
);

CREATE TABLE IF NOT EXISTS tournament_form_fields (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tournament_id uuid NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  field_key text NOT NULL CHECK (field_key ~ '^[a-z][a-z0-9_]{1,48}$'),
  label text NOT NULL,
  field_type text NOT NULL DEFAULT 'text' CHECK (field_type IN ('text', 'textarea', 'number', 'select', 'checkbox')),
  placeholder text,
  options jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(options) = 'array'),
  validation jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(validation) = 'object'),
  required boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tournament_id, field_key)
);

CREATE TABLE IF NOT EXISTS tournament_registrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tournament_id uuid NOT NULL REFERENCES tournaments(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE RESTRICT,
  form_data jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(form_data) = 'object'),
  payment_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (payment_amount >= 0),
  status text NOT NULL DEFAULT 'registered' CHECK (status IN ('registered', 'cancelled', 'completed', 'winner')),
  confirmation_code text NOT NULL DEFAULT upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
  joined_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tournament_id, user_id)
);

CREATE TABLE IF NOT EXISTS tournament_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  registration_id uuid NOT NULL UNIQUE REFERENCES tournament_registrations(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  amount numeric(12,2) NOT NULL CHECK (amount >= 0),
  status text NOT NULL DEFAULT 'paid' CHECK (status IN ('paid', 'refunded')),
  wallet_transaction_id uuid REFERENCES wallet_transactions(id) ON DELETE SET NULL,
  refunded_transaction_id uuid REFERENCES wallet_transactions(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  refunded_at timestamptz
);

CREATE TABLE IF NOT EXISTS tournament_room_details (
  tournament_id uuid PRIMARY KEY REFERENCES tournaments(id) ON DELETE CASCADE,
  room_id text,
  room_password text,
  release_at timestamptz,
  instructions text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS tournament_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tournament_id uuid NOT NULL REFERENCES tournaments(id) ON DELETE RESTRICT,
  registration_id uuid NOT NULL UNIQUE REFERENCES tournament_registrations(id) ON DELETE RESTRICT,
  rank integer NOT NULL CHECK (rank > 0),
  prize_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (prize_amount >= 0),
  notes text NOT NULL DEFAULT '',
  published boolean NOT NULL DEFAULT false,
  prize_paid boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS tournament_games_sort_idx ON tournament_games(sort_order, id);
CREATE UNIQUE INDEX IF NOT EXISTS tournaments_slug_lower_idx ON tournaments(lower(slug));
CREATE INDEX IF NOT EXISTS tournaments_game_status_idx ON tournaments(game_id, status, tournament_at);
CREATE INDEX IF NOT EXISTS tournament_form_fields_order_idx ON tournament_form_fields(tournament_id, sort_order);
CREATE INDEX IF NOT EXISTS tournament_registrations_user_idx ON tournament_registrations(user_id, joined_at DESC);
CREATE INDEX IF NOT EXISTS tournament_registrations_tournament_idx ON tournament_registrations(tournament_id, status);
CREATE INDEX IF NOT EXISTS tournament_results_tournament_idx ON tournament_results(tournament_id, rank);

ALTER TABLE tournament_games ENABLE ROW LEVEL SECURITY;
ALTER TABLE tournaments ENABLE ROW LEVEL SECURITY;
ALTER TABLE tournament_form_fields ENABLE ROW LEVEL SECURITY;
ALTER TABLE tournament_registrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE tournament_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE tournament_room_details ENABLE ROW LEVEL SECURITY;
ALTER TABLE tournament_results ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON tournament_games TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON tournament_games TO authenticated;
GRANT SELECT ON tournaments TO anon, authenticated;
GRANT INSERT, UPDATE ON tournaments TO authenticated;
GRANT SELECT ON tournament_form_fields TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON tournament_form_fields TO authenticated;
GRANT SELECT ON tournament_registrations TO authenticated;
GRANT SELECT ON tournament_payments TO authenticated;
GRANT SELECT ON tournament_room_details TO authenticated;
GRANT INSERT, UPDATE, DELETE ON tournament_room_details TO authenticated;
GRANT SELECT ON tournament_results TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON tournament_results TO authenticated;

DROP POLICY IF EXISTS "Public can read enabled tournament games" ON tournament_games;
CREATE POLICY "Public can read enabled tournament games" ON tournament_games FOR SELECT TO anon, authenticated
USING (enabled = true AND EXISTS (SELECT 1 FROM games WHERE games.id = tournament_games.game_id AND games.published = true));
DROP POLICY IF EXISTS "Admins manage tournament games" ON tournament_games;
CREATE POLICY "Admins manage tournament games" ON tournament_games FOR INSERT TO authenticated WITH CHECK (is_admin());
DROP POLICY IF EXISTS "Admins update tournament games" ON tournament_games;
CREATE POLICY "Admins update tournament games" ON tournament_games FOR UPDATE TO authenticated USING (is_admin()) WITH CHECK (is_admin());
DROP POLICY IF EXISTS "Admins delete tournament games" ON tournament_games;
CREATE POLICY "Admins delete tournament games" ON tournament_games FOR DELETE TO authenticated USING (is_admin());

DROP POLICY IF EXISTS "Public can read active tournaments" ON tournaments;
CREATE POLICY "Public can read active tournaments" ON tournaments FOR SELECT TO anon, authenticated
USING (status <> 'cancelled' AND EXISTS (SELECT 1 FROM tournament_games WHERE tournament_games.game_id = tournaments.game_id AND tournament_games.enabled = true));
DROP POLICY IF EXISTS "Admins create tournaments" ON tournaments;
CREATE POLICY "Admins create tournaments" ON tournaments FOR INSERT TO authenticated WITH CHECK (is_admin());
DROP POLICY IF EXISTS "Admins update tournaments" ON tournaments;
CREATE POLICY "Admins update tournaments" ON tournaments FOR UPDATE TO authenticated USING (is_admin()) WITH CHECK (is_admin());

DROP POLICY IF EXISTS "Public can read tournament form fields" ON tournament_form_fields;
CREATE POLICY "Public can read tournament form fields" ON tournament_form_fields FOR SELECT TO anon, authenticated
USING (EXISTS (SELECT 1 FROM tournaments WHERE tournaments.id = tournament_form_fields.tournament_id AND tournaments.status <> 'cancelled'));
DROP POLICY IF EXISTS "Admins create tournament form fields" ON tournament_form_fields;
CREATE POLICY "Admins create tournament form fields" ON tournament_form_fields FOR INSERT TO authenticated WITH CHECK (is_admin());
DROP POLICY IF EXISTS "Admins update tournament form fields" ON tournament_form_fields;
CREATE POLICY "Admins update tournament form fields" ON tournament_form_fields FOR UPDATE TO authenticated USING (is_admin()) WITH CHECK (is_admin());
DROP POLICY IF EXISTS "Admins delete tournament form fields" ON tournament_form_fields;
CREATE POLICY "Admins delete tournament form fields" ON tournament_form_fields FOR DELETE TO authenticated USING (is_admin());

DROP POLICY IF EXISTS "Users and admins read tournament registrations" ON tournament_registrations;
CREATE POLICY "Users and admins read tournament registrations" ON tournament_registrations FOR SELECT TO authenticated
USING (auth.uid() = user_id OR is_admin());
DROP POLICY IF EXISTS "Registration writes are server only" ON tournament_registrations;
CREATE POLICY "Registration writes are server only" ON tournament_registrations FOR INSERT TO authenticated WITH CHECK (false);
DROP POLICY IF EXISTS "Registration updates are server only" ON tournament_registrations;
CREATE POLICY "Registration updates are server only" ON tournament_registrations FOR UPDATE TO authenticated USING (false) WITH CHECK (false);
DROP POLICY IF EXISTS "Registration deletes are server only" ON tournament_registrations;
CREATE POLICY "Registration deletes are server only" ON tournament_registrations FOR DELETE TO authenticated USING (false);

DROP POLICY IF EXISTS "Users and admins read tournament payments" ON tournament_payments;
CREATE POLICY "Users and admins read tournament payments" ON tournament_payments FOR SELECT TO authenticated
USING (auth.uid() = user_id OR is_admin());
DROP POLICY IF EXISTS "Tournament payment writes are server only" ON tournament_payments;
CREATE POLICY "Tournament payment writes are server only" ON tournament_payments FOR INSERT TO authenticated WITH CHECK (false);
DROP POLICY IF EXISTS "Tournament payment updates are server only" ON tournament_payments;
CREATE POLICY "Tournament payment updates are server only" ON tournament_payments FOR UPDATE TO authenticated USING (false) WITH CHECK (false);
DROP POLICY IF EXISTS "Tournament payment deletes are server only" ON tournament_payments;
CREATE POLICY "Tournament payment deletes are server only" ON tournament_payments FOR DELETE TO authenticated USING (false);

DROP POLICY IF EXISTS "Participants read released room details" ON tournament_room_details;
CREATE POLICY "Participants read released room details" ON tournament_room_details FOR SELECT TO authenticated
USING (is_admin() OR (release_at IS NOT NULL AND release_at <= now() AND EXISTS (SELECT 1 FROM tournament_registrations WHERE tournament_registrations.tournament_id = tournament_room_details.tournament_id AND tournament_registrations.user_id = auth.uid() AND tournament_registrations.status <> 'cancelled')));
DROP POLICY IF EXISTS "Admins create room details" ON tournament_room_details;
CREATE POLICY "Admins create room details" ON tournament_room_details FOR INSERT TO authenticated WITH CHECK (is_admin());
DROP POLICY IF EXISTS "Admins update room details" ON tournament_room_details;
CREATE POLICY "Admins update room details" ON tournament_room_details FOR UPDATE TO authenticated USING (is_admin()) WITH CHECK (is_admin());
DROP POLICY IF EXISTS "Admins delete room details" ON tournament_room_details;
CREATE POLICY "Admins delete room details" ON tournament_room_details FOR DELETE TO authenticated USING (is_admin());

DROP POLICY IF EXISTS "Public can read published results" ON tournament_results;
CREATE POLICY "Public can read published results" ON tournament_results FOR SELECT TO anon, authenticated
USING (published = true OR is_admin() OR EXISTS (SELECT 1 FROM tournament_registrations WHERE tournament_registrations.id = tournament_results.registration_id AND tournament_registrations.user_id = auth.uid()));
DROP POLICY IF EXISTS "Admins create tournament results" ON tournament_results;
CREATE POLICY "Admins create tournament results" ON tournament_results FOR INSERT TO authenticated WITH CHECK (is_admin());
DROP POLICY IF EXISTS "Admins update tournament results" ON tournament_results;
CREATE POLICY "Admins update tournament results" ON tournament_results FOR UPDATE TO authenticated USING (is_admin()) WITH CHECK (is_admin());
DROP POLICY IF EXISTS "Admins delete tournament results" ON tournament_results;
CREATE POLICY "Admins delete tournament results" ON tournament_results FOR DELETE TO authenticated USING (is_admin());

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

  SELECT tr.id INTO v_existing FROM tournament_registrations AS tr WHERE tr.tournament_id = p_tournament_id AND tr.user_id = v_user_id FOR UPDATE;
  IF v_existing IS NOT NULL THEN RAISE EXCEPTION 'You are already registered for this tournament'; END IF;

  SELECT count(*)::integer INTO v_count FROM tournament_registrations AS tr
  WHERE tr.tournament_id = p_tournament_id AND tr.status IN ('registered', 'completed', 'winner');
  IF v_count >= v_tournament.max_players THEN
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
  IF v_count >= v_tournament.max_players THEN
    UPDATE tournaments SET status = 'full', updated_at = now() WHERE id = p_tournament_id;
  END IF;

  RETURN jsonb_build_object('registration_id', v_registration_id, 'payment_id', v_payment_id, 'entry_fee', v_tournament.entry_fee, 'joined_players', v_count);
END;
$$;

CREATE OR REPLACE FUNCTION refund_tournament_registration(p_registration_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_registration tournament_registrations%ROWTYPE;
  v_payment tournament_payments%ROWTYPE;
  v_wallet wallets%ROWTYPE;
  v_previous numeric;
  v_transaction_id uuid;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'Administrator access required'; END IF;
  SELECT tr.* INTO v_registration FROM tournament_registrations AS tr WHERE tr.id = p_registration_id FOR UPDATE;
  IF v_registration.id IS NULL THEN RAISE EXCEPTION 'Registration not found'; END IF;
  IF v_registration.status = 'cancelled' THEN RETURN jsonb_build_object('status', 'cancelled', 'refunded', false); END IF;
  SELECT tp.* INTO v_payment FROM tournament_payments AS tp WHERE tp.registration_id = p_registration_id FOR UPDATE;
  IF v_payment.id IS NULL THEN RAISE EXCEPTION 'Payment record not found'; END IF;

  IF v_payment.status = 'paid' AND v_payment.amount > 0 THEN
    SELECT w.* INTO v_wallet FROM wallets AS w WHERE w.user_id = v_registration.user_id FOR UPDATE;
    IF v_wallet.id IS NULL THEN RAISE EXCEPTION 'Wallet not found'; END IF;
    v_previous := v_wallet.balance;
    UPDATE wallets SET balance = balance + v_payment.amount WHERE id = v_wallet.id;
    INSERT INTO wallet_transactions (user_id, transaction_type, direction, amount, status, reference_type, reference_id, description, completed_at, previous_balance, new_balance, related_request_id)
    VALUES (v_registration.user_id, 'tournament_fee', 'credit', v_payment.amount, 'completed', 'tournament_refund', p_registration_id, 'Tournament entry fee refund', now(), v_previous, v_previous + v_payment.amount, p_registration_id)
    RETURNING id INTO v_transaction_id;
    UPDATE tournament_payments SET status = 'refunded', refunded_at = now(), refunded_transaction_id = v_transaction_id WHERE id = v_payment.id;
    INSERT INTO wallet_notifications (user_id, notification_type, title, message)
    VALUES (v_registration.user_id, 'tournament_refunded', 'Tournament entry refunded', format('৳%s was returned to your wallet.', to_char(v_payment.amount, 'FM999999990.00')));
  ELSE
    UPDATE tournament_payments SET status = 'refunded', refunded_at = COALESCE(refunded_at, now()) WHERE id = v_payment.id;
  END IF;
  UPDATE tournament_registrations SET status = 'cancelled', updated_at = now() WHERE id = p_registration_id;
  RETURN jsonb_build_object('status', 'cancelled', 'refunded', v_payment.amount > 0);
END;
$$;

CREATE OR REPLACE FUNCTION cancel_tournament(p_tournament_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_registration record;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'Administrator access required'; END IF;
  PERFORM 1 FROM tournaments WHERE id = p_tournament_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Tournament not found'; END IF;
  FOR v_registration IN SELECT id FROM tournament_registrations WHERE tournament_id = p_tournament_id AND status <> 'cancelled' LOOP
    PERFORM refund_tournament_registration(v_registration.id);
  END LOOP;
  UPDATE tournaments SET status = 'cancelled', updated_at = now() WHERE id = p_tournament_id;
END;
$$;

CREATE OR REPLACE FUNCTION publish_tournament_result(
  p_registration_id uuid,
  p_rank integer,
  p_prize_amount numeric,
  p_notes text,
  p_published boolean
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_registration tournament_registrations%ROWTYPE;
  v_existing tournament_results%ROWTYPE;
  v_wallet wallets%ROWTYPE;
  v_previous numeric;
  v_transaction_id uuid;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'Administrator access required'; END IF;
  IF p_rank IS NULL OR p_rank < 1 OR p_prize_amount IS NULL OR p_prize_amount < 0 OR p_prize_amount <> round(p_prize_amount, 2) THEN RAISE EXCEPTION 'Invalid result'; END IF;
  SELECT tr.* INTO v_registration FROM tournament_registrations AS tr WHERE tr.id = p_registration_id FOR UPDATE;
  IF v_registration.id IS NULL OR v_registration.status = 'cancelled' THEN RAISE EXCEPTION 'Registration is not eligible'; END IF;
  SELECT r.* INTO v_existing FROM tournament_results AS r WHERE r.registration_id = p_registration_id FOR UPDATE;
  IF v_existing.id IS NULL THEN
    INSERT INTO tournament_results (tournament_id, registration_id, rank, prize_amount, notes, published)
    VALUES (v_registration.tournament_id, p_registration_id, p_rank, p_prize_amount, COALESCE(trim(p_notes), ''), p_published)
    RETURNING * INTO v_existing;
  ELSE
    IF v_existing.prize_paid AND p_prize_amount <> v_existing.prize_amount THEN RAISE EXCEPTION 'Prize has already been paid'; END IF;
    UPDATE tournament_results SET rank = p_rank, prize_amount = p_prize_amount, notes = COALESCE(trim(p_notes), ''), published = p_published, updated_at = now() WHERE id = v_existing.id RETURNING * INTO v_existing;
  END IF;
  IF p_prize_amount > 0 AND NOT v_existing.prize_paid THEN
    SELECT w.* INTO v_wallet FROM wallets AS w WHERE w.user_id = v_registration.user_id FOR UPDATE;
    IF v_wallet.id IS NULL THEN RAISE EXCEPTION 'Wallet not found'; END IF;
    v_previous := v_wallet.balance;
    UPDATE wallets SET balance = balance + p_prize_amount WHERE id = v_wallet.id;
    INSERT INTO wallet_transactions (user_id, transaction_type, direction, amount, status, reference_type, reference_id, description, completed_at, previous_balance, new_balance, related_request_id)
    VALUES (v_registration.user_id, 'prize_money', 'credit', p_prize_amount, 'completed', 'tournament_result', v_existing.id, 'Tournament prize', now(), v_previous, v_previous + p_prize_amount, v_existing.id)
    RETURNING id INTO v_transaction_id;
    UPDATE tournament_results SET prize_paid = true, updated_at = now() WHERE id = v_existing.id;
    INSERT INTO wallet_notifications (user_id, notification_type, title, message)
    VALUES (v_registration.user_id, 'tournament_prize', 'Tournament prize credited', format('৳%s was added to your wallet.', to_char(p_prize_amount, 'FM999999990.00')));
  END IF;
  UPDATE tournament_registrations SET status = CASE WHEN p_rank = 1 THEN 'winner' ELSE 'completed' END, updated_at = now() WHERE id = p_registration_id;
END;
$$;

REVOKE ALL ON FUNCTION register_tournament(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION register_tournament(uuid, jsonb) TO authenticated;
REVOKE ALL ON FUNCTION refund_tournament_registration(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION refund_tournament_registration(uuid) TO authenticated;
REVOKE ALL ON FUNCTION cancel_tournament(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION cancel_tournament(uuid) TO authenticated;
REVOKE ALL ON FUNCTION publish_tournament_result(uuid, integer, numeric, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION publish_tournament_result(uuid, integer, numeric, text, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION prevent_direct_tournament_cancel()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status = 'cancelled' AND OLD.status <> 'cancelled' THEN
    RAISE EXCEPTION 'Use the cancellation operation to refund participants safely';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS tournaments_prevent_direct_cancel ON tournaments;
CREATE TRIGGER tournaments_prevent_direct_cancel BEFORE UPDATE OF status ON tournaments
FOR EACH ROW EXECUTE FUNCTION prevent_direct_tournament_cancel();

DROP TRIGGER IF EXISTS tournament_games_updated_at ON tournament_games;
CREATE TRIGGER tournament_games_updated_at BEFORE UPDATE ON tournament_games FOR EACH ROW EXECUTE FUNCTION update_updated_at();
DROP TRIGGER IF EXISTS tournaments_updated_at ON tournaments;
CREATE TRIGGER tournaments_updated_at BEFORE UPDATE ON tournaments FOR EACH ROW EXECUTE FUNCTION update_updated_at();

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('tournament-media', 'tournament-media', true, 10485760, ARRAY['image/jpeg', 'image/png', 'image/webp']::text[])
ON CONFLICT (id) DO UPDATE SET public = true, file_size_limit = 10485760, allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp']::text[];

DROP POLICY IF EXISTS "Public can read tournament media" ON storage.objects;
CREATE POLICY "Public can read tournament media" ON storage.objects FOR SELECT TO anon, authenticated
USING (bucket_id = 'tournament-media');
DROP POLICY IF EXISTS "Admins upload tournament media" ON storage.objects;
CREATE POLICY "Admins upload tournament media" ON storage.objects FOR INSERT TO authenticated
WITH CHECK (bucket_id = 'tournament-media' AND public.is_admin());
DROP POLICY IF EXISTS "Admins update tournament media" ON storage.objects;
CREATE POLICY "Admins update tournament media" ON storage.objects FOR UPDATE TO authenticated
USING (bucket_id = 'tournament-media' AND public.is_admin()) WITH CHECK (bucket_id = 'tournament-media' AND public.is_admin());
DROP POLICY IF EXISTS "Admins delete tournament media" ON storage.objects;
CREATE POLICY "Admins delete tournament media" ON storage.objects FOR DELETE TO authenticated
USING (bucket_id = 'tournament-media' AND public.is_admin());
