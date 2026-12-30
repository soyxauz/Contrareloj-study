/**
 * Utilidades para la normalizacion y saneamiento de claves de almacenamiento (LocalStorage e IndexedDB).
 * Previene la anidacion recursiva de identificadores de usuario y asegura acceso O(1) con claves canonicas.
 */

/**
 * Extrae y normaliza el kitId canonico eliminando cualquier prefijo repetido o corrupto
 * como 'thea_ss_mem_', 'thea_fc_mem_', 'usr_g_..._', 'guest_', etc.
 */
export function extractCleanKitId(raw: string): string {
  if (!raw) return '';
  let s = String(raw).trim();
  s = s.replace(/^(?:thea_(?:ss|fc)_mem_|thea_revealed_q_)/, '');
  while (/^(?:usr_g_\d+_|usr_\d+_[a-zA-Z0-9]+_|usr_[a-zA-Z0-9_-]+?_|guest_)/.test(s)) {
    s = s.replace(/^(?:usr_g_\d+_|usr_\d+_[a-zA-Z0-9]+_|usr_[a-zA-Z0-9_-]+?_|guest_)/, '');
  }
  const kitMatch = s.match(/(kit-[a-zA-Z0-9_-]+)$/);
  if (kitMatch) return kitMatch[1];
  return s;
}

/**
 * Detecta si una clave de almacenamiento presenta anidamiento corrupto de identificadores de usuario.
 */
export function isCorruptedStorageKey(key: string): boolean {
  if (!key) return false;
  const isSS = key.startsWith('thea_ss_mem_');
  const isFC = key.startsWith('thea_fc_mem_');
  const isRQ = key.startsWith('thea_revealed_q_');
  if (!isSS && !isFC && !isRQ) return false;

  const rest = key.replace(/^(?:thea_(?:ss|fc)_mem_|thea_revealed_q_)/, '');
  if (
    rest.includes('_usr_') ||
    rest.includes('_guest_') ||
    (rest.match(/usr_/g) || []).length > 1 ||
    (rest.match(/guest_/g) || []).length > 1
  ) {
    return true;
  }
  return false;
}

/**
 * Determina si una clave de LocalStorage es vital para el sistema de sesión y configuración.
 * Solo estas claves esenciales están protegidas contra purga de cuota.
 */
export function isProtectedStorageKey(k: string): boolean {
  if (!k) return false;
  return (
    k === 'thea_auth_users' ||
    k === 'thea_auth_session' ||
    k === 'thea_gdrive_token' ||
    k === 'thea_gdrive_token_exp' ||
    k === 'thea_gdrive_refresh_token' ||
    k === 'thea_gdrive_has_refresh' ||
    k === 'thea_gdrive_client_id' ||
    k === 'thea_gdrive_profile' ||
    k === 'thea_gdrive_auth_type' ||
    k === 'thea_gdrive_last_sync' ||
    k === 'thea_theme' ||
    k === 'thea_theme_mode' ||
    k === 'thea_theme_mode_updated_at' ||
    k === 'thea_current_kit_id' ||
    k === 'thea_currentkit_id' ||
    k === 'thea_deleted_kit_ids' ||
    k === 'thea_deleted_kit_tombstones' ||
    k.startsWith('thea_deleted_materias_') ||
    k.startsWith('thea_drive_remote_watermark_') ||
    k.startsWith('thea_ollama_') ||
    k.startsWith('thea_groq_') ||
    k.startsWith('thea_grok_') ||
    k === 'contrareloj_gemini_api_key' ||
    k === 'thea_ai_settings' ||
    k.startsWith('thea_user_kits_index_') ||
    k === 'thea_guest_kits_index' ||
    k === 'thea_global_stats_snap_active' ||
    k.startsWith('thea_last_drive_sync_') ||
    k.startsWith('thea_custom_materias')
  );
}

/**
 * Purga de LocalStorage cualquier dato residual o legacy de kits o imágenes en Base64
 * que exceda límites o claves no críticas.
 * Los activos y kits completos residen de forma segura y permanente en IndexedDB y Google Drive,
 * por lo que LocalStorage solo debe almacenar índices y tokens de estado ultraligeros (<50KB).
 */
export function purgeOversizedLegacyDataFromLocalStorage(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const keysToRemove: string[] = [];
    const activeKitId = localStorage.getItem('thea_current_kit_id') || localStorage.getItem('thea_currentkit_id') || '';

    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k) continue;

      // La recuperación y la migración de kits eliminan su propia copia al confirmar el guardado.
      if (isCorruptedStorageKey(k) || k.startsWith('thea_user_kits_') ||
          k === 'thea_guest_kits' || k === 'thea_study_kits_v2') continue;

      // 3. Desalojar sesiones de kits no activos si contienen imágenes o exceden 6KB
      // Los datos completos están 100% preservados en IndexedDB
      if (k.startsWith('thea_ss_mem_') || k.startsWith('thea_fc_mem_')) {
        const cleanKitId = extractCleanKitId(k);
        const isCurrentKit = Boolean(activeKitId && cleanKitId && cleanKitId === activeKitId);
        const val = localStorage.getItem(k);
        if (val) {
          if (!isCurrentKit && (val.length > 6000 || val.includes('data:image/') || val.includes('data:application/pdf'))) {
            // Respaldar en IndexedDB ('TheaStorageDB' -> 'persistent_session') antes de desalojar de LocalStorage
            backupSessionToStorageDB(k, val, k);
            continue;
          }
        }
      }

      if (!k.startsWith('thea_') || isProtectedStorageKey(k) ||
          k.startsWith('thea_ss_mem_') || k.startsWith('thea_fc_mem_') || k.startsWith('thea_revealed_q_')) continue;

      // 4. Purgar cualquier dato no protegido que contenga imágenes base64, PDFs o cadenas masivas
      const val = localStorage.getItem(k);
      if (val && (val.includes('data:image/') || val.includes('data:application/pdf') || val.length > 15000)) {
        keysToRemove.push(k);
      }
    }

    // Ejecutar purga de claves pesadas no esenciales
    keysToRemove.forEach(k => {
      try {
        localStorage.removeItem(k);
      } catch {}
    });
  } catch {}
}

