import "./game-console.css";
import { Container, type Application, type DestroyOptions } from "pixi.js";
import type { Server, ServerMessage } from "./server";

const MAX_MESSAGES = 100;
const MAX_MESSAGE_LENGTH = 100;
const NEAR_BOTTOM = 4;
const CONNECTION_NOTICE_MS = 2000;
let nextChatId = 0;

/** Native chat UI attached to the same parent as the game canvas. */
export class GameConsole extends Container {
  readonly input: HTMLInputElement;
  readonly messageContainer: HTMLDivElement;
  private readonly panel: HTMLElement;
  private readonly chatContent: HTMLDivElement;
  private readonly toggleButton: HTMLButtonElement;
  private readonly gameParent: HTMLElement;
  private readonly form: HTMLFormElement;
  private readonly status: HTMLParagraphElement;
  private readonly sendButton: HTMLButtonElement;
  private readonly latestButton: HTMLButtonElement;
  private readonly server: Server;
  private history: ServerMessage[] = [];
  private unread = 0;
  private hasConnected = false;
  private isOpen = false;
  private hiddenUnread = 0;
  private statusTimer: ReturnType<typeof setTimeout> | undefined;

  get messages(): readonly ServerMessage[] {
    return this.history;
  }

  constructor({ app, server }: { app: Application; server: Server }) {
    super({ eventMode: "none" });
    const parent = app.canvas.parentElement;
    if (!parent) throw new Error("Chat requires an attached game canvas");
    this.server = server;
    this.gameParent = parent;

    this.panel = document.createElement("section");
    this.panel.className = "game-console-panel";
    this.panel.setAttribute("aria-label", "Game chat");

    this.chatContent = document.createElement("div");
    this.chatContent.className = "game-console-content";
    this.chatContent.id = `game-chat-${++nextChatId}`;
    this.chatContent.hidden = true;

    this.toggleButton = document.createElement("button");
    this.toggleButton.type = "button";
    this.toggleButton.className = "game-console-toggle";
    this.toggleButton.setAttribute("aria-controls", this.chatContent.id);
    this.toggleButton.setAttribute("aria-expanded", "false");
    this.toggleButton.setAttribute("aria-keyshortcuts", "`");
    this.toggleButton.title = "Show or hide chat with backtick (`).";
    this.toggleButton.addEventListener("click", this.toggleChat);

    this.messageContainer = document.createElement("div");
    this.messageContainer.className = "game-console-history";
    this.messageContainer.setAttribute("role", "log");
    this.messageContainer.setAttribute("aria-label", "Chat history");
    this.messageContainer.setAttribute("aria-live", "polite");
    this.messageContainer.setAttribute("aria-relevant", "additions");
    this.messageContainer.setAttribute("aria-atomic", "false");
    this.messageContainer.tabIndex = 0;

    this.latestButton = document.createElement("button");
    this.latestButton.type = "button";
    this.latestButton.className = "game-console-latest";
    this.latestButton.hidden = true;
    this.latestButton.addEventListener("click", this.jumpToLatest);
    this.messageContainer.addEventListener("scroll", this.onScroll);

    this.status = document.createElement("p");
    this.status.className = "game-console-status";
    this.status.setAttribute("role", "status");

    this.form = document.createElement("form");
    this.form.className = "game-console-form";
    this.form.setAttribute("aria-label", "Send a chat message");

    this.input = document.createElement("input");
    this.input.type = "text";
    this.input.maxLength = MAX_MESSAGE_LENGTH;
    this.input.placeholder = "Say something...";
    this.input.setAttribute("aria-label", "Chat message");
    this.input.autocomplete = "off";

    this.sendButton = document.createElement("button");
    this.sendButton.type = "submit";
    this.sendButton.textContent = "Send";

    this.form.append(this.input, this.sendButton);
    this.chatContent.append(this.messageContainer, this.latestButton, this.status, this.form);
    this.panel.append(this.toggleButton, this.chatContent);
    // Keep chat pointer/keyboard events out of game input handlers.
    this.panel.addEventListener("pointerdown", this.stopPropagation);
    this.panel.addEventListener("pointerup", this.stopPropagation);
    this.panel.addEventListener("wheel", this.stopPropagation, { passive: true });
    this.panel.addEventListener("keydown", this.stopPropagation);
    this.panel.addEventListener("keyup", this.stopPropagation);
    this.form.addEventListener("submit", this.submitMessage);
    parent.appendChild(this.panel);
    document.addEventListener("keydown", this.onToggleKey, true);

    server.onMessage(this.onMessage);
    server.socket.on("connect", this.updateConnection);
    server.socket.on("disconnect", this.updateConnection);
    server.socket.on("connect_error", this.updateConnection);
    this.updateConnection();
  }

  private updateToggle() {
    const unread = this.hiddenUnread ? ` (${this.hiddenUnread} new)` : "";
    const offline = this.server.socket.connected ? "" : " · Offline";
    this.toggleButton.textContent = `${this.isOpen ? "Hide chat" : "Chat"}${unread}${offline} · \``;
    this.toggleButton.setAttribute("aria-expanded", String(this.isOpen));
  }

  private toggleChat = () => {
    this.isOpen = !this.isOpen;
    this.chatContent.hidden = !this.isOpen;
    if (this.isOpen) {
      this.hiddenUnread = 0;
      this.jumpToLatest();
      this.input.focus({ preventScroll: true });
    } else {
      this.toggleButton.focus({ preventScroll: true });
    }
    this.updateToggle();
  };

