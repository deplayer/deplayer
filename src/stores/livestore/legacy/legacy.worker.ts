import { makeWorker } from '@livestore/adapter-web/worker'
import { makeLocalOnlyBackend } from '../localOnlySyncBackend'
import { schema } from './schemaV9'

/**
 * Leader worker for generation-1 stores, opened only by the migrator to read
 * them out. Local-only: nothing is pulled or pushed while copying.
 */
makeWorker({
  schema,
  sync: {
    backend: () => makeLocalOnlyBackend(),
    initialSyncOptions: { _tag: 'Skip' },
    onSyncError: 'ignore',
  },
})
