# Single-tenant deployment, no Organization entity

Visnyk is owned and operated by one company for its own Products. We deliberately do not
model an `Organization` above `Product`, because multi-tenancy would force every query,
every authorization check and every test to carry a tenant filter, where a single missed
filter is a cross-company data leak.

## Consequences

Serving a second company means running a second instance, not adding a row. To keep that
option cheap, every query is scoped by `productId` from the outset and no code path reads
across Products without an explicit Server Admin check — the same discipline
multi-tenancy would require, applied one level down.
