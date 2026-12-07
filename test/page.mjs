/*
 * AI Translate for Telegram — the built userscript in a real browser.
 *
 * dist/ai-translate.user.js, built afresh from the sources, is put into pages
 * shaped like Web A and Web K (fixtures/weba.html, fixtures/webk.html) at
 * document-start, the way a userscript manager runs it, with the manager's
 * storage and request faked. Then what a person does: the button in the chat
 * bar, a chat switched on, a message sent, a message read from its menu, a
 * translation that fails and gives the text back.
 *
 *   node test/page.mjs        needs Playwright and its Chromium
 *
 * Without Playwright it says so and passes, unless REQUIRE_BROWSER is set,
 * which is how the checks workflow runs it.
 *
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { execFileSync } from "child_process";
import { mkdtemp, readFile } from "fs/promises";
import { createRequire } from "module";
import { tmpdir } from "os";
import { join } from "path";
import { buildCounter, check, coreCommit, coreVersion, done, headerVersion, ROOT } from "./lib.mjs";

let chromium;
try {
    ({ chromium } = createRequire(import.meta.url)("playwright"));
} catch {
    console.log("SKIP: no Playwright here. npm i playwright && npx playwright install chromium");
    process.exit(process.env.REQUIRE_BROWSER ? 1 : 0);
}

const out = await mkdtemp(join(tmpdir(), "ai-translate-telegram-dist-"));
execFileSync(process.execPath, [join(ROOT, "build.mjs"), `--out=${out}`], { stdio: "pipe" });
const script = await readFile(join(out, "ai-translate.user.js"), "utf8");

/** The settings a page starts from: Groq with a key, the Book club chat switched on. */
const SETTINGS = {
    provider: "groq", groqApiKey: "test-key", groqModel: "openai/gpt-oss-120b",
    sentLanguage: "English", receivedLanguage: "English", mode: "perChannel", enabledChannels: "-1001234567890", onError: "hold"
};

/**
 * The userscript manager, as far as the script uses it, and shadow roots a
 * test can look into. Every notice ever drawn is noted in __gm.toasts, so one
 * that came and went between two looks is still seen.
 */
const manager = saved => `
window.__gm = {
    store: { "ai-translate-settings": ${JSON.stringify(saved)} },
    asked: [],
    // The system message of each chat request: where the core puts the context and who wrote the message.
    systems: [],
    requests: [],
    routes: {},
    opened: [],
    listeners: [],
    toasts: [],
    reply: () => "[ru] translated",
    change(name, value) {
        this.store["ai-translate-settings"][name] = value;
        for (const listener of this.listeners) listener("ai-translate-settings", null, null, true);
    }
};
var unsafeWindow = window;
function GM_getValue(name, fallback) { return name in __gm.store ? JSON.parse(JSON.stringify(__gm.store[name])) : fallback; }
function GM_setValue(name, value) { __gm.store[name] = JSON.parse(JSON.stringify(value)); }
function GM_addValueChangeListener(name, listener) { __gm.listeners.push(listener); }
function GM_registerMenuCommand(name, run) { __gm.menu = { name, run }; }
// A provider in OpenAI's shape for the chat, and __gm.routes, by address, for anything else.
function GM_xmlhttpRequest(options) {
    __gm.requests.push({ url: options.url, method: options.method ?? "GET", data: options.data, headers: options.headers ?? {} });
    const route = Object.keys(__gm.routes).find(prefix => options.url.startsWith(prefix));
    let status = 404, text = "";
    if (route) [status, text] = __gm.routes[route](options);
    else if (options.data && options.url.endsWith("/chat/completions")) {
        const body = JSON.parse(options.data);
        __gm.asked.push(body.messages.at(-1).content);
        __gm.systems.push(body.messages.find(m => m.role === "system")?.content ?? "");
        const answer = __gm.reply(body.messages.at(-1).content);
        [status, text] = typeof answer === "number" ? [answer, "{}"]
            : [200, JSON.stringify({ choices: [{ message: { content: answer }, finish_reason: "stop" }] })];
    }
    setTimeout(() => status === -1 ? options.onerror() : options.onload({ status, responseText: text, responseHeaders: "" }), 5);
    return { abort() {} };
}
window.open = url => {
    __gm.opened.push(url);
    return {};
};
// Closed roots stay closed, so the page and its events see what they would see in a real browser; the test keeps a handle.
const roots = new WeakMap();
const attach = Element.prototype.attachShadow;
Element.prototype.attachShadow = function (init) {
    const root = attach.call(this, init);
    roots.set(this, root);
    new MutationObserver(records => {
        for (const record of records)
            for (const node of record.addedNodes)
                if (node.classList?.contains("toast")) __gm.toasts.push(node.textContent);
    }).observe(root, { childList: true, subtree: true });
    return root;
};
window.__shadow = element => (element ? roots.get(element) : undefined);
window.__ours = () => __shadow(document.getElementById("ai-translate-telegram"));
`;

const FILES = {
    "/k/": ["fixtures/webk.html", "text/html"],
    "/k/webk-fixture.mjs": ["fixtures/webk.mjs", "text/javascript"],
    "/a/": ["fixtures/weba.html", "text/html"]
};

const browser = await chromium.launch();
const context = await browser.newContext();
await context.route("https://web.telegram.org/**", async route => {
    const file = FILES[new URL(route.request().url()).pathname];
    if (!file) return route.fulfill({ status: 404, body: "" });
    await route.fulfill({ status: 200, contentType: file[1], body: await readFile(join(ROOT, "test", file[0])) });
});
await context.addInitScript({ content: `${manager(SETTINGS)}\n${script}` });

/** Until no window of ours is still coming or going: one on its way out stays on the screen a moment, as the client's do. */
const settled = page => page.waitForFunction(() => [...(__ours()?.querySelectorAll(".sheet, .panel") ?? [])]
    .every(e => !e.matches(".sheet:not(.open)") && !e.getAnimations().length), null, { timeout: 5000 });

/** What our shadow root holds, read through the handle the test kept on it. */
const ours = async (page, selector) => {
    await settled(page);
    return page.evaluate(selector => {
        const root = __ours();
        return [...(root?.querySelectorAll(selector) ?? [])].map(e => e.textContent);
    }, selector);
};

/** A click on something of ours, which the page itself cannot reach through the closed root. */
const clickOurs = async (page, selector) => {
    await settled(page);
    await page.evaluate(selector => {
        __ours().querySelector(selector).click();
    }, selector);
};

/** Typing into a field of ours. */
const fillOurs = async (page, selector, value) => (await settled(page), page.evaluate(([selector, value]) => {
    const field = __ours().querySelector(selector);
    field.focus();
    field.value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
}, [selector, value]));

/** The settings page as a list: each section title, setting and piece of upkeep, in the order they are drawn. */
const settingsOrder = async page => (await settled(page), page.evaluate(() => {
    const sheet = __ours().querySelector('.sheet[data-name="settings"]');
    return [...(sheet?.querySelectorAll(".section, [data-setting], .providers, .keep-help, .foot") ?? [])].map(e =>
        (e.classList.contains("section") ? `# ${e.textContent}`
            : e.dataset.setting ?? (e.classList.contains("providers") ? "providers" : e.classList.contains("keep-help") ? "keep" : e.classList[1]))
        + (e.hidden ? " (hidden)" : ""));
}));

/**
 * What moves the moment the window of that name next takes the class `state`, open or closing: in every window of
 * ours then drawn, each transition the browser runs, on the dim layer or the window, from where to where, for how
 * long and on what curve. Read the instant the class lands, so a slow machine reads the same.
 */
const watchMotion = (page, name, state) => page.evaluate(([name, state]) => {
    window.__motion = undefined;
    const root = __ours();
    const runs = element => element.getAnimations().map(run => {
        const [from, to] = run.effect.getKeyframes();
        const { duration, easing } = run.effect.getTiming();
        const what = run.transitionProperty;
        return `${what} ${from[what]} → ${to[what]}, ${duration}ms ${easing}`;
    });
    const observer = new MutationObserver(() => {
        if (!root.querySelector(`.sheet[data-name="${name}"].${state}`)) return;
        observer.disconnect();
        window.__motion = Object.fromEntries([...root.querySelectorAll(".sheet")].map(sheet => [
            sheet.dataset.name + (sheet.classList.contains("closing") ? ", shutting" : ""),
            { layer: runs(sheet), window: runs(sheet.querySelector(".panel")) }
        ]));
    });
    observer.observe(root, { subtree: true, attributes: true, attributeFilter: ["class"] });
}, [name, state]);
const motion = page => page.waitForFunction(() => window.__motion, null, { timeout: 5000 }).then(seen => seen.jsonValue());

// What each client's own windows do, from its sources (src/weba.ts, src/webk.ts), as the browser runs it: Web K's
// popup rises 3rem and goes where it stands, on its popup curve; Web A's modal comes down 1rem and goes on down 1rem.
const K_IN = {layer: ["opacity 0 → 1, 150ms cubic-bezier(0.4, 0, 0.2, 1)"], window: ["transform translate3d(0px, 48px, 0px) → translate3d(0px, 0px, 0px), 150ms cubic-bezier(0.4, 0, 0.2, 1)"]};
const K_OUT = {layer: ["opacity 1 → 0, 150ms cubic-bezier(0.4, 0, 0.2, 1)"], window: []};
const K_FADE = {layer: ["opacity 0 → 1, 150ms cubic-bezier(0.4, 0, 0.2, 1)"], window: []};
const A_IN = {layer: ["opacity 0 → 1, 150ms ease"], window: ["transform translate3d(0px, -16px, 0px) → none, 200ms ease"]};
const A_OUT = {layer: ["opacity 1 → 0, 150ms ease"], window: ["transform none → translate3d(0px, 16px, 0px), 200ms ease"]};
const A_FADE = {layer: ["opacity 0 → 1, 150ms ease"], window: []};
const STILL = {layer: [], window: []};

/** How long the window of that name stays drawn once it starts to shut, in milliseconds. */
const watchLeaving = (page, name) => page.evaluate(name => {
    window.__left = undefined;
    const root = __ours();
    let since;
    const observer = new MutationObserver(() => {
        const sheet = root.querySelector(`.sheet[data-name="${name}"]`);
        if (sheet?.classList.contains("closing")) since ??= performance.now();
        else if (!sheet && since !== undefined) {
            observer.disconnect();
            window.__left = performance.now() - since;
        }
    });
    observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
}, name);
/** About what the client keeps its own for, and not stuck there: the browser's clock is coarse by a few milliseconds. */
const leftAfter = (page, least) => page.waitForFunction(() => window.__left, null, { timeout: 5000 })
    .then(seen => seen.jsonValue()).then(ms => ms > least - 5 && ms < least + 1000);

/** How wide the window of that name is drawn, in CSS pixels. */
const widthOf = async (page, name) => (await settled(page),
    page.evaluate(name => __ours().querySelector(`.sheet[data-name="${name}"] .panel`)?.getBoundingClientRect().width, name));

const waitOurs = (page, selector, text) => page.waitForFunction(([selector, text]) => {
    const root = __ours();
    return [...(root?.querySelectorAll(selector) ?? [])].some(e => (text ? e.textContent === text : true));
}, [selector, text], { timeout: 5000 }).then(() => true, () => false);

/** How many times the client has shut its open chat on Escape, as both do (fixtures/webk.html, fixtures/weba.html). */
const chatShut = page => page.evaluate(() => (window.__k ?? window.__a).chatShut);

// --- Web K

const k = await context.newPage();
await k.goto("https://web.telegram.org/k/");
await k.waitForFunction(() => window.__k);

