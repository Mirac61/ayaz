import {
  AcpClient,
  parseCommands,
  parseOptions,
  sliceLines,
  type AgentCommand,
  type AgentHost,
  type ConfigOption,
  type ContentBlock,
} from "../agent/acp";
import { loadHistory, saveConversation, type Saved } from "../agent/history";
import { Thread, type Entry } from "../agent/thread";
import { AgentTerminals, type TermLauncher } from "../agent/terminals";
import type { Transport } from "../agent/transport";
import { settings } from "../core/settings";

// The coding agent as the workbench uses it: one session per window, its thread shown in the agent panel, its state
// in the status line. The panel is behind a small interface so this runs in tests.
export interface AgentView {
  changed(thread: Thread): void;
}

export type AgentStatus = "idle" | "working" | "missing" | "error";

// What the user is looking at when they ask: the file and cursor line, or the selected text.
const MENTIONS = 8; // files one question can bring
const MENTION_CHARS = 200_000; // of each

export interface AskContext {
  path: string;
  line: number;
  selection?: string;
}

// What the session needs from the editors: the text of an open file (also unsaved), writing a file as a reviewable edit,
// and a question with a few answers (index, or undefined when dismissed).
export interface AgentEdits {
  buffer(relative: string): string | null;
  write(relative: string, text: string): Promise<void>;
  // the files written that still wait for a decision
  pending(): string[];
  accept(): void;
  // returns the files it left alone because they changed since the agent wrote them
  reject(): string[];
  // signal closes the question without an answer
  choose(title: string, answers: string[], signal: AbortSignal): Promise<number | undefined>;
  // where the agent's commands run; without it the agent is told it has no terminals
  terminal?: TermLauncher;
  // reviewing what the agent's shell commands changed; without it nothing is checked
  shell?: ShellReview;
}

// A file the agent changed through the shell (not through fs/write_text_file), against the working tree before its turn.
export interface ShellChange {
  path: string;
  status: "M" | "A" | "D";
  snap: string; // the snapshot taken before the turn that changed it
}

// What reviewing shell changes needs: snapshots of the working tree (git), and the diff view.
export interface ShellReview {
  snapshot(): Promise<string>; // "" outside a git repository
  changedSince(snap: string): Promise<{ path: string; status: string }[]>;
  restore(snap: string, path: string): Promise<void>;
  open(c: ShellChange): void;
}

export class AgentSession {
  private client: AcpClient | null = null;
  private sessionId = "";
  private connecting: Promise<void> | null = null;
  // counts the sessions that were dropped (reset, dispose, a missing command): an ask of an older one says nothing
  private gen = 0;
  private opts: ConfigOption[] = [];
  private cmds: AgentCommand[] = [];
  private used: { used: number; size: number } | null = null;
  private stopAsked = false;
  // aborted by stop or a dropped session: the questions open or waiting then are not answered with a choice
  private questions = new AbortController();
  // one permission question at a time: there is one picker
  private asked: Promise<unknown> = Promise.resolve();
  // auto mode: permission questions are answered "allow once" without asking; the edits still wait for review
  auto = false;
  // a short title written by the agent for the conversation; empty until it has one
  private titled = "";
  // the user wants plan mode: a new session of the agent starts in it again
  private wantPlan = false;
  // the agent offered a plan mode; kept while its options are not there (before it starts, after a new conversation)
  private hadPlan = false;
  private thread = new Thread();
  private id = String(Date.now());
  // an earlier conversation is shown: the next question takes its session up, or starts a new one if it kept none
  private past = false;
  // the session the next connection loads, and whether its history is being replayed right now
  private resumeId = "";
  private replaying = false;
  private state: AgentStatus = "idle";
  // set once the workbench is gone: nothing may start or say anything after that
  disposed = false;

  constructor(
    private root: string,
    private view: AgentView,
    private connect: (command: string) => Transport,
    private command: () => string,
    private readFile: (relative: string) => Promise<string>,
    private onStatus: (s: AgentStatus) => void,
    private say: (text: string, error?: boolean) => void,
    private edits: AgentEdits,
  ) {}

  // The workbench is (again) there: StrictMode runs setup, cleanup, setup on the same instance.
  attach() {
    this.disposed = false;
  }

  // Earlier conversations in this workspace, newest first.
  history(): Saved[] {
    return loadHistory(this.root);
  }

  // The commands and skills the agent offers, typed as /name.
  get commands(): readonly AgentCommand[] {
    return this.cmds;
  }

