// ============================================
// Shop Payment Tracker - Data Layer
// Dual persistence: localStorage + IndexedDB
// Auto-backup system for data protection
// ============================================

// ---- IndexedDB Manager ----
const IDB = {
  DB_NAME: 'ShopPaymentTracker',
  DB_VERSION: 1,
  STORE_NAME: 'appData',
  db: null,

  async open() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(this.DB_NAME, this.DB_VERSION);
      request.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(this.STORE_NAME)) {
          db.createObjectStore(this.STORE_NAME, { keyPath: 'key' });
        }
      };
      request.onsuccess = (e) => {
        this.db = e.target.result;
        resolve(this.db);
      };
      request.onerror = (e) => {
        console.warn('IndexedDB open failed:', e);
        resolve(null);
      };
    });
  },

  async save(key, value) {
    if (!this.db) await this.open();
    if (!this.db) return;
    return new Promise((resolve) => {
      try {
        const tx = this.db.transaction(this.STORE_NAME, 'readwrite');
        const store = tx.objectStore(this.STORE_NAME);
        store.put({ key, value, updatedAt: new Date().toISOString() });
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch (e) {
        console.warn('IDB save failed:', e);
        resolve(false);
      }
    });
  },

  async load(key) {
    if (!this.db) await this.open();
    if (!this.db) return null;
    return new Promise((resolve) => {
      try {
        const tx = this.db.transaction(this.STORE_NAME, 'readonly');
        const store = tx.objectStore(this.STORE_NAME);
        const request = store.get(key);
        request.onsuccess = () => resolve(request.result?.value || null);
        request.onerror = () => resolve(null);
      } catch (e) {
        console.warn('IDB load failed:', e);
        resolve(null);
      }
    });
  },

  async remove(key) {
    if (!this.db) await this.open();
    if (!this.db) return;
    return new Promise((resolve) => {
      try {
        const tx = this.db.transaction(this.STORE_NAME, 'readwrite');
        const store = tx.objectStore(this.STORE_NAME);
        store.delete(key);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch (e) {
        resolve(false);
      }
    });
  }
};

// ---- Main DB Object ----
const DB = {
  SHOPS_KEY: 'spt_shops',
  UPDATES_KEY: 'spt_updates',
  ACTIVE_SHOP_KEY: 'spt_active_shop',
  BACKUP_KEY: 'spt_last_backup',
  AUTO_BACKUP_KEY: 'spt_auto_backup',
  CREDITS_KEY: 'spt_credits',
  ROUTER_EXPENSES_KEY: 'spt_router_expenses',
  DISTRIBUTOR_TOPUPS_KEY: 'spt_distributor_topups',
  BRANCH_BILLS_KEY: 'spt_branch_bills', // v77: Lesi Pay bills paid by the main hub for a branch
  SHIFTS_KEY: 'spt_shifts',
  EXPENSES_KEY: 'spt_expenses',
  BANK_TRANSACTIONS_KEY: 'spt_bank_transactions',
  DEVICE_CREDITS_KEY: 'spt_device_credits',
  REP_CREDITS_KEY: 'spt_rep_credits_v1',
  SAVED_REPS_KEY: 'spt_saved_reps_v1',
  EMPLOYEES_KEY: 'spt_employees',
  INVENTORY_KEY: 'spt_inventory',
  cloudStatus: navigator.onLine ? 'online' : 'offline',
  setCloudStatus(isOnline) {
    this.cloudStatus = isOnline ? 'online' : 'offline';
    if (window.App && window.App.updateCloudStatusUI) {
      window.App.updateCloudStatusUI(this.cloudStatus);
    }
  },

  _initialized: false,
  _cache: {},

  // Fast in-memory cache lookup with localStorage fallback
  _getStorage(key, defaultVal = []) {
    if (!this._cache) this._cache = {};
    if (this._cache[key] !== undefined && this._cache[key] !== null) {
      return this._cache[key];
    }
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw);
        this._cache[key] = parsed;
        return parsed;
      }
    } catch (e) {
      console.warn('Failed to parse localStorage for ' + key, e);
    }
    this._cache[key] = defaultVal;
    return defaultVal;
  },

  // ---- Tombstone & Settled-Lock Blacklists for Permanent Deletions & Settlements ----
  _getDeletedIdsSet(type) {
    try {
      const raw = localStorage.getItem('spt_deleted_ids_' + type);
      const arr = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(arr) ? arr.filter(x => x !== null && x !== undefined && String(x).trim().length >= 3) : []);
    } catch (e) {
      return new Set();
    }
  },

  _saveDeletedId(type, id, skipCloud = false) {
    if (!id) return;
    try {
      const set = this._getDeletedIdsSet(type);
      const strId = String(id).trim();
      if (!strId) return;
      set.add(strId);
      const bareId = strId.replace(/^(devcred_|cred_|dc_|shift_|exp_|repcred_)+/, '');
      if (bareId && bareId.length >= 4) {
        set.add(bareId);
        if (type === 'device_credit') {
          set.add('dc_' + bareId);
          set.add('devcred_' + bareId);
          set.add('devcred_dc_' + bareId);
        } else if (type === 'credit') {
          set.add('cred_' + bareId);
          set.add('cred_cred_' + bareId);
        }
      }
      const arr = Array.from(set);
      localStorage.setItem('spt_deleted_ids_' + type, JSON.stringify(arr));
      if (window.IDB && typeof IDB.save === 'function') {
        IDB.save('spt_deleted_ids_' + type, arr).catch(() => {});
      }
      if (!skipCloud && type === 'device_credit') {
        this._syncDeviceCreditTombstonesToCloud(arr).catch(() => {});
      }
    } catch (e) {
      console.warn('Error saving tombstone:', e);
    }
  },

  async _syncDeviceCreditTombstonesToCloud(idsArray = null) {
    if (!window.FS) return false;
    try {
      const localArr = Array.isArray(idsArray) ? idsArray : Array.from(this._getDeletedIdsSet('device_credit'));
      if (localArr.length === 0) return true;
      const ref = window.FS.collection('payment_tracker_updates').doc('_tombstones_device_credit');
      if (typeof firebase !== 'undefined' && firebase.firestore && firebase.firestore.FieldValue && firebase.firestore.FieldValue.arrayUnion) {
        await ref.set({
          id: '_tombstones_device_credit',
          docType: 'device_credit_tombstones',
          ids: firebase.firestore.FieldValue.arrayUnion(...localArr.slice(-400)),
          updatedAt: new Date().toISOString()
        }, { merge: true });
      } else {
        await ref.set({
          id: '_tombstones_device_credit',
          docType: 'device_credit_tombstones',
          ids: localArr,
          updatedAt: new Date().toISOString()
        }, { merge: true });
      }
      return true;
    } catch (e) {
      console.warn('Could not sync device credit tombstones to cloud:', e);
      return false;
    }
  },

  _isIdDeleted(type, id) {
    if (!id) return false;
    const strId = String(id).trim();
    if (!strId) return false;
    const set = this._getDeletedIdsSet(type);
    if (set.has(strId)) return true;
    const bareId = strId.replace(/^(devcred_|cred_|dc_|shift_|exp_|repcred_)+/, '');
    if (bareId && bareId.length >= 4) {
      if (set.has(bareId)) return true;
      if (type === 'device_credit') {
        if (set.has('dc_' + bareId) || set.has('devcred_' + bareId) || set.has('devcred_dc_' + bareId)) return true;
      } else if (type === 'credit') {
        if (set.has('cred_' + bareId) || set.has('cred_cred_' + bareId)) return true;
      }
    }
    return false;
  },

  // ---- Permanent Settled Lock Registry for Device Credits (Never Reverts!) ----
  _getSettledDeviceCreditsMap() {
    try {
      const raw = localStorage.getItem('spt_settled_ids_device_credit');
      const obj = raw ? JSON.parse(raw) : {};
      return (obj && typeof obj === 'object' && !Array.isArray(obj)) ? obj : {};
    } catch (e) {
      return {};
    }
  },

  _getSettledLockMeta(id) {
    if (!id) return null;
    const map = this._getSettledDeviceCreditsMap();
    const strId = String(id).trim();
    if (map[strId]) return map[strId];
    const bareId = strId.replace(/^(devcred_|dc_)+/, '');
    if (bareId && bareId.length >= 4) {
      return map[bareId] || map['dc_' + bareId] || map['devcred_' + bareId] || null;
    }
    return null;
  },

  _isDeviceCreditSettledLocked(id) {
    return !!this._getSettledLockMeta(id);
  },

  _saveSettledDeviceCreditLock(id, meta = {}, skipCloud = false) {
    if (!id) return;
    try {
      const map = this._getSettledDeviceCreditsMap();
      const strId = String(id).trim();
      const entry = {
        settledAt: meta.settledAt || new Date().toISOString(),
        settledBy: meta.settledBy || meta.cashier || '',
        note: meta.note || 'Full Settlement',
        updatedAt: new Date().toISOString()
      };
      map[strId] = { ...(map[strId] || {}), ...entry };
      const bareId = strId.replace(/^(devcred_|dc_)+/, '');
      if (bareId && bareId.length >= 4) {
        map[bareId] = { ...(map[bareId] || {}), ...entry };
        map['dc_' + bareId] = { ...(map['dc_' + bareId] || {}), ...entry };
      }
      localStorage.setItem('spt_settled_ids_device_credit', JSON.stringify(map));
      if (window.IDB && typeof IDB.save === 'function') {
        IDB.save('spt_settled_ids_device_credit', map).catch(() => {});
      }
      if (!skipCloud) {
        this._syncSettledDeviceCreditsToCloud(map).catch(() => {});
      }
    } catch (e) {
      console.warn('Error saving settled device credit lock:', e);
    }
  },

  async _syncSettledDeviceCreditsToCloud(locksMap = null) {
    if (!window.FS) return false;
    try {
      const map = (locksMap && typeof locksMap === 'object') ? locksMap : this._getSettledDeviceCreditsMap();
      if (Object.keys(map).length === 0) return true;
      await window.FS.collection('payment_tracker_updates').doc('_settled_device_credits').set({
        id: '_settled_device_credits',
        docType: 'device_credit_settled_locks',
        locks: map,
        updatedAt: new Date().toISOString()
      }, { merge: true });
      return true;
    } catch (e) {
      console.warn('Could not sync settled locks to cloud:', e);
      return false;
    }
  },

  _applyDeviceCreditSettledInvariant(c) {
    if (!c || !c.id) return c;
    c.id = String(c.id).trim();
    const lockMeta = this._getSettledLockMeta(c.id);
    const totalPrice = parseFloat(c.totalPrice) || 0;
    const bal = parseFloat(c.balanceDue);
    const isZeroBal = (totalPrice > 0 && !isNaN(bal) && bal <= 0.01);
    if (lockMeta || c.status === 'settled' || isZeroBal) {
      c.status = 'settled';
      c.balanceDue = 0;
      c.settledAt = c.settledAt || (lockMeta && lockMeta.settledAt) || c.updatedAt || new Date().toISOString();
    }
    return c;
  },

  // ---- Initialize: load from IDB and seed memory cache ----
  async initialize() {
    if (this._initialized) return;
    await IDB.open();
    if (!this._cache) this._cache = {};

    const restoreKey = async (key) => {
      let lsData = null;
      try {
        const raw = localStorage.getItem(key);
        if (raw && raw !== '[]' && raw !== '{}') {
          lsData = JSON.parse(raw);
        }
      } catch (e) {}

      // Reconcile IDB and localStorage intelligently (settled state is preserved, deleted items purged)
      try {
        const idbData = await IDB.load(key);
        let finalData = null;

        if (Array.isArray(idbData) && Array.isArray(lsData)) {
          const itemMap = new Map();
          idbData.forEach(item => { if (item && item.id) itemMap.set(item.id, item); });
          lsData.forEach(item => {
            if (!item || !item.id) return;
            const existing = itemMap.get(item.id);
            if (!existing) {
              itemMap.set(item.id, item);
            } else {
              const isSettled = item.status === 'settled' || item.status === 'paid' || existing.status === 'settled' || existing.status === 'paid';
              const lsTime = new Date(item.updatedAt || item.settledAt || item.createdAt || item.timestamp || 0).getTime();
              const idbTime = new Date(existing.updatedAt || existing.settledAt || existing.createdAt || existing.timestamp || 0).getTime();
              let merged = lsTime >= idbTime ? { ...existing, ...item } : { ...item, ...existing };
              if (isSettled) {
                merged.status = (merged.status === 'paid' || item.status === 'paid' || existing.status === 'paid') ? 'paid' : 'settled';
                merged.balanceDue = 0;
              }

              // Always preserve valid image data if one record has it and the other doesn't or has placeholder
              const isValidImg = (str) => typeof str === 'string' && str.length > 50 && (str.startsWith('data:image') || str.startsWith('http') || str.startsWith('blob:'));
              ['customerPhoto', 'devicePhoto', 'nicFrontPhoto', 'nicBackPhoto', 'signature', 'receiptPhoto'].forEach(prop => {
                if (isValidImg(existing[prop]) && !isValidImg(item[prop])) {
                  merged[prop] = existing[prop];
                } else if (isValidImg(item[prop])) {
                  merged[prop] = item[prop];
                } else if (merged[prop] === '[stored_in_idb]' || !isValidImg(merged[prop])) {
                  merged[prop] = '';
                }
              });

              itemMap.set(item.id, merged);
            }
          });

          if (key === this.DEVICE_CREDITS_KEY) {
            finalData = Array.from(itemMap.values())
              .filter(c => c && !c.deleted && !this._isIdDeleted('device_credit', c.id))
              .map(c => this._applyDeviceCreditSettledInvariant(c));
          } else if (key === this.CREDITS_KEY) {
            finalData = Array.from(itemMap.values()).filter(c => !c.deleted && !this._isIdDeleted('credit', c.id));
          } else {
            finalData = Array.from(itemMap.values()).filter(item => !item.deleted);
          }
        } else if (idbData && Array.isArray(idbData)) {
          finalData = idbData;
          if (key === this.DEVICE_CREDITS_KEY) {
            finalData = finalData
              .filter(c => c && !c.deleted && !this._isIdDeleted('device_credit', c.id))
              .map(c => this._applyDeviceCreditSettledInvariant(c));
          } else if (key === this.CREDITS_KEY) {
            finalData = finalData.filter(c => !c.deleted && !this._isIdDeleted('credit', c.id));
          }
        } else if (lsData && Array.isArray(lsData)) {
          finalData = lsData;
          if (key === this.DEVICE_CREDITS_KEY) {
            finalData = finalData
              .filter(c => c && !c.deleted && !this._isIdDeleted('device_credit', c.id))
              .map(c => this._applyDeviceCreditSettledInvariant(c));
          } else if (key === this.CREDITS_KEY) {
            finalData = finalData.filter(c => !c.deleted && !this._isIdDeleted('credit', c.id));
          }
        } else {
          finalData = idbData || lsData || null;
        }

        if (finalData !== null) {
          this._cache[key] = finalData;
          this._safeLocalStorageSet(key, finalData);
          IDB.save(key, finalData).catch(() => {});
          return;
        }
      } catch (e) {
        console.warn('IDB load/reconcile failed for ' + key, e);
      }

      if (lsData) {
        this._cache[key] = lsData;
        IDB.save(key, lsData).catch(() => {});
      }
    };

    // Reconcile tombstone & settled lock registries from IDB BEFORE restoring device credits / credits
    for (const delKey of ['spt_deleted_ids_device_credit', 'spt_deleted_ids_credit']) {
      try {
        const lsRaw = localStorage.getItem(delKey);
        const lsArr = lsRaw ? JSON.parse(lsRaw) : [];
        const idbArr = await IDB.load(delKey);
        const mergedSet = new Set([
          ...(Array.isArray(lsArr) ? lsArr : []),
          ...(Array.isArray(idbArr) ? idbArr : [])
        ].filter(x => x && String(x).trim().length >= 3));
        if (mergedSet.size > 0) {
          const finalArr = Array.from(mergedSet);
          localStorage.setItem(delKey, JSON.stringify(finalArr));
          IDB.save(delKey, finalArr).catch(() => {});
        }
      } catch (e) {}
    }
    try {
      const lsSettledRaw = localStorage.getItem('spt_settled_ids_device_credit');
      const lsSettled = lsSettledRaw ? JSON.parse(lsSettledRaw) : {};
      const idbSettled = await IDB.load('spt_settled_ids_device_credit');
      const mergedSettled = {
        ...(idbSettled && typeof idbSettled === 'object' ? idbSettled : {}),
        ...(lsSettled && typeof lsSettled === 'object' ? lsSettled : {})
      };
      if (Object.keys(mergedSettled).length > 0) {
        localStorage.setItem('spt_settled_ids_device_credit', JSON.stringify(mergedSettled));
        IDB.save('spt_settled_ids_device_credit', mergedSettled).catch(() => {});
      }
    } catch (e) {}

    await restoreKey(this.SHOPS_KEY);
    await restoreKey(this.UPDATES_KEY);
    await restoreKey(this.CREDITS_KEY);
    await restoreKey(this.ROUTER_EXPENSES_KEY);
    await restoreKey(this.DISTRIBUTOR_TOPUPS_KEY);
    await restoreKey(this.BRANCH_BILLS_KEY);
    await restoreKey(this.SHIFTS_KEY);
    await restoreKey(this.EXPENSES_KEY);
    await restoreKey(this.REP_CREDITS_KEY);
    await restoreKey(this.SAVED_REPS_KEY);
    await restoreKey(this.BANK_TRANSACTIONS_KEY);
    await restoreKey(this.DEVICE_CREDITS_KEY);
    await restoreKey(this.EMPLOYEES_KEY);
    await restoreKey(this.INVENTORY_KEY);

    try {
      let lsActive = localStorage.getItem(this.ACTIVE_SHOP_KEY);
      if (!lsActive) {
        const idbActive = await IDB.load(this.ACTIVE_SHOP_KEY);
        if (idbActive) {
          localStorage.setItem(this.ACTIVE_SHOP_KEY, idbActive);
        }
      }
    } catch (e) {}

    this._initialized = true;

    // Migrate any legacy updates to 3-pillar system
    this._migrateLegacyUpdates();
    this._deduplicateLegacyShifts();

    // Create automated daily safety snapshot
    this.createSafetySnapshot();

    // Setup page close warning
    this._setupBeforeUnload();

    // Initialize Firebase Sync
    this._setupFirebaseSync();
  },

  // ---- Firebase Sync System ----
  
  async _fetchShopsViaRest() {
    try {
      if (typeof firebaseConfig === 'undefined' || !firebaseConfig.projectId || !firebaseConfig.apiKey) return [];
      const url = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/(default)/documents/payment_tracker_shops?pageSize=100&key=${firebaseConfig.apiKey}`;
      const res = await fetch(url);
      if (!res.ok) return [];
      const json = await res.json();
      if (!Array.isArray(json.documents)) return [];

      const parseVal = (v) => {
        if (!v || typeof v !== 'object') return undefined;
        if ('stringValue' in v) return v.stringValue;
        if ('booleanValue' in v) return v.booleanValue;
        if ('integerValue' in v) return Number(v.integerValue);
        if ('doubleValue' in v) return Number(v.doubleValue);
        if ('nullValue' in v) return null;
        if ('arrayValue' in v) return (v.arrayValue.values || []).map(parseVal).filter(x => x !== undefined);
        if ('mapValue' in v) {
          const out = {};
          const fields = v.mapValue.fields || {};
          Object.keys(fields).forEach(k => { out[k] = parseVal(fields[k]); });
          return out;
        }
        return undefined;
      };

      const shops = json.documents.map(doc => {
        const out = { id: doc.name.split('/').pop() };
        const fields = doc.fields || {};
        Object.keys(fields).forEach(k => {
          const parsed = parseVal(fields[k]);
          if (parsed !== undefined) out[k] = parsed;
        });
        return out;
      }).filter(s => s && s.id && s.name);

      if (shops.length > 0) {
        shops.sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0));
        this._dualSave(this.SHOPS_KEY, shops);
        this.setCloudStatus(true);
        if (window.App && typeof window.App.resolvePendingBranchShop === 'function') {
          window.App.resolvePendingBranchShop();
        }
        if (window.App && window.App.refreshShopSelector) window.App.refreshShopSelector();
        if (window.App && window.App.refreshPage) window.App.refreshPage(window.App.currentPage);
      }
      return shops;
    } catch (e) {
      console.warn('REST shops fallback failed:', e);
      return [];
    }
  },

  async _setupFirebaseSync() {
    // Schedule an automatic HTTPS REST fallback if Firestore WebChannel hasn't delivered shops within 1.8s (fixes blocked/slow PCs)
    setTimeout(() => {
      if (this.getShops(true).length === 0) {
        this._fetchShopsViaRest();
      }
    }, 1800);

    if (!window.FS) {
      await this._fetchShopsViaRest();
      return;
    }

    try {
      // 1. Immediately setup real-time cloud listeners
      this._setupFirebaseListeners();

      // 2. One-time check for shops: if Firestore has no shops, seed from local
      const shopsSnapshot = await window.FS.collection('payment_tracker_shops').limit(1).get().catch(() => null);
      if (shopsSnapshot && shopsSnapshot.empty) {
        const localShops = this.getShops();
        if (localShops.length > 0) {
          const batch = window.FS.batch();
          localShops.forEach(shop => {
            const ref = window.FS.collection('payment_tracker_shops').doc(shop.id);
            batch.set(ref, shop);
          });
          await batch.commit().catch(() => {});
        }
      }

      // 3. Automated background sync: push any local shifts and device credits to universal cloud updates collection
      setTimeout(() => {
        this.syncAllLocalShiftsToCloud().catch(e => console.warn('Background shift sync error:', e));
        this.syncAllLocalDeviceCreditsToCloud().catch(e => console.warn('Background dev credit sync error:', e));
        this.syncLocalFormCreditsToCloud().catch(e => console.warn('Background form-credit sync error:', e));
      }, 1200);
    } catch (e) {
      console.error('Firebase sync setup failed:', e);
      this._fetchShopsViaRest();
    }
  },

  _setupFirebaseListeners() {
    if (!window.FS) return;

    // 1. Shops listener
    window.FS.collection('payment_tracker_shops').onSnapshot(snapshot => {
      this.setCloudStatus(true);
      if (snapshot.metadata.hasPendingWrites) return;
      
      try {
        const shops = [];
        snapshot.forEach(doc => {
          const d = doc.data();
          if (d) shops.push(d);
        });
        shops.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
        
        if (shops.length > 0) {
          this._dualSave(this.SHOPS_KEY, shops);

          let branchResolved = false;
          if (window.App && typeof window.App.resolvePendingBranchShop === 'function') {
            branchResolved = window.App.resolvePendingBranchShop();
          }

          if (!branchResolved && (!window.App || !window.App.isBranchCashier())) {
            let activeId = this.getActiveShopId();
            if (!activeId || !shops.some(s => s.id === activeId)) {
              // On a new PC, intelligently prefer 'MAIN SHOP' or the first active shop
              const mainShop = shops.find(s => s.name && s.name.toUpperCase().includes('MAIN') && s.active !== false);
              this.setActiveShop(mainShop ? mainShop.id : shops[0].id);
            }
          }
          if (window.App && window.App.refreshShopSelector) window.App.refreshShopSelector();
          if (window.App && window.App.refreshPage) window.App.refreshPage(window.App.currentPage);
        }
      } catch (err) {
        console.error('Error handling shops snapshot:', err);
      }
    }, err => {
      console.warn('Firebase shops error:', err);
      this.setCloudStatus(false);
    });

    // 2. Master Universal Updates Listener (Receives Updates, Shifts, Expenses, Credits, Rep Credits, Device Credits)
    window.FS.collection('payment_tracker_updates').onSnapshot(snapshot => {
      this.setCloudStatus(true);
      if (snapshot.metadata.hasPendingWrites) return;
      this.processUpdatesSnapshot(snapshot);
    }, err => {
      console.warn('Firebase updates error:', err);
      this.setCloudStatus(false);
    });
  },

  // Centralized processor for updates collection snapshot (used by real-time listener & manual sync)
  processUpdatesSnapshot(snapshot) {
    if (!snapshot) return;
    try {
      const updates = [];
      const devCredits = [];
      const credits = [];
      const shifts = [];
      const employees = [];
      const expenses = [];
      const repCredits = [];
      const routerExpenses = [];
      const distributorTopups = [];
      const bankTransactions = [];
      const branchBills = [];
      let tombstoneIdsFromCloud = [];
      let settledLocksFromCloud = null;

      snapshot.forEach(doc => {
        const d = doc.data();
        if (!d) return;

        const docId = doc.id;
        if (docId === '_tombstones_device_credit' || d.docType === 'device_credit_tombstones') {
          if (Array.isArray(d.ids)) tombstoneIdsFromCloud = tombstoneIdsFromCloud.concat(d.ids);
          return;
        }
        if (docId === '_settled_device_credits' || d.docType === 'device_credit_settled_locks') {
          if (d.locks && typeof d.locks === 'object') {
            settledLocksFromCloud = { ...(settledLocksFromCloud || {}), ...d.locks };
          }
          return;
        }
        // v77: Lesi Pay branch bills. Their doc ids start with 'inv_bbill_' on purpose: older app
        // versions skip every 'inv_' doc, so a phone still on an old version cannot mistake them
        // for reload updates.
        if (d.docType === 'branch_bill' || docId.startsWith('inv_bbill_')) {
          if (!d.id) d.id = docId.replace(/^inv_bbill_/, 'bbill_');
          branchBills.push(d);
          return;
        }
        if (d.docType === 'inventory_item' || docId.startsWith('inv_')) {
          return;
        }

        // Normalize ID if missing
        if (!d.id) {
          d.id = docId.replace(/^(devcred_|shift_|exp_|cred_|repcred_|routerexp_|topup_|btx_|emp_)/, '');
        }

        if (d.docType === 'device_credit' || docId.startsWith('devcred_') || docId.startsWith('dc_')) {
          devCredits.push(d);
        } else if (d.docType === 'bank_transaction' || docId.startsWith('btx_')) {
          bankTransactions.push(d);
        } else if (d.docType === 'shift' || docId.startsWith('shift_')) {
          shifts.push(d);
        } else if (d.docType === 'employee' || docId.startsWith('emp_')) {
          employees.push(d);
        } else if (d.docType === 'expense' || docId.startsWith('exp_')) {
          expenses.push(d);
        } else if (d.docType === 'rep_credit' || docId.startsWith('repcred_')) {
          repCredits.push(d);
        } else if (d.docType === 'router_expense' || docId.startsWith('routerexp_')) {
          routerExpenses.push(d);
        } else if (d.docType === 'distributor_topup' || docId.startsWith('topup_')) {
          distributorTopups.push(d);
        } else if (d.docType === 'credit' || docId.startsWith('cred_') || docId.startsWith('cr_')) {
          credits.push(d);
        } else {
          updates.push(d);
        }
      });

      // Merge and save updates
      let ledgerTouched = false;
      if (updates.length > 0) {
        ledgerTouched = true;
        const curUpdates = this.getUpdates(true);
        const map = new Map();
        curUpdates.forEach(u => map.set(u.id, u));
        updates.forEach(u => {
          // v71: deleted updates arrive as tombstones -> remove them everywhere
          if (u.deleted || this._isIdDeleted('update', u.id)) {
            map.delete(u.id);
            this._saveDeletedId('update', u.id, true);
            return;
          }
          map.set(u.id, { ...(map.get(u.id) || {}), ...u });
        });
        const merged = Array.from(map.values()).filter(u => u && !u.deleted);
        merged.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
        this._dualSave(this.UPDATES_KEY, merged);
      }

      // Merge and save shifts (merge into raw storage array to prevent flattening bugs)
      if (shifts.length > 0) {
        const curShifts = this._getStorage(this.SHIFTS_KEY, []);
        const map = new Map();
        curShifts.forEach(s => map.set(s.id, s));
        shifts.forEach(s => {
          const shiftId = s.id || ('shift_' + (s.timestamp ? new Date(s.timestamp).getTime() : Date.now()));
          const existing = map.get(shiftId) || {};
          map.set(shiftId, { ...existing, ...s, id: shiftId, docType: 'shift' });
        });
        const merged = Array.from(map.values());
        merged.sort((a, b) => new Date(b.timestamp || b.date) - new Date(a.timestamp || a.date));
        this._dualSave(this.SHIFTS_KEY, merged);
      }

      // Merge and save employees
      if (employees.length > 0) {
        const curEmp = this._getStorage(this.EMPLOYEES_KEY, []);
        const empMap = new Map();
        curEmp.forEach(e => empMap.set(e.name.toLowerCase(), e));
        employees.forEach(e => {
          if (e.name) {
            empMap.set(e.name.toLowerCase(), { ...(empMap.get(e.name.toLowerCase()) || {}), ...e });
          }
        });
        this._dualSave(this.EMPLOYEES_KEY, Array.from(empMap.values()));
      }

      // Merge and save expenses
      if (expenses.length > 0) {
        const curExp = this._allExpenses();
        const map = new Map();
        curExp.forEach(e => map.set(e.id, e));
        expenses.forEach(e => map.set(e.id, { ...(map.get(e.id) || {}), ...e }));
        const merged = Array.from(map.values()).filter(e => e && !e.deleted);
        merged.sort((a, b) => new Date(b.timestamp || b.date) - new Date(a.timestamp || a.date));
        this._dualSave(this.EXPENSES_KEY, merged);
      }

      // Merge and save rep credits
      if (repCredits.length > 0) {
        const curRep = this.getRepCredits(null, true);
        const map = new Map();
        curRep.forEach(r => map.set(r.id, r));
        repCredits.forEach(r => map.set(r.id, { ...(map.get(r.id) || {}), ...r }));
        const merged = Array.from(map.values()).filter(r => r && !r.deleted);
        merged.sort((a, b) => new Date(b.timestamp || b.takenDate) - new Date(a.timestamp || a.takenDate));
        this._dualSave(this.REP_CREDITS_KEY, merged);
      }

      // Apply cloud tombstone & settled lock registries FIRST so purged/settled records never resurrect
      if (tombstoneIdsFromCloud.length > 0) {
        tombstoneIdsFromCloud.forEach(tid => {
          if (tid) this._saveDeletedId('device_credit', tid, true);
        });
      }
      if (settledLocksFromCloud) {
        Object.entries(settledLocksFromCloud).forEach(([sid, meta]) => {
          if (sid) this._saveSettledDeviceCreditLock(sid, meta || {}, true);
        });
      }

      // Merge and save device credits (100% quota safe, settlement-permanent & tombstone-protected)
      if (devCredits.length > 0 || tombstoneIdsFromCloud.length > 0 || settledLocksFromCloud) {
        const currentDev = this.getDeviceCredits();
        const devMap = new Map();
        currentDev.forEach(c => {
          if (c && c.id && !c.deleted && !this._isIdDeleted('device_credit', c.id)) {
            devMap.set(String(c.id).trim(), this._applyDeviceCreditSettledInvariant({ ...c }));
          }
        });

        devCredits.forEach(incoming => {
          if (!incoming || !incoming.id) return;
          const incId = String(incoming.id).trim();
          incoming.id = incId;
          if (incoming.deleted || this._isIdDeleted('device_credit', incId)) {
            devMap.delete(incId);
            this._saveDeletedId('device_credit', incId, true);
            // If an active non-tombstone copy came from cloud for a locally deleted ID, overwrite cloud with tombstone!
            if (!incoming.deleted && window.FS) {
              const tomb = { id: incId, deleted: true, deletedAt: new Date().toISOString(), docType: 'device_credit' };
              window.FS.collection('payment_tracker_updates').doc('devcred_' + incId).set(tomb).catch(() => {});
            }
            return;
          }

          const local = devMap.get(incId);
          if (!local) {
            this._applyDeviceCreditSettledInvariant(incoming);
            if (incoming.status === 'settled') {
              this._saveSettledDeviceCreditLock(incId, { settledAt: incoming.settledAt }, true);
            }
            devMap.set(incId, incoming);
          } else {
            // SETTLEMENT IS SACRED: Once settled locally, in lock registry, or in cloud, it can NEVER revert to active
            const isLockedSettled = this._isDeviceCreditSettledLocked(incId);
            const isLocalSettled = local.status === 'settled' || (parseFloat(local.balanceDue) <= 0.01 && (parseFloat(local.totalPrice) || 0) > 0);
            const isIncomingSettled = incoming.status === 'settled' || (parseFloat(incoming.balanceDue) <= 0.01 && (parseFloat(incoming.totalPrice) || 0) > 0);
            const mustBeSettled = isLockedSettled || isLocalSettled || isIncomingSettled;

            // Merge payments arrays deduplicating by payment id / date+amount
            const payMap = new Map();
            (local.payments || []).forEach(p => {
              const k = p.id || (p.date + '_' + p.amount);
              payMap.set(k, p);
            });
            (incoming.payments || []).forEach(p => {
              const k = p.id || (p.date + '_' + p.amount);
              payMap.set(k, { ...(payMap.get(k) || {}), ...p });
            });
            const mergedPayments = Array.from(payMap.values());

            const localTime = new Date(local.settledAt || local.updatedAt || local.createdAt || local.agreementDate || 0).getTime();
            const incomingTime = new Date(incoming.settledAt || incoming.updatedAt || incoming.createdAt || incoming.agreementDate || 0).getTime();
            const base = localTime >= incomingTime ? { ...incoming, ...local } : { ...local, ...incoming };
            base.id = incId;
            base.payments = mergedPayments;

            const totPrice = parseFloat(base.totalPrice) || 0;
            const downPay = parseFloat(base.downPayment) || 0;
            const totalPaidPayments = mergedPayments.reduce((sum, p) => sum + (parseFloat(p.amount) || 0), 0);
            const calcBalance = Math.max(0, totPrice - downPay - totalPaidPayments);

            if (mustBeSettled || calcBalance <= 0.01) {
              base.status = 'settled';
              base.balanceDue = 0;
              base.settledAt = local.settledAt || incoming.settledAt || base.updatedAt || new Date().toISOString();
              this._saveSettledDeviceCreditLock(incId, { settledAt: base.settledAt }, true);
            } else {
              base.status = 'active';
              base.balanceDue = calcBalance;
            }

            // CRITICAL: Always preserve real photos & signatures from whichever has valid data
            const isValidImg = (str) => typeof str === 'string' && str.length > 50 && (str.startsWith('data:image') || str.startsWith('http') || str.startsWith('blob:'));
            ['customerPhoto', 'devicePhoto', 'nicFrontPhoto', 'nicBackPhoto', 'signature'].forEach(prop => {
              if (isValidImg(local[prop]) && !isValidImg(incoming[prop])) {
                base[prop] = local[prop];
              } else if (isValidImg(incoming[prop])) {
                base[prop] = incoming[prop];
              } else if (base[prop] === '[stored_in_idb]' || !isValidImg(base[prop])) {
                base[prop] = '';
              }
            });

            devMap.set(incId, base);
          }
        });

        const mergedDev = Array.from(devMap.values())
          .filter(c => c && !c.deleted && !this._isIdDeleted('device_credit', c.id))
          .map(c => this._applyDeviceCreditSettledInvariant(c));
        mergedDev.sort((a, b) => new Date(b.createdAt || b.agreementDate) - new Date(a.createdAt || a.agreementDate));
        this._dualSave(this.DEVICE_CREDITS_KEY, mergedDev);
      }

      // Merge and save customer credits (settlement-permanent & tombstone-protected)
      if (credits.length > 0) {
        const curCred = this.getCredits(null, true);
        const map = new Map();
        curCred.forEach(c => {
          if (!c.deleted && !this._isIdDeleted('credit', c.id)) {
            map.set(c.id, c);
          }
        });

        credits.forEach(incoming => {
          if (!incoming || !incoming.id) return;
          if (incoming.deleted || this._isIdDeleted('credit', incoming.id)) {
            map.delete(incoming.id);
            this._saveDeletedId('credit', incoming.id);
            return;
          }

          const local = map.get(incoming.id);
          if (!local) {
            map.set(incoming.id, incoming);
          } else {
            const isLocalSettled = local.status === 'paid' || local.settledAt;
            const isIncomingSettled = incoming.status === 'paid' || incoming.settledAt;
            const mustBeSettled = isLocalSettled || isIncomingSettled;

            const localTime = new Date(local.settledAt || local.updatedAt || local.timestamp || 0).getTime();
            const incomingTime = new Date(incoming.settledAt || incoming.updatedAt || incoming.timestamp || 0).getTime();

            const merged = localTime >= incomingTime ? { ...incoming, ...local } : { ...local, ...incoming };
            if (mustBeSettled) {
              merged.status = 'paid';
              merged.settledAt = local.settledAt || incoming.settledAt || new Date().toISOString();
            }
            map.set(incoming.id, merged);
          }
        });

        const mergedCred = Array.from(map.values()).filter(c => !c.deleted && !this._isIdDeleted('credit', c.id));
        mergedCred.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
        this._dualSave(this.CREDITS_KEY, mergedCred);
      }

      // Merge router expenses
      if (routerExpenses.length > 0) {
        const curRouters = this.getRouterExpenses(null);
        const map = new Map();
        curRouters.forEach(r => map.set(r.id, r));
        routerExpenses.forEach(r => map.set(r.id, { ...(map.get(r.id) || {}), ...r }));
        this._dualSave(this.ROUTER_EXPENSES_KEY, Array.from(map.values()).filter(r => r && !r.deleted));
      }

      // Merge distributor topups
      if (distributorTopups.length > 0) {
        const curTopups = this.getDistributorTopups(null);
        const map = new Map();
        curTopups.forEach(t => map.set(t.id, t));
        distributorTopups.forEach(t => map.set(t.id, { ...(map.get(t.id) || {}), ...t }));
        this._dualSave(this.DISTRIBUTOR_TOPUPS_KEY, Array.from(map.values()).filter(t => t && !t.deleted));
      }

      // Merge and save bank transactions & cash handovers
      if (bankTransactions.length > 0) {
        const curBtx = this.getBankTransactions(null);
        const map = new Map();
        curBtx.forEach(b => map.set(b.id, b));
        bankTransactions.forEach(b => map.set(b.id, { ...(map.get(b.id) || {}), ...b }));
        const merged = Array.from(map.values()).filter(b => b && !b.deleted);
        merged.sort((a, b) => new Date(b.timestamp || b.date) - new Date(a.timestamp || a.date));
        this._dualSave(this.BANK_TRANSACTIONS_KEY, merged);
      }

      // v77: merge Lesi Pay branch bills (tombstones remove them)
      if (branchBills.length > 0) {
        const map = new Map();
        (this._getStorage(this.BRANCH_BILLS_KEY, []) || []).forEach(b => b && map.set(b.id, b));
        branchBills.forEach(b => {
          if (b.deleted) { map.set(b.id, { id: b.id, deleted: true, deletedAt: b.deletedAt || '' }); return; }
          const cur = map.get(b.id);
          if (cur && cur.deleted) return;
          map.set(b.id, { ...(cur || {}), ...b });
        });
        this._dualSave(this.BRANCH_BILLS_KEY, Array.from(map.values()));
      }

      // v76: fix old cash Rep purchases once, only on fresh server data
      let repMigrated = false;
      if (!(snapshot && snapshot.metadata && snapshot.metadata.fromCache)) {
        repMigrated = this._migrateRepCashExpenses();
      }

      // v71: rebuild every shop's profit/loss from the merged records
      if (repMigrated || expenses.length > 0 || branchBills.length > 0 || ledgerTouched || credits.length > 0 || repCredits.length > 0 || routerExpenses.length > 0 ||
          distributorTopups.length > 0 || devCredits.length > 0) {
        this._invalidateLedger();
        this._recomputeAllComparisons();
      }

      if (window.App) {
        window.App.updateTopBarBadges();
        if (this._refreshDebounceTimer) clearTimeout(this._refreshDebounceTimer);
        this._refreshDebounceTimer = setTimeout(() => {
          if (window.App) {
            if (window.App.updateDashboardShiftStatusBanner) {
              window.App.updateDashboardShiftStatusBanner();
            }
            if (window.App.refreshPage) {
              window.App.refreshPage(window.App.currentPage);
            }
          }
        }, 150);
      }
    } catch (err) {
      console.error('Error processing Firestore updates snapshot:', err);
    }
  },

  async _syncToFirebase(collection, docId, data) {
    if (!window.FS) return false;
    
    // Safety guard: Project security rules only permit payment_tracker_updates & payment_tracker_shops
    let targetCol = collection;
    if (targetCol !== 'payment_tracker_shops') {
      targetCol = 'payment_tracker_updates';
    }

    try {
      this.setCloudSyncing(true);
      // Deep sanitize data to completely eliminate undefined values which cause Firestore set() to throw
      const cleanData = JSON.parse(JSON.stringify(data));
      await window.FS.collection(targetCol).doc(docId).set(cleanData, { merge: true });
      this.setCloudSyncing(false, true);
      return true;
    } catch (e) {
      console.error("Firebase set error", targetCol, docId, e);
      this.setCloudSyncing(false, false, e.message);
      if (window.App && window.App.showToast) {
        const isSizeErr = e.message && e.message.includes('exceeds maximum allowed size');
        if (isSizeErr) {
          window.App.showToast('❌ ඡායාරූප ප්‍රමාණය වැඩියි! කරුණාකර නැවත උත්සාහ කරන්න', 'error');
        } else {
          window.App.showToast('⚠️ Cloud Upload Error: ' + (e.message || 'Network issue'), 'error');
        }
      }
      return false;
    }
  },

  setCloudSyncing(isSyncing, isSuccess = true, errorMsg = '') {
    if (window.App && window.App.updateCloudSyncingUI) {
      window.App.updateCloudSyncingUI(isSyncing, isSuccess, errorMsg);
    }
  },

  _deleteFromFirebase(collection, docId) {
    if (window.FS) {
      let targetCol = collection;
      if (targetCol !== 'payment_tracker_shops') {
        targetCol = 'payment_tracker_updates';
      }
      window.FS.collection(targetCol).doc(docId).delete().catch(e => console.error("Firebase delete error", e));
    }
  },

  // ---- Quota-Safe Dual Save: Memory Cache + IndexedDB (Full) + localStorage (Safe) ----
  _dualSave(key, data) {
    // 1. Immediately update fast in-memory cache
    if (!this._cache) this._cache = {};
    this._cache[key] = data;
    this._ledgerVersion = (this._ledgerVersion || 0) + 1; // any data change invalidates the P/L ledger cache

    // 2. Save full data (including photos) to IndexedDB (virtually unlimited quota)
    try {
      IDB.save(key, data).catch(err => console.warn('IDB save error for ' + key, err));
    } catch (e) {
      console.warn('IDB save exception for ' + key, e);
    }

    // 3. Save to localStorage safely with quota protection
    this._safeLocalStorageSet(key, data);
  },

  _safeLocalStorageSet(key, data) {
    try {
      const json = JSON.stringify(data);
      localStorage.setItem(key, json);
    } catch (e) {
      // Quota exceeded: strip large base64 strings so metadata always fits in 5MB
      console.warn('localStorage quota exceeded for ' + key + '. Storing lightweight version in localStorage (IDB & Cache retain full data)...');
      try {
        if (Array.isArray(data)) {
          const lightweight = data.map(item => {
            if (!item || typeof item !== 'object') return item;
            const copy = { ...item };
            if (copy.customerPhoto && copy.customerPhoto.length > 500) copy.customerPhoto = '';
            if (copy.devicePhoto && copy.devicePhoto.length > 500) copy.devicePhoto = '';
            if (copy.phoneBoxPhoto && copy.phoneBoxPhoto.length > 500) copy.phoneBoxPhoto = '';
            if (copy.nicFrontPhoto && copy.nicFrontPhoto.length > 500) copy.nicFrontPhoto = '';
            if (copy.nicBackPhoto && copy.nicBackPhoto.length > 500) copy.nicBackPhoto = '';
            if (copy.receiptPhoto && copy.receiptPhoto.length > 500) copy.receiptPhoto = '';
            return copy;
          });
          localStorage.setItem(key, JSON.stringify(lightweight));
        }
      } catch (fallbackErr) {
        console.warn('Could not save even lightweight ' + key + ' to localStorage:', fallbackErr);
      }
    }
  },

  // ---- Page close warning ----
  _setupBeforeUnload() {
    window.addEventListener('beforeunload', (e) => {
      // Sync all data to IDB before closing
      const shops = this.getShops();
      const updates = this.getUpdates();
      if (shops.length > 0 || updates.length > 0) {
        IDB.save(this.SHOPS_KEY, shops);
        IDB.save(this.UPDATES_KEY, updates);
        IDB.save(this.ACTIVE_SHOP_KEY, this.getActiveShopId());
      }
    });
  },

  // ---- Shop CRUD ----
  getShops(includeDeleted = false) {
    const shops = this._getStorage(this.SHOPS_KEY, []);
    const arr = Array.isArray(shops) ? shops : [];
    if (includeDeleted) return arr;
    return arr.filter(s => s && !s.deleted);
  },

  saveShops(shops) {
    this._dualSave(this.SHOPS_KEY, shops);
  },

  addShop(name) {
    const shops = this.getShops();
    const shop = {
      id: 'shop_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
      name: name.trim(),
      cashierPassword: '1234567',
      cashiers: [],
      createdAt: new Date().toISOString()
    };
    shops.push(shop);
    this.saveShops(shops);
    this._syncToFirebase('payment_tracker_shops', shop.id, shop);
    
    // If first shop, set as active
    if (shops.length === 1) {
      this.setActiveShop(shop.id);
    }
    return shop;
  },

  updateShop(id, dataOrName) {
    const shops = this.getShops(true);
    const idx = shops.findIndex(s => s.id === id);
    if (idx !== -1) {
      if (typeof dataOrName === 'string') {
        shops[idx].name = dataOrName.trim();
      } else if (typeof dataOrName === 'object') {
        Object.assign(shops[idx], dataOrName);
        if (shops[idx].name) shops[idx].name = shops[idx].name.trim();
      }
      this.saveShops(shops);
      this._syncToFirebase('payment_tracker_shops', id, shops[idx]);
    }
    return shops[idx];
  },

  getShopPassword(shopId) {
    const s = this.getShop(shopId);
    if (!s) return '1234567';
    return String(s.cashierPassword || '1234567').trim() || '1234567';
  },

  setShopCashierPassword(shopId, password) {
    const shops = this.getShops(true);
    const s = shops.find(sh => sh.id === shopId);
    if (!s) return false;
    s.cashierPassword = String(password || '').trim() || '1234567';
    this.saveShops(shops);
    this._syncToFirebase('payment_tracker_shops', shopId, s);
    return true;
  },

  getShopCashiers(shopId) {
    const s = this.getShop(shopId);
    if (!s) return [];
    if (Array.isArray(s.cashiers) && s.cashiers.length > 0) {
      return s.cashiers.map(c => String(c || '').trim()).filter(Boolean);
    }
    return [];
  },

  addCashierToShop(shopId, cashierName) {
    const name = (cashierName || '').trim();
    if (!name) return false;
    const shops = this.getShops(true);
    const s = shops.find(sh => sh.id === shopId);
    if (!s) return false;
    if (!Array.isArray(s.cashiers)) s.cashiers = [];
    if (!s.cashiers.includes(name)) {
      s.cashiers.push(name);
      this.saveShops(shops);
      this._syncToFirebase('payment_tracker_shops', shopId, s);
    }
    return true;
  },

  removeCashierFromShop(shopId, cashierName) {
    const shops = this.getShops(true);
    const s = shops.find(sh => sh.id === shopId);
    if (!s || !Array.isArray(s.cashiers)) return false;
    s.cashiers = s.cashiers.filter(c => c !== cashierName);
    this.saveShops(shops);
    this._syncToFirebase('payment_tracker_shops', shopId, s);
    return true;
  },

  deleteShop(id) {
    let shops = this.getShops(true);
    let idx = shops.findIndex(s => s.id === id);
    if (idx !== -1) {
      shops[idx].deleted = true;
      shops[idx].deletedAt = Date.now();
      this.saveShops(shops);
      this._syncToFirebase('payment_tracker_shops', id, shops[idx]);
    }

    // Reset active if deleted
    // Reset active if deleted
    if (this.getActiveShopId() === id) {
      const activeShops = this.getShops(false);
      this.setActiveShop(activeShops.length > 0 ? activeShops[0].id : null);
    }
  },

  recoverShop(id) {
    let shops = this.getShops(true);
    let idx = shops.findIndex(s => s.id === id);
    if (idx !== -1) {
      shops[idx].deleted = false;
      delete shops[idx].deletedAt;
      this.saveShops(shops);
      this._syncToFirebase('payment_tracker_shops', id, shops[idx]);
    }
  },

  getActiveShopId() {
    let id = '';
    try {
      id = (this._cache && this._cache[this.ACTIVE_SHOP_KEY]) || localStorage.getItem(this.ACTIVE_SHOP_KEY) || '';
    } catch (e) {
      id = (this._cache && this._cache[this.ACTIVE_SHOP_KEY]) || '';
    }
    const shops = this.getShops(false);
    if (shops.length > 0) {
      if (!id || !shops.some(s => s.id === id)) {
        id = shops[0].id;
        this.setActiveShop(id);
      }
    }
    return id || '';
  },

  setActiveShop(id) {
    if (!this._cache) this._cache = {};
    if (id) {
      this._cache[this.ACTIVE_SHOP_KEY] = id;
      try { localStorage.setItem(this.ACTIVE_SHOP_KEY, id); } catch (e) {}
      if (window.IDB && typeof IDB.save === 'function') IDB.save(this.ACTIVE_SHOP_KEY, id).catch(() => {});
    } else {
      delete this._cache[this.ACTIVE_SHOP_KEY];
      try { localStorage.removeItem(this.ACTIVE_SHOP_KEY); } catch (e) {}
      if (window.IDB && typeof IDB.remove === 'function') IDB.remove(this.ACTIVE_SHOP_KEY).catch(() => {});
    }
  },

  getActiveShop() {
    const id = this.getActiveShopId();
    if (!id) return null;
    return this.getShops().find(s => s.id === id) || null;
  },

  getMainShop() {
    const shops = this.getShops(false);
    if (!shops || shops.length === 0) return null;
    // 1. Primary rule: Find the shop with "MAIN" in its name (e.g. "MAIN SHOP")
    let main = shops.find(s => s.name && s.name.toUpperCase().includes('MAIN'));
    if (main) return main;
    // 2. Explicit flag isSuperAdmin
    main = shops.find(s => s.isSuperAdmin);
    if (main) return main;
    // 3. Fallback only if no shop is named MAIN
    return shops[0] || null;
  },

  isMainShop(shopId) {
    if (!shopId) return false;
    const main = this.getMainShop();
    return !!(main && main.id === shopId);
  },

  getShopSlug(shop) {
    if (!shop) return '';
    if (this.isMainShop(shop.id)) return 'main';
    const clean = (shop.name || '')
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    return clean || shop.id;
  },

  findShopBySlugOrId(slugOrId) {
    if (!slugOrId) return null;
    const q = String(slugOrId).toLowerCase().trim();
    const shops = this.getShops(false);
    if (q === 'main' || q === 'admin') {
      return this.getMainShop();
    }
    // 1. Exact ID
    let found = shops.find(s => s.id && s.id.toLowerCase() === q);
    if (found) return found;
    // 2. Exact slug
    found = shops.find(s => this.getShopSlug(s) === q);
    if (found) return found;
    // 3. Normalized name comparison
    const normQ = q.replace(/[\s\-_]+/g, '');
    found = shops.find(s => (s.name || '').toLowerCase().replace(/[\s\-_]+/g, '') === normQ);
    if (found) return found;
    // 4. Substring match
    found = shops.find(s => (s.name || '').toLowerCase().includes(normQ) || normQ.includes((s.name || '').toLowerCase()));
    return found || null;
  },

  getShop(id) {
    if (!id) return null;
    return this.getShops(true).find(s => s.id === id) || null;
  },

  // ---- Updates CRUD ----
  getUpdates(includeDeleted = false) {
    const raw = this._getStorage(this.UPDATES_KEY, []);
    let allUpdates = Array.isArray(raw) ? raw : [];
    // v71: never surface deleted (tombstoned) updates
    if (allUpdates.some(u => !u || u.deleted)) {
      allUpdates = allUpdates.filter(u => u && !u.deleted);
      this._cache[this.UPDATES_KEY] = allUpdates;
    }
    if (includeDeleted) return allUpdates;
    
    // Filter out updates from deleted shops
    const activeShopIds = new Set(this.getShops(false).map(s => s.id));
    return allUpdates.filter(u => activeShopIds.has(u.shopId));
  },

  saveUpdates(updates) {
    this._dualSave(this.UPDATES_KEY, updates);
  },

  getUpdatesForShop(shopId) {
    if (!shopId || shopId === 'all') {
      return this.getUpdates().sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
    }
    const isMain = this.isMainShop(shopId);
    return this.getUpdates()
      .filter(u => u.shopId === shopId || (isMain && !u.shopId))
      .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
  },

  getUpdatesForShopByDate(shopId, date) {
    return this.getUpdatesForShop(shopId)
      .filter(u => u.date === date)
      .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
  },

  getLastUpdate(shopId) {
    const updates = this.getUpdatesForShop(shopId);
    return updates.length > 0 ? updates[0] : null;
  },

  getLastUpdateBefore(shopId, timestamp) {
    const updates = this.getUpdatesForShop(shopId)
      .filter(u => new Date(u.timestamp) < new Date(timestamp))
      .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
    return updates.length > 0 ? updates[0] : null;
  },

  // Extract values from any update (legacy or 2-track format)
  extractValues(u) {
    if (!u) {
      return {
        dialog: 0, mobitel: 0, airtel: 0, hutch: 0, ezcash: 0,
        simTotal: 0, reloadCash: 0, reloadHubCash: 0, reloadDrawerTotal: 0, reloadTotal: 0,
        banks: [], totalBankAcct: 0, totalBankCash: 0, bankTotal: 0,
        totalCash: 0, cashInDrawer: 0, totalCapital: 0,
        reloadDenominations: null, hubDenominations: null
      };
    }

    // 1. Reload SIMs Extraction (Pure Telecom SIM Balances)
    let dialog = 0, mobitel = 0, airtel = 0, hutch = 0, ezcash = 0;
    let reloadCash = 0, reloadHubCash = 0, simTotal = 0;

    if (u.reload && typeof u.reload === 'object') {
      dialog = parseFloat(u.reload.dialog) || 0;
      mobitel = parseFloat(u.reload.mobitel) || 0;
      airtel = parseFloat(u.reload.airtel) || 0;
      hutch = parseFloat(u.reload.hutch) || 0;
      ezcash = parseFloat(u.reload.ezcash) || 0;
      reloadCash = parseFloat(u.reload.cashInDrawer) || 0;
      reloadHubCash = parseFloat(u.reload.hubCash) || 0;
      simTotal = dialog + mobitel + airtel + hutch + ezcash;
      if (simTotal === 0 && u.reload.simTotal !== undefined) {
        simTotal = parseFloat(u.reload.simTotal) || 0;
      }
      // If legacy u.reload.total bundled cash and simTotal was 0:
      if (simTotal === 0 && u.reload.total !== undefined) {
        const rTot = parseFloat(u.reload.total) || 0;
        simTotal = Math.max(0, rTot - reloadCash - reloadHubCash);
      }
    } else if (u.simTotal !== undefined) {
      simTotal = parseFloat(u.simTotal) || 0;
      reloadCash = parseFloat(u.cashInDrawer) || 0;
    }

    const reloadDrawerTotal = reloadCash + reloadHubCash;
    const reloadTotal = simTotal + reloadDrawerTotal;

    // 2. Bank Extraction (Pure Bank Accounts)
    let banks = [];
    let totalBankAcct = 0;
    let totalBankCash = 0;
    let bankTotal = 0;

    if (u.mobileRental && typeof u.mobileRental === 'object') {
      if (Array.isArray(u.mobileRental.banks)) {
        banks = u.mobileRental.banks.map(b => ({
          bank: b.bank || '',
          accountAmount: parseFloat(b.accountAmount) || 0,
          cashInDrawer: parseFloat(b.cashInDrawer) || 0,
          total: (parseFloat(b.accountAmount) || 0) + (parseFloat(b.cashInDrawer) || 0)
        }));
        banks.forEach(b => {
          totalBankAcct += b.accountAmount;
          totalBankCash += b.cashInDrawer;
        });
      }
      if (totalBankAcct === 0 && u.mobileRental.totalAccountAmount !== undefined) {
        totalBankAcct = parseFloat(u.mobileRental.totalAccountAmount) || 0;
      }
      if (totalBankCash === 0 && u.mobileRental.totalCashInDrawer !== undefined) {
        totalBankCash = parseFloat(u.mobileRental.totalCashInDrawer) || 0;
      }
      if (totalBankAcct === 0 && totalBankCash === 0 && u.mobileRental.grandTotal !== undefined) {
        totalBankAcct = parseFloat(u.mobileRental.grandTotal) || 0;
      }
      bankTotal = totalBankAcct + totalBankCash;
    } else if (u.bankTotal !== undefined) {
      bankTotal = parseFloat(u.bankTotal) || 0;
      totalBankAcct = bankTotal;
    }

    // 3. Physical Cash in Drawer
    const totalCash = reloadCash + reloadHubCash + totalBankCash;

    // 4. Shop Total Capital = [Section 1 + Section 2 (Reload Total)] + [Section 3 (Bank Total)]
    let totalCapital = reloadTotal + bankTotal;
    if (u.totalCapital !== undefined) {
      const storedCap = parseFloat(u.totalCapital) || 0;
      if (storedCap > 0 && Math.abs(storedCap - totalCapital) < 5) {
        totalCapital = storedCap;
      }
    }

    // 5. Credit & Net Capital Snapshot (Receivables & Payables)
    const hasCreditSnapshot = (u.netCapital !== undefined);
    const customerCreditsPending = (u.customerCreditsPending !== undefined) ? (parseFloat(u.customerCreditsPending) || 0) : 0;
    const repCreditsPending = (u.repCreditsPending !== undefined) ? (parseFloat(u.repCreditsPending) || 0) : 0;
    const grossCapital = (u.grossCapital !== undefined) ? (parseFloat(u.grossCapital) || 0) : (totalCapital + customerCreditsPending);
    const netCapital = hasCreditSnapshot ? (parseFloat(u.netCapital) || 0) : (grossCapital - repCreditsPending);

    return {
      dialog, mobitel, airtel, hutch, ezcash,
      simTotal, // Pure SIM Float
      reloadCash,
      reloadHubCash,
      reloadDrawerTotal,
      reloadTotal, // SIMs + Drawer Cash
      banks,
      totalBankAcct,
      totalBankCash,
      bankTotal, // Bank Accounts + Bank Cash Total
      totalCash, // Pure Cash in Drawer Total
      cashInDrawer: totalCash,
      totalCapital, // Physical Reload Total + Bank Total
      customerCreditsPending,
      repCreditsPending,
      grossCapital, // Physical + Pending Customer Credits
      netCapital,   // Gross Capital - Pending Rep Credits
      hasCreditSnapshot,
      reloadDenominations: (u.reload && u.reload.denominations) ? u.reload.denominations : null,
      hubDenominations: (u.reload && u.reload.hubDenominations) ? u.reload.hubDenominations : null
    };
  },

  _migrateLegacyUpdates() {
    try {
      const raw = this._getStorage(this.UPDATES_KEY, []);
      if (!Array.isArray(raw) || raw.length === 0) return;

      let modified = false;
      const shops = this.getShops(true);

      shops.forEach(shop => {
        const shopUpdates = raw.filter(u => u.shopId === shop.id)
          .sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));

        for (let i = 0; i < shopUpdates.length; i++) {
          const u = shopUpdates[i];
          const vals = this.extractValues(u);

          if (!u.reload || typeof u.reload !== 'object' || u.reload.total === undefined) {
            u.reload = {
              dialog: vals.dialog,
              mobitel: vals.mobitel,
              airtel: vals.airtel,
              hutch: vals.hutch,
              ezcash: vals.ezcash,
              simTotal: vals.simTotal,
              cashInDrawer: vals.reloadCash,
              total: vals.reloadTotal
            };
            modified = true;
          }

          if (!u.mobileRental || typeof u.mobileRental !== 'object' || u.mobileRental.grandTotal === undefined) {
            u.mobileRental = {
              banks: vals.banks,
              totalAccountAmount: vals.totalBankAcct,
              totalCashInDrawer: vals.totalBankCash,
              grandTotal: vals.bankTotal
            };
            modified = true;
          }

          u.totalCapital = vals.totalCapital;
          u.simTotal = vals.simTotal;
          u.bankTotal = vals.bankTotal;
          u.cashInDrawer = vals.totalCash;
          u.reloadTotal = vals.reloadTotal;

          modified = true;
        }
      });

      if (modified) {
        this.saveUpdates(raw);
      }
      // v71: rebuild every comparison with the ledger engine (fixes earlier stale values)
      this._invalidateLedger();
      this._recomputeAllComparisons();
    } catch (e) {
      console.error('Migration error:', e);
    }
  },

  addUpdate(updateData) {
    const updates = this.getUpdates(true);
    const now = new Date();
    const targetDate = updateData.date || this.getTodayDate();

    const reloadDialog = parseFloat(updateData.reload?.dialog) || 0;
    const reloadMobitel = parseFloat(updateData.reload?.mobitel) || 0;
    const reloadAirtel = parseFloat(updateData.reload?.airtel) || 0;
    const reloadHutch = parseFloat(updateData.reload?.hutch) || 0;
    const reloadEzcash = parseFloat(updateData.reload?.ezcash) || 0;
    const reloadCash = parseFloat(updateData.reload?.cashInDrawer) || 0;
    const reloadHubCash = parseFloat(updateData.reload?.hubCash) || 0;
    const reloadSimTotal = reloadDialog + reloadMobitel + reloadAirtel + reloadHutch + reloadEzcash;
    const reloadDrawerTotal = reloadCash + reloadHubCash;
    let reloadTotal = reloadSimTotal + reloadDrawerTotal;
    if (reloadTotal === 0 && updateData.simTotal !== undefined) {
      reloadTotal = parseFloat(updateData.simTotal) || 0;
    }

    // Process banks
    const banks = Array.isArray(updateData.mobileRental?.banks) ? updateData.mobileRental.banks.map(b => {
      const acct = parseFloat(b.accountAmount) || 0;
      const cash = parseFloat(b.cashInDrawer) || 0;
      return {
        bank: b.bank || '',
        accountAmount: acct,
        cashInDrawer: cash,
        total: acct + cash
      };
    }) : [];

    let totalBankAcct = 0;
    let totalBankCash = 0;
    let bankGrandTotal = 0;

    if (banks.length > 0) {
      banks.forEach(b => {
        totalBankAcct += b.accountAmount;
        totalBankCash += b.cashInDrawer;
        bankGrandTotal += b.total;
      });
    } else if (updateData.bankTotal !== undefined) {
      bankGrandTotal = parseFloat(updateData.bankTotal) || 0;
    }

    const totalCapital = reloadTotal + bankGrandTotal;
    const totalCash = reloadCash + totalBankCash;

    // Process adjustments
    const updateId = 'upd_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5);

    const credits = Array.isArray(updateData.adjustments?.credits) ? updateData.adjustments.credits.map(c => ({
      id: 'cred_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
      shopId: updateData.shopId,
      updateId,
      customerName: (c.customerName || '').trim(),
      phone: (c.phone || '').trim(),
      network: c.network || 'Dialog',
      amount: parseFloat(c.amount) || 0,
      timestamp: now.toISOString(),
      date: targetDate,
      status: 'pending',
      note: (c.note || '').trim()
    })).filter(c => c.amount > 0 && c.customerName) : [];

    const routerExpenses = Array.isArray(updateData.adjustments?.routers) ? updateData.adjustments.routers.map(r => ({
      id: 'rexp_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
      shopId: updateData.shopId,
      updateId,
      routerName: (r.routerName || 'Shop Router').trim(),
      network: r.network || 'Dialog',
      amount: parseFloat(r.amount) || 0,
      timestamp: now.toISOString(),
      date: targetDate,
      note: (r.note || '').trim()
    })).filter(r => r.amount > 0) : [];

    const distributorTopups = Array.isArray(updateData.adjustments?.topups) ? updateData.adjustments.topups.map(t => ({
      id: 'topup_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
      shopId: updateData.shopId,
      updateId,
      distributorName: (t.distributorName || 'Distributor').trim(),
      networkOrBank: t.networkOrBank || 'Dialog',
      amount: parseFloat(t.amount) || 0,
      timestamp: now.toISOString(),
      date: targetDate,
      note: (t.note || '').trim()
    })).filter(t => t.amount > 0) : [];

    const creditsTotal = credits.reduce((sum, c) => sum + c.amount, 0);
    const routersTotal = routerExpenses.reduce((sum, r) => sum + r.amount, 0);
    const topupsTotal = distributorTopups.reduce((sum, t) => sum + t.amount, 0);

    const update = {
      id: updateId,
      shopId: updateData.shopId,
      empName: updateData.empName || '',
      jobRole: updateData.jobRole || '',
      date: targetDate,
      timestamp: now.toISOString(),
      reload: {
        dialog: reloadDialog,
        mobitel: reloadMobitel,
        airtel: reloadAirtel,
        hutch: reloadHutch,
        ezcash: reloadEzcash,
        simTotal: reloadSimTotal,
        cashInDrawer: reloadCash,
        hubCash: reloadHubCash,
        drawerTotal: reloadDrawerTotal,
        total: reloadTotal
      },
      mobileRental: {
        banks,
        totalAccountAmount: totalBankAcct,
        totalCashInDrawer: totalBankCash,
        grandTotal: bankGrandTotal
      },
      adjustments: {
        credits,
        routerExpenses,
        distributorTopups,
        creditsTotal,
        routersTotal,
        topupsTotal
      },
      totalCapital,
      customerCreditsPending: 0,
      repCreditsPending: 0,
      grossCapital: totalCapital,
      netCapital: totalCapital,
      notes: updateData.notes || '',
      // Canonical helpers for backwards compatibility:
      simTotal: reloadSimTotal,
      bankTotal: bankGrandTotal,
      cashInDrawer: totalCash,
      reloadTotal,
      comparison: null
    };

    this._applyCreditSnapshotToUpdate(update);

    // Save linked adjustments to persistence tables (BEFORE the comparison, so the
    // ledger sees the credits given in this very update)
    if (credits.length > 0) {
      credits.forEach(c => { c.docType = 'credit'; });
      const existingCredits = this.getCredits(null, true);
      this.saveCredits([...credits, ...existingCredits]);
      // v71: in-form credits were previously saved on this device only; push them to the cloud too
      credits.forEach(c => this._syncToFirebase('payment_tracker_updates', 'cred_' + c.id, c));
    }
    if (routerExpenses.length > 0) {
      routerExpenses.forEach(r => { r.docType = 'router_expense'; });
      const existingRouters = this.getRouterExpenses(null);
      this.saveRouterExpenses([...routerExpenses, ...existingRouters]);
    }
    if (distributorTopups.length > 0) {
      distributorTopups.forEach(t => { t.docType = 'distributor_topup'; });
      const existingTopups = this.getDistributorTopups(null);
      this.saveDistributorTopups([...distributorTopups, ...existingTopups]);
    }

    updates.push(update);
    this.saveUpdates(updates);
    // Recompute with the ledger engine (fills credit snapshot + comparison of this update)
    this._afterLedgerChange(update.shopId);
    this._syncToFirebase('payment_tracker_updates', update.id, update);
    this.autoBackup();

    return update;
  },

  editUpdate(updateId, updateData) {
    const updates = this.getUpdates(true);
    const index = updates.findIndex(u => u.id === updateId);
    if (index === -1) return null;

    const existingUpdate = updates[index];

    if (updateData.date) {
      existingUpdate.date = updateData.date;
    }
    existingUpdate.updatedAt = new Date().toISOString();
    existingUpdate.empName = updateData.empName || existingUpdate.empName;
    existingUpdate.jobRole = updateData.jobRole || existingUpdate.jobRole;

    const reloadDialog = parseFloat(updateData.reload?.dialog) || 0;
    const reloadMobitel = parseFloat(updateData.reload?.mobitel) || 0;
    const reloadAirtel = parseFloat(updateData.reload?.airtel) || 0;
    const reloadHutch = parseFloat(updateData.reload?.hutch) || 0;
    const reloadEzcash = parseFloat(updateData.reload?.ezcash) || 0;
    const reloadCash = parseFloat(updateData.reload?.cashInDrawer) || 0;
    const reloadHubCash = parseFloat(updateData.reload?.hubCash) || 0;
    const reloadSimTotal = reloadDialog + reloadMobitel + reloadAirtel + reloadHutch + reloadEzcash;
    const reloadDrawerTotal = reloadCash + reloadHubCash;
    let reloadTotal = reloadSimTotal + reloadDrawerTotal;
    if (reloadTotal === 0 && updateData.simTotal !== undefined) {
      reloadTotal = parseFloat(updateData.simTotal) || 0;
    }

    const banks = Array.isArray(updateData.mobileRental?.banks) ? updateData.mobileRental.banks.map(b => {
      const acct = parseFloat(b.accountAmount) || 0;
      const cash = parseFloat(b.cashInDrawer) || 0;
      return {
        bank: b.bank || '',
        accountAmount: acct,
        cashInDrawer: cash,
        total: acct + cash
      };
    }) : [];

    let totalBankAcct = 0;
    let totalBankCash = 0;
    let bankGrandTotal = 0;

    if (banks.length > 0) {
      banks.forEach(b => {
        totalBankAcct += b.accountAmount;
        totalBankCash += b.cashInDrawer;
        bankGrandTotal += b.total;
      });
    } else if (updateData.bankTotal !== undefined) {
      bankGrandTotal = parseFloat(updateData.bankTotal) || 0;
    }

    const totalCapital = reloadTotal + bankGrandTotal;
    const totalCash = reloadCash + totalBankCash;

    existingUpdate.reload = {
      dialog: reloadDialog,
      mobitel: reloadMobitel,
      airtel: reloadAirtel,
      hutch: reloadHutch,
      ezcash: reloadEzcash,
      simTotal: reloadSimTotal,
      cashInDrawer: reloadCash,
      hubCash: parseFloat(updateData.reload?.hubCash) || 0,
      drawerTotal: reloadCash + (parseFloat(updateData.reload?.hubCash) || 0),
      total: reloadTotal,
      denominations: updateData.reload?.denominations || existingUpdate.reload?.denominations || null
    };
    existingUpdate.mobileRental = {
      banks,
      totalAccountAmount: totalBankAcct,
      totalCashInDrawer: totalBankCash,
      grandTotal: bankGrandTotal
    };
    existingUpdate.notes = updateData.notes !== undefined ? updateData.notes : (existingUpdate.notes || '');
    existingUpdate.totalCapital = totalCapital;
    existingUpdate.simTotal = reloadSimTotal;
    existingUpdate.bankTotal = bankGrandTotal;
    existingUpdate.cashInDrawer = totalCash;
    existingUpdate.reloadTotal = reloadTotal;

    this._applyCreditSnapshotToUpdate(existingUpdate);
    this.saveUpdates(updates);
    // v71: recompute this update AND every later update of the shop (the next update's
    // profit/loss depends on this one)
    this._afterLedgerChange(existingUpdate.shopId);
    this._syncToFirebase('payment_tracker_updates', existingUpdate.id, existingUpdate);
    this.autoBackup();

    return existingUpdate;
  },

  changeUpdateDate(updateId, newDate) {
    if (!newDate) return null;
    const updates = this.getUpdates(true);
    const idx = updates.findIndex(u => u.id === updateId);
    if (idx === -1) return null;

    updates[idx].date = newDate;
    updates[idx].updatedAt = new Date().toISOString();

    this.saveUpdates(updates);
    this._afterLedgerChange(updates[idx].shopId);
    this._syncToFirebase('payment_tracker_updates', updates[idx].id, updates[idx]);
    this.autoBackup();
    return updates[idx];
  },

  deleteUpdate(updateId) {
    let updates = this.getUpdates(true);
    const target = updates.find(u => u.id === updateId);
    updates = updates.filter(u => u.id !== updateId);
    this.saveUpdates(updates);
    // v71: keep a cloud tombstone (merge keeps the old figures for older app versions) so
    // other phones/PCs also remove it — a hard delete was never seen by other devices.
    this._saveDeletedId('update', updateId, true);
    this._syncToFirebase('payment_tracker_updates', updateId, { id: updateId, deleted: true, deletedAt: new Date().toISOString() });
    // The next update's profit/loss must now compare against the update before the deleted one
    if (target) this._afterLedgerChange(this._resolveShopIdForUpdate(target));
  },

  // ---- Customer Credits ----
  getCredits(shopId = null, includeSettled = true) {
    try {
      const all = this._getStorage(this.CREDITS_KEY, []);
      let credits = all.filter(c => c && !c.deleted && !this._isIdDeleted('credit', c.id));
      if (shopId && shopId !== 'all') {
        const isMain = this.isMainShop(shopId);
        credits = credits.filter(c => c.shopId === shopId || (isMain && !c.shopId));
      }
      if (!includeSettled) credits = credits.filter(c => c.status === 'pending');
      return credits.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
    } catch (e) {
      return [];
    }
  },

  saveCredits(credits) {
    const clean = Array.isArray(credits) ? credits.filter(c => c && !c.deleted && !this._isIdDeleted('credit', c.id)) : [];
    this._dualSave(this.CREDITS_KEY, clean);
  },

  addCredit(creditData) {
    const credits = this.getCredits(null, true);
    const now = new Date();
    const item = {
      id: 'cred_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
      shopId: creditData.shopId,
      updateId: creditData.updateId || null,
      customerName: (creditData.customerName || '').trim(),
      phone: (creditData.phone || '').trim(),
      network: creditData.network || 'Dialog',
      amount: parseFloat(creditData.amount) || 0,
      timestamp: creditData.timestamp || now.toISOString(),
      date: creditData.date || this.getTodayDate(),
      status: 'pending',
      note: (creditData.note || '').trim()
    };
    item.docType = 'credit';
    credits.unshift(item);
    this.saveCredits(credits);
    this._syncToFirebase('payment_tracker_updates', 'cred_' + item.id, item);

    // Deduct credit reload amount from the corresponding SIM in active balance (lastUpdate)
    if (item.shopId && item.amount > 0) {
      const lastUpdate = this.getLastUpdate(item.shopId);
      if (lastUpdate) {
        const amt = parseFloat(item.amount) || 0;
        const simKey = (item.network || 'dialog').toLowerCase().trim();
        if (!lastUpdate.reload) lastUpdate.reload = {};

        // v77: the last count does not hold this much on that SIM -> count it at the next update
        if (!this._canPost(lastUpdate, simKey, amt)) {
          item.postedToBalance = false;
          const cl = this.getCredits(null, true);
          const ci = cl.findIndex(c => c.id === item.id);
          if (ci !== -1) { cl[ci] = item; this.saveCredits(cl); }
          this._syncToFirebase('payment_tracker_updates', 'cred_' + item.id, item);
          if (item.shopId) this._afterLedgerChange(item.shopId);
          return item;
        }
        lastUpdate.reload[simKey] = Math.max(0, (parseFloat(lastUpdate.reload[simKey]) || 0) - amt);

        lastUpdate.reload.simTotal = Math.max(0, (parseFloat(lastUpdate.reload.simTotal) || 0) - amt);
        lastUpdate.reload.total = Math.max(0, (parseFloat(lastUpdate.reload.total) || 0) - amt);
        lastUpdate.simTotal = Math.max(0, (parseFloat(lastUpdate.simTotal) || 0) - amt);
        lastUpdate.reloadTotal = Math.max(0, (parseFloat(lastUpdate.reloadTotal) || 0) - amt);
        lastUpdate.totalCapital = Math.max(0, (parseFloat(lastUpdate.totalCapital) || 0) - amt);

        this._applyCreditSnapshotToUpdate(lastUpdate);
        const prevUpdate = this.getLastUpdateBefore(item.shopId, lastUpdate.timestamp);
        lastUpdate.comparison = this.calculateComparison(lastUpdate, prevUpdate);

        const allUpdates = this.getUpdates(true);
        const idx = allUpdates.findIndex(u => u.id === lastUpdate.id);
        if (idx !== -1) {
          allUpdates[idx] = lastUpdate;
          this.saveUpdates(allUpdates);
          this._syncToFirebase('payment_tracker_updates', lastUpdate.id, lastUpdate);
        }
      }
    }

    if (item.shopId) this._afterLedgerChange(item.shopId);
    return item;
  },

  settleCredit(creditId, settledNote = '', destination = { type: 'cash' }) {
    const credits = this.getCredits(null, true);
    const item = credits.find(c => c.id === creditId);
    if (!item) return false;

    item.status = 'paid';
    item.settledAt = new Date().toISOString();
    item.settledNote = settledNote;
    item.settledDestination = destination || { type: 'cash' };
    item.docType = 'credit';
    this.saveCredits(credits);
    this._syncToFirebase('payment_tracker_updates', 'cred_' + item.id, item);
    if (!item.id.startsWith('cred_')) {
      this._syncToFirebase('payment_tracker_updates', item.id, item);
    }

    // Rebalance into shop's active accounts and total capital!
    if (destination && destination.type !== 'none' && item.shopId) {
      const lastUpdate = this.getLastUpdate(item.shopId);
      if (lastUpdate) {
        const amt = parseFloat(item.amount) || 0;
        if (destination.type === 'cash') {
          if (!lastUpdate.reload) lastUpdate.reload = {};
          lastUpdate.reload.cashInDrawer = (parseFloat(lastUpdate.reload.cashInDrawer) || 0) + amt;
          lastUpdate.reload.total = (parseFloat(lastUpdate.reload.total) || 0) + amt;
          lastUpdate.cashInDrawer = (parseFloat(lastUpdate.cashInDrawer) || 0) + amt;
          lastUpdate.totalCapital = (parseFloat(lastUpdate.totalCapital) || 0) + amt;
        } else if (destination.type === 'bank') {
          if (!lastUpdate.mobileRental || typeof lastUpdate.mobileRental !== 'object') {
            lastUpdate.mobileRental = { banks: [], totalAccountAmount: 0, totalCashInDrawer: 0, grandTotal: 0 };
          }
          if (!Array.isArray(lastUpdate.mobileRental.banks)) {
            lastUpdate.mobileRental.banks = [];
          }
          const bankName = destination.bankName || 'Commercial Bank';
          let b = lastUpdate.mobileRental.banks.find(x => x.bank && x.bank.toLowerCase() === bankName.toLowerCase());
          if (!b) {
            b = { bank: bankName, accountAmount: 0, cashInDrawer: 0, total: 0 };
            lastUpdate.mobileRental.banks.push(b);
          }
          b.accountAmount = (parseFloat(b.accountAmount) || 0) + amt;
          b.total = (parseFloat(b.total) || 0) + amt;
          lastUpdate.mobileRental.totalAccountAmount = (parseFloat(lastUpdate.mobileRental.totalAccountAmount) || 0) + amt;
          lastUpdate.mobileRental.grandTotal = (parseFloat(lastUpdate.mobileRental.grandTotal) || 0) + amt;
          lastUpdate.bankTotal = (parseFloat(lastUpdate.bankTotal) || 0) + amt;
          lastUpdate.totalCapital = (parseFloat(lastUpdate.totalCapital) || 0) + amt;
        } else if (destination.type === 'sim') {
          const simKey = (destination.simName || 'dialog').toLowerCase();
          if (!lastUpdate.reload) lastUpdate.reload = {};
          lastUpdate.reload[simKey] = (parseFloat(lastUpdate.reload[simKey]) || 0) + amt;
          lastUpdate.reload.simTotal = (parseFloat(lastUpdate.reload.simTotal) || 0) + amt;
          lastUpdate.reload.total = (parseFloat(lastUpdate.reload.total) || 0) + amt;
          lastUpdate.simTotal = (parseFloat(lastUpdate.simTotal) || 0) + amt;
          lastUpdate.reloadTotal = (parseFloat(lastUpdate.reloadTotal) || 0) + amt;
          lastUpdate.totalCapital = (parseFloat(lastUpdate.totalCapital) || 0) + amt;
        }

        this._applyCreditSnapshotToUpdate(lastUpdate);
        const prevUpdate = this.getLastUpdateBefore(item.shopId, lastUpdate.timestamp);
        lastUpdate.comparison = this.calculateComparison(lastUpdate, prevUpdate);

        const allUpdates = this.getUpdates(true);
        const idx = allUpdates.findIndex(u => u.id === lastUpdate.id);
        if (idx !== -1) {
          allUpdates[idx] = lastUpdate;
          this.saveUpdates(allUpdates);
          this._syncToFirebase('payment_tracker_updates', lastUpdate.id, lastUpdate);
        }
      }
    }
    // v71: 'none' = customer paid but the money is counted at the NEXT update; the ledger
    // engine keeps the credit pending until then, so no false loss/profit appears.
    if (item.shopId) this._afterLedgerChange(item.shopId);

    return true;
  },

  deleteCredit(creditId) {
    let credits = this.getCredits(null, true);
    const item = credits.find(c => c.id === creditId);
    if (!item) return false;

    // v72: undo exactly what this credit did, on the update each step was POSTED into
    // (it used to add everything to the latest update -> a false loss on one update and a
    // false profit on another).
    if (item.shopId && (parseFloat(item.amount) || 0) > 0) {
      const amt = parseFloat(item.amount) || 0;
      const touched = new Map();
      // 1. SIM taken when the credit was given (a credit typed inside the Update form was already
      //    counted by staff, so nothing was taken from a saved balance)
      if (!item.updateId && item.postedToBalance !== false) {
        const u1 = this._findPostedUpdate(item.shopId, item.timestamp);
        if (u1 && this._adjustUpdateBalance(u1, item.network || 'dialog', amt)) touched.set(u1.id, u1);
      }
      // 2. Money that the settlement had put into a balance
      if (item.status === 'paid' && item.settledDestination && item.settledDestination.type !== 'none') {
        const dest = item.settledDestination;
        const u2 = this._findPostedUpdate(item.shopId, item.settledAt);
        if (u2) {
          const target = dest.type === 'cash' ? 'cash' : dest.type === 'bank' ? 'bank:' + (dest.bankName || '') : (dest.simName || 'dialog');
          if (this._adjustUpdateBalance(u2, target, -amt)) touched.set(u2.id, u2);
        }
      }
      if (touched.size) {
        const allUpdates = this.getUpdates(true);
        touched.forEach(u => {
          const idx = allUpdates.findIndex(x => x.id === u.id);
          if (idx !== -1) allUpdates[idx] = u;
        });
        this.saveUpdates(allUpdates);
        touched.forEach(u => this._syncToFirebase('payment_tracker_updates', u.id, u));
      }
    }

    // 1. Blacklist ID in tombstone store so it can never be resurrected
    this._saveDeletedId('credit', creditId);

    // 2. Filter local array
    credits = credits.filter(c => c.id !== creditId && !this._isIdDeleted('credit', c.id));
    this.saveCredits(credits);

    // 2.5 Refresh profit/loss after credit removal
    if (item.shopId) {
      this._afterLedgerChange(item.shopId);
    }

    // 3. Mark tombstone in Firestore (soft delete) so other devices instantly purge it
    const tombstone = {
      id: creditId,
      deleted: true,
      deletedAt: new Date().toISOString(),
      docType: 'credit'
    };
    this._syncToFirebase('payment_tracker_updates', 'cred_' + creditId, tombstone);

    // 4. Delete the OTHER docId variants from Firestore. v71: the 'cred_' + id doc is NOT deleted
    // any more — deleting it right after writing the tombstone erased the tombstone, so other
    // devices never learned about the deletion.
    if (creditId !== 'cred_' + creditId) this._syncToFirebase('payment_tracker_updates', creditId, tombstone);
    const bareCred = creditId.replace(/^cred_/, '');
    // never delete the doc that now holds the tombstone
    if (('cred_cred_' + bareCred) !== ('cred_' + creditId)) this._deleteFromFirebase('payment_tracker_updates', 'cred_cred_' + bareCred);
    if (bareCred !== creditId && bareCred !== ('cred_' + creditId)) this._deleteFromFirebase('payment_tracker_updates', bareCred);
    return true;
  },

  getCreditsStats(shopId = null) {
    const list = this.getCredits(shopId, true);
    let totalPending = 0;
    let countPending = 0;
    let totalSettled = 0;
    let countSettled = 0;
    list.forEach(c => {
      const amt = parseFloat(c.amount) || 0;
      if (c.status === 'paid') {
        totalSettled += amt;
        countSettled++;
      } else {
        totalPending += amt;
        countPending++;
      }
    });
    return {
      totalCreditGiven: totalPending + totalSettled,
      totalPending,
      countPending,
      totalSettled,
      countSettled
    };
  },

  // ---- Router Reload Expenses ----
  getRouterExpenses(shopId = null) {
    let list = (this._getStorage(this.ROUTER_EXPENSES_KEY, []) || []).filter(r => r && !r.deleted);
    if (shopId && shopId !== 'all') {
      const isMain = this.isMainShop(shopId);
      list = list.filter(r => r.shopId === shopId || (isMain && !r.shopId));
    }
    return list.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
  },

  saveRouterExpenses(list) {
    this._dualSave(this.ROUTER_EXPENSES_KEY, list);
  },

  addRouterExpense(data) {
    const list = this.getRouterExpenses(null);
    const now = new Date();
    const item = {
      id: 'rexp_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
      shopId: data.shopId,
      updateId: data.updateId || null,
      routerName: (data.routerName || 'Shop Router').trim(),
      network: data.network || 'Dialog',
      amount: parseFloat(data.amount) || 0,
      deductSource: data.deductSource || 'none',
      timestamp: data.timestamp || now.toISOString(),
      date: data.date || this.getTodayDate(),
      note: (data.note || '').trim()
    };
    item.docType = 'router_expense';
    list.unshift(item);
    this.saveRouterExpenses(list);
    this._syncToFirebase('payment_tracker_updates', 'routerexp_' + item.id, item);

    // If deductSource is specified, deduct from active balance
    if (data.deductSource && data.deductSource !== 'none' && data.shopId) {
      const lastUpdate = this.getLastUpdate(data.shopId);
      const rTarget = data.deductSource === 'cash' ? 'cash' : (data.network || 'dialog').toLowerCase();
      if (lastUpdate && !this._canPost(lastUpdate, rTarget, item.amount)) {
        // v77: not enough on that balance in the last count -> counted at the next update
        item.postedToBalance = false;
        const rl = this.getRouterExpenses(null);
        const ri = rl.findIndex(r => r.id === item.id);
        if (ri !== -1) { rl[ri] = item; this.saveRouterExpenses(rl); }
        this._syncToFirebase('payment_tracker_updates', 'routerexp_' + item.id, item);
      } else if (lastUpdate) {
        const amt = parseFloat(data.amount) || 0;
        if (data.deductSource === 'cash') {
          if (lastUpdate.reload) {
            lastUpdate.reload.cashInDrawer = Math.max(0, (parseFloat(lastUpdate.reload.cashInDrawer) || 0) - amt);
            lastUpdate.reload.total = Math.max(0, (parseFloat(lastUpdate.reload.total) || 0) - amt);
          }
          lastUpdate.cashInDrawer = Math.max(0, (parseFloat(lastUpdate.cashInDrawer) || 0) - amt);
          lastUpdate.totalCapital = Math.max(0, (parseFloat(lastUpdate.totalCapital) || 0) - amt);
        } else if (data.deductSource === 'sim') {
          const simKey = (data.network || 'dialog').toLowerCase();
          if (lastUpdate.reload && lastUpdate.reload[simKey] !== undefined) {
            lastUpdate.reload[simKey] = Math.max(0, (parseFloat(lastUpdate.reload[simKey]) || 0) - amt);
            lastUpdate.reload.simTotal = Math.max(0, (parseFloat(lastUpdate.reload.simTotal) || 0) - amt);
            lastUpdate.reload.total = Math.max(0, (parseFloat(lastUpdate.reload.total) || 0) - amt);
            lastUpdate.simTotal = Math.max(0, (parseFloat(lastUpdate.simTotal) || 0) - amt);
            lastUpdate.reloadTotal = Math.max(0, (parseFloat(lastUpdate.reloadTotal) || 0) - amt);
            lastUpdate.totalCapital = Math.max(0, (parseFloat(lastUpdate.totalCapital) || 0) - amt);
          }
        }

        const prevUpdate = this.getLastUpdateBefore(data.shopId, lastUpdate.timestamp);
        lastUpdate.comparison = this.calculateComparison(lastUpdate, prevUpdate);

        const allUpdates = this.getUpdates(true);
        const idx = allUpdates.findIndex(u => u.id === lastUpdate.id);
        if (idx !== -1) {
          allUpdates[idx] = lastUpdate;
          this.saveUpdates(allUpdates);
          this._syncToFirebase('payment_tracker_updates', lastUpdate.id, lastUpdate);
        }
      }
    }

    if (item.shopId) this._afterLedgerChange(item.shopId);
    return item;
  },

  deleteRouterExpense(id) {
    let list = this.getRouterExpenses(null);
    const target = list.find(r => r.id === id);
    list = list.filter(r => r.id !== id);
    this.saveRouterExpenses(list);
    // v72: give back what the router entry had taken from the balance (on the update it was posted into)
    if (target && !target.updateId && target.shopId && target.postedToBalance !== false && (target.deductSource === 'cash' || target.deductSource === 'sim')) {
      const u = this._findPostedUpdate(target.shopId, target.timestamp);
      const amt = parseFloat(target.amount) || 0;
      if (u && amt > 0 && this._adjustUpdateBalance(u, target.deductSource === 'cash' ? 'cash' : (target.network || 'dialog'), amt)) {
        this._saveAdjustedUpdate(u, target.shopId);
      }
    }
    // v71: tombstone instead of hard delete so every device removes it
    this._syncToFirebase('payment_tracker_updates', 'routerexp_' + id, { id, deleted: true, deletedAt: new Date().toISOString() });
    if (target) this._afterLedgerChange(target.shopId);
    return true;
  },

  // ---- Distributor Top-ups Received ----
  getDistributorTopups(shopId = null) {
    let list = (this._getStorage(this.DISTRIBUTOR_TOPUPS_KEY, []) || []).filter(t => t && !t.deleted);
    if (shopId && shopId !== 'all') {
      const isMain = this.isMainShop(shopId);
      list = list.filter(t => t.shopId === shopId || (isMain && !t.shopId));
    }
    return list.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
  },

  saveDistributorTopups(list) {
    this._dualSave(this.DISTRIBUTOR_TOPUPS_KEY, list);
  },

  addDistributorTopup(data) {
    const list = this.getDistributorTopups(null);
    const now = new Date();
    const item = {
      id: 'topup_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
      shopId: data.shopId,
      updateId: data.updateId || null,
      distributorName: (data.distributorName || 'Distributor').trim(),
      networkOrBank: data.networkOrBank || 'Dialog',
      amount: parseFloat(data.amount) || 0,
      addToBalance: !!data.addToBalance,
      timestamp: data.timestamp || now.toISOString(),
      date: data.date || this.getTodayDate(),
      note: (data.note || '').trim()
    };
    item.docType = 'distributor_topup';
    list.unshift(item);
    this.saveDistributorTopups(list);
    this._syncToFirebase('payment_tracker_updates', 'topup_' + item.id, item);

    // If addToBalance is true, add to active balance
    if (data.addToBalance && data.shopId) {
      const lastUpdate = this.getLastUpdate(data.shopId);
      if (lastUpdate) {
        const amt = parseFloat(data.amount) || 0;
        const target = (data.networkOrBank || 'dialog').toLowerCase();

        if (target === 'cash') {
          if (!lastUpdate.reload) lastUpdate.reload = {};
          lastUpdate.reload.cashInDrawer = (parseFloat(lastUpdate.reload.cashInDrawer) || 0) + amt;
          lastUpdate.reload.total = (parseFloat(lastUpdate.reload.total) || 0) + amt;
          lastUpdate.cashInDrawer = (parseFloat(lastUpdate.cashInDrawer) || 0) + amt;
          lastUpdate.totalCapital = (parseFloat(lastUpdate.totalCapital) || 0) + amt;
        } else if (target === 'bank') {
          if (!lastUpdate.mobileRental) lastUpdate.mobileRental = { banks: [], totalAccountAmount: 0, totalCashInDrawer: 0, grandTotal: 0 };
          if (!Array.isArray(lastUpdate.mobileRental.banks)) lastUpdate.mobileRental.banks = [];
          if (lastUpdate.mobileRental.banks.length === 0) {
            lastUpdate.mobileRental.banks.push({ bank: 'Commercial Bank', accountAmount: amt, cashInDrawer: 0, total: amt });
          } else {
            lastUpdate.mobileRental.banks[0].accountAmount = (parseFloat(lastUpdate.mobileRental.banks[0].accountAmount) || 0) + amt;
            lastUpdate.mobileRental.banks[0].total = (parseFloat(lastUpdate.mobileRental.banks[0].total) || 0) + amt;
          }
          lastUpdate.mobileRental.totalAccountAmount = (parseFloat(lastUpdate.mobileRental.totalAccountAmount) || 0) + amt;
          lastUpdate.mobileRental.grandTotal = (parseFloat(lastUpdate.mobileRental.grandTotal) || 0) + amt;
          lastUpdate.bankTotal = (parseFloat(lastUpdate.bankTotal) || 0) + amt;
          lastUpdate.totalCapital = (parseFloat(lastUpdate.totalCapital) || 0) + amt;
        } else {
          // SIM (dialog, mobitel, airtel, hutch, ezcash)
          if (!lastUpdate.reload) lastUpdate.reload = {};
          const simKey = (target === 'ez cash' || target === 'ezcash') ? 'ezcash' : target;
          if (lastUpdate.reload[simKey] !== undefined) {
            lastUpdate.reload[simKey] = (parseFloat(lastUpdate.reload[simKey]) || 0) + amt;
          } else {
            lastUpdate.reload.dialog = (parseFloat(lastUpdate.reload.dialog) || 0) + amt;
          }
          lastUpdate.reload.simTotal = (parseFloat(lastUpdate.reload.simTotal) || 0) + amt;
          lastUpdate.reload.total = (parseFloat(lastUpdate.reload.total) || 0) + amt;
          lastUpdate.simTotal = (parseFloat(lastUpdate.simTotal) || 0) + amt;
          lastUpdate.reloadTotal = (parseFloat(lastUpdate.reloadTotal) || 0) + amt;
          lastUpdate.totalCapital = (parseFloat(lastUpdate.totalCapital) || 0) + amt;
        }

        const prevUpdate = this.getLastUpdateBefore(data.shopId, lastUpdate.timestamp);
        lastUpdate.comparison = this.calculateComparison(lastUpdate, prevUpdate);

        const allUpdates = this.getUpdates(true);
        const idx = allUpdates.findIndex(u => u.id === lastUpdate.id);
        if (idx !== -1) {
          allUpdates[idx] = lastUpdate;
          this.saveUpdates(allUpdates);
          this._syncToFirebase('payment_tracker_updates', lastUpdate.id, lastUpdate);
        }
      }
    }

    if (item.shopId) this._afterLedgerChange(item.shopId);
    return item;
  },

  deleteDistributorTopup(id) {
    let list = this.getDistributorTopups(null);
    const target = list.find(t => t.id === id);
    list = list.filter(t => t.id !== id);
    this.saveDistributorTopups(list);
    // v72: take back a top-up that had been added to the balance
    if (target && !target.updateId && target.shopId && target.addToBalance) {
      const u = this._findPostedUpdate(target.shopId, target.timestamp);
      const amt = parseFloat(target.amount) || 0;
      if (u && amt > 0 && this._adjustUpdateBalance(u, target.networkOrBank || 'dialog', -amt)) {
        this._saveAdjustedUpdate(u, target.shopId);
      }
    }
    this._syncToFirebase('payment_tracker_updates', 'topup_' + id, { id, deleted: true, deletedAt: new Date().toISOString() });
    if (target) this._afterLedgerChange(target.shopId);
    return true;
  },

  // ---- Daily Evening Shift Summaries & POS Tally ----
  getShifts(shopId = null) {
    let list = this._getStorage(this.SHIFTS_KEY, []);
    if (shopId && shopId !== 'all') {
      const isMain = this.isMainShop(shopId);
      list = list.filter(s => s.shopId === shopId || (isMain && !s.shopId));
    }
    if (!Array.isArray(list) || list.length === 0) return [];

    // Automatic unified grouping by (shopId, date) to prevent duplicate daily rows
    const groups = new Map();
    list.forEach(s => {
      const key = (s.shopId || '') + '_' + (s.date || '');
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(s);
    });

    const unified = [];
    groups.forEach(group => {
      if (group.length === 1) {
        const item = { ...group[0] };
        if (item.shiftType === 'morning' || item.status === 'morning_active') {
          item.status = 'morning_active';
        } else if ((item.openingFloat || 0) === 0 && (item.countedCash || 0) === 0 && (item.posGrossSales || item.posSales || 0) === 0) {
          item.status = 'unsettled';
        }
        unified.push(item);
      } else {
        // Sort so the entry with POS sales or latest evening shift comes first
        group.sort((a, b) => {
          const aSales = parseFloat(a.posGrossSales || a.posSales || 0);
          const bSales = parseFloat(b.posGrossSales || b.posSales || 0);
          if (bSales !== aSales) return bSales - aSales;
          return new Date(b.timestamp || b.date) - new Date(a.timestamp || a.date);
        });
        const primary = { ...group[0] };
        // Check for openingFloat from morning shift
        const morning = group.find(s => s.shiftType === 'morning' || (parseFloat(s.openingFloat) || 0) > 0);
        if (morning && (!primary.openingFloat || primary.openingFloat === 0)) {
          primary.openingFloat = morning.openingFloat;
        }
        // Check for drawerExpenses
        const expEntry = group.find(s => (parseFloat(s.drawerExpenses || s.totalExpenses) || 0) > 0);
        if (expEntry && (!primary.drawerExpenses || primary.drawerExpenses === 0)) {
          primary.drawerExpenses = expEntry.drawerExpenses || expEntry.totalExpenses;
          primary.totalExpenses = primary.drawerExpenses;
        }
        // Recalculate tally
        const posCash = primary.posCashSales || 0;
        const expenses = primary.drawerExpenses || primary.totalExpenses || 0;
        primary.expectedCash = (primary.openingFloat || 0) + posCash - expenses;
        primary.difference = (primary.countedCash || primary.actualCountedCash || 0) - primary.expectedCash;
        if (primary.shiftType === 'morning' || primary.status === 'morning_active') {
          primary.status = 'morning_active';
        } else if ((primary.openingFloat || 0) === 0 && (primary.countedCash || 0) === 0 && (primary.posGrossSales || primary.posSales || 0) === 0) {
          primary.status = 'unsettled';
        } else if (primary.difference > 0.01) {
          primary.status = 'excess';
        } else if (primary.difference < -0.01) {
          primary.status = 'shortage';
        } else {
          primary.status = 'balanced';
        }
        unified.push(primary);
      }
    });

    return unified.sort((a, b) => new Date(b.timestamp || b.date) - new Date(a.timestamp || a.date));
  },

  getShiftsForShop(shopId) {
    return this.getShifts(shopId);
  },

  getShiftsForShopByDate(shopId, date) {
    if (!shopId || shopId === 'all') return this.getShiftsByDate(date);
    return this.getShifts(shopId).filter(s => s.date === date);
  },

  getShiftsByDate(date) {
    return this.getShifts(null).filter(s => s.date === date);
  },

  saveShifts(list) {
    this._dualSave(this.SHIFTS_KEY, list);
  },

  checkAndExpireYesterdayShifts() {
    const today = this.getTodayDate();
    let shifts = this._getStorage(this.SHIFTS_KEY, []);
    let modified = false;
    const expiredList = [];

    shifts.forEach(s => {
      if (s.date && s.date < today) {
        if (s.shiftType === 'morning' || s.status === 'morning_active' || s.status === 'unsettled') {
          s.status = 'unclosed_expired';
          s.expiredAt = new Date().toISOString();
          s.note = (s.note ? s.note + ' | ' : '') + '⚠️ Automatically expired at midnight (Not closed before 12 AM)';
          modified = true;
          expiredList.push(s);
        }
      }
    });

    if (modified) {
      this.saveShifts(shifts);
      expiredList.forEach(s => {
        const docId = s.id.startsWith('shift_') ? s.id : ('shift_' + s.id);
        this._syncToFirebase('payment_tracker_updates', docId, s);
      });
    }
    return expiredList;
  },

  _deduplicateLegacyShifts() {
    try {
      const list = this._getStorage(this.SHIFTS_KEY, []);
      if (!Array.isArray(list) || list.length === 0) return;

      const groups = new Map();
      list.forEach(s => {
        const key = (s.shopId || '') + '_' + (s.date || '');
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(s);
      });

      let hasDuplicates = false;
      const deduplicated = [];
      const idsToDeleteFromCloud = [];

      groups.forEach((group, key) => {
        if (group.length === 1) {
          deduplicated.push(group[0]);
        } else {
          hasDuplicates = true;
          // Sort so closing/evening shifts with sales come first
          group.sort((a, b) => {
            const aSales = parseFloat(a.posGrossSales || a.posSales || 0);
            const bSales = parseFloat(b.posGrossSales || b.posSales || 0);
            if (bSales !== aSales) return bSales - aSales;
            return new Date(b.timestamp) - new Date(a.timestamp);
          });

          const primary = { ...group[0] };
          // Find if any entry had a non-zero opening float from morning
          const morning = group.find(s => s.shiftType === 'morning' || (parseFloat(s.openingFloat) || 0) > 0);
          if (morning && (!primary.openingFloat || primary.openingFloat === 0)) {
            primary.openingFloat = morning.openingFloat;
          }

          // Combine any special notes
          const allNotes = group.map(s => s.specialNotes || s.cashNote).filter(Boolean);
          if (allNotes.length > 0) {
            primary.specialNotes = [...new Set(allNotes)].join(' | ');
            primary.cashNote = primary.specialNotes;
          }

          // Recalculate tally
          const posCash = primary.posCashSales || 0;
          const posGross = primary.posGrossSales || primary.posSales || posCash;
          const expenses = primary.drawerExpenses || primary.totalExpenses || 0;
          primary.expectedCash = (primary.openingFloat || 0) + posCash - expenses;
          primary.difference = (primary.countedCash || primary.actualCountedCash || 0) - primary.expectedCash;
          if (primary.shiftType === 'morning' || primary.status === 'morning_active') {
            primary.status = 'morning_active';
          } else if ((primary.openingFloat || 0) === 0 && (primary.countedCash || 0) === 0 && (primary.posGrossSales || primary.posSales || 0) === 0) {
            primary.status = 'unsettled';
          } else if (primary.difference > 0.01) {
            primary.status = 'excess';
          } else if (primary.difference < -0.01) {
            primary.status = 'shortage';
          } else {
            primary.status = 'balanced';
          }

          deduplicated.push(primary);

          // Collect redundant IDs to purge
          for (let i = 1; i < group.length; i++) {
            idsToDeleteFromCloud.push(group[i].id);
          }
        }
      });

      if (hasDuplicates) {
        deduplicated.sort((a, b) => new Date(b.timestamp || b.date) - new Date(a.timestamp || a.date));
        this.saveShifts(deduplicated);
        console.log(`✅ Cleaned up ${idsToDeleteFromCloud.length} duplicate shift rows into unified daily records`);
        idsToDeleteFromCloud.forEach(dupId => {
          const docId = dupId.startsWith('shift_') ? dupId : ('shift_' + dupId);
          this._deleteFromFirebase('payment_tracker_updates', docId);
        });
      }
    } catch (e) {
      console.warn('Shift deduplication error:', e);
    }
  },

  async syncAllLocalShiftsToCloud() {
    if (!window.FS) return { count: 0, success: false };
    const local = this._getStorage(this.SHIFTS_KEY, []);
    if (!local || local.length === 0) return { count: 0, success: true };

    let uploaded = 0;
    for (const shift of local) {
      try {
        const docId = shift.id.startsWith('shift_') ? shift.id : ('shift_' + shift.id);
        const cleanShift = JSON.parse(JSON.stringify({
          ...shift,
          id: shift.id,
          docType: 'shift'
        }));
        await window.FS.collection('payment_tracker_updates').doc(docId).set(cleanShift, { merge: true });
        uploaded++;
      } catch (e) {
        console.warn('Failed to push shift to cloud:', shift.id, e);
      }
    }
    return { count: uploaded, success: true };
  },

  updateShift(id, shiftData) {
    const list = this._getStorage(this.SHIFTS_KEY, []);
    let idx = list.findIndex(s => s.id === id);
    if (idx === -1) {
      const matchIdx = list.findIndex(s => s.shopId === shiftData.shopId && s.date === (shiftData.date || this.getTodayDate()));
      if (matchIdx !== -1) {
        idx = matchIdx;
      } else {
        return this.addShift({ ...shiftData, id });
      }
    }

    const existing = list[idx];
    const posCash = (shiftData.posCashSales !== undefined) ? (parseFloat(shiftData.posCashSales) || 0) : (existing.posCashSales || 0);
    const posCard = (shiftData.posCardSales !== undefined) ? (parseFloat(shiftData.posCardSales) || 0) : (existing.posCardSales || 0);
    const posCheque = (shiftData.posChequeSales !== undefined) ? (parseFloat(shiftData.posChequeSales) || 0) : (existing.posChequeSales || 0);
    const posGross = (shiftData.posGrossSales !== undefined) ? (parseFloat(shiftData.posGrossSales) || 0) : (existing.posGrossSales || (posCash + posCard + posCheque));
    const openingFloat = (shiftData.openingFloat !== undefined) ? (parseFloat(shiftData.openingFloat) || 0) : (existing.openingFloat || 0);
    const drawerExpenses = (shiftData.drawerExpenses !== undefined) ? (parseFloat(shiftData.drawerExpenses) || 0) : (existing.drawerExpenses || 0);
    const countedCash = (shiftData.countedCash !== undefined) ? (parseFloat(shiftData.countedCash) || 0) : (existing.countedCash || 0);

    const expectedCash = openingFloat + posCash - drawerExpenses;
    const difference = countedCash - expectedCash;
    const netMargin = countedCash - openingFloat;
    let status = 'balanced';
    if (shiftData.shiftType === 'morning' || shiftData.status === 'morning_active') {
      status = 'morning_active';
    } else if (openingFloat === 0 && countedCash === 0 && posGross === 0) {
      status = 'unsettled';
    } else if (difference > 0.01) {
      status = 'excess';
    } else if (difference < -0.01) {
      status = 'shortage';
    }

    const updated = {
      ...existing,
      ...shiftData,
      id: existing.id || id,
      shopId: shiftData.shopId || existing.shopId,
      shiftName: shiftData.shiftName || existing.shiftName || 'Daily Evening Closing',
      shiftType: shiftData.shiftType || existing.shiftType || 'evening',
      date: existing.date || shiftData.date || this.getTodayDate(),
      timestamp: shiftData.timestamp || existing.timestamp,
      updatedAt: new Date().toISOString(),
      cashierName: (shiftData.cashierName || shiftData.cashier || existing.cashierName || existing.cashier || '').trim(),
      cashier: (shiftData.cashierName || shiftData.cashier || existing.cashierName || existing.cashier || '').trim(),
      openingFloat,
      posSales: posGross,
      posGrossSales: posGross,
      posCashSales: posCash,
      posCardSales: posCard,
      posChequeSales: posCheque,
      drawerExpenses,
      totalExpenses: drawerExpenses,
      expectedCash,
      countedCash,
      actualCountedCash: countedCash,
      difference,
      netMargin,
      status,
      denominations: (shiftData.denominations !== undefined) ? (shiftData.denominations || null) : (existing.denominations || null),
      specialNotes: (shiftData.specialNotes !== undefined) ? (shiftData.specialNotes || '') : (existing.specialNotes || existing.cashNote || ''),
      cashNote: (shiftData.specialNotes !== undefined) ? (shiftData.specialNotes || '') : (existing.specialNotes || existing.cashNote || ''),
      notes: (shiftData.notes !== undefined) ? (shiftData.notes || '') : (existing.notes || existing.note || ''),
      note: (shiftData.notes !== undefined) ? (shiftData.notes || '') : (existing.notes || existing.note || ''),
      docType: 'shift'
    };

    list[idx] = updated;
    this.saveShifts(list);
    const docId = (updated.id && updated.id.startsWith('shift_')) ? updated.id : ('shift_' + (updated.id || id));
    this._syncToFirebase('payment_tracker_updates', docId, updated);
    return updated;
  },

  addShift(data) {
    const list = this._getStorage(this.SHIFTS_KEY, []);
    const now = new Date();
    const targetDate = data.date || this.getTodayDate();
    const targetShopId = data.shopId || this.getActiveShopId();

    // Check if a shift already exists for this shop on this date!
    const existing = list.find(s => s.shopId === targetShopId && s.date === targetDate);
    if (existing) {
      console.log('Shift already exists for shop and date. Merging into existing shift record:', existing.id);
      return this.updateShift(existing.id, data);
    }

    const posCash = parseFloat(data.posCash || data.posCashSales) || 0;
    const posCard = parseFloat(data.posCard || data.posCardSales) || 0;
    const posCheque = parseFloat(data.posCheque || data.posChequeSales) || 0;
    const posTotal = (parseFloat(data.posSales || data.posGrossSales) || 0) || (posCash + posCard + posCheque);
    const openingFloat = parseFloat(data.openingFloat) || 0;
    const drawerExpenses = parseFloat(data.drawerExpenses || data.totalExpenses) || 0;
    const countedCash = parseFloat(data.actualCountedCash || data.countedCash) || 0;
    const expectedCash = openingFloat + posCash - drawerExpenses;
    const difference = countedCash - expectedCash;
    const netMargin = countedCash - openingFloat;
    let status = 'balanced';
    if (data.shiftType === 'morning' || data.status === 'morning_active') {
      status = 'morning_active';
    } else if (openingFloat === 0 && countedCash === 0 && posTotal === 0) {
      status = 'unsettled';
    } else if (difference > 0.01) {
      status = 'excess';
    } else if (difference < -0.01) {
      status = 'shortage';
    }

    const shiftId = (data.id && data.id.startsWith('shift_')) ? data.id : ('shift_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5));
    const item = {
      id: shiftId,
      shopId: targetShopId,
      shiftName: data.shiftName || 'Daily Closing',
      shiftType: data.shiftType || 'evening',
      date: targetDate,
      timestamp: data.timestamp || now.toISOString(),
      cashierName: (data.cashierName || data.cashier || '').trim(),
      cashier: (data.cashierName || data.cashier || '').trim(),
      openingFloat,
      posSales: posTotal,
      posGrossSales: posTotal,
      posCashSales: posCash,
      posCardSales: posCard,
      posChequeSales: posCheque,
      reloadCashCollected: 0,
      reloadCashInDrawer: 0,
      drawerExpenses,
      totalExpenses: drawerExpenses,
      ownerDrawings: parseFloat(data.ownerDrawings) || 0,
      expectedCash,
      actualCountedCash: countedCash,
      countedCash: countedCash,
      difference,
      netMargin,
      status,
      denominations: data.denominations || null,
      note: (data.note || data.notes || '').trim(),
      notes: (data.note || data.notes || '').trim(),
      specialNotes: (data.specialNotes || data.cashNote || '').trim(),
      cashNote: (data.specialNotes || data.cashNote || '').trim(),
      docType: 'shift'
    };
    list.unshift(item);
    this.saveShifts(list);
    const docId = shiftId.startsWith('shift_') ? shiftId : ('shift_' + shiftId);
    this._syncToFirebase('payment_tracker_updates', docId, item);
    return item;
  },

  deleteShift(id) {
    let list = this._getStorage(this.SHIFTS_KEY, []);
    list = list.filter(s => s.id !== id);
    this.saveShifts(list);
    const docId = id.startsWith('shift_') ? id : ('shift_' + id);
    this._deleteFromFirebase('payment_tracker_updates', docId);
    return true;
  },

  // ---- Daily Expenses & Owner Wallet ----
  // v76: cash Rep reload purchases are cash -> SIM transfers, not expenses. They stay saved
  // (never deleted) but are hidden from expense lists/totals. Use _allExpenses for saving.
  getExpenses(shopId = null, date = null) {
    return this._allExpenses(shopId, date).filter(e => !e.repTransfer);
  },

  _allExpenses(shopId = null, date = null) {
    let list = (this._getStorage(this.EXPENSES_KEY, []) || []).filter(e => e && !e.deleted);
    if (shopId && shopId !== 'all') {
      const isMain = this.isMainShop(shopId);
      list = list.filter(e => e.shopId === shopId || (isMain && (!e.shopId || e.shopId === 'main')));
    }
    if (date) list = list.filter(e => e.date === date);
    return list.sort((a, b) => new Date(b.timestamp || b.date) - new Date(a.timestamp || a.date));
  },

  getExpensesForShop(shopId) {
    return this.getExpenses(shopId);
  },

  getExpensesForShopByDate(shopId, date) {
    return this.getExpenses(shopId, date);
  },

  getExpensesByDate(date) {
    return this.getExpenses(null, date);
  },

  saveExpenses(list) {
    this._dualSave(this.EXPENSES_KEY, list);
  },

  addExpense(data) {
    const list = this._allExpenses(null);
    const now = new Date();
    const item = {
      id: 'exp_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
      shopId: data.shopId,
      category: data.category || 'other', // 'owner_drawing', 'shop_stock', 'staff_meal', 'bills_rent', 'maintenance', 'other'
      amount: parseFloat(data.amount) || 0,
      description: (data.description || '').trim(),
      paidFrom: data.paidFrom || 'cash', // 'cash', 'bank', 'personal'
      deductFromBalance: !!data.deductFromBalance,
      date: data.date || this.getTodayDate(),
      timestamp: data.timestamp || now.toISOString()
    };
    item.docType = 'expense';
    list.unshift(item);
    this.saveExpenses(list);
    this._syncToFirebase('payment_tracker_updates', 'exp_' + item.id, item);

    // If deductFromBalance is true and shopId given, deduct from shop active cash drawer
    if (data.deductFromBalance && data.shopId && item.paidFrom === 'cash') {
      const lastUpdate = this.getLastUpdate(data.shopId);
      if (lastUpdate && !this._canPost(lastUpdate, 'cash', item.amount)) {
        // v77: not enough cash in the last count -> counted at the next update
        item.postedToBalance = false;
        const el = this._allExpenses(null);
        const ei = el.findIndex(e => e.id === item.id);
        if (ei !== -1) { el[ei] = item; this.saveExpenses(el); }
        this._syncToFirebase('payment_tracker_updates', 'exp_' + item.id, item);
        this._afterLedgerChange(data.shopId);
      } else if (lastUpdate) {
        const amt = item.amount;
        if (lastUpdate.reload) {
          lastUpdate.reload.cashInDrawer = Math.max(0, (parseFloat(lastUpdate.reload.cashInDrawer) || 0) - amt);
          lastUpdate.reload.total = Math.max(0, (parseFloat(lastUpdate.reload.total) || 0) - amt);
        }
        lastUpdate.cashInDrawer = Math.max(0, (parseFloat(lastUpdate.cashInDrawer) || 0) - amt);
        lastUpdate.totalCapital = Math.max(0, (parseFloat(lastUpdate.totalCapital) || 0) - amt);
        const prevUpdate = this.getLastUpdateBefore(data.shopId, lastUpdate.timestamp);
        lastUpdate.comparison = this.calculateComparison(lastUpdate, prevUpdate);
        const allUpdates = this.getUpdates(true);
        const idx = allUpdates.findIndex(u => u.id === lastUpdate.id);
        if (idx !== -1) {
          allUpdates[idx] = lastUpdate;
          this.saveUpdates(allUpdates);
          this._syncToFirebase('payment_tracker_updates', lastUpdate.id, lastUpdate);
        }
        this._afterLedgerChange(data.shopId);
      }
    }

    return item;
  },

  deleteExpense(id) {
    let list = this._allExpenses(null);
    const target = list.find(e => e.id === id);
    list = list.filter(e => e.id !== id);
    this.saveExpenses(list);
    if (target && target.repTransfer) {
      // v76: undo the whole cash -> SIM transfer on its update
      this._reverseRepTransfer(target.shopId, target.transferUpdateId, target.transferSimKey, parseFloat(target.amount) || 0, target.timestamp);
      this._syncToFirebase('payment_tracker_updates', 'exp_' + id, { id, deleted: true, deletedAt: new Date().toISOString() });
      return true;
    }
    // v72: an expense that was deducted from the reload cash is given back on that update
    if (target && target.deductFromBalance && target.postedToBalance !== false && (target.paidFrom || 'cash') === 'cash' && target.shopId) {
      const u = this._findPostedUpdate(target.shopId, target.timestamp);
      const amt = parseFloat(target.amount) || 0;
      if (u && amt > 0 && this._adjustUpdateBalance(u, 'cash', amt)) {
        this._saveAdjustedUpdate(u, target.shopId);
      }
    }
    this._syncToFirebase('payment_tracker_updates', 'exp_' + id, { id, deleted: true, deletedAt: new Date().toISOString() });
    return true;
  },

  // ---- Calculation Engine ----

  calculateReloadTotal(u) {
    if (!u) return 0;
    if (typeof u === 'object') {
      if (u.total !== undefined) return parseFloat(u.total) || 0;
      if (u.dialog !== undefined) {
        return (parseFloat(u.dialog) || 0) + (parseFloat(u.airtel) || 0) +
               (parseFloat(u.mobitel) || 0) + (parseFloat(u.hutch) || 0) +
               (parseFloat(u.ezcash) || 0) + (parseFloat(u.cashInDrawer) || 0);
      }
      if (u.simTotal !== undefined) return parseFloat(u.simTotal) || 0;
    }
    return parseFloat(u) || 0;
  },

  calculateBankTotal(b) {
    if (!b) return 0;
    if (typeof b === 'number') return b;
    return (parseFloat(b.accountAmount) || 0) + (parseFloat(b.cashInDrawer) || 0);
  },

  calculateMobileRentalGrandTotal(m) {
    if (!m) return 0;
    if (typeof m === 'object') {
      if (m.grandTotal !== undefined) return parseFloat(m.grandTotal) || 0;
      if (m.banks) return m.banks.reduce((sum, b) => sum + this.calculateBankTotal(b), 0);
    }
    return parseFloat(m) || 0;
  },

  _applyCreditSnapshotToUpdate(u) {
    // v71: credit snapshots are reconstructed by the ledger engine (see _getShopLedger)
    if (!u || !u.shopId) return u;
    const physicalCapital = this.extractValues(u).totalCapital;
    u.customerCreditsPending = u.customerCreditsPending || 0;
    u.repCreditsPending = u.repCreditsPending || 0;
    u.grossCapital = physicalCapital + u.customerCreditsPending;
    u.netCapital = u.grossCapital - u.repCreditsPending;
    return u;
  },

  _refreshLastUpdateCreditSnapshot(shopId) {
    if (!shopId) return null;
    this._afterLedgerChange(shopId);
    const lastUpdate = this.getLastUpdate(shopId);
    if (lastUpdate) this._syncToFirebase('payment_tracker_updates', lastUpdate.id, lastUpdate);
    return lastUpdate;
  },

  // ================================================================
  // LEDGER ENGINE (v71) — reconstructs pending customer / rep credits
  // and posted adjustments for every update from the records' own
  // timestamps, so profit/loss never depends on stale snapshots.
  //
  // Rule: an event that was POSTED into the "last update" at the time
  // (addCredit, settle to cash/bank/sim, rep credit added to SIM,
  // router deduct, top-up added to balance, device payment to drawer)
  // belongs to that update. An event that was NOT posted shows up in the
  // staff's count at the NEXT update, so it belongs to the next one.
  // ================================================================
  _ledgerVersion: 0,
  _ledgerCache: null,

  _ts(v) {
    const t = Date.parse(v);
    return isNaN(t) ? null : t;
  },

  _resolveShopIdForUpdate(u) {
    if (u && u.shopId) return u.shopId;
    const main = this.getMainShop ? this.getMainShop() : null;
    return main ? main.id : null;
  },

  _getShopLedger(shopId) {
    if (!shopId) return null;
    if (!this._ledgerCache || this._ledgerCache.version !== this._ledgerVersion) {
      this._ledgerCache = { version: this._ledgerVersion, byShop: new Map() };
    }
    if (this._ledgerCache.byShop.has(shopId)) return this._ledgerCache.byShop.get(shopId);

    const updates = this.getUpdatesForShop(shopId).slice().reverse(); // oldest -> newest
    const N = updates.length;
    const ts = updates.map(u => this._ts(u.timestamp) || 0);
    const idIndex = new Map();
    updates.forEach((u, i) => idIndex.set(u.id, i));

    // P(t): index of the last update taken at or before t (-1 if none)
    const P = (t) => {
      let lo = 0, hi = N - 1, ans = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (ts[mid] <= t) { ans = mid; lo = mid + 1; } else { hi = mid - 1; }
      }
      return ans;
    };
    // First update index whose figures reflect an event at time t
    const at = (t, posted) => {
      if (t === null) return 0;
      const p = P(t);
      return posted ? Math.max(p, 0) : p + 1;
    };

    const size = N + 2; // index N = an update not yet saved (live preview)
    const custD = new Array(size).fill(0);
    const repD = new Array(size).fill(0);
    const routers = new Array(size).fill(0);
    const topups = new Array(size).fill(0);
    const extIn = new Array(size).fill(0);
    const ownerW = new Array(size).fill(0);   // v72: owner drawings taken from the reload balance (not a loss)
    const otherExp = new Array(size).fill(0); // v72: other expenses taken from the reload balance (info)
    const bbRD = new Array(size).fill(0);     // v77: Lesi Pay bills the main hub paid for a branch (to receive)
    const bbPD = new Array(size).fill(0);     // v77: branch: customer cash that belongs to the main hub (to hand over)
    const addRange = (arr, start, end, amt) => {
      start = Math.max(0, Math.min(start, N + 1));
      end = Math.max(0, Math.min(end, N + 1));
      if (end <= start) return;
      arr[start] += amt;
      arr[end] -= amt;
    };

    // Customer reload credits (receivables)
    (this.getCredits(shopId, true) || []).forEach(c => {
      const amt = parseFloat(c.amount) || 0;
      if (amt <= 0) return;
      let start;
      if (c.updateId && idIndex.has(c.updateId)) start = idIndex.get(c.updateId);
      else start = at(this._ts(c.timestamp), c.postedToBalance !== false);
      let end = N + 1;
      if (c.status === 'paid') {
        const st = this._ts(c.settledAt);
        if (st === null) return; // legacy paid record without a date: treat as never pending
        const posted = !(c.settledDestination && c.settledDestination.type === 'none');
        end = at(st, posted);
      }
      addRange(custD, start, end, amt);
    });

    // Rep reload credits (payables)
    (this.getRepCredits(shopId, true) || []).forEach(r => {
      if (!r || r.deleted || r.purchaseType === 'cash') return;
      const amt = parseFloat(r.amount) || 0;
      if (amt <= 0) return;
      const start = at(this._ts(r.timestamp || r.takenDate), r.addToSimBalance === true);
      let end = N + 1;
      if (r.status === 'settled') {
        const st = this._ts(r.settledAt || r.paidDate);
        if (st === null) return;
        end = at(st, (r.paidFrom || 'cash') !== 'none' && r.postedToBalance !== false);
      }
      addRange(repD, start, end, amt);
    });

    // v77: Lesi Pay branch bills. Both sides are counted at each shop's NEXT update: the hub's
    // Lesi Pay balance goes down (+ to receive), the branch's drawer goes up (+ to hand over).
    // When the money reaches the hub, both go back to 0.
    (this.getBranchBills(null) || []).forEach(b => {
      if (!b || b.deleted) return;
      if (b.hubShopId !== shopId && b.branchShopId !== shopId) return;
      const amt = parseFloat(b.amount) || 0;
      if (amt <= 0) return;
      const start = at(this._ts(b.timestamp), false);
      let end = N + 1;
      if (b.status === 'received') {
        const st = this._ts(b.receivedAt);
        if (st === null) return;
        end = at(st, false);
      }
      if (b.hubShopId === shopId) addRange(bbRD, start, end, amt);
      if (b.branchShopId === shopId) addRange(bbPD, start, end, amt);
    });

    // Stand-alone router reloads (in-form ones live in update.adjustments)
    (this.getRouterExpenses(shopId) || []).forEach(r => {
      if (!r || r.deleted || r.updateId) return;
      const amt = parseFloat(r.amount) || 0;
      if (amt <= 0) return;
      const idx = at(this._ts(r.timestamp), !!(r.deductSource && r.deductSource !== 'none') && r.postedToBalance !== false);
      if (idx <= N) routers[idx] += amt;
    });

    // Stand-alone distributor top-ups
    (this.getDistributorTopups(shopId) || []).forEach(t => {
      if (!t || t.deleted || t.updateId) return;
      const amt = parseFloat(t.amount) || 0;
      if (amt <= 0) return;
      const idx = at(this._ts(t.timestamp), !!t.addToBalance);
      if (idx <= N) topups[idx] += amt;
    });

    // Device-credit (phone) collections posted into the reload cash drawer
    (this.getDeviceCredits(shopId) || []).forEach(dc => {
      (dc.payments || []).forEach(p => {
        if (!p || !p.postedToDrawer) return;
        const amt = parseFloat(p.amount) || 0;
        if (amt <= 0) return;
        const idx = at(this._ts(p.postedAt), true);
        if (idx <= N) extIn[idx] += amt;
      });
    });

    // v72: expenses that were deducted from the reload balance (posted into the last update)
    (this.getExpenses(shopId) || []).forEach(e => {
      if (!e || e.deleted || e.repTransfer || !e.deductFromBalance || (e.paidFrom || 'cash') !== 'cash') return;
      const amt = parseFloat(e.amount) || 0;
      if (amt <= 0) return;
      const idx = at(this._ts(e.timestamp), e.postedToBalance !== false);
      if (idx > N) return;
      if (e.category === 'owner_drawing') ownerW[idx] += amt;
      else otherExp[idx] += amt;
    });

    const cust = new Array(size).fill(0);
    const rep = new Array(size).fill(0);
    const bbR = new Array(size).fill(0);
    const bbP = new Array(size).fill(0);
    let a = 0, b = 0, c2 = 0, d2 = 0;
    for (let i = 0; i < size; i++) {
      a += custD[i]; b += repD[i]; c2 += bbRD[i]; d2 += bbPD[i];
      cust[i] = Math.round(a * 100) / 100;
      rep[i] = Math.round(b * 100) / 100;
      bbR[i] = Math.round(c2 * 100) / 100;
      bbP[i] = Math.round(d2 * 100) / 100;
    }

    const ledger = { shopId, updates, idIndex, N, cust, rep, bbR, bbP, routers, topups, extIn, ownerW, otherExp };
    this._ledgerCache.byShop.set(shopId, ledger);
    return ledger;
  },

  _invalidateLedger() {
    this._ledgerVersion++;
  },

  _sumAdj(u, totalKey, arrKey) {
    const adj = u && u.adjustments;
    if (!adj) return 0;
    if (adj[totalKey] !== undefined && adj[totalKey] !== null) return parseFloat(adj[totalKey]) || 0;
    return Array.isArray(adj[arrKey]) ? adj[arrKey].reduce((s, x) => s + (parseFloat(x.amount) || 0), 0) : 0;
  },

  // Credit-adjusted capital of an update at ledger position i
  _netAt(u, i, L) {
    const phys = this.extractValues(u).totalCapital;
    const cust = L ? (L.cust[i] || 0) : 0;
    const rep = L ? (L.rep[i] || 0) : 0;
    const bbR = L && L.bbR ? (L.bbR[i] || 0) : 0;
    const bbP = L && L.bbP ? (L.bbP[i] || 0) : 0;
    return { phys, cust, rep, bbR, bbP, gross: phys + cust + bbR, net: phys + cust + bbR - rep - bbP };
  },

  calculateComparison(currentUpdate, previousUpdate) {
    try {
      const shopId = this._resolveShopIdForUpdate(currentUpdate);
      const L = shopId ? this._getShopLedger(shopId) : null;
      if (L) {
        const ci = L.idIndex.has(currentUpdate.id) ? L.idIndex.get(currentUpdate.id) : L.N;
        let pi = -1;
        if (previousUpdate) {
          pi = L.idIndex.has(previousUpdate.id) ? L.idIndex.get(previousUpdate.id) : -1;
        }
        if (!previousUpdate || pi >= 0) {
          return this._compareAt(currentUpdate, ci, previousUpdate, pi, L);
        }
      }
    } catch (e) {
      console.warn('Ledger comparison fallback:', e);
    }
    return this._calculateComparisonLegacy(currentUpdate, previousUpdate);
  },

  _compareAt(currentUpdate, ci, previousUpdate, pi, L) {
    const curr = this.extractValues(currentUpdate);
    const cN = this._netAt(currentUpdate, ci, L);
    const typeOf = (d) => Math.abs(d) < 0.5 ? 'neutral' : (d > 0 ? 'profit' : 'loss');
    const creditsGiven = this._sumAdj(currentUpdate, 'creditsTotal', 'credits');
    const routerExpenses = this._sumAdj(currentUpdate, 'routersTotal', 'routerExpenses') + (L.routers[ci] || 0);
    const topupsReceived = this._sumAdj(currentUpdate, 'topupsTotal', 'distributorTopups') + (L.topups[ci] || 0);
    const externalIn = L.extIn[ci] || 0;
    const ownerWithdrawals = (L.ownerW && L.ownerW[ci]) || 0;
    const otherExpenses = (L.otherExp && L.otherExp[ci]) || 0;

    if (!previousUpdate) {
      return {
        isFirst: true,
        sim: { current: curr.simTotal, previous: 0, diff: 0, type: 'neutral' },
        bank: { current: curr.bankTotal, previous: 0, diff: 0, type: 'neutral' },
        cash: { current: curr.totalCash, previous: 0, diff: 0, type: 'neutral' },
        reload: { current: curr.reloadTotal, previous: 0, diff: 0, type: 'neutral' },
        mobileRental: { current: curr.bankTotal, previous: 0, diff: 0, type: 'neutral' },
        physical: { current: curr.totalCapital, previous: 0, diff: 0, type: 'neutral' },
        overall: { current: cN.net, previous: 0, diff: 0, type: 'neutral' },
        net: { current: cN.net, previous: 0, customerCredits: cN.cust, repCredits: cN.rep },
        adjustments: { credits: 0, creditsGiven, routers: 0, routerExpense: routerExpenses, otherExpenses, ownerWithdrawals, topups: topupsReceived + externalIn, externalIn },
        tradingResult: 0
      };
    }

    const prev = this.extractValues(previousUpdate);
    const pN = this._netAt(previousUpdate, pi, L);
    const simDiff = curr.simTotal - prev.simTotal;
    const bankDiff = curr.bankTotal - prev.bankTotal;
    const cashDiff = curr.totalCash - prev.totalCash;
    const reloadDiff = curr.reloadTotal - prev.reloadTotal;
    const physicalDiff = curr.totalCapital - prev.totalCapital;
    // Net movement of receivables minus payables between the two updates
    const branchBillMove = (cN.bbR - pN.bbR) - (cN.bbP - pN.bbP); // v77
    const creditMove = (cN.cust - pN.cust) - (cN.rep - pN.rep) + branchBillMove;
    const inflows = topupsReceived + externalIn;
    // v72: Router reload is a REAL expense of the shop -> it reduces the profit, and is shown as
    // "Router Expense" (not hidden, not an unexplained loss). Owner drawings taken from the reload
    // balance are not a loss -> added back.
    const adjustedDiff = Math.round((physicalDiff + creditMove + ownerWithdrawals - inflows) * 100) / 100;
    const tradingResult = Math.round((adjustedDiff + routerExpenses + otherExpenses) * 100) / 100;

    return {
      isFirst: false,
      previousUpdateTime: previousUpdate.timestamp,
      sim: { current: curr.simTotal, previous: prev.simTotal, diff: simDiff, type: typeOf(simDiff) },
      bank: { current: curr.bankTotal, previous: prev.bankTotal, diff: bankDiff, type: typeOf(bankDiff) },
      cash: { current: curr.totalCash, previous: prev.totalCash, diff: cashDiff, type: typeOf(cashDiff) },
      reload: { current: curr.reloadTotal, previous: prev.reloadTotal, diff: reloadDiff, type: typeOf(reloadDiff) },
      mobileRental: { current: curr.bankTotal, previous: prev.bankTotal, diff: bankDiff, type: 'neutral' },
      physical: { current: curr.totalCapital, previous: prev.totalCapital, diff: physicalDiff, type: typeOf(physicalDiff) },
      overall: {
        current: curr.totalCapital + creditMove + ownerWithdrawals,
        previous: prev.totalCapital + inflows,
        diff: adjustedDiff,
        type: typeOf(adjustedDiff)
      },
      // Reload business result BEFORE router/other expenses (for the breakdown)
      tradingResult,
      net: { current: cN.net, previous: pN.net, customerCredits: cN.cust, repCredits: cN.rep },
      adjustments: {
        credits: Math.round(creditMove * 100) / 100, // net credit movement (receivables - payables)
        branchBills: Math.round(branchBillMove * 100) / 100, // v77: part of `credits` from Lesi Pay branch bills
        creditsGiven,
        routers: 0,                    // v72: no longer added back
        routerExpense: routerExpenses, // shown as an expense line
        otherExpenses,
        ownerWithdrawals,
        topups: inflows,
        externalIn
      }
    };
  },

  // Recompute every update's comparison + credit snapshot for one shop (local only)
  _recomputeShopComparisons(shopId, persist = true) {
    if (!shopId) return;
    const L = this._getShopLedger(shopId);
    if (!L || L.N === 0) return;
    for (let i = 0; i < L.N; i++) {
      const u = L.updates[i];
      const n = this._netAt(u, i, L);
      u.customerCreditsPending = n.cust;
      u.repCreditsPending = n.rep;
      u.grossCapital = n.gross;
      u.netCapital = n.net;
      u.comparison = this._compareAt(u, i, i > 0 ? L.updates[i - 1] : null, i - 1, L);
    }
    if (persist) {
      const v = this._ledgerVersion;
      this.saveUpdates(this.getUpdates(true));
      // the objects were mutated in place; ledger arrays are still valid
      if (this._ledgerCache) this._ledgerCache.version = this._ledgerVersion;
      void v;
    }
  },

  _recomputeAllComparisons() {
    try {
      const ids = new Set(this.getShops(true).map(s => s.id));
      const main = this.getMainShop ? this.getMainShop() : null;
      this.getUpdates(true).forEach(u => { if (u.shopId) ids.add(u.shopId); });
      ids.forEach(id => this._recomputeShopComparisons(id, false));
      if (main) this._recomputeShopComparisons(main.id, false);
      this.saveUpdates(this.getUpdates(true));
      if (this._ledgerCache) this._ledgerCache.version = this._ledgerVersion;
    } catch (e) {
      console.warn('Recompute comparisons failed:', e);
    }
  },

  _afterLedgerChange(shopId) {
    try {
      this._invalidateLedger();
      if (shopId) this._recomputeShopComparisons(shopId, true);
    } catch (e) {
      console.warn('Ledger refresh failed:', e);
    }
  },

  // Live preview for the update form (an update that is not yet saved)
  previewOverallDiff(shopId, physicalCapital, formCreditsTotal = 0, formRoutersTotal = 0, formTopupsTotal = 0) {
    const L = this._getShopLedger(shopId);
    if (!L || L.N === 0) return null;
    const prev = L.updates[L.N - 1];
    const pN = this._netAt(prev, L.N - 1, L);
    const cust = (L.cust[L.N] || 0) + (parseFloat(formCreditsTotal) || 0);
    const rep = L.rep[L.N] || 0;
    const bbR = (L.bbR && L.bbR[L.N]) || 0;
    const bbP = (L.bbP && L.bbP[L.N]) || 0;
    const creditMove = (cust - pN.cust) - (rep - pN.rep) + (bbR - pN.bbR) - (bbP - pN.bbP);
    const routers = (parseFloat(formRoutersTotal) || 0) + (L.routers[L.N] || 0);
    const inflows = (parseFloat(formTopupsTotal) || 0) + (L.topups[L.N] || 0) + (L.extIn[L.N] || 0);
    const ownerW = (L.ownerW && L.ownerW[L.N]) || 0;
    const otherExp = (L.otherExp && L.otherExp[L.N]) || 0;
    const diff = (physicalCapital - pN.phys) + creditMove + ownerW - inflows; // v72: router = expense
    return {
      diff: Math.round(diff * 100) / 100,
      tradingResult: Math.round((diff + routers + otherExp) * 100) / 100,
      routerExpense: routers,
      otherExpenses: otherExp,
      ownerWithdrawals: ownerW,
      prevNet: pN.net, net: physicalCapital + cust + bbR - rep - bbP, customerCredits: cust, repCredits: rep,
      branchBillsToReceive: bbR, branchBillsToHandOver: bbP
    };
  },

  // Profit / loss for a date range = sum of each update's adjusted difference
  getPLForRange(shopId, startDate, endDate) {
    const shopIds = (shopId && shopId !== 'all') ? [shopId] : this.getShops(false).map(s => s.id);
    let net = 0, simNet = 0, bankNet = 0, cashNet = 0, count = 0;
    let routerExpense = 0, otherExpenses = 0, ownerWithdrawals = 0, tradingResult = 0;
    shopIds.forEach(sid => {
      const L = this._getShopLedger(sid);
      if (!L) return;
      for (let i = 1; i < L.N; i++) {
        const u = L.updates[i];
        if (startDate && u.date < startDate) continue;
        if (endDate && u.date > endDate) continue;
        const c = this._compareAt(u, i, L.updates[i - 1], i - 1, L);
        net += c.overall.diff;
        tradingResult += c.tradingResult || 0;
        routerExpense += c.adjustments.routerExpense || 0;
        otherExpenses += c.adjustments.otherExpenses || 0;
        ownerWithdrawals += c.adjustments.ownerWithdrawals || 0;
        simNet += c.sim.diff;
        bankNet += c.bank.diff;
        cashNet += c.cash.diff;
        count++;
      }
    });
    net = Math.round(net * 100) / 100;
    const r2 = v => Math.round(v * 100) / 100;
    return { net, simNet, bankNet, cashNet, count, tradingResult: r2(tradingResult), routerExpense: r2(routerExpense), otherExpenses: r2(otherExpenses), ownerWithdrawals: r2(ownerWithdrawals) };
  },

  // v72: the update an event was POSTED into = last update taken at or before the event time
  _findPostedUpdate(shopId, ts) {
    const t = this._ts(ts);
    if (!shopId || t === null) return null;
    const L = this._getShopLedger(shopId);
    if (!L || !L.N) return null;
    let found = null;
    for (let i = 0; i < L.N; i++) {
      if ((this._ts(L.updates[i].timestamp) || 0) <= t) found = L.updates[i]; else break;
    }
    return found;
  },

  // v72: add (+) or remove (-) an amount on one balance of an update, keeping all totals in step
  _adjustUpdateBalance(u, target, delta) {
    if (!u || !delta) return false;
    const add = (obj, key) => { obj[key] = Math.max(0, (parseFloat(obj[key]) || 0) + delta); };
    const tgt = String(target || '').toLowerCase().trim();
    if (!u.reload) u.reload = {};
    if (tgt === 'cash') {
      add(u.reload, 'cashInDrawer'); add(u.reload, 'total');
      if (u.reload.drawerTotal !== undefined) add(u.reload, 'drawerTotal');
      add(u, 'cashInDrawer'); add(u, 'reloadTotal');
    } else if (tgt === 'bank' || tgt.startsWith('bank:')) {
      if (!u.mobileRental || !Array.isArray(u.mobileRental.banks) || !u.mobileRental.banks.length) return false;
      const name = tgt.startsWith('bank:') ? tgt.slice(5).trim() : '';
      const b = name ? u.mobileRental.banks.find(x => (x.bank || '').toLowerCase() === name) : u.mobileRental.banks[0];
      if (!b) return false;
      add(b, 'accountAmount'); add(b, 'total');
      add(u.mobileRental, 'totalAccountAmount'); add(u.mobileRental, 'grandTotal');
      add(u, 'bankTotal');
    } else {
      const simKey = (tgt === 'ez cash' || tgt === 'ezcash') ? 'ezcash' : (tgt || 'dialog');
      const key = u.reload[simKey] !== undefined ? simKey : 'dialog';
      add(u.reload, key); add(u.reload, 'simTotal'); add(u.reload, 'total');
      add(u, 'simTotal'); add(u, 'reloadTotal');
    }
    add(u, 'totalCapital');
    return true;
  },

  // v77: does the last saved count hold at least `amt` on this balance? If not, a payment must
  // not be taken from it (it would be cut at 0 and show a false profit, then a false loss).
  _canPost(u, target, amt) {
    if (!u || !(amt > 0)) return false;
    const tgt = String(target || '').toLowerCase().trim();
    const r = u.reload || {};
    if (tgt === 'cash') return (parseFloat(r.cashInDrawer ?? u.cashInDrawer) || 0) + 0.001 >= amt;
    if (tgt === 'bank' || tgt.startsWith('bank:')) {
      const banks = (u.mobileRental && Array.isArray(u.mobileRental.banks)) ? u.mobileRental.banks : [];
      const name = tgt.startsWith('bank:') ? tgt.slice(5).trim() : '';
      const b = name ? banks.find(x => (x.bank || '').toLowerCase() === name) : banks[0];
      return !!b && (parseFloat(b.accountAmount) || 0) + 0.001 >= amt;
    }
    const key = (tgt === 'ez cash' || tgt === 'ezcash') ? 'ezcash' : (tgt || 'dialog');
    return r[key] !== undefined && (parseFloat(r[key]) || 0) + 0.001 >= amt;
  },

  _saveAdjustedUpdate(u, shopId) {
    const all = this.getUpdates(true);
    const idx = all.findIndex(x => x.id === u.id);
    if (idx === -1) return;
    all[idx] = u;
    this.saveUpdates(all);
    this._afterLedgerChange(shopId);
    this._syncToFirebase('payment_tracker_updates', u.id, u);
  },

  // v76: undo a cash -> SIM transfer (cash +X, SIM -X) on the update it was posted to
  _reverseRepTransfer(shopId, updateId, simKey, amt, ts) {
    if (!shopId || !(amt > 0)) return;
    let u = updateId ? this.getUpdates(true).find(x => x.id === updateId) : null;
    if (!u) u = this._findPostedUpdate(shopId, ts);
    if (!u || !u.reload) return;
    const k = String(simKey || 'dialog').toLowerCase().trim();
    const key = (k === 'ez cash' || k === 'ezcash') ? 'ezcash' : (u.reload[k] !== undefined ? k : 'dialog');
    if ((parseFloat(u.reload[key]) || 0) < amt) return; // SIM already used up: leave it, totals stay right
    this._adjustUpdateBalance(u, key, -amt);
    this._adjustUpdateBalance(u, 'cash', amt);
    this._saveAdjustedUpdate(u, shopId);
  },

  // v76: old cash Rep purchases were saved as an "Other expense" that took cash out of the update
  // but never put the reload on the SIM, so the next update showed a false profit.
  // Turn each one (once) into a transfer: put the SIM +X back on the same update. Nothing is deleted;
  // a backup of every record touched is kept first. Runs only on fresh cloud data.
  _migrateRepCashExpenses() {
    try {
      const re = /^Rep Reload Purchase \((.+?) - .*\) \[Cash Paid\]/;
      const all = this._allExpenses(null);
      const todo = all.filter(e => e && !e.repTransfer && e.deductFromBalance &&
        (e.paidFrom || 'cash') === 'cash' && re.test(e.description || '') && (parseFloat(e.amount) || 0) > 0);
      if (!todo.length) return false;
      const backupKey = 'spt_backup_v76_rep_transfer';
      const backup = this._getStorage(backupKey, null) || { createdAt: new Date().toISOString(), expenses: [], updates: [] };
      const touchedShops = new Set();
      const now = new Date().toISOString();
      todo.forEach(e => {
        const amt = parseFloat(e.amount) || 0;
        const simKey = re.exec(e.description)[1].toLowerCase().trim();
        backup.expenses.push(JSON.parse(JSON.stringify(e)));
        const u = e.shopId ? this._findPostedUpdate(e.shopId, e.timestamp) : null;
        if (u) {
          if (!backup.updates.some(b => b.id === u.id)) backup.updates.push(JSON.parse(JSON.stringify(u)));
          this._adjustUpdateBalance(u, simKey, amt);
          const ups = this.getUpdates(true);
          const i = ups.findIndex(x => x.id === u.id);
          if (i !== -1) { ups[i] = u; this.saveUpdates(ups); }
          this._syncToFirebase('payment_tracker_updates', u.id, u);
          e.transferUpdateId = u.id;
        }
        e.repTransfer = true;
        e.transferSimKey = simKey;
        e.repTransferMigratedAt = now;
        this._syncToFirebase('payment_tracker_updates', 'exp_' + e.id, e);
        if (e.shopId) touchedShops.add(e.shopId);
      });
      this._dualSave(backupKey, backup);
      this.saveExpenses(all);
      this._invalidateLedger();
      return true;
    } catch (err) {
      console.error('v76 rep transfer migration error:', err);
      return false;
    }
  },

  _localDateStr(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  },

  _calculateComparisonLegacy(currentUpdate, previousUpdate) {
    const curr = this.extractValues(currentUpdate);
    const creditsGiven = currentUpdate?.adjustments?.creditsTotal || (Array.isArray(currentUpdate?.adjustments?.credits) ? currentUpdate.adjustments.credits.reduce((s, c) => s + (parseFloat(c.amount) || 0), 0) : 0);
    const routerExpenses = currentUpdate?.adjustments?.routersTotal || (Array.isArray(currentUpdate?.adjustments?.routerExpenses) ? currentUpdate.adjustments.routerExpenses.reduce((s, r) => s + (parseFloat(r.amount) || 0), 0) : 0);
    const topupsReceived = currentUpdate?.adjustments?.topupsTotal || (Array.isArray(currentUpdate?.adjustments?.distributorTopups) ? currentUpdate.adjustments.distributorTopups.reduce((s, t) => s + (parseFloat(t.amount) || 0), 0) : 0);

    if (!previousUpdate) {
      return {
        isFirst: true,
        sim: { current: curr.simTotal, previous: 0, diff: 0, type: 'neutral' },
        bank: { current: curr.bankTotal, previous: 0, diff: 0, type: 'neutral' },
        cash: { current: curr.totalCash, previous: 0, diff: 0, type: 'neutral' },
        reload: { current: curr.reloadTotal, previous: 0, diff: 0, type: 'neutral' },
        mobileRental: { current: curr.bankTotal, previous: 0, diff: 0, type: 'neutral' },
        physical: { current: curr.totalCapital, previous: 0, diff: 0, type: 'neutral' },
        overall: { current: curr.netCapital, previous: 0, diff: 0, type: 'neutral' },
        adjustments: { credits: creditsGiven, routers: routerExpenses, topups: topupsReceived }
      };
    }

    const prev = this.extractValues(previousUpdate);

    const simDiff = curr.simTotal - prev.simTotal;
    const bankDiff = curr.bankTotal - prev.bankTotal;
    const cashDiff = curr.totalCash - prev.totalCash;
    const physicalDiff = curr.totalCapital - prev.totalCapital;

    // True Net Capital Comparison (Physical + Customer Credits - Rep Credits Due)
    // Prevents false profit when taking Rep Reload on credit & prevents false loss when settling Customer/Rep credits!
    const currNetBase = curr.hasCreditSnapshot ? curr.netCapital : curr.totalCapital;
    const prevNetBase = prev.hasCreditSnapshot ? prev.netCapital : prev.totalCapital;
    const adjustedDiff = (currNetBase + creditsGiven + routerExpenses) - (prevNetBase + topupsReceived);
    const overallType = Math.abs(adjustedDiff) < 0.5 ? 'neutral' : (adjustedDiff > 0 ? 'profit' : 'loss');

    return {
      isFirst: false,
      previousUpdateTime: previousUpdate.timestamp,
      sim: {
        current: curr.simTotal,
        previous: prev.simTotal,
        diff: simDiff,
        type: Math.abs(simDiff) < 0.5 ? 'neutral' : (simDiff > 0 ? 'profit' : 'loss')
      },
      bank: {
        current: curr.bankTotal,
        previous: prev.bankTotal,
        diff: bankDiff,
        type: Math.abs(bankDiff) < 0.5 ? 'neutral' : (bankDiff > 0 ? 'profit' : 'loss')
      },
      cash: {
        current: curr.totalCash,
        previous: prev.totalCash,
        diff: cashDiff,
        type: Math.abs(cashDiff) < 0.5 ? 'neutral' : (cashDiff > 0 ? 'profit' : 'loss')
      },
      reload: {
        current: curr.reloadTotal,
        previous: prev.reloadTotal,
        diff: curr.reloadTotal - prev.reloadTotal,
        type: Math.abs(curr.reloadTotal - prev.reloadTotal) < 0.5 ? 'neutral' : ((curr.reloadTotal - prev.reloadTotal) > 0 ? 'profit' : 'loss')
      },
      mobileRental: {
        current: curr.bankTotal,
        previous: prev.bankTotal,
        diff: bankDiff,
        type: 'neutral'
      },
      physical: {
        current: curr.totalCapital,
        previous: prev.totalCapital,
        diff: physicalDiff,
        type: Math.abs(physicalDiff) < 0.5 ? 'neutral' : (physicalDiff > 0 ? 'profit' : 'loss')
      },
      overall: {
        current: curr.totalCapital + creditsGiven + routerExpenses,
        previous: prev.totalCapital + topupsReceived,
        diff: adjustedDiff,
        type: overallType
      },
      adjustments: {
        credits: creditsGiven,
        routers: routerExpenses,
        topups: topupsReceived
      }
    };
  },

  getShopLatestComparison(shopId) {
    const lastUpdate = this.getLastUpdate(shopId);
    if (!lastUpdate || !lastUpdate.comparison || lastUpdate.comparison.isFirst) return null;
    return lastUpdate.comparison;
  },

  getGlobalStats() {
    const shops = this.getShops(false); // only active shops
    let totalOverallDiff = 0;
    let totalReloadDiff = 0;
    let totalBankDiff = 0;
    let totalCashDiff = 0;
    let totalReload = 0;
    let totalBank = 0;
    let totalCash = 0;
    let totalSim = 0;
    let hasData = false;
    let updatesCount = 0;

    const shopSummaries = [];

    shops.forEach(shop => {
      const lastUpdate = this.getLastUpdate(shop.id);
      const today = this.getTodayDate();
      const todayCount = this.getUpdatesForShopByDate(shop.id, today).length;
      updatesCount += todayCount;

      const shopData = {
        shop,
        lastUpdate,
        todayCount,
        hasData: !!lastUpdate,
        reloadTotal: 0,
        bankTotal: 0,
        simTotal: 0,
        cashInDrawer: 0,
        totalCapital: 0,
        diffs: {
          overall: 0,
          reload: 0,
          bank: 0,
          cash: 0
        }
      };

      if (lastUpdate) {
        hasData = true;
        const vals = this.extractValues(lastUpdate);
        shopData.reloadTotal = vals.reloadTotal;
        shopData.bankTotal = vals.bankTotal;
        shopData.simTotal = vals.simTotal;
        shopData.cashInDrawer = vals.totalCash;
        shopData.totalCapital = vals.totalCapital;

        totalReload += vals.reloadTotal;
        totalBank += vals.bankTotal;
        totalSim += vals.simTotal;
        totalCash += vals.totalCash;

        const freshComp = this.calculateComparison(lastUpdate, this.getLastUpdateBefore(shop.id, lastUpdate.timestamp));
        if (freshComp && !freshComp.isFirst) {
          const c = freshComp;
          const od = c.overall?.diff || 0;
          const rd = c.reload?.diff || 0;
          const bd = c.bank?.diff || c.mobileRental?.diff || 0;
          const cd = c.cash?.diff || 0;

          shopData.diffs.overall = od;
          shopData.diffs.reload = rd;
          shopData.diffs.bank = bd;
          shopData.diffs.cash = cd;

          totalOverallDiff += od;
          totalReloadDiff += rd;
          totalBankDiff += bd;
          totalCashDiff += cd;
        }
      }
      shopSummaries.push(shopData);
    });

    const totalCapital = totalReload + totalBank;
    const customerCreditsPending = this.getCreditsStats ? (this.getCreditsStats(null).totalPending || 0) : 0;
    const repCreditsPending = this.getRepCreditsStats ? (this.getRepCreditsStats(null).totalPending || 0) : 0;
    const grossCapital = totalCapital + customerCreditsPending;
    const netCapital = grossCapital - repCreditsPending;

    return {
      hasData,
      totalCapital,
      grossCapital,
      netCapital,
      customerCreditsPending,
      repCreditsPending,
      reloadTotal: totalReload,
      bankTotal: totalBank,
      simTotal: totalSim,
      cashTotal: totalCash,
      todayUpdatesCount: updatesCount,
      diffs: {
        overall: totalOverallDiff,
        reload: totalReloadDiff,
        bank: totalBankDiff,
        cash: totalCashDiff,
        sim: totalReloadDiff,
        mobile: totalBankDiff
      },
      shopSummaries
    };
  },

  // ---- Auto Backup System ----

  autoBackup() {
    try {
      const lastBackup = localStorage.getItem(this.BACKUP_KEY);
      const now = new Date();
      const today = this.getTodayDate();

      // Silent backup snapshot timestamp - do NOT auto-download files to user browser on every submit
      if (!lastBackup || !lastBackup.startsWith(today)) {
        localStorage.setItem(this.BACKUP_KEY, now.toISOString());
        console.log('ℹ️ Daily snapshot recorded silently in database (no download popup)');
      }
    } catch (e) {}
  },

  forceBackup() {
    this._downloadBackup();
    try { localStorage.setItem(this.BACKUP_KEY, new Date().toISOString()); } catch (e) {}
  },

  _downloadBackup() {
    if (typeof document === 'undefined' || typeof Blob === 'undefined' || !document.createElement) return;
    try {
      const data = this.exportData();
      const blob = new Blob([data], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `shop-tracker-auto-backup-${this.getTodayDate()}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      console.log('✅ Auto-backup downloaded');
    } catch (e) {
      console.error('Auto-backup failed:', e);
    }
  },

  createSafetySnapshot() {
    try {
      if (typeof localStorage === 'undefined') return;
      const today = this.getTodayDate ? this.getTodayDate() : new Date().toISOString().split('T')[0];

      // Always purge old oversized spt_snapshot_* entries from localStorage so 5MB quota stays free for login sessions & core data
      Object.keys(localStorage).filter(k => k.startsWith('spt_snapshot_')).forEach(k => {
        try { localStorage.removeItem(k); } catch (e) {}
      });

      const lastSnapshotDate = localStorage.getItem('spt_last_snapshot_date');
      if (lastSnapshotDate !== today && window.IDB && typeof IDB.save === 'function') {
        const payload = this.exportData();
        IDB.save(`spt_snapshot_${today}`, payload).catch(() => {});
        localStorage.setItem('spt_last_snapshot_date', today);
        console.log(`🛡️ Daily safety snapshot saved to IndexedDB for ${today}`);
      }
    } catch (e) {
      console.warn('Safety snapshot warning:', e);
    }
  },

  getLastBackupTime() {
    try { return localStorage.getItem(this.BACKUP_KEY); } catch (e) { return null; }
  },

  // ---- Reports ----

  getDateRange(shopId, startDate, endDate) {
    return this.getUpdatesForShop(shopId)
      .filter(u => u.date >= startDate && u.date <= endDate);
  },

  getDailySummary(shopId, date) {
    const updates = this.getUpdatesForShopByDate(shopId, date);
    if (updates.length === 0) return null;

    const lastUpdate = updates[updates.length - 1]; // oldest of the day (first update)
    const latestUpdate = updates[0]; // newest (last update)
    const vals = this.extractValues(latestUpdate);

    return {
      date,
      updateCount: updates.length,
      firstUpdate: lastUpdate,
      lastUpdate: latestUpdate,
      simTotal: vals.simTotal,
      bankTotal: vals.bankTotal,
      cashInDrawer: vals.cashInDrawer,
      totalCapital: vals.totalCapital,
      overallComparison: latestUpdate.comparison,
      // legacy mappings:
      reloadTotal: vals.simTotal,
      mobileRentalTotal: vals.bankTotal
    };
  },

  getStatsForPeriod(shopId, period) {
    // v71: local (Sri Lanka) dates instead of UTC, correct "All Shops" totals (previously the
    // first update of one shop was compared with the last update of another), and profit/loss
    // = sum of each update's ledger-adjusted difference.
    const now = new Date();
    const today = this._localDateStr(now);
    let startDate = null, endDate = null;
    if (period === 'today') {
      startDate = today; endDate = today;
    } else if (period === 'yesterday') {
      const y = new Date(now); y.setDate(y.getDate() - 1);
      startDate = endDate = this._localDateStr(y);
    } else if (period === 'week') {
      const d = new Date(now); d.setDate(d.getDate() - d.getDay()); // Sunday
      startDate = this._localDateStr(d);
    } else if (period === 'month') {
      startDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
    } else if (period === 'year') {
      startDate = `${now.getFullYear()}-01-01`;
    }

    const r = this.getPLForRange(shopId || null, startDate, endDate);
    const net = r.net;
    const type = Math.abs(net) < 1 ? 'neutral' : (net > 0 ? 'profit' : 'loss');
    return {
      net,
      type,
      totalProfit: net > 0 ? net : 0,
      totalLoss: net < 0 ? Math.abs(net) : 0,
      simNet: r.simNet,
      bankNet: r.bankNet,
      cashNet: r.cashNet,
      tradingResult: r.tradingResult,
      routerExpense: r.routerExpense,
      otherExpenses: r.otherExpenses,
      ownerWithdrawals: r.ownerWithdrawals
    };
  },

  // Get unique dates for a shop
  getUniqueDates(shopId) {
    const updates = this.getUpdatesForShop(shopId);
    const dates = [...new Set(updates.map(u => u.date))];
    return dates.sort((a, b) => b.localeCompare(a));
  },

  // ---- Utility ----

  formatDenominationsText(denoms, isDetailed = true) {
    if (!denoms) return [];
    const multipliers = [
      { key: 'n5000', label: 'Rs. 5,000', val: 5000 },
      { key: 'n2000', label: 'Rs. 2,000', val: 2000 },
      { key: 'n1000', label: 'Rs. 1,000', val: 1000 },
      { key: 'n500',  label: 'Rs. 500',   val: 500 },
      { key: 'n100',  label: 'Rs. 100',   val: 100 },
      { key: 'n50',   label: 'Rs. 50',    val: 50 },
      { key: 'n20',   label: 'Rs. 20',    val: 20 },
      { key: 'n10',   label: 'Rs. 10',    val: 10 }
    ];
    const lines = [];
    multipliers.forEach(m => {
      const cnt = parseInt(denoms[m.key] || 0, 10);
      if (cnt > 0) {
        const sub = cnt * m.val;
        if (isDetailed) {
          lines.push(`• 💵 ${m.label} × ${cnt} = ${this.formatCurrency(sub)}`);
        } else {
          lines.push(`${m.val}x${cnt}`);
        }
      }
    });
    const coins = parseFloat(denoms.coins) || 0;
    if (coins > 0) {
      if (isDetailed) {
        lines.push(`• 🪙 Coins / Small Change = ${this.formatCurrency(coins)}`);
      } else {
        lines.push(`Coins:${this.formatCurrency(coins)}`);
      }
    }
    return lines;
  },

  formatCurrency(amount) {
    if (typeof amount === 'string') {
      amount = amount.replace(/Rs\.?\s*/gi, '').replace(/,/g, '').trim();
    }
    const num = parseFloat(amount || 0);
    return 'Rs.' + (isNaN(num) ? '0.00' : num.toLocaleString('en-LK', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }));
  },

  formatDateTime(isoString) {
    const d = new Date(isoString);
    return d.toLocaleDateString('si-LK') + ' ' + d.toLocaleTimeString('si-LK', {
      hour: '2-digit',
      minute: '2-digit'
    });
  },

  formatDate(dateStr) {
    const d = new Date(dateStr + 'T00:00:00');
    return d.toLocaleDateString('si-LK', { year: 'numeric', month: 'long', day: 'numeric' });
  },

  formatTime(isoString) {
    const d = new Date(isoString);
    return d.toLocaleTimeString('si-LK', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  },

  getTodayDate() {
    const d = new Date();
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  },

  // ================================================================
  // DEVICE CREDITS (SHORT-TERM PHONE LOANS)
  // ================================================================
  getDeviceCredits(shopId = null) {
    try {
      const all = this._getStorage(this.DEVICE_CREDITS_KEY, []);
      const filtered = all.filter(c => c && c.id && !c.deleted && !this._isIdDeleted('device_credit', c.id)).map(c => {
        ['customerPhoto', 'devicePhoto', 'nicFrontPhoto', 'nicBackPhoto', 'signature', 'receiptPhoto'].forEach(p => {
          if (c[p] === '[stored_in_idb]' || (typeof c[p] === 'string' && c[p].includes('[stored_in_idb]'))) {
            c[p] = '';
          }
        });
        this._applyDeviceCreditSettledInvariant(c);
        return c;
      });
      if (shopId && shopId !== 'all') {
        const isMain = this.isMainShop(shopId);
        return filtered.filter(c => c.shopId === shopId || (isMain && !c.shopId));
      }
      return filtered;
    } catch {
      return [];
    }
  },

  saveDeviceCredits(credits) {
    const clean = Array.isArray(credits)
      ? credits.filter(c => c && c.id && !c.deleted && !this._isIdDeleted('device_credit', c.id)).map(c => this._applyDeviceCreditSettledInvariant(c))
      : [];
    this._dualSave(this.DEVICE_CREDITS_KEY, clean);

    // Also persist individual valid photos to dedicated IDB keys for permanent recovery
    if (window.IDB && typeof IDB.save === 'function') {
      const isValidImg = (str) => typeof str === 'string' && str.length > 50 && (str.startsWith('data:image') || str.startsWith('http') || str.startsWith('blob:'));
      clean.forEach(c => {
        if (c && c.id) {
          if (isValidImg(c.customerPhoto)) IDB.save('photo_' + c.id + '_customerPhoto', c.customerPhoto).catch(() => {});
          if (isValidImg(c.devicePhoto)) IDB.save('photo_' + c.id + '_devicePhoto', c.devicePhoto).catch(() => {});
          if (isValidImg(c.nicFrontPhoto)) IDB.save('photo_' + c.id + '_nicFrontPhoto', c.nicFrontPhoto).catch(() => {});
          if (isValidImg(c.nicBackPhoto)) IDB.save('photo_' + c.id + '_nicBackPhoto', c.nicBackPhoto).catch(() => {});
        }
      });
    }
  },

  async updateDeviceCreditPhoto(id, photoKey, dataUrl) {
    if (!id || !photoKey || !dataUrl) return false;
    const credits = this.getDeviceCredits();
    const idx = credits.findIndex(c => c.id === id);
    if (idx === -1) return false;

    credits[idx][photoKey] = dataUrl;
    credits[idx].updatedAt = new Date().toISOString();

    // 1. Save locally with dual save (Memory cache + IDB full + safe LS)
    this.saveDeviceCredits(credits);

    // 2. Also save to dedicated IDB photo key for unshakeable durability
    if (window.IDB && typeof IDB.save === 'function') {
      IDB.save('photo_' + id + '_' + photoKey, dataUrl).catch(() => {});
    }

    // 3. Immediately sync to Firebase Cloud so all devices get the photo live!
    await this.syncDeviceCreditToCloud(id, credits[idx]);
    return true;
  },

  async getFullDeviceCredit(id) {
    const list = this.getDeviceCredits();
    let record = list.find(c => c.id === id);
    const isValidImg = (str) => typeof str === 'string' && str.length > 50 && (str.startsWith('data:image') || str.startsWith('http') || str.startsWith('blob:'));
    if (record && isValidImg(record.customerPhoto)) {
      return record;
    }
    const idbCredits = await IDB.load(this.DEVICE_CREDITS_KEY);
    if (Array.isArray(idbCredits)) {
      const full = idbCredits.find(c => c.id === id);
      if (full) {
        if (!this._cache) this._cache = {};
        this._cache[this.DEVICE_CREDITS_KEY] = idbCredits;
        return full;
      }
    }
    // Check dedicated photo stores
    if (record && window.IDB && typeof IDB.load === 'function') {
      const custP = await IDB.load('photo_' + id + '_customerPhoto');
      if (isValidImg(custP)) record.customerPhoto = custP;
      const devP = await IDB.load('photo_' + id + '_devicePhoto');
      if (isValidImg(devP)) record.devicePhoto = devP;
      const nicF = await IDB.load('photo_' + id + '_nicFrontPhoto');
      if (isValidImg(nicF)) record.nicFrontPhoto = nicF;
      const nicB = await IDB.load('photo_' + id + '_nicBackPhoto');
      if (isValidImg(nicB)) record.nicBackPhoto = nicB;
    }
    return record;
  },

  addDeviceCredit(creditData) {
    const credits = this.getDeviceCredits();
    const id = 'dc_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5);
    const totalPrice = parseFloat(creditData.totalPrice) || 0;
    const downPayment = parseFloat(creditData.downPayment) || 0;
    const balanceDue = Math.max(0, totalPrice - downPayment);
    const status = balanceDue <= 0.01 ? 'settled' : 'active';

    const targetShopId = creditData.shopId || this.getActiveShopId();
    const allShops = this.getShops(true);
    const targetShop = allShops.find(s => s.id === targetShopId);
    const targetShopName = creditData.shopName || (targetShop ? targetShop.name : 'Main Shop');

    const newCredit = {
      id,
      shopId: targetShopId,
      shopName: targetShopName,
      customerName: creditData.customerName?.trim() || '',
      primaryPhone: creditData.primaryPhone?.trim() || '',
      secondaryPhone: creditData.secondaryPhone?.trim() || '',
      nicNumber: creditData.nicNumber?.trim() || '',
      address: creditData.address?.trim() || '',
      customerPhoto: creditData.customerPhoto || '',
      nicFrontPhoto: creditData.nicFrontPhoto || '',
      nicBackPhoto: creditData.nicBackPhoto || '',
      phoneModel: creditData.phoneModel?.trim() || '',
      imeiNumber: creditData.imeiNumber?.trim() || '',
      imeiNumber2: creditData.imeiNumber2?.trim() || '',
      devicePhoto: creditData.devicePhoto || '',
      totalPrice,
      downPayment,
      balanceDue,
      agreementDate: creditData.agreementDate || this.getTodayDate(),
      creditPeriodDays: parseInt(creditData.creditPeriodDays, 10) || 14,
      dueDate: creditData.dueDate || '',
      status,
      payments: creditData.payments || [],
      notes: creditData.notes?.trim() || '',
      signature: creditData.signature || '',
      signedAt: creditData.signedAt || (creditData.signature ? new Date().toISOString() : ''),
      agreementLanguage: creditData.agreementLanguage || 'si',
      createdAt: creditData.createdAt || new Date().toISOString()
    };
    credits.unshift(newCredit);
    this.saveDeviceCredits(credits);
    // v71: size-safe payload (photos trimmed if the 1MB Firestore limit would be exceeded)
    this._syncToFirebase('payment_tracker_updates', 'devcred_' + newCredit.id, this._buildCloudDeviceCreditPayload(newCredit));
    return newCredit;
  },

  _buildCloudDeviceCreditPayload(creditRecord) {
    const cleanRecord = JSON.parse(JSON.stringify(creditRecord));
    cleanRecord.docType = 'device_credit';
    ['customerPhoto', 'devicePhoto', 'nicFrontPhoto', 'nicBackPhoto', 'signature', 'receiptPhoto'].forEach(p => {
      if (cleanRecord[p] === '[stored_in_idb]' || (typeof cleanRecord[p] === 'string' && cleanRecord[p].includes('[stored_in_idb]'))) {
        delete cleanRecord[p];
      }
    });
    // Guarantee Firestore 1MB doc limit NEVER blocks payment/settlement/status sync
    const trimOrder = ['nicBackPhoto', 'nicFrontPhoto', 'devicePhoto', 'receiptPhoto', 'customerPhoto', 'signature'];
    for (const prop of trimOrder) {
      if (JSON.stringify(cleanRecord).length <= 850000) break;
      if (cleanRecord[prop]) delete cleanRecord[prop];
    }
    return cleanRecord;
  },

  async syncDeviceCreditToCloud(id, creditRecord = null) {
    const strId = String(id || '').trim();
    if (!strId || this._isIdDeleted('device_credit', strId)) return false;
    if (!creditRecord) {
      const credits = this.getDeviceCredits();
      creditRecord = credits.find(c => c.id === strId);
    }
    if (!creditRecord || creditRecord.deleted || !window.FS) return false;
    const docId = strId.startsWith('devcred_') ? strId : ('devcred_' + strId);
    const cleanRecord = this._buildCloudDeviceCreditPayload(creditRecord);

    const ok = await this._syncToFirebase('payment_tracker_updates', docId, cleanRecord);
    if (strId.startsWith('dc_') && window.FS) {
      // Also update raw dc_ variant if it exists so duplicate cloud docs never stay stale
      window.FS.collection('payment_tracker_updates').doc(strId).get().then(snap => {
        if (snap.exists) {
          window.FS.collection('payment_tracker_updates').doc(strId).set(cleanRecord, { merge: true }).catch(() => {});
        }
      }).catch(() => {});
    }
    return ok;
  },

  // v71: customer credits entered inside the Update form were saved on the entering device only.
  // Upload the ones the cloud does not have yet (never overwrites an existing cloud record).
  async syncLocalFormCreditsToCloud() {
    if (!window.FS) return 0;
    let pushed = 0;
    const list = this.getCredits(null, true).filter(c => c && c.id && c.updateId && !c.deleted);
    for (const c of list) {
      try {
        if (this._isIdDeleted('credit', c.id)) continue;
        const docId = 'cred_' + c.id;
        const snap = await window.FS.collection('payment_tracker_updates').doc(docId).get().catch(() => null);
        if (!snap || snap.exists) continue;
        await window.FS.collection('payment_tracker_updates').doc(docId).set(JSON.parse(JSON.stringify({ ...c, docType: 'credit' })));
        pushed++;
      } catch (e) {}
    }
    return pushed;
  },

  async syncAllLocalDeviceCreditsToCloud() {
    if (!window.FS) return { count: 0, success: false };

    // 1. Pull cloud tombstones & settled locks FIRST so this terminal NEVER resurrects deleted or overwrites settled loans
    try {
      const [tombSnap, settledSnap] = await Promise.all([
        window.FS.collection('payment_tracker_updates').doc('_tombstones_device_credit').get().catch(() => null),
        window.FS.collection('payment_tracker_updates').doc('_settled_device_credits').get().catch(() => null)
      ]);
      if (tombSnap && tombSnap.exists) {
        const td = tombSnap.data();
        if (td && Array.isArray(td.ids)) {
          td.ids.forEach(tid => { if (tid) this._saveDeletedId('device_credit', tid, true); });
        }
      }
      if (settledSnap && settledSnap.exists) {
        const sd = settledSnap.data();
        if (sd && sd.locks && typeof sd.locks === 'object') {
          Object.entries(sd.locks).forEach(([sid, meta]) => {
            if (sid) this._saveSettledDeviceCreditLock(sid, meta || {}, true);
          });
        }
      }
    } catch (e) {}

    // Purge any newly-discovered tombstones locally & apply settled locks
    const local = this.getDeviceCredits();
    this.saveDeviceCredits(local);
    if (!local || local.length === 0) return { count: 0, success: true };

    let uploaded = 0;
    for (const credit of local) {
      try {
        const strId = String(credit.id || '').trim();
        if (!strId || credit.deleted || this._isIdDeleted('device_credit', strId)) continue;

        const docId = strId.startsWith('devcred_') ? strId : ('devcred_' + strId);
        // Check remote doc before merging so a stale active terminal never overwrites a settled/deleted cloud record!
        const remoteSnap = await window.FS.collection('payment_tracker_updates').doc(docId).get().catch(() => null);
        if (remoteSnap && remoteSnap.exists) {
          const remote = remoteSnap.data() || {};
          if (remote.deleted) {
            this._saveDeletedId('device_credit', strId, true);
            continue;
          }
          const remoteSettled = remote.status === 'settled' || (parseFloat(remote.balanceDue) <= 0.01 && (parseFloat(remote.totalPrice) || 0) > 0);
          const localSettled = credit.status === 'settled' || (parseFloat(credit.balanceDue) <= 0.01 && (parseFloat(credit.totalPrice) || 0) > 0);
          if (remoteSettled && !localSettled) {
            // Remote is already settled while local wasn't — skip uploading local stale state!
            this._saveSettledDeviceCreditLock(strId, { settledAt: remote.settledAt }, true);
            continue;
          }
          const remoteTime = new Date(remote.settledAt || remote.updatedAt || remote.createdAt || 0).getTime();
          const localTime = new Date(credit.settledAt || credit.updatedAt || credit.createdAt || 0).getTime();
          if (remoteTime > localTime && !localSettled) {
            continue;
          }
        }

        const clean = this._buildCloudDeviceCreditPayload(credit);
        await window.FS.collection('payment_tracker_updates').doc(docId).set(clean, { merge: true });
        uploaded++;
      } catch (e) {
        console.warn('Failed to push credit to cloud:', credit.id, e);
      }
    }
    return { count: uploaded, success: true };
  },

  saveCreditSignature(id, signatureDataUrl, lang = 'si') {
    const credits = this.getDeviceCredits();
    const idx = credits.findIndex(c => c.id === id);
    if (idx === -1) return null;
    credits[idx].signature = signatureDataUrl;
    credits[idx].signedAt = new Date().toISOString();
    credits[idx].agreementLanguage = lang;
    credits[idx].updatedAt = new Date().toISOString();
    this.saveDeviceCredits(credits);
    // v71: the full record (with 4 photos) could exceed Firestore's 1MB limit, so the signature
    // never reached other devices. The trimmed payload keeps the signature (photos go first).
    this._syncToFirebase('payment_tracker_updates', 'devcred_' + id, this._buildCloudDeviceCreditPayload(credits[idx]));
    return credits[idx];
  },

  updateDeviceCredit(id, creditData) {
    const credits = this.getDeviceCredits();
    const idx = credits.findIndex(c => c.id === id);
    if (idx === -1) return null;
    
    // Recalculate balance if financials updated
    const existing = credits[idx];
    const totalPrice = (creditData.totalPrice !== undefined) ? (parseFloat(creditData.totalPrice) || 0) : existing.totalPrice;
    const downPayment = (creditData.downPayment !== undefined) ? (parseFloat(creditData.downPayment) || 0) : existing.downPayment;
    const payments = creditData.payments || existing.payments || [];
    const totalPayments = payments.reduce((sum, p) => sum + (parseFloat(p.amount) || 0), 0);
    const balanceDue = Math.max(0, totalPrice - downPayment - totalPayments);
    const status = balanceDue <= 0.01 ? 'settled' : (creditData.status || existing.status);

    credits[idx] = {
      ...existing,
      ...creditData,
      totalPrice,
      downPayment,
      balanceDue,
      status,
      updatedAt: new Date().toISOString()
    };

    // Ensure valid photos & signatures are NEVER wiped out by empty edit payloads
    const isValidImg = (str) => typeof str === 'string' && str.length > 50 && (str.startsWith('data:image') || str.startsWith('http') || str.startsWith('blob:'));
    ['customerPhoto', 'devicePhoto', 'nicFrontPhoto', 'nicBackPhoto', 'signature', 'receiptPhoto'].forEach(p => {
      if (!isValidImg(creditData[p]) && isValidImg(existing[p])) {
        credits[idx][p] = existing[p];
      }
    });

    this.saveDeviceCredits(credits);
    this.syncDeviceCreditToCloud(id, credits[idx]);
    return credits[idx];
  },

  addDevicePayment(id, paymentData) {
    const credits = this.getDeviceCredits();
    const credit = credits.find(c => c.id === id);
    if (!credit) return null;

    const pAmount = parseFloat(paymentData.amount) || 0;
    if (pAmount <= 0) return credit;

    const destType = paymentData.destination || 'none';
    const targetUpdate = (destType === 'cash' && credit.shopId) ? this.getLastUpdate(credit.shopId) : null;
    const payment = {
      id: 'pay_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
      date: paymentData.date || this.getTodayDate(),
      amount: pAmount,
      note: paymentData.note?.trim() || '',
      cashier: paymentData.cashier || '',
      destination: destType,
      postedToDrawer: !!targetUpdate,
      postedAt: targetUpdate ? new Date().toISOString() : ''
    };

    if (!Array.isArray(credit.payments)) credit.payments = [];
    credit.payments.push(payment);

    const totalPaid = (parseFloat(credit.downPayment) || 0) + credit.payments.reduce((sum, p) => sum + (parseFloat(p.amount) || 0), 0);
    const totPrice = parseFloat(credit.totalPrice) || 0;
    credit.balanceDue = Math.max(0, totPrice - totalPaid);

    if (credit.balanceDue <= 0.01) {
      credit.balanceDue = 0;
      credit.status = 'settled';
      credit.settledAt = new Date().toISOString();
      this._saveSettledDeviceCreditLock(id, { settledAt: credit.settledAt, cashier: payment.cashier, note: payment.note }, false);
    }
    credit.updatedAt = new Date().toISOString();

    this.saveDeviceCredits(credits);

    // v71: put the instalment into the shop's cash drawer (same as Full Settlement) so the
    // next reload update does not show the phone money as reload profit
    if (targetUpdate) {
      const lu = targetUpdate;
      if (!lu.reload) lu.reload = {};
      lu.reload.cashInDrawer = (parseFloat(lu.reload.cashInDrawer) || 0) + pAmount;
      lu.reload.total = (parseFloat(lu.reload.total) || 0) + pAmount;
      lu.cashInDrawer = (parseFloat(lu.cashInDrawer) || 0) + pAmount;
      lu.totalCapital = (parseFloat(lu.totalCapital) || 0) + pAmount;
      const allUpdates = this.getUpdates(true);
      const uIdx = allUpdates.findIndex(u => u.id === lu.id);
      if (uIdx !== -1) {
        allUpdates[uIdx] = lu;
        this.saveUpdates(allUpdates);
        this._afterLedgerChange(credit.shopId);
        this._syncToFirebase('payment_tracker_updates', lu.id, lu);
      }
    }

    const syncDoc = this._buildCloudDeviceCreditPayload(credit);
    this._syncToFirebase('payment_tracker_updates', 'devcred_' + id, syncDoc);
    if (String(id).startsWith('dc_')) {
      this._syncToFirebase('payment_tracker_updates', id, syncDoc);
    }
    return credit;
  },

  settleDeviceCredit(id, paymentInfo = {}) {
    const strId = String(id || '').trim();
    const credits = this.getDeviceCredits();
    const credit = credits.find(c => c.id === strId);
    if (!credit) return null;

    const remaining = Math.max(0, parseFloat(credit.balanceDue) || 0);
    const date = paymentInfo.date || this.getTodayDate();
    const cashier = paymentInfo.cashier || '';
    const note = paymentInfo.note || 'Full Settlement';
    const destType = paymentInfo.destination?.type || 'cash';

    const settleTargetUpdate = (destType === 'cash' && remaining > 0 && credit.shopId) ? this.getLastUpdate(credit.shopId) : null;
    if (remaining > 0) {
      if (!Array.isArray(credit.payments)) credit.payments = [];
      const nowIso = new Date().toISOString();
      credit.payments.push({
        id: 'pay_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
        date: date,
        amount: remaining,
        note: note,
        cashier: cashier,
        destination: destType,
        // v71: lets the ledger treat this phone money as a cash inflow, not reload profit
        postedToDrawer: !!settleTargetUpdate,
        postedAt: settleTargetUpdate ? nowIso : ''
      });
    }

    credit.balanceDue = 0;
    credit.status = 'settled';
    credit.settledAt = credit.settledAt || new Date().toISOString();
    credit.updatedAt = new Date().toISOString();

    // 1. Lock settled state permanently (localStorage + IDB + Cloud registry) & save locally
    this._saveSettledDeviceCreditLock(strId, { settledAt: credit.settledAt, cashier, note }, !!paymentInfo.skipCloudSync);
    this.saveDeviceCredits(credits);

    // 2. Put funds into cash drawer if destination is cash
    if (settleTargetUpdate) {
      const lastUpdate = settleTargetUpdate;
      if (lastUpdate) {
        if (!lastUpdate.reload) lastUpdate.reload = {};
        lastUpdate.reload.cashInDrawer = (parseFloat(lastUpdate.reload.cashInDrawer) || 0) + remaining;
        lastUpdate.reload.total = (parseFloat(lastUpdate.reload.total) || 0) + remaining;
        lastUpdate.cashInDrawer = (parseFloat(lastUpdate.cashInDrawer) || 0) + remaining;
        lastUpdate.totalCapital = (parseFloat(lastUpdate.totalCapital) || 0) + remaining;

        const allUpdates = this.getUpdates(true);
        const idx = allUpdates.findIndex(u => u.id === lastUpdate.id);
        if (idx !== -1) {
          allUpdates[idx] = lastUpdate;
          this.saveUpdates(allUpdates);
          this._afterLedgerChange(credit.shopId);
          this._syncToFirebase('payment_tracker_updates', lastUpdate.id, lastUpdate);
        }
      }
    }

    // 3. Immediately sync to cloud (unless caller awaits syncDeviceCreditToCloud explicitly)
    if (!paymentInfo.skipCloudSync) {
      const cleanRecord = this._buildCloudDeviceCreditPayload(credit);
      this._syncToFirebase('payment_tracker_updates', 'devcred_' + strId, cleanRecord);
      if (strId.startsWith('dc_')) {
        this._syncToFirebase('payment_tracker_updates', strId, cleanRecord);
      }
    }

    return credit;
  },

  async deleteDeviceCredit(id) {
    const strId = String(id || '').trim();
    if (!strId) return false;

    // 1. Blacklist ID in permanent local + IDB tombstone store
    this._saveDeletedId('device_credit', strId, true);

    // 2. Filter local array cleanly and persist
    const credits = this.getDeviceCredits();
    const filtered = credits.filter(c => c && c.id !== strId && !this._isIdDeleted('device_credit', c.id));
    this.saveDeviceCredits(filtered);

    // 3. Write permanent Cloud soft-delete tombstone (DO NOT hard-delete the tombstone itself so peer terminals never resurrect it!)
    const bareDev = strId.replace(/^(devcred_|dc_)+/, '');
    const tombstone = {
      id: strId,
      deleted: true,
      deletedAt: new Date().toISOString(),
      docType: 'device_credit'
    };

    const ops = [this._syncDeviceCreditTombstonesToCloud()];
    if (window.FS) {
      // Overwrite canonical doc with tiny { deleted: true } tombstone (merge: false strips old fields cleanly)
      ops.push(
        window.FS.collection('payment_tracker_updates').doc('devcred_' + strId).set(tombstone).catch(() => {})
      );
      if (bareDev && bareDev.length >= 4 && ('devcred_dc_' + bareDev) !== ('devcred_' + strId)) {
        ops.push(window.FS.collection('payment_tracker_updates').doc('devcred_dc_' + bareDev).set(tombstone).catch(() => {}));
      }
      // Remove any legacy duplicate raw docId variants cleanly
      if (strId !== 'devcred_' + strId) {
        ops.push(window.FS.collection('payment_tracker_updates').doc(strId).delete().catch(() => {}));
      }
      if (bareDev && bareDev.length >= 4 && ('dc_' + bareDev) !== strId && ('dc_' + bareDev) !== ('devcred_' + strId)) {
        ops.push(window.FS.collection('payment_tracker_updates').doc('dc_' + bareDev).delete().catch(() => {}));
      }
    }

    await Promise.allSettled(ops);
    return true;
  },

  getDeviceCreditStats(shopId = null) {
    const credits = this.getDeviceCredits(shopId);
    const today = this.getTodayDate();

    let totalAgreements = credits.length;
    let totalLoanValue = 0;
    let totalCollected = 0;
    let totalOutstanding = 0;
    let activeCount = 0;
    let dueTodayCount = 0;
    let overdueCount = 0;
    let settledCount = 0;

    credits.forEach(c => {
      // v71: values synced from older versions can be strings ("45000") -> always parse
      const price = parseFloat(c.totalPrice) || 0;
      const bal = parseFloat(c.balanceDue) || 0;
      totalLoanValue += price;
      const paid = (parseFloat(c.downPayment) || 0) + (c.payments || []).reduce((s, p) => s + (parseFloat(p.amount) || 0), 0);
      totalCollected += paid;
      totalOutstanding += bal;

      if (bal <= 0.01 || c.status === 'settled') {
        settledCount++;
      } else {
        activeCount++;
        if (c.dueDate) {
          if (c.dueDate === today) {
            dueTodayCount++;
          } else if (c.dueDate < today) {
            overdueCount++;
          }
        }
      }
    });

    return {
      totalAgreements,
      totalLoanValue,
      totalCollected,
      totalOutstanding,
      activeCount,
      dueTodayCount,
      overdueCount,
      settledCount
    };
  },

  getDueDeviceCredits(shopId = null) {
    const credits = this.getDeviceCredits(shopId);
    const today = this.getTodayDate();
    return credits.filter(c => {
      if (c.balanceDue <= 0.01 || c.status === 'settled') return false;
      return c.dueDate && c.dueDate <= today;
    }).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  },

  // ================================================================
  // REP DIRECTORY & CONTACTS (SAVED REPS FOR 1-TAP SELECTION)
  // ================================================================
  getSavedReps() {
    try {
      const explicit = this._getStorage(this.SAVED_REPS_KEY, []) || [];
      const repMap = new Map();

      // First add explicitly saved reps
      explicit.forEach(r => {
        if (r && r.name && r.name.trim()) {
          const key = (r.name.trim() + '___' + (r.network || '')).toLowerCase();
          repMap.set(key, {
            name: r.name.trim(),
            phone: (r.phone || '').trim(),
            network: r.network || 'Dialog',
            updatedAt: r.updatedAt || ''
          });
        }
      });

      // Also merge past reps from credit/purchase transaction history
      const credits = this.getRepCredits(null, true);
      credits.forEach(c => {
        if (c && c.repName && c.repName.trim()) {
          const key = (c.repName.trim() + '___' + (c.network || '')).toLowerCase();
          if (!repMap.has(key)) {
            repMap.set(key, {
              name: c.repName.trim(),
              phone: (c.repPhone || '').trim(),
              network: c.network || 'Dialog',
              updatedAt: c.timestamp || ''
            });
          } else {
            const cur = repMap.get(key);
            if (!cur.phone && c.repPhone) {
              cur.phone = c.repPhone.trim();
            }
          }
        }
      });

      const list = Array.from(repMap.values());
      list.sort((a, b) => a.name.localeCompare(b.name));
      return list;
    } catch (e) {
      console.warn('Error reading saved reps:', e);
      return [];
    }
  },

  saveRepContact(rep) {
    if (!rep || !rep.name || !rep.name.trim()) return;
    try {
      const currentList = this.getSavedReps();
      const normName = rep.name.trim();
      const normNet = rep.network || 'Dialog';
      const key = (normName + '___' + normNet).toLowerCase();

      const idx = currentList.findIndex(r => (r.name + '___' + (r.network || '')).toLowerCase() === key);
      const entry = {
        name: normName,
        phone: (rep.phone || '').trim(),
        network: normNet,
        updatedAt: new Date().toISOString()
      };

      if (idx >= 0) {
        currentList[idx] = { ...currentList[idx], ...entry };
      } else {
        currentList.push(entry);
      }

      this._dualSave(this.SAVED_REPS_KEY, currentList);
      this._syncToFirebase('saved_reps', normName.replace(/[^a-zA-Z0-9]/g, '_'), entry);
    } catch (e) {
      console.warn('Error saving rep contact:', e);
    }
  },

  deleteSavedRep(name, network) {
    try {
      let list = this.getSavedReps();
      const key = (name.trim() + '___' + (network || '')).toLowerCase();
      list = list.filter(r => (r.name + '___' + (r.network || '')).toLowerCase() !== key);
      this._dualSave(this.SAVED_REPS_KEY, list);
      return true;
    } catch (e) {
      return false;
    }
  },

  // ================================================================
  // REP RELOAD CREDITS & CASH PURCHASES
  // ================================================================
  getRepCredits(shopId = null, includeSettled = true) {
    try {
      let list = (this._getStorage(this.REP_CREDITS_KEY, []) || []).filter(r => r && !r.deleted);
      if (shopId && shopId !== 'all') {
        const isMain = this.isMainShop(shopId);
        list = list.filter(r => r.shopId === shopId || (isMain && !r.shopId));
      }
      if (!includeSettled) list = list.filter(r => r.status === 'pending');
      return list.sort((a, b) => new Date(b.timestamp || b.takenDate) - new Date(a.timestamp || a.takenDate));
    } catch (e) {
      return [];
    }
  },

  saveRepCredits(list) {
    this._dualSave(this.REP_CREDITS_KEY, list);
  },

  addRepCredit(data) {
    const list = this.getRepCredits(null, true);
    const now = new Date();
    const purchaseType = data.purchaseType || (data.status === 'settled' ? 'cash' : 'credit'); // 'cash' or 'credit'
    const isCash = purchaseType === 'cash';
    const creditDays = isCash ? 0 : (parseInt(data.creditDays, 10) || 3);
    const takenDate = data.takenDate || this.getTodayDate();
    
    // Auto calculate due date if missing
    let dueDate = data.dueDate;
    if (isCash) {
      dueDate = takenDate;
    } else if (!dueDate) {
      const d = new Date(takenDate);
      d.setDate(d.getDate() + creditDays);
      const year = d.getFullYear();
      const month = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      dueDate = `${year}-${month}-${day}`;
    }

    const item = {
      id: 'repcred_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
      shopId: data.shopId,
      network: data.network || 'Dialog',
      repName: (data.repName || 'Distributor Rep').trim(),
      repPhone: (data.repPhone || '').trim(),
      amount: parseFloat(data.amount) || 0,
      takenDate: takenDate,
      dueDate: dueDate,
      creditDays: creditDays,
      purchaseType: purchaseType, // 'cash' or 'credit'
      addToSimBalance: !isCash && !!data.addToSimBalance, // v71: needed by the ledger engine
      status: isCash ? 'settled' : (data.status || 'pending'), // 'pending' or 'settled'
      paidAmount: isCash ? (parseFloat(data.amount) || 0) : (parseFloat(data.paidAmount) || 0),
      paidDate: isCash ? takenDate : (data.paidDate || ''),
      paidFrom: isCash ? (data.paidFrom || 'cash') : (data.paidFrom || ''),
      settledBy: data.settledBy || '',
      settledNotes: data.settledNotes || (isCash ? 'Direct Cash Purchase from Rep' : ''),
      notes: (data.notes || '').trim(),
      timestamp: data.timestamp || now.toISOString(),
      docType: 'rep_credit'
    };

    list.unshift(item);
    this.saveRepCredits(list);
    this._syncToFirebase('payment_tracker_updates', item.id, item);

    // Auto-save Rep into contact directory for future dropdown selection
    this.saveRepContact({
      name: item.repName,
      phone: item.repPhone,
      network: item.network
    });

    // v76: a cash purchase from the Rep is paid from the drawer and the same amount lands on the SIM.
    // It is a transfer (cash -X, SIM +X), never a profit and never an expense.
    if (isCash && data.recordDrawerExpense && item.shopId && item.amount > 0) {
      try {
        const u = this.getLastUpdate(item.shopId);
        const amt = item.amount;
        const simKey = (item.network || 'dialog').toLowerCase().trim();
        const cashNow = u ? (parseFloat(u.reload?.cashInDrawer ?? u.cashInDrawer) || 0) : 0;
        if (u && cashNow >= amt) {
          this._adjustUpdateBalance(u, 'cash', -amt);
          this._adjustUpdateBalance(u, simKey, amt);
          item.transferUpdateId = u.id;
          item.transferSimKey = simKey;
          const l2 = this.getRepCredits(null, true);
          const i2 = l2.findIndex(r => r.id === item.id);
          if (i2 !== -1) { l2[i2] = item; this.saveRepCredits(l2); }
          this._syncToFirebase('payment_tracker_updates', item.id, item);
          this._saveAdjustedUpdate(u, item.shopId);
        }
      } catch (err) {
        console.warn('Could not post rep cash transfer:', err);
      }
    }

    // If Credit purchase and user opted to add immediately to active SIM balance
    if (!isCash && data.addToSimBalance && item.shopId && item.amount > 0) {
      const lastUpdate = this.getLastUpdate(item.shopId);
      if (lastUpdate) {
        const amt = parseFloat(item.amount) || 0;
        const simKey = (item.network || 'dialog').toLowerCase().trim();
        if (!lastUpdate.reload) lastUpdate.reload = {};
        lastUpdate.reload[simKey] = (parseFloat(lastUpdate.reload[simKey]) || 0) + amt;
        lastUpdate.reload.simTotal = (parseFloat(lastUpdate.reload.simTotal) || 0) + amt;
        lastUpdate.reload.total = (parseFloat(lastUpdate.reload.total) || 0) + amt;
        lastUpdate.simTotal = (parseFloat(lastUpdate.simTotal) || 0) + amt;
        lastUpdate.reloadTotal = (parseFloat(lastUpdate.reloadTotal) || 0) + amt;
        lastUpdate.totalCapital = (parseFloat(lastUpdate.totalCapital) || 0) + amt;
        const allUpdates = this.getUpdates(true);
        const idx = allUpdates.findIndex(u => u.id === lastUpdate.id);
        if (idx !== -1) {
          allUpdates[idx] = lastUpdate;
          this.saveUpdates(allUpdates);
          this._afterLedgerChange(item.shopId);
          this._syncToFirebase('payment_tracker_updates', lastUpdate.id, lastUpdate);
        }
      }
    }

    // v71: the ledger engine decides which update carries the liability:
    // added to SIM now -> last update; not added -> the next update (when staff count the SIM)
    if (item.shopId) {
      this._afterLedgerChange(item.shopId);
    }

    return item;
  },

  settleRepCredit(id, settlement = {}) {
    const list = this.getRepCredits(null, true);
    const item = list.find(r => r.id === id);
    if (!item) return false;

    const fullAmt = parseFloat(item.amount) || 0;
    let paidAmt = parseFloat(settlement.paidAmount);
    if (!(paidAmt > 0)) paidAmt = fullAmt;
    if (paidAmt > fullAmt) paidAmt = fullAmt;
    paidAmt = Math.round(paidAmt * 100) / 100;
    const paidFrom = settlement.paidFrom || 'cash';

    // v77: a part payment settles only the part that was paid; the rest stays pending
    // as its own record (same taken date / due date), so nothing owed to the Rep disappears.
    let remainder = null;
    if (fullAmt - paidAmt > 0.009) {
      remainder = this._makeRepRemainder(item, fullAmt - paidAmt);
      item.originalAmount = item.originalAmount || fullAmt;
      item.amount = paidAmt;
      item.balanceRecordId = remainder.id;
    }

    item.status = 'settled';
    item.paidAmount = paidAmt;
    item.paidDate = settlement.paidDate || this.getTodayDate();
    item.paidFrom = paidFrom;
    if (settlement.bankName) item.paidBankName = settlement.bankName;
    item.settledBy = settlement.settledBy || '';
    item.settledNotes = (settlement.notes || '').trim();
    item.settledAt = new Date().toISOString();
    item.docType = 'rep_credit';
    delete item.postedToBalance;

    // Take the payment out of the last saved count. v77: only when that count holds enough;
    // otherwise the payment is counted at the next update (no false profit + loss pair).
    if (item.shopId && paidFrom !== 'none' && paidAmt > 0) {
      const u = this.getLastUpdate(item.shopId);
      const target = paidFrom === 'cash' ? 'cash'
        : paidFrom === 'bank' ? ((settlement.bankName || '').trim() ? 'bank:' + settlement.bankName.trim().toLowerCase() : 'bank')
        : null;
      if (u && target && this._canPost(u, target, paidAmt) && this._adjustUpdateBalance(u, target, -paidAmt)) {
        const all = this.getUpdates(true);
        const i = all.findIndex(x => x.id === u.id);
        if (i !== -1) { all[i] = u; this.saveUpdates(all); }
        this._syncToFirebase('payment_tracker_updates', u.id, u);
      } else {
        item.postedToBalance = false;
      }
    }

    if (remainder) {
      const idx = list.findIndex(r => r.id === item.id);
      list.splice(idx + 1, 0, remainder);
    }
    this.saveRepCredits(list);
    this._syncToFirebase('payment_tracker_updates', item.id, item);
    if (remainder) this._syncToFirebase('payment_tracker_updates', remainder.id, remainder);
    if (item.shopId) this._afterLedgerChange(item.shopId);
    return item;
  },

  // v77: the still-owed part of a Rep credit, as a pending record from the same start time
  _makeRepRemainder(item, amt) {
    const r = JSON.parse(JSON.stringify(item));
    ['settledAt', 'postedToBalance', 'paidBankName', 'balanceRecordId', 'originalAmount', 'partialReviewed'].forEach(k => delete r[k]);
    r.id = 'repcred_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5);
    r.amount = Math.round(amt * 100) / 100;
    r.status = 'pending';
    r.paidAmount = 0;
    r.paidDate = '';
    r.paidFrom = '';
    r.settledBy = '';
    r.settledNotes = '';
    r.parentId = item.id;
    r.notes = ((item.notes || '') + (item.notes ? ' · ' : '') + 'Balance (ඉතිරිය)').trim();
    r.docType = 'rep_credit';
    return r;
  },

  // v77: settled Rep credits from before v77 where less than the full amount was paid
  getPartialRepCredits(shopId = null) {
    return (this.getRepCredits(shopId, true) || []).filter(r => r && !r.deleted &&
      r.status === 'settled' && r.purchaseType !== 'cash' && !r.balanceRecordId && !r.partialReviewed &&
      (parseFloat(r.paidAmount) || 0) > 0 && (parseFloat(r.amount) || 0) - (parseFloat(r.paidAmount) || 0) > 0.009);
  },

  // v77: user confirms the rest is still owed -> make it pending again (nothing is deleted)
  restoreRepCreditBalance(id) {
    const list = this.getRepCredits(null, true);
    const item = list.find(r => r.id === id);
    if (!item) return null;
    const full = parseFloat(item.amount) || 0;
    const paid = parseFloat(item.paidAmount) || 0;
    if (!(full - paid > 0.009) || item.balanceRecordId) return null;
    const rem = this._makeRepRemainder(item, full - paid);
    item.originalAmount = full;
    item.amount = paid;
    item.balanceRecordId = rem.id;
    list.splice(list.findIndex(r => r.id === id) + 1, 0, rem);
    this.saveRepCredits(list);
    this._syncToFirebase('payment_tracker_updates', item.id, item);
    this._syncToFirebase('payment_tracker_updates', rem.id, rem);
    if (item.shopId) this._afterLedgerChange(item.shopId);
    return rem;
  },

  // v77: user confirms the rest was paid (record stays exactly as it was)
  markRepPartialReviewed(id) {
    const list = this.getRepCredits(null, true);
    const item = list.find(r => r.id === id);
    if (!item) return false;
    item.partialReviewed = true;
    this.saveRepCredits(list);
    this._syncToFirebase('payment_tracker_updates', item.id, item);
    return true;
  },

  deleteRepCredit(id) {
    let list = this.getRepCredits(null, true);
    const target = list.find(r => r.id === id);
    list = list.filter(r => r.id !== id);
    this.saveRepCredits(list);
    this._syncToFirebase('payment_tracker_updates', id, { id, deleted: true, deletedAt: new Date().toISOString() });
    if (target && target.purchaseType === 'cash' && target.transferUpdateId) {
      this._reverseRepTransfer(target.shopId, target.transferUpdateId, target.transferSimKey, parseFloat(target.amount) || 0, target.timestamp);
    }
    if (target && target.shopId) {
      this._afterLedgerChange(target.shopId);
    }
    return true;
  },

  getRepCreditsStats(shopId = null) {
    const list = this.getRepCredits(shopId, true);
    const today = this.getTodayDate();
    let totalPending = 0;
    let pendingCount = 0;
    let dueTodayCount = 0;
    let overdueCount = 0;
    let totalSettled = 0;
    let settledCount = 0;
    let totalCashPurchases = 0;
    let cashCount = 0;
    const byNetwork = { Dialog: 0, Mobitel: 0, Airtel: 0, Hutch: 0, EzCash: 0, Other: 0 };

    list.forEach(r => {
      const amt = parseFloat(r.amount) || 0;
      const isCash = r.purchaseType === 'cash' || (r.status === 'settled' && r.paidFrom === 'cash' && !r.dueDate);
      if (isCash) {
        totalCashPurchases += amt;
        cashCount++;
      }

      if (r.status === 'pending') {
        totalPending += amt;
        pendingCount++;
        const net = r.network || 'Other';
        if (byNetwork[net] !== undefined) byNetwork[net] += amt;
        else byNetwork.Other = (byNetwork.Other || 0) + amt;

        if (r.dueDate) {
          if (r.dueDate === today) dueTodayCount++;
          else if (r.dueDate < today) overdueCount++;
        }
      } else if (r.status === 'settled') {
        totalSettled += (parseFloat(r.paidAmount || amt) || 0);
        settledCount++;
      }
    });

    return { totalPending, pendingCount, dueTodayCount, overdueCount, totalSettled, settledCount, totalCashPurchases, cashCount, byNetwork };
  },

    // Export all data
  exportData() {
    return JSON.stringify({
      shops: this.getShops(),
      updates: this.getUpdates(),
      credits: this.getCredits(null, true),
      routerExpenses: this.getRouterExpenses(null),
      distributorTopups: this.getDistributorTopups(null),
      branchBills: this.getBranchBills(null),
      shifts: this.getShifts(null),
      expenses: this._allExpenses(null),
      repCredits: this.getRepCredits(null, true),
      savedReps: this.getSavedReps(),
      deviceCredits: this.getDeviceCredits(null),
      employees: this.getEmployees(),
      inventory: this.getInventory(null),
      activeShopId: this.getActiveShopId(),
      exportedAt: new Date().toISOString(),
      version: '58.0'
    }, null, 2);
  },

  // Import data
  importData(jsonString) {
    try {
      const data = JSON.parse(jsonString);
      if (data.shops) this.saveShops(data.shops);
      if (data.updates) this.saveUpdates(data.updates);
      if (data.credits) this.saveCredits(data.credits);
      if (data.routerExpenses) this.saveRouterExpenses(data.routerExpenses);
      if (data.distributorTopups) this.saveDistributorTopups(data.distributorTopups);
      if (data.branchBills) this.saveBranchBills(data.branchBills);
      if (data.shifts) this.saveShifts(data.shifts);
      if (data.expenses) this.saveExpenses(data.expenses);
      if (data.repCredits) this.saveRepCredits(data.repCredits);
      if (data.savedReps && Array.isArray(data.savedReps)) {
        this._dualSave(this.SAVED_REPS_KEY, data.savedReps);
      }
      if (data.deviceCredits) this.saveDeviceCredits(data.deviceCredits);
      if (data.employees && Array.isArray(data.employees)) {
        this._dualSave(this.EMPLOYEES_KEY, data.employees);
      }
      if (data.inventory && Array.isArray(data.inventory)) {
        this.saveInventory(data.inventory);
      }
      if (data.activeShopId) this.setActiveShop(data.activeShopId);
      return true;
    } catch (e) {
      console.error('Import failed:', e);
      return false;
    }
  },

  // ---- Bank Deposits & Cash Outs ----
  // ---- v77: Dialog Lesi Pay bills paid by the main hub for a branch ----
  getBranchBills(shopId = null) {
    let list = (this._getStorage(this.BRANCH_BILLS_KEY, []) || []).filter(b => b && !b.deleted);
    if (shopId && shopId !== 'all') list = list.filter(b => b.hubShopId === shopId || b.branchShopId === shopId);
    return list.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
  },

  saveBranchBills(list) {
    this._dualSave(this.BRANCH_BILLS_KEY, list);
  },

  _syncBranchBill(b) {
    const bare = String(b.id).replace(/^bbill_/, '');
    this._syncToFirebase('payment_tracker_updates', 'inv_bbill_' + bare, { ...b, docType: 'branch_bill' });
  },

  addBranchBill(data) {
    const amount = Math.round((parseFloat(data.amount) || 0) * 100) / 100;
    const hub = data.hubShopId || (this.getMainShop() ? this.getMainShop().id : null);
    if (!hub || !data.branchShopId || data.branchShopId === hub || amount <= 0) return null;
    const now = new Date();
    const item = {
      id: 'bbill_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
      hubShopId: hub,
      branchShopId: data.branchShopId,
      amount,
      billType: (data.billType || '').trim(),
      account: (data.account || '').trim(),
      customerName: (data.customerName || '').trim(),
      note: (data.note || '').trim(),
      enteredBy: (data.enteredBy || '').trim(),
      date: data.date || this.getTodayDate(),
      timestamp: data.timestamp || now.toISOString(),
      status: 'pending',
      docType: 'branch_bill'
    };
    const all = this._getStorage(this.BRANCH_BILLS_KEY, []) || [];
    all.unshift(item);
    this.saveBranchBills(all);
    this._syncBranchBill(item);
    this._afterLedgerChange(item.hubShopId);
    this._afterLedgerChange(item.branchShopId);
    return item;
  },

  // Money for these bills reached the main hub (cash in hand, or CDM into its bank account)
  receiveBranchBills(ids, info = {}) {
    const set = new Set(Array.isArray(ids) ? ids : [ids]);
    const all = this._getStorage(this.BRANCH_BILLS_KEY, []) || [];
    const nowIso = new Date().toISOString();
    const shops = new Set();
    let count = 0;
    all.forEach(b => {
      if (!b || b.deleted || !set.has(b.id) || b.status === 'received') return;
      b.status = 'received';
      b.receivedAt = nowIso;
      b.receivedDate = info.date || this.getTodayDate();
      b.receivedTo = info.receivedTo || 'cash';
      b.receivedBy = (info.receivedBy || '').trim();
      b.receivedNote = (info.note || '').trim();
      this._syncBranchBill(b);
      shops.add(b.hubShopId); shops.add(b.branchShopId);
      count++;
    });
    if (count) {
      this.saveBranchBills(all);
      shops.forEach(id => this._afterLedgerChange(id));
    }
    return count;
  },

  deleteBranchBill(id) {
    const all = this._getStorage(this.BRANCH_BILLS_KEY, []) || [];
    const t = all.find(b => b && b.id === id);
    if (!t) return false;
    const idx = all.indexOf(t);
    all[idx] = { id, deleted: true, deletedAt: new Date().toISOString() };
    this.saveBranchBills(all);
    this._syncBranchBill({ id, deleted: true, deletedAt: all[idx].deletedAt });
    this._afterLedgerChange(t.hubShopId);
    this._afterLedgerChange(t.branchShopId);
    return true;
  },

  // Pending totals: per branch (to receive at the hub) and per shop
  getBranchBillSummary(shopId = null) {
    const pending = this.getBranchBills(null).filter(b => b.status !== 'received');
    const byBranch = {};
    let toReceive = 0, toHandOver = 0;
    pending.forEach(b => {
      const amt = parseFloat(b.amount) || 0;
      if (!byBranch[b.branchShopId]) byBranch[b.branchShopId] = { amount: 0, count: 0 };
      byBranch[b.branchShopId].amount += amt;
      byBranch[b.branchShopId].count++;
      if (!shopId || b.hubShopId === shopId) toReceive += amt;
      if (!shopId || b.branchShopId === shopId) toHandOver += amt;
    });
    return { byBranch, toReceive, toHandOver, pendingCount: pending.length };
  },

  getBankTransactions(shopId = null, date = null) {
    let list = (this._getStorage(this.BANK_TRANSACTIONS_KEY, []) || []).filter(t => t && !t.deleted);
    if (shopId && shopId !== 'all') {
      const isMain = this.isMainShop(shopId);
      list = list.filter(t => t.shopId === shopId || (isMain && (!t.shopId || t.shopId === 'main')));
    }
    if (date) list = list.filter(t => t.date === date);
    return list.sort((a, b) => new Date(b.timestamp || b.date) - new Date(a.timestamp || a.date));
  },

  saveBankTransactions(list) {
    this._dualSave(this.BANK_TRANSACTIONS_KEY, list);
  },

  addBankTransaction(data) {
    const list = this.getBankTransactions(null);
    const now = new Date();
    const id = data.id || ('btx_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5));
    const item = {
      id: id,
      shopId: data.shopId,
      type: data.type || 'deposit', // 'deposit', 'handover', or 'cashout'
      bank: (data.bank || '').trim(),
      amount: parseFloat(data.amount) || 0,
      sentAmount: parseFloat(data.sentAmount) || (parseFloat(data.amount) || 0),
      returnAmount: parseFloat(data.returnAmount) || 0,
      handoverTo: (data.handoverTo || '').trim(), // e.g. Owner name, Collector name
      depositedBy: (data.depositedBy || '').trim(), // e.g. Cashier / Staff name
      receiptPhoto: data.receiptPhoto || '', // compressed slip/receipt base64 (<35KB)
      receiptPhotoSize: data.receiptPhotoSize || '',
      date: data.date || this.getTodayDate(),
      time: data.time || now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      note: (data.note || '').trim(),
      timestamp: data.timestamp || now.toISOString(),
      docType: 'bank_transaction'
    };
    list.unshift(item);
    this.saveBankTransactions(list);
    this._syncToFirebase('payment_tracker_updates', item.id, item);
    return item;
  },

  deleteBankTransaction(id) {
    let list = this.getBankTransactions(null);
    list = list.filter(t => t.id !== id);
    this.saveBankTransactions(list);
    this._syncToFirebase('payment_tracker_updates', id, { id, deleted: true, deletedAt: new Date().toISOString() });
    return true;
  },

  // ---- Employee Management & Suggestions ----
  getEmployees() {
    let list = this._getStorage(this.EMPLOYEES_KEY, null);
    if (!list || !Array.isArray(list) || list.length === 0) {
      const harvested = new Map();
      harvested.set('HR GOMAS', { name: 'HR GOMAS', role: 'OWNER' });
      harvested.set('S S W MUNASINGHA', { name: 'S S W MUNASINGHA', role: 'STAFF' });
      harvested.set('Thulsi thathsara', { name: 'Thulsi thathsara', role: 'Cashier' });
      harvested.set('Kasun', { name: 'Kasun', role: 'Staff' });

      try {
        const updates = this.getUpdates();
        updates.forEach(u => {
          if (u.empName && typeof u.empName === 'string' && u.empName.trim()) {
            const n = u.empName.trim();
            if (!harvested.has(n)) {
              harvested.set(n, { name: n, role: u.jobRole || 'Staff' });
            }
          }
        });
      } catch (e) {}

      try {
        const shifts = this.getShifts(null);
        shifts.forEach(s => {
          const c = (s.cashier || s.cashierName || '').trim();
          if (c && !harvested.has(c)) {
            harvested.set(c, { name: c, role: 'Cashier' });
          }
        });
      } catch (e) {}

      list = Array.from(harvested.values());
      this._dualSave(this.EMPLOYEES_KEY, list);
    }
    return list;
  },

  saveEmployee(name, role) {
    if (!name || typeof name !== 'string' || !name.trim()) return;
    const cleanName = name.trim();
    const cleanRole = (role || 'Staff').trim();
    let list = this.getEmployees();
    const idx = list.findIndex(e => e.name.toLowerCase() === cleanName.toLowerCase());
    if (idx >= 0) {
      if (cleanRole && (!list[idx].role || list[idx].role === 'Staff' || list[idx].role === '')) {
        list[idx].role = cleanRole;
      }
    } else {
      list.push({ name: cleanName, role: cleanRole });
    }
    this._dualSave(this.EMPLOYEES_KEY, list);
    const empDocId = 'emp_' + cleanName.replace(/[^a-zA-Z0-9_-]/g, '_').toLowerCase();
    this._syncToFirebase('payment_tracker_updates', empDocId, {
      id: empDocId,
      docType: 'employee',
      name: cleanName,
      role: cleanRole,
      updatedAt: new Date().toISOString()
    }).catch(() => {});
  },

  // ---- Master / Admin PIN Security (Default: 1234) ----
  getAdminPin() {
    try {
      const stored = localStorage.getItem('spt_admin_pin_v1');
      return stored && stored.trim() ? stored.trim() : '1234';
    } catch (e) {
      return '1234';
    }
  },

  setAdminPin(newPin) {
    if (!newPin || typeof newPin !== 'string') return false;
    const clean = newPin.trim();
    if (clean.length < 4) return false;
    try {
      localStorage.setItem('spt_admin_pin_v1', clean);
      this._dualSave('spt_admin_pin_v1', clean);
      return true;
    } catch (e) {
      return false;
    }
  },

  // ==========================================
  // PHASE 4: MULTI-BRANCH STOCK & INVENTORY
  // ==========================================
  getInventory(shopId = null, filterStatus = null) {
    let list = this._getStorage(this.INVENTORY_KEY, []);
    if (shopId && shopId !== 'all') {
      const isMain = this.isMainShop(shopId);
      list = list.filter(item => item.shopId === shopId || (isMain && (!item.shopId || item.shopId === 'main')));
    }
    if (filterStatus && filterStatus !== 'all') {
      list = list.filter(item => item.status === filterStatus);
    }
    return list.sort((a, b) => new Date(b.dateAdded || b.createdAt || 0) - new Date(a.dateAdded || a.createdAt || 0));
  },

  getInventoryItem(id) {
    return this.getInventory(null).find(item => item.id === id) || null;
  },

  findInventoryItemByImei(imei) {
    if (!imei) return null;
    const cleanImei = String(imei).trim().toLowerCase();
    return this.getInventory(null).find(item => 
      (item.imei && String(item.imei).trim().toLowerCase() === cleanImei) || 
      (item.imei2 && String(item.imei2).trim().toLowerCase() === cleanImei) ||
      (item.barcode && String(item.barcode).trim().toLowerCase() === cleanImei)
    ) || null;
  },

  saveInventory(list) {
    this._dualSave(this.INVENTORY_KEY, list);
  },

  saveInventoryItem(itemData) {
    const list = this.getInventory(null);
    const isEdit = !!itemData.id;
    let item;

    if (isEdit) {
      const idx = list.findIndex(i => i.id === itemData.id);
      if (idx !== -1) {
        item = {
          ...list[idx],
          ...itemData,
          costPrice: parseFloat(itemData.costPrice) || 0,
          sellingPrice: parseFloat(itemData.sellingPrice) || 0,
          quantity: parseInt(itemData.quantity) || 1,
          updatedAt: new Date().toISOString()
        };
        list[idx] = item;
      } else {
        item = {
          ...itemData,
          id: itemData.id || 'inv_' + Date.now(),
          costPrice: parseFloat(itemData.costPrice) || 0,
          sellingPrice: parseFloat(itemData.sellingPrice) || 0,
          quantity: parseInt(itemData.quantity) || 1,
          dateAdded: itemData.dateAdded || this.getTodayDate(),
          createdAt: new Date().toISOString()
        };
        list.unshift(item);
      }
    } else {
      item = {
        ...itemData,
        id: 'inv_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
        costPrice: parseFloat(itemData.costPrice) || 0,
        sellingPrice: parseFloat(itemData.sellingPrice) || 0,
        quantity: parseInt(itemData.quantity) || 1,
        dateAdded: itemData.dateAdded || this.getTodayDate(),
        status: itemData.status || 'in_stock',
        transferHistory: itemData.transferHistory || [],
        createdAt: new Date().toISOString()
      };
      list.unshift(item);
    }

    this.saveInventory(list);
    this._syncToFirebase('payment_tracker_updates', 'inv_' + item.id, { ...item, docType: 'inventory_item' });
    return item;
  },

  deleteInventoryItem(id) {
    const list = this.getInventory(null);
    const filtered = list.filter(i => i.id !== id);
    this.saveInventory(filtered);
    this._deleteFromFirebase('payment_tracker_updates', 'inv_' + id);
    return true;
  },

  transferInventoryItem(id, toShopId, transferredBy = '', note = '') {
    const list = this.getInventory(null);
    const item = list.find(i => i.id === id);
    if (!item) return null;

    const fromShopId = item.shopId;
    if (fromShopId === toShopId) return item;

    if (!Array.isArray(item.transferHistory)) item.transferHistory = [];
    item.transferHistory.push({
      fromShopId,
      toShopId,
      date: this.getTodayDate(),
      timestamp: new Date().toISOString(),
      transferredBy,
      note
    });

    item.shopId = toShopId;
    item.updatedAt = new Date().toISOString();

    this.saveInventory(list);
    this._syncToFirebase('payment_tracker_updates', 'inv_' + item.id, { ...item, docType: 'inventory_item' });
    return item;
  },

  updateInventoryItemStatus(id, newStatus, extra = {}) {
    const list = this.getInventory(null);
    const item = list.find(i => i.id === id);
    if (!item) return null;

    item.status = newStatus;
    Object.assign(item, extra);
    item.updatedAt = new Date().toISOString();

    this.saveInventory(list);
    this._syncToFirebase('payment_tracker_updates', 'inv_' + item.id, { ...item, docType: 'inventory_item' });
    return item;
  },

  getInventoryStats(shopId = null) {
    const items = this.getInventory(shopId);
    const inStock = items.filter(i => i.status === 'in_stock' || !i.status);
    const sold = items.filter(i => i.status === 'sold_cash' || i.status === 'sold');
    const deviceCredit = items.filter(i => i.status === 'device_credit');
    const transferred = items.filter(i => i.status === 'transferred');

    const totalInStock = inStock.reduce((sum, i) => sum + (parseInt(i.quantity) || 1), 0);
    const totalCostValue = inStock.reduce((sum, i) => sum + ((parseFloat(i.costPrice) || 0) * (parseInt(i.quantity) || 1)), 0);
    const totalSellingValue = inStock.reduce((sum, i) => sum + ((parseFloat(i.sellingPrice) || 0) * (parseInt(i.quantity) || 1)), 0);

    const smartphonesCount = inStock.filter(i => i.category === 'smartphone').length;
    const featurePhonesCount = inStock.filter(i => i.category === 'featurephone').length;
    const routersCount = inStock.filter(i => i.category === 'router').length;
    const accessoriesCount = inStock.filter(i => i.category === 'accessory' || i.category === 'sim').length;

    return {
      totalItems: items.length,
      totalInStock,
      totalCostValue,
      totalSellingValue,
      potentialProfit: Math.max(0, totalSellingValue - totalCostValue),
      smartphonesCount,
      featurePhonesCount,
      routersCount,
      accessoriesCount,
      soldCount: sold.length,
      deviceCreditCount: deviceCredit.length,
      transferredCount: transferred.length
    };
  }

};
