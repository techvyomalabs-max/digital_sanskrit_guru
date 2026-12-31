# Related links and AI Overview for storefront search

The navbar still searches the local catalogue. Enter and **View all** preserve the original query. A submitted search can also show **On other Vyoma sites** and a separate, collapsible AI Overview. When autocomplete has no local matches, a search action appears beside **Browse All Categories**. Selecting an individual suggestion still opens it directly.

## Enable on staging

| Feature | Frontend build variable | Backend environment |
| --- | --- | --- |
| Related links only | `VITE_RELATED_SEARCH_ENABLED=true`, leave the AI flag unset | Set `VYOMA_RELATED_SEARCH_TOKEN` to a server client permitted to search the public DSG, Sanskrit From Home and Vyoma.org catalogues. |
| Related links and AI Overview | `VITE_SEARCH_OVERVIEW_ENABLED=true` | Set `VYOMA_SEARCH_OVERVIEW_TOKEN` for the DSG search overview endpoint. The catalogue lookup uses `VYOMA_RELATED_SEARCH_TOKEN` if present and falls back to the overview token. A DSG-only token cannot retrieve the other sites. |
| Neither | Leave both flags unset | Remove unused tokens and restart the backend. |

1. Deploy the search service with `POST /v1/search` supporting `mode: "related"` and `POST /v1/search/overview` supporting exact-title navigation. Confirm the partner catalogues and DSG 2.0 products are current before testing citations.
2. Configure the DSG Express backend with the server credentials above. Use clients allowed to call the service without a browser Origin. Never put a credential in a Vite variable.
3. Set the chosen frontend flag at build time. Point the existing `VITE_API_BASE_URL` or same-origin `/api` proxy to the updated DSG backend. Rebuild. The floating chat setting is independent.
4. To roll back to local search, rebuild with both flags unset. Remove both server tokens and restart the backend to stop outgoing calls immediately.

## Request and fallback behaviour

The storefront proxy sends `{platform_id: "dsg", query}` to `/v1/search/overview`.
On a ready response it maps `overview` to the storefront's `message` and
validates the accompanying sources. An exact title, a response with no
usable citation or a failed lookup yields HTTP 204. The proxy never retries
through general chat. A generated overview can use model quota.

- The browser submits the original query to `/api/search/related` independently of the product list and `/api/search/overview`. The related lookup requests up to two public matches, one per partner when both qualify. A blank result or lookup failure hides only that section. The links remain usable if there are no matching products or if an AI answer is slow, missing, uncited or stale.
- The overview uses only its own citations. DSG product links must match the public catalogue loaded by the page and stay on the current storefront. The browser suppresses duplicate partner links already shown as citations. Other approved Vyoma sites open in a new tab.
- Both backend routes fix the platform to `dsg` and forward no visitor credentials, history, page URL or session identifier. Common account, order, contact and payment patterns are excluded on both sides. The checks are heuristic. Do not enter sensitive information in search.
- Both requests have independent IP limits and deadlines. The backend allows four seconds for related titles and twelve seconds for the assistant. Changing the sort or department does not repeat either lookup. A department filter hides both panels until the shopper returns to **All**.
- Local spelling correction and transliteration still drive product matches. UI labels support English, Hindi, Sanskrit, Kannada, Tamil and Telugu. The assistant determines its answer language and may fall back to English.

## Reproduce

Run `node --test backend/tests/searchOverview.test.js` for credential-free tests and `npm test --prefix backend` for the full suite. Build each mode in the table with `npm run build`.

| Action | Expected result |
| --- | --- |
| Paste `Bhagavad Gita - Flipbook - Digital Sanskrit Guru` into search. | Keep product results. The overview route returns 204 without calling chat. |
| Submit `ನನಗೆ ಇಂಗ್ಲಿಷ್‌ನಲ್ಲಿ ಸಂಸ್ಕೃತ ಕಲಿಯಬೇಕು` against a catalogue with English-taught courses. | The overview is in Kannada and links to eligible SFH courses. With the overview off, partner links remain available if configured. |
| With links alone enabled, search for a known SFH course or Vyoma programme absent from DSG. Try `Gita class` and `annual reports` where indexed. | The relevant site opens from **On other Vyoma sites**. The page can report zero DSG products. No chat request occurs. |
| Use a fixture with a matching course and event, no local matches and the AI endpoint blocked. | Both links appear independently of the answer. Repeat with AI returning no citations or a withdrawn product. |
| Block only the related endpoint, then try a query with no matches on any site. | Local search and a valid cited overview still work. No empty partner panel or generic homepage links appear. |
| Type `ಗೀತಾ`, pause, then select **View all**. Repeat with Enter, `गीता की पुस्तक`, `கீதை`, `గీత` and `Gītā`. | No remote lookup while typing. Both submission paths preserve the original text. Check each destination against its title and format. |
| Compare `Bhagavad Gita flipbook` and `Bhagavad Gita web audio`. | The cited products open the correct editions. |
| Search for `gita`, change department, try all five sorts and choose **All**. Try `gitta` and choose the original spelling. | Counts, ordering, spelling override and URL parameters remain under the local controls. |
| Submit `my orders` or `reader@example.org`. Throttle a public search, submit a different query, then clear it. | Neither request runs for excluded queries. A late response cannot replace newer results. |