/**
 * Inspecciona LocalStorage una sola vez en el arranque de la aplicacion,
 * recupera el progreso que pudiera haber quedado en claves corruptas y las purga.
 */
export function recoverAndPurgeCorruptedKeys(): void {
  purgeOversizedLegacyDataFromLocalStorage();
  if (typeof localStorage === 'undefined') return;
  try {
    const keysToPurge: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && isCorruptedStorageKey(key)) {
        keysToPurge.push(key);
      }
    }

    for (const badKey of keysToPurge) {
      try {
        const val = localStorage.getItem(badKey);
        const canonicalKey = canonicalSessionKey(badKey);
        if (canonicalKey && val) backupSessionToStorageDB(canonicalKey, val, badKey);
      } catch {}
    }

    // Purgar también claves corruptas residuales dentro de IndexedDB ('TheaStorageDB' / 'persistent_session')
    purgeCorruptedKeysFromStorageDB();
  } catch {}
}

function getSessionFreshnessRank(val: any): number {
  if (!val || typeof val !== 'object') return 0;
  return Math.max(Number(val.lastUpdated) || 0, Number(val.updatedAt) || 0, Number(val.resetAt) || 0);
}

function openTheaStorageDB(onReady: (db: IDBDatabase) => void): void {
  if (typeof indexedDB === 'undefined') return;
  try {
    const req = indexedDB.open('TheaStorageDB', 2);
    req.onupgradeneeded = () => {
      try {
        const db = req.result;
        if (!db.objectStoreNames.contains('assets')) {
          db.createObjectStore('assets', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('persistent_session')) {
          db.createObjectStore('persistent_session', { keyPath: 'key' });
        }
      } catch {}
    };
    req.onsuccess = () => {
      const db = req.result;
      try {
        onReady(db);
      } catch {}
      setTimeout(() => {
        try { db.close(); } catch {}
      }, 2000);
    };
  } catch {}
}

function canonicalSessionKey(key: string): string | null {
  const prefix = key.match(/^(thea_(?:ss|fc)_mem_|thea_revealed_q_)/)?.[1];
  const id = extractCleanKitId(key);
  if (!prefix || !id) return null;
  const owner = key.slice(prefix.length).match(/^(usr_g_\d+|usr_\d+_[a-zA-Z0-9]+|usr_[a-zA-Z0-9_-]+?|guest)_(?=usr_|guest_|kit-)/)?.[1];
  return owner ? prefix + owner + '_' + id : null;
}

function backupSessionToStorageDB(targetKey: string, rawVal: string, sourceKey: string): void {
  openTheaStorageDB((db) => {
    if (!db.objectStoreNames.contains('persistent_session')) return;
    let value;
    try { value = JSON.parse(rawVal); } catch { return; }
    if (!value || typeof value !== 'object') return;
    const tx = db.transaction('persistent_session', 'readwrite');
    const store = tx.objectStore('persistent_session');
    const request = store.get(targetKey);
    let durable = false;
    request.onsuccess = () => {
      const existing = request.result?.value;
      if (!existing || getSessionFreshnessRank(value) > getSessionFreshnessRank(existing)) {
        store.put({ key: targetKey, value, updatedAt: Date.now() });
        durable = true;
      } else {
        durable = getSessionFreshnessRank(existing) > getSessionFreshnessRank(value) ||
          JSON.stringify(existing) === JSON.stringify(value);
      }
    };
    tx.oncomplete = () => {
      try {
        if (durable && localStorage.getItem(sourceKey) === rawVal) localStorage.removeItem(sourceKey);
      } catch { /* Se conserva el respaldo local. */ }
    };
  });
}

function purgeCorruptedKeysFromStorageDB(): void {
  openTheaStorageDB(db => {
    const name = 'persistent_session';
    if (!db.objectStoreNames.contains(name)) return;
    const scan = db.transaction(name, 'readonly').objectStore(name).getAllKeys();
    scan.onsuccess = () => {
      for (const key of scan.result) {
        if (typeof key !== 'string' || !isCorruptedStorageKey(key)) continue;
        const target = canonicalSessionKey(key);
        if (!target || target===key) continue;
        // Serializar por transacción para conservar la más reciente entre varias copias.
        const tx = db.transaction(name, 'readwrite');
        const store = tx.objectStore(name);
        const bad = store.get(key);
        const good = store.get(target);
        good.onsuccess = () => {
          const value = bad.result?.value;
          if (!value) return;
          const existing = good.result?.value;
          if (!existing || getSessionFreshnessRank(value)>getSessionFreshnessRank(existing)) {
            store.put({key:target, value, updatedAt:Date.now()});
          } else if (getSessionFreshnessRank(value) === getSessionFreshnessRank(existing) &&
              JSON.stringify(value) !== JSON.stringify(existing)) {
            return; // Empate con contenido diferente. No descartar información.
          }
          store.delete(key);
        };
      }
    };
  });
}
