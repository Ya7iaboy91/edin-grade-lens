// Node wants a full specifier; the app writes its own imports without an extension ('./csv') because
// vite resolves them. This hook adds the .ts the app left off, so a check script can import the same
// source the build does. Only the check scripts load it; the build is untouched.
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export async function resolve(specifier, context, next) {
  if (context.parentURL && specifier.startsWith('.') && !/\.[cm]?[jt]s$/i.test(specifier)) {
    const url = new URL(specifier + '.ts', context.parentURL)
    if (existsSync(fileURLToPath(url))) return next(url.href, context)
  }
  return next(specifier, context)
}