  // How much of the model's context window the conversation fills, when the agent says.
  get usage(): { used: number; size: number } | null {
    return this.used;
  }

  // What the agent lets you choose for this session: model, thinking depth, mode.
  get options(): readonly ConfigOption[] {
    return this.opts;
  }

  get entries(): readonly Entry[] {
    return this.thread.entries;
  }

  get status(): AgentStatus {
    return this.state;
  }

  private set(s: AgentStatus) {
    this.state = s;
    if (s !== "working" && !this.past) {
      saveConversation(this.root, this.id, this.thread.entries, undefined, this.titled, this.sessionId);
    }
    if (!this.disposed) {
      this.onStatus(s);
    }
  }

  // The agent's command isn't in PATH (the Go side said so): the status line names it.
  missingCommand(command: string) {
    this.drop();
    this.set("missing");
    this.say(`${command} not found in PATH: set "agent.command" in settings.json`);
  }

  private listeners = new Set<() => void>();
  // The agent panel listens here, so a streamed chunk redraws the panel and not the workbench around it.
  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  private show = () => {
    this.view.changed(this.thread);
    for (const fn of this.listeners) {
      fn();
    }
  };

  private terminals = new AgentTerminals({ open: (command, title, o) => this.edits.terminal!.open(command, title, o) }, (path) =>
    this.inside(path),
  );

  // files the agent wrote through the editor in this turn: they are reviewed there, not as shell changes
  private wrote = new Set<string>();
  private shellList: ShellChange[] = [];
  private shellHinted = false;

  // The files its shell commands changed that nobody has decided on yet.
  get shellChanges(): readonly ShellChange[] {
    return this.shellList;
  }

  private async snapshot(): Promise<string> {
    this.wrote.clear();
    const shell = this.edits.shell;
    if (!shell) {
      return "";
    }
    const snap = await shell.snapshot().catch(() => "");
    if (!snap && !this.shellHinted) {
      this.shellHinted = true;
      this.say("Shell changes cannot be reviewed outside a git repository");
    }
    return snap;
  }

  // After a turn: what differs from its snapshot, except what went through the editor. A file already listed keeps its
  // older snapshot, so Undo goes back to what it was before the agent first touched it.
  private async collectShell(snap: string) {
    if (!snap) {
      return;
    }
    try {
      for (const c of await this.edits.shell!.changedSince(snap)) {
        if (!this.wrote.has(c.path) && !this.shellList.some((x) => x.path === c.path) && "MAD".includes(c.status)) {
          this.shellList.push({ path: c.path, status: c.status as ShellChange["status"], snap });
        }
      }
    } catch (e) {
      this.say(`Agent: could not compare the files after the turn: ${(e as Error).message}`, true);
    }
    this.show();
  }

  shellShow(path: string) {
    const c = this.shellList.find((x) => x.path === path);
    if (c) {
      this.edits.shell?.open(c);
    }
  }

  shellKeep(path: string) {
    this.shellList = this.shellList.filter((x) => x.path !== path);
    this.show();
  }

  // Puts the file back as it was before the turn; a file the agent made is deleted only after the user says so.
  async shellUndo(path: string) {
    const c = this.shellList.find((x) => x.path === path);
    if (!c) {
      return;
    }
    if (
      c.status === "A" &&
      (await this.edits.choose(`Delete ${path}?`, ["Delete", "Keep"], new AbortController().signal)) !== 0
    ) {
      return;
    }
    try {
      await this.edits.shell!.restore(c.snap, c.path);
      this.shellKeep(path);
    } catch (e) {
      this.say(`Agent: could not put ${path} back: ${(e as Error).message}`, true);
    }
  }

