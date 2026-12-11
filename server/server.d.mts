export interface TeamServerOptions {
  dataDir: string
  token: string
  maxBodyMb?: number
  maxTombstones?: number
  log?: (level: string, error: unknown) => void
}
export interface TeamServer {
  listen(port?: number, host?: string): Promise<number>
  close(): Promise<void>
}
export function createTeamServer(options: TeamServerOptions): Promise<TeamServer>
