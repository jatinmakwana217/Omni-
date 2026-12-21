import { useMemo, useState } from 'react';
import { Check, Copy, Download, Save, Server } from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import {
  generateBootstrapScript,
  generateDockerComposeConfig,
  generateHelmValuesYaml,
} from '../lib/generators';

type ConfigTab = 'compose' | 'helm' | 'agent';

export function SelfHostView() {
  const { profile, runnerPools, runnerImages, updateOrgName } = useWorkspace();
  const [orgDraft, setOrgDraft] = useState(profile?.orgName || 'acme-org');
  const [savingOrg, setSavingOrg] = useState(false);
  const [savedOrgToast, setSavedOrgToast] = useState(false);
  const [activeTab, setActiveTab] = useState<ConfigTab>('compose');
  const [copied, setCopied] = useState(false);

  const orgName = profile?.orgName || orgDraft || 'acme-org';

  const configs = useMemo(
    () => ({
      compose: {
        filename: 'docker-compose.yml',
        title: 'Docker Compose Self-Host Stack',
        subtitle: 'Launch ForgeRunner controller and an autoscaling rootless runner pool on any Linux VPS or homelab.',
        content: generateDockerComposeConfig(orgName, runnerPools, runnerImages),
      },
      helm: {
        filename: 'values.yaml',
        title: 'Kubernetes Actions Runner Controller (Helm)',
        subtitle: 'Deploy ephemeral Firecracker / rootless runner scale sets across all repositories in your GitHub organization.',
        content: generateHelmValuesYaml(orgName, runnerPools, runnerImages),
      },
      agent: {
        filename: 'forgerunner-agent.sh',
        title: 'Bare-Metal & VM Ephemeral Runner Bootstrap',
        subtitle: 'Turn any amd64 or arm64 Linux machine into a single-job ephemeral GitHub runner registered to your organization.',
        content: generateBootstrapScript(orgName, runnerPools[0]?.label || 'org-default-linux'),
      },
    }),
    [orgName, runnerPools, runnerImages]
  );

  const current = configs[activeTab];

  const handleSaveOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orgDraft.trim()) return;
    setSavingOrg(true);
    try {
      await updateOrgName(orgDraft.trim());
      setSavedOrgToast(true);
      setTimeout(() => setSavedOrgToast(false), 2000);
    } finally {
      setSavingOrg(false);
    }
  };

  const handleCopy = async () => {
    await navigator.clipboard.writeText(current.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleDownload = () => {
    const blob = new Blob([current.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = current.filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          Open-Source Self-Hosting Kit
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
          Export Apache-2.0 infrastructure configurations generated directly from your configured autoscaling pools and custom runner images.
        </p>
      </div>

      {/* Organization Settings */}
      <form
        onSubmit={handleSaveOrg}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col md:flex-row md:items-end justify-between gap-4"
      >
        <div className="flex-1 max-w-md">
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
            GitHub Organization Namespace
          </label>
          <input
            type="text"
            value={orgDraft}
            onChange={(e) => setOrgDraft(e.target.value)}
            placeholder="your-github-org"
            className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
          />
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Used across exported Helm scale sets, Docker Compose services, and bootstrap scripts.
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {savedOrgToast && (
            <span className="text-xs text-emerald-600 dark:text-emerald-400 font-medium">
              Saved
            </span>
          )}
          <button
            type="submit"
            disabled={savingOrg}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
          >
            <Save className="w-4 h-4" />
            {savingOrg ? 'Updating...' : 'Save Organization'}
          </button>
        </div>
      </form>

      {/* Exportable Config Selector & Viewer */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 rounded-lg">
            <button
              type="button"
              onClick={() => setActiveTab('compose')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                activeTab === 'compose'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Docker Compose
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('helm')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                activeTab === 'helm'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Kubernetes Helm ARC
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('agent')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                activeTab === 'agent'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Linux / ARM64 Agent
            </button>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Download {current.filename}
            </button>
          </div>
        </div>

        <div className="p-6 space-y-4">
          <div className="flex items-start gap-3">
            <Server className="w-4 h-4 text-blue-600 mt-0.5 shrink-0" />
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                {current.title}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {current.subtitle}
              </p>
            </div>
          </div>

          <pre className="text-xs leading-relaxed font-mono bg-slate-950 text-slate-200 p-5 rounded-xl overflow-x-auto max-h-[480px]">
            {current.content}
          </pre>
        </div>
      </div>
    </div>
  );
}
