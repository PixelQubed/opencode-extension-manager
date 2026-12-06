/**
 * What a plugin is called on screen. A catalogue often titles a plugin with its package name (`@plannotator/opencode`),
 * which is a name for npm, not for people. This gives the name a reader would use: the catalogue's own title when it
 * is a real one, else one made from the package name.
 */

/** Words that say "this is an OpenCode plugin" and so do not tell one plugin from another. */
const FILLER = new Set(["opencode", "oc", "plugin", "plugins", "opencode-plugin", "ai", "for"])

const capitalise = (word: string) => (word ? word[0]!.toUpperCase() + word.slice(1) : word)

const words = (text: string) => text.split(/[^A-Za-z0-9]+/).filter(Boolean)

/** A readable name made from a package name or a folder name: `@plannotator/opencode` → Plannotator. */
export function nameFromPackage(name: string): string {
  const bare = name.replace(/[\\/]+$/, "").split(/[\\/]/).filter(Boolean)
  const scoped = name.startsWith("@") && bare.length >= 2
  const pkg = scoped ? bare[1]! : (bare.at(-1) ?? name)
  const kept = words(pkg).filter((word) => !FILLER.has(word.toLowerCase()))
  // Nothing left but filler (`@plannotator/opencode`): the scope is the name.
  const chosen = kept.length > 0 ? kept : scoped ? words(bare[0]!.slice(1)).filter((word) => !FILLER.has(word.toLowerCase())) : words(pkg)
  return (chosen.length > 0 ? chosen : words(name)).map(capitalise).join(" ") || name
}

/** The on-screen name: the catalogue's title when it is a real one, else one made from the package name. */
export function displayName(name: string, title = ""): string {
  const given = title.trim()
  const real = given && given !== name && !given.startsWith("@") && !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(given)
  return real ? given : nameFromPackage(name)
}
