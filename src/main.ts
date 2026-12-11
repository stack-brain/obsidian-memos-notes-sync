import {
  App, Plugin, PluginSettingTab, Setting, Notice, Modal,
  requestUrl, normalizePath, TFolder, TFile, AbstractInputSuggest,
  getLanguage, MarkdownView, SettingDefinitionItem
} from 'obsidian';

import {
  buildStartTag, buildEndTag, escapeRegex as coreEscapeRegex, formatDateTemplate,
  toRfc3339 as coreToRfc3339, entryCreateSeconds as coreEntryCreateSeconds, entryTimeHHMM as coreEntryTimeHHMM,
  decodeEntities as coreDecodeEntities, mapOutsideCode as coreMapOutsideCode,
  decodeMemosHtml as coreDecodeMemosHtml, encodeBlankLinesForMemos as coreEncodeBlankLinesForMemos,
  parseSyncEntries, stripEntryTimePrefix, idComment as coreIdComment, attComment as coreAttComment,
  startsWithCodeFence as coreStartsWithCodeFence, renderEntry as coreRenderEntry,
  buildMemoBlock as coreBuildMemoBlock, memoIdFromName, normalizeFolderKey, validateMarkerCode, apiPrefixFor, attachmentContentKey,
  localAttachmentName, relNoteLink as coreRelNoteLink, findLocalAttachments as coreFindLocalAttachments,
  rebuildImage as coreRebuildImage, imageAlt as coreImageAlt, guessMimeType as coreGuessMimeType,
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
  noticeSyncing: string;
  noticeNoMemosRange: string;
  noticeSyncComplete: (n: number) => string;
  noticeSyncFailed: (e: string) => string;
  noticePulling: (name: string) => string;
  noticePullNoMemos: (name: string) => string;
  noticeNoServerMemos: string;
  noticeMissingConfig: string;
  noticeAuthFailed: (status: number) => string;
  noticePulled: (n: number, name: string) => string;
  noticePullFailed: (e: string) => string;
  noticeNoBlock: string;
  noticeNoEntries: string;
  noticeNothingNew: (skipped: number, remoteCount: number) => string;
  noticePushed: (created: number, updated: number, name: string, skipped: number) => string;
  noticePushFailed: (e: string) => string;
  noticeNoSelection: string;
  confirmSelectionTitle: string;
  confirmSelectionBody: (name: string) => string;
  confirmSelectionOk: string;
  confirmSelectionCancel: string;
  noticeSelectionCancelled: string;
  noticeAttachmentDiag: (found: number, resolved: number, moved: number, uploaded: number, failed: number) => string;
  noticeEmptyNote: string;
  noticePushedSelection: (name: string) => string;
  noticeWrappedFile: (name: string) => string;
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
  noticeBusyLater: (name: string) => string;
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
  diagBtnActive: string;
}

const EN: I18n = {
  ribbonSync: 'Sync Memos',
  cmdSyncNow: 'Sync Memos now',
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
  noticeSyncing: 'Syncing Memos...',
  noticeNoMemosRange: 'No Memos found within the selected time range.',
  noticeSyncComplete: (n) => `Memos sync complete (${n} items).`,
  noticeSyncFailed: (e) => `Memos sync failed: ${e}`,
  noticePulling: (name) => `Pulling ${name}...`,
  noticePullNoMemos: (name) => `No Memos found for ${name} (with current folder format).`,
  noticeNoServerMemos: 'The server returned 0 Memos: either the account has no Memos, or the access token is invalid.',
  noticeMissingConfig: 'Please set your Memos server URL and Access token in the plugin settings first.',
  noticeAuthFailed: (status) => `Authentication failed (HTTP ${status}). The Access token is invalid, expired, or lacks permission — please check "Access token" in the plugin settings.`,
  noticePulled: (n, name) => `Pulled ${n} day(s) into ${name}.`,
  noticePullFailed: (e) => `Pull failed: ${e}`,
  noticeNoBlock: 'No sync block found in this file.',
  noticeNoEntries: 'No entries to push.',
  noticeNothingNew: (skipped, remoteCount) => `Nothing new to push (${skipped} existing entries skipped; ${remoteCount} memos on server).`,
  noticePushed: (created, updated, name, skipped) => `Pushed from ${name}: ${created} new, ${updated} updated${skipped ? `, ${skipped} skipped` : ''}.`,
  noticePushFailed: (e) => `Push failed: ${e}`,
  noticeNoSelection: 'Select some text first, or use "push this file" to sync the whole note.',
  confirmSelectionTitle: 'Push selection to a new Memo?',
  confirmSelectionBody: (name) => `"${name}" already contains synced content (a %%memos-id%% marker).\nPushing only the selection will create a NEW Memo. Continue?`,
  confirmSelectionOk: 'Push selection as new Memo',
  confirmSelectionCancel: 'Cancel',
  noticeSelectionCancelled: 'Selection push cancelled.',
  noticeAttachmentDiag: (found, resolved, moved, uploaded, failed) => `Attachments: found ${found}, resolved ${resolved}, moved ${moved}, uploaded ${uploaded}, failed ${failed}.`,
  noticeEmptyNote: 'Nothing to push: the note body is empty after skipping metadata.',
  noticePushedSelection: (name) => `Pushed the selected text from ${name}.`,
  noticeWrappedFile: (name) => `Wrapped ${name} in sync markers and pushed it.`,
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
  noticeBusyLater: (name) => `[${name}] Another sync is running, please try again shortly.`,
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
  diagBtnActive: 'Run'
};

