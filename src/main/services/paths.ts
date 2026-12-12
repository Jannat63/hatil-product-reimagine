import { join } from 'node:path'

// One place that knows where everything lives. The base folder is injected so tests can use a temp folder.
export interface AppPaths {
  base: string
  settingsFile: string
  secretsFile: string
  downloadsFile: string
  runtimeDir: string
  defaultModelsDir: string
  defaultLibraryDir: string
  recentFabricsFile: string
  jobsDir: string
  dbFile: string
}

export function makePaths(base: string): AppPaths {
  return {
    base,
    settingsFile: join(base, 'settings.json'),
    secretsFile: join(base, 'secrets.json'),
    downloadsFile: join(base, 'downloads.json'),
    runtimeDir: join(base, 'engine'),
    defaultModelsDir: join(base, 'models'),
    defaultLibraryDir: join(base, 'fabric-library'),
    recentFabricsFile: join(base, 'recent-fabrics.json'),
    jobsDir: join(base, 'jobs'),
    dbFile: join(base, 'reweave.db')
  }
}
