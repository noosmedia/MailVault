// Types shared between main process and renderer.

export interface FolderNode {
  id: number
  parentId: number | null
  name: string
  count: number
  children: FolderNode[]
}

export interface MessageSummary {
  id: number
  folderId: number
  subject: string
  from: string
  to: string
  date: number // epoch ms
  archivedAt: number
  size: number
  hasAttachments: boolean
  priority: number // 1 high, 3 normal, 5 low
}

export interface AttachmentInfo {
  index: number
  filename: string
  contentType: string
  size: number
  inline: boolean
}

export interface MessageDetail extends MessageSummary {
  cc: string
  bcc: string
  folderPath: string
  html: string | null // sanitized, remote content not yet allowed
  text: string
  hasRemoteContent: boolean
  attachments: AttachmentInfo[]
  headers: string
  signed: boolean
  // Where the message is (or was) on the mail server; newest first, present ones before gone ones.
  origins: { account: string; mailbox: string; present: boolean }[]
}

export type SortField = 'date' | 'from' | 'subject'

export interface ListQuery {
  folderId?: number
  includeSubfolders?: boolean
  sort: SortField
  desc: boolean
  offset: number
  limit: number
}

export type DateRange =
  | { kind: 'none' }
  | { kind: 'lastDays'; days: number }
  | { kind: 'between'; from: number; to: number }

// A mail program that can be connected to MailVault (Verwaltung → Mailprogramme).
// A mail program into which MailVault can install its plugin (Verwaltung → Mailprogramme).
export interface MailClientInfo {
  id: string
  name: string
  installed: boolean // the mail program is set up on this computer
  pluginInstalled: boolean
  pluginVersion: string | null
  upToDate: boolean
  pluginDir: string
}

export interface SearchQuery {
  text: string
  inSubject: boolean
  inAddresses: boolean
  inBody: boolean
  inAttachmentNames: boolean
  inAttachmentContents: boolean
  folderId: number | null
  includeSubfolders: boolean
  from: string
  to: string
  date: DateRange
  archivedDate: DateRange
  withAttachments: boolean
  withoutAttachments: boolean
  size: { kind: 'none' } | { kind: 'atLeast' | 'atMost'; kb: number } | { kind: 'between'; minKb: number; maxKb: number }
  priority: 'all' | 'low' | 'normal' | 'high'
}

export interface SearchFolder {
  id: number
  name: string
  query: SearchQuery
}

// ---- Profiles ----

export type ArchiveSourceType =
  | 'imap'
  | 'pop3'
  | 'thunderbird'
  | 'seamonkey'
  | 'wlm' // Windows Live Mail (EML folders)
  | 'eml' // EML/MSG files
  | 'pst'
  | 'mbox'

export type ExportTargetType = 'imap' | 'thunderbird' | 'seamonkey' | 'directory' | 'mbox'

export interface ImapConfig {
  email: string
  host: string
  port: number
  security: 'tls' | 'starttls' | 'none'
  acceptAllCerts: boolean
  user: string
  password: string
  accessToken?: string
  preset?: string
}

export interface Pop3Config {
  email: string
  host: string
  port: number
  security: 'tls' | 'starttls' | 'none'
  acceptAllCerts: boolean
  user: string
  password: string
  deleteAfterArchive: boolean
}

export interface FolderSelection {
  mode: 'all' | 'selected'
  excludeSpecial: boolean // drafts, junk, templates, trash
  selected: string[] // source folder paths
}

export interface ArchiveFilter {
  includeUnread: boolean
  olderThan: { kind: 'none' } | { kind: 'date'; date: number } | { kind: 'period'; amount: number; unit: 'days' | 'months' | 'years' }
}

export interface ArchiveProfileConfig {
  type: ArchiveSourceType
  imap?: ImapConfig
  pop3?: Pop3Config
  path?: string // profile dir / file / directory
  includeSubdirs?: boolean
  readExportHeaders?: boolean
  customExtensions?: string
  folders: FolderSelection
  filter: ArchiveFilter
  deleteFromSource?: { enabled: boolean; olderThanDays: number } // IMAP only
  targetFolderName: string
}

export interface ExportProfileConfig {
  type: ExportTargetType
  imap?: ImapConfig
  path?: string
  format?: 'eml' | 'mbox'
  sourceFolderIds: number[] // archive folders; empty = all
  searchFolderId?: number
  targetFolderName?: string // for Thunderbird local folder / IMAP root
}

export type Schedule =
  | { enabled: boolean; kind: 'interval'; minutes: number }
  | { enabled: boolean; kind: 'daily'; times: string[]; days: number[] } // times "HH:MM", days 0 = Sonntag … 6

export interface Profile {
  id: number
  kind: 'archive' | 'export'
  name: string
  config: ArchiveProfileConfig | ExportProfileConfig
  lastRun: number | null
  lastResult: ResultStatus | null
  schedule: Schedule | null
  nextRun: number | null
}

export type ResultStatus = 'success' | 'warning' | 'error' | 'cancelled'

export interface JobResult {
  id: number
  profileId: number | null
  name: string
  kind: 'archive' | 'export' | 'maintenance'
  status: ResultStatus
  newCount: number
  started: number
  ended: number
  host: string
  log: string
}

export interface JobProgress {
  running: boolean
  profileId: number | null
  name: string
  phase: string
  current: number
  total: number
  newCount: number
  log: string[]
  queued?: string[] // names of profiles waiting to run
}

export type HeroMode = 'default' | 'gradient' | 'waves' | 'particles' | 'aurora' | 'image'

// Appearance; stored as plain ui.json in the data folder so it applies before unlocking.
export const UI_SCALES = [80, 90, 100, 110, 120] as const

export interface UiSettings {
  scale: typeof UI_SCALES[number]
  theme: 'light' | 'dark' | 'system'
  accent: string // #rrggbb
  sidebarWidth: number
  heroMode: HeroMode
  heroImage: string | null // file name inside the data folder
}

export interface DashboardInfo {
  userName: string
  version: string
  messageCount: number
  archiveBytes: number
  dataDir: string
  diskFree: number
  diskTotal: number
  attachmentIndexConfigured: boolean
  passwordProtected: boolean
  hostName: string
}

export interface AttachmentIndexSettings {
  text: boolean
  pdf: boolean
  office97: boolean
  officeXml: boolean
  openDocument: boolean
  other: string
}

export interface MaintenanceInfo {
  dataDir: string
  dbBytes: number
  indexState: 'ok' | 'rebuilding'
  attachmentIndex: AttachmentIndexSettings
  resultRetentionDays: number
}

export interface DiscoveredProfile {
  name: string
  path: string
}

export interface SourceFolder {
  path: string
  name: string
  special: boolean
}

export interface AutodetectResult {
  imap?: Omit<ImapConfig, 'password' | 'user' | 'email' | 'acceptAllCerts'>
  pop3?: { host: string; port: number; security: 'tls' | 'starttls' | 'none' }
  source: string
}
