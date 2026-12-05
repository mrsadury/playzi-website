import { useCallback, useEffect, useState } from 'react';
import { Copy, Download, Plus, RefreshCw, Ticket, Trash2, Ban, Users, Share2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useToast } from '@/context/ToastContext';
import { formatCurrency, formatDateTime } from '@/lib/utils';
import ConfirmDialog from '@/components/ConfirmDialog';

interface PromoRow {
  id: string;
  code: string;
  amount: number | string;
  valid_from: string | null;
  valid_until: string | null;
  max_redemptions: number | null;
  redemption_count: number;
  per_user_once: boolean;
  status: string;
  note: string | null;
  created_at: string;
  purge_after: string | null;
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

const statusBadge: Record<string, string> = {
  active: 'bg-green-500/10 text-green-400',
  expired: 'bg-gold/10 text-gold',
  cancelled: 'bg-red-500/10 text-red-400',
};

export default function PromoCodeSection() {
  const { showToast } = useToast();
  const [codes, setCodes] = useState<PromoRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);

  const [amount, setAmount] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [validFrom, setValidFrom] = useState('');
  const [validUntil, setValidUntil] = useState('');
  const [maxRedemptions, setMaxRedemptions] = useState('');
  const [perUserOnce, setPerUserOnce] = useState(true);
  const [note, setNote] = useState('');

  const [lastBatch, setLastBatch] = useState<PromoRow[]>([]);
  const [cancelFor, setCancelFor] = useState<PromoRow | null>(null);
  const [purgeFor, setPurgeFor] = useState<PromoRow | null>(null);

  const fetchCodes = useCallback(async () => {
    setLoading(true);
    const { data } = await supabase
      .from('promo_codes')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(100);
    setCodes((data as PromoRow[]) || []);
    setLoading(false);
  }, []);

  useEffect(() => { fetchCodes(); }, [fetchCodes]);

  const generate = async (event: React.FormEvent) => {
    event.preventDefault();
    const qty = Number(quantity);
    const amt = Number(amount);
    if (!amt || amt <= 0) { showToast('Enter a valid credit amount', 'error'); return; }
    if (!qty || qty < 1 || qty > 100) { showToast('Quantity must be between 1 and 100', 'error'); return; }
    if (validFrom && validUntil && new Date(validUntil) <= new Date(validFrom)) {
      showToast('Validity end must be after validity start', 'error');
      return;
    }
    setGenerating(true);
    const { data, error } = await supabase.rpc('admin_create_promo_codes', {
      p_amount: amt,
      p_quantity: Math.floor(qty),
      p_valid_from: fromLocalInput(validFrom),
      p_valid_until: fromLocalInput(validUntil),
      p_max_redemptions: maxRedemptions ? Math.floor(Number(maxRedemptions)) : null,
      p_per_user_once: perUserOnce,
      p_note: note.trim() || null,
    });
    setGenerating(false);
    if (error) { showToast(error.message, 'error'); return; }
    const created = (data as { id: string; code: string }[]) || [];
    showToast(`${created.length} promo code${created.length === 1 ? '' : 's'} generated`, 'success');
    setLastBatch(created.map((c) => ({ ...c, amount: amt } as PromoRow)));
    setNote('');
    fetchCodes();
  };

  const copyCode = async (code: string) => {
    await navigator.clipboard.writeText(code);
    showToast('Code copied', 'success');
  };

  const shareBatch = async () => {
    const text = lastBatch.map((c) => c.code).join(', ');
    if (navigator.share) {
      try { await navigator.share({ title: 'PLAYZI promo codes', text }); return; } catch { /* dismissed */ }
    }
    await navigator.clipboard.writeText(text);
    showToast('Codes copied to clipboard', 'success');
  };

