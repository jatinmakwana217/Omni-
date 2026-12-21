import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
  signInWithGoogle,
  signOutUser,
} from '../lib/firebase';
import { generateDockerfile } from '../lib/generators';
import {
  clampNumber,
  clampText,
  IMAGE_NAME_REGEX,
  makeSafeDocId,
  POOL_LABEL_REGEX,
  REPO_FULLNAME_REGEX,
  sanitizeSlug,
} from '../lib/validation';
import type {
  RepositoryRecord,
  RunnerImageRecord,
  RunnerPoolRecord,
  SecurityPolicyRecord,
  UserProfile,
  WorkflowRunRecord,
} from '../types/runner';

interface WorkspaceContextValue {
  authReady: boolean;
  user: User | null;
  profile: UserProfile | null;
  loadingData: boolean;
  repositories: RepositoryRecord[];
  runnerImages: RunnerImageRecord[];
  runnerPools: RunnerPoolRecord[];
  workflowRuns: WorkflowRunRecord[];
  securityPolicies: SecurityPolicyRecord[];
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
  updateOrgName: (orgName: string) => Promise<void>;
  initializeStarterWorkspace: () => Promise<void>;
  addRepository: (input: {
    fullName: string;
    orgName: string;
    description: string;
    defaultBranch: string;
    language: string;
    visibility: 'public' | 'private' | 'internal';
    stars: number;
    defaultPoolId: string;
    defaultImageId: string;
    oidcEnabled: boolean;
    requireApproval: boolean;
    workflowCount: number;
  }) => Promise<string>;
  updateRepository: (
    repoId: string,
    updates: Partial<
      Pick<
        RepositoryRecord,
        | 'description'
        | 'defaultBranch'
        | 'language'
        | 'visibility'
        | 'stars'
        | 'defaultPoolId'
        | 'defaultImageId'
        | 'oidcEnabled'
        | 'requireApproval'
        | 'workflowCount'
      >
    >
  ) => Promise<void>;
  deleteRepository: (repoId: string) => Promise<void>;
  addRunnerImage: (input: {
    name: string;
    tag: string;
    baseImage: string;
    architecture: 'amd64' | 'arm64' | 'multi-arch';
    registry: string;
    tools: string[];
    setupScript: string;
    hardeningProfile: 'rootless-strict' | 'ephemeral-microvm' | 'privileged-dind';
    ephemeralOnly: boolean;
    dockerfile: string;
  }) => Promise<string>;
  updateRunnerImage: (
    imageId: string,
    updates: Partial<
      Pick<
        RunnerImageRecord,
        | 'name'
        | 'tag'
        | 'baseImage'
        | 'architecture'
        | 'registry'
        | 'tools'
        | 'setupScript'
        | 'hardeningProfile'
        | 'ephemeralOnly'
        | 'dockerfile'
      >
    >
  ) => Promise<void>;
  deleteRunnerImage: (imageId: string) => Promise<void>;
  addRunnerPool: (input: {
    name: string;
    label: string;
    provider: 'kubernetes-arc' | 'firecracker-vm' | 'docker-swarm' | 'bare-metal';
    architecture: 'amd64' | 'arm64';
    vcpu: number;
    memoryGb: number;
    diskGb: number;
    gpuType: string;
    minReplicas: number;
    maxReplicas: number;
    activeReplicas: number;
    scaleToZero: boolean;
    cooldownSec: number;
    ephemeral: boolean;
    repoScope: 'all-org-repos' | 'selected-repos' | 'public-only';
    imageId: string;
    status: 'active' | 'paused' | 'draining';
  }) => Promise<string>;
  updateRunnerPool: (
    poolId: string,
    updates: Partial<
      Pick<
        RunnerPoolRecord,
        | 'name'
        | 'label'
        | 'provider'
        | 'architecture'
        | 'vcpu'
        | 'memoryGb'
        | 'diskGb'
        | 'gpuType'
        | 'minReplicas'
        | 'maxReplicas'
        | 'activeReplicas'
        | 'scaleToZero'
        | 'cooldownSec'
        | 'ephemeral'
        | 'repoScope'
        | 'imageId'
        | 'status'
      >
    >
  ) => Promise<void>;
  deleteRunnerPool: (poolId: string) => Promise<void>;
  createWorkflowRun: (input: {
    repoFullName: string;
    branch: string;
    commitSha: string;
    workflowName: string;
    poolId: string;
    poolName: string;
    imageName: string;
    trigger: 'manual' | 'push' | 'pull_request' | 'schedule' | 'deployment';
    oidcVerified: boolean;
    runnerNode: string;
  }) => Promise<string>;
  completeWorkflowRun: (
    runId: string,
    updates: {
      status: 'succeeded' | 'failed' | 'cancelled';
      commitSha: string;
      oidcVerified: boolean;
      durationSec: number;
      runnerNode: string;
      stepsSummary: string;
      logExcerpt: string;
    }
  ) => Promise<void>;
  deleteWorkflowRun: (runId: string) => Promise<void>;
  addSecurityPolicy: (input: {
    name: string;
    category: 'oidc' | 'isolation' | 'registry' | 'approval' | 'network';
    enforcement: 'enforce' | 'audit';
    scope: string;
    description: string;
    enabled: boolean;
  }) => Promise<string>;
  updateSecurityPolicy: (
    policyId: string,
    updates: Partial<
      Pick<SecurityPolicyRecord, 'name' | 'category' | 'enforcement' | 'scope' | 'description' | 'enabled'>
    >
  ) => Promise<void>;
  deleteSecurityPolicy: (policyId: string) => Promise<void>;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

function sortByCreatedDesc<T extends { createdAt?: { toMillis?: () => number } | null }>(list: T[]): T[] {
  return [...list].sort((a, b) => {
    const am = a.createdAt?.toMillis ? a.createdAt.toMillis() : Date.now();
    const bm = b.createdAt?.toMillis ? b.createdAt.toMillis() : Date.now();
    return bm - am;
  });
}

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loadingData, setLoadingData] = useState(true);
  const [repositories, setRepositories] = useState<RepositoryRecord[]>([]);
  const [runnerImages, setRunnerImages] = useState<RunnerImageRecord[]>([]);
  const [runnerPools, setRunnerPools] = useState<RunnerPoolRecord[]>([]);
  const [workflowRuns, setWorkflowRuns] = useState<WorkflowRunRecord[]>([]);
  const [securityPolicies, setSecurityPolicies] = useState<SecurityPolicyRecord[]>([]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (!firebaseUser) {
        setProfile(null);
        setRepositories([]);
        setRunnerImages([]);
        setRunnerPools([]);
        setWorkflowRuns([]);
        setSecurityPolicies([]);
        setLoadingData(false);
      }
    });
    return unsub;
  }, []);

  const uid = user?.uid ?? null;

  // Ensure user profile exists on sign-in
  useEffect(() => {
    if (!authReady || !uid || !user) return;
    let active = true;

    async function ensureProfile() {
      const path = `users/${uid}`;
      try {
        const ref = doc(db, 'users', uid!);
        const snap = await getDoc(ref);
        if (!active) return;
        if (snap.exists()) {
          setProfile({ id: snap.id, ...(snap.data() as Omit<UserProfile, 'id'>) });
        } else {
          const email = clampText(user!.email || 'operator@organization.dev', 200);
          const displayName = clampText(user!.displayName || email.split('@')[0] || 'Operator', 120);
          const defaultOrg = sanitizeSlug(email.split('@')[0] || 'acme-org', 'acme-org');
          const payload = {
            uid: uid!,
            displayName,
            email,
            orgName: defaultOrg,
            seeded: false,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          await setDoc(ref, payload);
          if (!active) return;
          setProfile({
            id: uid!,
            uid: uid!,
            displayName,
            email,
            orgName: defaultOrg,
            seeded: false,
          });
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.GET, path);
      }
    }

    ensureProfile();
    return () => {
      active = false;
    };
  }, [authReady, uid, user]);

  // Attach scoped, bounded live listeners only when authenticated
  useEffect(() => {
    if (!authReady || !uid) return;
    setLoadingData(true);

    let loadedCount = 0;
    const markLoaded = () => {
      loadedCount += 1;
      if (loadedCount >= 5) {
        setLoadingData(false);
      }
    };

    const unsubRepos = onSnapshot(
      query(collection(db, 'repositories'), where('ownerId', '==', uid), limit(50)),
      (snap) => {
        const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<RepositoryRecord, 'id'>) }));
        setRepositories(sortByCreatedDesc(rows));
        markLoaded();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'repositories')
    );

    const unsubImages = onSnapshot(
      query(collection(db, 'runnerImages'), where('ownerId', '==', uid), limit(40)),
      (snap) => {
        const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<RunnerImageRecord, 'id'>) }));
        setRunnerImages(sortByCreatedDesc(rows));
        markLoaded();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'runnerImages')
    );

    const unsubPools = onSnapshot(
      query(collection(db, 'runnerPools'), where('ownerId', '==', uid), limit(40)),
      (snap) => {
        const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<RunnerPoolRecord, 'id'>) }));
        setRunnerPools(sortByCreatedDesc(rows));
        markLoaded();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'runnerPools')
    );

    const unsubRuns = onSnapshot(
      query(collection(db, 'workflowRuns'), where('ownerId', '==', uid), limit(50)),
      (snap) => {
        const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WorkflowRunRecord, 'id'>) }));
        setWorkflowRuns(sortByCreatedDesc(rows));
        markLoaded();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'workflowRuns')
    );

    const unsubPolicies = onSnapshot(
      query(collection(db, 'securityPolicies'), where('ownerId', '==', uid), limit(30)),
      (snap) => {
        const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SecurityPolicyRecord, 'id'>) }));
        setSecurityPolicies(sortByCreatedDesc(rows));
        markLoaded();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'securityPolicies')
    );

    return () => {
      unsubRepos();
      unsubImages();
      unsubPools();
      unsubRuns();
      unsubPolicies();
    };
  }, [authReady, uid]);

  const signIn = useCallback(async () => {
    await signInWithGoogle();
  }, []);

  const signOut = useCallback(async () => {
    await signOutUser();
  }, []);

  const updateOrgName = useCallback(
    async (orgName: string) => {
      if (!uid) return;
      const clean = clampText(orgName, 80) || 'acme-org';
      try {
        await updateDoc(doc(db, 'users', uid), {
          orgName: clean,
          updatedAt: serverTimestamp(),
        });
        setProfile((prev) => (prev ? { ...prev, orgName: clean } : prev));
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
      }
    },
    [uid]
  );

  // Explicit user-triggered starter workspace initialization (9 docs total, atomic batch)
  const initializeStarterWorkspace = useCallback(async () => {
    if (!uid) return;
    const batch = writeBatch(db);

    const imgNodeId = makeSafeDocId('img');
    const imgRustId = makeSafeDocId('img');
    const poolDefaultId = makeSafeDocId('pool');
    const poolArmId = makeSafeDocId('pool');
    const repo1Id = makeSafeDocId('repo');
    const repo2Id = makeSafeDocId('repo');
    const pol1Id = makeSafeDocId('pol');
    const pol2Id = makeSafeDocId('pol');
    const pol3Id = makeSafeDocId('pol');

    const nodeDockerfile = generateDockerfile({
      baseImage: 'ubuntu:24.04',
      architecture: 'multi-arch',
      tools: ['node-22', 'docker-dind', 'cosign', 'gh'],
      setupScript: 'corepack enable && npm install -g pnpm',
      hardeningProfile: 'ephemeral-microvm',
      ephemeralOnly: true,
    });

    const rustDockerfile = generateDockerfile({
      baseImage: 'debian:bookworm-slim',
      architecture: 'arm64',
      tools: ['rust-stable', 'go-1.24', 'kubectl', 'terraform'],
      setupScript: 'rustup target add aarch64-unknown-linux-musl',
      hardeningProfile: 'rootless-strict',
      ephemeralOnly: true,
    });

    batch.set(doc(db, 'runnerImages', imgNodeId), {
      ownerId: uid,
      name: 'ubuntu-24.04-fullstack',
      tag: '2026.1',
      baseImage: 'ubuntu:24.04',
      architecture: 'multi-arch',
      registry: 'ghcr.io/forgerunner',
      tools: ['node-22', 'docker-dind', 'cosign', 'gh'],
      setupScript: 'corepack enable && npm install -g pnpm',
      hardeningProfile: 'ephemeral-microvm',
      ephemeralOnly: true,
      dockerfile: nodeDockerfile,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'runnerImages', imgRustId), {
      ownerId: uid,
      name: 'debian-systems-arm64',
      tag: '1.24-musl',
      baseImage: 'debian:bookworm-slim',
      architecture: 'arm64',
      registry: 'ghcr.io/forgerunner',
      tools: ['rust-stable', 'go-1.24', 'kubectl', 'terraform'],
      setupScript: 'rustup target add aarch64-unknown-linux-musl',
      hardeningProfile: 'rootless-strict',
      ephemeralOnly: true,
      dockerfile: rustDockerfile,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'runnerPools', poolDefaultId), {
      ownerId: uid,
      name: 'Org Default Linux Burst',
      label: 'org-default-linux',
      provider: 'firecracker-vm',
      architecture: 'amd64',
      vcpu: 8,
      memoryGb: 16,
      diskGb: 80,
      gpuType: '',
      minReplicas: 0,
      maxReplicas: 40,
      activeReplicas: 2,
      scaleToZero: true,
      cooldownSec: 90,
      ephemeral: true,
      repoScope: 'all-org-repos',
      imageId: imgNodeId,
      status: 'active',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'runnerPools', poolArmId), {
      ownerId: uid,
      name: 'ARM64 Secure Deploy',
      label: 'arm64-prod-deploy',
      provider: 'kubernetes-arc',
      architecture: 'arm64',
      vcpu: 16,
      memoryGb: 32,
      diskGb: 160,
      gpuType: '',
      minReplicas: 1,
      maxReplicas: 24,
      activeReplicas: 1,
      scaleToZero: false,
      cooldownSec: 180,
      ephemeral: true,
      repoScope: 'all-org-repos',
      imageId: imgRustId,
      status: 'active',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'repositories', repo1Id), {
      ownerId: uid,
      fullName: 'vercel/next.js',
      orgName: 'vercel',
      description: 'The React Framework — connected via public GitHub API for cross-repo CI/CD verification.',
      defaultBranch: 'canary',
      language: 'JavaScript',
      visibility: 'public',
      stars: 131000,
      defaultPoolId: poolDefaultId,
      defaultImageId: imgNodeId,
      oidcEnabled: true,
      requireApproval: false,
      workflowCount: 12,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'repositories', repo2Id), {
      ownerId: uid,
      fullName: 'kubernetes/kubernetes',
      orgName: 'kubernetes',
      description: 'Production-grade container scheduling and management system.',
      defaultBranch: 'master',
      language: 'Go',
      visibility: 'public',
      stars: 114000,
      defaultPoolId: poolArmId,
      defaultImageId: imgRustId,
      oidcEnabled: true,
      requireApproval: true,
      workflowCount: 8,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'securityPolicies', pol1Id), {
      ownerId: uid,
      name: 'Short-Lived OIDC Token Federation',
      category: 'oidc',
      enforcement: 'enforce',
      scope: 'All organization repositories',
      description: 'Mint 5-minute repository-scoped OIDC JWTs instead of static cloud credentials during deployments.',
      enabled: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'securityPolicies', pol2Id), {
      ownerId: uid,
      name: 'Ephemeral Single-Job MicroVM Isolation',
      category: 'isolation',
      enforcement: 'enforce',
      scope: 'All runner pools',
      description: 'Destroy runner VM and zero scratch volumes immediately after every workflow job completes.',
      enabled: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'securityPolicies', pol3Id), {
      ownerId: uid,
      name: 'Signed Custom Image Allowlist (Cosign)',
      category: 'registry',
      enforcement: 'enforce',
      scope: 'ghcr.io/forgerunner/*',
      description: 'Verify cryptographic Cosign signatures and digest pins before pulling custom runner images.',
      enabled: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.update(doc(db, 'users', uid), {
      seeded: true,
      updatedAt: serverTimestamp(),
    });

    try {
      await batch.commit();
      setProfile((prev) => (prev ? { ...prev, seeded: true } : prev));
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'starter-workspace-batch');
    }
  }, [uid]);

  const addRepository = useCallback<WorkspaceContextValue['addRepository']>(
    async (input) => {
      if (!uid) throw new Error('Sign in required.');
      const fullName = clampText(input.fullName, 160);
      if (!REPO_FULLNAME_REGEX.test(fullName)) {
        throw new Error('Repository name must match owner/repo.');
      }
      const id = makeSafeDocId('repo');
      try {
        await setDoc(doc(db, 'repositories', id), {
          ownerId: uid,
          fullName,
          orgName: clampText(input.orgName || '', 80) || fullName.split('/')[0],
          description: clampText(input.description || '', 400),
          defaultBranch: clampText(input.defaultBranch || '', 100) || 'main',
          language: clampText(input.language || '', 60) || 'Multi-language',
          visibility: input.visibility,
          stars: clampNumber(input.stars, 0, 10000000, 0),
          defaultPoolId: clampText(input.defaultPoolId || '', 128),
          defaultImageId: clampText(input.defaultImageId || '', 128),
          oidcEnabled: Boolean(input.oidcEnabled),
          requireApproval: Boolean(input.requireApproval),
          workflowCount: clampNumber(input.workflowCount, 0, 1000, 0),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return id;
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `repositories/${id}`);
      }
    },
    [uid]
  );

  const updateRepository = useCallback<WorkspaceContextValue['updateRepository']>(
    async (repoId, updates) => {
      if (!uid) return;
      const sanitized: Record<string, unknown> = { updatedAt: serverTimestamp() };
      if (updates.description !== undefined) sanitized.description = clampText(updates.description, 400);
      if (updates.defaultBranch !== undefined) sanitized.defaultBranch = clampText(updates.defaultBranch || '', 100) || 'main';
      if (updates.language !== undefined) sanitized.language = clampText(updates.language, 60);
      if (updates.visibility !== undefined) sanitized.visibility = updates.visibility;
      if (updates.stars !== undefined) sanitized.stars = clampNumber(updates.stars, 0, 10000000, 0);
      if (updates.defaultPoolId !== undefined) sanitized.defaultPoolId = clampText(updates.defaultPoolId, 128);
      if (updates.defaultImageId !== undefined) sanitized.defaultImageId = clampText(updates.defaultImageId, 128);
      if (updates.oidcEnabled !== undefined) sanitized.oidcEnabled = Boolean(updates.oidcEnabled);
      if (updates.requireApproval !== undefined) sanitized.requireApproval = Boolean(updates.requireApproval);
      if (updates.workflowCount !== undefined) sanitized.workflowCount = clampNumber(updates.workflowCount, 0, 1000, 0);
      try {
        await updateDoc(doc(db, 'repositories', repoId), sanitized);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `repositories/${repoId}`);
      }
    },
    [uid]
  );

  const deleteRepository = useCallback(
    async (repoId: string) => {
      if (!uid) return;
      try {
        await deleteDoc(doc(db, 'repositories', repoId));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `repositories/${repoId}`);
      }
    },
    [uid]
  );

  const addRunnerImage = useCallback<WorkspaceContextValue['addRunnerImage']>(
    async (input) => {
      if (!uid) throw new Error('Sign in required.');
      const cleanName = sanitizeSlug(input.name, 'custom-runner');
      if (!IMAGE_NAME_REGEX.test(cleanName)) {
        throw new Error('Image name must be lowercase alphanumeric with hyphens/dots.');
      }
      const cleanTools = input.tools
        .map((t) => clampText(t, 40))
        .filter(Boolean)
        .slice(0, 16);
      const id = makeSafeDocId('img');
      try {
        await setDoc(doc(db, 'runnerImages', id), {
          ownerId: uid,
          name: cleanName,
          tag: clampText(input.tag || 'latest', 40),
          baseImage: clampText(input.baseImage || 'ubuntu:24.04', 160),
          architecture: input.architecture,
          registry: clampText(input.registry || 'ghcr.io/forgerunner', 160),
          tools: cleanTools,
          setupScript: clampText(input.setupScript || '', 4000),
          hardeningProfile: input.hardeningProfile,
          ephemeralOnly: Boolean(input.ephemeralOnly),
          dockerfile: clampText(input.dockerfile || '', 8000),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return id;
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `runnerImages/${id}`);
      }
    },
    [uid]
  );

  const updateRunnerImage = useCallback<WorkspaceContextValue['updateRunnerImage']>(
    async (imageId, updates) => {
      if (!uid) return;
      const sanitized: Record<string, unknown> = { updatedAt: serverTimestamp() };
      if (updates.name !== undefined) sanitized.name = sanitizeSlug(updates.name, 'custom-runner');
      if (updates.tag !== undefined) sanitized.tag = clampText(updates.tag || 'latest', 40);
      if (updates.baseImage !== undefined) sanitized.baseImage = clampText(updates.baseImage || 'ubuntu:24.04', 160);
      if (updates.architecture !== undefined) sanitized.architecture = updates.architecture;
      if (updates.registry !== undefined) sanitized.registry = clampText(updates.registry || 'ghcr.io/forgerunner', 160);
      if (updates.tools !== undefined) {
        sanitized.tools = updates.tools.map((t) => clampText(t, 40)).filter(Boolean).slice(0, 16);
      }
      if (updates.setupScript !== undefined) sanitized.setupScript = clampText(updates.setupScript, 4000);
      if (updates.hardeningProfile !== undefined) sanitized.hardeningProfile = updates.hardeningProfile;
      if (updates.ephemeralOnly !== undefined) sanitized.ephemeralOnly = Boolean(updates.ephemeralOnly);
      if (updates.dockerfile !== undefined) sanitized.dockerfile = clampText(updates.dockerfile, 8000);
      try {
        await updateDoc(doc(db, 'runnerImages', imageId), sanitized);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `runnerImages/${imageId}`);
      }
    },
    [uid]
  );

  const deleteRunnerImage = useCallback(
    async (imageId: string) => {
      if (!uid) return;
      try {
        await deleteDoc(doc(db, 'runnerImages', imageId));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `runnerImages/${imageId}`);
      }
    },
    [uid]
  );

  const addRunnerPool = useCallback<WorkspaceContextValue['addRunnerPool']>(
    async (input) => {
      if (!uid) throw new Error('Sign in required.');
      const cleanLabel = sanitizeSlug(input.label, 'org-linux').replace(/\./g, '-');
      if (!POOL_LABEL_REGEX.test(cleanLabel)) {
        throw new Error('Pool label must be lowercase alphanumeric with hyphens or underscores.');
      }
      const maxReplicas = clampNumber(input.maxReplicas, 1, 500, 16);
      const minReplicas = Math.min(maxReplicas, clampNumber(input.minReplicas, 0, 500, 0));
      const activeReplicas = Math.min(maxReplicas, clampNumber(input.activeReplicas, 0, 500, minReplicas));
      const id = makeSafeDocId('pool');
      try {
        await setDoc(doc(db, 'runnerPools', id), {
          ownerId: uid,
          name: clampText(input.name, 80) || 'Runner Pool',
          label: cleanLabel,
          provider: input.provider,
          architecture: input.architecture,
          vcpu: clampNumber(input.vcpu, 1, 256, 4),
          memoryGb: clampNumber(input.memoryGb, 1, 1024, 8),
          diskGb: clampNumber(input.diskGb, 10, 4096, 60),
          gpuType: clampText(input.gpuType || '', 60),
          minReplicas,
          maxReplicas,
          activeReplicas,
          scaleToZero: Boolean(input.scaleToZero),
          cooldownSec: clampNumber(input.cooldownSec, 10, 3600, 120),
          ephemeral: Boolean(input.ephemeral),
          repoScope: input.repoScope,
          imageId: clampText(input.imageId || '', 128),
          status: input.status,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return id;
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `runnerPools/${id}`);
      }
    },
    [uid]
  );

  const updateRunnerPool = useCallback<WorkspaceContextValue['updateRunnerPool']>(
    async (poolId, updates) => {
      if (!uid) return;
      const sanitized: Record<string, unknown> = { updatedAt: serverTimestamp() };
      if (updates.name !== undefined) sanitized.name = clampText(updates.name, 80);
      if (updates.label !== undefined) sanitized.label = sanitizeSlug(updates.label, 'org-linux').replace(/\./g, '-');
      if (updates.provider !== undefined) sanitized.provider = updates.provider;
      if (updates.architecture !== undefined) sanitized.architecture = updates.architecture;
      if (updates.vcpu !== undefined) sanitized.vcpu = clampNumber(updates.vcpu, 1, 256, 4);
      if (updates.memoryGb !== undefined) sanitized.memoryGb = clampNumber(updates.memoryGb, 1, 1024, 8);
      if (updates.diskGb !== undefined) sanitized.diskGb = clampNumber(updates.diskGb, 10, 4096, 60);
      if (updates.gpuType !== undefined) sanitized.gpuType = clampText(updates.gpuType, 60);
      if (updates.minReplicas !== undefined) sanitized.minReplicas = clampNumber(updates.minReplicas, 0, 500, 0);
      if (updates.maxReplicas !== undefined) sanitized.maxReplicas = clampNumber(updates.maxReplicas, 1, 500, 16);
      if (updates.activeReplicas !== undefined) sanitized.activeReplicas = clampNumber(updates.activeReplicas, 0, 500, 0);
      if (updates.scaleToZero !== undefined) sanitized.scaleToZero = Boolean(updates.scaleToZero);
      if (updates.cooldownSec !== undefined) sanitized.cooldownSec = clampNumber(updates.cooldownSec, 10, 3600, 120);
      if (updates.ephemeral !== undefined) sanitized.ephemeral = Boolean(updates.ephemeral);
      if (updates.repoScope !== undefined) sanitized.repoScope = updates.repoScope;
      if (updates.imageId !== undefined) sanitized.imageId = clampText(updates.imageId, 128);
      if (updates.status !== undefined) sanitized.status = updates.status;
      try {
        await updateDoc(doc(db, 'runnerPools', poolId), sanitized);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `runnerPools/${poolId}`);
      }
    },
    [uid]
  );

  const deleteRunnerPool = useCallback(
    async (poolId: string) => {
      if (!uid) return;
      try {
        await deleteDoc(doc(db, 'runnerPools', poolId));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `runnerPools/${poolId}`);
      }
    },
    [uid]
  );

  const createWorkflowRun = useCallback<WorkspaceContextValue['createWorkflowRun']>(
    async (input) => {
      if (!uid) throw new Error('Sign in required.');
      const id = makeSafeDocId('run');
      const cleanSha = clampText(input.commitSha || '', 40);
      try {
        await setDoc(doc(db, 'workflowRuns', id), {
          ownerId: uid,
          repoFullName: clampText(input.repoFullName, 160),
          branch: clampText(input.branch || '', 100) || 'main',
          commitSha: cleanSha.length >= 4 ? cleanSha : 'pending',
          workflowName: clampText(input.workflowName || '', 120) || 'Workflow Run',
          poolId: clampText(input.poolId, 128),
          poolName: clampText(input.poolName || '', 80) || 'Default Pool',
          imageName: clampText(input.imageName || '', 120) || 'ubuntu-24.04:latest',
          status: 'running',
          trigger: input.trigger,
          oidcVerified: Boolean(input.oidcVerified),
          durationSec: 0,
          runnerNode: clampText(input.runnerNode || '', 120) || 'allocating-node',
          stepsSummary: 'Initializing autoscaling runner node...',
          logExcerpt: 'Dispatching workflow run to ForgeRunner control plane...',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return id;
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `workflowRuns/${id}`);
      }
    },
    [uid]
  );

  const completeWorkflowRun = useCallback<WorkspaceContextValue['completeWorkflowRun']>(
    async (runId, updates) => {
      if (!uid) return;
      const cleanSha = clampText(updates.commitSha || '', 40);
      try {
        await updateDoc(doc(db, 'workflowRuns', runId), {
          status: updates.status,
          commitSha: cleanSha.length >= 4 ? cleanSha : '0000000',
          oidcVerified: Boolean(updates.oidcVerified),
          durationSec: clampNumber(updates.durationSec, 0, 86400, 1),
          runnerNode: clampText(updates.runnerNode || '', 120) || 'ephemeral-node',
          stepsSummary: clampText(updates.stepsSummary || '', 2000),
          logExcerpt: clampText(updates.logExcerpt || '', 16000),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `workflowRuns/${runId}`);
      }
    },
    [uid]
  );

  const deleteWorkflowRun = useCallback(
    async (runId: string) => {
      if (!uid) return;
      try {
        await deleteDoc(doc(db, 'workflowRuns', runId));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `workflowRuns/${runId}`);
      }
    },
    [uid]
  );

  const addSecurityPolicy = useCallback<WorkspaceContextValue['addSecurityPolicy']>(
    async (input) => {
      if (!uid) throw new Error('Sign in required.');
      const id = makeSafeDocId('pol');
      try {
        await setDoc(doc(db, 'securityPolicies', id), {
          ownerId: uid,
          name: clampText(input.name, 100),
          category: input.category,
          enforcement: input.enforcement,
          scope: clampText(input.scope || 'All organization repositories', 120),
          description: clampText(input.description, 500),
          enabled: Boolean(input.enabled),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return id;
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `securityPolicies/${id}`);
      }
    },
    [uid]
  );

  const updateSecurityPolicy = useCallback<WorkspaceContextValue['updateSecurityPolicy']>(
    async (policyId, updates) => {
      if (!uid) return;
      const sanitized: Record<string, unknown> = { updatedAt: serverTimestamp() };
      if (updates.name !== undefined) sanitized.name = clampText(updates.name, 100);
      if (updates.category !== undefined) sanitized.category = updates.category;
      if (updates.enforcement !== undefined) sanitized.enforcement = updates.enforcement;
      if (updates.scope !== undefined) sanitized.scope = clampText(updates.scope, 120);
      if (updates.description !== undefined) sanitized.description = clampText(updates.description, 500);
      if (updates.enabled !== undefined) sanitized.enabled = Boolean(updates.enabled);
      try {
        await updateDoc(doc(db, 'securityPolicies', policyId), sanitized);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `securityPolicies/${policyId}`);
      }
    },
    [uid]
  );

  const deleteSecurityPolicy = useCallback(
    async (policyId: string) => {
      if (!uid) return;
      try {
        await deleteDoc(doc(db, 'securityPolicies', policyId));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `securityPolicies/${policyId}`);
      }
    },
    [uid]
  );

  return (
    <WorkspaceContext.Provider
      value={{
        authReady,
        user,
        profile,
        loadingData,
        repositories,
        runnerImages,
        runnerPools,
        workflowRuns,
        securityPolicies,
        signIn,
        signOut,
        updateOrgName,
        initializeStarterWorkspace,
        addRepository,
        updateRepository,
        deleteRepository,
        addRunnerImage,
        updateRunnerImage,
        deleteRunnerImage,
        addRunnerPool,
        updateRunnerPool,
        deleteRunnerPool,
        createWorkflowRun,
        completeWorkflowRun,
        deleteWorkflowRun,
        addSecurityPolicy,
        updateSecurityPolicy,
        deleteSecurityPolicy,
      }}
    >
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace() {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error('useWorkspace must be used inside WorkspaceProvider');
  return ctx;
}
