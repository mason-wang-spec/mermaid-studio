// --- Mermaid Studio App ---
// --- State ---
let currentDiagramId = null;
let diagrams = [];
let templates = {};
let renderTimeout = null;
let selectedType = 'flowchart';
let liveMode = true;
let renderCounter = 0;
let latestRenderId = 0; // For render race condition prevention

// --- Undo/Redo (#4) ---
let undoStack = [];
let redoStack = [];
const MAX_UNDO = 100;
let skipUndoCapture = false;

function captureUndo() {
  if (skipUndoCapture) return;
  const code = cmEditor ? cmEditor.getValue() : document.getElementById('code-editor').value;
  if (undoStack.length > 0 && undoStack[undoStack.length - 1] === code) return;
  undoStack.push(code);
  if (undoStack.length > MAX_UNDO) undoStack.shift();
  redoStack = [];
}

function undo() {
  if (undoStack.length < 2) return;
  const current = undoStack.pop();
  redoStack.push(current);
  const prev = undoStack[undoStack.length - 1];
  skipUndoCapture = true;
  if (cmEditor) cmEditor.setValue(prev);
  else document.getElementById('code-editor').value = prev;
  skipUndoCapture = false;
  renderPreview();
  saveDraft();
}

function redo() {
  if (redoStack.length === 0) return;
  const next = redoStack.pop();
  undoStack.push(next);
  skipUndoCapture = true;
  if (cmEditor) cmEditor.setValue(next);
  else document.getElementById('code-editor').value = next;
  skipUndoCapture = false;
  renderPreview();
  saveDraft();
}

// --- Auth ---
let apiToken = localStorage.getItem('ms_api_token') || '';
let currentUsername = localStorage.getItem('ms_username') || '';

function getToken() {
  return apiToken;
}

function setToken(token) {
  apiToken = token;
  if (token) {
    localStorage.setItem('ms_api_token', token);
  } else {
    localStorage.removeItem('ms_api_token');
  }
}

function setUsername(username) {
  currentUsername = username || '';
  if (username) {
    localStorage.setItem('ms_username', username);
  } else {
    localStorage.removeItem('ms_username');
  }
}

async function checkAuthSetup() {
  if (!apiToken) {
    showAuthModal();
    return;
  }

  // Validate existing token with server
  try {
    const res = await fetch('/api/auth/me', {
      headers: { 'Authorization': `Bearer ${apiToken}` },
    });
    if (res.ok) {
      const data = await res.json();
      setUsername(data.username || '');
      // Connect socket with validated user token
      socket.auth = { token: apiToken };
  
      socket.connect();
      updateUserMenu();
    } else {
      // Token invalid — clear and show login
      setToken('');
      setUsername('');
      showAuthModal();
    }
  } catch {
    // Network error — allow offline use with existing token
    socket.auth = { token: apiToken };

    socket.connect();
    updateUserMenu();
  }
}

function showAuthModal() {
  let modal = document.getElementById('auth-modal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'auth-modal';
    modal.className = 'modal-overlay';
    modal.style.display = 'flex';
    modal.style.zIndex = '9999';
    modal.innerHTML = `
      <div class="modal auth-modal-content" role="dialog" aria-modal="true" aria-labelledby="auth-brand-title">
        <div class="auth-brand">
          <span class="logo-mark"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="8" height="6" rx="1.5"/><rect x="13" y="14" width="8" height="6" rx="1.5"/><path d="M11 7h3a3 3 0 0 1 3 3v4"/></svg></span>
          <div class="auth-brand-title" id="auth-brand-title">Mermaid Studio</div>
          <div class="auth-brand-sub">diagrams · as · code</div>
        </div>
        <div class="auth-body">
        <div class="auth-tabs">
          <button class="auth-tab active" data-tab="login" onclick="switchAuthTab('login')">Login</button>
          <button class="auth-tab" data-tab="register" onclick="switchAuthTab('register')">Register</button>
        </div>

        <div id="auth-login-form" class="auth-form">
          <div class="auth-field">
            <label>Username</label>
            <input id="login-username" type="text" placeholder="Enter username" autocomplete="username" />
          </div>
          <div class="auth-field">
            <label>Password</label>
            <input id="login-password" type="password" placeholder="Enter password" autocomplete="current-password" />
          </div>
          <div id="login-error" class="auth-error"></div>
          <button class="btn btn-primary auth-submit" onclick="handleLogin()">Login</button>
        </div>

        <div id="auth-register-form" class="auth-form" style="display:none">
          <div class="auth-field">
            <label>Username</label>
            <input id="register-username" type="text" placeholder="3-32 chars, letters/numbers/_/-" autocomplete="username" />
          </div>
          <div class="auth-field">
            <label>Password</label>
            <input id="register-password" type="password" placeholder="At least 6 characters" autocomplete="new-password" />
            <div class="password-strength" id="password-strength" style="display:none">
              <div class="strength-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" aria-label="Password strength"><div class="strength-fill" id="strength-fill"></div></div>
              <span class="strength-text" id="strength-text"></span>
            </div>
          </div>
          <div class="auth-field">
            <label>Confirm Password</label>
            <input id="register-password2" type="password" placeholder="Confirm password" autocomplete="new-password" />
          </div>
          <div id="turnstile-container" class="auth-field"></div>
          <div id="register-error" class="auth-error"></div>
          <button class="btn btn-primary auth-submit" onclick="handleRegister()">Register</button>
        </div>
        </div>
      </div>
    `;
    document.body.appendChild(modal);

    // Enter key handlers
    modal.querySelector('#login-password').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') handleLogin();
    });
    modal.querySelector('#login-username').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') modal.querySelector('#login-password').focus();
    });
    modal.querySelector('#register-password2').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') handleRegister();
    });
    // Password strength indicator
    modal.querySelector('#register-password').addEventListener('input', (e) => {
      updatePasswordStrength(e.target.value);
    });
  }
  modal.style.display = 'flex';
  setTimeout(() => {
    const el = modal.querySelector('#login-username');
    if (el) el.focus();
  }, 100);
}

let turnstileWidgetId = null;
let turnstileScriptLoaded = false;

function loadTurnstileScript() {
  if (turnstileScriptLoaded || !window.__TURNSTILE_SITE_KEY__) return;
  turnstileScriptLoaded = true;
  const s = document.createElement('script');
  s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js';
  s.async = true;
  document.head.appendChild(s);
}

function switchAuthTab(tab) {
  document.querySelectorAll('.auth-tab').forEach(t => {
    t.classList.toggle('active', t.dataset.tab === tab);
  });
  document.getElementById('auth-login-form').style.display = tab === 'login' ? 'block' : 'none';
  document.getElementById('auth-register-form').style.display = tab === 'register' ? 'block' : 'none';
  document.getElementById('login-error').textContent = '';
  document.getElementById('register-error').textContent = '';

  // Load and render Turnstile widget on register tab (only if site key is configured)
  if (tab === 'register' && window.__TURNSTILE_SITE_KEY__) {
    loadTurnstileScript();
  }
  if (tab === 'register' && typeof turnstile !== 'undefined' && window.__TURNSTILE_SITE_KEY__) {
    const container = document.getElementById('turnstile-container');
    if (container && turnstileWidgetId === null) {
      turnstileWidgetId = turnstile.render(container, {
        sitekey: window.__TURNSTILE_SITE_KEY__,
        theme: darkMode ? 'dark' : 'light',
      });
    }
  }
}

function getPasswordStrength(password) {
  if (!password) return { score: 0, label: '', color: '' };
  let score = 0;
  if (password.length >= 6) score++;
  if (password.length >= 10) score++;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score++;
  if (/\d/.test(password)) score++;
  if (/[^a-zA-Z0-9]/.test(password)) score++;

  if (score <= 1) return { score: 1, label: 'Weak', color: 'var(--red)' };
  if (score <= 3) return { score: 2, label: 'Medium', color: 'var(--orange)' };
  return { score: 3, label: 'Strong', color: 'var(--green)' };
}

function updatePasswordStrength(password) {
  const container = document.getElementById('password-strength');
  const fill = document.getElementById('strength-fill');
  const text = document.getElementById('strength-text');
  if (!container) return;

  if (!password) {
    container.style.display = 'none';
    return;
  }

  container.style.display = 'flex';
  const { score, label, color } = getPasswordStrength(password);
  fill.style.width = `${(score / 3) * 100}%`;
  fill.style.background = color;
  if (fill.parentElement) fill.parentElement.setAttribute('aria-valuenow', Math.round((score / 3) * 100));
  text.textContent = label;
  text.style.color = color;
}

async function handleLogin() {
  const username = document.getElementById('login-username').value.trim();
  const password = document.getElementById('login-password').value;
  const errorEl = document.getElementById('login-error');
  const btn = document.querySelector('#auth-login-form .auth-submit');
  errorEl.textContent = '';

  if (!username || !password) {
    errorEl.textContent = 'Please enter username and password.';
    return;
  }

  btn.disabled = true;
  btn.textContent = 'Logging in...';
  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json();
    if (!res.ok) {
      errorEl.textContent = data.error || 'Login failed';
      return;
    }
    onAuthSuccess(data);
  } catch (e) {
    errorEl.textContent = 'Connection error';
  } finally {
    btn.disabled = false;
    btn.textContent = 'Login';
  }
}

