const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'app', 'index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'app', 'app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'app', 'styles.css'), 'utf8');
const server = fs.readFileSync(path.join(root, 'server', 'index.js'), 'utf8');

function controlMarkup(name) {
  const selectMatch = html.match(new RegExp(`<select[^>]+name="${name}"[\\s\\S]*?</select>`));
  if (selectMatch) return { type: 'select', markup: selectMatch[0] };
  const inputMatch = html.match(new RegExp(`<input[^>]+name="${name}"[^>]*>`));
  if (inputMatch) return { type: 'input', markup: inputMatch[0] };
  return null;
}

function formMarkup(id) {
  const match = html.match(new RegExp(`<form[^>]+id="${id}"[\\s\\S]*?</form>`));
  assert.ok(match, `${id} form should exist`);
  return match[0];
}

function appFunctionSource(name) {
  const functionStart = app.indexOf(`function ${name}`);
  assert.notEqual(functionStart, -1, `${name} function should exist`);
  const start = app.slice(Math.max(0, functionStart - 6), functionStart) === 'async '
    ? functionStart - 6
    : functionStart;
  const signatureEnd = app.indexOf(')', functionStart);
  const open = app.indexOf('{', signatureEnd);
  assert.notEqual(open, -1, `${name} function body should exist`);
  let depth = 0;
  for (let index = open; index < app.length; index += 1) {
    if (app[index] === '{') depth += 1;
    if (app[index] === '}') {
      depth -= 1;
      if (depth === 0) return app.slice(start, index + 1);
    }
  }
  assert.fail(`${name} function body should close`);
}

function appFunction(name) {
  return Function(`return (${appFunctionSource(name)})`)();
}

test('frontend RTMP fallbacks use the standard port 1935', () => {
  assert.doesNotMatch(app, new RegExp('rtmpPort\\s*\\|\\|\\s*193' + '6'));
  assert.match(app, /rtmpPort\s*\|\|\s*1935/);
});

function appFunctions(names, context = {}) {
  const sandbox = vm.createContext({ ...context });
  const exports = names.map(name => `this.${name} = (${appFunctionSource(name)});`).join('\n');
  vm.runInContext(exports, sandbox);
  return sandbox;
}

test('approved A5 login markup gates the console and exposes an accessible user menu', () => {
  for (const id of [
    'loginView', 'loginForm', 'loginUsername', 'loginPassword', 'loginError', 'loginSubmit', 'loginSessionPolicy',
    'consoleApp', 'userMenuButton', 'userMenu', 'currentUsername', 'logoutButton',
  ]) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} should exist`);
  }
  assert.match(html, /class="login-view" id="loginView"/);
  assert.match(html, /class="console-app" id="consoleApp" hidden/);
  assert.match(html, /class="signal-field"[^>]+aria-hidden="true"/);
  assert.match(html, /class="channel-bars"[^>]+aria-hidden="true"/);
  assert.match(html, /id="loginError"[^>]+role="alert"[^>]+hidden/);
  assert.match(html, /id="userMenuButton"[^>]+aria-label="[^"]+"/);
  assert.match(html, /id="userMenu"[^>]+hidden/);
  assert.doesNotMatch(html, /注册|连接 IP|LIVE OPERATIONS GATEWAY|SYSTEM READY|CONTROL PLANE ONLINE/);
});

test('theme control only exposes the topbar day and night toggle', () => {
  assert.match(html, /id="themeToggle"[^>]+aria-pressed="false"/);
  assert.match(app, /const THEME_STORAGE_KEY = 'streamhub-console-theme'/);
  assert.match(app, /theme === 'night' \? 'night' : 'day'/);
  assert.doesNotMatch(html, /sakuraSchemeWidget|sakuraSkinMenu|sakuraSchemeTrigger|SCHEME TOOL|data-sakura-skin/);
  assert.doesNotMatch(app, /streamhub-sakura-skin|initializeAmbientCanvas|consoleAmbientCanvas|dataset\.sakuraSkin/);
  assert.doesNotMatch(css, /\.sakura-scheme-widget|\.sakura-scheme-trigger|\.sakura-skin-menu|\.console-ambient-canvas/);
});

test('settings are grouped into tabs and the security audit feature is absent', () => {
  for (const id of [
    'settingsTabAccount', 'settingsTabUsers', 'settingsTabSystem', 'settingsTabNetwork', 'settingsTabStorage',
    'settingsTabLogs', 'settingsTabAlerts', 'settingsTabUpdates', 'settingsPanelAccount', 'settingsPanelUsers',
    'settingsPanelSystem', 'settingsPanelNetwork', 'settingsPanelStorage', 'settingsPanelLogs', 'settingsPanelAlerts', 'settingsPanelUpdates',
  ]) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} should exist`);
  }
  assert.match(html, /data-settings-tab="users"[^>]+hidden/);
  assert.match(html, /id="sessionPolicySection"/);
  assert.doesNotMatch(html, /安全审计|securityAuditBody|id="auditSection"/);
  assert.doesNotMatch(app, /api\/auth\/audit|auditResult|securityAuditBody/);
  assert.match(css, /\.security-form label\{[^}]*grid-template-rows:18px 38px 16px/);
});

test('version updates use a public GitHub checkout with a separate restart confirmation', () => {
  assert.match(html, /id="checkUpdateBtn"/);
  assert.match(html, /id="applyUpdateBtn"[^>]+disabled hidden/);
  assert.match(html, /id="applyUpdateDialog"[^>]+aria-labelledby="applyUpdateTitle"/);
  assert.match(html, /id="confirmApplyUpdateBtn"/);
  assert.match(html, /公开仓库，无需凭据/);
  assert.match(html, /服务重启期间网页会短暂断开/);
  assert.doesNotMatch(html, /GitHub Token|Personal Access Token|仓库密码/);
  assert.match(app, /api\('\/api\/system-update-check'\)/);
  assert.match(app, /api\('\/api\/system-update-status'\)/);
  assert.match(app, /api\('\/api\/system-update'/);
  assert.match(app, /targetCommit: checkedGithubUpdate\.latestCommit/);
  assert.match(app, /\['工作树', result\.workingTreeClean \? '干净' : '有未提交改动'\]/);
  assert.match(app, /检测到服务器有未提交改动或未跟踪文件/);
  assert.match(css, /\.update-actions/);
});

test('settings tabs switch panels and non-admin roles stay in the account panel', () => {
  const nodes = {};
  for (const key of ['account', 'users', 'system', 'network', 'storage', 'logs', 'alerts', 'updates']) {
    const button = {
      hidden: key !== 'account',
      selected: false,
      classList: { toggle(_name, selected) { button.selected = selected; } },
      setAttribute(name, value) { if (name === 'aria-selected') button.ariaSelected = value; },
    };
    const panel = { hidden: false };
    nodes[`[data-settings-tab="${key}"]`] = button;
    nodes[`#settingsPanel${key[0].toUpperCase()}${key.slice(1)}`] = panel;
  }
  const context = appFunctions(['setSettingsTab'], {
    authState: { role: 'admin' },
    $: selector => nodes[selector],
  });

  context.setSettingsTab('alerts');
  assert.equal(nodes['#settingsPanelAlerts'].hidden, false);
  assert.equal(nodes['[data-settings-tab="alerts"]'].ariaSelected, 'true');
  assert.equal(nodes['#settingsPanelAccount'].hidden, true);

  context.authState.role = 'viewer';
  context.setSettingsTab('users');
  assert.equal(nodes['#settingsPanelAccount'].hidden, false);
  assert.equal(nodes['#settingsPanelUsers'].hidden, true);
  context.setSettingsTab('system');
  assert.equal(nodes['#settingsPanelSystem'].hidden, false);
  assert.equal(nodes['#settingsPanelAccount'].hidden, true);
});

test('approved A5 login styling is centered, rounded, responsive, and keyboard visible', () => {
  assert.match(css, /\.login-view\{[^}]*min-height:100vh[^}]*place-items:center[^}]*background-color:#d8e7e9/);
  assert.match(css, /\.login-card\{[^}]*width:min\(440px,calc\(100% - 34px\)\)[^}]*border-radius:18px/);
  assert.match(css, /\.login-card input,\.login-card button\{[^}]*min-height:49px[^}]*border-radius:11px/);
  assert.match(css, /\.login-view :focus-visible\{/);
  assert.match(css, /\.console-user-menu\{[^}]*border-radius:8px/);
  assert.match(css, /@media\(max-width:820px\)[\s\S]*\.login-card\{[^}]*padding:25px/);
  assert.match(css, /@media\(prefers-reduced-motion:reduce\)/);
  assert.doesNotMatch(css, /login-(?:promo|visual|rectangle|left-panel)/);
});

test('management HTTP 401 enters the shared unauthorized path but login failures stay inline', async () => {
  let unauthorizedCalls = 0;
  const context = appFunctions(['api'], {
    async fetch() {
      return { ok: false, status: 401, async json() { return { error: 'expired' }; } };
    },
    handleUnauthorized() { unauthorizedCalls += 1; },
  });

  await assert.rejects(context.api('/api/state'), error => error.status === 401);
  assert.equal(unauthorizedCalls, 1);
  await assert.rejects(context.api('/api/auth/login'), error => error.status === 401);
  assert.equal(unauthorizedCalls, 1);
});

test('entering the console toggles both views, renders the username, and loads once', async () => {
  const nodes = {
    '#loginView': { hidden: false },
    '#authLoadingView': { hidden: false },
    '#consoleApp': { hidden: true },
    '#currentUsername': { textContent: '' },
    '#userMenu': { hidden: false },
    '#userMenuButton': { setAttribute() {} },
  };
  const authState = { authenticated: false, username: '', resolving: true, signingOut: false };
  let loadCalls = 0;
  let pollingCalls = 0;
  const context = appFunctions(['enterConsole'], {
    authState,
    $: selector => nodes[selector],
    async loadState() { loadCalls += 1; },
    startPolling() { pollingCalls += 1; },
  });

  await context.enterConsole('admin');

  assert.equal(authState.authenticated, true);
  assert.equal(authState.username, 'admin');
  assert.equal(nodes['#loginView'].hidden, true);
  assert.equal(nodes['#authLoadingView'].hidden, true);
  assert.equal(nodes['#consoleApp'].hidden, false);
  assert.equal(nodes['#currentUsername'].textContent, 'admin');
  assert.equal(loadCalls, 1);
  assert.equal(pollingCalls, 1);
});

test('failed initial console loading returns to the signed-out state before polling starts', async () => {
  const nodes = {
    '#loginView': { hidden: false },
    '#authLoadingView': { hidden: false },
    '#consoleApp': { hidden: true },
    '#currentUsername': { textContent: '' },
    '#userMenu': { hidden: false },
    '#userMenuButton': { setAttribute() {} },
  };
  let leaveCalls = 0;
  let pollingCalls = 0;
  const context = appFunctions(['enterConsole'], {
    authState: { authenticated: false, username: '', resolving: true, signingOut: false },
    $: selector => nodes[selector],
    async loadState() { throw new Error('load failed'); },
    startPolling() { pollingCalls += 1; },
    leaveConsole() { leaveCalls += 1; },
  });

  await assert.rejects(context.enterConsole('admin'), /load failed/);
  assert.equal(leaveCalls, 1);
  assert.equal(pollingCalls, 0);
});

