import { ItemView, WorkspaceLeaf } from "obsidian";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { GatewayClient } from "./gateway-client.js";
import type TerminalPanePlugin from "./main.js";
import "@xterm/xterm/css/xterm.css";

export const TERMINAL_PANE_VIEW_TYPE = "terminal-pane";

interface OpenOptions {
  command?: string;
}

export class TerminalPaneView extends ItemView {
  private terminal: Terminal | null = null;
  private fitAddon: FitAddon | null = null;
  private ws: WebSocket | null = null;
  private client: GatewayClient;
  private command: string;
  private disconnected = false;
  private resizeObserver: ResizeObserver | null = null;
  private reconnectHandler: (() => void) | null = null;

  constructor(leaf: WorkspaceLeaf, plugin: TerminalPanePlugin, opts: OpenOptions = {}) {
    super(leaf);
    this.client = new GatewayClient(plugin.settings.gatewayUrl);
    this.command = opts.command ?? plugin.settings.defaultCommand;
  }

  getViewType(): string {
    return TERMINAL_PANE_VIEW_TYPE;
  }

  getDisplayText(): string {
    return `Terminal: ${this.command}`;
  }

  getIcon(): string {
    return "terminal";
  }

  /** Override the command before the view connects (used by palette commands). */
  setCommand(command: string): void {
    this.command = command;
  }

  async onOpen(): Promise<void> {
    const container = this.containerEl.children[1] as HTMLElement;
    container.empty();
    container.addClass("terminal-pane-view");

    const termEl = container.createDiv({ cls: "terminal-pane-terminal" });
    const overlayEl = container.createDiv({ cls: "terminal-pane-overlay" });
    overlayEl.style.display = "none";

    const plugin = (this.app as unknown as { plugins: { plugins: Record<string, unknown> } })
      .plugins.plugins["terminal-pane"] as TerminalPanePlugin;
    const settings = plugin.settings;

    this.terminal = new Terminal({
      scrollback: settings.scrollback,
      fontFamily: settings.fontFamily || undefined,
      fontSize: settings.fontSize,
      cursorBlink: true,
    });
    this.fitAddon = new FitAddon();
    this.terminal.loadAddon(this.fitAddon);
    this.terminal.loadAddon(new WebLinksAddon());
    this.terminal.open(termEl);

    try {
      this.fitAddon.fit();
    } catch {
      // container may not be laid out yet; non-fatal
    }

    this.terminal.onData((data) => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(data);
      }
    });

    this.terminal.textarea?.addEventListener("focus", () => this.terminal?.focus());

    this.reconnectHandler = () => this.connect(overlayEl, termEl);
    this.connect(overlayEl, termEl);

    this.resizeObserver = new ResizeObserver(() => this.sendResize());
    this.resizeObserver.observe(termEl);

    this.registerEvent(this.app.workspace.on("resize", () => this.sendResize()));
  }

  private async connect(overlayEl: HTMLElement, _termEl: HTMLElement): Promise<void> {
    const plugin = (this.app as unknown as { plugins: { plugins: Record<string, unknown> } })
      .plugins.plugins["terminal-pane"] as TerminalPanePlugin;
    this.client.setGatewayUrl(plugin.settings.gatewayUrl);

    const cwd = plugin.settings.defaultCwd || ((this.app.vault.adapter as { getBasePath?: () => string }).getBasePath?.() ?? "");
    let session;
    try {
      session = await this.client.createSession({ cmd: this.command, cwd });
    } catch (err) {
      this.showOverlay(overlayEl, `gateway unreachable at ${plugin.settings.gatewayUrl}\n${String(err)}`);
      return;
    }

    const ws = this.client.openTerm(session.wsPath);
    this.ws = ws;
    this.disconnected = false;

    ws.binaryType = "arraybuffer";

    ws.addEventListener("open", () => {
      this.hideOverlay(overlayEl);
      this.sendResize();
    });

    ws.addEventListener("message", (ev: MessageEvent) => {
      if (!this.terminal) return;
      if (typeof ev.data === "string") {
        this.handleControl(ev.data, overlayEl);
      } else if (ev.data instanceof ArrayBuffer) {
        this.terminal.write(new Uint8Array(ev.data));
      }
    });

    ws.addEventListener("close", (ev: CloseEvent) => {
      if (this.disconnected) return;
      this.disconnected = true;
      if (ev.code === 1000) {
        // clean close (exit handled by control frame or already shown)
        return;
      }
      this.showOverlay(overlayEl, "connection lost — press R to reconnect", true);
    });

    ws.addEventListener("error", () => {
      this.showOverlay(overlayEl, "socket error");
    });
  }

  private handleControl(text: string, overlayEl: HTMLElement): void {
    let msg: { type?: string; code?: number };
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }
    if (msg.type === "exit") {
      this.terminal?.write(`\r\n\x1b[2mprocess exited (code ${msg.code ?? "?"})\x1b[0m\r\n`);
      this.showOverlay(overlayEl, `process exited (code ${msg.code ?? "?"})`);
    }
  }

  private sendResize(): void {
    if (!this.fitAddon || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      const dims = this.fitAddon.proposeDimensions();
      if (dims && dims.cols > 0 && dims.rows > 0) {
        this.ws.send(JSON.stringify({ type: "resize", cols: dims.cols, rows: dims.rows }));
      }
    } catch {
      // non-fatal
    }
  }

  private showOverlay(overlayEl: HTMLElement, message: string, reconnect = false): void {
    overlayEl.empty();
    overlayEl.createEl("div", { text: message });
    if (reconnect && this.reconnectHandler) {
      const btn = overlayEl.createEl("button", { text: "Reconnect" });
      btn.addEventListener("click", () => this.reconnectHandler?.());
      const hint = overlayEl.createEl("div", { text: "(or press R)" });
      hint.style.fontSize = "0.85em";
      hint.style.opacity = "0.7";
      const onKey = (e: KeyboardEvent) => {
        if (e.key.toLowerCase() === "r") {
          window.removeEventListener("keydown", onKey);
          this.reconnectHandler?.();
        }
      };
      window.addEventListener("keydown", onKey);
    }
    overlayEl.style.display = "flex";
  }

  private hideOverlay(overlayEl: HTMLElement): void {
    overlayEl.style.display = "none";
  }

  async onClose(): Promise<void> {
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    if (this.ws) {
      if (this.ws.readyState === WebSocket.OPEN) {
        try {
          this.ws.send(JSON.stringify({ type: "kill" }));
        } catch {
          // best-effort
        }
      }
      this.ws.close();
      this.ws = null;
    }
    this.terminal?.dispose();
    this.terminal = null;
  }
}
