/*
 * AI Translate for Telegram — what each of the two clients has to answer.
 *
 * Web A (web.telegram.org/a/) and Web K (web.telegram.org/k/) are separate
 * apps that share nothing but the protocol, so each has a file of its own,
 * weba.ts and webk.ts, and everything else asks through this one shape.
 *
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { Said } from "../ai-translate/core/host";
import type { Entity } from "./formatted";

/** A message of the chat's, as the core reads it, with the formatting it was written with. */
export interface Told extends Said {
    entities: Entity[];
}

/** A message drawn on the screen now, by where it is. */
export interface Drawn {
    chatId: string;
    id: string;
    element: Element;
}

/** A message someone opened the menu on. */
export interface Shown {
    chatId: string;
    id: string;
    text: string;
    entities: Entity[];
    /** Written by the person using the script. */
    mine: boolean;
    /** Who wrote it, as the client names them, when the client knows: the core tells the model, so verbs and adjectives agree with the writer. */
    author?: string;
    /** The message on the screen, where the answer is put beside it. */
    element: Element;
}

export interface TelegramClient {
    name: "a" | "k";
    /** Hooks that have to be in place before the client's own code runs. */
    install(): void;
    /** Why the hooks are not in front of the client's sending, for the log, or nothing once they are: until then messages go as typed. */
    unhooked(): string | undefined;
    /** The chat that is open, as a Bot API id: users as they are, groups negative, channels -100… */
    openChat(): string | undefined;
    chatTitle(chatId: string): string | undefined;
    /** The chat's messages, oldest first. */
    recent(chatId: string): Told[];
    meId(): string | undefined;
    /** The message under a right click, or nothing when it was not on one. */
    shownAt(target: Element): Shown | undefined;
    /** The person's own messages that are on the screen. */
    ownMessages(): Shown[];
    /** Every message on the screen, anyone's, without reading what it says. */
    onScreen(): Drawn[];
    /** A line of ours under a message's text, inside its bubble. */
    putUnder(element: Element, line: HTMLElement): void;
    /** The client's message menu as it is drawn: where items go, how one looks, how it is shut. */
    menu: {
        itemsIn(added: Element): Element | undefined;
        item(label: string): HTMLElement;
        close(): void;
    };
    /** How the client's own windows come and go, for ours to do the same. */
    windows: {
        /** Rules for .sheet, the dimmed layer, whose opacity is the fade, and .panel, the window that moves: as first drawn, .open, .closing. */
        css: string;
        /** How long one that is shutting stays, as the client keeps its own. */
        leavesIn: number;
        /** What the client's own animation setting leaves of it now: movement and fade, the fade alone, or nothing. */
        motion(): "full" | "fade" | "none";
    };
    /** The button in each chat bar that ours goes in front of. */
    composerAnchors(): Element[];
    /** The chat box of `chatId` holds `text` again, if it is open here, on the same topic or both on none, and empty. */
    restore(chatId: string, text: string, entities: Entity[], thread?: string): boolean;
}

let current: TelegramClient | undefined;

/** Which client this page is, set once by main.ts. */
export const useClient = (client: TelegramClient) => {
    current = client;
};
export const theClient = () => current;
