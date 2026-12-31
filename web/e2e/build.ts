import { execFileSync } from "node:child_process";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../..");

export const binary = path.join(root, "bin", process.platform === "win32" ? "kladodraw-e2e.exe" : "kladodraw-e2e");

/** The tests run the real binary, with the page as it was built last. */
export default () => execFileSync("go", ["build", "-o", binary, "."], { cwd: root, stdio: "inherit" });
