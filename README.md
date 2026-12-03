# Memos Notes Sync

[中文](README.zh.md) | **English**

**Memos Notes Sync** is an Obsidian plugin that syncs your self-hosted [Memos](https://github.com/usememos/memos). It supports the current Memos (**v0.26+**) `/api/v1/memos` API out of the box and remains compatible with the legacy `/api/memos`.

> **Derivative work**: This project is a modified version based on [santimental0617-cyber/obsidian-memos-bridge](https://github.com/santimental0617-cyber/obsidian-memos-bridge). Thanks to the original author.

## Features
- **API auto-adaptation**: prefers `/api/v1/memos` and validates that responses are real JSON (so an HTML page is never mistaken for data); also supports legacy `/api/memos` and follows `nextPageToken` to fetch every memo.
- **Primary / fallback URLs**: configure a public URL and a LAN/local fallback (e.g. `http://127.0.0.1:5230`); the plugin switches automatically when the primary is unreachable.
- **Non-destructive partial updates**: updates only the synced block delimited by customizable markers (default `<!-- MEMOS-SYNC-START -->` and `<!-- MEMOS-SYNC-END -->`), never overwriting your own annotations elsewhere in the note.
- **Customizable markers**: configure the marker text (enter only the inner text — the `<!--` / `-->` are added automatically). Validation with instant feedback; when you change a marker you get a confirmation dialog, then all `.md` files under the target folder are bulk-rewritten.
- **Optional date-folder layout**: a template such as `YYYY/MM` places each note under a dated subfolder, with the file name always `YYYY-MM-DD.md`. Tokens: `YYYY` `YY` `MM` `M` `DD` `D`.
- **Attachment download & embedding**: downloads images/files into a fixed attachments folder and links them via `![[file]]` wikilinks (works even when notes live in dated subfolders).
- **Per-file pull / push**:
  - **Pull**: sync the remote memos for that day into the current note's block.
  - **Push**: send the local block to Memos. **Entries that already carry a `%%memos-id%%` are updated in place (no duplicates)**; new entries without an id are created. Multiple memos in one note are handled individually.
  - **Push selection**: push only the selected text and wrap it with markers in place.
  - For a note with no markers, **Push this file** skips YAML frontmatter and pushes the body as a single memo, wrapped in a new marker block.
- **Code-block & blank-line friendly**: content that starts with a code fence is placed on its own line (not glued to the time prefix); blank lines inside content are preserved on push.
- **Native folder suggestions**: the settings panel offers Obsidian's native fuzzy folder autocomplete.

## Settings (English UI)

![Settings UI (English)](docs/images/settings-en.png)
