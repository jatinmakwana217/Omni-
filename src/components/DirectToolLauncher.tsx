import {
  CheckCircle2,
  Cpu,
  Download,
  ExternalLink,
  HardDrive,
  KeyRound,
  Layers,
  Loader2,
  Play,
  Route,
  Server,
  Square,
  Terminal,
  Wrench,
  Zap,
} from 'lucide-react';
import type {
  DirectToolAction,
  HostWorkspaceStatus,
  RepoRequirementItem,
  RepoSystemBlueprint,
} from '../types/runner';

interface DirectToolLauncherProps {
  blueprint: RepoSystemBlueprint | null;
  loadingBlueprint: boolean;
  hostStatus: HostWorkspaceStatus | null;
  hostBusy: string | null;
  onAutoLaunch: (opts?: { installDeps?: boolean; preferredMode?: 'static' | 'script' | 'python'; scriptName?: string }) => void;
  onExecuteTool: (tool: DirectToolAction) => void;
  onOpenLocalhostTab: () => void;
  onStopServer: () => void;
}

function getRequirementStatusStyle(status: RepoRequirementItem['status']): {
  label: string;
  className: string;
} {
  if (status === 'ready') {
    return { label: 'Ready', className: 'text-emerald-600 dark:text-emerald-400' };
  }
  if (status === 'needs-install') {
    return { label: '1-Click Install', className: 'text-amber-600 dark:text-amber-400' };
  }
  if (status === 'runner-pool') {
    return { label: 'Runner Pool', className: 'text-blue-600 dark:text-blue-400' };
  }
  return { label: 'Optional', className: 'text-slate-500 dark:text-slate-400' };
}

function getToolIcon(category: DirectToolAction['category']) {
  switch (category) {
    case 'api':
      return Route;
    case 'launch':
      return Server;
    case 'install':
      return Download;
    case 'build':
      return Layers;
    case 'test':
      return CheckCircle2;
    case 'ci':
      return Cpu;
    default:
      return Terminal;
  }
}

export function DirectToolLauncher({
  blueprint,
  loadingBlueprint,
  hostStatus,
  hostBusy,
  onAutoLaunch,
  onExecuteTool,
  onOpenLocalhostTab,
  onStopServer,
}: DirectToolLauncherProps) {
  if (loadingBlueprint && !blueprint) {
    return (
      <div className="p-8 flex flex-col items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400 min-h-[320px]">
        <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
        Inspecting repository system, requirements, and main tools...
      </div>
    );
  }

  if (!blueprint) {
    return (
      <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
        Load any GitHub repository to auto-detect its requirements and direct main tools.
      </div>
    );
  }

  const serverRunning = Boolean(hostStatus?.server.running);

  return (
    <div className="space-y-4">
      {/* 1. Primary 1-Click Direct Launch Banner */}
      <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-display text-sm font-bold text-slate-900 dark:text-white">
                {blueprint.stackLabel}
              </span>
              <span className="text-[11px] font-mono text-blue-600 dark:text-blue-400">
                · {blueprint.repoFullName}
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              {blueprint.summary}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          {serverRunning ? (
            <>
              <button
                type="button"
                onClick={onOpenLocalhostTab}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open Live Tool (127.0.0.1:{hostStatus?.server.port})
              </button>
              <button
                type="button"
                disabled={Boolean(hostBusy)}
                onClick={onStopServer}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg"
              >
                <Square className="w-3.5 h-3.5" />
                Stop Server
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={Boolean(hostBusy)}
              onClick={() =>
                onAutoLaunch({
                  installDeps: false,
                  preferredMode: blueprint.primaryLaunch.mode,
                  scriptName: blueprint.primaryLaunch.scriptName,
                })
              }
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors"
            >
              {hostBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />}
              {hostBusy ? `Running ${hostBusy}...` : blueprint.primaryLaunch.label}
            </button>
          )}

          {blueprint.primaryLaunch.needsInstall && blueprint.primaryLaunch.scriptName && (
            <button
              type="button"
              disabled={Boolean(hostBusy)}
              onClick={() =>
                onAutoLaunch({
                  installDeps: true,
                  preferredMode: 'script',
                  scriptName: blueprint.primaryLaunch.scriptName,
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:border-blue-400 disabled:opacity-50 rounded-lg transition-colors"
            >
              <HardDrive className="w-3.5 h-3.5" />
              Install & Start ({blueprint.primaryLaunch.scriptName})
            </button>
          )}
        </div>
      </div>

      {/* 2. Auto-Detected System Requirements Checklist */}
      <div className="p-4 border border-slate-200 dark:border-slate-800 rounded-xl space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
            <Wrench className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            Detected Requirements ({blueprint.requirements.length})
          </h3>
          <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
            {blueprint.cloned ? 'Synced with local host disk' : 'Live repository analysis'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {blueprint.requirements.map((req) => {
            const st = getRequirementStatusStyle(req.status);
            return (
              <div
                key={req.id}
                className="p-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg flex items-start justify-between gap-2"
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                    {req.label}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    Needs: {req.required}
                  </p>
                  <p className="text-[11px] font-mono text-slate-600 dark:text-slate-300 truncate">
                    Host: {req.hostValue}
                  </p>
                </div>
                <span className={`text-[11px] font-semibold whitespace-nowrap shrink-0 ${st.className}`}>
                  {st.label}
                </span>
              </div>
            );
          })}
        </div>

        {blueprint.envVars.length > 0 && (
          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="inline-flex items-center gap-1 font-medium text-slate-600 dark:text-slate-300 mr-1">
              <KeyRound className="w-3 h-3 text-slate-400" />
              Env keys:
            </span>
            {blueprint.envVars.slice(0, 8).map((k) => (
              <code
                key={k}
                className="px-1.5 py-0.5 font-mono bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 rounded"
              >
                {k}
              </code>
            ))}
          </div>
        )}
      </div>

      {/* 3. Direct Main Tools — Easy 1-Click Use */}
      <div className="p-4 border border-slate-200 dark:border-slate-800 rounded-xl space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
            <Play className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            Direct Main Tools ({blueprint.directTools.length})
          </h3>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Click any tool to launch directly
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {blueprint.directTools.map((tool) => {
            const Icon = getToolIcon(tool.category);
            return (
              <button
                key={tool.id}
                type="button"
                disabled={Boolean(hostBusy)}
                onClick={() => onExecuteTool(tool)}
                className="p-3 text-left bg-slate-50 dark:bg-slate-950 hover:bg-blue-50 dark:hover:bg-blue-950/30 border border-slate-200 dark:border-slate-800 hover:border-blue-300 dark:hover:border-blue-800 disabled:opacity-60 rounded-xl transition-colors group flex flex-col justify-between gap-2"
              >
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white group-hover:text-blue-700 dark:group-hover:text-blue-300">
                      <Icon className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                      {tool.title}
                    </span>
                    <Play className="w-3 h-3 text-slate-400 group-hover:text-blue-600 shrink-0" />
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                    {tool.description}
                  </p>
                </div>
                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                  $ {tool.commandLabel}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
