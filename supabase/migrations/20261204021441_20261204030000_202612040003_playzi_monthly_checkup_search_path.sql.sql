-- Playzi monthly checkup: pin search_path on trigger functions (security hardening).
-- These are trigger functions, not callable via RPC, but pinning search_path is best practice
-- and clears the function_search_path_mutable linter warnings.

CREATE OR REPLACE FUNCTION public.update_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.update_wallet_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.prevent_direct_tournament_cancel()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_setting('app.tournament_cancel', true) <> '1' THEN
    RAISE EXCEPTION 'Direct cancellation is not allowed. Use the cancel_tournament function so participants are refunded safely.';
  END IF;
  RETURN NEW;
END;
$$;
