// Vitest as usual, except that one source file is read from somewhere else: the broken copy tools/mutate-agent.py made. The file on disk never changes, so others can go on working beside it.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url)), path = process.env.MUTANT_PATH, file = process.env.MUTANT_FILE;
const mutant = { name: "mutant", enforce: "pre", load: (id) => (path && id.split("?")[0] === path ? readFileSync(file, "utf8") : null) };
// Vitest keeps what it made of a file on disk, found again by the file's own text. With that cache on, one broken copy is met by the one broken before it, and can be left there for others.
export default { root, plugins: [mutant], test: { fsModuleCache: false, include: ["test/**/*.test.ts"], testTimeout: 30_000, expect: { poll: { timeout: 10_000 } } } };
