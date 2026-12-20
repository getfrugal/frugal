import fs from "node:fs";
import path from "node:path";
import type { FolderLock } from "../safety/paths.js";

/** Virtual-environment folder names Frugal looks for inside the project. */
const VENV_NAMES = [".venv", "venv", "env", ".virtualenv"];

export interface PythonEnv {
  /** Folder name of the venv, relative to the project. */
  venvRel: string;
  sitePackages: string;
  pythonVersion: string | null;
}

export interface Dist {
  name: string;
  version: string;
  importNames: string[];
}

const IMPORT_NAME = /^[A-Za-z_]\w*$/;

export function isValidImportName(name: string): boolean {
  return IMPORT_NAME.test(name);
}

export function normalizeDistName(name: string): string {
  return name.toLowerCase().replace(/[-_.]+/g, "-");
}

function realInside(lock: FolderLock, abs: string): string | null {
  try {
    const real = fs.realpathSync.native(abs);
    return lock.isInside(real) ? real : null;
  } catch {
    return null;
  }
}

/** Find a virtual environment inside the project. Never runs Python. */
export function findPythonEnv(lock: FolderLock): PythonEnv | null {
  for (const name of VENV_NAMES) {
    const venv = realInside(lock, path.join(lock.root, name));
    if (!venv) continue;
    let sitePackages: string | null = realInside(lock, path.join(venv, "Lib", "site-packages"));
    if (!sitePackages) {
      try {
        const libDir = path.join(venv, "lib");
        const py = fs.readdirSync(libDir).find((d) => /^python3\.\d+$/.test(d));
        if (py) sitePackages = realInside(lock, path.join(libDir, py, "site-packages"));
      } catch {
        // not a POSIX venv
      }
    }
    if (!sitePackages) continue;
    let pythonVersion: string | null = null;
    try {
      const cfg = fs.readFileSync(path.join(venv, "pyvenv.cfg"), "utf8");
      pythonVersion = /^\s*version(?:_info)?\s*=\s*([\d.]+)/m.exec(cfg)?.[1] ?? null;
    } catch {
      // no pyvenv.cfg
    }
    return { venvRel: name, sitePackages, pythonVersion };
  }
  return null;
}

/**
 * Top-level import names from a dist-info RECORD file ("sklearn/__init__.py,sha256=…").
 * Newer packages ship RECORD but no top_level.txt.
 */
function importNamesFromRecord(recordPath: string): string[] {
  let text: string;
  try {
    text = fs.readFileSync(recordPath, "utf8");
  } catch {
    return [];
  }
  const names = new Set<string>();
  for (const line of text.split(/\r?\n/, 5000)) {
    const file = line.split(",")[0];
    if (!file || file.startsWith("..")) continue;
    const first = file.split("/")[0];
    if (first.endsWith(".dist-info") || first.endsWith(".data") || first === "__pycache__") continue;
    const name = first.endsWith(".py") ? first.slice(0, -3) : file.includes("/") ? first : "";
    if (isValidImportName(name) && !name.startsWith("_")) names.add(name);
  }
  return [...names];
}

/** Installed distributions in a site-packages folder, read from *.dist-info. */
export function listDists(sitePackages: string): Dist[] {
  let entries: string[];
  try {
    entries = fs.readdirSync(sitePackages);
  } catch {
    return [];
  }
  const dists: Dist[] = [];
  for (const entry of entries) {
    const m = /^(.+?)-([^-]+)\.(?:dist-info|egg-info)$/.exec(entry);
    if (!m) continue;
    const [, name, version] = m;
    let importNames: string[] = [];
    try {
      importNames = fs
        .readFileSync(path.join(sitePackages, entry, "top_level.txt"), "utf8")
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter((s) => isValidImportName(s));
    } catch {
      // no top_level.txt
    }
    if (importNames.length === 0) importNames = importNamesFromRecord(path.join(sitePackages, entry, "RECORD"));
    if (importNames.length === 0) importNames = [name.toLowerCase().replace(/[-.]/g, "_")];
    dists.push({ name, version, importNames });
  }
  return dists;
}

/** Package names listed in requirements.txt and pyproject.toml. */
export function declaredPythonDeps(root: string): { source: string; names: string[] } | null {
  const req = path.join(root, "requirements.txt");
  if (fs.existsSync(req)) {
    const names = fs
      .readFileSync(req, "utf8")
      .split(/\r?\n/)
      .map((l) => l.replace(/#.*/, "").trim())
      .filter((l) => l && !l.startsWith("-"))
      .map((l) => /^([A-Za-z0-9][A-Za-z0-9._-]*)/.exec(l)?.[1])
      .filter((n): n is string => Boolean(n));
    return { source: "requirements.txt", names };
  }
  const pyproject = path.join(root, "pyproject.toml");
  if (fs.existsSync(pyproject)) {
    const text = fs.readFileSync(pyproject, "utf8");
    const block = /^\s*dependencies\s*=\s*\[([\s\S]*?)\]/m.exec(text)?.[1] ?? "";
    const names = [...block.matchAll(/["']([A-Za-z0-9][A-Za-z0-9._-]*)/g)].map((m) => m[1]);
    return { source: "pyproject.toml", names };
  }
  return null;
}

export const PY_FRAMEWORKS: Record<string, string> = {
  django: "Django",
  flask: "Flask",
  fastapi: "FastAPI",
  streamlit: "Streamlit",
  pandas: "pandas",
  numpy: "NumPy",
  torch: "PyTorch",
  tensorflow: "TensorFlow",
  "scikit-learn": "scikit-learn",
  langchain: "LangChain",
  pydantic: "Pydantic",
  sqlalchemy: "SQLAlchemy",
  pytest: "pytest",
};
