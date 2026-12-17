import {
  App, Plugin, PluginSettingTab, Setting, Notice, Modal,
  requestUrl, normalizePath, TFolder, TFile, AbstractInputSuggest,
  getLanguage, MarkdownView, SettingDefinitionItem, ItemView, WorkspaceLeaf, TextAreaComponent
} from 'obsidian';

import {
  buildStartTag, buildEndTag, escapeRegex as coreEscapeRegex,
  formatDateTemplate, toRfc3339 as coreToRfc3339, entryCreateSeconds as coreEntryCreateSeconds,
  entryTimeHHMM as coreEntryTimeHHMM, decodeMemosHtml as coreDecodeMemosHtml, encodeBlankLinesForMemos as coreEncodeBlankLinesForMemos,
  parseSyncEntries, stripEntryTimePrefix, idComment as coreIdComment,
  attComment as coreAttComment, startsWithCodeFence as coreStartsWithCodeFence, renderEntry as coreRenderEntry,
  buildMemoBlock as coreBuildMemoBlock, memoIdFromName, normalizeFolderKey,
  validateMarkerCode, apiPrefixFor, attachmentContentKey,
  localAttachmentName, relNoteLink as coreRelNoteLink, findLocalAttachments as coreFindLocalAttachments,
  rebuildImage as coreRebuildImage, imageAlt as coreImageAlt, guessMimeType as coreGuessMimeType,
  contentLinksToBasename as coreContentLinksToBasename, renderEntryWithLinks as coreRenderEntryWithLinks, pickReusePath as corePickReusePath,
  decideAttachmentUpdate, hashBody as coreHashBody, entryVisibleBody,
  mergeBlockEntries, extractMemoTags, buildTagFilter,
  selectMemosForPull, computeNextCursor, resolveSyncMode,
  findMissingBaselineIds, extractMemoIds,
  dayKey, shouldAutoSyncOnStartup, CancelToken,
  type SyncMode, type MemoSelect, resolveAiTaskPrompt,
  defaultAiTaskPrompt, looksLikeTagLine, appendTagsToBody,
  normalizeTag, parseTagOutput, rebuildBlockWithTags, replaceSyncEntryBody,
  mapWithConcurrency, AI_TAG_CONCURRENCY,
  type AiTaskKind, nextAiRecordId, aiRunSummary,
  type AiRunRecord,
} from './core';

// ---------------------------------------------------------------------------
// i18n. Only Simplified Chinese gets translated UI; every other language
// falls back to English.
// ---------------------------------------------------------------------------

const DEFAULT_START_MARKER = 'MEMOS-SYNC-START';
const DEFAULT_END_MARKER = 'MEMOS-SYNC-END';
// Legacy default markers used by earlier releases — kept so notes created with
// them can still be recognised/migrated.
const LEGACY_START_MARKER = 'MEMOS-SYNC-START';
const LEGACY_END_MARKER = 'MEMOS-SYNC-END';

/** Thrown when the Memos server rejects the access token (HTTP 401/403). */
class MemosAuthError extends Error {
  status: number;
  constructor(status: number) { super('Memos auth failed: ' + status); this.status = status; this.name = 'MemosAuthError'; }
}

type Lang = 'zh' | 'en';

function detectLang(): Lang {
  let code = '';
  try {
    // getLanguage() exists since Obsidian 1.8.7.
    if (typeof getLanguage === 'function') code = getLanguage() || '';
  } catch {
    code = '';
  }
  if (!code) {
    try {
      // Fallback for older versions.
      const win = window as unknown as { moment?: { locale?: () => string } };
      const m = win.moment;
      code = (m && typeof m.locale === 'function') ? m.locale() : '';
    } catch {
      code = '';
    }
  }
  if (!code) {
    code = (typeof navigator !== 'undefined' && navigator.language) ? navigator.language : 'en';
  }
  code = String(code).toLowerCase();
  return code === 'zh' || code === 'zh-cn' || code === 'zh-hans' || code.startsWith('zh-') ? 'zh' : 'en';
}

interface I18n {
  ribbonSync: string;
  cmdSyncNow: string;
  cmdSyncIncremental: string;
  cmdSyncForce: string;
  cmdSyncCancel: string;
  cmdPullFile: string;
  cmdPushFile: string;
  cmdPushSelection: string;
  menuPull: string;
  menuPush: string;
  menuPushSelection: string;
  // headings
  headServer: string;
  headStorage: string;
  headMarkers: string;
  headBehavior: string;
  // server
  primaryUrlName: string;
  primaryUrlDesc: string;
  fallbackUrlName: string;
  fallbackUrlDesc: string;
  accessTokenName: string;
  accessTokenDesc: string;
  // storage
  targetFolderName: string;
  targetFolderDesc: string;
  dateFolderName: string;
  dateFolderDesc: string;
  attachmentsFolderName: string;
  attachmentsFolderDesc: string;
  downloadAttachmentsName: string;
  downloadAttachmentsDesc: string;
  pushAttachmentsName: string;
  pushAttachmentsDesc: string;
  // markers
  markersHint: string;
  startMarkerName: string;
  startMarkerDesc: string;
  endMarkerName: string;
  endMarkerDesc: string;
  resetMarkersName: string;
  resetMarkersDesc: string;
  resetButton: string;
  // behavior
  syncDaysName: string;
  syncDaysDesc: string;
  syncOnStartupName: string;
  syncOnStartupDesc: string;
  autoSyncName: string;
  autoSyncDesc: string;
  // validation
  markerStartLabel: string;
  markerEndLabel: string;
  errEmpty: (label: string) => string;
  errTooShort: (label: string) => string;
  errLineBreak: (label: string) => string;
  errAngle: (label: string) => string;
  errCommentEdge: (label: string) => string;
  errNoSpecial: (label: string) => string;
  errNoAlnum: (label: string) => string;
  errSame: string;
  // modal
  modalTitle: string;
  modalBody: (folder: string) => string;
  modalWarn: string;
  modalCancel: string;
  modalConfirm: string;
  // notices
  noticeSyncFailed: (e: string) => string;
  noticeNoBlock: string;
  noticeNoEntries: string;
  noticeNothingNew: (skipped: number, remoteCount: number) => string;
  noticePushFailed: (e: string) => string;
  noticeNoSelection: string;
  confirmSelectionTitle: string;
  confirmSelectionBody: (name: string) => string;
  confirmSelectionOk: string;
  confirmSelectionCancel: string;
  noticeSelectionCancelled: string;
  noticeEmptyNote: string;
  noticeMarkersUpdated: (n: number, root: string) => string;
  noticeInvalidMarker: (e: string) => string;
  noticeMarkerCancelled: string;
  noticeMigrationFailed: (e: string) => string;
  // ---- multi-account additions ----
  cmdSyncAll: string;
  cmdDiag: string;
  debugLogName: string;
  debugLogDesc: string;
  defaultAccountName: string;
  pickForSync: string;
  pickForPull: string;
  pickForPush: string;
  noticeSyncingFor: (name: string) => string;
  noticeSyncCompleteFor: (name: string, n: number) => string;
  noticeSyncCancelling: string;
  noticeSyncCancelled: (name: string) => string;
  noticeProgressFor: (name: string, done: number, total: number) => string;
  noticeConflictsBackedUp: (name: string, n: number) => string;
  headFilters: string;
  includeTagsName: string;
  includeTagsDesc: string;
  excludeTagsName: string;
  excludeTagsDesc: string;
  skipArchivedName: string;
  skipArchivedDesc: string;
  startupDelayName: string;
  startupDelayDesc: string;
  skipIfSyncedName: string;
  skipIfSyncedDesc: string;
  aiSectionName: string;
  aiEnabledName: string;
  aiEnabledDesc: string;
  aiProviderName: string;
  aiProviderDesc: string;
  aiProviderCustom: string;
  aiBaseUrlName: string;
  aiBaseUrlDesc: string;
  aiKeyName: string;
  aiKeyDesc: string;
  aiModelName: string;
  aiModelDesc: string;
  aiPolishPromptName: string;
  aiPolishPromptDesc: string;
  aiTagsPromptName: string;
  aiTagsPromptDesc: string;
  aiResetPromptButton: string;
  aiPromptDefaultNote: string;
  maintenanceName: string;
  openConflictsName: string;
  openConflictsDesc: string;
  openButton: string;
  noConflictsFound: string;
  cleanBackupsName: string;
  cleanBackupsDesc: string;
  cleanBackupsButton: string;
  cleanBackupsDone: (n: number) => string;
  clearIgnoredName: string;
  clearIgnoredDesc: (n: number) => string;
  clearIgnoredButton: string;
  clearIgnoredDone: string;
  conflictBackupTitle: (date: string) => string;
  conflictBackupLocalLabel: string;
  conflictBackupRemoteLabel: string;
  diagNotice: (name: string, flavor: string, body: string) => string;
  attachmentDiagNotice: (found: number, uploaded: number, reused: number, failed: number, detail: string) => string;
  aiDisabledHint: string;
  aiFetchModelsButton: string;
  aiFetching: string;
  aiFetchModelsFailed: (msg: string) => string;
  aiModelPickTitle: (n: number) => string;
  aiModelPickCancel: string;
  aiEntryPickTitle: (n: number) => string;
  aiEntryPickCancel: string;
  aiTaskPickTitle: string;
  aiTaskLabelPolish: string;
  aiTaskLabelTags: string;
  aiTaskLabelBoth: string;
  aiNewNoteTitle: string;
  aiNewNoteDesc: string;
  aiNewNoteSkip: string;
  aiNewNoteConfirm: string;
  noticeAiBusy: string;
  noticeAiDisabled: string;
  aiTestFailedHTTP: (detail: string | number) => string;
  cmdAiTidy: string;
  cmdAiPanel: string;
  // ---- AI tag generation (Memos AI panel multi-select + review modal) ----
  aiTagSectionTitle: string;
  aiTagSectionHint: string;
  aiTagSectionNone: string;
  aiTagSelectAll: string;
  aiTagSelectNone: string;
  aiTagGenerateBtn: (n: number) => string;
  aiTagNeedSelect: string;
  aiTagGenerating: (done: number, total: number) => string;
  aiTagReviewTitle: string;
  aiTagReviewDesc: string;
  aiTagReviewAddPlaceholder: string;
  aiTagReviewAddBtn: string;
  aiTagReviewConfirmLocal: string;
  aiTagReviewConfirmPush: string;
  aiTagReviewCancel: string;
  aiTagReviewNoTags: string;
  aiTagReviewEntryMeta: (id: string, created: string) => string;
  aiTagReviewEmpty: string;
  aiTagReviewAllEmpty: string;
  aiTagDoneLocal: (n: number) => string;
  aiTagDonePush: (ok: number, fail: number) => string;
  aiTagPushFailedList: (list: string) => string;
  aiTagReviewStale: string;
  aiTagReviewNoEntry: string;
  aiTagChipRemove: string;
  // ---- Memos AI panel: toolbar / polish / prompt admin ----
  aiPanelRefreshBtn: string;
  aiPanelClearRunsBtn: string;
  aiPanelClearRunsDone: (n: number) => string;
  aiPanelCleared: string;
  aiPolishBtn: (n: number) => string;
  aiPolishGenerating: (done: number, total: number) => string;
  aiPolishReviewTitle: string;
  aiPolishReviewDesc: string;
  aiPolishReviewCheck: string;
  aiPolishDoneLocal: (n: number) => string;
  aiPolishDonePush: (ok: number, fail: number) => string;
  aiPromptAdminTitle: string;
  aiPromptAdminToggleShow: string;
  aiPromptAdminToggleHide: string;
  aiPromptKindTags: string;
  aiPromptKindPolish: string;
  aiPromptAdminDesc: string;
  aiPromptAdminDefaultNote: string;
  aiPromptAdminCustomNote: string;
  aiPromptAdminSessionNote: string;
  aiPromptAdminOverrideBtn: string;
  aiPromptAdminResetBtn: string;
  aiPromptAdminOverrideDone: string;
  aiPromptAdminResetDone: string;
  aiPromptAdminPlaceholder: string;
  aiPanelName: string;
  aiPanelDesc: string;
  aiPanelEmpty: string;
  aiPanelShowDetails: string;
  aiPanelPromptLabel: string;
  aiPanelUserLabel: string;
  aiPanelResponseLabel: string;
  aiPanelRunning: string;
  aiPanelNoResponse: string;
  aiPanelCancel: string;
  aiPanelUndo: string;
  aiPanelRetry: string;
  aiPanelPush: string;
  aiStatusRunning: string;
  aiStatusDone: string;
  aiStatusDoneWritten: string;
  aiStatusCancelled: string;
  aiStatusFailed: string;
  aiStatusCancelling: string;
  aiUndoDone: string;
  aiUndoUnavailable: string;
  aiRunFileMissing: string;
  aiTagNotRecognised: string;
  aiNoChange: string;
  aiTidyDone: string;
  aiTidyFailed: (msg: string) => string;
  aiTestName: string;
  aiTestDesc: string;
  aiTestButton: string;
  aiTesting: string;
  aiTestOk: string;
  aiInvalidConfig: string;
  aiNoModels: string;
  aiNoModel: string;
  noticeSyncFailedFor: (name: string, e: string) => string;
  noticeNoMemosRangeFor: (name: string) => string;
  noticeNoServerMemosFor: (name: string) => string;
  noticeMissingConfigFor: (name: string) => string;
  noticeAuthFailedFor: (name: string, status: number) => string;
  noticePullingFor: (name: string, file: string) => string;
  noticePullNoMemosFor: (name: string, file: string) => string;
  noticePulledFor: (name: string, n: number, file: string) => string;
  noticePullFailedFor: (name: string, e: string) => string;
  noticePushedFor: (name: string, created: number, updated: number, file: string, skipped: number) => string;
  noticePushedSelectionFor: (name: string, file: string) => string;
  noticeCrossAccountDenied: (target: string, owner: string) => string;
  noticeNoEnabledAccount: string;
  noticeAlreadyRunning: (name: string) => string;
  noticeAlreadyQueued: (name: string) => string;
  noticeQueued: (name: string, pending: number) => string;
  // account pick / edit / manage
  pickAccountTitle: (intent: string) => string;
  pickAccountCancel: string;
  accountSectionHeading: string;
  accountAddButton: string;
  accountEditButton: string;
  accountDeleteButton: string;
  accountEnableLabel: string;
  accountEmptyHint: string;
  accountFieldName: string;
  accountFieldNameDesc: string;
  apiFlavorName: string;
  apiFlavorDesc: string;
  apiFlavorModern: string;
  apiFlavorV1: string;
  apiFlavorAuto: string;
  noticeApiFlavorCorrected: (name: string, label: string) => string;
  testConnName: string;
  testConnDesc: string;
  testConnButton: string;
  testConnTesting: string;
  testConnMissingUrl: string;
  testConnMissingToken: string;
  testConnOk: (url: string, label: string) => string;
  testConnAuth: (status: number) => string;
  testConnFailed: (detail: string) => string;
  errWrongApiVersion: string;
  accountSaveButton: string;
  accountCancelButton: string;
  accountEditNewTitle: string;
  accountEditTitle: (name: string) => string;
  accountBackButton: string;
  accountDeleteTitle: string;
  accountDeleteBody: (name: string) => string;
  accountDeleteOk: string;
  accountDeleteCancel: string;
  accountDeleted: (name: string) => string;
  accountSaved: (name: string) => string;
  errAccountNameEmpty: string;
  errAccountNameDup: (name: string) => string;
  errAccountFolderDup: (folder: string, owner: string) => string;
  errAccountAttachDup: (folder: string, owner: string) => string;
  errAccountFolderEmpty: string;
}

const EN: I18n = {
  ribbonSync: 'Sync Memos',
  cmdSyncNow: 'Sync Memos now',
  cmdSyncIncremental: 'Sync Memos now (incremental)',
  cmdSyncForce: 'Sync Memos now (full rebuild)',
  cmdSyncCancel: 'Cancel running Memos sync',
  cmdPullFile: 'Pull this file (Memos -> note)',
  cmdPushFile: 'Push this file to Memos (note -> Memos)',
  cmdPushSelection: 'Push selection to Memos',
  menuPull: 'Memos: pull this file',
  menuPush: 'Memos: push this file',
  menuPushSelection: 'Memos: push selection',
  headServer: 'Server connection',
  headStorage: 'Storage & folders',
  headMarkers: 'Sync markers',
  headBehavior: 'Sync behavior',
  primaryUrlName: 'Primary server URL',
  primaryUrlDesc: 'Your Memos instance URL (e.g. https://memos.example.com)',
  fallbackUrlName: 'Fallback server URL (optional)',
  fallbackUrlDesc: 'Local or LAN URL used if primary URL is unreachable',
  accessTokenName: 'Access token',
  accessTokenDesc: 'Personal Access Token generated in Memos Settings -> My Account',
  targetFolderName: 'Target notes folder',
  targetFolderDesc: 'Folder where daily Memos markdown files will be saved',
  dateFolderName: 'Date folder format (optional)',
  dateFolderDesc: 'Controls the SUBFOLDER only; file name is always YYYY-MM-DD.md. Tokens: YYYY YY MM M DD D. Example "YYYY/MM" -> Memos/2026/11/2026-11-02.md. Leave empty for a flat folder.',
  attachmentsFolderName: 'Attachments folder',
  attachmentsFolderDesc: 'Folder where downloaded images and files will be stored (a single fixed folder; works with subfolder layouts too)',
  downloadAttachmentsName: 'Download attachments',
  downloadAttachmentsDesc: 'Automatically download images/files into your vault and link them',
  pushAttachmentsName: 'Push local attachments',
  pushAttachmentsDesc: 'When pushing a note, move its local attachments into the attachments folder and upload them to Memos (linked to the memo).',
  markersHint: 'Customize the markers that wrap the auto-synced block in each note. '
    + 'Enter only the text that goes INSIDE the HTML comment — the surrounding comment delimiter '
    + 'is added automatically (do not type it yourself). '
    + 'Requirements: at least 10 characters; must contain at least one special character (not only letters or numbers); '
    + 'must not contain angle brackets. Defaults: MEMOS-SYNC-START / MEMOS-SYNC-END.',
  startMarkerName: 'Start marker',
  startMarkerDesc: 'Text inside the opening comment (delimiter auto-added). Press Enter or click away to apply.',
  endMarkerName: 'End marker',
  endMarkerDesc: 'Text inside the closing comment (delimiter auto-added). Press Enter or click away to apply.',
  resetMarkersName: 'Reset markers to default',
  resetMarkersDesc: `Restore defaults: "${DEFAULT_START_MARKER}" / "${DEFAULT_END_MARKER}"`,
  resetButton: 'Reset',
  syncDaysName: 'Sync days limit',
  syncDaysDesc: 'Only sync Memos created within the last N days (0 = sync all)',
  syncOnStartupName: 'Sync on startup',
  syncOnStartupDesc: 'Automatically sync Memos 4 seconds after Obsidian opens',
  autoSyncName: 'Background sync interval (minutes)',
  autoSyncDesc: 'Set to 0 to disable periodic background sync',
  markerStartLabel: 'Start marker',
  markerEndLabel: 'End marker',
  errEmpty: (l) => `${l} cannot be empty.`,
  errTooShort: (l) => `${l} must be at least 10 characters long.`,
  errLineBreak: (l) => `${l} cannot contain line breaks.`,
  errAngle: (l) => `${l} must not contain "<", ">" or "<!--"/"-->" — the plugin adds those automatically.`,
  errCommentEdge: (l) => `${l} must not start with "!--" or end with "--" — that collides with comment syntax.`,
  errNoSpecial: (l) => `${l} must contain at least one special character (it cannot be only letters or numbers).`,
  errNoAlnum: (l) => `${l} must contain at least one letter or digit.`,
  errSame: 'Start and End markers must be different.',
  modalTitle: 'Change sync markers?',
  modalBody: (folder) => `Changing the markers will rewrite EVERY .md file under "${folder}" so that `
    + `existing synced blocks keep working. The content between the old markers is preserved; `
    + `only the marker lines are replaced.`,
  modalWarn: 'This bulk replacement runs once now. Continue?',
  modalCancel: 'Cancel',
  modalConfirm: 'Replace markers in all files',
  noticeSyncFailed: (e) => `Memos sync failed: ${e}`,
  noticeNoBlock: 'No sync block found in this file.',
  noticeNoEntries: 'No entries to push.',
  noticeNothingNew: (skipped, remoteCount) => `Nothing new to push (${skipped} existing entries skipped; ${remoteCount} memos on server).`,
  noticePushFailed: (e) => `Push failed: ${e}`,
  noticeNoSelection: 'Select some text first, or use "push this file" to sync the whole note.',
  confirmSelectionTitle: 'Push selection to a new Memo?',
  confirmSelectionBody: (name) => `"${name}" already contains synced content (a %%memos-id%% marker).\nPushing only the selection will create a NEW Memo. Continue?`,
  confirmSelectionOk: 'Push selection as new Memo',
  confirmSelectionCancel: 'Cancel',
  noticeSelectionCancelled: 'Selection push cancelled.',
  noticeEmptyNote: 'Nothing to push: the note body is empty after skipping metadata.',
  noticeMarkersUpdated: (n, root) => `Markers updated in ${n} file(s) under "${root}".`,
  noticeInvalidMarker: (e) => `Invalid marker: ${e}`,
  noticeMarkerCancelled: 'Marker change cancelled.',
  noticeMigrationFailed: (e) => `Marker migration failed: ${e}`,
  // ---- multi-account additions ----
  cmdSyncAll: 'Sync all Memos accounts',
  cmdDiag: 'Diagnose API connection (print request URLs)',
  debugLogName: 'Debug logging',
  debugLogDesc: 'Print every Memos request URL/status to the developer console (default off). Turn on to diagnose 404s.',
  defaultAccountName: 'Default',
  pickForSync: 'sync',
  pickForPull: 'pull',
  pickForPush: 'push',
  noticeSyncingFor: (name) => `[${name}] Syncing Memos...`,
  noticeSyncCompleteFor: (name, n) => `[${name}] Memos sync complete (${n} items).`,
  noticeSyncCancelling: 'Cancelling sync…',
  noticeSyncCancelled: (name) => `[${name}] Sync cancelled.`,
  noticeProgressFor: (name, done, total) => `[${name}] Syncing… ${done}/${total}`,
  noticeConflictsBackedUp: (name, n) => `[${name}] ${n} locally-edited entr${n === 1 ? 'y' : 'ies'} kept; backed up to _conflicts.`,
  headFilters: 'Filters',
  includeTagsName: 'Include tags only',
  includeTagsDesc: 'Comma list. If set, only memos carrying one of these tags are pulled (empty = all).',
  excludeTagsName: 'Exclude tags',
  excludeTagsDesc: 'Comma list. Memos carrying any of these tags are never pulled.',
  skipArchivedName: 'Skip archived memos',
  skipArchivedDesc: 'Do not pull memos whose server state is ARCHIVED.',
  startupDelayName: 'Startup sync delay (seconds)',
  startupDelayDesc: 'How long to wait after Obsidian opens before the automatic sync runs.',
  skipIfSyncedName: 'Skip if already synced today',
  skipIfSyncedDesc: 'On startup, skip accounts that already synced successfully today.',
  aiSectionName: 'AI cleanup (optional)',
  aiEnabledName: 'Enable AI cleanup',
  aiEnabledDesc: 'Rewrite each pulled memo with an OpenAI-compatible model before saving it into the note.',
  aiProviderName: 'Provider',
  aiProviderDesc: 'Preset base URL per provider; choose Custom to enter your own.',
  aiProviderCustom: 'Custom',
  aiBaseUrlName: 'API base URL',
  aiBaseUrlDesc: 'Chat-completions endpoint base (a /v1 is appended when missing).',
  aiKeyName: 'API key',
  aiKeyDesc: 'Sent as a Bearer token. Stored in the plugin settings (not uploaded anywhere else).',
  aiModelName: 'Model',
  aiModelDesc: 'Model id, e.g. gpt-4o-mini / deepseek-chat.',
  aiPolishPromptName: 'Polish prompt (editable)',
  aiPolishPromptDesc: 'System prompt for “polish”. Edit to customise — shown text is the built-in default.',
  aiTagsPromptName: 'Tags prompt (editable)',
  aiTagsPromptDesc: 'System prompt for “generate tags”. Edit to customise — shown text is the built-in default.',
  aiResetPromptButton: 'Reset prompt to default',
  aiPromptDefaultNote: 'This is the built-in default; editing will override it.',
  maintenanceName: 'Maintenance',
  openConflictsName: 'Open conflict backups',
  openConflictsDesc: 'Reveal the _conflicts folder where locally-edited entries were backed up.',
  openButton: 'Open',
  noConflictsFound: 'No _conflicts folder found.',
  cleanBackupsName: 'Clean old conflict backups',
  cleanBackupsDesc: 'Delete conflict backup files older than the configured days (set 0 to delete all).',
  cleanBackupsButton: 'Clean',
  cleanBackupsDone: (n) => `Removed ${n} conflict backup file(s).`,
  clearIgnoredName: 'Clear local-delete protection',
  clearIgnoredDesc: (n) => `${n} memo id(s) currently ignored (deleted locally). Clear to let them be pulled again.`,
  clearIgnoredButton: 'Clear',
  clearIgnoredDone: 'Cleared the ignore list.',
  conflictBackupTitle: (date) => `# Sync conflict backup ${date}`,
  conflictBackupLocalLabel: 'Current local version (kept in the note):',
  conflictBackupRemoteLabel: 'Remote version (not applied this time):',
  diagNotice: (name, flavor, body) => `[${name}] Diagnostics (API version=${flavor}):` + '\n' + body,
  attachmentDiagNotice: (found, uploaded, reused, failed, detail) => `Attachment handling error: found ${found}, uploaded ${uploaded}, reused ${reused}, failed ${failed}` + (detail ? ` | ${detail}` : ''),
  aiDisabledHint: 'Enable AI cleanup above to configure the provider, model and prompt.',
  aiFetchModelsButton: 'Fetch models',
  aiFetching: 'Fetching…',
  aiFetchModelsFailed: (msg) => `Could not fetch models: ${msg}`,
  aiModelPickTitle: (n) => `Pick a model (${n} available)`,
  aiModelPickCancel: 'Cancel',
  aiEntryPickTitle: (n) => `Choose a memo entry to run AI on (${n})`,
  aiEntryPickCancel: 'Cancel',
  aiTaskPickTitle: 'What should AI do with this entry?',
  aiTaskLabelPolish: 'Polish the text',
  aiTaskLabelTags: 'Generate tags',
  aiTaskLabelBoth: 'Polish + tags',
  aiNewNoteTitle: 'AI for this new note?',
  aiNewNoteDesc: 'Optionally let AI polish the text and/or add tags before pushing to Memos.',
  aiNewNoteSkip: 'Push as-is',
  aiNewNoteConfirm: 'Push with AI',
  noticeAiBusy: 'An AI task is already running — please wait.',
  noticeAiDisabled: 'Enable “AI cleanup” in settings first.',
  aiTestFailedHTTP: (detail) => `AI request failed: ${detail}`,
  cmdAiTidy: 'AI: tidy a memo entry in this note',
  cmdAiPanel: 'Open the Memos AI panel',
  aiTagSectionTitle: 'AI: generate tags / polish (current note)',
  aiTagSectionHint: 'Pick the memo entries inside the sync block to generate tags for (multi-select allowed).',
  aiTagSectionNone: 'Open a note with a sync block first — its memo entries will be listed here.',
  aiTagSelectAll: 'Select all',
  aiTagSelectNone: 'Clear',
  aiTagGenerateBtn: (n) => `Generate tags for ${n} selected`,
  aiTagNeedSelect: 'Tick at least one memo entry first.',
  aiTagGenerating: (done, total) => `Generating tags… ${done}/${total}`,
  aiTagReviewTitle: 'Confirm the AI-generated tags',
  aiTagReviewDesc: 'All generated tags are ticked by default. Untick, edit or delete any tag, or add your own. Then write them into the note.',
  aiTagReviewAddPlaceholder: 'Type a tag and press Enter to add (space/comma separated)',
  aiTagReviewAddBtn: 'Add',
  aiTagReviewConfirmLocal: 'Confirm (write locally)',
  aiTagReviewConfirmPush: 'Confirm and push',
  aiTagReviewCancel: 'Cancel',
  aiTagReviewNoTags: '(no tags)',
  aiTagReviewEntryMeta: (id, created) => `memo ${id} · ${created}`,
  aiTagReviewEmpty: 'All tags are empty — nothing will be written.',
  aiTagReviewAllEmpty: 'No tags to write — unticked all tags for every memo entry.',
  aiTagDoneLocal: (n) => `Tags written into ${n} memo entr${n === 1 ? 'y' : 'ies'}.`,
  aiTagDonePush: (ok, fail) => `Tags written and pushed: ${ok} ok${fail ? `, ${fail} failed` : ''}.`,
  aiTagPushFailedList: (list) => `Push failed for: ${list}`,
  aiTagReviewStale: 'The note changed while generating — please re-run.',
  aiTagReviewNoEntry: 'The memo entry is no longer in the note.',
  aiTagChipRemove: 'Remove',
  aiPanelRefreshBtn: 'Refresh',
  aiPanelClearRunsBtn: 'Clear call log',
  aiPanelClearRunsDone: (n) => `Cleared ${n} AI call record(s).`,
  aiPanelCleared: 'Cleared.',
  aiPolishBtn: (n) => `Polish text for ${n} selected`,
  aiPolishGenerating: (done, total) => `Polishing… ${done}/${total}`,
  aiPolishReviewTitle: 'Confirm the AI-polished text',
  aiPolishReviewDesc: 'Untick an entry to skip it; edit any text before writing. Then write it into the note.',
  aiPolishReviewCheck: 'Write this entry',
  aiPolishDoneLocal: (n) => `Polished text written into ${n} memo entr${n === 1 ? 'y' : 'ies'}.`,
  aiPolishDonePush: (ok, fail) => `Polish written and pushed: ${ok} ok${fail ? `, ${fail} failed` : ''}.`,
  aiPromptAdminTitle: 'Prompt management',
  aiPromptAdminToggleShow: 'Show prompt',
  aiPromptAdminToggleHide: 'Hide prompt',
  aiPromptKindTags: 'Generate tags prompt',
  aiPromptKindPolish: 'Polish prompt',
  aiPromptAdminDesc: 'The system prompt for this function. Edit it, then either overwrite the settings prompt or keep it for this panel only.',
  aiPromptAdminDefaultNote: 'Showing the built-in default prompt.',
  aiPromptAdminCustomNote: 'Showing the prompt from settings.',
  aiPromptAdminSessionNote: 'Showing the panel-only prompt (not saved to settings; lost when the panel is reopened).',
  aiPromptAdminOverrideBtn: 'Overwrite settings prompt',
  aiPromptAdminResetBtn: 'Roll back to default prompt',
  aiPromptAdminOverrideDone: 'Saved to settings.',
  aiPromptAdminResetDone: 'Rolled back to the default prompt.',
  aiPromptAdminPlaceholder: 'System prompt…',
  aiPanelName: 'Memos AI',
  aiPanelDesc: 'Session log of AI calls (prompt, response) — display only, not written to notes.',
  aiPanelEmpty: 'No AI runs yet. Use the “AI: tidy a memo entry” command.',
  aiPanelShowDetails: 'Show prompt / response',
  aiPanelPromptLabel: 'System prompt',
  aiPanelUserLabel: 'User message',
  aiPanelResponseLabel: 'Response',
  aiPanelRunning: '⏳ 请求中…',
  aiPanelNoResponse: '(空)',
  aiPanelCancel: 'Cancel',
  aiPanelUndo: 'Undo',
  aiPanelRetry: 'Retry',
  aiPanelPush: 'Push to Memos',
  aiStatusRunning: '⏳ AI running…',
  aiStatusDone: '✔ AI done',
  aiStatusDoneWritten: '✔ AI written',
  aiStatusCancelled: '⛔ AI cancelled',
  aiStatusFailed: '✖ AI failed',
  aiStatusCancelling: '⛔ cancelling…',
  aiUndoDone: 'AI change undone.',
  aiUndoUnavailable: 'Nothing to undo (already reverted or session lost).',
  aiRunFileMissing: 'The note file no longer exists.',
  aiTagNotRecognised: 'AI did not return a tag line (expected like #a #b).',
  aiNoChange: 'AI returned no change.',
  aiTidyDone: 'AI result written back to the entry.',
  aiTidyFailed: (msg) => `AI tidy failed: ${msg}`,
  aiTestName: 'Test AI connection',
  aiTestDesc: 'Send a tiny request to verify the endpoint, key and model.',
  aiTestButton: 'Test',
  aiTesting: 'Testing…',
  aiTestOk: 'AI connection OK.',
  aiInvalidConfig: 'Set the API base URL first.',
  aiNoModels: 'The endpoint returned no models.',
  aiNoModel: 'Set a model id first.',
  noticeSyncFailedFor: (name, e) => `[${name}] Memos sync failed: ${e}`,
  noticeNoMemosRangeFor: (name) => `[${name}] No Memos found within the selected time range.`,
  noticeNoServerMemosFor: (name) => `[${name}] The server returned 0 Memos: either the account has no Memos, or the access token is invalid.`,
  noticeMissingConfigFor: (name) => `[${name}] Please set this account's server URL and Access token in settings first.`,
  noticeAuthFailedFor: (name, status) => `[${name}] Authentication failed (HTTP ${status}). The Access token is invalid, expired, or lacks permission.`,
  noticePullingFor: (name, file) => `[${name}] Pulling ${file}...`,
  noticePullNoMemosFor: (name, file) => `[${name}] No Memos found for ${file} (with current folder format).`,
  noticePulledFor: (name, n, file) => `[${name}] Pulled ${n} day(s) into ${file}.`,
  noticePullFailedFor: (name, e) => `[${name}] Pull failed: ${e}`,
  noticePushedFor: (name, created, updated, file, skipped) => `[${name}] Pushed from ${file}: ${created} new, ${updated} updated${skipped ? `, ${skipped} skipped` : ''}.`,
  noticePushedSelectionFor: (name, file) => `[${name}] Pushed the selected text from ${file}.`,
  noticeCrossAccountDenied: (target, owner) => `This note belongs to Memos "${owner}" — cannot operate with "${target}". Open a note under "${target}"'s folder, or use the matching account.`,
  noticeNoEnabledAccount: 'No enabled Memos account. Please add or enable an account in settings.',
  noticeAlreadyRunning: (name) => `[${name}] This operation is already running.`,
  noticeAlreadyQueued: (name) => `[${name}] This operation is already queued.`,
  noticeQueued: (name, pending) => `[${name}] Queued — ${pending} task(s) ahead.`,
  pickAccountTitle: (intent) => `Which Memos account do you want to ${intent}?`,
  pickAccountCancel: 'Cancel',
  accountSectionHeading: 'Memos accounts',
  accountAddButton: 'Add account',
  accountEditButton: 'Edit',
  accountDeleteButton: 'Delete',
  accountEnableLabel: 'Enabled',
  accountEmptyHint: 'No account yet. Click "Add account" to create your first Memos account.',
  accountFieldName: 'Account name',
  apiFlavorName: 'API version',
  apiFlavorDesc: 'Which Memos REST API this server uses. Choose New (/api) for Memos 26.x+, or Legacy (/api/v1) for older 0.x servers. Pick wrong and requests 404 — use "Diagnose API connection" if unsure.',
  apiFlavorModern: 'New (/api, 26.x+)',
  apiFlavorV1: 'Legacy (/api/v1, 0.x)',
  apiFlavorAuto: 'Auto-detect (recommended)',
  noticeApiFlavorCorrected: (name, label) => `[${name}] API version auto-corrected to ${label} (the previous surface returned 404/410). Saved.`,
  testConnName: 'Test connection',
  testConnDesc: 'Probe the server with the values above (before saving) and fetch one memo. Under Auto-detect this also reports the detected API version.',
  testConnButton: 'Test connection',
  testConnTesting: 'Testing…',
  testConnMissingUrl: 'Set the Primary server URL first.',
  testConnMissingToken: 'Set the Access token first (needed even to test).',
  testConnOk: (url, label) => `Connected to ${url} — API version: ${label}.`,
  testConnAuth: (status) => `Authentication failed (HTTP ${status}). The Access token is invalid, expired, or lacks permission.`,
  testConnFailed: (detail) => `Connection failed: ${detail}. Check the URL, network, and token.`,
  errWrongApiVersion: 'API version mismatch — the endpoint was not found (404). Open the account settings and switch "API version" between New (/api) and Legacy (/api/v1).',
  accountFieldNameDesc: 'A display name to tell accounts apart (e.g. Personal / Work). Must be unique.',
  accountSaveButton: 'Save',
  accountCancelButton: 'Cancel',
  accountEditNewTitle: 'Add Memos account',
  accountEditTitle: (name) => `Edit account: ${name}`,
  accountBackButton: 'Back',
  accountDeleteTitle: 'Delete account?',
  accountDeleteBody: (name) => `Delete Memos account "${name}"? Its configuration and attachment map will be removed. Notes already synced in your vault are kept. This cannot be undone.`,
  accountDeleteOk: 'Delete account',
  accountDeleteCancel: 'Cancel',
  accountDeleted: (name) => `Account "${name}" deleted.`,
  accountSaved: (name) => `Account "${name}" saved.`,
  errAccountNameEmpty: 'Account name cannot be empty.',
  errAccountNameDup: (name) => `An account named "${name}" already exists.`,
  errAccountFolderDup: (folder, owner) => `Target folder "${folder}" is already used by account "${owner}".`,
  errAccountAttachDup: (folder, owner) => `Attachments folder "${folder}" is already used by account "${owner}".`,
  errAccountFolderEmpty: 'Target notes folder cannot be empty.',
};

