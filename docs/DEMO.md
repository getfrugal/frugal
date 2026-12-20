# Demo GIF and screenshots

The demo is the most important launch asset: most people decide from the first 10 seconds of the README. You record it; this is the shot list.

## Setup

- **Project:** a small public project, not one with private code. A fresh Vite + React app or a FastAPI starter works. Install its dependencies so `node_modules` or `.venv` exist.
- **Library:** pick one that changed after Claude's training data or recently had a big release (for example Tailwind v4, Next.js 15+, Pydantic 2, React 19). Write down one function whose signature changed.
- **Claude Desktop:** free plan, Chat tab, light theme, window about 1280×800, a new chat. Turn off every other extension so only Frugal shows.
- **Recorder:** [ScreenToGif](https://www.screentogif.com) (Windows, free) or the Xbox Game Bar recorder plus a GIF converter.

## GIF 1: "it finds the code" (15–20 seconds)

1. Type: *"Where is the login handled in my project?"* and send.
2. Show Claude calling `search_code`. Click the tool call open for a second so the snippet with `file:line` is visible.
3. Scroll to the footer line `~N tokens · saved ~M vs. pasting the files (estimate)` and hold for 2 seconds.

## GIF 2: "it uses your installed version" (20–25 seconds)

1. **Before**, with Frugal off: ask *"Write a function that uses `<library function>`."* Claude writes the older API. Run it, or show the error, in a terminal.
2. **After**, with Frugal on, in a new chat: the same question. Show Claude calling `lookup_api`, with the header `<package> <version> (installed) · from installed files, not training data`.
3. End on the working code.

Keep each GIF under 5 MB (about 10 fps, 900 px wide) so GitHub shows it inline.

## Screenshots

- `index_status` after a few questions, showing the session total of tokens used and saved. This is the "saved 21,000 tokens" image for Reddit and LinkedIn.
- The install screen after installing `frugal.mcpb` from Claude Desktop's Settings, with the folder picker. It shows how easy setup is.

## Where they go

Save them in `docs/` (for example `docs/demo-search.gif`) and replace the comment near the top of `README.md` with:

```markdown
<p align="center"><img src="docs/demo-search.gif" width="720" alt="Claude finds the login code with Frugal and saves about 4,000 tokens"></p>
```
