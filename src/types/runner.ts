import type { Timestamp } from 'firebase/firestore';

export type NavSection =
  | 'overview'
  | 'studio'
  | 'openrouter'
  | 'ai-system'
  | 'repositories'
  | 'pools'
  | 'images'
  | 'workflows'
  | 'security'
  | 'self-host';

export interface RepoTreeEntry {
  name: string;
  path: string;
  type: 'dir' | 'file';
  size: number;
}

export interface HostLogEntry {
  id: number;
  ts: string;
  stream: 'stdout' | 'stderr' | 'system';
  text: string;
}

export interface HostSystemInfo {
  hostname: string;
  platform: string;
  cpuCores: number;
  cpuModel: string;
  loadAvg1m: number;
  totalMemMb: number;
  freeMemMb: number;
  usedMemMb: number;
  uptimeSec: number;
  nodeVersion: string;
  runtimes: {
    git: boolean;
    node: boolean;
    npm: boolean;
    bun: boolean;
    python3: boolean;
  };
  clonedWorkspaces: string[];
  activeServers: Array<{
    workspaceKey: string;
    repoFullName: string;
    port: number;
    mode: string;
    scriptName: string;
    ready: boolean;
    previewUrl: string;
  }>;
}

export interface HostWorkspaceStatus {
  workspaceKey: string;
  repoFullName: string;
  cloned: boolean;
  workspacePath: string | null;
  hasNodeModules: boolean;
  packageManager: string;
  hasPythonProject: boolean;
  scripts: string[];
  serverScripts: string[];
  busyAction: string | null;
  server: {
    running: boolean;
    mode: 'static' | 'script' | 'python' | null;
    scriptName: string | null;
    port: number | null;
    ready: boolean;
    pid: number | null;
    startedAt: string | null;
    previewUrl: string | null;
  };
  logs: HostLogEntry[];
}

export interface RepoRequirementItem {
  id: string;
  label: string;
  required: string;
  hostValue: string;
  status: 'ready' | 'needs-install' | 'runner-pool' | 'optional';
}

export interface DirectToolAction {
  id: string;
  title: string;
  description: string;
  commandLabel: string;
  category: 'launch' | 'install' | 'run' | 'build' | 'test' | 'api' | 'ci';
  kind:
    | 'auto-launch'
    | 'start-server-static'
    | 'start-server-script'
    | 'start-server-python'
    | 'install-deps'
    | 'run-script'
    | 'run-file'
    | 'run-make'
    | 'open-app-screen'
    | 'dispatch-ci';
  scriptName?: string;
  filePath?: string;
  makeTarget?: string;
}

export interface RepoSystemBlueprint {
  repoFullName: string;
  branch: string;
  stackLabel: string;
  systemFamily: 'node' | 'python' | 'web-static' | 'go' | 'rust' | 'docker' | 'multi';
  summary: string;
  cloned: boolean;
  hasNodeModules: boolean;
  envVars: string[];
  requirements: RepoRequirementItem[];
  primaryLaunch: {
    label: string;
    description: string;
    mode: 'static' | 'script' | 'python';
    scriptName?: string;
    needsInstall: boolean;
  };
  directTools: DirectToolAction[];
}

export interface OpenRouterModelInfo {
  id: string;
  name: string;
  provider: string;
  description: string;
  contextLength: number;
  promptPricePer1M: number;
  completionPricePer1M: number;
  isFree: boolean;
  modality: string;
}

export interface UserProfile {
  id: string;
  uid: string;
  displayName: string;
  email: string;
  orgName: string;
  seeded: boolean;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface RepositoryRecord {
  id: string;
  ownerId: string;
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
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface RunnerImageRecord {
  id: string;
  ownerId: string;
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
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface RunnerPoolRecord {
  id: string;
  ownerId: string;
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
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface WorkflowRunRecord {
  id: string;
  ownerId: string;
  repoFullName: string;
  branch: string;
  commitSha: string;
  workflowName: string;
  poolId: string;
  poolName: string;
  imageName: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  trigger: 'manual' | 'push' | 'pull_request' | 'schedule' | 'deployment';
  oidcVerified: boolean;
  durationSec: number;
  runnerNode: string;
  stepsSummary: string;
  logExcerpt: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface SecurityPolicyRecord {
  id: string;
  ownerId: string;
  name: string;
  category: 'oidc' | 'isolation' | 'registry' | 'approval' | 'network';
  enforcement: 'enforce' | 'audit';
  scope: string;
  description: string;
  enabled: boolean;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface GitHubLiveRepoInfo {
  repository: {
    fullName: string;
    orgName: string;
    name: string;
    description: string;
    defaultBranch: string;
    language: string;
    visibility: 'public' | 'private' | 'internal';
    stars: number;
    htmlUrl: string;
    updatedAt: string;
  };
  branches: string[];
  workflowFiles: Array<{ name: string; path: string; size: number }>;
  latestCommit: {
    sha: string;
    fullSha: string;
    message: string;
    author: string;
  } | null;
}

export interface WorkflowStepDraft {
  name: string;
  run: string;
}
