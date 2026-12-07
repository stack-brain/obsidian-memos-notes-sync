# Memos Notes Sync

[中文](README.zh.md) | **English**

**Memos Notes Sync** is an Obsidian plugin that syncs your self-hosted [Memos](https://github.com/usememos/memos) into your vault as daily notes, and pushes your notes back as Memos — attachments included, with non-destructive updates that never touch the parts of a note you wrote yourself.

It targets the calendar-versioned Memos (**26.x**, e.g. 26.11.0) REST API under `/api/*` (e.g. `/api/memos`, `/api/attachments`) and automatically falls back to the legacy `/api/v1/*` surface for older `0.x` servers.

> **Requirements**: Obsidian **1.8.7+**. On **1.13+** the settings panel uses the declarative API (searchable settings); on **1.8.7–1.12** it falls back to the classic settings layout — both are supported with one install.

## Highlights

- **API auto-adaptation**: tries `/api/*` (Memos 26.x) first, then `/api/v1/*` (Memos 0.x). Responses are validated as real JSON, so an HTML page is never mistaken for an empty list, and `nextPageToken` pagination is followed to fetch every memo.
- **Primary / fallback URLs**: configure a public URL and a LAN/local fallback (e.g. `http://127.0.0.1:5230`); the plugin switches automatically when the primary is unreachable.
- **Non-destructive sync blocks**: only the block delimited by customizable markers (default `<!-- MEMOS-SYNC-START -->` / `<!-- MEMOS-SYNC-END -->`) is updated — your own annotations elsewhere in the note are never overwritten.
- **Bidirectional, per file**: pull the remote memos for a day into a note, or push a note back to Memos. Entries already carrying a `%%memos-id%%` are **updated in place** (no duplicates); new entries are created.
- **Attachment round-trip**: download remote images/files locally and upload local attachments to Memos, keeping a stable local↔remote mapping so re-pushes never duplicate attachments.
- **Automatic sync**: optional sync-on-startup and a background sync interval, plus a sync-days window to bound how much history is pulled.

## Features in detail

### Sync & folders
- **Optional date-folder layout**: a template such as `YYYY/MM` places each note under a dated subfolder; the file name is always `YYYY-MM-DD.md`. Tokens: `YYYY` `YY` `MM` `M` `DD` `D`. Leave empty for a flat folder layout.
- **Sync days limit**: only sync memos created within the last *N* days (`0` = sync everything).
- **Sync on startup**: optionally sync automatically a few seconds after Obsidian opens.
- **Background sync interval**: periodically re-sync in the background (set `0` to disable).
- **Per-day grouping**: memos are grouped by their creation date and written into the matching daily note, sorted by time; one note can hold many memos.

### Pull (Memos → note)
- **Pull this file**: fetch the remote memos whose date maps to the current note's path and write them into the note's sync block.
- **Attachment localization**: images referenced in a memo are downloaded into the attachments folder and rewritten to clean relative links; attachments that are *attached* to a memo but not referenced in its text are added as `📎 [[file]]` links so nothing is lost.

### Push (note → Memos)
- **Push this file**: send the sync block to Memos. Entries with a `%%memos-id%%` are updated in place; entries without one are created. If the note has **no** markers yet, the whole body (YAML frontmatter skipped) is wrapped in a new marker block and pushed as a single memo.
- **Selection-aware**: if you have text selected, *push this file* pushes only the selection. There is also a dedicated **Push selection** command/menu item.
- **Safe selection push**: when a note already contains synced content, pushing only a selection asks for confirmation first, since it creates a **new** memo.
- **Deduplication & skip**: identical remote memos are reused instead of duplicated; unchanged entries are skipped; if an update fails and a create is retried, any orphan attachments uploaded for that entry are rolled back.
- **Code-block & blank-line friendly**: content starting with a code fence is placed on its own line (not glued to the time prefix), and blank lines inside content are preserved.

### Attachments
- **Download attachments** (pull): save remote images/files into a single fixed attachments folder and reference them with `![[file]]`-style links; works even when notes live in dated subfolders.
- **Push local attachments** (push): when pushing, move the note's local attachments into the attachments folder (Obsidian updates all links), upload them to Memos, and link them to the memo. The local note keeps local previews — no remote URL is written into your markdown.
- **Stable mapping**: a side-car `attachment-map.json` records local→remote attachment ids (keyed by path and by name+size), so moved/renamed files are still recognized and never re-uploaded unnecessarily.

### Markers
- **Customizable markers**: enter only the inner comment text — the surrounding `<!--` / `-->` are added automatically.
- **Validation**: at least 10 characters, must contain at least one special character, must not contain `<`/`>` or comment-edge syntax; instant feedback on invalid input.
- **Bulk rewrite on change**: changing a marker shows a confirmation dialog, then rewrites every `.md` under the target folder so existing sync blocks keep working (content between the markers is preserved).
- **Reset to default** with one click.

### Server, auth & UI
- **Access token via keychain**: on Obsidian 1.11.4+ the token is stored as a secret (system keychain); the plugin resolves the real value at runtime and still accepts a plaintext token from older installs.
- **Clear error reporting**: distinguishes missing config, an invalid/expired token (HTTP 401/403), a server that returns **0 memos** (empty account or bad token), and "no memos for this date".
- **Entry points**: a ribbon icon ("Sync Memos"), command-palette commands, and a right-click file-menu with *pull this file* / *push this file* / *push selection*.

## Installation

### From Obsidian Community Plugins
Search for **Memos Notes Sync** in *Settings → Community plugins → Browse* and install it.

### Manual install
1. Download `main.js` and `manifest.json` from the latest release (add `styles.css` if present).
2. Place them in `.obsidian/plugins/memos-notes-sync/` inside your vault folder (for example `MyVault/.obsidian/plugins/memos-notes-sync/`).
3. Enable **Memos Notes Sync** in *Settings → Community plugins*.

## Configuration

Open *Settings → Memos Notes Sync* and fill in:

| Section | Setting | Description |
| --- | --- | --- |
| Server connection | **Primary server URL** | Your Memos instance URL, e.g. `https://memos.example.com`. |
| | **Fallback server URL** | Local/LAN URL used if the primary is unreachable, e.g. `http://127.0.0.1:5230`. |
| | **Access token** | A Personal Access Token from *Memos → Settings → My Account*. Stored as a secret on Obsidian 1.11.4+. |
| Storage & folders | **Target notes folder** | Where daily Memos markdown files are saved. |
| | **Date folder format** | Subfolder template only (`YYYY YY MM M DD D`); file name stays `YYYY-MM-DD.md`. Empty = flat. |
| | **Attachments folder** | Where downloaded/uploaded attachments are stored (single fixed folder). |
| | **Download attachments** | Auto-download images/files and link them on pull. |
| | **Push local attachments** | Move + upload local attachments when pushing a note. |
| Sync markers | **Start / End marker** | Inner text of the sync block delimiters (delimiters auto-added). |
| | **Reset markers** | Restore the defaults. |
| Sync behavior | **Sync days limit** | Only sync the last *N* days (`0` = all). |
| | **Sync on startup** | Sync automatically shortly after Obsidian opens. |
| | **Background sync interval** | Minutes between periodic syncs (`0` = disabled). |

## Usage

- **Sync everything**: click the ribbon icon or run **Sync Memos now**.
- **Pull a day**: open a daily note and run **Pull this file (Memos → note)**, or right-click it → *Memos: pull this file*.
- **Push a note**: run **Push this file to Memos (note → Memos)**, or right-click → *Memos: push this file*.
- **Push just part of a note**: select text, then **Push selection to Memos** (or right-click → *Memos: push selection*).

The synced block in a note looks like this:

```markdown
<!-- MEMOS-SYNC-START -->
- **09:30** First memo of the day.
- **14:05** Second memo, with an image.
![photo](Attachments/photo.png)
<!-- MEMOS-SYNC-END -->
```

Each synced entry carries a hidden `%%memos-id:…%%` so later pushes update the same memo instead of creating a duplicate.

## Settings UI

![Settings UI](docs/images/settings-en.png)

## Development

```bash
npm install
npm run dev     # watch build
npm run build   # type-check + production bundle
```

Build output is `main.js` at the repository root, alongside `manifest.json`.

## License

[MIT](LICENSE)
