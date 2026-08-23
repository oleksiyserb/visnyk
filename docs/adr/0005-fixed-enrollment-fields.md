# Enrollment collects a fixed catalogue of fields, not admin-defined ones

Product Admins choose which details to collect from Members, but only from a fixed
catalogue — email, company, phone — with per-Product `collect` and `required` flags.
There is no form builder.

Admin-defined fields sound like a small feature and are not: they pull in a form
renderer, schema versioning, data migration when a schema changes, and per-locale field
labels. That is a product inside the product, and this one is maintained by a single
person.

## Changing the catalogue is a data migration

Amended when `fullName` was dropped, because the cost was not where it looked.

A Product's policy is stored as `jsonb` behind a TypeScript cast, so nothing validates it
on the way out of the database. Removing a field from the catalogue therefore breaks
nothing on read — every page still renders — and breaks the *next save*, because the
policy is validated on the way in and the stored value now names a field the enum has
never heard of. The administrator sees a generic validation failure on a page they did
not change, for a Product they may not have touched in months.

Adding a field is free. Removing or renaming one means an accompanying migration that
strips it from every stored `collectFields` and `requiredFields`, and that migration is
part of the same change, not a follow-up.
