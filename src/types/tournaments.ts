import type { Game, Profile } from '@/types';

export type TournamentStatus = 'upcoming' | 'registration_open' | 'full' | 'ongoing' | 'completed' | 'cancelled';
export type TournamentFormFieldType = 'text' | 'textarea' | 'number' | 'select' | 'checkbox';
export type RegistrationStatus = 'registered' | 'cancelled' | 'completed' | 'winner';

export interface TournamentGame {
  id: string;
  game_id: string | null;
  title: string;
  slug: string;
  poster_url: string;
  enabled: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
  games?: Game;
}

export interface Tournament {
  id: string;
  game_id: string | null;
  tournament_game_id: string | null;
  title: string;
  slug: string;
  description: string;
  rules: string;
  banner_url: string | null;
  prize_pool: number | string;
  entry_fee: number | string;
  game_mode: string;
  max_players: number;
  registration_start: string | null;
  registration_end: string | null;
  tournament_at: string | null;
  expires_at: string | null;
  status: TournamentStatus;
  created_at: string;
  updated_at: string;
  joined_players?: number;
}

export interface TournamentFormField {
  id: string;
  tournament_id: string;
  field_key: string;
  label: string;
  field_type: TournamentFormFieldType;
  placeholder: string | null;
  options: string[];
  validation: Record<string, unknown>;
  required: boolean;
  sort_order: number;
  created_at: string;
}

export interface TournamentRegistration {
  id: string;
  tournament_id: string;
  user_id: string;
  form_data: Record<string, unknown>;
  payment_amount: number | string;
  status: RegistrationStatus;
  confirmation_code: string;
  joined_at: string;
  updated_at: string;
  tournaments?: Tournament;
  profiles?: Profile;
}

export interface TournamentPayment {
  id: string;
  registration_id: string;
  user_id: string;
  amount: number | string;
  status: 'paid' | 'refunded';
  wallet_transaction_id: string | null;
  refunded_transaction_id: string | null;
  created_at: string;
  refunded_at: string | null;
}

export interface TournamentRoomDetails {
  tournament_id: string;
  room_id: string | null;
  room_password: string | null;
  release_at: string | null;
  instructions: string;
  updated_at: string;
}

export interface TournamentResult {
  id: string;
  tournament_id: string;
  registration_id: string;
  rank: number;
  prize_amount: number | string;
  notes: string;
  published: boolean;
  prize_paid: boolean;
  created_at: string;
  updated_at: string;
}
