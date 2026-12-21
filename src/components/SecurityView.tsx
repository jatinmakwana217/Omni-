import { useState } from 'react';
import { Plus, ShieldCheck, Trash2, X } from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import type { SecurityPolicyRecord } from '../types/runner';

export function SecurityView() {
  const {
    securityPolicies,
    repositories,
    addSecurityPolicy,
    updateSecurityPolicy,
    deleteSecurityPolicy,
    updateRepository,
  } = useWorkspace();

  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [category, setCategory] = useState<SecurityPolicyRecord['category']>('oidc');
  const [enforcement, setEnforcement] = useState<SecurityPolicyRecord['enforcement']>('enforce');
  const [scope, setScope] = useState('All organization repositories');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);

  const handleAddPolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !description.trim()) return;
    setSaving(true);
    try {
      await addSecurityPolicy({
        name: name.trim(),
        category,
        enforcement,
        scope: scope.trim() || 'All organization repositories',
        description: description.trim(),
        enabled: true,
      });
      setName('');
      setDescription('');
      setShowForm(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Security &amp; Deployment Policies
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Enforce OIDC identity federation, single-job sandbox isolation, signed image allowlists, and production gates across every repository.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowForm((v) => !v)}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          {showForm ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
          {showForm ? 'Close Policy Form' : 'New Security Policy'}
        </button>
      </div>

      {showForm && (
        <form
          onSubmit={handleAddPolicy}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
        >
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            Create Organization Guardrail
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Policy Name
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Restrict Egress to Verified Registries"
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Category
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as SecurityPolicyRecord['category'])}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              >
                <option value="oidc">OIDC Federation</option>
                <option value="isolation">Sandbox Isolation</option>
                <option value="registry">Image Registry Allowlist</option>
                <option value="approval">Deployment Approval Gate</option>
                <option value="network">Egress Network Policy</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Enforcement Mode
              </label>
              <select
                value={enforcement}
                onChange={(e) => setEnforcement(e.target.value as SecurityPolicyRecord['enforcement'])}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              >
                <option value="enforce">Enforce (Block non-compliant runs)</option>
                <option value="audit">Audit (Log findings only)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Target Scope
              </label>
              <input
                type="text"
                required
                value={scope}
                onChange={(e) => setScope(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Rule Description
              </label>
              <input
                type="text"
                required
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Describe what this guardrail verifies before workflows run..."
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg"
            >
              {saving ? 'Saving...' : 'Save Policy'}
            </button>
          </div>
        </form>
      )}

      {/* Policies List */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            Active Organization Guardrails
          </h2>
        </div>

        {securityPolicies.length === 0 ? (
          <div className="p-10 text-center">
            <ShieldCheck className="w-7 h-7 text-slate-400 mx-auto mb-2" />
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              No security policies configured yet
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 mb-4">
              Add OIDC, ephemeral isolation, or signed image allowlist policies to protect deployment workflows.
            </p>
            <button
              type="button"
              onClick={() => setShowForm(true)}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
            >
              Create First Policy
            </button>
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {securityPolicies.map((pol) => (
              <div
                key={pol.id}
                className="px-6 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {pol.name}
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                    {pol.description}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    Category: {pol.category} · Scope: {pol.scope}
                  </p>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <select
                    aria-label={`Enforcement mode for ${pol.name}`}
                    value={pol.enforcement}
                    onChange={(e) =>
                      updateSecurityPolicy(pol.id, {
                        enforcement: e.target.value as SecurityPolicyRecord['enforcement'],
                      })
                    }
                    className="px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200"
                  >
                    <option value="enforce">Enforce</option>
                    <option value="audit">Audit</option>
                  </select>

                  <button
                    type="button"
                    onClick={() => updateSecurityPolicy(pol.id, { enabled: !pol.enabled })}
                    className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                      pol.enabled
                        ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                        : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {pol.enabled ? 'Enabled' : 'Disabled'}
                  </button>

                  <button
                    type="button"
                    onClick={() => deleteSecurityPolicy(pol.id)}
                    className="p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded-md"
                    aria-label={`Delete policy ${pol.name}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Repository-Level Deployment Compliance Matrix */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            Repository Deployment Controls
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Toggle per-repository OIDC trust federation and production manual approval gates.
          </p>
        </div>

        {repositories.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            Connect repositories to manage repository-level OIDC and approval gates.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-6">Repository</th>
                  <th className="py-3 px-4">Visibility</th>
                  <th className="py-3 px-4">OIDC Federation</th>
                  <th className="py-3 px-6 text-right">Production Approval Gate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                {repositories.map((repo) => (
                  <tr key={repo.id}>
                    <td className="py-3 px-6 font-mono text-sm text-slate-900 dark:text-slate-100">
                      {repo.fullName}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">
                      {repo.visibility}
                    </td>
                    <td className="py-3 px-4">
                      <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={repo.oidcEnabled}
                          onChange={(e) =>
                            updateRepository(repo.id, { oidcEnabled: e.target.checked })
                          }
                          className="h-4 w-4 accent-blue-600"
                        />
                        {repo.oidcEnabled ? 'Enforced' : 'Disabled'}
                      </label>
                    </td>
                    <td className="py-3 px-6 text-right">
                      <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={repo.requireApproval}
                          onChange={(e) =>
                            updateRepository(repo.id, { requireApproval: e.target.checked })
                          }
                          className="h-4 w-4 accent-blue-600"
                        />
                        {repo.requireApproval ? 'Required' : 'Auto-deploy'}
                      </label>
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
