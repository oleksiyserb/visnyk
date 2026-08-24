# The identity provider vouches, instead of the applicant

An internal Product admits staff through `autoApproveEmailDomains`: type an address ending
in `@company.example` and you are approved. Nothing checks that the address is yours. The
protection is that an outsider does not know the Product slug, which is a secret in a URL,
not an identity.

Single sign-on replaces the claim with a vouching. The client sends a person to the company
identity provider, which returns a signed token saying who they are, and Visnyk believes
the signature rather than the typing.

## Authentication and approval stay separate

Signing in and being allowed in are different questions, and conflating them is how an
identity provider ends up deciding who may install what.

The identity provider answers **who this is**. The Product's enrollment policy still
answers **whether they may have it** — the same policy, unchanged, applied to an email
that is now verified rather than declared. `autoApproveEmailDomains` becomes what its name
always claimed, and a Product that requires approval still requires it.

Contractors outside the domain enrol by hand exactly as before. Sign-in by password is not
removed; the two are alternatives, and a Product may offer either or both.

## The client talks to the provider, not through Visnyk

Authorization code with PKCE, redirecting to a loopback address, per RFC 8252. The
application opens the system browser, the provider redirects to `http://127.0.0.1:<port>`,
and the application exchanges the code itself.

Visnyk never sees the authorization code and holds no client secret. It receives the **ID
token** and verifies it: signature against the provider's published keys, issuer, audience,
expiry, and the nonce the client generated. Only then does it read the email claim, and
only if the provider marked it verified.

The alternative — Visnyk brokering the flow — needs a confidential client and a redirect
back through a server that native applications cannot reach without a public callback.
That is more moving parts to hold one secret nobody needed to hold.

## Configured once, opted into per Product

One company, one instance (ADR-0001), one identity provider: issuer, client id and the
discovery document live in the server's configuration. A Product then opts in with
`allowOidc`, because an external Product has no business pointing customers at the staff
directory.

The provider's signing keys are fetched from its JWKS endpoint and cached until they are
needed and missing, which is what a key rotation looks like from here.

## One person, one account

An address that already belongs to a password account signs in to **that** account. Email
is the identity, and a second account for the same person would split their Enrollments,
their Installations and their history.

That does mean the identity provider can reach an account somebody set a password on. It
is the provider the company already trusts to say who works there; if it is compromised,
the accounts it can reach are the smaller problem. It is recorded in the audit log either
way, and a Server Admin account is refused: staff sign in to the console with a password
and a second factor, which is a deliberate second lock on the thing that administers
everything.

## Considered options

**SAML** is what some companies still run. It is XML, its signature rules have a long
history of parser-differential bugs, and every provider worth using speaks OIDC too.

**Trusting an email the client says the provider verified** requires no token verification
at all and is worth naming only to reject: it is exactly the self-declared address this
ADR exists to stop trusting.

**A per-Product identity provider** would let each Product point at a different directory.
Nothing here needs it, and it multiplies the configuration that has to be right for the
security property to hold.
