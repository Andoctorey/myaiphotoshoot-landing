'use client';

import { createContext, useContext, useEffect, useRef, useState, type AnchorHTMLAttributes, type ReactNode } from 'react';
import Image, { type ImageProps } from 'next/image';
import {
  clearPresetAssignments,
  readPresetAssignment,
  readPresetExperimentConsent,
  resolvePresetAssignments,
  type PresetAssignment,
} from '@/lib/preset-assignments';

type ExperimentContext = { appUrl: string; image: string; alt: string; locale: string; costCredits?: number | null; pending: boolean; resolved: boolean; trackClick: () => void };
const Context = createContext<ExperimentContext | null>(null);

export function usePresetExperiment() {
  return useContext(Context);
}

async function recordEvent(assignmentId: string, event: 'exposure' | 'click') {
  const consent = readPresetExperimentConsent();
  if (consent === 'rejected') return;
  try {
    const response = await fetch(`/preset-test?consent=${encodeURIComponent(consent)}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, keepalive: true,
      body: JSON.stringify({ assignmentId, event }),
    });
    if (!response.ok) {
      console.warn('Preset experiment event was not recorded', { event, status: response.status });
    }
  } catch (error) { console.warn('Preset experiment event was not recorded', { event, error }); }
}

export function PresetExperimentProvider({ presetId, appUrl, image, alt, locale, costCredits, enabled = true, children }: {
  presetId: string; appUrl: string; image: string; alt: string; locale: string;
  costCredits?: number | null; enabled?: boolean; children: ReactNode;
}) {
  const [assignment, setAssignment] = useState<PresetAssignment | null>(null);
  const [pending, setPending] = useState(false);
  const [resolved, setResolved] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let requestRevision = 0;
    const assign = async () => {
      const current = ++requestRevision;
      const choice = readPresetExperimentConsent();
      setAssignment(null);
      setResolved(false);
      if (choice === 'rejected') {
        clearPresetAssignments();
        setPending(false);
        setResolved(true);
        void fetch('/preset-test', { method: 'DELETE' }).catch((error) => console.warn('Unable to clear preset test cookie', error));
        return;
      }
      const preselected = readPresetAssignment(presetId);
      if (preselected) {
        setAssignment(preselected);
        setPending(false);
        setResolved(true);
        return;
      }
      setPending(true);
      try {
        await resolvePresetAssignments([presetId]);
        // Image loading must not select which assigned visitors enter the experiment.
        if (!cancelled && requestRevision === current) {
          setAssignment(readPresetAssignment(presetId));
        }
      } catch (error) {
        if (!cancelled && requestRevision === current) console.warn('Using the original preset preview', error);
      } finally {
        if (!cancelled && requestRevision === current) {
          setPending(false);
          setResolved(true);
        }
      }
    };
    void assign();
    const onConsent = () => { void assign(); };
    const onStorage = (event: StorageEvent) => { if (event.key === 'consent_choice' || event.key === null) onConsent(); };
    window.addEventListener('consent-choice-changed', onConsent);
    window.addEventListener('storage', onStorage);
    return () => { cancelled = true; window.removeEventListener('consent-choice-changed', onConsent); window.removeEventListener('storage', onStorage); };
  }, [enabled, presetId]);

  const activeAssignment = enabled ? assignment : null;
  useEffect(() => {
    if (activeAssignment) void recordEvent(activeAssignment.assignment_id, 'exposure');
  }, [activeAssignment]);

  return <Context.Provider value={{
    appUrl: activeAssignment ? `${appUrl}~${activeAssignment.assignment_id}` : appUrl,
    image: activeAssignment?.featured_graphics || image,
    alt: activeAssignment?.featured_graphics_alt || alt,
    locale,
    costCredits: activeAssignment ? activeAssignment.cost_credits : costCredits,
    pending: enabled && pending,
    resolved: !enabled || resolved,
    trackClick: () => { if (activeAssignment) void recordEvent(activeAssignment.assignment_id, 'click'); },
  }}>{children}</Context.Provider>;
}

export function PresetExperimentLink(props: AnchorHTMLAttributes<HTMLAnchorElement>) {
  const context = useContext(Context);
  return <a {...props} href={context?.pending ? undefined : context?.appUrl ?? props.href}
    aria-busy={context?.pending || undefined} aria-disabled={context?.pending || undefined}
    className={`${props.className || ''}${context?.pending ? ' cursor-wait opacity-70' : ''}`}
    onClick={(event) => {
    if (context?.pending) { event.preventDefault(); return; }
    props.onClick?.(event);
    if (!event.defaultPrevented) context?.trackClick();
  }} onAuxClick={(event) => {
    if (context?.pending) { event.preventDefault(); return; }
    props.onAuxClick?.(event);
    if (event.button === 1 && !event.defaultPrevented) context?.trackClick();
  }} />;
}

export function PresetExperimentImage(props: Omit<ImageProps, 'src' | 'alt'>) {
  const context = useContext(Context);
  return context ? <AssignedPresetImage key={context.image} {...props} src={context.image} alt={context.alt} resolved={context.resolved} /> : null;
}

// The image box stays fixed; clip the contained bitmap to keep its rounded corners.
function containedImageClip(image: HTMLImageElement): string | null {
  const { width, height } = image.getBoundingClientRect();
  if (!width || !height || !image.naturalWidth || !image.naturalHeight) return null;
  const scale = Math.min(width / image.naturalWidth, height / image.naturalHeight);
  const verticalInset = (height - image.naturalHeight * scale) / 2;
  const horizontalInset = (width - image.naturalWidth * scale) / 2;
  return `inset(${verticalInset}px ${horizontalInset}px round 28px)`;
}

function AssignedPresetImage({ resolved, ...props }: ImageProps & { resolved: boolean }) {
  const [loaded, setLoaded] = useState(false);
  const [clip, setClip] = useState<string | null>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const visible = resolved && loaded && clip !== null;

  useEffect(() => {
    if (!loaded || !imageRef.current) return;
    const image = imageRef.current;
    const updateClip = () => setClip(containedImageClip(image));
    updateClip();
    const observer = new ResizeObserver(updateClip);
    observer.observe(image);
    return () => observer.disconnect();
  }, [loaded]);

  return (
    <>
      {!visible && (
        <svg
          aria-hidden="true"
          viewBox="0 0 1024 1024"
          width="1024"
          height="1024"
          className="absolute inset-0 m-auto block h-auto max-h-full w-auto max-w-full rounded-[28px] preset-experiment-image-placeholder text-gray-200 dark:text-gray-800"
        >
          <rect width="1024" height="1024" fill="currentColor" />
        </svg>
      )}
      <Image
        {...props}
        ref={imageRef}
        alt={props.alt}
        className={`${props.className || ''} preset-experiment-image${visible ? '' : ' invisible'}`}
        style={{ ...props.style, clipPath: clip ?? undefined }}
        onLoad={(event) => {
          setClip(containedImageClip(event.currentTarget));
          setLoaded(true);
          props.onLoad?.(event);
        }}
      />
    </>
  );
}
