# AI Overview for storefront search

The navbar and the results page continue to use the local catalogue. Submitting a search, selecting **View all**, or opening a results URL can also show a collapsible answer above the normal results. If no local suggestion matches, **Try AI Overview** appears beside **Browse All Categories**. Selecting an individual suggestion still opens its destination directly.

## Enable on staging

1. Deploy the Express route and configure `VYOMA_SEARCH_OVERVIEW_TOKEN` in the **backend** environment. Use a dedicated server client allowed to call the assistant for `dsg` without a browser Origin. Limit it to the public sites needed for suggestions. Never put this credential in a Vite variable.
2. Confirm the assistant has indexed the published DSG 2.0 products. The required endpoint is `POST /v1/chat`. The optional `POST /v1/search` adds up to two links from other permitted Vyoma sites. These links appear separately and cannot substantiate the answer.
3. Set `VITE_SEARCH_OVERVIEW_ENABLED=true` at frontend build time. Point the existing `VITE_API_BASE_URL` or same-origin `/api` proxy to the updated DSG backend. The floating chat setting is independent.
4. Rebuild, then verify the cases below. The default build makes no overview requests. Remove the server token and restart the backend to stop assistant calls immediately. Rebuild with the frontend flag unset to remove the UI.

## Request and fallback behaviour

- The browser posts only the submitted query to `/api/search/overview` once the catalogue loads. The backend fixes the platform to `dsg` and sends no visitor credentials, history, page URL or session identifier. Common account, order, contact and payment patterns are excluded on both sides. These checks are heuristic. Do not enter sensitive details in search.
- The original wording goes to the assistant. Local spelling correction and transliteration still drive the product list. The panel has English, Hindi, Sanskrit, Kannada, Tamil and Telugu labels. The assistant determines the reply language and may fall back to English. A localized label does not guarantee a translation.
- Only cited answers are shown. Product links must match the catalogue loaded by the page. They stay on the current storefront, including on preview deployments. Other approved Vyoma sites open in a new tab.
- The backend limits overview requests by IP and waits up to 12 seconds for the answer and 1.8 seconds for the parallel catalogue lookup. An unavailable, late, unsupported or uncited answer leaves the local results in place. A category filter hides the general answer. Returning to **All** restores it.

## Reproduce

Run `node --test backend/tests/searchOverview.test.js` for credential-free tests. Run `npm test --prefix backend` for the full suite and `VITE_SEARCH_OVERVIEW_ENABLED=true npm run build` for the enabled build.

| Action | Expected result |
| --- | --- |
| Type `ಗೀತಾ`, pause, then select **View all**. Repeat with Enter. | Local suggestions require no overview request. Both submissions keep `ಗೀತಾ` in the query. The native language banner and product matches remain. |
| Try `गीता की पुस्तक`, `கீதை`, `గీత` and `Gītā`. | Inspect the request body for the original text. For a cited answer, check the language, the source title and its destination. |
| Search for `Bhagavad Gita flipbook` and then `Bhagavad Gita web audio`. | Check the linked edition against the catalogue. A flipbook link should never take the visitor to the audio listing. |
| Search for `gita`, change department, try each of the five sorts, then choose **All**. | Product count, order, URL parameters and department remain under the local search controls. No extra overview request occurs. |
| Search for `gitta` and choose the original spelling. Highlight an autocomplete suggestion with the arrow keys and press Enter. | The spelling override works. A selected suggestion opens directly. |
| Submit `my orders` or `reader@example.org`. | No overview request. Regular search and help pages remain available. |
| Throttle the first search, submit a different query, then clear the search. Block the overview endpoint and repeat. | No stale answer appears. Product cards, filters, sort and the empty state still work. |
