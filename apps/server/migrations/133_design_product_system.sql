-- The only editor so far creates FS62 fabric designs. The seed uses a code,
-- while the existing installation stores the Chinese name as the item value.
-- Resolve once per installation and keep the ID even if the dictionary is relabelled.
DO $$
DECLARE
  system_id uuid;
BEGIN
  SELECT i.id INTO STRICT system_id
  FROM dictionary_items i JOIN dictionaries d ON d.id = i.dictionary_id
  WHERE d.code = 'product_system' AND i.item_value IN ('fs62_fabric', 'FS62布框');

  -- BOM, rendering and model jobs can create the record before the editor saves it.
  EXECUTE format(
    'ALTER TABLE design_records ADD COLUMN product_system_id uuid NOT NULL DEFAULT %L REFERENCES dictionary_items(id) ON DELETE RESTRICT',
    system_id
  );
EXCEPTION
  WHEN NO_DATA_FOUND OR TOO_MANY_ROWS THEN
    RAISE EXCEPTION 'Expected exactly one FS62 fabric product system before migrating design records';
END $$;

CREATE INDEX design_records_product_system_id_idx ON design_records(product_system_id);