test('authentication flow owns polling, preview cleanup, menu controls, and session bootstrap', () => {
  assert.match(app, /const authState = \{[\s\S]*authenticated: false[\s\S]*resolving: true/);
  for (const name of [
    'resolveSession', 'submitLogin', 'logout', 'enterConsole', 'leaveConsole',
    'handleUnauthorized', 'startPolling', 'stopPolling', 'detachInputPreview', 'setUserMenuOpen',
  ]) {
    assert.notEqual(app.indexOf(`function ${name}`), -1, `${name} should exist`);
  }
  assert.match(appFunctionSource('submitLogin'), /loginPassword/);
  assert.match(appFunctionSource('submitLogin'), /loginError/);
  assert.match(appFunctionSource('logout'), /releaseInputPreview/);
  assert.match(appFunctionSource('leaveConsole'), /stopPolling/);
  assert.match(appFunctionSource('leaveConsole'), /detachInputPreview/);
  assert.match(appFunctionSource('leaveConsole'), /#consoleApp dialog\[open\]/);
  assert.match(appFunctionSource('handleUnauthorized'), /leaveConsole/);
  assert.match(app, /resolveSession\(\)/);
  assert.doesNotMatch(app.slice(app.lastIndexOf('handleMonitorDetailRangePresetChange')), /loadState\(\)\.catch/);
});

function fakeForm(values = {}, disabled = []) {
  const disabledNames = new Set(disabled);
  const elements = Object.fromEntries(Object.entries(values).map(([name, value]) => [name, {
    disabled: disabledNames.has(name),
    tagName: 'INPUT',
    value: String(value),
    attributes: {},
    setAttribute(key, attributeValue) { this.attributes[key] = attributeValue; },
    removeAttribute(key) { delete this.attributes[key]; },
  }]));
  return { elements };
}

class TestFormData {
  constructor(form) {
    this.form = form;
  }

  get(name) {
    const control = this.form.elements[name];
    return control && !control.disabled ? control.value : null;
  }
}

test('video encoder control defaults to auto and exposes an accessible effective-mode status', () => {
  const pipelineForm = formMarkup('pipelineForm');
  const encoder = pipelineForm.match(/<select[^>]+name="videoEncoder"[\s\S]*?<\/select>/);
  assert.ok(encoder, 'video encoder select should exist');

  const options = [...encoder[0].matchAll(/<option value="([^"]+)"([^>]*)>([^<]+)<\/option>/g)];
  assert.deepEqual(options.map(option => option[1]), ['auto', 'copy', 'libx264', 'h264_nvenc', 'h264_qsv', 'h264_amf']);
  assert.match(options[0][2], /selected/);
  assert.match(options[2][3], /x264.*软件编码/);
  assert.match(pipelineForm, /<p id="encodingModeStatus" class="field-status(?: full)?" role="status" aria-live="polite" tabindex="-1"><\/p>/);
  for (const name of ['videoEncoder', 'bitrateKbps', 'outputResolution', 'fps', 'keyframeSec', 'preset', 'profile']) {
    assert.match(controlMarkup(name).markup, /aria-describedby="encodingModeStatus"/);
  }
});

test('pipeline editor is modular and card monitoring is bounded and visibility-aware', () => {
  const pipelineForm = formMarkup('pipelineForm');
  for (const section of ['basic', 'input', 'output', 'video', 'audio', 'processing', 'advanced']) {
    assert.match(pipelineForm, new RegExp(`data-pipeline-section="${section}"`));
    assert.match(pipelineForm, new RegExp(`data-pipeline-panel="${section}"`));
  }
  for (const name of [
    'rateControl', 'maxBitrateKbps', 'bufferSizeKbps', 'crf', 'level', 'tune', 'multipass',
    'bFrames', 'referenceFrames', 'lookahead', 'adaptiveQuantization', 'aqStrength',
    'sceneDetection', 'pixelFormat', 'colorRange', 'repeatHeaders', 'customOptions',
  ]) {
    assert.ok(controlMarkup(name) || pipelineForm.includes(`name="${name}"`), `${name} should exist`);
  }
  assert.match(app, /maxActive:\s*6/);
  assert.match(appFunctionSource('syncPipelineCardMonitors'), /IntersectionObserver/);
  assert.match(appFunctionSource('startPipelineCardMonitor'), /monitor:\s*true/);
  assert.match(appFunctionSource('renderPipelineCardMonitor'), /1 fps 低负载监看/);
  assert.match(appFunctionSource('pipelineCardMonitorMessage'), /暂无输入信号/);
  assert.match(css, /@media\(max-width:900px\)[\s\S]*\.pipeline-editor-nav\{[^}]*flex-direction:row/);
});

test('every distribution settings module uses a supported visible icon', () => {
  const pipelineForm = formMarkup('pipelineForm');
  const moduleIcons = {
    basic: 'file-pen-line',
    input: 'radio-receiver',
    output: 'radio-tower',
    video: 'video',
    audio: 'audio-lines',
    processing: 'layers-3',
    advanced: 'sliders-horizontal',
  };
  for (const [section, icon] of Object.entries(moduleIcons)) {
    assert.match(
      pipelineForm,
      new RegExp(`data-pipeline-section="${section}"[^>]*><i data-lucide="${icon}"`),
      `${section} should render its module icon`,
    );
  }
  assert.doesNotMatch(pipelineForm, /data-lucide="(?:video-input|badge-hd)"/);
});

test('pipeline errors replace raw FFmpeg diagnostics with concise operator guidance', () => {
  const { friendlyPipelineError } = appFunctions(['friendlyPipelineError']);
  assert.match(friendlyPipelineError('Error setting option rc to value 22. Invalid argument'), /码率控制参数无效/);
  assert.match(friendlyPipelineError('cuInit failed: CUDA_ERROR_NO_DEVICE. Invalid argument'), /GPU 可见性/);
  assert.doesNotMatch(friendlyPipelineError('ffmpeg version 7 configuration: --enable-nvenc'), /configuration:/);
});

test('pipeline input validation rejects stale, disabled, and incomplete inputs independently of encoding', () => {
  const context = appFunctions(['validatePipelineInput'], {
    state: {
      rooms: [{ id: 'room-ok', enabled: true }, { id: 'room-off', enabled: false }],
      sources: [{ id: 'source-ok', enabled: true }, { id: 'source-off', enabled: false }],
    },
  });
  const fields = values => ({ get: name => values[name] ?? null });

  assert.equal(context.validatePipelineInput(fields({ inputType: 'room', roomId: 'room-ok' })), '');
  assert.match(context.validatePipelineInput(fields({ inputType: 'room', roomId: 'room-off' })), /已启用的本地直播间/);
  assert.match(context.validatePipelineInput(fields({ inputType: 'room', roomId: 'missing' })), /已启用的本地直播间/);
  assert.equal(context.validatePipelineInput(fields({ inputType: 'legacy', sourceId: 'source-ok' })), '');
  assert.match(context.validatePipelineInput(fields({ inputType: 'legacy', sourceId: 'source-off' })), /已启用的已保存输入源/);
  assert.match(context.validatePipelineInput(fields({ inputType: 'url', url: '  ' })), /URL 输入地址/);
  assert.match(context.validatePipelineInput(fields({ inputType: 'file', mediaId: '' })), /视频素材/);
  assert.match(context.validatePipelineInput(fields({ inputType: 'capture', videoDevice: '' })), /视频设备/);
  assert.equal(context.validatePipelineInput(fields({ inputType: 'capture', videoDevice: '/dev/video0' })), '');

  const submitStart = app.indexOf("$('#pipelineForm').addEventListener('submit'");
  const submitEnd = app.indexOf("$('#destinationForm').addEventListener('submit'", submitStart);
  const submitHandler = app.slice(submitStart, submitEnd);
  assert.ok(submitHandler.indexOf('validatePipelineInput(fd, state, editingPipelineId)') < submitHandler.indexOf('syncEncodingControls'));
  assert.ok(submitHandler.indexOf('validatePipelineInput(fd, state, editingPipelineId)') < submitHandler.indexOf('await api('));

  const startHandler = appFunctionSource('startPipeline(');
  assert.ok(startHandler.indexOf('validatePipelineInput') < startHandler.indexOf('pipelineEncodingValidationError'));
  assert.ok(startHandler.indexOf('validatePipelineInput') < startHandler.indexOf('await api('));
});

test('pipeline validation errors use the focusable inline status before alerting', () => {
  let focused = false;
  let alerted = '';
  const status = {
    textContent: '',
    classList: { add(name) { this.name = name; } },
    focus() { focused = true; },
  };
  const context = appFunctions(['showPipelineValidationError'], {
    $: () => status,
    alert(message) { alerted = message; },
  });

  context.showPipelineValidationError('请选择有效输入');
  assert.equal(status.textContent, '请选择有效输入');
  assert.equal(status.classList.name, 'error');
  assert.equal(focused, true);
  assert.equal(alerted, '请选择有效输入');

  const submitStart = app.indexOf("$('#pipelineForm').addEventListener('submit'");
  const submitEnd = app.indexOf("$('#destinationForm').addEventListener('submit'", submitStart);
  assert.match(app.slice(submitStart, submitEnd), /showPipelineValidationError/);
  assert.doesNotMatch(html, /class="monitor-grid"[^>]*aria-live/);
});

test('reference selects preserve valid values and mark stale edit references', () => {
  const context = appFunctions(['escapeHtml', 'optionList', 'replaceReferenceOptions']);
  const select = { value: 'room-b', innerHTML: '' };
  const items = [{ id: 'room-a', name: 'A' }, { id: 'room-b', name: 'B' }];

  context.replaceReferenceOptions(select, items, false);
  assert.equal(select.value, 'room-b');
  assert.match(select.innerHTML, /value="room-b" selected/);

  select.value = 'missing-room';
  context.replaceReferenceOptions(select, items, true);
  assert.equal(select.value, 'missing-room');
  assert.match(select.innerHTML, /value="missing-room" selected>missing-room（原引用已不存在）/);

  select.value = 'missing-room';
  context.replaceReferenceOptions(select, items, false);
  assert.equal(select.value, '');
  assert.doesNotMatch(select.innerHTML, /原引用已不存在/);

  assert.match(appFunctionSource('renderRooms'), /renderPipelineInputReferences/);
  assert.match(appFunctionSource('renderPipelineInputReferences'), /option.disabled = Boolean\(conflict\)/);
});

test('pipeline form generation owns async overlay and submit results', () => {
  const ownership = appFunctions(['pipelineFormOwns'], {
    pipelineFormGeneration: 7,
    editingPipelineId: 'pipe-a',
  });
  assert.equal(ownership.pipelineFormOwns(7, 'pipe-a'), true);
  assert.equal(ownership.pipelineFormOwns(6, 'pipe-a'), false);
  assert.equal(ownership.pipelineFormOwns(7, 'pipe-b'), false);

  assert.match(app, /let pipelineFormGeneration = 0/);
  assert.match(app, /let pipelineSubmitPending = false/);
  assert.match(appFunctionSource('resetPipelineForm'), /advancePipelineFormGeneration\(\)/);
  assert.match(appFunctionSource('editPipeline'), /advancePipelineFormGeneration\(\)/);

  const upload = appFunctionSource('uploadOverlayFiles');
  assert.match(upload, /const uploadGeneration = pipelineFormGeneration/);
  assert.match(upload, /const uploadEditingPipelineId = editingPipelineId/);
  assert.match(upload, /pipelineFormOwns\(uploadGeneration, uploadEditingPipelineId\)/);
  assert.ok(upload.indexOf('pipelineFormOwns(uploadGeneration, uploadEditingPipelineId)') < upload.indexOf('setOverlayItems'));

  const submitStart = app.indexOf("$('#pipelineForm').addEventListener('submit'");
  const submitEnd = app.indexOf("$('#destinationForm').addEventListener('submit'", submitStart);
  const submitHandler = app.slice(submitStart, submitEnd);
  assert.match(submitHandler, /if \(pipelineSubmitPending\) return/);
  assert.match(submitHandler, /setPipelineSubmitPending\(true\)/);
  assert.match(submitHandler, /setPipelineSubmitPending\(false\)/);
  assert.ok(submitHandler.indexOf('pipelineFormOwns(submitGeneration, submitEditingPipelineId)') < submitHandler.indexOf('resetPipelineForm()'));
});

test('container rerenders restore action focus without changing scroll position', () => {
  let focusOptions = null;
  const before = { dataset: { action: 'start-pipeline', id: 'pipe-a' } };
  const after = {
    dataset: { action: 'start-pipeline', id: 'pipe-a' },
    focus(options) { focusOptions = options; },
  };
  const container = {
    innerHTML: '',
    contains(element) { return element === before; },
    querySelectorAll() { return [after]; },
  };
  const context = appFunctions(['captureContainerFocus', 'restoreContainerFocus', 'replaceContainerHtmlPreservingFocus'], {
    document: { activeElement: before },
  });

  context.replaceContainerHtmlPreservingFocus(container, '<button>new</button>');
  assert.equal(container.innerHTML, '<button>new</button>');
  assert.equal(focusOptions && focusOptions.preventScroll, true);

  assert.match(appFunctionSource('renderPipelineCards'), /replaceContainerHtmlPreservingFocus\(\$\('#pipelineCards'\)/);
  assert.match(appFunctionSource('renderMonitor'), /replaceContainerHtmlPreservingFocus\(\$\('#monitorCards'\)/);
  assert.match(appFunctionSource('renderMonitor'), /data-action="monitor-detail"[^>]+data-id=/);
});

test('semantic status colors meet the reviewed AA token baseline', () => {
  assert.match(css, /--accent:#0969da/);
  assert.match(css, /--danger:#c62828/);
  assert.match(css, /--warn:#9a5a00/);
  assert.match(css, /--ok:#067647/);
  assert.match(css, /\.primary\{[^}]*background:var\(--accent\)[^}]*color:#fff/);
  assert.match(css, /\.field-status\.error\{[^}]*color:var\(--danger\)/);
  assert.match(css, /\.warning\{[^}]*color:var\(--warn\)/);
});

test('settings form defaults absent encoders to auto and retains disabled video parameters', () => {
  const pipelineForm = formMarkup('pipelineForm');
  for (const name of ['preset', 'profile']) {
    assert.match(pipelineForm, new RegExp(`<input[^>]+type="hidden"[^>]+name="${name}"`));
  }
  const values = {
    videoEncoder: 'auto', audioEncoder: 'aac', bitrateKbps: 6123, keyframeSec: 4,
    preset: 'slow', profile: 'main', outputResolution: '1280x720', fps: '50',
    sampleRate: '48000', channels: 'stereo', audioBitrateKbps: 320,
    delaySeconds: 45,
    slideshowIntervalMs: 2000,
  };
  const form = fakeForm(values, ['bitrateKbps', 'keyframeSec', 'preset', 'profile', 'outputResolution', 'fps']);
  form.elements.delayEnabled = { checked: true, value: 'on' };
  const context = appFunctions(['formControlValue', 'settingsFromForm'], {
    FormData: TestFormData,
    pipelineWatermarks: [],
    pipelineSlideshow: { images: [] },
  });
  const settings = context.settingsFromForm(form);

  assert.equal(settings.live.videoEncoder, 'auto');
  assert.equal(settings.live.bitrateKbps, 6123);
  assert.equal(settings.live.keyframeSec, 4);
  assert.equal(settings.live.preset, 'slow');
  assert.equal(settings.live.profile, 'main');
  assert.equal(settings.live.delayEnabled, true);
  assert.equal(settings.live.delaySeconds, 45);
  assert.equal(settings.video.outputResolution, '1280x720');
  assert.equal(settings.video.fps, '50');
  assert.equal(settings.slideshow.transitionMs, 0);

  delete form.elements.videoEncoder;
  assert.equal(context.settingsFromForm(form).live.videoEncoder, 'auto');

  const fillContext = appFunctions(['setControlValue', 'fillSettingsForm']);
  const fillForm = fakeForm({ videoEncoder: '', audioEncoder: '', bitrateKbps: '', keyframeSec: '', outputResolution: '', fps: '', sampleRate: '', channels: '', audioBitrateKbps: '', delayEnabled: '', delaySeconds: '' });
  fillForm.elements.delayEnabled.checked = false;
  fillContext.fillSettingsForm(fillForm, {});
  assert.equal(fillForm.elements.videoEncoder.value, 'auto');
  assert.equal(fillForm.elements.delayEnabled.checked, false);
  assert.equal(fillForm.elements.delaySeconds.value, '20');
  fillContext.fillSettingsForm(fillForm, { live: { videoEncoder: 'h264_nvenc', delayEnabled: true, delaySeconds: 60 } });
  assert.equal(fillForm.elements.videoEncoder.value, 'h264_nvenc');
  assert.equal(fillForm.elements.delayEnabled.checked, true);
  assert.equal(fillForm.elements.delaySeconds.value, '60');
});

test('new slideshow settings discard the legacy crossfade duration', () => {
  class FormDataStub {
    get(name) { return name === 'slideshowIntervalMs' ? '4800' : null; }
  }
  const formControlValue = (_form, fd, name, fallback) => fd.get(name) || fallback;
  const settingsFromForm = new Function(
    'FormData', 'formControlValue', 'pipelineNoSignalImage', 'pipelineWatermarks', 'pipelineSlideshow',
    `return (${appFunctionSource('settingsFromForm')});`,
  )(FormDataStub, formControlValue, null, [], { images: [], transitionMs: 700 });
  const settings = settingsFromForm({ elements: { delayEnabled: { checked: false } } });

  assert.equal(settings.slideshow.intervalMs, 4800);
  assert.equal(settings.slideshow.transitionMs, 0);
});

test('distribution form exposes live delay controls and three explicit stop choices', () => {
  const pipelineForm = formMarkup('pipelineForm');
  assert.match(pipelineForm, /<h3>直播延时<\/h3>/);
  assert.match(pipelineForm, /<input[^>]+name="delayEnabled"[^>]+type="checkbox"/);
  assert.match(pipelineForm, /<input[^>]+name="delaySeconds"[^>]+type="number"[^>]+value="20"[^>]+min="1"[^>]+max="600"/);
  assert.match(pipelineForm, /id="liveDelayMemoryEstimate"[^>]+aria-live="polite"/);
  assert.match(html, /<dialog[^>]+id="liveDelayStopDialog"[^>]+aria-labelledby="liveDelayStopTitle"/);
  assert.match(html, /<button[^>]+id="drainLiveDelayBtn"[^>]*>停止直播<\/button>/);
  assert.match(html, /<button[^>]+id="discardLiveDelayBtn"[^>]*>切断直播（丢弃延时）<\/button>/);
  assert.match(html, /<button[^>]+id="cancelLiveDelayStopBtn"[^>]*>取消<\/button>/);
});

test('live delay controls estimate memory and lock the pipeline to shared relay', () => {
  const context = appFunctions(['estimateLiveDelayMemoryMib']);
  assert.equal(context.estimateLiveDelayMemoryMib(20, 8000, 320), 19.8);
  assert.equal(context.estimateLiveDelayMemoryMib(300, 8000, 320), 297.5);
  const syncSource = appFunctionSource('syncLiveDelayControls');
  assert.match(syncSource, /modeControl\.value = 'shared-relay'/);
  assert.match(syncSource, /modeControl\.disabled = enabled/);
  assert.match(syncSource, /delaySecondsControl\.disabled = !enabled/);
  assert.match(syncSource, /原样复制模式下，内存占用按实际输入码率计算/);
});

test('delayed pipeline stop uses drain discard and cancel actions', () => {
  assert.match(appFunctionSource('stopPipeline'), /openLiveDelayStopDialog\(pipeline\)/);
  assert.match(appFunctionSource('requestPipelineStop'), /body: JSON\.stringify\(\{ mode \}\)/);
  assert.match(app, /drainLiveDelayBtn[\s\S]*requestPipelineStop\(pipelineId, 'drain'\)/);
  assert.match(app, /discardLiveDelayBtn[\s\S]*requestPipelineStop\(pipelineId, 'discard'\)/);
  assert.match(app, /cancelLiveDelayStopBtn[\s\S]*liveDelayStopDialog'\)\.close\(\)/);
});

test('pipeline start and ordinary stop use the in-app confirmation dialog', () => {
  assert.match(html, /<dialog[^>]+id="pipelineActionDialog"[^>]+aria-labelledby="pipelineActionTitle"/);
  assert.match(html, /id="confirmPipelineActionBtn"/);
  assert.match(html, /id="cancelPipelineActionBtn"/);
  assert.match(app, /async function startPipeline\(id\)[\s\S]{0,1600}await confirmPipelineAction\(pipeline, 'start'\)/);
  assert.match(app, /async function stopPipeline\(id\)[\s\S]{0,800}await confirmPipelineAction\(pipeline, 'stop'\)/);
  assert.doesNotMatch(app, /async function startPipeline\(id\)[\s\S]{0,1600}confirmDangerousAction/);
  assert.doesNotMatch(app, /async function stopPipeline\(id\)[\s\S]{0,800}confirmDangerousAction/);
  assert.match(appFunctionSource('stopPipeline'), /openLiveDelayStopDialog\(pipeline\)/);
});

test('draining live delay exposes remaining time and a distinct task state', () => {
  const context = appFunctions(['pipelineStatusLabel', 'pipelineRuntimeMessage'], {
    state: {
      monitor: {
        activePipelines: [{
          pipelineId: 'pipe-delay',
          status: 'draining',
          liveDelay: { enabled: true, remainingSeconds: 12 },
        }],
      },
    },
  });

  assert.equal(context.pipelineStatusLabel('draining'), '正在播完');
  assert.match(context.pipelineRuntimeMessage({ id: 'pipe-delay' }), /12 秒/);
  assert.match(appFunctionSource('renderPipelineCards'), /直播延时/);
  assert.match(css, /\.badge\.draining/);
  assert.match(css, /\.live-delay-stop-dialog/);
});

test('auto encoding decisions account for input transport and visual processing', () => {
  const form = fakeForm({ videoEncoder: 'auto', inputType: 'room', url: '', sourceId: '' });
  const context = appFunctions(['assetHasPath', 'visualProcessingActive', 'normalizeEncodingInput', 'formEncodingInput', 'resolveEncodingMode', 'formHasVisualProcessing', 'resolveFormEncodingMode'], {
    pipelineWatermarks: [],
    pipelineSlideshow: { images: [] },
    state: {
      sources: [
        { id: 'saved-rtmp', type: 'pull', url: 'rtmp://example.test/live/saved' },
        { id: 'saved-capture', type: 'capture' },
        { id: 'saved-file', type: 'file', path: '/data/saved.mp4' },
        { id: 'saved-srt', type: 'pull', url: 'srt://example.test:9000' },
      ],
    },
  });

  assert.equal(context.resolveFormEncodingMode(form), 'copy');
  form.elements.inputType.value = 'capture';
  assert.equal(context.resolveFormEncodingMode(form), 'nvenc');
  form.elements.inputType.value = 'url';
  form.elements.url.value = 'rtmp://example.test/live/key';
  assert.equal(context.resolveFormEncodingMode(form), 'copy');
  form.elements.url.value = 'rtmps://example.test/live/key';
  assert.equal(context.resolveFormEncodingMode(form), 'copy');
  form.elements.url.value = 'srt://example.test:9000';
  assert.equal(context.resolveFormEncodingMode(form), 'unsupported');
  form.elements.inputType.value = 'file';
  assert.equal(context.resolveFormEncodingMode(form), 'unsupported');
  form.elements.inputType.value = 'legacy';
  form.elements.sourceId.value = 'saved-rtmp';
  assert.equal(context.resolveFormEncodingMode(form), 'copy');
  form.elements.sourceId.value = 'saved-capture';
  assert.equal(context.resolveFormEncodingMode(form), 'nvenc');
  form.elements.sourceId.value = 'saved-file';
  assert.equal(context.resolveFormEncodingMode(form), 'unsupported');
  form.elements.sourceId.value = 'saved-srt';
  assert.equal(context.resolveFormEncodingMode(form), 'unsupported');

  context.pipelineWatermarks.push({ id: 'wm-1', path: '/tmp/wm-1.png' });
  form.elements.inputType.value = 'room';
  assert.equal(context.formHasVisualProcessing(), true);
  assert.equal(context.resolveFormEncodingMode(form), 'nvenc');
  context.pipelineWatermarks.length = 0;
  context.pipelineSlideshow.images.push({ id: 'slide-1', path: '/tmp/slide-1.png' });
  assert.equal(context.resolveFormEncodingMode(form), 'nvenc');
  form.elements.inputType.value = 'file';
  assert.equal(context.resolveFormEncodingMode(form), 'unsupported');
  form.elements.inputType.value = 'url';
  form.elements.url.value = 'srt://example.test:9000';
  assert.equal(context.resolveFormEncodingMode(form), 'unsupported');
  form.elements.inputType.value = 'legacy';
  form.elements.sourceId.value = 'missing-source';
  assert.equal(context.resolveFormEncodingMode(form), 'unsupported');
  form.elements.inputType.value = 'url';
  form.elements.url.value = 'rtmp://example.test/live/key';
  assert.equal(context.resolveFormEncodingMode(form), 'nvenc');
  form.elements.inputType.value = 'room';
  assert.equal(context.resolveFormEncodingMode(form), 'nvenc');
  form.elements.inputType.value = 'capture';
  assert.equal(context.resolveFormEncodingMode(form), 'nvenc');

  form.elements.videoEncoder.value = 'libx264';
  assert.equal(context.resolveFormEncodingMode(form), 'cpu');
  form.elements.videoEncoder.value = 'h264_nvenc';
  assert.equal(context.resolveFormEncodingMode(form), 'nvenc');
  form.elements.videoEncoder.value = 'copy';
  assert.equal(context.resolveFormEncodingMode(form), 'copy');
});

test('ineligible auto inputs with visual layers are rejected before submit API calls', () => {
  const form = fakeForm({
    videoEncoder: 'auto', inputType: 'file', url: '', sourceId: 'missing-source',
    bitrateKbps: '8000', outputResolution: '1920x1080', fps: '59.94', keyframeSec: '2',
    preset: 'veryfast', profile: 'high',
  });
  const status = { textContent: '', classList: { error: false, toggle(_name, value) { this.error = value; } } };
  const context = appFunctions(['assetHasPath', 'visualProcessingActive', 'normalizeEncodingInput', 'formEncodingInput', 'resolveEncodingMode', 'formHasVisualProcessing', 'resolveFormEncodingMode', 'syncEncodingControls'], {
    $: () => status,
    pipelineWatermarks: [{ id: 'wm-1' }],
    pipelineSlideshow: { images: [] },
    state: { sources: [] },
  });

  assert.equal(context.syncEncodingControls(form).mode, 'unsupported');
  assert.match(context.syncEncodingControls(form).error, /自动模式无法识别当前输入/);

  context.pipelineWatermarks.length = 0;
  context.pipelineSlideshow.images.push({ id: 'slide-1' });
  form.elements.inputType.value = 'url';
  form.elements.url.value = 'srt://example.test:9000';
  assert.equal(context.syncEncodingControls(form).mode, 'unsupported');
  assert.match(context.syncEncodingControls(form).error, /自动模式无法识别当前输入/);

  context.pipelineSlideshow.images.length = 0;
  context.pipelineWatermarks.push({ id: 'wm-2' });
  form.elements.inputType.value = 'legacy';
  assert.equal(context.syncEncodingControls(form).mode, 'unsupported');
  assert.match(context.syncEncodingControls(form).error, /自动模式无法识别当前输入/);

  const submitStart = app.indexOf("$('#pipelineForm').addEventListener('submit'");
  const submitEnd = app.indexOf("$('#destinationForm').addEventListener('submit'", submitStart);
  const submitHandler = app.slice(submitStart, submitEnd);
  assert.ok(submitHandler.indexOf('encodingState.error') < submitHandler.indexOf('await api('));
});

test('copy mode disables only ineffective video controls and restores them when mode changes', () => {
  const names = ['bitrateKbps', 'outputResolution', 'fps', 'keyframeSec', 'preset', 'profile'];
  const form = fakeForm(Object.fromEntries([
    ['videoEncoder', 'copy'], ['inputType', 'room'], ['url', ''], ...names.map(name => [name, 'retained']),
  ]));
  const status = { textContent: '', classList: { error: false, toggle(_name, value) { this.error = value; } } };
  const context = appFunctions(['assetHasPath', 'visualProcessingActive', 'normalizeEncodingInput', 'formEncodingInput', 'resolveEncodingMode', 'formHasVisualProcessing', 'resolveFormEncodingMode', 'syncEncodingControls'], {
    $: () => status,
    pipelineWatermarks: [],
    pipelineSlideshow: { images: [] },
    state: { sources: [] },
  });

  assert.equal(context.syncEncodingControls(form).mode, 'copy');
  assert.equal(status.textContent, '实际模式：原样复制');
  for (const name of names) {
    assert.equal(form.elements[name].disabled, true);
    assert.equal(form.elements[name].attributes['aria-disabled'], 'true');
    assert.equal(form.elements[name].value, 'retained');
  }

  form.elements.videoEncoder.value = 'auto';
  form.elements.inputType.value = 'capture';
  assert.equal(context.syncEncodingControls(form).mode, 'nvenc');
  assert.equal(status.textContent, '实际模式：NVIDIA NVENC');
  assert.equal(status.classList.error, false);
  for (const name of names) {
    assert.equal(form.elements[name].disabled, false);
    assert.equal('aria-disabled' in form.elements[name].attributes, false);
  }

  form.elements.inputType.value = 'file';
  assert.equal(context.syncEncodingControls(form).mode, 'unsupported');
  assert.equal(status.textContent, '自动模式无法识别当前输入，请选择明确的视频编码器');
  assert.equal(status.classList.error, true);
});

test('invalid copy and unsupported auto modes are rejected before pipeline API calls', () => {
  for (const helper of ['formHasVisualProcessing', 'resolveFormEncodingMode', 'syncEncodingControls', 'encodingModeLabel']) {
    assert.match(app, new RegExp(`function ${helper}\\(`));
  }
  assert.match(app, /原样复制不能用于采集卡输入、水印或幻灯片/);

  const submitStart = app.indexOf("$('#pipelineForm').addEventListener('submit'");
  const submitEnd = app.indexOf("$('#destinationForm').addEventListener('submit'", submitStart);
  const submitHandler = app.slice(submitStart, submitEnd);
  assert.ok(submitHandler.indexOf('syncEncodingControls') < submitHandler.indexOf('await api('));
  assert.ok(submitHandler.indexOf('encodingState.error') < submitHandler.indexOf('await api('));

  const startPipeline = appFunctionSource('startPipeline');
  assert.ok(startPipeline.indexOf('pipelineEncodingValidationError') < startPipeline.indexOf('await api('));

  const validation = appFunctions(['assetHasPath', 'visualProcessingActive', 'normalizeEncodingInput', 'pipelineEncodingInput', 'resolveEncodingMode', 'pipelineEncodingValidationError'], {
    state: { sources: [{ id: 'saved-capture', type: 'capture' }] },
  });
  assert.match(validation.pipelineEncodingValidationError({
    sourceId: 'saved-capture',
    settings: { live: { videoEncoder: 'copy' } },
  }), /原样复制不能用于采集卡输入/);
});

test('effective copy requires shared relay while direct CPU and NVENC remain valid', () => {
  const names = ['bitrateKbps', 'outputResolution', 'fps', 'keyframeSec', 'preset', 'profile'];
  const form = fakeForm(Object.fromEntries([
    ['videoEncoder', 'auto'], ['mode', 'direct'], ['inputType', 'url'], ['url', 'rtmp://example.test/live/key'],
    ...names.map(name => [name, 'retained']),
  ]));
  const status = { textContent: '', classList: { error: false, toggle(_name, value) { this.error = value; } } };
  const context = appFunctions([
    'assetHasPath', 'visualProcessingActive', 'normalizeEncodingInput', 'formEncodingInput',
    'resolveEncodingMode', 'formHasVisualProcessing', 'resolveFormEncodingMode', 'syncEncodingControls',
    'pipelineEncodingInput', 'pipelineEncodingValidationError',
  ], {
    $: () => status,
    pipelineWatermarks: [],
    pipelineSlideshow: { images: [] },
    state: { sources: [] },
  });

  const directCopy = context.syncEncodingControls(form);
  assert.equal(directCopy.mode, 'copy');
  assert.match(directCopy.error, /原样复制.*共享转推/);
  assert.equal(status.classList.error, true);
  assert.match(context.pipelineEncodingValidationError({
    mode: 'direct',
    input: { type: 'url', url: 'rtmp://example.test/live/key' },
    settings: { live: { videoEncoder: 'auto' } },
  }), /原样复制.*共享转推/);

  for (const encoder of ['libx264', 'h264_nvenc']) {
    form.elements.videoEncoder.value = encoder;
    assert.equal(context.syncEncodingControls(form).error, '');
    assert.equal(context.pipelineEncodingValidationError({
      mode: 'direct', input: { type: 'url', url: 'rtmp://example.test/live/key' },
      settings: { live: { videoEncoder: encoder } },
    }), '');
  }

  assert.match(app, /\$\('#pipelineForm'\)\.elements\.mode\.addEventListener\('change', \(\) => syncEncodingControls/);
});

test('legacy saved copy pipelines derive their mode from enabled destinations', () => {
  const context = appFunctions([
    'assetHasPath', 'visualProcessingActive', 'normalizeEncodingInput', 'pipelineEncodingInput',
    'resolveEncodingMode', 'findDestination', 'pipelineEnabledDestinations', 'pipelineEncodingValidationError',
  ], {
    state: {
      sources: [],
      destinations: [
        { id: 'dest-a', enabled: true },
        { id: 'dest-b', enabled: true },
      ],
    },
  });
  const pipeline = {
    input: { type: 'url', url: 'rtmp://example.test/live/key' },
    destinationIds: ['dest-a'],
    settings: { live: { videoEncoder: 'auto' } },
  };

  assert.match(context.pipelineEncodingValidationError(pipeline), /原样复制.*共享转推/);
  pipeline.destinationIds.push('dest-b');
  assert.equal(context.pipelineEncodingValidationError(pipeline), '');

  pipeline.mode = 'direct';
  assert.match(context.pipelineEncodingValidationError(pipeline), /原样复制.*共享转推/);
  pipeline.mode = 'shared-relay';
  pipeline.destinationIds = ['dest-a'];
  assert.equal(context.pipelineEncodingValidationError(pipeline), '');
});

test('frontend visual detection only counts path-backed overlays like the backend', () => {
  const context = appFunctions(['assetHasPath', 'visualProcessingActive', 'formHasVisualProcessing'], {
    pipelineWatermarks: [{ id: 'legacy-no-path' }],
    pipelineSlideshow: { images: [{ id: 'legacy-slide-no-path' }] },
  });

  assert.equal(context.visualProcessingActive({
    watermark: { id: 'legacy' }, watermarks: [{ id: 'item' }], slideshow: { images: [{ id: 'slide' }] },
  }), false);
  assert.equal(context.visualProcessingActive({ watermarks: ['/tmp/watermark.png'] }), true);
  assert.equal(context.visualProcessingActive({ watermarks: [{ path: '/tmp/watermark.png' }] }), true);
  assert.equal(context.visualProcessingActive({ slideshow: { images: [{ path: '/tmp/slide.png' }] } }), true);
  assert.equal(context.visualProcessingActive({ slideshow: { preparedPath: '/tmp/slideshow.mov', images: [] } }), true);
  assert.equal(context.formHasVisualProcessing(), false);
  context.pipelineWatermarks.push({ path: '/tmp/form-watermark.png' });
  assert.equal(context.formHasVisualProcessing(), true);
});

test('monitoring labels effective encoding mode and suppresses copy encoder warnings', () => {
  const encodingModeLabel = appFunction('encodingModeLabel');
  assert.equal(encodingModeLabel('copy'), 'copy');
  assert.equal(encodingModeLabel('nvenc'), 'NVENC');
  assert.equal(encodingModeLabel('cpu'), 'CPU');
  assert.equal(encodingModeLabel('stopped'), '未知');
  assert.equal(encodingModeLabel(), '未知');

  const overview = appFunctionSource('renderMonitor');
  const detail = appFunctionSource('renderMonitorDetail');
  assert.match(overview, /encodingModeLabel\(encodingMode\)/);
  assert.match(detail, /encodingModeLabel\(encodingMode\)/);
  assert.match(overview, /\['nvenc', 'cpu'\]\.includes\(encodingMode\) &&/);
  assert.match(detail, /\['nvenc', 'cpu'\]\.includes\(encodingMode\) &&/);
  assert.match(overview, /<span>实际编码<\/span>/);
  assert.match(detail, /\['实际编码', encodingModeLabel\(encodingMode\)\]/);
});

test('encoding status and disabled settings use the existing restrained semantic tokens', () => {
  assert.match(css, /\.field-status\s*\{[^}]*font-size:13px[^}]*min-height:/);
  assert.match(css, /\.field-status\.error\s*\{[^}]*color:var\(--danger\)/);
  assert.match(css, /\.field-status\.warning\s*\{[^}]*color:var\(--warn\)/);
  assert.match(app, /status\.classList\.toggle\('warning', statusTone === 'warning'\)/);
  assert.match(css, /\.settings-box (?:input|select):disabled/);
});

test('distribution live parameters use preset selects while bitrate remains custom numeric input', () => {
  const pipelineForm = formMarkup('pipelineForm');
  for (const name of ['outputResolution', 'fps', 'keyframeSec', 'sampleRate', 'channels', 'videoEncoder', 'audioEncoder']) {
    const control = pipelineForm.match(new RegExp(`<select[^>]+name="${name}"[\\s\\S]*?</select>`));
    assert.ok(control, `${name} control should exist`);
  }

  assert.match(pipelineForm, /<input[^>]+name="bitrateKbps"[^>]+type="number"/);
  assert.match(pipelineForm, /<input[^>]+name="audioBitrateKbps"[^>]+type="number"/);
});

test('room form and room cards do not expose terminal-controlled audio video settings', () => {
  const roomForm = formMarkup('roomForm');
  assert.doesNotMatch(roomForm, /直播间设置/);
  for (const name of ['outputResolution', 'fps', 'keyframeSec', 'sampleRate', 'channels', 'videoEncoder', 'audioEncoder', 'bitrateKbps', 'audioBitrateKbps']) {
    assert.doesNotMatch(roomForm, new RegExp(`name="${name}"`), `${name} should not appear in room form`);
  }
  assert.doesNotMatch(app, /room\.settings/);
});

test('capture-card resolution and fps use preset selects', () => {
  assert.equal(controlMarkup('captureResolution').type, 'select');
  assert.equal(controlMarkup('captureFps').type, 'select');
});

test('room and pipeline cards expose edit actions and cancel edit buttons', () => {
  assert.match(html, /id="cancelRoomEditBtn"/);
  assert.match(html, /id="cancelPipelineEditBtn"/);
  assert.match(app, /let editingRoomId/);
  assert.match(app, /let editingPipelineId/);
  assert.match(app, /editRoom\(/);
  assert.match(app, /editPipeline\(/);
  assert.match(app, /data-action="edit-room"/);
  assert.match(app, /data-action="edit-pipeline"/);
});

test('distribution uses a searchable status-filtered task card board with an on-demand form', () => {
  for (const id of [
    'pipelineTaskSummary', 'pipelineStatusFilters', 'pipelineSearchInput', 'newPipelineBtn',
    'pipelineResultCount', 'pipelineCards', 'closePipelineFormBtn',
  ]) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} should exist`);
  }
  assert.match(html, /id="pipelineForm" hidden/);
  assert.match(html, /data-pipeline-filter="all"[^>]+aria-pressed="true"/);
  assert.match(html, /data-pipeline-filter="running"/);
  assert.match(html, /class="pipeline-card-grid"/);
  assert.match(css, /\.pipeline-card-grid\{[^}]*grid-template-columns:repeat\(auto-fill,minmax\(min\(100%,360px\),1fr\)\)/);
  assert.match(css, /@media\(min-width:1660px\)\{[\s\S]*?\.pipeline-card-grid\{grid-template-columns:repeat\(4,minmax\(0,1fr\)\)\}/);
  assert.match(css, /\.pipeline-task-card\{[^}]*border-radius:10px/);
  assert.match(css, /@media\(max-width:640px\)[\s\S]*\.pipeline-card-footer\{[^}]*flex-direction:column/);

  const renderer = appFunctionSource('renderPipelineCards');
  assert.match(renderer, /pipelineMatchesCardFilters/);
  assert.match(renderer, /pipeline-card-preview/);
  assert.match(renderer, /pipeline-card-live-metrics/);
  assert.match(renderer, /data-action="preview-pipeline"/);
  assert.match(renderer, /data-action="duplicate-pipeline"/);
  assert.match(renderer, /data-action="open-studio-switcher"/);
  assert.doesNotMatch(renderer, /class="signal-path"/);
  assert.match(appFunctionSource('editPipeline'), /setPipelineFormVisible\(true\)/);
  assert.match(appFunctionSource('closePipelineForm'), /setPipelineFormVisible\(false\)/);
});

test('console uses a professional appliance shell with grouped operational navigation', () => {
  const labels = ['总览', '推流分发', '本地直播间', '场景编排', '推流目标', '输出监测', '采集设备', '日志', '设置'];
  const nav = html.match(/<nav class="nav" id="nav"[\s\S]*?<\/nav>/)?.[0] || '';
  let previousIndex = -1;
  for (const label of labels) {
    assert.match(html, new RegExp(`<span>${label}</span>`));
    const index = nav.indexOf(`<span>${label}</span>`);
    assert.ok(index > previousIndex, `${label} should follow the requested navigation order`);
    previousIndex = index;
  }
  assert.match(html, /id="view-settings"/);
  assert.match(app, /settings: \{ title: '设置', kicker: 'SYSTEM CONFIGURATION' \}/);
  for (const id of ['topbarPageTitle', 'topbarOutputCount', 'topbarCpu', 'topbarGpu', 'topbarUplink']) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.match(html, /class="sidebar-machine-status"/);
  assert.match(css, /\.console-app \.nav-section-label\{/);
  assert.match(css, /\.console-app \.topbar-telemetry\{/);
  assert.match(app, /function show\(view\)[\s\S]*?VIEW_META\[view\]/);
  assert.match(appFunctionSource('renderTopbarTelemetry'), /sendBytesPerSec/);
});

test('premium control-surface interactions stay restrained and accessibility-aware', () => {
  const premiumMotion = appFunctionSource('premiumMotionEnabled');
  const premiumInteractions = appFunctionSource('initializePremiumInteractions');
  assert.match(premiumMotion, /pointer: fine/);
  assert.match(premiumMotion, /prefers-reduced-motion: reduce/);
  assert.match(premiumInteractions, /requestAnimationFrame/);
  assert.match(premiumInteractions, /--ui-spotlight-x/);
  assert.match(premiumInteractions, /--ui-tilt-x/);
  assert.match(premiumInteractions, /ui-ripple/);
  assert.match(app, /initializePremiumInteractions\(\)/);
  assert.match(app, /data-lucide="maximize-2"/);
  assert.match(css, /radial-gradient\(circle 200px at var\(--ui-spotlight-x/);
  assert.match(css, /animation:ui-border-flow 4s linear infinite/);
  assert.match(css, /animation:ui-ripple \.6s ease-out forwards/);
  assert.match(css, /@media\(pointer:fine\) and \(prefers-reduced-motion:no-preference\)/);
  assert.match(css, /@media\(prefers-reduced-motion:reduce\)[\s\S]*\.console-app::after\{display:none\}/);
  assert.match(css, /\.console-app \.summary-grid\{gap:10px\}/);
});

test('desktop sidebar can collapse persistently without changing mobile navigation', () => {
  assert.match(html, /id="sidebarToggle"[^>]+aria-controls="consoleSidebar"[^>]+aria-expanded="true"/);
  assert.match(html, /id="consoleSidebar"/);
  assert.match(html, /data-lucide="panel-left-close"/);
  assert.match(html, /data-lucide="panel-left-open"/);
  const applySidebar = appFunctionSource('applySidebarCollapsed');
  assert.match(applySidebar, /classList\.toggle\('sidebar-collapsed'/);
  assert.match(applySidebar, /sidebar\.inert = isCollapsed/);
  assert.match(applySidebar, /SIDEBAR_STORAGE_KEY/);
  assert.match(css, /\.console-app\.sidebar-collapsed \.sidebar\{[^}]*transform:translateX\(-100%\)/);
  assert.match(css, /\.console-app\.sidebar-collapsed \.shell\{margin-left:0\}/);
  assert.match(css, /\.console-app\.sidebar-collapsed \.console-topbar\{padding-left:64px\}/);
  assert.match(css, /\.console-app \.sidebar-toggle\{[^}]*background:#101d2e/);
  assert.match(css, /\.console-app\.sidebar-collapsed \.sidebar-toggle\{[^}]*background:var\(--ui-surface\)/);
  assert.match(css, /\.console-app\[data-theme="day"\] \.sidebar \{[^}]*background: #0f1b28 !important/);
  assert.match(css, /\.console-app\[data-theme="day"\]:not\(\.sidebar-collapsed\) \.sidebar-toggle:not\(:hover\)/);
  assert.doesNotMatch(css, /data-sakura-skin="slate"/);
  assert.match(css, /@media\(max-width:1100px\)\{[\s\S]*?\.sidebar-toggle\{display:none\}/);
});

test('destructive controls remain legible in both color modes', () => {
  assert.match(css, /\.console-app button\.danger:not\(:disabled\) \{[^}]*background: #ffe4e6 !important;[^}]*border-color: #d94a58 !important;[^}]*color: #9f1724 !important/);
  assert.match(css, /\.console-app\[data-theme="night"\] button\.danger:not\(:disabled\) \{[^}]*background: #3b171e !important;[^}]*border-color: #b84d5a !important;[^}]*color: #ffb8c1 !important/);
  assert.match(css, /button\.danger:not\(:disabled\) svg \{[^}]*color: currentColor !important;[^}]*stroke: currentColor !important/);
});

test('entity and pipeline cards persist long-press ordering with an explicit preview button', () => {
  const mergeCardOrder = appFunction('mergeCardOrder');
  const reordered = mergeCardOrder(
    [{ id: 'pipe-a' }, { id: 'pipe-hidden' }, { id: 'pipe-b' }, { id: 'pipe-c' }],
    ['pipe-c', 'pipe-a', 'pipe-b'],
  );
  assert.deepEqual(Array.from(reordered, item => item.id), ['pipe-c', 'pipe-hidden', 'pipe-a', 'pipe-b']);

  const binder = appFunctionSource('bindCardReordering');
  assert.match(app, /const CARD_REORDER_HOLD_MS = 260/);
  assert.match(binder, /closest\('\.card-reorder-handle'\)/);
  assert.match(binder, /\('\#consoleApp'\) \|\| document\.body/);
  assert.match(binder, /ghost = card\.cloneNode\(true\)/);
  assert.match(binder, /--card-reorder-scale/);
  assert.doesNotMatch(binder, /collection [!=]==? 'pipelines'/);
  assert.doesNotMatch(binder, /is-pipeline-reorder-source/);
  assert.match(binder, /elementFromPoint/);
  assert.match(binder, /persistCardOrder\(collection, reorderedIds\)/);
  assert.match(appFunctionSource('persistCardOrder'), /\/api\/\$\{collection\}\/order/);

  const rooms = appFunctionSource('renderRooms');
  const destinations = appFunctionSource('renderDestinations');
  const pipelines = appFunctionSource('renderPipelineCards');
  assert.match(rooms, /data-order-id="\$\{escapeHtml\(room\.id\)\}"/);
  assert.match(destinations, /data-order-id="\$\{escapeHtml\(d\.id\)\}"/);
  assert.match(pipelines, /data-order-id="\$\{escapeHtml\(p\.id\)\}"/);
  assert.match(pipelines, /<div class="pipeline-card-preview-trigger"/);
  assert.doesNotMatch(pipelines, /<button class="pipeline-card-preview-trigger"/);
  assert.match(pipelines, /class="pipeline-preview-open-button icon-button"[^>]+data-action="preview-pipeline"/);
  assert.match(rooms, /class="card-reorder-handle"/);
  assert.match(destinations, /class="card-reorder-handle"/);
  assert.match(pipelines, /class="card-reorder-handle"/);
  assert.match(css, /\.card-reorder-ghost \{/);
  assert.doesNotMatch(css, /\[data-order-id\] \{\s*cursor: grab/);
  assert.match(css, /\.console-app \.card-reorder-handle \{[^}]*cursor: grab !important/);
  assert.match(css, /\.card-reorder-ghost \{[^}]*transform: scale\(var\(--card-reorder-scale, 0\.52\)\) !important/);
  assert.doesNotMatch(css, /is-pipeline-reorder-source/);
  assert.match(css, /\.pipeline-card-preview-trigger \{\s*pointer-events: none/);
});

test('pipeline input descriptions resolve local media and custom scene names', () => {
  const { describePipelineInput } = appFunctions(['describePipelineInput'], {
    state: {
      rooms: [],
      sources: [],
      mediaAssets: [{ id: 'media-1', name: '开场视频.mp4' }],
      scenes: [{ id: 'scene-1', name: '主舞台场景' }],
    },
  });

  assert.equal(describePipelineInput({ input: { type: 'file', mediaId: 'media-1' } }), '本地视频：开场视频.mp4');
  assert.equal(describePipelineInput({ input: { type: 'scene', sceneId: 'scene-1' } }), '自定义场景：主舞台场景');
  assert.equal(describePipelineInput({ input: { type: 'file', mediaId: 'missing' } }), '本地视频：素材已不存在');
  assert.equal(describePipelineInput({ input: { type: 'scene', sceneId: 'missing' } }), '自定义场景：场景已不存在');
});

test('capture interfaces are exclusive across distribution tasks', () => {
  const context = appFunctions(['validatePipelineInput'], {
    state: {
      pipelines: [{
        id: 'pipe-a',
        name: '主采集任务',
        input: { type: 'capture', capture: { backend: 'v4l2', videoDevice: '/dev/video0' } },
      }],
    },
  });
  const fields = values => ({ get: name => values[name] ?? null });

  assert.match(
    context.validatePipelineInput(fields({ inputType: 'capture', captureBackend: 'v4l2', videoDevice: '/dev/video0' })),
    /主采集任务.*占用/,
  );
  assert.equal(
    context.validatePipelineInput(
      fields({ inputType: 'capture', captureBackend: 'v4l2', videoDevice: '/dev/video0' }),
      context.state,
      'pipe-a',
    ),
    '',
  );
  assert.match(appFunctionSource('renderCaptureDeviceSelect'), /option\.disabled = bound && Boolean\(conflict\)/);
  assert.match(appFunctionSource('renderPipelineInputReferences'), /option\.disabled = Boolean\(conflict\)/);
  assert.match(appFunctionSource('renderDecklinkDeviceOptions'), /dataset\.occupiedBy/);
  assert.match(appFunctionSource('updateCaptureConflictFeedback'), /请选择其他接口/);
});

test('dashboard network axis spans the full ten-minute history window', () => {
  const chart = appFunctionSource('drawDashboardNetworkChart');
  assert.match(app, /const DASHBOARD_NETWORK_WINDOW_MS = 10 \* 60_000/);
  assert.match(chart, /time = start \+ progress \* DASHBOARD_NETWORK_WINDOW_MS/);
  assert.doesNotMatch(chart, /time = start \+ i \* 60_000/);
});

test('dashboard process sorting has a clear selected state', () => {
  assert.match(css, /#view-dashboard \.process-sort-control button\[aria-pressed="true"\] \{[^}]*background: var\(--ui-signal\) !important;[^}]*color: #ffffff !important/);
  assert.match(css, /data-theme="night"\][^}]*#view-dashboard \.process-sort-control button\[aria-pressed="true"\] \{[^}]*background: #2388d8 !important/);
});

test('distribution cards expose a recognizable bidirectional switch control', () => {
  const renderer = appFunctionSource('renderPipelineCards');
  assert.match(renderer, /class="pipeline-switcher-button icon-button"/);
  assert.match(renderer, /data-lucide="arrow-right-left"/);
  assert.match(renderer, /打开画面切换台/);
  assert.doesNotMatch(renderer, /data-lucide="sliders-horizontal"/);
  assert.match(css, /\.pipeline-switcher-button\{[^}]*background:var\(--ui-signal-soft\)/);
});

test('local room navigation and encoding parameter help are accessible and contextual', () => {
  assert.match(html, /data-view="rooms"><i data-lucide="radio-receiver"[^>]*><\/i><span>本地直播间<\/span>/);
  assert.match(html, /id="parameterHelpPopover"[^>]+popover="auto"/);
  assert.match(html, /id="parameterHelpTitle"/);
  assert.match(html, /id="parameterHelpDescription"/);
  assert.match(html, /id="parameterHelpRecommendation"/);
  for (const key of [
    'videoEncoder', 'rateControl', 'bitrateKbps', 'maxBitrateKbps', 'bufferSizeKbps', 'crf',
    'profile', 'level', 'preset', 'tune', 'multipass', 'keyframeSec', 'bFrames',
    'referenceFrames', 'lookahead', 'adaptiveQuantization', 'aqStrength', 'sceneDetection',
    'pixelFormat', 'colorRange', 'repeatHeaders', 'customOptions',
  ]) {
    assert.match(html, new RegExp(`data-parameter-help="${key}"`), `${key} should expose help`);
    assert.match(app, new RegExp(`\\b${key}: \\{`), `${key} should define contextual help`);
  }
  assert.match(app, /const PARAMETER_HELP = Object\.freeze/);
  assert.match(appFunctionSource('openParameterHelp'), /showPopover\(\)/);
  assert.match(appFunctionSource('closeParameterHelp'), /hidePopover\(\)/);
  assert.match(appFunctionSource('initializeParameterHelp'), /aria-expanded/);
  assert.match(css, /\.console-app \.parameter-help-button\{/);
  assert.match(css, /\.console-app \.parameter-help-popover\{/);
});

test('local rooms and output targets use on-demand forms and control cards', () => {
  assert.match(html, /id="roomForm" hidden/);
  assert.match(html, /id="destinationForm" hidden/);
  for (const id of ['newRoomBtn', 'closeRoomFormBtn', 'roomBoardSummary', 'newDestinationBtn', 'closeDestinationFormBtn', 'destinationBoardSummary']) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  const roomRenderer = appFunctionSource('renderRooms');
  const destinationRenderer = appFunctionSource('renderDestinations');
  assert.match(roomRenderer, /entity-control-card input-channel-card/);
  assert.match(roomRenderer, /entity-copy-list/);
  assert.match(roomRenderer, /data-action="create-room"/);
  assert.match(destinationRenderer, /entity-control-card output-target-card/);
  assert.match(destinationRenderer, /entity-target-address/);
  assert.match(destinationRenderer, /data-action="create-destination"/);
  assert.match(css, /\.console-app \.entity-card-grid\{/);
  assert.match(css, /@media\(max-width:640px\)[\s\S]*\.console-app \.entity-card-actions\{/);
});

test('task card status buckets and compact bitrate labels are deterministic', () => {
  const context = appFunctions(['pipelineStatusBucket', 'pipelineStatusIsActive', 'compactBitrate']);
  assert.equal(context.pipelineStatusBucket('running'), 'running');
  assert.equal(context.pipelineStatusBucket('fallback'), 'error');
  assert.equal(context.pipelineStatusBucket('stopped'), 'stopped');
  assert.equal(context.pipelineStatusIsActive('draining'), true);
  assert.equal(context.pipelineStatusIsActive('error'), false);
  assert.equal(context.compactBitrate(9820), '9.82 Mbps');
  assert.equal(context.compactBitrate(800), '800 Kbps');
  assert.equal(context.compactBitrate(null), '--');
});

test('scene form exposes V4L2 and DeckLink backends', () => {
  const sceneForm = formMarkup('sceneForm');
  const task = formMarkup('pipelineForm');
  assert.match(task, /name="sceneId"/);
  assert.doesNotMatch(task, /name="(?:captureBackend|roomId|url|mediaId)"/);
  assert.doesNotMatch(html, /sceneStageMonitor/);
  assert.match(sceneForm, /id="previewSceneInputBtn"/);
  for (const type of ['room', 'capture', 'playlist', 'stream']) assert.ok(sceneForm.includes(`data-scene-source-type="${type}"`));
  assert.match(sceneForm, /name="captureBackend"/);
  assert.match(sceneForm, /value="v4l2"/);
  assert.match(sceneForm, /value="decklink"/);
  assert.match(sceneForm, /name="decklinkDevice"/);
  assert.match(sceneForm, /name="decklinkFormatCode"/);
  assert.match(sceneForm, /name="decklinkRawFormat"/);
  assert.match(sceneForm, /name="decklinkAudioChannels"/);
  assert.match(sceneForm, /id="decklinkStatus"[^>]+role="status"/);
});

test('scene tasks validate their referenced capture, room and media inputs', () => {
  const state = {
    scenes: [
      { id: 'cam', sourceType: 'capture', capture: { backend: 'decklink', device: 'Duo 1' } },
      { id: 'other', sourceType: 'capture', capture: { backend: 'decklink', device: 'DUO 1' } },
      { id: 'room', sourceType: 'room', roomId: 'disabled' },
      { id: 'video', sourceType: 'playlist', playlist: ['clip'] },
    ],
    rooms: [{ id: 'disabled', enabled: false }],
    mediaAssets: [{ id: 'clip' }],
    pipelines: [{ id: 'p', name: 'PGM', input: { type: 'scene', sceneId: 'cam' } }],
  };
  const ctx = appFunctions(['validatePipelineInput', 'sceneInput', 'pipelineInputValues', 'findScene',
    'normalizeEncodingInput', 'resolveEncodingMode'], { state });
  const validate = (sceneId, id) => ctx.validatePipelineInput({ inputType: 'scene', sceneId }, state, id);
  assert.match(validate('other'), /PGM/);
  assert.equal(validate('cam', 'p'), '');
  assert.match(validate('room'), /直播间/);
  assert.equal(validate('video'), '');
  for (const sceneId of ['cam', 'video']) {
    const input = ctx.normalizeEncodingInput({ type: 'scene', sceneId });
    assert.equal(ctx.resolveEncodingMode('auto', input, false), 'nvenc');
  }
});

test('legacy capture can be saved as a draft scene but cannot be opened twice', () => {
  const capture = { backend: 'v4l2', videoDevice: '/dev/video0' };
  const scene = { id: 'new', sourceType: 'capture', capture };
  const state = { scenes: [scene], pipelines: [{ id: 'old', name: 'PGM', input: { type: 'capture', capture } }] };
  const ctx = appFunctions(['sceneInputError', 'sceneInput', 'pipelineInputValues', 'validatePipelineInput'],
    { state, sceneOwnerId: () => '' });
  assert.equal(ctx.sceneInputError(scene), '');
  assert.match(ctx.sceneInputError(scene, { preview: true }), /PGM/);
  const fields = { inputType: 'scene', sceneId: 'new' };
  assert.equal(ctx.validatePipelineInput(fields, state, 'old'), '');
  assert.match(ctx.validatePipelineInput(fields, state, 'second'), /占用/);
});

test('capture payload serializes DeckLink and preserves the V4L2 default', () => {
  const capturePayloadFromValues = appFunction('capturePayloadFromValues');
  const values = input => ({ get: name => Object.hasOwn(input, name) ? input[name] : null });

  assert.deepEqual(capturePayloadFromValues(values({
    captureBackend: 'decklink',
    decklinkDevice: 'DeckLink Duo 2 (1)',
    decklinkFormatCode: 'Hp59',
    decklinkRawFormat: 'uyvy422',
    decklinkAudioChannels: '8',
  })), {
    backend: 'decklink',
    device: 'DeckLink Duo 2 (1)',
    formatCode: 'Hp59',
    rawFormat: 'uyvy422',
    audioChannels: 8,
  });

  assert.deepEqual(capturePayloadFromValues(values({
    videoDevice: '/dev/video2',
    audioDevice: 'hw:1,0',
    captureResolution: '1280x720',
    captureFps: '50',
  })), {
    backend: 'v4l2',
    videoDevice: '/dev/video2',
    audioDevice: 'hw:1,0',
    resolution: '1280x720',
    fps: '50',
  });
});

test('capture edit values round-trip both backends', () => {
  const pipelineInputValues = appFunction('pipelineInputValues');
  assert.deepEqual(pipelineInputValues({ input: { type: 'capture', capture: {
    backend: 'decklink', device: 'DeckLink Mini Recorder 4K', formatCode: 'auto', rawFormat: 'bgra', audioChannels: 16,
  } } }), {
    inputType: 'capture',
    captureBackend: 'decklink',
    decklinkDevice: 'DeckLink Mini Recorder 4K',
    decklinkFormatCode: 'auto',
    decklinkRawFormat: 'bgra',
    decklinkAudioChannels: 16,
  });
  assert.equal(pipelineInputValues({ input: { type: 'capture', capture: { videoDevice: '/dev/video0' } } }).captureBackend, 'v4l2');
});

test('DeckLink field visibility and discovery use the system device select', () => {
  assert.match(appFunctionSource('updateCaptureBackendFields'), /dataset\.captureBackend/);
  assert.match(appFunctionSource('loadCaptureDevices'), /\/api\/devices/);
  assert.match(appFunctionSource('loadDecklinkFormats'), /decklinkDevice=/);
  assert.match(html, /<input[^>]+name="decklinkDevice" list="decklinkDeviceOptions"/);
  assert.match(appFunctionSource('renderDecklinkDeviceOptions'), /occupiedBy/);
  assert.match(appFunctionSource('enhanceDecklinkDeviceCombo'), /aria-disabled/);
  assert.match(css, /\[hidden\]\s*\{[^}]*display:none!important/);
});

test('monitor metrics normalize invalid values to finite bounded numbers', () => {
  const finiteMetric = appFunction('finiteMetric');

  assert.equal(finiteMetric(null), 0);
  assert.equal(finiteMetric('not-a-number'), 0);
  assert.equal(finiteMetric(Number.NaN), 0);
  assert.equal(finiteMetric(-12), 0);
  assert.equal(finiteMetric(150, { max: 100 }), 100);
  assert.equal(finiteMetric('42.5', { max: 100 }), 42.5);
  assert.match(app, /formatActualBitrate\(o\)/);
  assert.match(app, /formatEstimatedNetworkDropCount\(o\)/);
  assert.match(app, /formatEstimatedNetworkDropRate\(o\)/);
  assert.match(app, /finiteMetric\(o\.transportShortfallPercent/);
  assert.match(app, /formatActualBitrate\(output\)/);
  assert.match(app, /formatEstimatedNetworkDropCount\(output\)/);
  assert.match(app, /formatEstimatedNetworkDropRate\(output\)/);
  assert.match(app, /finiteMetric\(output\.transportShortfallPercent/);
});

test('actual transport and estimated network loss format explicit availability states', () => {
  const context = appFunctions([
    'finiteMetric',
    'formatActualBitrate',
    'formatEstimatedNetworkDropCount',
    'formatEstimatedNetworkDropRate',
  ]);

  assert.equal(context.formatActualBitrate({ actualBitrateAvailable: true, bitrateKbps: 8123.4 }), '8123 Kbps');
  assert.equal(context.formatActualBitrate({ actualBitrateStatus: 'sampling' }), '采样中');
  assert.equal(context.formatActualBitrate({ actualBitrateStatus: 'unavailable' }), '不可用');
  assert.equal(context.formatEstimatedNetworkDropCount({ networkDropAvailable: false, totalDroppedFrames: 0 }), '不可用');
  assert.equal(context.formatEstimatedNetworkDropCount({ networkDropAvailable: true, totalDroppedFrames: 12 }), '12');
  assert.equal(context.formatEstimatedNetworkDropRate({ networkDropAvailable: true, totalDropRatePercent: 1.234 }), '1.23%');
});

test('renderer actions use escaped data attributes and delegated listeners', () => {
  assert.doesNotMatch(app, /onclick\s*=/);
  for (const action of [
    'copy-text', 'remove-selected-destination', 'edit-room', 'toggle-room', 'delete-item',
    'edit-pipeline', 'start-pipeline', 'stop-pipeline', 'preview-pipeline', 'duplicate-pipeline',
    'create-pipeline', 'edit-destination', 'toggle-destination',
  ]) {
    assert.match(app, new RegExp(`data-action="${action}"`));
  }
  for (const renderer of ['renderSelectedDestinations', 'renderRooms', 'renderPipelineCards', 'renderDestinations']) {
    assert.match(app, new RegExp(`${renderer}[\\s\\S]*?bindRendererActions\\(`));
  }
  assert.match(app, /data-id="\$\{escapeHtml\(/);
  assert.match(app, /data-value="\$\{escapeHtml\(/);
  assert.match(app, /data-collection="(?:rooms|pipelines|destinations)"/);

  const escapeHtml = appFunction('escapeHtml');
  const hostile = 'quote" data-action="evil & <';
  const markup = `data-action="edit-room" data-id="${escapeHtml(hostile)}"`;
  assert.match(markup, /^data-action="edit-room" data-id="quote&quot; data-action=&quot;evil &amp; &lt;"$/);
  assert.doesNotMatch(markup, /onclick\s*=/);
});

test('duplicate top navigation is removed and mobile sidebar stays within the viewport', () => {
  assert.doesNotMatch(html, /<header class="topbar">/);
  assert.doesNotMatch(html, /class="tabs"|class="tab(?:\s|")/);
  assert.doesNotMatch(html, /id="reloadBtn"|user-pill/);
  assert.doesNotMatch(css, /\.topbar\{|\.tabs\{|\.tab\{/);
  assert.doesNotMatch(app, /reloadBtn|\.tab/);
  assert.match(css, /@media\(max-width:1100px\)[\s\S]*?\.sidebar\{[^}]*width:auto/);
  assert.match(css, /@media\(max-width:640px\)[\s\S]*?\.nav\{[^}]*grid-template-columns/);
});

test('monitor chart draws bitrate and fps axes with time labels', () => {
  assert.match(app, /formatTimeLabel/);
  assert.match(app, /chartTimeWindow/);
  assert.match(app, /niceBitrateScale/);
  assert.match(app, /niceFpsScale/);
  assert.match(app, /drawBitrateAxisLabels/);
  assert.match(app, /drawFpsAxisLabels/);
  assert.match(app, /drawXAxisLabels/);
  assert.match(app, /pointBitrate/);
  assert.match(app, /pointFps/);
  assert.match(app, /Kbps/);
  assert.match(app, /FPS/);
  assert.match(app, /#2388ff/);
  assert.match(app, /#19a974/);
});

test('monitor view renders per-output charts with a custom time range', () => {
  assert.match(html, /id="monitorRangePreset"/);
  assert.match(html, /id="monitorCustomMinutes"/);
  assert.match(html, /id="applyMonitorRangeBtn"/);
  assert.match(app, /let monitorRangeSec/);
  assert.match(app, /function monitorQuery/);
  assert.match(app, /function drawOutputBitrateChart/);
  assert.match(app, /monitor\.range/);
  assert.match(app, /timeWindow/);
  assert.match(app, /data-output-chart/);
  assert.match(app, /o\.history/);
  assert.doesNotMatch(app, /monitorHistory\.push/);
  assert.match(html, /<option value="86400">24 小时<\/option>/);
  assert.match(html, /<option value="259200">3 天<\/option>/);
  assert.doesNotMatch(html, /服务重启后当前会话历史会重新累计/);
});

test('output monitoring navigation and headings use consistent terminology', () => {
  assert.match(html, /<nav[^>]+id="nav"[\s\S]*?<button data-view="monitor">[\s\S]*?<span>输出监测<\/span><\/button>/);
  assert.match(html, /<button data-view="monitor" class="jump">打开输出监测<\/button>/);
  assert.match(html, /id="view-monitor"[\s\S]*?<h1>输出监测<\/h1>/);
  assert.match(html, /id="monitorDetailTitle">输出监测详情<\/h2>/);
  assert.match(app, /输出监测详情：\$\{outputName\}/);
});

test('push status description explains current and cumulative metric semantics', () => {
  const monitorView = html.match(/<section class="view" id="view-monitor">[\s\S]*?<div class="panel monitor-toolbar">/);
  assert.ok(monitorView, 'push status view should exist');
  assert.match(monitorView[0], /TCP.*确认|确认.*TCP/);
  assert.match(monitorView[0], /实际输出码率/);
  assert.match(monitorView[0], /本次推流开始以来/);
  assert.match(monitorView[0], /估算网络丢帧数/);
  assert.match(monitorView[0], /估算网络丢帧率/);
  assert.doesNotMatch(monitorView[0], /视频卡顿/);
  assert.doesNotMatch(monitorView[0], /30 秒|30秒|最近窗口/);
});

test('monitor cards and details prefer cumulative network-loss metrics', () => {
  assert.match(app, /formatEstimatedNetworkDropCount\(o\)/);
  assert.match(app, /formatEstimatedNetworkDropRate\(o\)/);
  assert.match(app, /formatEstimatedNetworkDropCount\(output\)/);
  assert.match(app, /formatEstimatedNetworkDropRate\(output\)/);
  assert.doesNotMatch(app, /recentDroppedFrames \?\?/);
  assert.doesNotMatch(app, /recentDropRatePercent \?\?/);
  assert.match(app, /<span>估算网络丢帧数<\/span>/);
  assert.match(app, /<span>估算网络丢帧率<\/span>/);
  assert.match(app, /\['估算网络丢帧数', dropCountText\]/);
  assert.match(app, /\['估算网络丢帧率', dropRateText\]/);
  assert.match(app, /<span>运行时长<\/span>/);
});

test('monitor view contains an accessible per-output detail dialog and exact time controls', () => {
  assert.match(html, /<dialog[^>]+id="monitorDetailDialog"/);
  assert.match(html, /aria-labelledby="monitorDetailTitle"/);
  assert.match(html, /id="monitorDetailRangePreset"/);
  assert.match(html, /id="monitorDetailFrom"[^>]+type="datetime-local"/);
  assert.match(html, /id="monitorDetailTo"[^>]+type="datetime-local"/);
  assert.match(html, /id="queryMonitorDetailBtn"/);
  assert.match(html, /id="monitorDetailLiveBtn"/);
  assert.match(app, /data-monitor-detail/);
  assert.match(app, /function openMonitorDetail/);
});

test('monitor detail queries one output with rolling or exact time parameters', () => {
  assert.match(app, /let monitorDetailState/);
  assert.match(app, /function monitorDetailQuery/);
  assert.match(app, /outputId/);
  assert.match(app, /params\.set\('from'/);
  assert.match(app, /params\.set\('to'/);
  assert.match(app, /function applyMonitorDetailPeriod/);
  assert.match(app, /结束时间不能早于开始时间/);
  assert.match(app, /function returnMonitorDetailToLive/);
});

test('monitor range preset change triggers an immediate reload', () => {
  assert.match(app, /function handleMonitorRangePresetChange\(\{ load = true \} = \{\}\)[\s\S]{0,260}if \(load && preset !== 'custom'\) applyMonitorRange\(\)/);
  assert.match(app, /handleMonitorRangePresetChange\(\{ load: false \}\)/);
  assert.match(app, /monitorRangePreset'\)\.addEventListener\('change', handleMonitorRangePresetChange\)/);
});

test('dangerous room operations retain a confirmation before API calls', () => {
  assert.match(appFunctionSource('toggleRoom'), /confirmDangerousAction/);
});

test('pipeline destinations use explicit picker and selected output list', () => {
  const pipelineForm = formMarkup('pipelineForm');
  assert.doesNotMatch(pipelineForm, /<select[^>]+id="pipelineDestinations"[^>]+multiple/);
  assert.match(pipelineForm, /id="destinationPicker"/);
  assert.match(pipelineForm, /id="addDestinationBtn"/);
  assert.match(pipelineForm, /id="selectedDestinationList"/);

  assert.match(app, /let selectedDestinationIds = \[\]/);
  assert.match(app, /function renderDestinationPicker/);
  assert.match(app, /function renderSelectedDestinations/);
  assert.match(app, /function addSelectedDestination/);
  assert.match(app, /function removeSelectedDestination/);
  assert.match(app, /function setSelectedDestinationIds/);
  assert.match(app, /destinationIds: selectedDestinationIds/);
});

test('output target management lives on a dedicated signal-routing page', () => {
  assert.ok(html.indexOf('data-view="distribution"') < html.indexOf('data-view="rooms"'));
  assert.ok(html.indexOf('data-view="rooms"') < html.indexOf('data-view="destinations"'));

  const destinationsView = html.match(/<section class="view" id="view-destinations">[\s\S]*?<\/section>/);
  assert.ok(destinationsView, 'destination view should exist');
  assert.match(destinationsView[0], /id="destinationForm"/);
  assert.match(destinationsView[0], /id="destinationCards"/);

  const distributionView = html.match(/<section class="view" id="view-distribution">[\s\S]*?<\/section>/);
  assert.ok(distributionView, 'distribution view should exist');
  assert.doesNotMatch(distributionView[0], /id="destinationForm"/);
  assert.doesNotMatch(distributionView[0], /id="destinationCards"/);
  assert.match(distributionView[0], /id="destinationPicker"/);
  assert.match(distributionView[0], /id="selectedDestinationList"/);
});

test('push platform cards expose edit actions and the destination form has edit state', () => {
  assert.match(html, /id="cancelDestinationEditBtn"/);
  assert.match(app, /let editingDestinationId/);
  assert.match(app, /function editDestination/);
  assert.match(app, /function resetDestinationForm/);
  assert.match(app, /data-action="edit-destination"/);
  assert.match(app, /editingDestinationId \? `\/api\/destinations\/\$\{editingDestinationId\}` : '\/api\/destinations'/);
  assert.match(app, /method: editingDestinationId \? 'PUT' : 'POST'/);
  assert.match(app, /destinationPayloadFromForm\(event\.target, existingDestination\)/);
  assert.match(app, /existingDestination \? existingDestination\.enabled !== false : true/);
});

test('monitor polling does not rerender the distribution form destination picker', () => {
  assert.match(app, /function renderPipelineCards/);
  assert.match(app, /function renderPipelineFormOptions/);
  assert.match(app, /setInterval\([\s\S]*renderPipelineCards\(\)/);
  assert.doesNotMatch(app, /setInterval\([\s\S]*renderPipelines\(\)/);
});

test('live monitor merge preserves history by output id and rolling bound', () => {
  const merge = appFunction('mergeLiveMonitorSnapshot');
  const previous = {
    outputs: [
      { id: 'out-a', history: [{ time: 1000, bitrateKbps: 15000, fps: 60 }] },
      { id: 'out-b', history: [{ time: 1000, bitrateKbps: 7000, fps: 60 }] },
    ],
    range: { rangeSec: 2, from: 1000, to: 3000 },
  };
  const live = {
    outputs: [
      { id: 'out-a', bitrateKbps: 15100, actualBitrateAvailable: true, actualBitrateStatus: 'available', fps: 60 },
      { id: 'out-b', bitrateKbps: 6900, actualBitrateAvailable: true, actualBitrateStatus: 'available', fps: 60 },
    ],
    range: { now: 3000, rangeSec: 0 },
  };

  const merged = merge(previous, live, 2);

  assert.deepEqual(merged.outputs[0].history.map(point => point.bitrateKbps), [15000, 15100]);
  assert.deepEqual(merged.outputs[1].history.map(point => point.bitrateKbps), [7000, 6900]);
  assert.equal(merged.outputs[0].history.some(point => point.bitrateKbps === 6900), false);
  assert.equal(merged.outputs[1].history.some(point => point.bitrateKbps === 15100), false);
});

test('live monitor merge preserves unavailable actual bitrate as a chart gap', () => {
  const merge = appFunction('mergeLiveMonitorSnapshot');
  const merged = merge({
    outputs: [{
      id: 'out-a',
      history: [{ time: 1000, bitrateKbps: 15000, actualBitrateAvailable: true, actualBitrateStatus: 'available', fps: 60 }],
    }],
    range: { rangeSec: 2, from: 1000, to: 3000 },
  }, {
    outputs: [{ id: 'out-a', bitrateKbps: null, actualBitrateAvailable: false, actualBitrateStatus: 'sampling', fps: 60 }],
    range: { now: 3000, rangeSec: 0 },
  }, 2);

  assert.deepEqual(merged.outputs[0].history.map(point => point.bitrateKbps), [15000, null]);
  assert.equal(merged.outputs[0].history.at(-1).actualBitrateAvailable, false);
  assert.equal(merged.outputs[0].history.at(-1).actualBitrateStatus, 'sampling');
});

test('monitor chart breaks actual bitrate lines across unavailable samples', () => {
  const drawChartSeries = appFunction('drawChartSeries');
  const calls = [];
  const ctx = {
    beginPath() { calls.push('beginPath'); },
    moveTo() { calls.push('moveTo'); },
    lineTo() { calls.push('lineTo'); },
    stroke() { calls.push('stroke'); },
  };
  drawChartSeries(
    ctx,
    [{ time: 0, value: 100 }, { time: 1000, value: null }, { time: 2000, value: 200 }],
    { left: 0, top: 0, width: 200, height: 100 },
    { start: 0, end: 2000 },
    { max: 200 },
    point => point.value,
    '#2388ff',
  );

  assert.equal(calls.filter(call => call === 'moveTo').length, 2);
  assert.equal(calls.filter(call => call === 'lineTo').length, 0);
});

test('monitor polling uses one current-only request and skips exact detail', () => {
  const timerStart = app.indexOf('setInterval(async () =>');
  const timerEnd = app.indexOf('}, 2000);', timerStart);
  const timer = app.slice(timerStart, timerEnd);

  assert.match(app, /let monitorPollPending = false/);
  assert.match(timer, /if \(monitorPollPending\) return/);
  assert.match(timer, /\/api\/monitor\?history=none/);
  assert.match(timer, /finally\s*\{[\s\S]*monitorPollPending = false/);
  assert.match(timer, /monitorDetailState\.mode !== 'exact'/);
  assert.doesNotMatch(timer, /loadMonitorDetail\(\{ silent: true \}\)/);
});

test('monitor initialization avoids duplicate history-bearing state loads', () => {
  assert.match(app, /async function loadState\(\)[\s\S]{0,180}\/api\/state\?history=none/);
  assert.match(app, /handleMonitorRangePresetChange\(\{ load: false \}\)/);
  assert.match(app, /async function loadMonitorHistory\(\)[\s\S]{0,260}monitorQuery\(mode\)/);
  assert.match(app, /params\.set\('history', historyMode\)/);
});

test('monitor fps display prefers current fps before legacy measured fps', () => {
  const displayFpsValue = appFunction('displayFpsValue');

  assert.equal(displayFpsValue({ fps: 60, recentMeasuredFps: 8000 }, 59.94), '59.94');
  assert.equal(displayFpsValue({ fps: 50, recentMeasuredFps: 12 }, 50), '50.0');
  assert.equal(displayFpsValue({ fps: 0, recentMeasuredFps: 8000 }, 59.94), '0');
  assert.equal(displayFpsValue({ recentMeasuredFps: 29.97 }, 0), '30.0');
  assert.equal(displayFpsValue({ fps: 60, effectiveFps: 54 }, 60), '54.0');
  assert.equal(displayFpsValue({ fps: 60, effectiveFps: 30 }, 60), '30.0');
  assert.equal(displayFpsValue({ fps: 60, effectiveFps: 0 }, 60), '60.0');
});

test('monitor chart points prefer fps before legacy measured fps', () => {
  const pointFps = appFunction('pointFps');

  assert.equal(pointFps({ fps: 59.94, measuredFps: 8000 }), 59.94);
  assert.equal(pointFps({ fps: 0, measuredFps: 8000 }), 0);
  assert.equal(pointFps({ measuredFps: 29.97 }), 29.97);
});

test('monitor cards and details display current fps without appending target fps', () => {
  assert.equal(app.includes('${displayFpsValue(o, targetFps)} / ${formatFpsValue(targetFps)}'), false);
  assert.equal(app.includes('${displayFpsValue(output, targetFps)} / ${formatFpsValue(targetFps)}'), false);
  assert.doesNotMatch(app, /FPS（当前\/目标）/);
});

test('monitor hides standalone UDP warnings while retaining network-loss UI', () => {
  assert.match(app, /实际输出码率/);
  assert.match(app, /实际输出码率 Kbps/);
  assert.match(app, /<span>FPS<\/span>/);
  assert.match(app, /\['FPS', fpsText\]/);
  assert.doesNotMatch(app, /推流码率|实际码率|送达 FPS/);
  assert.doesNotMatch(app, /UDP 缓冲溢出/);
  assert.match(app, /实际发送低于固定码率/);
  assert.match(app, /带宽不足或传输丢包/);
  assert.match(app, /估算网络丢帧数/);
  assert.match(app, /估算网络丢帧率/);
  assert.match(app, /编码性能不足/);
  assert.match(app, /encoderSpeed > 0 && encoderSpeed < 0\.98/);
  assert.match(css, /\.warning\s*\{[^}]*color:var\(--warn\)/);
  assert.match(css, /\.monitor-detail-metrics\s*\{[^}]*repeat\(auto-fit,minmax\(130px,1fr\)\)/);
});

test('monitor contains no video-stall product metric or warning', () => {
  const combined = `${html}\n${app}`;
  assert.doesNotMatch(combined, /视频卡顿/);
  for (const removed of [
    'videoStallDelta',
    'videoStallFrames',
    'videoStallRatePercent',
    'recentVideoStallFrames',
    'recentVideoStallRatePercent',
  ]) {
    assert.equal(app.includes(removed), false, `app still contains ${removed}`);
  }
  assert.match(app, /估算网络丢帧数/);
  assert.match(app, /估算网络丢帧率/);
  assert.match(app, /重置.*网络丢帧/);
  assert.match(app, /encoderSpeed > 0 && encoderSpeed < 0\.98/);
});

test('distribution form exposes ordered multi-watermark and slideshow controls', () => {
  const pipelineForm = formMarkup('pipelineForm');
  assert.match(pipelineForm, /id="watermarkFile"[^>]+type="file"[^>]+multiple/);
  assert.match(pipelineForm, /id="uploadWatermarkBtn"/);
  assert.match(pipelineForm, /id="watermarkList"/);
  assert.match(pipelineForm, /id="slideshowFile"[^>]+type="file"[^>]+multiple/);
  assert.match(pipelineForm, /id="uploadSlideshowBtn"/);
  assert.match(pipelineForm, /id="slideshowList"/);
  assert.match(pipelineForm, /id="slideshowIntervalMs"[^>]+value="2000"/);
  assert.doesNotMatch(pipelineForm, /slideshowTransitionMs/);
  assert.match(pipelineForm, /透明图片按顺序循环切换/);
  assert.match(app, /let pipelineWatermarks = \[\]/);
  assert.match(app, /let pipelineSlideshow = \{/);
  assert.match(app, /function uploadOverlayFiles/);
  assert.match(app, /watermarks: pipelineWatermarks/);
  assert.match(app, /slideshow: \{/);
  assert.match(app, /\/api\/watermarks/);
  assert.match(app, /data-overlay-kind="\$\{escapeHtml\(/);
  assert.match(app, /data-overlay-action="(?:up|down|remove)"/);
  assert.match(app, /bindOverlayActions/);
  assert.match(css, /\.overlay-list/);
  assert.match(pipelineForm, /全画面/);
  assert.match(pipelineForm, /幻灯片放映/);
  assert.doesNotMatch(app, /let pipelineWatermark = null/);
});

test('brand image is used for the sidebar mark and favicon', () => {
  const logoPath = path.join(root, 'app', 'assets', 'streamhub-logo.png');
  assert.equal(fs.existsSync(logoPath), true);
  const signature = fs.readFileSync(logoPath).subarray(0, 8);
  assert.deepEqual([...signature], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.match(html, /<link rel="icon" type="image\/png" href="\/assets\/streamhub-logo\.png">/);
  assert.match(html, /class="brand-mark"[^>]+src="\/assets\/streamhub-logo\.png"/);
  assert.match(html, /alt="StreamHub"/);
  assert.match(server, /'\.png': 'image\/png'/);
});

test('static application assets disable caching and version the main script', () => {
  const staticHandler = server.slice(server.indexOf('function serveStatic'), server.indexOf('function collectionFor'));
  assert.match(staticHandler, /'cache-control': 'no-store'/);
  assert.match(html, /<script src="\/app\.js\?v=[a-z0-9.-]+"><\/script>/i);
});

test('bitrate shortfall warning begins at thirty percent in overview and detail', () => {
  assert.match(app, /const BITRATE_SHORTFALL_WARNING_PERCENT = 30/);
  assert.match(app, /function bitrateWarningThresholdPercent\(\)/);
  assert.equal((app.match(/transportShortfallPercent >= bitrateWarningThresholdPercent\(\)/g) || []).length, 2);
  assert.match(html, /id="alertPreferencesForm"/);
  assert.match(server, /url\.pathname === '\/api\/system-settings'/);
});

test('monitor detail exposes a server-persisted dropped-frame reset action', () => {
  assert.match(html, /id="resetMonitorDropsBtn"/);
  assert.match(html, /id="monitorDropResetInfo"/);
  assert.match(app, /async function resetMonitorDrops/);
  assert.match(app, /\/api\/monitor\/outputs\/\$\{encodeURIComponent\(monitorDetailState\.outputId\)\}\/reset-drops/);
  assert.match(app, /resetMonitorDropsBtn'\)\.addEventListener\('click', resetMonitorDrops\)/);
  assert.match(app, /dropDisplayResetAt/);
  assert.match(app, /网络丢帧展示统计/);
  assert.match(app, /原始监控历史不会删除/);
});

test('disabled outputs have a dedicated monitor state label', () => {
  assert.match(app, /status === 'disabled'/);
});

test('pipeline save and start guard against missing or disabled output targets', () => {
  const submitStart = app.indexOf("$('#pipelineForm').addEventListener('submit'");
  const submitEnd = app.indexOf("$('#destinationForm').addEventListener('submit'", submitStart);
  const submitHandler = app.slice(submitStart, submitEnd);
  assert.match(submitHandler, /pipelineEnabledDestinations\(\{ destinationIds: selectedDestinationIds \}\)/);
  assert.ok(submitHandler.indexOf('pipelineEnabledDestinations') < submitHandler.indexOf('await api('));
  assert.match(submitHandler, /请至少添加一个已启用的推流平台/);

  const startHandler = appFunctionSource('startPipeline');
  assert.match(startHandler, /pipelineEnabledDestinations\(pipeline\)/);
  assert.ok(startHandler.indexOf('pipelineEnabledDestinations') < startHandler.indexOf('await api('));
  assert.match(startHandler, /这个分发任务没有启用的输出目标/);
});

test('distribution input controls provide an accessible preview dialog', () => {
  const pipelineForm = formMarkup('pipelineForm');
  assert.match(pipelineForm, /id="previewInputBtn"[^>]+type="button"/);
  assert.ok(pipelineForm.indexOf('id="previewInputBtn"') < pipelineForm.indexOf('class="destination-picker-box"'));
  assert.match(html, /<dialog[^>]+id="inputPreviewDialog"[^>]+aria-labelledby="inputPreviewTitle"/);
  assert.match(html, /id="inputPreviewImage"/);
  assert.match(html, /id="inputPreviewStatus"[^>]+role="status"/);
  assert.match(html, /id="inputPreviewVideo"[^>]+controls[^>]+playsinline/);
  assert.match(html, /id="inputPreviewAudioBtn"[^>]+aria-pressed="false"/);
  assert.match(html, /id="inputPreviewAudioStatus"[^>]+role="status"/);
  assert.match(html, /id="retryInputPreviewBtn"/);
  assert.match(css, /\.input-preview-frame\{[^}]*aspect-ratio:16\/9/);
});

test('input preview reuses the live form payload and releases its stream on close', () => {
  assert.match(app, /let inputPreviewState = \{/);
  assert.match(app, /watchdogTimer: null/);
  assert.match(app, /recoveryAttempts: 0/);
  const buildPreviewRequest = appFunctionSource('buildPreviewRequest');
  assert.match(buildPreviewRequest, /return buildPipelineInput\(form\)/);
  assert.match(appFunctionSource('buildPipelineInput'), /type: 'scene', sceneId: form.elements.sceneId.value/);
  assert.match(appFunctionSource('previewSceneInput'), /openInputPreview\(\{ scene, index/);
  assert.match(app, /async function openInputPreview\(/);
  assert.match(app, /await api\('\/api\/previews', \{[\s\S]*method: 'POST'/);
  assert.match(app, /\/api\/previews\/\$\{encodeURIComponent\(preview\.id\)\}\/stream/);
  assert.match(app, /async function pollInputPreview\(/);
  assert.match(app, /async function releaseInputPreview\(/);
  assert.match(app, /\/api\/previews\/\$\{encodeURIComponent\(id\)\}\/stop/);
  assert.match(app, /inputPreviewDialog'\)\.addEventListener\('close'/);
  assert.match(app, /window\.addEventListener\('pagehide'/);
  assert.match(appFunctionSource('openInputPreview'), /format: 'mp4', audio: true/);
  assert.match(appFunctionSource('openPipelinePreview'), /format: 'mp4', audio: true/);
  assert.match(appFunctionSource('startPipelineCardMonitor'), /format: 'mjpeg', monitor: true/);
  assert.doesNotMatch(appFunctionSource('startPipelineCardMonitor'), /audio: true/);
  assert.match(appFunctionSource('playInputPreviewWithAudio'), /video\.muted = true/);
  assert.match(appFunctionSource('renderInputPreview'), /该输入源没有音轨/);
  assert.match(appFunctionSource('armInputPreviewVideoWatchdog'), /setTimeout\([\s\S]*12_000/);
  assert.match(appFunctionSource('recoverInputPreview'), /await releaseInputPreview\(\)/);
  assert.match(appFunctionSource('recoverInputPreview'), /openPipelinePreview\(pipelineId\)/);
  assert.match(app, /addEventListener\('loadeddata', clearInputPreviewVideoWatchdog\)/);
});

test('a paused live preview keeps its session and only a real stall triggers recovery', () => {
  let now = 0;
  let tick;
  let retries = 0;
  const video = { currentTime: 2, paused: true, buffered: { length: 0 } };
  const { monitorLiveProgress } = appFunctions(['monitorLiveProgress'], {
    inputPreviewState: { id: 'on-air' }, document: { hidden: false }, $: () => ({ open: true }),
    performance: { now: () => now }, clearInterval() {}, setInterval(fn) { tick = fn; },
    recoverInputPreview() { retries++; },
  });
  monitorLiveProgress(video, 'on-air');
  now = 6000;
  tick();
  assert.equal(retries, 0);
  video.paused = false;
  now = 6500;
  video.currentTime += 0.5;
  tick();
  now += 2000;
  tick();
  assert.equal(retries, 0);
  now += 3500;
  tick();
  assert.equal(retries, 1);
});

test('recovery retries a replacement that never plays, then offers manual retry', async () => {
  const inputPreviewState = { id: 'old', pipelineId: 'task', recoveryAttempts: 0 };
  const waiting = Promise.withResolvers();
  const video = { currentTime: 1, muted: true };
  let last;
  const { recoverInputPreview } = appFunctions(['recoverInputPreview'], {
    inputPreviewState, inputPreviewAudioMeterState: {},
    $: selector => selector === '#inputPreviewVideo' ? video : { open: true },
    clearInputPreviewVideoWatchdog() {}, clearInputPreviewPoll() {}, stopInputPreviewAudioMeter() {},
    renderInputPreview(preview) { last = preview; },
    async releaseInputPreview() { inputPreviewState.id = inputPreviewState.pipelineId = ''; },
    openPipelinePreview(id) {
      inputPreviewState.pipelineId = id;
      inputPreviewState.id = 'retry-' + inputPreviewState.recoveryAttempts;
      video.currentTime = 0;
      video.muted = false;
      return waiting.promise;
    },
  });
  const first = recoverInputPreview();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(inputPreviewState.id, 'retry-1');
  const second = recoverInputPreview();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(inputPreviewState.id, 'retry-2');
  assert.equal(inputPreviewState.restoreMuted, true);
  await recoverInputPreview();
  assert.equal(last.state, 'failed');
  assert.equal(inputPreviewState.pipelineId, 'task');
  assert.equal(inputPreviewState.id, '');
  waiting.resolve();
  await Promise.all([first, second]);
});

test('form input preview releases the edited task card monitor before opening capture hardware', () => {
  const source = appFunctionSource('openInputPreview');
  assert.match(source, /const cardMonitorPipelineId = draft \? draft.owner : editingPipelineId \|\| ''/);
  assert.match(source, /await releasePipelineCardMonitor\(cardMonitorPipelineId\)/);
  assert.ok(
    source.indexOf('await releasePipelineCardMonitor(cardMonitorPipelineId)')
      < source.indexOf("await api('/api/previews?format=mp4'"),
    'card monitor must release DeckLink before the full preview starts',
  );
  assert.match(app, /inputPreviewDialog'\)\.addEventListener\('close',[\s\S]*releaseInputPreview\(\)\.finally\(pumpPipelineCardMonitors\)/);
});

test('studio switcher releases the task card monitor and restores it after closing', () => {
  const source = appFunctionSource('openStudioSwitcher');
  assert.match(source, /await releasePipelineCardMonitor\(pipelineId\)/);
  assert.ok(
    source.indexOf('await releasePipelineCardMonitor(pipelineId)')
      < source.indexOf('startProgramMonitor()'),
    'card monitor must release the relay preview port before the Program preview starts',
  );
  const pump = appFunctionSource('pumpPipelineCardMonitors');
  assert.match(pump, /studioSwitcherDialog'\)\?\.open/);
  assert.match(pump, /inputPreviewDialog'\)\?\.open/);
  assert.match(appFunctionSource('releasePipelineCardMonitor'), /while \(session\.starting/);
  assert.match(app, /studioSwitcherDialog'\)\.addEventListener\('close',[\s\S]*releaseStudioSwitcher\(\)\.finally\(pumpPipelineCardMonitors\)/);
});

test('fallback pipelines show a Chinese active status and remain non-editable', () => {
  const context = appFunctions(['pipelineRuntimeStatus', 'pipelineStatusLabel'], {
    state: { monitor: { activePipelines: [{ pipelineId: 'pipe-a', status: 'fallback' }] } },
  });
  assert.equal(context.pipelineRuntimeStatus({ id: 'pipe-a', status: 'running' }), 'fallback');
  assert.equal(context.pipelineStatusLabel('fallback'), '黑屏回退中');
  assert.ok((app.match(/pipelineStatusLabel\(status\)/g) || []).length >= 2);
  assert.match(app, /\['running', 'starting', 'fallback', 'draining'\]\.includes\(pipelineRuntimeStatus\(pipeline\)\)/);
});

test('system status navigation follows push status and exposes performance regions', () => {
  assert.match(html, /data-view="monitor">推流状态<\/button>\s*<button data-view="system">系统状态<\/button>/);
  const view = html.match(/<section class="view" id="view-system">[\s\S]*?<\/section>\s*<section class="view" id="view-devices">/);
  assert.ok(view, 'system status view should exist before devices');
  assert.match(view[0], /id="systemResourceList"[^>]+role="tablist"/);
  assert.match(view[0], /id="systemDetailTitle"/);
  assert.match(view[0], /id="systemDetailChart"[^>]*><\/canvas>/);
  assert.match(view[0], /id="systemDetailMetrics"/);
  assert.match(view[0], /id="systemStatusMessage"[^>]+role="status"/);
});

test('system page keeps its navigation label and separates hardware and process status', () => {
  assert.match(html, /data-view="system">系统状态<\/button>/);
  const view = html.match(/<section class="view" id="view-system">[\s\S]*?<\/section>\s*<section class="view" id="view-devices">/);
  assert.ok(view, 'system view should exist');
  assert.match(view[0], /<h1>硬件状态<\/h1>/);
  assert.match(view[0], /id="processStatusSection"/);
  assert.match(view[0], /id="processSortCpu"[^>]+aria-pressed="true"/);
  assert.match(view[0], /id="processSortMemory"[^>]+aria-pressed="false"/);
  assert.match(view[0], /id="processStatusBody"/);
  assert.match(view[0], /id="processStatusMessage"[^>]+role="status"/);
  for (const label of ['名称', 'PID', '状态', 'CPU', '内存', '磁盘读取', '磁盘写入']) {
    assert.ok(view[0].includes(label), `process table should include ${label}`);
  }
});

test('system history is isolated by resource and bounded to thirty points', () => {
  const context = appFunctions(['systemResources', 'mergeSystemHistory'], {
    SYSTEM_HISTORY_LIMIT: 30,
  });
  let histories = {};
  for (let index = 0; index < 35; index += 1) {
    histories = context.mergeSystemHistory(histories, {
      sampledAt: new Date(index * 2000).toISOString(),
      cpu: { available: true, usagePercent: index },
      memory: { available: true, usagePercent: 70 + index / 10 },
      gpu: { available: true, devices: [{ id: 'gpu-0', index: 0, usagePercent: index / 2 }] },
    }, 30);
  }

  assert.equal(histories.cpu.length, 30);
  assert.equal(histories.cpu[0].value, 5);
  assert.equal(histories.memory.at(-1).value, 73.4);
  assert.equal(histories['gpu-0'].at(-1).value, 17);
});

test('system polling feeds global telemetry and guards against overlapping requests', () => {
  assert.match(app, /let systemStatusPollPending = false/);
  assert.match(app, /function systemStatusViewActive/);
  assert.match(app, /if \(!systemStatusViewActive\(\) \|\| systemStatusPollPending\) return/);
  assert.match(app, /api\('\/api\/system-status'\)/);
  assert.match(app, /function systemStatusViewActive\(\) \{\s*return authState\.authenticated;\s*\}/);
  assert.match(app, /setInterval\(\(\) => \{\s*if \(authState\.authenticated\) loadSystemStatus\(\{ silent: true \}\);\s*\}, 1000\)/);
});

test('system status has task-manager-style responsive resource layout', () => {
  assert.match(css, /\.system-status-workspace\{[^}]*grid-template-columns:minmax\(220px,280px\) minmax\(0,1fr\)/);
  assert.match(css, /\.system-resource-button\{[^}]*grid-template-columns:minmax\(0,1fr\) 112px/);
  assert.match(css, /\.system-mini-chart\{[^}]*height:54px[^}]*width:112px/);
  assert.match(css, /\.system-detail-chart-wrap canvas\{[^}]*height:360px[^}]*width:100%/);
  assert.match(css, /@media\(max-width:760px\)[\s\S]*\.system-resource-list\{[^}]*grid-auto-flow:column[^}]*overflow-x:auto/);
});

test('system status renders selectors details and unavailable GPU state', () => {
  for (const name of [
    'renderSystemStatus',
    'renderSystemResourceList',
    'renderSystemDetail',
    'drawSystemChart',
    'loadSystemStatus',
  ]) {
    assert.notEqual(app.indexOf(`function ${name}`), -1, `${name} should exist`);
  }
  assert.match(app, /data-system-resource/);
  assert.match(app, /未检测到可用的 NVIDIA GPU/);
  assert.match(app, /最后更新/);
  for (const label of ['逻辑处理器', '系统负载', '已使用', '可用', '显存', '温度', '编码器', '解码器']) {
    assert.ok(app.includes(label), `system details should include ${label}`);
  }
});

test('system resource polling keeps existing tab nodes when resource ids are unchanged', () => {
  assert.match(app, /resourceSignature: ''/);
  const renderer = appFunctionSource('renderSystemResourceList');
  assert.match(renderer, /const signature = resources\.map\(resource => resource\.id\)\.join\('\|'\)/);
  assert.match(renderer, /if \(signature !== systemStatusState\.resourceSignature\)/);
  assert.match(renderer, /systemStatusState\.resourceSignature = signature/);
  assert.match(renderer, /button\.querySelector\('\.system-resource-summary'\)\.textContent/);
});

test('memory resource summary keeps capacity and percentage visible in a narrow rail', () => {
  const context = appFunctions([
    'systemResourceAvailable',
    'formatSystemPercent',
    'formatSystemBytes',
    'formatSystemClock',
    'formatSystemResourceSummary',
  ]);
  assert.equal(context.formatSystemResourceSummary({
    id: 'memory',
    type: 'memory',
    data: { available: true, usedBytes: 14.6 * 1024 ** 3, totalBytes: 15.7 * 1024 ** 3 },
    value: 93,
  }), '14.6 / 15.7 GB (93%)');
});

test('hardware resources place disks and active networks before GPUs', () => {
  const context = appFunctions(['systemResources']);
  const resources = context.systemResources({
    cpu: { available: true, usagePercent: 20 },
    memory: { available: true, usagePercent: 40 },
    disk: {
      available: true,
      devices: [{ id: 'disk-259-2', name: 'KINGSTON', activityPercent: 10 }],
    },
    network: {
      available: true,
      interfaces: [{ id: 'network-eno1', name: 'eno1', totalBytesPerSec: 2048 }],
    },
    gpu: {
      available: true,
      devices: [{ id: 'gpu-0', index: 0, name: 'RTX', usagePercent: 5 }],
    },
  });

  assert.deepEqual(Array.from(resources, resource => resource.id), [
    'cpu', 'memory', 'disk-259-2', 'network-eno1', 'gpu-0', 'gpu-0-encoder',
  ]);
  assert.deepEqual(Array.from(resources, resource => resource.type), [
    'cpu', 'memory', 'disk', 'network', 'gpu', 'gpu-encoder',
  ]);
  assert.equal(resources[2].label, '磁盘 0');
  assert.equal(resources[3].label, '网卡 eno1');
  assert.equal(resources[3].chartMode, 'throughput');
  assert.equal(resources[5].label, 'GPU 0 编码');
});

test('hardware resource fallbacks remain selectable when Linux metrics are unavailable', () => {
  const context = appFunctions(['systemResources']);
  const resources = context.systemResources({
    cpu: { available: true },
    memory: { available: true },
    disk: { available: false, message: '磁盘状态读取失败', devices: [] },
    network: { available: false, message: '网卡状态读取失败', interfaces: [] },
    gpu: { available: false, message: 'GPU 状态读取失败', devices: [] },
  });

  assert.deepEqual(Array.from(resources, resource => resource.id), [
    'cpu', 'memory', 'disk-unavailable', 'network-unavailable', 'gpu-unavailable', 'gpu-encoder-unavailable',
  ]);
});

test('system rates and network chart scale use readable dynamic units', () => {
  const context = appFunctions(['formatSystemRate', 'formatSystemNetworkRate', 'systemChartMax']);
  assert.equal(context.formatSystemRate(null), '采样中');
  assert.equal(context.formatSystemRate(1536), '1.5 KB/s');
  assert.equal(context.formatSystemRate(2.5 * 1024 ** 2), '2.5 MB/s');
  assert.equal(context.formatSystemNetworkRate(null), '采样中');
  assert.equal(context.formatSystemNetworkRate(0), '0 Kbps');
  assert.equal(context.formatSystemNetworkRate(8000), '64.0 Kbps');
  assert.equal(context.formatSystemNetworkRate(1_000_000), '8.0 Mbps');
  assert.equal(context.formatSystemNetworkRate(125_000_000), '1.0 Gbps');
  assert.equal(context.formatSystemNetworkRate(0, '采样中', 'Mbps'), '0.0 Mbps');
  assert.equal(context.formatSystemNetworkRate(1_000_000, '采样中', 'Mbps'), '8.0 Mbps');
  assert.equal(context.systemChartMax({ chartMode: 'percent' }, [{ value: 20 }]), 100);
  assert.equal(context.systemChartMax({ chartMode: 'throughput' }, [{ value: 1536 }]), 2048);
});

test('network summaries details and chart labels use bit rates', () => {
  assert.match(appFunctionSource('formatSystemResourceSummary'), /formatSystemNetworkRate\(data\.receiveBytesPerSec\)/);
  assert.match(appFunctionSource('formatSystemResourceSummary'), /formatSystemNetworkRate\(data\.sendBytesPerSec\)/);
  assert.match(appFunctionSource('systemDetailRows'), /formatSystemNetworkRate\(data\.totalBytesPerSec\)/);
  assert.match(appFunctionSource('systemPrimaryValue'), /formatSystemNetworkRate\(resource\.value\)/);
  assert.match(appFunctionSource('renderSystemDetail'), /formatSystemNetworkRate\(maxValue, '--'\)/);
  assert.match(appFunctionSource('drawDashboardNetworkChart'), /formatSystemNetworkRate\(rate, '0 bps', axisUnit\)/);
  assert.match(appFunctionSource('drawDashboardNetworkChart'), /axisUnit = max \* 8/);
  assert.doesNotMatch(appFunctionSource('drawDashboardNetworkChart'), /formatSystemNetworkRate\(rate \/ 8/);
});

test('process status defaults to CPU and selects the server-ranked top ten', () => {
  assert.match(app, /processSort: 'cpu'/);
  const context = appFunctions(['selectSystemProcesses']);
  const byCpu = Array.from({ length: 12 }, (_, index) => ({ pid: index, name: `cpu-${index}` }));
  const byMemory = Array.from({ length: 12 }, (_, index) => ({ pid: index, name: `memory-${index}` }));
  const snapshot = { processes: { available: true, byCpu, byMemory } };

  assert.deepEqual(
    Array.from(context.selectSystemProcesses(snapshot, 'cpu'), process => process.name),
    byCpu.slice(0, 10).map(process => process.name),
  );
  assert.deepEqual(
    Array.from(context.selectSystemProcesses(snapshot, 'memory'), process => process.name),
    byMemory.slice(0, 10).map(process => process.name),
  );
});

test('process renderer is read-only and sort controls do not refetch status', () => {
  for (const name of ['renderProcessStatus', 'formatProcessState', 'selectSystemProcesses']) {
    assert.notEqual(app.indexOf(`function ${name}`), -1, `${name} should exist`);
  }
  const renderer = appFunctionSource('renderProcessStatus');
  assert.match(renderer, /escapeHtml\(process\.name\)/);
  assert.doesNotMatch(renderer, /commandLine|arguments|environment|destination/);
  assert.match(app, /\$\$\('\[data-process-sort\]'\)\.forEach/);
  assert.match(app, /systemStatusState\.processSort = button\.dataset\.processSort/);
  assert.doesNotMatch(app, /data-process-sort[\s\S]{0,240}loadSystemStatus/);
});

test('process status table is dense responsive and internally scrollable', () => {
  assert.match(css, /\.process-status-section\{[^}]*border-top:1px solid var\(--line\)/);
  assert.match(css, /\.process-status-head\{[^}]*display:flex[^}]*justify-content:space-between/);
  assert.match(css, /\.process-sort-control\{[^}]*display:grid[^}]*grid-template-columns:repeat\(2,minmax\(72px,1fr\)\)/);
  assert.match(css, /\.process-status-table-wrap\{[^}]*max-width:100%[^}]*overflow-x:auto/);
  assert.match(css, /\.process-status-table\{[^}]*min-width:860px[^}]*width:100%/);
  assert.match(css, /\.process-number\{[^}]*font-variant-numeric:tabular-nums[^}]*text-align:right/);
  assert.match(css, /@media\(max-width:760px\)[\s\S]*\.process-status-head\{[^}]*align-items:stretch[^}]*flex-direction:column/);
});

test('log selection downloads its per-run PDF and preserves raw-log deletion', () => {
  assert.match(app, /const TASK_LOG_KINDS = new Set\(\['relay', 'destination'\]\)/);
  const context = appFunctions(['taskLogs', 'reportRunForLog'], {
    TASK_LOG_KINDS: new Set(['relay', 'destination']),
  });
  const result = context.taskLogs([
    { file: 'preview.log', kind: 'preview', pipelineId: '', active: true, timestamp: '2026-11-20T10:00:00Z', displayName: 'preview' },
    { file: 'relay-old.log', kind: 'relay', pipelineId: 'pipe-a', active: false, timestamp: '2026-11-19T10:00:00Z', displayName: 'relay old' },
    { file: 'relay-active.log', kind: 'relay', pipelineId: 'pipe-a', active: true, timestamp: '2026-11-18T10:00:00Z', displayName: 'relay active' },
    { file: 'dest-old.log', kind: 'destination', pipelineId: 'pipe-a', destinationId: 'dest-a', active: false, timestamp: '2026-11-19T10:00:00Z', displayName: 'dest old' },
    { file: 'dest-new.log', kind: 'destination', pipelineId: 'pipe-a', destinationId: 'dest-a', active: false, timestamp: '2026-11-20T09:00:00Z', displayName: 'dest new' },
    { file: 'dest-b.log', kind: 'destination', pipelineId: 'pipe-a', destinationId: 'dest-b', active: true, timestamp: '2026-11-18T10:00:00Z', displayName: 'dest b' },
    { file: 'rtmp.log', kind: 'rtmp-access', pipelineId: 'pipe-a', active: true, timestamp: '2026-11-20T10:00:00Z', displayName: 'rtmp' },
    { file: 'deleted-destination.log', kind: 'destination', pipelineId: 'pipe-a', destinationId: 'dest-deleted', active: false, timestamp: '2026-11-20T10:00:00Z', displayName: 'deleted destination' },
    { file: 'deleted-pipeline.log', kind: 'relay', pipelineId: 'pipe-deleted', active: false, timestamp: '2026-11-20T10:00:00Z', displayName: 'deleted pipeline' },
  ]);

  assert.deepEqual(Array.from(result, entry => entry.file).sort(), [
    'deleted-destination.log', 'deleted-pipeline.log', 'dest-b.log', 'dest-new.log', 'dest-old.log', 'relay-active.log', 'relay-old.log',
  ]);
  assert.ok(result.every(entry => entry.pipelineId));
  assert.match(appFunctionSource('loadLogs'), /api\('\/api\/logs'\)/);
  assert.match(appFunctionSource('loadLogs'), /api\('\/api\/reports\/runs'\)/);
  const mappedRun = context.reportRunForLog(result.find(entry => entry.file === 'dest-new.log'), [
    { id: 'run-old', pipelineId: 'pipe-a', startedAt: '2026-11-19T08:00:00Z', endedAt: '2026-11-19T10:00:00Z', destinations: [{ id: 'dest-a' }] },
    { id: 'run-current', pipelineId: 'pipe-a', startedAt: '2026-11-20T08:55:00Z', endedAt: '2026-11-20T09:30:00Z', destinations: [{ id: 'dest-a' }] },
  ]);
  assert.equal(mappedRun.id, 'run-current');
  assert.match(appFunctionSource('downloadSelectedLogReport'), /\/api\/reports\/runs\/\$\{encodeURIComponent\(entry\.reportRun\.id\)\}/);
  assert.match(appFunctionSource('downloadSelectedLogReport'), /application\/pdf/);
  assert.match(appFunctionSource('deleteSelectedLog'), /method: 'DELETE'/);
  assert.match(html, /任务与平台日志/);
  assert.equal((html.match(/<select id="logSelect"/g) || []).length, 1);
  assert.match(html, /id="downloadLogReportBtn"[^>]+disabled/);
  assert.match(html, /id="deleteLogBtn"[^>]+disabled/);
  assert.doesNotMatch(html, /id="reportSelect"|id="downloadLogBtn"/);
});

test('active relay and target logs never use the previous stopped PDF after a quick restart', () => {
  const match = appFunction('reportRunForLog');
  for (const [id, startedAt, endedAt, nextStart] of [
    ['pgm', '2026-12-14T12:20:50.817Z', '2026-12-14T13:29:08.543Z', '2026-12-14T13:30:55.352Z'],
    ['replay', '2026-12-14T12:20:48.187Z', '2026-12-14T13:29:08.531Z', '2026-12-14T13:30:53.966Z'],
  ]) {
    const previous = { id: 'old', pipelineId: id, startedAt, endedAt, destinations: [{ id: 'out' }] };
    const next = { ...previous, id: 'new', startedAt: nextStart, endedAt: '2026-12-15T04:00:01Z' };
    for (const kind of ['relay', 'destination']) {
      const log = { pipelineId: id, kind, destinationId: kind === 'relay' ? '' : 'out',
        timestamp: nextStart.slice(0, 19) + 'Z', active: true };
      assert.equal(match(log, [previous]), null);
      assert.equal(match(log, [previous, next]), null);
      const closed = { ...log, active: false };
      assert.equal(match(closed, [previous]), null);
      assert.equal(match(closed, [previous, next]), next);
      assert.equal(match({ ...closed, timestamp: startedAt.slice(0, 19) + 'Z' }, [next, previous]), previous);
      assert.equal(match({ ...closed, timestamp: '2026-12-15T03:29:48Z' }, [next]), next);
      if (kind === 'destination') assert.equal(match({ ...closed, destinationId: 'other' }, [next]), null);
    }
  }
});

test('same-second restarts and a renamed selected log keep their own report', async () => {
  const run = { id: 'closed', pipelineId: 'p', startedAt: '2026-12-14T13:29:06.999Z', endedAt: '2026-12-14T13:29:08.543Z' };
  const old = { pipelineId: 'p', file: 'p-relay-20261214T132906Z.log', kind: 'relay', active: true, timestamp: '2026-12-14T13:29:06Z' };
  const archived = { ...old, active: false, file: 'p-relay-20261214T132906Z~20261214T132908Z.log' };
  const live = { ...old, file: 'p-relay-20261214T132908Z.log', timestamp: '2026-12-14T13:29:08Z' };
  const logs = [archived, live];
  const ctx = appFunctions(['reportRunForLog', 'resolveLogReport'], {
    state: { pipelines: [{ id: 'p', lastStartedAt: '2026-12-14T13:29:08.720Z' }] },
    api: async path => path === '/api/logs' ? { logs } : { runs: [run] },
  });
  assert.equal((await ctx.resolveLogReport({ ...live, reportRun: run })).reportRun, null);
  const resolved = await ctx.resolveLogReport(old);
  assert.equal(resolved.file, archived.file);
  assert.equal(resolved.reportRun.id, run.id);
  const next = { ...run, id: 'next', startedAt: '2026-12-14T13:29:08.720Z', endedAt: '2026-12-14T13:29:15Z' };
  assert.equal(ctx.reportRunForLog({ ...live, active: false }, [run, next]).id, 'next');
  const segment = { ...live, active: false, timestamp: '2026-12-14T13:29:10Z', file: 'p-relay-20261214T132910Z.log' };
  logs.push(segment);
  assert.equal((await ctx.resolveLogReport(segment)).reportRun, undefined);
  await assert.rejects(ctx.resolveLogReport({ ...old, file: 'missing.log' }), /重新选择/);
});

test('scene watermark editing and task overlays share controls but keep separate drafts', () => {
  assert.match(formMarkup('sceneForm'), /id="previewSceneWatermarkBtn"[^>]+disabled/);
  const scene = { watermarks: [{ id: 'one' }, { id: 'two' }] };
  const pipelineWatermarks = [{ id: 'logo' }];
  const pipelineSlideshow = { images: [{ id: 'slide' }], layout: { x: 2, y: 3, width: 240 } };
  const editor = { scene, kind: 'watermark', selectedIndex: 1, editing: true,
    draftLayout: { x: 100.1254, y: 50, width: 320, height: 90 } };
  let renders = 0;
  const ctx = appFunctions(['overlayItems', 'overlayLayoutItems', 'activeOverlayLayoutItem', 'serializeOverlayLayout',
    'commitOverlayDraft', 'toggleOverlayLayoutAdjustment', 'handleOverlayLayoutKeydown'], {
    sceneDraft: scene, overlayLayoutState: editor, pipelineWatermarks, pipelineSlideshow,
    renderSceneWatermarks() { renders++; }, renderOverlayLayoutEditor() {}, renderPipelineOverlays() {}, showToast() {},
    refreshOverlayLayoutGeometry() {},
  });
  ctx.handleOverlayLayoutKeydown({ key: 'ArrowDown', shiftKey: true, preventDefault() {} });
  ctx.toggleOverlayLayoutAdjustment();
  assert.equal(renders, 1);
  assert.equal(scene.watermarks[0].layout, undefined);
  assert.deepEqual({ ...scene.watermarks[1].layout }, { x: 100.125, y: 60, width: 320 });
  assert.equal(ctx.pipelineWatermarks, pipelineWatermarks);
  assert.equal(ctx.pipelineSlideshow, pipelineSlideshow);
  Object.assign(editor, { scene: null, selectedIndex: 0, editing: true, draftLayout: { x: 0, y: 0, width: 55 } });
  ctx.toggleOverlayLayoutAdjustment();
  assert.equal(ctx.pipelineWatermarks[0].layout.width, 55);
  Object.assign(editor, { kind: 'slideshow', editing: true, draftLayout: { x: 0, y: 50, width: 640 } });
  ctx.toggleOverlayLayoutAdjustment();
  assert.equal(ctx.pipelineSlideshow.layout.width, 640);
  assert.equal(scene.watermarks[1].layout.width, 320);
});

test('switcher preview preserves scene layer coordinates and intrinsic size for untouched logos', () => {
  let layers;
  const ctx = appFunctions(['renderSwitcherPreviewOverlays', 'normalizeEditorLayout', 'cropStyle'], {
    clearInterval, switchSlideTimer: null,
    document: { createElement: () => ({ style: {} }) },
    $: () => ({ replaceChildren(...items) { layers = items; } }),
  });
  ctx.renderSwitcherPreviewOverlays({ watermarks: [
    { url: 'a.png' }, { url: 'b.png', layout: { x: 480, y: 108, width: 960 } },
  ] });
  Object.assign(layers[0], { naturalWidth: 384, naturalHeight: 96 });
  layers[0].onload();
  assert.deepEqual(layers[0].style, { clipPath: 'inset(0% 0% 0% 0%)', left: '0%', top: '0%', width: '20%', height: 'auto' });
  assert.deepEqual(layers[1].style, { clipPath: 'inset(0% 0% 0% 0%)', left: '25%', top: '10%', width: '50%', height: 'auto' });
  ctx.renderSwitcherPreviewOverlays(null);
  assert.equal(layers.length, 0);
});

test('overview keeps ten minutes of one-second samples and merges overlapping history', () => {
  const { mergeDashboardNetworkHistory } = appFunctions(['mergeDashboardNetworkHistory'], { DASHBOARD_NETWORK_WINDOW_MS: 600000 });
  const points = Array.from({ length: 710 }, (_, i) => ({ time: i * 1000, receive: i, send: i }));
  const merged = mergeDashboardNetworkHistory(points, [{ time: 708200, receive: 42, send: 5 }], 709000);
  assert.equal(merged.length, 601);
  assert.equal(merged.at(-1).time - merged[0].time, 600000);
  assert.equal(merged.at(-2).receive, 42);
});

test('a take returns the former PGM to preview without closing the program monitor', async () => {
  const s = { pipelineId: 'task', program: { kind: 'original', sceneId: 'a' }, sceneId: 'b', revision: 0, selection: 0 };
  let next;
  const { switchSceneToProgram } = appFunctions(['switchSceneToProgram', 'programSceneId', 'createSceneSwitchRequest'], {
    studioSwitcherState: s, state: {}, clearTimeout, $: () => ({}), switcherPipeline: () => ({}),
    switcherScene: () => ({ id: 'b', name: 'B' }), renderSwitcherSceneOptions() {},
    async releaseScenePreviewSession() {}, async api() { return { kind: 'scene', sceneId: 'b' }; },
    async refreshSwitcherState(session, id) { next = id; },
  });
  await switchSceneToProgram();
  assert.equal(next, 'a');
  assert.equal(s.program.sceneId, 'b');
  assert.equal(s.busy, false);
  assert.doesNotMatch(html, /restoreProgramBtn|switcherSceneSelect/);
});