const ZH: I18n = {
  ribbonSync: '同步 Memos',
  cmdSyncNow: '立即同步 Memos',
  cmdSyncIncremental: '立即同步 Memos（增量）',
  cmdSyncForce: '立即同步 Memos（全量重建）',
  cmdSyncCancel: '取消正在进行的 Memos 同步',
  cmdPullFile: '拉取当前文件（Memos -> 笔记）',
  cmdPushFile: '推送当前文件到 Memos（笔记 -> Memos）',
  cmdPushSelection: '推送选中内容到 Memos',
  menuPull: 'Memos：拉取当前文件',
  menuPush: 'Memos：推送当前文件',
  menuPushSelection: 'Memos：推送选中内容',
  headServer: '服务器连接',
  headStorage: '存储与目录',
  headMarkers: '同步标记',
  headBehavior: '同步行为',
  primaryUrlName: '主服务器地址',
  primaryUrlDesc: '你的 Memos 实例地址（例如 https://memos.example.com）',
  fallbackUrlName: '备用服务器地址（可选）',
  fallbackUrlDesc: '当主地址不可达时使用的本地或局域网地址',
  accessTokenName: '访问令牌',
  accessTokenDesc: '在 Memos 设置 -> 我的账户 中生成的个人访问令牌',
  targetFolderName: '目标笔记目录',
  targetFolderDesc: '每日 Memos Markdown 文件保存的目录',
  dateFolderName: '日期目录格式（可选）',
  dateFolderDesc: '只控制子目录；文件名始终为 YYYY-MM-DD.md。可用令牌：YYYY YY MM M DD D。例如 "YYYY/MM" -> Memos/2026/11/2026-11-02.md。留空则平铺在目标目录下。',
  attachmentsFolderName: '附件目录',
  attachmentsFolderDesc: '下载的图片与附件保存的目录（固定单一目录，子目录布局下同样可用）',
  downloadAttachmentsName: '下载附件',
  downloadAttachmentsDesc: '自动下载图片/附件到仓库并以双链方式引用',
  pushAttachmentsName: '推送本地附件',
  pushAttachmentsDesc: '推送笔记时，把其中的本地附件移动到附件目录并上传到 Memos（关联到对应 memo）。',
  markersHint: '自定义包裹自动同步区块的标记。只需填写 HTML 注释「内部」的文本——'
    + '两端的注释定界符会自动补齐（请勿自行输入）。'
    + '要求：至少 10 个字符；必须包含至少一个特殊字符（不能只是字母或数字）；'
    + '不能包含尖括号。默认值：MEMOS-SYNC-START / MEMOS-SYNC-END。',
  startMarkerName: '起始标记',
  startMarkerDesc: '起始注释内部的文本（定界符自动补齐）。按回车或点击别处生效。',
  endMarkerName: '结束标记',
  endMarkerDesc: '结束注释内部的文本（定界符自动补齐）。按回车或点击别处生效。',
  resetMarkersName: '恢复默认标记',
  resetMarkersDesc: `恢复默认值："${DEFAULT_START_MARKER}" / "${DEFAULT_END_MARKER}"`,
  resetButton: '恢复默认',
  syncDaysName: '同步天数限制',
  syncDaysDesc: '仅同步最近 N 天内创建的 Memos（0 = 同步全部）',
  syncOnStartupName: '启动时同步',
  syncOnStartupDesc: 'Obsidian 打开 4 秒后自动同步 Memos',
  autoSyncName: '后台同步间隔（分钟）',
  autoSyncDesc: '设为 0 以禁用周期性后台同步',
  markerStartLabel: '起始标记',
  markerEndLabel: '结束标记',
  errEmpty: (l) => `${l}不能为空。`,
  errTooShort: (l) => `${l}长度不能少于 10 个字符。`,
  errLineBreak: (l) => `${l}不能包含换行。`,
  errAngle: (l) => `${l}不能包含 "<"、">" 或 "<!--"/"-->" —— 这些由插件自动补充。`,
  errCommentEdge: (l) => `${l}不能以 "!--" 开头或以 "--" 结尾 —— 会与注释语法冲突。`,
  errNoSpecial: (l) => `${l}必须包含至少一个特殊字符（不能只是字母或数字）。`,
  errNoAlnum: (l) => `${l}必须包含至少一个字母或数字。`,
  errSame: '起始标记与结束标记不能相同。',
  modalTitle: '更改同步标记？',
  modalBody: (folder) => `更改标记将重写「${folder}」下的每一个 .md 文件，以保证已有的同步区块继续生效。`
    + `旧标记之间的内容会保留，仅替换标记行。`,
  modalWarn: '该批量替换只会立即执行一次。是否继续？',
  modalCancel: '取消',
  modalConfirm: '替换所有文件中的标记',
  noticeSyncFailed: (e) => `Memos 同步失败：${e}`,
  noticeNoBlock: '该文件中未找到同步区块。',
  noticeNoEntries: '没有可推送的条目。',
  noticeNothingNew: (skipped, remoteCount) => `没有新内容可推送（已跳过 ${skipped} 条已存在条目；服务器共 ${remoteCount} 条）。`,
  noticePushFailed: (e) => `推送失败：${e}`,
  noticeNoSelection: '请先选中一段文字，或用「推送当前文件」同步整篇笔记。',
  confirmSelectionTitle: '将选中内容推送为新的 Memo？',
  confirmSelectionBody: (name) => `「${name}」已包含同步内容（存在 %%memos-id%% 标识）。\n只推送选中部分会新建一条 Memo。是否继续？`,
  confirmSelectionOk: '推送选中内容（新建 Memo）',
  confirmSelectionCancel: '取消',
  noticeSelectionCancelled: '已取消推送选中内容。',
  noticeEmptyNote: '没有可推送的内容：跳过元数据后正文为空。',
  noticeMarkersUpdated: (n, root) => `已在「${root}」下更新 ${n} 个文件的标记。`,
  noticeInvalidMarker: (e) => `标记无效：${e}`,
  noticeMarkerCancelled: '已取消更改标记。',
  noticeMigrationFailed: (e) => `标记迁移失败：${e}`,
  // ---- 多账号 ----
  cmdSyncAll: '同步所有 Memos 账号',
  cmdDiag: '诊断 API 连接（打印请求 URL）',
  debugLogName: '调试日志',
  debugLogDesc: '把每个 Memos 请求的 URL/状态打印到开发者控制台（默认关闭）。排查 404 时打开。',
  defaultAccountName: '默认',
  pickForSync: '同步',
  pickForPull: '拉取',
  pickForPush: '推送',
  noticeSyncingFor: (name) => `【${name}】正在同步 Memos…`,
  noticeSyncCompleteFor: (name, n) => `【${name}】Memos 同步完成（${n} 条）。`,
  noticeSyncCancelling: '正在取消同步…',
  noticeSyncCancelled: (name) => `【${name}】已取消同步。`,
  noticeProgressFor: (name, done, total) => `【${name}】同步中… ${done}/${total}`,
  noticeConflictsBackedUp: (name, n) => `【${name}】${n} 条被本地编辑过的条目已保留，并备份到 _conflicts。`,
  headFilters: '筛选',
  includeTagsName: '仅包含标签',
  includeTagsDesc: '逗号分隔。填写后仅拉取带这些标签的 memo（留空 = 全部）。',
  excludeTagsName: '排除标签',
  excludeTagsDesc: '逗号分隔。带这些标签的 memo 一律不拉取。',
  skipArchivedName: '跳过归档 memo',
  skipArchivedDesc: '不拉取服务器状态为 ARCHIVED 的 memo。',
  startupDelayName: '启动同步延迟（秒）',
  startupDelayDesc: 'Obsidian 打开后等待多久再执行自动同步。',
  skipIfSyncedName: '今天已同步则跳过',
  skipIfSyncedDesc: '启动时跳过今天已成功同步过的账号。',
  aiSectionName: 'AI 整理（可选）',
  aiEnabledName: '启用 AI 整理',
  aiEnabledDesc: '拉取时用 OpenAI 兼容模型改写每条 memo，再写入笔记。',
  aiProviderName: '服务商',
  aiProviderDesc: '按服务商预填 base URL；选「自定义」可自行填写。',
  aiProviderCustom: '自定义',
  aiBaseUrlName: 'API Base URL',
  aiBaseUrlDesc: 'chat-completions 接口根地址（缺少时自动补 /v1）。',
  aiKeyName: 'API Key',
  aiKeyDesc: '作为 Bearer token 发送，仅存于插件设置中。',
  aiModelName: '模型',
  aiModelDesc: '模型 id，如 gpt-4o-mini / deepseek-chat。',
  aiPolishPromptName: '整理正文 提示词（可编辑）',
  aiPolishPromptDesc: '“整理正文”任务的 system 提示词；显示的是内置默认，改动即覆盖。',
  aiTagsPromptName: '生成标签 提示词（可编辑）',
  aiTagsPromptDesc: '“生成标签”任务的 system 提示词；显示的是内置默认，改动即覆盖。',
  aiResetPromptButton: '恢复默认提示词',
  aiPromptDefaultNote: '当前为内置默认，编辑后会覆盖它。',
  maintenanceName: '维护',
  openConflictsName: '打开冲突备份目录',
  openConflictsDesc: '定位本地编辑条目被备份到的 _conflicts 目录。',
  openButton: '打开',
  noConflictsFound: '未找到 _conflicts 目录。',
  cleanBackupsName: '清理旧冲突备份',
  cleanBackupsDesc: '删除超过设定天数的冲突备份文件（设为 0 删除全部）。',
  cleanBackupsButton: '清理',
  cleanBackupsDone: (n) => `已删除 ${n} 个冲突备份文件。`,
  clearIgnoredName: '清除本地删除保护',
  clearIgnoredDesc: (n) => `当前忽略（本地已删除）的 memo id 共 ${n} 个。清除后可重新拉取。`,
  clearIgnoredButton: '清除',
  clearIgnoredDone: '已清除忽略列表。',
  conflictBackupTitle: (date) => `# 同步冲突备份 ${date}`,
  conflictBackupLocalLabel: '当前本地版本（已保留在笔记中）：',
  conflictBackupRemoteLabel: '远端版本（本次未覆盖）：',
  diagNotice: (name, flavor, body) => `【${name}】诊断（当前 API 版本=${flavor}）：` + '\n' + body,
  attachmentDiagNotice: (found, uploaded, reused, failed, detail) => `附件处理异常：识别 ${found}，上传 ${uploaded}，复用 ${reused}，失败 ${failed}` + (detail ? ` | ${detail}` : ''),
  aiDisabledHint: '在上方启用 AI 整理后，即可配置服务商、模型与提示词。',
  aiFetchModelsButton: '拉取模型',
  aiFetching: '拉取中…',
  aiFetchModelsFailed: (msg) => `拉取模型失败：${msg}`,
  aiModelPickTitle: (n) => `选择模型（共 ${n} 个）`,
  aiModelPickCancel: '取消',
  aiEntryPickTitle: (n) => `选择要 AI 处理的 memo 条目（共 ${n} 条）`,
  aiEntryPickCancel: '取消',
  aiTaskPickTitle: '要用 AI 对这个条目做什么？',
  aiTaskLabelPolish: '整理正文',
  aiTaskLabelTags: '生成标签',
  aiTaskLabelBoth: '整理 + 标签',
  aiNewNoteTitle: '这条新笔记要用 AI 吗？',
  aiNewNoteDesc: '可选：推送前让 AI 整理正文和/或生成标签。',
  aiNewNoteSkip: '原样推送',
  aiNewNoteConfirm: '用 AI 推送',
  noticeAiBusy: '已有 AI 任务在运行，请稍候。',
  noticeAiDisabled: '请先在设置中开启「AI 整理」。',
  aiTestFailedHTTP: (detail) => `AI 请求失败：${detail}`,
  cmdAiTidy: 'AI：整理当前笔记的 Memo 条目',
  cmdAiPanel: '打开 Memos AI 面板',
  aiTagSectionTitle: 'AI：生成标签 / 整理（当前笔记）',
  aiTagSectionHint: '勾选同步区块内的 memo 条目来生成标签（可多选）。',
  aiTagSectionNone: '请先打开一篇带同步区块的笔记 —— 它的 memo 条目会列在这里。',
  aiTagSelectAll: '全选',
  aiTagSelectNone: '清空',
  aiTagGenerateBtn: (n) => `为选中的 ${n} 条生成标签`,
  aiTagNeedSelect: '请先勾选至少一个 memo 条目。',
  aiTagGenerating: (done, total) => `正在生成标签… ${done}/${total}`,
  aiTagReviewTitle: '确认 AI 生成的标签',
  aiTagReviewDesc: '默认全选 AI 生成的标签。可以取消勾选、修改或删除标签，也可以新增补充 tag，然后确认写入。',
  aiTagReviewAddPlaceholder: '输入标签后回车添加（空格 / 逗号分隔）',
  aiTagReviewAddBtn: '添加',
  aiTagReviewConfirmLocal: '确认（写入本地）',
  aiTagReviewConfirmPush: '确认并推送',
  aiTagReviewCancel: '取消',
  aiTagReviewNoTags: '（无标签）',
  aiTagReviewEntryMeta: (id, created) => `memo ${id} · ${created}`,
  aiTagReviewEmpty: '所有标签都为空 —— 不会写入。',
  aiTagReviewAllEmpty: '没有可写入的标签 —— 所有条目的标签都被取消了。',
  aiTagDoneLocal: (n) => `已为 ${n} 个 memo 条目写入标签。`,
  aiTagDonePush: (ok, fail) => `已写入并推送：${ok} 条成功${fail ? `，${fail} 条失败` : ''}。`,
  aiTagPushFailedList: (list) => `推送失败：${list}`,
  aiTagReviewStale: '生成期间笔记已发生变化，请重新生成。',
  aiTagReviewNoEntry: '该 memo 条目已不在笔记中。',
  aiTagChipRemove: '移除',
  aiPanelRefreshBtn: '刷新',
  aiPanelClearRunsBtn: '清除调用记录',
  aiPanelClearRunsDone: (n) => `已清除 ${n} 条 AI 调用记录。`,
  aiPanelCleared: '已清除。',
  aiPolishBtn: (n) => `整理正文（选中 ${n} 条）`,
  aiPolishGenerating: (done, total) => `正在整理… ${done}/${total}`,
  aiPolishReviewTitle: '确认 AI 整理的正文',
  aiPolishReviewDesc: '可取消勾选某条不写入，正文可修改后再确认写入。',
  aiPolishReviewCheck: '写入这条',
  aiPolishDoneLocal: (n) => `已为 ${n} 个 memo 条目写入整理后的正文。`,
  aiPolishDonePush: (ok, fail) => `已写入并推送：${ok} 条成功${fail ? `，${fail} 条失败` : ''}。`,
  aiPromptAdminTitle: '提示词管理',
  aiPromptAdminToggleShow: '展开提示词',
  aiPromptAdminToggleHide: '收起提示词',
  aiPromptKindTags: '生成标签 提示词',
  aiPromptKindPolish: '整理正文 提示词',
  aiPromptAdminDesc: '该功能的 system 提示词。可修改后选择是否覆盖配置项；不覆盖只在当前 Memos AI 面板保留，重开面板后失效。',
  aiPromptAdminDefaultNote: '当前显示的是内置默认提示词。',
  aiPromptAdminCustomNote: '当前显示的是配置项里保存的提示词。',
  aiPromptAdminSessionNote: '当前显示的是面板内临时提示词（未写入配置，重开面板后失效）。',
  aiPromptAdminOverrideBtn: '覆盖配置项提示词',
  aiPromptAdminResetBtn: '回滚默认提示词',
  aiPromptAdminOverrideDone: '已保存到配置项。',
  aiPromptAdminResetDone: '已回滚为默认提示词。',
  aiPromptAdminPlaceholder: 'System 提示词…',
  aiPanelName: 'Memos AI',
  aiPanelDesc: 'AI 调用记录（prompt/返回），仅展示，不写入笔记。',
  aiPanelEmpty: '还没有 AI 调用。用命令「AI：整理当前笔记的 Memo 条目」。',
  aiPanelShowDetails: '展开 prompt / 返回',
  aiPanelPromptLabel: 'System 提示词',
  aiPanelUserLabel: '用户消息',
  aiPanelResponseLabel: 'AI 返回',
  aiPanelRunning: '⏳ 请求中…',
  aiPanelNoResponse: '（空）',
  aiPanelCancel: '取消',
  aiPanelUndo: '撤销',
  aiPanelRetry: '重试',
  aiPanelPush: '推送到 Memos',
  aiStatusRunning: '⏳ AI 运行中…',
  aiStatusDone: '✔ AI 完成',
  aiStatusDoneWritten: '✔ AI 已写回',
  aiStatusCancelled: '⛔ AI 已取消',
  aiStatusFailed: '✖ AI 失败',
  aiStatusCancelling: '⛔ 正在取消…',
  aiUndoDone: '已撤销 AI 改动。',
  aiUndoUnavailable: '无可撤销（已恢复或会话已丢）。',
  aiRunFileMissing: '笔记文件已不存在。',
  aiTagNotRecognised: 'AI 没有返回标签行（应形如 #a #b）。',
  aiNoChange: 'AI 没有返回任何改动。',
  aiTidyDone: 'AI 结果已写回该条目。',
  aiTidyFailed: (msg) => `AI 整理失败：${msg}`,
  aiTestName: '测试 AI 连接',
  aiTestDesc: '发送一次最小请求，验证地址、密钥与模型。',
  aiTestButton: '测试',
  aiTesting: '测试中…',
  aiTestOk: 'AI 连接正常。',
  aiInvalidConfig: '请先填写 API Base URL。',
  aiNoModels: '该接口未返回任何模型。',
  aiNoModel: '请先填写模型 id。',
  noticeSyncFailedFor: (name, e) => `【${name}】Memos 同步失败：${e}`,
  noticeNoMemosRangeFor: (name) => `【${name}】所选时间范围内未找到 Memos。`,
  noticeNoServerMemosFor: (name) => `【${name}】服务器返回 0 条 Memos：可能该账号里没有 Memo，也可能访问令牌无效。`,
  noticeMissingConfigFor: (name) => `【${name}】请先在设置中填写该账号的服务器地址与访问令牌。`,
  noticeAuthFailedFor: (name, status) => `【${name}】鉴权失败（HTTP ${status}）。访问令牌无效、已过期或无权限。`,
  noticePullingFor: (name, file) => `【${name}】正在拉取 ${file}…`,
  noticePullNoMemosFor: (name, file) => `【${name}】未找到 ${file} 对应的 Memos（按当前目录格式）。`,
  noticePulledFor: (name, n, file) => `【${name}】已拉取 ${n} 天内容到 ${file}。`,
  noticePullFailedFor: (name, e) => `【${name}】拉取失败：${e}`,
  noticePushedFor: (name, created, updated, file, skipped) => `【${name}】已同步 ${file}：新增 ${created} 条、更新 ${updated} 条${skipped ? `（跳过 ${skipped} 条）` : ''}。`,
  noticePushedSelectionFor: (name, file) => `【${name}】已推送 ${file} 中选中的内容。`,
  noticeCrossAccountDenied: (target, owner) => `该笔记属于 Memos「${owner}」，不能对「${target}」操作。请打开「${target}」目录下的笔记，或改用对应账号。`,
  noticeNoEnabledAccount: '没有已启用的 Memos 账号，请先在设置中添加或启用账号。',
  noticeAlreadyRunning: (name) => `【${name}】该操作正在运行中。`,
  noticeAlreadyQueued: (name) => `【${name}】该操作已在队列中。`,
  noticeQueued: (name, pending) => `【${name}】已加入队列——前面还有 ${pending} 个任务。`,
  pickAccountTitle: (intent) => `请选择要${intent}的 Memos 账号`,
  pickAccountCancel: '取消',
  accountSectionHeading: 'Memos 账号',
  accountAddButton: '添加账号',
  accountEditButton: '编辑',
  accountDeleteButton: '删除',
  accountEnableLabel: '启用',
  accountEmptyHint: '还没有账号。点击「添加账号」创建第一个 Memos 账号。',
  accountFieldName: '账号名称',
  apiFlavorName: 'API 版本',
  apiFlavorDesc: '该服务器使用哪套 Memos REST 接口。Memos 26.x+ 选「新版（/api）」，老 0.x 服务器选「旧版（/api/v1）」。选错会 404——不确定时用命令「诊断 API 连接」。',
  apiFlavorModern: '新版（/api，26.x+）',
  apiFlavorV1: '旧版（/api/v1，0.x）',
  apiFlavorAuto: '自动检测（推荐）',
  noticeApiFlavorCorrected: (name, label) => `【${name}】已自动纠正 API 版本为 ${label}（原接口返回 404/410），已保存。`,
  testConnName: '测试连接',
  testConnDesc: '用上面的配置（保存前即可）探测服务器并拉取一条 memo；自动检测模式下还会报告探测到的 API 版本。',
  testConnButton: '测试连接',
  testConnTesting: '测试中…',
  testConnMissingUrl: '请先填写主服务器地址。',
  testConnMissingToken: '请先填写访问令牌（测试也需要）。',
  testConnOk: (url, label) => `连接成功：${url} —— API 版本：${label}。`,
  testConnAuth: (status) => `认证失败（HTTP ${status}）。访问令牌无效、已过期或权限不足。`,
  testConnFailed: (detail) => `连接失败：${detail}。请检查地址、网络和令牌。`,
  errWrongApiVersion: 'API 版本不匹配——接口未找到（404）。请在账号设置里把「API 版本」在新版（/api）与旧版（/api/v1）之间切换。',
  accountFieldNameDesc: '用于区分账号的显示名（如：个人 / 工作），必须唯一。',
  accountSaveButton: '保存',
  accountCancelButton: '取消',
  accountEditNewTitle: '添加 Memos 账号',
  accountEditTitle: (name) => `编辑账号：${name}`,
  accountBackButton: '返回',
  accountDeleteTitle: '删除账号？',
  accountDeleteBody: (name) => `确定删除 Memos 账号「${name}」？该账号的配置与附件映射会被移除。仓库中已同步的笔记会保留。此操作无法撤销。`,
  accountDeleteOk: '删除账号',
  accountDeleteCancel: '取消',
  accountDeleted: (name) => `已删除账号「${name}」。`,
  accountSaved: (name) => `已保存账号「${name}」。`,
  errAccountNameEmpty: '账号名称不能为空。',
  errAccountNameDup: (name) => `已存在名为「${name}」的账号。`,
  errAccountFolderDup: (folder, owner) => `目标笔记目录「${folder}」已被账号「${owner}」使用。`,
  errAccountAttachDup: (folder, owner) => `附件目录「${folder}」已被账号「${owner}」使用。`,
  errAccountFolderEmpty: '目标笔记目录不能为空。',
};

const LANG: Lang = detectLang();
const T: I18n = LANG === 'zh' ? ZH : EN;

/** AI model ids fetched from the endpoint (session cache, shared across rerenders). */
let aiFetchedModels: string[] = [];

/** A concrete REST API surface Memos answers on. */
type ApiSurface = 'modern' | 'v1';

/**
 * The account's API-version setting. 'auto' probes the server once and caches
 * the result (MemosAccount.apiFlavorResolved); 'modern'/'v1' pin a surface.
 */
type ApiFlavor = 'auto' | 'modern' | 'v1';

/**
 * One Memos account (sub-account). Each holds a complete, independent config so
 * a personal Memos and a work Memos can write to different folders on possibly
 * different servers without interfering.
 */
interface MemosAccount {
  /** Immutable internal id (randomUUID). Keys attachment maps / run locks. */
  id: string;
  /** User-visible name (Chinese or English). Must be unique (case-insensitive). */
  name: string;
  /** Disabled accounts keep their config but are excluded from every operation. */
  enabled: boolean;
  primaryUrl: string;
  fallbackUrl: string;
  accessToken: string;
  targetFolder: string;
  attachmentsFolder: string;
  syncDaysLimit: number;
  downloadAttachments: boolean;
  dateFolderFormat: string;
  pushAttachments: boolean;
  /** Only pull memos carrying one of these tags (comma list, empty = all). */
  includeTags: string;
  /** Never pull memos carrying any of these tags (comma list). */
  excludeTags: string;
  /** Skip memos whose server state is ARCHIVED. */
  skipArchivedMemos: boolean;
  /**
   * Which REST API version this account speaks. 'auto' detects the surface by
   * probing the server (GET /api/instance/profile) and remembers the answer in
   * apiFlavorResolved; a 404/410 auto-corrects to the other surface.
   */
  apiFlavor: ApiFlavor;
  /**
   * Cached concrete surface for 'auto' mode (and the last auto-corrected one).
   * Absent until the first probe resolves it. Ignored when apiFlavor is pinned.
   */
  apiFlavorResolved?: ApiSurface;
}

/** AI cleanup provider settings (OpenAI-compatible chat completions). */
type AiProvider = 'lmstudio' | 'deepseek' | 'openai' | 'custom';
interface AiSettings {
  enabled: boolean;
  provider: AiProvider;
  apiBaseUrl: string;
  apiKey: string;
  modelName: string;
  /** Custom system prompt for "polish" (body tidy); empty = built-in default. */
  polishPrompt: string;
  /** Custom system prompt for "tags" (generate tags); empty = built-in default. */
  tagsPrompt: string;
}

interface MemosSyncSettings {
  /** Schema version for migration. 1 (legacy single-account) -> 2 (multi). */
  schemaVersion: number;
  accounts: MemosAccount[];
  /**
   * GLOBAL sync markers (shared by every account). Internal = inner text only;
   * the <!-- --> delimiters are added by the plugin. A marker change rewrites
   * every .md file under EACH account's targetFolder.
   */
  startMarker: string;
  endMarker: string;
  // Global (NOT per-account): startup sync + background interval apply to every
  // enabled account (run one after another via the serial queue).
  syncOnStartup: boolean;
  autoSyncInterval: number;
  /** Print every request URL/status to the console (diagnostics). Default off. */
  debugLog: boolean;
  /** Skip an automatic startup sync for accounts already synced today. */
  skipIfSyncedToday: boolean;
  /** Seconds to wait after startup before the automatic sync runs. */
  startupSyncDelaySec: number;
  /** AI cleanup settings (OpenAI-compatible). */
  ai: AiSettings;
  /** Days of conflict backups to keep when cleaning (0 = delete all). */
  cleanupBackupsDays: number;
}

const DEFAULT_ACCOUNT_FIELDS = {
  primaryUrl: '',
  fallbackUrl: '',
  accessToken: '',
  targetFolder: 'Memos',
  attachmentsFolder: 'Attachments',
  syncDaysLimit: 30,
  downloadAttachments: true,
  dateFolderFormat: '',
  pushAttachments: true,
  includeTags: '',
  excludeTags: '',
  skipArchivedMemos: false,
  apiFlavor: 'auto' as ApiFlavor
};

function makeAccountId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch { /* fall through */ }
  return `acc_${Date.now()}_${Math.floor(Math.random() * 1e9)}`;
}

function newAccount(name: string, overrides: Partial<MemosAccount> = {}): MemosAccount {
  return {
    id: makeAccountId(),
    name,
    enabled: true,
    ...DEFAULT_ACCOUNT_FIELDS,
    ...overrides
  };
}

const DEFAULT_SETTINGS: MemosSyncSettings = {
  schemaVersion: 2,
  accounts: [],
  startMarker: DEFAULT_START_MARKER,
  endMarker: DEFAULT_END_MARKER,
  syncOnStartup: true,
  autoSyncInterval: 0,
  debugLog: false,
  skipIfSyncedToday: false,
  startupSyncDelaySec: 3,
  ai: {
    enabled: false,
    provider: 'openai',
    apiBaseUrl: 'https://api.openai.com',
    apiKey: '',
    modelName: 'gpt-4o-mini',
    polishPrompt: '',
    tagsPrompt: ''
  },
  cleanupBackupsDays: 30
};

interface MemoAttachment {
  name?: string;
  filename?: string;
}

interface MemoItem {
  name?: string;
  content?: string;
  createTime?: string | number;
  displayTime?: string | number;
  updateTime?: string | number;
  /** 'NORMAL' | 'ARCHIVED' (server memo state). */
  state?: string;
  tags?: string[];
  visibility?: string;
  attachments?: MemoAttachment[];
  resources?: MemoAttachment[];
}

/** Shape of a Memos create/update response (varies across server versions). */
interface MemosWriteResponse {
  name?: string;
  memo?: { name?: string };
}

// ---------------------------------------------------------------------------
// Marker helpers. Markers are stored internally as the inner text only; the
// surrounding <!-- and --> are always added by the plugin.
// ---------------------------------------------------------------------------



/**
 * Validate a user-supplied marker string (the inner part, without <!-- / -->).
 * Returns null when valid, otherwise a human-readable error message.
 */
function validateMarker(raw: string, kind: 'start' | 'end', other: string): string | null {
  const label = kind === 'start' ? T.markerStartLabel : T.markerEndLabel;
  const code = validateMarkerCode(raw, other);
  switch (code) {
    case 'empty': return T.errEmpty(label);
    case 'short': return T.errTooShort(label);
    case 'linebreak': return T.errLineBreak(label);
    case 'angle': return T.errAngle(label);
    case 'commentEdge': return T.errCommentEdge(label);
    case 'noSpecial': return T.errNoSpecial(label);
    case 'noAlnum': return T.errNoAlnum(label);
    case 'same': return T.errSame;
    default: return null;
  }
}

// ---------------------------------------------------------------------------
// Date folder format. Diary-core-plugin style: the template controls the
// DIRECTORY only; the file name is always YYYY-MM-DD.md.
// Supported tokens: YYYY, YY, MM, M, DD, D. Any other character is literal.
// ---------------------------------------------------------------------------



// ---------------------------------------------------------------------------
// Folder suggester (used by the legacy display() settings path, < 1.13.0).
// ---------------------------------------------------------------------------

class FolderSuggest extends AbstractInputSuggest<TFolder> {
  private inputEl: HTMLInputElement;
  constructor(app: App, inputEl: HTMLInputElement) {
    super(app, inputEl);
    this.inputEl = inputEl;
  }
  getSuggestions(inputStr: string): TFolder[] {
    const lower = inputStr.toLowerCase();
    const folders: TFolder[] = [];
    this.app.vault.getAllLoadedFiles().forEach((file) => {
      if (file instanceof TFolder && file.path.toLowerCase().contains(lower)) {
        folders.push(file);
      }
    });
    return folders;
  }
  renderSuggestion(folder: TFolder, el: HTMLElement): void {
    el.setText(folder.path);
  }
  selectSuggestion(folder: TFolder): void {
    this.inputEl.value = folder.path;
    this.inputEl.trigger('input');
    this.close();
  }
}

// ---------------------------------------------------------------------------
// Confirm modal used when the markers change.
// ---------------------------------------------------------------------------

class MarkerChangeModal extends Modal {
  private onConfirm: () => void;
  private onCancel: () => void;
  private touched: number;

  constructor(app: App, folderLabel: string, onConfirm: () => void, onCancel: () => void) {
    super(app);
    this.onConfirm = onConfirm;
    this.onCancel = onCancel;
    this.folderLabel = folderLabel;
    this.touched = 0;
  }
  private folderLabel: string;

  onOpen() {
    const { contentEl } = this;
    contentEl.createEl('h2', { text: T.modalTitle });
    contentEl.createEl('p', { text: T.modalBody(this.folderLabel) });
    contentEl.createEl('p', {
      text: T.modalWarn,
      cls: 'mod-warning'
    });

    const buttons = contentEl.createDiv({ cls: 'modal-button-container' });
    const cancel = buttons.createEl('button', { text: T.modalCancel });
    cancel.addEventListener('click', () => {
      this.touched = 2;
      this.close();
      this.onCancel();
    });
    const confirm = buttons.createEl('button', { text: T.modalConfirm, cls: 'mod-cta' });
    confirm.addEventListener('click', () => {
      this.touched = 1;
      this.close();
      this.onConfirm();
    });
  }

  onClose() {
    this.contentEl.empty();
    // If the modal was dismissed without a button (Esc / click outside), treat
    // it as a cancel so the persisted marker is rolled back.
    if (this.touched === 0) this.onCancel();
  }
}

/** Simple yes/no confirmation modal that resolves to true/false. */
class ConfirmModal extends Modal {
  private title: string;
  private body: string;
  private okText: string;
  private cancelText: string;
  private resolve: (v: boolean) => void;
  private answered = false;
  constructor(app: App, title: string, body: string, okText: string, cancelText: string, resolve: (v: boolean) => void) {
    super(app);
    this.title = title; this.body = body; this.okText = okText; this.cancelText = cancelText; this.resolve = resolve;
  }
  onOpen() {
    const { contentEl } = this;
    contentEl.createEl("h2", { text: this.title });
    contentEl.createEl("p", { text: this.body, cls: "memos-sync-confirm-body" });
    const buttons = contentEl.createDiv({ cls: "modal-button-container" });
    buttons.createEl("button", { text: this.cancelText }).addEventListener("click", () => { this.answered = true; this.close(); this.resolve(false); });
    buttons.createEl("button", { text: this.okText, cls: "mod-cta" }).addEventListener("click", () => { this.answered = true; this.close(); this.resolve(true); });
  }
  onClose() { this.contentEl.empty(); if (!this.answered) this.resolve(false); }
}

/** Modal that lets the user pick which account an operation should use. */
class AccountPickModal extends Modal {
  private intent: string;
  private accounts: MemosAccount[];
  private resolve: (acc: MemosAccount | null) => void;
  private answered = false;
  constructor(app: App, intent: string, accounts: MemosAccount[], resolve: (acc: MemosAccount | null) => void) {
    super(app);
    this.intent = intent; this.accounts = accounts; this.resolve = resolve;
  }
  onOpen() {
    const { contentEl } = this;
    contentEl.createEl('h2', { text: T.pickAccountTitle(this.intent) });
    for (const acc of this.accounts) {
      const row = contentEl.createDiv({ cls: 'memos-sync-account-pick-row' });
      row.setCssStyles({ padding: '8px', cursor: 'pointer' });
      row.createDiv({ text: acc.name }).setCssStyles({ fontWeight: '600' });
      if (acc.targetFolder) row.createDiv({ text: acc.targetFolder, cls: 'setting-item-description' });
      row.addEventListener('click', () => { this.answered = true; this.close(); this.resolve(acc); });
    }
    const buttons = contentEl.createDiv({ cls: 'modal-button-container' });
    buttons.createEl('button', { text: T.pickAccountCancel }).addEventListener('click', () => { this.answered = true; this.close(); this.resolve(null); });
  }
  onClose() { this.contentEl.empty(); if (!this.answered) this.resolve(null); }
}

