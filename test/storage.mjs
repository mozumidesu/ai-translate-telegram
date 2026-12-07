/*
 * AI Translate for Telegram — where the userscript manager keeps the settings.
 *
 * Under "ai-translate-settings", the name the project goes by. Builds before
 * the rename kept them under "aiTranslateSettings": the first read copies
 * them over, keys and switched-on chats included, and leaves the old key as
 * it was, so an older build put back still finds what it had.
 *
 * The API keys are kept apart, under "ai-translate-keys" (src/keys.ts): those
 * the settings still hold are moved there at start and wiped from the
 * settings, and only once every one of them is there.
 *
 * Run it:  node test/storage.mjs
 *
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { built, check, done } from "./lib.mjs";

/** A manager holding `saved`, which notes every name it is asked to write. */
function manager(saved) {
    const store = structuredClone(saved);
    const written = [];
    globalThis.GM_getValue = (name, fallback) => (name in store ? structuredClone(store[name]) : fallback);
    globalThis.GM_setValue = (name, value) => {
        written.push(name);
        store[name] = structuredClone(value);
    };
    return { store, written };
}

/** The module afresh, as a page load has it: nothing read yet. */
const load = () => built(`export { settings, save, fresh, KEY, OLD_KEY } from "./src/storage";\n`);

const BEFORE = { groqApiKey: "gsk_old key​", enabledChannels: "-1001234567890", sentLanguage: "Japanese", useContext: true };

// --- a copy updated from a build that used the old key

let m = manager({ aiTranslateSettings: BEFORE });
let storage = await load();
check("the names: the new key, and the old one it is carried over from", [storage.KEY, storage.OLD_KEY], ["ai-translate-settings", "aiTranslateSettings"]);

const read = storage.settings();
check("settings kept under the old key are found the first time",
    [read.groqApiKey, read.enabledChannels, read.sentLanguage, read.useContext], ["gsk_oldkey", "-1001234567890", "Japanese", true]);
check("and a setting the old copy never had comes with its default", read.onError, "hold");
check("they are copied under the new key, once", m.written, ["ai-translate-settings"]);
check("as they were saved", m.store["ai-translate-settings"], BEFORE);
check("and the old key is left as it was, for an older build put back", m.store.aiTranslateSettings, BEFORE);

storage.fresh();
check("read again, they come from the new key, with nothing copied a second time", m.written, ["ai-translate-settings"]);

storage.save("enabledChannels", "-1001234567890,777000");
check("a change is saved under the new key", m.store["ai-translate-settings"].enabledChannels, "-1001234567890,777000");
check("and never under the old one", m.store.aiTranslateSettings.enabledChannels, "-1001234567890");

// --- once both are there, the new key is what counts

m = manager({ aiTranslateSettings: BEFORE, "ai-translate-settings": { ...BEFORE, sentLanguage: "German" } });
storage = await load();
check("with both keys there, the new one is read", storage.settings().sentLanguage, "German");
check("and nothing is copied over it", m.written, []);

// --- a fresh install

m = manager({});
storage = await load();
const none = storage.settings();
check("with nothing saved anywhere, the defaults, context off", [none.sentLanguage, none.useContext, none.groqApiKey], ["English", false, ""]);
check("and nothing is written until something is changed", m.written, []);
storage.save("groqApiKey", "gsk_new");
check("then under the new key", Object.keys(m.store), ["ai-translate-settings"]);

// --- the keys, apart from the settings

/** The settings, the keys and what the core knows of them, afresh, with the settings as the core's host. */
async function keysLoad() {
    const mod = await built(
        `export { useHost } from "./ai-translate/core/host";\n`
        + `export { entries } from "./ai-translate/core/log";\n`
        + `export { readSlots } from "./ai-translate/core/slots";\n`
        + `export { knownKeys, vaultIn } from "./ai-translate/core/vault";\n`
        + `export { settings, save } from "./src/storage";\n`
        + `export { setUpKeys, managerVault, KEYS } from "./src/keys";\n`
    );
    mod.useHost({ config: mod.settings, set: mod.save, recent: () => [], meId: () => undefined, notice: () => undefined });
    return mod;
}

