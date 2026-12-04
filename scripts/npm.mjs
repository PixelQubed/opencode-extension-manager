/** Runs npm without a shell: through Node and npm's own CLI script where it can be found, so arguments are not re-parsed. */
import { execFileSync } from "node:child_process"
import { existsSync } from "node:fs"
import { dirname, join } from "node:path"

const bundled = join(dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js")
const cli = process.env.npm_execpath?.endsWith(".js") ? process.env.npm_execpath : existsSync(bundled) ? bundled : ""

export function npm(args, options = {}) {
  if (cli) return execFileSync(process.execPath, [cli, ...args], options)
  if (process.platform === "win32") throw new Error("npm-cli.js was not found beside node; run this script through `npm exec` or a standard Node install")
  return execFileSync("npm", args, options)
}
