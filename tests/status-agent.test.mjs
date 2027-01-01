import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('agent -Once validates configuration without a device token or live telemetry', (t) => {
  const shell = process.platform === 'win32' ? 'powershell.exe' : 'pwsh';
  const result = spawnSync(shell, [
    '-NoProfile', '-NonInteractive', '-File', 'tools/status-agent/status-agent.ps1',
    '-ConfigPath', 'tools/status-agent/rules.example.json',
    '-TokenEnvName', 'SONETTO_FIXTURE_NO_CREDENTIAL', '-Once',
  ], { encoding: 'utf8', timeout: 15000, windowsHide: true });
  if (result.error?.code === 'ENOENT') return t.skip('PowerShell not installed');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Local check only.*Nothing sent/);
});

test('foreground presets have unique exact keys separate from existing background rules', () => {
  const read = file => JSON.parse(readFileSync('tools/status-agent/' + file, 'utf8'));
  const base = read('rules.example.json').apps;
  const preset = read('common-apps.json').apps;
  const seen = new Set(Object.keys(base).map(s => s.toLowerCase()));
  for (const { process, appName, category } of preset) {
    const key = process.toLowerCase();
    assert.ok(!seen.has(key), key);
    seen.add(key);
    assert.ok(appName && appName.length <= 40);
    assert.doesNotMatch(key, /[*/\\?:]|\.exe$|^(javaw?|game|client|lockapp|logonui|applicationframehost|client-win64-shipping)$/);
    assert.match(category, /^(game|coding|creative|writing|chat|music|browser|system|other)$/);
  }
  assert.ok(preset.some(app => app.process === 'cs2' && app.category === 'game'));
  assert.ok(preset.some(app => app.process === 'obs64' && app.category === 'creative'));
});

test('optional rules reload, revoke, fail closed and never expand background or media permissions', t => {
  const dir = mkdtempSync(join(tmpdir(), 'sonetto-apps-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const result = spawnSync(process.platform === 'win32' ? 'powershell.exe' : 'pwsh', [
    '-NoProfile', '-NonInteractive', '-Command', `
      $ErrorActionPreference = 'Stop'
      $fixture = Join-Path $env:SONETTO_RULE_TEST 'rules.json'
      Copy-Item tools/status-agent/rules.example.json $fixture
      . ./tools/status-agent/status-agent.ps1 -ConfigPath $fixture -Once
      if ($extraMap.Count) { throw 'Extra collection must be opt-in' }
      $rule = @{ process = 'PrivateKey.exe'; appName = 'Demo'; category = 'game' }
      Save-SonettoAppMap $extraPath @($rule, @{process='TestSong';appName='Test';category='music'})
      Update-SonettoForegroundRules
      $hit = Resolve-SonettoForeground 'privateKEY' $appMap $extraMap
      if ($hit.appName -ne 'Demo' -or $hit.category -ne 'game' -or $hit.Count -ne 2) { throw 'Public fields' }
      if ($appMap.ContainsKey('PrivateKey') -or $mediaSources.ContainsKey('TestSong.exe')) { throw 'Extra access' }
      if (Resolve-SonettoForeground 'PrivateKeyHelper' $appMap $extraMap) { throw 'Partial match' }
      if ((Resolve-SonettoForeground 'Code' $appMap @{Code=$rule}).appName -ne 'VS Code') { throw 'Base precedence' }
      foreach ($key in @('LockApp.exe', 'LogonUI', 'unknown*', 'C:\\local\\app.exe')) {
        $rejected = $false
        try { [void](Get-SonettoProcessKey $key) } catch { $rejected = $true }
        if (-not $rejected) { throw 'Invalid key allowed' }
      }
      Save-SonettoAppMap $extraPath @()
      [IO.File]::SetLastWriteTimeUtc($extraPath, [DateTime]::UtcNow.AddSeconds(2))
      Update-SonettoForegroundRules
      if ($extraMap.Count) { throw 'Revoked rule' }
      Copy-Item tools/status-agent/common-apps.json $extraPath -Force
      Update-SonettoForegroundRules
      if ($extraMap.cs2.category -ne 'game') { throw 'Missing presets' }
      [IO.File]::WriteAllText($extraPath, '{')
      [IO.File]::SetLastWriteTimeUtc($extraPath, [DateTime]::UtcNow.AddSeconds(4))
      $Once = $false
      Update-SonettoForegroundRules
      if ($extraMap.Count) { throw 'Corrupt rules' }
      'Passed'
    `,
  ], { env: { ...process.env, SONETTO_RULE_TEST: dir }, encoding: 'utf8', timeout: 15000, windowsHide: true });
  if (result.error?.code === 'ENOENT') return t.skip('PowerShell not installed');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Passed/);
});
