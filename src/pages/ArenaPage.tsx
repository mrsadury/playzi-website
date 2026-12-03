import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Swords, Trophy } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import type { TournamentGame } from '@/types/tournaments';
import { GameGridSkeleton } from '@/components/Skeletons';
import { EmptyState } from '@/components/States';

export default function ArenaPage() {
  const [games, setGames] = useState<TournamentGame[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      const { data } = await supabase
        .from('tournament_games')
        .select('*, games(*)')
        .eq('enabled', true)
        .order('sort_order', { ascending: true });
      setGames((data as TournamentGame[]) || []);
      setLoading(false);
    })();
  }, []);

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
      <div className="mb-6 flex items-center gap-3">
        <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-aqua/15 text-aqua">
          <Swords className="h-6 w-6" />
        </div>
        <div>
          <h1 className="text-2xl font-extrabold text-surface-light sm:text-3xl">Arena</h1>
          <p className="text-sm text-surface-light/50">
            Competitive tournaments with real prizes — pick your battlefield.
          </p>
        </div>
      </div>

      {loading ? (
        <GameGridSkeleton count={6} />
      ) : games.length === 0 ? (
        <EmptyState
          icon={<Trophy className="h-8 w-8" />}
          title="No tournaments yet"
          description="Tournament games will appear here once an administrator enables them."
        />
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          {games.map((tg) => (
            <Link
              key={tg.id}
              to={`/arena/${tg.games?.slug || ''}`}
              className="group relative block overflow-hidden rounded-2xl border border-dark-border bg-dark-card shadow-card transition-all duration-300 ease-smooth hover:border-aqua/40 hover:shadow-glow-sm"
            >
              <div className="relative aspect-[9/16]">
                <img
                  src={tg.poster_url}
                  alt={tg.games?.title || 'Tournament game'}
                  loading="lazy"
                  className="h-full w-full object-cover transition-transform duration-500 ease-smooth group-hover:scale-105"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-dark-bg/90 via-dark-bg/10 to-transparent" />
                <div className="absolute inset-x-0 bottom-0 p-3">
                  <p className="line-clamp-2 text-sm font-bold text-surface-light sm:text-base">
                    {tg.games?.title || 'Tournament game'}
                  </p>
                  <p className="mt-1 flex items-center gap-1 text-xs font-semibold text-aqua">
                    <Trophy className="h-3.5 w-3.5" /> View tournaments
                  </p>
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
