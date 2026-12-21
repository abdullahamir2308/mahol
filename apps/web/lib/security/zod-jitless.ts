type ZodGlobal = { __zod_globalConfig?: Record<string, unknown> };

/**
 * zod's JIT probes `new Function` once, which the Content-Security-Policy reports as an unsafe-eval
 * violation (W2.8 M1). The interpreter is fast enough for our forms, so code is never generated at
 * runtime. Sets zod's shared global config (`globalThis.__zod_globalConfig`, which zod keeps if it
 * exists) without importing zod, so the landing page's initial JavaScript doesn't grow.
 */
export function disableZodJit(target: ZodGlobal = globalThis as ZodGlobal): void {
  target.__zod_globalConfig = Object.assign(target.__zod_globalConfig ?? {}, { jitless: true });
}
