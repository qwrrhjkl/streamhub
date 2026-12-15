const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizeDestinationTarget,
  canonicalDestinationTarget,
  findDestinationConflict,
} = require('../server/lib/destinations');

test('destination targets normalize split and complete RTMP addresses consistently', () => {
  const split = {
    protocol: 'rtmp',
    server: 'push.example.com/live/',
    streamKey: '/program',
  };
  const complete = {
    protocol: 'rtmp',
    url: 'RTMP://PUSH.EXAMPLE.COM:1935/live/program/',
  };

  assert.equal(normalizeDestinationTarget(split), 'rtmp://push.example.com/live/program');
  assert.equal(canonicalDestinationTarget(split), canonicalDestinationTarget(complete));
});

test('destination conflict detection names only a matching target and respects exclusions', () => {
  const destinations = [
    { id: 'dest-a', name: '主平台', protocol: 'rtmp', url: 'rtmp://push.example.com/live/program' },
    { id: 'dest-b', name: '备份平台', protocol: 'srt', url: 'srt://10.0.0.8:9000?latency=200' },
  ];
  const candidate = { protocol: 'rtmp', server: 'push.example.com/live', streamKey: 'program' };

  assert.equal(findDestinationConflict(destinations, candidate).name, '主平台');
  assert.equal(findDestinationConflict(destinations, candidate, 'dest-a'), null);
  assert.equal(findDestinationConflict(destinations, { ...candidate, streamKey: 'other' }), null);
});
