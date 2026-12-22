// ==UserScript==
// @name            AI Translate
// @description     Unofficial. Translates your messages on Telegram Web before they are sent, and other people's when you ask, with an AI provider and your own API key
// @version         0.3.0a.25
// @author          mozumidesu
// @namespace       https://github.com/mozumidesu/ai-translate-telegram
// @homepageURL     https://github.com/mozumidesu/ai-translate-telegram
// @supportURL      https://github.com/mozumidesu/ai-translate-telegram/issues
// @icon            data:image/svg+xml;base64,PHN2ZyB2aWV3Qm94PSIwIDAgMTIwIDEyMCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48ZGVmcz48bGluZWFyR3JhZGllbnQgaWQ9ImciIHgxPSIwIiB5MT0iMCIgeDI9IjEiIHkyPSIxIj48c3RvcCBvZmZzZXQ9IjAiIHN0b3AtY29sb3I9IiNDNEI1RkQiLz48c3RvcCBvZmZzZXQ9Ii40NSIgc3RvcC1jb2xvcj0iI0E3OEJGQSIvPjxzdG9wIG9mZnNldD0iMSIgc3RvcC1jb2xvcj0iIzdDNUNGMCIvPjwvbGluZWFyR3JhZGllbnQ+PC9kZWZzPjxyZWN0IHg9IjQiIHk9IjQiIHdpZHRoPSIxMTIiIGhlaWdodD0iMTEyIiByeD0iMzAiIGZpbGw9InVybCgjZykiLz48c3ZnIHg9IjI5IiB5PSIyOSIgd2lkdGg9IjYyIiBoZWlnaHQ9IjYyIiB2aWV3Qm94PSIwIDk2IDk2MCA5NjAiPjxwYXRoIGZpbGw9IiNGRkZGRkYiIGQ9Im00NzUgOTc2IDE4MS00ODBoODJsMTg2IDQ4MGgtODdsLTQxLTEyNkg2MDRsLTQ3IDEyNmgtODJabTE1MS0xOTZoMTQybC03MC0xOTRoLTJsLTcwIDE5NFptLTQ2NiA3Ni01NS01NSAyMDQtMjA0cS0zOC00NC02Ny41LTg4LjVUMTkwIDQxNmg4N3ExNyAzMyAzNy41IDYyLjVUMzYxIDUzOXE0NS00NyA3NS05Ny41VDQ4NyAzMzZINDB2LTgwaDI4MHYtODBoODB2ODBoMjgwdjgwSDU2N3EtMjIgNjktNTguNSAxMzUuNVQ0MTkgNTk4bDk4IDk5LTMwIDgxLTEyNy0xMjItMjAwIDIwMFoiLz48L3N2Zz48L3N2Zz4=
// @updateURL       https://raw.githubusercontent.com/mozumidesu/ai-translate-telegram/main/dist/ai-translate.meta.js
// @downloadURL     https://raw.githubusercontent.com/mozumidesu/ai-translate-telegram/main/dist/ai-translate.user.js
// @license         GPL-3.0-or-later
// @match           https://web.telegram.org/a/*
// @match           https://web.telegram.org/k/*
// @grant           GM_xmlhttpRequest
// @grant           GM_getValue
// @grant           GM_setValue
// @grant           GM_addValueChangeListener
// @grant           GM_registerMenuCommand
// @grant           unsafeWindow
// @run-at          document-start
// @noframes
// @compatible      chrome Chrome + Tampermonkey or Violentmonkey
// @compatible      firefox Firefox + Tampermonkey
// @compatible      edge Edge + Tampermonkey or Violentmonkey
// ==/UserScript==

// AI Translate for Telegram: web.telegram.org/a/ and web.telegram.org/k/.
// Keys and settings stay in your userscript manager's storage; requests go
// out through the manager to the AI provider you chose.
//
// Source, in full, and the licence: https://github.com/mozumidesu/ai-translate-telegram
