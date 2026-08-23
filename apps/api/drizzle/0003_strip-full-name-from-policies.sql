-- fullName has left the enrollment catalogue. A stored policy still naming it is not
-- rejected on read -- the column is jsonb behind a TypeScript cast, not a validated type --
-- but the first attempt to save that Product's settings sends it back and is refused,
-- leaving an administrator unable to change anything on the page.
UPDATE "products"
SET "enrollment_policy" = jsonb_set(
  jsonb_set(
    "enrollment_policy",
    '{collectFields}',
    COALESCE(
      (SELECT jsonb_agg(f) FROM jsonb_array_elements("enrollment_policy" -> 'collectFields') AS f
       WHERE f <> '"fullName"'::jsonb),
      '[]'::jsonb
    )
  ),
  '{requiredFields}',
  COALESCE(
    (SELECT jsonb_agg(f) FROM jsonb_array_elements("enrollment_policy" -> 'requiredFields') AS f
     WHERE f <> '"fullName"'::jsonb),
    '[]'::jsonb
  )
)
WHERE "enrollment_policy" -> 'collectFields' @> '"fullName"'
   OR "enrollment_policy" -> 'requiredFields' @> '"fullName"';
