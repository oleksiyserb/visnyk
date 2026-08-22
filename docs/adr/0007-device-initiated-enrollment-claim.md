# A pending Enrollment is claimed by the machine that applied, using a locally generated secret

A Product may be configured to need no password at all: the person types a login, and an
admin later decides whether to let them in. That leaves an obvious hole — once the admin
approves, anyone who knows the login could collect the credential first.

So the client generates a random secret locally at registration and sends only its hash.
After approval, the credential is released only to a caller that can present the original
secret. Nothing has to be typed, nothing is emailed, and the login alone is worthless to
anyone but the machine that applied.

## Considered options

A one-time code shown to the admin and read out to the person was rejected: it works, but
it puts a manual step between approval and access for every single user, and admins would
route it through chat, which is where credentials go to leak.

## Consequences

Reinstalling on a new machine means enrolling again and being approved again, because the
claim secret never left the first one. For a Product where that is too much friction, the
answer is to turn on passwords — not to weaken this path.
