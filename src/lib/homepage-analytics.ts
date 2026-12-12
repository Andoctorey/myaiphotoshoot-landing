import type { ConsentChoice } from './analytics';

const BEACON_ID = 'homepage-cloudflare-analytics';
const BEACON_URL = 'https://static.cloudflareinsights.com/beacon.min.js';
const SITE_TOKEN = 'f7b46686e0a041b58d8421f067208654';

type HomepageAnalyticsConsent = ConsentChoice | 'outside-consent-region';

let analyticsConsent: HomepageAnalyticsConsent = 'rejected';
let homepageVisitEnded = false;

function canReportHomepage() {
  if (homepageVisitEnded || analyticsConsent === 'rejected' || window.location.origin !== 'https://myaiphotoshoot.com' ||
      window.location.pathname !== '/') return false;

  try {
    const stored = window.localStorage.getItem('consent_choice');
    return stored === 'accepted' || (analyticsConsent === 'outside-consent-region' && stored !== 'rejected');
  } catch {
    return analyticsConsent === 'outside-consent-region';
  }
}

export function stopHomepageAnalytics() {
  // A later client-side return still shares the first document's performance entries.
  homepageVisitEnded = true;
}

export function updateHomepageAnalyticsConsent(consent: HomepageAnalyticsConsent) {
  analyticsConsent = consent;
  if (!canReportHomepage() || '__cfBeacon' in window) return;

  // A client-side return from another page would reuse that page's navigation timings.
  const navigation = window.performance.getEntriesByType?.('navigation')[0];
  if (!navigation || new URL(navigation.name).pathname !== '/') return;

  const config = { token: SITE_TOKEN, spa: false };
  // The untagged beacon module reads this global at startup and before sending.
  // Recheck the current page and consent even after the module starts.
  Object.defineProperty(window, '__cfBeacon', {
    get: () => canReportHomepage() ? config : undefined,
  });

  const script = document.createElement('script');
  script.id = BEACON_ID;
  script.type = 'module';
  script.src = BEACON_URL;
  document.head.appendChild(script);
}