  // The agent reads open buffers (unsaved text too) and writes into buffers, never to disk: the user reviews the edit.
  private host: AgentHost = {
    readTextFile: async (path, line, limit) => {
      const rel = this.inside(path);
      return sliceLines(this.edits.buffer(rel) ?? (await this.readFile(rel)), line, limit);
    },
    writeTextFile: async (path, text) => {
      const rel = this.inside(path);
      this.wrote.add(rel);
      await this.edits.write(rel, text);
      this.show();
    },
    // "Allow always" goes to the agent, which knows what it covers; Ayaz remembers nothing of its own.
    requestPermission: async (call, options) => {
      const once = options.find((o) => o.kind === "allow_once") ?? options.find((o) => o.kind === "allow_always");
      if (this.auto && once) {
        return once.optionId;
      }
      const { signal } = this.questions;
      const answer = this.asked.then(async () => {
        if (signal.aborted) {
          return undefined;
        }
        const i = await this.edits.choose(
          (call.title ?? "Allow this?").replace(/\s+/g, " "),
          options.map((o) => o.name),
          signal,
        );
        if (i === undefined && !signal.aborted) {
          this.say("Agent: the question was closed without an answer");
        }
        return i;
      });
      // the next question waits until the picker of this one is gone
      this.asked = answer.catch(() => {}).then(() => new Promise((r) => setTimeout(r, 0)));
      const i = await answer;
      return (!signal.aborted && i !== undefined && options[i]?.optionId) || "cancelled";
    },
  };

  private dismiss() {
    this.questions.abort();
    this.questions = new AbortController();
  }

  // The files the agent changed and nobody has decided on yet.
  get changed(): string[] {
    return this.edits.pending();
  }

  // Keeps the agent's edits (the buffers stay changed and unsaved), or puts the files back as they were.
  keep() {
    this.edits.accept();
    this.show();
  }

  // Returns the files left alone because they changed since the agent wrote them.
  undo() {
    const left = this.edits.reject();
    this.show();
    return left;
  }

  // A path of the agent as a workspace-relative one; one outside the workspace is an error for the agent.
  private inside(path: string) {
    const rel = this.relative(path);
    if (/^([a-zA-Z]:|[\\/])/.test(rel) || rel.split(/[\\/]/).includes("..")) {
      throw new Error(`${path} is outside the workspace`);
    }
    return rel;
  }

  private relative(path: string) {
    const slash = (p: string) => p.replace(/\\/g, "/");
    const root = slash(this.root).replace(/\/?$/, "/");
    return slash(path).startsWith(root) ? slash(path).slice(root.length) : path;
  }

  private drop() {
    this.gen++;
    this.dismiss();
    this.client?.close();
    this.terminals.releaseAll();
    this.client = null;
    this.connecting = null;
    this.replaying = false;
    this.sessionId = "";
  }

  // An agent that ended while nothing was asked is replaced; the thread stays on screen, so say what the new one lacks.
  private revive() {
    if (this.client?.ended && this.state !== "working") {
      const earlier = this.client.canLoad ? this.sessionId : "";
      this.drop();
      this.resumeId = earlier;
      // the new session counts its context from zero; the old count would warn about the wrong one
      this.used = null;
      if (this.thread.entries.length && !earlier) {
        this.say("The agent had ended: the new one doesn't know the earlier questions");
      }
    }
  }

  // Connects once; later asks use the same session.
  private ensure(): Promise<void> {
    this.connecting ??= (async () => {
      const t = this.connect(this.command());
      const c = new AcpClient(t, { ...this.host, terminal: this.edits.terminal ? this.terminals : undefined });
      c.onUpdate = (sid, u) => {
        if (this.client !== c) {
          return; // a session that was dropped
        }
        // a title session keeps sending after its answer (Claude's adapter titles it too): none of that is the chat's
        if (this.sideSessions.has(sid)) {
          if (sid === this.titling && u.sessionUpdate === "agent_message_chunk") {
            const b = (u as { content?: { type?: string; text?: string } }).content;
            this.titleText += b?.type === "text" ? (b.text ?? "") : "";
          }
          return;
        }
        if (u.sessionUpdate === "session_info_update") {
          const t = (u as unknown as { title?: unknown }).title;
          if (typeof t === "string" && t.trim()) {
            this.setTitle(t);
          }
        } else if (u.sessionUpdate === "current_mode_update") {
          const id = (u as unknown as { currentModeId?: unknown }).currentModeId;
          if (typeof id === "string") {
            this.opts = this.opts.map((o) => (o.category === "mode" ? { ...o, currentValue: id } : o));
            this.followPlan();
          }
        } else if (u.sessionUpdate === "config_option_update") {
          this.opts = parseOptions((u as { configOptions: unknown }).configOptions);
          this.followPlan();
        } else if (u.sessionUpdate === "usage_update") {
          const { used, size } = u as unknown as { used?: unknown; size?: unknown };
          this.used = typeof used === "number" && typeof size === "number" && size > 0 ? { used, size } : null;
        } else if (u.sessionUpdate === "available_commands_update") {
          this.cmds = parseCommands((u as unknown as { availableCommands: unknown }).availableCommands);
        } else if (!this.replaying) {
          // the replay of a loaded session: the thread already shows it
          this.thread.apply(u);
        }
        this.show();
      };
      this.client = c;
      await c.initialize();
      if (this.client !== c) {
        return;
      }
      c.mcpServers = settings().agent.mcpServers;
      const resume = this.resumeId;
      let s: Awaited<ReturnType<typeof c.openSession>> | undefined;
      if (resume && c.canLoad) {
        this.replaying = true;
        try {
          // a session the agent no longer has: a new one, said below
          s = await c.loadSession(resume, this.root).catch(() => undefined);
        } finally {
          if (this.client === c) {
            this.replaying = false;
          }
        }
        if (this.client !== c) {
          return;
        }
      }
      if (!s) {
        s = await c.openSession(this.root);
        if (this.client !== c) {
          return;
        }
        if (resume) {
          this.say("The agent could not take up this conversation: it doesn't know the earlier questions");
        }
      }
      this.resumeId = "";
      // loaded, or replaced by a new session: the conversation goes on, the next question must not reset it
      this.past = false;
      if (c.skipped.length) {
        this.say(`MCP servers left out: ${c.skipped.join("; ")}`, true);
      }
      this.sessionId = s.sessionId;
      this.opts = s.options;
      this.hadPlan = !!this.planOption();
      if (this.wantPlan && this.planOption() && !this.planOption()!.current) {
        const opts = await c.setOption(s.sessionId, this.planOption()!.id, this.planOption()!.plan);
        if (this.client !== c) {
          return;
        }
        this.opts = opts;
      }
      this.show();
    })();
    return this.connecting;
  }

