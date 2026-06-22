import { Plugin } from "obsidian";
import { TerminalPaneSettingTab, DEFAULT_SETTINGS, type TerminalPaneSettings } from "./settings.js";
import { TerminalPaneView, TERMINAL_PANE_VIEW_TYPE } from "./view.js";

export default class TerminalPanePlugin extends Plugin {
  declare settings: TerminalPaneSettings;

  async onload(): Promise<void> {
    await this.loadSettings();

    this.registerView(TERMINAL_PANE_VIEW_TYPE, (leaf) => new TerminalPaneView(leaf, this));

    this.addSettingTab(new TerminalPaneSettingTab(this.app, this));

    this.addCommand({
      id: "open-terminal-pane",
      name: "Open terminal pane",
      callback: () => this.openTerminal(),
    });

    this.addCommand({
      id: "open-terminal-pane-shell",
      name: "Open terminal pane (shell)",
      callback: () => this.openTerminal({ command: "bash" }),
    });

    this.addCommand({
      id: "open-terminal-pane-opencode",
      name: "Open terminal pane (opencode)",
      callback: () => this.openTerminal({ command: "opencode" }),
    });

    this.addRibbonIcon("terminal", "Open terminal pane", () => this.openTerminal());
  }

  async openTerminal(opts: { command?: string } = {}): Promise<void> {
    const { workspace } = this.app;
    const leaf = workspace.getLeaf(false);
    await leaf.setViewState({
      type: TERMINAL_PANE_VIEW_TYPE,
      active: true,
    });
    const view = leaf.view;
    if (view instanceof TerminalPaneView && opts.command) {
      view.setCommand(opts.command);
    }
    workspace.revealLeaf(leaf);
  }

  onunload(): void {
    // View cleanup is handled by each view's onClose; nothing global to tear down.
  }

  async loadSettings(): Promise<void> {
    const data = (await this.loadData()) as Partial<TerminalPaneSettings>;
    this.settings = { ...DEFAULT_SETTINGS, ...data };
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }
}
