import { useState } from 'react';
import {
  ArrowUpRight,
  Boxes,
  GitBranch,
  Layers,
  Play,
  Plus,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useWorkspace } from '../context/WorkspaceContext';
import type { NavSection, WorkflowRunRecord } from '../types/runner';

interface OverviewViewProps {
  onNavigate: (section: NavSection) => void;
  onInspectRun: (run: WorkflowRunRecord) => void;
}

export function OverviewView({ onNavigate, onInspectRun }: OverviewViewProps) {
  const {
    profile,
    loadingData,
    repositories,
    runnerImages,
    runnerPools,
    workflowRuns,
    securityPolicies,
    initializeStarterWorkspace,
  } = useWorkspace();
  const [seeding, setSeeding] = useState(false);

  const activePools = runnerPools.filter((p) => p.status === 'active');
  const totalActiveReplicas = runnerPools.reduce((sum, p) => sum + p.activeReplicas, 0);
  const totalMaxCapacity = runnerPools.reduce((sum, p) => sum + p.maxReplicas, 0);
  const totalVcpuCapacity = runnerPools.reduce((sum, p) => sum + p.maxReplicas * p.vcpu, 0);
  const completedRuns = workflowRuns.filter((r) => r.status === 'succeeded' || r.status === 'failed');
  const passedRuns = workflowRuns.filter((r) => r.status === 'succeeded');
  const passRate =
    completedRuns.length > 0 ? Math.round((passedRuns.length / completedRuns.length) * 100) : null;
  const enforcedPolicies = securityPolicies.filter((p) => p.enabled && p.enforcement === 'enforce').length;

  const poolChartData = runnerPools.map((pool) => ({
    name: pool.label.length > 18 ? `${pool.label.slice(0, 16)}…` : pool.label,
    active: pool.activeReplicas,
    headroom: Math.max(0, pool.maxReplicas - pool.activeReplicas),
    max: pool.maxReplicas,
  }));

  const isEmptyWorkspace =
    !loadingData &&
    repositories.length === 0 &&
    runnerPools.length === 0 &&
    runnerImages.length === 0;

  const handleSeed = async () => {
    setSeeding(true);
    try {
      await initializeStarterWorkspace();
    } finally {
      setSeeding(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Header Row */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Organization Overview
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Control plane for <span className="font-medium text-slate-900 dark:text-slate-200">{profile?.orgName || 'your organization'}</span> ·{' '}
            {enforcedPolicies} enforced zero-trust guardrails across {repositories.length} connected repositories
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {isEmptyWorkspace && (
            <button
              type="button"
              onClick={handleSeed}
              disabled={seeding}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              {seeding ? 'Initializing...' : 'Load Starter Workspace'}
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate('workflows')}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Play className="w-4 h-4" />
            Dispatch Workflow
          </button>
        </div>
      </div>

      {/* First-Run Onboarding Banner if Empty */}
      {isEmptyWorkspace && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6">
          <div className="max-w-2xl">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Your runner control plane is ready
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
              Initialize a starter organization with preconfigured Firecracker &amp; Kubernetes autoscaling pools, multi-arch custom runner images, OIDC security policies, and live public repositories—or connect your own GitHub repository directly.
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={handleSeed}
              disabled={seeding}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
            >
              {seeding ? 'Setting up...' : 'Initialize Starter Organization'}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('repositories')}
              className="px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
            >
              Connect GitHub Repo
            </button>
          </div>
        </div>
      )}

      {/* 4-Column Tabular KPI Strip (Single Elevation, Zero Pills) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => onNavigate('repositories')}
          className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 rounded-xl p-5 transition-colors"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400 mb-3">
            <span>Connected Repositories</span>
            <GitBranch className="w-4 h-4 text-slate-400" />
          </div>
          <div className="font-mono tabular-nums text-3xl font-semibold text-slate-900 dark:text-white">
            {loadingData ? '—' : repositories.length}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-2">
            {repositories.filter((r) => r.oidcEnabled).length} with OIDC federation enabled
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('pools')}
          className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 rounded-xl p-5 transition-colors"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400 mb-3">
            <span>Autoscaling Capacity</span>
            <Layers className="w-4 h-4 text-slate-400" />
          </div>
          <div className="font-mono tabular-nums text-3xl font-semibold text-slate-900 dark:text-white">
            {loadingData ? '—' : `${totalActiveReplicas}/${totalMaxCapacity}`}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-2 tabular-nums">
            {activePools.length} active pools · {totalVcpuCapacity} max vCPUs
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('images')}
          className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 rounded-xl p-5 transition-colors"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400 mb-3">
            <span>Custom Runner Images</span>
            <Boxes className="w-4 h-4 text-slate-400" />
          </div>
          <div className="font-mono tabular-nums text-3xl font-semibold text-slate-900 dark:text-white">
            {loadingData ? '—' : runnerImages.length}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-2">
            {runnerImages.filter((i) => i.ephemeralOnly).length} ephemeral hardened specs
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('workflows')}
          className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 rounded-xl p-5 transition-colors"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400 mb-3">
            <span>Workflow Reliability</span>
            <ShieldCheck className="w-4 h-4 text-slate-400" />
          </div>
          <div className="font-mono tabular-nums text-3xl font-semibold text-slate-900 dark:text-white">
            {loadingData ? '—' : passRate !== null ? `${passRate}%` : 'No runs'}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-2 tabular-nums">
            {workflowRuns.length} recorded runs · {enforcedPolicies} policies active
          </p>
        </button>
      </div>

      {/* Main Split: Pool Autoscaling Allocation Chart + Quick Pool Directory */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
          <div className="flex items-center justify-between mb-5">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Runner Pool Replica Capacity
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Active nodes versus configured maximum autoscale burst headroom
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('pools')}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
            >
              Manage pools
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {poolChartData.length === 0 ? (
            <div className="h-60 flex flex-col items-center justify-center text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-lg p-6">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                No autoscaling pools configured yet
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 mb-4">
                Create a pool to visualize live node allocation and scale-to-zero burst capacity.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('pools')}
                className="px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors"
              >
                Create Runner Pool
              </button>
            </div>
          ) : (
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={poolChartData} margin={{ top: 8, right: 12, left: -12, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.2} vertical={false} />
                  <XAxis
                    dataKey="name"
                    tick={{ fontSize: 12, fill: '#64748b' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fontSize: 12, fill: '#64748b' }}
                    axisLine={false}
                    tickLine={false}
                    allowDecimals={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      border: '1px solid #334155',
                      borderRadius: '8px',
                      color: '#f8fafc',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="active" name="Active Nodes" stackId="a" fill="#2563eb" radius={[0, 0, 0, 0]} />
                  <Bar dataKey="headroom" name="Burst Headroom" stackId="a" fill="#cbd5e1" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Security Posture
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('security')}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
            >
              Configure
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {securityPolicies.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center py-8">
              <p className="text-sm text-slate-600 dark:text-slate-400">
                No organization policies defined yet.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('security')}
                className="mt-3 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
              >
                Add zero-trust guardrail
              </button>
            </div>
          ) : (
            <ul className="divide-y divide-slate-200 dark:divide-slate-800 flex-1">
              {securityPolicies.slice(0, 5).map((pol) => (
                <li key={pol.id} className="py-3 first:pt-0 last:pb-0 flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      {pol.name}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                      {pol.scope} · {pol.category}
                    </p>
                  </div>
                  <span
                    className={`text-xs font-medium whitespace-nowrap shrink-0 ${
                      !pol.enabled
                        ? 'text-slate-400 dark:text-slate-500'
                        : pol.enforcement === 'enforce'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    {!pol.enabled ? 'Disabled' : pol.enforcement === 'enforce' ? 'Enforced' : 'Audit only'}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Recent Workflow Executions Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Recent Workflow Executions
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Select any run to inspect streamed runner logs and OIDC attestation details
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('workflows')}
            className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
          >
            View all runs
          </button>
        </div>

        {workflowRuns.length === 0 ? (
          <div className="p-10 text-center">
            <Terminal className="w-7 h-7 text-slate-400 mx-auto mb-2" />
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              No workflow runs recorded yet
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 mb-4">
              Dispatch a job on any GitHub repository to observe autoscaling provisioning, OIDC checks, and live step logs.
            </p>
            <button
              type="button"
              onClick={() => onNavigate('workflows')}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors"
            >
              Run Your First Workflow
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-6">Workflow &amp; Repository</th>
                  <th className="py-3 px-4">Branch / Commit</th>
                  <th className="py-3 px-4">Runner Pool</th>
                  <th className="py-3 px-4">Security</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-6 text-right">Duration</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                {workflowRuns.slice(0, 8).map((run) => (
                  <tr
                    key={run.id}
                    onClick={() => onInspectRun(run)}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer transition-colors"
                  >
                    <td className="py-3 px-6">
                      <p className="font-medium text-slate-900 dark:text-slate-100">{run.workflowName}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">{run.repoFullName}</p>
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-600 dark:text-slate-300">
                      {run.branch} · {run.commitSha}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">
                      {run.poolName}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">
                      {run.oidcVerified ? 'OIDC verified' : 'Scoped token'}
                    </td>
                    <td className="py-3 px-4 text-xs font-medium">
                      <span
                        className={
                          run.status === 'succeeded'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : run.status === 'failed'
                            ? 'text-red-600 dark:text-red-400'
                            : run.status === 'running'
                            ? 'text-blue-600 dark:text-blue-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }
                      >
                        {run.status === 'succeeded'
                          ? 'Succeeded'
                          : run.status === 'failed'
                          ? 'Failed'
                          : run.status === 'running'
                          ? 'Running'
                          : run.status === 'queued'
                          ? 'Queued'
                          : 'Cancelled'}
                      </span>
                    </td>
                    <td className="py-3 px-6 text-right font-mono tabular-nums text-xs text-slate-600 dark:text-slate-300">
                      {run.durationSec}s
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
