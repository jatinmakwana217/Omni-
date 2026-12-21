import { useState } from 'react';
import { ArrowRight, Boxes, GitBranch, Layers, Lock, Server, ShieldCheck } from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';

const HERO_IMAGE = '/src/assets/images/runner_architecture_hero_1797324350798.jpg';

export function AuthLanding() {
  const { signIn } = useWorkspace();
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  const handleSignIn = async () => {
    setSigningIn(true);
    setError(null);
    try {
      await signIn();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete Google sign-in.');
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      {/* 3-Zone Top Bar Contract */}
      <header className="w-full border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="max-w-7xl mx-auto px-6 py-4 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
          >
            ForgeRunner
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-400">
            <a href="#capabilities" className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              Capabilities
            </a>
            <a href="#architecture" className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              Autoscaling
            </a>
            <a href="#security" className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              Security
            </a>
            <a href="#open-source" className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              Open Source
            </a>
          </nav>

          <div className="shrink-0">
            <button
              type="button"
              onClick={handleSignIn}
              disabled={signingIn}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {signingIn ? 'Signing in...' : 'Open Console'}
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="flex-1 max-w-7xl w-full mx-auto px-6 py-14 lg:py-20">
        {/* Balanced 2-Column Hero Split */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center">
            <p className="text-sm font-medium text-blue-600 dark:text-blue-400 mb-3">
              Free &amp; Open-Source Runner Infrastructure · Apache-2.0
            </p>
            <h1 className="font-display text-4xl sm:text-5xl font-bold tracking-tight text-slate-900 dark:text-white leading-[1.1] text-balance mb-5">
              Run any GitHub repository on autoscaling custom runners.
            </h1>
            <p className="text-base text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl mb-8">
              Connect any public or organization GitHub repository, build hardened custom OCI runner images, scale compute pools from zero to hundreds of ephemeral nodes, and enforce OIDC deployment policies across your entire organization.
            </p>

            <div className="flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={handleSignIn}
                disabled={signingIn}
                className="inline-flex items-center gap-2.5 px-6 py-3 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <span>{signingIn ? 'Connecting workspace...' : 'Sign in with Google'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Self-host anywhere · Kubernetes, Firecracker, Docker, or bare metal
              </span>
            </div>

            {error && (
              <p className="mt-4 text-sm text-red-600 dark:text-red-400" role="alert">
                {error}
              </p>
            )}
          </div>

          <div className="lg:col-span-6">
            <div className="w-full h-full min-h-[300px] lg:min-h-[380px] rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900">
              {!imgFailed ? (
                <img
                  src={HERO_IMAGE}
                  alt="ForgeRunner modular autoscaling compute blades and isolated runner infrastructure"
                  referrerPolicy="no-referrer"
                  onError={() => setImgFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center p-8 text-slate-500 dark:text-slate-400">
                  <Server className="w-10 h-10 mb-3 text-blue-600" />
                  <span className="text-sm font-medium">ForgeRunner Distributed Compute Fabric</span>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Full-Width 4-Column Architectural Strip */}
        <section
          id="capabilities"
          className="mt-14 pt-12 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8"
        >
          <div id="architecture">
            <div className="flex items-center gap-2.5 text-slate-900 dark:text-white font-semibold text-sm mb-2">
              <GitBranch className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <span>Universal GitHub Access</span>
            </div>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Attach any GitHub repository or import an entire organization, inspect live branches and workflow YAML files, and dispatch jobs instantly.
            </p>
          </div>

          <div>
            <div className="flex items-center gap-2.5 text-slate-900 dark:text-white font-semibold text-sm mb-2">
              <Boxes className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <span>Custom Runner Images</span>
            </div>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Define multi-arch amd64/arm64 Dockerfiles with Node, Rust, Go, Python, CUDA, or Terraform pre-baked and Cosign digest verification.
            </p>
          </div>

          <div>
            <div className="flex items-center gap-2.5 text-slate-900 dark:text-white font-semibold text-sm mb-2">
              <Layers className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <span>Automatic Scaling to Zero</span>
            </div>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Provision ephemeral Firecracker microVMs or Kubernetes runner pods on demand, bursting up for monorepo builds and idling back to zero.
            </p>
          </div>

          <div id="security">
            <div className="flex items-center gap-2.5 text-slate-900 dark:text-white font-semibold text-sm mb-2">
              <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <span>Zero-Trust Deployments</span>
            </div>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Enforce short-lived OIDC tokens, single-job sandbox destruction, production approval gates, and SLSA provenance across every repo.
            </p>
          </div>
        </section>

        <section
          id="open-source"
          className="mt-14 pt-10 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6"
        >
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white mb-1">
              100% Free &amp; Open Source Self-Hosting
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Export ready-to-run Docker Compose, Kubernetes Helm ARC values, GitHub Actions YAML, and Linux/ARM64 bootstrap scripts directly from your console.
            </p>
          </div>
          <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
            <Lock className="w-4 h-4 text-slate-400" />
            <span>Apache-2.0 License · Zero vendor lock-in</span>
          </div>
        </section>
      </main>
    </div>
  );
}
