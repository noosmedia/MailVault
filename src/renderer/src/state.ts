import { createContext, useContext } from 'react'
import type { ExportTargetType, FolderNode, JobProgress, SearchFolder, SearchQuery, UiSettings } from '@shared/types'

export type View =
  | { kind: 'start' }
  | { kind: 'folder'; id: number }
  | { kind: 'search'; folderId?: number; query?: SearchQuery }
  | { kind: 'searchResults'; query: SearchQuery; title: string }
  | { kind: 'searchFolder'; id: number }
  | { kind: 'archive' }
  | { kind: 'export' }
  | { kind: 'results'; profileId?: number }
  | { kind: 'admin' }
  | { kind: 'about' }

export interface AppCtx {
  view: View
  go(v: View): void
  tree: FolderNode | null
  searchFolders: SearchFolder[]
  refresh(): void // reload tree + search folders + bump `tick`
  tick: number
  job: JobProgress | null
  startExport(folderIds: number[], type: ExportTargetType, preset?: string): void
  openPassword(): void
  openBackup(): void
  ui: UiSettings
  heroImageUrl: string | null
  updateUi(patch: Partial<UiSettings>): Promise<void>
  setUi(ui: UiSettings): void // apply settings already saved by the main process
}

export const Ctx = createContext<AppCtx>(null as unknown as AppCtx)
export const useApp = (): AppCtx => useContext(Ctx)

export function emptyQuery(text = ''): SearchQuery {
  return {
    text,
    inSubject: true,
    inAddresses: true,
    inBody: true,
    inAttachmentNames: true,
    inAttachmentContents: true,
    folderId: null,
    includeSubfolders: true,
    from: '',
    to: '',
    date: { kind: 'none' },
    archivedDate: { kind: 'none' },
    withAttachments: true,
    withoutAttachments: true,
    size: { kind: 'none' },
    priority: 'all'
  }
}

export function findFolder(node: FolderNode | null, id: number): FolderNode | null {
  if (!node) return null
  if (node.id === id) return node
  for (const c of node.children) {
    const f = findFolder(c, id)
    if (f) return f
  }
  return null
}

export function folderPathOf(node: FolderNode | null, id: number, trail: string[] = []): string[] | null {
  if (!node) return null
  const t = node.parentId === null ? trail : [...trail, node.name]
  if (node.id === id) return t
  for (const c of node.children) {
    const r = folderPathOf(c, id, t)
    if (r) return r
  }
  return null
}

export function totalCount(n: FolderNode): number {
  return n.count + n.children.reduce((s, c) => s + totalCount(c), 0)
}