check("Web K: the button is in the chat bar, before the emoji button",
    await k.waitForSelector(".chat-input .ai-translate-button", { timeout: 5000 }).then(() =>
        k.evaluate(() => document.querySelector(".toggle-emoticons").previousElementSibling.className)), "ai-translate-button");

await k.evaluate(() => {
    __gm.reply = () => "[ru] look at **this**";
    return __k.type("смотри это", [{ _: "messageEntityBold", offset: 7, length: 3 }]);
});
await k.waitForFunction(() => __k.calls.some(c => c.payload.method === "sendText"));
check("Web K: a message typed in a chat that is on goes translated, its bold kept",
    await k.evaluate(() => {
        const { args } = __k.calls.find(c => c.payload.method === "sendText").payload;
        return [args[0].text, args[0].entities];
    }), ["look at this", [{ _: "messageEntityBold", offset: 8, length: 4 }]]);
check("Web K: the key the settings held was moved apart at start, under its slot and provider, and wiped from the settings",
    await k.evaluate(() => [__gm.store["ai-translate-keys"]?.["groq:groq"]?.key, __gm.store["ai-translate-settings"].groqApiKey]), ["test-key", ""]);
check("Web K: and the message went to the provider with it",
    await k.evaluate(() => __gm.requests.find(r => r.url.endsWith("/chat/completions"))?.headers.Authorization), "Bearer test-key");

await k.evaluate(() => {
    __gm.reply = () => "[ru] look at this";
});
await k.click(".bubble[data-mid='4404']", { button: "right" });
await k.waitForSelector("#bubble-contextmenu .ai-translate-item", { timeout: 5000 });
check("Web K: the message menu has AI Translate, and no AI Explain while it is off",
    await k.evaluate(() => [...document.querySelectorAll("#bubble-contextmenu .btn-menu-item-text")].map(e => e.textContent)),
    ["Reply", "AI Translate"]);
await k.click("#bubble-contextmenu .ai-translate-item");
check("Web K: and choosing it shuts the menu", await k.evaluate(() => !document.getElementById("bubble-contextmenu")), true);
check("Web K: the translation is shown beside the message", await waitOurs(k, ".card .text", "look at this"), true);
check("Web K: with the language it came from", (await ours(k, ".card .note"))[0], "Translated from Russian");
check("Web K: the text came from Web K's own copy of the message", await k.evaluate(() => __gm.asked.at(-1)), "смотри это");
const onCard = await k.evaluate(() => {
    const at = __ours().querySelector(".card .text").getBoundingClientRect();
    return [at.x + 10, at.y + at.height / 2];
});
await k.mouse.click(...onCard);
check("Web K: a press on the card's own text leaves it open, so the translation can be selected", await ours(k, ".card .text"), ["look at this"]);
check("Web K: with context off, the system message still says who wrote the message",
    await k.evaluate(() => {
        const system = __gm.systems.at(-1);
        return [system.includes("The message below was written by Hoshi."), system.includes("Recent messages in this conversation")];
    }), [true, false]);
await k.mouse.click(600, 700);
check("Web K: a press outside it shuts it", await ours(k, ".card"), []);

// With context on, the author line comes with the recent messages, not instead of them.
await k.evaluate(() => __gm.change("useContext", true));
await k.click(".bubble[data-mid='4404']", { button: "right" });
await k.waitForSelector("#bubble-contextmenu .ai-translate-item", { timeout: 5000 });
await k.click("#bubble-contextmenu .ai-translate-item");
await waitOurs(k, ".card .text", "look at this");
check("Web K: with context on, the system message has the recent messages and who wrote the message",
    await k.evaluate(() => {
        const system = __gm.systems.at(-1);
        return [system.includes("Recent messages in this conversation"), system.includes("The message below was written by Hoshi.")];
    }), [true, true]);
await k.evaluate(() => __gm.change("useContext", false));
await k.mouse.click(600, 700);
await ours(k, ".card");

await k.keyboard.press("Escape");
await k.click(".bubble[data-mid='4999']", { button: "right" });
await k.waitForSelector("#bubble-contextmenu .ai-translate-item", { timeout: 5000 });
await k.click("#bubble-contextmenu .ai-translate-item");
await waitOurs(k, ".card .text", "look at this");
check("Web K: a message Web K's copy lacks is read off the screen", await k.evaluate(() => __gm.asked.at(-1)), "только на экране");

await k.evaluate(() => __gm.change("explain", true));
const shutBeforeCard = await chatShut(k);
await k.keyboard.press("Escape");
check("Web K: Escape shuts the card, and only the card: the chat behind it stays open",
    [await ours(k, ".card"), await chatShut(k) - shutBeforeCard], [[], 0]);
await k.click(".bubble[data-mid='4404']", { button: "right" });
await k.waitForSelector("#bubble-contextmenu .ai-translate-item", { timeout: 5000 });
check("Web K: AI Explain is there once it is switched on",
    await k.evaluate(() => [...document.querySelectorAll("#bubble-contextmenu .ai-translate-item .btn-menu-item-text")].map(e => e.textContent)),
    ["AI Translate", "AI Explain"]);
await k.click("#bubble-contextmenu .ai-translate-item");
await waitOurs(k, ".card .text", "look at this");
await k.evaluate(() => {
    __k.appImManager.chat.peerId = -55;
});
check("Web K: a card goes when another chat is opened, though nothing was pressed",
    await k.waitForFunction(() => !__ours().querySelector(".card"), null, { timeout: 3000 }).then(() => true, () => false), true);
await k.evaluate(() => {
    __k.appImManager.chat.peerId = -1234567890;
});

await k.evaluate(() => {
    __gm.reply = () => 401;
    __k.calls.length = 0;
    return __k.type("не переводится");
});
await k.waitForFunction(() => __k.restored.length > 0, null, { timeout: 5000 }).catch(() => { });
check("Web K: a message that could not be translated is not sent", await k.evaluate(() => __k.calls.filter(c => c.payload.method === "sendText").length), 0);
check("Web K: and is back in the chat box", await k.evaluate(() => __k.restored.map(r => r.text)), ["не переводится"]);
check("Web K: and the reason is shown", await waitOurs(k, ".toast.bad"), true);

// The next message typed while the first was translated: the box cannot take the first back yet, and it waits.
await k.evaluate(async () => {
    __gm.reply = () => 401;
    __k.calls.length = 0;
    __k.restored.length = 0;
    await __k.type("первое, не переведётся");
    __k.appImManager.chat.input.messageInputField.input.value = "второе";
});
await k.waitForTimeout(1500);
check("Web K: a message held back while the next one is typed is not put over it", await k.evaluate(() => __k.restored.length), 0);
await k.evaluate(() => {
    __k.appImManager.chat.input.messageInputField.input.value = "";
});
await k.waitForFunction(() => __k.restored.length > 0, null, { timeout: 5000 }).catch(() => { });
check("Web K: and goes back into the box once it is empty", await k.evaluate(() => __k.restored.map(r => r.text)), ["первое, не переведётся"]);

await settled(k);
await watchMotion(k, "chat", "open");
await k.click(".ai-translate-button");
check("Web K: the panel comes as Web K's popups do: the layer fades in and the window rises 3rem, .15s on the popup curve",
    await motion(k), { chat: K_IN });
check("Web K: the panel is as wide as Discord's default modal, 480px", await widthOf(k, "chat"), 480);
check("Web K: a left click on the button opens the panel: the two languages, then the open chat",
    await waitOurs(k, ".panel .chat label", "Auto-translate my messages in Book club")
        ? await ours(k, '.sheet[data-name="chat"] .field > label') : [],
    ["Translate my messages into", "Translate incoming messages into", "Auto-translate my messages in Book club"]);
check("Web K: and a way to all the settings, and nothing else", await ours(k, '.sheet[data-name="chat"] .button'), ["All plugin settings"]);

await watchMotion(k, "settings", "open");
await clickOurs(k, '.sheet[data-name="chat"] .button');
check("Web K: the panel fades where it stands as the settings page comes, as one popup gives way to another",
    await motion(k), { "chat, shutting": K_OUT, settings: K_IN });
check("Web K: which steps aside for the settings page", await ours(k, ".sheet .head h1"), ["AI Translate"]);
check("Web K: the settings page is as wide as Vencord's plugin modal, 680px", await widthOf(k, "settings"), 680);
check("Web K: in the plugin's order, under its section titles", await settingsOrder(k), [
    "providers",
    "# Behaviour", "mode", "onError", "explain", "aiLearn", "learn (hidden)",
    "# Translation", "gender", "formality", "useContext", "glossary", "extraInstructions", "keep",
    "# Appearance", "locale", "showOriginal",
    "update", "logs"
]);
check("Web K: the language setting names Telegram, not Discord",
    (await ours(k, '.sheet[data-name="settings"] select option')).includes("Same as Telegram"), true);
const chooseLocale = (page, value) => page.evaluate(value => {
    const field = __ours().querySelector('.sheet[data-name="settings"] [data-setting="locale"] select');
    field.value = value;
    field.dispatchEvent(new Event("change", { bubbles: true }));
}, value);
await chooseLocale(k, "ar");
check("Web K: an interface in Arabic puts the notices and cards right to left at once, not after a reload",
    await k.evaluate(() => __ours().querySelector(".root").dir), "rtl");
await chooseLocale(k, "auto");
check("Web K: and back with the client's own language", await k.evaluate(() => __ours().querySelector(".root").dir), "ltr");
check("Web K: the backslashes explained, with their examples",
    await ours(k, ".keep .example"), ["\\carpe diem\\", "\\This line stays as it is"]);

// A key as it is pasted, and what the provider says about it: under the key, and under the model list.
const MODELS = "https://api.groq.com/openai/v1/models";
const PASTED_KEY = "gsk_" + "A1b2C3d4E5f6G7h8J9k0L1m2N3p4Q5r6S7t8U9v0W1x2Y3z4A5b6";
const KEY_FIELD = '.sheet[data-name="settings"] .providers .slot .keyrow input';
const UNDER_KEY = '.sheet[data-name="settings"] .providers .slot .keyrow + .hint';
const UNDER_LIST = '.sheet[data-name="settings"] .providers .slot input[list] + .hint';
const pasteKey = async (page, value) => (await settled(page), page.evaluate(([selector, value]) => {
    const field = __ours().querySelector(selector);
    field.value = value;
    field.dispatchEvent(new Event("change", { bubbles: true }));
}, [KEY_FIELD, value]));
const underKey = page => page.evaluate(selector => {
    const line = __ours().querySelector(selector);
    return { text: line?.textContent, red: !!line?.classList.contains("bad") };
}, UNDER_KEY);
const offered = page => page.evaluate(() => [...__ours().querySelectorAll(".providers datalist option")].map(o => o.value));

const WRONG_KEY = "Groq did not accept this key.";
const BLOCKED_LINE = "Groq refused requests from this network or region, so the key was not checked.";
const LIST_BAD = "The provider did not accept the key, so the list stayed empty. Check the key above";
const LIST_BLOCKED = "The provider refused requests from this network or region, so the list stayed empty. Try another network, or turn a VPN on or off";
const LIST_FAILED = "Could not load the list. Enter the model name yourself";
const LIST_OK = "Check the provider's current model list and pick a small, fast one: translation needs speed, not reasoning power";
const LIST_BUILTIN = "This provider publishes no list of its own, so these are the models the plugin knows";

const ZAI_MODELS = "https://api.z.ai/api/paas/v4/models";
const ZAI_NOT_A_KEY = "Z.ai GLM did not take this for an API key at all. Copy the whole Standard API Key from z.ai, under API Keys.";
const ZAI_WRONG_KEY = "Z.ai GLM did not accept this key.";
const chooseProvider = async (page, id) => (await settled(page), page.evaluate(id => {
    const field = __ours().querySelector('.sheet[data-name="settings"] .providers .slot select');
    field.value = id;
    field.dispatchEvent(new Event("change", { bubbles: true }));
}, id));