async function handleRegister() {
  const username = document.getElementById('register-username').value.trim();
  const password = document.getElementById('register-password').value;
  const password2 = document.getElementById('register-password2').value;
  const errorEl = document.getElementById('register-error');
  const btn = document.querySelector('#auth-register-form .auth-submit');
  errorEl.textContent = '';

  if (!username || !password) {
    errorEl.textContent = 'Please fill in all fields.';
    return;
  }
  if (password !== password2) {
    errorEl.textContent = 'Passwords do not match.';
    return;
  }

  // Get Turnstile token (only if site key is configured)
  let turnstileToken = '';
  if (window.__TURNSTILE_SITE_KEY__ && typeof turnstile !== 'undefined' && turnstileWidgetId !== null) {
    turnstileToken = turnstile.getResponse(turnstileWidgetId);
    if (!turnstileToken) {
      errorEl.textContent = 'Please complete the verification.';
      return;
    }
  }

  btn.disabled = true;
  btn.textContent = 'Registering...';
  try {
    const res = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password, turnstileToken }),
    });
    const data = await res.json();
    if (!res.ok) {
      errorEl.textContent = data.error || 'Registration failed';
      if (typeof turnstile !== 'undefined' && turnstileWidgetId !== null) turnstile.reset(turnstileWidgetId);
      return;
    }
    onAuthSuccess(data);
  } catch (e) {
    errorEl.textContent = 'Connection error';
    if (typeof turnstile !== 'undefined' && turnstileWidgetId !== null) turnstile.reset(turnstileWidgetId);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Register';
  }
}

function onAuthSuccess(data) {
  setToken(data.token);
  setUsername(data.username);
  const modal = document.getElementById('auth-modal');
  if (modal) modal.style.display = 'none';
  // Connect socket with user token — binds to user's workspace
  socket.auth = { token: data.token };
  if (socket.connected) socket.disconnect();
  socket.connect();
  loadDiagrams();
  loadTemplates();
  loadWorkspaceInfo();
  updateUserMenu();
  toast('Welcome, ' + data.username + '!');
}

function updateUserMenu() {
  const menu = document.getElementById('user-menu');
  const badge = document.getElementById('user-badge');
  if (menu && apiToken) {
    menu.style.display = 'flex';
    if (badge) badge.textContent = currentUsername || 'User';
  }
  // Update dropdown info
  const dropdownName = document.getElementById('dropdown-username');
  const dropdownWs = document.getElementById('dropdown-workspace');
  if (dropdownName) dropdownName.textContent = currentUsername || 'User';
  if (dropdownWs) dropdownWs.textContent = displayWorkspace(currentWorkspace) || '';
}

function toggleUserDropdown() {
  const dropdown = document.getElementById('user-dropdown');
  if (!dropdown) return;
  const isOpen = dropdown.style.display !== 'none';
  dropdown.style.display = isOpen ? 'none' : 'block';
  // Update workspace info in dropdown
  const dropdownWs = document.getElementById('dropdown-workspace');
  if (dropdownWs && currentWorkspace) dropdownWs.textContent = displayWorkspace(currentWorkspace);
}

// Close dropdown when clicking outside
document.addEventListener('click', (e) => {
  const dropdown = document.getElementById('user-dropdown');
  const badge = document.getElementById('user-badge');
  if (dropdown && dropdown.style.display !== 'none' && !e.target.closest('.user-dropdown-wrapper')) {
    dropdown.style.display = 'none';
  }
});

function logout() {
  setToken('');
  setUsername('');
  currentWorkspace = '';
  const menu = document.getElementById('user-menu');
  if (menu) menu.style.display = 'none';
  const wsBadge = document.getElementById('workspace-badge');
  if (wsBadge) wsBadge.style.display = 'none';
  const dropdown = document.getElementById('user-dropdown');
  if (dropdown) dropdown.style.display = 'none';
  socket.disconnect();
  showAuthModal();
}

function showChangePasswordModal() {
  const dropdown = document.getElementById('user-dropdown');
  if (dropdown) dropdown.style.display = 'none';
  document.getElementById('current-password').value = '';
  document.getElementById('new-password').value = '';
  document.getElementById('new-password2').value = '';
  document.getElementById('password-change-error').textContent = '';
  const strengthEl = document.getElementById('new-password-strength');
  if (strengthEl) strengthEl.style.display = 'none';
  document.getElementById('password-modal').style.display = 'flex';
  document.getElementById('current-password').focus();

  // Wire up enter keys and strength indicator (one-time)
  const newPwInput = document.getElementById('new-password');
  if (!newPwInput._strengthWired) {
    document.getElementById('current-password').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') document.getElementById('new-password').focus();
    });
    document.getElementById('new-password2').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') handleChangePassword();
    });
    newPwInput.addEventListener('input', (e) => {
      const pw = e.target.value;
      const container = document.getElementById('new-password-strength');
      const fill = document.getElementById('new-strength-fill');
      const text = document.getElementById('new-strength-text');
      if (!pw) { container.style.display = 'none'; return; }
      container.style.display = 'flex';
      const { score, label, color } = getPasswordStrength(pw);
      fill.style.width = `${(score / 3) * 100}%`;
      fill.style.background = color;
      if (fill.parentElement) fill.parentElement.setAttribute('aria-valuenow', Math.round((score / 3) * 100));
      text.textContent = label;
      text.style.color = color;
    });
    newPwInput._strengthWired = true;
  }
}

