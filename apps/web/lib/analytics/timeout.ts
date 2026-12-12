/**
 * Resolves with `undefined` when `promise` takes longer than `ms`, so a slow third party never
 * stalls a request. The timer never outlives the call. The slow work is not cancelled; we just
 * stop waiting for it.
 */
export async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
