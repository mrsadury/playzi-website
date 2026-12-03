/*
# PLAYZI Tournament Arena — admin read access fix

1. Summary
   The Arena schema's public read policies hide disabled tournament games and
   cancelled tournaments from everyone, including administrators. Because all
   client writes to these tables are admin-only anyway, an administrator could
   enable a game or edit a tournament but then never see it listed again in the
   admin panel. This migration widens ONLY the read (SELECT) policies so
   administrators also see disabled/cancelled records. Public visibility rules
   are unchanged for normal users and anonymous visitors.

2. Changed policies (SELECT only, each now also allows `is_admin()`)
   - `tournament_games`: "Public can read enabled tournament games" → admins can
     also read rows where `enabled = false` or the linked game is unpublished.
   - `tournaments`: "Public can read active tournaments" → admins can also read
     cancelled tournaments and tournaments of disabled games.
   - `tournament_form_fields`: "Public can read tournament form fields" → admins
     can also read fields of cancelled tournaments.

3. Security notes
   - No write policies, grants, functions, or tables are modified.
   - `is_admin()` checks the caller's JWT `app_metadata.role`, which users cannot
     change, so the widened visibility applies to administrators only.
   - Anonymous visitors are unaffected: `is_admin()` is false for `anon`.
   - The migration is idempotent: policies are dropped and recreated.
*/

DROP POLICY IF EXISTS "Public can read enabled tournament games" ON tournament_games;
CREATE POLICY "Public can read enabled tournament games" ON tournament_games FOR SELECT TO anon, authenticated
USING (
  is_admin()
  OR (
    enabled = true
    AND EXISTS (SELECT 1 FROM games WHERE games.id = tournament_games.game_id AND games.published = true)
  )
);

DROP POLICY IF EXISTS "Public can read active tournaments" ON tournaments;
CREATE POLICY "Public can read active tournaments" ON tournaments FOR SELECT TO anon, authenticated
USING (
  is_admin()
  OR (
    status <> 'cancelled'
    AND EXISTS (
      SELECT 1 FROM tournament_games
      WHERE tournament_games.game_id = tournaments.game_id AND tournament_games.enabled = true
    )
  )
);

DROP POLICY IF EXISTS "Public can read tournament form fields" ON tournament_form_fields;
CREATE POLICY "Public can read tournament form fields" ON tournament_form_fields FOR SELECT TO anon, authenticated
USING (
  is_admin()
  OR EXISTS (
    SELECT 1 FROM tournaments
    WHERE tournaments.id = tournament_form_fields.tournament_id AND tournaments.status <> 'cancelled'
  )
);
