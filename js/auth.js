/**
 * auth.js — Система пользователей и прав доступа
 * CNC Plus WPA v3.2 — исправлены: selectLoginUser, afterLogin, saveUserModal
 */

// ─── Роли и права ────────────────────────────────────────────────────────────
const ROLES = {
  admin:      { label: 'Администратор', color: '#e03131', icon: '👑' },
  operator:   { label: 'Оператор',      color: '#2f9e44', icon: '⚙️' },
  accountant: { label: 'Бухгалтер',     color: '#fab005', icon: '💰' },
  viewer:     { label: 'Наблюдатель',   color: '#4dabf7', icon: '👁'  },
};

// Доступные модули по роли — должны совпадать с MODULE_REGISTRY ids
const ROLE_MODULES = {
  admin:      ['machines','floor','calendar','defects','stats','history','tg'],
  operator:   ['machines','defects','history','tg'],
  accountant: ['calendar','stats','history'],
  viewer:     ['machines','history'],
};

const ROLE_PERMISSIONS = {
  admin:      { canEdit: true,  canDelete: true,  canManageUsers: true,  canExport: true,  canTelegram: true,  canTabel: true  },
  operator:   { canEdit: true,  canDelete: false, canManageUsers: false, canExport: true,  canTelegram: true,  canTabel: false },
  accountant: { canEdit: false, canDelete: false, canManageUsers: false, canExport: true,  canTelegram: false, canTabel: true  },
  viewer:     { canEdit: false, canDelete: false, canManageUsers: false, canExport: false, canTelegram: false, canTabel: false },
};

// ─── Сессия ───────────────────────────────────────────────────────────────────
let currentUser = null;

function getUsers() {
  const saved = localStorage.getItem('cnc_users');
  if (saved) {
    try { return JSON.parse(saved); } catch(e) {}
  }
  const defaults = [
    { id: 'u1', name: 'Администратор', role: 'admin',    pin: '0000', createdAt: new Date().toISOString() },
    { id: 'u2', name: 'Оператор №1',   role: 'operator', pin: '1111', createdAt: new Date().toISOString() },
    { id: 'u3', name: 'Наблюдатель',   role: 'viewer',   pin: '2222', createdAt: new Date().toISOString() },
  ];
  saveUsers(defaults);
  return defaults;
}

function saveUsers(users) {
  localStorage.setItem('cnc_users', JSON.stringify(users));
  if (typeof syncStateChanged === 'function') syncStateChanged();
}

function loginWithPin(pin) {
  const user = getUsers().find(u => u.pin === pin.trim());
  if (!user) return false;
  currentUser = user;
  localStorage.setItem('cnc_session', JSON.stringify({ id: user.id, ts: Date.now() }));
  return true;
}

function logout() {
  currentUser = null;
  localStorage.removeItem('cnc_session');
  resetModuleCache(); // FIX: сбрасываем кэш модулей при смене пользователя
  showLoginScreen();
}

function tryRestoreSession() {
  const s = JSON.parse(localStorage.getItem('cnc_session') || 'null');
  if (!s) return false;
  if (Date.now() - s.ts > 24 * 3600 * 1000) {
    localStorage.removeItem('cnc_session');
    return false;
  }
  const user = getUsers().find(u => u.id === s.id);
  if (!user) return false;
  currentUser = user;
  return true;
}

// ─── Права ───────────────────────────────────────────────────────────────────
function can(permission) {
  if (!currentUser) return false;
  return ROLE_PERMISSIONS[currentUser.role]?.[permission] ?? false;
}

// Защита на уровне действий (а не только скрытие кнопок)
function requirePerm(permission) {
  if (can(permission)) return true;
  showNotif('Недостаточно прав для этого действия', 'error');
  return false;
}

function getVisibleModules() {
  if (!currentUser) return ['machines'];
  return ROLE_MODULES[currentUser.role] || ['machines'];
}

// ─── Применить права к UI ────────────────────────────────────────────────────
function applyRoleUI() {
  if (!currentUser) return;

  const permMap = {
    'edit':     can('canEdit'),
    'delete':   can('canDelete'),
    'export':   can('canExport'),
    'telegram': can('canTelegram'),
    'users':    can('canManageUsers'),
    'tabel':    can('canTabel'),
  };

  Object.entries(permMap).forEach(([perm, allowed]) => {
    document.querySelectorAll(`[data-perm="${perm}"]`).forEach(el => {
      el.style.display = allowed ? '' : 'none';
    });
  });

  // FAB — добавить станок
  const fab = document.querySelector('.fab');
  if (fab) fab.style.display = can('canEdit') ? '' : 'none';

  // Бейдж пользователя в шапке
  const badge = document.getElementById('current-user-badge');
  if (badge) {
    const r = ROLES[currentUser.role];
    badge.style.setProperty('--role', r.color);
    badge.innerHTML = `
      <span class="user-ico" role="img" title="${esc(currentUser.name)} · ${r.label}" aria-label="${esc(currentUser.name)}, ${r.label}">${r.icon}</span>
      <button onclick="logout()" class="logout-btn" title="Выйти" aria-label="Выйти из профиля"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 3v9"/><path d="M6.3 6.6a8 8 0 1 0 11.4 0"/></svg></button>`;
  }

  // Бейдж tg
  saveTgBadge?.();
}

