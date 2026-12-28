export function readConfig(env: Record<string, string | undefined>): {
  accountId: string
  origin: string
  hostname: string
  owner: string
  sender: string
}
export function checkAssets(directory: string, owner: string): void
export function buildClient(root: string, owner: string): string
export function migrationDigest(root: string): string
