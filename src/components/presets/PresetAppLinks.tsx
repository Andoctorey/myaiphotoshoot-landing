'use client';

import { useEffect, useRef, useState } from 'react';
import { DevicePhoneMobileIcon } from '@heroicons/react/24/outline';
import { QRCodeSVG } from 'qrcode.react';
import { withCurrentAttribution } from '@/lib/analytics';
import { LANDING_HANDOFF_UPDATED } from '@/lib/landing-handoff';
import {
  buildNativeAppOpenUrl,
  buildPresetGooglePlayUrl,
  buildPresetNativeAppUrl,
  mobileAppPlatform,
} from '@/lib/app-links';
import { usePresetExperiment } from './PresetExperiment';
import { ButtonSpinner } from '@/components/ui/LoadingSpinner';
import { StoreIcon } from '@/components/ui/PlatformIcons';
import { usePageAndroidInstallLink } from '@/components/layout/AndroidInstallLink';

type Props = {
  presetId: string;
  label: string;
  pagePath: string;
  openOnPhoneLabel: string;
  scanTitle: string;
  scanDescription: string;
  installHint: string;
  closeLabel: string;
};

export default function PresetAppLinks({
  presetId, label, pagePath, openOnPhoneLabel, scanTitle, scanDescription, installHint, closeLabel,
}: Props) {
  const context = usePresetExperiment();
  const [platform, setPlatform] = useState<'ios' | 'android' | null | undefined>(undefined);
  const [link, setLink] = useState<{ source: string; locale: string; url: string; playUrl: string }>();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const appUrl = context?.appUrl;
  const locale = context?.locale;
  const resolved = context?.resolved;
  usePageAndroidInstallLink(
    pagePath,
    appUrl ? buildPresetGooglePlayUrl(appUrl) : undefined,
    !resolved || context?.pending,
    context?.trackClick,
  );

  useEffect(() => {
    setPlatform(mobileAppPlatform(navigator.userAgent, navigator.maxTouchPoints));
  }, []);

  useEffect(() => {
    if (!resolved || !appUrl || !locale) { setLink(undefined); return; }
    const update = () => {
      setLink({
        source: appUrl,
        locale,
        url: withCurrentAttribution(buildPresetNativeAppUrl(appUrl, locale)),
        playUrl: withCurrentAttribution(buildPresetGooglePlayUrl(appUrl)),
      });
    };
    update();
    window.addEventListener(LANDING_HANDOFF_UPDATED, update);
    window.addEventListener('consent-choice-changed', update);
    return () => {
      window.removeEventListener(LANDING_HANDOFF_UPDATED, update);
      window.removeEventListener('consent-choice-changed', update);
    };
  }, [appUrl, locale, resolved]);

  const pending = !resolved || context?.pending || !link || link.source !== appUrl || link.locale !== locale;
  useEffect(() => {
    if (pending && dialogRef.current?.open) dialogRef.current.close();
  }, [pending]);

  if (platform === undefined) return null;
  if (platform === null) return (
    <>
      <button
        type="button"
        disabled={pending}
        aria-busy={pending || undefined}
        className="inline-flex min-h-14 w-full shrink-0 items-center justify-center gap-2 rounded-full border border-primary/40 bg-primary/5 px-6 py-3 text-center text-base font-semibold text-primary transition hover:border-primary hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary disabled:cursor-wait disabled:opacity-60"
        onClick={() => {
          if (pending) return;
          dialogRef.current?.showModal();
          context?.trackClick();
          window.gtag?.('event', 'preset_app_qr_open', { preset_id: presetId, client_platform: 'desktop' });
        }}
      >
        {pending ? <ButtonSpinner variant="primary" className="h-5 w-5 shrink-0 border-current border-t-transparent motion-reduce:animate-none" /> : <DevicePhoneMobileIcon className="h-5 w-5 shrink-0" aria-hidden="true" />}
        {openOnPhoneLabel}
      </button>
      <dialog
        ref={dialogRef}
        aria-labelledby="preset-qr-title"
        aria-describedby="preset-qr-description preset-qr-hint"
        className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-sm overflow-y-auto rounded-3xl bg-white p-6 text-center text-gray-950 shadow-2xl backdrop:bg-gray-950/70 dark:bg-gray-900 dark:text-white"
      >
        <h2 id="preset-qr-title" className="text-xl font-semibold">{scanTitle}</h2>
        <p id="preset-qr-description" className="mt-2 text-sm leading-6 text-gray-600 dark:text-gray-300">{scanDescription}</p>
        {!pending && link && (
          <div className="mx-auto mt-5 w-fit max-w-full rounded-xl bg-white p-2">
            <QRCodeSVG value={link.url} size={256} marginSize={4} level="M" className="h-auto max-w-full" aria-hidden="true" />
          </div>
        )}
        <p id="preset-qr-hint" className="mt-3 text-xs leading-5 text-gray-500 dark:text-gray-400">{installHint}</p>
        <button
          type="button"
          className="mt-5 rounded-full px-5 py-2 text-sm font-semibold text-primary hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          onClick={() => dialogRef.current?.close()}
        >
          {closeLabel}
        </button>
      </dialog>
    </>
  );
  return (
    <a
      href={pending || !link ? undefined : buildNativeAppOpenUrl(link.url, platform, link.playUrl)}
      target={platform === 'android' ? '_blank' : undefined}
      rel={platform === 'android' ? 'noopener noreferrer' : undefined}
      aria-disabled={pending || undefined}
      aria-busy={pending || undefined}
      className={`inline-flex min-h-14 w-full shrink-0 items-center justify-center gap-2 rounded-full border border-primary/40 bg-primary/5 px-6 py-3 text-center text-base font-semibold text-primary transition hover:border-primary hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary${pending ? ' cursor-wait opacity-60' : ''}`}
      onClick={(event) => {
        if (pending) { event.preventDefault(); return; }
        context?.trackClick();
        // Keep the navigation on the original tap; delayed redirects can lose app-opening permission.
        window.gtag?.('event', 'preset_app_open_click', { preset_id: presetId, client_platform: platform });
        console.info('Opening preset in native app', { platform, method: platform === 'android' ? 'intent' : 'app_link' });
      }}
    >
      {pending ? <ButtonSpinner variant="primary" className="h-5 w-5 shrink-0 border-current border-t-transparent motion-reduce:animate-none" /> : <StoreIcon platform={platform} />}
      {label}
    </a>
  );
}
