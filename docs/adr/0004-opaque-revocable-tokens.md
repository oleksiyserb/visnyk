# Credentials are opaque, stored hashed, and revocable — not JWTs

A Server Admin must be able to cut off a Member, an Installation or a Publisher and have
it take effect immediately. A self-contained JWT cannot be withdrawn before it expires,
and the usual workaround — a short expiry plus a revocation list — is a denylist database
lookup on every request, which is what a database-backed opaque token already is, minus
the false sense of statelessness.

Tokens are therefore random opaque strings, stored as hashes, carrying a type prefix
(`vsnk_m_`, `vsnk_i_`, `vsnk_ci_`) so a leaked credential is identifiable on sight and
can be matched by secret scanners.

## Consequences

Every authenticated request costs one indexed lookup, which also gives us `last_used_at`
for free and therefore real answers to "which Installations are still alive". Offline
tolerance cannot come from long-lived tokens, so it comes from the Manifest instead: a
client caches the last valid Manifest and stays entitled until its `expires_at`, bounded
by the Product's Offline Grace.
