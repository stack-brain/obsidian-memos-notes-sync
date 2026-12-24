/**
 * Pure, dependency-free core helpers for obsidian-memos-sync.
 *
 * Everything here is deliberately side-effect free and does NOT import the
 * Obsidian API, so it can be unit-tested under plain node. main.ts delegates to
 * these functions so the shipped behaviour and the tested behaviour are the
 * exact same code (no duplicated logic that could drift).
 */

// ---------------------------------------------------------------------------
// Sync markers
// ---------------------------------------------------------------------------

/** Build the opening/closing HTML-comment tag from the user's inner text. */
export function buildMarkerTag(inner: string): string {
  return `<!-- ${(inner || '').trim()} -->`;
}

/** Alias kept for call-site readability in main.ts. */
export const buildStartTag = buildMarkerTag;
export const buildEndTag = buildMarkerTag;

export type MarkerErrorCode =
  | 'empty'
  | 'short'
  | 'linebreak'
  | 'angle'
  | 'commentEdge'
  | 'noSpecial'
  | 'noAlnum'
  | 'same'
  | null;

/**
 * Validate a user-supplied marker string (the inner part, without <!-- / -->).
 * Returns null when valid, otherwise a stable error CODE the caller maps to a
 * localized message. `other` is the OTHER marker, for the start!=end check.
 */
export function validateMarkerCode(raw: string, other: string): MarkerErrorCode {
  const value = (raw || '').trim();
  if (value.length === 0) return 'empty';
  if (value.length < 10) return 'short';
  if (/[\r\n]/.test(value)) return 'linebreak';
  if (/[<>]/.test(value)) return 'angle';
  if (value.startsWith('!--') || value.endsWith('--')) return 'commentEdge';
  if (!/[^A-Za-z0-9]/.test(value)) return 'noSpecial';
  if (!/[A-Za-z0-9]/.test(value)) return 'noAlnum';
  if (value === (other || '').trim()) return 'same';
  return null;
}

/** Escape a literal string for safe use inside a RegExp. */
export function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ---------------------------------------------------------------------------
// Date / time
// ---------------------------------------------------------------------------

/**
 * Format a Date with the diary-folder tokens YYYY YY MM M DD D. Any other char
 * is literal. Single left-to-right pass (longest token first) so substituted
 * digits are never re-scanned.
 */
export function formatDateTemplate(template: string, dt: Date): string {
  const yyyy = String(dt.getFullYear());
  const yy = yyyy.slice(-2);
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const m = String(dt.getMonth() + 1);
  const dd = String(dt.getDate()).padStart(2, '0');
  const d = String(dt.getDate());
  const tokens: Record<string, string> = { YYYY: yyyy, YY: yy, MM: mm, DD: dd, M: m, D: d };
  return template.replace(/YYYY|YY|MM|DD|M|D/g, (tok) => tokens[tok] ?? tok);
}