/** Modal that lists the AI model ids fetched from the endpoint so the user can pick one. */
class ModelPickModal extends Modal {
  private models: string[];
  private current: string;
  private resolve: (model: string | null) => void;
  private answered = false;
  constructor(app: App, models: string[], current: string, resolve: (model: string | null) => void) {
    super(app);
    this.models = models; this.current = current; this.resolve = resolve;
  }
  onOpen() {
    const { contentEl } = this;
    contentEl.createEl('h2', { text: T.aiModelPickTitle(this.models.length) });
    const list = contentEl.createDiv({ cls: 'memos-sync-model-pick-list' });
    list.setCssStyles({ maxHeight: '50vh', overflowY: 'auto', marginBottom: '12px' });
    for (const m of this.models) {
      const row = list.createDiv({ cls: 'memos-sync-model-pick-row' });
      row.setCssStyles({ padding: '6px 10px', cursor: 'pointer', borderRadius: '4px' });
      row.setText(m);
      if (m === this.current) row.setCssStyles({ fontWeight: '600', background: 'var(--background-modifier-hover)' });
      row.addEventListener('click', () => { this.answered = true; this.close(); this.resolve(m); });
    }
    const buttons = contentEl.createDiv({ cls: 'modal-button-container' });
    buttons.createEl('button', { text: T.aiModelPickCancel }).addEventListener('click', () => { this.answered = true; this.close(); this.resolve(null); });
  }
  onClose() { this.contentEl.empty(); if (!this.answered) this.resolve(null); }
}

/** Modal letting the user pick which memo entry (in a day note) to run AI on. */
class AiEntryPickModal extends Modal {
  private entries: { index: number; preview: string }[];
  private resolve: (index: number | null) => void;
  private answered = false;
  constructor(app: App, entries: { index: number; preview: string }[], resolve: (index: number | null) => void) {
    super(app); this.entries = entries; this.resolve = resolve;
  }
  onOpen() {
    const { contentEl } = this;
    contentEl.createEl('h2', { text: T.aiEntryPickTitle(this.entries.length) });
    const list = contentEl.createDiv({ cls: 'memos-sync-ai-entry-list' });
    list.setCssStyles({ maxHeight: '55vh', overflowY: 'auto', marginBottom: '12px' });
    for (const e of this.entries) {
      const row = list.createDiv({ cls: 'memos-sync-ai-entry-row' });
      row.setCssStyles({ padding: '8px 10px', cursor: 'pointer', borderRadius: '4px', borderBottom: '1px solid var(--background-modifier-border)' });
      row.setText(e.preview);
      row.addEventListener('click', () => { this.answered = true; this.close(); this.resolve(e.index); });
    }
    const buttons = contentEl.createDiv({ cls: 'modal-button-container' });
    buttons.createEl('button', { text: T.aiEntryPickCancel }).addEventListener('click', () => { this.answered = true; this.close(); this.resolve(null); });
  }
  onClose() { this.contentEl.empty(); if (!this.answered) this.resolve(null); }
}

/** Modal to choose the AI task kind (polish / tags / both) for one entry. */
class AiTaskPickModal extends Modal {
  private resolve: (kind: AiTaskKind | null) => void;
  private answered = false;
  constructor(app: App, resolve: (kind: AiTaskKind | null) => void) { super(app); this.resolve = resolve; }
  onOpen() {
    const { contentEl } = this;
    contentEl.createEl('h2', { text: T.aiTaskPickTitle });
    const buttons = contentEl.createDiv({ cls: 'modal-button-container' });
    buttons.createEl('button', { text: T.aiTaskLabelPolish }).addEventListener('click', () => { this.answered = true; this.close(); this.resolve('polish'); });
    buttons.createEl('button', { text: T.aiTaskLabelTags }).addEventListener('click', () => { this.answered = true; this.close(); this.resolve('tags'); });
    buttons.createEl('button', { text: T.aiTaskLabelBoth }).addEventListener('click', () => { this.answered = true; this.close(); this.resolve('both'); });
    buttons.createEl('button', { text: T.aiEntryPickCancel }).addEventListener('click', () => { this.answered = true; this.close(); this.resolve(null); });
  }
  onClose() { this.contentEl.empty(); if (!this.answered) this.resolve(null); }
}

/** Prompt shown when pushing a brand-new note: optionally polish / tag via AI first. */
class AiNewNotePromptModal extends Modal {
  private resolve: (choice: { polish: boolean; tags: boolean } | null) => void;
  private polish = false;
  private tags = false;
  private answered = false;
  constructor(app: App, resolve: (choice: { polish: boolean; tags: boolean } | null) => void) { super(app); this.resolve = resolve; }
  onOpen() {
    const { contentEl } = this;
    contentEl.createEl('h2', { text: T.aiNewNoteTitle });
    contentEl.createEl('p', { text: T.aiNewNoteDesc, cls: 'setting-item-description' });
    const mk = (label: string, get: () => boolean, set: (v: boolean) => void) => {
      const row = contentEl.createDiv({ cls: 'memos-sync-ai-newnote-row' });
      row.setCssStyles({ display: 'flex', alignItems: 'center', gap: '8px', padding: '4px 0' });
      const cb = row.createEl('input', { type: 'checkbox' });
      cb.checked = get();
      cb.addEventListener('change', () => set(cb.checked));
      row.createSpan({ text: label });
    };
    mk(T.aiTaskLabelPolish, () => this.polish, (v) => { this.polish = v; });
    mk(T.aiTaskLabelTags, () => this.tags, (v) => { this.tags = v; });
    const buttons = contentEl.createDiv({ cls: 'modal-button-container' });
    buttons.createEl('button', { text: T.aiNewNoteSkip }).addEventListener('click', () => { this.answered = true; this.close(); this.resolve(null); });
    buttons.createEl('button', { text: T.aiNewNoteConfirm, cls: 'mod-cta' }).addEventListener('click', () => {
      this.answered = true; this.close(); this.resolve({ polish: this.polish, tags: this.tags });
    });
  }
  onClose() { this.contentEl.empty(); if (!this.answered) this.resolve(null); }
}

const VIEW_TYPE_AI_LOG = 'memos-sync-ai-log';

/** One memo entry offered in the panel's tag-generation list. */
export interface AiTagEntryInput {
  /** Index of the entry inside the parsed sync block. */
  index: number;
  /** %%memos-id:...%% of the entry (may be empty for a brand-new entry). */
  memoId: string;
  /** "YYYY-MM-DD HH:MM" creation display for the review-list title. */
  created: string;
  /** Short one-line preview of the entry body. */
  preview: string;
  /** Tags the AI produced for this entry (all ticked by default). */
  tags: string[];
}

/** What the review modal hands back when the user presses a confirm button. */
export interface AiTagReviewResult {
  action: 'local' | 'push';
  entries: { index: number; memoId: string; tags: string[] }[];
}

/** A memo entry in the current note's sync block, as listed in the panel. */
export interface AiTagEntryDraft {
  index: number;
  memoId: string;
  timeStr: string;
  /** "YYYY-MM-DD HH:MM" derived from the note date + the entry's HH:MM. */
  created: string;
  preview: string;
  /** What gets sent to the AI: the entry body minus the "- **HH:MM**" prefix. */
  contentBody: string;
}

/**
 * Tag review modal shown after ALL tag generations finished.
 * - A hard modal: ESC / click on the blank backdrop does NOT close it
 *   (close() refuses until a button explicitly allows it).
 * - Default: every AI tag is ticked. Each entry has its own tag list titled
 *   with the memo id + creation time (multiple entries => multiple lists).
 * - Per tag: checkbox (include/exclude) + editable text + delete.
 * - Per entry: an input to add extra tags.
 * - Two confirm buttons: 确认（写入本地） / 确认并推送.
 */
class AiTagReviewModal extends Modal {
  private entries: AiTagEntryInput[];
  private resolve: (r: AiTagReviewResult | null) => void;
  private settled = false;
  private allowClose = false;
  /** Per-entry working state (built in onOpen). */
  private state: { tags: { text: string; on: boolean }[]; addInput: HTMLInputElement | null }[] = [];

  constructor(app: App, entries: AiTagEntryInput[], resolve: (r: AiTagReviewResult | null) => void) {
    super(app);
    this.entries = entries;
    this.resolve = resolve;
  }

  /** Block the modal's built-in close paths (backdrop click / ESC) until a button allows it. */
  close(): void {
    if (!this.allowClose) return;
    super.close();
  }

  private finish(result: AiTagReviewResult | null): void {
    if (this.settled) return;
    this.settled = true;
    this.allowClose = true;
    this.close();
    this.resolve(result);
  }

