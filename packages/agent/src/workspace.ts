import { lstat, mkdir, readFile, readdir, realpath, rm, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { createTwoFilesPatch } from "diff";
import { IGNORED_DIRS, LIMITS, PolicyError, isTestPath, normalizeRepoPath, packageScriptViolation, writeViolation, type PatchFile } from "./policy.js";

export type FileChange = PatchFile;

function isBinary(buffer: Buffer) {
  const sample = buffer.subarray(0, 8000);
  return sample.includes(0);
}

function countOccurrences(haystack: string, needle: string) {
  if (!needle) return 0;
  let count = 0;
  let index = haystack.indexOf(needle);
  while (index !== -1) {
    count += 1;
    index = haystack.indexOf(needle, index + needle.length);
  }
  return count;
}

export class Workspace {
  private readonly originals = new Map<string, string | null>();
  private readonly current = new Map<string, string | null>();

  private constructor(readonly root: string) {}

  static async open(root: string) {
    return new Workspace(await realpath(root));
  }

  private async assertNoSymlinks(repoPath: string) {
    if (!repoPath) return;
    const parts = repoPath.split("/");
    let cursor = this.root;
    for (const part of parts) {
      cursor = path.join(cursor, part);
      try {
        const info = await lstat(cursor);
        if (info.isSymbolicLink()) throw new PolicyError(`${repoPath} goes through a symbolic link, which is not allowed.`);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
        throw error;
      }
    }
  }

  private async resolve(input: string, forWrite: boolean) {
    const rel = normalizeRepoPath(input);
    if (forWrite) {
      const violation = writeViolation(rel);
      if (violation) throw new PolicyError(violation);
    }
    await this.assertNoSymlinks(rel);
    return { rel, abs: path.join(this.root, rel) };
  }

  private async readIfExists(abs: string): Promise<string | null> {
    try {
      const info = await lstat(abs);
      if (!info.isFile()) return null;
      return await readFile(abs, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  private async remember(rel: string, abs: string) {
    if (this.originals.has(rel)) return;
    if (this.originals.size >= LIMITS.maxChangedFiles) {
      throw new PolicyError(`You can change at most ${LIMITS.maxChangedFiles} files in one run.`);
    }
    this.originals.set(rel, await this.readIfExists(abs));
  }

  async list(dir = "", depth = 3) {
    const { rel, abs } = await this.resolve(dir, false);
    const lines: string[] = [];
    let truncated = false;
    const walk = async (relDir: string, absDir: string, level: number) => {
      const entries = await readdir(absDir, { withFileTypes: true });
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (lines.length >= LIMITS.maxListEntries) {
          truncated = true;
          return;
        }
        const childRel = relDir ? `${relDir}/${entry.name}` : entry.name;
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) {
          if (IGNORED_DIRS.has(entry.name)) continue;
          lines.push(`${childRel}/`);
          if (level < depth) await walk(childRel, path.join(absDir, entry.name), level + 1);
        } else if (entry.isFile()) {
          lines.push(childRel);
        }
      }
    };
    const info = await lstat(abs).catch(() => null);
    if (!info || !info.isDirectory()) throw new PolicyError(`${rel || "."} is not a directory.`);
    await walk(rel, abs, 1);
    if (truncated) lines.push(`... listing truncated at ${LIMITS.maxListEntries} entries; list a subdirectory to see more.`);
    return lines.length ? lines.join("\n") : "(empty directory)";
  }

  async read(file: string, startLine?: number | null, endLine?: number | null, maxBytes: number = LIMITS.maxReadBytes) {
    const { rel, abs } = await this.resolve(file, false);
    const info = await lstat(abs).catch(() => null);
    if (!info || !info.isFile()) throw new PolicyError(`${rel} does not exist or is not a file.`);
    const buffer = await readFile(abs);
    if (isBinary(buffer)) throw new PolicyError(`${rel} is a binary file.`);
    const lines = buffer.toString("utf8").split("\n");
    const start = Math.max(1, startLine ?? 1);
    const end = Math.min(lines.length, endLine ?? start + LIMITS.maxReadLines - 1, start + LIMITS.maxReadLines - 1);
    const out: string[] = [];
    let bytes = 0;
    let last = start - 1;
    for (let n = start; n <= end; n += 1) {
      const line = `${n}| ${lines[n - 1]}`;
      bytes += line.length + 1;
      if (bytes > Math.min(maxBytes, LIMITS.maxReadBytes) && out.length > 0) break;
      out.push(line);
      last = n;
    }
    const header = `${rel} (lines ${start}-${last} of ${lines.length})`;
    const footer = last < lines.length ? `\n... more lines follow; call read_file with startLine ${last + 1} to continue.` : "";
    return `${header}\n${out.join("\n")}${footer}`;
  }

  async search(query: string, options: { dir?: string | null; regex?: boolean | null } = {}) {
    if (!query) throw new PolicyError("The search query is empty.");
    let matcher: (line: string) => boolean;
    if (options.regex) {
      let pattern: RegExp;
      try {
        pattern = new RegExp(query, "i");
      } catch (error) {
        throw new PolicyError(`Invalid regular expression: ${(error as Error).message}`);
      }
      matcher = (line) => pattern.test(line);
    } else {
      const needle = query.toLowerCase();
      matcher = (line) => line.toLowerCase().includes(needle);
    }
    const { rel, abs } = await this.resolve(options.dir ?? "", false);
    const results: string[] = [];
    let truncated = false;
    const walk = async (relDir: string, absDir: string) => {
      const entries = await readdir(absDir, { withFileTypes: true });
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (truncated) return;
        if (entry.isSymbolicLink()) continue;
        const childRel = relDir ? `${relDir}/${entry.name}` : entry.name;
        const childAbs = path.join(absDir, entry.name);
        if (entry.isDirectory()) {
          if (!IGNORED_DIRS.has(entry.name)) await walk(childRel, childAbs);
          continue;
        }
        if (!entry.isFile()) continue;
        const info = await lstat(childAbs);
        if (info.size > LIMITS.maxSearchFileBytes) continue;
        const buffer = await readFile(childAbs);
        if (isBinary(buffer)) continue;
        const lines = buffer.toString("utf8").split("\n");
        for (let i = 0; i < lines.length; i += 1) {
          if (matcher(lines[i])) {
            results.push(`${childRel}:${i + 1}: ${lines[i].trim().slice(0, 200)}`);
            if (results.length >= LIMITS.maxSearchResults) {
              truncated = true;
              return;
            }
          }
        }
      }
    };
    const info = await lstat(abs).catch(() => null);
    if (!info) throw new PolicyError(`${rel} does not exist.`);
    if (info.isDirectory()) await walk(rel, abs);
    else await walk(path.posix.dirname(rel) === "." ? "" : path.posix.dirname(rel), path.dirname(abs));
    if (results.length === 0) return `No matches for "${query}".`;
    return results.join("\n") + (truncated ? `\n... stopped after ${LIMITS.maxSearchResults} matches; narrow the search.` : "");
  }

  async write(file: string, content: string) {
    const { rel, abs } = await this.resolve(file, true);
    if (Buffer.byteLength(content, "utf8") > LIMITS.maxFileBytes) {
      throw new PolicyError(`Files larger than ${LIMITS.maxFileBytes} bytes cannot be written.`);
    }
    const existing = await lstat(abs).catch(() => null);
    if (existing && !existing.isFile()) throw new PolicyError(`${rel} exists and is not a regular file.`);
    await this.remember(rel, abs);
    const before = this.originals.get(rel) ?? null;
    if (path.posix.basename(rel) === "package.json") {
      const violation = packageScriptViolation(before, content);
      if (violation) throw new PolicyError(violation);
    }
    if (content.length > 0 && !content.endsWith("\n") && (before === null || before.endsWith("\n"))) {
      content += before?.endsWith("\r\n") ? "\r\n" : "\n";
    }
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, content, "utf8");
    this.current.set(rel, content);
    return { path: rel, created: existing === null };
  }

  async edit(file: string, oldText: string, newText: string) {
    const { rel, abs } = await this.resolve(file, true);
    const text = await this.readIfExists(abs);
    if (text === null) throw new PolicyError(`${rel} does not exist. Use write_file to create it.`);
    let search = oldText;
    let replacement = newText;
    if (text.includes("\r\n") && !oldText.includes("\r\n")) {
      search = oldText.replace(/\n/g, "\r\n");
      replacement = newText.replace(/\n/g, "\r\n");
    }
    const count = countOccurrences(text, search);
    if (count === 0) {
      throw new PolicyError(`oldText was not found in ${rel}. Read the file again and copy the exact text, including indentation.`);
    }
    if (count > 1) {
      throw new PolicyError(`oldText appears ${count} times in ${rel}. Include more surrounding lines so it matches exactly once.`);
    }
    const index = text.indexOf(search);
    const updated = text.slice(0, index) + replacement + text.slice(index + search.length);
    await this.write(rel, updated);
    const line = text.slice(0, index).split("\n").length;
    return { path: rel, line };
  }

  async remove(file: string) {
    const { rel, abs } = await this.resolve(file, true);
    const info = await lstat(abs).catch(() => null);
    if (!info || !info.isFile()) throw new PolicyError(`${rel} does not exist or is not a file.`);
    await this.remember(rel, abs);
    if (isTestPath(rel) && this.originals.get(rel) !== null) {
      throw new PolicyError("Existing test files cannot be deleted. If a test is wrong, explain why in your summary for the human reviewer.");
    }
    await unlink(abs);
    this.current.set(rel, null);
    return { path: rel };
  }

    private async removeSymlinksOnPath(repoPath: string) {
    let cursor = this.root;
    for (const part of repoPath.split("/")) {
      cursor = path.join(cursor, part);
      const info = await lstat(cursor).catch(() => null);
      if (!info) return;
      if (info.isSymbolicLink()) {
        await unlink(cursor);
        return;
      }
    }
  }

  async reconcile() {
    for (const [rel, content] of this.current) {
      const abs = path.join(this.root, rel);
      await this.removeSymlinksOnPath(rel);
      if (content === null) {
        await rm(abs, { force: true });
      } else {
        const onDisk = await this.readIfExists(abs).catch(() => null);
        if (onDisk !== content) {
          await rm(abs, { force: true, recursive: true });
          await mkdir(path.dirname(abs), { recursive: true });
          await writeFile(abs, content, "utf8");
        }
      }
    }
  }

  changes(): FileChange[] {
    const out: FileChange[] = [];
    for (const [rel, content] of this.current) {
      if (this.originals.get(rel) !== content) out.push({ path: rel, content });
    }
    return out.sort((a, b) => a.path.localeCompare(b.path));
  }

  diff() {
    return this.changes()
      .map((change) => {
        const before = this.originals.get(change.path) ?? null;
        const oldName = before === null ? "/dev/null" : `a/${change.path}`;
        const newName = change.content === null ? "/dev/null" : `b/${change.path}`;
        return createTwoFilesPatch(oldName, newName, before ?? "", change.content ?? "", undefined, undefined, { context: 3 })
          .replace(/^=+\n/, "");
      })
      .join("");
  }
}