// ─── После входа ─────────────────────────────────────────────────────────────
function afterLogin() {
  resetModuleCache();   // FIX: сбрасываем кэш чтобы getEnabledModules() не вернул стale данные
  applyRoleUI();
  renderNavBar();       // строим навбар с учётом роли
  render();             // рендерим станки
  renderTabel();        // табель
  // restartAutoStatus вызываем только если функция уже определена (telegram.js загружен)
  if (typeof restartAutoStatus === 'function') restartAutoStatus();
  switchMainView('machines');
}

// ─── Экран входа ─────────────────────────────────────────────────────────────
function showLoginScreen() {
  const app    = document.getElementById('app');
  const fab    = document.querySelector('.fab');
  const screen = document.getElementById('login-screen');
  if (app)    app.style.display    = 'none';
  if (fab)    fab.style.display    = 'none';
  if (screen) screen.style.display = 'flex';

  const pinEl = document.getElementById('login-pin-input');
  const errEl = document.getElementById('login-error');
  if (pinEl) pinEl.value       = '';
  if (errEl) errEl.textContent = '';

  _loginSelectedUserId = null;
  renderLoginUserList();
}

function hideLoginScreen() {
  const app    = document.getElementById('app');
  const fab    = document.querySelector('.fab');
  const screen = document.getElementById('login-screen');
  if (screen) screen.style.display = 'none';
  if (app)    app.style.display    = '';
  if (fab)    fab.style.display    = can('canEdit') ? '' : 'none';
}

function renderLoginUserList() {
  const list = document.getElementById('login-user-list');
  if (!list) return;
  const users = getUsers();
  list.innerHTML = users.map(u => {
    const r = ROLES[u.role] || ROLES.viewer;
    return `
      <button class="login-user-btn" data-uid="${u.id}" onclick="selectLoginUser('${u.id}')">
        <span class="login-user-icon">${r.icon}</span>
        <div class="login-user-info">
          <div class="login-user-name">${esc(u.name)}</div>
          <div class="login-user-role" style="color:${r.color}">${r.label}</div>
        </div>
      </button>`;
  }).join('');
}

let _loginSelectedUserId = null;

// FIX: поиск кнопки через data-uid вместо хрупкого onclick.toString()
function selectLoginUser(id) {
  _loginSelectedUserId = id;
  document.querySelectorAll('.login-user-btn').forEach(b => {
    b.classList.toggle('selected', b.dataset.uid === id);
  });
  const pinEl = document.getElementById('login-pin-input');
  if (pinEl) pinEl.focus();
}

function submitLogin() {
  const pinEl = document.getElementById('login-pin-input');
  const errEl = document.getElementById('login-error');
  const pin   = pinEl?.value || '';

  const tryLogin = (user) => {
    currentUser = user;
    localStorage.setItem('cnc_session', JSON.stringify({ id: user.id, ts: Date.now() }));
    hideLoginScreen();
    afterLogin();
  };

  if (_loginSelectedUserId) {
    // Вход по выбранному профилю
    const user = getUsers().find(u => u.id === _loginSelectedUserId && u.pin === pin);
    if (user) { tryLogin(user); return; }
    if (errEl) errEl.textContent = '❌ Неверный PIN';
    if (pinEl) pinEl.value = '';
    return;
  }

  // Вход по PIN без выбора профиля
  const user = getUsers().find(u => u.pin === pin);
  if (user) { tryLogin(user); return; }
  if (errEl) errEl.textContent = '❌ Неверный PIN';
  if (pinEl) pinEl.value = '';
}

function pinPadInput(digit) {
  const el = document.getElementById('login-pin-input');
  if (!el || el.value.length >= 8) return;
  el.value += digit;
}

function pinPadBackspace() {
  const el = document.getElementById('login-pin-input');
  if (el) el.value = el.value.slice(0, -1);
}

// ─── Управление пользователями (Admin) ───────────────────────────────────────
// Таблица прав строится из реальных настроек ролей, а не вручную
function renderRolesMatrix() {
  const el = document.getElementById('roles-matrix');
  if (!el) return;
  const roles = Object.keys(ROLES);
  const perms = [['Редактирование', 'canEdit'], ['Удаление', 'canDelete'], ['Экспорт CSV/JSON', 'canExport'],
                 ['Telegram-отчёты', 'canTelegram'], ['Редактирование табеля', 'canTabel'], ['Управление доступом', 'canManageUsers']];
  const mods  = MODULE_REGISTRY.map(m => ['Вкладка: ' + m.label.replace(m.icon, '').trim(), m.id]);
  const cell  = ok => `<div class="rm-cell ${ok ? 'yes' : 'no'}" aria-label="${ok ? 'да' : 'нет'}">${ok ? '✓' : '—'}</div>`;
  el.innerHTML =
    '<div></div>' + roles.map(r => `<div class="rm-head" title="${ROLES[r].label}" aria-label="${ROLES[r].label}">${ROLES[r].icon}</div>`).join('') +
    perms.map(([label, p]) => `<div class="rm-label">${label}</div>${roles.map(r => cell(!!ROLE_PERMISSIONS[r][p])).join('')}`).join('') +
    mods.map(([label, id]) => `<div class="rm-label">${label}</div>${roles.map(r => cell(ROLE_MODULES[r].includes(id))).join('')}`).join('');
}