/** Render epoch seconds as an RFC 3339 UTC string (Memos proto-JSON Timestamp). */
export function toRfc3339(seconds: number): string {
  return new Date(seconds * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** Parse a `- **HH:MM**` prefix out of an entry body; null when absent. */
export function parseEntryTime(entryBody: string): { h: number; m: number } | null {
  const t = (entryBody || '').match(/^\s*-?\s*\*\*(\d{2}):(\d{2})\*\*/);
  if (!t) return null;
  return { h: parseInt(t[1], 10), m: parseInt(t[2], 10) };
}

/**
 * The original creation instant (epoch seconds) of an entry: the note's date
 * (from the basename YYYY-MM-DD, else the fallback instant's date) combined
 * with the entry's own HH:MM. Falls back to `fallbackSeconds` when the body has
 * no time prefix.
 */
export function entryCreateSeconds(
  basename: string,
  entryBody: string,
  fallbackSeconds: number,
): number {
  let y: number | null = null, mo = 0, d = 1;
  const fileDate = (basename || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (fileDate) {
    y = parseInt(fileDate[1], 10); mo = parseInt(fileDate[2], 10) - 1; d = parseInt(fileDate[3], 10);
  }
  const t = parseEntryTime(entryBody);
  if (y === null) {
    const base = new Date(fallbackSeconds * 1000);
    y = base.getFullYear(); mo = base.getMonth(); d = base.getDate();
  }
  if (!t) return fallbackSeconds;
  return Math.floor(new Date(y, mo, d, t.h, t.m, 0).getTime() / 1000);
}

/** The display "HH:MM" for an entry (from its body, else the fallback instant). */
export function entryTimeHHMM(entryBody: string, fallbackSeconds: number): string {
  const t = parseEntryTime(entryBody);
  if (t) return `${String(t.h).padStart(2, '0')}:${String(t.m).padStart(2, '0')}`;
  const dd = new Date(fallbackSeconds * 1000);
  return `${String(dd.getHours()).padStart(2, '0')}:${String(dd.getMinutes()).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------
// Blank-line / HTML-entity codec (the two-way Memos blank-line handling)
// ---------------------------------------------------------------------------

/** Decode a single run of prose (no code context). `&amp;` last to avoid double-decode. */
export function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&#0*32;/g, ' ')
    // Generic numeric entities: decimal (`&#10;`) or hex (`&#xA;`).
    // Memos encodes newlines/tabs as `&#10;` / `&#9;` in rich text — decode so
    // they become real characters instead of leaking into the note verbatim.
    .replace(/&#(x[0-9a-fA-F]+|[0-9]+);/g, (m: string, code: string): string => {
      const n = code[0].toLowerCase() === 'x' ? parseInt(code.slice(1), 16) : parseInt(code, 10);
      if (!Number.isFinite(n) || n < 0 || n > 0x10ffff) return m;
      try { return String.fromCodePoint(n); } catch { return m; }
    })
    .replace(/&amp;/gi, '&');
}

/** Decode prose while leaving inline code spans (backtick runs) untouched. */
function mapOutsideInlineCode(line: string, fn: (s: string) => string): string {
  const re = /(`+)([\s\S]*?)\1/g;
  let result = '';
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line)) !== null) {
    result += fn(line.slice(last, m.index));
    result += m[0];
    last = m.index + m[0].length;
  }
  result += fn(line.slice(last));
  return result;
}

/** Apply `fn` to every non-code segment (fenced / indented / inline code skipped). */
export function mapOutsideCode(text: string, fn: (s: string) => string): string {
  const lines = text.split('\n');
  const out: string[] = [];
  let fence: string | null = null;
  for (const line of lines) {
    const fm = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (fence === null) {
      if (fm) {
        fence = fm[1][0];
        out.push(line);
      } else if (/^(?: {4}|\t)/.test(line)) {
        out.push(line);
      } else {
        out.push(mapOutsideInlineCode(line, fn));
      }
    } else {
      out.push(line);
      if (new RegExp(`^\\s{0,3}${fence === '`' ? '`' : '~'}{3,}\\s*$`).test(line)) {
        fence = null;
      }
    }
  }
  return out.join('\n');
}

/**
 * Decode the HTML entities Memos bakes into content (`&nbsp;` etc.), leaving
 * code untouched, then collapse whitespace-only prose lines to truly empty.
 */
export function decodeMemosHtml(text: string): string {
  if (!text) return text;
  const decoded = mapOutsideCode(text, decodeEntities);
  return decoded
    .split('\n')
    .map((line) => (line.length > 0 && line.trim().length === 0 ? '' : line))
    .join('\n');
}

/**
 * Encode blank / whitespace-only PROSE lines as a single `&nbsp;` so Memos keeps
 * them visible; code lines (fenced / indented) passthrough untouched.
 */
export function encodeBlankLinesForMemos(text: string): string {
  if (!text) return text;
  const lines = text.split('\n');
  const out: string[] = [];
  let fence: string | null = null;
  for (const line of lines) {
    const fm = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (fence === null && fm) {
      fence = fm[1][0];
      out.push(line);
    } else if (fence !== null) {
      out.push(line);
      if (new RegExp(`^\\s{0,3}${fence === '`' ? '`' : '~'}{3,}\\s*$`).test(line)) fence = null;
    } else if (/^(?: {4}|\t)/.test(line)) {
      out.push(line);
    } else if (line.trim().length === 0) {
      out.push('&nbsp;');
    } else {
      out.push(line);
    }
  }
  return out.join('\n');
}

// ---------------------------------------------------------------------------
// Sync-block entries (push side parsing + pull side rendering)
// ---------------------------------------------------------------------------

export interface SyncEntry {
  body: string;
  id: string | null;
  att: string[];
}

const ID_RE = /%%memos-id:([^%]+)%%/;
const ATT_RE = /%%memos-att:([^%]*)%%/;
const ENTRY_LINE_RE = /^- \*\*\d{2}:\d{2}\*\*/;

/**
 * Parse the body between the sync markers into entries. Two shapes:
 *  1) Pull-generated entry format (- **HH:MM** ... per memo, with optional
 *     %%memos-id%% / %%memos-att%% hidden comments on any line).
 *  2) Free-form user content -> one single entry (whole block).
 */
export function parseSyncEntries(block: string): SyncEntry[] {
  const rawLines = (block || '').split('\n');
  const entryFormat: SyncEntry[] = [];
  let cur: SyncEntry | null = null;
  const finalize = () => {
    if (cur) { cur.body = cur.body.replace(/\n+$/, ''); entryFormat.push(cur); }
  };
  for (const line of rawLines) {
    const idMatch = line.match(ID_RE);
    const attMatch = line.match(ATT_RE);
    const clean = line.replace(/%%memos-id:[^%]+%%/g, '').replace(/%%memos-att:[^%]*%%/g, '').trimEnd();
    const isMarkerOnly = (!!idMatch || !!attMatch) && clean.trim().length === 0;
    if (ENTRY_LINE_RE.test(clean)) {
      finalize();
      cur = { body: clean, id: idMatch ? idMatch[1] : null, att: [] };
    } else if (cur && !isMarkerOnly) {
      cur.body += `\n${clean}`;
    }
    if (cur && idMatch && !cur.id) cur.id = idMatch[1];
    if (cur && attMatch && attMatch[1]) cur.att = attMatch[1].split(',').map((x) => x.trim()).filter(Boolean);
  }
  finalize();

  if (entryFormat.length > 0) return entryFormat;
  const whole = (block || '').replace(/%%memos-id:[^%]+%%/g, '').replace(/%%memos-att:[^%]*%%/g, '').trim();
  return whole.length > 0 ? [{ body: whole, id: null, att: [] }] : [];
}

/** The content body of an entry without its leading `- **HH:MM**` prefix. */
export function stripEntryTimePrefix(body: string): string {
  return body.replace(/^- \*\*\d{2}:\d{2}\*\*\s*/, '').trim();
}

/** Hidden comment recording the memo id / attachment names on an entry. */
export function idComment(id: string): string {
  return `%%memos-id:${id}%%`;
}
export function attComment(names: string[]): string {
  return `%%memos-att:${names.join(',')}%%`;
}

/** True when the text begins with a Markdown code fence (3+ backticks or tildes). */
export function startsWithCodeFence(text: string): boolean {
  return /^(?:`{3,}|~{3,})/.test(text.trimStart());
}

/**
 * Render one synced entry: "- **HH:MM** content" on one line, or, when content
 * starts with a code fence, the body on its own line so the fence renders.
 */
export function renderEntry(timeStr: string, content: string, id: string | null, att?: string[]): string {
  const body = startsWithCodeFence(content)
    ? `- **${timeStr}**\n${content}`
    : `- **${timeStr}** ${content}`;
  const lines = [body];
  if (id) lines.push(idComment(id));
  if (att && att.length > 0) lines.push(attComment(att));
  return lines.join('\n');
}

/** Build the wrapped sync block from a list of memos for one date. */
export function buildMemoBlock(
  items: { content: string; timeStr: string; attLinks: string[]; id: string }[],
  startTag: string,
  endTag: string,
): string {
  const memoBlock = items.map((i) => {
    let entry = renderEntry(i.timeStr, i.content, i.id);
    if (i.attLinks.length > 0) entry += `\n  ${i.attLinks.join(' ')}`;
    return entry;
  }).join('\n');
  return `${startTag}\n${memoBlock}\n${endTag}`;
}

// ---------------------------------------------------------------------------
// Misc
// ---------------------------------------------------------------------------

/** Extract a stable memo id from a raw memo object's `name`. */
export function memoIdFromName(name: string | undefined): string | null {
  const n = (name || '').trim();
  if (!n) return null;
  const tail = n.includes('/') ? (n.split('/').pop() as string) : n;
  return tail || null;
}

/** Normalize a folder path to a lowercase, slash-trimmed comparison key. */
export function normalizeFolderKey(f: string): string {
  return (f || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .toLowerCase();
}

/** The REST prefix for a concrete API surface. */
export function apiPrefixFor(surface: 'modern' | 'v1'): string {
  return surface === 'modern' ? '/api' : '/api/v1';
}

/**
 * Attachment identity key: `name:sha256hex`. Used to recognise the same file
 * across moves/renames WITHOUT trusting file size (unreliable across systems).
 * Returns '' when the hash is missing so callers skip the key.
 */
export function attachmentContentKey(name: string, hashHex: string): string {
  return hashHex ? `${name}:${hashHex}` : '';
}

// ---------------------------------------------------------------------------
// Attachment sync — pull-side naming / link rewriting & push-side ref handling
// ---------------------------------------------------------------------------

/**
 * Local filename for a downloaded attachment: `name-<uid8>.ext`. The uid suffix
 * guarantees two DIFFERENT attachments that share a filename (e.g. every pasted
 * screenshot is "image.png") map to DISTINCT local files instead of collapsing
 * onto the first one.
 */
export function localAttachmentName(filename: string, uid: string): string {
  const fname = filename || 'attachment.bin';
  const uidTag = (uid || '').slice(0, 8) || 'att';
  const dot = fname.lastIndexOf('.');
  return dot > 0
    ? `${fname.slice(0, dot)}-${uidTag}${fname.slice(dot)}`
    : `${fname}-${uidTag}`;
}

/** Build a stable, note-relative link path from a note to an attachment. */
export function relNoteLink(notePath: string, attPath: string): string {
  const slash = notePath.lastIndexOf('/');
  const noteDir = slash >= 0 ? notePath.slice(0, slash) : '';
  const from = noteDir.split('/').filter(Boolean);
  const to = attPath.split('/').filter(Boolean);
  let i = 0;
  while (i < from.length && i < to.length && from[i] === to[i]) i++;
  const ups = from.length - i;
  const rest = to.slice(i).join('/');
  const prefix = ups > 0 ? '../'.repeat(ups) : '';
  return prefix + rest;
}

export type LocalAttachmentRef = { raw: string; target: string; kind: 'wiki' | 'md' };

/** Collect local (non-remote) attachment embeds from markdown (skips URLs/data). */
export function findLocalAttachments(markdown: string): LocalAttachmentRef[] {
  const refs: LocalAttachmentRef[] = [];
  const wikiRe = /!\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g;
  let m: RegExpExecArray | null;
  while ((m = wikiRe.exec(markdown)) !== null) {
    refs.push({ raw: m[0], target: m[1].trim(), kind: 'wiki' });
  }
  const mdRe = /!\[[^\]]*\]\((<)?([^)>]+)(>)?\)/g;
  while ((m = mdRe.exec(markdown)) !== null) {
    refs.push({ raw: m[0], target: m[2].trim(), kind: 'md' });
  }
  return refs.filter((r) => r.target && !/^(?:https?:|data:|mailto:|obsidian:)/i.test(r.target));
}

/**
 * Replace an image reference with makeReplacement(altText), dropping any
 * trailing `%%memos-att:...%%` marker. When `origTarget` is given, replace
 * EXACTLY ONE occurrence whose decoded path equals that target (first not-yet-
 * replaced) — this prevents two DIFFERENT images sharing a basename from
 * collapsing to one. Without origTarget, falls back to basename-substring match.
 */
export function rebuildImage(
  content: string,
  basename: string,
  makeReplacement: (alt: string) => string,
  origTarget?: string,
): string {
  const enc = basename.replace(/ /g, '%20');
  const norm = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
  const wantExact = origTarget != null ? norm(origTarget).trim() : null;
  let replaced = false;
  return content.replace(
    /!\[([^\]]*)\]\(([^)]*)\)[ \t]*(%%memos-att:[^%]*%%)?/g,
    (full: string, alt: string, path: string, _marker: string) => {
      if (wantExact != null) {
        if (!replaced && norm(path).trim() === wantExact) {
          replaced = true;
          return makeReplacement((alt || '').trim());
        }
        return full;
      }
      if (path.indexOf(basename) >= 0 || path.indexOf(enc) >= 0) {
        return makeReplacement((alt || '').trim());
      }
      return full;
    },
  );
}

