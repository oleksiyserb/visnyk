# Enrollment collects a fixed catalogue of fields, not admin-defined ones

Product Admins choose which details to collect from Members, but only from a fixed
catalogue — email, full name, company, phone — with per-Product `collect` and `required`
flags. There is no form builder.

Admin-defined fields sound like a small feature and are not: they pull in a form
renderer, schema versioning, data migration when a schema changes, and per-locale field
labels. That is a product inside the product, and this one is maintained by a single
person.