/**
 * What the panel says for each verdict of the core's keyVerdict, in one client.
 * The line under the model list is the last to arrive and so says the check is over.
 */
async function panelVerdicts(page, name) {
    const route = (status, body) => page.evaluate(([url, status, body]) => {
        __gm.routes[url] = () => [status, body];
    }, [MODELS, status, body]);
    // A pasted key draws the slot again, and its model line starts as the plain one: it is the new line that says the check is over. A list that comes is seen by its models.
    const say = async (key, listLine) => (await pasteKey(page, key),
        await waitOurs(page, listLine === LIST_OK ? ".providers datalist option" : UNDER_LIST, listLine === LIST_OK ? undefined : listLine));

    await route(401, `{"error":{"message":"Invalid API Key","type":"invalid_request_error","code":"invalid_api_key"}}`);
    check(`${name}: a 401 that names the key is a red line under it, and the list says the key was not taken`,
        await say(PASTED_KEY, LIST_BAD) && [await underKey(page), (await ours(page, UNDER_LIST))[0]],
        [{ text: WRONG_KEY, red: true }, LIST_BAD]);

    await route(403, "Forbidden");
    check(`${name}: Groq's bare 403 to a network it turns away is said as that, not in red, and the list says so too`,
        await say(PASTED_KEY, LIST_BLOCKED) && [await underKey(page), (await ours(page, UNDER_LIST))[0]],
        [{ text: BLOCKED_LINE, red: false }, LIST_BLOCKED]);

    // A 403 is not a bad key by itself, and a 401 is not one when it is the network that is named.
    await route(401, `{"error":{"message":"Access denied: this service is not available in your country"}}`);
    check(`${name}: a 401 that says the country is turned away is the same quiet line, not a bad key`,
        await say(PASTED_KEY, LIST_BLOCKED) && await underKey(page), { text: BLOCKED_LINE, red: false });

    for (const [status, body] of [[500, "upstream went away"], [429, `{"error":{"message":"Rate limit reached"}}`], [403, `{"error":{"message":"This organization has no access to the model"}}`]]) {
        await route(status, body);
        check(`${name}: a ${status} that says nothing of the key leaves no line under it, and the list says it did not load`,
            await say(PASTED_KEY, LIST_FAILED) && [await underKey(page), (await ours(page, UNDER_LIST))[0]],
            [{ text: "", red: false }, LIST_FAILED]);
    }

    await route(200, `{"data":[{"id":"openai/gpt-oss-120b"},{"id":"llama-3.1-8b-instant"}]}`);
    check(`${name}: a list that comes is offered, and no line stands under the key`,
        await say(PASTED_KEY, LIST_OK) && [await underKey(page), await offered(page)],
        [{ text: "", red: false }, ["llama-3.1-8b-instant", "openai/gpt-oss-120b"]]);

    // Z.ai answers a value it does not take for a key at all with "token expired or incorrect", and a key it does not know with code 1000.
    const zai = body => page.evaluate(([url, body]) => { __gm.routes[url] = () => [401, body]; }, [ZAI_MODELS, body]);
    await zai(`{"error":{"code":"401","message":"token expired or incorrect"}}`);
    await chooseProvider(page, "glm");
    check(`${name}: Z.ai's "token expired or incorrect" is a red line that says the value is no API key, and the list is the models the plugin knows`,
        await say(PASTED_KEY, LIST_BUILTIN) && [await underKey(page), (await ours(page, UNDER_LIST))[0]],
        [{ text: ZAI_NOT_A_KEY, red: true }, LIST_BUILTIN]);

    await zai(`{"error":{"code":"1000","message":"身份验证失败。"}}`);
    check(`${name}: and Z.ai's numbered 401, a key it does not know, is the plain red line`,
        await say(PASTED_KEY, LIST_BUILTIN) && await underKey(page), { text: ZAI_WRONG_KEY, red: true });

    await page.evaluate(url => { delete __gm.routes[url]; }, ZAI_MODELS);
    await chooseProvider(page, "groq");
    await waitOurs(page, ".providers datalist option");
    await page.evaluate(url => { delete __gm.routes[url]; }, MODELS);
}

await k.evaluate(([url, body]) => { __gm.routes[url] = () => [401, body]; },
    [MODELS, `{"error":{"message":"Invalid API Key","type":"invalid_request_error","code":"invalid_api_key"}}`]);
await pasteKey(k, PASTED_KEY + " \u200b\r\n");
const keyField = page => page.evaluate(selector => {
    const field = __ours().querySelector(selector);
    return [field.value, field.placeholder];
}, KEY_FIELD);
const SAVED_KEY = `Key saved: ••••${PASTED_KEY.slice(-4)}. Paste a new one to replace it.`;
const NO_KEY = "Your key for the provider selected above";
check("Web K: a pasted key is never put back in the field, which says it is saved by its last four characters",
    await keyField(k), ["", SAVED_KEY]);
check("Web K: saved clean, with a space, a zero-width space and a line break taken out, apart from the settings",
    await k.evaluate(() => [__gm.store["ai-translate-keys"]["groq:groq"].key, JSON.parse(__gm.store["ai-translate-settings"].providerSlots)[0].keys]),
    [PASTED_KEY, {}]);
check("Web K: Groq's answer to a wrong key is a red line under it",
    await waitOurs(k, UNDER_KEY, WRONG_KEY) && await underKey(k), { text: WRONG_KEY, red: true });
check("Web K: and the key went out as Bearer and the key, nothing after it",
    await k.evaluate(url => __gm.requests.filter(r => r.url === url).at(-1)?.headers.Authorization, MODELS), `Bearer ${PASTED_KEY}`);

await panelVerdicts(k, "Web K");

// Other: any OpenAI-compatible address, with what it takes said under the field, and named in a sentence by its host.
const ADDRESS_FIELD = '.sheet[data-name="settings"] .providers .slot > input[type="text"]:not([list])';
const ADDRESS_LINE = "Address of any OpenAI-compatible API, without the /chat/completions part, for example https://openrouter.ai/api/v1 or https://api.openai.com/v1";
const OTHER_MODELS = "https://openrouter.ai/api/v1/models";
check("Web K: the last provider on the list is Other",
    (await ours(k, '.sheet[data-name="settings"] .providers .slot select option')).at(-1), "Other");
await chooseProvider(k, "openai");
check("Web K: Other asks for an address, and says under the field what it takes, where typing cannot hide it",
    [await k.evaluate(selector => __ours().querySelector(selector)?.placeholder, ADDRESS_FIELD), (await ours(k, `${ADDRESS_FIELD} + .hint`))[0]],
    ["", ADDRESS_LINE]);
await k.evaluate(url => { __gm.routes[url] = () => [401, `{"error":{"message":"No auth credentials found","code":401}}`]; }, OTHER_MODELS);
await settled(k);
await k.evaluate(([selector, value]) => {
    const field = __ours().querySelector(selector);
    field.value = value;
    field.dispatchEvent(new Event("change", { bubbles: true }));
}, [ADDRESS_FIELD, "https://openrouter.ai/api/v1"]);
await pasteKey(k, PASTED_KEY);
check("Web K: a key that address turns down is named by its host, in red",
    await waitOurs(k, UNDER_KEY, "openrouter.ai did not accept this key.") && await underKey(k), { text: "openrouter.ai did not accept this key.", red: true });
check("Web K: asked of the address it was given", await k.evaluate(url => __gm.requests.some(r => r.url === url), OTHER_MODELS), true);
await k.evaluate(url => { delete __gm.routes[url]; }, OTHER_MODELS);
const setAddress = async (page, value) => (await settled(page), page.evaluate(([selector, value]) => {
    const field = __ours().querySelector(selector);
    field.value = value;
    field.dispatchEvent(new Event("change", { bubbles: true }));
}, [ADDRESS_FIELD, value]));
const slotHints = page => ours(page, '.sheet[data-name="settings"] .providers .slot .hint');
check("Web K: Other's key is kept bound to the server it was saved for",
    await k.evaluate(() => Object.values(__gm.store["ai-translate-keys"]).find(saved => saved.provider === "openai")?.baseUrl), "https://openrouter.ai/api/v1");
const asksBefore = await k.evaluate(() => __gm.requests.length);
await setAddress(k, "https://api.openai.com/v1");
check("Web K: with another server's address, the key is not sent there: the field asks for it again, and says whose it is",
    [await keyField(k), (await slotHints(k)).includes("The saved key is for openrouter.ai. Paste it again to use it with this address.")],
    [["", NO_KEY], true]);
check("Web K: and nothing went to the new address", await k.evaluate(before => __gm.requests.slice(before).map(r => r.url), asksBefore), []);
await setAddress(k, "https://openrouter.ai/api/v1/");
check("Web K: back on the same server, the key is there again", [await keyField(k), (await slotHints(k)).some(line => line.startsWith("The saved key is for"))],
    [["", SAVED_KEY], false]);
await chooseProvider(k, "groq");

const REMOVE = '.sheet[data-name="settings"] .providers .slot .keyrow button[aria-label="Remove the key"]';
check("Web K: a saved key has a cross beside it, named for what it does",
    await k.evaluate(selector => __ours().querySelectorAll(selector).length, REMOVE), 1);
await clickOurs(k, REMOVE);
check("Web K: pressed, the key is forgotten, and the field asks for one",
    [await keyField(k), await k.evaluate(() => "groq:groq" in __gm.store["ai-translate-keys"]), await k.evaluate(selector => __ours().querySelectorAll(selector).length, REMOVE)],
    [["", NO_KEY], false, 0]);
await pasteKey(k, PASTED_KEY);
await settled(k);

// The eye: a saved key shown whole, in the field, until the eye is pressed again.
const EYE = '.sheet[data-name="settings"] .providers .slot .keyrow button[title="Show the key"]';
const EYE_OFF = '.sheet[data-name="settings"] .providers .slot .keyrow button[title="Hide the key"]';
const keyType = page => page.evaluate(selector => __ours().querySelector(selector).type, KEY_FIELD);
const keyAsks = page => page.evaluate(url => __gm.requests.filter(r => r.url === url).length, MODELS);
const OTHER_KEY = "gsk_" + "Z9y8X7w6V5u4T3s2R1q0P9o8N7m6L5k4J3i2H1g0F9e8D7c6B5a4";
await clickOurs(k, EYE);
await k.waitForFunction(selector => __ours().querySelector(selector).value !== "", KEY_FIELD, { timeout: 5000 }).catch(() => undefined);
check("Web K: the eye shows a saved key whole, in the field, as text", [await keyField(k), await keyType(k)], [[PASTED_KEY, SAVED_KEY], "text"]);
const asksShown = await keyAsks(k);
await k.evaluate(selector => __ours().querySelector(selector).dispatchEvent(new Event("change", { bubbles: true })), KEY_FIELD);
await settled(k);
check("Web K: left as it was, the shown key is not saved again, nor asked about",
    [await keyAsks(k) - asksShown, await k.evaluate(() => __gm.store["ai-translate-keys"]["groq:groq"].key)], [0, PASTED_KEY]);
