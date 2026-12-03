/*
# PLAYZI Tournament Arena — standalone tournament games

1. Summary
   Previously every "tournament game" had to be linked to an existing game from
   the main games catalog. Administrators now add tournament games directly by
   providing a name and a poster image, without touching the catalog. Tournaments
   are then created for those standalone tournament games. This migration makes
   the linkage to the catalog optional and moves the tournament ownership to the
   tournament game record itself.

2. Changed tables
   - `tournament_games`
     - `game_id` is now optional (NULL = standalone tournament game added by name
       + poster; existing catalog-linked rows keep their link).
     - New `title` column: display name of the tournament game. Backfilled from
       the linked catalog game for existing rows, then made NOT NULL.
     - New `slug` column: URL identifier used by the public Arena pages.
       Backfilled from the linked catalog game for existing rows, then made
       NOT NULL. Uniqueness enforced case-insensitively by a new unique index.
   - `tournaments`
     - New `tournament_game_id` column referencing `tournament_games(id)`.
       Tournaments now belong to a tournament game row. Existing tournaments are
       backfilled from their old `game_id` link.
     - Old `game_id` column is kept (no data loss) but is no longer required or
       used by new tournaments.

3. Security changes
   - The public SELECT policy on `tournament_games` no longer requires a linked
     published catalog game when the row is standalone (`game_id IS NULL`).
     Catalog-linked rows still require the linked game to be published.
   - The public SELECT policy on `tournaments` now checks visibility through
     `tournament_game_id` instead of the old `game_id`.
   - Write permissions are unchanged (admins only, enforced by existing policies).

4. Notes
   - Idempotent: columns are added with IF NOT EXISTS, backfills are guarded,
     policies are dropped and recreated.
*/

ALTER TABLE tournament_games ALTER COLUMN game_id DROP NOT NULL;

ALTER TABLE tournament_games ADD COLUMN IF NOT EXISTS title text;
ALTER TABLE tournament_games ADD COLUMN IF NOT EXISTS slug text;

UPDATE tournament_games tg
SET title = COALESCE(tg.title, g.title),
    slug = COALESCE(tg.slug, g.slug)
FROM games g
WHERE tg.game_id = g.id;

UPDATE tournament_games SET slug = 'tournament-game-' || replace(id::text, '-', '') WHERE slug IS NULL;
UPDATE tournament_games SET title = 'Tournament game' WHERE title IS NULL;

ALTER TABLE tournament_games ALTER COLUMN title SET NOT NULL;
ALTER TABLE tournament_games ALTER COLUMN slug SET NOT NULL;

DROP INDEX IF EXISTS tournament_games_slug_lower_key;
CREATE UNIQUE INDEX IF NOT EXISTS tournament_games_slug_lower_key ON tournament_games (lower(slug));

ALTER TABLE tournaments ADD COLUMN IF NOT EXISTS tournament_game_id uuid REFERENCES tournament_games(id) ON DELETE RESTRICT;
ALTER TABLE tournaments ALTER COLUMN game_id DROP NOT NULL;

UPDATE tournaments t
SET tournament_game_id = tg.id
FROM tournament_games tg
WHERE tg.game_id = t.game_id AND t.tournament_game_id IS NULL;

DROP POLICY IF EXISTS "Public can read enabled tournament games" ON tournament_games;
CREATE POLICY "Public can read enabled tournament games" ON tournament_games FOR SELECT TO anon, authenticated
USING (
  is_admin()
  OR (
    enabled = true
    AND (
      game_id IS NULL
      OR EXISTS (SELECT 1 FROM games WHERE games.id = tournament_games.game_id AND games.published = true)
    )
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
      WHERE tournament_games.id = tournaments.tournament_game_id AND tournament_games.enabled = true
    )
  )
);