  private onToggleKey = (event: KeyboardEvent) => {
    if (event.key !== "`" || event.shiftKey || event.ctrlKey || event.altKey ||
        event.metaKey || event.repeat || event.isComposing || event.defaultPrevented) return;
    const target = event.target;
    if (target instanceof Element) {
      if (target !== document.body && target !== document.documentElement &&
          !this.gameParent.contains(target)) return;
      const editor = target.closest("input, textarea, select, [contenteditable]");
      if (editor && !this.panel.contains(editor)) return;
    }
    event.preventDefault();
    event.stopPropagation();
    this.toggleChat();
  };

  private stopPropagation = (event: Event) => event.stopPropagation();

  private setStatus(text: string, duration = 0) {
    clearTimeout(this.statusTimer);
    this.statusTimer = undefined;
    if (this.status.textContent !== text) this.status.textContent = text;
    this.status.hidden = !text;
    if (duration > 0) {
      this.statusTimer = setTimeout(() => {
        this.status.textContent = "";
        this.status.hidden = true;
        this.statusTimer = undefined;
      }, duration);
    }
  }

  private updateConnection = () => {
    const connected = this.server.socket.connected;
    this.sendButton.disabled = !connected;
    this.panel.dataset.connected = String(connected);
    if (connected) {
      this.setStatus(this.hasConnected ? "Reconnected — your draft is ready to send." : "Connected", CONNECTION_NOTICE_MS);
      this.hasConnected = true;
    } else {
      this.setStatus("Disconnected — messages cannot be sent. Your draft is kept.");
    }
    this.updateToggle();
  };

  private submitMessage = (event: SubmitEvent) => {
    event.preventDefault();
    if (!this.server.socket.connected) {
      this.updateConnection();
      return;
    }
    const content = this.input.value.trim();
    if (!content) {
      return;
    }
    if (Array.from(this.input.value).length > MAX_MESSAGE_LENGTH) {
      this.setStatus("Keep your message to 100 characters or fewer.");
      return;
    }
    this.server.sendMessage({ content });
    this.input.value = "";
    this.setStatus("");
    this.input.focus();
  };

  private onMessage = (message: ServerMessage) => this.addMessage(message);

  private atLatest() {
    const log = this.messageContainer;
    return log.scrollHeight - log.clientHeight - log.scrollTop <= NEAR_BOTTOM;
  }

  private clearUnread() {
    this.unread = 0;
    this.latestButton.hidden = true;
  }

  private onScroll = () => {
    if (this.isOpen && this.atLatest()) this.clearUnread();
  };

  private jumpToLatest = () => {
    this.messageContainer.scrollTop = this.messageContainer.scrollHeight;
    this.clearUnread();
  };

  addMessage(...messages: ServerMessage[]) {
    if (messages.length === 0) return;
    const log = this.messageContainer;
    const followLatest = this.isOpen && this.atLatest();
    const previousTop = log.scrollTop;
    let removedHeight = 0;

    for (const message of messages) {
      this.history.push(message);
      const row = document.createElement("p");
      row.className = "game-console-message";
      const prefix = document.createElement("span");
      prefix.className = "game-console-author";
      if (message.authorType === "server") {
        prefix.classList.add("game-console-author--server");
        prefix.textContent = "[server] ";
      } else if (message.authorType === "user") {
        prefix.classList.add("game-console-author--user");
        prefix.textContent = `<${message.authorName ?? "unknown"}> `;
      }
      // Treat all names and messages as text, never markup.
      row.append(prefix, document.createTextNode(message.content));
      log.appendChild(row);
      if (this.history.length > MAX_MESSAGES) {
        this.history.shift();
        const oldest = log.firstElementChild as HTMLElement | null;
        if (oldest) {
          removedHeight += oldest.offsetHeight;
          oldest.remove();
        }
      }
    }
    if (!this.isOpen) {
      this.hiddenUnread = Math.min(MAX_MESSAGES, this.hiddenUnread + messages.length);
      this.updateToggle();
      return;
    }
    if (followLatest) {
      this.jumpToLatest();
    } else {
      log.scrollTop = Math.max(0, previousTop - removedHeight);
      this.unread = Math.min(MAX_MESSAGES, this.unread + messages.length);
      this.latestButton.textContent = `${this.unread} new ${this.unread === 1 ? "message" : "messages"} — jump to latest`;
      this.latestButton.hidden = false;
    }
  }

  override destroy(options?: DestroyOptions) {
    clearTimeout(this.statusTimer);
    document.removeEventListener("keydown", this.onToggleKey, true);
    this.toggleButton.removeEventListener("click", this.toggleChat);
    this.server.socket.off("message", this.onMessage);
    this.server.socket.off("connect", this.updateConnection);
    this.server.socket.off("disconnect", this.updateConnection);
    this.server.socket.off("connect_error", this.updateConnection);
    this.form.removeEventListener("submit", this.submitMessage);
    this.latestButton.removeEventListener("click", this.jumpToLatest);
    this.messageContainer.removeEventListener("scroll", this.onScroll);
    for (const event of ["pointerdown", "pointerup", "wheel", "keydown", "keyup"]) {
      this.panel.removeEventListener(event, this.stopPropagation);
    }
    this.panel.remove();
    super.destroy(options);
  }
}
