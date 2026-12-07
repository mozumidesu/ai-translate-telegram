/*
 * AI Translate for Telegram — the settings page.
 *
 * In the order of the plugin's own (ai-translate/settings.ts), which reads
 * top to bottom in the order someone meets it: what to connect to, how it
 * behaves, how the translation reads, what it looks like, and the upkeep.
 * The languages and the open chat are on the panel behind the chat bar
 * button, as they are in Discord, and not repeated here.
 *
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { config, set } from "../ai-translate/core/host";
import { LOCALES, t } from "../ai-translate/core/locales";
import { record } from "../ai-translate/core/log";
import { FREE_MODELS } from "../ai-translate/core/providers";
import {
    baseUrlOf, canRemove, checkKey, dropKey, emptySlot, hasKey, keyHeading, keyHint, keyNeedsAddress, keyRef, keySavedElsewhere,
    keyToShow, modelOf, MOST_SLOTS, NONE, OTHER, pruneKeys, PROVIDERS, providerLabel, readSlots, type Slot, slotName, storeKey,
    writeSlots
} from "../ai-translate/core/slots";
import { headerLinks } from "./feedback";
import { correctionsRow } from "./learn";
import { logsRow } from "./logs";
import { changed, hint, openSheet, sectionTitle, type Sheet } from "./sheet";
import { addStyle, follow } from "./ui";
import { updateRow } from "./update";

type Option = { value: string; label: string; };

type Field =
    | { kind: "select"; name: string; label: () => string; hint?: () => string; options: () => Option[]; }
    | { kind: "switch" | "text" | "area"; name: string; label: () => string; hint?: () => string; };

type Item =
    | Field
    | { kind: "title"; key: string; }
    | { kind: "providers" | "keep" | "update" | "logs"; }
    | { kind: "corrections"; follows: string; };

const APP = { app: "Telegram" };

const ITEMS: Item[] = [
    // What it talks to: first on the page, so nothing announces it.
    { kind: "providers" },

    { kind: "title", key: "section.behaviour" },
    {
        kind: "select", name: "mode", label: () => t("mode.name"), hint: () => t("mode.desc"),
        options: () => [{ value: "perChannel", label: t("mode.perChannel") }, { value: "always", label: t("mode.always") }]
    },
    {
        kind: "select", name: "onError", label: () => t("onError.name"), hint: () => t("onError.desc"),
        options: () => [{ value: "hold", label: t("onError.hold") }, { value: "sendAsTyped", label: t("onError.send") }]
    },
    { kind: "switch", name: "explain", label: () => t("explain.name"), hint: () => t("explain.desc") },
    { kind: "switch", name: "aiLearn", label: () => t("learn.name"), hint: () => t("learn.desc") },
    // Nothing to look back over until the switch above is on.
    { kind: "corrections", follows: "aiLearn" },

    { kind: "title", key: "section.translation" },
    {
        kind: "select", name: "gender", label: () => t("gender.name"), hint: () => t("gender.desc"),
        options: () => [
            { value: "unset", label: t("gender.unset") },
            { value: "male", label: t("gender.male") },
            { value: "female", label: t("gender.female") }
        ]
    },
    {
        kind: "select", name: "formality", label: () => t("formality.name"), hint: () => t("formality.desc"),
        options: () => [
            { value: "match", label: t("formality.match") },
            { value: "informal", label: t("formality.informal") },
            { value: "formal", label: t("formality.formal") }
        ]
    },
    { kind: "switch", name: "useContext", label: () => t("context.name"), hint: () => t("context.desc") },
    { kind: "text", name: "glossary", label: () => t("glossary.name"), hint: () => t("glossary.desc") },
    { kind: "area", name: "extraInstructions", label: () => t("extra.name"), hint: () => t("extra.desc") },
    // Nothing to set: how to keep part of a message untranslated.
    { kind: "keep" },

    { kind: "title", key: "section.look" },
    {
        kind: "select", name: "locale",
        label: () => t("locale.name"), hint: () => t("locale.descApp", APP),
        options: () => LOCALES.map(l => ({ value: l.value, label: l.value === "auto" ? t("locale.autoApp", APP) : l.label }))
    },
    { kind: "switch", name: "showOriginal", label: () => t("showOriginal.name"), hint: () => t("showOriginal.desc") },

    // Upkeep, at the foot, with no heading.
    { kind: "update" },
    { kind: "logs" }
];

const CSS = `
.slot + .slot { margin-top: .9rem; padding-top: .9rem; border-top: 1px solid var(--line); }
.slot > label { margin-top: .55rem; }
.slot > label:first-child { margin-top: 0; }

.keyrow { display: flex; gap: .45rem; align-items: center; }
.keyrow input { flex: 1; min-width: 0; }
.signs { display: flex; gap: .45rem; margin-top: .55rem; }

.sign {
    all: unset;
    cursor: pointer;
    min-width: 2rem;
    height: 2rem;
    padding: 0 .5rem;
    display: inline-grid;
    place-items: center;
    border-radius: 10px;
    border: 1px solid var(--line);
    background: var(--field);
    color: var(--fg);
    font-size: .9rem;
}
.sign:hover, .sign:focus-visible { border-color: var(--accent); }
`;

function row(field: Field, sheet: Sheet): HTMLElement {
    const name = field.name;
    const value = config()[name];

    const box = document.createElement("div");
    box.className = "field";
    box.dataset.setting = name;

    const label = document.createElement("label");
    label.textContent = field.label();
    box.append(label);

    const said = field.hint ? hint(field.hint()) : undefined;

    if (field.kind === "switch") {
        const tick = document.createElement("input");
        tick.type = "checkbox";
        tick.checked = value === true;
        tick.onchange = () => {
            set(name, tick.checked);
            for (const follower of sheet.body.querySelectorAll<HTMLElement>(`[data-follows="${name}"]`)) follower.hidden = !tick.checked;
        };
        // Inside the label, so the words switch it too.
        label.prepend(tick);
        if (said) box.append(said);
        return box;
    }

    if (said) box.append(said);

    if (field.kind === "select") {
        const select = document.createElement("select");
        for (const option of field.options()) {
            const item = document.createElement("option");
            item.value = option.value;
            item.textContent = option.label;
            select.append(item);
        }
        select.value = String(value ?? "");
        select.onchange = () => {
            set(name, select.value);
            // The interface language decides every word here, and the side notices and cards read from; the mode, what the chat bar button shows.
            if (name === "locale") {
                follow();
                sheet.redraw();
            }
            if (name === "mode") changed();
        };
        box.append(select);
        return box;
    }

    const input = field.kind === "area" ? document.createElement("textarea") : document.createElement("input");
    if (input instanceof HTMLInputElement) input.type = "text";
    input.value = String(value ?? "");
    input.spellcheck = false;
    input.onchange = () => set(name, input.value);
    box.append(input);
    return box;
}

/** The eye beside a key, crossed through while the key is shown. */
function eye(shown: boolean) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", "15");
    svg.setAttribute("height", "15");
    svg.setAttribute("aria-hidden", "true");

    const open = document.createElementNS("http://www.w3.org/2000/svg", "path");
    open.setAttribute("fill", "currentColor");
    open.setAttribute("d", "M12 5C7 5 2.7 8.1 1 12c1.7 3.9 6 7 11 7s9.3-3.1 11-7c-1.7-3.9-6-7-11-7Zm0 12a5 5 0 1 1 0-10 5 5 0 0 1 0 10Zm0-8a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z");
    svg.append(open);

    if (shown) {
        const slash = document.createElementNS("http://www.w3.org/2000/svg", "path");
        slash.setAttribute("stroke", "currentColor");
        slash.setAttribute("stroke-width", "2");
        slash.setAttribute("stroke-linecap", "round");
        slash.setAttribute("d", "M4 4 20 20");
        svg.append(slash);
    }

    return svg;
}