  const downloadBatch = () => {
    const payload = {
      generated_at: new Date().toISOString(),
      amount_per_code: amount,
      valid_from: fromLocalInput(validFrom),
      valid_until: fromLocalInput(validUntil),
      max_redemptions: maxRedemptions ? Number(maxRedemptions) : null,
      per_user_once: perUserOnce,
      note: note.trim() || null,
      codes: lastBatch.map((c) => c.code),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `promo-codes-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Batch exported as JSON', 'success');
  };

  const cancelCode = async () => {
    if (!cancelFor) return;
    const { error } = await supabase.rpc('admin_cancel_promo_code', { p_promo_code_id: cancelFor.id });
    setCancelFor(null);
    if (error) showToast(error.message, 'error');
    else { showToast('Promo code cancelled', 'success'); fetchCodes(); }
  };

  const purgeCode = async () => {
    if (!purgeFor) return;
    const { error } = await supabase.rpc('admin_purge_promo_code', { p_promo_code_id: purgeFor.id });
    setPurgeFor(null);
    if (error) showToast(error.message, 'error');
    else { showToast('Promo code removed from history', 'success'); fetchCodes(); }
  };

  const sweepNow = async () => {
    const { data, error } = await supabase.rpc('admin_purge_old_promo_codes');
    if (error) { showToast(error.message, 'error'); return; }
    showToast(`Cleanup done — ${(data as number) || 0} code(s) expired/purged`, 'success');
    fetchCodes();
  };

  return (
    <div className="space-y-6">
      <form onSubmit={generate} className="admin-card p-5">
        <h2 className="mb-4 flex items-center gap-2 font-semibold text-surface-light"><Ticket className="h-5 w-5 text-gold" /> Promo code generator</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <label className="text-sm text-surface-light/70">Credit amount per code (৳)<input required type="number" min="1" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className="input-field mt-1" /></label>
          <label className="text-sm text-surface-light/70">How many codes (1-100)<input required type="number" min="1" max="100" value={quantity} onChange={(e) => setQuantity(e.target.value)} className="input-field mt-1" /></label>
          <label className="text-sm text-surface-light/70">Max total redemptions (empty = unlimited)<input type="number" min="1" value={maxRedemptions} onChange={(e) => setMaxRedemptions(e.target.value)} placeholder="e.g. 100" className="input-field mt-1" /></label>
          <label className="text-sm text-surface-light/70">Valid from (optional)<input type="datetime-local" value={validFrom} onChange={(e) => setValidFrom(e.target.value)} className="input-field mt-1" /></label>
          <label className="text-sm text-surface-light/70">Valid until (optional)<input type="datetime-local" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} className="input-field mt-1" /></label>
          <label className="text-sm text-surface-light/70">Campaign note (internal)<input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Eid campaign" className="input-field mt-1" /></label>
        </div>
        <label className="mt-3 flex items-center gap-2 text-sm text-surface-light/70">
          <input type="checkbox" checked={perUserOnce} onChange={(e) => setPerUserOnce(e.target.checked)} className="h-4 w-4 accent-gold" />
          Each user can redeem only once per code
        </label>
        <button disabled={generating} className="btn-primary mt-4"><Plus className="h-4 w-4" /> {generating ? 'Generating...' : 'Generate promo codes'}</button>
      </form>

      {lastBatch.length > 0 && (
        <div className="admin-card p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-surface-light">Latest batch ({lastBatch.length} codes)</h3>
            <div className="flex gap-2">
              <button onClick={shareBatch} className="btn-secondary px-3 py-1.5 text-xs"><Share2 className="h-3.5 w-3.5" /> Share all</button>
              <button onClick={downloadBatch} className="btn-secondary px-3 py-1.5 text-xs"><Download className="h-3.5 w-3.5" /> Export</button>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            {lastBatch.map((c) => (
              <button key={c.id} onClick={() => copyCode(c.code)} className="flex items-center justify-between gap-2 rounded-btn border border-dark-border bg-dark-surface px-3 py-2 font-mono text-sm text-surface-light transition-all hover:border-gold/50 hover:text-gold">
                {c.code}
                <Copy className="h-3.5 w-3.5 shrink-0 text-surface-light/40" />
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs text-surface-light/40">Tap any code to copy it.</p>
        </div>
      )}

      <div className="admin-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-dark-border px-5 py-4">
          <h2 className="flex items-center gap-2 font-semibold text-surface-light"><Users className="h-4 w-4 text-aqua" /> Generated codes</h2>
          <button onClick={sweepNow} className="btn-secondary px-3 py-1.5 text-xs"><RefreshCw className="h-3.5 w-3.5" /> Expire &amp; clean up</button>
        </div>
        {loading ? (
          <p className="p-5 text-sm text-surface-light/50">Loading codes...</p>
        ) : codes.length === 0 ? (
          <p className="p-5 text-sm text-surface-light/50">No promo codes yet. Generate the first batch above.</p>
        ) : (
          <div className="divide-y divide-dark-border">
            {codes.map((c) => (
              <div key={c.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                <button onClick={() => copyCode(c.code)} className="font-mono text-sm font-semibold text-surface-light hover:text-gold" title="Copy code">
                  {c.code}
                </button>
                <span className="text-sm text-green-400">৳ {formatCurrency(c.amount)}</span>
                <span className={`badge ${statusBadge[c.status] || 'bg-dark-hover text-surface-light/60'}`}>{c.status}</span>
                <span className="text-xs text-surface-light/45">{c.redemption_count}{c.max_redemptions ? ` / ${c.max_redemptions}` : ''} redeemed</span>
                <span className="text-xs text-surface-light/45">
                  {c.valid_from || c.valid_until ? `${c.valid_from ? toLocalInput(c.valid_from).replace('T', ' ') : 'now'} → ${c.valid_until ? toLocalInput(c.valid_until).replace('T', ' ') : 'no end'}` : 'No validity window'}
                </span>
                {c.note && <span className="truncate text-xs text-surface-light/40">{c.note}</span>}
                <span className="ml-auto flex gap-1.5">
                  {c.status === 'active' && (
                    <button onClick={() => setCancelFor(c)} className="flex items-center gap-1 rounded-btn bg-red-500/10 px-2.5 py-1.5 text-xs font-medium text-red-400 hover:bg-red-500/20"><Ban className="h-3.5 w-3.5" /> Cancel</button>
                  )}
                  {['expired', 'cancelled'].includes(c.status) && c.purge_after && new Date(c.purge_after) <= new Date() && (
                    <button onClick={() => setPurgeFor(c)} className="flex items-center gap-1 rounded-btn bg-red-500/10 px-2.5 py-1.5 text-xs font-medium text-red-400 hover:bg-red-500/20"><Trash2 className="h-3.5 w-3.5" /> Remove</button>
                  )}
                </span>
              </div>
            ))}
          </div>
        )}
        <p className="border-t border-dark-border px-5 py-3 text-xs text-surface-light/40">
          Cancelled and expired codes are kept for 3 days, then removed from this list. Redemption records stay in the audit history forever.
        </p>
      </div>

      <ConfirmDialog
        open={!!cancelFor}
        title="Cancel promo code"
        message={`Cancel "${cancelFor?.code}"? Players will no longer be able to redeem it. It will be removed from the list 3 days later.`}
        confirmLabel="Cancel code"
        danger
        onConfirm={cancelCode}
        onCancel={() => setCancelFor(null)}
      />
      <ConfirmDialog
        open={!!purgeFor}
        title="Remove promo code"
        message={`Remove "${purgeFor?.code}" from the list? Past redemptions stay recorded in the audit history.`}
        confirmLabel="Remove"
        danger
        onConfirm={purgeCode}
        onCancel={() => setPurgeFor(null)}
      />
    </div>
  );
}