await chooseProvider(k, "gemini");
await chooseProvider(k, "groq");
check("Web K: and stays shown while the page is redrawn", [await keyField(k), await keyType(k)], [[PASTED_KEY, SAVED_KEY], "text"]);
await clickOurs(k, EYE_OFF);
check("Web K: pressed again, it goes back behind its last four characters", [await keyField(k), await keyType(k)], [["", SAVED_KEY], "password"]);
await clickOurs(k, EYE);
await k.waitForFunction(selector => __ours().querySelector(selector).value !== "", KEY_FIELD, { timeout: 5000 }).catch(() => undefined);
await pasteKey(k, OTHER_KEY);
await settled(k);
check("Web K: a key typed over the shown one is saved in its place, and hidden again",
    [await keyField(k), await k.evaluate(() => __gm.store["ai-translate-keys"]["groq:groq"].key)],
    [["", `Key saved: ••••${OTHER_KEY.slice(-4)}. Paste a new one to replace it.`], OTHER_KEY]);
await pasteKey(k, PASTED_KEY);
await settled(k);

check("Web K: under Logs, the version: the plugin's, which is the core's, with no build counter",
    await ours(k, ".logs .hint"), [`AI Translate · ${coreVersion()}`]);
check("Web K: the header's @version is that with the build counter after it, which is what a manager compares",
    script.match(/^\/\/ @version +(\S+)$/m)?.[1], headerVersion());

// Check for updates: the header on main, asked through the manager.
const header = name => script.match(new RegExp(`^// @${name} +(\\S+)$`, "m"))?.[1];
const RAW = "https://raw.githubusercontent.com/";
const updateSays = () => k.evaluate(() => {
    const row = __ours().querySelector(".update");
    return [row.querySelector(".button").textContent, row.querySelector(".hint").textContent, row.querySelector(".hint").classList.contains("bad")];
});
const press = async () => {
    await clickOurs(k, ".update .button");
    await k.waitForFunction(() => __ours().querySelector(".update .button").textContent !== "Checking…");
};
const FOUND = "A new version is available. Your userscript manager updates it by itself on its own schedule. To do it now, press the button.";

check("Web K: Check for updates, before it is pressed, says nothing", await updateSays(), ["Check for updates", "", false]);
await k.evaluate(([raw, mine]) => {
    __gm.routes[raw] = () => [200, `// ==UserScript==\n// @name            AI Translate\n// @version         ${mine}\n// ==/UserScript==\n`];
}, [RAW, headerVersion()]);
await press();
check("Web K: the same build on main is the latest", await updateSays(), ["Check for updates", "You have the latest version.", false]);
check("Web K: asked of the header's own @updateURL, through the manager",
    await k.evaluate(() => __gm.requests.at(-1).url.split("?")[0]), header("updateURL"));

// The counter is what makes a rebuilt script an update. A row that has offered something does not look again, so it is shut and opened afresh.
await k.evaluate(([raw, next]) => {
    __gm.routes[raw] = () => [200, `// ==UserScript==\n// @version         ${next}\n// ==/UserScript==\n`];
}, [RAW, `${coreVersion()}.${buildCounter().counter + 1}`]);
await press();
check("Web K: the next build of the same version on main, one counter up, is an update", await updateSays(), ["Update now", FOUND, false]);
await k.keyboard.press("Escape");
await k.evaluate(() => __gm.menu.run());

await k.evaluate(raw => {
    __gm.routes[raw] = () => [200, "// ==UserScript==\n// @version         9.10.0\n// ==/UserScript==\n"];
}, RAW);
await press();
check("Web K: a newer one is offered", await updateSays(), ["Update now", FOUND, false]);
await clickOurs(k, ".update .button");
check("Web K: and pressing it hands the header's @downloadURL to the manager, from the click", await k.evaluate(() => __gm.opened), [header("downloadURL")]);
check("Web K: then says to confirm it there and reload", await updateSays(),
    ["Reload the page", "The update is open in a new tab. Confirm it there in your userscript manager, then reload this page.", false]);

await k.evaluate(raw => {
    __gm.routes[raw] = () => [-1, ""];
}, RAW);
await k.keyboard.press("Escape");
await k.evaluate(() => __gm.menu.run());
await press();
check("Web K: with no answer, it says GitHub could not be reached", await updateSays(),
    ["Check for updates", "Could not reach GitHub. Check your connection and try again.", true]);

// The two links beside the title, and the window behind the envelope.
check("Web K: beside the title, the source code and support, as on the plugin's page",
    await k.evaluate(() => [...__ours()
        .querySelectorAll('.sheet[data-name="settings"] .head .link')].map(b => b.getAttribute("aria-label"))), ["Source code", "Support"]);
await clickOurs(k, '.sheet[data-name="settings"] .head .link');
check("Web K: the source is this script's, its header's @homepageURL", await k.evaluate(() => __gm.opened.at(-1)), header("homepageURL"));

await watchMotion(k, "feedback", "open");
await clickOurs(k, '.sheet[data-name="settings"] .head .link:last-child');
const form = '.sheet[data-name="feedback"]';
check("Web K: the feedback form comes over the settings as a popup over a popup: it moves, the settings stay",
    await motion(k), { settings: STILL, feedback: K_IN });
check("Web K: the envelope opens the feedback form, over the settings", await ours(k, ".sheet .head h1"), ["AI Translate", "Support and feedback"]);
check("Web K: as wide as Discord's default modal, 480px", await widthOf(k, "feedback"), 480);
check("Web K: the early-build line names the plugin's version",
    (await ours(k, `${form} .alpha`))[0], `This is ${coreVersion()}, an early build. Rough edges are expected, and what you write here is what gets them fixed.`);
check("Web K: and says the Telegram name goes with it, not the Discord one",
    (await ours(k, `${form} .hint`)).includes("Your Telegram name is attached so I can reply."), true);
const sendable = () => k.evaluate(form => !__ours().querySelector(`${form} .button.primary`).disabled, form);
check("Web K: Send waits for a subject and a message", await sendable(), false);

await fillOurs(k, `${form} input[name="subject"]`, "Ошибка в Web K");
await fillOurs(k, `${form} textarea[name="message"]`, "Перевод не пришёл");
check("Web K: and then can be pressed", await sendable(), true);
await fillOurs(k, `${form} input[name="email"]`, "not an address");
await k.evaluate(form => __ours().querySelector(`${form} input[name="email"]`).dispatchEvent(new Event("blur")), form);
check("Web K: an address that cannot be one is said so when the field is left",
    (await ours(k, `${form} .hint.bad`)).includes("That does not look like an email address."), true);
await fillOurs(k, `${form} input[name="email"]`, "reader@example.org");
await k.evaluate(form => {
    const input = __ours().querySelector(`${form} input[name="subject"]`);
    const pixel = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="), c => c.charCodeAt(0));
    const files = new DataTransfer();
    files.items.add(new File([pixel], "shot.png", { type: "image/png" }));
    __gm.pasteReachedPage = false;
    document.addEventListener("paste", () => { __gm.pasteReachedPage = true; }, { once: true });
    input.dispatchEvent(new ClipboardEvent("paste", { clipboardData: files, bubbles: true, composed: true, cancelable: true }));
}, form);
await k.waitForFunction(form => __ours().querySelector(`${form} .shot img`), form, { timeout: 5000 }).catch(() => { });
check("Web K: a pasted screenshot joins the form", (await ours(k, `${form} .shot`)).length, 1);
check("Web K: and never reaches Telegram, which would send it to the chat", await k.evaluate(() => __gm.pasteReachedPage), false);

const RELAY = "https://ai-translate-feedback.mozumidesu.workers.dev";
await k.evaluate(relay => {
    __gm.routes[relay] = options => {
        __gm.relayed = JSON.parse(options.data);
        return [500, "{}"];
    };
}, RELAY);
await clickOurs(k, `${form} .button.primary`);
check("Web K: a refusal from the relay is said with its code",
    await waitOurs(k, `${form} .result`, "Could not send: the service answered with an error (500). Please write on Discord instead."), true);
await k.evaluate(relay => {
    __gm.routes[relay] = options => {
        __gm.relayed = JSON.parse(options.data);
        return [200, ""];
    };
}, RELAY);
await clickOurs(k, `${form} .button.primary`);
check("Web K: sent, it says so", await waitOurs(k, `${form} .result`, "Sent. Thank you."), true);
check("Web K: and Send cannot be pressed twice", await sendable(), false);
check("Web K: what reaches the relay: the form, the Telegram name and the client, the build, and no key", await k.evaluate(async () => {
    const { images, ...rest } = __gm.relayed;
    return [rest, images.map(i => [i.name, i.type, i.data.length > 0]), JSON.stringify(__gm.relayed).includes("test-key")];
}), [{
    subject: "Ошибка в Web K", message: "Перевод не пришёл", replyTo: "reader@example.org", discord: "", telegram: "Mozumi (4242)\nWeb K",
    locale: "en", build: `${coreVersion()} (${coreCommit()}-${buildCounter().counter})`
}, [["shot.png", "image/png", true]], false]);
await clickOurs(k, `${form} .centre .button`);
check("Web K: or, Write on Discord opens the support server", await k.evaluate(() => __gm.opened.at(-1)), "https://discord.gg/HKRc9FfK43");
await k.keyboard.press("Escape");

// Nobody signed in: there is no name to attach, and the client is all the report says of Telegram.
await k.evaluate(() => { __k.rootScope.myId = 0; });
await clickOurs(k, '.sheet[data-name="settings"] .head .link:last-child');
await fillOurs(k, `${form} input[name="subject"]`, "Без входа");
await fillOurs(k, `${form} textarea[name="message"]`, "Проверка");
await clickOurs(k, `${form} .button.primary`);
await waitOurs(k, `${form} .result`, "Sent. Thank you.");
check("Web K: with nobody signed in, the report names only the client", await k.evaluate(() => __gm.relayed.telegram), "Web K");
await k.evaluate(() => { __k.rootScope.myId = 4242; });
await k.keyboard.press("Escape");

await clickOurs(k, ".logs .button");
check("Web K: Logs opens over the settings, with Copy, Save .txt and Clear",
    await ours(k, '.sheet[data-name="logs"] .button'), ["Copy", "Save .txt", "Clear"]);
check("Web K: Logs is as wide as Discord's default modal, 480px", await widthOf(k, "logs"), 480);
await watchMotion(k, "logs", "closing");
await watchLeaving(k, "logs");
await settled(k);
const shutBeforeLogs = await chatShut(k);
await k.keyboard.press("Escape");
check("Web K: Logs goes as a popup goes: it fades where it stands", await motion(k), { settings: STILL, "logs, shutting": K_OUT });
check("Web K: and is gone once 250ms are over, as Web K keeps a popup that shuts", await leftAfter(k, 250), true);
check("Web K: Escape shuts Logs and leaves the settings", await ours(k, ".sheet .head h1"), ["AI Translate"]);
await k.keyboard.press("Escape");
check("Web K: and then the settings", await ours(k, ".sheet"), []);
check("Web K: and Web K heard neither Escape, so the chat behind them stays open", await chatShut(k) - shutBeforeLogs, 0);
await k.keyboard.press("Escape");
check("Web K: with nothing of ours open, Escape is Web K's own again", await chatShut(k) - shutBeforeLogs, 1);

await k.click(".ai-translate-button", { modifiers: ["Shift"] });
check("Web K: a shift-click switches the open chat off, as in Discord", await k.evaluate(() => __gm.store["ai-translate-settings"].enabledChannels), "");
check("Web K: and opens nothing", await ours(k, ".sheet"), []);
await k.click(".ai-translate-button", { modifiers: ["Shift"] });

await k.click(".ai-translate-button", { button: "right" });
check("Web K: a right click switches the open chat off", await k.evaluate(() => __gm.store["ai-translate-settings"].enabledChannels), "");
await k.click(".ai-translate-button", { button: "right" });
check("Web K: and on again", await k.evaluate(() => __gm.store["ai-translate-settings"].enabledChannels), "-1001234567890");

