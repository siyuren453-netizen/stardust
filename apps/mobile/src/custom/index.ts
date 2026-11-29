// 共享自定义 HTTP 鉴权辅助工具
export {
  buildCustomApiUrl,
  buildCustomAuthHeaders,
  buildCustomRequestHeadersAsync,
  fetchCustomApi,
  resolveCustomServerConnectionFromPrepared,
  type CustomDpopAuthorizationContext,
  type CustomDpopProofGenerator,
  type CustomDpopTokenRefresher,
  type CustomHttpMethod,
  type CustomServerConnection,
} from "./customHttp";

// 1. 原生像素小宠物模块
export {
  ALL_PET_IDS,
  MICRO_EFFECT_SPRITES,
  PET_METADATA,
  PET_SPRITES,
  PET_SPRITE_HEIGHT,
  PET_SPRITE_WIDTH,
  compilePixelMatrixToColorPaths,
  getMicroEffectColorPaths,
  getPetSpriteColorPaths,
  type MicroEffectKind,
  type MicroEffectSprite,
  type PetId,
  type PetMeta,
  type PetPose,
  type PetSpriteSheet,
  type PixelMatrix,
  type PixelPalette,
  type SvgColorPath,
} from "./pet/petSprites";

export {
  ATTENTION_BURST_DURATION_MS,
  CELEBRATE_DURATION_MS,
  DEFAULT_PET_PREFERENCES,
  ERROR_BURST_DURATION_MS,
  IDLE_SLEEP_MS,
  MOBILE_BUBBLE_MAX_WIDTH_PX,
  MOBILE_FRAME_INTERVAL_MS,
  MOBILE_PET_HEIGHT_PX,
  MOBILE_PET_PIXEL_SIZE,
  MOBILE_PET_STAGE_HEIGHT_PX,
  MOBILE_PET_WIDTH_PX,
  PET_PREFERENCES_STORAGE_KEY,
  PixelPetEngine,
  STROLL_MAX_DURATION_MS,
  THINKING_BURST_DURATION_MS,
  WORKING_BURST_DURATION_MS,
  __resetPetPreferencesForTests,
  clampBubbleX,
  configurePetPreferencesStorage,
  deriveMobilePetSessionStatus,
  getPetPreferencesSnapshot,
  resolveEffectiveMotionMode,
  resolveOnDutyPetId,
  resolvePetFaction,
  setPetMotionMode,
  setPixelPetEnabled,
  togglePetEnabled,
  togglePixelPetEnabled,
  usePetPreferences,
  type ActivePetMotionMode,
  type MobilePetEngineSyncInput,
  type MobilePetSessionStatus,
  type PetActorRenderItem,
  type PetBubbleState,
  type PetMotionMode,
  type PetParticleRenderItem,
  type PetPreferences,
  type PetPreferencesStorageAdapter,
  type PetStageRenderSnapshot,
  type PetTreatKind,
} from "./pet/petEngine";

export {
  PetSpriteAvatar,
  PixelPetStage,
  PixelPetTogglePill,
  type PetSpriteAvatarProps,
  type PixelPetStageProps,
  type PixelPetTogglePillProps,
} from "./pet/PixelPetStage";

// 2. 原生思考过程自动翻译模块
export {
  DEFAULT_THOUGHT_DIAGNOSE_ENDPOINT,
  DEFAULT_THOUGHT_TRANSLATE_ENDPOINT,
  DEFAULT_THOUGHT_TRANSLATOR_CONFIG,
  __resetThoughtTranslatorStateForTests,
  buildThoughtTranslationCacheKey,
  clearThoughtTranslationCache,
  extractUniqueSourcePaths,
  getCachedThoughtTranslation,
  getThoughtTranslationCacheSize,
  getThoughtTranslatorApiKey,
  getThoughtTranslatorConfigSnapshot,
  isAlreadyTargetChinese,
  normalizeThoughtTitleSource,
  parseSourcePathSpans,
  requestThoughtTranslation,
  setThoughtTranslatorApiKey,
  shouldTranslateThoughtTitle,
  updateThoughtTranslatorConfig,
  useThoughtTranslatorConfig,
  type SourcePathSpan,
  type ThoughtTranslationKind,
  type ThoughtTranslationResult,
  type ThoughtTranslatorConfig,
  type ThoughtTranslatorMode,
  type ThoughtTranslatorView,
} from "./thoughtTranslator";

export {
  ThoughtTranslationBlock,
  type ThoughtTranslationBlockProps,
} from "./ThoughtTranslationBlock";

// 3. 手机端 Bark 推送设置卡片
export {
  BARK_PUSH_CONFIG_PATH,
  BARK_PUSH_TEST_PATH,
  fetchBarkPushConfig,
  maskBarkServerUrl,
  normalizeAndValidateBarkUrl,
  saveBarkPushConfig,
  sendBarkPushTest,
  type BarkPushConfig,
  type BarkPushConfigFetchResult,
  type BarkPushSaveResult,
  type BarkPushTestResult,
  type BarkUrlValidationResult,
} from "./barkPush";

export { BarkPushSettingsCard, type BarkPushSettingsCardProps } from "./BarkPushSettingsCard";

