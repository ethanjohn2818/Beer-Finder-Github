// "Cookie settings" for the static pages (blog, beer/hop/brewery pages,
// privacy, terms). The home page has the same function in script.js.
//
// The consent banner itself is Google's certified consent tool, served by the
// AdSense script once a GDPR message is published in AdSense > Privacy &
// messaging. This reopens it; if Google's tool hasn't loaded (message not
// published yet, or an ad/privacy blocker), it says so instead of silently
// doing nothing.
function openCookieSettings() {
    var shown = false;
    function show() {
        if (!shown && window.googlefc && typeof window.googlefc.showRevocationMessage === "function") {
            shown = true;
            window.googlefc.showRevocationMessage();
        }
    }
    window.googlefc = window.googlefc || {};
    window.googlefc.callbackQueue = window.googlefc.callbackQueue || [];
    window.googlefc.callbackQueue.push({ CONSENT_API_READY: show });
    try { show(); } catch (e) {}
    setTimeout(function () {
        if (!shown) {
            alert("Google's cookie settings didn't load, possibly because an ad or privacy blocker is on.\n\n" +
                "You can still turn off personalised ads at google.com/settings/ads, " +
                "or clear this site's cookies in your browser settings.");
        }
    }, 2500);
}
