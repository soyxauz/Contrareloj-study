import type { StudyKit, Flashcard, Question } from '../types';
import { DEFAULT_STUDY_KITS } from '../data/defaultKits';
import { filterCompliantQuestions } from '../utils/questionValidator';
import {
  saveAssetsFromKits,
  buildLocalStorageKitsSnapshot,
  isCorruptedKit,
  saveKitsToIndexedDB,
  getKitsFromIndexedDB,
  getSlimmedKitsFromIndexedDB,
  getSingleKitFromIndexedDB,
  mergeKitsByUpdatedAt,
  getDeletedKitIds,
  notifyQuotaExceeded,
  safeLocalStorageSetItem,
  writeLocalStorageMirror,
  stripAssetDataUrlsFromKit,
  stripInternalRamMeta,
  type StudyKitIndexItem,
} from './storageService';

export const inMemoryKitsCache = new Map<string, StudyKit[]>();
const validatedQuestionListCache = new WeakMap<Question[], Question[]>();

function filterCompliantQuestionsCached(questions: Question[]): Question[] {
  const cached = validatedQuestionListCache.get(questions);
  if (cached) return cached;
  const cleaned = questions
    .filter(q => q && q.type !== 'image-labeling')
    .map(q => {
      const isBadDiagram =
        Boolean((q as any).imageHotspots) ||
        Boolean((q as any).etiquetas_diagrama) ||
        Boolean((q as any).diagramTitle) ||
        /cuadro de texto del banco|punto correspondiente del esquema|ubica las etapas del algoritmo terap[eé]utico para la diabetes tipo 2|esquema de terapia escalonada dm2/i.test(q.question || '');
      if (isBadDiagram) {
        const { imageHotspots, diagramTitle, imageWordBank: _imageWordBank, sourceAsset: _sourceAsset, etiquetas_diagrama, ...restQ } = q as any;
        const hotspots = imageHotspots || etiquetas_diagrama;
        const cleanText = (restQ.question || '')
          .replace(/Arrastra o selecciona un cuadro de texto del banco inferior y col[oó]calo en el punto correspondiente del esquema:?/gi, '')
          .replace(/Ubica las etapas del algoritmo terap[eé]utico para la diabetes tipo 2 seg[uú]n la ADA\/EASD:?/gi, '¿Cuáles son las etapas escalonadas del algoritmo terapéutico para la diabetes tipo 2 según la ADA/EASD?')
          .trim();
        if (Array.isArray(hotspots) && hotspots.length >= 2) {
          return {
            ...restQ,
            type: 'matching',
            question: cleanText || (diagramTitle ? `Empareja las etapas o componentes del esquema (${diagramTitle}):` : 'Empareja los conceptos correspondientes:'),
            matchingPairs: hotspots.map((h: any, i: number) => ({
              term: h.label || h.termino || `Elemento ${i + 1}`,
              definition: h.hint || h.pista || h.definicion || `Fase o etapa ${i + 1}`,
            })),
          } as Question;
        }
        return { ...restQ, question: cleanText || restQ.question } as Question;
      }
      return q;
    });
  const compliant = filterCompliantQuestions(cleaned);
  validatedQuestionListCache.set(questions, compliant);
  validatedQuestionListCache.set(compliant, compliant);
  return compliant;
}

/**
 * Purga de forma inmediata e irreversible los kits de prueba retirados ('bio-respiration', 'cs-algorithms')
 * de todos los almacenamientos locales para que la aplicación inicie siempre limpia y vacía.
 */
function purgeRetiredTestKitsFromStorage() {
  if (typeof localStorage === 'undefined') return;
  try {
    const currentId = localStorage.getItem('thea_current_kit_id');
    if (currentId && (currentId === 'bio-respiration' || currentId.startsWith('cs-algo'))) {
      localStorage.removeItem('thea_current_kit_id');
    }

    const keysToClean = ['thea_guest_kits', 'thea_study_kits_v2'];
    for (const k of keysToClean) {
      const raw = localStorage.getItem(k);
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            const filtered = parsed.filter((item: any) => item && item.id !== 'bio-respiration' && !String(item.id).startsWith('cs-algo'));
            safeLocalStorageSetItem(k, JSON.stringify(filtered));
          }
        } catch {}
      }
    }

    const indexKeys = ['thea_guest_kits_index'];
    for (const k of indexKeys) {
      const raw = localStorage.getItem(k);
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            const filtered = parsed.filter((item: any) => item && item.id !== 'bio-respiration' && !String(item.id).startsWith('cs-algo'));
            safeLocalStorageSetItem(k, JSON.stringify(filtered));
          }
        } catch {}
      }
    }
  } catch {}
}

