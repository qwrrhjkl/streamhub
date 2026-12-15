function hasUrlScheme(value) {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(String(value || ''));
}

function normalizeDestinationTarget(destination = {}) {
  const protocol = String(destination.protocol || 'rtmp').trim().toLowerCase();
  const explicitUrl = String(destination.url || '').trim();
  if (explicitUrl) {
    if (protocol !== 'file' && !hasUrlScheme(explicitUrl)) {
      return `${protocol}://${explicitUrl.replace(/^\/+/, '')}`;
    }
    return explicitUrl;
  }

  let server = String(destination.server || '').trim();
  const streamKey = String(destination.streamKey || '').trim();
  if (!server) return streamKey;
  if (protocol !== 'file' && !hasUrlScheme(server)) {
    server = `${protocol}://${server.replace(/^\/+/, '')}`;
  }
  if (!streamKey) return server;
  return `${server.replace(/\/+$/, '')}/${streamKey.replace(/^\/+/, '')}`;
}

function canonicalDestinationTarget(destination = {}) {
  const protocol = String(destination.protocol || 'rtmp').trim().toLowerCase();
  const target = normalizeDestinationTarget(destination).trim();
  if (!target) return '';
  if (protocol === 'file' || !hasUrlScheme(target)) {
    return `${protocol}:${target.replace(/\/+$/, '')}`;
  }

  try {
    const parsed = new URL(target);
    const scheme = parsed.protocol.toLowerCase();
    const hostname = parsed.hostname.toLowerCase();
    const defaultPort = (scheme === 'rtmp:' && parsed.port === '1935')
      || (scheme === 'rtmps:' && parsed.port === '443');
    const port = parsed.port && !defaultPort ? `:${parsed.port}` : '';
    const username = parsed.username || '';
    const password = parsed.password ? `:${parsed.password}` : '';
    const credentials = username ? `${username}${password}@` : '';
    const pathname = parsed.pathname.replace(/\/+$/, '');
    const queryEntries = Array.from(parsed.searchParams.entries()).sort(([leftKey, leftValue], [rightKey, rightValue]) => (
      leftKey.localeCompare(rightKey) || leftValue.localeCompare(rightValue)
    ));
    const query = queryEntries.length
      ? `?${queryEntries.map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`).join('&')}`
      : '';
    return `${scheme}//${credentials}${hostname}${port}${pathname}${query}`;
  } catch {
    return `${protocol}:${target.replace(/\/+$/, '')}`;
  }
}

function findDestinationConflict(destinations, candidate, excludeId = '') {
  const candidateKey = canonicalDestinationTarget(candidate);
  if (!candidateKey) return null;
  return (destinations || []).find(destination => (
    String(destination.id || '') !== String(excludeId || '')
    && canonicalDestinationTarget(destination) === candidateKey
  )) || null;
}

function assertUniqueDestinationTarget(destinations, candidate, excludeId = '') {
  const conflict = findDestinationConflict(destinations, candidate, excludeId);
  if (!conflict) return;
  const error = new Error(`推流地址与现有输出目标“${conflict.name || conflict.id}”冲突，不能重复创建。请修改服务器地址、推流密钥或完整 URL。`);
  error.statusCode = 409;
  throw error;
}

module.exports = {
  normalizeDestinationTarget,
  canonicalDestinationTarget,
  findDestinationConflict,
  assertUniqueDestinationTarget,
};
