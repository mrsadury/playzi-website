import { useMemo } from 'react';
import { CalendarDays, ExternalLink, ShieldCheck } from 'lucide-react';
import { useSettings } from '@/context/SettingsContext';

export default function EventsPage() {
  const { settings } = useSettings();
  const embedUrl = settings?.events_embed_url?.trim() || '';

  const frameHeight = useMemo(
    () => `calc(100vh - 190px - env(safe-area-inset-bottom, 0px))`,
    [],
  );

  if (!embedUrl) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="card p-10 text-center">
          <CalendarDays className="mx-auto h-12 w-12 text-surface-light/30" />
          <p className="mt-4 text-lg font-bold text-surface-light">Events coming soon</p>
          <p className="mx-auto mt-2 max-w-sm text-sm text-surface-light/50">
            Live event coverage will appear here. Stay tuned!
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1600px] px-2 py-4 sm:px-4">
      <div className="relative overflow-hidden rounded-2xl border border-dark-border bg-dark-card shadow-elevated">
        <iframe
          src={embedUrl}
          title="PLAYZI Events"
          className="w-full border-0"
          style={{ height: frameHeight }}
          allow="fullscreen; autoplay; clipboard-write; encrypted-media; picture-in-picture"
          referrerPolicy="no-referrer"
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-presentation"
        />
        <div className="pointer-events-none absolute inset-x-0 top-0 h-0" aria-hidden="true" />
      </div>
      <p className="mt-2 flex items-center justify-center gap-1.5 text-[11px] text-surface-light/30">
        <ShieldCheck className="h-3 w-3" /> Official PLAYZI events feed
        <ExternalLink className="h-3 w-3 opacity-0" aria-hidden="true" />
      </p>
    </div>
  );
}
