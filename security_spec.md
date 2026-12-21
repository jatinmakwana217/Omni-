# ForgeRunner Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **Identity Ownership**: Every document in `repositories`, `runnerImages`, `runnerPools`, `workflowRuns`, and `securityPolicies` must carry an `ownerId` strictly equal to `request.auth.uid` on creation and immutable across all updates.
2. **Verified Users Only**: All writes require `request.auth != null && request.auth.token.email_verified == true`.
3. **PII Isolation**: `/users/{userId}` documents contain operator email addresses and are readable/writable exclusively by `userId == request.auth.uid` or a verified admin.
4. **Relational Integrity**: A `workflowRuns` document cannot be created unless its referenced `poolId` exists in `/runnerPools/{poolId}` and belongs to the same owner (or admin).
5. **Terminal State Locking**: Once a `workflowRuns` document reaches `succeeded`, `failed`, or `cancelled`, non-admin updates are permanently rejected.
6. **Temporal Integrity**: `createdAt` must equal `request.time` on creation and remain immutable on update; `updatedAt` must equal `request.time` on both creation and update.
7. **Strict Schema & Bounds**: Every string field has explicit min/max length bounds; `runnerImages.tools` is capped at 16 items; `runnerPools.minReplicas <= runnerPools.maxReplicas` and bounded within `[0, 500]`; shadow/extra keys are rejected on both create and update.

## 2. The "Dirty Dozen" Payloads (All Must Return PERMISSION_DENIED)
1. **Identity Spoofing**: Creating `/repositories/repo1` with `ownerId: "victim-uid"` while signed in as `"attacker-uid"`.
2. **Shadow Field Injection**: Creating `/runnerImages/img1` with an extra undocumented field `isAdminApproved: true`.
3. **Unverified Email Bypass**: Attempting any write when `request.auth.token.email_verified == false`, even if `email` matches the admin address.
4. **PII Blanket Read**: Reading `/users/victim-uid` while signed in as `"attacker-uid"`.
5. **Orphaned Workflow Run**: Creating `/workflowRuns/run1` referencing a non-existent `poolId: "ghost-pool"`.
6. **Cross-Tenant Pool Hijack**: Creating `/workflowRuns/run2` referencing a `poolId` owned by `"victim-uid"`.
7. **Terminal Run Tampering**: Updating a `workflowRuns` document whose `status` is already `"succeeded"` to alter `logExcerpt` or `status`.
8. **ID Poisoning**: Creating `/runnerPools/` with a 200-character document ID containing special characters (`../../etc`).
9. **Array Overflow**: Creating `/runnerImages/img2` with 25 items in `tools` (exceeding max 16) or non-string element `tools: [123]`.
10. **Client Timestamp Forgery**: Creating `/securityPolicies/pol1` with a backdated client timestamp instead of `request.time`.
11. **Immutable Owner Reassignment**: Updating `/runnerPools/pool1` to change `ownerId` or `createdAt`.
12. **Unscoped List Scraping**: Listing `/repositories` without filtering to `ownerId == request.auth.uid` (when other users' docs exist).
