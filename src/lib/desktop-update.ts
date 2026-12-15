// Scandine POS (desktop app) updates: which version is current, and the oldest one still allowed.
//
// The installers live on GitHub Releases in a PUBLIC repo set by DESKTOP_RELEASES_REPO ("owner/name").
// A release counts only once it is PUBLISHED: drafts and pre-releases are ignored, so a release can be
// uploaded and checked first, then published when it should go out to the shops.
//
// Each release holds two files from the desktop build (release/<version>/):
//   Scandine-POS-Setup-x64.exe   the installer
//   scandine-update.json         { version, file, size, sha512 } of that installer
// Optional line in the release notes:   Minimum version: 0.1.13
// PCs older than that are asked to update before they carry on.
//
// GET /api/desktop/update returns the result (no sign-in: versions and a public download link only).

export const UPDATE_MANIFEST = 'scandine-update.json';
const VERSION_RE = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const REPO_RE = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const SHA512_RE = /^[a-f0-9]{128}$/;
const MINIMUM_RE = /^\s*minimum[ -]?version\s*[:=]\s*v?(\d{1,4}\.\d{1,4}\.\d{1,4})\s*$/im;

export type DesktopRelease = {
  version: string;
  url: string;
  size: number;
  sha512: string;
  notes: string;
  publishedAt: string | null;
};

export type DesktopUpdateInfo = {
  success: true;
  latest: DesktopRelease | null;
  minimumVersion: string | null;
  /** why there is no release to offer (for support; the app just sees "no update") */
  reason?: 'not-configured' | 'no-release' | 'bad-tag' | 'missing-manifest' | 'bad-manifest' | 'missing-installer' | 'github-error';
};

export const isVersion = (v: unknown): v is string => typeof v === 'string' && VERSION_RE.test(v);

/** -1, 0 or 1. Both must be plain x.y.z versions. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
}

/** "Minimum version: 0.1.13" in the release notes (own line, case and v-prefix ignored). */
export function minimumFromNotes(body: unknown): string | null {
  if (typeof body !== 'string') return null;
  return MINIMUM_RE.exec(body)?.[1] ?? null;
}

/** Release notes for the app, without the minimum-version line. */
export function cleanNotes(body: unknown): string {
  if (typeof body !== 'string') return '';
  return body.replace(new RegExp(MINIMUM_RE.source, 'gim'), '').replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 1000);
}

type FetchLike = (url: string, init?: RequestInit) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;
type GhAsset = { name?: unknown; size?: unknown; browser_download_url?: unknown };
type GhRelease = { tag_name?: unknown; body?: unknown; published_at?: unknown; assets?: unknown };
type Manifest = { version?: unknown; file?: unknown; size?: unknown; sha512?: unknown };

const none = (reason: DesktopUpdateInfo['reason']): DesktopUpdateInfo => ({ success: true, latest: null, minimumVersion: null, reason });

/** Reads the latest published release from GitHub. Never throws. */
export async function loadDesktopUpdate(opts: { repo?: string | null; token?: string | null; fetch: FetchLike }): Promise<DesktopUpdateInfo> {
  const repo = (opts.repo || '').trim();
  if (!REPO_RE.test(repo)) return none('not-configured');
  try {
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'scandine-update-check',
    };
    const token = (opts.token || '').trim();
    if (token) headers.Authorization = `Bearer ${token}`;

    const res = await opts.fetch(`https://api.github.com/repos/${repo}/releases/latest`, { headers, cache: 'no-store', signal: AbortSignal.timeout(10_000) });
    if (res.status === 404) return none('no-release');
    if (!res.ok) return none('github-error');
    const release = ((await res.json()) ?? {}) as GhRelease;

    const version = String(release.tag_name ?? '').trim().replace(/^v/i, '');
    if (!isVersion(version)) return none('bad-tag');

    const assets: GhAsset[] = Array.isArray(release.assets) ? release.assets : [];
    const downloadBase = `https://github.com/${repo}/releases/download/`;
    const fromRepo = (a: GhAsset): a is GhAsset & { browser_download_url: string } =>
      typeof a?.browser_download_url === 'string' && a.browser_download_url.startsWith(downloadBase);

    const manifestAsset = assets.find((a) => a?.name === UPDATE_MANIFEST && fromRepo(a)) as (GhAsset & { browser_download_url: string }) | undefined;
    if (!manifestAsset) return none('missing-manifest');
    const mres = await opts.fetch(manifestAsset.browser_download_url, { headers: { 'User-Agent': 'scandine-update-check' }, cache: 'no-store', signal: AbortSignal.timeout(10_000) });
    if (!mres.ok) return none('github-error');
    const manifest = (await mres.json().catch(() => null)) as Manifest | null;

    // the manifest must describe THIS release's installer (catches a file uploaded to the wrong release)
    if (!manifest || manifest.version !== version || typeof manifest.file !== 'string'
      || typeof manifest.sha512 !== 'string' || !SHA512_RE.test(manifest.sha512)
      || typeof manifest.size !== 'number' || !Number.isSafeInteger(manifest.size) || manifest.size <= 0) {
      return none('bad-manifest');
    }
    const installer = assets.find((a) => a?.name === manifest.file && fromRepo(a)) as (GhAsset & { browser_download_url: string }) | undefined;
    if (!installer) return none('missing-installer');
    if (installer.size !== manifest.size) return none('bad-manifest');

    const latest: DesktopRelease = {
      version,
      url: installer.browser_download_url,
      size: manifest.size,
      sha512: manifest.sha512,
      notes: cleanNotes(release.body),
      publishedAt: typeof release.published_at === 'string' ? release.published_at : null,
    };
    // a minimum above the version on offer could never be met: ignore it rather than lock PCs out
    const min = minimumFromNotes(release.body);
    const minimumVersion = min && compareVersions(min, version) <= 0 ? min : null;
    return { success: true, latest, minimumVersion };
  } catch {
    return none('github-error');
  }
}