async function handleChangePassword() {
  const oldPw = document.getElementById('current-password').value;
  const newPw = document.getElementById('new-password').value;
  const newPw2 = document.getElementById('new-password2').value;
  const errorEl = document.getElementById('password-change-error');
  const btn = document.getElementById('change-password-btn');
  errorEl.textContent = '';

  if (!oldPw || !newPw) {
    errorEl.textContent = 'Please fill in all fields.';
    return;
  }
  if (newPw !== newPw2) {
    errorEl.textContent = 'New passwords do not match.';
    return;
  }
  if (newPw.length < 6) {
    errorEl.textContent = 'New password must be at least 6 characters.';
    return;
  }

  btn.disabled = true;
  btn.textContent = 'Changing...';
  try {
    const res = await fetch('/api/auth/change-password', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${getToken()}`,
      },
      body: JSON.stringify({ oldPassword: oldPw, newPassword: newPw }),
    });
    const data = await res.json();
    if (!res.ok) {
      errorEl.textContent = data.error || 'Failed to change password';
      return;
    }
    // Update token (server rotates it on password change)
    setToken(data.token);
    socket.auth = { token: data.token };

    socket.disconnect().connect();
    closeModal('password-modal');
    toast('Password changed successfully');
  } catch (e) {
    errorEl.textContent = 'Connection error';
  } finally {
    btn.disabled = false;
    btn.textContent = 'Change Password';
  }
}

// --- MCP Config ---
function getMcpEndpoint() {
  return `${location.origin}/mcp`;
}

function generateMcpConfigs() {
  const token = getToken();
  const endpoint = getMcpEndpoint();

  const claude = {
    mcpServers: {
      'mermaid-studio': {
        url: endpoint,
        headers: {
          Authorization: `Bearer ${token}`
        }
      }
    }
  };

  const claudeCode = {
    mcpServers: {
      'mermaid-studio': {
        url: endpoint,
        headers: {
          Authorization: `Bearer ${token}`
        }
      }
    }
  };

  const cursor = {
    mcpServers: {
      'mermaid-studio': {
        url: endpoint,
        headers: {
          Authorization: `Bearer ${token}`
        }
      }
    }
  };

  return { claude, 'claude-code': claudeCode, cursor };
}

let mcpTokenRevealed = false;

function maskToken(token) {
  if (!token || token.length < 12) return '••••••••';
  return token.slice(0, 4) + '••••••••••••' + token.slice(-4);
}

function toggleTokenReveal() {
  mcpTokenRevealed = !mcpTokenRevealed;
  const el = document.getElementById('mcp-token-display');
  const btn = document.getElementById('mcp-token-reveal-btn');
  const token = getToken();
  el.textContent = mcpTokenRevealed ? token : maskToken(token);
  btn.textContent = mcpTokenRevealed ? 'Hide' : 'Show';
}

function copyMcpToken() {
  navigator.clipboard.writeText(getToken()).then(() => toast('Token copied!'));
}

function showMcpConfigModal() {
  mcpTokenRevealed = false;
  const token = getToken();
  const endpoint = getMcpEndpoint();
  const configs = generateMcpConfigs();

  document.getElementById('mcp-token-display').textContent = maskToken(token);
  document.getElementById('mcp-token-reveal-btn').textContent = 'Show';
  document.getElementById('mcp-endpoint-display').textContent = endpoint;

  document.getElementById('mcp-code-claude').textContent = JSON.stringify(configs.claude, null, 2);
  document.getElementById('mcp-code-claude-code').textContent = JSON.stringify(configs['claude-code'], null, 2);
  document.getElementById('mcp-code-cursor').textContent = JSON.stringify(configs.cursor, null, 2);

  document.getElementById('mcp-modal').style.display = 'flex';
  switchMcpTab('claude');
}

function switchMcpTab(tab) {
  document.querySelectorAll('.mcp-tab').forEach(t => {
    t.classList.toggle('active', t.dataset.config === tab);
  });
  ['claude', 'claude-code', 'cursor'].forEach(t => {
    const el = document.getElementById(`mcp-config-${t}`);
    if (el) el.style.display = t === tab ? 'block' : 'none';
  });
}

function copyMcpConfig(tab) {
  const configs = generateMcpConfigs();
  const text = JSON.stringify(configs[tab], null, 2);
  navigator.clipboard.writeText(text).then(() => {
    toast('Configuration copied!');
  });
}

async function regenerateToken() {
  if (!confirm('Regenerate token? The old token will be invalidated immediately.')) return;
  const result = await api('/auth/regenerate-token', { method: 'POST' });
  if (result && result.token) {
    setToken(result.token);
    // Reconnect WebSocket with new token
    socket.auth = { token: result.token };

    socket.disconnect();
    socket.connect();
    // Refresh MCP modal content
    showMcpConfigModal();
    toast('Token regenerated');
  } else {
    toast(result?.error || 'Failed to regenerate token');
  }
}

function copyToClipboard(text) {
  navigator.clipboard.writeText(text).then(() => {
    toast('Copied!');
  });
}

// Inline stroke-icon set (styled by .icn in style.css — single colour, no fill)
const ic = (p) => `<svg class="icn" viewBox="0 0 24 24" aria-hidden="true">${p}</svg>`;
const DEFAULT_TYPE_ICON = ic('<rect x="3" y="4" width="7" height="5" rx="1"/><rect x="14" y="4" width="7" height="5" rx="1"/><rect x="8.5" y="15" width="7" height="5" rx="1"/><path d="M6.5 9v3a2 2 0 0 0 2 2h3.5M17.5 9v3a2 2 0 0 1-2 2H12"/>');
const typeIcons = {
  flowchart:    ic('<rect x="8" y="3" width="8" height="5" rx="1"/><rect x="3" y="16" width="8" height="5" rx="1"/><rect x="13" y="16" width="8" height="5" rx="1"/><path d="M12 8v3M12 11H7v5M12 11h5v5"/>'),
  swimlane:     ic('<rect x="3" y="4" width="18" height="16" rx="1"/><path d="M3 10h18M3 15h18M9 4v16"/>'),
  stateDiagram: ic('<circle cx="7" cy="8" r="3"/><circle cx="17" cy="16" r="3"/><path d="M9.4 9.9l5.2 4.2"/>'),
  sequence:     ic('<path d="M7 3v18M17 3v18"/><path d="M7 9h10l-2-2M17 9l-2 2"/><path d="M17 15H7l2-2M7 15l2 2"/>'),
  classDiagram: ic('<rect x="5" y="3" width="14" height="18" rx="1"/><path d="M5 9h14M5 15h14"/>'),
  gantt:        ic('<rect x="3" y="5" width="9" height="3" rx="1"/><rect x="8" y="10.5" width="11" height="3" rx="1"/><rect x="5" y="16" width="7" height="3" rx="1"/>'),
  erDiagram:    ic('<rect x="3" y="4" width="8" height="6" rx="1"/><rect x="13" y="14" width="8" height="6" rx="1"/><path d="M11 7h1.5a2 2 0 0 1 2 2V14"/>'),
  pie:          ic('<circle cx="12" cy="12" r="9"/><path d="M12 12V3"/><path d="M12 12l7.8 4.5"/>'),
  mindmap:      ic('<circle cx="5" cy="12" r="2.5"/><circle cx="18" cy="6" r="2"/><circle cx="18" cy="12" r="2"/><circle cx="18" cy="18" r="2"/><path d="M7.5 11l8.5-4M7.5 12h8.5M7.5 13l8.5 4"/>')
};

const typeNames = {
  flowchart: '流程图', swimlane: '泳道图', stateDiagram: '状态图', sequence: '时序图',
  classDiagram: '类图', gantt: '甘特图', erDiagram: 'ER图', pie: '饼图', mindmap: '思维导图'
};

// --- Dark Mode (#2) ---
let darkMode = localStorage.getItem('ms_dark_mode') === 'true' ||
  (!localStorage.getItem('ms_dark_mode') && window.matchMedia('(prefers-color-scheme: dark)').matches);

// --- Diagram style presets (look + theme) ---
const DIAGRAM_PRESETS = {
  studio:  { label: '默认', look: 'classic' },
  minimal: { label: '简约', look: 'classic' },
  vivid:   { label: '多彩', look: 'classic' },
  sketch:  { label: '手绘', look: 'handDrawn' },
};

let diagramStyle = (() => {
  try { return Object.assign({ preset: 'studio', curve: 'basis' }, JSON.parse(localStorage.getItem('ms_diagram_style') || '{}')); }
  catch (e) { return { preset: 'studio', curve: 'basis' }; }
})();

function persistDiagramStyle() {
  try { localStorage.setItem('ms_diagram_style', JSON.stringify(diagramStyle)); } catch (e) {}
}

function presetVars(preset, dark) {
  const base = {
    fontFamily: '"Space Grotesk", Inter, -apple-system, sans-serif',
    fontSize: '14px',
    background: 'transparent',
    edgeLabelBackground: dark ? '#0b0e13' : '#f6f8fa',
  };
  const sets = {
    studio: dark ? {
      primaryColor:'#1a2130', primaryBorderColor:'#3b4757', primaryTextColor:'#e8ecf3',
      secondaryColor:'#172033', secondaryBorderColor:'#3b4757', secondaryTextColor:'#e8ecf3',
      tertiaryColor:'#221c33', tertiaryBorderColor:'#473f5c', tertiaryTextColor:'#e8ecf3',
      lineColor:'#6b7686', titleColor:'#e8ecf3',
      noteBkgColor:'#1d2433', noteBorderColor:'#3b4757', noteTextColor:'#aab4c2',
      clusterBkg:'rgba(255,255,255,.03)', clusterBorder:'#343d4c',
    } : {
      primaryColor:'#ffffff', primaryBorderColor:'#cbd5e1', primaryTextColor:'#0d0f14',
      secondaryColor:'#f1f5f9', secondaryBorderColor:'#cbd5e1', secondaryTextColor:'#0d0f14',
      tertiaryColor:'#f8fafc', tertiaryBorderColor:'#cbd5e1', tertiaryTextColor:'#0d0f14',
      lineColor:'#94a3b8', titleColor:'#0d0f14',
      noteBkgColor:'#fffbeb', noteBorderColor:'#fde68a', noteTextColor:'#713f12',
      clusterBkg:'rgba(15,23,42,.025)', clusterBorder:'#e2e8f0',
    },
    minimal: dark ? {
      primaryColor:'#0f1217', primaryBorderColor:'#566275', primaryTextColor:'#e8ecf3',
      secondaryColor:'#0f1217', secondaryBorderColor:'#566275', secondaryTextColor:'#e8ecf3',
      tertiaryColor:'#0f1217', tertiaryBorderColor:'#566275', tertiaryTextColor:'#e8ecf3',
      lineColor:'#6b7686', titleColor:'#e8ecf3',
      noteBkgColor:'#0f1217', noteBorderColor:'#566275', noteTextColor:'#aab4c2',
      clusterBkg:'transparent', clusterBorder:'#3a4658',
    } : {
      primaryColor:'#ffffff', primaryBorderColor:'#9aa4b2', primaryTextColor:'#111827',
      secondaryColor:'#ffffff', secondaryBorderColor:'#9aa4b2', secondaryTextColor:'#111827',
      tertiaryColor:'#ffffff', tertiaryBorderColor:'#9aa4b2', tertiaryTextColor:'#111827',
      lineColor:'#6b7280', titleColor:'#111827',
      noteBkgColor:'#ffffff', noteBorderColor:'#9aa4b2', noteTextColor:'#374151',
      clusterBkg:'transparent', clusterBorder:'#d1d5db',
    },
    vivid: dark ? {
      primaryColor:'#1e3a5f', primaryBorderColor:'#60a5fa', primaryTextColor:'#dbeafe',
      secondaryColor:'#14432a', secondaryBorderColor:'#4ade80', secondaryTextColor:'#dcfce7',
      tertiaryColor:'#3a3416', tertiaryBorderColor:'#facc15', tertiaryTextColor:'#fef9c3',
      lineColor:'#7d8aa0', titleColor:'#e8ecf3',
      noteBkgColor:'#3a2a16', noteBorderColor:'#f59e0b', noteTextColor:'#fde68a',
      clusterBkg:'rgba(255,255,255,.03)', clusterBorder:'#3b4757',
    } : {
      primaryColor:'#dbeafe', primaryBorderColor:'#3b82f6', primaryTextColor:'#1e3a8a',
      secondaryColor:'#dcfce7', secondaryBorderColor:'#22c55e', secondaryTextColor:'#14532d',
      tertiaryColor:'#fef9c3', tertiaryBorderColor:'#eab308', tertiaryTextColor:'#713f12',
      lineColor:'#94a3b8', titleColor:'#0d0f14',
      noteBkgColor:'#fef3c7', noteBorderColor:'#f59e0b', noteTextColor:'#713f12',
      clusterBkg:'rgba(59,130,246,.05)', clusterBorder:'#bfdbfe',
    },
    sketch: dark ? {
      primaryColor:'#1c1917', primaryBorderColor:'#a8a29e', primaryTextColor:'#f5f5f4',
      secondaryColor:'#1c1917', secondaryBorderColor:'#a8a29e', secondaryTextColor:'#f5f5f4',
      tertiaryColor:'#231f1d', tertiaryBorderColor:'#a8a29e', tertiaryTextColor:'#f5f5f4',
      lineColor:'#a8a29e', titleColor:'#f5f5f4',
      noteBkgColor:'#231f1d', noteBorderColor:'#a8a29e', noteTextColor:'#d6d3d1',
      clusterBkg:'transparent', clusterBorder:'#57534e',
    } : {
      primaryColor:'#fffdf7', primaryBorderColor:'#57534e', primaryTextColor:'#292524',
      secondaryColor:'#fffdf7', secondaryBorderColor:'#57534e', secondaryTextColor:'#292524',
      tertiaryColor:'#faf7f0', tertiaryBorderColor:'#57534e', tertiaryTextColor:'#292524',
      lineColor:'#78716c', titleColor:'#292524',
      noteBkgColor:'#fef9c3', noteBorderColor:'#a8a29e', noteTextColor:'#57534e',
      clusterBkg:'transparent', clusterBorder:'#d6d3d1',
    },
  };
  return Object.assign(base, sets[preset] || sets.studio);
}

function buildMermaidConfig() {
  const preset = DIAGRAM_PRESETS[diagramStyle.preset] ? diagramStyle.preset : 'studio';
  const look = DIAGRAM_PRESETS[preset].look || 'classic';
  return {
    startOnLoad: false,
    theme: 'base',
    look,
    securityLevel: 'loose',
    flowchart: { useMaxWidth: true, htmlLabels: true, curve: diagramStyle.curve || 'basis', padding: 18, nodeSpacing: 50, rankSpacing: 58 },
    sequence: { useMaxWidth: true },
    themeVariables: Object.assign({ darkMode }, presetVars(preset, darkMode)),
  };
}

function applyMermaidConfig() {
  mermaid.initialize(buildMermaidConfig());
}

function applyTheme() {
  document.documentElement.setAttribute('data-theme', darkMode ? 'dark' : 'light');
  // theme-btn icon (sun/moon) is swapped purely via CSS on [data-theme]
  applyMermaidConfig();
}

// --- Diagram style controls ---
function setDiagramPreset(key) {
  if (!DIAGRAM_PRESETS[key]) return;
  diagramStyle.preset = key;
  persistDiagramStyle();
  applyMermaidConfig();
  renderPreview();
  updateStyleUI();
}

function setCurve(key) {
  diagramStyle.curve = key;
  persistDiagramStyle();
  applyMermaidConfig();
  renderPreview();
  updateStyleUI();
}

function setDirection(dir) {
  const code = cmEditor ? cmEditor.getValue() : (document.getElementById('code-editor').value || '');
  const next = code.replace(/^(\s*(?:flowchart|graph)\s+)(TB|TD|BT|RL|LR)\b/m, (m, p1) => p1 + dir);
  if (next === code) { toast('当前图表类型不支持方向调整'); return; }
  if (cmEditor) cmEditor.setValue(next); else document.getElementById('code-editor').value = next;
  renderPreview();
  saveDraft();
}

function updateStyleUI() {
  document.querySelectorAll('#style-menu [data-preset]').forEach(b => b.classList.toggle('active', b.dataset.preset === diagramStyle.preset));
  document.querySelectorAll('#style-menu [data-curve]').forEach(b => b.classList.toggle('active', b.dataset.curve === (diagramStyle.curve || 'basis')));
}

function toggleStyleMenu(e) {
  if (e) e.stopPropagation();
  const menu = document.getElementById('style-menu');
  if (!menu) return;
  const open = menu.style.display === 'block';
  menu.style.display = open ? 'none' : 'block';
  if (!open) {
    updateStyleUI();
    setTimeout(() => {
      document.addEventListener('click', function closer(ev) {
        if (!menu.contains(ev.target)) { menu.style.display = 'none'; document.removeEventListener('click', closer); }
      });
    }, 0);
  }
}

function toggleTheme() {
  darkMode = !darkMode;
  localStorage.setItem('ms_dark_mode', darkMode);
  applyTheme();
  // Update CodeMirror theme
  if (cmEditor) {
    cmEditor.setOption('theme', darkMode ? 'material-darker' : 'default');
  }
  // Re-render preview with new theme
  renderPreview();
}

// --- CodeMirror (#1) ---
let cmEditor = null;

function initCodeMirror() {
  const textarea = document.getElementById('code-editor');
  if (typeof CodeMirror === 'undefined') return;

  cmEditor = CodeMirror.fromTextArea(textarea, {
    mode: 'markdown',
    theme: darkMode ? 'material-darker' : 'default',
    lineNumbers: true,
    matchBrackets: true,
    autoCloseBrackets: true,
    tabSize: 2,
    indentWithTabs: false,
    lineWrapping: true,
    undoDepth: 0, // Disable CM undo - we use our own stack (#4/#5 conflict fix)
    placeholder: 'Enter Mermaid diagram code here...',
  });

  cmEditor.setSize('100%', '100%');

  cmEditor.on('change', () => {
    if (!skipUndoCapture) captureUndo();
    const countEl = document.getElementById('char-count');
    if (countEl) countEl.textContent = `${cmEditor.getValue().length} chars`;
    clearTimeout(renderTimeout);
    renderTimeout = setTimeout(() => {
      renderPreview();
      saveDraft();
    }, 500);
  });
}

// --- Auto-save / localStorage draft (#3) ---
function saveDraft() {
  const code = cmEditor ? cmEditor.getValue() : document.getElementById('code-editor').value;
  const name = document.getElementById('diagram-name').value;
  if (code || name) {
    localStorage.setItem('ms_draft', JSON.stringify({
      code,
      name,
      diagramId: currentDiagramId,
      savedAt: Date.now()
    }));
    const indicator = document.getElementById('draft-indicator');
    if (indicator) indicator.style.display = 'inline';
  }
}

function loadDraft() {
  const raw = localStorage.getItem('ms_draft');
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function clearDraft() {
  localStorage.removeItem('ms_draft');
  const indicator = document.getElementById('draft-indicator');
  if (indicator) indicator.style.display = 'none';
}

// --- Init ---
applyTheme();

// --- WebSocket ---
const socket = (() => {
  let ws = null;
  const handlers = {};
  const wrapper = {
    auth: { token: getToken() },
    connected: false,
    on(event, fn) {
      if (!handlers[event]) handlers[event] = [];
      handlers[event].push(fn);
    },
    connect() {
      if (ws) { try { ws.close(); } catch {} }
      const token = wrapper.auth.token || getToken();
      if (!token) return wrapper;
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(`${proto}//${location.host}/ws?token=${encodeURIComponent(token)}`);
      ws.onopen = () => {
        wrapper.connected = true;
        (handlers['connect'] || []).forEach(fn => fn());
      };
      ws.onmessage = (e) => {
        try {
          const msg = JSON.parse(e.data);
          if (msg.event && handlers[msg.event]) {
            handlers[msg.event].forEach(fn => fn(msg.data));
          }
        } catch {}
      };
      ws.onerror = () => {
        (handlers['connect_error'] || []).forEach(fn => fn(new Error('WebSocket error')));
      };
      ws.onclose = () => {
        wrapper.connected = false;
        (handlers['disconnect'] || []).forEach(fn => fn());
      };
      return wrapper;
    },
    disconnect() {
      if (ws) { try { ws.close(); } catch {} ws = null; }
      wrapper.connected = false;
      return wrapper;
    },
  };
  return wrapper;
})();

