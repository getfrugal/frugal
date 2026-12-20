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
  overviewChars: 1600,
  lookupChars: 2000,
};

/** Free-plan mode: every cap halved. */
const COMPACT: Limits = {
  snippets: 2,
  snippetLines: 20,
  searchChars: 2700,
  readLines: 100,
  overviewChars: 800,
  lookupChars: 1000,
};

export interface Config {
  root: string;
  compact: boolean;
  limits: Limits;
}

const USAGE = `Usage: frugal-code [project-folder] [--compact]

  project-folder  The folder Claude may read (default: the current folder).
  --compact       Free-plan mode: smaller results, fewer tokens.

Environment: FRUGAL_ROOT=<folder>, FRUGAL_COMPACT=1`;

export function parseConfig(argv: string[], env: NodeJS.ProcessEnv = process.env): Config {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.error(USAGE);
    process.exit(0);
  }
  const positional = argv.filter((a) => !a.startsWith("--"));
  const chosen = positional[0] ?? env.FRUGAL_ROOT;
  // An empty or unfilled setting must not fall back to the current folder: an
  // app may start the server from anywhere, and the user never chose that folder.
  if (chosen !== undefined && (chosen.trim() === "" || chosen.includes("${"))) {
    throw new Error("no project folder was chosen.");
  }
  const root = path.resolve(chosen ?? process.cwd());

  // Refuse folders that are clearly not a project: indexing them would be slow
  // and would expose far more than the user intends.
  const home = path.resolve(os.homedir());
  const isDriveRoot = path.parse(root).root === root || path.parse(root).root === root + path.sep;
  const same = (a: string, b: string) =>
    process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
  if (isDriveRoot || same(root, home)) {
    throw new Error(
      `${root} is ${isDriveRoot ? "a whole drive" : "the home folder"}, which would expose far more than one project. Choose a specific project folder, for example C:\\code\\my-app.`,
    );
  }

  // The one-click install passes its checkbox as "true" / "false".
  const compact = argv.includes("--compact") || /^(1|true|yes)$/i.test(env.FRUGAL_COMPACT ?? "");
  return { root, compact, limits: compact ? COMPACT : NORMAL };
}
