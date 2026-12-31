import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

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
