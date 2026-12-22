import React from 'react';
import { createPortal } from 'react-dom';
import type { StudyKit, StudyMode } from '../types';
import type { InputTab } from './CreateStudyKitView';
import { useTheme } from '../services/themeService';
import { useDragScroll } from '../utils/useDragScroll';
import {
  Plus,
  Brain,
  BookOpen,
  Layers,
  BarChart3,
  Orbit,
  Shapes,
  AudioLines,
  Layers2,
  MessageCircle,
  ListChecks,
  ArrowRight,
  ChevronRight,
  Command,
  Globe,
  Trash2,
  Microscope,
  Binary,
  Image as ImageIcon,
  Filter,
  Scale,
  Dna,
  Stethoscope,
  Atom,
  FlaskConical,
  Cpu,
  TrendingUp,
  Landmark,
  GraduationCap,
  Pill,
  Calculator,
  HeartPulse,
  Germ,
  Virus,
  Bone,
  Eye,
  Droplets,
  Syringe,
  Wind,
  CloudRain,
  Leaf,
  X,
  MoreVertical,
  FolderEdit,
  FolderInput,
  Check,
  CheckSquare,
  AlertTriangle,
  Edit3,
  Hospital,
  LogIn,
  Mic,
  Share2,
} from 'lucide-react';
import { getGlobalRealStats, getBookRealStats } from '../services/statsService';
import {
  OPAQUE_DARK_PALETTES,
  getMateriaTheme,
  getAllAvailableMaterias,
  addCustomMateria,
  updateCustomMateria,
  deleteCustomMateria,
} from '../services/materiaService';

/**
 * Ilustración vectorial plana y estilizada de hospital / medicina
 * Recrea exactamente la silueta ilustrativa de la referencia con torre redondeada,
 * cruz médica y puerta arqueada, adaptándose automáticamente al color de acento de la materia.
 */
const HospitalIllustration: React.FC<{ className?: string }> = ({ className = "w-28 h-28" }) => {
  const maskId = React.useId();
  return (
    <svg
      viewBox="0 0 100 95"
      className={className}
      xmlns="http://www.w3.org/2000/svg"
      fill="currentColor"
    >
      <defs>
        <mask id={maskId}>
          {/* Base blanca sólida */}
          <rect width="100" height="95" fill="white" />
          {/* Cruz médica central transparente */}
          <rect x="46" y="24" width="8" height="22" rx="2.5" fill="black" />
          <rect x="39" y="31" width="22" height="8" rx="2.5" fill="black" />
          {/* Puerta arqueada central transparente */}
          <rect x="42" y="74" width="16" height="22" rx="8" fill="black" />
          {/* Muescas / ventanas en el ala izquierda */}
          <rect x="1" y="47" width="16" height="7" rx="3.5" fill="black" />
          <rect x="1" y="65" width="16" height="7" rx="3.5" fill="black" />
          {/* Muescas / ventanas en el ala derecha */}
          <rect x="83" y="47" width="16" height="7" rx="3.5" fill="black" />
          <rect x="83" y="65" width="16" height="7" rx="3.5" fill="black" />
        </mask>
      </defs>
      <g mask={`url(#${maskId})`}>
        {/* Ala izquierda con hombro redondeado */}
        <rect x="5" y="32" width="31" height="63" rx="11" />
        {/* Ala derecha con hombro redondeado */}
        <rect x="64" y="32" width="31" height="63" rx="11" />
        {/* Torre central redondeada */}
        <rect x="29" y="8" width="42" height="87" rx="15" />
      </g>
    </svg>
  );
};

/**
 * Ilustración vectorial plana y estilizada del aparato respiratorio / pulmones.
 * Mantiene la armonía visual de las marcas de agua con trazo redondeado y relleno sutil.
 */
const LungsIllustration: React.FC<{ className?: string; style?: React.CSSProperties }> = ({
  className = "w-28 h-28",
  style,
}) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    style={style}
  >
    {/* Tráquea y anillos cartilaginosos */}
    <path d="M12 2v6" />
    <path d="M10 4h4" />
    <path d="M10 6.5h4" />
    {/* Ramas bronquiales principales */}
    <path d="M12 8l-3 3" />
    <path d="M12 8l3 3" />
    {/* Pulmón derecho */}
    <path
      d="M9 11C6.2 11 3.8 13.2 3.8 16.5C3.8 19.8 6 21.5 8.5 21.5C10.6 21.5 11.5 20.2 11.8 18.8L12 11z"
      className="fill-current/25"
    />
    {/* Pulmón izquierdo con escotadura cardíaca */}
    <path
      d="M15 11C17.8 11 20.2 13.2 20.2 16.5C20.2 19.8 18 21.5 15.5 21.5C13.4 21.5 12.5 20.2 12.2 18.8L12 11z"
      className="fill-current/25"
    />
    {/* Ramificaciones bronquiales internas */}
    <path d="M7.8 15.2l-2 1.8" />
    <path d="M16.2 15.2l2 1.8" />
  </svg>
);

interface HomeViewProps {
  kits: StudyKit[];
  currentKit: StudyKit | null;
  onSelectKit: (kit: StudyKit) => void;
  onNavigate: (mode: StudyMode, initialTab?: InputTab) => void;
  onDeleteKit?: (kitId: string) => void;
  onUpdateKit?: (kit: StudyKit) => void;
  userId?: string | null;
  userName?: string | null;
  onOpenAISettings?: () => void;
  onOpenAuth?: () => void;
  onDeleteKitsBatch?: (kitIds: string[]) => void;
  onChangeCategoryBatch?: (kitIds: string[], newCategory: string) => void;
  onShareKit?: (kit: StudyKit) => void;
}

const QUICK_ACTIONS: {
  id: StudyMode;
  label: string;
  desc: string;
  icon: React.ReactNode;
}[] = [
  {
    id: 'smart-study',
    label: 'Smart Study',
    desc: 'Preguntas adaptativas con IA',
    icon: <Orbit className="w-[19px] h-[19px]" strokeWidth={1.5} />,
  },
  {
    id: 'study-guide',
    label: 'Guía de Estudio',
    desc: 'Resúmenes inteligentes',
    icon: <BookOpen className="w-[19px] h-[19px]" strokeWidth={1.5} />,
  },
  {
    id: 'images',
    label: 'Imágenes',
    desc: 'Figuras, tablas y diagramas',
    icon: <Shapes className="w-[19px] h-[19px]" strokeWidth={1.5} />,
  },
  {
    id: 'podcast',
    label: 'Review Podcast',
    desc: 'Repaso en audio con 2 hosts',
    icon: <AudioLines className="w-[19px] h-[19px]" strokeWidth={1.5} />,
  },
  {
    id: 'flashcards',
    label: 'Flashcards',
    desc: 'Memorización con repetición espaciada',
    icon: <Layers2 className="w-[19px] h-[19px]" strokeWidth={1.5} />,
  },
  {
    id: 'ask-thea',
    label: 'Chat Tutor',
    desc: 'Consultas y dudas por escrito',
    icon: <MessageCircle className="w-[19px] h-[19px]" strokeWidth={1.5} />,
  },
  {
    id: 'oral-lesson',
    label: 'Lección Oral',
    desc: 'Práctica oral interactiva con Groq (Voz)',
    icon: <Mic className="w-[19px] h-[19px]" strokeWidth={1.5} />,
  },
  {
    id: 'tests',
    label: 'Exámenes',
    desc: 'Tests cronometrados personalizables',
    icon: <ListChecks className="w-[19px] h-[19px]" strokeWidth={1.5} />,
  },
];

const QUICK_ACTION_ACCENTS: Record<StudyMode, { dark: string; light: string }> = {
  'smart-study': {
    dark: 'bg-rose-500/20 border-rose-400/30 text-rose-300',
    light: 'bg-rose-50 border-rose-200 text-rose-700',
  },
  'study-guide': {
    dark: 'bg-amber-500/15 border-amber-400/25 text-amber-300',
    light: 'bg-amber-50 border-amber-200 text-amber-700',
  },
  images: {
    dark: 'bg-sky-500/15 border-sky-400/25 text-sky-300',
    light: 'bg-sky-50 border-sky-200 text-sky-700',
  },
  podcast: {
    dark: 'bg-purple-500/15 border-purple-400/25 text-purple-300',
    light: 'bg-purple-50 border-purple-200 text-purple-700',
  },
  flashcards: {
    dark: 'bg-emerald-500/15 border-emerald-400/25 text-emerald-300',
    light: 'bg-emerald-50 border-emerald-200 text-emerald-700',
  },
  'ask-thea': {
    dark: 'bg-teal-500/15 border-teal-400/25 text-teal-300',
    light: 'bg-teal-50 border-teal-200 text-teal-700',
  },
  'oral-lesson': {
    dark: 'bg-orange-500/15 border-orange-400/25 text-orange-300',
    light: 'bg-orange-50 border-orange-200 text-orange-700',
  },
  tests: {
    dark: 'bg-rose-500/15 border-rose-400/25 text-rose-300',
    light: 'bg-rose-50 border-rose-200 text-rose-700',
  },
  analytics: {
    dark: 'bg-sky-500/15 border-sky-400/25 text-sky-300',
    light: 'bg-sky-50 border-sky-200 text-sky-700',
  },
  home: {
    dark: 'bg-white/10 border-white/15 text-slate-200',
    light: 'bg-slate-100 border-slate-200 text-slate-700',
  },
  create: {
    dark: 'bg-rose-500/20 border-rose-400/30 text-rose-300',
    light: 'bg-rose-50 border-rose-200 text-rose-700',
  },
};

export const HomeView: React.FC<HomeViewProps> = ({
  kits,
  currentKit,
  onSelectKit,
  onNavigate,
  onDeleteKit,
  onUpdateKit,
  userId = null,
  userName = null,
  onOpenAuth,
  onDeleteKitsBatch,
  onChangeCategoryBatch,
  onShareKit,
}) => {
  const { theme } = useTheme();
  const actionsDragScroll = useDragScroll<HTMLDivElement>();
  const materiaDragScroll = useDragScroll<HTMLDivElement>();

  const [selectedMateria, setSelectedMateria] = React.useState<string>('all');
  const [materiaVersion, setMateriaVersion] = React.useState<number>(0);
  const [showMateriaManagerModal, setShowMateriaManagerModal] = React.useState<boolean>(false);
  const [reassignKitModal, setReassignKitModal] = React.useState<StudyKit | null>(null);
  const [kitMenuOpenId, setKitMenuOpenId] = React.useState<string | null>(null);
  const [kitMenuAnchor, setKitMenuAnchor] = React.useState<{
    top: number;
    right: number;
    openUp: boolean;
  } | null>(null);
  const kitMenuRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (!kitMenuOpenId) return;
    const closeMenu = () => {
      setKitMenuOpenId(null);
      setKitMenuAnchor(null);
    };
    const handlePointerDown = (ev: PointerEvent) => {
      const target = ev.target as HTMLElement | null;
      if (kitMenuRef.current && target && kitMenuRef.current.contains(target)) return;
      if (target?.closest('[data-kit-menu-trigger="true"]')) return;
      closeMenu();
    };
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') closeMenu();
    };
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', closeMenu, true);
    window.addEventListener('resize', closeMenu);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', closeMenu, true);
      window.removeEventListener('resize', closeMenu);
    };
  }, [kitMenuOpenId]);

  // Sincronizacion de temas de materias en tiempo real desde IndexedDB y Google Drive
  React.useEffect(() => {
    const handleMateriasUpdated = () => {
      setMateriaVersion(v => v + 1);
    };
    window.addEventListener('thea_materias_updated', handleMateriasUpdated);
    return () => {
      window.removeEventListener('thea_materias_updated', handleMateriasUpdated);
    };
  }, []);

  // Estados y funciones de Selección y Operaciones en Lote
  const [isSelectionMode, setIsSelectionMode] = React.useState<boolean>(false);
  const [selectedKitIds, setSelectedKitIds] = React.useState<Set<string>>(new Set());
  const [showBatchMateriaModal, setShowBatchMateriaModal] = React.useState<boolean>(false);
  const [showBatchDeleteModal, setShowBatchDeleteModal] = React.useState<boolean>(false);
  const [batchSelectedMateria, setBatchSelectedMateria] = React.useState<string>('');
  const [batchNewMateriaName, setBatchNewMateriaName] = React.useState<string>('');

  const toggleKitSelection = (kitId: string) => {
    setSelectedKitIds(prev => {
      const next = new Set(prev);
      if (next.has(kitId)) {
        next.delete(kitId);
      } else {
        next.add(kitId);
      }
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedKitIds.size === filteredKits.length && filteredKits.length > 0) {
      setSelectedKitIds(new Set());
    } else {
      setSelectedKitIds(new Set(filteredKits.map(k => k.id)));
    }
  };

  const handleConfirmBatchDelete = () => {
    if (selectedKitIds.size === 0) return;
    const ids = Array.from(selectedKitIds);
    if (onDeleteKitsBatch) {
      onDeleteKitsBatch(ids);
    } else if (onDeleteKit) {
      ids.forEach(id => onDeleteKit(id));
    }
    setSelectedKitIds(new Set());
    setIsSelectionMode(false);
    setShowBatchDeleteModal(false);
  };

  const handleConfirmBatchMateria = () => {
    const targetMateria = (batchNewMateriaName.trim() || batchSelectedMateria).trim();
    if (!targetMateria || selectedKitIds.size === 0) return;

    if (batchNewMateriaName.trim()) {
      addCustomMateria(targetMateria, undefined, userId);
      setMateriaVersion(v => v + 1);
    }

    const ids = Array.from(selectedKitIds);
    if (onChangeCategoryBatch) {
      onChangeCategoryBatch(ids, targetMateria);
    } else if (onUpdateKit) {
      const idSet = new Set(ids);
      kits.forEach(k => {
        if (idSet.has(k.id)) {
          onUpdateKit({ ...k, category: targetMateria });
        }
      });
    }

    setSelectedKitIds(new Set());
    setIsSelectionMode(false);
    setShowBatchMateriaModal(false);
    setBatchNewMateriaName('');
    setBatchSelectedMateria('');
  };

  const [selectedActionForKit, setSelectedActionForKit] = React.useState<{
    id: StudyMode;
    label: string;
    desc: string;
    icon: React.ReactNode;
  } | null>(null);

  // Cerrar menu desplegable de tarjeta al presionar Escape o hacer clic fuera
  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedActionForKit(null);
        setKitMenuOpenId(null);
        setShowMateriaManagerModal(false);
        setReassignKitModal(null);
        setShowBatchMateriaModal(false);
        setShowBatchDeleteModal(false);
        setIsSelectionMode(false);
        setSelectedKitIds(new Set());
      }
    };
    const handleClickOutside = () => {
      setKitMenuOpenId(null);
    };

    window.addEventListener('keydown', handleKeyDown);
    if (kitMenuOpenId) {
      window.addEventListener('click', handleClickOutside);
    }
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('click', handleClickOutside);
    };
  }, [kitMenuOpenId]);

  // Lista unificada de materias
  const availableMateriasList = React.useMemo(() => {
    return getAllAvailableMaterias(kits, userId);
  }, [kits, materiaVersion, userId]);

  // Kits filtrados por la materia seleccionada, ubicando siempre al principio el último kit abierto o activo
  const filteredKits = React.useMemo(() => {
    const baseKits = selectedMateria === 'all'
      ? kits
      : kits.filter(k => (k.category || 'General').trim().toLowerCase() === selectedMateria.trim().toLowerCase());

    if (!currentKit) return baseKits;

    const activeIdx = baseKits.findIndex(k => k.id === currentKit.id);
    if (activeIdx <= 0) return baseKits;

    const activeKit = baseKits[activeIdx];
    const rest = baseKits.filter((_, i) => i !== activeIdx);
    return [activeKit, ...rest];
  }, [kits, selectedMateria, currentKit]);

