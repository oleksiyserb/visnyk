# Artifacts are stored on the local filesystem behind a StorageDriver seam

Artifacts range from 2 MB firmware images to 4 GB installers, and the application runtime
must never proxy those bytes. Rather than run an object store, Visnyk writes Artifacts to
a local directory and delegates the actual transfer to the reverse proxy via
`X-Accel-Redirect`: the application authorizes the request and returns a header, nginx
streams the file. This gives us S3-grade transfer behaviour with zero additional services
to operate, back up or patch.

MinIO — the obvious choice a year ago — was rejected: its community edition lost the
console in 2025, entered maintenance mode in December 2025, stopped publishing prebuilt
images, and its repository is now archived.

## Consequences

Storage is fronted by a `StorageDriver` interface with an S3-compatible implementation
alongside the filesystem one, so moving to SeaweedFS, Garage or a cloud bucket is a
configuration change. Backups are the operator's responsibility and must cover the
artifact directory and the database as one consistent unit.
