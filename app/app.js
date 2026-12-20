const $ = selector => document.querySelector(selector);
const $$ = selector => Array.from(document.querySelectorAll(selector));

const THEME_STORAGE_KEY = 'streamhub-console-theme';
const SIDEBAR_STORAGE_KEY = 'streamhub-sidebar-collapsed';
const VIEW_META = {
  dashboard: { title: '总览', kicker: 'CONTROL CENTER' },
  distribution: { title: '推流分发', kicker: 'OUTPUT ORCHESTRATION' },
  rooms: { title: '本地直播间', kicker: 'LOCAL INGEST' },
  scenes: { title: '场景编排', kicker: 'SCENE COMPOSER' },
  destinations: { title: '推流目标', kicker: 'DESTINATION ROUTING' },
  monitor: { title: '输出监测', kicker: 'OUTPUT TELEMETRY' },
  devices: { title: '采集设备', kicker: 'CAPTURE HARDWARE' },
  logs: { title: '日志', kicker: 'SYSTEM EVENTS' },
  settings: { title: '设置', kicker: 'SYSTEM CONFIGURATION' },
};

const PARAMETER_HELP = Object.freeze({
  videoEncoder: {
    title: '视频编码器',
    description: '决定由 CPU、NVIDIA GPU 或其他硬件完成压缩。copy 不重新编码，只适用于格式已经符合输出要求的网络流。',
    recommendation: '采集卡和画面叠加优先使用 NVIDIA NVENC；纯 RTMP 转推且无需处理时使用自动选择。',
  },
  rateControl: {
    title: '码率控制',
    description: '决定编码器如何分配码率。CBR 稳定占用带宽；VBR 会随画面复杂度变化；CRF 以画质为目标，带宽不可预测。',
    recommendation: '直播推流使用 CBR；本地录制或带宽宽裕时再考虑 VBR / CRF。',
  },
  bitrateKbps: {
    title: '目标码率',
    description: '视频平均每秒传输的数据量。码率越高通常越清晰，同时占用更多上行带宽。',
    recommendation: '1080p50/60 建议 8,000–15,000 Kbps；1080p25/30 建议 6,000–10,000；720p 建议 3,500–6,000。',
  },
  maxBitrateKbps: {
    title: '峰值码率',
    description: 'VBR 或恒定质量模式允许达到的瞬时上限。CBR 模式通常与目标码率相同。',
    recommendation: 'CBR：与目标码率一致；VBR：设置为目标码率的 1.2–1.5 倍。',
  },
  bufferSizeKbps: {
    title: '码率缓冲区',
    description: '控制编码器短时间内平滑码率波动的范围。数值过小容易影响画质，过大则可能增加延迟。',
    recommendation: '低延迟直播一般设置为目标码率的 2 倍，例如 15,000 Kbps 对应 30,000 Kbits。',
  },
  crf: {
    title: 'CRF 质量值',
    description: '数值越小画质越高、文件或码率越大。该模式不保证固定带宽。',
    recommendation: 'x264 通常使用 18–23；NVENC 恒定质量通常从 20–24 开始测试。',
  },
  profile: {
    title: '编码档 Profile',
    description: '定义 H.264 可使用的压缩特性。档位越高压缩效率越好，但老旧设备兼容性可能下降。',
    recommendation: '现代直播平台使用 High；仅兼容非常老的播放器时使用 Main 或 Baseline。',
  },
  level: {
    title: '编码 Level',
    description: '限制分辨率、帧率和码率上限。设置过低会导致编码器拒绝当前组合。',
    recommendation: '优先选择自动；需要固定规范时，1080p60 通常使用 4.2，1080p30 通常使用 4.1。',
  },
  preset: {
    title: 'Preset',
    description: '控制编码速度、GPU/CPU 占用和压缩效率。更慢的预设通常画质更好，但资源占用更高。',
    recommendation: 'NVENC 从 p4 开始，资源宽裕可用 p5；x264 直播通常使用 veryfast。',
  },
  tune: {
    title: 'Tune',
    description: '针对低延迟、画质或特定内容调整编码器行为。低延迟模式会减少缓存和部分前向分析。',
    recommendation: '实时导播使用 LL 低延迟；更重视画质且允许额外延迟时使用 HQ。',
  },
  multipass: {
    title: '多次编码',
    description: '让编码器额外分析画面后再分配码率，可提升复杂场景质量，但会增加 GPU 占用和延迟。',
    recommendation: '低延迟直播使用单次编码；GPU 余量充足时可使用 1/4 分辨率二次编码。',
  },
  keyframeSec: {
    title: 'GOP 关键帧间隔',
    description: '两个关键帧之间的时间。间隔越短，平台切流和恢复越快，但压缩效率略低。',
    recommendation: '绝大多数直播平台使用 2 秒；没有平台明确要求时不要超过 4 秒。',
  },
  bFrames: {
    title: 'B 帧数',
    description: 'B 帧可提高压缩效率，但需要参考前后画面，会增加少量编码和播放延迟。',
    recommendation: '普通直播使用 2；超低延迟使用 0；画质优先可测试 3–4。',
  },
  referenceFrames: {
    title: '参考帧数',
    description: '编码器分析多少个历史画面来提高压缩效率。数值越高，显存和解码复杂度越高。',
    recommendation: '直播通常使用 2–3；低延迟或兼容性优先时使用 1–2。NVENC 在 1080p59.94/60、Level 4.2 下会自动限制为 2。',
  },
  lookahead: {
    title: '前向考虑',
    description: '编码器提前分析后续画面，动态调整 B 帧和码率分配，可改善复杂运动画面。',
    recommendation: '低延迟直播关闭；体育或高运动内容在 GPU 余量充足时开启。',
  },
  adaptiveQuantization: {
    title: '自适应量化',
    description: '把更多码率分配给纹理、边缘和视觉上更重要的区域，通常能提升主观画质。',
    recommendation: '一般保持开启；只有排查编码器兼容问题时才关闭。',
  },
  aqStrength: {
    title: 'AQ 强度',
    description: '控制自适应量化对画面区域的调整力度。过高可能让局部细节显得不均衡。',
    recommendation: 'NVENC 从 8 开始；画面复杂时可在 6–10 范围内微调。',
  },
  sceneDetection: {
    title: '场景检测',
    description: '检测镜头切换并在合适位置插入关键帧，改善快速切换后的画质恢复。',
    recommendation: '一般开启；需要严格固定 GOP 的特殊传输链路可关闭。',
  },
  pixelFormat: {
    title: '输出像素格式',
    description: '决定色度采样和位深。格式越高级，兼容性要求和带宽通常越高。',
    recommendation: '通用直播使用 yuv420p；10-bit HDR 链路使用 p010le，并确认平台完整支持。',
  },
  colorRange: {
    title: '色彩范围',
    description: 'TV/Limited 使用广播视频范围，PC/Full 使用完整数字范围。两端不匹配会导致画面发灰或黑位压死。',
    recommendation: '直播和广播链路使用 Limited / TV；明确为全范围电脑画面时才使用 Full / PC。',
  },
  repeatHeaders: {
    title: '关键帧重发 SPS/PPS',
    description: '在每个关键帧重新发送解码参数，便于播放器中途加入或断线后快速恢复。',
    recommendation: 'RTMP、MPEG-TS 和长时间直播保持开启。',
  },
  customOptions: {
    title: '编码器自定义参数',
    description: '直接追加受限制的 FFmpeg 编码器选项。错误参数可能导致任务无法启动。',
    recommendation: '通常留空；仅在明确查阅当前编码器文档并完成测试后填写。',
  },
});

function currentTheme() {
  return $('#consoleApp')?.dataset.theme === 'night' ? 'night' : 'day';
}

function themeColor(name, fallback) {
  const app = $('#consoleApp');
  if (!app) return fallback;
  const value = getComputedStyle(app).getPropertyValue(name).trim();
  return value || fallback;
}

function redrawThemeCharts() {
  if (!state) return;
  renderDashboardResources();
  if (state.monitor) renderMonitor(state.monitor);
  if ($('#monitorDetailDialog')?.open && monitorDetailState.lastOutput) {
    renderMonitorDetail(monitorDetailState.lastOutput, monitorDetailState.lastRange || {});
  }
}

function applyTheme(theme, persist = false) {
  const nextTheme = theme === 'night' ? 'night' : 'day';
  const app = $('#consoleApp');
  const toggle = $('#themeToggle');
  if (!app) return;
  app.dataset.theme = nextTheme;
  if (persist) {
    try { localStorage.setItem(THEME_STORAGE_KEY, nextTheme); } catch { /* storage may be unavailable */ }
  }
  if (toggle) {
    const isNight = nextTheme === 'night';
    toggle.setAttribute('aria-pressed', String(isNight));
    toggle.setAttribute('aria-label', isNight ? '切换到白天模式' : '切换到夜间模式');
    toggle.title = isNight ? '切换到白天模式' : '切换到夜间模式';
  }
  redrawThemeCharts();
}

function initializeTheme() {
  let savedTheme = 'day';
  try {
    savedTheme = localStorage.getItem(THEME_STORAGE_KEY) || 'day';
  } catch { /* use the requested daytime default */ }
  applyTheme(savedTheme);
}

let sidebarCollapsedPreference = false;

function applySidebarCollapsed(collapsed, persist = false) {
  const app = $('#consoleApp');
  const sidebar = $('#consoleSidebar');
  const toggle = $('#sidebarToggle');
  if (!app || !sidebar || !toggle) return;
  if (persist) sidebarCollapsedPreference = Boolean(collapsed);
  const isDesktop = window.matchMedia('(min-width: 1101px)').matches;
  const isCollapsed = isDesktop && Boolean(sidebarCollapsedPreference);
  app.classList.toggle('sidebar-collapsed', isCollapsed);
  sidebar.inert = isCollapsed;
  sidebar.setAttribute('aria-hidden', String(isCollapsed));
  toggle.setAttribute('aria-expanded', String(!isCollapsed));
  toggle.setAttribute('aria-label', isCollapsed ? '展开左侧导航' : '收起左侧导航');
  toggle.title = isCollapsed ? '展开左侧导航' : '收起左侧导航';
  if (persist) {
    try { localStorage.setItem(SIDEBAR_STORAGE_KEY, sidebarCollapsedPreference ? '1' : '0'); } catch { /* storage may be unavailable */ }
  }
  window.setTimeout(redrawThemeCharts, 220);
}

function initializeSidebar() {
  try { sidebarCollapsedPreference = localStorage.getItem(SIDEBAR_STORAGE_KEY) === '1'; } catch { /* use expanded default */ }
  applySidebarCollapsed(sidebarCollapsedPreference);
  const desktopQuery = window.matchMedia('(min-width: 1101px)');
  desktopQuery.addEventListener('change', () => applySidebarCollapsed(sidebarCollapsedPreference));
}

function initializeNavDragSort() {
  const nav = $('#nav');
  if (!nav) return;
  const navButtons = () => Array.from(nav.querySelectorAll('button[data-view]'));
  const NAV_ORDER_KEY = 'streamhub.navOrder';
  let dragging = null;

  function persistOrder() {
    try { localStorage.setItem(NAV_ORDER_KEY, JSON.stringify(navButtons().map(button => button.dataset.view))); } catch { /* ignore */ }
  }

  function restoreOrder() {
    try {
      const raw = localStorage.getItem(NAV_ORDER_KEY);
      if (!raw) return;
      const order = JSON.parse(raw);
      const current = navButtons();
      if (!Array.isArray(order) || order.length !== current.length) return;
      const byView = new Map(current.map(button => [button.dataset.view, button]));
      const seen = new Set();
      for (const view of order) {
        const button = byView.get(view);
        if (!button || seen.has(view)) continue;
        seen.add(view);
        nav.appendChild(button);
      }
    } catch { /* ignore malformed order */ }
  }

  for (const button of navButtons()) {
    const handle = document.createElement('span');
    handle.className = 'nav-drag-handle';
    handle.draggable = true;
    handle.title = '拖动排序';
    handle.setAttribute('aria-label', '拖动排序');
    handle.innerHTML = '<i data-lucide="grip-vertical" aria-hidden="true"></i>';
    button.appendChild(handle);

    handle.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
    });
    handle.addEventListener('dragstart', event => {
      dragging = button;
      button.classList.add('nav-dragging');
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move';
        try { event.dataTransfer.setData('text/plain', button.dataset.view || ''); } catch { /* ignore */ }
      }
    });
    handle.addEventListener('dragend', () => {
      button.classList.remove('nav-dragging');
      dragging = null;
      persistOrder();
    });
  }

  nav.addEventListener('dragover', event => {
    if (!dragging) return;
    const target = event.target && event.target.closest ? event.target.closest('button[data-view]') : null;
    if (!target || target === dragging) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    const rect = target.getBoundingClientRect();
    const before = (event.clientY - rect.top) < (rect.height / 2);
    nav.insertBefore(dragging, before ? target : target.nextSibling);
  });

  restoreOrder();
}

const CARD_REORDER_HOLD_MS = 260;
const cardReorderBindings = new WeakSet();
const cardReorderState = { collection: '', card: null };

function mergeCardOrder(items, orderedIds) {
  const source = Array.isArray(items) ? items : [];
  const byId = new Map(source.map(item => [String(item.id || ''), item]));
  const visible = (orderedIds || []).map(id => String(id || '')).filter(id => byId.has(id));
  const movable = new Set(visible);
  if (!visible.length || visible.length !== movable.size) return source.slice();
  let index = 0;
  return source.map(item => (movable.has(String(item.id || '')) ? byId.get(visible[index++]) : item));
}

function renderCardCollection(collection) {
  if (collection === 'rooms') renderRooms();
  else if (collection === 'destinations') renderDestinations();
  else if (collection === 'pipelines') renderPipelineCards();
}

async function persistCardOrder(collection, visibleIds) {
  const reordered = mergeCardOrder(state[collection] || [], visibleIds);
  const ids = reordered.map(item => item.id);
  state[collection] = reordered;
  try {
    const result = await api(`/api/${collection}/order`, {
      method: 'PUT',
      body: JSON.stringify({ ids }),
    });
    if (Array.isArray(result.items)) state[collection] = result.items;
    renderCardCollection(collection);
    showToast('卡片顺序已保存');
  } catch (error) {
    showToast(`顺序保存失败：${error.message}`);
    await loadState();
  }
}

function bindCardReordering(container, collection) {
  if (!container || cardReorderBindings.has(container)) return;
  cardReorderBindings.add(container);
  container.addEventListener('dragstart', event => event.preventDefault());
  container.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary || cardReorderState.card) return;
    const handle = event.target instanceof Element ? event.target.closest('.card-reorder-handle') : null;
    if (!handle) return;
    const card = handle.closest('[data-order-id]');
    if (!card || card.parentElement !== container) return;

    const originalIds = Array.from(container.querySelectorAll('[data-order-id]'), item => item.dataset.orderId);
    const startX = event.clientX;
    const startY = event.clientY;
    const pointerId = event.pointerId;
    const listeners = new AbortController();
    let active = false;
    let ghost = null;
    let ghostScale = 1;
    let offsetX = 0;
    let offsetY = 0;
    let holdTimer = 0;

    const cleanup = () => {
      window.clearTimeout(holdTimer);
      listeners.abort();
      card.classList.remove('is-reorder-pending', 'is-reorder-source');
      card.removeAttribute('aria-grabbed');
      ghost?.remove();
      document.body.classList.remove('is-card-reordering');
      cardReorderState.collection = '';
      cardReorderState.card = null;
    };

    const activate = () => {
      if (!card.isConnected) return cleanup();
      active = true;
      cardReorderState.collection = collection;
      cardReorderState.card = card;
      const rect = card.getBoundingClientRect();
      ghostScale = Math.max(0.42, Math.min(0.58, 280 / rect.width, 260 / rect.height));
      offsetX = Math.max(12, Math.min(rect.width - 12, startX - rect.left)) * ghostScale;
      offsetY = Math.max(12, Math.min(rect.height - 12, startY - rect.top)) * ghostScale;
      ghost = card.cloneNode(true);
      ghost.querySelectorAll('[id]').forEach(node => node.removeAttribute('id'));
      ghost.classList.remove('is-reorder-pending');
      ghost.classList.add('card-reorder-ghost');
      ghost.setAttribute('aria-hidden', 'true');
      ghost.style.setProperty('--card-reorder-scale', String(ghostScale));
      ghost.style.width = `${rect.width}px`;
      ghost.style.height = `${rect.height}px`;
      ghost.style.left = `${startX - offsetX}px`;
      ghost.style.top = `${startY - offsetY}px`;
      ($('#consoleApp') || document.body).appendChild(ghost);
      card.classList.add('is-reorder-source');
      card.setAttribute('aria-grabbed', 'true');
      document.body.classList.add('is-card-reordering');
      window.getSelection()?.removeAllRanges();
      try { card.setPointerCapture(pointerId); } catch {}
    };

    const move = moveEvent => {
      if (moveEvent.pointerId !== pointerId) return;
      if (!active) {
        if (Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) > 8) cleanup();
        return;
      }
      moveEvent.preventDefault();
      if (ghost) {
        ghost.style.left = `${moveEvent.clientX - offsetX}px`;
        ghost.style.top = `${moveEvent.clientY - offsetY}px`;
      }
      if (moveEvent.clientY < 72) window.scrollBy(0, -14);
      else if (moveEvent.clientY > window.innerHeight - 72) window.scrollBy(0, 14);
      const underPointer = document.elementFromPoint(moveEvent.clientX, moveEvent.clientY);
      const target = underPointer instanceof Element ? underPointer.closest('[data-order-id]') : null;
      if (!target || target === card || target.parentElement !== container) return;
      const rect = target.getBoundingClientRect();
      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;
      const sameRow = Math.abs(moveEvent.clientY - centerY) < rect.height * 0.34;
      const before = sameRow ? moveEvent.clientX < centerX : moveEvent.clientY < centerY;
      container.insertBefore(card, before ? target : target.nextElementSibling);
    };

    const finish = finishEvent => {
      if (finishEvent.pointerId !== pointerId) return;
      const reorderedIds = Array.from(container.querySelectorAll('[data-order-id]'), item => item.dataset.orderId);
      const changed = active && reorderedIds.some((id, index) => id !== originalIds[index]);
      if (active) finishEvent.preventDefault();
      cleanup();
      if (changed) persistCardOrder(collection, reorderedIds);
    };

    card.classList.add('is-reorder-pending');
    holdTimer = window.setTimeout(activate, CARD_REORDER_HOLD_MS);
    window.addEventListener('pointermove', move, { signal: listeners.signal, passive: false });
    window.addEventListener('pointerup', finish, { signal: listeners.signal });
    window.addEventListener('pointercancel', finish, { signal: listeners.signal });
  });
}

let activeParameterHelpButton = null;

function parameterHelpIsOpen() {
  const popover = $('#parameterHelpPopover');
  return Boolean(popover && popover.matches(':popover-open'));
}

function positionParameterHelp(button) {
  const popover = $('#parameterHelpPopover');
  if (!popover || !button || !parameterHelpIsOpen()) return;
  const margin = 12;
  const gap = 8;
  const buttonRect = button.getBoundingClientRect();
  const popoverRect = popover.getBoundingClientRect();
  const maxLeft = Math.max(margin, window.innerWidth - popoverRect.width - margin);
  const left = Math.min(Math.max(margin, buttonRect.left), maxLeft);
  const roomBelow = window.innerHeight - buttonRect.bottom - margin;
  const top = roomBelow >= popoverRect.height + gap
    ? buttonRect.bottom + gap
    : Math.max(margin, buttonRect.top - popoverRect.height - gap);
  popover.style.left = `${Math.round(left)}px`;
  popover.style.top = `${Math.round(top)}px`;
}

function closeParameterHelp({ restoreFocus = false } = {}) {
  const popover = $('#parameterHelpPopover');
  const button = activeParameterHelpButton;
  if (popover && parameterHelpIsOpen()) popover.hidePopover();
  if (button) button.setAttribute('aria-expanded', 'false');
  activeParameterHelpButton = null;
  if (restoreFocus && button) button.focus();
}

function openParameterHelp(button) {
  const item = PARAMETER_HELP[button?.dataset.parameterHelp];
  const popover = $('#parameterHelpPopover');
  if (!item || !popover) return;

  $('#parameterHelpTitle').textContent = item.title;
  $('#parameterHelpDescription').textContent = item.description;
  $('#parameterHelpRecommendation').textContent = item.recommendation;
  if (activeParameterHelpButton && activeParameterHelpButton !== button) {
    activeParameterHelpButton.setAttribute('aria-expanded', 'false');
  }
  activeParameterHelpButton = button;
  button.setAttribute('aria-expanded', 'true');
  button.setAttribute('aria-controls', 'parameterHelpPopover');
  if (!parameterHelpIsOpen()) popover.showPopover();
  requestAnimationFrame(() => positionParameterHelp(button));
}

function initializeParameterHelp() {
  const popover = $('#parameterHelpPopover');
  if (!popover) return;
  $$('[data-parameter-help]').forEach(button => {
    button.setAttribute('aria-expanded', 'false');
    button.setAttribute('aria-controls', 'parameterHelpPopover');
    button.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      openParameterHelp(button);
    });
  });
  $('#closeParameterHelpBtn')?.addEventListener('click', () => closeParameterHelp({ restoreFocus: true }));
  popover.addEventListener('beforetoggle', event => {
    if (event.newState !== 'closed') return;
    activeParameterHelpButton?.setAttribute('aria-expanded', 'false');
    activeParameterHelpButton = null;
  });
  window.addEventListener('resize', () => closeParameterHelp());
  window.addEventListener('scroll', () => closeParameterHelp(), true);
}

const PREMIUM_TILT_SELECTOR = '.pipeline-task-card, .entity-control-card, .dashboard-resource-card';

function premiumMotionEnabled() {
  return typeof window !== 'undefined'
    && window.matchMedia('(pointer: fine)').matches
    && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function initializePremiumInteractions() {
  const app = $('#consoleApp');
  if (!app) return;
  app.classList.add('premium-interactions-ready');

  let activeTilt = null;
  let pointerFrame = 0;
  let latestPointer = null;
  const resetTilt = element => {
    if (!element) return;
    element.classList.remove('is-tilting');
    element.style.removeProperty('--ui-tilt-x');
    element.style.removeProperty('--ui-tilt-y');
  };
  const applyPointerEffects = () => {
    pointerFrame = 0;
    if (!latestPointer || !premiumMotionEnabled()) return;
    const { clientX, clientY, target } = latestPointer;
    app.style.setProperty('--ui-spotlight-x', `${clientX}px`);
    app.style.setProperty('--ui-spotlight-y', `${clientY}px`);
    app.classList.add('is-pointer-active');

    const card = target instanceof Element ? target.closest(PREMIUM_TILT_SELECTOR) : null;
    if (card !== activeTilt) {
      resetTilt(activeTilt);
      activeTilt = card;
    }
    if (!card) return;
    const rect = card.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const horizontal = Math.max(-0.5, Math.min(0.5, (clientX - rect.left) / rect.width - 0.5));
    const vertical = Math.max(-0.5, Math.min(0.5, (clientY - rect.top) / rect.height - 0.5));
    card.style.setProperty('--ui-tilt-x', `${(-vertical * 2.4).toFixed(2)}deg`);
    card.style.setProperty('--ui-tilt-y', `${(horizontal * 2.4).toFixed(2)}deg`);
    card.classList.add('is-tilting');
  };

  app.addEventListener('pointermove', event => {
    latestPointer = event;
    if (!pointerFrame) pointerFrame = requestAnimationFrame(applyPointerEffects);
  }, { passive: true });
  app.addEventListener('pointerleave', () => {
    latestPointer = null;
    app.classList.remove('is-pointer-active');
    resetTilt(activeTilt);
    activeTilt = null;
  });
  app.addEventListener('pointercancel', () => {
    resetTilt(activeTilt);
    activeTilt = null;
  });

  app.addEventListener('click', event => {
    if (!premiumMotionEnabled()) return;
    const button = event.target instanceof Element ? event.target.closest('button') : null;
    if (!button || button.disabled || button.closest('#nav') || button.classList.contains('pipeline-card-preview-trigger') || button.classList.contains('card-reorder-handle')) return;
    const rect = button.getBoundingClientRect();
    const diameter = 12;
    const x = event.clientX || rect.left + rect.width / 2;
    const y = event.clientY || rect.top + rect.height / 2;
    const ripple = document.createElement('span');
    ripple.className = 'ui-ripple';
    ripple.style.left = `${x - rect.left - diameter / 2}px`;
    ripple.style.top = `${y - rect.top - diameter / 2}px`;
    ripple.style.setProperty('--ui-ripple-scale', String(Math.max(rect.width, rect.height) / 4));
    button.classList.add('ui-ripple-host');
    button.appendChild(ripple);
    ripple.addEventListener('animationend', () => ripple.remove(), { once: true });
  });
}

let state = null;
let systemShutdownPending = false;
let systemShutdownAccepted = false;
let patchInfo = null, patchState = {}, patchPending = false, patchAction = null;
let editingRoomId = null;
let editingPipelineId = null;
let pipelineReadOnly = false;
let liveEncodingEdit = null;
let editingDestinationId = null;
let selectedDestinationIds = [];
let pipelineFormGeneration = 0;
let pipelineSubmitPending = false;
let pipelineCardFilters = { status: 'all', query: '' };
const PIPELINE_SECTION_ORDER = ['basic', 'input', 'output', 'video', 'audio', 'processing', 'advanced'];
let activePipelineSection = 'basic';
let pipelineCardStructureSignature = '';
const pipelineCardMonitorState = {
  sessions: new Map(),
  visible: new Set(),
  observer: null,
  suspended: new Set(),
  maxActive: 6,
};
let pendingLiveDelayStopPipelineId = null;
let pendingPipelineActionResolve = null;
let pipelineWatermarks = [];
let pipelineNoSignalImage = null;
let pipelineSlideshow = {
  images: [], intervalMs: 2000, transitionMs: 0, loop: true,
};
let captureDeviceCache = null;
let captureDeviceLoadPromise = null;
const BITRATE_SHORTFALL_WARNING_PERCENT = 30;
function bitrateWarningThresholdPercent() {
  const configured = Number(state && state.settings && state.settings.lowBitrateWarningPercent);
  return Number.isInteger(configured) && configured >= 10 && configured <= 70
    ? configured
    : BITRATE_SHORTFALL_WARNING_PERCENT;
}
const MAX_OVERLAY_IMAGES = 20;
const SYSTEM_HISTORY_LIMIT = 30;
const DASHBOARD_NETWORK_WINDOW_MS = 10 * 60_000;
let monitorRangeSec = 900;
let monitorPollPending = false;
let monitorHistoryRequestId = 0;
let monitorHistoryAbortController = null;
let systemStatusPollPending = false;
let monitorPollTimer = null;
let systemStatusPollTimer = null;
let encodingCapabilities = { checked: false, nvencAvailable: true, message: '', encoders: {} };
const authState = {
  authenticated: false,
  username: '',
  role: '',
  resolving: true,
  signingOut: false,
  loginPending: false,
};
let activeSettingsTab = 'account';
let systemStatusState = {
  snapshot: null,
  selectedId: 'cpu',
  processSort: 'cpu',
  histories: {},
  error: '',
  lastUpdatedAt: 0,
  resourceSignature: '',
};
let dashboardNetworkHistory = [];
let dashboardNetworkHistoryLoading = false;
let dashboardNetworkInterface = '';
let dashboardNetworkSeedTime = 0;
let monitorDetailState = {
  outputId: '',
  mode: 'rolling',
  rangeSec: 900,
  from: 0,
  to: 0,
  lastOutput: null,
  lastRange: null,
  loading: false,
};
let inputPreviewState = {
  generation: 0,
  player: null,
  progressTimer: null,
  lastFrameAt: -Infinity,
  nativeOnly: false,
  restoreMuted: false,
  draft: null,
  id: '',
  pipelineId: '',
  pollTimer: null,
  watchdogTimer: null,
  recoveryAttempts: 0,
  recovering: false,
  closing: false,
};
const inputPreviewAudioMeterState = {
  context: null,
  source: null,
  splitter: null,
  analysers: [],
  output: null,
  frame: 0,
  video: null,
  token: 0,
};
let overlayLayoutState = {
  kind: '',
  scene: null,
  selectedIndex: 0,
  editing: false,
  draftLayout: null,
  previewId: '',
  previewPollTimer: null,
  slideshowTimer: null,
  slideshowIndex: 0,
  requestToken: 0,
  pointer: null,
  imageDimensions: new Map(),
};
let studioTab = 'scenes';
let selectedSceneId = '';
let sceneDraft = null;
let selectedMediaPreviewId = '';
let studioActionPending = false;
let mediaUploadCancel = null;
let mediaUploadCancelRequested = false;
let recordingCapacityRequestId = 0;
let recordingCapacityState = { pipelineId: '', data: null, loading: false, error: '' };
let logCatalog = new Map();
function emptySwitcherState() {
  return {
    pipelineId: '', sceneId: '', program: null, unavailable: {}, busy: false,
    previewIndex: 0, previewPlaying: false, previewSessionId: '', programSessionId: '',
    selection: 0, revision: 0, timer: null, synced: false,
  };
}

let studioSwitcherState = emptySwitcherState();

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { 'content-type': 'application/json', ...(options.headers || {}) },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload.error || `HTTP ${response.status}`);
    error.status = response.status;
    error.payload = payload;
    if (response.status === 401 && !path.startsWith('/api/auth/')) handleUnauthorized();
    throw error;
  }
  return payload;
}

function setUserMenuOpen(open) {
  const menu = $('#userMenu');
  const button = $('#userMenuButton');
  menu.hidden = !open;
  button.setAttribute('aria-expanded', String(open));
}

function closeLivePreview() {
  inputPreviewState.player?.close();
  inputPreviewState.player = null;
  clearInterval(inputPreviewState.progressTimer);
  inputPreviewState.progressTimer = null;
}

function detachInputPreview() {
  closeLivePreview();
  inputPreviewState.generation += 1;
  inputPreviewState.draft = null;
  const id = inputPreviewState.id;
  clearInputPreviewVideoWatchdog();
  stopInputPreviewAudioMeter();
  inputPreviewState.id = '';
  inputPreviewState.pipelineId = '';
  inputPreviewState.recoveryAttempts = 0;
  inputPreviewState.recovering = false;
  inputPreviewState.closing = false;
  clearInputPreviewPoll();
  const image = $('#inputPreviewImage');
  const video = $('#inputPreviewVideo');
  video.pause();
  video.removeAttribute('src');
  video.hidden = true;
  image.removeAttribute('src');
  image.hidden = true;
  const dialog = $('#inputPreviewDialog');
  if (dialog.open) dialog.close();
  return id;
}

async function enterConsole(username, role = 'admin') {
  authState.authenticated = true;
  authState.username = String(username || '');
  authState.role = String(role || 'viewer');
  authState.resolving = false;
  $('#currentUsername').textContent = authState.username;
  $('#userMenu').hidden = true;
  $('#userMenuButton').setAttribute('aria-expanded', 'false');
  if ($('#consoleApp').dataset) $('#consoleApp').dataset.role = authState.role;
  if ($('#shutdownMenuButton')) $('#shutdownMenuButton').hidden = authState.role !== 'admin';
  if ($('#roleReadonlyNote')) $('#roleReadonlyNote').hidden = authState.role !== 'viewer';
  try {
    await loadState();
    if (typeof loadEncodingCapabilities === 'function') await loadEncodingCapabilities();
  } catch (error) {
    leaveConsole();
    throw error;
  }
  startPolling();
  const targetView = (typeof viewFromHash === 'function' ? viewFromHash() : null) || 'dashboard';
  if (typeof show === 'function') show(targetView);
  $('#authLoadingView').hidden = true;
  $('#loginView').hidden = true;
  $('#consoleApp').hidden = false;
}

function leaveConsole() {
  if (!authState.authenticated && $('#consoleApp').hidden && !authState.resolving) return;
  authState.authenticated = false;
  authState.username = '';
  authState.role = '';
  authState.resolving = false;
  state = null;
  monitorPollPending = false;
  monitorHistoryRequestId += 1;
  monitorHistoryAbortController?.abort();
  monitorHistoryAbortController = null;
  systemStatusPollPending = false;
  stopPolling();
  releaseAllPipelineCardMonitors();
  detachInputPreview();
  const overlayPreviewId = detachOverlayLayoutPreview();
  detachStudioSwitcher();
  $$('#consoleApp dialog[open]').forEach(dialog => dialog.close());
  setUserMenuOpen(false);
  $('#currentUsername').textContent = '';
  $('#consoleApp').hidden = true;
  if ($('#consoleApp').dataset) delete $('#consoleApp').dataset.role;
  $('#authLoadingView').hidden = true;
  $('#loginView').hidden = false;
  $('#loginPassword').value = '';
  $('#loginUsername').focus();
  if (overlayPreviewId) {
    fetch(`/api/previews/${encodeURIComponent(overlayPreviewId)}/stop`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
      keepalive: true,
    }).catch(() => {});
  }
}

function handleUnauthorized() {
  if (!authState.authenticated && !authState.resolving) return;
  leaveConsole();
}

async function resolveSession() {
  authState.resolving = true;
  const error = $('#loginError');
  error.hidden = true;
  try {
    const session = await api('/api/auth/session');
    updateLoginSessionPolicy(session.sessionTtlMs);
    if (session.authenticated) await enterConsole(session.username, session.role);
    else leaveConsole();
  } catch {
    leaveConsole();
    error.textContent = '\u65e0\u6cd5\u8fde\u63a5\u5230\u670d\u52a1';
    error.hidden = false;
  } finally {
    authState.resolving = false;
  }
}

async function submitLogin(event) {
  event.preventDefault();
  if (authState.loginPending) return;
  const form = event.currentTarget;
  const username = String(form.elements.username.value || '');
  const password = String(form.elements.password.value || '');
  const error = $('#loginError');
  const submit = $('#loginSubmit');
  error.hidden = true;
  authState.loginPending = true;
  submit.disabled = true;
  submit.textContent = '\u767b\u5f55\u4e2d...';
  try {
    const session = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    updateLoginSessionPolicy(session.sessionTtlMs);
    $('#loginPassword').value = '';
    await enterConsole(session.username, session.role);
  } catch (loginError) {
    $('#loginPassword').value = '';
    error.textContent = loginError.message || '\u7528\u6237\u540d\u6216\u5bc6\u7801\u9519\u8bef';
    error.hidden = false;
    $('#loginPassword').focus();
  } finally {
    authState.loginPending = false;
    submit.disabled = false;
    submit.textContent = '\u767b\u5f55';
  }
}

async function logout() {
  if (authState.signingOut) return;
  authState.signingOut = true;
  $('#logoutButton').disabled = true;
  try {
    await releaseOverlayLayoutPreview();
    await releaseInputPreview();
    await api('/api/auth/logout', { method: 'POST', body: '{}' });
  } catch {
  } finally {
    authState.signingOut = false;
    $('#logoutButton').disabled = false;
    leaveConsole();
  }
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));
}

function roleLabel(role) {
  return ({ admin: '管理员', operator: '操作员', viewer: '观察员' })[role] || role;
}

function updateLoginSessionPolicy(sessionTtlMs) {
  const durationMinutes = Math.max(1, Math.round(Number(sessionTtlMs) / 60_000));
  if (!Number.isFinite(durationMinutes)) return;
  const duration = durationMinutes < 60
    ? `${durationMinutes} 分钟`
    : durationMinutes % 60
      ? `${Math.floor(durationMinutes / 60)} 小时 ${durationMinutes % 60} 分钟`
      : `${durationMinutes / 60} 小时`;
  $('#loginSessionPolicy').textContent = `无操作 ${duration} 后自动退出`;
}

function localDateTime(value) {
  if (!value) return '从未登录';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('zh-CN');
}

function formatBytes(value) {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024 ** 2) return `${Math.round(bytes / 1024)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes < 1024 ** 4) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  return `${(bytes / 1024 ** 4).toFixed(1)} TB`;
}

function renderSettingsFacts(selector, facts) {
  $(selector).innerHTML = facts.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join('');
}

async function loadSystemSettingsPanels(isAdmin) {
  const [info, snapshot] = await Promise.all([api('/api/system-info'), api('/api/system-status')]);
  renderSettingsFacts('#systemInfoFacts', [
    ['StreamHub 版本', info.version], ['Node.js', info.nodeVersion], ['运行平台', `${info.platform} / ${info.architecture}`],
    ['运行时间', snapshot.cpu && snapshot.cpu.uptimeSec ? `${Math.floor(snapshot.cpu.uptimeSec / 3600)} 小时` : '—'],
  ]);
  renderSettingsFacts('#networkInfoFacts', [
    ['Web/API', `TCP ${info.webPort} · ${info.webListening ? '监听中' : '不可达'}`],
    ['RTMP 接入', `TCP ${info.rtmpPort} · ${info.rtmpListening ? '监听中' : '不可达'}`], ['RTMP 健康检查', info.rtmpHealth],
    ['SRT 预留', `UDP ${info.srtPort}（默认不监听）`],
    ['网卡', snapshot.network && snapshot.network.available ? `${snapshot.network.interfaces.length} 个接口` : '读取失败'],
  ]);
  if (!isAdmin) return;
  const [storage, settings, updateStatus] = await Promise.all([
    api('/api/storage'), api('/api/system-settings'), api('/api/offline-patch/status'),
  ]);
  $('#storageRetentionForm').elements.recordingRetentionDays.value = String(settings.settings.recordingRetentionDays || storage.recordingRetentionDays);
  $('#logRetentionForm').elements.logRetentionDays.value = String(settings.settings.logRetentionDays || storage.logRetentionDays);
  renderSettingsFacts('#storageInfoFacts', [
    ['录制目录', storage.paths.recordings],
    ['磁盘已用', storage.disk ? `${formatBytes(storage.disk.usedBytes)} / ${formatBytes(storage.disk.totalBytes)} (${Number(storage.disk.usagePercent).toFixed(1)}%)` : '读取失败'],
    ['录制文件', `${storage.recordings} 个`], ['录制目录占用', formatBytes(storage.files.recordings)], ['日志占用', formatBytes(storage.files.logs)],
  ]);
  if (!patchPending) showPatchState(updateStatus);
}

async function loadSecuritySessions() {
  const result = await api('/api/auth/sessions');
  const body = $('#securitySessionsBody');
  body.innerHTML = result.sessions.length ? result.sessions.map(item => `
    <tr>
      <td>${escapeHtml(item.username)}${item.current ? '（当前）' : ''}<small>${escapeHtml(roleLabel(item.role))}</small></td>
      <td>${escapeHtml(localDateTime(item.createdAt))}</td>
      <td>${escapeHtml(localDateTime(item.lastSeenAt))}</td>
      <td>${escapeHtml(item.ip || '—')}</td>
      <td>${item.current ? '<span>当前会话</span>' : `<button class="danger" type="button" data-revoke-session="${escapeHtml(item.id)}">撤销</button>`}</td>
    </tr>`).join('') : '<tr><td colspan="5">暂无活动会话</td></tr>';
  $('#revokeOtherSessionsBtn').disabled = result.sessions.filter(item => !item.current).length === 0;
}

function renderSecurityUsers(users) {
  const currentUser = authState.username;
  $('#securityUsersBody').innerHTML = users.map(user => `
    <tr data-user-id="${escapeHtml(user.id)}">
      <td>${escapeHtml(user.username)}${user.username === currentUser ? '（当前）' : ''}</td>
      <td><select aria-label="${escapeHtml(user.username)}的角色" data-user-role="${escapeHtml(user.id)}"${user.username === currentUser ? ' disabled' : ''}>
        <option value="admin"${user.role === 'admin' ? ' selected' : ''}>管理员</option>
        <option value="operator"${user.role === 'operator' ? ' selected' : ''}>操作员</option>
        <option value="viewer"${user.role === 'viewer' ? ' selected' : ''}>观察员</option>
      </select></td>
      <td><label class="security-inline-toggle"><input type="checkbox" data-user-enabled="${escapeHtml(user.id)}"${user.enabled ? ' checked' : ''}${user.username === currentUser ? ' disabled' : ''}>启用</label></td>
      <td>${escapeHtml(localDateTime(user.lastLoginAt))}</td>
      <td>${user.username === currentUser ? '<span>当前账户</span>' : `<button class="danger" type="button" data-delete-user="${escapeHtml(user.id)}">删除</button>`}</td>
    </tr>`).join('');
  const select = $('#resetUserSelect');
  select.innerHTML = users.filter(user => user.username !== currentUser)
    .map(user => `<option value="${escapeHtml(user.id)}">${escapeHtml(user.username)}</option>`).join('');
}

async function loadSecuritySettings() {
  const isAdmin = authState.role === 'admin';
  $('#settingsTabUsers').hidden = !isAdmin;
  $('#settingsTabStorage').hidden = !isAdmin;
  $('#settingsTabLogs').hidden = !isAdmin;
  $('#settingsTabAlerts').hidden = !isAdmin;
  $('#settingsTabUpdates').hidden = !isAdmin;
  $('#adminSecuritySection').hidden = !isAdmin;
  $('#alertPreferencesSection').hidden = !isAdmin;
  if (!isAdmin && ['users', 'storage', 'logs', 'alerts', 'updates'].includes(activeSettingsTab)) activeSettingsTab = 'account';
  setSettingsTab(activeSettingsTab);
  await loadSecuritySessions();
  await loadSystemSettingsPanels(isAdmin);
  if (!isAdmin) return;
  const [userResult, policy, systemSettings] = await Promise.all([
    api('/api/auth/users'), api('/api/auth/settings'), api('/api/system-settings'),
  ]);
  renderSecurityUsers(userResult.users);
  $('#sessionPolicyForm').elements.sessionTtlMs.value = String(policy.sessionTtlMs);
  $('#alertPreferencesForm').elements.lowBitrateWarningPercent.value = String(
    systemSettings.settings.lowBitrateWarningPercent || BITRATE_SHORTFALL_WARNING_PERCENT,
  );
}

function setSettingsTab(tab) {
  const availableTabs = ['account', 'users', 'license', 'system', 'network', 'storage', 'logs', 'alerts', 'updates'];
  const requested = availableTabs.includes(tab) ? tab : 'account';
  const isAdmin = authState.role === 'admin';
  const adminOnlyTabs = ['users', 'storage', 'logs', 'alerts', 'updates'];
  activeSettingsTab = adminOnlyTabs.includes(requested) && !isAdmin ? 'account' : requested;
  for (const key of availableTabs) {
    const selected = key === activeSettingsTab;
    const button = $(`[data-settings-tab="${key}"]`);
    const panel = $(`#settingsPanel${key[0].toUpperCase()}${key.slice(1)}`);
    button.classList.toggle('active', selected);
    button.setAttribute('aria-selected', String(selected));
    panel.hidden = !selected;
  }
}

async function refreshSecuritySettings(statusSelector, successMessage, action) {
  const status = $(statusSelector);
  status.textContent = '';
  status.classList.remove('error');
  try {
    await action();
    status.textContent = successMessage;
    await loadSecuritySettings();
  } catch (error) {
    status.textContent = error.message || '操作失败';
    status.classList.add('error');
  }
}

async function submitPasswordChange(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const newPassword = String(form.elements.newPassword.value || '');
  if (newPassword !== String(form.elements.confirmPassword.value || '')) {
    $('#passwordChangeStatus').textContent = '两次输入的新密码不一致';
    $('#passwordChangeStatus').classList.add('error');
    return;
  }
  await refreshSecuritySettings('#passwordChangeStatus', '密码已更新，其他设备的会话已退出', async () => {
    await api('/api/auth/password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword: form.elements.currentPassword.value, newPassword }),
    });
    form.reset();
  });
}

async function submitUserCreate(event) {
  event.preventDefault();
  const form = event.currentTarget;
  await refreshSecuritySettings('#userManagementStatus', '用户已添加', async () => {
    await api('/api/auth/users', {
      method: 'POST',
      body: JSON.stringify({
        username: form.elements.username.value,
        password: form.elements.password.value,
        role: form.elements.role.value,
      }),
    });
    form.reset();
  });
}

async function submitUserPasswordReset(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const userId = form.elements.userId.value;
  await refreshSecuritySettings('#userManagementStatus', '密码已重置，该用户的会话已撤销', async () => {
    await api(`/api/auth/users/${encodeURIComponent(userId)}/password`, {
      method: 'POST', body: JSON.stringify({ newPassword: form.elements.newPassword.value }),
    });
    form.reset();
  });
}

function captureContainerFocus(container) {
  const active = document.activeElement;
  if (!container || !active || !container.contains(active) || !active.dataset) return null;
  const action = active.dataset.action;
  const key = active.dataset.id != null ? 'id' : active.dataset.value != null ? 'value' : '';
  if (!action || !key) return null;
  return { action, key, value: active.dataset[key] };
}

function restoreContainerFocus(container, identity) {
  if (!container || !identity) return;
  const match = Array.from(container.querySelectorAll('[data-action]')).find(element => (
    element.dataset.action === identity.action && element.dataset[identity.key] === identity.value
  ));
  if (match) match.focus({ preventScroll: true });
}

function replaceContainerHtmlPreservingFocus(container, markup) {
  const identity = captureContainerFocus(container);
  container.innerHTML = markup;
  restoreContainerFocus(container, identity);
}

function finiteMetric(value, options = {}) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  const min = Number.isFinite(options.min) ? options.min : 0;
  const max = Number.isFinite(options.max) ? options.max : Number.MAX_SAFE_INTEGER;
  return Math.min(max, Math.max(min, number));
}

function hasEncoderPerformanceWarning(output = {}) {
  const encoderSpeed = finiteMetric(output.encoderSpeed ?? (output.metrics && output.metrics.speed));
  if (!['nvenc', 'cpu'].includes(output.encodingMode) || encoderSpeed <= 0 || encoderSpeed >= 0.88) {
    return false;
  }
  // 启动预热宽限期：运行不足 15 秒时编码器 speed 尚未稳定，不判为性能不足
  const uptimeSec = finiteMetric(output.uptimeSec);
  if (uptimeSec < 15) return false;
  if (output.pipelineStatus !== 'fallback') return true;

  const targetFps = finiteMetric(output.targetFps);
  const recentFps = finiteMetric(output.recentMeasuredFps);
  const fallbackHealthy = targetFps > 0
    && recentFps >= targetFps * 0.98
    && output.networkLossActive !== true;
  return !fallbackHealthy;
}

function formatActualBitrate(output = {}) {
  const value = output.bitrateKbps;
  const bitrate = Number(value);
  if (output.actualBitrateAvailable && value !== null && value !== undefined && Number.isFinite(bitrate) && bitrate >= 0) {
    return `${Math.round(bitrate)} Kbps`;
  }
  return output.actualBitrateStatus === 'sampling' ? '采样中' : '不可用';
}

function formatEstimatedNetworkDropCount(output = {}) {
  if (!output.networkDropAvailable) return '不可用';
  return String(Math.round(finiteMetric(output.totalDroppedFrames ?? output.droppedFrames)));
}

function formatEstimatedNetworkDropRate(output = {}) {
  if (!output.networkDropAvailable) return '不可用';
  const value = finiteMetric(output.totalDropRatePercent ?? output.dropRatePercent, { max: 100 });
  return `${value.toFixed(2)}%`;
}

function showToast(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove('show'), 1800);
}

function refreshIcons() {
  if (typeof window === 'undefined' || !window.lucide || typeof window.lucide.createIcons !== 'function') return;
  window.lucide.createIcons({ attrs: { 'stroke-width': 1.75, 'aria-hidden': 'true' } });
}

function iconButtonMarkup(icon, label) {
  return `<i data-lucide="${escapeHtml(icon)}" aria-hidden="true"></i><span>${escapeHtml(label)}</span>`;
}

function appendSceneMedia(playlist, mediaId) {
  const id = String(mediaId || '').trim();
  return id ? [...(Array.isArray(playlist) ? playlist : []), id] : [...(Array.isArray(playlist) ? playlist : [])];
}

function removeSceneMedia(playlist, index) {
  const items = [...(Array.isArray(playlist) ? playlist : [])];
  if (Number.isInteger(index) && index >= 0 && index < items.length) items.splice(index, 1);
  return items;
}

function moveSceneMedia(playlist, index, direction) {
  const items = [...(Array.isArray(playlist) ? playlist : [])];
  const target = index + Number(direction || 0);
  if (!Number.isInteger(index) || index < 0 || index >= items.length || target < 0 || target >= items.length) return items;
  [items[index], items[target]] = [items[target], items[index]];
  return items;
}

function nextScenePlaylistIndex(index, total) {
  const length = Number(total);
  if (!Number.isInteger(length) || length < 1) return -1;
  return (Math.max(0, Number(index) || 0) + 1) % length;
}

function createSceneSwitchRequest(pipelineId, sceneId) {
  return {
    path: `/api/pipelines/${encodeURIComponent(pipelineId)}/switch-scene`,
    options: { method: 'POST', body: JSON.stringify({ sceneId }) },
  };
}

function createRestoreProgramRequest(pipelineId) {
  return {
    path: `/api/pipelines/${encodeURIComponent(pipelineId)}/restore-program`,
    options: { method: 'POST', body: '{}' },
  };
}

function createProgramPreviewRequest(pipelineId) {
  return { pipelineId };
}

function createPipelineInputPreviewRequest(pipeline = {}) {
  if (pipeline.input) return { input: pipeline.input };
  return { sourceId: String(pipeline.sourceId || '') };
}

function programSceneId(program, pipeline) {
  return program?.sceneId || (program?.kind === 'scene' ? '' : pipeline?.input?.sceneId || 'original');
}

function runningStudioPipelines(pipelines = [], monitor = {}) {
  const active = new Map((monitor.activePipelines || []).map(item => [item.pipelineId, item.status]));
  return (pipelines || []).filter(pipeline => (
    (pipeline.mode || 'shared-relay') === 'shared-relay' && ['running', 'fallback'].includes(active.get(pipeline.id))
  ));
}

function viewFromHash() {
  const hash = typeof window !== 'undefined' ? window.location.hash : '';
  if (hash && hash.startsWith('#/')) {
    const view = hash.slice(2);
    if (VIEW_META[view]) return view;
  }
  return null;
}

function show(view) {
  if (view === 'system') view = 'dashboard';
  if (!VIEW_META[view]) view = 'dashboard';
  $$('.view').forEach(el => el.classList.toggle('active', el.id === `view-${view}`));
  $$('#nav button').forEach(el => el.classList.toggle('active', el.dataset.view === view));
  const meta = VIEW_META[view];
  if ($('#topbarPageTitle')) $('#topbarPageTitle').textContent = meta.title;
  if ($('#topbarPageKicker')) $('#topbarPageKicker').textContent = meta.kicker;
  if ($('#consoleApp')) $('#consoleApp').dataset.currentView = view;
  if (view === 'scenes' && sceneDraft?.sourceType === 'capture') updateCaptureBackendFields();
  // Keep existing monitor readers across internal navigation.
  else requestAnimationFrame(syncPipelineCardMonitors);
  if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }
  const desiredHash = `#/${view}`;
  if (window.location.hash !== desiredHash) {
    try {
      window.location.hash = desiredHash;
    } catch {
      // Hash update is best-effort; never break view switching because of it.
    }
  }
  if (view === 'devices') loadDevices();
  if (view === 'logs') loadLogs();
  if (view === 'settings') loadSecuritySettings().catch(error => {
    $('#sessionsStatus').textContent = error.message || '无法读取安全设置';
    $('#sessionsStatus').classList.add('error');
  });
  if (view === 'dashboard') {
    renderSystemStatus();
    loadSystemStatus();
  }
  if (view === 'scenes') renderStudioWorkspace();
}

function systemResources(snapshot = {}) {
  const cpu = snapshot.cpu || { available: false };
  const memory = snapshot.memory || { available: false };
  const disk = snapshot.disk || { available: false, devices: [] };
  const network = snapshot.network || { available: false, interfaces: [] };
  const gpu = snapshot.gpu || { available: false, devices: [] };
  const resources = [
    { id: 'cpu', type: 'cpu', label: 'CPU', accent: '#0c8abd', chartMode: 'percent', data: cpu, value: cpu.usagePercent },
    { id: 'memory', type: 'memory', label: '内存', accent: '#7559c7', chartMode: 'percent', data: memory, value: memory.usagePercent },
  ];
  const disks = Array.isArray(disk.devices) ? disk.devices : [];
  disks.forEach((device, index) => resources.push({
    id: device.id,
    type: 'disk',
    label: `磁盘 ${index}`,
    accent: '#67a52f',
    chartMode: 'percent',
    data: device,
    value: device.activityPercent,
  }));
  if (!disks.length) {
    resources.push({
      id: 'disk-unavailable',
      type: 'disk',
      label: '磁盘',
      accent: '#67a52f',
      chartMode: 'percent',
      data: { available: false, message: disk.message || '未检测到已挂载的物理磁盘' },
      value: null,
    });
  }
  const interfaces = Array.isArray(network.interfaces) ? network.interfaces : [];
  interfaces.forEach(device => resources.push({
    id: device.id,
    type: 'network',
    label: `网卡 ${device.name}`,
    accent: '#c23c67',
    chartMode: 'throughput',
    data: device,
    value: device.totalBytesPerSec,
  }));
  if (!interfaces.length) {
    resources.push({
      id: 'network-unavailable',
      type: 'network',
      label: '网卡',
      accent: '#c23c67',
      chartMode: 'throughput',
      data: { available: false, message: network.message || '未检测到运行中的网卡' },
      value: null,
    });
  }
  const devices = Array.isArray(gpu.devices) ? gpu.devices : [];
  devices.forEach(device => resources.push({
    id: device.id,
    type: 'gpu',
    label: `GPU ${device.index}`,
    accent: '#168b68',
    chartMode: 'percent',
    data: device,
    value: device.usagePercent,
  }));
  devices.forEach(device => {
    const encoderAvailable = Number.isFinite(device.encoderUsagePercent);
    resources.push({
      id: `${device.id}-encoder`,
      type: 'gpu-encoder',
      label: `GPU ${device.index} 编码`,
      accent: '#c07a22',
      chartMode: 'percent',
      data: {
        available: encoderAvailable,
        message: encoderAvailable ? '' : '当前 NVIDIA 驱动未提供编码器利用率',
        name: device.name,
      },
      value: encoderAvailable ? device.encoderUsagePercent : null,
    });
  });
  if (!devices.length) {
    resources.push({
      id: 'gpu-unavailable',
      type: 'gpu',
      label: 'GPU',
      accent: '#168b68',
      chartMode: 'percent',
      data: { available: false, message: gpu.message || '未检测到可用的 NVIDIA GPU' },
      value: null,
    });
    resources.push({
      id: 'gpu-encoder-unavailable',
      type: 'gpu-encoder',
      label: 'GPU 编码',
      accent: '#c07a22',
      chartMode: 'percent',
      data: { available: false, message: '未检测到可读取编码器利用率的 NVIDIA GPU' },
      value: null,
    });
  }
  return resources;
}

function mergeSystemHistory(histories = {}, snapshot = {}, limit = SYSTEM_HISTORY_LIMIT) {
  const next = Object.fromEntries(Object.entries(histories).map(([id, points]) => [id, points.slice()]));
  const time = Date.parse(snapshot.sampledAt);
  systemResources(snapshot).forEach(resource => {
    if (!Number.isFinite(resource.value) || !Number.isFinite(time)) return;
    next[resource.id] = [...(next[resource.id] || []), { time, value: resource.value }].slice(-limit);
  });
  return next;
}

function systemResourceAvailable(resource) {
  return Boolean(
    resource &&
    resource.data &&
    resource.data.available !== false
  );
}

function formatSystemPercent(value, fallback = '--') {
  return Number.isFinite(value) ? `${Math.round(Math.max(0, Math.min(100, value)))}%` : fallback;
}

function formatSystemBytes(value) {
  if (!Number.isFinite(value) || value < 0) return '--';
  return `${(value / (1024 ** 3)).toFixed(1)} GB`;
}

function formatSystemRate(value, fallback = '采样中') {
  if (!Number.isFinite(value) || value < 0) return fallback;
  if (value < 1024) return `${Math.round(value)} B/s`;
  if (value < 1024 ** 2) return `${(value / 1024).toFixed(1)} KB/s`;
  if (value < 1024 ** 3) return `${(value / (1024 ** 2)).toFixed(1)} MB/s`;
  return `${(value / (1024 ** 3)).toFixed(1)} GB/s`;
}

function formatSystemNetworkRate(value, fallback = '采样中') {
  if (!Number.isFinite(value) || value < 0) return fallback;
  const bitsPerSecond = value * 8;
  if (!Number.isFinite(bitsPerSecond)) return fallback;
  if (bitsPerSecond === 0) return '0 Kbps';
  if (bitsPerSecond < 1_000_000) return `${(bitsPerSecond / 1_000).toFixed(1)} Kbps`;
  if (bitsPerSecond < 1_000_000_000) return `${(bitsPerSecond / 1_000_000).toFixed(1)} Mbps`;
  return `${(bitsPerSecond / 1_000_000_000).toFixed(1)} Gbps`;
}

function formatProcessMemory(value) {
  if (!Number.isFinite(value) || value < 0) return '--';
  if (value < 1024 ** 2) return `${Math.round(value / 1024)} KB`;
  if (value < 1024 ** 3) return `${(value / (1024 ** 2)).toFixed(1)} MB`;
  return `${(value / (1024 ** 3)).toFixed(1)} GB`;
}

function systemChartMax(resource, points = []) {
  if (!resource || resource.chartMode !== 'throughput') return 100;
  const values = points.map(point => point.value).filter(value => Number.isFinite(value) && value >= 0);
  if (Number.isFinite(resource.value) && resource.value >= 0) values.push(resource.value);
  const peak = Math.max(1024, ...values);
  return 2 ** Math.ceil(Math.log2(peak));
}

function formatSystemMib(value) {
  if (!Number.isFinite(value) || value < 0) return '--';
  if (value < 1024) return `${Math.round(value)} MB`;
  return `${(value / 1024).toFixed(1)} GB`;
}

function formatSystemClock(value) {
  if (!Number.isFinite(value) || value < 0) return '--';
  return value >= 1000 ? `${(value / 1000).toFixed(2)} GHz` : `${Math.round(value)} MHz`;
}

function formatSystemUptime(value) {
  if (!Number.isFinite(value) || value < 0) return '--';
  const total = Math.floor(value);
  const days = Math.floor(total / 86400);
  const hours = String(Math.floor(total % 86400 / 3600)).padStart(2, '0');
  const minutes = String(Math.floor(total % 3600 / 60)).padStart(2, '0');
  const seconds = String(total % 60).padStart(2, '0');
  return `${days} 天 ${hours}:${minutes}:${seconds}`;
}

function formatSystemResourceSummary(resource) {
  if (!systemResourceAvailable(resource)) return '不可用';
  const data = resource.data || {};
  if (resource.type === 'cpu') {
    return `${formatSystemPercent(resource.value, '采样中')}  ${formatSystemClock(data.averageSpeedMhz)}`;
  }
  if (resource.type === 'memory') {
    const used = Number.isFinite(data.usedBytes) && data.usedBytes >= 0
      ? (data.usedBytes / (1024 ** 3)).toFixed(1)
      : '--';
    return `${used} / ${formatSystemBytes(data.totalBytes)} (${formatSystemPercent(resource.value)})`;
  }
  if (resource.type === 'disk') {
    return `${formatSystemPercent(resource.value, '采样中')}  读 ${formatSystemRate(data.readBytesPerSec)}`;
  }
  if (resource.type === 'network') {
    return `收 ${formatSystemNetworkRate(data.receiveBytesPerSec)}  发 ${formatSystemNetworkRate(data.sendBytesPerSec)}`;
  }
  if (resource.type === 'gpu-encoder') return formatSystemPercent(resource.value, '编码器利用率不可用');
  const usage = formatSystemPercent(resource.value, '利用率不可用');
  const temperature = Number.isFinite(data.temperatureC) ? `  ${Math.round(data.temperatureC)} °C` : '';
  return `${usage}${temperature}`;
}

function systemDetailRows(resource) {
  if (!systemResourceAvailable(resource)) return [];
  const data = resource.data || {};
  if (resource.type === 'cpu') {
    return [
      ['利用率', formatSystemPercent(resource.value, '采样中')],
      ['速度', formatSystemClock(data.averageSpeedMhz)],
      ['逻辑处理器', Number.isFinite(data.logicalCores) ? String(data.logicalCores) : '--'],
      ['系统负载', Number.isFinite(data.loadAverage1m) ? data.loadAverage1m.toFixed(2) : '--'],
      ['正常运行时间', formatSystemUptime(data.uptimeSec)],
    ];
  }
  if (resource.type === 'memory') {
    return [
      ['已使用', formatSystemBytes(data.usedBytes)],
      ['可用', formatSystemBytes(data.availableBytes)],
      ['总计', formatSystemBytes(data.totalBytes)],
      ['利用率', formatSystemPercent(resource.value)],
    ];
  }
  if (resource.type === 'disk') {
    return [
      ['活动时间', formatSystemPercent(resource.value, '采样中')],
      ['读取速度', formatSystemRate(data.readBytesPerSec)],
      ['写入速度', formatSystemRate(data.writeBytesPerSec)],
      ['已使用', formatSystemBytes(data.usedBytes)],
      ['可用', formatSystemBytes(data.availableBytes)],
      ['容量', formatSystemBytes(data.totalBytes)],
      ['挂载点', data.mountPoint || '--'],
      ['文件系统', data.filesystem || '--'],
      ['类型', data.type || '--'],
    ];
  }
  if (resource.type === 'network') {
    return [
      ['接收', formatSystemNetworkRate(data.receiveBytesPerSec)],
      ['发送', formatSystemNetworkRate(data.sendBytesPerSec)],
      ['总吞吐量', formatSystemNetworkRate(data.totalBytesPerSec)],
      ['链路速度', Number.isFinite(data.speedMbps) ? `${data.speedMbps} Mbps` : '--'],
      ['IPv4 地址', data.ipv4 || '--'],
      ['IPv6 地址', data.ipv6 || '--'],
      ['MAC 地址', data.mac || '--'],
    ];
  }
  if (resource.type === 'gpu-encoder') {
    return [['编码引擎利用率', formatSystemPercent(resource.value, '不可用')]];
  }

  const rows = [
    ['利用率', formatSystemPercent(resource.value, '不可用')],
  ];
  if (Number.isFinite(data.memoryUsedMib) && Number.isFinite(data.memoryTotalMib)) {
    rows.push(['显存', `${formatSystemMib(data.memoryUsedMib)} / ${formatSystemMib(data.memoryTotalMib)}`]);
  }
  if (Number.isFinite(data.temperatureC)) rows.push(['温度', `${Math.round(data.temperatureC)} °C`]);
  if (Number.isFinite(data.decoderUsagePercent)) rows.push(['解码器', formatSystemPercent(data.decoderUsagePercent)]);
  return rows;
}

function systemResourceSubtitle(resource) {
  const data = resource.data || {};
  if (!systemResourceAvailable(resource)) return data.message || '未检测到可用的 NVIDIA GPU';
  if (resource.type === 'cpu') return data.model || '处理器';
  if (resource.type === 'memory') return `${formatSystemBytes(data.totalBytes)} 内存`;
  if (resource.type === 'disk') {
    return [data.name || data.device || '磁盘', data.mountPoint].filter(Boolean).join(' - ');
  }
  if (resource.type === 'network') {
    const speed = Number.isFinite(data.speedMbps) ? `${data.speedMbps} Mbps` : '';
    return [data.name || '网络接口', speed].filter(Boolean).join(' - ');
  }
  if (resource.type === 'gpu-encoder') return data.name || 'NVIDIA 编码引擎';
  return data.name || 'NVIDIA GPU';
}

function drawSystemChart(canvas, points = [], color = '#0c8abd', maxValue = 100) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const width = canvas.width;
  const height = canvas.height;
  const inset = Math.max(3, Math.round(width / 160));
  const chart = { left: inset, top: inset, width: width - inset * 2, height: height - inset * 2 };
  ctx.clearRect(0, 0, width, height);

  ctx.strokeStyle = themeColor('--ui-chart-grid', '#dfe8ef');
  ctx.lineWidth = 1;
  for (let index = 0; index <= 10; index += 1) {
    const x = chart.left + chart.width * index / 10;
    ctx.beginPath();
    ctx.moveTo(x, chart.top);
    ctx.lineTo(x, chart.top + chart.height);
    ctx.stroke();
  }
  for (let index = 0; index <= 4; index += 1) {
    const y = chart.top + chart.height * index / 4;
    ctx.beginPath();
    ctx.moveTo(chart.left, y);
    ctx.lineTo(chart.left + chart.width, y);
    ctx.stroke();
  }

  const valid = points.filter(point => Number.isFinite(point.time) && Number.isFinite(point.value));
  if (!valid.length) return;
  const end = valid.at(-1).time;
  const start = end - 60_000;
  const plotted = valid.filter(point => point.time >= start && point.time <= end).map(point => ({
    x: chart.left + (point.time - start) / 60_000 * chart.width,
    y: chart.top + (1 - Math.max(0, Math.min(maxValue, point.value)) / maxValue) * chart.height,
  }));
  if (!plotted.length) return;

  ctx.save();
  ctx.globalAlpha = 0.12;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(plotted[0].x, chart.top + chart.height);
  plotted.forEach(point => ctx.lineTo(point.x, point.y));
  ctx.lineTo(plotted.at(-1).x, chart.top + chart.height);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1.5, width / 480);
  ctx.beginPath();
  plotted.forEach((point, index) => {
    if (index === 0) ctx.moveTo(point.x, point.y);
    else ctx.lineTo(point.x, point.y);
  });
  ctx.stroke();
  if (plotted.length === 1) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(plotted[0].x, plotted[0].y, Math.max(2, width / 240), 0, Math.PI * 2);
    ctx.fill();
  }
}

function renderSystemResourceList(resources) {
  const list = $('#systemResourceList');
  if (!list) return;
  const signature = resources.map(resource => resource.id).join('|');
  if (signature !== systemStatusState.resourceSignature) {
    const focused = document.activeElement && document.activeElement.dataset
      ? document.activeElement.dataset.systemResource
      : '';
    const scrollLeft = list.scrollLeft;
    list.innerHTML = resources.map(resource => `
      <button class="system-resource-button" type="button" role="tab" aria-controls="systemResourceDetail"
        data-system-resource="${escapeHtml(resource.id)}">
        <span class="system-resource-copy">
          <strong>${escapeHtml(resource.label)}</strong>
          <small class="system-resource-summary"></small>
        </span>
        <canvas class="system-mini-chart" width="224" height="108" aria-hidden="true"></canvas>
      </button>`).join('');
    list.scrollLeft = scrollLeft;
    systemStatusState.resourceSignature = signature;
    $$('[data-system-resource]').forEach(button => button.addEventListener('click', () => {
      systemStatusState.selectedId = button.dataset.systemResource;
      renderSystemStatus();
    }));
    if (focused) {
      const nextFocus = $$('[data-system-resource]').find(button => button.dataset.systemResource === focused);
      if (nextFocus) nextFocus.focus({ preventScroll: true });
    }
  }

  $$('[data-system-resource]').forEach((button, index) => {
    const resource = resources[index];
    const selected = resource.id === systemStatusState.selectedId;
    button.classList.toggle('active', selected);
    button.setAttribute('aria-selected', String(selected));
    button.style.setProperty('--resource-accent', resource.accent);
    button.querySelector('.system-resource-summary').textContent = formatSystemResourceSummary(resource);
    drawSystemChart(
      button.querySelector('.system-mini-chart'),
      systemStatusState.histories[resource.id] || [],
      resource.accent,
      systemChartMax(resource, systemStatusState.histories[resource.id] || []),
    );
  });
}

function systemPrimaryValue(resource) {
  if (!systemResourceAvailable(resource)) return '--';
  if (resource.type === 'network') return formatSystemNetworkRate(resource.value);
  return formatSystemPercent(resource.value, '采样中');
}

function renderSystemDetail(resource) {
  const detail = $('#systemResourceDetail');
  if (!detail || !resource) return;
  detail.style.setProperty('--resource-accent', resource.accent);
  $('#systemDetailTitle').textContent = resource.label;
  $('#systemDetailSubtitle').textContent = systemResourceSubtitle(resource);
  $('#systemDetailValue').textContent = systemPrimaryValue(resource);
  $('#systemDetailMetrics').innerHTML = systemDetailRows(resource).map(([label, value]) => `
    <div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join('');

  const chart = $('#systemDetailChart');
  const history = systemStatusState.histories[resource.id] || [];
  const maxValue = systemChartMax(resource, history);
  const throughput = resource.chartMode === 'throughput';
  $('#systemChartLabel').textContent = throughput ? '吞吐量' : '% 利用率';
  $('#systemChartMax').textContent = throughput ? formatSystemNetworkRate(maxValue, '--') : '100%';
  chart.setAttribute('aria-label', `${resource.label}最近 60 秒${throughput ? '吞吐量' : '利用率'}`);
  drawSystemChart(chart, history, resource.accent, maxValue);

  const messages = [];
  if (!systemResourceAvailable(resource)) messages.push(systemResourceSubtitle(resource));
  if (systemStatusState.error) messages.push(systemStatusState.lastUpdatedAt ? '数据暂时无法更新' : `系统状态读取失败：${systemStatusState.error}`);
  if (systemStatusState.lastUpdatedAt) {
    messages.push(`最后更新 ${new Date(systemStatusState.lastUpdatedAt).toLocaleTimeString('zh-CN', { hour12: false })}`);
  }
  $('#systemStatusMessage').textContent = messages.join(' · ');
}

function formatProcessState(value) {
  return ({
    running: '运行',
    sleeping: '休眠',
    waiting: '等待 I/O',
    stopped: '已停止',
    zombie: '僵尸',
    unknown: '未知',
  })[value] || '未知';
}

function selectSystemProcesses(snapshot = {}, sort = 'cpu') {
  const processes = snapshot.processes || {};
  const selected = sort === 'memory' ? processes.byMemory : processes.byCpu;
  return Array.isArray(selected) ? selected.slice(0, 10) : [];
}

function renderProcessStatus() {
  const snapshot = systemStatusState.snapshot || {};
  const data = snapshot.processes || { available: false, message: '正在采样...' };
  const processes = selectSystemProcesses(snapshot, systemStatusState.processSort);
  $$('[data-process-sort]').forEach(button => {
    const active = button.dataset.processSort === systemStatusState.processSort;
    button.setAttribute('aria-pressed', String(active));
    button.classList.toggle('active', active);
  });
  $('#processStatusSummary').textContent = processes.length
    ? `按 ${systemStatusState.processSort === 'memory' ? '内存' : 'CPU'} 排序 · ${processes.length} 个进程`
    : '没有可显示的进程';
  $('#processStatusBody').innerHTML = processes.length ? processes.map(process => `
    <tr data-process-pid="${escapeHtml(process.pid)}">
      <td class="process-name" title="${escapeHtml(process.name)}"><strong>${escapeHtml(process.name)}</strong></td>
      <td>${escapeHtml(process.pid)}</td>
      <td>${escapeHtml(formatProcessState(process.state))}</td>
      <td class="process-number">${escapeHtml(formatSystemPercent(process.cpuPercent, '采样中'))}</td>
      <td class="process-number">${escapeHtml(formatProcessMemory(process.memoryBytes))}</td>
      <td class="process-number">${escapeHtml(formatSystemRate(process.readBytesPerSec))}</td>
      <td class="process-number">${escapeHtml(formatSystemRate(process.writeBytesPerSec))}</td>
    </tr>`).join('') : '<tr><td colspan="7">暂无可读取的进程</td></tr>';
  $('#processStatusMessage').textContent = data.available === false ? data.message || '进程状态不可用' : '';
}

function renderSystemStatus() {
  const resources = systemResources(systemStatusState.snapshot || {});
  let selected = resources.find(resource => resource.id === systemStatusState.selectedId);
  if (!selected) {
    selected = resources.find(systemResourceAvailable) || resources[0];
    systemStatusState.selectedId = selected.id;
  }
  renderSystemResourceList(resources);
  renderSystemDetail(selected);
  renderProcessStatus();
  renderDashboardResources();
}

function systemStatusViewActive() {
  return authState.authenticated;
}

async function loadSystemStatus({ silent = false } = {}) {
  if (!systemStatusViewActive() || systemStatusPollPending) return;
  systemStatusPollPending = true;
  try {
    const snapshot = await api('/api/system-status');
    systemStatusState.snapshot = snapshot;
    systemStatusState.histories = mergeSystemHistory(systemStatusState.histories, snapshot);
    systemStatusState.error = '';
    systemStatusState.lastUpdatedAt = Date.parse(snapshot.sampledAt) || Date.now();
    renderSystemStatus();
    if (!$('#inputPreviewDialog').open) renderDashboardResources();
  } catch (error) {
    systemStatusState.error = String(error && error.message || '未知错误');
    renderSystemStatus();
    renderDashboardResources();
  } finally {
    systemStatusPollPending = false;
  }
}

function metric(label, value, unit = '', tone = '', caption = '') {
  return `<div class="metric-card" ${tone ? `data-tone="${escapeHtml(tone)}"` : ''}><span class="metric-label">${label}</span><strong class="metric-value">${escapeHtml(value)}${unit ? ` <small>${escapeHtml(unit)}</small>` : ''}</strong>${caption ? `<small class="metric-caption">${escapeHtml(caption)}</small>` : ''}</div>`;
}

function currentHost() {
  return window.location.hostname || '127.0.0.1';
}

function roomPublishInfo(room) {
  const port = Number(state.settings && state.settings.rtmpPort || 1935);
  const host = currentHost();
  const publishServer = `rtmp://${host}:${port}/live`;
  const streamKey = `${room.streamName}?secret=${room.publishSecret}`;
  return {
    publishServer,
    streamKey,
    publishUrl: `${publishServer}/${streamKey}`,
    localPlaybackUrl: `rtmp://127.0.0.1:${port}/live/${room.streamName}`,
  };
}

function execCopyFallback(text) {
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '0';
    area.style.left = '0';
    area.style.width = '1px';
    area.style.height = '1px';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.focus();
    area.select();
    area.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

function writeClipboard(text) {
  if (navigator.clipboard && window.isSecureContext && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(text).then(() => true).catch(() => execCopyFallback(text));
  }
  return Promise.resolve(execCopyFallback(text));
}

async function copyText(text) {
  const ok = await writeClipboard(text);
  if (ok) showToast('已复制');
  else await uiCopy(text);
}

// ---- 应用内弹窗（替代浏览器原生 alert / confirm / prompt）----
let uiDialogEl = null;
function ensureUiDialog() {
  if (uiDialogEl) return uiDialogEl;
  uiDialogEl = document.createElement('dialog');
  uiDialogEl.className = 'dialog-system-v2 ui-app-dialog';
  uiDialogEl.innerHTML = `
    <div class="ui-app-dialog-shell">
      <header class="ui-app-dialog-head">
        <div class="ui-app-dialog-mark" aria-hidden="true"><i data-lucide="sparkles"></i></div>
        <div class="ui-app-dialog-heading"><h2 class="ui-app-dialog-title"></h2><p class="ui-app-dialog-message" hidden></p></div>
        <button class="icon-button ui-app-dialog-close" type="button" aria-label="关闭" title="关闭"><i data-lucide="x" aria-hidden="true"></i></button>
      </header>
      <label class="ui-app-dialog-copy" hidden><span>完整地址</span><input class="ui-app-dialog-input" readonly></label>
      <div class="ui-app-dialog-actions">
        <button class="ui-app-dialog-cancel" type="button">取消</button>
        <button class="primary ui-app-dialog-confirm" type="button">确定</button>
      </div>
    </div>`;
  (document.getElementById('consoleApp') || document.body).appendChild(uiDialogEl);
  return uiDialogEl;
}

function uiDialogOpen({ title, message, mode, value, danger, confirmLabel }) {
  return new Promise(resolve => {
    const dialog = ensureUiDialog();
    const titleEl = dialog.querySelector('.ui-app-dialog-title');
    const messageEl = dialog.querySelector('.ui-app-dialog-message');
    const copyWrap = dialog.querySelector('.ui-app-dialog-copy');
    const inputEl = dialog.querySelector('.ui-app-dialog-input');
    const cancelBtn = dialog.querySelector('.ui-app-dialog-cancel');
    const closeBtn = dialog.querySelector('.ui-app-dialog-close');
    const confirmBtn = dialog.querySelector('.ui-app-dialog-confirm');
    titleEl.textContent = title;
    messageEl.textContent = message || '';
    messageEl.hidden = !message;
    copyWrap.hidden = mode !== 'copy';
    inputEl.value = mode === 'copy' ? (value || '') : '';
    cancelBtn.hidden = mode === 'alert';
    dialog.dataset.mode = mode || 'alert';
    dialog.dataset.danger = danger ? 'true' : 'false';
    const markEl = dialog.querySelector('.ui-app-dialog-mark');
    if (markEl) {
      const iconName = danger ? 'trash-2' : (mode === 'copy' ? 'copy' : (mode === 'confirm' ? 'shield-alert' : 'info'));
      markEl.innerHTML = '<i data-lucide="' + iconName + '" aria-hidden="true"></i>';
    }
    confirmBtn.textContent = confirmLabel || (mode === 'copy' ? '复制地址' : (danger ? '确认删除' : '确定'));
    confirmBtn.className = danger ? 'danger ui-app-dialog-confirm' : 'primary ui-app-dialog-confirm';
    let settled = false;
    const settle = result => {
      if (settled) return;
      settled = true;
      confirmBtn.removeEventListener('click', confirmHandler);
      cancelBtn.removeEventListener('click', cancelHandler);
      closeBtn.removeEventListener('click', cancelHandler);
      dialog.removeEventListener('close', closeHandler);
      if (dialog.open) dialog.close();
      resolve(result);
    };
    function confirmHandler() {
      if (mode === 'copy') {
        inputEl.focus();
        inputEl.select();
        try {
          if (document.execCommand('copy')) {
            showToast('已复制');
            settle(true);
          } else {
            inputEl.select();
            showToast('复制失败，请按 Ctrl+C 手动复制');
          }
        } catch {
          inputEl.select();
          showToast('复制失败，请按 Ctrl+C 手动复制');
        }
        return;
      }
      settle(true);
    }
    function cancelHandler() { settle(false); }
    function closeHandler() { settle(mode === 'confirm' ? false : true); }
    confirmBtn.addEventListener('click', confirmHandler);
    cancelBtn.addEventListener('click', cancelHandler);
    closeBtn.addEventListener('click', cancelHandler);
    dialog.addEventListener('close', closeHandler);
    if (!dialog.open) dialog.showModal();
    refreshIcons();
    if (mode === 'copy') { inputEl.focus(); inputEl.select(); }
    else confirmBtn.focus();
  });
}

function uiAlert(message, title) {
  return uiDialogOpen({ title: title || '提示', message, mode: 'alert' });
}

function uiConfirm(message, title, danger, confirmLabel) {
  return uiDialogOpen({ title: title || '确认操作', message, mode: 'confirm', danger: Boolean(danger), confirmLabel });
}

function uiCopy(value, title) {
  return uiDialogOpen({ title: title || '复制推流地址', message: '', mode: 'copy', value });
}

async function confirmDangerousAction(message, confirmLabel) {
  return await uiConfirm(message, '确认操作', true, confirmLabel);
}

function advancePipelineFormGeneration() {
  pipelineFormGeneration += 1;
  return pipelineFormGeneration;
}

function pipelineFormOwns(generation, pipelineId) {
  return generation === pipelineFormGeneration
    && (pipelineId || null) === (editingPipelineId || null);
}

function showPipelineValidationError(message) {
  const friendly = friendlyPipelineError(message);
  const summary = $('#pipelineValidationSummary');
  if (summary) {
    summary.textContent = friendly;
    summary.hidden = false;
  }
  const status = $('#encodingModeStatus');
  status.textContent = friendly;
  status.classList.add('error');
  const section = /输入|采集|DeckLink|URL|素材|场景/.test(friendly)
    ? 'input'
    : /输出目标|端点/.test(friendly)
      ? 'output'
      : /编码|码率|Profile|Level|NVENC|QSV|AMF|x264|像素|GOP|B 帧|参考帧/.test(friendly)
        ? 'video'
        : activePipelineSection;
  switchPipelineSection(section, { focus: false });
  status.focus();
}

function friendlyPipelineError(message) {
  const text = String(message || '保存任务失败')
    .replace(/^Invalid FFmpeg configuration:\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (/h264_nvenc.*rc.*22|rc.*value 22/i.test(text)) {
    return 'NVENC 码率控制参数无效。质量值不能作为 NVENC 的 RC 模式。';
  }
  if (/Error setting option rc|Unable to parse option value.*rc|rc.*Invalid argument/i.test(text)) {
    return '码率控制参数无效。请为当前编码器选择 CBR、VBR、ABR 或恒定质量中的可用模式。';
  }
  if (/CUDA_ERROR_NO_DEVICE|Cannot load libcuda|NVIDIA driver|nvidia-smi/i.test(text)) {
    return 'NVIDIA 编码器当前不可用，请检查驱动状态和 GPU 可见性，或改用 x264 软件编码。';
  }
  if (/Invalid argument|Conversion failed|Error initializing output stream/i.test(text)) {
    return '编码器拒绝了当前参数组合，请检查码率控制、Preset、Profile、像素格式和高级参数。';
  }
  if (/ffmpeg version|configuration:|libav(?:util|codec|format)|Stream mapping:/i.test(text)) {
    return 'FFmpeg 未能应用当前任务配置，请检查输入信号、编码器能力和高级参数。';
  }
  return text.length > 280 ? `${text.slice(0, 277)}...` : text;
}

function switchPipelineSection(section, { focus = true } = {}) {
  const next = PIPELINE_SECTION_ORDER.includes(section) ? section : 'basic';
  activePipelineSection = next;
  $$('[data-pipeline-section]').forEach(button => {
    const active = button.dataset.pipelineSection === next;
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'step');
    else button.removeAttribute('aria-current');
  });
  $$('[data-pipeline-panel]').forEach(panel => {
    const active = panel.dataset.pipelinePanel === next;
    panel.hidden = !active;
    panel.classList.toggle('active', active);
  });
  const index = PIPELINE_SECTION_ORDER.indexOf(next);
  const previous = $('#pipelinePreviousSectionBtn');
  const following = $('#pipelineNextSectionBtn');
  if (previous) previous.disabled = index <= 0;
  if (following) following.hidden = index >= PIPELINE_SECTION_ORDER.length - 1;
  if ($('#pipelineSectionProgress')) $('#pipelineSectionProgress').textContent = `${index + 1} / ${PIPELINE_SECTION_ORDER.length}`;
  if (focus) $('[data-pipeline-panel]:not([hidden]) h3')?.focus?.();
}

function validatePipelineInput(values, currentState = state || {}, currentPipelineId = '') {
  const get = name => {
    const value = values && typeof values.get === 'function' ? values.get(name) : values && values[name];
    return String(value ?? '').trim();
  };
  const inputType = get('inputType');
  if (inputType === 'room') {
    const room = (currentState.rooms || []).find(item => item.id === get('roomId'));
    return room && room.enabled !== false ? '' : '请选择有效且已启用的本地直播间';
  }
  if (inputType === 'legacy') {
    const source = (currentState.sources || []).find(item => item.id === get('sourceId'));
    return source && source.enabled !== false ? '' : '请选择有效且已启用的已保存输入源';
  }
  if (inputType === 'url') return get('url') ? '' : '请填写 URL 输入地址';
  if (inputType === 'file') {
    const asset = (currentState.mediaAssets || []).find(item => item.id === get('mediaId'));
    return asset ? '' : '请选择有效的视频素材';
  }
  if (inputType === 'scene') {
    const scene = (currentState.scenes || []).find(item => item.id === get('sceneId'));
    if (!scene) return '请选择有效的画面场景';
    if (scene.sourceType === 'image') return sceneInputError(scene);
    return validatePipelineInput(pipelineInputValues({ input: sceneInput(scene) }), currentState, currentPipelineId);
  }
  if (inputType === 'capture') {
    const backend = get('captureBackend') || 'v4l2';
    const value = backend === 'decklink' ? get('decklinkDevice') : get('videoDevice');
    if (!value) return backend === 'decklink' ? '请选择或填写 DeckLink 设备名称' : '请选择采集卡视频设备';
    const canonicalValue = backend === 'decklink' ? value.toLocaleLowerCase('en-US') : value;
    const resourceKey = `${backend}:${canonicalValue}`;
    const conflict = (currentState.pipelines || []).find(pipeline => {
      if (String(pipeline.id || '') === String(currentPipelineId || '')) return false;
      const input = pipeline.input?.type === 'scene'
        ? (currentState.scenes || []).find(scene => scene.id === pipeline.input.sceneId)
        : pipeline.input || {};
      if (input?.type !== 'capture' && input?.sourceType !== 'capture') return false;
      const capture = input.capture || {};
      const pipelineBackend = String(capture.backend || 'v4l2').toLowerCase() === 'decklink' ? 'decklink' : 'v4l2';
      const pipelineValue = String(pipelineBackend === 'decklink' ? capture.device : capture.videoDevice || '').trim();
      const canonicalPipelineValue = pipelineBackend === 'decklink'
        ? pipelineValue.toLocaleLowerCase('en-US')
        : pipelineValue;
      return pipelineValue && `${pipelineBackend}:${canonicalPipelineValue}` === resourceKey;
    });
    return conflict
      ? `采集接口“${value}”已被分发任务“${conflict.name || conflict.id}”占用，请选择其他接口`
      : '';
  }
  return '请选择有效的输入源类型';
}

function formControlValue(form, fd, name, fallback) {
  const submittedValue = fd.get(name);
  if (submittedValue !== null && submittedValue !== '') return submittedValue;
  const control = form && form.elements && form.elements[name];
  return control && control.value !== '' ? control.value : fallback;
}

function assetHasPath(asset) {
  if (typeof asset === 'string') return asset.length > 0;
  return Boolean(asset && asset.path);
}

function normalizeEditorLayout(layout, dimensions = {}, fallbackMode = 'legacy') {
  const sourceWidth = Number(dimensions.width);
  const sourceHeight = Number(dimensions.height);
  const hasAspect = Number.isFinite(sourceWidth) && sourceWidth > 0
    && Number.isFinite(sourceHeight) && sourceHeight > 0;
  const aspectRatio = hasAspect ? sourceWidth / sourceHeight : 16 / 9;
  const valid = layout
    && Number.isFinite(layout.x)
    && Number.isFinite(layout.y)
    && Number.isFinite(layout.width)
    && layout.width > 0;
  if (valid) {
    return {
      x: layout.x,
      y: layout.y,
      width: layout.width,
      height: layout.width / aspectRatio,
      legacy: false,
    };
  }
  return {
    x: 0, y: 0,
    width: hasAspect ? sourceWidth : 1920,
    height: hasAspect ? sourceHeight : 1080,
    legacy: fallbackMode === 'legacy',
  };
}

function layoutToCss(layout = {}, canvasRect = {}) {
  const scaleX = Number(canvasRect.width) / 1920;
  const scaleY = Number(canvasRect.height) / 1080;
  return {
    left: `${Number(layout.x) * scaleX}px`,
    top: `${Number(layout.y) * scaleY}px`,
    width: `${Number(layout.width) * scaleX}px`,
    height: `${Number(layout.height) * scaleY}px`,
  };
}

function serializeOverlayLayout(layout = {}) {
  if (!Number.isFinite(layout.x) || !Number.isFinite(layout.y)
    || !Number.isFinite(layout.width) || layout.width <= 0) return null;
  const rounded = value => Math.round((Number(value) + Number.EPSILON) * 1000) / 1000;
  return { x: rounded(layout.x), y: rounded(layout.y), width: rounded(layout.width) };
}

function commitOverlayDraft(kind, index, layout, watermarks = [], slideshow = {}) {
  const serialized = serializeOverlayLayout(layout);
  const nextWatermarks = (Array.isArray(watermarks) ? watermarks : []).map(item => ({
    ...item,
    ...(item.layout ? { layout: { ...item.layout } } : {}),
  }));
  const nextSlideshow = {
    ...slideshow,
    images: (Array.isArray(slideshow.images) ? slideshow.images : []).map(item => ({ ...item })),
    ...(slideshow.layout ? { layout: { ...slideshow.layout } } : {}),
  };
  if (!serialized) return { watermarks: nextWatermarks, slideshow: nextSlideshow };
  if (kind === 'watermark' && Number.isInteger(index) && nextWatermarks[index]) {
    nextWatermarks[index] = { ...nextWatermarks[index], layout: serialized };
  }
  if (kind === 'slideshow') nextSlideshow.layout = serialized;
  return { watermarks: nextWatermarks, slideshow: nextSlideshow };
}

function visualProcessingActive(settings = {}) {
  const watermarks = Array.isArray(settings.watermarks) ? settings.watermarks : [];
  const slideshow = settings.slideshow || {};
  const slideshowImages = Array.isArray(slideshow.images) ? slideshow.images : [];
  return watermarks.some(assetHasPath)
    || assetHasPath(settings.watermark)
    || assetHasPath(slideshow.preparedPath)
    || slideshowImages.some(assetHasPath);
}

function formHasVisualProcessing() {
  return visualProcessingActive({
    watermarks: pipelineWatermarks,
    slideshow: pipelineSlideshow,
  });
}

function normalizeEncodingInput(input = {}) {
  if (input?.type === 'scene') {
    const scene = findScene(input.sceneId);
    if (!scene) return { type: '', url: '' };
    const source = sceneInput(scene);
    return { type: source.type === 'file' ? 'playlist' : source.type, url: source.url || '',
      sceneVisual: Boolean(scene.watermarks?.length || scene.slideshow?.images?.length), fromScene: true };
  }
  return {
    type: input.type === 'pull' ? 'url' : String(input.type || ''),
    url: String(input.inputUrl || input.url || ''),
  };
}

async function loadEncodingCapabilities() {
  try {
    const data = await api('/api/encoding-capabilities');
    const encoders = Object.fromEntries((data.encoders || []).map(item => [item.id, item]));
    encodingCapabilities = {
      checked: true,
      nvencAvailable: data.nvencAvailable === true,
      message: String(data.message || ''),
      encoders,
    };
  } catch (error) {
    encodingCapabilities = {
      checked: true,
      nvencAvailable: false,
      message: String(error && error.message || '无法读取编码能力'),
      encoders: {},
    };
  }
  syncEncodingControls($('#pipelineForm'));
}

function formEncodingInput(form) {
  const elements = form && form.elements ? form.elements : {};
  const inputType = elements.inputType ? elements.inputType.value : '';
  if (inputType === 'scene') return normalizeEncodingInput({ type: 'scene', sceneId: elements.sceneId.value });
  if (inputType === 'legacy') {
    const sourceId = elements.sourceId ? elements.sourceId.value : '';
    const source = state && (state.sources || []).find(item => item.id === sourceId);
    return normalizeEncodingInput(source);
  }
  return normalizeEncodingInput({
    type: inputType,
    url: elements.url ? elements.url.value.trim() : '',
  });
}

function resolveEncodingMode(requested, input, hasVisualProcessing) {
  const inputType = input && input.type || '';
  const inputUrl = input && input.url || '';
  const nvencAvailable = typeof encodingCapabilities === 'undefined'
    || !encodingCapabilities.checked
    || encodingCapabilities.nvencAvailable;
  if (requested === 'libx264') return 'cpu';
  if (requested === 'h264_nvenc') return 'nvenc';
  if (requested === 'h264_qsv') return 'qsv';
  if (requested === 'h264_amf') return 'amf';
  if (requested === 'copy') return 'copy';
  if (requested !== 'auto') return 'unsupported';
  if (inputType === 'playlist' || input?.fromScene) return nvencAvailable ? 'nvenc' : 'cpu';
  if (inputType === 'capture') return nvencAvailable ? 'nvenc' : 'cpu';
  if (inputType === 'room') return hasVisualProcessing && nvencAvailable ? 'nvenc' : hasVisualProcessing ? 'cpu' : 'copy';
  if (inputType === 'url' && /^rtmps?:\/\//i.test(inputUrl)) {
    return hasVisualProcessing ? (nvencAvailable ? 'nvenc' : 'cpu') : 'copy';
  }
  return 'unsupported';
}

function replaceSelectChoices(select, choices, preferred) {
  if (!select) return;
  const value = String(preferred || select.value || '');
  select.innerHTML = choices.map(choice => `<option value="${escapeHtml(choice.value)}">${escapeHtml(choice.label)}</option>`).join('');
  select.value = choices.some(choice => choice.value === value) ? value : choices[0]?.value || '';
}

function encoderFormProfile(form, mode) {
  const requested = form && form.elements && form.elements.videoEncoder
    ? form.elements.videoEncoder.value
    : 'auto';
  const encoder = requested === 'auto'
    ? ({ nvenc: 'h264_nvenc', cpu: 'libx264', qsv: 'h264_qsv', amf: 'h264_amf', copy: 'copy' }[mode] || '')
    : requested;
  const presets = {
    libx264: ['veryfast', 'ultrafast', 'superfast', 'faster', 'fast', 'medium', 'slow', 'slower', 'veryslow'],
    h264_nvenc: ['p4', 'p1', 'p2', 'p3', 'p5', 'p6', 'p7'],
    h264_qsv: ['medium', 'veryfast', 'faster', 'fast', 'slow', 'slower', 'veryslow'],
    h264_amf: ['balanced', 'speed', 'quality'],
  }[encoder] || ['veryfast'];
  const tunes = encoder === 'h264_nvenc'
    ? [{ value: 'll', label: 'LL 低延迟' }, { value: 'hq', label: 'HQ 高质量' }, { value: 'ull', label: 'ULL 超低延迟' }, { value: 'lossless', label: 'Lossless 无损' }]
    : encoder === 'libx264'
      ? [{ value: 'none', label: '无' }, { value: 'zerolatency', label: 'Zero Latency' }, { value: 'film', label: 'Film' }, { value: 'animation', label: 'Animation' }, { value: 'grain', label: 'Grain' }]
      : [{ value: 'none', label: '此编码器不使用 Tune' }];
  return {
    encoder,
    presets: presets.map(value => ({ value, label: value })),
    tunes,
  };
}

function resolveFormEncodingMode(form) {
  const elements = form && form.elements ? form.elements : {};
  const requested = elements.videoEncoder ? elements.videoEncoder.value : 'auto';
  return resolveEncodingMode(requested, formEncodingInput(form), formHasVisualProcessing());
}

function syncEncodingControls(form = $('#pipelineForm')) {
  const elements = form && form.elements ? form.elements : {};
  const requested = elements.videoEncoder ? elements.videoEncoder.value : 'auto';
  const input = formEncodingInput(form);
  const mode = resolveFormEncodingMode(form);
  const pipelineMode = elements.mode ? elements.mode.value : 'shared-relay';
  const invalidCopy = requested === 'copy' && (input.type === 'capture' || input.sceneVisual || formHasVisualProcessing());
  const capabilities = typeof encodingCapabilities === 'undefined'
    ? { checked: false, nvencAvailable: true, message: '', encoders: {} }
    : encodingCapabilities;
  const encoderProfile = encoderFormProfile(form, mode);
  const selectedCapability = capabilities.encoders && capabilities.encoders[encoderProfile.encoder];
  const selectedUnavailable = capabilities.checked && selectedCapability && selectedCapability.available === false;
  let error = '';
  let statusTone = '';
  if (invalidCopy) {
    error = '原样复制不能用于采集卡输入、水印或幻灯片，请选择自动或明确的视频编码器';
    statusTone = 'error';
  }
  else if (selectedUnavailable) {
    error = `${selectedCapability.label || encoderProfile.encoder} 当前不可用：${selectedCapability.reason || '硬件或 FFmpeg 不支持'}`;
    statusTone = 'warning';
  }
  else if (mode === 'copy' && pipelineMode === 'direct') {
    error = '原样复制必须使用共享转推，直连推送只支持 CPU 或 NVENC 编码';
    statusTone = 'error';
  }

  for (const encoder of ['libx264', 'h264_nvenc', 'h264_qsv', 'h264_amf']) {
    const option = elements.videoEncoder && elements.videoEncoder.querySelector(`option[value="${encoder}"]`);
    const capability = capabilities.encoders && capabilities.encoders[encoder];
    if (!option || !capability || !capabilities.checked) continue;
    option.disabled = capability.available === false;
    option.textContent = capability.available === false
      ? `${capability.label || encoder}（本机不可用）`
      : capability.label || encoder;
  }
  if (mode === 'unsupported') {
    error = requested === 'auto'
      ? '自动模式无法识别当前输入，请选择明确的视频编码器'
      : '当前视频编码器无法识别，请选择自动或明确的视频编码器';
    statusTone = 'error';
  }

  const copyMode = mode === 'copy';
  const currentPreset = elements.preset && elements.preset.value;
  const currentTune = elements.tune && elements.tune.value;
  replaceSelectChoices(elements.preset, encoderProfile.presets, currentPreset);
  replaceSelectChoices(elements.tune, encoderProfile.tunes, currentTune);
  if (elements.multipass) elements.multipass.disabled = copyMode || encoderProfile.encoder !== 'h264_nvenc';

  const rateControl = elements.rateControl ? elements.rateControl.value : 'cbr';
  if (encoderProfile.encoder === 'h264_nvenc' && rateControl === 'abr') {
    error = 'NVENC 不支持 ABR，请选择 CBR、VBR 或恒定质量';
    statusTone = 'error';
  }
  $$('[data-rate-field]').forEach(label => {
    const kind = label.dataset.rateField;
    label.hidden = kind === 'crf' ? rateControl !== 'crf' : kind === 'bitrate' ? rateControl === 'crf' : false;
  });

  for (const name of [
    'rateControl', 'bitrateKbps', 'maxBitrateKbps', 'bufferSizeKbps', 'crf', 'outputResolution', 'fps',
    'keyframeSec', 'preset', 'tune', 'multipass', 'profile', 'level', 'bFrames', 'referenceFrames',
    'lookahead', 'adaptiveQuantization', 'aqStrength', 'sceneDetection', 'pixelFormat', 'colorRange',
    'repeatHeaders', 'customOptions',
  ]) {
    const control = elements[name];
    if (!control) continue;
    if (name !== 'multipass') control.disabled = copyMode;
    if (copyMode) control.setAttribute('aria-disabled', 'true');
    else control.removeAttribute('aria-disabled');
  }

  if (encoderProfile.encoder==='h264_nvenc' && elements.level?.value==='4.2' &&
      elements.outputResolution?.value==='1920x1080' && Number(elements.fps?.value)>=59 &&
      Number(elements.referenceFrames?.value)>2) {
    error='1080p 59.94/60 使用 3 个参考帧时，请将 Level 设为自动或 5.0。保留 4.2 时参考帧最多为 2。';
    statusTone='error';
  } else if (!copyMode && elements.profile?.value==='baseline' && Number(elements.bFrames?.value)>0) {
    error='Baseline 不支持 B 帧，请改用 Main、High 或把 B 帧设为 0';
    statusTone='error';
  }
  if (typeof pipelineReadOnly!=='undefined' && pipelineReadOnly && form?.querySelectorAll) {
    syncLiveEncodingLocks(form,encoderProfile.encoder);
  }
  const status = $('#encodingModeStatus');
  if (status) {
    const modeText = {
      copy: '实际模式：原样复制',
      nvenc: '实际模式：NVIDIA NVENC',
      cpu: '实际模式：CPU 编码',
      qsv: '实际模式：Intel Quick Sync',
      amf: '实际模式：AMD AMF',
      unsupported: '请选择明确的视频编码器',
    }[mode];
    status.textContent = error || modeText || '请选择明确的视频编码器';
    if (!error && typeof liveEncodingEdit!=='undefined' && liveEncodingEdit?.legacyAutoLevel) {
      status.textContent+=' · 原 Level 4.2 与参考帧冲突，当前使用自动 Level。点击刷新后保存。';
    }
    status.classList.toggle('error', statusTone === 'error');
    status.classList.toggle('warning', statusTone === 'warning');
  }
  return { mode, error };
}

function encodingModeLabel(mode) {
  return { copy: 'copy', nvenc: 'NVENC', qsv: 'QSV', amf: 'AMF', cpu: 'CPU' }[mode] || '未知';
}

function estimateLiveDelayMemoryMib(delaySeconds, videoKbps, audioKbps) {
  const seconds = Math.max(0, Number(delaySeconds) || 0);
  const totalKbps = Math.max(0, Number(videoKbps) || 0) + Math.max(0, Number(audioKbps) || 0);
  return Number((totalKbps * 1000 / 8 * seconds / (1024 ** 2)).toFixed(1));
}

function syncLiveDelayControls(form = $('#pipelineForm')) {
  const delayEnabledControl = form && form.elements && form.elements.delayEnabled;
  const delaySecondsControl = form && form.elements && form.elements.delaySeconds;
  const modeControl = form && form.elements && form.elements.mode;
  const estimate = $('#liveDelayMemoryEstimate');
  if (!delayEnabledControl || !delaySecondsControl || !modeControl) return { enabled: false, delaySeconds: 20 };

  const enabled = Boolean(delayEnabledControl.checked);
  const delaySeconds = Number(delaySecondsControl.value || 20);
  delaySecondsControl.disabled = !enabled || pipelineReadOnly;
  if (enabled) modeControl.value = 'shared-relay';
  modeControl.disabled = enabled || pipelineReadOnly;
  modeControl.setAttribute('aria-disabled', String(enabled));

  if (estimate) {
    if (!enabled) {
      estimate.textContent = '启用后将使用内存缓冲编码后的直播内容。';
    } else if (resolveFormEncodingMode(form) === 'copy') {
      estimate.textContent = '原样复制模式下，内存占用按实际输入码率计算；输入预览不受延时影响。';
    } else {
      const memoryMib = estimateLiveDelayMemoryMib(
        delaySeconds,
        form.elements.bitrateKbps && form.elements.bitrateKbps.value,
        form.elements.audioBitrateKbps && form.elements.audioBitrateKbps.value,
      );
      estimate.textContent = `预计内存占用：约 ${memoryMib.toFixed(1)} MiB；输入预览不受延时影响。`;
    }
  }
  return { enabled, delaySeconds };
}

function settingsFromForm(form) {
  const fd = new FormData(form);
  const delayEnabled = Boolean(form && form.elements && form.elements.delayEnabled && form.elements.delayEnabled.checked);
  const delaySeconds = Number(formControlValue(form, fd, 'delaySeconds', 20));
  if (delayEnabled && (!Number.isInteger(delaySeconds) || delaySeconds < 1 || delaySeconds > 600)) {
    throw new Error('直播延时必须在 1 至 600 秒之间');
  }
  const intervalMs = Number(fd.get('slideshowIntervalMs') || 2000);
  if (!Number.isFinite(intervalMs) || intervalMs < 500 || intervalMs > 60000) {
    throw new Error('幻灯片播放间隔必须在 500 至 60000 ms 之间');
  }
  return {
    live: {
      videoEncoder: formControlValue(form, fd, 'videoEncoder', 'auto'),
      audioEncoder: fd.get('audioEncoder') || 'aac',
      rateControl: formControlValue(form, fd, 'rateControl', 'cbr'),
      bitrateKbps: Number(formControlValue(form, fd, 'bitrateKbps', 8000)),
      maxBitrateKbps: Number(formControlValue(form, fd, 'maxBitrateKbps', 8000)),
      bufferSizeKbps: Number(formControlValue(form, fd, 'bufferSizeKbps', 16000)),
      crf: Number(formControlValue(form, fd, 'crf', 23)),
      keyframeSec: Number(formControlValue(form, fd, 'keyframeSec', 2)),
      preset: formControlValue(form, fd, 'preset', 'veryfast'),
      tune: formControlValue(form, fd, 'tune', 'zerolatency'),
      multipass: formControlValue(form, fd, 'multipass', 'disabled'),
      profile: formControlValue(form, fd, 'profile', 'high'),
      level: formControlValue(form, fd, 'level', 'auto'),
      bFrames: Number(formControlValue(form, fd, 'bFrames', 2)),
      referenceFrames: Number(formControlValue(form, fd, 'referenceFrames', 3)),
      lookahead: Boolean(form.elements.lookahead && form.elements.lookahead.checked),
      adaptiveQuantization: Boolean(form.elements.adaptiveQuantization && form.elements.adaptiveQuantization.checked),
      aqStrength: Number(formControlValue(form, fd, 'aqStrength', 8)),
      sceneDetection: Boolean(form.elements.sceneDetection && form.elements.sceneDetection.checked),
      pixelFormat: formControlValue(form, fd, 'pixelFormat', 'yuv420p'),
      colorRange: formControlValue(form, fd, 'colorRange', 'tv'),
      repeatHeaders: Boolean(form.elements.repeatHeaders && form.elements.repeatHeaders.checked),
      customOptions: formControlValue(form, fd, 'customOptions', ''),
      delayEnabled,
      delaySeconds,
    },
    video: {
      outputResolution: formControlValue(form, fd, 'outputResolution', '1920x1080'),
      fps: formControlValue(form, fd, 'fps', '59.94'),
    },
    audio: {
      sampleRate: fd.get('sampleRate') || '48000',
      channels: fd.get('channels') || 'stereo',
      tracks: [{ bitrateKbps: Number(fd.get('audioBitrateKbps') || 320) }],
    },
    noSignalImage: typeof pipelineNoSignalImage !== 'undefined' && pipelineNoSignalImage
      ? { ...pipelineNoSignalImage }
      : null,
    watermarks: pipelineWatermarks.map(item => ({
      ...item,
      ...(item.layout ? { layout: { ...item.layout } } : {}),
    })),
    slideshow: {
      images: pipelineSlideshow.images.map(item => ({ ...item })),
      intervalMs,
      transitionMs: 0,
      loop: true,
      ...(pipelineSlideshow.layout ? { layout: { ...pipelineSlideshow.layout } } : {}),
    },
  };
}

function overlayItems(kind) {
  return kind === 'watermark' ? pipelineWatermarks : pipelineSlideshow.images;
}

function setOverlayItems(kind, items) {
  if (kind === 'watermark') pipelineWatermarks = items;
  else pipelineSlideshow.images = items;
}

function renderOverlayList(kind) {
  const list = kind === 'watermark' ? $('#watermarkList') : $('#slideshowList');
  const items = overlayItems(kind);
  list.innerHTML = items.map((item, index) => `<div class="overlay-item">
    <img class="overlay-thumb" src="${escapeHtml(item.url || '')}" alt="">
    <div>
      <strong>${escapeHtml(item.name || item.id || '未命名图片')}</strong>
      <small>${kind === 'watermark' ? `图层 ${index + 1}` : `第 ${index + 1} 张`}${item.layout || kind === 'slideshow' && pipelineSlideshow.layout ? ' · 已调节' : ''}</small>
    </div>
    <div class="overlay-item-actions">
      <button class="icon-button" type="button" data-overlay-kind="${escapeHtml(kind)}" data-overlay-action="up" data-overlay-index="${index}" aria-label="上移 ${escapeHtml(item.name || '图片')}" title="上移" ${index === 0 ? 'disabled' : ''}><i data-lucide="chevron-up" aria-hidden="true"></i></button>
      <button class="icon-button" type="button" data-overlay-kind="${escapeHtml(kind)}" data-overlay-action="down" data-overlay-index="${index}" aria-label="下移 ${escapeHtml(item.name || '图片')}" title="下移" ${index === items.length - 1 ? 'disabled' : ''}><i data-lucide="chevron-down" aria-hidden="true"></i></button>
      <button type="button" class="danger icon-button" data-overlay-kind="${escapeHtml(kind)}" data-overlay-action="remove" data-overlay-index="${index}" aria-label="移除 ${escapeHtml(item.name || '图片')}" title="移除"><i data-lucide="trash-2" aria-hidden="true"></i></button>
    </div>
  </div>`).join('');
  bindOverlayActions(list);
  refreshIcons();
}

function renderPipelineOverlays() {
  renderOverlayList('watermark');
  renderOverlayList('slideshow');
  const watermarkStatus = $('#watermarkStatus');
  const slideshowStatus = $('#slideshowStatus');
  if (!watermarkStatus.classList.contains('error')) {
    watermarkStatus.textContent = pipelineWatermarks.length
      ? `已添加 ${pipelineWatermarks.length} 张，保存任务后按列表顺序叠加。`
      : '当前任务不叠加静态水印。';
  }
  if (!slideshowStatus.classList.contains('error')) {
    slideshowStatus.textContent = pipelineSlideshow.images.length
      ? `已添加 ${pipelineSlideshow.images.length} 张，保存任务后循环播放。`
      : '当前任务不播放幻灯片。';
  }
  $('#previewWatermarkBtn').disabled = pipelineWatermarks.length === 0;
  $('#previewSlideshowBtn').disabled = pipelineSlideshow.images.length === 0;
  syncEncodingControls();
}

function renderNoSignalImage() {
  const list = $('#noSignalImagePreview');
  const status = $('#noSignalImageStatus');
  if (!list || !status) return;
  if (!pipelineNoSignalImage) {
    list.innerHTML = '';
    if (!status.classList.contains('error')) status.textContent = '未选择图片，信号丢失时使用默认黑屏。';
    return;
  }
  list.innerHTML = `<div class="overlay-item no-signal-image-item">
    <img class="overlay-thumb" src="${escapeHtml(pipelineNoSignalImage.url || '')}" alt="">
    <div><strong>${escapeHtml(pipelineNoSignalImage.name || '无信号画面')}</strong><small>信号丢失时使用</small></div>
    <div class="overlay-item-actions"><button type="button" class="danger icon-button" id="removeNoSignalImageBtn" aria-label="移除无信号推送画面" title="移除"><i data-lucide="trash-2" aria-hidden="true"></i></button></div>
  </div>`;
  $('#removeNoSignalImageBtn').addEventListener('click', () => {
    pipelineNoSignalImage = null;
    renderNoSignalImage();
  });
  refreshIcons();
  if (!status.classList.contains('error')) status.textContent = '已选择自定义无信号推送画面。';
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('读取本地图片失败'));
    reader.readAsDataURL(file);
  });
}

async function uploadOverlayFiles({ kind, inputId, statusId, buttonId }) {
  const fileInput = $(`#${inputId}`);
  const files = Array.from(fileInput.files || []);
  const status = $(`#${statusId}`);
  const button = $(`#${buttonId}`);
  const uploadGeneration = pipelineFormGeneration;
  const uploadEditingPipelineId = editingPipelineId;
  const current = overlayItems(kind);
  if (!files.length) return uiAlert('请先选择至少一张本地图片');
  if (current.length + files.length > MAX_OVERLAY_IMAGES) return uiAlert(`每组最多添加 ${MAX_OVERLAY_IMAGES} 张图片`);
  if (files.some(file => !['image/png', 'image/jpeg', 'image/webp'].includes(file.type))) {
    return uiAlert('图片仅支持 PNG、JPEG 或 WebP');
  }
  if (files.some(file => file.size > 10 * 1024 * 1024)) return uiAlert('每张图片不能超过 10 MiB');

  button.disabled = true;
  status.classList.remove('error');
  status.textContent = `正在上传 ${files.length} 张图片...`;
  try {
    const uploaded = [];
    for (const file of files) {
      const data = await readFileAsDataUrl(file);
      if (!pipelineFormOwns(uploadGeneration, uploadEditingPipelineId)) return;
      const uploadedItem = await api('/api/watermarks', {
        method: 'POST',
        body: JSON.stringify({ name: file.name, mimeType: file.type, data }),
      });
      if (!pipelineFormOwns(uploadGeneration, uploadEditingPipelineId)) return;
      uploaded.push(uploadedItem);
    }
    if (!pipelineFormOwns(uploadGeneration, uploadEditingPipelineId)) return;
    setOverlayItems(kind, [...current, ...uploaded.map(item => ({ ...item }))]);
    fileInput.value = '';
    renderPipelineOverlays();
    showToast(`已添加 ${uploaded.length} 张图片`);
  } catch (error) {
    if (!pipelineFormOwns(uploadGeneration, uploadEditingPipelineId)) return;
    status.classList.add('error');
    status.textContent = error.message;
  } finally {
    if (pipelineFormOwns(uploadGeneration, uploadEditingPipelineId)) button.disabled = false;
  }
}

async function uploadNoSignalImage() {
  const fileInput = $('#noSignalImageFile');
  const status = $('#noSignalImageStatus');
  const button = $('#uploadNoSignalImageBtn');
  const file = fileInput && fileInput.files && fileInput.files[0];
  const uploadGeneration = pipelineFormGeneration;
  const uploadEditingPipelineId = editingPipelineId;
  if (!file) return uiAlert('请先选择一张本地图片');
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) return uiAlert('图片仅支持 PNG、JPEG 或 WebP');
  if (file.size > 10 * 1024 * 1024) return uiAlert('图片不能超过 10 MiB');
  button.disabled = true;
  status.classList.remove('error');
  status.textContent = '正在上传无信号推送画面...';
  try {
    const data = await readFileAsDataUrl(file);
    if (!pipelineFormOwns(uploadGeneration, uploadEditingPipelineId)) return;
    const uploaded = await api('/api/watermarks', {
      method: 'POST',
      body: JSON.stringify({ name: file.name, mimeType: file.type, data }),
    });
    if (!pipelineFormOwns(uploadGeneration, uploadEditingPipelineId)) return;
    pipelineNoSignalImage = { ...uploaded };
    fileInput.value = '';
    renderNoSignalImage();
    showToast('已设置无信号推送画面');
  } catch (error) {
    if (!pipelineFormOwns(uploadGeneration, uploadEditingPipelineId)) return;
    status.classList.add('error');
    status.textContent = error.message;
  } finally {
    if (pipelineFormOwns(uploadGeneration, uploadEditingPipelineId)) button.disabled = false;
  }
}

function bindOverlayActions(container) {
  container.querySelectorAll('[data-overlay-action]').forEach(button => {
    button.addEventListener('click', () => {
      const kind = button.dataset.overlayKind;
      const action = button.dataset.overlayAction;
      const index = Number(button.dataset.overlayIndex);
      const items = [...overlayItems(kind)];
      if (!Number.isInteger(index) || index < 0 || index >= items.length) return;
      if (action === 'remove') items.splice(index, 1);
      if (action === 'up' && index > 0) [items[index - 1], items[index]] = [items[index], items[index - 1]];
      if (action === 'down' && index < items.length - 1) [items[index + 1], items[index]] = [items[index], items[index + 1]];
      setOverlayItems(kind, items);
      renderPipelineOverlays();
    });
  });
}

function setControlValue(form, name, value, historicalLabel = '历史值') {
  const control = form.elements[name];
  if (!control) return;
  const normalized = String(value ?? '');
  if (control.tagName === 'SELECT' && normalized && !Array.from(control.options).some(option => option.value === normalized)) {
    control.add(new Option(`${normalized}（${historicalLabel}）`, normalized));
  }
  control.value = normalized;
}

function fillSettingsForm(form, settings = {}) {
  const live = settings.live || {};
  const video = settings.video || {};
  const audio = settings.audio || {};
  const firstTrack = Array.isArray(audio.tracks) && audio.tracks.length ? audio.tracks[0] : {};
  setControlValue(form, 'videoEncoder', live.videoEncoder || 'auto');
  setControlValue(form, 'audioEncoder', live.audioEncoder || 'aac');
  setControlValue(form, 'rateControl', live.rateControl || 'cbr');
  setControlValue(form, 'bitrateKbps', live.bitrateKbps || 8000);
  setControlValue(form, 'maxBitrateKbps', live.maxBitrateKbps || live.bitrateKbps || 8000);
  setControlValue(form, 'bufferSizeKbps', live.bufferSizeKbps || (Number(live.bitrateKbps || 8000) * 2));
  setControlValue(form, 'crf', live.crf ?? 23);
  setControlValue(form, 'keyframeSec', live.keyframeSec || 2);
  setControlValue(form, 'preset', live.preset || 'veryfast');
  setControlValue(form, 'tune', live.tune || 'zerolatency');
  setControlValue(form, 'multipass', live.multipass || 'disabled');
  setControlValue(form, 'profile', live.profile || 'high');
  setControlValue(form, 'level', live.level || 'auto');
  setControlValue(form, 'bFrames', live.bFrames ?? 2);
  setControlValue(form, 'referenceFrames', live.referenceFrames ?? 3);
  setControlValue(form, 'aqStrength', live.aqStrength ?? 8);
  setControlValue(form, 'pixelFormat', live.pixelFormat || 'yuv420p');
  setControlValue(form, 'colorRange', live.colorRange || 'tv');
  setControlValue(form, 'customOptions', live.customOptions || '');
  if (form.elements.lookahead) form.elements.lookahead.checked = live.lookahead === true;
  if (form.elements.adaptiveQuantization) form.elements.adaptiveQuantization.checked = live.adaptiveQuantization !== false;
  if (form.elements.sceneDetection) form.elements.sceneDetection.checked = live.sceneDetection !== false;
  if (form.elements.repeatHeaders) form.elements.repeatHeaders.checked = live.repeatHeaders !== false;
  setControlValue(form, 'outputResolution', video.outputResolution || '1920x1080');
  setControlValue(form, 'fps', video.fps || '59.94');
  setControlValue(form, 'sampleRate', audio.sampleRate || '48000');
  setControlValue(form, 'channels', audio.channels || 'stereo');
  setControlValue(form, 'audioBitrateKbps', firstTrack.bitrateKbps || 320);
  if (form.elements.delayEnabled) form.elements.delayEnabled.checked = live.delayEnabled === true;
  setControlValue(form, 'delaySeconds', live.delaySeconds ?? 20);
}

function updateRoomEditUi() {
  $('#roomFormTitle').textContent = editingRoomId ? '修改本地直播间' : '创建本地直播间';
  $('#roomSubmitBtn').textContent = editingRoomId ? '保存修改' : '保存直播间';
  $('#cancelRoomEditBtn').hidden = !editingRoomId;
}

function resetRoomForm() {
  editingRoomId = null;
  $('#roomForm').reset();
  updateRoomEditUi();
}

function setEntityFormVisible(selector, visible, { focus = false } = {}) {
  const form = $(selector);
  if (!form) return;
  form.hidden = !visible;
  if (!visible) return;
  refreshIcons();
  requestAnimationFrame(() => {
    form.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (focus && form.elements.name) form.elements.name.focus();
  });
}

function openNewRoomForm() {
  resetRoomForm();
  show('rooms');
  setEntityFormVisible('#roomForm', true, { focus: true });
}

function closeRoomForm() {
  resetRoomForm();
  setEntityFormVisible('#roomForm', false);
}

function updatePipelineEditUi() {
  const editing = Boolean(editingPipelineId);
  const title = $('#pipelineForm h2');
  if (title) title.textContent = liveEncodingEdit ? '直播中 · 调整分发编码' : pipelineReadOnly ? '查看分发任务' : editing ? '修改分发任务' : '创建分发任务';
  const note=$('#pipelineForm .pipeline-form-heading p');
  if(note)note.textContent=liveEncodingEdit?'点击底部「刷新」后应用到全部推流目标，成功后保留为任务设置。':'按信号链路逐项配置，未保存的内容会在模块切换时保留。';
  const refresh=$('#refreshBtn');
  refresh.classList.toggle('primary',Boolean(liveEncodingEdit));
  refresh.textContent=liveEncodingEdit && pipelineSubmitPending?'正在应用…':'刷新';
  refresh.disabled=pipelineSubmitPending || (pipelineReadOnly && !liveEncodingEdit);
  const audioNote=$('[data-pipeline-panel="audio"] header p');
  if(audioNote)audioNote.textContent=liveEncodingEdit?'直播中可调整 AAC 码率。更换编码、采样率或声道需要停播，确保接收端重新识别音频格式。':'直播输出默认使用 AAC 48 kHz 立体声。';
  const submit = $('#pipelineSubmitBtn');
  const cancel = $('#cancelPipelineEditBtn');
  if (pipelineReadOnly) {
    submit.hidden = true;
    cancel.hidden = false;
    cancel.textContent = '关闭';
    return;
  }
  submit.hidden = false;
  submit.textContent = pipelineSubmitPending ? '正在保存...' : editing ? '保存修改' : '保存任务';
  submit.disabled = pipelineSubmitPending;
  cancel.hidden = !editing;
  cancel.textContent = '取消修改';
}

function setPipelineSubmitPending(pending) {
  pipelineSubmitPending = Boolean(pending);
  updatePipelineEditUi();
}

function syncLiveEncodingLocks(form, encoder) {
  const live=Boolean(liveEncodingEdit);
  for(const panel of form.querySelectorAll('[data-pipeline-panel]')){
    const video=panel.dataset.pipelinePanel==='video';
    const audio=panel.dataset.pipelinePanel==='audio';
    panel.inert=!live || (!video && !audio) || pipelineSubmitPending;
    if(!video && !audio)continue;
    for(const field of panel.querySelectorAll('input,select')){
      const name=field.name;
      if(name==='videoEncoder'){
        const copy=field.querySelector('option[value="copy"]');
        if(copy)copy.disabled=live;
      }
      const locked=!live || (audio && (name!=='audioBitrateKbps' || form.elements.audioEncoder.value==='copy')) ||
        (name==='multipass' && encoder!=='h264_nvenc') ||
        (name==='tune' && !['libx264','h264_nvenc'].includes(encoder)) ||
        (name==='maxBitrateKbps' && ['cbr','abr'].includes(form.elements.rateControl.value));
      field.disabled=locked;
      if(field._customSelect)field._customSelect.button.disabled=locked;
    }
  }
  if(live && form.elements.rateControl.value==='cbr')form.elements.maxBitrateKbps.value=form.elements.bitrateKbps.value;
}

function liveEncodingValues(form){
  const values={};
  for(const field of form.querySelectorAll('[data-pipeline-panel="video"] [name], [name="audioBitrateKbps"]')){
    if(field.closest('label')?.hidden || (field.disabled && field.name!=='maxBitrateKbps'))continue;
    values[field.name]=field.type==='number'?field.valueAsNumber:field.value;
  }
  return values;
}

async function refreshLiveEncoding(){
  const edit=liveEncodingEdit;
  if(!edit || pipelineSubmitPending)return;
  const form=$('#pipelineForm');
  const {error}=syncEncodingControls(form);
  if(error)return showPipelineValidationError(error);
  const values=liveEncodingValues(form);
  const changes={};
  for(const [name,value] of Object.entries(values)){
    const control=form.elements[name];
    if(!control.validity.valid || value==='' || Number.isNaN(value)){
      switchPipelineSection(name==='audioBitrateKbps'?'audio':'video');
      control.focus();
      control.reportValidity();
      return;
    }
    if(edit.values[name]!==value)changes[name]=value;
  }
  if(edit.legacyAutoLevel)changes.level=values.level;
  if(!Object.keys(changes).length)return showToast('编码参数没有变化');
  if(changes.videoEncoder){
    changes.preset=values.preset;
    changes.tune=values.tune || 'none';
  }
  if(values.rateControl==='cbr' && (changes.bitrateKbps || changes.rateControl))changes.maxBitrateKbps=values.bitrateKbps;
  const scene=findScene(edit.sceneId);
  const warnings=[];
  if(scene?.sourceType==='capture')warnings.push('采集卡重新打开时可能短暂显示无信号画面');
  if(scene?.sourceType==='playlist' && (scene.playlist?.length>1 || scene.loop===false))warnings.push('当前播放列表会从头播放');
  if(changes.outputResolution || changes.fps || changes.profile || changes.level)warnings.push('部分接收端可能需要重新缓冲');
  if(warnings.length && !await uiConfirm(warnings.join('。')+'。确认刷新编码？'))return;
  if(edit!==liveEncodingEdit || pipelineSubmitPending)return;
  setPipelineSubmitPending(true);
  syncLiveEncodingLocks(form,encoderFormProfile(form,resolveFormEncodingMode(form)).encoder);
  $('#pipelineValidationSummary').hidden=true;
  try{
    const result=await api('/api/pipelines/'+encodeURIComponent(edit.id)+'/live-encoding',{
      method:'POST',body:JSON.stringify({sceneId:edit.sceneId,switchedAt:edit.switchedAt,changes})
    });
    if(edit===liveEncodingEdit){
      edit.values=values;
      edit.legacyAutoLevel=false;
      edit.switchedAt=result.program.switchedAt;
      (state.programs ||= {})[edit.id]=result.program;
    }
    showToast(result.delaySeconds?'编码已保存，延时缓冲播完后生效':'编码已应用并保存');
    await loadState().catch(()=>showToast('已应用，请重新加载任务状态'));
  }catch(e){
    if(edit===liveEncodingEdit){
      $('#pipelineValidationSummary').textContent=e.message;
      $('#pipelineValidationSummary').hidden=false;
    }else showToast(e.message);
  }finally{
    setPipelineSubmitPending(false);
    if(pipelineReadOnly)syncEncodingControls(form);
  }
}

function setPipelineFormReadOnly(readonly) {
  pipelineReadOnly = Boolean(readonly);
  const form = $('#pipelineForm');
  if (!form) return;
  if(!pipelineReadOnly){
    liveEncodingEdit=null;
    for(const panel of form.querySelectorAll('[data-pipeline-panel]'))panel.inert=false;
    form.elements.videoEncoder.querySelector('option[value="copy"]').disabled=false;
  }
  form.classList.toggle('is-readonly', pipelineReadOnly);
  const skipSelector = '#closePipelineFormBtn, [data-pipeline-section], #pipelinePreviousSectionBtn, #pipelineNextSectionBtn, #cancelPipelineEditBtn';
  form.querySelectorAll('input, select, textarea, button').forEach(control => {
    if (control.matches(skipSelector)) return;
    if(pipelineReadOnly && liveEncodingEdit && control.closest('[data-pipeline-panel="video"],[data-pipeline-panel="audio"]'))return;
    if (pipelineReadOnly) {
      control.dataset.roDisabled = control.disabled ? '1' : '0';
      control.disabled = true;
    } else {
      control.disabled = control.dataset.roDisabled === '1';
      delete control.dataset.roDisabled;
    }
  });
  if(pipelineReadOnly)syncEncodingControls(form);
  updatePipelineEditUi();
}

function resetPipelineForm() {
  advancePipelineFormGeneration();
  editingPipelineId = null;
  setPipelineFormReadOnly(false);
  pipelineWatermarks = [];
  pipelineNoSignalImage = null;
  pipelineSlideshow = { images: [], intervalMs: 2000, transitionMs: 0, loop: true };
  $('#pipelineForm').reset();
  fillSettingsForm($('#pipelineForm'), {});
  renderPipelineInputReferences();
  $('#pipelineScene').value = '';
  setSelectedDestinationIds([]);
  $('#watermarkStatus').classList.remove('error');
  $('#slideshowStatus').classList.remove('error');
  $('#noSignalImageStatus').classList.remove('error');
  $('#uploadWatermarkBtn').disabled = false;
  $('#uploadSlideshowBtn').disabled = false;
  if ($('#pipelineValidationSummary')) {
    $('#pipelineValidationSummary').hidden = true;
    $('#pipelineValidationSummary').textContent = '';
  }
  renderPipelineOverlays();
  renderNoSignalImage();
  updateInputFields();
  syncLiveDelayControls();
  syncEncodingControls();
  switchPipelineSection('basic', { focus: false });
  updatePipelineEditUi();
}

function setPipelineFormVisible(visible, { focus = false } = {}) {
  const form = $('#pipelineForm');
  if (!form) return;
  form.hidden = !visible;
  if (!visible) return;
  refreshIcons();
  requestAnimationFrame(() => {
    form.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (focus) form.elements.name && form.elements.name.focus();
  });
}

function openNewPipelineForm() {
  resetPipelineForm();
  show('distribution');
  setPipelineFormVisible(true, { focus: true });
}

function closePipelineForm() {
  resetPipelineForm();
  setPipelineFormVisible(false);
}

function updateDestinationEditUi() {
  const editing = Boolean(editingDestinationId);
  $('#destinationFormTitle').textContent = editing ? '修改输出目标' : '新建输出目标';
  $('#destinationSubmitBtn').textContent = editing ? '保存修改' : '保存输出目标';
  $('#cancelDestinationEditBtn').hidden = !editing;
}

function resetDestinationForm() {
  editingDestinationId = null;
  $('#destinationForm').reset();
  updateDestinationEditUi();
}

function openNewDestinationForm() {
  resetDestinationForm();
  show('destinations');
  setEntityFormVisible('#destinationForm', true, { focus: true });
}

function closeDestinationForm() {
  resetDestinationForm();
  setEntityFormVisible('#destinationForm', false);
}

async function loadState() {
  const previousMonitor = state && state.monitor;
  const nextState = await api('/api/state?history=none');
  if (previousMonitor && nextState.monitor) {
    nextState.monitor = mergeLiveMonitorSnapshot(previousMonitor, nextState.monitor, monitorRangeSec);
  }
  state = nextState;
  renderAll();
}

function emptySceneDraft() {
  return { name: '', sourceType: 'playlist', playlist: [], loop: true, roomId: '', capture: {}, stream: { url: '' }, watermarks: [] };
}

function cloneSceneDraft(scene) {
  if (!scene) return emptySceneDraft();
  return {
    name: String(scene.name || ''),
    sourceType: scene.sourceType || 'playlist',
    roomId: scene.roomId || '',
    loop: scene.loop !== false,
    capture: { ...scene.capture },
    playlist: Array.isArray(scene.playlist) ? [...scene.playlist] : [],
    stream: { url: String(scene.stream && scene.stream.url || '') },
    mute: scene.mute === true,
    image: scene.image || null,
    sourceLayout: structuredClone(scene.sourceLayout||null),
    slideshow: structuredClone(scene.slideshow || {images:[],intervalMs:2000,transitionMs:0}),
    watermarks: Array.isArray(scene.watermarks) ? scene.watermarks.map(item => ({ ...item })) : [],
  };
}

function findScene(id) {
  return (state && state.scenes || []).find(scene => scene.id === id);
}

function findMediaAsset(id) {
  return (state && state.mediaAssets || []).find(asset => asset.id === id);
}

function selectStudioScene(id) {
  const scene = findScene(id);
  selectedSceneId = scene ? scene.id : '';
  sceneDraft = cloneSceneDraft(scene);
  $('#sceneFormStatus').classList.remove('error');
  $('#sceneFormStatus').textContent = '';
  renderSceneWorkspace();
}

function startNewScene() {
  selectedSceneId = '';
  sceneDraft = emptySceneDraft();
  $('#sceneFormStatus').classList.remove('error');
  $('#sceneFormStatus').textContent = '';
  studioTab = 'scenes';
  renderStudioWorkspace();
  $('#sceneName').focus();
}

function switchStudioTab(tab) {
  if (!['scenes', 'media', 'recordings'].includes(tab)) return;
  studioTab = tab;
  renderStudioWorkspace();
}

function renderStudioTabs() {
  $$('[data-studio-tab]').forEach(button => {
    const active = button.dataset.studioTab === studioTab;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', String(active));
  });
  $$('[data-studio-panel]').forEach(panel => {
    panel.hidden = panel.dataset.studioPanel !== studioTab;
  });
}

function sceneInput(scene, index = 0) {
  if(scene.sourceType==='image')return {type:'image',imageId:scene.image?.id};
  if (scene.sourceType === 'stream') return { type: 'url', url: scene.stream?.url || '' };
  if (scene.sourceType === 'room') return { type: 'room', roomId: scene.roomId };
  if (scene.sourceType === 'capture') return { type: 'capture', capture: scene.capture };
  return { type: 'file', mediaId: scene.playlist?.[index], loop: scene.loop !== false };
}

function sceneSourceLabel(scene) {
  if(scene.sourceType==='image')return scene.image?.name || '图片';
  const input = sceneInput(scene);
  if (input.type === 'room') return (state.rooms || []).find(room => room.id === input.roomId)?.name || '直播间不存在';
  if (input.type === 'url') return '网络流';
  if (input.type === 'capture') {
    const card = input.capture || {};
    return card.backend === 'decklink'
      ? `${card.device} · ${card.formatCode === 'auto' ? '自动检测' : card.formatCode}`
      : `${card.videoDevice} · ${card.resolution} / ${card.fps} fps`;
  }
  const list = scene.playlist || [];
  const duration = list.reduce((sum, id) => sum + (Number(findMediaAsset(id)?.durationSec) || 0), 0);
  return `${list.length} 个视频 · ${formatMediaDuration(duration)}`;
}

function sceneOwnerId() {
  if (!selectedSceneId) return '';
  return state.pipelines?.find(task => task.input?.type === 'scene' && task.input.sceneId === selectedSceneId)?.id || '';
}

function renderSceneRail() {
  queueMicrotask(syncSceneRailLocks);
  const scenes = state.scenes || [];
  const pipelines = state.pipelines || [];
  $('#sceneCount').textContent = String(scenes.length);
  $('#sceneRail').innerHTML = scenes.map((scene, idx) => {
    const active = scene.id === selectedSceneId;
    const sourceLabel = sceneSourceLabel(scene);
    const typeLabel = { image:'图片', stream: '网络流', playlist: '视频列表', room: '本地直播间', capture: '采集卡' }[scene.sourceType];
    const boundPipelines = pipelines.filter(p => p.input && p.input.type === 'scene' && p.input.sceneId === scene.id);
    const boundBadge = boundPipelines.length
      ? `<span class="scene-rail-bound">关联：${escapeHtml(boundPipelines.map(p => p.name).join(' / '))}</span>`
      : '<span class="scene-rail-unbound">未绑定分发任务</span>';
    return `<div class="scene-rail-item ${active ? 'active' : ''}">
      <button type="button" data-action="select-scene" data-id="${escapeHtml(scene.id)}" aria-current="${active ? 'true' : 'false'}">
        <div class="scene-rail-top">
          <span class="scene-rail-code">SC-${String(idx + 1).padStart(2, '0')}</span>
          <span class="scene-rail-type">${typeLabel}</span>
        </div>
        <strong title="${escapeHtml(scene.name)}">${escapeHtml(scene.name)}</strong>
        <span title="${escapeHtml(sourceLabel)}">${escapeHtml(sourceLabel)}</span>
        ${boundBadge}
      </button>
      <button class="danger scene-delete-icon icon-button" type="button" data-action="delete-scene" data-id="${escapeHtml(scene.id)}" title="删除场景" aria-label="删除场景 ${escapeHtml(scene.name)}"><i data-lucide="trash-2" aria-hidden="true"></i></button>
    </div>`;
  }).join('') || '<p class="studio-empty">还没有场景。</p>';
  bindRendererActions($('#sceneRail'));
  refreshIcons();
}

function renderSceneSourceType() {
  const still=sceneDraft.image;
  $('#stillName').textContent=still?.name || 'PNG、JPEG 或 WebP，最大 10 MiB';
  $('#stillThumb').hidden=!still;
  if(still)$('#stillThumb').src=still.url;
  const type = sceneDraft.sourceType;
  $$('[data-scene-source-type]').forEach(button => {
    const active = button.dataset.sceneSourceType === type;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  $$('[data-scene-source-panel]').forEach(panel => {
    panel.hidden = panel.dataset.sceneSourcePanel !== type;
  });
  if (type === 'capture') updateCaptureBackendFields();
}

function renderScenePlaylist() {
  const playlist = sceneDraft.playlist || [];
  $('#scenePlaylist').innerHTML = playlist.map((mediaId, index) => {
    const asset = findMediaAsset(mediaId);
    const meta = asset
      ? `${formatMediaDuration(asset.durationSec)} · ${asset.width || 1920}×${asset.height || 1080} · ${formatMediaBytes(asset.sizeBytes)}`
      : mediaId;
    return `<div class="scene-playlist-item">
      <span class="scene-playlist-order">${index + 1}</span>
      <div class="scene-playlist-copy">
        <strong>${escapeHtml(asset ? asset.name : '素材已删除')}</strong>
        <small>${escapeHtml(meta)}</small>
      </div>
      <div class="scene-playlist-actions">
        <button class="scene-preview-clip-btn" type="button" data-action="preview-scene-clip" data-index="${index}" title="预览此视频">预监画面</button>
        <button class="icon-button" type="button" data-action="move-scene-media" data-index="${index}" data-direction="-1" title="上移" aria-label="上移 ${escapeHtml(asset && asset.name || '视频')}" ${index === 0 ? 'disabled' : ''}><i data-lucide="chevron-up" aria-hidden="true"></i></button>
        <button class="icon-button" type="button" data-action="move-scene-media" data-index="${index}" data-direction="1" title="下移" aria-label="下移 ${escapeHtml(asset && asset.name || '视频')}" ${index === playlist.length - 1 ? 'disabled' : ''}><i data-lucide="chevron-down" aria-hidden="true"></i></button>
        <button class="danger" type="button" data-action="remove-scene-media" data-index="${index}">移除</button>
      </div>
    </div>`;
  }).join('') || '<p class="studio-empty">播放列表为空，点击「添加视频」从素材库选择。</p>';
  bindRendererActions($('#scenePlaylist'));
  refreshIcons();
}

let editingLetter;
let letterOwner;
function drawLetter(values) {
  const style = {};
  for (const field of document.querySelectorAll('#letterOptions input:not([type=file]),#caption,#face')) {
    const key = field.type === 'checkbox' ? 'checked' : 'value';
    if (values) field[key] = values[field.id] ?? field[key];
    style[field.id] = field[key];
  }
  $('#alphaText').previousElementSibling.textContent=style.alphaText+'%';
  $('#alphaPaper').previousElementSibling.textContent=style.alphaPaper+'%';
  const canvas = $('#letters');
  const ctx = canvas.getContext('2d');
  const size = Math.min(300, Math.max(12, Number(style.pt)));
  const font = (style.boldText ? 'bold ' : '') + size + 'px "' + style.face.replace(/["\\]/g,'') + '", sans-serif';
  ctx.font = font;
  const lines = style.verticalText ? Array.from(style.caption || ' ') : style.caption.split('\n');
  const width = Math.ceil(Math.max(size,...lines.map(line => ctx.measureText(line).width)) + size*.5);
  const height = Math.ceil(size * (lines.length*1.25 + .3));
  const scale = Math.min(1,3840/width,2160/height);
  canvas.style.width=Math.min(100,width/9.6)+'%';
  canvas.style.height='auto';
  canvas.width = Math.ceil(width*scale);
  canvas.height = Math.ceil(height*scale);
  ctx.scale(scale,scale);
  ctx.font = font;
  ctx.globalAlpha = style.alphaPaper/100;
  ctx.fillStyle = style.paper;
  ctx.fillRect(0,0,width,height);
  ctx.globalAlpha = style.alphaText/100;
  const gradient = ctx.createLinearGradient(0,0,0,height);
  gradient.addColorStop(0,style.ink);
  gradient.addColorStop(1,style.secondInk);
  ctx.fillStyle = style.gradientText ? gradient : style.ink;
  ctx.textBaseline = 'middle';
  lines.forEach((line,i)=>ctx.fillText(line,size*.25,size*(.75+i*1.25)));
  return style;
}
function editLetter(item) {
  editingLetter = item;
  $('#putText').textContent = item ? '更新文字' : '添加文字';
  $('#letterOptions').parentElement.open = Boolean(item);
  drawLetter(item?.letter || {caption:''});
}
function imageOpacity(item) {
  const value = Number(item?.opacity ?? 100);
  return item?.letter || item?.browser || !Number.isFinite(value) ? 100 : Math.max(0, Math.min(100, value));
}

function imageOpacityControl(item, name, thumbnail) {
  const label = document.createElement('label');
  label.className = 'image-opacity';
  label.innerHTML = '<span>不透明度</span><input type="range" min="0" max="100" step="1"><output></output>';
  const slider = label.querySelector('input');
  slider.setAttribute('aria-label', name + '不透明度');
  slider.value = imageOpacity(item);
  const paint = () => {
    label.lastChild.value = slider.value + '%';
    if (thumbnail) thumbnail.style.opacity = slider.value / 100;
  };
  slider.oninput = () => {
    item.opacity = slider.valueAsNumber;
    paint();
    if (overlayLayoutState.scene === sceneDraft) {
      const slides = item === sceneDraft.slideshow;
      const activeGroup = (overlayLayoutState.kind === 'slideshow') === slides;
      const index = slides ? 0 : sceneDraft.watermarks.indexOf(item);
      const image = activeGroup
        ? document.querySelector('#overlayLayoutLayers [data-index="' + index + '"] img')
        : document.querySelector('#otherLayers')?.children[index];
      if (image) image.style.opacity = item.opacity / 100;
    }
  };
  paint();
  return label;
}

function renderSceneSlides() {
  if (letterOwner !== sceneDraft) {
    letterOwner = sceneDraft;
    editLetter(null);
    $('#slideFiles').value = '';
  }
  const slides = sceneDraft.slideshow ||= {images:[], intervalMs:2000,transitionMs:0};
  const count = sceneDraft.watermarks.filter(x=>x.letter).length;
  $('#layerCount').textContent = '图片 ' + sceneDraft.watermarks.filter(x=>!x.letter&&!x.browser).length + '　幻灯片 ' + slides.images.length + '　文字 ' + count;
  $('#slideDelay').value = slides.intervalMs;
  $('#slideOpacity').replaceChildren(imageOpacityControl(slides, '图片幻灯片'));
  $('#placeSlides').disabled = !slides.images.length;
  $('#slideRows').replaceChildren(...slides.images.map((item,i)=>{
    const row = document.createElement('div');
    row.className='overlay-item';
    row.innerHTML='<img class="overlay-thumb" alt=""><span></span><div class="overlay-item-actions"></div>';
    row.firstChild.src=item.url;
    row.children[1].textContent=(i+1)+' · '+item.name;
    for(const [label,delta] of [['上移',-1],['下移',1],['移除',0]]) {
      const button=document.createElement('button');
      button.type='button';
      button.title=label;
      button.setAttribute('aria-label',label);
      button.className=delta?'icon-button':'icon-button danger';
      const path=delta===1?'M6 9l6 6 6-6':delta===-1?'M6 15l6-6 6 6':'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7';
      button.innerHTML='<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+path+'"/></svg>';
      button.disabled=!slides.images[i+delta];
      button.onclick=()=>{
        slides.images.splice(i,1);
        if(delta) slides.images.splice(i+delta,0,item);
        renderSceneSlides();
      };
      row.lastChild.append(button);
    }
    return row;
  }));
}
function renderSceneWatermarks() {
  renderSceneSlides();
  const watermarks = sceneDraft.watermarks || [];
  $('#previewSceneWatermarkBtn').disabled = !watermarks.length || studioActionPending;
  $('#sceneWatermarkList').innerHTML = watermarks.map((item, index) => `<div class="overlay-item">
    <img class="overlay-thumb" src="${escapeHtml(item.url || '')}" alt="">
    <div><strong>${escapeHtml(item.name || item.id || '未命名水印')}</strong><small>图层 ${index + 1}${item.layout ? ' · 已调节' : ''}</small></div>
    <div class="overlay-item-actions">
      <button class="icon-button" type="button" data-action="move-scene-watermark" data-index="${index}" data-direction="-1" title="上移" aria-label="上移水印 ${index + 1}" ${index === 0 ? 'disabled' : ''}><i data-lucide="chevron-up" aria-hidden="true"></i></button>
      <button class="icon-button" type="button" data-action="move-scene-watermark" data-index="${index}" data-direction="1" title="下移" aria-label="下移水印 ${index + 1}" ${index === watermarks.length - 1 ? 'disabled' : ''}><i data-lucide="chevron-down" aria-hidden="true"></i></button>
      <button class="danger icon-button" type="button" data-action="remove-scene-watermark" data-index="${index}" title="移除" aria-label="移除水印 ${index + 1}"><i data-lucide="trash-2" aria-hidden="true"></i></button>
    </div>
  </div>`).join('');
  $('#sceneWatermarkStatus').classList.remove('error');
  const imageCount = watermarks.filter(x=>!x.letter && !x.browser).length;
  $('#sceneWatermarkStatus').textContent = imageCount
    ? `已添加 ${imageCount} 张，越靠后的水印层级越高。`
    : '当前场景不叠加独立水印。';
  bindRendererActions($('#sceneWatermarkList'));
  document.querySelectorAll('#sceneWatermarkList .overlay-item-actions').forEach((actions,i)=>{
    const item=watermarks[i];
    const row = actions.closest('.overlay-item');
    if (item.browser) { row.hidden = true; return; }
    if (!item.letter) {
      row.children[1].append(imageOpacityControl(item, item.name || '图片 ' + (i + 1), row.firstElementChild));
      return;
    }
    row.hidden=true;
    const button=document.createElement('button');
    button.type='button';
    button.textContent='编辑文字';
    button.onclick=()=>editContent(1,item);
    actions.prepend(button);
  });
  refreshIcons();
}

function sceneLocked(sceneId = selectedSceneId) {
  return Boolean(sceneId && state.pipelines?.some(p =>
    pipelineStatusIsActive(pipelineRuntimeStatus(p)) &&
    programSceneId(state.programs?.[p.id], p) === sceneId));
}

function syncSceneRailLocks() {
  for (const button of document.querySelectorAll('#sceneRail [data-action="select-scene"]')) {
    button.closest('.scene-rail-item')?.classList.toggle('is-readonly', sceneLocked(button.dataset.id) && !Object.values(state.programs||{}).some(p=>p?.sceneId===button.dataset.id && p.liveLayers));
  }
}

function syncSceneLock() {
  const form = $('#sceneForm');
  if (!form) return;
  const locked = sceneLocked();
  const canAppend = locked && findScene(selectedSceneId)?.sourceType === 'playlist' && sceneDraft?.sourceType === 'playlist';
  form.toggleAttribute('data-scene-locked',locked);
  for(const item of form.querySelectorAll('[data-locked-sibling]')){
    item.inert=false;
    item.removeAttribute('data-locked-sibling');
  }
  const editable=locked && Object.values(state.programs||{}).some(p=>p?.sceneId===selectedSceneId && p.liveLayers);
  form.toggleAttribute('data-live-layers',editable);
  form.inert = locked && !canAppend && !editable;
  const addVideo = $('#openMediaPickerBtn');
  addVideo.classList.toggle('primary',canAppend);
  if(canAppend || editable){
    const allowed=[canAppend && addVideo, editable && $('#launchLayers')].filter(Boolean);
    function lockChildren(parent){
      for(const child of parent.children){
        if(allowed.includes(child))continue;
        if(allowed.some(el=>child.contains(el))) lockChildren(child);
        else if(!child.inert){child.inert=true;child.setAttribute('data-locked-sibling','');}
      }
    }
    lockChildren(form);
  }
  document.getElementById('advancedSceneTools')?.remove();
  $('#resetSceneBtn').hidden = locked;
  if (locked) {
    const tools = document.createElement('div');
    tools.id = 'advancedSceneTools';
    tools.innerHTML = '<button type="button" disabled>仅查看</button><button type="button" class="primary">高级修改</button>';
    const id = selectedSceneId;
    if(editable){
      tools.firstElementChild.disabled=false;
      tools.firstElementChild.textContent='编辑场景叠加';
      tools.firstElementChild.onclick=()=>$('#launchLayers').click();
    }
    tools.lastElementChild.onclick = () => openSceneAudio(id);
    form.after(tools);
    $('#saveSceneBtn').hidden = true;
  } else $('#saveSceneBtn').hidden = false;
  document.querySelector('#liveBrowserTools')?.remove();
  if (form.parentElement.classList.contains('scene-editor-column') &&
      !locked) {
    form.parentElement.replaceWith(form);
  }
  if (locked && !form.parentElement.classList.contains('scene-editor-column')) {
    const column = document.createElement('div');
    column.className = 'scene-editor-column';
    column.style.minWidth = '0';
    form.before(column);
    column.append(form, $('#advancedSceneTools'));
  }
  if(locked && sceneDraft?.watermarks?.some(x=>x.browser)){
    const tools=document.createElement('div');tools.id='liveBrowserTools';form.parentElement.insertBefore(tools,form);
    // Keep the live controls outside the inert form, inside the same grid cell.
    if (!form.parentElement.classList.contains('scene-editor-column')) {
      const column=document.createElement('div');
      column.className='scene-editor-column';
      column.style.minWidth='0';
      form.before(column);
      column.append(tools,form);
    }
    tools.style.cssText='padding:12px 18px;display:flex;flex-wrap:wrap;gap:8px';
    browserRows(tools,sceneDraft,true);
  }
  syncSceneRailLocks();
  if (locked) {
    $('#sceneFormTitle').textContent = (editable?'使用中 · 可修改叠加 · ':canAppend?'使用中 · 可添加视频 · ':'使用中 · 仅查看 · ') + sceneDraft.name;
    $('#deleteSceneBtn').hidden = true;
    $('#saveSceneBtn').disabled = true;
    $('#saveSceneBtn').textContent = '仅查看';
  }
}

function renderSceneWorkspace() {
  const scenes = state.scenes || [];
  if (selectedSceneId && !findScene(selectedSceneId)) selectedSceneId = '';
  if (!sceneDraft) {
    if (scenes.length) {
      selectedSceneId = scenes[0].id;
      sceneDraft = cloneSceneDraft(scenes[0]);
    } else {
      sceneDraft = emptySceneDraft();
    }
  }
  const form = $('#sceneForm');
  const card = sceneDraft.capture;
  const roomPicker = $('#sceneRoom');
  roomPicker.replaceChildren(new Option('请选择本地直播间', ''));
  for (const room of state.rooms || []) {
    const option = new Option(room.name + (room.enabled === false ? '（已停用）' : ''), room.id);
    option.disabled = room.enabled === false;
    roomPicker.add(option);
  }
  setControlValue(form, 'roomId', sceneDraft.roomId, '直播间不存在');
  $('#sceneMute').checked = sceneDraft.mute === true;
  $('#sceneLoop').checked = sceneDraft.loop;
  renderDecklinkFormatOptions([]);
  const controls = {
    captureBackend: card.backend || 'v4l2', videoDevice: card.videoDevice || '',
    audioDevice: card.audioDevice || 'disabled', captureResolution: card.resolution || '1920x1080',
    captureFps: card.fps || '59.94', decklinkDevice: card.device || '',
    decklinkFormatCode: card.formatCode || 'auto', decklinkRawFormat: card.rawFormat || 'uyvy422',
    decklinkAudioChannels: card.audioChannels || 2,
  };
  for (const [name, value] of Object.entries(controls)) {
    setControlValue(form, name, value);
    form.elements[name]._customSelect?.sync();
  }
  renderSceneRail();
  $('#sceneFormTitle').textContent = selectedSceneId ? `编辑场景 · ${sceneDraft.name || ''}` : '新建场景';
  $('#sceneName').value = sceneDraft.name || '';
  $('#sceneStreamUrl').value = sceneDraft.stream && sceneDraft.stream.url || '';
  $('#deleteSceneBtn').hidden = !selectedSceneId;
  $('#saveSceneBtn').textContent = studioActionPending ? '正在保存…' : selectedSceneId ? '保存修改' : '保存场景';
  $('#saveSceneBtn').disabled = studioActionPending;
  renderSceneSourceType();
  renderScenePlaylist();
  renderSceneWatermarks();
  syncSceneLock();
}

function formatMediaBytes(value) {
  const bytes = Number(value) || 0;
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

function formatMediaDuration(value) {
  const seconds = Math.max(0, Math.round(Number(value) || 0));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainder = seconds % 60;
  return hours
    ? `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
    : `${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`;
}

function renderMediaLibrary() {
  const assets = state.mediaAssets || [];
  if (selectedMediaPreviewId && !findMediaAsset(selectedMediaPreviewId)) selectedMediaPreviewId = '';
  $('#mediaLibrary').innerHTML = assets.map(asset => `<article class="media-item ${asset.id === selectedMediaPreviewId ? 'active' : ''}">
    <button class="media-item-main" type="button" data-action="preview-media" data-id="${escapeHtml(asset.id)}">
      <span class="media-file-mark" aria-hidden="true"><i data-lucide="play" aria-hidden="true"></i></span>
      <span><strong title="${escapeHtml(asset.name)}">${escapeHtml(asset.name)}</strong><small>${escapeHtml(formatMediaDuration(asset.durationSec))} · ${escapeHtml(asset.width || 0)}×${escapeHtml(asset.height || 0)} · ${escapeHtml(formatMediaBytes(asset.sizeBytes))}</small></span>
    </button>
    <button class="danger" type="button" data-action="delete-media" data-id="${escapeHtml(asset.id)}">删除</button>
  </article>`).join('') || '<p class="studio-empty">还没有视频素材，请先上传。</p>';
  bindRendererActions($('#mediaLibrary'));
  refreshIcons();
  renderMediaPreview();
}

function renderMediaPreview() {
  const asset = findMediaAsset(selectedMediaPreviewId);
  const video = $('#mediaPreview');
  if (!asset) {
    video.pause();
    video.removeAttribute('src');
    video.dataset.assetId = '';
    video.hidden = true;
    $('#mediaPreviewEmpty').hidden = false;
    $('#mediaPreviewMeta').textContent = '';
    return;
  }
  if (video.dataset.assetId !== asset.id) {
    video.src = asset.url;
    video.dataset.assetId = asset.id;
    video.load();
  }
  video.hidden = false;
  $('#mediaPreviewEmpty').hidden = true;
  $('#mediaPreviewMeta').textContent = `${asset.name} · ${formatMediaDuration(asset.durationSec)} · ${asset.videoCodec || '未知编码'}`;
}

function recordingStatusLabel(status) {
  return ({ recording: '录制中', finalizing: '正在保存', completed: '已完成', failed: '失败' })[status] || status || '未知';
}

function renderRecordingCapacity() {
  const panel = $('#recordingCapacity');
  const data = recordingCapacityState.data;
  const bitrate = Number(data && data.bitrateKbps);
  const hourlyBytes = Number(data && data.requiredBytesPerHour);
  const availableBytes = data && data.availableBytes !== null ? Number(data.availableBytes) : null;
  const availableHours = data && data.availableHours !== null ? Number(data.availableHours) : null;
  $('#recordingBitrateValue').textContent = Number.isFinite(bitrate) && bitrate > 0
    ? `${Math.round(bitrate)} Kbps${data.bitrateSource === 'measured' ? ' · 实测' : ' · 按配置估算'}`
    : '--';
  $('#recordingHourlyStorage').textContent = Number.isFinite(hourlyBytes) && hourlyBytes > 0
    ? formatMediaBytes(hourlyBytes)
    : '--';
  $('#recordingAvailableStorage').textContent = availableBytes !== null && Number.isFinite(availableBytes) && availableBytes >= 0
    ? formatMediaBytes(availableBytes)
    : '--';
  $('#recordingAvailableHours').textContent = availableHours !== null && Number.isFinite(availableHours) && availableHours >= 0
    ? `${availableHours.toFixed(1)} 小时`
    : '--';
  const warning = Boolean(recordingCapacityState.error || data && !data.sufficient);
  panel.classList.toggle('warning', warning);
  if (recordingCapacityState.loading) {
    $('#recordingCapacityMessage').textContent = '正在读取录制盘容量…';
  } else if (recordingCapacityState.error) {
    $('#recordingCapacityMessage').textContent = recordingCapacityState.error;
  } else if (!data) {
    $('#recordingCapacityMessage').textContent = '请选择运行中的分发任务。';
  } else if (data.availableBytes === null || data.availableHours === null) {
    $('#recordingCapacityMessage').textContent = '无法读取录制盘的可用空间。';
  } else if (data.sufficient) {
    $('#recordingCapacityMessage').textContent = '当前磁盘空间足够录制至少 1 小时。';
  } else {
    $('#recordingCapacityMessage').textContent = '当前磁盘空间不足以录制 1 小时。';
  }
}

async function loadRecordingCapacity(pipelineId) {
  const selectedPipelineId = String(pipelineId || '');
  const requestId = ++recordingCapacityRequestId;
  recordingCapacityState = {
    pipelineId: selectedPipelineId,
    data: null,
    loading: Boolean(selectedPipelineId),
    error: '',
  };
  renderRecordingCapacity();
  if (!selectedPipelineId) return;
  try {
    const data = await api(`/api/recordings/capacity?pipelineId=${encodeURIComponent(selectedPipelineId)}`);
    if (requestId !== recordingCapacityRequestId) return;
    recordingCapacityState = { pipelineId: selectedPipelineId, data, loading: false, error: '' };
  } catch (error) {
    if (requestId !== recordingCapacityRequestId) return;
    recordingCapacityState = {
      pipelineId: selectedPipelineId,
      data: null,
      loading: false,
      error: error.message || '无法读取录制盘容量。',
    };
  }
  renderRecordingCapacity();
}

function renderRecordingWorkspace() {
  const running = runningStudioPipelines(state.pipelines || [], state.monitor || {});
  const select = $('#recordingPipeline');
  const current = select.value;
  select.innerHTML = running.map(pipeline => `<option value="${escapeHtml(pipeline.id)}">${escapeHtml(pipeline.name)}</option>`).join('')
    || '<option value="">没有运行中的共享转推任务</option>';
  if (running.some(pipeline => pipeline.id === current)) select.value = current;
  $('#startRecordingBtn').disabled = studioActionPending || !running.length;
  if (recordingCapacityState.pipelineId !== select.value) loadRecordingCapacity(select.value);
  else renderRecordingCapacity();

  const jobs = state.recordingJobs || [];
  $('#recordingJobs').innerHTML = jobs.map(job => {
    const active = job.status === 'recording';
    const removable = ['completed', 'failed'].includes(job.status);
    const startedAt = job.startedAt ? new Date(job.startedAt).toLocaleString('zh-CN', { hour12: false }) : '-';
    return `<article class="recording-job">
      <div><span class="recording-dot ${active ? 'active' : ''}" aria-hidden="true"></span><strong>${escapeHtml(job.name || '未命名录制')}</strong><small>${escapeHtml(job.pipelineName || job.pipelineId || '')} · ${escapeHtml(startedAt)}</small></div>
      <span class="badge ${escapeHtml(job.status || '')}">${escapeHtml(recordingStatusLabel(job.status))}</span>
      ${job.error ? `<p class="error">${escapeHtml(job.error)}</p>` : ''}
      ${active ? `<div class="recording-job-actions">
        <button type="button" data-action="stop-recording" data-id="${escapeHtml(job.id)}">停止并保存</button>
        <button class="primary" type="button" data-action="replay-recording" data-id="${escapeHtml(job.id)}">停止并重播</button>
      </div>` : removable ? `<div class="recording-job-actions">
        <button class="danger" type="button" data-action="delete-recording" data-id="${escapeHtml(job.id)}">删除</button>
      </div>` : ''}
    </article>`;
  }).join('') || '<p class="studio-empty">还没有录制任务。</p>';
  bindRendererActions($('#recordingJobs'));
  refreshIcons();
}

function renderStudioWorkspace() {
  if (!state) return;
  renderStudioTabs();
  renderSceneWorkspace();
  renderMediaLibrary();
  renderRecordingWorkspace();
}

function syncSceneDraft() {
  const form = $('#sceneForm');
  sceneDraft.name = $('#sceneName').value;
  sceneDraft.stream = { url: $('#sceneStreamUrl').value };
  sceneDraft.roomId = form.elements.roomId.value;
  sceneDraft.mute = $('#sceneMute').checked;
  sceneDraft.loop = $('#sceneLoop').checked;
  if (sceneDraft.sourceType === 'capture') {
    sceneDraft.capture = capturePayloadFromValues(new FormData(form));
    if (sceneDraft.capture.backend === 'v4l2') sceneDraft.capture.videoDevice = form.elements.videoDevice.value;
  }
}

function scenePayloadFromEditor() {
  syncSceneDraft();
  return {
    ...sceneDraft, name: sceneDraft.name.trim(),
    stream: { url: sceneDraft.stream.url.trim() },
  };
}

function sceneInputError(scene, { preview = false } = {}) {
  if(scene.sourceType==='image')return scene.image?.id?'':'请先选择图片';
  const input = sceneInput(scene);
  if (input.type === 'file' && !scene.playlist.length) return '请至少添加一个视频素材';
  if (input.type === 'url' && !/^(?:rtmps?|srt|https?):\/\//i.test(input.url)) {
    return '请输入有效的 RTMP、RTMPS、SRT、HTTP 或 HTTPS 流地址';
  }
  const ownerId = sceneOwnerId();
  const validateUsage = preview || ownerId;
  return validatePipelineInput(pipelineInputValues({ input }), validateUsage ? state : { ...state, pipelines: [] }, ownerId);
}

async function saveScene() {
  if (sceneLocked()) return uiAlert('场景正在使用，仅可查看');
  if (studioActionPending) return;
  const payload = scenePayloadFromEditor();
  if (!payload.name) return uiAlert('请输入场景名称');
  const error = sceneInputError(payload);
  if (error) return uiAlert(error);
  studioActionPending = true;
  renderSceneWorkspace();
  try {
    const saved = await api(selectedSceneId ? `/api/scenes/${encodeURIComponent(selectedSceneId)}` : '/api/scenes', {
      method: selectedSceneId ? 'PUT' : 'POST',
      body: JSON.stringify(payload),
    });
    selectedSceneId = saved.id;
    sceneDraft = cloneSceneDraft(saved);
    await loadState();
    $('#sceneFormStatus').textContent = '场景已保存';
    $('#sceneFormStatus').classList.remove('error');
    showToast('场景已保存');
  } catch (error) {
    $('#sceneFormStatus').textContent = error.message;
    $('#sceneFormStatus').classList.add('error');
  } finally {
    studioActionPending = false;
    renderStudioWorkspace();
  }
}

async function deleteScene(id) {
  const scene = findScene(id);
  if (!scene || !await uiConfirm(`确认删除场景“${scene.name}”？`)) return;
  try {
    await api(`/api/scenes/${encodeURIComponent(id)}`, { method: 'DELETE' });
  } catch (error) {
    return uiAlert(error.message);
  }
  if (selectedSceneId === id) {
    selectedSceneId = '';
    sceneDraft = null;
  }
  await loadState();
  showToast('场景已删除');
}

let mediaPickerTarget=null;
let appendingLiveMedia=false;
function openMediaPicker() {
  if(appendingLiveMedia)return;
  const locked=sceneLocked();
  const live=locked && Object.values(state.programs || {}).find(p=>p?.sceneId===selectedSceneId);
  if(locked && (!live?.pipelineId || !live.switchedAt || findScene(selectedSceneId)?.sourceType!=='playlist')){
    return showToast('播出状态已变化，请刷新后重试');
  }
  mediaPickerTarget={sceneId:selectedSceneId,live:live && {pipelineId:live.pipelineId,switchedAt:live.switchedAt}};
  $('#mediaPickerDialog h2 + p').textContent=locked
    ? '视频将追加到列表末尾。确认后，当前分发任务会从第一条视频重新播放。'
    : '选中的视频会追加到当前列表末尾。';
  $('#confirmMediaSelectionBtn').textContent=locked?'添加并从头播放':'添加所选视频';
  const assets = state.mediaAssets || [];
  $('#mediaPickerList').innerHTML = assets.map(asset => `<label class="media-picker-item">
    <input type="checkbox" value="${escapeHtml(asset.id)}">
    <span><strong>${escapeHtml(asset.name)}</strong><small>${escapeHtml(formatMediaDuration(asset.durationSec))} · ${escapeHtml(formatMediaBytes(asset.sizeBytes))}</small></span>
  </label>`).join('') || '<p class="studio-empty">素材库为空，请先到“视频素材”上传视频。</p>';
  $('#confirmMediaSelectionBtn').disabled = !assets.length;
  const dialog = $('#mediaPickerDialog');
  if (!dialog.open) dialog.showModal();
}

async function confirmMediaSelection() {
  if(appendingLiveMedia || !mediaPickerTarget)return;
  const selected = $$('#mediaPickerList input[type="checkbox"]:checked').map(input => input.value);
  if (!selected.length) return uiAlert('请至少选择一个视频');
  const {sceneId,live}=mediaPickerTarget;
  const dialog=$('#mediaPickerDialog');
  if(sceneId!==selectedSceneId || Boolean(live)!==sceneLocked() || sceneDraft?.sourceType!=='playlist'){
    dialog.close();
    return uiAlert('场景状态已变化，请重新选择视频');
  }
  if(live){
    const confirm=$('#confirmMediaSelectionBtn');
    appendingLiveMedia=true;
    confirm.disabled=true;
    confirm.textContent='正在更新播放列表…';
    $('#closeMediaPickerBtn').disabled=$('#cancelMediaSelectionBtn').disabled=true;
    $('#mediaPickerList').inert=true;
    dialog.oncancel=e=>e.preventDefault();
    try{
      const result=await api('/api/scenes/'+encodeURIComponent(sceneId)+'/append-live-media',{
        method:'POST',body:JSON.stringify({...live,mediaIds:selected})
      });
      const scene=findScene(sceneId);
      if(scene)scene.playlist=result.playlist.slice();
      if(selectedSceneId===sceneId && sceneDraft){
        sceneDraft.playlist=result.playlist.slice();
        renderScenePlaylist();
      }
      if(state.programs?.[live.pipelineId]?.switchedAt===live.switchedAt)state.programs[live.pipelineId]=result.program;
      dialog.close();
      showToast('已添加 '+selected.length+' 条视频，正在从列表开头播放');
      await loadState().catch(()=>showToast('视频已添加，请刷新页面查看最新状态'));
    }catch(error){
      dialog.close();
      await uiAlert(error.message);
    }finally{
      appendingLiveMedia=false;
      dialog.oncancel=null;
      $('#mediaPickerList').inert=false;
      $('#closeMediaPickerBtn').disabled=$('#cancelMediaSelectionBtn').disabled=confirm.disabled=false;
      confirm.textContent='添加并从头播放';
    }
    return;
  }
  for (const mediaId of selected) sceneDraft.playlist = appendSceneMedia(sceneDraft.playlist, mediaId);
  $('#mediaPickerDialog').close();
  renderScenePlaylist();
}

function uploadMediaFileWithProgress(file, onProgress) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    const cancel = () => {
      if (request.readyState !== XMLHttpRequest.DONE) request.abort();
    };
    const cleanup = () => {
      if (mediaUploadCancel === cancel) mediaUploadCancel = null;
    };
    request.open('POST', `/api/media-assets?name=${encodeURIComponent(file.name)}`);
    mediaUploadCancel = cancel;
    request.setRequestHeader('content-type', file.type || 'application/octet-stream');
    request.upload.addEventListener('progress', event => {
      if (event.lengthComputable) onProgress(Math.min(100, event.loaded / event.total * 100));
    });
    request.addEventListener('load', () => {
      let payload = {};
      try { payload = JSON.parse(request.responseText || '{}'); } catch {}
      cleanup();
      if (request.status >= 200 && request.status < 300) resolve(payload);
      else reject(new Error(payload.error || `HTTP ${request.status}`));
    });
    request.addEventListener('error', () => {
      cleanup();
      reject(new Error('网络连接中断，上传未完成'));
    });
    request.addEventListener('abort', () => {
      cleanup();
      const error = new Error('上传已取消');
      error.code = 'UPLOAD_CANCELLED';
      reject(error);
    });
    request.send(file);
  });
}

function renderMediaUploadSelection() {
  const input = $('#mediaUploadInput');
  const label = $('#mediaUploadSelection');
  if (!input || !label) return;
  const files = Array.from(input.files || []);
  const names = files.map(file => file.name);
  label.textContent = names.length === 0
    ? '选择视频文件'
    : names.length === 1
      ? names[0]
      : `已选择 ${names.length} 个视频`;
  label.title = names.join('\n');
}

function updateMediaUploadProgress(fileIndex, fileCount, percent, fileName) {
  const progress = $('#mediaUploadProgress');
  progress.hidden = false;
  const overall = Math.round(((fileIndex + percent / 100) / fileCount) * 100);
  $('#mediaUploadProgressLabel').textContent = `${fileIndex + 1}/${fileCount} · ${fileName}`;
  $('#mediaUploadProgressValue').textContent = `${overall}%`;
  $('#mediaUploadProgressBar').value = overall;
}

async function uploadMediaFiles() {
  if (studioActionPending) return;
  const input = $('#mediaUploadInput');
  const files = Array.from(input.files || []);
  if (!files.length) return uiAlert('请先选择视频文件');
  studioActionPending = true;
  mediaUploadCancelRequested = false;
  $('#uploadMediaBtn').disabled = true;
  $('#cancelMediaUploadBtn').hidden = false;
  $('#mediaUploadProgress').hidden = false;
  $('#mediaUploadProgressBar').value = 0;
  $('#mediaUploadProgressLabel').textContent = `准备上传 ${files.length} 个视频`;
  $('#mediaUploadProgressValue').textContent = '0%';
  $('#mediaUploadStatus').classList.remove('error');
  try {
    let lastAsset = null;
    for (let index = 0; index < files.length; index += 1) {
      if (mediaUploadCancelRequested) throw Object.assign(new Error('上传已取消'), { code: 'UPLOAD_CANCELLED' });
      const file = files[index];
      $('#mediaUploadStatus').textContent = `正在上传 ${index + 1}/${files.length}：${file.name}`;
      lastAsset = await uploadMediaFileWithProgress(file, percent => {
        updateMediaUploadProgress(index, files.length, percent, file.name);
      });
      updateMediaUploadProgress(index, files.length, 100, file.name);
    }
    input.value = '';
    renderMediaUploadSelection();
    selectedMediaPreviewId = lastAsset && lastAsset.id || '';
    await loadState();
    $('#mediaUploadStatus').textContent = `已上传 ${files.length} 个视频`;
    showToast('视频素材已上传');
  } catch (error) {
    const cancelled = error && error.code === 'UPLOAD_CANCELLED';
    $('#mediaUploadStatus').textContent = cancelled ? '已取消上传' : error.message;
    $('#mediaUploadStatus').classList.toggle('error', !cancelled);
    $('#mediaUploadProgressLabel').textContent = cancelled ? '上传已取消' : '上传失败';
  } finally {
    studioActionPending = false;
    mediaUploadCancel = null;
    mediaUploadCancelRequested = false;
    $('#uploadMediaBtn').disabled = false;
    $('#cancelMediaUploadBtn').hidden = true;
  }
}

function cancelMediaUpload() {
  if (!studioActionPending) return;
  mediaUploadCancelRequested = true;
  if (mediaUploadCancel) mediaUploadCancel();
}

async function deleteMediaAsset(id) {
  const asset = findMediaAsset(id);
  if (!asset || !await uiConfirm(`确认删除视频素材“${asset.name}”？`)) return;
  try {
    await api(`/api/media-assets/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (selectedMediaPreviewId === id) selectedMediaPreviewId = '';
    await loadState();
    showToast('视频素材已删除');
  } catch (error) {
    uiAlert(error.message);
  }
}

async function uploadSceneWatermarks() {
  const draft = sceneDraft;
  const files = Array.from($('#sceneWatermarkFile').files || []);
  if (!files.length) return uiAlert('请先选择水印图片');
  if (sceneDraft.watermarks.length + files.length > MAX_OVERLAY_IMAGES) return uiAlert(`场景最多添加 ${MAX_OVERLAY_IMAGES} 张水印`);
  if (files.some(file => !['image/png', 'image/jpeg', 'image/webp'].includes(file.type))) return uiAlert('水印仅支持 PNG、JPEG 或 WebP');
  if (files.some(file => file.size > 10 * 1024 * 1024)) return uiAlert('每张水印不能超过 10 MiB');
  $('#uploadSceneWatermarkBtn').disabled = true;
  try {
    const images = [];
    for (const file of files) {
      const data = await readFileAsDataUrl(file);
      if (draft !== sceneDraft) return;
      const uploaded = await api('/api/watermarks', {
        method: 'POST', body: JSON.stringify({ name: file.name, mimeType: file.type, data }),
      });
      if (draft !== sceneDraft) return;
      images.push(uploaded);
    }
    draft.watermarks.push(...images);
    $('#sceneWatermarkFile').value = '';
    renderSceneWatermarks();
    showToast('场景水印已添加');
  } catch (error) {
    if (draft !== sceneDraft) return;
    $('#sceneWatermarkStatus').textContent = error.message;
    $('#sceneWatermarkStatus').classList.add('error');
  } finally {
    $('#uploadSceneWatermarkBtn').disabled = false;
  }
}

async function startStudioRecording(form) {
  if (studioActionPending) return;
  const fd = new FormData(form);
  const pipelineId = String(fd.get('pipelineId') || '');
  const name = String(fd.get('name') || '').trim();
  if (!pipelineId) return uiAlert('请选择运行中的共享转推任务');
  if (!name) return uiAlert('请输入录制名称');
  studioActionPending = true;
  renderRecordingWorkspace();
  try {
    await api('/api/recordings', { method: 'POST', body: JSON.stringify({ pipelineId, name }) });
    form.elements.name.value = '';
    await loadState();
    loadRecordingCapacity(pipelineId);
    showToast('已开始录制 Program 画面');
  } catch (error) {
    $('#recordingStatus').textContent = error.message;
  } finally {
    studioActionPending = false;
    renderRecordingWorkspace();
  }
}

async function stopStudioRecording(id, replay) {
  const message = replay ? '确认停止录制并立即从头重播？' : '确认停止录制并保存为视频素材？';
  if (studioActionPending || !await uiConfirm(message)) return;
  studioActionPending = true;
  renderRecordingWorkspace();
  try {
    await api(`/api/recordings/${encodeURIComponent(id)}/stop`, {
      method: 'POST', body: JSON.stringify({ replay: Boolean(replay) }),
    });
    await loadState();
    showToast(replay ? '录制已完成并从 00:00:00 开始重播' : '录制已保存到视频素材');
  } catch (error) {
    uiAlert(error.message);
  } finally {
    studioActionPending = false;
    renderRecordingWorkspace();
  }
}

async function deleteStudioRecording(id) {
  if (studioActionPending || !await uiConfirm('确认删除这条录制任务记录？已生成的视频素材会保留。')) return;
  studioActionPending = true;
  renderRecordingWorkspace();
  try {
    await api(`/api/recordings/${encodeURIComponent(id)}`, { method: 'DELETE' });
    await loadState();
    showToast('录制任务记录已删除');
  } catch (error) {
    uiAlert(error.message);
  } finally {
    studioActionPending = false;
    renderRecordingWorkspace();
  }
}

function switcherPipeline() {
  return (state && state.pipelines || []).find(pipeline => pipeline.id === studioSwitcherState.pipelineId);
}

function describeProgram(program, pipeline) {
  if (!program || program.kind === 'original') return {
    title: program?.sceneId ? program.label : '当前直播源',
    source: program?.sourceLabel || describePipelineInput(pipeline || {}),
  };
  if (program.kind === 'scene') return { title: program.label || '画面场景', source: program.sourceLabel || '场景输入源' };
  if (program.kind === 'recording') return { title: program.label || '录制重播', source: program.sourceLabel || '录制文件' };
  return { title: program.label || '视频素材', source: program.sourceLabel || '视频素材' };
}

function switcherScenes() {
  const scenes = state.scenes || [];
  if (switcherPipeline()?.input?.sceneId) return scenes;
  return [{ id: 'original', name: '原直播源', sourceType: 'original' }, ...scenes];
}

function switcherScene() {
  return switcherScenes().find(item => item.id === studioSwitcherState.sceneId);
}

function renderSwitcherSceneOptions() {
  const s = studioSwitcherState;
  const pipeline = switcherPipeline();
  const live = programSceneId(s.program, pipeline);
  const scenes = switcherScenes();
  const current = scenes.find(scene => scene.id === live);
  $('#programSceneLabel').textContent = current?.name || s.program?.label || '当前直播源';
  $('#programSourceLabel').textContent = s.program?.sourceLabel || describePipelineInput(pipeline || {});
  $('#switcherSceneCount').textContent = String(scenes.length);
  const buttons = scenes.map(scene => {
    const onAir = scene.id === live;
    const selected = scene.id === s.sceneId;
    const reason = s.unavailable[scene.id];
    const detail = onAir ? '正在播出' : reason || (selected ? '预监' :
      scene.id === 'original' ? describePipelineInput(pipeline) : sceneSourceLabel(scene));
    const status = onAir ? '播出' : reason ? (reason.startsWith('占用') ? '占用' : '不可用') : selected ? '预监' : '';
    const label = escapeHtml(scene.name + ' · ' + detail);
    return `<button type="button" data-switcher-id="${escapeHtml(scene.id)}" data-program="${onAir}" aria-pressed="${selected}"
      title="${label}" aria-label="${label}" ${onAir || reason || s.busy || !s.synced ? 'disabled' : ''}>
      <strong>${escapeHtml(scene.name)}${status === '占用'
        ? '<span style="display:block;font-size:12px;font-weight:400;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + escapeHtml(reason.replace(/^占用\s*·\s*/, '')) + '</span>'
        : ''}</strong><small>${status}</small></button>`;
  }).join('');
  if (buttons !== s.buttons) {
    s.buttons = buttons;
    const list = $('#switcherScenes');
    const focused = list.contains(document.activeElement) && document.activeElement.dataset.switcherId;
    list.innerHTML = buttons;
    if (focused) Array.from(list.children).find(item => item.dataset.switcherId === focused)?.focus({ preventScroll: true });
  }
  $('#switchSceneBtn').disabled = s.busy || !s.synced || !switcherScene() || live === s.sceneId || Boolean(s.unavailable[s.sceneId]);
}

async function refreshSwitcherState(s, preferred = '') {
  if (s !== studioSwitcherState || !$('#studioSwitcherDialog').open) return;
  clearTimeout(s.timer);
  const rev = ++s.revision;
  try {
    const snapshot = await api(`/api/pipelines/${encodeURIComponent(s.pipelineId)}/switcher`);
    if (s !== studioSwitcherState || rev !== s.revision) return;
    const previous = programSceneId(s.program, switcherPipeline());
    const live = programSceneId(snapshot.program, switcherPipeline());
    s.program = snapshot.program;
    if(previous!==live && s.synced) startProgramMonitor();
    s.unavailable = snapshot.unavailable;
    if (!s.synced) $('#studioSwitcherStatus').textContent = '';
    s.synced = true;
    const available = switcherScenes().filter(scene => scene.id !== live && !s.unavailable[scene.id]);
    const wanted = preferred || (previous !== live ? previous : s.sceneId);
    const id = available.find(scene => scene.id === wanted)?.id || available[0]?.id || '';
    if (id !== s.sceneId || preferred || !id) {
      void selectSwitcherScene(id);
    } else renderSwitcherSceneOptions();
  } catch (error) {
    if (s !== studioSwitcherState || rev !== s.revision) return;
    s.synced = false;
    $('#studioSwitcherStatus').textContent = error.message;
    renderSwitcherSceneOptions();
  } finally {
    if (s === studioSwitcherState && rev === s.revision) s.timer = setTimeout(() => refreshSwitcherState(s), 2000);
  }
}

let switchSlideTimer;
function renderSwitcherPreviewOverlays(scene) {
  clearInterval(switchSlideTimer);
  const images = (scene?.watermarks || []).map(item => {
    const image = document.createElement('img');
    image.alt = '';
    const position = () => {
      const layout = normalizeEditorLayout(item.layout, { width: image.naturalWidth, height: image.naturalHeight });
      image.style.left = `${layout.x / 1920 * 100}%`;
      image.style.top = `${layout.y / 1080 * 100}%`;
      image.style.width = `${layout.width / 1920 * 100}%`;
      image.style.height = 'auto';
    };
    image.style.opacity=imageOpacity(item)/100;
    image.style.clipPath=cropStyle(item.crop);
    image.onload = position;
    image.src = item.url || '';
    if (item.layout) position();
    return image;
  });
  const slides=scene?.slideshow;
  if (slides?.images?.length) {
    const img=document.createElement('img');
    const layout=slides.layout || {x:0,y:0,width:1920};
    img.style.cssText='left:'+layout.x/19.2+'%;top:'+layout.y/10.8+'%;width:'+layout.width/19.2+'%;height:auto';
    let i=0;
    img.style.opacity=imageOpacity(slides)/100;
    img.style.clipPath=cropStyle(slides.crop);
    img.src=slides.images[0].url;
    images.push(img);
    if(slides.images.length>1) switchSlideTimer=setInterval(()=>{
      i=(i+1)%slides.images.length;
      img.src=slides.images[i].url;
    },slides.intervalMs);
  }
  $('#switcherPreviewOverlays').replaceChildren(...images);
}

function resetSwitcherPreviewElements() {
  const video = $('#switcherPreviewVideo');
  video.pause();
  video.removeAttribute('src');
  video.dataset.assetId = '';
  video.hidden = true;
  const image = $('#switcherPreviewImage');
  image.removeAttribute('src');
  image.hidden = true;
  $('#switcherPreviewEmpty').hidden = false;
  $('#previewPlaybackBtn').hidden = true;
  $('#switcherPreviewProgress').textContent = '待命';
  studioSwitcherState.previewPlaying = false;
}

async function stopStudioPreviewSession(id) {
  if (!id) return;
  try {
    await api(`/api/previews/${encodeURIComponent(id)}/stop`, { method: 'POST', body: '{}' });
  } catch {
  }
}

async function releaseScenePreviewSession() {
  clearInterval(studioSwitcherState.videoTimer);
  studioSwitcherState.pvwFeed?.abort();
  const id = studioSwitcherState.previewSessionId;
  studioSwitcherState.previewSessionId = '';
  $('#switcherPreviewImage').removeAttribute('src');
  await stopStudioPreviewSession(id);
}

function updateSwitcherPlaybackUi() {
  const scene = switcherScene();
  if (scene?.sourceType !== 'playlist') return;
  const playlist = scene && scene.sourceType === 'playlist' ? scene.playlist || [] : [];
  const asset = findMediaAsset(playlist[studioSwitcherState.previewIndex]);
  $('#previewPlaybackBtn').textContent = studioSwitcherState.previewPlaying ? '暂停' : '播放';
  $('#switcherPreviewProgress').textContent = asset
    ? `${studioSwitcherState.previewIndex + 1}/${playlist.length} · ${asset.name}`
    : '等待视频素材';
}

function supervisePreview(video, s, asset) {
  clearInterval(s.videoTimer);
  s.manualPause = false;
  let position = video.currentTime, advanced = Date.now(), tried = false;
  const selection = s.selection;
  const timer = s.videoTimer = setInterval(() => {
    if (studioSwitcherState !== s || s.selection !== selection || video.dataset.assetId !== asset.id ||
        !$('#studioSwitcherDialog').open) return clearInterval(timer);
    if (s.manualPause || s.busy || video.ended || document.hidden) {
      advanced = Date.now();
      return;
    }
    if (video.currentTime !== position && !video.paused && !video.error) {
      position = video.currentTime;
      advanced = Date.now();
      tried = false;
      updateSwitcherPlaybackUi();
      return;
    }
    if (Date.now() - advanced < 6000) return;
    advanced = Date.now();
    $('#switcherPreviewProgress').textContent = '预监停滞，正在恢复…';
    if (tried || video.error) {
      const resume = video.currentTime || position;
      video.load();
      if (resume > 0) video.currentTime = resume;
    }
    tried = true;
    video.play().catch(() => {});
  }, 1500);
}

function decodeSwitcherFrame(image, signal) {
  return new Promise((resolve,reject)=>{
    const abort=()=>reject(new Error('预监帧超时'));
    if(signal.aborted)return abort();
    signal.addEventListener('abort',abort,{once:true});
    image.decode().then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort));
  });
}

async function playSwitcherVideoAt(index, { restart = false } = {}) {
  const scene = switcherScene();
  const playlist = scene && scene.sourceType === 'playlist' ? scene.playlist || [] : [];
  if (!playlist.length) {
    resetSwitcherPreviewElements();
    $('#switcherPreviewEmpty').textContent = '这个场景的播放列表为空。';
    return;
  }
  const normalizedIndex = Math.max(0, Math.min(Number(index) || 0, playlist.length - 1));
  const asset = findMediaAsset(playlist[normalizedIndex]);
  if (!asset) {
    resetSwitcherPreviewElements();
    $('#switcherPreviewEmpty').textContent = '播放列表中的视频素材已不存在。';
    return;
  }
  studioSwitcherState.previewIndex = normalizedIndex;
  const video = $('#switcherPreviewVideo');
  $('#switcherPreviewImage').hidden = true;
  $('#switcherPreviewEmpty').hidden = true;
  video.hidden = false;
  $('#previewPlaybackBtn').hidden = false;
  if (video.dataset.assetId !== asset.id) {
    video.src = asset.url;
    video.dataset.assetId = asset.id;
    video.load();
  }
  if (restart) {
    try { video.currentTime = 0; } catch {}
  }
  supervisePreview(video,studioSwitcherState,asset);
  try { await video.play(); } catch {}
  if (video.dataset.assetId !== asset.id) return;
  studioSwitcherState.previewPlaying = !video.paused;
  updateSwitcherPlaybackUi();
}

function watchMonitorImage(image, current, retry, status) {
  image.cancelMonitor?.();
  let timer;
  function cancel() {
    clearTimeout(timer);
    image.removeEventListener('load', ready);
    image.removeEventListener('error', failed);
  }
  function ready() {
    clearTimeout(timer);
    if (current() && status) status.hidden = true;
  }
  function failed() {
    cancel();
    if (!current()) return;
    if (status) {
      status.hidden = false;
      status.textContent = '画面连接中断，正在重连…';
    }
    timer = setTimeout(() => { if (current()) retry(); }, 2500);
  }
  image.cancelMonitor = cancel;
  image.addEventListener('load', ready);
  image.addEventListener('error', failed);
  timer = setTimeout(() => image.naturalWidth ? ready() : failed(), 10000);
}

async function selectSwitcherScene(sceneId) {
  const s = studioSwitcherState;
  const selection = ++s.selection;
  const released = releaseScenePreviewSession();
  s.sceneId = sceneId;
  s.previewIndex = 0;
  const scene = switcherScene();
  renderSwitcherSceneOptions();
  resetSwitcherPreviewElements();
  renderSwitcherPreviewOverlays(scene);
  $('#previewSceneLabel').textContent = scene?.name || '未选择场景';
  $('#switcherPreviewEmpty').textContent = scene ? '正在连接场景输入…' : '暂无可切换的场景';
  const current = () => s === studioSwitcherState && selection === s.selection && $('#studioSwitcherDialog').open;
  await released;
  if (!scene || !current()) return;
  if (scene.sourceType === 'playlist') return playSwitcherVideoAt(0, { restart: true });
  const original = scene.id === 'original';
  const request = original ? createPipelineInputPreviewRequest(switcherPipeline()) : { input: { type: 'scene', sceneId } };
  $('#switcherPreviewProgress').textContent = original ? describePipelineInput(switcherPipeline()) : sceneSourceLabel(scene);
  void switchFeed(s,'pvwFeed',request);
}

async function switchFeed(s,side,request){
  s[side]?.abort();
  const control=new AbortController();
  s[side]=control;
  const current=()=>!control.signal.aborted && studioSwitcherState===s && $('#studioSwitcherDialog').open;
  const img=$(side==='pgmFeed'?'#switcherProgramImage':'#switcherPreviewImage');
  const placeholder=$(side==='pgmFeed'?'#switcherProgramStatus':'#switcherPreviewEmpty');
  img.hidden=true;
  let failures=0;
  while(current()){
    let id,timeout;
    const attempt=new AbortController();
    const cancel=()=>attempt.abort();
    control.signal.addEventListener('abort',cancel,{once:true});
    const arm=ms=>{
      clearTimeout(timeout);
      timeout=setTimeout(cancel,ms);
    };
    try{
      const message=failures?'画面中断，正在重新连接…':'正在等待输入源首帧…';
      placeholder.hidden=false;
      placeholder.textContent=message;

      arm(14000);
      const preview=await api('/api/previews',{method:'POST',body:JSON.stringify({...request,format:'mjpeg',rawScene:true}),signal:attempt.signal});
      id=preview.id;
      if(!current())return;
      const response=await fetch('/api/previews/'+encodeURIComponent(id)+'/stream?format=mjpeg&epoch='+Date.now(),{signal:attempt.signal,cache:'no-store'});
      if(!response.ok||!response.body)throw Error('预览连接失败');
      const reader=response.body.getReader();
      let parts=[],bytes=0,last=-1,seen=false;
      while(current()){
        const {done,value}=await reader.read();
        if(done)throw Error('预览已结束');
        let start=0;
        for(let i=0;i<value.length;i++){
          const byte=value[i];
          if(last===255 && byte===216 && !parts.length){
            parts.push(new Uint8Array([255,216]));
            start=i+1;
          }
          if(last===255 && byte===217 && parts.length){
            parts.push(value.subarray(start,i+1));
            const url=URL.createObjectURL(new Blob(parts,{type:'image/jpeg'}));
            parts=[];bytes=0;
            try{
              const frame=new Image();
              frame.src=url;
              await decodeSwitcherFrame(frame,attempt.signal);
              if(!current())return;
              attempt.signal.throwIfAborted();
              img.src=url;
              await decodeSwitcherFrame(img,attempt.signal);
              if(!current())return;
              img.hidden=false;
              placeholder.hidden=true;
              
              seen=true;
              failures=0;
              arm(8000);
            }finally{URL.revokeObjectURL(url)}
            start=i+1;
          }
          last=byte;
        }
        if(parts.length)parts.push(value.subarray(start));
        bytes+=value.length-start;
        if(bytes>12*1024*1024)throw Error('画面数据异常');
      }
    }catch(error){
      if(!current())return;
      failures++;
      img.hidden=true;
      placeholder.hidden=false;
      placeholder.textContent='暂未收到画面，正在重连…';

    }finally{
      clearTimeout(timeout);
      control.signal.removeEventListener('abort',cancel);
      attempt.abort();
      if(id)await stopStudioPreviewSession(id);
    }
    if(current())await new Promise(resolve=>setTimeout(resolve,Math.min(5000,1000*failures)));
  }
}


function startProgramMonitor() {
  const s=studioSwitcherState;
  if(s.pipelineId) void switchFeed(s,'pgmFeed',createProgramPreviewRequest(s.pipelineId));
}

async function openStudioSwitcher(pipelineId) {
  const pipeline = (state.pipelines || []).find(item => item.id === pipelineId);
  const available = runningStudioPipelines(state.pipelines || [], state.monitor || {}).some(item => item.id === pipelineId);
  if (!pipeline || !available) return uiAlert('切换台只支持正在运行的共享转推任务');
  const cleanup = Promise.all([releaseStudioSwitcher(), releasePipelineCardMonitor(pipelineId)]);
  const s = studioSwitcherState;
  s.pipelineId = pipelineId;
  s.program = state.programs?.[pipelineId];
  $('#studioSwitcherTitle').textContent = `画面切换台 · ${pipeline.name}`;
  $('#studioSwitcherPipeline').textContent = '共享转推';
  $('#studioSwitcherStatus').textContent = '正在检查场景占用…';
  resetSwitcherPreviewElements();
  renderSwitcherPreviewOverlays(null);
  renderSwitcherSceneOptions();
  const dialog = $('#studioSwitcherDialog');
  if (!dialog.open) dialog.showModal();
  await Promise.all([
    refreshSwitcherState(s),
    cleanup.then(() => {
      if (dialog.open && s === studioSwitcherState && s.pipelineId === pipelineId) return startProgramMonitor();
    }),
  ]);
}

async function switchSceneToProgram() {
  const s = studioSwitcherState;
  const scene = switcherScene();
  if (!scene || s.busy || $('#switchSceneBtn').disabled) return;
  const previous = programSceneId(s.program, switcherPipeline());
  const request = scene.id === 'original' ? createRestoreProgramRequest(s.pipelineId)
    : createSceneSwitchRequest(s.pipelineId, scene.id);
  s.busy = true;
  ++s.revision;
  ++s.selection;
  clearTimeout(s.timer);
  $('#studioSwitcherStatus').textContent = '正在等待新信号就绪…';
  renderSwitcherSceneOptions();
  let preferred = scene.id;
  try {
    await releaseScenePreviewSession();
    if (s !== studioSwitcherState) return;
    const program = await api(request.path, request.options);
    if (s !== studioSwitcherState) return;
    s.program = program;
    (state.programs ||= {})[s.pipelineId] = program;
    if (sceneDraft && (Boolean($('#sceneForm')?.hasAttribute('data-scene-locked')) !== sceneLocked() || $('#sceneForm').hasAttribute('data-live-layers') !== (sceneLocked() && Object.values(state.programs||{}).some(p=>p?.sceneId===selectedSceneId && p.liveLayers)))) renderSceneWorkspace();
    else syncSceneRailLocks();
    startProgramMonitor();
    preferred = previous;
    $('#studioSwitcherStatus').textContent = `已切换至“${scene.name}”`;
  } catch (error) {
    if (s === studioSwitcherState) $('#studioSwitcherStatus').textContent = error.message;
  } finally {
    if (s === studioSwitcherState) {
      s.busy = false;
      s.sceneId = '';
      renderSwitcherSceneOptions();
      await refreshSwitcherState(s, preferred);
    }
  }
}

function detachStudioSwitcher() {
  clearInterval(studioSwitcherState.videoTimer);
  studioSwitcherState.pvwFeed?.abort();
  studioSwitcherState.pgmFeed?.abort();
  clearInterval(switchSlideTimer);
  const ids = [studioSwitcherState.previewSessionId, studioSwitcherState.programSessionId].filter(Boolean);
  const video = $('#switcherPreviewVideo');
  if (video) {
    video.pause();
    video.removeAttribute('src');
    video.dataset.assetId = '';
  }
  for (const selector of ['#switcherPreviewImage', '#switcherProgramImage']) {
    const image = $(selector);
    if (image) image.removeAttribute('src');
  }
  clearTimeout(studioSwitcherState.timer);
  studioSwitcherState = emptySwitcherState();
  return ids;
}

async function releaseStudioSwitcher() {
  const ids = detachStudioSwitcher();
  await Promise.all(ids.map(stopStudioPreviewSession));
}

function renderAll() {
  renderSummary();
  renderDashboardResources();
  renderRooms();
  renderPipelines();
  renderDestinations();
  renderStudioWorkspace();
  renderMonitor(state.monitor || { outputs: [], totals: {} });
  refreshIcons();
}

function describePipelineInput(pipeline) {
  const input = pipeline.input || {};
  if (input.type === 'room') {
    const room = (state.rooms || []).find(item => item.id === input.roomId);
    return room ? `本地直播间：${room.name}` : '本地直播间：未找到';
  }
  if (input.type === 'url') return `URL：${input.url || '-'}`;
  if (input.type === 'file' || input.type === 'playlist') {
    const mediaIds = input.mediaId ? [input.mediaId] : (input.mediaIds || []);
    const assets = mediaIds
      .map(id => (state.mediaAssets || []).find(item => item.id === id))
      .filter(Boolean);
    if (assets.length) {
      const remaining = Math.max(0, mediaIds.length - 1);
      return `本地视频：${assets[0].name}${remaining ? ` 等 ${mediaIds.length} 个素材` : ''}`;
    }
    return `本地视频：${input.path || input.url || '素材已不存在'}`;
  }
  if (input.type === 'scene') {
    const scene = (state.scenes || []).find(item => item.id === input.sceneId);
    return scene ? `自定义场景：${scene.name}` : '自定义场景：场景已不存在';
  }
  if (input.type === 'capture') {
    const capture = input.capture || {};
    if (capture.backend === 'decklink') {
      return `DeckLink：${capture.device || '未配置'}（${capture.formatCode || 'auto'}）`;
    }
    return `采集卡：${capture.videoDevice || '/dev/video0'}`;
  }
  if (pipeline.sourceId) {
    const source = (state.sources || []).find(item => item.id === pipeline.sourceId);
    return source ? `已保存输入源：${source.name}` : '已保存输入源：未找到';
  }
  return '未配置';
}

function pipelineRuntimeStatus(pipeline) {
  const active = state.monitor && (state.monitor.activePipelines || []).find(item => item.pipelineId === pipeline.id);
  if (active) return active.status || 'running';
  return pipeline.status || 'stopped';
}

function pipelineStatusLabel(status) {
  if (status === 'fallback') return '无信号画面推送中';
  if (status === 'running') return '运行中';
  if (status === 'starting') return '启动中';
  if (status === 'draining') return '正在播完';
  if (status === 'stopped') return '已停止';
  if (status === 'disabled') return '已禁用';
  if (status === 'error') return '异常';
  return status || '已停止';
}

function pipelineRuntimeMessage(pipeline) {
  const active = state.monitor && (state.monitor.activePipelines || []).find(item => item.pipelineId === pipeline.id);
  if (!active) return '';
  if (active.status === 'fallback') {
    return active.message || '输入信号不可用，正在推送无信号画面和静音并等待恢复';
  }
  if (active.status === 'draining') {
    const remainingSeconds = Math.max(0, Math.ceil(Number(active.liveDelay && active.liveDelay.remainingSeconds) || 0));
    return remainingSeconds > 0
      ? `输入已停止，正在播完延时内容，预计还需 ${remainingSeconds} 秒。`
      : '输入已停止，延时内容即将播完。';
  }
  return '';
}

function pipelineCardStatusMessageSignature(pipeline) {
  const active = state.monitor && (state.monitor.activePipelines || []).find(item => item.pipelineId === pipeline.id);
  if (!active) return '';
  if (active.status === 'draining') return 'draining';
  if (active.status === 'fallback') return active.message || 'fallback';
  return '';
}

let dashboardPipelineStructureSignature = '';
let summaryCardsSignature = '';
let healthPillSignature = '';

function renderDashboardQuickHub() {
  const hub = $('#dashboardQuickHub');
  if (!hub) return;
  const scenes = state.scenes || [];
  const destinations = state.destinations || [];
  const pipelines = state.pipelines || [];

  const sceneRows = scenes.map((scene, idx) => {
    const bound = pipelines.filter(p => p.input && p.input.type === 'scene' && p.input.sceneId === scene.id);
    return `<div class="quick-hub-row">
      <div class="quick-hub-main">
        <span class="quick-hub-code">SC-0${idx + 1}</span>
        <div>
          <strong>${escapeHtml(scene.name)}</strong>
          <small>${escapeHtml(sceneSourceLabel(scene))}${bound.length ? ` · 绑定 ${escapeHtml(bound[0].name)}` : ''}</small>
        </div>
      </div>
      <div class="quick-hub-actions">
        <button type="button" class="quick-hub-btn" data-action="jump-scene" data-id="${escapeHtml(scene.id)}">编排画面</button>
      </div>
    </div>`;
  }).join('') || '<p class="quick-hub-empty">暂无场景</p>';

  const destRows = destinations.map((d, idx) => {
    const enabled = d.enabled !== false;
    const protocol = String(d.protocol || 'rtmp').toUpperCase();
    const target = destinationTarget(d);
    const bound = pipelines.filter(p => (p.destinationIds || []).includes(d.id));
    const liveBound = bound.some(p => pipelineStatusIsActive(pipelineRuntimeStatus(p)));
    return `<div class="quick-hub-row ${enabled ? '' : 'is-disabled'}">
      <div class="quick-hub-main">
        <span class="quick-hub-proto ${liveBound ? 'is-live' : ''}">${escapeHtml(protocol)}</span>
        <div>
          <strong>${escapeHtml(d.name)}</strong>
          <small title="${escapeHtml(target || '')}">${escapeHtml(target || '未配置地址')}</small>
        </div>
      </div>
      <div class="quick-hub-actions">
        ${target ? `<button type="button" class="icon-button" data-action="copy-text" data-value="${escapeHtml(target)}" title="复制推流地址"><i data-lucide="copy" aria-hidden="true"></i></button>` : ''}
        <button type="button" class="icon-button" data-action="toggle-destination" data-id="${escapeHtml(d.id)}" data-enabled="${d.enabled === false}" title="${enabled ? '停用目标' : '启用目标'}"><i data-lucide="power" aria-hidden="true"></i></button>
        <button type="button" class="quick-hub-btn" data-action="edit-destination" data-id="${escapeHtml(d.id)}">编辑</button>
      </div>
    </div>`;
  }).join('') || '<p class="quick-hub-empty">暂无推流目标</p>';

  hub.innerHTML = `
    <div class="quick-hub-group">
      <header class="quick-hub-group-head">
        <span><i data-lucide="layers-3" aria-hidden="true"></i>场景编排 (${scenes.length})</span>
        <button type="button" class="quick-hub-link" data-action="jump-view" data-view="scenes">打开工作台 →</button>
      </header>
      <div class="quick-hub-list">${sceneRows}</div>
    </div>
    <div class="quick-hub-group">
      <header class="quick-hub-group-head">
        <span><i data-lucide="send" aria-hidden="true"></i>推流目标端点 (${destinations.length})</span>
        <button type="button" class="quick-hub-link" data-action="create-destination">+ 新建目标</button>
      </header>
      <div class="quick-hub-list">${destRows}</div>
    </div>`;
  bindRendererActions(hub);
  refreshIcons();
}

function renderSummary() {
  const monitor = state.monitor || { totals: {} };
  const pipelines = state.pipelines || [];
  const rooms = state.rooms || [];
  const destinations = state.destinations || [];
  const enabledDestCount = destinations.filter(d => d.enabled !== false).length;
  const activePipelines = Number(monitor.totals.pipelines) || 0;
  const activeOutputs = Number(monitor.totals.outputs) || 0;
  const errorOutputs = Number(monitor.totals.errors) || 0;

  const totalBitrate = formatActualBitrate({
    bitrateKbps: monitor.totals.bitrateKbps,
    actualBitrateAvailable: Boolean(monitor.totals.actualBitrateAvailable),
    actualBitrateStatus: monitor.totals.actualBitrateSampling ? 'sampling' : 'unavailable',
  });

  const healthPill = $('#dashboardHealthPill');
  const healthSignature = `${errorOutputs}|${activePipelines}|${totalBitrate}`;
  if (healthPill && healthSignature !== healthPillSignature) {
    healthPillSignature = healthSignature;
    healthPill.className = `command-health-pill ${errorOutputs > 0 ? 'is-danger' : activePipelines > 0 ? 'is-live' : ''}`;
    healthPill.innerHTML = `<i></i>${errorOutputs > 0 ? `${errorOutputs} 路异常` : activePipelines > 0 ? `${activePipelines} 路在线 · ${totalBitrate}` : '系统待命'}`;
  }

  const displayBitrate = (totalBitrate === '不可用' || totalBitrate === '采样中') ? '0.0 Mbps' : totalBitrate;
  const bitrateMatch = String(displayBitrate).match(/^([0-9.]+)\s*(.*)$/);
  const bitrateNum = bitrateMatch ? bitrateMatch[1] : displayBitrate;
  const bitrateUnit = (bitrateMatch && bitrateMatch[2]) ? bitrateMatch[2] : '';

  const cardsSignature = `${activeOutputs}|${bitrateNum}|${bitrateUnit}|${activePipelines}|${pipelines.length}|${enabledDestCount}|${destinations.length}|${rooms.length}|${errorOutputs}`;
  if (cardsSignature !== summaryCardsSignature) {
    summaryCardsSignature = cardsSignature;
  $('#summaryCards').innerHTML = `
    <article class="metric-card is-lead" data-tone="bitrate" data-action="jump-view" data-view="monitor" role="button" tabindex="0" style="--card-accent:#3b82f6">
      <div class="metric-card-top"><span>实际输出总码率</span><small>${activeOutputs} 路活跃</small></div>
      <strong class="metric-card-value">${escapeHtml(bitrateNum)}${bitrateUnit ? `<span class="metric-unit"> ${escapeHtml(bitrateUnit)}</span>` : ''}</strong>
    </article>
    <article class="metric-card" data-tone="${activePipelines > 0 ? 'running' : 'neutral'}" data-action="jump-view" data-view="distribution" role="button" tabindex="0" style="--card-accent:#38bdf8">
      <div class="metric-card-top"><span>分发任务运行</span><small>${Math.max(0, pipelines.length - activePipelines)} 路待命</small></div>
      <strong class="metric-card-value">${activePipelines}<span class="metric-unit"> / ${pipelines.length}</span></strong>
    </article>
    <article class="metric-card" data-tone="${activeOutputs > 0 ? 'outputs' : 'neutral'}" data-action="jump-view" data-view="destinations" role="button" tabindex="0" style="--card-accent:#14b8a6">
      <div class="metric-card-top"><span>输出目标端点</span><small>${enabledDestCount} 个启用</small></div>
      <strong class="metric-card-value">${activeOutputs}<span class="metric-unit"> / ${destinations.length}</span></strong>
    </article>
    <article class="metric-card" data-tone="rooms" data-action="jump-view" data-view="rooms" role="button" tabindex="0" style="--card-accent:#8b5cf6">
      <div class="metric-card-top"><span>本地直播间</span><small>RTMP 1935</small></div>
      <strong class="metric-card-value">${rooms.length}<span class="metric-unit"> 通道</span></strong>
    </article>
    <article class="metric-card" data-tone="${errorOutputs > 0 ? 'danger' : 'healthy'}" data-action="jump-view" data-view="logs" role="button" tabindex="0" style="--card-accent:${errorOutputs > 0 ? '#ef4444' : '#22c55e'}">
      <div class="metric-card-top"><span>异常与断流告警</span><small>${errorOutputs > 0 ? '链路告警' : '0 丢包'}</small></div>
      <strong class="metric-card-value">${errorOutputs}</strong>
    </article>`;
  bindRendererActions($('#summaryCards'));
  }

  renderDashboardQuickHub();

  const dashPipelineEl = $('#dashboardPipelineCards');
  if (!dashPipelineEl || dashPipelineEl.hidden) {
    renderTopbarTelemetry();
    return;
  }

  const switchableIds = new Set(runningStudioPipelines(pipelines, state.monitor || {}).map(item => item.id));
  const dashSig = JSON.stringify(pipelines.map(p => ({
    id: p.id,
    name: p.name,
    input: p.input,
    destinationIds: p.destinationIds,
    mode: p.mode,
    status: pipelineRuntimeStatus(p),
    program: state.programs && state.programs[p.id],
    switchable: switchableIds.has(p.id),
  })));

  if (dashboardPipelineStructureSignature === dashSig && $('#dashboardPipelineCards')?.children.length) {
    updatePipelineCardRuntime(pipelines);
    renderTopbarTelemetry();
    return;
  }
  dashboardPipelineStructureSignature = dashSig;

  const cards = pipelines.map((p, idx) => {
    const status = pipelineRuntimeStatus(p);
    const active = pipelineStatusIsActive(status);
    const inputMeta = pipelineInputTypeMeta(p);
    const monitorSummary = pipelineMonitorSummary(p);
    const modeKey = p.mode || 'shared-relay';
    const modeText = modeKey === 'shared-relay' ? '共享转推' : '直连推送';
    const resolution = p.settings?.video?.outputResolution || '1920x1080';
    const fps = p.settings?.video?.fps || '59.94';
    const switchable = switchableIds.has(p.id);
    const destObjs = (p.destinationIds || []).map(id => findDestination(id)).filter(Boolean);
    const destPills = destObjs.length
      ? destObjs.map(d => `<button type="button" class="multiview-dest-chip" data-action="edit-destination" data-id="${escapeHtml(d.id)}" title="点击编辑推流目标：${escapeHtml(d.name)}"><i data-lucide="send" aria-hidden="true"></i><span>${escapeHtml(d.name)}</span><small>${escapeHtml((d.protocol || 'rtmp').toUpperCase())}</small></button>`).join('')
      : '<span class="multiview-dest-empty">未绑定目标</span>';
    const sceneJump = (p.input && p.input.type === 'scene' && p.input.sceneId)
      ? `<button type="button" class="multiview-scene-chip" data-action="jump-scene" data-id="${escapeHtml(p.input.sceneId)}" title="点击进入场景编排"><i data-lucide="layers-3" aria-hidden="true"></i>编排场景</button>`
      : '';
    const primaryBtn = active
      ? `<button type="button" class="multiview-action-btn is-stop" data-action="stop-pipeline" data-id="${escapeHtml(p.id)}"><i data-lucide="square" aria-hidden="true"></i>停止</button>`
      : `<button type="button" class="multiview-action-btn is-start" data-action="start-pipeline" data-id="${escapeHtml(p.id)}"><i data-lucide="play" aria-hidden="true"></i>启动</button>`;

    return `<article class="dashboard-multiview-card ${escapeHtml(status)}" data-pipeline-id="${escapeHtml(p.id)}">
      <div class="pipeline-card-preview multiview-monitor" data-monitor-pipeline-id="${escapeHtml(p.id)}">
        <img class="pipeline-card-monitor-image" data-monitor-image="${escapeHtml(p.id)}" alt="" hidden>
        <div class="pipeline-card-preview-top">
          <div class="multiview-top-left">
            <span class="multiview-ch-tag">PGM-0${idx + 1}</span>
            <span class="pipeline-card-state"><i aria-hidden="true"></i>${escapeHtml(pipelineStatusLabel(status))}</span>
          </div>
          <span class="pipeline-card-output-count">${destObjs.length} 路输出</span>
        </div>
        <button class="pipeline-card-preview-trigger" data-action="preview-pipeline" data-id="${escapeHtml(p.id)}" type="button" aria-label="全屏预监 ${escapeHtml(p.name)}">
          <span class="pipeline-card-monitor-placeholder" data-monitor-placeholder="${escapeHtml(p.id)}">
            <i data-lucide="${inputMeta.icon}" aria-hidden="true"></i>
            <strong data-monitor-status="${escapeHtml(p.id)}">正在连接实时画面</strong>
            <small>${escapeHtml(inputMeta.label)} · ${escapeHtml(describePipelineInput(p))}</small>
          </span>
          <span class="pipeline-preview-affordance" aria-hidden="true"><i data-lucide="maximize-2"></i></span>
        </button>
        <div class="pipeline-card-preview-meta">
          <span data-monitor-meta="${escapeHtml(p.id)}">${escapeHtml(resolution)} · ${escapeHtml(fps)} fps</span>
          <span class="multiview-live-telemetry"><strong data-runtime-bitrate="${escapeHtml(p.id)}">${escapeHtml(monitorSummary.bitrate)}</strong> · <strong data-runtime-fps="${escapeHtml(p.id)}">${escapeHtml(monitorSummary.fps)}</strong></span>
        </div>
      </div>
      <div class="multiview-card-body">
        <div class="multiview-title-row">
          <div>
            <h3>${escapeHtml(p.name)}</h3>
            <p title="${escapeHtml(describePipelineInput(p))}">${escapeHtml(inputMeta.label)}：${escapeHtml(describePipelineInput(p))}</p>
          </div>
          <span class="multiview-mode-tag">${escapeHtml(modeText)}</span>
        </div>
        <div class="multiview-routing-row">
          <div class="multiview-destinations">${destPills}${sceneJump}</div>
        </div>
        <footer class="multiview-card-footer">
          <div class="multiview-controls">
            ${primaryBtn}
            <button type="button" class="multiview-action-btn" data-action="edit-pipeline" data-id="${escapeHtml(p.id)}"><i data-lucide="sliders-horizontal" aria-hidden="true"></i>配置</button>
            <button type="button" class="multiview-action-btn" data-action="open-studio-switcher" data-id="${escapeHtml(p.id)}" ${switchable ? '' : 'disabled'} title="${switchable ? '打开画面切换台' : '共享转推运行后可用'}"><i data-lucide="arrow-right-left" aria-hidden="true"></i>切换台</button>
            <button type="button" class="multiview-action-btn" data-action="preview-pipeline" data-id="${escapeHtml(p.id)}" title="弹出大图监看"><i data-lucide="monitor-play" aria-hidden="true"></i>监看</button>
          </div>
        </footer>
      </div>
    </article>`;
  }).join('');

  $('#dashboardPipelineCards').innerHTML = cards || '<p class="dashboard-empty">还没有分发任务。</p>';
  bindRendererActions($('#dashboardPipelineCards'));
  refreshIcons();
  if ($('#view-dashboard')?.classList.contains('active')) {
    syncPipelineCardMonitors();
  }
  renderTopbarTelemetry();
}

function dashboardResourceMeta(resource) {
  const data = resource.data || {};
  const available = systemResourceAvailable(resource);
  const pct = available && Number.isFinite(resource.value) ? Math.max(0, Math.min(100, resource.value)) : 0;
  const statusLabel = !available ? '离线' : pct >= 85 ? '高负载' : pct >= 65 ? '偏高' : '正常';
  if (resource.type === 'cpu') {
    const model = (data.model || '多核服务器处理器').replace(/\(R\)|\(TM\)|CPU|Processor/gi, '').replace(/\s+/g, ' ').trim();
    const speed = formatSystemClock(data.averageSpeedMhz);
    const totalCoresNum = Number.isFinite(data.logicalCores) ? data.logicalCores : null;
    const usedCoresNum = totalCoresNum ? (totalCoresNum * (pct / 100)) : null;
    const usedCoresStr = totalCoresNum
      ? (usedCoresNum > 0 && usedCoresNum < 1 ? `${Math.round(usedCoresNum * 1000)}m` : `${usedCoresNum.toFixed(2)} Core`)
      : `${pct.toFixed(1)}%`;
    const totalCoresStr = totalCoresNum ? `${totalCoresNum.toFixed(2)} Core` : (speed || '实时采样');
    const freeCoresStr = totalCoresNum ? `${Math.max(0, totalCoresNum - usedCoresNum).toFixed(2)} Core` : (`${(100 - pct).toFixed(1)}%`);
    const cores = Number.isFinite(data.logicalCores) ? (data.logicalCores + ' 线程') : '实时采样';
    const load = Number.isFinite(data.loadAverage1m) ? ('负载 ' + data.loadAverage1m.toFixed(2)) : ('运行 ' + formatSystemUptime(data.uptimeSec));
    return {
      icon: 'cpu',
      badge: '处理器',
      subtitle: model,
      specs: [
        ['主频速度', speed],
        ['逻辑核心', cores],
        ['系统状态', load],
      ],
      ringSpecs: [
        ['已用', usedCoresStr],
        ['总量', totalCoresStr],
        ['剩余', freeCoresStr],
        ['状态', statusLabel, true],
      ],
    };
  }
  if (resource.type === 'memory') {
    const used = formatSystemBytes(data.usedBytes);
    const avail = formatSystemBytes(data.availableBytes);
    const total = formatSystemBytes(data.totalBytes);
    const gib = (bytes) => Number.isFinite(bytes) && bytes >= 0 ? `${(bytes / (1024 ** 3)).toFixed(2)} GiB` : '--';
    return {
      icon: 'memory-stick',
      badge: '系统内存',
      subtitle: total + ' DDR 物理内存',
      specs: [
        ['已用内存', used],
        ['可用余量', avail],
        ['总计容量', total],
      ],
      ringSpecs: [
        ['已用', gib(data.usedBytes)],
        ['总量', gib(data.totalBytes)],
        ['剩余', gib(data.availableBytes)],
        ['状态', statusLabel, true],
      ],
    };
  }
  if (resource.type === 'disk') {
    const readRate = formatSystemRate(data.readBytesPerSec);
    const writeRate = formatSystemRate(data.writeBytesPerSec);
    const cap = data.totalBytes ? (formatSystemBytes(data.usedBytes) + ' / ' + formatSystemBytes(data.totalBytes)) : (data.mountPoint || '本地存储');
    const usedStr = Number.isFinite(data.usedBytes) ? formatSystemBytes(data.usedBytes) : '--';
    const totalStr = Number.isFinite(data.totalBytes) ? formatSystemBytes(data.totalBytes) : '--';
    const freeBytes = Number.isFinite(data.availableBytes)
      ? data.availableBytes
      : (Number.isFinite(data.totalBytes) && Number.isFinite(data.usedBytes) ? Math.max(0, data.totalBytes - data.usedBytes) : null);
    const freeStr = Number.isFinite(freeBytes) ? formatSystemBytes(freeBytes) : '--';
    return {
      icon: 'hard-drive',
      badge: data.type || '高速存储',
      subtitle: [data.name || data.device || resource.label, data.mountPoint].filter(Boolean).join(' · '),
      specs: [
        ['读取速率', readRate],
        ['写入速率', writeRate],
        ['存储空间', cap],
      ],
      ringSpecs: [
        ['已用', usedStr],
        ['总量', totalStr],
        ['剩余', freeStr],
        ['状态', statusLabel, true],
      ],
    };
  }
  if (resource.type === 'gpu') {
    const temp = Number.isFinite(data.temperatureC) ? (Math.round(data.temperatureC) + ' °C') : '正常';
    const vram = (Number.isFinite(data.memoryUsedMib) && Number.isFinite(data.memoryTotalMib))
      ? (formatSystemMib(data.memoryUsedMib) + ' / ' + formatSystemMib(data.memoryTotalMib))
      : '独立显存';
    const dec = Number.isFinite(data.decoderUsagePercent) ? formatSystemPercent(data.decoderUsagePercent) : '0%';
    const usedVram = Number.isFinite(data.memoryUsedMib) ? formatSystemMib(data.memoryUsedMib) : `${pct.toFixed(0)}%`;
    const totalVram = Number.isFinite(data.memoryTotalMib) ? formatSystemMib(data.memoryTotalMib) : '8.0 GB';
    const freeVram = (Number.isFinite(data.memoryTotalMib) && Number.isFinite(data.memoryUsedMib))
      ? formatSystemMib(Math.max(0, data.memoryTotalMib - data.memoryUsedMib))
      : `${Math.max(0, 100 - pct).toFixed(0)}%`;
    return {
      icon: 'zap',
      badge: '图形核心',
      subtitle: data.name || 'NVIDIA 硬件加速卡',
      specs: [
        ['核心温度', temp],
        ['显存占用', vram],
        ['解码引擎', dec],
      ],
      ringSpecs: [
        ['已用显存', usedVram],
        ['显存总量', totalVram],
        ['剩余显存', freeVram],
        ['状态', `${statusLabel} · ${temp}`, true],
      ],
    };
  }
  if (resource.type === 'gpu-encoder') {
    const encUsed = available ? `${Math.round(pct)}%` : '--';
    const encFree = available ? `${Math.max(0, 100 - Math.round(pct))}%` : '--';
    return {
      icon: 'film',
      badge: 'NVENC 编码',
      subtitle: data.name || 'NVIDIA 硬件编码引擎',
      specs: [
        ['编码负载', available ? formatSystemPercent(resource.value) : '--'],
        ['硬件加速', 'NVENC H.264/HEVC'],
        ['工作状态', available ? '并发推流就绪' : '待命'],
      ],
      ringSpecs: [
        ['已用负载', encUsed],
        ['加速引擎', 'NVENC H.264'],
        ['剩余余量', encFree],
        ['状态', statusLabel, true],
      ],
    };
  }
  return {
    icon: 'activity',
    badge: '硬件单元',
    subtitle: resource.label,
    specs: [['状态', formatSystemResourceSummary(resource)]],
    ringSpecs: [
      ['已用', `${Math.round(pct)}%`],
      ['总量', '100%'],
      ['剩余', `${Math.max(0, 100 - Math.round(pct))}%`],
      ['状态', statusLabel, true],
    ],
  };
}

function dashboardResourceCard(resource) {
  const available = systemResourceAvailable(resource);
  const value = available && Number.isFinite(resource.value) ? Math.max(0, Math.min(100, resource.value)) : 0;
  const pctText = available ? formatSystemPercent(resource.value, '0%') : '--';
  const meta = dashboardResourceMeta(resource);
  const stateTone = value >= 85 ? 'is-high' : value >= 65 ? 'is-warm' : 'is-healthy';
  const specsHtml = meta.specs.map(([k, v]) => '<div class="hw-spec-cell"><span>' + escapeHtml(k) + '</span><strong>' + escapeHtml(v) + '</strong></div>').join('');

  return '<article class="dashboard-resource-card ' + stateTone + ' ' + (available ? '' : 'is-unavailable') + '" data-resource-id="' + escapeHtml(resource.id) + '" style="--resource-accent:' + escapeHtml(resource.accent) + '">' +
    '<header class="hw-card-top">' +
      '<div class="hw-card-title-group">' +
        '<span class="hw-card-icon"><i data-lucide="' + meta.icon + '" aria-hidden="true"></i></span>' +
        '<div class="hw-card-title-text">' +
          '<div class="hw-card-name-row">' +
            '<strong>' + escapeHtml(resource.label) + '</strong>' +
            '<span class="hw-card-badge">' + escapeHtml(meta.badge) + '</span>' +
          '</div>' +
          '<small class="hw-card-subtitle" title="' + escapeHtml(meta.subtitle) + '">' + escapeHtml(meta.subtitle) + '</small>' +
        '</div>' +
      '</div>' +
      '<div class="hw-card-reading">' +
        '<span class="dashboard-resource-pct">' + escapeHtml(pctText) + '</span>' +
      '</div>' +
    '</header>' +
    '<div class="hw-card-visual">' +
      '<div class="dashboard-resource-bar" aria-hidden="true"><i style="width:' + value.toFixed(1) + '%"></i></div>' +
      '<div class="hw-sparkline-wrap">' +
        '<canvas class="hw-sparkline-canvas" data-hw-sparkline="' + escapeHtml(resource.id) + '" width="360" height="52" aria-hidden="true"></canvas>' +
      '</div>' +
    '</div>' +
    '<footer class="hw-card-specs">' + specsHtml + '</footer>' +
  '</article>';
}

let dashboardFontPreset = 'pingfang';
function applyDashboardFontPreset() {
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-font-preset', 'pingfang');
    document.documentElement.removeAttribute('data-gz-ver');
    const appEl = document.getElementById('consoleApp');
    if (appEl) {
      appEl.setAttribute('data-font-preset', 'pingfang');
      appEl.removeAttribute('data-gz-ver');
    }
  }
}
try {
  localStorage.removeItem('streamhub-font-preset');
  localStorage.removeItem('streamhub-gz-version');
} catch {}

let dashboardHwViewMode = 'gauge';
try {
  const savedHwMode = sessionStorage.getItem('streamhub-hw-view-mode');
  if (savedHwMode === 'gauge' || savedHwMode === 'card') dashboardHwViewMode = savedHwMode;
} catch {}

if (typeof document !== 'undefined' && !window.__hwViewSwitcherBound) {
  window.__hwViewSwitcherBound = true;
  document.addEventListener('click', (event) => {
    const btn = event.target && event.target.closest ? event.target.closest('[data-hw-view]') : null;
    if (!btn) return;
    const mode = btn.getAttribute('data-hw-view');
    if (mode !== 'gauge' && mode !== 'card') return;
    dashboardHwViewMode = mode;
    try { sessionStorage.setItem('streamhub-hw-view-mode', mode); } catch {}
    renderDashboardResources();
  });
}

function hwGaugePolar(cx, cy, r, angleDeg) {
  const rad = (angleDeg * Math.PI) / 180;
  return {
    x: +(cx + r * Math.cos(rad)).toFixed(2),
    y: +(cy + r * Math.sin(rad)).toFixed(2),
  };
}

function hwGaugeArc(cx, cy, r, startAngle, endAngle) {
  const clampedEnd = Math.max(startAngle + 0.5, Math.min(390, endAngle));
  const start = hwGaugePolar(cx, cy, r, startAngle);
  const end = hwGaugePolar(cx, cy, r, clampedEnd);
  const largeArc = (clampedEnd - startAngle) > 180 ? 1 : 0;
  return 'M ' + start.x + ' ' + start.y + ' A ' + r + ' ' + r + ' 0 ' + largeArc + ' 1 ' + end.x + ' ' + end.y;
}

function dashboardResourceGauge(resource) {
  const available = systemResourceAvailable(resource);
  const data = resource.data || {};
  let rawPercent = resource.value;
  if (resource.type === 'disk' && Number.isFinite(data.totalBytes) && data.totalBytes > 0 && Number.isFinite(data.usedBytes)) {
    rawPercent = (data.usedBytes / data.totalBytes) * 100;
  }
  const value = available && Number.isFinite(rawPercent) ? Math.max(0, Math.min(100, rawPercent)) : 0;
  const displayPct = (available && Number.isFinite(rawPercent) && rawPercent > 0.05 && rawPercent < 1) ? 1 : rawPercent;
  const pctText = available && Number.isFinite(displayPct) ? `${Math.round(displayPct)}%` : '--';
  const meta = dashboardResourceMeta({ ...resource, value });
  const stateTone = value >= 85 ? 'is-high' : value >= 65 ? 'is-warm' : 'is-healthy';

  // Cloud Cluster Monitor Donut Palette (matching user reference image: cyan CPU, indigo/purple Memory, teal Disk, emerald GPU)
  const paletteMap = {
    cpu: { color: '#29b6f6', start: '#4fc3f7', end: '#0288d1' },
    memory: { color: '#7c69ef', start: '#9b8bf4', end: '#5b47e0' },
    disk: { color: '#14b8a6', start: '#2dd4bf', end: '#0d9488' },
    gpu: { color: '#10b981', start: '#34d399', end: '#059669' },
    'gpu-encoder': { color: '#3b82f6', start: '#60a5fa', end: '#2563eb' },
  };
  const pal = paletteMap[resource.type] || { color: resource.accent || '#29b6f6', start: '#4fc3f7', end: '#0288d1' };
  const gaugeColor = value >= 85 ? '#ef4444' : value >= 65 ? '#f59e0b' : pal.color;
  const gradStart = value >= 85 ? '#f87171' : value >= 65 ? '#fbbf24' : pal.start;
  const gradEnd = value >= 85 ? '#dc2626' : value >= 65 ? '#d97706' : pal.end;
  const safeId = String(resource.id || 'hw').replace(/[^a-zA-Z0-9_-]/g, '_');

  // Donut Ring Geometry (center 80,80, radius 58, thick smooth ring like reference image)
  const cx = 80;
  const cy = 80;
  const r = 58;
  const circumference = +(2 * Math.PI * r).toFixed(2);
  const visualRatio = available ? (value <= 0 ? 0.035 : Math.min(1, Math.max(0.045, value / 100))) : 0;
  const dashLen = +(circumference * visualRatio).toFixed(2);

  const centerSubLabel = resource.type === 'disk' ? '空间占比' : resource.type === 'gpu-encoder' ? '编码负载' : '使用率';

  const specsList = meta.ringSpecs || meta.specs || [];
  const renderWingItem = ([k, v, isStatus]) => (
    '<div class="grafana-wing-item">' +
      '<span>' + escapeHtml(k) + '</span>' +
      '<strong class="' + (isStatus ? ('is-status ' + stateTone) : '') + '" title="' + escapeHtml(v) + '">' + escapeHtml(v) + '</strong>' +
    '</div>'
  );
  const leftWingHtml = specsList.slice(0, 2).map(renderWingItem).join('');
  const rightWingHtml = specsList.slice(2, 4).map(renderWingItem).join('');

  return '<article class="grafana-gauge-card is-ring-gauge is-flanked-ring ' + stateTone + ' ' + (available ? '' : 'is-unavailable') + '" data-resource-id="' + escapeHtml(resource.id) + '" style="--resource-accent:' + escapeHtml(pal.color) + ';--gauge-color:' + escapeHtml(gaugeColor) + '">' +
    '<header class="grafana-card-head">' +
      '<div class="grafana-head-title">' +
        '<span class="grafana-head-bar"></span>' +
        '<div class="grafana-head-text">' +
          '<div class="grafana-head-row">' +
            '<strong>' + escapeHtml(resource.label) + '</strong>' +
            '<small title="' + escapeHtml(meta.subtitle) + '">' + escapeHtml(meta.subtitle) + '</small>' +
          '</div>' +
        '</div>' +
      '</div>' +
    '</header>' +
    '<div class="grafana-flank-body">' +
      '<div class="grafana-spec-wing is-left">' + leftWingHtml + '</div>' +
      '<div class="grafana-dial-stage">' +
        '<svg class="grafana-gauge-svg is-ring-svg" viewBox="0 0 160 160" aria-hidden="true">' +
          '<defs>' +
            '<linearGradient id="gfGrad-' + safeId + '" x1="0%" y1="0%" x2="100%" y2="100%">' +
              '<stop offset="0%" stop-color="' + escapeHtml(gradStart) + '" />' +
              '<stop offset="100%" stop-color="' + escapeHtml(gradEnd) + '" />' +
            '</linearGradient>' +
          '</defs>' +
          '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" class="grafana-ring-track" />' +
          '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" class="grafana-ring-arc" stroke="url(#gfGrad-' + safeId + ')" stroke-dasharray="' + dashLen + ' ' + circumference + '" transform="rotate(-90 ' + cx + ' ' + cy + ')" />' +
          '<text x="' + cx + '" y="71" class="grafana-value-text" fill="' + escapeHtml(gaugeColor) + '">' + escapeHtml(pctText) + '</text>' +
          '<text x="' + cx + '" y="93" class="grafana-badge-text">' + escapeHtml(resource.label) + '</text>' +
          '<text x="' + cx + '" y="111" class="grafana-sub-text">' + escapeHtml(centerSubLabel) + '</text>' +
        '</svg>' +
      '</div>' +
      '<div class="grafana-spec-wing is-right">' + rightWingHtml + '</div>' +
    '</div>' +
  '</article>';
}

function renderDashboardResources() {
  const snapshot = systemStatusState.snapshot || {};
  const resources = systemResources(snapshot).filter(resource => ['cpu', 'memory', 'disk', 'gpu', 'gpu-encoder'].includes(resource.type));
  const preferred = resources.filter(resource => !['gpu', 'gpu-encoder'].includes(resource.type) || systemResourceAvailable(resource));
  const visible = preferred.slice(0, 6);

  applyDashboardFontPreset(dashboardFontPreset);
  $$('#dashboardHwViewSwitcher [data-hw-view]').forEach(btn => {
    const active = btn.getAttribute('data-hw-view') === dashboardHwViewMode;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  });

  const container = $('#dashboardResources');
  if (container) {
    container.classList.toggle('is-gauge-mode', dashboardHwViewMode === 'gauge');
    container.classList.toggle('is-card-mode', dashboardHwViewMode === 'card');
    const structureSignature = dashboardHwViewMode + '|' + visible.map(resource => {
      const available = systemResourceAvailable(resource);
      const data = resource.data || {};
      const rawPercent = resource.type === 'disk' && Number.isFinite(data.totalBytes) && data.totalBytes > 0 ? (data.usedBytes / data.totalBytes) * 100 : resource.value;
      const rounded = available && Number.isFinite(rawPercent) ? Math.round(Math.max(0, Math.min(100, rawPercent)) * 10) / 10 : -1;
      const memMb = resource.type === 'memory' && Number.isFinite(data.usedBytes) ? Math.round(data.usedBytes / (1024 * 1024)) : '';
      return resource.id + ':' + (available ? 1 : 0) + ':' + rounded + ':' + memMb;
    }).join('|');
    if (structureSignature !== renderDashboardResources.lastSignature) {
      renderDashboardResources.lastSignature = structureSignature;
      const renderer = dashboardHwViewMode === 'card' ? dashboardResourceCard : dashboardResourceGauge;
      container.innerHTML = visible.map(renderer).join('') || '<p class="dashboard-empty">正在读取系统资源...</p>';
      refreshIcons();
    }
    visible.forEach(resource => {
      const canvas = container.querySelector('[data-hw-sparkline="' + CSS.escape(resource.id) + '"]');
      if (canvas) {
        const history = (systemStatusState.histories && systemStatusState.histories[resource.id]) || [];
        const baseVal = Number.isFinite(resource.value) ? Number(resource.value) : 0;
        const pts = history.length >= 2 ? history : [
          { time: Date.now() - 60000, value: Math.max(0, baseVal - 1.2) },
          { time: Date.now() - 30000, value: Math.min(100, baseVal + 0.8) },
          { time: Date.now(), value: baseVal },
        ];
        drawSystemChart(canvas, pts, resource.accent || '#1b6c80', 100);
      }
    });
  }
  renderDashboardNetwork(snapshot);
  renderTopbarTelemetry();
}

function renderTopbarTelemetry() {
  const snapshot = systemStatusState.snapshot || {};
  const monitor = state && state.monitor || { totals: {} };
  const cpuValue = Number(snapshot.cpu && snapshot.cpu.usagePercent);
  const gpuDevices = Array.isArray(snapshot.gpu && snapshot.gpu.devices) ? snapshot.gpu.devices : [];
  const gpuValue = Number(gpuDevices[0] && gpuDevices[0].usagePercent);
  const interfaces = Array.isArray(snapshot.network && snapshot.network.interfaces) ? snapshot.network.interfaces : [];
  const networkDevice = interfaces.find(item => item.name === 'enp86s0') || interfaces[0];
  const setText = (selector, value) => {
    const element = $(selector);
    if (element) element.textContent = value;
  };
  setText('#topbarOutputCount', String(Number(monitor.totals && monitor.totals.outputs) || 0));
  setText('#topbarCpu', Number.isFinite(cpuValue) ? `${Math.round(cpuValue)}%` : '--');
  setText('#topbarGpu', Number.isFinite(gpuValue) ? `${Math.round(gpuValue)}%` : '--');
  setText('#topbarUplink', networkDevice ? formatSystemNetworkRate(networkDevice.sendBytesPerSec, '--') : '--');
}

function drawDashboardNetworkChart(canvas, history) {
  if (!canvas) return;
  const { ctx, w, h } = prepareChartCanvas(canvas);
  const left = 64; const top = 30; const right = 22; const bottom = 48;
  const width = Math.max(1, w - left - right); const height = Math.max(1, h - top - bottom);
  const now = history.at(-1)?.time || Date.now();
  const start = now - DASHBOARD_NETWORK_WINDOW_MS;
  const pointsInWindow = history.filter(point => point.time >= start && point.time <= now);
  const values = pointsInWindow.flatMap(point => [point.receive, point.send]).filter(Number.isFinite);
  const max = Math.max(1024, ...values) * 1.15;
  ctx.clearRect(0, 0, w, h); ctx.fillStyle = themeColor('--ui-chart-surface', '#fff'); ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = themeColor('--ui-chart-grid', '#e1eaee'); ctx.lineWidth = 1;
  ctx.font = '11px "PingFang SC", "Segoe UI Variable Text", "Noto Sans SC", sans-serif';
  for (let i = 0; i <= 4; i += 1) {
    const ratio = i / 4; const y = top + height * ratio; const rate = max * (1 - ratio);
    ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(left + width, y); ctx.stroke();
    ctx.fillStyle = themeColor('--ui-chart-label', '#687982'); ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.fillText(formatSystemNetworkRate(rate, '0 bps'), left - 8, y);
  }
  const draw = (key, color) => {
    const points = pointsInWindow.map(point => ({ time: point.time, x: left + ((point.time - start) / DASHBOARD_NETWORK_WINDOW_MS) * width, y: top + height - (Number(point[key]) || 0) / max * height })).filter(point => Number.isFinite(point.y));
    if (!points.length) return;
    ctx.strokeStyle = color; ctx.lineWidth = 2.5; ctx.beginPath();
    points.forEach((point, index) => index && point.time - points[index - 1].time < 5000
      ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y));
    ctx.stroke();
  };
  draw('receive', '#1b9b72'); draw('send', '#2388ff');
  const formatAxisTime = time => new Date(time).toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
  ctx.font = '11px "PingFang SC", "Segoe UI Variable Text", "Noto Sans SC", sans-serif'; ctx.fillStyle = themeColor('--ui-chart-label', '#687982'); ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  const tickCount = 5;
  for (let i = 0; i <= tickCount; i += 1) {
    const progress = i / tickCount;
    const time = start + progress * DASHBOARD_NETWORK_WINDOW_MS;
    const x = left + progress * width;
    ctx.beginPath(); ctx.strokeStyle = themeColor('--ui-chart-grid', '#e1eaee'); ctx.moveTo(x, top + height); ctx.lineTo(x, top + height + 4); ctx.stroke();
    ctx.fillText(formatAxisTime(time), x, top + height + 9);
  }
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = themeColor('--ui-chart-label', '#687982'); ctx.fillText('下载', left, 13); ctx.fillStyle = '#1b9b72'; ctx.fillRect(left + 34, 8, 18, 3); ctx.fillStyle = themeColor('--ui-chart-label', '#687982'); ctx.fillText('上传', left + 68, 13); ctx.fillStyle = '#2388ff'; ctx.fillRect(left + 102, 8, 18, 3);
  if (!pointsInWindow.length) { ctx.fillStyle = themeColor('--ui-chart-label', '#687982'); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('正在收集最近 10 分钟流量数据', left + width / 2, top + height / 2); }
}

function mergeDashboardNetworkHistory(history, incoming, now) {
  const points = new Map();
  for (const point of [...history, ...incoming]) {
    if (point.time < now - DASHBOARD_NETWORK_WINDOW_MS || point.time > now) continue;
    if (![point.time, point.receive, point.send].every(Number.isFinite)) continue;
    points.set(Math.floor(point.time / 1000), point);
  }
  return [...points.values()].sort((a, b) => a.time - b.time);
}

async function seedDashboardNetworkHistory(name, now) {
  if (dashboardNetworkHistoryLoading || (dashboardNetworkSeedTime && now - dashboardNetworkSeedTime < 30000)) return;
  dashboardNetworkHistoryLoading = true;
  try {
    const data = await api(`/api/system-network-history?interface=${encodeURIComponent(name)}`);
    if (dashboardNetworkInterface !== name || data.interface !== name || !Array.isArray(data.points)) return;
    const end = Math.max(now, dashboardNetworkHistory.at(-1)?.time || 0, data.points.at(-1)?.time || 0);
    dashboardNetworkHistory = mergeDashboardNetworkHistory(data.points, dashboardNetworkHistory, end);
    dashboardNetworkSeedTime = now;
    drawDashboardNetworkChart($('#dashboardNetworkChart'), dashboardNetworkHistory);
  } catch {
    // Try again on the next successful status poll.
  } finally {
    dashboardNetworkHistoryLoading = false;
  }
}

function renderDashboardNetwork(snapshot = {}) {
  const interfaces = Array.isArray(snapshot.network?.interfaces) ? snapshot.network.interfaces : [];
  const device = interfaces.find(item => item.name === 'enp86s0') || interfaces[0];
  const now = Date.parse(snapshot.sampledAt) || Date.now();
  if (device) {
    if (device.name !== dashboardNetworkInterface) {
      dashboardNetworkHistory = [];
      dashboardNetworkInterface = device.name;
      dashboardNetworkSeedTime = 0;
    }
    const point = { time: now, receive: device.receiveBytesPerSec, send: device.sendBytesPerSec };
    dashboardNetworkHistory = mergeDashboardNetworkHistory(dashboardNetworkHistory, [point], now);
    seedDashboardNetworkHistory(device.name, now);
  }
  const receive = device ? formatSystemNetworkRate(device.receiveBytesPerSec, '--') : '--';
  const send = device ? formatSystemNetworkRate(device.sendBytesPerSec, '--') : '--';
  $('#dashboardNetworkReceive').textContent = receive;
  $('#dashboardNetworkSend').textContent = send;
  $('#dashboardNetworkInterface').textContent = device ? `${device.name || '网卡'}` : '等待网卡采样';
  drawDashboardNetworkChart($('#dashboardNetworkChart'), dashboardNetworkHistory);
}

function optionList(items, selected = []) {
  return (items || []).map(item => `<option value="${escapeHtml(item.id)}" ${selected.includes(item.id) ? 'selected' : ''}>${escapeHtml(item.name)} (${escapeHtml(item.id)})</option>`).join('');
}

function replaceReferenceOptions(select, items, preserveMissing = false) {
  if (!select) return;
  const currentValue = String(select.value || '');
  const exists = (items || []).some(item => String(item.id) === currentValue);
  let markup = optionList(items, exists ? [currentValue] : []);
  if (currentValue && !exists && preserveMissing) {
    markup += `<option value="${escapeHtml(currentValue)}" selected>${escapeHtml(currentValue)}（原引用已不存在）</option>`;
  }
  select.innerHTML = markup;
  if (currentValue && (exists || preserveMissing)) select.value = currentValue;
  else if (currentValue) select.value = '';
}

function renderPipelineInputReferences() {
  const picker = $('#pipelineScene');
  const current = picker.value;
  const usage = captureDeviceUsageMap(editingPipelineId);
  const scenes = state.scenes || [];
  picker.replaceChildren(new Option(scenes.length ? '请选择场景' : '请先在场景编排中新建场景', ''));
  for (const scene of scenes) {
    const conflict = state.pipelines?.find(p => p.id !== editingPipelineId &&
      p.input?.type === 'scene' && p.input.sceneId === scene.id)
      || usage.get(pipelineCaptureResource({ input: sceneInput(scene) })?.key);
    const detail = conflict ? `已被“${conflict.name || conflict.id}”占用` : sceneSourceLabel(scene);
    const option = new Option(`${scene.name} · ${detail}`, scene.id);
    option.disabled = Boolean(conflict);
    picker.add(option);
  }
  picker.value = scenes.some(scene => scene.id === current) ? current : '';
  const task = state.pipelines?.find(item => item.id === editingPipelineId);
  $('#taskSceneHint').textContent = task && task.input?.type !== 'scene'
    ? `原输入为${describePipelineInput(task)}。保存修改前请选择场景。` : '在场景编排中管理视频源。';
}

function hasUrlScheme(value) {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(String(value || ''));
}

function normalizeDestinationTarget(protocol, value) {
  const text = String(value || '').trim();
  if (!text) return '';
  const type = String(protocol || '').toLowerCase();
  if ((type === 'rtmp' || type === 'rtmps') && !hasUrlScheme(text)) return `${type}://${text.replace(/^\/+/, '')}`;
  if (type === 'srt' && !hasUrlScheme(text)) return `srt://${text.replace(/^\/+/, '')}`;
  return text;
}

function destinationTarget(destination) {
  const protocol = destination.protocol || 'rtmp';
  if (destination.url) return normalizeDestinationTarget(protocol, destination.url);
  const server = normalizeDestinationTarget(protocol, destination.server);
  return [server, destination.streamKey].filter(Boolean).join('/');
}

function destinationPayloadFromForm(form, existingDestination = null) {
  const fd = new FormData(form);
  const protocol = fd.get('protocol') || 'rtmp';
  return {
    name: fd.get('name'),
    protocol,
    server: normalizeDestinationTarget(protocol, fd.get('server')),
    streamKey: fd.get('streamKey'),
    url: normalizeDestinationTarget(protocol, fd.get('url')),
    enabled: existingDestination ? existingDestination.enabled !== false : true,
  };
}

function findDestination(id) {
  return (state.destinations || []).find(item => item.id === id);
}

function pipelineEnabledDestinations(pipeline) {
  return (pipeline && pipeline.destinationIds || [])
    .map(id => findDestination(id))
    .filter(item => item && item.enabled !== false);
}

function setSelectedDestinationIds(values = []) {
  const existing = new Set((state && state.destinations || []).map(item => item.id));
  selectedDestinationIds = Array.from(new Set(values.filter(Boolean))).filter(id => existing.has(id));
  renderDestinationPicker();
  renderSelectedDestinations();
}

function renderDestinationPicker() {
  const picker = $('#destinationPicker');
  if (!picker) return;

  const destinations = state.destinations || [];
  if (!destinations.length) {
    picker.innerHTML = '<option value="">还没有输出目标，请先新建</option>';
    picker.disabled = true;
    return;
  }

  picker.disabled = false;
  picker.innerHTML = '<option value="">选择一个输出目标</option>' + destinations.map(destination => {
    const alreadySelected = selectedDestinationIds.includes(destination.id);
    const owner = state.pipelines?.find(p => p.id !== editingPipelineId && p.destinationIds?.includes(destination.id));
    const disabled = destination.enabled === false || alreadySelected || Boolean(owner);
    const suffix = owner ? '（已被“' + escapeHtml(owner.name || owner.id) + '”占用）'
      : destination.enabled === false ? '（已禁用）' : alreadySelected ? '（已添加）' : '';
    return `<option value="${escapeHtml(destination.id)}" ${disabled ? 'disabled' : ''}>${escapeHtml(destination.name)}${suffix}</option>`;
  }).join('');
}

function renderSelectedDestinations() {
  const list = $('#selectedDestinationList');
  if (!list) return;

  const destinations = selectedDestinationIds.map(id => findDestination(id)).filter(Boolean);
  if (!destinations.length) {
    list.innerHTML = '<p class="empty-selection">还没有添加输出目标。请选择目标后点击“添加目标”。</p>';
    return;
  }

  list.innerHTML = destinations.map(destination => {
    const target = destinationTarget(destination);
    const disabled = destination.enabled === false;
    return `<div class="selected-destination ${disabled ? 'disabled' : ''}">
      <div>
        <strong>${escapeHtml(destination.name)}</strong>
        <span>${escapeHtml((destination.protocol || 'rtmp').toUpperCase())} · ${escapeHtml(target || '未填写地址')}</span>
      </div>
      <div class="selected-destination-actions">
        ${disabled ? '<small>已禁用</small>' : ''}
        <button type="button" data-action="remove-selected-destination" data-id="${escapeHtml(destination.id)}">移除</button>
      </div>
    </div>`;
  }).join('');
  bindRendererActions(list);
}

function handleRendererAction(button) {
  const { action, id, value, collection, enabled } = button.dataset;
  if (action === 'copy-text') return copyText(value);
  if (action === 'remove-selected-destination') return removeSelectedDestination(id);
  if (action === 'edit-room') return editRoom(id);
  if (action === 'create-room') return openNewRoomForm();
  if (action === 'toggle-room') return toggleRoom(id, enabled === 'true');
  if (action === 'edit-pipeline') return editPipeline(id);
  if (action === 'start-pipeline') return startPipeline(id);
  if (action === 'stop-pipeline') return stopPipeline(id);
  if (action === 'preview-pipeline') {
    resetInputPreviewRecovery();
    return openPipelinePreview(id);
  }
  if (action === 'duplicate-pipeline') return duplicatePipeline(id);
  if (action === 'create-pipeline') return openNewPipelineForm();
  if (action === 'refresh-program') return refreshPipelineProgram(id);
  if (action === 'toggle-pipeline-destinations') return togglePipelineDestinations(button, id);
  if (action === 'edit-destination') return editDestination(id);
  if (action === 'create-destination') return openNewDestinationForm();
  if (action === 'toggle-destination') return toggleDestination(id, enabled === 'true');
  if (action === 'delete-item') return deleteItem(collection, id);
  if (action === 'jump-view') {
    const targetView = button.dataset.view;
    if (targetView) show(targetView);
    return;
  }
  if (action === 'jump-scene') {
    show('scenes');
    switchStudioTab('scenes');
    if (id) selectStudioScene(id);
    return;
  }
  if (action === 'preview-scene-clip') return previewSceneInput(Number(button.dataset.index));
  if (action === 'select-scene') return selectStudioScene(id);
  if (action === 'delete-scene') return deleteScene(id);
  if (action === 'remove-scene-media') {
    sceneDraft.playlist = removeSceneMedia(sceneDraft.playlist, Number(button.dataset.index));
    return renderScenePlaylist();
  }
  if (action === 'move-scene-media') {
    sceneDraft.playlist = moveSceneMedia(sceneDraft.playlist, Number(button.dataset.index), Number(button.dataset.direction));
    return renderScenePlaylist();
  }
  if (action === 'remove-scene-watermark') {
    sceneDraft.watermarks = removeSceneMedia(sceneDraft.watermarks, Number(button.dataset.index));
    return renderSceneWatermarks();
  }
  if (action === 'move-scene-watermark') {
    sceneDraft.watermarks = moveSceneMedia(sceneDraft.watermarks, Number(button.dataset.index), Number(button.dataset.direction));
    return renderSceneWatermarks();
  }
  if (action === 'preview-media') {
    selectedMediaPreviewId = id;
    return renderMediaLibrary();
  }
  if (action === 'delete-media') return deleteMediaAsset(id);
  if (action === 'delete-recording') return deleteStudioRecording(id);
  if (action === 'stop-recording') return stopStudioRecording(id, false);
  if (action === 'replay-recording') return stopStudioRecording(id, true);
  if (action === 'open-studio-switcher') return openStudioSwitcher(id);
}

function togglePipelineDestinations(button, pipelineId) {
  const card = button && button.closest('.pipeline-task-card');
  const destinationsEl = card && card.querySelector('.pipeline-card-destinations');
  if (!destinationsEl) return;
  const pipeline = (state.pipelines || []).find(item => item.id === pipelineId);
  const destinations = ((pipeline && pipeline.destinationIds) || [])
    .map(id => (state.destinations || []).find(item => item.id === id))
    .filter(Boolean);
  const expanded = button.getAttribute('aria-expanded') === 'true';
  const tag = destination =>
    `<span class="pipeline-destination-tag ${destination.enabled === false ? 'is-disabled' : ''}">${escapeHtml(destination.name)}<small>${escapeHtml((destination.protocol || 'rtmp').toUpperCase())}</small></span>`;
  const visible = expanded ? destinations.slice(0, 3) : destinations;
  destinationsEl.querySelectorAll('.pipeline-destination-tag').forEach(node => node.remove());
  button.insertAdjacentHTML('beforebegin', visible.map(tag).join(''));
  const nextExpanded = !expanded;
  button.setAttribute('aria-expanded', String(nextExpanded));
  button.setAttribute('aria-label', nextExpanded ? '收起输出平台' : `展开全部 ${destinations.length} 个输出平台`);
  button.title = nextExpanded ? '收起输出平台' : '展开全部输出平台';
  button.innerHTML = `<i data-lucide="${nextExpanded ? 'chevron-up' : 'chevron-down'}" aria-hidden="true"></i>`;
  refreshIcons();
}

function bindRendererActions(container) {
  if (!container) return;
  container.querySelectorAll('[data-action]').forEach(button => {
    button.addEventListener('click', event => handleRendererAction(event.currentTarget));
  });
}

function addSelectedDestination() {
  if ($('#destinationPicker').selectedOptions[0]?.disabled) return;
  const picker = $('#destinationPicker');
  const id = picker && picker.value;
  if (!id) return uiAlert('请先从下拉菜单选择一个输出目标');
  const destination = findDestination(id);
  if (!destination) return uiAlert('未找到这个输出目标，请刷新后重试');
  if (destination.enabled === false) return uiAlert('这个输出目标已停用，请先启用后再添加');
  if (selectedDestinationIds.includes(id)) return uiAlert('这个输出目标已经添加过了');
  setSelectedDestinationIds([...selectedDestinationIds, id]);
}

function removeSelectedDestination(id) {
  setSelectedDestinationIds(selectedDestinationIds.filter(item => item !== id));
}

function renderRooms() {
  if (cardReorderState.collection === 'rooms') return;
  renderPipelineInputReferences();
  const rooms = state.rooms || [];
  const pipelines = state.pipelines || [];
  const liveCount = rooms.filter(room => room.enabled !== false && room.status === 'live').length;
  if ($('#roomBoardSummary')) $('#roomBoardSummary').textContent = `${rooms.length} 个直播间 · ${liveCount} 路有信号`;
  $('#roomCards').innerHTML = rooms.map((room, idx) => {
    const info = roomPublishInfo(room);
    const status = room.enabled === false ? 'disabled' : (room.status || 'idle');
    const statusLabel = status === 'live' ? '信号接入中' : status === 'disabled' ? '已停用' : '等待推流信号';
    const boundPipelines = pipelines.filter(p => p.input?.type === 'scene'
      ? findScene(p.input.sceneId)?.roomId === room.id
      : p.input?.type === 'room' && p.input.roomId === room.id);
    return `<article class="entity-control-card input-channel-card ${escapeHtml(status)}" data-order-id="${escapeHtml(room.id)}">
      <header class="entity-card-topbar">
        <div class="entity-card-badges">
          <span class="entity-slot-code">RM-0${idx + 1}</span>
          <span class="entity-proto-tag">RTMP INGRESS · 1935</span>
        </div>
        <div class="entity-card-topbar-actions">
          <span class="entity-card-status"><i aria-hidden="true"></i>${statusLabel}</span>
          <button class="card-reorder-handle" type="button" aria-label="拖动调整 ${escapeHtml(room.name)} 的位置" title="拖动排序"><i data-lucide="grip-vertical" aria-hidden="true"></i></button>
        </div>
      </header>
      <div class="entity-card-body">
        <div class="entity-card-title">
          <div>
            <h3>${escapeHtml(room.name)}</h3>
            <p>流标识 <code>${escapeHtml(room.streamName)}</code> · ${boundPipelines.length ? `关联 ${boundPipelines.length} 个分发任务` : '未绑定分发任务'}</p>
          </div>
        </div>
        <div class="entity-copy-list">
          <div><span>推流服务器</span><code title="${escapeHtml(info.publishServer)}">${escapeHtml(info.publishServer)}</code><button class="icon-button" data-action="copy-text" data-value="${escapeHtml(info.publishServer)}" title="复制推流服务器" aria-label="复制推流服务器"><i data-lucide="copy" aria-hidden="true"></i></button></div>
          <div><span>串流密钥</span><code title="${escapeHtml(info.streamKey)}">${escapeHtml(info.streamKey)}</code><button class="icon-button" data-action="copy-text" data-value="${escapeHtml(info.streamKey)}" title="复制串流密钥" aria-label="复制串流密钥"><i data-lucide="copy" aria-hidden="true"></i></button></div>
          <div><span>完整接入 URL</span><code title="${escapeHtml(info.publishUrl)}">${escapeHtml(info.publishUrl)}</code><button class="icon-button" data-action="copy-text" data-value="${escapeHtml(info.publishUrl)}" title="复制完整推流地址" aria-label="复制完整推流地址"><i data-lucide="copy" aria-hidden="true"></i></button></div>
        </div>
      </div>
      <footer class="entity-card-actions">
        <span>${room.enabled === false ? '直播间已停用，拒绝上游连接' : 'OBS / 编码器可直接推流接入'}</span>
        <div class="entity-action-btns">
          <button type="button" class="entity-text-btn" data-action="edit-room" data-id="${escapeHtml(room.id)}"><i data-lucide="pencil" aria-hidden="true"></i>编辑</button>
          <button type="button" class="entity-text-btn" data-action="toggle-room" data-id="${escapeHtml(room.id)}" data-enabled="${room.enabled === false}"><i data-lucide="power" aria-hidden="true"></i>${room.enabled === false ? '启用' : '停用'}</button>
          <button type="button" class="danger icon-button" data-action="delete-item" data-collection="rooms" data-id="${escapeHtml(room.id)}" title="删除本地直播间"><i data-lucide="trash-2" aria-hidden="true"></i></button>
        </div>
      </footer>
    </article>`;
  }).join('') || '<div class="entity-empty"><i data-lucide="radio-receiver" aria-hidden="true"></i><h3>还没有本地直播间</h3><p>创建一个本地 RTMP 直播间以接收上游推流。</p><button class="primary" type="button" data-action="create-room"><i data-lucide="plus" aria-hidden="true"></i>新建直播间</button></div>';
  bindRendererActions($('#roomCards'));
  bindCardReordering($('#roomCards'), 'rooms');
  refreshIcons();
}

function optionList(items, selected = []) {
  return (items || []).map(item => `<option value="${escapeHtml(item.id)}" ${selected.includes(item.id) ? 'selected' : ''}>${escapeHtml(item.name)} (${escapeHtml(item.id)})</option>`).join('');
}

function replaceReferenceOptions(select, items, preserveMissing = false) {
  if (!select) return;
  const currentValue = String(select.value || '');
  const exists = (items || []).some(item => String(item.id) === currentValue);
  let markup = optionList(items, exists ? [currentValue] : []);
  if (currentValue && !exists && preserveMissing) {
    markup += `<option value="${escapeHtml(currentValue)}" selected>${escapeHtml(currentValue)}（原引用已不存在）</option>`;
  }
  select.innerHTML = markup;
  if (currentValue && (exists || preserveMissing)) select.value = currentValue;
  else if (currentValue) select.value = '';
}

function renderPipelines() {
  renderPipelineFormOptions();
  renderPipelineCards();
}

function renderPipelineFormOptions() {
  replaceReferenceOptions($('#pipelineSource'), state.sources || [], Boolean(editingPipelineId));
  selectedDestinationIds = selectedDestinationIds.filter(id => findDestination(id));
  renderDestinationPicker();
  renderSelectedDestinations();
  syncLiveDelayControls();
  syncEncodingControls();
}

function pipelineStatusBucket(status) {
  if (['error', 'fallback'].includes(status)) return 'error';
  if (['running', 'starting', 'draining'].includes(status)) return 'running';
  return 'stopped';
}

function pipelineStatusIsActive(status) {
  return ['running', 'starting', 'fallback', 'draining'].includes(status);
}

function pipelineInputTypeMeta(pipeline = {}) {
  const input = pipeline.input || {};
  if (input.type === 'room') return { label: '本地直播间', icon: 'radio-receiver' };
  if (input.type === 'url') return { label: '网络流', icon: 'link' };
  if (input.type === 'file' || input.type === 'playlist') return { label: '视频素材', icon: 'file-video-2' };
  if (input.type === 'capture') {
    return input.capture && input.capture.backend === 'decklink'
      ? { label: 'DeckLink 采集', icon: 'video' }
      : { label: '采集卡', icon: 'webcam' };
  }
  if (input.type === 'scene') return { label: '画面场景', icon: 'layers-3' };
  return { label: '输入源', icon: 'radio' };
}

function compactBitrate(kbps) {
  const value = Number(kbps);
  if (!Number.isFinite(value) || value <= 0) return '--';
  if (value < 1000) return `${Math.round(value)} Kbps`;
  const mbps = value / 1000;
  const precision = mbps >= 10 ? 1 : 2;
  return `${Number(mbps.toFixed(precision))} Mbps`;
}

function pipelineMonitorSummary(pipeline = {}) {
  const outputs = (state.monitor && state.monitor.outputs || []).filter(output => (
    output.pipelineId === pipeline.id && !['disabled', 'stopped'].includes(output.status)
  ));
  const bitrateSamples = outputs
    .filter(output => output.actualBitrateAvailable)
    .map(output => Number(output.bitrateKbps))
    .filter(value => Number.isFinite(value) && value > 0);
  const fpsSamples = outputs
    .map(output => Number(output.fps))
    .filter(value => Number.isFinite(value) && value > 0);
  const totalBitrate = bitrateSamples.reduce((sum, value) => sum + value, 0);
  const lowestFps = fpsSamples.length ? Math.min(...fpsSamples) : 0;
  return {
    bitrate: bitrateSamples.length ? compactBitrate(totalBitrate) : '--',
    fps: lowestFps > 0 ? `${formatPreviewFps(lowestFps)} fps` : '--',
    activeOutputs: outputs.length,
  };
}

function pipelineMatchesCardFilters(pipeline, status, destinations) {
  if (pipelineCardFilters.status !== 'all' && pipelineStatusBucket(status) !== pipelineCardFilters.status) return false;
  const query = pipelineCardFilters.query.trim().toLocaleLowerCase('zh-CN');
  if (!query) return true;
  const haystack = [
    pipeline.name,
    describePipelineInput(pipeline),
    pipeline.mode,
    ...destinations.flatMap(destination => [destination.name, destination.protocol]),
  ].filter(Boolean).join(' ').toLocaleLowerCase('zh-CN');
  return haystack.includes(query);
}

let pipelineTaskSummarySignature = null;

function renderPipelineTaskSummary(pipelines = []) {
  const counts = pipelines.reduce((result, pipeline) => {
    const status = pipelineRuntimeStatus(pipeline);
    result.total += 1;
    if (pipelineStatusIsActive(status)) result.active += 1;
    if (pipelineStatusBucket(status) === 'error') result.errors += 1;
    return result;
  }, { total: 0, active: 0, errors: 0 });
  const summary = $('#pipelineTaskSummary');
  if (!summary) return;
  const signature = `${counts.total}|${counts.active}|${counts.errors}`;
  if (signature === pipelineTaskSummarySignature) return;
  pipelineTaskSummarySignature = signature;
  summary.innerHTML = `
    <span><i data-lucide="layout-grid" aria-hidden="true"></i><strong>${counts.total}</strong> 个任务</span>
    <span class="is-running"><i data-lucide="radio" aria-hidden="true"></i><strong>${counts.active}</strong> 路运行</span>
    <span class="${counts.errors ? 'is-error' : ''}"><i data-lucide="triangle-alert" aria-hidden="true"></i><strong>${counts.errors}</strong> 个异常</span>`;
}

function updatePipelineCardRuntime(pipelines = []) {
  for (const pipeline of pipelines) {
    const summary = pipelineMonitorSummary(pipeline);
    const esc = CSS.escape(pipeline.id);
    document.querySelectorAll(`[data-runtime-bitrate="${esc}"]`).forEach(el => { el.textContent = summary.bitrate; });
    document.querySelectorAll(`[data-runtime-fps="${esc}"]`).forEach(el => { el.textContent = summary.fps; });
    const message = pipelineRuntimeMessage(pipeline);
    document.querySelectorAll(`[data-pipeline-id="${esc}"] .pipeline-card-alert`).forEach(alert => {
      if (message) alert.textContent = message;
    });
  }
}

function pipelineCardMonitorElements(pipelineId) {
  const escaped = CSS.escape(String(pipelineId || ''));
  const frames = Array.from(document.querySelectorAll(`[data-monitor-pipeline-id="${escaped}"]`));
  const images = Array.from(document.querySelectorAll(`[data-monitor-image="${escaped}"]`));
  const placeholders = Array.from(document.querySelectorAll(`[data-monitor-placeholder="${escaped}"]`));
  const statuses = Array.from(document.querySelectorAll(`[data-monitor-status="${escaped}"]`));
  const metas = Array.from(document.querySelectorAll(`[data-monitor-meta="${escaped}"]`));
  return {
    frame: frames[0] || null,
    image: images[0] || null,
    placeholder: placeholders[0] || null,
    status: statuses[0] || null,
    meta: metas[0] || null,
    frames,
    images,
    placeholders,
    statuses,
    metas,
  };
}

function pipelineCardMonitorMessage(preview = {}) {
  if (preview.state === 'receiving') return '1 fps 实时画面监看';
  if (preview.state === 'no-signal') return '暂无输入信号';
  if (preview.state === 'failed') return preview.message || '信号监看暂不可用';
  return '正在连接输入源';
}

function renderPipelineCardMonitor(pipelineId, preview = {}) {
  const session = pipelineCardMonitorState.sessions.get(pipelineId);
  if (session) session.lastPreview = preview;
  const elements = pipelineCardMonitorElements(pipelineId);
  if (!elements.frames.length) return;
  const receiving = preview.state === 'receiving';
  const unavail = ['failed', 'no-signal'].includes(preview.state);
  const statusMsg = pipelineCardMonitorMessage(preview);
  const details = [];
  const width = Number(preview.width);
  const height = Number(preview.height);
  const bitrate = Number(preview.bitrateKbps);
  if (width > 0 && height > 0) details.push(`输入 ${width}x${height}`);
  details.push('1 fps 低负载监看');
  if (bitrate > 0) details.push(`${preview.bitrateSource === 'input' ? '输入' : '预览'} ${compactBitrate(bitrate)}`);
  const metaText = details.join(' / ');

  elements.frames.forEach(f => {
    f.classList.toggle('is-receiving', receiving);
    f.classList.toggle('is-unavailable', unavail);
  });
  elements.images.forEach(img => { img.hidden = !receiving; });
  elements.placeholders.forEach(ph => { ph.hidden = receiving; });
  elements.statuses.forEach(st => { st.textContent = statusMsg; });
  elements.metas.forEach(mt => { mt.textContent = metaText; });
}

function clearPipelineCardMonitorPoll(session) {
  if (session && session.pollTimer) clearTimeout(session.pollTimer);
  if (session) session.pollTimer = null;
}

async function pollPipelineCardMonitor(pipelineId, session) {
  if (pipelineCardMonitorState.sessions.get(pipelineId) !== session || !session.id) return;
  try {
    const preview = await api(`/api/previews/${encodeURIComponent(session.id)}`);
    if (pipelineCardMonitorState.sessions.get(pipelineId) !== session) return;
    renderPipelineCardMonitor(pipelineId, preview);
    if (['failed', 'no-signal'].includes(preview.state)) {
      session.failedStreak = (session.failedStreak || 0) + 1;
      if (session.failedStreak >= 3) {
        releasePipelineCardMonitor(pipelineId).finally(pumpPipelineCardMonitors);
        return;
      }
    } else {
      session.failedStreak = 0;
    }
  } catch (error) {
    if (pipelineCardMonitorState.sessions.get(pipelineId) !== session) return;
    renderPipelineCardMonitor(pipelineId, { state: 'failed', message: friendlyPipelineError(error.message) });
    session.pollTimer = setTimeout(() => {
      if (pipelineCardMonitorState.sessions.get(pipelineId) !== session) return;
      releasePipelineCardMonitor(pipelineId).finally(pumpPipelineCardMonitors);
    }, 10_000);
    return;
  }
  session.pollTimer = setTimeout(() => pollPipelineCardMonitor(pipelineId, session), 1500);
}

function attachCardMonitor(pipelineId, session) {
  if (!session?.id) return;
  const current = () => pipelineCardMonitorState.sessions.get(pipelineId) === session;
  function paint() {
    if (!current()) return;
    const image=session.reader;
    if (image.naturalWidth && !document.hidden) {
      const canvas=session.canvas;
      canvas.width= Math.min(480,image.naturalWidth);
      canvas.height=Math.max(1,Math.round(canvas.width*image.naturalHeight/image.naturalWidth));
      canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
      session.frame=canvas.toDataURL('image/jpeg',0.84);
    }
    if(session.frame) for(const target of pipelineCardMonitorElements(pipelineId).images){
      if(target.closest('.view.active') && target.getAttribute('src')!==session.frame) target.src=session.frame;
    }
  }
  if(!session.reader){
    const image=session.reader=new Image();
    session.canvas=document.createElement('canvas');
    const url='/api/previews/'+encodeURIComponent(session.id)+'/stream?format=mjpeg&monitor=1';
    watchMonitorImage(image,current,()=>releasePipelineCardMonitor(pipelineId).finally(pumpPipelineCardMonitors));
    image.addEventListener('load',paint,{once:true});
    image.src=url;
    session.paintTimer=setInterval(paint,1000);
  }
  if(session.frame)for(const target of pipelineCardMonitorElements(pipelineId).images){
    if(target.closest('.view.active') && target.getAttribute('src')!==session.frame)target.src=session.frame;
  }
  if(session.lastPreview)renderPipelineCardMonitor(pipelineId,session.lastPreview);
}

function pipelineMonitorRequest(pipeline) {
  const running = runningStudioPipelines(state.pipelines, state.monitor).some(item => item.id === pipeline.id);
  if(running)return createProgramPreviewRequest(pipeline.id);
  const request=createPipelineInputPreviewRequest(pipeline);
  if(pipeline.input?.type==='scene')request.sceneRevision=findScene(pipeline.input.sceneId)?.updatedAt;
  return request;
}

// Capture handoff is temporary. Retry only while this caller still owns the view.
async function requestCapturePreview(url, options, current, attempts) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await api(url, options);
    } catch (error) {
      if (!/采集接口正在交接/.test(error.message) || attempt >= attempts || !current()) throw error;
      const delay = Math.min(2200, 180 * 2 ** attempt) + Math.random() * 180;
      await new Promise(resolve => setTimeout(resolve, delay));
      if (!current()) throw error;
    }
  }
}

async function startPipelineCardMonitor(pipelineId) {
  if (pipelineCardMonitorState.sessions.has(pipelineId) || pipelineCardMonitorState.suspended.has(pipelineId)) return;
  const pipeline = (state && state.pipelines || []).find(item => item.id === pipelineId);
  if (!pipeline) return;
  const request = pipelineMonitorRequest(pipeline);
  const session = { id: '', pollTimer: null, starting: true, requestKey: JSON.stringify(request) };
  pipelineCardMonitorState.sessions.set(pipelineId, session);
  renderPipelineCardMonitor(pipelineId, { state: 'connecting' });
  try {
    const preview = await requestCapturePreview('/api/previews?format=mjpeg', {
      method: 'POST',
      body: JSON.stringify({ ...request, format: 'mjpeg', monitor: true }),
    }, () => pipelineCardMonitorState.sessions.get(pipelineId) === session, 12);
    if (pipelineCardMonitorState.sessions.get(pipelineId) !== session) {
      session.starting = false;
      await api(`/api/previews/${encodeURIComponent(preview.id)}/stop`, { method: 'POST', body: '{}' }).catch(() => {});
      return;
    }
    session.id = preview.id;
    session.starting = false;
    attachCardMonitor(pipelineId, session);
    renderPipelineCardMonitor(pipelineId, preview);
    pollPipelineCardMonitor(pipelineId, session);
  } catch (error) {
    session.starting = false;
    renderPipelineCardMonitor(pipelineId, {
      state: /未检测到输入|没有可用|不存在/.test(error.message) ? 'no-signal' : 'failed',
      message: /直连采集/.test(error.message) ? '直连采集占用设备，停止任务后可监看' : friendlyPipelineError(error.message),
    });
    session.pollTimer = setTimeout(() => {
      if (pipelineCardMonitorState.sessions.get(pipelineId) !== session) return;
      pipelineCardMonitorState.sessions.delete(pipelineId);
      pumpPipelineCardMonitors();
    }, 10_000);
  }
}

async function releasePipelineCardMonitor(pipelineId) {
  const session = pipelineCardMonitorState.sessions.get(pipelineId);
  if (!session) return;
  pipelineCardMonitorState.sessions.delete(pipelineId);
  clearInterval(session.paintTimer);
  session.reader?.cancelMonitor?.();
  session.reader?.removeAttribute('src');
  clearPipelineCardMonitorPoll(session);
  const deadline = Date.now() + 5_000;
  while (session.starting && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  clearPipelineCardMonitorPoll(session);
  const elements = pipelineCardMonitorElements(pipelineId);
  elements.images.forEach(img => {
    img.removeAttribute('src');
    img.hidden = true;
  });
  if (session.id) {
    await api(`/api/previews/${encodeURIComponent(session.id)}/stop`, { method: 'POST', body: '{}' }).catch(() => {});
  }
}

function releaseAllPipelineCardMonitors() {
  const ids = Array.from(pipelineCardMonitorState.sessions.keys());
  pipelineCardMonitorState.visible.clear();
  for (const id of ids) releasePipelineCardMonitor(id);
}

function pumpPipelineCardMonitors() {
  if ($('#studioSwitcherDialog')?.open || $('#inputPreviewDialog')?.open) return;
  const active = pipelineCardMonitorState.sessions.size;
  if (active >= pipelineCardMonitorState.maxActive) return;
  const candidates = Array.from(pipelineCardMonitorState.visible).filter(id => !pipelineCardMonitorState.sessions.has(id) && !pipelineCardMonitorState.suspended.has(id));
  for (const id of candidates.slice(0, pipelineCardMonitorState.maxActive - active)) startPipelineCardMonitor(id);
}

function syncPipelineCardMonitors() {
  const frames = $$('.view.active [data-monitor-pipeline-id]');
  const pool=pipelineCardMonitorState;
  const preferred=frames.filter(f=>{
    const box=f.getBoundingClientRect();
    return box.bottom>0 && box.top<window.innerHeight;
  }).map(f=>f.dataset.monitorPipelineId);
  const known=new Set(state.pipelines.map(p=>p.id));
  const wanted=[...new Set([...preferred,...pool.visible,...frames.map(f=>f.dataset.monitorPipelineId)])]
    .filter(id=>known.has(id)).slice(0,pool.maxActive);
  pool.visible=new Set(wanted);
  for(const [id,session] of pool.sessions){
    const pipeline=state.pipelines.find(p=>p.id===id);
    if(!pool.visible.has(id)||!pipeline||session.requestKey!==JSON.stringify(pipelineMonitorRequest(pipeline))){
      releasePipelineCardMonitor(id).finally(pumpPipelineCardMonitors);
    }else attachCardMonitor(id,session);
  }
  pumpPipelineCardMonitors();
}

function renderPipelineCards() {
  queueMicrotask(syncAudioMarks);
  if (cardReorderState.collection === 'pipelines') return;
  const switchableIds = new Set(runningStudioPipelines(state.pipelines || [], state.monitor || {}).map(item => item.id));
  const pipelines = state.pipelines || [];
  renderPipelineTaskSummary(pipelines);
  const visiblePipelines = pipelines.filter(pipeline => {
    const destinations = (pipeline.destinationIds || []).map(id => findDestination(id)).filter(Boolean);
    return pipelineMatchesCardFilters(pipeline, pipelineRuntimeStatus(pipeline), destinations);
  });
  const resultCount = $('#pipelineResultCount');
  if (resultCount) {
    resultCount.textContent = visiblePipelines.length === pipelines.length
      ? `共 ${pipelines.length} 个任务`
      : `显示 ${visiblePipelines.length} 个，共 ${pipelines.length} 个任务`;
  }
  const structureSignature = JSON.stringify(visiblePipelines.map(p => ({
    id: p.id,
    name: p.name,
    input: p.input,
    sourceId: p.sourceId,
    destinationIds: p.destinationIds,
    mode: p.mode,
    settings: p.settings,
    status: pipelineRuntimeStatus(p),
    statusMessage: pipelineCardStatusMessageSignature(p),
    program: state.programs && state.programs[p.id],
    switchable: switchableIds.has(p.id),
  })));
  if (pipelineCardStructureSignature === structureSignature && $('#pipelineCards')?.children.length) {
    updatePipelineCardRuntime(visiblePipelines);
    return;
  }
  pipelineCardStructureSignature = structureSignature;
  const markup = visiblePipelines.map(p => {
    const destinations = (p.destinationIds || []).map(id => (state.destinations || []).find(d => d.id === id)).filter(Boolean);
    const enabledDestinations = pipelineEnabledDestinations(p);
    const status = pipelineRuntimeStatus(p);
    const statusMessage = pipelineRuntimeMessage(p);
    const liveSettings = p.settings && p.settings.live || {};
    const delayText = liveSettings.delayEnabled
      ? `直播延时：${Number(liveSettings.delaySeconds) || 20} 秒`
      : '无直播延时';
    const program = state.programs && state.programs[p.id];
    const programDescriptor = describeProgram(program, p);
    const switchable = switchableIds.has(p.id);
    const resolution = p.settings?.video?.outputResolution || '1920x1080';
    const fps = p.settings?.video?.fps || '59.94';
    const outputCount = enabledDestinations.length;
    const processing = visualProcessingActive(p.settings || {}) ? '画面叠加' : '';
    const relayMode = (p.mode || 'shared-relay') === 'shared-relay' ? '共享转推' : '独立输出';
    const inputMeta = pipelineInputTypeMeta(p);
    const monitorSummary = pipelineMonitorSummary(p);
    const active = pipelineStatusIsActive(status);
    const destinationTags = destinations.length
      ? destinations.slice(0, 3).map(destination => {
          const tUrl = destinationTarget(destination);
          return `<button type="button" class="pipeline-destination-tag ${destination.enabled === false ? 'is-disabled' : ''}" data-action="edit-destination" data-id="${escapeHtml(destination.id)}" title="点击配置输出目标：${escapeHtml(destination.name)} (${escapeHtml(tUrl || '')})">${escapeHtml(destination.name)}<small>${escapeHtml((destination.protocol || 'rtmp').toUpperCase())}</small></button>`;
        }).join('')
      : '<span class="pipeline-destination-empty">未配置输出平台</span>';
    const destinationOverflow = destinations.length > 3
      ? `<button class="pipeline-destination-more" data-action="toggle-pipeline-destinations" data-id="${escapeHtml(p.id)}" type="button" title="展开全部输出平台" aria-label="展开全部 ${destinations.length} 个输出平台" aria-expanded="false"><i data-lucide="chevron-down" aria-hidden="true"></i></button>`
      : '';
    const primaryAction = active
      ? `<button class="pipeline-primary-control is-stop" data-action="stop-pipeline" data-id="${escapeHtml(p.id)}" type="button" title="停止推流" aria-label="停止 ${escapeHtml(p.name)}"><i data-lucide="square" aria-hidden="true"></i><span>停止</span></button>`
      : `<button class="pipeline-primary-control is-start" data-action="start-pipeline" data-id="${escapeHtml(p.id)}" type="button" title="启动推流" aria-label="启动 ${escapeHtml(p.name)}"><i data-lucide="play" aria-hidden="true"></i><span>启动</span></button>`;

    return `<article class="pipeline-task-card ${escapeHtml(status)}" data-pipeline-id="${escapeHtml(p.id)}" data-order-id="${escapeHtml(p.id)}">
      <div class="pipeline-card-preview" data-monitor-pipeline-id="${escapeHtml(p.id)}">
        <img class="pipeline-card-monitor-image" data-monitor-image="${escapeHtml(p.id)}" alt="" draggable="false" hidden>
        <div class="pipeline-card-preview-top">
          <span class="pipeline-card-state"><i aria-hidden="true"></i>${escapeHtml(pipelineStatusLabel(status))}</span>
          <div class="pipeline-card-preview-actions">
            <span class="pipeline-card-output-count"><i data-lucide="radio-tower" aria-hidden="true"></i>${outputCount} 路输出</span>
            <button class="pipeline-preview-open-button icon-button" data-action="preview-pipeline" data-id="${escapeHtml(p.id)}" type="button" title="放大预览" aria-label="放大预览 ${escapeHtml(p.name)}"><i data-lucide="maximize-2" aria-hidden="true"></i></button>
            <button class="card-reorder-handle" type="button" aria-label="拖动调整 ${escapeHtml(p.name)} 的位置" title="拖动排序"><i data-lucide="grip-vertical" aria-hidden="true"></i></button>
          </div>
        </div>
        <div class="pipeline-card-preview-trigger" aria-hidden="true">
          <span class="pipeline-card-monitor-placeholder" data-monitor-placeholder="${escapeHtml(p.id)}">
            <i data-lucide="${inputMeta.icon}" aria-hidden="true"></i>
            <strong data-monitor-status="${escapeHtml(p.id)}">正在等待监看</strong>
            <small>${escapeHtml(inputMeta.label)}</small>
          </span>
        </div>
        <div class="pipeline-card-preview-meta">
          <span data-monitor-meta="${escapeHtml(p.id)}"><i data-lucide="video" aria-hidden="true"></i>${escapeHtml(resolution)} / ${escapeHtml(fps)} fps</span>
          ${processing ? '<span>' + escapeHtml(processing) + '</span>' : ''}
        </div>
      </div>

      <div class="pipeline-card-body">
        <div class="pipeline-card-title-row">
          <div>
            <h3>${escapeHtml(p.name)}</h3>
            <p title="${escapeHtml(describePipelineInput(p))}">${escapeHtml(describePipelineInput(p))}</p>
          </div>
          <button class="program-refresh-button icon-button" data-action="refresh-program" data-id="${escapeHtml(p.id)}" type="button" title="刷新当前播出内容" aria-label="刷新 ${escapeHtml(p.name)} 的当前播出内容"><i data-lucide="refresh-cw" aria-hidden="true"></i></button>
        </div>
        ${statusMessage ? `<p class="pipeline-card-alert">${escapeHtml(statusMessage)}</p>` : ''}
        <div class="pipeline-card-tags" aria-label="任务配置摘要">
          <span>${escapeHtml(relayMode)}</span>
          <span>${escapeHtml(delayText)}</span>
          ${processing ? '<span>' + escapeHtml(processing) + '</span>' : ''}
        </div>
        <div class="pipeline-card-destinations" aria-label="输出平台">${destinationTags}${destinationOverflow}</div>
        <div class="pipeline-card-program">
          <span>当前播出</span>
          <strong>${escapeHtml(programDescriptor.title)}</strong>
          <small title="${escapeHtml(programDescriptor.source)}">${escapeHtml(programDescriptor.source)}</small>
        </div>
      </div>

      <footer class="pipeline-card-footer">
        <div class="pipeline-card-live-metrics" aria-label="实时输出指标">
          <span><strong data-runtime-bitrate="${escapeHtml(p.id)}">${escapeHtml(monitorSummary.bitrate)}</strong><small>实时总码率</small></span>
          <span><strong data-runtime-fps="${escapeHtml(p.id)}">${escapeHtml(monitorSummary.fps)}</strong><small>最低输出帧率</small></span>
        </div>
        <div class="pipeline-card-actions">
          ${primaryAction}
          <button class="icon-button" data-action="edit-pipeline" data-id="${escapeHtml(p.id)}" type="button" title="${active ? '查看任务（运行中只读）' : '修改任务'}" aria-label="${active ? '查看' : '修改'} ${escapeHtml(p.name)}"><i data-lucide="pencil" aria-hidden="true"></i></button>
          <button class="icon-button" data-action="duplicate-pipeline" data-id="${escapeHtml(p.id)}" type="button" title="复制任务" aria-label="复制 ${escapeHtml(p.name)}"><i data-lucide="copy" aria-hidden="true"></i></button>
          <button class="pipeline-switcher-button icon-button" data-action="open-studio-switcher" data-id="${escapeHtml(p.id)}" type="button" ${switchable ? '' : 'disabled'} title="${switchable ? '打开画面切换台' : '共享转推任务运行后可打开切换台'}" aria-label="打开 ${escapeHtml(p.name)} 的画面切换台"><i data-lucide="arrow-right-left" aria-hidden="true"></i></button>
          <button class="danger icon-button" data-action="delete-item" data-collection="pipelines" data-id="${escapeHtml(p.id)}" type="button" title="删除任务" aria-label="删除 ${escapeHtml(p.name)}" ${active ? 'disabled' : ''}><i data-lucide="trash-2" aria-hidden="true"></i></button>
        </div>
      </footer>
    </article>`;
  }).join('') || `<div class="pipeline-card-empty">
    <i data-lucide="radio-tower" aria-hidden="true"></i>
    <h3>${pipelines.length ? '没有匹配筛选条件的任务' : '还没有分发任务'}</h3>
    <p>${pipelines.length ? '调整状态筛选或清空搜索关键词后查看全部任务。' : '创建一条任务即可配置输入源、视频编码和多个输出目标。'}</p>
    ${pipelines.length ? '' : '<button class="primary" type="button" data-action="create-pipeline"><i data-lucide="plus" aria-hidden="true"></i>新建任务</button>'}
  </div>`;
  replaceContainerHtmlPreservingFocus($('#pipelineCards'), markup);
  bindRendererActions($('#pipelineCards'));
  bindCardReordering($('#pipelineCards'), 'pipelines');
  refreshIcons();
  syncPipelineCardMonitors();
}

document.addEventListener('click', async event => {
  const btn = event.target.closest('[data-bind-target]');
  if (!btn || btn.disabled) return;
  event.preventDefault();
  event.stopPropagation();
  btn.disabled = true;
  try {
    const destinationId = btn.dataset.bindTarget;
    let id = btn.dataset.boundTask;
    const attach = !id;
    const name = state.destinations.find(d => d.id === destinationId)?.name;
    if (attach) {
      const live = (state.monitor?.activePipelines || []).filter(t => ['running','fallback'].includes(t.status));
      const tasks = state.pipelines.filter(t => live.some(x => x.pipelineId === t.id));
      if (!tasks.length) return uiAlert('当前没有在播的分发任务');
      const dialog = document.createElement('dialog');
      dialog.style.cssText = 'width:min(420px,92vw);padding:24px;border:1px solid var(--line);border-radius:16px;color:inherit;background:var(--panel,Canvas)';
      dialog.innerHTML = '<form method="dialog" style="display:grid;gap:18px"><strong>关联分发任务 · '+escapeHtml(name)+'</strong><select required><option value="">请选择在播任务</option></select><div style="display:flex;justify-content:flex-end;gap:8px"><button formnovalidate value="cancel">取消</button><button class="primary" value="ok">确认关联并推流</button></div></form>';
      const picker = dialog.querySelector('select');
      for (const t of tasks) picker.add(new Option(t.name,t.id));
      document.body.append(dialog);
      await new Promise(resolve => { dialog.onclose = resolve; dialog.showModal(); });
      id = picker.value;
      dialog.remove();
      if (dialog.returnValue !== 'ok' || !id) return;
    } else if (!await uiConfirm('取消“'+name+'”与“'+state.pipelines.find(t=>t.id===id)?.name+'”的关联？该目标将停止推流。','取消关联',true,'确认取消关联')) return;
    await api('/api/pipelines/'+encodeURIComponent(id)+'/bind-target',{method:'POST',body:JSON.stringify({destinationId,attach})});
    await loadState();
  } catch (error) { uiAlert(error.message); }
  finally { btn.disabled = false; }
},true);

function renderDestinations() {
  if (cardReorderState.collection === 'destinations') return;
  const destinations = state.destinations || [];
  const pipelines = state.pipelines || [];
  const enabledCount = destinations.filter(destination => destination.enabled !== false).length;
  if ($('#destinationBoardSummary')) $('#destinationBoardSummary').textContent = `${destinations.length} 个目标 · ${enabledCount} 个已启用`;
  $('#destinationCards').innerHTML = destinations.map((d, idx) => {
    const target = destinationTarget(d);
    const enabled = d.enabled !== false;
    const protocol = String(d.protocol || 'rtmp').toUpperCase();
    const urlParts = String(target || '').match(/^[a-z0-9]+:\/\/([^/]+)(?:\/([^/]+))?(?:\/(.+))?$/i);
    const hostBadge = urlParts && urlParts[1] ? urlParts[1] : (d.server || 'LOCAL');
    const streamBadge = urlParts && (urlParts[3] || urlParts[2]) ? [urlParts[2], urlParts[3]].filter(Boolean).join('/') : (d.streamKey || 'STREAM');
    const boundPipelines = pipelines.filter(p => (p.destinationIds || []).includes(d.id));
    const liveBound = boundPipelines.some(p => pipelineStatusIsActive(pipelineRuntimeStatus(p)));
    const boundMarkup = boundPipelines.length
      ? boundPipelines.map(p => {
          const pActive = pipelineStatusIsActive(pipelineRuntimeStatus(p));
          return `<button type="button" class="endpoint-bound-pill ${pActive ? 'is-live' : ''}" data-action="edit-pipeline" data-id="${escapeHtml(p.id)}" title="点击跳转到分发任务：${escapeHtml(p.name)}"><i></i>${escapeHtml(p.name)}</button><button type="button" class="endpoint-bound-pill" data-bind-target="${escapeHtml(d.id)}" data-bound-task="${escapeHtml(p.id)}">取消关联</button>`;
        }).join('')
      : `<button type="button" class="endpoint-bound-pill" data-bind-target="${escapeHtml(d.id)}" ${enabled ? '' : 'disabled'}>＋ 关联分发任务</button>`;

    return `<article class="entity-control-card output-target-card ${enabled ? 'enabled' : 'disabled'} ${liveBound ? 'is-streaming' : ''}" data-order-id="${escapeHtml(d.id)}">
      <header class="entity-card-topbar">
        <div class="entity-card-badges">
          <span class="entity-slot-code">EP-0${idx + 1}</span>
          <span class="entity-proto-tag">${escapeHtml(protocol)} ENDPOINT</span>
        </div>
        <div class="entity-card-topbar-actions">
          <span class="entity-card-status"><i aria-hidden="true"></i>${liveBound ? '推流输出中' : enabled ? '已启用 · 待命' : '已停用'}</span>
          <button class="card-reorder-handle" type="button" aria-label="拖动调整 ${escapeHtml(d.name)} 的位置" title="拖动排序"><i data-lucide="grip-vertical" aria-hidden="true"></i></button>
        </div>
      </header>
      <div class="entity-card-body">
        <div class="entity-card-title">
          <div>
            <h3>${escapeHtml(d.name)}</h3>
            <p>协议 <code>${escapeHtml(protocol)}</code> · 主机 <code>${escapeHtml(hostBadge)}</code></p>
          </div>
        </div>
        <div class="endpoint-spec-well">
          <div class="endpoint-spec-row"><span>服务器主机</span><code>${escapeHtml(hostBadge)}</code></div>
          <div class="endpoint-spec-row"><span>应用与流路径</span><code>${escapeHtml(streamBadge)}</code></div>
          <div class="endpoint-spec-row"><span>关联分发任务</span><div class="endpoint-bound-list">${boundMarkup}</div></div>
        </div>
        <div class="entity-target-address">
          <div class="entity-target-address-head"><span>完整推流地址</span></div>
          <div class="entity-joined-url">
            <code title="${escapeHtml(target || '')}">${escapeHtml(target || '未填写地址')}</code>
            ${target ? `<button class="entity-url-copy-btn" type="button" data-action="copy-text" data-value="${escapeHtml(target)}" title="复制目标地址"><i data-lucide="copy" aria-hidden="true"></i>复制</button>` : ''}
          </div>
        </div>
      </div>
      <footer class="entity-card-actions">
        <span>${enabled ? '允许接入分发链路' : '已禁用，不建立远端连接'}</span>
        <div class="entity-action-btns">
          <button type="button" class="entity-text-btn" data-action="edit-destination" data-id="${escapeHtml(d.id)}"><i data-lucide="pencil" aria-hidden="true"></i>编辑配置</button>
          <button type="button" class="entity-text-btn" data-action="toggle-destination" data-id="${escapeHtml(d.id)}" data-enabled="${d.enabled === false}"><i data-lucide="power" aria-hidden="true"></i>${enabled ? '停用' : '启用'}</button>
          <button class="danger icon-button" data-action="delete-item" data-collection="destinations" data-id="${escapeHtml(d.id)}" title="删除输出目标" aria-label="删除 ${escapeHtml(d.name)}"><i data-lucide="trash-2" aria-hidden="true"></i></button>
        </div>
      </footer>
    </article>`;
  }).join('') || '<div class="entity-empty"><i data-lucide="send" aria-hidden="true"></i><h3>还没有输出目标</h3><p>添加直播平台或 SRT 端点后即可用于任务编排。</p><button class="primary" type="button" data-action="create-destination"><i data-lucide="plus" aria-hidden="true"></i>新建输出目标</button></div>';
  bindRendererActions($('#destinationCards'));
  bindCardReordering($('#destinationCards'), 'destinations');
  refreshIcons();
}

function renderMonitor(monitor) {
  const outputs = monitor.outputs || [];
  const markup = outputs.map(o => {
    const targetFps = Number(o.targetFps || 0);
    const bitrateText = formatActualBitrate(o);
    const dropCountText = formatEstimatedNetworkDropCount(o);
    const dropRateText = formatEstimatedNetworkDropRate(o);
    const transportShortfallPercent = finiteMetric(o.transportShortfallPercent, { max: 100 });
    const encoderSpeed = finiteMetric(o.encoderSpeed ?? (o.metrics && o.metrics.speed));
    const encodingMode = o.encodingMode;
    const encoderWarning = hasEncoderPerformanceWarning(o);
    const fpsText = displayFpsValue(o, targetFps);
    const displayStatus = ['fallback', 'draining'].includes(o.pipelineStatus) ? o.pipelineStatus : o.status;
    const statusText = pipelineStatusLabel(displayStatus);
    return `<article class="monitor-card ${['disabled', 'stopped'].includes(o.status) ? 'is-disabled' : ''}">
    <header>
      <h3>${escapeHtml((o.destination && o.destination.name) || o.id)}</h3>
      <div class="monitor-card-actions">
        <button class="monitor-detail-button" type="button" data-action="monitor-detail" data-id="${escapeHtml(o.id)}" data-monitor-detail="${escapeHtml(o.id)}">详情</button>
        <span class="badge ${escapeHtml(displayStatus)}">${escapeHtml(statusText)}</span>
      </div>
    </header>
    <p>${escapeHtml(o.pipelineName || '')} · ${escapeHtml(o.sourceName || '')}</p>
    <div class="monitor-grid">
      <div class="kv"><span>实际输出码率</span><strong>${escapeHtml(bitrateText)}</strong></div>
      <div class="kv"><span>FPS</span><strong>${escapeHtml(fpsText)}</strong></div>
      <div class="kv"><span>实际编码</span><strong>${escapeHtml(encodingModeLabel(encodingMode))}</strong></div>
      <div class="kv"><span>估算网络丢帧数</span><strong>${escapeHtml(dropCountText)}</strong></div>
      <div class="kv"><span>估算网络丢帧率</span><strong>${escapeHtml(dropRateText)}</strong></div>
      <div class="kv"><span>运行时长</span><strong>${escapeHtml(o.uptime || '00:00:00')}</strong></div>
    </div>
    ${o.pipelineStatus !== 'fallback' && o.actualBitrateAvailable && transportShortfallPercent >= bitrateWarningThresholdPercent() ? `<p class="error">实际发送低于固定码率 ${transportShortfallPercent.toFixed(1)}%，可能存在带宽不足或传输丢包</p>` : ''}
    ${encoderWarning ? `<p class="warning">编码性能不足，当前速度 ${encoderSpeed.toFixed(2)}x</p>` : ''}
    ${o.pipelineStatus === 'fallback' ? `<p class="warning">${escapeHtml(o.pipelineMessage || '输入信号不可用，正在推送黑屏和静音并等待恢复')}</p>` : ''}
    <div class="output-chart-wrap">
      <canvas data-output-chart="${escapeHtml(o.id)}" width="640" height="220" aria-label="${escapeHtml((o.destination && o.destination.name) || o.id)} 码率和帧率折线图"></canvas>
    </div>
    ${o.lastError ? `<p class="error">${escapeHtml(o.lastError)}</p>` : ''}
  </article>`;
  }).join('') || '<div class="panel"><p>暂无运行中的输出。启动分发任务后，这里会显示每路输出的实际输出码率、FPS 和估算网络丢帧。</p></div>';
  replaceContainerHtmlPreservingFocus($('#monitorCards'), markup);
  outputs.forEach(o => {
    const canvas = document.querySelector(`[data-output-chart="${CSS.escape(o.id)}"]`);
    if (canvas) drawOutputBitrateChart(canvas, o.history || [], o, monitor.range || {});
  });
  $$('[data-monitor-detail]').forEach(button => button.addEventListener('click', () => openMonitorDetail(button.dataset.monitorDetail)));
  refreshIcons();
}

function displayFpsValue(output, targetFps = 0) {
  const current = Number(output && output.fps);
  const legacy = Number(output && output.recentMeasuredFps);
  const hasCurrent = Boolean(output) && output.fps != null && Number.isFinite(current) && current >= 0;
  let value = hasCurrent
    ? current
    : (Number.isFinite(legacy) && legacy > 0 ? legacy : 0);
  if (targetFps && Math.abs(value - Number(targetFps)) <= 0.1) value = Number(targetFps);
  if (targetFps && !Number.isInteger(Number(targetFps))) return value.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
  return value.toFixed(1);
}

function formatTimeLabel(timestamp) {
  return new Date(timestamp).toLocaleTimeString('zh-CN', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function niceBitrateScale(value) {
  const rawMax = Math.max(1000, Math.ceil((Number(value) || 0) * 1.08));
  const candidates = [100, 200, 250, 500, 750, 1000, 1500, 2000, 2500, 5000, 7500, 10000, 15000, 20000, 25000, 50000];
  const step = candidates.find(candidate => Math.ceil(rawMax / candidate) <= 7) || 50000;
  const max = Math.max(step, Math.ceil(rawMax / step) * step);
  const ticks = [];
  for (let value = 0; value <= max; value += step) ticks.push(value);
  return { max, step, ticks };
}

function niceFpsScale(value) {
  const rawMax = Math.max(30, Number(value) || 0);
  const step = rawMax <= 30 ? 5 : rawMax <= 60 ? 10 : rawMax <= 120 ? 20 : 30;
  const max = Math.max(step, Math.ceil(rawMax / step) * step);
  const ticks = [];
  for (let value = 0; value <= max; value += step) ticks.push(value);
  return { max, step, ticks };
}

function drawBitrateAxisLabels(ctx, chart, scale) {
  ctx.fillStyle = themeColor('--ui-chart-label', '#5c6b7a');
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.font = '12px "PingFang SC", "Segoe UI Variable Text", "Noto Sans SC", sans-serif';
  for (const value of scale.ticks) {
    const y = chart.top + chart.height - (value / scale.max) * chart.height;
    ctx.fillText(`${value} Kbps`, chart.left - 10, y);
  }
}

function drawFpsAxisLabels(ctx, chart, scale) {
  ctx.fillStyle = themeColor('--ui-chart-label', '#5c6b7a');
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = '12px "PingFang SC", "Segoe UI Variable Text", "Noto Sans SC", sans-serif';
  for (const value of scale.ticks) {
    const y = chart.top + chart.height - (value / scale.max) * chart.height;
    ctx.fillText(`${value} FPS`, chart.left + chart.width + 10, y);
  }
}

function chartTimeWindow(history, range = {}) {
  const points = Array.isArray(history) ? history : [];
  const rangeSec = Number(range.rangeSec || 0);
  const to = Number(range.to || range.now || Date.now());
  if (rangeSec > 0) {
    const start = Number(range.from || (to - rangeSec * 1000));
    return { start, end: Math.max(start + 1000, to) };
  }
  if (!points.length) return { start: to - 60_000, end: to };
  const start = Math.min(...points.map(point => Number(point.time) || to));
  const end = Math.max(...points.map(point => Number(point.time) || to), to);
  return { start, end: Math.max(start + 1000, end) };
}

function drawXAxisLabels(ctx, chart, timeWindow) {
  const span = Math.max(1000, timeWindow.end - timeWindow.start);
  const tickCount = Math.max(3, Math.min(7, Math.floor(chart.width / 90) + 1));
  ctx.fillStyle = themeColor('--ui-chart-label', '#5c6b7a');
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.font = '12px "PingFang SC", "Segoe UI Variable Text", "Noto Sans SC", sans-serif';
  for (let i = 0; i < tickCount; i += 1) {
    const ratio = tickCount === 1 ? 0 : i / (tickCount - 1);
    const x = chart.left + ratio * chart.width;
    const time = timeWindow.start + span * ratio;
    ctx.fillText(formatTimeLabel(time), x, chart.top + chart.height + 12);
  }
}

function pointBitrate(point) {
  if (!point || point.actualBitrateAvailable !== true) return null;
  const raw = point.bitrateKbps ?? point.bitrate;
  const value = Number(raw);
  return raw !== null && raw !== undefined && Number.isFinite(value) && value >= 0 ? value : null;
}

function pointFps(point) {
  const current = Number(point && point.fps);
  if (point && point.fps != null && Number.isFinite(current) && current >= 0) return current;
  const legacy = Number(point && point.measuredFps);
  return Number.isFinite(legacy) && legacy > 0 ? legacy : 0;
}

function prepareChartCanvas(canvas) {
  const cssWidth = Math.max(320, Math.floor(canvas.getBoundingClientRect().width || canvas.width || 560));
  const cssHeight = Math.max(160, Math.floor(Number(canvas.dataset.height) || 220));
  const ratio = window.devicePixelRatio || 1;
  if (canvas.width !== Math.floor(cssWidth * ratio) || canvas.height !== Math.floor(cssHeight * ratio)) {
    canvas.width = Math.floor(cssWidth * ratio);
    canvas.height = Math.floor(cssHeight * ratio);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  return { ctx, w: cssWidth, h: cssHeight };
}

function drawEmptyChart(ctx, chart, message) {
  ctx.fillStyle = themeColor('--ui-chart-label', '#5c6b7a');
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '13px "PingFang SC", "Segoe UI Variable Text", "Noto Sans SC", sans-serif';
  ctx.fillText(message, chart.left + chart.width / 2, chart.top + chart.height / 2);
}

function drawChartSeries(ctx, points, chart, timeWindow, scale, valueForPoint, color) {
  const timeSpan = Math.max(1000, timeWindow.end - timeWindow.start);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.5;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  let penDown = false;
  let validCount = 0;
  let hasLine = false;
  let onlyPoint = null;
  for (const point of points) {
    const rawValue = valueForPoint(point);
    const value = Number(rawValue);
    if (rawValue === null || rawValue === undefined || !Number.isFinite(value)) {
      penDown = false;
      continue;
    }
    const rawTime = Number(point.time);
    const pointTime = Number.isFinite(rawTime) ? rawTime : timeWindow.end;
    const coordinate = {
      x: chart.left + Math.max(0, Math.min(1, (pointTime - timeWindow.start) / timeSpan)) * chart.width,
      y: chart.top + chart.height - (Math.max(0, value) / scale.max) * chart.height,
    };
    validCount += 1;
    onlyPoint = coordinate;
    if (!penDown) {
      ctx.moveTo(coordinate.x, coordinate.y);
      penDown = true;
    } else {
      ctx.lineTo(coordinate.x, coordinate.y);
      hasLine = true;
    }
  }
  if (hasLine) ctx.stroke();
  if (validCount === 1 && onlyPoint) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(onlyPoint.x, onlyPoint.y, 4, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawChartLegend(ctx, chart) {
  const items = [
    { label: '实际输出码率 Kbps', color: '#2388ff' },
    { label: 'FPS', color: '#19a974' },
  ];
  let x = chart.left;
  ctx.font = '12px "PingFang SC", "Segoe UI Variable Text", "Noto Sans SC", sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  for (const item of items) {
    ctx.strokeStyle = item.color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x, 17);
    ctx.lineTo(x + 18, 17);
    ctx.stroke();
    ctx.fillStyle = themeColor('--ui-chart-label', '#5c6b7a');
    ctx.fillText(item.label, x + 24, 17);
    x += item.label === '实际输出码率 Kbps' ? 150 : 110;
  }
}

function smoothBitratePoints(points, windowSize = 5) {
  const values = points.map(pointBitrate);
  const smoothed = values.map((value, index) => {
    if (value === null) return null;
    let sum = 0;
    let count = 0;
    for (let cursor = Math.max(0, index - windowSize + 1); cursor <= index; cursor += 1) {
      const sample = values[cursor];
      if (sample !== null) {
        sum += sample;
        count += 1;
      }
    }
    return count > 0 ? sum / count : null;
  });
  return points.map((point, index) => {
    if (smoothed[index] === null) return point;
    return { ...point, bitrateKbps: smoothed[index] };
  });
}

function drawOutputBitrateChart(canvas, history, output = {}, range = {}) {
  if (!canvas) return;
  const { ctx, w, h } = prepareChartCanvas(canvas);
  const points = Array.isArray(history) ? history : [];
  const bitratePoints = smoothBitratePoints(points);
  const chart = { left: 82, top: 38, right: 66, bottom: 48 };
  chart.width = w - chart.left - chart.right;
  chart.height = h - chart.top - chart.bottom;
  const bitrateValues = bitratePoints.map(pointBitrate).filter(Number.isFinite);
  const bitrateScale = niceBitrateScale(Math.max(0, ...bitrateValues));
  const fpsScale = niceFpsScale(Math.max(Number(output.targetFps) || 0, ...points.map(pointFps)));
  const timeWindow = chartTimeWindow(points, range);

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = themeColor('--ui-chart-surface', '#ffffff');
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = themeColor('--ui-chart-grid', '#dde7ef');
  ctx.lineWidth = 1;
  for (const value of bitrateScale.ticks) {
    const y = chart.top + chart.height - (value / bitrateScale.max) * chart.height;
    ctx.beginPath();
    ctx.moveTo(chart.left, y);
    ctx.lineTo(chart.left + chart.width, y);
    ctx.stroke();
  }
  ctx.strokeStyle = themeColor('--ui-chart-axis', '#c8d6e4');
  ctx.beginPath();
  ctx.moveTo(chart.left, chart.top);
  ctx.lineTo(chart.left, chart.top + chart.height);
  ctx.lineTo(chart.left + chart.width, chart.top + chart.height);
  ctx.lineTo(chart.left + chart.width, chart.top);
  ctx.stroke();
  drawBitrateAxisLabels(ctx, chart, bitrateScale);
  drawFpsAxisLabels(ctx, chart, fpsScale);
  drawXAxisLabels(ctx, chart, timeWindow);
  drawChartLegend(ctx, chart);

  if (points.length) {
    drawChartSeries(ctx, bitratePoints, chart, timeWindow, bitrateScale, pointBitrate, '#2388ff');
    drawChartSeries(ctx, points, chart, timeWindow, fpsScale, pointFps, '#19a974');
  } else {
    drawEmptyChart(ctx, chart, '该时间段暂无监控数据');
  }
}

function monitorQuery(historyMode = 'persistent') {
  const params = new URLSearchParams();
  if (monitorRangeSec > 0) params.set('rangeSec', String(monitorRangeSec));
  params.set('history', historyMode);
  return `?${params.toString()}`;
}

function mergeLiveMonitorSnapshot(previous = {}, live = {}, rangeSec = 900) {
  const previousById = new Map((previous.outputs || []).map(output => [output.id, output]));
  const now = Number(live.range && (live.range.now || live.range.to)) || Date.now();
  const seconds = Math.max(1, Number(rangeSec) || 900);
  const minTime = now - seconds * 1000;
  const outputs = (live.outputs || []).map(output => {
    const previousOutput = previousById.get(output.id) || {};
    const pointsByTime = new Map((previousOutput.history || [])
      .filter(point => Number(point.time) >= minTime && Number(point.time) <= now)
      .map(point => [Number(point.time), { ...point }]));
    if (!['disabled', 'stopped'].includes(output.status)) {
      pointsByTime.set(now, {
        time: now,
        bitrateKbps: output.actualBitrateAvailable ? Number(output.bitrateKbps) : null,
        actualBitrateAvailable: Boolean(output.actualBitrateAvailable),
        actualBitrateStatus: output.actualBitrateStatus || 'unavailable',
        fps: Number(output.fps) || 0,
        measuredFps: Number(output.recentMeasuredFps) || Number(output.fps) || 0,
      });
    }
    const history = Array.from(pointsByTime.values())
      .sort((left, right) => Number(left.time) - Number(right.time))
      .slice(-1200);
    return { ...previousOutput, ...output, history };
  });
  return {
    ...previous,
    ...live,
    outputs,
    range: {
      ...(previous.range || {}),
      ...(live.range || {}),
      now,
      from: minTime,
      to: now,
      rangeSec: seconds,
    },
  };
}

async function loadMonitorHistory() {
  monitorHistoryAbortController?.abort();
  const requestId = ++monitorHistoryRequestId;
  const controller = new AbortController();
  monitorHistoryAbortController = controller;
  const applyButton = $('#applyMonitorRangeBtn');
  applyButton.disabled = true;
  applyButton.setAttribute('aria-busy', 'true');
  const mode = monitorRangeSec <= 3600 ? 'memory' : 'persistent';
  try {
    const monitor = await api(`/api/monitor${monitorQuery(mode)}`, { signal: controller.signal });
    if (requestId !== monitorHistoryRequestId) return null;
    if (state) state.monitor = mergeLiveMonitorSnapshot(monitor, state.monitor || {}, monitorRangeSec);
    const current = state && state.monitor || monitor;
    renderMonitor(current);
    renderSummary();
    renderPipelineCards();
    return current;
  } finally {
    if (requestId === monitorHistoryRequestId) {
      monitorHistoryAbortController = null;
      applyButton.disabled = false;
      applyButton.removeAttribute('aria-busy');
    }
  }
}

function reportMonitorHistoryError(error) {
  if (error && error.name === 'AbortError') return;
  uiAlert(error.message);
}

function applyMonitorRange() {
  const preset = $('#monitorRangePreset').value;
  if (preset === 'custom') {
    const minutes = Math.max(1, Number($('#monitorCustomMinutes').value || 15));
    monitorRangeSec = Math.round(minutes * 60);
  } else {
    monitorRangeSec = Number(preset) || 900;
  }
  loadMonitorHistory().then(monitor => {
    if (monitor) show('monitor');
  }).catch(reportMonitorHistoryError);
}

function handleMonitorRangePresetChange({ load = true } = {}) {
  const preset = $('#monitorRangePreset').value;
  $('#monitorCustomMinutes').disabled = preset !== 'custom';
  if (load && preset !== 'custom') applyMonitorRange();
}

function monitorDetailQuery() {
  const params = new URLSearchParams();
  params.set('outputId', monitorDetailState.outputId);
  params.set('history', 'persistent');
  if (monitorDetailState.mode === 'exact') {
    params.set('from', String(monitorDetailState.from));
    params.set('to', String(monitorDetailState.to));
  } else if (monitorDetailState.rangeSec > 0) {
    params.set('rangeSec', String(monitorDetailState.rangeSec));
  }
  return `?${params.toString()}`;
}

function toDateTimeLocalValue(timestamp) {
  const date = new Date(timestamp);
  const localTime = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return localTime.toISOString().slice(0, 19);
}

function formatDateTimeLabel(timestamp) {
  return new Date(timestamp).toLocaleString('zh-CN', { hour12: false });
}

function formatMonitorRange(seconds) {
  const value = Number(seconds) || 0;
  if (value >= 86400 && value % 86400 === 0) return `最近 ${value / 86400} 天`;
  if (value >= 3600 && value % 3600 === 0) return `最近 ${value / 3600} 小时`;
  return `最近 ${Math.max(1, Math.round(value / 60))} 分钟`;
}

function setMonitorDetailError(message = '') {
  const error = $('#monitorDetailError');
  error.textContent = message;
  error.hidden = !message;
}

function renderMonitorDetail(output, range = {}, stopped = false) {
  if (!output) return;
  const targetFps = Number(output.targetFps || 0);
  const bitrateText = formatActualBitrate(output);
  const dropCountText = formatEstimatedNetworkDropCount(output);
  const dropRateText = formatEstimatedNetworkDropRate(output);
  const transportShortfallPercent = finiteMetric(output.transportShortfallPercent, { max: 100 });
  const encoderSpeed = finiteMetric(output.encoderSpeed ?? (output.metrics && output.metrics.speed));
  const encodingMode = output.encodingMode;
  const encoderWarning = hasEncoderPerformanceWarning(output);
  const fpsText = displayFpsValue(output, targetFps);
  const outputName = (output.destination && output.destination.name) || output.id || '输出';
  const status = stopped ? 'stopped' : (output.status || 'running');

  $('#monitorDetailTitle').textContent = `输出监测详情：${outputName}`;
  $('#monitorDetailSubtitle').textContent = `${output.pipelineName || '未命名任务'} · ${output.sourceName || '未命名输入源'}`;
  $('#monitorDetailMetrics').innerHTML = [
    ['实际输出码率', bitrateText],
    ['FPS', fpsText],
    ['实际编码', encodingModeLabel(encodingMode)],
    ['估算网络丢帧数', dropCountText],
    ['估算网络丢帧率', dropRateText],
    ['运行时长', output.uptime || '00:00:00'],
  ].map(([label, value]) => `<div class="kv"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`).join('');
  $('#monitorDropResetInfo').textContent = output.dropDisplayResetAt
    ? `网络丢帧展示统计已于 ${formatDateTimeLabel(output.dropDisplayResetAt)} 重置；原始监控历史不会删除。`
    : '显示本次推流开始以来的累计网络丢帧。';

  const rangeText = range.exact
    ? `${formatDateTimeLabel(range.from)} 至 ${formatDateTimeLabel(range.to)}`
    : formatMonitorRange(monitorDetailState.rangeSec || 900);
  const statusText = stopped || status === 'stopped' ? '已停止' : status === 'disabled' ? '已禁用' : status;
  const bandwidthWarning = output.pipelineStatus !== 'fallback' && output.actualBitrateAvailable && transportShortfallPercent >= bitrateWarningThresholdPercent()
    ? `实际发送低于固定码率 ${transportShortfallPercent.toFixed(1)}%，可能存在带宽不足或传输丢包`
    : '';
  const encoderWarningText = encoderWarning
    ? `编码性能不足，当前速度 ${encoderSpeed.toFixed(2)}x`
    : '';
  $('#monitorDetailStatus').innerHTML = [
    `<div><span class="badge ${escapeHtml(status)}">${escapeHtml(statusText)}</span> · ${escapeHtml(rangeText)}</div>`,
    bandwidthWarning ? `<p class="error">${escapeHtml(bandwidthWarning)}</p>` : '',
    encoderWarningText ? `<p class="warning">${escapeHtml(encoderWarningText)}</p>` : '',
  ].join('');

  const canvas = $('#monitorDetailChart');
  canvas.setAttribute('aria-label', `${outputName} 码率和帧率折线图`);
  drawOutputBitrateChart(canvas, output.history || [], output, range);
}

function mergeLiveMonitorDetail(live) {
  if (!monitorDetailState.outputId || !monitorDetailState.lastOutput) return;
  const current = (live.outputs || []).find(output => output.id === monitorDetailState.outputId);
  if (!current) return;
  const merged = mergeLiveMonitorSnapshot({
    outputs: [monitorDetailState.lastOutput],
    range: monitorDetailState.lastRange || {},
  }, {
    outputs: [current],
    range: live.range || {},
  }, monitorDetailState.rangeSec || 900);
  monitorDetailState.lastOutput = merged.outputs[0];
  monitorDetailState.lastRange = merged.range;
  renderMonitorDetail(monitorDetailState.lastOutput, monitorDetailState.lastRange);
}

async function loadMonitorDetail({ silent = false } = {}) {
  if (!monitorDetailState.outputId || monitorDetailState.loading) return;
  const requestedOutputId = monitorDetailState.outputId;
  monitorDetailState.loading = true;
  if (!silent) $('#monitorDetailStatus').textContent = '正在查询监控数据...';
  setMonitorDetailError('');
  try {
    const monitor = await api(`/api/monitor${monitorDetailQuery()}`);
    if (monitorDetailState.outputId !== requestedOutputId) return;
    const output = (monitor.outputs || []).find(item => item.id === requestedOutputId);
    if (output) {
      monitorDetailState.lastOutput = output;
      monitorDetailState.lastRange = monitor.range || {};
      renderMonitorDetail(output, monitor.range || {});
    } else if (monitorDetailState.lastOutput) {
      renderMonitorDetail(monitorDetailState.lastOutput, monitorDetailState.lastRange || monitor.range || {}, true);
    } else {
      $('#monitorDetailStatus').textContent = '这路输出已停止，当前没有可显示的会话数据。';
    }
  } catch (error) {
    if (monitorDetailState.outputId === requestedOutputId) {
      setMonitorDetailError(`查询失败：${error.message}。请检查时间范围后重试。`);
      if (monitorDetailState.lastOutput) {
        renderMonitorDetail(monitorDetailState.lastOutput, monitorDetailState.lastRange || {}, true);
      }
    }
  } finally {
    monitorDetailState.loading = false;
  }
}

function handleMonitorDetailRangePresetChange() {
  const exact = $('#monitorDetailRangePreset').value === 'exact';
  const fromInput = $('#monitorDetailFrom');
  const toInput = $('#monitorDetailTo');
  fromInput.disabled = !exact;
  toInput.disabled = !exact;
  if (exact && (!fromInput.value || !toInput.value)) {
    const now = Date.now();
    fromInput.value = toDateTimeLocalValue(now - 15 * 60_000);
    toInput.value = toDateTimeLocalValue(now);
  }
}

async function applyMonitorDetailPeriod(event) {
  if (event) event.preventDefault();
  const preset = $('#monitorDetailRangePreset').value;
  setMonitorDetailError('');
  if (preset === 'exact') {
    const from = new Date($('#monitorDetailFrom').value).getTime();
    const to = new Date($('#monitorDetailTo').value).getTime();
    if (!Number.isFinite(from) || !Number.isFinite(to)) {
      setMonitorDetailError('请选择有效的开始时间和结束时间。');
      return;
    }
    if (to < from) {
      setMonitorDetailError('结束时间不能早于开始时间。');
      return;
    }
    monitorDetailState.mode = 'exact';
    monitorDetailState.from = from;
    monitorDetailState.to = to;
    monitorDetailState.rangeSec = 0;
  } else {
    monitorDetailState.mode = 'rolling';
    monitorDetailState.rangeSec = Number(preset) || 900;
    monitorDetailState.from = 0;
    monitorDetailState.to = 0;
  }
  await loadMonitorDetail();
}

function returnMonitorDetailToLive() {
  monitorDetailState.mode = 'rolling';
  monitorDetailState.rangeSec = 900;
  monitorDetailState.from = 0;
  monitorDetailState.to = 0;
  $('#monitorDetailRangePreset').value = '900';
  $('#monitorDetailFrom').value = '';
  $('#monitorDetailTo').value = '';
  handleMonitorDetailRangePresetChange();
  loadMonitorDetail();
}

function openMonitorDetail(outputId) {
  const output = state && state.monitor && (state.monitor.outputs || []).find(item => item.id === outputId);
  monitorDetailState = {
    outputId,
    mode: 'rolling',
    rangeSec: 900,
    from: 0,
    to: 0,
    lastOutput: output || null,
    lastRange: state && state.monitor && state.monitor.range || null,
    loading: false,
  };
  $('#monitorDetailRangePreset').value = '900';
  $('#monitorDetailFrom').value = '';
  $('#monitorDetailTo').value = '';
  handleMonitorDetailRangePresetChange();
  setMonitorDetailError('');
  if (output) renderMonitorDetail(output, state.monitor.range || {});
  const dialog = $('#monitorDetailDialog');
  if (!dialog.open) dialog.showModal();
  loadMonitorDetail();
}

function closeMonitorDetail() {
  $('#monitorDetailDialog').close();
}

async function resetMonitorDrops() {
  if (!monitorDetailState.outputId || monitorDetailState.loading) return;
  if (!await confirmDangerousAction('确认重置这一路输出的网络丢帧展示统计，并从当前时刻重新计算？原始监控历史不会删除。')) return;
  const button = $('#resetMonitorDropsBtn');
  button.disabled = true;
  setMonitorDetailError('');
  try {
    await api(`/api/monitor/outputs/${encodeURIComponent(monitorDetailState.outputId)}/reset-drops`, {
      method: 'POST',
      body: '{}',
    });
    await loadState();
    await loadMonitorDetail();
    showToast('网络丢帧展示统计已重新计算');
  } catch (error) {
    setMonitorDetailError(error.message);
  } finally {
    button.disabled = false;
  }
}

function capturePayloadFromValues(values) {
  const get = name => {
    const value = values && typeof values.get === 'function' ? values.get(name) : values && values[name];
    return String(value ?? '').trim();
  };
  const backend = get('captureBackend') || 'v4l2';
  if (backend === 'decklink') {
    return {
      backend,
      device: get('decklinkDevice'),
      formatCode: get('decklinkFormatCode') || 'auto',
      rawFormat: get('decklinkRawFormat') || 'uyvy422',
      audioChannels: Number(get('decklinkAudioChannels') || 2),
    };
  }
  return {
    backend: 'v4l2',
    videoDevice: get('videoDevice') || '/dev/video0',
    audioDevice: get('audioDevice') || 'disabled',
    resolution: get('captureResolution') || '1920x1080',
    fps: get('captureFps') || '59.94',
  };
}

function buildPipelineInput(form) {
  return { input: { type: 'scene', sceneId: form.elements.sceneId.value } };
}

function buildPreviewRequest(form) {
  return buildPipelineInput(form);
}

function previewStatusMessage(preview) {
  if (preview && preview.message) return preview.message;
  return {
    connecting: '正在连接输入源…',
    receiving: '正在接收画面…',
    'no-signal': '未检测到输入信号',
    failed: '预览失败',
  }[preview && preview.state] || '正在连接输入源…';
}

function formatPreviewFps(value) {
  const fps = Number(value);
  if (!Number.isFinite(fps) || fps <= 0) return '';
  return Number.isInteger(fps) ? String(fps) : fps.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

function ensureInputPreviewAudioGraph() {
  const video = $('#inputPreviewVideo');
  const meter = inputPreviewAudioMeterState;
  if (!video || !window.AudioContext && !window.webkitAudioContext) return false;
  if (meter.source) return true;
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    meter.context = new AudioContextClass();
    meter.source = meter.context.createMediaElementSource(video);
    meter.splitter = meter.context.createChannelSplitter(2);
    meter.analysers = [meter.context.createAnalyser(), meter.context.createAnalyser()];
    meter.output = meter.context.createGain();
    meter.output.gain.value = 0;
    meter.analysers.forEach(analyser => {
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.35;
    });
    meter.source.connect(meter.splitter);
    meter.splitter.connect(meter.analysers[0], 0);
    meter.splitter.connect(meter.analysers[1], 1);
    meter.source.connect(meter.output);
    meter.output.connect(meter.context.destination);
    meter.video = video;
    return true;
  } catch {
    meter.context?.close().catch(() => {});
    meter.context = null;
    meter.source = null;
    meter.splitter = null;
    meter.analysers = [];
    meter.output = null;
    return false;
  }
}

function beginInputPreviewAudioMeter() {
  const meter = inputPreviewAudioMeterState;
  if (meter.frame) return;
  if (!ensureInputPreviewAudioGraph()) {
    $('#inputPreviewAudioMeterStatus').textContent = '此浏览器不支持音频电平分析';
    return;
  }
  meter.context.resume().catch(() => {});
  if (meter.frame) cancelAnimationFrame(meter.frame);
  const token = ++meter.token;
  const buffers = meter.analysers.map(analyser => new Float32Array(analyser.fftSize));
  const peaks = [-60, -60];
  const peakTimes = [0, 0];
  const clipUntil = [0, 0];
  let lastPaintAt = 0;
  const paint = now => {
    if (token !== meter.token || !$('#inputPreviewDialog').open) return;
    meter.frame = requestAnimationFrame(paint);
    if (now - lastPaintAt < 50) return;
    lastPaintAt = now;
    const audioState = $('#inputPreviewAudioBtn').dataset.audioState;
    if (audioState === 'absent') return;
    let anySignal = false;
    let maxDb = -60;
    meter.analysers.forEach((analyser, index) => {
      analyser.getFloatTimeDomainData(buffers[index]);
      let sum = 0;
      let peak = 0;
      for (const sample of buffers[index]) {
        const magnitude = Math.abs(sample);
        sum += sample * sample;
        if (magnitude > peak) peak = magnitude;
      }
      const rms = Math.sqrt(sum / buffers[index].length);
      const db = rms > 0.000001 ? Math.max(-60, 20 * Math.log10(rms)) : -60;
      const peakDb = peak > 0.000001 ? Math.max(-60, 20 * Math.log10(peak)) : -60;
      maxDb = Math.max(maxDb, db);
      if (db > -36) anySignal = true;
      if (peakDb >= peaks[index] || now - peakTimes[index] > 900) {
        peaks[index] = peakDb;
        peakTimes[index] = now;
      } else {
        peaks[index] = Math.max(-60, peaks[index] - 0.4);
      }
      const meterDb = Math.max(-36, db);
      const percent = Math.max(0, Math.min(100, ((meterDb + 36) / 36) * 100));
      const peakPercent = Math.max(0, Math.min(99, ((Math.max(-36, peaks[index]) + 36) / 36) * 100));
      $('#inputPreviewAudio' + (index === 0 ? 'Left' : 'Right')).style.height = `${percent}%`;
      $('#inputPreviewAudio' + (index === 0 ? 'LeftPeak' : 'RightPeak')).style.bottom = `${peakPercent}%`;
      const levelOutput = $('#inputPreviewAudioLevel' + (index === 0 ? 'Left' : 'Right'));
      levelOutput.textContent = db > -60 ? `${Math.round(db)}` : '-inf';
      if (peakDb >= -0.1) clipUntil[index] = now + 1500;
      levelOutput.classList.toggle('is-clipping', now < clipUntil[index]);
    });
    const status = $('#inputPreviewAudioMeterStatus');
    if (audioState === 'detecting') status.textContent = '正在检测输入音轨…';
    else if (anySignal) status.textContent = '检测到音频信号';
    else if (maxDb > -60) status.textContent = '电平低于 -36 dBFS';
    else status.textContent = '等待音频信号';
  };
  meter.frame = requestAnimationFrame(paint);
}

function stopInputPreviewAudioMeter() {
  const meter = inputPreviewAudioMeterState;
  meter.token += 1;
  if (meter.frame) cancelAnimationFrame(meter.frame);
  meter.frame = 0;
  if (meter.output) meter.output.gain.setTargetAtTime(0, meter.context.currentTime, 0.015);
  meter.context?.suspend().catch(() => {});
  $('#inputPreviewAudioMeter').hidden = true;
  $('#inputPreviewAudioLeft').style.height = '0%';
  $('#inputPreviewAudioRight').style.height = '0%';
  $('#inputPreviewAudioLeftPeak').style.bottom = '0%';
  $('#inputPreviewAudioRightPeak').style.bottom = '0%';
  $('#inputPreviewAudioLevelLeft').textContent = '-inf';
  $('#inputPreviewAudioLevelRight').textContent = '-inf';
  $('#inputPreviewAudioLevelLeft').classList.remove('is-clipping');
  $('#inputPreviewAudioLevelRight').classList.remove('is-clipping');
}

function renderInputPreview(preview = {}) {
  const image = $('#inputPreviewImage');
  const video = $('#inputPreviewVideo');
  const status = $('#inputPreviewStatus');
  const source = $('#inputPreviewSource');
  const meta = $('#inputPreviewMeta');
  const retry = $('#retryInputPreviewBtn');
  const audioButton = $('#inputPreviewAudioBtn');
  const audioStatus = $('#inputPreviewAudioStatus');
  const audioMeter = $('#inputPreviewAudioMeter');
  const audioMeterStatus = $('#inputPreviewAudioMeterStatus');
  const playing = inputPreviewState.pipelineId && !video.paused && !video.ended
    && !video.error && video.readyState >= 2 && performance.now() - inputPreviewState.lastFrameAt < 2000;
  const receiving = preview.state === 'receiving' || Boolean(playing);
  const width = Number(preview.width);
  const height = Number(preview.height);
  const fps = formatPreviewFps(preview.fps);
  const bitrateKbps = Number(preview.bitrateKbps);
  const latencyMs = Number(preview.latencyMs);
  const details = [];

  source.textContent = preview.sourceLabel || '当前输入源';
  status.textContent = previewStatusMessage(preview);
  status.hidden = receiving;
  const browserVideo = Boolean(preview.browserVideoUrl);
  image.hidden = true;
  video.hidden = !receiving;
  if (browserVideo && video.src !== preview.browserVideoUrl) video.src = preview.browserVideoUrl;
  if (Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0) details.push(`${width} x ${height}`);
  if (fps) details.push(`${fps} fps`);
  if (Number.isFinite(bitrateKbps) && bitrateKbps > 0) {
    const prefix = preview.bitrateSource === 'input' ? '输入' : '预览';
    details.push(`${prefix} ${compactBitrate(bitrateKbps)}`);
  }
  if (preview.videoCodec) details.push(String(preview.videoCodec).toUpperCase());
  if (preview.audioState === 'present' || preview.audioCodec) {
    details.push(`音频 ${String(preview.audioCodec || '').toUpperCase() || '可用'}`);
  } else if (preview.audioState === 'absent') {
    details.push('无音频');
  } else if (preview.audioState === 'detecting') {
    details.push('正在检测音频');
  }
  if (inputPreviewState.pipelineId) {
    const ranges = video.buffered;
    for (let i = 0; i < ranges.length; i++) {
      if (ranges.start(i) <= video.currentTime + 0.05 && ranges.end(i) >= video.currentTime) {
        details.push(`缓冲 ${(ranges.end(i) - video.currentTime).toFixed(1)} 秒`);
        break;
      }
    }
  } else if (Number.isFinite(latencyMs) && latencyMs > 0) {
    details.push(`约 ${Math.round(latencyMs / 100) / 10} 秒延迟`);
  }
  meta.textContent = details.join(' · ');
  meta.hidden = !details.length;
  retry.hidden = receiving || (preview.state !== 'no-signal' && preview.state !== 'failed');
  const audioState = preview.audioState || (browserVideo ? 'unknown' : 'disabled');
  audioButton.dataset.audioState = audioState;
  audioButton.hidden = !receiving || ['absent', 'disabled'].includes(audioState);
  audioStatus.hidden = !receiving;
  audioMeter.hidden = !receiving;
  if (receiving && audioState === 'absent') {
    audioStatus.textContent = '该输入源没有音轨';
    audioMeterStatus.textContent = '无音轨';
  }
  else if (receiving && audioState === 'detecting') audioStatus.textContent = '正在检测输入音轨…';
  else if (receiving) updateInputPreviewAudioControl();
  if (receiving) beginInputPreviewAudioMeter();
}

function updateInputPreviewAudioControl(message = '') {
  const video = $('#inputPreviewVideo');
  const button = $('#inputPreviewAudioBtn');
  const status = $('#inputPreviewAudioStatus');
  const unavailable = ['absent', 'disabled'].includes(button.dataset.audioState);
  if (unavailable || video.hidden) return;
  const listening = inputPreviewAudioMeterState.output
    ? inputPreviewAudioMeterState.output.gain.value > 0.5
    : !video.muted && video.volume > 0;
  const changed = button.getAttribute('aria-pressed') !== String(listening) || !button.querySelector('svg');
  status.textContent = message || (listening ? (inputPreviewState.programMonitor ? '正在监听播出声音' : '正在播放输入源声音') : '画面已静音，点击开启声音');
  if (!changed) return;
  button.setAttribute('aria-pressed', String(listening));
  button.title = listening ? '关闭声音监听' : '开启声音监听';
  button.innerHTML = `<i data-lucide="${listening ? 'volume-2' : 'volume-x'}" aria-hidden="true"></i><span>${listening ? '声音监听中' : '开启声音'}</span>`;
  refreshIcons();
}

async function playInputPreviewWithAudio() {
  const video = $('#inputPreviewVideo');
  const generation = inputPreviewState.generation;
  ensureInputPreviewAudioGraph();
  inputPreviewAudioMeterState.context?.resume().catch(() => {});
  const restoreMuted = inputPreviewState.recoveryAttempts > 0 && inputPreviewState.restoreMuted;
  if (inputPreviewAudioMeterState.output) {
    inputPreviewAudioMeterState.output.gain.setTargetAtTime(restoreMuted ? 0 : 1, inputPreviewAudioMeterState.context.currentTime, 0.015);
  }
  video.muted = restoreMuted && !inputPreviewAudioMeterState.output;
  try {
    await video.play();
    if (generation === inputPreviewState.generation) updateInputPreviewAudioControl();
  } catch {
    if (generation !== inputPreviewState.generation) return;
    video.muted = true;
    if (inputPreviewAudioMeterState.output) {
      inputPreviewAudioMeterState.output.gain.setTargetAtTime(0, inputPreviewAudioMeterState.context.currentTime, 0.015);
    }
    await video.play().catch(() => {});
    if (generation !== inputPreviewState.generation) return;
    updateInputPreviewAudioControl('浏览器已阻止自动播放声音，点击开启声音');
  }
}

function overlayLayoutItems() {
  return overlayLayoutState.scene ? (overlayLayoutState.kind === "slideshow" ? overlayLayoutState.scene.slideshow.images : overlayLayoutState.scene.watermarks) : overlayItems(overlayLayoutState.kind);
}

function overlayLayoutAssetKey(item = {}, index = 0) {
  return String(item.id || item.path || item.url || index);
}

function overlayLayoutDimensions(item, index) {
  if (overlayLayoutState.kind === 'slideshow') return { width: 1920, height: 1080 };
  return overlayLayoutState.imageDimensions.get(overlayLayoutAssetKey(item, index)) || { width: 1920, height: 1080 };
}

function overlayLayoutSavedValue(item) {
  return overlayLayoutState.kind === 'slideshow' ? (overlayLayoutState.scene?.slideshow || pipelineSlideshow).layout : item && item.layout;
}

function activeOverlayLayoutItem() {
  const items = overlayLayoutItems();
  if (overlayLayoutState.kind === 'slideshow') return items[0] || null;
  return items[overlayLayoutState.selectedIndex] || null;
}

function activeOverlayEditorLayout() {
  const item = activeOverlayLayoutItem();
  if (!item) return null;
  if (overlayLayoutState.editing && overlayLayoutState.draftLayout) return overlayLayoutState.draftLayout;
  const dimensions = overlayLayoutDimensions(item, overlayLayoutState.selectedIndex);
  const saved = overlayLayoutSavedValue(item);
  return normalizeEditorLayout(saved, dimensions, saved ? 'editable' : 'legacy');
}

function setOverlayLayoutStatus(message) {
  $('#overlayLayoutStatus').textContent = message;
}

function refreshOverlayLayoutGeometry() {
  if(sourceEdit)return;
  const canvas = $('#overlayLayoutCanvas');
  // The dialog scales during its opening animation. Use its untransformed size.
  const rect = { width: canvas.clientWidth, height: canvas.clientHeight };
  const items = overlayLayoutItems();
  $('#overlayLayoutLayers').querySelectorAll('.overlay-layout-layer').forEach(layer => {
    const index = Number(layer.dataset.index);
    const item = overlayLayoutState.kind === 'slideshow' ? items[0] : items[index];
    if (!item) return;
    const active = overlayLayoutState.kind === 'slideshow' || index === overlayLayoutState.selectedIndex;
    const saved = overlayLayoutSavedValue(item);
    const dimensions = overlayLayoutDimensions(item, index);
    const layout = active && overlayLayoutState.editing && overlayLayoutState.draftLayout
      ? overlayLayoutState.draftLayout
      : normalizeEditorLayout(saved, dimensions, saved ? 'editable' : 'legacy');
    Object.assign(layer.style, layoutToCss(layout, rect));
    cropHandles(layer,overlayLayoutState.kind==='slideshow' ? (overlayLayoutState.scene?.slideshow||pipelineSlideshow) : item,active);
    if(item.browser && !layer.webTimer){
      webCommand('connect',item).catch(e=>setOverlayLayoutStatus(e.message));
      layer.webTimer=setInterval(()=>{
        if(!layer.isConnected||!$('#overlayLayoutDialog').open)return clearInterval(layer.webTimer);
        layer.querySelector('img').src=item.url+'?v='+Date.now();
      },250);
    }
    const handle = layer.querySelector('.overlay-layout-resize-handle');
    if (handle) {
      // Keep the resize handle accessible for tall logos and cropped layers.
      handle.style.right = `${Math.max(0, layout.x + layout.width - 1920) * rect.width / 1920}px`;
      handle.style.bottom = `${Math.max(0, layout.y + layout.height - 1080) * rect.height / 1080}px`;
    }
    layer.classList.toggle('legacy', layout.legacy === true);
  });
  const layout = activeOverlayEditorLayout();
  $('#overlayLayoutReadout').textContent = layout
    ? `X ${Math.round(layout.x)} · Y ${Math.round(layout.y)} · W ${Math.round(layout.width)} · H ${Math.round(layout.height)}`
    : '1920 x 1080';
}

function renderOverlayLayoutPicker() {
  if(overlayLayoutState.scene) return scenePicker(overlayLayoutState.scene);
  const picker = $('#overlayLayoutLayerPicker');
  const items = overlayLayoutItems();
  if (overlayLayoutState.kind === 'slideshow') {
    const first = items[0];
    picker.innerHTML = first ? `<button class="active" type="button" disabled>
      <img src="${escapeHtml(first.url || '')}" alt=""><span>幻灯片公共图层</span>
    </button>` : '';
    return;
  }
  picker.innerHTML = items.map((item, index) => `<button type="button" data-overlay-layout-index="${index}" class="${index === overlayLayoutState.selectedIndex ? 'active' : ''}" aria-pressed="${index === overlayLayoutState.selectedIndex}" ${overlayLayoutState.editing ? 'disabled' : ''}>
    <img src="${escapeHtml(item.url || '')}" alt=""><span>${escapeHtml(item.name || `水印 ${index + 1}`)}</span>
  </button>`).join('');
  picker.querySelectorAll('[data-overlay-layout-index]').forEach(button => {
    button.addEventListener('click', () => {
      if (overlayLayoutState.editing) return;
      overlayLayoutState.selectedIndex = Number(button.dataset.overlayLayoutIndex);
      overlayLayoutState.draftLayout = null;
      renderOverlayLayoutEditor();
    });
  });
}

function renderOverlayLayoutLayers() {
  const items = overlayLayoutItems();
  const displayed = overlayLayoutState.kind === 'slideshow'
    ? (items.length ? [items[overlayLayoutState.slideshowIndex % items.length]] : [])
    : items;
  const layers = $('#overlayLayoutLayers');
  layers.innerHTML = displayed.map((item, displayIndex) => {
    const index = overlayLayoutState.kind === 'slideshow' ? 0 : displayIndex;
    const active = overlayLayoutState.kind === 'slideshow' || index === overlayLayoutState.selectedIndex;
    const classes = ['overlay-layout-layer', active ? 'active' : '', active && overlayLayoutState.editing ? 'editing' : '']
      .filter(Boolean).join(' ');
    return `<div class="${classes}" data-index="${index}">
      <img src="${escapeHtml(item.url || '')}" alt="">
      ${active && overlayLayoutState.editing ? '<span class="overlay-layout-resize-handle" aria-hidden="true"></span>' : ''}
    </div>`;
  }).join('');
  layers.querySelectorAll('.overlay-layout-layer img').forEach(image => {
    const layer = image.closest('.overlay-layout-layer');
    const index = Number(layer.dataset.index);
    const item = overlayLayoutState.kind === 'slideshow' ? displayed[0] : items[index];
    image.addEventListener('load', () => {
      if (!layer.isConnected) return;
      if (overlayLayoutState.kind === 'watermark' && item && image.naturalWidth && image.naturalHeight) {
        overlayLayoutState.imageDimensions.set(
          overlayLayoutAssetKey(item, index),
          { width: image.naturalWidth, height: image.naturalHeight },
        );
        if (overlayLayoutState.editing && index === overlayLayoutState.selectedIndex && overlayLayoutState.draftLayout) {
          overlayLayoutState.draftLayout = normalizeEditorLayout(
            serializeOverlayLayout(overlayLayoutState.draftLayout),
            { width: image.naturalWidth, height: image.naturalHeight },
            'editable',
          );
        }
      }
      refreshOverlayLayoutGeometry();
    });
    image.addEventListener('error', () => {
      if (index === overlayLayoutState.selectedIndex) setOverlayLayoutStatus('无法读取图片尺寸，正在使用安全默认比例');
    });
  });
  refreshOverlayLayoutGeometry();
}

function renderOverlayLayoutEditor() {
  const kindLabel = overlayLayoutState.scene ? '场景叠加' : overlayLayoutState.kind === 'watermark' ? '画面水印' : '幻灯片';
  $('#overlayLayoutTitle').textContent = `${kindLabel}布局预览`;
  $('#overlayLayoutAdjustBtn').textContent = overlayLayoutState.editing ? (liveLayerTarget?'完成调节':'保存') : '调节';
  $('#overlayLayoutAdjustBtn').disabled = !activeOverlayLayoutItem();
  $('#overlayLayoutCanvas').classList.toggle('editing', overlayLayoutState.editing);
  renderOverlayLayoutPicker();
  renderOverlayLayoutLayers();
  showOtherLayers();
}

function clearOverlayLayoutPreviewPoll() {
  if (overlayLayoutState.previewPollTimer) clearTimeout(overlayLayoutState.previewPollTimer);
  overlayLayoutState.previewPollTimer = null;
}

function clearOverlayLayoutSlideshowTimer() {
  if (overlayLayoutState.slideshowTimer) clearTimeout(overlayLayoutState.slideshowTimer);
  overlayLayoutState.slideshowTimer = null;
}

function scheduleOverlayLayoutSlideshow() {
  clearOverlayLayoutSlideshowTimer();
  if (overlayLayoutState.kind !== 'slideshow' || !$('#overlayLayoutDialog').open) return;
  const images = overlayLayoutItems();
  if (images.length < 2) return;
  const intervalMs = Math.max(500, Number((overlayLayoutState.scene?.slideshow || pipelineSlideshow).intervalMs) || 2000);
  overlayLayoutState.slideshowTimer = setTimeout(() => {
    if (overlayLayoutState.kind !== 'slideshow' || !$('#overlayLayoutDialog').open) return;
    overlayLayoutState.slideshowIndex = (overlayLayoutState.slideshowIndex + 1) % images.length;
    renderOverlayLayoutLayers();
    scheduleOverlayLayoutSlideshow();
  }, intervalMs);
}

function scheduleOverlayLayoutPreviewPoll() {
  clearOverlayLayoutPreviewPoll();
  if (!overlayLayoutState.previewId || !$('#overlayLayoutDialog').open) return;
  overlayLayoutState.previewPollTimer = setTimeout(() => pollOverlayLayoutPreview(), 1000);
}

async function pollOverlayLayoutPreview() {
  const id = overlayLayoutState.previewId;
  if (!id || !$('#overlayLayoutDialog').open) return;
  try {
    const preview = await api(`/api/previews/${encodeURIComponent(id)}`);
    if (id !== overlayLayoutState.previewId || !$('#overlayLayoutDialog').open) return;
    setOverlayLayoutStatus(preview.state === 'receiving'
      ? `${preview.sourceLabel || '当前输入源'} · 预览已连接`
      : previewStatusMessage(preview));
    scheduleOverlayLayoutPreviewPoll();
  } catch (error) {
    if (id !== overlayLayoutState.previewId || !$('#overlayLayoutDialog').open) return;
    setOverlayLayoutStatus(`${error.message}；仍可调节画面布局`);
    clearOverlayLayoutPreviewPoll();
  }
}

function detachOverlayLayoutPreview() {
  stopLayoutFeed();
  const id = overlayLayoutState.previewId;
  overlayLayoutState.previewId = '';
  overlayLayoutState.requestToken += 1;
  clearOverlayLayoutPreviewPoll();
  clearOverlayLayoutSlideshowTimer();
  const image = $('#overlayLayoutBackground');
  image.removeAttribute('src');
  image.hidden = true;
  const video = $('#overlayLayoutVideo');
  if (video.hasAttribute('src')) {
    video.onended = video.onplaying = video.onerror = null;
    video.pause();
    video.removeAttribute('src');
    video.load();
    video.hidden = true;
  }
  return id;
}

async function releaseOverlayLayoutPreview() {
  const id = detachOverlayLayoutPreview();
  await stopStudioPreviewSession(id);
}

function playOverlayScenePlaylist(scene, requestToken) {
  const video = $('#overlayLayoutVideo');
  const current = () => requestToken === overlayLayoutState.requestToken && $('#overlayLayoutDialog').open;
  const unavailable = () => {
    if (!current()) return;
    video.hidden = true;
    $('#overlayLayoutEmpty').hidden = false;
    setOverlayLayoutStatus('视频暂时无法播放，仍可调节画面布局');
  };
  const play = index => {
    if (!current()) return;
    const asset = findMediaAsset(scene.playlist[index]);
    if (!asset?.url) return unavailable();
    video.onplaying = () => {
      if (!current()) return;
      video.hidden = false;
      $('#overlayLayoutEmpty').hidden = true;
      setOverlayLayoutStatus(`${asset.name} · ${index + 1}/${scene.playlist.length}`);
    };
    video.onended = () => {
      if (index + 1 < scene.playlist.length) play(index + 1);
      else if (scene.loop !== false) play(0);
    };
    video.onerror = unavailable;
    video.src = asset.url;
    video.play().catch(unavailable);
  };
  play(0);
}

let layoutFeed;
function stopLayoutFeed(){
  layoutFeed?.abort();
  layoutFeed=null;
}
async function connectLayoutFeed(request,token){
  stopLayoutFeed();
  const control=new AbortController();
  layoutFeed=control;
  const current=()=>!control.signal.aborted && token===overlayLayoutState.requestToken && $('#overlayLayoutDialog').open;
  const img=$('#overlayLayoutBackground');
  const placeholder=$('#overlayLayoutEmpty');
  let failures=0;
  while(current()){
    let id,timeout;
    const attempt=new AbortController();
    const cancel=()=>attempt.abort();
    control.signal.addEventListener('abort',cancel,{once:true});
    const arm=ms=>{
      clearTimeout(timeout);
      timeout=setTimeout(cancel,ms);
    };
    try{
      const message=failures?'画面中断，正在重新连接…':'正在等待输入源首帧…';
      placeholder.hidden=false;
      placeholder.textContent=message;
      setOverlayLayoutStatus(message);
      arm(14000);
      const preview=await api('/api/previews',{method:'POST',body:JSON.stringify({...request,format:'mjpeg',rawScene:true}),signal:attempt.signal});
      id=preview.id;
      if(!current())return;
      const response=await fetch('/api/previews/'+encodeURIComponent(id)+'/stream?format=mjpeg&epoch='+Date.now(),{signal:attempt.signal,cache:'no-store'});
      if(!response.ok||!response.body)throw Error('预览连接失败');
      const reader=response.body.getReader();
      let parts=[],bytes=0,last=-1,seen=false;
      while(current()){
        const {done,value}=await reader.read();
        if(done)throw Error('预览已结束');
        let start=0;
        for(let i=0;i<value.length;i++){
          const byte=value[i];
          if(last===255 && byte===216 && !parts.length){
            parts.push(new Uint8Array([255,216]));
            start=i+1;
          }
          if(last===255 && byte===217 && parts.length){
            parts.push(value.subarray(start,i+1));
            const url=URL.createObjectURL(new Blob(parts,{type:'image/jpeg'}));
            parts=[];bytes=0;
            try{
              const frame=new Image();
              frame.src=url;
              await frame.decode();
              if(!current())return;
              attempt.signal.throwIfAborted();
              img.src=url;
              await img.decode();
              if(!current())return;
              img.hidden=false;
              placeholder.hidden=true;
              if(!seen)setOverlayLayoutStatus('输入源画面已连接');
              seen=true;
              failures=0;
              arm(8000);
            }finally{URL.revokeObjectURL(url)}
            start=i+1;
          }
          last=byte;
        }
        if(parts.length)parts.push(value.subarray(start));
        bytes+=value.length-start;
        if(bytes>12*1024*1024)throw Error('画面数据异常');
      }
    }catch(error){
      if(!current())return;
      failures++;
      img.hidden=true;
      placeholder.hidden=false;
      placeholder.textContent='暂未收到画面，正在重连…';
      setOverlayLayoutStatus(placeholder.textContent);
    }finally{
      clearTimeout(timeout);
      control.signal.removeEventListener('abort',cancel);
      attempt.abort();
      if(id)await stopStudioPreviewSession(id);
    }
    if(current())await new Promise(resolve=>setTimeout(resolve,Math.min(5000,1000*failures)));
  }
}

async function openOverlayLayoutEditor(kind, scene = null) {
  $('#overlayLayoutEmpty').textContent='正在连接输入源…';
  const items = scene ? (kind === "slideshow" ? scene.slideshow.images : scene.watermarks) : overlayItems(kind);
  if (!scene && !items.length) return uiAlert(kind === 'watermark' ? '请先添加水印图片' : '请先添加幻灯片图片');
  const dialog = $('#overlayLayoutDialog');
  overlayLayoutState.kind = kind;
  overlayLayoutState.scene = scene;
  overlayLayoutState.selectedIndex = 0;
  overlayLayoutState.editing = false;
  overlayLayoutState.draftLayout = null;
  overlayLayoutState.pointer = null;
  overlayLayoutState.slideshowIndex = 0;
  overlayLayoutState.imageDimensions = new Map();
  overlayLayoutState.requestToken += 1;
  const requestToken = overlayLayoutState.requestToken;
  $('#overlayLayoutBackground').hidden = true;
  $('#overlayLayoutEmpty').hidden = false;
  setOverlayLayoutStatus('正在连接当前输入源…');
  if (!dialog.open) dialog.showModal();
  renderOverlayLayoutEditor();

  scheduleOverlayLayoutSlideshow();
  if(sourceEdit)sourceControls();else drawSourceLayout();
  if(!sourceEdit && scene && (scene.watermarks.length || scene.slideshow.images.length)) chooseLayer(scene.watermarks.length?'watermark':'slideshow',0);
  const form = scene ? null : $('#pipelineForm');
  const draft = scene ? scenePayloadFromEditor() : null;
  const validationError = draft ? sceneInputError(draft, { preview: true })
    : validatePipelineInput(new FormData(form), state, editingPipelineId);
  if (validationError) {
    setOverlayLayoutStatus(`${validationError}；仍可调节画面布局`);
    return;
  }
  if(draft?.sourceType==='image'){
    $('#overlayLayoutBackground').src=draft.image.url;
    setOverlayLayoutStatus(draft.image.name);
    return;
  }
  if (draft?.sourceType === 'playlist') return playOverlayScenePlaylist(draft, requestToken);
  void connectLayoutFeed(draft ? {input:sceneInput(draft)} : buildPreviewRequest(form), requestToken);
}

function toggleOverlayLayoutAdjustment() {
  if(sourceEdit){
    void saveSourcePosition();
    return;
  }
  const item = activeOverlayLayoutItem();
  if (!item) return;
  if (!overlayLayoutState.editing) {
    const saved = overlayLayoutSavedValue(item);
    overlayLayoutState.draftLayout = normalizeEditorLayout(
      saved,
      overlayLayoutDimensions(item, overlayLayoutState.selectedIndex),
      'editable',
    );
    overlayLayoutState.editing = true;
    renderOverlayLayoutEditor();
    $('#overlayLayoutCanvas').focus();
    return;
  }
  const scene = overlayLayoutState.scene;
  if (scene && scene !== sceneDraft) return $('#overlayLayoutDialog').close();
  const committed = commitOverlayDraft(
    overlayLayoutState.kind,
    overlayLayoutState.selectedIndex,
    overlayLayoutState.draftLayout,
    scene ? scene.watermarks : pipelineWatermarks,
    scene ? scene.slideshow : pipelineSlideshow,
  );
  if (scene) {
    scene.watermarks = committed.watermarks;
    if (overlayLayoutState.kind === 'slideshow') scene.slideshow = committed.slideshow;
    renderSceneWatermarks();
  } else {
    pipelineWatermarks = committed.watermarks;
    pipelineSlideshow = committed.slideshow;
    renderPipelineOverlays();
  }
  overlayLayoutState.editing = false;
  overlayLayoutState.draftLayout = null;
  overlayLayoutState.pointer = null;
  renderOverlayLayoutEditor();
  showToast(scene ? '水印布局已保存到当前场景草稿' : '画面布局已保存到当前任务草稿');
}

function bindOverlayLayoutPointerEvents() {
  const canvas = $('#overlayLayoutCanvas');
  canvas.addEventListener('pointerdown', event => {
    if (!overlayLayoutState.editing || !overlayLayoutState.draftLayout) return;
    const layer = event.target.closest('.overlay-layout-layer.active');
    if (!layer) return;
    overlayLayoutState.pointer = {
      id: event.pointerId,
      mode: event.target.closest('.overlay-layout-resize-handle') ? 'resize' : 'move',
      clientX: event.clientX,
      clientY: event.clientY,
      layout: { ...overlayLayoutState.draftLayout },
    };
    canvas.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  canvas.addEventListener('pointermove', event => {
    const pointer = overlayLayoutState.pointer;
    if (!pointer || pointer.id !== event.pointerId) return;
    const rect = canvas.getBoundingClientRect();
    const deltaX = (event.clientX - pointer.clientX) * 1920 / rect.width;
    const deltaY = (event.clientY - pointer.clientY) * 1080 / rect.height;
    if (pointer.mode === 'move') {
      overlayLayoutState.draftLayout = {
        ...pointer.layout,
        x: pointer.layout.x + deltaX,
        y: pointer.layout.y + deltaY,
      };
    } else {
      const item = activeOverlayLayoutItem();
      const dimensions = overlayLayoutDimensions(item, overlayLayoutState.selectedIndex);
      const aspectRatio = dimensions.width / dimensions.height;
      const width = Math.max(1, pointer.layout.width + deltaX);
      overlayLayoutState.draftLayout = { ...pointer.layout, width, height: width / aspectRatio };
    }
    refreshOverlayLayoutGeometry();
  });
  const finish = event => {
    if (!overlayLayoutState.pointer || overlayLayoutState.pointer.id !== event.pointerId) return;
    overlayLayoutState.pointer = null;
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
  };
  canvas.addEventListener('pointerup', finish);
  canvas.addEventListener('pointercancel', finish);
}

function handleOverlayLayoutKeydown(event) {
  if(sourceEdit)return;
  if (contentBox.open) return;
  if (!overlayLayoutState.editing || !overlayLayoutState.draftLayout) return;
  const directions = {
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
  };
  const direction = directions[event.key];
  if (!direction) return;
  const step = event.shiftKey ? 10 : 1;
  overlayLayoutState.draftLayout = {
    ...overlayLayoutState.draftLayout,
    x: overlayLayoutState.draftLayout.x + direction[0] * step,
    y: overlayLayoutState.draftLayout.y + direction[1] * step,
  };
  event.preventDefault();
  refreshOverlayLayoutGeometry();
}

function clearInputPreviewPoll() {
  if (inputPreviewState.pollTimer) clearTimeout(inputPreviewState.pollTimer);
  inputPreviewState.pollTimer = null;
}

function clearInputPreviewVideoWatchdog() {
  if (inputPreviewState.watchdogTimer) clearTimeout(inputPreviewState.watchdogTimer);
  inputPreviewState.watchdogTimer = null;
}

function resetInputPreviewRecovery() {
  inputPreviewState.nativeOnly = false;
  inputPreviewState.restoreMuted = false;
  clearInputPreviewVideoWatchdog();
  inputPreviewState.recoveryAttempts = 0;
  inputPreviewState.recovering = false;
}

async function recoverInputPreview(message = '预览画面连接超时，正在重新连接…') {
  const id = inputPreviewState.id;
  const pipelineId = inputPreviewState.pipelineId;
  const dialog = $('#inputPreviewDialog');
  if (!id || !dialog.open || inputPreviewState.closing || inputPreviewState.recovering) return;
  if (inputPreviewState.recoveryAttempts >= 2) {
    clearInputPreviewVideoWatchdog();
    clearInputPreviewPoll();
    const draft = inputPreviewState.draft;
    await releaseInputPreview();
    if (!dialog.open) return;
    inputPreviewState.pipelineId = pipelineId;
    inputPreviewState.draft = draft;
    renderInputPreview({ state: 'failed', message: '预览流已中断，请重试', sourceLabel: $('#inputPreviewSource').textContent });
    return;
  }
  const video = $('#inputPreviewVideo');
  if (video.currentTime > 0) {
    inputPreviewState.restoreMuted = video.muted || video.volume === 0
      || Boolean(inputPreviewAudioMeterState.output && inputPreviewAudioMeterState.output.gain.value < 0.5);
  }
  inputPreviewState.recoveryAttempts += 1;
  inputPreviewState.recovering = true;
  clearInputPreviewVideoWatchdog();
  clearInputPreviewPoll();
  stopInputPreviewAudioMeter();
  renderInputPreview({
    state: 'connecting',
    sourceLabel: $('#inputPreviewSource').textContent || '当前输入源',
    message,
  });
  try {
    await releaseInputPreview();
    if (!dialog.open) return;
    // The replacement stream can itself fail before play() resolves. Its watchdog
    // must be free to start a second attempt, even while this promise is pending.
    if (pipelineId) return openPipelinePreview(pipelineId);
    return openInputPreview(inputPreviewState.draft);
  } catch (error) {
    renderInputPreview({ state: 'failed', message: friendlyPipelineError(error.message), sourceLabel: '当前输入源' });
  } finally {
    inputPreviewState.recovering = false;
  }
}

function armInputPreviewVideoWatchdog(id) {
  clearInputPreviewVideoWatchdog();
  const video = $('#inputPreviewVideo');
  if (!id || !video) return;
  inputPreviewState.watchdogTimer = setTimeout(() => {
    inputPreviewState.watchdogTimer = null;
    if (inputPreviewState.id !== id || !$('#inputPreviewDialog').open) return;
    if (video.readyState >= 2) return;
    recoverInputPreview();
  }, 12_000);
}

function scheduleInputPreviewPoll() {
  clearInputPreviewPoll();
  if (!inputPreviewState.id || !$('#inputPreviewDialog').open) return;
  inputPreviewState.pollTimer = setTimeout(() => {
    pollInputPreview();
  }, 1000);
}

async function pollInputPreview() {
  const id = inputPreviewState.id;
  if (!id || !$('#inputPreviewDialog').open) return;
  try {
    const preview = await api(`/api/previews/${encodeURIComponent(id)}`);
    if (inputPreviewState.id !== id || !$('#inputPreviewDialog').open) return;
    renderInputPreview(preview);
    scheduleInputPreviewPoll();
  } catch (error) {
    if (inputPreviewState.id !== id || !$('#inputPreviewDialog').open) return;
    const video = $('#inputPreviewVideo');
    if (inputPreviewState.pipelineId && !video.paused && !video.error && !video.ended
        && performance.now() - inputPreviewState.lastFrameAt < 2000) {
      scheduleInputPreviewPoll();
      return;
    }
    renderInputPreview({ state: 'failed', message: error.message, sourceLabel: '当前输入源' });
    clearInputPreviewPoll();
  }
}

async function releaseInputPreview() {
  if (inputPreviewState.closing) return;
  inputPreviewState.closing = true;
  closeLivePreview();
  inputPreviewState.generation += 1;
  inputPreviewState.lastFrameAt = -Infinity;
  $('#inputPreviewVideo').onended = null;
  clearInputPreviewPoll();
  clearInputPreviewVideoWatchdog();
  stopInputPreviewAudioMeter();
  const id = inputPreviewState.id;
  inputPreviewState.id = '';
  inputPreviewState.pipelineId = '';
  const image = $('#inputPreviewImage');
  const video = $('#inputPreviewVideo');
  video.pause();
  video.removeAttribute('src');
  video.load();
  video.hidden = true;
  image.removeAttribute('src');
  image.hidden = true;
  try {
    if (id) await api(`/api/previews/${encodeURIComponent(id)}/stop`, { method: 'POST', body: '{}' });
  } catch {
  } finally {
    inputPreviewState.closing = false;
  }
}

function previewSceneInput(index = 0) {
  const scene = scenePayloadFromEditor();
  const error = sceneInputError(scene, { preview: true });
  if (error) return uiAlert(error);
  if(scene.sourceType==='image'){
    const dialog=document.createElement('dialog');
    dialog.innerHTML='<img style="display:block;width:min(80vw,1200px)"><button type="button">关闭</button>';
    dialog.firstChild.src=scene.image.url;
    dialog.lastChild.onclick=()=>dialog.close();
    dialog.onclose=()=>dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
    return;
  }
  resetInputPreviewRecovery();
  return openInputPreview({ scene, index, owner: sceneOwnerId() });
}

async function openInputPreview(draft = null) {
  if (inputPreviewState.closing) return;
  const form = $('#pipelineForm');
  if (!draft) {
    const error = validatePipelineInput(new FormData(form), state, editingPipelineId);
    if (error) return showPipelineValidationError(error);
  }
  inputPreviewState.pipelineId = '';
  inputPreviewState.draft = draft;
  inputPreviewState.programMonitor = false;
  $('#inputPreviewTitle').textContent = '输入源预览';
  $('#closeInputPreviewBtn').setAttribute('aria-label', '关闭输入源预览');
  const generation = ++inputPreviewState.generation;
  const scene = draft?.scene || findScene(form.elements.sceneId.value);
  const cardMonitorPipelineId = draft ? draft.owner : editingPipelineId || '';
  const dialog = $('#inputPreviewDialog');
  const current = () => dialog.open && generation === inputPreviewState.generation;
  renderInputPreview({ state: 'connecting', sourceLabel: scene.name || '当前输入源', latencyMs: 1000 });
  if (!dialog.open) dialog.showModal();
  ensureInputPreviewAudioGraph();
  inputPreviewAudioMeterState.context?.resume().catch(() => {});
  try {
    if (cardMonitorPipelineId) await releasePipelineCardMonitor(cardMonitorPipelineId);
    if (!current()) return;
    if (scene.sourceType === 'playlist') {
      const video = $('#inputPreviewVideo');
      const playClip = async (index, initial = false) => {
        if (!current()) return;
        const asset = findMediaAsset(scene.playlist[index]);
        if (!asset) {
          renderInputPreview({ state: 'failed', message: '视频素材已不存在', sourceLabel: scene.name });
          return;
        }
        renderInputPreview({ state: 'receiving', sourceLabel: asset.name, width: asset.width, height: asset.height,
          fps: asset.fps || 0, browserVideoUrl: asset.url });
        video.onended = () => {
          if (index + 1 < scene.playlist.length) playClip(index + 1);
          else if (scene.loop !== false) playClip(0);
        };
        if (initial) await playInputPreviewWithAudio();
        else await video.play().catch(() => {});
      };
      await playClip(draft?.index || 0, true);
      return;
    }
    const request = draft ? { input: sceneInput(scene) } : buildPreviewRequest(form);
    const preview = await api('/api/previews?format=mp4', {
      method: 'POST',
      body: JSON.stringify({ ...request, format: 'mp4', audio: true }),
    });
    if (!current()) return stopStudioPreviewSession(preview.id);
    inputPreviewState.id = preview.id;
    renderInputPreview(preview);
    const previewVideo = $('#inputPreviewVideo');
    previewVideo.src = `/api/previews/${encodeURIComponent(preview.id)}/stream?format=mp4&epoch=${Date.now()}`;
    previewVideo.load();
    armInputPreviewVideoWatchdog(preview.id);
    scheduleInputPreviewPoll();
    await bufferLivePreview(previewVideo, current);
    if (current()) await playInputPreviewWithAudio();
  } catch (error) {
    if (current()) renderInputPreview({ state: 'failed', message: friendlyPipelineError(error.message), sourceLabel: '当前输入源' });
  }
}

function setDecklinkStatus(message = '', error = false) {
  const status = $('#decklinkStatus');
  if (!status) return;
  status.textContent = message;
  status.classList.toggle('error', Boolean(error));
}

function setV4l2Status(message = '', error = false) {
  const status = $('#v4l2Status');
  if (!status) return;
  status.textContent = message;
  status.classList.toggle('error', Boolean(error));
}

function pipelineCaptureResource(pipeline) {
  let input = pipeline?.input;
  if (input?.type === 'scene') {
    const scene = findScene(input.sceneId);
    input = scene && sceneInput(scene);
  }
  if (!input || input.type !== 'capture') return null;
  const capture = input.capture || {};
  const backend = String(capture.backend || 'v4l2').toLowerCase() === 'decklink' ? 'decklink' : 'v4l2';
  const value = String(backend === 'decklink' ? capture.device : capture.videoDevice || '').trim();
  if (!value) return null;
  const canonicalValue = backend === 'decklink' ? value.toLocaleLowerCase('en-US') : value;
  return { backend, value, key: `${backend}:${canonicalValue}` };
}

function captureDeviceUsageMap(excludePipelineId = sceneOwnerId()) {
  const usage = new Map();
  for (const pipeline of state && state.pipelines || []) {
    if (String(pipeline.id || '') === String(excludePipelineId || '')) continue;
    const resource = pipelineCaptureResource(pipeline);
    if (resource && !usage.has(resource.key)) usage.set(resource.key, pipeline);
  }
  return usage;
}

function updateCaptureConflictFeedback({ onlyConflict = false } = {}) {
  const form = $('#sceneForm');
  if (!form || sceneDraft?.sourceType !== 'capture') return false;
  const backend = form.elements.captureBackend?.value === 'decklink' ? 'decklink' : 'v4l2';
  const value = String(backend === 'decklink'
    ? form.elements.decklinkDevice?.value || ''
    : form.elements.videoDevice?.value || '').trim();
  if (!value) return false;
  const canonicalValue = backend === 'decklink' ? value.toLocaleLowerCase('en-US') : value;
  const conflict = captureDeviceUsageMap().get(`${backend}:${canonicalValue}`);
  if (conflict) {
    const message = `采集接口“${value}”已被分发任务“${conflict.name || conflict.id}”占用。`
      + (sceneOwnerId() ? '请选择其他接口。' : '可保存场景，仅该任务可绑定，暂不可预览。');
    if (backend === 'decklink') setDecklinkStatus(message, true);
    else setV4l2Status(message, true);
    return true;
  }
  if (!onlyConflict) {
    if (backend === 'decklink') setDecklinkStatus(`DeckLink 设备“${value}”可用`);
    else setV4l2Status(`视频设备“${value}”可用`);
  }
  return false;
}

// ===== 自定义下拉组件（替换浏览器原生 select） =====
const customSelectInstances = new Set();

function enhanceCustomSelect(selectEl) {
  if (!selectEl || selectEl.nodeName !== 'SELECT') return null;
  if (selectEl._customSelect) return selectEl._customSelect;
  const parent = selectEl.parentNode;
  if (!parent) return null;

  const wrapper = document.createElement('div');
  wrapper.className = 'custom-select';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'custom-select__button';
  button.setAttribute('aria-haspopup', 'listbox');
  button.setAttribute('aria-expanded', 'false');
  button.innerHTML = '<span class="custom-select__value"></span>'
    + '<svg class="custom-select__arrow" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
  const panel = document.createElement('div');
  panel.className = 'custom-select__panel';
  panel.setAttribute('role', 'listbox');
  panel.hidden = true;

  parent.insertBefore(wrapper, selectEl);
  selectEl.hidden = true;
  wrapper.appendChild(selectEl);
  wrapper.appendChild(button);
  wrapper.appendChild(panel);

  const checkIcon = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';

  function currentValue() {
    return String(selectEl.value ?? '');
  }

  function currentLabel() {
    const option = selectEl.options[selectEl.selectedIndex];
    return option ? option.textContent : (currentValue() || '请选择');
  }

  function appendOption(option) {
    const item = document.createElement('div');
    item.className = 'custom-select__option';
    item.setAttribute('role', 'option');
    item.dataset.value = option.value;
    item.innerHTML = `<span>${escapeHtml(option.textContent)}</span><span class="custom-select__check">${checkIcon}</span>`;
    if (option.disabled) {
      item.classList.add('is-disabled');
      item.setAttribute('aria-disabled', 'true');
    } else {
      item.addEventListener('click', () => choose(option.value));
    }
    panel.appendChild(item);
  }

  function renderOptions() {
    panel.innerHTML = '';
    Array.from(selectEl.children).forEach(child => {
      if (child.tagName === 'OPTGROUP') {
        const label = document.createElement('div');
        label.className = 'custom-select__group-label';
        label.textContent = child.label;
        panel.appendChild(label);
        Array.from(child.children).forEach(option => {
          if (option.tagName === 'OPTION') appendOption(option);
        });
      } else if (child.tagName === 'OPTION') {
        appendOption(child);
      }
    });
    if (!panel.children.length) {
      const empty = document.createElement('div');
      empty.className = 'custom-select__empty';
      empty.textContent = '暂无可选项';
      panel.appendChild(empty);
    }
    sync();
  }

  function sync() {
    button.querySelector('.custom-select__value').textContent = currentLabel();
    const value = currentValue();
    panel.querySelectorAll('.custom-select__option').forEach(opt => {
      opt.setAttribute('aria-selected', String(opt.dataset.value === value));
    });
  }

  function choose(value) {
    selectEl.value = value;
    selectEl.dispatchEvent(new Event('change', { bubbles: true }));
    close();
    sync();
  }

  function open() {
    renderOptions();
    panel.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    const selected = panel.querySelector('.custom-select__option[aria-selected="true"]');
    if (selected && typeof selected.scrollIntoView === 'function') selected.scrollIntoView({ block: 'nearest' });
  }

  function close() {
    panel.hidden = true;
    button.setAttribute('aria-expanded', 'false');
  }

  function toggle() {
    if (panel.hidden) open(); else close();
  }

  button.addEventListener('click', event => {
    event.preventDefault();
    event.stopPropagation();
    toggle();
  });

  document.addEventListener('click', event => {
    if (!wrapper.contains(event.target)) close();
  });

  try {
    const descriptor = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
    if (descriptor && descriptor.get && descriptor.set) {
      Object.defineProperty(selectEl, 'value', {
        configurable: true,
        enumerable: true,
        get() { return descriptor.get.call(selectEl); },
        set(value) {
          descriptor.set.call(selectEl, value);
          sync();
        },
      });
    }
  } catch {}

  renderOptions();

  const api = { selectEl, wrapper, button, panel, sync, refresh: renderOptions, close };
  selectEl._customSelect = api;
  customSelectInstances.add(api);
  return api;
}

function syncCustomSelects() {
  customSelectInstances.forEach(instance => {
    try { instance.sync(); } catch {}
  });
}

function enhanceCaptureSelects() {
  [
    '#captureBackend',
    '#videoDevice',
    '#audioDevice',
    'select[name="captureResolution"]',
    'select[name="captureFps"]',
    '#decklinkFormatOptions',
    'select[name="decklinkRawFormat"]',
    'select[name="decklinkAudioChannels"]',
  ].forEach(selector => {
    const el = $(selector);
    if (el && el.nodeName === 'SELECT') enhanceCustomSelect(el);
  });
  enhanceDecklinkDeviceCombo();
}

function enhanceDecklinkDeviceCombo() {
  const input = $('input[name="decklinkDevice"]');
  const datalist = $('#decklinkDeviceOptions');
  if (!input || !datalist || input._decklinkCombo) return;
  const label = input.closest('label');
  if (!label) return;

  const wrapper = document.createElement('div');
  wrapper.className = 'custom-select custom-select--combo';
  const arrowButton = document.createElement('button');
  arrowButton.type = 'button';
  arrowButton.className = 'custom-select__combo-arrow';
  arrowButton.setAttribute('aria-label', '选择已发现的 DeckLink 设备');
  arrowButton.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
  const panel = document.createElement('div');
  panel.className = 'custom-select__panel';
  panel.setAttribute('role', 'listbox');
  panel.hidden = true;

  label.insertBefore(wrapper, input);
  input.removeAttribute('list');
  wrapper.appendChild(input);
  wrapper.appendChild(arrowButton);
  wrapper.appendChild(panel);

  function renderOptions() {
    panel.innerHTML = '';
    const options = Array.from(datalist.options || []);
    options.forEach(option => {
      const value = String(option.value || '').trim();
      if (!value) return;
      const item = document.createElement('div');
      item.className = 'custom-select__option';
      item.setAttribute('role', 'option');
      item.dataset.value = value;
      const occupiedBy = String(option.dataset.occupiedBy || '');
      item.innerHTML = occupiedBy
        ? `<span>${escapeHtml(value)}<small>已被“${escapeHtml(occupiedBy)}”占用</small></span>`
        : `<span>${escapeHtml(value)}</span>`;
      if (occupiedBy && sceneOwnerId()) {
        item.classList.add('is-disabled');
        item.setAttribute('aria-disabled', 'true');
      } else {
        item.addEventListener('click', () => {
          input.value = value;
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.dispatchEvent(new Event('change', { bubbles: true }));
          close();
        });
      }
      panel.appendChild(item);
    });
    if (!panel.children.length) {
      panel.innerHTML = '<div class="custom-select__empty">暂未发现设备，可手工输入设备名</div>';
    }
  }

  function open() {
    renderOptions();
    panel.hidden = false;
  }

  function close() {
    panel.hidden = true;
  }

  arrowButton.addEventListener('click', event => {
    event.preventDefault();
    event.stopPropagation();
    if (panel.hidden) open(); else close();
  });

  document.addEventListener('click', event => {
    if (!wrapper.contains(event.target)) close();
  });

  input._decklinkCombo = { close, refresh: renderOptions };
}

function renderCaptureDeviceSelect(select, devices, selected, emptyLabel, firstOption = null, captureBackend = '') {
  if (!select) return '';
  const current = String(selected ?? select.value ?? '').trim();
  const items = Array.isArray(devices) ? devices : [];
  const usage = captureBackend ? captureDeviceUsageMap() : new Map();
  const bound = Boolean(sceneOwnerId());
  select.replaceChildren();
  if (firstOption) select.add(new Option(firstOption.label, firstOption.value));
  items.forEach(device => {
    const value = String(device && (device.id || device.path) || '').trim();
    if (!value) return;
    const label = String(device.label || device.name || value);
    const canonicalValue = captureBackend === 'decklink' ? value.toLocaleLowerCase('en-US') : value;
    const conflict = usage.get(`${captureBackend}:${canonicalValue}`);
    const option = new Option(conflict ? `${label}（已被“${conflict.name || conflict.id}”占用）` : label, value);
    option.disabled = bound && Boolean(conflict);
    select.add(option);
  });
  const hasCurrent = current && Array.from(select.options).some(option => option.value === current);
  if (current && !hasCurrent) {
    const canonicalCurrent = captureBackend === 'decklink' ? current.toLocaleLowerCase('en-US') : current;
    const conflict = usage.get(`${captureBackend}:${canonicalCurrent}`);
    const option = new Option(
      conflict
        ? `当前配置：${current}（已被“${conflict.name || conflict.id}”占用）`
        : `当前配置：${current}（设备暂未发现）`,
      current,
    );
    option.disabled = bound && Boolean(conflict);
    select.add(option);
  }
  if (current && Array.from(select.options).some(option => option.value === current)) {
    select.value = current;
  } else if (!items.length && !firstOption) {
    select.add(new Option(emptyLabel, ''));
    select.value = '';
  } else if (!current && select.options.length) {
    const available = Array.from(select.options).find(option => !option.disabled);
    if (available) select.value = available.value;
    else {
      const unavailable = new Option('所有采集接口均已被其他任务占用', '', true, true);
      unavailable.disabled = true;
      select.add(unavailable, 0);
    }
  }
  if (select._customSelect) select._customSelect.refresh();
  return select.value;
}

function renderDecklinkDeviceOptions(devices = []) {
  const list = $('#decklinkDeviceOptions');
  if (!list) return;
  const usage = captureDeviceUsageMap();
  list.replaceChildren();
  for (const name of devices) {
    const value = String(name || '').trim();
    if (!value) continue;
    const option = new Option('', value);
    const conflict = usage.get(`decklink:${value.toLocaleLowerCase('en-US')}`);
    if (conflict) option.dataset.occupiedBy = conflict.name || conflict.id;
    list.appendChild(option);
  }
  $('input[name="decklinkDevice"]')?._decklinkCombo?.refresh();
}

const DECKLINK_COMMON_FORMATS = [
  { code: 'Hp59', label: '1080p 59.94' },
  { code: 'Hp60', label: '1080p 60' },
  { code: 'Hp50', label: '1080p 50' },
  { code: 'Hp30', label: '1080p 30' },
  { code: 'Hp29', label: '1080p 29.97' },
  { code: 'Hp25', label: '1080p 25' },
  { code: '24ps', label: '1080p 24' },
  { code: '23ps', label: '1080p 23.98' },
  { code: 'Hi59', label: '1080i 59.94' },
  { code: 'Hi60', label: '1080i 60' },
  { code: 'Hi50', label: '1080i 50' },
  { code: 'hp59', label: '720p 59.94' },
  { code: 'hp60', label: '720p 60' },
  { code: 'hp50', label: '720p 50' },
  { code: 'pal', label: 'PAL 720×576 25i' },
  { code: 'ntsc', label: 'NTSC 720×486 29.97i' },
];

function renderDecklinkFormatOptions(formats = []) {
  const list = $('#decklinkFormatOptions');
  if (!list) return;
  const previous = list.value || 'auto';
  const seen = new Set(['auto']);
  const commonOptions = DECKLINK_COMMON_FORMATS.map(item => {
    seen.add(item.code);
    return `<option value="${escapeHtml(item.code)}">${escapeHtml(item.label)}（${escapeHtml(item.code)}）</option>`;
  }).join('');
  const deviceOptions = (formats || []).filter(item => item && item.code && !seen.has(item.code)).map(format => {
    seen.add(format.code);
    const desc = `${format.width}x${format.height} ${format.fps} ${format.scan || ''}`.trim();
    return `<option value="${escapeHtml(format.code)}">${escapeHtml(desc)}（${escapeHtml(format.code)}）</option>`;
  }).join('');
  list.innerHTML = [
    '<option value="auto">自动检测（auto）</option>',
    `<optgroup label="常用格式">${commonOptions}</optgroup>`,
    deviceOptions ? `<optgroup label="设备支持格式">${deviceOptions}</optgroup>` : '',
  ].join('');
  if (!Array.from(list.options).some(option => option.value === previous)) list.add(new Option(previous, previous));
  list.value = previous;
  if (list._customSelect) list._customSelect.sync();
}

async function loadCaptureDevices({ force = false } = {}) {
  if (force) captureDeviceCache = null;
  if (!captureDeviceCache) {
    if (!captureDeviceLoadPromise) {
      captureDeviceLoadPromise = api('/api/devices').finally(() => {
        captureDeviceLoadPromise = null;
      });
    }
    captureDeviceCache = await captureDeviceLoadPromise;
  }
  const v4l2 = captureDeviceCache.v4l2 || {};
  const alsa = captureDeviceCache.alsa || {};
  const form = $('#sceneForm');
  const selectedVideo = form && form.elements.videoDevice ? form.elements.videoDevice.value : '';
  const selectedAudio = form && form.elements.audioDevice ? form.elements.audioDevice.value : 'disabled';
  renderCaptureDeviceSelect($('#videoDevice'), v4l2.devices || [], selectedVideo, '未发现视频设备', null, 'v4l2');
  renderCaptureDeviceSelect($('#audioDevice'), alsa.devices || [], selectedAudio, '未发现音频设备', {
    value: 'disabled',
    label: '不使用音频',
  });

  const videoCount = Array.isArray(v4l2.devices) ? v4l2.devices.length : 0;
  const audioCount = Array.isArray(alsa.devices) ? alsa.devices.length : 0;
  const errors = [];
  if (!videoCount && v4l2.error) errors.push(`视频设备发现失败：${v4l2.error}`);
  if (!audioCount && alsa.error) errors.push(`音频设备发现失败：${alsa.error}`);
  if (errors.length) {
    setV4l2Status(`${errors.join('；')}。请检查采集卡连接和设备工具安装。`, true);
  } else if (!videoCount) {
    setV4l2Status('未发现视频设备，请连接采集卡后点击“刷新设备”。', true);
  } else {
    const audioSummary = audioCount ? `、${audioCount} 个音频设备` : '，暂无音频设备（可保持“不使用音频”）';
    setV4l2Status(`已发现 ${videoCount} 个视频设备${audioSummary}，请选择要使用的信号。`);
  }

  const decklink = captureDeviceCache.decklink || {};
  renderDecklinkDeviceOptions(decklink.devices || []);
  if (decklink.devices && decklink.devices.length) {
    setDecklinkStatus(`已发现 ${decklink.devices.length} 个 DeckLink 输入设备`);
  } else {
    setDecklinkStatus(decklink.error || '未自动发现 DeckLink 设备，可继续手工输入设备名', true);
  }
  updateCaptureConflictFeedback({ onlyConflict: true });
  return captureDeviceCache;
}

let formatRequestId = 0;
async function loadDecklinkFormats(device) {
  const requestId = ++formatRequestId;
  const name = String(device || '').trim();
  renderDecklinkFormatOptions([]);
  if (!name) return;
  try {
    const result = await api(`/api/devices?decklinkDevice=${encodeURIComponent(name)}`);
    if (requestId !== formatRequestId || $('#sceneForm').elements.decklinkDevice.value.trim() !== name) return;
    const decklink = result.decklink || {};
    renderDecklinkFormatOptions(decklink.formats || []);
    if (decklink.formats && decklink.formats.length) {
      setDecklinkStatus(`已读取 ${decklink.formats.length} 个输入格式`);
    } else {
      setDecklinkStatus(decklink.error || '未读取到格式，可保留 auto 后在启动时重新检测', true);
    }
  } catch (error) {
    if (requestId === formatRequestId) setDecklinkStatus(`格式读取失败：${error.message}，可使用常用格式或自动检测`, true);
  }
}

function updateCaptureBackendFields() {
  const form = $('#sceneForm');
  const backend = form.elements.captureBackend.value;
  $$('[data-capture-backend]').forEach(group => {
    group.hidden = group.dataset.captureBackend !== backend;
  });
  formatRequestId++;
  if (sceneDraft?.sourceType !== 'capture' || !$('#view-scenes').classList.contains('active')) return;
  loadCaptureDevices().catch(error => {
    const status = backend === 'decklink' ? setDecklinkStatus : setV4l2Status;
    status(`设备发现失败：${error.message}`, true);
  });
  if (backend === 'decklink' && !updateCaptureConflictFeedback({ onlyConflict: true })) {
    loadDecklinkFormats(form.elements.decklinkDevice.value);
  }
}

function updateInputFields() {
  syncLiveDelayControls();
  syncEncodingControls();
}

function pipelineInputValues(pipeline) {
  const input = pipeline && pipeline.input || {};
  if (input.type === 'room') return { inputType: 'room', roomId: input.roomId };
  if (input.type === 'url') return { inputType: 'url', url: input.url };
  if (input.type === 'file' || input.type === 'playlist') return { inputType: 'file', mediaId: input.mediaId || (input.mediaIds || [])[0] || '' };
  if (input.type === 'scene') return { inputType: 'scene', sceneId: input.sceneId || '' };
  if (input.type === 'capture') {
    const capture = input.capture || {};
    if (capture.backend === 'decklink') {
      return {
        inputType: 'capture',
        captureBackend: 'decklink',
        decklinkDevice: capture.device,
        decklinkFormatCode: capture.formatCode || 'auto',
        decklinkRawFormat: capture.rawFormat || 'uyvy422',
        decklinkAudioChannels: Number(capture.audioChannels || 2),
      };
    }
    return {
      inputType: 'capture',
      captureBackend: 'v4l2',
      videoDevice: capture.videoDevice,
      audioDevice: capture.audioDevice || 'disabled',
    };
  }
  return { inputType: 'legacy', sourceId: pipeline && pipeline.sourceId };
}

function pipelineEncodingInput(pipeline) {
  if (pipeline && pipeline.input && pipeline.input.type) return normalizeEncodingInput(pipeline.input);
  const source = pipeline && pipeline.sourceId && state
    ? (state.sources || []).find(item => item.id === pipeline.sourceId)
    : null;
  return normalizeEncodingInput(source);
}

function pipelineEncodingValidationError(pipeline) {
  const settings = pipeline && pipeline.settings || {};
  const live = settings.live || {};
  const input = pipelineEncodingInput(pipeline);
  const requested = live.videoEncoder || 'auto';
  const hasVisual = input.sceneVisual || visualProcessingActive(settings);
  if (requested === 'copy' && (input.type === 'capture' || hasVisual)) {
    return '原样复制不能用于采集卡输入、水印或幻灯片，请选择自动或明确的视频编码器';
  }
  const mode = resolveEncodingMode(requested, input, hasVisual);
  const pipelineMode = pipeline.mode
    || (pipelineEnabledDestinations(pipeline).length > 1 || input.type === 'capture' ? 'shared-relay' : 'direct');
  if (mode === 'copy' && pipelineMode === 'direct') {
    return '原样复制必须使用共享转推，直连推送只支持 CPU 或 NVENC 编码';
  }
  if (mode !== 'unsupported') return '';
  return requested === 'auto'
    ? '自动模式无法识别当前输入，请选择明确的视频编码器'
    : '当前视频编码器无法识别，请选择自动或明确的视频编码器';
}

async function startPipeline(id) {
  const pipeline = (state.pipelines || []).find(item => item.id === id);
  if (!pipeline) return uiAlert('未找到分发任务');
  const inputError = validatePipelineInput(pipelineInputValues(pipeline), state, pipeline.id);
  if (inputError) {
    editPipeline(id);
    showPipelineValidationError(inputError);
    return;
  }
  const encodingError = pipelineEncodingValidationError(pipeline);
  if (encodingError) {
    editPipeline(id);
    showPipelineValidationError(encodingError);
    return;
  }
  if (!pipelineEnabledDestinations(pipeline).length) {
    editPipeline(id);
    showPipelineValidationError('这个分发任务没有启用的输出目标，请先添加至少一个已启用的目标端点');
    return;
  }
  if (!await confirmPipelineAction(pipeline, 'start')) return;
  pipelineCardMonitorState.suspended.add(id);
  try {
    await releasePipelineCardMonitor(id);
    await api(`/api/pipelines/${id}/start`, { method: 'POST', body: '{}' });
    await loadState();
    showToast('分发任务已启动');
  } catch (e) {
    uiAlert(e.message);
  } finally {
    pipelineCardMonitorState.suspended.delete(id);
    pumpPipelineCardMonitors();
  }
}

function settlePipelineAction(confirmed) {
  const resolve = pendingPipelineActionResolve;
  pendingPipelineActionResolve = null;
  if (resolve) resolve(Boolean(confirmed));
  const dialog = $('#pipelineActionDialog');
  if (dialog.open) dialog.close();
}

function confirmPipelineAction(pipeline, action) {
  const dialog = $('#pipelineActionDialog');
  const stopping = action === 'stop';
  const enabledDestinations = pipelineEnabledDestinations(pipeline);
  const destinationCount = enabledDestinations.length;

  if (pendingPipelineActionResolve) settlePipelineAction(false);
  dialog.dataset.action = stopping ? 'stop' : 'start';

  $('#pipelineActionTitle').textContent = stopping ? '确认停止推流？' : '确认启动推流？';
  $('#pipelineActionDescription').textContent = stopping
    ? '停止后当前输出目标将立即中断直播信号，本次运行会自动归档日志。'
    : '启动后将立即拉取输入源信号并向以下目标推流。';
  $('#pipelineActionPipelineName').textContent = pipeline.name || pipeline.id;
  const modeChip = $('#pipelineActionModeChip');
  if (modeChip) {
    const relayMode = (pipeline.mode || 'shared-relay') === 'shared-relay' ? '共享转推' : '独立输出';
    modeChip.textContent = relayMode;
    modeChip.hidden = false;
  }
  const inputSourceRow = $('#pipelineActionInputSource');
  if (inputSourceRow) {
    const inputMeta = pipelineInputTypeMeta(pipeline);
    inputSourceRow.className = 'pipeline-action-row';
    inputSourceRow.innerHTML = '<dt>输入信号</dt><dd><span class="action-dialog-proto">' + escapeHtml(inputMeta.label) + '</span><code>' + escapeHtml(describePipelineInput(pipeline)) + '</code></dd>';
    inputSourceRow.hidden = false;
  }
  $('#pipelineActionDestinationCount').textContent = destinationCount + ' 路输出目标';

  const destListEl = $('#pipelineActionDestinationList');
  if (destListEl) {
    destListEl.innerHTML = enabledDestinations.length
      ? enabledDestinations.map(d => {
          const proto = String(d.protocol || 'rtmp').toUpperCase();
          return '<span class="action-dest-pill"><i aria-hidden="true"></i><span>' + escapeHtml(d.name) + '</span><small>' + escapeHtml(proto) + '</small></span>';
        }).join('')
      : '';
  }

  const mark = $('#pipelineActionMark');
  mark.innerHTML = '<i data-lucide="' + (stopping ? 'octagon-alert' : 'play') + '" aria-hidden="true"></i>';
  const confirmButton = $('#confirmPipelineActionBtn');
  confirmButton.className = stopping ? 'danger' : 'primary';
  confirmButton.textContent = stopping ? '确认停止' : '确认启动';
  const cancelButton = $('#cancelPipelineActionBtn');
  if (cancelButton) cancelButton.textContent = '取消';
  refreshIcons();

  return new Promise(resolve => {
    pendingPipelineActionResolve = resolve;
    if (!dialog.open) dialog.showModal();
    (stopping ? cancelButton : confirmButton).focus();
  });
}

function openLiveDelayStopDialog(pipeline) {
  const dialog = $('#liveDelayStopDialog');
  const active = state.monitor && (state.monitor.activePipelines || []).find(item => item.pipelineId === pipeline.id);
  const configuredSeconds = Number(pipeline.settings && pipeline.settings.live && pipeline.settings.live.delaySeconds) || 20;
  const remainingSeconds = Math.max(0, Math.ceil(Number(active && active.liveDelay && active.liveDelay.remainingSeconds) || configuredSeconds));
  pendingLiveDelayStopPipelineId = pipeline.id;
  $('#liveDelayStopMessage').textContent = active && active.status === 'draining'
    ? `当前仍有约 ${remainingSeconds} 秒延时内容待播。可以继续等待播完，或立即切断并丢弃剩余内容。`
    : `当前直播设置了 ${configuredSeconds} 秒延时。停止直播会先停止输入并播完缓冲内容；切断直播会立即丢弃延时内容并断流。`;
  if (!dialog.open) dialog.showModal();
  $('#cancelLiveDelayStopBtn').focus();
}

function setLiveDelayStopPending(pending) {
  for (const id of ['drainLiveDelayBtn', 'discardLiveDelayBtn', 'cancelLiveDelayStopBtn']) {
    $(`#${id}`).disabled = Boolean(pending);
  }
}

async function requestPipelineStop(id, mode) {
  setLiveDelayStopPending(true);
  try {
    await api(`/api/pipelines/${id}/stop`, {
      method: 'POST',
      body: JSON.stringify({ mode }),
    });
    if ($('#liveDelayStopDialog').open) $('#liveDelayStopDialog').close();
    await loadState();
    showToast(mode === 'drain' ? '输入已停止，将播完延时内容后结束直播' : '直播已切断');
  } catch (e) {
    uiAlert(e.message);
  } finally {
    setLiveDelayStopPending(false);
  }
}

async function stopPipeline(id) {
  const pipeline = (state.pipelines || []).find(item => item.id === id);
  if (!pipeline) return uiAlert('未找到分发任务');
  const active = state.monitor && (state.monitor.activePipelines || []).find(item => item.pipelineId === id);
  const liveSettings = pipeline.settings && pipeline.settings.live || {};
  const hasLiveDelay = liveSettings.delayEnabled === true || Boolean(active && active.liveDelay && active.liveDelay.enabled);
  if (hasLiveDelay && ['running', 'starting', 'fallback', 'draining'].includes(pipelineRuntimeStatus(pipeline))) {
    return openLiveDelayStopDialog(pipeline);
  }
  if (!await confirmPipelineAction(pipeline, 'stop')) return;
  return requestPipelineStop(id, 'discard');
}

function monitorLiveProgress(video, id) {
  let last = video.currentTime;
  let changed = performance.now();
  let stableSince = changed;
  let recoveredGap = false;
  let lastFrames = 0;
  let frameChanged = changed;
  clearInterval(inputPreviewState.progressTimer);
  inputPreviewState.progressTimer = setInterval(() => {
    if (inputPreviewState.id !== id || !$('#inputPreviewDialog').open) return;
    const now = performance.now();
    const quality = video.getVideoPlaybackQuality?.();
    const shown = quality ? quality.totalVideoFrames - quality.droppedVideoFrames : 0;
    if (shown > lastFrames) {
      frameChanged = now;
      lastFrames = shown;
    }
    if (video.paused || document.hidden) {
      last = video.currentTime;
      stableSince = frameChanged = changed = now;
      return;
    }
    if (shown && now - frameChanged >= 5500) {
      recoverInputPreview('画面已停止更新，正在恢复…');
      return;
    }
    if (video.currentTime > last + 0.01) {
      last = video.currentTime;
      changed = now;
      recoveredGap = false;
      if (now - stableSince > 15000) inputPreviewState.recoveryAttempts = 0;
      return;
    }
    if (now - changed < 1400) return;
    stableSince = now;
    const ranges = video.buffered;
    if (ranges.length && !recoveredGap) {
      const i = ranges.length - 1;
      const start = ranges.start(i);
      const end = ranges.end(i);
      if (end - last > 0.9 && end - start > 0.4) {
        recoveredGap = true;
        video.currentTime = Math.max(start + 0.03, end - 0.75);
        return;
      }
    }
    if (now - changed >= 5000) recoverInputPreview('监看已停止推进，正在恢复…');
  }, 500);
}

async function bufferLivePreview(video, current) {
  // Hold a few short fMP4 fragments before starting the audio clock.
  const deadline = performance.now() + 6500;
  while (current() && !video.error && performance.now() < deadline) {
    const ranges = video.buffered;
    if (ranges.length && ranges.end(0) - ranges.start(0) >= 0.85) return;
    await new Promise(resolve => setTimeout(resolve, 60));
  }
}

async function openPipelinePreview(id) {
  if (inputPreviewState.closing) return;
  const pipeline = (state.pipelines || []).find(item => item.id === id);
  if (!pipeline) return uiAlert('未找到分发任务');
  const releasing = Promise.all([releasePipelineCardMonitor(id), releaseInputPreview()]);
  inputPreviewState.pipelineId = id;
  const generation = inputPreviewState.generation;
  const current = () => generation === inputPreviewState.generation
    && inputPreviewState.pipelineId === id && $('#inputPreviewDialog').open;
  const request = pipelineMonitorRequest(pipeline);
  const live = Boolean(request.pipelineId);
  inputPreviewState.programMonitor = live;
  const title = live ? '播出画面预览' : request.input?.type === 'scene' ? '场景合成预览' : '输入源预览';
  $('#inputPreviewTitle').textContent = title;
  $('#closeInputPreviewBtn').setAttribute('aria-label', '关闭' + title);
  const dialog = $('#inputPreviewDialog');
  renderInputPreview({ state: 'connecting', sourceLabel: pipeline.name || '当前节目', latencyMs: 1000 });
  if (!dialog.open) dialog.showModal();
  try {
    await releasing;
    if (!current()) return;
    const preview = await requestCapturePreview('/api/previews?format=mp4', {
      method: 'POST',
      body: JSON.stringify({ ...request, format: 'mp4', audio: true }),
    }, current, 6);
    if (!current()) return stopStudioPreviewSession(preview.id);
    inputPreviewState.id = preview.id;
    renderInputPreview(preview);
    const video = $('#inputPreviewVideo');
    const url = `/api/previews/${encodeURIComponent(preview.id)}/stream?format=mp4&epoch=${Date.now()}`;
    if (!inputPreviewState.nativeOnly && typeof attachLivePreview === 'function') {
      inputPreviewState.player = attachLivePreview(video, url, () => {
        if (!current() || inputPreviewState.id !== preview.id) return;
        if (!video.currentTime) inputPreviewState.nativeOnly = true;
        recoverInputPreview('预览连接中断，正在恢复…');
      });
    }
    if (!inputPreviewState.player) {
      video.src = url;
      video.load();
    }
    armInputPreviewVideoWatchdog(preview.id);
    scheduleInputPreviewPoll();
    await bufferLivePreview(video, current);
    if (current()) {
      monitorLiveProgress(video, preview.id);
      await playInputPreviewWithAudio();
    }
  } catch (error) {
    if (current()) renderInputPreview({ state: 'failed', message: /Program|没有可用的节目/.test(error.message)
      ? '节目流暂时不可用，请刷新预览。'
      : friendlyPipelineError(error.message), sourceLabel: pipeline.name || '当前节目' });
  }
}

async function duplicatePipeline(id) {
  const pipeline = (state.pipelines || []).find(item => item.id === id);
  if (!pipeline) return uiAlert('未找到分发任务');
  if (pipeline.input?.type !== 'scene' || pipelineCaptureResource(pipeline)) {
    openNewPipelineForm();
    const form = $('#pipelineForm');
    setControlValue(form, 'name', `${pipeline.name || '分发任务'} 副本`);
    setControlValue(form, 'mode', pipeline.mode || 'shared-relay');
    setSelectedDestinationIds(pipeline.destinationIds || []);
    fillSettingsForm(form, pipeline.settings || {});
    pipelineWatermarks = structuredClone(pipeline.settings?.watermarks || []);
    pipelineSlideshow = structuredClone(pipeline.settings?.slideshow || pipelineSlideshow);
    pipelineNoSignalImage = structuredClone(pipeline.settings?.noSignalImage || null);
    renderPipelineOverlays();
    renderNoSignalImage();
    switchPipelineSection('input');
    return;
  }
  const payload = {
    name: `${pipeline.name || '分发任务'} 副本`,
    input: { type: 'scene', sceneId: pipeline.input.sceneId },
    destinationIds: Array.isArray(pipeline.destinationIds) ? [...pipeline.destinationIds] : [],
    mode: pipeline.mode || 'shared-relay',
    settings: JSON.parse(JSON.stringify(pipeline.settings || {})),
  };
  try {
    await api('/api/pipelines', { method: 'POST', body: JSON.stringify(payload) });
    await loadState();
    showToast(`已创建“${payload.name}”`);
  } catch (error) {
    showToast(error.message);
  }
}

const audioBusy = new Set();
function audioMark(p) {
  const live = state.programs?.[p.id];
  const scene = live?.pendingAudio;
  const a = live?.appliedAudio;
  return scene && a && (a.offsetMs !== (scene.offsetMs || 0) || a.gainDb !== (scene.gainDb || 0) || a.mute !== !!scene.mute)
    ? '待应用 · '+(scene.offsetMs || 0)+' ms / '+(scene.gainDb || 0)+' dB'+(scene.mute?' / 静音':'') : '';
}
function syncAudioMarks(){
  for(const btn of document.querySelectorAll('[data-action="refresh-program"]')){
    const p=state.pipelines.find(x=>x.id===btn.dataset.id);
    if(!p)continue;
    const mark=audioMark(p);
    btn.title=mark || '刷新当前播出内容';
    btn.classList.toggle('audio-pending',!!mark);
    btn.classList.toggle('audio-busy',audioBusy.has(p.id));
    btn.disabled=audioBusy.has(p.id);
  }
}
function openSceneAudio(id){
  const scene=findScene(id);
  if(!scene)return;
  const live=Object.values(state.programs || {}).find(p=>p?.sceneId===id);
  if(!live?.pipelineId || !live.switchedAt)return showToast('播出状态已变化，请刷新后重试');
  const {pipelineId,switchedAt}=live;
  const audio=live.pendingAudio || live.appliedAudio || scene;
  const dlg=$('#audioAdjust'),form=dlg.querySelector('form');
  dlg.querySelector('h2').textContent='高级修改 · '+scene.name;
  const set=(key,val)=>{form.elements[key].value=val;form.elements[key+'Range'].value=val};
  for(const key of ['offsetMs','gainDb']){
    set(key,audio[key]||0);
    const n=form.elements[key],r=form.elements[key+'Range'];
    r.oninput=()=>n.value=r.value;
    n.oninput=()=>{if(n.validity.valid)r.value=n.value};
  }
  form.elements.mute.checked=!!audio.mute;
  form.querySelector('[data-defaults]').onclick=()=>{
    set('offsetMs',scene.offsetMs??0);
    set('gainDb',scene.gainDb??0);
    form.elements.mute.checked=!!scene.mute;
  };
  form.querySelector('[data-close]').onclick=()=>dlg.close();
  form.onsubmit=async e=>{
    e.preventDefault();
    const submit=form.querySelector('[type=submit]');
    submit.disabled=true;
    const patch={offsetMs:form.elements.offsetMs.valueAsNumber,gainDb:form.elements.gainDb.valueAsNumber,mute:form.elements.mute.checked};
    try{
      const program=await api('/api/scenes/'+encodeURIComponent(id)+'/live-audio',{
        method:'POST',body:JSON.stringify({...patch,pipelineId,switchedAt})
      });
      if(state.programs?.[pipelineId]?.switchedAt===switchedAt)state.programs[pipelineId]=program;
      dlg.close();
      syncAudioMarks();
      showToast('已暂存，请在分发任务点击刷新应用');
    }catch(err){showToast(err.message)}finally{submit.disabled=false}
  };
  dlg.dataset.theme=document.querySelector('.console-app')?.dataset.theme || 'light';
  dlg.showModal();
}
async function refreshPipelineProgram(id) {
  if(audioBusy.has(id))return;
  const p=state.pipelines.find(x=>x.id===id);
  const sceneId=state.programs?.[id]?.sceneId;
  if(!p || !sceneId || !pipelineStatusIsActive(pipelineRuntimeStatus(p))){
    await loadState();showToast('已更新任务状态');return;
  }
  const scene=findScene(sceneId);
  if(scene?.sourceType==='capture' && !await uiConfirm('刷新采集卡会短暂播出无信号画面，是否继续？'))return;
  if(scene?.sourceType==='playlist' && (scene.playlist?.length>1 || scene.loop===false) && !await uiConfirm('刷新此播放列表会从头播放，是否继续？'))return;
  audioBusy.add(id);syncAudioMarks();
  try{
    const program=await api('/api/pipelines/'+encodeURIComponent(id)+'/refresh-live',{method:'POST',body:JSON.stringify({sceneId,switchedAt:state.programs?.[id]?.switchedAt})});
    state.programs[id]=program;
    showToast('已刷新直播源，音频设置已应用');
    await loadState();
  }catch(error){showToast(error.message)}
  finally{audioBusy.delete(id);syncAudioMarks()}
}

async function deleteItem(collection, id) {
  if (!await uiConfirm('确认删除？')) return;
  try {
    await api(`/api/${collection}/${id}`, { method: 'DELETE' });
  } catch (error) {
    return uiAlert(error.message);
  }
  await loadState();
  showToast('已删除');
}

async function toggleRoom(id, enabled) {
  const room = (state.rooms || []).find(item => item.id === id);
  const name = room ? `“${room.name}”` : '';
  if (!await confirmDangerousAction(`确认${enabled ? '启用' : '停用'}本地直播间${name}？`, enabled ? '确认启用' : '确认停用')) return;
  await api(`/api/rooms/${id}`, { method: 'PUT', body: JSON.stringify({ enabled }) });
  await loadState();
}

async function toggleDestination(id, enabled) {
  const destination = (state.destinations || []).find(item => item.id === id);
  const name = destination ? `“${destination.name}”` : '';
  const detail = enabled
    ? '启用后，正在运行且已选择此平台的任务会立即接入该输出。'
    : '禁用后，仅该平台会立即断流，其他平台和共享中继保持运行。';
  if (!await confirmDangerousAction(`确认${enabled ? '启用' : '停用'}输出目标${name}？\n\n${detail}`, enabled ? '确认启用' : '确认停用')) return;
  await api(`/api/destinations/${id}`, { method: 'PUT', body: JSON.stringify({ enabled }) });
  await loadState();
}

async function editDestination(id) {
  const destination = (state.destinations || []).find(item => item.id === id);
  if (!destination) return uiAlert('未找到输出目标');
  const inUse = state.monitor?.outputs?.some(o => o.destinationId === id && pipelineStatusIsActive(o.status)) ||
    (destination.enabled !== false && state.pipelines?.some(p =>
      p.destinationIds?.includes(id) && pipelineStatusIsActive(pipelineRuntimeStatus(p))));
  if (inUse && !await uiConfirm('该路正在使用中，是否继续编辑？', '编辑推流目标', false, '继续编辑')) return;
  editingDestinationId = id;
  const form = $('#destinationForm');
  setControlValue(form, 'name', destination.name || '');
  setControlValue(form, 'protocol', destination.protocol || 'rtmp');
  setControlValue(form, 'server', destination.server || '');
  setControlValue(form, 'streamKey', destination.streamKey || '');
  setControlValue(form, 'url', destination.url || '');
  updateDestinationEditUi();
  show('destinations');
  setEntityFormVisible('#destinationForm', true);
}

async function editRoom(id) {
  const room = (state.rooms || []).find(item => item.id === id);
  if (!room) return uiAlert('未找到本地直播间');
  const inUse = room.status === 'live' || state.pipelines?.some(p => {
    if (!pipelineStatusIsActive(pipelineRuntimeStatus(p))) return false;
    const sceneId = state.programs?.[p.id]?.sceneId || p.input?.sceneId;
    return sceneId ? findScene(sceneId)?.roomId === id : p.input?.type === 'room' && p.input.roomId === id;
  });
  if (inUse && !await uiConfirm('该路正在使用中，是否继续编辑？', '编辑本地直播间', false, '继续编辑')) return;
  editingRoomId = id;
  const form = $('#roomForm');
  setControlValue(form, 'name', room.name || '');
  setControlValue(form, 'streamName', room.streamName || '');
  updateRoomEditUi();
  show('rooms');
  setEntityFormVisible('#roomForm', true);
}

function editPipeline(id) {
  const pipeline = (state.pipelines || []).find(item => item.id === id);
  if (!pipeline) return uiAlert('未找到分发任务');
  setPipelineFormReadOnly(false);
  const current=state.programs?.[id];
  if(pipelineRuntimeStatus(pipeline)==='running' && current?.sceneId && current.switchedAt &&
      authState.role!=='viewer' && pipeline.mode!=='direct' && pipeline.settings?.live?.videoEncoder!=='copy'){
    liveEncodingEdit={id,sceneId:current.sceneId,switchedAt:current.switchedAt,legacyAutoLevel:current.legacyAutoLevel};
  }
  if (['running', 'starting', 'fallback', 'draining'].includes(pipelineRuntimeStatus(pipeline))) {
    pipelineReadOnly = true;
  } else {
    pipelineReadOnly = false;
  }

  advancePipelineFormGeneration();
  editingPipelineId = id;
  const form = $('#pipelineForm');
  $('#uploadWatermarkBtn').disabled = false;
  $('#uploadSlideshowBtn').disabled = false;
  $('#watermarkStatus').classList.remove('error');
  $('#slideshowStatus').classList.remove('error');
  setControlValue(form, 'name', pipeline.name || '');
  setControlValue(form, 'mode', pipeline.mode || 'shared-relay');
  setSelectedDestinationIds(pipeline.destinationIds || []);

  renderPipelineInputReferences();
  setControlValue(form, 'sceneId', pipeline.input?.type === 'scene' ? pipeline.input.sceneId : '', '原场景已不存在');
  updateInputFields();

  fillSettingsForm(form, pipeline.settings || {});
  if(liveEncodingEdit?.legacyAutoLevel)form.elements.level.value='auto';
  const settings = pipeline.settings || {};
  pipelineNoSignalImage = settings.noSignalImage && settings.noSignalImage.path
    ? { ...settings.noSignalImage }
    : null;
  pipelineWatermarks = Array.isArray(settings.watermarks)
    ? settings.watermarks.map(item => ({ ...item }))
    : settings.watermark ? [{ ...settings.watermark }] : [];
  const slideshow = settings.slideshow || {};
  pipelineSlideshow = {
    images: Array.isArray(slideshow.images) ? slideshow.images.map(item => ({ ...item })) : [],
    intervalMs: Number(slideshow.intervalMs) || 2000,
    transitionMs: 0,
    loop: true,
    ...(slideshow.layout ? { layout: { ...slideshow.layout } } : {}),
  };
  setControlValue(form, 'slideshowIntervalMs', pipelineSlideshow.intervalMs);
  renderPipelineOverlays();
  renderNoSignalImage();
  syncLiveDelayControls(form);
  syncEncodingControls(form);
  if ($('#pipelineValidationSummary')) {
    $('#pipelineValidationSummary').hidden = true;
    $('#pipelineValidationSummary').textContent = '';
  }
  switchPipelineSection('basic', { focus: false });
  setPipelineFormReadOnly(pipelineReadOnly);
  if(liveEncodingEdit){
    liveEncodingEdit.values=liveEncodingValues(form);
    switchPipelineSection('video',{focus:false});
  }
  show('distribution');
  setPipelineFormVisible(true);
}

window.startPipeline = startPipeline;
window.stopPipeline = stopPipeline;
window.deleteItem = deleteItem;
window.toggleRoom = toggleRoom;
window.toggleDestination = toggleDestination;
window.copyText = copyText;
window.confirmDangerousAction = confirmDangerousAction;
window.editRoom = editRoom;
window.editPipeline = editPipeline;
window.editDestination = editDestination;
window.addSelectedDestination = addSelectedDestination;
window.removeSelectedDestination = removeSelectedDestination;

async function loadDevices() {
  const d = await api('/api/devices');
  $('#deviceText').textContent = JSON.stringify(d, null, 2);
}

const TASK_LOG_KINDS = new Set(['relay', 'destination']);

function taskLogs(logs = []) {
  return logs.filter(entry => entry && TASK_LOG_KINDS.has(entry.kind)).sort((a, b) => {
    if (Boolean(a.active) !== Boolean(b.active)) return a.active ? -1 : 1;
    return (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0);
  });
}

function reportRunForLog(entry, runs = []) {
  if (!entry || entry.active) return null;
  const logTime = Date.parse(entry.timestamp);
  if (!Number.isFinite(logTime)) return null;
  return runs.filter(run => {
    if (!run?.id || run.pipelineId !== entry.pipelineId) return false;
    if (entry.kind === 'destination'
      && !(run.destinations || []).some(destination => destination.id === entry.destinationId)) return false;
    const startedAt = Date.parse(run.startedAt);
    const endedAt = Date.parse(run.endedAt);
    // Log filenames truncate milliseconds. Never extend a run past its actual stop.
    return endedAt >= startedAt && logTime >= Math.floor(startedAt / 1000) * 1000 && logTime <= endedAt;
  }).sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))[0] || null;
}

async function resolveLogReport(entry) {
  if (!entry.active && entry.reportRun) return entry;
  // A stop can rename the selected file while the log page stays open.
  const { logs = [] } = await api('/api/logs');
  const archivedPrefix = entry.file.replace(/\.log$/, '~');
  const current = logs.find(log => log.file === entry.file)
    || logs.find(log => log.file.startsWith(archivedPrefix));
  if (!current) throw new Error('日志已变更，请刷新列表后重新选择');
  if (current.active) return { ...current, reportRun: null };
  const { runs = [] } = await api('/api/reports/runs');
  const reportRun = reportRunForLog(current, runs);
  if (reportRun) return { ...current, reportRun };
  // Earlier segments of a running task are inactive after log rotation.
  const pipeline = state?.pipelines?.find(item => item.id === current.pipelineId);
  const startedAt = Date.parse(pipeline?.lastStartedAt);
  if (Date.parse(current.timestamp) >= Math.floor(startedAt / 1000) * 1000
    && logs.some(log => log.pipelineId === current.pipelineId && log.active)) return current;
  throw new Error('未找到这次推流的报告，请刷新日志列表后重试');
}

function selectedLogEntry() {
  return logCatalog.get($('#logSelect').value) || null;
}

function syncLogActions() {
  const entry = selectedLogEntry();
  $('#downloadLogReportBtn').disabled = !entry || !entry.pipelineId;
  $('#deleteLogBtn').disabled = !entry || entry.deletable !== true;
}

async function loadLogs(selectedFile = '') {
  const select = $('#logSelect');
  const preferredFile = selectedFile || select.value;
  const [data, reportData] = await Promise.all([api('/api/logs'), api('/api/reports/runs')]);
  const runs = Array.isArray(reportData.runs) ? reportData.runs : [];
  const logs = taskLogs(Array.isArray(data.logs) ? data.logs : []).map(entry => ({
    ...entry,
    reportRun: reportRunForLog(entry, runs),
  }));
  logCatalog = new Map(logs.map(entry => [entry.file, entry]));
  select.innerHTML = '<option value="">请选择任务或平台日志</option>' + logs.map(entry => (
    `<option value="${escapeHtml(entry.file)}">${escapeHtml(entry.displayName)}${entry.active ? '（运行中）' : ''}</option>`
  )).join('');
  select.value = preferredFile && logCatalog.has(preferredFile) ? preferredFile : '';
  syncLogActions();
  if (!logs.length) $('#logText').textContent = '暂无可用的分发任务或平台日志';
  else if (!select.value) $('#logText').textContent = '请选择任务或平台日志';
}

$('#logSelect').addEventListener('change', async event => {
  const file = event.target.value;
  syncLogActions();
  if (!file) {
    $('#logText').textContent = '请选择日志文件';
    return;
  }
  const data = await api(`/api/logs?file=${encodeURIComponent(file)}`);
  $('#logText').textContent = data.content || '空日志';
});

async function deleteSelectedLog() {
  const entry = selectedLogEntry();
  if (!entry || entry.deletable !== true) return;
  if (!await confirmDangerousAction(`确认删除日志“${entry.displayName}”？`)) return;
  try {
    await api(`/api/logs?file=${encodeURIComponent(entry.file)}`, { method: 'DELETE' });
    await loadLogs();
    $('#logText').textContent = '请选择任务或平台日志';
    showToast('日志已删除');
  } catch (error) {
    showToast(error.status === 409 ? '日志正在运行，无法删除' : error.message);
    syncLogActions();
  }
}

function reportFilenameForEntry(entry = {}) {
  const base = String(entry.displayName || '分发任务报告')
    .replace(/[\\/:*?"<>|]/g, char => (char === ':' ? '.' : '-'))
    .replace(/\s*-\s*/g, ' - ')
    .trim();
  return `${base}.pdf`;
}

async function downloadSelectedLogReport() {
  const selected = selectedLogEntry();
  if (!selected?.pipelineId) return;
  const button = $('#downloadLogReportBtn');
  button.disabled = true;
  try {
    const entry = await resolveLogReport(selected);
    const reportUrl = entry.reportRun
      ? new URL(`/api/reports/runs/${encodeURIComponent(entry.reportRun.id)}`, window.location.origin)
      : new URL(`/api/reports/pipelines/${encodeURIComponent(entry.pipelineId)}`, window.location.origin);
    if (entry.destinationId) reportUrl.searchParams.set('destinationId', entry.destinationId);
    const response = await fetch(`${reportUrl.pathname}${reportUrl.search}`, {
      headers: { accept: 'application/pdf' },
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      if (response.status === 401) handleUnauthorized();
      throw new Error(payload.error || `HTTP ${response.status}`);
    }
    const contentType = response.headers.get('content-type') || 'application/pdf';
    if (!contentType.includes('application/pdf')) throw new Error('报告文件格式异常');
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = reportFilenameForEntry(entry);
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('PDF 报告已下载');
  } catch (error) {
    showToast(error.message);
  } finally {
    syncLogActions();
  }
}

$('#deleteLogBtn').addEventListener('click', deleteSelectedLog);
$('#downloadLogReportBtn').addEventListener('click', downloadSelectedLogReport);

$('#roomForm').addEventListener('submit', async event => {
  event.preventDefault();
  const fd = new FormData(event.target);
  const wasEditing = Boolean(editingRoomId);
  const payload = {
    name: fd.get('name'),
    streamName: fd.get('streamName'),
  };
  await api(editingRoomId ? `/api/rooms/${editingRoomId}` : '/api/rooms', {
    method: editingRoomId ? 'PUT' : 'POST',
    body: JSON.stringify({
      ...payload,
    }),
  });
  resetRoomForm();
  setEntityFormVisible('#roomForm', false);
  await loadState();
  showToast(wasEditing ? '本地直播间已修改' : '本地直播间已保存');
});

$('#pipelineForm').addEventListener('submit', async event => {
  event.preventDefault();
  if (pipelineReadOnly) return showToast(liveEncodingEdit?'请点击底部「刷新」应用编码参数':'当前任务仅可查看');
  if (pipelineSubmitPending) return;
  const delayState = syncLiveDelayControls(event.target);
  const fd = new FormData(event.target);
  const inputError = validatePipelineInput(fd, state, editingPipelineId);
  if (inputError) return showPipelineValidationError(inputError);
  const encodingState = syncEncodingControls(event.target);
  if (encodingState.error) return showPipelineValidationError(encodingState.error);
  if (!pipelineEnabledDestinations({ destinationIds: selectedDestinationIds }).length) {
    return showPipelineValidationError('请至少添加一个已启用的输出目标');
  }
  const submitGeneration = pipelineFormGeneration;
  const submitEditingPipelineId = editingPipelineId;
  const wasEditing = Boolean(submitEditingPipelineId);
  try {
    const payload = {
      name: fd.get('name'),
      ...buildPipelineInput(event.target),
      destinationIds: selectedDestinationIds,
      mode: delayState.enabled || !editingPipelineId ? 'shared-relay' : fd.get('mode') || 'shared-relay',
      settings: settingsFromForm(event.target),
    };
    setPipelineSubmitPending(true);
    await api(submitEditingPipelineId ? `/api/pipelines/${submitEditingPipelineId}` : '/api/pipelines', {
      method: submitEditingPipelineId ? 'PUT' : 'POST',
      body: JSON.stringify(payload),
    });
    const ownsSavedForm = pipelineFormOwns(submitGeneration, submitEditingPipelineId);
    if (pipelineFormOwns(submitGeneration, submitEditingPipelineId)) {
      resetPipelineForm();
      setPipelineFormVisible(false);
    }
    await loadState();
    if (ownsSavedForm) showToast(wasEditing ? '分发任务已修改' : '分发任务已保存');
  } catch (error) {
    if (pipelineFormOwns(submitGeneration, submitEditingPipelineId)) showPipelineValidationError(error.message);
  } finally {
    setPipelineSubmitPending(false);
  }
});

$('#destinationForm').addEventListener('submit', async event => {
  event.preventDefault();
  const wasEditing = Boolean(editingDestinationId);
  const existingDestination = editingDestinationId
    ? (state.destinations || []).find(item => item.id === editingDestinationId)
    : null;
  try {
    await api(editingDestinationId ? `/api/destinations/${editingDestinationId}` : '/api/destinations', {
      method: editingDestinationId ? 'PUT' : 'POST',
      body: JSON.stringify(destinationPayloadFromForm(event.target, existingDestination)),
    });
    resetDestinationForm();
    setEntityFormVisible('#destinationForm', false);
    await loadState();
    showToast(wasEditing ? '输出目标已修改' : '输出目标已保存');
  } catch (error) {
    await uiAlert(error.message || '输出目标保存失败，请检查配置后重试');
  }
});

$$('[data-studio-tab]').forEach(button => button.addEventListener('click', () => switchStudioTab(button.dataset.studioTab)));
$('#newSceneBtn').addEventListener('click', startNewScene);
$('#sceneForm').addEventListener('submit', event => {
  event.preventDefault();
  saveScene();
});
$('#resetSceneBtn').addEventListener('click', () => selectStudioScene(selectedSceneId));
$('#deleteSceneBtn').addEventListener('click', () => {
  if (selectedSceneId) deleteScene(selectedSceneId);
});
$$('[data-scene-source-type]').forEach(button => button.addEventListener('click', () => {
  sceneDraft.sourceType = button.dataset.sceneSourceType;
  renderSceneSourceType();
}));
$('#openMediaPickerBtn').addEventListener('click', openMediaPicker);
$('#closeMediaPickerBtn').addEventListener('click', () => $('#mediaPickerDialog').close());
$('#cancelMediaSelectionBtn').addEventListener('click', () => $('#mediaPickerDialog').close());
$('#confirmMediaSelectionBtn').addEventListener('click', confirmMediaSelection);
$('#uploadMediaBtn').addEventListener('click', uploadMediaFiles);
$('#cancelMediaUploadBtn').addEventListener('click', cancelMediaUpload);
$('#mediaUploadInput').addEventListener('change', renderMediaUploadSelection);

const contentBox = document.createElement('dialog');
contentBox.id='layerContent';
contentBox.innerHTML='<header><strong></strong><button type="button" aria-label="关闭">×</button></header>';
document.body.append(contentBox);
const panel=$('#layers');
const sections=[...panel.children].filter(el=>el.tagName==='DETAILS');
const launch=document.createElement('button');
launch.type='button';
launch.id='launchLayers';
launch.innerHTML='<b>场景叠加</b>';
launch.append($('#layerCount'));
panel.before(launch);
panel.hidden=true;
sections.forEach(section=>{
  section.open=true;
  section.querySelector('summary').hidden=true;
  contentBox.append(section);
});
contentBox.querySelector('button').onclick=()=>contentBox.close();
let liveLayerTarget=null;
const syncLayers=document.createElement('button');
syncLayers.type='button';
syncLayers.className='primary';
syncLayers.style.marginLeft='10px';
syncLayers.hidden=true;
syncLayers.textContent='保存并同步到分发任务';
$('#overlayLayoutAdjustBtn').after(syncLayers);
launch.onclick=()=>{
  const p=Object.values(state.programs||{}).find(x=>x?.sceneId===selectedSceneId && x.liveLayers);
  if(sceneLocked() && !p)return showToast('当前任务暂不支持直播修改叠加');
  if(p){
    const scene=findScene(selectedSceneId);
    sceneDraft=cloneSceneDraft(scene);
    renderSceneWatermarks();
    liveLayerTarget={id:scene.id,pipelineId:p.pipelineId,switchedAt:p.switchedAt,updatedAt:scene.updatedAt};
    syncLayers.hidden=false;
  }
  openOverlayLayoutEditor('watermark',sceneDraft);
};
syncLayers.onclick=async()=>{
  const target=liveLayerTarget;
  if(!target || target.id!==selectedSceneId || overlayLayoutState.scene!==sceneDraft)return;
  if(overlayLayoutState.editing)toggleOverlayLayoutAdjustment();
  syncLayers.disabled=true;
  syncLayers.textContent='正在同步…';
  try{
    const {watermarks,slideshow}=sceneDraft;
    const saved=await api('/api/scenes/'+encodeURIComponent(target.id)+'/live-layers',{
      method:'POST',body:JSON.stringify({...target,watermarks,slideshow})
    });
    Object.assign(findScene(target.id),saved);
    if(target===liveLayerTarget)$('#overlayLayoutDialog').close();
    showToast('叠加已保存并同步到分发任务');
    await loadState();
  }catch(e){showToast(e.message);setOverlayLayoutStatus(e.message);}
  finally{syncLayers.disabled=false;syncLayers.textContent='保存并同步到分发任务';}
};
$('#overlayLayoutDialog').addEventListener('close',()=>{
  if(liveLayerTarget?.id===selectedSceneId && liveLayerTarget){
    sceneDraft=cloneSceneDraft(findScene(selectedSceneId));
    renderSceneWatermarks();
  }
  liveLayerTarget=null;
  syncLayers.hidden=true;
});
const fonts=document.createElement('select');
fonts.id='face';
for (const [name,value] of Object.entries({'微软雅黑':'Microsoft YaHei','黑体':'SimHei','宋体':'SimSun','楷体':'KaiTi','仿宋':'FangSong','等线':'DengXian','思源黑体':'Source Han Sans SC','Arial':'Arial','Georgia':'Georgia','Consolas':'Consolas'})) fonts.add(new Option(name,value));
$('#face').replaceWith(fonts);
const opacity=$('#alphaPaper');
opacity.type='range';
opacity.parentElement.firstChild.textContent='背景不透明度';
const percent=document.createElement('output');
opacity.before(percent);
const textPane=sections[1];
const textList=document.createElement('aside');
textList.id='textLibrary';
const textBody=document.createElement('div');
textBody.id='textBody';
while(textPane.firstChild) textBody.append(textPane.firstChild);
textPane.append(textBody.querySelector('summary'));
const desk=document.createElement('div');
desk.id='textDesk';
desk.append(textList,textBody);
textPane.append(desk);
const textRange=$('#alphaText');
textRange.type='range';
textRange.before(document.createElement('output'));
textRange.parentElement.firstChild.textContent='文字不透明度';
$('#clearText').textContent='清空内容';
function selectText(item) {
  if(item?.letter && ![...fonts.options].some(o=>o.value===item.letter.face)) fonts.add(new Option(item.letter.face,item.letter.face));
  editLetter(item);
  textPane.open=true;
  $('#putText').textContent=item?'更新当前文本':'创建文本';
  textList.replaceChildren();
  const assets=sceneDraft.watermarks.filter(x=>x.letter);
  const title=document.createElement('strong');
  title.textContent='文本素材 · '+assets.length;
  textList.append(title);
  function action(label,click,active=false) {
    const btn=document.createElement('button');
    btn.type='button';
    btn.title=btn.textContent=label;
    btn.onclick=click;
    btn.classList.toggle('chosen',active);
    textList.append(btn);
    return btn;
  }
  action('＋ 新建文本',()=>selectText(null),!item);
  assets.forEach((asset,index)=>action(String(index+1).padStart(2,'0')+'   '+asset.letter.caption,()=>selectText(asset),asset===item));
  if(item) action('删除当前文本',async()=>{
    if(!await uiConfirm('从当前场景移除这条文本？'))return;
    const index=sceneDraft.watermarks.indexOf(item);
    if(index<0)return;
    sceneDraft.watermarks.splice(index,1);
    renderSceneWatermarks();
    selectText(sceneDraft.watermarks.find(x=>x.letter));
  }).className='removeText';
}
function editContent(group,item) {
  const index=sceneDraft.watermarks.indexOf(item);
  if(overlayLayoutState.editing) toggleOverlayLayoutAdjustment();
  sections.forEach((section,i)=>section.hidden=i!==group);
  contentBox.classList.toggle('textMode',group===1);
  contentBox.querySelector('strong').textContent=['图片幻灯片','文本编辑','图片水印'][group];
  if(group===1)selectText(sceneDraft.watermarks[index] || sceneDraft.watermarks.find(x=>x.letter));
  sections[group].open=true;
  contentBox.showModal();
}
function chooseLayer(kind,index) {
  const st=overlayLayoutState;
  if(st.editing && st.draftLayout) {
    const value=serializeOverlayLayout(st.draftLayout);
    if(st.kind==='slideshow') st.scene.slideshow.layout=value;
    else if(st.scene.watermarks[st.selectedIndex]) st.scene.watermarks[st.selectedIndex].layout=value;
  }
  st.kind=kind;
  st.selectedIndex=index;
  st.editing=false;
  st.draftLayout=null;
  st.slideshowIndex=0;
  if(activeOverlayLayoutItem()) toggleOverlayLayoutAdjustment();
  else renderOverlayLayoutEditor();
  scheduleOverlayLayoutSlideshow();
}
function webCommand(action,item,params={}) {
  return api('/api/browser-source',{method:'POST',body:JSON.stringify({action,id:item?.id,...params})});
}
async function webPanel(item,interactive=false){
  const dialog=document.createElement('dialog');
  dialog.className='sourceWindow';
  dialog.innerHTML='<header><b></b><button type="button">关闭</button></header>';
  dialog.querySelector('b').textContent=interactive?'数据源交互':'网页数据源';
  dialog.querySelector('button').onclick=()=>dialog.close();
  document.body.append(dialog);
  dialog.showModal();
  dialog.onclose=()=>dialog.remove();
  if(!interactive){
    const form=document.createElement('form');
    form.innerHTML='<label>网页地址<input type="url" name="url" required placeholder="https://"></label><details><summary>高级设置</summary><div class="compact-grid"><label>宽度<input type="number" name="width" min="32" max="1920" value="800" required></label><label>高度<input type="number" name="height" min="32" value="600" required></label><label>帧率<input type="number" name="fps" min="1" max="8" value="5" required></label></div></details><button class="primary">打开网页</button><p role="status"></p>';
    dialog.append(form);
    for(const [k,v] of Object.entries(item?.browser||{}))if(form.elements[k])form.elements[k].value=v;
    form.onsubmit=async e=>{
      e.preventDefault();
      const btn=form.querySelector('button');
      btn.disabled=true;
      form.querySelector('p').textContent='正在打开网页…';
      const scene=sceneDraft;
      try{
        if(overlayLayoutState.editing)toggleOverlayLayoutAdjustment();
        const result=await webCommand('create',null,Object.fromEntries(new FormData(form)));
        if(scene!==sceneDraft||!dialog.open)return;
        const index=item?scene.watermarks.findIndex(x=>x.id===item.id):scene.watermarks.length;
        if(index<0)return;
        if(item)Object.assign(result,{layout:item.layout,crop:item.crop});
        scene.watermarks[index]=result;
        renderSceneWatermarks();
        chooseLayer('watermark',index);
        dialog.close();
      }catch(err){form.querySelector('p').textContent=err.message}
      finally{btn.disabled=false}
    };
    return;
  }
  const img=new Image();
  img.tabIndex=0;
  img.draggable=false;
  const note=document.createElement('p');
  note.textContent='连接中…';
  dialog.append(img,note);
  const send=(action,data)=>webCommand(action,item,data).catch(e=>note.textContent=e.message);
  try{await webCommand('connect',item)}catch(e){note.textContent=e.message;return}
  note.textContent='点击画面后可以输入文字或滚动网页';
  const timer=setInterval(()=>{if(!dialog.open)return clearInterval(timer);img.src=item.url+'?v='+Date.now()},180);
  img.onclick=e=>{img.focus();send('click',{x:e.offsetX*img.naturalWidth/img.clientWidth,y:e.offsetY*img.naturalHeight/img.clientHeight})};
  img.onwheel=e=>{e.preventDefault();send('wheel',{delta:e.deltaY})};
  img.onkeydown=e=>{e.stopPropagation();if(e.key==='Escape')return;e.preventDefault();if(e.key.length===1)send('text',{text:e.key});else send('key',{key:e.key})};
  const input=document.createElement('input');
  input.placeholder='输入中文或粘贴文本后按回车发送';
  input.onkeydown=e=>{e.stopPropagation();if(e.key==='Enter'){send('text',{text:input.value});input.value=''}};
  dialog.append(input);
}
function browserRows(root,scene,liveOnly=false){
  const group=document.createElement('section');
  const button=(name,fn)=>{
    const b=document.createElement('button');b.type='button';b.textContent=name;b.onclick=fn;group.append(b);
  };
  if(!liveOnly)button('＋ 数据源',()=>webPanel());
  scene.watermarks.forEach((item,i)=>{
    if(!item.browser)return;
    if(!liveOnly){
      button(item.name,()=>chooseLayer('watermark',i));
      button('编辑网址',()=>webPanel(item));
    }
    button(liveOnly?'交互 · '+item.name:'交互',()=>webPanel(item,true));
    if(!liveOnly)button('移除',async()=>{
      if(!await uiConfirm('移除此网页数据源？'))return;
      const pos=scene.watermarks.findIndex(x=>x.id===item.id);
      if(pos<0)return;
      scene.watermarks.splice(pos,1);
      overlayLayoutState.editing=false;
      renderSceneWatermarks();
      chooseLayer('watermark',0);
    });
  });
  root.append(group);
}
function cropStyle(c={}){
  return 'inset('+['top','right','bottom','left'].map(k=>(c[k]||0)*100+'%').join(' ')+')';
}
function cropHandles(layer,target,active){
  const img=layer.querySelector('img');
  const c=target.crop||{};
  img.style.opacity=imageOpacity(target)/100;
  img.style.clipPath=cropStyle(c);
  if(!active||!overlayLayoutState.scene||!overlayLayoutState.editing)return;
  for(const [edge,opposite] of [['top','bottom'],['bottom','top'],['left','right'],['right','left']]){
    let h=layer.querySelector('.cut-'+edge);
    const horizontal=edge==='left'||edge==='right';
    if(!h){
      h=document.createElement('span');
      h.className='cut cut-'+edge;
      layer.append(h);
      h.onpointerdown=e=>{
        e.preventDefault();e.stopPropagation();
        h.setPointerCapture(e.pointerId);
        const box=layer.getBoundingClientRect();
        const crop=target.crop ||= {};
        h.onpointermove=m=>{
          const v=horizontal?(m.clientX-box.left)/box.width:(m.clientY-box.top)/box.height;
          crop[edge]=Math.min(.97-(crop[opposite]||0),Math.max(0,['right','bottom'].includes(edge)?1-v:v));
          h.style[edge]=crop[edge]*100+'%';
          img.style.clipPath=cropStyle(crop);
        };
        h.onlostpointercapture=()=>{h.onpointermove=null};
      };
      h.ondblclick=()=>{target.crop={};refreshOverlayLayoutGeometry()};
    }
    h.style[edge]=(c[edge]||0)*100+'%';
  }
}

function scenePicker(scene) {
  const root=$('#overlayLayoutLayerPicker');
  root.replaceChildren();
  for(const [group,title] of [[2,'图片水印'],[0,'图片幻灯片'],[1,'文本']]){
    const block=document.createElement('section');
    const head=document.createElement('header');
    head.innerHTML='<b>'+title+'</b><button type="button">编辑</button>';
    const entries=group===0 ? (scene.slideshow.images.length ? [scene.slideshow.images[0]]:[]) : scene.watermarks.filter(x=>!x.browser && Boolean(x.letter)===(group===1));
    head.lastChild.onclick=()=>editContent(group,group===1 ? (entries.find(x=>x===activeOverlayLayoutItem())||entries[0]):null);
    block.append(head);
    for(const item of entries) {
      const row=document.createElement('button');
      row.type='button';
      row.className='layerChoice';
      row.classList.toggle('picked',item===activeOverlayLayoutItem());
      row.innerHTML='<img alt=""><span></span>';
      row.firstChild.src=item.url;
      row.lastChild.textContent=group===0 ? scene.slideshow.images.length+' 张 · '+scene.slideshow.intervalMs/1000+' 秒' : item.name;
      if(item.letter) row.lastChild.textContent=item.letter.caption;
      row.title=row.lastChild.textContent;
      row.onclick=()=>chooseLayer(group===0?'slideshow':'watermark',group===0?0:scene.watermarks.indexOf(item));
      block.append(row);
    }
    root.append(block);
  }
  if(!liveLayerTarget)browserRows(root,scene);
}
let otherTimer;
function showOtherLayers(){
  clearInterval(otherTimer);
  const st=overlayLayoutState, scene=st.scene;
  document.querySelector('#otherLayers')?.remove();
  if(!scene)return;
  const other=document.createElement('div');
  other.id='otherLayers';
  const front=$('#overlayLayoutLayers');
  const slides=scene.slideshow;
  if(st.kind==='slideshow')front.before(other);
  else front.after(other);
  const add=(item,layout)=>{
    const img=new Image();
    img.onload=()=>{
      const l=normalizeEditorLayout(layout,{width:img.naturalWidth,height:img.naturalHeight});
      img.style.cssText='position:absolute;left:'+l.x/19.2+'%;top:'+l.y/10.8+'%;width:'+l.width/19.2+'%;height:auto';
      const layer = st.kind === 'watermark' ? slides : item;
      img.style.opacity = imageOpacity(layer) / 100;
      img.style.clipPath = cropStyle(layer.crop || {});
    };
    img.src=item.url;
    other.append(img);
    return img;
  };
  if(st.kind==='slideshow')scene.watermarks.forEach(x=>add(x,x.layout));
  else if(slides.images.length){
    const img=add(slides.images[0],slides.layout||{x:0,y:0,width:1920});
    let i=0;
    if(slides.images.length>1)otherTimer=setInterval(()=>{i=(i+1)%slides.images.length;img.src=slides.images[i].url},slides.intervalMs);
  }
}
contentBox.addEventListener('close',()=>{
  if(!overlayLayoutState.scene)return;
  sections.forEach(s=>s.open=true);
  renderSceneWatermarks();
  const st=overlayLayoutState;
  st.editing=false;
  st.draftLayout=null;
  const slide=!sections[0].hidden && sceneDraft.slideshow.images.length;
  const pick=!sections[1].hidden && sceneDraft.watermarks.includes(editingLetter) ? sceneDraft.watermarks.indexOf(editingLetter) : sceneDraft.watermarks.findLastIndex(x=>!!x.letter===!sections[1].hidden);
  chooseLayer(slide?'slideshow':'watermark',Math.max(0,pick));
});
$('#overlayLayoutDialog').addEventListener('close',()=>{clearInterval(otherTimer);document.querySelector('#otherLayers')?.remove()});

$('#letterOptions').oninput=()=>{
  $('#putText').textContent=editingLetter?'更新当前文本':'创建文本';
  drawLetter();
};
$('#clearText').onclick=()=>{ $('#caption').value=''; drawLetter(); $('#caption').focus(); };
$('#putText').onclick=async()=>{
  const draft=sceneDraft, original=editingLetter;
  const letter=drawLetter();
  if(!letter.caption.trim()) return uiAlert('请输入文字');
  if(!original && draft.watermarks.length>=20) return uiAlert('最多 20 个图片和文字图层');
  $('#putText').disabled=true;
  try {
    const image=await api('/api/watermarks',{method:'POST',body:JSON.stringify({name:'文字.png',mimeType:'image/png',data:$('#letters').toDataURL()})});
    if(draft!==sceneDraft || (sceneLocked() && !liveLayerTarget)) return;
    const oldLayout=original?.layout;
    const ratio=Number(letter.pt)/Math.max(1,Number(original?.letter?.pt)||Number(letter.pt));
    const width=oldLayout ? Math.max(1,Math.min(1920,Math.round(oldLayout.width*ratio))) : Math.min(1800,$('#letters').width);
    const layout={x:Math.min(oldLayout?.x??50,1920-width),y:oldLayout?.y??50,width};
    const item={...image,crop:original?.crop,letter,name:'文字 · '+letter.caption.slice(0,20),layout};
    const index=draft.watermarks.indexOf(original);
    if(original && index<0)return uiAlert('当前文本已变更，请重新选择');
    if(original) draft.watermarks[index]=item;
    else draft.watermarks.push(item);
    renderSceneWatermarks();
    if(contentBox.open) {
      overlayLayoutState.editing=false;
      overlayLayoutState.draftLayout=null;
      overlayLayoutState.kind='watermark';
      overlayLayoutState.selectedIndex=draft.watermarks.indexOf(item);
      overlayLayoutState.imageDimensions.set(overlayLayoutAssetKey(item,overlayLayoutState.selectedIndex),{width:$('#letters').width,height:$('#letters').height});
      renderOverlayLayoutEditor();
      selectText(item);
      $('#putText').textContent='已更新 · 请保存场景';
      showToast('已更新场景草稿，完成后请保存场景');
    }
  } catch(e){uiAlert(e.message);} finally {$('#putText').disabled=false;}
};
$('#slideDelay').oninput=e=>sceneDraft.slideshow.intervalMs=Number(e.target.value);
$('#placeSlides').onclick=()=>openOverlayLayoutEditor('slideshow',sceneDraft);
$('#addSlides').onclick=async()=>{
  const draft=sceneDraft, files=[...$('#slideFiles').files];
  if(!files.length || files.length+draft.slideshow.images.length>20) return uiAlert('请选择图片，最多 20 张');
  $('#addSlides').disabled=true;
  try {
    for(const file of files) {
      if(file.size>10485760) throw Error('单张图片不能超过 10 MiB');
      const data=await readFileAsDataUrl(file);
      const image=await api('/api/watermarks',{method:'POST',body:JSON.stringify({name:file.name,mimeType:file.type,data})});
      if(draft!==sceneDraft) return;
      draft.slideshow.images.push(image);
    }
    $('#slideFiles').value='';
  } catch(e){uiAlert(e.message);} finally {$('#addSlides').disabled=false;renderSceneSlides();}
};
$('#uploadSceneWatermarkBtn').addEventListener('click', uploadSceneWatermarks);
$('#previewSceneWatermarkBtn').addEventListener('click', () => openOverlayLayoutEditor('watermark', sceneDraft));
$('#recordingForm').addEventListener('submit', event => {
  event.preventDefault();
  startStudioRecording(event.currentTarget);
});
$('#recordingPipeline').addEventListener('change', event => loadRecordingCapacity(event.currentTarget.value));

$('#switcherScenes').addEventListener('click', event => {
  const button = event.target.closest('[data-switcher-id]');
  if (button && !button.disabled && !studioSwitcherState.busy) selectSwitcherScene(button.dataset.switcherId);
});
$('#previewPlaybackBtn').addEventListener('click', async () => {
  const video = $('#switcherPreviewVideo');
  if (video.paused) {
    try {
      await (studioSwitcherState.manualPause=false, video.play());
      studioSwitcherState.previewPlaying = true;
    } catch {
      studioSwitcherState.previewPlaying = false;
    }
  } else {
    (studioSwitcherState.manualPause=true, video.pause());
    studioSwitcherState.previewPlaying = false;
  }
  updateSwitcherPlaybackUi();
});
$('#switcherPreviewVideo').addEventListener('ended', () => {
  const scene = switcherScene();
  const next = nextScenePlaylistIndex(studioSwitcherState.previewIndex, scene && scene.playlist && scene.playlist.length || 0);
  if (next >= 0) playSwitcherVideoAt(next, { restart: true });
});
$('#switcherPreviewVideo').addEventListener('play', () => {
  studioSwitcherState.previewPlaying = true;
  updateSwitcherPlaybackUi();
});
$('#switcherPreviewVideo').addEventListener('pause', () => {
  studioSwitcherState.previewPlaying = false;
  updateSwitcherPlaybackUi();
});
$('#switcherProgramImage').addEventListener('load', () => {
  $('#switcherProgramStatus').hidden = true;
});
$('#switcherProgramImage').addEventListener('error', () => {
  $('#switcherProgramStatus').hidden = false;
  $('#switcherProgramStatus').textContent = 'Program 预览暂时不可用，正在等待画面';
});
$('#switchSceneBtn').addEventListener('click', switchSceneToProgram);
$('#closeStudioSwitcherBtn').addEventListener('click', () => $('#studioSwitcherDialog').close());
$('#studioSwitcherDialog').addEventListener('close', () => {
  releaseStudioSwitcher().finally(pumpPipelineCardMonitors);
});

$$('[data-view]').forEach(btn => btn.addEventListener('click', () => {
  const view = btn.dataset.view;
  show(view);
  if (view === 'monitor') loadMonitorHistory().catch(reportMonitorHistoryError);
  const target = btn.dataset.scroll ? document.querySelector(btn.dataset.scroll) : null;
  if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
}));

window.addEventListener('hashchange', () => {
  const view = viewFromHash();
  if (view && authState.authenticated) show(view);
});

$$('[data-process-sort]').forEach(button => button.addEventListener('click', () => {
  systemStatusState.processSort = button.dataset.processSort;
  renderProcessStatus();
}));

$('#sceneForm').addEventListener('input', syncSceneDraft);
$('#sceneForm').addEventListener('change', syncSceneDraft);
async function saveSourcePosition(){
  const draft=sceneDraft, layout=structuredClone(sourceEdit);
  if(!selectedSceneId){
    draft.sourceLayout=layout;
    $('#overlayLayoutDialog').close();
    showToast('已写入草稿，请保存新场景');
    return;
  }
  const id=selectedSceneId;
  const button=$('#overlayLayoutAdjustBtn');
  button.disabled=true;
  try{
    const saved=await api('/api/scenes/'+encodeURIComponent(id),{
      method:'PUT',body:JSON.stringify({sourceLayout:layout})
    });
    if(!saved.sourceLayout)throw Error('未能保存画面位置');
    Object.assign(findScene(id),saved);
    draft.sourceLayout=structuredClone(saved.sourceLayout);
    if(sceneDraft===draft)$('#overlayLayoutDialog').close();
    const affected=state.pipelines.filter(p=>p.input?.sceneId===id);
    await Promise.all(affected.map(p=>releasePipelineCardMonitor(p.id)));
    pumpPipelineCardMonitors();
    showToast('画面调节已保存');
  }catch(error){setOverlayLayoutStatus(error.message)}
  finally{button.disabled=false}
}
let sourceEdit=null;
function drawSourceLayout(){
  const st=sourceEdit || overlayLayoutState.scene?.sourceLayout;
  for(const el of [$('#overlayLayoutBackground'),$('#overlayLayoutVideo')]){
    if(!st){el.removeAttribute('style');continue}
    Object.assign(el.style,{left:st.x/19.2+'%',top:st.y/10.8+'%',width:st.width/19.2+'%',height:st.width/19.2+'%',clipPath:cropStyle(st.crop)});
  }
  if(!sourceEdit)return;
  const frame=$('#sourceFrame');
  Object.assign(frame.style,{left:st.x/19.2+'%',top:st.y/10.8+'%',width:st.width/19.2+'%',height:st.width/19.2+'%'});
  for(const h of frame.querySelectorAll('[data-cut]'))h.style[h.dataset.cut]=(st.crop[h.dataset.cut]||0)*100+'%';
  $('#overlayLayoutReadout').textContent=Math.round(st.width/19.2)+'% · X '+Math.round(st.x)+' · Y '+Math.round(st.y);
}
function sourceControls(){
  const picker=$('#overlayLayoutLayerPicker');
  picker.innerHTML='<div class="source-values"></div>';
  const box=picker.firstChild;
  const inputs=new Map();
  function field(key,title,min,max,value,apply){
    const row=document.createElement('div');
    row.innerHTML='<span>'+title+'</span><div><input type="number" step="1"><small>%</small></div><input type="range" step="1">';
    const [number,range]=row.querySelectorAll('input');
    inputs.set(key,{number,range});
    for(const input of [number,range]){
      input.min=min;
      input.max=max;
      input.value=Math.round(value);
      input.setAttribute('aria-label',title+'百分比');
      input.oninput=()=>{
        if(input.value==='')return;
        const n=Math.min(max,Math.max(min,Math.round(input.valueAsNumber)));
        range.value=n;
        if(input===range)number.value=n;
        apply(n);
      };
      input.onchange=()=>number.value=range.value;
    }
    number.onkeydown=e=>{
      e.stopPropagation();
      if(e.key==='Enter'){e.preventDefault();number.blur()}
    };
    box.append(row);
    return range;
  }
  const slider=field('zoom','缩放',10,300,sourceEdit.width/19.2,n=>{
    const w=n*19.2;
    sourceEdit.x+=(sourceEdit.width-w)/2;
    sourceEdit.y+=(sourceEdit.width-w)*9/32;
    sourceEdit.width=w;
    drawSourceLayout();
  });
  for(const [k,name] of Object.entries({top:'上',bottom:'下',left:'左',right:'右'})){
    field(k,name+'裁切',0,95,(sourceEdit.crop[k]||0)*100,n=>cut(k,n/100));
  }
  function cut(k,v){
    const opposite={left:'right',right:'left',top:'bottom',bottom:'top'}[k];
    sourceEdit.crop[k]=Math.max(0,Math.min(.95-(sourceEdit.crop[opposite]||0),v));
    const {range,number}=inputs.get(k);
    range.value=Math.round(sourceEdit.crop[k]*100);
    if(document.activeElement!==number || +number.value>+range.value)number.value=range.value;
    drawSourceLayout();
  }
  box.insertAdjacentHTML('beforeend','<button type="button">恢复原始画面</button><small>拖动画面移动，拖动黄色边柄裁切</small>');
  box.querySelector('button').onclick=()=>{sourceEdit={x:0,y:0,width:1920,crop:{}};sourceControls()};
  const frame=document.createElement('div');
  frame.id='sourceFrame';
  frame.style.cssText='position:absolute;pointer-events:auto;touch-action:none;cursor:move;outline:2px solid #5387ff;z-index:15';
  frame.className='overlay-layout-layer active editing';
  frame.innerHTML=['top','bottom','left','right'].map(k=>'<span data-cut="'+k+'" class="cut cut-'+k+'"></span>').join('')+'<span class="overlay-layout-resize-handle"></span>';
  $('#overlayLayoutLayers').replaceChildren(frame);
  frame.onpointerdown=e=>{
    e.stopPropagation();e.preventDefault();
    frame.setPointerCapture(e.pointerId);
    const a=structuredClone(sourceEdit),edge=e.target.dataset.cut,resize=e.target.classList.contains('overlay-layout-resize-handle');
    const scale=1920/$('#overlayLayoutCanvas').getBoundingClientRect().width;
    frame.onpointermove=m=>{
      const dx=(m.clientX-e.clientX)*scale,dy=(m.clientY-e.clientY)*scale;
      if(edge){
        const delta={left:dx,right:-dx,top:dy*16/9,bottom:-dy*16/9}[edge];
        cut(edge,(a.crop[edge]||0)+delta/a.width);
      }else if(resize){
        sourceEdit.width=Math.max(192,Math.min(5760,a.width+dx));slider.value=sourceEdit.width/19.2;inputs.get('zoom').number.value=slider.value;
      }else{sourceEdit.x=a.x+dx;sourceEdit.y=a.y+dy}
      drawSourceLayout();
    };
    frame.onlostpointercapture=()=>frame.onpointermove=null;
  };
  $('#overlayLayoutTitle').textContent='调节画面源';
  $('#overlayLayoutAdjustBtn').disabled=false;
  $('#overlayLayoutAdjustBtn').textContent='保存调节';
  drawSourceLayout();
}
$('#stillFile').onchange=async event=>{
  const file=event.target.files[0],draft=sceneDraft;
  if(!file)return;
  event.target.value='';
  try{
    if(file.size>10485760)throw Error('图片不能超过 10 MiB');
    const data=await readFileAsDataUrl(file);
    const img=new Image();
    img.src=data;
    await img.decode();
    const canvas=document.createElement('canvas');
    canvas.width=1920;
    canvas.height=1080;
    const ctx=canvas.getContext('2d');
    ctx.fillRect(0,0,1920,1080);
    const scale=Math.min(1920/img.width,1080/img.height);
    ctx.drawImage(img,(1920-img.width*scale)/2,(1080-img.height*scale)/2,img.width*scale,img.height*scale);
    const saved=await api('/api/watermarks',{method:'POST',body:JSON.stringify({name:file.name,mimeType:'image/png',data:canvas.toDataURL()})});
    if(draft!==sceneDraft)return;
    draft.image=saved;
    renderSceneSourceType();
  }catch(e){uiAlert(e.message)}
};
$('#adjustSource').onclick=()=>{
  sourceEdit=structuredClone(sceneDraft.sourceLayout||{x:0,y:0,width:1920,crop:{}});
  openOverlayLayoutEditor('watermark',sceneDraft);
};
$('#overlayLayoutDialog').addEventListener('close',()=>{sourceEdit=null;$('#sourceFrame')?.remove()});
$('#previewSceneInputBtn').addEventListener('click', () => previewSceneInput());
$('#captureBackend').addEventListener('change', updateCaptureBackendFields);
$('#refreshCaptureDevicesBtn').addEventListener('click', async () => {
  const button = $('#refreshCaptureDevicesBtn');
  button.disabled = true;
  setV4l2Status('正在重新发现视频和音频设备…');
  try {
    await loadCaptureDevices({ force: true });
    showToast('采集设备列表已刷新');
  } catch (error) {
    setV4l2Status(`设备发现失败：${error.message}`, true);
  } finally {
    button.disabled = false;
  }
});
$('#previewInputBtn').addEventListener('click', () => {
  resetInputPreviewRecovery();
  return openInputPreview();
});
$('#closeInputPreviewBtn').addEventListener('click', () => $('#inputPreviewDialog').close());
$('#inputPreviewAudioBtn').addEventListener('click', async () => {
  const video = $('#inputPreviewVideo');
  const meter = inputPreviewAudioMeterState;
  const isListening = meter.output ? meter.output.gain.value > 0.5 : !video.muted && video.volume > 0;
  if (meter.output) {
    meter.context.resume().catch(() => {});
    meter.output.gain.setTargetAtTime(isListening ? 0 : 1, meter.context.currentTime, 0.015);
    video.muted = false;
  } else {
    video.muted = isListening;
  }
  try { await video.play(); } catch {
    if (meter.output) meter.output.gain.setTargetAtTime(0, meter.context.currentTime, 0.015);
    video.muted = true;
    updateInputPreviewAudioControl('无法启用声音，请再次点击监听');
    return;
  }
  updateInputPreviewAudioControl();
});
$('#inputPreviewVideo').addEventListener('volumechange', () => updateInputPreviewAudioControl());
$('#inputPreviewVideo').addEventListener('loadeddata', clearInputPreviewVideoWatchdog);
$('#inputPreviewVideo').addEventListener('playing', () => {
  clearInputPreviewVideoWatchdog();
  if (inputPreviewState.pipelineId && inputPreviewState.id) {
    inputPreviewState.lastFrameAt = performance.now();
    $('#inputPreviewVideo').hidden = false;
    $('#inputPreviewStatus').hidden = true;
  }
});
$('#inputPreviewVideo').addEventListener('timeupdate', event => {
  if (inputPreviewState.id && !event.target.paused) inputPreviewState.lastFrameAt = performance.now();
});
$('#inputPreviewVideo').addEventListener('ended', event => {
  if (event.target.ended && inputPreviewState.pipelineId && inputPreviewState.id) {
    recoverInputPreview('预览流已结束，正在重新连接…');
  }
});
$('#inputPreviewVideo').addEventListener('error', () => {
  if (inputPreviewState.id) recoverInputPreview('预览流异常，正在重新连接…');
});
$('#retryInputPreviewBtn').addEventListener('click', async () => {
  const pipelineId = inputPreviewState.pipelineId;
  resetInputPreviewRecovery();
  await releaseInputPreview();
  if (pipelineId) openPipelinePreview(pipelineId);
  else if ($('#inputPreviewDialog').open) openInputPreview(inputPreviewState.draft);
});
$('#inputPreviewDialog').addEventListener('close', () => {
  inputPreviewState.draft = null;
  releaseInputPreview().finally(pumpPipelineCardMonitors);
});
$('#previewWatermarkBtn').addEventListener('click', () => openOverlayLayoutEditor('watermark'));
$('#previewSlideshowBtn').addEventListener('click', () => openOverlayLayoutEditor('slideshow'));
$('#overlayLayoutAdjustBtn').addEventListener('click', toggleOverlayLayoutAdjustment);
$('#overlayLayoutCloseBtn').addEventListener('click', () => $('#overlayLayoutDialog').close());
$('#overlayLayoutCanvas').addEventListener('keydown', handleOverlayLayoutKeydown);
$('#overlayLayoutBackground').addEventListener('load', () => {
  $('#overlayLayoutBackground').hidden = false;
  $('#overlayLayoutEmpty').hidden = true;
});
$('#overlayLayoutBackground').addEventListener('error', () => {
  $('#overlayLayoutBackground').hidden = true;
  $('#overlayLayoutEmpty').hidden = false;
  setOverlayLayoutStatus('当前输入源预览暂不可用，仍可调节画面布局');
});
$('#overlayLayoutDialog').addEventListener('close', () => {
  releaseOverlayLayoutPreview();
  overlayLayoutState.kind = '';
  overlayLayoutState.scene = null;
  overlayLayoutState.editing = false;
  overlayLayoutState.draftLayout = null;
  overlayLayoutState.pointer = null;
  overlayLayoutState.slideshowIndex = 0;
});
window.addEventListener('resize', () => {
  if ($('#overlayLayoutDialog').open) refreshOverlayLayoutGeometry();
});
bindOverlayLayoutPointerEvents();
$('#sceneForm').elements.videoDevice.addEventListener('change', () => updateCaptureConflictFeedback());
$('#sceneForm').elements.decklinkDevice.addEventListener('input', () => updateCaptureConflictFeedback());
$('#sceneForm').elements.decklinkDevice.addEventListener('change', event => {
  $('#decklinkFormatOptions').value = 'auto';
  if (updateCaptureConflictFeedback({ onlyConflict: true })) {
    formatRequestId++;
    renderDecklinkFormatOptions([]);
    return;
  }
  loadDecklinkFormats(event.target.value);
});
$('#pipelineForm').elements.videoEncoder.addEventListener('change', () => {
  syncLiveDelayControls($('#pipelineForm'));
  syncEncodingControls($('#pipelineForm'));
});
$('#pipelineForm').elements.rateControl.addEventListener('change', () => syncEncodingControls($('#pipelineForm')));
$('#pipelineForm').elements.mode.addEventListener('change', () => syncEncodingControls($('#pipelineForm')));
$('#pipelineScene').addEventListener('change', updateInputFields);
$('#pipelineForm').elements.delayEnabled.addEventListener('change', () => {
  syncLiveDelayControls($('#pipelineForm'));
  syncEncodingControls($('#pipelineForm'));
});
for (const name of ['delaySeconds', 'bitrateKbps', 'audioBitrateKbps']) {
  $('#pipelineForm').elements[name].addEventListener('input', () => syncLiveDelayControls($('#pipelineForm')));
}
$$('[data-pipeline-section]').forEach(button => button.addEventListener('click', () => {
  switchPipelineSection(button.dataset.pipelineSection);
}));
$('#pipelinePreviousSectionBtn').addEventListener('click', () => {
  const index = PIPELINE_SECTION_ORDER.indexOf(activePipelineSection);
  switchPipelineSection(PIPELINE_SECTION_ORDER[Math.max(0, index - 1)]);
});
$('#pipelineNextSectionBtn').addEventListener('click', () => {
  const index = PIPELINE_SECTION_ORDER.indexOf(activePipelineSection);
  switchPipelineSection(PIPELINE_SECTION_ORDER[Math.min(PIPELINE_SECTION_ORDER.length - 1, index + 1)]);
});
$('#confirmPipelineActionBtn').addEventListener('click', () => settlePipelineAction(true));
$('#cancelPipelineActionBtn').addEventListener('click', () => settlePipelineAction(false));
$('#pipelineActionDialog').addEventListener('cancel', event => {
  event.preventDefault();
  settlePipelineAction(false);
});
$('#pipelineActionDialog').addEventListener('close', () => {
  if (pendingPipelineActionResolve) settlePipelineAction(false);
});
$('#drainLiveDelayBtn').addEventListener('click', () => {
  const pipelineId = pendingLiveDelayStopPipelineId;
  if (pipelineId) requestPipelineStop(pipelineId, 'drain');
});
$('#discardLiveDelayBtn').addEventListener('click', () => {
  const pipelineId = pendingLiveDelayStopPipelineId;
  if (pipelineId) requestPipelineStop(pipelineId, 'discard');
});
$('#cancelLiveDelayStopBtn').addEventListener('click', () => $('#liveDelayStopDialog').close());
$('#liveDelayStopDialog').addEventListener('close', () => {
  pendingLiveDelayStopPipelineId = null;
  setLiveDelayStopPending(false);
});
$('#addDestinationBtn').addEventListener('click', addSelectedDestination);
$('#uploadWatermarkBtn').addEventListener('click', () => uploadOverlayFiles({
  kind: 'watermark', inputId: 'watermarkFile', statusId: 'watermarkStatus', buttonId: 'uploadWatermarkBtn',
}));
$('#uploadSlideshowBtn').addEventListener('click', () => uploadOverlayFiles({
  kind: 'slideshow', inputId: 'slideshowFile', statusId: 'slideshowStatus', buttonId: 'uploadSlideshowBtn',
}));
$('#uploadNoSignalImageBtn').addEventListener('click', uploadNoSignalImage);
$('#newRoomBtn').addEventListener('click', openNewRoomForm);
$('#closeRoomFormBtn').addEventListener('click', closeRoomForm);
$('#cancelRoomEditBtn').addEventListener('click', closeRoomForm);
$('#newPipelineBtn').addEventListener('click', openNewPipelineForm);
$('#closePipelineFormBtn').addEventListener('click', closePipelineForm);
$('#cancelPipelineEditBtn').addEventListener('click', closePipelineForm);
$$('[data-pipeline-filter]').forEach(button => button.addEventListener('click', () => {
  pipelineCardFilters.status = button.dataset.pipelineFilter || 'all';
  $$('[data-pipeline-filter]').forEach(item => {
    const active = item.dataset.pipelineFilter === pipelineCardFilters.status;
    item.classList.toggle('active', active);
    item.setAttribute('aria-pressed', String(active));
  });
  renderPipelineCards();
}));
$('#pipelineSearchInput').addEventListener('input', event => {
  pipelineCardFilters.query = event.currentTarget.value || '';
  renderPipelineCards();
});
$('#newDestinationBtn').addEventListener('click', openNewDestinationForm);
$('#closeDestinationFormBtn').addEventListener('click', closeDestinationForm);
$('#cancelDestinationEditBtn').addEventListener('click', closeDestinationForm);
$('#applyMonitorRangeBtn').addEventListener('click', applyMonitorRange);
$('#monitorRangePreset').addEventListener('change', handleMonitorRangePresetChange);
$('#monitorDetailRangeForm').addEventListener('submit', applyMonitorDetailPeriod);
$('#monitorDetailRangePreset').addEventListener('change', handleMonitorDetailRangePresetChange);
$('#monitorDetailLiveBtn').addEventListener('click', returnMonitorDetailToLive);
$('#resetMonitorDropsBtn').addEventListener('click', resetMonitorDrops);
$('#closeMonitorDetailBtn').addEventListener('click', closeMonitorDetail);
$('#monitorDetailDialog').addEventListener('close', () => {
  monitorDetailState = {
    outputId: '',
    mode: 'rolling',
    rangeSec: 900,
    from: 0,
    to: 0,
    lastOutput: null,
    lastRange: null,
    loading: false,
  };
});
$('#refreshBtn').addEventListener('click',()=>pipelineReadOnly?refreshLiveEncoding():loadState());
$('#pipelineForm').addEventListener('input',event=>{
  if(liveEncodingEdit && event.target.name==='bitrateKbps' && event.currentTarget.elements.rateControl.value==='cbr'){
    event.currentTarget.elements.maxBitrateKbps.value=event.target.value;
  }
});
$('#pipelineForm').addEventListener('change',event=>{
  if(['level','referenceFrames','outputResolution','fps','profile','bFrames'].includes(event.target.name))syncEncodingControls(event.currentTarget);
});
$('#loginForm').addEventListener('submit', submitLogin);
$('#userMenuButton').addEventListener('click', event => {
  event.stopPropagation();
  setUserMenuOpen($('#userMenu').hidden);
});
$('#logoutButton').addEventListener('click', logout);
$('[data-settings-tab="account"]').closest('[role="tablist"]').addEventListener('click', event => {
  const tab = event.target.closest('[data-settings-tab]');
  if (tab && !tab.hidden) setSettingsTab(tab.dataset.settingsTab);
});
$('#changePasswordForm').addEventListener('submit', submitPasswordChange);
$('#createUserForm').addEventListener('submit', submitUserCreate);
$('#resetUserPasswordForm').addEventListener('submit', submitUserPasswordReset);
$('#sessionPolicyForm').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  await refreshSecuritySettings('#sessionPolicyStatus', '会话超时时间已保存', async () => {
    await api('/api/auth/settings', {
      method: 'PUT', body: JSON.stringify({ sessionTtlMs: Number(form.elements.sessionTtlMs.value) }),
    });
  });
});
$('#alertPreferencesForm').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  await refreshSecuritySettings('#alertPreferencesStatus', '告警阈值已保存', async () => {
    await api('/api/system-settings', {
      method: 'PUT', body: JSON.stringify({
        lowBitrateWarningPercent: Number(form.elements.lowBitrateWarningPercent.value),
      }),
    });
    if (state && state.settings) {
      state.settings.lowBitrateWarningPercent = Number(form.elements.lowBitrateWarningPercent.value);
    }
  });
});
async function saveSystemSettingsField(form, statusSelector) {
  const body = {
    lowBitrateWarningPercent: Number($('#alertPreferencesForm').elements.lowBitrateWarningPercent.value),
    logRetentionDays: Number($('#logRetentionForm').elements.logRetentionDays.value),
    recordingRetentionDays: Number($('#storageRetentionForm').elements.recordingRetentionDays.value),
  };
  await refreshSecuritySettings(statusSelector, '存储策略已保存', () => api('/api/system-settings', {
    method: 'PUT', body: JSON.stringify(body),
  }));
}
$('#storageRetentionForm').addEventListener('submit', event => {
  event.preventDefault();
  saveSystemSettingsField(event.currentTarget, '#storageStatus');
});
$('#logRetentionForm').addEventListener('submit', event => {
  event.preventDefault();
  saveSystemSettingsField(event.currentTarget, '#logRetentionStatus');
});
$('#cleanupStorageBtn').addEventListener('click', async () => {
  if (!await uiConfirm('确认清理超过保留期限的已完成录制和非活动日志？此操作不可撤销。')) return;
  refreshSecuritySettings('#storageStatus', '过期内容已清理', async () => {
    await api('/api/storage/cleanup', { method: 'POST', body: JSON.stringify({ confirm: true }) });
  });
});
function patchMessage(message, error=false) {
  const status=$('#updateStatus');
  status.classList.toggle('error',error);
  status.textContent=message;
}
function renderPatch() {
  const busy=patchPending || ['queued','running'].includes(patchState.state);
  $('#selectPatchBtn').disabled=busy || !patchState.currentVersion;
  $('#applyUpdateBtn').disabled=busy || !patchInfo;
  $('#rollbackPatchBtn').disabled=busy || !patchState.previous;
  const facts=[['当前版本',patchState.currentVersion || '读取中'],['可回退版本',patchState.previous || '暂无']];
  if (patchInfo) facts.push(['目标版本',patchInfo.version],['更新说明',patchInfo.notes]);
  renderSettingsFacts('#updateInfoFacts',facts);
  $('#patchHistory').hidden=!patchState.history?.length;
  renderSettingsFacts('#patchHistoryFacts',(patchState.history||[]).map(x=>[localDateTime(x.at),x.from+' → '+x.to]));
}
function showPatchState(value) {
  patchState=value;
  if (patchInfo?.from!==value.currentVersion) patchInfo=null;
  if (!patchInfo) patchMessage(value.message || '支持 .hup 文件，最大 32 MB',['failed','rolled-back'].includes(value.state));
  renderPatch();
}
$('#selectPatchBtn').addEventListener('click',()=>$('#patchFile').click());
$('#patchFile').addEventListener('change',async event=>{
  const file=event.target.files[0];
  event.target.value='';
  if (!file || patchPending) return;
  patchInfo=null;
  patchPending=true;
  renderPatch();
  try {
    if (!/\.hup$/i.test(file.name) || file.size>33554432) throw Error('请选择不超过 32 MB 的 .hup 补丁');
    patchMessage('正在上传并校验签名…');
    patchInfo=await api('/api/offline-patch/upload',{method:'POST',headers:{'content-type':'application/octet-stream'},body:file});
    patchMessage(file.name+' · 签名及版本校验通过');
  } catch(e) {patchMessage(e.message,true)}
  finally {patchPending=false;renderPatch()}
});
function confirmPatch(action) {
  if (patchPending) return;
  const back=action==='rollback';
  const version=back?patchState.previous:patchInfo?.version;
  if (!version) return;
  patchAction={action,target:back?version:patchInfo.id,confirm:true,currentVersion:patchState.currentVersion};
  $('#applyUpdateTitle').textContent=back?'回退到上一版本？':'安装此补丁？';
  $('#applyUpdateCommit').textContent=patchState.currentVersion+' → '+version;
  $('#applyUpdateStatus').hidden=true;
  $('#confirmApplyUpdateBtn').textContent=back?'确认回退':'确认升级';
  $('#applyUpdateDialog').showModal();
  $('#cancelApplyUpdateBtn').focus();
}
$('#applyUpdateBtn').addEventListener('click',()=>confirmPatch('install'));
$('#rollbackPatchBtn').addEventListener('click',()=>confirmPatch('rollback'));
$('#cancelApplyUpdateBtn').addEventListener('click',()=>$('#applyUpdateDialog').close());
$('#applyUpdateDialog').addEventListener('cancel',event=>{if(patchPending)event.preventDefault()});
$('#confirmApplyUpdateBtn').addEventListener('click',async()=>{
  if (!patchAction || patchPending) return;
  patchPending=true;
  renderPatch();
  $('#cancelApplyUpdateBtn').disabled=$('#confirmApplyUpdateBtn').disabled=true;
  const status=$('#applyUpdateStatus');
  try {
    const task=await api('/api/offline-patch/apply',{method:'POST',body:JSON.stringify(patchAction)});
    $('#applyUpdateDialog').close();
    patchInfo=null;
    patchMessage('正在升级，服务重启后请重新登录查看结果…');
    for (let n=0;n<90;n++) {
      await new Promise(resolve=>setTimeout(resolve,1500));
      try {
        const result=await api('/api/offline-patch/status');
        if (result.job===task.job && !['running','queued'].includes(result.state)) {
          showPatchState(result);
          if (result.state==='success') location.reload();
          return;
        }
      } catch(e) {if(e.status===401) {location.reload();return}}
    }
    patchMessage('暂时无法确认升级结果，请刷新页面查看状态',true);
  } catch(e) {
    status.hidden=false;
    status.classList.add('is-error');
    status.textContent=e.message;
  } finally {
    patchPending=false;
    $('#cancelApplyUpdateBtn').disabled=$('#confirmApplyUpdateBtn').disabled=false;
    renderPatch();
  }
});
$('#revokeOtherSessionsBtn').addEventListener('click', () => refreshSecuritySettings(
  '#sessionsStatus', '其他会话已退出', () => api('/api/auth/sessions', { method: 'DELETE' }),
));
$('#securitySessionsBody').addEventListener('click', event => {
  const button = event.target.closest('[data-revoke-session]');
  if (!button) return;
  refreshSecuritySettings('#sessionsStatus', '会话已撤销', () => api(
    `/api/auth/sessions/${encodeURIComponent(button.dataset.revokeSession)}`, { method: 'DELETE' },
  ));
});
$('#securityUsersBody').addEventListener('change', event => {
  const roleControl = event.target.closest('[data-user-role]');
  const enabledControl = event.target.closest('[data-user-enabled]');
  const control = roleControl || enabledControl;
  if (!control) return;
  const body = roleControl ? { role: roleControl.value } : { enabled: enabledControl.checked };
  refreshSecuritySettings('#userManagementStatus', '用户权限已更新', () => api(
    `/api/auth/users/${encodeURIComponent(control.dataset.userRole || control.dataset.userEnabled)}`,
    { method: 'PATCH', body: JSON.stringify(body) },
  ));
});
$('#securityUsersBody').addEventListener('click', async event => {
  const button = event.target.closest('[data-delete-user]');
  if (!button || !await uiConfirm('删除该用户并撤销其全部会话？')) return;
  refreshSecuritySettings('#userManagementStatus', '用户已删除', () => api(
    `/api/auth/users/${encodeURIComponent(button.dataset.deleteUser)}`, { method: 'DELETE' },
  ));
});
$('#shutdownMenuButton').addEventListener('click', () => {
  setUserMenuOpen(false);
  const dialog = $('#systemShutdownDialog');
  const status = $('#systemShutdownStatus');
  status.hidden = true;
  status.classList.remove('is-error');
  status.textContent = '';
  $('#confirmSystemShutdownButton').disabled = false;
  $('#confirmSystemShutdownButton').textContent = '确认';
  $('#cancelSystemShutdownButton').disabled = false;
  systemShutdownPending = false;
  systemShutdownAccepted = false;
  if (!dialog.open) dialog.showModal();
  $('#cancelSystemShutdownButton').focus();
});
$('#cancelSystemShutdownButton').addEventListener('click', () => {
  if (!systemShutdownPending && !systemShutdownAccepted) $('#systemShutdownDialog').close();
});
$('#confirmSystemShutdownButton').addEventListener('click', async () => {
  if (systemShutdownPending || systemShutdownAccepted) return;
  systemShutdownPending = true;
  const status = $('#systemShutdownStatus');
  const confirmButton = $('#confirmSystemShutdownButton');
  const cancelButton = $('#cancelSystemShutdownButton');
  confirmButton.disabled = true;
  cancelButton.disabled = true;
  confirmButton.textContent = '正在停止服务…';
  status.hidden = false;
  status.classList.remove('is-error');
  status.textContent = '正在停止推流任务并通知服务器关机，请稍候。';
  try {
    await api('/api/system/shutdown', { method: 'POST', body: '{}' });
    systemShutdownAccepted = true;
    status.textContent = '关机请求已确认。推流服务正在停止，服务器即将关机；网页连接断开属于正常现象。';
    confirmButton.textContent = '已确认';
  } catch (error) {
    systemShutdownPending = false;
    status.classList.add('is-error');
    status.textContent = error.message || '无法启动关机流程，请检查服务器服务状态。';
    confirmButton.disabled = false;
    confirmButton.textContent = '重试';
    cancelButton.disabled = false;
  }
});
$('#systemShutdownDialog').addEventListener('cancel', event => {
  if (systemShutdownPending || systemShutdownAccepted) event.preventDefault();
});
document.addEventListener('click', event => {
  const user = $('.console-user');
  if (!$('#userMenu').hidden && !user.contains(event.target)) setUserMenuOpen(false);
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !$('#userMenu').hidden) {
    setUserMenuOpen(false);
    $('#userMenuButton').focus();
  }
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) syncPipelineCardMonitors();
});

window.addEventListener('pagehide', () => {
  const id = detachInputPreview();
  const overlayId = detachOverlayLayoutPreview();
  const studioIds = detachStudioSwitcher();
  const cardIds = Array.from(pipelineCardMonitorState.sessions.values()).map(session => session.id).filter(Boolean);
  for(const session of pipelineCardMonitorState.sessions.values()){
    clearInterval(session.paintTimer);
    session.reader?.cancelMonitor?.();
    session.reader?.removeAttribute('src');
  }
  pipelineCardMonitorState.sessions.clear();
  for (const previewId of [id, overlayId, ...studioIds, ...cardIds].filter(Boolean)) {
    fetch(`/api/previews/${encodeURIComponent(previewId)}/stop`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
      keepalive: true,
    }).catch(() => {});
  }
});

function startPolling() {
  if (!systemStatusPollTimer) {
    systemStatusPollTimer = setInterval(() => {
      if (authState.authenticated) loadSystemStatus({ silent: true });
    }, 1000);
  }
  if (!monitorPollTimer) {
    monitorPollTimer = setInterval(async () => {
      if (!authState.authenticated) return;
      if (monitorPollPending) return;
      monitorPollPending = true;
      try {
        const monitor = await api('/api/monitor?history=none');
        if (state) {
          state.monitor = mergeLiveMonitorSnapshot(state.monitor, monitor, monitorRangeSec);
          for (const item of monitor.activePipelines || monitor.pipelines || []) {
            if (Object.hasOwn(item, 'program')) (state.programs ||= {})[item.pipelineId || item.id] = item.program;
          }
          if (sceneDraft && (Boolean($('#sceneForm')?.hasAttribute('data-scene-locked')) !== sceneLocked() || $('#sceneForm').hasAttribute('data-live-layers') !== (sceneLocked() && Object.values(state.programs||{}).some(p=>p?.sceneId===selectedSceneId && p.liveLayers)))) renderSceneWorkspace();
          else if (sceneDraft) syncSceneRailLocks();
          if (!$('#inputPreviewDialog').open) {
            renderMonitor(state.monitor);
            renderSummary();
            renderDashboardResources();
            renderPipelineCards();
          }
        }
        if (
          $('#monitorDetailDialog').open &&
          monitorDetailState.outputId &&
          monitorDetailState.mode !== 'exact'
        ) {
          mergeLiveMonitorDetail(monitor);
        }
      } catch {
      } finally {
        monitorPollPending = false;
      }
    }, 1000);
  }
}

function stopPolling() {
  if (systemStatusPollTimer) {
    clearInterval(systemStatusPollTimer);
    systemStatusPollTimer = null;
  }
  if (monitorPollTimer) {
    clearInterval(monitorPollTimer);
    monitorPollTimer = null;
  }
}

enhanceCaptureSelects();
updateInputFields();
updateRoomEditUi();
updatePipelineEditUi();
updateDestinationEditUi();
renderPipelineOverlays();
renderNoSignalImage();
handleMonitorRangePresetChange({ load: false });
handleMonitorDetailRangePresetChange();
initializeTheme();
initializeSidebar();
initializeNavDragSort();
initializeParameterHelp();
initializePremiumInteractions();
$('#sidebarToggle').addEventListener('click', () => {
  applySidebarCollapsed(!$('#consoleApp').classList.contains('sidebar-collapsed'), true);
});
$('#themeToggle').addEventListener('click', () => {
  applyTheme(currentTheme() === 'night' ? 'day' : 'night', true);
});
refreshIcons();
resolveSession();
