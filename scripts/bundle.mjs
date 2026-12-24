// Joins the source files into one, for pasting into the Apps Script editor.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";

const src = new URL("../src/", import.meta.url);
const out = new URL("../dist/", import.meta.url);
mkdirSync(out, { recursive: true });
const files = readdirSync(src).filter((f) => f.endsWith(".js")).sort();
writeFileSync(new URL("Code.gs", out), files.map((f) => `// ===== ${f} =====\n${readFileSync(new URL(f, src), "utf8")}`).join("\n"));
writeFileSync(new URL("appsscript.json", out), readFileSync(new URL("appsscript.json", src)));
console.log(`dist/Code.gs written from ${files.length} files`);