// 4. 原生助手中心面板
export {
  ALL_ASSISTANT_PRESETS,
  ASSISTANT_BOT_PALETTES,
  ASSISTANT_BOT_SHAPES,
  ASSISTANT_FILTERS,
  ASSISTANT_FILTER_LABELS,
  ASSISTANT_PRESET_CATALOG,
  SPECIALIST_PRESETS,
  assistantThreadKey,
  buildAssistantGroups,
  buildMobileAssistantCards,
  createAssistantPresetDraft,
  deriveAssistantMood,
  filterMobileAssistantHub,
  hasUnreadAssistantReply,
  isAvailableAssistant,
  latestAssistantReplyPreview,
  listDelegatedAssistantTasks,
  resolveAssistantVisual,
  type AssistantFilter,
  type AssistantGroup,
  type AssistantHubCardItem,
  type AssistantMood,
  type AssistantPaletteId,
  type AssistantPaletteSpec,
  type AssistantPresetDefinition,
  type AssistantShapeId,
  type AssistantShapeSpec,
  type AssistantVisualSpec,
  type DelegatedAssistantTaskItem,
  type MobileAssistantThread,
} from "./assistantProfiles";

export {
  AssistantAvatarSvg,
  AssistantHubPanel,
  type AssistantAvatarSvgProps,
  type AssistantHubPanelProps,
  type CreateAssistantPayload,
  type OpenAssistantPayload,
  type OpenDelegatedTaskPayload,
} from "./AssistantHubPanel";

// 5. 手机端快捷提示词、对话大纲、上下文水位与实时 Swarm 看板
export {
  DEFAULT_MOBILE_QUICK_PROMPTS,
  QUICK_PROMPTS_STORAGE_FILE,
  __resetQuickPromptsForTests,
  addMobileQuickPrompt,
  appendQuickPromptToDraft,
  configureQuickPromptsStorage,
  getMobileQuickPromptsSnapshot,
  hydrateMobileQuickPrompts,
  parseQuickPromptsJson,
  removeMobileQuickPrompt,
  resetMobileQuickPrompts,
  useMobileQuickPrompts,
  type MobileQuickPrompt,
  type QuickPromptsStorageAdapter,
} from "./quickPrompts";

export { QuickPromptsSheet, type QuickPromptsSheetProps } from "./QuickPromptsSheet";

export {
  cleanOutlineSummaryText,
  extractConversationOutlineItems,
  filterConversationOutline,
  formatOutlineTimeLabel,
  type MobileConversationOutlineItem,
} from "./conversationOutline";

export {
  ConversationOutlineSheet,
  type ConversationOutlineSheetProps,
} from "./ConversationOutlineSheet";

export {
  MOBILE_CONTEXT_DANGER_THRESHOLD,
  MOBILE_CONTEXT_WARNING_THRESHOLD,
  computeMobileContextLiquidState,
  deriveMobileContextLiquidState,
  deriveMobileContextWindowSnapshot,
  formatCompactTokenCount,
  getMobileContextPalette,
  resolveMobileContextLevel,
  type MobileContextLiquidLevel,
  type MobileContextLiquidPalette,
  type MobileContextLiquidState,
} from "./contextLiquid";

export { ContextUsagePill, type ContextUsagePillProps } from "./ContextUsagePill";

export {
  MOBILE_SWARM_BOARDS_PATH,
  boardMatchesThread,
  fetchMobileSwarmBoards,
  formatSwarmMemberPhaseLabel,
  selectRelevantSwarmBoard,
  type FetchMobileSwarmBoardsResult,
  type MobileSwarmBoardSummary,
  type MobileSwarmGoal,
  type MobileSwarmMember,
  type MobileSwarmMessage,
} from "./threadSwarm";

export { ThreadSwarmPill, type ThreadSwarmPillProps } from "./ThreadSwarmSheet";

// 6. 手机端原生全景看板逻辑与实时 Swarm 追踪
export {
  BOARD_NO_PROJECT_KEY,
  SWARM_BOARDS_API_PATH,
  boardParentKey,
  boardProjectKey,
  boardRelationKind,
  boardShortModelName,
  boardStatus,
  boardThreadKey,
  buildPanoramicBoard,
  classifyBoardStatus,
  classifySwarmMemberState,
  fetchSwarmBoardsSnapshot,
  formatBoardRelativeTime,
  parseSwarmBoardsResponse,
  projectDisplayName,
  type BoardBucket,
  type BoardChildItem,
  type BoardCounts,
  type BoardDelegationTree,
  type BoardItem,
  type BoardProjectOption,
  type BoardRange,
  type BoardRelationKind,
  type BoardStatus,
  type BoardStatusInfo,
  type BoardSwarmMember,
  type BoardSwarmMemberState,
  type BoardSwarmMessage,
  type BoardSwarmSummary,
  type BuildPanoramicBoardInput,
  type PanoramicBoardResult,
} from "./panoramicBoard";

// 7. 手机端模型自动切换提示横幅与可操作失败诊断卡片
export {
  ModelFallbackBanner,
  extractLatestModelFallbackNotice,
  formatMobileModelFallbackCopy,
  isModelFallbackBannerActive,
  parseModelFallbackNoticeMessage,
  resolveMobileModelDisplayName,
  type ExtractLatestModelFallbackInput,
  type ModelFallbackBannerProps,
  type ModelFallbackMessageLike,
  type ModelFallbackNotice,
  type ModelFallbackReason,
  type ModelFallbackRunLike,
  type ModelFallbackTurnItemLike,
  type ParsedModelFallbackNoticeMessage,
} from "./ModelFallbackBanner";

export {
  FailureDiagnosticCard,
  extractMobileThreadFailure,
  resolveMobileFailureActionCallback,
  resolveMobileFailureActionIcon,
  resolveMobileFailureCardViewModel,
  resolveMobileFailureSymbol,
  type ExtractedMobileThreadFailure,
  type FailureDiagnosticCardProps,
  type MobileFailureActionButtonModel,
  type MobileFailureActionCallbacks,
  type MobileFailureCardViewModel,
  type MobileThreadFailureSourceInput,
  type MobileThreadRuntimeFailureLike,
} from "./FailureDiagnosticCard";
