// The custom language servers from settings.json. Kept free of the language registry, which imports CodeMirror:
// settings applies them while the start page is still up, before any editor exists.
export interface UserServer {
  command: string;
  extensions: string[];
  languageId?: string;
}

let byExt = new Map<string, [lang: string, server: string]>();
let commands = new Map<string, string>();

export function setUserServers(servers: Record<string, UserServer>) {
  const nextByExt = new Map<string, [string, string]>();
  const nextCommands = new Map<string, string>();
  for (const [name, s] of Object.entries(servers)) {
    nextCommands.set(name, s.command);
    const lang = s.languageId ?? s.extensions[0];
    if (!lang) {
      continue;
    }
    for (const ext of s.extensions) {
      nextByExt.set(ext, [lang, name]);
    }
  }
  byExt = nextByExt;
  commands = nextCommands;
}

export const userServerFor = (ext: string): [lang: string, server: string] | undefined => byExt.get(ext);

// Own-property lookup in practice: the maps are plain Maps, so "toString" is not a server.
export const userServerCommand = (server: string): string | undefined => commands.get(server);
