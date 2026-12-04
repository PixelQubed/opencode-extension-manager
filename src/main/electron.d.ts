/**
 * The part of Electron the main entry uses. The host provides Electron at run time and the GUI build keeps it
 * external, so the package does not depend on Electron's own type package.
 */
declare module "electron" {
  export const app: { relaunch(): void; quit(): void }
}