check("Web K: the userscript manager's menu offers the settings too", await k.evaluate(() => __gm.menu?.name), "All plugin settings");
await k.evaluate(() => __gm.menu.run());
check("Web K: and opens the settings page", (await settingsOrder(k))[0], "providers");

// The keyboard stays in the window, as in a modal: past its last field Tab would reach Telegram's chat box behind it.
const focused = page => page.evaluate(() => {
    const at = __ours().activeElement;
    return at ? at.getAttribute("aria-label") ?? at.textContent : "nothing of ours";
});
await k.evaluate(() => __ours().querySelector('.sheet[data-name="settings"] .logs .button').focus());
await k.keyboard.press("Tab");
check("Web K: Tab from the last button of the settings goes round to the first, not on into Telegram behind", await focused(k), "Source code");
await k.keyboard.press("Shift+Tab");
check("Web K: and Shift+Tab from the first back to the last", (await focused(k))?.startsWith("Logs"), true);
await k.keyboard.press("Tab");
await k.keyboard.press("Tab");
check("Web K: in between, Tab goes on as the browser takes it", await focused(k), "Support");
await k.keyboard.press("Escape");

// --- AI Learn, in Web K

/** The line of ours under a message, as its parts: the words, the ones a correction changed, and why. */
const noteUnder = (page, selector) => page.evaluate(selector => {
    const note = __shadow(document.querySelector(`${selector} ai-translate-note`))?.querySelector(".note");
    if (!note) return undefined;
    const why = note.querySelector(".why")?.textContent ?? "";
    return [note.textContent.slice(0, note.textContent.length - why.length), [...note.querySelectorAll(".fixed")].map(f => f.textContent), why];
}, selector);
const waitNote = (page, selector) => page.waitForFunction(selector => __shadow(document.querySelector(`${selector} ai-translate-note`))?.querySelector(".note"),
    selector, { timeout: 5000 }).then(() => true, () => false);

await k.evaluate(() => __gm.menu.run());
await clickOurs(k, '[data-setting="aiLearn"] input');
check("Web K: switching AI Learn on brings Corrections up under it", (await settingsOrder(k)).slice(5, 7), ["aiLearn", "learn"]);
await k.keyboard.press("Escape");

await k.evaluate(() => {
    __gm.reply = () => 'Shall we meet tomorrow at noon?\nwhy: "at noon", not "in noon"';
    __k.calls.length = 0;
    return __k.type("shall we meet tomorrow in noon?");
});
check("Web K: AI Learn: English typed in a chat that translates into English goes at once, as typed",
    await k.evaluate(() => __k.calls.filter(c => c.payload.method === "sendText").map(c => c.payload.args[0].text)), ["shall we meet tomorrow in noon?"]);
const learnt = await k.evaluate(() => __k.drawSent());
const learntAt = `.bubble[data-mid="${learnt}"]`;
await waitNote(k, learntAt);
check("Web K: AI Learn: under it, only here, what a native speaker would have written, the changed word marked, the writer's lower case kept",
    await noteUnder(k, learntAt), ["a native speaker would write: shall we meet tomorrow at noon", ["at"], '"at noon", not "in noon"']);
check("Web K: inside the bubble, after the text and its time",
    await k.evaluate(s => document.querySelector(`${s} .message`).lastElementChild.tagName, learntAt), "AI-TRANSLATE-NOTE");
await k.evaluate(mid => __k.redraw(mid), learnt);
check("Web K: the client draws the bubble again without it", await k.evaluate(s => !document.querySelector(`${s} ai-translate-note`), learntAt), true);
check("Web K: and it is back within a moment", await waitNote(k, learntAt), true);

await k.click(".bubble[data-mid='4404']", { button: "right" });
await k.waitForSelector("#bubble-contextmenu .ai-translate-item", { timeout: 5000 });
check("Web K: somebody else's message has no AI Learn in its menu",
    await k.evaluate(() => [...document.querySelectorAll("#bubble-contextmenu .ai-translate-item .btn-menu-item-text")].map(e => e.textContent)), ["AI Translate", "AI Explain"]);
await k.mouse.click(5, 5);

await k.evaluate(() => {
    __gm.reply = text => text;
});
await k.click(".bubble[data-mid='4999']", { button: "right" });
await k.waitForSelector("#bubble-contextmenu .ai-translate-item", { timeout: 5000 });
check("Web K: your own has it, last",
    await k.evaluate(() => [...document.querySelectorAll("#bubble-contextmenu .btn-menu-item-text")].map(e => e.textContent)), ["Reply", "AI Translate", "AI Explain", "AI Learn"]);
await k.click("#bubble-contextmenu .ai-translate-item:last-child");
await waitNote(k, ".bubble[data-mid='4999']");
check("Web K: asked by hand, it answers even when there is nothing to correct",
    await noteUnder(k, ".bubble[data-mid='4999']"), ["nothing to correct here", [], ""]);

await k.evaluate(() => __gm.menu.run());
check("Web K: Corrections counts what was kept", await ours(k, ".learn .button"), ["Corrections (1)"]);
await clickOurs(k, ".learn .button");
check("Web K: and lists it: what you wrote, the native version with the change marked, and why",
    await k.evaluate(() => {
        const entry = __ours().querySelector('.sheet[data-name="corrections"] .kept');
        return [...entry.querySelectorAll("p")].slice(0, 3).map(p => p.textContent).concat([[...entry.querySelectorAll(".fixed")].map(f => f.textContent)]);
    }), ["shall we meet tomorrow in noon?", "shall we meet tomorrow at noon", '"at noon", not "in noon"', ["at"]]);
await clickOurs(k, '.sheet[data-name="corrections"] .button');
check("Web K: Clear empties it", await ours(k, '.sheet[data-name="corrections"] .kept-empty'), ["Nothing yet."]);
check("Web K: Corrections is as wide as Discord's default modal, 480px", await widthOf(k, "corrections"), 480);
await k.keyboard.press("Escape");
check("Web K: and the count goes with them", await ours(k, ".learn .button"), ["Corrections"]);
await k.keyboard.press("Escape");

// The client's own animation setting, and the system's.
const animationLevels = (page, levels) => page.evaluate(levels => {
    document.body.classList.remove("animation-level-0", "animation-level-1", "animation-level-2");
    document.body.classList.add(...levels.map(level => `animation-level-${level}`));
}, levels);

await settled(k);
await animationLevels(k, [1]);
await watchMotion(k, "settings", "open");
await k.evaluate(() => __gm.menu.run());
check("Web K: with its animations reduced, a window fades in where it stands", await motion(k), { settings: K_FADE });
await k.keyboard.press("Escape");

await settled(k);
await animationLevels(k, [0]);
check("Web K: with its animations off, a window is there at once and goes at once",
    await k.evaluate(() => {
        __gm.menu.run();
        const sheet = __ours().querySelector('.sheet[data-name="settings"]');
        const there = [sheet.classList.contains("open"), sheet.getAnimations().length + sheet.querySelector(".panel").getAnimations().length];
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        return [...there, __ours().querySelectorAll(".sheet").length];
    }), [true, 0, 0]);

await animationLevels(k, [1, 2]);
await k.emulateMedia({ reducedMotion: "reduce" });
await watchMotion(k, "settings", "open");
await k.evaluate(() => __gm.menu.run());
check("Web K: with the system asking for less motion, a window fades and does not move", await motion(k), { settings: K_FADE });
await k.keyboard.press("Escape");
await settled(k);
await k.emulateMedia({ reducedMotion: null });
await animationLevels(k, []);

// --- Show the original, in Web K

await k.evaluate(() => __gm.menu.run());
await clickOurs(k, '[data-setting="showOriginal"] input');
check("Web K: Show the original is switched on from Appearance", await k.evaluate(() => __gm.store["ai-translate-settings"].showOriginal), true);
await k.keyboard.press("Escape");

await k.evaluate(() => {
    __gm.reply = () => "[ru] see you on **saturday**";
    __k.calls.length = 0;
    return __k.type("до встречи в субботу", [{ _: "messageEntityBold", offset: 13, length: 7 }]);
});
await k.waitForFunction(() => __k.calls.some(c => c.payload.method === "sendText"));
const shownOver = await k.evaluate(() => __k.drawSent());
const shownAt = `.bubble[data-mid="${shownOver}"]`;
check("Web K: the message went translated", await k.evaluate(s => document.querySelector(`${s} .translatable-message`).textContent, shownAt), "see you on saturday");
await waitNote(k, shownAt);
check("Web K: and under it, only here, what you typed",
    await noteUnder(k, shownAt), ["you wrote: до встречи в субботу", [], ""]);
check("Web K: in bold where you made it bold",
    await k.evaluate(s => [...__shadow(document.querySelector(`${s} ai-translate-note`)).querySelectorAll(".bold")].map(b => b.textContent), shownAt), ["субботу"]);

await k.evaluate(() => __gm.change("showOriginal", false));
check("Web K: switched off, the line goes", await k.waitForFunction(s => !document.querySelector(`${s} ai-translate-note`), shownAt, { timeout: 3000 }).then(() => true, () => false), true);
check("Web K: and AI Learn's stays", await noteUnder(k, learntAt).then(n => n?.[0]), "a native speaker would write: shall we meet tomorrow at noon");

// --- Translate all below, in Web K

/** The translation under a message: what it says, and the line under it with its language and Hide. */
const translationUnder = (page, selector) => page.evaluate(selector => {
    const line = __shadow(document.querySelector(`${selector} ai-translate-note`))?.querySelector(".translation");
    return line ? [line.querySelector("[dir]").textContent, line.querySelector(".from").textContent] : undefined;
}, selector);
const waitTranslation = (page, selector) => page.waitForFunction(
    selector => __shadow(document.querySelector(`${selector} ai-translate-note`))?.querySelector(".translation"), selector, { timeout: 5000 }
).then(() => true, () => false);
/** A model that knows these lines in English, asked about one message or several under their numbered headers. */
const answerIn = (page, english) => page.evaluate(english => {
    __gm.reply = text => (/^=== 1\b/.test(text)
        ? text.split("\n").map(line => (/^=== \d+/.test(line) ? line : `[ru] ${english[line] ?? line}`)).join("\n")
        : `[ru] ${english[text] ?? "translated"}`);
}, english);
/** The labels of our items in the client's message menu, opened on `selector`. */
const menuOn = async (page, selector) => {
    await page.click(selector, { button: "right" });
    await page.waitForSelector(".ai-translate-item", { timeout: 5000 });
    return page.evaluate(() => [...document.querySelectorAll(".ai-translate-item")]
        .map(item => (item.querySelector(".btn-menu-item-text") ?? item).textContent));
};
const pick = (page, label) => page.evaluate(label => [...document.querySelectorAll(".ai-translate-item")]
    .find(item => (item.querySelector(".btn-menu-item-text") ?? item).textContent === label).click(), label);
const BELOW_FROM = "Translated from Russian · Hide";

await answerIn(k, { "кто-нибудь читал новую книгу?": "has anyone read the new book?", "я начала вчера вечером": "I started it last night", "мне нравится начало": "I like the beginning" });
await k.evaluate(() => {
    __k.peers[5002] = { _: "user", id: 5002, first_name: "Kaii" };
    for (const [mid, from, message] of [[4410, 5001, "кто-нибудь читал новую книгу?"], [4411, 5002, "я начала вчера вечером"], [4412, 4242, "я ещё нет"], [4413, 5001, "мне нравится начало"]]) {
        __k.history[mid] = { _: "message", mid, peerId: -1234567890, fromId: from, message, date: 1765000000 + mid, pFlags: from === 4242 ? { out: true } : {} };
        const bubble = document.createElement("div");
        bubble.className = from === 4242 ? "bubble is-out" : "bubble";
        bubble.dataset.mid = mid;
        bubble.dataset.peerId = -1234567890;
        bubble.innerHTML = '<div class="bubble-content-wrapper"><div class="bubble-content"><div class="message"></div></div></div>';
        document.querySelector(".bubbles").append(bubble);
        __k.redraw(mid);
    }
});
check("Web K: Translate all below comes right after AI Translate, on a message with two of someone else's below it",
    await menuOn(k, ".bubble[data-mid='4410']"), ["AI Translate", "Translate all below", "AI Explain"]);
