import { useMemo, useState } from 'react';
import { Boxes, Check, Copy, Download, Plus, Trash2, X } from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import { generateDockerfile } from '../lib/generators';
import type { RunnerImageRecord } from '../types/runner';

const AVAILABLE_TOOLS = [
  'node-22',
  'python-3.13',
  'go-1.24',
  'rust-stable',
  'docker-dind',
  'kubectl',
  'terraform',
  'playwright',
  'nix',
  'cuda-12.6',
  'cosign',
  'gh',
];

const BASE_IMAGES = [
  'ubuntu:24.04',
  'debian:bookworm-slim',
  'alpine:3.21',
  'nvidia/cuda:12.6.2-runtime-ubuntu24.04',
  'nixos/nix:latest',
];

export function ImagesView() {
  const { runnerImages, addRunnerImage, deleteRunnerImage } = useWorkspace();

  const [showBuilder, setShowBuilder] = useState(false);
  const [selectedImage, setSelectedImage] = useState<RunnerImageRecord | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Builder form state
  const [name, setName] = useState('custom-org-runner');
  const [tag, setTag] = useState('2026.1');
  const [registry, setRegistry] = useState('ghcr.io/forgerunner');
  const [baseImage, setBaseImage] = useState('ubuntu:24.04');
  const [architecture, setArchitecture] = useState<RunnerImageRecord['architecture']>('multi-arch');
  const [hardeningProfile, setHardeningProfile] =
    useState<RunnerImageRecord['hardeningProfile']>('ephemeral-microvm');
  const [ephemeralOnly, setEphemeralOnly] = useState(true);
  const [selectedTools, setSelectedTools] = useState<string[]>(['node-22', 'docker-dind', 'cosign']);
  const [setupScript, setSetupScript] = useState('corepack enable');
  const [saving, setSaving] = useState(false);

  const previewDockerfile = useMemo(
    () =>
      generateDockerfile({
        baseImage,
        architecture,
        tools: selectedTools,
        setupScript,
        hardeningProfile,
        ephemeralOnly,
      }),
    [baseImage, architecture, selectedTools, setupScript, hardeningProfile, ephemeralOnly]
  );

  const toggleTool = (tool: string) => {
    setSelectedTools((prev) =>
      prev.includes(tool) ? prev.filter((t) => t !== tool) : [...prev, tool].slice(0, 16)
    );
  };

  const handleSaveImage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      await addRunnerImage({
        name: name.trim(),
        tag: tag.trim() || 'latest',
        baseImage: baseImage.trim(),
        architecture,
        registry: registry.trim() || 'ghcr.io/forgerunner',
        tools: selectedTools,
        setupScript,
        hardeningProfile,
        ephemeralOnly,
        dockerfile: previewDockerfile,
      });
      setShowBuilder(false);
    } finally {
      setSaving(false);
    }
  };

  const handleCopy = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const handleDownloadDockerfile = (imgName: string, content: string) => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Dockerfile.${imgName}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Custom Runner Images
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Build reproducible, rootless OCI runner images with pre-baked toolchains, multi-arch support, and exportable Dockerfiles.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowBuilder((v) => !v)}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          {showBuilder ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
          {showBuilder ? 'Close Image Builder' : 'Create Custom Image'}
        </button>
      </div>

      {/* Interactive Custom Runner Image & Dockerfile Builder */}
      {showBuilder && (
        <form
          onSubmit={handleSaveImage}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6"
        >
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-6 space-y-4">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Image Specification
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Image Name
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="ubuntu-24.04-rust"
                    className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Version Tag
                  </label>
                  <input
                    type="text"
                    required
                    value={tag}
                    onChange={(e) => setTag(e.target.value)}
                    placeholder="2026.1"
                    className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    OCI Registry Namespace
                  </label>
                  <input
                    type="text"
                    value={registry}
                    onChange={(e) => setRegistry(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Base Image
                  </label>
                  <select
                    value={baseImage}
                    onChange={(e) => setBaseImage(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  >
                    {BASE_IMAGES.map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Target Architecture
                  </label>
                  <select
                    value={architecture}
                    onChange={(e) => setArchitecture(e.target.value as RunnerImageRecord['architecture'])}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  >
                    <option value="multi-arch">Multi-Arch (amd64 + arm64)</option>
                    <option value="amd64">amd64 (x86_64)</option>
                    <option value="arm64">arm64 (aarch64)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Security Hardening Profile
                  </label>
                  <select
                    value={hardeningProfile}
                    onChange={(e) =>
                      setHardeningProfile(e.target.value as RunnerImageRecord['hardeningProfile'])
                    }
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  >
                    <option value="ephemeral-microvm">Ephemeral MicroVM</option>
                    <option value="rootless-strict">Rootless Strict (UID 1001)</option>
                    <option value="privileged-dind">Privileged DinD Builder</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-2">
                  Pre-Installed Toolchains ({selectedTools.length}/16)
                </label>
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                  {AVAILABLE_TOOLS.map((tool) => {
                    const active = selectedTools.includes(tool);
                    return (
                      <button
                        key={tool}
                        type="button"
                        onClick={() => toggleTool(tool)}
                        className={`px-2.5 py-1.5 text-xs font-mono rounded-lg border text-left transition-colors truncate ${
                          active
                            ? 'bg-blue-600 border-blue-600 text-white'
                            : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        {tool}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Custom Bootstrap Script
                </label>
                <textarea
                  rows={3}
                  value={setupScript}
                  onChange={(e) => setSetupScript(e.target.value)}
                  placeholder="Optional shell lines baked into the runner image..."
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>

              <label className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={ephemeralOnly}
                  onChange={(e) => setEphemeralOnly(e.target.checked)}
                  className="h-4 w-4 accent-blue-600"
                />
                Enforce ephemeral single-job lifecycle inside container entrypoint
              </label>
            </div>

            {/* Live Dockerfile Preview */}
            <div className="lg:col-span-6 flex flex-col">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold text-slate-900 dark:text-white">
                  Live Generated Dockerfile
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy('preview', previewDockerfile)}
                  className="inline-flex items-center gap-1 text-xs text-blue-600 dark:text-blue-400 hover:underline"
                >
                  {copiedId === 'preview' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedId === 'preview' ? 'Copied' : 'Copy Dockerfile'}
                </button>
              </div>
              <pre className="flex-1 text-xs leading-relaxed font-mono bg-slate-950 text-slate-200 p-4 rounded-xl overflow-x-auto max-h-[420px]">
                {previewDockerfile}
              </pre>
              <div className="flex justify-end gap-3 mt-4">
                <button
                  type="button"
                  onClick={() => setShowBuilder(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors"
                >
                  {saving ? 'Saving Image...' : 'Register Runner Image'}
                </button>
              </div>
            </div>
          </div>
        </form>
      )}

      {/* Images Grid + Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div
          className={`${
            selectedImage ? 'lg:col-span-6' : 'lg:col-span-12'
          } bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden`}
        >
          {runnerImages.length === 0 ? (
            <div className="p-10 text-center">
              <Boxes className="w-7 h-7 text-slate-400 mx-auto mb-2" />
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                No custom runner images registered yet
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 mb-4">
                Create a custom OCI image spec with your organization&apos;s languages, CLI tools, and rootless hardening.
              </p>
              <button
                type="button"
                onClick={() => setShowBuilder(true)}
                className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors"
              >
                Build First Custom Image
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {runnerImages.map((img) => {
                const isSelected = selectedImage?.id === img.id;
                return (
                  <div
                    key={img.id}
                    onClick={() => setSelectedImage(img)}
                    className={`px-6 py-4 flex items-start justify-between gap-4 cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-blue-50/60 dark:bg-blue-950/30'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {img.registry}/{img.name}:{img.tag}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                        Base {img.baseImage} · {img.architecture} · {img.hardeningProfile}
                        {img.ephemeralOnly ? ' · Ephemeral' : ''}
                      </p>
                      {img.tools.length > 0 && (
                        <p className="text-xs font-mono text-slate-600 dark:text-slate-300 mt-1.5 truncate">
                          Toolchains: {img.tools.join(' · ')}
                        </p>
                      )}
                    </div>

                    <div
                      className="flex items-center gap-1 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => handleDownloadDockerfile(img.name, img.dockerfile)}
                        className="p-1.5 text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 rounded-md"
                        aria-label={`Download Dockerfile for ${img.name}`}
                      >
                        <Download className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (selectedImage?.id === img.id) setSelectedImage(null);
                          deleteRunnerImage(img.id);
                        }}
                        className="p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded-md"
                        aria-label={`Delete ${img.name}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {selectedImage && (
          <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <h2 className="font-mono text-sm font-semibold text-slate-900 dark:text-white truncate">
                  {selectedImage.registry}/{selectedImage.name}:{selectedImage.tag}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {selectedImage.architecture} · {selectedImage.hardeningProfile} · Base {selectedImage.baseImage}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedImage(null)}
                className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                aria-label="Close Dockerfile viewer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-800">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Dockerfile Specification
              </span>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => handleCopy(selectedImage.id, selectedImage.dockerfile)}
                  className="inline-flex items-center gap-1 text-xs text-blue-600 dark:text-blue-400 hover:underline"
                >
                  {copiedId === selectedImage.id ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  {copiedId === selectedImage.id ? 'Copied' : 'Copy'}
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadDockerfile(selectedImage.name, selectedImage.dockerfile)}
                  className="inline-flex items-center gap-1 text-xs text-blue-600 dark:text-blue-400 hover:underline"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download
                </button>
              </div>
            </div>

            <pre className="text-xs leading-relaxed font-mono bg-slate-950 text-slate-200 p-4 rounded-xl overflow-x-auto max-h-[420px]">
              {selectedImage.dockerfile}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
}
