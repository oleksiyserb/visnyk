# Object storage keeps artifacts; local disk keeps uploads in flight

[ADR-0003](0003-filesystem-storage-with-driver-seam.md) put every file behind a
`StorageDriver` so the filesystem could be swapped for object storage. This is that swap,
and it does not go all the way.

## S3 cannot append, and a resumable upload is nothing but appends

The interface has `append(key, offset, data)`. A 2 GB installer arrives in chunks, each
continuing where the last stopped, and either side may drop and resume. That is the shape
the interface has because that is the shape the problem has.

S3 has no append. Its answer is multipart upload, which is a different shape: parts are
numbered rather than positioned, every part but the last must be at least 5 MB, and the
upload id has to be carried between requests -- state the driver has nowhere to keep.
Bending `append` into it means either a 5 MB floor on chunk size that callers must respect
without being able to see it, or a sidecar object holding the upload id, which is a second
source of truth for the same upload.

So the crossing happens later, at the one call that already means _this file is finished_.

## Where each byte lives

|                 |                                                      |
| --------------- | ---------------------------------------------------- |
| `incoming/…`    | local disk, always, whatever the durable store is    |
| everything else | object storage when configured, local disk otherwise |

`StagedStorage` composes the two and the prefix is the whole rule. `move()` is the single
crossing: the staged file is uploaded and then dropped. Nothing else changes -- the hash
check still runs over the staged bytes before they go anywhere, because the check is what
decides whether they may.

The cost is honest and worth stating: **the machine running Visnyk needs scratch space for
uploads in flight**, not for the library. One release being published, not every release
ever published.

## Downloads become redirects

`X-Accel-Redirect` hands a local path to nginx. There is no equivalent when the bytes are
somewhere else, so a download to object storage answers `302` to a presigned URL -- signed
for one object and one moment, fetched directly, never through this process.

The signed download URL of [ADR-0003](0003-filesystem-storage-with-driver-seam.md) still
does the deciding. A reader presents ours, we check entitlement, and only then do they get
a URL to the object. Two signatures, two purposes: the first says who may, the second says
what and until when.

## SigV4 by hand, and no SDK

The AWS SDK is larger than this server. The signature is four HMACs and a canonical string,
and every self-hosted target speaks it: SeaweedFS, Garage, MinIO. It is written to the
published specification, checked against the AWS test-suite vectors, and then exercised
against a real SeaweedFS with signature verification switched on -- because the only thing
worth knowing about a signer is whether the other side agrees with it.

## Considered options

**Multipart all the way, with the upload id in a sidecar object.** No staging disk at all,
which is the tidier deployment. It puts the state of an upload in two places that can
disagree, and imposes a minimum chunk size the interface cannot express. Worth revisiting
if the staging disk ever becomes the constraint.

**Buffer the whole artifact in memory and PUT it once.** Simplest by far, and fine until
somebody publishes an installer bigger than the box.

**Keep the filesystem and mount object storage.** No code at all. It moves the problem to
whoever operates the server, and makes correctness depend on a FUSE layer nobody tests.