/** A cross with no text of its own: its name is the button's label. */
function cross() {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", "15");
    svg.setAttribute("height", "15");
    svg.setAttribute("aria-hidden", "true");

    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", "2");
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("d", "M6 6 18 18M18 6 6 18");
    svg.append(path);
    return svg;
}

/** The providers, in order: one to ask and up to four behind it (ai-translate/ui/Providers.tsx). */
function providers() {
    const list = document.createElement("div");
    list.className = "field providers";

    /**
     * A key being typed or pasted, by slot, until it is saved. A saved key is
     * not put back into the field: the field shows its last four characters.
     * Other's waits here for its address, which it is bound to.
     */
    const drafts: Record<string, string> = {};
    /** Saved keys the eye was asked to show, by keyRef, until it hides them or the page closes. */
    const revealed: Record<string, string> = {};

    const draw = () => {
        const slots = readSlots();
        list.textContent = "";

        const save = (next: Slot[]) => {
            writeSlots(next);
            draw();
            // A backup taken away takes its key with it.
            void pruneKeys(next).catch(() => undefined);
        };
        const change = (at: number, make: (slot: Slot) => Slot) => save(slots.map((slot, i) => (i === at ? make(slot) : slot)));

        /** The slot's keys as the settings now hold them, once the key store has its say. */
        const replace = (id: string, made: Slot) => save(readSlots().map(slot => (slot.id === id ? { ...slot, keys: made.keys } : slot)));

        /** Saves the typed key, which is also when the provider is asked about it. One the manager refused stays typed. */
        const commit = async (slot: Slot) => {
            const typed = drafts[slot.id] ?? "";
            if (!typed.trim() || keyNeedsAddress(slot)) return;
            // The shown key, left as it was: nothing new to save or ask about.
            if (typed.trim() === revealed[keyRef(slot)]) {
                delete drafts[slot.id];
                return;
            }

            try {
                const made = await storeKey(slot, typed);
                delete drafts[slot.id];
                delete revealed[keyRef(slot)];
                replace(slot.id, made);
            } catch (e) {
                record("error", "keys", "the userscript manager did not save the key", String(e));
            }
        };

        const remove = async (slot: Slot) => {
            delete revealed[keyRef(slot)];
            try {
                replace(slot.id, await dropKey(slot));
            } catch (e) {
                record("error", "keys", "the userscript manager did not forget the key", String(e));
            }
        };

        slots.forEach((slot, at) => {
            const first = at === 0;
            const block = document.createElement("div");
            block.className = "slot";

            const heading = document.createElement("label");
            heading.textContent = first ? t("provider.name")
                : slots.length > 2 ? t("fallback.numbered", { number: at })
                    : t("fallback.name");
            block.append(heading);

            const choose = document.createElement("select");
            const options = [
                ...(first ? [] : [{ value: NONE, label: t("fallback.none") }]),
                ...PROVIDERS.map(id => ({ value: id, label: providerLabel(id, first) }))
            ];
            for (const option of options) {
                const item = document.createElement("option");
                item.value = option.value;
                item.textContent = option.label;
                choose.append(item);
            }
            choose.value = slot.provider;
            choose.onchange = () => change(at, s => ({ ...s, provider: choose.value }));
            block.append(choose);

            if (at <= 1) block.append(hint(first ? t("provider.desc") : t("fallback.desc")));

            if (slot.provider !== NONE) {
                const keyLabel = document.createElement("label");
                keyLabel.textContent = keyHeading(slot.provider);
                block.append(keyLabel);

                const keyRow = document.createElement("div");
                keyRow.className = "keyrow";

                const shownKey = drafts[slot.id] === undefined ? revealed[keyRef(slot)] : undefined;
                const key = document.createElement("input");
                key.type = shownKey ? "text" : "password";
                key.value = drafts[slot.id] ?? shownKey ?? "";
                key.placeholder = hasKey(slot) ? t("apiKey.saved", { end: `••••${keyHint(slot)}` }) : t("apiKey.desc");
                key.spellcheck = false;
                key.autocomplete = "off";
                key.oninput = () => {
                    drafts[slot.id] = key.value;
                };
                // Committed when the field is left, which is also when the provider is asked about it.
                key.onchange = () => {
                    drafts[slot.id] = key.value;
                    void commit(slot);
                };

                const show = document.createElement("button");
                show.type = "button";
                show.className = "sign";
                const shown = (on: boolean) => {
                    key.type = on ? "text" : "password";
                    show.title = t(on ? "apiKey.hide" : "apiKey.show");
                    show.textContent = "";
                    show.append(eye(on));
                };
                shown(!!shownKey);
                // A key being typed is simply shown; a saved one is asked of the key store, and goes again when hidden.
                show.onclick = async () => {
                    const ref = keyRef(slot);
                    if (key.type === "text") {
                        if (revealed[ref] !== undefined && drafts[slot.id] === undefined) key.value = "";
                        delete revealed[ref];
                        shown(false);
                        return;
                    }
                    if (!key.value && hasKey(slot)) {
                        const full = await keyToShow(slot).catch(() => "");
                        if (!full) return;
                        revealed[ref] = full;
                        key.value = full;
                    }
                    shown(true);
                };

                keyRow.append(key, show);

                if (hasKey(slot) && !drafts[slot.id]) {
                    const forget = document.createElement("button");
                    forget.type = "button";
                    forget.className = "sign";
                    forget.title = t("apiKey.remove");
                    forget.setAttribute("aria-label", t("apiKey.remove"));
                    forget.append(cross());
                    forget.onclick = () => void remove(slot);
                    keyRow.append(forget);
                }

                block.append(keyRow);

                // Empty until the provider has said something, and red only for a key it calls wrong.
                const refused = hint();
                block.append(refused);

                // Other's key saved for another server goes nowhere else, so it is asked for again.
                const elsewhere = keySavedElsewhere(slot);
                if (elsewhere && !drafts[slot.id]) block.append(hint(t("apiKey.elsewhere", { host: elsewhere })));

                if (slot.provider === OTHER) {
                    const urlLabel = document.createElement("label");
                    urlLabel.textContent = t("baseUrl.name");
                    block.append(urlLabel);

                    const url = document.createElement("input");
                    url.type = "text";
                    url.value = baseUrlOf(slot);
                    url.spellcheck = false;
                    url.onchange = () => {
                        change(at, s => ({ ...s, baseUrls: { ...s.baseUrls, [s.provider]: url.value } }));
                        // A key typed before the address was waiting for it.
                        if (drafts[slot.id]?.trim()) void commit(readSlots()[at] ?? slot);
                    };
                    // Under the field rather than in it, where typing would hide the one line that says what Other takes.
                    block.append(url, hint(t("baseUrl.desc")));
                }

                const modelLabel = document.createElement("label");
                modelLabel.textContent = t("model.name");
                block.append(modelLabel);

                const model = document.createElement("input");
                model.type = "text";
                model.value = modelOf(slot);
                model.placeholder = t("model.pick");
                model.spellcheck = false;
                model.onchange = () => change(at, s => ({ ...s, models: { ...s.models, [s.provider]: model.value } }));

                // Typed freely, with whatever the provider offers as suggestions.
                const suggestions = document.createElement("datalist");
                suggestions.id = `ai-translate-models-${slot.id}`;
                model.setAttribute("list", suggestions.id);
                // What the list says about itself, in the core's words for each outcome (ui/ModelPicker.tsx).
                const listNote = hint(hasKey(slot) ? t("model.desc") : t("model.needKey"));
                block.append(suggestions, model, listNote);
                void offerModels(slot, suggestions, refused, listNote);
            }

            const buttons = document.createElement("div");
            buttons.className = "signs";

            if (canRemove(slots.length, at)) {
                const less = document.createElement("button");
                less.type = "button";
                less.className = "sign";
                less.textContent = "−";
                less.title = t("fallback.remove");
                less.onclick = () => save(slots.filter((_, i) => i !== at));
                buttons.append(less);
            }

            if (at === slots.length - 1 && slots.length < MOST_SLOTS) {
                const more = document.createElement("button");
                more.type = "button";
                more.className = "sign";
                more.textContent = "+";
                more.title = t("fallback.add");
                more.onclick = () => save([...slots, emptySlot(NONE)]);
                buttons.append(more);
            }

            if (buttons.childElementCount) block.append(buttons);
            list.append(block);
        });
    };

    // What the key store holds is known from the start, and kept up to date with other tabs (keys.ts).
    draw();
    return list;
}