  private collect(entryIdx: number): string[] {
    const st = this.state[entryIdx];
    const out: string[] = [];
    const seen = new Set<string>();
    for (const t of st.tags) {
      if (!t.on) continue;
      const v = normalizeTag(t.text);
      if (!v) continue;
      const k = v.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k); out.push(v);
    }
    return out;
  }

  onOpen(): void {
    const { contentEl, modalEl } = this;
    if (modalEl) modalEl.addClass('memos-sync-tag-review-modal');
    contentEl.empty();
    contentEl.createEl('h2', { text: T.aiTagReviewTitle });
    contentEl.createEl('p', { text: T.aiTagReviewDesc, cls: 'setting-item-description' });

    const entries = this.entries;
    this.state = entries.map(() => ({ tags: [], addInput: null }));

    entries.forEach((entry, ei) => {
      const card = contentEl.createDiv({ cls: 'memos-sync-tag-review-entry' });
      card.setCssStyles({
        border: '1px solid var(--background-modifier-border)', borderRadius: '8px',
        padding: '8px 12px', marginBottom: '12px',
      });

      // ---- title: memo id + created time ----
      const title = card.createDiv({ cls: 'memos-sync-tag-review-entry-title' });
      title.setCssStyles({ fontWeight: '600', marginBottom: '4px' });
      const meta = T.aiTagReviewEntryMeta(entry.memoId || '—', entry.created || entry.preview);
      title.setText(meta);
      if (entry.preview) {
        const pv = card.createDiv({ cls: 'setting-item-description', text: entry.preview });
        pv.setCssStyles({ fontSize: '0.85em', marginBottom: '6px' });
      }

      // ---- tag chips: checkbox + editable text + delete ----
      const list = card.createDiv({ cls: 'memos-sync-tag-review-tags' });
      if (entry.tags.length === 0) {
        list.createDiv({ cls: 'memos-sync-tag-review-empty setting-item-description', text: T.aiTagReviewNoTags });
      }
      const redraw = () => {
        list.empty();
        this.state[ei].tags.forEach((tg, ti) => {
          const row = list.createDiv({ cls: 'memos-sync-tag-review-chip' });
          row.setCssStyles({ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px' });
          const cb = row.createEl('input', { type: 'checkbox' });
          cb.checked = tg.on;
          cb.addEventListener('change', () => { tg.on = cb.checked; });
          const inp = row.createEl('input', { type: 'text' });
          inp.value = tg.text;
          inp.setCssStyles({ flex: '1' });
          inp.addEventListener('change', () => { tg.text = inp.value; });
          const del = row.createEl('button', { text: T.aiTagChipRemove });
          del.addEventListener('click', () => { this.state[ei].tags.splice(ti, 1); redraw(); });
        });
      };
      this.state[ei].tags = (entry.tags || []).map((t) => ({ text: t, on: true }));
      redraw();

      // ---- add-tag input (Enter or 添加 button) ----
      const addRow = card.createDiv({ cls: 'memos-sync-tag-review-add' });
      addRow.setCssStyles({ display: 'flex', gap: '6px', marginTop: '6px' });
      const addInp = addRow.createEl('input', { type: 'text', attr: { placeholder: T.aiTagReviewAddPlaceholder } });
      addInp.setCssStyles({ flex: '1' });
      const doAdd = () => {
        const parsed = parseTagOutput(addInp.value || '');
        if (parsed.length === 0) return;
        const cur = this.state[ei].tags;
        const seen = new Set(cur.map((t) => normalizeTag(t.text).toLowerCase()));
        for (const t of parsed) {
          const k = t.toLowerCase();
          if (seen.has(k)) continue;
          seen.add(k);
          cur.push({ text: t, on: true });
        }
        addInp.value = '';
        redraw();
      };
      addInp.addEventListener('keydown', (ev: KeyboardEvent) => {
        if (ev.key === 'Enter') { ev.preventDefault(); doAdd(); }
      });
      addRow.createEl('button', { text: T.aiTagReviewAddBtn }).addEventListener('click', doAdd);
      this.state[ei].addInput = addInp;
    });

    // ---- buttons ----
    const buttons = contentEl.createDiv({ cls: 'modal-button-container' });
    buttons.createEl('button', { text: T.aiTagReviewCancel }).addEventListener('click', () => this.finish(null));
    buttons.createEl('button', { text: T.aiTagReviewConfirmLocal }).addEventListener('click', () => this.submit('local'));
    buttons.createEl('button', { text: T.aiTagReviewConfirmPush, cls: 'mod-cta' }).addEventListener('click', () => this.submit('push'));
  }

  private submit(action: 'local' | 'push'): void {
    const out = this.entries.map((e, ei) => ({ index: e.index, memoId: e.memoId, tags: this.collect(ei) }));
    const anyTag = out.some((o) => o.tags.length > 0);
    if (!anyTag) { new Notice(T.aiTagReviewEmpty); return; }
    this.finish({ action, entries: out });
  }

  onClose(): void {
    this.contentEl.empty();
    if (!this.settled) { this.settled = true; this.resolve(null); }
  }
}

/** One entry offered in the polish (整理正文) review. */
export interface AiPolishEntryInput {
  index: number;
  memoId: string;
  created: string;
  preview: string;
  /** The AI's polished text for this entry. */
  text: string;
}

export interface AiPolishReviewResult {
  action: 'local' | 'push';
  entries: { index: number; memoId: string; text: string }[];
}

/**
 * Review modal for the batch "整理正文" (polish) flow — shown after ALL polish
 * calls finished. Same hard-modal rules as AiTagReviewModal (cannot be closed
 * by backdrop/ESC): per entry a checkbox (default on) + an editable textarea.
 */
class AiPolishReviewModal extends Modal {
  private entries: AiPolishEntryInput[];
  private resolve: (r: AiPolishReviewResult | null) => void;
  private settled = false;
  private allowClose = false;
  private state: { on: boolean; text: string }[] = [];

  constructor(app: App, entries: AiPolishEntryInput[], resolve: (r: AiPolishReviewResult | null) => void) {
    super(app);
    this.entries = entries;
    this.resolve = resolve;
  }

  close(): void { if (!this.allowClose) return; super.close(); }

  private finish(result: AiPolishReviewResult | null): void {
    if (this.settled) return;
    this.settled = true;
    this.allowClose = true;
    this.close();
    this.resolve(result);
  }

  onOpen(): void {
    const { contentEl, modalEl } = this;
    if (modalEl) modalEl.addClass('memos-sync-polish-review-modal');
    contentEl.empty();
    contentEl.createEl('h2', { text: T.aiPolishReviewTitle });
    contentEl.createEl('p', { text: T.aiPolishReviewDesc, cls: 'setting-item-description' });

    this.state = this.entries.map((e) => ({ on: true, text: e.text || '' }));

    this.entries.forEach((entry, ei) => {
      const card = contentEl.createDiv({ cls: 'memos-sync-polish-review-entry' });
      card.setCssStyles({
        border: '1px solid var(--background-modifier-border)', borderRadius: '8px',
        padding: '8px 12px', marginBottom: '12px',
      });
      const title = card.createDiv({ cls: 'memos-sync-polish-review-entry-title' });
      title.setCssStyles({ fontWeight: '600', marginBottom: '4px' });
      title.setText(T.aiTagReviewEntryMeta(entry.memoId || '—', entry.created || entry.preview));
      const cbRow = card.createDiv();
      cbRow.setCssStyles({ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px' });
      const cb = cbRow.createEl('input', { type: 'checkbox' });
      cb.checked = this.state[ei].on;
      cb.addEventListener('change', () => { this.state[ei].on = cb.checked; });
      cbRow.createSpan({ text: T.aiPolishReviewCheck });
      const ta = card.createEl('textarea');
      ta.value = this.state[ei].text;
      ta.rows = 5;
      ta.setCssStyles({ width: '100%' });
      ta.addEventListener('input', () => { this.state[ei].text = ta.value; });
    });

    const buttons = contentEl.createDiv({ cls: 'modal-button-container' });
    buttons.createEl('button', { text: T.aiTagReviewCancel }).addEventListener('click', () => this.finish(null));
    buttons.createEl('button', { text: T.aiTagReviewConfirmLocal }).addEventListener('click', () => this.submit('local'));
    buttons.createEl('button', { text: T.aiTagReviewConfirmPush, cls: 'mod-cta' }).addEventListener('click', () => this.submit('push'));
  }

  private submit(action: 'local' | 'push'): void {
    const out = this.entries
      .map((e, ei) => ({ index: e.index, memoId: e.memoId, text: this.state[ei].text, on: this.state[ei].on }))
      .filter((x) => x.on && x.text.trim().length > 0)
      .map((x) => ({ index: x.index, memoId: x.memoId, text: x.text }));
    if (out.length === 0) { new Notice(T.aiNoChange); return; }
    this.finish({ action, entries: out });
  }

  onClose(): void {
    this.contentEl.empty();
    if (!this.settled) { this.settled = true; this.resolve(null); }
  }
}

/**
 * Side panel "Memos AI": shows the session-only log of AI calls (full prompt,
 * raw response, duration, model). Read-only display — never writes to notes.
 * Each record has action buttons: retry / undo / push / (cancel while running).
 * Also hosts the "AI: generate tags (current note)" entry picker: the memo
 * entries of the active note's sync block, multi-selectable.
 */
class AiLogItemView extends ItemView {
  private plugin: MemosSyncPlugin;
  private onRunsChanged = () => this.render();
  /** Selected entry indexes for the tag/polish generator (kept across re-renders). */
  private tagSel = new Set<number>();
  private tagSelFile = '';
  private tagBusy = false;
  private tagProgress = '';
  /** Which prompt the prompt-manager shows: 'tags' (生成标签) or 'polish' (整理正文). */
  private promptKind: 'tags' | 'polish' = 'tags';
  /** Panel-only prompt overrides (不覆盖配置项) — lost when the panel is reopened. */
  private promptDraft: { tags?: string; polish?: string } = {};
  /** Whether the prompt <details> is expanded (default: folded). */
  private promptOpen = false;
  constructor(leaf: WorkspaceLeaf, plugin: MemosSyncPlugin) {
    super(leaf);
    this.plugin = plugin;
  }
  getViewType() { return VIEW_TYPE_AI_LOG; }
  getDisplayText() { return T.aiPanelName; }
  getIcon() { return 'sparkles'; }
  async onOpen() {
    // 重新打开面板 = 面板内的临时提示词清空（"不覆盖仅在当前面板保留直到下次再次打开"）。
    this.promptDraft = {};
    this.promptKind = 'tags';
    this.promptOpen = false;
    this.plugin.addAiRunsListener(this.onRunsChanged);
    // Re-render when the active note changes so the tag entry list follows it.
    this.registerEvent(this.app.workspace.on('active-leaf-change', () => { this.render(); }));
    this.render();
  }
  async onClose() { this.plugin.removeAiRunsListener(this.onRunsChanged); }

  private render(): void {
    const root = this.contentEl;
    root.empty();
    root.addClass('memos-sync-ai-log');
    const header = root.createDiv({ cls: 'memos-sync-ai-log-header' });
    header.createEl('h3', { text: T.aiPanelName });
    header.createEl('p', { text: T.aiPanelDesc, cls: 'setting-item-description' });

    // ---- toolbar: 刷新 (re-read the note's memo list) / 清除调用记录 ----
    const toolbar = root.createDiv({ cls: 'memos-sync-ai-toolbar' });
    toolbar.setCssStyles({ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '8px' });
    toolbar.createEl('button', { text: T.aiPanelRefreshBtn }).addEventListener('click', () => { this.refreshMemos(); });
    toolbar.createEl('button', { text: T.aiPanelClearRunsBtn }).addEventListener('click', () => { this.clearRuns(); });

    // The tag/polish entry picker (async; fills its own host element).
    root.createDiv({ cls: 'memos-sync-ai-tag-host' });
    // 功能区：提示词管理 (prompt management)
    root.createDiv({ cls: 'memos-sync-ai-prompt-host' });

    if (this.plugin.aiRuns.length === 0) {
      root.createDiv({ cls: 'setting-item-description', text: T.aiPanelEmpty });
    } else {
      // Newest first.
      for (let i = this.plugin.aiRuns.length - 1; i >= 0; i--) {
        this.renderRecord(root, this.plugin.aiRuns[i]);
      }
    }
    void this.renderTagSection();
    this.renderPromptAdmin();
  }

  /** 刷新：re-read the active note's memo entries (re-render the entry list). */
  private refreshMemos(): void {
    this.render();
  }

  /** 清除调用记录: drop every session AI call record. */
  private clearRuns(): void {
    const n = this.plugin.aiRuns.length;
    this.plugin.clearAiRuns();
    new Notice(T.aiPanelClearRunsDone(n));
  }

  // -----------------------------------------------------------------------
  // 功能区 · 提示词管理（prompt management）
  //  - <details> folded by default；展开后显示该功能的 system 提示词文本
  //  - 可编辑：修改默认进「面板内临时提示词」(不覆盖，重开面板失效)
  //  - 「覆盖配置项提示词」把文本写进 settings.ai.*Prompt
  //  - 「回滚默认提示词」恢复内置默认
  // -----------------------------------------------------------------------

  /** The built-in default prompt for a task kind. */
  private promptDefault(kind: 'tags' | 'polish'): string {
    return defaultAiTaskPrompt(kind, LANG === 'zh' ? 'zh' : 'en');
  }
  /** The prompt from settings ('' when the user never overrode it). */
  private promptConfigured(kind: 'tags' | 'polish'): string {
    return (kind === 'tags' ? this.plugin.settings.ai.tagsPrompt : this.plugin.settings.ai.polishPrompt) || '';
  }
  /** The prompt the prompt-manager currently shows for `kind`. */
  private promptEffective(kind: 'tags' | 'polish'): string {
    const draft = this.promptDraft[kind];
    if (typeof draft === 'string') return draft;
    return this.promptConfigured(kind) || this.promptDefault(kind);
  }
  /** The system prompt override to send with the next batch call (undefined = settings default). */
  private promptOverrideFor(kind: 'tags' | 'polish'): string | undefined {
    const draft = this.promptDraft[kind];
    if (typeof draft === 'string' && draft.trim().length > 0) return draft;
    return undefined;
  }

  private renderPromptAdmin(): void {
    const host = this.contentEl.querySelector<HTMLElement>('.memos-sync-ai-prompt-host');
    if (!host) return;
    host.empty();
    const box = host.createDiv({ cls: 'memos-sync-ai-prompt-admin' });
    box.createEl('h4', { text: T.aiPromptAdminTitle });

    // kind tabs: 生成标签 提示词 / 整理正文 提示词
    const tabs = box.createDiv({ cls: 'memos-sync-ai-prompt-tabs' });
    tabs.setCssStyles({ display: 'flex', gap: '6px', marginBottom: '4px' });
    const mkTab = (kind: 'tags' | 'polish', label: string) => {
      const b = tabs.createEl('button', { text: label });
      if (this.promptKind === kind) b.addClass('mod-cta');
      b.addEventListener('click', () => { this.promptKind = kind; this.renderPromptAdmin(); });
    };
    mkTab('tags', T.aiPromptKindTags);
    mkTab('polish', T.aiPromptKindPolish);

    const kind = this.promptKind;
    const value = this.promptEffective(kind);

    box.createDiv({ cls: 'setting-item-description', text: T.aiPromptAdminDesc });

    // <details> — 默认折叠
    const details = box.createEl('details', { cls: 'memos-sync-ai-prompt-details' });
    if (this.promptOpen) details.setAttr('open', '');
    details.addEventListener('toggle', () => { this.promptOpen = details.open; });
    details.createEl('summary', { text: this.promptOpen ? T.aiPromptAdminToggleHide : T.aiPromptAdminToggleShow });

    const ta = details.createEl('textarea', { cls: 'memos-sync-ai-prompt-textarea' });
    ta.value = value;
    ta.rows = 8;
    ta.setCssStyles({ width: '100%', marginTop: '4px' });
    ta.addEventListener('input', () => {
      // Editing keeps the prompt in the panel-only draft (不覆盖配置项).
      this.promptDraft[kind] = ta.value;
    });

    const note = details.createDiv({ cls: 'setting-item-description' });
    const paintNote = () => {
      const draftNow = typeof this.promptDraft[kind] === 'string';
      const confNow = this.promptConfigured(kind).length > 0;
      note.setText(draftNow ? T.aiPromptAdminSessionNote : (confNow ? T.aiPromptAdminCustomNote : T.aiPromptAdminDefaultNote));
    };
    paintNote();
    ta.addEventListener('input', paintNote);

    const btns = details.createDiv({ cls: 'memos-sync-ai-prompt-btns' });
    btns.setCssStyles({ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '4px' });
    btns.createEl('button', { text: T.aiPromptAdminOverrideBtn, cls: 'mod-cta' }).addEventListener('click', () => {
      void (async () => {
        const text = ta.value;
        if (kind === 'tags') this.plugin.settings.ai.tagsPrompt = text;
        else this.plugin.settings.ai.polishPrompt = text;
        delete this.promptDraft[kind];
        await this.plugin.saveSettings();
        new Notice(T.aiPromptAdminOverrideDone);
        this.renderPromptAdmin();
      })();
    });
    btns.createEl('button', { text: T.aiPromptAdminResetBtn }).addEventListener('click', () => {
      void (async () => {
        if (kind === 'tags') this.plugin.settings.ai.tagsPrompt = '';
        else this.plugin.settings.ai.polishPrompt = '';
        delete this.promptDraft[kind];
        await this.plugin.saveSettings();
        new Notice(T.aiPromptAdminResetDone);
        this.renderPromptAdmin();
      })();
    });
  }

  /** Build the "AI: generate tags (current note)" block: a checkbox per memo entry. */
  private async renderTagSection(): Promise<void> {
    const host = this.contentEl.querySelector<HTMLElement>('.memos-sync-ai-tag-host');
    if (!host) return;
    host.empty();
    const box = host.createDiv({ cls: 'memos-sync-ai-tag-section' });
    box.createEl('h4', { text: T.aiTagSectionTitle });
    box.createDiv({ cls: 'setting-item-description', text: T.aiTagSectionHint });

    const file = this.plugin.aiTagNoteFile();
    if (!file) {
      box.createDiv({ cls: 'setting-item-description', text: T.aiTagSectionNone });
      return;
    }
    if (this.tagSelFile !== file.path) { this.tagSelFile = file.path; this.tagSel = new Set<number>(); }

    const entries = await this.plugin.aiTagEntriesFor(file);
    // A render may have replaced the host while we awaited -> abort this stale draw.
    if (this.contentEl.querySelector('.memos-sync-ai-tag-host') !== host) return;
    if (entries.length === 0) {
      box.createDiv({ cls: 'setting-item-description', text: T.aiTagSectionNone });
      return;
    }

    const ctrlRow = box.createDiv({ cls: 'memos-sync-ai-tag-controls' });
    ctrlRow.setCssStyles({ display: 'flex', gap: '6px', marginBottom: '6px', flexWrap: 'wrap' });
    ctrlRow.createEl('button', { text: T.aiTagSelectAll }).addEventListener('click', () => {
      this.tagSel = new Set(entries.map((e) => e.index)); this.render();
    });
    ctrlRow.createEl('button', { text: T.aiTagSelectNone }).addEventListener('click', () => {
      this.tagSel = new Set<number>(); this.render();
    });
    const genBtn = ctrlRow.createEl('button', { text: T.aiTagGenerateBtn(this.tagSel.size), cls: 'mod-cta' });
    genBtn.disabled = this.tagSel.size === 0 || this.tagBusy;
    genBtn.addEventListener('click', () => { this.promptKind = 'tags'; void this.startTagGeneration(file); });
    // 整理正文（批量）— same multi-select, concurrent, then a review modal.
    const polishBtn = ctrlRow.createEl('button', { text: T.aiPolishBtn(this.tagSel.size) });
    polishBtn.disabled = this.tagSel.size === 0 || this.tagBusy;
    polishBtn.addEventListener('click', () => { this.promptKind = 'polish'; void this.startPolishGeneration(file); });

    if (this.tagBusy) {
      box.createDiv({ cls: 'memos-sync-ai-tag-progress setting-item-description', text: this.tagProgress || T.aiTagGenerating(0, this.tagSel.size) });
    }

    const list = box.createDiv({ cls: 'memos-sync-ai-tag-list' });
    list.setCssStyles({ maxHeight: '30vh', overflowY: 'auto', marginTop: '6px' });
    for (const e of entries) {
      const row = list.createDiv({ cls: 'memos-sync-ai-tag-entry' });
      row.setCssStyles({ display: 'flex', alignItems: 'center', gap: '6px', padding: '4px 0', borderBottom: '1px solid var(--background-modifier-border)' });
      const cb = row.createEl('input', { type: 'checkbox' });
      cb.checked = this.tagSel.has(e.index);
      cb.addEventListener('change', () => {
        if (cb.checked) this.tagSel.add(e.index); else this.tagSel.delete(e.index);
        genBtn.setText(T.aiTagGenerateBtn(this.tagSel.size));
        genBtn.disabled = this.tagSel.size === 0 || this.tagBusy;
        polishBtn.setText(T.aiPolishBtn(this.tagSel.size));
        polishBtn.disabled = this.tagSel.size === 0 || this.tagBusy;
      });
      const label = row.createSpan({ cls: 'memos-sync-ai-tag-entry-label' });
      label.setText(`${e.timeStr || '—'} · ${e.preview}`);
      label.setCssStyles({ flex: '1', overflow: 'hidden', textOverflow: 'ellipsis' });
      if (e.memoId) {
        const idEl = row.createSpan({ cls: 'memos-sync-ai-tag-entry-id' });
        idEl.setText(e.memoId);
        idEl.setCssStyles({ fontSize: '0.78em', color: 'var(--text-muted)' });
      }
    }
  }

  /** Run the concurrent tag generation for the selected entries. */
  private async startTagGeneration(file: TFile): Promise<void> {
    if (this.tagBusy) return;
    if (this.tagSel.size === 0) { new Notice(T.aiTagNeedSelect); return; }
    this.tagBusy = true;
    this.tagProgress = T.aiTagGenerating(0, this.tagSel.size);
    this.render();
    try {
      await this.plugin.generateTagsForEntries(file, Array.from(this.tagSel), (d, t) => {
        this.tagProgress = T.aiTagGenerating(d, t);
        const el = this.contentEl.querySelector<HTMLElement>('.memos-sync-ai-tag-progress');
        if (el) el.setText(this.tagProgress);
      }, this.promptOverrideFor('tags'));
    } finally {
      this.tagBusy = false; this.tagProgress = '';
      this.render();
    }
  }

  /** Run the concurrent "整理正文" (polish) batch for the selected entries. */
  private async startPolishGeneration(file: TFile): Promise<void> {
    if (this.tagBusy) return;
    if (this.tagSel.size === 0) { new Notice(T.aiTagNeedSelect); return; }
    this.tagBusy = true;
    this.tagProgress = T.aiPolishGenerating(0, this.tagSel.size);
    this.render();
    try {
      await this.plugin.generatePolishForEntries(file, Array.from(this.tagSel), (d, t) => {
        this.tagProgress = T.aiPolishGenerating(d, t);
        const el = this.contentEl.querySelector<HTMLElement>('.memos-sync-ai-tag-progress');
        if (el) el.setText(this.tagProgress);
      }, this.promptOverrideFor('polish'));
    } finally {
      this.tagBusy = false; this.tagProgress = '';
      this.render();
    }
  }

  private renderRecord(root: HTMLElement, rec: AiRunRecord): void {
    const card = root.createDiv({ cls: 'memos-sync-ai-log-card' });
    card.setCssStyles({
      border: '1px solid var(--background-modifier-border)', borderRadius: '8px',
      padding: '10px 12px', marginBottom: '10px', background: 'var(--background-primary)',
    });

    // ---- header row: status badge + kind/time ... model/duration ----
    const head = card.createDiv();
    head.setCssStyles({ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' });
    const badge = head.createSpan();
    badge.setCssStyles({
      padding: '2px 8px', borderRadius: '999px', fontSize: '0.78em', fontWeight: '600',
      background: rec.status === 'done' ? 'rgba(76,175,80,0.15)' : rec.status === 'running' ? 'rgba(33,150,243,0.15)'
        : rec.status === 'cancelled' ? 'rgba(150,150,150,0.15)' : 'rgba(244,67,54,0.15)',
      color: rec.status === 'done' ? '#3a9d42' : rec.status === 'running' ? '#1e88e5'
        : rec.status === 'cancelled' ? '#888' : '#d32f2f',
    });
    badge.setText(this.statusBadge(rec));
    const title = head.createSpan();
    title.setText(`${this.kindLabel(rec.kind)} · ${rec.entryTime || '—'}`);
    title.setCssStyles({ fontWeight: '600', flex: '1' });
    const meta = head.createSpan();
    meta.setText(this.plugin.aiRunSummaryText(rec));
    meta.setCssStyles({ fontSize: '0.8em', color: 'var(--text-muted)' });

    if (rec.error) {
      card.createDiv({ cls: 'setting-item-description', text: rec.error }).setCssStyles({ color: 'var(--text-error)' });
    }

    // ---- AI RESPONSE: prominent block (not collapsed) ----
    const respWrap = card.createDiv();
    respWrap.setCssStyles({ marginTop: '6px' });
    respWrap.createDiv({ text: T.aiPanelResponseLabel, cls: 'setting-item-description' })
      .setCssStyles({ fontSize: '0.78em', marginBottom: '2px' });
    const respBox = respWrap.createDiv();
    respBox.setCssStyles({
      background: 'var(--background-secondary)', borderLeft: '3px solid var(--interactive-accent)',
      borderRadius: '4px', padding: '6px 8px', whiteSpace: 'pre-wrap', wordBreak: 'break-word',
      fontFamily: 'var(--font-monospace)', fontSize: '0.92em',
      color: rec.response ? 'var(--text-normal)' : 'var(--text-faint)',
    });
    respBox.setText(rec.response || (rec.status === 'running' ? T.aiPanelRunning : T.aiPanelNoResponse));

    // ---- collapsible prompt (system + user) ----
    const details = card.createEl('details');
    details.setCssStyles({ marginTop: '6px' });
    details.createEl('summary', { text: T.aiPanelShowDetails });
    details.createDiv({ cls: 'setting-item-description', text: T.aiPanelPromptLabel }).setCssStyles({ marginTop: '6px' });
    const preSys = details.createEl('pre');
    preSys.setText(rec.systemPrompt || '');
    preSys.setCssStyles({ whiteSpace: 'pre-wrap', maxHeight: '220px', overflow: 'auto', fontSize: '0.85em' });
    details.createDiv({ cls: 'setting-item-description', text: T.aiPanelUserLabel });
    const preUser = details.createEl('pre');
    preUser.setText(rec.userPrompt || '');
    preUser.setCssStyles({ whiteSpace: 'pre-wrap', maxHeight: '220px', overflow: 'auto', fontSize: '0.85em' });

    // ---- action buttons ----
    const btns = card.createDiv({ cls: 'memos-sync-ai-log-actions' });
    btns.setCssStyles({ display: 'flex', gap: '6px', marginTop: '8px', flexWrap: 'wrap' });
    if (rec.status === 'running') {
      btns.createEl('button', { text: T.aiPanelCancel }).addEventListener('click', () => { this.plugin.cancelAiRun(); });
    }
    if (rec.status === 'done') {
      if (rec.written) btns.createEl('button', { text: T.aiPanelUndo }).addEventListener('click', () => { void this.plugin.undoAiRun(rec); });
      btns.createEl('button', { text: T.aiPanelRetry }).addEventListener('click', () => { void this.plugin.retryAiRun(rec); });
      if (rec.written) btns.createEl('button', { text: T.aiPanelPush, cls: 'mod-cta' }).addEventListener('click', () => { void this.plugin.pushAfterAiRun(rec); });
    }
    if (rec.status === 'failed' || rec.status === 'cancelled') {
      btns.createEl('button', { text: T.aiPanelRetry }).addEventListener('click', () => { void this.plugin.retryAiRun(rec); });
    }
  }

  private statusBadge(rec: AiRunRecord): string {
    if (rec.status === 'running') return T.aiStatusRunning;
    if (rec.status === 'done') return rec.written ? T.aiStatusDoneWritten : T.aiStatusDone;
    if (rec.status === 'cancelled') return T.aiStatusCancelled;
    return T.aiStatusFailed;
  }

  private kindLabel(kind: AiRunRecord['kind']): string {
    if (kind === 'tags') return T.aiTaskLabelTags;
    if (kind === 'both') return T.aiTaskLabelBoth;
    return T.aiTaskLabelPolish;
  }
}

// ---------------------------------------------------------------------------

export default class MemosSyncPlugin extends Plugin {
  settings: MemosSyncSettings;
  /**
   * The currently-active account whose fields the sync/push/pull code reads via
   * `this.active`. Set at the start of each operation inside withAccount() and
   * restored afterwards. A single serial queue guarantees only one operation
   * runs at a time, so this field never gets clobbered by a concurrent task.
   */
  active: MemosAccount;
  private intervalId: number | null = null;
  /** B+C sync baseline: memoId -> { hash, remoteUpdated }. Loaded/persisted per account. */
  private baselineByMemo = new Map<string, { hash: string; remoteUpdated: number }>();
  /** Per-account runtime sync state (cursor, last sync day, ignored/known ids). Sidecar-backed. */
  private cursor = 0;
  private lastSyncDay = '';
  private ignoredIds = new Set<string>();
  private knownIds = new Set<string>();
  /** Serialises AI tasks: only ONE ai request may run at a time. */
  private aiBusy = false;
  /** Session-only AI run log (shown in the "Memos AI" side panel, never written to notes). */
  readonly aiRuns: AiRunRecord[] = [];
  /** Set when the user clicks Cancel on the running AI task (the result is then discarded). */
  private aiCancel = false;
  /** Status-bar element (⏳/✔/🔒). */
  private aiStatusBar: HTMLElement | null = null;
  /** Latest AI-record change listener (the side panel subscribes). */
  private aiRunsListeners: Array<() => void> = [];
  /** Session cache: local file version -> uploaded Memos attachment name. */
  private attachmentUploadCache = new Map<string, string>();
  /** Last upload error detail (for diagnostics). */
  private lastUploadError = "";

  /** Last write (create/update memo) error detail — used to detect a stale
   *  attachment uid that no longer exists on the server. */
  private lastWriteError = "";

  /** True when a server write failed because a referenced attachment uid does
   *  not exist on the server (stale attachment-map entry). */
  private isAttachmentNotFoundError(text: string): boolean {
    return /attachment not found/i.test(text || "");
  }

  /** Drop one uid from the persisted attachment maps so it is re-uploaded next time. */
  private invalidateAttachmentUid(uid: string): void {
    if (!uid) return;
    for (const [k, v] of Array.from(this.attachmentByPath)) { if (v === uid) this.attachmentByPath.delete(k); }
    for (const [k, v] of Array.from(this.attachmentByNameSize)) { if (v === uid) this.attachmentByNameSize.delete(k); }
  }
  /**
   * Attachment map (Plan A): maps a local attachment to its Memos attachment
   * name ("attachments/<uid>"). NOT stored in note text, so it cannot be lost
   * by editing the note. Keys: vault-relative path AND name+size fallback.
   *
   * PER-ACCOUNT: different Memos servers have independent attachment uid
   * namespaces, so a global map would make account A think a file is already
   * uploaded to server B. These two maps hold the CURRENT account's data; they
   * are swapped in/out by withAccount() and persisted to attachment-map.<id>.json.
   */
  private attachmentByPath = new Map<string, string>();
  private attachmentByNameSize = new Map<string, string>();

  // ----- serial task queue (one operation at a time across all accounts) -----
  private isSyncing = false;
  private runningLabel = '';
  private runningAccountId: string | null = null;
  private pendingQueue: { acc: MemosAccount; label: string; task: () => Promise<void> }[] = [];

  async onload() {
    await this.loadSettings();

    this.addRibbonIcon('refresh-cw', T.ribbonSync, async () => {
      await this.syncMemos(true);
    });
    this.addCommand({
      id: 'sync-memos-now',
      name: T.cmdSyncNow,
      callback: async () => {
        await this.syncMemos(true, 'smart');
      }
    });
    this.addCommand({
      id: 'sync-incremental',
      name: T.cmdSyncIncremental,
      callback: async () => { await this.syncMemos(true, 'incremental'); }
    });
    this.addCommand({
      id: 'sync-force',
      name: T.cmdSyncForce,
      callback: async () => { await this.syncMemos(true, 'force'); }
    });
    this.addCommand({
      id: 'sync-cancel',
      name: T.cmdSyncCancel,
      callback: () => { this.cancelSync(); }
    });
    // Sync every enabled account, one after another through the queue.
    this.addCommand({
      id: 'sync-all-accounts',
      name: T.cmdSyncAll,
      callback: async () => {
        await this.syncAllAccounts();
      }
    });
    this.addCommand({
      id: 'diag-api',
      name: T.cmdDiag,
      callback: async () => { await this.runApiDiagnostics(); }
    });
    this.addCommand({
      id: 'ai-tidy-current',
      name: T.cmdAiTidy,
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== 'md') return false;
        if (!checking) void this.aiTidyActiveFile(file);
        return true;
      }
    });

    // --- Single file commands (forward = pull, reverse = push) ---
    this.addCommand({
      id: 'sync-current-file',
      name: T.cmdPullFile,
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== 'md') return false;
        if (!checking) void this.pullSingleFile(file);
        return true;
      }
    });
    this.addCommand({
      id: 'push-current-file',
      name: T.cmdPushFile,
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== 'md') return false;
        if (!checking) void this.pushSingleFile(file);
        return true;
      }
    });
    this.addCommand({
      id: 'push-selection',
      name: T.cmdPushSelection,
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== 'md') return false;
        if (!checking) void this.pushSelection(file);
        return true;
      }
    });
    this.registerEvent(
      this.app.workspace.on('file-menu', (menu, file) => {
        if (!(file instanceof TFile) || file.extension !== 'md') return;
        const activeFile = this.app.workspace.getActiveFile();
        const hasSelection = activeFile && activeFile.path === file.path && this.getSelectionFor(file).length > 0;
        menu.addItem((item) => item
          .setTitle(T.menuPull)
          .setIcon('refresh-cw')
          .onClick(() => this.pullSingleFile(file)));
        menu.addItem((item) => item
          .setTitle(T.menuPush)
          .setIcon('upload')
          .onClick(() => this.pushSingleFile(file)));
        if (hasSelection && activeFile && activeFile.path === file.path) {
          menu.addItem((item) => item
            .setTitle(T.menuPushSelection)
            .setIcon('text-select')
            .onClick(() => this.pushSelection(file)));
        }
      })
    );

    this.addSettingTab(new MemosSyncSettingTab(this.app, this));
    if (typeof this.registerView === 'function') {
      this.registerView(VIEW_TYPE_AI_LOG, (leaf) => new AiLogItemView(leaf, this));
    }
    this.addCommand({
      id: 'ai-open-panel',
      name: T.cmdAiPanel,
      callback: () => { void this.openAiLogPanel(); }
    });
    // Status-bar indicator (lightweight "⏳/✔/🔒" while AI runs).
    try { this.aiStatusBar = this.addStatusBarItem(); this.aiStatusBar.setText('AI'); } catch { /* ignore */ }

    if (this.settings.syncOnStartup) {
      const delayMs = Math.max(0, (this.settings.startupSyncDelaySec || 0) * 1000);
      window.setTimeout(() => { void this.startupSync(); }, delayMs);
    }
    this.setupAutoSyncInterval();
  }

  onunload() {
    if (this.intervalId !== null) window.clearInterval(this.intervalId);
    try { this.app.workspace.detachLeavesOfType(VIEW_TYPE_AI_LOG); } catch { /* ignore */ }
  }

  setupAutoSyncInterval() {
    if (this.intervalId !== null) {
      window.clearInterval(this.intervalId);
      this.intervalId = null;
    }
    if (this.settings.autoSyncInterval > 0) {
      this.intervalId = window.setInterval(() => {
        void this.syncAllAccounts();
      }, this.settings.autoSyncInterval * 60 * 1000);
      this.registerInterval(this.intervalId);
    }
  }
  /**
   * F9: automatic startup sync. Honours 'skip if synced today' per account so a
   * same-day restart doesn't re-pull everything; respects the startup delay set
   * by the caller. Runs eligible accounts sequentially through the queue.
   */
  private async startupSync(): Promise<void> {
    const now = Math.floor(Date.now() / 1000);
    const enabled = this.enabledAccounts();
    // Read each account's own last-sync day from its sidecar (this runs outside
    // withAccount, so the in-memory current-account state does not apply).
    const eligible: MemosAccount[] = [];
    for (const acc of enabled) {
      const state = { lastSyncDayByAccount: { [acc.id]: await this.readLastSyncDay(acc.id) } };
      if (shouldAutoSyncOnStartup(now, acc.id, state, this.settings.skipIfSyncedToday)) eligible.push(acc);
    }
    if (eligible.length === 0) return;
    for (const acc of eligible) {
      if (!(acc.primaryUrl.trim() || acc.fallbackUrl.trim()) || !this.getAccessToken()) continue;
      await this.enqueue(acc, 'sync', async () => { await this.doSyncMemos(acc, false, 'smart'); });
    }
  }

  async loadSettings() {
    const stored = (await this.loadData()) as Partial<MemosSyncSettings> & Record<string, unknown> | null;
    const raw: Record<string, unknown> = stored || {};

    // Pick global markers from the best available source: an explicit global
    // value, else the first account's legacy per-account markers, else defaults.
    const rawAccounts = Array.isArray(raw.accounts) ? (raw.accounts as Record<string, unknown>[]) : [];
    const firstAccMarkers = rawAccounts.find((a) => typeof a.startMarker === 'string' && a.startMarker.length > 0);
    const globalStart = (typeof raw.startMarker === 'string' && raw.startMarker.length > 0)
      ? raw.startMarker
      : (firstAccMarkers && typeof firstAccMarkers.startMarker === 'string' ? firstAccMarkers.startMarker : DEFAULT_START_MARKER);
    const globalEnd = (typeof raw.endMarker === 'string' && raw.endMarker.length > 0)
      ? raw.endMarker
      : (firstAccMarkers && typeof firstAccMarkers.endMarker === 'string' ? firstAccMarkers.endMarker : DEFAULT_END_MARKER);

    // ---- migrate legacy single-account config (schemaVersion 1 -> 2) ----
    if (raw.schemaVersion !== 2 || !Array.isArray(raw.accounts)) {
      const legacy = raw;
      const migrated: MemosSyncSettings = {
        ...DEFAULT_SETTINGS,
        schemaVersion: 2,
        accounts: [],
        startMarker: globalStart,
        endMarker: globalEnd,
        syncOnStartup: typeof legacy.syncOnStartup === 'boolean' ? legacy.syncOnStartup : DEFAULT_SETTINGS.syncOnStartup,
        autoSyncInterval: typeof legacy.autoSyncInterval === 'number' ? legacy.autoSyncInterval : DEFAULT_SETTINGS.autoSyncInterval,
        debugLog: typeof legacy.debugLog === 'boolean' ? legacy.debugLog : DEFAULT_SETTINGS.debugLog
      };
      // Only synthesise a "默认" account if there is actual legacy config to move.
      const hasLegacyConfig = typeof legacy.primaryUrl === 'string' && legacy.primaryUrl.length > 0
        || typeof legacy.accessToken === 'string' && legacy.accessToken.length > 0;
      if (hasLegacyConfig) {
        migrated.accounts.push(newAccount(T.defaultAccountName, {
          primaryUrl: (typeof legacy.primaryUrl === 'string' ? legacy.primaryUrl : '') || '',
          fallbackUrl: (typeof legacy.fallbackUrl === 'string' ? legacy.fallbackUrl : '') || '',
          accessToken: (typeof legacy.accessToken === 'string' ? legacy.accessToken : '') || '',
          targetFolder: (typeof legacy.targetFolder === 'string' ? legacy.targetFolder : '') || DEFAULT_ACCOUNT_FIELDS.targetFolder,
          attachmentsFolder: (typeof legacy.attachmentsFolder === 'string' ? legacy.attachmentsFolder : '') || DEFAULT_ACCOUNT_FIELDS.attachmentsFolder,
          syncDaysLimit: typeof legacy.syncDaysLimit === 'number' ? legacy.syncDaysLimit : DEFAULT_ACCOUNT_FIELDS.syncDaysLimit,
          downloadAttachments: typeof legacy.downloadAttachments === 'boolean' ? legacy.downloadAttachments : DEFAULT_ACCOUNT_FIELDS.downloadAttachments,
          pushAttachments: typeof legacy.pushAttachments === 'boolean' ? legacy.pushAttachments : DEFAULT_ACCOUNT_FIELDS.pushAttachments,
          dateFolderFormat: (typeof legacy.dateFolderFormat === 'string' ? legacy.dateFolderFormat : '') || ''
        }));
      }
      this.settings = migrated;
      await this.saveSettings();
    } else {
      this.settings = {
        ...DEFAULT_SETTINGS,
        schemaVersion: 2,
        accounts: rawAccounts.map((a) => this.normalizeAccount(a as Partial<MemosAccount>)),
        startMarker: globalStart,
        endMarker: globalEnd,
        syncOnStartup: typeof raw.syncOnStartup === 'boolean' ? raw.syncOnStartup : DEFAULT_SETTINGS.syncOnStartup,
        autoSyncInterval: typeof raw.autoSyncInterval === 'number' ? raw.autoSyncInterval : DEFAULT_SETTINGS.autoSyncInterval,
        debugLog: typeof raw.debugLog === 'boolean' ? raw.debugLog : DEFAULT_SETTINGS.debugLog,
        skipIfSyncedToday: typeof raw.skipIfSyncedToday === 'boolean' ? raw.skipIfSyncedToday : DEFAULT_SETTINGS.skipIfSyncedToday,
        startupSyncDelaySec: typeof raw.startupSyncDelaySec === 'number' ? raw.startupSyncDelaySec : DEFAULT_SETTINGS.startupSyncDelaySec,
        ai: this.normalizeAiSettings(raw.ai),
        cleanupBackupsDays: typeof raw.cleanupBackupsDays === 'number' ? raw.cleanupBackupsDays : DEFAULT_SETTINGS.cleanupBackupsDays
      };
    }
    // Ensure a projection exists so code touching this.active never sees undefined.
    this.active = this.settings.accounts[0] || newAccount(T.defaultAccountName);
  }
  /** Normalise the stored AI settings: fill defaults and coerce the prompt fields. */
  private normalizeAiSettings(rawAi: unknown): AiSettings {
    const merged = { ...DEFAULT_SETTINGS.ai, ...((rawAi && typeof rawAi === 'object') ? rawAi as Partial<AiSettings> : {}) };
    if (typeof merged.polishPrompt !== 'string') merged.polishPrompt = '';
    if (typeof merged.tagsPrompt !== 'string') merged.tagsPrompt = '';
    return merged;
  }

  /** Fill any missing fields on an account loaded from disk (forward-compat). */
  private normalizeAccount(a: Partial<MemosAccount>): MemosAccount {
    const base = newAccount(a.name || T.defaultAccountName);
    // Older v2 data may still carry per-account markers; they are dropped here
    // (markers are now global) and hoisted in loadSettings().
    const merged: MemosAccount = { ...base, ...a, id: a.id || base.id };
    delete (merged as unknown as Record<string, unknown>).startMarker;
    delete (merged as unknown as Record<string, unknown>).endMarker;
    // Accept 'auto' | 'modern' | 'v1'. Legacy data with no value becomes 'auto'
    // (safer: it probes instead of guessing a wrong surface).
    if (merged.apiFlavor !== 'auto' && merged.apiFlavor !== 'modern' && merged.apiFlavor !== 'v1') merged.apiFlavor = 'auto';
    // Sanitise the cached resolved surface (drop anything unexpected).
    if (merged.apiFlavorResolved !== 'modern' && merged.apiFlavorResolved !== 'v1') delete merged.apiFlavorResolved;
    return merged;
  }

  async saveSettings() {
    await this.saveData(this.settings);
    this.setupAutoSyncInterval();
  }

  /** All accounts that are enabled (participate in operations). */
  enabledAccounts(): MemosAccount[] {
    return this.settings.accounts.filter((a) => a.enabled);
  }

  getAccountById(id: string): MemosAccount | undefined {
    return this.settings.accounts.find((a) => a.id === id);
  }

  // ----- attachment map (Plan A): persisted outside the note text, per account -----
  private attachmentMapFile(accountId?: string): string {
    const dir = this.manifest.dir || `.obsidian/plugins/${this.manifest.id}`;
    const suffix = accountId ? `.${accountId}` : '';
    return `${dir}/attachment-map${suffix}.json`;
  }

  private async loadAttachmentMap(accountId?: string): Promise<void> {
    this.attachmentByPath = new Map<string, string>();
    this.attachmentByNameSize = new Map<string, string>();
    try {
      const path = this.attachmentMapFile(accountId);
      if (!(await this.app.vault.adapter.exists(path))) return;
      const raw = await this.app.vault.adapter.read(path);
      const obj = JSON.parse(raw) as { byPath?: Record<string,string>; byNameHash?: Record<string,string>; byNameSize?: Record<string,string> };
      this.attachmentByPath = new Map(Object.entries(obj.byPath || {}));
      // Only accept content-hash keys (`name:<64 hex>`). Legacy `name:<size>`
      // keys are UNRELIABLE (file size differs across systems and two distinct
      // files can share name+size), so they are dropped — the attachment will
      // simply be re-uploaded once and re-recorded under the hash key.
      const hashOnly: Record<string, string> = {};
      for (const [k, v] of Object.entries(obj.byNameHash || obj.byNameSize || {})) {
        if (/:[0-9a-f]{64}$/i.test(k)) hashOnly[k] = v;
      }
      this.attachmentByNameSize = new Map(Object.entries(hashOnly));
    } catch {
      // Ignore: a missing or unreadable map just starts empty.
    }
  }

  private async persistAttachmentMap(): Promise<void> {
    try {
      const path = this.attachmentMapFile(this.active ? this.active.id : undefined);
      const data = JSON.stringify({ byPath: Object.fromEntries(this.attachmentByPath), byNameHash: Object.fromEntries(this.attachmentByNameSize) }, null, 0);
      await this.app.vault.adapter.write(path, data);
    } catch {
      // Ignore: a failed persist only loses the reuse cache, not data.
    }
  }

  // ----- B+C sync baseline: persisted to its own sidecar file, per account -----
  /** Path of the per-account baseline sidecar (kept OUT of data.json). */
  private baselineFile(accountId?: string): string {
    const dir = this.manifest.dir || `.obsidian/plugins/${this.manifest.id}`;
    const suffix = accountId ? `.${accountId}` : '';
    return `${dir}/sync-baseline${suffix}.json`;
  }

  /**
   * Load the active account's runtime sidecar: the B+C baseline plus the
   * cursor / last-sync-day / ignored / known id sets. Kept OUT of data.json so
   * settings stay lean and each account's transient state is isolated.
   */
  private async loadBaseline(accountId?: string): Promise<void> {
    this.baselineByMemo = new Map();
    this.cursor = 0;
    this.lastSyncDay = '';
    this.ignoredIds = new Set();
    this.knownIds = new Set();
    try {
      const path = this.baselineFile(accountId);
      if (!(await this.app.vault.adapter.exists(path))) return;
      const raw = JSON.parse(await this.app.vault.adapter.read(path)) as {
        baseline?: Record<string, { hash?: string; remoteUpdated?: number }>;
        cursor?: number;
        lastSyncDay?: string;
        ignored?: string[];
        known?: string[];
      };
      for (const [id, v] of Object.entries(raw.baseline || {})) {
        if (v && typeof v.hash === 'string') this.baselineByMemo.set(id, { hash: v.hash, remoteUpdated: typeof v.remoteUpdated === 'number' ? v.remoteUpdated : 0 });
      }
      this.cursor = typeof raw.cursor === 'number' ? raw.cursor : 0;
      this.lastSyncDay = typeof raw.lastSyncDay === 'string' ? raw.lastSyncDay : '';
      this.ignoredIds = new Set(Array.isArray(raw.ignored) ? raw.ignored : []);
      this.knownIds = new Set(Array.isArray(raw.known) ? raw.known : []);
    } catch {
      // A missing/unreadable sidecar just starts empty.
    }
  }

  /** Persist the active account's runtime state (baseline + cursor + ids) to its sidecar. */
  private async persistBaseline(): Promise<void> {
    try {
      const path = this.baselineFile(this.active ? this.active.id : undefined);
      const baseline: Record<string, { hash: string; remoteUpdated: number }> = {};
      for (const [id, v] of this.baselineByMemo) baseline[id] = v;
      const payload = {
        baseline,
        cursor: this.cursor,
        lastSyncDay: this.lastSyncDay,
        ignored: Array.from(this.ignoredIds),
        known: Array.from(this.knownIds),
      };
      await this.app.vault.adapter.write(path, JSON.stringify(payload, null, 0));
    } catch {
      // A failed persist only means the next run re-establishes the state.
    }
  }

  /** Read just the last-sync day of a given account from its sidecar (0 file reads). */
  private async readLastSyncDay(accountId: string): Promise<string> {
    try {
      const path = this.baselineFile(accountId);
      if (!(await this.app.vault.adapter.exists(path))) return '';
      const raw = JSON.parse(await this.app.vault.adapter.read(path)) as { lastSyncDay?: string };
      return typeof raw.lastSyncDay === 'string' ? raw.lastSyncDay : '';
    } catch { return ''; }
  }

  /**
   * Every `%%memos-id:<id>%%` marker found in the notes of the active account's
   * target folder. Used to tell which baselined memos still have a local copy:
   * a baseline id that is NOT in this set means its local note (or entry) was
   * deleted, so the next sync must re-pull it despite the incremental cursor.
   */
  private async presentLocalMemoIds(acc: MemosAccount): Promise<Set<string>> {
    const out = new Set<string>();
    // Same fallback folder as buildNotePath (targetFolder || 'Memos').
    const folder = normalizePath((acc.targetFolder || 'Memos').trim() || 'Memos');
    const owned = (p: string) => p === folder || p.startsWith(folder + '/');
    const files = this.app.vault.getMarkdownFiles
      ? this.app.vault.getMarkdownFiles()
      : this.app.vault.getFiles();
    for (const f of files) {
      if (!owned(normalizePath(f.path))) continue;
      try {
        const text = await this.app.vault.cachedRead(f);
        for (const id of extractMemoIds(text)) out.add(id);
      } catch { /* unreadable file: treat as not present */ }
    }
    return out;
  }
  /** Total ignored (locally-deleted) memo ids across every account's sidecar. */
  async countIgnoredAll(): Promise<number> {
    let total = 0;
    for (const acc of this.settings.accounts) {
      try {
        const path = this.baselineFile(acc.id);
        if (!(await this.app.vault.adapter.exists(path))) continue;
        const raw = JSON.parse(await this.app.vault.adapter.read(path)) as { ignored?: string[] };
        if (Array.isArray(raw.ignored)) total += raw.ignored.length;
      } catch { /* ignore */ }
    }
    return total;
  }

  /** Clear the ignored (locally-deleted) set for every account sidecar. */
  async clearIgnoredAll(): Promise<void> {
    for (const acc of this.settings.accounts) {
      try {
        const path = this.baselineFile(acc.id);
        if (!(await this.app.vault.adapter.exists(path))) continue;
        const raw = JSON.parse(await this.app.vault.adapter.read(path)) as Record<string, unknown>;
        raw.ignored = [];
        await this.app.vault.adapter.write(path, JSON.stringify(raw, null, 0));
      } catch { /* ignore */ }
    }
  }

  // -----------------------------------------------------------------------
  // Account resolution + serial task queue.
  // -----------------------------------------------------------------------

  /**
   * Run `task` with the given account projected into `this.active` AND its
   * per-account attachment map loaded. Restores the previous projection after.
   * NOTE: only safe because operations are serialised (see enqueue()). If you
   * ever allow concurrent runs, switch to passing `acc` explicitly.
   */
  async withAccount<T>(acc: MemosAccount, task: () => Promise<T>): Promise<T> {
    const prevActive = this.active;
    const prevByPath = this.attachmentByPath;
    const prevByNameSize = this.attachmentByNameSize;
    const prevBaseline = this.baselineByMemo;
    const prevCursor = this.cursor, prevDay = this.lastSyncDay;
    const prevIgnored = this.ignoredIds, prevKnown = this.knownIds;
    this.active = acc;
    await this.loadAttachmentMap(acc.id);
    await this.loadBaseline(acc.id);
    // Persist the (possibly swapped) maps back under the account that owned them
    // before we switch away is handled by callers (persistAttachmentMap/persistBaseline).
    try {
      return await task();
    } finally {
      this.active = prevActive;
      this.attachmentByPath = prevByPath;
      this.attachmentByNameSize = prevByNameSize;
      this.baselineByMemo = prevBaseline;
      this.cursor = prevCursor; this.lastSyncDay = prevDay;
      this.ignoredIds = prevIgnored; this.knownIds = prevKnown;
    }
  }

  /**
   * Run `task` for `acc` on the single serial queue. If another operation is
   * already running, this task is queued (not rejected) and the user is told
   * where it is. Duplicate enqueues of the same account's label are ignored.
   */
  private enqueue(acc: MemosAccount, label: string, task: () => Promise<void>): Promise<void> {
    const key = `${acc.id}::${label}`;
    if (this.isSyncing && this.runningAccountId === acc.id && this.runningLabel === label) {
      new Notice(T.noticeAlreadyRunning(acc.name));
      return Promise.resolve();
    }
    if (this.pendingQueue.some((q) => `${q.acc.id}::${q.label}` === key)) {
      new Notice(T.noticeAlreadyQueued(acc.name));
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.pendingQueue.push({
        acc, label,
        task: async () => { try { await this.withAccount(acc, task); } finally { resolve(); } }
      });
      if (this.isSyncing) {
        new Notice(T.noticeQueued(acc.name, this.pendingQueue.length));
      }
      void this.drainQueue();
    });
  }

  private async drainQueue(): Promise<void> {
    if (this.isSyncing) return;
    this.isSyncing = true;
    try {
      while (this.pendingQueue.length > 0) {
        const job = this.pendingQueue.shift();
        if (!job) break;
        // Skip accounts that were disabled/deleted while queued.
        if (!job.acc.enabled || !this.getAccountById(job.acc.id)) continue;
        this.runningAccountId = job.acc.id;
        this.runningLabel = job.label;
        try {
          await job.task();
        } catch (e) {
          new Notice(T.noticeSyncFailed(e instanceof Error ? e.message : String(e)));
        }
      }
    } finally {
      this.isSyncing = false;
      this.runningAccountId = null;
      this.runningLabel = '';
    }
  }


  /**
   * Determine which enabled account a file belongs to, by longest targetFolder
   * prefix match. Returns null when the file is outside every account's folder.
   */
  accountForFile(file: TFile | null): MemosAccount | null {
    if (!file) return null;
    const p = normalizePath(file.path);
    let best: MemosAccount | null = null;
    let bestLen = -1;
    for (const acc of this.enabledAccounts()) {
      const folder = normalizePath((acc.targetFolder || '').trim());
      if (!folder) continue;
      if (p === folder || p.startsWith(folder + '/')) {
        if (folder.length > bestLen) { best = acc; bestLen = folder.length; }
      }
    }
    return best;
  }

  /** True when `file` lies inside `acc`'s targetFolder. */
  accountOwnsFile(acc: MemosAccount, file: TFile | null): boolean {
    if (!file) return false;
    const folder = normalizePath((acc.targetFolder || '').trim());
    if (!folder) return false;
    const p = normalizePath(file.path);
    return p === folder || p.startsWith(folder + '/');
  }

  /**
   * Resolve the account for a file operation, enforcing the three scenarios:
   *  - file outside every account folder -> let the user pick (multi-enabled)
   *  - file inside an account folder     -> use it silently
   *  - file inside account B but caller wants A -> refuse (handled by caller)
   * Returns the chosen account, or null if the user cancelled / nothing usable.
   */
  async resolveAccountInteractive(file: TFile | null, intentLabel: string): Promise<MemosAccount | null> {
    const byDir = this.accountForFile(file);
    if (byDir) return byDir;
    const enabled = this.enabledAccounts();
    if (enabled.length === 0) {
      new Notice(T.noticeNoEnabledAccount);
      return null;
    }
    if (enabled.length === 1) return enabled[0];
    // Multiple enabled accounts and the file is not inside any of them -> ask.
    return await new Promise<MemosAccount | null>((resolve) => {
      new AccountPickModal(this.app, intentLabel, enabled, resolve).open();
    });
  }

  /**
   * Content hash of a local file (sha256, hex), cached per file path for the
   * duration of a push so the same file is not re-read repeatedly. File SIZE is
   * NOT reliable across systems (the same bytes can report different sizes on
   * different platforms/encodings), so the reuse key must be based on content.
   */
  private hashCache = new Map<string, string>();
  private async hashFile(f: TFile): Promise<string> {
    const cached = this.hashCache.get(f.path);
    if (cached) return cached;
    try {
      const buf = await this.app.vault.readBinary(f);
      const digest = await crypto.subtle.digest('SHA-256', buf);
      const hex = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
      this.hashCache.set(f.path, hex);
      return hex;
    } catch {
      return '';
    }
  }

  /** Name+content-hash key so a renamed/moved attachment with identical bytes is
   *  still recognised, WITHOUT trusting file size (unreliable across systems). */
  private async contentKey(f: TFile): Promise<string> {
    const hash = await this.hashFile(f);
    return attachmentContentKey(f.name, hash);
  }

  /** Look up an existing Memos attachment name for a local file (by path, then name+content-hash). */
  private async lookupAttachmentUid(f: TFile): Promise<string | null> {
    // Exact path first (cheapest, most precise). The content-hash key survives
    // move/rename and is immune to cross-system size differences.
    const byPath = this.attachmentByPath.get(f.path);
    if (byPath) return byPath;
    const key = await this.contentKey(f);
    return (key && this.attachmentByNameSize.get(key)) || null;
  }

  /**
   * Reverse lookup: a local file path already recorded for this attachment uid.
   * Prefers a path the content already references by basename (the user's own
   * image) over a previously downloaded uid-suffixed copy.
   */
  private localPathForUid(attName: string, content = ''): string | null {
    const uid = attName.indexOf('/') >= 0 ? (attName.split('/').pop() as string) : attName;
    const candidates: { path: string; base: string }[] = [];
    for (const [path, name] of this.attachmentByPath) {
      const n = name.indexOf('/') >= 0 ? (name.split('/').pop() as string) : name;
      if (n !== uid) continue;
      if (!(this.app.vault.getAbstractFileByPath(path) instanceof TFile)) continue;
      candidates.push({ path, base: path.split('/').pop() || path });
    }
    return corePickReusePath(candidates, content);
  }

  /** True when the markdown content already embeds/links a file with this basename. */
  private contentLinksToBasename(content: string, base: string): boolean {
    return coreContentLinksToBasename(content, base);
  }

  /** Record the local file -> Memos attachment mapping (both keys) and persist. */
  private async recordAttachmentUid(f: TFile, attName: string, persist = true): Promise<void> {
    this.attachmentByPath.set(f.path, attName);
    const key = await this.contentKey(f);
    if (key) this.attachmentByNameSize.set(key, attName);
    if (persist) await this.persistAttachmentMap();
  }

  async ensureFolder(folderPath: string) {
    const normalized = normalizePath(folderPath);
    if (!normalized) return;
    if (this.app.vault.getAbstractFileByPath(normalized)) return;
    // Create nested folders one segment at a time so grandchildren work.
    const parts = normalized.split('/');
    let acc = '';
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part;
      if (!this.app.vault.getAbstractFileByPath(acc)) {
        await this.app.vault.createFolder(acc);
      }
    }
  }

  // ----- marker accessors -----
  get startTag(): string { return buildStartTag(this.settings.startMarker || DEFAULT_START_MARKER); }
  get endTag(): string { return buildEndTag(this.settings.endMarker || DEFAULT_END_MARKER); }

  /**
   * Resolve the real access token.
   * - Obsidian 1.11.4+ stores secrets in app.secretStorage (keychain). When the
   *   settings value is a keychain id, the real token comes from getSecret().
   * - Older installs stored the plaintext token directly in settings; if the
   *   keychain has no entry for the stored value we treat it as the raw token.
   */
  getAccessToken(): string {
    const stored = (this.active.accessToken || '').trim();
    if (!stored) return '';
    try {
      const secretStorage = (this.app as unknown as {
        secretStorage?: { getSecret(id: string): string | null };
      }).secretStorage;
      if (secretStorage && typeof secretStorage.getSecret === 'function') {
        const secret = secretStorage.getSecret(stored);
        if (secret != null && secret !== '') return secret;
      }
    } catch {
      // Keychain unavailable — fall through to legacy plaintext.
    }
    return stored;
  }

  // ----- path building -----
  /** Compute the note path (relative to vault) for a given Memo date. */
  buildNotePath(dt: Date): string {
    const yyyy = dt.getFullYear();
    const mm = String(dt.getMonth() + 1).padStart(2, '0');
    const dd = String(dt.getDate()).padStart(2, '0');
    const fileDateStr = `${yyyy}-${mm}-${dd}`;

    let folder = this.active.targetFolder || 'Memos';
    const tmpl = (this.active.dateFolderFormat || '').trim();
    if (tmpl) {
      const sub = formatDateTemplate(tmpl, dt).replace(/^\/+|\/+$/g, '');
      if (sub) folder = `${folder}/${sub}`;
    }
    return normalizePath(`${folder}/${fileDateStr}.md`);
  }

  /**
   * Derive a memo's original creation instant from the note + entry so pushing
   * preserves the time instead of the server stamping "now".
   *
   * The note file is named `YYYY-MM-DD.md` (date folder layout keeps that name),
   * and each synced entry begins with `- **HH:MM**`. Combining the note's date
   * with the entry's time reconstructs the intended local instant. Falls back to
   * the file's ctime when either part cannot be parsed.
   *
   * Returns epoch SECONDS.
   */
  private entryCreateSeconds(file: TFile, entryBody: string): number {
    const fallback = Math.floor(((file.stat && file.stat.ctime) ? file.stat.ctime : Date.now()) / 1000);
    return coreEntryCreateSeconds(file.basename || '', entryBody, fallback);
  }

  /** Render epoch seconds as an RFC 3339 UTC string (Memos proto-JSON Timestamp). */
  private toRfc3339(seconds: number): string {
    return coreToRfc3339(seconds);
  }

  /** The display "HH:MM" for an entry, taken from its own body when present. */
  private entryTimeHHMM(entryBody: string, fallbackSeconds: number): string {
    return coreEntryTimeHHMM(entryBody, fallbackSeconds);
  }

  // -----------------------------------------------------------------------
  // API version: 'auto' probes the server (GET /api/instance/profile) and caches
  // the concrete surface ('modern' -> /api, 'v1' -> /api/v1); pinned modes skip
  // the probe. Every call goes to the single resolved surface. A 404/410 on a
  // request means the surface was wrong, so we auto-correct to the other one,
  // remember it, and retry once (see withSurfaceRetry / noteSurfaceStatus).
  // -----------------------------------------------------------------------

  /** Endpoint prefix for a concrete surface. */
  private apiPrefix(flavor: ApiSurface): string {
    return apiPrefixFor(flavor);
  }

  /**
   * The concrete surface the active account should use right now.
   *  - pinned modern/v1 -> that surface.
   *  - auto -> the cached apiFlavorResolved if present, else probe (and cache).
   * Auto probing may hit the network; callers that must stay pure use
   * activePrefix(PURIFIED) — here we prefer the cache and fall back to 'modern'
   * for a synchronous guess (an initial wrong guess self-corrects on 404/410).
   */
  private currentSurface(): ApiSurface {
    const f = this.active.apiFlavor;
    if (f === 'modern' || f === 'v1') return f;
    return this.active.apiFlavorResolved === 'v1' ? 'v1' : 'modern';
  }

  /** The API prefix for the active account (synchronous best guess for 'auto'). */
  private activePrefix(): string {
    return this.apiPrefix(this.currentSurface());
  }

  /** True when a status means the endpoint is absent (wrong API version). */
  private isMissingEndpoint(status: number): boolean {
    return status === 410 || status === 404;
  }

  /** Throw a clear, actionable error when the chosen API version does not match. */
  private assertSurface(status: number): void {
    if (this.isMissingEndpoint(status)) {
      throw new Error(T.errWrongApiVersion + ' (HTTP ' + status + ')');
    }
  }

  /**
   * Probe the server's API surface via GET /api/instance/profile.
   * Memos 26.x answers 200 there; older 0.x (v0.31) lacks it (404/410) and uses
   * /api/v1. Returns the detected surface, or null when the server is
   * unreachable / behind an SPA fallback (ambiguous), so the caller keeps trying.
   */
  private async probeSurface(baseUrls: string[]): Promise<ApiSurface | null> {
    const headers = { Authorization: 'Bearer ' + this.getAccessToken() };
    for (const base of baseUrls) {
      try {
        const r = await this.apiRequest({ url: base + '/api/instance/profile', method: 'GET', headers });
        if (r.status >= 200 && r.status < 300) return 'modern';
        if (this.isMissingEndpoint(r.status)) return 'v1';
      } catch { /* network error on this base — try the next */ }
    }
    return null;
  }

  /**
   * Resolve (and cache) the concrete surface for the active account. For pinned
   * modes this is the pinned surface. For 'auto' it probes once and persists the
   * answer into apiFlavorResolved so later calls skip the probe. Returns the
   * surface to use right now (falls back to the previous cache / 'modern').
   */
  private async resolveSurface(baseUrls: string[]): Promise<ApiSurface> {
    const f = this.active.apiFlavor;
    if (f === 'modern' || f === 'v1') return f;
    const probed = await this.probeSurface(baseUrls);
    if (probed && probed !== this.active.apiFlavorResolved) {
      await this.rememberSurface(probed, false);
    }
    return probed || this.currentSurface();
  }

  /**
   * Persist a corrected/resolved surface onto the active account and save.
   * `corrected` = true when this came from an unexpected 404/410 self-heal, so
   * we can notify the user that the auto-correction happened.
   */
  private async rememberSurface(surface: ApiSurface, corrected: boolean): Promise<void> {
    const wasPinned = this.active.apiFlavor === 'modern' || this.active.apiFlavor === 'v1';
    if (this.active.apiFlavorResolved === surface && !(wasPinned && this.active.apiFlavor !== surface)) return;
    this.active.apiFlavorResolved = surface;
    // If the operator pinned a surface the server rejects, honour the
    // correction by switching the pinned choice too (otherwise every request
    // would hit the wrong surface again).
    if (wasPinned && this.active.apiFlavor !== surface) this.active.apiFlavor = surface;
    try { await this.saveSettings(); } catch { /* persistence is best-effort */ }
    if (corrected) {
      const label = surface === 'modern' ? 'New (/api)' : 'Legacy (/api/v1)';
      new Notice(T.noticeApiFlavorCorrected(this.active.name, label), 8000);
    }
  }

  /**
   * Run an HTTP request on the active account's surface, self-healing a wrong
   * surface: if the response is 404/410 AND the account is on 'auto' (or was
   * pinned but the server clearly disagrees), flip to the other surface,
   * remember it, and retry once. Returns the (possibly retried) response.
   */
  private async requestWithSurface(
    baseUrl: string,
    path: string,
    opts: { method?: string; headers?: Record<string, string>; body?: string }
  ): Promise<Awaited<ReturnType<typeof requestUrl>>> {
    const firstSurface = this.currentSurface();
    const first = await this.apiRequest({ ...opts, url: baseUrl + path });
    if (!this.isMissingEndpoint(first.status)) return first;
    const other: ApiSurface = firstSurface === 'modern' ? 'v1' : 'modern';
    const otherPath = path.replace(/^(\/api\/v1|\/api)(?=\/|$)/, this.apiPrefix(other));
    if (otherPath === path) return first; // no prefix to swap
    const retried = await this.apiRequest({ ...opts, url: baseUrl + otherPath });
    if (retried.status >= 200 && retried.status < 300) {
      await this.rememberSurface(other, true);
      return retried;
    }
    return retried;
  }

  /**
   * Wrap every Memos HTTP call so the full URL/method/status is logged to the
   * console (and a recent ring kept for diagnostics). Toggle with settings.debugLog.
   */
  private recentRequests: string[] = [];
  private async apiRequest(opts: { url: string; method?: string; headers?: Record<string, string>; body?: string }): Promise<Awaited<ReturnType<typeof requestUrl>>> {
    const method = opts.method || 'GET';
    const log = (line: string) => {
      this.recentRequests.push(line);
      if (this.recentRequests.length > 100) this.recentRequests.shift();
      if (this.settings.debugLog) console.debug(line);
    };
    let res: Awaited<ReturnType<typeof requestUrl>>;
    try {
      res = await requestUrl(opts);
    } catch (e) {
      log('[MemosSync] ' + method + ' ' + opts.url + ' -> THREW ' + (e instanceof Error ? e.message : String(e)));
      throw e;
    }
    const snippet = (res.text || '').slice(0, 200).replace(/\s+/g, ' ');
    log('[MemosSync] ' + method + ' ' + opts.url + ' -> ' + res.status + ' ' + snippet);
    return res;
  }

  private activeBaseUrls(): string[] {
    return [this.active.primaryUrl, this.active.fallbackUrl]
      .map((u) => (u || '').trim().replace(/\/+$/, ''))
      .filter((u) => u.length > 0);
  }

  /**
   * Test the active account's connection: resolve the surface (probe when auto),
   * then GET /memos?pageSize=1 on the resolved base URL. Returns a success flag
   * and a human-readable message naming the detected API version and base URL.
   */
  async testConnection(acc: MemosAccount = this.active): Promise<{ success: boolean; message: string }> {
    const prev = this.active;
    this.active = acc;
    try {
      const urls = this.activeBaseUrls();
      if (urls.length === 0) return { success: false, message: T.testConnMissingUrl };
      if (!this.getAccessToken()) return { success: false, message: T.testConnMissingToken };

      let surface: ApiSurface | null = null;
      if (acc.apiFlavor === 'auto') {
        surface = await this.probeSurface(urls);
        if (surface && surface !== acc.apiFlavorResolved) await this.rememberSurface(surface, false);
      }
      const useSurface = surface || (acc.apiFlavor === 'modern' || acc.apiFlavor === 'v1' ? acc.apiFlavor : this.currentSurface());
      const prefix = this.apiPrefix(useSurface);
      const headers = { Authorization: 'Bearer ' + this.getAccessToken() };

      let lastErr = '';
      for (const base of urls) {
        try {
          const r = await requestUrl({ url: base + prefix + '/memos?pageSize=1', method: 'GET', headers });
          if (r.status >= 200 && r.status < 300) {
            const label = useSurface === 'modern' ? T.apiFlavorModern : T.apiFlavorV1;
            return { success: true, message: T.testConnOk(base, label) };
          }
          if (r.status === 401 || r.status === 403) return { success: false, message: T.testConnAuth(r.status) };
          lastErr = 'HTTP ' + r.status;
        } catch (e) {
          const st = (e as { status?: number }).status;
          lastErr = st != null ? ('HTTP ' + st) : (e instanceof Error ? e.message : String(e));
        }
      }
      return { success: false, message: T.testConnFailed(lastErr || 'unreachable') };
    } finally {
      this.active = prev;
    }
  }

  /**
   * Diagnostic: probe both API surfaces for the active account and report the
   * real status/URL of each, so the right version can be chosen manually.
   */
  async runApiDiagnostics() {
    const acc = this.active;
    if (!acc) { new Notice(T.noticeNoEnabledAccount); return; }
    const urls = [acc.primaryUrl, acc.fallbackUrl].map((u) => u.trim().replace(/\/+$/, '')).filter(Boolean);
    if (urls.length === 0) { new Notice(T.noticeMissingConfigFor(acc.name)); return; }
    const headers = { Authorization: 'Bearer ' + this.getAccessToken() };
    const out: string[] = [];
    for (const base of urls) {
      for (const path of ['/api/instance/profile', '/api/v1/instance/profile', '/api/memos?pageSize=1', '/api/v1/memos?pageSize=1']) {
        const url = base + path;
        try {
          const r = await requestUrl({ url, method: 'GET', headers });
          out.push(path + ' -> ' + r.status);
        } catch (e) {
          const st = (e as { status?: number }).status;
          out.push(path + ' -> ' + (st != null ? st : 'ERR'));
        }
      }
    }
    const summary = out.join('\n');
    const flavorLabel = acc.apiFlavor + (acc.apiFlavor === 'auto' ? ' (resolved=' + (acc.apiFlavorResolved || '?') + ')' : '');
    console.debug('[MemosSync] diagnostics "' + acc.name + '" flavor=' + flavorLabel + '\n' + summary);
    new Notice(T.diagNotice(acc.name, flavorLabel, summary), 20000);
  }
  async fetchMemosFromServer(): Promise<{ memos: MemoItem[]; baseUrl: string }> {
    const urls = this.activeBaseUrls();
    if (urls.length === 0 || !this.getAccessToken()) {
      throw new Error('Please configure your Memos server URL and Access Token in settings.');
    }
    const headers = {
      Authorization: 'Bearer ' + this.getAccessToken(),
      'Content-Type': 'application/json'
    };
    // Resolve the surface up-front under 'auto' (probe once, cached).
    await this.resolveSurface(urls);
    let lastError: unknown = null;
    for (const baseUrl of urls) {
      try {
        const apiPath = this.activePrefix() + '/memos';
        const memos = await this.fetchAllMemos(baseUrl, apiPath, headers);
        if (memos !== null) return { memos, baseUrl };
      } catch (err) {
        if (err instanceof MemosAuthError) throw err;
        lastError = err;
      }
    }
    throw lastError instanceof Error ? lastError : new Error('Failed to connect to Memos server.');
  }

  /**
   * Fetch every memo by following nextPageToken on the active surface, with
   * auto-correction when the surface is wrong. Throws a clear error if the
   * endpoint is missing on both surfaces. Returns null when the endpoint is not
   * a JSON memos API (e.g. an HTML page).
   */
  private async fetchAllMemos(baseUrl: string, apiPath: string, headers: Record<string, string>): Promise<MemoItem[] | null> {
    const all: MemoItem[] = [];
    let pageToken = '';
    for (let guard = 0; guard < 50; guard++) {
      const sep = apiPath.includes('?') ? '&' : '?';
      const path = apiPath + sep + 'pageSize=200' + (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : '');
      const response = await this.requestWithSurface(baseUrl, path, { method: 'GET', headers });
      if (response.status === 401 || response.status === 403) {
        throw new MemosAuthError(response.status);
      }
      if (guard === 0 && this.isMissingEndpoint(response.status)) {
        this.assertSurface(response.status);
      }
      const json = response.json as { memos?: MemoItem[]; nextPageToken?: string } | null;
      if (response.status < 200 || response.status >= 300 || !json || !Array.isArray(json.memos)) {
        return all.length > 0 ? all : null;
      }
      all.push(...json.memos);
      pageToken = typeof json.nextPageToken === 'string' ? json.nextPageToken : '';
      if (!pageToken) break;
    }
    return all;
  }

  /**
   * Localize a memo for the note. Downloads every attachment into the
   * attachments folder (original filename, reuse if present) and records the
   * local->remote map. Then:
   *  - images referenced in content (/file/attachments/<uid>) are rewritten to
   *    clean relative images ![alt](rel);
   *  - attachments present on the memo but NOT referenced in content become
   *    extra local file links returned in `extra` (rendered as 📎 [[name]]),
   *    which will NOT be pushed back into the memo content.
   */
  private async localizeAttachments(baseUrl: string, content: string, resources: MemoAttachment[], notePath: string): Promise<{ content: string; extra: string[] }> {
    const uidToPath = new Map<string, string>();
    for (const r of resources) {
      const name = r.name || "";
      const uid = name.includes("/") ? name.split("/").pop() as string : name;
      const filename = r.filename || "attachment.bin";
      // NEVER name the local file by the raw `filename` alone: two different
      // attachments frequently share a filename (e.g. Obsidian names every
      // pasted screenshot "image.png"), and `assets/image.png` would then be
      // downloaded once and REUSED for the second uid — collapsing two distinct
      // images into one. Disambiguate with a short uid suffix so distinct uids
      // always map to distinct local files.
      // Reuse a LOCAL file we previously uploaded for this same uid (reverse of
      // path->uid). Prevents pull from downloading a SECOND copy of an image the
      // vault already has (annex/file.png vs annex/file-<uid8>.png) — a duplicate
      // that otherwise surfaces as a hidden 📎 link.
      const reusedPath = this.localPathForUid(`attachments/${uid}`, content);
      const reusedTf = reusedPath ? this.app.vault.getAbstractFileByPath(reusedPath) : null;
      if (reusedTf instanceof TFile) {
        uidToPath.set(uid, reusedTf.path);
        continue;
      }
      const safeName = localAttachmentName(filename, uid);
      const targetPath = normalizePath(`${this.active.attachmentsFolder}/${safeName}`);
      if (!this.app.vault.getAbstractFileByPath(targetPath)) {
        await this.ensureFolder(this.active.attachmentsFolder);
        const headers = { Authorization: `Bearer ${this.getAccessToken()}` };
        const encoded = encodeURIComponent(filename);
        const candidates = [`${baseUrl}/file/attachments/${uid}/${encoded}`, `${baseUrl}/file/${name}/${encoded}`, `${baseUrl}/api/file/${name}/${encoded}`];
        for (const url of candidates) {
          try {
            const res = await this.apiRequest({ url, method: "GET", headers });
            if (res.status >= 200 && res.status < 300 && res.arrayBuffer) { await this.app.vault.createBinary(targetPath, res.arrayBuffer); break; }
          } catch { continue; }
        }
      }
      const tf = this.app.vault.getAbstractFileByPath(targetPath);
      if (tf instanceof TFile) {
        uidToPath.set(uid, targetPath);
        await this.recordAttachmentUid(tf, `attachments/${uid}`, false);
      }
    }
    if (uidToPath.size > 0) await this.persistAttachmentMap();
    // Which uids are referenced inside content?
    const referenced = new Set<string>();
    const refRe = /\/file\/attachments\/([^)\s]+)/g;
    let mm: RegExpExecArray | null;
    while ((mm = refRe.exec(content || "")) !== null) referenced.add(mm[1]);
    // Rewrite referenced images to clean relative links.
    const newContent = (content || "").replace(/!\[([^\]]*)\]\(\/file\/attachments\/([^)\s]+)\)/g, (full: string, alt: string, uid: string) => {
      const attPath = uidToPath.get(uid);
      if (!attPath) return full;
      const rel = this.relNoteLink(notePath, attPath).replace(/ /g, "%20");
      return `![${alt}](${rel})`;
    });
    // Linked-only attachments (on the memo, not in content) -> extra file links.
    const extra: string[] = [];
    for (const [uid, attPath] of uidToPath) {
      if (referenced.has(uid)) continue;
      const base = attPath.split("/").pop() || attPath;
      // Already embedded inline in the content by path (user's own copy) -> skip.
      if (this.contentLinksToBasename(content, base)) continue;
      extra.push(`- 📎 [[${base}]]`);
    }
    return { content: newContent, extra };
  }

  // ---------------------------------------------------------------------
  // Attachment PUSH support: move local attachments into the configured
  // attachments folder, upload them to Memos, and link them to the memo.
  // Local note keeps using ![[file]] (local preview); Memos shows the image
  // through the attachment association — no remote URL is written into the markdown.
  // ---------------------------------------------------------------------

  /** Collect local (non-remote) attachment references from a piece of markdown. */
  private findLocalAttachments(markdown: string): { raw: string; target: string; kind: 'wiki' | 'md' }[] {
    return coreFindLocalAttachments(markdown);
  }

  /**
   * Replace an image reference with makeReplacement(altText), dropping any
   * trailing %%memos-att%% marker.
   *
   * When `origTarget` is given we replace EXACTLY ONE occurrence whose path
   * equals that original reference (decoded, basename-insensitive for spaces).
   * This is what prevents two DIFFERENT images that happen to share a filename
   * (e.g. every pasted screenshot named "image.png") from collapsing onto the
   * same rewritten link — basename-only matching used to rewrite BOTH spots to
   * the first uid, making two distinct pictures render as one.
   *
   * Fallback (origTarget undefined) keeps the legacy basename-substring match
   * for callers that only know a basename.
   */
  private rebuildImage(content: string, basename: string, makeReplacement: (alt: string) => string, origTarget?: string): string {
    return coreRebuildImage(content, basename, makeReplacement, origTarget);
  }

  /**
   * Build a stable, note-relative link path from the note to an attachment so
   * EXACTLY the same string is produced by both push and pull. e.g.
   *   note 2026/12/x.md, att 04-我的记录/00-Diary/annex/a.png
   *   -> ../../annex/a.png
   */
  private relNoteLink(notePath: string, attPath: string): string {
    return coreRelNoteLink(notePath, attPath);
  }

  /** Extract the alt text from a markdown image ref like ![alt](path); falls back to the basename. */
  private imageAlt(raw: string): string {
    return coreImageAlt(raw);
  }

  /** Resolve a markdown attachment target to a TFile. Handles URL-encoded paths,
   * absolute vault paths, note-relative paths and bare filenames. */
  private resolveAttachmentFile(target: string, fromFile: TFile): TFile | null {
    let cleaned = target.replace(/^<|>$/g, '').trim();
    cleaned = cleaned.replace(/^"(.*)"$/, '$1');
    try { cleaned = decodeURIComponent(cleaned); } catch { /* keep as-is */ }
    cleaned = cleaned.replace(/^\.\//, '');

    const candidates: string[] = [];
    const noteDir = fromFile.parent ? fromFile.parent.path : '';
    if (noteDir) candidates.push(normalizePath(`${noteDir}/${cleaned}`));
    candidates.push(normalizePath(cleaned));
    for (const cand of candidates) {
      const af = this.app.vault.getAbstractFileByPath(cand);
      if (af instanceof TFile) return af;
    }
    const resolved = this.app.metadataCache.getFirstLinkpathDest(cleaned, fromFile.path);
    if (resolved instanceof TFile) return resolved;
    const lower = cleaned.toLowerCase();
    const byName = this.app.vault.getFiles().find((x) => x.name.toLowerCase() === lower || x.basename.toLowerCase() === lower);
    return byName || null;
  }

  private isUnderAttachmentsFolder(path: string): boolean {
    const folder = normalizePath(this.active.attachmentsFolder || '');
    if (!folder) return false;
    return path === folder || path.startsWith(`${folder}/`);
  }

  private uniqueAttachmentPath(file: TFile): string {
    const folder = normalizePath(this.active.attachmentsFolder || '');
    let name = file.name;
    let candidate = normalizePath(`${folder}/${name}`);
    if (!this.app.vault.getAbstractFileByPath(candidate)) return candidate;
    const stem = file.basename;
    const ext = file.extension ? `.${file.extension}` : '';
    let i = 1;
    do {
      name = `${stem} ${i}${ext}`;
      candidate = normalizePath(`${folder}/${name}`);
      i++;
    } while (this.app.vault.getAbstractFileByPath(candidate));
    return candidate;
  }

  /**
   * Move a local attachment into the configured attachments folder (if not
   * already there) and return the new basename. Uses fileManager.renameFile so
   * Obsidian updates ALL notes that reference the file (no broken links).
   */
  private async moveAttachmentToFolder(file: TFile): Promise<{ name: string } | null> {
    if (this.isUnderAttachmentsFolder(file.path)) return { name: file.name };
    await this.ensureFolder(this.active.attachmentsFolder);
    const targetPath = this.uniqueAttachmentPath(file);
    const targetName = targetPath.split("/").pop() || file.name;
    try {
      // fileManager.renameFile auto-updates internal links across the vault,
      // including the current note (which we will re-read afterwards).
      await this.app.fileManager.renameFile(file, targetPath);
      return { name: targetName };
    } catch {
      return null;
    }
  }

  /** Upload one file to Memos and return the created attachment name ("attachments/<id>"), or null. */
  private async uploadAttachment(baseUrl: string, file: TFile): Promise<string | null> {
    let bytes: ArrayBuffer;
    try {
      bytes = await this.app.vault.readBinary(file);
    } catch (e) {
      this.lastUploadError = 'readBinary failed: ' + String(e);
      return null;
    }
    const mime = this.guessMimeType(file.extension);
    const base64 = this.arrayBufferToBase64(bytes);
    const payload = JSON.stringify({ filename: file.name, type: mime, content: base64 });
    const headers = { Authorization: 'Bearer ' + this.getAccessToken(), 'Content-Type': 'application/json' };
    const path = this.activePrefix() + '/attachments';
    let last = '';
    let res;
    try {
      res = await this.requestWithSurface(baseUrl, path, { method: 'POST', headers, body: payload });
    } catch (e) {
      this.lastUploadError = path + ' threw: ' + String(e);
      return null;
    }
    if (res.status >= 200 && res.status < 300) {
      const json = res.json as { name?: string; attachment?: { name?: string } } | null;
      const name = (json && (json.name || (json.attachment && json.attachment.name))) || '';
      if (name) return String(name);
      last = path + ' ' + res.status + ' ok but no name';
    } else if (this.isMissingEndpoint(res.status)) {
      last = T.errWrongApiVersion + ' (HTTP ' + res.status + ')';
    } else {
      last = path + ' -> ' + res.status + ': ' + String(res.text).slice(0, 160);
    }
    this.lastUploadError = last;
    return null;
  }

  /** Delete an attachment (used to roll back orphans when linking fails). */
  private async deleteAttachment(baseUrl: string, attName: string): Promise<void> {
    if (!attName) return;
    const uid = attName.indexOf('/') >= 0 ? attName.split('/').pop() as string : attName;
    const path = this.activePrefix() + '/attachments/' + uid;
    try {
      await this.requestWithSurface(baseUrl, path, { method: 'DELETE', headers: { Authorization: 'Bearer ' + this.getAccessToken() } });
    } catch { /* best-effort */ }
  }

  /** Encode an ArrayBuffer to base64 (for proto3 JSON `bytes`). */
  private arrayBufferToBase64(buffer: ArrayBuffer): string {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)));
    }
    return btoa(binary);
  }

  private guessMimeType(ext: string): string {
    return coreGuessMimeType(ext);
  }
  /**
   * Prepare a memo entry for push. Two phases:
   *  1) move every local attachment into the attachments folder (via
   *     fileManager.renameFile so other notes update), and upload each.
   *  2) if anything moved, RE-READ the note so image paths are current, then
   *     annotate each image:
   *       note (local):  ![alt](annex/name.png) %%memos-att:attachments/<uid>%%
   *       memo (remote): ![alt](/file/attachments/<uid>)
   * `isBlock=true` when `content` is the sync-block body (so we can re-read it).
   */
  private async prepareAttachments(
    baseUrl: string, content: string, file: TFile, isBlock = true, forceReupload = false
  ): Promise<{ noteContent: string; memoContent: string; attachmentNames: string[]; newlyUploaded: string[] }> {
    this.lastUploadError = "";
    const newlyUploaded: string[] = [];
    const refs = this.findLocalAttachments(content);
    const stats = { found: refs.length, resolved: 0, moved: 0, uploaded: 0, reused: 0, failed: 0 };
    // Per-image resolution result keyed by the LOCAL basename to match after re-read.
    type Res = { newName: string; newPath: string; uid: string; origTarget?: string };
    const results: Res[] = [];
    let anyMoved = false;

    // ---- Phase 1: move + upload (concurrent per image) ----
    // Results are stored at their original ref index so Phase 2 can rewrite each
    // image occurrence in document order, one-to-one with its own uid.
    const slots: (Res | undefined)[] = new Array<Res | undefined>(refs.length).fill(undefined);
    const tasks = refs.map(async (ref, idx) => {
      const tf = this.resolveAttachmentFile(ref.target, file);
      if (!(tf instanceof TFile)) { stats.failed++; return; }
      stats.resolved++;

      // Move first so we look up by the final path.
      const wasOutside = !this.isUnderAttachmentsFolder(tf.path);
      const moved = await this.moveAttachmentToFolder(tf);
      if (!moved) { stats.failed++; return; }
      const cur = this.app.vault.getFiles().find((x) => x.name === moved.name) || tf;
      if (wasOutside) { stats.moved++; anyMoved = true; }

      // Plan A: resolve uid from the persisted map (path, then name+size).
      // When forceReupload is set (a previous write failed with a stale uid that
      // no longer exists on the server) we IGNORE the cached uid and re-upload.
      let uid: string | null = forceReupload ? null : await this.lookupAttachmentUid(cur);
      if (!uid) {
        const up = await this.uploadAttachment(baseUrl, cur);
        if (up) { uid = up; newlyUploaded.push(up); }
        if (!uid) { stats.failed++; return; }
        await this.recordAttachmentUid(cur, uid, false);
        stats.uploaded++;
      } else {
        stats.reused++;
      }
      slots[idx] = { newName: moved.name, newPath: cur.path, uid, origTarget: ref.target };
    });
    await Promise.all(tasks);
    for (const s of slots) { if (s) results.push(s); }

    // ---- Phase 2: build note + memo content ----
    // If files moved, Obsidian already rewrote the current note on disk, so
    // re-reading the block yields the corrected paths. This is ONLY valid when
    // `content` is the ENTIRE sync block (pushSingleBlock). For an individual
    // entry (the multi-entry push loop calls with isBlock=false) re-reading the
    // whole block would splice every other entry into this one — the cause of
    // duplicated / interleaved entries. As a belt-and-braces guard we also
    // require the re-read block to actually contain one of the moved file
    // names; otherwise we keep the passed-in content untouched.
    let base = content;
    if (anyMoved && isBlock && results.length > 0) {
      const full = await this.app.vault.read(file);
      const sIdx = full.indexOf(this.startTag);
      const eIdx = full.indexOf(this.endTag);
      if (sIdx >= 0 && eIdx > sIdx) {
        const whole = full.substring(sIdx + this.startTag.length, eIdx);
        if (results.some((r) => whole.indexOf(r.newName) >= 0)) base = whole;
      }
    }
    let noteContent = base;
    let memoContent = base;
    const attachmentNames: string[] = [];
    // `results` is in document order (one per source ref). Each call rewrites the
    // first still-unrewritten occurrence of that exact target, so repeated
    // identical references are consumed one at a time and never collapse.
    for (const res of results) {
      attachmentNames.push(res.uid);
      const uidTail = res.uid.indexOf("/") >= 0 ? res.uid.split("/").pop() as string : res.uid;
      const rel = this.relNoteLink(file.path, res.newPath).replace(/ /g, "%20");
      noteContent = this.rebuildImage(noteContent, res.newName, (alt) => `![${alt}](${rel})`, res.origTarget);
      memoContent = this.rebuildImage(memoContent, res.newName, (alt) => `![${alt}](/file/attachments/${uidTail})`, res.origTarget);
    }
    // ---- Link-only attachments: "📎 [[file]]" lines are shown in the note and
    // linked to the memo, but must NOT be sent inside the memo content. ----
    {
      const linkLineRe = /^[ \t]*-?[ \t]*📎[ \t]*\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\][ \t]*$/gm;
      const names: string[] = [];
      let lm: RegExpExecArray | null;
      while ((lm = linkLineRe.exec(noteContent)) !== null) names.push(lm[1].trim());
      for (const nm of names) {
        const tf = this.resolveAttachmentFile(nm, file);
        if (!(tf instanceof TFile)) continue;
        let uid = await this.lookupAttachmentUid(tf);
        if (!uid) {
          const up = await this.uploadAttachment(baseUrl, tf);
          if (up) { uid = up; newlyUploaded.push(up); await this.recordAttachmentUid(tf, up, false); }
        }
        if (uid) attachmentNames.push(uid);
      }
      // Strip the 📎 link lines from the memo content (keep them in the note).
      // Only tidy up the gaps left behind when link lines were actually removed —
      // never collapse blank lines the user wrote inside the memo body.
      if (names.length > 0) {
        memoContent = memoContent.replace(linkLineRe, "").replace(/\n{3,}/g, "\n\n").replace(/[ \t]+$/gm, "");
      }
    }
    if (stats.found > 0) {
      if (stats.failed > 0) {
        new Notice(T.attachmentDiagNotice(stats.found, stats.uploaded, stats.reused, stats.failed, this.lastUploadError || ''), 10000);
      }
    }
    return { noteContent, memoContent, attachmentNames, newlyUploaded };
  }


  /** Extract a stable memo id from a raw memo object. */
  private memoId(m: MemoItem): string {
    const tail = memoIdFromName(m.name);
    if (tail) return tail;
    // Fallback: hash of content + createTime.
    const raw = (m.content || '') + '|' + String(m.createTime || m.displayTime || '');
    let h = 0;
    for (let i = 0; i < raw.length; i++) h = (h * 31 + raw.charCodeAt(i)) | 0;
    return `h${(h >>> 0).toString(36)}`;
  }

  private idComment(id: string): string {
    return coreIdComment(id);
  }

  /** The memo's last-update instant (epoch seconds); 0 when the server omits it. */
  private memoUpdatedEpoch(m: MemoItem): number {
    const raw = m.updateTime || m.createTime || m.displayTime;
    if (raw === undefined || raw === null) return 0;
    const dt = typeof raw === 'string' ? new Date(raw) : new Date(Number(raw) * 1000);
    return isNaN(dt.getTime()) ? 0 : Math.floor(dt.getTime() / 1000);
  }

  /** Hidden comment recording the attachment names linked to this entry. */
  private attComment(names: string[]): string {
    return coreAttComment(names);
  }

  /** True when the text begins with a Markdown code fence (3+ backticks or tildes). */
  private startsWithCodeFence(text: string): boolean {
    return coreStartsWithCodeFence(text);
  }

  /**
   * Render one synced entry. Normally "- **HH:MM** content" on one line, but if
   * the content starts with a code fence the body must begin on its own line,
   * otherwise the fence would not render as a code block.
   */
  private renderEntry(timeStr: string, content: string, id: string | null, att?: string[]): string {
    return coreRenderEntry(timeStr, content, id, att);
  }

  /**
   * Build the wrapped sync block (start tag ... end tag) from a list of memos
   * for one date. Each entry carries a hidden %%memos-id:...%% for reverse sync.
   */
  private buildMemoBlock(items: { content: string; timeStr: string; attLinks: string[]; id: string }[]): string {
    return coreBuildMemoBlock(items, this.startTag, this.endTag);
  }

  /** F3: current run's cancel token (null when idle). Set by doSyncMemos. */
  private currentCancelToken: CancelToken | null = null;

  /** F3: cancel the running sync, if any. */
  cancelSync(): void {
    if (this.currentCancelToken) { this.currentCancelToken.cancel(); new Notice(T.noticeSyncCancelling); }
  }

  /** F3: a reusable progress Notice with a running i/n counter. */
  private makeProgressNotice(accountName: string): { update: (done: number, total: number) => void; hide: () => void } {
    const notice = new Notice(T.noticeSyncingFor(accountName), 0);
    let last = 0;
    return {
      update: (done: number, total: number) => {
        const now = Date.now();
        if (now - last < 120 && done !== total) return;
        last = now;
        try { notice.setMessage(T.noticeProgressFor(accountName, done, total)); } catch { /* ignore */ }
      },
      hide: () => { try { notice.hide(); } catch { /* ignore */ } },
    };
  }

  // ---- AI run-log side panel + status bar (session-only, view-model only) ----
  addAiRunsListener(cb: () => void): void { this.aiRunsListeners.push(cb); }
  removeAiRunsListener(cb: () => void): void { this.aiRunsListeners = this.aiRunsListeners.filter((x) => x !== cb); }
  private emitAiRuns(): void { for (const cb of this.aiRunsListeners.slice()) { try { cb(); } catch { /* ignore */ } } }
  /** 清除调用记录: drop every session AI call record and refresh the panel. */
  clearAiRuns(): void {
    this.aiRuns.length = 0;
    this.emitAiRuns();
  }

  /** Short summary string for one AI record (delegates to core aiRunSummary). */
  aiRunSummaryText(rec: AiRunRecord): string { return aiRunSummary(rec); }

  /** Update the status-bar element text (creating it lazily). */
  private setAiStatus(text: string): void {
    try {
      if (!this.aiStatusBar) this.aiStatusBar = this.addStatusBarItem();
      this.aiStatusBar.setText(text);
    } catch { /* ignore */ }
  }

  /** Open (or reveal) the "Memos AI" side panel. */
  async openAiLogPanel(): Promise<void> {
    const { workspace } = this.app;
    let leaf: WorkspaceLeaf | null = workspace.getLeavesOfType(VIEW_TYPE_AI_LOG)[0] || null;
    if (!leaf) {
      leaf = workspace.getRightLeaf(false);
      if (leaf) await leaf.setViewState({ type: VIEW_TYPE_AI_LOG, active: true });
    }
    if (leaf) { (workspace as unknown as { revealLeaf?: (l: WorkspaceLeaf) => void }).revealLeaf?.(leaf); }
  }

  /** Cancel the running AI task (its response will be discarded). */
  cancelAiRun(): void {
    if (!this.aiBusy && !this.aiTagBatchBusy) return;
    this.aiCancel = true;
    this.setAiStatus(T.aiStatusCancelling);
  }

  /** Undo a written AI record: restore the previous note text (session snapshot). */
  async undoAiRun(rec: AiRunRecord): Promise<void> {
    const undo = rec.undo;
    if (!undo) { new Notice(T.aiUndoUnavailable); return; }
    const af = this.app.vault.getAbstractFileByPath(rec.filePath);
    if (!(af instanceof TFile)) { new Notice(T.aiUndoUnavailable); return; }
    try {
      await this.app.vault.modify(af, undo.prevText);
      rec.written = false;
      rec.status = 'done';
      this.emitAiRuns();
      new Notice(T.aiUndoDone);
    } catch (e) { new Notice(T.aiTidyFailed(e instanceof Error ? e.message : String(e))); }
  }

  /** Re-run the same AI task for the record's file + entry (re-reads the note). */
  async retryAiRun(rec: AiRunRecord): Promise<void> {
    const af = this.app.vault.getAbstractFileByPath(rec.filePath);
    if (!(af instanceof TFile)) { new Notice(T.aiRunFileMissing); return; }
    await this.aiTidyActiveFile(af, { kind: rec.kind, entryTimeHint: rec.entryTime });
  }

  /** After an AI write-back, push the file to Memos (reuses the normal push flow). */
  async pushAfterAiRun(rec: AiRunRecord): Promise<void> {
    const af = this.app.vault.getAbstractFileByPath(rec.filePath);
    if (!(af instanceof TFile)) { new Notice(T.aiRunFileMissing); return; }
    await this.pushSingleFile(af);
  }

  /**
   * Run ONE manual AI task (polish / tags / both) with: single-task lock,
   * status-bar progress, a session log record (full prompt + response, shown in
   * the "Memos AI" panel) and cooperative cancel (result discarded).
   *
   * Returns { text, record }: text is null when busy/failed/cancelled.
   */
  private async runAiTaskRecord(
    kind: AiTaskKind,
    content: string,
    meta: { filePath: string; entryTime: string },
  ): Promise<{ text: string | null; record: AiRunRecord }> {
    const record = this.newAiRecord(kind, content, meta);
    if (this.aiBusy) { new Notice(T.noticeAiBusy); return { text: null, record: this.dropRecord(record) }; }
    if (!this.settings.ai.enabled) { new Notice(T.noticeAiDisabled); return { text: null, record: this.dropRecord(record) }; }
    const base = this.aiBaseUrl();
    if (!base || !this.settings.ai.modelName) { new Notice(T.aiInvalidConfig); return { text: null, record: this.dropRecord(record) }; }
    if (!content.trim()) return { text: null, record: this.dropRecord(record) };

    this.aiBusy = true;
    this.aiCancel = false;
    this.setAiStatus(T.aiStatusRunning);
    // No blocking modal: open/reveal the Memos AI panel — the running record
    // (⏳ 运行中 + 取消) shows the live progress there.
    void this.openAiLogPanel();
    try {
      const out = await this.callAiChat(kind, content, record, base);
      return { text: out, record };
    } finally {
      this.aiBusy = false;
      this.aiCancel = false;
    }
  }

  /** Create and register a new (running) AI run record in the session log. */
  private newAiRecord(kind: AiTaskKind, content: string, meta: { filePath: string; entryTime: string }): AiRunRecord {
    const record: AiRunRecord = {
      id: nextAiRecordId(),
      startedAt: Date.now(),
      endedAt: 0,
      status: 'running',
      kind,
      filePath: meta.filePath,
      entryTime: meta.entryTime,
      model: this.settings.ai.modelName || '',
      systemPrompt: '',
      userPrompt: content,
      response: '',
      error: '',
      written: false,
    };
    this.aiRuns.push(record);
    this.emitAiRuns();
    return record;
  }

  /**
   * Perform ONE chat-completion call for `record` (no lock, no busy flag —
   * the caller owns concurrency). Returns the response text, or null on
   * failure/cancel. Shared by the single-task path (runAiTaskRecord) and the
   * concurrent multi-entry tag batch (generateTagsForEntries).
   */
  private async callAiChat(kind: AiTaskKind, content: string, record: AiRunRecord, base: string, systemOverride?: string): Promise<string | null> {
    const fail = (msg: string): null => {
      record.status = 'failed'; record.error = msg; record.endedAt = Date.now();
      this.emitAiRuns(); this.setAiStatus(T.aiStatusFailed);
      new Notice(T.aiTestFailedHTTP(msg));
      return null;
    };
    try {
      const ai = this.settings.ai;
      const lang: 'zh' | 'en' = LANG === 'zh' ? 'zh' : 'en';
      // Per-task system prompt: user override (polishPrompt / tagsPrompt) else built-in.
      // `systemOverride` = the panel's session-only prompt (不覆盖配置项) — wins when given.
      let system = (systemOverride && systemOverride.trim().length > 0)
        ? systemOverride
        : resolveAiTaskPrompt(kind, { polish: ai.polishPrompt || '', tags: ai.tagsPrompt || '' }, lang);
      let user = content;
      // Keep the {{content}} placeholder support (put the body straight into the prompt).
      if (/\{\{content\}\}/.test(system)) {
        system = system.replace(/\{\{content\}\}/g, content);
        user = lang === 'zh' ? '请整理上面提供的笔记内容。' : 'Tidy up the note above.';
      }
      record.systemPrompt = system;
      record.userPrompt = user;
      const res = await requestUrl({
        url: base + '/chat/completions',
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ai.apiKey },
        body: JSON.stringify({ model: ai.modelName, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
        throw: false,
      });
      if (this.aiCancel) { record.status = 'cancelled'; record.endedAt = Date.now(); this.emitAiRuns(); this.setAiStatus(T.aiStatusCancelled); return null; }
      if (res.status < 200 || res.status >= 300) return fail(String(res.status));
      const data = res.json as { choices?: Array<{ message?: { content?: string } }> } | null;
      const out = data?.choices?.[0]?.message?.content?.trim() || '';
      record.response = out;
      if (!out) return fail('empty response');
      record.status = 'done'; record.endedAt = Date.now();
      this.emitAiRuns(); this.setAiStatus(T.aiStatusDone);
      return out;
    } catch (e) {
      return fail(e instanceof Error ? e.message : String(e));
    }
  }


  /** Remove a record that never actually ran (busy/disabled/missing config). */
  private dropRecord(record: AiRunRecord): AiRunRecord {
    const i = this.aiRuns.indexOf(record);
    if (i >= 0) this.aiRuns.splice(i, 1);
    this.emitAiRuns();
    return record;
  }

  /** Thin wrapper used by the new-note prompt: run + return just the text. */
  private async runAiTask(kind: AiTaskKind, content: string): Promise<string | null> {
    const r = await this.runAiTaskRecord(kind, content, { filePath: '', entryTime: '' });
    return r.text;
  }

  private kindLabel(kind: AiTaskKind): string {
    if (kind === 'tags') return T.aiTaskLabelTags;
    if (kind === 'both') return T.aiTaskLabelBoth;
    return T.aiTaskLabelPolish;
  }

  /**
   * Manual AI command: pick one memo entry in the active note, choose a task
   * (polish / tags / both), run AI synchronously, then write the result back
   * into that entry. With opts (retry from the panel) skip the pickers.
   */
  private async aiTidyActiveFile(
    file: TFile,
    opts?: { kind?: AiTaskKind; entryTimeHint?: string },
  ): Promise<void> {
    try {
      const text = await this.app.vault.read(file);
      const startTag = this.startTag; const endTag = this.endTag;
      if (!text.includes(startTag) || !text.includes(endTag)) { new Notice(T.noticeNoEntries); return; }
      const s = text.indexOf(startTag) + startTag.length;
      const e = text.indexOf(endTag);
      const block = e > s ? text.substring(s, e) : '';
      const entries = parseSyncEntries(block);
      if (entries.length === 0) { new Notice(T.noticeNoEntries); return; }
      // Pick which memo entry (AI works on ONE memo at a time).
      let idx = 0;
      if (opts?.entryTimeHint) {
        const found = entries.findIndex((en) => (en.body.match(/^- \*\*(\d{2}:\d{2})\*\*/) || [])[1] === opts.entryTimeHint);
        if (found >= 0) idx = found;
      } else if (entries.length > 1) {
        const previews = entries.map((en, i) => ({ index: i, preview: this.aiEntryPreview(en.body) }));
        const picked = await new Promise<number | null>((resolve) => { new AiEntryPickModal(this.app, previews, resolve).open(); });
        if (picked === null) return;
        idx = picked;
      }
      const entry = entries[idx];
      const kind: AiTaskKind = opts?.kind
        ? opts.kind
        : await new Promise<AiTaskKind | null>((resolve) => { new AiTaskPickModal(this.app, resolve).open(); }) as AiTaskKind;
      if (!kind) return;
      // "Generate tags" now goes through the new per-entry tag pipeline: the
      // AI only receives the entry's sync-block content, the result is reviewed
      // in the tag modal (all tags ticked, editable), then written/overwritten.
      if (kind === 'tags') { await this.generateTagsForEntries(file, [idx]); return; }
      // Visible CONTENT without the "- **HH:MM** " prefix — that prefix is not
      // part of the memo body and must not be sent to AI nor duplicated on write.
      const contentBody = stripEntryTimePrefix(entryVisibleBody(entry.body));
      const timeMatch = entry.body.match(/^- \*\*(\d{2}:\d{2})\*\*/);
      const timeStr = timeMatch ? timeMatch[1] : '';
      const { text: result, record } = await this.runAiTaskRecord(kind, contentBody, { filePath: file.path, entryTime: timeStr });
      if (result == null) return;
      const newVisible = result;
      // Rebuild via core renderEntry so content starting with a code fence stays on
      // its OWN line (prefix alone), matching the pull format. id passed null so we
      // do NOT duplicate the %%memos-id%% line that already follows in the block.
      const newBody = timeStr ? coreRenderEntry(timeStr, newVisible, null) : newVisible;
      const newBlock = replaceSyncEntryBody(block, idx, newBody);
      if (newBlock === block) { new Notice(T.aiNoChange); return; }
      const newText = text.substring(0, text.indexOf(startTag) + startTag.length) + newBlock + text.substring(text.indexOf(endTag));
      await this.app.vault.modify(file, newText);
      record.written = true;
      record.undo = { prevText: text, newText };
      this.emitAiRuns();
      this.setAiStatus(T.aiStatusDoneWritten);
      new Notice(T.aiTidyDone);
    } catch (err) {
      new Notice(T.aiTidyFailed(err instanceof Error ? err.message : String(err)));
    }
  }

  /** A one-line preview of an entry body for the entry picker (first ~60 chars). */
  private aiEntryPreview(body: string): string {
    const v = entryVisibleBody(body).replace(/\s+/g, ' ').trim();
    return v.length > 60 ? v.slice(0, 60) + '…' : v;
  }

  // ---------------------------------------------------------------------
  // AI tag generation (per memo entry):
  //   panel lists the memo entries INSIDE MEMOS-SYNC-START/END (multi-select)
  //   -> concurrent AI calls (max 3, mapWithConcurrency)
  //   -> after ALL finished: tag-review modal (all AI tags ticked, editable)
  //   -> confirm: overwrite the tag position of the memoId's entry;
  //      "confirm and push" also pushes each memo separately to Memos.
  // ---------------------------------------------------------------------

  /** The markdown note whose memo entries the panel's tag list shows. */
  aiTagNoteFile(): TFile | null {
    try {
      const af = this.app.workspace.getActiveFile();
      if (af instanceof TFile && af.extension === 'md') return af;
      const mv = this.app.workspace.getActiveViewOfType(MarkdownView);
      if (mv && mv.file) return mv.file;
    } catch { /* ignore */ }
    return null;
  }

  /** The text between the start/end markers (null when the note has no sync block). */
  private syncBlockOfText(text: string): { block: string; start: number; end: number } | null {
    const startTag = this.startTag; const endTag = this.endTag;
    const s0 = text.indexOf(startTag);
    const e0 = text.indexOf(endTag);
    if (s0 < 0 || e0 < 0 || e0 <= s0) return null;
    const start = s0 + startTag.length;
    return { block: text.substring(start, e0), start, end: e0 };
  }

  /** The memo entries of `file`'s sync block, as the panel's tag picker sees them. */
  async aiTagEntriesFor(file: TFile): Promise<AiTagEntryDraft[]> {
    const text = await this.app.vault.read(file);
    const range = this.syncBlockOfText(text);
    if (!range) return [];
    const entries = parseSyncEntries(range.block);
    return entries.map((entry, i) => {
      const timeMatch = entry.body.match(/^- \*\*(\d{2}:\d{2})\*\*/);
      const timeStr = timeMatch ? timeMatch[1] : '';
      const secs = this.entryCreateSeconds(file, entry.body);
      const d = new Date(secs * 1000);
      const pad = (n: number) => String(n).padStart(2, '0');
      const created = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
      return {
        index: i,
        memoId: entry.id || '',
        timeStr,
        created,
        preview: this.aiEntryPreview(entry.body),
        // What is sent to the AI is EXACTLY this entry's syncable content:
        // the sync-block entry body without the "- **HH:MM**" prefix.
        contentBody: stripEntryTimePrefix(entryVisibleBody(entry.body)),
      };
    });
  }

  /** True while a multi-entry tag batch is in flight (blocks a second batch). */
  private aiTagBatchBusy = false;

  /**
   * Generate tags for the selected memo entries of `file`. Runs the AI calls
   * with AI_TAG_CONCURRENCY (max 3) in flight, waits for ALL of them (even if
   * some fail), then opens the tag-review modal. `onProgress(done, total)`
   * fires as each call settles.
   */
  async generateTagsForEntries(
    file: TFile,
    indices: number[],
    onProgress?: (done: number, total: number) => void,
    promptOverride?: string,
  ): Promise<void> {
    if (this.aiTagBatchBusy || this.aiBusy) { new Notice(T.noticeAiBusy); return; }
    if (!this.settings.ai.enabled) { new Notice(T.noticeAiDisabled); return; }
    const base = this.aiBaseUrl();
    if (!base || !this.settings.ai.modelName) { new Notice(T.aiInvalidConfig); return; }
    const wanted = new Set(indices || []);
    const drafts = (await this.aiTagEntriesFor(file)).filter((d) => wanted.has(d.index) && d.contentBody.trim().length > 0);
    if (drafts.length === 0) { new Notice(T.noticeNoEntries); return; }

    this.aiTagBatchBusy = true;
    this.aiCancel = false;
    this.setAiStatus(T.aiStatusRunning);
    void this.openAiLogPanel();
    let done = 0;
    try {
      const total = drafts.length;
      const batchRecords: AiRunRecord[] = [];
      const results = await mapWithConcurrency(drafts, AI_TAG_CONCURRENCY, async (d) => {
        const record = this.newAiRecord('tags', d.contentBody, { filePath: file.path, entryTime: d.timeStr });
        batchRecords.push(record);
        let out: string | null = null;
        try {
          out = await this.callAiChat('tags', d.contentBody, record, base, promptOverride);
        } catch (e) {
          // mapWithConcurrency would swallow a worker error and the record
          // would stay 'running' forever — finalize it as failed instead.
          if (record.status === 'running') {
            record.status = 'failed';
            record.error = e instanceof Error ? e.message : String(e);
            record.endedAt = Date.now();
            this.emitAiRuns();
          }
        }
        done++; try { onProgress?.(done, total); } catch { /* ignore */ }
        return out ? parseTagOutput(out) : [];
      });
      // Safety net: no batch record may be left in the 'running' state once
      // the whole batch has settled (all calls are done by now).
      for (const rec of batchRecords) {
        if (rec.status === 'running') { rec.status = 'failed'; rec.endedAt = rec.endedAt || Date.now(); rec.error = rec.error || 'no result'; }
      }
      this.emitAiRuns();

      if (this.aiCancel) return; // user cancelled the batch -> discard
      // Build one review entry per draft (tags = what the AI returned).
      const inputs: AiTagEntryInput[] = [];
      for (let i = 0; i < drafts.length; i++) {
        const r = results[i];
        const tags = r && r.ok ? r.value : [];
        if (tags.length === 0) continue;
        inputs.push({
          index: drafts[i].index,
          memoId: drafts[i].memoId,
          created: drafts[i].created,
          preview: drafts[i].preview,
          tags,
        });
      }
      if (inputs.length === 0) { new Notice(T.aiTagNotRecognised); return; }

      // ALL generations finished -> show the (hard) tag-review modal.
      const res = await new Promise<AiTagReviewResult | null>((resolve) => {
        new AiTagReviewModal(this.app, inputs, resolve).open();
      });
      if (!res) return;
      await this.applyTagReview(file, res);
    } finally {
      this.aiTagBatchBusy = false;
      this.aiCancel = false;
    }
  }

  /**
   * Apply the reviewed tags to the note (overwrite each memoId's tag position)
   * and, when action==='push', push each edited memo separately to Memos.
   */
  private async applyTagReview(file: TFile, res: AiTagReviewResult): Promise<void> {
    const text = await this.app.vault.read(file);
    const range = this.syncBlockOfText(text);
    if (!range) { new Notice(T.noticeNoEntries); return; }
    const entries = parseSyncEntries(range.block);

    // Map each review line to the CURRENT entry: prefer the memoId, fall back to index.
    const edits: { index: number; tags: string[] }[] = [];
    for (const one of res.entries) {
      let idx = -1;
      if (one.memoId) idx = entries.findIndex((e) => e.id === one.memoId);
      if (idx < 0 && one.index >= 0 && one.index < entries.length && !one.memoId) idx = one.index;
      if (idx < 0) continue; // the entry vanished -> skip
      edits.push({ index: idx, tags: one.tags });
    }
    if (edits.length === 0) { new Notice(T.aiTagReviewNoEntry); return; }

    const newBlock = rebuildBlockWithTags(range.block, edits);
    if (newBlock === range.block) { new Notice(T.aiNoChange); return; }
    const newText = text.substring(0, range.start) + newBlock + text.substring(range.end);
    await this.app.vault.modify(file, newText);
    this.setAiStatus(T.aiStatusDoneWritten);

    const editedIds = edits
      .map((e) => entries[e.index].id || '')
      .filter((x): x is string => Boolean(x));

    if (res.action === 'push') {
      const { ok, fail } = await this.pushTaggedMemos(file, editedIds);
      new Notice(T.aiTagDonePush(ok, fail.length));
      if (fail.length > 0) new Notice(T.aiTagPushFailedList(fail.join(', ')));
    } else {
      new Notice(T.aiTagDoneLocal(edits.length));
    }
  }

  /**
   * 整理正文 (polish) for the selected memo entries: same concurrent pipeline
   * as generateTagsForEntries (AI_TAG_CONCURRENCY = 3 in flight), then a
   * polish-review modal (editable text per entry) → write locally / push.
   */
  async generatePolishForEntries(
    file: TFile,
    indices: number[],
    onProgress?: (done: number, total: number) => void,
    promptOverride?: string,
  ): Promise<void> {
    if (this.aiTagBatchBusy || this.aiBusy) { new Notice(T.noticeAiBusy); return; }
    if (!this.settings.ai.enabled) { new Notice(T.noticeAiDisabled); return; }
    const base = this.aiBaseUrl();
    if (!base || !this.settings.ai.modelName) { new Notice(T.aiInvalidConfig); return; }
    const wanted = new Set(indices || []);
    const drafts = (await this.aiTagEntriesFor(file)).filter((d) => wanted.has(d.index) && d.contentBody.trim().length > 0);
    if (drafts.length === 0) { new Notice(T.noticeNoEntries); return; }

    this.aiTagBatchBusy = true;
    this.aiCancel = false;
    this.setAiStatus(T.aiStatusRunning);
    void this.openAiLogPanel();
    let done = 0;
    try {
      const total = drafts.length;
      const batchRecords: AiRunRecord[] = [];
      const results = await mapWithConcurrency(drafts, AI_TAG_CONCURRENCY, async (d) => {
        const record = this.newAiRecord('polish', d.contentBody, { filePath: file.path, entryTime: d.timeStr });
        batchRecords.push(record);
        let out: string | null = null;
        try {
          out = await this.callAiChat('polish', d.contentBody, record, base, promptOverride);
        } catch (e) {
          if (record.status === 'running') {
            record.status = 'failed';
            record.error = e instanceof Error ? e.message : String(e);
            record.endedAt = Date.now();
            this.emitAiRuns();
          }
        }
        done++; try { onProgress?.(done, total); } catch { /* ignore */ }
        return out || '';
      });
      for (const rec of batchRecords) {
        if (rec.status === 'running') { rec.status = 'failed'; rec.endedAt = rec.endedAt || Date.now(); rec.error = rec.error || 'no result'; }
      }
      this.emitAiRuns();
      if (this.aiCancel) return;

      const inputs: AiPolishEntryInput[] = [];
      for (let i = 0; i < drafts.length; i++) {
        const r = results[i];
        const text = r && r.ok ? String(r.value || '') : '';
        if (!text.trim()) continue;
        inputs.push({
          index: drafts[i].index,
          memoId: drafts[i].memoId,
          created: drafts[i].created,
          preview: drafts[i].preview,
          text,
        });
      }
      if (inputs.length === 0) { new Notice(T.aiTagNotRecognised); return; }

      const res = await new Promise<AiPolishReviewResult | null>((resolve) => {
        new AiPolishReviewModal(this.app, inputs, resolve).open();
      });
      if (!res) return;
      await this.applyPolishReview(file, res);
    } finally {
      this.aiTagBatchBusy = false;
      this.aiCancel = false;
    }
  }

  /** Apply the reviewed polish text to the note (replace entry body) and optionally push. */
  private async applyPolishReview(file: TFile, res: AiPolishReviewResult): Promise<void> {
    const text = await this.app.vault.read(file);
    const range = this.syncBlockOfText(text);
    if (!range) { new Notice(T.noticeNoEntries); return; }
    const entries = parseSyncEntries(range.block);

    let block = range.block;
    const editedIds: string[] = [];
    for (const one of res.entries) {
      let idx = -1;
      if (one.memoId) idx = entries.findIndex((e) => e.id === one.memoId);
      if (idx < 0 && one.index >= 0 && one.index < entries.length && !one.memoId) idx = one.index;
      if (idx < 0) continue;
      const e = entries[idx];
      const timeMatch = e.body.match(/^- \*\*(\d{2}:\d{2})\*\*/);
      const timeStr = timeMatch ? timeMatch[1] : '';
      const newBody = timeStr ? coreRenderEntry(timeStr, one.text, null) : one.text;
      const nb = replaceSyncEntryBody(block, idx, newBody);
      if (nb === block) continue;
      block = nb;
      if (e.id) editedIds.push(e.id);
    }
    if (block === range.block) { new Notice(T.aiNoChange); return; }
    const newText = text.substring(0, range.start) + block + text.substring(range.end);
    await this.app.vault.modify(file, newText);
    this.setAiStatus(T.aiStatusDoneWritten);

    if (res.action === 'push') {
      const { ok, fail } = await this.pushTaggedMemos(file, editedIds);
      new Notice(T.aiPolishDonePush(ok, fail.length));
      if (fail.length > 0) new Notice(T.aiTagPushFailedList(fail.join(', ')));
    } else {
      new Notice(T.aiPolishDoneLocal(res.entries.length));
    }
  }

  /**
   * Push the memo entries touched by a tag review, EACH to its own memo id.
   * Reuses the normal push primitives: attachments via prepareAttachments +
   * updateMemo (with create_time so the original time is kept).
   * Returns how many succeeded and the list of failed memo ids.
   */
  private async pushTaggedMemos(file: TFile, memoIds: string[]): Promise<{ ok: number; fail: string[] }> {
    let ok = 0; const fail: string[] = [];
    if (memoIds.length === 0) return { ok, fail };
    const acc = this.accountForFile(file) || this.active;
    if (!acc) return { ok, fail };
    if (!this.accountOwnsFile(acc, file)) { new Notice(T.noticeCrossAccountDenied(acc.name, this.accountForFile(file)?.name || '?')); return { ok, fail }; }

    const run = async (): Promise<void> => {
      const text = await this.app.vault.read(file);
      const range = this.syncBlockOfText(text);
      if (!range) { for (const id of memoIds) fail.push(id); return; }
      const entries = parseSyncEntries(range.block);
      const baseUrl = await this.resolveBaseUrl();
      for (const id of memoIds) {
        const entry = entries.find((e) => e.id === id);
        if (!entry) { fail.push(id); continue; }
        try {
          const rawContent = stripEntryTimePrefix(entry.body);
          const entrySecs = this.entryCreateSeconds(file, entry.body);
          const p = this.active.pushAttachments
            ? await this.prepareAttachments(baseUrl, rawContent, file, false)
            : { noteContent: rawContent, memoContent: rawContent, attachmentNames: [] as string[], newlyUploaded: [] as string[] };
          const content = this.encodeBlankLinesForMemos(p.memoContent);
          const hadLocalRefs = this.findLocalAttachments(rawContent).length > 0;
          const plan = decideAttachmentUpdate(true, p.attachmentNames, hadLocalRefs);
          const declare = this.active.pushAttachments && plan.mask === 'content,attachments';
          const did = await this.updateMemo(baseUrl, id, content, plan.attachments || [], entrySecs, declare);
          if (did) ok++;
          else fail.push(id);
        } catch {
          fail.push(id);
        }
      }
    };

    await this.enqueue(acc, 'push', run);
    return { ok, fail };
  }


  /** The OpenAI-compatible base URL for AI (adds /v1 when appropriate). */
  private aiBaseUrl(): string {
    const ai = this.settings.ai;
    const defaults: Record<AiProvider, string> = {
      lmstudio: 'http://localhost:1234',
      deepseek: 'https://api.deepseek.com',
      openai: 'https://api.openai.com',
      custom: '',
    };
    let base = (ai.apiBaseUrl || '').trim() || defaults[ai.provider];
    base = base.replace(/\/+$/, '');
    if (base && !/\/v\d+$/.test(base) && !base.includes('/v1/')) base = base + '/v1';
    return base;
  }

  /** AI: list available model ids from the configured endpoint (best-effort). */
  async fetchAiModels(): Promise<{ success: boolean; models: string[]; message?: string }> {
    const ai = this.settings.ai;
    const base = this.aiBaseUrl();
    if (!base) return { success: false, models: [], message: T.aiInvalidConfig };
    try {
      const res = await requestUrl({ url: base + '/models', method: 'GET', headers: { Authorization: 'Bearer ' + ai.apiKey }, throw: false });
      if (res.status >= 200 && res.status < 300) {
        const data = res.json as { data?: Array<{ id?: string }>; models?: Array<{ id?: string }> } | null;
        const models = (data?.data ?? data?.models ?? []).map((m) => m.id).filter((id): id is string => Boolean(id));
        return models.length > 0 ? { success: true, models } : { success: false, models: [], message: T.aiNoModels };
      }
      return { success: false, models: [], message: 'HTTP ' + res.status };
    } catch (e) {
      return { success: false, models: [], message: e instanceof Error ? e.message : String(e) };
    }
  }

  /** AI: test the endpoint with a tiny chat completion (best-effort). */
  async testAi(): Promise<{ success: boolean; message: string }> {
    const ai = this.settings.ai;
    const base = this.aiBaseUrl();
    if (!base) return { success: false, message: T.aiInvalidConfig };
    if (!ai.modelName) return { success: false, message: T.aiNoModel };
    try {
      const res = await requestUrl({
        url: base + '/chat/completions',
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ai.apiKey },
        body: JSON.stringify({ model: ai.modelName, messages: [{ role: 'user', content: 'ping' }] }),
        throw: false,
      });
      if (res.status >= 200 && res.status < 300) return { success: true, message: T.aiTestOk };
      return { success: false, message: 'HTTP ' + res.status };
    } catch (e) {
      return { success: false, message: e instanceof Error ? e.message : String(e) };
    }
  }
  /**
   * F1/F2/F12: write a fetched day's entries into a note, MERGING with what is
   * already on disk so the user's local edits are never silently overwritten.
   * Returns the number of conflicts (locally edited entries kept + backed up).
   */
  private async upsertNoteBlockMerged(
    filePath: string,
    dateStr: string,
    items: { ts: number; content: string; timeStr: string; attLinks?: string[]; id: string; remoteUpdated?: number }[],
    acc: MemosAccount,
    prune = true,
  ): Promise<number> {
    const baselineMap = this.baselineByMemo;

    // Per-memo metadata used to update the baseline after writing (hash cached).
    const meta = new Map<string, { timeStr: string; remoteHash: string; remoteUpdated: number }>();
    const newItems = items.map((it) => {
      // attLinks are VISIBLE note lines (e.g. "- 📎 [[file]]"), NOT attachment uids.
      const body = coreRenderEntryWithLinks(it.timeStr, it.content, it.id || null, it.attLinks || []);
      const base = it.id ? baselineMap.get(it.id) : undefined;
      const ru = it.remoteUpdated || 0;
      // Remote changed when both a stored and current updateTime exist and differ.
      const remoteChanged = !!base && base.remoteUpdated !== 0 && ru !== 0 && base.remoteUpdated !== ru;
      if (it.id) meta.set(it.id, { timeStr: it.timeStr, remoteHash: coreHashBody(entryVisibleBody(body)), remoteUpdated: ru });
      return { timeStr: it.timeStr, newText: body, baseline: base, remoteChanged, remoteUpdated: ru };
    });
    const wrappedNew = this.buildMemoBlock(items.map((i) => ({ content: i.content, timeStr: i.timeStr, attLinks: i.attLinks || [], id: i.id || '' })));

    const existing = this.app.vault.getAbstractFileByPath(filePath);
    if (!existing) {
      await this.ensureFolder(filePath.substring(0, filePath.lastIndexOf('/')));
      await this.app.vault.create(filePath, '# ' + dateStr + '\n\n' + wrappedNew + '\n');
      this.updateBaselineAfterWrite(newItems);
      return 0;
    }
    if (!(existing instanceof TFile)) return 0;

    const oldText = await this.app.vault.read(existing);
    const startTag = this.startTag;
    const endTag = this.endTag;
    if (!oldText.includes(startTag) || !oldText.includes(endTag)) {
      await this.app.vault.modify(existing, oldText.trimEnd() + '\n\n' + wrappedNew + '\n');
      this.updateBaselineAfterWrite(newItems);
      return 0;
    }
    const blockRe = new RegExp(this.escapeRegex(startTag) + '[\\s\\S]*?' + this.escapeRegex(endTag));
    const oldBlock = oldText.match(blockRe);
    if (!oldBlock) return 0;
    const inner = oldBlock[0].slice(startTag.length, oldBlock[0].length - endTag.length).trim();
    const merge = mergeBlockEntries(inner, newItems, { prune });

    if (merge.conflicts.length > 0) {
      await this.backupConflicts(filePath, dateStr, merge.conflicts);
    }

    const wrapped = startTag + '\n' + merge.block + '\n' + endTag;
    const newText = oldText.replace(blockRe, () => wrapped);
    if (newText !== oldText) await this.app.vault.modify(existing, newText);

    // Recompute the baseline from the FINAL block: for each id, if the written
    // entry matches the remote body we accept the new remoteUpdated; if it was
    // kept local, keep the previous remoteUpdated (so the next run still sees
    // "remote unchanged" and won't re-flag it).
    const finalEntries = parseSyncEntries(merge.block);
    const finalByTime = new Map<string, string>();
    for (const e of finalEntries) {
      const m = e.body.match(/^- \*\*(\d{2}:\d{2})\*\*/);
      if (m) finalByTime.set(m[1], e.body);
    }
    for (const [id, info] of meta) {
      const written = finalByTime.get(info.timeStr);
      if (written === undefined) continue;
      const writtenHash = coreHashBody(entryVisibleBody(written));
      const wroteRemote = writtenHash === info.remoteHash;
      const prev = baselineMap.get(id);
      baselineMap.set(id, wroteRemote
        ? { hash: writtenHash, remoteUpdated: info.remoteUpdated }
        : { hash: writtenHash, remoteUpdated: prev ? prev.remoteUpdated : info.remoteUpdated });
    }
    // Persistence is deferred to the caller (once per sync run), not per day.
    return merge.conflicts.length;
  }

  /** Record baselines for entries just written from remote (fresh create/modify). */
  private updateBaselineAfterWrite(
    newItems: { timeStr: string; newText: string; baseline?: { hash: string; remoteUpdated: number }; remoteUpdated?: number }[],
  ): void {
    for (const it of newItems) {
      // Best-effort: record the written visible body hash; remoteUpdated unknown -> 0.
      const m = it.newText.match(/%%memos-id:([^%]+)%%/);
      if (!m) continue;
      // Prefer the JUST-SEEN remote updateTime (after a restore the old baseline
      // may be stale: the remote could have changed while the note was gone).
      this.baselineByMemo.set(m[1], { hash: coreHashBody(entryVisibleBody(it.newText)), remoteUpdated: it.remoteUpdated || it.baseline?.remoteUpdated || 0 });
    }
    // Persistence deferred to the caller.
  }
  /** F12: write locally-edited (conflicting) entries into a backup note. */
  private async backupConflicts(
    filePath: string,
    dateStr: string,
    conflicts: { timeStr: string; localBody: string; remoteBody: string }[],
  ): Promise<void> {
    const slash = filePath.lastIndexOf('/');
    const dir = slash >= 0 ? filePath.slice(0, slash) : '';
    const conflictDir = (dir ? dir + '/' : '') + '_conflicts';
    try { await this.ensureFolder(conflictDir); } catch { /* ignore */ }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const parts: string[] = [T.conflictBackupTitle(dateStr), ''];
    for (const c of conflicts) {
      parts.push('## ' + c.timeStr, '', T.conflictBackupLocalLabel, '', c.localBody, '', '---', '', T.conflictBackupRemoteLabel, '', c.remoteBody, '');
    }
    const path = conflictDir + '/conflict-' + dateStr + '-' + stamp + '.md';
    try { await this.app.vault.create(path, parts.join('\n')); } catch { /* ignore */ }
  }

  private escapeRegex(s: string): string {
    return coreEscapeRegex(s);
  }

  /**
   * Decode the HTML entities that Memos (its web/rich-text editor) bakes into
   * memo content — most commonly `&nbsp;` for leading/duplicated spaces, which
   * would otherwise be pulled verbatim into the note as literal "&nbsp;".
   * Only the handful of entities Memos actually emits are handled; anything
   * else is left untouched so emoji/unicode in the memo is preserved.
   *
   * IMPORTANT: fenced code blocks (``` / ~~~), indented code blocks, and inline
   * code spans (`...`) are left VERBATIM — inside code the user is usually
   * demonstrating HTML source on purpose, so `&nbsp;` there must NOT be decoded.
   * Only the surrounding prose is decoded.
   */
  private decodeMemosHtml(text: string): string {
    return coreDecodeMemosHtml(text);
  }

  /**
   * Encode BLANK lines for the Memos payload before sending: every line that is
   * empty or whitespace-only becomes a single `&nbsp;`. Memos renders each line
   * as its own paragraph and COLLAPSES truly empty lines, so a plain blank line
   * would vanish on the Memos side. `&nbsp;` keeps the line visible, making the
   * Memos display match the local note. Code blocks are left untouched.
   *
   * This is the inverse of decodeMemosHtml and is used both for the content we
   * SEND and (applied to remote content) as the common comparison basis, so a
   * remote `&nbsp;` line and a local blank line are treated as equal.
   */
  private encodeBlankLinesForMemos(text: string): string {
    return coreEncodeBlankLinesForMemos(text);
  }

  /**
   * Public entry: sync ONE account. Resolves the account from the active file
   * (or asks), then runs on the serial queue. Used by ribbon + "sync now".
   */
  async syncMemos(manual = false, mode: SyncMode = 'smart') {
    const file = this.app.workspace.getActiveFile();
    const acc = await this.resolveAccountInteractive(file, T.pickForSync);
    if (!acc) return;
    await this.enqueue(acc, 'sync', async () => { await this.doSyncMemos(acc, manual, mode); });
  }

  /** Sync every enabled account, one after another via the queue. */
  async syncAllAccounts(manual = true, mode: SyncMode = 'smart') {
    const enabled = this.enabledAccounts();
    if (enabled.length === 0) { new Notice(T.noticeNoEnabledAccount); return; }
    const jobs: Promise<void>[] = [];
    for (const acc of enabled) {
      jobs.push(this.enqueue(acc, 'sync', async () => { await this.doSyncMemos(acc, manual); }));
    }
    await Promise.all(jobs);
  }

  private async doSyncMemos(acc: MemosAccount, manual = false, mode: SyncMode = 'smart') {
    const token = new CancelToken();
    this.currentCancelToken = token;
    const progress = this.makeProgressNotice(acc.name);
    try {
      if (manual && (!(this.active.primaryUrl.trim() || this.active.fallbackUrl.trim()) || !this.getAccessToken())) {
        new Notice(T.noticeMissingConfigFor(acc.name));
        return;
      }
      const { memos, baseUrl } = await this.fetchMemosFromServer();
      if (manual && memos.length === 0) {
        new Notice(T.noticeNoServerMemosFor(acc.name));
        return;
      }
      const resolved = resolveSyncMode(mode);
      const hasCursor = this.cursor > 0;
      const useCursor = resolved.useCursor && hasCursor;
      const cutoffTs = this.active.syncDaysLimit > 0
        ? Date.now() - this.active.syncDaysLimit * 24 * 60 * 60 * 1000
        : 0;
      const tagFilter = buildTagFilter(this.active.includeTags, this.active.excludeTags);
      const ignored = new Set(this.ignoredIds);

      // Normalize each raw memo into the selection shape.
      const selects: MemoSelect[] = [];
      for (const m of memos) {
        const rawTime = m.createTime || m.displayTime;
        if (!rawTime) continue;
        const dt = typeof rawTime === 'string' ? new Date(rawTime) : new Date(Number(rawTime) * 1000);
        if (isNaN(dt.getTime())) continue;
        const rawAct = m.updateTime || rawTime;
        const actDt = typeof rawAct === 'string' ? new Date(rawAct) : new Date(Number(rawAct) * 1000);
        selects.push({
          id: this.memoId(m) || '',
          createdAt: Math.floor(dt.getTime() / 1000),
          activityAt: isNaN(actDt.getTime()) ? Math.floor(dt.getTime() / 1000) : Math.floor(actDt.getTime() / 1000),
          state: m.state || 'NORMAL',
          content: m.content || '',
          tags: extractMemoTags(m.tags || [], m.content || ''),
        });
      }

      // Restore-after-delete: a baseline id that no longer appears in any local
      // note (%%memos-id%% marker gone) means the local note file was deleted
      // (or the entry removed). The incremental cursor would skip it forever, so
      // bypass the cursor/cutoff gate for those ids and re-pull them from remote.
      let restoreIds: Set<string> = new Set();
      if (useCursor && this.baselineByMemo.size > 0) {
        const present = await this.presentLocalMemoIds(acc);
        restoreIds = new Set(findMissingBaselineIds(this.baselineByMemo.keys(), present));
      }

      const chosen = selectMemosForPull(selects, {
        force: !useCursor,
        cutoffSeconds: Math.floor(cutoffTs / 1000),
        cursor: useCursor ? this.cursor : 0,
        skipArchived: this.active.skipArchivedMemos,
        tagFilter,
        ignoredIds: ignored,
        restoreIds,
      });

      const grouped: Record<string, { ts: number; content: string; timeStr: string; attLinks: string[]; id: string; date: Date; remoteUpdated?: number }[]> = {};
      let syncedCount = 0;
      const pulledIds: string[] = [];

      for (const sel of chosen) {
        if (token.isCancelled) { new Notice(T.noticeSyncCancelled(acc.name)); return; }
        const raw = memos.find((mm) => this.memoId(mm) === sel.id);
        if (!raw) continue;
        const rawTime = raw.createTime || raw.displayTime;
        const dt = typeof rawTime === 'string' ? new Date(rawTime) : new Date(Number(rawTime) * 1000);
        // AI is NOT run automatically on pull — only via the manual AI command, or
        // the prompt shown when pushing a brand-new note.
        let content = this.decodeMemosHtml((raw.content || '').trim());
        const resources = raw.attachments || raw.resources || [];
        let attLinks: string[] = [];
        if (this.active.downloadAttachments) {
          const loc = await this.localizeAttachments(baseUrl, content, resources, this.buildNotePath(dt));
          content = loc.content;
          attLinks = loc.extra;
        }
        if (!content && attLinks.length === 0) continue;
        const hh = String(dt.getHours()).padStart(2, '0');
        const min = String(dt.getMinutes()).padStart(2, '0');
        const timeStr = hh + ':' + min;
        const yyyy = dt.getFullYear();
        const mm = String(dt.getMonth() + 1).padStart(2, '0');
        const dd = String(dt.getDate()).padStart(2, '0');
        const dateStr = yyyy + '-' + mm + '-' + dd;
        if (!grouped[dateStr]) grouped[dateStr] = [];
        grouped[dateStr].push({ ts: dt.getTime(), content, timeStr, attLinks, id: sel.id, date: dt, remoteUpdated: sel.activityAt });
        pulledIds.push(sel.id);
        syncedCount++;
        progress.update(syncedCount, chosen.length);
      }

      if (syncedCount === 0) {
        if (manual) new Notice(T.noticeNoMemosRangeFor(acc.name));
        return;
      }

      await this.ensureFolder(this.active.targetFolder);

      for (const [dateStr, items] of Object.entries(grouped)) {
        if (token.isCancelled) { new Notice(T.noticeSyncCancelled(acc.name)); return; }
        items.sort((a, b) => a.ts - b.ts);
        const filePath = this.buildNotePath(items[0].date);
        await this.upsertNoteBlockMerged(filePath, dateStr, items, acc, !useCursor);
      }

      // F4: advance cursor; F7: record known ids; record last sync day.
      const newCursor = computeNextCursor(chosen.filter((c) => pulledIds.includes(c.id)), this.cursor);
      if (newCursor > 0) this.cursor = newCursor;
      for (const id of pulledIds) this.knownIds.add(id);
      this.lastSyncDay = dayKey(Math.floor(Date.now() / 1000));
      await this.persistBaseline();

      if (manual || mode === 'force') new Notice(T.noticeSyncCompleteFor(acc.name, syncedCount));
    } catch (err) {
      if (err instanceof MemosAuthError) { new Notice(T.noticeAuthFailedFor(acc.name, err.status)); return; }
      new Notice(T.noticeSyncFailedFor(acc.name, err instanceof Error ? err.message : String(err)));
    } finally {
      progress.hide();
      this.currentCancelToken = null;
    }
  }

  // ---------------------------------------------------------------------
  // Single-file PULL: refresh just the date(s) of one note from Memos.
  // ---------------------------------------------------------------------
  async pullSingleFile(file: TFile) {
    const acc = await this.resolveAccountInteractive(file, T.pickForPull);
    if (!acc) return;
    if (!this.accountOwnsFile(acc, file)) {
      new Notice(T.noticeCrossAccountDenied(acc.name, this.accountForFile(file)?.name || '?'));
      return;
    }
    await this.enqueue(acc, 'pull', async () => { await this.doPullSingleFile(acc, file); });
  }

  private async doPullSingleFile(acc: MemosAccount, file: TFile) {
    try {
      new Notice(T.noticePullingFor(acc.name, file.basename));
      if (!(this.active.primaryUrl.trim() || this.active.fallbackUrl.trim()) || !this.getAccessToken()) {
        new Notice(T.noticeMissingConfigFor(acc.name));
        return;
      }
      const { memos, baseUrl } = await this.fetchMemosFromServer();
      if (memos.length === 0) {
        new Notice(T.noticeNoServerMemosFor(acc.name));
        return;
      }

      const byDate: Record<string, { ts: number; content: string; timeStr: string; attLinks: string[]; id: string; remoteUpdated?: number }[]> = {};
      for (const m of memos) {
        const rawTime = m.createTime || m.displayTime;
        if (!rawTime) continue;
        const dt = typeof rawTime === 'string' ? new Date(rawTime) : new Date(Number(rawTime) * 1000);
        if (isNaN(dt.getTime())) continue;
        if (this.buildNotePath(dt) !== file.path) continue;

        const resources = m.attachments || m.resources || [];
        let content = this.decodeMemosHtml((m.content || '').trim());
        let attLinks: string[] = [];
        if (this.active.downloadAttachments) {
          const loc = await this.localizeAttachments(baseUrl, content, resources, file.path);
          content = loc.content;
          attLinks = loc.extra;
        }
        if (!content && attLinks.length === 0) continue;

        const hh = String(dt.getHours()).padStart(2, '0');
        const min = String(dt.getMinutes()).padStart(2, '0');
        const timeStr = hh + ':' + min;
        const key = dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0');
        if (!byDate[key]) byDate[key] = [];
        byDate[key].push({ ts: dt.getTime(), content, timeStr, attLinks, id: this.memoId(m) || '', remoteUpdated: this.memoUpdatedEpoch(m) });
      }

      const keys = Object.keys(byDate);
      if (keys.length === 0) {
        new Notice(T.noticePullNoMemosFor(acc.name, file.basename));
        return;
      }
      let totalConflicts = 0;
      for (const key of keys) {
        const items = byDate[key].sort((a, b) => a.ts - b.ts);
        totalConflicts += await this.upsertNoteBlockMerged(file.path, key, items, acc);
      }
      await this.persistBaseline();
      if (totalConflicts > 0) new Notice(T.noticeConflictsBackedUp(acc.name, totalConflicts), 8000);
      new Notice(T.noticePulledFor(acc.name, keys.length, file.basename));
    } catch (err) {
      if (err instanceof MemosAuthError) { new Notice(T.noticeAuthFailedFor(acc.name, err.status)); return; }
      new Notice(T.noticePullFailedFor(acc.name, err instanceof Error ? err.message : String(err)));
    }
  }

  // ---------------------------------------------------------------------
  // Single-file PUSH: create NEW entries (present locally, absent remotely)
  // as new Memos cards. Existing remote memos are never modified or deleted.
  // Metadata (timestamps, ids) is ignored when creating remote content.
  // ---------------------------------------------------------------------
  /** Return the selected text if the given file is open in the active editor with a non-empty selection. */
  private getSelectionFor(file: TFile): string {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view || !view.file || view.file.path !== file.path) return '';
    return (view.editor.getSelection() || '').trim();
  }

  async pushSingleFile(file: TFile) {
    // If the user has text selected in this file, push ONLY the selection
    // (this makes "push this file" honour an active selection too, so a
    // selected fragment is never silently ignored).
    if (this.getSelectionFor(file).length > 0) {
      await this.pushSelection(file);
      return;
    }
    const acc = await this.resolveAccountInteractive(file, T.pickForPush);
    if (!acc) return;
    if (!this.accountOwnsFile(acc, file)) {
      new Notice(T.noticeCrossAccountDenied(acc.name, this.accountForFile(file)?.name || '?'));
      return;
    }
    await this.enqueue(acc, 'push', async () => { await this.doPushSingleFile(acc, file); });
  }

  private async doPushSingleFile(acc: MemosAccount, file: TFile) {
    try {
      // If the user has text selected in this file, push ONLY the selection
      // (this makes "push this file" honour an active selection too, so a
      // selected fragment is never silently ignored).
      if (this.getSelectionFor(file).length > 0) {
        await this.doPushSelection(acc, file);
        return;
      }
      const text = await this.app.vault.read(file);
      const startTag = this.startTag;
      const endTag = this.endTag;

      // A note that has never been synced has no marker block. In that case we
      // wrap the WHOLE note body (skipping YAML frontmatter metadata) in a new
      // marker block, push it as a single memo, and write it back with the id.
      if (!text.includes(startTag) || !text.includes(endTag)) {
        const { frontmatter, body } = this.splitFrontmatter(text);
        let content = body.trim();
        if (!content) {
          new Notice(T.noticeEmptyNote);
          return;
        }
        // New-note push: offer an optional AI step (polish / tags) via a prompt.
        if (this.settings.ai.enabled) {
          const choice = await new Promise<{ polish: boolean; tags: boolean } | null>((resolve) => {
            new AiNewNotePromptModal(this.app, resolve).open();
          });
          if (choice && (choice.polish || choice.tags)) {
            const kind: AiTaskKind = choice.polish && choice.tags ? 'both' : (choice.tags ? 'tags' : 'polish');
            const result = await this.runAiTask(kind, content);
            if (result != null) {
              if (kind === 'tags') { content = looksLikeTagLine(result) ? appendTagsToBody(content, result) : content; }
              else content = result;
            }
          }
        }
        const fm = frontmatter && !frontmatter.endsWith('\n') ? `${frontmatter}\n` : frontmatter;
        const newText = `${fm}${startTag}\n${content}\n${endTag}\n`;
        await this.app.vault.modify(file, newText);
        await this.pushSingleBlock(file, content);
        return;
      }

      let block = '';
      {
        const s = text.indexOf(startTag) + startTag.length;
        const e = text.indexOf(endTag);
        block = e > s ? text.substring(s, e) : '';
      }

      // Parse the sync block body. Two supported shapes:
      //  1) Entry format generated by Pull: each "- **HH:MM** ..." line is one
      //     memo (plus its indented continuation lines / attachment links).
      //  2) Free-form note content written by the user: the WHOLE block body is
      //     treated as a single memo to push.
      type Entry = { body: string; id: string | null; att: string[] };
      const entries: Entry[] = parseSyncEntries(block);

      if (entries.length === 0) {
        new Notice(T.noticeNoEntries);
        return;
      }

      // Fetch existing remote content to avoid duplicates / drive updates.
      let remoteContents = new Set<string>();
      const remoteIdByContent = new Map<string, string>();
      const remoteContentById = new Map<string, string>();
      try {
        const { memos } = await this.fetchMemosFromServer();
        for (const m of memos) {
          // Decode `&nbsp;` back to blanks, then re-encode blank lines the same
          // way the outgoing payload does — so a stored `&nbsp;` line and a
          // local blank line compare equal (no spurious UPDATE).
          const c = this.encodeBlankLinesForMemos(this.decodeMemosHtml((m.content || '').trim()));
          const mid = this.memoId(m);
          remoteContents.add(c);
          remoteContentById.set(mid, c);
          if (!remoteIdByContent.has(c)) remoteIdByContent.set(c, mid);
        }
      } catch {
        // If we cannot reach the server, still attempt the push (create API).
      }

      const baseUrl = await this.resolveBaseUrl();

      // Per entry, ntryCreateSeconds derives the original instant from the
      // note date + the entry's own "HH:MM"; no note-level fallback needed here.

      let created = 0;
      let updated = 0;
      let skipped = 0;
      let changed = false;
      // Resolved entries used to rewrite the note afterwards (entry format).
      const written: { text: string; id: string | null }[] = [];

      for (const entry of entries) {
        const rawContent = stripEntryTimePrefix(entry.body);
        if (!rawContent) continue;
        // Original instant + display time carried by THIS entry.
        const entrySecs = this.entryCreateSeconds(file, entry.body);
        const entryTimeStr = this.entryTimeHHMM(entry.body, entrySecs);
        // Prepare attachments per-image (move + upload + inline uid markers).
        // `noteContent` keeps local paths + %%memos-att:<uid>%%; `memoContent`
        // uses the remote /file/attachments/<uid> URLs to send to Memos.
        // A single entry may carry several images; `forceReupload` on a retry
        // makes us ignore cached uids and upload fresh (see below).
        const prepare = async (forceReupload: boolean) => {
          const p = this.active.pushAttachments
            ? await this.prepareAttachments(baseUrl, rawContent, file, false, forceReupload)
            : { noteContent: rawContent, memoContent: rawContent, attachmentNames: [] as string[], newlyUploaded: [] as string[] };
          // Encode blank lines as `&nbsp;` for the Memos payload so the remote
          // display keeps the blank lines the local note has. The comparison maps
          // store the same encoded form, so blank-line vs `&nbsp;` lines compare
          // equal and a re-push does not spuriously UPDATE the memo.
          return {
            noteContent: p.noteContent,
            content: this.encodeBlankLinesForMemos(p.memoContent),
            attachmentNames: p.attachmentNames,
            newlyUploaded: p.newlyUploaded || [],
            hadLocalRefs: this.findLocalAttachments(rawContent).length > 0,
          };
        };
        // Perform the actual write for this entry. Returns {id} on success,
        // {id:null} on a hard failure, and sets this.lastWriteError on failure.
        //   - entry has an id -> force UPDATE in place (an explicit %%memos-id%%
        //     link must always re-push, even when the text is identical);
        //     fall back to CREATE only if the memo vanished on the server.
        //   - entry has no id -> reuse an identical remote memo if present,
        //     otherwise CREATE.
        const doWrite = async (
          entryId: string | null, content: string, noteContent: string,
          attachmentNames: string[], freshlyUploaded: string[], hadLocalRefs: boolean,
        ): Promise<{ id: string | null; kind: 'updated' | 'created' | 'skipped' }> => {
          if (entryId) {
            // Declarative attachment set on update: send current (even empty) so
            // removals unbind; skip empty only when resolution actually failed.
            const plan = decideAttachmentUpdate(true, attachmentNames, hadLocalRefs);
            const declare = this.active.pushAttachments && plan.mask === 'content,attachments';
            const ok = await this.updateMemo(baseUrl, entryId, content, plan.attachments || [], entrySecs, declare);
            if (ok) return { id: entryId, kind: 'updated' };
            // A failed update due to a stale attachment uid is retried by the
            // caller; a failed update for another reason also falls through to a
            // CREATE so the content still lands on the server.
            if (this.isAttachmentNotFoundError(this.lastWriteError)) return { id: null, kind: 'created' };
            const newId = await this.createMemo(baseUrl, content, entrySecs, attachmentNames);
            const realId = newId && newId !== "__no_id__" ? newId : null;
            if (realId) return { id: realId, kind: 'created' };
            if (newId === "__no_id__") return { id: null, kind: 'created' };
            for (const u of freshlyUploaded) await this.deleteAttachment(baseUrl, u);
            return { id: null, kind: 'created' };
          }
          // No id yet: CREATE (the identical-remote dedup is handled by the
          // caller before calling doWrite).
          const newId = await this.createMemo(baseUrl, content, entrySecs, attachmentNames);
          if (newId && newId !== "__no_id__") return { id: newId, kind: 'created' };
          if (newId === "__no_id__") return { id: null, kind: 'created' };
          for (const u of freshlyUploaded) await this.deleteAttachment(baseUrl, u);
          return { id: null, kind: 'created' };
        };

        let prepared = await prepare(false);
        // Fast dedup for a brand-new entry with no attachments and identical
        // remote content: skip creating a duplicate memo.
        if (!entry.id && prepared.attachmentNames.length === 0 && remoteContents.has(prepared.content)) {
          skipped++;
          const existingId = remoteIdByContent.get(prepared.content) || null;
          written.push({ text: this.renderEntry(entryTimeStr, prepared.noteContent, existingId), id: existingId });
          continue;
        }
        let res = await doWrite(entry.id, prepared.content, prepared.noteContent, prepared.attachmentNames, prepared.newlyUploaded, prepared.hadLocalRefs);
        // If the write failed because a cached attachment uid no longer exists
        // on the server (attachment-map is stale), drop those uids, re-upload
        // ALL attachments fresh, and retry ONCE. This is what previously left
        // entries with no %%memos-id%% and left images unbound on the server.
        if (res.id === null && this.isAttachmentNotFoundError(this.lastWriteError) && this.active.pushAttachments && prepared.attachmentNames.length > 0) {
          for (const u of prepared.attachmentNames) this.invalidateAttachmentUid(u);
          prepared = await prepare(true);
          res = await doWrite(entry.id, prepared.content, prepared.noteContent, prepared.attachmentNames, prepared.newlyUploaded, prepared.hadLocalRefs);
        }

        if (res.kind === 'updated') { updated++; changed = true; remoteContentById.set(res.id as string, prepared.content); remoteContents.add(prepared.content); }
        else if (res.kind === 'created') { created++; changed = true; if (res.id) { remoteContentById.set(res.id, prepared.content); } remoteContents.add(prepared.content); }
        else if (res.kind === 'skipped') { skipped++; }

        if (this.isAttachmentNotFoundError(this.lastWriteError) && res.id === null) {
          // Still failing after the fresh re-upload retry: keep the entry's
          // original text (and its id, if any) so we never silently drop ids.
          written.push({ text: entry.body, id: entry.id });
        } else {
          written.push({ text: this.renderEntry(entryTimeStr, prepared.noteContent, res.id), id: res.id });
        }
      }

      // Rewrite the note's sync block with resolved ids / normalised entries so
      // later pulls/pushes dedup and update precisely.
      if (changed) {
        await this.writeBackBlock(file, written);
      }

      if (created === 0 && updated === 0) {
        new Notice(T.noticeNothingNew(skipped, remoteContents.size));
      } else {
        new Notice(T.noticePushedFor(this.active.name, created, updated, file.basename, skipped));
      }
    } catch (err) {
      new Notice(T.noticePushFailed(err instanceof Error ? err.message : String(err)));
    }
  }

  /** Split leading YAML frontmatter from the note body. */
  private splitFrontmatter(text: string): { frontmatter: string; body: string } {
    // Frontmatter must start at the very beginning with "---" on its own line.
    const m = text.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
    if (m) {
      return { frontmatter: m[0], body: text.slice(m[0].length) };
    }
    // Handle a file that is entirely frontmatter with no body.
    if (/^---\r?\n[\s\S]*?\r?\n---\s*$/.test(text.trim())) {
      return { frontmatter: text, body: '' };
    }
    return { frontmatter: '', body: text };
  }

  /**
   * Push a single block of content (already located inside a marker block) and
   * write its id back into that block as "- **HH:MM** content %%memos-id%%".
   */
  private async pushSingleBlock(file: TFile, content: string): Promise<void> {
    const pushTimeStr = this.pushTimePrefix(file);
    const index = await this.fetchRemoteIndex();
    const baseUrl = await this.resolveBaseUrl();
    const prepared = this.active.pushAttachments
      ? await this.prepareAttachments(baseUrl, content, file, true)
      : { noteContent: content, memoContent: content, attachmentNames: [] as string[], newlyUploaded: [] as string[] };
    const id = await this.ensureRemoteContent(baseUrl, this.encodeBlankLinesForMemos(prepared.memoContent), file, index, prepared.attachmentNames);
    if (id === undefined) {
      new Notice(T.noticePushFailed('create failed'));
      return;
    }
    await this.writeBackBlock(file, [{ text: this.renderEntry(pushTimeStr, prepared.noteContent, null), id }]);
    new Notice(T.noticePushedFor(this.active.name, 1, 0, file.basename, 0));
  }

  /** The "HH:MM" display prefix derived from the file's creation time. */
  private pushTimePrefix(file: TFile): string {
    const ms = (file.stat && file.stat.ctime) ? file.stat.ctime : Date.now();
    const d = new Date(ms);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  /** Fetch the remote memos once and build lookup sets. */
  private async fetchRemoteIndex(): Promise<{ contents: Set<string>; idByContent: Map<string, string> }> {
    const contents = new Set<string>();
    const idByContent = new Map<string, string>();
    try {
      const { memos } = await this.fetchMemosFromServer();
      for (const m of memos) {
        const c = this.encodeBlankLinesForMemos(this.decodeMemosHtml((m.content || '').trim()));
        contents.add(c);
        if (!idByContent.has(c)) idByContent.set(c, this.memoId(m));
      }
    } catch {
      /* proceed to create anyway */
    }
    return { contents, idByContent };
  }

  /**
   * Ensure `content` exists on the remote (reuse if identical text is already
   * there, otherwise create). Returns the memo id (or null when the server
   * accepted the create but returned no id). Returns undefined on failure.
   */
  private async ensureRemoteContent(
    baseUrl: string, content: string, file: TFile,
    index: { contents: Set<string>; idByContent: Map<string, string> },
    attachmentNames: string[] = []
  ): Promise<string | null | undefined> {
    if (attachmentNames.length === 0 && index.contents.has(content)) {
      return index.idByContent.get(content) || null;
    }
    const createSeconds = Math.floor(((file.stat && file.stat.ctime) ? file.stat.ctime : Date.now()) / 1000);
    const newId = await this.createMemo(baseUrl, content, createSeconds, attachmentNames);
    if (!newId) return undefined;
    index.contents.add(content);
    const tail = newId === '__no_id__' ? null : newId;
    if (tail && attachmentNames.length > 0) await this.setMemoAttachments(baseUrl, tail, attachmentNames);
    return tail;
  }

  /**
   * Push the current editor selection. If the note has no marker block yet, the
   * selection is wrapped in a new marker block in place. Only the selected text
   * is sent to Memos (metadata never applies to a manual selection).
   */
  async pushSelection(file: TFile): Promise<void> {
    const acc = await this.resolveAccountInteractive(file, T.pickForPush);
    if (!acc) return;
    if (!this.accountOwnsFile(acc, file)) {
      new Notice(T.noticeCrossAccountDenied(acc.name, this.accountForFile(file)?.name || '?'));
      return;
    }
    await this.enqueue(acc, 'push', async () => { await this.doPushSelection(acc, file); });
  }

  private async doPushSelection(acc: MemosAccount, file: TFile): Promise<void> {
    try {
      const view = this.app.workspace.getActiveViewOfType(MarkdownView);
      const editor = view && view.file && view.file.path === file.path ? view.editor : null;
      if (!editor) {
        new Notice(T.noticeNoSelection);
        return;
      }
      const content = (editor.getSelection() || '').trim();
      if (!content) {
        new Notice(T.noticeNoSelection);
        return;
      }

      // Authoritative text is the editor document, so character offsets line up
      // exactly with the selection (fall back to the vault if unavailable).
      const editorText = editor.getValue();
      const text = typeof editorText === 'string' ? editorText : await this.app.vault.read(file);

      // If the note already contains synced content (%%memos-id:...%%), pushing
      // only the selection creates a NEW memo — confirm first.
      if (/%%memos-id:[^%]+%%/.test(text)) {
        const ok = await new Promise<boolean>((resolve) => {
          new ConfirmModal(this.app, T.confirmSelectionTitle, T.confirmSelectionBody(file.basename), T.confirmSelectionOk, T.confirmSelectionCancel, resolve).open();
        });
        if (!ok) { new Notice(T.noticeSelectionCancelled); return; }
      }

      const startTag = this.startTag;
      const endTag = this.endTag;

      if (!text.includes(startTag) || !text.includes(endTag)) {
        // No marker block yet: wrap the SELECTION in a fresh block in place,
        // using character offsets into the SAME text we write back.
        const fromOff = editor.posToOffset(editor.getCursor('from'));
        const toOff = editor.posToOffset(editor.getCursor('to'));
        await this.pushSelectionNewBlock(file, text, fromOff, toOff, content);
        return;
      }

      // File already has a marker block: append the selection as a new entry
      // inside it and push just that selected content.
      await this.appendSelectionToBlock(file, content);
    } catch (err) {
      new Notice(T.noticePushFailed(err instanceof Error ? err.message : String(err)));
    }
  }


  /**
   * Push the selection after wrapping it in a brand-new marker block, splicing
   * the final entry directly into the file text at the given character offsets.
   * Writing once from the authoritative file text avoids the editor<->vault
   * desync that could otherwise leave bare markers without the entry.
   */
  private async pushSelectionNewBlock(
    file: TFile, text: string, fromOff: number, toOff: number, content: string
  ): Promise<void> {
    const pushTimeStr = this.pushTimePrefix(file);
    const index = await this.fetchRemoteIndex();
    const baseUrl = await this.resolveBaseUrl();
    const prepared = this.active.pushAttachments
      ? await this.prepareAttachments(baseUrl, content, file, false)
      : { noteContent: content, memoContent: content, attachmentNames: [] as string[], newlyUploaded: [] as string[] };
    const id = await this.ensureRemoteContent(baseUrl, this.encodeBlankLinesForMemos(prepared.memoContent), file, index, prepared.attachmentNames);
    if (id === undefined) { new Notice(T.noticePushFailed('create failed')); return; }

    const startTag = this.startTag;
    const endTag = this.endTag;
    const start = Math.max(0, Math.min(fromOff, text.length));
    const end = Math.max(start, Math.min(toOff, text.length));
    const entry = this.renderEntry(pushTimeStr, prepared.noteContent, id);
    const block = `${startTag}\n${entry}\n${endTag}`;
    const before = text.slice(0, start);
    const after = text.slice(end);
    const newText = `${before}${block}${after}`;
    await this.app.vault.modify(file, newText);
    new Notice(T.noticePushedSelectionFor(this.active.name, file.basename));
  }

  /** Append selected content as a new entry inside the existing marker block, then push it. */
  private async appendSelectionToBlock(file: TFile, content: string): Promise<void> {
    const pushTimeStr = this.pushTimePrefix(file);
    const index = await this.fetchRemoteIndex();
    const baseUrl = await this.resolveBaseUrl();
    const prepared = this.active.pushAttachments
      ? await this.prepareAttachments(baseUrl, content, file, false)
      : { noteContent: content, memoContent: content, attachmentNames: [] as string[], newlyUploaded: [] as string[] };
    const id = await this.ensureRemoteContent(baseUrl, this.encodeBlankLinesForMemos(prepared.memoContent), file, index, prepared.attachmentNames);
    if (id === undefined) { new Notice(T.noticePushFailed('create failed')); return; }

    const text = await this.app.vault.read(file);
    const endTag = this.endTag;
    const endIdx = text.indexOf(endTag);
    if (endIdx < 0) { new Notice(T.noticeNoBlock); return; }
    const entry = this.renderEntry(pushTimeStr, prepared.noteContent, id);
    const before = text.slice(0, endIdx).replace(/\n+$/, '');
    const after = text.slice(endIdx);
    const newText = `${before}\n${entry}\n${after}`;
    await this.app.vault.modify(file, newText);
    new Notice(T.noticePushedSelectionFor(this.active.name, file.basename));
  }

  /** Replace the sync block in the given file with the provided entries. */
  private async writeBackBlock(file: TFile, items: { text: string; id: string | null }[]): Promise<void> {
    const text = await this.app.vault.read(file);
    const startTag = this.startTag;
    const endTag = this.endTag;
    if (!text.includes(startTag) || !text.includes(endTag)) return;
    const blockBody = items
      .map((i) => {
        // Strip any existing entry-level id / hash comments so we never emit
        // duplicates. NOTE: do NOT touch %%memos-att:...%% — those are per-image
        // inline markers inside i.text and must be preserved.
        const clean = i.text
          .replace(/%%memos-id:[^%]+%%/g, '')
          .replace(/%%memos-hash:[^%]*%%/g, '')
          .replace(/\n+$/, '');
        // Record a body hash (F1) so the next pull can tell a plugin-written
        // entry from a user-edited one and avoid false conflicts.
        // (body hash now tracked in the data-side baseline, not in the note)
        const parts = [clean];
        if (i.id) parts.push(this.idComment(i.id));
        return parts.join('\n');
      })
      .join('\n');
    const wrapped = startTag + '\n' + blockBody + '\n' + endTag;
    const regex = new RegExp(this.escapeRegex(startTag) + '[\\s\\S]*?' + this.escapeRegex(endTag));
    const newText = text.replace(regex, () => wrapped);
    if (newText !== text) await this.app.vault.modify(file, newText);
  }

  private async resolveBaseUrl(): Promise<string> {
    const urls = this.activeBaseUrls();
    if (urls.length === 0) throw new Error('No server URL configured.');
    // Probe/cache the surface under 'auto' so the probe path is correct.
    await this.resolveSurface(urls);
    const headers = { Authorization: 'Bearer ' + this.getAccessToken() };
    for (const baseUrl of urls) {
      try {
        const probePath = this.activePrefix() + '/memos?pageSize=1';
        const res = await this.requestWithSurface(baseUrl, probePath, { method: 'GET', headers });
        if (res.status >= 200 && res.status < 300) return baseUrl;
        if (this.isMissingEndpoint(res.status)) continue;
      } catch {
        // Unreachable base — try the next.
      }
    }
    return urls[0];
  }

  /**
   * Create a Memo on the active account's API surface. When `createSeconds` is
   * given the memo's `createTime` is sent so it keeps the note's original time;
   * if the server rejects the custom time we retry without it.
   * Returns the created memo's stable id, or null.
   */
  private async createMemo(baseUrl: string, content: string, createSeconds: number | null, attachmentNames: string[] = []): Promise<string | null> {
    const headers = {
      Authorization: 'Bearer ' + this.getAccessToken(),
      'Content-Type': 'application/json'
    };
    const basePayload: Record<string, unknown> = { content };
    if (attachmentNames.length > 0) {
      basePayload.attachments = attachmentNames.map((name) => ({ name }));
    }
    const withTime = createSeconds != null ? { ...basePayload, createTime: this.toRfc3339(createSeconds) } : basePayload;
    const payloads: Record<string, unknown>[] = withTime === basePayload ? [basePayload] : [withTime, basePayload];
    this.lastWriteError = "";
    const path = this.activePrefix() + '/memos';
    for (const payload of payloads) {
      const body = JSON.stringify(payload);
      let res;
      try {
        res = await this.requestWithSurface(baseUrl, path, { method: 'POST', headers, body });
      } catch {
        break;
      }
      if (res.status >= 200 && res.status < 300) {
        const json = res.json as MemosWriteResponse | null;
        if (!json || typeof json !== 'object' || (!json.name && !(json.memo && json.memo.name))) break;
        const memo = json.memo || json;
        const name: string = memo && memo.name ? String(memo.name) : '';
        if (name) {
          const id = name.includes('/') ? String(name.split('/').pop()) : name;
          if (id) return id;
        }
        return '__no_id__';
      }
      if (this.isMissingEndpoint(res.status)) { this.assertSurface(res.status); }
      this.lastWriteError = (res.text || '') + (res.status ? (' [HTTP ' + res.status + ']') : '');
      break;
    }
    return null;
  }

  /**
   * Update an existing Memo (PATCH) on the active account's surface. When
   * `createSeconds` is given we also correct create_time; if that variant fails
   * we retry content-only. Returns true on success.
   */
  private async updateMemo(baseUrl: string, id: string, content: string, attachmentNames: string[] = [], createSeconds: number | null = null, declareAttachments = false): Promise<boolean> {
    const headers = {
      Authorization: 'Bearer ' + this.getAccessToken(),
      'Content-Type': 'application/json'
    };
    const createTime = createSeconds != null ? this.toRfc3339(createSeconds) : null;
    const memoPath = this.activePrefix() + '/memos/' + id;
    // A memo whose content references /file/attachments/<uid> must carry those
    // attachments in the SAME write, otherwise the server rejects with
    // 400 "managed image attachment <uid> must be bound to the memo". Crucially
    // the updateMask MUST include `attachments` — merely sending the field while
    // masking only `content` does NOT (re)bind a newly-uploaded uid. So when the
    // entry has attachments the primary attempts use updateMask content,attachments.
    this.lastWriteError = "";
    // When declareAttachments is true (an UPDATE), ALWAYS include the attachments
    // field — even as [] — so removing an attachment actually unbinds it on the
    // server. Omitting it (mask=content only) leaves the old set bound.
    const attField = (attachmentNames.length > 0 || declareAttachments) ? attachmentNames.map((name) => ({ name })) : undefined;
    const attempts: { path: string; method: string; body: string }[] = [];
    if (createTime) {
      attempts.push({
        path: memoPath + (attField ? '?updateMask=content,create_time,attachments' : '?updateMask=content,create_time'),
        method: 'PATCH',
        body: JSON.stringify(attField ? { content, createTime, attachments: attField } : { content, createTime }),
      });
    }
    attempts.push(
      { path: memoPath + (attField ? '?updateMask=content,attachments' : '?updateMask=content'), method: 'PATCH', body: JSON.stringify(attField ? { content, attachments: attField } : { content }) },
      { path: memoPath, method: 'PATCH', body: JSON.stringify(attField ? { content, attachments: attField } : { content }) }
    );
    let ok = false;
    for (const a of attempts) {
      let res;
      try {
        res = await this.requestWithSurface(baseUrl, a.path, { method: a.method, headers, body: a.body });
      } catch {
        continue;
      }
      if (res.status >= 200 && res.status < 300) {
        const json = res.json as MemosWriteResponse | null;
        if (json && typeof json === 'object' && (json.name || (json.memo && json.memo.name))) { ok = true; break; }
      } else if (this.isMissingEndpoint(res.status)) {
        this.assertSurface(res.status);
      } else {
        this.lastWriteError = (res.text || '') + (res.status ? (' [HTTP ' + res.status + ']') : '');
      }
    }
    return ok;
  }

  /** Declaratively set the full attachment set for a memo (best-effort). */
  private async setMemoAttachments(baseUrl: string, memoIdTail: string, attachmentNames: string[]): Promise<void> {
    const body = JSON.stringify({ attachments: attachmentNames.map((n) => ({ name: n })) });
    const headers = { Authorization: 'Bearer ' + this.getAccessToken(), 'Content-Type': 'application/json' };
    const path = this.activePrefix() + '/memos/' + memoIdTail + '/attachments';
    try {
      await this.requestWithSurface(baseUrl, path, { method: 'PATCH', headers, body });
    } catch { /* best-effort */ }
  }

  // ---------------------------------------------------------------------
  // Marker migration: replace old markers with new ones in every .md under
  // EACH account's target folder. Markers are global, so the replacement spans
  // all accounts' folders (but never outside them). Preserves content between
  // the markers. Ignores the sync-days limit — every matching note is rewritten.
  // ---------------------------------------------------------------------
  async migrateMarkersInVault(
    oldPairs: { start: string; end: string }[],
    newStartInner: string,
    newEndInner: string
  ) {
    const newStart = buildStartTag(newStartInner);
    const newEnd = buildEndTag(newEndInner);

    // Collect the root folder of every account (enabled or not — a disabled
    // account still owns notes whose markers should migrate).
    const roots: string[] = [];
    for (const acc of this.settings.accounts) {
      const r = normalizePath((acc.targetFolder || '').trim());
      if (r && !roots.includes(r)) roots.push(r);
    }
    // Fallback: if no accounts configured, still migrate the default folder.
    if (roots.length === 0) roots.push(normalizePath('Memos'));

    // Gather files, de-duplicating ones reachable from overlapping roots.
    const seen = new Set<string>();
    const files: TFile[] = [];
    const walk = (folderPath: string) => {
      const folder = this.app.vault.getAbstractFileByPath(folderPath);
      if (!(folder instanceof TFolder)) return;
      for (const child of folder.children) {
        if (child instanceof TFile && child.extension === 'md') {
          if (!seen.has(child.path)) { seen.add(child.path); files.push(child); }
        } else if (child instanceof TFolder) {
          walk(child.path);
        }
      }
    };
    for (const root of roots) walk(root);

    let changed = 0;
    for (const file of files) {
      let text = await this.app.vault.read(file);
      let touched = false;
      for (const pair of oldPairs) {
        const s = buildStartTag(pair.start);
        const e = buildEndTag(pair.end);
        if (s === newStart && e === newEnd) continue; // already migrated
        if (!text.includes(s) || !text.includes(e)) continue;
        const regex = new RegExp(`${this.escapeRegex(s)}([\\s\\S]*?)${this.escapeRegex(e)}`, 'g');
        text = text.replace(regex, `${newStart}$1${newEnd}`);
        touched = true;
      }
      if (touched) {
        await this.app.vault.modify(file, text);
        changed++;
      }
    }
    new Notice(T.noticeMarkersUpdated(changed, roots.join(', ')));
  }
}

