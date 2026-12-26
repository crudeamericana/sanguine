# Step 7 local declarative application framework

Authoring a widget creates an exact canonical manifest, source and widget artifact. The manifest binds both byte digests and the declared toolchain, explicit license and requested resource IDs. The host inspects a package, then the operator grants the exact manifest digest and sorted resource IDs. Neither a manifest nor a retrieved app can grant its own capabilities.

This protocol deliberately **cannot execute application code**. It is a bounded data-only widget language (literal text and named host-supplied read-only values), no JavaScript/HTML, URL fetches, arbitrary filesystem paths, shell, dynamic imports, external processes, secrets or provider calls. Therefore it does not pretend to sandbox arbitrary binaries. Future executable apps need an independently reviewed OS/process isolation boundary before admission. Trusted platform host remains responsible for supplying permitted data; this module does not independently decide whether data is sensitive.

The local store uses a private directory, private atomic state files with sync, a fail-closed mutation lock and immutable versions; disable/uninstall take effect on new render, rollback requires fresh explicit approval. Cap: 16 apps, 4 retained versions, 4 MiB local store, bounded manifests/source/artifacts/blocks/values. This is not encrypted storage and packages should contain no secrets. Store owner and OS are trusted; same-user hostile processes are outside this boundary. Public catalog signatures/federation and general-purpose executable apps are later gates.

Run `node --test packages/app-framework/*.test.mjs`. Native Blood compilation comes in Steps 8–9; `blood@0.0.23` metadata identifies source format, not proof that source has been compiled or reviewed.
