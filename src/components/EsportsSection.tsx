import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Trophy, ChevronRight } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import type { TournamentGame } from '@/types/tournaments';
import SectionHeader from '@/components/SectionHeader';

export default function EsportsSection() {
  const [games, setGames] = useState<TournamentGame[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [paused, setPaused] = useState(false);
  const trackRef = useRef<HTMLDivElement>(null);
  const offsetRef = useRef(0);
  const rafRef = useRef<number>(0);
  const lastTimeRef = useRef<number>(0);
  const speedRef = useRef(40); // pixels per second, adjustable

  useEffect(() => {
    (async () => {
      const { data } = await supabase
        .from('tournament_games')
        .select('*, games(*)')
        .eq('enabled', true)
        .order('sort_order', { ascending: true })
        .limit(20);
      setGames((data as TournamentGame[]) || []);
      setLoaded(true);
    })();
  }, []);

  useEffect(() => {
    const track = trackRef.current;
    if (!track || games.length === 0) return;

    const step = (time: number) => {
      if (!lastTimeRef.current) lastTimeRef.current = time;
      const dt = (time - lastTimeRef.current) / 1000;
      lastTimeRef.current = time;
      if (!paused && !track.dataset.userScrolling) {
        offsetRef.current += speedRef.current * dt;
        const half = track.scrollWidth / 2;
        if (half > 0 && offsetRef.current >= half) offsetRef.current -= half;
        track.style.transform = `translateX(-${offsetRef.current}px)`;
      }
      rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafRef.current);
  }, [games, paused]);

  const handlePointerEnter = () => {
    setPaused(true);
    if (trackRef.current) trackRef.current.dataset.userScrolling = '';
  };
  const handlePointerLeave = () => {
    setPaused(false);
    if (trackRef.current) delete trackRef.current.dataset.userScrolling;
  };

  if (loaded && games.length === 0) return null;

  const looped = [...games, ...games];

  return (
    <section className="mb-10">
      <SectionHeader title="E-SPORTS" linkTo="/arena" linkLabel="View More">
        <span className="hidden items-center gap-1 text-sm text-surface-light/50 sm:flex">
          <Trophy className="h-4 w-4 text-aqua" />
          Live tournaments
        </span>
      </SectionHeader>
      <div
        className="relative -mx-4 overflow-hidden px-4 sm:mx-0 sm:px-0"
        onMouseEnter={handlePointerEnter}
        onMouseLeave={handlePointerLeave}
        onTouchStart={handlePointerEnter}
        onTouchEnd={handlePointerLeave}
        aria-label="Tournament games carousel"
      >
        <div
          ref={trackRef}
          className="flex w-max gap-3 will-change-transform"
          style={{ transform: 'translateX(0px)' }}
        >
          {looped.map((tg, i) => (
            <Link
              key={`${tg.id}-${i}`}
              to="/arena"
              className="group relative block w-32 shrink-0 sm:w-40 lg:w-44"
            >
              <div className="relative aspect-[9/16] overflow-hidden rounded-xl border border-dark-border bg-dark-card shadow-card transition-all duration-300 ease-smooth group-hover:border-aqua/40 group-hover:shadow-glow-sm">
                <img
                  src={tg.poster_url}
                  alt={tg.games?.title || 'Tournament game'}
                  loading="lazy"
                  className="h-full w-full object-cover transition-transform duration-500 ease-smooth group-hover:scale-105"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-dark-bg/90 via-transparent to-transparent" />
                <div className="absolute inset-x-0 bottom-0 p-2.5">
                  <p className="line-clamp-2 text-xs font-semibold text-surface-light sm:text-sm">
                    {tg.games?.title || 'Tournament game'}
                  </p>
                  <p className="mt-0.5 flex items-center gap-1 text-[10px] font-medium text-aqua sm:text-xs">
                    <Trophy className="h-3 w-3" /> Join tournament
                    <ChevronRight className="h-3 w-3" />
                  </p>
                </div>
              </div>
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}
