export type StudyMode = 'home' | 'smart-study' | 'study-guide' | 'images' | 'podcast' | 'ask-thea' | 'oral-lesson' | 'tests' | 'flashcards' | 'analytics' | 'create';

export type QuestionType =
  | 'multiple-choice'
  | 'multi-select'
  | 'matching'
  | 'drag-drop'
  | 'ordering'
  | 'true-false'
  | 'image-labeling'
  | 'short-answer';

export interface ImageLabelHotspot {
  id: string;
  label: string;
  xPercent: number; // 0 a 100%
  yPercent: number; // 0 a 100%
  hint?: string;
}

export interface DocumentAsset {
  id: string;
  materialIndex?: number;
  type: 'image' | 'table';
  dataUrl?: string; // base64 data URI
  caption?: string; // e.g. "Figura 1.2: Vía metabólica"
  pageOrSlide?: number;
  contextNearby?: string; // nearby sentence/caption
  width?: number;
  height?: number;
  isDecorative?: boolean;
  decorativeReason?: string;
}

export interface DocumentChunk {
  id: string;
  materialIndex?: number;
  chunkIndex: number;
  pageOrSlide?: number;
  heading?: string;
  text: string;
  tokenCount: number;
  assetIds?: string[];
  embedding?: number[];
}

export interface ParsedDocument {
  title: string;
  rawText: string;
  chunks: DocumentChunk[];
  assets: DocumentAsset[];
  metadata: {
    pageCount?: number;
    wordCount: number;
    detectedDiscipline?: string;
  };
}

export interface RagEvidenceItem {
  id?: string;
  label?: string;
  term?: string;
  definition?: string;
  chunkId?: string;
  heading?: string;
  text: string;
  excerpt: string;
  highlightedExcerpt: string;
  pageOrSlide: number;
  matchQuality: 'high' | 'medium' | 'low';
  asset?: DocumentAsset;
}

export interface Question {
  distractorFeedback?: { option: string; reason: string }[];
  cognitiveAngle?: 'definicion' | 'mecanismo' | 'caso_practico' | 'comparacion' | 'dato_exacto' | 'excepcion' | 'secuencia';
  id: string;
  type?: QuestionType; // Defaults to 'multiple-choice' if undefined
  question: string;
  difficulty: 'easy' | 'medium' | 'hard';
  topic: string;
  explanation: string;

  // Multiple Choice & True/False
  options?: string[];
  correctIndex?: number;

  // Multi-Select
  correctIndices?: number[];

  // Concept Matching
  matchingPairs?: { term: string; definition: string }[];

  // Drag & Drop / Word bank
  templateSentence?: string; // e.g. "El proceso de respiración celular ocurre en la {0} y genera {1}."
  blanksCorrect?: string[];  // ['mitocondria', 'ATP']
  wordBank?: string[];       // ['mitocondria', 'ATP', 'cloroplasto', 'glucógeno']

  // Ordering (secuencia ordenada de pasos, fases o jerarquías)
  orderingItems?: string[];  // Orden correcto [paso 1, paso 2, paso 3, ...]
  orderingHint?: string;

  // Image & Diagram Labeling (mover/colocar cuadros de texto en partes de una imagen o diagrama)
  imageHotspots?: ImageLabelHotspot[];
  imageWordBank?: string[];
  diagramTitle?: string;

  // Short Answer & Open-ended Questions
  idealAnswer?: string;
  keyPoints?: string[];
  rubric?: string;
  acceptableAnswers?: string[];

  // RAG Evidence & Multimodal Traceability
  sourceChunkId?: string;
  coverageUnitId?: string;
  sourceChunkText?: string;
  sourceExcerpt?: string;
  sourcePageOrSlide?: number;
  sourceAsset?: DocumentAsset;
  ragEvidences?: RagEvidenceItem[];

  // Socratic Reformulation & Active Recall
  isSocraticReformulation?: boolean;
  reformedConcept?: string;
  originalFailedQuestionId?: string;
  socraticAngle?: string;

  // Google Search & AI Overview Feedback
  googleOverview?: GoogleOverview;
}

export interface GoogleOverview {
  query: string;
  bullets: string[];
  imageSearchTerm?: string;
  imageUrl?: string;
  imageCaption?: string;
  searchUrl?: string;
  wikipediaUrl?: string;
}

export interface ShortAnswerEvaluation {
  similarity: number; // 0 a 100%
  isCorrect: boolean;
  score: number; // 0 a 1
  feedback: string;
  keyPointsCovered: string[];
  keyPointsMissed: string[];
}

export interface SmartStudyTypeFilters {
  multipleChoice: boolean;
  shortAnswer: boolean;
  trueFalse: boolean;
  practical: boolean;
}

export interface Flashcard {
  id: string;
  term: string;
  definition: string;
  mastery: 'to-learn' | 'known' | 'mastered';
  type?: 'concept' | 'question';
  sourceChunkText?: string;
  sourcePageOrSlide?: number;
  sourceAsset?: DocumentAsset;
}

export interface GuessWhoClue {
  level: number;
  title: string;
  badge: string;
  text: string;
  unlockedScore: number;
  stars: number;
}

export interface GuessWhoCase {
  id: string;
  targetTerm: string;
  fullDefinition: string;
  clues: GuessWhoClue[];
  options: string[];
}

export type PodcastFormat = 'detailed' | 'brief' | 'critique' | 'debate';
export type PodcastDuration = 'short' | 'normal' | 'long';
export type StudyGuideDepth = 'essential' | 'complete' | 'ultra';

