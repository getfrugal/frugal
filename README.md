<p align="center"><img src="assets/icon.svg" width="88" alt=""></p>

<h1 align="center">Frugal</h1>

<p align="center"><b>Token-saving project context for Claude.</b><br>
Claude sees your code without you pasting it, sends only the lines it needs,<br>and reads the library versions you actually installed. Free, local, read-only.</p>

<p align="center"><a href="https://github.com/getfrugal/frugal/releases/latest/download/frugal.mcpb"><b>⬇ Download for Claude Desktop</b></a> · <a href="#install">Other apps</a> · <a href="#faq">FAQ</a></p>

<p align="center"><img src="docs/demo.gif" width="720" alt="Frugal's real output on a sample project: search_code finds the login code in src/routes/auth.js and saves about 1,101 tokens; lookup_api reads the installed zod 4.6.7 and saves about 12,823 tokens."></p>

## Why

On Claude's free plan there's no Claude Code, so to get help with your project you paste files into the chat. That burns through your usage limit, and Claude still guesses at library APIs from its training data, which may be an older version than the one you installed.

Frugal is a small MCP server that runs on your computer and lets Claude:

- **Find the code itself.** Ask *"where is login handled?"* and Claude gets the 2–3 snippets that answer it, with `file:line`, instead of whole files.
- **Use your installed versions.** `lookup_api("pydantic.BaseModel.model_dump")` returns the real signature from *your* `.venv` or `node_modules`, offline, with no account or API key.
- **Show what it saved.** Every result ends with a line like `~1,422 tokens · saved ~4,371 vs. pasting the files (estimate)`.

## What it costs and saves

Measured on two real projects, a 17-file Express app and a 121-file FastAPI + React app, with 30 questions about their code:

| | Result |
| --- | --- |
| Right code in the top 3 results | 93% (28 of 30) |
| Tokens per search result | median 771, max 1,422 |
| Search time | under 40 ms |
| Install size | 286 KB, nothing else to download |

Frugal's five tool descriptions also cost a few hundred tokens on each message while it's switched on. Turn it off in chats that aren't about code.

## Install

### Claude Desktop (recommended)

