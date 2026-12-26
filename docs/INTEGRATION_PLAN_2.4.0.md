# CNC Plus WPA 2.4.0 — Integration Workstream

**Status:** integration in progress; not a release candidate.  
**Target branch:** `integration/2.4.0-release-prep`  
**Protected baseline:** `main` (left unchanged).

## Baseline and source comparison

- GitHub default branch currently reports version **1.0.6** in both root and server package manifests.
- Local source archive `cnc-plus-wpa-2.4.0-github.zip` contains **107 files / 1,798,139 uncompressed bytes**.
- The current GitHub `main` tree contains **98 files** and an Android Gradle project layout that differs from the supplied 2.4.0 archive.
- Therefore this is not a simple fast-forward: the 2.4.0 source must be imported as a coherent tree and reviewed for intentional deletions/renames before merge.
- The integration branch was created from the current `main` commit; no changes were pushed to `main`.

## Local verification of supplied 2.4.0 source

- `npm test`: PASS (server, merge, access, sessions, RU/UK, sync queue and retry suites).
- JavaScript syntax scan (`js`, `server`, `test`): PASS.
- Root and server package versions: both **2.4.0** in the prepared working copy.
- Prototype APK ZIP integrity: PASS.
- APK JAR signature verification: partial only; `apksigner` is not available in the current environment. Android v2/v3 signature and device runtime remain unverified.
- No physical Android installation test has been performed.

## Findings requiring remediation or explicit acceptance

### P0 — before public release

1. Client-side default accounts use predictable PINs (`0000`, `1111`, `2222`) and persist PIN values in browser local storage. Replace demo credentials with first-run administrator setup and a versioned credential migration; do not silently invalidate existing installations.
2. The API accepts credentials from the URL query parameter as well as the `x-key` header. Migrate all callers to headers, deprecate query credentials, and ensure logs/exports never expose secrets.
3. Authentication and authorization need server-authoritative session semantics; browser-only PIN checks must not be treated as a security boundary.
4. Verify CORS allow-list behavior against production deployment origins and reject wildcard or overly broad configuration.
5. Confirm the source archive, Android assets, and build inputs are identical or document each intentional generated-file difference.

### P1 — release hardening

- Add CI gates for tests, syntax, dependency inventory, secret scanning, and Android build.
- Add backup/restore, concurrent multi-device sync, offline recovery, and Telegram authorization integration tests.
- Validate release APK signing with Android `apksigner` and install/run it on a real device.
- Confirm the Node server starts, persists state, restarts cleanly, and serves PWA assets with correct cache behavior.

## Release gates

A release may be considered only after:
- full 2.4.0 tree is imported and reviewed in this branch;
- all P0 items are fixed and covered by tests;
- GitHub Actions is green;
- PWA, server, Telegram, offline queue and concurrent sync checks pass;
- signed APK passes `apksigner` and device smoke tests;
- Release Notes and rollback/upgrade instructions are reviewed.

**Do not tag or publish 2.4.0 as a final release while any gate above remains open.**