const ZH: I18n = {
  ribbonSync: '同步 Memos',
  cmdSyncNow: '立即同步 Memos',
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
  noticeSyncing: '正在同步 Memos…',
  noticeNoMemosRange: '所选时间范围内未找到 Memos。',
  noticeSyncComplete: (n) => `Memos 同步完成（${n} 条）。`,
  noticeSyncFailed: (e) => `Memos 同步失败：${e}`,
  noticePulling: (name) => `正在拉取 ${name}…`,
  noticePullNoMemos: (name) => `未找到 ${name} 对应的 Memos（按当前目录格式）。`,
  noticeNoServerMemos: '服务器返回 0 条 Memos：可能账号里没有 Memo，也可能访问令牌无效。',
  noticeMissingConfig: '请先在插件设置中填写 Memos 服务器地址与访问令牌。',
  noticeAuthFailed: (status) => `鉴权失败（HTTP ${status}）。访问令牌无效、已过期或无权限——请检查插件设置中的「访问令牌」。`,
  noticePulled: (n, name) => `已拉取 ${n} 天内容到 ${name}。`,
  noticePullFailed: (e) => `拉取失败：${e}`,
  noticeNoBlock: '该文件中未找到同步区块。',
  noticeNoEntries: '没有可推送的条目。',
  noticeNothingNew: (skipped, remoteCount) => `没有新内容可推送（已跳过 ${skipped} 条已存在条目；服务器共 ${remoteCount} 条）。`,
  noticePushed: (created, updated, name, skipped) => `已同步 ${name}：新增 ${created} 条、更新 ${updated} 条${skipped ? `（跳过 ${skipped} 条）` : ''}。`,
  noticePushFailed: (e) => `推送失败：${e}`,
  noticeNoSelection: '请先选中一段文字，或用「推送当前文件」同步整篇笔记。',
  confirmSelectionTitle: '将选中内容推送为新的 Memo？',
  confirmSelectionBody: (name) => `「${name}」已包含同步内容（存在 %%memos-id%% 标识）。\n只推送选中部分会新建一条 Memo。是否继续？`,
  confirmSelectionOk: '推送选中内容（新建 Memo）',
  confirmSelectionCancel: '取消',
  noticeSelectionCancelled: '已取消推送选中内容。',
  noticeAttachmentDiag: (found, resolved, moved, uploaded, failed) => `附件：识别 ${found}，定位 ${resolved}，移动 ${moved}，上传 ${uploaded}，失败 ${failed}。`,
  noticeEmptyNote: '没有可推送的内容：跳过元数据后正文为空。',
  noticePushedSelection: (name) => `已推送 ${name} 中选中的内容。`,
  noticeWrappedFile: (name) => `已将 ${name} 全文用同步标记包裹并推送。`,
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
  noticeBusyLater: (name) => `【${name}】有任务正在运行，请稍后再试。`,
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
  diagBtnActive: '执行'
};

