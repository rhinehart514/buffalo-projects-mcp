import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, extname, join, resolve } from "node:path";

async function collectJavaScript(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectJavaScript(path)));
    } else if (entry.isFile() && extname(entry.name) === ".js") {
      files.push(path);
    }
  }
  return files;
}

async function rewriteImports(file) {
  const source = await readFile(file, "utf8");
  const rewritten = await replaceAsync(
    source,
    /(\bfrom\s*|\bimport\s*(?:\(\s*)?)(["'])(\.{1,2}\/[^"']+)\2/g,
    async (match, prefix, quote, specifier) => {
      if (extname(specifier)) return match;
      const target = resolve(dirname(file), `${specifier}.js`);
      try {
        if ((await stat(target)).isFile()) {
          return `${prefix}${quote}${specifier}.js${quote}`;
        }
      } catch {
        // Leave non-file specifiers unchanged for the package check to catch.
      }
      return match;
    },
  );
  if (rewritten !== source) await writeFile(file, rewritten);
}

async function replaceAsync(source, pattern, replacer) {
  const matches = [...source.matchAll(pattern)];
  if (matches.length === 0) return source;
  let output = "";
  let offset = 0;
  for (const match of matches) {
    const index = match.index;
    if (index === undefined) continue;
    output += source.slice(offset, index);
    output += await replacer(...match);
    offset = index + match[0].length;
  }
  return output + source.slice(offset);
}

const outputDirectory = resolve(process.argv[2] ?? "dist");
for (const file of await collectJavaScript(outputDirectory)) {
  await rewriteImports(file);
}
