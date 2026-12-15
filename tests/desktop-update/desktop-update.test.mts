// Desktop app updates: reading the latest published GitHub release (fake fetch, no network).
// Run: npm run test:desktop-update
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadDesktopUpdate, compareVersions, minimumFromNotes, cleanNotes, UPDATE_MANIFEST } from '../../src/lib/desktop-update.ts';

const REPO = 'acme/scandine-pos-releases';
const SHA = 'a'.repeat(128);
const DL = `https://github.com/${REPO}/releases/download/v0.1.13/`;

const release = (over: any = {}) => ({
  tag_name: 'v0.1.13',
  body: 'Faster table list.\r\n\r\nMinimum version: 0.1.13\r\n',
  published_at: '2026-12-15T08:00:00Z',
  assets: [
    { name: 'Scandine-POS-Setup-x64.exe', size: 1234, browser_download_url: `${DL}Scandine-POS-Setup-x64.exe` },
    { name: UPDATE_MANIFEST, size: 99, browser_download_url: `${DL}${UPDATE_MANIFEST}` },
  ],
  ...over,
});
const manifest = (over: any = {}) => ({ version: '0.1.13', file: 'Scandine-POS-Setup-x64.exe', size: 1234, sha512: SHA, ...over });

function fakeFetch(rel: any, man: any = manifest(), status = 200) {
  const calls: { url: string; init: any }[] = [];
  const fn = async (url: string, init: any) => {
    calls.push({ url, init });
    if (url.startsWith('https://api.github.com/')) return { ok: status === 200, status, json: async () => rel };
    if (url.endsWith(UPDATE_MANIFEST)) return { ok: true, status: 200, json: async () => man };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  return Object.assign(fn, { calls });
}

test('versions compare by number, not as text', () => {
  assert.equal(compareVersions('0.1.9', '0.1.10'), -1);
  assert.equal(compareVersions('0.2.0', '0.1.99'), 1);
  assert.equal(compareVersions('1.0.0', '1.0.0'), 0);
});

test('minimum version comes from its own line in the release notes', () => {
  assert.equal(minimumFromNotes('Fixes\nMinimum version: 0.1.13'), '0.1.13');
  assert.equal(minimumFromNotes('minimum-version = v0.2.0'), '0.2.0');
  assert.equal(minimumFromNotes('We raised the minimum version: 0.1.13 later'), null, 'must be its own line');
  assert.equal(minimumFromNotes(null), null);
  assert.equal(cleanNotes('Fixes\r\n\r\nMinimum version: 0.1.13\r\n'), 'Fixes');
});

test('the latest published release is offered with its checksum and minimum version', async () => {
  const f = fakeFetch(release());
  const r = await loadDesktopUpdate({ repo: REPO, fetch: f });
  assert.deepEqual(r, {
    success: true,
    latest: { version: '0.1.13', url: `${DL}Scandine-POS-Setup-x64.exe`, size: 1234, sha512: SHA, notes: 'Faster table list.', publishedAt: '2026-12-15T08:00:00Z' },
    minimumVersion: '0.1.13',
  });
  assert.equal(f.calls[0].url, `https://api.github.com/repos/${REPO}/releases/latest`);
  assert.equal(f.calls[0].init.headers.Authorization, undefined, 'no token unless one is set');
});

test('an optional token is sent to the GitHub API only', async () => {
  const f = fakeFetch(release());
  await loadDesktopUpdate({ repo: REPO, token: 'tok', fetch: f });
  assert.equal(f.calls[0].init.headers.Authorization, 'Bearer tok');
  assert.equal(f.calls[1].init.headers.Authorization, undefined);
});

test('nothing is offered when the repo is not set or not valid', async () => {
  for (const repo of [undefined, '', 'no-slash', 'a/b/c', 'https://github.com/a/b']) {
    const f = fakeFetch(release());
    const r = await loadDesktopUpdate({ repo, fetch: f });
    assert.equal(r.latest, null);
    assert.equal(r.reason, 'not-configured');
    assert.equal(f.calls.length, 0);
  }
});

test('no published release, or GitHub down: nothing offered, no error thrown', async () => {
  assert.equal((await loadDesktopUpdate({ repo: REPO, fetch: fakeFetch(null, null, 404) })).reason, 'no-release');
  assert.equal((await loadDesktopUpdate({ repo: REPO, fetch: fakeFetch(null, null, 500) })).reason, 'github-error');
  const throwing = async () => { throw new Error('network'); };
  assert.equal((await loadDesktopUpdate({ repo: REPO, fetch: throwing as any })).reason, 'github-error');
});

test('a manifest that does not match the release is refused', async () => {
  const cases: [any, any, string][] = [
    [release({ tag_name: 'latest' }), manifest(), 'bad-tag'],
    [release({ assets: release().assets.slice(0, 1) }), manifest(), 'missing-manifest'],
    [release(), manifest({ version: '0.1.12' }), 'bad-manifest'],
    [release(), manifest({ sha512: 'xyz' }), 'bad-manifest'],
    [release(), manifest({ size: 999 }), 'bad-manifest'],
    [release(), manifest({ file: 'other.exe' }), 'missing-installer'],
  ];
  for (const [rel, man, reason] of cases) {
    const r = await loadDesktopUpdate({ repo: REPO, fetch: fakeFetch(rel, man) });
    assert.equal(r.latest, null, reason);
    assert.equal(r.reason, reason);
  }
});

test('download links must point at the configured repo', async () => {
  const rel = release();
  rel.assets[0].browser_download_url = 'https://evil.example/Scandine-POS-Setup-x64.exe';
  const r = await loadDesktopUpdate({ repo: REPO, fetch: fakeFetch(rel) });
  assert.equal(r.reason, 'missing-installer');
});

test('a minimum above the offered version is ignored (it could never be met)', async () => {
  const r = await loadDesktopUpdate({ repo: REPO, fetch: fakeFetch(release({ body: 'Minimum version: 0.2.0' })) });
  assert.equal(r.latest?.version, '0.1.13');
  assert.equal(r.minimumVersion, null);
  const r2 = await loadDesktopUpdate({ repo: REPO, fetch: fakeFetch(release({ body: null })) });
  assert.equal(r2.minimumVersion, null);
  assert.equal(r2.latest?.notes, '');
});
