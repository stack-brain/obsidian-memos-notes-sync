# Memos Notes Sync

[中文](README.zh.md) | **English**

**Memos Notes Sync** is an Obsidian plugin that syncs your self-hosted [Memos](https://github.com/usememos/memos) into your vault as daily notes, and pushes your notes back as Memos — attachments included, with non-destructive updates that never touch the parts of a note you wrote yourself.

It supports both Memos API generations: the calendar-versioned **26.x** REST API under `/api/*` (e.g. `/api/memos`, `/api/attachments`) and the legacy **0.x** API under `/api/v1/*`. You pick the one your server uses **per account** in the settings (see "API version").

> **Requirements**: Obsidian **1.8.7+**. On **1.13+** the settings panel uses the declarative API (searchable settings); on **1.8.7–1.12** it falls back to the classic settings layout — both are supported with one install.

## Highlights

- **Multiple accounts (sub-accounts)**: keep a personal Memos and a work Memos in one install — each with its own server URL, token and folders. Each account has a name (Chinese or English) to tell them apart; folder and name uniqueness are validated to prevent collisions.
- **Per-note account routing**: when a note lives inside an account's target folder, sync/pull/push uses that account automatically (notices show the account name). If the note isn't in any account folder, the plugin asks which account to use (when more than one is enabled). Cross-account operations are blocked to avoid mistakes.
- **Manual API version (modern / legacy)**: choose `/api/*` (Memos 26.x+) or `/api/v1/*` (older 0.x) per account. Requests go to exactly one surface, so a 404 from the wrong version is turned into a clear "API version mismatch" message instead of a silent retry. A built-in **Diagnose API connection** command reports which endpoints answer, and an optional **debug log** prints every request URL/status to the console.
- **Primary / fallback URLs**: configure a public URL and a LAN/local fallback (e.g. `http://127.0.0.1:5230`); the plugin switches automatically when the primary is unreachable.
- **Non-destructive sync blocks**: only the block delimited by customizable markers (default `<!-- MEMOS-SYNC-START -->` / `<!-- MEMOS-SYNC-END -->`) is updated — your own annotations elsewhere in the note are never overwritten.
- **Bidirectional, per file**: pull the remote memos for a day into a note, or push a note back to Memos. Entries already carrying a `%%memos-id%%` are **updated in place** (no duplicates); new entries are created.
- **Attachment round-trip**: download remote images/files locally and upload local attachments to Memos, keeping a stable local↔remote mapping so re-pushes never duplicate attachments.
- **Automatic sync**: optional sync-on-startup and a background sync interval, plus a sync-days window to bound how much history is pulled.

## Features in detail

### Accounts (sub-accounts)
- **Multiple independent accounts**: add as many Memos accounts as you like. Each account has its own server URL, fallback, access token, target folder, attachments folder and sync-days window. A personal vault folder and a work vault folder can each mirror a different Memos server.
- **Account name & folder isolation**: each account has a name (Chinese or English) to tell them apart. Names must be unique (case-insensitive); target and attachments folders must not overlap between accounts.
- **Automatic account routing**: a note under account A's target folder always syncs against account A. When no note is open or it belongs to no account, and more than one account is enabled, you are asked to pick an account. A note belonging to account A is never operated on with account B.
- **Enable / disable / delete**: disabling an account keeps its config but excludes it from every operation; deleting (with confirmation) removes its config and stored secret but keeps the notes already synced in your vault.

### Sync & folders
- **Optional date-folder layout**: a template such as `YYYY/MM` places each note under a dated subfolder; the file name is always `YYYY-MM-DD.md`. Tokens: `YYYY` `YY` `MM` `M` `DD` `D`. Leave empty for a flat folder layout.
- **Sync days limit** (per account): only sync memos created within the last *N* days (`0` = sync everything).
- **Sync on startup** / **Background sync interval** (global): sync all enabled accounts on a schedule.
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
- **Download attachments** (pull): save remote images/files into the account's attachments folder and reference them with `![[file]]`-style links; works even when notes live in dated subfolders.
- **Push local attachments** (push): when pushing, move the note's local attachments into the attachments folder (Obsidian updates all links), upload them to Memos, and link them to the memo. The local note keeps local previews — no remote URL is written into your markdown.
- **Stable mapping**: attachments already uploaded are remembered, so moved/renamed files are still recognized and never re-uploaded unnecessarily.

### Markers
- **Global markers**: the start/end marker is configured **once** for all accounts — enter only the inner comment text, the surrounding `<!--` / `-->` are added automatically.
- **Validation**: at least 10 characters, must contain at least one special character, must not contain `<`/`>` or comment-edge syntax; instant feedback on invalid input.
- **Bulk rewrite on change**: changing a marker shows a confirmation dialog, then rewrites every synced note under each account's target folders so existing sync blocks keep working — content between the markers is preserved. Other files are untouched, and all synced notes are converted regardless of the sync-days window.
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

Open *Settings → Memos Notes Sync*. The page lists your **Memos accounts** (add / edit / enable / delete), followed by the **global sync markers** and **sync behavior**.

### Per-account settings (opened via "Add account" / "Edit")

| Setting | Description |
| --- | --- |
| **Account name** | Display name to tell accounts apart (e.g. `Personal` / `Work`). Must be unique. |
| **Primary server URL** | Your Memos instance URL, e.g. `https://memos.example.com`. |
| **Fallback server URL** | Local/LAN URL used if the primary is unreachable, e.g. `http://127.0.0.1:5230`. |
| **Access token** | A Personal Access Token from *Memos → Settings → My Account*. Stored as a secret on Obsidian 1.11.4+. |
| **API version** | Which Memos REST API this server uses: **Modern (/api)** for Memos 26.x+, or **Legacy (/api/v1)** for older 0.x servers. Pick wrong and requests 404 — run **Diagnose API connection** if unsure. |
| **Target notes folder** | Where this account's daily Memos markdown files are saved. Must not overlap another account. |
| **Date folder format** | Subfolder template only (`YYYY YY MM M DD D`); file name stays `YYYY-MM-DD.md`. Empty = flat. |
| **Attachments folder** | Where this account's attachments are stored (its own folder; not shared). |
| **Download attachments** | Auto-download images/files and link them on pull. |
| **Push local attachments** | Move + upload local attachments when pushing a note. |
| **Sync days limit** | Only sync the last *N* days (`0` = all). |

### Global settings

| Section | Setting | Description |
| --- | --- | --- |
| Sync markers | **Start / End marker** | Inner text of the sync block delimiters (delimiters auto-added); shared by all accounts. |
| | **Reset markers** | Restore the defaults. |
| Sync behavior | **Sync on startup** | Sync all enabled accounts shortly after Obsidian opens. |
| | **Background sync interval** | Minutes between periodic syncs of all enabled accounts (`0` = disabled). |
| | **Debug logging** | Print every Memos request URL/status to the developer console (default off) — useful for diagnosing 404s. |

## Usage

- **Sync everything (all accounts)**: run **Sync all Memos accounts**, or click the ribbon icon / **Sync Memos now** to sync the account matching the current note (or pick one).
- **Pull a day**: open a daily note and run **Pull this file (Memos → note)**, or right-click it → *Memos: pull this file*. The owning account is used automatically.
- **Push a note**: run **Push this file to Memos (note → Memos)**, or right-click → *Memos: push this file*.
- **Push just part of a note**: select text, then **Push selection to Memos** (or right-click → *Memos: push selection*).
- **Manage accounts**: *Settings → Memos Notes Sync* → add/edit/enable/delete accounts. Notices show the account name in brackets, e.g. `[Work] Pulling ...`.
- **Getting 404s / wrong server version?**: run **Diagnose API connection (print request URLs)** from the command palette — it reports the status of both `/api` and `/api/v1` for the current account so you can pick the right **API version**, or enable **Debug logging** to see every request URL.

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

Accounts overview (add / edit / enable, plus global markers & sync behavior):

![Accounts overview](docs/images/settings-list-en.png)

Editing a single account:

![Account edit page](docs/images/account-edit-en.png)

## Development

```bash
npm install
npm run dev     # watch build
npm run build   # type-check + production bundle
```

Build output is `main.js` at the repository root, alongside `manifest.json`.

## License

[MIT](LICENSE)
