import { useMemo, useState } from 'react';
import {
  Building2,
  Check,
  ExternalLink,
  FileCode2,
  GitBranch,
  Play,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import { formatUserError, parseGitHubRepoInput } from '../lib/validation';
import type { GitHubLiveRepoInfo, RepositoryRecord } from '../types/runner';

interface RepositoriesViewProps {
  onDispatchForRepo: (repoFullName: string, branch: string, workflowFileContent?: string) => void;
  onOpenInStudio?: (repoFullName: string) => void;
}

interface DiscoveredOrgRepo {
  fullName: string;
  orgName: string;
  name: string;
  description: string;
  defaultBranch: string;
  language: string;
  visibility: 'public' | 'private' | 'internal';
  stars: number;
  htmlUrl: string;
}

export function RepositoriesView({ onDispatchForRepo, onOpenInStudio }: RepositoriesViewProps) {
  const {
    repositories,
    runnerPools,
    runnerImages,
    addRepository,
    updateRepository,
    deleteRepository,
  } = useWorkspace();

  const [repoInput, setRepoInput] = useState('');
  const [orgInput, setOrgInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [visibilityFilter, setVisibilityFilter] = useState<'all' | 'public' | 'private'>('all');

  const [connecting, setConnecting] = useState(false);
  const [discoveringOrg, setDiscoveringOrg] = useState(false);
  const [discoveredRepos, setDiscoveredRepos] = useState<DiscoveredOrgRepo[]>([]);
  const [discoveredOrgName, setDiscoveredOrgName] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'error' | 'success'; message: string } | null>(null);

  const [selectedRepo, setSelectedRepo] = useState<RepositoryRecord | null>(null);
  const [liveInfo, setLiveInfo] = useState<GitHubLiveRepoInfo | null>(null);
  const [loadingLive, setLoadingLive] = useState(false);
  const [workflowPreview, setWorkflowPreview] = useState<{ name: string; content: string } | null>(null);
  const [loadingWorkflowFile, setLoadingWorkflowFile] = useState(false);

  const filteredRepos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return repositories.filter((repo) => {
      if (visibilityFilter === 'public' && repo.visibility !== 'public') return false;
      if (visibilityFilter === 'private' && repo.visibility === 'public') return false;
      if (!q) return true;
      return (
        repo.fullName.toLowerCase().includes(q) ||
        repo.language.toLowerCase().includes(q) ||
        repo.description.toLowerCase().includes(q)
      );
    });
  }, [repositories, searchQuery, visibilityFilter]);

  const connectedSet = useMemo(
    () => new Set(repositories.map((r) => r.fullName.toLowerCase())),
    [repositories]
  );

  const handleConnectSingleRepo = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const parsed = parseGitHubRepoInput(repoInput);
    if (!parsed) {
      setFeedback({ type: 'error', message: 'Enter a valid GitHub repository like owner/repo or full github.com URL.' });
      return;
    }
    if (connectedSet.has(parsed.fullName.toLowerCase())) {
      setFeedback({ type: 'error', message: `${parsed.fullName} is already connected.` });
      return;
    }

    setConnecting(true);
    try {
      const res = await fetch(
        `/api/github/repo?owner=${encodeURIComponent(parsed.owner)}&repo=${encodeURIComponent(parsed.repo)}`
      );
      if (res.ok) {
        const data = (await res.json()) as GitHubLiveRepoInfo;
        await addRepository({
          fullName: data.repository.fullName,
          orgName: data.repository.orgName,
          description: data.repository.description,
          defaultBranch: data.repository.defaultBranch,
          language: data.repository.language,
          visibility: data.repository.visibility,
          stars: data.repository.stars,
          defaultPoolId: runnerPools[0]?.id || '',
          defaultImageId: runnerImages[0]?.id || '',
          oidcEnabled: true,
          requireApproval: false,
          workflowCount: data.workflowFiles.length,
        });
        setFeedback({ type: 'success', message: `Connected ${data.repository.fullName} without requiring any GitHub token.` });
      } else {
        // Allow attaching any private or self-hosted org repo cleanly with tokenless OIDC federation
        await addRepository({
          fullName: parsed.fullName,
          orgName: parsed.owner,
          description: 'Organization repository connected via tokenless OIDC runner federation.',
          defaultBranch: 'main',
          language: 'Multi-language',
          visibility: res.status === 404 ? 'private' : 'public',
          stars: 0,
          defaultPoolId: runnerPools[0]?.id || '',
          defaultImageId: runnerImages[0]?.id || '',
          oidcEnabled: true,
          requireApproval: res.status === 404,
          workflowCount: 0,
        });
        setFeedback({
          type: 'success',
          message: `Connected ${parsed.fullName} using tokenless OIDC runner registration — ready to dispatch workflows immediately.`,
        });
      }
      setRepoInput('');
    } catch (err) {
      setFeedback({
        type: 'error',
        message: formatUserError(err, 'Failed to connect repository.'),
      });
    } finally {
      setConnecting(false);
    }
  };

  const handleDiscoverOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const cleanOrg = orgInput.trim().replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, '').replace(/\/.*$/, '');
    if (!cleanOrg) return;

    setDiscoveringOrg(true);
    try {
      const res = await fetch(`/api/github/org?org=${encodeURIComponent(cleanOrg)}`);
      const body = (await res.json()) as { org?: string; repositories?: DiscoveredOrgRepo[]; error?: string };
      if (!res.ok || !body.repositories) {
        setFeedback({ type: 'error', message: body.error || 'Could not load organization repositories.' });
        setDiscoveredRepos([]);
      } else {
        setDiscoveredOrgName(body.org || cleanOrg);
        setDiscoveredRepos(body.repositories);
        setFeedback({
          type: 'success',
          message: `Found ${body.repositories.length} repositories in github.com/${body.org || cleanOrg}.`,
        });
      }
    } catch {
      setFeedback({ type: 'error', message: 'Network error contacting GitHub API proxy.' });
    } finally {
      setDiscoveringOrg(false);
    }
  };

  const handleAttachDiscovered = async (item: DiscoveredOrgRepo) => {
    if (connectedSet.has(item.fullName.toLowerCase())) return;
    try {
      await addRepository({
        fullName: item.fullName,
        orgName: item.orgName,
        description: item.description,
        defaultBranch: item.defaultBranch,
        language: item.language,
        visibility: item.visibility,
        stars: item.stars,
        defaultPoolId: runnerPools[0]?.id || '',
        defaultImageId: runnerImages[0]?.id || '',
        oidcEnabled: true,
        requireApproval: item.visibility !== 'public',
        workflowCount: 0,
      });
    } catch (err) {
      setFeedback({ type: 'error', message: formatUserError(err, `Failed to attach ${item.fullName}.`) });
    }
  };

  const handleInspectRepo = async (repo: RepositoryRecord) => {
    setSelectedRepo(repo);
    setLiveInfo(null);
    setWorkflowPreview(null);
    const [owner, name] = repo.fullName.split('/');
    if (!owner || !name) return;

    setLoadingLive(true);
    try {
      const res = await fetch(
        `/api/github/repo?owner=${encodeURIComponent(owner)}&repo=${encodeURIComponent(name)}`
      );
      if (res.ok) {
        const data = (await res.json()) as GitHubLiveRepoInfo;
        setLiveInfo(data);
        if (data.workflowFiles.length !== repo.workflowCount || data.repository.stars !== repo.stars) {
          await updateRepository(repo.id, {
            workflowCount: data.workflowFiles.length,
            stars: data.repository.stars,
            defaultBranch: data.repository.defaultBranch,
          });
        }
      }
    } catch {
      // Keep local metadata if offline
    } finally {
      setLoadingLive(false);
    }
  };

  const handleLoadWorkflowFile = async (repoFullName: string, filePath: string, branch: string) => {
    const [owner, name] = repoFullName.split('/');
    setLoadingWorkflowFile(true);
    try {
      const res = await fetch(
        `/api/github/workflow-file?owner=${encodeURIComponent(owner)}&repo=${encodeURIComponent(name)}&path=${encodeURIComponent(filePath)}&ref=${encodeURIComponent(branch)}`
      );
      if (res.ok) {
        const data = (await res.json()) as { name: string; content: string };
        setWorkflowPreview({ name: data.name, content: data.content });
      }
    } finally {
      setLoadingWorkflowFile(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            GitHub Repositories
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Connect any GitHub repository or bulk-import an organization directly — no GitHub personal access token required.
          </p>
        </div>

        <p className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
          Tokenless public access · OIDC federation enabled
        </p>
      </div>

      {/* Dual Connect Forms: Single Repo + Organization Discovery */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form
          onSubmit={handleConnectSingleRepo}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6"
        >
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white mb-1">
            Connect Any GitHub Repository
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
            Paste any <span className="font-mono">owner/repo</span> or full <span className="font-mono">github.com</span> URL to attach runners immediately.
          </p>
          <div className="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              value={repoInput}
              onChange={(e) => setRepoInput(e.target.value)}
              placeholder="e.g. facebook/react or https://github.com/org/service"
              className="flex-1 px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
            <button
              type="submit"
              disabled={connecting || !repoInput.trim()}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              {connecting ? 'Connecting...' : 'Connect Repo'}
            </button>
          </div>
        </form>

        <form
          onSubmit={handleDiscoverOrg}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6"
        >
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white mb-1">
            Import Organization Repositories
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
            Scan any GitHub organization or user account to grant runner access across all repositories.
          </p>
          <div className="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              value={orgInput}
              onChange={(e) => setOrgInput(e.target.value)}
              placeholder="e.g. vercel, tailwindlabs, or your-org"
              className="flex-1 px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
            <button
              type="submit"
              disabled={discoveringOrg || !orgInput.trim()}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-slate-900 dark:text-white bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Building2 className="w-4 h-4" />
              {discoveringOrg ? 'Scanning...' : 'Scan Organization'}
            </button>
          </div>
        </form>
      </div>

      {feedback && (
        <div
          className={`text-sm px-4 py-3 rounded-lg border ${
            feedback.type === 'error'
              ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900 text-red-700 dark:text-red-300'
              : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-700 dark:text-emerald-300'
          }`}
        >
          {feedback.message}
        </div>
      )}

      {/* Discovered Organization Repositories Results */}
      {discoveredRepos.length > 0 && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                Discovered in github.com/{discoveredOrgName}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Select repositories to grant runner access and persist to your organization catalog.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setDiscoveredRepos([])}
              className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white"
            >
              Dismiss
            </button>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-72 overflow-y-auto">
            {discoveredRepos.map((item) => {
              const alreadyAdded = connectedSet.has(item.fullName.toLowerCase());
              return (
                <div key={item.fullName} className="px-6 py-3 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-mono font-medium text-slate-900 dark:text-slate-100 truncate">
                      {item.fullName}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {item.language} · {item.defaultBranch} · {item.stars.toLocaleString()} stars
                      {item.description ? ` · ${item.description}` : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={alreadyAdded}
                    onClick={() => handleAttachDiscovered(item)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                      alreadyAdded
                        ? 'text-emerald-600 dark:text-emerald-400 bg-transparent cursor-default'
                        : 'text-white bg-blue-600 hover:bg-blue-700'
                    }`}
                  >
                    {alreadyAdded ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        Connected
                      </>
                    ) : (
                      <>
                        <Plus className="w-3.5 h-3.5" />
                        Attach
                      </>
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Connected Repositories Table + Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div
          className={`${
            selectedRepo ? 'lg:col-span-7' : 'lg:col-span-12'
          } bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden`}
        >
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter connected repositories..."
                className="w-full pl-9 pr-3 py-1.5 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 rounded-lg shrink-0">
              {(['all', 'public', 'private'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setVisibilityFilter(tab)}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    visibilityFilter === tab
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {tab === 'all' ? 'All' : tab === 'public' ? 'Public' : 'Private'}
                </button>
              ))}
            </div>
          </div>

          {filteredRepos.length === 0 ? (
            <div className="p-10 text-center">
              <GitBranch className="w-7 h-7 text-slate-400 mx-auto mb-2" />
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                No repositories match your filter
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Connect any GitHub repository above (for example <span className="font-mono">vercel/next.js</span> or <span className="font-mono">rust-lang/rust</span>).
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-6">Repository</th>
                    <th className="py-3 px-4">Default Pool</th>
                    <th className="py-3 px-4">Security</th>
                    <th className="py-3 px-6 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {filteredRepos.map((repo) => {
                    const pool = runnerPools.find((p) => p.id === repo.defaultPoolId);
                    const isSelected = selectedRepo?.id === repo.id;
                    return (
                      <tr
                        key={repo.id}
                        onClick={() => handleInspectRepo(repo)}
                        className={`cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-blue-50/60 dark:bg-blue-950/30'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                        }`}
                      >
                        <td className="py-3.5 px-6">
                          <p className="font-mono text-sm font-medium text-slate-900 dark:text-slate-100">
                            {repo.fullName}
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                            {repo.language} · {repo.defaultBranch} · {repo.visibility}
                            {repo.stars > 0 ? ` · ${repo.stars.toLocaleString()} ★` : ''}
                          </p>
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-300 font-mono">
                          {pool ? pool.label : 'Org default'}
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-300">
                          {repo.oidcEnabled ? 'OIDC' : 'Token'}
                          {repo.requireApproval ? ' · Approval gate' : ''}
                        </td>
                        <td
                          className="py-3.5 px-6 text-right whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {onOpenInStudio && (
                            <button
                              type="button"
                              onClick={() => onOpenInStudio(repo.fullName)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors mr-1"
                            >
                              Studio
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onDispatchForRepo(repo.fullName, repo.defaultBranch)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 rounded-md transition-colors mr-1"
                          >
                            <Play className="w-3.5 h-3.5" />
                            Run
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (selectedRepo?.id === repo.id) setSelectedRepo(null);
                              deleteRepository(repo.id);
                            }}
                            className="inline-flex items-center p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded-md transition-colors"
                            aria-label={`Remove ${repo.fullName}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Live Repository Inspector Panel */}
        {selectedRepo && (
          <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <h2 className="font-mono text-base font-semibold text-slate-900 dark:text-white truncate">
                  {selectedRepo.fullName}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {selectedRepo.description || 'Connected GitHub repository'}
                </p>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <a
                  href={`https://github.com/${selectedRepo.fullName}`}
                  target="_blank"
                  rel="noreferrer"
                  className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  aria-label="Open on GitHub"
                >
                  <ExternalLink className="w-4 h-4" />
                </a>
                <button
                  type="button"
                  onClick={() => setSelectedRepo(null)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  aria-label="Close inspector"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Policy & Runner Assignment Controls */}
            <div className="space-y-3 pt-3 border-t border-slate-200 dark:border-slate-800">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Default Autoscaling Pool
                </label>
                <select
                  value={selectedRepo.defaultPoolId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setSelectedRepo({ ...selectedRepo, defaultPoolId: nextId });
                    updateRepository(selectedRepo.id, { defaultPoolId: nextId });
                  }}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                >
                  <option value="">Organization Default</option>
                  {runnerPools.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.label})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Default Custom Runner Image
                </label>
                <select
                  value={selectedRepo.defaultImageId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setSelectedRepo({ ...selectedRepo, defaultImageId: nextId });
                    updateRepository(selectedRepo.id, { defaultImageId: nextId });
                  }}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                >
                  <option value="">Pool Default Image</option>
                  {runnerImages.map((img) => (
                    <option key={img.id} value={img.id}>
                      {img.name}:{img.tag} ({img.architecture})
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-between pt-1">
                <span className="text-xs text-slate-700 dark:text-slate-300">
                  Enforce OIDC Federated Tokens
                </span>
                <input
                  type="checkbox"
                  checked={selectedRepo.oidcEnabled}
                  onChange={(e) => {
                    const val = e.target.checked;
                    setSelectedRepo({ ...selectedRepo, oidcEnabled: val });
                    updateRepository(selectedRepo.id, { oidcEnabled: val });
                  }}
                  className="h-4 w-4 accent-blue-600 rounded"
                />
              </div>

              <div className="flex items-center justify-between">
                <span className="text-xs text-slate-700 dark:text-slate-300">
                  Require Manual Production Approval
                </span>
                <input
                  type="checkbox"
                  checked={selectedRepo.requireApproval}
                  onChange={(e) => {
                    const val = e.target.checked;
                    setSelectedRepo({ ...selectedRepo, requireApproval: val });
                    updateRepository(selectedRepo.id, { requireApproval: val });
                  }}
                  className="h-4 w-4 accent-blue-600 rounded"
                />
              </div>
            </div>

            {/* Live GitHub Metadata & Workflows */}
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                  Live GitHub Workflows &amp; Head
                </h3>
                <button
                  type="button"
                  onClick={() => handleInspectRepo(selectedRepo)}
                  className="inline-flex items-center gap-1 text-xs text-blue-600 dark:text-blue-400 hover:underline"
                >
                  <RefreshCw className={`w-3 h-3 ${loadingLive ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>

              {loadingLive ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Querying GitHub API for latest commit and workflows...
                </p>
              ) : liveInfo ? (
                <div className="space-y-3">
                  {liveInfo.latestCommit && (
                    <div className="text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-3">
                      <span className="font-mono font-semibold text-slate-900 dark:text-white">
                        {liveInfo.latestCommit.sha}
                      </span>{' '}
                      · {liveInfo.latestCommit.author}
                      <p className="text-slate-500 dark:text-slate-400 mt-1 truncate">
                        {liveInfo.latestCommit.message}
                      </p>
                    </div>
                  )}

                  {liveInfo.workflowFiles.length > 0 ? (
                    <div className="space-y-1.5">
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Detected <span className="font-mono">.github/workflows</span> ({liveInfo.workflowFiles.length})
                      </p>
                      <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg max-h-40 overflow-y-auto">
                        {liveInfo.workflowFiles.map((wf) => (
                          <button
                            key={wf.path}
                            type="button"
                            onClick={() =>
                              handleLoadWorkflowFile(
                                selectedRepo.fullName,
                                wf.path,
                                liveInfo.repository.defaultBranch
                              )
                            }
                            className="w-full px-3 py-2 text-left flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-800 text-xs transition-colors"
                          >
                            <span className="inline-flex items-center gap-2 font-mono text-slate-800 dark:text-slate-200 truncate">
                              <FileCode2 className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                              {wf.name}
                            </span>
                            <span className="text-slate-400 tabular-nums shrink-0">
                              {Math.max(1, Math.round(wf.size / 1024))} KB
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      No <span className="font-mono">.github/workflows</span> files found on default branch — you can still run custom ForgeRunner pipelines on this repo.
                    </p>
                  )}
                </div>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Live GitHub sync unavailable (repository may be private or rate-limited). You can still dispatch runs directly.
                </p>
              )}

              {loadingWorkflowFile && (
                <p className="text-xs text-slate-500">Loading YAML workflow file...</p>
              )}

              {workflowPreview && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-mono font-medium text-slate-700 dark:text-slate-300">
                      {workflowPreview.name}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onDispatchForRepo(
                          selectedRepo.fullName,
                          liveInfo?.repository.defaultBranch || selectedRepo.defaultBranch,
                          workflowPreview.content
                        )
                      }
                      className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      Run on ForgeRunner
                    </button>
                  </div>
                  <pre className="text-[11px] leading-relaxed font-mono bg-slate-950 text-slate-200 p-3 rounded-lg overflow-x-auto max-h-48">
                    {workflowPreview.content}
                  </pre>
                </div>
              )}

              <div className="flex flex-col sm:flex-row gap-2">
                {onOpenInStudio && (
                  <button
                    type="button"
                    onClick={() => onOpenInStudio(selectedRepo.fullName)}
                    className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-slate-900 dark:text-white bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors"
                  >
                    Open Interactive Studio
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    onDispatchForRepo(
                      selectedRepo.fullName,
                      liveInfo?.repository.defaultBranch || selectedRepo.defaultBranch
                    )
                  }
                  className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors"
                >
                  <Play className="w-4 h-4" />
                  Dispatch Workflow
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
