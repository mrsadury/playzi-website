/*
# PLAYZI Arena — fix tournament cancellation and add safe tournament deletion

1. Summary
   Two fixes for tournament management:

   a) Cancellation was impossible. A protective trigger blocks any direct change
      of a tournament's status to "cancelled" so that client edits cannot skip
      participant refunds. However, the trigger ALSO blocked the dedicated
      `cancel_tournament` function — the very function that performs refunds —
      because triggers fire for every UPDATE, including ones made inside
      SECURITY DEFINER functions. Result: administrators always saw
      "Use the cancellation operation to refund participants safely", even when
      using the correct operation. The trigger now allows the status change when
      it happens inside `cancel_tournament` (marked with a transaction-local
      flag), and still blocks every direct client edit.

   b) Adds a `delete_tournament` function that lets administrators permanently
      delete a tournament ONLY when it has no participant records at all
      (no registrations). If any registration exists — even cancelled ones —
      deletion is refused so participant and payment history is never lost.
      Form fields and room details of the deleted tournament are removed with
      it (they belong exclusively to that tournament).

2. Changed functions
   - `prevent_direct_tournament_cancel()` (trigger function): now checks the
     transaction-local `app.tournament_cancel` flag; raises the familiar error
     only when the flag is absent (i.e. a direct client update).
   - `cancel_tournament(uuid)`: sets the flag via `set_config(..., true)` before
     updating the status, so its own status change passes the trigger while all
     refunds still run first. Logic otherwise unchanged.
   - `delete_tournament(uuid)` (new, SECURITY DEFINER): admin-only; refuses to
     delete when participant records exist; deletes the tournament otherwise.

3. Security
   - `delete_tournament` is revoked from PUBLIC and anon, granted to
     authenticated. The admin check uses `is_admin()` inside the function.
   - No table policies or grants change; writes stay admin-only.
   - Idempotent: functions are CREATE OR REPLACE, trigger is dropped/recreated.
*/

CREATE OR REPLACE FUNCTION prevent_direct_tournament_cancel()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status = 'cancelled' AND OLD.status <> 'cancelled' THEN
    IF COALESCE(current_setting('app.tournament_cancel', true), '') <> '1' THEN
      RAISE EXCEPTION 'Use the cancellation operation to refund participants safely';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tournaments_prevent_direct_cancel ON tournaments;
CREATE TRIGGER tournaments_prevent_direct_cancel BEFORE UPDATE OF status ON tournaments
FOR EACH ROW EXECUTE FUNCTION prevent_direct_tournament_cancel();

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
  PERFORM set_config('app.tournament_cancel', '1', true);
  UPDATE tournaments SET status = 'cancelled', updated_at = now() WHERE id = p_tournament_id;
END;
$$;

CREATE OR REPLACE FUNCTION delete_tournament(p_tournament_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_registration_count integer;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'Administrator access required'; END IF;
  PERFORM 1 FROM tournaments WHERE id = p_tournament_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Tournament not found'; END IF;
  SELECT count(*)::integer INTO v_registration_count
  FROM tournament_registrations WHERE tournament_id = p_tournament_id;
  IF v_registration_count > 0 THEN
    RAISE EXCEPTION 'This tournament has participant records that must be kept. Cancel it instead (participants are refunded automatically).';
  END IF;
  DELETE FROM tournaments WHERE id = p_tournament_id;
END;
$$;

REVOKE ALL ON FUNCTION cancel_tournament(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION cancel_tournament(uuid) TO authenticated;
REVOKE ALL ON FUNCTION delete_tournament(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION delete_tournament(uuid) TO authenticated;
