/**
 * Uruchamia skrypt TypeScript bez dodatkowych zależności (Node ≥ 23.6: wbudowane usuwanie typów).
 * Hook dopisuje „.ts” do względnych importów bez rozszerzenia, tak jak robi to bundler Next.js,
 * dzięki czemu skrypty mogą używać tych samych modułów co aplikacja (lib/geo.ts, lib/data/assets.ts).
 *
 *   node scripts/mock/run.mjs scripts/mock/build_mock.ts [argumenty]
 */
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

registerHooks({
  resolve(specifier, context, next) {
    if ((specifier.startsWith("./") || specifier.startsWith("../")) && !path.extname(specifier) && context.parentURL?.startsWith("file:")) {
      const base = path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier);
      for (const cand of [`${base}.ts`, path.join(base, "index.ts")]) {
        if (existsSync(cand)) return next(pathToFileURL(cand).href, context);
      }
    }
    return next(specifier, context);
  },
});

const [script, ...rest] = process.argv.slice(2);
if (!script) {
  console.error("użycie: node scripts/mock/run.mjs <skrypt.ts> [argumenty]");
  process.exit(2);
}
process.argv = [process.argv[0], path.resolve(script), ...rest];
await import(pathToFileURL(path.resolve(script)).href);
