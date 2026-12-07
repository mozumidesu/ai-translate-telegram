/*
 * AI Translate for Telegram — a line of ours under a message.
 *
 * Under your own messages, what a native speaker would have written, from AI
 * Learn, and what you typed before it was translated, while Show the original
 * is on; under other people's, the translation Translate all below brought
 * (below.ts). It is the line ai-translate/index.tsx draws under a message,
 * seen only by the person using the script, since it is drawn in their
 * browser and sent nowhere.
 *
 * A line under your own message is known before the message is drawn, which
 * has no id yet, so it is kept by chat and text, as the plugin keeps it by
 * text; a translation is kept by chat and the message's id. The clients
 * redraw their messages as they please and take anything of ours with them,
 * so the line is put back whenever a message on the screen lacks it.
 *
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { config } from "../ai-translate/core/host";
import { LANGUAGES } from "../ai-translate/core/languages";
import type { Part } from "../ai-translate/core/learn";
import { currentLocale, shapeLanguageName, t } from "../ai-translate/core/locales";
import { theClient } from "./client";
import type { Entity, Kind } from "./formatted";
import { correctIcon, translateIcon } from "./icons";

export type Note =
    | { kind: "correction"; parts: Part[]; why: string; }
    | { kind: "original"; text: string; entities: Entity[]; }
    /** Someone else's message, translated; `from` is the language the model said it was in. */
    | { kind: "translation"; text: string; entities: Entity[]; from?: string; };

/** A language as the person reading it calls it, "арабский" in a Russian interface. */
export function languageName(reported: string) {
    const said = reported.trim();
    const known = LANGUAGES.find(l => l.code.toLowerCase() === said.toLowerCase() || l.value.toLowerCase() === said.toLowerCase());
    const code = known?.code ?? said;

    try {
        const display = new Intl.DisplayNames([currentLocale()], { type: "language" }).of(code);
        if (display && display.toLowerCase() !== code.toLowerCase()) return shapeLanguageName(display);
    } catch {
        // An unknown code, or a browser without the name tables.
    }

    return shapeLanguageName(known?.value ?? said);
}

/** Its own element: no rule of the client's is written for a name like this. */
export const TAG = "ai-translate-note";

const CSS = `
:host { display: block; }
.note {
    display: block;
    margin-top: .35em;
    font-style: italic;
    font-size: .92em;
    line-height: 1.35;
    opacity: .75;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    user-select: text;
}
svg { vertical-align: text-bottom; margin-inline-end: .25em; }
.fixed { font-weight: 600; text-decoration: underline dotted; text-underline-offset: 2px; }
.why { display: block; opacity: .85; }
.bold { font-weight: 600; }
/* Inside a line in italics, emphasis is upright. */
.italic { font-style: normal; }
.underline { text-decoration: underline; }
.strike { text-decoration: line-through; }
.underline.strike { text-decoration: underline line-through; }
.code { font-family: ui-monospace, Menlo, Consolas, monospace; font-style: normal; }
/* A translation is read, not glanced at: upright, and as clear as the message above it. */
.translation { font-style: normal; opacity: 1; }
.translation .from { display: block; margin-top: .15em; font-size: .85em; opacity: .7; }
.hide { all: unset; cursor: pointer; text-decoration: underline; text-underline-offset: 2px; }
.hide:focus-visible { outline: 2px solid currentColor; outline-offset: 1px; border-radius: 2px; }
`;

/** What the typed text's formatting looks like in the line: its own kinds, as classes. */
const DRAWN: Partial<Record<Kind, string>> = { bold: "bold", italic: "italic", underline: "underline", strike: "strike", code: "code", pre: "code" };

/** The text as it was typed, with the formatting it was typed with. */
function typed(text: string, entities: Entity[]) {
    const drawn = entities.filter(e => DRAWN[e.kind]);
    const cuts = [...new Set([0, text.length, ...drawn.flatMap(e => [e.offset, e.offset + e.length])])]
        .filter(at => at >= 0 && at <= text.length)
        .sort((a, b) => a - b);

    const parts: (string | HTMLElement)[] = [];
    for (let i = 0; i + 1 < cuts.length; i++) {
        const [from, to] = [cuts[i], cuts[i + 1]];
        const classes = [...new Set(drawn.filter(e => e.offset <= from && e.offset + e.length >= to).map(e => DRAWN[e.kind]!))];
        if (!classes.length) {
            parts.push(text.slice(from, to));
            continue;
        }
        const span = document.createElement("span");
        span.className = classes.join(" ");
        span.textContent = text.slice(from, to);
        parts.push(span);
    }
    return parts;
}

