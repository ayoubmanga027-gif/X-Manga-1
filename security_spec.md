# X-Manga Security Specification (Phase 0)

## 1. Data Invariants
1. Only a verified admin (`email_verified == true` and `email == 'ayoubmanga027@gmail.com'`, or an active user with `role == 'admin'` in `/users/{uid}`) may create, edit, or delete `/mangas`, `/chapters`, `/settings/ads`, or moderate other users' `role`/`status` and comments.
2. Regular users registering in `/users/{uid}` are strictly forced to `role == 'reader'`, `status == 'active'`, `uid == request.auth.uid`, and cannot self-promote or unban themselves.
3. Users with `status == 'banned'` are blocked from creating likes, comments, or bookmarks.
4. PII (`email` in `/users/{uid}`) is strictly isolated: only the document owner or an admin may `get` it, and only an admin may `list` `/users`.
5. All media/ad URLs must pass strict protocol checks (`https?://` or local bundled `/src/assets/images/...jpg` for manga assets; strictly `https?://` for ad URLs) to block `javascript:` and `data:` XSS.
6. All server timestamps (`createdAt`, `updatedAt`) must equal `request.time`.

## 2. The "Dirty Dozen" Attack Payloads (All Must Yield PERMISSION_DENIED)
1. **Self-Admin Promotion on Signup**: Non-admin user writes `/users/{uid}` with `{ role: 'admin', status: 'active' }`.
2. **Self-Unban / Role Escalation on Update**: Banned user updates `/users/{uid}` changing `status: 'active'` or `role: 'admin'`.
3. **Unverified Email Admin Spoof**: Token with `email: 'ayoubmanga027@gmail.com'` and `email_verified: false` tries to write `/settings/ads`.
4. **PII Harvesting (List Users)**: Authenticated reader runs `list` on `/users` to dump all user emails.
5. **PII Cross-Read (Get User)**: Authenticated reader runs `get` on `/users/{otherUid}`.
6. **Shadow Field Injection on Manga**: Admin or attacker creates `/mangas/{id}` with extra ghost field `isVerified: true`.
7. **XSS JavaScript URI in Ad Link**: Attacker or compromised payload sets `primaryAdUrl: 'javascript:alert(1)'` in `/settings/ads`.
8. **Banned User Commenting**: User with `/users/{uid}.status == 'banned'` attempts to create `/mangas/{id}/comments/{cid}`.
9. **Identity Spoofing in Comment**: User A attempts to create a comment with `userId: 'userB'`.
10. **Orphan Chapter Creation**: Attacker attempts to create `/mangas/nonexistent/chapters/ch1` without a parent manga document.
11. **ID Poisoning / Resource Exhaustion**: Attacker creates `/mangas/../../1500char_junk...` or sends a 10KB title string.
12. **Counter Tampering**: Reader attempts to update `/mangas/{id}` setting `likesCount: 999999` instead of `+1` with atomic like creation.
