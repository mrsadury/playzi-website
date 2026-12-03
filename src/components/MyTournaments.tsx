import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Swords, Trophy, Copy, CheckCircle2, Clock, DoorOpen } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import type { TournamentRegistration, TournamentRoomDetails } from '@/types/tournaments';
import { formatTournamentMoney, formatTournamentDate } from '@/lib/tournaments';

interface JoinedRegistration extends Omit<TournamentRegistration, 'tournaments'> {
  tournaments: {
    id: string; title: string; game_mode: string; banner_url: string | null;
    tournament_at: string | null; entry_fee: number | string;
  } | null;
  tournament_results?: { rank: number; prize_amount: number | string }[] | null;
}

export default function MyTournaments() {
  const { user, loading } = useAuth();
  const { showToast } = useToast();
  const [registrations, setRegistrations] = useState<JoinedRegistration[]>([]);
  const [roomDetails, setRoomDetails] = useState<Record<string, TournamentRoomDetails>>({});
  const [fetching, setFetching] = useState(true);
  const [copied, setCopied] = useState<string>('');

  useEffect(() => {
    if (!loading && !user) return;
    if (!user) return;
    (async () => {
      const { data } = await supabase
        .from('tournament_registrations')
        .select('*, tournaments(id, title, game_mode, banner_url, tournament_at, entry_fee), tournament_results(rank, prize_amount)')
        .eq('user_id', user.id)
        .order('joined_at', { ascending: false });
      const list = (data as unknown as JoinedRegistration[]) || [];
      setRegistrations(list);
      const ids = list.filter((r) => r.status !== 'cancelled').map((r) => r.tournament_id);
      if (ids.length > 0) {
        // RLS only returns rows released to this participant
        const { data: rooms } = await supabase
          .from('tournament_room_details')
          .select('*')
          .in('tournament_id', ids);
        const map: Record<string, TournamentRoomDetails> = {};
        ((rooms as TournamentRoomDetails[]) || []).forEach((r) => { map[r.tournament_id] = r; });
        setRoomDetails(map);
      }
      setFetching(false);
    })();
  }, [user, loading]);

  const copyCode = (code: string) => {
    navigator.clipboard?.writeText(code).then(() => {
      setCopied(code);
      showToast('Confirmation code copied', 'success');
      setTimeout(() => setCopied(''), 2000);
    });
  };

  if (loading) return null;
  if (!user) return null;
  if (fetching) return <div className="shimmer h-32 rounded-card" />;
  if (registrations.length === 0) {
    return (
      <div className="card p-8 text-center">
        <Swords className="mx-auto h-10 w-10 text-surface-light/30" />
        <p className="mt-3 font-semibold text-surface-light">No tournaments joined yet</p>
        <p className="mt-1 text-sm text-surface-light/50">Join a tournament from the Arena to see it here.</p>
        <Link to="/arena" className="btn-primary mt-4">Visit the Arena</Link>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {registrations.map((reg) => {
        const t = reg.tournaments;
        const result = reg.tournament_results?.[0];
        const room = roomDetails[reg.tournament_id];
        const cancelled = reg.status === 'cancelled';
        return (
          <div key={reg.id} className={`card p-4 ${cancelled ? 'opacity-60' : ''}`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-semibold text-surface-light">{t?.title || 'Tournament'}</p>
                  <span className={`badge text-xs ${cancelled ? 'bg-red-500/10 text-red-400' : reg.status === 'winner' ? 'bg-gold/15 text-gold' : 'bg-aqua/10 text-aqua'}`}>
                    {cancelled ? 'Refunded' : reg.status === 'winner' ? `Winner · #${result?.rank ?? 1}` : reg.status === 'completed' ? 'Completed' : 'Registered'}
                  </span>
                  {t && <span className="badge bg-dark-hover text-xs text-surface-light/70">{t.game_mode}</span>}
                </div>
                <p className="mt-1 text-xs text-surface-light/50">
                  Entry ৳{formatTournamentMoney(reg.payment_amount)} · Match {formatTournamentDate(t?.tournament_at || null)}
                </p>

                {/* Confirmation code */}
                <button
                  onClick={() => copyCode(reg.confirmation_code)}
                  className="mt-2 flex items-center gap-1.5 rounded-btn bg-dark-hover px-2.5 py-1.5 font-mono text-xs font-bold tracking-widest text-aqua hover:bg-dark-border"
                  title="Copy confirmation code"
                >
                  {reg.confirmation_code}
                  {copied === reg.confirmation_code ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                </button>

                {/* Room details — appear automatically once released */}
                {room && !cancelled && (
                  <div className="mt-3 rounded-xl border border-aqua/25 bg-aqua/5 p-3">
                    <p className="flex items-center gap-1.5 text-xs font-semibold text-aqua">
                      <DoorOpen className="h-3.5 w-3.5" /> Match room unlocked
                    </p>
                    <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <p className="text-sm text-surface-light/80">Room ID: <span className="font-mono font-bold text-surface-light">{room.room_id || '—'}</span></p>
                      <p className="text-sm text-surface-light/80">Password: <span className="font-mono font-bold text-surface-light">{room.room_password || '—'}</span></p>
                    </div>
                    {room.instructions && <p className="mt-2 text-xs leading-relaxed text-surface-light/60">{room.instructions}</p>}
                  </div>
                )}
                {!room && !cancelled && (
                  <p className="mt-2 flex items-center gap-1.5 text-xs text-surface-light/40">
                    <Clock className="h-3.5 w-3.5" /> Room ID and password appear here at the admin-set release time.
                  </p>
                )}

                {result && !cancelled && (
                  <p className="mt-2 flex items-center gap-1.5 text-xs font-semibold text-gold">
                    <Trophy className="h-3.5 w-3.5" /> Prize: ৳{formatTournamentMoney(result.prize_amount)}
                  </p>
                )}
              </div>
              {t?.banner_url && (
                <img src={t.banner_url} alt="" className="h-16 w-28 shrink-0 rounded-lg object-cover" />
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