socket.on('connect', () => {
  console.log('🔌 WebSocket connected');
});

// --- Workspace info ---
let currentWorkspace = '';

function displayWorkspace(ws) {
  return ws ? ws.replace(/^user-/, '') : ws;
}

socket.on('workspace:info', (data) => {
  currentWorkspace = data.workspace || '';
  const badge = document.getElementById('workspace-badge');
  if (badge && currentWorkspace) {
    badge.textContent = displayWorkspace(currentWorkspace);
    badge.style.display = 'inline-flex';
  }
});

async function loadWorkspaceInfo() {
  const result = await api('/workspace');
  if (result && result.workspace) {
    currentWorkspace = result.workspace;
    const badge = document.getElementById('workspace-badge');
    if (badge) {
      badge.textContent = displayWorkspace(currentWorkspace);
      badge.style.display = 'inline-flex';
    }
  }
}

socket.on('connect_error', (error) => {
  console.error('🔌 WebSocket connection error:', error.message);
});

socket.on('diagram:created', (data) => {
  showNotification(`New diagram · ${data.name}`);
  loadDiagrams();
  if (liveMode) {
    loadDiagramWithAnimation(data.id);
  }
});

socket.on('diagram:updated', (data) => {
  showNotification(`Updated · ${data.name}`);
  loadDiagrams();
  if (currentDiagramId === data.id) {
    if (cmEditor) cmEditor.setValue(data.code);
    else document.getElementById('code-editor').value = data.code;
    if (data.name) document.getElementById('diagram-name').value = data.name;
    renderPreviewWithAnimation();
  } else if (liveMode) {
    loadDiagramWithAnimation(data.id);
  }
});

socket.on('diagram:deleted', (data) => {
  showNotification(`Diagram deleted`);
  loadDiagrams();
  if (currentDiagramId === data.id) {
    currentDiagramId = null;
    document.getElementById('diagram-name').value = '';
    if (cmEditor) cmEditor.setValue('');
    else document.getElementById('code-editor').value = '';
    document.getElementById('preview').innerHTML = `
      <div class="empty-state">
        <div class="empty-state-icon"><svg class="icn" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="7" height="5" rx="1"/><rect x="14" y="4" width="7" height="5" rx="1"/><rect x="8.5" y="15" width="7" height="5" rx="1"/><path d="M6.5 9v3a2 2 0 0 0 2 2h3.5M17.5 9v3a2 2 0 0 1-2 2H12"/></svg></div>
        <h3>Start creating</h3>
        <p>Write Mermaid code on the left or pick a template to begin</p>
      </div>`;
    location.hash = '';
  }
});

socket.on('disconnect', () => {
  console.log('🔌 WebSocket disconnected');
});

