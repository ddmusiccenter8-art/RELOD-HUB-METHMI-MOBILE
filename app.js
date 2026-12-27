// ============================================
// Shop Payment Tracker - Main Application
// Controller, Routing, UI Logic
// ============================================

const App = {
  currentPage: 'dashboard',
  bankCounter: 0,
  creditCounter: 0,
  routerCounter: 0,
  topupCounter: 0,
  currentLedgerTab: 'credits',
  ledgerSearchTerm: '',
  creditStatusFilter: 'all',
  editingUpdateId: null,

  // V14 Shift, Expense & Denomination State
  currentShiftTab: 'closings',
  shiftViewMode: (typeof window !== 'undefined' && window.innerWidth <= 768) ? 'cards' : 'table',
  shiftDensity: (typeof localStorage !== 'undefined' && localStorage.getItem('shiftDensity')) || 'compact',
  shiftDateFilter: '',
  dashChartTimeframe: 'week',
  dashChartInstance: null,
  currentDenomTarget: null,
  currentDenoms: null,
  lastReloadDenominations: null,

  // V70.0 Permanent Tombstones, Locked Settlements, Instant Auto-Refresh & Per-File Delete Admin PIN
  branchCashierLocked: false,
  lockedBranchId: null,
  pendingBranchSlug: null,
  currentBranchCashierName: null,
  isBranchSessionAuthenticated: false,
  _isSuperAdminTestingBranch: false,

  isBranchCashier() {
    return !!(this.branchCashierLocked && (this.lockedBranchId || this.pendingBranchSlug));
  },

  isSuperAdmin() {
    if (this.isBranchCashier()) return false;
    if (this.pendingBranchSlug) return false;
    const activeId = DB.getActiveShopId();
    return DB.isMainShop(activeId) || this.isAdminSessionActive();
  },

  getBranchLockId() {
    return this.lockedBranchId || null;
  },

  getBranchSession(shopId) {
    try {
      const raw = localStorage.getItem('spt_branch_session_' + shopId);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch(e) {
      return null;
    }
  },

  setBranchSession(shopId, cashierName) {
    try {
      const sessionData = { cashierName, loggedInAt: Date.now() };
      localStorage.setItem('spt_branch_session_' + shopId, JSON.stringify(sessionData));
      this.currentBranchCashierName = cashierName;
      this.isBranchSessionAuthenticated = true;
    } catch(e) {}
  },

  clearBranchSession(shopId) {
    try {
      localStorage.removeItem('spt_branch_session_' + shopId);
      this.currentBranchCashierName = null;
      this.isBranchSessionAuthenticated = false;
    } catch(e) {}
  },

  clearBranchLock() {
    try {
      localStorage.removeItem('spt_branch_cashier_lock');
      localStorage.removeItem('spt_pending_branch');
      sessionStorage.removeItem('spt_pending_branch');
    } catch(e) {}
    this.branchCashierLocked = false;
    this.lockedBranchId = null;
    this.pendingBranchSlug = null;
    this.currentBranchCashierName = null;
    this.isBranchSessionAuthenticated = false;
  },

  safeLsGet(k) {
    try { return localStorage.getItem(k); } catch (e) { return null; }
  },

  safeLsSet(k, v) {
    try { localStorage.setItem(k, v); return true; } catch (e) { return false; }
  },

  safeLsRemove(k) {
    try { localStorage.removeItem(k); } catch (e) {}
  },

  safeSsGet(k) {
    try { return sessionStorage.getItem(k); } catch (e) { return null; }
  },

  safeSsSet(k, v) {
    try { sessionStorage.setItem(k, v); return true; } catch (e) { return false; }
  },

  checkVersionUpdate() {
    const CURRENT_VERSION = '78.0';
    try {
      const lastVersion = this.safeLsGet('spt_app_version');
      if (lastVersion !== CURRENT_VERSION) {
        this.safeLsSet('spt_app_version', CURRENT_VERSION);
        if (lastVersion && 'caches' in window) {
          caches.keys().then(keys => {
            return Promise.all(keys.filter(k => k !== 'shop-tracker-v78.0').map(k => caches.delete(k)));
          });
        }
      }
    } catch(e) {}
  },

  async forceReloadApp() {
    if (this.showToast) this.showToast('🔄 Updating to latest version & clearing old cache...', 'info');
    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map(k => caches.delete(k)));
      }
      if ('serviceWorker' in navigator) {
        const registrations = await navigator.serviceWorker.getRegistrations();
        for (const reg of registrations) {
          await reg.unregister();
        }
      }
      this.safeLsSet('spt_app_version', '78.0');
    } catch (e) {
      console.warn('Cache clear error:', e);
    }
    const cleanUrl = window.location.origin + window.location.pathname + '?v=' + Date.now() + window.location.hash;
    window.location.href = cleanUrl;
  },

  getBranchParamFromLocation() {
    try {
      if (window.location.search) {
        const urlParams = new URLSearchParams(window.location.search);
        const b = urlParams.get('branch') || urlParams.get('shop');
        if (b) return b.trim();
      }
      if (window.location.hash && window.location.hash.includes('?')) {
        const hashQuery = window.location.hash.substring(window.location.hash.indexOf('?'));
        const hashParams = new URLSearchParams(hashQuery);
        const b = hashParams.get('branch') || hashParams.get('shop');
        if (b) return b.trim();
      }
      const match = window.location.href.match(/[?&#](branch|shop)=([^&#]+)/i);
      if (match && match[2]) {
        return decodeURIComponent(match[2]).trim();
      }
    } catch(e) {}
    return null;
  },

  initBranchModeFromURL() {
    try {
      const urlParams = new URLSearchParams(window.location.search);
      const adminParam = urlParams.get('admin') || urlParams.get('superadmin');

      if (adminParam === '1' || adminParam === 'true') {
        this.clearBranchLock();
        const main = DB.getMainShop();
        if (main) DB.setActiveShop(main.id);
        return;
      }

      // 1. Direct URL branch parameter (e.g. ?branch=serunuwara or ?branch=periyapalam)
      const branchParam = this.getBranchParamFromLocation();
      if (branchParam) {
        this.pendingBranchSlug = branchParam;
        this.branchCashierLocked = true;
        this.safeLsSet('spt_pending_branch', branchParam);
        this.safeSsSet('spt_pending_branch', branchParam);

        const foundShop = DB.findShopBySlugOrId(branchParam);
        if (foundShop) {
          if (DB.isMainShop(foundShop.id)) {
            this.clearBranchLock();
            return;
          }
          this.lockedBranchId = foundShop.id;
          this.safeLsSet('spt_branch_cashier_lock', foundShop.id);
          DB.setActiveShop(foundShop.id);
          const session = this.getBranchSession(foundShop.id);
          if (session && session.cashierName) {
            this.currentBranchCashierName = session.cashierName;
            this.isBranchSessionAuthenticated = true;
          } else {
            this.currentBranchCashierName = null;
            this.isBranchSessionAuthenticated = false;
          }
        } else {
          // Shop data not yet loaded from Firestore on fresh device; stay locked in pending mode
          this.lockedBranchId = null;
          this.isBranchSessionAuthenticated = false;
        }
        return;
      }

      // 2. Check stored pending branch
      const storedPending = this.safeLsGet('spt_pending_branch') || this.safeSsGet('spt_pending_branch');
      if (storedPending) {
        this.pendingBranchSlug = storedPending;
        this.branchCashierLocked = true;
        const foundShop = DB.findShopBySlugOrId(storedPending);
        if (foundShop) {
          if (DB.isMainShop(foundShop.id)) {
            this.clearBranchLock();
            return;
          }
          this.lockedBranchId = foundShop.id;
          this.safeLsSet('spt_branch_cashier_lock', foundShop.id);
          DB.setActiveShop(foundShop.id);
          const session = this.getBranchSession(foundShop.id);
          if (session && session.cashierName) {
            this.currentBranchCashierName = session.cashierName;
            this.isBranchSessionAuthenticated = true;
          } else {
            this.currentBranchCashierName = null;
            this.isBranchSessionAuthenticated = false;
          }
          return;
        }
      }

      // 3. Check existing saved branch lock ID
      const savedLockId = this.safeLsGet('spt_branch_cashier_lock');
      if (savedLockId) {
        const shops = DB.getShops(false);
        if (shops.length === 0) {
          // Shops list still loading from Firebase Cloud! Retain lock!
          this.branchCashierLocked = true;
          this.lockedBranchId = savedLockId;
          this.pendingBranchSlug = savedLockId;
          return;
        }
        const lockedShop = DB.getShop(savedLockId);
        if (lockedShop && !DB.isMainShop(lockedShop.id)) {
          this.branchCashierLocked = true;
          this.lockedBranchId = lockedShop.id;
          DB.setActiveShop(lockedShop.id);
          const session = this.getBranchSession(lockedShop.id);
          if (session && session.cashierName) {
            this.currentBranchCashierName = session.cashierName;
            this.isBranchSessionAuthenticated = true;
          } else {
            this.currentBranchCashierName = null;
            this.isBranchSessionAuthenticated = false;
          }
          return;
        } else if (lockedShop && DB.isMainShop(lockedShop.id)) {
          this.clearBranchLock();
        } else {
          this.safeLsRemove('spt_branch_cashier_lock');
          this.clearBranchLock();
        }
      } else {
        this.clearBranchLock();
      }
    } catch (e) {
      console.warn('initBranchModeFromURL error:', e);
    }
  },

  resolvePendingBranchShop() {
    try {
      const slug = this.pendingBranchSlug 
        || this.getBranchParamFromLocation()
        || this.safeLsGet('spt_pending_branch') 
        || this.safeSsGet('spt_pending_branch')
        || this.safeLsGet('spt_branch_cashier_lock');
      if (!slug) return false;

      const foundShop = DB.findShopBySlugOrId(slug);
      if (foundShop) {
        if (DB.isMainShop(foundShop.id)) {
          this.clearBranchLock();
          return true;
        }
        this.branchCashierLocked = true;
        this.lockedBranchId = foundShop.id;
        this.safeLsSet('spt_branch_cashier_lock', foundShop.id);
        this.safeLsSet('spt_pending_branch', slug);
        DB.setActiveShop(foundShop.id);

        const session = this.getBranchSession(foundShop.id);
        if (session && session.cashierName) {
          this.currentBranchCashierName = session.cashierName;
          this.isBranchSessionAuthenticated = true;
          const overlay = document.getElementById('branchCashierLoginOverlay');
          if (overlay) overlay.style.display = 'none';
        } else {
          this.currentBranchCashierName = null;
          this.isBranchSessionAuthenticated = false;
          this.renderBranchLoginOverlay();
        }
        this.refreshShopSelector();
        this.updateActiveShopHeaderBadges();
        this.updateTopBarBadges();
        this.updateAdminSecurityUI();
        return true;
      }
    } catch(e) {
      console.warn('resolvePendingBranchShop error:', e);
    }
    return false;
  },

  reverifyBranchLock() {
    const savedLock = localStorage.getItem('spt_branch_cashier_lock');
    if (savedLock) {
      const shops = DB.getShops(false);
      if (shops.length === 0) {
        this.branchCashierLocked = true;
        this.lockedBranchId = savedLock;
        this.pendingBranchSlug = savedLock;
        return;
      }
      const shop = DB.getShop(savedLock);
      if (shop && !DB.isMainShop(shop.id)) {
        this.branchCashierLocked = true;
        this.lockedBranchId = shop.id;
        DB.setActiveShop(shop.id);
        const session = this.getBranchSession(shop.id);
        if (session && session.cashierName) {
          this.currentBranchCashierName = session.cashierName;
          this.isBranchSessionAuthenticated = true;
        } else {
          this.currentBranchCashierName = null;
          this.isBranchSessionAuthenticated = false;
          this.renderBranchLoginOverlay();
        }
      } else if (shop && DB.isMainShop(shop.id)) {
        this.clearBranchLock();
      } else {
        localStorage.removeItem('spt_branch_cashier_lock');
        this.clearBranchLock();
      }
    }
    this.refreshShopSelector();
    this.updateActiveShopHeaderBadges();
    this.updateAdminSecurityUI();
  },

  renderBranchLoginOverlay() {
    if (!this.isBranchCashier()) return;

    let overlay = document.getElementById('branchCashierLoginOverlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'branchCashierLoginOverlay';
      overlay.style.cssText = 'position:fixed; top:0; left:0; width:100vw; height:100vh; height:100dvh; z-index:999999; background:radial-gradient(circle at 50% 30%, #0f172a 0%, #020617 100%); display:flex; align-items:center; justify-content:center; padding:16px; backdrop-filter:blur(10px); box-sizing:border-box;';
      document.body.appendChild(overlay);
    }
    overlay.style.display = 'flex';

    const isSi = I18N.currentLang === 'si';
    const shopId = this.lockedBranchId;
    const shop = shopId ? DB.getShop(shopId) : null;

    // IF SHOP DATA IS STILL LOADING FROM FIRESTORE CLOUD
    if (!shop) {
      const displaySlug = (this.pendingBranchSlug || 'BRANCH').toUpperCase();
      overlay.innerHTML = `
        <div style="
          background: rgba(30, 41, 59, 0.95);
          border: 1.5px solid rgba(59, 130, 246, 0.4);
          box-shadow: 0 20px 50px rgba(0, 0, 0, 0.7), 0 0 35px rgba(59, 130, 246, 0.2);
          border-radius: 20px;
          width: 100%;
          max-width: 430px;
          padding: 32px 24px;
          color: #f8fafc;
          text-align: center;
          box-sizing: border-box;
        ">
          <div style="
            width: 70px;
            height: 70px;
            margin: 0 auto 16px auto;
            border-radius: 20px;
            background: linear-gradient(135deg, rgba(2, 132, 199, 0.25), rgba(99, 102, 241, 0.25));
            border: 1.5px solid rgba(59, 130, 246, 0.45);
            display: flex;
            align-items: center;
            justify-content: center;
            font-size: 2.3rem;
            box-shadow: 0 8px 20px rgba(2, 132, 199, 0.3);
          ">🏪</div>
          <span class="badge" style="background: rgba(2, 132, 199, 0.25); color: #38bdf8; border: 1px solid rgba(56, 189, 248, 0.4); font-weight: 800; font-size: 0.74rem; padding: 4px 12px; border-radius: 20px; text-transform: uppercase;">
            🔒 Cashier Terminal
          </span>
          <h2 style="font-size: 1.6rem; font-weight: 800; color: #fff; margin: 12px 0 4px 0;">
            ${displaySlug}
          </h2>
          <div style="font-size: 0.82rem; color: #94a3b8; margin-bottom: 22px;">
            Methmi Mobile POS & Reload Hub
          </div>

          <div style="background: rgba(15, 23, 42, 0.7); border: 1px solid rgba(56, 189, 248, 0.3); border-radius: 14px; padding: 20px 16px; margin-bottom: 20px;">
            <div style="display: inline-block; width: 34px; height: 34px; border: 3px solid rgba(56, 189, 248, 0.25); border-top-color: #38bdf8; border-radius: 50%; animation: spin 0.8s linear infinite; margin-bottom: 12px;"></div>
            <div style="font-size: 0.96rem; font-weight: 800; color: #38bdf8; margin-bottom: 6px;">
              ${isSi ? 'Cloud පද්ධතියෙන් දත්ත ලබාගනිමින් පවතී...' : 'Connecting to Cloud Terminal...'}
            </div>
            <div style="font-size: 0.8rem; color: #94a3b8; line-height: 1.45;">
              ${isSi ? 'ශාඛාවේ තොරතුරු Cloud එකෙන් ලැබෙන තුරු කරුණාකර තත්පර කිහිපයක් රැඳී සිටින්න. තොරතුරු ලැබුණු වහාම Login Form එක ස්වයංක්‍රීයව විවෘත වේ.' : 'Synchronizing branch credentials from Methmi Cloud. The login form will open automatically as soon as data arrives.'}
            </div>
          </div>

          <div style="display: flex; gap: 8px; justify-content: center; flex-wrap: wrap;">
            <button type="button" class="btn btn-sm btn-ghost" onclick="App.retryBranchCloudSync()" style="border: 1px solid rgba(255,255,255,0.18); color: #cbd5e1; font-size: 0.8rem; padding: 6px 14px;">
              🔄 ${isSi ? 'නැවත උත්සාහ කරන්න (Retry Sync)' : 'Retry Cloud Sync'}
            </button>
          </div>
        </div>
      `;
      if (!this._restShopRetryPending && DB._fetchShopsViaRest) {
        this._restShopRetryPending = true;
        setTimeout(() => { this._restShopRetryPending = false; }, 3500);
        DB._fetchShopsViaRest();
      }
      return;
    }

    const cashiers = DB.getShopCashiers(shopId);

    overlay.innerHTML = `
      <div style="
        background: rgba(30, 41, 59, 0.95);
        border: 1.5px solid rgba(59, 130, 246, 0.4);
        box-shadow: 0 20px 50px rgba(0, 0, 0, 0.7), 0 0 35px rgba(59, 130, 246, 0.2);
        border-radius: 20px;
        width: 100%;
        max-width: 430px;
        padding: 26px 22px;
        color: #f8fafc;
        box-sizing: border-box;
      ">
        <div style="text-align: center; margin-bottom: 20px;">
          <div style="
            width: 66px;
            height: 66px;
            margin: 0 auto 12px auto;
            border-radius: 18px;
            background: linear-gradient(135deg, rgba(2, 132, 199, 0.25), rgba(99, 102, 241, 0.25));
            border: 1.5px solid rgba(59, 130, 246, 0.45);
            display: flex;
            align-items: center;
            justify-content: center;
            font-size: 2.1rem;
            box-shadow: 0 8px 20px rgba(2, 132, 199, 0.3);
          ">🏪</div>
          <span class="badge" style="background: rgba(2, 132, 199, 0.25); color: #38bdf8; border: 1px solid rgba(56, 189, 248, 0.4); font-weight: 800; font-size: 0.74rem; padding: 4px 12px; border-radius: 20px; text-transform: uppercase; letter-spacing: 0.5px;">
            🔒 Cashier Terminal Login
          </span>
          <h2 style="font-size: 1.6rem; font-weight: 800; color: #fff; margin: 10px 0 4px 0; letter-spacing: -0.5px;">
            ${shop.name}
          </h2>
          <div style="font-size: 0.82rem; color: #94a3b8;">
            Methmi Mobile POS & Reload Hub
          </div>
        </div>

        <form onsubmit="event.preventDefault(); App.submitBranchCashierLogin();" style="display: flex; flex-direction: column; gap: 14px;">
          <!-- Cashier Name Dropdown -->
          <div class="form-group" style="margin-bottom: 0;">
            <label class="form-label" style="font-weight: 700; color: #e2e8f0; font-size: 0.86rem; margin-bottom: 6px; display: flex; align-items: center; gap: 6px;">
              <span>👤</span> <span>${isSi ? 'ඔබගේ නම (Select Cashier):' : 'Select Cashier / Staff:'}</span>
            </label>
            <select id="loginCashierSelect" class="form-input" style="height: 44px; font-size: 0.96rem; font-weight: 700; background: #0f172a; border: 1.5px solid rgba(255,255,255,0.18); border-radius: 10px; color: #fff;" required onchange="App.onBranchLoginSelectCashier(this.value)">
              <option value="">-- ${isSi ? 'කැෂියර් නම තෝරන්න' : 'Select Cashier'} --</option>
              ${cashiers.map(c => `<option value="${c}">👤 ${c}</option>`).join('')}
              <option value="__NEW__">➕ ${isSi ? 'වෙනත් නමක් (Enter Other Name)...' : 'Other Name...'}</option>
            </select>
            <input type="text" id="loginCustomCashierName" class="form-input" placeholder="${isSi ? 'ඔබගේ නම මෙතන ලියන්න (Enter your name)' : 'Enter your name'}" style="display: none; margin-top: 8px; height: 40px; background: #0f172a; border: 1.5px solid #38bdf8; color: #fff;" />
          </div>

          <!-- Branch Password -->
          <div class="form-group" style="margin-bottom: 0;">
            <label class="form-label" style="font-weight: 700; color: #e2e8f0; font-size: 0.86rem; margin-bottom: 6px; display: flex; align-items: center; gap: 6px;">
              <span>🔑</span> <span>${isSi ? 'මුරපදය (Branch Password / PIN):' : 'Branch Password:'}</span>
            </label>
            <div style="position: relative;">
              <input type="password" id="loginBranchPassword" class="form-input" placeholder="•••••••" autocomplete="current-password" style="height: 44px; font-size: 1.25rem; letter-spacing: 3px; font-weight: 800; background: #0f172a; border: 1.5px solid rgba(255,255,255,0.18); border-radius: 10px; padding-right: 48px; color: #fff;" required />
              <button type="button" onclick="App.toggleBranchLoginPasswordVisibility()" style="position: absolute; right: 10px; top: 50%; transform: translateY(-50%); background: none; border: none; font-size: 1.2rem; color: #94a3b8; cursor: pointer; padding: 4px;" title="Show/Hide Password">👁️</button>
            </div>
            <div style="font-size: 0.74rem; color: #94a3b8; margin-top: 5px;">
              ${isSi ? 'Head Office (Main Shop) එකෙන් ලබාදුන් මුරපදය ඇතුළත් කරන්න.' : 'Enter the password provided by Super Admin.'}
            </div>
          </div>

          <!-- Error Alert Container -->
          <div id="loginErrorMessage" style="display: none; background: rgba(239, 68, 68, 0.18); border: 1px solid rgba(239, 68, 68, 0.45); border-radius: 8px; padding: 8px 12px; font-size: 0.82rem; color: #fca5a5; line-height: 1.4;"></div>

          <!-- Submit Button -->
          <button type="submit" class="btn btn-primary" style="height: 46px; font-size: 1.02rem; font-weight: 800; border-radius: 10px; background: linear-gradient(135deg, #0284c7, #2563eb); border: none; box-shadow: 0 4px 16px rgba(2, 132, 199, 0.4); margin-top: 4px; display: flex; align-items: center; justify-content: center; gap: 8px; cursor: pointer; width: 100%;">
            <span>🔓</span> <span>${isSi ? 'Terminal එකට Login වන්න' : 'Login to Terminal'}</span>
          </button>
        </form>

        ${this._isSuperAdminTestingBranch ? `
          <div style="margin-top: 18px; padding-top: 12px; border-top: 1px solid rgba(255,255,255,0.08); text-align: center;">
            <button type="button" onclick="App.exitBranchTestPreview()" style="background: none; border: none; color: #94a3b8; font-size: 0.78rem; cursor: pointer; text-decoration: underline;">
              ← ${isSi ? 'Test Preview එකෙන් ඉවත් වන්න' : 'Exit Test Preview'}
            </button>
          </div>
        ` : `
          <div style="margin-top: 16px; padding-top: 10px; border-top: 1px solid rgba(255,255,255,0.06); text-align: center; font-size: 0.72rem; color: #64748b;">
            🔒 ${isSi ? 'මෙම Terminal එක මෙම ශාඛාවට පමණක් සීමා වේ' : 'Branch Cashier Terminal Only'}
          </div>
        `}
      </div>
    `;

    setTimeout(() => {
      const select = document.getElementById('loginCashierSelect');
      if (select) select.focus();
    }, 120);
  },

  onBranchLoginSelectCashier(val) {
    const customInput = document.getElementById('loginCustomCashierName');
    if (!customInput) return;
    if (val === '__NEW__') {
      customInput.style.display = 'block';
      customInput.required = true;
      customInput.focus();
    } else {
      customInput.style.display = 'none';
      customInput.required = false;
      customInput.value = '';
    }
  },

  toggleBranchLoginPasswordVisibility() {
    const inp = document.getElementById('loginBranchPassword');
    if (!inp) return;
    inp.type = inp.type === 'password' ? 'text' : 'password';
  },

  async retryBranchCloudSync() {
    const isSi = I18N.currentLang === 'si';
    this.showToast(isSi ? '☁️ Cloud වෙතින් ශාඛා තොරතුරු ලබාගනිමින්...' : '☁️ Fetching branch details from Cloud...', 'info');
    try {
      if (DB._fetchShopsViaRest) {
        await DB._fetchShopsViaRest();
      }
      if (!this.resolvePendingBranchShop()) {
        if (window.FS) {
          const snap = await window.FS.collection('payment_tracker_shops').get().catch(() => null);
          if (snap && !snap.empty) {
            const shops = [];
            snap.forEach(d => { if (d.data()) shops.push(d.data()); });
            if (shops.length > 0) {
              DB.saveShops(shops);
              this.resolvePendingBranchShop();
            }
          }
        }
      }
      if (!this.lockedBranchId) {
        this.showToast(isSi ? '⚠️ අන්තර්ජාල සබඳතාව පරීක්ෂා කර නැවත උත්සාහ කරන්න' : '⚠️ Could not reach Cloud. Check internet and try again.', 'error');
      }
    } catch (e) {
      console.warn('retryBranchCloudSync error:', e);
    }
  },

  submitBranchCashierLogin() {
    const isSi = I18N.currentLang === 'si';
    const errorBox = document.getElementById('loginErrorMessage');
    try {
      const shopId = this.lockedBranchId;
      const shop = DB.getShop(shopId);
      if (!shop) {
        if (errorBox) {
          errorBox.style.display = 'block';
          errorBox.innerHTML = `⚠️ ${isSi ? 'ශාඛාවේ තොරතුරු තවම ලැබෙමින් පවතී. කරුණාකර තත්පර කිහිපයකින් නැවත උත්සාහ කරන්න.' : 'Branch details are still loading. Please retry in a moment.'}`;
        }
        return;
      }

      const select = document.getElementById('loginCashierSelect');
      const customInp = document.getElementById('loginCustomCashierName');
      const passInp = document.getElementById('loginBranchPassword');

      let cashierName = select ? select.value.trim() : '';
      if (cashierName === '__NEW__' && customInp) {
        cashierName = customInp.value.trim();
      }

      if (!cashierName) {
        if (errorBox) {
          errorBox.style.display = 'block';
          errorBox.innerHTML = `⚠️ ${isSi ? 'කරුණාකර ඔබගේ නම තෝරන්න හෝ ඇතුළත් කරන්න.' : 'Please select or enter your name.'}`;
        }
        return;
      }

      const enteredPass = passInp ? passInp.value.trim() : '';
      const actualPass = String(DB.getShopPassword(shopId) || '1234567').trim();

      if (enteredPass !== actualPass) {
        if (errorBox) {
          errorBox.style.display = 'block';
          errorBox.innerHTML = `❌ ${isSi ? 'මුරපදය (Password) වැරදියි! කරුණාකර නිවැරදි මුරපදය ඇතුළත් කරන්න.' : 'Incorrect password! Please enter the valid branch password.'}`;
        }
        if (passInp) {
          passInp.value = '';
          passInp.focus();
          passInp.style.borderColor = '#ef4444';
        }
        return;
      }

      // Auto-save custom cashier name to shop cashiers so it appears next time
      if (cashierName && (!shop.cashiers || !shop.cashiers.includes(cashierName))) {
        DB.addCashierToShop(shopId, cashierName);
      }

      this.setBranchSession(shopId, cashierName);

      // Hide overlay
      const overlay = document.getElementById('branchCashierLoginOverlay');
      if (overlay) overlay.style.display = 'none';

      this.showToast(isSi 
        ? `👋 ආයුබෝවන් ${cashierName}! (${shop.name} Cashier Active)` 
        : `👋 Welcome ${cashierName}! (${shop.name} Active)`, 'success');

      this.refreshShopSelector();
      this.updateActiveShopHeaderBadges();
      this.updateTopBarBadges();
      this.updateAdminSecurityUI();
      this.refreshPage(this.currentPage || 'dashboard');
    } catch (err) {
      console.error('submitBranchCashierLogin error:', err);
      if (errorBox) {
        errorBox.style.display = 'block';
        errorBox.innerHTML = `⚠️ ${isSi ? 'Login වීමේදී තාක්ෂණික දෝෂයක් ඇතිවිය. නැවත උත්සාහ කරන්න.' : 'Login error occurred: ' + (err.message || 'Unknown error')}`;
      }
    }
  },

  logoutBranchCashier() {
    const isSi = I18N.currentLang === 'si';
    if (confirm(isSi ? 'ඔබට Cashier Terminal එකෙන් Logout වීමට අවශ්‍යද?' : 'Are you sure you want to log out of this cashier terminal?')) {
      this.clearBranchSession(this.lockedBranchId);
      this.refreshShopSelector();
      this.renderBranchLoginOverlay();
      this.showToast(isSi ? '🚪 Logout විය' : 'Logged out', 'info');
    }
  },

  onShiftCashierSelectChange(selectEl, targetInputId) {
    const val = selectEl.value;
    const targetInp = document.getElementById(targetInputId);
    if (!targetInp) return;
    if (val === '__CUSTOM__') {
      targetInp.style.display = 'block';
      targetInp.value = '';
      targetInp.focus();
    } else if (val) {
      targetInp.value = val;
      targetInp.style.display = 'none';
    }
  },

  promptChangeShopPassword(shopId) {
    const s = DB.getShop(shopId);
    if (!s) return;
    const isSi = I18N.currentLang === 'si';
    const currentPass = DB.getShopPassword(shopId);
    const newPass = prompt(isSi 
      ? `"${s.name}" ශාඛාව සඳහා නව Cashier මුරපදයක් (Password / PIN) ඇතුළත් කරන්න:` 
      : `Enter new Cashier Password for "${s.name}":`, currentPass);
    if (newPass !== null && newPass.trim() !== '') {
      DB.setShopCashierPassword(shopId, newPass.trim());
      this.renderShops();
      this.showToast(isSi ? `🔑 "${s.name}" මුරපදය සාර්ථකව වෙනස් කරා!` : `🔑 Password updated for "${s.name}"!`, 'success');
    }
  },

  quickAddCashierToShop(shopId) {
    const input = document.getElementById('newCashierInput_' + shopId);
    const name = input ? input.value.trim() : '';
    const isSi = I18N.currentLang === 'si';
    if (!name) {
      this.showToast(isSi ? 'කරුණාකර කැෂියර් නමක් ඇතුළත් කරන්න' : 'Please enter cashier name', 'warning');
      return;
    }
    DB.addCashierToShop(shopId, name);
    this.renderShops();
    this.showToast(isSi ? `👤 "${name}" සාර්ථකව එකතු කරා!` : `👤 "${name}" added!`, 'success');
  },

  confirmRemoveCashierFromShop(shopId, cashierName) {
    const isSi = I18N.currentLang === 'si';
    if (confirm(isSi ? `"${cashierName}" කැෂියර් ලැයිස්තුවෙන් ඉවත් කරන්නද?` : `Remove "${cashierName}" from cashier list?`)) {
      DB.removeCashierFromShop(shopId, cashierName);
      this.renderShops();
      this.showToast(isSi ? `🗑️ "${cashierName}" ඉවත් කරා` : `Removed "${cashierName}"`, 'info');
    }
  },

  lockToBranchCashier(shopId) {
    const shop = DB.getShop(shopId);
    if (!shop) return;
    this._isSuperAdminTestingBranch = true;
    this.branchCashierLocked = true;
    this.lockedBranchId = shop.id;
    this.safeLsSet('spt_branch_cashier_lock', shop.id);
    this.clearBranchSession(shop.id);
    DB.setActiveShop(shop.id);
    this.refreshShopSelector();
    this.updateActiveShopHeaderBadges();
    this.updateTopBarBadges();
    this.updateAdminSecurityUI();
    this.navigateTo('dashboard');
    this.renderBranchLoginOverlay();
  },

  exitBranchTestPreview() {
    if (!this._isSuperAdminTestingBranch) return;
    this._isSuperAdminTestingBranch = false;
    this.clearBranchLock();
    const overlay = document.getElementById('branchCashierLoginOverlay');
    if (overlay) overlay.style.display = 'none';
    const mainShop = DB.getMainShop();
    if (mainShop) DB.setActiveShop(mainShop.id);
    this.refreshShopSelector();
    this.updateActiveShopHeaderBadges();
    this.updateTopBarBadges();
    this.updateAdminSecurityUI();
    this.refreshPage(this.currentPage);
  },

  promptUnlockSuperAdmin() {
    if (this.isBranchCashier() && !this._isSuperAdminTestingBranch) {
      const isSi = I18N.currentLang === 'si';
      this.showToast(isSi ? '🔒 Super Admin පිවිසුම Main Shop ප්‍රධාන පරිගණකයට පමණක් සීමා වේ' : '🔒 Super Admin access is restricted to Main Shop only', 'error');
      return;
    }
    const isSi = I18N.currentLang === 'si';
    this.showAdminPasswordModal(() => {
      this._isSuperAdminTestingBranch = false;
      this.clearBranchLock();
      const overlay = document.getElementById('branchCashierLoginOverlay');
      if (overlay) overlay.style.display = 'none';
      const mainShop = DB.getMainShop();
      if (mainShop) DB.setActiveShop(mainShop.id);
      this.refreshShopSelector();
      this.updateActiveShopHeaderBadges();
      this.updateTopBarBadges();
      this.updateAdminSecurityUI();
      this.refreshPage(this.currentPage);
      this.showToast(isSi ? '👑 Super Admin ප්‍රකාරය සාර්ථකව විවෘත විය!' : '👑 Super Admin mode unlocked successfully!', 'success');
    }, isSi ? '👑 Super Admin Unlock කරන්න' : '👑 Unlock Super Admin');
  },

  shareBranchLinkWhatsApp(shopId, linkUrl, shopName) {
    const isSi = I18N.currentLang === 'si';
    const s = DB.getShop(shopId);
    const password = DB.getShopPassword(shopId);
    const cashiers = DB.getShopCashiers(shopId);
    const msg = `🏪 *Methmi Mobile - ${shopName} Cashier Login*\n\n`
      + `ඔබගේ ශාඛාවේ Cashier Terminal එකට Login වීමට පහත තොරතුරු භාවිත කරන්න:\n\n`
      + `🔗 *සෘජු Link එක*: ${linkUrl}\n`
      + `🔑 *මුරපදය (Password)*: *${password}*\n`
      + (cashiers.length > 0 ? `👤 *කැෂියර්වරුන් (Cashiers)*: ${cashiers.join(', ')}\n\n` : `\n`)
      + `📌 _(Link එකෙන් පිවිස ඔබගේ නම තෝරා මුරපදය ඇතුළත් කර Login වන්න. ඔබගේ ශාඛාවේ Reload, Shifts, Stock සහ Phone Agreements පමණක් මෙහි ඇත)_`;
    const waUrl = `https://wa.me/?text=${encodeURIComponent(msg)}`;
    window.open(waUrl, '_blank');
  },

  copyBranchLink(shopId, linkUrl) {
    const isSi = I18N.currentLang === 'si';
    const s = DB.getShop(shopId);
    const password = DB.getShopPassword(shopId);
    const textToCopy = `🏪 Methmi Mobile - ${s ? s.name : ''} Cashier Login\n🔗 Link: ${linkUrl}\n🔑 Password: ${password}`;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(textToCopy).then(() => {
        this.showToast(isSi ? '📋 Link එක සහ Password Copy කරගත්තා!' : '📋 Link & Password copied!', 'success');
      }).catch(() => {
        prompt(isSi ? 'මෙම විස්තර Copy කරගන්න:' : 'Copy details:', textToCopy);
      });
    } else {
      prompt(isSi ? 'මෙම විස්තර Copy කරගන්න:' : 'Copy details:', textToCopy);
    }
  },

  // ---- Initialize (Instant Sub-100ms Render) ----
  init() {
    this.checkVersionUpdate();
    // 0. Initialize Branch Lock & Role from URL / Storage
    this.initBranchModeFromURL();
    if (this.isBranchCashier() && !this.isBranchSessionAuthenticated) {
      setTimeout(() => this.renderBranchLoginOverlay(), 60);
    }
    // 1. Initialize Localization immediately (synchronous)
    I18N.translatePage();
    const langSel = document.getElementById('langSelector');
    if (langSel) {
      langSel.value = I18N.currentLang;
      langSel.addEventListener('change', (e) => {
        I18N.setLanguage(e.target.value);
      });
    }

    // 2. Setup all UI controls and navigation immediately (instant local render)
    this.setupNavigation();
    this.setupShopSelector();
    this.setupUpdateForm();
    this.setupCreditsPage();
    this.setupShiftsPage();
    this.setupDeviceCreditsPage();
    this.setupShopsPage();
    this.setupHistoryPage();
    this.setupReportsPage();
    this.setupExportImport();
    this.setupMobileMenu();
    this.setupEmployeeAutocomplete();
    this.setupCloudListeners();
    this.updateAdminSecurityUI();

    // Quick Add Shop
    const quickAddBtn = document.getElementById('quickAddShopBtn');
    if (quickAddBtn) {
      quickAddBtn.addEventListener('click', () => {
        this.showAddShopModal();
      });
    }

    // Dash Period Selector
    const dashPeriodSel = document.getElementById('dashPeriodSelector');
    if (dashPeriodSel) {
      dashPeriodSel.addEventListener('change', () => {
        this.updatePeriodSummary(DB.getActiveShopId());
      });
    }

    // Render start page from URL hash if provided (#update, #device-credits, etc.), otherwise dashboard
    const initialHash = (window.location.hash || '').replace('#', '').split('?')[0].trim();
    const validPages = ['dashboard', 'update', 'device-credits', 'credits', 'shifts', 'history', 'shops', 'reports', 'inventory'];
    const startPage = validPages.includes(initialHash) ? initialHash : 'dashboard';
    this.navigateTo(startPage);
    this.updateTodayDate();
    this.updateBackupStatus();
    this.updateTopBarBadges();

    // 3. Background DB & Firebase Initialization (Non-blocking, sub-100ms startup)
    DB.initialize().then(() => {
      this.resolvePendingBranchShop();
      this.refreshShopSelector();
      this.updateBackupStatus();
      this.updateTopBarBadges();
      this.refreshPage(this.currentPage);
      this.updateDashboardShiftStatusBanner();
      if (this.isBranchCashier() && !this.isBranchSessionAuthenticated) {
        this.renderBranchLoginOverlay();
      }
    }).catch(err => {
      console.warn('DB.initialize background error:', err);
    });

    // Auto-prompt shop creation ONLY if no shops exist after cloud sync had time to resolve (2.5s)
    setTimeout(() => {
      if (this.isBranchCashier() || this.pendingBranchSlug || localStorage.getItem('spt_pending_branch')) {
        return; // NEVER show Add Shop modal to branch cashier terminal
      }
      const shops = DB.getShops();
      if (shops.length === 0) {
        this.showAddShopModal();
      }
    }, 2500);

    // Check if backup is overdue (> 2 days)
    this.checkBackupReminder();

    // Check direct Mobile Signing Link (#sign?id=... or ?id=...) or Page Route
    const checkHashRoute = () => {
      const hash = (window.location.hash || '').replace('#', '').trim();
      const search = window.location.search || '';
      if (hash.includes('sign') || search.includes('sign')) {
        const targetStr = hash.includes('sign') ? hash : search;
        const idMatch = targetStr.match(/id=([^&]+)/);
        const langMatch = targetStr.match(/lang=([^&]+)/);
        if (idMatch && idMatch[1]) {
          setTimeout(() => {
            this.openCreditAgreementModal(idMatch[1], langMatch ? langMatch[1] : 'si');
          }, 350);
        }
        return;
      }
      const pageKey = hash.split('?')[0];
      if (validPages.includes(pageKey) && pageKey !== this.currentPage) {
        this.navigateTo(pageKey);
      }
    };
    checkHashRoute();
    window.addEventListener('hashchange', checkHashRoute);
  },

  // ---- Backup Status ----
  updateBackupStatus() {
    const statusEl = document.getElementById('backupStatus');
    if (!statusEl) return;
    const lastBackup = DB.getLastBackupTime();
    
    let html = '';
    if (window.FS) {
      html += `<div style="margin-bottom:4px;"><span style="color:var(--accent-blue);">☁️</span> Cloud Sync: <strong>Active</strong></div>`;
    }
    
    if (lastBackup) {
      const d = new Date(lastBackup);
      html += `<div><span style="color:var(--accent-green);">✅</span> Local Backup: ${d.toLocaleDateString(I18N.currentLang === 'si' ? 'si-LK' : 'en-US')}</div>`;
    } else {
      html += `<div><span style="color:var(--accent-red);">⚠️</span> Local Backup: ${I18N.currentLang === 'si' ? 'නැහැ' : 'None'}</div>`;
    }
    
    statusEl.innerHTML = html;
  },

  checkBackupReminder() {
    const lastBackup = DB.getLastBackupTime();
    const shops = DB.getShops();
    if (shops.length === 0) return;

    if (!lastBackup) {
      setTimeout(() => {
        this.showToast(I18N.currentLang === 'si' ? '⚠️ Data backup නැහැ! Export බොත්තම ඔබන්න' : '⚠️ No data backup! Click Export to backup', 'error');
      }, 2000);
      return;
    }

    const daysSince = (Date.now() - new Date(lastBackup).getTime()) / (1000 * 60 * 60 * 24);
    if (daysSince > 2) {
      setTimeout(() => {
        this.showToast(I18N.currentLang === 'si' ? `⚠️ අවසන් backup ${Math.floor(daysSince)} දින වලට කලින්! Backup කරන්න` : `⚠️ Last backup was ${Math.floor(daysSince)} days ago! Please backup now`, 'error');
      }, 2000);
    }
  },

  // ---- Toast Notifications ----
  showToast(message, type = 'info') {
    const container = document.getElementById('toastContainer');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    const icons = { success: '✅', error: '❌', info: 'ℹ️' };
    toast.innerHTML = `<span>${icons[type] || 'ℹ️'}</span> ${message}`;
    container.appendChild(toast);
    setTimeout(() => {
      toast.style.animation = 'toastOut 0.3s ease forwards';
      setTimeout(() => toast.remove(), 300);
    }, 3000);
  },

  // ---- Modal ----
  showModal(title, bodyHTML, actions) {
    document.getElementById('modalTitle').innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; width:100%;">
        <div style="display:flex; align-items:center; gap:8px;">${title}</div>
        <button type="button" onclick="App.closeModal()" title="Close" aria-label="Close" style="
          background:rgba(255,255,255,0.06); border:1px solid var(--border-glass); color:var(--text-secondary); width:32px; height:32px; border-radius:50%; font-size:1.1rem; cursor:pointer; display:flex; align-items:center; justify-content:center; line-height:1; font-weight:700; transition:var(--transition);
        ">✕</button>
      </div>
    `;
    document.getElementById('modalBody').innerHTML = bodyHTML;
    const actionsEl = document.getElementById('modalActions');
    if (actionsEl) {
      actionsEl.style.display = (actions && (typeof actions === 'string' || (Array.isArray(actions) && actions.length > 0))) ? 'flex' : 'none';
      actionsEl.innerHTML = '';
    }
    if (typeof actions === 'string') {
      actionsEl.innerHTML = actions;
    } else if (Array.isArray(actions)) {
      actions.forEach(action => {
        const btn = document.createElement('button');
        if (action.id) btn.id = action.id;
        btn.className = `btn ${action.class || 'btn-ghost'}`;
        btn.textContent = action.text;
        if (action.style) btn.style.cssText = action.style;
        btn.onclick = () => {
          if (typeof action.onClick === 'function') action.onClick();
          else if (typeof action.onclick === 'function') action.onclick();
        };
        actionsEl.appendChild(btn);
      });
    }
    document.getElementById('modalOverlay').classList.add('active');
  },

  closeModal() {
    if (this.scannerStream && !this._scannerStacked && this.stopImeiCamera) this.stopImeiCamera();
    document.getElementById('modalOverlay').classList.remove('active');
    const actionsEl = document.getElementById('modalActions');
    if (actionsEl) actionsEl.style.display = 'flex';
  },

  // ---- Unified Professional Loading -> Finish Modal Flow (Submit / Settle / Delete) ----
  async runModalActionWithFeedback({ modalTitle, loadingIcon = '☁️', loadingTitle, loadingSubtitle, loadingStep, accentColor = '#10b981', minDelayMs = 650, executeFn, renderSuccessHtml }) {
    const overlay = document.getElementById('modalOverlay');
    if (!overlay || !overlay.classList.contains('active')) {
      this.showModal(modalTitle || '⏳ Processing...', '<div id="actionProgressContainer"></div>', []);
    } else if (modalTitle) {
      const titleEl = document.getElementById('modalTitle');
      if (titleEl) {
        titleEl.innerHTML = `
          <div style="display:flex; justify-content:space-between; align-items:center; width:100%;">
            <div style="display:flex; align-items:center; gap:8px;">${modalTitle}</div>
            <button type="button" onclick="App.closeModal()" title="Close" aria-label="Close" style="background:rgba(255,255,255,0.06); border:1px solid var(--border-glass); color:var(--text-secondary); width:32px; height:32px; border-radius:50%; font-size:1.1rem; cursor:pointer; display:flex; align-items:center; justify-content:center; line-height:1; font-weight:700;">✕</button>
          </div>
        `;
      }
    }

    const actionsEl = document.getElementById('modalActions');
    if (actionsEl) actionsEl.style.display = 'none';

    const modalBody = document.getElementById('modalBody') || document.querySelector('.modal-body');
    if (modalBody) {
      modalBody.innerHTML = `
        <div style="text-align:center; padding:34px 18px;">
          <div style="font-size:3.4rem; margin-bottom:14px; animation: bounce 1.1s infinite alternate; display:inline-block;">${loadingIcon}</div>
          <h3 style="font-size:1.25rem; font-weight:800; color:var(--text-primary); margin-bottom:8px;">
            ${loadingTitle}
          </h3>
          <p style="font-size:0.88rem; color:var(--text-secondary); max-width:400px; margin:0 auto 20px auto; line-height:1.5;">
            ${loadingSubtitle || ''}
          </p>
          <div style="width:100%; max-width:300px; height:8px; background:rgba(255,255,255,0.1); border-radius:4px; overflow:hidden; margin:0 auto 16px auto; border:1px solid rgba(255,255,255,0.15);">
            <div style="width:55%; height:100%; background:linear-gradient(90deg, ${accentColor}, #6366f1, ${accentColor}); border-radius:4px; animation: shimmer 1.25s infinite ease-in-out;"></div>
          </div>
          ${loadingStep ? `<div style="font-size:0.82rem; color:var(--accent-gold); font-weight:700;">${loadingStep}</div>` : ''}
        </div>
      `;
    }

    let result = null;
    try {
      const delayPromise = new Promise(resolve => setTimeout(resolve, minDelayMs));
      const execPromise = Promise.resolve().then(() => executeFn());
      const [execRes] = await Promise.all([execPromise, delayPromise]);
      result = execRes;
    } catch (err) {
      console.error('runModalActionWithFeedback execution error:', err);
    }

    if (modalBody && typeof renderSuccessHtml === 'function') {
      modalBody.innerHTML = renderSuccessHtml(result);
    }
    return result;
  },

  // ---- Sub Modal (for Denominations, Image Lightbox, Stacked Dialogs) ----
  showSubModal(title, bodyHTML, actions) {
    const titleEl = document.getElementById('subModalTitle');
    const bodyEl = document.getElementById('subModalBody');
    const actionsEl = document.getElementById('subModalActions');
    const overlay = document.getElementById('subModalOverlay');
    if (!overlay) return;

    if (titleEl) {
      titleEl.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:center; width:100%;">
          <div style="display:flex; align-items:center; gap:8px;">${title}</div>
          <button type="button" onclick="App.closeSubModal()" title="Close" aria-label="Close" style="
            background:rgba(255,255,255,0.06); border:1px solid var(--border-glass); color:var(--text-secondary); width:32px; height:32px; border-radius:50%; font-size:1.1rem; cursor:pointer; display:flex; align-items:center; justify-content:center; line-height:1; font-weight:700; transition:var(--transition);
          ">✕</button>
        </div>
      `;
    }
    if (bodyEl) bodyEl.innerHTML = bodyHTML;
    if (actionsEl) {
      actionsEl.innerHTML = '';
      if (typeof actions === 'string') {
        actionsEl.innerHTML = actions;
      } else if (Array.isArray(actions)) {
        actions.forEach(action => {
          const btn = document.createElement('button');
          btn.className = `btn ${action.class || 'btn-ghost'}`;
          if (action.style) btn.style.cssText = action.style;
          btn.textContent = action.text;
          btn.onclick = () => {
            action.onClick();
          };
          actionsEl.appendChild(btn);
        });
      }
    }
    overlay.classList.add('active');
  },

  closeSubModal() {
    const overlay = document.getElementById('subModalOverlay');
    if (overlay) {
      overlay.classList.remove('active');
    }
    // v72: closing the scanner with ✕ must also switch the camera off
    if (this._scannerStacked) {
      this._scannerStacked = false;
      if (this.stopImeiCamera) this.stopImeiCamera();
    }
  },

  // ---- Navigation ----
  setupNavigation() {
    document.querySelectorAll('.nav-links a').forEach(link => {
      link.addEventListener('click', (e) => {
        e.preventDefault();
        const page = link.getAttribute('data-page');
        if (page === 'update') {
          this.editingUpdateId = null;
          const btn = document.querySelector('#updateForm button[type="submit"]');
          if (btn) btn.innerHTML = I18N.currentLang === 'si' ? '💾 Save Update (සටහන් කරන්න)' : '💾 Save Update';
        }
        this.navigateTo(page);
        // Close mobile menu
        document.getElementById('sidebar').classList.remove('open');
        document.getElementById('sidebarOverlay').classList.remove('open');
      });
    });

    // Prevent accidental dismiss when clicking/touching outside!
    document.getElementById('modalOverlay').addEventListener('click', (e) => {
      if (e.target === document.getElementById('modalOverlay')) {
        const modal = document.querySelector('#modalOverlay .modal');
        if (modal) {
          modal.classList.add('shake-prevent');
          setTimeout(() => modal.classList.remove('shake-prevent'), 350);
        }
      }
    });

    const subOverlay = document.getElementById('subModalOverlay');
    if (subOverlay) {
      subOverlay.addEventListener('click', (e) => {
        if (e.target === subOverlay) {
          const subModal = document.getElementById('subModalContent');
          if (subModal) {
            subModal.classList.add('shake-prevent');
            setTimeout(() => subModal.classList.remove('shake-prevent'), 350);
          }
        }
      });
    }
  },

  // v73: on phones the Quick Actions card can be folded by tapping its title (remembered)
  _setupQuickActionsCollapse() {
    const card = document.getElementById('topQuickActionCard');
    if (!card || card._qaWired) return;
    card._qaWired = true;
    const head = card.firstElementChild;
    try { if (localStorage.getItem('spt_qa_collapsed') === '1') card.classList.add('qa-collapsed'); } catch (e) {}
    if (head) head.addEventListener('click', (e) => {
      if (window.innerWidth > 768) return;
      if (e.target.closest('#adminRoleSecurityPill')) return;
      card.classList.toggle('qa-collapsed');
      try { localStorage.setItem('spt_qa_collapsed', card.classList.contains('qa-collapsed') ? '1' : '0'); } catch (err) {}
    });
  },

  navigateTo(page) {
    if (page === 'shops' && this.isBranchCashier()) {
      this.showToast(I18N.currentLang === 'si' ? '🔒 සාප්පු කළමනාකරණය Super Admin ට පමණි' : '🔒 Shop management is restricted to Super Admin', 'warning');
      page = 'dashboard';
    }
    this.currentPage = page;
    this._setupQuickActionsCollapse();
    // v73: lets the stylesheet adapt per page (e.g. phones show Quick Actions on the Dashboard only)
    try { document.body.dataset.page = page; } catch (e) {}
    const currentHash = (window.location.hash || '').replace('#', '').split('?')[0];
    if (currentHash !== page && !window.location.hash.includes('sign')) {
      try {
        const search = window.location.search || '';
        window.history.replaceState(null, '', (search ? search : '') + '#' + page);
      } catch (e) {}
    }
    // Update nav
    document.querySelectorAll('.nav-links a').forEach(a => a.classList.remove('active'));
    const activeLink = document.querySelector(`.nav-links a[data-page="${page}"]`);
    if (activeLink) activeLink.classList.add('active');

    // Update bottom nav
    document.querySelectorAll('.bottom-nav-item').forEach(a => a.classList.remove('active'));
    const activeBottom = document.querySelector(`.bottom-nav-item[data-page="${page}"]`);
    if (activeBottom) activeBottom.classList.add('active');

    // Update mobile page title
    const titles = {
      dashboard: I18N.t('nav_dashboard') || 'Dashboard',
      update: I18N.t('nav_reload') || 'Reload & Payments',
      shifts: I18N.t('nav_shifts') || 'Shift Tally',
      credits: I18N.t('nav_credits') || 'Ledger',
      'device-credits': I18N.t('nav_dev_credits') || 'Device Credits',
      inventory: I18N.t('nav_inventory') || 'Stock & Inventory',
      history: I18N.t('nav_history') || 'Update History',
      shops: I18N.t('nav_shops') || 'Manage Shops',
      reports: I18N.t('nav_reports') || 'Reports'
    };
    const titleEl = document.getElementById('mobileCurrentPageTitle');
    if (titleEl) titleEl.textContent = titles[page] || page;

    // Close mobile sidebar
    const sb = document.getElementById('sidebar');
    const so = document.getElementById('sidebarOverlay');
    if (sb) sb.classList.remove('open');
    if (so) so.classList.remove('open');

    // Show page
    document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
    const pageEl = document.getElementById(`page-${page}`);
    if (pageEl) pageEl.classList.add('active');

    window.scrollTo({ top: 0, behavior: 'instant' });
    this.updateActiveShopHeaderBadges();
    // Refresh page data
    this.refreshPage(page);
  },

  refreshPage(page) {
    switch (page) {
      case 'dashboard': this.renderDashboard(); break;
      case 'update': this.renderUpdateForm(); break;
      case 'shifts': this.renderShiftsPage(); break;
      case 'credits': this.renderCreditsPage(); break;
      case 'device-credits': this.renderDeviceCreditsPage(); break;
      case 'inventory': this.renderInventoryPage(); break;
      case 'history': this.renderHistory(); break;
      case 'shops': this.renderShops(); break;
      case 'reports': break;
    }
  },

  // ---- Mobile Menu ----
  toggleSidebarMenu() {
    const sb = document.getElementById('sidebar');
    const so = document.getElementById('sidebarOverlay');
    if (sb) sb.classList.toggle('open');
    if (so) so.classList.toggle('open');
  },

    refreshEmployeeDatalist() {
    if (typeof DB === 'undefined' || !DB.getEmployees) return;
    const employees = DB.getEmployees();

    let dlName = document.getElementById('employeeNameSuggestions');
    if (!dlName) {
      dlName = document.createElement('datalist');
      dlName.id = 'employeeNameSuggestions';
      document.body.appendChild(dlName);
    }
    dlName.innerHTML = employees.map(e => `<option value="${e.name}">${e.name} ${e.role ? '(' + e.role + ')' : ''}</option>`).join('');

    let dlRole = document.getElementById('employeeRoleSuggestions');
    if (!dlRole) {
      dlRole = document.createElement('datalist');
      dlRole.id = 'employeeRoleSuggestions';
      document.body.appendChild(dlRole);
    }
    const roles = Array.from(new Set(employees.map(e => e.role).filter(Boolean)));
    dlRole.innerHTML = roles.map(r => `<option value="${r}">${r}</option>`).join('');
  },

  setupEmployeeAutocomplete() {
    this.refreshEmployeeDatalist();

    const nameInput = document.getElementById('empName');
    const roleInput = document.getElementById('jobRole');
    if (!nameInput) return;

    const autofillRole = () => {
      const val = nameInput.value.trim().toLowerCase();
      if (!val) return;
      const employees = DB.getEmployees();
      const match = employees.find(e => e.name.toLowerCase() === val || e.name.toLowerCase().startsWith(val));
      if (match && roleInput) {
        if (!roleInput.value || roleInput.value.trim() === '' || roleInput.value.trim().toLowerCase() !== match.role.toLowerCase()) {
          roleInput.value = match.role;
        }
      }
    };

    nameInput.addEventListener('input', autofillRole);
    nameInput.addEventListener('change', autofillRole);
  },

  setupMobileMenu() {
    const toggleMenu = () => this.toggleSidebarMenu();
    const hb = document.getElementById('hamburgerBtn');
    if (hb) hb.addEventListener('click', toggleMenu);
    const mb = document.getElementById('mobileMenuBtn');
    if (mb) mb.addEventListener('click', toggleMenu);
    const bnb = document.getElementById('bottomNavMenuBtn');
    if (bnb) bnb.addEventListener('click', (e) => { e.preventDefault(); toggleMenu(); });

    const so = document.getElementById('sidebarOverlay');
    if (so) {
      so.addEventListener('click', () => {
        const sb = document.getElementById('sidebar');
        if (sb) sb.classList.remove('open');
        so.classList.remove('open');
      });
    }
  },

  updateTodayDate() {
    const today = new Date();
    document.getElementById('todayDate').textContent = '📅 ' + today.toLocaleDateString('si-LK', {
      year: 'numeric', month: 'long', day: 'numeric'
    });
  },

  // ---- Shop Selector ----
  
  // ---- Cloud Connection Status UI ----
  updateCloudStatusUI(status) {
    const isOnline = status === 'online';
    const textEl = document.getElementById('cloudStatusText');
    const dotEls = document.querySelectorAll('.cloud-dot');
    const pillEl = document.getElementById('mobileCloudStatusPill');

    if (textEl) {
      textEl.textContent = isOnline ? (I18N.currentLang === 'si' ? '☁️ Cloud: සක්‍රීයයි (Online)' : '☁️ Cloud: Online') : (I18N.currentLang === 'si' ? '☁️ Cloud: විසන්ධි වී ඇත' : '☁️ Cloud: Offline');
      textEl.style.color = isOnline ? 'var(--accent-green)' : 'var(--accent-red)';
    }

    dotEls.forEach(d => {
      d.className = 'cloud-dot ' + (isOnline ? 'online' : 'offline');
    });

    if (pillEl) {
      pillEl.title = isOnline ? 'Cloud: Connected' : 'Cloud: Offline';
    }
  },

  updateCloudSyncingUI(isSyncing, isSuccess, errorMsg) {
    const textEl = document.getElementById('cloudStatusText');
    const dotEls = document.querySelectorAll('.cloud-dot');
    const pillEl = document.getElementById('mobileCloudStatusPill');

    if (isSyncing) {
      if (textEl) {
        textEl.textContent = I18N.currentLang === 'si' ? '☁️ Cloud වෙත Upload වෙමින්...' : '☁️ Uploading to Cloud...';
        textEl.style.color = '#38bdf8';
      }
      dotEls.forEach(d => { d.className = 'cloud-dot syncing'; });
      if (pillEl) { pillEl.classList.add('syncing'); pillEl.title = 'Uploading to Cloud...'; }
    } else if (isSuccess) {
      if (textEl) {
        textEl.textContent = I18N.currentLang === 'si' ? '☁️ Cloud වෙත සුරැකිණි ✅' : '☁️ Cloud Synced ✅';
        textEl.style.color = 'var(--accent-green)';
      }
      dotEls.forEach(d => { d.className = 'cloud-dot online'; });
      if (pillEl) { pillEl.classList.remove('syncing'); pillEl.title = 'Cloud: Live & Synced'; }
      setTimeout(() => {
        if (textEl && DB.cloudStatus === 'online') {
          textEl.textContent = I18N.currentLang === 'si' ? '☁️ Cloud: සක්‍රීයයි (Online)' : '☁️ Cloud: Online';
        }
      }, 3000);
    } else {
      if (textEl) {
        textEl.textContent = I18N.currentLang === 'si' ? '⚠️ Cloud Upload දෝෂයක්!' : '⚠️ Cloud Sync Failed!';
        textEl.style.color = 'var(--accent-red)';
      }
      dotEls.forEach(d => { d.className = 'cloud-dot offline'; });
      if (pillEl) { pillEl.classList.remove('syncing'); pillEl.title = 'Cloud Sync Failed: ' + (errorMsg || ''); }
    }
  },

  setupCloudListeners() {
    window.addEventListener('online', () => {
      DB.setCloudStatus(true);
      this.showToast('🟢 ' + (I18N.currentLang === 'si' ? 'අන්තර්ජාලය සහ Cloud සම්බන්ධ විය!' : 'Internet & Cloud Connected!'), 'success');
    });
    window.addEventListener('offline', () => {
      DB.setCloudStatus(false);
      this.showToast('🔴 ' + (I18N.currentLang === 'si' ? 'අන්තර්ජාලය විසන්ධි විය (Offline ක්‍රියාත්මකයි)' : 'Working Offline (Local Storage Active)'), 'warning');
    });
    this.updateCloudStatusUI(DB.cloudStatus);
  },

  setActiveShopAndRefresh(shopId, showToast = true) {
    if (!shopId) return;
    if (this.isBranchCashier() && shopId !== this.lockedBranchId) {
      this.showToast(I18N.currentLang === 'si' ? '🔒 මෙම Terminal එක වෙනත් ශාඛාවකට මාරු කළ නොහැක' : '🔒 Terminal locked to this branch', 'warning');
      return;
    }
    DB.setActiveShop(shopId);
    const shop = DB.getShop(shopId);
    const shopName = shop ? shop.name : (DB.getShops(false)[0]?.name || 'Shop');

    // 1. Sync sidebar dropdown value without DOM recreation jitter
    this.refreshShopSelector();

    // 2. Sync branch filter on Shifts page and state
    this.shiftShopFilter = shopId;
    const shiftShopSelect = document.getElementById('shiftShopFilter');
    if (shiftShopSelect) shiftShopSelect.value = shopId;

    // 3. Sync branch filter on Device Credits
    this.devCreditShopFilter = shopId;
    const devFilterEl = document.getElementById('devCreditShopFilter');
    if (devFilterEl) devFilterEl.value = shopId;

    // 4. Reset shift date filter so all shifts for the newly selected shop are immediately visible
    this.shiftDateFilter = '';
    const shiftDateInp = document.getElementById('shiftDateFilter');
    if (shiftDateInp) shiftDateInp.value = '';

    // 5. Update top bar badges & headers
    this.updateTopBarBadges();
    this.updateActiveShopHeaderBadges();

    // 6. Instantly re-render the current page
    this.refreshPage(this.currentPage);

    // 7. Instant Toast Feedback
    if (showToast) {
      this.showToast(I18N.currentLang === 'si' ? `🏪 ${shopName} ශාඛාවට සාර්ථකව මාරු විය!` : `🏪 Switched to ${shopName}!`, 'success');
    }
  },

  updateActiveShopHeaderBadges() {
    const shopId = DB.getActiveShopId();
    const shop = DB.getShop(shopId);
    const shopName = shop ? shop.name : (DB.getShops(false)[0]?.name || 'Main Shop');
    const isCashier = this.isBranchCashier();
    const isMain = DB.isMainShop(shopId);
    const displayName = isCashier ? `${shopName} [Cashier]` : (isMain ? `${shopName} 👑 [Super Admin]` : shopName);

    const elements = document.querySelectorAll('.active-shop-display-name, .shifts-active-shop-name, #quickActionsActiveShopName, #mobileActiveShopName');
    elements.forEach(el => {
      el.textContent = displayName;
    });

    const sel = document.getElementById('shopSelector');
    if (sel && sel.value !== shopId) {
      sel.value = shopId;
    }
  },

  setupShopSelector() {
    const sel = document.getElementById('shopSelector');
    if (sel) {
      sel.addEventListener('change', () => {
        this.setActiveShopAndRefresh(sel.value, true);
        const sb = document.getElementById('sidebar');
        const so = document.getElementById('sidebarOverlay');
        if (sb) sb.classList.remove('open');
        if (so) so.classList.remove('open');
      });
    }
    this.refreshShopSelector();
  },

  refreshShopSelector() {
    const sel = document.getElementById('shopSelector');
    const quickAddBtn = document.getElementById('quickAddShopBtn');
    const container = sel ? sel.parentElement : null;

    if (this.isBranchCashier()) {
      const branchShop = DB.getShop(this.lockedBranchId);
      const branchName = branchShop ? branchShop.name : 'Branch';
      if (quickAddBtn) quickAddBtn.style.display = 'none';
      if (sel) sel.style.display = 'none';

      let pill = document.getElementById('branchCashierLockPill');
      if (!pill && container) {
        pill = document.createElement('div');
        pill.id = 'branchCashierLockPill';
        pill.style.cssText = 'flex:1; display:flex; align-items:center; gap:8px; padding:7px 12px; background:rgba(2,132,199,0.12); border:1px solid rgba(2,132,199,0.35); border-radius:var(--radius-sm); cursor:default;';
        container.insertBefore(pill, sel);
      }
      if (pill) {
        pill.style.display = 'flex';
        pill.style.cursor = 'default';
        pill.title = `${branchName} Cashier Terminal`;
        pill.onclick = null;
        const cashierDisplay = this.currentBranchCashierName ? `👤 ${this.currentBranchCashierName}` : '🔒 Cashier Terminal';
        pill.innerHTML = `
          <span style="font-size:1.15rem;">🏪</span>
          <div style="flex:1; overflow:hidden; line-height:1.2;">
            <div style="font-weight:800; font-size:0.88rem; color:var(--text-primary); text-overflow:ellipsis; white-space:nowrap; overflow:hidden;">${branchName}</div>
            <div style="font-size:0.68rem; color:var(--accent-gold); font-weight:700;">${cashierDisplay}</div>
          </div>
          <div style="display:flex; align-items:center; gap:4px;">
            <button type="button" onclick="event.stopPropagation(); App.logoutBranchCashier();" title="Logout / Switch Cashier" style="background:rgba(239,68,68,0.2); border:1px solid rgba(239,68,68,0.35); color:#fca5a5; border-radius:5px; font-size:0.7rem; padding:3px 7px; cursor:pointer; font-weight:700;">🚪 Logout</button>
          </div>
        `;
      }
      return;
    }

    // Super Admin Mode
    const pill = document.getElementById('branchCashierLockPill');
    if (pill) pill.style.display = 'none';
    if (quickAddBtn) quickAddBtn.style.display = 'block';
    if (!sel) return;
    sel.style.display = 'block';

    const shops = DB.getShops(false);
    let activeId = DB.getActiveShopId();
    if ((!activeId || !shops.some(s => s.id === activeId)) && shops.length > 0) {
      activeId = shops[0].id;
      DB.setActiveShop(activeId);
    }
    const currentValues = Array.from(sel.options).map(o => o.value).join(',');
    const newValues = shops.map(s => s.id).join(',');
    if (currentValues !== newValues || sel.options.length === 0) {
      sel.innerHTML = shops.map(s => {
        const isMain = DB.isMainShop(s.id);
        return `<option value="${s.id}">${isMain ? '👑' : '🏪'} ${s.name}${isMain ? ' [Super Admin]' : ''}</option>`;
      }).join('');
      if (shops.length === 0) sel.innerHTML = `<option value="">-- Select Shop --</option>`;
    }
    sel.value = activeId;
  },

  // ---- Period Summary (Today, Yesterday, Week, Month, Year, All) ----
  updatePeriodSummary(shopId) {
    const sel = document.getElementById('dashPeriodSelector');
    if (!sel) return;
    const period = sel.value || 'month';
    const stats = DB.getStatsForPeriod(shopId, period);
    const valEl = document.getElementById('dashPeriodValue');
    const typeEl = document.getElementById('dashPeriodType');
    if (!valEl || !typeEl) return;

    if (!stats || (stats.net === 0 && stats.totalProfit === 0 && stats.totalLoss === 0)) {
      valEl.textContent = 'Rs.0.00';
      valEl.className = 'overall-value neutral';
      typeEl.textContent = 'NO DATA IN PERIOD';
      typeEl.style.color = 'var(--text-muted)';
    } else {
      const type = stats.type;
      valEl.textContent = `${stats.net >= 0 ? '+' : ''}${DB.formatCurrency(stats.net)}`;
      valEl.className = `overall-value ${type}`;
      typeEl.textContent = type === 'profit' ? (I18N.currentLang === 'si' ? '✅ PROFIT (ලාභ)' : '✅ PROFIT') : type === 'loss' ? (I18N.currentLang === 'si' ? '❌ LOSS (අලාභ)' : '❌ LOSS') : '➖ NO CHANGE';
      typeEl.style.color = type === 'profit' ? 'var(--accent-green)' : type === 'loss' ? 'var(--accent-red)' : 'var(--text-muted)';
    }
    // v72: show the router expense of the period on its own line
    let expEl = document.getElementById('dashPeriodRouterExp');
    if (!expEl && typeEl.parentNode) {
      expEl = document.createElement('div');
      expEl.id = 'dashPeriodRouterExp';
      expEl.style.cssText = 'font-size:0.78rem; color:var(--text-secondary); margin-top:6px; line-height:1.5;';
      typeEl.parentNode.insertBefore(expEl, typeEl.nextSibling);
    }
    if (expEl) {
      const r = (stats && stats.routerExpense) || 0;
      const o = (stats && stats.otherExpenses) || 0;
      expEl.innerHTML = (r > 0 || o > 0)
        ? `🔄 Reload ලාභය (වියදම්වලට පෙර): <strong>${(stats.tradingResult || 0) >= 0 ? '+' : ''}${DB.formatCurrency(stats.tradingResult || 0)}</strong>` +
          (r > 0 ? `<br>📡 Router වියදම: <strong style="color:var(--accent-gold);">-${DB.formatCurrency(r)}</strong>` : '') +
          (o > 0 ? `<br>🧾 වෙනත් වියදම්: <strong>-${DB.formatCurrency(o)}</strong>` : '')
        : '';
    }
  },

  // ================================================================
  // DASHBOARD
  // ================================================================
  renderDashboard() {
    this.updateTopBarBadges();
    const shopId = this.isBranchCashier() ? this.lockedBranchId : DB.getActiveShopId();
    if (!shopId) {
      if (this.isBranchCashier()) return;
      this.renderNoDashboard();
      return;
    }

    const shop = DB.getShop(shopId);
    if (!shop) {
      this.renderNoDashboard();
      return;
    }

    this.updatePeriodSummary(shopId);
    this.renderDevCreditReminderBanner();
    this.renderBranchBillsBanner(); // v77

    const lastUpdate = DB.getLastUpdate(shopId);
    const today = DB.getTodayDate();
    const todayUpdates = DB.getUpdatesForShopByDate(shopId, today);

    // Hide All Shops Section when viewing a single shop
    const allShopsSec = document.getElementById('dashAllShopsSection');
    if (allShopsSec) allShopsSec.style.display = 'none';

    // Show Comparison Section
    const compSec = document.getElementById('dashComparisonSection');
    if (compSec) compSec.style.display = 'block';

    if (!lastUpdate) {
      this.renderEmptyShopDashboard(shop);
      return;
    }

    const comp = lastUpdate.comparison;
    const overallCard = document.getElementById('overallCard');
    const overallValue = document.getElementById('overallValue');
    const overallType = document.getElementById('overallType');

    if (comp && !comp.isFirst) {
      const diff = comp.overall.diff;
      const type = comp.overall.type;
      overallValue.textContent = DB.formatCurrency(Math.abs(diff));
      overallValue.className = `overall-value ${type}`;
      overallType.textContent = type === 'profit' ? (I18N.currentLang === 'si' ? '✅ PROFIT (ලාභ)' : '✅ PROFIT') : type === 'loss' ? (I18N.currentLang === 'si' ? '❌ LOSS (අලාභ)' : '❌ LOSS') : '➖ NO CHANGE';
      overallType.style.color = type === 'profit' ? 'var(--accent-green)' : type === 'loss' ? 'var(--accent-red)' : 'var(--text-muted)';
      overallCard.className = `card overall-card ${type === 'profit' ? 'profit-card' : type === 'loss' ? 'loss-card' : 'neutral-card'}`;

      // Independent Margins Strip on Dashboard
      const rd = comp.reload || { diff: 0, type: 'neutral' };
      const bd = comp.bank || { diff: 0, type: 'neutral' };
      const cd = comp.cash || { diff: 0, type: 'neutral' };

      const rEl = document.getElementById('dashReloadMarginDiff');
      if (rEl) {
        const sign = rd.diff >= 0 ? '+' : '';
        const icon = rd.type === 'profit' ? '▲ ' : rd.type === 'loss' ? '▼ ' : '➖ ';
        const color = rd.type === 'profit' ? 'var(--accent-green)' : rd.type === 'loss' ? 'var(--accent-red)' : 'var(--text-muted)';
        rEl.textContent = `${icon}${sign}${DB.formatCurrency(rd.diff)}`;
        rEl.style.color = color;
      }
      const bEl = document.getElementById('dashBankMarginDiff');
      if (bEl) {
        const sign = bd.diff >= 0 ? '+' : '';
        const icon = bd.type === 'profit' ? '▲ ' : bd.type === 'loss' ? '▼ ' : '➖ ';
        const color = bd.type === 'profit' ? 'var(--accent-green)' : bd.type === 'loss' ? 'var(--accent-red)' : 'var(--text-muted)';
        bEl.textContent = `${icon}${sign}${DB.formatCurrency(bd.diff)}`;
        bEl.style.color = color;
      }
      const cEl = document.getElementById('dashCashMarginDiff');
      if (cEl) {
        const sign = cd.diff >= 0 ? '+' : '';
        const icon = cd.type === 'profit' ? '▲ ' : cd.type === 'loss' ? '▼ ' : '➖ ';
        const color = cd.type === 'profit' ? 'var(--accent-green)' : cd.type === 'loss' ? 'var(--accent-red)' : 'var(--text-muted)';
        cEl.textContent = `${icon}${sign}${DB.formatCurrency(cd.diff)}`;
        cEl.style.color = color;
      }
    } else {
      overallValue.textContent = DB.formatCurrency(0);
      overallValue.className = 'overall-value neutral';
      overallType.textContent = I18N.currentLang === 'si' ? 'පළමු UPDATE (FIRST UPDATE)' : 'FIRST UPDATE';
      overallType.style.color = 'var(--text-muted)';
      overallCard.className = 'card overall-card neutral-card';

      ['dashReloadMarginDiff', 'dashBankMarginDiff', 'dashCashMarginDiff'].forEach(id => {
        const el = document.getElementById(id);
        if (el) {
          el.textContent = '➖ Rs.0.00';
          el.style.color = 'var(--text-muted)';
        }
      });
    }

    const vals = DB.extractValues(lastUpdate);
    const liveCustCredit = DB.getCreditsStats ? (DB.getCreditsStats(shopId).totalPending || 0) : (vals.customerCreditsPending || 0);
    const liveRepCredit = DB.getRepCreditsStats ? (DB.getRepCreditsStats(shopId).totalPending || 0) : (vals.repCreditsPending || 0);
    const liveGrossCapital = vals.totalCapital + liveCustCredit;
    const liveNetCapital = liveGrossCapital - liveRepCredit;

    document.getElementById('overallTotalCapital').textContent = DB.formatCurrency(liveGrossCapital);
    const netSubEl = document.getElementById('overallNetCapitalSub');
    if (netSubEl) {
      if (liveCustCredit > 0 || liveRepCredit > 0) {
        netSubEl.style.display = 'block';
        netSubEl.innerHTML = `Physical: <strong>${DB.formatCurrency(vals.totalCapital)}</strong>`
          + (liveCustCredit > 0 ? ` | 👤 Cust Credits (+): <strong style="color:var(--accent-gold);">${DB.formatCurrency(liveCustCredit)}</strong>` : '')
          + (liveRepCredit > 0 ? ` | 🤝 Rep Due (-): <strong style="color:#f97316;">${DB.formatCurrency(liveRepCredit)}</strong>` : '')
          + ` | 💎 Net Capital: <strong style="color:#38bdf8;">${DB.formatCurrency(liveNetCapital)}</strong>`;
      } else {
        netSubEl.style.display = 'none';
      }
    }

    // 1. Reload Total Card
    document.getElementById('dashReloadTotal').textContent = DB.formatCurrency(vals.reloadTotal);
    if (comp && !comp.isFirst) {
      const rd = comp.reload;
      document.getElementById('dashReloadDiff').textContent = `${rd.type === 'profit' ? '▲' : rd.type === 'loss' ? '▼' : '➖'} ${DB.formatCurrency(Math.abs(rd.diff))}`;
      document.getElementById('dashReloadDiff').className = `card-diff ${rd.type}`;
    } else {
      document.getElementById('dashReloadDiff').textContent = '➖ First Update';
      document.getElementById('dashReloadDiff').className = 'card-diff neutral';
    }

    // 2. Bank Card
    document.getElementById('dashBankTotal').textContent = DB.formatCurrency(vals.bankTotal);
    if (comp && !comp.isFirst) {
      const bd = comp.bank;
      document.getElementById('dashBankDiff').textContent = `${bd.type === 'profit' ? '▲' : bd.type === 'loss' ? '▼' : '➖'} ${DB.formatCurrency(Math.abs(bd.diff))}`;
      document.getElementById('dashBankDiff').className = `card-diff ${bd.type}`;
    } else {
      document.getElementById('dashBankDiff').textContent = '➖ First Update';
      document.getElementById('dashBankDiff').className = 'card-diff neutral';
    }

    // 3. Cash Card
    document.getElementById('dashCashTotal').textContent = DB.formatCurrency(vals.totalCash);
    if (comp && !comp.isFirst) {
      const cd = comp.cash;
      document.getElementById('dashCashDiff').textContent = `${cd.type === 'profit' ? '▲' : cd.type === 'loss' ? '▼' : '➖'} ${DB.formatCurrency(Math.abs(cd.diff))}`;
      document.getElementById('dashCashDiff').className = `card-diff ${cd.type}`;
    } else {
      document.getElementById('dashCashDiff').textContent = '➖ First Update';
      document.getElementById('dashCashDiff').className = 'card-diff neutral';
    }

    // 4. Grand Total Capital Card
    document.getElementById('dashCapitalTotal').textContent = DB.formatCurrency(liveGrossCapital);
    if (comp && !comp.isFirst) {
      const od = comp.overall;
      document.getElementById('dashCapitalDiff').textContent = `${od.type === 'profit' ? '▲' : od.type === 'loss' ? '▼' : '➖'} ${DB.formatCurrency(Math.abs(od.diff))}`;
      document.getElementById('dashCapitalDiff').className = `card-diff ${od.type}`;
    } else {
      document.getElementById('dashCapitalDiff').textContent = '➖ First Update';
      document.getElementById('dashCapitalDiff').className = 'card-diff neutral';
    }

    // 5. Customer Credit Card
    const creditStats = DB.getCreditsStats(shopId);
    const dashCreditEl = document.getElementById('dashCreditTotal');
    const dashCreditDiffEl = document.getElementById('dashCreditDiff');
    if (dashCreditEl) {
      dashCreditEl.textContent = DB.formatCurrency(creditStats.totalPending);
    }
    if (dashCreditDiffEl) {
      const pLabel = I18N.t('cred_status_pending') || 'Pending';
      dashCreditDiffEl.textContent = `${creditStats.countPending} ${pLabel}`;
      dashCreditDiffEl.className = creditStats.totalPending > 0 ? 'card-diff loss' : 'card-diff neutral';
    }

    // 6. Device Credit Loans Card
    const devCreditStats = DB.getDeviceCreditStats(shopId);
    const dashDevCreditEl = document.getElementById('dashDevCreditTotal');
    const dashDevCreditDiffEl = document.getElementById('dashDevCreditDiff');
    if (dashDevCreditEl) {
      dashDevCreditEl.textContent = DB.formatCurrency(devCreditStats.totalOutstanding);
    }
    if (dashDevCreditDiffEl) {
      const activeLabel = I18N.t('devcred_active') || 'Active Loans';
      const dueCount = devCreditStats.dueTodayCount + devCreditStats.overdueCount;
      if (dueCount > 0) {
        dashDevCreditDiffEl.textContent = `⚠️ ${dueCount} Due / ${devCreditStats.activeCount} ${activeLabel}`;
        dashDevCreditDiffEl.className = 'card-diff loss';
      } else {
        dashDevCreditDiffEl.textContent = `${devCreditStats.activeCount} ${activeLabel}`;
        dashDevCreditDiffEl.className = devCreditStats.activeCount > 0 ? 'card-diff neutral' : 'card-diff profit';
      }
    }

    // Comparison Table
    this.renderComparisonTable(lastUpdate);

    // Recent updates
    this.renderRecentUpdates(shopId);

    // V14 Performance Analytics Chart
    this.renderDashboardAnalyticsChart();

    // V14 Shift Status Banner
    this.updateDashboardShiftStatusBanner();
  },

  renderEmptyShopDashboard(shop) {
    document.getElementById('overallValue').textContent = 'Rs.0.00';
    document.getElementById('overallValue').className = 'overall-value neutral';
    document.getElementById('overallType').textContent = 'NO DATA YET';
    document.getElementById('overallType').style.color = 'var(--text-muted)';
    document.getElementById('overallCard').className = 'card overall-card neutral-card';
    document.getElementById('overallTotalCapital').textContent = 'Rs.0.00';
    document.getElementById('dashReloadTotal').textContent = 'Rs.0.00';
    document.getElementById('dashReloadDiff').textContent = '➖ Rs.0.00';
    document.getElementById('dashBankTotal').textContent = 'Rs.0.00';
    document.getElementById('dashBankDiff').textContent = '➖ Rs.0.00';
    document.getElementById('dashCashTotal').textContent = 'Rs.0.00';
    document.getElementById('dashCashDiff').textContent = '➖ Rs.0.00';
    document.getElementById('dashCapitalTotal').textContent = 'Rs.0.00';
    document.getElementById('dashCapitalDiff').textContent = '➖ Rs.0.00';

    const dashCreditEl = document.getElementById('dashCreditTotal');
    const dashCreditDiffEl = document.getElementById('dashCreditDiff');
    if (dashCreditEl) dashCreditEl.textContent = 'Rs.0.00';
    if (dashCreditDiffEl) {
      dashCreditDiffEl.textContent = '0 Pending';
      dashCreditDiffEl.className = 'card-diff neutral';
    }

    const dashDevCreditEl = document.getElementById('dashDevCreditTotal');
    const dashDevCreditDiffEl = document.getElementById('dashDevCreditDiff');
    if (dashDevCreditEl) dashDevCreditEl.textContent = 'Rs.0.00';
    if (dashDevCreditDiffEl) {
      dashDevCreditDiffEl.textContent = '0 Active Loans';
      dashDevCreditDiffEl.className = 'card-diff neutral';
    }

    ['dashReloadMarginDiff', 'dashBankMarginDiff', 'dashCashMarginDiff'].forEach(id => {
      const el = document.getElementById(id);
      if (el) {
        el.textContent = '➖ Rs.0.00';
        el.style.color = 'var(--text-muted)';
      }
    });

    const compTable = document.getElementById('dashComparisonTable');
    if (compTable) {
      compTable.innerHTML = `<div class="empty-state" style="padding:24px;"><div class="empty-icon">🏪</div><div class="empty-text">${I18N.currentLang === 'si' ? `"${shop.name}" සඳහා තවම Updates නැත` : `No updates yet for "${shop.name}"`}</div><div class="empty-sub">${I18N.currentLang === 'si' ? 'පළමු update එක ලබාගැනීමට ➕ Add Update ඔබන්න.' : 'Click ➕ Add Update to create the first update.'}</div></div>`;
    }
    document.getElementById('dashRecentUpdates').innerHTML = `<div class="empty-state" style="padding:30px;"><div class="empty-icon">📭</div><div class="empty-text">${I18N.currentLang === 'si' ? 'Updates නැහැ' : 'No updates yet'}</div><div class="empty-sub">${I18N.currentLang === 'si' ? 'පළමු update එක ගන්න ➕ බොත්තම ඔබන්න' : 'Click ➕ to record your first update'}</div></div>`;

    // V14 Performance Analytics Chart
    this.renderDashboardAnalyticsChart();

    // V14 Shift Status Banner
    this.updateDashboardShiftStatusBanner();
  },

  renderComparisonTable(lastUpdate) {
    const container = document.getElementById('dashComparisonTable');
    if (!container) return;

    const curr = DB.extractValues(lastUpdate);
    const comp = lastUpdate.comparison;
    const prevUpdate = DB.getLastUpdateBefore(lastUpdate.shopId, lastUpdate.timestamp);
    const prev = DB.extractValues(prevUpdate);

    const adj = (comp && comp.adjustments) || {};
    const routerExp = parseFloat(adj.routerExpense) || 0;
    const ownerW = parseFloat(adj.ownerWithdrawals) || 0;
    const otherExp = parseFloat(adj.otherExpenses) || 0;
    const hasAdj = comp && comp.adjustments && (Math.abs(adj.credits || 0) > 0.009 || adj.topups > 0 || ownerW > 0 || routerExp > 0);
    const adjNet = hasAdj ? ((adj.credits || 0) + ownerW - (adj.topups || 0)) : 0;

    const rows = [
      {
        icon: '🔄',
        name: I18N.t('comp_track_reload') || 'Reload Track (SIMs + Reload Cash)',
        curr: curr.reloadTotal,
        prev: prevUpdate ? prev.reloadTotal : 0,
        diff: comp && !comp.isFirst ? comp.reload.diff : 0,
        type: comp && !comp.isFirst ? comp.reload.type : 'neutral'
      },
      {
        icon: '🏦',
        name: I18N.t('comp_track_bank') || 'Bank Track (Accounts + Bank Cash)',
        curr: curr.bankTotal,
        prev: prevUpdate ? prev.bankTotal : 0,
        diff: comp && !comp.isFirst ? comp.bank.diff : 0,
        type: comp && !comp.isFirst ? comp.bank.type : 'neutral'
      },
      {
        icon: '💵',
        name: I18N.t('comp_track_cash') || 'Total Cash in Drawer (Reload + Bank Cash)',
        curr: curr.totalCash,
        prev: prevUpdate ? prev.totalCash : 0,
        diff: comp && !comp.isFirst ? comp.cash.diff : 0,
        type: comp && !comp.isFirst ? comp.cash.type : 'neutral'
      }
    ];

    if (hasAdj && (Math.abs(adj.credits || 0) > 0.009 || (adj.topups || 0) > 0 || ownerW > 0)) {
      rows.push({
        icon: '⚖️',
        name: `${I18N.t('comp_track_adj') || 'Shift Adjustments'} (Credits - Topups)`,
        curr: adjNet,
        prev: 0,
        diff: adjNet,
        type: adjNet > 0 ? 'profit' : adjNet < 0 ? 'loss' : 'neutral',
        isAdj: true,
        breakdown: `Credits (net): ${(adj.credits || 0) >= 0 ? '+' : ''}${DB.formatCurrency(adj.credits || 0)}${Math.abs(adj.branchBills || 0) > 0.009 ? ` (🧾 Lesi Pay branch: ${(adj.branchBills || 0) >= 0 ? '+' : ''}${DB.formatCurrency(adj.branchBills)})` : ''} | Top-ups/Inflows: -${DB.formatCurrency(adj.topups || 0)}${ownerW > 0 ? ` | 👤 Owner Drawing (අලාභයක් නොවේ): +${DB.formatCurrency(ownerW)}` : ''}`
      });
    }

    rows.push({
      icon: '💰',
      name: I18N.t('comp_track_total') || 'Total Physical Capital (Reload + Bank)',
      curr: curr.totalCapital,
      prev: prevUpdate ? prev.totalCapital : 0,
      diff: comp && !comp.isFirst ? (comp.physical ? comp.physical.diff : comp.overall.diff) : 0,
      type: comp && !comp.isFirst ? (comp.physical ? comp.physical.type : comp.overall.type) : 'neutral',
      isTotal: !hasAdj
    });

    if (hasAdj) {
      if (routerExp > 0 || otherExp > 0) {
        // v72: Router reload shown as an EXPENSE (not an unexplained loss)
        const trading = comp && !comp.isFirst ? (comp.tradingResult !== undefined ? comp.tradingResult : comp.overall.diff + routerExp + otherExp) : 0;
        rows.push({
          icon: '🔄',
          name: 'Reload ව්‍යාපාර ලාභය (වියදම්වලට පෙර) / Reload Result before Expenses',
          curr: trading, prev: 0, diff: trading,
          type: trading > 0 ? 'profit' : trading < 0 ? 'loss' : 'neutral',
          isAdj: true
        });
        if (routerExp > 0) rows.push({
          icon: '📡',
          name: 'Router වියදම / Router Expense',
          curr: -routerExp, prev: 0, diff: -routerExp,
          type: 'neutral', isAdj: true
        });
        if (otherExp > 0) rows.push({
          icon: '🧾',
          name: 'වෙනත් වියදම් (Reload ශේෂයෙන්) / Other Expenses',
          curr: -otherExp, prev: 0, diff: -otherExp,
          type: 'neutral', isAdj: true
        });
      }
      rows.push({
        icon: '📈',
        name: (routerExp > 0 || otherExp > 0) ? 'ශුද්ධ ලාභය (වියදම්වලින් පසු) / Net Profit after Expenses' : (I18N.t('comp_operating_pl') || 'True Operating Profit / Loss (Adjusted)'),
        curr: curr.totalCapital + (adj.credits || 0) + ownerW,
        prev: prevUpdate ? (prev.totalCapital + (adj.topups || 0)) : 0,
        diff: comp && !comp.isFirst ? comp.overall.diff : 0,
        type: comp && !comp.isFirst ? comp.overall.type : 'neutral',
        isTotal: true
      });
    }

    let html = `
      <div style="overflow-x:auto;">
        <table class="data-table" style="width:100%; border-collapse:collapse; margin-top:8px;">
          <thead>
            <tr style="background:var(--bg-glass); border-bottom:1px solid var(--border-glass);">
              <th style="padding:10px 14px; text-align:left; font-size:0.85rem;">${I18N.t('hist_table_action') || 'Category'}</th>
              <th style="padding:10px 14px; text-align:right; font-size:0.85rem;">${I18N.t('comp_prev_total') || 'Previous Total'}</th>
              <th style="padding:10px 14px; text-align:right; font-size:0.85rem;">${I18N.t('comp_curr_total') || 'Today Total'}</th>
              <th style="padding:10px 14px; text-align:right; font-size:0.85rem;">${I18N.t('comp_diff') || 'Difference (P/L)'}</th>
              <th style="padding:10px 14px; text-align:center; font-size:0.85rem;">Status</th>
            </tr>
          </thead>
          <tbody>
    `;

    rows.forEach(r => {
      const isTotalStyle = r.isTotal ? 'font-weight:800; font-size:1.05rem; background:rgba(59,130,246,0.06);' : '';
      const icon = r.type === 'profit' ? '▲' : r.type === 'loss' ? '▼' : '➖';
      const typeLabel = r.type === 'profit' ? I18N.t('profit') : r.type === 'loss' ? I18N.t('loss') : I18N.t('neutral');
      const color = r.type === 'profit' ? 'var(--accent-green)' : r.type === 'loss' ? 'var(--accent-red)' : 'var(--text-muted)';

      html += `
        <tr style="border-bottom:1px solid var(--border-glass); ${isTotalStyle}">
          <td style="padding:12px 14px; font-weight:700;">
            ${r.icon} ${r.name}
            ${r.breakdown ? `<div style="font-size:0.75rem; color:var(--text-muted); font-weight:normal; margin-top:2px;">${r.breakdown}</div>` : ''}
          </td>
          <td style="padding:12px 14px; text-align:right; color:var(--text-muted);">${prevUpdate && !r.isAdj ? DB.formatCurrency(r.prev) : (r.isAdj ? '--' : '--')}</td>
          <td style="padding:12px 14px; text-align:right; font-weight:700;">${r.isAdj ? (r.curr >= 0 ? '+' : '') + DB.formatCurrency(r.curr) : DB.formatCurrency(r.curr)}</td>
          <td style="padding:12px 14px; text-align:right; font-weight:800; color:${color};">
            ${comp && !comp.isFirst ? `${r.diff >= 0 ? '+' : ''}${DB.formatCurrency(r.diff)}` : '--'}
          </td>
          <td style="padding:12px 14px; text-align:center;">
            <span class="badge ${r.type}" style="padding:4px 10px; font-size:0.78rem; font-weight:700; border-radius:12px; background:rgba(${r.type === 'profit' ? '16,185,129' : r.type === 'loss' ? '239,68,68' : '100,116,139'}, 0.15); color:${color};">
              ${comp && !comp.isFirst ? `${icon} ${typeLabel}` : 'First Update'}
            </span>
          </td>
        </tr>
      `;
    });

    html += `
          </tbody>
        </table>
      </div>
    `;

    container.innerHTML = html;
  },

  renderNoDashboard() {
    this.updatePeriodSummary(null);

    // Show All Shops Section
    const allShopsSec = document.getElementById('dashAllShopsSection');
    if (allShopsSec) allShopsSec.style.display = 'block';

    // Hide single shop comparison section
    const compSec = document.getElementById('dashComparisonSection');
    if (compSec) compSec.style.display = 'none';

    const stats = DB.getGlobalStats();

    if (stats.hasData) {
      const overallDiff = stats.diffs.overall;
      const overallType = overallDiff > 0 ? 'profit' : overallDiff < 0 ? 'loss' : 'neutral';
      document.getElementById('overallValue').textContent = DB.formatCurrency(Math.abs(overallDiff));
      document.getElementById('overallValue').className = `overall-value ${overallType}`;
      document.getElementById('overallType').textContent = I18N.currentLang === 'si' ? 'ALL SHOPS (සියලුම සාප්පු වල එකතුව)' : 'ALL SHOPS (All Shops Combined)';
      document.getElementById('overallType').style.color = 'var(--accent-blue)';
      document.getElementById('overallCard').className = `card overall-card ${overallType === 'profit' ? 'profit-card' : overallType === 'loss' ? 'loss-card' : 'neutral-card'}`;
      document.getElementById('overallTotalCapital').textContent = DB.formatCurrency(stats.grossCapital || stats.totalCapital);
      const netSubEl = document.getElementById('overallNetCapitalSub');
      if (netSubEl) {
        if ((stats.customerCreditsPending || 0) > 0 || (stats.repCreditsPending || 0) > 0) {
          netSubEl.style.display = 'block';
          netSubEl.innerHTML = `Physical: <strong>${DB.formatCurrency(stats.totalCapital)}</strong>`
            + (stats.customerCreditsPending > 0 ? ` | 👤 Cust Credits (+): <strong style="color:var(--accent-gold);">${DB.formatCurrency(stats.customerCreditsPending)}</strong>` : '')
            + (stats.repCreditsPending > 0 ? ` | 🤝 Rep Due (-): <strong style="color:#f97316;">${DB.formatCurrency(stats.repCreditsPending)}</strong>` : '')
            + ` | 💎 Net Capital: <strong style="color:#38bdf8;">${DB.formatCurrency(stats.netCapital)}</strong>`;
        } else {
          netSubEl.style.display = 'none';
        }
      }

      // Reload
      document.getElementById('dashReloadTotal').textContent = DB.formatCurrency(stats.reloadTotal);
      const rd = stats.diffs.reload;
      const rdType = rd > 0 ? 'profit' : rd < 0 ? 'loss' : 'neutral';
      document.getElementById('dashReloadDiff').textContent = `${rdType === 'profit' ? '▲' : rdType === 'loss' ? '▼' : '➖'} ${DB.formatCurrency(Math.abs(rd))}`;
      document.getElementById('dashReloadDiff').className = `card-diff ${rdType}`;

      // Bank
      document.getElementById('dashBankTotal').textContent = DB.formatCurrency(stats.bankTotal);
      const bd = stats.diffs.bank;
      const bdType = bd > 0 ? 'profit' : bd < 0 ? 'loss' : 'neutral';
      document.getElementById('dashBankDiff').textContent = `${bdType === 'profit' ? '▲' : bdType === 'loss' ? '▼' : '➖'} ${DB.formatCurrency(Math.abs(bd))}`;
      document.getElementById('dashBankDiff').className = `card-diff ${bdType}`;

      // Cash
      document.getElementById('dashCashTotal').textContent = DB.formatCurrency(stats.cashTotal);
      const cd = stats.diffs.cash;
      const cdType = cd > 0 ? 'profit' : cd < 0 ? 'loss' : 'neutral';
      document.getElementById('dashCashDiff').textContent = `${cdType === 'profit' ? '▲' : cdType === 'loss' ? '▼' : '➖'} ${DB.formatCurrency(Math.abs(cd))}`;
      document.getElementById('dashCashDiff').className = `card-diff ${cdType}`;

      // Capital
      document.getElementById('dashCapitalTotal').textContent = DB.formatCurrency(stats.grossCapital || stats.totalCapital);
      document.getElementById('dashCapitalDiff').textContent = `${overallType === 'profit' ? '▲' : overallType === 'loss' ? '▼' : '➖'} ${DB.formatCurrency(Math.abs(overallDiff))}`;
      document.getElementById('dashCapitalDiff').className = `card-diff ${overallType}`;

      // Customer Credits (All Shops)
      const creditStats = DB.getCreditsStats(null);
      const dashCreditEl = document.getElementById('dashCreditTotal');
      const dashCreditDiffEl = document.getElementById('dashCreditDiff');
      if (dashCreditEl) {
        dashCreditEl.textContent = DB.formatCurrency(creditStats.totalPending);
      }
      if (dashCreditDiffEl) {
        const pLabel = I18N.t('cred_status_pending') || 'Pending';
        dashCreditDiffEl.textContent = `${creditStats.countPending} ${pLabel}`;
        dashCreditDiffEl.className = creditStats.totalPending > 0 ? 'card-diff loss' : 'card-diff neutral';
      }

      // Render All Shops Cards
      this.renderAllShopsGrid(stats.shopSummaries);

      // Render recent updates across all shops
      this.renderRecentUpdates(null);

      // V14 Performance Analytics Chart
      this.renderDashboardAnalyticsChart();

      // V14 Shift Status Banner
      this.updateDashboardShiftStatusBanner();
    } else {
      document.getElementById('overallValue').textContent = 'Rs.0.00';
      document.getElementById('overallValue').className = 'overall-value neutral';
      document.getElementById('overallType').textContent = 'NO DATA';
      document.getElementById('overallType').style.color = 'var(--text-muted)';
      document.getElementById('overallCard').className = 'card overall-card neutral-card';
      document.getElementById('overallTotalCapital').textContent = 'Rs.0.00';
      document.getElementById('dashReloadTotal').textContent = 'Rs.0.00';
      document.getElementById('dashReloadDiff').textContent = '➖ Rs.0.00';
      document.getElementById('dashBankTotal').textContent = 'Rs.0.00';
      document.getElementById('dashBankDiff').textContent = '➖ Rs.0.00';
      document.getElementById('dashCashTotal').textContent = 'Rs.0.00';
      document.getElementById('dashCashDiff').textContent = '➖ Rs.0.00';
      document.getElementById('dashCapitalTotal').textContent = 'Rs.0.00';
      document.getElementById('dashCapitalDiff').textContent = '➖ Rs.0.00';

      const emptyCreditEl = document.getElementById('dashCreditTotal');
      const emptyCreditDiffEl = document.getElementById('dashCreditDiff');
      if (emptyCreditEl) emptyCreditEl.textContent = 'Rs.0.00';
      if (emptyCreditDiffEl) {
        emptyCreditDiffEl.textContent = '0 Pending';
        emptyCreditDiffEl.className = 'card-diff neutral';
      }

      const grid = document.getElementById('dashAllShopsGrid');
      if (grid) {
        grid.innerHTML = `<div class="empty-state" style="padding:30px; grid-column:1/-1;"><div class="empty-icon">🏪</div><div class="empty-text">${I18N.currentLang === 'si' ? 'සාප්පු එකතු කර නැත' : 'No shops added yet'}</div><div class="empty-sub">${I18N.currentLang === 'si' ? 'පළමුව සාප්පුවක් එකතු කරන්න' : 'Add a shop first to get started'}</div></div>`;
      }
      document.getElementById('dashRecentUpdates').innerHTML = '<div class="empty-state" style="padding:30px;"><div class="empty-icon">📭</div><div class="empty-text">Updates නැහැ</div><div class="empty-sub">පළමු update එක ගන්න ➕ බොත්තම ඔබන්න</div></div>';
    }
  },

  renderAllShopsGrid(shopSummaries) {
    const container = document.getElementById('dashAllShopsGrid');
    if (!container) return;

    if (!shopSummaries || shopSummaries.length === 0) {
      container.innerHTML = `<div class="empty-state" style="padding:20px;grid-column:1/-1;"><div class="empty-sub">${I18N.currentLang === 'si' ? 'සාප්පු කිසිවක් නැත' : 'No shops found'}</div></div>`;
      return;
    }

    let html = '';
    shopSummaries.forEach(s => {
      const shop = s.shop;
      const last = s.lastUpdate;
      const diff = s.diffs.overall;
      const type = diff > 0 ? 'profit' : diff < 0 ? 'loss' : 'neutral';
      const color = type === 'profit' ? 'var(--accent-green)' : type === 'loss' ? 'var(--accent-red)' : 'var(--text-muted)';

      html += `
        <div class="card" style="padding:18px; border-radius:var(--radius-md); border:1px solid var(--border-glass); background:var(--bg-glass); display:flex; flex-direction:column; justify-content:space-between; transition:transform 0.2s, box-shadow 0.2s;">
          <div>
            <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:12px;">
              <div>
                <div style="font-size:1.15rem; font-weight:800; color:var(--text-primary);">🏪 ${shop.name}</div>
                <div style="font-size:0.8rem; color:var(--text-muted); margin-top:2px;">
                  ${last ? `📅 Last: ${DB.formatDateTime(last.timestamp)}` : (I18N.currentLang === 'si' ? 'දත්ත නොමැත' : 'No data')}
                </div>
              </div>
              <span class="badge ${type}" style="padding:4px 10px; font-size:0.8rem; font-weight:700; border-radius:12px; background:rgba(${type === 'profit' ? '16,185,129' : type === 'loss' ? '239,68,68' : '100,116,139'}, 0.15); color:${color};">
                ${last && last.comparison && !last.comparison.isFirst ? `${diff >= 0 ? '+' : ''}${DB.formatCurrency(diff)}` : 'First Update'}
              </span>
            </div>

            <!-- 3 Balances Mini Grid -->
            <div style="display:grid; grid-template-columns:1fr 1fr 1fr; gap:8px; margin:14px 0; background:rgba(0,0,0,0.03); padding:10px; border-radius:var(--radius-sm);">
              <div style="text-align:center;">
                <div style="font-size:0.75rem; color:var(--text-secondary); font-weight:600;">🔄 Reload</div>
                <div style="font-weight:700; font-size:0.95rem; color:var(--accent-blue);">${DB.formatCurrency(s.reloadTotal)}</div>
              </div>
              <div style="text-align:center; border-left:1px solid var(--border-glass); border-right:1px solid var(--border-glass);">
                <div style="font-size:0.75rem; color:var(--text-secondary); font-weight:600;">🏦 Bank</div>
                <div style="font-weight:700; font-size:0.95rem; color:var(--accent-purple);">${DB.formatCurrency(s.bankTotal)}</div>
              </div>
              <div style="text-align:center;">
                <div style="font-size:0.75rem; color:var(--text-secondary); font-weight:600;">💵 Cash</div>
                <div style="font-weight:700; font-size:0.95rem; color:var(--accent-gold);">${DB.formatCurrency(s.cashInDrawer)}</div>
              </div>
            </div>

            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:14px; padding-top:6px; border-top:1px solid var(--border-glass);">
              <span style="font-size:0.9rem; font-weight:700; color:var(--text-secondary);">${I18N.currentLang === 'si' ? 'මුළු ප්‍රාග්ධනය (Total):' : 'Total Capital:'}</span>
              <span style="font-size:1.15rem; font-weight:900; color:var(--text-primary);">${DB.formatCurrency(s.totalCapital)}</span>
            </div>
          </div>

          <button class="btn btn-primary btn-sm" style="width:100%; font-weight:700; margin-top:8px;" onclick="App.selectShopAndOpen('${shop.id}')">
            👉 ${I18N.currentLang === 'si' ? `${shop.name} බලන්න (Open Shop)` : `Open ${shop.name}`}
          </button>
        </div>
      `;
    });

    container.innerHTML = html;
  },

  selectShopAndOpen(shopId) {
    DB.setActiveShop(shopId);
    this.refreshShopSelector();
    this.renderDashboard();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  },

  renderRecentUpdates(shopId) {
    let updates = shopId ? DB.getUpdatesForShop(shopId) : DB.getUpdates(false);
    updates = updates.slice(0, 10);
    const container = document.getElementById('dashRecentUpdates');

    if (updates.length === 0) {
      container.innerHTML = `<div class="empty-state" style="padding:30px;"><div class="empty-icon">📭</div><div class="empty-text">${I18N.currentLang === 'si' ? 'Updates නැහැ' : 'No updates yet'}</div></div>`;
      return;
    }

    let html = '<div class="update-list">';
    updates.forEach(u => {
      const vals = DB.extractValues(u);
      const comp = u.comparison;
      const shop = DB.getShop(u.shopId);

      let diffBadges = '';
      if (comp && !comp.isFirst) {
        const sDiff = comp.sim?.diff ?? 0;
        const bDiff = comp.bank?.diff ?? comp.mobileRental?.diff ?? 0;
        const cDiff = comp.cash?.diff ?? 0;
        const oDiff = comp.overall?.diff ?? 0;
        const oType = comp.overall?.type ?? 'neutral';

        diffBadges = `
          <div class="update-diff" style="margin-top:6px; display:flex; gap:6px; flex-wrap:wrap; align-items:center;">
            <span class="update-diff-badge neutral" style="background:rgba(59,130,246,0.1); color:var(--accent-blue); font-weight:700;">📱 SIMs: ${sDiff >= 0 ? '+' : ''}${DB.formatCurrency(sDiff)}</span>
            <span class="update-diff-badge neutral" style="background:rgba(139,92,246,0.1); color:var(--accent-purple); font-weight:700;">🏦 Bank: ${bDiff >= 0 ? '+' : ''}${DB.formatCurrency(bDiff)}</span>
            <span class="update-diff-badge neutral" style="background:rgba(245,158,11,0.1); color:var(--accent-gold); font-weight:700;">💵 Cash: ${cDiff >= 0 ? '+' : ''}${DB.formatCurrency(cDiff)}</span>
            <span class="update-diff-badge ${oType}" style="font-weight:900;">💰 ${oType === 'profit' ? 'NET PROFIT: +' : oType === 'loss' ? 'NET LOSS: -' : 'BALANCED: '}${DB.formatCurrency(Math.abs(oDiff))}</span>
          </div>`;
      } else {
        diffBadges = `<div class="update-diff" style="margin-top:6px;"><span class="update-diff-badge neutral">📌 ${I18N.currentLang === 'si' ? 'First Update (පළමු Update)' : 'First Update'}</span></div>`;
      }

      html += `
        <div class="update-item" onclick="App.showUpdateDetail('${u.id}')" style="cursor:pointer;">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:6px;">
            <div>
              <span class="update-time">📅 ${DB.formatDateTime(u.timestamp)}</span>
              ${!shopId && shop ? `<span class="badge" style="margin-left:8px; background:rgba(59,130,246,0.15); color:var(--accent-blue); padding:2px 8px; border-radius:10px; font-size:0.75rem; font-weight:700;">🏪 ${shop.name}</span>` : ''}
              ${u.empName ? `<div style="font-size:0.78rem; color:var(--text-muted); margin-top:2px;">🧑‍💼 ${u.empName} ${u.jobRole ? '(' + u.jobRole + ')' : ''}</div>` : ''}
            </div>
            <div style="display:flex; align-items:center; gap:8px;">
              <button type="button" class="btn btn-xs" onclick="event.stopPropagation(); App.shareUpdateViaWhatsApp('${u.id}');" style="background:#16a34a; color:#fff; font-weight:700; padding:3px 7px; font-size:0.75rem; border:none; border-radius:6px; cursor:pointer;" title="Share this update to WhatsApp">📲</button>
              <div style="font-size:1.1rem; font-weight:900; color:var(--accent-green); text-align:right;">
                ${DB.formatCurrency(vals.grossCapital)}
              </div>
            </div>
          </div>
          <div class="update-totals">
            <div class="update-total-item">
              <span class="update-total-label">📱 SIMs Float</span>
              <span class="update-total-value">${DB.formatCurrency(vals.simTotal)}</span>
            </div>
            <div class="update-total-item">
              <span class="update-total-label">🏦 Bank Total</span>
              <span class="update-total-value">${DB.formatCurrency(vals.bankTotal)}</span>
            </div>
            <div class="update-total-item">
              <span class="update-total-label">💵 Cash in Drawer</span>
              <span class="update-total-value">${DB.formatCurrency(vals.totalCash)}</span>
            </div>
            <div class="update-total-item">
              <span class="update-total-label">💰 Gross Capital</span>
              <span class="update-total-value" style="color:var(--accent-green); font-weight:900;">${DB.formatCurrency(vals.grossCapital)}</span>
            </div>
            ${(vals.customerCreditsPending > 0 || vals.repCreditsPending > 0) ? `
              <div class="update-total-item">
                <span class="update-total-label">👤 Cust Credits (+)</span>
                <span class="update-total-value" style="color:var(--accent-gold);">${DB.formatCurrency(vals.customerCreditsPending)}</span>
              </div>
              <div class="update-total-item">
                <span class="update-total-label">🤝 Rep Due (-)</span>
                <span class="update-total-value" style="color:#f97316;">${DB.formatCurrency(vals.repCreditsPending)}</span>
              </div>
              <div class="update-total-item">
                <span class="update-total-label">💎 Net Capital</span>
                <span class="update-total-value" style="color:#38bdf8; font-weight:800;">${DB.formatCurrency(vals.netCapital)}</span>
              </div>
            ` : ''}
          </div>
          ${diffBadges}
        </div>`;
    });
    html += '</div>';
    container.innerHTML = html;
  },



  // ================================================================
  // UPDATE FORM (2-TRACK SYSTEM)
  // ================================================================
  setupUpdateForm() {
    // Inputs in Section 1 (Individual SIMs + Cash Drawer)
    const simInputs = ['simDialog', 'simMobitel', 'simAirtel', 'simHutch', 'simEzcash', 'reloadCashInput', 'reloadHubCashInput'];
    simInputs.forEach(id => {
      const el = document.getElementById(id);
      if (el) {
        el.addEventListener('input', () => this.calculateLiveBalances());
      }
    });

    // Cash Drawer manual input clears denomination chip if mismatched
    const cashDrawerEl = document.getElementById('reloadCashInput');
    if (cashDrawerEl) {
      cashDrawerEl.addEventListener('input', () => {
        if (this.lastReloadDenominations) {
          let sum = 0;
          const map = { n5000: 5000, n2000: 2000, n1000: 1000, n500: 500, n100: 100, n50: 50, n20: 20, n10: 10, coins: 1 };
          Object.keys(map).forEach(k => { sum += (this.lastReloadDenominations[k] || 0) * map[k]; });
          if (Math.abs(sum - (parseFloat(cashDrawerEl.value) || 0)) > 0.01) {
            this.lastReloadDenominations = null; this.lastHubDenominations = null;
            this.renderDenomsSummaryChip(null);
          }
        }
      });
    }

    // Add Bank Row Button
    const addBankBtn = document.getElementById('addBankRowBtn');
    if (addBankBtn) {
      addBankBtn.addEventListener('click', () => {
        this.addBankRow();
      });
    }

    // Add Credit Row Button
    const addCreditBtn = document.getElementById('addCreditRowBtn');
    if (addCreditBtn) {
      addCreditBtn.addEventListener('click', () => {
        this.addCreditRow();
      });
    }

    // Add Router Row Button
    const addRouterBtn = document.getElementById('addRouterRowBtn');
    if (addRouterBtn) {
      addRouterBtn.addEventListener('click', () => {
        this.addRouterRow();
      });
    }

    // Add Topup Row Button
    const addTopupBtn = document.getElementById('addTopupRowBtn');
    if (addTopupBtn) {
      addTopupBtn.addEventListener('click', () => {
        this.addTopupRow();
      });
    }

    // Form submit
    const updateForm = document.getElementById('updateForm');
    if (updateForm) {
      updateForm.addEventListener('submit', (e) => {
        e.preventDefault();
        this.submitUpdate('save_only');
      });
    }

    // Clear button
    const clearBtn = document.getElementById('clearFormBtn');
    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        updateForm.reset();
        const dateEl = document.getElementById('updateDateInput');
        if (dateEl) dateEl.value = DB.getTodayDate();
        const noteEl = document.getElementById('updateNoteInput');
        if (noteEl) noteEl.value = '';
        this.editingUpdateId = null;
        this.lastReloadDenominations = null; this.lastHubDenominations = null;
        this.renderDenomsSummaryChip(null);
        const btn = updateForm.querySelector('button[type="submit"]');
        if (btn) btn.innerHTML = '💾 Save Only';
        const bankContainer = document.getElementById('bankRowsContainer');
        if (bankContainer) bankContainer.innerHTML = '';
        const creditContainer = document.getElementById('creditRowsContainer');
        if (creditContainer) creditContainer.innerHTML = '';
        const routerContainer = document.getElementById('routerRowsContainer');
        if (routerContainer) routerContainer.innerHTML = '';
        const topupContainer = document.getElementById('topupRowsContainer');
        if (topupContainer) topupContainer.innerHTML = '';
        this.addBankRow();
        this.calculateLiveBalances();
      });
    }
  },

  addBankRow(data = {}) {
    const container = document.getElementById('bankRowsContainer');
    if (!container) return;

    this.bankCounter++;
    const rowId = 'bankRow_' + this.bankCounter;
    const row = document.createElement('div');
    row.className = 'bank-row';
    row.id = rowId;

    const banksList = [
      'BOC',
      'Commercial Bank',
      "People's Bank",
      'HNB',
      'Sampath Bank',
      'NTB',
      'Seylan Bank',
      'Pan Asia Bank',
      'NDB',
      'DFCC Bank',
      'Other Bank'
    ];

    const currentBank = data.bank || 'Commercial Bank';
    let optionsHtml = '';
    banksList.forEach(b => {
      optionsHtml += `<option value="${b}" ${b.toLowerCase() === currentBank.toLowerCase() ? 'selected' : ''}>${b}</option>`;
    });
    if (data.bank && !banksList.some(b => b.toLowerCase() === data.bank.toLowerCase())) {
      optionsHtml += `<option value="${data.bank}" selected>${data.bank}</option>`;
    }

    const acctVal = (data.accountAmount !== undefined && data.accountAmount !== null && data.accountAmount !== '') ? data.accountAmount : '';
    const cashVal = (data.cashInDrawer !== undefined && data.cashInDrawer !== null && data.cashInDrawer !== '') ? data.cashInDrawer : '';
    const initialTotal = (parseFloat(acctVal) || 0) + (parseFloat(cashVal) || 0);

    row.innerHTML = `
      <div>
        <label class="form-label" style="font-size:0.75rem;">🏛️ ${I18N.t('upd_bank_acct_lbl') || 'Bank Name'}</label>
        <select class="form-select bank-select">
          ${optionsHtml}
        </select>
      </div>
      <div>
        <label class="form-label" style="font-size:0.75rem;">💳 ${I18N.t('upd_bank_acct_lbl') || 'Account Amount'}</label>
        <input type="number" class="form-input balance-input bank-acct-input" placeholder="0.00" step="0.01" min="0" value="${acctVal}">
      </div>
      <div>
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:2px;">
          <label class="form-label" style="font-size:0.75rem; color:var(--accent-gold); margin-bottom:0;">💵 ${I18N.t('upd_bank_cash_lbl') || 'Bank Cash in Drawer'}</label>
          <button type="button" class="btn btn-xs btn-ghost" onclick="App.openDenominationModalForBankRow('${rowId}')" title="Count Notes" style="font-size:0.7rem; padding:1px 5px; border:1px solid var(--accent-gold); color:var(--accent-gold); line-height:1; font-weight:700;">🧮</button>
        </div>
        <input type="number" class="form-input balance-input bank-cash-input" placeholder="0.00" step="0.01" min="0" value="${cashVal}">
      </div>
      <div style="display:flex; flex-direction:column; align-items:flex-end;">
        <label class="form-label" style="font-size:0.72rem; color:var(--text-muted);">Row Total</label>
        <div class="bank-row-total">${DB.formatCurrency(initialTotal)}</div>
      </div>
      <div style="display:flex; align-items:flex-end;">
        <button type="button" class="bank-row-remove" title="Remove Bank Account" onclick="App.removeBankRow('${rowId}')">🗑️</button>
      </div>
    `;

    container.appendChild(row);

    const acctInput = row.querySelector('.bank-acct-input');
    const cashInput = row.querySelector('.bank-cash-input');
    const select = row.querySelector('.bank-select');

    const updateRow = () => {
      const a = parseFloat(acctInput.value) || 0;
      const c = parseFloat(cashInput.value) || 0;
      row.querySelector('.bank-row-total').textContent = DB.formatCurrency(a + c);
      this.calculateLiveBalances();
    };

    acctInput.addEventListener('input', updateRow);
    cashInput.addEventListener('input', updateRow);
    select.addEventListener('change', () => this.calculateLiveBalances());

    // Check and render Rep Credits alert banner
    // v71: `shopId` was never defined here -> ReferenceError on every new bank row,
    // which stopped the rest of the Update form from rendering (rep-credit banner, live totals)
    const shopSel = document.getElementById('updateShopSelect');
    const shopId = (shopSel && shopSel.value) ? shopSel.value : DB.getActiveShopId();
    const repStats = DB.getRepCreditsStats ? DB.getRepCreditsStats(shopId) : { totalPending: 0 };
    const repBanner = document.getElementById('reloadRepCreditBanner');
    if (repBanner) {
      if (repStats.totalPending > 0) {
        repBanner.style.display = 'block';
        repBanner.innerHTML = `
          <div style="background:linear-gradient(135deg, rgba(234,88,12,0.12) 0%, rgba(234,88,12,0.04) 100%); border:1.5px solid rgba(234,88,12,0.4); border-radius:var(--radius-md); padding:12px 16px;">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
              <div>
                <div style="font-weight:800; font-size:0.95rem; color:#ea580c; display:flex; align-items:center; gap:6px;">
                  <span>🤝</span> <span>රෙෆ්ලට ගෙවීමට ඇති ණය (Rep Credits Due): <strong>${DB.formatCurrency(repStats.totalPending)}</strong></span>
                </div>
                <div style="font-size:0.75rem; color:var(--text-secondary); margin-top:2px;">
                  💡 <em>රෙෆ්ලගෙන් ණයට ගත් රීලෝඩ් තොග නිසා SIM Balances වැඩි වී ඇත. රෙෆ්ට මුදල් ගෙවූ විට Settle කරන්න.</em>
                </div>
              </div>
              <div style="display:flex; gap:6px;">
                <button type="button" class="btn btn-xs" onclick="App.showAddRepCreditModal()" style="font-weight:700; background:#ea580c; color:#fff; border:none; padding:4px 10px;">+ Buy / Add Rep Reload</button>
                <button type="button" class="btn btn-xs btn-ghost" onclick="App.navigateTo('credits'); App.switchLedgerTab('rep_credits');" style="font-weight:700; border:1px solid rgba(234,88,12,0.4); color:#ea580c; padding:4px 10px;">View Ledger</button>
              </div>
            </div>
          </div>
        `;
      } else {
        repBanner.style.display = 'none';
        repBanner.innerHTML = '';
      }
    }

    this.calculateLiveBalances();
  },

  removeBankRow(rowId) {
    const row = document.getElementById(rowId);
    if (row) {
      row.remove();
    }
    const container = document.getElementById('bankRowsContainer');
    if (container && container.children.length === 0) {
      this.addBankRow();
    }
    this.calculateLiveBalances();
  },

  // ---- Dynamic Shift Adjustment Rows ----
  addCreditRow(data = {}) {
    const container = document.getElementById('creditRowsContainer');
    if (!container) return;

    this.creditCounter++;
    const rowId = 'creditRow_' + this.creditCounter;
    const row = document.createElement('div');
    row.className = 'adj-row';
    row.id = rowId;

    const networks = ['Dialog', 'Mobitel', 'Airtel', 'Hutch'];
    const curNet = data.network || 'Dialog';
    let netOpts = networks.map(n => `<option value="${n}" ${n === curNet ? 'selected' : ''}>${n}</option>`).join('');

    const custName = data.customerName || '';
    const phone = data.phone || '';
    const amount = (data.amount !== undefined && data.amount !== null && data.amount !== '') ? data.amount : '';

    row.innerHTML = `
      <div>
        <label class="form-label" style="font-size:0.75rem;">👤 ${I18N.currentLang === 'si' ? 'Customer (පාරිභෝගිකයා)' : 'Customer Name'}</label>
        <input type="text" class="form-input credit-cust-name" placeholder="Name" value="${custName}">
      </div>
      <div>
        <label class="form-label" style="font-size:0.75rem;">📞 Phone / SIM</label>
        <input type="tel" class="form-input credit-phone" placeholder="07X XXXXXXX" value="${phone}">
      </div>
      <div>
        <label class="form-label" style="font-size:0.75rem;">📶 Network</label>
        <select class="form-select credit-network">
          ${netOpts}
        </select>
      </div>
      <div>
        <label class="form-label" style="font-size:0.75rem; color:var(--accent-gold);">💰 ${I18N.currentLang === 'si' ? 'Amount (ණය මුදල)' : 'Credit Amount'}</label>
        <input type="number" class="form-input balance-input credit-amount" placeholder="0.00" step="0.01" min="0" value="${amount}">
      </div>
      <div style="display:flex; align-items:flex-end;">
        <button type="button" class="adj-row-remove" title="Remove" onclick="App.removeCreditRow('${rowId}')">🗑️</button>
      </div>
    `;

    container.appendChild(row);

    const amtInp = row.querySelector('.credit-amount');
    amtInp.addEventListener('input', () => this.calculateLiveBalances());
    row.querySelector('.credit-cust-name').addEventListener('input', () => this.calculateLiveBalances());
    row.querySelector('.credit-network').addEventListener('change', () => this.calculateLiveBalances());

    this.calculateLiveBalances();
  },

  removeCreditRow(rowId) {
    const row = document.getElementById(rowId);
    if (row) row.remove();
    this.calculateLiveBalances();
  },

  addRouterRow(data = {}) {
    const container = document.getElementById('routerRowsContainer');
    if (!container) return;

    this.routerCounter++;
    const rowId = 'routerRow_' + this.routerCounter;
    const row = document.createElement('div');
    row.className = 'adj-row';
    row.id = rowId;

    const networks = ['Dialog', 'Mobitel', 'Airtel', 'Hutch', 'SLT'];
    const curNet = data.network || 'Dialog';
    let netOpts = networks.map(n => `<option value="${n}" ${n === curNet ? 'selected' : ''}>${n}</option>`).join('');

    const routerName = data.routerName || 'Main Shop Router';
    const amount = (data.amount !== undefined && data.amount !== null && data.amount !== '') ? data.amount : '';
    const note = data.note || '';

    row.innerHTML = `
      <div>
        <label class="form-label" style="font-size:0.75rem;">📶 ${I18N.currentLang === 'si' ? 'Router Name (රවුටරය)' : 'Router Name'}</label>
        <input type="text" class="form-input router-name" placeholder="e.g. CCTV / POS Router" value="${routerName}">
      </div>
      <div>
        <label class="form-label" style="font-size:0.75rem;">🌐 Network</label>
        <select class="form-select router-network">
          ${netOpts}
        </select>
      </div>
      <div>
        <label class="form-label" style="font-size:0.75rem; color:var(--accent-purple);">💰 ${I18N.currentLang === 'si' ? 'Amount (වියදම)' : 'Amount'}</label>
        <input type="number" class="form-input balance-input router-amount" placeholder="0.00" step="0.01" min="0" value="${amount}">
      </div>
      <div>
        <label class="form-label" style="font-size:0.75rem;">📝 ${I18N.currentLang === 'si' ? 'Note (සටහන)' : 'Note'}</label>
        <input type="text" class="form-input router-note" placeholder="Optional note" value="${note}">
      </div>
      <div style="display:flex; align-items:flex-end;">
        <button type="button" class="adj-row-remove" title="Remove" onclick="App.removeRouterRow('${rowId}')">🗑️</button>
      </div>
    `;

    container.appendChild(row);

    const amtInp = row.querySelector('.router-amount');
    amtInp.addEventListener('input', () => this.calculateLiveBalances());
    row.querySelector('.router-network').addEventListener('change', () => this.calculateLiveBalances());

    this.calculateLiveBalances();
  },

  removeRouterRow(rowId) {
    const row = document.getElementById(rowId);
    if (row) row.remove();
    this.calculateLiveBalances();
  },

  addTopupRow(data = {}) {
    const container = document.getElementById('topupRowsContainer');
    if (!container) return;

    this.topupCounter++;
    const rowId = 'topupRow_' + this.topupCounter;
    const row = document.createElement('div');
    row.className = 'adj-row';
    row.id = rowId;

    const distName = data.distributorName || '';
    const target = data.networkOrBank || 'Dialog';
    const amount = (data.amount !== undefined && data.amount !== null && data.amount !== '') ? data.amount : '';
    const note = data.note || '';

    row.innerHTML = `
      <div>
        <label class="form-label" style="font-size:0.75rem;">📥 ${I18N.currentLang === 'si' ? 'Depositor / Distributor (නම)' : 'Depositor / Distributor'}</label>
        <input type="text" class="form-input topup-name" placeholder="Agent / Owner Name" value="${distName}">
      </div>
      <div>
        <label class="form-label" style="font-size:0.75rem;">🎯 ${I18N.currentLang === 'si' ? 'Target SIM / Bank (ලැබුණු ගිණුම)' : 'Target SIM / Bank'}</label>
        <input type="text" class="form-input topup-target" placeholder="e.g. Dialog SIM, Commercial Bank" value="${target}">
      </div>
      <div>
        <label class="form-label" style="font-size:0.75rem; color:var(--accent-blue);">💰 ${I18N.currentLang === 'si' ? 'Amount (ලැබුණු මුදල)' : 'Amount Received'}</label>
        <input type="number" class="form-input balance-input topup-amount" placeholder="0.00" step="0.01" min="0" value="${amount}">
      </div>
      <div>
        <label class="form-label" style="font-size:0.75rem;">📝 Reference / Note</label>
        <input type="text" class="form-input topup-note" placeholder="Receipt / Ref No" value="${note}">
      </div>
      <div style="display:flex; align-items:flex-end;">
        <button type="button" class="adj-row-remove" title="Remove" onclick="App.removeTopupRow('${rowId}')">🗑️</button>
      </div>
    `;

    container.appendChild(row);

    const amtInp = row.querySelector('.topup-amount');
    amtInp.addEventListener('input', () => this.calculateLiveBalances());

    this.calculateLiveBalances();
  },

  removeTopupRow(rowId) {
    const row = document.getElementById(rowId);
    if (row) row.remove();
    this.calculateLiveBalances();
  },

  populateUpdateShopSelect() {
    const sel = document.getElementById('updateShopSelect');
    if (!sel) return;
    const shops = DB.getShops(false);
    const activeId = DB.getActiveShopId();
    sel.innerHTML = shops.map(s => `<option value="${s.id}" ${s.id === activeId ? 'selected' : ''}>🏪 ${s.name}</option>`).join('');
    if (!sel._hasChangeListener) {
      sel._hasChangeListener = true;
      sel.addEventListener('change', (e) => {
        const newShopId = e.target.value;
        if (newShopId) {
          DB.setActiveShop(newShopId);
          // v71: updateShopSelectorUI() did not exist -> TypeError, the form never refreshed
          if (typeof this.refreshShopSelector === 'function') this.refreshShopSelector();
          this.renderUpdateForm();
        }
      });
    }
  },

  // v77: tell staff how much of the cash they count belongs to Main (Lesi Pay bills) / is due from branches
  _renderBranchBillUpdateHint(shopId) {
    const el = document.getElementById('bbDrawerHint');
    if (!el || !DB.getBranchBills) return;
    const isSi = I18N.currentLang === 'si';
    const pend = DB.getBranchBills(null).filter(b => b.status !== 'received');
    const hold = pend.filter(b => b.branchShopId === shopId).reduce((s, b) => s + (parseFloat(b.amount) || 0), 0);
    const recv = pend.filter(b => b.hubShopId === shopId).reduce((s, b) => s + (parseFloat(b.amount) || 0), 0);
    if (hold <= 0 && recv <= 0) { el.style.display = 'none'; el.innerHTML = ''; return; }
    const parts = [];
    if (hold > 0) parts.push(isSi
      ? `🧾 ලාච්චුවේ <b>Main එකේ Lesi Pay මුදල් ${DB.formatCurrency(hold)}</b> තියෙන්න ඕනේ. ඒකත් එක්කම ලාච්චුව ගණන් කරන්න, ඒක ලාභයක් ලෙස ගණන් වෙන්නේ නෑ.`
      : `🧾 Your drawer should hold <b>${DB.formatCurrency(hold)} of Main's Lesi Pay money</b>. Count it with the drawer; it is not counted as profit.`);
    if (recv > 0) parts.push(isSi
      ? `🧾 Branch වලින් තවම ලැබෙන්න ඕන Lesi Pay මුදල් <b>${DB.formatCurrency(recv)}</b>. Lesi Pay balance එක අඩු වෙලා තිබුණත් ඒක පාඩුවක් නෙවෙයි.`
      : `🧾 Still to receive from branches: <b>${DB.formatCurrency(recv)}</b>. The lower Lesi Pay balance is not a loss.`);
    el.innerHTML = parts.join('<br>');
    el.style.display = 'block';
  },

  renderUpdateForm() {
    this.populateUpdateShopSelect();
    const shopId = DB.getActiveShopId();
    if (!shopId) return;
    this._renderBranchBillUpdateHint(shopId); // v77

    const dateEl = document.getElementById('updateDateInput');
    if (dateEl && (!this.editingUpdateId || !dateEl.value)) {
      dateEl.value = DB.getTodayDate();
    }

    const prevUpdate = DB.getLastUpdate(shopId);

    // Show previous update info & hints
    if (prevUpdate) {
      const prevVals = DB.extractValues(prevUpdate);
      const prevInfo = document.getElementById('prevUpdateInfo');
      if (prevInfo) prevInfo.style.display = 'block';
      const prevTime = document.getElementById('prevUpdateTime');
      if (prevTime) prevTime.textContent = DB.formatDateTime(prevUpdate.timestamp);

      const prevSummary = document.getElementById('prevUpdateSummary');
      if (prevSummary) {
        prevSummary.innerHTML = `
          <div class="result-item"><div class="result-label">🔄 Reload Total</div><div class="result-value" style="color:var(--accent-blue);">${DB.formatCurrency(prevVals.reloadTotal)}</div></div>
          <div class="result-item"><div class="result-label">🏦 Bank Total</div><div class="result-value" style="color:var(--accent-purple);">${DB.formatCurrency(prevVals.bankTotal)}</div></div>
          <div class="result-item"><div class="result-label">💵 Cash Drawer</div><div class="result-value" style="color:var(--accent-gold);">${DB.formatCurrency(prevVals.totalCash)}</div></div>
          <div class="result-item"><div class="result-label">💰 Grand Total Capital</div><div class="result-value" style="font-weight:800; color:var(--accent-green);">${DB.formatCurrency(prevVals.totalCapital)}</div></div>
        `;
      }

      // Hints under Section 1 & 2 inputs
      const setHint = (id, label, val) => {
        const el = document.getElementById(id);
        if (el) el.textContent = `${label}: ${DB.formatCurrency(val)}`;
      };
      setHint('prevDialogHint', 'Prev', prevVals.dialog);
      setHint('prevMobitelHint', 'Prev', prevVals.mobitel);
      setHint('prevAirtelHint', 'Prev', prevVals.airtel);
      setHint('prevHutchHint', 'Prev', prevVals.hutch);
      setHint('prevEzcashHint', 'Prev', prevVals.ezcash);
      setHint('prevReloadCashHint', I18N.t('upd_prev_cash_hint') || (I18N.currentLang === 'si' ? 'කලින් ලාච්චුවේ මුදල' : 'Previous Cash Drawer'), prevVals.reloadCash);
      setHint('prevHubCashHint', I18N.t('upd_prev_hub_hint') || (I18N.currentLang === 'si' ? 'කලින් හබ් මුදල' : 'Previous Hub Cash'), prevVals.hubCash || 0);
      this.renderDenomsSummaryChip(this.lastReloadDenominations);
    } else {
      const prevInfo = document.getElementById('prevUpdateInfo');
      if (prevInfo) prevInfo.style.display = 'none';
      ['prevDialogHint', 'prevMobitelHint', 'prevAirtelHint', 'prevHutchHint', 'prevEzcashHint', 'prevReloadCashHint', 'prevHubCashHint'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.textContent = '';
      });
      this.renderDenomsSummaryChip(this.lastReloadDenominations);
    }

    // If bankRowsContainer is empty and not editing, add 1 initial bank row
    const container = document.getElementById('bankRowsContainer');
    if (container && container.children.length === 0 && !this.editingUpdateId) {
      this.addBankRow();
    }

    this.calculateLiveBalances();
  },

  calculateLiveBalances() {
    // 1. Reload Track
    const dialog = parseFloat(document.getElementById('simDialog')?.value) || 0;
    const mobitel = parseFloat(document.getElementById('simMobitel')?.value) || 0;
    const airtel = parseFloat(document.getElementById('simAirtel')?.value) || 0;
    const hutch = parseFloat(document.getElementById('simHutch')?.value) || 0;
    const ezcash = parseFloat(document.getElementById('simEzcash')?.value) || 0;
    const reloadCash = parseFloat(document.getElementById('reloadCashInput')?.value) || 0;
    const reloadHubCash = parseFloat(document.getElementById('reloadHubCashInput')?.value) || 0;

    const reloadSimTotal = dialog + mobitel + airtel + hutch + ezcash;
    const reloadDrawerTotal = reloadCash + reloadHubCash;
    const reloadFullTotal = reloadSimTotal + reloadDrawerTotal;

    const liveReloadSimTotalEl = document.getElementById('liveReloadSimTotal');
    if (liveReloadSimTotalEl) liveReloadSimTotalEl.textContent = DB.formatCurrency(reloadSimTotal);

    const liveReloadDrawerTotalEl = document.getElementById('liveReloadDrawerTotal');
    if (liveReloadDrawerTotalEl) liveReloadDrawerTotalEl.textContent = DB.formatCurrency(reloadDrawerTotal);

    const liveReloadFullTotalEl = document.getElementById('liveReloadFullTotal');
    if (liveReloadFullTotalEl) liveReloadFullTotalEl.textContent = DB.formatCurrency(reloadFullTotal);

    const liveSimsSubVal = document.getElementById('liveSimsSubVal');
    if (liveSimsSubVal) liveSimsSubVal.textContent = DB.formatCurrency(reloadSimTotal);

    const liveDrawerCashSubVal = document.getElementById('liveDrawerCashSubVal');
    if (liveDrawerCashSubVal) liveDrawerCashSubVal.textContent = DB.formatCurrency(reloadDrawerTotal);

    // 2. Bank Track
    let totalBankAcct = 0;
    let totalBankCash = 0;
    let bankGrandTotal = 0;

    const bankRows = document.querySelectorAll('#bankRowsContainer .bank-row');
    bankRows.forEach(row => {
      const a = parseFloat(row.querySelector('.bank-acct-input')?.value) || 0;
      const c = parseFloat(row.querySelector('.bank-cash-input')?.value) || 0;
      totalBankAcct += a;
      totalBankCash += c;
      const rowTotal = a + c;
      const rowTotalEl = row.querySelector('.bank-row-total');
      if (rowTotalEl) rowTotalEl.textContent = DB.formatCurrency(rowTotal);
      bankGrandTotal += rowTotal;
    });

    const liveBankTotalEl = document.getElementById('liveBankTotal');
    if (liveBankTotalEl) liveBankTotalEl.textContent = DB.formatCurrency(bankGrandTotal);

    const liveBankAcctSubVal = document.getElementById('liveBankAcctSubVal');
    if (liveBankAcctSubVal) liveBankAcctSubVal.textContent = DB.formatCurrency(totalBankAcct);

    const liveBankCashSubVal = document.getElementById('liveBankCashSubVal');
    if (liveBankCashSubVal) liveBankCashSubVal.textContent = DB.formatCurrency(totalBankCash);

    // Section 4 Live 2 Pillars (Reload Total + Bank Total) & Grand Total
    const totalCashInDrawer = reloadDrawerTotal + totalBankCash;

    // Pillar 1: Reload Total (Section 1 + Section 2)
    const liveReloadBreakdownVal = document.getElementById('liveReloadBreakdownVal');
    if (liveReloadBreakdownVal) liveReloadBreakdownVal.textContent = DB.formatCurrency(reloadFullTotal);

    const grandReloadSimsSub = document.getElementById('grandReloadSimsSub');
    if (grandReloadSimsSub) grandReloadSimsSub.textContent = DB.formatCurrency(reloadSimTotal);

    const grandReloadCashSub = document.getElementById('grandReloadCashSub');
    if (grandReloadCashSub) grandReloadCashSub.textContent = DB.formatCurrency(reloadDrawerTotal);

    // Pillar 2: Bank Total (Section 3)
    const liveBankBreakdownVal = document.getElementById('liveBankBreakdownVal');
    if (liveBankBreakdownVal) liveBankBreakdownVal.textContent = DB.formatCurrency(bankGrandTotal);

    const grandBankAcctSub = document.getElementById('grandBankAcctSub');
    if (grandBankAcctSub) grandBankAcctSub.textContent = DB.formatCurrency(totalBankAcct);

    const grandBankCashSub = document.getElementById('grandBankCashSub');
    if (grandBankCashSub) grandBankCashSub.textContent = DB.formatCurrency(totalBankCash);

    // Dynamic equation in Grand Total
    const formulaReloadVal = document.getElementById('formulaReloadVal');
    if (formulaReloadVal) formulaReloadVal.textContent = DB.formatCurrency(reloadFullTotal);

    const formulaBankVal = document.getElementById('formulaBankVal');
    if (formulaBankVal) formulaBankVal.textContent = DB.formatCurrency(bankGrandTotal);

    // Auxiliary Cash breakdown elements
    const auxReloadCashSub = document.getElementById('auxReloadCashSub');
    if (auxReloadCashSub) auxReloadCashSub.textContent = DB.formatCurrency(reloadDrawerTotal);

    const auxBankCashSub = document.getElementById('auxBankCashSub');
    if (auxBankCashSub) auxBankCashSub.textContent = DB.formatCurrency(totalBankCash);

    const liveCashBreakdownVal = document.getElementById('liveCashBreakdownVal');
    if (liveCashBreakdownVal) liveCashBreakdownVal.textContent = DB.formatCurrency(totalCashInDrawer);

    const liveSimsBreakdownVal = document.getElementById('liveSimsBreakdownVal');
    if (liveSimsBreakdownVal) liveSimsBreakdownVal.textContent = DB.formatCurrency(reloadSimTotal);

    // Section 2.5: Shift Adjustments
    let creditsTotal = 0;
    document.querySelectorAll('#creditRowsContainer .credit-amount').forEach(inp => {
      creditsTotal += parseFloat(inp.value) || 0;
    });

    let routersTotal = 0;
    document.querySelectorAll('#routerRowsContainer .router-amount').forEach(inp => {
      routersTotal += parseFloat(inp.value) || 0;
    });

    let topupsTotal = 0;
    document.querySelectorAll('#topupRowsContainer .topup-amount').forEach(inp => {
      topupsTotal += parseFloat(inp.value) || 0;
    });

    const shiftAdjNet = creditsTotal - topupsTotal; // v72: router = expense (shown on its own line)
    const liveAdjTotalEl = document.getElementById('liveAdjTotal');
    if (liveAdjTotalEl) {
      const sign = shiftAdjNet >= 0 ? '+' : '';
      liveAdjTotalEl.textContent = `${sign}${DB.formatCurrency(shiftAdjNet)}`;
      liveAdjTotalEl.style.color = shiftAdjNet >= 0 ? 'var(--accent-gold)' : 'var(--accent-purple)';
    }
    const liveAdjBreakdownEl = document.getElementById('liveAdjBreakdown');
    if (liveAdjBreakdownEl) {
      liveAdjBreakdownEl.textContent = `Credits (+): ${DB.formatCurrency(creditsTotal)} | Top-ups (-): ${DB.formatCurrency(topupsTotal)} | 📡 Router Expense (වියදම): ${DB.formatCurrency(routersTotal)}`;
    }

    const shopSelectEl = document.getElementById('updateShopSelect');
    const shopId = (shopSelectEl && shopSelectEl.value) ? shopSelectEl.value : DB.getActiveShopId();
    const custCreditStats = (shopId && DB.getCreditsStats) ? DB.getCreditsStats(shopId) : { totalPending: 0, countPending: 0 };
    const repCreditStats = (shopId && DB.getRepCreditsStats) ? DB.getRepCreditsStats(shopId) : { totalPending: 0, pendingCount: 0 };

    const custCreditsPending = custCreditStats.totalPending || 0;
    const repCreditsPending = repCreditStats.totalPending || 0;

    // 3. Physical + Gross Assets + True Net Capital
    const physicalCapital = reloadFullTotal + bankGrandTotal;
    const grossCapital = physicalCapital + custCreditsPending;
    const netCapital = grossCapital - repCreditsPending;

    const liveCustCreditsVal = document.getElementById('liveCustCreditsVal');
    if (liveCustCreditsVal) liveCustCreditsVal.textContent = DB.formatCurrency(custCreditsPending);

    const liveCustCreditCountPill = document.getElementById('liveCustCreditCountPill');
    if (liveCustCreditCountPill) liveCustCreditCountPill.textContent = `${custCreditStats.countPending || 0} Pending`;

    const formulaCustCreditVal = document.getElementById('formulaCustCreditVal');
    if (formulaCustCreditVal) formulaCustCreditVal.textContent = DB.formatCurrency(custCreditsPending);

    const livePhysicalCapitalSub = document.getElementById('livePhysicalCapitalSub');
    if (livePhysicalCapitalSub) livePhysicalCapitalSub.textContent = DB.formatCurrency(physicalCapital);

    const totalCapitalEl = document.getElementById('updateTotalCapital');
    if (totalCapitalEl) totalCapitalEl.textContent = DB.formatCurrency(grossCapital);

    const liveRepCreditsDueVal = document.getElementById('liveRepCreditsDueVal');
    if (liveRepCreditsDueVal) liveRepCreditsDueVal.textContent = DB.formatCurrency(repCreditsPending);

    const liveRepCreditCountPill = document.getElementById('liveRepCreditCountPill');
    if (liveRepCreditCountPill) liveRepCreditCountPill.textContent = `${repCreditStats.pendingCount || 0} Pending`;

    const liveTrueNetCapitalVal = document.getElementById('liveTrueNetCapitalVal');
    if (liveTrueNetCapitalVal) liveTrueNetCapitalVal.textContent = DB.formatCurrency(netCapital);

    // Render live pending credits & rep credits breakdown panel right below Section 4
    this.renderLiveUpdateCreditsBreakdown(shopId);

    // Diffs vs Previous Update
    const prevUpdate = shopId ? DB.getLastUpdate(shopId) : null;
    const simsDiffBadge = document.getElementById('liveSimsDiffBadge');
    const cashDrawerDiffBadge = document.getElementById('liveCashDrawerDiffBadge');
    const reloadFullDiffBadge = document.getElementById('liveReloadFullDiffBadge');
    const bankDiffBadge = document.getElementById('liveBankDiffBadge');
    const overallDiffBadge = document.getElementById('updateOverallDiffBadge');
    const container = document.getElementById('overallSummaryPreview');

    if (!prevUpdate) {
      if (simsDiffBadge) simsDiffBadge.innerHTML = '<span style="font-size:0.8rem; color:var(--text-muted);">First Update</span>';
      if (cashDrawerDiffBadge) cashDrawerDiffBadge.innerHTML = '<span style="font-size:0.8rem; color:var(--text-muted);">First Update</span>';
      if (reloadFullDiffBadge) reloadFullDiffBadge.innerHTML = '<span style="font-size:0.8rem; color:var(--text-muted);">First Update</span>';
      if (bankDiffBadge) bankDiffBadge.innerHTML = '<span style="font-size:0.8rem; color:var(--text-muted);">First Update</span>';
      if (overallDiffBadge) overallDiffBadge.innerHTML = '<span style="font-size:0.8rem; color:var(--text-muted);">First Update</span>';
      if (container) container.style.display = 'none';
      return;
    }

    const prevVals = DB.extractValues(prevUpdate);
    const simsDiff = reloadSimTotal - prevVals.simTotal;
    const prevReloadDrawer = (prevVals.reloadDrawerTotal !== undefined)
      ? prevVals.reloadDrawerTotal
      : (prevVals.reloadCash || 0);
    const drawerCashDiff = reloadDrawerTotal - prevReloadDrawer;
    const reloadFullDiff = reloadFullTotal - (prevVals.reloadTotal || (prevVals.simTotal + prevReloadDrawer));
    const bankDiff = bankGrandTotal - prevVals.bankTotal;
    const cashFlowDiff = totalCashInDrawer - (prevVals.totalCash || 0);
    const physicalDiff = physicalCapital - prevVals.totalCapital;
    const prevNetBase = prevVals.hasCreditSnapshot ? prevVals.netCapital : prevVals.totalCapital;
    // v71: same ledger engine as the saved result, so the preview matches what gets saved
    // v72: router reload is an EXPENSE -> profit after router expense
    let adjustedDiff = (netCapital + creditsTotal) - (prevNetBase + topupsTotal);
    let previewRouterExp = routersTotal;
    let previewTrading = adjustedDiff + routersTotal;
    if (!this.editingUpdateId && DB.previewOverallDiff) {
      const pv = DB.previewOverallDiff(shopId, physicalCapital, creditsTotal, routersTotal, topupsTotal);
      if (pv) { adjustedDiff = pv.diff; previewRouterExp = pv.routerExpense; previewTrading = pv.tradingResult; }
    }

    const formatBadge = (diff) => {
      const type = diff > 0 ? 'profit' : diff < 0 ? 'loss' : 'neutral';
      const icon = diff > 0 ? '▲' : diff < 0 ? '▼' : '➖';
      const color = type === 'profit' ? 'var(--accent-green)' : type === 'loss' ? 'var(--accent-red)' : 'var(--text-muted)';
      return `<span style="font-size:0.82rem; font-weight:700; color:${color};">${icon} ${diff >= 0 ? '+' : ''}${DB.formatCurrency(diff)}</span>`;
    };

    if (simsDiffBadge) simsDiffBadge.innerHTML = formatBadge(simsDiff);
    if (cashDrawerDiffBadge) cashDrawerDiffBadge.innerHTML = formatBadge(drawerCashDiff);
    if (reloadFullDiffBadge) reloadFullDiffBadge.innerHTML = formatBadge(reloadFullDiff);
    if (bankDiffBadge) bankDiffBadge.innerHTML = formatBadge(bankDiff);
    if (overallDiffBadge) overallDiffBadge.innerHTML = formatBadge(adjustedDiff);

    if (container) {
      container.style.display = 'block';

      const getCardInfo = (diff) => {
        const type = diff > 0 ? 'profit' : diff < 0 ? 'loss' : 'neutral';
        const icon = diff > 0 ? '▲ +' : diff < 0 ? '▼ -' : '➖ ';
        const color = type === 'profit' ? 'var(--accent-green)' : type === 'loss' ? 'var(--accent-red)' : 'var(--text-muted)';
        const bg = type === 'profit' ? 'rgba(16,185,129,0.08)' : type === 'loss' ? 'rgba(239,68,68,0.08)' : 'rgba(100,116,139,0.08)';
        const border = type === 'profit' ? 'rgba(16,185,129,0.3)' : type === 'loss' ? 'rgba(239,68,68,0.3)' : 'rgba(100,116,139,0.25)';
        const textVal = `${icon}${DB.formatCurrency(Math.abs(diff))}`;
        const statusLabel = type === 'profit' ? 'Profit (ලාභ)' : type === 'loss' ? 'Loss (අලාභ)' : 'Balanced (සමබරයි)';
        return { type, icon, color, bg, border, textVal, statusLabel };
      };

      const rCard = getCardInfo(reloadFullDiff);
      const bCard = getCardInfo(bankDiff);
      const cCard = getCardInfo(cashFlowDiff);
      const netCard = getCardInfo(adjustedDiff);

      container.innerHTML = `
        <div style="background:var(--bg-glass-card); border:1.5px solid var(--border-glass); border-radius:var(--radius-md); padding:16px 18px; box-shadow:0 4px 16px rgba(0,0,0,0.04);">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:12px; padding-bottom:8px; border-bottom:1px solid rgba(0,0,0,0.08);">
            <div style="font-size:0.85rem; font-weight:800; color:var(--text-primary); text-transform:uppercase; letter-spacing:0.5px;">
              📊 INDEPENDENT MARGINS & OPERATING RESULTS (තනි තනි මාර්ජින්)
            </div>
            <span style="font-size:0.75rem; font-weight:600; color:var(--text-muted);">Vs Previous Update</span>
          </div>

          <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(180px, 1fr)); gap:12px;">
            <!-- 1. Reload Track Margin -->
            <div style="padding:12px 14px; border-radius:var(--radius-sm); background:${rCard.bg}; border:1.5px solid ${rCard.border};">
              <div style="display:flex; justify-content:space-between; align-items:center;">
                <span style="font-size:0.75rem; font-weight:700; color:var(--accent-blue); text-transform:uppercase;">🔄 Reload Margin</span>
                <span style="font-size:0.68rem; font-weight:700; color:${rCard.color};">${rCard.statusLabel}</span>
              </div>
              <div style="font-size:1.15rem; font-weight:900; color:${rCard.color}; margin-top:3px;">
                ${rCard.textVal}
              </div>
              <div style="font-size:0.75rem; color:var(--text-secondary); margin-top:2px;">
                Reload Total: ${DB.formatCurrency(reloadFullTotal)}
              </div>
            </div>

            <!-- 2. Bank Track Margin -->
            <div style="padding:12px 14px; border-radius:var(--radius-sm); background:${bCard.bg}; border:1.5px solid ${bCard.border};">
              <div style="display:flex; justify-content:space-between; align-items:center;">
                <span style="font-size:0.75rem; font-weight:700; color:var(--accent-purple); text-transform:uppercase;">🏦 Bank Margin</span>
                <span style="font-size:0.68rem; font-weight:700; color:${bCard.color};">${bCard.statusLabel}</span>
              </div>
              <div style="font-size:1.15rem; font-weight:900; color:${bCard.color}; margin-top:3px;">
                ${bCard.textVal}
              </div>
              <div style="font-size:0.75rem; color:var(--text-secondary); margin-top:2px;">
                Bank Total: ${DB.formatCurrency(bankGrandTotal)}
              </div>
            </div>

            <!-- 3. Drawer Cash Flow -->
            <div style="padding:12px 14px; border-radius:var(--radius-sm); background:${cCard.bg}; border:1.5px solid ${cCard.border};">
              <div style="display:flex; justify-content:space-between; align-items:center;">
                <span style="font-size:0.75rem; font-weight:700; color:var(--accent-gold); text-transform:uppercase;">💵 Drawer Cash Flow</span>
                <span style="font-size:0.68rem; font-weight:700; color:${cCard.color};">${cCard.statusLabel}</span>
              </div>
              <div style="font-size:1.15rem; font-weight:900; color:${cCard.color}; margin-top:3px;">
                ${cCard.textVal}
              </div>
              <div style="font-size:0.75rem; color:var(--text-secondary); margin-top:2px;">
                Drawer Cash: ${DB.formatCurrency(totalCashInDrawer)}
              </div>
            </div>

            <!-- 4. Net Operating Margin -->
            <div style="padding:12px 14px; border-radius:var(--radius-sm); background:${netCard.bg}; border:2px solid ${netCard.border};">
              <div style="display:flex; justify-content:space-between; align-items:center;">
                <span style="font-size:0.75rem; font-weight:800; color:var(--text-primary); text-transform:uppercase;">⚖️ Net Operating Margin</span>
                <span style="font-size:0.68rem; font-weight:800; color:${netCard.color};">${netCard.statusLabel}</span>
              </div>
              <div style="font-size:1.25rem; font-weight:900; color:${netCard.color}; margin-top:3px;">
                ${netCard.textVal}
              </div>
              <div style="font-size:0.75rem; color:var(--text-secondary); margin-top:2px;">
                Net Capital: <strong>${DB.formatCurrency(netCapital)}</strong> (Gross: ${DB.formatCurrency(grossCapital)})
              </div>
              ${previewRouterExp > 0 ? `<div style="font-size:0.75rem; color:var(--text-secondary); margin-top:4px; border-top:1px dashed var(--border-glass); padding-top:4px;">
                🔄 Reload ලාභය: <strong>${previewTrading >= 0 ? '+' : ''}${DB.formatCurrency(previewTrading)}</strong><br>
                📡 Router වියදම (Expense): <strong style="color:var(--accent-gold);">-${DB.formatCurrency(previewRouterExp)}</strong>
              </div>` : ''}
            </div>
          </div>
        </div>
      `;
    }
  },

  renderLiveUpdateCreditsBreakdown(shopId) {
    const panel = document.getElementById('liveUpdateCreditsPanel');
    if (!panel) return;
    const isSi = I18N.currentLang === 'si';
    const pendingCust = (shopId && DB.getCredits) ? DB.getCredits(shopId, false) : [];
    const pendingRep = (shopId && DB.getRepCredits) ? DB.getRepCredits(shopId, false) : [];

    if (pendingCust.length === 0 && pendingRep.length === 0) {
      panel.innerHTML = '';
      return;
    }

    const custTotal = pendingCust.reduce((s, c) => s + (parseFloat(c.amount) || 0), 0);
    const repTotal = pendingRep.reduce((s, r) => s + (parseFloat(r.amount) || 0), 0);

    const custRows = pendingCust.map(c => `
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; padding:7px 10px; background:rgba(255,255,255,0.03); border:1px solid rgba(255,255,255,0.07); border-radius:6px; font-size:0.8rem;">
        <div style="min-width:0; flex:1;">
          <div style="font-weight:700; color:var(--text-primary); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">👤 ${c.customerName} <span style="font-size:0.7rem; color:var(--text-muted); font-weight:500;">(${c.network || 'SIM'}${c.phone ? ' • ' + c.phone : ''})</span></div>
          <div style="font-size:0.7rem; color:var(--text-muted);">📅 ${DB.formatDate(c.date)} ${c.note ? '• ' + c.note : ''}</div>
        </div>
        <div style="display:flex; align-items:center; gap:8px; flex-shrink:0;">
          <strong style="color:var(--accent-gold); font-size:0.88rem;">${DB.formatCurrency(c.amount)}</strong>
          <button type="button" class="btn btn-xs btn-success" onclick="App.promptSettleCredit('${c.id}')" style="padding:3px 8px; font-size:0.72rem; font-weight:700; background:#16a34a; border:none; border-radius:5px; color:#fff; cursor:pointer;" title="Settle & Add to Cash Drawer">✅ Settle</button>
        </div>
      </div>
    `).join('');

    const repRows = pendingRep.map(r => `
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; padding:7px 10px; background:rgba(255,255,255,0.03); border:1px solid rgba(234,88,12,0.2); border-radius:6px; font-size:0.8rem;">
        <div style="min-width:0; flex:1;">
          <div style="font-weight:700; color:var(--text-primary); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">🤝 ${r.repName} <span style="font-size:0.7rem; color:#fdba74; font-weight:600;">(${r.network || 'SIM'})</span></div>
          <div style="font-size:0.7rem; color:var(--text-muted);">📅 Taken: ${DB.formatDate(r.takenDate)} • Due: ${DB.formatDate(r.dueDate)}</div>
        </div>
        <div style="display:flex; align-items:center; gap:8px; flex-shrink:0;">
          <strong style="color:#f97316; font-size:0.88rem;">${DB.formatCurrency(r.amount)}</strong>
          <button type="button" class="btn btn-xs" onclick="App.showSettleRepCreditModal('${r.id}')" style="padding:3px 8px; font-size:0.72rem; font-weight:700; background:#ea580c; border:none; border-radius:5px; color:#fff; cursor:pointer;" title="Settle Rep Payment">💰 Settle</button>
        </div>
      </div>
    `).join('');

    panel.innerHTML = `
      <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(280px, 1fr)); gap:12px;">
        ${pendingCust.length > 0 ? `
          <div style="background:rgba(245,158,11,0.06); border:1px solid rgba(245,158,11,0.3); border-radius:var(--radius-sm); padding:12px;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
              <div style="font-size:0.82rem; font-weight:800; color:var(--accent-gold);">
                👤 ${isSi ? 'දැනට ලැබීමට ඇති Customer Credits' : 'Pending Customer Credits'} (${pendingCust.length})
              </div>
              <strong style="color:var(--accent-gold); font-size:0.9rem;">${DB.formatCurrency(custTotal)}</strong>
            </div>
            <div style="display:flex; flex-direction:column; gap:6px; max-height:190px; overflow-y:auto;">
              ${custRows}
            </div>
          </div>
        ` : ''}
        ${pendingRep.length > 0 ? `
          <div style="background:rgba(234,88,12,0.06); border:1px solid rgba(234,88,12,0.3); border-radius:var(--radius-sm); padding:12px;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
              <div style="font-size:0.82rem; font-weight:800; color:#fb923c;">
                🤝 ${isSi ? 'රෙෆ්ලට ගෙවීමට ඇති ණය (Rep Credits)' : 'Pending Rep Credits Due'} (${pendingRep.length})
              </div>
              <strong style="color:#f97316; font-size:0.9rem;">${DB.formatCurrency(repTotal)}</strong>
            </div>
            <div style="display:flex; flex-direction:column; gap:6px; max-height:190px; overflow-y:auto;">
              ${repRows}
            </div>
          </div>
        ` : ''}
      </div>
    `;
  },

  submitUpdate(action = 'save_only') {
    const shopSelectEl = document.getElementById('updateShopSelect');
    const shopId = (shopSelectEl && shopSelectEl.value) ? shopSelectEl.value : DB.getActiveShopId();
    if (!shopId) {
      this.showToast(I18N.currentLang === 'si' ? 'කරුණාකර සාප්පුවක් තෝරන්න (Please select a shop)' : 'Please select a shop first', 'error');
      return;
    }

    const empName = document.getElementById('empName').value.trim();
    const jobRole = document.getElementById('jobRole').value.trim();
    if (empName) {
      DB.saveEmployee(empName, jobRole);
      this.refreshEmployeeDatalist();
    }

    if (!empName) {
      this.showToast(I18N.currentLang === 'si' ? 'කරුණාකර සේවකයාගේ නම ඇතුළත් කරන්න' : 'Please enter Employee Name', 'error');
      return;
    }

    const dateInput = document.getElementById('updateDateInput');
    const updateDate = (dateInput && dateInput.value) ? dateInput.value : DB.getTodayDate();
    const notes = document.getElementById('updateNoteInput')?.value.trim() || '';

    // Section 1: Reload inputs
    const dialog = parseFloat(document.getElementById('simDialog')?.value) || 0;
    const mobitel = parseFloat(document.getElementById('simMobitel')?.value) || 0;
    const airtel = parseFloat(document.getElementById('simAirtel')?.value) || 0;
    const hutch = parseFloat(document.getElementById('simHutch')?.value) || 0;
    const ezcash = parseFloat(document.getElementById('simEzcash')?.value) || 0;
    const reloadCash = parseFloat(document.getElementById('reloadCashInput')?.value) || 0;
    const reloadHubCash = parseFloat(document.getElementById('reloadHubCashInput')?.value) || 0;

    // Section 2: Bank inputs
    const bankRows = document.querySelectorAll('#bankRowsContainer .bank-row');
    const banks = [];
    bankRows.forEach(row => {
      const bank = row.querySelector('.bank-select')?.value || 'Commercial Bank';
      const accountAmount = parseFloat(row.querySelector('.bank-acct-input')?.value) || 0;
      const cashInDrawer = parseFloat(row.querySelector('.bank-cash-input')?.value) || 0;
      const denominations = row._denominations || null;
      if (accountAmount > 0 || cashInDrawer > 0 || bankRows.length === 1) {
        banks.push({ bank, accountAmount, cashInDrawer, denominations });
      }
    });

    // Section 2.5: Shift Adjustments
    const creditRows = document.querySelectorAll('#creditRowsContainer .adj-row');
    const credits = [];
    creditRows.forEach(row => {
      const customerName = row.querySelector('.credit-cust-name')?.value.trim();
      const phone = row.querySelector('.credit-phone')?.value.trim() || '';
      const network = row.querySelector('.credit-network')?.value || 'Dialog';
      const amount = parseFloat(row.querySelector('.credit-amount')?.value) || 0;
      if (amount > 0 && customerName) {
        credits.push({ customerName, phone, network, amount });
      }
    });

    const routerRows = document.querySelectorAll('#routerRowsContainer .adj-row');
    const routers = [];
    routerRows.forEach(row => {
      const routerName = row.querySelector('.router-name')?.value.trim() || 'Shop Router';
      const network = row.querySelector('.router-network')?.value || 'Dialog';
      const amount = parseFloat(row.querySelector('.router-amount')?.value) || 0;
      const note = row.querySelector('.router-note')?.value.trim() || '';
      if (amount > 0) {
        routers.push({ routerName, network, amount, note });
      }
    });

    const topupRows = document.querySelectorAll('#topupRowsContainer .adj-row');
    const topups = [];
    topupRows.forEach(row => {
      const distributorName = row.querySelector('.topup-name')?.value.trim() || 'Distributor';
      const networkOrBank = row.querySelector('.topup-target')?.value || 'Dialog';
      const amount = parseFloat(row.querySelector('.topup-amount')?.value) || 0;
      const note = row.querySelector('.topup-note')?.value.trim() || '';
      if (amount > 0) {
        topups.push({ distributorName, networkOrBank, amount, note });
      }
    });

    const hasReloadData = (dialog + mobitel + airtel + hutch + ezcash + reloadCash + reloadHubCash) > 0;
    const hasBankData = banks.some(b => (b.accountAmount + b.cashInDrawer) > 0);
    const hasAdjData = credits.length > 0 || routers.length > 0 || topups.length > 0;

    if (!hasReloadData && !hasBankData && !hasAdjData) {
      this.showToast(I18N.currentLang === 'si' ? 'අවම වශයෙන් එක් අගයක් හෝ ඇතුළත් කරන්න' : 'Please enter at least one balance amount', 'error');
      return;
    }

    const updatePayload = {
      shopId,
      empName,
      jobRole,
      date: updateDate,
      reload: {
        dialog,
        mobitel,
        airtel,
        hutch,
        ezcash,
        cashInDrawer: reloadCash,
        hubCash: reloadHubCash,
        drawerTotal: reloadCash + reloadHubCash,
        denominations: this.lastReloadDenominations || null,
        hubDenominations: this.lastHubDenominations || null
      },
      mobileRental: {
        banks
      },
      notes,
      adjustments: {
        credits,
        routers,
        topups
      }
    };

    let update;
    if (this.editingUpdateId) {
      update = DB.editUpdate(this.editingUpdateId, updatePayload);
      this.editingUpdateId = null;
      this.lastReloadDenominations = null; this.lastHubDenominations = null;
      const btn = document.querySelector('#updateForm button[type="submit"]');
      if (btn) btn.innerHTML = '💾 Save Update';
      this.showToast(I18N.currentLang === 'si' ? '✅ Update එක සාර්ථකව සටහන් විය!' : '✅ Update successfully saved!', 'success');
    } else {
      update = DB.addUpdate(updatePayload);
      this.lastReloadDenominations = null; this.lastHubDenominations = null;
    }

    // If Save & WhatsApp requested, immediately open WhatsApp
    if (action === 'whatsapp') {
      this.showToast(I18N.currentLang === 'si' ? '✅ Update එක Save විය! WhatsApp විවෘත වේ...' : '✅ Update Saved! Opening WhatsApp...', 'success');
      setTimeout(() => this.shareUpdateViaWhatsApp(update.id), 300);
    }

    // Modal result
    const comp = update.comparison;
    if (comp && !comp.isFirst) {
      const type = comp.overall.type;
      const diff = comp.overall.diff;
      const rDiff = comp.reload?.diff ?? 0;
      const bDiff = comp.bank?.diff ?? 0;
      const adjInfo = comp.adjustments;
      const adjText = adjInfo && (adjInfo.credits > 0 || adjInfo.routers > 0 || adjInfo.topups > 0)
        ? `<div style="font-size:0.8rem; color:var(--text-muted); margin-top:8px;">⚖️ Adjustments: Credits +${DB.formatCurrency(adjInfo.credits)} | Routers +${DB.formatCurrency(adjInfo.routers)} | Top-ups -${DB.formatCurrency(adjInfo.topups)}</div>`
        : '';

      this.showModal(
        `${type === 'profit' ? '✅' : type === 'loss' ? '❌' : '➖'} Update Saved`,
        `
        <div style="text-align:center; padding:16px 0;">
          <div style="font-size:2.2rem; font-weight:900; color:var(--accent-${type === 'profit' ? 'green' : type === 'loss' ? 'red' : 'text-muted'});">
            ${diff >= 0 ? '+' : ''}${DB.formatCurrency(diff)}
          </div>
          <div style="font-size:1.1rem; font-weight:700; margin-top:4px; color:var(--accent-${type === 'profit' ? 'green' : type === 'loss' ? 'red' : 'text-muted'});">
            ${type === 'profit' ? (I18N.currentLang === 'si' ? 'TRUE OPERATING PROFIT (සත්‍ය ලාභය) ✅' : 'TRUE OPERATING PROFIT ✅') : type === 'loss' ? (I18N.currentLang === 'si' ? 'TRUE OPERATING LOSS (සත්‍ය අලාභය) ❌' : 'TRUE OPERATING LOSS ❌') : 'NO CHANGE ➖'}
          </div>
          <div style="margin-top:20px; display:grid; grid-template-columns:1fr 1fr; gap:14px; background:var(--bg-glass); padding:14px; border-radius:var(--radius-sm);">
            <div>
              <div style="font-size:0.8rem; color:var(--text-muted); font-weight:600;">🔄 Reload Track</div>
              <div style="font-size:1.1rem; font-weight:800; color:var(--accent-${rDiff >= 0 ? 'green' : 'red'});">
                ${rDiff >= 0 ? '+' : ''}${DB.formatCurrency(rDiff)}
              </div>
            </div>
            <div>
              <div style="font-size:0.8rem; color:var(--text-muted); font-weight:600;">🏦 Bank Track</div>
              <div style="font-size:1.1rem; font-weight:800; color:var(--accent-${bDiff >= 0 ? 'green' : 'red'});">
                ${bDiff >= 0 ? '+' : ''}${DB.formatCurrency(bDiff)}
              </div>
            </div>
          </div>
          ${adjText}
          ${update.notes ? `<div style="font-size:0.85rem; color:var(--text-secondary); margin-top:12px; font-style:italic;">📝 "${update.notes}"</div>` : ''}
        </div>
        `,
        [
          {
            text: '📲 Share on WhatsApp',
            class: 'btn-success',
            style: 'background:#16a34a; font-weight:800; padding:10px 18px;',
            onClick: () => {
              this.closeModal();
              this.shareUpdateViaWhatsApp(update.id);
            }
          },
          { text: I18N.currentLang === 'si' ? 'හරි (OK)' : 'OK', class: 'btn-ghost', onClick: () => this.closeModal() }
        ]
      );
    } else {
      this.showModal(
        '📌 First Opening Capital Recorded',
        `
        <div style="text-align:center; padding:16px 0;">
          <div style="font-size:2.2rem; font-weight:900; color:var(--accent-green);">
            ${DB.formatCurrency(update.totalCapital)}
          </div>
          <div style="font-size:1rem; font-weight:700; color:var(--text-secondary); margin-top:4px;">
            ${I18N.currentLang === 'si' ? 'ආරම්භක මුදල් සාර්ථකව සටහන් විය' : 'Opening Capital recorded successfully'}
          </div>
          ${update.notes ? `<div style="font-size:0.85rem; color:var(--text-secondary); margin-top:12px; font-style:italic;">📝 "${update.notes}"</div>` : ''}
        </div>
        `,
        [
          {
            text: '📲 Share on WhatsApp',
            class: 'btn-success',
            style: 'background:#16a34a; font-weight:800; padding:10px 18px;',
            onClick: () => {
              this.closeModal();
              this.shareUpdateViaWhatsApp(update.id);
            }
          },
          { text: I18N.currentLang === 'si' ? 'හරි (OK)' : 'OK', class: 'btn-ghost', onClick: () => this.closeModal() }
        ]
      );
    }

    // Reset Form
    document.getElementById('updateForm').reset();
    const noteEl = document.getElementById('updateNoteInput');
    if (noteEl) noteEl.value = '';
    const bankContainer = document.getElementById('bankRowsContainer');
    if (bankContainer) bankContainer.innerHTML = '';
    const creditContainer = document.getElementById('creditRowsContainer');
    if (creditContainer) creditContainer.innerHTML = '';
    const routerContainer = document.getElementById('routerRowsContainer');
    if (routerContainer) routerContainer.innerHTML = '';
    const topupContainer = document.getElementById('topupRowsContainer');
    if (topupContainer) topupContainer.innerHTML = '';
    this.addBankRow();
    this.renderUpdateForm();
  },

  // ================================================================
  // SHARE RELOAD & CASH UPDATE VIA WHATSAPP
  // ================================================================
  shareUpdateViaWhatsApp(updateId) {
    const updates = DB.getUpdates(true);
    const u = updates.find(x => x.id === updateId);
    if (!u) {
      this.showToast(I18N.currentLang === 'si' ? 'Update එක සොයාගත නොහැක' : 'Update record not found', 'error');
      return;
    }

    const shop = DB.getShop(u.shopId);
    const shopName = shop ? shop.name : 'Methmi Mobile';
    const vals = DB.extractValues(u);
    const comp = u.comparison;

    let msg = `📱 *${shopName.toUpperCase()} - RELOAD & CASH UPDATE*\n`;
    msg += `📅 Date: ${DB.formatDate(u.date)}\n`;
    msg += `⏰ Time: ${DB.formatTime(u.timestamp)}\n`;
    if (u.empName) {
      msg += `🧑‍💼 Staff: ${u.empName} ${u.jobRole ? '(' + u.jobRole + ')' : ''}\n`;
    }
    msg += `=================================\n\n`;

    // 1. Reload Business (Section 1 + Section 2)
    msg += `🔄 *1. RELOAD BUSINESS (SECTION 1 & 2):*\n`;
    msg += `  [Section 1: SIMs Balance]\n`;
    msg += `  • Dialog SIM: ${DB.formatCurrency(vals.dialog)}\n`;
    msg += `  • Mobitel SIM: ${DB.formatCurrency(vals.mobitel)}\n`;
    msg += `  • Airtel SIM: ${DB.formatCurrency(vals.airtel)}\n`;
    msg += `  • Hutch SIM: ${DB.formatCurrency(vals.hutch)}\n`;
    if (vals.ezcash > 0) {
      msg += `  • eZ Cash: ${DB.formatCurrency(vals.ezcash)}\n`;
    }
    msg += `  👉 Subtotal SIMs: ${DB.formatCurrency(vals.simTotal)}\n\n`;

    msg += `  [Section 2: Reload Cash Drawer]\n`;
    msg += `  • Physical Drawer Cash: ${DB.formatCurrency(vals.reloadCash)}\n`;
    if (vals.hubCash > 0) {
      msg += `  • Hub / Floating Cash: ${DB.formatCurrency(vals.hubCash)}\n`;
    }
    msg += `  👉 Subtotal Reload Cash: ${DB.formatCurrency(vals.reloadDrawerTotal)}\n`;
    msg += `⭐️ *TOTAL RELOAD (Sec 1 + Sec 2):* *${DB.formatCurrency(vals.reloadTotal)}*\n\n`;

    // 2. Bank Track (Section 3)
    msg += `🏦 *2. BANK & PAYMENTS (SECTION 3):*\n`;
    if (vals.banks && vals.banks.length > 0) {
      vals.banks.forEach(b => {
        msg += `  • ${b.bank}: Acct ${DB.formatCurrency(b.accountAmount)}${b.cashInDrawer > 0 ? ' | Cash ' + DB.formatCurrency(b.cashInDrawer) : ''}\n`;
      });
    }
    msg += `  • Bank Accounts: ${DB.formatCurrency(vals.totalBankAcct)}\n`;
    if (vals.totalBankCash > 0) {
      msg += `  • Bank Cash in Drawer: ${DB.formatCurrency(vals.totalBankCash)}\n`;
    }
    msg += `⭐️ *TOTAL BANK & PAYMENTS (Sec 3):* *${DB.formatCurrency(vals.bankTotal)}*\n\n`;

    // 3. Combined Physical Cash in Drawer
    msg += `💼 *DRAWER PHYSICAL CASH SUMMARY:*\n`;
    msg += `• Reload Drawer Cash: ${DB.formatCurrency(vals.reloadDrawerTotal)}\n`;
    if (vals.totalBankCash > 0) {
      msg += `• Bank Drawer Cash: ${DB.formatCurrency(vals.totalBankCash)}\n`;
    }
    msg += `👉 *Total Physical Cash in Drawer:* *${DB.formatCurrency(vals.totalCash)}*\n`;

    // Note denomination breakdown if present
    const denoms = u.reload?.denominations;
    if (denoms) {
      let parts = [];
      if (denoms.n5000) parts.push(`5000x${denoms.n5000}`);
      if (denoms.n2000) parts.push(`2000x${denoms.n2000}`);
      if (denoms.n1000) parts.push(`1000x${denoms.n1000}`);
      if (denoms.n500) parts.push(`500x${denoms.n500}`);
      if (denoms.n100) parts.push(`100x${denoms.n100}`);
      if (denoms.n50) parts.push(`50x${denoms.n50}`);
      if (denoms.n20) parts.push(`20x${denoms.n20}`);
      if (denoms.n10) parts.push(`10x${denoms.n10}`);
      if (denoms.coins) parts.push(`Coins: ${denoms.coins}`);
      if (parts.length > 0) {
        msg += `🧮 *Notes Breakdown:* ${parts.join(', ')}\n`;
      }
    }
    msg += `\n`;

    // 4. Grand Total Capital & Credit Breakdown
    msg += `=================================\n`;
    msg += `💰 *GROSS CAPITAL & CREDITS:* *${DB.formatCurrency(vals.grossCapital)}*\n`;
    msg += `🧮 [Reload: ${DB.formatCurrency(vals.reloadTotal)}] + [Bank: ${DB.formatCurrency(vals.bankTotal)}]`
      + (vals.customerCreditsPending > 0 ? ` + [Cust Credits: ${DB.formatCurrency(vals.customerCreditsPending)}]` : '')
      + ` = *${DB.formatCurrency(vals.grossCapital)}*\n`;
    if (vals.repCreditsPending > 0) {
      msg += `🤝 *(-) Rep Credits Due:* -${DB.formatCurrency(vals.repCreditsPending)}\n`;
      msg += `💎 *TRUE NET CAPITAL:* *${DB.formatCurrency(vals.netCapital)}*\n`;
    }
    msg += `=================================\n\n`;

    // 6. Independent Margins & Operating Results vs Previous Update
    if (comp && !comp.isFirst) {
      const oDiff = comp.overall?.diff ?? 0;
      const oType = comp.overall?.type ?? 'neutral';
      const rDiff = comp.reload?.diff ?? 0;
      const bDiff = comp.bank?.diff ?? 0;
      const cDiff = comp.cash?.diff ?? 0;
      const prevTime = comp.previousUpdateTime ? DB.formatTime(comp.previousUpdateTime) : 'Previous';

      msg += `📊 *INDEPENDENT MARGINS (VS ${prevTime.toUpperCase()}):*\n`;
      msg += `• 🔄 Reload Track Margin: ${rDiff >= 0 ? '+' : ''}${DB.formatCurrency(rDiff)}\n`;
      msg += `• 🏦 Bank Track Margin: ${bDiff >= 0 ? '+' : ''}${DB.formatCurrency(bDiff)}\n`;
      msg += `• 💵 Cash Drawer Flow: ${cDiff >= 0 ? '+' : ''}${DB.formatCurrency(cDiff)}\n`;

      const rExp = parseFloat(comp.adjustments?.routerExpense) || 0;
      const oExp = parseFloat(comp.adjustments?.otherExpenses) || 0;
      if (rExp > 0 || oExp > 0) {
        const tr = comp.tradingResult !== undefined ? comp.tradingResult : oDiff + rExp + oExp;
        msg += `• 🔄 Reload ලාභය (වියදම්වලට පෙර): ${tr >= 0 ? '+' : ''}${DB.formatCurrency(tr)}\n`;
        if (rExp > 0) msg += `• 📡 Router වියදම (Expense): -${DB.formatCurrency(rExp)}\n`;
        if (oExp > 0) msg += `• 🧾 වෙනත් වියදම්: -${DB.formatCurrency(oExp)}\n`;
      }
      if (oType === 'profit') {
        msg += `👉 *NET OPERATING PROFIT: +${DB.formatCurrency(oDiff)}* ✅\n`;
      } else if (oType === 'loss') {
        msg += `👉 *NET OPERATING LOSS: -${DB.formatCurrency(Math.abs(oDiff))}* ❌\n`;
      } else {
        msg += `👉 *NET OPERATING BALANCE: Rs. 0.00* ➖ (Balanced)\n`;
      }

      if (u.adjustments && (u.adjustments.creditsTotal > 0 || u.adjustments.routersTotal > 0 || u.adjustments.topupsTotal > 0)) {
        msg += `⚖️ *Adjustments:* Credits +${DB.formatCurrency(u.adjustments.creditsTotal || 0)} | Top-ups -${DB.formatCurrency(u.adjustments.topupsTotal || 0)} | 📡 Router Expense ${DB.formatCurrency(u.adjustments.routersTotal || 0)}\n`;
      }
    } else {
      msg += `📌 *Status:* First Opening Capital Recorded\n`;
    }

    if (u.notes) {
      msg += `\n📝 *Notes / Remarks:*\n${u.notes}\n`;
    }

    msg += `\n=================================\n`;
    msg += `Generated via Methmi Shop Tracker`;

    const url = `https://wa.me/?text=${encodeURIComponent(msg)}`;
    window.open(url, '_blank');
  },

  // ================================================================
  // HISTORY
  // ================================================================
  setupHistoryPage() {
    // Populate branch filter
    const shopFilterEl = document.getElementById('historyShopFilter');
    if (shopFilterEl) {
      const shops = DB.getShops(false);
      shopFilterEl.innerHTML = '<option value="">🏪 All Branches (සියලු ශාඛා)</option>' +
        shops.map(s => `<option value="${s.id}">🏪 ${s.name}</option>`).join('');
      shopFilterEl.addEventListener('change', () => this.renderHistory());
    }

    const dateInput = document.getElementById('historyDateFilter');
    if (dateInput) {
      dateInput.addEventListener('change', () => this.renderHistory());
    }

    const limitFilterEl = document.getElementById('historyLimitFilter');
    if (limitFilterEl) {
      limitFilterEl.addEventListener('change', () => this.renderHistory());
    }

    const todayBtn = document.getElementById('historyTodayBtn');
    if (todayBtn) {
      todayBtn.addEventListener('click', () => {
        if (dateInput) dateInput.value = DB.getTodayDate();
        this.renderHistory();
      });
    }

    const yestBtn = document.getElementById('historyYesterdayBtn');
    if (yestBtn) {
      yestBtn.addEventListener('click', () => {
        const d = new Date();
        d.setDate(d.getDate() - 1);
        const yDate = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
        if (dateInput) dateInput.value = yDate;
        this.renderHistory();
      });
    }

    const weekBtn = document.getElementById('historyWeekBtn');
    if (weekBtn) {
      weekBtn.addEventListener('click', () => {
        if (dateInput) dateInput.value = '';
        if (limitFilterEl) limitFilterEl.value = '50';
        this.renderHistory();
      });
    }

    const allBtn = document.getElementById('historyAllBtn');
    if (allBtn) {
      allBtn.addEventListener('click', () => {
        if (dateInput) dateInput.value = '';
        if (limitFilterEl) limitFilterEl.value = 'all';
        this.renderHistory();
      });
    }

    // Default: Date filter is empty so Recent 10 are immediately shown (No blank page!)
    if (dateInput) dateInput.value = '';
  },

  renderHistory() {
    const container = document.getElementById('historyList');
    if (!container) return;

    const shopFilter = document.getElementById('historyShopFilter')?.value || '';
    const dateFilter = document.getElementById('historyDateFilter')?.value || '';
    const limitFilter = document.getElementById('historyLimitFilter')?.value || '10';

    let updates = shopFilter ? DB.getUpdatesForShop(shopFilter) : DB.getUpdates();
    if (dateFilter) {
      updates = updates.filter(u => u.date === dateFilter);
    }
    updates.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

    if (updates.length === 0) {
      container.innerHTML = `
        <div class="empty-state" style="padding:36px 16px;">
          <div class="empty-icon">📭</div>
          <div class="empty-text">${I18N.currentLang === 'si' ? 'මෙම දිනයට හෝ ශාඛාවට Updates සටහන්ව නැත.' : 'No updates recorded for this date or branch.'}</div>
          <button type="button" class="btn btn-primary btn-sm" onclick="document.getElementById('historyDateFilter').value=''; document.getElementById('historyLimitFilter').value='25'; App.renderHistory();" style="margin-top:14px; font-weight:700;">
            🔄 View Recent History (මෑත සටහන් බලන්න)
          </button>
        </div>`;
      return;
    }

    const totalCount = updates.length;
    if (limitFilter !== 'all') {
      const limitNum = parseInt(limitFilter, 10) || 10;
      updates = updates.slice(0, limitNum);
    }

    let html = `<div style="font-size:0.8rem; color:var(--text-muted); margin-bottom:8px; font-weight:600;">
      Showing ${updates.length} of ${totalCount} updates ${shopFilter ? '' : '(Across All Branches)'}
    </div><div class="update-list">`;
    let currentDate = '';

    updates.forEach(u => {
      if (u.date !== currentDate) {
        currentDate = u.date;
        const isToday = u.date === DB.getTodayDate();
        html += `<div class="date-pill" style="margin-bottom:8px; margin-top:12px; display:inline-flex; align-items:center; gap:8px; ${isToday ? 'background:rgba(37,99,235,0.15); border:1px solid rgba(37,99,235,0.4); font-weight:800;' : ''}">
          <span>📅 ${DB.formatDate(u.date)}</span>
          ${isToday ? '<span class="badge" style="background:#2563eb; color:#ffffff; font-size:0.75rem; font-weight:800; padding:2px 8px; border-radius:12px;">✨ TODAY (අද)</span>' : ''}
        </div>`;
      }

      const vals = DB.extractValues(u);
      const comp = u.comparison;
      const shop = DB.getShop(u.shopId);
      const shopName = shop ? shop.name : (u.shopName || 'Main Shop');

      let diffBadges = '';
      if (comp && !comp.isFirst) {
        const sDiff = comp.sim?.diff ?? 0;
        const bDiff = comp.bank?.diff ?? comp.mobileRental?.diff ?? 0;
        const cDiff = comp.cash?.diff ?? 0;
        const oDiff = comp.overall?.diff ?? 0;
        const oType = comp.overall?.type ?? 'neutral';

        diffBadges = `
          <div class="update-diff" style="margin-top:6px; display:flex; gap:6px; flex-wrap:wrap; align-items:center;">
            <span class="update-diff-badge neutral" style="background:rgba(59,130,246,0.1); color:var(--accent-blue); font-weight:700;">📱 SIMs: ${sDiff >= 0 ? '+' : ''}${DB.formatCurrency(sDiff)}</span>
            <span class="update-diff-badge neutral" style="background:rgba(139,92,246,0.1); color:var(--accent-purple); font-weight:700;">🏦 Bank: ${bDiff >= 0 ? '+' : ''}${DB.formatCurrency(bDiff)}</span>
            <span class="update-diff-badge neutral" style="background:rgba(245,158,11,0.1); color:var(--accent-gold); font-weight:700;">💵 Cash: ${cDiff >= 0 ? '+' : ''}${DB.formatCurrency(cDiff)}</span>
            <span class="update-diff-badge ${oType}" style="font-weight:900;">💰 ${oType === 'profit' ? 'NET PROFIT: +' : oType === 'loss' ? 'NET LOSS: -' : 'BALANCED: '}${DB.formatCurrency(Math.abs(oDiff))}</span>
          </div>`;
      } else {
        diffBadges = `<div class="update-diff"><span class="update-diff-badge neutral">📌 ${I18N.currentLang === 'si' ? 'පළමු Update' : 'First Update'}</span></div>`;
      }

      html += `
        <div class="update-item" onclick="App.showUpdateDetail('${u.id}')">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:8px;">
            <div>
              <div style="display:flex; align-items:center; gap:8px;">
                <span class="update-time">🕐 ${DB.formatTime(u.timestamp)}</span>
                <span class="badge" style="background:rgba(79,70,229,0.12); color:#4f46e5; border:1px solid rgba(79,70,229,0.3); font-size:0.75rem; font-weight:800; padding:2px 8px; border-radius:12px;">🏪 ${shopName}</span>
              </div>
              ${u.empName ? `<div style="font-size:0.75rem; color:var(--text-muted); margin-top:3px;">🧑‍💼 ${u.empName} ${u.jobRole ? '(' + u.jobRole + ')' : ''}</div>` : ''}
            </div>
            <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
              <button type="button" class="btn btn-warning btn-xs" onclick="event.stopPropagation(); App.promptEditUpdate('${u.id}');" style="padding:4px 9px; font-size:0.75rem; font-weight:700; border-radius:6px; background:#f59e0b; color:#fff; border:none; cursor:pointer;" title="Edit this update">✏️ Edit</button>
              <button type="button" class="btn btn-primary btn-xs" onclick="event.stopPropagation(); App.promptChangeUpdateDate('${u.id}', '${u.date}');" style="padding:4px 9px; font-size:0.75rem; font-weight:700; border-radius:6px; background:#2563eb; color:#fff; border:none; cursor:pointer;" title="Change date of this update">📅 දිනය මාරු</button>
              <button type="button" class="btn btn-xs" onclick="event.stopPropagation(); App.shareUpdateViaWhatsApp('${u.id}');" style="background:#16a34a; color:#fff; font-weight:700; padding:4px 9px; font-size:0.75rem; border:none; border-radius:6px; cursor:pointer;" title="Share this update to WhatsApp">📲 WhatsApp</button>
              <button type="button" class="btn btn-danger btn-sm" onclick="event.stopPropagation(); App.confirmDeleteUpdate('${u.id}');" style="padding:4px 10px;font-size:0.75rem;" title="Delete update">🗑️</button>
            </div>
          </div>
          <div class="update-totals">
            <div class="update-total-item">
              <span class="update-total-label">📱 SIMs Float</span>
              <span class="update-total-value">${DB.formatCurrency(vals.simTotal)}</span>
            </div>
            <div class="update-total-item">
              <span class="update-total-label">🏦 Bank Total</span>
              <span class="update-total-value">${DB.formatCurrency(vals.bankTotal)}</span>
            </div>
            <div class="update-total-item">
              <span class="update-total-label">💵 Cash in Drawer</span>
              <span class="update-total-value">${DB.formatCurrency(vals.totalCash)}</span>
            </div>
            <div class="update-total-item">
              <span class="update-total-label">💰 Gross Capital</span>
              <span class="update-total-value" style="color:var(--accent-green); font-weight:900;">${DB.formatCurrency(vals.grossCapital)}</span>
            </div>
            ${(vals.customerCreditsPending > 0 || vals.repCreditsPending > 0) ? `
              <div class="update-total-item">
                <span class="update-total-label">👤 Cust Credits (+)</span>
                <span class="update-total-value" style="color:var(--accent-gold);">${DB.formatCurrency(vals.customerCreditsPending)}</span>
              </div>
              <div class="update-total-item">
                <span class="update-total-label">🤝 Rep Due (-)</span>
                <span class="update-total-value" style="color:#f97316;">${DB.formatCurrency(vals.repCreditsPending)}</span>
              </div>
              <div class="update-total-item">
                <span class="update-total-label">💎 Net Capital</span>
                <span class="update-total-value" style="color:#38bdf8; font-weight:800;">${DB.formatCurrency(vals.netCapital)}</span>
              </div>
            ` : ''}
          </div>
          ${diffBadges}
        </div>`;
    });

    html += '</div>';
    container.innerHTML = html;
  },

  sendUnclosedShiftAlertWhatsApp(shiftId) {
    const shift = DB.getShifts(null).find(s => s.id === shiftId);
    if (!shift) return;
    const shop = DB.getShop(shift.shopId);
    const shopName = shop ? shop.name : 'Methmi Mobile';
    const cashierName = shift.cashier || shift.cashierName || 'Staff';

    let msg = `🚨 *METHMI MOBILE - UNCLOSED SHIFT ALERT*\n`;
    msg += `⚠️ Attention: ${cashierName} / Branch Manager\n`;
    msg += `🏪 Branch: ${shopName.toUpperCase()}\n`;
    msg += `📅 Shift Date: ${DB.formatDate(shift.date)}\n`;
    msg += `⏰ Status: ⚠️ Night shift was not closed before 12:00 AM midnight!\n`;
    msg += `💵 Opening Float recorded: ${DB.formatCurrency(shift.openingFloat || 0)}\n`;
    msg += `=================================\n`;
    msg += `Please reconcile the cash drawer, enter POS sales, and close the shift immediately.\n`;
    msg += `Generated via Methmi Shop Management System`;

    const url = `https://wa.me/?text=${encodeURIComponent(msg)}`;
    window.open(url, '_blank');
  },

  updateDashboardShiftStatusBanner() {
    const banner = document.getElementById('dashShiftStatusBanner');
    if (!banner) return;
    const shopId = DB.getActiveShopId();
    const today = DB.getTodayDate();
    const todayShifts = shopId ? DB.getShiftsForShopByDate(shopId, today) : DB.getShiftsByDate(today);

    const subEl = document.getElementById('dashShiftStatusSubtitle');
    const badgeEl = document.getElementById('dashShiftStatusBadge');
    const actionsEl = document.getElementById('dashShiftStatusActions');

    // Check for any unclosed expired shift from yesterday
    const allShopShifts = DB.getShifts(shopId);
    const expiredYesterday = allShopShifts.find(s => s.status === 'unclosed_expired' && s.date < today);
    let expiredAlertEl = document.getElementById('dashExpiredShiftAlert');
    if (!expiredAlertEl && banner.parentNode) {
      expiredAlertEl = document.createElement('div');
      expiredAlertEl.id = 'dashExpiredShiftAlert';
      banner.parentNode.insertBefore(expiredAlertEl, banner);
    }
    if (expiredAlertEl) {
      if (expiredYesterday) {
        expiredAlertEl.style.display = 'block';
        expiredAlertEl.innerHTML = `
          <div style="background:rgba(239,68,68,0.12); border:1px solid rgba(239,68,68,0.4); border-radius:var(--radius-sm); padding:10px 14px; margin-bottom:12px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
            <div>
              <span style="font-weight:800; color:var(--accent-red); font-size:0.9rem;">🚨 ඊයේ (${DB.formatDate(expiredYesterday.date)}) ෂිෆ්ට් එක රාත්‍රී 12ට පෙර ක්ලෝස් කර නැත!</span>
              <span style="font-size:0.8rem; color:var(--text-muted); margin-left:6px;">(Cashier: ${expiredYesterday.cashier || 'Staff'} | Float: ${DB.formatCurrency(expiredYesterday.openingFloat || 0)})</span>
            </div>
            <button type="button" class="btn btn-xs btn-success" onclick="App.sendUnclosedShiftAlertWhatsApp('${expiredYesterday.id}')" style="background:#16a34a; font-weight:800; padding:5px 12px; border-radius:6px; color:#fff; border:none; cursor:pointer;">
              📲 WhatsApp Alert යවන්න
            </button>
          </div>`;
      } else {
        expiredAlertEl.style.display = 'none';
      }
    }

    if (todayShifts.length > 0) {
      const s = todayShifts[0];
      const diff = s.difference || 0;
      const posTotal = s.posGrossSales || s.posSales || ((s.posCashSales || 0) + (s.posCardSales || 0) + (s.posChequeSales || 0));
      const counted = s.countedCash || s.actualCountedCash || 0;
      const isMorningOnly = s.shiftType === 'morning' || s.status === 'morning_active';

      if (badgeEl) {
        if (isMorningOnly) {
          badgeEl.className = 'tally-badge';
          badgeEl.style.background = '#f59e0b';
          badgeEl.style.color = '#000';
          badgeEl.textContent = '🌅 MORNING FLOAT ONLY';
        } else if (s.status === 'balanced') {
          badgeEl.className = 'tally-badge balanced';
          badgeEl.textContent = '✅ BALANCED (Rs. 0.00)';
        } else if (s.status === 'excess') {
          badgeEl.className = 'tally-badge excess';
          badgeEl.textContent = `🟢 CASH EXCESS (+${DB.formatCurrency(diff)})`;
        } else {
          badgeEl.className = 'tally-badge shortage';
          badgeEl.textContent = `🔴 CASH SHORTAGE (-${DB.formatCurrency(Math.abs(diff))})`;
        }
      }

      if (subEl) {
        subEl.innerHTML = `Cashier: <strong>${s.cashier || s.cashierName || 'Staff'}</strong> | Counted Cash: <strong>${DB.formatCurrency(counted)}</strong> | POS Gross: <strong>${DB.formatCurrency(posTotal)}</strong>`;
      }

      if (actionsEl) {
        if (isMorningOnly) {
          actionsEl.innerHTML = `
            <button type="button" class="btn btn-sm btn-primary" onclick="App.showShiftSummaryModal()" style="background:#2563eb; color:#fff; font-weight:800; border:none; border-radius:6px; padding:7px 14px; cursor:pointer; box-shadow:0 2px 6px rgba(37,99,235,0.3);">
              🌙 Close Shift (සවස ශිෆ්ට් එක Close කරන්න)
            </button>
            <button type="button" class="btn btn-sm" onclick="App.showMorningShiftModal()" style="background:#f59e0b; color:#000; font-weight:800; border:none; border-radius:6px; padding:7px 12px; cursor:pointer;">
              ✏️ Edit Morning Float
            </button>
            <button type="button" class="btn btn-sm btn-ghost" onclick="App.printShiftSlip('${s.id}')" style="border:1px solid rgba(0,0,0,0.15); font-weight:700; color:var(--accent-blue);">
              📄 PDF Slip
            </button>
            <button type="button" class="btn btn-sm btn-success" onclick="App.shareShiftViaWhatsApp('${s.id}')" style="background:#16a34a; border-color:#16a34a; color:#fff; font-weight:700;">
              📲 WhatsApp
            </button>
          `;
        } else {
          actionsEl.innerHTML = `
            <button type="button" class="btn btn-sm" onclick="App.editShift('${s.id}')" style="background:#f59e0b; color:#000; font-weight:800; border:none; border-radius:6px; padding:6px 12px; cursor:pointer; box-shadow:0 1px 3px rgba(0,0,0,0.15);">
              ✏️ Edit Today's Shift
            </button>
            <button type="button" class="btn btn-sm btn-ghost" onclick="App.printShiftSlip('${s.id}')" style="border:1px solid rgba(0,0,0,0.15); font-weight:700; color:var(--accent-blue);">
              📄 PDF Slip
            </button>
            <button type="button" class="btn btn-sm btn-success" onclick="App.shareShiftViaWhatsApp('${s.id}')" style="background:#16a34a; border-color:#16a34a; color:#fff; font-weight:700;">
              📲 WhatsApp
            </button>
          `;
        }
      }
    } else {
      if (badgeEl) {
        badgeEl.className = 'tally-badge shortage';
        badgeEl.textContent = '⏳ Not Closed Today';
      }
      if (subEl) {
        subEl.textContent = I18N.currentLang === 'si' ? 'අද දවසේ හවස සමරි එක තවම ගලපා නැත. ආරම්භ කිරීමට බොත්තම ඔබන්න.' : 'Evening shift reconciliation not closed yet today. Click button to tally.';
      }
      if (actionsEl) {
        actionsEl.innerHTML = `
          <button type="button" class="btn btn-sm" onclick="App.showMorningShiftModal()" style="background:#f59e0b; color:#000; font-weight:700; border:none; border-radius:6px; padding:6px 12px; cursor:pointer;">
            🌅 Morning Float
          </button>
          <button type="button" class="btn btn-sm btn-primary" onclick="App.showShiftSummaryModal()" style="font-weight:700;">
            🌙 Close Shift Now
          </button>
        `;
      }
    }
  },

  filterDashboardView(view) {
    const banner = document.getElementById('dashShiftStatusBanner');
    const summaryCards = document.getElementById('summaryCards');
    const chartCard = document.getElementById('dashAnalyticsChartCard');
    const compSection = document.getElementById('dashComparisonSection');
    const updatesSection = document.getElementById('dashRecentUpdates')?.closest('.card');

    if (!summaryCards) return;

    if (view === 'all') {
      if (banner) banner.style.display = 'block';
      summaryCards.style.display = 'grid';
      if (chartCard) chartCard.style.display = 'block';
      if (compSection) compSection.style.display = 'block';
      if (updatesSection) updatesSection.style.display = 'block';
      summaryCards.querySelectorAll('.card').forEach(c => c.style.display = 'block');
    } else if (view === 'shifts') {
      if (banner) {
        banner.style.display = 'block';
        banner.scrollIntoView({ behavior: 'smooth' });
      }
      summaryCards.style.display = 'grid';
      summaryCards.querySelectorAll('.card').forEach(c => {
        const isCash = c.classList.contains('accent-gold') || c.classList.contains('accent-green');
        c.style.display = isCash ? 'block' : 'none';
      });
      if (chartCard) chartCard.style.display = 'block';
      if (compSection) compSection.style.display = 'none';
    } else if (view === 'reload') {
      summaryCards.style.display = 'grid';
      summaryCards.querySelectorAll('.card').forEach(c => {
        const isReload = c.classList.contains('accent-blue') || c.classList.contains('accent-green');
        c.style.display = isReload ? 'block' : 'none';
      });
      if (compSection) compSection.style.display = 'block';
      if (banner) banner.style.display = 'none';
    } else if (view === 'bank') {
      summaryCards.style.display = 'grid';
      summaryCards.querySelectorAll('.card').forEach(c => {
        const isBank = c.classList.contains('accent-purple') || c.classList.contains('accent-green');
        c.style.display = isBank ? 'block' : 'none';
      });
      if (compSection) compSection.style.display = 'block';
      if (banner) banner.style.display = 'none';
    } else if (view === 'credits') {
      this.navigateTo('credits');
    }
  },

  showUpdateDetail(updateId) {
    const updates = DB.getUpdates(true);
    const u = updates.find(x => x.id === updateId);
    if (!u) return;

    const vals = DB.extractValues(u);
    const comp = u.comparison;

    let compSummary = '';
    if (comp && !comp.isFirst) {
      const type = comp.overall.type;
      const color = type === 'profit' ? 'var(--accent-green)' : type === 'loss' ? 'var(--accent-red)' : 'var(--text-muted)';
      const sDiff = comp.sim?.diff ?? 0;
      const bDiff = comp.bank?.diff ?? comp.mobileRental?.diff ?? 0;
      const cDiff = comp.cash?.diff ?? 0;
      compSummary = `
        <div style="text-align:center;padding:16px;background:${type === 'profit' ? 'rgba(16,185,129,0.08)' : type === 'loss' ? 'rgba(239,68,68,0.08)' : 'rgba(100,116,139,0.08)'};border-radius:var(--radius-md);margin-top:16px;">
          <div style="font-size:0.8rem;color:var(--text-muted);text-transform:uppercase;">Vs Previous Update (දින දෙක අතර ශුද්ධ වෙනස)</div>
          <div style="font-size:1.8rem;font-weight:900;color:${color};">
            ${comp.overall.diff >= 0 ? '+' : ''}${DB.formatCurrency(comp.overall.diff)}
          </div>
          <div style="font-weight:700;color:${color};">
            ${type === 'profit' ? (I18N.currentLang === 'si' ? '✅ NET PROFIT (ශුද්ධ ලාභ)' : '✅ NET PROFIT') : type === 'loss' ? (I18N.currentLang === 'si' ? '❌ NET LOSS (ශුද්ධ අලාභ)' : '❌ NET LOSS') : '⚖️ BALANCED'}
          </div>
          <div style="margin-top:10px; display:flex; justify-content:center; gap:12px; font-size:0.82rem; font-weight:700; flex-wrap:wrap;">
            <span style="color:var(--accent-blue); background:rgba(59,130,246,0.1); padding:2px 8px; border-radius:6px;">
              📱 SIMs: ${sDiff >= 0 ? '+' : ''}${DB.formatCurrency(sDiff)}
            </span>
            <span style="color:var(--accent-purple); background:rgba(139,92,246,0.1); padding:2px 8px; border-radius:6px;">
              🏦 Bank: ${bDiff >= 0 ? '+' : ''}${DB.formatCurrency(bDiff)}
            </span>
            <span style="color:var(--accent-gold); background:rgba(245,158,11,0.1); padding:2px 8px; border-radius:6px;">
              💵 Cash: ${cDiff >= 0 ? '+' : ''}${DB.formatCurrency(cDiff)}
            </span>
          </div>
        </div>`;
    }

    // Section 1 SIMs Breakdown list
    let simBreakdown = '';
    const sims = [
      { name: 'Dialog', val: vals.dialog },
      { name: 'Mobitel', val: vals.mobitel },
      { name: 'Airtel', val: vals.airtel },
      { name: 'Hutch', val: vals.hutch },
      { name: 'eZ Cash', val: vals.ezcash },
      { name: 'Reload Cash', val: vals.reloadCash }
    ].filter(s => s.val > 0);

    if (sims.length > 0) {
      simBreakdown = `
        <div style="display:flex; flex-wrap:wrap; gap:6px; margin-top:6px; font-size:0.8rem;">
          ${sims.map(s => `<span class="date-pill" style="font-size:0.75rem;">${s.name}: ${DB.formatCurrency(s.val)}</span>`).join('')}
        </div>
      `;
    }

    // Section 2 Bank Breakdown list
    let bankBreakdown = '';
    if (vals.banks && vals.banks.length > 0) {
      bankBreakdown = `
        <div style="display:flex; flex-direction:column; gap:4px; margin-top:6px; font-size:0.8rem;">
          ${vals.banks.map(b => `
            <div style="display:flex; justify-content:space-between; padding:4px 8px; background:rgba(0,0,0,0.02); border-radius:4px;">
              <span>🏛️ <strong>${b.bank}</strong> (Acct: ${DB.formatCurrency(b.accountAmount)}, Cash: ${DB.formatCurrency(b.cashInDrawer)})</span>
              <strong style="color:var(--accent-purple);">${DB.formatCurrency(b.total)}</strong>
            </div>
          `).join('')}
        </div>
      `;
    }

    this.showModal(
      `📌 Update Details - ${DB.formatTime(u.timestamp)}`,
      `
      <div style="margin-bottom:14px;">
        <div style="font-size:0.82rem;color:var(--text-muted);">📅 ${DB.formatDate(u.date)} | 🕐 ${DB.formatTime(u.timestamp)}</div>
        ${u.empName ? `<div style="font-size:0.85rem; font-weight:600; margin-top:4px;">🧑‍💼 ${u.empName} ${u.jobRole ? `(${u.jobRole})` : ''}</div>` : ''}
      </div>

      <div style="display:flex; flex-direction:column; gap:10px; margin-bottom:16px;">
        <!-- Reload Track -->
        <div style="padding:10px 14px; background:var(--bg-glass); border-radius:var(--radius-sm); border-left:3px solid var(--accent-blue);">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <span style="font-weight:700;">🔄 Reload Track Total</span>
            <span style="font-weight:800; color:var(--accent-blue); font-size:1.05rem;">${DB.formatCurrency(vals.reloadTotal)}</span>
          </div>
          ${simBreakdown}
        </div>

        <!-- Bank Track -->
        <div style="padding:10px 14px; background:var(--bg-glass); border-radius:var(--radius-sm); border-left:3px solid var(--accent-purple);">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <span style="font-weight:700;">🏦 Bank Track Total</span>
            <span style="font-weight:800; color:var(--accent-purple); font-size:1.05rem;">${DB.formatCurrency(vals.bankTotal)}</span>
          </div>
          ${bankBreakdown}
        </div>

        <!-- Drawer Cash Total -->
        <div style="display:flex; justify-content:space-between; align-items:center; padding:10px 14px; background:var(--bg-glass); border-radius:var(--radius-sm); border-left:3px solid var(--accent-gold);">
          <span style="font-weight:700;">💵 Total Cash in Drawer</span>
          <span style="font-weight:800; color:var(--accent-gold); font-size:1.05rem;">${DB.formatCurrency(vals.totalCash)}</span>
        </div>

        ${u.adjustments && (u.adjustments.creditsTotal > 0 || u.adjustments.routersTotal > 0 || u.adjustments.topupsTotal > 0) ? `
        <!-- Shift Adjustments -->
        <div style="padding:10px 14px; background:var(--bg-glass); border-radius:var(--radius-sm); border-left:3px solid var(--accent-gold);">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <span style="font-weight:700;">⚖️ ${I18N.currentLang === 'si' ? 'Shift Adjustments (ගැලපීම්)' : 'Shift Adjustments'}</span>
            <span style="font-weight:800; color:var(--accent-gold); font-size:1.05rem;">
              ${((u.adjustments.creditsTotal || 0) - (u.adjustments.topupsTotal || 0)) >= 0 ? '+' : ''}${DB.formatCurrency((u.adjustments.creditsTotal || 0) - (u.adjustments.topupsTotal || 0))}
            </span>
          </div>
          <div style="font-size:0.8rem; color:var(--text-muted); margin-top:4px;">
            Credits (+): ${DB.formatCurrency(u.adjustments.creditsTotal || 0)} | Top-ups (-): ${DB.formatCurrency(u.adjustments.topupsTotal || 0)}
          </div>
          ${(u.adjustments.routersTotal || 0) > 0 ? `<div style="font-size:0.8rem; margin-top:4px; color:var(--accent-gold); font-weight:700;">📡 Router වියදම (Expense): -${DB.formatCurrency(u.adjustments.routersTotal)}</div>` : ''}
        </div>
        ` : ''}
      </div>

      <div style="font-weight:800;font-size:1.15rem;padding-top:12px;border-top:1px solid var(--border-glass);display:flex;justify-content:space-between;align-items:center;">
        <div>
          <span>💰 Grand Total Capital:</span>
          <div style="font-size:0.8rem; font-weight:600; color:var(--text-secondary); margin-top:2px;">
            [Reload Track: ${DB.formatCurrency(vals.reloadTotal)}] + [Bank Track: ${DB.formatCurrency(vals.bankTotal)}]
          </div>
        </div>
        <span style="color:var(--accent-green); font-size:1.35rem;">${DB.formatCurrency(vals.totalCapital)}</span>
      </div>

      ${u.notes ? `
      <div style="margin-top:12px; padding:10px 14px; background:rgba(245,158,11,0.08); border-left:3px solid var(--accent-gold); border-radius:var(--radius-sm); font-size:0.85rem;">
        <strong>📝 Notes / Remarks:</strong> ${u.notes}
      </div>
      ` : ''}

      ${compSummary}
      `,
      [
        { text: '📲 Share on WhatsApp', class: 'btn-success', style: 'background:#16a34a; font-weight:800; padding:8px 16px;', onClick: () => this.shareUpdateViaWhatsApp(u.id) },
        { text: '✏️ Edit', class: 'btn-primary', onClick: () => { this.closeModal(); this.promptEditUpdate(u.id); } },
        { text: I18N.currentLang === 'si' ? 'වසන්න (Close)' : 'Close', class: 'btn-ghost', onClick: () => this.closeModal() }
      ]
    );
  },

  promptChangeUpdateDate(updateId, currentDate) {
    const today = DB.getTodayDate();
    const isToday = currentDate === today;
    const isSi = I18N.currentLang === 'si';

    const html = `
      <div style="padding:8px 0;">
        <div style="font-size:0.95rem; color:var(--text-muted); margin-bottom:12px;">
          ${isSi ? 'දැනට සටහන්ව ඇති දිනය:' : 'Current recorded date:'} <strong style="color:var(--text-primary); font-size:1.05rem;">📅 ${DB.formatDate(currentDate)}</strong>
        </div>

        ${!isToday ? `
          <button type="button" class="btn btn-primary btn-block" style="margin-bottom:14px; background:#2563eb; color:#fff; font-weight:800; padding:10px 14px; border:none; border-radius:8px; cursor:pointer; width:100%;" onclick="document.getElementById('newUpdateDateInput').value = '${today}';">
            ✨ අද දිනය (${DB.formatDate(today)}) තෝරන්න (Set to Today)
          </button>
        ` : ''}

        <div class="form-group" style="margin-bottom:14px;">
          <label class="form-label" style="font-weight:700;">${isSi ? 'අලුත් දිනය තෝරන්න (Select New Date)' : 'Select New Date'}</label>
          <input type="date" id="newUpdateDateInput" class="form-input" value="${currentDate}" style="font-weight:700; font-size:1rem;">
        </div>

        <div class="form-group">
          <label class="form-label" style="font-weight:700; color:var(--accent-red);">${isSi ? 'Admin PIN අංකය' : 'Admin PIN'}</label>
          <input type="password" id="changeDateAdminPin" class="form-input" placeholder="••••" autofocus>
        </div>
      </div>
    `;

    this.showModal(
      isSi ? '📅 Update දිනය වෙනස් කරන්න' : '📅 Change Update Date',
      html,
      [
        { text: isSi ? 'අවලංගුයි (Cancel)' : 'Cancel', class: 'btn-ghost', onClick: () => this.closeModal() },
        { text: isSi ? '💾 දිනය සුරකින්න (Save Date)' : '💾 Save Date', class: 'btn-primary', onClick: () => {
            const pin = (document.getElementById('changeDateAdminPin')?.value || '').trim();
            const adminPin = DB.getAdminPin ? DB.getAdminPin() : '1234';
            if (pin !== adminPin) {
              this.showToast(isSi ? 'මුරපදය වැරදියි (Incorrect Admin PIN)' : 'Incorrect Admin PIN', 'error');
              return;
            }
            const newDate = document.getElementById('newUpdateDateInput')?.value;
            if (!newDate) {
              this.showToast(isSi ? 'කරුණාකර දිනයක් තෝරන්න' : 'Please select a valid date', 'error');
              return;
            }
            const updated = DB.changeUpdateDate(updateId, newDate);
            if (updated) {
              this.closeModal();
              this.showToast(isSi ? `✅ Update දිනය සාර්ථකව ${DB.formatDate(newDate)} ලෙස වෙනස් විය!` : `✅ Update date changed to ${DB.formatDate(newDate)}!`, 'success');
              this.renderHistory();
              if (this.currentPage === 'dashboard') this.renderDashboard();
            } else {
              this.showToast('Failed to update date', 'error');
            }
          }
        }
      ]
    );
  },

  promptEditUpdate(updateId) {
    this.showModal(
      '🔐 Enter Admin Password',
      `<div class="form-group" style="margin-top:10px;">
        <input type="password" id="adminPwdInput" class="form-input" placeholder="${I18N.currentLang === 'si' ? 'මුරපදය (Password)' : 'Password'}" autofocus>
      </div>`,
      [
        { text: 'Cancel', class: 'btn-ghost', onClick: () => this.closeModal() },
        { text: 'OK', class: 'btn-primary', onClick: () => {
            const pwd = document.getElementById('adminPwdInput').value;
            const cleanedPwd = pwd ? pwd.trim() : '';
            // v71: use the Admin PIN set in the app (was hard-coded '1234')
            if (cleanedPwd === (DB.getAdminPin ? DB.getAdminPin() : '1234')) {
              this.closeModal();
              this.startEditingUpdate(updateId);
            } else {
              this.showToast(I18N.currentLang === 'si' ? 'මුරපදය වැරදියි (Incorrect Password)' : 'Incorrect Password', 'error');
            }
          }
        }
      ]
    );
  },

  startEditingUpdate(updateId) {
    const shopId = DB.getActiveShopId();
    const update = DB.getUpdatesForShop(shopId).find(u => u.id === updateId);
    if (!update) return;

    this.editingUpdateId = updateId;
    this.navigateTo('update');

    const vals = DB.extractValues(update);

    document.getElementById('empName').value = update.empName || '';
    document.getElementById('jobRole').value = update.jobRole || '';
    const dateInput = document.getElementById('updateDateInput');
    if (dateInput) dateInput.value = update.date || DB.getTodayDate();
    const noteEl = document.getElementById('updateNoteInput');
    if (noteEl) noteEl.value = update.notes || '';

    // Section 1: SIMs
    const setVal = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.value = (val > 0) ? val : '';
    };
    setVal('simDialog', vals.dialog);
    setVal('simMobitel', vals.mobitel);
    setVal('simAirtel', vals.airtel);
    setVal('simHutch', vals.hutch);
    setVal('simEzcash', vals.ezcash);
    setVal('reloadCashInput', vals.reloadCash);
    setVal('reloadHubCashInput', vals.hubCash);
    this.lastReloadDenominations = vals.reloadDenominations || null;
    this.renderDenomsSummaryChip(this.lastReloadDenominations);

    // Section 2: Bank rows
    const container = document.getElementById('bankRowsContainer');
    if (container) container.innerHTML = '';

    if (vals.banks && vals.banks.length > 0) {
      vals.banks.forEach(b => this.addBankRow(b));
    } else {
      this.addBankRow({ bank: 'Commercial Bank', accountAmount: vals.bankTotal, cashInDrawer: 0 });
    }

    // Section 2.5: Shift Adjustments
    const creditContainer = document.getElementById('creditRowsContainer');
    if (creditContainer) creditContainer.innerHTML = '';
    if (update.adjustments?.credits?.length > 0) {
      update.adjustments.credits.forEach(c => this.addCreditRow(c));
    }

    const routerContainer = document.getElementById('routerRowsContainer');
    if (routerContainer) routerContainer.innerHTML = '';
    if (update.adjustments?.routers?.length > 0) {
      update.adjustments.routers.forEach(r => this.addRouterRow(r));
    }

    const topupContainer = document.getElementById('topupRowsContainer');
    if (topupContainer) topupContainer.innerHTML = '';
    if (update.adjustments?.topups?.length > 0) {
      update.adjustments.topups.forEach(t => this.addTopupRow(t));
    }

    // Button label
    const btn = document.querySelector('#updateForm button[type="submit"]');
    if (btn) btn.innerHTML = I18N.currentLang === 'si' ? '✏️ Data වෙනස් කරන්න' : '✏️ Update Data';

    this.calculateLiveBalances();
  },

  confirmDeleteUpdate(updateId) {
    this.showModal(
      I18N.currentLang === 'si' ? '🗑️ Update මකන්නද?' : '🗑️ Delete Update?',
      `<div class="delete-confirm-text">${I18N.currentLang === 'si' ? 'මෙම update එක ස්ථිරවම මකා දැමෙනු ඇත. ඔබට විශ්වාසද?' : 'This update will be permanently deleted. Are you sure?'}</div>`,
      [
        { text: I18N.currentLang === 'si' ? 'අවලංගු' : 'Cancel', class: 'btn-ghost', onClick: () => this.closeModal() },
        {
          text: I18N.currentLang === 'si' ? '🗑️ මකන්න' : '🗑️ Delete', class: 'btn-danger', onClick: () => {
            DB.deleteUpdate(updateId);
            this.closeModal();
            this.showToast(I18N.currentLang === 'si' ? 'Update මකා දැමුවා' : 'Update deleted', 'success');
            this.renderHistory();
            if (this.currentPage === 'dashboard') this.renderDashboard();
          }
        }
      ]
    );
  },

  // ================================================================
  // SHOPS
  // ================================================================
  setupShopsPage() {
    document.getElementById('addShopBtn').addEventListener('click', () => this.showAddShopModal());
    document.getElementById('recoverShopBtn').addEventListener('click', () => this.showRecoverShopsModal());
  },

  showRecoverShopsModal() {
    const deletedShops = DB.getShops(true).filter(s => s.deleted);
    
    if (deletedShops.length === 0) {
      this.showModal('♻️ Recover Shops', `<div style="padding: 20px; text-align: center;">${I18N.currentLang === 'si' ? 'මකාදැමූ සාප්පු කිසිවක් නොමැත.' : 'No deleted shops found.'}</div>`, [{ text: I18N.currentLang === 'si' ? 'හරි (OK)' : 'OK', class: 'btn-primary', onClick: () => this.closeModal() }]);
      return;
    }

    let html = '<div class="shop-list" style="max-height: 60vh; overflow-y: auto;">';
    deletedShops.forEach(shop => {
      const deletedDate = shop.deletedAt ? new Date(shop.deletedAt).toLocaleDateString() : 'Unknown';
      html += `
        <div class="card" style="margin-bottom: 10px; display: flex; justify-content: space-between; align-items: center; padding: 15px;">
          <div>
            <div style="font-weight: 700; font-size: 1.1rem; color: var(--text-primary);">${shop.name}</div>
            <div style="font-size: 0.85rem; color: var(--text-muted);">Deleted: ${deletedDate}</div>
          </div>
          <button class="btn btn-primary btn-sm" onclick="App.recoverShop('${shop.id}')">♻️ Recover</button>
        </div>
      `;
    });
    html += '</div>';

    this.showModal('♻️ Recover Deleted Shops', html, [{ text: I18N.currentLang === 'si' ? 'වහන්න (Close)' : 'Close', class: 'btn-ghost', onClick: () => this.closeModal() }]);
  },

  recoverShop(shopId) {
    DB.recoverShop(shopId);
    this.showToast(I18N.currentLang === 'si' ? '♻️ Shop යලි ලබාගත්තා' : '♻️ Shop recovered', 'success');
    this.refreshShopSelector();
    this.renderShops();
    this.renderDashboard();
    
    // Refresh modal if still open and has more deleted shops
    const deletedShops = DB.getShops(true).filter(s => s.deleted);
    if (deletedShops.length > 0) {
      this.showRecoverShopsModal();
    } else {
      this.closeModal();
    }
  },

  showAddShopModal() {
    this.showModal(
      I18N.currentLang === 'si' ? '🏪 නව සාප්පුවක් එකතු කරන්න' : '🏪 Add New Shop',
      `
      <form id="addShopQuickForm" onsubmit="event.preventDefault(); App.confirmAddShopModal();">
        <div class="form-group">
          <label class="form-label">${I18N.currentLang === 'si' ? 'සාප්පුවේ නම' : 'Shop Name'}</label>
          <input type="text" class="form-input" id="newShopName" placeholder="${I18N.currentLang === 'si' ? 'උදා: My Mobile Shop' : 'e.g. My Mobile Shop'}" required autofocus>
        </div>
      </form>
      `,
      [
        { text: I18N.currentLang === 'si' ? 'අවලංගු' : 'Cancel', class: 'btn-ghost', onClick: () => this.closeModal() },
        { text: I18N.currentLang === 'si' ? '➕ එකතු කරන්න' : '➕ Add Shop', class: 'btn-primary', onClick: () => this.confirmAddShopModal() }
      ]
    );
    setTimeout(() => {
      const input = document.getElementById('newShopName');
      if (input) input.focus();
    }, 100);
  },

  confirmAddShopModal() {
    const input = document.getElementById('newShopName');
    const name = input ? input.value.trim() : '';
    if (!name) {
      this.showToast(I18N.currentLang === 'si' ? 'කරුණාකර නමක් ඇතුළත් කරන්න' : 'Please enter a shop name', 'error');
      return;
    }
    const newShop = DB.addShop(name);
    DB.setActiveShop(newShop.id);
    this.closeModal();
    this.refreshShopSelector();
    this.renderShops();
    this.showToast(I18N.currentLang === 'si' ? `🏪 "${name}" සාර්ථකව එකතු කරා!` : `🏪 "${name}" added successfully!`, 'success');
    this.showMainDashboard();
  },

  renderShops() {
    const shops = DB.getShops();
    const activeId = DB.getActiveShopId();
    const container = document.getElementById('shopList');
    const isSi = I18N.currentLang === 'si';

    if (shops.length === 0) {
      container.innerHTML = `<div class="empty-state"><div class="empty-icon">🏪</div><div class="empty-text">${isSi ? 'සාප්පු නැහැ' : 'No shops yet'}</div><div class="empty-sub">${isSi ? 'පළමු සාප්පුව එකතු කරන්න' : 'Add your first shop'}</div></div>`;
      return;
    }

    // Sort: Main Shop always first
    const sortedShops = [...shops].sort((a, b) => {
      const aMain = DB.isMainShop(a.id);
      const bMain = DB.isMainShop(b.id);
      if (aMain && !bMain) return -1;
      if (!aMain && bMain) return 1;
      return new Date(a.createdAt || 0) - new Date(b.createdAt || 0);
    });

    let headerHtml = `
      <div style="grid-column: 1 / -1; background: linear-gradient(135deg, rgba(245,158,11,0.1), rgba(2,132,199,0.1)); border: 1px solid rgba(245,158,11,0.3); border-radius: var(--radius-md); padding: 16px 20px; margin-bottom: 10px;">
        <div style="display:flex; align-items:center; gap:10px; margin-bottom:6px;">
          <span style="font-size:1.4rem;">👑</span>
          <h3 style="font-size:1.05rem; font-weight:800; color:var(--text-primary); margin:0;">
            ${isSi ? 'Super Admin සහ ශාඛා Cashier Link පද්ධතිය' : 'Super Admin & Cashier Branch Links'}
          </h3>
        </div>
        <p style="font-size:0.85rem; color:var(--text-secondary); margin:0; line-height:1.5;">
          ${isSi 
            ? '<strong>Main Shop</strong> එක Super Admin ලෙස ක්‍රියා කරන අතර සියලු ශාඛාවල එකතුව සහ වාර්තා පරිපාලනය කරයි. අන් සෑම ශාඛාවකටම (Cashiers) ඔවුන්ගේ <strong>සෘජු Link එක WhatsApp කරන්න</strong>. ඔවුන් Login වූ පසු ඔවුන්ට පෙනෙන්නේ ඔවුන්ගේ ශාඛාවේ Data පමණි.'
            : '<strong>Main Shop</strong> acts as Super Admin with company-wide oversight. Share the dedicated <strong>Cashier Links</strong> with branch staff via WhatsApp. Cashiers will strictly access their own branch data.'}
        </p>
      </div>
    `;

    let html = headerHtml;
    sortedShops.forEach(s => {
      const updates = DB.getUpdatesForShop(s.id);
      const isActive = s.id === activeId;
      const isMain = DB.isMainShop(s.id);
      const comp = DB.getShopLatestComparison(s.id);
      let profitHtml = '';
      if (comp) {
         const diff = comp.overall.diff;
         const type = comp.overall.type;
         profitHtml = `<div style="margin-top: 6px; font-weight: 800; font-size: 0.92rem; color: ${type === 'profit' ? 'var(--accent-green)' : type === 'loss' ? 'var(--accent-red)' : 'var(--text-muted)'}">
           ${type === 'profit' ? '✅ Profit: ' : type === 'loss' ? '❌ Loss: ' : '➖ '}${DB.formatCurrency(Math.abs(diff))}
         </div>`;
      } else {
         profitHtml = `<div style="margin-top: 6px; font-size: 0.82rem; color: var(--text-muted);">➖ No Data Yet</div>`;
      }

      const slug = DB.getShopSlug(s);
      const isLocalhost = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
      const liveUrl = isLocalhost 
        ? `${window.location.origin}${window.location.pathname}?branch=${encodeURIComponent(slug)}`
        : `https://ddmusiccenter8-art.github.io/RELOD-HUB-METHMI-MOBILE/?branch=${encodeURIComponent(slug)}`;

      html += `
        <div class="shop-card ${isActive ? 'active' : ''}" style="cursor: default; border: 2px solid ${isMain ? 'rgba(245,158,11,0.4)' : (isActive ? 'var(--accent-blue)' : 'var(--border-glass)')}; background: ${isMain ? 'linear-gradient(180deg, rgba(245,158,11,0.06), var(--bg-card))' : 'var(--bg-card)'};">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px;">
            <div>
              <div class="shop-name" style="display:flex; align-items:center; gap:6px;">
                <span>${isMain ? '👑' : '🏪'}</span>
                <span>${s.name}</span>
              </div>
              <div style="margin-top:4px;">
                ${isMain 
                  ? `<span class="badge" style="background:linear-gradient(135deg, #f59e0b, #d97706); color:#fff; font-weight:800; font-size:0.74rem; padding:3px 9px; border-radius:12px; display:inline-flex; align-items:center; gap:4px;">👑 SUPER ADMIN</span>`
                  : `<span class="badge" style="background:rgba(2,132,199,0.15); color:var(--accent-blue); border:1px solid rgba(2,132,199,0.3); font-weight:700; font-size:0.74rem; padding:3px 9px; border-radius:12px; display:inline-flex; align-items:center; gap:4px;">🔒 Cashier Terminal</span>`
                }
              </div>
            </div>
            ${isActive ? '<span class="date-pill" style="background:var(--accent-blue); color:#fff; font-weight:800;">✅ Active</span>' : ''}
          </div>

          <div class="shop-meta" style="margin-top: 10px; margin-bottom: 6px;">
            📌 Updates: ${updates.length} | 📅 Created: ${DB.formatDate((s.createdAt || '').split('T')[0] || DB.getTodayDate())}
          </div>
          ${profitHtml}

          ${!isMain ? `
            <!-- Dedicated Branch Cashier Management & Login Link Card -->
            <div style="margin-top:14px; background:rgba(15,23,42,0.7); border:1px solid rgba(59,130,246,0.35); border-radius:var(--radius-sm); padding:12px;">
              <!-- 1. Password row -->
              <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px; background:rgba(0,0,0,0.25); padding:6px 10px; border-radius:6px;">
                <div style="font-size:0.8rem; font-weight:700; color:var(--text-secondary); display:flex; align-items:center; gap:6px;">
                  <span>🔑</span>
                  <span>${isSi ? 'මුරපදය (Password):' : 'Password:'}</span>
                  <span style="font-family:monospace; font-weight:800; color:var(--accent-gold); font-size:1rem; background:rgba(245,158,11,0.15); border:1px solid rgba(245,158,11,0.3); padding:2px 8px; border-radius:4px; letter-spacing:1px;">
                    ${DB.getShopPassword(s.id)}
                  </span>
                </div>
                <button type="button" class="btn btn-xs btn-ghost" onclick="App.promptChangeShopPassword('${s.id}')" style="font-size:0.75rem; border:1px solid rgba(255,255,255,0.15); padding:2px 8px; color:var(--accent-blue);">
                  ✏️ ${isSi ? 'වෙනස් කරන්න' : 'Change'}
                </button>
              </div>

              <!-- 2. Cashiers list & Quick Add -->
              <div style="margin-bottom:10px;">
                <div style="font-size:0.78rem; font-weight:700; color:var(--text-secondary); margin-bottom:6px; display:flex; justify-content:space-between; align-items:center;">
                  <span>👤 ${isSi ? 'කැෂියර්වරුන් (Cashiers / Staff):' : 'Branch Cashiers:'}</span>
                  <span style="font-size:0.72rem; color:var(--text-muted);">${(s.cashiers || []).length} registered</span>
                </div>
                <div style="display:flex; flex-wrap:wrap; gap:6px; margin-bottom:8px;">
                  ${(s.cashiers && s.cashiers.length > 0) ? s.cashiers.map(c => `
                    <span class="badge" style="background:rgba(99,102,241,0.2); color:#c7d2fe; border:1px solid rgba(99,102,241,0.35); font-size:0.75rem; padding:3px 8px; border-radius:12px; display:inline-flex; align-items:center; gap:4px;">
                      👤 ${c}
                      <button type="button" onclick="App.confirmRemoveCashierFromShop('${s.id}', '${c.replace(/'/g, "\\'")}')" style="background:none; border:none; color:var(--accent-red); cursor:pointer; font-size:0.85rem; padding:0 2px; line-height:1;" title="Remove Cashier">×</button>
                    </span>
                  `).join('') : `<span style="font-size:0.75rem; color:var(--text-muted); font-style:italic;">${isSi ? 'කැෂියර්වරුන් එකතු කර නැත' : 'No cashiers added yet'}</span>`}
                </div>
                <div style="display:flex; gap:6px;">
                  <input type="text" id="newCashierInput_${s.id}" class="form-input form-input-sm" placeholder="${isSi ? 'අලුත් Cashier නමක් (උදා: Kasun)' : 'New Cashier name'}" style="font-size:0.8rem; height:32px; flex:1;" onkeydown="if(event.key==='Enter'){event.preventDefault(); App.quickAddCashierToShop('${s.id}');}">
                  <button type="button" class="btn btn-sm btn-primary" onclick="App.quickAddCashierToShop('${s.id}')" style="font-size:0.78rem; padding:4px 10px; font-weight:700;">
                    ➕ ${isSi ? 'Add' : 'Add'}
                  </button>
                </div>
              </div>

              <!-- 3. Direct Cashier Link & WhatsApp Button -->
              <div style="margin-top:8px; border-top:1px solid rgba(255,255,255,0.06); padding-top:8px;">
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
                  <span style="font-size:0.76rem; font-weight:700; color:var(--text-secondary); display:flex; align-items:center; gap:4px;">
                    <span>🔗</span> <span>${isSi ? 'Cashier සෘජු Link එක (Direct Login Link):' : 'Direct Cashier Link:'}</span>
                  </span>
                  <span style="font-size:0.7rem; color:var(--accent-green); font-weight:700;">● Scoped to ${s.name} only</span>
                </div>
                <div style="font-family:monospace; font-size:0.76rem; color:var(--accent-blue); background:rgba(0,0,0,0.35); padding:6px 8px; border-radius:4px; word-break:break-all; user-select:all; border:1px dashed rgba(59,130,246,0.35); margin-bottom:8px;">
                  ${liveUrl}
                </div>
                <div style="display:flex; gap:6px; flex-wrap:wrap;">
                  <button type="button" class="btn btn-sm" onclick="App.copyBranchLink('${s.id}', '${liveUrl}')" style="background:linear-gradient(135deg, #2563eb, #1d4ed8); color:#fff; font-weight:700; font-size:0.76rem; padding:6px 12px; border-radius:6px; border:none; display:inline-flex; align-items:center; gap:4px;">
                    📋 ${isSi ? 'Copy Link & PIN' : 'Copy Link & PIN'}
                  </button>
                  <button type="button" class="btn btn-sm" onclick="App.shareBranchLinkWhatsApp('${s.id}', '${liveUrl}', '${s.name.replace(/'/g, "\\'")}')" style="background:linear-gradient(135deg, #10b981, #059669); color:#fff; font-weight:700; font-size:0.76rem; padding:6px 12px; border-radius:6px; border:none; display:inline-flex; align-items:center; gap:4px;">
                    📲 ${isSi ? 'WhatsApp කරන්න' : 'WhatsApp Link'}
                  </button>
                  <button type="button" class="btn btn-ghost btn-sm" onclick="App.lockToBranchCashier('${s.id}')" title="Test how this cashier sees their shop" style="font-size:0.76rem; padding:6px 10px; border:1px solid rgba(255,255,255,0.12);">
                    🔒 ${isSi ? 'Login Screen එක බලන්න' : 'Test Login'}
                  </button>
                </div>
              </div>
            </div>
          ` : `
            <div style="margin-top:12px; padding:8px 12px; background:rgba(245,158,11,0.08); border:1px solid rgba(245,158,11,0.25); border-radius:var(--radius-sm); font-size:0.78rem; color:var(--text-secondary);">
              👑 <strong>Master Super Admin:</strong> ${isSi ? 'මෙම සාප්පුව සියලු ශාඛාවල සමස්ත වාර්තා, ණය සහ ගනුදෙනු පාලනය කරයි.' : 'Main headquarters with full aggregated oversight of all branches.'}
            </div>
          `}

          <div class="shop-actions" style="margin-top: 14px; display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
            ${!isActive ? `<button class="btn btn-primary btn-sm" onclick="App.switchShop('${s.id}')">🔄 Select</button>` : ''}
            <button class="btn btn-ghost btn-sm" onclick="App.editShop('${s.id}')">✏️ Edit</button>
            ${!isMain ? `<button class="btn btn-danger btn-sm" onclick="App.confirmDeleteShop('${s.id}', '${s.name.replace(/'/g, "\\'")}')">🗑️</button>` : ''}
          </div>
        </div>`;
    });
    container.innerHTML = html;
  },

  // ---- Mobile 1-Tap Shop Switcher Modal ----
  showShopSwitcherModal() {
    if (this.isBranchCashier()) {
      const branchShop = DB.getShop(this.lockedBranchId);
      const isSi = I18N.currentLang === 'si';
      this.showToast(isSi 
        ? `🔒 මෙම දුරකථනය ${branchShop ? branchShop.name : ''} Cashier Terminal එකට සීමා කර ඇත` 
        : `🔒 Locked to ${branchShop ? branchShop.name : ''} Cashier Terminal`, 'warning');
      return;
    }

    const shops = DB.getShops(false);
    let activeId = DB.getActiveShopId();
    if ((!activeId || !shops.some(s => s.id === activeId)) && shops.length > 0) {
      activeId = shops[0].id;
      DB.setActiveShop(activeId);
    }

    let shopsHtml = shops.map(s => {
      const isActive = s.id === activeId;
      const isMain = DB.isMainShop(s.id);
      return `
        <div onclick="App.switchShopFromModal('${s.id}')" style="
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 13px 15px;
          margin-bottom: 8px;
          border-radius: var(--radius-md);
          background: ${isActive ? 'rgba(2, 132, 199, 0.12)' : 'var(--bg-card)'};
          border: 2px solid ${isActive ? 'var(--accent-blue)' : (isMain ? 'rgba(245,158,11,0.3)' : 'var(--border-glass)')};
          cursor: pointer;
          transition: var(--transition);
        ">
          <div style="display:flex; align-items:center; gap:12px;">
            <div style="font-size:1.6rem; line-height:1;">${isMain ? '👑' : '🏪'}</div>
            <div>
              <div style="font-weight:800; font-size:1.05rem; color:${isActive ? 'var(--accent-blue)' : 'var(--text-primary)'};">
                ${s.name} ${isMain ? '👑 [Super Admin]' : ''}
              </div>
              <div style="font-size:0.75rem; color:var(--text-secondary); margin-top:2px;">
                ${isActive ? '✅ ' + (I18N.currentLang === 'si' ? 'දැනට ක්‍රියාකාරී ශාඛාව' : 'Currently Active Branch') : (I18N.currentLang === 'si' ? 'මෙම ශාඛාවට මාරු වීමට ඔබන්න' : 'Tap to switch to this branch')}
              </div>
            </div>
          </div>
          <div>
            ${isActive 
              ? '<span class="date-pill" style="background:var(--accent-blue); color:#fff; font-weight:800; font-size:0.75rem; padding:4px 10px;">ACTIVE</span>' 
              : '<button type="button" class="btn btn-sm btn-ghost" style="border:1px solid var(--border-glass); font-weight:700;">Select ➜</button>'
            }
          </div>
        </div>
      `;
    }).join('');

    if (shops.length === 0) {
      shopsHtml = `<div class="empty-state" style="padding:20px;"><div class="empty-text">No shops created yet</div></div>`;
    }

    const bodyHtml = `
      <div style="display:flex; flex-direction:column; gap:4px;">
        <p style="font-size:0.85rem; color:var(--text-secondary); margin-bottom:10px;">
          ${I18N.currentLang === 'si' ? 'ඔබට අවශ්‍ය ශාඛාව (Shop) තෝරා ගන්න:' : 'Select your active shop / branch:'}
        </p>
        <div style="max-height:55vh; max-height:55dvh; overflow-y:auto; -webkit-overflow-scrolling:touch; padding-right:2px;">
          ${shopsHtml}
        </div>
        <div style="margin-top:10px; padding-top:10px; border-top:1px solid var(--border-glass); display:flex; justify-content:space-between; align-items:center;">
          <button type="button" class="btn btn-primary" onclick="App.closeSubModal(); App.showAddShopModal();" style="font-weight:700; width:100%;">
            + ${I18N.currentLang === 'si' ? 'අලුත් ශාඛාවක් එකතු කරන්න (Add Shop)' : 'Add New Branch / Shop'}
          </button>
        </div>
      </div>
    `;

    this.showSubModal(
      `🏪 ${I18N.currentLang === 'si' ? 'ශාඛාව තෝරන්න (Select Shop)' : 'Switch Active Shop'}`,
      bodyHtml,
      [
        { text: I18N.t('btn_cancel') || 'Close', class: 'btn-ghost', onClick: () => this.closeSubModal() }
      ]
    );
  },

  switchShopFromModal(shopId) {
    this.closeSubModal();
    this.setActiveShopAndRefresh(shopId, true);
  },

  showMainDashboard() {
    this.refreshShopSelector();
    this.navigateTo('dashboard');
  },

  switchShop(shopId) {
    this.setActiveShopAndRefresh(shopId, true);
    this.navigateTo('dashboard');
  },

  editShop(shopId) {
    const shop = DB.getShops().find(s => s.id === shopId);
    if (!shop) return;
    const isMain = DB.isMainShop(shopId);

    this.showModal(
      I18N.currentLang === 'si' ? '✏️ සාප්පුව edit කරන්න' : '✏️ Edit Shop',
      `
      <div class="form-group">
        <label class="form-label">${I18N.currentLang === 'si' ? 'සාප්පුවේ නම' : 'Shop Name'}</label>
        <input type="text" class="form-input" id="editShopName" value="${shop.name}">
      </div>
      ${!isMain ? `
        <div class="form-group" style="margin-top:12px;">
          <label class="form-label">${I18N.currentLang === 'si' ? 'Cashier මුරපදය (Branch Password / PIN)' : 'Branch Password / PIN'}</label>
          <input type="text" class="form-input" id="editShopPassword" value="${DB.getShopPassword(shop.id)}" placeholder="1234567" style="font-family:monospace; font-weight:700;">
        </div>
      ` : ''}
      `,
      [
        { text: I18N.currentLang === 'si' ? 'අවලංගු' : 'Cancel', class: 'btn-ghost', onClick: () => this.closeModal() },
        {
          text: '💾 Save', class: 'btn-primary', onClick: () => {
            const name = document.getElementById('editShopName').value.trim();
            if (!name) {
              this.showToast(I18N.currentLang === 'si' ? 'කරුණාකර නමක් ඇතුළත් කරන්න' : 'Please enter a shop name', 'error');
              return;
            }
            const updateData = { name };
            const passInp = document.getElementById('editShopPassword');
            if (passInp) updateData.cashierPassword = passInp.value.trim() || '1234567';
            DB.updateShop(shopId, updateData);
            this.closeModal();
            this.refreshShopSelector();
            this.renderShops();
            this.showToast(I18N.currentLang === 'si' ? '✏️ Shop update කරා!' : '✏️ Shop updated!', 'success');
          }
        }
      ]
    );
  },

  confirmDeleteShop(shopId, shopName) {
    this.showModal(
      I18N.currentLang === 'si' ? '🗑️ සාප්පුව මකන්නද? (Admin Password Required)' : '🗑️ Delete Shop? (Admin Password Required)',
      `
        <div class="delete-confirm-text">${I18N.currentLang === 'si' ? `"${shopName}" මකා දැමීමට Admin මුරපදය ලබා දෙන්න.` : `Please enter Admin password to delete "<strong>${shopName}</strong>".`}</div>
        <div class="form-group" style="margin-top: 15px;">
          <input type="password" id="adminPasswordInput" class="form-input" placeholder="${I18N.currentLang === 'si' ? 'මුරපදය (Password)' : 'Admin Password'}" autocomplete="off">
        </div>
      `,
      [
        { text: I18N.currentLang === 'si' ? 'අවලංගු' : 'Cancel', class: 'btn-ghost', onClick: () => this.closeModal() },
        {
          text: I18N.currentLang === 'si' ? '🗑️ මකන්න' : '🗑️ Delete', class: 'btn-danger', onClick: () => {
            const pwd = document.getElementById('adminPasswordInput').value;
            if ((pwd || '').trim() !== (DB.getAdminPin ? DB.getAdminPin() : '1234')) {
              this.showToast(I18N.currentLang === 'si' ? '❌ මුරපදය වැරදියි!' : '❌ Incorrect password!', 'error');
              return;
            }
            DB.deleteShop(shopId);
            this.closeModal();
            this.refreshShopSelector();
            this.renderShops();
            this.renderDashboard();
            this.showToast(I18N.currentLang === 'si' ? '🗑️ Shop ආරක්ෂිතව මකා දැමුවා (Soft Deleted)' : '🗑️ Shop deleted', 'success');
          }
        }
      ]
    );
  },

  // ================================================================
  // CREDITS & EXPENSES LEDGER
  // ================================================================
  setupCreditsPage() {
    const tabBtns = document.querySelectorAll('.ledger-tab-btn');
    tabBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        tabBtns.forEach(b => {
          b.classList.remove('btn-primary', 'active');
          b.classList.add('btn-ghost');
        });
        btn.classList.add('btn-primary', 'active');
        btn.classList.remove('btn-ghost');
        this.currentLedgerTab = btn.getAttribute('data-tab');
        this.renderCreditsTable();
      });
    });

    const searchInput = document.getElementById('ledgerSearchInput');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        this.ledgerSearchTerm = e.target.value.toLowerCase().trim();
        this.renderCreditsTable();
      });
    }

    const quickAddBtn = document.getElementById('pageQuickAddCreditBtn');
    if (quickAddBtn) {
      quickAddBtn.addEventListener('click', () => {
        this.showQuickAddCreditModal();
      });
    }

    const routerBtn = document.getElementById('pageQuickAddRouterBtn');
    if (routerBtn) {
      routerBtn.addEventListener('click', () => {
        this.showQuickAddRouterModal();
      });
    }

    const topupBtn = document.getElementById('pageQuickAddTopupBtn');
    if (topupBtn) {
      topupBtn.addEventListener('click', () => {
        this.showQuickAddTopupModal();
      });
    }
  },

    filterCreditStatus(status) {
    this.creditStatusFilter = status;
    document.querySelectorAll('.credit-status-pill').forEach(btn => {
      if (btn.getAttribute('data-status') === status) {
        btn.className = 'btn btn-xs btn-primary credit-status-pill';
      } else {
        btn.className = 'btn btn-xs btn-ghost credit-status-pill';
      }
    });
    this.renderCreditsTable();
  },

  renderCreditsPage() {
    this.updateTopBarBadges();
    const shopId = this.isBranchCashier() ? this.lockedBranchId : DB.getActiveShopId();
    const credits = DB.getCredits(shopId, true);
    const routers = DB.getRouterExpenses(shopId);
    const topups = DB.getDistributorTopups(shopId);

    // KPI Counters
    let pendingCreditsTotal = 0;
    let pendingCreditsCount = 0;
    let settledCreditsTotal = 0;
    let settledCreditsCount = 0;

    credits.forEach(c => {
      if (c.status === 'paid') {
        settledCreditsTotal += (parseFloat(c.amount) || 0);
        settledCreditsCount++;
      } else {
        pendingCreditsTotal += (parseFloat(c.amount) || 0);
        pendingCreditsCount++;
      }
    });

    let routerExpensesTotal = 0;
    routers.forEach(r => {
      routerExpensesTotal += (parseFloat(r.amount) || 0);
    });

    const pendingEl = document.getElementById('kpiPendingCredits');
    if (pendingEl) pendingEl.textContent = DB.formatCurrency(pendingCreditsTotal);
    const pendingCountEl = document.getElementById('kpiPendingCreditsCount');
    if (pendingCountEl) pendingCountEl.textContent = `${pendingCreditsCount} ${I18N.currentLang === 'si' ? 'නොලැබූ ණය' : 'Pending'}`;

    const routerEl = document.getElementById('kpiRouterExpenses');
    if (routerEl) routerEl.textContent = DB.formatCurrency(routerExpensesTotal);
    const routerCountEl = document.getElementById('kpiRouterExpensesCount');
    if (routerCountEl) routerCountEl.textContent = `${routers.length} ${I18N.currentLang === 'si' ? 'වියදම්' : 'Records'}`;

    const settledEl = document.getElementById('kpiSettledCredits');
    if (settledEl) settledEl.textContent = DB.formatCurrency(settledCreditsTotal);
    const settledCountEl = document.getElementById('kpiSettledCreditsCount');
    if (settledCountEl) settledCountEl.textContent = `${settledCreditsCount} ${I18N.currentLang === 'si' ? 'පියවූ' : 'Paid'}`;

    const repStats = DB.getRepCreditsStats ? DB.getRepCreditsStats(shopId) : { totalPending: 0, pendingCount: 0 };
    const repEl = document.getElementById('kpiRepCredits');
    if (repEl) repEl.textContent = DB.formatCurrency(repStats.totalPending);
    const repCountEl = document.getElementById('kpiRepCreditsCount');
    if (repCountEl) repCountEl.textContent = `${repStats.pendingCount} ${I18N.currentLang === 'si' ? 'ගෙවීමට ඇති' : 'Pending'}`;

    this.renderCreditsTable();
  },

  renderCreditsTable() {
    const shopId = DB.getActiveShopId();
    const container = document.getElementById('ledgerTableContainer');
    if (!container) return;

    const term = this.ledgerSearchTerm || '';
    const isSi = I18N.currentLang === 'si';

    if (this.currentLedgerTab === 'credits') {
      let list = DB.getCredits(shopId, true);
      const now = Date.now();

      // Apply Status Filter
      if (this.creditStatusFilter === 'pending') {
        list = list.filter(c => c.status !== 'paid');
      } else if (this.creditStatusFilter === 'settled') {
        list = list.filter(c => c.status === 'paid');
      } else if (this.creditStatusFilter === 'overdue') {
        list = list.filter(c => {
          if (c.status === 'paid') return false;
          const days = Math.floor((now - new Date(c.timestamp).getTime()) / 86400000);
          return days >= 3;
        });
      }

      if (term) {
        list = list.filter(c =>
          (c.customerName && c.customerName.toLowerCase().includes(term)) ||
          (c.phone && c.phone.toLowerCase().includes(term)) ||
          (c.network && c.network.toLowerCase().includes(term)) ||
          (c.note && c.note.toLowerCase().includes(term))
        );
      }

      if (list.length === 0) {
        container.innerHTML = `
          <div class="empty-state" style="padding:30px;">
            <div class="empty-icon">👤</div>
            <div class="empty-text">${term ? (isSi ? 'සෙවුමට ගැළපෙන ණය වාර්තා නැත' : 'No matching credit records found') : (isSi ? 'ණයට දුන් රීලෝඩ් කිසිවක් නැත' : 'No customer credit records yet')}</div>
            <div class="empty-sub">${isSi ? 'අලුත් ණය මුදලක් සටහන් කිරීමට "+ ණයට දුන් රීලෝඩ්" ඔබන්න.' : 'Click "+ Customer Credit" to add a new credit record.'}</div>
          </div>
        `;
        return;
      }

      let html = `
        <table class="ledger-table">
          <thead>
            <tr>
              <th>${I18N.t('tbl_date') || 'Date & Time'}</th>
              <th>${I18N.t('tbl_customer') || 'Customer'}</th>
              <th>${I18N.t('tbl_reload_sim') || 'Reload SIM'}</th>
              <th style="text-align:right;">${I18N.t('tbl_amount') || 'Amount'}</th>
              <th style="text-align:center;">${I18N.t('tbl_status') || 'Status'}</th>
              <th>${I18N.t('tbl_settlement') || 'Settlement & Destination'}</th>
              <th style="text-align:center;">${I18N.t('tbl_action') || 'Action'}</th>
            </tr>
          </thead>
          <tbody>
      `;

      list.forEach(c => {
        const isPaid = c.status === 'paid';
        const dateStr = DB.formatDateTime(c.timestamp);
        const elapsedDays = Math.floor((Date.now() - new Date(c.timestamp).getTime()) / 86400000);
        let statusBadge = '';
        if (isPaid) {
          statusBadge = `<span class="status-badge paid">✅ ${I18N.t('cred_status_paid') || 'Settled'}</span>`;
        } else if (elapsedDays >= 3) {
          statusBadge = `<div style="display:flex; flex-direction:column; gap:3px; align-items:center;">
            <span class="status-badge pending">⏳ ${I18N.t('cred_status_pending') || 'Pending'}</span>
            <span style="font-size:0.72rem; font-weight:800; color:#ef4444; background:rgba(239,68,68,0.12); padding:2px 6px; border-radius:4px; border:1px solid rgba(239,68,68,0.35); white-space:nowrap;">
              ⚠️ දින ${elapsedDays} ක් ප්‍රමාදයි
            </span>
          </div>`;
        } else {
          statusBadge = `<div style="display:flex; flex-direction:column; gap:2px; align-items:center;">
            <span class="status-badge pending">⏳ ${I18N.t('cred_status_pending') || 'Pending'}</span>
            <span style="font-size:0.7rem; color:var(--text-muted);">(${elapsedDays === 0 ? 'Today' : elapsedDays + 'd ago'})</span>
          </div>`;
        }

        let settleInfo = '';
        if (isPaid && c.settledAt) {
          let destLabel = '';
          if (c.settledDestination) {
            if (c.settledDestination.type === 'cash') destLabel = '💵 Cash Drawer';
            else if (c.settledDestination.type === 'bank') destLabel = `🏦 Bank (${c.settledDestination.bankName || 'Bank'})`;
            else if (c.settledDestination.type === 'sim') destLabel = `📱 SIM (${c.settledDestination.simName || 'SIM'})`;
            else if (c.settledDestination.type === 'none') destLabel = '📝 Record Only';
          }
          settleInfo = `
            <div style="font-size:0.8rem; color:var(--accent-green); font-weight:700;">
              ✅ ${isSi ? 'පියවූයේ' : 'Settled'}: ${DB.formatDateTime(c.settledAt)}
            </div>
            ${destLabel ? `<div style="font-size:0.75rem; color:var(--accent-blue); font-weight:600; margin-top:2px;">📥 ${destLabel}</div>` : ''}
            ${c.settledNote ? `<div style="font-size:0.75rem; color:var(--text-muted); margin-top:2px;">📝 ${c.settledNote}</div>` : ''}
          `;
        } else if (c.note) {
          settleInfo = `
            <div style="font-size:0.75rem; color:var(--accent-gold); font-weight:600;">⏳ ${isSi ? 'නොගෙවූ (හිඟ මුදල)' : 'Payment Pending'}</div>
            <div style="font-size:0.75rem; color:var(--text-muted); margin-top:2px;">📝 ${c.note}</div>
          `;
        } else {
          settleInfo = `<span style="font-size:0.75rem; color:var(--accent-red); font-weight:600;">⏳ ${isSi ? 'නොගෙවූ (හිඟ මුදල)' : 'Payment Pending'}</span>`;
        }

        const netClass = (c.network || 'dialog').toLowerCase().replace(/\s+/g, '');

        html += `
          <tr>
            <td style="white-space:nowrap; font-size:0.8rem; color:var(--text-muted);">${dateStr}</td>
            <td>
              <div style="font-weight:700; color:var(--text-primary); font-size:0.95rem;">👤 ${c.customerName}</div>
              ${c.phone ? `<div style="font-family:monospace; font-size:0.82rem; color:var(--text-secondary); margin-top:2px;">📞 ${c.phone}</div>` : '<div style="font-size:0.75rem; color:var(--text-muted);">No phone</div>'}
            </td>
            <td>
              <span class="network-badge ${netClass}">📱 ${c.network} SIM</span>
              <div style="font-size:0.72rem; color:var(--text-muted); margin-top:3px;">Deducted from ${c.network}</div>
            </td>
            <td style="text-align:right; font-weight:800; color:var(--accent-gold); font-size:1.05rem; white-space:nowrap;">
              ${DB.formatCurrency(c.amount)}
            </td>
            <td style="text-align:center;">${statusBadge}</td>
            <td>${settleInfo}</td>
            <td style="text-align:center; white-space:nowrap;">
              ${!isPaid ? `
                <button class="btn btn-sm" onclick="App.sendCreditWhatsApp('${c.id}')" style="background:#25D366; color:white; font-weight:700; padding:5px 9px; font-size:0.75rem; margin-right:4px; border:none; border-radius:6px; cursor:pointer;" title="Send WhatsApp Reminder">
                  💬 WhatsApp
                </button>
                <button class="btn btn-success btn-sm" onclick="App.promptSettleCredit('${c.id}')" style="padding:5px 9px; font-size:0.75rem; margin-right:4px; font-weight:700;" title="Mark as Settled">
                  ✅ Settle
                </button>
              ` : `
                <button class="btn btn-ghost btn-sm" onclick="App.sendCreditWhatsAppReceipt('${c.id}')" style="padding:4px 8px; font-size:0.75rem; margin-right:4px; color:#25D366; border:1px solid rgba(37,211,102,0.3);" title="Send Paid Receipt on WhatsApp">
                  💬 Receipt
                </button>
              `}
              <button class="btn btn-danger btn-sm" onclick="App.promptDeleteCredit('${c.id}')" style="padding:5px 8px; font-size:0.75rem;" title="Delete">🗑️</button>
            </td>
          </tr>
        `;
      });

      html += `</tbody></table>`;
      container.innerHTML = html;

    } else if (this.currentLedgerTab === 'routers') {
      let list = DB.getRouterExpenses(shopId);
      if (term) {
        list = list.filter(r =>
          (r.routerName && r.routerName.toLowerCase().includes(term)) ||
          (r.network && r.network.toLowerCase().includes(term)) ||
          (r.note && r.note.toLowerCase().includes(term))
        );
      }

      if (list.length === 0) {
        container.innerHTML = `
          <div class="empty-state" style="padding:30px;">
            <div class="empty-icon">📶</div>
            <div class="empty-text">${isSi ? 'සාප්පු රවුටර් වියදම් කිසිවක් නැත' : 'No router reload expenses recorded'}</div>
            <div class="empty-sub">${isSi ? 'රවුටර් රීලෝඩ් වියදමක් සටහන් කිරීමට "+ සාප්පු රවුටර්" ඔබන්න.' : 'Click "+ Router Reload" to record shop router reloads.'}</div>
          </div>
        `;
        return;
      }

      let html = `
        <table class="ledger-table">
          <thead>
            <tr>
              <th>${I18N.t('tbl_date') || 'Date & Time'}</th>
              <th>${I18N.t('upd_adj_router_title') || 'Router Name'}</th>
              <th>${I18N.t('tbl_network') || 'Network'}</th>
              <th style="text-align:right;">${I18N.t('tbl_amount') || 'Amount'}</th>
              <th>${I18N.t('tbl_notes') || 'Note'}</th>
              <th style="text-align:center;">${I18N.t('tbl_action') || 'Action'}</th>
            </tr>
          </thead>
          <tbody>
      `;

      list.forEach(r => {
        const dateStr = DB.formatDateTime(r.timestamp);
        let deductLabel = '';
        if (r.deductSource === 'sim') deductLabel = '📱 SIM Balance';
        else if (r.deductSource === 'cash') deductLabel = '💵 Cash Drawer';
        else deductLabel = '📝 Record Only';

        const netClass = (r.network || 'dialog').toLowerCase().replace(/\s+/g, '');

        html += `
          <tr>
            <td style="white-space:nowrap; font-size:0.8rem; color:var(--text-muted);">${dateStr}</td>
            <td style="font-weight:700;">📶 ${r.routerName}</td>
            <td><span class="network-badge ${netClass}">${r.network}</span></td>
            <td style="text-align:right; font-weight:800; color:var(--accent-purple); font-size:0.95rem;">${DB.formatCurrency(r.amount)}</td>
            <td style="font-size:0.82rem; color:var(--text-muted);">
              <span style="font-size:0.75rem; color:var(--accent-purple); font-weight:600;">[${deductLabel}]</span> ${r.note || ''}
            </td>
            <td style="text-align:center;">
              <button class="btn btn-danger btn-sm" onclick="App.promptDeleteRouterExpense('${r.id}')" style="padding:4px 8px; font-size:0.75rem;">🗑️</button>
            </td>
          </tr>
        `;
      });

      html += `</tbody></table>`;
      container.innerHTML = html;

    } else if (this.currentLedgerTab === 'topups') {
      let list = DB.getDistributorTopups(shopId);
      if (term) {
        list = list.filter(t =>
          (t.distributorName && t.distributorName.toLowerCase().includes(term)) ||
          (t.networkOrBank && t.networkOrBank.toLowerCase().includes(term)) ||
          (t.note && t.note.toLowerCase().includes(term))
        );
      }

      if (list.length === 0) {
        container.innerHTML = `
          <div class="empty-state" style="padding:30px;">
            <div class="empty-icon">📥</div>
            <div class="empty-text">${isSi ? 'ලැබුණු ස්ටොක් / ඩිස්ට්‍රිබියුටර් තැන්පතු නැත' : 'No distributor stock top-ups recorded'}</div>
            <div class="empty-sub">${isSi ? 'ලැබුණු ස්ටොක් සටහන් කිරීමට "+ ලැබුණු ස්ටොක්" ඔබන්න.' : 'Click "+ Stock Top-up" to record stock received from distributors.'}</div>
          </div>
        `;
        return;
      }

      let html = `
        <table class="ledger-table">
          <thead>
            <tr>
              <th>${I18N.t('tbl_date') || 'Date & Time'}</th>
              <th>${I18N.t('upd_adj_topup_title') || 'Distributor / Depositor'}</th>
              <th>${I18N.t('tbl_network') || 'Target SIM / Bank'}</th>
              <th style="text-align:right;">${I18N.t('tbl_amount') || 'Amount'}</th>
              <th>${I18N.t('tbl_notes') || 'Note / Ref'}</th>
              <th style="text-align:center;">${I18N.t('tbl_action') || 'Action'}</th>
            </tr>
          </thead>
          <tbody>
      `;

      list.forEach(t => {
        const dateStr = DB.formatDateTime(t.timestamp);
        html += `
          <tr>
            <td style="white-space:nowrap; font-size:0.8rem; color:var(--text-muted);">${dateStr}</td>
            <td style="font-weight:700;">📥 ${t.distributorName}</td>
            <td><span class="network-badge">${t.networkOrBank}</span></td>
            <td style="text-align:right; font-weight:800; color:var(--accent-blue); font-size:0.95rem;">${DB.formatCurrency(t.amount)}</td>
            <td style="font-size:0.82rem; color:var(--text-muted);">
              ${t.addToBalance ? '<span style="font-size:0.75rem; color:var(--accent-green); font-weight:600;">[+ Added to Balance]</span> ' : ''}${t.note || ''}
            </td>
            <td style="text-align:center;">
              <button class="btn btn-danger btn-sm" onclick="App.promptDeleteDistributorTopup('${t.id}')" style="padding:4px 8px; font-size:0.75rem;">🗑️</button>
            </td>
          </tr>
        `;
      });

      html += `</tbody></table>`;
      container.innerHTML = html;
    } else if (this.currentLedgerTab === 'rep_credits') {
      let rawList = DB.getRepCredits ? DB.getRepCredits(shopId, true) : [];
      const today = DB.getTodayDate();
      const currentSubFilter = this.repCreditSubFilter || 'all';

      const totalCount = rawList.length;
      const pendingCount = rawList.filter(r => r.status === 'pending').length;
      const settledCount = rawList.filter(r => r.status === 'settled' || r.purchaseType === 'cash').length;

      // Filter by sub-filter
      let list = rawList;
      if (currentSubFilter === 'pending') {
        list = rawList.filter(r => r.status === 'pending');
      } else if (currentSubFilter === 'cash_settled') {
        list = rawList.filter(r => r.status === 'settled' || r.purchaseType === 'cash');
      }

      if (term) {
        list = list.filter(r =>
          (r.repName && r.repName.toLowerCase().includes(term)) ||
          (r.network && r.network.toLowerCase().includes(term)) ||
          (r.repPhone && r.repPhone.toLowerCase().includes(term)) ||
          (r.notes && r.notes.toLowerCase().includes(term))
        );
      }

      let subFilterBarHtml = `
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:12px; padding:10px 14px; background:var(--bg-card); border:1px solid var(--border-glass); border-radius:var(--radius-sm);">
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            <button type="button" class="btn btn-xs ${currentSubFilter === 'all' ? 'btn-primary' : 'btn-ghost'}" onclick="App.setRepCreditSubFilter('all')">
              📋 ${isSi ? 'සියලුම ගනුදෙනු' : 'All'} (${totalCount})
            </button>
            <button type="button" class="btn btn-xs ${currentSubFilter === 'pending' ? 'btn-primary' : 'btn-ghost'}" onclick="App.setRepCreditSubFilter('pending')" style="${currentSubFilter === 'pending' ? 'background:#ea580c; border-color:#ea580c;' : 'color:#ea580c; border-color:rgba(234,88,12,0.35);'}">
              ⏳ ${isSi ? 'ගෙවීමට ඇති ණය' : 'Pending Credits'} (${pendingCount})
            </button>
            <button type="button" class="btn btn-xs ${currentSubFilter === 'cash_settled' ? 'btn-primary' : 'btn-ghost'}" onclick="App.setRepCreditSubFilter('cash_settled')" style="${currentSubFilter === 'cash_settled' ? 'background:#10b981; border-color:#10b981;' : 'color:#10b981; border-color:rgba(16,185,129,0.35);'}">
              💵 ${isSi ? 'කැෂ් සහ පියවූ' : 'Cash & Settled'} (${settledCount})
            </button>
          </div>
          <button type="button" class="btn btn-xs" onclick="App.showAddRepCreditModal()" style="font-weight:700; background:linear-gradient(135deg, #10b981, #059669); color:#fff; border:none; padding:6px 14px; border-radius:6px; box-shadow:0 0 10px rgba(16,185,129,0.3);">
            + ${isSi ? 'රෙෆ් රීලෝඩ් ගැනීම (කැෂ්/ණය)' : 'Buy Rep Reload (Cash/Credit)'}
          </button>
        </div>
      `;
      subFilterBarHtml = this._repPartialReviewHtml(shopId) + subFilterBarHtml; // v77

      if (list.length === 0) {
        container.innerHTML = `
          ${subFilterBarHtml}
          <div class="empty-state" style="padding:30px;">
            <div class="empty-icon">🤝</div>
            <div class="empty-text">${isSi ? 'තෝරාගත් වර්ගය යටතේ රෙෆ් රීලෝඩ් වාර්තා නැත' : 'No rep reload records found'}</div>
            <div class="empty-sub">${isSi ? 'අලුත් රෙෆ් මිලදී ගැනීමක් සටහන් කිරීමට "+ Buy Rep Reload" ඔබන්න.' : 'Click "+ Buy Rep Reload" to record a cash purchase or credit taken from reps.'}</div>
          </div>
        `;
        return;
      }

      let html = subFilterBarHtml + `
        <table class="ledger-table">
          <thead>
            <tr>
              <th>${isSi ? 'ගත් දිනය' : 'Date Taken'}</th>
              <th>${isSi ? 'නෙට්වර්ක්' : 'Network'}</th>
              <th>${isSi ? 'රෙෆ් නම / දුරකථන' : 'Rep Name & Phone'}</th>
              <th style="text-align:center;">${isSi ? 'ක්‍රමය' : 'Type'}</th>
              <th style="text-align:right;">${isSi ? 'මුදල (Rs.)' : 'Amount'}</th>
              <th style="text-align:center;">${isSi ? 'ගෙවූ / ගෙවිය යුතු දිනය' : 'Payment Details'}</th>
              <th style="text-align:center;">${isSi ? 'තත්ත්වය' : 'Status'}</th>
              <th style="text-align:center;">${isSi ? 'ක්‍රියාමාර්ග' : 'Action'}</th>
            </tr>
          </thead>
          <tbody>
      `;

      list.forEach(r => {
        const isCash = r.purchaseType === 'cash' || (r.status === 'settled' && r.paidFrom === 'cash' && !r.dueDate);
        const isSettled = r.status === 'settled';
        let dueBadge = '';

        if (isCash) {
          dueBadge = `<span style="font-size:0.75rem; color:#10b981; font-weight:700;">💵 ${isSi ? 'එවලේම ගෙවන ලදී' : 'Cash on spot'}</span>`;
        } else if (isSettled) {
          dueBadge = `<span style="font-size:0.75rem; color:var(--accent-green); font-weight:700;">✅ Paid: ${r.paidDate || ''} (${r.paidFrom || 'cash'})${r.settledBy ? ' - ' + r.settledBy : ''}</span>`;
        } else if (r.dueDate) {
          if (r.dueDate < today) {
            dueBadge = `<span style="font-size:0.75rem; font-weight:800; color:#ef4444; background:rgba(239,68,68,0.12); padding:2px 6px; border-radius:4px; border:1px solid rgba(239,68,68,0.35);">⚠️ Overdue (${r.dueDate})</span>`;
          } else if (r.dueDate === today) {
            dueBadge = `<span style="font-size:0.75rem; font-weight:800; color:#f59e0b; background:rgba(245,158,11,0.15); padding:2px 6px; border-radius:4px; border:1px solid rgba(245,158,11,0.4);">⏰ Due Today (${r.dueDate})</span>`;
          } else {
            dueBadge = `<span style="font-size:0.75rem; color:var(--text-muted); font-weight:600;">📅 Due: ${r.dueDate}</span>`;
          }
        }

        const netColor = r.network === 'Dialog' ? '#e11d48' : (r.network === 'Mobitel' ? '#059669' : (r.network === 'Airtel' ? '#dc2626' : (r.network === 'Hutch' ? '#ea580c' : 'var(--accent-blue)')));

        let typeBadge = '';
        if (isCash) {
          typeBadge = `<span class="status-badge" style="background:rgba(16,185,129,0.15); color:#10b981; border:1px solid rgba(16,185,129,0.35); font-weight:800; padding:2px 8px; border-radius:12px;">💵 Cash</span>`;
        } else {
          typeBadge = `<span class="status-badge" style="background:rgba(234,88,12,0.15); color:#ea580c; border:1px solid rgba(234,88,12,0.35); font-weight:800; padding:2px 8px; border-radius:12px;">⏳ Credit</span>`;
        }

        let statusBadge = '';
        if (isCash) {
          statusBadge = '<span class="status-badge paid" style="font-weight:800; background:rgba(16,185,129,0.15); color:#10b981; border:1px solid rgba(16,185,129,0.35);">✅ Paid (කැෂ්)</span>';
        } else if (isSettled) {
          statusBadge = '<span class="status-badge paid" style="font-weight:800;">✅ Settled</span>';
        } else {
          statusBadge = '<span class="status-badge pending" style="background:rgba(234,88,12,0.15); color:#ea580c; border:1px solid rgba(234,88,12,0.35); font-weight:800;">⏳ Pending</span>';
        }

        html += `
          <tr>
            <td style="white-space:nowrap; font-size:0.8rem; color:var(--text-muted);">${r.takenDate || ''}</td>
            <td><span class="network-badge" style="background:${netColor}20; color:${netColor}; border:1px solid ${netColor}50; font-weight:800;">${r.network}</span></td>
            <td>
              <div style="font-weight:700;">🤝 ${r.repName}</div>
              ${r.repPhone ? `<div style="font-size:0.75rem; color:var(--text-muted);"><a href="tel:${r.repPhone}" style="color:var(--text-secondary); text-decoration:none;">📞 ${r.repPhone}</a></div>` : ''}
              ${r.notes ? `<div style="font-size:0.75rem; color:var(--text-secondary); font-style:italic;">📝 ${r.notes}</div>` : ''}
            </td>
            <td style="text-align:center;">${typeBadge}</td>
            <td style="text-align:right; font-weight:900; color:var(--accent-gold); font-size:1.05rem;">${DB.formatCurrency(r.amount)}</td>
            <td style="text-align:center;">${dueBadge}</td>
            <td style="text-align:center;">${statusBadge}</td>
            <td style="text-align:center; white-space:nowrap;">
              ${(!isSettled && !isCash) ? `
                <button class="btn btn-xs btn-success" onclick="App.showSettleRepCreditModal('${r.id}')" style="font-size:0.75rem; font-weight:700; padding:4px 8px; background:#16a34a; border:none; margin-right:4px;">
                  💰 Settle
                </button>
              ` : ''}
              <button class="btn btn-danger btn-sm" onclick="App.promptDeleteRepCredit('${r.id}')" style="padding:4px 8px; font-size:0.75rem;">🗑️</button>
            </td>
          </tr>
        `;
      });

      html += `</tbody></table>`;
      container.innerHTML = html;
    } else if (this.currentLedgerTab === 'branch_bills') {
      container.innerHTML = this._branchBillsHtml(shopId);
    }
  },

  // ================= v77: Dialog Lesi Pay bills paid by the main hub for a branch =================
  _bbShopName(id) {
    const s = DB.getShop(id);
    return s ? s.name : (id || '-');
  },

  showAddBranchBillModal(presetBranchId = null) {
    const isSi = I18N.currentLang === 'si';
    const main = DB.getMainShop();
    if (!main) { this.showToast(isSi ? 'ප්‍රධාන සාප්පුව (Main) හොයාගන්න බෑ' : 'Main shop not found', 'error'); return; }
    const branches = DB.getShops().filter(s => s.id !== main.id);
    if (!branches.length) { this.showToast(isSi ? 'Branch කිසිවක් නැත' : 'No branches found', 'error'); return; }
    const locked = this.isBranchCashier() ? this.lockedBranchId : null;
    const pre = locked || presetBranchId || (DB.getActiveShopId() !== main.id ? DB.getActiveShopId() : '') || branches[0].id;
    const branchField = locked
      ? `<div style="padding:10px 14px; background:rgba(2,132,199,0.1); border:1px solid rgba(2,132,199,0.3); border-radius:var(--radius-sm); font-weight:700; color:var(--accent-blue);">🏪 ${this._bbShopName(locked)} <span style="font-size:0.75rem; color:var(--accent-gold);">🔒</span></div>
         <input type="hidden" id="bbBranch" value="${locked}">`
      : `<select id="bbBranch" class="form-select">${branches.map(b => `<option value="${b.id}" ${b.id === pre ? 'selected' : ''}>🏪 ${b.name}</option>`).join('')}</select>`;
    this.showModal(
      isSi ? '🧾 Lesi Pay Bill (Branch එකට)' : '🧾 Lesi Pay Bill for a Branch',
      `
      <div style="background:rgba(2,132,199,0.08); border:1px solid rgba(2,132,199,0.3); border-radius:var(--radius-sm); padding:9px 12px; margin-bottom:12px; font-size:0.8rem; line-height:1.5;">
        ${isSi
          ? `Bill එක <b>${main.name}</b> එකේ Lesi Pay එකෙන් ගෙවනවා. Customer දෙන cash එක branch එකේ ලාච්චුවේ තියෙනවා. ඒක <b>Main එකේ මුදල්</b>. Main එකට ලැබෙනකම් දෙපැත්තේම ලාභ/පාඩුවක් පෙන්වන්නේ නෑ.`
          : `The bill is paid from <b>${main.name}</b>'s Lesi Pay. The customer's cash stays in the branch drawer but belongs to Main. Until it reaches Main, neither side shows a profit or loss.`}
      </div>
      <div class="form-group" style="margin-bottom:10px;"><label class="form-label">${isSi ? 'Branch එක *' : 'Branch *'}</label>${branchField}</div>
      <div class="form-group" style="margin-bottom:10px;"><label class="form-label">${isSi ? 'Bill මුදල (Rs.) *' : 'Bill amount (Rs.) *'}</label>
        <input type="number" id="bbAmount" class="form-input" min="0" step="0.01" placeholder="0.00" style="font-size:1.2rem; font-weight:800;"></div>
      <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px;">
        <div class="form-group" style="margin-bottom:10px;"><label class="form-label">${isSi ? 'Bill වර්ගය' : 'Bill type'}</label>
          <input type="text" id="bbType" class="form-input" list="bbTypeList" placeholder="CEB / Water / Dialog">
          <datalist id="bbTypeList"><option value="CEB"><option value="Water"><option value="Dialog"><option value="Mobitel"><option value="Airtel"><option value="Hutch"><option value="SLT"><option value="Insurance"><option value="Leasing"></datalist></div>
        <div class="form-group" style="margin-bottom:10px;"><label class="form-label">${isSi ? 'Account / අංකය' : 'Account / number'}</label>
          <input type="text" id="bbAccount" class="form-input" placeholder="${isSi ? 'උදා: 0771234567' : 'e.g. 0771234567'}"></div>
      </div>
      <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px;">
        <div class="form-group" style="margin-bottom:10px;"><label class="form-label">${isSi ? 'Customer' : 'Customer'}</label>
          <input type="text" id="bbCustomer" class="form-input"></div>
        <div class="form-group" style="margin-bottom:10px;"><label class="form-label">${isSi ? 'ඇතුළත් කළේ' : 'Entered by'}</label>
          <input type="text" id="bbBy" class="form-input" value="${this.currentBranchCashierName || ''}"></div>
      </div>
      <div class="form-group" style="margin-bottom:0;"><label class="form-label">${isSi ? 'සටහන' : 'Note'}</label>
        <input type="text" id="bbNote" class="form-input" placeholder="${isSi ? 'Ref / Receipt අංකය' : 'Ref / receipt no'}"></div>
      `,
      [
        { text: isSi ? 'අවලංගුයි' : 'Cancel', class: 'btn-ghost', onClick: () => this.closeModal() },
        { text: isSi ? '💾 Bill එක සුරකින්න' : '💾 Save Bill', class: 'btn-primary', onClick: () => {
          const amount = parseFloat(document.getElementById('bbAmount')?.value) || 0;
          const branchShopId = document.getElementById('bbBranch')?.value;
          if (amount <= 0) { this.showToast(isSi ? 'නිවැරදි මුදලක් දාන්න' : 'Enter a valid amount', 'error'); return; }
          const item = DB.addBranchBill({
            branchShopId, amount,
            billType: document.getElementById('bbType')?.value || '',
            account: document.getElementById('bbAccount')?.value || '',
            customerName: document.getElementById('bbCustomer')?.value || '',
            enteredBy: document.getElementById('bbBy')?.value || '',
            note: document.getElementById('bbNote')?.value || ''
          });
          if (!item) { this.showToast(isSi ? 'සුරැකීමට නොහැකි විය' : 'Could not save', 'error'); return; }
          this.closeModal();
          this.showToast(isSi ? `✅ Lesi Pay bill ${DB.formatCurrency(amount)} (${this._bbShopName(branchShopId)}) සුරැකිණි` : `✅ Lesi Pay bill ${DB.formatCurrency(amount)} saved`, 'success');
          this._refreshAfterBranchBill();
        } }
      ]
    );
  },

  _refreshAfterBranchBill() {
    if (this.currentPage === 'credits') { this.currentLedgerTab = this.currentLedgerTab || 'branch_bills'; this.renderCreditsPage ? this.renderCreditsPage() : this.renderCreditsTable(); }
    else if (this.currentPage === 'dashboard') this.renderDashboard();
    else if (this.currentPage === 'update' && this.renderUpdateForm) this.renderUpdateForm();
    this.renderBranchBillsBanner();
  },

  // Money for a branch's pending bills reached Main
  showReceiveBranchBillsModal(branchShopId) {
    const isSi = I18N.currentLang === 'si';
    const pending = DB.getBranchBills(null).filter(b => b.branchShopId === branchShopId && b.status !== 'received');
    if (!pending.length) { this.showToast(isSi ? 'ලැබෙන්න ඇති bills නැත' : 'Nothing pending', 'info'); return; }
    const main = DB.getMainShop();
    const rows = pending.map(b => `
      <label style="display:flex; align-items:center; gap:8px; padding:7px 4px; border-bottom:1px dashed var(--border-glass); font-size:0.85rem;">
        <input type="checkbox" class="bb-recv-chk" value="${b.id}" data-amt="${parseFloat(b.amount) || 0}" checked style="width:16px; height:16px;">
        <span style="flex:1;">${b.date || ''} · ${b.billType || 'Bill'} ${b.account ? '· ' + b.account : ''}${b.customerName ? ' · ' + b.customerName : ''}</span>
        <b>${DB.formatCurrency(b.amount)}</b>
      </label>`).join('');
    this.showModal(
      isSi ? `💵 ${this._bbShopName(branchShopId)} → ${main ? main.name : 'Main'} මුදල් ලැබුණා` : `💵 Money received from ${this._bbShopName(branchShopId)}`,
      `
      <div style="max-height:260px; overflow:auto; margin-bottom:10px;">${rows}</div>
      <div style="display:flex; justify-content:space-between; font-weight:800; margin-bottom:12px;"><span>${isSi ? 'ලැබුණු මුළු මුදල' : 'Total received'}</span><span id="bbRecvTotal">${DB.formatCurrency(pending.reduce((s, b) => s + (parseFloat(b.amount) || 0), 0))}</span></div>
      <div class="form-group" style="margin-bottom:10px;"><label class="form-label">${isSi ? 'මුදල් ආවේ කොහොමද?' : 'How did the money arrive?'}</label>
        <select id="bbRecvTo" class="form-select">
          <option value="cash">💵 ${isSi ? 'Cash අතට (Main ලාච්චුවට)' : 'Cash in hand (Main drawer)'}</option>
          <option value="bank">🏦 ${isSi ? 'CDM / Bank එකට (Main account)' : 'CDM / bank deposit (Main account)'}</option>
        </select></div>
      <div class="form-group" style="margin-bottom:0;"><label class="form-label">${isSi ? 'සටහන' : 'Note'}</label><input type="text" id="bbRecvNote" class="form-input"></div>
      <div style="font-size:0.76rem; color:var(--text-muted); margin-top:8px;">${isSi ? 'මේ මුදල ඊළඟ reload update එකේ ගණන් කරන විට Main එකේ ලාභයක් ලෙසත් branch එකේ පාඩුවක් ලෙසත් පෙන්වන්නේ නෑ.' : 'At the next reload update this shows as neither profit at Main nor loss at the branch.'}</div>
      `,
      [
        { text: isSi ? 'අවලංගුයි' : 'Cancel', class: 'btn-ghost', onClick: () => this.closeModal() },
        { text: isSi ? '✅ ලැබුණා' : '✅ Mark received', class: 'btn-success', onClick: () => {
          const ids = Array.from(document.querySelectorAll('.bb-recv-chk')).filter(c => c.checked).map(c => c.value);
          if (!ids.length) { this.showToast(isSi ? 'Bill එකක් තෝරන්න' : 'Select at least one bill', 'error'); return; }
          const n = DB.receiveBranchBills(ids, { receivedTo: document.getElementById('bbRecvTo')?.value || 'cash', note: document.getElementById('bbRecvNote')?.value || '' });
          this.closeModal();
          this.showToast(isSi ? `✅ Bills ${n}ක මුදල් ලැබුණා` : `✅ ${n} bill(s) received`, 'success');
          this._refreshAfterBranchBill();
        } }
      ]
    );
    setTimeout(() => {
      const upd = () => {
        const t = Array.from(document.querySelectorAll('.bb-recv-chk')).filter(c => c.checked).reduce((s, c) => s + (parseFloat(c.dataset.amt) || 0), 0);
        const el = document.getElementById('bbRecvTotal'); if (el) el.textContent = DB.formatCurrency(t);
      };
      document.querySelectorAll('.bb-recv-chk').forEach(c => c.addEventListener('change', upd));
    }, 50);
  },

  confirmDeleteBranchBill(id) {
    const isSi = I18N.currentLang === 'si';
    const b = DB.getBranchBills(null).find(x => x.id === id);
    if (!b) return;
    this.showModal(isSi ? '🗑️ Bill එක මකන්නද?' : '🗑️ Delete this bill?',
      `<p style="font-size:0.9rem;">${b.date} · ${this._bbShopName(b.branchShopId)} · ${b.billType || 'Bill'} · <b>${DB.formatCurrency(b.amount)}</b></p>
       <p style="font-size:0.8rem; color:var(--text-muted);">${isSi ? 'වැරදියට දැම්ම bill එකක් නම් විතරක් මකන්න.' : 'Only delete a bill that was entered by mistake.'}</p>`,
      [
        { text: isSi ? 'නැහැ' : 'No', class: 'btn-ghost', onClick: () => this.closeModal() },
        { text: isSi ? '🗑️ මකන්න' : '🗑️ Delete', class: 'btn-danger', onClick: () => { DB.deleteBranchBill(id); this.closeModal(); this._refreshAfterBranchBill(); } }
      ]);
  },

  _branchBillsHtml(shopId) {
    const isSi = I18N.currentLang === 'si';
    const main = DB.getMainShop();
    const term = (this.ledgerSearchTerm || '').toLowerCase();
    let all = DB.getBranchBills(null);
    if (this.isBranchCashier()) all = all.filter(b => b.branchShopId === this.lockedBranchId);
    else if (shopId && shopId !== 'all' && main && shopId !== main.id) all = all.filter(b => b.branchShopId === shopId);
    const pending = all.filter(b => b.status !== 'received');
    const byBranch = {};
    pending.forEach(b => {
      const k = b.branchShopId;
      if (!byBranch[k]) byBranch[k] = { amount: 0, count: 0 };
      byBranch[k].amount += parseFloat(b.amount) || 0; byBranch[k].count++;
    });
    const isHubView = !this.isBranchCashier();
    const cards = Object.keys(byBranch).length ? Object.keys(byBranch).map(k => `
      <div style="flex:1; min-width:220px; padding:12px 14px; border:1px solid rgba(2,132,199,0.35); background:rgba(2,132,199,0.07); border-radius:var(--radius-sm);">
        <div style="font-size:0.78rem; color:var(--text-secondary); font-weight:700;">🏪 ${this._bbShopName(k)} · ${byBranch[k].count} ${isSi ? 'bills' : 'bills'}</div>
        <div style="font-size:1.35rem; font-weight:900; color:var(--accent-blue); margin:4px 0;">${DB.formatCurrency(byBranch[k].amount)}</div>
        <div style="font-size:0.75rem; color:var(--text-muted); margin-bottom:8px;">${isHubView ? (isSi ? `${main ? main.name : 'Main'} එකට ලැබෙන්න ඕන` : `To receive at ${main ? main.name : 'Main'}`) : (isSi ? 'Main එකට දෙන්න ඕන (ලාච්චුවේ තියෙන Main මුදල්)' : 'To hand over to Main (Main money in your drawer)')}</div>
        ${isHubView ? `<button type="button" class="btn btn-xs btn-success" onclick="App.showReceiveBranchBillsModal('${k}')" style="font-weight:800;">💵 ${isSi ? 'මුදල් ලැබුණා' : 'Money received'}</button>` : ''}
      </div>`).join('')
      : `<div style="padding:12px; color:var(--accent-green); font-weight:700;">✅ ${isSi ? 'ලැබෙන්න ඇති Lesi Pay මුදල් නැත' : 'No Lesi Pay money pending'}</div>`;
    let list = all;
    if (term) list = list.filter(b => [b.billType, b.account, b.customerName, b.note, this._bbShopName(b.branchShopId)].some(x => (x || '').toLowerCase().includes(term)));
    const canDelete = !this.isBranchCashier();
    const rows = list.slice(0, 300).map(b => `
      <tr>
        <td>${b.date || ''}<div style="font-size:0.7rem; color:var(--text-muted);">${b.timestamp ? new Date(b.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}</div></td>
        <td>🏪 ${this._bbShopName(b.branchShopId)}</td>
        <td>${b.billType || '-'}${b.account ? `<div style="font-size:0.72rem; color:var(--text-muted);">${b.account}</div>` : ''}</td>
        <td>${b.customerName || '-'}</td>
        <td style="text-align:right; font-weight:800;">${DB.formatCurrency(b.amount)}</td>
        <td>${b.status === 'received'
          ? `<span class="tally-badge balanced" style="font-size:0.72rem;">✅ ${isSi ? 'ලැබුණා' : 'Received'} ${b.receivedDate || ''} ${b.receivedTo === 'bank' ? '🏦' : '💵'}</span>`
          : `<span class="tally-badge shortage" style="font-size:0.72rem;">⏳ ${isSi ? 'ලැබෙන්න ඕන' : 'Pending'}</span>`}</td>
        <td>${canDelete ? `<button type="button" class="btn btn-xs btn-ghost" onclick="App.confirmDeleteBranchBill('${b.id}')" title="Delete">🗑️</button>` : ''}</td>
      </tr>`).join('');
    return `
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:12px;">
        <div style="font-weight:800;">🧾 ${isSi ? 'Lesi Pay Bills (Branch වලට Main එකෙන් ගෙවූ)' : 'Lesi Pay Bills (paid by Main for branches)'}</div>
        <button type="button" class="btn btn-xs btn-primary" onclick="App.showAddBranchBillModal()" style="font-weight:800;">+ ${isSi ? 'Lesi Pay Bill' : 'Lesi Pay Bill'}</button>
      </div>
      <div style="display:flex; gap:10px; flex-wrap:wrap; margin-bottom:14px;">${cards}</div>
      ${list.length ? `<table class="ledger-table" style="min-width:640px;"><thead><tr>
        <th>${isSi ? 'දිනය' : 'Date'}</th><th>Branch</th><th>${isSi ? 'Bill' : 'Bill'}</th><th>Customer</th><th style="text-align:right;">${isSi ? 'මුදල' : 'Amount'}</th><th>${isSi ? 'තත්ත්වය' : 'Status'}</th><th></th>
      </tr></thead><tbody>${rows}</tbody></table>` : `<div class="empty-state" style="padding:24px;"><div class="empty-icon">🧾</div><div class="empty-text">${isSi ? 'Lesi Pay bills නැත' : 'No Lesi Pay bills yet'}</div></div>`}
    `;
  },

  // Dashboard: Main sees what each branch still has to send; a branch sees what it holds for Main
  renderBranchBillsBanner() {
    const el = document.getElementById('dashBranchBillsBanner');
    if (!el || !DB.getBranchBills) return;
    const isSi = I18N.currentLang === 'si';
    const main = DB.getMainShop();
    const pending = DB.getBranchBills(null).filter(b => b.status !== 'received');
    let mine = pending;
    if (this.isBranchCashier()) mine = pending.filter(b => b.branchShopId === this.lockedBranchId);
    if (!mine.length) { el.style.display = 'none'; el.innerHTML = ''; return; }
    const byBranch = {};
    mine.forEach(b => { byBranch[b.branchShopId] = (byBranch[b.branchShopId] || 0) + (parseFloat(b.amount) || 0); });
    const total = mine.reduce((s, b) => s + (parseFloat(b.amount) || 0), 0);
    const title = this.isBranchCashier()
      ? (isSi ? `🧾 Main එකට දෙන්න ඕන Lesi Pay මුදල්: ${DB.formatCurrency(total)}` : `🧾 Lesi Pay money to hand over to Main: ${DB.formatCurrency(total)}`)
      : (isSi ? `🧾 Branch වලින් ලැබෙන්න ඕන Lesi Pay මුදල්: ${DB.formatCurrency(total)}` : `🧾 Lesi Pay money to receive from branches: ${DB.formatCurrency(total)}`);
    const sub = this.isBranchCashier()
      ? (isSi ? 'මේ මුදල ලාච්චුවේ තිබුණත් ඒක Main එකේ. ලාභයක් නෙවෙයි.' : 'This cash is in your drawer but belongs to Main. It is not profit.')
      : (isSi ? `${main ? main.name : 'Main'} එකේ Lesi Pay එකෙන් ගෙවපු bills වල මුදල්` : `Bills paid from ${main ? main.name : 'Main'}'s Lesi Pay`);
    el.style.display = 'block';
    el.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
        <div><div style="font-weight:800; font-size:1rem;">${title}</div><div style="font-size:0.8rem; color:var(--text-secondary); margin-top:2px;">${sub}</div></div>
        <button type="button" class="btn btn-sm btn-ghost" onclick="App.navigateTo('credits'); setTimeout(()=>App.switchLedgerTab('branch_bills'),150);" style="border:1px solid rgba(2,132,199,0.4); font-weight:700;">${isSi ? 'බලන්න →' : 'Open →'}</button>
      </div>
      <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:10px;">
        ${Object.keys(byBranch).map(k => `<span style="padding:6px 10px; border-radius:999px; background:rgba(2,132,199,0.1); border:1px solid rgba(2,132,199,0.3); font-size:0.82rem; font-weight:700;">🏪 ${this._bbShopName(k)}: ${DB.formatCurrency(byBranch[k])}</span>`).join('')}
      </div>`;
  },

  // ================= v77: Rep credits that were part-paid before v77 =================
  _repPartialReviewHtml(shopId) {
    if (!DB.getPartialRepCredits) return '';
    const list = DB.getPartialRepCredits(shopId);
    if (!list.length) return '';
    const isSi = I18N.currentLang === 'si';
    return `
      <div style="margin-bottom:12px; padding:12px 14px; border:1px solid rgba(245,158,11,0.45); background:rgba(245,158,11,0.08); border-radius:var(--radius-sm);">
        <div style="font-weight:800; margin-bottom:4px;">⚠️ ${isSi ? `කොටසක් විතරක් ගෙවලා "settled" වුණු Rep records ${list.length}ක්` : `${list.length} Rep record(s) marked settled after a part payment`}</div>
        <div style="font-size:0.8rem; color:var(--text-secondary); margin-bottom:8px;">${isSi ? 'ඉතිරිය තවම Rep ට ගෙවන්න තියෙනවා නම් "ඉතිරිය Pending කරන්න" ඔබන්න. ඉතිරියත් ගෙවලා ඉවර නම් "ඉතිරියත් ගෙව්වා" ඔබන්න. කිසිම record එකක් මකන්නේ නෑ.' : 'If the rest is still owed, press "Make balance pending". If it was paid too, press "Rest was paid". Nothing is deleted.'}</div>
        ${list.map(r => {
          const rest = (parseFloat(r.amount) || 0) - (parseFloat(r.paidAmount) || 0);
          return `<div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px; padding:6px 0; border-top:1px dashed rgba(245,158,11,0.3); font-size:0.84rem;">
            <span>${r.takenDate || ''} · ${r.repName || 'Rep'} (${r.network || ''}) · ${DB.formatCurrency(r.amount)} → ${isSi ? 'ගෙව්වේ' : 'paid'} ${DB.formatCurrency(r.paidAmount)} · <b>${isSi ? 'ඉතිරිය' : 'rest'} ${DB.formatCurrency(rest)}</b></span>
            <span style="display:flex; gap:6px;">
              <button type="button" class="btn btn-xs btn-warning" onclick="App.restoreRepBalanceUI('${r.id}')" style="font-weight:700;">${isSi ? 'ඉතිරිය Pending කරන්න' : 'Make balance pending'}</button>
              <button type="button" class="btn btn-xs btn-ghost" onclick="App.markRepPartialOkUI('${r.id}')" style="border:1px solid var(--border-glass);">${isSi ? 'ඉතිරියත් ගෙව්වා' : 'Rest was paid'}</button>
            </span></div>`;
        }).join('')}
      </div>`;
  },

  restoreRepBalanceUI(id) {
    const rem = DB.restoreRepCreditBalance(id);
    const isSi = I18N.currentLang === 'si';
    if (rem) this.showToast(isSi ? `✅ ඉතිරිය ${DB.formatCurrency(rem.amount)} pending ලෙස යළි දැම්මා` : `✅ Balance ${DB.formatCurrency(rem.amount)} is pending again`, 'success');
    this.updateTopBarBadges && this.updateTopBarBadges();
    this.renderCreditsTable();
  },

  markRepPartialOkUI(id) {
    DB.markRepPartialReviewed(id);
    this.renderCreditsTable();
  },

  setRepCreditSubFilter(filter) {
    this.repCreditSubFilter = filter;
    this.renderCreditsTable();
  },


  switchLedgerTab(tab) {
    this.currentLedgerTab = tab;
    document.querySelectorAll('.ledger-tab-btn').forEach(btn => {
      const bTab = btn.getAttribute('data-tab');
      btn.classList.toggle('active', bTab === tab);
      btn.classList.toggle('btn-primary', bTab === tab);
      btn.classList.toggle('btn-ghost', bTab !== tab);
    });
    this.renderCreditsTable();
  },

  showAddRepCreditModal(initialType = 'cash') {
    const shops = DB.getShops();
    const isSi = I18N.currentLang === 'si';
    if (shops.length === 0) {
      this.showToast('Please create a shop first', 'error');
      return;
    }
    const activeShopId = this.isBranchCashier() ? this.lockedBranchId : (DB.getActiveShopId() || shops[0].id);
    const today = DB.getTodayDate();
    const savedReps = DB.getSavedReps ? DB.getSavedReps() : [];

    // Default 3 days later
    const d3 = new Date(today);
    d3.setDate(d3.getDate() + 3);
    const d3Str = `${d3.getFullYear()}-${String(d3.getMonth() + 1).padStart(2, '0')}-${String(d3.getDate()).padStart(2, '0')}`;

    let shopSelectHtml = '';
    if (this.isBranchCashier()) {
      const branchShop = DB.getShop(this.lockedBranchId);
      shopSelectHtml = `
      <div class="form-group" style="margin-bottom:12px;">
        <label class="form-label">${isSi ? 'ශාඛාව (Branch)' : 'Branch'}</label>
        <div style="padding:10px 14px; background:rgba(2,132,199,0.1); border:1px solid rgba(2,132,199,0.3); border-radius:var(--radius-sm); font-weight:700; color:var(--accent-blue); display:flex; align-items:center; gap:8px;">
          <span>🏪</span> <span>${branchShop ? branchShop.name : 'Branch'}</span> <span style="font-size:0.75rem; color:var(--accent-gold); margin-left:auto;">🔒 Cashier</span>
        </div>
        <input type="hidden" id="repCreditShop" value="${this.lockedBranchId}">
      </div>
      `;
    } else if (shops.length > 1) {
      shopSelectHtml = `
      <div class="form-group" style="margin-bottom:12px;">
        <label class="form-label">${isSi ? 'සාප්පුව (Shop / Branch) *' : 'Shop / Branch *'}</label>
        <select id="repCreditShop" class="form-select">
          ${shops.map(s => {
            const isMain = DB.isMainShop(s.id);
            return `<option value="${s.id}" ${s.id === activeShopId ? 'selected' : ''}>${isMain ? '👑' : '🏪'} ${s.name} ${isMain ? '[Super Admin]' : ''}</option>`;
          }).join('')}
        </select>
      </div>
      `;
    } else {
      shopSelectHtml = `<input type="hidden" id="repCreditShop" value="${activeShopId}">`;
    }

    const bodyHtml = `
      <form id="addRepCreditForm" style="display:flex; flex-direction:column; gap:12px;">
        ${shopSelectHtml}

        <!-- 1. Payment Type Selector: Cash vs Credit -->
        <div class="form-group" style="margin-bottom:4px;">
          <label class="form-label" style="font-weight:700;">${isSi ? 'ගෙවීම් ආකාරය (Payment Type) *' : 'Payment Type *'}</label>
          <div style="display:grid; grid-template-columns: 1fr 1fr; gap:10px;">
            <label id="repPayTypeCashLabel" style="display:flex; flex-direction:column; align-items:center; justify-content:center; gap:4px; padding:12px; border-radius:8px; border:2px solid #10b981; cursor:pointer; background:rgba(16,185,129,0.15); font-weight:800; font-size:0.95rem; color:#10b981; transition:var(--transition); box-shadow:0 0 12px rgba(16,185,129,0.25);">
              <input type="radio" name="repPurchaseType" value="cash" checked style="display:none;" onchange="App.onToggleRepPurchaseType('cash')">
              <span style="font-size:1.35rem;">💵</span>
              <span>${isSi ? 'කැෂ් ගෙවීම (Cash)' : 'Cash Payment'}</span>
              <span style="font-size:0.72rem; opacity:0.85; font-weight:500;">${isSi ? 'එවලේම මුදල් ගෙවන ලදී' : 'Paid on the spot'}</span>
            </label>
            <label id="repPayTypeCreditLabel" style="display:flex; flex-direction:column; align-items:center; justify-content:center; gap:4px; padding:12px; border-radius:8px; border:1px solid rgba(234,88,12,0.4); cursor:pointer; background:rgba(234,88,12,0.06); font-weight:800; font-size:0.95rem; color:#ea580c; opacity:0.65; transition:var(--transition);">
              <input type="radio" name="repPurchaseType" value="credit" style="display:none;" onchange="App.onToggleRepPurchaseType('credit')">
              <span style="font-size:1.35rem;">⏳</span>
              <span>${isSi ? 'ණයට / ක්‍රෙඩිට් (Credit)' : 'Credit (Pay Later)'}</span>
              <span style="font-size:0.72rem; opacity:0.85; font-weight:500;">${isSi ? 'පසුව දිනකින් ගෙවීමට' : 'Pay after due date'}</span>
            </label>
          </div>
        </div>

        <!-- 2. Rep Selection Dropdown & Inputs -->
        <div class="form-group" style="margin-bottom:0;">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
            <label class="form-label" style="font-weight:700; margin-bottom:0;">${isSi ? 'රෙෆ් තෝරන්න (Select Saved Rep)' : 'Select Saved Rep'}</label>
            <span style="font-size:0.72rem; color:var(--accent-cyan); font-weight:600;">⚡ ${isSi ? 'නැවත ටයිප් කිරීම අවශ්‍ය නැත' : 'Auto-fill name & phone'}</span>
          </div>
          <select id="repSelectSaved" class="form-select" onchange="App.onSelectSavedRep(this.value)" style="border-color:var(--border-glass-hover);">
            <option value="">➕ ${isSi ? 'අලුත් රෙෆ් කෙනෙක් ඇතුළත් කරන්න (+ Enter New Rep)' : '+ Enter New Rep'}</option>
            ${savedReps.map((r, idx) => `
              <option value="${idx}">👤 ${r.name} - 📞 ${r.phone || (isSi ? 'අංකයක් නැත' : 'No phone')} (${r.network})</option>
            `).join('')}
          </select>
        </div>

        <div style="display:grid; grid-template-columns: 1fr 1fr; gap:10px;">
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">${isSi ? 'රෙෆ්ගේ නම (Rep Name) *' : 'Rep Name *'}</label>
            <input type="text" class="form-input" id="repCreditRepName" placeholder="${isSi ? 'උදා: Safan (Dialog Rep)' : 'e.g. Safan'}" required>
          </div>
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">${isSi ? 'දුරකථන අංකය (Phone)' : 'Rep Phone'}</label>
            <input type="tel" class="form-input" id="repCreditRepPhone" placeholder="0771234567">
          </div>
        </div>

        <!-- 3. Network Selection -->
        <div class="form-group" style="margin-bottom:0;">
          <label class="form-label" style="font-weight:700;">${isSi ? 'නෙට්වර්ක් එක (Network) *' : 'Network *'}</label>
          <div style="display:grid; grid-template-columns: repeat(4, 1fr); gap:8px;">
            <label style="display:flex; align-items:center; justify-content:center; gap:4px; padding:8px 4px; border-radius:6px; border:1px solid #e11d48; cursor:pointer; background:rgba(225,29,72,0.1); font-weight:800; font-size:0.85rem; color:#e11d48;">
              <input type="radio" name="repNetwork" value="Dialog" checked style="display:none;" onchange="this.parentElement.parentElement.querySelectorAll('label').forEach(l => l.style.opacity = '0.5'); this.parentElement.style.opacity = '1';">
              Dialog
            </label>
            <label style="display:flex; align-items:center; justify-content:center; gap:4px; padding:8px 4px; border-radius:6px; border:1px solid #059669; cursor:pointer; background:rgba(5,150,105,0.1); font-weight:800; font-size:0.85rem; color:#059669; opacity:0.5;">
              <input type="radio" name="repNetwork" value="Mobitel" style="display:none;" onchange="this.parentElement.parentElement.querySelectorAll('label').forEach(l => l.style.opacity = '0.5'); this.parentElement.style.opacity = '1';">
              Mobitel
            </label>
            <label style="display:flex; align-items:center; justify-content:center; gap:4px; padding:8px 4px; border-radius:6px; border:1px solid #dc2626; cursor:pointer; background:rgba(220,38,38,0.1); font-weight:800; font-size:0.85rem; color:#dc2626; opacity:0.5;">
              <input type="radio" name="repNetwork" value="Airtel" style="display:none;" onchange="this.parentElement.parentElement.querySelectorAll('label').forEach(l => l.style.opacity = '0.5'); this.parentElement.style.opacity = '1';">
              Airtel
            </label>
            <label style="display:flex; align-items:center; justify-content:center; gap:4px; padding:8px 4px; border-radius:6px; border:1px solid #ea580c; cursor:pointer; background:rgba(234,88,12,0.1); font-weight:800; font-size:0.85rem; color:#ea580c; opacity:0.5;">
              <input type="radio" name="repNetwork" value="Hutch" style="display:none;" onchange="this.parentElement.parentElement.querySelectorAll('label').forEach(l => l.style.opacity = '0.5'); this.parentElement.style.opacity = '1';">
              Hutch
            </label>
          </div>
        </div>

        <!-- 4. Reload Amount Input -->
        <div class="form-group" style="margin-bottom:0;">
          <label class="form-label" style="font-weight:800; color:var(--accent-gold);">${isSi ? 'ගන්නා රීලෝඩ් තොග මුදල (Amount Rs.) *' : 'Reload Amount (Rs.) *'}</label>
          <input type="number" step="0.01" min="1" class="form-input" id="repCreditAmount" placeholder="25000.00" style="font-size:1.3rem; font-weight:900; color:var(--accent-gold);" required>
        </div>

        <!-- 5. Taken Date & Dynamic Due Date / Cash Info -->
        <div style="display:grid; grid-template-columns: 1fr 1fr; gap:10px;">
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">${isSi ? 'ගත් දිනය (Taken Date)' : 'Date Taken'}</label>
            <input type="date" class="form-input" id="repCreditTakenDate" value="${today}">
          </div>
          <div class="form-group" id="repDueDateWrapper" style="margin-bottom:0; display:none;">
            <label class="form-label" style="font-weight:700; color:#ea580c;">${isSi ? 'ගෙවිය යුතු දිනය (Due Date) *' : 'Payment Due Date *'}</label>
            <input type="date" class="form-input" id="repCreditDueDate" value="${d3Str}">
          </div>
        </div>

        <!-- Quick Presets for Credit (Only visible when credit is active) -->
        <div id="repQuickPresetsRow" style="display:none; gap:6px; align-items:center;">
          <span style="font-size:0.75rem; color:var(--text-muted); font-weight:700;">Quick Presets:</span>
          <button type="button" class="btn btn-xs btn-ghost" onclick="App.setRepDueDateDays(3)" style="border:1px solid var(--border-glass); padding:2px 8px; font-size:0.75rem;">+3 Days (දින 3)</button>
          <button type="button" class="btn btn-xs btn-ghost" onclick="App.setRepDueDateDays(7)" style="border:1px solid var(--border-glass); padding:2px 8px; font-size:0.75rem;">+1 Week (සතියක්)</button>
          <button type="button" class="btn btn-xs btn-ghost" onclick="App.setRepDueDateDays(14)" style="border:1px solid var(--border-glass); padding:2px 8px; font-size:0.75rem;">+2 Weeks (සති 2)</button>
        </div>

        <!-- Credit SIM Auto-Add Option (Only visible when credit is active) -->
        <div id="repCreditSimOptionRow" style="display:none; background:rgba(234,88,12,0.08); border:1px solid rgba(234,88,12,0.28); border-radius:var(--radius-sm); padding:10px 12px;">
          <label style="display:flex; align-items:center; gap:8px; cursor:pointer; font-size:0.82rem; color:var(--text-primary);">
            <input type="checkbox" id="repAddToSimBalance" style="accent-color:#ea580c; width:16px; height:16px;">
            <span>${isSi ? '📱 දැනටමත් SIM එකට ලැබුණු බව සක්‍රිය SIM ශේෂයට (+Rs.) ක්ෂණිකව එකතු කරන්න (Optional)' : 'Auto-add this amount to active SIM float immediately'}</span>
          </label>
        </div>

        <!-- Cash Details & Drawer Option (Only visible when cash is active) -->
        <div id="repCashDetailsRow" style="background:rgba(16,185,129,0.08); border:1px solid rgba(16,185,129,0.25); border-radius:var(--radius-sm); padding:10px 12px;">
          <div style="display:flex; align-items:center; gap:8px; color:#10b981; font-weight:700; font-size:0.85rem;">
            <span>💵</span> <span>${isSi ? 'එවලේම මුදල් ගෙවන ලද සෘජු මිලදී ගැනීමකි' : 'Paid in cash immediately on purchase'}</span>
          </div>
          <label style="display:flex; align-items:center; gap:8px; cursor:pointer; font-size:0.82rem; color:var(--text-primary); margin-top:8px;">
            <input type="checkbox" id="repRecordDrawerExpense" checked style="accent-color:#10b981; width:16px; height:16px;">
            <span>${isSi ? 'ලාච්චුවෙන් ගෙවූ මුදල SIM ශේෂයට මාරු කරන්න (ලාච්චුව −, SIM +). ලාභයක් හෝ වියදමක් නොවේ.' : 'Move this amount from the cash drawer to the SIM balance (drawer −, SIM +). Not a profit, not an expense.'}</span>
          </label>
        </div>

        <!-- 6. Notes / Invoice No -->
        <div class="form-group" style="margin-bottom:0;">
          <label class="form-label">${isSi ? 'සටහන් / බිල් අංකය (Notes / Invoice)' : 'Notes / Invoice No'}</label>
          <input type="text" class="form-input" id="repCreditNotes" placeholder="${isSi ? 'උදා: Bill #542 / Dialog Safan' : 'e.g. Invoice #9823'}">
        </div>
      </form>
    `;

    this.showModal(
      isSi ? '🤝 රෙෆ්ගෙන් රීලෝඩ් ගැනීම (Buy Reload from Rep)' : '🤝 Buy Reload from Rep',
      bodyHtml,
      [
        { text: isSi ? 'අවලංගුයි' : 'Cancel', class: 'btn-ghost', onClick: () => this.closeModal() },
        { 
          text: isSi ? '💾 කැෂ් රීලෝඩ් සුරකින්න (Save)' : '💾 Save Cash Reload', 
          class: 'btn-primary', 
          id: 'repModalSaveBtn',
          style: 'background:#10b981; border-color:#10b981; font-weight:800; box-shadow:0 0 12px rgba(16,185,129,0.3);',
          onClick: () => {
            const shopId = document.getElementById('repCreditShop')?.value;
            const purchaseType = document.querySelector('input[name="repPurchaseType"]:checked')?.value || 'cash';
            const network = document.querySelector('input[name="repNetwork"]:checked')?.value || 'Dialog';
            const repName = document.getElementById('repCreditRepName')?.value?.trim();
            const repPhone = document.getElementById('repCreditRepPhone')?.value?.trim();
            const amount = parseFloat(document.getElementById('repCreditAmount')?.value) || 0;
            const takenDate = document.getElementById('repCreditTakenDate')?.value || today;
            const dueDate = document.getElementById('repCreditDueDate')?.value || d3Str;
            const recordDrawerExpense = document.getElementById('repRecordDrawerExpense')?.checked || false;
            const addToSimBalance = document.getElementById('repAddToSimBalance')?.checked || false;
            const notes = document.getElementById('repCreditNotes')?.value?.trim() || '';

            if (!shopId) { this.showToast('Please select a shop', 'error'); return; }
            if (!repName) { this.showToast('Please enter Rep Name', 'error'); return; }
            if (amount <= 0) { this.showToast('Please enter a valid amount', 'error'); return; }

            DB.addRepCredit({
              shopId,
              purchaseType,
              network,
              repName,
              repPhone,
              amount,
              takenDate,
              dueDate: purchaseType === 'credit' ? dueDate : takenDate,
              recordDrawerExpense: purchaseType === 'cash' ? recordDrawerExpense : false,
              addToSimBalance: purchaseType === 'credit' ? addToSimBalance : false,
              notes
            });

            this.closeModal();
            const successMsg = purchaseType === 'cash' ?
              (isSi ? `✅ රෙෆ්ගෙන් කැෂ් රීලෝඩ් මිලදී ගැනීම (${DB.formatCurrency(amount)}) සටහන් විය!` : 'Cash reload purchase saved successfully ✅') :
              (isSi ? `✅ රෙෆ් ණය (${DB.formatCurrency(amount)}) සාර්ථකව සුරැකිණි!` : 'Rep credit saved successfully ✅');

            this.showToast(successMsg, 'success');
            this.updateTopBarBadges();
            if (this.currentPage === 'credits') {
              this.switchLedgerTab('rep_credits');
            } else if (this.currentPage === 'update') {
              this.renderUpdateForm();
            } else {
              this.renderDashboard();
            }
          }
        }
      ]
    );

    if (initialType === 'credit') {
      setTimeout(() => this.onToggleRepPurchaseType('credit'), 50);
    }
  },

  onToggleRepPurchaseType(type) {
    const isSi = I18N.currentLang === 'si';
    const cashLabel = document.getElementById('repPayTypeCashLabel');
    const creditLabel = document.getElementById('repPayTypeCreditLabel');
    const dueWrapper = document.getElementById('repDueDateWrapper');
    const quickPresets = document.getElementById('repQuickPresetsRow');
    const cashDetails = document.getElementById('repCashDetailsRow');
    const simOptionRow = document.getElementById('repCreditSimOptionRow');
    const saveBtn = document.getElementById('repModalSaveBtn');

    if (type === 'cash') {
      if (cashLabel) {
        cashLabel.style.border = '2px solid #10b981';
        cashLabel.style.background = 'rgba(16,185,129,0.15)';
        cashLabel.style.opacity = '1';
        cashLabel.style.boxShadow = '0 0 12px rgba(16,185,129,0.25)';
      }
      if (creditLabel) {
        creditLabel.style.border = '1px solid rgba(234,88,12,0.4)';
        creditLabel.style.background = 'rgba(234,88,12,0.06)';
        creditLabel.style.opacity = '0.65';
        creditLabel.style.boxShadow = 'none';
      }
      if (dueWrapper) dueWrapper.style.display = 'none';
      if (quickPresets) quickPresets.style.display = 'none';
      if (simOptionRow) simOptionRow.style.display = 'none';
      if (cashDetails) cashDetails.style.display = 'block';
      if (saveBtn) {
        saveBtn.textContent = isSi ? '💾 කැෂ් රීලෝඩ් සුරකින්න (Save)' : '💾 Save Cash Reload';
        saveBtn.style.background = '#10b981';
        saveBtn.style.borderColor = '#10b981';
        saveBtn.style.boxShadow = '0 0 12px rgba(16,185,129,0.3)';
      }
    } else {
      if (creditLabel) {
        creditLabel.style.border = '2px solid #ea580c';
        creditLabel.style.background = 'rgba(234,88,12,0.15)';
        creditLabel.style.opacity = '1';
        creditLabel.style.boxShadow = '0 0 12px rgba(234,88,12,0.25)';
      }
      if (cashLabel) {
        cashLabel.style.border = '1px solid rgba(16,185,129,0.4)';
        cashLabel.style.background = 'rgba(16,185,129,0.06)';
        cashLabel.style.opacity = '0.65';
        cashLabel.style.boxShadow = 'none';
      }
      if (dueWrapper) dueWrapper.style.display = 'block';
      if (quickPresets) quickPresets.style.display = 'flex';
      if (simOptionRow) simOptionRow.style.display = 'block';
      if (cashDetails) cashDetails.style.display = 'none';
      if (saveBtn) {
        saveBtn.textContent = isSi ? '💾 රෙෆ් ණය සටහන් කරන්න (Save)' : '💾 Save Rep Credit';
        saveBtn.style.background = '#ea580c';
        saveBtn.style.borderColor = '#ea580c';
        saveBtn.style.boxShadow = '0 0 12px rgba(234,88,12,0.3)';
      }
    }
  },

  onSelectSavedRep(idx) {
    const nameInp = document.getElementById('repCreditRepName');
    const phoneInp = document.getElementById('repCreditRepPhone');
    if (!nameInp) return;

    if (idx === '' || idx === null || idx === undefined) {
      nameInp.value = '';
      if (phoneInp) phoneInp.value = '';
      nameInp.focus();
      return;
    }

    const savedReps = DB.getSavedReps ? DB.getSavedReps() : [];
    const rep = savedReps[parseInt(idx, 10)];
    if (!rep) return;

    nameInp.value = rep.name || '';
    if (phoneInp) phoneInp.value = rep.phone || '';

    // Automatically select the network
    if (rep.network) {
      const radio = document.querySelector(`input[name="repNetwork"][value="${rep.network}"]`);
      if (radio) {
        radio.checked = true;
        radio.parentElement.parentElement.querySelectorAll('label').forEach(l => l.style.opacity = '0.5');
        radio.parentElement.style.opacity = '1';
      }
    }
  },

  setRepDueDateDays(days) {
    const takenInp = document.getElementById('repCreditTakenDate');
    const baseDate = (takenInp && takenInp.value) ? new Date(takenInp.value) : new Date();
    baseDate.setDate(baseDate.getDate() + days);
    const dueInp = document.getElementById('repCreditDueDate');
    if (dueInp) {
      dueInp.value = `${baseDate.getFullYear()}-${String(baseDate.getMonth() + 1).padStart(2, '0')}-${String(baseDate.getDate()).padStart(2, '0')}`;
    }
  },

  showSettleRepCreditModal(creditId) {
    const list = DB.getRepCredits(null, true);
    const item = list.find(r => r.id === creditId);
    if (!item) return;

    const isSi = I18N.currentLang === 'si';
    const today = DB.getTodayDate();

    const bodyHtml = `
      <div style="background:rgba(234,88,12,0.1); border:1px solid rgba(234,88,12,0.3); border-radius:var(--radius-sm); padding:12px; margin-bottom:14px;">
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <div>
            <div style="font-weight:800; font-size:1.1rem; color:#ea580c;">🤝 ${item.repName}</div>
            <div style="font-size:0.8rem; color:var(--text-secondary); margin-top:2px;">Network: <strong>${item.network}</strong> | Taken: ${item.takenDate}</div>
          </div>
          <div style="text-align:right;">
            <div style="font-size:0.75rem; color:var(--text-muted); font-weight:700;">TOTAL OWED</div>
            <div style="font-size:1.35rem; font-weight:900; color:var(--accent-gold);">${DB.formatCurrency(item.amount)}</div>
          </div>
        </div>
      </div>

      <form id="settleRepForm" style="display:flex; flex-direction:column; gap:12px;">
        <div class="form-group" style="margin-bottom:0;">
          <label class="form-label" style="font-weight:700;">${isSi ? 'ගෙවූ මුදල (Paid Amount Rs.) *' : 'Paid Amount (Rs.) *'}</label>
          <input type="number" step="0.01" min="1" class="form-input" id="settleRepPaidAmount" value="${item.amount}" max="${item.amount}" style="font-size:1.25rem; font-weight:800; color:var(--accent-green);" required>
          <div style="font-size:0.74rem; color:var(--text-muted); margin-top:4px;">${isSi ? 'කොටසක් විතරක් ගෙව්වොත් ඉතිරිය "ගෙවීමට ඇති ණය" ලෙස තියෙනවා.' : 'If you pay only part, the rest stays as a pending credit.'}</div>
        </div>

        <div style="display:grid; grid-template-columns: 1fr 1fr; gap:10px;">
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">${isSi ? 'ගෙවූ ක්‍රමය (Paid From)' : 'Paid From'}</label>
            <select class="form-select" id="settleRepPaidFrom" onchange="const grp=document.getElementById('settleRepBankGroup'); if(grp) grp.style.display=(this.value==='bank'?'block':'none');">
              <option value="cash" selected>💵 ${isSi ? 'Cash Drawer වලින් අඩු කරන්න' : 'Deduct from Cash Drawer'}</option>
              <option value="bank">🏦 ${isSi ? 'Bank ගිණුමෙන් අඩු කරන්න' : 'Deduct from Bank Account'}</option>
              <option value="none">📝 ${isSi ? 'සවස Update එකේදී අතින් අඩු කරමි (Record Only)' : 'Record Only (Already counted in drawer)'}</option>
            </select>
          </div>
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">${isSi ? 'ගෙවූ දිනය (Paid Date)' : 'Paid Date'}</label>
            <input type="date" class="form-input" id="settleRepPaidDate" value="${today}">
          </div>
        </div>

        <div class="form-group" id="settleRepBankGroup" style="display:none; margin-bottom:0;">
          <label class="form-label">${isSi ? 'බැංකුව තෝරන්න (Select Bank)' : 'Select Bank Account'}</label>
          <select class="form-select" id="settleRepBankName">
            <option value="Commercial Bank">Commercial Bank</option>
            <option value="BOC">BOC</option>
            <option value="HNB">HNB</option>
            <option value="Sampath Bank">Sampath Bank</option>
            <option value="People's Bank">People's Bank</option>
            <option value="Other Bank">Other Bank</option>
          </select>
        </div>

        <div class="form-group" style="margin-bottom:0;">
          <label class="form-label">${isSi ? 'මුදල් ගෙවූ සේවකයා (Cashier Name)' : 'Cashier Name'}</label>
          <input type="text" class="form-input" id="settleRepCashier" placeholder="Cashier Name" value="${this.currentBranchCashierName || ''}">
        </div>

        <div class="form-group" style="margin-bottom:0;">
          <label class="form-label">${isSi ? 'සටහන් (Settlement Notes)' : 'Notes'}</label>
          <input type="text" class="form-input" id="settleRepNotes" placeholder="e.g. Paid in full to Rep Kamal">
        </div>
      </form>
    `;

    this.showModal(
      isSi ? '💰 රෙෆ්ට මුදල් ගෙවා අවසන් කිරීම (Settle Rep Credit)' : '💰 Settle Rep Credit Payment',
      bodyHtml,
      [
        { text: isSi ? 'අවලංගුයි' : 'Cancel', class: 'btn-ghost', onClick: () => this.closeModal() },
        { text: isSi ? '✅ ගෙවීම තහවුරු කරන්න (Confirm)' : '✅ Confirm Payment', class: 'btn-success', style: 'background:#16a34a; font-weight:800;', onClick: async () => {
          const paidAmount = parseFloat(document.getElementById('settleRepPaidAmount')?.value) || item.amount;
          const paidFrom = document.getElementById('settleRepPaidFrom')?.value || 'cash';
          const bankName = document.getElementById('settleRepBankName')?.value || '';
          const paidDate = document.getElementById('settleRepPaidDate')?.value || today;
          const settledBy = document.getElementById('settleRepCashier')?.value?.trim() || '';
          const notes = document.getElementById('settleRepNotes')?.value?.trim() || '';
          const destText = paidFrom === 'bank' ? `🏦 ${bankName}` : paidFrom === 'none' ? '📝 Record Only' : (isSi ? '💵 Cash Drawer' : '💵 Cash Drawer');

          await this.runModalActionWithFeedback({
            modalTitle: isSi ? '🤝 රෙෆ් ණය පියවීම' : '🤝 Settling Rep Credit',
            loadingIcon: '☁️',
            loadingTitle: isSi ? 'රෙෆ් ගෙවීම Cloud වෙත සටහන් වේ...' : 'Recording Rep Settlement to Cloud...',
            loadingSubtitle: isSi
              ? `<strong>${item.repName}</strong> ට ${DB.formatCurrency(paidAmount)} ගෙවා රෙෆ් ණය අවසන් කෙරේ (බොරු Loss නොවී Net Capital රැකේ)...`
              : `Settling ${DB.formatCurrency(paidAmount)} to <strong>${item.repName}</strong>...`,
            loadingStep: isSi ? '💾 ගිණුම් හා Net Capital සමමුහුර්ත කෙරේ...' : '💾 Updating Net Capital & syncing Cloud...',
            executeFn: async () => {
              DB.settleRepCredit(creditId, {
                paidAmount,
                paidFrom,
                bankName,
                paidDate,
                settledBy,
                notes
              });
              this.updateTopBarBadges();
              if (this.currentPage === 'credits') {
                this.switchLedgerTab('rep_credits');
              } else if (this.currentPage === 'update') {
                this.renderUpdateForm();
              } else {
                this.renderDashboard();
              }
            },
            renderSuccessHtml: () => `
              <div style="text-align:center; padding:26px 16px;">
                <div style="font-size:3.5rem; margin-bottom:10px; animation: scalePop 0.4s ease-out;">🎉</div>
                <h3 style="font-size:1.3rem; font-weight:800; color:var(--accent-green); margin-bottom:8px;">
                  ${isSi ? 'රෙෆ් ණය සාර්ථකව පියවා අවසන්!' : 'Rep Credit Settled Successfully!'}
                </h3>
                <p style="font-size:0.86rem; color:var(--text-secondary); margin-bottom:18px;">
                  ${isSi ? 'රෙෆ් ණය පියවීම නිසා කිසිදු අලාභයක් (Loss) නොවී Net Capital නිවැරදිව යාවත්කාලීන විය.' : 'Rep liability cleared and Net Capital stayed balanced.'}
                </p>
                <div style="background:rgba(255,255,255,0.04); border:1px solid rgba(255,255,255,0.1); border-radius:var(--radius-sm); padding:12px 16px; max-width:340px; margin:0 auto 22px auto; text-align:left; font-size:0.85rem;">
                  <div style="display:flex; justify-content:space-between; margin-bottom:4px;">
                    <span style="color:var(--text-muted);">${isSi ? 'නියෝජිතයා (Rep):' : 'Rep:'}</span>
                    <strong>${item.repName} (${item.network})</strong>
                  </div>
                  <div style="display:flex; justify-content:space-between; margin-bottom:4px;">
                    <span style="color:var(--text-muted);">${isSi ? 'ගෙවූ මුදල:' : 'Paid Amount:'}</span>
                    <strong style="color:var(--accent-green);">${DB.formatCurrency(paidAmount)}</strong>
                  </div>
                  <div style="display:flex; justify-content:space-between; padding-top:6px; border-top:1px dashed rgba(255,255,255,0.15);">
                    <span style="color:var(--text-muted);">${isSi ? 'ගෙවූ ගිණුම:' : 'Paid From:'}</span>
                    <strong>${destText}</strong>
                  </div>
                </div>
                <button type="button" class="btn btn-primary" onclick="App.closeModal();" style="font-weight:800; padding:10px 26px; font-size:0.95rem;">
                  🚀 ${isSi ? 'සම්පූර්ණයි (Done)' : 'Done'}
                </button>
              </div>
            `
          });
        }}
      ]
    );
  },

  promptDeleteRepCredit(id) {
    const isSi = I18N.currentLang === 'si';
    this.showAdminPasswordModal(() => {
      DB.deleteRepCredit(id);
      this.showToast(isSi ? 'රෙෆ් ණය වාර්තාව මකා දමන ලදී' : 'Rep credit deleted', 'success');
      this.updateTopBarBadges();
      if (this.currentPage === 'credits') {
        this.renderCreditsTable();
      } else {
        this.renderDashboard();
      }
    }, isSi ? '🔐 මකා දැමීම සඳහා Admin PIN ඇතුළත් කරන්න' : '🔐 Enter Admin PIN to Delete', { forcePin: true, grantSession: false });
  },

  promptSettleCredit(creditId) {
    const credit = DB.getCredits(null, true).find(c => c.id === creditId);
    if (!credit) return;

    const nowFormatted = DB.formatDateTime(new Date().toISOString());

    const isSi = I18N.currentLang === 'si';
    this.showModal(
      isSi ? '✅ ණය මුදල පියවීම (Mark Credit as Settled)' : '✅ Mark Credit as Settled',
      `
      <div style="margin-bottom:14px; background:rgba(255,255,255,0.04); padding:12px; border-radius:8px; border:1px solid var(--border-glass);">
        <div style="font-weight:700; font-size:1.1rem; color:var(--text-primary);">👤 ${credit.customerName}</div>
        <div style="color:var(--text-muted); font-size:0.85rem; margin-top:4px;">
          📞 ${isSi ? 'දුරකථන:' : 'Phone:'} <strong>${credit.phone || (isSi ? 'නැත' : 'None')}</strong> | ${isSi ? 'ජාලය:' : 'Network:'} <strong>${credit.network}</strong>
        </div>
        <div style="margin-top:6px; font-size:0.85rem; color:var(--text-secondary);">
          📅 ${isSi ? 'රීලෝඩ් දැමූ වේලාව (Sent At):' : 'Sent At:'} <strong>${DB.formatDateTime(credit.timestamp)}</strong>
        </div>
        <div style="margin-top:8px; font-size:1.2rem; font-weight:800; color:var(--accent-gold);">
          ${isSi ? 'මුදල (Amount):' : 'Amount:'} ${DB.formatCurrency(credit.amount)}
        </div>
      </div>
      <div style="font-size:0.85rem; color:var(--accent-green); margin-bottom:12px; font-weight:600;">
        🕒 ${isSi ? 'පියවන දිනය සහ වේලාව (Settling Now):' : 'Settling Now:'} ${nowFormatted}
      </div>

      <div class="form-group" style="margin-bottom:14px;">
        <label class="form-label" style="font-weight:700;">${isSi ? 'මුදල් ලැබුණු ආකාරය / ගිණුම (Where was payment received?) *' : 'Where was payment received? *'}</label>
        <div style="display:flex; flex-direction:column; gap:8px; margin-top:6px;">
          <label style="display:flex; align-items:center; gap:8px; cursor:pointer; background:rgba(255,255,255,0.04); padding:9px 12px; border-radius:6px; border:1px solid var(--border-glass);">
            <input type="radio" name="settleDestinationType" value="cash" checked onchange="App.onSettleDestChange()">
            <span>💵 <strong>${isSi ? 'ලාච්චුවේ මුදල් (Cash Drawer)' : 'Cash Drawer'}</strong> <small style="color:var(--text-muted);">${isSi ? '- ලාච්චුවේ මුදල් හා මුළු ශේෂයට එකතු වේ' : '- Adds to Cash Drawer and Total Balance'}</small></span>
          </label>
          <label style="display:flex; align-items:center; gap:8px; cursor:pointer; background:rgba(255,255,255,0.04); padding:9px 12px; border-radius:6px; border:1px solid var(--border-glass);">
            <input type="radio" name="settleDestinationType" value="bank" onchange="App.onSettleDestChange()">
            <span>🏦 <strong>${isSi ? 'බැංකු ගිණුමකට (Bank Account)' : 'Bank Account'}</strong> <small style="color:var(--text-muted);">${isSi ? '- බැංකු ශේෂය හා මුළු මුදලට එකතු වේ' : '- Adds to Bank and Total Balance'}</small></span>
          </label>
          <label style="display:flex; align-items:center; gap:8px; cursor:pointer; background:rgba(255,255,255,0.04); padding:9px 12px; border-radius:6px; border:1px solid var(--border-glass);">
            <input type="radio" name="settleDestinationType" value="sim" onchange="App.onSettleDestChange()">
            <span>📱 <strong>${isSi ? 'සිම් / eZ Cash (SIM / eZ Cash)' : 'SIM / eZ Cash'}</strong> <small style="color:var(--text-muted);">${isSi ? '- සිම් ශේෂය හා මුළු මුදලට එකතු වේ' : '- Adds to SIM and Total Balance'}</small></span>
          </label>
          <label style="display:flex; align-items:center; gap:8px; cursor:pointer; background:rgba(255,255,255,0.04); padding:9px 12px; border-radius:6px; border:1px solid var(--border-glass);">
            <input type="radio" name="settleDestinationType" value="none" onchange="App.onSettleDestChange()">
            <span>📝 <strong>${isSi ? 'සටහන් කිරීම පමණි (Record Only)' : 'Record Only'}</strong> <small style="color:var(--text-muted);">${isSi ? '- ශේෂයන් වෙනස් නොවේ' : '- Balances remain unchanged'}</small></span>
          </label>
        </div>
      </div>

      <div class="form-group" id="settleBankSelectGroup" style="display:none; margin-bottom:12px;">
        <label class="form-label">${isSi ? 'බැංකුව තෝරන්න (Select Bank)' : 'Select Bank'}</label>
        <select id="settleBankSelect" class="form-select">
          <option value="Commercial Bank">Commercial Bank</option>
          <option value="HNB">HNB (Hatton National Bank)</option>
          <option value="Sampath Bank">Sampath Bank</option>
          <option value="BOC">BOC (Bank of Ceylon)</option>
          <option value="People's Bank">People's Bank</option>
          <option value="Other Bank">Other Bank</option>
        </select>
      </div>

      <div class="form-group" id="settleSimSelectGroup" style="display:none; margin-bottom:12px;">
        <label class="form-label">${isSi ? 'සිම් / ජාලය තෝරන්න (Select SIM)' : 'Select SIM'}</label>
        <select id="settleSimSelect" class="form-select">
          <option value="Dialog">Dialog</option>
          <option value="Mobitel">Mobitel</option>
          <option value="Airtel">Airtel</option>
          <option value="Hutch">Hutch</option>
          <option value="Ezcash">eZ Cash</option>
        </select>
      </div>

      <div class="form-group">
        <label class="form-label">${isSi ? 'Payment Settlement Note (ගෙවීම් සටහන)' : 'Payment Settlement Note'}</label>
        <input type="text" id="settleNoteInput" class="form-input" placeholder="${isSi ? 'උදා: කඩේට මුදල් ගෙවන ලදී, EZ Cash, Bank Transfer' : 'e.g. Paid cash at shop, eZ Cash, Bank Transfer'}">
      </div>
      `,
      [
        { text: isSi ? 'Cancel (අවලංගු)' : 'Cancel', class: 'btn-ghost', onClick: () => this.closeModal() },
        {
          text: isSi ? '✅ Confirm Settled (පියවූ බව සටහන් කරන්න)' : '✅ Confirm Settled',
          class: 'btn-success',
          onClick: async () => {
            const selectedDest = document.querySelector('input[name="settleDestinationType"]:checked');
            const destType = selectedDest ? selectedDest.value : 'cash';
            let destination = { type: destType };
            if (destType === 'bank') {
              const bSel = document.getElementById('settleBankSelect');
              destination.bankName = bSel ? bSel.value : 'Commercial Bank';
            } else if (destType === 'sim') {
              const sSel = document.getElementById('settleSimSelect');
              destination.simName = sSel ? sSel.value : 'Dialog';
            }
            const note = document.getElementById('settleNoteInput')?.value.trim() || '';
            const destLabel = destType === 'bank' ? `🏦 ${destination.bankName}` : destType === 'sim' ? `📱 ${destination.simName}` : destType === 'none' ? '📝 Record Only' : (isSi ? '💵 ලාච්චුවේ මුදල් (Cash Drawer)' : '💵 Cash Drawer');

            await this.runModalActionWithFeedback({
              modalTitle: isSi ? '✅ ණය මුදල පියවීම (Settlement)' : '✅ Settling Credit',
              loadingIcon: '☁️',
              loadingTitle: isSi ? 'ණය පියවීම Cloud වෙත සටහන් වෙමින් පවතී...' : 'Recording Settlement to Cloud...',
              loadingSubtitle: isSi
                ? `<strong>${credit.customerName}</strong> ගේ ${DB.formatCurrency(credit.amount)} ණය මුදල ස්ථිරව පියවා ගිණුම් යාවත්කාලීන කෙරේ...`
                : `Settling ${DB.formatCurrency(credit.amount)} for <strong>${credit.customerName}</strong>...`,
              loadingStep: isSi ? '💾 ගිණුම් ශේෂයන් සහ Cloud දත්ත සමමුහුර්ත කෙරේ...' : '💾 Updating balances & syncing Cloud...',
              executeFn: async () => {
                DB.settleCredit(creditId, note, destination);
                this.updateTopBarBadges();
                this.renderCreditsPage();
                if (this.currentPage === 'update') {
                  this.renderUpdateForm();
                } else if (this.currentPage === 'dashboard') {
                  this.renderDashboard();
                }
              },
              renderSuccessHtml: () => `
                <div style="text-align:center; padding:28px 16px;">
                  <div style="font-size:3.5rem; margin-bottom:12px; animation: scalePop 0.4s ease-out;">🎉</div>
                  <h3 style="font-size:1.3rem; font-weight:800; color:var(--accent-green); margin-bottom:8px;">
                    ${isSi ? 'ණය මුදල සාර්ථකව පියවා අවසන්!' : 'Credit 100% Settled & Completed!'}
                  </h3>
                  <p style="font-size:0.88rem; color:var(--text-secondary); margin-bottom:18px;">
                    ${isSi ? 'ගිණුම් ශේෂයන් සහ Cloud Database එක ස්ථිරවම යාවත්කාලීන විය.' : 'Accounts and Cloud database permanently updated.'}
                  </p>
                  <div style="background:rgba(255,255,255,0.04); border:1px solid rgba(255,255,255,0.1); border-radius:var(--radius-sm); padding:14px 18px; max-width:340px; margin:0 auto 22px auto; text-align:left; font-size:0.86rem;">
                    <div style="display:flex; justify-content:space-between; margin-bottom:6px;">
                      <span style="color:var(--text-muted);">${isSi ? 'පාරිභෝගිකයා:' : 'Customer:'}</span>
                      <strong>${credit.customerName}</strong>
                    </div>
                    <div style="display:flex; justify-content:space-between; margin-bottom:6px;">
                      <span style="color:var(--text-muted);">${isSi ? 'පියවූ මුදල:' : 'Settled Amount:'}</span>
                      <strong style="color:var(--accent-green);">${DB.formatCurrency(credit.amount)}</strong>
                    </div>
                    <div style="display:flex; justify-content:space-between; padding-top:6px; border-top:1px dashed rgba(255,255,255,0.15);">
                      <span style="color:var(--text-muted);">${isSi ? 'ගිණුම:' : 'Account:'}</span>
                      <strong>${destLabel}</strong>
                    </div>
                  </div>
                  <div style="display:flex; justify-content:center; gap:10px; flex-wrap:wrap;">
                    <button type="button" class="btn btn-primary" onclick="App.closeModal(); App.renderCreditsPage();" style="font-weight:800; padding:10px 26px; font-size:0.95rem;">
                      🚀 ${isSi ? 'සම්පූර්ණයි (Done)' : 'Done'}
                    </button>
                  </div>
                </div>
              `
            });
          }
        }
      ]
    );
  },

  onSettleDestChange() {
    const selectedDest = document.querySelector('input[name="settleDestinationType"]:checked');
    const val = selectedDest ? selectedDest.value : 'cash';
    const bankGroup = document.getElementById('settleBankSelectGroup');
    const simGroup = document.getElementById('settleSimSelectGroup');
    if (bankGroup) bankGroup.style.display = (val === 'bank') ? 'block' : 'none';
    if (simGroup) simGroup.style.display = (val === 'sim') ? 'block' : 'none';
  },

  sendCreditWhatsApp(creditId) {
    const credit = DB.getCredits(null, true).find(c => c.id === creditId);
    if (!credit) return;

    let phone = (credit.phone || '').trim();
    if (!phone) {
      this.promptWhatsAppPhone(credit);
      return;
    }

    this._openWhatsAppReminder(credit, phone);
  },

  sendCreditWhatsAppReceipt(creditId) {
    const credit = DB.getCredits(null, true).find(c => c.id === creditId);
    if (!credit) return;

    let phone = (credit.phone || '').trim();
    if (!phone) {
      this.showToast('No phone number recorded for this customer', 'info');
      return;
    }

    let cleanPhone = phone.replace(/[\s\-\+\(\)]/g, '');
    if (cleanPhone.startsWith('0')) {
      cleanPhone = '94' + cleanPhone.substring(1);
    } else if (cleanPhone.startsWith('7') && cleanPhone.length === 9) {
      cleanPhone = '94' + cleanPhone;
    }

    const shop = credit.shopId ? DB.getShop(credit.shopId) : null;
    const shopName = shop ? shop.name : 'Shop';
    const amountStr = DB.formatCurrency(credit.amount);
    const settledTime = credit.settledAt ? DB.formatDateTime(credit.settledAt) : DB.formatDateTime(new Date().toISOString());

    const isSi = I18N.currentLang === 'si';
    const message = isSi ?
`ආයුබෝවන් ${credit.customerName},
ඔබගේ ${credit.network} රීලෝඩ් මුදල (${amountStr}) ${settledTime} දින සාර්ථකව පියවා ඇති බව සතුටින් දන්වා සිටිමු.
ස්තූතියි! - ${shopName}` :
`Hello ${credit.customerName},
Your ${credit.network} reload payment of ${amountStr} has been successfully settled on ${settledTime}.
Thank you! - ${shopName}`;

    const waUrl = `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`;
    window.open(waUrl, '_blank');
  },

  promptWhatsAppPhone(credit) {
    const isSi = I18N.currentLang === 'si';
    this.showModal(
      isSi ? '💬 WhatsApp අංකය ඇතුළත් කරන්න (Enter WhatsApp Number)' : '💬 Enter WhatsApp Number',
      `
      <div style="margin-bottom:12px; background:rgba(255,255,255,0.04); padding:10px; border-radius:8px;">
        <div style="font-weight:700; font-size:1.05rem;">👤 ${credit.customerName}</div>
        <div style="color:var(--text-muted); font-size:0.85rem; margin-top:4px;">
          ${credit.network} | <strong style="color:var(--accent-gold); font-size:1rem;">${DB.formatCurrency(credit.amount)}</strong>
        </div>
      </div>
      <div class="form-group">
        <label class="form-label">${isSi ? 'Customer WhatsApp Number (දුරකථන අංකය)' : 'Customer WhatsApp Number'}</label>
        <input type="tel" id="waPhoneInput" class="form-input" placeholder="07XXXXXXXX" autofocus>
        <div style="font-size:0.75rem; color:var(--text-muted); margin-top:4px;">${isSi ? 'උදා: 0771234567 හෝ 94771234567' : 'e.g. 0771234567 or 94771234567'}</div>
      </div>
      `,
      [
        { text: isSi ? 'Cancel (අවලංගු)' : 'Cancel', class: 'btn-ghost', onClick: () => this.closeModal() },
        {
          text: isSi ? '💬 WhatsApp යවන්න (Send)' : '💬 Send WhatsApp',
          class: 'btn-primary',
          onClick: () => {
            const inputPhone = document.getElementById('waPhoneInput').value.trim();
            if (!inputPhone) {
              this.showToast('Please enter a valid phone number', 'error');
              return;
            }
            credit.phone = inputPhone;
            const allCredits = DB.getCredits(null, true);
            const idx = allCredits.findIndex(c => c.id === credit.id);
            if (idx !== -1) {
              allCredits[idx].phone = inputPhone;
              DB.saveCredits(allCredits);
            }
            this.closeModal();
            this._openWhatsAppReminder(credit, inputPhone);
            this.renderCreditsPage();
          }
        }
      ]
    );
  },

  _openWhatsAppReminder(credit, rawPhone) {
    let cleanPhone = rawPhone.replace(/[\s\-\+\(\)]/g, '');
    if (cleanPhone.startsWith('0')) {
      cleanPhone = '94' + cleanPhone.substring(1);
    } else if (cleanPhone.startsWith('7') && cleanPhone.length === 9) {
      cleanPhone = '94' + cleanPhone;
    }

    const shop = credit.shopId ? DB.getShop(credit.shopId) : null;
    const shopName = shop ? shop.name : 'Shop';
    const dateStr = DB.formatDateTime(credit.timestamp);
    const amountStr = DB.formatCurrency(credit.amount);

    const isSi = I18N.currentLang === 'si';
    const message = isSi ?
`ආයුබෝවන් ${credit.customerName},
ඔබගේ ${credit.phone ? credit.phone + ' අංකයට ' : ''}${dateStr} දින ${credit.network} රීලෝඩ් (${amountStr}) දමා ඇත. 
එම මුදල තවමත් ගෙවා නොමැති බැවින් කරුණාකර කඩයට මුදල් ගෙවීමට කාරුණික වන්න.
ස්තූතියි! - ${shopName}` :
`Hello ${credit.customerName},
A reload of ${amountStr} (${credit.network}) was sent to ${credit.phone ? credit.phone + ' ' : ''}on ${dateStr}.
This amount is currently pending. Kindly settle the payment at the shop when convenient.
Thank you! - ${shopName}`;

    const waUrl = `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`;
    window.open(waUrl, '_blank');
  },

  showQuickAddCreditModal() {
    const shops = DB.getShops();
    const isSi = I18N.currentLang === 'si';
    if (shops.length === 0) {
      this.showToast(isSi ? 'Please create a shop first (පළමුව සාප්පුවක් සාදන්න)' : 'Please create a shop first', 'error');
      return;
    }

    let activeShopId = this.isBranchCashier() ? this.lockedBranchId : DB.getActiveShopId();
    let shopSelectHtml = '';
    if (this.isBranchCashier()) {
      const branchShop = DB.getShop(this.lockedBranchId);
      shopSelectHtml = `
      <div class="form-group" style="margin-bottom:12px;">
        <label class="form-label">${isSi ? 'ශාඛාව (Branch)' : 'Branch'}</label>
        <div style="padding:10px 14px; background:rgba(2,132,199,0.1); border:1px solid rgba(2,132,199,0.3); border-radius:var(--radius-sm); font-weight:700; color:var(--accent-blue); display:flex; align-items:center; gap:8px;">
          <span>🏪</span> <span>${branchShop ? branchShop.name : 'Branch'}</span> <span style="font-size:0.75rem; color:var(--accent-gold); margin-left:auto;">🔒 Cashier</span>
        </div>
        <input type="hidden" id="quickCreditShop" value="${this.lockedBranchId}">
      </div>
      `;
    } else if (!activeShopId || shops.length > 1) {
      shopSelectHtml = `
      <div class="form-group" style="margin-bottom:12px;">
        <label class="form-label">${isSi ? 'Shop (සාප්පුව) *' : 'Shop *'}</label>
        <select id="quickCreditShop" class="form-select">
          ${shops.map(s => {
            const isMain = DB.isMainShop(s.id);
            return `<option value="${s.id}" ${s.id === activeShopId ? 'selected' : ''}>${isMain ? '👑' : '🏪'} ${s.name} ${isMain ? '[Super Admin]' : ''}</option>`;
          }).join('')}
        </select>
      </div>
      `;
    }

    this.showModal(
      isSi ? '👤 ණයට දුන් රීලෝඩ් එකතු කරන්න (Add Customer Credit)' : '👤 Add Customer Credit',
      `
      ${shopSelectHtml}
      <div class="form-group" style="margin-bottom:12px;">
        <label class="form-label">${isSi ? 'Customer Name (පාරිභෝගික නම) *' : 'Customer Name *'}</label>
        <input type="text" id="quickCreditName" class="form-input" placeholder="${isSi ? 'උදා: නිමල්, කසුන්, සුරේෂ්' : 'e.g. Nimal, Kasun, Suresh'}" required autofocus>
      </div>
      <div class="form-group" style="margin-bottom:12px;">
        <label class="form-label">${isSi ? 'Phone / WhatsApp Number (දුරකථන අංකය)' : 'Phone / WhatsApp Number'}</label>
        <input type="tel" id="quickCreditPhone" class="form-input" placeholder="07XXXXXXXX">
      </div>
      <div class="form-group" style="margin-bottom:12px;">
        <label class="form-label">${isSi ? 'Network (ජාලය)' : 'Network'}</label>
        <select id="quickCreditNetwork" class="form-select">
          <option value="Dialog">Dialog</option>
          <option value="Mobitel">Mobitel</option>
          <option value="Airtel">Airtel</option>
          <option value="Hutch">Hutch</option>
        </select>
      </div>
      <div class="form-group" style="margin-bottom:12px;">
        <label class="form-label">${isSi ? 'Amount (ණයට දුන් මුදල) *' : 'Credit Amount *'}</label>
        <input type="number" id="quickCreditAmount" class="form-input balance-input" placeholder="0.00" step="0.01" min="0" required>
      </div>
      <div class="form-group">
        <label class="form-label">${isSi ? 'Note (විකල්ප සටහන)' : 'Note (Optional)'}</label>
        <input type="text" id="quickCreditNote" class="form-input" placeholder="${isSi ? 'උදා: හවසට මුදල් දෙනවා කිව්වා' : 'e.g. Will pay this evening'}">
      </div>
      `,
      [
        { text: isSi ? 'Cancel (අවලංගු)' : 'Cancel', class: 'btn-ghost', onClick: () => this.closeModal() },
        {
          text: isSi ? '💾 Save Credit (සටහන් කරන්න)' : '💾 Save Credit',
          class: 'btn-primary',
          onClick: () => {
            const shopSelectEl = document.getElementById('quickCreditShop');
            const targetShopId = shopSelectEl ? shopSelectEl.value : activeShopId || (shops[0] && shops[0].id);
            const name = document.getElementById('quickCreditName').value.trim();
            const phone = document.getElementById('quickCreditPhone').value.trim();
            const network = document.getElementById('quickCreditNetwork').value;
            const amount = parseFloat(document.getElementById('quickCreditAmount').value) || 0;
            const note = document.getElementById('quickCreditNote').value.trim();

            if (!name) {
              this.showToast(isSi ? 'Please enter Customer Name (පාරිභෝගික නම ඇතුළත් කරන්න)' : 'Please enter Customer Name', 'error');
              return;
            }
            if (amount <= 0) {
              this.showToast(isSi ? 'Please enter a valid amount (වලංගු මුදලක් ඇතුළත් කරන්න)' : 'Please enter a valid amount', 'error');
              return;
            }

            DB.addCredit({
              shopId: targetShopId,
              customerName: name,
              phone,
              network,
              amount,
              note
            });

            this.closeModal();
            this.updateTopBarBadges();
            this.showToast(`✅ Rs.${amount.toFixed(2)} credit saved for ${name}!`, 'success');
            
            if (this.currentPage === 'credits') {
              this.renderCreditsPage();
            } else if (this.currentPage === 'update') {
              this.renderUpdateForm();
            } else if (this.currentPage === 'dashboard') {
              this.renderDashboard();
            }
          }
        }
      ]
    );
  },

  showQuickAddRouterModal() {
    const shops = DB.getShops();
    const isSi = I18N.currentLang === 'si';
    if (shops.length === 0) {
      this.showToast(isSi ? 'Please create a shop first (පළමුව සාප්පුවක් සාදන්න)' : 'Please create a shop first', 'error');
      return;
    }

    let activeShopId = this.isBranchCashier() ? this.lockedBranchId : DB.getActiveShopId();
    let shopSelectHtml = '';
    if (this.isBranchCashier()) {
      const branchShop = DB.getShop(this.lockedBranchId);
      shopSelectHtml = `
      <div class="form-group" style="margin-bottom:12px;">
        <label class="form-label">${isSi ? 'ශාඛාව (Branch)' : 'Branch'}</label>
        <div style="padding:10px 14px; background:rgba(2,132,199,0.1); border:1px solid rgba(2,132,199,0.3); border-radius:var(--radius-sm); font-weight:700; color:var(--accent-blue); display:flex; align-items:center; gap:8px;">
          <span>🏪</span> <span>${branchShop ? branchShop.name : 'Branch'}</span> <span style="font-size:0.75rem; color:var(--accent-gold); margin-left:auto;">🔒 Cashier</span>
        </div>
        <input type="hidden" id="quickRouterShop" value="${this.lockedBranchId}">
      </div>
      `;
    } else if (!activeShopId || shops.length > 1) {
      shopSelectHtml = `
      <div class="form-group" style="margin-bottom:12px;">
        <label class="form-label">${isSi ? 'Shop (සාප්පුව) *' : 'Shop *'}</label>
        <select id="quickRouterShop" class="form-select">
          ${shops.map(s => {
            const isMain = DB.isMainShop(s.id);
            return `<option value="${s.id}" ${s.id === activeShopId ? 'selected' : ''}>${isMain ? '👑' : '🏪'} ${s.name} ${isMain ? '[Super Admin]' : ''}</option>`;
          }).join('')}
        </select>
      </div>
      `;
    }

    this.showModal(
      isSi ? '📶 සාප්පු රවුටර් / වියදම් එකතු කරන්න (Add Router Expense)' : '📶 Add Router Expense',
      `
      ${shopSelectHtml}
      <div class="form-group" style="margin-bottom:12px;">
        <label class="form-label">${isSi ? 'Router / Device Name (රවුටරයේ නම) *' : 'Router / Device Name *'}</label>
        <input type="text" id="quickRouterName" class="form-input" placeholder="${isSi ? 'උදා: Shop Main Wi-Fi, CCTV Router' : 'e.g. Shop Main Wi-Fi, CCTV Router'}" value="Shop Wi-Fi" required autofocus>
      </div>
      <div class="form-group" style="margin-bottom:12px;">
        <label class="form-label">${isSi ? 'Network (ජාලය) *' : 'Network *'}</label>
        <select id="quickRouterNetwork" class="form-select">
          <option value="Dialog">Dialog</option>
          <option value="Mobitel">Mobitel</option>
          <option value="Airtel">Airtel</option>
          <option value="Hutch">Hutch</option>
        </select>
      </div>
      <div class="form-group" style="margin-bottom:12px;">
        <label class="form-label">${isSi ? 'Amount (වියදම් කළ මුදල) *' : 'Amount *'}</label>
        <input type="number" id="quickRouterAmount" class="form-input balance-input" placeholder="0.00" step="0.01" min="0" required>
      </div>
      <div class="form-group" style="margin-bottom:12px;">
        <label class="form-label">${isSi ? 'Deduct From Balance? (ශේෂයෙන් අඩු විය යුතුද?)' : 'Deduct From Balance?'}</label>
        <select id="quickRouterDeductSource" class="form-select">
          <option value="sim">${isSi ? '📱 අදාළ සිම් එකෙන් අඩු කරන්න (Deduct from SIM)' : '📱 Deduct from SIM'}</option>
          <option value="cash">${isSi ? '💵 ලාච්චුවේ මුදලින් අඩු කරන්න (Deduct from Cash Drawer)' : '💵 Deduct from Cash Drawer'}</option>
          <option value="none">${isSi ? '📝 ශේෂයෙන් අඩු නොකරන්න - සටහනක් පමණි (Record Only)' : '📝 Record Only (Do not deduct)'}</option>
        </select>
      </div>
      <div class="form-group">
        <label class="form-label">${isSi ? 'Note (විකල්ප සටහන)' : 'Note (Optional)'}</label>
        <input type="text" id="quickRouterNote" class="form-input" placeholder="${isSi ? 'උදා: මාසික පැකේජය දමන ලදී' : 'e.g. Monthly package renewal'}">
      </div>
      `,
      [
        { text: isSi ? 'Cancel (අවලංගු)' : 'Cancel', class: 'btn-ghost', onClick: () => this.closeModal() },
        {
          text: isSi ? '💾 Save Router Expense (සටහන් කරන්න)' : '💾 Save Router Expense',
          class: 'btn-primary',
          onClick: () => {
            const shopSelectEl = document.getElementById('quickRouterShop');
            const targetShopId = shopSelectEl ? shopSelectEl.value : activeShopId || (shops[0] && shops[0].id);
            const routerName = document.getElementById('quickRouterName').value.trim() || 'Shop Wi-Fi';
            const network = document.getElementById('quickRouterNetwork').value;
            const amount = parseFloat(document.getElementById('quickRouterAmount').value) || 0;
            const deductSource = document.getElementById('quickRouterDeductSource').value;
            const note = document.getElementById('quickRouterNote').value.trim();

            if (amount <= 0) {
              this.showToast(isSi ? 'Please enter a valid amount (වලංගු මුදලක් ඇතුළත් කරන්න)' : 'Please enter a valid amount', 'error');
              return;
            }

            DB.addRouterExpense({
              shopId: targetShopId,
              routerName,
              network,
              amount,
              deductSource,
              note
            });

            this.closeModal();
            this.showToast(`✅ Rs.${amount.toFixed(2)} router reload recorded!`, 'success');

            if (this.currentPage === 'credits') {
              this.renderCreditsPage();
            } else if (this.currentPage === 'update') {
              this.renderUpdateForm();
            } else if (this.currentPage === 'dashboard') {
              this.renderDashboard();
            }
          }
        }
      ]
    );
  },

  showQuickAddTopupModal() {
    const shops = DB.getShops();
    const isSi = I18N.currentLang === 'si';
    if (shops.length === 0) {
      this.showToast(isSi ? 'Please create a shop first (පළමුව සාප්පුවක් සාදන්න)' : 'Please create a shop first', 'error');
      return;
    }

    let activeShopId = this.isBranchCashier() ? this.lockedBranchId : DB.getActiveShopId();
    let shopSelectHtml = '';
    if (this.isBranchCashier()) {
      const branchShop = DB.getShop(this.lockedBranchId);
      shopSelectHtml = `
      <div class="form-group" style="margin-bottom:12px;">
        <label class="form-label">${isSi ? 'ශාඛාව (Branch)' : 'Branch'}</label>
        <div style="padding:10px 14px; background:rgba(2,132,199,0.1); border:1px solid rgba(2,132,199,0.3); border-radius:var(--radius-sm); font-weight:700; color:var(--accent-blue); display:flex; align-items:center; gap:8px;">
          <span>🏪</span> <span>${branchShop ? branchShop.name : 'Branch'}</span> <span style="font-size:0.75rem; color:var(--accent-gold); margin-left:auto;">🔒 Cashier</span>
        </div>
        <input type="hidden" id="quickTopupShop" value="${this.lockedBranchId}">
      </div>
      `;
    } else if (!activeShopId || shops.length > 1) {
      shopSelectHtml = `
      <div class="form-group" style="margin-bottom:12px;">
        <label class="form-label">${isSi ? 'Shop (සාප්පුව) *' : 'Shop *'}</label>
        <select id="quickTopupShop" class="form-select">
          ${shops.map(s => {
            const isMain = DB.isMainShop(s.id);
            return `<option value="${s.id}" ${s.id === activeShopId ? 'selected' : ''}>${isMain ? '👑' : '🏪'} ${s.name} ${isMain ? '[Super Admin]' : ''}</option>`;
          }).join('')}
        </select>
      </div>
      `;
    }

    this.showModal(
      isSi ? '📥 ලැබුණු ස්ටොක් / ඩිස්ට්‍රිබියුටර් තැන්පතු (Distributor Stock Top-up)' : '📥 Distributor Stock Top-up',
      `
      <div style="background:rgba(245,158,11,0.10); border:1px solid rgba(245,158,11,0.35); border-radius:var(--radius-sm); padding:9px 12px; margin-bottom:12px; font-size:0.8rem; line-height:1.45; color:var(--text-primary);">
        ⚠️ ${isSi ? 'මෙතන දාන්න ඕන <b>පිටින් ලැබුණු මුදල් / ස්ටොක්</b> විතරයි (උදා: owner දාපු float). <b>ලාච්චුවෙන් ගෙවලා Rep ගෙන් ගත්ත reload මෙතන දාන්න එපා</b>. ඒවා "Rep Reload, Cash" එකෙන් දාන්න.' : 'Only money/stock received from <b>outside</b> (e.g. owner float). <b>Do not enter Rep reloads paid from the drawer here</b>. Use "Rep Reload, Cash" for those.'}
      </div>
      ${shopSelectHtml}
      <div class="form-group" style="margin-bottom:12px;">
        <label class="form-label">${isSi ? 'Distributor / Depositor Name (ලබාදුන් පාර්ශ්වය) *' : 'Distributor / Depositor Name *'}</label>
        <input type="text" id="quickTopupDistributor" class="form-input" placeholder="${isSi ? 'උදා: Dialog Distributor, Mobitel Agent' : 'e.g. Dialog Distributor, Mobitel Agent'}" value="Distributor" required autofocus>
      </div>
      <div class="form-group" style="margin-bottom:12px;">
        <label class="form-label">${isSi ? 'Target Account / SIM (ලැබුණු ගිණුම / සිම් පත) *' : 'Target Account / SIM *'}</label>
        <select id="quickTopupTarget" class="form-select">
          <option value="Dialog">Dialog SIM</option>
          <option value="Mobitel">Mobitel SIM</option>
          <option value="Airtel">Airtel SIM</option>
          <option value="Hutch">Hutch SIM</option>
          <option value="Ezcash">eZ Cash SIM</option>
          <option value="bank">🏦 Bank Account</option>
          <option value="cash">💵 Cash Drawer</option>
        </select>
      </div>
      <div class="form-group" style="margin-bottom:12px;">
        <label class="form-label">${isSi ? 'Amount (ලැබුණු ස්ටොක් මුදල) *' : 'Amount *'}</label>
        <input type="number" id="quickTopupAmount" class="form-input balance-input" placeholder="0.00" step="0.01" min="0" required>
      </div>
      <div class="form-group" style="margin-bottom:12px;">
        <label class="form-label" style="display:flex; align-items:center; gap:8px; cursor:pointer;">
          <input type="checkbox" id="quickTopupAddToBalance" checked>
          <span><strong>${isSi ? 'මෙම මුදල සාප්පුවේ සක්‍රීය ශේෂයට (Active Balance) එකතු කරන්න' : 'Add this amount to shop Active Balance'}</strong></span>
        </label>
      </div>
      <div class="form-group">
        <label class="form-label">${isSi ? 'Note / Reference (සටහන / රිසිට්පත් අංකය)' : 'Note / Reference'}</label>
        <input type="text" id="quickTopupNote" class="form-input" placeholder="${isSi ? 'උදා: Invoice #12345, Owner float' : 'e.g. Invoice #12345, Owner float'}">
      </div>
      `,
      [
        { text: isSi ? 'Cancel (අවලංගු)' : 'Cancel', class: 'btn-ghost', onClick: () => this.closeModal() },
        {
          text: isSi ? '💾 Save Stock Top-up (සටහන් කරන්න)' : '💾 Save Stock Top-up',
          class: 'btn-primary',
          onClick: () => {
            const shopSelectEl = document.getElementById('quickTopupShop');
            const targetShopId = shopSelectEl ? shopSelectEl.value : activeShopId || (shops[0] && shops[0].id);
            const distributorName = document.getElementById('quickTopupDistributor').value.trim() || 'Distributor';
            const networkOrBank = document.getElementById('quickTopupTarget').value;
            const amount = parseFloat(document.getElementById('quickTopupAmount').value) || 0;
            const addToBalance = document.getElementById('quickTopupAddToBalance').checked;
            const note = document.getElementById('quickTopupNote').value.trim();

            if (amount <= 0) {
              this.showToast(isSi ? 'Please enter a valid amount (වලංගු මුදලක් ඇතුළත් කරන්න)' : 'Please enter a valid amount', 'error');
              return;
            }

            DB.addDistributorTopup({
              shopId: targetShopId,
              distributorName,
              networkOrBank,
              amount,
              addToBalance,
              note
            });

            this.closeModal();
            this.showToast(`✅ Rs.${amount.toFixed(2)} stock top-up recorded!`, 'success');

            if (this.currentPage === 'credits') {
              this.renderCreditsPage();
            } else if (this.currentPage === 'update') {
              this.renderUpdateForm();
            } else if (this.currentPage === 'dashboard') {
              this.renderDashboard();
            }
          }
        }
      ]
    );
  },

  updateTopBarBadges() {
    const shopId = DB.getActiveShopId();
    const stats = DB.getCreditsStats(shopId);
    const badge = document.getElementById('topBarCreditBadge');
    if (badge) {
      if (stats.countPending > 0) {
        badge.textContent = stats.countPending;
        badge.style.display = 'inline-flex';
      } else {
        badge.style.display = 'none';
      }
    }

    const repBadge = document.getElementById('topBarRepCreditBadge');
    if (repBadge && DB.getRepCreditsStats) {
      const repStats = DB.getRepCreditsStats(shopId);
      if (repStats.pendingCount > 0) {
        repBadge.textContent = repStats.pendingCount;
        repBadge.style.display = 'inline-flex';
      } else {
        repBadge.style.display = 'none';
      }
    }

    const devBadge = document.getElementById('topBarDevCreditBadge');
    if (devBadge) {
      const devStats = DB.getDeviceCreditStats(shopId);
      const dueCount = (devStats.dueTodayCount || 0) + (devStats.overdueCount || 0);
      if (dueCount > 0) {
        devBadge.textContent = dueCount;
        devBadge.style.display = 'inline-flex';
      } else {
        devBadge.style.display = 'none';
      }
    }
  },

  promptDeleteCredit(creditId) {
    const isSi = I18N.currentLang === 'si';
    this.showAdminPasswordModal(() => {
      const targetCredit = DB.getCredits(null, true).find(c => c.id === creditId);
      this.runModalActionWithFeedback({
        modalTitle: isSi ? '🗑️ ණය වාර්තාව මකා දැමීම' : '🗑️ Deleting Credit Record',
        loadingIcon: '🗑️',
        accentColor: '#ef4444',
        loadingTitle: isSi ? 'ණය වාර්තාව මකා දමමින් පවතී...' : 'Deleting Credit Record from Cloud...',
        loadingSubtitle: isSi
          ? `<strong>${targetCredit?.customerName || 'Credit'}</strong> ගේ වාර්තාව Database සහ Cloud වෙතින් ස්ථිරව ඉවත් කෙරේ...`
          : `Removing record for <strong>${targetCredit?.customerName || 'Credit'}</strong> across all devices...`,
        loadingStep: isSi ? '☁️ Cloud සමමුහුර්තකරණය හා Cache පිරිසිදු කිරීම...' : '☁️ Syncing deletion to Cloud...',
        executeFn: async () => {
          DB.deleteCredit(creditId);
          this.updateTopBarBadges();
          this.renderCreditsPage();
          this.refreshPage(this.currentPage);
          this.updateDashboardShiftStatusBanner();
        },
        renderSuccessHtml: () => `
          <div style="text-align:center; padding:28px 16px;">
            <div style="font-size:3.5rem; margin-bottom:12px; animation: scalePop 0.4s ease-out;">✅</div>
            <h3 style="font-size:1.3rem; font-weight:800; color:var(--accent-green); margin-bottom:8px;">
              ${isSi ? 'සාර්ථකව මකා දමා අවසන්!' : 'Record Successfully Deleted!'}
            </h3>
            <p style="font-size:0.88rem; color:var(--text-secondary); margin-bottom:22px;">
              ${isSi ? 'මෙම වාර්තාව පද්ධතියෙන් සහ Cloud වෙතින් ස්ථිරවම ඉවත් කරන ලදී.' : 'Permanently removed from Database & Cloud.'}
            </p>
            <button type="button" class="btn btn-primary" onclick="App.closeModal(); App.renderCreditsPage();" style="font-weight:800; padding:10px 26px; font-size:0.95rem;">
              🚀 ${isSi ? 'සම්පූර්ණයි (Done)' : 'Done'}
            </button>
          </div>
        `
      });
    }, isSi ? '🔐 ණය වාර්තාව මකා දැමීම (Admin PIN)' : '🔐 Enter Admin PIN to Delete Credit', { forcePin: true, grantSession: false });
  },

  promptDeleteRouterExpense(id) {
    const isSi = I18N.currentLang === 'si';
    this.showAdminPasswordModal(() => {
      DB.deleteRouterExpense(id);
      this.showToast(isSi ? 'Router expense deleted (මකා දැමුවා)' : 'Router expense deleted', 'success');
      this.renderCreditsPage();
      this.refreshPage(this.currentPage);
      this.updateDashboardShiftStatusBanner();
    }, isSi ? '🔐 මකා දැමීම සඳහා Admin PIN ඇතුළත් කරන්න' : '🔐 Enter Admin PIN to Delete', { forcePin: true, grantSession: false });
  },

  promptDeleteDistributorTopup(id) {
    const isSi = I18N.currentLang === 'si';
    this.showAdminPasswordModal(() => {
      DB.deleteDistributorTopup(id);
      this.showToast(isSi ? 'Distributor top-up deleted (මකා දැමුවා)' : 'Distributor top-up deleted', 'success');
      this.renderCreditsPage();
      this.refreshPage(this.currentPage);
      this.updateDashboardShiftStatusBanner();
    }, isSi ? '🔐 මකා දැමීම සඳහා Admin PIN ඇතුළත් කරන්න' : '🔐 Enter Admin PIN to Delete', { forcePin: true, grantSession: false });
  },

  // ================================================================
  // STAFF & ADMIN PIN SECURITY (MASTER PIN: 1234)
  // ================================================================
  isAdminSessionActive() {
    return !!(this.adminSessionExpires && Date.now() < this.adminSessionExpires);
  },

  toggleAdminSession() {
    const isSi = I18N.currentLang === 'si';
    if (this.isAdminSessionActive()) {
      this.adminSessionExpires = 0;
      this.updateAdminSecurityUI();
      this.showToast(isSi ? '🔒 Staff Mode එකට මාරු විය (Admin Lock)' : '🔒 Locked to Staff Mode', 'info');
    } else {
      this.showAdminPasswordModal(() => {
        this.updateAdminSecurityUI();
        this.showToast(isSi ? '👑 Admin Mode සාර්ථකව විවෘත විය (Unlocked 30 mins)!' : '👑 Admin Mode Unlocked (30 mins)!', 'success');
      }, isSi ? '👑 Admin Mode එක Unlock කරන්න' : '👑 Unlock Admin Mode');
    }
  },

  updateAdminSecurityUI() {
    // Sidebar nav control for Shops & Data Backup
    const shopsNav = document.querySelector('.nav-links a[data-page="shops"]');
    if (shopsNav && shopsNav.parentElement) {
      shopsNav.parentElement.style.display = this.isBranchCashier() ? 'none' : 'block';
    }
    const exportBtn = document.getElementById('exportBtn');
    if (exportBtn) exportBtn.style.display = this.isBranchCashier() ? 'none' : 'block';
    const importBtn = document.getElementById('importBtn');
    if (importBtn) importBtn.style.display = this.isBranchCashier() ? 'none' : 'block';

    const pill = document.getElementById('adminRoleSecurityPill');
    if (!pill) return;
    const isSi = I18N.currentLang === 'si';

    if (this.isBranchCashier()) {
      pill.innerHTML = `
        <span style="font-size:0.9rem;">🔒</span>
        <span>Cashier Terminal</span>
      `;
      pill.style.background = 'rgba(2, 132, 199, 0.15)';
      pill.style.color = 'var(--accent-blue)';
      pill.style.borderColor = 'rgba(2, 132, 199, 0.4)';
      pill.style.boxShadow = 'none';
      pill.style.cursor = 'default';
      pill.title = isSi ? 'ශාඛා කැෂියර් පර්යන්තය (Cashier Terminal)' : 'Branch Cashier Terminal';
      pill.onclick = null;
      return;
    }

    // Restore regular toggleAdminSession handler
    pill.onclick = () => App.toggleAdminSession();
    const active = this.isAdminSessionActive();
    if (active) {
      pill.innerHTML = `
        <span style="font-size:0.9rem;">👑</span>
        <span>${isSi ? 'Super Admin Unlocked' : 'Super Admin Mode'}</span>
        <span style="font-size:0.7rem; opacity:0.8; margin-left:4px;">[Lock]</span>
      `;
      pill.style.background = 'rgba(234, 179, 8, 0.18)';
      pill.style.color = '#fbbf24';
      pill.style.borderColor = 'rgba(234, 179, 8, 0.45)';
      pill.style.boxShadow = '0 0 12px rgba(234, 179, 8, 0.3)';
      pill.title = isSi ? 'Admin Mode අගුලු දැමීමට ඔබන්න' : 'Click to lock Admin Mode';
    } else {
      pill.innerHTML = `
        <span style="font-size:0.9rem;">👑</span>
        <span>${isSi ? 'Super Admin' : 'Super Admin'}</span>
        <span style="font-size:0.7rem; opacity:0.75; margin-left:4px;">[Unlock]</span>
      `;
      pill.style.background = 'rgba(14, 24, 52, 0.7)';
      pill.style.color = 'var(--text-secondary)';
      pill.style.borderColor = 'var(--border-glass)';
      pill.style.boxShadow = 'none';
      pill.title = isSi ? 'Admin PIN ඇතුළත් කර අගුලු හරින්න' : 'Click to unlock with Admin PIN';
    }
  },

  showAdminPasswordModal(onSuccess, title = null, options = {}) {
    const isSi = I18N.currentLang === 'si';
    const opts = (options && typeof options === 'object') ? options : {};
    const forcePin = !!opts.forcePin;
    const grantSession = (opts.grantSession !== false);

    if (!forcePin && this.isAdminSessionActive()) {
      if (typeof onSuccess === 'function') onSuccess();
      return;
    }

    const modalTitle = title || (isSi ? '🔐 Admin PIN අංකය ඇතුළත් කරන්න' : '🔐 Enter Admin PIN');
    const modalSubtitle = opts.subtitle || (forcePin
      ? (isSi ? 'සෑම ෆයිල් එකක්ම මකා දැමීමට Admin PIN අංකය වෙන වෙනම ඇතුළත් කළ යුතුය:' : 'Per-file authorization required. Enter 4-Digit Admin PIN to delete this file:')
      : (isSi ? 'පැරණි දත්ත ආරක්ෂා කර ඇති බැවින් මෙම ක්‍රියාව සඳහා Admin PIN අංකය ඇතුළත් කරන්න:' : 'Enter 4-Digit Admin PIN to confirm this protected action:'));

    const pinPadHtml = `
      <div style="text-align:center; padding:6px 0;">
        <div style="font-size:0.88rem; color:var(--text-secondary); margin-bottom:14px; line-height:1.5;">
          ${modalSubtitle}
        </div>

        <!-- PIN Dots Display -->
        <div style="display:flex; justify-content:center; gap:14px; margin-bottom:14px;">
          <input type="password" id="adminPinHiddenInput" maxlength="4" style="position:absolute; opacity:0; pointer-events:none;" autofocus>
          <div class="pin-dot" id="pindot_1" style="width:18px; height:18px; border-radius:50%; border:2px solid var(--accent-cyan); background:transparent; transition:all 0.2s;"></div>
          <div class="pin-dot" id="pindot_2" style="width:18px; height:18px; border-radius:50%; border:2px solid var(--accent-cyan); background:transparent; transition:all 0.2s;"></div>
          <div class="pin-dot" id="pindot_3" style="width:18px; height:18px; border-radius:50%; border:2px solid var(--accent-cyan); background:transparent; transition:all 0.2s;"></div>
          <div class="pin-dot" id="pindot_4" style="width:18px; height:18px; border-radius:50%; border:2px solid var(--accent-cyan); background:transparent; transition:all 0.2s;"></div>
        </div>

        <div id="pinErrorMsg" style="color:var(--accent-red); font-size:0.82rem; font-weight:700; height:18px; margin-bottom:12px;"></div>

        <!-- Touch / Click PIN Keypad -->
        <div style="display:grid; grid-template-columns: repeat(3, 1fr); gap:10px; max-width:240px; margin:0 auto 10px auto;">
          <button type="button" class="btn btn-ghost pin-pad-key" onclick="App.onPinPadKey('1')">1</button>
          <button type="button" class="btn btn-ghost pin-pad-key" onclick="App.onPinPadKey('2')">2</button>
          <button type="button" class="btn btn-ghost pin-pad-key" onclick="App.onPinPadKey('3')">3</button>
          <button type="button" class="btn btn-ghost pin-pad-key" onclick="App.onPinPadKey('4')">4</button>
          <button type="button" class="btn btn-ghost pin-pad-key" onclick="App.onPinPadKey('5')">5</button>
          <button type="button" class="btn btn-ghost pin-pad-key" onclick="App.onPinPadKey('6')">6</button>
          <button type="button" class="btn btn-ghost pin-pad-key" onclick="App.onPinPadKey('7')">7</button>
          <button type="button" class="btn btn-ghost pin-pad-key" onclick="App.onPinPadKey('8')">8</button>
          <button type="button" class="btn btn-ghost pin-pad-key" onclick="App.onPinPadKey('9')">9</button>
          <button type="button" class="btn btn-ghost pin-pad-key" onclick="App.onPinPadClear()" style="font-size:0.85rem; color:var(--text-muted);">C</button>
          <button type="button" class="btn btn-ghost pin-pad-key" onclick="App.onPinPadKey('0')">0</button>
          <button type="button" class="btn btn-ghost pin-pad-key" onclick="App.onPinPadBackspace()">⌫</button>
        </div>
      </div>
    `;

    this._currentPinCallback = onSuccess;
    this._currentPinGrantSession = grantSession;
    this._currentPinEntered = '';

    this.showModal(
      modalTitle,
      pinPadHtml,
      [
        { text: isSi ? 'අවලංගුයි' : 'Cancel', class: 'btn-ghost', onClick: () => this.closeModal() }
      ]
    );

    setTimeout(() => {
      const inp = document.getElementById('adminPinHiddenInput');
      if (inp) {
        inp.focus();
        inp.oninput = () => {
          this._currentPinEntered = (inp.value || '').replace(/\D/g, '').slice(0, 4);
          this.updatePinDotsUI();
          if (this._currentPinEntered.length === 4) {
            this.verifyEnteredPin();
          }
        };
      }
    }, 100);
  },

  onPinPadKey(num) {
    if (!this._currentPinEntered) this._currentPinEntered = '';
    if (this._currentPinEntered.length < 4) {
      this._currentPinEntered += num;
      this.updatePinDotsUI();
      if (this._currentPinEntered.length === 4) {
        this.verifyEnteredPin();
      }
    }
  },

  onPinPadBackspace() {
    if (this._currentPinEntered && this._currentPinEntered.length > 0) {
      this._currentPinEntered = this._currentPinEntered.slice(0, -1);
      this.updatePinDotsUI();
    }
  },

  onPinPadClear() {
    this._currentPinEntered = '';
    this.updatePinDotsUI();
    const err = document.getElementById('pinErrorMsg');
    if (err) err.textContent = '';
  },

  updatePinDotsUI() {
    const len = (this._currentPinEntered || '').length;
    for (let i = 1; i <= 4; i++) {
      const dot = document.getElementById(`pindot_${i}`);
      if (dot) {
        if (i <= len) {
          dot.classList.add('filled');
          dot.style.background = '#00f2fe';
          dot.style.boxShadow = '0 0 10px #00f2fe';
        } else {
          dot.classList.remove('filled');
          dot.style.background = 'transparent';
          dot.style.boxShadow = 'none';
        }
      }
    }
  },

  verifyEnteredPin() {
    const isSi = I18N.currentLang === 'si';
    const adminPin = DB.getAdminPin ? DB.getAdminPin() : '1234';
    if (this._currentPinEntered === adminPin) {
      if (this._currentPinGrantSession !== false) {
        // 30-minute unlocked admin session (only when explicitly granting session)
        this.adminSessionExpires = Date.now() + 30 * 60 * 1000;
      }
      this.closeModal();
      this.updateAdminSecurityUI();
      this.showToast(isSi ? '✅ Admin PIN තහවුරු විය!' : '✅ Admin PIN Verified!', 'success');
      if (typeof this._currentPinCallback === 'function') {
        const cb = this._currentPinCallback;
        this._currentPinCallback = null;
        cb();
      }
    } else {
      const err = document.getElementById('pinErrorMsg');
      if (err) {
        err.textContent = isSi ? '❌ වැරදි PIN අංකයකි! නැවත උත්සාහ කරන්න.' : '❌ Incorrect PIN! Try again.';
      }
      setTimeout(() => {
        this.onPinPadClear();
      }, 500);
    }
  },

  // ================================================================
  // REPORTS
  // ================================================================
  setupReportsPage() {
    const today = DB.getTodayDate();
    const weekAgo = new Date();
    weekAgo.setDate(weekAgo.getDate() - 7);
    const startEl = document.getElementById('reportStartDate');
    const endEl = document.getElementById('reportEndDate');
    const presetEl = document.getElementById('reportPresetFilter');
    const filterBtn = document.getElementById('reportFilterBtn');
    if (startEl) startEl.value = DB._localDateStr(weekAgo);
    if (endEl) endEl.value = today;

    if (presetEl) presetEl.addEventListener('change', (e) => {
        const val = e.target.value;
        const startInput = document.getElementById('reportStartDate');
        const endInput = document.getElementById('reportEndDate');
        const now = new Date();
        
        endInput.value = DB.getTodayDate();

        if (val === 'today') {
            startInput.value = DB.getTodayDate();
        } else if (val === 'yesterday') {
            const yest = new Date();
            yest.setDate(yest.getDate() - 1);
            startInput.value = DB._localDateStr(yest);
            endInput.value = startInput.value;
        } else if (val === 'thisWeek') {
            const week = new Date();
            week.setDate(week.getDate() - 7);
            startInput.value = DB._localDateStr(week);
        } else if (val === 'thisMonth') {
            const month = new Date();
            month.setDate(1);
            startInput.value = DB._localDateStr(month);
        } else if (val === 'thisYear') {
            const year = new Date();
            year.setMonth(0, 1);
            startInput.value = DB._localDateStr(year);
        } else if (val === 'last3Months') {
            const month3 = new Date();
            month3.setMonth(month3.getMonth() - 3);
            startInput.value = DB._localDateStr(month3);
        } else if (val === 'allTime') {
            startInput.value = '2000-01-01';
        }
    });

    if (filterBtn) filterBtn.addEventListener('click', () => this.generateReport());
  },

  generateReport() {
    const shopId = DB.getActiveShopId();
    const container = document.getElementById('reportResults');

    if (!shopId) {
      container.innerHTML = `<div class="empty-state"><div class="empty-icon">📈</div><div class="empty-text">${I18N.currentLang === 'si' ? 'කරුණාකර සාප්පුවක් තෝරන්න' : 'Please select a shop'}</div></div>`;
      return;
    }

    const startDate = document.getElementById('reportStartDate').value;
    const endDate = document.getElementById('reportEndDate').value;

    if (!startDate || !endDate) {
      this.showToast(I18N.currentLang === 'si' ? 'කරුණාකර dates select කරන්න' : 'Please select date range', 'error');
      return;
    }

    const updates = DB.getDateRange(shopId, startDate, endDate);

    if (updates.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">📊</div>
          <div class="empty-text">${I18N.currentLang === 'si' ? 'තෝරාගත් කාල සීමාවට දත්ත නැත' : 'No data in selected date range'}</div>
        </div>
      `;
      return;
    }

    // Sort chronologically (oldest to newest)
    const sorted = [...updates].sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
    const firstUpdate = sorted[0];
    const lastUpdate = sorted[sorted.length - 1];

    const baseline = DB.getLastUpdateBefore(shopId, firstUpdate.timestamp);
    const openingVals = baseline ? DB.extractValues(baseline) : DB.extractValues(firstUpdate);
    const closingVals = DB.extractValues(lastUpdate);

    let creditsTotal = 0;
    let routersTotal = 0;
    let topupsTotal = 0;
    sorted.forEach(u => {
      creditsTotal += u.adjustments?.creditsTotal || 0;
      routersTotal += u.adjustments?.routersTotal || 0;
      topupsTotal += u.adjustments?.topupsTotal || 0;
    });

    const simNet = closingVals.simTotal - openingVals.simTotal;
    const bankNet = closingVals.bankTotal - openingVals.bankTotal;
    const cashNet = closingVals.totalCash - openingVals.totalCash;

    // True Net Operating Profit / Loss over the date range
    // v71: sum of each update's ledger-adjusted result (credits, rep credits, top-ups handled once)
    let netProfitLoss = (closingVals.totalCapital + creditsTotal) - (openingVals.totalCapital + topupsTotal);
    const plr = DB.getPLForRange ? DB.getPLForRange(shopId, startDate, endDate) : null;
    if (plr) netProfitLoss = plr.net;
    const rRouter = plr ? plr.routerExpense : routersTotal;
    const rOther = plr ? plr.otherExpenses : 0;
    const rOwner = plr ? plr.ownerWithdrawals : 0;
    const rTrading = plr ? plr.tradingResult : netProfitLoss + rRouter;
    const netType = Math.abs(netProfitLoss) < 1 ? 'neutral' : (netProfitLoss > 0 ? 'profit' : 'loss');

    // Get unique dates
    const uniqueDates = [...new Set(updates.map(u => u.date))].sort();

    container.innerHTML = `
      <!-- Overall Summary -->
      <div class="card overall-card ${netType === 'profit' ? 'profit-card' : netType === 'loss' ? 'loss-card' : 'neutral-card'}" style="margin-bottom:20px;">
        <div class="overall-label">📊 ${DB.formatDate(startDate)} - ${DB.formatDate(endDate)}</div>
        <div class="overall-value ${netType}">${netProfitLoss >= 0 ? '+' : ''}${DB.formatCurrency(netProfitLoss)}</div>
        <div class="overall-type" style="color:var(--accent-${netType === 'profit' ? 'green' : netType === 'loss' ? 'red' : 'text-muted'});">
          ${netType === 'profit' ? '✅ ' + (I18N.t('profit') || 'PROFIT (ලාභ)') : netType === 'loss' ? '❌ ' + (I18N.t('loss') || 'LOSS (අලාභ)') : '➖ ' + (I18N.t('neutral') || 'BREAK EVEN')}
        </div>
        ${(rRouter > 0 || rOther > 0 || rOwner > 0) ? `
        <div style="margin-top:12px; padding-top:10px; border-top:1px dashed var(--border-glass); font-size:0.85rem; line-height:1.7; text-align:left; max-width:420px; margin-left:auto; margin-right:auto;">
          <div style="display:flex; justify-content:space-between;"><span>🔄 Reload ලාභය (වියදම්වලට පෙර)</span><strong>${rTrading >= 0 ? '+' : ''}${DB.formatCurrency(rTrading)}</strong></div>
          ${rRouter > 0 ? `<div style="display:flex; justify-content:space-between;"><span>📡 Router වියදම (Expense)</span><strong style="color:var(--accent-gold);">-${DB.formatCurrency(rRouter)}</strong></div>` : ''}
          ${rOther > 0 ? `<div style="display:flex; justify-content:space-between;"><span>🧾 වෙනත් වියදම් (Reload ශේෂයෙන්)</span><strong>-${DB.formatCurrency(rOther)}</strong></div>` : ''}
          <div style="display:flex; justify-content:space-between; border-top:1px solid var(--border-glass); margin-top:4px; padding-top:4px;"><span>✅ ශුද්ධ ලාභය</span><strong>${netProfitLoss >= 0 ? '+' : ''}${DB.formatCurrency(netProfitLoss)}</strong></div>
          ${rOwner > 0 ? `<div style="display:flex; justify-content:space-between; color:var(--text-muted); font-size:0.78rem;"><span>👤 Owner ට ගත් මුදල් (අලාභයක් නොවේ)</span><span>${DB.formatCurrency(rOwner)}</span></div>` : ''}
        </div>` : ''}
      </div>

      <!-- 3 Asset Pillars + Activity Breakdown -->
      <div class="summary-grid" style="grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 14px;">
        <!-- SIMs Float Card -->
        <div class="card accent-blue" style="box-sizing:border-box; overflow:hidden; display:flex; flex-direction:column; justify-content:space-between; padding:14px 16px;">
          <div class="card-header" style="margin-bottom:8px; display:flex; justify-content:space-between; align-items:center;">
            <span class="card-title" style="font-weight:800; font-size:0.92rem; display:flex; align-items:center; gap:6px;">
              <span>📱</span> <span>SIMs Balance Shift</span>
            </span>
            <span style="font-size:0.7rem; font-weight:800; padding:2px 8px; border-radius:12px; background:rgba(59,130,246,0.12); color:var(--accent-blue);">SIMs Float</span>
          </div>
          <div style="margin-bottom:10px;">
            <div style="font-size:0.7rem; font-weight:700; text-transform:uppercase; letter-spacing:0.5px; color:var(--text-muted); margin-bottom:2px;">Net Float Movement</div>
            <div style="font-size:1.35rem; font-weight:900; color:var(--accent-blue); line-height:1.2; word-break:break-all;">
              ${simNet >= 0 ? '+' : ''}${DB.formatCurrency(simNet)}
            </div>
          </div>
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px; padding:8px 10px; background:rgba(0,0,0,0.03); border:1px solid var(--border-glass); border-radius:var(--radius-sm);">
            <div style="min-width:0; overflow:hidden;">
              <div style="font-size:0.68rem; color:var(--text-muted); font-weight:700;">Opening SIMs</div>
              <div style="font-size:0.85rem; font-weight:800; color:var(--text-primary); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
                ${DB.formatCurrency(openingVals.simTotal)}
              </div>
            </div>
            <div style="min-width:0; overflow:hidden;">
              <div style="font-size:0.68rem; color:var(--text-muted); font-weight:700;">Closing SIMs</div>
              <div style="font-size:0.85rem; font-weight:800; color:var(--accent-blue); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
                ${DB.formatCurrency(closingVals.simTotal)}
              </div>
            </div>
          </div>
        </div>

        <!-- Bank Balance Card -->
        <div class="card accent-purple" style="box-sizing:border-box; overflow:hidden; display:flex; flex-direction:column; justify-content:space-between; padding:14px 16px;">
          <div class="card-header" style="margin-bottom:8px; display:flex; justify-content:space-between; align-items:center;">
            <span class="card-title" style="font-weight:800; font-size:0.92rem; display:flex; align-items:center; gap:6px;">
              <span>🏦</span> <span>Bank Accounts Shift</span>
            </span>
            <span style="font-size:0.7rem; font-weight:800; padding:2px 8px; border-radius:12px; background:rgba(139,92,246,0.12); color:var(--accent-purple);">Bank</span>
          </div>
          <div style="margin-bottom:10px;">
            <div style="font-size:0.7rem; font-weight:700; text-transform:uppercase; letter-spacing:0.5px; color:var(--text-muted); margin-bottom:2px;">Net Bank Movement</div>
            <div style="font-size:1.35rem; font-weight:900; color:var(--accent-purple); line-height:1.2; word-break:break-all;">
              ${bankNet >= 0 ? '+' : ''}${DB.formatCurrency(bankNet)}
            </div>
          </div>
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px; padding:8px 10px; background:rgba(0,0,0,0.03); border:1px solid var(--border-glass); border-radius:var(--radius-sm);">
            <div style="min-width:0; overflow:hidden;">
              <div style="font-size:0.68rem; color:var(--text-muted); font-weight:700;">Opening Bank</div>
              <div style="font-size:0.85rem; font-weight:800; color:var(--text-primary); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
                ${DB.formatCurrency(openingVals.bankTotal)}
              </div>
            </div>
            <div style="min-width:0; overflow:hidden;">
              <div style="font-size:0.68rem; color:var(--text-muted); font-weight:700;">Closing Bank</div>
              <div style="font-size:0.85rem; font-weight:800; color:var(--accent-purple); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
                ${DB.formatCurrency(closingVals.bankTotal)}
              </div>
            </div>
          </div>
        </div>

        <!-- Cash in Drawer Card -->
        <div class="card accent-yellow" style="box-sizing:border-box; overflow:hidden; display:flex; flex-direction:column; justify-content:space-between; padding:14px 16px;">
          <div class="card-header" style="margin-bottom:8px; display:flex; justify-content:space-between; align-items:center;">
            <span class="card-title" style="font-weight:800; font-size:0.92rem; display:flex; align-items:center; gap:6px;">
              <span>💵</span> <span>Cash Drawer Shift</span>
            </span>
            <span style="font-size:0.7rem; font-weight:800; padding:2px 8px; border-radius:12px; background:rgba(245,158,11,0.12); color:var(--accent-gold);">Drawer Cash</span>
          </div>
          <div style="margin-bottom:10px;">
            <div style="font-size:0.7rem; font-weight:700; text-transform:uppercase; letter-spacing:0.5px; color:var(--text-muted); margin-bottom:2px;">Net Cash Movement</div>
            <div style="font-size:1.35rem; font-weight:900; color:var(--accent-gold); line-height:1.2; word-break:break-all;">
              ${cashNet >= 0 ? '+' : ''}${DB.formatCurrency(cashNet)}
            </div>
          </div>
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px; padding:8px 10px; background:rgba(0,0,0,0.03); border:1px solid var(--border-glass); border-radius:var(--radius-sm);">
            <div style="min-width:0; overflow:hidden;">
              <div style="font-size:0.68rem; color:var(--text-muted); font-weight:700;">Opening Cash</div>
              <div style="font-size:0.85rem; font-weight:800; color:var(--text-primary); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
                ${DB.formatCurrency(openingVals.totalCash)}
              </div>
            </div>
            <div style="min-width:0; overflow:hidden;">
              <div style="font-size:0.68rem; color:var(--text-muted); font-weight:700;">Closing Cash</div>
              <div style="font-size:0.85rem; font-weight:800; color:var(--accent-gold); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
                ${DB.formatCurrency(closingVals.totalCash)}
              </div>
            </div>
          </div>
        </div>

        <!-- Total Activity Card -->
        <div class="card accent-green" style="box-sizing:border-box; overflow:hidden; display:flex; flex-direction:column; justify-content:space-between; padding:14px 16px;">
          <div class="card-header" style="margin-bottom:8px; display:flex; justify-content:space-between; align-items:center;">
            <span class="card-title" style="font-weight:800; font-size:0.92rem; display:flex; align-items:center; gap:6px;">
              <span>📌</span> <span>${I18N.t('stat_total_updates') || 'Activity'}</span>
            </span>
            <span style="font-size:0.7rem; font-weight:800; padding:2px 8px; border-radius:12px; background:rgba(16,185,129,0.12); color:var(--accent-green);">Summary</span>
          </div>
          <div style="margin-bottom:10px;">
            <div style="font-size:0.7rem; font-weight:700; text-transform:uppercase; letter-spacing:0.5px; color:var(--text-muted); margin-bottom:2px;">Total Capital Shift</div>
            <div style="font-size:1.35rem; font-weight:900; color:var(--accent-${netType === 'profit' ? 'green' : netType === 'loss' ? 'red' : 'text-muted'}); line-height:1.2;">
              ${(closingVals.totalCapital - openingVals.totalCapital) >= 0 ? '+' : ''}${DB.formatCurrency(closingVals.totalCapital - openingVals.totalCapital)}
            </div>
          </div>
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px; padding:8px 10px; background:rgba(0,0,0,0.03); border:1px solid var(--border-glass); border-radius:var(--radius-sm);">
            <div>
              <div style="font-size:0.68rem; color:var(--text-muted); font-weight:700;">Updates</div>
              <div style="font-weight:800; font-size:0.95rem; color:var(--text-primary);">${updates.length}</div>
            </div>
            <div>
              <div style="font-size:0.68rem; color:var(--text-muted); font-weight:700;">Active Days</div>
              <div style="font-weight:800; font-size:0.95rem; color:var(--text-primary);">${uniqueDates.length} Days</div>
            </div>
          </div>
        </div>
      </div>

      <!-- Chart Breakdown -->
      <div class="card" style="margin-top:20px; padding: 10px;">
        <div class="card-header" style="margin-bottom: 10px;">
          <span class="card-title">📈 ${I18N.currentLang === 'si' ? 'Profit/Loss Chart (ලාභ/අලාභ ප්‍රස්ථාරය)' : 'Profit/Loss Chart'}</span>
        </div>
        <div style="width: 100%; height: 300px; position: relative;">
          <canvas id="reportChart"></canvas>
        </div>
      </div>

      <!-- Daily Details -->
      <div class="card" style="margin-top:20px;">
        <div class="card-header">
          <span class="card-title">📅 Daily Breakdown</span>
        </div>
        <div style="overflow-x:auto;">
          <table style="width:100%;border-collapse:collapse;font-size:0.85rem;">
            <thead>
              <tr style="border-bottom:1px solid var(--border-glass);">
                <th style="text-align:left;padding:10px;color:var(--text-muted);font-weight:600;">Date</th>
                <th style="text-align:right;padding:10px;color:var(--text-muted);font-weight:600;">Updates</th>
                <th style="text-align:right;padding:10px;color:var(--text-muted);font-weight:600;">🔄 Reload Total</th>
                <th style="text-align:right;padding:10px;color:var(--text-muted);font-weight:600;">🏦 Bank Total</th>
                <th style="text-align:right;padding:10px;color:var(--text-muted);font-weight:600;">💵 Cash Drawer</th>
                <th style="text-align:right;padding:10px;color:var(--text-muted);font-weight:600;">💰 Total Capital</th>
                <th style="text-align:right;padding:10px;color:var(--text-muted);font-weight:600;">P/L</th>
              </tr>
            </thead>
            <tbody>
              ${uniqueDates.map(date => {
                const dayUpdates = updates.filter(u => u.date === date);
                const lastDayUpdate = dayUpdates[0]; // already sorted newest first
                const vals = DB.extractValues(lastDayUpdate);
                let dayPL = 0;
                dayUpdates.forEach(u => {
                  if (u.comparison && !u.comparison.isFirst) {
                    dayPL += u.comparison.overall.diff;
                  }
                });
                const dayType = dayPL > 0 ? 'profit' : dayPL < 0 ? 'loss' : 'neutral';

                return `
                  <tr style="border-bottom:1px solid var(--border-glass);">
                    <td style="padding:10px;">${DB.formatDate(date)}</td>
                    <td style="padding:10px;text-align:right;">${dayUpdates.length}</td>
                    <td style="padding:10px;text-align:right;font-weight:600;">${DB.formatCurrency(vals.reloadTotal)}</td>
                    <td style="padding:10px;text-align:right;font-weight:600;">${DB.formatCurrency(vals.bankTotal)}</td>
                    <td style="padding:10px;text-align:right;font-weight:600;">${DB.formatCurrency(vals.totalCash)}</td>
                    <td style="padding:10px;text-align:right;font-weight:700;color:var(--accent-green);">${DB.formatCurrency(vals.totalCapital)}</td>
                    <td style="padding:10px;text-align:right;font-weight:800;color:var(--accent-${dayType === 'profit' ? 'green' : dayType === 'loss' ? 'red' : 'text-muted'});">
                      ${dayPL >= 0 ? '+' : ''}${DB.formatCurrency(dayPL)}
                    </td>
                  </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    const chartLabels = uniqueDates.map(d => DB.formatDate(d));
    const chartDataProfit = [];
    const chartDataLoss = [];

    uniqueDates.forEach(date => {
      let dailyProfit = 0;
      let dailyLoss = 0;
      const dayUpdates = updates.filter(u => u.date === date);
      dayUpdates.forEach(u => {
        if (u.comparison && !u.comparison.isFirst) {
          const diff = u.comparison.overall.diff;
          if (diff > 0) dailyProfit += diff;
          else dailyLoss += Math.abs(diff);
        }
      });
      chartDataProfit.push(dailyProfit);
      chartDataLoss.push(dailyLoss);
    });

    if (window.reportChartInstance) {
      window.reportChartInstance.destroy();
      window.reportChartInstance = null;
    }
    const chartCanvas = document.getElementById('reportChart');
    if (chartCanvas && window.Chart) {
      const ctx = chartCanvas.getContext('2d');
      const profitGrad = ctx.createLinearGradient(0, 0, 0, 300);
      profitGrad.addColorStop(0, 'rgba(0, 242, 254, 0.85)');
      profitGrad.addColorStop(1, 'rgba(16, 185, 129, 0.35)');

      const lossGrad = ctx.createLinearGradient(0, 0, 0, 300);
      lossGrad.addColorStop(0, 'rgba(244, 63, 94, 0.85)');
      lossGrad.addColorStop(1, 'rgba(255, 51, 102, 0.35)');

      window.reportChartInstance = new window.Chart(ctx, {
        type: 'bar',
        data: {
          labels: chartLabels,
          datasets: [
            {
              label: I18N.currentLang === 'si' ? 'Profit (ලාභ)' : 'Profit',
              data: chartDataProfit,
              backgroundColor: profitGrad,
              borderColor: '#00f2fe',
              borderWidth: 1.5,
              borderRadius: 6
            },
            {
              label: I18N.currentLang === 'si' ? 'Loss (අලාභ)' : 'Loss',
              data: chartDataLoss,
              backgroundColor: lossGrad,
              borderColor: '#f43f5e',
              borderWidth: 1.5,
              borderRadius: 6
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: {
              labels: {
                color: '#94a3b8',
                font: { family: "'Inter', sans-serif", size: 12, weight: '600' },
                usePointStyle: true,
                pointStyle: 'circle'
              }
            },
            tooltip: {
              backgroundColor: 'rgba(11, 20, 44, 0.95)',
              titleColor: '#00f2fe',
              bodyColor: '#f8fafc',
              borderColor: 'rgba(0, 242, 254, 0.4)',
              borderWidth: 1,
              padding: 10,
              cornerRadius: 8,
              callbacks: {
                label: function(context) {
                  return ` ${context.dataset.label}: Rs. ${Number(context.raw || 0).toLocaleString()}`;
                }
              }
            }
          },
          scales: {
            x: {
              grid: { color: 'rgba(56, 189, 248, 0.06)', drawBorder: false },
              ticks: { color: '#64748b', font: { size: 11 } }
            },
            y: {
              beginAtZero: true,
              grid: { color: 'rgba(56, 189, 248, 0.08)', drawBorder: false },
              ticks: {
                color: '#64748b',
                font: { size: 11 },
                callback: function(val) {
                  if (val >= 1000) return 'Rs.' + (val / 1000).toFixed(0) + 'k';
                  return 'Rs.' + val;
                }
              }
            }
          }
        }
      });
    }
  },

  // ================================================================
  // V14 CASH DENOMINATION COUNTER (මුදල් නෝට්ටු කවුන්ටරය)
  // ================================================================
  openDenominationModal(targetInputIdOrFn, initialDenoms = null) {
    this.currentDenomTarget = targetInputIdOrFn;
    let counts = initialDenoms;
    if (!counts) {
      if (typeof targetInputIdOrFn === 'string' && targetInputIdOrFn === 'reloadCashInput' && this.lastReloadDenominations) {
        counts = this.lastReloadDenominations;
      } else if (typeof targetInputIdOrFn === 'string' && targetInputIdOrFn === 'reloadHubCashInput' && this.lastHubDenominations) {
        counts = this.lastHubDenominations;
      } else if (typeof targetInputIdOrFn === 'function') {
        counts = this.lastShiftDenominations || null;
      }
      if (!counts) {
        counts = { n5000: 0, n2000: 0, n1000: 0, n500: 0, n100: 0, n50: 0, n20: 0, n10: 0, coins: 0 };
      }
    }
    this.currentDenoms = { ...counts };

    const denomsConfig = [
      { key: 'n5000', val: 5000, label: 'Rs. 5,000', icon: '💵' },
      { key: 'n2000', val: 2000, label: 'Rs. 2,000', icon: '💵' },
      { key: 'n1000', val: 1000, label: 'Rs. 1,000', icon: '💵' },
      { key: 'n500',  val: 500,  label: 'Rs. 500',   icon: '💵' },
      { key: 'n100',  val: 100,  label: 'Rs. 100',   icon: '💵' },
      { key: 'n50',   val: 50,   label: 'Rs. 50',    icon: '💵' },
      { key: 'n20',   val: 20,   label: 'Rs. 20',    icon: '💵' },
      { key: 'n10',   val: 10,   label: 'Rs. 10',    icon: '💵' },
      { key: 'coins', val: 1,    label: I18N.t('denom_coins') || 'Coins / Small Change', icon: '🪙', isDirect: true }
    ];

    let rowsHtml = '';
    denomsConfig.forEach(d => {
      const cnt = this.currentDenoms[d.key] || 0;
      const sub = d.isDirect ? cnt : cnt * d.val;
      rowsHtml += `
        <div class="denom-row" data-key="${d.key}">
          <div class="denom-label"><span>${d.icon}</span> <span>${d.label}</span></div>
          <div class="denom-stepper">
            ${!d.isDirect ? `<button type="button" class="denom-btn-step" onclick="App.stepDenom('${d.key}', -1)">-</button>` : ''}
            <input type="number" min="0" step="1" class="denom-count-input" id="denom_${d.key}" value="${cnt}" oninput="App.updateDenomCount('${d.key}', this.value)">
            ${!d.isDirect ? `<button type="button" class="denom-btn-step" onclick="App.stepDenom('${d.key}', 1)">+</button>` : ''}
          </div>
          <div class="denom-subtotal" id="denom_sub_${d.key}">${DB.formatCurrency(sub)}</div>
        </div>
      `;
    });

    const bodyHtml = `
      <div class="denom-calculator">
        <div style="font-size:0.85rem; color:var(--text-secondary); margin-bottom:8px;">
          ${I18N.t('denom_title') || 'Enter note & coin counts directly without manual calculation'}:
        </div>
        <div class="denom-grid">
          ${rowsHtml}
        </div>
        <div class="denom-total-bar">
          <div class="total-title">${I18N.t('denom_total') || 'Total Cash Counted'}:</div>
          <div class="total-sum" id="denomGrandTotal">Rs.0.00</div>
        </div>
      </div>
    `;

    this.showSubModal(
      `🧮 ${I18N.t('denom_title') || 'Cash Denomination Counter'}`,
      bodyHtml,
      `
        <button type="button" class="btn btn-ghost" onclick="App.closeSubModal()">${I18N.t('btn_cancel') || 'Cancel'}</button>
        <button type="button" class="btn btn-secondary" onclick="App.resetDenoms()">${I18N.t('denom_reset') || '🔄 Reset'}</button>
        <button type="button" class="btn btn-primary" onclick="App.applyDenominationTotal()" style="background:#16a34a; border-color:#16a34a; color:#fff; font-weight:800;">${I18N.t('denom_apply') || '✅ Apply to Cash Drawer'}</button>
      `
    );

    this.recalcDenomTotal();
  },

  stepDenom(key, delta) {
    if (!this.currentDenoms) return;
    const cur = parseInt(this.currentDenoms[key] || 0, 10);
    const nxt = Math.max(0, cur + delta);
    this.currentDenoms[key] = nxt;
    const inp = document.getElementById(`denom_${key}`);
    if (inp) inp.value = nxt;
    this.recalcDenomTotal();
  },

  updateDenomCount(key, value) {
    if (!this.currentDenoms) return;
    const val = parseFloat(value) || 0;
    this.currentDenoms[key] = Math.max(0, val);
    this.recalcDenomTotal();
  },

  resetDenoms() {
    if (!this.currentDenoms) return;
    Object.keys(this.currentDenoms).forEach(k => {
      this.currentDenoms[k] = 0;
      const inp = document.getElementById(`denom_${k}`);
      if (inp) inp.value = 0;
    });
    this.recalcDenomTotal();
  },

  recalcDenomTotal() {
    if (!this.currentDenoms) return 0;
    const multipliers = {
      n5000: 5000, n2000: 2000, n1000: 1000, n500: 500, n100: 100, n50: 50, n20: 20, n10: 10, coins: 1
    };
    let total = 0;
    Object.keys(multipliers).forEach(k => {
      const count = parseFloat(this.currentDenoms[k]) || 0;
      const sub = count * multipliers[k];
      total += sub;
      const subEl = document.getElementById(`denom_sub_${k}`);
      if (subEl) subEl.textContent = DB.formatCurrency(sub);
    });
    const gtEl = document.getElementById('denomGrandTotal');
    if (gtEl) gtEl.textContent = DB.formatCurrency(total);
    return total;
  },

  applyDenominationTotal() {
    const total = this.recalcDenomTotal();
    const denomsCopy = { ...this.currentDenoms };
    if (typeof this.currentDenomTarget === 'function') {
      this.currentDenomTarget(total, denomsCopy);
    } else if (typeof this.currentDenomTarget === 'string') {
      const inp = document.getElementById(this.currentDenomTarget);
      if (inp) {
        inp.value = total;
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        inp.dispatchEvent(new Event('change', { bubbles: true }));
      }
      if (this.currentDenomTarget === 'reloadCashInput') {
        this.lastReloadDenominations = denomsCopy;
        this.renderDenomsSummaryChip(denomsCopy, 'countedDenomsSummary');
      } else if (this.currentDenomTarget === 'reloadHubCashInput') {
        this.lastHubDenominations = denomsCopy;
        this.renderDenomsSummaryChip(denomsCopy, 'countedHubDenomsSummary');
      }
    }
    this.closeSubModal();
    this.showToast(`✅ Cash count applied: ${DB.formatCurrency(total)}`, 'success');
  },

  renderDenomsSummaryChip(denoms, targetId = 'countedDenomsSummary') {
    const el = document.getElementById(targetId);
    if (!el) return;
    if (!denoms) {
      el.innerHTML = '';
      return;
    }
    const parts = DB.formatDenominationsText(denoms, false);
    if (parts.length > 0) {
      const isBlue = targetId.includes('Hub') || targetId.includes('hub');
      const color = isBlue ? 'var(--accent-blue)' : 'var(--accent-gold)';
      const bg = isBlue ? 'rgba(59,130,246,0.15)' : 'rgba(245,158,11,0.15)';
      const border = isBlue ? 'rgba(59,130,246,0.35)' : 'rgba(245,158,11,0.35)';
      el.innerHTML = `<span style="display:inline-flex; align-items:center; gap:4px; padding:3px 9px; border-radius:6px; background:${bg}; border:1px solid ${border}; color:${color}; font-size:0.78rem; font-weight:700;">🧮 ${parts.join(', ')}</span>`;
    } else {
      el.innerHTML = '';
    }
  },

  openDenominationModalForBankRow(rowId) {
    const row = document.getElementById(rowId);
    if (!row) return;
    const cashInput = row.querySelector('.bank-cash-input');
    if (!cashInput) return;
    const initialDenoms = row._denominations || null;
    this.openDenominationModal((total, denoms) => {
      cashInput.value = total;
      row._denominations = denoms;
      const chip = row.querySelector('.bank-row-denom-chip');
      if (chip) {
        const parts = DB.formatDenominationsText(denoms, false);
        chip.textContent = parts.length > 0 ? '🧮 ' + parts.join(', ') : '';
      }
      cashInput.dispatchEvent(new Event('input', { bubbles: true }));
      cashInput.dispatchEvent(new Event('change', { bubbles: true }));
    }, initialDenoms);
  },

  // ================================================================
  // V14 SHIFTS & SALES TALLY (හවස් සමරි & POS TALLY)
  // ================================================================
  setupShiftsPage() {
    const dateInput = document.getElementById('shiftDateFilter');
    if (dateInput) {
      dateInput.value = DB.getTodayDate();
      dateInput.addEventListener('change', () => {
        this.shiftDateFilter = dateInput.value;
        this.renderShiftsPage();
      });
    }

    const shopSelect = document.getElementById('shiftShopFilter');
    if (shopSelect) {
      shopSelect.addEventListener('change', () => {
        this.setShiftShopFilter(shopSelect.value);
      });
    }
  },

  setShiftShopFilter(val) {
    if (this.isBranchCashier()) {
      this.shiftShopFilter = this.lockedBranchId;
    } else {
      this.shiftShopFilter = val;
      if (val !== 'all') {
        DB.setActiveShop(val);
        this.refreshShopSelector();
        this.updateActiveShopHeaderBadges();
        this.updateTopBarBadges();
      }
    }
    this.renderShiftsPage();
  },

  setShiftTab(tab) {
    this.currentShiftTab = tab;
    document.querySelectorAll('.shift-tab-btn').forEach(b => {
      if (b.dataset.tab === tab) {
        b.className = 'btn btn-primary btn-sm shift-tab-btn active';
      } else {
        b.className = 'btn btn-ghost btn-sm shift-tab-btn';
      }
    });
    this.renderShiftsPage();
  },

  resetShiftDateFilter() {
    this.shiftDateFilter = '';
    const dateInput = document.getElementById('shiftDateFilter');
    if (dateInput) dateInput.value = '';
    this.renderShiftsPage();
  },

  editShift(shiftId) {
    const shifts = DB.getShifts();
    const s = shifts.find(x => x.id === shiftId);
    const today = DB.getTodayDate();

    if (!s) {
      this.showToast('Shift record not found', 'error');
      return;
    }
    if (s.date !== today) {
      this.showToast(I18N.currentLang === 'si' ? 'කලින් දිනවල ශිෆ්ට් වෙනස් කළ නොහැක. අද දින ශිෆ්ට් පමණක් වෙනස් කළ හැක.' : 'Past days shifts cannot be edited. Only today\'s shift can be edited.', 'warning');
      return;
    }

    this.editingShiftId = shiftId;
    this.showShiftSummaryModal(s);
  },

  applyYesterdayFloatToTodayShift(shiftId, amount) {
    if (!shiftId || !amount) return;
    const shopId = DB.getActiveShopId();
    const today = DB.getTodayDate();
    const todayExpenses = DB.getExpensesForShopByDate(shopId, today).filter(e => e.deductFromDrawer !== false && !e.deductFromBalance) /* v77: shop-drawer expenses (reload-drawer ones are in the reload report) */;
    const expTotal = todayExpenses.reduce((s, e) => s + (parseFloat(e.amount) || 0), 0);
    const counted = Math.max(0, amount - expTotal);

    DB.updateShift(shiftId, {
      openingFloat: amount,
      drawerExpenses: expTotal,
      totalExpenses: expTotal,
      countedCash: counted,
      actualCountedCash: counted,
      status: 'balanced'
    });
    this.showToast(`✅ ඊයේ දින ලාච්චුවේ මුදල (${DB.formatCurrency(amount)}) ආරම්භක Float ලෙස යාවත්කාලීන විය!`, 'success');
    this.renderShiftsPage();
    this.renderDashboard();
  },


    setShiftDensity(density) {
    this.shiftDensity = density;
    try { localStorage.setItem('shiftDensity', density); } catch(e) {}
    this.renderShiftsPage();
  },

setShiftViewMode(mode) {
    this.shiftViewMode = mode;
    const btnTable = document.getElementById('shiftViewModeTableBtn');
    const btnCards = document.getElementById('shiftViewModeCardsBtn');
    if (btnTable && btnCards) {
      if (mode === 'cards') {
        btnCards.className = 'btn btn-xs btn-primary';
        btnTable.className = 'btn btn-xs btn-ghost';
      } else {
        btnTable.className = 'btn btn-xs btn-primary';
        btnCards.className = 'btn btn-xs btn-ghost';
      }
    }
    this.renderShiftsPage();
  },

  renderShiftsPage() {
    const today = DB.getTodayDate();
    const filterDate = this.shiftDateFilter;

        // Sync View Mode & Density Button Styles
    const btnTable = document.getElementById('shiftViewModeTableBtn');
    const btnCards = document.getElementById('shiftViewModeCardsBtn');
    if (btnTable && btnCards) {
      if (this.shiftViewMode === 'cards') {
        btnCards.className = 'btn btn-xs btn-primary';
        btnTable.className = 'btn btn-xs btn-ghost';
      } else {
        btnTable.className = 'btn btn-xs btn-primary';
        btnCards.className = 'btn btn-xs btn-ghost';
      }
    }

    const btnDensityCompact = document.getElementById('shiftDensityCompactBtn');
    const btnDensityNormal = document.getElementById('shiftDensityNormalBtn');
    if (btnDensityCompact && btnDensityNormal) {
      if (this.shiftDensity === 'compact') {
        btnDensityCompact.className = 'btn btn-xs btn-primary';
        btnDensityNormal.className = 'btn btn-xs btn-ghost';
      } else {
        btnDensityNormal.className = 'btn btn-xs btn-primary';
        btnDensityCompact.className = 'btn btn-xs btn-ghost';
      }
    }

    // Populate shiftShopFilter dropdown
    const shopSelect = document.getElementById('shiftShopFilter');
    const shops = DB.getShops(false);
    let selectedShop = this.shiftShopFilter;
    if (this.isBranchCashier()) {
      selectedShop = this.lockedBranchId;
      this.shiftShopFilter = this.lockedBranchId;
    } else if (selectedShop === undefined) {
      selectedShop = DB.getActiveShopId() || 'all';
      this.shiftShopFilter = selectedShop;
    }

    if (shopSelect) {
      if (this.isBranchCashier()) {
        const branchShop = DB.getShop(this.lockedBranchId);
        shopSelect.innerHTML = `<option value="${this.lockedBranchId}" selected>🏪 ${branchShop ? branchShop.name : 'Branch'} 🔒 [Cashier Terminal]</option>`;
        shopSelect.disabled = true;
      } else {
        shopSelect.disabled = false;
        shopSelect.innerHTML = `<option value="all" ${selectedShop === 'all' ? 'selected' : ''}>🏪 ${I18N.currentLang === 'si' ? 'සියලුම ශාඛා (All Branches)' : 'All Branches'}</option>`;
        shops.forEach(s => {
          const isMain = DB.isMainShop(s.id);
          const opt = document.createElement('option');
          opt.value = s.id;
          opt.textContent = (isMain ? '👑 ' : '🏪 ') + s.name + (isMain ? ' [Super Admin]' : '');
          if (s.id === selectedShop) opt.selected = true;
          shopSelect.appendChild(opt);
        });
      }
    }

    const targetShopId = selectedShop === 'all' ? null : selectedShop;
    const targetShop = targetShopId ? DB.getShop(targetShopId) : null;
    const targetShopName = targetShop ? targetShop.name : (selectedShop === 'all' ? (I18N.currentLang === 'si' ? 'සියලුම ශාඛා' : 'All Branches') : 'Shop');

    // Fetch shifts & expenses safely based on selected shop filter
    const allShifts = targetShopId ? DB.getShiftsForShop(targetShopId) : DB.getShifts();
    const allExpenses = targetShopId ? DB.getExpensesForShop(targetShopId) : DB.getExpenses();

    // Today's summary metrics
    const todayShifts = allShifts.filter(s => s.date === today);
    const todayExpenses = allExpenses.filter(e => e.date === today);

    const posSalesToday = todayShifts.reduce((s, sh) => s + (parseFloat(sh.posGrossSales || sh.posSales) || 0), 0);
    const expensesToday = todayExpenses.reduce((s, ex) => s + (parseFloat(ex.amount) || 0), 0);
    const latestShiftToday = todayShifts.length > 0 ? todayShifts[0] : null;

    // Update KPI cards
    const kpiPos = document.getElementById('kpiShiftPosSales');
    const kpiPosCount = document.getElementById('kpiShiftPosCount');
    if (kpiPos) kpiPos.textContent = DB.formatCurrency(posSalesToday);
    if (kpiPosCount) kpiPosCount.textContent = `${todayShifts.length} ${I18N.t('tab_shift_closings') || 'Shifts Recorded'}`;

    const kpiCounted = document.getElementById('kpiShiftCountedCash');
    const kpiExpected = document.getElementById('kpiShiftExpectedCash');
    if (latestShiftToday) {
      if (kpiCounted) kpiCounted.textContent = DB.formatCurrency(latestShiftToday.countedCash || latestShiftToday.actualCountedCash || 0);
      if (kpiExpected) kpiExpected.textContent = `${I18N.t('shift_expected_cash') || 'Expected'}: ${DB.formatCurrency(latestShiftToday.expectedCash || 0)}`;
    } else {
      if (kpiCounted) kpiCounted.textContent = 'Rs.0.00';
      if (kpiExpected) kpiExpected.textContent = `${I18N.t('shift_expected_cash') || 'Expected'}: Rs.0.00`;
    }

    const kpiExp = document.getElementById('kpiShiftExpenses');
    const kpiExpCount = document.getElementById('kpiShiftExpensesCount');
    if (kpiExp) kpiExp.textContent = DB.formatCurrency(expensesToday);
    if (kpiExpCount) kpiExpCount.textContent = `${todayExpenses.length} ${I18N.t('tab_expenses') || 'Records'}`;

    const kpiVerdict = document.getElementById('kpiShiftVerdict');
    const kpiDiff = document.getElementById('kpiShiftDiff');
    if (latestShiftToday) {
      const diff = latestShiftToday.difference || 0;
      if (kpiVerdict) {
        if (latestShiftToday.status === 'balanced') {
          kpiVerdict.textContent = I18N.t('shift_balanced') || 'Balanced';
          kpiVerdict.style.color = 'var(--accent-green)';
        } else if (latestShiftToday.status === 'excess') {
          kpiVerdict.textContent = I18N.t('shift_excess') || 'Cash Excess';
          kpiVerdict.style.color = 'var(--accent-blue)';
        } else {
          kpiVerdict.textContent = I18N.t('shift_shortage') || 'Cash Shortage';
          kpiVerdict.style.color = 'var(--accent-red)';
        }
      }
      if (kpiDiff) {
        kpiDiff.textContent = `${diff >= 0 ? '+' : ''}${DB.formatCurrency(diff)}`;
        kpiDiff.className = `card-diff ${diff >= 0 ? 'profit' : 'loss'}`;
      }
    } else {
      if (kpiVerdict) {
        kpiVerdict.textContent = I18N.t('shift_no_shifts') || 'No Shift Today';
        kpiVerdict.style.color = 'var(--text-muted)';
      }
      if (kpiDiff) {
        kpiDiff.textContent = 'Diff: Rs.0.00';
        kpiDiff.className = 'card-diff neutral';
      }
    }

    // Render table
    const tableContainer = document.getElementById('shiftsTableContainer');
    if (!tableContainer) return;

    if (this.currentShiftTab === 'closings') {
      const shiftsToShow = filterDate ? allShifts.filter(s => s.date === filterDate) : allShifts;

      // -------------------------------------------------------------------
      // 1. TOP BANNER: Today's Shift & Direct 1-Click WhatsApp / PDF Bar
      // -------------------------------------------------------------------
      let topBannerHtml = '';
      const prevShift = allShifts.find(s => s.date < today && (parseFloat(s.countedCash || s.actualCountedCash || s.openingFloat) || 0) > 0);
      const prevClosingCash = prevShift ? (parseFloat(prevShift.countedCash || prevShift.actualCountedCash) || 0) : 0;

      if (latestShiftToday) {
        const todayShop = DB.getShop(latestShiftToday.shopId);
        const shopTitle = todayShop ? todayShop.name : 'Shop';
        const floatVal = parseFloat(latestShiftToday.openingFloat) || 0;
        const posCashVal = parseFloat(latestShiftToday.posCashSales) || 0;
        const expVal = parseFloat(latestShiftToday.drawerExpenses || latestShiftToday.totalExpenses) || 0;
        const countedVal = parseFloat(latestShiftToday.countedCash || latestShiftToday.actualCountedCash) || 0;
        const diff = latestShiftToday.difference || 0;
        const netMargin = countedVal - floatVal;
        const isZeroShift = floatVal === 0 && posCashVal === 0 && countedVal === 0;

        let statusBadge = '';
        if (isZeroShift) {
          statusBadge = '<span class="tally-badge shortage" style="background:rgba(239,68,68,0.12); color:var(--accent-red); border:1px solid rgba(239,68,68,0.3);">⚠️ මුදල් 0 (Unsettled)</span>';
        } else if (latestShiftToday.shiftType === 'morning' || latestShiftToday.status === 'morning_active') {
          statusBadge = '<span class="tally-badge" style="background:#fef3c7; color:#d97706; border:1px solid #f59e0b;">🌅 Morning Float Active (සවස් ගිණුම බලාපොරොත්තුවෙන්)</span>';
        } else if (latestShiftToday.status === 'balanced') {
          statusBadge = '<span class="tally-badge balanced">✅ 100% Balanced</span>';
        } else if (latestShiftToday.status === 'excess') {
          statusBadge = `<span class="tally-badge excess">🟢 Excess (+${DB.formatCurrency(diff)})</span>`;
        } else {
          statusBadge = `<span class="tally-badge shortage">🔴 Shortage (-${DB.formatCurrency(Math.abs(diff))})</span>`;
        }

        if (isZeroShift) {
          topBannerHtml = `
            <div style="background:rgba(239,68,68,0.08); border:2px solid #ef4444; border-radius:var(--radius-md); padding:14px 18px; margin-bottom:16px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px; box-shadow:0 2px 8px rgba(239,68,68,0.1);">
              <div>
                <div style="display:flex; align-items:center; gap:8px;">
                  <span style="font-weight:800; color:var(--accent-red); font-size:0.85rem; text-transform:uppercase;">⚠️ අද දින ශිෆ්ට් එකේ මුදල් සටහන්ව නොමැත (Shift with Rs. 0.00)</span>
                  ${statusBadge}
                </div>
                <div style="font-size:0.95rem; font-weight:700; margin-top:4px; color:var(--text-primary);">
                  🏪 <strong>${shopTitle}</strong> | 👤 Cashier: <strong>${latestShiftToday.cashier || latestShiftToday.cashierName || 'Staff'}</strong>
                </div>
              </div>
              <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
                <button type="button" class="btn btn-sm btn-primary" onclick="App.editShift('${latestShiftToday.id}')" style="background:#2563eb; color:#fff; font-weight:800; padding:8px 14px; cursor:pointer;">
                  ✏️ Edit & Balance Shift
                </button>
              </div>
            </div>
          `;
        } else {
          topBannerHtml = `
            <div style="background:linear-gradient(135deg, rgba(37,99,235,0.08), rgba(22,163,74,0.08)); border:2px solid #2563eb; border-radius:var(--radius-md); padding:14px 18px; margin-bottom:16px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px; box-shadow:0 2px 8px rgba(37,99,235,0.1);">
              <div>
                <div style="font-size:0.75rem; text-transform:uppercase; font-weight:800; color:var(--accent-blue); letter-spacing:0.5px; display:flex; align-items:center; gap:8px;">
                  <span>🌟 අද දින ශිෆ්ට් සටහන (Today's Shift)</span>
                  ${statusBadge}
                </div>
                <div style="font-size:1.05rem; font-weight:900; margin-top:4px; display:flex; gap:12px; flex-wrap:wrap; align-items:center;">
                  <span>🏪 <strong>${shopTitle}</strong></span>
                  <span>👤 <strong>${latestShiftToday.cashier || latestShiftToday.cashierName || 'Staff'}</strong></span>
                  <span>🌅 Float: <strong style="color:var(--accent-gold);">${DB.formatCurrency(floatVal)}</strong></span>
                  ${posCashVal > 0 ? `<span>🛒 POS: <strong style="color:var(--accent-blue);">+${DB.formatCurrency(posCashVal)}</strong></span>` : ''}
                  ${expVal > 0 ? `<span>💸 වියදම්: <strong style="color:var(--accent-red);">-${DB.formatCurrency(expVal)}</strong></span>` : ''}
                  <span>💵 ගැණූ මුදල: <strong style="color:var(--accent-green);">${DB.formatCurrency(countedVal)}</strong></span>
                </div>
              </div>
              <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
                ${(latestShiftToday.shiftType === 'morning' || latestShiftToday.status === 'morning_active') ? `
                  <button type="button" class="btn btn-sm btn-primary" onclick="App.showShiftSummaryModal(null, '${targetShopId || ''}')" title="Close Today's Shift" style="background:#2563eb; color:#fff; font-weight:800; padding:8px 16px; border:none; border-radius:6px; cursor:pointer; box-shadow:0 2px 6px rgba(37,99,235,0.3);">
                    🌙 Close Shift (සවස ශිෆ්ට් එක Close කරන්න)
                  </button>
                  <button type="button" class="btn btn-sm" onclick="App.showMorningShiftModal('${targetShopId || ''}')" title="Edit Morning Float" style="background:#f59e0b; color:#000; font-weight:800; padding:8px 14px; border:none; border-radius:6px; cursor:pointer;">
                    ✏️ Edit Morning Float
                  </button>
                ` : `
                  <button type="button" class="btn btn-sm" onclick="App.editShift('${latestShiftToday.id}')" title="Edit Today's Shift" style="background:#f59e0b; color:#000; font-weight:800; padding:8px 14px; border:none; border-radius:6px; cursor:pointer; box-shadow:0 1px 3px rgba(0,0,0,0.15);">
                    ✏️ Edit Shift
                  </button>
                `}
                <button type="button" class="btn btn-sm" onclick="App.printShiftSlip('${latestShiftToday.id}')" title="Download / Print PDF Slip" style="background:#2563eb; color:#fff; font-weight:800; padding:8px 14px; border:none; border-radius:6px; cursor:pointer; box-shadow:0 1px 3px rgba(0,0,0,0.15);">
                  📄 PDF Slip
                </button>
                <button type="button" class="btn btn-sm" onclick="App.shareShiftViaWhatsApp('${latestShiftToday.id}')" title="Share directly to Super Admin WhatsApp Group" style="background:#16a34a; color:#fff; font-weight:800; padding:8px 16px; border:none; border-radius:6px; cursor:pointer; box-shadow:0 2px 6px rgba(22,163,74,0.3);">
                  📲 WhatsApp Share (Group)
                </button>
              </div>
            </div>
          `;
        }
      } else {
        topBannerHtml = `
          <div style="background:rgba(245,158,11,0.08); border:1.5px solid rgba(245,158,11,0.4); border-radius:var(--radius-md); padding:12px 16px; margin-bottom:16px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
            <div style="font-size:0.85rem; color:var(--text-secondary);">
              ℹ️ <strong>${targetShopId ? `🏪 ${targetShopName} | ` : ''}අද දින (${DB.formatDate(today)})</strong> ශිෆ්ට් එක තවම සටහන් කර නොමැත. (No shift recorded yet today)
            </div>
            <div style="display:flex; gap:8px;">
              <button type="button" class="btn btn-sm btn-primary" onclick="App.showMorningShiftModal('${targetShopId || ''}')" style="background:#f59e0b; border-color:#f59e0b; color:#000; font-weight:700;">🌅 Record Morning Float</button>
              <button type="button" class="btn btn-sm btn-primary" onclick="App.showShiftSummaryModal(null, '${targetShopId || ''}')" style="background:#2563eb; border-color:#2563eb; font-weight:700;">🌙 Close Today's Shift</button>
            </div>
          </div>
        `;
      }

      if (shiftsToShow.length === 0) {
        tableContainer.innerHTML = topBannerHtml + `<div class="empty-state" style="padding:32px;"><div class="empty-icon">🌙</div><div class="empty-text">${I18N.t('shift_no_shifts') || 'No shift reconciliation records found'}</div></div>`;
        return;
      }

      // -------------------------------------------------------------------
      // 2. CARDS VIEW (if selected)
      // -------------------------------------------------------------------
      if (this.shiftViewMode === 'cards') {
        let cardsHtml = topBannerHtml + `<div class="shift-card-grid">`;
        shiftsToShow.forEach(s => {
          const diff = s.difference || 0;
          const floatVal = parseFloat(s.openingFloat) || 0;
          const countedVal = parseFloat(s.countedCash || s.actualCountedCash) || 0;
          const posGross = parseFloat(s.posGrossSales || s.posSales) || 0;
          const netMargin = countedVal - floatVal;

          let badgeHtml = '';
          if (floatVal === 0 && posGross === 0 && countedVal === 0) {
            badgeHtml = '<span class="tally-badge shortage" style="background:rgba(239,68,68,0.12); color:var(--accent-red); border:1px solid rgba(239,68,68,0.3);">⚠️ Unsettled (Rs.0)</span>';
          } else if (s.shiftType === 'morning' || s.status === 'morning_active' || (countedVal === floatVal && posGross === 0 && floatVal > 0 && s.date === today)) {
            badgeHtml = '<span class="tally-badge" style="background:rgba(245,158,11,0.12); color:#d97706; border:1px solid #f59e0b;">🌅 Morning Active</span>';
          } else if (s.status === 'balanced' || Math.abs(diff) <= 0.01) {
            badgeHtml = `<span class="tally-badge balanced">✅ 100% Balanced</span>`;
          } else if (s.status === 'excess' || diff > 0.01) {
            badgeHtml = `<span class="tally-badge excess">🟢 Excess (+${DB.formatCurrency(diff)})</span>`;
          } else {
            badgeHtml = `<span class="tally-badge shortage">🔴 Shortage (-${DB.formatCurrency(Math.abs(diff))})</span>`;
          }

          const posCash = s.posCashSales || 0;
          const posCard = s.posCardSales || 0;
          const posCheque = s.posChequeSales || 0;
          const posTotal = s.posGrossSales || s.posSales || (posCash + posCard + posCheque);

          const isToday = s.date === today;
          const editBtnHtml = isToday ? `
            <button type="button" class="btn btn-xs" onclick="App.editShift('${s.id}')" title="Edit Today's Shift" style="padding:5px 12px; font-weight:800; background:#f59e0b; color:#000; border:none; border-radius:6px; cursor:pointer;">
              ✏️ Edit
            </button>
          ` : `
            <span style="font-size:0.75rem; color:var(--text-muted); background:rgba(0,0,0,0.05); padding:3px 8px; border-radius:4px;" title="Past shift - Locked">🔒 Closed</span>
          `;

          const sShop = DB.getShop(s.shopId);
          const shopName = sShop ? sShop.name : (s.shopId || 'Shop');

          cardsHtml += `
            <div class="shift-closing-card" style="background:var(--bg-card); border:1px solid var(--border-glass); border-radius:var(--radius-md); padding:16px;">
              <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:12px; border-bottom:1px solid var(--border-glass); padding-bottom:10px;">
                <div>
                  <div style="display:flex; align-items:center; gap:8px;">
                    <span style="font-weight:800; font-size:1.05rem; color:var(--text-primary);">${DB.formatDate(s.date)}</span>
                    <span class="badge" style="background:rgba(59,130,246,0.12); color:var(--accent-blue); padding:2px 8px; border-radius:12px; font-size:0.75rem; font-weight:700;">🏪 ${shopName}</span>
                  </div>
                  <div style="font-size:0.78rem; color:var(--text-muted); margin-top:2px;">
                    🕒 ${DB.formatTime(s.timestamp)} &bull; 👤 <strong>${s.cashier || s.cashierName || 'Staff'}</strong>
                  </div>
                </div>
                <div>${badgeHtml}</div>
              </div>

              <div style="display:grid; grid-template-columns: 1fr 1fr; gap:10px; margin-bottom:12px; font-size:0.85rem;">
                <div style="background:rgba(255,255,255,0.03); padding:8px 10px; border-radius:6px; border:1px solid rgba(255,255,255,0.05);">
                  <div style="color:var(--text-muted); font-size:0.75rem;">Opening Float</div>
                  <div style="font-weight:700;">${DB.formatCurrency(s.openingFloat || 0)}</div>
                </div>
                <div style="background:rgba(59,130,246,0.06); padding:8px 10px; border-radius:6px; border:1px solid rgba(59,130,246,0.15);">
                  <div style="color:var(--accent-blue); font-size:0.75rem; font-weight:700;">POS Gross Sales</div>
                  <div style="font-weight:800; color:var(--text-primary);">${DB.formatCurrency(posTotal)}</div>
                </div>
                <div style="background:rgba(239,68,68,0.06); padding:8px 10px; border-radius:6px; border:1px solid rgba(239,68,68,0.15);">
                  <div style="color:var(--accent-red); font-size:0.75rem; font-weight:700;">Expenses Deducted</div>
                  <div style="font-weight:800; color:var(--accent-red);">${DB.formatCurrency(s.drawerExpenses || s.totalExpenses || 0)}</div>
                </div>
                <div style="background:rgba(16,185,129,0.06); padding:8px 10px; border-radius:6px; border:1px solid rgba(16,185,129,0.15);">
                  <div style="color:var(--accent-green); font-size:0.75rem; font-weight:700;">Counted Cash</div>
                  <div style="font-weight:800; color:var(--accent-green); font-size:0.95rem;">${DB.formatCurrency(s.countedCash || s.actualCountedCash || 0)}</div>
                </div>
              </div>

              ${(s.specialNotes || s.cashNote) ? `
                <div style="font-size:0.8rem; background:rgba(139,92,246,0.08); color:var(--accent-purple); padding:8px 10px; border-radius:6px; margin-bottom:12px; border:1px solid rgba(139,92,246,0.2);">
                  📝 <strong>Notes:</strong> ${s.specialNotes || s.cashNote}
                </div>
              ` : ''}

              <div style="display:flex; gap:8px; justify-content:flex-end; align-items:center; border-top:1px solid var(--border-glass); padding-top:10px;">
                ${editBtnHtml}
                <button type="button" class="btn btn-xs btn-ghost" onclick="App.printShiftSlip('${s.id}')" title="Download / Print PDF Slip" style="padding:5px 12px; font-weight:700; color:var(--accent-blue); border:1px solid rgba(59,130,246,0.35); border-radius:6px; display:inline-flex; align-items:center; gap:4px;">
                  📄 PDF
                </button>
                <button type="button" class="btn btn-xs btn-ghost" onclick="App.shareShiftViaWhatsApp('${s.id}')" title="Share via WhatsApp" style="padding:5px 12px; font-weight:700; color:#16a34a; border:1px solid rgba(34,197,94,0.35); border-radius:6px; display:inline-flex; align-items:center; gap:4px;">
                  💬 WhatsApp
                </button>
                <button type="button" class="btn btn-xs btn-danger" onclick="App.promptDeleteShift('${s.id}')" title="Delete Shift" style="padding:5px 8px; border-radius:6px;">
                  🗑️
                </button>
              </div>
            </div>
          `;
        });
        cardsHtml += `</div>`;
        tableContainer.innerHTML = cardsHtml;
        return;
      }

      // -------------------------------------------------------------------
      // 3. TABLE VIEW (Enhanced with Actions in 1st Column + Sticky Actions Column)
      // -------------------------------------------------------------------
      let html = topBannerHtml + `
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px; font-size:0.75rem; color:var(--text-muted); flex-wrap:wrap; gap:8px;">
          <div style="display:flex; align-items:center; gap:6px;">
            <span>👉 සම්පූර්ණ තොරතුරු බැලීමට වගුව දකුණට ස්ක්‍රෝල් කරන්න:</span>
            <button type="button" class="btn btn-xs btn-ghost" onclick="const c=document.querySelector('.data-table-container'); if(c) c.scrollBy({left:-250, behavior:'smooth'});" style="padding:2px 8px; font-weight:700; border:1px solid rgba(0,0,0,0.15); border-radius:4px; cursor:pointer;" title="Scroll Left">◀️ වමට</button>
            <button type="button" class="btn btn-xs btn-ghost" onclick="const c=document.querySelector('.data-table-container'); if(c) c.scrollBy({left:250, behavior:'smooth'});" style="padding:2px 8px; font-weight:700; border:1px solid rgba(0,0,0,0.15); border-radius:4px; cursor:pointer;" title="Scroll Right">දකුණට ▶️</button>
          </div>
          <div style="color:var(--accent-blue); font-weight:700;">
            ✅ Quick Actions: [✏️ Edit (අද)] &bull; [📄 PDF] &bull; [📲 WA] &bull; [🗑️ Delete]
          </div>
        </div>
        <div class="data-table-container ${this.shiftDensity === 'compact' ? 'compact-density' : ''}">
        <table class="data-table" style="width:100%; min-width:880px;">
          <thead>
            <tr>
              <th style="min-width:175px;">Date & Quick Actions</th>
              <th>Cashier</th>
              <th style="text-align:right;">Float</th>
              <th style="text-align:right;">POS Cash</th>
              <th style="text-align:right;" title="Card & Online Transactions (Cards, QR, Bank Transfers)">Card / Online</th>
              <th style="text-align:right; font-weight:800;">Gross POS</th>
              <th style="text-align:right;">Expenses</th>
              <th style="text-align:right;">Expected Cash</th>
              <th style="text-align:right; font-weight:800;">Counted Cash</th>
              <th style="text-align:center;">Status</th>
              <th>Notes</th>
            </tr>
          </thead>
          <tbody>
      `;

      shiftsToShow.forEach(s => {
          const diff = s.difference || 0;
          const floatVal = parseFloat(s.openingFloat) || 0;
          const countedVal = parseFloat(s.countedCash || s.actualCountedCash) || 0;
          const posGross = parseFloat(s.posGrossSales || s.posSales) || 0;
          const netMargin = countedVal - floatVal;

          let badgeHtml = '';
          if (floatVal === 0 && posGross === 0 && countedVal === 0) {
            badgeHtml = '<span class="tally-badge shortage" style="background:rgba(239,68,68,0.12); color:var(--accent-red); border:1px solid rgba(239,68,68,0.3);">⚠️ Unsettled (Rs.0)</span>';
          } else if (s.shiftType === 'morning' || s.status === 'morning_active' || (countedVal === floatVal && posGross === 0 && floatVal > 0 && s.date === today)) {
            badgeHtml = '<span class="tally-badge" style="background:rgba(245,158,11,0.12); color:#d97706; border:1px solid #f59e0b;">🌅 Morning Active</span>';
          } else if (s.status === 'balanced' || Math.abs(diff) <= 0.01) {
            badgeHtml = `<span class="tally-badge balanced">✅ 100% Balanced</span>`;
          } else if (s.status === 'excess' || diff > 0.01) {
            badgeHtml = `<span class="tally-badge excess">🟢 Excess (+${DB.formatCurrency(diff)})</span>`;
          } else {
            badgeHtml = `<span class="tally-badge shortage">🔴 Shortage (-${DB.formatCurrency(Math.abs(diff))})</span>`;
          }

        const posCash = s.posCashSales || 0;
        const posCard = s.posCardSales || 0;
        const posCheque = s.posChequeSales || 0;
        const posTotal = s.posGrossSales || s.posSales || (posCash + posCard + posCheque);

        const isToday = s.date === today;
        const sShop = DB.getShop(s.shopId);
        const shopBadgeHtml = (selectedShop === 'all' && sShop) ? `
          <div style="margin-top:2px;"><span class="badge" style="background:rgba(59,130,246,0.12); color:var(--accent-blue); padding:1px 6px; border-radius:8px; font-size:0.7rem; font-weight:700;">🏪 ${sShop.name}</span></div>
        ` : '';

        // Immediate Action Bar in First Column (GUARANTEED NEVER TO BE CUT OFF)
        const firstColActions = `
          <div style="margin-top:5px; display:flex; gap:3px; align-items:center; flex-wrap:wrap;">
            ${isToday ? `
              <button type="button" class="btn btn-xs" onclick="App.editShift('${s.id}')" title="Edit Today's Shift" style="padding:2px 7px; font-weight:800; background:#f59e0b; color:#000; border:none; border-radius:4px; cursor:pointer;">
                ✏️ Edit
              </button>
            ` : `
              <span style="font-size:0.68rem; color:var(--text-muted); background:rgba(0,0,0,0.05); padding:2px 5px; border-radius:4px;" title="Past shift - Locked">🔒 Closed</span>
            `}
            <button type="button" class="btn btn-xs btn-ghost" onclick="App.printShiftSlip('${s.id}')" title="Download / Print PDF Slip" style="padding:2px 6px; font-weight:700; color:var(--accent-blue); border:1px solid rgba(59,130,246,0.4); border-radius:4px; cursor:pointer;">
              📄 PDF
            </button>
            <button type="button" class="btn btn-xs btn-ghost" onclick="App.shareShiftViaWhatsApp('${s.id}')" title="Share via WhatsApp" style="padding:2px 6px; font-weight:700; color:#16a34a; border:1px solid rgba(34,197,94,0.4); border-radius:4px; cursor:pointer;">
              📲 WA
            </button>
            <button type="button" class="btn btn-xs btn-danger" onclick="App.promptDeleteShift('${s.id}')" title="Delete Shift (Admin Password Required)" style="padding:2px 6px; border-radius:4px; cursor:pointer; background:rgba(239,68,68,0.12); border:1px solid rgba(239,68,68,0.35); color:var(--accent-red);">
              🗑️
            </button>
          </div>
        `;

        html += `
          <tr style="border-bottom:1px solid var(--border-glass);">
            <td>
              <div style="font-weight:700; white-space:nowrap;">${DB.formatDate(s.date)}</div>
              <div style="font-size:0.75rem; color:var(--text-muted); white-space:nowrap;">${DB.formatTime(s.timestamp)}</div>
              ${shopBadgeHtml}
              ${firstColActions}
            </td>
            <td><strong style="white-space:nowrap;">${s.cashier || s.cashierName || '--'}</strong></td>
            <td style="text-align:right; white-space:nowrap;">${DB.formatCurrency(s.openingFloat || 0)}</td>
            <td style="text-align:right; color:var(--accent-blue); white-space:nowrap;">${DB.formatCurrency(posCash)}</td>
            <td style="text-align:right; color:var(--accent-purple); white-space:nowrap;">${DB.formatCurrency(posCard)}</td>
            <td style="text-align:right; font-weight:800; color:var(--text-primary); white-space:nowrap;">${DB.formatCurrency(posTotal)}</td>
            <td style="text-align:right; color:var(--accent-red); font-weight:700; white-space:nowrap;">${DB.formatCurrency(s.drawerExpenses || s.totalExpenses || 0)}</td>
            <td style="text-align:right; font-weight:600; white-space:nowrap;">${DB.formatCurrency(s.expectedCash || 0)}</td>
            <td style="text-align:right; font-weight:800; color:var(--accent-green); white-space:nowrap;">${DB.formatCurrency(s.countedCash || s.actualCountedCash || 0)}</td>
            <td style="text-align:center; white-space:nowrap;">${badgeHtml}</td>
            <td style="max-width:130px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">
              ${(s.specialNotes || s.cashNote) ? `<span style="color:var(--accent-purple); font-weight:600; font-size:0.8rem;" title="${s.specialNotes || s.cashNote}">📝 ${(s.specialNotes || s.cashNote)}</span>` : '<span style="color:var(--text-muted); font-size:0.75rem;">--</span>'}
            </td>
            
          </tr>
        `;
      });

      html += `</tbody></table></div>`;
      tableContainer.innerHTML = html;
    } else if (this.currentShiftTab === 'bank-handover') {
      // Bank Deposits & Cash Handovers table
      const allBtx = targetShopId ? DB.getBankTransactions(targetShopId) : DB.getBankTransactions(null);
      const btxToShow = filterDate ? allBtx.filter(b => b.date === filterDate) : allBtx;

      if (btxToShow.length === 0) {
        tableContainer.innerHTML = `
          <div class="empty-state" style="padding:32px;">
            <div class="empty-icon">🏦</div>
            <div class="empty-text">${I18N.currentLang === 'si' ? 'බැංකු තැන්පතු හෝ මුදල් භාරදීම් සටහන් කිසිවක් හමු නොවීය' : 'No bank deposit or cash handover records found'}</div>
            <button type="button" class="btn btn-primary btn-sm" onclick="App.showQuickAddBankDepositModal()" style="margin-top:12px; background:var(--accent-purple); border-color:var(--accent-purple); font-weight:700;">
              + ${I18N.currentLang === 'si' ? 'බැංකු තැන්පතු / මුදල් භාරදීමක් සටහන් කරන්න' : 'Record Deposit / Cash Handover'}
            </button>
          </div>
        `;
        return;
      }

      const depTotal = btxToShow.filter(b => b.type === 'deposit').reduce((s, b) => s + (parseFloat(b.amount) || 0), 0);
      const handTotal = btxToShow.filter(b => b.type === 'handover').reduce((s, b) => s + (parseFloat(b.amount) || 0), 0);
      const outTotal = btxToShow.filter(b => b.type === 'cashout').reduce((s, b) => s + (parseFloat(b.amount) || 0), 0);

      let html = `
        <div style="display:flex; flex-wrap:wrap; gap:12px; justify-content:space-between; align-items:center; background:rgba(139,92,246,0.06); border:1px solid rgba(139,92,246,0.2); padding:12px 16px; border-radius:var(--radius-md); margin-bottom:14px;">
          <div style="display:flex; flex-wrap:wrap; gap:16px; align-items:center;">
            <div>
              <span style="font-size:0.75rem; color:var(--text-secondary); text-transform:uppercase; font-weight:700; letter-spacing:0.5px;">🏦 ${I18N.currentLang === 'si' ? 'බැංකු තැන්පතු එකතුව' : 'Bank Deposits'}</span>
              <div style="font-size:1.15rem; font-weight:800; color:var(--accent-purple);">${DB.formatCurrency(depTotal)}</div>
            </div>
            <div style="border-left:1px solid rgba(255,255,255,0.15); height:28px;"></div>
            <div>
              <span style="font-size:0.75rem; color:var(--text-secondary); text-transform:uppercase; font-weight:700; letter-spacing:0.5px;">🤝 ${I18N.currentLang === 'si' ? 'අතට භාරදුන් මුදල්' : 'Cash Handovers'}</span>
              <div style="font-size:1.15rem; font-weight:800; color:var(--accent-green);">${DB.formatCurrency(handTotal)}</div>
            </div>
            ${outTotal > 0 ? `
            <div style="border-left:1px solid rgba(255,255,255,0.15); height:28px;"></div>
            <div>
              <span style="font-size:0.75rem; color:var(--text-secondary); text-transform:uppercase; font-weight:700; letter-spacing:0.5px;">💵 ${I18N.currentLang === 'si' ? 'කැෂ් අවුට්' : 'Cash Outs'}</span>
              <div style="font-size:1.15rem; font-weight:800; color:var(--accent-red);">${DB.formatCurrency(outTotal)}</div>
            </div>` : ''}
          </div>
          <button type="button" class="btn btn-primary btn-sm" onclick="App.showQuickAddBankDepositModal()" style="background:var(--accent-purple); border-color:var(--accent-purple); font-weight:700;">
            + ${I18N.currentLang === 'si' ? 'නව සටහනක්' : 'New Record'}
          </button>
        </div>

        <div class="data-table-container">
        <table class="data-table" style="width:100%; min-width:850px;">
          <thead>
            <tr>
              <th>${I18N.currentLang === 'si' ? 'දිනය සහ වේලාව' : 'Date & Time'}</th>
              <th>${I18N.currentLang === 'si' ? 'ශාඛාව (Branch)' : 'Branch'}</th>
              <th style="text-align:center;">${I18N.currentLang === 'si' ? 'වර්ගය' : 'Type'}</th>
              <th>${I18N.currentLang === 'si' ? 'බැංකුව / භාරගත් කෙනා' : 'Bank / Handover To'}</th>
              <th style="text-align:right;">${I18N.currentLang === 'si' ? 'මුදල (Rs.)' : 'Amount (Rs.)'}</th>
              <th>${I18N.currentLang === 'si' ? 'භාරදුන් / යැවූ කෙනා' : 'Staff / Cashier'}</th>
              <th style="text-align:center;">${I18N.currentLang === 'si' ? 'ස්ලිප් / රිසිට්පත' : 'Slip / Receipt'}</th>
              <th>${I18N.currentLang === 'si' ? 'විස්තරය / සටහන්' : 'Remarks / Notes'}</th>
              <th class="col-sticky-action" style="text-align:center;">${I18N.currentLang === 'si' ? 'ක්‍රියා' : 'Actions'}</th>
            </tr>
          </thead>
          <tbody>
      `;

      btxToShow.forEach(b => {
        const shop = DB.getShop(b.shopId);
        const shopName = shop ? shop.name : (b.shopId || '--');
        const typeBadge = b.type === 'handover'
          ? `<span style="background:rgba(16,185,129,0.15); color:var(--accent-green); padding:4px 8px; border-radius:6px; font-weight:700; font-size:0.75rem; border:1px solid rgba(16,185,129,0.3);">🤝 Handover</span>`
          : b.type === 'cashout'
          ? `<span style="background:rgba(239,68,68,0.15); color:var(--accent-red); padding:4px 8px; border-radius:6px; font-weight:700; font-size:0.75rem; border:1px solid rgba(239,68,68,0.3);">💵 Cash Out</span>`
          : `<span style="background:rgba(139,92,246,0.15); color:var(--accent-purple); padding:4px 8px; border-radius:6px; font-weight:700; font-size:0.75rem; border:1px solid rgba(139,92,246,0.3);">🏦 Bank Deposit</span>`;

        const dest = b.type === 'handover' ? (b.handoverTo || 'Owner / Collector') : (b.bank || 'Bank');
        const slipHtml = b.receiptPhoto
          ? `<div style="display:inline-flex; align-items:center; gap:6px; cursor:pointer;" onclick="App.openImageZoomModal('${b.receiptPhoto}', 'Deposit Slip - ${dest.replace(/'/g, "\\'")}')">
               <img src="${b.receiptPhoto}" style="width:36px; height:36px; object-fit:cover; border-radius:6px; border:1px solid var(--accent-purple); box-shadow:0 2px 5px rgba(0,0,0,0.2);">
               <span style="font-size:0.72rem; color:var(--accent-purple); font-weight:700; text-decoration:underline;">🔍 View</span>
             </div>`
          : `<span style="color:var(--text-muted); font-size:0.75rem;">--</span>`;

        const retNote = b.returnAmount > 0
          ? `<div style="font-size:0.72rem; color:var(--text-muted);">(Sent: ${DB.formatCurrency(b.sentAmount)}, Ret: ${DB.formatCurrency(b.returnAmount)})</div>`
          : '';

        html += `
          <tr style="border-bottom:1px solid var(--border-glass);">
            <td>
              <div style="font-weight:700;">${DB.formatDate(b.date)}</div>
              <div style="font-size:0.75rem; color:var(--text-muted);">${b.time || DB.formatTime(b.timestamp)}</div>
            </td>
            <td><span class="shop-badge" style="font-size:0.75rem;">🏪 ${shopName}</span></td>
            <td style="text-align:center;">${typeBadge}</td>
            <td style="font-weight:700; color:var(--text-primary);">${dest}</td>
            <td style="text-align:right; font-weight:800; font-size:1.05rem; color:${b.type === 'cashout' ? 'var(--accent-red)' : 'var(--accent-green)'};">${DB.formatCurrency(b.amount)}
              ${retNote}
            </td>
            <td style="font-weight:600;">${b.depositedBy || '--'}</td>
            <td style="text-align:center;">${slipHtml}</td>
            <td style="font-size:0.8rem; color:var(--text-secondary); max-width:200px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${b.note || ''}">${b.note || '--'}</td>
            <td class="col-sticky-action" style="text-align:center;">
              <button type="button" class="btn btn-xs btn-danger" onclick="App.promptDeleteBankTransaction('${b.id}')" title="Delete Record">🗑️</button>
            </td>
          </tr>
        `;
      });

      html += `</tbody></table></div>`;
      tableContainer.innerHTML = html;
    } else {
      // Expenses table
      const expensesToShow = filterDate ? allExpenses.filter(e => e.date === filterDate) : allExpenses;
      if (expensesToShow.length === 0) {
        tableContainer.innerHTML = `<div class="empty-state" style="padding:32px;"><div class="empty-icon">💸</div><div class="empty-text">${I18N.t('exp_no_expenses') || 'No expense records found'}</div></div>`;
        return;
      }

      let html = `
        <div class="data-table-container">
        <table class="data-table" style="width:100%; min-width:700px;">
          <thead>
            <tr>
              <th>${I18N.t('hist_col_date') || 'Date / Time'}</th>
              <th>${I18N.t('exp_col_category') || 'Category'}</th>
              <th>${I18N.t('exp_col_description') || 'Description'}</th>
              <th>${I18N.t('exp_col_paid_from') || 'Paid From'}</th>
              <th style="text-align:center;">${I18N.t('exp_col_drawer_deduct') || 'Drawer Deduct'}</th>
              <th style="text-align:right;">${I18N.t('exp_col_amount') || 'Amount'}</th>
              <th class="col-sticky-action" style="text-align:center;">Actions</th>
            </tr>
          </thead>
          <tbody>
      `;

      expensesToShow.forEach(e => {
        const catKey = e.category || 'other';
        const catClass = catKey.includes('owner') ? 'owner' : catKey.includes('shop') ? 'shop' : catKey.includes('staff') ? 'staff' : catKey.includes('utility') ? 'utility' : catKey.includes('maint') ? 'maintenance' : 'other';
        const catLabel = I18N.t('exp_cat_' + catKey) || catKey;

        const paidFromLabel = e.paidFrom === 'drawer' ? (I18N.t('exp_paid_drawer') || 'Cash Drawer') : e.paidFrom === 'bank' ? (I18N.t('exp_paid_bank') || 'Bank') : (I18N.t('exp_paid_personal') || 'Personal');

        html += `
          <tr style="border-bottom:1px solid var(--border-glass);">
            <td>
              <div style="font-weight:700;">${DB.formatDate(e.date)}</div>
              <div style="font-size:0.75rem; color:var(--text-muted);">${DB.formatTime(e.timestamp)}</div>
            </td>
            <td><span class="expense-cat-badge ${catClass}">${catLabel}</span></td>
            <td style="font-weight:600;">${e.description || '--'}</td>
            <td><span class="date-pill" style="font-size:0.75rem;">${paidFromLabel}</span></td>
            <td style="text-align:center;">${e.deductFromDrawer || e.deductFromBalance ? '✅ Yes' : '➖ No'}</td>
            <td style="text-align:right; font-weight:800; color:var(--accent-red);">${DB.formatCurrency(e.amount || 0)}</td>
            <td class="col-sticky-action" style="text-align:center;">
              <button type="button" class="btn btn-xs btn-danger" onclick="App.promptDeleteExpense('${e.id}')" title="Delete Expense">🗑️</button>
            </td>
          </tr>
        `;
      });

      html += `</tbody></table></div>`;
      tableContainer.innerHTML = html;
    }
  },

  showShiftSummaryModal(existingShift = null, targetShopId = null) {
    const activeId = this.isBranchCashier() ? this.lockedBranchId : (targetShopId || existingShift?.shopId || DB.getActiveShopId());
    const shops = DB.getShops(false);
    if (!activeId || shops.length === 0) {
      this.showToast(I18N.t('select_shop_first') || 'Please select a shop first', 'error');
      return;
    }
    const shopId = activeId;
    const shop = DB.getShop(shopId);
    const today = DB.getTodayDate();

    // Check if shift already exists for today or if editing
    const todayShifts = DB.getShiftsForShopByDate(shopId, today);
    const targetShift = existingShift || (todayShifts.length > 0 ? todayShifts[0] : null);
    const isEditMode = !!targetShift;
    this.editingShiftId = targetShift ? targetShift.id : null;

    // Morning shift & previous shift lookup
    const morningShift = todayShifts.find(s => s.shiftType === 'morning' || s.status === 'morning_active');
    const shopShifts = DB.getShiftsForShop(shopId);
    const prevShift = shopShifts.find(s => s.date < today && (parseFloat(s.countedCash || s.actualCountedCash || s.openingFloat) || 0) > 0);
    const prevClosingCash = prevShift ? (parseFloat(prevShift.countedCash || prevShift.actualCountedCash) || 0) : 0;

    // Determine default Float (only from today's morning shift - never from yesterday)
    let defaultFloat = 0;
    if (targetShift && (parseFloat(targetShift.openingFloat) || 0) > 0) {
      defaultFloat = parseFloat(targetShift.openingFloat) || 0;
    } else if (morningShift && (parseFloat(morningShift.openingFloat || morningShift.actualCountedCash) || 0) > 0) {
      defaultFloat = parseFloat(morningShift.openingFloat || morningShift.actualCountedCash) || 0;
    }
    // Note: We deliberately do NOT use prevClosingCash as default float.
    // The morning shift modal is where yesterday's balance can be optionally used.

    // Drawer expenses today
    const todayExpenses = DB.getExpensesForShopByDate(shopId, today).filter(e => e.deductFromDrawer !== false && !e.deductFromBalance) /* v77: shop-drawer expenses (reload-drawer ones are in the reload report) */;
    const todayExpensesTotal = todayExpenses.reduce((s, e) => s + (parseFloat(e.amount) || 0), 0);
    const defaultExpenses = Math.max(parseFloat(targetShift?.drawerExpenses || targetShift?.totalExpenses) || 0, todayExpensesTotal);

    const isMorningOnlyTarget = targetShift && (targetShift.shiftType === 'morning' || targetShift.status === 'morning_active');
    const initialCashier = this.currentBranchCashierName || (targetShift ? (targetShift.cashierName || targetShift.cashier || '') : (morningShift ? (morningShift.cashierName || morningShift.cashier || '') : ''));
    const shopCashiers = DB.getShopCashiers(shopId);
    const initialPosGross = targetShift ? (targetShift.posGrossSales || targetShift.posSales || 0) : 0;
    const initialPosCard = targetShift ? (targetShift.posCardSales || targetShift.posCard || 0) : 0;

    // Counted Cash: Always start at 0 for fresh note counting. If editing a saved shift, restore previous count.
    let initialCounted = 0;
    if (targetShift && !isMorningOnlyTarget && (parseFloat(targetShift.countedCash || targetShift.actualCountedCash) || 0) > 0) {
      initialCounted = parseFloat(targetShift.countedCash || targetShift.actualCountedCash) || 0;
    }
    // Note: We do NOT pre-fill from morning float. Staff must count the full drawer independently.
    const initialSpecialNotes = targetShift ? (targetShift.specialNotes || targetShift.cashNote || '') : '';
    const initialNotes = targetShift ? (targetShift.notes || targetShift.note || '') : '';
    // Evening Note Counter always starts FRESH: staff counts full drawer (morning float + sales)
    this.lastShiftDenominations = (targetShift && !isMorningOnlyTarget && targetShift.denominations) ? targetShift.denominations : null;

    const bodyHtml = `
      <form id="shiftSummaryForm" style="display:flex; flex-direction:column; gap:10px;">
        <div class="form-group" style="margin-bottom:2px; background:rgba(79,70,229,0.06); padding:8px 12px; border-radius:var(--radius-sm); border:1px solid rgba(79,70,229,0.25);">
          <label class="form-label" style="font-weight:800; color:var(--accent-purple); margin-bottom:4px;">🏪 Branch / Shop (ශාඛාව)</label>
          ${this.isBranchCashier() ? `
            <div style="font-weight:800; color:var(--accent-blue); padding:6px 0;">🏪 ${shop ? shop.name : ''} <span style="font-size:0.75rem; background:rgba(14,165,233,0.15); padding:2px 8px; border-radius:12px; margin-left:6px;">🔒 Cashier</span></div>
            <input type="hidden" id="shiftModalShopSelect" value="${shopId}">
          ` : `
          <select class="form-input" id="shiftModalShopSelect" style="font-weight:700;" onchange="App.showShiftSummaryModal(null, this.value)">
            ${shops.map(s => `<option value="${s.id}" ${s.id === shopId ? 'selected' : ''}>🏪 ${s.name}</option>`).join('')}
          </select>
          `}
        </div>
        <div style="font-size:0.82rem; color:var(--text-secondary); display:flex; justify-content:space-between; align-items:center; padding-bottom:6px; border-bottom:1px solid var(--border-glass);">
          <div>🏪 <strong>${shop ? shop.name : ''}</strong> | 📅 ${DB.formatDate(today)} ${isEditMode ? '<span class="badge" style="background:#f59e0b; color:#000; font-weight:800; margin-left:6px; padding:2px 6px;">✏️ EDITING TODAY</span>' : ''}</div>
          <button type="button" class="btn btn-xs btn-ghost" onclick="App.showAddExpenseModal(true)" style="font-size:0.75rem; color:var(--accent-red); border:1px solid rgba(228,0,43,0.3); padding:2px 8px;">+ Add Expense</button>
        </div>

        ${isEditMode ? (isMorningOnlyTarget ? `
          <div style="background:rgba(245,158,11,0.12); border:1.5px solid #f59e0b; border-radius:var(--radius-sm); padding:10px 14px; font-size:0.84rem; color:var(--text-primary);">
            🌅 <strong>ආරම්භක මුදල (Shift ON Float: ${DB.formatCurrency(defaultFloat)}) ස්වයංක්‍රීයව එක් කර ඇත:</strong> කරුණාකර සවස් කාලයේ සම්පූර්ණ විකුණුම් හා ලාච්චුවේ ගැණූ මුදල් (Shift OFF) ඇතුළත් කරන්න.
          </div>
        ` : `
          <div style="background:rgba(245,158,11,0.12); border:1.5px solid #f59e0b; border-radius:var(--radius-sm); padding:10px 14px; font-size:0.84rem; color:var(--text-primary);">
            ✏️ <strong>අද දින ශිෆ්ට් සටහන සංස්කරණය (Editing Today's Shift):</strong> ඔබ සිදුකරන සංශෝධන අද දින ගිණුමට කෙලින්ම යාවත්කාලීන වේ. වෙනම පේළි සෑදෙන්නේ නැත.
          </div>
        `) : ''}

        <!-- Shift Type & Cashier Name -->
        <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap:8px;">
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label" style="font-size:0.75rem; margin-bottom:2px;">${I18N.t('shift_type') || 'Shift Type'}</label>
            <select class="form-select" id="shiftModalType" style="padding:6px 8px; font-size:0.85rem; height:34px;">
              <option value="evening" selected>🌙 ${I18N.t('shift_evening') || 'Evening Closing'}</option>
              <option value="morning">🌅 ${I18N.t('shift_morning') || 'Morning Shift'}</option>
              <option value="fullday">☀️ ${I18N.t('shift_fullday') || 'Full Day Closing'}</option>
            </select>
          </div>
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label" style="font-size:0.75rem; margin-bottom:2px;">${I18N.t('upd_emp_name') || 'Cashier Name'} *</label>
            ${shopCashiers.length > 0 ? `
              <select class="form-input" style="padding:4px 6px; font-size:0.85rem; height:34px; font-weight:700;" onchange="App.onShiftCashierSelectChange(this, 'shiftModalCashier')">
                <option value="">-- Cashier තෝරන්න --</option>
                ${shopCashiers.map(c => `<option value="${c}" ${c === initialCashier ? 'selected' : ''}>👤 ${c}</option>`).join('')}
                <option value="__CUSTOM__">➕ වෙනත් නමක්...</option>
              </select>
              <input type="text" class="form-input" id="shiftModalCashier" placeholder="e.g. Kasun" list="employeeNameSuggestions" autocomplete="off" value="${initialCashier}" style="padding:6px 8px; font-size:0.85rem; height:34px; margin-top:4px; display:${(shopCashiers.includes(initialCashier) && initialCashier) ? 'none' : 'block'};" required>
            ` : `
              <input type="text" class="form-input" id="shiftModalCashier" placeholder="e.g. Kasun" list="employeeNameSuggestions" autocomplete="off" value="${initialCashier}" style="padding:6px 8px; font-size:0.85rem; height:34px;" required>
            `}
          </div>
        </div>

        <!-- 4-Step POS Sales & Float Breakdown -->
        <div style="background:rgba(0,0,0,0.02); border:1px solid var(--border-glass); border-radius:var(--radius-sm); padding:10px 12px;">
          <div style="font-size:0.78rem; font-weight:800; text-transform:uppercase; color:var(--text-muted); margin-bottom:8px;">
            💵 POS Sales & Cash Drawer Flow
          </div>
          <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap:8px;">
            <div class="form-group" style="margin-bottom:0;" id="shiftFloatGroup">
              <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:2px;">
                <label class="form-label" style="font-size:0.75rem; margin-bottom:0; color:var(--accent-gold); font-weight:800;">1. Opening Float (ආරම්භක මුදල)</label>
                <!-- Yesterday balance auto-fill removed: Float comes from Morning Shift only -->
              </div>
              <input type="number" step="0.01" min="0" class="form-input" id="shiftModalFloat" value="${defaultFloat}" style="padding:6px 8px; font-size:0.95rem; font-weight:700; height:34px;">
            </div>
            <div class="form-group" style="margin-bottom:0;" id="shiftPosCashGroup">
              <label class="form-label" style="font-size:0.75rem; margin-bottom:2px; color:var(--accent-blue); font-weight:800;">2. 🛒 Total POS Sales (මුළු විකුණුම්)</label>
              <input type="number" step="0.01" min="0" class="form-input" id="shiftModalPosCash" placeholder="0.00" value="${initialPosGross}" style="padding:6px 8px; font-size:1.05rem; font-weight:800; color:var(--accent-blue); height:34px; border:1px solid rgba(59,130,246,0.4);">
            </div>
            <div class="form-group" style="margin-bottom:0;" id="shiftPosCardGroup">
              <label class="form-label" style="font-size:0.72rem; margin-bottom:2px; color:var(--accent-purple); font-weight:700;">3. Less: Card & Online Transactions (කාඩ්පත් හා බැංකු / ඔන්ලයින් ගෙවීම්)</label>
              <input type="number" step="0.01" min="0" class="form-input" id="shiftModalPosCard" placeholder="0.00" value="${initialPosCard}" style="padding:6px 8px; font-size:0.85rem; height:34px;">
              <div style="font-size:0.67rem; color:var(--text-muted); margin-top:2px;">(කාඩ්පත්, Bank QR, Transfers හෝ බැංකුවට ගිය බිල්පත්)</div>
            </div>
            <div class="form-group" style="margin-bottom:0;" id="shiftExpensesGroup">
              <label class="form-label" style="font-size:0.72rem; margin-bottom:2px; color:var(--accent-red); font-weight:700;">4. Less: Drawer Expenses (වියදම්)</label>
              <input type="number" step="0.01" min="0" class="form-input" id="shiftModalExpenses" value="${defaultExpenses}" style="padding:6px 8px; font-size:0.85rem; color:var(--accent-red); font-weight:700; height:34px;">
            </div>
          </div>
          ${todayExpenses.length > 0 ? `
            <div style="font-size:0.74rem; color:var(--accent-red); font-weight:700; margin-top:6px; background:rgba(239,68,68,0.06); padding:4px 8px; border-radius:4px;">
              💸 අද දවසේ සටහන් කළ වියදම් (${todayExpenses.length}): ${todayExpenses.map(e => (e.description || e.category || 'Expense') + ': Rs.' + DB.formatCurrency(e.amount)).join(' | ')}
            </div>
          ` : ''}
        </div>

        <!-- Expected Cash in Drawer Breakdown -->
        <div style="background:rgba(2,132,199,0.08); border:1.5px solid rgba(2,132,199,0.3); border-radius:var(--radius-sm); padding:10px 14px; display:flex; justify-content:space-between; align-items:center;" id="shiftExpectedRow">
          <div>
            <div style="font-weight:800; font-size:0.85rem; color:var(--accent-blue);">Expected Cash in Drawer (ලාච්චුවේ තිබිය යුතු මුදල):</div>
            <div style="font-size:0.72rem; color:var(--text-muted); margin-top:2px;">[ 1. Float ] + [ 2. Total POS - 3. Card/Online ] - [ 4. Expenses ]</div>
          </div>
          <div style="font-size:1.35rem; font-weight:900; color:var(--accent-blue);" id="shiftModalExpectedVal">Rs.0.00</div>
        </div>

        <!-- Actual Counted Cash in Drawer -->
        <div class="form-group" style="margin-bottom:0; background:rgba(245,158,11,0.08); border:1px solid rgba(245,158,11,0.3); border-radius:var(--radius-sm); padding:8px 12px;">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px; flex-wrap:wrap; gap:6px;">
            <label class="form-label" style="font-weight:800; color:var(--accent-gold); font-size:0.82rem; margin-bottom:0;" id="shiftCountedLabel">💵 5. Actual Counted Cash in Drawer (ගණන් කළ මුදල)</label>
            <div style="display:flex; gap:6px;">
              <button type="button" class="btn btn-xs btn-ghost" onclick="const exp=parseFloat(document.getElementById('shiftModalExpectedVal')?.textContent?.replace(/[^0-9.]/g,'')) || 0; const el=document.getElementById('shiftModalCounted'); if(el){ el.value=exp; el.dispatchEvent(new Event('input')); }" style="font-size:0.72rem; padding:2px 8px; color:var(--accent-green); border:1px solid rgba(34,197,94,0.4); font-weight:700;" title="Expected මුදලම ලාච්චුවේ ඇති නම් ක්ෂණිකව පුරවන්න">
                💵 Expected මුදල පුරවන්න
              </button>
              <button type="button" class="btn btn-xs btn-primary" onclick="App.openDenominationModalForShiftModal()" style="font-size:0.75rem; padding:3px 10px; font-weight:700; background:#f59e0b; border:none; color:#000;">🧮 Count Notes (5000, 2000...)</button>
            </div>
          </div>
          <input type="number" step="0.01" min="0" class="form-input" id="shiftModalCounted" placeholder="0.00" value="${initialCounted}" style="font-size:1.25rem; font-weight:900; padding:6px 10px; text-align:right;">
          <div id="shiftCountedDenomsSummary" style="font-size:0.75rem; color:var(--accent-gold); font-weight:700; margin-top:4px;"></div>
        </div>

        <!-- Tally Verdict Live Badge -->
        <div style="display:flex; justify-content:space-between; align-items:center; padding:8px 12px; border-radius:var(--radius-sm); background:var(--bg-glass); border:1px solid var(--border-glass);" id="shiftModalVerdictBar">
          <div style="font-weight:700; font-size:0.82rem;">POS vs Cash Tally Verdict (ශේෂය):</div>
          <div id="shiftModalVerdictBadge"><span class="tally-badge balanced">✅ Balanced (Rs. 0.00)</span></div>
        </div>

        <!-- Special Cash Notes / Remarks -->
        <div class="form-group" style="margin-bottom:0;">
          <label class="form-label" style="font-size:0.78rem; font-weight:700; color:var(--accent-purple); margin-bottom:2px;">📝 විශේෂ මුදල් සටහන් (Special Cash Notes / Remarks)</label>
          <textarea class="form-input" id="shiftModalSpecialNotes" rows="2" style="font-size:0.85rem; padding:6px 8px; resize:none;" placeholder="උදා: රු. 2,000 ක් මාරු කර දුන්නා / අමතර මුදලක් හෝ විශේෂ හේතු මෙතැන සටහන් කරන්න...">${initialSpecialNotes}</textarea>
        </div>

        <div class="form-group" style="margin-bottom:0;">
          <input type="text" class="form-input" id="shiftModalNotes" placeholder="Optional general note / cashier remarks" value="${initialNotes}" style="font-size:0.8rem; padding:4px 8px;">
        </div>
      </form>
    `;

    const title = isMorningOnlyTarget
      ? `🌙 Evening Shift Close & Cash Tally (සවස ශිෆ්ට් එක Close කිරීම) - ${shop ? shop.name : ''}`
      : (isEditMode ? `✏️ Edit Today's Shift Closing - ${shop ? shop.name : ''}` : `🌙 ${I18N.t('shift_evening_close_title') || 'Evening Shift Close & POS Tally'}`);

    const saveBtnText = isMorningOnlyTarget
      ? '🌙 Close & Save Shift (සවස ශිෆ්ට් එක Close කරන්න)'
      : (isEditMode ? '💾 Update Shift (යාවත්කාලීන කරන්න)' : '🌙 Close & Save Shift (ශිෆ්ට් එක Close කර සුරකින්න)');
    const saveBtnBg = isMorningOnlyTarget ? '#2563eb' : (isEditMode ? '#f59e0b' : '#2563eb');
    const saveBtnColor = isMorningOnlyTarget ? '#fff' : (isEditMode ? '#000' : '#fff');

    this.showModal(
      title,
      bodyHtml,
      `
        <button type="button" class="btn btn-ghost" onclick="App.closeModal(); App.editingShiftId = null;">❌ ${I18N.currentLang === 'si' ? 'වසන්න (Close)' : 'Close'}</button>
        <button type="button" class="btn btn-primary" onclick="App.saveShiftSummaryModal('save')" style="font-weight:800; background:${saveBtnBg}; border-color:${saveBtnBg}; color:${saveBtnColor};">${saveBtnText}</button>
        <button type="button" class="btn btn-success" onclick="App.saveShiftSummaryModal('whatsapp')" style="background:#16a34a; border-color:#16a34a; font-weight:800;">📲 ${isMorningOnlyTarget ? 'Close & WhatsApp' : (isEditMode ? 'Update & WhatsApp' : 'Close & WhatsApp')}</button>
        <button type="button" class="btn btn-info" onclick="App.saveShiftSummaryModal('pdf')" style="font-weight:800;">📄 ${isMorningOnlyTarget ? 'Close & Print PDF' : (isEditMode ? 'Update & Print PDF' : 'Close & Print PDF')}</button>
      `
    );

    // Setup live calculation
    const recalculate = () => {
      const fl = parseFloat(document.getElementById('shiftModalFloat')?.value) || 0;
      const gross = parseFloat(document.getElementById('shiftModalPosCash')?.value) || 0;
      const card = parseFloat(document.getElementById('shiftModalPosCard')?.value) || 0;
      const posCash = Math.max(0, gross - card);
      const exp = parseFloat(document.getElementById('shiftModalExpenses')?.value) || 0;
      const expected = fl + posCash - exp;
      const counted = parseFloat(document.getElementById('shiftModalCounted')?.value) || 0;
      const diff = counted - expected;

      const expValEl = document.getElementById('shiftModalExpectedVal');
      if (expValEl) expValEl.textContent = DB.formatCurrency(expected);

      const badgeEl = document.getElementById('shiftModalVerdictBadge');
      if (badgeEl) {
        if (Math.abs(diff) <= 0.01) {
          badgeEl.innerHTML = '<span class="tally-badge balanced" style="font-size:0.9rem; padding:4px 12px;">✅ 100% Balanced (Rs. 0.00)</span>';
        } else if (diff > 0.01) {
          badgeEl.innerHTML = `<span class="tally-badge excess" style="font-size:0.9rem; padding:4px 12px;">🟢 Cash Excess (+${DB.formatCurrency(diff)})</span>`;
        } else {
          badgeEl.innerHTML = `<span class="tally-badge shortage" style="font-size:0.9rem; padding:4px 12px;">🔴 Cash Shortage (-${DB.formatCurrency(Math.abs(diff))})</span>`;
        }
      }
    };

    ['shiftModalFloat', 'shiftModalPosCash', 'shiftModalPosCard', 'shiftModalExpenses', 'shiftModalCounted'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('input', recalculate);
    });

    // Invalidate stale note breakdown if user manually alters or clears counted cash
    const countedInputEl = document.getElementById('shiftModalCounted');
    if (countedInputEl) {
      countedInputEl.addEventListener('input', () => {
        const counted = parseFloat(countedInputEl.value) || 0;
        if (this.lastShiftDenominations) {
          const d = this.lastShiftDenominations;
          const dSum = (d.n5000||0)*5000 + (d.n2000||0)*2000 + (d.n1000||0)*1000 +
                       (d.n500||0)*500 + (d.n100||0)*100 + (d.n50||0)*50 +
                       (d.n20||0)*20 + (d.n10||0)*10 + (parseFloat(d.coins)||0);
          if (Math.abs(dSum - counted) > 0.01) {
            this.lastShiftDenominations = null;
            const sumEl = document.getElementById('shiftCountedDenomsSummary');
            if (sumEl) sumEl.textContent = '';
          }
        }
      });
    }

    // Populate initial denominations summary if present
    if (this.lastShiftDenominations) {
      const sumEl = document.getElementById('shiftCountedDenomsSummary');
      const md = this.lastShiftDenominations;
      const parts = [];
      if (md.n5000) parts.push(`5,000×${md.n5000}`);
      if (md.n2000) parts.push(`2,000×${md.n2000}`);
      if (md.n1000) parts.push(`1,000×${md.n1000}`);
      if (md.n500) parts.push(`500×${md.n500}`);
      if (md.n100) parts.push(`100×${md.n100}`);
      if (md.n50) parts.push(`50×${md.n50}`);
      if (md.n20) parts.push(`20×${md.n20}`);
      if (md.n10) parts.push(`10×${md.n10}`);
      if (md.coins) parts.push(`Coins: ${md.coins}`);
      if (sumEl && parts.length > 0) sumEl.textContent = '🧮 Notes: ' + parts.join(', ');
    }

    recalculate();
  },

  openDenominationModalForShiftModal() {
    const cntInp = document.getElementById('shiftModalCounted');
    const curVal = cntInp ? (parseFloat(cntInp.value) || 0) : 0;
    let initialDenoms = this.lastShiftDenominations || null;
    if (initialDenoms) {
      const d = initialDenoms;
      const dSum = (d.n5000||0)*5000 + (d.n2000||0)*2000 + (d.n1000||0)*1000 +
                   (d.n500||0)*500 + (d.n100||0)*100 + (d.n50||0)*50 +
                   (d.n20||0)*20 + (d.n10||0)*10 + (parseFloat(d.coins)||0);
      if (Math.abs(dSum - curVal) > 0.01) {
        initialDenoms = null;
      }
    }

    this.openDenominationModal((total, denoms) => {
      if (cntInp) {
        cntInp.value = total;
        cntInp.dispatchEvent(new Event('input', { bubbles: true }));
      }
      this.lastShiftDenominations = denoms;
      const sumEl = document.getElementById('shiftCountedDenomsSummary');
      if (sumEl && denoms) {
        const parts = DB.formatDenominationsText(denoms, false);
        sumEl.textContent = (parts.length > 0 && total > 0) ? '🧮 Notes: ' + parts.join(', ') : '';
      }
    }, initialDenoms);
  },

  saveShiftSummaryModal(action = 'pdf') {
    const shopSelectEl = document.getElementById('shiftModalShopSelect');
    const shopId = (shopSelectEl && shopSelectEl.value) ? shopSelectEl.value : DB.getActiveShopId();
    if (!shopId) return;

    const shiftType = document.getElementById('shiftModalType')?.value || 'evening';
    const cashier = document.getElementById('shiftModalCashier')?.value?.trim() || 'Cashier';
    DB.saveEmployee(cashier, 'Cashier');
    this.refreshEmployeeDatalist();
    const openingFloat = parseFloat(document.getElementById('shiftModalFloat')?.value) || 0;
    const posGrossSales = parseFloat(document.getElementById('shiftModalPosCash')?.value) || 0;
    const posCardSales = parseFloat(document.getElementById('shiftModalPosCard')?.value) || 0;
    const posCashSales = Math.max(0, posGrossSales - posCardSales);
    const posChequeSales = 0;

    const drawerExpenses = parseFloat(document.getElementById('shiftModalExpenses')?.value) || 0;
    const countedCash = parseFloat(document.getElementById('shiftModalCounted')?.value) || 0;
    const specialNotes = document.getElementById('shiftModalSpecialNotes')?.value?.trim() || '';
    const notes = document.getElementById('shiftModalNotes')?.value?.trim() || '';

    // Pure Shop Cashier Tally: Float + POS Cash - Drawer Expenses (NO RELOAD)
    const expectedCash = openingFloat + posCashSales - drawerExpenses;
    const difference = countedCash - expectedCash;
    const netMargin = countedCash - openingFloat;
    let status = 'balanced';
    if (openingFloat === 0 && countedCash === 0 && posGrossSales === 0) {
      status = 'unsettled';
    } else if (difference > 0.01) {
      status = 'excess';
    } else if (difference < -0.01) {
      status = 'shortage';
    }

    // Validate that stored note count matches the counted cash
    let validDenoms = this.lastShiftDenominations || null;
    if (validDenoms) {
      const d = validDenoms;
      const dSum = (d.n5000||0)*5000 + (d.n2000||0)*2000 + (d.n1000||0)*1000 +
                   (d.n500||0)*500 + (d.n100||0)*100 + (d.n50||0)*50 +
                   (d.n20||0)*20 + (d.n10||0)*10 + (parseFloat(d.coins)||0);
      if (Math.abs(dSum - countedCash) > 0.01) {
        validDenoms = null;
      }
    }

    const shiftData = {
      shopId,
      shiftType,
      shiftName: shiftType === 'morning' ? 'Morning Shift Open' : 'Daily Evening Closing',
      cashier,
      cashierName: cashier,
      openingFloat,
      posGrossSales,
      posSales: posGrossSales,
      posCashSales,
      posCardSales,
      posChequeSales,
      reloadCashInDrawer: 0,
      reloadCashCollected: 0,
      drawerExpenses,
      totalExpenses: drawerExpenses,
      expectedCash,
      countedCash,
      actualCountedCash: countedCash,
      difference,
      netMargin,
      status,
      specialNotes,
      cashNote: specialNotes,
      notes,
      note: notes,
      denominations: validDenoms
    };

    let savedShift;
    if (this.editingShiftId) {
      savedShift = DB.updateShift(this.editingShiftId, shiftData);
      this.showToast('✅ අද දින ශිෆ්ට් ගිණුම සාර්ථකව යාවත්කාලීන විය (Shift updated)!', 'success');
      this.editingShiftId = null;
    } else {
      savedShift = DB.addShift(shiftData);
      this.showToast('✅ දෛනික ශිෆ්ට් ගිණුම සාර්ථකව සුරැකිණි (Shift saved)!', 'success');
    }

    this.lastShiftDenominations = null;
    this.closeModal();

    if (this.currentPage === 'shifts') {
      this.renderShiftsPage();
    }
    this.renderDashboard();
    this.updateDashboardShiftStatusBanner();

    if (action === 'pdf' && savedShift) {
      setTimeout(() => this.printShiftSlip(savedShift.id), 300);
    } else if (action === 'whatsapp' && savedShift) {
      setTimeout(() => this.shareShiftViaWhatsApp(savedShift.id), 300);
    }
  },

  promptDeleteShift(shiftId) {
    const isSi = I18N.currentLang === 'si';
    this.showAdminPasswordModal(() => {
      DB.deleteShift(shiftId);
      this.showToast(isSi ? '✅ ශිෆ්ට් සටහන සාර්ථකව මකා දමන ලදී' : '✅ Shift record deleted', 'info');
      this.renderShiftsPage();
      this.renderDashboard();
    }, isSi ? '🔐 මකා දැමීම සඳහා Admin PIN ඇතුළත් කරන්න' : '🔐 Enter Admin PIN to Delete', { forcePin: true, grantSession: false });
  },

  shareShiftViaWhatsApp(shiftId) {
    const shifts = DB.getShifts();
    const s = shifts.find(x => x.id === shiftId);
    if (!s) {
      this.showToast('Shift not found', 'error');
      return;
    }
    const shop = DB.getShop(s.shopId);
    const shopName = shop ? shop.name : 'Methmi Mobile';

    const posCash = s.posCashSales || 0;
    const posCard = s.posCardSales || 0;
    const posCheque = s.posChequeSales || 0;
    const posTotal = s.posGrossSales || s.posSales || (posCash + posCard + posCheque);

    let msg = `🏢 *METHMI MOBILE (PVT) LTD*\n` +
      `(Reg BR: PV-00352350 | Web: methmimobile.com)\n` +
      `Hotlines: 0752 335 533 / 0753 028 100 / 0768 364 413\n` +
      `Mutur • Batticaloa Rd • Serunuwara\n` +
      `---------------------------------\n` +
      `🌙 *DAILY CASHIER SHIFT RECONCILIATION SLIP*\n`;
    msg += `📅 Date: ${DB.formatDate(s.date)}\n`;
    msg += `⏰ Time: ${DB.formatTime(s.timestamp)}\n`;
    msg += `🏪 Branch: ${s.shopId ? (DB.getShop(s.shopId)?.name || 'Shop') : 'Shop'}\n`;
    msg += `🧑‍💼 Cashier: ${s.cashier || s.cashierName || 'Staff'}\n`;
    msg += `🔖 Shift: ${s.shiftType ? s.shiftType.toUpperCase() : 'EVENING'}\n`;
    msg += `=================================\n\n`;

    msg += `🛒 *1. ERP POS SYSTEM BILLS (ERP විකුණුම්):*\n`;
    msg += `• Gross POS Sales (මුළු සේල් එක): ${DB.formatCurrency(posTotal)}\n`;
    msg += `• (-) Card & Online (කාඩ්/බැංකු): -${DB.formatCurrency(posCard)}\n`;
    if (posCheque > 0) msg += `• (-) Cheque / Bank Transfer: -${DB.formatCurrency(posCheque)}\n`;
    msg += `👉 *Net POS Cash to Drawer: ${DB.formatCurrency(posCash)}*\n\n`;

    msg += `💵 *2. CASH DRAWER FLOW (ලාච්චුවේ මුදල් ගලායාම):*\n`;
    msg += `• (+) Opening Float (Shift ON): ${DB.formatCurrency(s.openingFloat || 0)}\n`;
    msg += `• (+) Net POS Cash to Drawer: +${DB.formatCurrency(posCash)}\n`;
    msg += `• (-) Drawer Expenses (ලාච්චු වියදම්): -${DB.formatCurrency(s.drawerExpenses || s.totalExpenses || 0)}\n`;
    msg += `👉 *EXPECTED CASH IN DRAWER: ${DB.formatCurrency(s.expectedCash || 0)}*\n\n`;

    msg += `🧮 *3. ACTUAL PHYSICAL CASH COUNTED (ලාච්චුවේ ගැණූ සැබෑ මුදල):*\n`;
    const noteLines = DB.formatDenominationsText(s.denominations, true);
    if (noteLines.length > 0) {
      msg += noteLines.join('\n') + '\n';
    }
    msg += `👉 *TOTAL PHYSICAL COUNTED: ${DB.formatCurrency(s.countedCash || s.actualCountedCash || 0)}*\n\n`;

    const diff = s.difference || 0;
    msg += `=================================\n`;
    msg += `⚖️ *4. TALLY RECONCILIATION VERDICT (ERP POS vs CASH DRAWER):*\n`;
    msg += `• Expected Cash: ${DB.formatCurrency(s.expectedCash || 0)} | Actual Counted: ${DB.formatCurrency(s.countedCash || s.actualCountedCash || 0)}\n`;
    if (Math.abs(diff) < 0.01) {
      msg += `• *VERDICT: ✅ 100% BALANCED (Diff: Rs. 0.00)*\n`;
      msg += `• (ලාච්චුවේ මුදල් සහ ERP බිල්පත් ශතයටම සමබරයි)\n`;
    } else if (diff > 0) {
      msg += `• *VERDICT: 🟢 CASH EXCESS (+${DB.formatCurrency(diff)})*\n`;
      msg += `• ⚠️ ලාච්චුවේ මුදල් වැඩියි (ERP බිල්පත් නොදා මුදල් ලබාගැනීමක් විය හැක)\n`;
    } else {
      msg += `• *VERDICT: 🔴 CASH SHORTAGE (-${DB.formatCurrency(Math.abs(diff))})*\n`;
      msg += `• ⚠️ ලාච්චුවේ මුදල් අඩුයි (මුදල් අඩුවක් හෝ බිල්පත් වැරදීමක්)\n`;
    }

    if (s.specialNotes || s.cashNote) {
      msg += `\n📝 *SPECIAL CASH NOTE:*\n${s.specialNotes || s.cashNote}\n`;
    }

    if (s.notes || s.note) {
      msg += `\n📌 *Remarks:* ${s.notes || s.note}\n`;
    }

    msg += `\n=================================\n`;
    msg += `Generated via Methmi Shop Tracker`;

    const url = `https://wa.me/?text=${encodeURIComponent(msg)}`;
    window.open(url, '_blank');
  },

  printTodayShiftSlip() {
    const shopId = DB.getActiveShopId();
    const today = DB.getTodayDate();
    const todayShifts = shopId ? DB.getShiftsForShopByDate(shopId, today) : DB.getShiftsByDate(today);
    if (todayShifts.length === 0) {
      this.showToast('No shift closed today yet', 'info');
      return;
    }
    this.printShiftSlip(todayShifts[0].id);
  },

  printShiftSlip(shiftId) {
    const shifts = DB.getShifts();
    const s = shifts.find(x => x.id === shiftId);
    if (!s) {
      this.showToast('Shift not found', 'error');
      return;
    }
    const shop = DB.getShop(s.shopId);
    const shopName = shop ? shop.name : 'Shop Payment Tracker';

    const posCash = s.posCashSales || 0;
    const posCard = s.posCardSales || 0;
    const posCheque = s.posChequeSales || 0;
    const posTotal = s.posGrossSales || s.posSales || (posCash + posCard + posCheque);

    const denoms = s.denominations || {};
    const denomMultipliers = [
      { key: 'n5000', label: 'Rs. 5,000', val: 5000 },
      { key: 'n2000', label: 'Rs. 2,000', val: 2000 },
      { key: 'n1000', label: 'Rs. 1,000', val: 1000 },
      { key: 'n500',  label: 'Rs. 500',   val: 500 },
      { key: 'n100',  label: 'Rs. 100',   val: 100 },
      { key: 'n50',   label: 'Rs. 50',    val: 50 },
      { key: 'n20',   label: 'Rs. 20',    val: 20 },
      { key: 'n10',   label: 'Rs. 10',    val: 10 },
      { key: 'coins', label: 'Coins',     val: 1 }
    ];

    let denomRows = '';
    denomMultipliers.forEach(d => {
      const count = denoms[d.key] || 0;
      if (count > 0 || d.key === 'coins' && count > 0) {
        const sub = d.key === 'coins' ? count : count * d.val;
        denomRows += `
          <tr>
            <td style="padding:4px 8px; border:1px solid #ddd;">${d.label}</td>
            <td style="padding:4px 8px; text-align:center; border:1px solid #ddd;">${count}</td>
            <td style="padding:4px 8px; text-align:right; border:1px solid #ddd;">${DB.formatCurrency(sub)}</td>
          </tr>
        `;
      }
    });

    if (!denomRows) {
      denomRows = `<tr><td colspan="3" style="padding:8px; text-align:center; color:#777; border:1px solid #ddd;">Counted directly as cash: ${DB.formatCurrency(s.countedCash || s.actualCountedCash || 0)}</td></tr>`;
    }

    const diff = s.difference || 0;
    const verdictText = s.status === 'balanced' ? 'BALANCED (Rs. 0.00)' : s.status === 'excess' ? `CASH EXCESS (+${DB.formatCurrency(diff)})` : `CASH SHORTAGE (-${DB.formatCurrency(Math.abs(diff))})`;
    const verdictColor = s.status === 'balanced' ? '#16a34a' : s.status === 'excess' ? '#0284c7' : '#e4002b';

    const notesArr = DB.formatDenominationsText(s.denominations, true) || [];
    const notesBlock = notesArr.length > 0 ? "🧮 *ලාච්චුවේ ගැණූ මුදල් නෝට්ටු විස්තරය (NOTES BREAKDOWN):*\n" + notesArr.join("\n") + "\n\n" : "";
    const specialNoteStr = (s.specialNotes || s.cashNote || '').replace(/\r?\n/g, ' ').replace(/"/g, "'");
    const specialNoteBlock = specialNoteStr ? "📝 *SPECIAL NOTE:* " + specialNoteStr + "\n\n" : "";

    const waMsgSlip = "🏢 *METHMI MOBILE (PVT) LTD*\n" +
      "(Reg BR: PV-00352350 | Web: methmimobile.com)\n" +
      "Hotlines: 0752 335 533 / 0753 028 100 / 0768 364 413\n" +
      "Mutur • Batticaloa Rd • Serunuwara\n" +
      "---------------------------------\n" +
      "🌙 *DAILY CASHIER SHIFT RECONCILIATION SLIP*\n" +
      "📅 Date: " + DB.formatDate(s.date) + "\n" +
      "⏰ Time: " + DB.formatTime(s.timestamp) + "\n" +
      "🏪 Branch: " + (shop ? shop.name : 'Shop') + "\n" +
      "🧑‍💼 Cashier: " + (s.cashier || s.cashierName || 'Staff') + "\n" +
      "🔖 Shift: " + (s.shiftType || 'EVENING').toUpperCase() + "\n" +
      "=================================\n\n" +
      "🛒 *1. ERP POS SYSTEM BILLS (ERP විකුණුම්):*\n" +
      "• Gross POS Sales: " + DB.formatCurrency(posTotal) + "\n" +
      "• (-) Card & Online: -" + DB.formatCurrency(posCard) + "\n" +
      (posCheque > 0 ? "• (-) Cheque / Bank Transfer: -" + DB.formatCurrency(posCheque) + "\n" : "") +
      "👉 *Net POS Cash to Drawer: " + DB.formatCurrency(posCash) + "*\n\n" +
      "💵 *2. CASH DRAWER FLOW (ලාච්චුවේ මුදල් ගලායාම):*\n" +
      "• (+) Opening Float (Shift ON): " + DB.formatCurrency(s.openingFloat || 0) + "\n" +
      "• (+) Net POS Cash to Drawer: +" + DB.formatCurrency(posCash) + "\n" +
      "• (-) Drawer Expenses: -" + DB.formatCurrency(s.drawerExpenses || s.totalExpenses || 0) + "\n" +
      "👉 *EXPECTED CASH IN DRAWER: " + DB.formatCurrency(s.expectedCash || 0) + "*\n\n" +
      "🧮 *3. ACTUAL PHYSICAL CASH COUNTED (ලාච්චුවේ ගැණූ සැබෑ මුදල):*\n" +
      notesBlock +
      "👉 *TOTAL PHYSICAL COUNTED: " + DB.formatCurrency(s.countedCash || s.actualCountedCash || 0) + "*\n\n" +
      "=================================\n" +
      "⚖️ *4. TALLY RECONCILIATION VERDICT (ERP POS vs CASH DRAWER):*\n" +
      "• Expected Cash: " + DB.formatCurrency(s.expectedCash || 0) + " | Actual Counted: " + DB.formatCurrency(s.countedCash || s.actualCountedCash || 0) + "\n" +
      (Math.abs(s.difference || 0) < 0.01
        ? "• *VERDICT: ✅ 100% BALANCED (Diff: Rs. 0.00)*\n• (ලාච්චුවේ මුදල් සහ ERP බිල්පත් ශතයටම සමබරයි)\n"
        : ((s.difference || 0) > 0
          ? "• *VERDICT: 🟢 CASH EXCESS (+" + DB.formatCurrency(s.difference) + ")*\n• ⚠️ ලාච්චුවේ මුදල් වැඩියි (ERP බිල්පත් නොදා මුදල් ලබාගැනීමක් විය හැක)\n"
          : "• *VERDICT: 🔴 CASH SHORTAGE (-" + DB.formatCurrency(Math.abs(s.difference)) + ")*\n• ⚠️ ලාච්චුවේ මුදල් අඩුයි (මුදල් අඩුවක් හෝ බිල්පත් වැරදීමක්)\n")) +
      "=================================\n\n" +
      specialNoteBlock +
      (s.notes || s.note ? "📌 *Remarks:* " + (s.notes || s.note) + "\n\n" : "") +
      "*METHMI MOBILE (PVT) LTD*\n" +
      "Main Street, Mutur\n" +
      "Hotlines: 0752 335 533 / 0753 028 100 / 0768 364 413";

    const waSlipUrl = "https://api.whatsapp.com/send?text=" + encodeURIComponent(waMsgSlip);

    const printHtml = `
      <!DOCTYPE html>
      <html>
      <head>
        <title>Daily Shift Reconciliation Slip - ${shopName}</title>
        <style>
          body { font-family: 'Segoe UI', Tahoma, Arial, sans-serif; padding: 20px; color: #111; max-width: 600px; margin: auto; }
          .header { text-align: center; border-bottom: 2px solid #222; padding-bottom: 10px; margin-bottom: 14px; }
          .shop-title { font-size: 1.4rem; font-weight: 800; text-transform: uppercase; }
          .sub-title { font-size: 0.9rem; color: #555; }
          .meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; font-size: 0.85rem; margin-bottom: 14px; background: #f9fafb; padding: 10px; border-radius: 6px; }
          table { width: 100%; border-collapse: collapse; margin-bottom: 12px; font-size: 0.85rem; }
          th { background: #f3f4f6; border: 1px solid #ddd; padding: 6px 8px; }
          td { border: 1px solid #ddd; padding: 6px 8px; }
          .section-head { font-weight: 800; font-size: 0.9rem; margin: 12px 0 6px 0; border-bottom: 1px solid #ccc; padding-bottom: 3px; }
          .verdict-box { border: 2px solid ${verdictColor}; background: #fafafa; border-radius: 6px; padding: 12px; text-align: center; margin: 16px 0; }
          .verdict-title { font-size: 0.85rem; font-weight: 700; color: #555; text-transform: uppercase; }
          .verdict-val { font-size: 1.3rem; font-weight: 900; color: ${verdictColor}; margin-top: 4px; }
          .sig-row { display: flex; justify-content: space-between; margin-top: 40px; padding-top: 10px; font-size: 0.85rem; }
          .sig-line { width: 42%; border-top: 1px solid #444; text-align: center; padding-top: 4px; }
          @media print {
            .no-print { display: none !important; }
            body { padding: 0 !important; }
          }
        </style>
      </head>
      <body>
        <div class="no-print" style="margin-bottom: 16px; display: flex; gap: 10px; background: #1e293b; padding: 12px; border-radius: 8px; justify-content: flex-end; align-items: center;">
          <span style="color:#f8fafc; font-weight:700; margin-right:auto; font-size:1.05rem;">📄 Shop Cashier Settlement Slip</span>
          <button onclick="window.print()" style="padding: 8px 16px; background: #3b82f6; color: white; border: none; border-radius: 6px; cursor: pointer; font-weight: 700;">🖨️ Print / Save as PDF</button>
          <button onclick="shareSlipWhatsAppDirect()" style="padding: 8px 16px; background: #10b981; color: white; border: none; border-radius: 6px; cursor: pointer; font-weight: 700;">📲 WhatsApp Share</button>
          <button onclick="window.close()" style="padding: 8px 16px; background: #475569; color: white; border: none; border-radius: 6px; cursor: pointer; font-weight: 700;">✖ Close</button>
        </div>

        <div class="header">
          <div style="font-size: 1.3rem; font-weight: 900; letter-spacing: 0.5px; color: #0f172a; text-transform: uppercase;">METHMI MOBILE (PVT) LTD</div>
          <div style="font-size: 0.8rem; font-weight: 700; color: #475569; margin-top: 2px;">Reg BR: PV-00352350 | Web: <a href="https://methmimobile.com" target="_blank" style="color: #0284c7; text-decoration: none;">methmimobile.com</a> | Email: methmimobile2014@gmail.com</div>
          <div style="font-size: 0.8rem; font-weight: 600; color: #334155; margin-top: 2px;">📞 Hotlines: 0752 335 533 / 0753 028 100 / 0768 364 413</div>
          <div style="font-size: 0.75rem; color: #64748b; margin-top: 2px;">Head Office: Main Street, Mutur | Branch: Batticaloa Rd, Periyapalam 3rd Cross, Mutur | Serunuwara</div>
          <div style="font-size: 0.95rem; font-weight: 800; color: #1e293b; margin-top: 8px; border-top: 1px dashed #cbd5e1; padding-top: 6px; text-transform: uppercase; letter-spacing: 0.5px;">Daily Evening Shift Reconciliation & Cash Flow Settlement</div>
        </div>

        <div class="meta-grid">
          <div><strong>Date:</strong> ${DB.formatDate(s.date)}</div>
          <div><strong>Closing Time:</strong> ${DB.formatTime(s.timestamp)}</div>
          <div><strong>Cashier:</strong> ${s.cashier || s.cashierName || 'Staff'}</div>
          <div><strong>Shift:</strong> ${(s.shiftType || 'EVENING').toUpperCase()}</div>
        </div>

        <div class="section-head">🛒 POS Machine Sales Breakdown</div>
        <table>
          <tr><td>POS Cash Sales (In Drawer)</td><td style="text-align:right; font-weight:700;">${DB.formatCurrency(posCash)}</td></tr>
          <tr><td>Card & Online Transactions (Bank)</td><td style="text-align:right;">${DB.formatCurrency(posCard)}</td></tr>
          <tr><td>POS Cheque / Bank Transfer</td><td style="text-align:right;">${DB.formatCurrency(posCheque)}</td></tr>
          <tr style="background:#f9fafb; font-weight:800;"><td>Total POS Machine Gross Sales</td><td style="text-align:right;">${DB.formatCurrency(posTotal)}</td></tr>
        </table>

        <div class="section-head">💵 Shop Cash Drawer Flow Reconciliation</div>
        <table>
          <tr><td>1. Opening Cash Float (Shift ON)</td><td style="text-align:right;">${DB.formatCurrency(s.openingFloat || 0)}</td></tr>
          <tr><td>2. Add: Net POS Cash Sales</td><td style="text-align:right;">+ ${DB.formatCurrency(posCash)}</td></tr>
          <tr><td>3. Less: Daily Drawer Expenses</td><td style="text-align:right; color:#e4002b;">- ${DB.formatCurrency(s.drawerExpenses || s.totalExpenses || 0)}</td></tr>
          <tr style="background:#f0f9ff; font-weight:800; font-size:0.95rem;"><td>Expected Cash in Drawer</td><td style="text-align:right; color:#0284c7;">${DB.formatCurrency(s.expectedCash || 0)}</td></tr>
        </table>

        ${(s.specialNotes || s.cashNote) ? `
        <div style="background:#fffbeb; border:1px solid #f59e0b; padding:12px; border-radius:6px; margin:14px 0;">
          <div style="font-weight:700; color:#b45309; font-size:0.85rem; margin-bottom:4px;">📝 විශේෂ මුදල් සටහන් (Special Cash Notes / Remarks):</div>
          <div style="font-size:0.95rem; color:#1c1917; white-space:pre-wrap; font-weight:600;">${s.specialNotes || s.cashNote}</div>
        </div>
        ` : ''}

        <div class="section-head">🧮 Physical Cash Denominations Counted</div>
        <table>
          <thead>
            <tr><th>Denomination</th><th style="text-align:center;">Count</th><th style="text-align:right;">Subtotal</th></tr>
          </thead>
          <tbody>
            ${denomRows}
            <tr style="background:#ecfdf5; font-weight:800;">
              <td colspan="2">Total Actual Counted Physical Cash</td>
              <td style="text-align:right; color:#16a34a; font-size:1rem;">${DB.formatCurrency(s.countedCash || s.actualCountedCash || 0)}</td>
            </tr>
          </tbody>
        </table>

        <div class="verdict-box">
          <div class="verdict-title">Tally Reconciliation Verdict</div>
          <div class="verdict-val">${verdictText}</div>
        </div>

        ${s.notes || s.note ? `<div style="font-size:0.85rem; margin-top:10px; background:#f9fafb; padding:8px; border-radius:4px;"><strong>Remarks:</strong> ${s.notes || s.note}</div>` : ''}

        <div class="sig-row">
          <div class="sig-line">Prepared by (Cashier)<br><small>${s.cashier || s.cashierName || 'Staff'}</small></div>
          <div class="sig-line">Verified & Approved by<br><small>Manager / Owner</small></div>
        </div>
        <script>
          function shareSlipWhatsAppDirect() {
            var url = ${JSON.stringify(waSlipUrl)};
            window.open(url, '_blank');
          }
        </script>
      </body>
      </html>
    `;
    const printWin = window.open('', '_blank', 'width=700,height=800');
    if (printWin) {
      printWin.document.open();
      printWin.document.write(printHtml);
      printWin.document.close();
      printWin.focus();
      setTimeout(() => {
        printWin.print();
      }, 500);
    } else {
      this.showToast('Please allow popups to print statement', 'error');
    }
  },

  setupExportImport() {
    document.getElementById('exportBtn').addEventListener('click', () => {
      DB.forceBackup();
      this.updateBackupStatus();
      this.showToast(I18N.currentLang === 'si' ? '📤 Data export කරා! Backup safe!' : '📤 Data exported! Backup saved!', 'success');
    });

    document.getElementById('importBtn').addEventListener('click', () => {
      document.getElementById('importFile').click();
    });

    document.getElementById('importFile').addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;

      const reader = new FileReader();
      reader.onload = (event) => {
        const success = DB.importData(event.target.result);
        if (success) {
          this.refreshShopSelector();
          this.navigateTo('dashboard');
          this.showToast(I18N.currentLang === 'si' ? '📥 Data import කරා! Data restore වුණා!' : '📥 Data imported! Data restored!', 'success');
        } else {
          this.showToast(I18N.currentLang === 'si' ? '❌ Import failed! File එක check කරන්න' : '❌ Import failed! Please check file', 'error');
        }
      };
      reader.readAsText(file);
      e.target.value = '';
    });
  },

  // ================================================================
  // QUICK ACTIONS: BANK DEPOSIT, CASH HANDOVER & CASH OUT
  // ================================================================
  quickBtxMode: 'deposit',
  tempBtxReceiptPhoto: '',
  tempBtxReceiptSizeKB: 0,

  showQuickAddBankDepositModal(initialMode = 'deposit') {
    const defaultShopId = this.isBranchCashier() ? this.lockedBranchId : DB.getActiveShopId();
    const shops = DB.getShops(true);
    const today = DB.getTodayDate();
    const now = new Date();
    const currentTime = now.toTimeString().substring(0, 5); // "HH:MM"

    this.quickBtxMode = initialMode;
    this.tempBtxReceiptPhoto = '';
    this.tempBtxReceiptSizeKB = 0;

    let shopOptions = '';
    shops.forEach(s => {
      const isMain = DB.isMainShop(s.id);
      shopOptions += `<option value="${s.id}" ${s.id === defaultShopId ? 'selected' : ''}>${isMain ? '👑' : '🏪'} ${s.name}${isMain ? ' [Super Admin]' : ''}</option>`;
    });

    const isSi = I18N.currentLang === 'si';

    const bodyHtml = `
      <form id="bankDepositForm" style="display:flex; flex-direction:column; gap:14px;" onsubmit="event.preventDefault(); App.saveQuickBankDeposit();">
        <!-- 1. Mode Switcher Tabs -->
        <div style="display:grid; grid-template-columns:1fr 1fr 1fr; gap:6px; background:rgba(0,0,0,0.25); padding:4px; border-radius:10px; border:1px solid rgba(255,255,255,0.08);">
          <button type="button" id="tabBtxDeposit" class="btn btn-sm" onclick="App.setQuickBtxMode('deposit')" style="font-weight:700; font-size:0.78rem; padding:8px 4px; border-radius:8px; border:none; ${initialMode === 'deposit' ? 'background:var(--accent-purple); color:#fff;' : 'background:transparent; color:var(--text-secondary);'}">
            🏦 ${isSi ? 'බැංකු තැන්පතුව' : 'Bank Deposit'}
          </button>
          <button type="button" id="tabBtxHandover" class="btn btn-sm" onclick="App.setQuickBtxMode('handover')" style="font-weight:700; font-size:0.78rem; padding:8px 4px; border-radius:8px; border:none; ${initialMode === 'handover' ? 'background:var(--accent-green); color:#fff;' : 'background:transparent; color:var(--text-secondary);'}">
            🤝 ${isSi ? 'අතට භාරදීම' : 'Cash Handover'}
          </button>
          <button type="button" id="tabBtxCashout" class="btn btn-sm" onclick="App.setQuickBtxMode('cashout')" style="font-weight:700; font-size:0.78rem; padding:8px 4px; border-radius:8px; border:none; ${initialMode === 'cashout' ? 'background:var(--accent-red); color:#fff;' : 'background:transparent; color:var(--text-secondary);'}">
            💵 ${isSi ? 'කැෂ් අවුට්' : 'Cash Out'}
          </button>
        </div>

        <!-- 2. Helper Hint -->
        <div id="quickBtxHelperText" style="background:rgba(139,92,246,0.08); border:1px solid rgba(139,92,246,0.25); border-radius:var(--radius-sm); padding:10px 14px; font-size:0.83rem; color:var(--accent-purple);">
          💡 ${isSi ? 'දුර බැංකුවලට හෝ CDM මැෂින් වලට මුදල් තැන්පත් කිරීමේදී සටහන් කර රිසිට්පත (Slip) අමුණන්න. ක්ෂණිකව සියලුම දුරකථන සහ පරිගණක වලට Live sync වේ.' : 'Record bank/CDM deposits or distant branch cash handovers with receipt slip photo upload. Syncs across all devices in real-time.'}
        </div>

        <!-- 3. Branch & Staff Row -->
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px;">
          ${this.isBranchCashier() ? `
            <div class="form-group" style="margin-bottom:0;">
              <label class="form-label">${isSi ? 'ශාඛාව (Branch)' : 'Branch'}</label>
              <div style="padding:9px 12px; background:rgba(2,132,199,0.1); border:1px solid rgba(2,132,199,0.3); border-radius:var(--radius-sm); font-weight:700; color:var(--accent-blue); display:flex; align-items:center; gap:6px; font-size:0.85rem;">
                <span>🏪</span> <span>${DB.getShop(this.lockedBranchId)?.name || 'Branch'}</span> <span style="font-size:0.72rem; color:var(--accent-gold); margin-left:auto;">🔒 Cashier</span>
              </div>
              <input type="hidden" id="quickBtxShopId" value="${this.lockedBranchId}">
            </div>
          ` : `
            <div class="form-group" style="margin-bottom:0;">
              <label class="form-label">${isSi ? 'ශාඛාව (Branch / Shop)' : 'Branch / Shop'} *</label>
              <select class="form-select" id="quickBtxShopId" required>
                ${shopOptions}
              </select>
            </div>
          `}
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">${isSi ? 'භාරදුන් / යැවූ කෙනා (Staff)' : 'Handed / Deposited By'} *</label>
            <input type="text" class="form-input" id="quickBtxStaffName" placeholder="e.g. Kasun / Dinuka / Cashier" required>
          </div>
        </div>

        <!-- 4. Date & Time Row -->
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px;">
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">${isSi ? 'දිනය (Date)' : 'Date'} *</label>
            <input type="date" class="form-input" id="quickBtxDate" value="${today}" required>
          </div>
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">${isSi ? 'වේලාව (Time)' : 'Time'} *</label>
            <input type="time" class="form-input" id="quickBtxTime" value="${currentTime}" required>
          </div>
        </div>

        <!-- 5A. MODE: Bank Deposit Fields -->
        <div id="quickBtxDepositFields" style="display:${initialMode === 'deposit' ? 'flex' : 'none'}; flex-direction:column; gap:10px;">
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">🏦 ${isSi ? 'බැංකුව (Bank Name / CDM)' : 'Select Bank / CDM'} *</label>
            <select class="form-select" id="quickDepositBank">
              <option value="Commercial Bank" selected>Commercial Bank</option>
              <option value="HNB Bank">HNB Bank</option>
              <option value="Sampath Bank">Sampath Bank</option>
              <option value="Bank of Ceylon (BOC)">Bank of Ceylon (BOC)</option>
              <option value="People's Bank">People's Bank</option>
              <option value="Seylan Bank">Seylan Bank</option>
              <option value="Nations Trust Bank (NTB)">Nations Trust Bank (NTB)</option>
              <option value="Other Bank">Other Bank / CDM</option>
            </select>
          </div>
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px;">
            <div class="form-group" style="margin-bottom:0;">
              <label class="form-label" style="font-weight:700; color:var(--accent-purple);">📤 ${isSi ? 'යැවූ මුදල (Sent Rs.)' : 'Sent Amount (Rs.)'} *</label>
              <input type="number" step="0.01" min="1" class="form-input" id="quickDepositSentAmount" placeholder="0.00" oninput="App.recalcBankDepositNet()" style="font-size:1.15rem; font-weight:700;">
              <small style="font-size:0.73rem; color:var(--text-secondary);">${isSi ? 'කඩෙන් බැංකුවට යැවූ සම්පූර්ණ මුදල' : 'Total cash sent from drawer'}</small>
            </div>
            <div class="form-group" style="margin-bottom:0;">
              <label class="form-label" style="font-weight:700; color:#ef4444;">↩️ ${isSi ? 'ආපසු ලැබුණු නෝට්ටු (Rs.)' : 'Returned / Reject'}</label>
              <input type="number" step="0.01" min="0" class="form-input" id="quickDepositReturnAmount" placeholder="0.00" oninput="App.recalcBankDepositNet()" style="font-size:1.15rem; font-weight:700;">
              <small style="font-size:0.73rem; color:var(--text-secondary);">${isSi ? 'CDM නොගත් / නැවත ගෙන ආ මුදල්' : 'Rejected notes brought back'}</small>
            </div>
          </div>
          <div style="background:rgba(16,185,129,0.08); border:1px solid rgba(16,185,129,0.3); border-radius:var(--radius-sm); padding:10px 14px; display:flex; justify-content:space-between; align-items:center;">
            <span style="font-size:0.85rem; font-weight:600; color:#059669;">💰 ${isSi ? 'සත්‍ය තැන්පතු මුදල (Net Deposit):' : 'Actual Net Deposited:'}</span>
            <span id="quickDepositNetDisplay" style="font-size:1.25rem; font-weight:800; color:#059669;">Rs. 0.00</span>
          </div>
        </div>

        <!-- 5B. MODE: Cash Handover Fields -->
        <div id="quickBtxHandoverFields" style="display:${initialMode === 'handover' ? 'flex' : 'none'}; flex-direction:column; gap:10px;">
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label" style="font-weight:700; color:var(--accent-green);">💵 ${isSi ? 'අතට භාරදුන් මුදල (Handover Rs.)' : 'Handover Amount (Rs.)'} *</label>
            <input type="number" step="0.01" min="1" class="form-input" id="quickHandoverAmount" placeholder="0.00" style="font-size:1.25rem; font-weight:800; color:var(--accent-green);">
          </div>
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">👤 ${isSi ? 'මුදල් භාරගත් කෙනා (Handover To - Owner / Collector)' : 'Handed Over To (Recipient)'} *</label>
            <input type="text" class="form-input" id="quickHandoverTo" placeholder="e.g. Kasun (Owner) / Supun (Collector)">
            <small style="font-size:0.73rem; color:var(--text-secondary);">${isSi ? 'දුර ශාඛාවෙන් මුදල් එකතු කරගත් අයිතිකරු හෝ නියෝජිතයා' : 'Owner or agent collecting money from branch'}</small>
          </div>
        </div>

        <!-- 5C. MODE: Cash Out Fields -->
        <div id="quickBtxCashoutFields" style="display:${initialMode === 'cashout' ? 'flex' : 'none'}; flex-direction:column; gap:10px;">
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">🏦 ${isSi ? 'බැංකුව / ගිණුම' : 'Bank / Account'}</label>
            <select class="form-select" id="quickCashoutBank">
              <option value="Commercial Bank" selected>Commercial Bank</option>
              <option value="HNB Bank">HNB Bank</option>
              <option value="Sampath Bank">Sampath Bank</option>
              <option value="Bank of Ceylon (BOC)">Bank of Ceylon (BOC)</option>
              <option value="People's Bank">People's Bank</option>
              <option value="Other">Other Counter Account</option>
            </select>
          </div>
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label" style="font-weight:700; color:var(--accent-red);">💵 ${isSi ? 'කැෂ් අවුට් මුදල (Cash Out Rs.)' : 'Cash Out Amount (Rs.)'} *</label>
            <input type="number" step="0.01" min="1" class="form-input" id="quickCashoutAmount" placeholder="0.00" style="font-size:1.25rem; font-weight:800; color:var(--accent-red);">
          </div>
        </div>

        <!-- 6. Slip / Receipt Photo Upload (Strict Low-KB Compression) -->
        <div class="form-group" style="margin-bottom:0;">
          <label class="form-label" style="display:flex; justify-content:space-between; align-items:center;">
            <span>📸 ${isSi ? 'බැංකු ස්ලිප් / රිසිට්පත් ඡායාරූපය (Slip / Receipt)' : 'Bank Slip / Receipt Photo'}</span>
            <span style="font-size:0.72rem; color:var(--text-secondary); font-weight:normal;">Strict low-KB (<30KB)</span>
          </label>
          <input type="file" id="quickBtxReceiptInput" accept="image/*" capture="environment" style="display:none;" onchange="App.handleBtxReceiptUpload(this)">
          
          <div id="quickBtxReceiptContainer" style="border:2px dashed rgba(255,255,255,0.18); border-radius:10px; padding:12px; text-align:center; background:rgba(0,0,0,0.2); cursor:pointer;" onclick="document.getElementById('quickBtxReceiptInput').click()">
            <div style="font-size:1.8rem; margin-bottom:4px;">📸</div>
            <div style="font-size:0.83rem; font-weight:700; color:var(--text-primary);">${isSi ? 'ඡායාරූපය ගන්න හෝ ගැලරියෙන් තෝරන්න' : 'Snap photo or choose from gallery'}</div>
            <div style="font-size:0.73rem; color:var(--text-muted); margin-top:2px;">${isSi ? 'ස්වයංක්‍රීයව KB ගණනකින් compress වී සුරැකේ (අංක පැහැදිලිව පෙනේ)' : 'Auto-compressed to ~20KB keeping all printed numbers crystal clear'}</div>
          </div>
        </div>

        <!-- 7. Remarks / Reference Notes -->
        <div class="form-group" style="margin-bottom:0;">
          <label class="form-label">📝 ${isSi ? 'විස්තරය / සටහන් (Remarks / Reference)' : 'Remarks / Reference'}</label>
          <input type="text" class="form-input" id="quickBtxNote" placeholder="e.g. CDM slip #, transaction ref, Kasun handover">
        </div>
      </form>
    `;

    this.showModal(
      `🏦 ${isSi ? 'බැංකු තැන්පතු සහ මුදල් භාරදීම' : 'Bank Deposit & Cash Handover'}`,
      bodyHtml,
      [
        { text: isSi ? 'අවලංගු කරන්න' : 'Cancel', class: 'btn-ghost', onClick: () => this.closeModal() },
        { text: isSi ? '💾 සටහන් කරන්න' : '💾 Save Record', class: 'btn-primary', onClick: () => this.saveQuickBankDeposit() }
      ]
    );
  },

  setQuickBtxMode(mode) {
    this.quickBtxMode = mode;
    const isSi = I18N.currentLang === 'si';

    const tabDep = document.getElementById('tabBtxDeposit');
    const tabHand = document.getElementById('tabBtxHandover');
    const tabOut = document.getElementById('tabBtxCashout');
    const fDep = document.getElementById('quickBtxDepositFields');
    const fHand = document.getElementById('quickBtxHandoverFields');
    const fOut = document.getElementById('quickBtxCashoutFields');
    const helper = document.getElementById('quickBtxHelperText');

    if (tabDep) {
      tabDep.style.background = mode === 'deposit' ? 'var(--accent-purple)' : 'transparent';
      tabDep.style.color = mode === 'deposit' ? '#fff' : 'var(--text-secondary)';
    }
    if (tabHand) {
      tabHand.style.background = mode === 'handover' ? 'var(--accent-green)' : 'transparent';
      tabHand.style.color = mode === 'handover' ? '#fff' : 'var(--text-secondary)';
    }
    if (tabOut) {
      tabOut.style.background = mode === 'cashout' ? 'var(--accent-red)' : 'transparent';
      tabOut.style.color = mode === 'cashout' ? '#fff' : 'var(--text-secondary)';
    }

    if (fDep) fDep.style.display = mode === 'deposit' ? 'flex' : 'none';
    if (fHand) fHand.style.display = mode === 'handover' ? 'flex' : 'none';
    if (fOut) fOut.style.display = mode === 'cashout' ? 'flex' : 'none';

    if (helper) {
      if (mode === 'deposit') {
        helper.style.background = 'rgba(139,92,246,0.08)';
        helper.style.borderColor = 'rgba(139,92,246,0.25)';
        helper.style.color = 'var(--accent-purple)';
        helper.textContent = isSi ? '💡 දුර බැංකුවලට හෝ CDM මැෂින් වලට මුදල් තැන්පත් කිරීමේදී සටහන් කර රිසිට්පත (Slip) අමුණන්න. ක්ෂණිකව සියලුම දුරකථන සහ පරිගණක වලට Live sync වේ.' : '💡 Record bank/CDM deposits with receipt slip photo upload. Syncs across all devices in real-time.';
      } else if (mode === 'handover') {
        helper.style.background = 'rgba(16,185,129,0.08)';
        helper.style.borderColor = 'rgba(16,185,129,0.25)';
        helper.style.color = 'var(--accent-green)';
        helper.textContent = isSi ? '💡 දුර ශාඛාවලින් අයිතිකරුට හෝ එකතු කරන්නාට මුදල් අතට භාරදීමේදී දිනය, වේලාව, භාරදුන් සහ භාරගත් නම් සටහන් කරන්න.' : '💡 Record physical cash handovers from distant branches to owner or collector with date, time, and signatures/receipts.';
      } else {
        helper.style.background = 'rgba(239,68,68,0.08)';
        helper.style.borderColor = 'rgba(239,68,68,0.25)';
        helper.style.color = 'var(--accent-red)';
        helper.textContent = isSi ? '💡 පාරිභෝගිකයින්ට මුදල් ලබාදීම හෝ කවුන්ටරයෙන් කැෂ් අවුට් ලබාගත් විට මෙහි සටහන් කරන්න.' : '💡 Record counter withdrawals and customer cashouts.';
      }
    }
  },

  async handleBtxReceiptUpload(inputEl) {
    const file = inputEl.files && inputEl.files[0];
    if (!file) return;

    const isSi = I18N.currentLang === 'si';
    try {
      this.showToast(isSi ? '📷 රිසිට්පත සකසමින් පවතී...' : 'Compressing receipt photo...', 'info');
      const res = await this.compressImageFile(file, 600, 600, 0.55);
      this.tempBtxReceiptPhoto = res.dataUrl;
      this.tempBtxReceiptSizeKB = Math.round(res.compressedSize / 1024);

      const container = document.getElementById('quickBtxReceiptContainer');
      if (container) {
        container.innerHTML = `
          <div style="display:flex; align-items:center; gap:12px; text-align:left;">
            <img src="${res.dataUrl}" style="width:58px; height:58px; object-fit:cover; border-radius:8px; border:2px solid var(--accent-purple); cursor:pointer;" onclick="event.stopPropagation(); App.openImageZoomModal('${res.dataUrl}', 'Deposit Slip Preview')">
            <div style="flex:1;">
              <div style="font-size:0.83rem; font-weight:700; color:var(--text-primary);">${isSi ? 'රිසිට්පත සාර්ථකව අමුණන ලදී' : 'Receipt Photo Attached'}</div>
              <div style="font-size:0.75rem; color:#10b981; font-weight:700; margin-top:2px;">✅ ${this.tempBtxReceiptSizeKB} KB (${res.savedPercent}% compressed)</div>
              <div style="display:flex; gap:8px; margin-top:4px;">
                <button type="button" class="btn btn-xs btn-ghost" onclick="event.stopPropagation(); App.openImageZoomModal('${res.dataUrl}', 'Deposit Slip Preview')" style="padding:2px 8px; font-size:0.72rem; color:var(--accent-blue); border:1px solid rgba(59,130,246,0.3);">🔍 View / Zoom</button>
                <button type="button" class="btn btn-xs btn-danger" onclick="event.stopPropagation(); App.removeBtxReceiptPhoto()" style="padding:2px 8px; font-size:0.72rem;">✕ Remove</button>
              </div>
            </div>
          </div>
        `;
      }
      this.showToast(`✅ ${isSi ? 'රිසිට්පත අමුණන ලදී' : 'Receipt attached'} (${this.tempBtxReceiptSizeKB} KB)`, 'success');
    } catch (err) {
      console.error('Receipt upload error:', err);
      this.showToast(isSi ? 'රිසිට්පත් ඡායාරූපය කියවීමට නොහැකි විය' : 'Failed to process receipt photo', 'error');
    }
  },

  removeBtxReceiptPhoto() {
    this.tempBtxReceiptPhoto = '';
    this.tempBtxReceiptSizeKB = 0;
    const isSi = I18N.currentLang === 'si';
    const container = document.getElementById('quickBtxReceiptContainer');
    if (container) {
      container.innerHTML = `
        <div style="font-size:1.8rem; margin-bottom:4px;">📸</div>
        <div style="font-size:0.83rem; font-weight:700; color:var(--text-primary);">${isSi ? 'ඡායාරූපය ගන්න හෝ ගැලරියෙන් තෝරන්න' : 'Snap photo or choose from gallery'}</div>
        <div style="font-size:0.73rem; color:var(--text-muted); margin-top:2px;">${isSi ? 'ස්වයංක්‍රීයව KB ගණනකින් compress වී සුරැකේ (අංක පැහැදිලිව පෙනේ)' : 'Auto-compressed to ~20KB keeping all printed numbers crystal clear'}</div>
      `;
    }
    const inp = document.getElementById('quickBtxReceiptInput');
    if (inp) inp.value = '';
  },

  recalcBankDepositNet() {
    const sent = parseFloat(document.getElementById('quickDepositSentAmount')?.value) || 0;
    const returned = parseFloat(document.getElementById('quickDepositReturnAmount')?.value) || 0;
    const net = Math.max(0, sent - returned);
    const disp = document.getElementById('quickDepositNetDisplay');
    if (disp) {
      disp.textContent = `${DB.formatCurrency(net)}`;
    }
  },

  saveQuickBankDeposit() {
    const isSi = I18N.currentLang === 'si';
    const shopId = document.getElementById('quickBtxShopId')?.value || DB.getActiveShopId();
    if (!shopId) {
      this.showToast(isSi ? 'කරුණාකර ශාඛාවක් තෝරන්න' : 'Please select a shop/branch', 'error');
      return;
    }

    const staffName = (document.getElementById('quickBtxStaffName')?.value || '').trim();
    const date = document.getElementById('quickBtxDate')?.value || DB.getTodayDate();
    const time = document.getElementById('quickBtxTime')?.value || '';
    const userNote = (document.getElementById('quickBtxNote')?.value || '').trim();
    const mode = this.quickBtxMode || 'deposit';

    let amount = 0;
    let sentAmount = 0;
    let returnAmount = 0;
    let bank = '';
    let handoverTo = '';
    let finalNote = userNote;

    if (mode === 'deposit') {
      bank = document.getElementById('quickDepositBank')?.value || 'Commercial Bank';
      sentAmount = parseFloat(document.getElementById('quickDepositSentAmount')?.value) || 0;
      returnAmount = parseFloat(document.getElementById('quickDepositReturnAmount')?.value) || 0;
      amount = Math.max(0, sentAmount - returnAmount);

      if (sentAmount <= 0) {
        this.showToast(isSi ? 'කරුණාකර යැවූ මුදල (Sent Amount) ඇතුළත් කරන්න' : 'Please enter sent amount', 'error');
        return;
      }
      if (amount <= 0) amount = sentAmount;

      if (returnAmount > 0) {
        const retTag = `(Sent: ${DB.formatCurrency(sentAmount)}, Returned: ${DB.formatCurrency(returnAmount)})`;
        finalNote = finalNote ? `${finalNote} ${retTag}` : retTag;
      }
    } else if (mode === 'handover') {
      amount = parseFloat(document.getElementById('quickHandoverAmount')?.value) || 0;
      handoverTo = (document.getElementById('quickHandoverTo')?.value || '').trim();

      if (amount <= 0) {
        this.showToast(isSi ? 'කරුණාකර අතට භාරදුන් මුදල ඇතුළත් කරන්න' : 'Please enter handover amount', 'error');
        return;
      }
      if (!handoverTo) {
        this.showToast(isSi ? 'කරුණාකර මුදල් භාරගත් කෙනාගේ නම ඇතුළත් කරන්න' : 'Please enter recipient name', 'error');
        return;
      }
    } else {
      // Cashout
      amount = parseFloat(document.getElementById('quickCashoutAmount')?.value) || 0;
      bank = document.getElementById('quickCashoutBank')?.value || 'Commercial Bank';

      if (amount <= 0) {
        this.showToast(isSi ? 'කරුණාකර කැෂ් අවුට් මුදල ඇතුළත් කරන්න' : 'Please enter cashout amount', 'error');
        return;
      }
    }

    const item = DB.addBankTransaction({
      shopId,
      type: mode,
      bank,
      amount,
      sentAmount,
      returnAmount,
      handoverTo,
      depositedBy: staffName,
      receiptPhoto: this.tempBtxReceiptPhoto,
      receiptPhotoSize: this.tempBtxReceiptSizeKB ? (this.tempBtxReceiptSizeKB + ' KB') : '',
      date,
      time,
      note: finalNote
    });

    this.closeModal();
    const typeLabel = mode === 'deposit' ? 'බැංකු තැන්පතුව' : mode === 'handover' ? 'මුදල් භාරදීම' : 'කැෂ් අවුට්';
    this.showToast(`✅${DB.formatCurrency(amount)} ${typeLabel} සාර්ථකව සටහන් විය!`, 'success');

    if (this.currentPage === 'shifts') {
      this.renderShiftsPage();
    } else {
      this.refreshPage(this.currentPage);
    }
  },

  showQuickAddCashOutModal() {
    this.showQuickAddBankDepositModal('cashout');
  },

  saveQuickCashOut() {
    this.saveQuickBankDeposit();
  },

  promptDeleteBankTransaction(id) {
    const isSi = I18N.currentLang === 'si';
    this.showAdminPasswordModal(() => {
      DB.deleteBankTransaction(id);
      this.showToast(isSi ? 'සටහන ඉවත් කරන ලදී' : 'Record deleted', 'info');
      if (this.currentPage === 'shifts') {
        this.renderShiftsPage();
      } else {
        this.refreshPage(this.currentPage);
      }
    }, isSi ? '🔐 මකා දැමීම සඳහා Admin PIN ඇතුළත් කරන්න' : '🔐 Enter Admin PIN to Delete', { forcePin: true, grantSession: false });
  },

  // ================================================================
  // MORNING SHIFT OPEN (CASH DRAWER FLOAT & NOTE COUNTER)
  // ================================================================
  showMorningShiftModal(targetShopId = null) {
    const activeId = this.isBranchCashier() ? this.lockedBranchId : (targetShopId || DB.getActiveShopId());
    const shops = DB.getShops(false);
    if (!activeId || shops.length === 0) {
      this.showToast(I18N.t('select_shop') || 'Please select a shop first', 'error');
      return;
    }
    const shopId = activeId;
    const shop = DB.getShop(shopId);
    const today = DB.getTodayDate();

    const todayShifts = DB.getShiftsForShopByDate(shopId, today);
    const shopShifts = DB.getShiftsForShop(shopId);
    const prevShift = shopShifts.find(s => s.date < today && (parseFloat(s.countedCash || s.actualCountedCash || s.openingFloat) || 0) > 0);
    const prevClosingCash = prevShift ? (parseFloat(prevShift.countedCash || prevShift.actualCountedCash) || 0) : 0;
    
    // Float starts blank/0 so staff must count or tap yesterday reference
    const defaultMorningFloat = (todayShifts.length > 0 && (parseFloat(todayShifts[0].openingFloat) || 0) > 0)
      ? todayShifts[0].openingFloat
      : '';
    
    // Retain denominations if previously entered today
    if (todayShifts.length > 0 && todayShifts[0].denominations) {
      this.lastMorningDenominations = todayShifts[0].denominations;
    } else if (defaultMorningFloat === '') {
      this.lastMorningDenominations = null;
    }

    const shopCashiers = DB.getShopCashiers(shopId);
    const defaultCashierName = this.currentBranchCashierName || (todayShifts.length > 0 ? (todayShifts[0].cashierName || todayShifts[0].cashier || '') : '');

    const bodyHtml = `
      <form id="morningShiftForm" style="display:flex; flex-direction:column; gap:12px;">
        <div class="form-group" style="margin-bottom:0; background:rgba(79,70,229,0.06); padding:8px 12px; border-radius:var(--radius-sm); border:1px solid rgba(79,70,229,0.25);">
          <label class="form-label" style="font-weight:800; color:var(--accent-purple); margin-bottom:4px;">🏪 Branch / Shop (ශාඛාව)</label>
          ${this.isBranchCashier() ? `
            <div style="font-weight:800; color:var(--accent-blue); padding:6px 0;">🏪 ${shop ? shop.name : ''} <span style="font-size:0.75rem; background:rgba(14,165,233,0.15); padding:2px 8px; border-radius:12px; margin-left:6px;">🔒 Cashier</span></div>
            <input type="hidden" id="morningShiftShopSelect" value="${shopId}">
          ` : `
          <select class="form-input" id="morningShiftShopSelect" style="font-weight:700;" onchange="App.showMorningShiftModal(this.value)">
            ${shops.map(s => `<option value="${s.id}" ${s.id === shopId ? 'selected' : ''}>🏪 ${s.name}</option>`).join('')}
          </select>
          `}
        </div>
        <div style="font-size:0.85rem; color:var(--text-secondary); margin-bottom:2px;">
          📅 Date: <strong>${DB.formatDate(today)}</strong>
        </div>
        <div style="background:rgba(245,158,11,0.08); border:1px solid rgba(245,158,11,0.25); border-radius:var(--radius-sm); padding:10px 14px; font-size:0.85rem; color:var(--accent-gold);">
          🌅 උදෑසන සාප්පුව විවෘත කිරීමේදී ලාච්චුවේ ඇති ආරම්භක මුදල් (Float) නෝට්ටු කවුන්ටරය මගින් ඇතුළත් කරන්න.
        </div>
        <div class="form-group">
          <label class="form-label" style="font-weight:700;">👤 ${I18N.t('upd_emp_name') || 'Cashier / Staff Name'}</label>
          ${shopCashiers.length > 0 ? `
            <select class="form-input" style="font-weight:700; height:42px;" onchange="App.onShiftCashierSelectChange(this, 'morningCashierName')">
              <option value="">-- Cashier තෝරන්න (Select Cashier) --</option>
              ${shopCashiers.map(c => `<option value="${c}" ${c === defaultCashierName ? 'selected' : ''}>👤 ${c}</option>`).join('')}
              <option value="__CUSTOM__">➕ වෙනත් නමක් (Enter Other Name)...</option>
            </select>
            <input type="text" class="form-input" id="morningCashierName" value="${defaultCashierName}" placeholder="e.g. Kasun" list="employeeNameSuggestions" autocomplete="off" style="margin-top:6px; display:${(shopCashiers.includes(defaultCashierName) && defaultCashierName) ? 'none' : 'block'};" required>
          ` : `
            <input type="text" class="form-input" id="morningCashierName" value="${defaultCashierName}" placeholder="e.g. Kasun" list="employeeNameSuggestions" autocomplete="off" required>
          `}
        </div>
        <div class="form-group">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px; flex-wrap:wrap; gap:6px;">
            <label class="form-label" style="font-weight:800; color:var(--accent-gold); margin-bottom:0;">💵 Opening Cash Float (ආරම්භක මුදල)</label>
            <div style="display:flex; gap:6px;">
              <button type="button" class="btn btn-xs btn-warning" onclick="App.openDenominationModalForMorningModal()" style="font-size:0.78rem; font-weight:700;">🧮 Count Notes (5000, 2000...)</button>
            </div>
          </div>
          <input type="number" step="0.01" min="0" class="form-input" id="morningFloatInput" value="${defaultMorningFloat}" placeholder="0.00" style="font-size:1.35rem; font-weight:800; color:var(--accent-gold);" required>
          <div id="morningDenomsSummary" style="font-size:0.8rem; color:var(--accent-gold); font-weight:700; margin-top:6px;"></div>
        </div>
        <div class="form-group">
          <label class="form-label">📝 Shift Remarks / Notes</label>
          <input type="text" class="form-input" id="morningShiftNotes" placeholder="e.g. Morning opening float checked and verified">
        </div>
      </form>
    `;

    this.showModal(
      `🌅 ${I18N.t('shift_morning_open_title') || 'Morning Shift Open (Cash Drawer Float)'}`,
      bodyHtml,
      `
        <button type="button" class="btn btn-ghost" onclick="App.closeModal()">❌ ${I18N.currentLang === 'si' ? 'වසන්න (Close)' : 'Close'}</button>
        <button type="button" class="btn btn-primary" onclick="App.saveMorningShift()" style="background:var(--accent-gold); border-color:var(--accent-gold); color:#000; font-weight:800; padding:8px 16px;">💾 ${I18N.currentLang === 'si' ? 'ආරම්භක මුදල සුරකින්න (Save Shift)' : 'Save Morning Shift'}</button>
      `
    );

    // Invalidate stale morning denomination breakdown if user manually alters float input
    const mInp = document.getElementById('morningFloatInput');
    if (mInp) {
      mInp.addEventListener('input', () => {
        const val = parseFloat(mInp.value) || 0;
        if (this.lastMorningDenominations) {
          const md = this.lastMorningDenominations;
          const dSum = (md.n5000||0)*5000 + (md.n2000||0)*2000 + (md.n1000||0)*1000 +
                       (md.n500||0)*500 + (md.n100||0)*100 + (md.n50||0)*50 +
                       (md.n20||0)*20 + (md.n10||0)*10 + (parseFloat(md.coins)||0);
          if (Math.abs(dSum - val) > 0.01) {
            this.lastMorningDenominations = null;
            const sumEl = document.getElementById('morningDenomsSummary');
            if (sumEl) sumEl.textContent = '';
          }
        }
      });
    }
  },

  openDenominationModalForMorningModal() {
    const inp = document.getElementById('morningFloatInput');
    const curVal = inp ? (parseFloat(inp.value) || 0) : 0;
    let initialDenoms = this.lastMorningDenominations || null;
    if (initialDenoms) {
      const md = initialDenoms;
      const dSum = (md.n5000||0)*5000 + (md.n2000||0)*2000 + (md.n1000||0)*1000 +
                   (md.n500||0)*500 + (md.n100||0)*100 + (md.n50||0)*50 +
                   (md.n20||0)*20 + (md.n10||0)*10 + (parseFloat(md.coins)||0);
      if (Math.abs(dSum - curVal) > 0.01) {
        initialDenoms = null;
      }
    }

    this.openDenominationModal((total, denoms) => {
      if (inp) {
        inp.value = total;
        inp.dispatchEvent(new Event('input', { bubbles: true }));
      }
      this.lastMorningDenominations = denoms;
      const sumEl = document.getElementById('morningDenomsSummary');
      if (sumEl && denoms) {
        const parts = DB.formatDenominationsText(denoms, false);
        sumEl.textContent = (parts.length > 0 && total > 0) ? '📋 ' + parts.join(', ') : '';
      }
    }, initialDenoms);
  },

  saveMorningShift() {
    try {
      const shopSelectEl = document.getElementById('morningShiftShopSelect');
      const shopId = (shopSelectEl && shopSelectEl.value) ? shopSelectEl.value : DB.getActiveShopId();
      if (!shopId) return;

      const cashierInput = document.getElementById('morningCashierName');
      let cashier = cashierInput?.value?.trim() || '';
      if (!cashier) {
        const activeEmp = DB.getEmployees()[0]?.name;
        if (activeEmp) {
          cashier = activeEmp;
          if (cashierInput) cashierInput.value = cashier;
        }
      }

      if (!cashier) {
        if (cashierInput) {
          cashierInput.style.borderColor = 'var(--accent-red)';
          cashierInput.focus();
        }
        this.showToast('කරුණාකර සේවකයාගේ නම ඇතුළත් කරන්න (Please enter Cashier Name)', 'error');
        return;
      }
      DB.saveEmployee(cashier, 'Staff');
      this.refreshEmployeeDatalist();
      const openingFloat = parseFloat(document.getElementById('morningFloatInput')?.value) || 0;
      const note = document.getElementById('morningShiftNotes')?.value?.trim() || '';

      // Validate that stored note count matches the morning float
      let validDenoms = this.lastMorningDenominations || null;
      if (validDenoms) {
        const md = validDenoms;
        const dSum = (md.n5000||0)*5000 + (md.n2000||0)*2000 + (md.n1000||0)*1000 +
                     (md.n500||0)*500 + (md.n100||0)*100 + (md.n50||0)*50 +
                     (md.n20||0)*20 + (md.n10||0)*10 + (parseFloat(md.coins)||0);
        if (Math.abs(dSum - openingFloat) > 0.01) {
          validDenoms = null;
        }
      }

      const today = DB.getTodayDate();
      const todayShifts = DB.getShiftsForShopByDate(shopId, today);

      if (todayShifts.length > 0) {
        // Update existing today's shift instead of creating duplicate!
        DB.updateShift(todayShifts[0].id, {
          cashierName: cashier,
          cashier,
          openingFloat,
          actualCountedCash: (todayShifts[0].actualCountedCash && todayShifts[0].actualCountedCash !== todayShifts[0].openingFloat) ? todayShifts[0].actualCountedCash : openingFloat,
          countedCash: (todayShifts[0].countedCash && todayShifts[0].countedCash !== todayShifts[0].openingFloat) ? todayShifts[0].countedCash : openingFloat,
          denominations: validDenoms,
          note: note || todayShifts[0].note,
          status: (todayShifts[0].countedCash && todayShifts[0].countedCash !== openingFloat) ? todayShifts[0].status : 'morning_active'
        });
        this.showToast(`🌅 අද දින ආරම්භක මුදල (${DB.formatCurrency(openingFloat)}) යාවත්කාලීන විය!`, 'success');
      } else {
        DB.addShift({
          shopId,
          shiftName: 'Morning Shift Open',
          shiftType: 'morning',
          cashierName: cashier,
          cashier,
          openingFloat,
          actualCountedCash: openingFloat,
          countedCash: openingFloat,
          denominations: validDenoms,
          note,
          status: 'morning_active'
        });
        this.showToast(`🌅 උදෑසන ආරම්භක මුදල (${DB.formatCurrency(openingFloat)}) සාර්ථකව සටහන් විය!`, 'success');
      }

      this.lastMorningDenominations = null;
      this.closeModal();
      this.refreshPage(this.currentPage);
      this.updateDashboardShiftStatusBanner();
    } catch (err) {
      console.error('saveMorningShift error:', err);
      this.showToast('දෝෂයක් සිදුවිය: ' + (err.message || err), 'error');
    }
  },

  // ================================================================
  // SUPER ADMIN WHATSAPP DAILY SUMMARY EXPORT
  // ================================================================
  // ================================================================
  // EXPENSE MODAL
  // ================================================================
  promptDeleteExpense(id) {
    const isSi = I18N.currentLang === 'si';
    this.showAdminPasswordModal(() => {
      DB.deleteExpense(id);
      this.renderShiftsPage();
      this.showToast(isSi ? 'වියදම මකා දමන ලදී' : 'Expense deleted', 'success');
    }, isSi ? '🔐 මකා දැමීම සඳහා Admin PIN ඇතුළත් කරන්න' : '🔐 Enter Admin PIN to Delete', { forcePin: true, grantSession: false });
  },

  showAddExpenseModal(returnToShiftModal = false) {
    const shopId = this.isBranchCashier() ? this.lockedBranchId : DB.getActiveShopId();
    if (!shopId) { this.showToast(I18N.t('select_shop_first') || 'Please select a shop first', 'error'); return; }
    const isSi = I18N.currentLang === 'si';
    const categories = isSi ? 
      ['කඩේ Wi-Fi / රවුටර් රීලෝඩ්', 'සේවක / සාප්පු සිම් රීලෝඩ්', 'සේවක වැටුප් (Staff Salary)', 'විදුලි බිල (Electricity)', 'කඩ කුලිය (Rent)', 'ඉන්ටර්නෙට් බිල්පත්', 'සාප්පු බඩු / Supplies', 'අයිතිකරු ලබාගත් මුදල් (Owner Drawing)', 'නඩත්තු වියදම් (Maintenance)', 'වෙනත් වියදම් (Other)'] :
      ['Shop Wi-Fi / Router Reload', 'Staff / Shop Mobile Reload', 'Staff Salary', 'Electricity', 'Rent', 'Internet', 'Supplies', 'Owner Drawing', 'Maintenance', 'Other'];
    const catOptions = categories.map(c => `<option value="${c}">${c}</option>`).join('');
    this.showModal(
      isSi ? '💸 දෛනික වියදම් සටහන් කිරීම (Add Daily Expense)' : '💸 Add Expense / Drawing',
      `<div class="form-group"><label class="form-label">${isSi ? 'වියදම් වර්ගය (Category)' : 'Category'}</label>
        <select class="form-select" id="expCatInput">${catOptions}</select></div>
      <div class="form-group"><label class="form-label">${isSi ? 'විස්තරය (Description)' : 'Description'}</label>
        <input type="text" class="form-input" id="expDescInput" placeholder="${isSi ? 'උදා: විදුලි බිල / කෑම බීම / බඩු' : 'e.g. Electricity bill / Supplies'}"></div>
      <div class="form-group"><label class="form-label">${isSi ? 'මුදල (Amount Rs.) *' : 'Amount (Rs.) *'}</label>
        <input type="number" class="form-input" id="expAmtInput" placeholder="0.00" min="0" step="0.01" style="font-size:1.2rem; font-weight:700;"></div>`,
      [
        { text: isSi ? 'අවලංගුයි (Cancel)' : 'Cancel', class: 'btn-ghost', onClick: () => {
          this.closeModal();
          if (returnToShiftModal) this.showShiftSummaryModal();
        }},
        { text: isSi ? '💾 වියදම සුරකින්න (Save Expense)' : '💾 Save Expense', class: 'btn-primary', onClick: () => {
          const amount = parseFloat(document.getElementById('expAmtInput')?.value) || 0;
          const desc = document.getElementById('expDescInput')?.value?.trim() || '';
          const category = document.getElementById('expCatInput')?.value || 'Other';
          if (amount <= 0) { this.showToast(isSi ? 'කරුණාකර නිවැරදි මුදලක් ඇතුළත් කරන්න' : 'Enter a valid amount', 'error'); return; }
          DB.addExpense({
            shopId,
            amount,
            description: desc || category,
            category,
            date: DB.getTodayDate(),
            createdAt: new Date().toISOString()
          });
          this.closeModal();
          if (returnToShiftModal) {
            this.showShiftSummaryModal();
          } else if (this.currentPage === 'shifts') {
            this.renderShiftsPage();
          } else {
            this.renderDashboard(shopId);
          }
          this.showToast(isSi ? '✅ වියදම සාර්ථකව සුරැකිණි!' : 'Expense saved ✅', 'success');
        }}
      ]
    );
    setTimeout(() => document.getElementById('expAmtInput')?.focus(), 100);
  },

  // ================================================================
  // DASHBOARD CHART TIMEFRAME & ANALYTICS
  // ================================================================
  setDashChartTimeframe(timeframe) {
    this.dashChartTimeframe = timeframe;
    document.querySelectorAll('.timeframe-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.timeframe === timeframe);
      b.classList.toggle('btn-primary', b.dataset.timeframe === timeframe);
      b.classList.toggle('btn-ghost', b.dataset.timeframe !== timeframe);
    });
    this.renderDashboardAnalyticsChart();
  },

  renderDashboardChart(shopId, timeframe) {
    if (timeframe) this.dashChartTimeframe = timeframe;
    this.renderDashboardAnalyticsChart();
  },

  renderDashboardAnalyticsChart() {
    const canvas = document.getElementById('dashAnalyticsChart');
    if (!canvas || !window.Chart) return;

    if (window.dashAnalyticsChartInstance) {
      try {
        window.dashAnalyticsChartInstance.destroy();
      } catch (e) {
        console.warn('Error destroying chart instance:', e);
      }
      window.dashAnalyticsChartInstance = null;
    }

    const timeframe = this.dashChartTimeframe || 'week';
    const activeShopId = DB.getActiveShopId ? DB.getActiveShopId() : null;
    const allShifts = (DB.getShifts ? DB.getShifts() : []) || [];
    const allExpenses = (DB.getExpenses ? DB.getExpenses() : []) || [];

    // Filter by active shop if selected
    const shifts = activeShopId ? allShifts.filter(s => s && s.shopId === activeShopId) : allShifts;
    const expenses = activeShopId ? allExpenses.filter(e => e && e.shopId === activeShopId) : allExpenses;

    const labels = [];
    const inflowData = [];
    const outflowData = [];

    const now = new Date();

    if (timeframe === 'week') {
      // Last 7 days ending today
      for (let i = 6; i >= 0; i--) {
        const d = new Date(now);
        d.setDate(d.getDate() - i);
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        const dateStr = `${y}-${m}-${day}`;
        const dayLabel = d.toLocaleDateString(I18N.currentLang === 'si' ? 'si-LK' : 'en-US', { weekday: 'short', month: 'short', day: 'numeric' });
        labels.push(dayLabel);

        const dayShifts = shifts.filter(s => s && s.date === dateStr);
        const dayInflow = dayShifts.reduce((sum, s) => {
          const pos = s.posGrossSales || s.posSales || ((s.posCashSales || 0) + (s.posCardSales || 0) + (s.posChequeSales || 0));
          return sum + (parseFloat(pos) || 0);
        }, 0);

        let dayOutflow = dayShifts.reduce((sum, s) => {
          const exp = s.drawerExpenses || s.totalExpenses || s.expenses || 0;
          return sum + (parseFloat(exp) || 0);
        }, 0);

        const dayExp = expenses.filter(e => e && e.date === dateStr);
        dayOutflow += dayExp.reduce((sum, e) => sum + (parseFloat(e.amount) || 0), 0);

        inflowData.push(dayInflow);
        outflowData.push(dayOutflow);
      }
    } else if (timeframe === 'month') {
      // Last 12 months
      for (let i = 11; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const monthKey = `${y}-${m}`;
        const monthLabel = d.toLocaleDateString(I18N.currentLang === 'si' ? 'si-LK' : 'en-US', { month: 'short', year: '2-digit' });
        labels.push(monthLabel);

        const mShifts = shifts.filter(s => s && s.date && s.date.startsWith(monthKey));
        const mInflow = mShifts.reduce((sum, s) => {
          const pos = s.posGrossSales || s.posSales || ((s.posCashSales || 0) + (s.posCardSales || 0) + (s.posChequeSales || 0));
          return sum + (parseFloat(pos) || 0);
        }, 0);

        let mOutflow = mShifts.reduce((sum, s) => {
          const exp = s.drawerExpenses || s.totalExpenses || s.expenses || 0;
          return sum + (parseFloat(exp) || 0);
        }, 0);

        const mExp = expenses.filter(e => e && e.date && e.date.startsWith(monthKey));
        mOutflow += mExp.reduce((sum, e) => sum + (parseFloat(e.amount) || 0), 0);

        inflowData.push(mInflow);
        outflowData.push(mOutflow);
      }
    } else {
      // Yearly trend (last 4 years)
      const currentYear = now.getFullYear();
      for (let y = currentYear - 3; y <= currentYear; y++) {
        const yearKey = `${y}`;
        labels.push(yearKey);

        const yShifts = shifts.filter(s => s && s.date && s.date.startsWith(yearKey));
        const yInflow = yShifts.reduce((sum, s) => {
          const pos = s.posGrossSales || s.posSales || ((s.posCashSales || 0) + (s.posCardSales || 0) + (s.posChequeSales || 0));
          return sum + (parseFloat(pos) || 0);
        }, 0);

        let yOutflow = yShifts.reduce((sum, s) => {
          const exp = s.drawerExpenses || s.totalExpenses || s.expenses || 0;
          return sum + (parseFloat(exp) || 0);
        }, 0);

        const yExp = expenses.filter(e => e && e.date && e.date.startsWith(yearKey));
        yOutflow += yExp.reduce((sum, e) => sum + (parseFloat(e.amount) || 0), 0);

        inflowData.push(yInflow);
        outflowData.push(yOutflow);
      }
    }

    const ctx = canvas.getContext('2d');

    // Create Cyber Gradients
    const cyanGrad = ctx.createLinearGradient(0, 0, 0, 240);
    cyanGrad.addColorStop(0, 'rgba(0, 242, 254, 0.4)');
    cyanGrad.addColorStop(0.5, 'rgba(0, 242, 254, 0.12)');
    cyanGrad.addColorStop(1, 'rgba(0, 242, 254, 0.0)');

    const roseGrad = ctx.createLinearGradient(0, 0, 0, 240);
    roseGrad.addColorStop(0, 'rgba(244, 63, 94, 0.35)');
    roseGrad.addColorStop(0.5, 'rgba(244, 63, 94, 0.1)');
    roseGrad.addColorStop(1, 'rgba(244, 63, 94, 0.0)');

    window.dashAnalyticsChartInstance = new window.Chart(ctx, {
      type: 'line',
      data: {
        labels: labels,
        datasets: [
          {
            label: I18N.currentLang === 'si' ? 'විකුණුම් / ලැබීම් (Inflow)' : 'POS Sales & Inflow',
            data: inflowData,
            borderColor: '#00f2fe',
            borderWidth: 2.5,
            backgroundColor: cyanGrad,
            fill: true,
            tension: 0.4,
            pointBackgroundColor: '#00f2fe',
            pointBorderColor: '#ffffff',
            pointBorderWidth: 2,
            pointRadius: 4,
            pointHoverRadius: 7,
            pointHoverBackgroundColor: '#00f2fe',
            pointHoverBorderColor: '#ffffff'
          },
          {
            label: I18N.currentLang === 'si' ? 'වියදම් / ගෙවීම් (Outflow)' : 'Expenses & Outflow',
            data: outflowData,
            borderColor: '#f43f5e',
            borderWidth: 2,
            backgroundColor: roseGrad,
            fill: true,
            tension: 0.4,
            pointBackgroundColor: '#f43f5e',
            pointBorderColor: '#ffffff',
            pointBorderWidth: 2,
            pointRadius: 4,
            pointHoverRadius: 7,
            pointHoverBackgroundColor: '#f43f5e',
            pointHoverBorderColor: '#ffffff'
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: {
          mode: 'index',
          intersect: false
        },
        plugins: {
          legend: {
            position: 'top',
            labels: {
              color: '#94a3b8',
              font: { family: "'Inter', sans-serif", size: 12, weight: '600' },
              usePointStyle: true,
              pointStyle: 'circle',
              padding: 15
            }
          },
          tooltip: {
            backgroundColor: 'rgba(11, 20, 44, 0.95)',
            titleColor: '#00f2fe',
            bodyColor: '#f8fafc',
            borderColor: 'rgba(0, 242, 254, 0.4)',
            borderWidth: 1,
            padding: 10,
            cornerRadius: 8,
            boxPadding: 4,
            callbacks: {
              label: function(context) {
                return ` ${context.dataset.label}: Rs. ${Number(context.raw || 0).toLocaleString()}`;
              }
            }
          }
        },
        scales: {
          x: {
            grid: {
              color: 'rgba(56, 189, 248, 0.06)',
              drawBorder: false
            },
            ticks: {
              color: '#64748b',
              font: { size: 11, weight: '500' }
            }
          },
          y: {
            beginAtZero: true,
            grid: {
              color: 'rgba(56, 189, 248, 0.08)',
              drawBorder: false
            },
            ticks: {
              color: '#64748b',
              font: { size: 11 },
              callback: function(val) {
                if (val >= 1000) return 'Rs.' + (val / 1000).toFixed(0) + 'k';
                return 'Rs.' + val;
              }
            }
          }
        }
      }
    });
  },

  // ================================================================
  // WHATSAPP DAILY SUMMARY
  // ================================================================
  shareDailyWhatsAppSummary() {
    const shopId = DB.getActiveShopId();
    if (!shopId) { this.showToast('Select a shop first', 'error'); return; }
    const today = DB.getTodayDate ? DB.getTodayDate() : new Date().toISOString().split('T')[0];
    const shop = DB.getShop ? DB.getShop(shopId) : DB.getShops().find(s => s.id === shopId);
    const shopName = shop ? shop.name : 'Methmi Mobile';

    // 1. Shifts for today (Cashier Drawer)
    const todayShifts = DB.getShiftsForShopByDate ? DB.getShiftsForShopByDate(shopId, today) : [];
    const eveningShift = todayShifts.find(s => s.shiftType === 'evening') || (todayShifts.length > 0 ? todayShifts[0] : null);
    const morningShift = todayShifts.find(s => s.shiftType === 'morning');

    // 2. Updates for today (Reload & Bank)
    const todayUpdates = DB.getUpdatesForShopByDate ? DB.getUpdatesForShopByDate(shopId, today) : [];
    const latestUpdate = todayUpdates.length > 0 ? todayUpdates[0] : (DB.getLastUpdate ? DB.getLastUpdate(shopId) : null);
    const updVals = latestUpdate ? DB.extractValues(latestUpdate) : null;

    // 3. Today's Expenses
    const todayExpenses = DB.getExpensesForShopByDate ? DB.getExpensesForShopByDate(shopId, today) : [];
    const totalExp = todayExpenses.reduce((s, e) => s + (parseFloat(e.amount) || 0), 0);

    let msg = `🏪 *${shopName.toUpperCase()} - NIGHTLY CLOSING & SUMMARY*\n`;
    msg += `📅 Date: ${DB.formatDate(today)}\n`;
    msg += `⏰ Generated: ${DB.formatTime(new Date().toISOString())}\n`;
    msg += `=================================\n\n`;

    // SECTION 1: PHYSICAL CASH IN DRAWERS (NO APP MONEY - PURE CASH)
    msg += `💵 *1. PHYSICAL CASH IN DRAWERS (ලාච්චු වල භෞතික මුදල්):*\n`;
    msg += `*(නෝට්ටු කවුන්ටරයෙන් ගැණූ සත්‍ය මුදල් ප්‍රමාණයන්)*\n\n`;

    let totalPhysicalCash = 0;

    // A. Shop Cashier Drawer (Shift Tally)
    if (eveningShift) {
      const counted = eveningShift.countedCash || eveningShift.actualCountedCash || 0;
      totalPhysicalCash += counted;
      msg += `🛒 *Shop Sales Cashier Drawer (විකුණුම් ලාච්චුව):*\n`;
      msg += `• Actual Counted Cash: ${DB.formatCurrency(counted)}\n`;
      
      const noteLines = DB.formatDenominationsText(eveningShift.denominations, true);
      if (noteLines.length > 0) {
        msg += `🧮 *ගැණූ නෝට්ටු විස්තරය (Notes Breakdown):*\n`;
        msg += noteLines.join('\n') + '\n';
      }
      
      const diff = eveningShift.difference || 0;
      if (Math.abs(diff) < 0.01) {
        msg += `• Tally Verdict: ✅ 100% PERFECTLY BALANCED (Rs. 0.00)\n`;
      } else if (diff > 0) {
        msg += `• Tally Verdict: 🟢 CASH EXCESS (+${DB.formatCurrency(diff)})\n`;
      } else {
        msg += `• Tally Verdict: 🔴 CASH SHORTAGE (-${DB.formatCurrency(Math.abs(diff))})\n`;
      }
      if (eveningShift.specialNotes || eveningShift.cashNote) {
        msg += `• 📝 Special Note: ${eveningShift.specialNotes || eveningShift.cashNote}\n`;
      }
      msg += `\n`;
    } else if (morningShift) {
      const floatVal = morningShift.openingFloat || 0;
      totalPhysicalCash += floatVal;
      msg += `🌅 *Morning Shift Opening Float: ${DB.formatCurrency(floatVal)}*\n`;
      const mLines = DB.formatDenominationsText(morningShift.denominations, true);
      if (mLines.length > 0) {
        msg += mLines.join('\n') + '\n';
      }
      msg += `\n`;
    }

    // B. Reload Drawer Cash
    if (updVals) {
      const reloadCash = updVals.reloadCash || 0;
      const hubCash = (latestUpdate && latestUpdate.reload && latestUpdate.reload.hubCash) ? parseFloat(latestUpdate.reload.hubCash) || 0 : 0;
      const reloadDrawerTotal = reloadCash + hubCash;
      totalPhysicalCash += reloadDrawerTotal;

      msg += `🔄 *Reload Cash Drawer (රීලෝඩ් මුදල් ලාච්චුව):*\n`;
      msg += `• Physical Drawer Cash: ${DB.formatCurrency(reloadCash)}\n`;
      if (latestUpdate && latestUpdate.reload && latestUpdate.reload.denominations) {
        const rLines = DB.formatDenominationsText(latestUpdate.reload.denominations, true);
        if (rLines.length > 0) {
          msg += `  🧮 *Notes:*\n  ${rLines.join('\n  ')}\n`;
        }
      }
      if (hubCash > 0) {
        msg += `• Hub / Floating Cash: ${DB.formatCurrency(hubCash)}\n`;
        if (latestUpdate && latestUpdate.reload && latestUpdate.reload.hubDenominations) {
          const hLines = DB.formatDenominationsText(latestUpdate.reload.hubDenominations, true);
          if (hLines.length > 0) {
            msg += `  🧮 *Hub Notes:*\n  ${hLines.join('\n  ')}\n`;
          }
        }
      }
      msg += `• *Total Reload Cash: ${DB.formatCurrency(reloadDrawerTotal)}*\n\n`;

      // C. Bank Cash in Drawer
      if (updVals.totalBankCash > 0) {
        totalPhysicalCash += updVals.totalBankCash;
        msg += `🏦 *Bank Cash in Drawer (බැංකු ලාච්චුවේ මුදල්):*\n`;
        msg += `• Bank Cash: ${DB.formatCurrency(updVals.totalBankCash)}\n`;
        if (updVals.banks) {
          updVals.banks.forEach(b => {
            if (b.cashInDrawer > 0) {
              msg += `  - ${b.bank} Cash: ${DB.formatCurrency(b.cashInDrawer)}\n`;
              if (b.denominations) {
                const bLines = DB.formatDenominationsText(b.denominations, true);
                if (bLines.length > 0) msg += `    🧮 *Notes:*\n    ${bLines.join('\n    ')}\n`;
              }
            }
          });
        }
        msg += `\n`;
      }
    }

    msg += `👉 *💰 TOTAL PHYSICAL CASH IN ALL DRAWERS: ${DB.formatCurrency(totalPhysicalCash)}*\n`;
    msg += `=================================\n\n`;

    // SECTION 2: DIGITAL RELOAD SIM BALANCES
    if (updVals) {
      msg += `📱 *2. RELOAD SIM BALANCES (සිම්පත් වල ශේෂයන්):*\n`;
      msg += `• Dialog: ${DB.formatCurrency(updVals.dialog)}\n`;
      msg += `• Mobitel: ${DB.formatCurrency(updVals.mobitel)}\n`;
      msg += `• Airtel: ${DB.formatCurrency(updVals.airtel)}\n`;
      msg += `• Hutch: ${DB.formatCurrency(updVals.hutch)}\n`;
      msg += `• *Total SIMs Balance: ${DB.formatCurrency(updVals.simTotal)}*\n\n`;

      // SECTION 3: BANK DIGITAL APP BALANCES (NOT CASH IN DRAWER)
      msg += `🏛️ *3. BANK MOBILE APPS (ඩිජිටල් බැංකු ඇප් ශේෂයන්):*\n`;
      msg += `*(Mobile Banking Apps වල ඇති ශේෂයන් - ලාච්චුවේ මුදල් නොවේ)*\n`;
      if (updVals.banks && updVals.banks.length > 0) {
        updVals.banks.forEach(b => {
          if (b.accountAmount > 0) {
            msg += `• ${b.bank} App: ${DB.formatCurrency(b.accountAmount)}` + '\n';
          }
        });
      }
      msg += `• *Total in Bank Apps: ${DB.formatCurrency(updVals.totalBankAcct)}*\n\n`;
    }

    // SECTION 4: POS & EXPENSES
    msg += `🛒 *4. POS SALES & EXPENSES:*\n`;
    if (eveningShift) {
      const posCash = eveningShift.posCashSales || 0;
      const posCard = eveningShift.posCardSales || 0;
      const posTotal = eveningShift.posGrossSales || eveningShift.posSales || (posCash + posCard);
      msg += `• POS Gross Sales: ${DB.formatCurrency(posTotal)} (Cash: ${DB.formatCurrency(posCash)} | Card: ${DB.formatCurrency(posCard)})\n`;
    }
    msg += `• Today Expenses: ${DB.formatCurrency(totalExp)}\n`;
    if (todayExpenses.length > 0) {
      todayExpenses.forEach(e => {
        msg += `  - ${e.description || e.category}: ${DB.formatCurrency(e.amount)}\n`;
      });
    }
    msg += `\n`;

    // GRAND TOTAL
    if (updVals) {
      msg += `=================================\n`;
      msg += `💰 *GRAND TOTAL CAPITAL & ASSETS: ${DB.formatCurrency(updVals.totalCapital)}*\n`;
    }
    msg += `=================================\n`;
    msg += `Generated via Methmi Shop Tracker`;

    const url = `https://wa.me/?text=${encodeURIComponent(msg)}`;
    window.open(url, '_blank');
  },

  // ================================================================
  // PRINT DAILY STATEMENT
  // ================================================================
  printDailyStatement() {
    const shopId = DB.getActiveShopId();
    if (!shopId) { this.showToast('Select a shop first', 'error'); return; }
    window.print();
  },

  sendShiftReportWhatsAppToSuperAdmin() {
    const shopId = DB.getActiveShopId();
    if (!shopId) {
      this.showToast(I18N.t('select_shop') || 'Please select a shop first', 'error');
      return;
    }
    const shop = DB.getShop(shopId);
    const today = DB.getTodayDate();

    // Fetch today's shifts
    const todayShifts = DB.getShiftsForShopByDate(shopId, today);
    const morningShift = todayShifts.find(s => s.shiftType === 'morning');
    const eveningShift = todayShifts.find(s => s.shiftType === 'evening') || todayShifts[0];

    // Today's POS & Expenses
    const todayExpenses = DB.getExpensesForShopByDate(shopId, today);
    const totalExp = todayExpenses.reduce((s, e) => s + (parseFloat(e.amount) || 0), 0);

    // Bank Txs
    const btxs = DB.getBankTransactions ? DB.getBankTransactions(shopId, today) : [];
    const bDeposits = btxs.filter(t => t.type === 'deposit').reduce((s, t) => s + t.amount, 0);
    const bCashOuts = btxs.filter(t => t.type === 'cashout').reduce((s, t) => s + t.amount, 0);

    let msg = `🏪 *METHMI MOBILE - DAILY CASH & POS RECONCILIATION*\n`;
    msg += `📅 Date: ${DB.formatDate(today)}\n`;
    msg += `📍 Shop: ${shop ? shop.name : ''}\n`;
    msg += `🧑‍💼 Staff: ${eveningShift ? eveningShift.cashierName : (morningShift ? morningShift.cashierName : 'Cashier')}\n`;
    msg += `=================================\n\n`;

    // Morning Float
    msg += `🌅 *1. MORNING OPENING FLOAT:*\n`;
    if (morningShift) {
      msg += `• Float Amount: ${DB.formatCurrency(morningShift.openingFloat)}\n`;
      if (morningShift.denominations) {
        const d = morningShift.denominations;
        let parts = [];
        if (d.n5000) parts.push(`5000x${d.n5000}`);
        if (d.n2000) parts.push(`2000x${d.n2000}`);
        if (d.n1000) parts.push(`1000x${d.n1000}`);
        if (d.n500) parts.push(`500x${d.n500}`);
        if (d.n100) parts.push(`100x${d.n100}`);
        if (d.n50) parts.push(`50x${d.n50}`);
        if (d.n20) parts.push(`20x${d.n20}`);
        if (d.coins) parts.push(`Coins: ${d.coins}`);
        msg += `• Notes: ${parts.join(', ')}\n`;
      }
    } else {
      msg += `• Float Amount: Rs. 0.00 (Not recorded)\n`;
    }
    msg += `\n`;

    // POS Sales
    msg += `🛒 *2. TODAY POS SALES:*\n`;
    if (eveningShift) {
      msg += `• Cash Sales: ${DB.formatCurrency(eveningShift.posCashSales || 0)}\n`;
      msg += `• Card Sales: ${DB.formatCurrency(eveningShift.posCardSales || 0)}\n`;
      msg += `• Cheque/QR: ${DB.formatCurrency(eveningShift.posChequeSales || 0)}\n`;
      msg += `• *POS Gross Total: ${DB.formatCurrency(eveningShift.posSales || 0)}*\n`;
    } else {
      msg += `• POS Sales: Pending evening close\n`;
    }
    msg += `\n`;

    // Expenses
    msg += `💸 *3. DAY EXPENSES & DRAWINGS:*\n`;
    msg += `• Total Expenses Deducted: ${DB.formatCurrency(totalExp)}\n`;
    if (todayExpenses.length > 0) {
      todayExpenses.forEach(e => {
        msg += `  - ${e.description || e.category}: ${DB.formatCurrency(e.amount)}\n`;
      });
    }
    msg += `\n`;

    // Bank Deposits & Cashouts
    if (bDeposits > 0 || bCashOuts > 0) {
      msg += `🏦 *4. BANK TRANSFERS:*\n`;
      if (bDeposits > 0) msg += `• Bank Deposits (+): ${DB.formatCurrency(bDeposits)}\n`;
      if (bCashOuts > 0) msg += `• Cash Outs (-): ${DB.formatCurrency(bCashOuts)}\n`;
      msg += `\n`;
    }

    // Evening Reconciliation
    msg += `🌇 *5. EVENING DRAWER RECONCILIATION:*\n`;
    if (eveningShift) {
      msg += `• Expected Cash: ${DB.formatCurrency(eveningShift.expectedCash)}\n`;
      msg += `• Actual Counted Cash: ${DB.formatCurrency(eveningShift.actualCountedCash)}\n`;
      const eveNotes = DB.formatDenominationsText(eveningShift.denominations, true);
      if (eveNotes.length > 0) {
        msg += `🧮 *සවස ලාච්චුවේ ගැණූ නෝට්ටු විස්තරය (Evening Notes Breakdown):*\n`;
        msg += eveNotes.join('\n') + '\n';
      }
      msg += `• Discrepancy (Diff): ${DB.formatCurrency(eveningShift.difference)}\n`;
      if (eveningShift.specialNotes || eveningShift.cashNote) {
        msg += `• 📝 Special Cash Note: ${eveningShift.specialNotes || eveningShift.cashNote}\n`;
      }
      if (Math.abs(eveningShift.difference) < 0.01) {
        msg += `• *VERDICT: ✅ 100% PERFECTLY BALANCED*\n`;
      } else if (eveningShift.difference > 0) {
        msg += `• *VERDICT: 🟢 CASH EXCESS (+${DB.formatCurrency(eveningShift.difference)})*\n`;
      } else {
        msg += `• *VERDICT: 🔴 CASH SHORTAGE (-${DB.formatCurrency(Math.abs(eveningShift.difference))})*\n`;
      }
    } else {
      msg += `• Evening Shift closing not completed yet.\n`;
    }
    msg += `\n=================================\n`;
    msg += `Generated via Methmi Shop Tracker`;

    // Open WhatsApp
    const url = `https://wa.me/?text=${encodeURIComponent(msg.replace(/\\n/g, '\n'))}`;
    window.open(url, '_blank');
  },

  // ================================================================
  // SHORT-TERM DEVICE CREDITS (PHONE LOANS & REPAYMENTS)
  // ================================================================
  devCreditActiveFilter: 'all',
  tempDevCreditPhotos: {},

  compressImageFile(file, maxWidth = 600, maxHeight = 600, initialQuality = 0.55) {
    return new Promise((resolve, reject) => {
      if (!file) return reject(new Error('No file provided'));

      const originalSize = file.size;
      const img = new Image();
      let objectUrl = null;

      try {
        objectUrl = URL.createObjectURL(file);
      } catch (err) {
        const reader = new FileReader();
        reader.onload = (e) => { img.src = e.target.result; };
        reader.onerror = reject;
        reader.readAsDataURL(file);
      }

      const cleanup = () => {
        if (objectUrl) {
          try { URL.revokeObjectURL(objectUrl); } catch(e) {}
        }
      };

      img.onload = () => {
        cleanup();
        try {
          let width = img.width;
          let height = img.height;

          // Proportional scale down to max 600x600 (sharp digits & text, ultralight)
          if (width > height) {
            if (width > maxWidth) {
              height = Math.round((height * maxWidth) / width);
              width = maxWidth;
            }
          } else {
            if (height > maxHeight) {
              width = Math.round((width * maxHeight) / height);
              height = maxHeight;
            }
          }

          let canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          let ctx = canvas.getContext('2d');
          
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);

          let quality = initialQuality;
          let dataUrl = canvas.toDataURL('image/jpeg', quality);

          // Phase 1: Progressive quality reduction down to 0.20
          // 36,000 chars base64 = ~27KB compressed binary
          while (dataUrl.length > 36000 && quality > 0.20) {
            quality -= 0.05;
            dataUrl = canvas.toDataURL('image/jpeg', quality);
          }

          // Phase 2: If photo is still > 36,000 characters (ultra-high-frequency camera shot),
          // downscale canvas dimensions to 80% (e.g. 480x480) and re-encode
          if (dataUrl.length > 36000) {
            const scaledWidth = Math.round(width * 0.8);
            const scaledHeight = Math.round(height * 0.8);
            const smallCanvas = document.createElement('canvas');
            smallCanvas.width = scaledWidth;
            smallCanvas.height = scaledHeight;
            const smallCtx = smallCanvas.getContext('2d');
            smallCtx.fillStyle = '#ffffff';
            smallCtx.fillRect(0, 0, scaledWidth, scaledHeight);
            smallCtx.drawImage(canvas, 0, 0, scaledWidth, scaledHeight);
            
            quality = 0.38;
            dataUrl = smallCanvas.toDataURL('image/jpeg', quality);
            while (dataUrl.length > 36000 && quality > 0.18) {
              quality -= 0.05;
              dataUrl = smallCanvas.toDataURL('image/jpeg', quality);
            }
          }

          const head = 'data:image/jpeg;base64,';
          const compressedSize = Math.round((dataUrl.length - head.length) * 3 / 4);
          const savedPercent = Math.max(0, Math.round(((originalSize - compressedSize) / originalSize) * 100));

          resolve({
            dataUrl,
            originalSize,
            compressedSize,
            savedPercent
          });
        } catch (canvasErr) {
          reject(canvasErr);
        }
      };

      img.onerror = () => {
        cleanup();
        reject(new Error('Failed to load image from camera or gallery'));
      };

      if (objectUrl) {
        img.src = objectUrl;
      }
    });
  },

  setupDeviceCreditsPage() {
    const searchInp = document.getElementById('devCreditSearchInput');
    if (searchInp) {
      searchInp.addEventListener('input', () => {
        this.renderDeviceCreditsPage();
      });
    }
  },

  setDevCreditShopFilter(shopId) {
    if (this.isBranchCashier()) {
      this.devCreditShopFilter = this.lockedBranchId;
    } else {
      this.devCreditShopFilter = shopId;
    }
    this.renderDeviceCreditsPage();
  },

  setDevCreditFilter(filter) {
    this.devCreditActiveFilter = filter;
    const tabs = document.querySelectorAll('#devCreditFilterTabs .tab-pill');
    tabs.forEach(btn => {
      if (btn.getAttribute('data-filter') === filter) {
        btn.classList.add('active');
      } else {
        btn.classList.remove('active');
      }
    });
    this.renderDeviceCreditsPage();
  },

  resetDeviceCreditFilters() {
    this.devCreditActiveFilter = 'all';
    const searchInp = document.getElementById('devCreditSearchInput');
    if (searchInp) searchInp.value = '';
    const tabs = document.querySelectorAll('#devCreditFilterTabs .tab-pill');
    tabs.forEach(btn => {
      if (btn.getAttribute('data-filter') === 'all') btn.classList.add('active');
      else btn.classList.remove('active');
    });
    this.renderDeviceCreditsPage();
  },

  renderDeviceCreditsPage() {
    // Populate Device Credit shop filter dropdown
    const shopFilterEl = document.getElementById('devCreditShopFilter');
    const shops = DB.getShops(false);
    const allShopsList = DB.getShops(true);
    const activeShopId = DB.getActiveShopId();

    let selectedShopFilter = this.devCreditShopFilter;
    if (this.isBranchCashier()) {
      selectedShopFilter = this.lockedBranchId;
      this.devCreditShopFilter = this.lockedBranchId;
    } else if (selectedShopFilter === undefined) {
      selectedShopFilter = 'all';
      this.devCreditShopFilter = 'all';
    }

    if (shopFilterEl) {
      if (this.isBranchCashier()) {
        const branchShop = DB.getShop(this.lockedBranchId);
        shopFilterEl.innerHTML = `<option value="${this.lockedBranchId}" selected>🏪 ${branchShop ? branchShop.name : 'Branch'} 🔒 [Cashier Terminal]</option>`;
        shopFilterEl.disabled = true;
      } else {
        shopFilterEl.disabled = false;
        shopFilterEl.innerHTML = `<option value="all" ${selectedShopFilter === 'all' ? 'selected' : ''}>🏪 ${I18N.currentLang === 'si' ? 'සියලුම ශාඛා (All Branches)' : 'All Branches'}</option>`;
        shops.forEach(s => {
          const isMain = DB.isMainShop(s.id);
          const opt = document.createElement('option');
          opt.value = s.id;
          opt.textContent = (isMain ? '👑 ' : '🏪 ') + s.name + (isMain ? ' [Super Admin]' : '');
          if (s.id === selectedShopFilter) opt.selected = true;
          shopFilterEl.appendChild(opt);
        });
      }
    }

    const targetShopId = this.isBranchCashier() ? this.lockedBranchId : (selectedShopFilter === 'all' ? null : selectedShopFilter);
    const stats = DB.getDeviceCreditStats(targetShopId);

    // Update KPI cards
    const loanedEl = document.getElementById('kpiDevCreditLoaned');
    if (loanedEl) loanedEl.textContent = DB.formatCurrency(stats.totalLoanValue);

    const agreementsCountEl = document.getElementById('kpiDevCreditAgreementsCount');
    if (agreementsCountEl) agreementsCountEl.textContent = `${stats.totalAgreements} ${I18N.currentLang === 'si' ? 'ගිවිසුම්' : 'Agreements'}`;

    const collectedEl = document.getElementById('kpiDevCreditCollected');
    if (collectedEl) collectedEl.textContent = DB.formatCurrency(stats.totalCollected);

    const settledCountEl = document.getElementById('kpiDevCreditSettledCount');
    if (settledCountEl) settledCountEl.textContent = `${stats.settledCount} ${I18N.currentLang === 'si' ? 'පියවා අවසන්' : 'Settled'}`;

    const outstandingEl = document.getElementById('kpiDevCreditOutstanding');
    if (outstandingEl) outstandingEl.textContent = DB.formatCurrency(stats.totalOutstanding);

    const activeCountEl = document.getElementById('kpiDevCreditActiveCount');
    if (activeCountEl) activeCountEl.textContent = `${stats.activeCount} ${I18N.currentLang === 'si' ? 'ක්‍රියාකාරී ණය' : 'Active Loans'}`;

    const overdueCount = stats.dueTodayCount + stats.overdueCount;
    const overdueEl = document.getElementById('kpiDevCreditOverdue');
    if (overdueEl) overdueEl.textContent = overdueCount;

    const dueSubtitleEl = document.getElementById('kpiDevCreditDueSubtitle');
    if (dueSubtitleEl) {
      dueSubtitleEl.textContent = overdueCount > 0
        ? (I18N.currentLang === 'si' ? `${overdueCount} ක් අද / කල් ඉකුත් වී ඇත` : `${overdueCount} Needs Attention`)
        : (I18N.currentLang === 'si' ? 'සියල්ල යාවත්කාලීනයි' : 'All Clear');
    }

    // Update tab count badges
    const countAll = document.getElementById('countDevAll');
    if (countAll) countAll.textContent = stats.totalAgreements;

    const countDue = document.getElementById('countDevDue');
    if (countDue) countDue.textContent = overdueCount;

    const countActive = document.getElementById('countDevActive');
    if (countActive) countActive.textContent = stats.activeCount;

    const countSettled = document.getElementById('countDevSettled');
    if (countSettled) countSettled.textContent = stats.settledCount;

    // Filter and search
    let credits = DB.getDeviceCredits(targetShopId);
    const today = DB.getTodayDate();

    // 1. Status Filter
    if (this.devCreditActiveFilter === 'due') {
      credits = credits.filter(c => (c.balanceDue > 0.01 && c.status !== 'settled') && (c.dueDate && c.dueDate <= today));
    } else if (this.devCreditActiveFilter === 'active') {
      credits = credits.filter(c => (c.balanceDue > 0.01 && c.status !== 'settled') && (!c.dueDate || c.dueDate > today));
    } else if (this.devCreditActiveFilter === 'settled') {
      credits = credits.filter(c => c.balanceDue <= 0.01 || c.status === 'settled');
    }

    // 2. Search Query (Name, Phone, NIC, Model, IMEI, and Branch Name)
    const searchVal = document.getElementById('devCreditSearchInput')?.value?.trim().toLowerCase();
    if (searchVal) {
      credits = credits.filter(c => {
        const cShop = allShopsList.find(s => s.id === c.shopId);
        const sName = (cShop ? cShop.name : (c.shopName || '')).toLowerCase();
        return (c.customerName && c.customerName.toLowerCase().includes(searchVal)) ||
               (c.primaryPhone && c.primaryPhone.toLowerCase().includes(searchVal)) ||
               (c.secondaryPhone && c.secondaryPhone.toLowerCase().includes(searchVal)) ||
               (c.nicNumber && c.nicNumber.toLowerCase().includes(searchVal)) ||
               (c.phoneModel && c.phoneModel.toLowerCase().includes(searchVal)) ||
               (c.imeiNumber && c.imeiNumber.toLowerCase().includes(searchVal)) ||
               (c.imeiNumber2 && c.imeiNumber2.toLowerCase().includes(searchVal)) ||
               sName.includes(searchVal);
      });
    }

    const container = document.getElementById('devCreditListContainer');
    if (!container) return;

    if (credits.length === 0) {
      const hasAnyAgreements = stats.totalAgreements > 0;
      container.innerHTML = `
        <div class="empty-state card" style="padding:40px 20px; text-align:center;">
          <div style="font-size:3rem; margin-bottom:12px;">📱</div>
          <div style="font-size:1.1rem; font-weight:700; color:var(--text-primary); margin-bottom:6px;">
            ${(searchVal || hasAnyAgreements) ? (I18N.currentLang === 'si' ? 'මෙම කොටසේ ගැලපෙන ගිවිසුම් නොමැත' : 'No matching device agreements in this view') : (I18N.currentLang === 'si' ? 'තවම කෙටි කාලීන දුරකථන ණය ගිවිසුම් නොමැත' : 'No device credit agreements recorded yet')}
          </div>
          <div style="font-size:0.85rem; color:var(--text-secondary); margin-bottom:18px;">
            ${hasAnyAgreements
              ? (I18N.currentLang === 'si' ? `සියලු ගිවිසුම් ${stats.totalAgreements} ක් පද්ධතියේ ඇත. සියල්ල බැලීමට පහත බොත්තම ඔබන්න.` : `${stats.totalAgreements} agreement(s) exist in total. Click below to view all agreements.`)
              : (I18N.currentLang === 'si' ? 'පාරිභෝගිකයින්ට කෙටි කාලීන ණයට දුන් දුරකථන සටහන් කිරීමට පහත බොත්තම ඔබන්න' : 'Click the button below to record an in-house mobile loan agreement')}
          </div>
          <div style="display:flex; gap:10px; justify-content:center; flex-wrap:wrap;">
            ${hasAnyAgreements ? `
              <button type="button" class="btn btn-primary" onclick="App.resetDeviceCreditFilters()">
                <span>🔄</span> <span>${I18N.currentLang === 'si' ? `සියලුම ගිවිසුම් පෙන්වන්න (${stats.totalAgreements})` : `Show All Agreements (${stats.totalAgreements})`}</span>
              </button>
            ` : ''}
            <button type="button" class="btn ${hasAnyAgreements ? 'btn-ghost' : 'btn-primary'}" onclick="App.showAddDeviceCreditModal()">
              <span>📱</span> <span>${I18N.t('btn_add_device_credit') || '+ New Device Credit Agreement'}</span>
            </button>
          </div>
        </div>
      `;
      return;
    }

    let cardsHtml = '';
    credits.forEach(c => {
      try {
      const foundShop = allShopsList.find(s => s.id === c.shopId);
      const branchName = foundShop ? foundShop.name : (c.shopName || (allShopsList.length > 0 ? allShopsList[0].name : 'Main Shop'));
      const safeNameJs = String(c.customerName || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
      const safeImeiJs = String(c.imeiNumber || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
      const isSettled = c.balanceDue <= 0.01 || c.status === 'settled';
      const isDueToday = !isSettled && c.dueDate === today;
      const isOverdue = !isSettled && c.dueDate && c.dueDate < today;

      let statusBadgeHtml = '';
      let cardClass = 'dev-credit-card';

      if (isSettled) {
        cardClass += ' settled';
        statusBadgeHtml = `<span class="tally-badge balanced">✅ ${I18N.t('status_settled') || 'Settled'}</span>`;
      } else if (isOverdue) {
        cardClass += ' overdue';
        const daysLate = Math.round((new Date(today) - new Date(c.dueDate)) / (1000 * 60 * 60 * 24));
        if (daysLate >= 15) {
          statusBadgeHtml = `<span class="tally-badge shortage" style="background:rgba(239,68,68,0.2); border:1px solid rgba(239,68,68,0.6); color:#f87171; font-weight:800;">🚨 ${I18N.currentLang === 'si' ? 'දින ' + daysLate + ' ක් පමායි • ලොක් අවදානමක්' : daysLate + 'd Overdue • Lock Risk'}</span>`;
        } else if (daysLate >= 8) {
          statusBadgeHtml = `<span class="tally-badge shortage" style="background:rgba(249,115,22,0.18); border:1px solid rgba(249,115,22,0.5); color:#fb923c; font-weight:800;">⚠️ ${I18N.currentLang === 'si' ? 'දින ' + daysLate + ' ක් පමායි • රු. 1,200 දඩය' : daysLate + 'd Overdue • Late Penalty'}</span>`;
        } else {
          statusBadgeHtml = `<span class="tally-badge shortage">⚠️ ${I18N.t('status_overdue') || 'Overdue'} (${daysLate} ${I18N.currentLang === 'si' ? 'දිනක් පමායි' : 'days late'})</span>`;
        }
      } else if (isDueToday) {
        cardClass += ' due-today';
        statusBadgeHtml = `<span class="tally-badge excess" style="background:rgba(245,158,11,0.15); color:var(--accent-gold); border:1px solid rgba(245,158,11,0.4); font-weight:800;">🔔 ${I18N.t('status_due_today') || 'Due Today'}</span>`;
      } else {
        cardClass += ' active';
        statusBadgeHtml = `<span class="tally-badge" style="background:rgba(59,130,246,0.12); color:var(--accent-blue); border:1px solid rgba(59,130,246,0.3);">⏳ ${c.dueDate ? (I18N.currentLang === 'si' ? `පියවිය යුතු: ${c.dueDate}` : `Due: ${c.dueDate}`) : (I18N.t('status_active') || 'Active')}</span>`;
      }

      // Progress percentage
      const totalPaid = (c.totalPrice - c.balanceDue);
      const paidPct = c.totalPrice > 0 ? Math.min(100, Math.round((totalPaid / c.totalPrice) * 100)) : 100;

      // Helper to check valid image base64 or URL
      const isValidImg = (str) => typeof str === 'string' && str.length > 50 && (str.startsWith('data:image') || str.startsWith('http') || str.startsWith('blob:'));
      const hasCustomerPhoto = isValidImg(c.customerPhoto);

      // Attached Docs Count
      let docsCount = 0;
      if (hasCustomerPhoto) docsCount++;
      if (isValidImg(c.devicePhoto)) docsCount++;
      if (isValidImg(c.nicFrontPhoto)) docsCount++;
      if (isValidImg(c.nicBackPhoto)) docsCount++;

      const avatarHtml = hasCustomerPhoto
        ? `
          <div style="position:relative; width:48px; height:48px; flex-shrink:0;">
            <img src="${c.customerPhoto}" alt="${c.customerName}" 
                 style="width:48px; height:48px; border-radius:50%; object-fit:cover; border:2.5px solid var(--accent-gold); cursor:pointer; box-shadow:0 3px 10px rgba(0,0,0,0.35); display:block;" 
                 onclick="App.openImageZoomModal('${c.customerPhoto}', '${safeNameJs}')"
                 onerror="this.style.display='none'; this.nextElementSibling.style.display='flex';">
            <div style="display:none; width:48px; height:48px; border-radius:50%; background:rgba(245,158,11,0.15); border:2.5px solid rgba(245,158,11,0.4); align-items:center; justify-content:center; font-weight:800; color:var(--accent-gold); font-size:1.1rem; cursor:pointer;"
                 onclick="App.triggerQuickCustomerPhotoUpload('${c.id}')" title="Click to upload customer photo">
              ${(c.customerName || 'C').charAt(0).toUpperCase()}
            </div>
            <button type="button" onclick="event.stopPropagation(); App.triggerQuickCustomerPhotoUpload('${c.id}')" 
                    title="${I18N.currentLang === 'si' ? 'පාරිභෝගික ඡායාරූපය වෙනස් කරන්න' : 'Change Customer Photo'}" 
                    style="position:absolute; bottom:-3px; right:-3px; width:20px; height:20px; border-radius:50%; background:#10b981; color:#fff; border:1.5px solid #1a1c23; display:flex; align-items:center; justify-content:center; font-size:10px; cursor:pointer; box-shadow:0 2px 4px rgba(0,0,0,0.5);">
              📷
            </button>
          </div>
        `
        : `
          <div style="position:relative; width:48px; height:48px; flex-shrink:0; cursor:pointer;" 
               onclick="App.triggerQuickCustomerPhotoUpload('${c.id}')" 
               title="${I18N.currentLang === 'si' ? '📷 පාරිභෝගික ඡායාරූපය (Face Photo) එක් කිරීමට ක්ලික් කරන්න' : '📷 Click to add Customer Profile Photo'}">
            <div style="width:48px; height:48px; border-radius:50%; background:linear-gradient(135deg, rgba(245,158,11,0.18) 0%, rgba(99,102,241,0.18) 100%); border:2px dashed rgba(245,158,11,0.6); display:flex; flex-direction:column; align-items:center; justify-content:center; font-weight:800; color:var(--accent-gold); transition:all 0.2s ease;">
              <span style="font-size:1.05rem; line-height:1;">${(c.customerName || 'C').charAt(0).toUpperCase()}</span>
              <span style="font-size:0.55rem; color:#10b981; font-weight:700; margin-top:1px;">+ Photo</span>
            </div>
            <span style="position:absolute; bottom:-2px; right:-2px; width:18px; height:18px; border-radius:50%; background:#f59e0b; color:#000; border:1.5px solid #1a1c23; display:flex; align-items:center; justify-content:center; font-size:9px; font-weight:900;">
              📷
            </span>
          </div>
        `;

      cardsHtml += `
        <div class="${cardClass}" style="margin-bottom:14px;">
          <!-- Top Row: Customer Info & Status -->
          <div style="display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:12px;">
            <div style="display:flex; align-items:center; gap:12px;">
              ${avatarHtml}
              <div>
                <div style="font-size:1.05rem; font-weight:800; color:var(--text-primary); display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                  <span>${c.customerName}</span>
                  <span class="branch-pill-badge" title="Branch / Shop">
                    <span>🏪</span> <span>${branchName}</span>
                  </span>
                  ${docsCount > 0 ? `<span style="font-size:0.7rem; font-weight:700; padding:2px 6px; border-radius:10px; background:rgba(59,130,246,0.15); color:var(--accent-blue); border:1px solid rgba(59,130,246,0.3);">📷 ${docsCount} Docs</span>` : ''}
                  ${c.signature 
                    ? `<span style="font-size:0.7rem; font-weight:700; padding:2px 6px; border-radius:10px; background:rgba(34,197,94,0.15); color:var(--accent-green); border:1px solid rgba(34,197,94,0.3);">✍️ Signed</span>`
                    : `<span style="font-size:0.7rem; font-weight:700; padding:2px 6px; border-radius:10px; background:rgba(245,158,11,0.15); color:var(--accent-gold); border:1px solid rgba(245,158,11,0.3);">⚠️ Unsigned</span>`}
                </div>
                <div style="font-size:0.83rem; color:var(--text-secondary); margin-top:2px; display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                  <span>📞 <a href="tel:${c.primaryPhone}" style="color:var(--text-primary); font-weight:700; text-decoration:none;">${c.primaryPhone}</a></span>
                  ${c.secondaryPhone ? `<span>/ ☎️ <a href="tel:${c.secondaryPhone}" style="color:var(--text-secondary); text-decoration:none;">${c.secondaryPhone}</a></span>` : ''}
                  ${c.nicNumber ? `<span>| 🪪 NIC: <strong style="color:var(--text-primary);">${c.nicNumber}</strong></span>` : ''}
                </div>
              </div>
            </div>
            <div>
              ${statusBadgeHtml}
            </div>
          </div>

          <!-- Middle Row: Device Info & Financials -->
          <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:12px; background:var(--bg-glass); padding:12px 14px; border-radius:var(--radius-sm); border:1px solid var(--border-glass);">
            <div>
              <div style="font-size:0.75rem; text-transform:uppercase; color:var(--text-muted); font-weight:700;">📱 Phone Model & IMEI</div>
              <div style="font-size:0.95rem; font-weight:800; color:var(--text-primary); margin-top:2px;">
                ${c.phoneModel || 'Mobile Device'}
              </div>
              <div style="font-size:0.82rem; font-family:monospace; color:var(--accent-gold); margin-top:3px; display:flex; align-items:center; gap:6px;">
                <span>IMEI: <strong>${c.imeiNumber || 'N/A'}</strong></span>
                ${c.imeiNumber ? `<button type="button" class="btn btn-xs btn-ghost" onclick="navigator.clipboard.writeText('${safeImeiJs}'); App.showToast('IMEI Copied', 'info');" title="Copy IMEI" style="padding:1px 5px; font-size:0.7rem;">📋</button>` : ''}
              </div>
            </div>

            <div>
              <div style="font-size:0.75rem; text-transform:uppercase; color:var(--text-muted); font-weight:700;">💰 Payment Progress</div>
              <div style="display:flex; justify-content:space-between; align-items:baseline; margin-top:2px;">
                <span style="font-size:0.8rem; color:var(--text-secondary);">Paid: <strong>${DB.formatCurrency(totalPaid)}</strong> / ${DB.formatCurrency(c.totalPrice)}</span>
                <span style="font-size:0.8rem; font-weight:800; color:${isSettled ? 'var(--accent-green)' : 'var(--accent-gold)'};">${paidPct}%</span>
              </div>
              <div style="width:100%; height:6px; background:rgba(255,255,255,0.1); border-radius:3px; overflow:hidden; margin-top:4px;">
                <div style="width:${paidPct}%; height:100%; background:${isSettled ? 'var(--accent-green)' : 'var(--accent-gold)'};"></div>
              </div>
            </div>

            <div style="text-align:right;">
              <div style="font-size:0.75rem; text-transform:uppercase; color:var(--text-muted); font-weight:700;">⚖️ Balance Due</div>
              <div style="font-size:1.3rem; font-weight:900; color:${isSettled ? 'var(--accent-green)' : 'var(--accent-red)'}; margin-top:1px;">
                ${DB.formatCurrency(c.balanceDue)}
              </div>
              <div style="font-size:0.78rem; color:var(--text-secondary);">
                ${c.dueDate ? (I18N.currentLang === 'si' ? `අවසන් දිනය: ${c.dueDate}` : `Due Date: ${c.dueDate}`) : ''}
              </div>
            </div>
          </div>

          <!-- Bottom Action Buttons -->
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; padding-top:6px;">
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              ${!isSettled ? `
                <button type="button" class="btn btn-sm btn-success" onclick="App.showAddDevicePaymentModal('${c.id}')" style="font-weight:700; padding:6px 12px;">
                  <span>💵</span> <span>${I18N.t('btn_add_payment') || '+ Add Payment'}</span>
                </button>
                <button type="button" class="btn btn-sm btn-primary" onclick="App.promptFullSettleDeviceCredit('${c.id}')" style="font-weight:800; padding:6px 14px; background:linear-gradient(135deg, #10b981 0%, #059669 100%); color:#fff; border:none; border-radius:var(--radius-sm); box-shadow:0 3px 10px rgba(16,185,129,0.35); display:inline-flex; align-items:center; gap:6px;">
                  <span>✅</span> <span>${I18N.currentLang === 'si' ? 'සම්පූර්ණ පියවීම (Settle)' : 'Full Settle'}</span>
                </button>
                <button type="button" class="btn btn-sm btn-ghost" onclick="App.sendWhatsAppReminder('${c.id}')" style="border:1px solid rgba(16,185,129,0.4); color:var(--accent-green); font-weight:700; padding:6px 12px;">
                  <span>💬</span> <span>${I18N.t('btn_whatsapp_remind') || 'WhatsApp Reminder'}</span>
                </button>
              ` : `
                <span style="font-size:0.85rem; font-weight:700; color:var(--accent-green); display:flex; align-items:center; gap:4px;">
                  <span>🎉</span> <span>${I18N.currentLang === 'si' ? 'සම්පූර්ණ මුදල පියවා ඇත' : 'Fully Settled Agreement'}</span>
                </span>
                <button type="button" class="btn btn-sm btn-ghost" onclick="App.sendDevicePaymentReceipt('${c.id}')" style="border:1px solid rgba(16,185,129,0.4); color:var(--accent-green); font-weight:700; padding:6px 12px;">
                  <span>🧾</span> <span>${I18N.currentLang === 'si' ? 'රිසිට්පත (Receipt)' : 'Receipt'}</span>
                </button>
              `}
              <button type="button" class="btn btn-sm ${c.signature ? 'btn-ghost' : 'btn-warning'}" onclick="App.openCreditAgreementModal('${c.id}', '${c.agreementLanguage || 'si'}')" style="font-weight:700; padding:6px 12px; ${!c.signature ? 'background:var(--accent-gold); color:#000; border:none; box-shadow:0 2px 6px rgba(245,158,11,0.3);' : 'border:1px solid rgba(34,197,94,0.4); color:var(--accent-green);'}">
                <span>${c.signature ? '✅' : '✍️'}</span> <span>${c.signature ? (I18N.currentLang === 'si' ? 'අත්සන බලන්න' : 'View Sign') : (I18N.currentLang === 'si' ? 'එවෙලෙම අත්සන් කරන්න' : 'Sign Agreement')}</span>
              </button>
              <a href="tel:${c.primaryPhone}" class="btn btn-sm btn-ghost" style="border:1px solid rgba(255,255,255,0.15); padding:6px 12px; font-weight:600; text-decoration:none;">
                <span>📞</span> <span>${I18N.t('btn_call_cust') || 'Call'}</span>
              </a>
            </div>

            <div style="display:flex; gap:6px;">
              <button type="button" class="btn btn-sm btn-ghost" onclick="App.showDeviceCreditDetailsModal('${c.id}')" style="border:1px solid rgba(59,130,246,0.3); color:var(--accent-blue); font-weight:700; padding:6px 12px;">
                <span>🔍</span> <span>${I18N.t('btn_view_agreement') || 'Profile & Docs'}</span>
              </button>
              <button type="button" class="btn btn-sm btn-ghost" onclick="App.showAddDeviceCreditModal('${c.id}')" title="Edit Agreement" style="border:1px solid rgba(255,255,255,0.15); padding:6px 10px;">
                <span>✏️</span>
              </button>
              <button type="button" class="btn btn-sm btn-ghost" onclick="App.promptDeleteDeviceCredit('${c.id}')" title="Delete Agreement" style="border:1px solid rgba(239,68,68,0.3); color:var(--accent-red); padding:6px 10px;">
                <span>🗑️</span>
              </button>
            </div>
          </div>
        </div>
      `;
      } catch (cardErr) {
        console.warn('Error rendering device credit card:', c?.id, cardErr);
      }
    });

    container.innerHTML = cardsHtml;
  },

  renderDevCreditReminderBanner() {
    const banner = document.getElementById('dashDevCreditReminderBanner');
    if (!banner) return;

    const shopId = this.isBranchCashier() ? this.lockedBranchId : DB.getActiveShopId();
    const dueCredits = DB.getDueDeviceCredits(shopId);

    if (!dueCredits || dueCredits.length === 0) {
      banner.style.display = 'none';
      return;
    }

    banner.style.display = 'block';
    const subtitle = document.getElementById('dashDevCreditReminderSubtitle');
    if (subtitle) {
      subtitle.textContent = I18N.currentLang === 'si'
        ? `අද දිනට හෝ කල් ඉකුත් වූ දුරකථන ණය ${dueCredits.length} ක් ඇත. පාරිභෝගිකයින්ට WhatsApp මඟින් මතක් කරන්න.`
        : `${dueCredits.length} customer device credit payment(s) due today or overdue.`;
    }

    const listEl = document.getElementById('dashDevCreditReminderList');
    if (!listEl) return;

    const today = DB.getTodayDate();
    let rowsHtml = '';
    const allShopsListRemind = DB.getShops(true);
    dueCredits.slice(0, 4).forEach(c => {
      const cShop = allShopsListRemind.find(s => s.id === c.shopId);
      const isDueToday = c.dueDate === today;
      const daysLate = Math.max(0, Math.round((new Date(today) - new Date(c.dueDate)) / (1000 * 60 * 60 * 24)));
      const badgeText = isDueToday
        ? (I18N.currentLang === 'si' ? 'අද දින' : 'Due Today')
        : (I18N.currentLang === 'si' ? `දින ${daysLate} ක් පමායි` : `${daysLate}d Overdue`);

      rowsHtml += `
        <div style="background:var(--bg-glass-card); padding:10px 12px; border-radius:var(--radius-sm); border:1px solid rgba(239,68,68,0.25); display:flex; justify-content:space-between; align-items:center; gap:8px;">
          <div>
            <div style="font-weight:800; font-size:0.92rem; color:var(--text-primary); display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
              <span>${c.customerName}</span>
              <span style="font-size:0.68rem; font-weight:700; padding:1px 6px; border-radius:10px; background:rgba(99,102,241,0.15); color:#6366f1; border:1px solid rgba(99,102,241,0.3);">🏪 ${cShop ? cShop.name : (c.shopName || 'Main Shop')}</span>
              <span class="tally-badge shortage" style="font-size:0.7rem; padding:1px 5px;">${badgeText}</span>
            </div>
            <div style="font-size:0.78rem; color:var(--text-secondary); margin-top:2px;">
              ${c.phoneModel || 'Mobile'} | Balance: <strong style="color:var(--accent-red); font-size:0.85rem;">${DB.formatCurrency(c.balanceDue)}</strong>
            </div>
          </div>
          <div style="display:flex; gap:6px;">
            <button type="button" class="btn btn-xs btn-success" onclick="App.sendWhatsAppReminder('${c.id}')" title="Send WhatsApp Reminder" style="padding:4px 8px; font-weight:700;">
              <span>💬</span>
            </button>
            <a href="tel:${c.primaryPhone}" class="btn btn-xs btn-ghost" title="Call" style="border:1px solid rgba(255,255,255,0.2); padding:4px 8px; text-decoration:none;">
              <span>📞</span>
            </a>
            <button type="button" class="btn btn-xs btn-primary" onclick="App.showAddDevicePaymentModal('${c.id}')" title="Settle" style="padding:4px 8px; font-weight:700;">
              <span>💵</span>
            </button>
          </div>
        </div>
      `;
    });

    listEl.innerHTML = rowsHtml;
  },

  async showAddDeviceCreditModal(editCreditId = null) {
    const shops = DB.getShops(false);
    const activeShopId = DB.getActiveShopId();
    if (shops.length === 0) {
      this.showToast(I18N.currentLang === 'si' ? 'කරුණාකර පළමුව Shop එකක් සාදන්න' : 'Please create a shop first', 'error');
      return;
    }

    let existing = null;
    if (editCreditId) {
      existing = DB.getDeviceCredits().find(c => c.id === editCreditId);
      if (DB.getFullDeviceCredit) {
        try {
          const full = await DB.getFullDeviceCredit(editCreditId);
          if (full) existing = full;
        } catch (e) {
          console.warn('Could not load full credit from IDB', e);
        }
      }
    }

    const isValidImg = (str) => typeof str === 'string' && str.length > 50 && (str.startsWith('data:image') || str.startsWith('http') || str.startsWith('blob:'));

    this.tempDevCreditPhotos = {
      customerPhoto: isValidImg(existing?.customerPhoto) ? existing.customerPhoto : '',
      devicePhoto: isValidImg(existing?.devicePhoto) ? existing.devicePhoto : '',
      nicFrontPhoto: isValidImg(existing?.nicFrontPhoto) ? existing.nicFrontPhoto : '',
      nicBackPhoto: isValidImg(existing?.nicBackPhoto) ? existing.nicBackPhoto : ''
    };

    this.pendingPhotoUploads = {
      customerPhoto: false,
      devicePhoto: false,
      nicFrontPhoto: false,
      nicBackPhoto: false
    };

    // v72: an unfinished NEW agreement (camera / scanner / phone reload) is kept as a draft
    this._devFormEditId = editCreditId || null;
    let draft = null;
    if (!editCreditId) {
      draft = await this._loadDevCreditDraft();
      if (draft && draft.photos) {
        Object.keys(this.tempDevCreditPhotos).forEach(k => {
          if (isValidImg(draft.photos[k])) this.tempDevCreditPhotos[k] = draft.photos[k];
        });
      }
    }

    const today = DB.getTodayDate();
    const agreedDate = existing?.agreementDate || today;
    const initialPeriod = existing?.creditPeriodDays || 14;

    const calcDefaultDue = (baseDate, days) => {
      const d = new Date(baseDate);
      d.setDate(d.getDate() + parseInt(days, 10));
      return d.toISOString().split('T')[0];
    };

    const initialDue = existing?.dueDate || calcDefaultDue(agreedDate, initialPeriod);

    const title = editCreditId
      ? (I18N.currentLang === 'si' ? '✏️ දුරකථන ණය ගිවිසුම සංස්කරණය' : '✏️ Edit Device Credit Agreement')
      : (I18N.currentLang === 'si' ? '📱 නව කෙටි කාලීන දුරකථන ණය ගිවිසුමක්' : '📱 New Short-Term Device Credit Agreement');

    const bodyHtml = `
      <form id="devCreditForm" onsubmit="event.preventDefault(); App.saveDeviceCreditAgreement('${editCreditId || ''}', false); return false;" style="display:flex; flex-direction:column; gap:16px;">
        <!-- 0. Branch / Shop Selection -->
        ${this.isBranchCashier() ? `
          <div class="form-group" style="margin-bottom:0; background:rgba(2,132,199,0.08); padding:10px 14px; border-radius:var(--radius-sm); border:1px solid rgba(2,132,199,0.3);">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <label class="form-label" style="margin-bottom:0; font-weight:700; color:var(--text-primary); display:flex; align-items:center; gap:6px;">
                <span>🏪</span> <span>${I18N.currentLang === 'si' ? 'ශාඛාව / Shop (Branch)' : 'Shop / Branch'} *</span>
              </label>
              <span style="font-size:0.75rem; color:var(--accent-gold); font-weight:700;">🔒 Cashier Terminal</span>
            </div>
            <div style="font-weight:800; font-size:1.02rem; color:var(--accent-blue); margin-top:4px;">
              🏪 ${DB.getShop(this.lockedBranchId)?.name || 'Branch'}
            </div>
            <input type="hidden" id="devShopId" value="${this.lockedBranchId}">
          </div>
        ` : `
          <div class="form-group" style="margin-bottom:0; background:rgba(99,102,241,0.06); padding:10px 14px; border-radius:var(--radius-sm); border:1px solid rgba(99,102,241,0.25);">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
              <label class="form-label" style="margin-bottom:0; font-weight:700; color:var(--text-primary); display:flex; align-items:center; gap:6px;">
                <span>🏪</span> <span>${I18N.currentLang === 'si' ? 'ශාඛාව / Shop (Branch)' : 'Shop / Branch'} *</span>
              </label>
              <span style="font-size:0.75rem; color:var(--text-muted);">${I18N.currentLang === 'si' ? 'ණය නිකුත් කරන ශාඛාව' : 'Branch issuing credit'}</span>
            </div>
            <select class="form-select" id="devShopId" required style="font-weight:700; font-size:0.95rem;">
              ${shops.map(s => {
                const isMain = DB.isMainShop(s.id);
                return `
                <option value="${s.id}" ${(existing?.shopId === s.id || (!existing && s.id === (this.devCreditShopFilter !== 'all' ? this.devCreditShopFilter : activeShopId))) ? 'selected' : ''}>
                  ${isMain ? '👑' : '🏪'} ${s.name} ${isMain ? '[Super Admin]' : ''}
                </option>
              `}).join('')}
            </select>
          </div>
        `}

        <!-- 1. Customer Section -->
        <div class="section-divider blue" style="margin-top:0;">
          <div class="divider-icon">👤</div>
          <div class="divider-text">${I18N.t('cust_info_sec') || 'Customer Information'}</div>
          <div class="divider-line"></div>
        </div>

        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(200px, 1fr)); gap:12px;">
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">${I18N.t('cust_name_lbl') || 'Customer Full Name'} *</label>
            <input type="text" class="form-input" id="devCustName" required value="${existing?.customerName || ''}" placeholder="e.g. Kasun Perera">
          </div>
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">${I18N.t('cust_nic_lbl') || 'NIC Number'} *</label>
            <input type="text" class="form-input" id="devCustNic" required value="${existing?.nicNumber || ''}" placeholder="e.g. 199212345678 / 921234567V">
          </div>
        </div>

        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(200px, 1fr)); gap:12px;">
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">${I18N.t('cust_phone_primary') || 'Primary Mobile Number'} *</label>
            <input type="tel" class="form-input" id="devCustPhone1" required value="${existing?.primaryPhone || ''}" placeholder="e.g. 0771234567">
          </div>
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">${I18N.t('cust_phone_sec') || 'Secondary / Home Phone'}</label>
            <input type="tel" class="form-input" id="devCustPhone2" value="${existing?.secondaryPhone || ''}" placeholder="e.g. 0719876543 (Relative/Home)">
          </div>
        </div>

        <div class="form-group" style="margin-bottom:0;">
          <label class="form-label">${I18N.t('cust_address_lbl') || 'Customer Address / Area'}</label>
          <input type="text" class="form-input" id="devCustAddress" value="${existing?.address || ''}" placeholder="e.g. No. 45, Kandy Road, Kegalle">
        </div>

        <!-- 2. Device & IMEI Section -->
        <div class="section-divider gold">
          <div class="divider-icon">📱</div>
          <div class="divider-text">${I18N.t('dev_info_sec') || 'Device & IMEI Details'}</div>
          <div class="divider-line"></div>
          <button type="button" class="btn btn-xs btn-ghost" onclick="App.openSelectPhoneFromStockModal()" style="border:1px solid rgba(16,185,129,0.4); color:var(--accent-green); font-weight:700; padding:2px 8px; margin-left:auto;">
            <span>📦</span> <span>${I18N.currentLang === 'si' ? 'තොගයෙන් තෝරන්න' : 'Pick from Stock'}</span>
          </button>
        </div>
        <input type="hidden" id="devCreditInventoryItemId" value="">

        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(200px, 1fr)); gap:12px;">
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">${I18N.t('dev_model_lbl') || 'Phone Model'} *</label>
            <input type="text" class="form-input" id="devModel" required value="${existing?.phoneModel || ''}" placeholder="e.g. Samsung Galaxy A15 8/128GB">
          </div>
          <div class="form-group" style="margin-bottom:0;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
              <label class="form-label" style="margin-bottom:0;">${I18N.t('dev_imei_lbl') || 'IMEI 1 Number'} *</label>
              <button type="button" class="btn btn-xs btn-ghost" onclick="App.openImeiScannerModal('devImei1')" style="padding:1px 6px; font-size:0.72rem; color:var(--accent-gold); border:1px solid rgba(245,158,11,0.4);">📷 Scan</button>
            </div>
            <input type="text" class="form-input" id="devImei1" required value="${existing?.imeiNumber || ''}" placeholder="15 digits (e.g. 864234051234567)" oninput="App.checkDuplicateImei('${editCreditId || ''}')">
          <div id="devImeiWarning" style="display:none; font-size:0.8rem; font-weight:700; color:var(--accent-red); margin-top:5px; background:rgba(228,0,43,0.08); padding:6px 10px; border-radius:6px; border:1px solid rgba(228,0,43,0.3);"></div>
          </div>
        </div>

        <!-- 3. Financials & Due Terms -->
        <div class="section-divider green">
          <div class="divider-icon">💰</div>
          <div class="divider-text">${I18N.t('fin_terms_sec') || 'Financials & Due Terms'}</div>
          <div class="divider-line"></div>
        </div>

        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(180px, 1fr)); gap:12px;">
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">${I18N.t('dev_total_price') || 'Total Selling Price (Rs.)'} *</label>
            <input type="number" step="0.01" min="0" class="form-input" id="devTotalPrice" required value="${existing?.totalPrice || ''}" placeholder="0.00" oninput="App.calcDevCreditFormBalance()">
          </div>
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">${I18N.t('dev_down_payment') || 'Down Payment / Advance (Rs.)'}</label>
            <input type="number" step="0.01" min="0" class="form-input" id="devDownPayment" value="${existing?.downPayment || ''}" placeholder="0.00" oninput="App.calcDevCreditFormBalance()">
          </div>
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">${I18N.t('dev_balance_due') || 'Balance Outstanding'}</label>
            <div id="devBalanceDueDisplay" style="font-size:1.3rem; font-weight:900; color:var(--accent-red); padding:8px 12px; background:rgba(239,68,68,0.08); border:1px solid rgba(239,68,68,0.25); border-radius:var(--radius-sm);">
              ${DB.formatCurrency(existing?.balanceDue || 0)}
            </div>
          </div>
        </div>

        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(180px, 1fr)); gap:12px;">
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">${I18N.t('dev_agreed_date') || 'Agreement Date'}</label>
            <input type="date" class="form-input" id="devAgreementDate" value="${agreedDate}" onchange="App.onDevCreditDateChange()">
          </div>
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">${I18N.t('dev_credit_period') || 'Credit Period'}</label>
            <select class="form-select" id="devPeriodSelect" onchange="App.onDevCreditPeriodSelect()">
              <option value="7" ${initialPeriod === 7 ? 'selected' : ''}>7 Days (1 Week)</option>
              <option value="14" ${initialPeriod === 14 ? 'selected' : ''}>14 Days (2 Weeks)</option>
              <option value="30" ${initialPeriod === 30 ? 'selected' : ''}>30 Days (1 Month)</option>
              <option value="custom" ${![7, 14, 30].includes(initialPeriod) ? 'selected' : ''}>Custom Date</option>
            </select>
          </div>
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">${I18N.t('dev_due_date') || 'Payment Due Date'} *</label>
            <input type="date" class="form-input" id="devDueDate" required value="${initialDue}">
          </div>
        </div>

        <!-- 4. Photos & Verification Documents (Auto-Compressed) -->
        <div class="section-divider purple">
          <div class="divider-icon">📸</div>
          <div class="divider-text">${I18N.t('dev_docs_sec') || 'Photographs & Documents (Auto-Compressed)'}</div>
          <div class="divider-line"></div>
        </div>

        <div style="font-size:0.8rem; color:var(--text-secondary); margin-top:-6px;">
          ${I18N.currentLang === 'si' ? '⚡ ඡායාරූප තෝරන විට ඒවා ස්වයංක්‍රීයව ~40KB කුඩා ප්‍රමාණයකට සංකෝචනය (Compress) වී Database එක ආරක්ෂා කරයි.' : '⚡ Uploaded photos are automatically compressed to lightweight JPEG (~40KB) keeping text and faces crystal clear.'}
        </div>

        <div class="photo-upload-grid">
          <!-- 1. Customer Photo -->
          <div class="photo-upload-box" id="boxCustPhoto" onclick="document.getElementById('inputCustPhoto').click()">
            <input type="file" id="inputCustPhoto" accept="image/*" capture="user" onchange="App.handleDevCreditPhotoUpload(this, 'customerPhoto', 'previewCustPhoto', 'badgeCustPhoto')">
            <div id="previewCustPhotoContainer">
              ${this.tempDevCreditPhotos.customerPhoto ? `<img src="${this.tempDevCreditPhotos.customerPhoto}" class="photo-upload-preview">` : `<div style="font-size:2rem; margin-bottom:4px;">👤</div>`}
            </div>
            <div style="font-size:0.75rem; font-weight:700;">${I18N.t('upload_cust_photo') || 'Customer Face'}</div>
            <div id="badgeCustPhoto" class="compression-badge" style="display:${this.tempDevCreditPhotos.customerPhoto ? 'inline-block' : 'none'};">Attached</div>
          </div>

          <!-- 2. Phone Photo -->
          <div class="photo-upload-box" id="boxDevPhoto" onclick="document.getElementById('inputDevPhoto').click()">
            <input type="file" id="inputDevPhoto" accept="image/*" capture="environment" onchange="App.handleDevCreditPhotoUpload(this, 'devicePhoto', 'previewDevPhoto', 'badgeDevPhoto')">
            <div id="previewDevPhotoContainer">
              ${this.tempDevCreditPhotos.devicePhoto ? `<img src="${this.tempDevCreditPhotos.devicePhoto}" class="photo-upload-preview">` : `<div style="font-size:2rem; margin-bottom:4px;">📱</div>`}
            </div>
            <div style="font-size:0.75rem; font-weight:700;">${I18N.t('upload_dev_photo') || 'Phone & Box'}</div>
            <div id="badgeDevPhoto" class="compression-badge" style="display:${this.tempDevCreditPhotos.devicePhoto ? 'inline-block' : 'none'};">Attached</div>
          </div>

          <!-- 3. NIC Front -->
          <div class="photo-upload-box" id="boxNicFront" onclick="document.getElementById('inputNicFront').click()">
            <input type="file" id="inputNicFront" accept="image/*" capture="environment" onchange="App.handleDevCreditPhotoUpload(this, 'nicFrontPhoto', 'previewNicFront', 'badgeNicFront')">
            <div id="previewNicFrontContainer">
              ${this.tempDevCreditPhotos.nicFrontPhoto ? `<img src="${this.tempDevCreditPhotos.nicFrontPhoto}" class="photo-upload-preview">` : `<div style="font-size:2rem; margin-bottom:4px;">🪪</div>`}
            </div>
            <div style="font-size:0.75rem; font-weight:700;">${I18N.t('upload_nic_front') || 'NIC Front'}</div>
            <div id="badgeNicFront" class="compression-badge" style="display:${this.tempDevCreditPhotos.nicFrontPhoto ? 'inline-block' : 'none'};">Attached</div>
          </div>

          <!-- 4. NIC Back -->
          <div class="photo-upload-box" id="boxNicBack" onclick="document.getElementById('inputNicBack').click()">
            <input type="file" id="inputNicBack" accept="image/*" capture="environment" onchange="App.handleDevCreditPhotoUpload(this, 'nicBackPhoto', 'previewNicBack', 'badgeNicBack')">
            <div id="previewNicBackContainer">
              ${this.tempDevCreditPhotos.nicBackPhoto ? `<img src="${this.tempDevCreditPhotos.nicBackPhoto}" class="photo-upload-preview">` : `<div style="font-size:2rem; margin-bottom:4px;">🪪</div>`}
            </div>
            <div style="font-size:0.75rem; font-weight:700;">${I18N.t('upload_nic_back') || 'NIC Back'}</div>
            <div id="badgeNicBack" class="compression-badge" style="display:${this.tempDevCreditPhotos.nicBackPhoto ? 'inline-block' : 'none'};">Attached</div>
          </div>
        </div>

        <div id="devCreditPhotoStatusBanner" style="display:none; padding:10px 14px; border-radius:var(--radius-sm); font-size:0.85rem; font-weight:700; align-items:center; gap:8px; margin-top:8px;"></div>

        <!-- 5. On-the-Spot Digital Customer Signature -->
        <div class="section-divider purple">
          <div class="divider-icon">✍️</div>
          <div class="divider-text">${I18N.currentLang === 'si' ? 'පාරිභෝගික ඩිජිටල් අත්සන (Digital Signature)' : 'Customer Digital Signature'}</div>
          <div class="divider-line"></div>
        </div>

        <div style="background:var(--bg-glass-card); padding:12px; border-radius:var(--radius-sm); border:1px solid rgba(99,102,241,0.25);">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px; flex-wrap:wrap; gap:6px;">
            <span style="font-size:0.83rem; font-weight:700; color:var(--text-primary); display:flex; align-items:center; gap:6px;">
              <span>✍️</span> <span>${I18N.currentLang === 'si' ? 'පාරිභෝගිකයා මෙහි අත්සන් කරන්න:' : 'Customer Sign Here (Finger / Stylus):'}</span>
            </span>
            <div style="display:flex; gap:6px;">
              <button type="button" class="btn btn-xs btn-ghost" onclick="App.clearModalSignaturePad()" style="font-size:0.75rem; padding:3px 8px; border:1px solid rgba(255,255,255,0.2);">
                🔄 ${I18N.currentLang === 'si' ? 'මකන්න' : 'Clear'}
              </button>
            </div>
          </div>
          
          <div style="position:relative; background:#ffffff; border-radius:6px; border:2px dashed #6366f1; overflow:hidden;">
            <canvas id="devModalSignatureCanvas" style="width:100%; height:170px; display:block; touch-action:none; cursor:crosshair;"></canvas>
            <div id="devModalSignaturePlaceholder" style="position:absolute; left:0; top:0; width:100%; height:100%; display:flex; align-items:center; justify-content:center; pointer-events:none; color:#94a3b8; font-size:0.85rem; font-weight:600;">
              ✍️ ${I18N.currentLang === 'si' ? 'මෙහි ඇඟිල්ලෙන් අත්සන් කරන්න (Sign Here)' : 'Sign Across This Box (Finger / Stylus)'}
            </div>
          </div>
          <div style="font-size:0.75rem; color:var(--text-muted); margin-top:6px; display:flex; align-items:center; gap:6px;">
            <span>🔒</span> <span>${I18N.currentLang === 'si' ? 'මෙම අත්සන ගිවිසුමට නීත්‍යානුකූලව සටහන් වේ.' : 'This signature is legally stamped onto the device credit agreement.'}</span>
          </div>
        </div>

        <div class="form-group" style="margin-bottom:0; margin-top:6px;">
          <label class="form-label">Notes & Guarantor Details (Optional)</label>
          <textarea class="form-input" id="devNotes" rows="2" placeholder="e.g. Guarantor: Kamal (0777123456), Accessories included, warranty terms...">${existing?.notes || ''}</textarea>
        </div>
      </form>
    `;

    this.showModal(
      title,
      bodyHtml,
      [
        { text: I18N.currentLang === 'si' ? 'අවලංගු කරන්න' : 'Cancel', class: 'btn-ghost', onClick: () => this.closeModal() },
        { text: I18N.currentLang === 'si' ? '🚀 සබ්මිට් කරන්න (Submit)' : (I18N.t('btn_save_agreement') || '🚀 Submit Agreement'), id: 'btnSaveDevCredit', class: 'btn-primary', onClick: () => this.saveDeviceCreditAgreement(editCreditId, false) },
        { text: I18N.currentLang === 'si' ? '✍️ සබ්මිට් කර අත්සන් කරන්න' : '✍️ Submit & Sign Now', id: 'btnSaveSignDevCredit', class: 'btn-warning', onClick: () => this.saveDeviceCreditAgreement(editCreditId, true) }
      ]
    );

    if (draft) this._applyDevCreditDraft(draft);
    this._wireDevCreditDraft();

    this.calcDevCreditFormBalance();
    setTimeout(() => {
      this.initModalSignaturePad(existing?.signature || (draft && draft.signature) || '');
    }, 60);
  },

  // ----------------------------------------------------------------
  // v72: Device-credit form DRAFT. Everything typed (and the photos /
  // signature) is saved while the staff fill the form, so opening the
  // camera, the IMEI scanner, an incoming call or an automatic app
  // update never makes them start again.
  // ----------------------------------------------------------------
  _DEV_DRAFT_KEY: 'spt_devcredit_draft_v1',
  _devDraftTimer: null,

  _collectDevCreditDraft() {
    const form = document.getElementById('devCreditForm');
    if (!form) return null;
    const fields = {};
    form.querySelectorAll('input[id], select[id], textarea[id]').forEach(el => {
      if (el.type === 'file' || el.type === 'button' || el.type === 'submit') return;
      fields[el.id] = (el.type === 'checkbox' || el.type === 'radio') ? !!el.checked : el.value;
    });
    const meaningful = ['devCustName', 'devCustNic', 'devCustPhone1', 'devImei1', 'devModel', 'devTotalPrice']
      .some(id => fields[id] && String(fields[id]).trim());
    const photos = { ...(this.tempDevCreditPhotos || {}) };
    const hasPhoto = Object.values(photos).some(Boolean);
    const signature = (this._hasDrawnModalSig && this.getModalSignatureDataUrl) ? this.getModalSignatureDataUrl() : '';
    if (!meaningful && !hasPhoto && !signature) return { empty: true };
    return { savedAt: new Date().toISOString(), fields, photos, signature };
  },

  _saveDevCreditDraftNow() {
    if (this._devFormEditId) return; // drafts only for NEW agreements
    const d = this._collectDevCreditDraft();
    if (!d) return;
    if (d.empty) return;
    try {
      // small part in localStorage (survives even if IndexedDB is slow), everything in IndexedDB
      localStorage.setItem(this._DEV_DRAFT_KEY, JSON.stringify({ savedAt: d.savedAt, fields: d.fields }));
    } catch (e) {}
    try { if (typeof IDB !== 'undefined' && IDB.save) IDB.save(this._DEV_DRAFT_KEY, d); } catch (e) {}
  },

  _scheduleDevCreditDraftSave() {
    if (this._devDraftTimer) clearTimeout(this._devDraftTimer);
    this._devDraftTimer = setTimeout(() => this._saveDevCreditDraftNow(), 400);
  },

  async _loadDevCreditDraft() {
    let d = null;
    try { if (typeof IDB !== 'undefined' && IDB.load) d = await IDB.load(this._DEV_DRAFT_KEY); } catch (e) {}
    let ls = null;
    try { ls = JSON.parse(localStorage.getItem(this._DEV_DRAFT_KEY) || 'null'); } catch (e) {}
    if (ls && (!d || (ls.savedAt || '') > (d.savedAt || ''))) d = { ...(d || {}), savedAt: ls.savedAt, fields: ls.fields };
    if (!d || !d.savedAt) return null;
    if (Date.now() - Date.parse(d.savedAt) > 3 * 24 * 3600 * 1000) { this.clearDevCreditDraft(); return null; }
    return d;
  },

  clearDevCreditDraft() {
    if (this._devDraftTimer) { clearTimeout(this._devDraftTimer); this._devDraftTimer = null; }
    try { localStorage.removeItem(this._DEV_DRAFT_KEY); } catch (e) {}
    try { if (typeof IDB !== 'undefined' && IDB.remove) IDB.remove(this._DEV_DRAFT_KEY); } catch (e) {}
  },

  discardDevCreditDraftAndRestart() {
    this.clearDevCreditDraft();
    this.closeModal();
    setTimeout(() => this.showAddDeviceCreditModal(), 50);
  },

  _applyDevCreditDraft(draft) {
    const f = (draft && draft.fields) || {};
    Object.keys(f).forEach(id => {
      const el = document.getElementById(id);
      if (!el || el.type === 'file') return;
      if (el.type === 'checkbox' || el.type === 'radio') el.checked = !!f[id];
      else if (f[id] !== undefined && f[id] !== null && f[id] !== '') el.value = f[id];
    });
    const form = document.getElementById('devCreditForm');
    if (form) {
      const isSi = I18N.currentLang === 'si';
      const t = new Date(draft.savedAt);
      const banner = document.createElement('div');
      banner.id = 'devDraftBanner';
      banner.style.cssText = 'background:rgba(245,158,11,0.12); border:1px solid rgba(245,158,11,0.45); border-radius:var(--radius-sm); padding:10px 12px; font-size:0.82rem; display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;';
      banner.innerHTML = `<span>📝 ${isSi ? 'නිම නොකළ ගිවිසුම නැවත ලබා දුන්නා' : 'Unfinished agreement restored'} (${t.toLocaleTimeString()})</span>
        <button type="button" class="btn btn-xs btn-ghost" onclick="App.discardDevCreditDraftAndRestart()" style="border:1px solid rgba(239,68,68,0.5); color:var(--accent-red);">🗑️ ${isSi ? 'මකා අලුතින් අරඹන්න' : 'Discard & start new'}</button>`;
      form.insertBefore(banner, form.firstChild);
    }
    if (this.checkDuplicateImei) this.checkDuplicateImei(null);
  },

  _wireDevCreditDraft() {
    const form = document.getElementById('devCreditForm');
    if (!form || this._devFormEditId) return;
    form.addEventListener('input', () => this._scheduleDevCreditDraftSave());
    form.addEventListener('change', () => this._scheduleDevCreditDraftSave());
    if (!this._devDraftPageHooks) {
      this._devDraftPageHooks = true;
      const flush = () => { if (document.getElementById('devCreditForm')) this._saveDevCreditDraftNow(); };
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
      window.addEventListener('pagehide', flush);
    }
  },

  // ---- Agreement Creation Modal Signature Pad ----
  _modalSigCanvas: null,
  _modalSigCtx: null,
  _modalSigDrawing: false,
  _hasDrawnModalSig: false,

  // ----------------------------------------------------------------
  // v71: ONE robust signature engine for every pad.
  // Old bug: the canvas bitmap was sized once (while the modal was still
  // zoom-animating / before layout settled). On many phones the bitmap ended
  // up smaller than the box, so strokes only appeared in one corner.
  // Now every touch point is mapped by ratio (bitmap px / on-screen px) and
  // the bitmap is re-fitted to the box (keeping the drawing) before each stroke.
  // Pointer Events (+ touch/mouse fallback for old WebViews) give full-box
  // signing with finger, stylus or mouse.
  // ----------------------------------------------------------------
  _attachSignaturePad(canvas, opts = {}) {
    if (!canvas) return null;
    if (canvas._sigPadCleanup) {
      try { canvas._sigPadCleanup(); } catch (e) {}
    }
    const bg = opts.background || '#ffffff';
    const baseLine = opts.lineWidth || 2.6;
    const ctx = canvas.getContext('2d');
    const state = { drawing: false, hasInk: false, pointerId: null, last: null };

    canvas.style.touchAction = 'none';
    canvas.style.msTouchAction = 'none';
    canvas.style.webkitUserSelect = 'none';
    canvas.style.userSelect = 'none';

    const paintBg = () => {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.restore();
    };
    const styleCtx = () => {
      const r = canvas.getBoundingClientRect();
      const scale = r.width > 0 ? canvas.width / r.width : 1;
      ctx.lineWidth = baseLine * Math.max(1, scale);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = opts.color || '#0f172a';
    };
    // Make the bitmap match the on-screen box (keeps what is already drawn)
    const fit = () => {
      const r = canvas.getBoundingClientRect();
      if (!r.width || !r.height) return false;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.round(r.width * dpr));
      const h = Math.max(1, Math.round(r.height * dpr));
      if (Math.abs(canvas.width - w) <= 2 && Math.abs(canvas.height - h) <= 2) return true;
      let snapshot = null;
      if (state.hasInk && canvas.width > 1 && canvas.height > 1) {
        snapshot = document.createElement('canvas');
        snapshot.width = canvas.width;
        snapshot.height = canvas.height;
        snapshot.getContext('2d').drawImage(canvas, 0, 0);
      }
      canvas.width = w;
      canvas.height = h;
      paintBg();
      if (snapshot) ctx.drawImage(snapshot, 0, 0, w, h);
      styleCtx();
      return true;
    };
    const posOf = (clientX, clientY) => {
      const r = canvas.getBoundingClientRect();
      const x = (clientX - r.left) * (canvas.width / (r.width || 1));
      const y = (clientY - r.top) * (canvas.height / (r.height || 1));
      return {
        x: Math.max(0, Math.min(canvas.width, x)),
        y: Math.max(0, Math.min(canvas.height, y))
      };
    };
    const begin = (clientX, clientY) => {
      fit();
      styleCtx();
      state.drawing = true;
      const p = posOf(clientX, clientY);
      state.last = p;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x + 0.01, p.y + 0.01);
      ctx.stroke();
      if (!state.hasInk) {
        state.hasInk = true;
      }
      if (opts.onStart) opts.onStart();
    };
    const move = (clientX, clientY) => {
      if (!state.drawing) return;
      const p = posOf(clientX, clientY);
      const l = state.last || p;
      ctx.beginPath();
      ctx.moveTo(l.x, l.y);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
      state.last = p;
    };
    const end = () => {
      if (!state.drawing) return;
      state.drawing = false;
      state.pointerId = null;
      state.last = null;
      if (opts.onEnd) opts.onEnd();
    };

    const listeners = [];
    const on = (el, type, fn, o) => { el.addEventListener(type, fn, o); listeners.push([el, type, fn, o]); };

    if (window.PointerEvent) {
      on(canvas, 'pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        if (state.drawing && state.pointerId !== e.pointerId) return; // ignore a 2nd finger
        if (e.cancelable) e.preventDefault();
        state.pointerId = e.pointerId;
        try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
        begin(e.clientX, e.clientY);
      });
      on(canvas, 'pointermove', (e) => {
        if (!state.drawing || e.pointerId !== state.pointerId) return;
        if (e.cancelable) e.preventDefault();
        const list = (typeof e.getCoalescedEvents === 'function') ? e.getCoalescedEvents() : null;
        if (list && list.length) list.forEach(ev => move(ev.clientX, ev.clientY));
        else move(e.clientX, e.clientY);
      });
      const stop = (e) => { if (e.pointerId === state.pointerId) end(); };
      on(canvas, 'pointerup', stop);
      on(canvas, 'pointercancel', stop);
      on(canvas, 'lostpointercapture', stop);
      // Some Android/iOS builds still fire a scroll from the touch stream
      on(canvas, 'touchstart', (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
      on(canvas, 'touchmove', (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
    } else {
      on(canvas, 'touchstart', (e) => {
        if (e.cancelable) e.preventDefault();
        const t = e.changedTouches[0];
        if (t) begin(t.clientX, t.clientY);
      }, { passive: false });
      on(canvas, 'touchmove', (e) => {
        if (e.cancelable) e.preventDefault();
        const t = e.changedTouches[0];
        if (t) move(t.clientX, t.clientY);
      }, { passive: false });
      on(canvas, 'touchend', end, { passive: false });
      on(canvas, 'touchcancel', end, { passive: false });
      on(canvas, 'mousedown', (e) => { if (e.button === 0) begin(e.clientX, e.clientY); });
      on(canvas, 'mousemove', (e) => move(e.clientX, e.clientY));
      on(window, 'mouseup', end);
    }

    const onResize = () => { if (!state.drawing) fit(); };
    on(window, 'resize', onResize);
    on(window, 'orientationchange', () => setTimeout(onResize, 250));

    canvas._sigPadCleanup = () => {
      listeners.forEach(([el, type, fn, o]) => { try { el.removeEventListener(type, fn, o); } catch (e) {} });
      listeners.length = 0;
    };

    // Initial size: wait until the modal has finished opening so the box has its real size
    const firstFit = () => { if (!fit()) { paintBg(); } styleCtx(); };
    paintBg();
    firstFit();
    setTimeout(firstFit, 350);

    const pad = {
      canvas,
      ctx,
      hasInk: () => state.hasInk,
      clear: () => {
        state.hasInk = false;
        state.drawing = false;
        fit();
        paintBg();
        styleCtx();
      },
      loadImage: (url, onDone) => {
        if (!url) return;
        const img = new Image();
        img.onload = () => {
          fit();
          paintBg();
          // keep the original aspect ratio, centred in the box
          const s = Math.min(canvas.width / img.width, canvas.height / img.height);
          const w = img.width * s, h = img.height * s;
          ctx.drawImage(img, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
          styleCtx();
          state.hasInk = true;
          if (onDone) onDone();
        };
        img.src = url;
      },
      toDataURL: () => canvas.toDataURL('image/png')
    };
    return pad;
  },

  initModalSignaturePad(existingSigUrl = '') {
    const canvas = document.getElementById('devModalSignatureCanvas');
    const placeholder = document.getElementById('devModalSignaturePlaceholder');
    if (!canvas) return;

    this._modalSigCanvas = canvas;
    this._modalSigCtx = canvas.getContext('2d');
    this._modalSigDrawing = false;
    this._hasDrawnModalSig = false;

    this._modalSigPad = this._attachSignaturePad(canvas, {
      lineWidth: 2.6,
      onStart: () => {
        this._hasDrawnModalSig = true;
        if (placeholder) placeholder.style.display = 'none';
      },
      onEnd: () => { if (this._scheduleDevCreditDraftSave) this._scheduleDevCreditDraftSave(); }
    });

    if (existingSigUrl && this._modalSigPad) {
      this._modalSigPad.loadImage(existingSigUrl, () => {
        this._hasDrawnModalSig = true;
        if (placeholder) placeholder.style.display = 'none';
      });
    }
  },

  clearModalSignaturePad() {
    if (this._modalSigPad) {
      this._modalSigPad.clear();
    } else if (this._modalSigCanvas && this._modalSigCtx) {
      this._modalSigCtx.clearRect(0, 0, this._modalSigCanvas.width, this._modalSigCanvas.height);
    }
    this._hasDrawnModalSig = false;
    const placeholder = document.getElementById('devModalSignaturePlaceholder');
    if (placeholder) placeholder.style.display = 'flex';
    if (this._scheduleDevCreditDraftSave) this._scheduleDevCreditDraftSave();
  },

  getModalSignatureDataUrl() {
    if (!this._hasDrawnModalSig || !this._modalSigCanvas) return '';
    return this._modalSigCanvas.toDataURL('image/png');
  },

  calcDevCreditFormBalance() {
    const total = parseFloat(document.getElementById('devTotalPrice')?.value) || 0;
    const down = parseFloat(document.getElementById('devDownPayment')?.value) || 0;
    const bal = Math.max(0, total - down);
    const disp = document.getElementById('devBalanceDueDisplay');
    if (disp) {
      disp.textContent = DB.formatCurrency(bal);
      disp.style.color = bal <= 0.01 ? 'var(--accent-green)' : 'var(--accent-red)';
    }
  },

  onDevCreditDateChange() {
    this.onDevCreditPeriodSelect();
  },

  onDevCreditPeriodSelect() {
    const periodSel = document.getElementById('devPeriodSelect');
    const agreedDateInp = document.getElementById('devAgreementDate');
    const dueDateInp = document.getElementById('devDueDate');
    if (!periodSel || !dueDateInp || !agreedDateInp) return;

    const val = periodSel.value;
    if (val !== 'custom') {
      const d = new Date(agreedDateInp.value || DB.getTodayDate());
      d.setDate(d.getDate() + parseInt(val, 10));
      dueDateInp.value = d.toISOString().split('T')[0];
    }
  },

  updateDevCreditSubmitButtons() {
    const btnSave = document.getElementById('btnSaveDevCredit');
    const btnSaveSign = document.getElementById('btnSaveSignDevCredit');
    const banner = document.getElementById('devCreditPhotoStatusBanner');

    const pendingKeys = Object.keys(this.pendingPhotoUploads || {}).filter(k => this.pendingPhotoUploads[k]);
    const hasPending = pendingKeys.length > 0;

    if (hasPending) {
      if (btnSave) {
        btnSave.disabled = true;
        btnSave.style.opacity = '0.55';
        btnSave.style.cursor = 'not-allowed';
        btnSave.innerHTML = `⏳ ඡායාරූප සකසමින් (${pendingKeys.length})...`;
      }
      if (btnSaveSign) {
        btnSaveSign.disabled = true;
        btnSaveSign.style.opacity = '0.55';
        btnSaveSign.style.cursor = 'not-allowed';
        btnSaveSign.innerHTML = `⏳ ඡායාරූප සකසමින් (${pendingKeys.length})...`;
      }
      if (banner) {
        banner.style.display = 'flex';
        banner.style.background = 'rgba(245, 158, 11, 0.12)';
        banner.style.border = '1px solid rgba(245, 158, 11, 0.4)';
        banner.style.color = '#f59e0b';
        banner.innerHTML = `
          <div style="font-size:1.2rem; animation:spin 1s linear infinite;">⏳</div>
          <div>
            <strong>${I18N.currentLang === 'si' ? 'ඡායාරූප සකසමින් පවතී...' : 'Processing Photos...'}</strong><br>
            <span style="font-size:0.78rem; opacity:0.9;">${I18N.currentLang === 'si' ? 'ඡායාරූපය Cloud වෙත යැවීමට කුඩා ප්‍රමාණයකට (KB) හකුළන තුරු Submit කිරීමට නොහැක. කරුණාකර නිමවන තෙක් රැඳී සිටින්න.' : 'Compressing image into lightweight KB. Submit is locked until compression completes.'}</span>
          </div>
        `;
      }
    } else {
      if (btnSave) {
        btnSave.disabled = false;
        btnSave.style.opacity = '1';
        btnSave.style.cursor = 'pointer';
        btnSave.innerHTML = I18N.currentLang === 'si' ? '🚀 සබ්මිට් කරන්න (Submit)' : (I18N.t('btn_save_agreement') || '🚀 Submit Agreement');
      }
      if (btnSaveSign) {
        btnSaveSign.disabled = false;
        btnSaveSign.style.opacity = '1';
        btnSaveSign.style.cursor = 'pointer';
        btnSaveSign.innerHTML = I18N.currentLang === 'si' ? '✍️ සබ්මිට් කර අත්සන් කරන්න' : '✍️ Submit & Sign Now';
      }
      if (banner) {
        const attachedCount = Object.values(this.tempDevCreditPhotos || {}).filter(Boolean).length;
        if (attachedCount > 0) {
          banner.style.display = 'flex';
          banner.style.background = 'rgba(16, 185, 129, 0.1)';
          banner.style.border = '1px solid rgba(16, 185, 129, 0.35)';
          banner.style.color = 'var(--accent-green)';
          banner.innerHTML = `
            <div style="font-size:1.2rem;">✅</div>
            <div>
              <strong>${I18N.currentLang === 'si' ? `ඡායාරූප ${attachedCount} ක් සාර්ථකව සකසා ඇත` : `${attachedCount} Photos Ready`}</strong><br>
              <span style="font-size:0.78rem; opacity:0.9;">${I18N.currentLang === 'si' ? 'සියලුම ඡායාරූප Cloud වෙත සුරැකීමට සූදානම්. දැන් ඔබට Submit කළ හැක.' : 'All photos ready to save & upload.'}</span>
            </div>
          `;
        } else {
          banner.style.display = 'none';
        }
      }
    }
  },

  async handleDevCreditPhotoUpload(inputEl, key, containerId, badgeId) {
    const file = inputEl.files && inputEl.files[0];
    if (!file) return;

    if (!this.pendingPhotoUploads) {
      this.pendingPhotoUploads = {};
    }
    this.pendingPhotoUploads[key] = true;
    this.updateDevCreditSubmitButtons();

    const container = document.getElementById(containerId + 'Container');
    if (container) {
      container.innerHTML = `
        <div style="display:flex; flex-direction:column; align-items:center; justify-content:center; height:100%; min-height:80px; gap:6px;">
          <div style="font-size:1.8rem; animation:spin 1s linear infinite;">⏳</div>
          <div style="font-size:0.75rem; color:var(--accent-gold); font-weight:700;">${I18N.currentLang === 'si' ? 'සකසමින්...' : 'Compressing...'}</div>
        </div>
      `;
    }

    const badge = document.getElementById(badgeId);
    if (badge) {
      badge.style.display = 'inline-block';
      badge.style.background = 'rgba(245,158,11,0.2)';
      badge.style.color = '#f59e0b';
      badge.textContent = '⏳ Processing...';
    }

    try {
      this.showToast('📷 ' + (I18N.currentLang === 'si' ? 'ඡායාරූපය සකසමින් පවතී...' : 'Compressing photo...'), 'info');
      const res = await this.compressImageFile(file, 600, 600, 0.55);
      this.tempDevCreditPhotos[key] = res.dataUrl;
      if (this._saveDevCreditDraftNow) this._saveDevCreditDraftNow();

      if (container) {
        container.innerHTML = `
          <div style="position:relative; display:inline-block; width:100%; height:100%;">
            <img src="${res.dataUrl}" class="photo-upload-preview" alt="Preview">
            <button type="button" class="btn btn-xs" onclick="event.stopPropagation(); App.removeDevCreditPhoto('${key}', '${containerId}', '${badgeId}')" title="Remove" style="position:absolute; top:4px; right:4px; background:rgba(239,68,68,0.9); color:#fff; border:none; border-radius:50%; width:22px; height:22px; padding:0; display:flex; align-items:center; justify-content:center; font-size:0.75rem; font-weight:bold; cursor:pointer; box-shadow:0 2px 4px rgba(0,0,0,0.3); z-index:10;">✕</button>
          </div>
        `;
      }

      if (badge) {
        badge.style.display = 'inline-block';
        badge.style.background = 'rgba(16,185,129,0.15)';
        badge.style.color = '#10b981';
        badge.textContent = `✅ ${Math.round(res.compressedSize / 1024)} KB (-${res.savedPercent}%)`;
      }
      this.showToast(`✅ ${I18N.currentLang === 'si' ? 'ඡායාරූපය සාර්ථකව අමුණන ලදී' : 'Photo attached'} (${Math.round(res.compressedSize / 1024)} KB)`, 'success');
    } catch (err) {
      console.error(err);
      if (container) {
        const icon = key === 'customerPhoto' ? '👤' : key === 'devicePhoto' ? '📱' : '🪪';
        container.innerHTML = `<div style="font-size:2rem; margin-bottom:4px;">${icon}</div>`;
      }
      if (badge) {
        badge.style.display = 'none';
      }
      this.showToast(I18N.currentLang === 'si' ? 'ඡායාරූපය කියවීමට නොහැකි විය. කරුණාකර නැවත උත්සාහ කරන්න.' : 'Failed to process image. Please try again.', 'error');
    } finally {
      this.pendingPhotoUploads[key] = false;
      this.updateDevCreditSubmitButtons();
    }
  },

  removeDevCreditPhoto(key, containerId, badgeId) {
    if (this.tempDevCreditPhotos) {
      this.tempDevCreditPhotos[key] = '';
      if (this._scheduleDevCreditDraftSave) this._scheduleDevCreditDraftSave();
    }
    if (this.pendingPhotoUploads) {
      this.pendingPhotoUploads[key] = false;
    }
    const container = document.getElementById(containerId + 'Container');
    if (container) {
      const icon = key === 'customerPhoto' ? '👤' : key === 'devicePhoto' ? '📱' : '🪪';
      container.innerHTML = `<div style="font-size:2rem; margin-bottom:4px;">${icon}</div>`;
    }
    const badge = document.getElementById(badgeId);
    if (badge) {
      badge.style.display = 'none';
      badge.textContent = '';
    }
    this.updateDevCreditSubmitButtons();
  },

  triggerQuickCustomerPhotoUpload(creditId, photoKey = 'customerPhoto') {
    const credit = DB.getDeviceCredits().find(c => c.id === creditId);
    if (!credit) return;

    let fileInput = document.getElementById('quickCustPhotoFileInput');
    if (!fileInput) {
      fileInput = document.createElement('input');
      fileInput.id = 'quickCustPhotoFileInput';
      fileInput.type = 'file';
      fileInput.accept = 'image/*';
      fileInput.style.display = 'none';
      document.body.appendChild(fileInput);
    }

    if (photoKey === 'customerPhoto') {
      fileInput.setAttribute('capture', 'user');
    } else {
      fileInput.setAttribute('capture', 'environment');
    }

    fileInput.onchange = async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;

      const isSi = I18N.currentLang === 'si';
      const label = photoKey === 'customerPhoto' ? (isSi ? 'පාරිභෝගික ඡායාරූපය' : 'Customer Face Photo') :
                    photoKey === 'devicePhoto' ? (isSi ? 'දුරකථන ඡායාරූපය' : 'Phone Photo') :
                    photoKey === 'nicFrontPhoto' ? (isSi ? 'හැඳුනුම්පත් ඉදිරිපස' : 'NIC Front') : (isSi ? 'හැඳුනුම්පත් පිටුපස' : 'NIC Back');

      this.showToast('📷 ' + (isSi ? `${label} සකසමින් පවතී...` : `Compressing ${label}...`), 'info');

      try {
        const res = await this.compressImageFile(file, 600, 600, 0.55);
        if (!res || !res.dataUrl) throw new Error('Compression failed');

        await DB.updateDeviceCreditPhoto(creditId, photoKey, res.dataUrl);

        this.showToast(`✅ ${label} ` + (isSi ? 'සාර්ථකව Live යාවත්කාලීන විය!' : 'successfully updated live!'), 'success');
        if (this.currentPage === 'device-credits') this.renderDeviceCreditsPage();
        if (this.currentPage === 'dashboard') this.renderDashboard();

        // If details modal is open, refresh it with the new photo
        const detailsModal = document.getElementById('appModal');
        if (detailsModal && detailsModal.classList.contains('active')) {
          this.showDeviceCreditDetailsModal(creditId);
        }
      } catch (err) {
        console.error('Quick photo upload error:', err);
        this.showToast('❌ ' + (isSi ? 'ඡායාරූපය සුරැකීමට නොහැකි විය' : 'Failed to save photo'), 'error');
      } finally {
        fileInput.value = '';
      }
    };

    fileInput.click();
  },

  
  // ---- Live IMEI Duplicate Checker ----
  checkDuplicateImei(editCreditId = null) {
    const imeiInp = document.getElementById('devImei1');
    const warningEl = document.getElementById('devImeiWarning');
    if (!imeiInp || !warningEl) return false;

    const val = imeiInp.value.trim().toLowerCase();
    if (!val || val.length < 5) {
      warningEl.style.display = 'none';
      imeiInp.style.borderColor = '';
      imeiInp.style.boxShadow = '';
      return false;
    }

    const allCredits = DB.getDeviceCredits();
    const existing = allCredits.find(c => 
      c.id !== editCreditId && 
      c.imeiNumber && 
      c.imeiNumber.trim().toLowerCase() === val
    );

    if (existing) {
      const isSettled = existing.status === 'settled';
      const statusText = isSettled 
        ? (I18N.currentLang === 'si' ? 'පියවා අවසන් (Settled)' : 'Settled') 
        : (I18N.currentLang === 'si' ? `හිඟ මුදල: ${DB.formatCurrency(existing.balanceDue)}` : `Balance: ${DB.formatCurrency(existing.balanceDue)}`);
      
      warningEl.style.display = 'block';
      warningEl.innerHTML = `❌ <strong>IMEI Already Registered!</strong> (දැනටමත් ලියාපදිංචි කර ඇත):<br>
        👤 <strong>${existing.customerName}</strong> | 📞 ${existing.primaryPhone} | 📱 ${existing.phoneModel} [${statusText}]`;
      imeiInp.style.borderColor = 'var(--accent-red)';
      imeiInp.style.boxShadow = '0 0 0 3px var(--accent-red-glow)';
      return true;
    } else {
      warningEl.style.display = 'none';
      imeiInp.style.borderColor = 'var(--accent-green)';
      imeiInp.style.boxShadow = '0 0 0 3px var(--accent-green-glow)';
      return false;
    }
  },

  async saveDeviceCreditAgreement(editCreditId = null, openSignImmediately = false) {
    if (this.pendingPhotoUploads && Object.values(this.pendingPhotoUploads).some(Boolean)) {
      this.showToast(I18N.currentLang === 'si' ? '⏳ කරුණාකර ඡායාරූප සකසා නිමවන තෙක් මඳක් රැඳී සිටින්න...' : '⏳ Please wait for photos to finish compressing...', 'warning');
      return;
    }

    const custName = document.getElementById('devCustName')?.value.trim();
    const nicNumber = document.getElementById('devCustNic')?.value.trim();
    const phone1 = document.getElementById('devCustPhone1')?.value.trim();
    const phone2 = document.getElementById('devCustPhone2')?.value.trim();
    const address = document.getElementById('devCustAddress')?.value.trim();
    const model = document.getElementById('devModel')?.value.trim();
    const imei1 = document.getElementById('devImei1')?.value.trim();
    const totalPrice = parseFloat(document.getElementById('devTotalPrice')?.value) || 0;
    const downPayment = parseFloat(document.getElementById('devDownPayment')?.value) || 0;
    const agreementDate = document.getElementById('devAgreementDate')?.value;
    const creditPeriodDays = parseInt(document.getElementById('devPeriodSelect')?.value, 10) || 14;
    const dueDate = document.getElementById('devDueDate')?.value;
    const notes = document.getElementById('devNotes')?.value.trim();

    if (!custName) {
      this.showToast(I18N.currentLang === 'si' ? 'කරුණාකර පාරිභෝගිකයාගේ නම ඇතුළත් කරන්න' : 'Please enter Customer Name', 'error');
      return;
    }
    if (!phone1) {
      this.showToast(I18N.currentLang === 'si' ? 'කරුණාකර ප්‍රධාන දුරකථන අංකය ඇතුළත් කරන්න' : 'Please enter Primary Phone Number', 'error');
      return;
    }
    if (!nicNumber) {
      this.showToast(I18N.currentLang === 'si' ? 'කරුණාකර NIC අංකය ඇතුළත් කරන්න' : 'Please enter NIC Number', 'error');
      return;
    }
    if (!model) {
      this.showToast(I18N.currentLang === 'si' ? 'කරුණාකර දුරකථන මාදිලිය ඇතුළත් කරන්න' : 'Please enter Phone Model', 'error');
      return;
    }
    if (!imei1) {
      this.showToast(I18N.currentLang === 'si' ? 'කරුණාකර IMEI අංකය ඇතුළත් කරන්න' : 'Please enter IMEI Number', 'error');
      return;
    }

    // Check duplicate IMEI
    if (this.checkDuplicateImei(editCreditId)) {
      this.showToast(I18N.currentLang === 'si' ? '❌ මෙම IMEI අංකය දැනටමත් පද්ධතියේ පවතී!' : '❌ Cannot Save: This IMEI already exists in database!', 'error');
      alert(I18N.currentLang === 'si' 
        ? '❌ මෙම IMEI අංකය දැනටමත් වෙනත් පාරිභෝගික ගිවිසුමක ලියාපදිංචි කර ඇත! එකම IMEI අංකය නැවත ඇතුළත් කළ නොහැක.' 
        : '❌ Cannot Save: This IMEI number is already registered under another agreement in the database!');
      return;
    }
    if (totalPrice <= 0) {
      this.showToast(I18N.currentLang === 'si' ? 'කරුණාකර නිවැරදි විකුණුම් මිල ඇතුළත් කරන්න' : 'Please enter valid Selling Price', 'error');
      return;
    }
    if (!dueDate) {
      this.showToast(I18N.currentLang === 'si' ? 'කරුණාකර ගෙවිය යුතු අවසන් දිනය තෝරන්න' : 'Please enter Due Date', 'error');
      return;
    }

    const selectedShopId = document.getElementById('devShopId')?.value || DB.getActiveShopId() || (DB.getShops(false)[0]?.id || 'main');
    const allShops = DB.getShops(true);
    const targetShop = allShops.find(s => s.id === selectedShopId);
    const selectedShopName = targetShop ? targetShop.name : 'Main Shop';

    const modalSig = this.getModalSignatureDataUrl();
    const payload = {
      shopId: selectedShopId,
      shopName: selectedShopName,
      customerName: custName,
      nicNumber,
      primaryPhone: phone1,
      secondaryPhone: phone2,
      address,
      phoneModel: model,
      imeiNumber: imei1,
      totalPrice,
      downPayment,
      agreementDate,
      creditPeriodDays,
      dueDate,
      notes,
      customerPhoto: this.tempDevCreditPhotos.customerPhoto || '',
      devicePhoto: this.tempDevCreditPhotos.devicePhoto || '',
      nicFrontPhoto: this.tempDevCreditPhotos.nicFrontPhoto || '',
      nicBackPhoto: this.tempDevCreditPhotos.nicBackPhoto || '',
      signature: modalSig || '',
      signedAt: modalSig ? new Date().toISOString() : '',
      agreementLanguage: 'si'
    };

    const invItemId = document.getElementById('devCreditInventoryItemId')?.value || '';
    const attachedCount = [payload.customerPhoto, payload.devicePhoto, payload.nicFrontPhoto, payload.nicBackPhoto].filter(Boolean).length;
    const isSi = I18N.currentLang === 'si';

    const finishSubmitUI = (savedRecord) => {
      if (!savedRecord) return;
      const row = document.getElementById(`devCreditRow_${savedRecord.id}`) || document.getElementById(`devCreditCard_${savedRecord.id}`);
      if (row) {
        row.scrollIntoView({ behavior: 'smooth', block: 'center' });
        row.style.outline = '3px solid var(--accent-green)';
        row.style.boxShadow = '0 0 25px rgba(16, 185, 129, 0.45)';
        row.style.transition = 'all 0.4s ease';
        setTimeout(() => {
          row.style.outline = '';
          row.style.boxShadow = '';
        }, 3500);
      }
    };

    let savedRecord = null;
    await this.runModalActionWithFeedback({
      modalTitle: isSi ? '☁️ දුරකථන ණය ගිවිසුම සුරැකෙමින් පවතී' : '☁️ Submitting Device Credit Agreement',
      loadingIcon: '☁️',
      loadingTitle: isSi ? 'Cloud වෙත Live Upload වෙමින් පවතී...' : 'Live Uploading to Cloud...',
      loadingSubtitle: isSi
        ? `<strong>${custName}</strong> ගේ ගිවිසුම, ඡායාරූප (${attachedCount}), NIC සහ IMEI දත්ත සියලු උපාංග වෙත සජීවීව සුරැකෙමින් පවතී...`
        : `Saving agreement, photos (${attachedCount}), NIC & IMEI for <strong>${custName}</strong> across all devices...`,
      loadingStep: isSi ? '💾 දත්ත ගබඩා කර Cloud වෙත සමමුහුර්ත කෙරේ...' : '💾 Storing data and syncing with Firestore Cloud...',
      executeFn: async () => {
        if (editCreditId) {
          savedRecord = DB.updateDeviceCredit(editCreditId, payload);
        } else {
          savedRecord = DB.addDeviceCredit(payload);
          if (savedRecord) this.clearDevCreditDraft(); // v72: saved -> the draft is no longer needed
        }

        // Update linked inventory item status to 'device_credit'
        if (invItemId) {
          DB.updateInventoryItemStatus(invItemId, 'device_credit', {
            deviceCreditId: savedRecord ? savedRecord.id : null,
            soldDate: agreementDate
          });
        } else if (imei1) {
          const matchInv = DB.findInventoryItemByImei(imei1);
          if (matchInv && (matchInv.status === 'in_stock' || !matchInv.status)) {
            DB.updateInventoryItemStatus(matchInv.id, 'device_credit', {
              deviceCreditId: savedRecord ? savedRecord.id : null,
              soldDate: agreementDate
            });
          }
        }

        // Clear temp photo cache
        this.tempDevCreditPhotos = {};

        // Reset filters & render list behind modal
        this.devCreditActiveFilter = 'all';
        const tabs = document.querySelectorAll('#devCreditFilterTabs .tab-pill');
        tabs.forEach(btn => {
          if (btn.getAttribute('data-filter') === 'all') btn.classList.add('active');
          else btn.classList.remove('active');
        });
        this.navigateTo('device-credits');
        this.renderDeviceCreditsPage();
        this.updateTopBarBadges();

        // Sync to Cloud with 3.5s safety timeout so slow connections never hang
        if (savedRecord) {
          await Promise.race([
            DB.syncDeviceCreditToCloud(savedRecord.id, savedRecord).catch(syncErr => {
              console.warn('Cloud sync error on agreement save:', syncErr);
            }),
            new Promise(resolve => setTimeout(resolve, 3500))
          ]);
        }
        return savedRecord;
      },
      renderSuccessHtml: (rec) => {
        this._lastSavedDevCredit = rec;
        return `
          <div style="text-align:center; padding:26px 16px;">
            <div style="font-size:3.5rem; margin-bottom:10px; animation: scalePop 0.4s ease-out;">🎉</div>
            <h3 style="font-size:1.3rem; font-weight:800; color:var(--accent-green); margin-bottom:8px;">
              ${isSi ? 'ගිවිසුම සාර්ථකව Live Submit විය!' : 'Agreement Submitted Successfully!'}
            </h3>
            <p style="font-size:0.88rem; color:var(--text-secondary); max-width:420px; margin:0 auto 18px auto; line-height:1.5;">
              ${isSi
                ? `<strong>${custName}</strong> ගේ දුරකථන ණය ගිවිසුම සහ ලේඛන සියලු උපාංග වල සජීවීව සුරක්ෂිත විය.`
                : `Device credit agreement & documents for <strong>${custName}</strong> are verified live on Cloud.`}
            </p>
            <div style="background:rgba(255,255,255,0.04); border:1px solid rgba(255,255,255,0.1); border-radius:var(--radius-sm); padding:12px 16px; max-width:380px; margin:0 auto 22px auto; text-align:left; font-size:0.85rem;">
              <div style="display:flex; justify-content:space-between; margin-bottom:4px;">
                <span style="color:var(--text-muted);">${isSi ? 'පාරිභෝගිකයා:' : 'Customer:'}</span>
                <strong>${custName}</strong>
              </div>
              <div style="display:flex; justify-content:space-between; margin-bottom:4px;">
                <span style="color:var(--text-muted);">${isSi ? 'දුරකථනය:' : 'Phone & Model:'}</span>
                <span>${model}</span>
              </div>
              <div style="display:flex; justify-content:space-between; margin-bottom:4px;">
                <span style="color:var(--text-muted);">IMEI:</span>
                <span style="font-family:monospace; color:var(--accent-gold);">${imei1 || 'N/A'}</span>
              </div>
              <div style="display:flex; justify-content:space-between; margin-bottom:4px;">
                <span style="color:var(--text-muted);">${isSi ? 'ඡායාරූප:' : 'Documents:'}</span>
                <span style="color:var(--accent-green); font-weight:700;">📷 ${attachedCount}/4 Attached</span>
              </div>
              <div style="display:flex; justify-content:space-between; padding-top:6px; border-top:1px dashed rgba(255,255,255,0.15); margin-top:6px;">
                <span style="color:var(--text-muted);">${isSi ? 'හිඟ ශේෂය:' : 'Balance Due:'}</span>
                <strong style="color:${(rec?.balanceDue || 0) > 0 ? 'var(--accent-red)' : 'var(--accent-green)'}; font-size:1rem;">${DB.formatCurrency(rec?.balanceDue || 0)}</strong>
              </div>
            </div>
            <div style="display:flex; justify-content:center; gap:10px; flex-wrap:wrap;">
              ${(openSignImmediately && rec) ? `
                <button type="button" class="btn btn-warning" onclick="App.closeModal(); App.openCreditAgreementModal('${rec.id}', 'si');" style="font-weight:700; padding:10px 20px; font-size:0.95rem;">
                  ✍️ ${isSi ? 'දැන් අත්සන් කරන්න (Sign Now)' : 'Open Agreement to Sign'}
                </button>
              ` : ''}
              <button type="button" class="btn btn-primary" onclick="App.closeModal(); App.renderDeviceCreditsPage(); if(App._lastSavedDevCredit){ const r=App._lastSavedDevCredit; setTimeout(()=>{ const row=document.getElementById('devCreditRow_'+r.id)||document.getElementById('devCreditCard_'+r.id); if(row){ row.scrollIntoView({behavior:'smooth',block:'center'}); row.style.outline='3px solid var(--accent-green)'; setTimeout(()=>row.style.outline='',3000);} },120); }" style="font-weight:800; padding:10px 26px; font-size:0.95rem;">
                🚀 ${isSi ? 'සම්පූර්ණයි (Done)' : 'Complete & Done'}
              </button>
            </div>
          </div>
        `;
      }
    });

    if (openSignImmediately && savedRecord) {
      setTimeout(() => {
        if (document.getElementById('modalOverlay')?.classList.contains('active')) {
          this.closeModal();
          this.openCreditAgreementModal(savedRecord.id, 'si');
        }
      }, 650);
    } else if (savedRecord) {
      finishSubmitUI(savedRecord);
    }
  },

  promptFullSettleDeviceCredit(creditId) {
    const credit = DB.getDeviceCredits().find(c => c.id === creditId);
    if (!credit) return;

    const remaining = credit.balanceDue;
    const isSi = I18N.currentLang === 'si';
    const bodyHtml = `
      <form id="fullSettleDevCreditForm" style="display:flex; flex-direction:column; gap:14px;">
        <div style="background:var(--bg-glass-card); padding:16px; border-radius:var(--radius-sm); border:1px solid rgba(16,185,129,0.3); text-align:center;">
          <div style="font-size:2.4rem; margin-bottom:8px;">🤝</div>
          <div style="font-weight:800; font-size:1.15rem; color:var(--text-primary);">${credit.customerName}</div>
          <div style="font-size:0.85rem; color:var(--text-secondary); margin-top:2px;">
            📱 ${credit.phoneModel} ${credit.imeiNumber ? `(IMEI: ${credit.imeiNumber})` : ''}
          </div>
          <div style="margin-top:14px; padding:12px; background:rgba(16,185,129,0.1); border-radius:8px; border:1px dashed rgba(16,185,129,0.4);">
            <div style="font-size:0.85rem; color:var(--text-muted); font-weight:700;">${isSi ? 'පියවීමට ඇති සම්පූර්ණ ශේෂය (Full Balance Due):' : 'Full Remaining Balance Due:'}</div>
            <div style="font-size:1.8rem; font-weight:900; color:var(--accent-green); margin-top:4px;">${DB.formatCurrency(remaining)}</div>
          </div>
        </div>

        <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px;">
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">${isSi ? 'දිනය' : 'Date'}</label>
            <input type="date" class="form-input" id="fullSettleDate" value="${DB.getTodayDate()}">
          </div>
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">${isSi ? 'කැෂියර් / කාර්ය මණ්ඩලය' : 'Cashier'}</label>
            <input type="text" class="form-input" id="fullSettleCashier" placeholder="Staff Name" value="${(this.currentCashier && this.currentCashier.name) || ''}">
          </div>
        </div>

        <div class="form-group" style="margin-bottom:0;">
          <label class="form-label">${isSi ? 'මුදල් ලැබුණු ආකාරය' : 'Payment Destination'}</label>
          <select class="form-input" id="fullSettleDest">
            <option value="cash" selected>💵 ${isSi ? 'සාප්පුවේ මුදල් ලාච්චුවට (Cash in Drawer)' : 'Cash in Drawer'}</option>
            <option value="none">📝 ${isSi ? 'දැනටමත් වෙනම ගෙවා ඇත (No Drawer Adjustment)' : 'No Drawer Adjustment'}</option>
          </select>
        </div>

        <div class="form-group" style="margin-bottom:0;">
          <label class="form-label">${isSi ? 'සටහන (Optional)' : 'Note'}</label>
          <input type="text" class="form-input" id="fullSettleNote" value="${isSi ? 'සම්පූර්ණ පියවීම (Full Settlement)' : 'Full Settlement'}">
        </div>

        <div style="display:flex; gap:10px; margin-top:16px; padding-top:12px; border-top:1px solid rgba(255,255,255,0.12);">
          <button type="button" class="btn btn-ghost" onclick="App.closeModal()" style="flex:1; padding:12px; font-weight:700;">
            ${isSi ? 'අවලංගු කරන්න' : 'Cancel'}
          </button>
          <button type="button" class="btn btn-success" id="btnConfirmFullSettle" onclick="App.confirmFullSettleDeviceCredit('${creditId}')" style="flex:2; padding:12px; font-weight:800; font-size:1.02rem; background:linear-gradient(135deg, #10b981 0%, #059669 100%); color:#fff; border:none; border-radius:var(--radius-sm); box-shadow:0 4px 15px rgba(16,185,129,0.4); display:flex; align-items:center; justify-content:center; gap:8px; cursor:pointer;">
            <span>✅</span> <span>${isSi ? 'සම්පූර්ණ පියවීම තහවුරු කරන්න' : 'Confirm Full Settlement'}</span>
          </button>
        </div>
      </form>
    `;

    this.showModal(
      isSi ? '✅ ණය ගිවිසුම සම්පූර්ණයෙන් පියවීම (Full Settlement)' : '✅ Full Settlement Confirmation',
      bodyHtml,
      [
        { text: isSi ? 'අවලංගු කරන්න' : 'Cancel', class: 'btn-ghost', onClick: () => this.closeModal() },
        { text: isSi ? '✅ පියවීම තහවුරු කරන්න' : '✅ Confirm Settle', class: 'btn-success', onClick: () => this.confirmFullSettleDeviceCredit(creditId) }
      ]
    );
  },

  async confirmFullSettleDeviceCredit(creditId) {
    const isSi = I18N.currentLang === 'si';
    const date = document.getElementById('fullSettleDate')?.value || DB.getTodayDate();
    const cashier = document.getElementById('fullSettleCashier')?.value.trim() || '';
    const destType = document.getElementById('fullSettleDest')?.value || 'cash';
    const note = document.getElementById('fullSettleNote')?.value.trim() || 'Full Settlement';
    const existing = DB.getDeviceCredits().find(c => c.id === creditId);
    const settledAmt = existing ? existing.balanceDue : 0;

    await this.runModalActionWithFeedback({
      modalTitle: isSi ? '✅ ණය ගිවිසුම සම්පූර්ණයෙන් පියවීම' : '✅ Full Settlement Confirmation',
      loadingIcon: '☁️',
      loadingTitle: isSi ? 'සම්පූර්ණ පියවීම Cloud වෙත ස්ථිරව සටහන් වේ...' : 'Permanently Recording Full Settlement to Cloud...',
      loadingSubtitle: isSi
        ? `<strong>${existing?.customerName || 'Customer'}</strong> ගේ ඉතිරි ශේෂය (${DB.formatCurrency(settledAmt)}) පියවා ගිවිසුම සම්පූර්ණ කෙරේ...`
        : `Locking agreement as 100% completed for <strong>${existing?.customerName || 'Customer'}</strong>...`,
      loadingStep: isSi ? '💾 දත්ත ගබඩාව හා Cloud සමමුහුර්ත කෙරේ...' : '💾 Updating database & syncing Cloud...',
      executeFn: async () => {
        const updated = DB.settleDeviceCredit(creditId, {
          date,
          cashier,
          destination: { type: destType },
          note,
          skipCloudSync: true
        });

        try {
          await Promise.race([
            Promise.all([
              DB.syncDeviceCreditToCloud(creditId, updated),
              DB._syncSettledDeviceCreditsToCloud ? DB._syncSettledDeviceCreditsToCloud() : Promise.resolve(true)
            ]),
            new Promise(resolve => setTimeout(resolve, 3500))
          ]);
        } catch (e) {
          console.warn('Sync error on settle:', e);
        }

        this.updateTopBarBadges();
        this.renderDeviceCreditsPage();
        if (this.currentPage === 'dashboard') this.renderDashboard();
        this.updateDashboardShiftStatusBanner();
        return updated;
      },
      renderSuccessHtml: (updated) => `
        <div style="text-align:center; padding:28px 16px;">
          <div style="font-size:3.5rem; margin-bottom:12px; animation: scalePop 0.4s ease-out;">🎉</div>
          <h3 style="font-size:1.3rem; font-weight:800; color:var(--accent-green); margin-bottom:8px;">
            ${isSi ? 'ණය ගිවිසුම සම්පූර්ණයෙන් පියවා අවසන්!' : 'Agreement 100% Fully Settled!'}
          </h3>
          <p style="font-size:0.88rem; color:var(--text-secondary); margin-bottom:18px;">
            ${isSi ? 'දත්ත ගබඩාවේ සහ Cloud හි ස්ථිරවම Settled ලෙස සටහන් විය. නැවත කිසිදා Active නොවේ.' : 'Permanently locked as settled in Database & Cloud.'}
          </p>
          <div style="background:rgba(255,255,255,0.04); border:1px solid rgba(255,255,255,0.1); border-radius:var(--radius-sm); padding:14px 18px; max-width:340px; margin:0 auto 22px auto; text-align:left; font-size:0.86rem;">
            <div style="display:flex; justify-content:space-between; margin-bottom:6px;">
              <span style="color:var(--text-muted);">${isSi ? 'පාරිභෝගිකයා:' : 'Customer:'}</span>
              <strong>${updated?.customerName || existing?.customerName || ''}</strong>
            </div>
            <div style="display:flex; justify-content:space-between; margin-bottom:6px;">
              <span style="color:var(--text-muted);">${isSi ? 'පියවූ මුදල:' : 'Settled Amount:'}</span>
              <strong style="color:var(--accent-green);">${DB.formatCurrency(settledAmt)}</strong>
            </div>
            <div style="display:flex; justify-content:space-between; padding-top:6px; border-top:1px dashed rgba(255,255,255,0.15);">
              <span style="color:var(--text-muted);">${isSi ? 'ඉතිරි ශේෂය:' : 'Balance Due:'}</span>
              <strong style="color:var(--accent-green);">${DB.formatCurrency(0)} ✅</strong>
            </div>
          </div>
          <div style="display:flex; justify-content:center; gap:10px; flex-wrap:wrap;">
            <button type="button" class="btn btn-success" onclick="App.sendDevicePaymentReceipt('${creditId}')" style="background:#16a34a; font-weight:800; padding:10px 22px; font-size:0.95rem; border:none; box-shadow:0 4px 14px rgba(22,163,74,0.4); display:flex; align-items:center; gap:8px; cursor:pointer;">
              <span>📲</span> <span>${isSi ? 'WhatsApp රිසිට්පත යවන්න' : 'Send WhatsApp Receipt'}</span>
            </button>
            <button type="button" class="btn btn-primary" onclick="App.closeModal(); App.renderDeviceCreditsPage();" style="font-weight:800; padding:10px 24px; font-size:0.95rem;">
              🚀 ${isSi ? 'සම්පූර්ණයි (Done)' : 'Done'}
            </button>
          </div>
        </div>
      `
    });
  },

  showAddDevicePaymentModal(creditId) {
    const credit = DB.getDeviceCredits().find(c => c.id === creditId);
    if (!credit) return;

    const remaining = credit.balanceDue;
    const bodyHtml = `
      <form id="devPaymentForm" style="display:flex; flex-direction:column; gap:14px;">
        <div style="background:var(--bg-glass-card); padding:14px; border-radius:var(--radius-sm); border:1px solid var(--border-glass);">
          <div style="font-weight:800; font-size:1.05rem; color:var(--text-primary);">${credit.customerName}</div>
          <div style="font-size:0.83rem; color:var(--text-secondary); margin-top:2px;">
            📱 ${credit.phoneModel} (IMEI: ${credit.imeiNumber})
          </div>
          <div style="display:flex; justify-content:space-between; align-items:baseline; margin-top:10px; padding-top:8px; border-top:1px dashed rgba(255,255,255,0.15);">
            <span style="font-size:0.85rem; color:var(--text-muted); font-weight:700;">Remaining Balance:</span>
            <span style="font-size:1.3rem; font-weight:900; color:var(--accent-red);">${DB.formatCurrency(remaining)}</span>
          </div>
        </div>

        <div class="form-group" style="margin-bottom:0;">
          <label class="form-label">Payment Amount (Rs.) *</label>
          <input type="number" step="0.01" min="1" max="${remaining}" class="form-input" id="devPayAmount" required value="${remaining}" style="font-size:1.25rem; font-weight:800; color:var(--accent-green);">
        </div>

        <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px;">
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">Payment Date</label>
            <input type="date" class="form-input" id="devPayDate" value="${DB.getTodayDate()}">
          </div>
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">Cashier / Staff</label>
            <input type="text" class="form-input" id="devPayCashier" placeholder="Staff Name">
          </div>
        </div>

        <div class="form-group" style="margin-bottom:0;">
          <label class="form-label">${I18N.currentLang === 'si' ? 'මුදල් යන තැන (Money Goes To)' : 'Money Goes To'}</label>
          <select class="form-input" id="devPayDest">
            <option value="cash" selected>💵 ${I18N.currentLang === 'si' ? 'සාප්පුවේ මුදල් ලාච්චුවට (Cash in Drawer)' : 'Cash in Drawer'}</option>
            <option value="none">📝 ${I18N.currentLang === 'si' ? 'ලාච්චුවට නොවේ / වෙනම (No Drawer Adjustment)' : 'No Drawer Adjustment'}</option>
          </select>
        </div>

        <div class="form-group" style="margin-bottom:0;">
          <label class="form-label">Payment Note / Receipt (Optional)</label>
          <input type="text" class="form-input" id="devPayNote" placeholder="e.g. 1st Installment / Cash in shop">
        </div>

        <!-- Direct In-Form Action Buttons (Always Visible) -->
        <div style="display:flex; gap:10px; margin-top:16px; padding-top:12px; border-top:1px solid rgba(255,255,255,0.12);">
          <button type="button" class="btn btn-ghost" onclick="App.closeModal()" style="flex:1; padding:12px; font-weight:700;">
            ${I18N.currentLang === 'si' ? 'අවලංගු කරන්න' : 'Cancel'}
          </button>
          <button type="button" class="btn btn-success" id="btnSubmitDevPaymentForm" onclick="App.saveDevicePayment('${creditId}')" style="flex:2; padding:12px; font-weight:800; font-size:1.02rem; background:linear-gradient(135deg, #10b981 0%, #059669 100%); color:#fff; border:none; border-radius:var(--radius-sm); box-shadow:0 4px 15px rgba(16,185,129,0.4); display:flex; align-items:center; justify-content:center; gap:8px; cursor:pointer;">
            <span>💾</span> <span>${I18N.currentLang === 'si' ? 'ගෙවීම සම්පූර්ණ කරන්න (Complete Payment)' : 'Complete & Save Payment'}</span>
          </button>
        </div>
      </form>
    `;

    this.showModal(
      I18N.currentLang === 'si' ? '💵 ණය මුදල් ගෙවීමක් සටහන් කිරීම' : '💵 Record Device Credit Payment',
      bodyHtml,
      [
        { text: I18N.currentLang === 'si' ? 'අවලංගු කරන්න' : 'Cancel', class: 'btn-ghost', onClick: () => this.closeModal() },
        { text: I18N.t('btn_save_payment') || '💾 Record Payment', id: 'btnSubmitDevPayment', class: 'btn-success', onClick: () => this.saveDevicePayment(creditId) }
      ]
    );
  },

  async saveDevicePayment(creditId) {
    const amt = parseFloat(document.getElementById('devPayAmount')?.value) || 0;
    const date = document.getElementById('devPayDate')?.value || DB.getTodayDate();
    const cashier = document.getElementById('devPayCashier')?.value.trim();
    const note = document.getElementById('devPayNote')?.value.trim();
    const destination = document.getElementById('devPayDest')?.value || 'cash';

    if (amt <= 0) {
      this.showToast(I18N.currentLang === 'si' ? 'කරුණාකර නිවැරදි ගෙවීම් මුදලක් ඇතුළත් කරන්න' : 'Please enter a valid payment amount', 'error');
      return;
    }
    // v77: a payment cannot be more than what is still owed on the phone
    {
      const dc = (DB.getDeviceCredits() || []).find(c => c.id === creditId);
      const due = dc ? Math.max(0, parseFloat(dc.balanceDue) || 0) : 0;
      if (dc && amt > due + 0.01) {
        this.showToast(I18N.currentLang === 'si'
          ? `ඉතිරි ණය ${DB.formatCurrency(due)} යි. ඊට වඩා වැඩි මුදලක් ගෙවන්න බෑ.`
          : `Only ${DB.formatCurrency(due)} is still owed. The payment cannot be more than that.`, 'error');
        return;
      }
    }

    const modalFooter = document.querySelector('.modal-actions');
    if (modalFooter) modalFooter.style.display = 'none';

    const modalBody = document.getElementById('modalBody') || document.querySelector('.modal-body');
    if (modalBody) {
      modalBody.innerHTML = `
        <div style="text-align:center; padding:30px 16px;">
          <div style="font-size:3rem; margin-bottom:12px; animation: bounce 1.2s infinite alternate;">☁️</div>
          <h3 style="font-size:1.2rem; font-weight:800; color:var(--text-primary); margin-bottom:6px;">
            ${I18N.currentLang === 'si' ? 'ගෙවීම් වාර්තාව Cloud වෙත සටහන් වෙමින් පවතී...' : 'Recording Payment to Cloud...'}
          </h3>
          <p style="font-size:0.85rem; color:var(--text-secondary); margin-bottom:16px;">
            ${I18N.currentLang === 'si' ? 'සියලු දුරකථන සහ පරිගණක වල සජීවීව යාවත්කාලීන වේ...' : 'Syncing live across all phones and PCs...'}
          </p>
          <div style="width:100%; max-width:280px; height:6px; background:rgba(255,255,255,0.1); border-radius:3px; overflow:hidden; margin:0 auto;">
            <div style="width:100%; height:100%; background:linear-gradient(90deg, #10b981, #6366f1); animation: shimmer 1.5s infinite linear;"></div>
          </div>
        </div>
      `;
    }

    const delayPromise = new Promise(resolve => setTimeout(resolve, 600));
    const updated = DB.addDevicePayment(creditId, { amount: amt, date, cashier, note, destination });

    try {
      await Promise.all([
        Promise.race([
          Promise.all([
            DB.syncDeviceCreditToCloud(creditId, updated),
            (updated && updated.status === 'settled' && DB._syncSettledDeviceCreditsToCloud)
              ? DB._syncSettledDeviceCreditsToCloud()
              : Promise.resolve(true)
          ]),
          new Promise(resolve => setTimeout(resolve, 3500))
        ]),
        delayPromise
      ]);
    } catch (e) {
      console.warn('Failed to sync payment immediately to cloud:', e);
      await delayPromise;
    }

    this.updateTopBarBadges();
    if (this.currentPage === 'device-credits') {
      this.renderDeviceCreditsPage();
    }
    if (this.currentPage === 'dashboard') {
      this.renderDashboard();
    }

    if (modalBody) {
      const isSettled = updated.status === 'settled';
      modalBody.innerHTML = `
        <div style="text-align:center; padding:30px 16px;">
          <div style="font-size:3.5rem; margin-bottom:12px;">${isSettled ? '🎉' : '✅'}</div>
          <h3 style="font-size:1.3rem; font-weight:800; color:var(--accent-green); margin-bottom:8px;">
            ${isSettled 
              ? (I18N.currentLang === 'si' ? 'ණය මුදල සම්පූර්ණයෙන් පියවා අවසන්!' : 'Loan Fully Settled!') 
              : (I18N.currentLang === 'si' ? 'ගෙවීම සාර්ථකව Live සටහන් විය!' : 'Payment Live Recorded!')}
          </h3>
          <p style="font-size:0.88rem; color:var(--text-secondary); margin-bottom:20px;">
            ${I18N.currentLang === 'si' ? 'මෙම ගෙවීම සියලු උපාංග වල සජීවීව යාවත්කාලීන විය.' : 'This settlement has been verified on Cloud.'}
          </p>

          <div style="background:rgba(255,255,255,0.04); border:1px solid rgba(255,255,255,0.1); border-radius:var(--radius-sm); padding:14px 18px; max-width:340px; margin:0 auto 24px auto; text-align:left; font-size:0.88rem;">
            <div style="display:flex; justify-content:space-between; margin-bottom:6px;">
              <span style="color:var(--text-muted);">${I18N.currentLang === 'si' ? 'පාරිභෝගිකයා:' : 'Customer:'}</span>
              <strong>${updated.customerName}</strong>
            </div>
            <div style="display:flex; justify-content:space-between; margin-bottom:6px;">
              <span style="color:var(--text-muted);">${I18N.currentLang === 'si' ? 'දැන් ගෙවූ මුදල:' : 'Paid Now:'}</span>
              <strong style="color:var(--accent-green); font-size:1.05rem;">${DB.formatCurrency(amt)}</strong>
            </div>
            <div style="display:flex; justify-content:space-between; padding-top:6px; border-top:1px dashed rgba(255,255,255,0.15);">
              <span style="color:var(--text-muted);">${I18N.currentLang === 'si' ? 'ඉතිරි හිඟ මුදල:' : 'Remaining Balance:'}</span>
              <strong style="color:${updated.balanceDue > 0 ? 'var(--accent-red)' : 'var(--accent-green)'}; font-size:1.05rem;">${DB.formatCurrency(updated.balanceDue)}</strong>
            </div>
          </div>

          <div style="display:flex; justify-content:center; gap:10px; flex-wrap:wrap;">
            <button type="button" class="btn btn-success" onclick="App.sendDevicePaymentReceipt('${creditId}', '${updated.payments && updated.payments.length ? updated.payments[updated.payments.length-1].id : ''}')" style="background:#16a34a; font-weight:800; padding:10px 22px; font-size:0.95rem; border:none; box-shadow:0 4px 14px rgba(22,163,74,0.4); display:flex; align-items:center; gap:8px; cursor:pointer;">
              <span>📲</span> <span>${I18N.currentLang === 'si' ? 'WhatsApp රිසිට්පත යවන්න' : 'Send WhatsApp Receipt'}</span>
            </button>
            <button type="button" class="btn btn-primary" onclick="App.closeModal(); App.renderDeviceCreditsPage();" style="font-weight:800; padding:10px 24px; font-size:0.95rem;">
              🚀 ${I18N.currentLang === 'si' ? 'සම්පූර්ණයි (Done)' : 'Done'}
            </button>
          </div>
        </div>
      `;
    }
  },

  async manualSyncFromCloud() {
    if (!window.FS) {
      this.showToast('⚠️ Firebase Cloud is not connected', 'error');
      return;
    }
    this.showToast(I18N.currentLang === 'si' ? '☁️ Cloud වෙතින් සජීවී දත්ත ලබා ගනිමින්...' : '☁️ Syncing live data with Cloud...', 'info');
    this.updateCloudSyncingUI(true);
    try {
      // 1. Push any un-synced local shifts & device credits to cloud first
      await DB.syncAllLocalShiftsToCloud().catch(() => {});
      await DB.syncAllLocalDeviceCreditsToCloud().catch(() => {});

      // 2. Fetch shops
      const shopsSnap = await window.FS.collection('payment_tracker_shops').get();
      const shops = [];
      shopsSnap.forEach(d => {
        const val = d.data();
        if (val) shops.push(val);
      });
      if (shops.length > 0) {
        shops.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
        DB.saveShops(shops);
        this.refreshShopSelector();
      }

      // 3. Fetch updates collection (includes shifts, device credits, etc.)
      const updatesSnap = await window.FS.collection('payment_tracker_updates').get();
      DB.processUpdatesSnapshot(updatesSnap);

      this.updateCloudSyncingUI(false, true);
      this.showToast('✅ ' + (I18N.currentLang === 'si' ? 'සියලු දත්ත Cloud සමඟ සමමුහුර්ත විය!' : 'All data live-synced with Cloud!'), 'success');
      this.refreshPage(this.currentPage);
      this.updateDashboardShiftStatusBanner();
      this.updateTopBarBadges();
    } catch (e) {
      console.error('Manual sync from cloud error:', e);
      this.updateCloudSyncingUI(false, false, e.message);
      this.showToast('❌ Cloud Sync Error: ' + (e.message || 'Network error'), 'error');
    }
  },

  async manualSyncDeviceCredits() {
    return await this.manualSyncFromCloud();
    // Legacy:
    const btn = document.getElementById('devCreditSyncBtn');
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<span>⏳</span> <span>Syncing...</span>';
    }
    this.showToast('☁️ ' + (I18N.currentLang === 'si' ? 'දුරකථන ණය දත්ත Cloud වෙත සමමුහුර්ත වෙමින් පවතී...' : 'Syncing device agreements to Cloud...'), 'info');
    try {
      const res = await DB.syncAllLocalDeviceCreditsToCloud();
      if (res.count > 0) {
        this.showToast(I18N.currentLang === 'si' ? `✅ ගිවිසුම් ${res.count} ක් සාර්ථකව Cloud වෙත Live Upload විය!` : `✅ ${res.count} agreement(s) synced to cloud!`, 'success');
      } else {
        this.showToast(I18N.currentLang === 'si' ? '✅ සියලුම ගිවිසුම් දැනටමත් Cloud සමග යාවත්කාලීනයි!' : '✅ All agreements already up-to-date!', 'success');
      }
    } catch (e) {
      console.error(e);
      this.showToast(I18N.currentLang === 'si' ? '❌ දෝෂයක්: Cloud සමග සම්බන්ධ විය නොහැක' : '❌ Cloud sync error', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = '<span>☁️</span> <span>Sync Cloud</span>';
      }
      this.renderDeviceCreditsPage();
      this.updateTopBarBadges();
    }
  },


  // ================================================================
  // DIGITAL SIGNATURE & DOWN PAYMENT SHORTAGE CREDIT AGREEMENT
  // ================================================================
  initSignaturePad(canvasId) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;

    const isFull = canvas.classList.contains('fullscreen-pad');
    // Box height on screen; the bitmap follows the box automatically
    canvas.style.width = '100%';
    canvas.style.height = isFull ? 'min(60vh, 340px)' : '190px';
    canvas.style.display = 'block';

    const statusEl = () => document.getElementById('sigPadStatusFullscreen') || document.getElementById('sigPadStatus');
    this._hasDrawnSignature = false;
    this._signatureCanvas = canvas;
    this._signatureCtx = canvas.getContext('2d');
    this._signaturePad = this._attachSignaturePad(canvas, {
      lineWidth: isFull ? 3.2 : 2.8,
      onStart: () => {
        this._hasDrawnSignature = true;
        const el = statusEl();
        if (el) {
          el.textContent = '✍️ අත්සන් කරමින්... (Drawing...)';
          el.style.color = 'var(--accent-blue)';
        }
      },
      onEnd: () => {
        const el = statusEl();
        if (el) {
          el.textContent = '✓ අත්සන සටහන් විය (Signature Captured)';
          el.style.color = 'var(--accent-green)';
        }
      }
    });
  },

  // v71: draw a saved signature back into the active pad (keeps its aspect ratio)
  _loadSignatureIntoPad(url) {
    if (!url || !this._signaturePad) return;
    this._signaturePad.loadImage(url, () => { this._hasDrawnSignature = true; });
  },

  clearSignaturePad() {
    if (!this._signatureCanvas) return;
    if (this._signaturePad) {
      this._signaturePad.clear();
    } else if (this._signatureCtx) {
      this._signatureCtx.fillStyle = '#ffffff';
      this._signatureCtx.fillRect(0, 0, this._signatureCanvas.width, this._signatureCanvas.height);
    }
    this._hasDrawnSignature = false;
    const statusEl = document.getElementById('sigPadStatusFullscreen') || document.getElementById('sigPadStatus');
    if (statusEl) {
      statusEl.textContent = 'Waiting for signature...';
      statusEl.style.color = 'var(--text-muted)';
    }
  },

  openMobileFullscreenSignModal(creditId, lang = 'si') {
    const credit = DB.getDeviceCredits().find(c => c.id === creditId);
    if (!credit) return;

    const bodyHtml = `
      <div style="display:flex; flex-direction:column; gap:10px;">
        <div style="font-size:0.85rem; color:var(--text-secondary); line-height:1.4;">
          📱 <strong>${credit.customerName}</strong> (${credit.phoneModel})<br>
          <span style="color:var(--accent-gold); font-size:0.8rem;">ජංගම දුරකථනයෙන් පහසුවෙන් ඇඟිල්ලෙන් අත්සන් කිරීමට පහත සම්පූර්ණ කොටුව භාවිතා කරන්න (Sign in the box below):</span>
        </div>

        <div style="border:2px dashed #0284c7; border-radius:8px; background:#fff; overflow:hidden; touch-action:none;">
          <canvas id="creditSignatureCanvasFullscreen" class="fullscreen-pad" style="display:block; width:100%; height:260px; touch-action:none; cursor:crosshair;"></canvas>
        </div>

        <div style="display:flex; justify-content:space-between; align-items:center; font-size:0.75rem;">
          <span id="sigPadStatusFullscreen" style="color:var(--text-muted); font-weight:700;">👆 තිරය මත අත්සන් කරන්න</span>
          <button type="button" class="btn btn-xs btn-ghost" onclick="App.clearSignaturePad()" style="color:var(--accent-red); border:1px solid rgba(239,68,68,0.3); font-weight:700;">
            🧹 Clear
          </button>
        </div>
      </div>
    `;

    this.showSubModal(
      '📱 Mobile Fullscreen Signature Pad',
      bodyHtml,
      [
        { text: 'Close', class: 'btn-ghost', onClick: () => this.closeSubModal() },
        { text: '✅ Apply Signature', class: 'btn-primary', onClick: () => {
            if (!this._hasDrawnSignature) {
              this.showToast('කරුණාකර පළමුව අත්සන තබන්න', 'warning');
              return;
            }
            const sigData = this._signatureCanvas ? this._signatureCanvas.toDataURL('image/png') : '';
            if (sigData) {
              DB.saveCreditSignature(creditId, sigData, lang);
              this.showToast('✅ ඩිජිටල් අත්සන සුරැකිණි!', 'success');
              this.closeSubModal();
              this.openCreditAgreementModal(creditId, lang);
            }
          }
        }
      ]
    );

    setTimeout(() => {
      this.initSignaturePad('creditSignatureCanvasFullscreen');
      if (credit.signature) this._loadSignatureIntoPad(credit.signature);
    }, 150);
  },

  openCreditAgreementModal(creditId, lang = 'si') {
    const credit = DB.getDeviceCredits().find(c => c.id === creditId);
    if (!credit) {
      this.showToast('Credit agreement not found', 'error');
      return;
    }

    const shop = DB.getShop(credit.shopId);
    const shopName = shop ? shop.name : 'Methmi Mobile';

    const reqDown = parseFloat(credit.totalPrice) || 0;
    const paidDown = parseFloat(credit.downPayment) || 0;
    const balDue = parseFloat(credit.balanceDue) || 0;
    const days = credit.creditPeriodDays || 14;

    const isTa = lang === 'ta';
    const isEn = lang === 'en';

    let clausesHtml = '';
    if (isTa) {
      clausesHtml = `
        <div style="background:rgba(255,255,255,0.02); border:1px solid rgba(255,255,255,0.08); border-radius:8px; padding:12px; font-size:0.83rem; line-height:1.5; color:var(--text-secondary); max-height:220px; overflow-y:auto;">
          <div style="font-weight:800; color:var(--accent-gold); margin-bottom:8px; font-size:0.9rem;">⚖️ ஆரம்பக் கொடுப்பனவு நிலுவைக்கான சட்ட நிபந்தனைகள்:</div>
          <p style="margin-bottom:8px;"><strong>1. 14/15 நாட்களுக்குப் பின் ரூ. 1,200/- ஆரம்ப அபராதம்:</strong> ஆரம்பக் கொடுப்பனவில் குறைவாக உள்ள நிலுவைத் தொகையான <strong>${DB.formatCurrency(balDue)}</strong> ஐ ஒப்புக்கொண்டபடி ${days} நாட்களுக்குள் செலுத்தத் தவறினால், அந்தத் தொகையுடன் மேலதிகமாக <strong>ரூ. 1,200/- ஆரம்ப அபராதமாக (Late Penalty)</strong> உடனடியாகச் சேர்க்கப்படும்.</p>
          <p style="margin-bottom:8px;"><strong>2. தொடர்ந்து தாமதமாகும் ஒவ்வொரு மாதத்திற்கும் ரூ. 300/- அபராதம்:</strong> குறித்த திகதிக்குப் பின்னரும் நிலுவையையும் அபராதத்தையும் செலுத்தாது அடுத்த தவணை வரை தாமதப்படுத்தும் <strong>ஒவ்வொரு மேலதிக மாதத்திற்கும் ரூ. 300/- வீதம் தொடர்ச்சியாக அபராதம்</strong> கூட்டப்படும்.</p>
          <p style="margin-bottom:8px;"><strong>3. தொலைபேசி முடக்கப்படுதல் & திறக்க 15 நாட்கள்:</strong> நிலுவை செலுத்தாமையினால் தொலைபேசி முடக்கப்பட்டால் (Locked), அபராதத்துடன் அனைத்து நிலுவையும் செலுத்தப்பட்ட பின்னரும் தொலைபேசியை மீண்டும் திறந்து வழங்க (Unlock) <strong>குறைந்தது 15 நாட்கள்</strong> செல்லும் என்பதை ஒப்புக்கொள்கிறேன்.</p>
          <p style="margin-bottom:8px;"><strong>4. சேவை மற்றும் உத்தரவாதம் இடைநிறுத்தம்:</strong> நிலுவை செலுத்தாததால் தொலைபேசி லாக் செய்யப்பட்டால், முழு நிலுவையும் அபராதமும் செலுத்தி முடிக்கப்படும் வரை தொலைபேசிக்கான உத்தரவாதமோ (Warranty) பழுதுபார்ப்பு சேவைகளோ வழங்கப்படமாட்டாது.</p>
          <p style="margin-bottom:8px;"><strong>5. சட்டபூர்வ உரிமை மற்றும் பொலிஸ் முறைப்பாடு கட்டுப்பாடு:</strong> ஆரம்பக் கொடுப்பனவு நிலுவையும் அபராதமும் முழுமையாக தீர்க்கப்படும் வரை தொலைபேசியின் முழுமையான சட்டபூர்வ உரிமை நிறுவனத்திற்கே உரியதாகும். தொலைபேசி தொலைந்துபோனாலோ பொலிஸ் முறைப்பாடு செய்யும் உரிமை வாடிக்கையாளருக்கு இல்லை; நிலுவையை முழுமையாக செலுத்த வாடிக்கையாளர் கடமைப்பட்டுள்ளார்.</p>
          <p style="margin-bottom:0;"><strong>6. தொலைபேசியை மீளப்பெறுதல் & சட்ட நடவடிக்கை அதிகாரம்:</strong> வாக்குறுதியளித்தபடி பணத்தைச் செலுத்தத் தவறினால், தொலைபேசியை மீளக் கைப்பற்றவோ வாடிக்கையாளருக்கு எதிராக நீதிமன்ற சட்ட நடவடிக்கை எடுக்கவோ நிறுவனத்திற்கு முழுமையான சட்ட அதிகாரம் உண்டு.</p>
        </div>
      `;
    } else if (isEn) {
      clausesHtml = `
        <div style="background:rgba(255,255,255,0.02); border:1px solid rgba(255,255,255,0.08); border-radius:8px; padding:12px; font-size:0.83rem; line-height:1.5; color:var(--text-secondary); max-height:220px; overflow-y:auto;">
          <div style="font-weight:800; color:var(--accent-gold); margin-bottom:8px; font-size:0.9rem;">⚖️ Down Payment Shortage Legal Terms:</div>
          <p style="margin-bottom:8px;"><strong>1. Immediate Rs. 1,200/- Late Penalty:</strong> If the down payment shortage balance of <strong>${DB.formatCurrency(balDue)}</strong> is not paid within the agreed ${days} days, a mandatory late fine of <strong>Rs. 1,200/-</strong> is added immediately.</p>
          <p style="margin-bottom:8px;"><strong>2. Monthly Rs. 300/- Rolling Surcharge:</strong> For every additional month delayed without clearing the due shortage and penalty, an additional fee of <strong>Rs. 300/- per month</strong> will accumulate.</p>
          <p style="margin-bottom:8px;"><strong>3. Remote Lock & 15-Day Unlock Processing:</strong> Default will cause remote device lock. After full settlement of balance and fines, unlocking requires a minimum of <strong>15 working days</strong>.</p>
          <p style="margin-bottom:8px;"><strong>4. Warranty & Support Suspension:</strong> No warranty or repair services will be provided while the device is locked due to default.</p>
          <p style="margin-bottom:8px;"><strong>5. Ownership & Police Complaint Restriction:</strong> The device remains the legal property of the shop until 100% cleared. Customer cannot lodge police complaints for lost device and remains fully liable.</p>
          <p style="margin-bottom:0;"><strong>6. Legal Repossession & Action:</strong> The shop reserves full legal authority to repossess the phone and institute legal recovery proceedings.</p>
        </div>
      `;
    } else {
      clausesHtml = `
        <div style="background:rgba(255,255,255,0.02); border:1px solid rgba(255,255,255,0.08); border-radius:8px; padding:12px; font-size:0.83rem; line-height:1.5; color:var(--text-secondary); max-height:220px; overflow-y:auto;">
          <div style="font-weight:800; color:var(--accent-gold); margin-bottom:8px; font-size:0.9rem;">⚖️ මූලික ගෙවීම් හිඟ ශේෂය සඳහා වූ නෛතික කොන්දේසි:</div>
          <p style="margin-bottom:8px;"><strong>1. දින 14/15 න් පසු රු. 1,200/- ක මූලික දඩය:</strong> මෙම දුරකථනය ලබාගැනීමේදී මූලික මුදලින් (Down Payment) අඩු වූ හිඟ ශේෂය <strong>${DB.formatCurrency(balDue)}</strong> ඉහත පොරොන්දු වූ පරිදි දින ${days} ක් ඇතුළත නොගෙවා එම දිනය පසුවූ වහාම, හිඟ මුදලට අමතරව <strong>රු. 1,200/- ක මූලික දඩ මුදලක් (Late Penalty)</strong> අනිවාර්යයෙන්ම එකතු වේ.</p>
          <p style="margin-bottom:8px;"><strong>2. ප්‍රමාද වන සෑම අමතර මාසයකටම රු. 300/- බැගින්:</strong> දිනය පසුවීමෙන් පසු හිඟ මුදල සහ දඩය නොගෙවා තවදුරටත් මඟහරින්නේ නම්, ඊළඟ වාරික දිනය දක්වා හෝ තවත් මාසයක් ගතවන <strong>සෑම අමතර මාසයකටම රු. 300/- බැගින් අමතර දඩයක් (Monthly Surcharge)</strong> අඛණ්ඩව එකතු වේ.</p>
          <p style="margin-bottom:8px;"><strong>3. දුරකථනය ලොක් වීම (Remote Lock) & අන්ලොක් වීමට දින 15ක්:</strong> මූලික ගෙවීම් හිඟය නොගෙවීම නිසා අප ආයතනය හෝ ෆිනෑන්ස් සමාගම (Intex Finance ඇතුළු) මඟින් දුරකථනය Remote Lock කරනු ලැබේ. ඉන්පසු හිඟ මුදල සහ දඩ සම්පූර්ණයෙන්ම ගෙවා අවසන් කළද, දුරකථනය නැවත Unlock කර යථා තත්ත්වයට පත් කරදීමට <strong>අවම වශයෙන් දින 15 ක කාලයක්</strong> ගතවන බවට එකඟ වෙමි.</p>
          <p style="margin-bottom:8px;"><strong>4. වගකීම් සහතිකය & සේවාවන් අත්හිටුවීම:</strong> දුරකථනය ලොක් වූ පසු, හිඟ මුදල සහ සියලු දඩ මුදල් එකවර ගෙවා නිදහස් කරගන්නා තෙක් දුරකථනය සඳහා ආයතනයෙන් හෝ ෆිනෑන්ස් සමාගමෙන් කිසිදු Warranty හෝ අලුත්වැඩියා පාරිභෝගික සහයක් සපයනු නොලැබේ.</p>
          <p style="margin-bottom:8px;"><strong>5. නෛතික අයිතිය සහ පොලිස් පැමිණිලි සීමා කිරීම:</strong> මූලික ගෙවීමේ අඩු මුදල සහ දඩ මුදල් සම්පූර්ණයෙන්ම ගෙවා නිදහස් කරගන්නා තෙක් මෙම දුරකථනයේ නෛතික හිමිකාරිත්වය ආයතනය සතු වේ. දුරකථනය නැතිවීමක් සිදුවුවද පොලිසියේ පැමිණිල්ලක් දැමීමේ අයිතියක් පාරිභෝගිකයාට නොමැති අතර, අස්ථානගත වුවද සම්පූර්ණ හිඟ මුදල් ගෙවීමට පාරිභෝගිකයා නීතියෙන් බැඳී සිටී.</p>
          <p style="margin-bottom:0;"><strong>6. නඩු පැවරීම & දුරකථනය යළි අත්පත් කරගැනීම:</strong> පොරොන්දු වූ පරිදි මුදල් නොගෙවා දිගින් දිගටම පැහැර හරින්නේ නම්, දුරකථනය යළි ආයතනය සන්තකයට ලබාගැනීමට සහ පාරිභෝගිකයාට එරෙහිව සිවිල් හා අපරාධ නඩු පැවරීමට මෙත්මි මොබයිල් ආයතනයට පූර්ණ නෛතික බලතල හිමිවේ.</p>
        </div>
      `;
    }

    const bodyHtml = `
      <div style="display:flex; flex-direction:column; gap:12px;">
        <!-- Corporate Letterhead Banner -->
        <div style="background:linear-gradient(135deg, rgba(2,132,199,0.08), rgba(15,23,42,0.12)); border:1px solid rgba(2,132,199,0.3); border-radius:8px; padding:10px 14px; text-align:center;">
          <div style="font-size:1.05rem; font-weight:900; color:var(--text-primary); letter-spacing:0.5px;">🏢 METHMI MOBILE (PVT) LTD</div>
          <div style="font-size:0.75rem; color:var(--text-secondary); margin-top:2px; display:flex; justify-content:center; gap:8px; flex-wrap:wrap;">
            <span>BR: <strong>PV-00352350</strong></span>
            <span>•</span>
            <span>Web: <strong>methmimobile.com</strong></span>
            <span>•</span>
            <span>Email: <strong>methmimobile2014@gmail.com</strong></span>
          </div>
          <div style="font-size:0.75rem; color:var(--accent-blue); font-weight:700; margin-top:2px;">
            📞 0752 335 533 / 0753 028 100 / 0768 364 413
          </div>
          <div style="font-size:0.72rem; color:var(--text-muted); margin-top:2px;">
            📍 Main St, Mutur | Batticaloa Rd, Periyapalam 3rd Cross, Mutur | Serunuwara
          </div>
        </div>

        <!-- Language Switcher Bar -->
        <div style="display:flex; justify-content:space-between; align-items:center; background:rgba(255,255,255,0.03); padding:6px 12px; border-radius:6px; border:1px solid var(--border-glass);">
          <span style="font-size:0.8rem; font-weight:700; color:var(--text-secondary);">🌐 Select Language (භාෂාව තෝරන්න):</span>
          <div style="display:flex; gap:6px;">
            <button type="button" class="btn btn-xs ${lang === 'si' ? 'btn-primary' : 'btn-ghost'}" onclick="App.openCreditAgreementModal('${credit.id}', 'si')" style="font-weight:700;">🇱🇰 සිංහල</button>
            <button type="button" class="btn btn-xs ${lang === 'ta' ? 'btn-primary' : 'btn-ghost'}" onclick="App.openCreditAgreementModal('${credit.id}', 'ta')" style="font-weight:700;">🇮🇳 தமிழ்</button>
            <button type="button" class="btn btn-xs ${lang === 'en' ? 'btn-primary' : 'btn-ghost'}" onclick="App.openCreditAgreementModal('${credit.id}', 'en')" style="font-weight:700;">🇬🇧 English</button>
          </div>
        </div>

        <!-- Customer & Device Overview -->
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px; background:var(--bg-glass); padding:10px; border-radius:8px; border:1px solid var(--border-glass); font-size:0.82rem;">
          <div>
            <div>👤 <strong>${credit.customerName}</strong></div>
            <div style="color:var(--text-muted); font-size:0.75rem;">NIC: ${credit.nicNumber || 'N/A'} | 📞 ${credit.primaryPhone}</div>
            <div style="margin-top:4px;">📱 <strong>${credit.phoneModel}</strong></div>
            <div style="color:var(--text-muted); font-size:0.75rem; font-family:monospace;">IMEI: ${credit.imeiNumber || 'N/A'}</div>
          </div>
          <div style="text-align:right;">
            <div style="color:var(--text-muted); font-size:0.75rem;">Required Down Payment: ${DB.formatCurrency(reqDown)}</div>
            <div style="color:var(--accent-blue); font-size:0.75rem;">Paid: ${DB.formatCurrency(paidDown)}</div>
            <div style="font-size:1.15rem; font-weight:900; color:var(--accent-red); margin-top:2px;">
              Shortage Due: ${DB.formatCurrency(balDue)}
            </div>
            <div style="font-size:0.75rem; color:var(--accent-gold); font-weight:700; margin-top:2px;">
              ⏳ Period: ${days} Days (Due: ${credit.dueDate || 'N/A'})
            </div>
          </div>
        </div>

        <!-- Clauses Box -->
        ${clausesHtml}

        <!-- Digital Signature Canvas Pad -->
        <div style="background:var(--bg-card); padding:10px; border-radius:8px; border:1px solid rgba(2,132,199,0.35);">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px; flex-wrap:wrap; gap:6px;">
            <label style="font-size:0.85rem; font-weight:800; color:var(--accent-blue); margin-bottom:0;">
              ✍️ පාරිභෝගික ඩිජිටල් අත්සන (Sign Across the Box with Finger / Stylus):
            </label>
            <div style="display:flex; gap:6px;">
              <button type="button" class="btn btn-xs btn-primary" onclick="App.openMobileFullscreenSignModal('${credit.id}', '${lang}')" style="font-size:0.72rem; padding:2px 8px; font-weight:700; background:#0284c7; border:none;">
                📱 Big Mobile Pad
              </button>
              <button type="button" class="btn btn-xs btn-ghost" onclick="App.clearSignaturePad()" style="color:var(--accent-red); border:1px solid rgba(239,68,68,0.3); font-size:0.72rem; padding:2px 8px;">
                🧹 Clear
              </button>
            </div>
          </div>
          <div style="border:2px dashed rgba(2,132,199,0.5); border-radius:6px; background:#ffffff; overflow:hidden;">
            <canvas id="creditSignatureCanvas" style="display:block; touch-action:none; cursor:crosshair;"></canvas>
          </div>
          <div style="display:flex; justify-content:space-between; align-items:center; margin-top:4px; font-size:0.72rem; color:var(--text-muted);">
            <span>👆 තිරය මත ඇඟිල්ලෙන් අත්සන් කරන්න</span>
            <span id="sigPadStatus" style="font-weight:700; color:${credit.signature ? 'var(--accent-green)' : 'var(--text-muted)'};">
              ${credit.signature ? '✓ Previously Signed' : 'Waiting for signature...'}
            </span>
          </div>
        </div>
      </div>
    `;

    this.showModal(
      `📝 ${credit.customerName} - Agreement & Signature`,
      bodyHtml,
      [
        { text: 'Close', class: 'btn-ghost', onClick: () => this.closeModal() },
        { text: '💾 Save Signature', class: 'btn-primary', onClick: () => this.saveCreditAgreementSignature(credit.id, lang) },
        { text: '📲 WhatsApp', class: 'btn-success', onClick: () => this.sendWhatsAppAgreement(credit.id, lang) },
        { text: '📄 Print PDF', class: 'btn-secondary', onClick: () => this.printCreditAgreement(credit.id, lang) }
      ]
    );

    // Initialize signature pad after DOM renders
    setTimeout(() => {
      this.initSignaturePad('creditSignatureCanvas');
      if (credit.signature) this._loadSignatureIntoPad(credit.signature);
    }, 150);
  },

  saveCreditAgreementSignature(creditId, lang = 'si') {
    if (!this._hasDrawnSignature) {
      this.showToast('කරුණාකර පළමුව තිරය මත අත්සන තබන්න (Please sign on screen)', 'warning');
      return;
    }
    const signatureData = this._signatureCanvas ? this._signatureCanvas.toDataURL('image/png') : '';
    if (!signatureData) {
      this.showToast('Failed to capture signature', 'error');
      return;
    }

    DB.saveCreditSignature(creditId, signatureData, lang);
    this.showToast('✅ ගිවිසුම සහ ඩිජිටල් අත්සන සාර්ථකව සුරැකිණි! (Agreement Signed & Saved)', 'success');
    this.closeModal();
    this.showDeviceCreditDetailsModal(creditId);
  },

  sendWhatsAppAgreement(creditId, lang = 'si') {
    const credit = DB.getDeviceCredits().find(c => c.id === creditId);
    if (!credit) return;

    let phone = (credit.primaryPhone || '').replace(/\D/g, '');
    if (phone.startsWith('0')) {
      phone = '94' + phone.substring(1);
    } else if (phone && !phone.startsWith('94')) {
      phone = '94' + phone;
    }

    const shop = DB.getShop(credit.shopId);
    const shopName = shop ? shop.name : 'Methmi Mobile';

    const reqDown = parseFloat(credit.totalPrice) || 0;
    const paidDown = parseFloat(credit.downPayment) || 0;
    const balDue = parseFloat(credit.balanceDue) || 0;
    const days = credit.creditPeriodDays || 14;

    const isTa = lang === 'ta';
    const isEn = lang === 'en';

    let msg = '';
    if (isTa) {
      msg = `🏢 *METHMI MOBILE (PVT) LTD*\n` +
        `(Reg BR: PV-00352350 | Web: methmimobile.com)\n` +
        `Hotlines: 0752 335 533 / 0753 028 100 / 0768 364 413\n` +
        `Mutur • Batticaloa Rd • Serunuwara\n` +
        `---------------------------------\n` +
        `📱 *ஆரம்பக் கொடுப்பனவு நிலுவைக்கான சட்ட ஒப்பந்தம்*\n`;
      msg += `(Down Payment Shortage Credit Agreement & Legal Terms)\n`;
      msg += `=================================\n\n`;
      msg += `👤 *வாடிக்கையாளர் விபரம்:*\n`;
      msg += `• பெயர்: ${credit.customerName}\n`;
      msg += `• அடையாள அட்டை (NIC): ${credit.nicNumber || 'N/A'}\n`;
      msg += `• தொலைபேசி: ${credit.primaryPhone}\n`;
      msg += `• தொலைபேசி மாடல்: ${credit.phoneModel}\n`;
      msg += `• IMEI: ${credit.imeiNumber || 'N/A'}\n\n`;
      msg += `💵 *ஆரம்பக் கொடுப்பனவு மற்றும் கடன் விபரம்:*\n`;
      msg += `• செலுத்த வேண்டிய ஆரம்பக் கொடுப்பனவு: ${DB.formatCurrency(reqDown)}\n`;
      msg += `• செலுத்திய ஆரம்பத் தொகை: ${DB.formatCurrency(paidDown)}\n`;
      msg += `👉 *குறைவாக உள்ள நிலுவைத் தொகை (Balance Due): ${DB.formatCurrency(balDue)}*\n`;
      msg += `⏳ *ஒப்புக்கொள்ளப்பட்ட அவகாசம்:* ${days} நாட்களுக்குள்\n`;
      msg += `📅 *செலுத்த வேண்டிய இறுதித் திகதி:* ${credit.dueDate || '14 நாட்களுக்குள்'}\n\n`;
      msg += `=================================\n`;
      msg += `⚖️ *முக்கிய சட்ட நிபந்தனைகள் மற்றும் விதிமுறைகள்:*\n\n`;
      msg += `1️⃣ *14/15 நாட்களுக்குப் பின் ரூ. 1,200/- ஆரம்ப அபராதம்:*\n`;
      msg += `ஆரம்பக் கொடுப்பனவில் குறைவாக இருந்த நிலுவைத் தொகையான ${DB.formatCurrency(balDue)} ஐ ஒப்புக்கொண்டபடி ${days} நாட்களுக்குள் செலுத்தத் தவறினால், அந்தத் தொகையுடன் மேலதிகமாக *ரூ. 1,200/- ஆரம்ப அபராதமாக (Late Penalty)* உடனடியாகச் சேர்க்கப்படும்.\n\n`;
      msg += `2️⃣ *தொடர்ந்து தாமதமாகும் ஒவ்வொரு மாதத்திற்கும் ரூ. 300/- அபராதம்:*\n`;
      msg += `குறித்த திகதிக்குப் பின்னரும் நிலுவையையும் அபராதத்தையும் செலுத்தாது அடுத்த தவணை வரை தாமதப்படுத்தும் *ஒவ்வொரு மேலதிக மாதத்திற்கும் ரூ. 300/- வீதம் அபராதம்* தொடர்ச்சியாக கூட்டப்படும்.\n\n`;
      msg += `3️⃣ *தொலைபேசி முடக்கப்படுதல் & திறக்க 15 நாட்கள்:*\n`;
      msg += `நிலுவையைச் செலுத்தாமையினால் தொலைபேசி முடக்கப்பட்டால் (Locked), அபராதத்துடன் அனைத்து நிலுவையும் செலுத்தப்பட்ட பின்னரும் தொலைபேசியை மீண்டும் திறந்து வழங்க (Unlock) *குறைந்தது 15 நாட்கள்* செல்லும் என்பதை ஒப்புக்கொள்கிறேன்.\n\n`;
      msg += `4️⃣ *சேவை மற்றும் உத்தரவாதம் இடைநிறுத்தம்:*\n`;
      msg += `நிலுவை செலுத்தாததால் தொலைபேசி லாக் செய்யப்பட்டால், முழு நிலுவையும் அபராதமும் செலுத்தி முடிக்கப்படும் வரை உத்தரவாதமோ (Warranty) பழுதுபார்ப்பு சேவைகளோ வழங்கப்படமாட்டாது.\n\n`;
      msg += `5️⃣ *சட்டபூர்வ உரிமை மற்றும் பொலிஸ் முறைப்பாடு கட்டுப்பாடு:*\n`;
      msg += `நிலுவையும் அபராதமும் முழுமையாக தீர்க்கப்படும் வரை தொலைபேசியின் முழுமையான சட்டபூர்வ உரிமை நிறுவனத்திற்கே உரியதாகும். தொலைபேசி தொலைந்துபோனாலோ பொலிஸ் முறைப்பாடு செய்யும் உரிமை வாடிக்கையாளருக்கு இல்லை; நிலுவையை முழுமையாக செலுத்த வாடிக்கையாளர் கடமைப்பட்டுள்ளார்.\n\n`;
      msg += `6️⃣ *தொலைபேசியை மீளப்பெறுதல் & சட்ட நடவடிக்கை அதிகாரம்:*\n`;
      msg += `வாக்குறுதியளித்தபடி பணத்தைச் செலுத்தத் தவறினால், தொலைபேசியை மீளக் கைப்பற்றவோ வாடிக்கையாளருக்கு எதிராக நீதிமன்ற சட்ட நடவடிக்கை எடுக்கவோ நிறுவனத்திற்கு முழுமையான சட்ட அதிகாரம் உண்டு.\n\n`;
      msg += `=================================\n`;
      msg += `✍️ *வாடிக்கையாளர் உறுதிமொழி:*\n`;
      msg += `மேற்குறிப்பிட்ட அனைத்து நிபந்தனைகளையும் நான் தெளிவாக வாசித்து முழுமையாகப் புரிந்துகொண்டு எனது டிஜிட்டல் கையொப்பத்தை இட்டுள்ளேன்.\n`;
      msg += `• நிலை: ${credit.signature ? '✅ டிஜிட்டல் கையொப்பம் இடப்பட்டுள்ளது (Digitally Signed)' : '⏳ கையொப்பம் நிலுவையில் உள்ளது'}\n`;
      if (credit.signedAt) msg += `• திகதி: ${DB.formatDateTime(credit.signedAt)}\n`;
      msg += `\n📱 *மொபைல் மூலம் டிஜிட்டல் கையொப்பமிட (Sign via Mobile):*\n`;
      msg += `https://ddmusiccenter8-art.github.io/RELOD-HUB-METHMI-MOBILE/#sign?id=${credit.id}&lang=ta\n`;
      msg += `\n=================================\n`;
      msg += `*METHMI MOBILE (PVT) LTD*\n`;
      msg += `Head Office: Main Street, Mutur\n`;
      msg += `Branches: Batticaloa Rd, Periyapalam 3rd Cross, Mutur | Serunuwara\n`;
      msg += `📞 0752 335 533 / 0753 028 100 / 0768 364 413`;
    } else {
      msg = `🏢 *METHMI MOBILE (PVT) LTD*\n` +
        `(Reg BR: PV-00352350 | Web: methmimobile.com)\n` +
        `Hotlines: 0752 335 533 / 0753 028 100 / 0768 364 413\n` +
        `Mutur • Batticaloa Rd • Serunuwara\n` +
        `---------------------------------\n` +
        `📱 *මූලික ගෙවීම් හිඟ ශේෂ ණය සහන ගිවිසුම*\n`;
      msg += `(Down Payment Shortage Credit Agreement & Legal Terms)\n`;
      msg += `=================================\n\n`;
      msg += `👤 *පාරිභෝගික විස්තර:*\n`;
      msg += `• නම: ${credit.customerName}\n`;
      msg += `• හැඳුනුම්පත (NIC): ${credit.nicNumber || 'N/A'}\n`;
      msg += `• දුරකථන: ${credit.primaryPhone}\n`;
      msg += `• දුරකථන මාදිලිය: ${credit.phoneModel}\n`;
      msg += `• IMEI: ${credit.imeiNumber || 'N/A'}\n\n`;
      msg += `💵 *මූලික ගෙවීම් සහ ණය ශේෂය:*\n`;
      msg += `• නියමිත මූලික මුදල (Required Down Payment): ${DB.formatCurrency(reqDown)}\n`;
      msg += `• ගෙවූ මූලික මුදල (Cash Paid): ${DB.formatCurrency(paidDown)}\n`;
      msg += `👉 *අඩු වූ හිඟ ණය ශේෂය (Down Payment Shortage Due): ${DB.formatCurrency(balDue)}*\n`;
      msg += `⏳ *පොරොන්දු වූ දින ගණන:* දින ${days} ක් ඇතුළත\n`;
      msg += `📅 *ගෙවිය යුතු අවසන් දිනය:* ${credit.dueDate || 'දින 14ක් ඇතුළත'}\n\n`;
      msg += `=================================\n`;
      msg += `⚖️ *ප්‍රධාන නෛතික කොන්දේසි සහ රෙගුලාසි:*\n\n`;
      msg += `1️⃣ *දින 14/15 න් පසු රු. 1,200/- ක මූලික දඩය:*\n`;
      msg += `ඉහත පොරොන්දු වූ පරිදි දින ${days} ඇතුළත මෙම අඩු වූ මූලික මුදල ${DB.formatCurrency(balDue)} නොගෙවා එම දිනය පසුවූ වහාම, හිඟ මුදලට අමතරව *රු. 1,200/- ක මූලික දඩ මුදලක් (Late Penalty)* අනිවාර්යයෙන්ම එකතු වේ.\n\n`;
      msg += `2️⃣ *ප්‍රමාද වන සෑම අමතර මාසයකටම රු. 300/- බැගින්:*\n`;
      msg += `දිනය පසුවීමෙන් පසු හිඟ මුදල සහ දඩය නොගෙවා තවදුරටත් මඟහරින්නේ නම්, ඊළඟ වාරික දිනය දක්වා හෝ තවත් මාසයක් ගතවන *සෑම අමතර මාසයකටම රු. 300/- බැගින් අමතර දඩයක් (Monthly Surcharge)* අඛණ්ඩව එකතු වේ.\n\n`;
      msg += `3️⃣ *දුරකථනය ලොක් වීම (Remote Lock) & අන්ලොක් වීමට දින 15ක්:*\n`;
      msg += `මූලික ගෙවීම් හිඟය නොගෙවීම නිසා අප ආයතනය හෝ ෆිනෑන්ස් සමාගම (Intex Finance ඇතුළු) මඟින් මෙම දුරකථනය Remote Lock කරනු ලැබේ. ඉන්පසු හිඟ මුදල සහ දඩ සම්පූර්ණයෙන්ම ගෙවා අවසන් කළද, දුරකථනය නැවත Unlock කර යථා තත්ත්වයට පත් කරදීමට *අවම වශයෙන් දින 15 ක කාලයක්* ගතවන බවට එකඟ වෙමි.\n\n`;
      msg += `4️⃣ *වගකීම් සහතිකය & සේවාවන් අත්හිටුවීම:*\n`;
      msg += `දුරකථනය ලොක් වූ පසු, හිඟ මුදල සහ සියලු දඩ මුදල් එකවර ගෙවා නිදහස් කරගන්නා තෙක් දුරකථනය සඳහා ආයතනයෙන් හෝ ෆිනෑන්ස් සමාගමෙන් කිසිදු Warranty හෝ අලුත්වැඩියා පාරිභෝගික සහයක් සපයනු නොලැබේ.\n\n`;
      msg += `5️⃣ *නෛතික අයිතිය සහ පොලිස් පැමිණිලි සීමා කිරීම:*\n`;
      msg += `මූලික ගෙවීමේ අඩු මුදල සහ දඩ මුදල් සම්පූර්ණයෙන්ම ගෙවා නිදහස් කරගන්නා තෙක් මෙම දුරකථනයේ නෛතික හිමිකාරිත්වය ආයතනය සතු වේ. දුරකථනය නැතිවීමක් සිදුවුවද පොලිසියේ පැමිණිල්ලක් දැමීමේ අයිතියක් පාරිභෝගිකයාට නොමැති අතර, අස්ථානගත වුවද සම්පූර්ණ හිඟ මුදල් ගෙවීමට පාරිභෝගිකයා නීතියෙන් බැඳී සිටී.\n\n`;
      msg += `6️⃣ *නඩු පැවරීම & දුරකථනය යළි අත්පත් කරගැනීම:*\n`;
      msg += `පොරොන්දු වූ පරිදි මුදල් නොගෙවා දිගින් දිගටම පැහැර හරින්නේ නම්, දුරකථනය යළි ආයතනය සන්තකයට ලබාගැනීමට සහ පාරිභෝගිකයාට එරෙහිව සිවිල් හා අපරාධ නඩු පැවරීමට මෙත්මි මොබයිල් ආයතනයට පූර්ණ නෛතික බලතල හිමිවේ.\n\n`;
      msg += `=================================\n`;
      msg += `✍️ *පාරිභෝගික එකඟතා ප්‍රකාශය:*\n`;
      msg += `ඉහත සියලු කරුණු සහ කොන්දේසි මා කියවා තේරුම් ගෙන ඊට එකඟ වී ඩිජිටල් අත්සන තබා මෙම දුරකථනය ලබාගතිමි.\n`;
      msg += `• තත්ත්වය: ${credit.signature ? '✅ ඩිජිටල් අත්සන තබා තහවුරු කර ඇත (Digitally Signed)' : '⏳ අත්සන් කිරීම තවම සිදුකර නැත'}\n`;
      if (credit.signedAt) msg += `• අත්සන් කළ දිනය: ${DB.formatDateTime(credit.signedAt)}\n`;
      msg += `\n📱 *ජංගම දුරකථනයෙන් ඩිජිටල් අත්සන තැබීමට පිවිසෙන්න (Sign via Mobile):*\n`;
      msg += `https://ddmusiccenter8-art.github.io/RELOD-HUB-METHMI-MOBILE/#sign?id=${credit.id}&lang=si\n`;
      msg += `\n=================================\n`;
      msg += `${shopName}`;
    }

    const url = `https://wa.me/${phone}?text=${encodeURIComponent(msg)}`;
    window.open(url, '_blank');
  },

  printCreditAgreement(creditId, lang = 'si') {
    const credit = DB.getDeviceCredits().find(c => c.id === creditId);
    if (!credit) return;

    const shop = DB.getShop(credit.shopId);
    const shopName = shop ? shop.name : 'Methmi Mobile';

    const reqDown = parseFloat(credit.totalPrice) || 0;
    const paidDown = parseFloat(credit.downPayment) || 0;
    const balDue = parseFloat(credit.balanceDue) || 0;
    const days = credit.creditPeriodDays || 14;

    const isTa = lang === 'ta';

    const printHtml = `
      <!DOCTYPE html>
      <html>
      <head>
        <title>Device Credit Agreement - ${credit.customerName}</title>
        <style>
          body { font-family: 'Segoe UI', Tahoma, Arial, sans-serif; padding: 24px; color: #111; max-width: 780px; margin: auto; font-size: 13px; line-height: 1.45; }
          .header { text-align: center; border-bottom: 2px solid #0f172a; padding-bottom: 12px; margin-bottom: 16px; }
          .shop-title { font-size: 22px; font-weight: 800; text-transform: uppercase; color: #0f172a; }
          .sub-title { font-size: 14px; font-weight: 700; color: #0284c7; margin-top: 4px; }
          .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 14px; }
          .info-box { background: #f8fafc; border: 1px solid #e2e8f0; padding: 10px 14px; border-radius: 6px; }
          .info-label { font-size: 11px; text-transform: uppercase; color: #64748b; font-weight: 700; }
          .info-value { font-size: 14px; font-weight: 700; color: #0f172a; margin-top: 2px; }
          .clauses-box { background: #fafafa; border: 1px solid #cbd5e1; border-radius: 6px; padding: 14px 18px; margin: 16px 0; }
          .clause-item { margin-bottom: 10px; }
          .clause-num { font-weight: 800; color: #b91c1c; }
          .photos-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin: 16px 0; }
          .photo-card { border: 1px solid #cbd5e1; border-radius: 6px; padding: 4px; text-align: center; background: #fff; }
          .photo-card img { width: 100%; height: 90px; object-fit: cover; border-radius: 4px; }
          .photo-label { font-size: 10px; font-weight: 700; color: #475569; margin-top: 4px; }
          .sig-section { display: flex; justify-content: space-between; align-items: flex-end; margin-top: 35px; padding-top: 15px; border-top: 1px solid #94a3b8; }
          .sig-box { width: 44%; text-align: center; }
          .sig-img { max-height: 65px; max-width: 180px; object-fit: contain; margin-bottom: 4px; }
          .sig-line { border-top: 1px solid #334155; margin-top: 4px; padding-top: 4px; font-weight: 700; font-size: 12px; }
          @media print {
            .no-print { display: none !important; }
            body { padding: 0 !important; }
          }
        </style>
      </head>
      <body>
        <div class="no-print" style="display:flex; justify-content:space-between; align-items:center; background:#0f172a; color:#fff; padding:12px 18px; margin-bottom:20px; border-radius:8px;">
          <div style="font-weight:700;">📄 Device Credit Agreement & Legal Contract</div>
          <div style="display:flex; gap:10px;">
            <button onclick="window.print()" style="background:#2563eb; color:#fff; border:none; padding:8px 16px; border-radius:6px; font-weight:700; cursor:pointer;">🖨️ Print / Save PDF</button>
            <button onclick="window.close()" style="background:#475569; color:#fff; border:none; padding:8px 14px; border-radius:6px; font-weight:700; cursor:pointer;">✖ Close</button>
          </div>
        </div>

        <div class="header" style="text-align:center; border-bottom:2px solid #0f172a; padding-bottom:14px; margin-bottom:16px;">
          <div class="shop-title" style="font-size:24px; font-weight:900; letter-spacing:0.5px; color:#0f172a;">🏢 METHMI MOBILE (PVT) LTD</div>
          <div style="font-size:12px; font-weight:700; color:#334155; margin-top:3px;">
            <span>Company Reg (BR): <strong>PV-00352350</strong></span> &nbsp;|&nbsp;
            <span>Web: <strong>methmimobile.com</strong></span> &nbsp;|&nbsp;
            <span>Email: <strong>methmimobile2014@gmail.com</strong></span>
          </div>
          <div style="font-size:12px; font-weight:700; color:#0284c7; margin-top:3px;">
            📞 0752 335 533 &nbsp;|&nbsp; 0753 028 100 &nbsp;|&nbsp; 0768 364 413
          </div>
          <div style="font-size:11.5px; color:#475569; margin-top:4px; line-height:1.45;">
            📍 <strong>Head Office:</strong> Main Street, Mutur<br>
            📍 <strong>Branches:</strong> Batticaloa Road, Periyapalam 3rd Cross, Mutur &nbsp;|&nbsp; Serunuwara
          </div>
          <div class="sub-title" style="font-size:14px; font-weight:800; color:#0f172a; margin-top:9px; border-top:1px dashed #cbd5e1; padding-top:7px;">
            ${isTa ? 'ஆரம்பக் கொடுப்பனவு நிலுவைக்கான சட்ட ஒப்பந்தப் பத்திரம்' : 'මූලික ගෙවීම් හිඟ ශේෂය සඳහා වූ නෛතික ගිවිසුම් පත්‍රිකාව'}
          </div>
          <div style="font-size:11px; color:#64748b; margin-top:2px; font-weight:600;">Down Payment Shortage Credit Agreement & Promissory Bond</div>
        </div>

        <div class="grid-2">
          <div class="info-box">
            <div class="info-label">Customer Details (පාරිභෝගික විස්තර)</div>
            <div class="info-value">👤 ${credit.customerName}</div>
            <div style="font-size:12px; color:#334155; margin-top:2px;">NIC: <strong>${credit.nicNumber || 'N/A'}</strong> | Phone: <strong>${credit.primaryPhone}</strong></div>
            <div style="font-size:11px; color:#64748b; margin-top:2px;">Address: ${credit.address || 'N/A'}</div>
          </div>
          <div class="info-box">
            <div class="info-label">Device & Loan Details (දුරකථන විස්තර)</div>
            <div class="info-value">📱 ${credit.phoneModel}</div>
            <div style="font-size:12px; color:#334155; margin-top:2px; font-family:monospace;">IMEI: <strong>${credit.imeiNumber || 'N/A'}</strong></div>
            <div style="font-size:11px; color:#64748b; margin-top:2px;">Agreed Date: ${credit.agreementDate} | Due Date: <strong>${credit.dueDate || 'N/A'}</strong></div>
          </div>
        </div>

        <div class="info-box" style="margin-bottom:14px; background:#eff6ff; border-color:#bfdbfe;">
          <div style="display:grid; grid-template-columns:repeat(4, 1fr); text-align:center;">
            <div>
              <div class="info-label">Required Down Payment</div>
              <div style="font-size:14px; font-weight:800; color:#1e3a8a;">${DB.formatCurrency(reqDown)}</div>
            </div>
            <div>
              <div class="info-label">Down Payment Paid</div>
              <div style="font-size:14px; font-weight:800; color:#0284c7;">${DB.formatCurrency(paidDown)}</div>
            </div>
            <div>
              <div class="info-label">Shortage Due to Shop</div>
              <div style="font-size:16px; font-weight:900; color:#b91c1c;">${DB.formatCurrency(balDue)}</div>
            </div>
            <div>
              <div class="info-label">Promised Grace Period</div>
              <div style="font-size:14px; font-weight:800; color:#d97706;">${days} Days</div>
            </div>
          </div>
        </div>

        <div class="clauses-box">
          <div style="font-weight:800; font-size:13px; color:#0f172a; margin-bottom:8px; border-bottom:1px solid #cbd5e1; padding-bottom:4px;">
            ${isTa ? '⚖️ முக்கிய சட்ட நிபந்தனைகள் மற்றும் விதிமுறைகள்:' : '⚖️ ප්‍රධාන නෛතික කොන්දේසි සහ රෙගුලාසි:'}
          </div>
          ${isTa ? `
            <div class="clause-item"><span class="clause-num">1.</span> <strong>14/15 நாட்களுக்குப் பின் ரூ. 1,200/- ஆரம்ப அபராதம்:</strong> ஆரம்பக் கொடுப்பனவில் குறைவாக உள்ள நிலுவைத் தொகையான ${DB.formatCurrency(balDue)} ஐ ஒப்புக்கொண்டபடி ${days} நாட்களுக்குள் செலுத்தத் தவறினால், அந்தத் தொகையுடன் மேலதிகமாக <strong>ரூ. 1,200/- ஆரம்ப அபராதமாக (Late Penalty)</strong> உடனடியாகச் சேர்க்கப்படும்.</div>
            <div class="clause-item"><span class="clause-num">2.</span> <strong>தொடர்ந்து தாமதமாகும் ஒவ்வொரு மாதத்திற்கும் ரூ. 300/- அபராதம்:</strong> குறித்த திகதிக்குப் பின்னரும் நிலுவையையும் அபராதத்தையும் செலுத்தாது அடுத்த தவணை வரை தாமதப்படுத்தும் ஒவ்வொரு மேலதிக மாதத்திற்கும் <strong>ரூ. 300/- வீதம் தொடர்ச்சியாக அபராதம்</strong> கூட்டப்படும்.</div>
            <div class="clause-item"><span class="clause-num">3.</span> <strong>தொலைபேசி முடக்கப்படுதல் & திறக்க 15 நாட்கள்:</strong> நிலுவை செலுத்தாமையினால் தொலைபேசி முடக்கப்பட்டால் (Locked), அபராதத்துடன் அனைத்து நிலுவையும் செலுத்தப்பட்ட பின்னரும் தொலைபேசியை மீண்டும் திறந்து வழங்க (Unlock) <strong>குறைந்தது 15 நாட்கள்</strong> செல்லும் என்பதை ஒப்புக்கொள்கிறேன்.</div>
            <div class="clause-item"><span class="clause-num">4.</span> <strong>சேவை மற்றும் உத்தரவாதம் இடைநிறுத்தம்:</strong> நிலுவை செலுத்தாததால் தொலைபேசி லாக் செய்யப்பட்டால், முழு நிலுவையும் அபராதமும் செலுத்தி முடிக்கப்படும் வரை உத்தரவாதமோ (Warranty) பழுதுபார்ப்பு சேவைகளோ வழங்கப்படமாட்டாது.</div>
            <div class="clause-item"><span class="clause-num">5.</span> <strong>சட்டபூர்வ உரிமை மற்றும் பொலிஸ் முறைப்பாடு கட்டுப்பாடு:</strong> நிலுவையும் அபராதமும் முழுமையாக தீர்க்கப்படும் வரை தொலைபேசியின் முழுமையான சட்டபூர்வ உரிமை நிறுவனத்திற்கே உரியதாகும். தொலைபேசி தொலைந்துபோனாலோ பொலிஸ் முறைப்பாடு செய்யும் உரிமை வாடிக்கையாளருக்கு இல்லை; நிலுவையை முழுமையாக செலுத்த வாடிக்கையாளர் கடமைப்பட்டுள்ளார்.</div>
            <div class="clause-item" style="margin-bottom:0;"><span class="clause-num">6.</span> <strong>தொலைபேசியை மீளப்பெறுதல் & சட்ட நடவடிக்கை அதிகாரம்:</strong> வாக்குறுதியளித்தபடி பணத்தைச் செலுத்தத் தவறினால், தொலைபேசியை மீளக் கைப்பற்றவோ வாடிக்கையாளருக்கு எதிராக நீதிமன்ற சட்ட நடவடிக்கை எடுக்கவோ நிறுவனத்திற்கு முழுமையான சட்ட அதிகாரம் உண்டு.</div>
          ` : `
            <div class="clause-item"><span class="clause-num">1.</span> <strong>දින 14/15 න් පසු රු. 1,200/- ක මූලික දඩය:</strong> මෙම දුරකථනය ලබාගැනීමේදී මූලික මුදලින් (Down Payment) අඩු වූ හිඟ ශේෂය ${DB.formatCurrency(balDue)} ඉහත පොරොන්දු වූ පරිදි දින ${days} ක් ඇතුළත නොගෙවා එම දිනය පසුවූ වහාම, හිඟ මුදලට අමතරව <strong>රු. 1,200/- ක මූලික දඩ මුදලක් (Late Penalty)</strong> අනිවාර්යයෙන්ම එකතු වේ.</div>
            <div class="clause-item"><span class="clause-num">2.</span> <strong>ප්‍රමාද වන සෑම අමතර මාසයකටම රු. 300/- බැගින්:</strong> දිනය පසුවීමෙන් පසු හිඟ මුදල සහ දඩය නොගෙවා තවදුරටත් මඟහරින්නේ නම්, ඊළඟ වාරික දිනය දක්වා හෝ තවත් මාසයක් ගතවන සෑම අමතර මාසයකටම <strong>රු. 300/- බැගින් අමතර දඩයක් (Monthly Surcharge)</strong> අඛණ්ඩව එකතු වේ.</div>
            <div class="clause-item"><span class="clause-num">3.</span> <strong>දුරකථනය ලොක් වීම (Remote Lock) & අන්ලොක් වීමට දින 15ක්:</strong> මූලික ගෙවීම් හිඟය නොගෙවීම නිසා අප ආයතනය හෝ ෆිනෑන්ස් සමාගම (Intex Finance ඇතුළු) මඟින් දුරකථනය Remote Lock කරනු ලැබේ. ඉන්පසු හිඟ මුදල සහ දඩ සම්පූර්ණයෙන්ම ගෙවා අවසන් කළද, දුරකථනය නැවත Unlock කර යථා තත්ත්වයට පත් කරදීමට <strong>අවම වශයෙන් දින 15 ක කාලයක්</strong> ගතවන බවට එකඟ වෙමි.</div>
            <div class="clause-item"><span class="clause-num">4.</span> <strong>වගකීම් සහතිකය & සේවාවන් අත්හිටුවීම:</strong> දුරකථනය ලොක් වූ පසු, හිඟ මුදල සහ සියලු දඩ මුදල් එකවර ගෙවා නිදහස් කරගන්නා තෙක් දුරකථනය සඳහා ආයතනයෙන් හෝ ෆිනෑන්ස් සමාගමෙන් කිසිදු Warranty හෝ අලුත්වැඩියා පාරිභෝගික සහයක් සපයනු නොලැබේ.</div>
            <div class="clause-item"><span class="clause-num">5.</span> <strong>නෛතික අයිතිය සහ පොලිස් පැමිණිලි සීමා කිරීම:</strong> මූලික ගෙවීමේ අඩු මුදල සහ දඩ මුදල් සම්පූර්ණයෙන්ම ගෙවා නිදහස් කරගන්නා තෙක් මෙම දුරකථනයේ නෛතික හිමිකාරිත්වය ආයතනය සතු වේ. දුරකථනය නැතිවීමක් සිදුවුවද පොලිසියේ පැමිණිල්ලක් දැමීමේ අයිතියක් පාරිභෝගිකයාට නොමැති අතර, අස්ථානගත වුවද සම්පූර්ණ හිඟ මුදල් ගෙවීමට පාරිභෝගිකයා නීතියෙන් බැඳී සිටී.</div>
            <div class="clause-item" style="margin-bottom:0;"><span class="clause-num">6.</span> <strong>නඩු පැවරීම & දුරකථනය යළි අත්පත් කරගැනීම:</strong> පොරොන්දු වූ පරිදි මුදල් නොගෙවා දිගින් දිගටම පැහැර හරින්නේ නම්, දුරකථනය යළි ආයතනය සන්තකයට ලබාගැනීමට සහ පාරිභෝගිකයාට එරෙහිව සිවිල් හා අපරාධ නඩු පැවරීමට මෙත්මි මොබයිල් ආයතනයට පූර්ණ නෛතික බලතල හිමිවේ.</div>
          `}
        </div>

        <!-- Photos Gallery -->
        <div class="photos-grid">
          <div class="photo-card">
            ${credit.customerPhoto ? `<img src="${credit.customerPhoto}">` : '<div style="height:90px; background:#f1f5f9; display:flex; align-items:center; justify-content:center; color:#94a3b8; font-size:11px;">No Photo</div>'}
            <div class="photo-label">Customer Photo</div>
          </div>
          <div class="photo-card">
            ${credit.devicePhoto ? `<img src="${credit.devicePhoto}">` : '<div style="height:90px; background:#f1f5f9; display:flex; align-items:center; justify-content:center; color:#94a3b8; font-size:11px;">No Photo</div>'}
            <div class="photo-label">Phone & Box</div>
          </div>
          <div class="photo-card">
            ${credit.nicFrontPhoto ? `<img src="${credit.nicFrontPhoto}">` : '<div style="height:90px; background:#f1f5f9; display:flex; align-items:center; justify-content:center; color:#94a3b8; font-size:11px;">No Photo</div>'}
            <div class="photo-label">NIC Front</div>
          </div>
          <div class="photo-card">
            ${credit.nicBackPhoto ? `<img src="${credit.nicBackPhoto}">` : '<div style="height:90px; background:#f1f5f9; display:flex; align-items:center; justify-content:center; color:#94a3b8; font-size:11px;">No Photo</div>'}
            <div class="photo-label">NIC Back</div>
          </div>
        </div>

        <div style="font-size:11px; color:#475569; font-style:italic; margin-top:8px;">
          * ${isTa ? 'மேற்குறிப்பிட்ட அனைத்து நிபந்தனைகளையும் நான் தெளிவாக வாசித்து, முழுமையாகப் புரிந்துகொண்டு, அவற்றுக்கு உடன்பட்டு எனது டிஜிட்டல் கையொப்பத்தை இட்டுள்ளேன்.' : 'ඉහත සඳහන් සියලු නීතිමය කොන්දේසි මම හොඳින් කියවා බලා, සම්පූර්ණයෙන්ම තේරුම් ගෙන ඊට එකඟ වී මගේ ඩිජිටල් අත්සන තබා මෙම දුරකථනය ලබාගතිමි.'}
        </div>

        <div class="sig-section">
          <div class="sig-box">
            ${credit.signature ? `<img class="sig-img" src="${credit.signature}">` : '<div style="height:50px; color:#94a3b8;">Awaiting Signature</div>'}
            <div class="sig-line">Customer Signature (පාරිභෝගික අත්සන)</div>
            <div style="font-size:10px; color:#64748b;">${credit.customerName} ${credit.signedAt ? '(' + DB.formatDateTime(credit.signedAt) + ')' : ''}</div>
          </div>
          <div class="sig-box">
            <div style="height:50px; display:flex; align-items:flex-end; justify-content:center; font-weight:700; color:#0f172a; font-size:12px;">${shopName}</div>
            <div class="sig-line">Authorized Signature / Seal</div>
            <div style="font-size:10px; color:#64748b;">Management Authorization</div>
          </div>
        </div>
      </body>
      </html>
    `;

    const win = window.open('', '_blank');
    if (win) {
      win.document.write(printHtml);
      win.document.close();
    } else {
      this.showToast('Please allow popups to print agreement', 'warning');
    }
  },

  async showDeviceCreditDetailsModal(creditId) {
    let credit = DB.getDeviceCredits().find(c => c.id === creditId);
    if (!credit) return;

    if (DB.getFullDeviceCredit) {
      try {
        const full = await DB.getFullDeviceCredit(creditId);
        if (full) credit = full;
      } catch (e) {
        console.warn('Could not load full credit from IDB', e);
      }
    }

    const shops = DB.getShops(true);
    const foundShop = shops.find(s => s.id === credit.shopId);
    const branchName = foundShop ? foundShop.name : (credit.shopName || (shops.length > 0 ? shops[0].name : 'Main Shop'));

    const isSettled = credit.balanceDue <= 0.01 || credit.status === 'settled';
    const totalPaid = credit.totalPrice - credit.balanceDue;

    const paymentsHtml = (credit.payments && credit.payments.length > 0)
      ? credit.payments.map((p, idx) => `
          <tr style="border-bottom:1px solid rgba(255,255,255,0.06); font-size:0.83rem;">
            <td style="padding:6px 8px;">#${idx + 1}</td>
            <td style="padding:6px 8px;">${p.date}</td>
            <td style="padding:6px 8px; font-weight:800; color:var(--accent-green);">${DB.formatCurrency(p.amount)}</td>
            <td style="padding:6px 8px; color:var(--text-secondary);">${p.note || '-'}</td>
            <td style="padding:6px 8px; color:var(--text-muted);">${p.cashier || '-'}</td>
            <td style="padding:6px 8px; text-align:right;">
              <button type="button" class="btn btn-xs btn-ghost" onclick="App.sendDevicePaymentReceipt('${credit.id}', '${p.id}')" title="Send WhatsApp Receipt" style="border:1px solid rgba(16,185,129,0.35); color:var(--accent-green); padding:2px 8px; font-weight:700;">
                📲 Receipt
              </button>
            </td>
          </tr>
        `).join('')
      : `<tr><td colspan="6" style="text-align:center; padding:12px; color:var(--text-muted); font-size:0.8rem;">No installment payments recorded yet.</td></tr>`;

    const isValidImg = (str) => typeof str === 'string' && str.length > 50 && (str.startsWith('data:image') || str.startsWith('http') || str.startsWith('blob:'));

    const renderDocThumbnail = (src, label, photoKey) => {
      const hasValid = isValidImg(src);
      if (!hasValid) {
        return `
          <div style="border:1.5px dashed rgba(245,158,11,0.45); border-radius:8px; padding:10px 4px; text-align:center; color:var(--text-muted); font-size:0.75rem; background:rgba(245,158,11,0.03); display:flex; flex-direction:column; align-items:center; justify-content:center; gap:4px; min-height:105px;">
            <div style="font-size:1.4rem;">📷</div>
            <div style="font-weight:700; color:var(--text-secondary); line-height:1.1;">${label}</div>
            <button type="button" class="btn btn-xs btn-primary" onclick="App.triggerQuickCustomerPhotoUpload('${credit.id}', '${photoKey}')" style="margin-top:4px; font-size:0.7rem; padding:3px 8px; font-weight:700; background:#f59e0b; color:#000; border-radius:4px; cursor:pointer;">
              + Add Photo
            </button>
          </div>
        `;
      }
      return `
        <div style="border:1.5px solid rgba(255,255,255,0.18); border-radius:8px; overflow:hidden; background:var(--bg-glass); text-align:center; position:relative; box-shadow:0 3px 8px rgba(0,0,0,0.35);">
          <div style="cursor:pointer;" onclick="App.openImageZoomModal('${src}', '${label} - ${credit.customerName}')">
            <img src="${src}" style="width:100%; height:95px; object-fit:cover; display:block;">
            <div style="font-size:0.72rem; font-weight:700; padding:4px; color:var(--accent-gold); background:rgba(0,0,0,0.45);">${label} 🔍</div>
          </div>
          <button type="button" class="btn btn-xs" onclick="App.triggerQuickCustomerPhotoUpload('${credit.id}', '${photoKey}')" 
                  title="${I18N.currentLang === 'si' ? 'ඡායාරූපය වෙනස් කරන්න' : 'Change Photo'}"
                  style="position:absolute; top:4px; right:4px; background:rgba(16,185,129,0.92); color:#fff; border:none; border-radius:4px; padding:2px 6px; font-size:0.68rem; font-weight:700; cursor:pointer; box-shadow:0 2px 4px rgba(0,0,0,0.5);">
            📷 Change
          </button>
        </div>
      `;
    };

    const hasCustPhoto = isValidImg(credit.customerPhoto);

    const bodyHtml = `
      <div style="display:flex; flex-direction:column; gap:16px;">
        <!-- Customer & Device Overview -->
        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:12px; background:var(--bg-glass-card); padding:16px; border-radius:var(--radius-sm); border:1px solid var(--border-glass);">
          <div>
            <div style="font-size:0.75rem; text-transform:uppercase; color:var(--text-muted); font-weight:700;">Customer Details</div>
            <div style="display:flex; align-items:center; gap:12px; margin-top:6px;">
              ${hasCustPhoto ? `
                <div style="position:relative; width:48px; height:48px; flex-shrink:0;">
                  <img src="${credit.customerPhoto}" style="width:48px; height:48px; border-radius:50%; object-fit:cover; border:2px solid var(--accent-gold); cursor:pointer; display:block;" onclick="App.openImageZoomModal('${credit.customerPhoto}', '${credit.customerName}')">
                  <button type="button" onclick="event.stopPropagation(); App.triggerQuickCustomerPhotoUpload('${credit.id}', 'customerPhoto')" style="position:absolute; bottom:-2px; right:-2px; width:18px; height:18px; border-radius:50%; background:#10b981; color:#fff; border:1px solid #1a1c23; display:flex; align-items:center; justify-content:center; font-size:9px; cursor:pointer;" title="Change Photo">📷</button>
                </div>
              ` : `
                <div style="width:48px; height:48px; border-radius:50%; background:rgba(245,158,11,0.15); border:2px dashed rgba(245,158,11,0.5); display:flex; flex-direction:column; align-items:center; justify-content:center; font-weight:800; color:var(--accent-gold); cursor:pointer; flex-shrink:0;" onclick="App.triggerQuickCustomerPhotoUpload('${credit.id}', 'customerPhoto')" title="Click to upload customer face photo">
                  <span style="font-size:1.05rem; line-height:1;">${(credit.customerName || 'C').charAt(0).toUpperCase()}</span>
                  <span style="font-size:0.5rem; color:#10b981; font-weight:700;">+ Photo</span>
                </div>
              `}
              <div style="min-width:0; flex:1;">
                <div style="font-size:1.15rem; font-weight:800; color:var(--text-primary); display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                  <span>${credit.customerName}</span>
                  <span class="branch-pill-badge">
                    <span>🏪</span> <span>${branchName}</span>
                  </span>
                </div>
                <div style="font-size:0.85rem; color:var(--text-secondary); margin-top:2px;">
                  📞 <a href="tel:${credit.primaryPhone}" style="color:var(--text-primary); font-weight:700;">${credit.primaryPhone}</a>
                  ${credit.secondaryPhone ? ` / ☎️ ${credit.secondaryPhone}` : ''}
                </div>
              </div>
            </div>
            <div style="font-size:0.82rem; color:var(--text-secondary); margin-top:6px;">
              🪪 NIC: <strong>${credit.nicNumber || 'N/A'}</strong>
            </div>
            ${credit.address ? `<div style="font-size:0.8rem; color:var(--text-muted); margin-top:2px;">📍 ${credit.address}</div>` : ''}
          </div>

          <div>
            <div style="font-size:0.75rem; text-transform:uppercase; color:var(--text-muted); font-weight:700;">Device Information</div>
            <div style="font-size:1.05rem; font-weight:800; color:var(--text-primary); margin-top:2px;">📱 ${credit.phoneModel}</div>
            <div style="font-size:0.85rem; color:var(--accent-gold); font-family:monospace; margin-top:3px;">
              IMEI 1: <strong>${credit.imeiNumber || 'N/A'}</strong>
            </div>
            ${credit.imeiNumber2 ? `<div style="font-size:0.8rem; color:var(--text-muted); font-family:monospace;">IMEI 2: ${credit.imeiNumber2}</div>` : ''}
            <div style="font-size:0.8rem; color:var(--text-secondary); margin-top:4px;">
              📅 Agreed: ${credit.agreementDate} | Due: <strong>${credit.dueDate || 'N/A'}</strong>
            </div>
          </div>
        </div>

        <!-- Financial Summary -->
        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(130px, 1fr)); gap:10px;">
          <div style="background:var(--bg-glass); padding:10px; border-radius:6px; border:1px solid rgba(255,255,255,0.08);">
            <div style="font-size:0.7rem; color:var(--text-muted); text-transform:uppercase; font-weight:700;">Selling Price</div>
            <div style="font-size:1.1rem; font-weight:800; color:var(--text-primary); margin-top:2px;">${DB.formatCurrency(credit.totalPrice)}</div>
          </div>
          <div style="background:var(--bg-glass); padding:10px; border-radius:6px; border:1px solid rgba(255,255,255,0.08);">
            <div style="font-size:0.7rem; color:var(--text-muted); text-transform:uppercase; font-weight:700;">Down Payment</div>
            <div style="font-size:1.1rem; font-weight:800; color:var(--accent-blue); margin-top:2px;">${DB.formatCurrency(credit.downPayment)}</div>
          </div>
          <div style="background:var(--bg-glass); padding:10px; border-radius:6px; border:1px solid rgba(255,255,255,0.08);">
            <div style="font-size:0.7rem; color:var(--text-muted); text-transform:uppercase; font-weight:700;">Total Paid</div>
            <div style="font-size:1.1rem; font-weight:800; color:var(--accent-green); margin-top:2px;">${DB.formatCurrency(totalPaid)}</div>
          </div>
          <div style="background:var(--bg-glass); padding:10px; border-radius:6px; border:1px solid rgba(239,68,68,0.25);">
            <div style="font-size:0.7rem; color:var(--text-muted); text-transform:uppercase; font-weight:700;">Balance Due</div>
            <div style="font-size:1.2rem; font-weight:900; color:${isSettled ? 'var(--accent-green)' : 'var(--accent-red)'}; margin-top:1px;">${DB.formatCurrency(credit.balanceDue)}</div>
          </div>
        </div>

        <!-- Documents Gallery (4 Photos) -->
        <div>
          <div style="font-size:0.85rem; font-weight:700; color:var(--text-primary); margin-bottom:8px;">
            🖼️ Verification Documents & Photos (Click to Zoom)
          </div>
          <div style="display:grid; grid-template-columns:repeat(4, 1fr); gap:10px;">
            ${renderDocThumbnail(credit.customerPhoto, 'Customer Photo', 'customerPhoto')}
            ${renderDocThumbnail(credit.devicePhoto, 'Phone & Box', 'devicePhoto')}
            ${renderDocThumbnail(credit.nicFrontPhoto, 'NIC Front', 'nicFrontPhoto')}
            ${renderDocThumbnail(credit.nicBackPhoto, 'NIC Back', 'nicBackPhoto')}
          </div>
        </div>

        <!-- Down Payment Agreement & Signature Status Card -->
        <div style="background:var(--bg-card); border:1px solid ${credit.signature ? 'rgba(34,197,94,0.35)' : 'rgba(245,158,11,0.35)'}; border-radius:8px; padding:12px;">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
            <div>
              <div style="font-size:0.85rem; font-weight:800; color:${credit.signature ? 'var(--accent-green)' : 'var(--accent-gold)'}; display:flex; align-items:center; gap:6px;">
                <span>${credit.signature ? '✅' : '⚠️'}</span>
                <span>${credit.signature ? 'Digitally Signed Agreement' : 'Down Payment Shortage Agreement (Unsigned)'}</span>
              </div>
              <div style="font-size:0.75rem; color:var(--text-muted); margin-top:2px;">
                ${credit.signature ? `Signed on ${DB.formatDateTime(credit.signedAt)} (${credit.agreementLanguage === 'ta' ? 'தமிழ்' : credit.agreementLanguage === 'en' ? 'English' : 'සිංහල'})` : '14-15 Days Grace Period & Late Penalty Agreement'}
              </div>
            </div>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              <button type="button" class="btn btn-xs ${credit.signature ? 'btn-ghost' : 'btn-warning'}" onclick="App.openCreditAgreementModal('${credit.id}', '${credit.agreementLanguage || 'si'}')" style="font-weight:700; font-size:0.75rem; padding:5px 10px;">
                ✍️ ${credit.signature ? 'View / Re-sign' : 'Sign Agreement'}
              </button>
              <button type="button" class="btn btn-xs btn-success" onclick="App.sendWhatsAppAgreement('${credit.id}', '${credit.agreementLanguage || 'si'}')" style="font-weight:700; font-size:0.75rem; padding:5px 10px; background:#16a34a;">
                📲 WhatsApp
              </button>
              <button type="button" class="btn btn-xs btn-primary" onclick="App.printCreditAgreement('${credit.id}', '${credit.agreementLanguage || 'si'}')" style="font-weight:700; font-size:0.75rem; padding:5px 10px;">
                📄 Print Slip
              </button>
            </div>
          </div>
          ${credit.signature ? `
            <div style="margin-top:10px; padding-top:8px; border-top:1px dashed rgba(255,255,255,0.1); display:flex; align-items:center; gap:12px;">
              <div style="border:1px solid rgba(255,255,255,0.2); border-radius:4px; padding:3px; background:#fff; height:45px; display:inline-flex; align-items:center;">
                <img src="${credit.signature}" style="max-height:100%; max-width:140px; object-fit:contain;" alt="Signature">
              </div>
              <span style="font-size:0.75rem; color:var(--text-secondary);">Verified customer on-screen signature</span>
            </div>
          ` : ''}
        </div>

        <!-- Installment History -->
        <div>
          <div style="font-size:0.85rem; font-weight:700; color:var(--text-primary); margin-bottom:8px;">
            💵 Repayment History
          </div>
          <div style="max-height:160px; overflow-y:auto; border:1px solid var(--border-glass); border-radius:6px;">
            <table style="width:100%; border-collapse:collapse; text-align:left;">
              <thead>
                <tr style="background:rgba(255,255,255,0.04); border-bottom:1px solid rgba(255,255,255,0.1); font-size:0.75rem; text-transform:uppercase; color:var(--text-muted);">
                  <th style="padding:6px 8px;">#</th>
                  <th style="padding:6px 8px;">Date</th>
                  <th style="padding:6px 8px;">Amount</th>
                  <th style="padding:6px 8px;">Note</th>
                  <th style="padding:6px 8px;">Staff</th>
                  <th style="padding:6px 8px; text-align:right;">Action</th>
                </tr>
              </thead>
              <tbody>
                ${paymentsHtml}
              </tbody>
            </table>
          </div>
        </div>

        ${credit.notes ? `
          <div style="font-size:0.8rem; background:rgba(255,255,255,0.03); padding:8px 12px; border-radius:6px; color:var(--text-secondary);">
            <strong>Notes:</strong> ${credit.notes}
          </div>
        ` : ''}
      </div>
    `;

    this.showModal(
      `📱 ${credit.customerName} - Agreement Profile`,
      bodyHtml,
      [
        { text: 'Close', class: 'btn-ghost', onClick: () => this.closeModal() },
        { text: '✍️ 📝 Agreement & Sign', class: 'btn-warning', onClick: () => this.openCreditAgreementModal(credit.id, credit.agreementLanguage || 'si') },
        !isSettled ? { text: '💬 WhatsApp Reminder', class: 'btn-success', onClick: () => this.sendWhatsAppReminder(credit.id) } : { text: '🧾 WhatsApp Receipt', class: 'btn-success', onClick: () => this.sendDevicePaymentReceipt(credit.id) },
        !isSettled ? { text: '💵 + Add Payment', class: 'btn-primary', onClick: () => { this.closeModal(); this.showAddDevicePaymentModal(credit.id); } } : null
      ].filter(Boolean)
    );
  },

  openImageZoomModal(src, title = 'Document Viewer') {
    if (!src) return;
    const bodyHtml = `
      <div style="text-align:center;">
        <img src="${src}" style="max-width:100%; max-height:75vh; border-radius:8px; box-shadow:0 8px 30px rgba(0,0,0,0.5); object-fit:contain;">
        <div style="margin-top:12px;">
          <a href="${src}" download="${title.replace(/\s+/g, '_')}.jpg" class="btn btn-sm btn-ghost" style="border:1px solid rgba(255,255,255,0.2);">
            ⬇️ Download Original Image
          </a>
        </div>
      </div>
    `;
    this.showSubModal(title, bodyHtml, [{ text: 'Close', class: 'btn-primary', onClick: () => this.closeSubModal() }]);
  },

  // ==========================================
  // PHASE 3: DEVICE CREDIT WHATSAPP REMINDER & RECEIPT ENGINE
  // ==========================================

  sendWhatsAppReminder(creditId) {
    this.openDeviceCreditWhatsAppModal(creditId);
  },

  openDeviceCreditWhatsAppModal(creditId, selectedTemplate = null, selectedLang = null) {
    const credit = DB.getDeviceCredits().find(c => c.id === creditId);
    if (!credit) return;

    const today = DB.getTodayDate();
    const daysLate = credit.dueDate ? Math.round((new Date(today) - new Date(credit.dueDate)) / (1000 * 60 * 60 * 24)) : 0;

    // Auto-select smart template if not specified
    let templateType = selectedTemplate;
    if (!templateType) {
      if (daysLate >= 15) {
        templateType = 'lock';
      } else if (daysLate >= 1) {
        templateType = 'warning';
      } else {
        templateType = 'friendly';
      }
    }

    const currentLang = selectedLang || credit.agreementLanguage || I18N.currentLang || 'si';

    // Format phone
    let rawPhone = credit.primaryPhone || '';
    let phone = rawPhone.replace(/\D/g, '');
    if (phone.startsWith('0')) {
      phone = '94' + phone.substring(1);
    } else if (phone && !phone.startsWith('94')) {
      phone = '94' + phone;
    }

    const shop = DB.getShop(credit.shopId);
    const shopName = shop ? shop.name : 'Methmi Mobile';

    const generatedMsg = this.generateDeviceCreditReminderText(credit, templateType, currentLang, shopName, daysLate);

    const isSi = I18N.currentLang === 'si';

    const bodyHtml = `
      <div style="display:flex; flex-direction:column; gap:14px;">
        <!-- Customer & Risk Overview Header -->
        <div style="background:var(--bg-glass-card); padding:12px 14px; border-radius:var(--radius-sm); border:1px solid var(--border-glass);">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:8px;">
            <div>
              <div style="font-weight:800; font-size:1.05rem; color:var(--text-primary); display:flex; align-items:center; gap:6px;">
                <span>👤 ${credit.customerName}</span>
                <span class="branch-pill-badge" style="font-size:0.75rem;">🏪 ${shopName}</span>
              </div>
              <div style="font-size:0.83rem; color:var(--text-secondary); margin-top:2px;">
                📱 ${credit.phoneModel} | IMEI: <code>${credit.imeiNumber || 'N/A'}</code>
              </div>
            </div>
            <div style="text-align:right;">
              <div style="font-size:0.72rem; text-transform:uppercase; color:var(--text-muted); font-weight:700;">Balance Due</div>
              <div style="font-size:1.25rem; font-weight:900; color:var(--accent-red);">${DB.formatCurrency(credit.balanceDue)}</div>
              <div style="font-size:0.78rem; font-weight:700; color:${daysLate > 0 ? 'var(--accent-red)' : 'var(--accent-gold)'};">
                ${credit.dueDate ? (daysLate > 0 ? (isSi ? `⚠️ දින ${daysLate} ක් ප්‍රමාදයි` : `⚠️ ${daysLate}d Overdue`) : (isSi ? `නියමිත දිනය: ${credit.dueDate}` : `Due: ${credit.dueDate}`)) : ''}
              </div>
            </div>
          </div>
        </div>

        <!-- Template Selector -->
        <div>
          <label class="form-label" style="font-size:0.78rem; font-weight:700; text-transform:uppercase; color:var(--text-muted); margin-bottom:6px; display:block;">
            ${isSi ? '1. පණිවිඩ ආකෘතිය තෝරන්න (Message Template):' : '1. Select Message Template:'}
          </label>
          <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(130px, 1fr)); gap:6px;">
            <button type="button" class="btn btn-sm ${templateType === 'friendly' ? 'btn-primary' : 'btn-ghost'}" 
              onclick="App.updateDeviceCreditWhatsAppPreview('${credit.id}', 'friendly', '${currentLang}')"
              style="padding:8px 6px; font-size:0.78rem; font-weight:700; text-align:center; display:flex; flex-direction:column; align-items:center; gap:3px;">
              <span>🌿 Friendly</span>
              <span style="font-size:0.7rem; opacity:0.8;">${isSi ? 'සාමාන්‍ය මතක් කිරීම' : 'Due Reminder'}</span>
            </button>
            <button type="button" class="btn btn-sm ${templateType === 'warning' ? 'btn-warning' : 'btn-ghost'}" 
              onclick="App.updateDeviceCreditWhatsAppPreview('${credit.id}', 'warning', '${currentLang}')"
              style="padding:8px 6px; font-size:0.78rem; font-weight:700; text-align:center; display:flex; flex-direction:column; align-items:center; gap:3px; ${templateType === 'warning' ? 'background:var(--accent-gold); color:#000;' : ''}">
              <span>⚠️ Overdue</span>
              <span style="font-size:0.7rem; opacity:0.8;">${isSi ? 'රු. 1,200 දඩ අවදානම' : 'Late Penalty'}</span>
            </button>
            <button type="button" class="btn btn-sm ${templateType === 'lock' ? 'btn-danger' : 'btn-ghost'}" 
              onclick="App.updateDeviceCreditWhatsAppPreview('${credit.id}', 'lock', '${currentLang}')"
              style="padding:8px 6px; font-size:0.78rem; font-weight:700; text-align:center; display:flex; flex-direction:column; align-items:center; gap:3px; ${templateType === 'lock' ? 'background:var(--accent-red); color:#fff;' : ''}">
              <span>🚨 Lock / Legal</span>
              <span style="font-size:0.7rem; opacity:0.8;">${isSi ? 'අවසාන නිවේදනය' : 'Remote Lock'}</span>
            </button>
            <button type="button" class="btn btn-sm ${templateType === 'bank' ? 'btn-success' : 'btn-ghost'}" 
              onclick="App.updateDeviceCreditWhatsAppPreview('${credit.id}', 'bank', '${currentLang}')"
              style="padding:8px 6px; font-size:0.78rem; font-weight:700; text-align:center; display:flex; flex-direction:column; align-items:center; gap:3px; ${templateType === 'bank' ? 'background:#16a34a; color:#fff;' : ''}">
              <span>🏦 Bank Info</span>
              <span style="font-size:0.7rem; opacity:0.8;">${isSi ? 'බැංකු ගිණුම් විස්තර' : 'Direct Transfer'}</span>
            </button>
          </div>
        </div>

        <!-- Language Switcher & Recipient Phone -->
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
          <div style="display:flex; align-items:center; gap:6px;">
            <span style="font-size:0.78rem; font-weight:700; color:var(--text-muted);">${isSi ? 'භාෂාව:' : 'Language:'}</span>
            <div class="tab-pills" style="gap:4px;">
              <button type="button" class="tab-pill ${currentLang === 'si' ? 'active' : ''}" style="padding:4px 10px; font-size:0.75rem;" onclick="App.updateDeviceCreditWhatsAppPreview('${credit.id}', '${templateType}', 'si')">සිංහල</button>
              <button type="button" class="tab-pill ${currentLang === 'ta' ? 'active' : ''}" style="padding:4px 10px; font-size:0.75rem;" onclick="App.updateDeviceCreditWhatsAppPreview('${credit.id}', '${templateType}', 'ta')">தமிழ்</button>
              <button type="button" class="tab-pill ${currentLang === 'en' ? 'active' : ''}" style="padding:4px 10px; font-size:0.75rem;" onclick="App.updateDeviceCreditWhatsAppPreview('${credit.id}', '${templateType}', 'en')">English</button>
            </div>
          </div>
          <div style="display:flex; align-items:center; gap:6px;">
            <span style="font-size:0.78rem; font-weight:700; color:var(--text-muted);">WhatsApp:</span>
            <input type="text" id="waRecipientPhone" class="form-input" value="${phone}" style="width:140px; padding:4px 8px; font-size:0.85rem; font-family:monospace; font-weight:700; text-align:center;">
          </div>
        </div>

        <!-- Editable Message Preview Area -->
        <div>
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
            <label class="form-label" style="font-size:0.78rem; font-weight:700; text-transform:uppercase; color:var(--text-muted); margin-bottom:0;">
              ${isSi ? '2. පණිවිඩය පෙරදසුන (අවශ්‍ය නම් වෙනස් කරන්න):' : '2. Message Preview (Editable):'}
            </label>
            <button type="button" class="btn btn-xs btn-ghost" onclick="App.copyDeviceCreditWhatsAppText()" style="font-size:0.72rem; padding:2px 8px;">
              📋 ${isSi ? 'පිටපත් කරගන්න (Copy)' : 'Copy Text'}
            </button>
          </div>
          <textarea id="waMessageTextPreview" class="form-input" rows="8" style="width:100%; font-family:monospace; font-size:0.83rem; line-height:1.45; background:var(--bg-glass); border:1px solid var(--border-glass); border-radius:var(--radius-sm); resize:vertical;">${generatedMsg}</textarea>
        </div>

        <!-- Action Buttons -->
        <div style="display:flex; gap:10px; padding-top:10px; border-top:1px solid rgba(255,255,255,0.1);">
          <button type="button" class="btn btn-ghost" onclick="App.closeModal()" style="flex:1; padding:12px; font-weight:700;">
            ${isSi ? 'වසන්න (Close)' : 'Close'}
          </button>
          <button type="button" class="btn btn-success" onclick="App.dispatchDeviceCreditWhatsApp()" style="flex:2; padding:12px; font-weight:800; font-size:1.02rem; background:linear-gradient(135deg, #16a34a 0%, #15803d 100%); color:#fff; border:none; border-radius:var(--radius-sm); box-shadow:0 4px 15px rgba(22,163,74,0.4); display:flex; align-items:center; justify-content:center; gap:8px; cursor:pointer;">
            <span>💬</span> <span>${isSi ? 'WhatsApp විවෘත කරන්න (Send via WhatsApp)' : 'Open in WhatsApp & Send'}</span>
          </button>
        </div>
      </div>
    `;

    this.showModal(
      `📲 WhatsApp Reminder Center - ${credit.customerName}`,
      bodyHtml,
      [
        { text: isSi ? 'වසන්න' : 'Close', class: 'btn-ghost', onClick: () => this.closeModal() }
      ]
    );
  },

  updateDeviceCreditWhatsAppPreview(creditId, templateType, lang) {
    this.openDeviceCreditWhatsAppModal(creditId, templateType, lang);
  },

  copyDeviceCreditWhatsAppText() {
    const textarea = document.getElementById('waMessageTextPreview');
    if (!textarea) return;
    navigator.clipboard.writeText(textarea.value).then(() => {
      this.showToast(I18N.currentLang === 'si' ? '✅ පණිවිඩය පිටපත් විය!' : '✅ Message copied to clipboard!', 'info');
    }).catch(() => {
      textarea.select();
      document.execCommand('copy');
      this.showToast(I18N.currentLang === 'si' ? '✅ පණිවිඩය පිටපත් විය!' : '✅ Message copied!', 'info');
    });
  },

  dispatchDeviceCreditWhatsApp() {
    const phoneInput = document.getElementById('waRecipientPhone');
    const msgText = document.getElementById('waMessageTextPreview')?.value || '';

    let rawPhone = phoneInput ? phoneInput.value.trim() : '';
    let phone = rawPhone.replace(/\D/g, '');
    if (phone.startsWith('0')) {
      phone = '94' + phone.substring(1);
    } else if (phone && !phone.startsWith('94')) {
      phone = '94' + phone;
    }

    if (!phone) {
      this.showToast(I18N.currentLang === 'si' ? 'කරුණාකර වලංගු WhatsApp අංකයක් ඇතුළත් කරන්න' : 'Please enter a valid WhatsApp number', 'error');
      return;
    }

    const waUrl = `https://wa.me/${phone}?text=${encodeURIComponent(msgText)}`;
    window.open(waUrl, '_blank');
    this.closeModal();
  },

  generateDeviceCreditReminderText(credit, templateType, lang, shopName, daysLate) {
    const balDue = DB.formatCurrency(credit.balanceDue);
    const dueDate = credit.dueDate || (lang === 'ta' ? 'இன்றைய திகதி' : (lang === 'si' ? 'අද දින' : 'Today'));
    const model = credit.phoneModel || 'Mobile Device';
    const imei = credit.imeiNumber || 'N/A';

    const bankDetailsSi = `\n\n🏦 *බැංකු ගිණුම් විස්තර (Direct Bank Transfer):*\n` +
      `• බැංකුව: Commercial Bank / BOC\n` +
      `• ගිණුම් නම: METHMI MOBILE (PVT) LTD\n` +
      `• ශාඛාව: Mutur Branch\n` +
      `👉 කරුණාකර මුදල් තැන්පත් කිරීමෙන් පසු බැංකු රිසිට්පත (Bank Slip / Screenshot) මෙම WhatsApp අංකයට යොමු කරන්න.`;

    const bankDetailsTa = `\n\n🏦 *வங்கி விபரங்கள் (Direct Bank Transfer):*\n` +
      `• வங்கி: Commercial Bank / BOC\n` +
      `• கணக்கு பெயர்: METHMI MOBILE (PVT) LTD\n` +
      `• கிளை: Mutur Branch\n` +
      `👉 பணத்தை வைப்பிலிட்ட பின்னர் ரசீதை (Slip) இந்த WhatsApp இலக்கத்திற்கு அனுப்பி வைக்கவும்.`;

    const bankDetailsEn = `\n\n🏦 *Bank Account Details for Direct Transfer:*\n` +
      `• Bank: Commercial Bank / BOC\n` +
      `• Account Name: METHMI MOBILE (PVT) LTD\n` +
      `• Branch: Mutur Branch\n` +
      `👉 Please share the deposit slip/screenshot to this WhatsApp number once transferred.`;

    let msg = '';

    if (lang === 'ta') {
      if (templateType === 'warning') {
        msg = `🏢 *METHMI MOBILE (PVT) LTD*\n` +
          `⚠️ *அவசர நிலுவை நினைவூட்டல் - தாமத அபராத எச்சரிக்கை*\n` +
          `---------------------------------\n` +
          `வணக்கம் ${credit.customerName},\n\n` +
          `எமது ${shopName} கிளையிலிருந்து நீங்கள் பெற்றுக்கொண்ட ${model} (IMEI: ${imei}) தொலைபேசிக்கான நிலுவைத் தொகை *${balDue}* செலுத்துவதற்கான இறுதித் திகதி (${dueDate}) கடந்துவிட்டது (தற்போது ${daysLate} நாட்கள் தாமதமாகியுள்ளது).\n\n` +
          `⚖️ நீங்கள் ஒப்புக்கொண்ட சட்ட ஒப்பந்தத்தின்படி:\n` +
          `14/15 நாட்களுக்குப் பின் ரூ. 1,200/- ஆரம்ப அபராதம் (Late Penalty) சேர்க்கப்படும்.\n\n` +
          `எனவே மேலதிக அபராதங்களைத் தவிர்க்க இன்றோ நாளையோ இத்தொகையைச் செலுத்தி முடிக்குமாறு கேட்டுக்கொள்கிறோம்.\n\n` +
          `📞 தொடர்புகளுக்கு: 0752 335 533 / 0753 028 100\n` +
          `${shopName}`;
      } else if (templateType === 'lock') {
        msg = `🏢 *METHMI MOBILE (PVT) LTD*\n` +
          `🚨 *இறுதி சட்ட அறிவித்தல் - REMOTE LOCK & சட்ட நடவடிக்கை*\n` +
          `=================================\n` +
          `வாடிக்கையாளர் ${credit.customerName} அவர்களுக்கு,\n\n` +
          `எமது ${shopName} கிளையிலிருந்து நீங்கள் பெற்றுக்கொண்ட ${model} (IMEI: ${imei}) தொலைபேசிக்கான நிலுவைத் தொகை *${balDue}* ஐத் தீர்க்காது ${daysLate} நாட்கள் கடந்துவிட்டன.\n\n` +
          `⚖️ சட்ட ஒப்பந்தப்படி இறுதி அறிவித்தல்:\n` +
          `1. 14 நாட்களுக்கு மேற்பட்டதால் ரூ. 1,200/- தாமத அபராதம் விதிக்கப்பட்டுள்ளது.\n` +
          `2. உடனடியாக நிலுவையைச் செலுத்தத் தவறினால் தொலைபேசி தூரத்திலிருந்து முடக்கப்படும் (Remote Locked).\n` +
          `3. தொலைபேசியை மீளக் கைப்பற்றவும் சட்டபூர்வ நடவடிக்கை எடுக்கவும் நிறுவனம் தயாராகவுள்ளது.\n\n` +
          `உடனடியாகத் தொடர்புகொண்டு பணத்தைச் செலுத்துங்கள்:\n` +
          `📞 0752 335 533 / 0753 028 100 / 0768 364 413\n` +
          `${shopName}`;
      } else if (templateType === 'bank') {
        msg = `🏢 *METHMI MOBILE (PVT) LTD*\n` +
          `---------------------------------\n` +
          `வணக்கம் ${credit.customerName},\n\n` +
          `எமது ${shopName} கிளையிலிருந்து பெற்றுக்கொண்ட ${model} (IMEI: ${imei}) தொலைபேசிக்கான நிலුவைத் தொகை: *${balDue}* (இறுதித் திகதி: ${dueDate}).` +
          bankDetailsTa + `\n\n` +
          `📞 0752 335 533 / 0753 028 100\n` +
          `${shopName}`;
      } else {
        // friendly
        msg = `🏢 *METHMI MOBILE (PVT) LTD*\n` +
          `(Mutur • Serunuwara • Periyapalam)\n` +
          `---------------------------------\n` +
          `வணக்கம் ${credit.customerName},\n\n` +
          `எமது ${shopName} கிளையிலிருந்து நீங்கள் பெற்றுக்கொண்ட ${model} (IMEI: ${imei}) தொலைபேசிக்கான ஆரம்பக் கொடுப்பனவு நிலுவைத் தொகை *${balDue}* ஆகும்.\n\n` +
          `📅 *செலுத்த வேண்டிய இறுதித் திகதி:* ${dueDate}\n\n` +
          `தயவுசெய்து குறித்த திகதிக்கு முன்னர் இத்தொகையைச் செலுத்தி முடிக்குமாறு அன்புடன் கேட்டுக்கொள்கிறோம்.\n\n` +
          `📞 தொடர்புகளுக்கு: 0752 335 533 / 0753 028 100\n` +
          `நன்றி! - ${shopName}`;
      }
    } else if (lang === 'en') {
      if (templateType === 'warning') {
        msg = `🏢 *METHMI MOBILE (PVT) LTD*\n` +
          `⚠️ *URGENT OVERDUE NOTICE - LATE PENALTY ALERT*\n` +
          `---------------------------------\n` +
          `Dear ${credit.customerName},\n\n` +
          `This is an urgent notice regarding your outstanding balance of *${balDue}* for ${model} (IMEI: ${imei}) from ${shopName}.\n\n` +
          `Your payment was due on ${dueDate} and is now *${daysLate} days overdue*.\n\n` +
          `⚖️ Legal Agreement Notice:\n` +
          `As per signed terms, failure to settle within 14-15 days attracts an initial Late Penalty of *Rs. 1,200/-*.\n\n` +
          `Please settle this balance today to avoid penalties and account escalation.\n\n` +
          `📞 Hotline: 0752 335 533 / 0753 028 100\n` +
          `${shopName}`;
      } else if (templateType === 'lock') {
        msg = `🏢 *METHMI MOBILE (PVT) LTD*\n` +
          `🚨 *FINAL LEGAL NOTICE - REMOTE LOCK WARNING*\n` +
          `=================================\n` +
          `Attention: ${credit.customerName},\n\n` +
          `Your device loan of *${balDue}* for ${model} (IMEI: ${imei}) is now severely overdue (*${daysLate} days late*).\n\n` +
          `⚖️ Action Notice:\n` +
          `1. The Rs. 1,200 late fee and monthly surcharge are in effect.\n` +
          `2. If payment is not completed within 24 hours, the device will be remotely locked and blacklisted.\n` +
          `3. Repossession and legal recovery proceedings will commence.\n\n` +
          `Contact us immediately to settle:\n` +
          `📞 0752 335 533 / 0753 028 100 / 0768 364 413\n` +
          `${shopName}`;
      } else if (templateType === 'bank') {
        msg = `🏢 *METHMI MOBILE (PVT) LTD*\n` +
          `---------------------------------\n` +
          `Dear ${credit.customerName},\n\n` +
          `Outstanding Balance for ${model} (IMEI: ${imei}): *${balDue}* (Due: ${dueDate}).` +
          bankDetailsEn + `\n\n` +
          `📞 0752 335 533 / 0753 028 100\n` +
          `${shopName}`;
      } else {
        // friendly
        msg = `🏢 *METHMI MOBILE (PVT) LTD*\n` +
          `(Mutur • Serunuwara • Periyapalam)\n` +
          `---------------------------------\n` +
          `Dear ${credit.customerName},\n\n` +
          `This is a friendly reminder regarding your outstanding balance for ${model} (IMEI: ${imei}) from ${shopName}.\n\n` +
          `👉 *Balance Due:* *${balDue}*\n` +
          `📅 *Due Date:* ${dueDate}\n\n` +
          `Please arrange payment on or before the due date at our branch or via bank transfer.\n\n` +
          `📞 Hotline: 0752 335 533 / 0753 028 100\n` +
          `Thank you! - ${shopName}`;
      }
    } else {
      // Sinhala (default)
      if (templateType === 'warning') {
        msg = `🏢 *METHMI MOBILE (PVT) LTD*\n` +
          `⚠️ *අත්‍යවශ්‍ය ගෙවීම් දැනුම්දීමයි - ප්‍රමාද දඩ අනතුරු ඇඟවීම*\n` +
          `---------------------------------\n` +
          `${credit.customerName} මහතා/මිය වෙත,\n\n` +
          `ඔබ අප ${shopName} ආයතනයෙන් ලබාගත් ${model} (IMEI: ${imei}) දුරකථනය සඳහා ගෙවිය යුතු *${balDue}* ක හිඟ ශේෂය ගෙවීමේ අවසන් දිනය (${dueDate}) පසු වී ඇති අතර, මේ වන විට *දින ${daysLate} ක් ප්‍රමාද වී ඇත*.\n\n` +
          `⚖️ ඔබ එකඟ වූ නෛතික ගිවිසුම ප්‍රකාරව:\n` +
          `දින 14/15 ඉක්මවූ පසු *රු. 1,200/- ක මූලික දඩ මුදලක් (Late Penalty)* එකතු වන බව කරුණාවෙන් සලකන්න.\n\n` +
          `එබැවින් දඩ මුදල් එකතු වීමට පෙර අද හෝ හෙට දින තුළ මෙම මුදල ගෙවා ඔබගේ ගිණුම නිදහස් කරගන්නා මෙන් කාරුණිකව දන්වා සිටිමු.\n\n` +
          `📞 හදිසි ඇමතුම්: 0752 335 533 / 0753 028 100\n` +
          `${shopName}`;
      } else if (templateType === 'lock') {
        msg = `🏢 *METHMI MOBILE (PVT) LTD*\n` +
          `🚨 *අවසාන නෛතික නිවේදනයයි - REMOTE LOCK & LEGAL ACTION NOTICE*\n` +
          `=================================\n` +
          `${credit.customerName} වෙත,\n\n` +
          `ඔබ අප ${shopName} ආයතනයෙන් ලබාගත් ${model} (IMEI: ${imei}) සඳහා නියමිත *${balDue}* ක හිඟ මුදල ගෙවීම දිගින් දිගටම පැහැර හැර ඇති අතර, දැනට *දින ${daysLate} ක කාලයක් ප්‍රමාද වී ඇත*.\n\n` +
          `⚖️ ගිවිසුම් කොන්දේසි ප්‍රකාරව අවසන් දැනුම්දීම:\n` +
          `1. දින 14 ඉක්මවීම නිසා රු. 1,200/- ක දඩය සහ මාසික අධිභාර එක්වෙමින් පවතී.\n` +
          `2. පැය 24 ක් ඇතුළත මෙම මුදල නොගෙවුවහොත්, අප පද්ධතිය මඟින් දුරකථනය දුරස්ථව ලොක් කර (Remote Lock) ක්‍රියා විරහිත කරනු ලැබේ.\n` +
          `3. දුරකථනය ලොක් වූ පසු යළි අන්ලොක් කිරීමට දින 15ක් ගතවන අතර, ආයතනය සන්තකයට ගැනීම හෝ පොලිස්/නීතිමය ක්‍රියාමාර්ග ගනු ලැබේ.\n\n` +
          `වහාම අප හා සම්බන්ධ වී මුදල් ගෙවා අවසන් කරන්න:\n` +
          `📞 Hotlines: 0752 335 533 / 0753 028 100 / 0768 364 413\n` +
          `${shopName}`;
      } else if (templateType === 'bank') {
        msg = `🏢 *METHMI MOBILE (PVT) LTD*\n` +
          `(Mutur • Serunuwara • Periyapalam)\n` +
          `---------------------------------\n` +
          `ආයුබෝවන් ${credit.customerName},\n\n` +
          `ඔබගේ ${model} (IMEI: ${imei}) දුරකථනය සඳහා ගෙවීමට ඇති ණය ශේෂය: *${balDue}* (නියමිත දිනය: ${dueDate}).` +
          bankDetailsSi + `\n\n` +
          `📞 විමසීම්: 0752 335 533 / 0753 028 100\n` +
          `${shopName}`;
      } else {
        // friendly
        msg = `🏢 *METHMI MOBILE (PVT) LTD*\n` +
          `(Mutur • Serunuwara • Periyapalam)\n` +
          `---------------------------------\n` +
          `ආයුබෝවන් ${credit.customerName} මහතා/මිය,\n\n` +
          `ඔබ අප ${shopName} ආයතනයෙන් ලබාගත් ${model} (IMEI: ${imei}) දුරකථනය සඳහා ගෙවීමට ඇති මූලික ගෙවීම් හිඟ ශේෂය *${balDue}* වේ.\n\n` +
          `📅 *නියමිත දිනය:* ${dueDate}\n\n` +
          `කරුණාකර නියමිත දිනට පෙර මෙම මුදල අප ආයතනය වෙත පැමිණ හෝ බැංකු තැන්පතුවක් මඟින් ගෙවා අවසන් කිරීමට කාරුණික වන්න.\n\n` +
          `📞 විමසීම්: 0752 335 533 / 0753 028 100\n` +
          `ස්තූතියි! - ${shopName}`;
      }
    }

    return msg;
  },

  generateDevicePaymentReceiptText(credit, targetPayment, lang, shopName) {
    const isSettled = credit.balanceDue <= 0.01 || credit.status === 'settled';
    const totalPaid = (credit.downPayment || 0) + (credit.payments ? credit.payments.reduce((s, p) => s + (parseFloat(p.amount) || 0), 0) : 0);
    const payAmt = targetPayment ? (parseFloat(targetPayment.amount) || 0) : (isSettled ? totalPaid : (credit.downPayment || 0));
    const payDate = targetPayment ? targetPayment.date : (credit.agreementDate || DB.getTodayDate());
    const payNote = targetPayment ? (targetPayment.note || (isSettled ? 'Full Settlement Payment' : 'Cash in Shop')) : (isSettled ? 'Full Settlement' : 'Initial Down Payment');
    const cashier = targetPayment ? (targetPayment.cashier || 'Staff') : 'Cashier';
    const receiptNum = targetPayment ? targetPayment.id.replace('pay_', 'REC-') : 'REC-' + credit.id.slice(-6).toUpperCase();

    if (lang === 'ta') {
      return `🏢 *METHMI MOBILE (PVT) LTD*\n` +
        `(Reg BR: PV-00352350 | Web: methmimobile.com)\n` +
        `${isSettled ? '🎉 *அதிகாரபூர்வ முழு தீர்வு ரசீது (FULL SETTLEMENT RECEIPT)*' : '🧾 *அதிகாரபூர்வ கட்டண ரசீது (PAYMENT RECEIPT)*'}\n` +
        `=================================\n` +
        `📄 ரசீது இல: #${receiptNum}\n` +
        `📅 திகதி: ${payDate}\n` +
        `🏪 கிளை: ${shopName}\n` +
        `👤 பணியாளர்: ${cashier}\n` +
        `---------------------------------\n` +
        `👤 *வாடிக்கையாளர்:* ${credit.customerName}\n` +
        `📱 *தொலைபேசி மாடல்:* ${credit.phoneModel}\n` +
        `🔢 *IMEI:* ${credit.imeiNumber || 'N/A'}\n` +
        `📞 *தொலைபேசி இல:* ${credit.primaryPhone}\n` +
        `---------------------------------\n` +
        `💵 *கட்டண விபரம் (PAYMENT DETAILS):*\n` +
        `• சாதனத்தின் மொத்த விலை: ${DB.formatCurrency(credit.totalPrice)}\n` +
        `• இப்போது செலுத்திய தொகை: *${DB.formatCurrency(payAmt)}*\n` +
        `• குறிப்பு: ${payNote}\n` +
        `=================================\n` +
        `📊 *கணக்கு நிலை (ACCOUNT BALANCE):*\n` +
        `• இதுவரை செலுத்திய மொத்தத் தொகை: *${DB.formatCurrency(totalPaid)}*\n` +
        `👉 *மீதி நிலுவைத் தொகை: ${isSettled ? 'Rs. 0.00' : DB.formatCurrency(credit.balanceDue)}*\n` +
        `🌟 நிலை: ${isSettled ? '✅ முழுமையாக தீர்க்கப்பட்டது (FULLY SETTLED)' : '⏳ தவணை நிலுவை உள்ளது (ACTIVE LOAN)'}\n` +
        `=================================\n` +
        `${isSettled ? '🎉 வாழ்த்துக்கள்! உங்கள் கடன் முழுமையாக செலுத்தி முடிக்கப்பட்டுள்ளது. மெத்மி மொபைலுடன் இணைந்திருப்பதற்கு நன்றி!\n=================================\n' : 'நன்றி! உங்கள் கொடுப்பனவு வெற்றிகரமாக பெறப்பட்டது.\n=================================\n'}` +
        `📞 Hotlines: 0752 335 533 / 0753 028 100 / 0768 364 413\n` +
        `Mutur • Serunuwara • Periyapalam`;
    } else if (lang === 'en') {
      return `🏢 *METHMI MOBILE (PVT) LTD*\n` +
        `(Reg BR: PV-00352350 | Web: methmimobile.com)\n` +
        `${isSettled ? '🎉 *OFFICIAL FULL SETTLEMENT RECEIPT*' : '🧾 *OFFICIAL PAYMENT RECEIPT*'}\n` +
        `=================================\n` +
        `📄 Receipt No: #${receiptNum}\n` +
        `📅 Date: ${payDate}\n` +
        `🏪 Branch: ${shopName}\n` +
        `👤 Staff: ${cashier}\n` +
        `---------------------------------\n` +
        `👤 *Customer:* ${credit.customerName}\n` +
        `📱 *Device Model:* ${credit.phoneModel}\n` +
        `🔢 *IMEI:* ${credit.imeiNumber || 'N/A'}\n` +
        `📞 *Phone:* ${credit.primaryPhone}\n` +
        `---------------------------------\n` +
        `💵 *PAYMENT SUMMARY:*\n` +
        `• Total Agreed Price: ${DB.formatCurrency(credit.totalPrice)}\n` +
        `• Amount Paid: *${DB.formatCurrency(payAmt)}*\n` +
        `• Payment Note: ${payNote}\n` +
        `=================================\n` +
        `📊 *ACCOUNT STATUS:*\n` +
        `• Total Paid to Date: *${DB.formatCurrency(totalPaid)}*\n` +
        `👉 *Remaining Balance: ${isSettled ? 'Rs. 0.00' : DB.formatCurrency(credit.balanceDue)}*\n` +
        `🌟 STATUS: ${isSettled ? '✅ FULLY SETTLED & CLEARED' : '⏳ ACTIVE INSTALLMENT BALANCE'}\n` +
        `=================================\n` +
        `${isSettled ? '🎉 Congratulations! Your device credit loan is fully settled & cleared. Thank you for choosing Methmi Mobile!\n=================================\n' : 'Thank you! Your payment has been received successfully.\n=================================\n'}` +
        `📞 Hotlines: 0752 335 533 / 0753 028 100 / 0768 364 413\n` +
        `Mutur • Serunuwara • Periyapalam`;
    } else {
      // Sinhala
      return `🏢 *METHMI MOBILE (PVT) LTD*\n` +
        `(Reg BR: PV-00352350 | Web: methmimobile.com)\n` +
        `${isSettled ? '🎉 *නිල සම්පූර්ණ පියවීම් රිසිට්පත (FULL SETTLEMENT RECEIPT)*' : '🧾 *නිල ගෙවීම් රිසිට්පත (OFFICIAL PAYMENT RECEIPT)*'}\n` +
        `=================================\n` +
        `📄 රිසිට්පත් අංකය: #${receiptNum}\n` +
        `📅 දිනය: ${payDate}\n` +
        `🏪 ශාඛාව: ${shopName}\n` +
        `👤 සේවක: ${cashier}\n` +
        `---------------------------------\n` +
        `👤 *පාරිභෝගිකයා:* ${credit.customerName}\n` +
        `📱 *දුරකථන මාදිලිය:* ${credit.phoneModel}\n` +
        `🔢 *IMEI:* ${credit.imeiNumber || 'N/A'}\n` +
        `📞 *දුරකථන අංකය:* ${credit.primaryPhone}\n` +
        `---------------------------------\n` +
        `💵 *ගෙවීම් විස්තර (PAYMENT DETAILS):*\n` +
        `• එකඟ වූ මුළු මිල: ${DB.formatCurrency(credit.totalPrice)}\n` +
        `• දැන් ගෙවූ මුදල: *${DB.formatCurrency(payAmt)}*\n` +
        `• ගෙවීම් සටහන: ${payNote}\n` +
        `=================================\n` +
        `📊 *ගිණුම් තත්ත්වය (ACCOUNT BALANCE):*\n` +
        `• මෙතෙක් ගෙවූ මුළු මුදල: *${DB.formatCurrency(totalPaid)}*\n` +
        `👉 *ඉතිරි හිඟ ශේෂය (Balance Due): ${isSettled ? 'Rs. 0.00' : DB.formatCurrency(credit.balanceDue)}*\n` +
        `🌟 තත්ත්වය: ${isSettled ? '✅ ණය මුදල සම්පූර්ණයෙන් පියවා අවසන් (FULLY SETTLED)' : '⏳ සක්‍රිය ණය ශේෂයක් පවතී (ACTIVE LOAN)'}\n` +
        `=================================\n` +
        `${isSettled ? '🎉 සුබ පැතුම්! ඔබගේ දුරකථන ණය මුදල සම්පූර්ණයෙන්ම ගෙවා අවසන් කර ඇත. මෙත්මි මොබයිල් ආයතනය කෙරෙහි තැබූ විශ්වාසයට ස්තූතියි!\n=================================\n' : 'ස්තූතියි! ඔබගේ ගෙවීම සාර්ථකව සටහන් විය.\n=================================\n'}` +
        `📞 Hotlines: 0752 335 533 / 0753 028 100 / 0768 364 413\n` +
        `Mutur • Serunuwara • Periyapalam`;
    }
  },

  openDevicePaymentReceiptModal(creditId, paymentId = null, selectedLang = null) {
    const credit = DB.getDeviceCredits().find(c => c.id === creditId);
    if (!credit) return;

    let targetPayment = null;
    if (paymentId && credit.payments && credit.payments.length > 0) {
      targetPayment = credit.payments.find(p => p.id === paymentId);
    }
    if (!targetPayment && credit.payments && credit.payments.length > 0) {
      targetPayment = credit.payments[credit.payments.length - 1];
    }

    const currentLang = selectedLang || credit.agreementLanguage || I18N.currentLang || 'si';

    const shop = DB.getShop(credit.shopId);
    const shopName = shop ? shop.name : 'Methmi Mobile';

    const isSettled = credit.balanceDue <= 0.01 || credit.status === 'settled';
    const totalPaid = (credit.downPayment || 0) + (credit.payments ? credit.payments.reduce((s, p) => s + (parseFloat(p.amount) || 0), 0) : 0);
    const payAmt = targetPayment ? (parseFloat(targetPayment.amount) || 0) : (isSettled ? totalPaid : (credit.downPayment || 0));

    const generatedMsg = this.generateDevicePaymentReceiptText(credit, targetPayment, currentLang, shopName);

    // Format phone
    let rawPhone = credit.primaryPhone || '';
    let phone = rawPhone.replace(/\D/g, '');
    if (phone.startsWith('0')) {
      phone = '94' + phone.substring(1);
    } else if (phone && !phone.startsWith('94')) {
      phone = '94' + phone;
    }

    const isSi = I18N.currentLang === 'si';

    // Build installment options if customer has multiple payments
    const paymentsList = credit.payments || [];
    let paymentSelectHtml = '';
    if (paymentsList.length > 0) {
      paymentSelectHtml = `
        <div style="margin-bottom:10px;">
          <label class="form-label" style="font-size:0.78rem; font-weight:700; text-transform:uppercase; color:var(--text-muted); margin-bottom:4px; display:block;">
            ${isSi ? 'රිසිට්පත් වර්ගය / වාරිකය තෝරන්න (Select Receipt Target):' : 'Select Receipt Target:'}
          </label>
          <select class="form-select" id="receiptPaymentSelect" onchange="App.openDevicePaymentReceiptModal('${credit.id}', this.value, '${currentLang}')" style="font-size:0.85rem; padding:6px 10px; font-weight:700;">
            ${isSettled ? `<option value="" ${!paymentId ? 'selected' : ''}>🎉 සම්පූර්ණ පියවීම් රිසිට්පත (Full Settlement - Rs. 0.00 Balance)</option>` : ''}
            ${paymentsList.map((p, idx) => `
              <option value="${p.id}" ${paymentId === p.id ? 'selected' : ''}>
                💵 ${idx + 1} වන ගෙවීම: ${DB.formatCurrency(p.amount)} (${p.date}) - ${p.note || 'Installment'}
              </option>
            `).join('')}
            ${!isSettled && credit.downPayment ? `<option value="" ${!paymentId ? 'selected' : ''}>💵 මූලික ගෙවීම (Down Payment: ${DB.formatCurrency(credit.downPayment)})</option>` : ''}
          </select>
        </div>
      `;
    }

    const bodyHtml = `
      <div style="display:flex; flex-direction:column; gap:14px;">
        <!-- Customer & Receipt Overview Header -->
        <div style="background:var(--bg-glass-card); padding:12px 14px; border-radius:var(--radius-sm); border:1px solid var(--border-glass);">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:8px;">
            <div>
              <div style="font-weight:800; font-size:1.05rem; color:var(--text-primary); display:flex; align-items:center; gap:6px;">
                <span>👤 ${credit.customerName}</span>
                <span class="branch-pill-badge" style="font-size:0.75rem;">🏪 ${shopName}</span>
                ${isSettled 
                  ? `<span style="background:rgba(16,185,129,0.2); color:var(--accent-green); border:1px solid rgba(16,185,129,0.4); padding:2px 8px; border-radius:12px; font-size:0.72rem; font-weight:800;">🎉 FULLY SETTLED</span>` 
                  : `<span style="background:rgba(245,158,11,0.2); color:var(--accent-gold); border:1px solid rgba(245,158,11,0.4); padding:2px 8px; border-radius:12px; font-size:0.72rem; font-weight:800;">⏳ ACTIVE LOAN</span>`}
              </div>
              <div style="font-size:0.83rem; color:var(--text-secondary); margin-top:2px;">
                📱 ${credit.phoneModel} | IMEI: <code>${credit.imeiNumber || 'N/A'}</code>
              </div>
            </div>
            <div style="text-align:right;">
              <div style="font-size:0.72rem; text-transform:uppercase; color:var(--text-muted); font-weight:700;">Receipt Amount</div>
              <div style="font-size:1.3rem; font-weight:900; color:var(--accent-green);">${DB.formatCurrency(payAmt)}</div>
              <div style="font-size:0.78rem; font-weight:700; color:${isSettled ? 'var(--accent-green)' : 'var(--accent-red)'};">
                ${isSettled ? (isSi ? '✅ සම්පූර්ණ ණය පියවා අවසන්' : '✅ Fully Settled (Rs. 0.00)') : `${isSi ? 'ඉතිරි ශේෂය' : 'Balance Due'}: ${DB.formatCurrency(credit.balanceDue)}`}
              </div>
            </div>
          </div>
        </div>

        ${paymentSelectHtml}

        <!-- Language Switcher & WhatsApp Recipient Phone -->
        <div style="background:rgba(255,255,255,0.03); padding:10px 14px; border-radius:var(--radius-sm); border:1px solid rgba(255,255,255,0.08); display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
          <div style="display:flex; align-items:center; gap:8px;">
            <span style="font-size:0.82rem; font-weight:800; color:var(--accent-gold); display:flex; align-items:center; gap:4px;">
              <span>🌐</span> <span>${isSi ? 'රිසිට්පත් භාෂාව (Language):' : 'Receipt Language:'}</span>
            </span>
            <div class="tab-pills" style="gap:4px;">
              <button type="button" class="tab-pill ${currentLang === 'si' ? 'active' : ''}" style="padding:5px 12px; font-size:0.8rem; font-weight:700;" onclick="App.openDevicePaymentReceiptModal('${credit.id}', '${paymentId || ''}', 'si')">
                🇱🇰 සිංහල
              </button>
              <button type="button" class="tab-pill ${currentLang === 'ta' ? 'active' : ''}" style="padding:5px 12px; font-size:0.8rem; font-weight:700;" onclick="App.openDevicePaymentReceiptModal('${credit.id}', '${paymentId || ''}', 'ta')">
                🇮🇳 தமிழ்
              </button>
              <button type="button" class="tab-pill ${currentLang === 'en' ? 'active' : ''}" style="padding:5px 12px; font-size:0.8rem; font-weight:700;" onclick="App.openDevicePaymentReceiptModal('${credit.id}', '${paymentId || ''}', 'en')">
                🌐 English
              </button>
            </div>
          </div>
          <div style="display:flex; align-items:center; gap:6px;">
            <span style="font-size:0.78rem; font-weight:700; color:var(--text-muted);">WhatsApp:</span>
            <input type="text" id="waReceiptPhone" class="form-input" value="${phone}" style="width:140px; padding:4px 8px; font-size:0.85rem; font-family:monospace; font-weight:700; text-align:center;">
          </div>
        </div>

        <!-- Editable Message Preview Area -->
        <div>
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
            <label class="form-label" style="font-size:0.78rem; font-weight:700; text-transform:uppercase; color:var(--text-muted); margin-bottom:0;">
              ${isSi ? 'රිසිට්පත පෙරදසුන (WhatsApp Receipt Preview):' : 'WhatsApp Receipt Preview (Editable):'}
            </label>
            <button type="button" class="btn btn-xs btn-ghost" onclick="App.copyDevicePaymentReceiptText()" style="font-size:0.72rem; padding:2px 8px;">
              📋 ${isSi ? 'පිටපත් කරගන්න (Copy)' : 'Copy Receipt'}
            </button>
          </div>
          <textarea id="waReceiptTextPreview" class="form-input" rows="9" style="width:100%; font-family:monospace; font-size:0.83rem; line-height:1.45; background:var(--bg-glass); border:1px solid var(--border-glass); border-radius:var(--radius-sm); resize:vertical;">${generatedMsg}</textarea>
        </div>

        <!-- Direct 1-Click Multi-Language Send Buttons -->
        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(130px, 1fr)); gap:6px;">
          <button type="button" class="btn btn-sm btn-ghost" onclick="App.dispatchDevicePaymentReceiptWhatsApp('si', '${credit.id}', '${paymentId || ''}')" style="border:1px solid rgba(255,255,255,0.2); font-weight:700; font-size:0.78rem; padding:6px;">
            🇱🇰 සිංහලෙන් යවන්න
          </button>
          <button type="button" class="btn btn-sm btn-ghost" onclick="App.dispatchDevicePaymentReceiptWhatsApp('ta', '${credit.id}', '${paymentId || ''}')" style="border:1px solid rgba(255,255,255,0.2); font-weight:700; font-size:0.78rem; padding:6px;">
            🇮🇳 தமிழில் அனுப்பவும்
          </button>
          <button type="button" class="btn btn-sm btn-ghost" onclick="App.dispatchDevicePaymentReceiptWhatsApp('en', '${credit.id}', '${paymentId || ''}')" style="border:1px solid rgba(255,255,255,0.2); font-weight:700; font-size:0.78rem; padding:6px;">
            🌐 Send in English
          </button>
        </div>

        <!-- Action Buttons -->
        <div style="display:flex; gap:10px; padding-top:10px; border-top:1px solid rgba(255,255,255,0.1);">
          <button type="button" class="btn btn-ghost" onclick="App.closeModal()" style="flex:1; padding:12px; font-weight:700;">
            ${isSi ? 'වසන්න (Close)' : 'Close'}
          </button>
          <button type="button" class="btn btn-success" onclick="App.dispatchDevicePaymentReceiptWhatsApp()" style="flex:2; padding:12px; font-weight:800; font-size:1.02rem; background:linear-gradient(135deg, #16a34a 0%, #15803d 100%); color:#fff; border:none; border-radius:var(--radius-sm); box-shadow:0 4px 15px rgba(22,163,74,0.4); display:flex; align-items:center; justify-content:center; gap:8px; cursor:pointer;">
            <span>📲</span> <span>${isSi ? 'WhatsApp මඟින් රිසිට්පත යවන්න' : 'Send Receipt via WhatsApp'}</span>
          </button>
        </div>
      </div>
    `;

    this.showModal(
      `🧾 Official Payment Receipt - ${credit.customerName}`,
      bodyHtml,
      [
        { text: isSi ? 'වසන්න' : 'Close', class: 'btn-ghost', onClick: () => this.closeModal() }
      ]
    );
  },

  copyDevicePaymentReceiptText() {
    const textarea = document.getElementById('waReceiptTextPreview');
    if (!textarea) return;
    navigator.clipboard.writeText(textarea.value).then(() => {
      this.showToast(I18N.currentLang === 'si' ? '✅ රිසිට්පත පිටපත් විය!' : '✅ Receipt copied to clipboard!', 'info');
    }).catch(() => {
      textarea.select();
      document.execCommand('copy');
      this.showToast(I18N.currentLang === 'si' ? '✅ රිසිට්පත පිටපත් විය!' : '✅ Receipt copied!', 'info');
    });
  },

  dispatchDevicePaymentReceiptWhatsApp(targetLang = null, creditId = null, paymentId = null) {
    let msgText = '';
    if (targetLang && creditId) {
      const credit = DB.getDeviceCredits().find(c => c.id === creditId);
      if (credit) {
        let targetPayment = null;
        if (paymentId && credit.payments && credit.payments.length > 0) {
          targetPayment = credit.payments.find(p => p.id === paymentId);
        }
        if (!targetPayment && credit.payments && credit.payments.length > 0) {
          targetPayment = credit.payments[credit.payments.length - 1];
        }
        const shop = DB.getShop(credit.shopId);
        msgText = this.generateDevicePaymentReceiptText(credit, targetPayment, targetLang, shop ? shop.name : 'Methmi Mobile');
      }
    }
    if (!msgText) {
      msgText = document.getElementById('waReceiptTextPreview')?.value || '';
    }

    const phoneInput = document.getElementById('waReceiptPhone');
    let rawPhone = phoneInput ? phoneInput.value.trim() : '';
    let phone = rawPhone.replace(/\D/g, '');
    if (phone.startsWith('0')) {
      phone = '94' + phone.substring(1);
    } else if (phone && !phone.startsWith('94')) {
      phone = '94' + phone;
    }

    if (!phone) {
      this.showToast(I18N.currentLang === 'si' ? 'කරුණාකර වලංගු WhatsApp අංකයක් ඇතුළත් කරන්න' : 'Please enter a valid WhatsApp number', 'error');
      return;
    }

    const waUrl = `https://wa.me/${phone}?text=${encodeURIComponent(msgText)}`;
    window.open(waUrl, '_blank');
    this.closeModal();
  },

  sendDevicePaymentReceipt(creditId, paymentId = null, lang = null) {
    if (!lang) {
      this.openDevicePaymentReceiptModal(creditId, paymentId);
      return;
    }
    this.dispatchDevicePaymentReceiptWhatsApp(lang, creditId, paymentId);
  },

  isTorchOn: false,

  openImeiScannerModal(targetInputId = null) {
    const isSi = I18N.currentLang === 'si';
    const bodyHtml = `
      <div style="display:flex; flex-direction:column; gap:12px; text-align:center;">
        <div style="font-size:0.83rem; color:var(--text-secondary); line-height:1.4;">
          ${isSi ? 'දුරකථන පෙට්ටියේ හෝ ස්ටිකරයේ ඇති IMEI 1 බාර්කෝඩ් එක කැමරා තිරයේ ඕනෑම තැනකට පෙන්වන්න (ස්වයංක්‍රීයව ෆෝකස් වී IMEI 1 තෝරාගනී):' : 'Point camera anywhere at the phone box label. Continuous auto-focus is active and IMEI 1 will be selected automatically:'}
        </div>

        <div class="scanner-container" id="scannerVideoContainer" onclick="App.refocusScanner()" title="Tap anywhere to refocus camera">
          <video id="imeiScannerVideo" class="scanner-video" playsinline muted autoplay></video>
          <div class="scanner-overlay">
            <div class="scanner-corner tl"></div>
            <div class="scanner-corner tr"></div>
            <div class="scanner-corner bl"></div>
            <div class="scanner-corner br"></div>
            <div class="scanner-laser"></div>
            <div class="scanner-status-pill">🎯 Auto-Focus Active • IMEI 1 Priority</div>
          </div>
          <button type="button" id="scannerTorchBtn" class="scanner-torch-btn" onclick="event.stopPropagation(); App.toggleScannerTorch()" style="display:none;">
            💡 Torch
          </button>
        </div>

        <div style="display:flex; gap:8px;">
          <input type="text" id="manualImeiInput" class="form-input" placeholder="Type or scan 15-digit IMEI directly..." autofocus style="font-size:1.05rem; font-family:monospace; text-align:center;">
          <button type="button" class="btn btn-primary" onclick="App.applyManualImei('${targetInputId || ''}')">Apply</button>
        </div>
      </div>
    `;

    // v72: when the scan is for a field INSIDE an open form (Add Device Credit, Add Stock...),
    // open the scanner ON TOP of that form (sub-modal). Previously the scanner replaced the
    // form, so the camera "closed" everything and the staff had to start again.
    const mainOverlay = document.getElementById('modalOverlay');
    const mainBody = document.getElementById('modalBody');
    const targetEl = targetInputId ? document.getElementById(targetInputId) : null;
    this._scannerStacked = !!(targetEl && mainOverlay && mainOverlay.classList.contains('active') &&
      mainBody && mainBody.contains(targetEl) && document.getElementById('subModalOverlay'));
    const scanTitle = '📷 ' + (isSi ? 'IMEI 1 බාර්කෝඩ් ස්කෑනරය' : 'IMEI 1 Barcode Scanner');
    const scanActions = [
      { text: isSi ? '↩️ ආපසු පෝරමයට (Back to Form)' : (this._scannerStacked ? '↩️ Back to Form' : 'Cancel'), class: 'btn-ghost', onClick: () => this._closeImeiScanner() }
    ];
    if (this._scannerStacked) {
      this.showSubModal(scanTitle, bodyHtml, scanActions);
    } else {
      this.showModal(scanTitle, bodyHtml, scanActions);
    }

    // Enter key listener on manual input
    setTimeout(() => {
      const inp = document.getElementById('manualImeiInput');
      if (inp) {
        inp.focus();
        inp.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            this.applyManualImei(targetInputId);
          }
        });
      }
    }, 200);

    this.startImeiCamera(targetInputId);
  },

  scannerStream: null,
  scannerInterval: null,
  _scannerStacked: false,

  // v72: close ONLY the scanner (the form underneath stays open with everything typed)
  _closeImeiScanner() {
    this.stopImeiCamera();
    if (this._scannerStacked) {
      this._scannerStacked = false;
      this.closeSubModal();
    } else {
      this.closeModal();
    }
  },

  async startImeiCamera(targetInputId) {
    const video = document.getElementById('imeiScannerVideo');
    if (!video || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;

    this.isTorchOn = false;

    try {
      const constraints = {
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920, min: 1280 },
          height: { ideal: 1080, min: 720 },
          aspectRatio: { ideal: 16 / 9 }, // v74: landscape picture
          advanced: [
            { focusMode: 'continuous' },
            { exposureMode: 'continuous' }
          ]
        }
      };

      const attempts = [
        constraints,
        { video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 }, aspectRatio: { ideal: 16 / 9 } } },
        { video: { facingMode: 'environment' } },
        { video: true }
      ];
      let lastErr = null;
      this.scannerStream = null;
      for (const c of attempts) {
        try { this.scannerStream = await navigator.mediaDevices.getUserMedia(c); break; }
        catch (e) {
          lastErr = e;
          if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) break;
        }
      }
      if (!this.scannerStream) throw lastErr || new Error('No camera');
      // scanner closed while the permission prompt was showing -> release the camera
      if (!document.getElementById('imeiScannerVideo')) { this.stopImeiCamera(); return; }
      video.srcObject = this.scannerStream;
      await video.play();

      // Apply continuous auto-focus & detect torch capability
      const track = this.scannerStream.getVideoTracks()[0];
      if (track) {
        const caps = track.getCapabilities ? track.getCapabilities() : {};
        const adv = {};
        if (caps.focusMode && caps.focusMode.includes('continuous')) {
          adv.focusMode = 'continuous';
        }
        if (caps.exposureMode && caps.exposureMode.includes('continuous')) {
          adv.exposureMode = 'continuous';
        }
        if (Object.keys(adv).length > 0 && track.applyConstraints) {
          try { await track.applyConstraints({ advanced: [adv] }); } catch (e) {}
        }
        if (caps.torch) {
          const torchBtn = document.getElementById('scannerTorchBtn');
          if (torchBtn) torchBtn.style.display = 'inline-flex';
        }
      }

      // Barcode detection with strict IMEI 1 priority
      let nativeDetector = null;
      if ('BarcodeDetector' in window) {
        try {
          const fmts = window.BarcodeDetector.getSupportedFormats ? await window.BarcodeDetector.getSupportedFormats() : ['code_128'];
          if (fmts.includes('code_128')) nativeDetector = true;
        } catch (e) { nativeDetector = null; }
      }
      if (!nativeDetector) {
        // v73: iPhone Safari / desktop browsers have no built-in reader -> use our own Code-128 reader
        const pill = document.querySelector('#scannerVideoContainer .scanner-status-pill');
        if (pill) pill.textContent = I18N.currentLang === 'si' ? '🎯 IMEI බාර්කෝඩ් එක කොටුව තුළට තියන්න (ස්වයංක්‍රීය කියවීම)' : '🎯 Hold the IMEI barcode inside the frame (auto read)';
        this._startJsBarcodeLoop(video, targetInputId);
      }
      if (nativeDetector) {
        const detector = new window.BarcodeDetector({
          formats: ['code_128', 'code_39', 'ean_13', 'itf', 'qr_code', 'upc_a', 'upc_e']
        });

        this.scannerInterval = setInterval(async () => {
          try {
            const barcodes = await detector.detect(video);
            if (barcodes && barcodes.length > 0) {
              const candidates = [];

              for (const b of barcodes) {
                const raw = (b.rawValue || '').trim();
                if (!raw) continue;

                // Extract all sequences of 15 digits
                const match15 = raw.match(/\b\d{15}\b/);
                const digits = raw.replace(/\D/g, '');

                // Calculate vertical position (y coordinate)
                let yPos = 99999;
                if (b.boundingBox && typeof b.boundingBox.top === 'number') {
                  yPos = b.boundingBox.top;
                } else if (b.cornerPoints && b.cornerPoints.length > 0 && typeof b.cornerPoints[0].y === 'number') {
                  yPos = b.cornerPoints[0].y;
                }

                const isExplicitImei1 = /imei\s*1\b|imei1\b|meid1\b/i.test(raw);
                const isExplicitImei2 = /imei\s*2\b|imei2\b|meid2\b/i.test(raw);

                candidates.push({
                  raw,
                  digits,
                  imei15: digits.length === 15 ? digits : (match15 ? match15[0] : null),
                  yPos,
                  isExplicitImei1,
                  isExplicitImei2
                });
              }

              let bestImei = null;

              // Priority 1: Barcode explicitly labeled IMEI 1
              const explicit1 = candidates.find(c => c.isExplicitImei1 && c.imei15);
              if (explicit1) {
                bestImei = explicit1.imei15;
              }

              // Priority 2: 15-digit barcodes that are NOT labeled IMEI 2
              // On phone box labels, IMEI 1 is ALWAYS printed above IMEI 2 (lowest yPos)
              if (!bestImei) {
                const valid15 = candidates.filter(c => c.imei15 && !c.isExplicitImei2);
                if (valid15.length > 0) {
                  valid15.sort((a, b) => a.yPos - b.yPos);
                  bestImei = valid15[0].imei15;
                }
              }

              // Priority 3: Any barcode with 15 digits
              if (!bestImei) {
                const any15 = candidates.filter(c => c.imei15);
                if (any15.length > 0) {
                  any15.sort((a, b) => a.yPos - b.yPos);
                  bestImei = any15[0].imei15;
                }
              }

              // Priority 4: If no 15-digit barcode, check for standard barcodes >= 10 digits
              if (!bestImei) {
                const digitsOnly = candidates.filter(c => c.digits && c.digits.length >= 10 && !c.isExplicitImei2);
                if (digitsOnly.length > 0) {
                  digitsOnly.sort((a, b) => a.yPos - b.yPos);
                  bestImei = digitsOnly[0].digits;
                }
              }

              if (bestImei) {
                this.playBeepSound();
                this._closeImeiScanner();
                this.handleScannedImei(bestImei, targetInputId);
              }
            }
          } catch (e) {
            // Frame detection error, continue loop
          }
        }, 180);
      }
    } catch (err) {
      console.warn('Camera access denied or unavailable', err);
      const container = document.getElementById('scannerVideoContainer');
      if (container) {
        container.innerHTML = `<div style="padding:30px 10px; color:var(--text-muted); font-size:0.85rem;">Camera unavailable or permission denied.<br>Please use the manual IMEI box below.</div>`;
      }
    }
  },

  // ----------------------------------------------------------------
  // v73: built-in Code-128 barcode reader (IMEI labels are Code 128).
  // Used when the phone/browser has no BarcodeDetector (iPhone Safari,
  // Windows/Mac desktop browsers), so the camera scan works everywhere.
  // ----------------------------------------------------------------
  _C128: '212222,222122,222221,121223,121322,131222,122213,122312,132212,221213,221312,231212,112232,122132,122231,113222,123122,123221,223211,221132,221231,213212,223112,312131,311222,321122,321221,312212,322112,322211,212123,212321,232121,111323,131123,131321,112313,132113,132311,211313,231113,231311,112133,112331,132131,113123,113321,133121,313121,211331,231131,213113,213311,213131,311123,311321,331121,312113,312311,332111,314111,221411,431111,111224,111422,121124,121421,141122,141221,112214,112412,122114,122411,142112,142211,241211,221114,413111,241112,134111,111242,121142,121241,114212,124112,124211,411212,421112,421211,212141,214121,412121,111143,111341,131141,114113,114311,411113,411311,113141,114131,311141,411131,211412,211214,211232,2331112'.split(','),

  _luhnOk(num) {
    if (!/^\d{15}$/.test(num)) return false;
    let sum = 0;
    for (let i = 0; i < 15; i++) {
      let d = num.charCodeAt(14 - i) - 48;
      if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
      sum += d;
    }
    return sum % 10 === 0;
  },

  // runs: widths of alternating bar/space starting with a BAR. Returns decoded text or null.
  // Symbols are matched on "edge-to-similar-edge" sums (bar+space pairs): these stay correct even
  // when a blurry camera makes every bar look thicker or thinner.
  _c128DecodeRuns(runs, start) {
    const T = this._C128;
    if (!this._C128E) {
      this._C128E = T.map(p => {
        const d = p.split('').map(Number);
        const e = [];
        for (let j = 0; j < d.length - 2; j++) e.push(d[j] + d[j + 1]);
        return { d, e };
      });
    }
    const P = this._C128E;
    const match = (k, n, mods) => {
      if (k + n > runs.length) return { v: -1, err: 99 };
      let tot = 0;
      for (let j = 0; j < n; j++) tot += runs[k + j];
      if (!tot) return { v: -1, err: 99 };
      const unit = tot / mods;
      let best = -1, bestErr = 99;
      const from = n === 7 ? 106 : 0, to = n === 7 ? 106 : 105;
      for (let v = from; v <= to; v++) {
        const pe = P[v].e, pd = P[v].d;
        let e = 0;
        for (let j = 0; j < pe.length; j++) e += Math.abs((runs[k + j] + runs[k + j + 1]) / unit - pe[j]);
        // small weight on single widths to separate patterns with equal edge sums
        let e2 = 0;
        for (let j = 0; j < n; j++) e2 += Math.abs(runs[k + j] / unit - pd[j]);
        const err = e + 0.25 * e2;
        if (err < bestErr) { bestErr = err; best = v; }
      }
      return { v: best, err: bestErr, unit };
    };
    const st = match(start, 6, 11);
    if (st.v < 103 || st.v > 105 || st.err > 2.2) return null;
    // quiet zone before the start symbol (at least ~4 modules of white)
    if (start > 0 && runs[start - 1] < st.unit * 4) return null;
    const vals = [st.v];
    let k = start + 6;
    for (let guard = 0; guard < 60; guard++) {
      const stop = match(k, 7, 13);
      if (stop.v === 106 && stop.err < 2.6) {
        if (vals.length < 3) return null;
        const check = vals.pop();
        let sum = vals[0];
        for (let i = 1; i < vals.length; i++) sum += i * vals[i];
        if (sum % 103 !== check) return null;
        return this._c128Text(vals);
      }
      const sy = match(k, 6, 11);
      if (sy.v < 0 || sy.err > 2.6) return null;
      vals.push(sy.v);
      k += 6;
    }
    return null;
  },

  _c128Text(vals) {
    let set = vals[0] === 103 ? 'A' : vals[0] === 104 ? 'B' : 'C';
    let out = '';
    for (let i = 1; i < vals.length; i++) {
      const v = vals[i];
      if (set === 'C') {
        if (v < 100) out += (v < 10 ? '0' : '') + v;
        else if (v === 100) set = 'B';
        else if (v === 101) set = 'A';
      } else if (set === 'B') {
        if (v < 95) out += String.fromCharCode(v + 32);
        else if (v === 99) set = 'C';
        else if (v === 101) set = 'A';
      } else {
        if (v < 64) out += String.fromCharCode(v + 32);
        else if (v < 96) out += String.fromCharCode(v - 64);
        else if (v === 99) set = 'C';
        else if (v === 100) set = 'B';
      }
    }
    return out;
  },

  // one line of grey values -> decoded strings found on it
  _c128ScanLine(line) {
    const n = line.length;
    if (n < 60) return [];
    // local threshold = middle of min/max in a sliding window
    const win = Math.max(16, Math.round(n / 24));
    const bin = new Uint8Array(n);
    let gmin = 255, gmax = 0;
    for (let i = 0; i < n; i++) { if (line[i] < gmin) gmin = line[i]; if (line[i] > gmax) gmax = line[i]; }
    if (gmax - gmin < 40) return [];
    for (let i = 0; i < n; i++) {
      let lo = 255, hi = 0;
      const a = Math.max(0, i - win), b = Math.min(n - 1, i + win);
      for (let j = a; j <= b; j += 2) { const v = line[j]; if (v < lo) lo = v; if (v > hi) hi = v; }
      const thr = (hi - lo) < 30 ? (gmin + gmax) / 2 : (lo + hi) / 2;
      bin[i] = line[i] < thr ? 1 : 0;
    }
    // run widths from sub-pixel crossings of the local threshold (sharper than counting pixels)
    const thrArr = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let lo = 255, hi = 0;
      const a2 = Math.max(0, i - win), b2 = Math.min(n - 1, i + win);
      for (let j = a2; j <= b2; j += 2) { const v = line[j]; if (v < lo) lo = v; if (v > hi) hi = v; }
      thrArr[i] = (hi - lo) < 30 ? (gmin + gmax) / 2 : (lo + hi) / 2;
    }
    const runs = []; const colors = [];
    let lastX = 0, cur = bin[0];
    for (let i = 1; i < n; i++) {
      if (bin[i] !== cur) {
        const d0 = line[i - 1] - thrArr[i - 1], d1 = line[i] - thrArr[i];
        const f = (d0 - d1) !== 0 ? d0 / (d0 - d1) : 0.5;
        const x = (i - 1) + Math.max(0, Math.min(1, f));
        runs.push(x - lastX); colors.push(cur);
        lastX = x; cur = bin[i];
      }
    }
    runs.push(n - lastX); colors.push(cur);
    const found = [];
    for (let s = 1; s < runs.length - 20; s++) {
      if (colors[s] !== 1) continue;
      const txt = this._c128DecodeRuns(runs, s);
      if (txt) { found.push(txt); }
    }
    return found;
  },

  // Scan a video frame: horizontal lines (+ vertical lines for a sideways box), both directions.
  _c128ScanFrame(video) {
    const vw = video.videoWidth, vh = video.videoHeight;
    if (!vw || !vh) return [];
    if (!this._c128Canvas) this._c128Canvas = document.createElement('canvas');
    const scale = Math.min(1, 1280 / Math.max(vw, vh));
    const w = Math.round(vw * scale), h = Math.round(vh * scale);
    const c = this._c128Canvas;
    if (c.width !== w) c.width = w;
    if (c.height !== h) c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(video, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    const grey = (x, y) => { const i = (y * w + x) * 4; return (data[i] * 3 + data[i + 1] * 6 + data[i + 2]) / 10; };
    // v74: the wide (landscape) box shows only the middle of a tall phone picture -> read what is visible
    let y0 = 0, y1 = h, x0 = 0, x1 = w;
    const box = document.getElementById('scannerVideoContainer');
    if (box) {
      const br = box.getBoundingClientRect();
      if (br.width > 0 && br.height > 0) {
        const boxAR = br.width / br.height, vidAR = w / h;
        if (vidAR < boxAR) { const vis = w / boxAR; y0 = Math.max(0, Math.round((h - vis) / 2)); y1 = Math.min(h, Math.round(y0 + vis)); }
        else if (vidAR > boxAR) { const vis = h * boxAR; x0 = Math.max(0, Math.round((w - vis) / 2)); x1 = Math.min(w, Math.round(x0 + vis)); }
      }
    }
    const vh2 = y1 - y0, vw2 = x1 - x0;
    const results = [];
    const take = (line, pos) => {
      this._c128ScanLine(line).forEach(t => results.push({ text: t, pos }));
      const rev = Array.from(line).reverse();
      this._c128ScanLine(rev).forEach(t => results.push({ text: t, pos }));
    };
    const LINES = 28;
    for (let k = 0; k < LINES; k++) {
      const y = Math.round(y0 + vh2 * (0.08 + 0.84 * k / (LINES - 1)));
      const line = new Float32Array(vw2);
      for (let x = x0; x < x1; x++) line[x - x0] = (grey(x, Math.max(0, y - 1)) + grey(x, y) + grey(x, Math.min(h - 1, y + 1))) / 3;
      take(line, (y - y0) / vh2);
    }
    for (let k = 0; k < 14; k++) {
      const x = Math.round(x0 + vw2 * (0.1 + 0.8 * k / 13));
      const line = new Float32Array(vh2);
      for (let y = y0; y < y1; y++) line[y - y0] = (grey(Math.max(0, x - 1), y) + grey(x, y) + grey(Math.min(w - 1, x + 1), y)) / 3;
      take(line, 1 + (x - x0) / vw2); // vertical lines sort after horizontal ones
    }
    return results;
  },

  _startJsBarcodeLoop(video, targetInputId) {
    const seen = new Map(); // text -> hits
    let busy = false;
    const finish = (imei) => {
      this.playBeepSound();
      this._closeImeiScanner();
      this.handleScannedImei(imei, targetInputId);
    };
    this.scannerInterval = setInterval(() => {
      if (busy || !this.scannerStream) return;
      busy = true;
      try {
        const res = this._c128ScanFrame(video)
          .map(r => ({ ...r, digits: r.text.replace(/\D/g, '') }))
          .filter(r => r.digits.length === 15 && this._luhnOk(r.digits));
        if (!res.length) return;
        const horizontal = res.filter(r => r.pos < 1);
        if (horizontal.length) {
          // box held normally: IMEI 1 is printed ABOVE IMEI 2 -> take the top-most
          horizontal.sort((x, y) => x.pos - y.pos);
          const best = horizontal[0].digits;
          const hits = (seen.get(best) || 0) + horizontal.filter(r => r.digits === best).length;
          seen.set(best, hits);
          if (hits >= 2) finish(best);
          return;
        }
        // box held sideways: we cannot tell which one is on top -> let the staff choose
        const distinct = [...new Set(res.map(r => r.digits))];
        if (distinct.length === 1) {
          const hits = (seen.get(distinct[0]) || 0) + res.length;
          seen.set(distinct[0], hits);
          if (hits >= 2) finish(distinct[0]);
          return;
        }
        clearInterval(this.scannerInterval);
        this.scannerInterval = null;
        this.playBeepSound();
        const isSi = I18N.currentLang === 'si';
        const box = document.getElementById('scannerVideoContainer');
        if (box) {
          const pick = document.createElement('div');
          pick.id = 'imeiPickBox';
          pick.style.cssText = 'position:absolute; inset:0; background:rgba(2,6,23,0.88); display:flex; flex-direction:column; align-items:center; justify-content:center; gap:10px; padding:12px; z-index:5;';
          pick.innerHTML = `<div style="color:#fff; font-weight:700; font-size:0.9rem;">${isSi ? 'IMEI 1 කුමක්දැයි තෝරන්න' : 'Which one is IMEI 1?'}</div>` +
            distinct.slice(0, 3).map(d => `<button type="button" class="btn btn-primary" style="font-family:monospace; font-size:1rem; width:100%; max-width:280px;" data-imei="${d}">${d}</button>`).join('');
          pick.addEventListener('click', (e) => {
            e.stopPropagation();
            const btn = e.target.closest('button[data-imei]');
            if (btn) { this._closeImeiScanner(); this.handleScannedImei(btn.dataset.imei, targetInputId); }
          });
          box.appendChild(pick);
        }
      } catch (e) {} finally { busy = false; }
    }, 220);
  },

  async toggleScannerTorch() {
    if (!this.scannerStream) return;
    const track = this.scannerStream.getVideoTracks()[0];
    if (!track || !track.applyConstraints) return;
    try {
      this.isTorchOn = !this.isTorchOn;
      await track.applyConstraints({
        advanced: [{ torch: this.isTorchOn }]
      });
      const btn = document.getElementById('scannerTorchBtn');
      if (btn) {
        btn.textContent = this.isTorchOn ? '🔦 Torch ON' : '💡 Torch';
        btn.style.background = this.isTorchOn ? 'var(--accent-gold)' : 'rgba(0,0,0,0.75)';
        btn.style.color = this.isTorchOn ? '#000' : '#fff';
      }
    } catch (e) {
      console.warn('Torch toggle failed', e);
    }
  },

  async refocusScanner() {
    if (!this.scannerStream) return;
    const track = this.scannerStream.getVideoTracks()[0];
    if (!track || !track.applyConstraints) return;
    try {
      const caps = track.getCapabilities ? track.getCapabilities() : {};
      if (caps.focusMode && caps.focusMode.includes('continuous')) {
        await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] });
      }
    } catch (e) {}
  },

  stopImeiCamera() {
    if (this.scannerInterval) {
      clearInterval(this.scannerInterval);
      this.scannerInterval = null;
    }
    if (this.scannerStream) {
      this.scannerStream.getTracks().forEach(t => {
        try {
          if (this.isTorchOn && t.applyConstraints) {
            t.applyConstraints({ advanced: [{ torch: false }] }).catch(() => {});
          }
          t.stop();
        } catch (e) {}
      });
      this.scannerStream = null;
    }
    this.isTorchOn = false;
  },

  playBeepSound() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      gain.gain.setValueAtTime(0.15, ctx.currentTime);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.12);
    } catch {
      // Audio not permitted or supported
    }
  },

  applyManualImei(targetInputId) {
    const val = document.getElementById('manualImeiInput')?.value?.trim();
    if (!val) {
      this.showToast('Please enter an IMEI number', 'error');
      return;
    }
    this._closeImeiScanner();
    this.handleScannedImei(val, targetInputId);
  },

  handleScannedImei(code, targetInputId) {
    if (targetInputId) {
      const target = document.getElementById(targetInputId);
      if (target) {
        target.value = code;
        target.dispatchEvent(new Event('input', { bubbles: true }));
        target.dispatchEvent(new Event('change', { bubbles: true }));
        try { target.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {}
        this.showToast(`✅ IMEI applied: ${code}`, 'success');
        return;
      }
      // v72: the form field is not on screen any more -> keep the number, do not jump pages
      this._lastScannedImei = code;
      try { navigator.clipboard && navigator.clipboard.writeText(code).catch(() => {}); } catch (e) {}
      this.showToast(`📋 IMEI: ${code}`, 'info');
      return;
    }

    // Default: Apply to Search in device credits page
    if (this.currentPage !== 'device-credits') {
      this.navigateTo('device-credits');
    }
    const searchInp = document.getElementById('devCreditSearchInput');
    if (searchInp) {
      searchInp.value = code;
      this.setDevCreditFilter('all');
      this.renderDeviceCreditsPage();
      this.showToast(`🔍 Searching for IMEI: ${code}`, 'info');
    }
  },

  promptDeleteDeviceCredit(creditId) {
    const targetCredit = DB.getDeviceCredits().find(c => c.id === creditId);
    const isSi = I18N.currentLang === 'si';
    const fileLabel = targetCredit
      ? `<strong>${targetCredit.customerName || 'Customer'}</strong> (${targetCredit.phoneModel || 'Device'})`
      : (isSi ? 'තෝරාගත් ගිවිසුම' : 'Selected Agreement');

    this.showAdminPasswordModal(
      () => {
        this.runModalActionWithFeedback({
          modalTitle: isSi ? '🗑️ දුරකථන ණය ගිවිසුම මකා දැමීම' : '🗑️ Deleting Agreement',
          loadingIcon: '🗑️',
          accentColor: '#ef4444',
          loadingTitle: isSi ? 'ගිවිසුම මකා දමමින් Cloud වෙතින් ඉවත් කෙරේ...' : 'Deleting Agreement & Restoring Stock...',
          loadingSubtitle: isSi
            ? `${fileLabel} ගේ ගිවිසුම ස්ථිරව ඉවත් කෙරේ...`
            : `Removing agreement for ${fileLabel} across all devices...`,
          loadingStep: isSi ? '☁️ Cloud සමමුහුර්තකරණය හා ලැයිස්තුව යාවත්කාලීන කිරීම...' : '☁️ Syncing deletion & refreshing list...',
          executeFn: async () => {
            try {
              // Restore linked inventory item back to in_stock
              const allInv = DB.getInventory(null);
              const linkedInv = allInv.find(i => i.deviceCreditId === creditId);
              if (linkedInv) {
                DB.updateInventoryItemStatus(linkedInv.id, 'in_stock', { deviceCreditId: null, soldDate: null });
              }

              await Promise.race([
                DB.deleteDeviceCredit(creditId),
                new Promise(resolve => setTimeout(resolve, 3500))
              ]);
            } finally {
              this.updateTopBarBadges();
              // Ensure page auto-replaces immediately with remaining agreements without requiring Ctrl+F5
              const statsAfter = DB.getDeviceCreditStats(this.isBranchCashier() ? this.lockedBranchId : (this.devCreditShopFilter === 'all' ? null : this.devCreditShopFilter));
              const searchValAfter = document.getElementById('devCreditSearchInput')?.value?.trim();
              if (statsAfter.totalAgreements > 0 && searchValAfter) {
                const remainingMatch = DB.getDeviceCredits().filter(c =>
                  (c.customerName && c.customerName.toLowerCase().includes(searchValAfter.toLowerCase())) ||
                  (c.imeiNumber && c.imeiNumber.toLowerCase().includes(searchValAfter.toLowerCase()))
                );
                if (remainingMatch.length === 0) {
                  const inp = document.getElementById('devCreditSearchInput');
                  if (inp) inp.value = '';
                }
              }
              if (this.devCreditActiveFilter === 'settled' && statsAfter.settledCount === 0 && statsAfter.totalAgreements > 0) {
                this.resetDeviceCreditFilters();
              } else {
                this.renderDeviceCreditsPage();
              }
              this.updateDashboardShiftStatusBanner();
            }
          },
          renderSuccessHtml: () => `
            <div style="text-align:center; padding:28px 16px;">
              <div style="font-size:3.5rem; margin-bottom:12px; animation: scalePop 0.4s ease-out;">✅</div>
              <h3 style="font-size:1.3rem; font-weight:800; color:var(--accent-green); margin-bottom:8px;">
                ${isSi ? 'ගිවිසුම සාර්ථකව මකා දමා අවසන්!' : 'Agreement Successfully Deleted!'}
              </h3>
              <p style="font-size:0.88rem; color:var(--text-secondary); margin-bottom:20px;">
                ${isSi ? 'මෙම ගිවිසුම Database සහ Cloud වෙතින් ස්ථිරවම ඉවත් වූ අතර ලැයිස්තුව ස්වයංක්‍රීයව යාවත්කාලීන විය.' : 'Permanently removed from Database & Cloud. List automatically updated.'}
              </p>
              ${targetCredit ? `
                <div style="background:rgba(255,255,255,0.04); border:1px solid rgba(255,255,255,0.1); border-radius:var(--radius-sm); padding:12px 16px; max-width:340px; margin:0 auto 22px auto; text-align:left; font-size:0.85rem;">
                  <div style="display:flex; justify-content:space-between; margin-bottom:4px;">
                    <span style="color:var(--text-muted);">${isSi ? 'පාරිභෝගිකයා:' : 'Customer:'}</span>
                    <strong>${targetCredit.customerName}</strong>
                  </div>
                  <div style="display:flex; justify-content:space-between;">
                    <span style="color:var(--text-muted);">${isSi ? 'දුරකථනය:' : 'Device:'}</span>
                    <span>${targetCredit.phoneModel || 'Mobile Device'}</span>
                  </div>
                </div>
              ` : ''}
              <button type="button" class="btn btn-primary" onclick="App.closeModal(); App.renderDeviceCreditsPage();" style="font-weight:800; padding:10px 26px; font-size:0.95rem;">
                🚀 ${isSi ? 'සම්පූර්ණයි (Done)' : 'Done'}
              </button>
            </div>
          `
        });
      },
      isSi ? '🔐 ෆයිල් එක මකා දැමීමට Admin PIN ඇතුළත් කරන්න' : '🔐 Enter Admin PIN to Delete File',
      {
        forcePin: true,
        grantSession: false,
        subtitle: isSi
          ? `${fileLabel} මකා දැමීම සඳහා Admin PIN අංකය ඇතුළත් කරන්න (සෑම ෆයිල් එකකටම වෙනම PIN අවශ්‍ය වේ):`
          : `Per-file Admin PIN required to delete ${fileLabel}:`
      }
    );
  },

  // ==========================================
  // PHASE 4: MULTI-BRANCH STOCK & INVENTORY CONTROLLER
  // ==========================================
  invShopFilter: 'all',
  invCategoryFilter: 'all',
  invStatusFilter: 'in_stock',

  setInventoryShopFilter(val) {
    if (this.isBranchCashier()) {
      this.invShopFilter = this.lockedBranchId;
    } else {
      this.invShopFilter = val;
    }
    this.renderInventoryPage();
  },

  setInventoryCategoryFilter(val) {
    this.invCategoryFilter = val;
    this.renderInventoryPage();
  },

  setInventoryStatusFilter(val) {
    this.invStatusFilter = val;
    document.querySelectorAll('#invStatusFilterTabs .tab-pill').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-status') === val);
    });
    this.renderInventoryPage();
  },

  renderInventoryPage() {
    const shopFilterEl = document.getElementById('invShopFilter');
    const shops = DB.getShops(false);
    const allShopsList = DB.getShops(true);
    let selectedShopFilter = this.invShopFilter;
    if (this.isBranchCashier()) {
      selectedShopFilter = this.lockedBranchId;
      this.invShopFilter = this.lockedBranchId;
    } else if (!selectedShopFilter) {
      selectedShopFilter = 'all';
      this.invShopFilter = 'all';
    }

    if (shopFilterEl) {
      if (this.isBranchCashier()) {
        const branchShop = DB.getShop(this.lockedBranchId);
        shopFilterEl.innerHTML = `<option value="${this.lockedBranchId}" selected>🏪 ${branchShop ? branchShop.name : 'Branch'} 🔒 [Cashier Terminal]</option>`;
        shopFilterEl.disabled = true;
      } else {
        shopFilterEl.disabled = false;
        shopFilterEl.innerHTML = `<option value="all" ${selectedShopFilter === 'all' ? 'selected' : ''}>🏪 ${I18N.currentLang === 'si' ? 'සියලුම ශාඛා (All Branches)' : 'All Branches'}</option>`;
        shops.forEach(s => {
          const isMain = DB.isMainShop(s.id);
          const opt = document.createElement('option');
          opt.value = s.id;
          opt.textContent = (isMain ? '👑 ' : '🏪 ') + s.name + (isMain ? ' [Super Admin]' : '');
          if (s.id === selectedShopFilter) opt.selected = true;
          shopFilterEl.appendChild(opt);
        });
      }
    }

    const targetShopId = this.isBranchCashier() ? this.lockedBranchId : (selectedShopFilter === 'all' ? null : selectedShopFilter);
    const stats = DB.getInventoryStats(targetShopId);

    // Update KPI cards
    const totalCountEl = document.getElementById('kpiInvTotalCount');
    if (totalCountEl) totalCountEl.textContent = `${stats.totalInStock} ${I18N.currentLang === 'si' ? 'භාණ්ඩ' : 'Items'}`;

    const smartphonesCountEl = document.getElementById('kpiInvSmartphonesCount');
    if (smartphonesCountEl) smartphonesCountEl.textContent = `${stats.smartphonesCount} ${I18N.currentLang === 'si' ? 'ස්මාර්ට්ෆෝන්' : 'Phones'}`;

    const costValEl = document.getElementById('kpiInvCostValue');
    if (costValEl) costValEl.textContent = DB.formatCurrency(stats.totalCostValue);

    const marginEl = document.getElementById('kpiInvPotentialProfit');
    if (marginEl) marginEl.textContent = `${I18N.currentLang === 'si' ? 'අපේක්ෂිත ලාභය' : 'Est Margin'}: ${DB.formatCurrency(stats.potentialProfit)}`;

    const sellingValEl = document.getElementById('kpiInvSellingValue');
    if (sellingValEl) sellingValEl.textContent = DB.formatCurrency(stats.totalSellingValue);

    const routersCountEl = document.getElementById('kpiInvRoutersCount');
    if (routersCountEl) routersCountEl.textContent = `${stats.routersCount} ${I18N.currentLang === 'si' ? 'රවුටර්' : 'Routers'} / ${stats.accessoriesCount} ${I18N.currentLang === 'si' ? 'අමතර' : 'Accs'}`;

    const creditIssuedEl = document.getElementById('kpiInvCreditIssuedCount');
    if (creditIssuedEl) creditIssuedEl.textContent = `${stats.deviceCreditCount} ${I18N.currentLang === 'si' ? 'ණයට දුන්' : 'Credit'}`;

    const soldCountEl = document.getElementById('kpiInvSoldCount');
    if (soldCountEl) soldCountEl.textContent = `${stats.soldCount} ${I18N.currentLang === 'si' ? 'මුදලට විකුණූ' : 'Cash Sold'}`;

    // Update Tab count badges
    const countInStock = document.getElementById('countInvInStock');
    if (countInStock) countInStock.textContent = stats.totalInStock;

    const countCredit = document.getElementById('countInvCredit');
    if (countCredit) countCredit.textContent = stats.deviceCreditCount;

    const countSold = document.getElementById('countInvSold');
    if (countSold) countSold.textContent = stats.soldCount;

    const countAll = document.getElementById('countInvAll');
    if (countAll) countAll.textContent = stats.totalItems;

    // Filter Items
    let items = DB.getInventory(targetShopId);

    // 1. Status Filter
    if (this.invStatusFilter === 'in_stock') {
      items = items.filter(i => i.status === 'in_stock' || !i.status);
    } else if (this.invStatusFilter === 'device_credit') {
      items = items.filter(i => i.status === 'device_credit');
    } else if (this.invStatusFilter === 'sold_cash') {
      items = items.filter(i => i.status === 'sold_cash' || i.status === 'sold');
    }

    // 2. Category Filter
    if (this.invCategoryFilter && this.invCategoryFilter !== 'all') {
      items = items.filter(i => i.category === this.invCategoryFilter);
    }

    // 3. Search query
    const searchVal = document.getElementById('invSearchInput')?.value?.trim().toLowerCase();
    if (searchVal) {
      items = items.filter(i => {
        const iShop = allShopsList.find(s => s.id === i.shopId);
        const sName = (iShop ? iShop.name : '').toLowerCase();
        return (i.brand && i.brand.toLowerCase().includes(searchVal)) ||
               (i.model && i.model.toLowerCase().includes(searchVal)) ||
               (i.imei && i.imei.toLowerCase().includes(searchVal)) ||
               (i.imei2 && i.imei2.toLowerCase().includes(searchVal)) ||
               (i.barcode && i.barcode.toLowerCase().includes(searchVal)) ||
               sName.includes(searchVal);
      });
    }

    const container = document.getElementById('invListContainer');
    if (!container) return;

    if (items.length === 0) {
      container.innerHTML = `
        <div class="empty-state card" style="padding:40px 20px; text-align:center;">
          <div style="font-size:3rem; margin-bottom:12px;">📦</div>
          <div style="font-size:1.1rem; font-weight:700; color:var(--text-primary); margin-bottom:6px;">
            ${searchVal ? (I18N.currentLang === 'si' ? 'ගැලපෙන තොග වාර්තා හමුනොවීය' : 'No matching inventory items found') : (I18N.currentLang === 'si' ? 'තවම තොග සටහන් කර නොමැත' : 'No inventory items recorded yet')}
          </div>
          <div style="font-size:0.85rem; color:var(--text-secondary); margin-bottom:18px;">
            ${I18N.currentLang === 'si' ? 'දුරකථන, රවුටර් හෝ උපාංග තොගයට එක් කිරීමට පහත බොත්තම ඔබන්න' : 'Click the button below to add a phone or accessory to inventory'}
          </div>
          <button type="button" class="btn btn-primary" onclick="App.showAddStockItemModal()">
            <span>📦</span> <span>${I18N.t('btn_add_stock') || '+ Add Stock Item'}</span>
          </button>
        </div>
      `;
      return;
    }

    let cardsHtml = '';
    const categoryIcons = {
      smartphone: '📱',
      featurephone: '📞',
      router: '📡',
      accessory: '🎧',
      sim: '💳'
    };

    items.forEach(item => {
      const foundShop = allShopsList.find(s => s.id === item.shopId);
      const branchName = foundShop ? foundShop.name : (allShopsList.length > 0 ? allShopsList[0].name : 'Main Shop');
      const catIcon = categoryIcons[item.category] || '📦';
      const isPhoneOrRouter = item.category === 'smartphone' || item.category === 'featurephone' || item.category === 'router';
      const isDeviceCredit = item.status === 'device_credit';
      const isSold = item.status === 'sold_cash' || item.status === 'sold';
      const isInStock = item.status === 'in_stock' || !item.status;

      let statusBadgeHtml = '';
      if (isInStock) {
        statusBadgeHtml = `<span class="tally-badge balanced">🟢 In Stock (තිබේ)</span>`;
      } else if (isDeviceCredit) {
        statusBadgeHtml = `<span class="tally-badge excess" style="background:rgba(139,92,246,0.15); color:var(--accent-purple); border:1px solid rgba(139,92,246,0.4);">🤝 Credit Issued</span>`;
      } else if (isSold) {
        statusBadgeHtml = `<span class="tally-badge" style="background:rgba(34,197,94,0.15); color:var(--accent-green); border:1px solid rgba(34,197,94,0.3);">✅ Cash Sold</span>`;
      } else {
        statusBadgeHtml = `<span class="tally-badge shortage">${item.status}</span>`;
      }

      const costPrice = parseFloat(item.costPrice) || 0;
      const sellingPrice = parseFloat(item.sellingPrice) || 0;
      const margin = sellingPrice - costPrice;
      const marginPct = costPrice > 0 ? Math.round((margin / costPrice) * 100) : 0;

      cardsHtml += `
        <div class="card" style="margin-bottom:12px; padding:16px; border:1px solid var(--border-glass); transition:all 0.2s ease;">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:12px;">
            <div style="display:flex; align-items:center; gap:12px;">
              <div style="width:48px; height:48px; border-radius:12px; background:rgba(99,102,241,0.12); border:1px solid rgba(99,102,241,0.3); display:flex; align-items:center; justify-content:center; font-size:1.6rem;">
                ${catIcon}
              </div>
              <div>
                <div style="font-size:1.05rem; font-weight:800; color:var(--text-primary); display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                  <span>${item.brand ? `${item.brand} ` : ''}${item.model || 'Device / Accessory'}</span>
                  <span class="branch-pill-badge">
                    <span>🏪</span> <span>${branchName}</span>
                  </span>
                  ${item.quantity > 1 ? `<span style="font-size:0.75rem; font-weight:800; padding:1px 8px; border-radius:10px; background:rgba(59,130,246,0.15); color:var(--accent-blue); border:1px solid rgba(59,130,246,0.3);">Qty: ${item.quantity}</span>` : ''}
                </div>
                <div style="font-size:0.82rem; color:var(--text-secondary); margin-top:3px; display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                  ${item.imei ? `
                    <span style="font-family:monospace; color:var(--accent-gold); display:inline-flex; align-items:center; gap:4px;">
                      IMEI: <strong>${item.imei}</strong>
                      <button type="button" class="btn btn-xs btn-ghost" onclick="navigator.clipboard.writeText('${item.imei}'); App.showToast('IMEI Copied', 'info');" title="Copy IMEI" style="padding:1px 5px; font-size:0.68rem;">📋</button>
                    </span>
                  ` : ''}
                  ${item.imei2 ? `<span style="font-family:monospace; color:var(--text-muted);">IMEI 2: ${item.imei2}</span>` : ''}
                  ${item.barcode ? `<span style="font-family:monospace; color:var(--text-secondary);">Barcode: <strong>${item.barcode}</strong></span>` : ''}
                  <span style="color:var(--text-muted); font-size:0.75rem;">Added: ${item.dateAdded || item.createdAt?.split('T')[0] || '-'}</span>
                </div>
              </div>
            </div>
            <div>
              ${statusBadgeHtml}
            </div>
          </div>

          <!-- Middle Financials Row -->
          <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(140px, 1fr)); gap:10px; margin-top:12px; background:var(--bg-glass); padding:10px 14px; border-radius:var(--radius-sm); border:1px solid var(--border-glass);">
            <div>
              <div style="font-size:0.7rem; text-transform:uppercase; color:var(--text-muted); font-weight:700;">Cost Price (ගැණුම්)</div>
              <div style="font-size:1.05rem; font-weight:800; color:var(--text-primary); margin-top:2px;">${DB.formatCurrency(costPrice)}</div>
            </div>
            <div>
              <div style="font-size:0.7rem; text-transform:uppercase; color:var(--text-muted); font-weight:700;">Retail Price (විකුණුම්)</div>
              <div style="font-size:1.15rem; font-weight:900; color:var(--accent-green); margin-top:2px;">${DB.formatCurrency(sellingPrice)}</div>
            </div>
            <div>
              <div style="font-size:0.7rem; text-transform:uppercase; color:var(--text-muted); font-weight:700;">Estimated Margin</div>
              <div style="font-size:0.95rem; font-weight:800; color:${margin >= 0 ? 'var(--accent-gold)' : 'var(--accent-red)'}; margin-top:2px;">
                ${DB.formatCurrency(margin)} (${marginPct}%)
              </div>
            </div>
            ${item.transferHistory && item.transferHistory.length > 0 ? `
              <div>
                <div style="font-size:0.7rem; text-transform:uppercase; color:var(--text-muted); font-weight:700;">Transfers</div>
                <div style="font-size:0.82rem; font-weight:700; color:var(--accent-blue); margin-top:2px;">
                  🔄 ${item.transferHistory.length} branch move(s)
                </div>
              </div>
            ` : ''}
          </div>

          <!-- Action Buttons -->
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-top:12px; padding-top:8px; border-top:1px dashed rgba(255,255,255,0.1);">
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              ${isInStock && isPhoneOrRouter ? `
                <button type="button" class="btn btn-sm btn-success" onclick="App.issueDeviceCreditFromStock('${item.id}')" style="font-weight:700; padding:6px 12px; background:linear-gradient(135deg, #0d9488, #059669); color:#fff; border:none;">
                  <span>✍️</span> <span>${I18N.currentLang === 'si' ? 'ණය ගිවිසුමට දෙන්න' : 'Issue on Credit'}</span>
                </button>
              ` : ''}
              ${isInStock ? `
                <button type="button" class="btn btn-sm btn-ghost" onclick="App.showTransferStockModal('${item.id}')" style="border:1px solid rgba(59,130,246,0.35); color:var(--accent-blue); font-weight:700; padding:6px 12px;">
                  <span>🔄</span> <span>${I18N.currentLang === 'si' ? 'ශාඛාවට මාරු කරන්න' : 'Transfer Branch'}</span>
                </button>
                <button type="button" class="btn btn-sm btn-ghost" onclick="App.markStockItemSold('${item.id}')" style="border:1px solid rgba(34,197,94,0.35); color:var(--accent-green); font-weight:700; padding:6px 12px;">
                  <span>💵</span> <span>${I18N.currentLang === 'si' ? 'විකුණන ලදී' : 'Mark Sold'}</span>
                </button>
              ` : ''}
              ${isDeviceCredit && item.deviceCreditId ? `
                <button type="button" class="btn btn-sm btn-ghost" onclick="App.showDeviceCreditDetailsModal('${item.deviceCreditId}')" style="border:1px solid rgba(139,92,246,0.35); color:var(--accent-purple); font-weight:700; padding:6px 12px;">
                  <span>🔍</span> <span>${I18N.currentLang === 'si' ? 'ණය ගිවිසුම බලන්න' : 'View Credit Agreement'}</span>
                </button>
              ` : ''}
            </div>

            <div style="display:flex; gap:6px;">
              <button type="button" class="btn btn-sm btn-ghost" onclick="App.showAddStockItemModal('${item.id}')" title="Edit Item" style="border:1px solid rgba(255,255,255,0.15); padding:6px 10px;">
                <span>✏️</span>
              </button>
              <button type="button" class="btn btn-sm btn-ghost" onclick="App.promptDeleteStockItem('${item.id}')" title="Delete Item" style="border:1px solid rgba(239,68,68,0.3); color:var(--accent-red); padding:6px 10px;">
                <span>🗑️</span>
              </button>
            </div>
          </div>
        </div>
      `;
    });

    container.innerHTML = cardsHtml;
  },

  showAddStockItemModal(itemId = null) {
    const shops = DB.getShops(false);
    const activeShopId = DB.getActiveShopId();
    let existing = null;
    if (itemId) {
      existing = DB.getInventoryItem(itemId);
    }

    const isSi = I18N.currentLang === 'si';
    const brands = ['Samsung', 'Xiaomi / Redmi', 'Apple iPhone', 'Vivo', 'Oppo', 'Realme', 'ZTE', 'Dialog', 'SLT-Mobitel', 'Anker', 'Baseus', 'JBL', 'Other'];

    const bodyHtml = `
      <form id="stockItemForm" style="display:flex; flex-direction:column; gap:14px;">
        <!-- Branch selection -->
        ${this.isBranchCashier() ? `
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">${isSi ? 'ශාඛාව / Branch' : 'Branch'}</label>
            <div style="padding:10px 14px; background:rgba(2,132,199,0.1); border:1px solid rgba(2,132,199,0.3); border-radius:var(--radius-sm); font-weight:700; color:var(--accent-blue); display:flex; align-items:center; gap:8px;">
              <span>🏪</span> <span>${DB.getShop(this.lockedBranchId)?.name || 'Branch'}</span> <span style="font-size:0.75rem; color:var(--accent-gold); margin-left:auto;">🔒 Cashier</span>
            </div>
            <input type="hidden" id="stockShopId" value="${this.lockedBranchId}">
          </div>
        ` : `
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">${isSi ? 'ශාඛාව / Branch *' : 'Branch *'}</label>
            <select class="form-select" id="stockShopId" required style="font-weight:700;">
              ${shops.map(s => {
                const isMain = DB.isMainShop(s.id);
                return `
                <option value="${s.id}" ${(existing?.shopId === s.id || (!existing && s.id === (this.invShopFilter !== 'all' ? this.invShopFilter : activeShopId))) ? 'selected' : ''}>
                  ${isMain ? '👑' : '🏪'} ${s.name} ${isMain ? '[Super Admin]' : ''}
                </option>
              `}).join('')}
            </select>
          </div>
        `}

        <!-- Category & Brand -->
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px;">
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">${isSi ? 'වර්ගය (Category) *' : 'Category *'}</label>
            <select class="form-select" id="stockCategory" required onchange="App.onStockCategoryChange()">
              <option value="smartphone" ${existing?.category === 'smartphone' ? 'selected' : ''}>📱 Smartphone</option>
              <option value="featurephone" ${existing?.category === 'featurephone' ? 'selected' : ''}>📞 Feature Phone</option>
              <option value="router" ${existing?.category === 'router' ? 'selected' : ''}>📡 4G/5G Router</option>
              <option value="accessory" ${existing?.category === 'accessory' ? 'selected' : ''}>🎧 Accessory</option>
              <option value="sim" ${existing?.category === 'sim' ? 'selected' : ''}>💳 SIM / Scratch Card</option>
            </select>
          </div>
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">${isSi ? 'සන්නාමය (Brand) *' : 'Brand *'}</label>
            <input type="text" class="form-input" id="stockBrand" list="brandDatalist" required value="${existing?.brand || ''}" placeholder="e.g. Samsung / Xiaomi">
            <datalist id="brandDatalist">
              ${brands.map(b => `<option value="${b}">`).join('')}
            </datalist>
          </div>
        </div>

        <!-- Model Name -->
        <div class="form-group" style="margin-bottom:0;">
          <label class="form-label">${isSi ? 'මාදිලිය සහ ධාරිතාව (Model & Spec) *' : 'Model & Spec *'}</label>
          <input type="text" class="form-input" id="stockModel" required value="${existing?.model || ''}" placeholder="e.g. Galaxy A05s (4GB/128GB Black)">
        </div>

        <!-- IMEI / Serial Number -->
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px;">
          <div class="form-group" style="margin-bottom:0;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
              <label class="form-label" style="margin-bottom:0;">IMEI 1 / Serial No</label>
              <button type="button" class="btn btn-xs btn-ghost" onclick="App.openImeiScannerModal('stockImei')" style="padding:1px 6px; font-size:0.72rem; color:var(--accent-gold); border:1px solid rgba(245,158,11,0.4);">📷 Scan</button>
            </div>
            <input type="text" class="form-input" id="stockImei" value="${existing?.imei || ''}" placeholder="15 digits IMEI or S/N" style="font-family:monospace;">
          </div>
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">IMEI 2 (Optional)</label>
            <input type="text" class="form-input" id="stockImei2" value="${existing?.imei2 || ''}" placeholder="Secondary IMEI" style="font-family:monospace;">
          </div>
        </div>

        <!-- Financials: Cost, Selling Price & Quantity -->
        <div style="display:grid; grid-template-columns:1fr 1fr 1fr; gap:10px;">
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">${isSi ? 'ගැණුම් මිල (Cost Rs.) *' : 'Cost Price *'}</label>
            <input type="number" step="0.01" min="0" class="form-input" id="stockCostPrice" required value="${existing?.costPrice || ''}" placeholder="0.00" style="font-weight:700;">
          </div>
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">${isSi ? 'විකුණුම් මිල (Selling Rs.) *' : 'Selling Price *'}</label>
            <input type="number" step="0.01" min="0" class="form-input" id="stockSellingPrice" required value="${existing?.sellingPrice || ''}" placeholder="0.00" style="font-weight:800; color:var(--accent-green);">
          </div>
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">${isSi ? 'ප්‍රමාණය (Quantity)' : 'Qty'}</label>
            <input type="number" step="1" min="1" class="form-input" id="stockQuantity" value="${existing?.quantity || 1}" style="font-weight:700; text-align:center;">
          </div>
        </div>

        <!-- Notes -->
        <div class="form-group" style="margin-bottom:0;">
          <label class="form-label">${isSi ? 'සටහන (Optional Notes)' : 'Notes (Optional)'}</label>
          <input type="text" class="form-input" id="stockNotes" value="${existing?.notes || ''}" placeholder="e.g. Intex warranty 1 year / Supplier: Colombo">
        </div>
      </form>
    `;

    this.showModal(
      itemId ? (isSi ? '✏️ තොග විස්තර සංස්කරණය' : '✏️ Edit Stock Item') : (isSi ? '📦 අලුත් භාණ්ඩයක් තොගයට එක් කිරීම' : '📦 Add Item to Stock'),
      bodyHtml,
      [
        { text: isSi ? 'අවලංගු කරන්න' : 'Cancel', class: 'btn-ghost', onClick: () => this.closeModal() },
        { text: isSi ? '💾 තොගය සුරකින්න' : '💾 Save Stock Item', class: 'btn-primary', onClick: () => this.saveStockItemModal(itemId) }
      ]
    );
  },

  onStockCategoryChange() {
    const cat = document.getElementById('stockCategory')?.value;
    const qtyInp = document.getElementById('stockQuantity');
    if (cat === 'accessory' || cat === 'sim') {
      if (qtyInp && qtyInp.value === '1') qtyInp.value = '10';
    } else {
      if (qtyInp) qtyInp.value = '1';
    }
  },

  async saveStockItemModal(itemId = null) {
    const shopId = document.getElementById('stockShopId')?.value || DB.getActiveShopId();
    const category = document.getElementById('stockCategory')?.value || 'smartphone';
    const brand = document.getElementById('stockBrand')?.value.trim();
    const model = document.getElementById('stockModel')?.value.trim();
    const imei = document.getElementById('stockImei')?.value.trim();
    const imei2 = document.getElementById('stockImei2')?.value.trim();
    const costPrice = parseFloat(document.getElementById('stockCostPrice')?.value) || 0;
    const sellingPrice = parseFloat(document.getElementById('stockSellingPrice')?.value) || 0;
    const quantity = parseInt(document.getElementById('stockQuantity')?.value, 10) || 1;
    const notes = document.getElementById('stockNotes')?.value.trim();

    const isSi = I18N.currentLang === 'si';

    if (!model) {
      this.showToast(isSi ? 'කරුණාකර මාදිලියේ නම ඇතුළත් කරන්න' : 'Please enter Model Name', 'error');
      return;
    }
    if (sellingPrice <= 0) {
      this.showToast(isSi ? 'කරුණාකර විකුණුම් මිල ඇතුළත් කරන්න' : 'Please enter Selling Price', 'error');
      return;
    }

    const payload = {
      id: itemId,
      shopId,
      category,
      brand,
      model,
      imei,
      imei2,
      costPrice,
      sellingPrice,
      quantity,
      notes,
      status: itemId ? (DB.getInventoryItem(itemId)?.status || 'in_stock') : 'in_stock'
    };

    DB.saveInventoryItem(payload);
    this.showToast(isSi ? '✅ තොගය සාර්ථකව යාවත්කාලීන විය!' : '✅ Stock Item Saved Successfully!', 'success');
    this.closeModal();
    if (this.currentPage === 'inventory') {
      this.renderInventoryPage();
    }
  },

  promptDeleteStockItem(itemId) {
    const isSi = I18N.currentLang === 'si';
    this.showAdminPasswordModal(() => {
      DB.deleteInventoryItem(itemId);
      this.showToast(isSi ? 'භාණ්ඩය තොගයෙන් මකා දමන ලදී' : 'Stock item deleted', 'success');
      if (this.currentPage === 'inventory') {
        this.renderInventoryPage();
      }
    }, isSi ? '🔐 තොග භාණ්ඩය මකා දැමීම (Admin PIN)' : '🔐 Enter Admin PIN to Delete Stock Item', { forcePin: true, grantSession: false });
  },

  markStockItemSold(itemId) {
    const item = DB.getInventoryItem(itemId);
    if (!item) return;

    const isSi = I18N.currentLang === 'si';
    if (confirm(isSi ? `මෙම ${item.model} (IMEI: ${item.imei || '-'}) මුදලට විකුණන ලද ලෙස සලකුණු කරන්නද?` : `Mark ${item.model} as sold via Cash/POS?`)) {
      DB.updateInventoryItemStatus(itemId, 'sold_cash', { soldDate: DB.getTodayDate() });
      this.showToast(isSi ? '✅ භාණ්ඩය විකුණූ ලෙස සලකුණු විය' : '✅ Marked as Sold', 'success');
      this.renderInventoryPage();
    }
  },

  showTransferStockModal(itemId) {
    const item = DB.getInventoryItem(itemId);
    if (!item) return;

    const shops = DB.getShops(true);
    const otherShops = shops.filter(s => s.id !== item.shopId);
    const isSi = I18N.currentLang === 'si';
    const currentShop = shops.find(s => s.id === item.shopId);
    const currentShopName = currentShop ? currentShop.name : 'Current Branch';

    if (otherShops.length === 0) {
      this.showToast(isSi ? 'මාරු කිරීමට වෙනත් ශාඛා නොමැත' : 'No other branches available for transfer', 'info');
      return;
    }

    const bodyHtml = `
      <form id="stockTransferForm" style="display:flex; flex-direction:column; gap:14px;">
        <!-- Item Overview -->
        <div style="background:var(--bg-glass-card); padding:12px 14px; border-radius:var(--radius-sm); border:1px solid var(--border-glass);">
          <div style="font-weight:800; font-size:1.05rem; color:var(--text-primary);">${item.brand ? item.brand + ' ' : ''}${item.model}</div>
          <div style="font-size:0.83rem; color:var(--text-secondary); margin-top:2px;">
            IMEI: <code style="color:var(--accent-gold);">${item.imei || 'N/A'}</code> | Retail: <strong>${DB.formatCurrency(item.sellingPrice)}</strong>
          </div>
          <div style="font-size:0.8rem; color:var(--text-muted); margin-top:4px;">
            📤 ${isSi ? 'දැනට පවතින ශාඛාව:' : 'Current Branch:'} <strong>${currentShopName}</strong>
          </div>
        </div>

        <!-- Destination Branch -->
        <div class="form-group" style="margin-bottom:0;">
          <label class="form-label">${isSi ? 'යවන ශාඛාව (Destination Branch) *' : 'Destination Branch *'}</label>
          <select class="form-select" id="trfDestShopId" required style="font-weight:700; font-size:0.95rem;">
            ${otherShops.map(s => `
              <option value="${s.id}">🏪 ${s.name}</option>
            `).join('')}
          </select>
        </div>

        <!-- Staff / Dispatcher -->
        <div class="form-group" style="margin-bottom:0;">
          <label class="form-label">${isSi ? 'භාණ්ඩය භාරදුන් සේවක (Staff / Dispatcher)' : 'Dispatched By'}</label>
          <input type="text" class="form-input" id="trfStaffName" placeholder="Staff Name">
        </div>

        <!-- Notes -->
        <div class="form-group" style="margin-bottom:0;">
          <label class="form-label">${isSi ? 'මාරුකිරීමේ සටහන (Transfer Reason / Waybill Note)' : 'Waybill Note'}</label>
          <input type="text" class="form-input" id="trfNote" placeholder="e.g. Sent with driver Thanushan for branch stock requirement">
        </div>

        <!-- Buttons -->
        <div style="display:flex; gap:10px; margin-top:14px; padding-top:10px; border-top:1px solid rgba(255,255,255,0.1);">
          <button type="button" class="btn btn-ghost" onclick="App.closeModal()" style="flex:1; padding:11px; font-weight:700;">
            ${isSi ? 'අවලංගු කරන්න' : 'Cancel'}
          </button>
          <button type="button" class="btn btn-success" onclick="App.completeStockTransfer('${itemId}', true)" style="flex:2; padding:11px; font-weight:800; background:#16a34a; border:none; display:flex; align-items:center; justify-content:center; gap:6px;">
            <span>📲</span> <span>${isSi ? 'මාරු කර Waybill එක WhatsApp කරන්න' : 'Transfer & WhatsApp Waybill'}</span>
          </button>
        </div>
      </form>
    `;

    this.showModal(
      isSi ? '🔄 ශාඛා අතර තොග මාරු කිරීම (Stock Transfer)' : '🔄 Inter-Branch Stock Transfer',
      bodyHtml,
      [
        { text: isSi ? 'මාරු කිරීම පමණක් සිදුකරන්න' : 'Transfer Only', class: 'btn-primary', onClick: () => this.completeStockTransfer(itemId, false) }
      ]
    );
  },

  completeStockTransfer(itemId, sendWa = false) {
    const destShopId = document.getElementById('trfDestShopId')?.value;
    const staff = document.getElementById('trfStaffName')?.value.trim() || 'Staff';
    const note = document.getElementById('trfNote')?.value.trim() || '';

    if (!destShopId) return;

    const item = DB.getInventoryItem(itemId);
    const updated = DB.transferInventoryItem(itemId, destShopId, staff, note);
    const isSi = I18N.currentLang === 'si';

    this.closeModal();
    this.showToast(isSi ? '✅ භාණ්ඩය සාර්ථකව නව ශාඛාවට මාරු විය!' : '✅ Stock Item Transferred Successfully!', 'success');

    if (sendWa && updated && updated.transferHistory && updated.transferHistory.length > 0) {
      const latestTrf = updated.transferHistory[updated.transferHistory.length - 1];
      this.shareStockTransferWaybill(updated, latestTrf);
    }

    if (this.currentPage === 'inventory') {
      this.renderInventoryPage();
    }
  },

  shareStockTransferWaybill(item, transfer) {
    const allShops = DB.getShops(true);
    const fromShop = allShops.find(s => s.id === transfer.fromShopId);
    const toShop = allShops.find(s => s.id === transfer.toShopId);
    const fromName = fromShop ? fromShop.name : 'Origin Branch';
    const toName = toShop ? toShop.name : 'Destination Branch';
    const waybillNum = 'TRF-' + Date.now().toString().slice(-6);

    const msg = `📦 *METHMI MOBILE (PVT) LTD*\n` +
      `Inter-Branch Stock Transfer Waybill / ශාඛා අතර තොග මාරුකිරීම් පත්‍රිකාව\n` +
      `=================================\n` +
      `📄 Waybill No: #${waybillNum}\n` +
      `📅 Date: ${transfer.date} (${DB.formatDateTime(transfer.timestamp || new Date().toISOString())})\n` +
      `👤 Dispatch Staff: ${transfer.transferredBy || 'Staff'}\n` +
      `---------------------------------\n` +
      `📤 *FROM BRANCH:* ${fromName}\n` +
      `📥 *TO BRANCH:* ${toName}\n` +
      `---------------------------------\n` +
      `📱 *ITEM DETAILS:*\n` +
      `• Device / Item: ${item.brand ? item.brand + ' ' : ''}${item.model}\n` +
      `• Category: ${item.category}\n` +
      `• IMEI / Serial: ${item.imei || 'N/A'}\n` +
      `• Retail Value: ${DB.formatCurrency(item.sellingPrice)}\n` +
      (transfer.note ? `• Transfer Note: ${transfer.note}\n` : '') +
      `=================================\n` +
      `⚠️ කරුණාකර භාණ්ඩය ලැබුණු පසු පරීක්ෂා කර බලා මෙත්මි මොබයිල් පද්ධතියේ ලැබීම තහවුරු කරන්න.\n` +
      `📞 Hotlines: 0752 335 533 / 0753 028 100\n` +
      `Mutur • Serunuwara • Periyapalam`;

    const url = `https://api.whatsapp.com/send?text=${encodeURIComponent(msg)}`;
    window.open(url, '_blank');
  },

  issueDeviceCreditFromStock(itemId) {
    const item = DB.getInventoryItem(itemId);
    if (!item) return;

    this.showAddDeviceCreditModal();
    setTimeout(() => {
      const modelInp = document.getElementById('devModel');
      const imeiInp = document.getElementById('devImei1');
      const priceInp = document.getElementById('devTotalPrice');
      const shopSelect = document.getElementById('devShopId');
      const invHidden = document.getElementById('devCreditInventoryItemId');

      if (modelInp) modelInp.value = `${item.brand ? item.brand + ' ' : ''}${item.model}`;
      if (imeiInp) imeiInp.value = item.imei || '';
      if (priceInp) priceInp.value = item.sellingPrice || '';
      if (shopSelect && item.shopId) shopSelect.value = item.shopId;
      if (invHidden) invHidden.value = item.id;
      this.calcDevCreditFormBalance();
    }, 150);
  },

  openSelectPhoneFromStockModal() {
    const shopId = document.getElementById('devShopId')?.value || DB.getActiveShopId();
    const inventory = DB.getInventory(shopId);
    const inStockPhones = inventory.filter(i => (i.status === 'in_stock' || !i.status) && (i.category === 'smartphone' || i.category === 'featurephone' || i.category === 'router'));
    const isSi = I18N.currentLang === 'si';

    if (inStockPhones.length === 0) {
      this.showToast(isSi ? 'මෙම ශාඛාවේ තොගයේ දුරකථන නොමැත' : 'No in-stock phones available in this branch', 'info');
      return;
    }

    const listHtml = inStockPhones.map(item => `
      <div style="background:var(--bg-glass-card); border:1px solid var(--border-glass); border-radius:var(--radius-sm); padding:10px 12px; margin-bottom:8px; display:flex; justify-content:space-between; align-items:center; gap:8px;">
        <div>
          <div style="font-weight:800; font-size:0.95rem; color:var(--text-primary);">${item.brand ? item.brand + ' ' : ''}${item.model}</div>
          <div style="font-size:0.8rem; color:var(--accent-gold); font-family:monospace; margin-top:2px;">
            IMEI: <strong>${item.imei || 'N/A'}</strong>
          </div>
          <div style="font-size:0.82rem; color:var(--accent-green); font-weight:700; margin-top:2px;">
            Retail: ${DB.formatCurrency(item.sellingPrice)}
          </div>
        </div>
        <button type="button" class="btn btn-sm btn-primary" onclick="App.selectPhoneFromStock('${item.id}')" style="font-weight:700; padding:6px 14px;">
          ✅ ${isSi ? 'තෝරන්න' : 'Select'}
        </button>
      </div>
    `).join('');

    this.showSubModal(
      isSi ? '📦 තොගයේ ඇති දුරකථන ලැයිස්තුව' : '📦 Select Phone from In-Stock',
      `<div style="max-height:60vh; overflow-y:auto;">${listHtml}</div>`,
      [{ text: isSi ? 'වසන්න' : 'Close', class: 'btn-ghost', onClick: () => this.closeSubModal() }]
    );
  },

  selectPhoneFromStock(itemId) {
    const item = DB.getInventoryItem(itemId);
    if (!item) return;

    const modelInp = document.getElementById('devModel');
    const imeiInp = document.getElementById('devImei1');
    const priceInp = document.getElementById('devTotalPrice');
    const invHidden = document.getElementById('devCreditInventoryItemId');

    if (modelInp) modelInp.value = `${item.brand ? item.brand + ' ' : ''}${item.model}`;
    if (imeiInp) imeiInp.value = item.imei || '';
    if (priceInp) priceInp.value = item.sellingPrice || '';
    if (invHidden) invHidden.value = item.id;

    this.calcDevCreditFormBalance();
    this.closeSubModal();
    this.showToast(`✅ Selected: ${item.model}`, 'success');
  },

  openInventoryImeiScannerModal() {
    this.openImeiScannerModal('invSearchInput');
  }
};


// ---- Initialize on DOM ready ----
document.addEventListener('DOMContentLoaded', () => App.init());
