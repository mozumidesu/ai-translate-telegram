/*
 * AI Translate for Telegram — where the API keys are kept.
 *
 * In the userscript manager's storage, like the settings, but under a name of
 * their own, ai-translate-keys, and never in the settings themselves: the
 * core's vault (ai-translate/core/vault.ts) is this storage. The core then
 * knows of a key only its provider, Other's address and its last four
 * characters, the settings page shows no more than that, and a key is put
 * into a request only on its way to its own provider, Other's only to the
 * server it was saved with. Nothing encrypts them: a userscript has no
 * keychain to ask, and Telegram's page cannot read the manager's storage.
 *
 * Keys the settings still hold are moved here at start and wiped from there,
 * the old key aiTranslateSettings aside, which is left as it was.
 *
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { record } from "../ai-translate/core/log";
import { moveKeysToVault } from "../ai-translate/core/slots";
import {
    hintOf, type KeyState, keysSettled, refreshKeys, savable, settlingKeys, type StoredKey, useVault, type Vault
} from "../ai-translate/core/vault";

declare const GM_getValue: (<T>(name: string, fallback: T) => T) | undefined;
declare const GM_setValue: ((name: string, value: unknown) => void) | undefined;
declare const GM_addValueChangeListener:
    ((name: string, listener: (name: string, before: unknown, after: unknown, remote: boolean) => void) => unknown) | undefined;

/** Where the keys are kept, beside ai-translate-settings. */
export const KEYS = "ai-translate-keys";

const own = (all: object, ref: string) => Object.prototype.hasOwnProperty.call(all, ref);

function stored(): Record<string, StoredKey> {
    const all = GM_getValue?.<unknown>(KEYS, null);
    return all && typeof all === "object" && !Array.isArray(all) ? { ...all as Record<string, StoredKey> } : {};
}

function stateOf(all: Record<string, StoredKey>): KeyState {
    const keys: KeyState["keys"] = {};
    for (const [ref, { provider, baseUrl, key }] of Object.entries(all))
        keys[ref] = { provider, baseUrl, hint: hintOf(String(key ?? "")) };

    return { keys, protection: "browser" };
}

/** The manager's storage as the core's vault. A write it refuses throws, so nothing is wiped from the settings. */
export const managerVault: Vault = {
    list: async () => stateOf(stored()),

    async save(ref, provider, key, baseUrl) {
        const all = stored();
        const saved = savable(ref, provider, key, baseUrl);
        if (saved) {
            all[ref] = saved;
            GM_setValue!(KEYS, all);
        }
        return stateOf(all);
    },

    async forget(refs) {
        const all = stored();
        const gone = refs.filter(ref => own(all, ref));
        for (const ref of gone) delete all[ref];
        if (gone.length) GM_setValue!(KEYS, all);
        return stateOf(all);
    },

    async reveal(ref) {
        const all = stored();
        return own(all, ref) ? all[ref] : undefined;
    }
};

/**
 * Picks the vault and moves into it whatever keys the settings still hold. If
 * anything goes wrong on the way, the keys stay in the settings and are read
 * from there, as before: a key that could not be moved must not be lost.
 */
export const setUpKeys = () => settlingKeys(choose());

async function choose() {
    if (typeof GM_getValue !== "function" || typeof GM_setValue !== "function") {
        record("info", "keys", "kept in the settings: this userscript manager offers no storage to keep them apart in");
        return;
    }

    try {
        useVault(managerVault);
        await refreshKeys();
        const moved = await moveKeysToVault();
        record("info", "keys", `kept by the userscript manager, apart from the settings${moved ? `; ${moved} moved out of the settings` : ""}`);
    } catch (e) {
        useVault(undefined);
        record("error", "keys", "could not keep the keys apart from the settings, so they stay there", String(e));
    }

    try {
        // A key saved or removed in another tab, as soon as it is, where the manager can say so.
        GM_addValueChangeListener?.(KEYS, (_name, _before, _after, remote) => {
            if (remote) freshKeys();
        });
    } catch {
        // freshKeys() before each message covers it.
    }
}

/**
 * What another tab saved or removed, read again. A translation asked for
 * meanwhile waits for it, and for the setting up before it.
 */
export const freshKeys = () => settlingKeys(keysSettled().then(refreshKeys));
