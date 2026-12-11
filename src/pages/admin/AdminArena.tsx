import { useCallback, useEffect, useRef, useState } from 'react';
import { Swords, Plus, Trash2, Power, Pencil, ListChecks, DoorOpen, Users, Ban, Trophy, Loader2, Download } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import type {
  Tournament, TournamentFormField, TournamentFormFieldType,
  TournamentGame, TournamentRegistration,
} from '@/types/tournaments';
import { useToast } from '@/context/ToastContext';
import Modal from '@/components/Modal';
import ConfirmDialog from '@/components/ConfirmDialog';
import { formatTournamentMoney, tournamentStatusLabel, getTournamentStatus } from '@/lib/tournaments';

const STATUS_OPTIONS: { value: Tournament['status']; label: string }[] = [
  { value: 'upcoming', label: 'Upcoming' },
  { value: 'registration_open', label: 'Registration open' },
  { value: 'full', label: 'Full' },
  { value: 'ongoing', label: 'Ongoing' },
  { value: 'completed', label: 'Completed' },
];

const FIELD_TYPES: TournamentFormFieldType[] = ['text', 'textarea', 'number', 'select', 'checkbox'];

function slugify(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
}
function toLocalInput(value: string | null): string {
  if (!value) return '';
  const d = new Date(value);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function fromLocalInput(value: string): string | null {
  return value ? new Date(value).toISOString() : null;
}

async function uploadTournamentImage(file: File, folder: string): Promise<string> {
  const ext = file.name.split('.').pop()?.toLowerCase() || 'jpg';
  const path = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { error } = await supabase.storage.from('tournament-media').upload(path, file, {
    contentType: file.type, upsert: false,
  });
  if (error) throw error;
  const { data } = supabase.storage.from('tournament-media').getPublicUrl(path);
  return data.publicUrl;
}

function downloadJson(filename: string, payload: unknown) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

interface ParticipantRow extends Omit<TournamentRegistration, 'profiles'> {
  profiles?: { username?: string } | null;
  tournament_results?: { rank: number; prize_amount: number | string; published: boolean; prize_paid: boolean }[] | null;
}

export default function AdminArena() {
  const { showToast } = useToast();

  const [tGames, setTGames] = useState<TournamentGame[]>([]);
  const [selectedGameId, setSelectedGameId] = useState<string>('');
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [loading, setLoading] = useState(true);
  const [newTitle, setNewTitle] = useState('');
  const [newPoster, setNewPoster] = useState<File | null>(null);
  const [adding, setAdding] = useState(false);
  const posterInputRef = useRef<HTMLInputElement>(null);

  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState<Record<string, unknown>>({});
  const [bannerFile, setBannerFile] = useState<File | null>(null);
  const [savingTournament, setSavingTournament] = useState(false);

  const [fieldsFor, setFieldsFor] = useState<Tournament | null>(null);
  const [fields, setFields] = useState<TournamentFormField[]>([]);
  const [participantsFor, setParticipantsFor] = useState<Tournament | null>(null);
  const [participants, setParticipants] = useState<ParticipantRow[]>([]);
  const [roomFor, setRoomFor] = useState<Tournament | null>(null);
  const [roomDraft, setRoomDraft] = useState({ room_id: '', room_password: '', release_at: '', instructions: '' });
  const [capacityDraft, setCapacityDraft] = useState<string>('');
  const [resultFor, setResultFor] = useState<ParticipantRow | null>(null);
  const [resultDraft, setResultDraft] = useState({ rank: 1, prize_amount: 0, notes: '', published: true });
  const [cancelFor, setCancelFor] = useState<Tournament | null>(null);
  const [deleteFor, setDeleteFor] = useState<Tournament | null>(null);
  const [removeGame, setRemoveGame] = useState<TournamentGame | null>(null);

  const loadGames = useCallback(async () => {
    setLoading(true);
    const { data } = await supabase
      .from('tournament_games')
      .select('*')
      .order('sort_order', { ascending: true });
    const list = (data as TournamentGame[]) || [];
    setTGames(list);
    if (!selectedGameId && list.length > 0) setSelectedGameId(list[0].id);
    setLoading(false);
  }, [selectedGameId]);

  const loadTournaments = useCallback(async () => {
    // Load ALL tournaments; filter in the UI so every tournament stays manageable
    const { data } = await supabase.from('tournaments').select('*').order('created_at', { ascending: false });
    const list = (data as Tournament[]) || [];
    if (list.length > 0) {
      const [{ data: counts }, { data: caps }] = await Promise.all([
        supabase.rpc('get_tournament_joined_counts', { p_tournament_ids: list.map((t) => t.id) }),
        supabase.from('tournament_capacity').select('tournament_id, actual_slots').in('tournament_id', list.map((t) => t.id)),
      ]);
      const map = new Map<string, number>(((counts as { tournament_id: string; joined_players: number }[]) || []).map((c) => [c.tournament_id, Number(c.joined_players)]));
      const capMap = new Map<string, number>(((caps as { tournament_id: string; actual_slots: number }[]) || []).map((c) => [c.tournament_id, Number(c.actual_slots)]));
      list.forEach((t) => {
        t.joined_players = map.get(t.id) ?? 0;
        (t as Tournament & { actual_slots?: number }).actual_slots = capMap.get(t.id);
      });
    }
    setTournaments(list);
  }, []);

  useEffect(() => { loadGames(); /* eslint-disable-line react-hooks/exhaustive-deps */ }, []);
  useEffect(() => { loadTournaments(); }, [loadTournaments]);

  const addTournamentGame = async () => {
    if (!newTitle.trim()) { showToast('Enter the game name', 'error'); return; }
    if (!newPoster) { showToast('A poster image is required', 'error'); return; }
    setAdding(true);
    try {
      const baseSlug = slugify(newTitle);
      const slug = baseSlug || `game-${Date.now()}`;
      const posterUrl = await uploadTournamentImage(newPoster, 'posters');
      const { error } = await supabase.from('tournament_games').insert({
        title: newTitle.trim(), slug, poster_url: posterUrl, game_id: null, enabled: true, sort_order: tGames.length,
      });
      if (error) throw error;
      showToast('Tournament game added', 'success');
      setNewTitle(''); setNewPoster(null);
      if (posterInputRef.current) posterInputRef.current.value = '';
      loadGames();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to add tournament game', 'error');
    }
    setAdding(false);
  };

  const toggleGame = async (tg: TournamentGame) => {
    const { error } = await supabase.from('tournament_games').update({ enabled: !tg.enabled }).eq('id', tg.id);
    if (error) showToast('Failed to update', 'error');
    else { showToast(tg.enabled ? 'Game disabled' : 'Game enabled', 'success'); loadGames(); }
  };

  const deleteGame = async () => {
    if (!removeGame) return;
    const { error } = await supabase.from('tournament_games').delete().eq('id', removeGame.id);
    setRemoveGame(null);
    if (error) showToast('Failed to remove — tournaments still reference this game', 'error');
    else { showToast('Tournament game removed', 'success'); if (selectedGameId === removeGame.id) setSelectedGameId(''); loadGames(); }
  };

  const openCreate = () => {
    setEditing({
      tournament_game_id: selectedGameId || tGames[0]?.id || '',
      title: '', slug: '', description: '', rules: '', prize_pool: 0, entry_fee: 0,
      game_mode: 'Solo', max_players: 16, status: 'upcoming',
      registration_start: '', registration_end: '', tournament_at: '', expires_at: '',
    });
    setCapacityDraft('16');
    setBannerFile(null);
    setEditOpen(true);
  };

  const openEdit = (t: Tournament) => {
    setEditing({
      ...t,
      registration_start: toLocalInput(t.registration_start),
      registration_end: toLocalInput(t.registration_end),
      tournament_at: toLocalInput(t.tournament_at),
      expires_at: toLocalInput(t.expires_at),
    });
    setBannerFile(null);
    supabase.from('tournament_capacity').select('actual_slots').eq('tournament_id', t.id).maybeSingle()
      .then(({ data }) => setCapacityDraft(data ? String((data as { actual_slots: number }).actual_slots) : String(t.max_players)));
    setEditOpen(true);
  };

  const saveTournament = async () => {
    if (!editing.title || !String(editing.title).trim()) { showToast('Title is required', 'error'); return; }
    if (!editing.tournament_game_id) { showToast('Select the tournament game', 'error'); return; }
    setSavingTournament(true);
    try {
      const values: Record<string, unknown> = {
        tournament_game_id: editing.tournament_game_id,
        title: String(editing.title).trim(),
        slug: slugify(String(editing.slug || editing.title)) || `tournament-${Date.now()}`,
        description: String(editing.description || ''),
        rules: String(editing.rules || ''),
        prize_pool: Number(editing.prize_pool) || 0,
        entry_fee: Number(editing.entry_fee) || 0,
        game_mode: String(editing.game_mode || 'Solo'),
        max_players: Number(editing.max_players) || 16,
        status: String(editing.status || 'upcoming'),
        registration_start: fromLocalInput(String(editing.registration_start || '')),
        registration_end: fromLocalInput(String(editing.registration_end || '')),
        tournament_at: fromLocalInput(String(editing.tournament_at || '')),
        expires_at: fromLocalInput(String(editing.expires_at || '')),
      };
      if (bannerFile) values.banner_url = await uploadTournamentImage(bannerFile, 'banners');
      let error;
      let tournamentId: string;
      if (editing.id) {
        ({ error } = await supabase.from('tournaments').update(values).eq('id', String(editing.id)));
        tournamentId = String(editing.id);
      } else {
        const inserted = await supabase.from('tournaments').insert(values).select('id').single();
        ({ error } = inserted);
        tournamentId = (inserted.data as { id: string } | null)?.id || '';
      }
      if (error) throw error;
      const actualSlots = Number(capacityDraft);
      if (!actualSlots || actualSlots < 1) throw new Error('Actual slots must be at least 1');
      if (actualSlots < Number(values.max_players)) throw new Error('Actual slots cannot be lower than visible slots');
      const { error: capError } = await supabase.from('tournament_capacity').upsert({
        tournament_id: tournamentId, actual_slots: Math.floor(actualSlots), updated_at: new Date().toISOString(),
      });
      if (capError) throw capError;
      showToast(editing.id ? 'Tournament updated' : 'Tournament created', 'success');
      setEditOpen(false);
      loadTournaments();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save tournament', 'error');
    }
    setSavingTournament(false);
  };

  const openFields = async (t: Tournament) => {
    setFieldsFor(t);
    const { data } = await supabase.from('tournament_form_fields').select('*').eq('tournament_id', t.id).order('sort_order', { ascending: true });
    setFields((data as TournamentFormField[]) || []);
  };

  const updateField = (index: number, patch: Partial<TournamentFormField>) => {
    setFields((prev) => prev.map((f, i) => (i === index ? { ...f, ...patch } : f)));
  };

  const addField = () => {
    setFields((prev) => [...prev, {
      id: `new-${Date.now()}-${prev.length}`,
      tournament_id: fieldsFor?.id || '',
      field_key: `field_${prev.length + 1}`,
      label: 'New question', field_type: 'text', placeholder: '', options: [],
      validation: {}, required: true, sort_order: prev.length, created_at: '',
    }]);
  };

  const saveFields = async () => {
    if (!fieldsFor) return;
    try {
      for (let i = 0; i < fields.length; i++) {
        const f = fields[i];
        const key = f.field_key.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
        const row = {
          tournament_id: fieldsFor.id, field_key: key, label: f.label.trim() || `Field ${i + 1}`,
          field_type: f.field_type, placeholder: f.placeholder || null,
          options: f.field_type === 'select' ? f.options.filter((o) => o.trim()) : [],
          validation: f.validation || {}, required: f.required, sort_order: i,
        };
        if (!/^[a-z][a-z0-9_]{1,48}$/.test(key)) throw new Error(`Field key "${key}" must be lowercase letters, numbers, underscores (2+ chars)`);
        if (row.field_type === 'select' && row.options.length === 0) throw new Error(`Select field "${row.label}" needs at least one option`);
        if (f.id.startsWith('new-')) {
          const { error } = await supabase.from('tournament_form_fields').insert(row);
          if (error) throw error;
        } else {
          const { error } = await supabase.from('tournament_form_fields').update(row).eq('id', f.id);
          if (error) throw error;
        }
      }
      showToast('Form saved', 'success');
      setFieldsFor(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save form', 'error');
    }
  };

  const deleteField = async (f: TournamentFormField) => {
    if (!f.id.startsWith('new-')) {
      const { error } = await supabase.from('tournament_form_fields').delete().eq('id', f.id);
      if (error) { showToast('Failed to remove field', 'error'); return; }
    }
    setFields((prev) => prev.filter((x) => x.id !== f.id));
  };

  const openRoom = (t: Tournament) => {
    setRoomFor(t);
    setRoomDraft({ room_id: '', room_password: '', release_at: '', instructions: '' });
    supabase.from('tournament_room_details').select('*').eq('tournament_id', t.id).maybeSingle()
      .then(({ data }) => {
        if (data) {
          const r = data as { room_id: string | null; room_password: string | null; release_at: string | null; instructions: string };
          setRoomDraft({ room_id: r.room_id || '', room_password: r.room_password || '', release_at: toLocalInput(r.release_at), instructions: r.instructions || '' });
        }
      });
  };

  const saveRoom = async () => {
    if (!roomFor) return;
    const row = {
      tournament_id: roomFor.id, room_id: roomDraft.room_id || null,
      room_password: roomDraft.room_password || null,
      release_at: fromLocalInput(roomDraft.release_at), instructions: roomDraft.instructions,
    };
    const { error } = await supabase.from('tournament_room_details').upsert(row);
    if (error) showToast('Failed to save room details', 'error');
    else { showToast('Room details saved', 'success'); setRoomFor(null); }
  };

  const openParticipants = async (t: Tournament) => {
    setParticipantsFor(t);
    setParticipants([]);
    // profiles cannot be embedded here: tournament_registrations.user_id references
    // auth.users, not profiles, so PostgREST has no FK to join on — fetch separately.
    const { data, error } = await supabase
      .from('tournament_registrations')
      .select('*, tournament_results(rank, prize_amount, published, prize_paid)')
      .eq('tournament_id', t.id)
      .order('joined_at', { ascending: true });
    if (error) {
      showToast('Failed to load participants', 'error');
      return;
    }
    const rows = (data as unknown as ParticipantRow[]) || [];
    if (rows.length === 0) return;
    const userIds = Array.from(new Set(rows.map((r) => r.user_id)));
    const { data: profs } = await supabase.from('profiles').select('id, username').in('id', userIds);
    const nameMap = new Map((((profs as { id: string; username: string }[]) || [])).map((p) => [p.id, p.username]));
    setParticipants(rows.map((r) => ({ ...r, profiles: { username: nameMap.get(r.user_id) } })));
  };

  const exportParticipants = () => {
    if (!participantsFor) return;
    const payload = participants.map((reg) => ({
      confirmation_code: reg.confirmation_code,
      username: reg.profiles?.username || null,
      status: reg.status,
      payment_amount: Number(reg.payment_amount),
      joined_at: reg.joined_at,
      form_responses: reg.form_data,
      result: reg.tournament_results?.[0]
        ? { rank: reg.tournament_results[0].rank, prize_amount: Number(reg.tournament_results[0].prize_amount), published: reg.tournament_results[0].published, prize_paid: reg.tournament_results[0].prize_paid }
        : null,
    }));
    downloadJson(
      `participants-${participantsFor.slug || participantsFor.id}.json`,
      { tournament: { title: participantsFor.title, slug: participantsFor.slug, exported_at: new Date().toISOString() }, participants: payload },
    );
    showToast('Participants exported as JSON', 'success');
  };

  const refundParticipant = async (reg: ParticipantRow) => {
    const { error } = await supabase.rpc('refund_tournament_registration', { p_registration_id: reg.id });
    if (error) showToast(error.message, 'error');
    else { showToast('Registration cancelled and entry fee refunded', 'success'); if (participantsFor) openParticipants(participantsFor); loadTournaments(); }
  };

  const openResult = (reg: ParticipantRow) => {
    const existing = reg.tournament_results?.[0];
    setResultDraft(existing
      ? { rank: existing.rank, prize_amount: Number(existing.prize_amount), notes: '', published: existing.published }
      : { rank: 1, prize_amount: 0, notes: '', published: true });
    setResultFor(reg);
  };

  const saveResult = async () => {
    if (!resultFor) return;
    const { error } = await supabase.rpc('publish_tournament_result', {
      p_registration_id: resultFor.id,
      p_rank: Number(resultDraft.rank),
      p_prize_amount: Number(resultDraft.prize_amount),
      p_notes: resultDraft.notes,
      p_published: resultDraft.published,
    });
    if (error) showToast(error.message, 'error');
    else { showToast('Result saved' + (Number(resultDraft.prize_amount) > 0 ? ' and prize credited' : ''), 'success'); setResultFor(null); if (participantsFor) openParticipants(participantsFor); }
  };

  const cancelTournament = async () => {
    if (!cancelFor) return;
    const { error } = await supabase.rpc('cancel_tournament', { p_tournament_id: cancelFor.id });
    setCancelFor(null);
    if (error) showToast(error.message, 'error');
    else { showToast('Tournament cancelled — all entries refunded', 'success'); loadTournaments(); }
  };

  const requestDeleteTournament = (t: Tournament) => {
    if (!['completed', 'cancelled'].includes(t.status) && (t.joined_players ?? 0) > 0) {
      showToast('Active tournaments with participants must be cancelled first — participants are refunded automatically.', 'error');
      return;
    }
    setDeleteFor(t);
  };

  const deleteTournament = async () => {
    if (!deleteFor) return;
    const { error } = await supabase.rpc('delete_tournament', { p_tournament_id: deleteFor.id });
    setDeleteFor(null);
    if (error) showToast(error.message, 'error');
    else { showToast('Tournament deleted', 'success'); loadTournaments(); }
  };

  const selectedGame = tGames.find((g) => g.id === selectedGameId);

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-surface-light">Arena — Tournaments</h1>
        <p className="text-sm text-surface-light/50">Add tournament games, create tournaments, manage participants and results</p>
      </div>

      {/* Tournament games */}
      <div className="admin-card mb-8 p-5">
        <h2 className="mb-4 flex items-center gap-2 text-lg font-semibold text-surface-light"><Swords className="h-5 w-5 text-aqua" /> Tournament Games ({tGames.length})</h2>
        {loading ? (
          <div className="shimmer h-24 rounded-card" />
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {tGames.map((tg) => (
              <button
                key={tg.id}
                onClick={() => setSelectedGameId(tg.id)}
                className={`flex items-center gap-3 rounded-card border p-3 text-left transition-all ${selectedGameId === tg.id ? 'border-aqua bg-aqua/10' : 'border-dark-border hover:border-aqua/40'}`}
              >
                <img src={tg.poster_url} alt="" className="h-16 w-10 shrink-0 rounded object-cover" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-surface-light">{tg.title}</p>
                  <p className={`text-xs font-medium ${tg.enabled ? 'text-aqua' : 'text-surface-light/40'}`}>{tg.enabled ? 'Enabled' : 'Disabled'}</p>
                </div>
                <span onClick={(e) => { e.stopPropagation(); toggleGame(tg); }} className="rounded-btn p-2 text-surface-light/60 hover:bg-dark-hover hover:text-surface-light" title={tg.enabled ? 'Disable' : 'Enable'}>
                  <Power className="h-4 w-4" />
                </span>
                <span onClick={(e) => { e.stopPropagation(); setRemoveGame(tg); }} className="rounded-btn p-2 text-red-400 hover:bg-red-500/10" title="Remove">
                  <Trash2 className="h-4 w-4" />
                </span>
              </button>
            ))}
            {tGames.length === 0 && <p className="col-span-full text-sm text-surface-light/50">No tournament games yet. Add the first one below.</p>}
          </div>
        )}

        {/* Add game: name + image */}
        <div className="mt-4 flex flex-col gap-2 border-t border-dark-border pt-4 sm:flex-row sm:items-end">
          <div className="flex-1">
            <label className="mb-1 block text-xs font-medium text-surface-light/60">Game name</label>
            <input className="input-field" placeholder="e.g. Free Fire Friday" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} />
          </div>
          <div className="flex-1">
            <label className="mb-1 block text-xs font-medium text-surface-light/60">Poster image (required)</label>
            <input ref={posterInputRef} type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => setNewPoster(e.target.files?.[0] || null)} className="input-field file:mr-3 file:rounded file:border-0 file:bg-aqua/15 file:px-2 file:py-1 file:text-xs file:text-aqua" />
          </div>
          <button onClick={addTournamentGame} disabled={adding} className="btn-primary shrink-0">
            {adding ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Add game
          </button>
        </div>
      </div>

      {/* Tournaments */}
      <div className="admin-card p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-surface-light">
            <Trophy className="h-5 w-5 text-gold" />
            Tournaments ({tournaments.length})
          </h2>
          <button onClick={openCreate} className="btn-primary"><Plus className="h-4 w-4" /> New tournament</button>
        </div>
        {tGames.length > 0 && (
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <button
              onClick={() => setSelectedGameId('')}
              className={`rounded-full px-3 py-1 text-xs font-medium transition-all ${selectedGameId === '' ? 'bg-aqua text-dark-bg' : 'bg-dark-hover text-surface-light/60 hover:text-surface-light'}`}
            >
              All games
            </button>
            {tGames.map((tg) => (
              <button
                key={tg.id}
                onClick={() => setSelectedGameId(tg.id)}
                className={`rounded-full px-3 py-1 text-xs font-medium transition-all ${selectedGameId === tg.id ? 'bg-aqua text-dark-bg' : 'bg-dark-hover text-surface-light/60 hover:text-surface-light'}`}
              >
                {tg.title}
              </button>
            ))}
          </div>
        )}
        {tournaments.length === 0 ? (
          <p className="py-6 text-center text-sm text-surface-light/50">No tournaments{selectedGame ? ` for ${selectedGame.title}` : ''} yet.</p>
        ) : (
          <div className="space-y-3">
            {tournaments.map((t) => {
              const status = getTournamentStatus(t);
              const joined = t.joined_players ?? 0;
              const gameTitle = tGames.find((g) => g.id === t.tournament_game_id)?.title;
              const actual = (t as Tournament & { actual_slots?: number }).actual_slots;
              return (
                <div key={t.id} className="rounded-card border border-dark-border p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-semibold text-surface-light">{t.title}</p>
                        {gameTitle && <span className="badge bg-dark-hover text-xs text-surface-light/70">{gameTitle}</span>}
                        <span className={`badge text-xs ${status === 'cancelled' ? 'bg-red-500/15 text-red-400' : status === 'completed' ? 'bg-emerald-500/15 text-emerald-400' : status === 'ongoing' ? 'bg-emerald-500/15 text-emerald-400' : 'bg-aqua/10 text-aqua'}`}>{tournamentStatusLabel(status)}</span>
                        <span className="badge bg-aqua/10 text-xs text-aqua">{joined}/{t.max_players} visible{actual != null && actual !== t.max_players ? ` · ${actual} actual` : ''}</span>
                      </div>
                      <p className="mt-1 text-xs text-surface-light/50">
                        Entry ৳{formatTournamentMoney(t.entry_fee)} · Prize ৳{formatTournamentMoney(t.prize_pool)} · {t.game_mode}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <button onClick={() => openEdit(t)} className="flex items-center gap-1 rounded-btn bg-dark-hover px-2.5 py-1.5 text-xs font-medium text-surface-light hover:bg-dark-border"><Pencil className="h-3.5 w-3.5" /> Edit</button>
                      <button onClick={() => openFields(t)} className="flex items-center gap-1 rounded-btn bg-dark-hover px-2.5 py-1.5 text-xs font-medium text-surface-light hover:bg-dark-border"><ListChecks className="h-3.5 w-3.5" /> Form</button>
                      <button onClick={() => openRoom(t)} className="flex items-center gap-1 rounded-btn bg-dark-hover px-2.5 py-1.5 text-xs font-medium text-surface-light hover:bg-dark-border"><DoorOpen className="h-3.5 w-3.5" /> Room</button>
                      <button onClick={() => openParticipants(t)} className="flex items-center gap-1 rounded-btn bg-aqua/15 px-2.5 py-1.5 text-xs font-medium text-aqua hover:bg-aqua/25"><Users className="h-3.5 w-3.5" /> Participants</button>
                      {t.status !== 'cancelled' && (
                        <button onClick={() => setCancelFor(t)} className="flex items-center gap-1 rounded-btn bg-red-500/10 px-2.5 py-1.5 text-xs font-medium text-red-400 hover:bg-red-500/20"><Ban className="h-3.5 w-3.5" /> Cancel</button>
                      )}
                      <button onClick={() => requestDeleteTournament(t)} className="flex items-center gap-1 rounded-btn bg-red-500/10 px-2.5 py-1.5 text-xs font-medium text-red-400 hover:bg-red-500/20"><Trash2 className="h-3.5 w-3.5" /> Delete</button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Tournament editor */}
      <Modal open={editOpen} onClose={() => setEditOpen(false)} title={editing.id ? 'Edit tournament' : 'New tournament'} size="lg">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-medium text-surface-light/60">Tournament game</label>
            <select className="input-field" value={String(editing.tournament_game_id || '')} onChange={(e) => setEditing((p) => ({ ...p, tournament_game_id: e.target.value }))}>
              <option value="">Select…</option>
              {tGames.map((tg) => <option key={tg.id} value={tg.id}>{tg.title}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-surface-light/60">Title *</label>
            <input className="input-field" value={String(editing.title || '')} onChange={(e) => setEditing((p) => ({ ...p, title: e.target.value }))} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-surface-light/60">Slug (auto from title if empty)</label>
            <input className="input-field" value={String(editing.slug || '')} onChange={(e) => setEditing((p) => ({ ...p, slug: e.target.value }))} />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-medium text-surface-light/60">Description</label>
            <textarea className="input-field min-h-16" value={String(editing.description || '')} onChange={(e) => setEditing((p) => ({ ...p, description: e.target.value }))} />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-medium text-surface-light/60">Rules (one per line)</label>
            <textarea className="input-field min-h-24" value={String(editing.rules || '')} onChange={(e) => setEditing((p) => ({ ...p, rules: e.target.value }))} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-surface-light/60">Prize pool (৳)</label>
            <input type="number" min="0" step="0.01" className="input-field" value={String(editing.prize_pool ?? 0)} onChange={(e) => setEditing((p) => ({ ...p, prize_pool: e.target.value }))} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-surface-light/60">Entry fee (৳)</label>
            <input type="number" min="0" step="0.01" className="input-field" value={String(editing.entry_fee ?? 0)} onChange={(e) => setEditing((p) => ({ ...p, entry_fee: e.target.value }))} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-surface-light/60">Game mode</label>
            <input className="input-field" placeholder="Solo / Duo / Squad" value={String(editing.game_mode || '')} onChange={(e) => setEditing((p) => ({ ...p, game_mode: e.target.value }))} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-surface-light/60">Visible slots (shown to players)</label>
            <input type="number" min="1" className="input-field" value={String(editing.max_players ?? 16)} onChange={(e) => setEditing((p) => ({ ...p, max_players: e.target.value }))} />
            <p className="mt-1 text-xs text-surface-light/40">Players see this number and the tournament shows "Full" when it is reached.</p>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-surface-light/60">Actual slots (real capacity, hidden)</label>
            <input type="number" min="1" className="input-field" value={capacityDraft} onChange={(e) => setCapacityDraft(e.target.value)} />
            <p className="mt-1 text-xs text-surface-light/40">The backend accepts up to this many. Never shown publicly. Must be ≥ visible slots.</p>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-surface-light/60">Registration starts</label>
            <input type="datetime-local" className="input-field" value={String(editing.registration_start || '')} onChange={(e) => setEditing((p) => ({ ...p, registration_start: e.target.value }))} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-surface-light/60">Registration ends</label>
            <input type="datetime-local" className="input-field" value={String(editing.registration_end || '')} onChange={(e) => setEditing((p) => ({ ...p, registration_end: e.target.value }))} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-surface-light/60">Tournament date/time</label>
            <input type="datetime-local" className="input-field" value={String(editing.tournament_at || '')} onChange={(e) => setEditing((p) => ({ ...p, tournament_at: e.target.value }))} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-surface-light/60">Expires at</label>
            <input type="datetime-local" className="input-field" value={String(editing.expires_at || '')} onChange={(e) => setEditing((p) => ({ ...p, expires_at: e.target.value }))} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-surface-light/60">Status</label>
            <select className="input-field" value={String(editing.status || 'upcoming')} onChange={(e) => setEditing((p) => ({ ...p, status: e.target.value }))}>
              {STATUS_OPTIONS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
            <p className="mt-1 text-xs text-surface-light/40">Use "Cancel" on the tournament row to cancel with automatic refunds.</p>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-surface-light/60">Banner image</label>
            <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => setBannerFile(e.target.files?.[0] || null)} className="input-field file:mr-3 file:rounded file:border-0 file:bg-aqua/15 file:px-2 file:py-1 file:text-xs file:text-aqua" />
            {typeof editing.banner_url === 'string' && editing.banner_url && !bannerFile && <img src={editing.banner_url} alt="" className="mt-2 h-16 w-32 rounded object-cover" />}
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button className="btn-secondary" onClick={() => setEditOpen(false)}>Cancel</button>
          <button className="btn-primary" onClick={saveTournament} disabled={savingTournament}>
            {savingTournament && <Loader2 className="h-4 w-4 animate-spin" />}
            {editing.id ? 'Save changes' : 'Create tournament'}
          </button>
        </div>
      </Modal>

      {/* Form builder */}
      <Modal open={!!fieldsFor} onClose={() => setFieldsFor(null)} title={`Registration form — ${fieldsFor?.title || ''}`} size="lg">
        <div className="space-y-3">
          {fields.length === 0 && (
            <p className="text-sm text-surface-light/50">No fields yet. Add questions players must answer when joining.</p>
          )}
          {fields.map((f, i) => (
            <div key={f.id} className="rounded-card border border-dark-border p-3">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div>
                  <label className="mb-1 block text-xs text-surface-light/50">Field key</label>
                  <input className="input-field px-2 py-1.5 text-xs" value={f.field_key} onChange={(e) => updateField(i, { field_key: e.target.value })} />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-surface-light/50">Label</label>
                  <input className="input-field px-2 py-1.5 text-xs" value={f.label} onChange={(e) => updateField(i, { label: e.target.value })} />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-surface-light/50">Type</label>
                  <select className="input-field px-2 py-1.5 text-xs" value={f.field_type} onChange={(e) => updateField(i, { field_type: e.target.value as TournamentFormFieldType })}>
                    {FIELD_TYPES.map((tp) => <option key={tp} value={tp}>{tp}</option>)}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs text-surface-light/50">Max length</label>
                  <input type="number" min="0" className="input-field px-2 py-1.5 text-xs" value={String((f.validation?.maxLength as number) ?? '')} onChange={(e) => updateField(i, { validation: e.target.value ? { maxLength: Number(e.target.value) } : {} })} />
                </div>
                <div className="col-span-2">
                  <label className="mb-1 block text-xs text-surface-light/50">Placeholder</label>
                  <input className="input-field px-2 py-1.5 text-xs" value={f.placeholder || ''} onChange={(e) => updateField(i, { placeholder: e.target.value })} />
                </div>
                {f.field_type === 'select' && (
                  <div className="col-span-2">
                    <label className="mb-1 block text-xs text-surface-light/50">Options (comma separated)</label>
                    <input className="input-field px-2 py-1.5 text-xs" value={f.options.join(', ')} onChange={(e) => updateField(i, { options: e.target.value.split(',').map((o) => o.trim()) })} />
                  </div>
                )}
              </div>
              <div className="mt-2 flex items-center justify-between">
                <label className="flex items-center gap-2 text-xs text-surface-light/70">
                  <input type="checkbox" className="h-4 w-4 accent-aqua" checked={f.required} onChange={(e) => updateField(i, { required: e.target.checked })} />
                  Required
                </label>
                <button onClick={() => deleteField(f)} className="flex items-center gap-1 text-xs font-medium text-red-400 hover:text-red-300"><Trash2 className="h-3.5 w-3.5" /> Remove</button>
              </div>
            </div>
          ))}
          <button onClick={addField} className="btn-secondary w-full"><Plus className="h-4 w-4" /> Add field</button>
          <div className="flex justify-end gap-2">
            <button className="btn-secondary" onClick={() => setFieldsFor(null)}>Close</button>
            <button className="btn-primary" onClick={saveFields}>Save form</button>
          </div>
        </div>
      </Modal>

      {/* Room details */}
      <Modal open={!!roomFor} onClose={() => setRoomFor(null)} title={`Room details — ${roomFor?.title || ''}`} size="md">
        <div className="space-y-4">
          <p className="text-xs text-surface-light/50">Participants see room ID and password only after the release time below.</p>
          <div>
            <label className="mb-1 block text-xs font-medium text-surface-light/60">Room ID</label>
            <input className="input-field" value={roomDraft.room_id} onChange={(e) => setRoomDraft((p) => ({ ...p, room_id: e.target.value }))} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-surface-light/60">Room password</label>
            <input className="input-field" value={roomDraft.room_password} onChange={(e) => setRoomDraft((p) => ({ ...p, room_password: e.target.value }))} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-surface-light/60">Release time</label>
            <input type="datetime-local" className="input-field" value={roomDraft.release_at} onChange={(e) => setRoomDraft((p) => ({ ...p, release_at: e.target.value }))} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-surface-light/60">Instructions</label>
            <textarea className="input-field min-h-20" value={roomDraft.instructions} onChange={(e) => setRoomDraft((p) => ({ ...p, instructions: e.target.value }))} />
          </div>
          <div className="flex justify-end gap-2">
            <button className="btn-secondary" onClick={() => setRoomFor(null)}>Cancel</button>
            <button className="btn-primary" onClick={saveRoom}>Save room details</button>
          </div>
        </div>
      </Modal>

      {/* Participants */}
      <Modal open={!!participantsFor} onClose={() => setParticipantsFor(null)} title={`Participants — ${participantsFor?.title || ''}`} size="lg">
        <div className="space-y-2">
          {participants.length === 0 ? (
            <p className="py-6 text-center text-sm text-surface-light/50">No participants yet.</p>
          ) : (
            participants.map((reg) => {
              const result = reg.tournament_results?.[0];
              return (
                <div key={reg.id} className="rounded-card border border-dark-border p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-surface-light">{reg.profiles?.username || 'User'} <span className="ml-2 font-mono text-xs text-aqua">{reg.confirmation_code}</span></p>
                      <p className="text-xs text-surface-light/50">
                        ৳{formatTournamentMoney(reg.payment_amount)} paid · joined {new Date(reg.joined_at).toLocaleString()}
                      </p>
                      {Object.entries(reg.form_data || {}).length > 0 && (
                        <p className="mt-1 truncate text-xs text-surface-light/40">
                          {Object.entries(reg.form_data).map(([k, v]) => `${k}: ${String(v)}`).join(' · ')}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`badge text-xs ${reg.status === 'cancelled' ? 'bg-red-500/10 text-red-400' : reg.status === 'winner' ? 'bg-gold/15 text-gold' : reg.status === 'completed' ? 'bg-emerald-500/15 text-emerald-400' : 'bg-aqua/10 text-aqua'}`}>
                        {reg.status}{result ? ` · #${result.rank}` : ''}
                      </span>
                      {reg.status !== 'cancelled' && (
                        <>
                          <button onClick={() => openResult(reg)} className="flex items-center gap-1 rounded-btn bg-gold/15 px-2.5 py-1.5 text-xs font-medium text-gold hover:bg-gold/25"><Trophy className="h-3.5 w-3.5" /> Result</button>
                          <button onClick={() => refundParticipant(reg)} className="flex items-center gap-1 rounded-btn bg-red-500/10 px-2.5 py-1.5 text-xs font-medium text-red-400 hover:bg-red-500/20">Refund</button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
          {participants.length > 0 && (
            <button onClick={exportParticipants} className="btn-secondary w-full mt-2">
              <Download className="h-4 w-4" /> Export as JSON
            </button>
          )}
        </div>
      </Modal>

      {/* Result editor */}
      <Modal open={!!resultFor} onClose={() => setResultFor(null)} title="Publish result" size="sm">
        <div className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-surface-light/60">Rank</label>
            <input type="number" min="1" className="input-field" value={String(resultDraft.rank)} onChange={(e) => setResultDraft((p) => ({ ...p, rank: Number(e.target.value) }))} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-surface-light/60">Prize amount (৳) — credited to the player's wallet</label>
            <input type="number" min="0" step="0.01" className="input-field" value={String(resultDraft.prize_amount)} onChange={(e) => setResultDraft((p) => ({ ...p, prize_amount: Number(e.target.value) }))} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-surface-light/60">Notes</label>
            <textarea className="input-field min-h-16" value={resultDraft.notes} onChange={(e) => setResultDraft((p) => ({ ...p, notes: e.target.value }))} />
          </div>
          <label className="flex items-center gap-2 text-sm text-surface-light/80">
            <input type="checkbox" className="h-4 w-4 accent-aqua" checked={resultDraft.published} onChange={(e) => setResultDraft((p) => ({ ...p, published: e.target.checked }))} />
            Publish publicly
          </label>
          <div className="flex justify-end gap-2">
            <button className="btn-secondary" onClick={() => setResultFor(null)}>Cancel</button>
            <button className="btn-primary" onClick={saveResult}>Save result</button>
          </div>
        </div>
      </Modal>

      {/* Cancel tournament confirm */}
      <ConfirmDialog
        open={!!cancelFor}
        title="Cancel tournament"
        message={`Cancel "${cancelFor?.title}"? Every active participant's entry fee will be automatically refunded to their wallet. This cannot be undone.`}
        confirmLabel="Cancel tournament"
        danger
        onConfirm={cancelTournament}
        onCancel={() => setCancelFor(null)}
      />

      {/* Delete tournament confirm */}
      <ConfirmDialog
        open={!!deleteFor}
        title="Delete tournament"
        message={`Permanently delete "${deleteFor?.title}"? This cannot be undone. Completed and cancelled tournaments are deleted without refunds; the wallet money history is always kept.`}
        confirmLabel="Delete"
        danger
        onConfirm={deleteTournament}
        onCancel={() => setDeleteFor(null)}
      />

      {/* Remove game confirm */}      <ConfirmDialog
        open={!!removeGame}
        title="Remove tournament game"
        message={`Remove "${removeGame?.title}" from the Arena? Its tournaments will no longer be visible to players.`}
        confirmLabel="Remove"
        danger
        onConfirm={deleteGame}
        onCancel={() => setRemoveGame(null)}
      />
    </div>
  );
}
