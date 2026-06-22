import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileP = promisify(execFile);

/** Returns true if `cmd` resolves on PATH via `which`. */
export async function isCommandInstalled(cmd: string): Promise<boolean> {
  try {
    await execFileP("which", [cmd]);
    return true;
  } catch {
    return false;
  }
}
