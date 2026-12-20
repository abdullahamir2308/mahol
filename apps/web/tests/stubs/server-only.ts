// Vitest alias target for the `server-only` marker package (see vitest.config.mts). In a Next.js build
// the package makes a client bundle that imports server code fail; in a test there is no such bundle,
// and the real package throws when it is loaded outside Next's server condition.
export {};