  // Images pasted into the question field: the command registry carries strings only, so they wait here for the next ask.
  private images: { mimeType: string; data: string }[] = [];
  private files: { uri: string; name: string; mimeType?: string; size?: number }[] = [];

  attachImages(imgs: readonly { mimeType: string; data: string }[]) {
    this.images.push(...imgs);
  }

  // Files (a dropped PDF, a screenshot on disk) ride as resource_links: ACP has no binary file block.
  attachFiles(files: readonly { uri: string; name: string; mimeType?: string; size?: number }[]) {
    this.files.push(...files);
  }

  // Whether the agent takes images in a prompt; before it has said, assume no.
  get takesImages(): boolean {
    return this.client?.canImage === true;
  }

  // Sends text (with what the user is looking at) and shows the answer as it streams in.
  async ask(text: string, ctx?: AskContext) {
    if (this.state === "working") {
      return this.say("The agent is still working: <Space>Ix stops it");
    }
    if (this.past && this.resumeId) {
      this.past = false; // ensure() loads the session, the thread stays
    } else if (this.past) {
      void this.reset(); // synchronous: a second ask in this tick still meets "working"
    }
    this.revive();
    this.set("working"); // before the first await: a second ask in the same tick is refused
    this.stopAsked = false;
    const gen = this.gen;
    const images = this.images.splice(0);
    const files = this.files.splice(0);
    const turn = this.thread.user(text, images, files);
    try {
      this.show();
      await this.ensure();
      if (gen !== this.gen) {
        return;
      }
      if (this.stopAsked) {
        return this.set("idle"); // stopped while the agent was still starting
      }
      // The agent can change under a staged image (another command in settings). One that did not advertise image
      // blocks must not get one: the image is not sent, and the question says so instead of showing it as sent.
      if (images.length && !this.client?.canImage) {
        images.length = 0;
        const at = this.thread.entries.indexOf(turn);
        if (!text.trim() && !files.length) {
          this.thread.entries.splice(at, 1);
          this.show();
          this.set("idle");
          return this.say("Agent takes no images in a question: nothing was sent", true);
        }
        // replaced, not changed: the panel draws an entry again only when it is a new object
        if (turn.kind === "user" && at >= 0) {
          const { images: _unsent, ...rest } = turn;
          this.thread.entries[at] = rest;
        }
        this.show();
        this.say("Agent takes no images in a question: the image was not sent", true);
      }
      const blocks: ContentBlock[] = [
        { type: "text", text: text.trim() || (images.length ? "(see the image)" : "(see the attached file)") },
        ...(await this.mentioned(text)),
      ];
      for (const im of images) {
        blocks.push({ type: "image", mimeType: im.mimeType, data: im.data });
      }
      for (const f of files) {
        blocks.push({ type: "resource_link", ...f });
      }
      if (gen !== this.gen) {
        return;
      }
      if (this.stopAsked) {
        // stopped while the files were read
        return this.set("idle");
      }
      if (ctx?.selection) {
        blocks.push({ type: "resource", resource: { uri: fileUri(this.root, ctx.path), text: ctx.selection } });
      } else if (ctx) {
        blocks.push({ type: "text", text: `(I am looking at ${ctx.path}, line ${ctx.line})` });
      }
      const snap = await this.snapshot();
      try {
        await this.client!.prompt(this.sessionId, blocks);
      } finally {
        await this.collectShell(snap);
      }
      if (gen === this.gen) {
        this.set("idle");
        void this.writeTitle(gen);
      }
    } catch (e) {
      await this.failed(e, gen);
    }
  }

