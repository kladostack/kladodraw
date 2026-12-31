import path from "node:path";

const at = (file: string) => path.resolve(import.meta.dirname, file);

/** Shared by the build and the tests. tsconfig.json holds the same list. */
export const alias = [
  { find: /^@kladodraw\/compat$/, replacement: at("src/compat/original-format.ts") },
  { find: /^@kladodraw\/laser-pointer$/, replacement: at("packages/laser-pointer/src/index.ts") },
  { find: /^@kladodraw\/kladodraw$/, replacement: at("packages/kladodraw/index.tsx") },
  { find: /^@kladodraw\/(math|utils)$/, replacement: at("packages/$1/index.ts") },
  { find: /^@kladodraw\/(kladodraw|math|utils)\/(.*)$/, replacement: at("packages/$1/$2") },
];