// ---------------------------------------------------------------------------
// Settings tab
// ---------------------------------------------------------------------------

class MemosSyncSettingTab extends PluginSettingTab {
  plugin: MemosSyncPlugin;
  /** In-tab navigation state: 'list' (overview) or an account detail page. */
  private view: { mode: 'list' } | { mode: 'edit'; draft: MemosAccount; isNew: boolean } = { mode: 'list' };
  /** Error sink for the account detail page (set by renderAccountPage). */
  private pageErrorEl: HTMLElement | null = null;

  constructor(app: App, plugin: MemosSyncPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  // -------------------------------------------------------------------------
  // Declarative settings API (Obsidian 1.13.0+). A single custom-render group
  // hosts the shared, view-switching renderer so the accounts list and the
  // account detail page work identically on 1.13+ and on the legacy display()
  // path. Global behaviour toggles stay declarative controls.
  // -------------------------------------------------------------------------
  getSettingDefinitions(): SettingDefinitionItem[] {
    if (this.view.mode === 'list') {
      return [
        {
          type: 'group',
          heading: T.accountSectionHeading,
          items: [
            { name: '', render: (setting) => { setting.settingEl.addClass('memos-sync-fullwidth'); this.renderList(setting.settingEl); } }
          ]
        },
        {
          type: 'group',
          heading: T.headBehavior,
          items: [
            { name: T.syncOnStartupName, desc: T.syncOnStartupDesc, control: { type: 'toggle', key: 'syncOnStartup' } },
            { name: T.startupDelayName, desc: T.startupDelayDesc, control: { type: 'number', key: 'startupSyncDelaySec', defaultValue: 3 } },
            { name: T.skipIfSyncedName, desc: T.skipIfSyncedDesc, control: { type: 'toggle', key: 'skipIfSyncedToday' } },
            { name: T.autoSyncName, desc: T.autoSyncDesc, control: { type: 'number', key: 'autoSyncInterval', defaultValue: 0 } },
            { name: T.debugLogName, desc: T.debugLogDesc, control: { type: 'toggle', key: 'debugLog' } }
          ]
        },
        // AI cleanup + maintenance use custom renderers so they look identical
        // on 1.13+ (declarative path) and on the legacy display() path.
        {
          type: 'group',
          heading: '',
          items: [
            { name: '', render: (setting) => { setting.settingEl.addClass('memos-sync-fullwidth'); this.renderAiSection(setting.settingEl); } }
          ]
        },
        {
          type: 'group',
          heading: '',
          items: [
            { name: '', render: (setting) => { setting.settingEl.addClass('memos-sync-fullwidth'); this.renderMaintenance(setting.settingEl); } }
          ]
        }
      ];
    }
    // Detail page: one full-width custom-render host.
    return [
      {
        type: 'group',
        heading: '',
        items: [
          { name: '', render: (setting) => { setting.settingEl.addClass('memos-sync-fullwidth'); this.renderAccountPage(setting.settingEl); } }
        ]
      }
    ];
  }

  getControlValue(key: string): unknown {
    const settings = this.plugin.settings as unknown as Record<string, unknown>;
    return settings[key];
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    const settings = this.plugin.settings as unknown as Record<string, unknown>;
    if (key === 'autoSyncInterval') {
      const n = typeof value === 'number' ? value : parseInt(String(value), 10);
      settings[key] = isNaN(n) || n < 0 ? 0 : Math.floor(n);
    } else {
      settings[key] = value;
    }
    await this.plugin.saveSettings();
  }

  // -------------------------------------------------------------------------
  // Imperative rendering — used on Obsidian < 1.13.0 (1.8.7+).
  // getSettingDefinitions() handles 1.13+; this fallback keeps 1.8.7–1.12 working.
  // -------------------------------------------------------------------------
  display(): void {
    this.renderLegacySettings();
  }

  /** Legacy (Obsidian < 1.13) imperative rendering — also used by refresh(). */
  private renderLegacySettings(): void {
    const { containerEl } = this;
    containerEl.empty();
    if (this.view.mode === 'list') {
      new Setting(containerEl).setName(T.accountSectionHeading).setHeading();
      const accountsHost = containerEl.createDiv();
      this.renderList(accountsHost);

      new Setting(containerEl).setName(T.headBehavior).setHeading();
      new Setting(containerEl)
        .setName(T.syncOnStartupName)
        .setDesc(T.syncOnStartupDesc)
        .addToggle((t) => t.setValue(this.plugin.settings.syncOnStartup)
          .onChange(async (v) => { this.plugin.settings.syncOnStartup = v; await this.plugin.saveSettings(); }));
      new Setting(containerEl)
        .setName(T.autoSyncName)
        .setDesc(T.autoSyncDesc)
        .addText((text) => text.setPlaceholder('0').setValue(String(this.plugin.settings.autoSyncInterval))
          .onChange(async (v) => {
            const p = parseInt(v, 10);
            this.plugin.settings.autoSyncInterval = isNaN(p) || p < 0 ? 0 : p;
            await this.plugin.saveSettings();
          }));
      new Setting(containerEl)
        .setName(T.debugLogName)
        .setDesc(T.debugLogDesc)
        .addToggle((t) => t.setValue(this.plugin.settings.debugLog)
          .onChange(async (v) => { this.plugin.settings.debugLog = v; await this.plugin.saveSettings(); }));
      new Setting(containerEl)
        .setName(T.startupDelayName)
        .setDesc(T.startupDelayDesc)
        .addText((text) => text.setPlaceholder('3').setValue(String(this.plugin.settings.startupSyncDelaySec))
          .onChange(async (v) => {
            const p = parseInt(v, 10);
            this.plugin.settings.startupSyncDelaySec = isNaN(p) || p < 0 ? 0 : p;
            await this.plugin.saveSettings();
          }));
      new Setting(containerEl)
        .setName(T.skipIfSyncedName)
        .setDesc(T.skipIfSyncedDesc)
        .addToggle((t) => t.setValue(this.plugin.settings.skipIfSyncedToday)
          .onChange(async (v) => { this.plugin.settings.skipIfSyncedToday = v; await this.plugin.saveSettings(); }));
      this.renderAiSection(containerEl);
      this.renderMaintenance(containerEl);
    } else {
      this.renderAccountPage(containerEl);
    }
  }

  /** Re-render whichever path this Obsidian version uses. */
  private refresh() {
    const tab = this as unknown as { update?: () => void };
    if (typeof tab.update === 'function') {
      tab.update();
    } else {
      this.renderLegacySettings();
    }
  }

  private goToList() {
    this.view = { mode: 'list' };
    this.refresh();
  }

  // -------------------------------------------------------------------------
  // LIST view: header controls + account cards + global markers.
  // -------------------------------------------------------------------------
  private renderList(host: HTMLElement) {
    host.empty();
    host.addClass('memos-sync-fullwidth');

    const addBtn = host.createEl('button', { text: '＋ ' + T.accountAddButton, cls: 'mod-cta' });
    addBtn.setCssStyles({ marginBottom: '12px' });
    addBtn.addEventListener('click', () => { this.openAccountPage(null); });

    const accounts = this.plugin.settings.accounts;
    if (accounts.length === 0) {
      const p = host.createEl('p', { cls: 'setting-item-description', text: T.accountEmptyHint });
      p.setCssStyles({ marginTop: '4px' });
    } else {
      for (const acc of accounts) {
        const card = host.createDiv({ cls: 'memos-sync-account-card' });
        card.setCssStyles({
          border: '1px solid var(--background-modifier-border)',
          borderRadius: '8px',
          padding: '12px',
          marginBottom: '10px',
          opacity: acc.enabled ? '1' : '0.6'
        });

        const header = card.createDiv();
        header.setCssStyles({ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' });
        const nameEl = header.createSpan({ text: acc.name });
        nameEl.setCssStyles({ fontWeight: '600', fontSize: '1.05em' });

        const enableWrap = header.createDiv();
        enableWrap.setCssStyles({ display: 'flex', alignItems: 'center', gap: '6px' });
        enableWrap.createSpan({ text: T.accountEnableLabel, cls: 'setting-item-description' });
        const toggle = enableWrap.createEl('input', { type: 'checkbox' });
        toggle.checked = acc.enabled;
        toggle.addEventListener('change', () => {
          acc.enabled = toggle.checked;
          void this.plugin.saveSettings().then(() => this.refresh());
        });

        const meta = card.createDiv({ cls: 'setting-item-description' });
        meta.setText(`URL: ${acc.primaryUrl || '—'}    |    ${T.targetFolderName}: ${acc.targetFolder || '—'}    |    ${T.attachmentsFolderName}: ${acc.attachmentsFolder || '—'}`);
        meta.setCssStyles({ marginTop: '6px' });

        const actions = card.createDiv();
        actions.setCssStyles({ display: 'flex', gap: '8px', marginTop: '8px' });
        const editBtn = actions.createEl('button', { text: T.accountEditButton });
        editBtn.addEventListener('click', () => { this.openAccountPage(acc); });
        const testBtn = actions.createEl('button', { text: T.testConnButton });
        const listStatus = card.createDiv({ cls: 'setting-item-description' });
        listStatus.setCssStyles({ marginTop: '6px', whiteSpace: 'normal', fontSize: '0.9em' });
        testBtn.addEventListener('click', () => {
          void (async () => {
            testBtn.disabled = true;
            listStatus.setText(T.testConnTesting);
            listStatus.removeClass('mod-warning');
            listStatus.removeClass('mod-success');
            try {
              const r = await this.plugin.testConnection(acc);
              listStatus.setText(r.message);
              listStatus.addClass(r.success ? 'mod-success' : 'mod-warning');
              if (r.success && acc.apiFlavorResolved) void this.plugin.saveSettings();
            } finally {
              testBtn.disabled = false;
            }
          })();
        });
        const delBtn = actions.createEl('button', { text: T.accountDeleteButton, cls: 'mod-warning' });
        delBtn.addEventListener('click', () => { void this.confirmDeleteAccount(acc); });
      }
    }

    // Global sync markers section (vertical, full width).
    const markerSetting = new Setting(host).setName(T.headMarkers).setHeading();
    markerSetting.settingEl.setCssStyles({ marginTop: '20px' });
    const markerHost = host.createDiv({ cls: 'memos-sync-marker-section' });
    this.renderGlobalMarkers(markerHost);
  }

  // -------------------------------------------------------------------------
  // DETAIL view: a full-page account editor (replaces the old modal) with a
  // back arrow in the header, mirroring native settings sub-pages.
  // -------------------------------------------------------------------------
  private openAccountPage(acc: MemosAccount | null) {
    const draft = acc ? { ...acc } : newAccount(this.suggestAccountName());
    this.view = { mode: 'edit', draft, isNew: acc === null };
    this.refresh();
  }

  private renderAccountPage(host: HTMLElement) {
    if (this.view.mode !== 'edit') return;
    const { draft, isNew } = this.view;
    host.empty();
    host.addClass('memos-sync-fullwidth');

    // Header: back arrow + title.
    const header = host.createDiv({ cls: 'memos-sync-page-header' });
    header.setCssStyles({ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px' });
    const back = header.createEl('button', { cls: 'clickable-icon', attr: { 'aria-label': T.accountBackButton } });
    back.setText('←');
    back.setCssStyles({ fontSize: '1.2em', lineHeight: '1' });
    back.addEventListener('click', () => { this.goToList(); });
    const titleSetting = new Setting(header).setName(isNew ? T.accountEditNewTitle : T.accountEditTitle(draft.name)).setHeading();
    titleSetting.settingEl.setCssStyles({ margin: '0', padding: '0', border: 'none', flex: '1' });

    const errorEl = host.createDiv();
    errorEl.setCssStyles({ color: 'var(--text-error)', marginBottom: '8px', minHeight: '1em' });
    this.pageErrorEl = errorEl;

    new Setting(host)
      .setName(T.accountFieldName)
      .setDesc(T.accountFieldNameDesc)
      .addText((text) => text.setValue(draft.name).onChange((v) => { draft.name = v; }));

    new Setting(host).setName(T.headServer).setHeading();
    new Setting(host)
      .setName(T.primaryUrlName).setDesc(T.primaryUrlDesc)
      .addText((text) => { text.setPlaceholder('https://memos.example.com').setValue(draft.primaryUrl).onChange((v) => { draft.primaryUrl = v; }); });
    new Setting(host)
      .setName(T.fallbackUrlName).setDesc(T.fallbackUrlDesc)
      .addText((text) => { text.setPlaceholder('http://127.0.0.1:5230').setValue(draft.fallbackUrl).onChange((v) => { draft.fallbackUrl = v; }); });
    new Setting(host)
      .setName(T.accessTokenName).setDesc(T.accessTokenDesc)
      .addText((text) => {
        text.inputEl.type = 'password';
        text.setPlaceholder('memos_pat_...').setValue(draft.accessToken).onChange((v) => { draft.accessToken = v; });
      });
    new Setting(host)
      .setName(T.apiFlavorName).setDesc(T.apiFlavorDesc)
      .addDropdown((dd) => {
        dd.addOption('auto', T.apiFlavorAuto);
        dd.addOption('modern', T.apiFlavorModern);
        dd.addOption('v1', T.apiFlavorV1);
        dd.setValue(draft.apiFlavor === 'modern' || draft.apiFlavor === 'v1' ? draft.apiFlavor : 'auto');
        dd.onChange((v) => {
          draft.apiFlavor = (v === 'modern' || v === 'v1') ? v : 'auto';
          // Switching version invalidates any cached auto-detection result.
          delete draft.apiFlavorResolved;
        });
      });

    // Test connection: probes the server (detecting the API version for 'auto')
    // and gets one memo, reporting the detected version + base URL. Uses the
    // form's CURRENT (possibly unsaved) values, so a URL/token edit can be tested
    // before saving.
    const connSetting = new Setting(host).setName(T.testConnName).setDesc(T.testConnDesc);
    const connStatus = connSetting.descEl.createDiv({ cls: 'memos-sync-conn-status' });
    connStatus.setCssStyles({ marginTop: '6px', whiteSpace: 'normal', fontSize: '0.9em' });
    let connBusy = false;
    connSetting.addButton((btn) => btn.setButtonText(T.testConnButton).onClick(async () => {
      if (connBusy) return;
      connBusy = true;
      btn.setButtonText(T.testConnTesting);
      connStatus.setText('');
      connStatus.removeClass('mod-warning');
      connStatus.removeClass('mod-success');
      try {
        // Snapshot the draft so testing never mutates the saved settings, but
        // DO let a successful 'auto' probe update the draft's cached surface.
        const probeAcc: MemosAccount = { ...draft, id: draft.id };
        const res = await this.plugin.testConnection(probeAcc);
        connStatus.setText(res.message);
        connStatus.addClass(res.success ? 'mod-success' : 'mod-warning');
        if (res.success && probeAcc.apiFlavorResolved) draft.apiFlavorResolved = probeAcc.apiFlavorResolved;
      } finally {
        connBusy = false;
        btn.setButtonText(T.testConnButton);
      }
    }));

    new Setting(host).setName(T.headStorage).setHeading();
    new Setting(host)
      .setName(T.targetFolderName).setDesc(T.targetFolderDesc)
      .addText((text) => {
        new FolderSuggest(this.app, text.inputEl);
        text.setPlaceholder('Memos').setValue(draft.targetFolder).onChange((v) => { draft.targetFolder = v; });
      });
    new Setting(host)
      .setName(T.dateFolderName).setDesc(T.dateFolderDesc)
      .addText((text) => text.setPlaceholder('YYYY/MM').setValue(draft.dateFolderFormat).onChange((v) => { draft.dateFolderFormat = v.trim(); }));
    new Setting(host)
      .setName(T.attachmentsFolderName).setDesc(T.attachmentsFolderDesc)
      .addText((text) => {
        new FolderSuggest(this.app, text.inputEl);
        text.setPlaceholder('Attachments').setValue(draft.attachmentsFolder).onChange((v) => { draft.attachmentsFolder = v; });
      });
    new Setting(host)
      .setName(T.downloadAttachmentsName).setDesc(T.downloadAttachmentsDesc)
      .addToggle((t) => t.setValue(draft.downloadAttachments).onChange((v) => { draft.downloadAttachments = v; }));
    new Setting(host)
      .setName(T.pushAttachmentsName).setDesc(T.pushAttachmentsDesc)
      .addToggle((t) => t.setValue(draft.pushAttachments).onChange((v) => { draft.pushAttachments = v; }));

    new Setting(host).setName(T.headBehavior).setHeading();
    new Setting(host)
      .setName(T.syncDaysName).setDesc(T.syncDaysDesc)
      .addText((text) => text.setPlaceholder('30').setValue(String(draft.syncDaysLimit))
        .onChange((v) => {
          const p = parseInt(v, 10);
          draft.syncDaysLimit = isNaN(p) || p < 0 ? 0 : p;
        }));

    new Setting(host).setName(T.headFilters).setHeading();
    new Setting(host)
      .setName(T.includeTagsName).setDesc(T.includeTagsDesc)
      .addText((text) => text.setPlaceholder('work, life').setValue(draft.includeTags || '').onChange((v) => { draft.includeTags = v; }));
    new Setting(host)
      .setName(T.excludeTagsName).setDesc(T.excludeTagsDesc)
      .addText((text) => text.setPlaceholder('spam, private').setValue(draft.excludeTags || '').onChange((v) => { draft.excludeTags = v; }));
    new Setting(host)
      .setName(T.skipArchivedName).setDesc(T.skipArchivedDesc)
      .addToggle((tt) => tt.setValue(draft.skipArchivedMemos).onChange((v) => { draft.skipArchivedMemos = v; }));
    const buttons = host.createDiv({ cls: 'modal-button-container' });
    buttons.setCssStyles({ marginTop: '12px' });
    buttons.createEl('button', { text: T.accountCancelButton })
      .addEventListener('click', () => { this.goToList(); });
    buttons.createEl('button', { text: T.accountSaveButton, cls: 'mod-cta' })
      .addEventListener('click', () => { void this.commitAccountPage(); });
  }

  private async commitAccountPage() {
    if (this.view.mode !== 'edit' || !this.pageErrorEl) return;
    const { draft, isNew } = this.view;
    const err = validateAccountDraft(this.plugin, draft, isNew);
    if (err) { this.pageErrorEl.setText(err); return; }
    const saved: MemosAccount = { ...draft };
    if (!isNew) {
      const idx = this.plugin.settings.accounts.findIndex((a) => a.id === saved.id);
      if (idx >= 0) this.plugin.settings.accounts[idx] = saved;
    } else {
      this.plugin.settings.accounts.push(saved);
    }
    await this.plugin.saveSettings();
    new Notice(T.accountSaved(saved.name));
    this.goToList();
  }

  private renderGlobalMarkers(host: HTMLElement) {
    const hint = host.createEl('p', { cls: 'setting-item-description', text: T.markersHint });
    hint.setCssStyles({ marginBottom: '8px', whiteSpace: 'normal' });
    this.renderMarkerInput(new Setting(host).setName(T.startMarkerName).setDesc(T.startMarkerDesc), 'start');
    this.renderMarkerInput(new Setting(host).setName(T.endMarkerName).setDesc(T.endMarkerDesc), 'end');
    new Setting(host)
      .setName(T.resetMarkersName)
      .setDesc(T.resetMarkersDesc)
      .addButton((btn) => btn.setButtonText(T.resetButton).onClick(() => { void this.resetMarkers(); }));
  }

  /** F10: AI cleanup settings section (imperative; used on the display() path). */
  private renderAiSection(host: HTMLElement) {
    host.empty();
    new Setting(host).setName(T.aiSectionName).setHeading();
    const ai = this.plugin.settings.ai;

    new Setting(host)
      .setName(T.aiEnabledName).setDesc(T.aiEnabledDesc)
      .addToggle((tt) => tt.setValue(ai.enabled).onChange(async (v) => { ai.enabled = v; await this.plugin.saveSettings(); this.refresh(); }));

    if (!ai.enabled) {
      const hint = host.createEl('p', { cls: 'setting-item-description', text: T.aiDisabledHint });
      hint.setCssStyles({ whiteSpace: 'normal' });
      return;
    }

    const defaults: Record<AiProvider, string> = {
      lmstudio: 'http://localhost:1234',
      deepseek: 'https://api.deepseek.com',
      openai: 'https://api.openai.com',
      custom: '',
    };

    new Setting(host)
      .setName(T.aiProviderName).setDesc(T.aiProviderDesc)
      .addDropdown((dd) => {
        dd.addOption('openai', 'OpenAI');
        dd.addOption('deepseek', 'DeepSeek');
        dd.addOption('lmstudio', 'LM Studio');
        dd.addOption('custom', T.aiProviderCustom);
        dd.setValue(ai.provider);
        dd.onChange(async (v) => {
          const prev = defaults[ai.provider];
          ai.provider = v as AiProvider;
          // Auto-fill the base URL when empty or still the previous provider's default.
          const cur = (ai.apiBaseUrl || '').trim();
          if (!cur || cur === prev) ai.apiBaseUrl = defaults[ai.provider];
          await this.plugin.saveSettings();
          this.refresh();
        });
      });

    new Setting(host)
      .setName(T.aiBaseUrlName).setDesc(T.aiBaseUrlDesc)
      .addText((text) => text.setPlaceholder(defaults[ai.provider] || 'https://api.openai.com').setValue(ai.apiBaseUrl).onChange(async (v) => { ai.apiBaseUrl = v.trim(); await this.plugin.saveSettings(); }));

    new Setting(host)
      .setName(T.aiKeyName).setDesc(T.aiKeyDesc)
      .addText((text) => { text.inputEl.type = 'password'; text.setPlaceholder('sk-...').setValue(ai.apiKey).onChange(async (v) => { ai.apiKey = v.trim(); await this.plugin.saveSettings(); }); });

    // Model row: text input backed by a datalist filled from "Fetch models".
    const modelSetting = new Setting(host).setName(T.aiModelName).setDesc(T.aiModelDesc);
    modelSetting.addButton((btn) => btn.setButtonText(T.aiFetchModelsButton).onClick(async () => {
      btn.setDisabled(true);
      btn.setButtonText(T.aiFetching);
      try {
        const r = await this.plugin.fetchAiModels();
        if (r.success) {
          aiFetchedModels = r.models;
          // Let the user pick a model from a list (popup) instead of only a count.
          new ModelPickModal(this.app, r.models, ai.modelName, (picked) => {
            if (picked) { ai.modelName = picked; void this.plugin.saveSettings().then(() => this.refresh()); }
            else this.refresh();
          }).open();
        } else {
          new Notice(T.aiFetchModelsFailed(r.message || ''));
        }
      } finally { btn.setDisabled(false); btn.setButtonText(T.aiFetchModelsButton); }
    }));
    modelSetting.addText((text) => {
      const listId = 'memos-sync-ai-models';
      text.setPlaceholder('gpt-4o-mini').setValue(ai.modelName).onChange(async (v) => { ai.modelName = v.trim(); await this.plugin.saveSettings(); });
      text.inputEl.setAttr('list', listId);
      const dl = modelSetting.controlEl.createEl('datalist', { attr: { id: listId } });
      for (const m of aiFetchedModels) dl.createEl('option', { attr: { value: m } });
    });

    // Test connection row with inline status.
    const testSetting = new Setting(host).setName(T.aiTestName).setDesc(T.aiTestDesc);
    const status = testSetting.descEl.createDiv({ cls: 'memos-sync-ai-status' });
    status.setCssStyles({ marginTop: '6px', whiteSpace: 'normal', fontSize: '0.9em' });
    testSetting.addButton((btn) => btn.setButtonText(T.aiTestButton).onClick(async () => {
      btn.setDisabled(true);
      btn.setButtonText(T.aiTesting);
      status.setText('');
      status.removeClass('mod-warning'); status.removeClass('mod-success');
      try {
        const r = await this.plugin.testAi();
        status.setText(r.message);
        status.addClass(r.success ? 'mod-success' : 'mod-warning');
      } finally { btn.setDisabled(false); btn.setButtonText(T.aiTestButton); }
    }));

    // (The old auto-summary / auto-tags toggles are gone: AI is now manual —
    // the task kind (polish / tags / both) is chosen per-run in the prompt.)
    const lang: 'zh' | 'en' = LANG === 'zh' ? 'zh' : 'en';
    const makePromptArea = (
      name: string, desc: string,
      get: () => string, set: (v: string) => void,
      defaultFor: () => string,
    ) => {
      const setting = new Setting(host).setName(name).setDesc(desc);
      let taComp: TextAreaComponent | null = null;
      setting.addTextArea((a) => {
        taComp = a;
        a.setValue(get() || defaultFor());
        a.inputEl.rows = 6;
        a.onChange(async (v) => {
          const text = v.trim();
          // Store '' when it equals the built-in default (so the default stays visible/live).
          set(text === defaultFor().trim() ? '' : v);
          await this.plugin.saveSettings();
        });
      });
      setting.addButton((b) => b.setButtonText(T.aiResetPromptButton).onClick(async () => {
        set(''); await this.plugin.saveSettings(); taComp?.setValue(defaultFor());
      }));
      if (!get()) setting.descEl.createDiv({ cls: 'setting-item-description', text: T.aiPromptDefaultNote });
      return setting;
    };
    makePromptArea(T.aiPolishPromptName, T.aiPolishPromptDesc,
      () => ai.polishPrompt, (v) => { ai.polishPrompt = v; },
      () => defaultAiTaskPrompt('polish', lang));
    makePromptArea(T.aiTagsPromptName, T.aiTagsPromptDesc,
      () => ai.tagsPrompt, (v) => { ai.tagsPrompt = v; },
      () => defaultAiTaskPrompt('tags', lang));
  }

  /** F12: maintenance — open conflict backups, clean old backups, clear ignore list. */
  private renderMaintenance(host: HTMLElement) {
    host.empty();
    new Setting(host).setName(T.maintenanceName).setHeading();
    let ignoredCount = 0;
    new Setting(host)
      .setName(T.openConflictsName).setDesc(T.openConflictsDesc)
      .addButton((btn) => btn.setButtonText(T.openButton).onClick(() => {
        const dirs = this.conflictDirs();
        if (dirs.length === 0) { new Notice(T.noConflictsFound); return; }
        const full = (this.app.vault.adapter as unknown as { getFullPath?: (p: string) => string }).getFullPath;
        void (async () => {
          try {
            const anyWin = window as unknown as { require?: (m: string) => { shell?: { openPath?: (p: string) => Promise<void> } } };
            const electron = anyWin.require ? anyWin.require('electron') : null;
            const p0 = typeof full === 'function' ? full.call(this.app.vault.adapter, dirs[0]) : dirs[0];
            if (electron?.shell?.openPath) await electron.shell.openPath(p0);
            else new Notice(dirs[0]);
          } catch { new Notice(dirs[0]); }
        })();
      }));
    new Setting(host)
      .setName(T.cleanBackupsName).setDesc(T.cleanBackupsDesc)
      .addButton((btn) => btn.setButtonText(T.cleanBackupsButton).onClick(async () => {
        const days = this.plugin.settings.cleanupBackupsDays;
        const n = await this.cleanBackups(days);
        new Notice(T.cleanBackupsDone(n));
      }));
    const clearSetting = new Setting(host)
      .setName(T.clearIgnoredName).setDesc(T.clearIgnoredDesc(ignoredCount))
      // NOTE: keep setWarning() — its replacement is @since 1.13.0, newer than
      // our minAppVersion 1.8.7 (obsidianmd/no-unsupported-api would error).
      // The deprecation recommendation is acceptable while minAppVersion stays.
      .addButton((btn) => btn.setButtonText(T.clearIgnoredButton).setWarning().onClick(async () => {
        await this.plugin.clearIgnoredAll();
        new Notice(T.clearIgnoredDone);
        this.refresh();
      }));
    // Fill the ignored count asynchronously (each account's state lives in its sidecar).
    void this.plugin.countIgnoredAll().then((n) => {
      ignoredCount = n;
      clearSetting.setDesc(T.clearIgnoredDesc(n));
    });
  }

  /** All existing _conflicts folders under any account's targetFolder. */
  private conflictDirs(): string[] {
    const dirs: string[] = [];
    const roots = new Set<string>();
    for (const acc of this.plugin.settings.accounts) {
      const r = (acc.targetFolder || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
      if (r) roots.add(r);
    }
    for (const root of roots) {
      const stack = [root];
      while (stack.length) {
        const cur = stack.pop() as string;
        const folder = this.app.vault.getAbstractFileByPath(cur);
        const children = (folder as unknown as { children?: Array<{ path: string; children?: unknown[] }> })?.children;
        if (!Array.isArray(children)) continue;
        for (const ch of children) {
          if (Array.isArray((ch as { children?: unknown[] }).children)) {
            if (ch.path && /\/_conflicts$/.test(ch.path)) dirs.push(ch.path);
            stack.push(ch.path);
          }
        }
      }
    }
    return Array.from(new Set(dirs));
  }

  /** Delete conflict backup files older than `days` (0 = all). Returns count removed. */
  private async cleanBackups(days: number): Promise<number> {
    const cutoff = days > 0 ? Date.now() - days * 86400 * 1000 : Infinity;
    let removed = 0;
    const files = this.app.vault.getMarkdownFiles ? this.app.vault.getMarkdownFiles() : this.app.vault.getFiles();
    for (const f of files) {
      if (!/\/_conflicts\//.test(f.path)) continue;
      const isOld = days <= 0 ? true : (f.stat ? f.stat.mtime < cutoff : false);
      if (!isOld) continue;
      try { await this.app.fileManager.trashFile(f); removed++; } catch { /* ignore */ }
    }
    return removed;
  }

  /** Render a marker text input row (shared by declarative and legacy paths). */
  private renderMarkerInput(setting: Setting, kind: 'start' | 'end') {
    const errorEl = setting.descEl.createDiv();
    errorEl.setCssStyles({ color: 'var(--text-error)', fontSize: '0.85em' });
    setting.addText((text) => {
      text.setPlaceholder(kind === 'start' ? DEFAULT_START_MARKER : DEFAULT_END_MARKER)
        .setValue(kind === 'start' ? this.plugin.settings.startMarker : this.plugin.settings.endMarker);
      this.wireMarkerInput(
        kind, errorEl,
        () => kind === 'start' ? this.plugin.settings.endMarker : this.plugin.settings.startMarker,
        (value) => this.applyMarkerChange(
          this.plugin.settings.startMarker, this.plugin.settings.endMarker,
          kind === 'start' ? value : this.plugin.settings.startMarker,
          kind === 'end' ? value : this.plugin.settings.endMarker
        ),
        text.inputEl
      );
    });
  }

  /** Shared marker input wiring: validate + commit on blur/Enter. */
  private wireMarkerInput(
    kind: 'start' | 'end',
    errorEl: HTMLElement,
    getOther: () => string,
    commit: (value: string) => Promise<void>,
    inputEl: HTMLInputElement
  ) {
    let lastValid = inputEl.value;
    const doValidate = () => {
      const v = inputEl.value.trim();
      const err = validateMarker(v, kind, getOther());
      errorEl.setText(err || '');
      return { v, err };
    };
    inputEl.addEventListener('input', () => { doValidate(); });
    inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); inputEl.blur(); }
    });
    inputEl.addEventListener('blur', () => {
      void (async () => {
        const { v, err } = doValidate();
        if (err) {
          inputEl.value = lastValid;
          errorEl.setText(err);
          return;
        }
        if (kind === 'start' && v === this.plugin.settings.startMarker) return;
        if (kind === 'end' && v === this.plugin.settings.endMarker) return;
        lastValid = v;
        await commit(v);
        inputEl.value = kind === 'start' ? this.plugin.settings.startMarker : this.plugin.settings.endMarker;
        lastValid = inputEl.value;
      })();
    });
  }

  private async resetMarkers() {
    if (this.plugin.settings.startMarker === DEFAULT_START_MARKER && this.plugin.settings.endMarker === DEFAULT_END_MARKER) return;
    await this.applyMarkerChange(
      this.plugin.settings.startMarker, this.plugin.settings.endMarker,
      DEFAULT_START_MARKER, DEFAULT_END_MARKER
    );
    this.refresh();
  }

  /**
   * Persist a new global start/end marker pair AFTER the user confirms a bulk
   * rewrite of existing notes. On cancel the persisted values stay at the old
   * ones and the tab re-renders to restore the input fields.
   */
  private async applyMarkerChange(oldStart: string, oldEnd: string, newStart: string, newEnd: string) {
    const err = validateMarker(newStart, 'start', newEnd) || validateMarker(newEnd, 'end', newStart);
    if (err) { new Notice(T.noticeInvalidMarker(err)); return; }

    const folders = this.plugin.settings.accounts
      .map((a) => (a.targetFolder || '').trim())
      .filter((f) => f.length > 0);
    const folderLabel = folders.length > 0 ? folders.join(', ') : 'Memos';
    const proceed = await new Promise<boolean>((resolve) => {
      new MarkerChangeModal(
        this.app, folderLabel,
        () => resolve(true),
        () => resolve(false)
      ).open();
    });

    if (!proceed) {
      new Notice(T.noticeMarkerCancelled);
      this.refresh();
      return;
    }

    // Persist first, then rewrite existing files using the OLD markers as source.
    // Include the legacy default markers so notes created before this feature
    // are migrated too.
    const pairs: { start: string; end: string }[] = [{ start: oldStart, end: oldEnd }];
    if (oldStart !== LEGACY_START_MARKER || oldEnd !== LEGACY_END_MARKER) {
      pairs.push({ start: LEGACY_START_MARKER, end: LEGACY_END_MARKER });
    }
    this.plugin.settings.startMarker = newStart;
    this.plugin.settings.endMarker = newEnd;
    await this.plugin.saveSettings();

    try {
      await this.plugin.migrateMarkersInVault(pairs, newStart, newEnd);
    } catch (e) {
      new Notice(T.noticeMigrationFailed(e instanceof Error ? e.message : String(e)));
    }
    this.refresh();
  }

  // -------------------------------------------------------------------------
  private suggestAccountName(): string {
    const base = T.defaultAccountName;
    const used = new Set(this.plugin.settings.accounts.map((a) => a.name.toLowerCase()));
    if (!used.has(base.toLowerCase())) return base;
    let i = 2;
    while (used.has(`${base} ${i}`.toLowerCase())) i++;
    return `${base} ${i}`;
  }

  private async confirmDeleteAccount(acc: MemosAccount) {
    const ok = await new Promise<boolean>((resolve) => {
      new ConfirmModal(this.app, T.accountDeleteTitle, T.accountDeleteBody(acc.name), T.accountDeleteOk, T.accountDeleteCancel, resolve).open();
    });
    if (!ok) return;
    // Remove from settings.
    this.plugin.settings.accounts = this.plugin.settings.accounts.filter((a) => a.id !== acc.id);
    await this.plugin.saveSettings();
    // Best-effort: delete the per-account attachment map and keychain secret.
    try {
      const mapPath = this.plugin['attachmentMapFile'](acc.id);
      if (await this.app.vault.adapter.exists(mapPath)) await this.app.vault.adapter.remove(mapPath);
    } catch { /* ignore */ }
    try {
      const secretStorage = (this.app as unknown as {
        secretStorage?: { deleteSecret(id: string): void };
      }).secretStorage;
      if (secretStorage && typeof secretStorage.deleteSecret === 'function' && acc.accessToken) {
        secretStorage.deleteSecret(acc.accessToken);
      }
    } catch { /* ignore */ }
    new Notice(T.accountDeleted(acc.name));
    this.refresh();
  }
}

/**
 * Validate an account draft against the other accounts. Returns an error string
 * (already localised) or '' when valid. Rules:
 *  - name non-empty and unique (case-insensitive, trimmed)
 *  - targetFolder non-empty and not equal to another account's targetFolder
 *  - attachmentsFolder not equal to another account's targetFolder or attachmentsFolder
 */


function validateAccountDraft(plugin: MemosSyncPlugin, draft: MemosAccount, _isNew: boolean): string {
  const name = (draft.name || '').trim();
  if (!name) return T.errAccountNameEmpty;
  const others = plugin.settings.accounts.filter((a) => a.id !== draft.id);
  if (others.some((a) => a.name.trim().toLowerCase() === name.toLowerCase())) {
    return T.errAccountNameDup(name);
  }
  const targetFolder = (draft.targetFolder || '').trim();
  if (!targetFolder) return T.errAccountFolderEmpty;
  const tKey = normalizeFolderKey(targetFolder);
  const aKey = normalizeFolderKey(draft.attachmentsFolder);

  for (const other of others) {
    const oTarget = normalizeFolderKey(other.targetFolder);
    const oAttach = normalizeFolderKey(other.attachmentsFolder);
    if (tKey && tKey === oTarget) return T.errAccountFolderDup(targetFolder, other.name);
    if (aKey && aKey === oTarget) return T.errAccountAttachDup(draft.attachmentsFolder, other.name);
    if (aKey && aKey === oAttach) return T.errAccountAttachDup(draft.attachmentsFolder, other.name);
    if (tKey && tKey === oAttach) return T.errAccountFolderDup(targetFolder, other.name);
  }
  return '';
}