/** Extract the alt text from a markdown image ref; falls back to the basename. */
export function imageAlt(raw: string): string {
  const m = raw.match(/^!\[([^\]]*)\]/);
  const alt = m ? m[1].trim() : '';
  if (alt) return alt;
  const t = raw.match(/\]\((<)?([^)>]+)(>)?\)/);
  if (t) {
    let pp = t[2].trim();
    try { pp = decodeURIComponent(pp); } catch { /* ignore */ }
    const base = pp.split('/').pop() || pp;
    return base.replace(/\.[^.]+$/, '');
  }
  return 'image';
}

/** Best-guess MIME type from a file extension (default octet-stream). */
export function guessMimeType(ext: string): string {
  const map: Record<string, string> = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
    webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp', avif: 'image/avif',
    pdf: 'application/pdf', zip: 'application/zip', txt: 'text/plain', md: 'text/markdown',
    mp3: 'audio/mpeg', mp4: 'video/mp4', wav: 'audio/wav', json: 'application/json',
  };
  return map[(ext || '').toLowerCase()] || 'application/octet-stream';
}

// ---------------------------------------------------------------------------
// F1 — Local-edit detection: body hash + conflict backup decision
// ---------------------------------------------------------------------------

/**
 * FNV-1a hash + length, used to detect local edits (not for security). Stable
 * across runs so it survives in note metadata.
 */
