import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import MiniSearch from "minisearch";
import type { FolderLock } from "../safety/paths.js";
import { redact } from "../safety/redact.js";
import { chunkFile, type Chunk } from "./chunk.js";
import { expansions, processTerm, queryTerms, tokenize } from "./tokenize.js";
import { looksBinary, walkProject, type SkipCounts, type WalkedFile } from "./walk.js";

/** Bump when chunking or redaction changes, so old caches are rebuilt. */
// 3: rebuilds caches written before 0.1.1, which added sections for Java, C/C++, C#,
// Go, Kotlin, PHP and more.
// 4: drops .envrc and .dev.vars from old caches and redacts unquoted secrets (0.1.4).
const CACHE_VERSION = 4;
/** Re-check the disk for changes at most this often. */
const RESCAN_INTERVAL_MS = 5_000;

interface FileEntry {
  size: number;
  mtimeMs: number;
  lines: number;
  chunks: Chunk[];
}

interface CacheFile {
  version: number;
  root: string;
  files: Record<string, FileEntry>;
}

export interface SearchHit {
  chunk: Chunk;
  score: number;
}

export interface IndexStats {
  state: "starting" | "indexing" | "ready" | "error";
  filesIndexed: number;
  chunks: number;
  progressDone: number;
  progressTotal: number;
  skipped: SkipCounts & { binary: number };
  truncated: boolean;
  lastScan: Date | null;
  error?: string;
  /** How many times the search index was built; lets tests check refreshes skip it. */
  rebuilds?: number;
}

/**
 * Prose and tests use the same words as questions do, so they would otherwise
 * outrank the code that implements the thing. They still appear, just lower.
 */
