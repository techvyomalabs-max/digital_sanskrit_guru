# Public DSG change notifications

[Chatbot review #43](https://github.com/Vyoma-Linguistic-Labs-Foundation/vyoma-cross-platform-ai-chatbot/pull/43) owns the receiver and public catalogue. This publisher is off by default. No service, scheduler or migration is automatically installed.

Watch `products` after MongoDB commits, including option, visibility, price, stock and deletion changes. Ignore updates limited to view and review counters. The assistant rechecks the complete public list, independent count and published options. A purpose-specific proof lets its reads bypass the application cache without exposing additional fields. The storefront backend needs the same flag and key. Redact `X-Vyoma-Catalogue-Read` from logs, use HTTPS and preserve `X-Vyoma-Catalogue-Fresh` through proxies. Rotate the key if exposed. Ordinary requests retain the existing cache.

## After separate release approval

Use a supervised process with Node 20+ from the `backend` directory and the project dependencies installed. Run `node scripts/watch-public-changes.mjs` with the following settings injected by the service manager.

* Set `VYOMA_CHATBOT_REALTIME_PUBLIC_CONTENT=true` to opt in.
* Set `VYOMA_CHATBOT_CHANGE_ORIGIN` to the bare HTTPS origin of the separate receiver.
* Use a random server-only `VYOMA_CHATBOT_CHANGE_KEY` of at least 32 characters, shared only with the chatbot’s `VYOMA_CHATBOT_CHANGE_KEY_DSG` for this environment.
* Set `VYOMA_CHATBOT_SOURCE_MONGO_URI` to a dedicated read-only replica-set connection with `find` and `changeStream` on the named collections. Never place this or the key in the browser.

The relay signs a random event ID and retries with backoff until HTTP 202. It sends no source record, media, visitor data or credentials. The watcher coalesces edits every second. Restart on stream failure. The pending bit is in memory. A startup refresh and independent chatbot polling cover the gap after a crash. A standalone MongoDB server needs polling. No AI provider runs in this process.

To pause, stop the relay and unset the flag on any enabled process.

## Verification

From `backend`, run `node --test tests/{productListQuery,productOptions,productPricing,productVisibility,cacheStaleWhileRevalidate,publicCatalogueRead}.test.js scripts/notify-public-change.test.mjs` in Bash or zsh. All 48 tests passed. A temporary MongoDB replica set also verified product edits, ignored counters and deletion.
