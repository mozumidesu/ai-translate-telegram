/*
 * AI Translate for Telegram — settings, kept by the userscript manager.
 *
 * Models and every other setting stay on this device, in the manager's own
 * storage, which survives a reload and an update of the script, and is not
 * the page's: Telegram's code cannot read it. Both clients share it. The API
 * keys are kept there too, under a name of their own (keys.ts): the keys the
 * settings below still name are only read to move them there.
 *
 * The defaults are the Vencord settings page's (ai-translate/settings.ts),
 * written out, with one difference: conversation context is off until it is
 * switched on, because it sends other people's messages to the provider.
 * test/defaults.mjs compares the two and names any other drift.
 *
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { Config } from "../ai-translate/core/host";
import { cleanAddress, cleanKey } from "../ai-translate/core/providers";
import { freshKeys } from "./keys";

declare const GM_getValue: (<T>(name: string, fallback: T) => T) | undefined;
declare const GM_setValue: ((name: string, value: unknown) => void) | undefined;
declare const GM_addValueChangeListener:
    ((name: string, listener: (name: string, before: unknown, after: unknown, remote: boolean) => void) => unknown) | undefined;

/** Where the settings are kept: under the name the project goes by, ai-translate. */
export const KEY = "ai-translate-settings";
/** Where earlier builds kept them, before the name was ai-translate everywhere. */
export const OLD_KEY = "aiTranslateSettings";

export const DEFAULTS: Config = {
    locale: "auto",
    providerSlots: "",
    provider: "groq",
    geminiApiKey: "",
    groqApiKey: "",
    anthropicApiKey: "",
    glmApiKey: "",
    openaiApiKey: "",
    geminiModel: "gemini-3.8-flash",
    groqModel: "openai/gpt-oss-120b",
    anthropicModel: "",
    glmModel: "glm-4.5-flash",
    openaiModel: "",
    baseUrl: "",
    fallbackProvider: "none",
    sentLanguage: "English",
    receivedLanguage: "English",
    mode: "perChannel",
    enabledChannels: "",
    onError: "hold",
    gender: "unset",
    explain: false,
    aiLearn: false,
    learnHistory: "",
    // Other people's messages would go to the provider with every request.
    useContext: false,
    formality: "match",
    showOriginal: false,
    glossary: "",
    extraInstructions: ""
};

/** Read once, then kept: the core asks for settings many times a translation. */
let held: Config | undefined;

/**
 * The settings as saved. The first time this build reads them they are
 * copied over from the old key, keys and all, and the old key is left as it
 * was, so an older build put back still finds what it had.
 */
function stored(): Partial<Config> {
    if (typeof GM_getValue !== "function") return {};
    const saved = GM_getValue<Partial<Config> | null>(KEY, null);
    if (saved) return saved;

    const before = GM_getValue<Partial<Config> | null>(OLD_KEY, null);
    if (!before) return {};
    try {
        GM_setValue?.(KEY, before);
    } catch {
        // Read from the old key again next time.
    }
    return before;
}

function read(): Config {
    let saved: Partial<Config> = {};
    try {
        saved = stored();
    } catch {
        // A manager without storage, or storage refused: defaults it is.
    }

    // A setting added in a later version appears with its default, not as undefined.
    return clean({ ...DEFAULTS, ...saved });
}

/**
 * The keys from before the provider list, and its address, without what a
 * paste brought along. The list itself is cleaned by the core when it is read
 * and when it is written (ai-translate/core/slots.ts).
 */
function clean(all: Config): Config {
    const out = all as Record<string, unknown>;
    for (const name of Object.keys(out))
        if (name.endsWith("ApiKey") && typeof out[name] === "string") out[name] = cleanKey(out[name]);
    if (typeof out.baseUrl === "string") out.baseUrl = cleanAddress(out.baseUrl);
    return all;
}

export const settings = () => (held ??= read());

/**
 * Settings as they are now, written by any tab. Web A sends every tab's
 * messages from one of them, so that tab asks again before each message
 * rather than trusting what it read when it loaded.
 */
export function fresh() {
    held = read();
    // A key saved in another tab is one of these too.
    void freshKeys();
    return held;
}

export function save(name: string, value: unknown) {
    const all = settings() as Record<string, unknown>;
    all[name] = value;

    try {
        GM_setValue?.(KEY, all);
    } catch {
        // The change still holds for this tab.
    }
}

try {
    // Another tab's change, as soon as it is made, where the manager can say so.
    GM_addValueChangeListener?.(KEY, (_name, _before, _after, remote) => {
        if (remote) held = undefined;
    });
} catch {
    // fresh() covers it.
}