purgeRetiredTestKitsFromStorage();

function filterNonCompliantKitQuestions(kits: StudyKit[]): StudyKit[] {
  if (!Array.isArray(kits) || kits.length === 0) return kits;
  return kits.map(k => {
    if (!k || !Array.isArray(k.questions) || k.questions.length === 0) return k;
    const compliant = filterCompliantQuestions(k.questions);
    if (compliant.length !== k.questions.length) {
      return {
        ...k,
        questions: compliant,
      };
    }
    return k;
  });
}

/**
 * Hidrata las flashcards de cada kit con el estado de dominio más reciente guardado en memoria y LocalStorage.
 * Garantiza que cualquier cambio ("dominada", "no dominada", "la conozco") persista de inmediato en todo el sistema.
 */
function hydrateFlashcardsMastery(userId: string | null, kits: StudyKit[]): StudyKit[] {
  if (!Array.isArray(kits) || kits.length === 0 || typeof localStorage === 'undefined') return kits;
  try {
    return kits.map(k => {
      if (!k.flashcards || !Array.isArray(k.flashcards) || k.flashcards.length === 0) return k;
      const userKey = `thea_fc_mem_${userId || 'guest'}_${k.id}`;
      const raw = localStorage.getItem(userKey);
      if (!raw) return k;
      try {
        const parsed = JSON.parse(raw);
        const map = parsed?.masteryMap;
        if (!map || typeof map !== 'object') return k;

        let hasChange = false;
        const updatedCards = k.flashcards.map(f => {
          const cleanTerm = f.term ? f.term.trim() : '';
          const cleanLower = cleanTerm.toLowerCase();
          const targetMastery = (f.id && map[f.id]) ||
                                (f.term && map[f.term]) ||
                                (cleanTerm && map[cleanTerm]) ||
                                (cleanLower && map[cleanLower]) ||
                                f.mastery ||
                                'to-learn';
          if (targetMastery !== f.mastery) {
            hasChange = true;
            return { ...f, mastery: targetMastery };
          }
          return f;
        });

        if (hasChange) {
          return { ...k, flashcards: updatedCards };
        }
      } catch {}
      return k;
    });
  } catch {
    return kits;
  }
}

