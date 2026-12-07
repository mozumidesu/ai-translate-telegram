/*
 * AI Translate for Telegram — Translate all below.
 *
 * From a message's menu, right after AI Translate: that message and every one
 * under it that someone else wrote, in as few requests as the core needs, a
 * screenful in one (translateBatch), each translation under its own message as
 * soon as its request is answered. The card holds one answer, and this brings
 * many, so they go in the line of ours under each message (notes.ts), kept by
 * the message's id. The same as ai-translate/index.tsx; which messages go, and
 * how, is the core's.
 *
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { belowToTranslate, notify, translateBatch, wasCancelled } from "../ai-translate/core/translate";
import { type Shown, theClient } from "./client";
import { type Marked, toMarked } from "./formatted";
import { hasTranslation, translationUnder } from "./notes";

/** Chats with a Translate all below still being answered: a second click would ask for it all twice. */
const going = new Set<string>();

const below = (shown: Shown) => belowToTranslate(shown.chatId, shown.id, id => hasTranslation(shown.chatId, id));

/** Whether the menu offers it: only where it saves something, two messages or more below this one. */
export const offersBelow = (shown: Shown) => !going.has(shown.chatId) && below(shown).length > 0;

/**
 * A failure stops the rest and is said once, as a single translation's is;
 * what had arrived stays.
 */
export async function translateBelow(shown: Shown) {
    const { chatId } = shown;
    if (going.has(chatId)) return;

    const items = below(shown);
    if (!items.length) return;

    // Code stays fenced, as for one message read from the menu, so the core keeps it and finds the same translation again.
    const told = new Map((theClient()?.recent(chatId) ?? []).map(m => [m.id, m]));
    const marked = new Map<string, Marked>();
    const asked = items.map(item => {
        const one = toMarked(item.text, told.get(item.id)?.entities ?? [], { readOnly: true });
        marked.set(item.id, one);
        return { ...item, text: one.marked };
    });

    going.add(chatId);
    try {
        await translateBatch(chatId, asked, (id, result) => {
            const back = marked.get(id)?.back(result.text) ?? { text: result.text, entities: [] };
            translationUnder(chatId, id, { kind: "translation", text: back.text, entities: back.entities, from: result.sourceLanguage });
        });
    } catch (e) {
        if (!wasCancelled(e)) notify(e, "failure");
    } finally {
        going.delete(chatId);
    }
}
