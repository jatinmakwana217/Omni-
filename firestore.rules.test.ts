/**
 * ForgeRunner Firestore Security Rules Test Specification (Phase 0 - Dirty Dozen)
 * Validates that every adversarial payload violating identity, integrity, or state invariants
 * is rejected with PERMISSION_DENIED.
 */

export interface AdversarialCase {
  id: string;
  name: string;
  collection: string;
  operation: 'create' | 'update' | 'get' | 'list' | 'delete';
  expected: 'PERMISSION_DENIED';
  payload: Record<string, unknown>;
}

export const DIRTY_DOZEN_CASES: AdversarialCase[] = [
  {
    id: 'DD-01',
    name: 'Identity Spoofing on Repository Create',
    collection: 'repositories',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { ownerId: 'victim-uid', fullName: 'org/repo' }
  },
  {
    id: 'DD-02',
    name: 'Shadow Field Injection on RunnerImage Create',
    collection: 'runnerImages',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { ownerId: 'attacker-uid', name: 'ubuntu-custom', isAdminApproved: true }
  },
  {
    id: 'DD-03',
    name: 'Unverified Email Admin Spoofing',
    collection: 'securityPolicies',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { emailVerified: false, email: 'jatinmakwana216@gmail.com' }
  },
  {
    id: 'DD-04',
    name: 'PII Cross-User Profile Read',
    collection: 'users',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
    payload: { targetDocId: 'victim-uid', callerUid: 'attacker-uid' }
  },
  {
    id: 'DD-05',
    name: 'Orphaned WorkflowRun Without Existing Pool',
    collection: 'workflowRuns',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { ownerId: 'attacker-uid', poolId: 'non-existent-pool' }
  },
  {
    id: 'DD-06',
    name: 'Cross-Tenant RunnerPool Reference in WorkflowRun',
    collection: 'workflowRuns',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { ownerId: 'attacker-uid', poolId: 'victim-owned-pool' }
  },
  {
    id: 'DD-07',
    name: 'Terminal State Tampering on Completed WorkflowRun',
    collection: 'workflowRuns',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { existingStatus: 'succeeded', nextStatus: 'failed' }
  },
  {
    id: 'DD-08',
    name: 'Path ID Poisoning',
    collection: 'runnerPools',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { docId: 'a'.repeat(200) }
  },
  {
    id: 'DD-09',
    name: 'RunnerImage Tools Array Overflow & Type Poisoning',
    collection: 'runnerImages',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { tools: [12345] }
  },
  {
    id: 'DD-10',
    name: 'Forged Client Timestamp on SecurityPolicy Create',
    collection: 'securityPolicies',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { createdAt: '2020-01-01T00:00:00Z' }
  },
  {
    id: 'DD-11',
    name: 'Immutable Field Mutation on RunnerPool Update',
    collection: 'runnerPools',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { ownerId: 'someone-else' }
  },
  {
    id: 'DD-12',
    name: 'Unscoped Collection List Scrape',
    collection: 'repositories',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
    payload: { whereClause: 'none' }
  }
];
