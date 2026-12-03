import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft, Trophy, Users, Coins, Gamepad2, CalendarDays, Clock, Lock,
  ShieldCheck, Wallet as WalletIcon, AlertTriangle, CheckCircle2, Loader2,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import type { Game } from '@/types';
import type {
  Tournament, TournamentFormField, TournamentRegistration,
} from '@/types/tournaments';
import {
  formatTournamentMoney, getTournamentStatus, tournamentStatusLabel, formatTournamentDate,
} from '@/lib/tournaments';
import { useAuth } from '@/context/AuthContext';
import { useWallet } from '@/context/WalletContext';
import { useToast } from '@/context/ToastContext';
import Modal from '@/components/Modal';
import ConfirmDialog from '@/components/ConfirmDialog';

const FRIENDLY_ERRORS: Record<string, string> = {
  'Authentication required': 'Please sign in to join tournaments.',
  'Invalid registration form': 'Something was wrong with the form. Please try again.',
  'Tournament not found': 'This tournament is no longer available.',
  'Registration is not open': 'Registration is not open for this tournament right now.',
  'Registration has not started': 'Registration has not started yet.',
  'Registration has ended': 'Registration for this tournament has ended.',
  'You are already registered for this tournament': 'You are already registered for this tournament.',
  'Tournament is full': 'All slots are taken. Better luck next time!',
  'Required registration field is missing': 'Please fill in all required fields.',
  'Invalid registration option': 'Please choose a valid option.',
  'Registration field value is too long': 'One of your answers is too long.',
  'Insufficient available balance': 'Insufficient wallet balance.',
};

type FlowStep = 'none' | 'rules' | 'form' | 'confirm' | 'success';

interface FormValues {
  [key: string]: string | boolean;
}