export const kitRepositoryService = {
  /**
   * Obtiene los kits de estudio del usuario actual o de la sesion de invitado de forma inmediata y sincronica.
   */
  getUserKits(userId: string | null): StudyKit[] {
    try {
      const key = userId ? `thea_user_kits_${userId}` : 'thea_guest_kits';

      const deletedIds = getDeletedKitIds();

      // 1. Memoria rapida inmediata
      if (inMemoryKitsCache.has(key)) {
        const mem = inMemoryKitsCache.get(key);
        if (mem && Array.isArray(mem) && mem.length > 0) {
          const cleanMem = filterNonCompliantKitQuestions(
            mem.filter(k => !isCorruptedKit(k) && !deletedIds.has(k.id))
          );
          if (cleanMem.length > 0) return hydrateFlashcardsMastery(userId, cleanMem);
        }
      }

      // 2. Intentar leer kits completos o aligerados de LocalStorage
      const stored = typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
      if (stored !== null) {
        try {
          const parsed = JSON.parse(stored);
          if (Array.isArray(parsed) && parsed.length > 0) {
            const clean = filterNonCompliantKitQuestions(
              parsed.filter(k => !isCorruptedKit(k) && !deletedIds.has(k.id))
            );
            if (clean.length > 0) {
              const activeKitId = typeof localStorage !== 'undefined' ? localStorage.getItem('thea_currentkit_id') : null;
              const stripped = clean.map(k => stripAssetDataUrlsFromKit(k, k.id === activeKitId));
              const hydrated = hydrateFlashcardsMastery(userId, stripped);
              inMemoryKitsCache.set(key, hydrated);
              return hydrated;
            }
          }
        } catch {}
      }

      // 3. Fallback a indice liviano en LocalStorage si los kits completos fueron movidos a IndexedDB
      const indexKey = userId ? `thea_user_kits_index_${userId}` : 'thea_guest_kits_index';
      const storedIndex = typeof localStorage !== 'undefined' ? localStorage.getItem(indexKey) : null;
      if (storedIndex) {
        try {
          const indexItems: StudyKitIndexItem[] = JSON.parse(storedIndex);
          if (Array.isArray(indexItems) && indexItems.length > 0) {
            const cleanIndex = indexItems.filter(item => item && item.id && !deletedIds.has(item.id));
            if (cleanIndex.length > 0) {
              const existingMem = inMemoryKitsCache.get(key);
              if (existingMem && existingMem.some(k => k.questions && k.questions.length > 0)) {
                return hydrateFlashcardsMastery(userId, existingMem);
              }
              const partialKits: StudyKit[] = cleanIndex.map(item => ({
                id: item.id,
                title: item.title,
                category: item.category || 'General',
                description: item.description || '',
                icon: item.icon || 'BookOpen',
                color: item.color || 'from-blue-500 to-indigo-600',
                questions: [],
                flashcards: [],
                questionsCount: item.questionsCount || 0,
                flashcardsCount: item.flashcardsCount || 0,
                studyGuideMarkdown: '',
                podcast: null,
                updatedAt: item.updatedAt || 0,
                _isIndexPlaceholder: true,
                _isRamSlimmed: true,
              } as any));
              const hydrated = hydrateFlashcardsMastery(userId, partialKits);
              inMemoryKitsCache.set(key, hydrated);
              return hydrated;
            }
          }
        } catch {}
      }

      // 4. Si es modo invitado y no hay datos previos
      if (!userId) {
        const legacy = typeof localStorage !== 'undefined' ? localStorage.getItem('thea_study_kits_v2') : null;
        if (legacy !== null) {
          try {
            const parsedLegacy = JSON.parse(legacy);
            if (Array.isArray(parsedLegacy) && parsedLegacy.length > 0) {
              const cleanLegacy = filterNonCompliantKitQuestions(
                parsedLegacy.filter(k => !isCorruptedKit(k) && !deletedIds.has(k.id))
              );
              if (cleanLegacy.length > 0) {
                const hydrated = hydrateFlashcardsMastery(userId, cleanLegacy);
                inMemoryKitsCache.set(key, hydrated);
                return hydrated;
              }
            }
          } catch {}
        }

        const defaultKits = JSON.parse(JSON.stringify(DEFAULT_STUDY_KITS));
        const hydratedDefaults = hydrateFlashcardsMastery(userId, defaultKits);
        inMemoryKitsCache.set(key, hydratedDefaults);
        return hydratedDefaults;
      }

      // Para usuario registrado sin datos en LocalStorage: no sobreescribir con kits por defecto
      return [];
    } catch (e) {
      console.error('[kitRepositoryService] Error al obtener kits de usuario:', e);
      return [];
    }
  },

  /**
   * Restaura los kits asincronamente desde IndexedDB manteniendo completo en RAM solo el kit activo
   * y aligerando los inactivos dentro del cursor para evitar clonar 25 kits pesados simultáneamente.
   */
  async restoreUserKitsAsync(userId: string | null): Promise<StudyKit[]> {
    try {
      const key = userId ? `thea_user_kits_${userId}` : 'thea_guest_kits';
      const deletedIds = getDeletedKitIds();
      const activeKitId = typeof localStorage !== 'undefined' ? localStorage.getItem('thea_currentkit_id') : null;

      // 1. Leer por cursor aligerando kits inactivos en streaming (0 co-residencia de 25 kits completos en RAM)
      let primarySlimmed: StudyKit[] = [];
      let idbKits: StudyKit[] = [];
      let usedFallbackLegacy = false;
      try {
        const res = await getSlimmedKitsFromIndexedDB(key, activeKitId);
        primarySlimmed = res.slimmed;
        idbKits = primarySlimmed;
        if (idbKits.length === 0) {
          const legacyFallback = await getSlimmedKitsFromIndexedDB('thea_study_kits_v2', activeKitId);
          idbKits = legacyFallback.slimmed;
          usedFallbackLegacy = idbKits.length > 0;
        }
      } catch (idbErr) {
        console.warn('[kitRepositoryService] Fallo leyendo/migrando IndexedDB; usando copia local segura:', idbErr);
        idbKits = this.getUserKits(userId);
      }

      const memKits = inMemoryKitsCache.get(key) || [];
      let merged: StudyKit[] = [];

      if (idbKits.length > 0) {
        merged = mergeKitsByUpdatedAt(memKits, idbKits, deletedIds);
      } else if (memKits.length > 0) {
        merged = memKits.filter(k => !deletedIds.has(k.id));
      }

      if (merged.length > 0) {
        const sanitizedMerged = filterNonCompliantKitQuestions(merged);
        const strippedMerged = sanitizedMerged.map(k => stripAssetDataUrlsFromKit(k, Boolean(activeKitId && k.id === activeKitId)));
        const hydrated = hydrateFlashcardsMastery(userId, strippedMerged);
        inMemoryKitsCache.set(key, hydrated);
        this.writeIndexToLocalStorage(userId, hydrated, false);

        // Solo reescribir IndexedDB si se usó clave heredada o memoria aportó cambios más nuevos/completos
        const primaryMap = new Map(primarySlimmed.map(k => [k.id, k]));
        const shouldPersistIdb =
          usedFallbackLegacy ||
          hydrated.some((hk) => {
            const pk = primaryMap.get(hk.id);
            if (!pk) return true;
            return (
              (hk.updatedAt || 0) > (pk.updatedAt || 0) ||
              hk.podcast?.audio?.sha256 !== pk.podcast?.audio?.sha256 ||
              (hk.podcast?.dialogue?.length || hk._podcastDialogueCount || 0) > (pk.podcast?.dialogue?.length || pk._podcastDialogueCount || 0) ||
              (hk.questions?.length || 0) !== (pk.questions?.length || 0)
            );
          });
        if (shouldPersistIdb) {
          saveKitsToIndexedDB(key, sanitizedMerged).catch(notifyQuotaExceeded);
        }
        return hydrated;
      }

      // 2. Fallback sincrono si IndexedDB aun no tenia datos
      const localKits = this.getUserKits(userId);
      if (localKits && localKits.length > 0) {
        return localKits;
      }

      // 3. Si es sesion de invitado nueva, inicializar de fabrica
      if (!userId) {
        const defaults = JSON.parse(JSON.stringify(DEFAULT_STUDY_KITS));
        this.saveUserKits(null, defaults);
        return defaults;
      }

      return [];
    } catch (e) {
      console.error('[kitRepositoryService] Error al restaurar kits asincronamente:', e);
      return this.getUserKits(userId);
    }
  },

  /**
   * Hidrata bajo demanda un único kit completo desde IndexedDB (sin escanear ni cargar los demás kits).
   */
  async getFullKitAsync(userId: string | null, kitId: string): Promise<StudyKit | null> {
    if (!kitId) return null;
    try {
      const key = userId ? `thea_user_kits_${userId}` : 'thea_guest_kits';
      const deletedIds = getDeletedKitIds();
      const idbKit = await getSingleKitFromIndexedDB(key, kitId);
      const memMatch = (inMemoryKitsCache.get(key) || []).find(k => k.id === kitId) || null;

      let chosen: StudyKit | null = null;
      if (idbKit && memMatch) {
        chosen = mergeKitsByUpdatedAt([idbKit], [memMatch], deletedIds)[0] || idbKit;
      } else {
        chosen = idbKit || memMatch;
      }
      if (!chosen || isCorruptedKit(chosen) || deletedIds.has(chosen.id)) return null;

      const sanitized = filterNonCompliantKitQuestions([chosen])[0] || chosen;
      const hydrated = hydrateFlashcardsMastery(userId, [sanitized])[0] || sanitized;
      return stripAssetDataUrlsFromKit(hydrated, true);
    } catch (e) {
      console.warn('[kitRepositoryService] Error hidratando kit individual desde IndexedDB:', e);
      return null;
    }
  },

  /**
   * Carga los kits completos desde IndexedDB fusionados con cualquier cambio en RAM,
   * listos para subir sin pérdida a Google Drive.
   */
  async getFullKitsForSyncAsync(userId: string | null, inMemoryKits?: StudyKit[]): Promise<StudyKit[]> {
    const key = userId ? `thea_user_kits_${userId}` : 'thea_guest_kits';
    const deletedIds = getDeletedKitIds();
    const idbKits = (await getKitsFromIndexedDB(key)) || [];
    const memList = Array.isArray(inMemoryKits) && inMemoryKits.length > 0
      ? inMemoryKits
      : (inMemoryKitsCache.get(key) || []);

    const merged = mergeKitsByUpdatedAt(idbKits, memList, deletedIds);
    const hydrated = hydrateFlashcardsMastery(userId, filterNonCompliantKitQuestions(merged));
    return hydrated.map(stripInternalRamMeta);
  },

  /**
   * Escribe el indice ligero en LocalStorage para garantizar disponibilidad inmediata tras reinicio.
   */
  writeIndexToLocalStorage(userId: string | null, kits: StudyKit[], pendingDriveSync = true): void {
    if (typeof localStorage === 'undefined') return;
    const indexKey = userId ? `thea_user_kits_index_${userId}` : 'thea_guest_kits_index';
    const index: StudyKitIndexItem[] = kits.map(k => ({
      id: k.id,
      title: k.title,
      description: k.description,
      icon: k.icon,
      color: k.color,
      updatedAt: k.updatedAt || Date.now(),
      category: k.category,
      questionsCount: Array.isArray(k.questions) ? k.questions.length : 0,
      flashcardsCount: Array.isArray(k.flashcards) ? k.flashcards.length : 0,
      pendingDriveSync,
    }));
    writeLocalStorageMirror(indexKey, JSON.stringify(index));
  },

  /**
   * Actualiza el indicador de sincronizacion en el indice de kits cuando la subida a Drive culmina.
   */
  markKitsSyncedWithDrive(userId: string | null, kitIds: string[]): void {
    if (typeof localStorage === 'undefined' || !userId) return;
    const indexKey = `thea_user_kits_index_${userId}`;
    try {
      const raw = localStorage.getItem(indexKey);
      if (!raw) return;
      const index: StudyKitIndexItem[] = JSON.parse(raw);
      const syncedSet = new Set(kitIds);
      const updatedIndex = index.map(item => {
        if (syncedSet.has(item.id)) {
          return { ...item, pendingDriveSync: false };
        }
        return item;
      });
      writeLocalStorageMirror(indexKey, JSON.stringify(updatedIndex));
    } catch {}
  },

  /**
   * Vuelca de manera sincrona el estado de kits antes del cierre de pestana (pagehide / visibilitychange).
   */
  flushKitsSync(userId: string | null, kits: StudyKit[]): void {
    try {
      this.saveUserKits(userId, kits);
    } catch (e) {
      console.warn('[kitRepositoryService] Error en flushKitsSync:', e);
    }
  },

  /**
   * Guarda los kits para el usuario actual o invitado de forma asincrona asegurando confirmacion en IndexedDB.
   */
  async saveUserKitsAsync(userId: string | null, kits: StudyKit[], skipSyncLocal = false): Promise<void> {
    const key = userId ? `thea_user_kits_${userId}` : 'thea_guest_kits';
    const cleanKits = skipSyncLocal ? kits : this.updateLocalKits(userId, kits);
    if (skipSyncLocal) inMemoryKitsCache.set(key, cleanKits);
    const kitsWithLiveAssets = cleanKits.filter(
      k =>
        k?.assets?.some(a => Boolean(a?.dataUrl)) ||
        k?.questions?.some(q => Boolean(q?.sourceAsset?.dataUrl)) ||
        k?.flashcards?.some(f => Boolean(f?.sourceAsset?.dataUrl))
    );
    // El registro del kit puede apuntar a imágenes que todavía no se han escrito.
    if (kitsWithLiveAssets.length) await saveAssetsFromKits(kitsWithLiveAssets);
    await saveKitsToIndexedDB(key, cleanKits);
  },

  /**
   * Restablece los kits de estudio iniciales de fabrica para el usuario actual o invitado.
   */
  resetToDefaultKits(userId: string | null): StudyKit[] {
    const defaults = JSON.parse(JSON.stringify(DEFAULT_STUDY_KITS));
    this.saveUserKits(userId, defaults);
    return defaults;
  },

  /**
   * Guarda los kits para el usuario actual o invitado.
   * Transfiere automaticamente los activos pesados a IndexedDB y almacena un indice ligero en LocalStorage.
   */
  saveUserKits(userId: string | null, kits: StudyKit[]): void {
    this.saveUserKitsAsync(userId, kits).catch((err) => {
      notifyQuotaExceeded(err);
      console.warn('[kitRepositoryService] Error al guardar kits:', err);
    });
  },

  updateLocalKits(userId: string | null, kits: StudyKit[]): StudyKit[] {
    const deletedIds = getDeletedKitIds();
    const cleanKits = Array.isArray(kits)
      ? kits
          .filter(k => !isCorruptedKit(k) && !deletedIds.has(k.id))
          .map(k => ({
            ...k,
            updatedAt: k.updatedAt || Date.now(),
            questions: Array.isArray(k.questions)
              ? filterCompliantQuestionsCached(k.questions).map(q => {
                  if (q.sourceAsset) {
                    const caption = (q.sourceAsset.caption || '').toLowerCase();
                    const isBookScan = caption.includes('capítulo') || caption.includes('capitulo') || caption.includes('página') || caption.includes('pagina') || caption.includes('sección') || caption.includes('seccion') || (q.sourceAsset as any).type === 'page';
                    if (isBookScan) {
                      return { ...q, sourceAsset: undefined };
                    }
                  }
                  return q;
                })
              : [],
          }))
      : [];

    const key = userId ? `thea_user_kits_${userId}` : 'thea_guest_kits';

    // 1. Memoria de acceso inmediato ultraligera (sin binarios base64)
    const activeMemKitId =
      typeof localStorage !== 'undefined' ? localStorage.getItem('thea_currentkit_id') : null;
    const strippedMemoryKits = cleanKits.map(k => stripAssetDataUrlsFromKit(k, k.id === activeMemKitId));
    inMemoryKitsCache.set(key, strippedMemoryKits);

    // 2. Escribir indice ligero en LocalStorage
    this.writeIndexToLocalStorage(userId, cleanKits, true);

    // 3. Intentar guardar espejo rápido en LocalStorage (<350KB) sin recortar nunca diálogos de podcast;
    //    si la biblioteca supera ese umbral, prioriza el kit activo + más recientes y delega los antiguos a IndexedDB
    try {
      const activeKitId =
        typeof localStorage !== 'undefined'
          ? (localStorage.getItem('thea_currentkit_id') || localStorage.getItem('thea_current_kit_id'))
          : null;
      const snapshot = buildLocalStorageKitsSnapshot(cleanKits, activeKitId, 350000);
      // Si la biblioteca ya no cabe, conservar el último espejo recuperable.
      // La lectura lo concilia con IndexedDB por fecha de edición y bajas explícitas.
      if (snapshot) writeLocalStorageMirror(key, snapshot.serialized);
    } catch (error) {
      console.warn('[kitRepositoryService] No se pudo preparar la copia rápida de la biblioteca:', (error as Error)?.name);
    }

    return cleanKits;
  },

  /**
   * Actualiza inmediatamente las flashcards y su estado de dominio en el kit especificado,
   * sincronizando la memoria y la persistencia en tiempo real sin perder ningún cambio.
   */
  updateKitFlashcards(
    userId: string | null,
    kitId: string,
    flashcards: Flashcard[],
    archivedFlashcards?: Flashcard[]
  ): void {
    if (!kitId || !Array.isArray(flashcards)) return;
    const key = userId ? `thea_user_kits_${userId}` : 'thea_guest_kits';
    const kits = inMemoryKitsCache.get(key) || this.getUserKits(userId);
    const targetIdx = kits.findIndex(k => k.id === kitId);
    if (targetIdx === -1) return;

    const currentKit = kits[targetIdx];
    const updatedKit: StudyKit = {
      ...currentKit,
      flashcards: flashcards.map(f => ({ ...f })),
      archivedFlashcards: archivedFlashcards ? archivedFlashcards.map(f => ({ ...f })) : (currentKit.archivedFlashcards || []),
      updatedAt: Date.now(),
    };

    const updatedKits = [...kits];
    updatedKits[targetIdx] = updatedKit;

    this.saveUserKits(userId, updatedKits);
  },
};
