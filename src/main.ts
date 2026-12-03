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
  dateFolderFormat: ''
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

// ---------------------------------------------------------------------------

export default class MemosSyncPlugin extends Plugin {
  settings: MemosSyncSettings;
  private intervalId: number | null = null;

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
    const apiCandidates = ['/api/v1/memos', '/api/memos'];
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

  /** True when the text begins with a Markdown code fence (3+ backticks or tildes). */
  private startsWithCodeFence(text: string): boolean {
    return /^(?:`{3,}|~{3,})/.test(text.trimStart());
  }

  /**
   * Render one synced entry. Normally "- **HH:MM** content" on one line, but if
   * the content starts with a code fence the body must begin on its own line,
   * otherwise the fence would not render as a code block.
   */
  private renderEntry(timeStr: string, content: string, id: string | null): string {
    const isFence = this.startsWithCodeFence(content);
    const body = isFence
      ? `- **${timeStr}**\n${content}`
      : `- **${timeStr}** ${content}`;
    if (!id) return body;
    // ALWAYS put the id comment on its own line. Appending it to the last line
    // would corrupt rendering whenever that line is part of a code block (e.g.
    // the content ends with a closing fence).
    return `${body}\n${this.idComment(id)}`;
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

        const content = (m.content || '').trim();
        const resources = m.attachments || m.resources || [];
        const attLinks: string[] = [];

        if (this.settings.downloadAttachments) {
          for (const r of resources) {
            const link = await this.downloadAttachment(baseUrl, r);
            if (link) attLinks.push(link);
          }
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

        const content = (m.content || '').trim();
        const resources = m.attachments || m.resources || [];
        const attLinks: string[] = [];
        if (this.settings.downloadAttachments) {
          for (const r of resources) {
            const link = await this.downloadAttachment(baseUrl, r);
            if (link) attLinks.push(link);
          }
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
      const entryFormat: { body: string; id: string | null }[] = [];
      let cur: { body: string; id: string | null } | null = null;
      const finalize = () => {
        // Drop trailing blank lines that only separate entries, but KEEP any
        // blank lines that are part of the memo's own content.
        if (cur) { cur.body = cur.body.replace(/\n+$/, ''); entryFormat.push(cur); }
      };
      for (const line of rawLines) {
        const idMatch = line.match(/%%memos-id:([^%]+)%%/);
        // Strip ALL id comments from the line (not just one trailing one) so a
        // stray/inline id never leaks into the content body.
        const clean = line.replace(/%%memos-id:[^%]+%%/g, '').trimEnd();
        const isIdOnly = !!idMatch && clean.trim().length === 0;
        if (/^- \*\*\d{2}:\d{2}\*\*/.test(clean)) {
          finalize();
          cur = { body: clean, id: idMatch ? idMatch[1] : null };
        } else if (cur && !isIdOnly) {
          // Preserve blank lines (including interior blank lines of the memo).
          cur.body += `\n${clean}`;
        }
        // Capture the id from ANY line of the current entry — including a
        // standalone "%%memos-id%%" line that leaves `clean` empty.
        if (cur && idMatch && !cur.id) cur.id = idMatch[1];
      }
      finalize();

      type Entry = { body: string; id: string | null };
      let entries: Entry[];
      if (entryFormat.length > 0) {
        entries = entryFormat;
      } else {
        // Free-form block: strip any inline %%memos-id%% comments and push the
        // remaining trimmed text as ONE memo.
        const whole = block.replace(/%%memos-id:[^%]+%%/g, '').trim();
        entries = whole.length > 0 ? [{ body: whole, id: null }] : [];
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
        // Strip the leading "- **HH:MM** " prefix (entry format only) to get raw
        // content; the original HH:MM metadata is NOT sent to Memos.
        const content = entry.body.replace(/^- \*\*\d{2}:\d{2}\*\*\s*/, '').trim();
        if (!content) continue;
        // Entry already linked to a remote memo (has an id) → UPDATE it in place
        // instead of creating a duplicate. Skip when the content is unchanged.
        if (entry.id) {
          const remoteContent = remoteContentById.get(entry.id);
          if (remoteContent !== undefined && remoteContent === content) {
            skipped++;
            written.push({ text: this.renderEntry(pushTimeStr, content, entry.id), id: entry.id });
            continue;
          }
          const ok = await this.updateMemo(baseUrl, entry.id, content);
          if (ok) {
            updated++;
            changed = true;
            remoteContentById.set(entry.id, content);
            remoteContents.add(content);
            written.push({ text: this.renderEntry(pushTimeStr, content, entry.id), id: entry.id });
          } else {
            // Update failed (e.g. memo deleted remotely) — try to create a new one.
            const newId = await this.createMemo(baseUrl, content, createSeconds);
            const realId = newId && newId !== '__no_id__' ? newId : null;
            if (realId) { created++; changed = true; remoteContents.add(content); }
            written.push({ text: this.renderEntry(pushTimeStr, content, realId), id: realId });
          }
          continue;
        }
        // No id yet: reuse an identical remote memo if present, else create.
        if (remoteContents.has(content)) {
          skipped++;
          const existingId = remoteIdByContent.get(content) || null;
          written.push({ text: this.renderEntry(pushTimeStr, content, existingId), id: existingId });
          continue;
        }
        const newId = await this.createMemo(baseUrl, content, createSeconds);
        if (newId && newId !== '__no_id__') {
          created++;
          changed = true;
          remoteContents.add(content);
          remoteContentById.set(newId, content);
          written.push({ text: this.renderEntry(pushTimeStr, content, newId), id: newId });
        } else if (newId === '__no_id__') {
          created++;
          changed = true;
          remoteContents.add(content);
          written.push({ text: this.renderEntry(pushTimeStr, content, null), id: null });
        } else {
          // Creation failed — keep the original text untouched.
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
    const id = await this.ensureRemoteContent(baseUrl, content, file, index);
    if (id === undefined) {
      new Notice(T.noticePushFailed('create failed'));
      return;
    }
    await this.writeBackBlock(file, [{ text: this.renderEntry(pushTimeStr, content, null), id }]);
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
    index: { contents: Set<string>; idByContent: Map<string, string> }
  ): Promise<string | null | undefined> {
    if (index.contents.has(content)) {
      return index.idByContent.get(content) || null;
    }
    const createSeconds = Math.floor(((file.stat && file.stat.ctime) ? file.stat.ctime : Date.now()) / 1000);
    const newId = await this.createMemo(baseUrl, content, createSeconds);
    if (!newId) return undefined;
    index.contents.add(content);
    return newId === '__no_id__' ? null : newId;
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
    const id = await this.ensureRemoteContent(baseUrl, content, file, index);
    if (id === undefined) { new Notice(T.noticePushFailed('create failed')); return; }

    const startTag = this.startTag;
    const endTag = this.endTag;
    // Clamp offsets defensively to the current file length.
    const start = Math.max(0, Math.min(fromOff, text.length));
    const end = Math.max(start, Math.min(toOff, text.length));
    const entry = this.renderEntry(pushTimeStr, content, id);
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
    const id = await this.ensureRemoteContent(baseUrl, content, file, index);
    if (id === undefined) { new Notice(T.noticePushFailed('create failed')); return; }

    const text = await this.app.vault.read(file);
    const endTag = this.endTag;
    const endIdx = text.indexOf(endTag);
    if (endIdx < 0) { new Notice(T.noticeNoBlock); return; }
    const entry = this.renderEntry(pushTimeStr, content, id);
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
        // Strip any id comments already present in the text so we never emit a
        // duplicate, then append the single id on its own line.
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
  private async createMemo(baseUrl: string, content: string, _createSeconds: number | null): Promise<string | null> {
    const headers = {
      Authorization: `Bearer ${this.getAccessToken()}`,
      'Content-Type': 'application/json'
    };
    const body = JSON.stringify({ content });
    // Newer Memos uses /api/v1/memos (POST), older /api/memos.
    const candidates = ['/api/v1/memos', '/api/memos'];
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
  private async updateMemo(baseUrl: string, id: string, content: string): Promise<boolean> {
    const headers = {
      Authorization: `Bearer ${this.getAccessToken()}`,
      'Content-Type': 'application/json'
    };
    const name = `memos/${id}`;
    // Known-good for recent Memos: PATCH the memo with ?updateMask=content and a
    // plain {content} body. Try a couple of variants for other versions.
    const attempts: { path: string; method: string; body: string }[] = [
      { path: `/api/v1/${name}?updateMask=content`, method: 'PATCH', body: JSON.stringify({ content }) },
      { path: `/api/v1/${name}?updateMask=content`, method: 'PUT', body: JSON.stringify({ content }) },
      { path: `/api/v1/${name}`, method: 'PATCH', body: JSON.stringify({ content }) }
    ];
    for (const a of attempts) {
      let res;
      try {
        res = await requestUrl({ url: `${baseUrl}${a.path}`, method: a.method, headers, body: a.body });
      } catch {
        continue;
      }
      if (res.status >= 200 && res.status < 300) {
        const json = res.json as MemosWriteResponse | null;
        if (json && typeof json === 'object' && (json.name || (json.memo && json.memo.name))) return true;
      }
    }
    return false;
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
