// The only IPC channels the renderer may use. The preload script refuses every other channel,
// so a compromised renderer cannot reach anything the app does not offer on purpose.
// main registers exactly these (handle() in src/main/index.ts is typed with InvokeChannel).

export const INVOKE_CHANNELS = [
  'app:status',
  'app:unlock',
  'backup:restore',
  'clients:connect',
  'clients:disconnect',
  'clients:list',
  'clients:renewToken',
  'backup:run',
  'dashboard',
  'dialog:openDir',
  'dialog:openFile',
  'export:adhoc',
  'find:start',
  'find:stop',
  'folders:create',
  'folders:delete',
  'folders:move',
  'folders:rename',
  'folders:tree',
  'job:cancel',
  'job:state',
  'maint:compact',
  'maint:info',
  'maint:rebuild',
  'maint:setIndex',
  'maint:showDir',
  'maint:verify',
  'messages:delete',
  'messages:get',
  'messages:list',
  'messages:move',
  'messages:openAttachment',
  'messages:openDefault',
  'messages:print',
  'messages:saveAs',
  'messages:saveAttachment',
  'messages:sendToImap',
  'messages:source',
  'password:remove',
  'password:set',
  'profiles:delete',
  'profiles:duplicate',
  'profiles:list',
  'profiles:rename',
  'profiles:run',
  'profiles:runAll',
  'profiles:save',
  'profiles:schedule',
  'profiles:shortcut',
  'results:list',
  'results:retention',
  'schedule:all',
  'schedule:all:set',
  'searchFolders:delete',
  'searchFolders:list',
  'searchFolders:save',
  'search:run',
  'settings:background',
  'settings:userName',
  'sources:autodetect',
  'sources:defaults',
  'sources:discover',
  'sources:folders',
  'sources:presets',
  'sources:test',
  'ui:clearHero',
  'ui:get',
  'ui:heroImage',
  'ui:pickHero',
  'ui:set'
] as const

// Channels main sends to the renderer.
export const EVENT_CHANNELS = ['job:progress'] as const

export type InvokeChannel = (typeof INVOKE_CHANNELS)[number]
export type EventChannel = (typeof EVENT_CHANNELS)[number]

export function isInvokeChannel(c: unknown): c is InvokeChannel {
  return typeof c === 'string' && (INVOKE_CHANNELS as readonly string[]).includes(c)
}

export function isEventChannel(c: unknown): c is EventChannel {
  return typeof c === 'string' && (EVENT_CHANNELS as readonly string[]).includes(c)
}