// --- Notification ---
function showNotification(msg, duration = 3000) {
  const existing = document.querySelector('.live-notification');
  if (existing) existing.remove();

  const el = document.createElement('div');
  el.className = 'live-notification';
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => {
    el.style.animation = 'slideOut 0.3s ease-out forwards';
    setTimeout(() => el.remove(), 300);
  }, duration);
}

// --- Live Mode ---
function toggleLiveMode() {
  liveMode = !liveMode;
  const btn = document.getElementById('live-btn');
  const body = document.body;

  if (liveMode) {
    btn.classList.add('active');
    btn.textContent = '📡 Live ON';
    body.classList.add('live-mode');
    showNotification('📡 Live mode enabled - auto-tracking diagram changes');
  } else {
    btn.classList.remove('active');
    btn.textContent = '📡 Live';
    body.classList.remove('live-mode');
    showNotification('📡 Live mode disabled');
  }
}

// --- Animated rendering ---
async function renderPreviewWithAnimation() {
  const container = document.querySelector('.preview-container');

  container.classList.add('updating');
  container.classList.remove('updated');

  await new Promise(r => setTimeout(r, 300));
  await renderPreview();
  applyMermaidAnimations();

  container.classList.remove('updating');
  container.classList.add('updated');
  setTimeout(() => container.classList.remove('updated'), 500);
}

async function loadDiagramWithAnimation(id) {
  const container = document.querySelector('.preview-container');
  container.classList.add('updating');
  await new Promise(r => setTimeout(r, 300));

  const diagram = await api(`/diagrams/${id}`);
  if (diagram.error) {
    container.classList.remove('updating');
    return;
  }

  currentDiagramId = diagram.id;
  document.getElementById('diagram-name').value = diagram.name;
  if (cmEditor) cmEditor.setValue(diagram.code);
  else document.getElementById('code-editor').value = diagram.code;
  location.hash = `#/diagram/${id}`;

  await renderPreview();
  applyMermaidAnimations();

  container.classList.remove('updating');
  container.classList.add('updated');
  setTimeout(() => container.classList.remove('updated'), 500);

  highlightActive();
}

function applyMermaidAnimations() {
  const preview = document.getElementById('preview');
  const svg = preview.querySelector('svg');
  if (!svg) return;

  const nodes = svg.querySelectorAll('.node');
  const edges = svg.querySelectorAll('.edgePath path');
  const labels = svg.querySelectorAll('.edgeLabel, .nodeLabel');
  const totalElements = nodes.length + edges.length + labels.length;
  if (totalElements === 0) return;

  const TOTAL_DURATION = 1.0;
  const nodeDelay = totalElements > 1 ? TOTAL_DURATION / totalElements : 0;
  let idx = 0;

  nodes.forEach((node) => {
    const delay = idx * nodeDelay;
    node.style.opacity = '0';
    node.style.transform = 'scale(0)';
    node.style.transformOrigin = 'center center';
    node.style.transformBox = 'fill-box';
    node.style.animation = `nodePopIn 0.35s ease-out ${delay}s forwards`;
    idx++;
  });

  edges.forEach((edge) => {
    const delay = idx * nodeDelay;
    const length = edge.getTotalLength ? edge.getTotalLength() : 1000;
    edge.style.strokeDasharray = length;
    edge.style.strokeDashoffset = length;
    edge.style.animation = `edgeDrawIn 0.4s ease-out ${delay}s forwards`;
    idx++;
  });

  labels.forEach((label) => {
    const delay = idx * nodeDelay;
    label.style.opacity = '0';
    label.style.animation = `labelFadeIn 0.25s ease-out ${delay}s forwards`;
    idx++;
  });
}

