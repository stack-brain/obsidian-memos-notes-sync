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