const askedBefore = await k.evaluate(() => __gm.asked.length);
await pick(k, "Translate all below");
check("Web K: choosing it shuts the menu", await k.evaluate(() => !document.getElementById("bubble-contextmenu")), true);
await waitTranslation(k, ".bubble[data-mid='4413']");
check("Web K: the three messages that are someone else's went in one request, each under its header with who wrote it, your own left out",
    await k.evaluate(before => __gm.asked.slice(before), askedBefore),
    ["=== 1, by Hoshi ===\nкто-нибудь читал новую книгу?\n=== 2, by Kaii ===\nя начала вчера вечером\n=== 3, by Hoshi ===\nмне нравится начало"]);
check("Web K: and each translation is under its own message, with the language it came from",
    [await translationUnder(k, ".bubble[data-mid='4410']"), await translationUnder(k, ".bubble[data-mid='4411']"), await translationUnder(k, ".bubble[data-mid='4413']")],
    [["has anyone read the new book?", BELOW_FROM], ["I started it last night", BELOW_FROM], ["I like the beginning", BELOW_FROM]]);
check("Web K: your own message gets none", await translationUnder(k, ".bubble[data-mid='4412']"), undefined);
check("Web K: inside the bubble, after the text and its time",
    await k.evaluate(() => document.querySelector(".bubble[data-mid='4410'] .message .time + ai-translate-note") !== null), true);
await k.evaluate(() => __k.redraw(4413));
check("Web K: a bubble drawn again from nothing gets its translation back", await waitTranslation(k, ".bubble[data-mid='4413']"), true);
check("Web K: with every message below shown translated, the menu no longer offers it",
    await menuOn(k, ".bubble[data-mid='4410']"), ["AI Translate", "AI Explain"]);

await k.evaluate(() => __shadow(document.querySelector(".bubble[data-mid='4411'] ai-translate-note")).querySelector(".hide").click());
check("Web K: Hide takes the translation away", await translationUnder(k, ".bubble[data-mid='4411']"), undefined);
await k.waitForTimeout(600);
check("Web K: and it stays away", await translationUnder(k, ".bubble[data-mid='4411']"), undefined);
check("Web K: one hidden is not enough to offer the rest again: it takes two below",
    await menuOn(k, ".bubble[data-mid='4410']"), ["AI Translate", "AI Explain"]);
await pick(k, "AI Translate");
await waitOurs(k, ".card .text", "has anyone read the new book?");
check("Web K: AI Translate on one of them afterwards is the same translation, and costs nothing",
    await k.evaluate(before => __gm.asked.length - before, askedBefore), 1);
await k.keyboard.press("Escape");

await k.evaluate(() => {
    for (const mid of [4410, 4413]) __shadow(document.querySelector(`.bubble[data-mid='${mid}'] ai-translate-note`)).querySelector(".hide").click();
});
await menuOn(k, ".bubble[data-mid='4410']");
await pick(k, "Translate all below");
await waitTranslation(k, ".bubble[data-mid='4413']");
check("Web K: hidden and asked for again, they are all back without another request",
    [await k.evaluate(before => __gm.asked.length - before, askedBefore), (await translationUnder(k, ".bubble[data-mid='4411']"))?.[0]], [1, "I started it last night"]);

// A provider that fails says so once, as one translation's failure does.
await k.evaluate(() => {
    for (const mid of [4410, 4411, 4413]) __shadow(document.querySelector(`.bubble[data-mid='${mid}'] ai-translate-note`)).querySelector(".hide").click();
    __gm.toasts.length = 0;
    __gm.reply = () => 401;
});
await k.evaluate(() => __gm.change("receivedLanguage", "German"));
await menuOn(k, ".bubble[data-mid='4410']");
await pick(k, "Translate all below");
check("Web K: a failure is said once, and nothing is put under the messages",
    await k.waitForFunction(() => __gm.toasts.length, null, { timeout: 5000 }).then(() => k.evaluate(() => [
        __gm.toasts.length, document.querySelectorAll(".bubble ai-translate-note").length
            - document.querySelectorAll(".bubble.is-out ai-translate-note").length
    ])), [1, 0]);
await k.evaluate(() => __gm.change("receivedLanguage", "English"));

// --- Web A

// Web K stays open, on the same chat: both clients are one origin and their tabs share one channel, so what Web A
// holds back reaches it too, and has to be left to Web A first.
const a = await context.newPage();
await a.goto("https://web.telegram.org/a/");
await a.waitForFunction(() => window.__a);
await k.evaluate(() => {
    __k.restored.length = 0;
    // Each message Web K's box takes, stamped as it comes, to say when.
    const push = __k.restored.push.bind(__k.restored);
    __k.restored.push = entry => push({ ...entry, at: Date.now() });
});
const kRestored = () => k.evaluate(() => __k.restored.map(r => r.text));

check("Web A: the button is in the chat bar, before the attachment button",
    await a.waitForSelector(".message-input-wrapper .ai-translate-button", { timeout: 5000 }).then(() =>
        a.evaluate(() => document.querySelector(".AttachMenu").previousElementSibling.className)), "ai-translate-button");

await a.evaluate(() => {
    __gm.reply = () => "[ru] see you on **saturday**";
    __a.worker.postMessage({
        payloads: [{
            messageId: "m1", type: "callMethod", name: "sendMessage",
            args: [{ chat: { id: "-1001234567890" }, text: "до субботы", entities: [{ type: "MessageEntityBold", offset: 3, length: 7 }], wasDrafted: false }]
        }, { messageId: "m2", type: "callMethod", name: "markMessageListRead", args: [{ chat: { id: "-1001234567890" } }] }]
    });
});
await a.waitForFunction(() => __a.echoes.length >= 2, null, { timeout: 5000 }).catch(() => { });
check("Web A: the real worker gets the other call at once and the message once it is translated",
    await a.evaluate(() => __a.echoes.map(e => e.payloads.map(p => p.name).join())), ["markMessageListRead", "sendMessage"]);
check("Web A: with the translation and its bold, under the same message id",
    await a.evaluate(() => {
        const [payload] = __a.echoes[1].payloads;
        return [payload.messageId, payload.args[0].text, payload.args[0].entities];
    }), ["m1", "see you on saturday", [{ type: "MessageEntityBold", offset: 11, length: 8 }]]);

await a.evaluate(() => {
    __a.echoes.length = 0;
    __a.worker.postMessage({
        payloads: [{ messageId: "m3", type: "callMethod", name: "sendMessage", args: [{ chat: { id: "777000" }, text: "привет", wasDrafted: false }] }]
    });
});
await a.waitForFunction(() => __a.echoes.length >= 1, null, { timeout: 5000 }).catch(() => { });
check("Web A: a chat that is not on gets the message as typed", await a.evaluate(() => __a.echoes[0]?.payloads[0].args[0].text), "привет");

// What the worker says about the chat, which the script keeps for the menu.
await a.evaluate(() => __a.worker.postMessage({
    feed: {
        payloads: [{
            type: "methodResponse", messageId: "h1",
            response: {
                messages: [
                    { id: 4400, chatId: "-1001234567890", senderId: "5001", isOutgoing: false, content: { text: { text: "всем привет" } } },
                    { id: 4401, chatId: "-1001234567890", senderId: "5001", isOutgoing: false, content: { text: { text: "кто идёт в субботу?" } } }
                ],
                users: [{ id: "5001", firstName: "Hoshi", type: "userTypeRegular" }]
            }
        }]
    }
}));
await a.evaluate(() => {
    __gm.reply = () => "[ru] who is coming on saturday?";
});
await a.click(".Message[data-message-id='4401']", { button: "right" });
await a.waitForSelector("#portals .MessageContextMenu_items .ai-translate-item", { timeout: 5000 });
check("Web A: the message menu has AI Translate, after the client's own items",
    await a.evaluate(() => [...document.querySelectorAll("#portals .MenuItem")].map(e => e.textContent)), ["Reply", "AI Translate"]);
await a.click("#portals .ai-translate-item");
check("Web A: choosing it shuts the menu", await a.evaluate(() => !document.querySelector("#portals .MessageContextMenu")), true);
check("Web A: the translation is shown beside the message", await waitOurs(a, ".card .text", "who is coming on saturday?"), true);
check("Web A: the text came from what the worker said", await a.evaluate(() => __gm.asked.at(-1)), "кто идёт в субботу?");
check("Web A: with context off, the system message still says who wrote the message",
    await a.evaluate(() => {
        const system = __gm.systems.at(-1);
        return [system.includes("The message below was written by Hoshi."), system.includes("Recent messages in this conversation")];
    }), [true, false]);

const shutBeforeCardA = await chatShut(a);
await a.keyboard.press("Escape");
check("Web A: Escape shuts the card, and only the card: the chat behind it stays open",
    [await ours(a, ".card"), await chatShut(a) - shutBeforeCardA], [[], 0]);
// With context on, the author line comes with the recent messages, not instead of them.
await a.evaluate(() => __gm.change("useContext", true));
await a.click(".Message[data-message-id='4401']", { button: "right" });
await a.waitForSelector("#portals .ai-translate-item", { timeout: 5000 });
await a.click("#portals .ai-translate-item");
await waitOurs(a, ".card .text", "who is coming on saturday?");
check("Web A: with context on, the system message has the recent messages and who wrote the message",
    await a.evaluate(() => {
        const system = __gm.systems.at(-1);
        return [system.includes("Recent messages in this conversation"), system.includes("The message below was written by Hoshi.")];
    }), [true, true]);
await a.evaluate(() => __gm.change("useContext", false));
await a.keyboard.press("Escape");
await a.click(".Message[data-message-id='4998']", { button: "right" });
await a.waitForSelector("#portals .ai-translate-item", { timeout: 5000 });
await a.click("#portals .ai-translate-item");
await waitOurs(a, ".card .text");
check("Web A: a message from the client's own cache is read off the screen, without its time",
    await a.evaluate(() => __gm.asked.at(-1)), "из кэша самого клиента");
await a.evaluate(() => {
    location.hash = "#777000";
});
check("Web A: a card goes when another chat is opened, though nothing was pressed",
    await a.waitForFunction(() => !__ours().querySelector(".card"), null, { timeout: 3000 }).then(() => true, () => false), true);
await a.evaluate(() => {
    location.hash = "#-1001234567890";
});

// Translate all below, in Web A: what the worker said, and the messages drawn.
await answerIn(a, { "кто идёт в субботу?": "who is coming on saturday?", "я возьму торт": "I'll bring a cake", "а я чай": "and I'll bring tea" });
await a.evaluate(() => {
    __a.worker.postMessage({
        feed: {
            payloads: [{
                type: "methodResponse", messageId: "h2",
                response: {
                    messages: [
                        { id: 4405, chatId: "-1001234567890", senderId: "5002", isOutgoing: false, date: 1765004405, content: { text: { text: "я возьму торт" } } },
                        { id: 4406, chatId: "-1001234567890", senderId: "5001", isOutgoing: false, date: 1765004406, content: { text: { text: "а я чай" } } }
                    ],
                    users: [{ id: "5002", firstName: "Kaii", type: "userTypeRegular" }]
                }
            }]
        }
    });
    for (const [id, text] of [[4405, "я возьму торт"], [4406, "а я чай"]]) {
        const message = document.createElement("div");
        message.className = "Message message-list-item";
        message.dataset.messageId = id;
        message.innerHTML = '<div class="message-content"><div class="content-inner"><div class="text-content clearfix with-meta"></div></div></div>';
        message.querySelector(".text-content").append(text, Object.assign(document.createElement("span"), { className: "MessageMeta", textContent: "12:07" }));
        document.querySelector(".MessageList").append(message);
    }
});
await a.waitForFunction(() => __a.answers.some(answer => answer.payloads?.[0]?.messageId === "h2"));
check("Web A: Translate all below comes right after AI Translate",
    await menuOn(a, ".Message[data-message-id='4401']"), ["AI Translate", "Translate all below"]);
