import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';

function docker(...args) {
  return execFileSync('docker', args, { encoding: 'utf8', timeout: 10000 }).trim();
}

test('the packaged notification service is healthy and private in full Compose', () => {
  const id = docker('compose', '--profile', 'full', 'ps', '-q', 'svc-08');
  assert.ok(id, 'Start the full profile before running this check.');
  assert.equal(docker('inspect', '--format', '{{.State.Health.Status}}', id), 'healthy');
  const bindings = JSON.parse(docker('inspect', '--format', '{{json .HostConfig.PortBindings}}', id));
  assert.deepEqual(Object.keys(bindings ?? {}), []);

  const probe = `
    const origin = 'http://127.0.0.1:' + process.env.SVC_08_PORT;
    const paths = ['/health/live', '/health/ready', '/v1/users/runtime-test/notifications',
      '/v1/users/runtime-test/notification-preferences'];
    Promise.all(paths.map(async path => {
      const response = await fetch(origin + path);
      return response.status;
    })).then(statuses => {
      console.log(JSON.stringify({ statuses, uid: process.getuid(), version: process.version }));
    }).catch(() => { process.exitCode = 1; });
  `;
  const result = JSON.parse(docker('compose', '--profile', 'full', 'exec', '-T', 'svc-08', 'node', '-e', probe));
  assert.deepEqual(result.statuses, [200, 200, 401, 401]);
  assert.ok(result.uid > 0);
  assert.match(result.version, /^v22\./);
});
