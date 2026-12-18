-- Assign new customer IDs as VTC-1, VTC-2, ...
-- Existing customer IDs are preserved. The allocator skips IDs already present,
-- including customer IDs imported after this migration is applied.

CREATE SEQUENCE IF NOT EXISTS public.customer_id_seq START WITH 1;

DO $$
DECLARE
  v_max BIGINT;
BEGIN
  SELECT COALESCE(MAX((regexp_match(customer_id, '^VTC-([0-9]+)$'))[1]::BIGINT), 0)
  INTO v_max
  FROM public.customers
  WHERE customer_id ~ '^VTC-[0-9]+$';

  PERFORM setval(
    'public.customer_id_seq',
    GREATEST(v_max, 1),
    v_max > 0
  );
END $$;

CREATE OR REPLACE FUNCTION public.generate_customer_id()
RETURNS TEXT
LANGUAGE plpgsql
AS $$
DECLARE
  v_candidate TEXT;
BEGIN
  LOOP
    v_candidate := 'VTC-' || nextval('public.customer_id_seq')::TEXT;

    EXIT WHEN NOT EXISTS (
      SELECT 1
      FROM public.customers
      WHERE customer_id = v_candidate
    );
  END LOOP;

  RETURN v_candidate;
END;
$$;
