import { execFileSync } from "node:child_process";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../..");

export const binary = path.join(root, "bin", process.platform === "win32" ? "kladodraw-e2e.exe" : "kladodraw-e2e");

export const fakeGoogle = binary.replace("kladodraw-e2e", "fake-google");

/**
 * The tests run the real binary, with the page as it was built last. The tag only
 * lets it talk to a fake Google, and keeps it away from the keychain.
 */
export default () => {
  const build = (output: string, source: string) =>
    execFileSync("go", ["build", "-tags", "fakegoogle", "-o", output, source], { cwd: root, stdio: "inherit" });
  build(binary, ".");
  build(fakeGoogle, "./internal/google/fake/server");
};
