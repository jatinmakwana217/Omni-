import { useState } from 'react';
import { Layers, Pause, Play, Plus, Sliders, Trash2, X } from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import type { RunnerPoolRecord } from '../types/runner';

const PROVIDERS: Array<{ value: RunnerPoolRecord['provider']; label: string }> = [
  { value: 'firecracker-vm', label: 'Firecracker MicroVM' },
  { value: 'kubernetes-arc', label: 'Kubernetes ARC' },
  { value: 'docker-swarm', label: 'Docker Rootless' },
  { value: 'bare-metal', label: 'Bare-Metal Linux' },
];

export function PoolsView() {
  const { runnerPools, runnerImages, addRunnerPool, updateRunnerPool, deleteRunnerPool } = useWorkspace();

  const [showCreateForm, setShowCreateForm] = useState(false);
  const [name, setName] = useState('');
  const [label, setLabel] = useState('');
  const [provider, setProvider] = useState<RunnerPoolRecord['provider']>('firecracker-vm');
  const [architecture, setArchitecture] = useState<'amd64' | 'arm64'>('amd64');
  const [vcpu, setVcpu] = useState(8);
  const [memoryGb, setMemoryGb] = useState(16);
  const [diskGb, setDiskGb] = useState(80);
  const [gpuType, setGpuType] = useState('');
  const [minReplicas, setMinReplicas] = useState(0);
  const [maxReplicas, setMaxReplicas] = useState(32);
  const [scaleToZero, setScaleToZero] = useState(true);
  const [cooldownSec, setCooldownSec] = useState(90);
  const [ephemeral, setEphemeral] = useState(true);
  const [repoScope, setRepoScope] = useState<RunnerPoolRecord['repoScope']>('all-org-repos');
  const [imageId, setImageId] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Autoscaler Load Simulator state
  const [simPoolId, setSimPoolId] = useState<string>('');
  const [queuedJobs, setQueuedJobs] = useState<number>(12);
  const [applyingScale, setApplyingScale] = useState(false);

  const selectedSimPool =
    runnerPools.find((p) => p.id === simPoolId) || runnerPools[0] || null;

  const computedTargetReplicas = selectedSimPool
    ? queuedJobs === 0
      ? selectedSimPool.scaleToZero
        ? 0
        : selectedSimPool.minReplicas
      : Math.min(selectedSimPool.maxReplicas, Math.max(selectedSimPool.minReplicas, queuedJobs))
    : 0;

  const handleCreatePool = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSubmitting(true);
    try {
      const effectiveMin = scaleToZero ? 0 : minReplicas;
      await addRunnerPool({
        name: name.trim(),
        label: label.trim() || name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        provider,
        architecture,
        vcpu,
        memoryGb,
        diskGb,
        gpuType: gpuType.trim(),
        minReplicas: effectiveMin,
        maxReplicas: Math.max(effectiveMin, maxReplicas),
        activeReplicas: effectiveMin,
        scaleToZero,
        cooldownSec,
        ephemeral,
        repoScope,
        imageId: imageId || runnerImages[0]?.id || '',
        status: 'active',
      });
      setName('');
      setLabel('');
      setGpuType('');
      setShowCreateForm(false);
    } finally {
      setSubmitting(false);
    }
  };

  const handleApplySimulatedScale = async () => {
    if (!selectedSimPool) return;
    setApplyingScale(true);
    try {
      await updateRunnerPool(selectedSimPool.id, {
        activeReplicas: computedTargetReplicas,
      });
    } finally {
      setApplyingScale(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Autoscaling Runner Pools
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Configure elastic scale-to-zero compute pools across Kubernetes, Firecracker microVMs, Docker, or bare metal.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowCreateForm((v) => !v)}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          {showCreateForm ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
          {showCreateForm ? 'Close Builder' : 'New Runner Pool'}
        </button>
      </div>

      {/* Create Pool Panel */}
      {showCreateForm && (
        <form
          onSubmit={handleCreatePool}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
        >
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            Create Autoscaling Scale Set
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Pool Display Name
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. GPU Inference Burst"
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                GitHub runs-on Label
              </label>
              <input
                type="text"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="e.g. gpu-l4-burst"
                className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Runtime Provider
              </label>
              <select
                value={provider}
                onChange={(e) => setProvider(e.target.value as RunnerPoolRecord['provider'])}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              >
                {PROVIDERS.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Architecture
              </label>
              <select
                value={architecture}
                onChange={(e) => setArchitecture(e.target.value as 'amd64' | 'arm64')}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              >
                <option value="amd64">amd64 (x86_64)</option>
                <option value="arm64">arm64 (Graviton / Ampere)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                vCPU per Runner
              </label>
              <input
                type="number"
                min={1}
                max={256}
                value={vcpu}
                onChange={(e) => setVcpu(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Memory (GB)
              </label>
              <input
                type="number"
                min={1}
                max={1024}
                value={memoryGb}
                onChange={(e) => setMemoryGb(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                NVMe Scratch (GB)
              </label>
              <input
                type="number"
                min={10}
                max={4096}
                value={diskGb}
                onChange={(e) => setDiskGb(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                GPU Class (Optional)
              </label>
              <input
                type="text"
                value={gpuType}
                onChange={(e) => setGpuType(e.target.value)}
                placeholder="e.g. NVIDIA L4"
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Min Warm Replicas
              </label>
              <input
                type="number"
                min={0}
                max={500}
                disabled={scaleToZero}
                value={scaleToZero ? 0 : minReplicas}
                onChange={(e) => setMinReplicas(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 disabled:opacity-50"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Max Burst Replicas
              </label>
              <input
                type="number"
                min={1}
                max={500}
                value={maxReplicas}
                onChange={(e) => setMaxReplicas(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Scale-Down Cooldown (s)
              </label>
              <input
                type="number"
                min={10}
                max={3600}
                value={cooldownSec}
                onChange={(e) => setCooldownSec(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Repository Scope
              </label>
              <select
                value={repoScope}
                onChange={(e) => setRepoScope(e.target.value as RunnerPoolRecord['repoScope'])}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              >
                <option value="all-org-repos">All organization repositories</option>
                <option value="selected-repos">Selected repositories only</option>
                <option value="public-only">Public repositories only</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Attached Custom Runner Image
              </label>
              <select
                value={imageId}
                onChange={(e) => setImageId(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              >
                <option value="">Default Base Ubuntu 24.04</option>
                {runnerImages.map((img) => (
                  <option key={img.id} value={img.id}>
                    {img.registry}/{img.name}:{img.tag} ({img.architecture})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-6 pt-4">
              <label className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={scaleToZero}
                  onChange={(e) => setScaleToZero(e.target.checked)}
                  className="h-4 w-4 accent-blue-600"
                />
                Scale to zero when idle
              </label>
              <label className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={ephemeral}
                  onChange={(e) => setEphemeral(e.target.checked)}
                  className="h-4 w-4 accent-blue-600"
                />
                Ephemeral 1-job isolation
              </label>
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors"
            >
              {submitting ? 'Creating...' : 'Save Runner Pool'}
            </button>
          </div>
        </form>
      )}

      {/* Autoscaling Demand Simulator */}
      {selectedSimPool && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-5">
            <div className="flex items-center gap-2.5">
              <Sliders className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Autoscaling Load Simulator
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Simulate incoming GitHub Actions webhook queue depth and test replica scaling bounds.
                </p>
              </div>
            </div>

            <select
              value={selectedSimPool.id}
              onChange={(e) => setSimPoolId(e.target.value)}
              className="px-3 py-1.5 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            >
              {runnerPools.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.label})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
            <div className="lg:col-span-6 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-600 dark:text-slate-400">
                  Simulated Queued Workflow Jobs
                </span>
                <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                  {queuedJobs} concurrent jobs
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={Math.max(20, selectedSimPool.maxReplicas + 10)}
                value={queuedJobs}
                onChange={(e) => setQueuedJobs(Number(e.target.value))}
                className="w-full accent-blue-600"
              />
              <div className="flex justify-between text-[11px] font-mono tabular-nums text-slate-400">
                <span>0 (Idle)</span>
                <span>Max Pool: {selectedSimPool.maxReplicas}</span>
                <span>{Math.max(20, selectedSimPool.maxReplicas + 10)} (Overflow)</span>
              </div>
            </div>

            <div className="lg:col-span-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-800 pt-4 lg:pt-0 lg:pl-6">
              <div className="grid grid-cols-3 gap-5">
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Target Nodes</p>
                  <p className="font-mono tabular-nums text-xl font-semibold text-slate-900 dark:text-white mt-0.5">
                    {computedTargetReplicas}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Active vCPU</p>
                  <p className="font-mono tabular-nums text-xl font-semibold text-slate-900 dark:text-white mt-0.5">
                    {computedTargetReplicas * selectedSimPool.vcpu}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Active RAM</p>
                  <p className="font-mono tabular-nums text-xl font-semibold text-slate-900 dark:text-white mt-0.5">
                    {computedTargetReplicas * selectedSimPool.memoryGb}G
                  </p>
                </div>
              </div>

              <button
                type="button"
                disabled={applyingScale}
                onClick={handleApplySimulatedScale}
                className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                {applyingScale ? 'Scaling...' : 'Apply Replica Target'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Pools Directory Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {runnerPools.length === 0 ? (
          <div className="p-10 text-center">
            <Layers className="w-7 h-7 text-slate-400 mx-auto mb-2" />
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              No autoscaling pools defined yet
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 mb-4">
              Create your first runner pool to execute workflows with custom hardware classes and scale-to-zero rules.
            </p>
            <button
              type="button"
              onClick={() => setShowCreateForm(true)}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors"
            >
              Create First Pool
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-6">Pool &amp; Label</th>
                  <th className="py-3 px-4">Compute Spec</th>
                  <th className="py-3 px-4">Scaling Bounds</th>
                  <th className="py-3 px-4">Isolation &amp; Scope</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-6 text-right">Controls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                {runnerPools.map((pool) => {
                  const attachedImage = runnerImages.find((img) => img.id === pool.imageId);
                  return (
                    <tr key={pool.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                      <td className="py-4 px-6">
                        <p className="font-medium text-slate-900 dark:text-slate-100">{pool.name}</p>
                        <p className="text-xs font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                          runs-on: {pool.label} · {pool.provider}
                        </p>
                      </td>
                      <td className="py-4 px-4 text-xs font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        <p>
                          {pool.vcpu} vCPU · {pool.memoryGb} GB RAM · {pool.diskGb} GB
                        </p>
                        <p className="text-slate-500 dark:text-slate-400 mt-0.5">
                          {pool.architecture}
                          {pool.gpuType ? ` · ${pool.gpuType}` : ''}
                          {attachedImage ? ` · ${attachedImage.name}:${attachedImage.tag}` : ''}
                        </p>
                      </td>
                      <td className="py-4 px-4 text-xs font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        <p>
                          Active {pool.activeReplicas} / Max {pool.maxReplicas}
                        </p>
                        <p className="text-slate-500 dark:text-slate-400 mt-0.5">
                          Min {pool.minReplicas} · {pool.scaleToZero ? 'Scale-to-zero' : 'Warm standby'} · {pool.cooldownSec}s cooldown
                        </p>
                      </td>
                      <td className="py-4 px-4 text-xs text-slate-600 dark:text-slate-300">
                        <p>{pool.ephemeral ? 'Ephemeral 1-job' : 'Persistent'}</p>
                        <p className="text-slate-500 dark:text-slate-400 mt-0.5">
                          {pool.repoScope === 'all-org-repos'
                            ? 'All org repos'
                            : pool.repoScope === 'selected-repos'
                            ? 'Selected repos'
                            : 'Public only'}
                        </p>
                      </td>
                      <td className="py-4 px-4 text-xs font-medium">
                        <span
                          className={
                            pool.status === 'active'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : pool.status === 'paused'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-slate-500'
                          }
                        >
                          {pool.status === 'active'
                            ? 'Active'
                            : pool.status === 'paused'
                            ? 'Paused'
                            : 'Draining'}
                        </span>
                      </td>
                      <td className="py-4 px-6 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() =>
                            updateRunnerPool(pool.id, {
                              status: pool.status === 'active' ? 'paused' : 'active',
                              activeReplicas: pool.status === 'active' ? 0 : Math.max(1, pool.minReplicas),
                            })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors mr-1"
                        >
                          {pool.status === 'active' ? (
                            <>
                              <Pause className="w-3.5 h-3.5" />
                              Pause
                            </>
                          ) : (
                            <>
                              <Play className="w-3.5 h-3.5" />
                              Resume
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteRunnerPool(pool.id)}
                          className="inline-flex items-center p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded-md transition-colors"
                          aria-label={`Delete ${pool.name}`}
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
    </div>
  );
}
