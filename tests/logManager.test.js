const test = require('node:test');
const assert = require('node:assert/strict');

const { describeFile } = require('../server/lib/logManager');

test('an inactive unsuffixed task log is displayed as ended at its last write time', () => {
  const mtimeMs = Date.parse('2026-12-03T14:13:22.000Z');
  const store = {
    getState() {
      return {
        pipelines: [{ id: 'pipe-a1', name: '明星一备分发' }],
        destinations: [],
        recordingJobs: [],
      };
    },
  };

  const entry = describeFile('pipe-a1-relay-20261203T112506Z.log', {
    sizeBytes: 100,
    mtimeMs,
    active: false,
  }, store);

  assert.equal(entry.active, false);
  assert.equal(entry.deletable, true);
  assert.match(entry.displayName, /明星一备分发 \/ 共享转推 \/ .+ ~ .+/);
  assert.doesNotMatch(entry.displayName, /持续推流中/);
});