document.addEventListener('DOMContentLoaded', async () => {
  await checkAuthSetup();
  initCodeMirror();
  loadDiagrams();
  loadTemplates();
  loadWorkspaceInfo();
  setupEditor();
  handleRoute();
  window.addEventListener('hashchange', handleRoute);

  // Restore draft (#3)
  const draft = loadDraft();
  if (draft && !location.hash.match(/#\/diagram\/.+/) && draft.code) {
    if (cmEditor) cmEditor.setValue(draft.code);
    else document.getElementById('code-editor').value = draft.code;
    if (draft.name) document.getElementById('diagram-name').value = draft.name;
    if (draft.diagramId) currentDiagramId = draft.diagramId;
    renderPreview();
    toast('Draft restored');
  }

  // Initialize undo stack
  captureUndo();
});

// --- Routing ---
function handleRoute() {
  const hash = location.hash;
  const match = hash.match(/#\/diagram\/(.+)/);
  if (match) {
    loadDiagram(match[1]);
  }
}

// --- API ---
async function api(path, opts = {}) {
  const token = getToken();
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  try {
    const res = await fetch(`/api${path}`, {
      headers,
      ...opts,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });

    if (res.status === 401) {
      showAuthModal();
      return { error: 'Unauthorized' };
    }

    return res.json();
  } catch (e) {
    console.error('API error:', e);
    toast('Network error', 'error');
    return { error: e.message };
  }
}

async function loadDiagrams() {
  const result = await api('/diagrams');
  if (Array.isArray(result)) {
    diagrams = result;
    renderDiagramList();
  }
}

async function loadTemplates() {
  const result = await api('/templates');
  if (result && !result.error) {
    templates = result;
    renderTemplates();
    renderTypeSelector();
  }
}

async function loadDiagram(id) {
  const diagram = await api(`/diagrams/${id}`);
  if (diagram.error) {
    toast('Diagram not found', 'error');
    return;
  }
  currentDiagramId = diagram.id;
  msNodeOverrides = {};
  document.getElementById('diagram-name').value = diagram.name;
  if (cmEditor) cmEditor.setValue(diagram.code);
  else document.getElementById('code-editor').value = diagram.code;
  location.hash = `#/diagram/${id}`;
  clearDraft();
  renderPreview();
  highlightActive();
  // Reset undo stack for new diagram
  undoStack = [diagram.code];
  redoStack = [];
}

async function saveDiagram() {
  const name = document.getElementById('diagram-name').value || 'Untitled';
  const code = cmEditor ? cmEditor.getValue() : document.getElementById('code-editor').value;

  if (!code.trim()) {
    toast('Please enter some diagram code', 'error');
    return;
  }

  if (currentDiagramId) {
    await api(`/diagrams/${currentDiagramId}`, {
      method: 'PUT',
      body: { name, code },
    });
    toast('Saved ✓');
  } else {
    const result = await api('/diagrams', {
      method: 'POST',
      body: { name, type: detectType(code), code },
    });
    currentDiagramId = result.id;
    location.hash = `#/diagram/${result.id}`;
    toast('Created ✓');
  }
  clearDraft();
  loadDiagrams();
}

async function deleteDiagramById(id) {
  if (!confirm('Delete this diagram?')) return;
  await api(`/diagrams/${id}`, { method: 'DELETE' });
  if (currentDiagramId === id) {
    currentDiagramId = null;
    document.getElementById('diagram-name').value = '';
    if (cmEditor) cmEditor.setValue('');
    else document.getElementById('code-editor').value = '';
    document.getElementById('preview').innerHTML = `
      <div class="empty-state">
        <div class="empty-state-icon"><svg class="icn" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="7" height="5" rx="1"/><rect x="14" y="4" width="7" height="5" rx="1"/><rect x="8.5" y="15" width="7" height="5" rx="1"/><path d="M6.5 9v3a2 2 0 0 0 2 2h3.5M17.5 9v3a2 2 0 0 1-2 2H12"/></svg></div>
        <h3>Start creating</h3>
        <p>Write Mermaid code on the left or pick a template to begin</p>
      </div>`;
    location.hash = '';
  }
  loadDiagrams();
  toast('Deleted');
}

// --- Rendering ---
async function renderPreview() {
  const code = cmEditor ? cmEditor.getValue().trim() : document.getElementById('code-editor').value.trim();
  const preview = document.getElementById('preview');
  const errorEl = document.getElementById('error-display');
  const timeEl = document.getElementById('render-time');

  if (!code) {
    preview.innerHTML = `
      <div class="empty-state">
        <div class="empty-state-icon"><svg class="icn" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="7" height="5" rx="1"/><rect x="14" y="4" width="7" height="5" rx="1"/><rect x="8.5" y="15" width="7" height="5" rx="1"/><path d="M6.5 9v3a2 2 0 0 0 2 2h3.5M17.5 9v3a2 2 0 0 1-2 2H12"/></svg></div>
        <h3>Start creating</h3>
        <p>Write Mermaid code, pick a template, or let AI draw it for you</p>
        <button class="btn btn-accent empty-ai-cta" onclick="focusAi()"><svg aria-hidden="true" class="icn icn-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9z"/></svg>用 AI 生成</button>
      </div>`;
    errorEl.style.display = 'none';
    return;
  }

  if (typeof mermaid === 'undefined') return;

  const currentRenderId = ++latestRenderId;
  const start = performance.now();
  try {
    renderCounter++;
    const renderId = `mermaid-preview-${renderCounter}`;
    const { svg } = await mermaid.render(renderId, code);
    // Only update if this is still the latest render request (race condition fix)
    if (currentRenderId !== latestRenderId) return;
    preview.innerHTML = svg;
    errorEl.style.display = 'none';
    if (typeof attachNodeHandlers === 'function') attachNodeHandlers();
    const ms = (performance.now() - start).toFixed(0);
    timeEl.textContent = `${ms}ms`;
  } catch (e) {
    if (currentRenderId !== latestRenderId) return;
    errorEl.textContent = e.message || 'Syntax error';
    errorEl.style.display = 'block';
    timeEl.textContent = '';
    renderCounter++;
  }
}

// --- Diagram list with search (#5) ---
function filterDiagrams() {
  renderDiagramList();
}

function renderDiagramList() {
  const list = document.getElementById('diagram-list');
  const searchInput = document.getElementById('diagram-search');
  const query = searchInput ? searchInput.value.toLowerCase().trim() : '';

  let filtered = diagrams;
  if (query) {
    filtered = diagrams.filter(d =>
      d.name.toLowerCase().includes(query) ||
      (typeNames[d.type] || d.type).toLowerCase().includes(query)
    );
  }

  if (!filtered.length) {
    list.innerHTML = `
      <div class="empty-state" style="padding:32px 16px">
        <div class="empty-state-icon">${query
          ? '<svg class="icn" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg>'
          : '<svg class="icn" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>'}</div>
        <p style="font-size:13px">${query ? 'No matching diagrams found' : 'No diagrams yet — create one to get started'}</p>
      </div>`;
    return;
  }

  list.innerHTML = filtered.map(d => `
    <div class="diagram-item ${d.id === currentDiagramId ? 'active' : ''}" data-id="${escHtml(d.id)}">
      <div class="diagram-item-info">
        <div class="diagram-item-name">${escHtml(d.name)}</div>
        <div class="diagram-item-meta">${timeAgo(d.updatedAt)}</div>
      </div>
      <span class="diagram-item-type">${typeIcons[d.type] || DEFAULT_TYPE_ICON} ${typeNames[d.type] || d.type}</span>
      <div class="diagram-item-actions">
        <button class="btn btn-sm btn-danger btn-icon diagram-delete-btn" title="Delete" aria-label="Delete">
          <svg class="icn" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2m2 0v12a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7"/><path d="M10 11v6M14 11v6"/></svg>
        </button>
      </div>
    </div>
  `).join('');

  // Attach event listeners safely (XSS fix - no inline onclick)
  list.querySelectorAll('.diagram-item').forEach(el => {
    const id = el.dataset.id;
    el.addEventListener('click', () => loadDiagram(id));
    const delBtn = el.querySelector('.diagram-delete-btn');
    if (delBtn) {
      delBtn.addEventListener('click', (e) => { e.stopPropagation(); deleteDiagramById(id); });
    }
  });
}

function highlightActive() {
  document.querySelectorAll('.diagram-item').forEach(el => {
    el.classList.toggle('active', el.onclick?.toString().includes(currentDiagramId));
  });
  renderDiagramList();
}

function renderTemplates() {
  const grid = document.getElementById('template-grid');
  grid.innerHTML = Object.entries(templates).map(([key, t]) => `
    <div class="template-card" onclick="useTemplate('${key}')">
      <div class="template-card-icon">${typeIcons[key] || DEFAULT_TYPE_ICON}</div>
      <div class="template-card-name">${t.name}</div>
    </div>
  `).join('');
}

function renderTypeSelector() {
  const sel = document.getElementById('type-selector');
  sel.innerHTML = Object.entries(typeNames).map(([key, name]) => `
    <button class="btn ${key === selectedType ? 'active' : ''}" onclick="selectType('${key}')">${typeIcons[key]} ${name}</button>
  `).join('');
}

// --- Actions ---
function useTemplate(key) {
  const t = templates[key];
  if (!t) return;
  currentDiagramId = null;
  msNodeOverrides = {};
  document.getElementById('diagram-name').value = t.name;
  if (cmEditor) cmEditor.setValue(t.code);
  else document.getElementById('code-editor').value = t.code;
  location.hash = '';
  renderPreview();
  switchTab('diagrams');
  toast(`Loaded template: ${t.name}`);
  undoStack = [t.code];
  redoStack = [];
}

function selectType(type) {
  selectedType = type;
  renderTypeSelector();
}

function showNewDiagramModal() {
  document.getElementById('new-name').value = '';
  selectedType = 'flowchart';
  renderTypeSelector();
  document.getElementById('new-modal').style.display = 'flex';
  document.getElementById('new-name').focus();
}

async function createNewDiagram() {
  const name = document.getElementById('new-name').value || 'Untitled';
  const t = templates[selectedType];
  const code = t ? t.code : 'flowchart TD\n    A[Start] --> B[End]';

  const result = await api('/diagrams', {
    method: 'POST',
    body: { name, type: selectedType, code },
  });

  closeModal('new-modal');
  currentDiagramId = result.id;
  document.getElementById('diagram-name').value = name;
  if (cmEditor) cmEditor.setValue(code);
  else document.getElementById('code-editor').value = code;
  location.hash = `#/diagram/${result.id}`;
  renderPreview();
  loadDiagrams();
  clearDraft();
  toast('Created ✓');
  undoStack = [code];
  redoStack = [];
}

function showShareModal() {
  if (!currentDiagramId) {
    toast('Save the diagram first', 'error');
    return;
  }
  const url = `${location.origin}/#/diagram/${currentDiagramId}`;
  document.getElementById('share-url').value = url;
  document.getElementById('share-modal').style.display = 'flex';
}

function copyShareLink() {
  const input = document.getElementById('share-url');
  input.select();
  navigator.clipboard.writeText(input.value);
  toast('Link copied ✓');
}

async function exportSVG() {
  const svg = document.querySelector('#preview svg');
  if (!svg) { toast('Nothing to export', 'error'); return; }
  const blob = new Blob([svg.outerHTML], { type: 'image/svg+xml' });
  downloadBlob(blob, `${document.getElementById('diagram-name').value || 'diagram'}.svg`);
  toast('SVG exported ✓');
}

async function exportPNG() {
  const svg = document.querySelector('#preview svg');
  if (!svg) { toast('Nothing to export', 'error'); return; }

  const canvas = document.createElement('canvas');
  const bbox = svg.getBoundingClientRect();
  const scale = 2;
  canvas.width = bbox.width * scale;
  canvas.height = bbox.height * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);

  const img = new Image();
  const svgData = new XMLSerializer().serializeToString(svg);
  const svgBlob = new Blob([svgData], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);

  img.onload = () => {
    ctx.fillStyle = darkMode ? '#1a1d23' : '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, bbox.width, bbox.height);
    URL.revokeObjectURL(url);
    canvas.toBlob(blob => {
      downloadBlob(blob, `${document.getElementById('diagram-name').value || 'diagram'}.png`);
      toast('PNG exported ✓');
    });
  };
  img.src = url;
}

// --- Batch export (#13) ---
async function batchExport() {
  const result = await api('/diagrams/batch/export');
  if (!result || result.error || !result.length) {
    toast('No diagrams to export', 'error');
    return;
  }

  // Export all as a JSON file containing all diagram codes
  const exportData = result.map(d => ({
    name: d.name,
    type: d.type,
    code: d.code,
  }));
  const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
  downloadBlob(blob, `mermaid-studio-export-${new Date().toISOString().slice(0, 10)}.json`);
  toast(`Exported ${result.length} diagrams ✓`);
}

function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

// --- Version history (#12) ---
async function showVersionsModal() {
  if (!currentDiagramId) {
    toast('Save the diagram first', 'error');
    return;
  }
  const versions = await api(`/diagrams/${currentDiagramId}/versions`);
  const list = document.getElementById('versions-list');

  if (!versions.length) {
    list.innerHTML = '<p style="color:var(--text-muted);font-size:13px">No version history yet.</p>';
  } else {
    list.innerHTML = versions.map(v => {
      const display = v.timestamp.replace(/T/, ' ').replace(/Z\.json$/, '').replace(/-/g, (m, i) => i > 9 ? ':' : '-');
      return `
        <div class="version-item">
          <span class="version-time">${escHtml(display)}</span>
          <button class="btn btn-sm btn-accent" data-file="${escHtml(v.file)}">Restore</button>
        </div>`;
    }).join('');

    // Attach restore handlers safely
    list.querySelectorAll('.version-item button[data-file]').forEach(btn => {
      btn.addEventListener('click', () => restoreVersion(btn.dataset.file));
    });
  }

  document.getElementById('versions-modal').style.display = 'flex';
}

async function restoreVersion(file) {
  if (!confirm('Restore this version? Current changes will be saved as a new version.')) return;
  const result = await api(`/diagrams/${currentDiagramId}/restore/${file}`, { method: 'POST' });
  if (result.error) {
    toast('Failed to restore', 'error');
    return;
  }
  if (cmEditor) cmEditor.setValue(result.code);
  else document.getElementById('code-editor').value = result.code;
  if (result.name) document.getElementById('diagram-name').value = result.name;
  renderPreview();
  closeModal('versions-modal');
  toast('Version restored ✓');
}

// --- Modal helpers ---
function closeModal(id) {
  document.getElementById(id).style.display = 'none';
}

function getOpenModal() {
  const modals = ['share-modal', 'new-modal', 'versions-modal', 'shortcuts-modal', 'mcp-modal', 'auth-modal', 'password-modal'];
  for (const id of modals) {
    const el = document.getElementById(id);
    if (el && el.style.display !== 'none' && el.style.display !== '') return id;
  }
  return null;
}

// --- Editor setup ---
function setupEditor() {
  const editor = document.getElementById('code-editor');
  const countEl = document.getElementById('char-count');

  // If CodeMirror is active, the textarea is hidden
  if (cmEditor) {
    if (countEl) countEl.textContent = `${cmEditor.getValue().length} chars`;
    return;
  }

  editor.addEventListener('input', () => {
    if (countEl) countEl.textContent = `${editor.value.length} chars`;
    captureUndo();
    clearTimeout(renderTimeout);
    renderTimeout = setTimeout(() => {
      renderPreview();
      saveDraft();
    }, 500);
  });

  // Tab key support
  editor.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const start = editor.selectionStart;
      const end = editor.selectionEnd;
      editor.value = editor.value.substring(0, start) + '  ' + editor.value.substring(end);
      editor.selectionStart = editor.selectionEnd = start + 2;
      editor.dispatchEvent(new Event('input'));
    }
  });

  // Divider drag
  const divider = document.getElementById('divider');
  const editorPane = document.getElementById('editor-pane');
  const previewPane = document.getElementById('preview-pane');

  let isDragging = false;
  divider.addEventListener('mousedown', () => { isDragging = true; });
  document.addEventListener('mousemove', (e) => {
    if (!isDragging) return;
    const container = document.querySelector('.split-pane');
    const rect = container.getBoundingClientRect();
    const pct = ((e.clientX - rect.left) / rect.width) * 100;
    if (pct > 20 && pct < 80) {
      editorPane.style.flex = `0 0 ${pct}%`;
      previewPane.style.flex = '1';
    }
  });
  document.addEventListener('mouseup', () => { isDragging = false; });
}