export default function GameTournamentPage() {
  const { slug } = useParams<{ slug: string }>();
  const { user, loading: authLoading } = useAuth();
  const { wallet, refreshWallet } = useWallet();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [game, setGame] = useState<Game | null>(null);
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [loading, setLoading] = useState(true);
  const [flowTournament, setFlowTournament] = useState<Tournament | null>(null);
  const [flowStep, setFlowStep] = useState<FlowStep>('none');
  const [fields, setFields] = useState<TournamentFormField[]>([]);
  const [formValues, setFormValues] = useState<FormValues>({});
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [successInfo, setSuccessInfo] = useState<{ code: string; fee: number } | null>(null);

  const fetchData = useCallback(async () => {
    if (!slug) return;
    setLoading(true);
    const { data: gameData } = await supabase.from('games').select('*').eq('slug', slug).maybeSingle();
    if (!gameData) {
      setGame(null);
      setLoading(false);
      return;
    }
    const { data: tournamentsData } = await supabase
      .from('tournaments')
      .select('*')
      .eq('game_id', (gameData as Game).id)
      .in('status', ['upcoming', 'registration_open', 'full', 'ongoing', 'completed'])
      .order('tournament_at', { ascending: true, nullsFirst: false });
    const list = (tournamentsData as Tournament[]) || [];
    if (list.length > 0) {
      const { data: counts } = await supabase.rpc('get_tournament_joined_counts', {
        p_tournament_ids: list.map((t) => t.id),
      });
      const countMap = new Map<string, number>(
        ((counts as { tournament_id: string; joined_players: number }[]) || []).map((c) => [c.tournament_id, Number(c.joined_players)]),
      );
      list.forEach((t) => { t.joined_players = countMap.get(t.id) ?? 0; });
    }
    setGame(gameData as Game);
    setTournaments(list);
    setLoading(false);
  }, [slug]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const startJoin = async (tournament: Tournament) => {
    if (!user) {
      showToast('Please sign in to join tournaments.', 'info');
      navigate('/login');
      return;
    }
    setFlowTournament(tournament);
    setFlowStep('rules');
    const { data } = await supabase
      .from('tournament_form_fields')
      .select('*')
      .eq('tournament_id', tournament.id)
      .order('sort_order', { ascending: true });
    setFields((data as TournamentFormField[]) || []);
    setFormValues({});
    setFormErrors({});
    setSuccessInfo(null);
  };

  const validateForm = (): boolean => {
    const errors: Record<string, string> = {};
    for (const field of fields) {
      const value = formValues[field.field_key];
      const empty = value === undefined || value === null || value === '' || (field.field_type === 'checkbox' && value !== true);
      if (field.required && empty) errors[field.field_key] = 'This field is required.';
      else if (field.field_type === 'select' && value && !field.options.includes(String(value))) {
        errors[field.field_key] = 'Choose a valid option.';
      } else if (
        value && typeof value === 'string' &&
        typeof field.validation?.maxLength === 'number' &&
        value.length > field.validation.maxLength
      ) {
        errors[field.field_key] = `Must be at most ${field.validation.maxLength} characters.`;
      }
    }
    setFormErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const submitRegistration = async () => {
    if (!flowTournament) return;
    setSubmitting(true);
    const payload: Record<string, string | boolean> = {};
    for (const field of fields) {
      const value = formValues[field.field_key];
      if (value !== undefined && value !== '') payload[field.field_key] = value;
    }
    const { data, error } = await supabase.rpc('register_tournament', {
      p_tournament_id: flowTournament.id,
      p_form_data: payload,
    });
    if (error) {
      const message = error.message || 'Registration failed. Please try again.';
      showToast(FRIENDLY_ERRORS[message] || message, 'error');
      if (message === 'Insufficient available balance') {
        setFlowStep('none');
        setFlowTournament(null);
      }
    } else if (data) {
      const result = data as { registration_id?: string; entry_fee?: number | string };
      setSuccessInfo({
        code: (result.registration_id || '').slice(0, 8).toUpperCase(),
        fee: Number(result.entry_fee ?? 0),
      });
      setFlowStep('success');
      refreshWallet();
      fetchData();
    }
    setSubmitting(false);
  };

  const availableBalance = wallet ? Number(wallet.available_balance) : 0;
  const insufficient = flowTournament ? Number(flowTournament.entry_fee) > availableBalance : false;

  const statusBadgeClass = useMemo(() => ({
    upcoming: 'bg-sky-500/15 text-sky-400',
    registration_open: 'bg-aqua/15 text-aqua',
    full: 'bg-gold/15 text-gold',
    ongoing: 'bg-emerald-500/15 text-emerald-400',
    completed: 'bg-dark-hover text-surface-light/60',
    cancelled: 'bg-red-500/15 text-red-400',
  }), []);

  if (loading || authLoading) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
        <div className="shimmer h-64 rounded-2xl" />
      </div>
    );
  }

  if (!game) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
        <p className="text-center text-surface-light/60">Tournament game not found.</p>
        <div className="mt-4 text-center"><Link to="/arena" className="btn-secondary">Back to Arena</Link></div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
      <button onClick={() => navigate('/arena')} className="btn-ghost mb-4 gap-2">
        <ArrowLeft className="h-4 w-4" /> Back to Arena
        </button>

      <div className="card mb-8 overflow-hidden">
        <div className="relative h-44 sm:h-60">
          {game.thumbnail ? (
            <img src={game.thumbnail} alt={game.title} className="h-full w-full object-cover" />
          ) : (
            <div className="h-full w-full bg-gradient-to-br from-aqua/20 via-dark-card to-dark-bg" />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-dark-card via-dark-card/40 to-transparent" />
          <div className="absolute bottom-0 left-0 flex items-end gap-4 p-5">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-aqua text-dark-bg shadow-glow-sm">
              <Trophy className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-2xl font-extrabold text-surface-light sm:text-3xl">{game.title} Tournaments</h1>
              <p className="text-sm text-surface-light/60">{tournaments.length} tournament{tournaments.length === 1 ? '' : 's'} available</p>
            </div>
          </div>
        </div>
      </div>

      {tournaments.length === 0 ? (
        <div className="card p-10 text-center">
          <CalendarDays className="mx-auto h-10 w-10 text-surface-light/30" />
          <p className="mt-3 font-semibold text-surface-light">No tournaments scheduled</p>
          <p className="mt-1 text-sm text-surface-light/50">Check back soon — new tournaments are announced regularly.</p>
        </div>
      ) : (
        <div className="space-y-5">
          {tournaments.map((tournament) => {
            const status = getTournamentStatus(tournament);
            const joined = tournament.joined_players ?? 0;
            const joinedPct = Math.min(100, Math.round((joined / tournament.max_players) * 100));
            const isJoined = false; // could fetch own registration; Join button gates server-side anyway
            return (
              <div key={tournament.id} className="card overflow-hidden">
                {tournament.banner_url && (
                  <div className="relative h-40 sm:h-56">
                    <img src={tournament.banner_url} alt="" className="h-full w-full object-cover" />
                  </div>
                )}
                <div className="p-5">
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-lg font-bold text-surface-light sm:text-xl">{tournament.title}</h2>
                        <span className={`badge ${statusBadgeClass[status]}`}>{tournamentStatusLabel(status)}</span>
                      </div>
                      {tournament.description && (
                        <p className="mt-1.5 text-sm text-surface-light/60">{tournament.description}</p>
                      )}
                      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                        <div className="rounded-xl bg-dark-hover/60 p-3">
                          <p className="flex items-center gap-1.5 text-xs text-surface-light/50"><Trophy className="h-3.5 w-3.5 text-gold" /> Prize pool</p>
                          <p className="mt-1 font-bold text-gold">৳{formatTournamentMoney(tournament.prize_pool)}</p>
                        </div>
                        <div className="rounded-xl bg-dark-hover/60 p-3">
                          <p className="flex items-center gap-1.5 text-xs text-surface-light/50"><Coins className="h-3.5 w-3.5 text-aqua" /> Entry fee</p>
                          <p className="mt-1 font-bold text-surface-light">৳{formatTournamentMoney(tournament.entry_fee)}</p>
                        </div>
                        <div className="rounded-xl bg-dark-hover/60 p-3">
                          <p className="flex items-center gap-1.5 text-xs text-surface-light/50"><Gamepad2 className="h-3.5 w-3.5 text-aqua" /> Mode</p>
                          <p className="mt-1 font-bold text-surface-light">{tournament.game_mode}</p>
                        </div>
                        <div className="rounded-xl bg-dark-hover/60 p-3">
                          <p className="flex items-center gap-1.5 text-xs text-surface-light/50"><Users className="h-3.5 w-3.5 text-aqua" /> Slots</p>
                          <p className="mt-1 font-bold text-surface-light">{joined}/{tournament.max_players}</p>
                        </div>
                      </div>
                      <div className="mt-3">
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-dark-hover">
                          <div className="h-full rounded-full bg-gradient-to-r from-aqua to-aqua-strong transition-all duration-500" style={{ width: `${joinedPct}%` }} />
                        </div>
                        <p className="mt-1.5 flex items-center gap-1.5 text-xs text-surface-light/50">
                          <Clock className="h-3.5 w-3.5" />
                          {tournament.registration_end
                            ? `Registration closes ${formatTournamentDate(tournament.registration_end)}`
                            : 'Match starts ' + formatTournamentDate(tournament.tournament_at)}
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-col items-stretch gap-2 sm:w-44">
                      <button
                        onClick={() => startJoin(tournament)}
                        disabled={status !== 'registration_open' || isJoined}
                        className="btn-primary w-full disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        {isJoined ? 'Registered' : 'Join'}
                      </button>
                      {status === 'upcoming' && <p className="text-center text-xs text-surface-light/40">Opens soon</p>}
                      {status === 'full' && <p className="text-center text-xs text-gold/80">All slots taken</p>}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Rules modal */}
      <Modal open={flowStep === 'rules'} onClose={() => { setFlowStep('none'); setFlowTournament(null); }} title="Tournament Rules" size="md">
        {flowTournament && (
          <div className="space-y-4">
            <div>
              <h4 className="font-bold text-surface-light">{flowTournament.title}</h4>
              <p className="mt-1 text-sm text-surface-light/60">
                Entry ৳{formatTournamentMoney(flowTournament.entry_fee)} · Prize pool ৳{formatTournamentMoney(flowTournament.prize_pool)} · {flowTournament.max_players} slots
              </p>
            </div>
            <div className="rounded-xl bg-dark-hover/60 p-4 text-sm leading-relaxed text-surface-light/80">
              {flowTournament.rules ? flowTournament.rules.split('\n').filter(Boolean).map((rule, i) => (
                <p key={i} className="mb-2 flex gap-2"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-aqua" />{rule}</p>
              )) : 'Standard tournament rules apply. Play fair, good luck!'}
            </div>
            <div className="flex justify-end gap-2">
              <button className="btn-secondary" onClick={() => { setFlowStep('none'); setFlowTournament(null); }}>Cancel</button>
              <button className="btn-primary" onClick={() => setFlowStep('form')}>I agree — Continue</button>
            </div>
            </div>
        )}
      </Modal>

      {/* Registration form modal */}
      <Modal open={flowStep === 'form'} onClose={() => { setFlowStep('none'); setFlowTournament(null); }} title="Registration Form" size="md">
        {flowTournament && (
          <div className="space-y-4">
            <p className="text-sm text-surface-light/60">
              Fill in your details for <span className="font-semibold text-surface-light">{flowTournament.title}</span>.
            </p>
            {fields.length === 0 && (
              <p className="rounded-xl bg-dark-hover/60 p-4 text-sm text-surface-light/60">
                No additional details are required for this tournament.
              </p>
            )}
            {fields.map((field) => (
              <div key={field.id}>
                <label className="mb-1.5 block text-sm font-medium text-surface-light">
                  {field.label}{field.required && <span className="text-red-400"> *</span>}
                </label>
                {field.field_type === 'textarea' ? (
                  <textarea
                    className="input-field min-h-20"
                    placeholder={field.placeholder || ''}
                    value={String(formValues[field.field_key] ?? '')}
                    onChange={(e) => setFormValues((prev) => ({ ...prev, [field.field_key]: e.target.value }))}
                  />
                ) : field.field_type === 'select' ? (
                  <select
                    className="input-field"
                    value={String(formValues[field.field_key] ?? '')}
                    onChange={(e) => setFormValues((prev) => ({ ...prev, [field.field_key]: e.target.value }))}
                  >
                    <option value="">Select an option…</option>
                    {field.options.map((opt) => <option key={opt} value={opt}>{opt}</option>)}
                  </select>
                ) : field.field_type === 'checkbox' ? (
                  <label className="flex cursor-pointer items-center gap-2 text-sm text-surface-light/80">
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-aqua"
                      checked={formValues[field.field_key] === true}
                      onChange={(e) => setFormValues((prev) => ({ ...prev, [field.field_key]: e.target.checked }))}
                    />
                    {field.placeholder || 'I agree'}
                  </label>
                ) : (
                  <input
                    type={field.field_type === 'number' ? 'number' : 'text'}
                    className="input-field"
                    placeholder={field.placeholder || ''}
                    value={String(formValues[field.field_key] ?? '')}
                    onChange={(e) => setFormValues((prev) => ({ ...prev, [field.field_key]: e.target.value }))}
                  />
                )}
                {formErrors[field.field_key] && (
                  <p className="mt-1 text-xs text-red-400">{formErrors[field.field_key]}</p>
                )}
              </div>
            ))}
            <div className="flex justify-end gap-2 pt-1">
              <button className="btn-secondary" onClick={() => setFlowStep('rules')}>Back</button>
              <button className="btn-primary" onClick={() => { if (validateForm()) setFlowStep('confirm'); }}>
                Continue to payment
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Payment confirmation modal */}
      <Modal open={flowStep === 'confirm'} onClose={() => { setFlowStep('none'); setFlowTournament(null); }} title="Confirm Payment" size="sm">
        {flowTournament && (
          <div className="space-y-4">
            <div className="rounded-xl bg-dark-hover/60 p-4">
              <p className="text-sm text-surface-light/60">Tournament entry</p>
              <p className="mt-1 flex items-baseline justify-between">
                <span className="font-semibold text-surface-light">{flowTournament.title}</span>
                <span className="text-xl font-extrabold text-gold">৳{formatTournamentMoney(flowTournament.entry_fee)}</span>
              </p>
              <p className="mt-3 flex items-center justify-between text-sm">
                <span className="flex items-center gap-1.5 text-surface-light/60"><WalletIcon className="h-4 w-4" /> Wallet balance</span>
                <span className="font-semibold text-surface-light">৳{formatTournamentMoney(availableBalance)}</span>
              </p>
            </div>
            {insufficient ? (
              <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4">
                <p className="flex items-center gap-2 text-sm font-semibold text-red-400">
                  <AlertTriangle className="h-4 w-4" /> Insufficient balance
                </p>
                <p className="mt-1 text-xs text-red-300/80">
                  You need ৳{formatTournamentMoney(Number(flowTournament.entry_fee) - availableBalance)} more to join.
                </p>
                <Link to="/profile#wallet" className="btn-primary mt-3 w-full" onClick={() => { setFlowStep('none'); setFlowTournament(null); }}>
                  Deposit now
                </Link>
              </div>
            ) : (
              <>
                <p className="flex items-start gap-2 text-xs text-surface-light/50">
                  <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-aqua" />
                  The exact entry fee will be deducted from your PLAYZI wallet. Your balance can never go negative.
                </p>
                <button className="btn-primary w-full" disabled={submitting} onClick={submitRegistration}>
                  {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                  {submitting ? 'Processing…' : `Pay ৳${formatTournamentMoney(flowTournament.entry_fee)}`}
                </button>
              </>
            )}
          </div>
        )}
      </Modal>

      {/* Success modal */}
      <Modal open={flowStep === 'success' && !!successInfo} onClose={() => { setFlowStep('none'); setFlowTournament(null); }} title="You're in!" size="sm">
        {successInfo && (
          <div className="space-y-4 text-center">
            <CheckCircle2 className="mx-auto h-12 w-12 text-aqua" />
            <div>
              <p className="font-bold text-surface-light">Registration confirmed</p>
              <p className="mt-1 text-sm text-surface-light/60">
                {Number(successInfo.fee) > 0 ? `৳${formatTournamentMoney(successInfo.fee)} was deducted from your wallet.` : 'Free entry.'}
              </p>
            </div>
            <div className="rounded-xl bg-dark-hover/60 p-4">
              <p className="text-xs text-surface-light/50">Confirmation code</p>
              <p className="mt-1 font-mono text-lg font-bold tracking-widest text-aqua">{successInfo.code}</p>
              <p className="mt-1 text-xs text-surface-light/40">Keep this code — you'll also find it in your Events page.</p>
            </div>
            <Link to="/profile#tournaments" className="btn-secondary w-full" onClick={() => { setFlowStep('none'); setFlowTournament(null); }}>
              View my tournaments
            </Link>
          </div>
        )}
      </Modal>
    </div>
  );
}
