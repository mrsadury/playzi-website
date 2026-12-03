/*
# PLAYZI Tournament Public Capacity Counts

1. New server operation
- `get_tournament_joined_counts` returns only the current registered-player count for requested tournament IDs.

2. Security
- The function exposes aggregate counts without exposing participant identities or private registration form data.
- It uses a fixed public search path and accepts a bounded list of IDs.
*/

CREATE OR REPLACE FUNCTION get_tournament_joined_counts(p_tournament_ids uuid[])
RETURNS TABLE (tournament_id uuid, joined_players bigint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_tournament_ids IS NULL OR array_length(p_tournament_ids, 1) IS NULL OR array_length(p_tournament_ids, 1) > 100 THEN
    RAISE EXCEPTION 'Invalid tournament list';
  END IF;
  RETURN QUERY
  SELECT t.id, COUNT(tr.id)::bigint
  FROM tournaments AS t
  LEFT JOIN tournament_registrations AS tr
    ON tr.tournament_id = t.id
    AND tr.status IN ('registered', 'completed', 'winner')
  WHERE t.id = ANY(p_tournament_ids)
  GROUP BY t.id;
END;
$$;

GRANT EXECUTE ON FUNCTION get_tournament_joined_counts(uuid[]) TO anon, authenticated;