// --- Keyboard shortcuts (#15) ---
document.addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;

  // Esc to close modals
  if (e.key === 'Escape') {
    const modal = getOpenModal();
    if (modal) {
      closeModal(modal);
      e.preventDefault();
      return;
    }
  }

  // Don't handle shortcuts when typing in inputs (except CodeMirror)
  const tag = e.target.tagName;
  const isInput = (tag === 'INPUT' || tag === 'TEXTAREA') && !e.target.closest('.CodeMirror');

  if (mod && e.key === 's') {
    e.preventDefault();
    saveDiagram();
    return;
  }

  if (mod && e.key === 'n') {
    e.preventDefault();
    showNewDiagramModal();
    return;
  }

  if (mod && e.key === 'e') {
    e.preventDefault();
    exportSVG();
    return;
  }

  if (mod && e.key === '/') {
    e.preventDefault();
    toggleSidebar();
    return;
  }

  if (mod && e.key === 'd') {
    e.preventDefault();
    toggleTheme();
    return;
  }

  // Ctrl/Cmd+G to focus the AI assistant
  if (mod && (e.key === 'g' || e.key === 'G')) {
    e.preventDefault();
    focusAi();
    return;
  }

  // ? to show shortcuts (only when not in input)
  if (e.key === '?' && !isInput && !e.target.closest('.CodeMirror')) {
    document.getElementById('shortcuts-modal').style.display = 'flex';
    return;
  }
});

// --- UI helpers ---
function switchTab(tab) {
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === tab));
  document.getElementById('diagrams-tab').style.display = tab === 'diagrams' ? 'block' : 'none';
  document.getElementById('templates-tab').style.display = tab === 'templates' ? 'block' : 'none';
  // Hide search when on templates tab
  const searchEl = document.querySelector('.sidebar-search');
  if (searchEl) searchEl.style.display = tab === 'diagrams' ? 'block' : 'none';
}

function toggleSidebar() {
  document.getElementById('sidebar').classList.toggle('collapsed');
}

function detectType(code) {
  const first = code.trim().split('\n')[0].toLowerCase();
  if (first.startsWith('flowchart') || first.startsWith('graph')) return 'flowchart';
  if (first.startsWith('sequencediagram')) return 'sequence';
  if (first.startsWith('statediagram')) return 'stateDiagram';
  if (first.startsWith('classdiagram')) return 'classDiagram';
  if (first.startsWith('gantt')) return 'gantt';
  if (first.startsWith('erdiagram')) return 'erDiagram';
  if (first.startsWith('pie')) return 'pie';
  if (first.startsWith('mindmap')) return 'mindmap';
  if (code.includes('subgraph')) return 'swimlane';
  return 'flowchart';
}

function showTokenSettings() {
  showMcpConfigModal();
}

function toast(msg, type = 'success') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 3000);
}