/**
 * The provider's own list of models, and its verdict on the key, by the core's
 * one rule (keyVerdict): a key called bad only when the provider says so, and
 * a network or a country turned away said as that, not in red, and a value Z.ai
 * did not take for a key at all said further, in red like a wrong key. The line
 * under the model list follows the same verdict, as the core's model picker does.
 */
async function offerModels(slot: Slot, list: HTMLDataListElement, refused: HTMLElement, note: HTMLElement) {
    if (!hasKey(slot)) return;

    const { verdict, notAKey, models } = await checkKey(slot);
    // Other by the host of its address, "openrouter.ai did not accept this key", as the core names it.
    const provider = slotName(slot);

    if (verdict === "bad" || verdict === "blocked") {
        refused.classList.toggle("bad", verdict === "bad");
        // Each key written out whole, so test/strings.mjs sees all three.
        refused.textContent = verdict === "blocked" ? t("apiKey.blocked", { provider })
            : notAKey ? t("apiKey.notAKey", { provider })
                : t("apiKey.bad", { provider });
    }

    // As the core's picker has it: the provider's list with the models it runs but does not list, or, when
    // the list did not come, those alone (FREE_MODELS), and a line for whatever is left.
    const own = FREE_MODELS[slot.provider] ?? [];
    const found = verdict === "ok" ? [...new Set([...models, ...own])].sort() : [];

    for (const model of found.length ? found : own) {
        const item = document.createElement("option");
        item.value = model;
        list.append(item);
    }

    note.textContent = found.length ? t("model.desc")
        : own.length ? t("model.builtin")
            : verdict === "bad" ? t("model.failedKey")
                : verdict === "blocked" ? t("model.blocked")
                    : t("model.failed");
}

