'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { type ConsentChoice, updateGoogleConsent } from '@/lib/analytics';
import { stopHomepageAnalytics, updateHomepageAnalyticsConsent } from '@/lib/homepage-analytics';

const EEA_COUNTRIES = new Set([
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'EL', 'GR',
  'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI',
  'ES', 'SE', 'IS', 'LI', 'NO', 'GB',
]);

function rememberPresetTestConsent(choice: ConsentChoice) {
  document.cookie = `preset_test_consent=${choice}; Path=/; SameSite=Lax; Secure; Max-Age=7776000`;
}

export default function ConsentBanner() {
  const pathname = usePathname();
  const [show, setShow] = useState(false);
  const [isEEA, setIsEEA] = useState(false);

  useEffect(() => {
    if (pathname !== '/') stopHomepageAnalytics();
  }, [pathname]);

  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = localStorage.getItem('consent_choice');
    } catch {}
    if (stored === 'accepted' || stored === 'rejected') {
      rememberPresetTestConsent(stored);
      updateHomepageAnalyticsConsent(stored);
      return;
    }

    let cancelled = false;

    // 1) Try Consent Mode defaults first
    const tryShowFromConsent = () => {
      try {
        type ConsentDefault = { analytics_storage?: string };
        type ConsentArgs = { default?: ConsentDefault };
        type ConsentObj = { args?: ConsentArgs };
        type GoogleTagData = { consent?: ConsentObj };
        const gtd = (window as unknown as { google_tag_data?: GoogleTagData }).google_tag_data;
        const denied = gtd?.consent?.args?.default?.analytics_storage === 'denied';
        if (denied) {
          setIsEEA(true);
          setShow(true);
          return true;
        }
      } catch {}
      return false;
    };

    if (tryShowFromConsent()) return;

    // 2) Short retry to allow GA script to init
    const retry = setTimeout(() => {
      if (cancelled) return;
      if (tryShowFromConsent()) return;

      // 3) Fallback: use Cloudflare Pages Function
      // Skip geo fetch in local/dev to avoid noisy 500s when function isn't available
      if (
        process.env.NODE_ENV !== 'production' ||
        (typeof window !== 'undefined' && ['localhost', '127.0.0.1', '::1'].includes(window.location.hostname))
      ) {
        setIsEEA(false);
        setShow(false);
        window.__enableTikTokPixel?.();
        return;
      }
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 1500);
      fetch('/geo', { signal: controller.signal, cache: 'no-store' })
        .then(async (res) => {
          if (!res.ok) throw new Error('geo failed');
          const data = await res.json();
          const country = String(data.country || '').toUpperCase();
          // Cloudflare can report XX (unknown) or T1 (Tor); neither proves consent is unnecessary.
          if (!/^[A-Z]{2}$/.test(country) || country === 'XX') {
            throw new Error('geo returned an unresolved country');
          }
          const inEEA = EEA_COUNTRIES.has(country);
          setIsEEA(inEEA);
          setShow(inEEA);
          if (!inEEA) {
            window.__enableTikTokPixel?.();
            updateHomepageAnalyticsConsent('outside-consent-region');
          }
        })
        .catch(() => {
          setIsEEA(false);
          setShow(false);
        })
        .finally(() => clearTimeout(timeout));
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(retry);
    };
  }, []);

  const applyConsentChoice = (choice: ConsentChoice) => {
    try { localStorage.setItem('consent_choice', choice); } catch {}
    rememberPresetTestConsent(choice);
    // Queue consent first so the handoff listener requests IDs under the new choice.
    updateGoogleConsent(choice);
    updateHomepageAnalyticsConsent(choice);
    window.dispatchEvent(new Event('consent-choice-changed'));
    if (choice === 'accepted') {
      window.__grantTikTokConsent?.(true);
    } else {
      window.__revokeTikTokConsent?.();
    }
    setShow(false);
  };

  if (!show || !isEEA) return null;

  return (
    <div className="fixed inset-x-0 bottom-0 z-50">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 pb-6">
        <div className="rounded-xl bg-white/95 dark:bg-gray-900/95 backdrop-blur shadow-lg border border-gray-200 dark:border-gray-700 p-4 sm:p-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <p className="text-sm text-gray-700 dark:text-gray-300">
              We use cookies to improve your experience, measure performance, and for marketing. You can accept or reject optional cookies.
            </p>
            <div className="flex gap-3 justify-end">
              <button
                className="px-4 py-2 rounded-md border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800"
                onClick={() => applyConsentChoice('rejected')}
              >
                Reject optional
              </button>
              <button
                className="px-4 py-2 rounded-md bg-primary text-on-primary hover:bg-primary/90"
                onClick={() => applyConsentChoice('accepted')}
              >
                Accept all
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