export function hashBody(text: string): string {
  let hash = 0x811c9dc5;
  const s = text || '';
  for (let i = 0; i < s.length; i++) {
    hash ^= s.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${(hash >>> 0).toString(36)}-${s.length.toString(36)}`;
}

/** Strip every plugin-hidden `%%memos-*%%` marker so only visible text is hashed. */
export function stripPluginMarkers(text: string): string {
  return (text || '')
    .replace(/%%memos-id:[^%]+%%/g, '')
    .replace(/%%memos-att:[^%]*%%/g, '')
    .replace(/%%memos-hash:[^%]*%%/g, '')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n+$/, '');
}

/** The visible body of an entry (markers stripped), the text a hash is computed over. */
export function entryVisibleBody(entryBody: string): string {
  return stripPluginMarkers(entryBody).trim();
}

// ---------------------------------------------------------------------------
// F2 — Todo checkbox state merge (prefer the local state, keep remote text)
// ---------------------------------------------------------------------------

/** True when the difference between two bodies is only todo checkbox state. */
export function isSameExceptTodoStates(left: string, right: string): boolean {
  const normalize = (content: string) =>
    (content || '').replace(/^(\s*-\s*)\[([ xX])\](\s*.+)$/gm, '$1[ ]$3').trim();
  return normalize(left) === normalize(right);
}

/**
 * Merge `- [ ]`/`- [x]` checkbox states from `localContent` into
 * `remoteContent`, matching items by their trimmed text. When an item's text
 * matches locally, the LOCAL checkbox state wins. Non-todo lines pass through.
 */
export function mergeTodoStates(localContent: string, remoteContent: string): string {
  const localTodos = new Map<string, boolean>();
  for (const line of (localContent || '').split('\n')) {
    const m = line.match(/^(\s*-\s*)\[([ xX])\]\s*(.+)$/);
    if (m) localTodos.set(m[3].trim(), m[2].toLowerCase() === 'x');
  }
  if (localTodos.size === 0) return remoteContent;
  return (remoteContent || '')
    .split('\n')
    .map((line) => {
      const m = line.match(/^(\s*-\s*)\[([ xX])\]\s*(.+)$/);
      if (!m) return line;
      const local = localTodos.get(m[3].trim());
      if (local === undefined) return line;
      return `${m[1]}[${local ? 'x' : ' '}] ${m[3]}`;
    })
    .join('\n');
}

// ---------------------------------------------------------------------------
// F1+F2 — merge a freshly-fetched block into an existing on-disk block
// ---------------------------------------------------------------------------

export interface MergeEntryInput {
  /** The entry's own time label (e.g. "08:44"); used to match old vs new. */
  timeStr: string;
  /** Full rendered entry text (body + id/att markers) for the NEW remote entry. */
  newText: string;
  /** B+C: the stored baseline for this memo (undefined => fall back to hash marker). */
  baseline?: SyncBaseline;
  /** B+C: whether the remote memo changed since the baseline (C signal). */
  remoteChanged?: boolean;
}
export interface MergeConflict {
  timeStr: string;
  localBody: string;
  remoteBody: string;
}
export interface MergeBlockResult {
  /** The block body to write (entries joined by \n), markers NOT included. */
  block: string;
  /** Entries whose local text was kept because the user edited them. */
  conflicts: MergeConflict[];
  /** Count of entries replaced by remote content (same/unmodified). */
  replaced: number;
}

/**
 * Merge freshly-fetched remote entries into an existing sync-block body.
 *
 * For each NEW entry (keyed by its `- **HH:MM**` time label):
 *  - if the old block has an entry with the SAME time label, decide via
 *    {@link threeWayDecision}: 'same'/'takeRemote' -> take remote; 'keepLocal' ->
 *    keep the LOCAL text; 'conflict' -> keep the LOCAL text (record a conflict)
 *    so the user is never clobbered, and if the only difference is todo
 *    checkboxes (F2) keep local checks with the remote body merged.
 *  - otherwise append the remote entry.
 * Old entries not present in the new set are dropped (they were deleted
 * remotely) UNLESS they were locally edited (kept + conflict).
 *
 * Entries are emitted in the order of `newItems` (the remote order), with kept
 * local entries slotted at their time position.
 */
export interface MergeBlockOptions {
  /**
   * When true (full/force sync) old entries NOT present in newItems are dropped
   * (they were deleted remotely). When false (incremental) they are kept, so a
   * partial fetch never deletes entries it simply did not see.
   */
  prune?: boolean;
}

/** Merge freshly-fetched remote entries into an existing sync-block body. */
export function mergeBlockEntries(
  existingBlock: string,
  newItems: MergeEntryInput[],
  options: MergeBlockOptions = {},
): MergeBlockResult {
  const oldEntries = parseSyncEntries(existingBlock);
  // Index old entries by their "- **HH:MM**" label.
  const oldByTime = new Map<string, SyncEntry>();
  for (const e of oldEntries) {
    const m = e.body.match(/^- \*\*(\d{2}:\d{2})\*\*/);
    if (m) oldByTime.set(m[1], e);
  }

  const conflicts: MergeConflict[] = [];
  let replaced = 0;
  const out: string[] = [];

  for (const item of newItems) {
    const old = oldByTime.get(item.timeStr);
    if (!old) {
      out.push(item.newText); // brand new entry from remote
      continue;
    }
    const kind: ThreeWayKind = threeWayDecision(item.baseline, old.body, item.remoteChanged === true);

    if (kind === 'keepLocal') {
      out.push(old.body); // only local changed: keep it, no conflict
      continue;
    }
    if (kind === 'conflict') {
      // Only-checkbox difference is merged instead of treated as a hard conflict.
      if (isSameExceptTodoStates(stripPluginMarkers(old.body), stripPluginMarkers(item.newText))) {
        out.push(mergeTodoStates(old.body, stripPluginMarkers(item.newText)));
        replaced++;
        continue;
      }
      conflicts.push({
        timeStr: item.timeStr,
        localBody: entryVisibleBody(old.body),
        remoteBody: item.newText,
      });
      out.push(old.body); // keep the user's local version verbatim (incl. markers)
      continue;
    }
    // 'same' or 'takeRemote' -> take the remote entry
    out.push(item.newText);
    replaced++;
  }

  // Incremental sync: keep old entries the fetch did not mention (never treat
  // 'not fetched' as 'deleted'). Re-emit everything in chronological order.
  if (options.prune === false) {
    const mentioned = new Set(newItems.map((i) => i.timeStr));
    const allByTime = new Map<string, string>();
    for (const text of out) {
      const m = text.match(/^- \*\*(\d{2}:\d{2})\*\*/);
      if (m) allByTime.set(m[1], text);
    }
    for (const e of oldEntries) {
      const m = e.body.match(/^- \*\*(\d{2}:\d{2})\*\*/);
      if (m && !mentioned.has(m[1]) && !allByTime.has(m[1])) allByTime.set(m[1], e.body);
    }
    const ordered = Array.from(allByTime.entries()).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    return { block: ordered.map(([, v]) => v).join('\n'), conflicts, replaced };
  }

  return { block: out.join('\n'), conflicts, replaced };
}

// ---------------------------------------------------------------------------
// F5 — Tag collection & filtering
// ---------------------------------------------------------------------------

/** Blank out code segments so sample hashtags are not collected. */
export function stripCodeForTags(content: string): string {
  return (content || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/~~~[\s\S]*?~~~/g, ' ')
    .replace(/`[^`\n]*`/g, ' ');
}

/** A tag must contain at least one non-numeric, non-separator character. */
export function isValidTag(tag: string): boolean {
  return tag.length > 0 && /[^\d_\-/]/.test(tag);
}

/**
 * API tags plus inline `#hashtags`, de-duplicated, order preserved. Inline tags
 * are scanned outside code blocks; a tag may contain letters/numbers/_/-/.
 */
export function extractMemoTags(apiTags: string[], content: string): string[] {
  const tags = new Set<string>();
  const add = (raw: unknown) => {
    const tag = String(raw).replace(/^#/, '').trim();
    if (isValidTag(tag)) tags.add(tag);
  };
  for (const raw of apiTags || []) add(raw);
  const text = stripCodeForTags(content);
  const re = /(^|[\s(（])#([\p{L}\p{N}_/-]+)/gu;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) add(m[2]);
  return Array.from(tags);
}

/** `a, #b` -> ['a', 'b']. */
export function parseTagList(value: string): string[] {
  return String(value ?? '')
    .split(',')
    .map((tag) => tag.trim().replace(/^#/, ''))
    .filter(Boolean);
}

export interface TagFilter {
  include: string[];
  exclude: string[];
}

export function buildTagFilter(includeValue: string, excludeValue: string): TagFilter {
  return {
    include: parseTagList(includeValue).map((t) => t.toLowerCase()),
    exclude: parseTagList(excludeValue).map((t) => t.toLowerCase()),
  };
}

/** Empty include+exclude accepts everything. Exclude wins; include is a whitelist. */
export function matchesTagFilter(tags: string[], filter: TagFilter): boolean {
  if (filter.include.length === 0 && filter.exclude.length === 0) return true;
  const lowered = (tags || []).map((t) => t.toLowerCase());
  if (filter.exclude.some((t) => lowered.includes(t))) return false;
  if (filter.include.length > 0 && !filter.include.some((t) => lowered.includes(t))) return false;
  return true;
}

// ---------------------------------------------------------------------------
// F6 / F7 — memo selection: archived + local-deletion protection
// ---------------------------------------------------------------------------

/** A normalized memo subset relevant to selection decisions. */
export interface MemoSelect {
  id: string;
  /** Epoch seconds of creation. */
  createdAt: number;
  /** Epoch seconds of last activity (falls back to createdAt). */
  activityAt: number;
  state: string; // 'NORMAL' | 'ARCHIVED' | ...
  content: string;
  tags: string[];
}

export function isArchivedMemo(state: string): boolean {
  return String(state || '').toUpperCase() === 'ARCHIVED';
}

export interface SelectOptions {
  /** Force mode ignores cursors/ignore-lists and rebuilds everything. */
  force?: boolean;
  /** Only memos created at/after this epoch second (0 = no cutoff). */
  cutoffSeconds?: number;
  /** Only memos whose activity is strictly greater than this (0 = no bound). */
  cursor?: number;
  /** Skip archived memos. */
  skipArchived?: boolean;
  tagFilter?: TagFilter;
  /** Memo ids the user deleted locally (skip unless force). */
  ignoredIds?: ReadonlySet<string>;
  /**
   * Memo ids whose LOCAL copy is gone but that the baseline still knows about
   * (the user deleted the note file, or removed the entry from the note).
   * These bypass the cursor/cutoff gate so the next sync re-pulls them from
   * remote — otherwise the incremental cursor would silently skip them.
   * (ignoredIds / archived / tag filter still apply.)
   */
  restoreIds?: ReadonlySet<string>;
}

/**
 * Decide which remote memos to pull this run. A memo is SKIPPED when:
 *  - older than the cutoff,
 *  - not newer than the cursor (incremental),
 *  - in the ignore-list (locally deleted) unless force,
 *  - archived (when skipArchived),
 *  - rejected by the tag filter.
 * Memos in `restoreIds` (baselined but no longer present locally) bypass the
 * cutoff/cursor gates so a deleted local note is restored from remote.
 * Returns the surviving memos in creation order.
 */
export function selectMemosForPull<T extends MemoSelect>(memos: T[], opts: SelectOptions): T[] {
  const cutoff = opts.cutoffSeconds ?? 0;
  const cursor = opts.cursor ?? 0;
  const filter = opts.tagFilter ?? { include: [], exclude: [] };
  const ignored = opts.ignoredIds ?? new Set<string>();
  const restore = opts.restoreIds ?? new Set<string>();
  return memos
    .filter((m) => {
      const restoring = restore.has(m.id);
      if (!restoring && cutoff > 0 && m.createdAt < cutoff) return false;
      if (!opts.force && !restoring && cursor > 0 && m.activityAt <= cursor) return false;
      if (!opts.force && ignored.has(m.id)) return false;
      if (opts.skipArchived && isArchivedMemo(m.state)) return false;
      if (!matchesTagFilter(m.tags, filter)) return false;
      return true;
    })
    .sort((a, b) => a.createdAt - b.createdAt);
}

/**
 * Memo ids the baseline still tracks but that no longer appear in any local
 * note text (their `%%memos-id:<id>%%` marker is gone → the local note file
 * was deleted / the entry was removed). These need a re-pull even though the
 * incremental cursor says "already synced".
 */
export function findMissingBaselineIds(
  baselineIds: Iterable<string>,
  presentIds: ReadonlySet<string>,
): string[] {
  const out: string[] = [];
  for (const id of baselineIds) if (id && !presentIds.has(id)) out.push(id);
  return out;
}

/** Every `%%memos-id:<id>%%` id found in a note's text. */
export function extractMemoIds(text: string): string[] {
  const out: string[] = [];
  const re = /%%memos-id:([^%]+)%%/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text || '')) !== null) if (m[1]) out.push(m[1]);
  return out;
}

/** The next cursor after a successful pull: the max activityAt of pulled memos. */
export function computeNextCursor(pulled: MemoSelect[], previous: number): number {
  let max = previous;
  for (const m of pulled) if (m.activityAt > max) max = m.activityAt;
  return max;
}

// ---------------------------------------------------------------------------
// F8 — sync modes
// ---------------------------------------------------------------------------

export type SyncMode = 'smart' | 'incremental' | 'force';

/** Resolve how a requested mode behaves for pull selection. */
export function resolveSyncMode(mode: SyncMode): { force: boolean; useCursor: boolean } {
  if (mode === 'force') return { force: true, useCursor: false };
  if (mode === 'incremental') return { force: false, useCursor: true };
  // 'smart': incremental when we have a cursor, else a full fetch.
  return { force: false, useCursor: true };
}

// ---------------------------------------------------------------------------
// F9 — auto-sync scheduling decisions
// ---------------------------------------------------------------------------

/** "YYYY-MM-DD" local day key from epoch seconds. */
export function dayKey(seconds: number): string {
  const d = new Date(seconds * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
}

export interface AutoSyncState {
  /** profileId -> "YYYY-MM-DD" of the last successful sync day. */
  lastSyncDayByAccount: Record<string, string>;
}

/**
 * Whether a startup auto-sync should run for an account.
 *  - skipIfSyncedToday and this account already synced today -> false.
 *  - otherwise true.
 */
export function shouldAutoSyncOnStartup(
  nowSeconds: number,
  accountId: string,
  state: AutoSyncState,
  skipIfSyncedToday: boolean,
): boolean {
  if (!skipIfSyncedToday) return true;
  return state.lastSyncDayByAccount[accountId] !== dayKey(nowSeconds);
}

// ---------------------------------------------------------------------------
// F3 — cancellation token (pure state machine, no Obsidian API)
// ---------------------------------------------------------------------------

/** A one-way cancellation flag shared across the stages of a sync run. */
export class CancelToken {
  private cancelled = false;
  cancel(): void { this.cancelled = true; }
  get isCancelled(): boolean { return this.cancelled; }
}

// ---------------------------------------------------------------------------
// F10 — AI cleanup: default prompt builder (pure; HTTP lives in main.ts)
// ---------------------------------------------------------------------------

export interface AiPromptFlags {
  autoTags: boolean;
  autoSummary: boolean;
}

/**
 * Build the built-in "tidy a memo" system prompt in the given language.
 * Rebuilt from flags each run so toggling summary/tags changes the prompt
 * without the user editing text. A custom (non-default) template replaces it.
 */
export function buildDefaultAiPrompt(flags: AiPromptFlags, language: 'zh' | 'en' = 'zh'): string {
  const zh = language === 'zh';
  const rules = zh
    ? [
        '**只输出结果**：不要打招呼、自我介绍，也不要输出“以下是整理结果”，直接给出整理后的内容。',
        '**忠于原文**：只用原文已有的事实、观点、数字、日期和链接，不编造、不推测、不补充外部信息。',
        '**保持语言**：原文用什么语言就用什么语言，不要翻译。',
        '**内容量匹配**：原文简短就轻微润色，原文较长才用小标题和列表，不为凑篇幅扩写。',
        '**保留原意**：不改变作者的观点和语气，只优化表达、顺序和格式。',
      ]
    : [
        '**Output only the result**: no greetings or meta commentary; return the edited text directly.',
        '**Stay faithful**: use only facts/opinions/numbers/dates/links already present. Never invent.',
        '**Keep the language**: write in the same language as the input; do not translate.',
        '**Match the size**: polish lightly when short; use headings/lists only for longer notes.',
        '**Preserve intent**: keep the author’s views and tone; improve wording, order, format only.',
      ];
  const out: string[] = [];
  out.push(zh
    ? '你是一个 Markdown 笔记整理助手，在保留原意的前提下把一条 Memos 内容整理得更清晰易读。'
    : 'You are a Markdown note editor. Tidy up a single Memos entry without changing its meaning.');
  out.push('', zh ? '## 基本原则' : '## Ground rules');
  rules.forEach((r, i) => out.push(`${i + 1}. ${r}`));
  out.push('', zh ? '## 整理方式' : '## How to edit');
  for (const w of (zh
    ? ['修正明显的错别字和标点，不确定的保持原样', '合并重复表述，拆分过长句子', '原样保留链接、附件、代码块与已有标签', '适当使用 Markdown（列表、加粗、引用）', '关键术语用 **加粗**，避免整段加粗']
    : ['Fix obvious typos/punctuation; leave uncertain wording', 'Merge duplicates, split overlong sentences', 'Keep links, attachments, code blocks and existing tags verbatim', 'Use Markdown where it helps (lists, bold, quotes)', 'Bold key terms, never whole paragraphs'])) {
    out.push(`- ${w}`);
  }
  if (flags.autoSummary) out.push(zh ? '- 在开头用 1-2 句话概括核心内容，原文不足 50 字可省略' : '- Open with a 1-2 sentence summary; skip when under 50 chars');
  if (flags.autoTags) out.push(zh ? '- 在开头提取 2-5 个最能代表内容的标签，写成 #标签' : '- Start with 2-5 tags that best describe the content, as #tag');
  out.push('', zh ? '## 输出要求' : '## Output');
  out.push(zh ? '- 只输出整理后的 Markdown 正文，不要附带解释' : '- Output only the cleaned-up Markdown body, no commentary');
  if (flags.autoTags) out.push(zh ? '- 标签放在最前面，与正文之间空一行' : '- Put tags first, separated from the body by a blank line');
  return out.join('\n');
}

// ---------------------------------------------------------------------------
// F1 (B+C) — three-way edit decision using a data-side baseline
// ---------------------------------------------------------------------------

/**
 * What the plugin last remembered about one memo when it last synced it.
 *  - hash          : hash of the entry's VISIBLE body we wrote to disk.
 *  - remoteUpdated : the remote memo's updateTime (epoch seconds) we last saw.
 * Stored in plugin data (NOT in the note), keyed by account + memo id.
 */
export interface SyncBaseline {
  hash: string;
  remoteUpdated: number;
}

export type ThreeWayKind =
  | 'same'        // neither side changed -> nothing to do
  | 'takeRemote'  // only remote changed -> overwrite local with remote
  | 'keepLocal'   // only local changed -> keep local (no conflict)
  | 'conflict';   // BOTH changed -> keep local + back up remote to _conflicts

/**
 * Three-way decision from a stored baseline (B) plus the remote-change flag (C).
 *
 * @param baseline      what we last wrote and saw (undefined => not baselined).
 * @param localBody     the entry's CURRENT on-disk visible body.
 * @param remoteChanged whether the remote memo changed since the baseline (C).
 */
export function threeWayDecision(
  baseline: SyncBaseline | undefined,
  localBody: string,
  remoteChanged: boolean,
): ThreeWayKind {
  if (!baseline) {
    // First sync of this memo under the new scheme: converge to remote.
    return remoteChanged ? 'takeRemote' : 'same';
  }
  const localChanged = hashBody(entryVisibleBody(localBody)) !== baseline.hash;
  if (!localChanged && !remoteChanged) return 'same';
  if (localChanged && !remoteChanged) return 'keepLocal';
  if (!localChanged && remoteChanged) return 'takeRemote';
  return 'conflict';
}

/** The baseline to store AFTER accepting a remote entry (record what we wrote). */
export function baselineAfterRemote(body: string, remoteUpdated: number): SyncBaseline {
  return { hash: hashBody(entryVisibleBody(body)), remoteUpdated };
}

/** The baseline to store AFTER keeping the local entry (remote unchanged). */
export function baselineAfterLocal(localBody: string, previous: SyncBaseline): SyncBaseline {
  return { hash: hashBody(entryVisibleBody(localBody)), remoteUpdated: previous.remoteUpdated };
}

// ---------------------------------------------------------------------------
// Attachment round-trip helpers (pull dedup + note rendering)
// ---------------------------------------------------------------------------

/**
 * True when the markdown content already embeds/links a FILE with this basename
 * — via a markdown image/link `![](…/base)` or a wiki embed `![[base]]`/
 * `[[base]]` (optional alias/anchor). Used on pull so an attachment whose local
 * file is already shown inline does NOT also get a duplicate 📎 link line.
 */
export function contentLinksToBasename(content: string, base: string): boolean {
  if (!base) return false;
  const esc = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const md = new RegExp(`\\]\\([^)]*${esc}(?:[?#][^)]*)?\\)`, 'i');
  const wiki = new RegExp(`\\[\\[[^\\]|#]*${esc}(?:[|#][^\\]]*)?\\]\\]`, 'i');
  return md.test(content) || wiki.test(content);
}

/**
 * Render one synced entry INCLUDING its visible linked-only attachment lines
 * (e.g. "- 📎 [[file]]"). These are VISIBLE note text, never the hidden
 * `%%memos-att%%` uid marker (that marker is push-side bookkeeping only). This
 * is the single source of truth for the on-disk note format so pull/merge and
 * full-block rebuild stay identical.
 */
export function renderEntryWithLinks(
  timeStr: string,
  content: string,
  id: string | null,
  attLinks: string[] = [],
): string {
  let body = renderEntry(timeStr, content, id);
  if (attLinks.length > 0) body += `\n  ${attLinks.join(' ')}`;
  return body;
}

/**
 * Pick which local file path to REUSE for a server attachment uid, given the
 * reverse map entries (path -> attachment name) that matched this uid and exist
 * in the vault. Prefers a path whose basename the content already references,
 * else the first candidate; null when none.
 *
 * @param candidates array of { path, base } where `base` is path's basename.
 * @param content    the memo/note content (for the inline-reference preference).
 */
export function pickReusePath(
  candidates: { path: string; base: string }[],
  content: string,
): string | null {
  let fallback: string | null = null;
  for (const c of candidates) {
    if (content && contentLinksToBasename(content, c.base)) return c.path;
    if (!fallback) fallback = c.path;
  }
  return fallback;
}

// ---------------------------------------------------------------------------
// Incremental attachment push (add / remove attachments on re-push)
// ---------------------------------------------------------------------------

export interface AttachmentUpdatePlan {
  /** Update mask fragment for the PATCH, e.g. "content" or "content,attachments". */
  mask: 'content' | 'content,attachments';
  /** The attachment name list to send (undefined => omit the field entirely). */
  attachments: string[] | undefined;
}

/**
 * Decide how to PATCH a memo's attachments on push.
 *
 * Scenarios this must cover:
 *  1. create (no id)                 -> send whatever attachments exist.
 *  2. update, added attachments      -> send the full new set (server rebinds).
 *  3. update, removed some/all       -> MUST still send attachments (even []) with
 *     mask `content,attachments`, otherwise the server keeps the OLD set bound
 *     (a removed image stays visible on Memos).
 *  4. update, unchanged / none       -> still send the current set so add+remove
 *     round-trips are declarative.
 *
 * Guard: when the entry references LOCAL images but we resolved ZERO uids
 * (`currentUids` empty while `hadLocalRefs` true), that is an upload/resolve
 * FAILURE — do NOT send an empty set (would wipe real server attachments).
 * In that case fall back to content-only (leave attachments untouched).
 */
export function decideAttachmentUpdate(
  entryHasId: boolean,
  currentUids: string[],
  hadLocalRefs: boolean,
): AttachmentUpdatePlan {
  const uids = currentUids.filter((u, i) => u && currentUids.indexOf(u) === i); // dedupe, keep order
  const resolveFailed = hadLocalRefs && uids.length === 0;
  if (resolveFailed) return { mask: 'content', attachments: undefined };
  if (!entryHasId) {
    // Create: only send when non-empty.
    return uids.length > 0
      ? { mask: 'content,attachments', attachments: uids }
      : { mask: 'content', attachments: undefined };
  }
  // Update: always declare the full current set so removals take effect.
  return { mask: 'content,attachments', attachments: uids };
}

// ---------------------------------------------------------------------------
// F10 (v2) — manual AI tasks: polish body / generate tags (pure prompt logic)
// ---------------------------------------------------------------------------

/** What the user asked the AI to do for one memo. */
export type AiTaskKind = 'polish' | 'tags' | 'both';

export interface AiTaskFlags {
  polish: boolean;
  tags: boolean;
}

export function taskKindToFlags(kind: AiTaskKind): AiTaskFlags {
  if (kind === 'polish') return { polish: true, tags: false };
  if (kind === 'tags') return { polish: false, tags: true };
  return { polish: true, tags: true };
}

/**
 * Build the system prompt for a MANUAL AI task.
 *  - polish only : tidy wording/structure (no tags, no forced summary).
 *  - tags only   : return 2-5 hashtags for the content (no body rewrite).
 *  - both        : polish then append tags.
 * What "tags only" asks: output ONLY the tags (`#a #b ...`) so the caller can
 * append them to the entry without touching the body.
 */
export function buildAiTaskPrompt(kind: AiTaskKind, language: 'zh' | 'en' = 'zh'): string {
  const zh = language === 'zh';
  if (kind === 'tags') {
    return zh
      ? [
          '你是一个标签助手。根据用户给出的 Memos 内容，提取 2-5 个最能概括它的标签。',
          '要求：',
          '- 只输出标签本身，多个标签用空格分开，每个以 # 开头，例如：#工作 #会议',
          '- 不要输出任何解释、句子或正文',
          '- 优先复用内容里已有的 #标签；避免 #日常 这类泛化标签',
          '- 使用原文语言',
        ].join('\n')
      : [
          'You are a tagging assistant. Read the Memos content and pick 2-5 tags that best describe it.',
          'Rules:',
          '- Output ONLY the tags, space-separated, each starting with #, e.g. #work #meeting',
          '- No explanations, sentences, or body text',
          '- Reuse any #tags already in the content; avoid generic ones like #daily',
          '- Write tags in the same language as the content',
        ].join('\n');
  }
  // polish / both -> the existing built-in tidy prompt, with summary off (manual)
  // and tags on only for 'both'.
  return buildDefaultAiPrompt({ autoSummary: false, autoTags: kind === 'both' }, language);
}

/** Per-task custom prompt overrides (empty string => use the built-in default). */
export interface AiPromptOverrides {
  polish: string;
  tags: string;
}

/**
 * The DEFAULT system prompt for one task kind — what the settings textarea
 * shows when the user has not overridden it.
 */
export function defaultAiTaskPrompt(kind: AiTaskKind, language: 'zh' | 'en' = 'zh'): string {
  return buildAiTaskPrompt(kind, language);
}

/** Extra instruction appended to the polish prompt for the "both" task. */
function bothTagsInstruction(language: 'zh' | 'en'): string {
  return language === 'zh'
    ? '另外：在整理后的内容最前面另起一行，用 #标签 形式写上 2-5 个标签，与正文之间空一行。'
    : 'Also: put 2-5 tags as #tag on a new line at the very start, before the tidied body, separated from it by a blank line.';
}

/**
 * Resolve the system prompt for a task: the user's override when non-empty,
 * otherwise the built-in default. For 'both' the polish prompt is used plus a
 * tags instruction line.
 */
export function resolveAiTaskPrompt(
  kind: AiTaskKind,
  overrides: AiPromptOverrides,
  language: 'zh' | 'en' = 'zh',
): string {
  const polish = (overrides.polish || '').trim();
  const tags = (overrides.tags || '').trim();
  if (kind === 'tags') return tags || buildAiTaskPrompt('tags', language);
  if (kind === 'polish') return polish || buildAiTaskPrompt('polish', language);
  // both: polish prompt (override or default), plus the tags instruction.
  const base = polish || buildAiTaskPrompt('polish', language);
  return base + '\n\n' + bothTagsInstruction(language);
}

/** True when the model output looks like a tag line (used for the 'tags' task). */
export function looksLikeTagLine(text: string): boolean {
  const t = (text || '').trim();
  if (!t) return false;
  const tokens = t.split(/\s+/).filter(Boolean);
  return tokens.length > 0 && tokens.every((tok) => /^#[^\s#]+$/.test(tok));
}

/** Put a tag line in FRONT of a memo body, skipping tags already present. */
export function appendTagsToBody(body: string, tagLine: string): string {
  const incoming = (tagLine || '').match(/#[^\s#]+/g) || [];
  const existing = new Set((body || '').match(/#[^\s#]+/g) || []);
  const fresh = incoming.filter((t) => !existing.has(t));
  if (fresh.length === 0) return body;
  const base = (body || '').replace(/^\s+/, '');
  return base ? `${fresh.join(' ')}\n\n${base}` : fresh.join(' ');
}

/**
 * Normalise a tag: strip the leading `#`, trim, drop whitespace (tags never
 * contain spaces). Returns '' when the input is not a usable tag.
 */
export function normalizeTag(raw: string): string {
  const t = String(raw ?? '').trim().replace(/^#+/, '').replace(/\s+/g, '');
  return t.length > 0 ? t : '';
}

/**
 * Parse the model's tag output (or a user-typed tag list) into clean tags
 * (no `#` prefix). Tolerates newlines / commas / multiple #-runs, lower-case
 * de-dup is intentional so `#Work` and `#work` don't both survive.
 */
export function parseTagOutput(text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const re = /[#＃]\s*([^\s#＃,，、;；]+)/g;
  let m: RegExpExecArray | null;
  let matched = false;
  while ((m = re.exec(String(text || ''))) !== null) {
    matched = true;
    const t = normalizeTag(m[1]);
    if (!t || !isValidTag(t)) continue;
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key); out.push(t);
  }
  if (matched) return out;
  // No `#` at all: treat comma / newline separated plain words as tags.
  for (const part of String(text || '').split(/[\s,，、;；\n]+/)) {
    const t = normalizeTag(part);
    if (!t || !isValidTag(t)) continue;
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key); out.push(t);
  }
  return out;
}

/** Render a tag list back to a markdown hashtag line: ['a','b'] -> '#a #b'. */
export function formatTagLine(tags: string[]): string {
  return (tags || [])
    .map((t) => normalizeTag(t))
    .filter((t) => t.length > 0)
    .map((t) => '#' + t)
    .join(' ');
}

const TAG_ONLY_LINE_RE = /^\s*(?:#[^\s#]+\s*)+$/;

/**
 * Strip every leading line that is ONLY hashtags from a memo body. This is the
 * "tag position" of the entry (what applyTagsToBody writes / what an earlier
 * AI round produced) — removed before a fresh tag line is written, so the new
 * tags OVERWRITE the old ones instead of stacking up.
 */
export function stripLeadingTagLines(body: string): string {
  const lines = (body || '').split('\n');
  let start = 0;
  while (start < lines.length && lines[start].trim() === '') start++;
  while (start < lines.length && TAG_ONLY_LINE_RE.test(lines[start])) start++;
  return lines.slice(start).join('\n').replace(/^\s+/, '');
}

/**
 * Strip every TRAILING line that is ONLY hashtags from a memo body (the old
 * tag position used by earlier versions). Kept so tags written at the end by
 * older builds are still recognised and replaced instead of stacking up.
 */
export function stripTrailingTagLines(body: string): string {
  const lines = (body || '').split('\n');
  let end = lines.length;
  while (end > 0 && lines[end - 1].trim() === '') end--;
  while (end > 0 && TAG_ONLY_LINE_RE.test(lines[end - 1])) end--;
  return lines.slice(0, end).join('\n').replace(/\s+$/, '');
}

/**
 * OVERWRITE the tag position of a memo body with `tags`: strips any existing
 * leading (and legacy trailing) tag-only lines first, then puts the new tag
 * line in FRONT of the body. `tags` empty removes the tag lines.
 * Inline tags that live inside the sentence text are NOT touched.
 */
export function applyTagsToBody(body: string, tags: string[]): string {
  const base = stripLeadingTagLines(stripTrailingTagLines(body));
  const line = formatTagLine(tags);
  if (!line) return base;
  return base ? `${line}\n\n${base}` : line;
}

/** A hashtag that already appears in a body (inline or tag line), for the review UI. */
export function collectBodyTags(body: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of String(body || '').match(/#[^\s#]+/g) || []) {
    const t = normalizeTag(raw);
    if (!t) continue;
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key); out.push(t);
  }
  return out;
}

/**
 * Build a "line-trimmed" copy of `block` with a map from trimmed-text index
 * back to the original block index. parseSyncEntries TRIMS each line's end
 * (`clean = line...trimEnd()`), so an entry.body is NOT always an exact
 * substring of the raw block (e.g. "- **09:43** " with a trailing space, or a
 * blank line made of two spaces). Searching the trimmed copy finds it again.
 */
function trimLineEndsWithMap(block: string): { text: string; map: number[] } {
  const out: string[] = [];
  const map: number[] = [];
  let idx = 0;
  while (idx <= block.length) {
    const nl = block.indexOf('\n', idx);
    const lineEnd = nl < 0 ? block.length : nl;
    const line = block.slice(idx, lineEnd);
    const trimmed = line.replace(/\s+$/, '');
    for (let k = 0; k < trimmed.length; k++) { out.push(trimmed[k]); map.push(idx + k); }
    if (nl < 0) break;
    out.push('\n'); map.push(nl);
    idx = nl + 1;
  }
  return { text: out.join(''), map };
}

/**
 * Rewrite the tag position of the chosen entries inside ONE sync block text.
 * `edits` = [{ index, tags }] (index = position in parseSyncEntries(block)).
 * For each edited entry we rebuild its visible body with applyTagsToBody and
 * re-insert it in place, keeping the %%memos-id%% / %%memos-att%% comment lines
 * and every other entry byte-for-byte untouched (they live between entries).
 *
 * Matching: parseSyncEntries trims each line's trailing whitespace, so the
 * parsed entry.body may NOT be a verbatim substring of the raw block (a line
 * like "- **09:43** " has a trailing space, or a blank line holds spaces).
 * We therefore search a line-trimmed copy of the block (with an index map) so
 * those entries are found too — otherwise the whole rewrite silently no-ops.
 */
export function rebuildBlockWithTags(block: string, edits: { index: number; tags: string[] }[]): string {
  if (!edits || edits.length === 0) return block;
  const entries = parseSyncEntries(block);
  if (entries.length === 0) return block;
  const byIndex = new Map<number, string[]>();
  for (const e of edits) byIndex.set(e.index, e.tags);

  const { text: trimmed, map } = trimLineEndsWithMap(block);
  let out = '';
  let cursor = 0;   // position in the ORIGINAL block
  let tCursor = 0;  // position in the trimmed copy
  for (let i = 0; i < entries.length; i++) {
    const body = entries[i].body;
    const ti = trimmed.indexOf(body, tCursor);
    if (ti < 0 || ti >= map.length) return block; // cannot locate -> refuse to rewrite
    const start = map[ti];
    if (start < cursor) return block;
    let end = map[ti + body.length - 1] + 1;
    // swallow trailing spaces/tabs after the last matched char on the same line
    while (end < block.length && (block[end] === ' ' || block[end] === '\t')) end++;
    out += block.slice(cursor, start);
    if (byIndex.has(i)) {
      const contentBody = stripEntryTimePrefix(entryVisibleBody(body));
      const timeMatch = body.match(/^- \*\*(\d{2}:\d{2})\*\*/);
      const timeStr = timeMatch ? timeMatch[1] : '';
      const newVisible = applyTagsToBody(contentBody, byIndex.get(i) as string[]);
      out += (timeStr ? renderEntry(timeStr, newVisible, null) : newVisible);
    } else {
      out += block.slice(start, end);
    }
    cursor = end;
    tCursor = ti + body.length;
  }
  out += block.slice(cursor);
  return out;
}

/**
 * Replace ONE entry's body (index = position in parseSyncEntries(block)) with
 * `newBody`, tolerating the trailing-whitespace difference between the parsed
 * entry.body and the raw block (see rebuildBlockWithTags). Returns the block
 * unchanged when the entry cannot be located.
 */
export function replaceSyncEntryBody(block: string, index: number, newBody: string): string {
  const entries = parseSyncEntries(block);
  if (index < 0 || index >= entries.length) return block;
  const { text: trimmed, map } = trimLineEndsWithMap(block);
  let tCursor = 0;
  for (let i = 0; i <= index; i++) {
    const ti = trimmed.indexOf(entries[i].body, tCursor);
    if (ti < 0 || ti >= map.length) return block;
    if (i === index) {
      const start = map[ti];
      let end = map[ti + entries[i].body.length - 1] + 1;
      while (end < block.length && (block[end] === ' ' || block[end] === '\t')) end++;
      return block.slice(0, start) + newBody + block.slice(end);
    }
    tCursor = ti + entries[i].body.length;
  }
  return block;
}

// ---------------------------------------------------------------------------
// F10 (v3) — session-scoped AI run log (view-model only; never written to notes)
// ---------------------------------------------------------------------------

/** One AI call record shown in the "Memos AI" side panel (session-only). */
export interface AiRunRecord {
  id: number;
  /** Epoch ms when the task started. */
  startedAt: number;
  /** Epoch ms when it finished (0 while running). */
  endedAt: number;
  status: 'running' | 'done' | 'failed' | 'cancelled';
  /** What the user asked (polish / tags / both). */
  kind: 'polish' | 'tags' | 'both';
  /** File the AI ran for (path) + optional entry label. */
  filePath: string;
  entryTime: string;
  /** Model used. */
  model: string;
  /** Full prompt messages (system + user) and raw returned text (session only). */
  systemPrompt: string;
  userPrompt: string;
  response: string;
  /** Short error message when status==='failed'. */
  error: string;
  /** Whether the result was written back into the note. */
  written: boolean;
  /** Session-only undo snapshot (prev/new note text) — never persisted. */
  undo?: { prevText: string; newText: string };
}

let aiRecordSeq = 0;
export function nextAiRecordId(): number { return ++aiRecordSeq; }

/**
 * Max number of AI tag requests allowed IN FLIGHT at once (multi-entry batch).
 * This is a sliding window of 3 slots, NOT 3-item batches: with 5 entries the
 * first 3 go out together, and as soon as ANY one of them finishes the next
 * pending entry is sent — until all are done.
 */
export const AI_TAG_CONCURRENCY = 3;

/**
 * Run `worker` over `items` with at most `limit` in flight at any moment.
 * Results keep the SAME order as `items`. A rejected worker turns into
 * `{ ok:false, error }` for that item (the rest still run).
 * Pure Promise orchestration — no timers, no globals.
 */
export async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<Array<{ ok: true; value: R } | { ok: false; error: string }>> {
  const n = items.length;
  const results: Array<{ ok: true; value: R } | { ok: false; error: string }> = new Array<{ ok: true; value: R } | { ok: false; error: string }>(n);
  if (n === 0) return results;
  const size = Math.max(1, Math.min(Math.floor(limit) || 1, n));
  let next = 0;
  const run = async (): Promise<void> => {
    while (true) {
      const i = next++;
      if (i >= n) return;
      try {
        results[i] = { ok: true, value: await worker(items[i], i) };
      } catch (e) {
        results[i] = { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    }
  };
  const lanes: Promise<void>[] = [];
  for (let k = 0; k < size; k++) lanes.push(run());
  await Promise.all(lanes);
  return results;
}

/** Local clock time "HH:MM:SS" for an epoch-ms instant (0 => ""). */
export function formatAiRunTime(ms: number): string {
  if (!ms || ms <= 0) return '';
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

/** Duration text for a finished record (ms). */
export function aiRunDurationMs(rec: AiRunRecord): number {
  return rec.endedAt > 0 ? Math.max(0, rec.endedAt - rec.startedAt) : 0;
}

/**
 * A compact one-line summary for the panel row: "polish · gpt-4o-mini · 1.2s".
 * Pure, no side effects.
 */
export function aiRunSummary(rec: AiRunRecord): string {
  const dur = rec.endedAt > 0 ? `${(aiRunDurationMs(rec) / 1000).toFixed(1)}s` : '…';
  const when = formatAiRunTime(rec.startedAt);
  return (when ? `${when} · ` : '') + `${rec.kind} · ${rec.model || '—'} · ${dur}`;
}