export function documentWeight(rel: string): number {
  const lower = rel.toLowerCase();
  if (/\.(md|mdx|txt|rst)$/.test(lower)) return 0.5;
  if (/(^|\/)(tests?|__tests__|spec)\//.test(lower) || /(^|\/)test_[^/]*$|[._](test|spec)\.[^/]+$/.test(lower)) return 0.6;
  return 1;
}

function defaultCacheDir(): string {
  const base = process.env.LOCALAPPDATA ?? process.env.XDG_CACHE_HOME ?? path.join(os.homedir(), ".cache");
  return path.join(base, "frugal", "cache");
}

export class ProjectIndex {
  private files = new Map<string, FileEntry>();
  private mini = ProjectIndex.newMini();
  private stats: IndexStats = {
    state: "starting",
    filesIndexed: 0,
    chunks: 0,
    progressDone: 0,
    progressTotal: 0,
    skipped: { sensitive: 0, tooLarge: 0, notText: 0, ignored: 0, binary: 0 },
    truncated: false,
    lastScan: null,
  };
  private ready: Promise<void> | null = null;
  private searchBuilt = false;
  private rescanning: Promise<void> | null = null;
  private readonly cachePath: string;

  constructor(
    private readonly lock: FolderLock,
    cacheDir: string = defaultCacheDir(),
  ) {
    const hash = crypto.createHash("sha1").update(lock.root.toLowerCase()).digest("hex").slice(0, 16);
    this.cachePath = path.join(cacheDir, `${hash}.json`);
  }

  private static newMini(): MiniSearch<Chunk> {
    return new MiniSearch<Chunk>({
      idField: "id",
      fields: ["symbols", "path", "text"],
      extractField: (doc, field) => {
        if (field === "symbols") return doc.symbols.join(" ");
        return (doc as unknown as Record<string, string>)[field];
      },
      tokenize,
      processTerm,
      searchOptions: {
        boost: { symbols: 3, path: 2 },
        boostDocument: (id) => documentWeight(String(id).split("#")[0]),
        prefix: (term) => term.length >= 4,
        fuzzy: (term) => (term.length >= 7 ? 0.15 : false),
        combineWith: "OR",
      },
    });
  }

  getStats(): IndexStats {
    return { ...this.stats, skipped: { ...this.stats.skipped } };
  }

  /** Start indexing (once). Tools await `whenReady()` before searching. */
  start(): Promise<void> {
    if (!this.ready) {
      this.ready = this.build().catch((err: unknown) => {
        this.stats.state = "error";
        this.stats.error = err instanceof Error ? err.message : String(err);
      });
    }
    return this.ready;
  }

  whenReady(): Promise<void> {
    return this.start();
  }

  /** All indexed files with their size, for overviews and savings estimates. */
  listFiles(): Array<{ rel: string; size: number; lines: number }> {
    return [...this.files.entries()].map(([rel, f]) => ({ rel, size: f.size, lines: f.lines }));
  }

  fileSize(rel: string): number | undefined {
    return this.files.get(rel)?.size;
  }

  private loadCache(): Record<string, FileEntry> {
    try {
      const data = JSON.parse(fs.readFileSync(this.cachePath, "utf8")) as CacheFile;
      if (data.version === CACHE_VERSION && data.root === this.lock.root) return data.files;
    } catch {
      // Missing or unreadable cache: rebuild.
    }
    return {};
  }

  private saveCache(): void {
    try {
      fs.mkdirSync(path.dirname(this.cachePath), { recursive: true });
      const data: CacheFile = { version: CACHE_VERSION, root: this.lock.root, files: Object.fromEntries(this.files) };
      fs.writeFileSync(this.cachePath, JSON.stringify(data));
    } catch (err) {
      console.error("[frugal] could not write index cache:", err);
    }
  }

  private indexFile(file: WalkedFile): FileEntry | null {
    let buf: Buffer;
    try {
      buf = fs.readFileSync(file.abs);
    } catch {
      return null;
    }
    if (looksBinary(buf)) {
      this.stats.skipped.binary++;
      return null;
    }
    const { text } = redact(buf.toString("utf8"));
    return {
      size: file.size,
      mtimeMs: file.mtimeMs,
      lines: text.split(/\r?\n/).length,
      chunks: chunkFile(file.rel, text),
    };
  }

  /** Walk the project and (re)index changed files. Yields to the event loop as it goes. */
  private async build(): Promise<void> {
    this.stats.state = "indexing";
    const cached = this.files.size > 0 ? Object.fromEntries(this.files) : this.loadCache();
    const walk = walkProject(this.lock);
    this.stats.skipped = { ...walk.skipped, binary: 0 };
    this.stats.truncated = walk.truncated;
    this.stats.progressTotal = walk.files.length;
    this.stats.progressDone = 0;

    const next = new Map<string, FileEntry>();
    let changed = false;
    for (const [i, file] of walk.files.entries()) {
      const old = cached[file.rel];
      if (old && old.size === file.size && old.mtimeMs === file.mtimeMs) {
        next.set(file.rel, old);
      } else {
        const entry = this.indexFile(file);
        if (entry) next.set(file.rel, entry);
        changed = true;
      }
      this.stats.progressDone = i + 1;
      if (i % 200 === 199) await new Promise((r) => setImmediate(r));
    }
    if (Object.keys(cached).length !== next.size) changed = true;

    this.files = next;
    // A refresh with no edits keeps the existing search index: rebuilding it is the slow part on big projects.
    if (changed || !this.searchBuilt) this.rebuildSearch();
    this.stats.state = "ready";
    this.stats.lastScan = new Date();
    if (changed) this.saveCache();
  }

  private rebuildSearch(): void {
    this.mini = ProjectIndex.newMini();
    const all = [...this.files.values()].flatMap((f) => f.chunks);
    this.mini.addAll(all);
    this.searchBuilt = true;
    this.stats.rebuilds = (this.stats.rebuilds ?? 0) + 1;
    this.stats.filesIndexed = this.files.size;
    this.stats.chunks = all.length;
  }

  /** Re-scan for edits if the last scan is older than a few seconds. */
  async refreshIfStale(): Promise<void> {
    await this.whenReady();
    if (this.rescanning) return this.rescanning;
    const last = this.stats.lastScan?.getTime() ?? 0;
    if (Date.now() - last < RESCAN_INTERVAL_MS) return;
    this.rescanning = this.build().finally(() => {
      this.rescanning = null;
    });
    return this.rescanning;
  }

  /** Chunks of one file that lie inside [start, end], in line order. */
  chunksInRange(rel: string, start: number, end: number): Chunk[] {
    const entry = this.files.get(rel);
    if (!entry) return [];
    return entry.chunks.filter((c) => c.start >= start && c.end <= end).sort((a, b) => a.start - b.start);
  }

  getChunk(id: string): Chunk | undefined {
    const [rel] = id.split("#");
    return this.files.get(rel)?.chunks.find((c) => c.id === id);
  }

  /**
   * Ranked chunks for a query. Weak matches (under 30% of the best score) are
   * dropped so Claude never receives filler.
   */
  search(query: string, limit = 8): SearchHit[] {
    if (queryTerms(query).length === 0) return [];
    const scores = new Map<string, number>();
    for (const r of this.mini.search(query)) scores.set(String(r.id), r.score);
    // Acronyms and abbreviations count for less than the words actually typed,
    // and only exact matches count (no prefix or fuzzy), since they are short.
    const extra = expansions(query);
    if (extra.length > 0) {
      for (const r of this.mini.search(extra.join(" "), { prefix: false, fuzzy: false })) {
        const id = String(r.id);
        scores.set(id, (scores.get(id) ?? 0) + r.score * 0.6);
      }
    }
    const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1]);
    if (ranked.length === 0) return [];
    const top = ranked[0][1];
    const hits: SearchHit[] = [];
    for (const [id, score] of ranked) {
      if (score < top * 0.3) break;
      const chunk = this.getChunk(id);
      if (chunk) hits.push({ chunk, score });
      if (hits.length >= limit) break;
    }
    return hits;
  }
}
