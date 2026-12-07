import {
  App, Plugin, PluginSettingTab, Setting, Notice, Modal,
  requestUrl, normalizePath, TFolder, TFile, AbstractInputSuggest,
  getLanguage, MarkdownView, SettingDefinitionItem
} from 'obsidian';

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
  noticeMigrationFailed: (e) => `Marker migration failed: ${e}`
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
  noticeMigrationFailed: (e) => `标记迁移失败：${e}`
};

const LANG: Lang = detectLang();
const T: I18n = LANG === 'zh' ? ZH : EN;

interface MemosSyncSettings {
  primaryUrl: string;
  fallbackUrl: string;
  accessToken: string;
  targetFolder: string;
  attachmentsFolder: string;
  syncDaysLimit: number;
  downloadAttachments: boolean;
  syncOnStartup: boolean;
  autoSyncInterval: number;
  // New: internal content of markers, WITHOUT the surrounding <!-- and -->.
  startMarker: string;
  endMarker: string;
  // New: optional date-folder format template (e.g. "YYYY/MM"). Empty = flat.
  dateFolderFormat: string;
  // Push local attachments to Memos when pushing notes.
  pushAttachments: boolean;
}

const DEFAULT_SETTINGS: MemosSyncSettings = {
  primaryUrl: '',
  fallbackUrl: '',
  accessToken: '',
  targetFolder: 'Memos',
  attachmentsFolder: 'Attachments',
  syncDaysLimit: 30,
  downloadAttachments: true,
  syncOnStartup: true,
  autoSyncInterval: 0,
  startMarker: DEFAULT_START_MARKER,
  endMarker: DEFAULT_END_MARKER,
  dateFolderFormat: '',
  pushAttachments: true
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

function buildStartTag(inner: string): string {
  return `<!-- ${inner.trim()} -->`;
}
function buildEndTag(inner: string): string {
  return `<!-- ${inner.trim()} -->`;
}

/**
 * Validate a user-supplied marker string (the inner part, without <!-- / -->).
 * Returns null when valid, otherwise a human-readable error message.
 */
function validateMarker(raw: string, kind: 'start' | 'end', other: string): string | null {
  const value = (raw || '').trim();
  const label = kind === 'start' ? T.markerStartLabel : T.markerEndLabel;
  if (value.length === 0) return T.errEmpty(label);
  if (value.length < 10) return T.errTooShort(label);
  if (/[\r\n]/.test(value)) return T.errLineBreak(label);
  // c/d: user must NOT include comment / angle-bracket syntax themselves.
  if (/[<>]/.test(value)) {
    return T.errAngle(label);
  }
  if (value.startsWith('!--') || value.endsWith('--')) {
    return T.errCommentEdge(label);
  }
  // b: must not be purely letters or purely digits — needs special characters.
  const hasSpecial = /[^A-Za-z0-9]/.test(value);
  if (!hasSpecial) {
    return T.errNoSpecial(label);
  }
  if (!/[A-Za-z0-9]/.test(value)) {
    return T.errNoAlnum(label);
  }
  // e: start and end must differ.
  if (value === (other || '').trim()) {
    return T.errSame;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Date folder format. Diary-core-plugin style: the template controls the
// DIRECTORY only; the file name is always YYYY-MM-DD.md.
// Supported tokens: YYYY, YY, MM, M, DD, D. Any other character is literal.
// ---------------------------------------------------------------------------

function formatDateTemplate(template: string, dt: Date): string {
  const yyyy = String(dt.getFullYear());
  const yy = yyyy.slice(-2);
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const m = String(dt.getMonth() + 1);
  const dd = String(dt.getDate()).padStart(2, '0');
  const d = String(dt.getDate());
  // Single left-to-right pass so already-substituted digits are never
  // re-scanned. Longest tokens first: YYYY, then YY / MM / DD, then M / D.
  const tokens: Record<string, string> = { YYYY: yyyy, YY: yy, MM: mm, DD: dd, M: m, D: d };
  return template.replace(/YYYY|YY|MM|DD|M|D/g, (tok) => tokens[tok] ?? tok);
}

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
    const p = contentEl.createEl("p", { text: this.body });
    p.style.whiteSpace = "pre-wrap";
    const buttons = contentEl.createDiv({ cls: "modal-button-container" });
    buttons.createEl("button", { text: this.cancelText }).addEventListener("click", () => { this.answered = true; this.close(); this.resolve(false); });
    buttons.createEl("button", { text: this.okText, cls: "mod-cta" }).addEventListener("click", () => { this.answered = true; this.close(); this.resolve(true); });
  }
  onClose() { this.contentEl.empty(); if (!this.answered) this.resolve(false); }
}

// ---------------------------------------------------------------------------

export default class MemosSyncPlugin extends Plugin {
  settings: MemosSyncSettings;
  private intervalId: number | null = null;
  /** Session cache: local file version -> uploaded Memos attachment name. */
  private attachmentUploadCache = new Map<string, string>();
  /** Last upload error detail (for diagnostics). */
  private lastUploadError = "";
  /**
   * Attachment map (Plan A): maps a local attachment to its Memos attachment
   * name ("attachments/<uid>"). NOT stored in note text, so it cannot be lost
   * by editing the note. Keys: vault-relative path AND name+size fallback.
   */
  private attachmentByPath = new Map<string, string>();
  private attachmentByNameSize = new Map<string, string>();

  async onload() {
    await this.loadSettings();
    await this.loadAttachmentMap();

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

    if (this.settings.syncOnStartup && this.settings.primaryUrl && this.getAccessToken()) {
      window.setTimeout(() => { void this.syncMemos(false); }, 4000);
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
        void this.syncMemos(false);
      }, this.settings.autoSyncInterval * 60 * 1000);
      this.registerInterval(this.intervalId);
    }
  }

  async loadSettings() {
    const stored = (await this.loadData()) as Partial<MemosSyncSettings> | null;
    this.settings = Object.assign({}, DEFAULT_SETTINGS, stored);
    // Guard against empty/corrupt markers loaded from older data.json.
    if (!this.settings.startMarker) this.settings.startMarker = DEFAULT_START_MARKER;
    if (!this.settings.endMarker) this.settings.endMarker = DEFAULT_END_MARKER;
  }

  async saveSettings() {
    await this.saveData(this.settings);
    this.setupAutoSyncInterval();
  }

  // ----- attachment map (Plan A): persisted outside the note text -----
  private attachmentMapFile(): string {
    const dir = this.manifest.dir || `.obsidian/plugins/${this.manifest.id}`;
    return `${dir}/attachment-map.json`;
  }

  private async loadAttachmentMap(): Promise<void> {
    try {
      const path = this.attachmentMapFile();
      if (!(await this.app.vault.adapter.exists(path))) return;
      const raw = await this.app.vault.adapter.read(path);
      const obj = JSON.parse(raw) as { byPath?: Record<string,string>; byNameSize?: Record<string,string> };
      this.attachmentByPath = new Map(Object.entries(obj.byPath || {}));
      this.attachmentByNameSize = new Map(Object.entries(obj.byNameSize || {}));
    } catch (e) {
      console.log("[MemosSync] load attachment map failed: " + String(e));
    }
  }

  private async persistAttachmentMap(): Promise<void> {
    try {
      const path = this.attachmentMapFile();
      const data = JSON.stringify({ byPath: Object.fromEntries(this.attachmentByPath), byNameSize: Object.fromEntries(this.attachmentByNameSize) }, null, 0);
      await this.app.vault.adapter.write(path, data);
    } catch (e) {
      console.log("[MemosSync] persist attachment map failed: " + String(e));
    }
  }

  /** name+size fallback key so a renamed/moved attachment is still recognised. */
  private nameSizeKey(f: TFile): string {
    return `${f.name}:${f.stat.size}`;
  }

  /** Look up an existing Memos attachment name for a local file (by path, then name+size). */
  private lookupAttachmentUid(f: TFile): string | null {
    // Prefer the name+size key (survives move/rename); fall back to path.
    // If a same-path file changed size, name+size misses and we re-upload,
    // which is the correct behaviour (content changed).
    return this.attachmentByNameSize.get(this.nameSizeKey(f)) || this.attachmentByPath.get(f.path) || null;
  }

  /** Record the local file -> Memos attachment mapping (both keys) and persist. */
  private async recordAttachmentUid(f: TFile, attName: string, persist = true): Promise<void> {
    this.attachmentByPath.set(f.path, attName);
    this.attachmentByNameSize.set(this.nameSizeKey(f), attName);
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
    const stored = (this.settings.accessToken || '').trim();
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

    let folder = this.settings.targetFolder || 'Memos';
    const tmpl = (this.settings.dateFolderFormat || '').trim();
    if (tmpl) {
      const sub = formatDateTemplate(tmpl, dt).replace(/^\/+|\/+$/g, '');
      if (sub) folder = `${folder}/${sub}`;
    }
    return normalizePath(`${folder}/${fileDateStr}.md`);
  }

  async fetchMemosFromServer(): Promise<{ memos: MemoItem[]; baseUrl: string }> {
    const urls = [this.settings.primaryUrl, this.settings.fallbackUrl]
      .map((u) => u.trim().replace(/\/+$/, ''))
      .filter((u) => u.length > 0);
    if (urls.length === 0 || !this.getAccessToken()) {
      throw new Error('Please configure your Memos server URL and Access Token in settings.');
    }
    const headers = {
      Authorization: `Bearer ${this.getAccessToken()}`,
      'Content-Type': 'application/json'
    };
    // Prefer the versioned JSON API first; some deployments serve the web SPA
    // (HTML) at /api/memos, so we must validate that the payload is real JSON
    // with a memos array — never accept an HTML page as an empty list.
    const apiCandidates = ['/api/memos', '/api/v1/memos'];
    let lastError: unknown = null;

    for (const baseUrl of urls) {
      for (const apiPath of apiCandidates) {
        try {
          const memos = await this.fetchAllMemos(baseUrl, apiPath, headers);
          if (memos !== null) return { memos, baseUrl };
        } catch (err) {
          if (err instanceof MemosAuthError) throw err;
          lastError = err;
        }
      }
    }
    throw lastError instanceof Error ? lastError : new Error('Failed to connect to Memos server.');
  }

  /**
   * Fetch every memo by following nextPageToken. Returns null when the endpoint
   * is not a JSON memos API (e.g. an HTML page or 404), so the caller can try
   * the next candidate.
   */
  private async fetchAllMemos(baseUrl: string, apiPath: string, headers: Record<string, string>): Promise<MemoItem[] | null> {
    const all: MemoItem[] = [];
    let pageToken = '';
    for (let guard = 0; guard < 50; guard++) {
      const sep = apiPath.includes('?') ? '&' : '?';
      const url = `${baseUrl}${apiPath}${sep}pageSize=200${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
      const response = await requestUrl({ url, method: 'GET', headers });
      // A 401/403 means the token is rejected — surface it distinctly so the
      // caller can tell "bad token" apart from "no data".
      if (response.status === 401 || response.status === 403) {
        throw new MemosAuthError(response.status);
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
    const targetPath = normalizePath(`${this.settings.attachmentsFolder}/${safeName}`);

    if (this.app.vault.getAbstractFileByPath(targetPath)) return `![[${safeName}]]`;

    await this.ensureFolder(this.settings.attachmentsFolder);
    const headers = { Authorization: `Bearer ${this.getAccessToken()}` };
    const encoded = encodeURIComponent(filename);
    const candidates = [
      `${baseUrl}/file/${name}/${encoded}`,
      `${baseUrl}/api/file/${name}/${encoded}`,
      `${baseUrl}/o/r/${resId}/${encoded}`
    ];

    for (const url of candidates) {
      try {
        const res = await requestUrl({ url, method: 'GET', headers });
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
      const targetPath = normalizePath(`${this.settings.attachmentsFolder}/${filename}`);
      if (!this.app.vault.getAbstractFileByPath(targetPath)) {
        await this.ensureFolder(this.settings.attachmentsFolder);
        const headers = { Authorization: `Bearer ${this.getAccessToken()}` };
        const encoded = encodeURIComponent(filename);
        const candidates = [`${baseUrl}/file/attachments/${uid}/${encoded}`, `${baseUrl}/file/${name}/${encoded}`, `${baseUrl}/api/file/${name}/${encoded}`];
        for (const url of candidates) {
          try {
            const res = await requestUrl({ url, method: "GET", headers });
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
    const newContent = (content || "").replace(/!\[([^\]]*)\]\(\/file\/attachments\/([^)\s]+)\)/g, (full, alt, uid) => {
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
    const refs: { raw: string; target: string; kind: 'wiki' | 'md' }[] = [];
    // ![[target]] or ![[target|alias]] or ![[target#heading]]  (embeds only, start with !)
    const wikiRe = /!\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g;
    let m: RegExpExecArray | null;
    while ((m = wikiRe.exec(markdown)) !== null) {
      refs.push({ raw: m[0], target: m[1].trim(), kind: 'wiki' });
    }
    // ![alt](path) or ![alt](<path>) — only images/embeds
    const mdRe = /!\[[^\]]*\]\((<)?([^)>]+)(>)?\)/g;
    while ((m = mdRe.exec(markdown)) !== null) {
      refs.push({ raw: m[0], target: m[2].trim(), kind: 'md' });
    }
    return refs.filter((r) => r.target && !/^(?:https?:|data:|mailto:|obsidian:)/i.test(r.target));
  }

  /**
   * Replace every image whose target path contains `basename` (encoded or not),
   * dropping any trailing %%memos-att%% marker, with makeReplacement(altText).
   */
  private rebuildImage(content: string, basename: string, makeReplacement: (alt: string) => string): string {
    const enc = basename.replace(/ /g, "%20");
    return content.replace(/!\[([^\]]*)\]\(([^)]*)\)[ \t]*(%%memos-att:[^%]*%%)?/g, (full, alt, path, marker) => {
      if (path.indexOf(basename) >= 0 || path.indexOf(enc) >= 0) {
        return makeReplacement((alt || "").trim());
      }
      return full;
    });
  }

  /**
   * Build a stable, note-relative link path from the note to an attachment so
   * EXACTLY the same string is produced by both push and pull. e.g.
   *   note 2026/12/x.md, att 04-我的记录/00-Diary/annex/a.png
   *   -> ../../annex/a.png
   */
  private relNoteLink(notePath: string, attPath: string): string {
    const slash = notePath.lastIndexOf("/");
    const noteDir = slash >= 0 ? notePath.slice(0, slash) : "";
    const from = noteDir.split("/").filter(Boolean);
    const to = attPath.split("/").filter(Boolean);
    let i = 0;
    while (i < from.length && i < to.length && from[i] === to[i]) i++;
    const ups = from.length - i;
    const rest = to.slice(i).join("/");
    const prefix = ups > 0 ? "../".repeat(ups) : "";
    return prefix + rest;
  }

  /** Extract the alt text from a markdown image ref like ![alt](path); falls back to the basename. */
  private imageAlt(raw: string): string {
    const m = raw.match(/^!\[([^\]]*)\]/);
    const alt = m ? m[1].trim() : "";
    if (alt) return alt;
    const t = raw.match(/\]\((<)?([^)>]+)(>)?\)/);
    if (t) {
      let pp = t[2].trim();
      try { pp = decodeURIComponent(pp); } catch { /* ignore */ }
      const base = pp.split("/").pop() || pp;
      return base.replace(/\.[^.]+$/, "");
    }
    return "image";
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
    const resolved = this.app.metadataCache.getFirstLinkpathDest(cleaned, fromFile.path) as TFile | null;
    if (resolved instanceof TFile) return resolved;
    const lower = cleaned.toLowerCase();
    const byName = this.app.vault.getFiles().find((x) => x.name.toLowerCase() === lower || x.basename.toLowerCase() === lower);
    return byName || null;
  }

  private isUnderAttachmentsFolder(path: string): boolean {
    const folder = normalizePath(this.settings.attachmentsFolder || '');
    if (!folder) return false;
    return path === folder || path.startsWith(`${folder}/`);
  }

  private uniqueAttachmentPath(file: TFile): string {
    const folder = normalizePath(this.settings.attachmentsFolder || '');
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
    await this.ensureFolder(this.settings.attachmentsFolder);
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
      this.lastUploadError = `readBinary failed: ${String(e)}`;
      return null;
    }
    const mime = this.guessMimeType(file.extension);
    // Memos 0.26+/26.x CreateAttachment takes JSON with base64-encoded bytes
    // (proto3 JSON `bytes` => base64). Body is bound to the `attachment` field.
    const base64 = this.arrayBufferToBase64(bytes);
    const payload = JSON.stringify({ filename: file.name, type: mime, content: base64 });
    const paths = ['/api/attachments', '/api/v1/attachments'];
    let last = '';
    for (const path of paths) {
      let res;
      try {
        res = await requestUrl({
          url: `${baseUrl}${path}`,
          method: 'POST',
          headers: { Authorization: `Bearer ${this.getAccessToken()}`, 'Content-Type': 'application/json' },
          body: payload
        });
      } catch (e) {
        last = `${path} threw: ${String(e)}`;
        continue;
      }
      if (res.status >= 200 && res.status < 300) {
        const json = res.json as { name?: string; attachment?: { name?: string } } | null;
        const name = (json && (json.name || (json.attachment && json.attachment.name))) || '';
        if (name) return String(name);
        last = `${path} ${res.status} ok but no name: ${String(res.text).slice(0,120)}`;
      } else {
        last = `${path} -> ${res.status}: ${String(res.text).slice(0,160)}`;
      }
    }
    this.lastUploadError = last;
    return null;
  }

  /** Delete an attachment (used to roll back orphans when linking fails). */
  private async deleteAttachment(baseUrl: string, attName: string): Promise<void> {
    if (!attName) return;
    const uid = attName.indexOf("/") >= 0 ? attName.split("/").pop() as string : attName;
    const paths = [`/api/attachments/${uid}`, `/api/${attName}`, `/api/v1/attachments/${uid}`];
    for (const path of paths) {
      try {
        const res = await requestUrl({ url: `${baseUrl}${path}`, method: "DELETE", headers: { Authorization: `Bearer ${this.getAccessToken()}` } });
        if (res.status >= 200 && res.status < 300) return;
      } catch { continue; }
    }
  }

  /** Encode an ArrayBuffer to base64 (for proto3 JSON `bytes`). */
  private arrayBufferToBase64(buffer: ArrayBuffer): string {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)) as unknown as number[]);
    }
    return btoa(binary);
  }

  private guessMimeType(ext: string): string {
    const map: Record<string, string> = {
      png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
      webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp', avif: 'image/avif',
      pdf: 'application/pdf', zip: 'application/zip', txt: 'text/plain', md: 'text/markdown',
      mp3: 'audio/mpeg', mp4: 'video/mp4', wav: 'audio/wav', json: 'application/json'
    };
    return map[(ext || '').toLowerCase()] || 'application/octet-stream';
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
    baseUrl: string, content: string, file: TFile, isBlock = true
  ): Promise<{ noteContent: string; memoContent: string; attachmentNames: string[]; newlyUploaded: string[] }> {
    this.lastUploadError = "";
    const newlyUploaded: string[] = [];
    const refs = this.findLocalAttachments(content);
    const stats = { found: refs.length, resolved: 0, moved: 0, uploaded: 0, reused: 0, failed: 0 };
    // Per-image resolution result keyed by the LOCAL basename to match after re-read.
    type Res = { newName: string; newPath: string; uid: string };
    const results: Res[] = [];
    let anyMoved = false;

    // ---- Phase 1: move + upload (concurrent per image) ----
    const tasks = refs.map(async (ref) => {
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
      let uid: string | null = this.lookupAttachmentUid(cur);
      if (!uid) {
        const up = await this.uploadAttachment(baseUrl, cur);
        if (up) { uid = up; newlyUploaded.push(up); }
        if (!uid) { stats.failed++; return; }
        await this.recordAttachmentUid(cur, uid, false);
        stats.uploaded++;
      } else {
        stats.reused++;
      }
      results.push({ newName: moved.name, newPath: cur.path, uid });
    });
    await Promise.all(tasks);

    // ---- Phase 2: build note + memo content ----
    // If files moved, Obsidian already rewrote the current note on disk, so
    // re-read the block to get correct paths before annotating.
    let base = content;
    if (anyMoved && isBlock) {
      const full = await this.app.vault.read(file);
      const sIdx = full.indexOf(this.startTag);
      const eIdx = full.indexOf(this.endTag);
      if (sIdx >= 0 && eIdx > sIdx) base = full.substring(sIdx + this.startTag.length, eIdx);
    }
    let noteContent = base;
    let memoContent = base;
    const attachmentNames: string[] = [];
    for (const res of results) {
      attachmentNames.push(res.uid);
      const uidTail = res.uid.indexOf("/") >= 0 ? res.uid.split("/").pop() as string : res.uid;
      const rel = this.relNoteLink(file.path, res.newPath).replace(/ /g, "%20");
      noteContent = this.rebuildImage(noteContent, res.newName, (alt) => `![${alt}](${rel})`);
      memoContent = this.rebuildImage(memoContent, res.newName, (alt) => `![${alt}](/file/attachments/${uidTail})`);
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
        let uid = this.lookupAttachmentUid(tf);
        if (!uid) {
          const up = await this.uploadAttachment(baseUrl, tf);
          if (up) { uid = up; newlyUploaded.push(up); await this.recordAttachmentUid(tf, up, false); }
        }
        if (uid) attachmentNames.push(uid);
      }
      // Strip the 📎 link lines from the memo content (keep them in the note).
      memoContent = memoContent.replace(linkLineRe, "").replace(/\n{3,}/g, "\n\n").replace(/[ \t]+$/gm, "");
    }
    if (stats.found > 0) {
      console.log(`[MemosSync] attachments found=${stats.found} resolved=${stats.resolved} moved=${stats.moved} uploaded=${stats.uploaded} reused=${stats.reused} failed=${stats.failed}` + (this.lastUploadError ? ` | ${this.lastUploadError}` : ""));
      if (stats.failed > 0) {
        new Notice(`附件处理异常：识别 ${stats.found}，上传 ${stats.uploaded}，复用 ${stats.reused}，失败 ${stats.failed}` + (this.lastUploadError ? ` | ${this.lastUploadError}` : ""), 10000);
      }
    }
    return { noteContent, memoContent, attachmentNames, newlyUploaded };
  }


  /** Extract a stable memo id from a raw memo object. */
  private memoId(m: MemoItem): string {
    const name = (m.name || '').trim();
    if (name) {
      const tail = name.includes('/') ? name.split('/').pop() as string : name;
      if (tail) return tail;
    }
    // Fallback: hash of content + createTime.
    const raw = (m.content || '') + '|' + String(m.createTime || m.displayTime || '');
    let h = 0;
    for (let i = 0; i < raw.length; i++) h = (h * 31 + raw.charCodeAt(i)) | 0;
    return `h${(h >>> 0).toString(36)}`;
  }

  private idComment(id: string): string {
    return `%%memos-id:${id}%%`;
  }

  /** Hidden comment recording the attachment names linked to this entry. */
  private attComment(names: string[]): string {
    return `%%memos-att:${names.join(",")}%%`;
  }

  /** True when the text begins with a Markdown code fence (3+ backticks or tildes). */
  private startsWithCodeFence(text: string): boolean {
    return /^(?:`{3,}|~{3,})/.test(text.trimStart());
  }

  /**
   * Render one synced entry. Normally "- **HH:MM** content" on one line, but if
   * the content starts with a code fence the body must begin on its own line,
   * otherwise the fence would not render as a code block.
   */
  private renderEntry(timeStr: string, content: string, id: string | null, att?: string[]): string {
    const isFence = this.startsWithCodeFence(content);
    const body = isFence
      ? `- **${timeStr}**\n${content}`
      : `- **${timeStr}** ${content}`;
    const lines = [body];
    if (id) lines.push(this.idComment(id));
    if (att && att.length > 0) lines.push(this.attComment(att));
    return lines.join("\n");
  }

  /**
   * Build the wrapped sync block (start tag ... end tag) from a list of memos
   * for one date. Each entry carries a hidden %%memos-id:...%% for reverse sync.
   */
  private buildMemoBlock(items: { content: string; timeStr: string; attLinks: string[]; id: string }[]): string {
    const memoBlock = items.map((i) => {
      let entry = this.renderEntry(i.timeStr, i.content, i.id);
      if (i.attLinks.length > 0) entry += `\n  ${i.attLinks.join(' ')}`;
      return entry;
    }).join('\n');
    return `${this.startTag}\n${memoBlock}\n${this.endTag}`;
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
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  async syncMemos(manual = false) {
    if (manual) new Notice(T.noticeSyncing);
    try {
      if (manual && (!(this.settings.primaryUrl.trim() || this.settings.fallbackUrl.trim()) || !this.getAccessToken())) {
        new Notice(T.noticeMissingConfig);
        return;
      }
      const { memos, baseUrl } = await this.fetchMemosFromServer();
      if (manual && memos.length === 0) {
        new Notice(T.noticeNoServerMemos);
        return;
      }
      const cutoffTs = this.settings.syncDaysLimit > 0
        ? Date.now() - this.settings.syncDaysLimit * 24 * 60 * 60 * 1000
        : 0;

      const grouped: Record<string, { ts: number; content: string; timeStr: string; attLinks: string[]; id: string; date: Date }[]> = {};
      let syncedCount = 0;

      for (const m of memos) {
        const rawTime = m.createTime || m.displayTime;
        if (!rawTime) continue;
        const dt = typeof rawTime === 'string' ? new Date(rawTime) : new Date(Number(rawTime) * 1000);
        if (cutoffTs > 0 && dt.getTime() < cutoffTs) continue;

        const resources = m.attachments || m.resources || [];
        let content = (m.content || '').trim();
        let attLinks: string[] = [];
        if (this.settings.downloadAttachments) {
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
        if (manual) new Notice(T.noticeNoMemosRange);
        return;
      }

      await this.ensureFolder(this.settings.targetFolder);

      for (const [dateStr, items] of Object.entries(grouped)) {
        items.sort((a, b) => a.ts - b.ts);
        const filePath = this.buildNotePath(items[0].date);
        const wrappedBlock = this.buildMemoBlock(items);
        await this.upsertNoteBlock(filePath, dateStr, wrappedBlock);
      }
      if (manual) new Notice(T.noticeSyncComplete(syncedCount));
    } catch (err) {
      if (err instanceof MemosAuthError) { new Notice(T.noticeAuthFailed(err.status)); return; }
      new Notice(T.noticeSyncFailed(err instanceof Error ? err.message : String(err)));
    }
  }

  // ---------------------------------------------------------------------
  // Single-file PULL: refresh just the date(s) of one note from Memos.
  // ---------------------------------------------------------------------
  async pullSingleFile(file: TFile) {
    try {
      new Notice(T.noticePulling(file.basename));
      if (!(this.settings.primaryUrl.trim() || this.settings.fallbackUrl.trim()) || !this.getAccessToken()) {
        new Notice(T.noticeMissingConfig);
        return;
      }
      const { memos, baseUrl } = await this.fetchMemosFromServer();

      // If the server returned no Memos at all, the problem is almost certainly
      // the access token (empty/invalid) rather than the selected date — tell
      // the user explicitly instead of a generic "not found for <file>".
      if (memos.length === 0) {
        new Notice(T.noticeNoServerMemos);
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
        let content = (m.content || '').trim();
        let attLinks: string[] = [];
        if (this.settings.downloadAttachments) {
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
        new Notice(T.noticePullNoMemos(file.basename));
        return;
      }
      for (const key of keys) {
        const items = byDate[key].sort((a, b) => a.ts - b.ts);
        await this.upsertNoteBlock(file.path, key, this.buildMemoBlock(items));
      }
      new Notice(T.noticePulled(keys.length, file.basename));
    } catch (err) {
      if (err instanceof MemosAuthError) { new Notice(T.noticeAuthFailed(err.status)); return; }
      new Notice(T.noticePullFailed(err instanceof Error ? err.message : String(err)));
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
    try {
      // If the user has text selected in this file, push ONLY the selection
      // (this makes "push this file" honour an active selection too, so a
      // selected fragment is never silently ignored).
      if (this.getSelectionFor(file).length > 0) {
        await this.pushSelection(file);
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
      const rawLines = block.split('\n');
      type Entry = { body: string; id: string | null; att: string[] };
      const entryFormat: Entry[] = [];
      let cur: Entry | null = null;
      const finalize = () => {
        if (cur) { cur.body = cur.body.replace(/\n+$/, ''); entryFormat.push(cur); }
      };
      for (const line of rawLines) {
        const idMatch = line.match(/%%memos-id:([^%]+)%%/);
        const attMatch = line.match(/%%memos-att:([^%]*)%%/);
        // Strip id/att comments so they never leak into the content body.
        const clean = line.replace(/%%memos-id:[^%]+%%/g, '').replace(/%%memos-att:[^%]*%%/g, '').trimEnd();
        const isMarkerOnly = (!!idMatch || !!attMatch) && clean.trim().length === 0;
        if (/^- \*\*\d{2}:\d{2}\*\*/.test(clean)) {
          finalize();
          cur = { body: clean, id: idMatch ? idMatch[1] : null, att: [] };
        } else if (cur && !isMarkerOnly) {
          cur.body += `\n${clean}`;
        }
        if (cur && idMatch && !cur.id) cur.id = idMatch[1];
        if (cur && attMatch && attMatch[1]) cur.att = attMatch[1].split(',').map((x) => x.trim()).filter(Boolean);
      }
      finalize();

      let entries: Entry[];
      if (entryFormat.length > 0) {
        entries = entryFormat;
      } else {
        const whole = block.replace(/%%memos-id:[^%]+%%/g, '').replace(/%%memos-att:[^%]*%%/g, '').trim();
        entries = whole.length > 0 ? [{ body: whole, id: null, att: [] }] : [];
      }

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
          const c = (m.content || '').trim();
          const mid = this.memoId(m);
          remoteContents.add(c);
          remoteContentById.set(mid, c);
          if (!remoteIdByContent.has(c)) remoteIdByContent.set(c, mid);
        }
      } catch {
        // If we cannot reach the server, still attempt the push (create API).
      }

      const baseUrl = await this.resolveBaseUrl();

      // Creation time for pushed memos = the note file's creation time (ctime),
      // expressed in epoch seconds. Best-effort: servers that disallow a custom
      // createTime fall back to their own clock.
      const ctimeMs = (file.stat && file.stat.ctime) ? file.stat.ctime : Date.now();
      const createSeconds = Math.floor(ctimeMs / 1000);
      const pushDate = new Date(ctimeMs);
      const pushHH = String(pushDate.getHours()).padStart(2, '0');
      const pushMM = String(pushDate.getMinutes()).padStart(2, '0');
      const pushTimeStr = `${pushHH}:${pushMM}`;

      let created = 0;
      let updated = 0;
      let skipped = 0;
      let changed = false;
      // Resolved entries used to rewrite the note afterwards (entry format).
      const written: { text: string; id: string | null }[] = [];

      for (const entry of entries) {
        const rawContent = entry.body.replace(/^- \*\*\d{2}:\d{2}\*\*\s*/, "").trim();
        if (!rawContent) continue;
        // Prepare attachments per-image (move + upload + inline uid markers).
        // `noteContent` keeps local paths + %%memos-att:<uid>%%; `memoContent`
        // uses the remote /file/attachments/<uid> URLs to send to Memos.
        const prepared = this.settings.pushAttachments
          ? await this.prepareAttachments(baseUrl, rawContent, file, true)
          : { noteContent: rawContent, memoContent: rawContent, attachmentNames: [] as string[], newlyUploaded: [] as string[] };
        const noteContent = prepared.noteContent;
        const content = prepared.memoContent;
        const attachmentNames = prepared.attachmentNames;
        const newlyUploaded = prepared.newlyUploaded || [];
        // Entry already linked to a remote memo (has an id) -> UPDATE in place.
        if (entry.id) {
          const remoteContent = remoteContentById.get(entry.id);
          if (remoteContent !== undefined && remoteContent === content) {
            skipped++;
            written.push({ text: this.renderEntry(pushTimeStr, noteContent, entry.id), id: entry.id });
            continue;
          }
          const ok = await this.updateMemo(baseUrl, entry.id, content, attachmentNames);
          if (ok) {
            updated++;
            changed = true;
            remoteContentById.set(entry.id, content);
            remoteContents.add(content);
            written.push({ text: this.renderEntry(pushTimeStr, noteContent, entry.id), id: entry.id });
          } else {
            const newId = await this.createMemo(baseUrl, content, createSeconds, attachmentNames);
            const realId = newId && newId !== "__no_id__" ? newId : null;
            if (realId) {
              created++;
              changed = true;
              remoteContents.add(content);
              if (attachmentNames.length > 0) await this.setMemoAttachments(baseUrl, realId, attachmentNames);
            } else {
              // Roll back orphan attachments uploaded for this entry.
              for (const u of newlyUploaded) await this.deleteAttachment(baseUrl, u);
            }
            written.push({ text: this.renderEntry(pushTimeStr, noteContent, realId), id: realId });
          }
          continue;
        }
        // No id yet: reuse an identical remote memo if present, else create.
        if (remoteContents.has(content) && attachmentNames.length === 0) {
          skipped++;
          const existingId = remoteIdByContent.get(content) || null;
          written.push({ text: this.renderEntry(pushTimeStr, noteContent, existingId), id: existingId });
          continue;
        }
        const newId = await this.createMemo(baseUrl, content, createSeconds, attachmentNames);
        if (newId && newId !== "__no_id__") {
          created++;
          changed = true;
          remoteContents.add(content);
          remoteContentById.set(newId, content);
          if (attachmentNames.length > 0) await this.setMemoAttachments(baseUrl, newId, attachmentNames);
          written.push({ text: this.renderEntry(pushTimeStr, noteContent, newId), id: newId });
        } else if (newId === "__no_id__") {
          created++;
          changed = true;
          remoteContents.add(content);
          written.push({ text: this.renderEntry(pushTimeStr, noteContent, null), id: null });
        } else {
          for (const u of newlyUploaded) await this.deleteAttachment(baseUrl, u);
          written.push({ text: entry.body, id: entry.id });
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
        new Notice(T.noticePushed(created, updated, file.basename, skipped));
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
    const prepared = this.settings.pushAttachments
      ? await this.prepareAttachments(baseUrl, content, file, true)
      : { noteContent: content, memoContent: content, attachmentNames: [] as string[], newlyUploaded: [] as string[] };
    const id = await this.ensureRemoteContent(baseUrl, prepared.memoContent, file, index, prepared.attachmentNames);
    if (id === undefined) {
      new Notice(T.noticePushFailed('create failed'));
      return;
    }
    await this.writeBackBlock(file, [{ text: this.renderEntry(pushTimeStr, prepared.noteContent, null), id }]);
    new Notice(T.noticePushed(1, 0, file.basename, 0));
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
        const c = (m.content || '').trim();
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
    const prepared = this.settings.pushAttachments
      ? await this.prepareAttachments(baseUrl, content, file, false)
      : { noteContent: content, memoContent: content, attachmentNames: [] as string[], newlyUploaded: [] as string[] };
    const id = await this.ensureRemoteContent(baseUrl, prepared.memoContent, file, index, prepared.attachmentNames);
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
    new Notice(T.noticePushedSelection(file.basename));
  }

  /** Append selected content as a new entry inside the existing marker block, then push it. */
  private async appendSelectionToBlock(file: TFile, content: string): Promise<void> {
    const pushTimeStr = this.pushTimePrefix(file);
    const index = await this.fetchRemoteIndex();
    const baseUrl = await this.resolveBaseUrl();
    const prepared = this.settings.pushAttachments
      ? await this.prepareAttachments(baseUrl, content, file, false)
      : { noteContent: content, memoContent: content, attachmentNames: [] as string[], newlyUploaded: [] as string[] };
    const id = await this.ensureRemoteContent(baseUrl, prepared.memoContent, file, index, prepared.attachmentNames);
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
    new Notice(T.noticePushedSelection(file.basename));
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
    const urls = [this.settings.primaryUrl, this.settings.fallbackUrl]
      .map((u) => u.trim().replace(/\/+$/, ''))
      .filter((u) => u.length > 0);
    if (urls.length === 0) throw new Error('No server URL configured.');
    // Try each base URL with a lightweight GET to confirm reachability.
    for (const baseUrl of urls) {
      try {
        const res = await requestUrl({
          url: `${baseUrl}/api/memos?pageSize=1`,
          method: 'GET',
          headers: { Authorization: `Bearer ${this.getAccessToken()}` }
        });
        if (res.status >= 200 && res.status < 300) return baseUrl;
      } catch {
        continue;
      }
    }
    return urls[0];
  }

  /**
   * Create a Memo. Only `content` is sent: many Memos servers reject a custom
   * createTime (the DB column expects a server-managed datetime), so sending it
   * makes the whole create fail. Returns the created memo's stable id, or null.
   */
  private async createMemo(baseUrl: string, content: string, _createSeconds: number | null, attachmentNames: string[] = []): Promise<string | null> {
    const headers = {
      Authorization: `Bearer ${this.getAccessToken()}`,
      'Content-Type': 'application/json'
    };
    const payload: Record<string, unknown> = { content };
    if (attachmentNames.length > 0) {
      payload.attachments = attachmentNames.map((name) => ({ name }));
    }
    const body = JSON.stringify(payload);
    // Memos 0.26+/26.x uses /api/memos (POST); legacy servers used /api/v1/memos.
    const candidates = ['/api/memos', '/api/v1/memos'];
    for (const path of candidates) {
      let res;
      try {
        res = await requestUrl({ url: `${baseUrl}${path}`, method: 'POST', headers, body });
      } catch {
        continue;
      }
      if (res.status < 200 || res.status >= 300) continue;
      // Only accept a real JSON response — an HTML page (SPA) must not be
      // mistaken for success.
      const json = res.json as MemosWriteResponse | null;
      if (!json || typeof json !== 'object' || (!json.name && !(json.memo && json.memo.name))) continue;
      const memo = json.memo || json;
      const name: string = memo && memo.name ? String(memo.name) : '';
      if (name) {
        const id = name.includes('/') ? String(name.split('/').pop()) : name;
        if (id) return id;
      }
      return '__no_id__';
    }
    return null;
  }

  /**
   * Update an existing Memo's content (PATCH). `id` is the memo id (the tail of
   * "memos/<id>"). Returns true on success.
   */
  private async updateMemo(baseUrl: string, id: string, content: string, attachmentNames: string[] = []): Promise<boolean> {
    const headers = {
      Authorization: `Bearer ${this.getAccessToken()}`,
      'Content-Type': 'application/json'
    };
    const name = `memos/${id}`;
    // Known-good for recent Memos: PATCH the memo with ?updateMask=content and a
    // plain {content} body. Try a couple of variants for other versions.
    const attempts: { path: string; method: string; body: string }[] = [
      { path: `/api/memos/${id}?updateMask=content`, method: 'PATCH', body: JSON.stringify({ content }) },
      { path: `/api/memos/${id}`, method: 'PATCH', body: JSON.stringify({ content }) },
      { path: `/api/v1/${name}?updateMask=content`, method: 'PATCH', body: JSON.stringify({ content }) }
    ];
    let ok = false;
    for (const a of attempts) {
      let res;
      try {
        res = await requestUrl({ url: `${baseUrl}${a.path}`, method: a.method, headers, body: a.body });
      } catch {
        continue;
      }
      if (res.status >= 200 && res.status < 300) {
        const json = res.json as MemosWriteResponse | null;
        if (json && typeof json === 'object' && (json.name || (json.memo && json.memo.name))) { ok = true; break; }
      }
    }
    if (ok && attachmentNames.length > 0) {
      await this.setMemoAttachments(baseUrl, id, attachmentNames);
    }
    return ok;
  }

  /** Declaratively set the full attachment set for a memo (best-effort). */
  private async setMemoAttachments(baseUrl: string, memoIdTail: string, attachmentNames: string[]): Promise<void> {
    const name = `memos/${memoIdTail}`;
    const body = JSON.stringify({ attachments: attachmentNames.map((n) => ({ name: n })) });
    const attempts: { path: string; method: string }[] = [
      { path: `/api/memos/${memoIdTail}/attachments`, method: 'PATCH' },
      { path: `/api/v1/${name}/attachments`, method: 'PATCH' },
      { path: `/api/v1/${name}/attachments?updateMask=attachments`, method: 'PATCH' }
    ];
    for (const a of attempts) {
      try {
        const res = await requestUrl({
          url: `${baseUrl}${a.path}`,
          method: a.method,
          headers: { Authorization: `Bearer ${this.getAccessToken()}`, 'Content-Type': 'application/json' },
          body
        });
        if (res.status >= 200 && res.status < 300) return;
      } catch {
        continue;
      }
    }
  }

  // ---------------------------------------------------------------------
  // Marker migration: replace old markers with new ones in every .md under
  // the target folder. Preserves the content between the markers.
  // ---------------------------------------------------------------------
  async migrateMarkersInVault(
    oldPairs: { start: string; end: string }[],
    newStartInner: string,
    newEndInner: string
  ) {
    const newStart = buildStartTag(newStartInner);
    const newEnd = buildEndTag(newEndInner);

    const root = normalizePath(this.settings.targetFolder || 'Memos');
    const files: TFile[] = [];
    const walk = (folderPath: string) => {
      const folder = this.app.vault.getAbstractFileByPath(folderPath);
      if (!(folder instanceof TFolder)) return;
      for (const child of folder.children) {
        if (child instanceof TFile && child.extension === 'md') files.push(child);
        else if (child instanceof TFolder) walk(child.path);
      }
    };
    walk(root);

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
    new Notice(T.noticeMarkersUpdated(changed, root));
  }
}

// ---------------------------------------------------------------------------
// Settings tab
// ---------------------------------------------------------------------------

class MemosSyncSettingTab extends PluginSettingTab {
  plugin: MemosSyncPlugin;
  constructor(app: App, plugin: MemosSyncPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  // -------------------------------------------------------------------------
  // Declarative settings API (Obsidian 1.13.0+). Settings defined here are
  // indexed by the settings search. minAppVersion is 1.13.0, so this is the
  // only rendering path.
  // -------------------------------------------------------------------------
  getSettingDefinitions(): SettingDefinitionItem[] {
    return [
      {
        type: 'group',
        heading: T.headServer,
        items: [
          {
            name: T.primaryUrlName, desc: T.primaryUrlDesc,
            control: { type: 'text', key: 'primaryUrl', placeholder: 'https://memos.example.com' }
          },
          {
            name: T.fallbackUrlName, desc: T.fallbackUrlDesc,
            control: { type: 'text', key: 'fallbackUrl', placeholder: 'http://127.0.0.1:5230' }
          },
          {
            name: T.accessTokenName, desc: T.accessTokenDesc,
            control: { type: 'secret', key: 'accessToken' }
          }
        ]
      },
      {
        type: 'group',
        heading: T.headStorage,
        items: [
          {
            name: T.targetFolderName, desc: T.targetFolderDesc,
            control: { type: 'folder', key: 'targetFolder', placeholder: 'Memos' }
          },
          {
            name: T.dateFolderName, desc: T.dateFolderDesc,
            control: { type: 'text', key: 'dateFolderFormat', placeholder: 'YYYY/MM' }
          },
          {
            name: T.attachmentsFolderName, desc: T.attachmentsFolderDesc,
            control: { type: 'folder', key: 'attachmentsFolder', placeholder: 'Attachments' }
          },
          {
            name: T.downloadAttachmentsName, desc: T.downloadAttachmentsDesc,
            control: { type: 'toggle', key: 'downloadAttachments' }
          },
          {
            name: T.pushAttachmentsName, desc: T.pushAttachmentsDesc,
            control: { type: 'toggle', key: 'pushAttachments' }
          }
        ]
      },
      {
        type: 'group',
        heading: T.headMarkers,
        items: [
          { name: T.markersHint, render: (setting) => { setting.settingEl.addClass('memos-sync-marker-hint'); } },
          {
            name: T.startMarkerName, desc: T.startMarkerDesc,
            render: (setting) => { setting.setName(T.startMarkerName).setDesc(T.startMarkerDesc); this.renderMarkerInput(setting, 'start'); }
          },
          {
            name: T.endMarkerName, desc: T.endMarkerDesc,
            render: (setting) => { setting.setName(T.endMarkerName).setDesc(T.endMarkerDesc); this.renderMarkerInput(setting, 'end'); }
          },
          {
            name: T.resetMarkersName, desc: T.resetMarkersDesc,
            action: () => { void this.resetMarkers(); }
          }
        ]
      },
      {
        type: 'group',
        heading: T.headBehavior,
        items: [
          {
            name: T.syncDaysName, desc: T.syncDaysDesc,
            control: {
              type: 'number', key: 'syncDaysLimit', defaultValue: 0, placeholder: '30', min: 0
            }
          },
          {
            name: T.syncOnStartupName, desc: T.syncOnStartupDesc,
            control: { type: 'toggle', key: 'syncOnStartup' }
          },
          {
            name: T.autoSyncName, desc: T.autoSyncDesc,
            control: { type: 'number', key: 'autoSyncInterval', defaultValue: 0 }
          }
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
    if (key === 'syncDaysLimit' || key === 'autoSyncInterval') {
      const n = typeof value === 'number' ? value : parseInt(String(value), 10);
      settings[key] = isNaN(n) || n < 0 ? 0 : Math.floor(n);
    } else if (key === 'dateFolderFormat') {
      settings[key] = String(value == null ? '' : value).trim();
    } else {
      settings[key] = value;
    }
    await this.plugin.saveSettings();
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
        if (v === this.plugin.settings.startMarker && kind === 'start') return;
        if (v === this.plugin.settings.endMarker && kind === 'end') return;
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
   * Re-render the settings tab. On Obsidian 1.13+ this refreshes the
   * declarative definitions; on older versions (1.8.7–1.12) it falls back to
   * the imperative display(). update() is absent before 1.13.0.
   */
  private refresh() {
    const tab = this as unknown as { update?: () => void };
    if (typeof tab.update === 'function') {
      tab.update();
    } else {
      this.display();
    }
  }

  // -------------------------------------------------------------------------
  // Imperative settings rendering. Only used on Obsidian < 1.13.0 (1.8.7+);
  // on 1.13.0+ the declarative getSettingDefinitions() above is used instead
  // and this display() is never called. Kept as the fallback so the plugin
  // still works on 1.8.7–1.12.x.
  // -------------------------------------------------------------------------
  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl).setName(T.headServer).setHeading();
    new Setting(containerEl)
      .setName(T.primaryUrlName)
      .setDesc(T.primaryUrlDesc)
      .addText((text) => text.setPlaceholder('https://memos.example.com')
        .setValue(this.plugin.settings.primaryUrl)
        .onChange(async (v) => { this.plugin.settings.primaryUrl = v; await this.plugin.saveSettings(); }));

    new Setting(containerEl)
      .setName(T.fallbackUrlName)
      .setDesc(T.fallbackUrlDesc)
      .addText((text) => text.setPlaceholder('http://127.0.0.1:5230')
        .setValue(this.plugin.settings.fallbackUrl)
        .onChange(async (v) => { this.plugin.settings.fallbackUrl = v; await this.plugin.saveSettings(); }));

    new Setting(containerEl)
      .setName(T.accessTokenName)
      .setDesc(T.accessTokenDesc)
      .addText((text) => {
        text.inputEl.type = 'password';
        text.setPlaceholder('memos_pat_...')
          .setValue(this.plugin.settings.accessToken)
          .onChange(async (v) => { this.plugin.settings.accessToken = v; await this.plugin.saveSettings(); });
      });

    new Setting(containerEl).setName(T.headStorage).setHeading();
    new Setting(containerEl)
      .setName(T.targetFolderName)
      .setDesc(T.targetFolderDesc)
      .addText((text) => {
        new FolderSuggest(this.app, text.inputEl);
        text.setPlaceholder('Memos').setValue(this.plugin.settings.targetFolder)
          .onChange(async (v) => { this.plugin.settings.targetFolder = v; await this.plugin.saveSettings(); });
      });

    new Setting(containerEl)
      .setName(T.dateFolderName)
      .setDesc(T.dateFolderDesc)
      .addText((text) => text.setPlaceholder('YYYY/MM')
        .setValue(this.plugin.settings.dateFolderFormat)
        .onChange(async (v) => { this.plugin.settings.dateFolderFormat = v.trim(); await this.plugin.saveSettings(); }));

    new Setting(containerEl)
      .setName(T.attachmentsFolderName)
      .setDesc(T.attachmentsFolderDesc)
      .addText((text) => {
        new FolderSuggest(this.app, text.inputEl);
        text.setPlaceholder('Attachments').setValue(this.plugin.settings.attachmentsFolder)
          .onChange(async (v) => { this.plugin.settings.attachmentsFolder = v; await this.plugin.saveSettings(); });
      });

    new Setting(containerEl)
      .setName(T.downloadAttachmentsName)
      .setDesc(T.downloadAttachmentsDesc)
      .addToggle((t) => t.setValue(this.plugin.settings.downloadAttachments)
        .onChange(async (v) => { this.plugin.settings.downloadAttachments = v; await this.plugin.saveSettings(); }));

    new Setting(containerEl)
      .setName(T.pushAttachmentsName)
      .setDesc(T.pushAttachmentsDesc)
      .addToggle((t) => t.setValue(this.plugin.settings.pushAttachments)
        .onChange(async (v) => { this.plugin.settings.pushAttachments = v; await this.plugin.saveSettings(); }));

    this.renderMarkerSettings(containerEl);

    new Setting(containerEl).setName(T.headBehavior).setHeading();
    new Setting(containerEl)
      .setName(T.syncDaysName)
      .setDesc(T.syncDaysDesc)
      .addText((text) => text.setPlaceholder('30').setValue(String(this.plugin.settings.syncDaysLimit))
        .onChange(async (v) => {
          const p = parseInt(v, 10);
          this.plugin.settings.syncDaysLimit = isNaN(p) || p < 0 ? 0 : p;
          await this.plugin.saveSettings();
        }));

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
  }

  private renderMarkerSettings(containerEl: HTMLElement) {
    new Setting(containerEl).setName(T.headMarkers).setHeading();

    const hint = containerEl.createEl('p', { cls: 'setting-item-description' });
    hint.setText(T.markersHint);
    hint.setCssStyles({ marginBottom: '8px' });

    this.renderMarkerInput(
      new Setting(containerEl).setName(T.startMarkerName).setDesc(T.startMarkerDesc), 'start');
    this.renderMarkerInput(
      new Setting(containerEl).setName(T.endMarkerName).setDesc(T.endMarkerDesc), 'end');
    new Setting(containerEl)
      .setName(T.resetMarkersName)
      .setDesc(T.resetMarkersDesc)
      .addButton((btn) => btn.setButtonText(T.resetButton).onClick(() => { void this.resetMarkers(); }));
  }

  /**
   * Persist a new start/end marker pair AFTER the user confirms a bulk rewrite
   * of existing notes. On cancel the persisted values stay at the old ones and
   * the caller re-renders the tab to restore the input fields.
   */
  private async applyMarkerChange(oldStart: string, oldEnd: string, newStart: string, newEnd: string) {
    const err = validateMarker(newStart, 'start', newEnd) || validateMarker(newEnd, 'end', newStart);
    if (err) { new Notice(T.noticeInvalidMarker(err)); return; }

    const folderLabel = this.plugin.settings.targetFolder || 'Memos';
    const proceed = await new Promise<boolean>((resolve) => {
      new MarkerChangeModal(
        this.app, folderLabel,
        () => resolve(true),
        () => resolve(false)
      ).open();
    });

    if (!proceed) {
      // Roll back: re-render so the text inputs show the still-persisted values.
      new Notice(T.noticeMarkerCancelled);
      this.refresh();
      return;
    }

    // Persist first, then rewrite existing files using the OLD marker as source.
    // Also include the legacy default markers so notes created before this
    // feature (which used the hard-coded strings) are migrated too.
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
}
