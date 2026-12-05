import { useCallback, useEffect, useRef, useState } from 'react';
import { Search, UserPlus, UserMinus, Loader2, Scale, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useToast } from '@/context/ToastContext';
import { useWallet } from '@/context/WalletContext';
import { formatCurrency, formatDateTime } from '@/lib/utils';
import ConfirmDialog from '@/components/ConfirmDialog';

interface UserHit {
  id: string;
  email: string;
  username: string | null;
  balance: number | string | null;
}

interface AuditRow {
  id: string;
  direction: 'credit' | 'debit';
  amount: number | string;
  reason: string | null;
  created_at: string;
  target_user_id: string;
  profiles?: { username?: string } | null;
}

export default function BalanceAdjustSection() {
  const { showToast } = useToast();
  const { refreshWallet } = useWallet();

  const [emailQuery, setEmailQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [hits, setHits] = useState<UserHit[]>([]);
  const [selected, setSelected] = useState<UserHit | null>(null);

  const [direction, setDirection] = useState<'credit' | 'debit'>('credit');
  const [amount, setAmount] = useState('');
  const [adjustReason, setAdjustReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [auditLoading, setAuditLoading] = useState(true);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const fetchAudit = useCallback(async () => {
    setAuditLoading(true);
    const { data } = await supabase
      .from('admin_balance_adjustments')
      .select('*, profiles(username)')
      .order('created_at', { ascending: false })
      .limit(25);
    setAudit((data as AuditRow[]) || []);
    setAuditLoading(false);
  }, []);

  useEffect(() => { fetchAudit(); }, [fetchAudit]);

  useEffect(() => () => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
  }, []);

  const runSearch = (value: string) => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      const query = value.trim();
      if (!query) { setHits([]); return; }
      setSearching(true);
      const { data, error } = await supabase.rpc('admin_search_users_by_email', { p_email: query, p_limit: 20 });
      setSearching(false);
      if (error) { showToast(error.message, 'error'); return; }
      setHits((data as UserHit[]) || []);
    }, 350);
  };

  const submitAdjustment = async () => {
    if (!selected || saving) return;
    const amt = Number(amount);
    if (!amt || amt <= 0) { showToast('Enter a valid amount', 'error'); return; }
    setSaving(true);
    const { error } = await supabase.rpc('admin_adjust_balance', {
      p_target_user_id: selected.id,
      p_direction: direction,
      p_amount: amt,
      p_reason: adjustReason.trim() || null,
    });
    setSaving(false);
    setConfirmOpen(false);
    if (error) { showToast(error.message, 'error'); return; }
    showToast(`Balance ${direction === 'credit' ? 'added to' : 'deducted from'} ${selected.username || selected.email}`, 'success');
    setAmount(''); setAdjustReason('');
    const updatedHits = hits.map((h) => (h.id === selected.id
      ? { ...h, balance: direction === 'credit' ? Number(h.balance || 0) + amt : Number(h.balance || 0) - amt }
      : h));
    setHits(updatedHits);
    setSelected(updatedHits.find((h) => h.id === selected.id) || null);
    fetchAudit();
    refreshWallet();
  };

  return (
    <div className="space-y-6">
      <div className="admin-card p-5">
        <h2 className="mb-4 flex items-center gap-2 font-semibold text-surface-light"><Scale className="h-5 w-5 text-aqua" /> Balance adjustment</h2>
        {!selected ? (
          <div>
            <label className="text-sm text-surface-light/70">Search user by email
              <div className="relative mt-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-surface-light/40" />
                <input
                  type="email"
                  value={emailQuery}
                  onChange={(e) => { setEmailQuery(e.target.value); runSearch(e.target.value); }}
                  placeholder="player@example.com"
                  className="input-field pl-9"
                />
                {searching && <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-surface-light/40" />}
              </div>
            </label>
            {hits.length > 0 && (
              <div className="mt-3 divide-y divide-dark-border rounded-btn border border-dark-border">
                {hits.map((hit) => (
                  <button key={hit.id} onClick={() => setSelected(hit)} className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left hover:bg-dark-hover">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-surface-light">{hit.username || 'Unnamed player'}</p>
                      <p className="truncate text-xs text-surface-light/50">{hit.email}</p>
                    </div>
                    <span className="text-sm text-green-400">৳ {formatCurrency(hit.balance || 0)}</span>
                  </button>
                ))}
              </div>
            )}
            {!searching && emailQuery.trim() && hits.length === 0 && (
              <p className="mt-3 text-sm text-surface-light/50">No accounts match that email.</p>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-btn border border-dark-border bg-dark-surface p-4">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-surface-light">{selected.username || 'Unnamed player'}</p>
                <p className="truncate text-xs text-surface-light/50">{selected.email}</p>
                <p className="mt-1 text-sm text-green-400">Current balance: ৳ {formatCurrency(selected.balance || 0)}</p>
              </div>
              <button onClick={() => { setSelected(null); setEmailQuery(''); setHits([]); setAmount(''); setAdjustReason(''); }} className="rounded-btn p-2 text-surface-light/50 hover:bg-dark-hover hover:text-surface-light" title="Change user">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <button type="button" onClick={() => setDirection('credit')} className={`rounded-btn border p-3 text-left transition-all ${direction === 'credit' ? 'border-green-400 bg-green-500/10' : 'border-dark-border hover:border-surface-light/30'}`}>
                <span className="flex items-center gap-2 text-sm font-semibold text-surface-light"><UserPlus className="h-4 w-4 text-green-400" /> Add balance</span>
                <span className="text-xs opacity-70">Credit the player's wallet</span>
              </button>
              <button type="button" onClick={() => setDirection('debit')} className={`rounded-btn border p-3 text-left transition-all ${direction === 'debit' ? 'border-red-400 bg-red-500/10' : 'border-dark-border hover:border-surface-light/30'}`}>
                <span className="flex items-center gap-2 text-sm font-semibold text-surface-light"><UserMinus className="h-4 w-4 text-red-400" /> Deduct balance</span>
                <span className="text-xs opacity-70">Debit the player's wallet</span>
              </button>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="text-sm text-surface-light/70">Amount (৳)<input required type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className="input-field mt-1" /></label>
              <label className="text-sm text-surface-light/70">Reason (optional, saved in history)<input value={adjustReason} onChange={(e) => setAdjustReason(e.target.value)} placeholder="e.g. Bonus reward" className="input-field mt-1" /></label>
            </div>
            <button onClick={() => setConfirmOpen(true)} disabled={saving || !amount} className="btn-primary">
              {direction === 'credit' ? <UserPlus className="h-4 w-4" /> : <UserMinus className="h-4 w-4" />}
              {direction === 'credit' ? 'Add balance' : 'Deduct balance'}
            </button>
          </div>
        )}
      </div>

      <div className="admin-card overflow-hidden">
        <div className="border-b border-dark-border px-5 py-4"><h3 className="font-semibold text-surface-light">Adjustment history</h3></div>
        {auditLoading ? (
          <p className="p-5 text-sm text-surface-light/50">Loading history...</p>
        ) : audit.length === 0 ? (
          <p className="p-5 text-sm text-surface-light/50">No adjustments recorded yet.</p>
        ) : (
          <div className="divide-y divide-dark-border">
            {audit.map((row) => (
              <div key={row.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-surface-light">{row.profiles?.username || row.target_user_id.slice(0, 8)}</p>
                  <p className="truncate text-xs text-surface-light/45">{row.reason || 'No reason given'} · {formatDateTime(row.created_at)}</p>
                </div>
                <span className="text-sm font-semibold text-surface-light">{row.direction === 'credit' ? '+' : '-'} ৳ {formatCurrency(row.amount)}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirmOpen}
        title={direction === 'credit' ? 'Add balance' : 'Deduct balance'}
        message={`${direction === 'credit' ? 'Add' : 'Deduct'} ৳ ${formatCurrency(amount || 0)} ${direction === 'credit' ? 'to' : 'from'} ${selected?.username || selected?.email || ''}? This updates the wallet immediately and is recorded in the transaction history.`}
        confirmLabel="Confirm"
        danger={direction === 'debit'}
        onConfirm={submitAdjustment}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
