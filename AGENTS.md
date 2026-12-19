# AI Translate for Telegram: Codex guidance

- Start with [CLAUDE.md](CLAUDE.md), the existing project guide. This is a userscript for Telegram Web A and Web K, not Telegram Desktop or Reform.
- The translation core is a pinned `ai-translate/` submodule. Do not copy it or duplicate prompt rules here. Changes to shared behavior or strings belong upstream and need upstream checks before moving the pin.
- Keep user-visible strings in the shared locale table and README translations aligned across supported languages. Preserve the project's established naming.
- Conversation context is off by default. Keep provider keys separate from ordinary settings, and do not put conversation text or real keys in test fixtures.
- For code or build changes, use the repository's `npm run build` and `npm test` as applicable. Read the existing version and counter rules before touching `dist/`; a documentation task does not authorize an update for installed users.