/** Past this many of either kind, the oldest is forgotten, one at a time: a batch fills it fast. */
const KEPT = 200;
const notes = new Map<string, Note>();
const translations = new Map<string, Note>();

// Spaces as the screen gives them back are not always the ones that were sent.
const keyOf = (chatId: string, text: string) => `${chatId}\n${text.replace(/\s+/g, "")}`;
const idKey = (chatId: string, id: string) => `${chatId}\n${id}`;

function keep(map: Map<string, Note>, key: string, note: Note) {
    map.delete(key);
    if (map.size >= KEPT) map.delete(map.keys().next().value!);
    map.set(key, note);
}

/** What goes under the message `text` in `chatId`, once it is on the screen. */
export function noteUnder(chatId: string, text: string, note: Note) {
    keep(notes, keyOf(chatId, text), note);
    draw();
}

/** A translation under someone else's message `id` in `chatId`, there until it is hidden or the page goes. */
export function translationUnder(chatId: string, id: string, note: Note) {
    keep(translations, idKey(chatId, id), note);
    draw();
}

/** Whether that message has a translation under it: Translate all below leaves it out. */
export const hasTranslation = (chatId: string, id: string) => translations.has(idKey(chatId, id));

function render(note: Note, hide?: () => void) {
    const line = document.createElement("span");
    line.className = "note";

    if (note.kind === "translation") {
        line.classList.add("translation");
        const text = document.createElement("span");
        // Its own direction: Arabic under a Russian message starts at the right.
        text.dir = "auto";
        text.append(...typed(note.text, note.entities));
        line.append(translateIcon(16), text);

        const from = document.createElement("span");
        from.className = "from";
        if (note.from) from.append(t("message.translatedFrom", { language: languageName(note.from) }), " · ");
        const button = document.createElement("button");
        button.type = "button";
        button.className = "hide";
        button.textContent = t("message.hide");
        button.onclick = e => {
            // The message's own click is the client's, and this one is not for it.
            e.stopPropagation();
            hide?.();
        };
        from.append(button);
        line.append(from);
        return line;
    }

    if (note.kind === "original") {
        line.append(translateIcon(16), t("message.youWrote"), " ", ...typed(note.text, note.entities));
        return line;
    }

    line.append(correctIcon(16));
    if (!note.parts.length) {
        line.append(t("message.fine"));
        return line;
    }

    line.append(t("message.native"), " ");
    note.parts.forEach((part, at) => {
        if (at) line.append(" ");
        if (!part.changed) return line.append(part.text);
        const fixed = document.createElement("span");
        fixed.className = "fixed";
        fixed.textContent = part.text;
        line.append(fixed);
    });
    if (note.why) {
        const why = document.createElement("span");
        why.className = "why";
        why.textContent = note.why;
        line.append(why);
    }
    return line;
}

const placed = new WeakMap<Element, Note>();

function make(note: Note, hide?: () => void) {
    const host = document.createElement(TAG);
    // Closed, like everything else of ours: nothing on the page can reach in.
    const root = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = CSS;
    root.append(style, render(note, hide));
    placed.set(host, note);
    return host;
}

/** Every message on the screen gets the line it should have, and loses one it should not. */
export function draw() {
    const client = theClient();
    if (!client || (!notes.size && !translations.size && !document.querySelector(TAG))) return;

    const wanted = new Map<Element, { note?: Note; hide?: () => void; }>();

    // Read each time: switched off, what is already drawn goes too.
    const originals = config().showOriginal === true;
    if (notes.size || document.querySelector(TAG))
        for (const message of client.ownMessages()) {
            const found = notes.get(keyOf(message.chatId, message.text));
            wanted.set(message.element, { note: found?.kind === "original" && !originals ? undefined : found });
        }

    if (translations.size || document.querySelector(TAG))
        for (const { chatId, id, element } of client.onScreen()) {
            const key = idKey(chatId, id);
            const note = translations.get(key);
            // A message that has both keeps the translation: someone asked for it.
            if (note) wanted.set(element, { note, hide: () => (translations.delete(key), draw()) });
            else if (!wanted.has(element)) wanted.set(element, {});
        }

    for (const [element, { note, hide }] of wanted) {
        const there = element.querySelector(TAG);
        if (there && placed.get(there) === note) continue;

        there?.remove();
        if (note) client.putUnder(element, make(note, hide));
    }
}

let watching = false;
/** A chat opened, a message drawn or redrawn: all of it is caught within half a second. */
export function installNotes() {
    if (watching) return;
    watching = true;
    setInterval(() => {
        try {
            draw();
        } catch (e) {
            console.error("[AI Translate]", e);
        }
    }, 500);
}