function escHtml(str) {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function timeAgo(date) {
  const diff = Date.now() - new Date(date).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

// --- Interactive AI editor (MiniMax M3) ---
let aiHistory = [];         // recent user instructions, for context
let aiSelectedNode = null;  // { id, label } when a node is selected
let aiBusy = false;

function aiSparkSvg() {
  return '<svg class="icn" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9z"/><path d="M18.5 13.3l.7 1.9 1.9.7-1.9.7-.7 1.9-.7-1.9-1.9-.7 1.9-.7z"/></svg>';
}

// Validate Mermaid code with the real renderer before applying AI output.
async function validateMermaid(code) {
  if (!code || typeof mermaid === 'undefined' || !mermaid.parse) return { ok: !!code };
  try {
    const r = await mermaid.parse(code, { suppressErrors: true });
    return { ok: r !== false };
  } catch (e) {
    const msg = (e && e.message) ? String(e.message).split('\n')[0].slice(0, 200) : 'syntax error';
    return { ok: false, error: msg };
  }
}

function switchSide(side) {
  document.querySelectorAll('.side-tab').forEach(t => t.classList.toggle('active', t.dataset.side === side));
  const ai = document.getElementById('ai-pane');
  const code = document.getElementById('code-view');
  if (ai) ai.style.display = side === 'ai' ? 'flex' : 'none';
  if (code) code.style.display = side === 'code' ? 'flex' : 'none';
  if (side === 'code' && cmEditor) setTimeout(() => cmEditor.refresh(), 0);
}

function focusAi() {
  switchSide('ai');
  setTimeout(() => { const i = document.getElementById('ai-input'); if (i) i.focus(); }, 0);
}

function autoGrowAi(el) {
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = Math.min(el.scrollHeight, 148) + 'px';
}

function aiExample(text) {
  const i = document.getElementById('ai-input');
  if (i) { i.value = text; autoGrowAi(i); i.focus(); }
}

function renderAiWelcome() {
  const m = document.getElementById('ai-messages');
  if (!m) return;
  m.innerHTML = `
    <div class="ai-welcome">
      <div class="ai-welcome-icon">${aiSparkSvg()}</div>
      <h4>用 AI 画图 &amp; 改图</h4>
      <p>用一句话描述你想要的图表，AI 帮你画。生成后点击图中任意节点即可继续修改。</p>
      <div class="ai-examples">
        <button class="ai-chip" onclick="aiExample('用户注册并登录的流程图')">用户登录流程</button>
        <button class="ai-chip" onclick="aiExample('电商下单到发货的时序图')">下单时序图</button>
        <button class="ai-chip" onclick="aiExample('订单状态机：待支付、已支付、已发货、已完成')">订单状态机</button>
        <button class="ai-chip" onclick="aiExample('博客系统的数据库 ER 图')">数据库 ER 图</button>
      </div>
    </div>`;
}

function newAiChat() {
  aiHistory = [];
  msNodeOverrides = {};
  clearAiNode();
  renderAiWelcome();
  focusAi();
}

function clearAiNode() {
  aiSelectedNode = null;
  const chip = document.getElementById('ai-node-chip');
  if (chip) chip.style.display = 'none';
  document.querySelectorAll('#preview .ms-node-sel').forEach(n => n.classList.remove('ms-node-sel'));
  const i = document.getElementById('ai-input');
  if (i) i.placeholder = '描述要画的图，或点击节点修改…';
}

function appendAiMsg(role, text, extra) {
  const m = document.getElementById('ai-messages');
  if (!m) return null;
  const welcome = m.querySelector('.ai-welcome');
  if (welcome) welcome.remove();
  const el = document.createElement('div');
  el.className = 'ai-msg ' + role + (extra ? ' ' + extra : '');
  if (extra === 'thinking') {
    el.innerHTML = '<span>正在生成</span><span class="ai-dots"><i></i><i></i><i></i></span>';
  } else {
    el.textContent = text;
  }
  m.appendChild(el);
  m.scrollTop = m.scrollHeight;
  return el;
}

// Make rendered diagram nodes clickable for targeted AI edits.
function attachNodeHandlers() {
  const preview = document.getElementById('preview');
  const svg = preview && preview.querySelector('svg');
  if (!svg) return;
  const nodes = svg.querySelectorAll('.node, .statediagram-state, .actor, .er.entityBox, .classGroup');
  nodes.forEach(node => {
    if (node.__msWired) return;
    node.__msWired = true;
    node.style.cursor = 'pointer';
    node.addEventListener('click', (e) => {
      e.stopPropagation();
      if (node.__justDragged) { node.__justDragged = false; return; }  // a drag, not a click
      const label = (node.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 60);
      const id = node.id || label;
      selectAiNode({ id, label: label || id }, node);
    });
  });
  if (typeof setupNodeDrag === 'function') setupNodeDrag();
}

// --- Free node dragging: reposition nodes + re-route their edges ---
let msNodeOverrides = {};

function nodeLogicalId(n) {
  if (!n.id) return null;
  const m = n.id.match(/flowchart-(.+?)-\d+$/) || n.id.match(/-([A-Za-z0-9_]+)-\d+$/);
  return m ? m[1] : n.id;
}
function getTranslate(n) {
  const m = (n.getAttribute('transform') || '').match(/translate\(\s*([-\d.]+)[ ,]+([-\d.]+)/);
  return m ? { x: parseFloat(m[1]), y: parseFloat(m[2]) } : { x: 0, y: 0 };
}
function setTranslate(n, x, y) { n.setAttribute('transform', `translate(${x}, ${y})`); }
function pathCoords(d) {
  const out = []; const re = /(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/g; let m;
  while ((m = re.exec(d || ''))) out.push({ x: parseFloat(m[1]), y: parseFloat(m[2]) });
  return out;
}
function nearestId(centers, pt) {
  let best = null, bd = Infinity;
  for (const id in centers) { const c = centers[id]; const d = (c.x - pt.x) ** 2 + (c.y - pt.y) ** 2; if (d < bd) { bd = d; best = id; } }
  return best;
}
function borderPoint(c, half, toward) {
  const dx = toward.x - c.x, dy = toward.y - c.y;
  if (!dx && !dy) return { x: c.x, y: c.y };
  const sx = dx !== 0 ? half.w / Math.abs(dx) : Infinity;
  const sy = dy !== 0 ? half.h / Math.abs(dy) : Infinity;
  const s = Math.min(sx, sy, 1);
  return { x: c.x + dx * s, y: c.y + dy * s };
}

function setupNodeDrag() {
  const preview = document.getElementById('preview');
  const svg = preview && preview.querySelector('svg');
  if (!svg) return;
  const nodeEls = [...svg.querySelectorAll('.node')];
  if (!nodeEls.length) return;

  const centers = {}, halves = {};
  nodeEls.forEach(n => {
    const id = nodeLogicalId(n); if (!id) return;
    if (msNodeOverrides[id]) setTranslate(n, msNodeOverrides[id].x, msNodeOverrides[id].y);
    centers[id] = getTranslate(n);
    let bb; try { bb = n.getBBox(); } catch (e) { bb = { width: 60, height: 36 }; }
    halves[id] = { w: bb.width / 2 + 2, h: bb.height / 2 + 2 };
  });

  const edges = [];
  svg.querySelectorAll('.edgePaths path, path.flowchart-link, .edgePath path').forEach(e => {
    if (!e.__msOrigD) e.__msOrigD = e.getAttribute('d');
    const pts = pathCoords(e.__msOrigD); if (pts.length < 2) return;
    const src = nearestId(centers, pts[0]);
    const tgt = nearestId(centers, pts[pts.length - 1]);
    if (src && tgt && src !== tgt) edges.push({ el: e, src, tgt });
  });

  function reroute(id) {
    edges.forEach(ed => {
      if (ed.src !== id && ed.tgt !== id) return;
      const a = centers[ed.src], b = centers[ed.tgt];
      if (!a || !b) return;
      const p1 = borderPoint(a, halves[ed.src], b);
      const p2 = borderPoint(b, halves[ed.tgt], a);
      ed.el.setAttribute('d', `M${p1.x},${p1.y} L${p2.x},${p2.y}`);
    });
  }
  // Re-apply routing for any node that already has a stored position.
  Object.keys(msNodeOverrides).forEach(id => { if (centers[id]) reroute(id); });

  nodeEls.forEach(n => {
    const id = nodeLogicalId(n); if (!id || n.__msDrag) return;
    n.__msDrag = true;
    n.style.cursor = 'grab';
    n.addEventListener('mousedown', (ev) => {
      if (ev.button !== 0) return;
      ev.stopPropagation();
      ev.preventDefault();   // stop native text-selection / image-drag from hijacking the drag
      const parentCTM = n.parentNode.getScreenCTM(); if (!parentCTM) return;
      const inv = parentCTM.inverse();
      const toSpace = (cx, cy) => { const pt = svg.createSVGPoint(); pt.x = cx; pt.y = cy; const p = pt.matrixTransform(inv); return { x: p.x, y: p.y }; };
      const start = toSpace(ev.clientX, ev.clientY);
      const base = getTranslate(n);
      let moved = false;
      n.style.cursor = 'grabbing';
      const move = (e2) => {
        const cur = toSpace(e2.clientX, e2.clientY);
        const nx = base.x + (cur.x - start.x), ny = base.y + (cur.y - start.y);
        if (Math.abs(cur.x - start.x) + Math.abs(cur.y - start.y) > 1.5) moved = true;
        setTranslate(n, nx, ny);
        centers[id] = { x: nx, y: ny };
        reroute(id);
      };
      const up = () => {
        document.removeEventListener('mousemove', move);
        document.removeEventListener('mouseup', up);
        n.style.cursor = 'grab';
        if (moved) { const c = getTranslate(n); msNodeOverrides[id] = { x: c.x, y: c.y }; n.__justDragged = true; }
      };
      document.addEventListener('mousemove', move);
      document.addEventListener('mouseup', up);
    });
  });
}

function resetNodeLayout() {
  msNodeOverrides = {};
  renderPreview();
  toast('已重置节点位置');
}

function selectAiNode(node, el) {
  aiSelectedNode = node;
  document.querySelectorAll('#preview .ms-node-sel').forEach(n => n.classList.remove('ms-node-sel'));
  if (el) el.classList.add('ms-node-sel');
  const chip = document.getElementById('ai-node-chip');
  const lbl = document.getElementById('ai-node-label');
  if (lbl) lbl.textContent = node.label || node.id;
  if (chip) chip.style.display = 'flex';
  switchSide('ai');
  const i = document.getElementById('ai-input');
  if (i) { i.placeholder = `修改「${node.label || node.id}」：改文字 / 改形状 / 在后面加一步…`; i.focus(); }
}

async function sendAiMessage() {
  if (aiBusy) return;
  const input = document.getElementById('ai-input');
  const sendBtn = document.getElementById('ai-send');
  const prompt = (input && input.value || '').trim();
  if (!prompt) { if (input) input.focus(); return; }

  appendAiMsg('user', (aiSelectedNode ? `「${aiSelectedNode.label}」 ` : '') + prompt);
  if (input) { input.value = ''; autoGrowAi(input); }
  const thinking = appendAiMsg('assistant', '', 'thinking');

  aiBusy = true;
  if (sendBtn) { sendBtn.disabled = true; sendBtn.classList.add('busy'); }

  const currentCode = cmEditor ? cmEditor.getValue() : (document.getElementById('code-editor').value || '');
  const selectedNode = aiSelectedNode;
  const hadDiagram = !!currentCode.trim();
  try {
    const res = await api('/ai/generate', { method: 'POST', body: { prompt, currentCode, selectedNode, history: aiHistory } });
    if (thinking) thinking.remove();
    if (!res || res.error) { appendAiMsg('assistant', (res && res.error) || '生成失败，请重试。', 'err'); return; }
    let code = (res.code || '').trim();
    if (!code) { appendAiMsg('assistant', 'AI 没有返回图表，请换种描述。', 'err'); return; }

    // Validate before applying — never replace a working diagram with broken code.
    let check = await validateMermaid(code);
    if (!check.ok) {
      const fixing = appendAiMsg('assistant', '正在修复语法', 'thinking');
      try {
        const fix = await api('/ai/generate', { method: 'POST', body: {
          prompt: '上面的 Mermaid 代码无法渲染，错误：' + (check.error || '语法错误') + '。请修正后只返回完整、可直接渲染的 Mermaid 代码，不要解释。',
          currentCode: code, history: aiHistory,
        }});
        if (fix && !fix.error && fix.code) {
          const c2 = fix.code.trim();
          if (c2 && (await validateMermaid(c2)).ok) { code = c2; check = { ok: true }; }
        }
      } catch (_) {}
      if (fixing) fixing.remove();
    }
    if (!check.ok) {
      appendAiMsg('assistant', 'AI 生成的图存在语法问题，已保留当前图。请换个说法再试一次。', 'err');
      return;
    }

    if (!hadDiagram) { currentDiagramId = null; location.hash = ''; }
    if (cmEditor) cmEditor.setValue(code); else document.getElementById('code-editor').value = code;
    undoStack = [code]; redoStack = [];
    renderPreview();
    saveDraft();
    aiHistory.push(prompt);
    if (aiHistory.length > 8) aiHistory = aiHistory.slice(-8);
    appendAiMsg('assistant', hadDiagram ? '已更新图表' : '已生成图表', 'ok');
    clearAiNode();
  } catch (e) {
    if (thinking) thinking.remove();
    appendAiMsg('assistant', '生成失败：' + (e.message || '网络错误'), 'err');
  } finally {
    aiBusy = false;
    if (sendBtn) { sendBtn.disabled = false; sendBtn.classList.remove('busy'); }
  }
}

// Init AI pane: welcome + Enter-to-send
(function () {
  function init() {
    renderAiWelcome();
    const input = document.getElementById('ai-input');
    if (input) input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendAiMessage(); }
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

// --- Modal accessibility: focus trap + restore (a11y) ---
(function () {
  let lastFocused = null;
  const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),textarea:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])';

  function topModal() {
    const open = [...document.querySelectorAll('.modal-overlay')]
      .filter(m => m.offsetParent !== null && getComputedStyle(m).display !== 'none');
    return open[open.length - 1] || null;
  }

  // Remember the last focus outside any modal so we can restore it on close.
  document.addEventListener('focusin', (e) => {
    if (e.target && !e.target.closest('.modal-overlay')) lastFocused = e.target;
  });

  // Trap Tab within the topmost open modal.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const modal = topModal();
    if (!modal) return;
    const items = [...modal.querySelectorAll(FOCUSABLE)].filter(el => el.offsetParent !== null);
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });

  // Restore focus to the triggering element after a modal closes.
  if (typeof window.closeModal === 'function') {
    const _close = window.closeModal;
    window.closeModal = function () {
      const r = _close.apply(this, arguments);
      try { if (lastFocused && document.body.contains(lastFocused)) lastFocused.focus(); } catch (e) {}
      return r;
    };
  }
})();