const askedBeforeA = await a.evaluate(() => __gm.asked.length);
await pick(a, "Translate all below");
check("Web A: choosing it shuts the menu", await a.evaluate(() => !document.querySelector("#portals .MessageContextMenu")), true);
await waitTranslation(a, ".Message[data-message-id='4406']");
check("Web A: the one read before is not asked again: the other two go in one request",
    await a.evaluate(before => __gm.asked.slice(before), askedBeforeA), ["=== 1, by Kaii ===\nя возьму торт\n=== 2, by Hoshi ===\nа я чай"]);
check("Web A: and each translation is under its own message, the one read before too",
    [await translationUnder(a, ".Message[data-message-id='4401']"), await translationUnder(a, ".Message[data-message-id='4405']"), await translationUnder(a, ".Message[data-message-id='4406']")],
    [["who is coming on saturday?", BELOW_FROM], ["I'll bring a cake", BELOW_FROM], ["and I'll bring tea", BELOW_FROM]]);
check("Web A: right after the text and its time",
    await a.evaluate(() => document.querySelector(".Message[data-message-id='4405'] .text-content + ai-translate-note") !== null), true);
await a.evaluate(() => {
    location.hash = "#777000";
});
check("Web A: in another chat, the same message ids get nothing of that one's",
    await a.waitForFunction(() => !document.querySelector(".Message[data-message-id='4405'] ai-translate-note"), null, { timeout: 3000 }).then(() => true, () => false), true);
await a.evaluate(() => {
    location.hash = "#-1001234567890";
});
check("Web A: and back in it, they are there again", await waitTranslation(a, ".Message[data-message-id='4405']"), true);
await a.keyboard.press("Escape");

// AI Learn, in Web A: the message goes as typed, and the line is under it once the client draws it.
await a.evaluate(() => {
    __gm.change("aiLearn", true);
    __gm.reply = () => "See you on Saturday then.";
    __a.echoes.length = 0;
    __a.worker.postMessage({
        payloads: [{ messageId: "m20", type: "callMethod", name: "sendMessage", args: [{ chat: { id: "-1001234567890" }, text: "see you at saturday then", wasDrafted: false }] }]
    });
});
await a.waitForFunction(() => __a.echoes.length >= 1, null, { timeout: 5000 }).catch(() => { });
check("Web A: AI Learn: written in English, it goes at once, as typed", await a.evaluate(() => __a.echoes[0]?.payloads[0].args[0].text), "see you at saturday then");
await a.evaluate(() => {
    __a.worker.postMessage({
        feed: {
            payloads: [{
                type: "updates", updates: [{
                    "@type": "newMessage", chatId: "-1001234567890", id: 4420,
                    message: { id: 4420, chatId: "-1001234567890", senderId: "4242", isOutgoing: true, content: { text: { text: "see you at saturday then" } } }
                }]
            }]
        }
    });
    __a.drawOwn(4420, "see you at saturday then");
});
await waitNote(a, ".Message[data-message-id='4420']");
check("Web A: AI Learn: under it, what a native speaker would have written, in the writer's own lower case",
    await noteUnder(a, ".Message[data-message-id='4420']"), ["a native speaker would write: see you on saturday then", ["on"], ""]);
check("Web A: right after the text and its time",
    await a.evaluate(() => document.querySelector(".Message[data-message-id='4420'] .text-content").nextElementSibling?.tagName), "AI-TRANSLATE-NOTE");
await a.evaluate(() => __gm.change("aiLearn", false));

// Show the original, in Web A.
await a.evaluate(() => {
    __gm.change("showOriginal", true);
    __gm.reply = () => "[ru] until tonight";
    __a.echoes.length = 0;
    __a.worker.postMessage({
        payloads: [{ messageId: "m21", type: "callMethod", name: "sendMessage", args: [{ chat: { id: "-1001234567890" }, text: "до вечера", wasDrafted: false }] }]
    });
});
await a.waitForFunction(() => __a.echoes.length >= 1, null, { timeout: 5000 }).catch(() => { });
check("Web A: a translated message", await a.evaluate(() => __a.echoes[0]?.payloads[0].args[0].text), "until tonight");
await a.evaluate(() => {
    __a.worker.postMessage({
        feed: {
            payloads: [{
                type: "updates", updates: [{
                    "@type": "newMessage", chatId: "-1001234567890", id: 4421,
                    message: { id: 4421, chatId: "-1001234567890", senderId: "4242", isOutgoing: true, content: { text: { text: "until tonight" } } }
                }]
            }]
        }
    });
    __a.drawOwn(4421, "until tonight");
});
await waitNote(a, ".Message[data-message-id='4421']");
check("Web A: has what you typed under it, with Show the original on",
    await noteUnder(a, ".Message[data-message-id='4421']"), ["you wrote: до вечера", [], ""]);
await a.evaluate(() => __gm.change("showOriginal", false));

await a.evaluate(() => {
    __gm.reply = () => 401;
    __a.echoes.length = 0;
    __a.answers.length = 0;
    __a.worker.postMessage({
        payloads: [{ messageId: "m9", type: "callMethod", name: "sendMessage", args: [{ chat: { id: "-1001234567890" }, text: "не переводится", wasDrafted: false }] }]
    });
});
await a.waitForFunction(() => document.getElementById("editable-message-text").textContent, null, { timeout: 5000 }).catch(() => { });
check("Web A: a message that could not be translated never reaches the worker", await a.evaluate(() => __a.echoes.length), 0);
check("Web A: the app is told the call is over", await a.evaluate(() => __a.answers.some(d => d.payloads?.[0]?.messageId === "m9")), true);
check("Web A: and the text is back in the chat box", await a.evaluate(() => document.getElementById("editable-message-text").textContent), "не переводится");
check("Web A: and Web K, open on the same chat, is not given it", await kRestored(), []);

// A message held back while another chat is open in Web A, which cannot take it then. With `back`, the chat is
// open again the moment the message is held. Done in the page, and the time it was held at is what comes back.
const box = () => a.evaluate(() => document.getElementById("editable-message-text").textContent);
const holdAt = (id, text, back) => a.evaluate(async ([id, text, back]) => {
    document.getElementById("editable-message-text").textContent = "";
    __a.echoes.length = 0;
    __a.worker.postMessage({
        payloads: [{ messageId: id, type: "callMethod", name: "sendMessage", args: [{ chat: { id: "-1001234567890" }, text, wasDrafted: false }] }]
    });
    location.hash = "#777000";
    // The app is told the call is over once the message is held.
    while (!__a.answers.some(d => d.payloads?.[0]?.messageId === id)) await new Promise(done => setTimeout(done, 5));
    const heldAt = Date.now();
    if (back) location.hash = "#-1001234567890";
    return heldAt;
}, [id, text, back]);
const comeBack = () => a.evaluate(() => {
    location.hash = "#-1001234567890";
});
const boxFilled = () => a.waitForFunction(() => document.getElementById("editable-message-text").textContent, null, { timeout: 5000 }).catch(() => { });

// Another chat opened while the message was translated: its box is not that chat's, so the text waits for its own.
// Web K, open on the same chat, has the next message typed into its box, so it cannot take it either.
await k.evaluate(() => {
    __k.appImManager.chat.input.messageInputField.input.value = "второе";
});
await holdAt("m10", "пока не переведётся", false);
await a.waitForTimeout(1500);
check("Web A: a message held back after another chat was opened is not put into that chat's box", await box(), "");
check("Web A: nor into Web K's, which has the next message in its box", await kRestored(), []);
await comeBack();
await boxFilled();
check("Web A: and goes back into its own chat's box once that chat is open again", await box(), "пока не переведётся");

// Web K's box is empty now, and Web A has its chat open again at once: the message is Web A's, though Web K could take it.
await k.evaluate(() => {
    __k.restored.length = 0;
    __k.appImManager.chat.input.messageInputField.input.value = "";
});
await holdAt("m11", "сначала в Web A", true);
await boxFilled();
check("Web A: with Web K open on the same chat, a message held back goes into Web A's own box", await box(), "сначала в Web A");
await a.waitForTimeout(2500);
check("Web A: and is never put into Web K's, which could have taken it", await kRestored(), []);

// Web A stays in the other chat: no tab of Web A can take it, and Web K, with the chat open and its box empty, can.
await k.evaluate(() => {
    __k.restored.length = 0;
});
const heldAt = await holdAt("m12", "потом в Web K", false);
await k.waitForFunction(() => __k.restored.length > 0, null, { timeout: 5000 }).catch(() => { });
check("Web A: when no tab of Web A can take it, Web K's box does", await kRestored(), ["потом в Web K"]);
check("Web A: but only after Web A has had a second to", await k.evaluate(heldAt => __k.restored[0]?.at - heldAt >= 950, heldAt), true);
await comeBack();
await a.waitForTimeout(1500);
check("Web A: and nothing is put into Web A's box afterwards", await box(), "");

// A forum's topics share one chat, and each has a box of its own: a message goes back into the box of the topic it was typed in.
await k.evaluate(() => {
    __k.restored.length = 0;
});
await a.evaluate(async () => {
    __gm.reply = () => 401;
    document.getElementById("editable-message-text").textContent = "";
    location.hash = "#-1001234567890_45";
    __a.worker.postMessage({
        payloads: [{
            messageId: "t1", type: "callMethod", name: "sendMessage",
            args: [{ chat: { id: "-1001234567890" }, text: "в теме 45", wasDrafted: false, replyInfo: { type: "message", replyToMsgId: 45, replyToTopId: 45 } }]
        }]
    });
    location.hash = "#-1001234567890_67";
    while (!__a.answers.some(d => d.payloads?.[0]?.messageId === "t1")) await new Promise(done => setTimeout(done, 5));
});
await a.waitForTimeout(2500);
check("Web A: a message held back in a forum's topic is not put into another topic's box", await box(), "");
check("Web A: nor into Web K's, open on that chat's main thread", await kRestored(), []);
await a.evaluate(() => {
    location.hash = "#-1001234567890_45";
});
await boxFilled();
check("Web A: and goes back into its own topic's box once that one is open", await box(), "в теме 45");
await a.evaluate(() => {
    location.hash = "#-1001234567890";
    document.getElementById("editable-message-text").textContent = "";
});

// Typing in a window of ours, a key into the settings, say: a message held back meanwhile waits, and the keyboard stays there.
await k.evaluate(() => {
    __k.restored.length = 0;
    __k.appImManager.chat.input.messageInputField.input.value = "занято";
});
await a.evaluate(() => __gm.menu.run());
await settled(a);
await a.evaluate(() => __ours().querySelector('.sheet[data-name="settings"] [data-setting="glossary"] input').focus());
await a.evaluate(async () => {
    __gm.reply = () => 401;
    __a.worker.postMessage({
        payloads: [{ messageId: "f1", type: "callMethod", name: "sendMessage", args: [{ chat: { id: "-1001234567890" }, text: "пока пишу в настройках", wasDrafted: false }] }]
    });
    while (!__a.answers.some(d => d.payloads?.[0]?.messageId === "f1")) await new Promise(done => setTimeout(done, 5));
});
await a.waitForTimeout(1500);
check("Web A: a message held back while a field of ours is typed in waits, and the field keeps the keyboard",
    [await box(), await a.evaluate(() => __ours().activeElement?.closest?.("[data-setting]")?.dataset.setting)], ["", "glossary"]);
