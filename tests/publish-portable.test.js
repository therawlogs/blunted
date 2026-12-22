import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('portable HTML dist bundle stays offline, deterministic, and free of network calls in publish-ui.js', () => {
  const publishUiSrc = readFileSync(new URL('../src/ui/publish-ui.js', import.meta.url), 'utf8');
  assert.doesNotMatch(publishUiSrc, /\bfetch\s*\(/);
  assert.doesNotMatch(publishUiSrc, /XMLHttpRequest/);
  assert.doesNotMatch(publishUiSrc, /\.innerHTML\b/);

  const tmp = mkdtempSync(join(tmpdir(), 'blunted-pub-port-'));
  try {
    const out1 = join(tmp, 'a.html');
    const out2 = join(tmp, 'b.html');
    execFileSync(process.execPath, ['scripts/build.mjs', '--out', out1], { cwd: new URL('..', import.meta.url), stdio: 'pipe' });
    execFileSync(process.execPath, ['scripts/build.mjs', '--out', out2], { cwd: new URL('..', import.meta.url), stdio: 'pipe' });
    const h1 = readFileSync(out1, 'utf8');
    const h2 = readFileSync(out2, 'utf8');
    assert.equal(h1, h2);
    assert.equal(/src="https?:|href="https?:|@import|from "https?:|import\( "https?:/i.test(h1), false);
    assert.ok(h1.includes('BluntedPublishUI'));
    assert.ok(h1.includes('BluntedWorkerBoot'));
    assert.ok(h1.includes('renderPublishHtml'));
    assert.ok(h1.includes('buildPublishPayload'));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