const LANG: Lang = detectLang();
const T: I18n = LANG === 'zh' ? ZH : EN;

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
  debugLog: false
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
        await this.syncMemos(true);
      }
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

    if (this.settings.syncOnStartup) {
      window.setTimeout(() => { void this.syncAllAccounts(); }, 4000);
    }
    this.setupAutoSyncInterval();
  }

  onunload() {
    if (this.intervalId !== null) window.clearInterval(this.intervalId);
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
        schemaVersion: 2,
        accounts: rawAccounts.map((a) => this.normalizeAccount(a as Partial<MemosAccount>)),
        startMarker: globalStart,
        endMarker: globalEnd,
        syncOnStartup: typeof raw.syncOnStartup === 'boolean' ? raw.syncOnStartup : DEFAULT_SETTINGS.syncOnStartup,
        autoSyncInterval: typeof raw.autoSyncInterval === 'number' ? raw.autoSyncInterval : DEFAULT_SETTINGS.autoSyncInterval,
        debugLog: typeof raw.debugLog === 'boolean' ? raw.debugLog : DEFAULT_SETTINGS.debugLog
      };
    }
    // Ensure a projection exists so code touching this.active never sees undefined.
    this.active = this.settings.accounts[0] || newAccount(T.defaultAccountName);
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
    this.active = acc;
    await this.loadAttachmentMap(acc.id);
    // Persist the (possibly swapped) map back under the account that owned it
    // before we switch away is handled by callers writing via persistAttachmentMap.
    try {
      return await task();
    } finally {
      this.active = prevActive;
      this.attachmentByPath = prevByPath;
      this.attachmentByNameSize = prevByNameSize;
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

  /** True while any queued/running operation exists. */
  isBusy(): boolean { return this.isSyncing || this.pendingQueue.length > 0; }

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
    new Notice('【' + acc.name + '】诊断（当前 API 版本=' + flavorLabel + '）：\n' + summary, 20000);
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

  async downloadAttachment(baseUrl: string, item: MemoAttachment): Promise<string> {
    const name = item.name || '';
    const filename = item.filename || 'attachment.bin';
    const resId = name.includes('/') ? name.split('/').pop() || 'file' : 'file';
    const safeName = `memos_${resId}_${filename}`;
    const targetPath = normalizePath(`${this.active.attachmentsFolder}/${safeName}`);

    if (this.app.vault.getAbstractFileByPath(targetPath)) return `![[${safeName}]]`;

    await this.ensureFolder(this.active.attachmentsFolder);
    const headers = { Authorization: `Bearer ${this.getAccessToken()}` };
    const encoded = encodeURIComponent(filename);
    const candidates = [
      `${baseUrl}/file/${name}/${encoded}`,
      `${baseUrl}/api/file/${name}/${encoded}`,
      `${baseUrl}/o/r/${resId}/${encoded}`
    ];

    for (const url of candidates) {
      try {
        const res = await this.apiRequest({ url, method: 'GET', headers });
        if (res.status >= 200 && res.status < 300 && res.arrayBuffer) {
          await this.app.vault.createBinary(targetPath, res.arrayBuffer);
          return `![[${safeName}]]`;
        }
      } catch {
        continue;
      }
    }
    return '';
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
        new Notice(`附件处理异常：识别 ${stats.found}，上传 ${stats.uploaded}，复用 ${stats.reused}，失败 ${stats.failed}` + (this.lastUploadError ? ` | ${this.lastUploadError}` : ""), 10000);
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

  /**
   * Upsert the sync block into the note at filePath. Preserves any user
   * content outside the markers. Returns true when the file was written.
   */
  async upsertNoteBlock(filePath: string, dateStr: string, wrappedBlock: string): Promise<boolean> {
    const existing = this.app.vault.getAbstractFileByPath(filePath);
    const startTag = this.startTag;
    const endTag = this.endTag;

    if (!existing) {
      await this.ensureFolder(filePath.substring(0, filePath.lastIndexOf('/')));
      await this.app.vault.create(filePath, `# ${dateStr}\n\n${wrappedBlock}\n`);
      return true;
    }
    if (!(existing instanceof TFile)) return false;

    const oldText = await this.app.vault.read(existing);
    if (oldText.includes(startTag) && oldText.includes(endTag)) {
      const regex = new RegExp(`${this.escapeRegex(startTag)}[\\s\\S]*?${this.escapeRegex(endTag)}`, 'g');
      const newText = oldText.replace(regex, wrappedBlock);
      if (newText !== oldText) { await this.app.vault.modify(existing, newText); return true; }
      return false;
    }
    await this.app.vault.modify(existing, `${oldText.trimEnd()}\n\n${wrappedBlock}\n`);
    return true;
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

  /** Decode a single run of prose (no code context). `&amp;` last to avoid double-decoding. */
  private decodeEntities(s: string): string {
    return coreDecodeEntities(s);
  }

  /**
   * Apply `fn` to every segment of `text` that is NOT inside a fenced code
   * block, an indented code block, or an inline code span. Code segments are
   * passed through untouched. Line-based for fenced/indented blocks, then a
   * backtick-run scan for inline spans within the remaining prose.
   */
  private mapOutsideCode(text: string, fn: (s: string) => string): string {
    return coreMapOutsideCode(text, fn);
  }

  /** Decode prose while leaving inline code spans (backtick runs) untouched. */
  private mapOutsideInlineCode(line: string, fn: (s: string) => string): string {
    // Split on inline-code spans: one or more backticks, non-greedy, closed by
    // an equal-length run of backticks on the same line.
    const re = /(`+)([\s\S]*?)\1/g;
    let result = '';
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line)) !== null) {
      result += fn(line.slice(last, m.index));
      result += m[0]; // whole `code` span verbatim
      last = m.index + m[0].length;
    }
    result += fn(line.slice(last));
    return result;
  }

  /**
   * Public entry: sync ONE account. Resolves the account from the active file
   * (or asks), then runs on the serial queue. Used by ribbon + "sync now".
   */
  async syncMemos(manual = false) {
    const file = this.app.workspace.getActiveFile();
    const acc = await this.resolveAccountInteractive(file, T.pickForSync);
    if (!acc) return;
    await this.enqueue(acc, 'sync', async () => { await this.doSyncMemos(acc, manual); });
  }

  /** Sync every enabled account, one after another via the queue. */
  async syncAllAccounts(manual = true) {
    const enabled = this.enabledAccounts();
    if (enabled.length === 0) { new Notice(T.noticeNoEnabledAccount); return; }
    const jobs: Promise<void>[] = [];
    for (const acc of enabled) {
      jobs.push(this.enqueue(acc, 'sync', async () => { await this.doSyncMemos(acc, manual); }));
    }
    await Promise.all(jobs);
  }

  private async doSyncMemos(acc: MemosAccount, manual = false) {
    if (manual) new Notice(T.noticeSyncingFor(acc.name));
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
      const cutoffTs = this.active.syncDaysLimit > 0
        ? Date.now() - this.active.syncDaysLimit * 24 * 60 * 60 * 1000
        : 0;

      const grouped: Record<string, { ts: number; content: string; timeStr: string; attLinks: string[]; id: string; date: Date }[]> = {};
      let syncedCount = 0;

      for (const m of memos) {
        const rawTime = m.createTime || m.displayTime;
        if (!rawTime) continue;
        const dt = typeof rawTime === 'string' ? new Date(rawTime) : new Date(Number(rawTime) * 1000);
        if (cutoffTs > 0 && dt.getTime() < cutoffTs) continue;

        const resources = m.attachments || m.resources || [];
        let content = this.decodeMemosHtml((m.content || '').trim());
        let attLinks: string[] = [];
        if (this.active.downloadAttachments) {
          const loc = await this.localizeAttachments(baseUrl, content, resources, this.buildNotePath(dt));
          content = loc.content;
          attLinks = loc.extra;
        }
        if (!content && attLinks.length === 0) continue;

        const hh = String(dt.getHours()).padStart(2, '0');
        const min = String(dt.getMinutes()).padStart(2, '0');
        const timeStr = `${hh}:${min}`;

        const yyyy = dt.getFullYear();
        const mm = String(dt.getMonth() + 1).padStart(2, '0');
        const dd = String(dt.getDate()).padStart(2, '0');
        const dateStr = `${yyyy}-${mm}-${dd}`;

        if (!grouped[dateStr]) grouped[dateStr] = [];
        grouped[dateStr].push({ ts: dt.getTime(), content, timeStr, attLinks, id: this.memoId(m), date: dt });
        syncedCount++;
      }

      if (syncedCount === 0) {
        if (manual) new Notice(T.noticeNoMemosRangeFor(acc.name));
        return;
      }

      await this.ensureFolder(this.active.targetFolder);

      for (const [dateStr, items] of Object.entries(grouped)) {
        items.sort((a, b) => a.ts - b.ts);
        const filePath = this.buildNotePath(items[0].date);
        const wrappedBlock = this.buildMemoBlock(items);
        await this.upsertNoteBlock(filePath, dateStr, wrappedBlock);
      }
      if (manual) new Notice(T.noticeSyncCompleteFor(acc.name, syncedCount));
    } catch (err) {
      if (err instanceof MemosAuthError) { new Notice(T.noticeAuthFailedFor(acc.name, err.status)); return; }
      new Notice(T.noticeSyncFailedFor(acc.name, err instanceof Error ? err.message : String(err)));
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

      // If the server returned no Memos at all, the problem is almost certainly
      // the access token (empty/invalid) rather than the selected date — tell
      // the user explicitly instead of a generic "not found for <file>".
      if (memos.length === 0) {
        new Notice(T.noticeNoServerMemosFor(acc.name));
        return;
      }

      // Determine which dates this file represents: by its location, using the
      // current date-folder template. We rebuild the expected date by scanning
      // the memo data for the date whose built path equals this file path.
      const byDate: Record<string, { ts: number; content: string; timeStr: string; attLinks: string[]; id: string }[]> = {};
      for (const m of memos) {
        const rawTime = m.createTime || m.displayTime;
        if (!rawTime) continue;
        const dt = typeof rawTime === 'string' ? new Date(rawTime) : new Date(Number(rawTime) * 1000);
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
        const timeStr = `${hh}:${min}`;

        const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
        if (!byDate[key]) byDate[key] = [];
        byDate[key].push({ ts: dt.getTime(), content, timeStr, attLinks, id: this.memoId(m) });
      }

      const keys = Object.keys(byDate);
      if (keys.length === 0) {
        new Notice(T.noticePullNoMemosFor(acc.name, file.basename));
        return;
      }
      for (const key of keys) {
        const items = byDate[key].sort((a, b) => a.ts - b.ts);
        await this.upsertNoteBlock(file.path, key, this.buildMemoBlock(items));
      }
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
        const content = body.trim();
        if (!content) {
          new Notice(T.noticeEmptyNote);
          return;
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
          attachmentNames: string[], freshlyUploaded: string[],
        ): Promise<{ id: string | null; kind: 'updated' | 'created' | 'skipped' }> => {
          if (entryId) {
            const ok = await this.updateMemo(baseUrl, entryId, content, attachmentNames, entrySecs);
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
        let res = await doWrite(entry.id, prepared.content, prepared.noteContent, prepared.attachmentNames, prepared.newlyUploaded);
        // If the write failed because a cached attachment uid no longer exists
        // on the server (attachment-map is stale), drop those uids, re-upload
        // ALL attachments fresh, and retry ONCE. This is what previously left
        // entries with no %%memos-id%% and left images unbound on the server.
        if (res.id === null && this.isAttachmentNotFoundError(this.lastWriteError) && this.active.pushAttachments && prepared.attachmentNames.length > 0) {
          for (const u of prepared.attachmentNames) this.invalidateAttachmentUid(u);
          prepared = await prepare(true);
          res = await doWrite(entry.id, prepared.content, prepared.noteContent, prepared.attachmentNames, prepared.newlyUploaded);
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
        // Strip any existing entry-level id comments so we never emit duplicates.
        // NOTE: do NOT touch %%memos-att:...%% — those are per-image inline markers
        // that live inside i.text and must be preserved.
        const clean = i.text.replace(/%%memos-id:[^%]+%%/g, '').replace(/\n+$/, '');
        return i.id ? `${clean}\n${this.idComment(i.id)}` : clean;
      })
      .join('\n');
    const wrapped = `${startTag}\n${blockBody}\n${endTag}`;
    const regex = new RegExp(`${this.escapeRegex(startTag)}[\\s\\S]*?${this.escapeRegex(endTag)}`);
    const newText = text.replace(regex, wrapped);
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
  private async updateMemo(baseUrl: string, id: string, content: string, attachmentNames: string[] = [], createSeconds: number | null = null): Promise<boolean> {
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
    const attField = attachmentNames.length > 0 ? attachmentNames.map((name) => ({ name })) : undefined;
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
            { name: T.autoSyncName, desc: T.autoSyncDesc, control: { type: 'number', key: 'autoSyncInterval', defaultValue: 0 } },
            { name: T.debugLogName, desc: T.debugLogDesc, control: { type: 'toggle', key: 'debugLog' } }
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
      this.display();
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
        testBtn.addEventListener('click', async () => {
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

