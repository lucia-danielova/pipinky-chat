# Security Specification — Mediačný priestor

## 1. Data Invariants

1. **Master Gate (Membership Isolation):** No user may read `/cases/{caseId}` or read/write any subcollection (`/members`, `/messages`, `/agreements`) unless `/cases/{caseId}/members/{request.auth.uid}` exists.
2. **Cryptographic Join Proof:** A user can only create `/cases/{caseId}/members/{request.auth.uid}` if `incoming().joinProof == getAfter(/cases/{caseId}).data.joinKey` and `incoming().participantName` is listed in the case's `participants` array.
3. **Atomic Room Creation:** Creating `/cases/{caseId}` requires both `/cases/{caseId}/members/{request.auth.uid}` and `/case_invites/{caseCode}` to exist after the batch (`existsAfter`), preventing orphaned rooms.
4. **No Collection Enumeration:** Listing `/cases` or `/case_invites` is unconditionally denied (`allow list: if false`).
5. **Verified Identity & Immutability:** Every write requires `request.auth != null && request.auth.token.email_verified == true`, strictly enforces `authorUid`/`creatorUid`/`uid == request.auth.uid`, pins `createdAt`/`updatedAt == request.time`, and freezes immutable fields (`id`, `caseId`, `caseCode`, `joinKey`, `creatorUid`, `createdAt`, `proposalText`).
6. **Terminal State Locking:** Agreements in `/cases/{caseId}/agreements/{agreementId}` can only be updated while `existing().status == 'pending'`. Once `'accepted'` or `'rejected'`, no further updates are permitted.
7. **Immutable Messages:** Documents in `/cases/{caseId}/messages/{messageId}` forbid all `update` operations.

## 2. The "Dirty Dozen" Attack Payloads (All Must Return PERMISSION_DENIED)

1. **Unverified / Unauthenticated Read:** Unauthenticated client attempts `get` on `/case_invites/MED-A1B2C3` or `/cases/{caseId}`.
2. **Collection Scraping:** Authenticated user attempts `list` on `/case_invites` or `/cases`.
3. **Forged Membership Without Password:** Authenticated non-member attempts `create` on `/cases/{caseId}/members/{attackerUid}` with wrong `joinProof`.
4. **Cross-Member Hijacking:** Authenticated user attempts `create` on `/cases/{caseId}/members/{victimUid}` where `memberUid != request.auth.uid`.
5. **Unlisted Participant Name:** User with valid `joinProof` attempts `create` on `/cases/{caseId}/members/{uid}` with `participantName: "Admin"` not in `case.participants`.
6. **Non-Member Message Injection:** Non-member attempts `create` on `/cases/{caseId}/messages/{msgId}`.
7. **Message Impersonation (Identity Spoofing):** Member attempts `create` on `/cases/{caseId}/messages/{msgId}` with `authorUid: "other-uid"`.
8. **Shadow Field Injection:** Member attempts `update` on `/cases/{caseId}` including extra ghost field `{ "isAdmin": true }`.
9. **Immutable Key Tampering:** Member attempts `update` on `/cases/{caseId}` trying to overwrite `joinKey` or `creatorUid`.
10. **Terminal Agreement Re-opening:** Member attempts `update` on an `'accepted'` agreement to reset `status: "pending"`.
11. **Backdated Timestamp Forgery:** Member attempts `create` on `/cases/{caseId}/messages/{msgId}` with client-forged `createdAt` instead of `request.time`.
12. **Resource / ID Poisoning:** Attacker attempts `create` with a 200-char document ID or a 5000-char `message` string (> 2000 max) or > 8 participants.