1. Download **[frugal.mcpb](https://github.com/getfrugal/frugal/releases/latest/download/frugal.mcpb)**.
2. In Claude Desktop, open **Settings → Extensions → Advanced settings → Install Extension** and pick the file. Dragging the file into the Claude Desktop window or double-clicking it also works on some computers, but not always with the Microsoft Store version of Claude.
3. Choose your **project folder**: one project, such as `Documents\my-app`, not your whole drive or home folder.
4. In a new chat, ask: *"Give me an overview of my project."*

Claude Desktop runs Frugal with its own built-in Node.js, so there's nothing else to install. To switch projects, change the folder in **Settings → Extensions → Frugal**.

### Claude Code

Windows:

```powershell
claude mcp add frugal -- cmd /c npx -y frugal-code C:\path\to\my-project
```

macOS / Linux:

```bash
claude mcp add frugal -- npx -y frugal-code /path/to/my-project
```

### VS Code (Copilot agent mode)

Add `.vscode/mcp.json` to your project:

```json
{
  "servers": {
    "frugal": { "type": "stdio", "command": "npx", "args": ["-y", "frugal-code", "${workspaceFolder}"] }
  }
}
```

### Cursor and other MCP apps

Any app that runs local (stdio) MCP servers works. The command is `npx -y frugal-code <project-folder>`, which needs [Node.js](https://nodejs.org) 18 or newer.

### Claude Desktop, by hand

Open **Settings → Developer → Edit Config**. Use that button rather than looking for the file yourself, because the Microsoft Store version of Claude keeps it in an unusual folder. Add:

```json
{
  "mcpServers": {
    "frugal": {
      "command": "npx",
      "args": ["-y", "frugal-code", "C:\\Users\\you\\code\\my-project"]
    }
  }
}
```

Use double backslashes in Windows paths. Then fully quit Claude Desktop (right-click the tray icon → Quit) and reopen it.

## Tools

| Tool | What Claude gets |
| --- | --- |
| `project_overview` | Layout, languages, frameworks and installed package versions, in about 100–400 tokens |
| `search_code` | Up to 3 matching snippets with `file:line` |
| `read_file` | A line range of one file, capped at 200 lines |
| `lookup_api` | The real signature and docs of a function from the installed package: npm (types or JS source) and Python (`.venv`) |
| `index_status` | Indexing progress, skipped files, and tokens used vs. saved this session |

**Free-plan mode** halves every result size. Turn it on in the extension's settings, or add `--compact` after the project folder.

## Safety

- **Read-only.** No tool writes, deletes or runs anything. Frugal never runs your project's code.
- **One folder.** Every path is checked before and after links are resolved, so `..`, symlinks, junctions, network paths and alternate data streams can't reach outside the project. It refuses a whole drive or your home folder.
- **Secrets stay out.** `.env`, keys, certificates, `.git/`, `.ssh/`, credentials files and similar are never indexed or read. Known secret formats (API keys, tokens, private keys, passwords in URLs) are replaced with `[REDACTED]` before indexing and again before anything is returned.
- **Best effort.** Redaction can miss a secret written in plain prose. Frugal can't limit what other MCP servers you've installed can do.

## Privacy

Indexing and search run entirely on your computer. Only the snippets Claude asks for, after redaction, are sent to Claude. There's no telemetry, no account and no Frugal server. The search index is cached in your local app-data folder (`%LOCALAPPDATA%\frugal\cache` on Windows, `~/.cache/frugal` elsewhere), never inside your project.

## FAQ

**Will it use up my tokens?**
It's built to do the opposite. A search result is usually under 1,000 tokens, compared with several thousand for pasting the files. The tool descriptions add a few hundred tokens to each message while Frugal is on.

**Will it make Claude worse at coding?**
No. Claude decides when to call it, and you can still paste code whenever you like. Results include `file:line`, so you can check what Claude saw.

**Will it slow down my laptop?**
No. There's no AI model to download; search is a plain keyword index. The first index of a few hundred files takes seconds.

**Can it change or delete my files?**
No. It has no tools that write anything.

**Does it work on claude.ai in the browser or on my phone?**
No. It runs on your computer, so it needs the Claude Desktop app (Windows or macOS) or another local MCP app.

**How do I remove it?**
Remove it in **Settings → Extensions**. To delete the search index too, delete `%LOCALAPPDATA%\frugal`.

**Is it really free?**
Yes. It's MIT-licensed and runs on your machine. There's nothing to pay for and nothing to sign up for.

## Troubleshooting

- **Claude says "Frugal is installed but can't open the project".** The folder setting is empty, missing or too broad. Choose one project folder in **Settings → Extensions → Frugal**.
- **Frugal doesn't appear in the tools menu.** Fully quit Claude Desktop from the tray icon, not just the window, and reopen it.
- **Search results look old.** Frugal re-checks for changed files before a search, at most every 5 seconds. Ask Claude to run `index_status` to see when it last scanned.

## Tips for the free plan

- Start a new chat for each task. Old results stay in a chat and are re-read with every message.
- Ask specific questions: *"where is the login handled?"* beats *"explain my project"*.
- Turn Frugal off for chats that aren't about code.

## Development

```powershell
npm install
```

```powershell
npm test
```

```powershell
npm run build; npm run smoke
```

- `npm run build` type-checks and bundles the server into `dist/index.js`, which has no runtime dependencies.
- `npm run smoke` starts the built server over stdio, as Claude Desktop does, and calls every tool on this repo.
- `npm run pack:mcpb` builds the install file, `build/frugal.mcpb`.
- `node scripts/eval.mjs questions.json` scores search quality on your own question set (see the comment at the top of the script).
- `node scripts/probe.mjs <project> <tool> '<json>'` calls any tool on any project.

See [docs/SCOPE.md](docs/SCOPE.md) for the plan and [docs/RELEASING.md](docs/RELEASING.md) for publishing.

## License

[MIT](LICENSE). Frugal bundles open-source packages; their licenses ship in `dist/THIRD_PARTY_LICENSES.txt`.