/** "{example}" in a sentence becomes the example itself, set as code. */
function withExample(key: string, example: string) {
    const line = document.createElement("li");
    const [before, after = ""] = t(key).split("{example}");
    const code = document.createElement("code");
    code.className = "example";
    // "auto", so an Arabic example still starts at its own right-hand edge.
    code.dir = "auto";
    code.textContent = example;
    line.append(before, code, after);
    return line;
}

/** How to keep part of a message untranslated: there to be read, as a short list (ai-translate/ui/KeepHelp.tsx). */
function keepHelp() {
    const box = document.createElement("div");
    box.className = "field keep-help";

    const label = document.createElement("label");
    label.textContent = t("keep.name");

    const list = document.createElement("ul");
    list.className = "keep";
    const code = document.createElement("li");
    code.textContent = t("keep.code");
    list.append(withExample("keep.pair", "\\carpe diem\\"), withExample("keep.line", "\\" + t("keep.lineExample")), code);

    box.append(label, list);
    return box;
}

function render(item: Item, sheet: Sheet): HTMLElement {
    switch (item.kind) {
        case "title": return sectionTitle(item.key);
        case "providers": return providers();
        case "keep": return keepHelp();
        case "corrections": {
            const box = correctionsRow();
            box.dataset.follows = item.follows;
            box.hidden = config()[item.follows] !== true;
            return box;
        }
        case "update": return updateRow();
        case "logs": return logsRow();
        default: return row(item, sheet);
    }
}

export function openSettings() {
    addStyle(CSS);

    openSheet({
        name: "settings",
        title: () => t("panel.title"),
        links: headerLinks,
        onShut: changed,
        draw(body, sheet) {
            for (const item of ITEMS) body.append(render(item, sheet));
        }
    });
}