  // The title the agent gave the conversation, or "" while it has none.
  get title() {
    return this.titled;
  }

  private titleAsked = false;
  private titling = "";
  private titleText = "";
  // how long writeTitle waits for the agent's own title; ends early when it comes
  titleWait = 3000;
  private titleCame?: () => void;
  private sideSessions = new Set<string>();

  private setTitle(t: string) {
    this.titleCame?.();
    this.titled = t
      .replace(/["'`]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/[.:;,]+$/, "")
      .slice(0, 60);
    if (!this.past) {
      saveConversation(this.root, this.id, this.thread.entries, undefined, this.titled, this.sessionId);
    }
    this.show();
  }

  // After the first answer the agent is asked, in a session of its own, for a title of a few words.
  private async writeTitle(gen: number) {
    const q = this.thread.entries.find((e) => e.kind === "user");
    const a = this.thread.entries.find((e) => e.kind === "agent");
    if (this.titleAsked || this.titled || this.titling || q?.kind !== "user" || a?.kind !== "agent" || !this.client) {
      return;
    }
    const c = this.client;
    // once per conversation, also when no title comes back
    this.titleAsked = true;
    // Claude's adapter sends its own title (session_info_update) about 1.5 s after the answer; a side session would cost
    // a second CLI process, so give the agent's title a moment first.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const came = new Promise<void>((r) => {
      timer = setTimeout(r, this.titleWait);
      this.titleCame = r;
    });
    const mine = this.titleCame;
    await came;
    clearTimeout(timer);
    if (this.titleCame === mine) {
      this.titleCame = undefined;
    }
    if (this.titled || gen !== this.gen || this.client !== c) {
      return;
    }
    let sessionId = "";
    try {
      sessionId = (await c.openSession(this.root, false)).sessionId;
      this.sideSessions.add(sessionId);
      this.titling = sessionId;
      this.titleText = "";
      await c.prompt(sessionId, [
        {
          type: "text",
          text: `Write a title of at most six words for this conversation. Reply with the title only, no quotes, no full stop.\n\nQuestion: ${q.text.slice(0, 500)}\n\nAnswer: ${a.text.slice(0, 800)}`,
        },
      ]);
      if (gen === this.gen && this.client === c && this.titleText.trim()) {
        this.setTitle(this.titleText);
      }
    } catch {
      // the question stays the title
    } finally {
      this.titling = "";
      if (sessionId) {
        c.closeSession(sessionId).catch(() => {});
      }
    }
  }

  // The files named as @path in the question, read and sent along. A name that isn't a readable file stays plain text.
  private async mentioned(text: string): Promise<ContentBlock[]> {
    const paths = [...new Set([...text.matchAll(/(?:^|\s)@(\S+)/g)].map((m) => m[1]))].slice(0, MENTIONS);
    const out: ContentBlock[] = [];
    for (const raw of paths) {
      // the same file as @a.go: the buffers are keyed by the plain path
      const p = raw.replace(/^(\.\/)+/, "");
      try {
        const text = this.edits.buffer(p) ?? (await this.readFile(p));
        out.push({ type: "resource", resource: { uri: fileUri(this.root, p), text: text.slice(0, MENTION_CHARS) } });
      } catch {
        // not a file
      }
    }
    return out;
  }

  private async failed(e: unknown, gen: number) {
    if ((e as Error).message === "The agent ended") {
      // a command that isn't there: Go closes the stream right after it says so, in either order
      await new Promise((r) => setTimeout(r, 100));
    }
    if (gen !== this.gen) {
      return; // reset, closed or said missing meanwhile
    }
    this.drop(); // the next ask starts a fresh session
    this.set("error");
    this.say(`Agent: ${(e as Error).message.replace(/^Internal error: /, "")}`, true);
  }

