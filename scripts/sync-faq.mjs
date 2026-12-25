// Snapshots the English FAQ from the PhoeCord website source into src/data/faq.json.
// Usage: node scripts/sync-faq.mjs [path/to/phoecord/site/src/lib/faq.ts]
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const src = process.argv[2] ?? "../phoecord/site/src/lib/faq.ts";
const dir = mkdtempSync(join(tmpdir(), "faq-"));
const tmp = join(dir, "faq.ts");
writeFileSync(tmp, readFileSync(src, "utf8"));
const { FAQ } = await import(pathToFileURL(tmp).href);
writeFileSync("src/data/faq.json", JSON.stringify(FAQ.en, null, 2) + "\n");
console.log("faq.json:", FAQ.en.reduce((n, c) => n + c.items.length, 0), "questions");
