import type { Tournament, TournamentStatus } from '@/types/tournaments';

export function formatTournamentMoney(value: number | string): string {
  return Number(value).toLocaleString('en-BD', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

export function getTournamentStatus(tournament: Tournament): TournamentStatus {
  if (tournament.status === 'cancelled' || tournament.status === 'completed' || tournament.status === 'ongoing') {
    return tournament.status;
  }
  if (tournament.joined_players !== undefined && tournament.joined_players >= tournament.max_players) return 'full';
  const now = Date.now();
  if (tournament.registration_end && now > new Date(tournament.registration_end).getTime()) return 'full';
  if (tournament.registration_start && now < new Date(tournament.registration_start).getTime()) return 'upcoming';
  return tournament.status === 'full' ? 'full' : 'registration_open';
}

export function tournamentStatusLabel(status: TournamentStatus): string {
  return {
    upcoming: 'Upcoming',
    registration_open: 'Registration open',
    full: 'Full',
    ongoing: 'Ongoing',
    completed: 'Completed',
    cancelled: 'Cancelled',
  }[status];
}

export function formatTournamentDate(value: string | null): string {
  if (!value) return 'Date to be announced';
  return new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}