const GROQ = "gsk_" + "A1b2C3d4E5f6G7h8J9k0L1m2N3p4Q5r6S7t8U9v0W1x2Y3z4";
const GEMINI = "AIza" + "Sy0123456789abcdefghijklmnopqrstuvwx";
const SAVED = { provider: "groq", groqApiKey: GROQ, fallbackProvider: "gemini", geminiApiKey: GEMINI, enabledChannels: "-1001234567890" };

m = manager({ aiTranslateSettings: SAVED, "ai-translate-settings": SAVED });
let keys = await keysLoad();
await keys.setUpKeys();
check("the keys' own name", keys.KEYS, "ai-translate-keys");
// The backup's key is also kept with the first slot, which finds it again when that provider is chosen there.
check("keys the settings held are moved apart at start, each under its slot and provider", m.store["ai-translate-keys"], {
    "groq:groq": { provider: "groq", baseUrl: "", key: GROQ },
    "gemini:gemini": { provider: "gemini", baseUrl: "", key: GEMINI },
    "groq:gemini": { provider: "gemini", baseUrl: "", key: GEMINI }
});
check("and wiped from the settings, the provider list included",
    [m.store["ai-translate-settings"].groqApiKey, m.store["ai-translate-settings"].geminiApiKey,
        JSON.parse(m.store["ai-translate-settings"].providerSlots).map(slot => slot.keys)], ["", "", [{}, {}]]);
check("while the rest of the settings stay as they were",
    [m.store["ai-translate-settings"].enabledChannels, keys.readSlots().map(slot => slot.provider)], ["-1001234567890", ["groq", "gemini"]]);
check("the old name's copy is left as it was, keys and all", m.store.aiTranslateSettings, SAVED);
check("the core knows of a key only its provider and its last four characters",
    keys.knownKeys()["groq:groq"], { provider: "groq", baseUrl: "", hint: GROQ.slice(-4) });
check("the key itself comes back only for the request it goes into", (await keys.managerVault.reveal("groq:groq"))?.key, GROQ);
check("the log says where they are and how many moved",
    keys.entries().filter(e => e.what === "keys").map(e => e.text), ["kept by the userscript manager, apart from the settings; 3 moved out of the settings"]);

await keys.setUpKeys();
check("started again, nothing is moved twice", keys.entries().filter(e => e.what === "keys").at(-1)?.text, "kept by the userscript manager, apart from the settings");

check("Other's key is not kept without the address it is bound to",
    Object.keys((await keys.managerVault.save("x1:openai", "openai", "sk-" + "a".repeat(40), "")).keys).includes("x1:openai"), false);
check("and with one, it is kept bound to it",
    (await keys.managerVault.save("x1:openai", "openai", "sk-" + "a".repeat(40), " https://openrouter.ai/api/v1")).keys["x1:openai"]?.baseUrl,
    "https://openrouter.ai/api/v1");
await keys.managerVault.forget(["x1:openai"]);
check("and forgotten, it is gone from the manager's storage", Object.keys(m.store["ai-translate-keys"]), ["groq:groq", "gemini:gemini", "groq:gemini"]);

// A manager that refuses the write: the keys stay where they were, and are read from there.
m = manager({ "ai-translate-settings": SAVED });
const refuse = globalThis.GM_setValue;
globalThis.GM_setValue = (name, value) => {
    if (name === "ai-translate-keys") throw new Error("quota");
    refuse(name, value);
};
keys = await keysLoad();
await keys.setUpKeys();
check("a manager that refuses to keep them apart leaves the keys in the settings",
    [m.store["ai-translate-settings"].groqApiKey, keys.vaultIn(), "ai-translate-keys" in m.store], [GROQ, undefined, false]);
check("and says so in the log", keys.entries().filter(e => e.what === "keys").map(e => e.level), ["error"]);

done();