const KIT_ICON_COMPONENTS: Record<string, React.ComponentType<{ className?: string; style?: React.CSSProperties }>> = {
  Lungs: LungsIllustration,
  HeartPulse,
  Germ,
  Virus,
  Bone,
  Eye,
  Droplets,
  Syringe,
  Wind,
  CloudRain,
  Leaf,
  Hospital,
  Microscope,
  Scale,
  Dna,
  Stethoscope,
  Pill,
  Atom,
  FlaskConical,
  Binary,
  Cpu,
  TrendingUp,
  Landmark,
  Calculator,
  Brain,
  BookOpen,
};

  const renderKitIcon = (iconName: string, colorHex?: string) => {
    const IconComp = KIT_ICON_COMPONENTS[iconName] || GraduationCap;
    return <IconComp className="w-5 h-5" style={colorHex ? { color: colorHex } : undefined} />;
  };

  const renderWatermarkIcon = (iconName: string, category?: string, title?: string) => {
    if (iconName === 'Hospital' || iconName === 'Stethoscope') {
      return <HospitalIllustration className="w-28 h-28" />;
    }
    const isMed = /fisiopatolog|medicin|salud|enfermedad|hospital|clinica/i.test(`${category || ''} ${title || ''}`);
    if (isMed && (iconName === 'Hospital' || iconName === 'Stethoscope')) {
      return <HospitalIllustration className="w-28 h-28" />;
    }
    const IconComp = KIT_ICON_COMPONENTS[iconName] || GraduationCap;
    return <IconComp className="w-28 h-28 stroke-[2.2] fill-current/25" />;
  };

  const [statsVersion, setStatsVersion] = React.useState(0);

  // Escuchar eventos reales de guardado y sincronización sin sobrecargar el hilo con focus/blur
  React.useEffect(() => {
    const handleProgressUpdate = () => {
      setStatsVersion(v => v + 1);
    };
    window.addEventListener('thea_session_saved', handleProgressUpdate);
    window.addEventListener('thea_flashcard_saved', handleProgressUpdate);
    window.addEventListener('thea_progress_synced', handleProgressUpdate);
    return () => {
      window.removeEventListener('thea_session_saved', handleProgressUpdate);
      window.removeEventListener('thea_flashcard_saved', handleProgressUpdate);
      window.removeEventListener('thea_progress_synced', handleProgressUpdate);
    };
  }, []);

  // Métricas reales consolidadas de todos los libros
  const globalStats = React.useMemo(() => {
    return getGlobalRealStats(kits, userId);
  }, [kits, userId, statsVersion]);

  // Mapa indexado de estadísticas reales por kit para consulta O(1)
  const bookStatsMap = React.useMemo(() => {
    const map = new Map<string, ReturnType<typeof getBookRealStats>>();
    for (const b of globalStats.booksSummary) {
      map.set(b.kitId, b);
    }
    return map;
  }, [globalStats.booksSummary]);

  // Mapa memoizado de temas visuales por materia para evitar cálculo O(N^2) en el render
  const materiaThemeMap = React.useMemo(() => {
    const map = new Map<string, ReturnType<typeof getMateriaTheme>>();
    for (const m of availableMateriasList) {
      map.set(m.name.trim().toLowerCase(), getMateriaTheme(m.name, kits, userId));
    }
    return map;
  }, [availableMateriasList, kits, userId, materiaVersion]);

  const heroHour = new Date().getHours();
  const heroSessionLabel = heroHour < 12 ? 'Sesión matutina' : heroHour < 19 ? 'Sesión vespertina' : 'Sesión nocturna';
  const heroGreeting = heroHour < 12 ? 'Buenos días' : heroHour < 19 ? 'Buenas tardes' : 'Buenas noches';
  const firstUserName = React.useMemo(() => {
    const raw = (userName || '').trim();
    if (!raw) return '';
    return raw.split(/\s+/)[0].replace(/[,.;:]+$/, '');
  }, [userName]);
  const featuredKit = currentKit && kits.some((k) => k.id === currentKit.id) ? currentKit : kits[0] || null;
  const featuredKitStats = featuredKit ? (bookStatsMap.get(featuredKit.id) || getBookRealStats(featuredKit, userId)) : null;
  const featuredKitTheme = featuredKit
    ? (materiaThemeMap.get((featuredKit.category || 'General').trim().toLowerCase()) || getMateriaTheme(featuredKit.category, kits, userId))
    : null;
  const globalAccuracyPct = Math.round(Math.max(0, Math.min(100, globalStats.overallAccuracy || 0)));

  return (
    <div className="w-full max-w-[1680px] mx-auto px-3 sm:px-6 lg:px-8 xl:px-10 py-3 sm:py-5 min-w-0 overflow-x-hidden">

      {/* ── Hero Cinematográfico Opción A (Oscuro, Claro y Kitty con su paleta rosa pastel) ── */}
      <section aria-label="Resumen de sesión" className="mb-5 sm:mb-7 grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
        <div className="lg:col-span-7 flex flex-col gap-2 min-w-0">
          <div className="flex items-center gap-2.5 flex-wrap">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[12px] font-medium border ${
                theme === 'dark'
                  ? 'bg-[#e11d48]/15 border-[#e11d48]/30 text-rose-200'
                  : theme === 'kitty'
                  ? 'bg-pink-100/90 border-pink-300/80 text-pink-700 font-semibold'
                  : 'bg-rose-50 border-rose-200 text-[#be123c] font-semibold'
              }`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${theme === 'kitty' ? 'bg-pink-500' : 'bg-[#e11d48]'}`} />
              {heroSessionLabel}
            </span>
            <span
              className={`text-[12px] tabular-nums ${
                theme === 'dark' ? 'text-[#a89ca4]' : theme === 'kitty' ? 'text-pink-800/75' : 'text-[#64595e]'
              }`}
            >
              Racha activa:{' '}
              <strong
                className={
                  theme === 'dark'
                    ? 'text-[#f6f2f4] font-semibold'
                    : theme === 'kitty'
                    ? 'text-pink-950 font-semibold'
                    : 'text-[#181215] font-semibold'
                }
              >
                {globalStats.realStreakDays} {globalStats.realStreakDays === 1 ? 'día' : 'días'}
              </strong>
            </span>
          </div>

          <h1
            className={`font-bold text-2xl sm:text-[30px] leading-[1.15] tracking-[-0.03em] truncate ${
              theme === 'dark' ? 'text-[#f6f2f4]' : theme === 'kitty' ? 'text-zinc-950' : 'text-[#181215]'
            }`}
          >
            {firstUserName ? `${heroGreeting}, ${firstUserName}` : heroGreeting}
          </h1>

          <div className="flex items-center gap-3 max-w-xl pt-0.5">
            <span
              className={`text-[12px] whitespace-nowrap ${
                theme === 'dark' ? 'text-[#a89ca4]' : theme === 'kitty' ? 'text-pink-800/75' : 'text-[#64595e]'
              }`}
            >
              Precisión global
            </span>
            <div
              className={`flex-1 h-1.5 rounded-full overflow-hidden ${
                theme === 'dark'
                  ? 'bg-white/[0.08]'
                  : theme === 'kitty'
                  ? 'bg-pink-200/70'
                  : 'bg-[#181215]/[0.08]'
              }`}
            >
              <div
                className={`h-full w-full rounded-full origin-left transition-transform duration-300 ease-[cubic-bezier(0.23,1,0.32,1)] ${
                  theme === 'kitty'
                    ? 'bg-gradient-to-r from-pink-500 to-rose-400'
                    : 'bg-gradient-to-r from-[#e11d48] to-amber-400'
                }`}
                style={{ transform: `scaleX(${Math.max(0.02, globalAccuracyPct / 100)})` }}
              />
            </div>
            <span
              className={`text-[12px] font-semibold tabular-nums whitespace-nowrap ${
                theme === 'dark' ? 'text-[#f6f2f4]' : theme === 'kitty' ? 'text-pink-950' : 'text-[#181215]'
              }`}
            >
              {globalAccuracyPct}% · {globalStats.totalAnswered} resp.
            </span>
          </div>
        </div>

        {featuredKit && featuredKitStats && featuredKitTheme && (
          <div className="lg:col-span-5 min-w-0">
            <div
              style={{
                background: theme === 'dark'
                  ? `radial-gradient(ellipse 90% 110% at 0% 0%, ${featuredKitTheme.hex}26 0%, rgba(24, 15, 23, 0.90) 65%)`
                  : theme === 'kitty'
                  ? 'radial-gradient(ellipse 90% 110% at 0% 0%, rgba(236, 72, 153, 0.14) 0%, rgba(255, 248, 252, 0.92) 65%)'
                  : `radial-gradient(ellipse 90% 110% at 0% 0%, ${featuredKitTheme.hex}1f 0%, #ffffff 65%)`,
                borderColor: theme === 'kitty'
                  ? 'rgba(244, 114, 182, 0.40)'
                  : `${featuredKitTheme.hex}${theme === 'dark' ? '3d' : '4a'}`,
                boxShadow: theme === 'dark'
                  ? 'inset 0 1px 0 rgba(255,255,255,0.10), 0 8px 24px -6px rgba(0,0,0,0.55)'
                  : theme === 'kitty'
                  ? 'inset 0 1px 0 rgba(255,255,255,0.95), 0 6px 20px -6px rgba(236,72,153,0.14)'
                  : 'inset 0 1px 0 rgba(255,255,255,0.95), 0 6px 20px -6px rgba(24,18,21,0.07)',
              }}
              className="rounded-2xl p-3.5 border flex items-center justify-between gap-3 relative overflow-hidden"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                  style={
                    theme === 'kitty'
                      ? {
                          backgroundColor: 'rgba(236, 72, 153, 0.12)',
                          border: '1px solid rgba(244, 114, 182, 0.38)',
                        }
                      : {
                          backgroundColor: `${featuredKitTheme.hex}${theme === 'dark' ? '26' : '1f'}`,
                          border: `1px solid ${featuredKitTheme.hex}${theme === 'dark' ? '4a' : '44'}`,
                        }
                  }
                >
                  {renderKitIcon(featuredKit.icon, theme === 'kitty' ? '#db2777' : featuredKitTheme.hex)}
                </div>
                <div className="min-w-0">
                  <div
                    className="text-[11px] font-semibold uppercase tracking-wide"
                    style={{ color: theme === 'kitty' ? '#db2777' : featuredKitTheme.hex }}
                  >
                    Continuar estudiando
                  </div>
                  <div
                    className={`text-[14px] font-semibold truncate tracking-[-0.01em] ${
                      theme === 'dark' ? 'text-[#f6f2f4]' : theme === 'kitty' ? 'text-zinc-950' : 'text-[#181215]'
                    }`}
                  >
                    {featuredKit.title}
                  </div>
                  <div
                    className={`text-[12px] tabular-nums truncate ${
                      theme === 'dark' ? 'text-[#a89ca4]' : theme === 'kitty' ? 'text-pink-800/75' : 'text-[#64595e]'
                    }`}
                  >
                    Nivel {featuredKitStats.level || 1}: {featuredKitStats.smartStudyProgressPercent ?? 0}% · {featuredKitStats.totalQuestions} preg.
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  onSelectKit(featuredKit);
                  onNavigate('smart-study');
                }}
                style={
                  theme === 'kitty'
                    ? {
                        backgroundColor: '#ec4899',
                        borderColor: 'transparent',
                        color: '#ffffff',
                      }
                    : {
                        backgroundColor: theme === 'dark' ? `${featuredKitTheme.hex}26` : featuredKitTheme.hex,
                        borderColor: theme === 'dark' ? `${featuredKitTheme.hex}55` : 'transparent',
                        color: theme === 'dark' ? featuredKitTheme.hex : '#ffffff',
                      }
                }
                className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-full border text-[12px] font-semibold whitespace-nowrap cursor-pointer active:scale-[0.97] transition-[transform,opacity,background-color] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] hover:opacity-90 keep-white"
              >
                <span>Retomar</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </section>

      {/* ── Header de Espacio de Estudio ── */}
      <section className="mb-4 sm:mb-5 w-full max-w-full min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 w-full max-w-full min-w-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <h2 className={`text-lg sm:text-[21px] font-semibold tracking-[-0.02em] truncate ${
              theme === 'dark' ? 'text-[#f6f2f4]' : theme === 'kitty' ? 'text-zinc-950' : 'text-[#181215]'
            }`}>
              Mis Kits de Estudio
            </h2>
            <span
              className={`px-2.5 py-0.5 rounded-full text-[12px] font-medium tabular-nums border shrink-0 ${
                theme === 'dark'
                  ? 'bg-white/[0.06] border-white/10 text-[#a89ca4]'
                  : theme === 'kitty'
                  ? 'bg-pink-100/80 border-pink-200/90 text-pink-700'
                  : 'bg-white border-[#eae3df] text-[#64595e]'
              }`}
            >
              {kits.length} {kits.length === 1 ? 'kit' : 'kits'}
            </span>
          </div>

          {/* Barra de Acciones Globales Unificada */}
          <div
            {...actionsDragScroll.dragProps}
            className={`flex items-center gap-1.5 sm:gap-2 overflow-x-auto pb-1 max-w-full min-w-0 scrollbar-none touch-pan-x select-none ${
              actionsDragScroll.isDragging ? 'cursor-grabbing [&_*]:cursor-grabbing' : 'cursor-grab'
            }`}
          >
            <button
              type="button"
              onClick={() => onNavigate('create', 'topic')}
              className={`active-press px-3.5 py-1.5 rounded-lg font-semibold text-xs flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer shrink-0 ${
                theme === 'dark'
                  ? 'bg-white text-zinc-950 hover:bg-zinc-200'
                  : theme === 'kitty'
                  ? 'bg-pink-500 text-white hover:bg-pink-600 shadow-pink-500/20'
                  : 'bg-zinc-900 text-white hover:bg-zinc-800'
              }`}
            >
              <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
              <span>Nuevo Kit</span>
            </button>

            <button
              type="button"
              onClick={() => setShowMateriaManagerModal(true)}
              className={`active-press text-xs flex items-center gap-1.5 px-3 py-1.5 rounded-lg border transition-colors cursor-pointer font-medium shrink-0 ${
                theme === 'dark'
                  ? 'text-slate-300 hover:text-white bg-white/[0.04] hover:bg-white/[0.08] border-white/[0.08] hover:border-white/15'
                  : 'thea-glass-pill thea-glass-pill-hover text-slate-700 hover:text-zinc-950'
              }`}
              title="Gestionar materias de estudio"
            >
              <FolderEdit className="w-3.5 h-3.5 text-slate-400" />
              <span>Materias</span>
            </button>

            {kits.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  if (isSelectionMode) {
                    setIsSelectionMode(false);
                    setSelectedKitIds(new Set());
                  } else {
                    setIsSelectionMode(true);
                  }
                }}
                className={`active-press text-xs flex items-center gap-1.5 px-3 py-1.5 rounded-lg border font-medium transition-colors cursor-pointer shrink-0 ${
                  isSelectionMode
                    ? theme === 'dark'
                      ? 'bg-white/[0.12] border-white/25 text-white'
                      : theme === 'kitty'
                      ? 'bg-pink-500 text-white border-pink-500 shadow-sm'
                      : 'bg-zinc-900 text-white border-zinc-900 shadow-sm'
                    : theme === 'dark'
                    ? 'text-slate-300 hover:text-white bg-white/[0.04] hover:bg-white/[0.08] border-white/[0.08] hover:border-white/15'
                    : 'thea-glass-pill thea-glass-pill-hover text-slate-700 hover:text-zinc-950'
                }`}
                title={isSelectionMode ? 'Salir del modo selección' : 'Seleccionar libros para cambiarlos de materia o eliminarlos'}
              >
                <CheckSquare className="w-3.5 h-3.5 text-slate-400" />
                <span>{isSelectionMode ? 'Cancelar' : 'Seleccionar'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => onNavigate('analytics')}
              className={`active-press text-xs flex items-center gap-1.5 px-3 py-1.5 rounded-lg border transition-colors cursor-pointer font-medium shrink-0 ${
                theme === 'dark'
                  ? 'text-slate-300 hover:text-white bg-white/[0.04] hover:bg-white/[0.08] border-white/[0.08] hover:border-white/15'
                  : 'thea-glass-pill thea-glass-pill-hover text-slate-700 hover:text-zinc-950'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5 text-slate-400" />
              <span>Analíticas</span>
            </button>
          </div>
        </div>
      </section>

      {/* ── Tus Study Kits ───────────────────────── */}
      <section className="mb-6 w-full max-w-full min-w-0">
        {/* ── Barra de Filtro de Materias ── */}
        {availableMateriasList.length > 0 && (
          <div
            {...materiaDragScroll.dragProps}
            className={`w-full max-w-full min-w-0 flex items-center gap-2 mb-5 overflow-x-auto pb-1.5 scrollbar-none touch-pan-x select-none ${
              materiaDragScroll.isDragging ? 'cursor-grabbing [&_*]:cursor-grabbing' : 'cursor-grab'
            }`}
          >
            <span className="text-xs text-slate-500 flex items-center gap-1 shrink-0 mr-1 font-medium">
              <Filter className="w-3.5 h-3.5 text-slate-400" />
              Materia:
            </span>

            {/* Todas */}
            <button
              type="button"
              onClick={() => setSelectedMateria('all')}
              className={`active-press px-3.5 py-1.5 rounded-full text-xs font-medium shrink-0 cursor-pointer tabular-nums flex items-center gap-2 border transition-[transform,background-color,border-color] ${
                selectedMateria === 'all'
                  ? theme === 'dark'
                    ? 'bg-[#e11d48] text-white border-[#e11d48] shadow-[0_2px_10px_rgba(225,29,72,0.35)]'
                    : theme === 'kitty'
                    ? 'bg-pink-500 text-white border-pink-500 shadow-sm shadow-pink-500/25'
                    : 'bg-[#be123c] text-white border-[#be123c] shadow-[0_2px_10px_rgba(190,18,60,0.28)]'
                  : theme === 'dark'
                  ? 'bg-white/[0.04] border-white/[0.09] text-[#a89ca4] hover:text-[#f6f2f4] hover:border-white/20 hover:bg-white/[0.07]'
                  : theme === 'kitty'
                  ? 'thea-glass-pill thea-glass-pill-hover text-pink-900'
                  : 'bg-white border-[#eae3df] text-[#64595e] hover:text-[#181215] hover:border-[#dcd1cb]'
              }`}
            >
              <span>Todas</span>
              <span className={`text-[10px] px-1.5 py-0.5 rounded-md font-semibold border ${
                selectedMateria === 'all'
                  ? theme === 'dark'
                    ? 'bg-white/[0.10] text-white border-white/15'
                    : 'bg-white/25 text-white keep-white border-transparent'
                  : theme === 'dark'
                  ? 'bg-white/[0.05] text-slate-400 border-white/[0.06]'
                  : theme === 'kitty'
                  ? 'bg-pink-100 text-pink-700 border-pink-200'
                  : 'bg-slate-100 text-slate-700 border-slate-200'
              }`}>
                {kits.length}
              </span>
            </button>

            {/* Chips de Materia con Superficie Unificada Dark Glass (Linear Studio) */}
            {availableMateriasList.map(materia => {
              const isSelected = selectedMateria.trim().toLowerCase() === materia.name.trim().toLowerCase();
              return (
                <button
                  key={materia.name}
                  type="button"
                  onClick={() => setSelectedMateria(materia.name)}
                  className={`active-press px-3.5 py-1.5 rounded-full text-xs font-medium shrink-0 cursor-pointer flex items-center gap-2 border tabular-nums transition-[transform,background-color,border-color] ${
                    isSelected
                      ? theme === 'dark'
                        ? 'bg-[#e11d48] text-white border-[#e11d48] shadow-[0_2px_10px_rgba(225,29,72,0.35)]'
                        : theme === 'kitty'
                        ? 'bg-pink-500 text-white border-pink-500 shadow-sm shadow-pink-500/25'
                        : 'bg-[#be123c] text-white border-[#be123c] shadow-[0_2px_10px_rgba(190,18,60,0.28)]'
                      : theme === 'dark'
                      ? 'bg-white/[0.04] border-white/[0.09] text-[#a89ca4] hover:text-[#f6f2f4] hover:border-white/20 hover:bg-white/[0.07]'
                      : theme === 'kitty'
                      ? 'thea-glass-pill thea-glass-pill-hover text-pink-900'
                      : 'bg-white border-[#eae3df] text-[#64595e] hover:text-[#181215] hover:border-[#dcd1cb]'
                  }`}
                >
                  <span className="tracking-tight">{materia.name}</span>
                  <span className={`text-[10px] px-1.5 py-0.5 rounded-md font-semibold border ${
                    isSelected
                      ? theme === 'dark'
                        ? 'bg-white/[0.10] text-white border-white/15'
                        : 'bg-white/25 text-white keep-white border-transparent'
                      : theme === 'dark'
                      ? 'bg-white/[0.05] text-slate-400 border-white/[0.06]'
                      : theme === 'kitty'
                      ? 'bg-pink-100 text-pink-700 border-pink-200'
                      : 'bg-slate-100 text-slate-700 border-slate-200'
                  }`}>
                    {materia.count}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {kits.length === 0 ? (
          <div className="p-8 sm:p-12 rounded-3xl bg-thea-surface/40 border border-thea-border text-center max-w-xl mx-auto my-4 animate-fadeIn">
            <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-violet-600/15 border border-violet-500/30 flex items-center justify-center text-violet-400">
              <BookOpen className="w-8 h-8" />
            </div>
            <h3 className="text-lg sm:text-xl font-bold text-white mb-2">No tienes ningún Study Kit activo</h3>
            <p className="text-xs sm:text-sm text-slate-400 mb-6 leading-relaxed">
              No tienes ningún kit de estudio creado todavía. Sube tus apuntes, archivos PDF o genera un tema nuevo con Inteligencia Artificial para comenzar.
            </p>
            <div className="flex flex-col sm:flex-row gap-3 justify-center">
              {!userId && onOpenAuth && (
                <button
                  type="button"
                  onClick={onOpenAuth}
                  className="px-5 py-2.5 rounded-xl bg-thea-surface border border-thea-border text-slate-200 hover:text-white hover:bg-thea-surfaceLight font-semibold text-xs sm:text-sm transition-colors duration-150 flex items-center justify-center gap-2 cursor-pointer active:scale-95"
                >
                  <LogIn className="w-4 h-4" />
                  <span>Iniciar Sesión</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onNavigate('create')}
                className="px-6 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-xs sm:text-sm shadow-lg shadow-violet-900/20 transition-colors duration-150 flex items-center justify-center gap-2 cursor-pointer active:scale-95"
              >
                <Plus className="w-4 h-4" />
                <span>Crear nuevo Study Kit</span>
              </button>
            </div>
          </div>
        ) : filteredKits.length === 0 ? (
          <div className="p-8 rounded-2xl bg-thea-surface border border-thea-border text-center my-4">
            <p className="text-sm text-slate-300 mb-3">No hay Study Kits asignados a la materia &quot;{selectedMateria}&quot;.</p>
            <button
              onClick={() => setSelectedMateria('all')}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-violet-600 text-white hover:bg-violet-500 transition-colors cursor-pointer"
            >
              Ver todas las materias
            </button>
          </div>
        ) : (
          <div className="w-full max-w-full min-w-0 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5 sm:gap-4 xl:gap-5">
            {/* Tarjetas de kits con fondo tintado distintivo y espaciado amplio Studio Space */}
            {filteredKits.map((kit, index) => {
              const isActive = currentKit?.id === kit.id;
              const kStats = bookStatsMap.get(kit.id) || getBookRealStats(kit, userId);
              const catKey = (kit.category || 'General').trim().toLowerCase();
              const mTheme = materiaThemeMap.get(catKey) || getMateriaTheme(kit.category, kits, userId);
              const isMenuOpen = kitMenuOpenId === kit.id;
              const smartStudyPct = kStats.smartStudyProgressPercent ?? 0;
              const progressPercent = smartStudyPct > 0
                ? Math.max(6, smartStudyPct)
                : (kStats.level > 1 ? 6 : 0);

              const isKitSelected = selectedKitIds.has(kit.id);

              return (
                <div
                  key={kit.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    if (isSelectionMode) {
                      toggleKitSelection(kit.id);
                    } else {
                      onSelectKit(kit);
                      onNavigate('smart-study');
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      if (isSelectionMode) {
                        toggleKitSelection(kit.id);
                      } else {
                        onSelectKit(kit);
                        onNavigate('smart-study');
                      }
                    }
                  }}
                  style={{
                    background: theme === 'light'
                      ? `radial-gradient(ellipse 120% 90% at 0% 0%, ${mTheme.hex}1c 0%, #ffffff 58%, #fdfaf9 100%)`
                      : theme === 'kitty'
                      ? `radial-gradient(ellipse 130% 95% at 0% 0%, ${mTheme.hex}14 0%, rgba(255, 246, 251, 0.72) 60%, rgba(253, 232, 244, 0.62) 100%)`
                      : `radial-gradient(ellipse 120% 90% at 0% 0%, ${mTheme.hex}24 0%, ${mTheme.cardBgHex} 62%, #11131a 100%)`,
                    borderColor: theme === 'light'
                      ? `${mTheme.hex}38`
                      : theme === 'kitty'
                      ? 'rgba(244, 114, 182, 0.34)'
                      : `${mTheme.hex}38`,
                    animationDelay: `${Math.min(index * 25, 200)}ms`,
                  }}
                  className={`animate-stagger-item study-kit-card glass-specular group relative text-left p-4 sm:p-5 rounded-2xl sm:rounded-[22px] border cursor-pointer overflow-hidden flex flex-col justify-between min-h-[148px] sm:min-h-[172px] transition-transform duration-160 ease-out hover:scale-[1.015] hover:-translate-y-1 active:scale-[0.985] ${
                    isSelectionMode && isKitSelected
                      ? 'ring-2 ring-white/50 border-white shadow-2xl'
                      : isActive
                      ? theme === 'dark' ? 'ring-1 ring-white/30 border-white/40 shadow-2xl' : theme === 'kitty' ? 'ring-1 ring-pink-400/60 border-pink-400/70' : 'ring-1 ring-slate-400/50 border-slate-400/60'
                      : ''
                  }`}
                >
                  {/* Línea de luz superior con el color distintivo de la materia */}
                  <div
                    className="absolute top-0 left-0 right-0 h-[2.5px] pointer-events-none opacity-90 group-hover:opacity-100 transition-opacity duration-200"
                    style={{
                      background: `linear-gradient(90deg, ${mTheme.hex} 0%, ${mTheme.hex}55 60%, transparent 100%)`,
                    }}
                  />

                  {/* Marca de agua ilustrativa interactiva con animación hover pop-up y rotación dinámica */}
                  <div
                    style={{ color: mTheme.hex }}
                    className={`absolute -bottom-2.5 -right-2.5 pointer-events-none select-none z-0 origin-bottom-right transition-transform duration-200 ease-out rotate-[13deg] translate-y-3.5 translate-x-1 ${
                      theme === 'dark' ? 'opacity-40 group-hover:opacity-90' : 'opacity-15 group-hover:opacity-30'
                    } group-hover:rotate-0 group-hover:-translate-y-1.5 group-hover:translate-x-0`}
                  >
                    {renderWatermarkIcon(kit.icon, kit.category, kit.title)}
                  </div>

                  {/* Top Area: Título y Menú de tres puntos */}
                  <div className="flex items-start justify-between gap-2.5 relative z-10 w-full max-w-full min-w-0">
                    <div className="flex items-start gap-2.5 flex-1 min-w-0">
                      {isSelectionMode && (
                        <div
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleKitSelection(kit.id);
                          }}
                          className={`w-5 h-5 rounded-md border flex items-center justify-center transition-colors duration-150 cursor-pointer shrink-0 mt-0.5 ${
                            isKitSelected
                              ? 'bg-white text-zinc-950 border-white shadow-md'
                              : theme === 'dark'
                              ? 'bg-black/50 border-white/30 text-transparent hover:border-white/70'
                              : 'bg-slate-100 border-slate-300 text-transparent hover:border-slate-500'
                          }`}
                        >
                          <Check className="w-3.5 h-3.5 stroke-[3]" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 mb-2 flex-wrap min-w-0">
                          <span
                            className="text-[11px] font-bold tracking-wider uppercase truncate"
                            style={{ color: mTheme.hex }}
                          >
                            {kit.category || 'General'}
                          </span>
                          {kit.sourceLanguage && kit.sourceLanguage !== 'Español' && (
                            <span className="inline-flex items-center gap-1.5 text-[10px] font-medium text-slate-400">
                              <Globe className="w-3 h-3 text-slate-500" />
                              <span>ES (orig. {kit.sourceLanguage})</span>
                            </span>
                          )}
                        </div>
                        <h3 className={`font-bold text-base sm:text-lg leading-snug line-clamp-2 tracking-tight transition-colors break-words ${
                          theme === 'dark' ? 'text-white' : 'text-zinc-950'
                        }`}>
                          {kit.title}
                        </h3>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0" onClick={e => e.stopPropagation()}>
                      {isActive && (
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border shadow-sm whitespace-nowrap ${
                          theme === 'dark'
                            ? 'bg-white/15 text-white border-white/25'
                            : theme === 'kitty'
                            ? 'bg-pink-100 text-pink-700 border-pink-200'
                            : 'bg-slate-100 text-slate-800 border-slate-200'
                        }`}>
                          Activo
                        </span>
                      )}

                      {!isSelectionMode && (
                        <div className="relative">
                          <button
                            type="button"
                            data-kit-menu-trigger="true"
                            aria-haspopup="menu"
                            aria-expanded={isMenuOpen}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (isMenuOpen) {
                                setKitMenuOpenId(null);
                                setKitMenuAnchor(null);
                              } else {
                                const rect = e.currentTarget.getBoundingClientRect();
                                const estMenuHeight = 148;
                                const spaceBelow = window.innerHeight - rect.bottom;
                                const openUp = spaceBelow < estMenuHeight + 16 && rect.top > estMenuHeight + 16;
                                setKitMenuAnchor({
                                  top: openUp ? rect.top - 6 : rect.bottom + 6,
                                  right: Math.max(12, window.innerWidth - rect.right),
                                  openUp,
                                });
                                setKitMenuOpenId(kit.id);
                              }
                            }}
                            title="Opciones de este Study Kit"
                            className={`active-press p-2 sm:p-1.5 min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg transition-[transform,background-color] cursor-pointer ${
                              theme === 'dark'
                                ? isMenuOpen
                                  ? 'bg-white/20 text-white'
                                  : 'text-white/70 hover:text-white hover:bg-white/15'
                                : theme === 'kitty'
                                ? isMenuOpen
                                  ? 'bg-pink-100 text-pink-700'
                                  : 'text-pink-600 hover:text-pink-900 hover:bg-pink-50'
                                : isMenuOpen
                                ? 'bg-slate-200 text-zinc-950'
                                : 'text-slate-600 hover:text-zinc-950 hover:bg-slate-100'
                            }`}
                          >
                            <MoreVertical className="w-4 h-4" />
                          </button>
                        </div>
                    )}
                    </div>
                  </div>

                  {/* Bottom Area: Estadísticas + Micro-barra de progreso con respiración amplia */}
                  <div className="mt-4 sm:mt-5 relative z-10 space-y-2 sm:space-y-2.5 w-full max-w-full min-w-0">
                    {/* Estadísticas del kit */}
                    <div className={`flex items-center gap-2.5 sm:gap-4 text-[11px] sm:text-xs font-semibold flex-wrap tabular-nums w-full max-w-full min-w-0 ${
                      theme === 'dark' ? 'text-white/90' : 'text-slate-800'
                    }`}>
                      <span className="flex items-center gap-1.5" title={`Smart Study - ${kStats.levelName}`}>
                        <Brain className="w-3.5 h-3.5 shrink-0" style={{ color: mTheme.hex }} />
                        <span>
                          Nivel {kStats.level || 1}:{' '}
                          <span className={`font-bold tabular-nums ${theme === 'dark' ? 'text-white' : theme === 'kitty' ? 'text-pink-950' : 'text-zinc-950'}`}>
                            {smartStudyPct}%
                          </span>
                        </span>
                      </span>
                      <span className="flex items-center gap-1.5">
                        <Layers className="w-3.5 h-3.5 shrink-0" style={{ color: mTheme.hex }} />
                        <span>{kStats.flashcardsMastered}/{kStats.flashcardsTotal} cards</span>
                      </span>
                      {kStats.assetsCount > 0 && (
                        <span className="flex items-center gap-1.5">
                          <ImageIcon className={`w-3.5 h-3.5 shrink-0 ${theme === 'dark' ? 'text-white/70' : 'text-slate-700'}`} />
                          <span>{kStats.assetsCount} img</span>
                        </span>
                      )}
                    </div>

                    {/* Barra de progreso de precisión con color distintivo de la materia */}
                    <div className={`w-full h-1.5 rounded-full overflow-hidden ${theme === 'dark' ? 'bg-black/50' : 'bg-slate-200'}`}>
                      <div
                        style={{
                          width: `${progressPercent}%`,
                          backgroundColor: mTheme.hex,
                        }}
                        className="h-full rounded-full transition-[width] duration-300 ease-out shadow-sm"
                      />
                    </div>
                  </div>
                </div>
              );
            })}

            {/* Create New Kit Card con feedback táctil elástico y respiración amplia */}
            <button
              onClick={() => onNavigate('create')}
              className={`group flex flex-col items-center justify-center p-4 sm:p-5 rounded-2xl sm:rounded-[22px] border border-dashed transition-transform duration-160 ease-out hover:scale-[1.015] hover:-translate-y-1 active:scale-[0.985] min-h-[148px] sm:min-h-[172px] cursor-pointer ${
                theme === 'dark'
                  ? 'border-white/15 hover:border-white/35 bg-white/[0.02] hover:bg-white/[0.05] glass-specular'
                  : theme === 'kitty'
                  ? 'border-pink-300/80 hover:border-pink-400 thea-glass-card thea-glass-pill-hover'
                  : 'border-slate-300/80 hover:border-slate-400 thea-glass-card thea-glass-pill-hover'
              }`}
            >
              <div className={`w-11 h-11 rounded-2xl border flex items-center justify-center mb-3 transition-transform duration-160 ${
                theme === 'dark'
                  ? 'bg-white/[0.06] group-hover:bg-white/[0.12] group-hover:scale-110 border-white/10'
                  : theme === 'kitty'
                  ? 'bg-pink-50 group-hover:bg-pink-100 group-hover:scale-110 border-pink-200 text-pink-600'
                  : 'bg-slate-100 group-hover:bg-slate-200 group-hover:scale-110 border-slate-200 text-slate-800'
              }`}>
                <Plus className={`w-5 h-5 transition-colors ${theme === 'dark' ? 'text-white/70 group-hover:text-white' : theme === 'kitty' ? 'text-pink-600' : 'text-slate-800'}`} />
              </div>
              <span className={`text-sm font-semibold transition-colors ${
                theme === 'dark' ? 'text-slate-200 group-hover:text-white' : 'text-zinc-900'
              }`}>
                Nuevo Study Kit
              </span>
              <span className={`text-xs mt-1 ${theme === 'kitty' ? 'text-pink-700/80' : 'text-slate-500'}`}>
                Texto, YouTube, PDF o enlace
              </span>
            </button>
          </div>
        )}
      </section>

      {/* ── Acciones Rápidas (Apple Translucent Utility Tray 4x2) ── */}
      <section className="mb-6">
        <div className="flex items-center justify-between mb-3.5">
          <h2 className={`text-[15px] sm:text-base font-semibold tracking-[-0.02em] flex items-center gap-2.5 ${
            theme === 'dark' ? 'text-white/95' : 'text-zinc-900'
          }`}>
            <span
              aria-hidden="true"
              className={`w-6 h-6 rounded-[8px] border flex items-center justify-center shrink-0 ${
                theme === 'dark'
                  ? 'bg-white/[0.04] border-white/[0.08] text-white/70 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                  : theme === 'kitty'
                  ? 'bg-pink-500/[0.08] border-pink-400/[0.20] text-pink-600 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]'
                  : 'bg-slate-900/[0.04] border-slate-200/80 text-zinc-700 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]'
              }`}
            >
              <Command className="w-3.5 h-3.5 stroke-[1.85]" />
            </span>
            Acciones Rápidas
          </h2>
        </div>

        <div
          className={`rounded-[22px] p-1.5 border backdrop-blur-md transition-colors duration-150 ${
            theme === 'dark'
              ? 'bg-[#150f15]/80 border-[rgba(255,228,234,0.08)] shadow-[0_8px_24px_-6px_rgba(0,0,0,0.55),inset_0_1px_0_rgba(255,255,255,0.10)]'
              : 'thea-glass-card'
          }`}
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-1">
            {QUICK_ACTIONS.map((action) => (
              <button
                key={action.id}
                type="button"
                onClick={() => setSelectedActionForKit(action)}
                className={`group relative flex items-center gap-3 px-3.5 py-3 rounded-[16px] text-left border border-transparent transform-gpu cursor-pointer select-none transition-[transform,background-color,border-color,box-shadow] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.985] focus-visible:outline-none focus-visible:ring-2 ${
                  theme === 'dark'
                    ? 'hover:bg-white/[0.055] active:bg-white/[0.08] hover:border-white/[0.07] hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] focus-visible:ring-white/30'
                    : theme === 'kitty'
                    ? 'hover:bg-pink-50/85 active:bg-pink-100/70 hover:border-pink-200/70 hover:shadow-[0_1px_3px_rgba(236,72,153,0.08),inset_0_1px_0_rgba(255,255,255,0.9)] focus-visible:ring-pink-400/50'
                    : 'hover:bg-slate-900/[0.035] active:bg-slate-900/[0.06] hover:border-slate-200/70 hover:shadow-[0_1px_3px_rgba(15,23,42,0.04),inset_0_1px_0_rgba(255,255,255,0.9)] focus-visible:ring-slate-400/50'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`w-8 h-8 rounded-[10px] border flex items-center justify-center shrink-0 [&>svg]:w-[17px] [&>svg]:h-[17px] transform-gpu transition-[transform,color] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] group-hover:scale-[1.06] ${
                    theme === 'kitty'
                      ? 'bg-pink-500/[0.09] border-pink-300/70 text-pink-600 group-hover:text-pink-700'
                      : theme === 'dark'
                      ? (QUICK_ACTION_ACCENTS[action.id]?.dark || 'bg-white/[0.06] border-white/10 text-slate-200')
                      : (QUICK_ACTION_ACCENTS[action.id]?.light || 'bg-slate-100 border-slate-200 text-slate-700')
                  }`}
                >
                  {action.icon}
                </span>

                <div className="min-w-0 flex-1">
                  <h3
                    className={`text-[13.5px] font-semibold tracking-[-0.015em] leading-snug truncate transition-colors duration-[160ms] ${
                      theme === 'dark'
                        ? 'text-[#f6f2f4] group-hover:text-white'
                        : 'text-[#181215] group-hover:text-black'
                    }`}
                  >
                    {action.label}
                  </h3>
                  <p
                    className={`text-[11.5px] leading-snug truncate mt-0.5 transition-colors duration-[160ms] ${
                      theme === 'dark'
                        ? 'text-[#a89ca4] group-hover:text-[#cfc5cc]'
                        : theme === 'kitty'
                        ? 'text-pink-900/55 group-hover:text-pink-900/75'
                        : 'text-[#64595e] group-hover:text-[#453c40]'
                    }`}
                  >
                    {action.desc}
                  </p>
                </div>

                <ChevronRight
                  className={`w-3.5 h-3.5 shrink-0 opacity-0 -translate-x-1 group-hover:opacity-55 group-hover:translate-x-0 group-focus-visible:opacity-55 group-focus-visible:translate-x-0 transform-gpu transition-[opacity,transform] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] ${
                    theme === 'dark' ? 'text-white' : 'text-zinc-700'
                  }`}
                />
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* ── Modal de Selección de Kit para Acción Rápida ── */}
      {selectedActionForKit && typeof document !== 'undefined' && createPortal(
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 animate-fadeIn"
          onClick={() => setSelectedActionForKit(null)}
        >
          <div
            className={`w-full max-w-lg rounded-2xl sm:rounded-3xl border shadow-2xl overflow-hidden ${
              theme === 'dark'
                ? 'bg-thea-surface border-thea-border text-white'
                : 'thea-glass-modal text-zinc-950'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className={`p-4 sm:p-5 border-b flex items-center justify-between ${
              theme === 'dark'
                ? 'border-thea-border bg-transparent'
                : theme === 'kitty'
                ? 'border-pink-200/60 bg-pink-50/40'
                : 'border-slate-200/70 bg-white/40'
            }`}>
              <div className="flex items-center gap-3">
                <div
                  className={`w-9 h-9 rounded-[11px] border flex items-center justify-center shrink-0 [&>svg]:w-[18px] [&>svg]:h-[18px] ${
                    theme === 'dark'
                      ? 'bg-white/[0.04] border-white/[0.09] text-white/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                      : theme === 'kitty'
                      ? 'bg-pink-500/[0.08] border-pink-400/[0.20] text-pink-600 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]'
                      : 'bg-zinc-900/[0.04] border-zinc-200/80 text-zinc-800 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]'
                  }`}
                >
                  {selectedActionForKit.icon}
                </div>
                <div>
                  <h3 className={`font-bold text-base ${theme === 'dark' ? 'text-white' : 'text-zinc-950'}`}>
                    Abrir {selectedActionForKit.label}
                  </h3>
                  <p className={`text-xs ${theme === 'dark' ? 'text-slate-400' : 'text-slate-500'}`}>
                    Selecciona en cuál de tus libros deseas estudiar
                  </p>
                </div>
              </div>
              <button
                onClick={() => setSelectedActionForKit(null)}
                className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                  theme === 'dark'
                    ? 'text-slate-400 hover:text-white hover:bg-white/5'
                    : 'text-slate-500 hover:text-zinc-950 hover:bg-slate-100'
                }`}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Content */}
            <div className="p-4 sm:p-5 space-y-4">
              <button
                onClick={() => {
                  onNavigate('create');
                  setSelectedActionForKit(null);
                }}
                className={`w-full p-3 rounded-xl border border-dashed flex items-center justify-between text-xs sm:text-sm font-semibold transition-colors duration-150 group cursor-pointer ${
                  theme === 'dark'
                    ? 'border-violet-500/40 hover:border-violet-500 bg-violet-950/20 hover:bg-violet-950/40 text-violet-300'
                    : theme === 'kitty'
                    ? 'border-pink-300 hover:border-pink-400 bg-pink-50 hover:bg-pink-100/70 text-pink-700'
                    : 'border-rose-300 hover:border-rose-400 bg-rose-50 hover:bg-rose-100/70 text-rose-700'
                }`}
              >
                <span className="flex items-center gap-2">
                  <Plus className="w-4 h-4" />
                  Crear un nuevo Study Kit para esta sesión
                </span>
                <ArrowRight className={`w-4 h-4 group-hover:translate-x-1 transition-transform shrink-0 ml-2 ${
                  theme === 'kitty' ? 'text-pink-600' : theme === 'light' ? 'text-rose-600' : 'text-violet-400'
                }`} />
              </button>

              <div className="pt-1">
                <p className={`text-xs font-semibold uppercase tracking-wider mb-2.5 ${
                  theme === 'dark' ? 'text-slate-400' : 'text-slate-500 font-bold'
                }`}>
                  Tus libros disponibles ({kits.length})
                </p>

                {kits.length === 0 ? (
                  <div className={`text-center py-8 text-xs rounded-xl border ${
                    theme === 'dark'
                      ? 'text-slate-400 bg-thea-bg/40 border-thea-border/60'
                      : 'text-slate-500 bg-slate-50 border-slate-200'
                  }`}>
                    No tienes ningún libro creado actualmente.
                  </div>
                ) : (
                  <div className="space-y-2 max-h-[38vh] overflow-y-auto pr-1">
                    {kits.map((kit) => {
                      const isCurrent = currentKit?.id === kit.id;
                      return (
                        <button
                          key={kit.id}
                          onClick={() => {
                            onSelectKit(kit);
                            onNavigate(selectedActionForKit.id);
                            setSelectedActionForKit(null);
                          }}
                          className={`w-full flex items-center justify-between p-3 rounded-xl border text-left transition-colors duration-150 group cursor-pointer ${
                            isCurrent
                              ? theme === 'kitty'
                                ? 'border-pink-400 bg-pink-50/70 ring-1 ring-pink-400/30'
                                : theme === 'light'
                                ? 'border-rose-400 bg-rose-50/70 ring-1 ring-rose-400/30'
                                : 'border-violet-500/70 bg-violet-950/30 ring-1 ring-violet-500/30'
                              : theme === 'kitty'
                              ? 'border-pink-100 bg-pink-50/30 hover:border-pink-200 hover:bg-pink-50/70'
                              : theme === 'light'
                              ? 'border-slate-200 bg-slate-50 hover:border-slate-300 hover:bg-slate-100'
                              : 'border-thea-border bg-thea-bg/50 hover:border-slate-600 hover:bg-thea-surfaceLight'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className={`w-9 h-9 rounded-lg bg-gradient-to-tr ${kit.color || 'from-violet-600 to-indigo-600'} flex items-center justify-center shrink-0 shadow-sm text-white`}>
                              {renderKitIcon(kit.icon)}
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <p className={`text-sm font-semibold truncate ${
                                  theme === 'dark' ? 'text-white' : 'text-zinc-950 font-bold'
                                }`}>
                                  {kit.title}
                                </p>
                                {isCurrent && (
                                  <span className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                    theme === 'kitty'
                                      ? 'bg-pink-100 text-pink-700 border-pink-200'
                                      : theme === 'light'
                                      ? 'bg-rose-100 text-rose-700 border-rose-200'
                                      : 'bg-violet-500/20 text-violet-300 border-violet-500/30'
                                  }`}>
                                    Último abierto
                                  </span>
                                )}
                              </div>
                              <p className={`text-xs truncate ${
                                theme === 'dark' ? 'text-slate-400' : 'text-slate-500'
                              }`}>
                                {kit.category || 'General'} • {kit.questions.length} preguntas
                              </p>
                            </div>
                          </div>
                          <ArrowRight className={`w-4 h-4 group-hover:translate-x-1 transition-all shrink-0 ml-2 ${
                            theme === 'kitty' ? 'text-pink-600' : theme === 'light' ? 'text-rose-600' : 'text-slate-500 group-hover:text-violet-400'
                          }`} />
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Modal Footer */}
            <div className={`p-3 sm:p-4 border-t flex justify-end ${
              theme === 'dark' ? 'border-thea-border bg-thea-surface' : theme === 'kitty' ? 'border-pink-100 bg-pink-50/40' : 'border-slate-100 bg-slate-50'
            }`}>
              <button
                onClick={() => setSelectedActionForKit(null)}
                className={`px-4 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                  theme === 'dark'
                    ? 'text-slate-300 hover:text-white hover:bg-white/5 border-thea-border'
                    : 'text-slate-700 hover:text-zinc-950 hover:bg-slate-100 border-slate-200 bg-white shadow-xs'
                }`}
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* ── Modal de Gestión de Materias (Portal) ── */}
      {showMateriaManagerModal && createPortal(
        <MateriaManagerModal
          kits={kits}
          userId={userId}
          materiaVersion={materiaVersion}
          onClose={() => setShowMateriaManagerModal(false)}
          onMateriasChanged={() => setMateriaVersion(v => v + 1)}
          onUpdateKit={onUpdateKit}
          onChangeCategoryBatch={onChangeCategoryBatch}
          onRenameSelectedFilter={(oldName, newName) => {
            if (selectedMateria.trim().toLowerCase() === oldName.trim().toLowerCase()) {
              setSelectedMateria(newName);
            }
          }}
        />,
        document.body
      )}

      {/* ── Modal de Reasignar Materia a un Kit (Portal) ── */}
      {reassignKitModal && createPortal(
        <ReassignMateriaModal
          kit={reassignKitModal}
          kits={kits}
          userId={userId}
          onClose={() => setReassignKitModal(null)}
          onConfirm={(newCategory) => {
            if (onUpdateKit) {
              onUpdateKit({
                ...reassignKitModal,
                category: newCategory,
              });
            }
            setMateriaVersion(v => v + 1);
            setReassignKitModal(null);
          }}
        />,
        document.body
      )}

      {/* ── Barra Flotante de Acciones en Lote (Portal) ── */}
      {isSelectionMode && createPortal(
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 w-[95%] max-w-xl bg-thea-surface border border-thea-border rounded-2xl shadow-2xl p-3 sm:p-4 flex items-center justify-between gap-3 animate-slideUp">
          <div className="flex items-center gap-2.5 sm:gap-3">
            <div className="w-8 h-8 rounded-xl bg-violet-600/25 border border-violet-500/40 flex items-center justify-center text-violet-300 font-bold text-xs shrink-0">
              {selectedKitIds.size}
            </div>
            <div>
              <p className="text-xs sm:text-sm font-bold text-white whitespace-nowrap">
                {selectedKitIds.size} {selectedKitIds.size === 1 ? 'libro seleccionado' : 'libros seleccionados'}
              </p>
              <button
                type="button"
                onClick={toggleSelectAll}
                className="text-[11px] text-violet-400 hover:text-violet-300 font-semibold underline underline-offset-2 transition-colors cursor-pointer"
              >
                {selectedKitIds.size === filteredKits.length && filteredKits.length > 0
                  ? 'Deseleccionar todos'
                  : `Seleccionar todos (${filteredKits.length})`}
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Cambiar Materia en Lote */}
            <button
              type="button"
              disabled={selectedKitIds.size === 0}
              onClick={() => {
                setBatchSelectedMateria('');
                setBatchNewMateriaName('');
                setShowBatchMateriaModal(true);
              }}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-40 disabled:hover:bg-violet-600 text-white font-semibold text-xs transition-all shadow-md cursor-pointer"
              title="Cambiar materia de los libros seleccionados"
            >
              <FolderInput className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Cambiar Materia</span>
              <span className="sm:hidden">Materia</span>
            </button>

            {/* Eliminar en Lote */}
            <button
              type="button"
              disabled={selectedKitIds.size === 0}
              onClick={() => setShowBatchDeleteModal(true)}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-600/20 hover:bg-rose-600 border border-rose-500/40 text-rose-300 hover:text-white disabled:opacity-40 disabled:hover:bg-rose-600/20 disabled:hover:text-rose-300 font-semibold text-xs transition-all cursor-pointer"
              title="Eliminar libros seleccionados"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Eliminar</span>
            </button>

            {/* Salir de selección */}
            <button
              type="button"
              onClick={() => {
                setIsSelectionMode(false);
                setSelectedKitIds(new Set());
              }}
              className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-thea-surfaceLight transition-colors cursor-pointer"
              title="Cerrar modo selección"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>,
        document.body
      )}

      {/* ── Modal de Cambio de Materia en Lote (Portal) ── */}
      {showBatchMateriaModal && createPortal(
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/70 animate-fadeIn"
          onClick={() => setShowBatchMateriaModal(false)}
        >
          <div
            className={`w-full max-w-md rounded-2xl border shadow-2xl flex flex-col overflow-hidden ${
              theme === 'dark'
                ? 'bg-thea-surface border-thea-border text-slate-100'
                : 'thea-glass-modal text-zinc-950'
            }`}
            onClick={e => e.stopPropagation()}
          >
            {/* Header */}
            <div className={`p-4 sm:p-5 border-b flex items-center justify-between shrink-0 ${
              theme === 'dark'
                ? 'border-thea-border bg-thea-surfaceLight/50'
                : theme === 'kitty'
                ? 'border-pink-200/60 bg-pink-50/40'
                : 'border-slate-200/70 bg-white/40'
            }`}>
              <div className="flex items-center gap-3">
                <div className={`w-10 h-10 rounded-xl border flex items-center justify-center ${
                  theme === 'kitty'
                    ? 'bg-pink-100 border-pink-200 text-pink-600'
                    : theme === 'light'
                    ? 'bg-amber-50 border-amber-200 text-amber-600'
                    : 'bg-amber-500/15 border-amber-500/30 text-amber-400'
                }`}>
                  <FolderInput className="w-5 h-5" />
                </div>
                <div>
                  <h3 className={`text-base sm:text-lg font-bold ${
                    theme === 'dark' ? 'text-white' : 'text-zinc-950'
                  }`}>
                    Cambiar Materia en Lote
                  </h3>
                  <p className={`text-xs ${
                    theme === 'dark' ? 'text-slate-400' : 'text-slate-500'
                  }`}>
                    Asignando a {selectedKitIds.size} {selectedKitIds.size === 1 ? 'libro seleccionado' : 'libros seleccionados'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowBatchMateriaModal(false)}
                className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                  theme === 'dark'
                    ? 'text-slate-400 hover:text-white hover:bg-thea-surfaceLight'
                    : 'text-slate-500 hover:text-zinc-950 hover:bg-slate-100'
                }`}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Body */}
            <div className="p-4 sm:p-5 space-y-4 max-h-[60vh] overflow-y-auto">
              <div>
                <label className={`text-xs font-semibold block mb-2 ${
                  theme === 'dark' ? 'text-slate-300' : 'text-slate-700 font-bold'
                }`}>
                  Selecciona una materia existente:
                </label>
                <div className="flex flex-wrap gap-2 max-h-40 overflow-y-auto p-1 scrollbar-none">
                  {availableMateriasList.map(materia => {
                    const mTheme = materiaThemeMap.get(materia.name.toLowerCase()) || getMateriaTheme(materia.name, kits, userId);
                    const isChosen = batchSelectedMateria.trim().toLowerCase() === materia.name.trim().toLowerCase() && !batchNewMateriaName.trim();
                    return (
                      <button
                        key={materia.name}
                        type="button"
                        onClick={() => {
                          setBatchSelectedMateria(materia.name);
                          setBatchNewMateriaName('');
                        }}
                        className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 border transition-all cursor-pointer ${
                          isChosen
                            ? theme === 'kitty'
                              ? 'ring-2 ring-pink-500 shadow-md bg-pink-100 border-pink-400 text-pink-950 font-bold'
                              : theme === 'light'
                              ? 'ring-2 ring-rose-500 shadow-md bg-rose-100 border-rose-400 text-rose-950 font-bold'
                              : 'ring-2 ring-violet-500 shadow-md bg-violet-600/30 border-violet-500 text-white'
                            : theme === 'kitty'
                            ? 'bg-pink-50/50 hover:bg-pink-100/60 border-pink-200 text-pink-800'
                            : theme === 'light'
                            ? 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-800'
                            : `${mTheme.chipInactiveClass} hover:border-white/30`
                        }`}
                      >
                        <span>{materia.name}</span>
                        <span className="text-[10px] opacity-70">({materia.count})</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className={`text-xs font-semibold block mb-1.5 ${
                  theme === 'dark' ? 'text-slate-300' : 'text-slate-700 font-bold'
                }`}>
                  O escribe una nueva materia:
                </label>
                <input
                  type="text"
                  placeholder="Ej. Farmacología, Cardiología, Genética..."
                  value={batchNewMateriaName}
                  onChange={(e) => {
                    setBatchNewMateriaName(e.target.value);
                    if (e.target.value.trim()) {
                      setBatchSelectedMateria('');
                    }
                  }}
                  className={`w-full border rounded-xl px-3.5 py-2.5 text-xs focus:outline-none transition-colors ${
                    theme === 'dark'
                      ? 'bg-thea-bg border-thea-border text-white placeholder:text-slate-500 focus:border-violet-500'
                      : theme === 'kitty'
                      ? 'bg-pink-50/40 border-pink-200 text-zinc-950 placeholder:text-pink-300 focus:border-pink-500'
                      : 'bg-slate-50 border-slate-200 text-zinc-950 placeholder:text-slate-400 focus:border-rose-500'
                  }`}
                />
              </div>

              {/* Vista previa de libros afectados */}
              <div>
                <span className={`text-[11px] font-semibold block mb-1.5 ${
                  theme === 'dark' ? 'text-slate-400' : 'text-slate-500 font-bold'
                }`}>
                  Libros seleccionados ({selectedKitIds.size}):
                </span>
                <div className={`border rounded-xl p-2.5 max-h-28 overflow-y-auto space-y-1 scrollbar-none ${
                  theme === 'dark'
                    ? 'bg-thea-bg/80 border-thea-border text-slate-300'
                    : theme === 'kitty'
                    ? 'bg-pink-50/40 border-pink-200 text-zinc-950'
                    : 'bg-slate-50 border-slate-200 text-zinc-950'
                }`}>
                  {kits.filter(k => selectedKitIds.has(k.id)).map(k => (
                    <div key={k.id} className="text-[11px] flex items-center gap-2 truncate">
                      <BookOpen className={`w-3.5 h-3.5 shrink-0 ${theme === 'kitty' ? 'text-pink-500' : theme === 'light' ? 'text-rose-600' : 'text-slate-400'}`} />
                      <span className="truncate">{k.title}</span>
                      <span className="text-[10px] opacity-70 shrink-0 ml-auto">({k.category || 'General'})</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className={`p-3 sm:p-4 border-t flex items-center justify-end gap-2 shrink-0 ${
              theme === 'dark' ? 'border-thea-border bg-thea-surfaceLight/50' : theme === 'kitty' ? 'border-pink-100 bg-pink-50/40' : 'border-slate-100 bg-slate-50'
            }`}>
              <button
                type="button"
                onClick={() => setShowBatchMateriaModal(false)}
                className={`px-4 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer border ${
                  theme === 'dark'
                    ? 'text-slate-400 hover:text-white hover:bg-thea-surfaceLight border-transparent'
                    : 'text-slate-700 hover:text-zinc-950 hover:bg-slate-100 border-slate-200 bg-white shadow-xs'
                }`}
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={!batchSelectedMateria.trim() && !batchNewMateriaName.trim()}
                onClick={handleConfirmBatchMateria}
                className={`px-4 py-2 rounded-xl text-xs font-bold disabled:opacity-40 text-white transition-all shadow-md cursor-pointer flex items-center gap-1.5 ${
                  theme === 'kitty'
                    ? 'bg-pink-500 hover:bg-pink-600 shadow-pink-500/30'
                    : theme === 'light'
                    ? 'bg-rose-600 hover:bg-rose-700 shadow-rose-600/25'
                    : 'bg-violet-600 hover:bg-violet-500 shadow-violet-900/30'
                }`}
              >
                <Check className="w-4 h-4" />
                <span>Aplicar a {selectedKitIds.size} {selectedKitIds.size === 1 ? 'libro' : 'libros'}</span>
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* ── Modal de Confirmación de Eliminación en Lote (Portal) ── */}
      {showBatchDeleteModal && createPortal(
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/70 animate-fadeIn"
          onClick={() => setShowBatchDeleteModal(false)}
        >
          <div
            className={`w-full max-w-md rounded-2xl border shadow-2xl flex flex-col overflow-hidden ${
              theme === 'dark'
                ? 'bg-thea-surface border-rose-500/40 text-slate-100'
                : 'thea-glass-modal text-zinc-950 border-rose-300/70'
            }`}
            onClick={e => e.stopPropagation()}
          >
            {/* Header */}
            <div className={`p-4 sm:p-5 border-b flex items-center justify-between shrink-0 ${
              theme === 'dark' ? 'border-thea-border bg-thea-surfaceLight/50' : theme === 'kitty' ? 'border-pink-100 bg-pink-50/70' : 'border-rose-100 bg-rose-50/70'
            }`}>
              <div className="flex items-center gap-3">
                <div className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                  theme === 'dark' ? 'bg-rose-500/15 border-rose-500/30 text-rose-400' : 'bg-rose-100 border-rose-200 text-rose-600'
                }`}>
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className={`text-base sm:text-lg font-bold ${theme === 'dark' ? 'text-white' : 'text-zinc-950'}`}>
                    ¿Eliminar {selectedKitIds.size} {selectedKitIds.size === 1 ? 'Study Kit' : 'Study Kits'}?
                  </h3>
                  <p className={`text-xs ${theme === 'dark' ? 'text-rose-300/80' : 'text-rose-600 font-medium'}`}>
                    Esta acción es irreversible
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowBatchDeleteModal(false)}
                className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                  theme === 'dark' ? 'text-slate-400 hover:text-white hover:bg-thea-surfaceLight' : 'text-slate-500 hover:text-zinc-950 hover:bg-slate-100'
                }`}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Body */}
            <div className="p-4 sm:p-5 space-y-3">
              <p className={`text-xs leading-relaxed ${theme === 'dark' ? 'text-slate-300' : 'text-slate-600'}`}>
                Se eliminarán permanentemente los siguientes {selectedKitIds.size} libros, incluyendo todas sus preguntas, resúmenes, fichas y progreso registrado:
              </p>

              {/* Lista previa de libros a eliminar */}
              <div className={`border rounded-xl p-2.5 max-h-36 overflow-y-auto space-y-1.5 scrollbar-none ${
                theme === 'dark'
                  ? 'bg-thea-bg/80 border-thea-border text-slate-300'
                  : theme === 'kitty'
                  ? 'bg-pink-50/30 border-pink-200 text-zinc-950'
                  : 'bg-slate-50 border-slate-200 text-zinc-950'
              }`}>
                {kits.filter(k => selectedKitIds.has(k.id)).map(k => (
                  <div key={k.id} className="text-xs flex items-center gap-2">
                    <BookOpen className={`w-3.5 h-3.5 shrink-0 ${theme === 'kitty' ? 'text-pink-500' : theme === 'light' ? 'text-rose-600' : 'text-slate-400'}`} />
                    <span className="truncate">{k.title}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Footer */}
            <div className={`p-3 sm:p-4 border-t flex items-center justify-end gap-2 shrink-0 ${
              theme === 'dark' ? 'border-thea-border bg-thea-surfaceLight/50' : theme === 'kitty' ? 'border-pink-100 bg-pink-50/40' : 'border-slate-100 bg-slate-50'
            }`}>
              <button
                type="button"
                onClick={() => setShowBatchDeleteModal(false)}
                className={`px-4 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer border ${
                  theme === 'dark'
                    ? 'text-slate-400 hover:text-white hover:bg-thea-surfaceLight border-transparent'
                    : 'text-slate-700 hover:text-zinc-950 hover:bg-slate-100 border-slate-200 bg-white shadow-xs'
                }`}
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmBatchDelete}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-500 text-white transition-all shadow-md shadow-rose-950/40 cursor-pointer flex items-center gap-1.5"
              >
                <Trash2 className="w-4 h-4" />
                <span>Eliminar {selectedKitIds.size} {selectedKitIds.size === 1 ? 'libro' : 'libros'}</span>
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Menú contextual del Study Kit renderizado mediante Portal por encima de cualquier tarjeta */}
      {kitMenuOpenId && kitMenuAnchor && typeof document !== 'undefined' && (() => {
        const activeMenuKit = kits.find(k => k.id === kitMenuOpenId);
        if (!activeMenuKit) return null;
        return createPortal(
          <div
            ref={kitMenuRef}
            role="menu"
            style={{
              top: `${kitMenuAnchor.top}px`,
              right: `${kitMenuAnchor.right}px`,
              transform: kitMenuAnchor.openUp ? 'translateY(-100%)' : 'none',
              transformOrigin: kitMenuAnchor.openUp ? 'bottom right' : 'top right',
            }}
            className={`fixed z-[9999] w-48 rounded-2xl border py-1.5 backdrop-blur-xl animate-fadeIn ${
              theme === 'dark'
                ? 'bg-[#120d1e]/[0.98] border-white/[0.15] text-slate-200 shadow-[0_16px_42px_rgba(0,0,0,0.88),inset_0_1px_0_rgba(255,255,255,0.14)]'
                : theme === 'kitty'
                ? 'bg-[#fff7fb]/[0.98] border-pink-200 text-pink-950 shadow-[0_14px_34px_rgba(236,72,153,0.18)]'
                : 'bg-white/[0.98] border-slate-200 text-zinc-950 shadow-[0_14px_34px_rgba(15,23,42,0.16)]'
            }`}
            onClick={e => e.stopPropagation()}
          >
            {onShareKit && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setKitMenuOpenId(null);
                  setKitMenuAnchor(null);
                  onShareKit(activeMenuKit);
                }}
                className={`w-full px-3.5 py-2 text-left text-xs flex items-center gap-2 transition-[background-color,color,transform] duration-150 cursor-pointer active:scale-[0.98] ${
                  theme === 'dark'
                    ? 'text-slate-200 hover:bg-white/[0.08] hover:text-white'
                    : theme === 'kitty'
                    ? 'text-pink-900 hover:bg-pink-100/70 font-medium'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-zinc-950 font-medium'
                }`}
              >
                <Share2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                <span>Compartir Kit</span>
              </button>
            )}

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setKitMenuOpenId(null);
                setKitMenuAnchor(null);
                setReassignKitModal(activeMenuKit);
              }}
              className={`w-full px-3.5 py-2 text-left text-xs flex items-center gap-2 transition-[background-color,color,transform] duration-150 cursor-pointer active:scale-[0.98] ${
                theme === 'dark'
                  ? 'text-slate-200 hover:bg-white/[0.08] hover:text-white'
                  : theme === 'kitty'
                  ? 'text-pink-900 hover:bg-pink-100/70 font-medium'
                  : 'text-slate-700 hover:bg-slate-100 hover:text-zinc-950 font-medium'
              }`}
            >
              <FolderInput className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <span>Cambiar Materia</span>
            </button>

            {onDeleteKit && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setKitMenuOpenId(null);
                  setKitMenuAnchor(null);
                  if (window.confirm(`¿Seguro que deseas eliminar el Study Kit "${activeMenuKit.title}"?`)) {
                    onDeleteKit(activeMenuKit.id);
                  }
                }}
                className={`w-full px-3.5 py-2 mt-0.5 text-left text-xs flex items-center gap-2 transition-[background-color,color,transform] duration-150 cursor-pointer active:scale-[0.98] border-t ${
                  theme === 'dark'
                    ? 'text-rose-400 hover:bg-rose-950/50 hover:text-rose-300 border-white/[0.08]'
                    : 'text-rose-600 hover:bg-rose-50 hover:text-rose-700 border-slate-100 font-medium'
                }`}
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                <span>Eliminar Kit</span>
              </button>
            )}
          </div>,
          document.body
        );
      })()}

    </div>
  );
};

// ── Componente: Modal de Gestión de Materias ──────────────────

interface MateriaManagerModalProps {
  kits: StudyKit[];
  userId?: string | null;
  materiaVersion: number;
  onClose: () => void;
  onMateriasChanged: () => void;
  onUpdateKit?: (kit: StudyKit) => void;
  onChangeCategoryBatch?: (kitIds: string[], newCategory: string) => void;
  onRenameSelectedFilter?: (oldName: string, newName: string) => void;
}

const MateriaManagerModal: React.FC<MateriaManagerModalProps> = ({
  kits,
  userId = null,
  materiaVersion,
  onClose,
  onMateriasChanged,
  onUpdateKit,
  onChangeCategoryBatch,
  onRenameSelectedFilter,
}) => {
  const { theme } = useTheme();
  const activeMaterias = React.useMemo(() => getAllAvailableMaterias(kits, userId), [kits, userId, materiaVersion]);
  const [editingMateriaName, setEditingMateriaName] = React.useState<string | null>(null);
  const [editingName, setEditingName] = React.useState('');
  const [editingColor, setEditingColor] = React.useState('blue');

  const paletteKeys = Object.keys(OPAQUE_DARK_PALETTES);

  const handleStartEdit = (m: { name: string; colorId: string }) => {
    setEditingMateriaName(m.name);
    setEditingName(m.name);
    setEditingColor(m.colorId);
  };

  const handleSaveEdit = (oldName: string) => {
    const trimmed = editingName.trim();
    if (!trimmed) return;
    updateCustomMateria(oldName, trimmed, editingColor, userId);

    if (trimmed.toLowerCase() !== oldName.toLowerCase()) {
      const matchingIds = kits
        .filter(k => (k.category || 'General').trim().toLowerCase() === oldName.trim().toLowerCase())
        .map(k => k.id);

      if (matchingIds.length > 0) {
        if (onChangeCategoryBatch) {
          onChangeCategoryBatch(matchingIds, trimmed);
        } else if (onUpdateKit) {
          const matchingSet = new Set(matchingIds);
          kits.forEach(k => {
            if (matchingSet.has(k.id)) {
              onUpdateKit({ ...k, category: trimmed });
            }
          });
        }
      }
      onRenameSelectedFilter?.(oldName, trimmed);
    }

    setEditingMateriaName(null);
    onMateriasChanged();
  };

  const handleDelete = (materiaName: string) => {
    const kitsWithMateria = kits.filter(k => (k.category || '').toLowerCase() === materiaName.toLowerCase());
    const confirmMsg = `¿Deseas reasignar los libros de "${materiaName}" a la materia "General"?`;
    if (window.confirm(confirmMsg)) {
      deleteCustomMateria(materiaName, userId);
      if (kitsWithMateria.length > 0) {
        if (onChangeCategoryBatch) {
          onChangeCategoryBatch(kitsWithMateria.map(k => k.id), 'General');
        } else if (onUpdateKit) {
          kitsWithMateria.forEach(k => {
            onUpdateKit({ ...k, category: 'General' });
          });
        }
      }
      onRenameSelectedFilter?.(materiaName, 'General');
      onMateriasChanged();
    }
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/70 animate-fadeIn"
      onClick={onClose}
    >
      <div
        className={`w-full max-w-xl max-h-[85vh] rounded-2xl border shadow-2xl flex flex-col overflow-hidden ${
          theme === 'dark'
            ? 'bg-thea-surface border-thea-border text-slate-100'
            : 'thea-glass-modal text-zinc-950'
        }`}
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className={`p-4 sm:p-5 border-b flex items-center justify-between shrink-0 ${
          theme === 'dark' ? 'border-thea-border bg-thea-surfaceLight/50' : theme === 'kitty' ? 'border-pink-200/60 bg-pink-50/40' : 'border-slate-200/70 bg-white/40'
        }`}>
          <div className="flex items-center gap-3">
            <div className={`w-10 h-10 rounded-xl border flex items-center justify-center ${
              theme === 'kitty'
                ? 'bg-pink-100 border-pink-200 text-pink-600'
                : theme === 'light'
                ? 'bg-amber-50 border-amber-200 text-amber-600'
                : 'bg-amber-500/15 border-amber-500/30 text-amber-400'
            }`}>
              <FolderEdit className="w-5 h-5" />
            </div>
            <div>
              <h2 className={`text-base sm:text-lg font-bold ${
                theme === 'dark' ? 'text-white' : 'text-zinc-950'
              }`}>
                Materias Activas
              </h2>
              <p className={`text-xs ${
                theme === 'dark' ? 'text-slate-400' : 'text-slate-500'
              }`}>
                Personaliza los colores de tus materias y renómbralas
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
              theme === 'dark'
                ? 'text-slate-400 hover:text-white hover:bg-thea-surfaceLight'
                : 'text-slate-500 hover:text-zinc-950 hover:bg-slate-100'
            }`}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content Scrollable */}
        <div className="p-4 sm:p-6 overflow-y-auto space-y-4 flex-1">
          {activeMaterias.length === 0 ? (
            <p className={`text-sm text-center py-6 ${theme === 'dark' ? 'text-slate-400' : 'text-slate-500'}`}>
              No hay materias activas actualmente. Se crearán automáticamente a medida que subas o crees Study Kits.
            </p>
          ) : (
            <div className="space-y-2.5">
              {activeMaterias.map(m => {
                const isEditing = editingMateriaName === m.name;

                if (isEditing) {
                  return (
                    <div
                      key={m.name}
                      className={`p-3.5 rounded-xl border space-y-2.5 ${
                        theme === 'dark'
                          ? 'bg-thea-surfaceLight/80 border-amber-500/50'
                          : theme === 'kitty'
                          ? 'bg-pink-50/60 border-pink-300'
                          : 'bg-amber-50/60 border-amber-300'
                      }`}
                    >
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={editingName}
                          onChange={e => setEditingName(e.target.value)}
                          className={`flex-1 border rounded-lg px-2.5 py-1.5 text-xs focus:outline-none ${
                            theme === 'dark'
                              ? 'bg-thea-bg border-thea-border text-white focus:border-amber-500'
                              : 'bg-white border-slate-300 text-zinc-950 focus:border-amber-500'
                          }`}
                        />
                        <button
                          type="button"
                          onClick={() => handleSaveEdit(m.name)}
                          className="px-3 py-1.5 rounded-lg bg-amber-500 text-slate-950 font-bold text-xs hover:bg-amber-400 cursor-pointer shadow-xs"
                        >
                          Guardar
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingMateriaName(null)}
                          className={`px-2.5 py-1.5 rounded-lg text-xs border cursor-pointer ${
                            theme === 'dark'
                              ? 'bg-thea-surface text-slate-300 hover:text-white border-thea-border'
                              : 'bg-white text-slate-700 hover:bg-slate-100 border-slate-200'
                          }`}
                        >
                          Cancelar
                        </button>
                      </div>

                      {/* Paleta color en edicion */}
                      <div className="flex flex-wrap gap-1.5 pt-1 max-h-48 overflow-y-auto pr-1">
                        {paletteKeys.map(key => {
                          const p = OPAQUE_DARK_PALETTES[key];
                          return (
                            <button
                              key={key}
                              type="button"
                              onClick={() => setEditingColor(key)}
                              style={{ backgroundColor: p.cardBgHex }}
                              className={`px-2 py-1 rounded border text-[10px] flex items-center gap-1 cursor-pointer ${
                                editingColor === key ? 'border-amber-400 ring-1 ring-amber-400' : 'border-white/10'
                              }`}
                            >
                              <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: p.hex }} />
                              <span className="text-white keep-white">{p.name}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                }

                const palDef = OPAQUE_DARK_PALETTES[m.colorId] || OPAQUE_DARK_PALETTES.slate;

                return (
                  <div
                    key={m.name}
                    className={`p-3 rounded-xl border flex items-center justify-between transition-colors ${
                      theme === 'dark'
                        ? 'border-white/[0.08] bg-white/[0.03]'
                        : theme === 'kitty'
                        ? 'border-pink-200 bg-pink-50/30'
                        : 'border-slate-200 bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="w-3 h-3 rounded-full shrink-0 ring-1 ring-white/20"
                        style={{ backgroundColor: palDef.hex }}
                        title={palDef.name}
                      />
                      <span className={`text-xs sm:text-sm font-semibold truncate ${
                        theme === 'dark' ? 'text-white' : 'text-zinc-950 font-bold'
                      }`}>
                        {m.name}
                      </span>
                      <span className={`text-[10px] px-2 py-0.5 rounded-md font-medium tabular-nums border ${
                        theme === 'dark'
                          ? 'bg-white/[0.05] text-slate-400 border-white/[0.08]'
                          : theme === 'kitty'
                          ? 'bg-pink-100 text-pink-700 border-pink-200 font-bold'
                          : 'bg-slate-200 text-slate-700 border-slate-300 font-bold'
                      }`}>
                        {m.count} {m.count === 1 ? 'kit' : 'kits'}
                      </span>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleStartEdit(m)}
                        className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                          theme === 'dark'
                            ? 'text-slate-400 hover:text-white hover:bg-thea-surfaceLight'
                            : 'text-slate-500 hover:text-zinc-950 hover:bg-slate-200/60'
                        }`}
                        title="Personalizar color o nombre"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      {m.name.toLowerCase() !== 'general' && (
                        <button
                          type="button"
                          onClick={() => handleDelete(m.name)}
                          className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                            theme === 'dark'
                              ? 'text-slate-500 hover:text-rose-400 hover:bg-rose-950/40'
                              : 'text-slate-400 hover:text-rose-600 hover:bg-rose-50'
                          }`}
                          title="Reasignar a General"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className={`p-3 sm:p-4 border-t flex justify-end shrink-0 ${
          theme === 'dark' ? 'border-thea-border bg-thea-surfaceLight/50' : theme === 'kitty' ? 'border-pink-100 bg-pink-50/40' : 'border-slate-100 bg-slate-50'
        }`}>
          <button
            onClick={onClose}
            className={`px-5 py-2 rounded-xl text-xs sm:text-sm font-semibold border transition-colors cursor-pointer ${
              theme === 'dark'
                ? 'text-slate-200 hover:text-white bg-thea-surfaceLight hover:bg-thea-surfaceLight/80 border-thea-border'
                : 'text-slate-700 hover:text-zinc-950 bg-white hover:bg-slate-100 border-slate-200 shadow-xs'
            }`}
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

// ── Componente: Modal para Reasignar Materia a un Kit ─────────

interface ReassignMateriaModalProps {
  kit: StudyKit;
  kits: StudyKit[];
  userId?: string | null;
  onClose: () => void;
  onConfirm: (newCategory: string) => void;
}

const ReassignMateriaModal: React.FC<ReassignMateriaModalProps> = ({
  kit,
  kits,
  userId = null,
  onClose,
  onConfirm,
}) => {
  const { theme } = useTheme();
  const currentCategory = kit.category || 'General';
  const availableMaterias = React.useMemo(() => getAllAvailableMaterias(kits, userId), [kits, userId]);

  const [selectedTarget, setSelectedTarget] = React.useState<string>(currentCategory);
  const [isCreatingNew, setIsCreatingNew] = React.useState(false);
  const [newMateriaInput, setNewMateriaInput] = React.useState('');
  const [newMateriaColor, setNewMateriaColor] = React.useState('blue');

  const paletteKeys = Object.keys(OPAQUE_DARK_PALETTES);

  const handleSave = () => {
    if (isCreatingNew) {
      const trimmed = newMateriaInput.trim();
      if (!trimmed) return;
      addCustomMateria(trimmed, newMateriaColor, userId);
      onConfirm(trimmed);
    } else {
      onConfirm(selectedTarget);
    }
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/70 animate-fadeIn"
      onClick={onClose}
    >
      <div
        className={`w-full max-w-lg rounded-2xl border shadow-2xl flex flex-col overflow-hidden ${
          theme === 'dark'
            ? 'bg-thea-surface border-thea-border text-slate-100'
            : 'thea-glass-modal text-zinc-950'
        }`}
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className={`p-4 sm:p-5 border-b flex items-center justify-between shrink-0 ${
          theme === 'dark' ? 'border-thea-border bg-thea-surfaceLight/50' : theme === 'kitty' ? 'border-pink-200/60 bg-pink-50/40' : 'border-slate-200/70 bg-white/40'
        }`}>
          <div className="flex items-center gap-3">
            <div className={`w-10 h-10 rounded-xl border flex items-center justify-center ${
              theme === 'kitty' ? 'bg-pink-100 border-pink-200 text-pink-600' : theme === 'light' ? 'bg-rose-50 border-rose-200 text-rose-600' : 'bg-violet-600/15 border-violet-500/30 text-violet-400'
            }`}>
              <FolderInput className="w-5 h-5" />
            </div>
            <div>
              <h2 className={`text-sm sm:text-base font-bold ${theme === 'dark' ? 'text-white' : 'text-zinc-950'}`}>
                Reasignar Materia
              </h2>
              <p className={`text-xs truncate max-w-[280px] sm:max-w-sm ${theme === 'dark' ? 'text-slate-400' : 'text-slate-500'}`}>
                {kit.title}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
              theme === 'dark' ? 'text-slate-400 hover:text-white hover:bg-thea-surfaceLight' : 'text-slate-500 hover:text-zinc-950 hover:bg-slate-100'
            }`}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-4 sm:p-6 overflow-y-auto space-y-4 max-h-[70vh]">
          <div className={`p-3 rounded-xl border text-xs flex items-center justify-between ${
            theme === 'dark'
              ? 'bg-thea-surfaceLight/60 border-thea-border text-slate-400'
              : theme === 'kitty'
              ? 'bg-pink-50/40 border-pink-200 text-pink-800'
              : 'bg-slate-50 border-slate-200 text-slate-700'
          }`}>
            <span>Materia actual del kit:</span>
            <span className={`font-bold px-2 py-0.5 rounded border ${
              theme === 'dark'
                ? 'bg-thea-surface border-thea-border text-white'
                : theme === 'kitty'
                ? 'bg-white border-pink-200 text-pink-700'
                : 'bg-white border-slate-300 text-zinc-950'
            }`}>
              {currentCategory}
            </span>
          </div>

          {!isCreatingNew ? (
            <div className="space-y-2">
              <label className={`text-xs font-semibold block ${theme === 'dark' ? 'text-slate-300' : 'text-slate-700 font-bold'}`}>
                Selecciona la nueva materia:
              </label>
              <div className="space-y-1.5 max-h-[40vh] overflow-y-auto pr-1">
                {availableMaterias.map(m => {
                  const isSelected = selectedTarget.toLowerCase() === m.name.toLowerCase();
                  return (
                    <button
                      key={m.name}
                      type="button"
                      onClick={() => setSelectedTarget(m.name)}
                      className={`w-full p-3 rounded-xl border text-left flex items-center justify-between transition-all cursor-pointer ${
                        isSelected
                          ? theme === 'kitty'
                            ? 'bg-pink-100/70 border-pink-400 ring-1 ring-pink-400/40 shadow-sm'
                            : theme === 'light'
                            ? 'bg-rose-50 border-rose-400 ring-1 ring-rose-400/40 shadow-sm'
                            : 'bg-white/[0.10] border-white/30 ring-1 ring-white/20 shadow-md'
                          : theme === 'kitty'
                          ? 'bg-pink-50/30 hover:bg-pink-50/70 border-pink-200 text-pink-900'
                          : theme === 'light'
                          ? 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-800'
                          : 'bg-white/[0.03] hover:bg-white/[0.06] border-white/[0.08]'
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <span className={`text-xs sm:text-sm font-semibold ${
                          theme === 'dark' ? 'text-white' : 'text-zinc-950 font-bold'
                        }`}>
                          {m.name}
                        </span>
                        <span className={`text-[10px] px-2 py-0.5 rounded-md font-medium tabular-nums border ${
                          theme === 'dark'
                            ? 'bg-white/[0.05] text-slate-400 border-white/[0.08]'
                            : theme === 'kitty'
                            ? 'bg-pink-100 text-pink-700 border-pink-200 font-bold'
                            : 'bg-slate-200 text-slate-700 border-slate-300 font-bold'
                        }`}>
                          {m.count} {m.count === 1 ? 'kit' : 'kits'}
                        </span>
                      </div>

                      {isSelected && (
                        <Check className={`w-4 h-4 shrink-0 ${theme === 'kitty' ? 'text-pink-600' : theme === 'light' ? 'text-rose-600' : 'text-violet-400'}`} />
                      )}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => setIsCreatingNew(true)}
                className={`w-full mt-2 py-2 px-3 rounded-xl border border-dashed flex items-center justify-center gap-1.5 transition-colors cursor-pointer text-xs font-semibold ${
                  theme === 'kitty'
                    ? 'border-pink-300 hover:border-pink-400 text-pink-700 hover:bg-pink-50'
                    : theme === 'light'
                    ? 'border-rose-300 hover:border-rose-400 text-rose-700 hover:bg-rose-50'
                    : 'border-thea-border hover:border-violet-500 text-slate-400 hover:text-violet-300'
                }`}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Crear y asignar a una materia nueva</span>
              </button>
            </div>
          ) : (
            <div className={`space-y-3 p-4 rounded-xl border ${
              theme === 'dark'
                ? 'bg-thea-surfaceLight/60 border-thea-border'
                : theme === 'kitty'
                ? 'bg-pink-50/40 border-pink-200'
                : 'bg-slate-50 border-slate-200'
            }`}>
              <div className="flex items-center justify-between">
                <span className={`text-xs font-bold ${theme === 'kitty' ? 'text-pink-600' : theme === 'light' ? 'text-rose-600' : 'text-amber-400'}`}>
                  Crear nueva materia:
                </span>
                <button
                  type="button"
                  onClick={() => setIsCreatingNew(false)}
                  className={`text-[11px] cursor-pointer ${theme === 'dark' ? 'text-slate-400 hover:text-white' : 'text-slate-500 hover:text-zinc-950 font-medium'}`}
                >
                  Volver a existentes
                </button>
              </div>

              <input
                type="text"
                value={newMateriaInput}
                onChange={e => setNewMateriaInput(e.target.value)}
                placeholder="Nombre de la nueva materia..."
                className={`w-full border rounded-xl px-3 py-2 text-xs sm:text-sm focus:outline-none ${
                  theme === 'dark'
                    ? 'bg-thea-bg border-thea-border text-white focus:border-amber-500'
                    : 'bg-white border-slate-300 text-zinc-950 focus:border-rose-500'
                }`}
              />

              <div>
                <label className={`text-[11px] font-semibold block mb-1.5 ${theme === 'dark' ? 'text-slate-400' : 'text-slate-600 font-bold'}`}>
                  Color de materia:
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 max-h-52 overflow-y-auto pr-1">
                  {paletteKeys.map(key => {
                    const pal = OPAQUE_DARK_PALETTES[key];
                    const isSelected = newMateriaColor === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setNewMateriaColor(key)}
                        style={{ backgroundColor: pal.cardBgHex }}
                        className={`p-1.5 rounded-lg border text-left flex items-center gap-1.5 text-[10px] cursor-pointer ${
                          isSelected ? 'border-amber-400 ring-1 ring-amber-400' : 'border-white/10'
                        }`}
                      >
                        <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: pal.hex }} />
                        <span className="text-white keep-white truncate">{pal.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className={`p-3 sm:p-4 border-t flex items-center justify-end gap-2 shrink-0 ${
          theme === 'dark' ? 'border-thea-border bg-thea-surfaceLight/50' : theme === 'kitty' ? 'border-pink-100 bg-pink-50/40' : 'border-slate-100 bg-slate-50'
        }`}>
          <button
            type="button"
            onClick={onClose}
            className={`px-4 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer border ${
              theme === 'dark'
                ? 'text-slate-400 hover:text-white hover:bg-thea-surfaceLight border-transparent'
                : 'text-slate-700 hover:text-zinc-950 hover:bg-slate-100 border-slate-200 bg-white shadow-xs'
            }`}
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={isCreatingNew && !newMateriaInput.trim()}
            className={`active-press px-5 py-2 rounded-xl text-xs sm:text-sm font-bold disabled:opacity-50 transition-colors cursor-pointer flex items-center gap-1.5 shadow-md ${
              theme === 'kitty'
                ? 'bg-pink-500 hover:bg-pink-600 text-white'
                : theme === 'light'
                ? 'bg-rose-600 hover:bg-rose-700 text-white'
                : 'bg-white hover:bg-zinc-200 text-zinc-950'
            }`}
          >
            <Check className="w-4 h-4" />
            <span>Guardar Cambios</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