await a.keyboard.press("Escape");
await boxFilled();
check("Web A: and goes back into the box once the window is shut", await box(), "пока пишу в настройках");
await a.evaluate(() => {
    document.getElementById("editable-message-text").textContent = "";
});
await k.evaluate(() => {
    __k.appImManager.chat.input.messageInputField.input.value = "";
});

// The other way round: what Web K holds back is Web K's own first, with Web A open on the same chat and its box empty.
await k.evaluate(async () => {
    __gm.reply = () => 401;
    __k.restored.length = 0;
    await __k.type("сначала в Web K");
    __k.appImManager.chat.input.messageInputField.input.value = "второе";
    await new Promise(done => setTimeout(done, 300));
    __k.appImManager.chat.input.messageInputField.input.value = "";
});
await k.waitForFunction(() => __k.restored.length > 0, null, { timeout: 5000 }).catch(() => { });
check("Web K: a message held back goes back into Web K's own box once it is empty", await kRestored(), ["сначала в Web K"]);
await a.waitForTimeout(1500);
check("Web K: and is never put into Web A's, open on the same chat", await box(), "");

// Web K's topics the same way.
await k.evaluate(async () => {
    __gm.reply = () => 401;
    __k.restored.length = 0;
    __k.appImManager.chat.threadId = 45;
    await __k.type("в теме Web K");
    __k.appImManager.chat.threadId = 67;
});
await k.waitForTimeout(2500);
check("Web K: a message held back in a forum's topic is not put into another topic's box", await kRestored(), []);
check("Web K: nor into Web A's, open on that chat's main thread", await box(), "");
await k.evaluate(() => {
    __k.appImManager.chat.threadId = 45;
});
await k.waitForFunction(() => __k.restored.length > 0, null, { timeout: 5000 }).catch(() => { });
check("Web K: and goes back into its own topic's box once that one is open", await kRestored(), ["в теме Web K"]);
await k.evaluate(() => {
    __k.appImManager.chat.threadId = undefined;
});

// A card left open under the windows that come next: Escape takes the windows first, the one opened last first, then the card.
await a.evaluate(() => {
    __gm.reply = () => "[ru] who is coming on saturday?";
});
await a.click(".Message[data-message-id='4401']", { button: "right" });
await a.waitForSelector("#portals .ai-translate-item", { timeout: 5000 });
await a.click("#portals .ai-translate-item");
await waitOurs(a, ".card .text", "who is coming on saturday?");

// The report from Web A, once the worker has said who the person is.
await a.evaluate(relay => {
    __a.worker.postMessage({
        feed: { payloads: [{ type: "updates", updates: [{ "@type": "updateCurrentUser", currentUser: { id: "4242", firstName: "Mozumi" }, currentUserFullInfo: {} }] }] }
    });
    __gm.routes[relay] = options => {
        __gm.relayed = JSON.parse(options.data);
        return [200, ""];
    };
}, RELAY);
await watchMotion(a, "settings", "open");
await a.evaluate(() => __gm.menu.run());
check("Web A: the settings page comes as Web A's modals do: it fades in .15s and comes down 1rem in .2s", await motion(a), { settings: A_IN });
check("Web A: as wide as Vencord's plugin modal, 680px", await widthOf(a, "settings"), 680);
await panelVerdicts(a, "Web A");
await watchMotion(a, "feedback", "open");
await clickOurs(a, '.sheet[data-name="settings"] .head .link:last-child');
check("Web A: the feedback form comes over it as one modal over another: it moves, the settings stay", await motion(a), { settings: STILL, feedback: A_IN });
check("Web A: as wide as Discord's default modal, 480px", await widthOf(a, "feedback"), 480);
await fillOurs(a, `${form} input[name="subject"]`, "Ошибка в Web A");
await fillOurs(a, `${form} textarea[name="message"]`, "Перевод не пришёл");
await clickOurs(a, `${form} .button.primary`);
await waitOurs(a, `${form} .result`, "Sent. Thank you.");
check("Web A: the report names the Telegram user and the client, then the build: the plugin's version, the core's commit and the counter",
    await a.evaluate(() => [__gm.relayed.telegram, __gm.relayed.build]), ["Mozumi (4242)\nWeb A", `${coreVersion()} (${coreCommit()}-${buildCounter().counter})`]);

await watchMotion(a, "feedback", "closing");
await watchLeaving(a, "feedback");
await settled(a);
const shutBeforeFeedback = await chatShut(a);
await a.keyboard.press("Escape");
check("Web A: Escape sends it off as Web A's modals go: it fades in .15s and goes on down 1rem in .2s", await motion(a), { settings: STILL, "feedback, shutting": A_OUT });
check("Web A: and it is gone once 350ms are over, as Web A keeps a modal that shuts", await leftAfter(a, 350), true);
await a.keyboard.press("Escape");
check("Web A: Escape shuts the settings after it, and Web A heard neither, so the chat behind them stays open",
    [await ours(a, ".sheet"), await chatShut(a) - shutBeforeFeedback], [[], 0]);
check("Web A: the card opened before them is still open under them", (await ours(a, ".card")).length, 1);
await a.keyboard.press("Escape");
check("Web A: and the next Escape shuts it, still without reaching Web A", [await ours(a, ".card"), await chatShut(a) - shutBeforeFeedback], [[], 0]);
await a.keyboard.press("Escape");
check("Web A: with nothing of ours open, Escape is Web A's own again", await chatShut(a) - shutBeforeFeedback, 1);

await settled(a);
await watchMotion(a, "chat", "open");
await a.click(".ai-translate-button");
check("Web A: the panel comes the same way", await motion(a), { chat: A_IN });
check("Web A: as wide as Discord's default modal, 480px", await widthOf(a, "chat"), 480);
await watchMotion(a, "settings", "open");
await clickOurs(a, '.sheet[data-name="chat"] .button');
check("Web A: and goes on down as the settings page comes down in its place, as one modal gives way to another",
    await motion(a), { "chat, shutting": A_OUT, settings: A_IN });
await a.keyboard.press("Escape");

await settled(a);
await a.evaluate(() => document.body.classList.add("no-page-transitions"));
await watchMotion(a, "settings", "open");
await a.evaluate(() => __gm.menu.run());
check("Web A: with page transitions off, a window fades in where it stands", await motion(a), { settings: A_FADE });
await a.keyboard.press("Escape");
await settled(a);
await a.evaluate(() => document.body.classList.remove("no-page-transitions"));

await a.emulateMedia({ reducedMotion: "reduce" });
await watchMotion(a, "settings", "open");
await a.evaluate(() => __gm.menu.run());
check("Web A: with the system asking for less motion, a window fades and does not move", await motion(a), { settings: A_FADE });
await a.keyboard.press("Escape");
await settled(a);
await a.emulateMedia({ reducedMotion: null });

await a.setViewportSize({ width: 400, height: 720 });
await a.evaluate(() => __gm.menu.run());
await clickOurs(a, '.sheet[data-name="settings"] .head .link:last-child');
check("Web A: on a narrow screen, the wide window and the narrow one both leave 16px a side",
    [await widthOf(a, "settings"), await widthOf(a, "feedback")], [368, 368]);

// --- a script that lands after Web A made its worker

const late = await browser.newContext();
await late.route("https://web.telegram.org/**", async route => {
    const file = FILES[new URL(route.request().url()).pathname];
    if (!file) return route.fulfill({ status: 404, body: "" });
    await route.fulfill({ status: 200, contentType: file[1], body: await readFile(join(ROOT, "test", file[0])) });
});
const lateA = await late.newPage();
await lateA.goto("https://web.telegram.org/a/");
await lateA.waitForFunction(() => window.__a);
// Only once the page has made its worker, as a slow manager can put a script in.
await lateA.addScriptTag({ content: `${manager(SETTINGS)}\n${script}` });
await lateA.waitForSelector(".message-input-wrapper .ai-translate-button", { timeout: 5000 });

const lateButton = () => lateA.evaluate(() => {
    const button = __shadow(document.querySelector(".ai-translate-button")).querySelector("button");
    return [button.classList.contains("on"), button.title];
});
check("Web A, the script late: until a call crosses its hook, the button of a chat that is on is not coloured, and says why",
    await lateButton(), [false, "AI Translate isn't working in this tab, so messages go as typed. Reload the page."]);
await lateA.evaluate(() => __gm.menu.run());
await clickOurs(lateA, ".logs .button");
check("Web A, the script late: and the log says why",
    (await ours(lateA, '.sheet[data-name="logs"] .log'))[0]?.includes("Web A: no call to Telegram's worker has crossed the script's hook"), true);
check("Web A: the Logs window shows the core's own lines, each with its time in UTC",
    /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d UTC {2}(info |ERROR) {2}/.test((await ours(lateA, '.sheet[data-name="logs"] .log'))[0] ?? ""), true);
await lateA.keyboard.press("Escape");
await lateA.keyboard.press("Escape");

await lateA.evaluate(() => {
    __gm.reply = () => "[ru] see you on saturday";
    __a.worker.postMessage({
        payloads: [{ messageId: "l1", type: "callMethod", name: "sendMessage", args: [{ chat: { id: "-1001234567890" }, text: "до субботы", wasDrafted: false }] }]
    });
});
await lateA.waitForFunction(() => __a.echoes.length >= 1, null, { timeout: 5000 }).catch(() => { });
check("Web A, the script late: the worker made before it is still caught on its next call, and the message goes translated",
    await lateA.evaluate(() => __a.echoes.map(e => e.payloads[0].args[0].text)), ["see you on saturday"]);
await lateA.waitForFunction(() => __shadow(document.querySelector(".ai-translate-button")).querySelector("button.on"), null, { timeout: 3000 }).catch(() => { });
check("Web A, the script late: and from then on the button is coloured as usual", (await lateButton())[0], true);
await late.close();

// --- a fresh install, with no key yet

const bare = await browser.newContext();
await bare.route("https://web.telegram.org/**", async route => {
    const file = FILES[new URL(route.request().url()).pathname];
    if (!file) return route.fulfill({ status: 404, body: "" });
    await route.fulfill({ status: 200, contentType: file[1], body: await readFile(join(ROOT, "test", file[0])) });
});
// Before the script, or its timers would be the real ones.
await bare.clock.install();
await bare.addInitScript({ content: `${manager({ ...SETTINGS, groqApiKey: "" })}\n${script}` });

for (const [name, path, ready] of [["Web K", "/k/", "__k"], ["Web A", "/a/", "__a"]]) {
    const page = await bare.newPage();
    await page.goto(`https://web.telegram.org${path}`);
    await page.waitForFunction(ready => window[ready], ready);
    await bare.clock.runFor(120_000);
    check(`${name}: a page loaded with no key shows no notice, even after its timers have run`, await page.evaluate(() => __gm.toasts), []);
    await page.close();
}

const noKey = await bare.newPage();
await noKey.goto("https://web.telegram.org/k/");
await noKey.waitForFunction(() => window.__k);
await noKey.evaluate(() => __k.type("привет"));
await bare.clock.runFor(1000);
check("Web K: with no key, sending in a chat that is on is what says so",
    await waitOurs(noKey, ".toast.bad", "AI Translate: No API key set for Groq. Open the plugin settings"), true);
await bare.close();

await browser.close();
done();
