/**
 * A limiter: `run(job)` starts the job once fewer than `max` are running, and jobs wait their turn in order. Used where
 * a scroll can ask for many lookups at once and the services behind them are not ours to flood.
 */
export function limiter(max: number): <T>(job: () => Promise<T>) => Promise<T> {
  let active = 0
  const waiting: (() => void)[] = []
  return async (job) => {
    if (active >= max) await new Promise<void>((resolve) => waiting.push(resolve))
    active++
    try {
      return await job()
    } finally {
      active--
      waiting.shift()?.()
    }
  }
}
