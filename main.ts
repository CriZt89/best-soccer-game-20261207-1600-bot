// Ember Cup FC — dossier writer.
// Copies game/ and screenshots/ into the output directory and writes
// dossier.json with the kit library. Deterministic: same input, same bytes.
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDossier } from "./vendor/makefun-game.ts";

const root = dirname(fileURLToPath(import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR || "/output";

const CAPS = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 48 * 1024 * 1024,
  game_path_max_bytes: 1000,
};

mkdirSync(out, { recursive: true });
for (const name of ["game", "screenshots"]) {
  const to = join(out, name);
  mkdirSync(to, { recursive: true });
  cpSync(join(root, name), to, { recursive: true, force: true });
}
const dossier = buildDossier(root, CAPS);
writeFileSync(join(out, "dossier.json"), dossier);
console.log("dossier.json written: " + dossier.length + " bytes");
