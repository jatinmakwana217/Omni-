/**
 * Verbatim validation helpers synchronized with firebase-blueprint.json & firestore.rules.
 */

export const REPO_FULLNAME_REGEX = /^[a-zA-Z0-9_.\-]+\/[a-zA-Z0-9_.\-]+$/;
export const IMAGE_NAME_REGEX = /^[a-z0-9][a-z0-9._\-]*$/;
export const POOL_LABEL_REGEX = /^[a-z0-9][a-z0-9\-_]*$/;
export const DOC_ID_REGEX = /^[a-zA-Z0-9_\-]+$/;

export function clampText(value: string, maxLength: number): string {
  return value.trim().slice(0, maxLength);
}

export function clampNumber(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function makeSafeDocId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  const ts = Date.now().toString(36);
  const cleanPrefix = prefix.toLowerCase().replace(/[^a-z0-9_\-]/g, '').slice(0, 24) || 'doc';
  return `${cleanPrefix}_${ts}_${rand}`;
}

export function parseGitHubRepoInput(raw: string): { owner: string; repo: string; fullName: string } | null {
  let cleaned = raw.trim();
  cleaned = cleaned.split(/[?#]/)[0];
  cleaned = cleaned.replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, '');
  cleaned = cleaned.replace(/\.git$/i, '');
  cleaned = cleaned.replace(/^\/+|\/+$/g, '');
  const parts = cleaned.split('/').filter(Boolean);
  if (parts.length < 2) return null;
  const fullName = `${parts[0]}/${parts[1]}`;
  if (!REPO_FULLNAME_REGEX.test(fullName) || fullName.length > 160) return null;
  return { owner: parts[0], repo: parts[1], fullName };
}

export function formatUserError(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  if (!raw) return fallback;
  if (raw.startsWith('{') && raw.includes('"error"')) {
    try {
      const parsed = JSON.parse(raw) as { error?: string };
      if (parsed?.error) return parsed.error;
    } catch {
      // fall through
    }
  }
  return raw;
}

export function sanitizeSlug(input: string, fallback: string): string {
  const slug = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9._\-]+/g, '-')
    .replace(/^[^a-z0-9]+/, '')
    .slice(0, 64);
  return slug.length >= 2 ? slug : fallback;
}
