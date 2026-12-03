import { join } from 'node:path'
import { TianjiRuntime, createHandler } from './runtime'

const runtime = new TianjiRuntime(
  join(import.meta.dir, 'public/runtime'),
  process.env.ACDE_APP_DATA ?? '',
  process.env.ACDE_APP_SOCKETS ?? '',
)
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => { void runtime.stop().finally(() => process.exit(0)) })
}
export default { fetch: createHandler(runtime) }