export interface PodcastGenerationOptions {
  format?: PodcastFormat;
  duration?: PodcastDuration;
  orientation?: string;
  previousPodcast?: PodcastEpisode;
  onProgress?: (statusText: string) => void;
}

export interface PodcastAudio {
  recordedAt: number;
  sha256: string;
  sofia: string;
  mateo: string;
  seconds: number[];
  sizes: number[];
  bytes: number;
}

export interface PodcastEpisode {
  audio?: PodcastAudio;
  id: string;
  title: string;
  duration: string;
  hosts: { name: string; role: string; avatar: string }[];
  dialogue: { speaker: string; text: string; time: string }[];
  format?: PodcastFormat;
  durationMode?: PodcastDuration;
  orientation?: string;
  updatedAt?: number;
}

export interface StudyReference {
  title: string;
  url: string;
  excerpt: string;
}

export interface StudyKit {
  documentCoverageEnabled?: boolean;
  coverageFailures?: Record<string, number>;
  /** Pasajes enviados como contexto. No acredita preguntas ni dominio. */
  coverageContextIds?: string[];
  extractionWarning?: string;
  extractionNote?: string;
  id: string;
  title: string;
  category: string;
  description: string;
  icon: string;
  color: string;
  questions: Question[];
  flashcards: Flashcard[];
  flashcardsClearedAt?: number;
  studyGuideMarkdown: string;
  previousStudyGuide?: string;
  researchReferences?: StudyReference[];
  studyGuideDepth?: StudyGuideDepth;
  podcast: PodcastEpisode | null;
  sourceText?: string;
  sourceMaterials?: { id: string; name: string; size?: number; type?: string; rawText?: string }[];
  chunks?: DocumentChunk[];
  assets?: DocumentAsset[];
  archivedFlashcards?: Flashcard[];
  sourceLanguage?: string;
  targetTopic?: string;
  sectionTitles?: Record<number, string>;
  createdAt?: number;
  updatedAt?: number;
  isImported?: boolean;
  // Metadatos internos de aligeramiento en RAM (se eliminan automáticamente al persistir/subir/compartir)
  _isRamSlimmed?: boolean;
  _chunksCount?: number;
  _wordCount?: number;
  _studyGuideLength?: number;
  _podcastDialogueCount?: number;
  _chunkHeadings?: string[];
  _isIndexPlaceholder?: boolean;
}


export interface DeveloperSettings {
  serverHasTheaPlus: boolean;
  unlimitedQuestions: boolean;
  unlockedSmartEdit: boolean;
  unlockedPodcast: boolean;
  unlockedAskThea: boolean;
  userProgressionLevel: 'NewUser' | 'Beginner' | 'Novice' | 'Expert';
  forceExplanationImages: boolean;
  bypassPaywall: boolean;
}

export interface PodcastSettings {
  voiceEngine: 'edge';
  sofiaVoice: string;
  mateoVoice: string;
  edgeSofiaVoice?: string;
  edgeMateoVoice?: string;
  playbackSpeed: number;
  geminiApiKey?: string;
  orientation?: string;
}

export interface User {
  id: string;
  username: string;
  displayName: string;
  createdAt: string;
  email?: string;
  googleId?: string;
  avatarUrl?: string;
  aiSettings?: any;
  podcastSettings?: PodcastSettings;
}

export interface SmartStudySessionState {
  currentIndex: number;
  level: number;
  levelCorrectCount: number;
  errorQueue: Question[];
  scheduledErrorReviews?: Array<{ question: Question; targetIndex: number }>;
  lastErrorReviewTriggerIndex?: number;
  isReinforcementMode: boolean;
  selectedOption: number | null;
  selectedMultiIndices: number[];
  matchingPairsMap: Record<string, string>;
  matchingChecked: boolean;
  placedChips: (string | null)[];
  dragDropChecked: boolean;
  orderingOrder?: number[];
  orderingChecked?: boolean;
  isAnswered: boolean;
  isCurrentCorrect: boolean | null;
  activeTab: 'practice' | 'history';
  history: any[];
  historyFilter: 'all' | 'correct' | 'incorrect' | 'skipped';
  historyLevelFilter: number | 'all';
  questionsAnsweredTotal: number;
  // Totales verificables, independientes del historial reciente y del nivel actual.
  studyTotals?: StudyTotals;
  totalErrorsReinforced: number;
  revealedQuestionIds?: string[];
  levelCorrectCounts?: Record<number, number>;
  lastUpdated: number;
  currentQuestionId?: string;
  currentQuestion?: Question;
  shortAnswerInput?: string;
  activePracticeLevel?: number;
  activePracticeDifficulty?: 'easy' | 'medium' | 'hard';
  difficultyMode?: 'auto' | 'easy' | 'medium' | 'hard';
  selectedSectionIndices?: number[] | null;
  customDirections?: string;
  targetTopic?: string;
  seenQuestionIds?: string[];
  answeredQuestionIds?: string[];
  skippedQuestionIds?: string[];
  resetAt?: number;
}

export interface StudyTotals {
  answered: number;
  correct: number;
  questionIds: string[];
  // Contadores por instancia para fusionar incrementos sin duplicarlos.
  sources?: Record<string, [answered: number, correct: number]>;
  partial?: boolean;
}

export interface FlashcardProgressState {
  version: 1;
  updatedAt: number;
  resetAt?: number;
  kitId: string;
  cards?: Flashcard[];
  archivedCards?: Flashcard[];
  masteryMap: Record<string, 'to-learn' | 'known' | 'mastered'>;
  currentIdx?: number;
}

