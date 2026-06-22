import { App, PluginSettingTab, Setting } from "obsidian";
import type TerminalPanePlugin from "./main.js";

export interface TerminalPaneSettings {
  gatewayUrl: string;
  defaultCommand: string;
  defaultCwd: string;
  scrollback: number;
  fontFamily: string;
  fontSize: number;
}

export const DEFAULT_SETTINGS: TerminalPaneSettings = {
  gatewayUrl: "ws://localhost:7681",
  defaultCommand: "opencode",
  defaultCwd: "",
  scrollback: 5000,
  fontFamily: "",
  fontSize: 14,
};

export class TerminalPaneSettingTab extends PluginSettingTab {
  plugin: TerminalPanePlugin;

  constructor(app: App, plugin: TerminalPanePlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl)
      .setName("Gateway URL")
      .setDesc("WebSocket URL of the ignis-agent-gateway (e.g. ws://localhost:7681).")
      .addText((text) =>
        text
          .setPlaceholder("ws://localhost:7681")
          .setValue(this.plugin.settings.gatewayUrl)
          .onChange(async (value) => {
            this.plugin.settings.gatewayUrl = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Default command")
      .setDesc("Command to run when opening a terminal pane (e.g. opencode, bash).")
      .addText((text) =>
        text
          .setPlaceholder("opencode")
          .setValue(this.plugin.settings.defaultCommand)
          .onChange(async (value) => {
            this.plugin.settings.defaultCommand = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Default working directory")
      .setDesc("cwd for the terminal. Leave blank to use the vault path.")
      .addText((text) =>
        text
          .setPlaceholder("(vault path)")
          .setValue(this.plugin.settings.defaultCwd)
          .onChange(async (value) => {
            this.plugin.settings.defaultCwd = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Scrollback")
      .addText((text) =>
        text
          .setPlaceholder("5000")
          .setValue(String(this.plugin.settings.scrollback))
          .onChange(async (value) => {
            const n = Number.parseInt(value, 10);
            if (Number.isFinite(n) && n > 0) {
              this.plugin.settings.scrollback = n;
              await this.plugin.saveSettings();
            }
          }),
      );

    new Setting(containerEl).setName("Font family").addText((text) =>
      text
        .setPlaceholder("(default)")
        .setValue(this.plugin.settings.fontFamily)
        .onChange(async (value) => {
          this.plugin.settings.fontFamily = value;
          await this.plugin.saveSettings();
        }),
    );

    new Setting(containerEl)
      .setName("Font size")
      .addText((text) =>
        text
          .setPlaceholder("14")
          .setValue(String(this.plugin.settings.fontSize))
          .onChange(async (value) => {
            const n = Number.parseInt(value, 10);
            if (Number.isFinite(n) && n > 0) {
              this.plugin.settings.fontSize = n;
              await this.plugin.saveSettings();
            }
          }),
      );
  }
}