  // Starts the agent before the first question, so its models and modes can be chosen.
  async prepare() {
    this.revive();
    if (this.connecting || this.disposed) {
      return;
    }
    const gen = this.gen;
    try {
      await this.ensure();
    } catch (e) {
      await this.failed(e, gen);
    }
  }

  async setOption(id: string, value: string) {
    if (!this.client || !this.sessionId) {
      return;
    }
    try {
      const next = await this.client.setOption(this.sessionId, id, value);
      // an agent may answer with only some of its options: the others stay as they were, this one with its new value
      this.opts = [
        ...this.opts.map((o) => next.find((n) => n.id === o.id) ?? (o.id === id ? { ...o, currentValue: value } : o)),
        ...next.filter((n) => !this.opts.some((o) => o.id === n.id)),
      ];
      this.followPlan();
    } catch (e) {
      this.say(`Agent: ${(e as Error).message.replace(/^Internal error: /, "")}`, true);
    }
    this.show();
  }

  // What the user chose to ask: normally (Ask), without questions (Auto), or only a plan (Plan, if the agent has one).
  get mode(): "ask" | "auto" | "plan" {
    const cur = this.planOption()?.current;
    return cur || (this.wantPlan && this.opts.length === 0) ? "plan" : this.auto ? "auto" : "ask";
  }

  get modes(): ("ask" | "auto" | "plan")[] {
    return this.planOption() || (this.opts.length === 0 && this.hadPlan) ? ["ask", "auto", "plan"] : ["ask", "auto"];
  }

  private planOption() {
    const o = this.opts.find((x) => x.category === "mode");
    const plan = o?.options.find((v) => /plan/i.test(v.value) || /plan/i.test(v.name));
    if (!o || !plan) {
      return undefined;
    }
    const base = o.options.find((v) => /^(default|ask)$/i.test(v.value)) ?? o.options.find((v) => v !== plan);
    return { id: o.id, plan: plan.value, base: base?.value, current: o.currentValue === plan.value };
  }

  // The agent's reported mode wins over the remembered choice, or the next conversation starts in plan mode again.
  private followPlan() {
    this.wantPlan = !!this.planOption()?.current;
  }

  async setMode(m: "ask" | "auto" | "plan") {
    this.auto = m === "auto";
    this.wantPlan = m === "plan";
    const p = this.planOption();
    if (p) {
      const want = m === "plan" ? p.plan : p.base;
      if (want && (m === "plan") !== p.current) {
        await this.setOption(p.id, want);
      }
    }
    this.show();
  }

  cancel() {
    this.dismiss();
    if (this.state !== "working") {
      return;
    }
    this.stopAsked = true;
    if (this.sessionId && this.client) {
      this.client.cancel(this.sessionId);
    }
  }

  // A new session with an empty thread.
  async reset() {
    // an agent that was running starts again at once, so mode, model and effort stay to choose
    const running = !!this.connecting;
    this.drop();
    this.opts = [];
    this.cmds = [];
    this.used = null;
    this.thread = new Thread();
    this.titled = "";
    this.titleAsked = false;
    this.id = String(Date.now());
    this.past = false;
    this.resumeId = "";
    this.set("idle");
    this.show();
    if (running) {
      void this.prepare();
    }
  }

  // Shows an earlier conversation, read-only.
  async open(saved: Saved) {
    if (this.state === "working") {
      return this.say("The agent is still working: <Space>Ix stops it");
    }
    this.drop();
    this.opts = [];
    this.cmds = [];
    this.used = null;
    this.thread = new Thread();
    this.thread.entries = structuredClone(saved.entries);
    this.id = saved.id;
    this.titled = saved.title;
    this.titleAsked = false;
    this.past = true;
    this.resumeId = saved.session ?? "";
    this.set("idle");
    this.show();
  }

  dispose() {
    this.disposed = true;
    this.drop();
  }
}

// file:///ws/a%20b.go, also for a Windows root (C:\\ws → file:///C:/ws)
export function fileUri(root: string, rel: string): string {
  const path = `${root}/${rel}`.replace(/\\/g, "/").replace(/\/+/g, "/");
  const abs = path.startsWith("/") ? path : `/${path}`;
  return `file://${abs
    .split("/")
    .map((seg) => (/^[A-Za-z]:$/.test(seg) ? seg : encodeURIComponent(seg)))
    .join("/")}`;
}
