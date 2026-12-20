import os from "node:os";
import path from "node:path";

export interface Limits {
  /** Max snippets per search. */
  snippets: number;
  /** Max lines per search snippet. */
  snippetLines: number;
  /** Max characters in one search result. */
  searchChars: number;
  /** Max lines read_file returns. */
  readLines: number;
  /** Max characters read_file returns, so a few very long lines can't blow the budget. */
  readChars: number;
  /** Longer lines (minified code, data blobs) are cut to this many characters. */
  lineChars: number;
  /** Max characters in a project overview. */
  overviewChars: number;
  /** Max characters in an API lookup. */
  lookupChars: number;
}

const NORMAL: Limits = {
  snippets: 3,
  snippetLines: 40,
  // Leaves room for headers and the footer, so a result stays under ~1,500 tokens.
  searchChars: 5400,
  readLines: 200,
  readChars: 16000,
  lineChars: 400,
  overviewChars: 1600,
  lookupChars: 2000,
};

/** Free-plan mode: every cap halved. */
const COMPACT: Limits = {
  snippets: 2,
  snippetLines: 20,
  searchChars: 2700,
  readLines: 100,
  readChars: 8000,
  lineChars: 240,
  overviewChars: 800,
  lookupChars: 1000,
};

export interface Config {
  /** The folders the user chose: projects, or folders that hold projects. */
  roots: string[];
  compact: boolean;
  limits: Limits;
}

const USAGE = `Usage: frugal-code [folder ...] [--compact]

  folder     A project folder, or a folder that holds projects (several allowed).
             Default: the current folder.
  --compact  Free-plan mode: smaller results, fewer tokens.

Environment: FRUGAL_ROOT=<folder>, FRUGAL_COMPACT=1`;

const same = (a: string, b: string) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);

/** Refuse folders that would expose far more than the user's code. */
function checkFolder(chosen: string): string {
  // An empty or unfilled setting must not fall back to the current folder: an
  // app may start the server from anywhere, and the user never chose that folder.
  if (chosen.trim() === "" || chosen.includes("${")) throw new Error("no project folder was chosen.");
  const root = path.resolve(chosen);
  const home = path.resolve(os.homedir());
  const isDriveRoot = path.parse(root).root === root || path.parse(root).root === root + path.sep;
  if (isDriveRoot || same(root, home)) {
    throw new Error(
      `${root} is ${isDriveRoot ? "a whole drive" : "the home folder"}, which would expose far more than your code. Choose your project folders, or a folder that holds them, for example C:\\code.`,
    );
  }
  return root;
}

export function parseConfig(argv: string[], env: NodeJS.ProcessEnv = process.env): Config {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.error(USAGE);
    process.exit(0);
  }
  let chosen = argv.filter((a) => !a.startsWith("--"));
  if (chosen.length === 0 && env.FRUGAL_ROOT !== undefined) chosen = [env.FRUGAL_ROOT];
  if (chosen.length === 0) {
    // The Claude Desktop install always passes the chosen folders. None at all
    // means the setting is empty, so don't guess with the current folder.
    if (env.FRUGAL_REQUIRE_FOLDER === "1") throw new Error("no project folder was chosen.");
    chosen = [process.cwd()];
  }

  const roots: string[] = [];
  for (const c of chosen) {
    const root = checkFolder(c);
    if (!roots.some((r) => same(r, root))) roots.push(root);
  }

  // The Claude Desktop install passes its checkbox as "true" / "false".
  const compact = argv.includes("--compact") || /^(1|true|yes)$/i.test(env.FRUGAL_COMPACT ?? "");
  return { roots, compact, limits: compact ? COMPACT : NORMAL };
}
