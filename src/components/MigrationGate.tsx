import { useEffect, useState, type ReactNode } from 'react'
import { runMigrationOnce } from '../stores/migration/browser'

/**
 * Runs the one-time store migration (stores/migration) before the app's
 * LiveStore opens. Shows progress meanwhile; a failure is logged and the app
 * starts anyway (the library refills from the Providers).
 */
const MigrationGate = ({ children }: { children: ReactNode }) => {
  const [done, setDone] = useState(false)
  useEffect(() => {
    runMigrationOnce()
      .catch((error: unknown) => console.error('[migration] failed; starting without it', error))
      .finally(() => setDone(true))
  }, [])
  if (done) return <>{children}</>
  return (
    <div className='flex flex-col items-center justify-center min-h-screen bg-base-200 gap-4'>
      <span className='loading loading-spinner loading-lg'></span>
      <p className='text-sm opacity-70'>Updating your library storage…</p>
    </div>
  )
}

export default MigrationGate
