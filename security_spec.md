# Firestore Security Specification (`security_spec.md`)

## 1. Data Invariants
1. **Identity & PII Isolation**: `/users/{userId}` stores private account metadata (`email`, `displayName`, `ownerId`) and can only be read or written by the authenticated owner (`request.auth.uid == userId`).
2. **Verified Authentication**: Every create, update, and delete operation requires `request.auth != null` and `request.auth.token.email_verified == true`.
3. **Master Gate Enforcement**: Subcollections (`/users/{userId}/sync/preferences` and `/users/{userId}/customStations/{stationId}`) require the parent `/users/{userId}` document to exist with `ownerId == request.auth.uid`.
4. **Strict Keys & Immutability**: Documents forbid extra ghost keys (`keys().hasAll` + `keys().hasOnly`), require `ownerId == request.auth.uid`, enforce immutable `ownerId` and `createdAt`, and validate server timestamps (`request.time`).
5. **Bounded Payloads**: Arrays (`favorites` <= 300, `recents` <= 20) and strings (`name`, `url`, `logo`, `city`, `tags`, `email`, `displayName`) enforce explicit `.size()` ceilings and ID regex guards.

## 2. The "Dirty Dozen" Attack Payloads (All Must Return `PERMISSION_DENIED`)
1. Unauthenticated read of `/users/uidA` or `/users/uidA/sync/preferences`.
2. Cross-user read/list of `/users/uidA/customStations` by authenticated `uidB`.
3. Unverified email user (`email_verified == false`) attempting to create `/users/uidA`.
4. Identity spoofing: `uidB` creating `/users/uidB` with `ownerId: "uidA"`.
5. Ghost field ("Shadow Update") on `preferences`: adding `isAdmin: true` or `role: "superadmin"`.
6. Ghost field on `customStations`: adding `verified: true` during `update`.
7. Client timestamp forgery: creating `customStations` with `createdAt` set to a past client timestamp instead of `serverTimestamp()`.
8. Immortal field tampering: updating `customStations` while changing `createdAt` or `ownerId`.
9. Path ID poisoning: creating `customStations` with a 200-char ID or invalid characters (`../bad`).
10. Unbounded array attack: setting `favorites` with 301 items or a non-string first element `[123]`.
11. Invalid URL protocol in `customStations`: setting `url: "javascript:alert(1)"`.
12. Unscoped list query on `customStations` without `where('ownerId', '==', uid)`.
