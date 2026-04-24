/**
 * ECOM Sync — Background Service Worker
 * Handles cross-origin fetch to Apps Script on behalf of the sidebar.
 * Background service workers are NOT subject to CORS restrictions
 * as long as host_permissions covers the target URL.
 */

'use strict';

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type !== 'ECOM_FETCH_APPS_SCRIPT') return false;

  fetch(msg.url, {
    method: 'POST',
    headers: {
      'Content-Type':  'application/json',
      'X-ECOM-Secret': msg.secret,
    },
    body: JSON.stringify(msg.payload),
    redirect: 'follow',
  })
    .then(r => r.json())
    .then(data  => sendResponse({ ok: true,  data }))
    .catch(err  => sendResponse({ ok: false, error: err.message }));

  return true; // Keep the message channel open for the async response
});
