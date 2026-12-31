import { createClient } from '@supabase/supabase-js'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { AdminLobbySnapshot, CleanupTarget, PlayerLobbySnapshot, PublicLobbySnapshot, RoomSummary } from '../domain/tournament'
import type { AutomationDiagnostics, BallotColor, EngineAction, EngineOptions, EngineSnapshot, GameSnapshot } from '../domain/engine'
import type { MarketAction, MarketOptions } from '../domain/market'
import type { DictatorAction } from '../domain/dictator'
import type { Phase } from '../domain/engine'

type Role = 'admin' | 'player' | 'display'
export type AdminAction = 'open_registration' | 'close_registration' | 'start' | 'finish' | 'add' | 'rename' | 'withdraw' | 'restore' | 'reset'
export type PlayerAction = 'join' | 'recover' | 'rotate'
export type TestAction = 'add' | 'fill' | 'remove' | 'scenario'

type RpcError = { error: string }
type RoomId = { p_tournament: string }
type ChangeResult = { ok: true; recoveryCode: string | null }

interface Procedures {
  game25_admin_access: { Args: Record<string, never>; Returns: boolean }
  game25_admin_rooms: { Args: Record<string, never>; Returns: { rooms: RoomSummary[]; testRoomsAvailable?: boolean; cleanupAvailable?: boolean } | RpcError }
  game25_admin_create: { Args: { p_request: string }; Returns: { id: string } | RpcError }
  game25_admin_snapshot: { Args: RoomId; Returns: AdminLobbySnapshot | RpcError }
  game25_admin_change: {
    Args: RoomId & { p_request: string; p_action: AdminAction; p_version: number; p_participant: string | null; p_value: string | null }
    Returns: ChangeResult | RpcError
  }
  game25_player_submit: {
    Args: { p_room: string; p_request: string; p_action: PlayerAction; p_value: string | null }
    Returns: ChangeResult | RpcError
  }
  game25_player_snapshot: { Args: { p_room: string; p_touch: boolean }; Returns: PlayerLobbySnapshot | RpcError }
  game25_player_recovery_code: { Args: RoomId; Returns: { recoveryCode: string | null } | RpcError }
  game25_display_authorize: { Args: RoomId & { p_token: string }; Returns: { ok: true } | RpcError }
  game25_display_snapshot: { Args: RoomId; Returns: PublicLobbySnapshot | RpcError }
  game25_engine_snapshot: { Args: RoomId; Returns: EngineSnapshot | RpcError }
  game25_sync_films: {
    Args: RoomId & { p_durations: Record<string, number> }
    Returns: { ok: true } | RpcError
  }
  game25_presentation: {
    Args: RoomId & { p_game: string | null; p_version: number; p_action: string; p_ms: number | null }
    Returns: { ok: true } | RpcError
  }
  game25_finale_skip: { Args: RoomId; Returns: { ok: true } | RpcError }
  game25_game_history: { Args: RoomId & { p_game: string }; Returns: GameSnapshot | RpcError }
  game25_race_move: {
    Args: RoomId & { p_game: string; p_round: string; p_request: string; p_card: number; p_direction: number; p_target: string }
    Returns: { ok: true } | RpcError
  }
  game25_mutiny_decide: {
    Args: RoomId & { p_game: string; p_round: string; p_request: string; p_kind: string; p_value: string }
    Returns: { ok: true } | RpcError
  }
  game25_admin_diagnostics: { Args: RoomId; Returns: AutomationDiagnostics | RpcError }
  game25_engine_change: {
    Args: RoomId & { p_game: string | null; p_version: number; p_request: string; p_action: EngineAction; p_options: EngineOptions }
    Returns: { ok: true } | RpcError
  }
  game25_minority_vote: {
    Args: RoomId & { p_game: string; p_round: string; p_color: BallotColor }
    Returns: { ok: true } | RpcError
  }
  game25_market_decide: {
    Args: RoomId & { p_game: string; p_round: string | null; p_action: MarketAction; p_options: MarketOptions }
    Returns: { ok: true } | RpcError
  }
  game25_dictator_decide: {
    Args: RoomId & { p_game: string; p_turn: number; p_phase: Phase; p_request: string; p_action: DictatorAction; p_value: string }
    Returns: { ok: true } | RpcError
  }
  game25_test_create: { Args: { p_request: string }; Returns: { id: string } | RpcError }
  game25_test_reset: { Args: RoomId & { p_request: string }; Returns: { id: string } | RpcError }
  game25_test_change: { Args: RoomId & { p_request: string; p_action: TestAction; p_options: EngineOptions }; Returns: { ok: true } | RpcError }
  game25_cleanup_preview: { Args: Record<string, never>; Returns: { items: CleanupTarget[] } | RpcError }
  game25_cleanup_apply: { Args: { p_items: Pick<CleanupTarget, 'id' | 'fingerprint'>[] }; Returns: { deleted: number } | RpcError }
}

type Database = {
  public: {
    Tables: {
      game25_updates: {
        Row: { tournament_id: string; revision: number }
        Insert: never
        Update: never
        Relationships: []
      }
    }
    Views: Record<string, never>
    Functions: { [K in keyof Procedures]: Procedures[K] }
  }
}

export type LobbyClient = SupabaseClient<Database>

const messages: Record<string, string> = {
  offline: 'Utracono połączenie. Trwa ponowne łączenie.',
  connection: 'Nie udało się połączyć z Supabase. Spróbuj ponownie.',
  setup_required: 'Brakuje migracji GAME25 w Supabase. Zastosuj pliki SQL według instrukcji w README.',
  forbidden: 'Ta sesja nie ma dostępu do wybranego widoku.',
  login: 'Logowanie nie powiodło się. Sprawdź adres e-mail i hasło.',
  anonymous_disabled: 'Anonimowe logowanie jest wyłączone w projekcie Supabase.',
  captcha: 'Potwierdź weryfikację bezpieczeństwa i spróbuj ponownie.',
  rate_limited: 'Za dużo prób. Odczekaj chwilę i spróbuj ponownie.',
  room_missing: 'Nie znaleziono pokoju. Sprawdź kod lub zeskanuj QR ponownie.',
  invalid_room: 'Wpisz sześć cyfr z ekranu TV lub ośmioznakowy kod starszego pokoju.',
  registration_closed: 'Rejestracja do tego pokoju jest zamknięta.',
  capacity: 'W turnieju jest już 15 aktywnych uczestników.',
  invalid_name: 'Wpisz imię lub pseudonim o długości od 1 do 32 znaków.',
  name_taken: 'Ta nazwa jest już zajęta w tym turnieju.',
  invalid_recovery: 'Kod odzyskiwania jest nieprawidłowy lub wygasł.',
  not_registered: 'W tej przeglądarce nie ma sesji uczestnika dla tego pokoju.',
  session_revoked: 'Dostęp z tego urządzenia wygasł. Użyj aktualnego kodu odzyskiwania.',
  session_in_use: 'Ta sesja jest przypisana do innego uczestnika w tym pokoju.',
  state_changed: 'Stan turnieju się zmienił. Sprawdź dane i ponów operację.',
  participant_missing: 'Nie znaleziono uczestnika w tym turnieju.',
  finished: 'Turniej został zakończony.',
  invalid_request: 'Nie udało się wykonać tej operacji. Spróbuj ponownie.',
  server: 'Serwer nie mógł wykonać operacji. Spróbuj ponownie.',
  code_collision: 'Nie udało się wydać unikalnego kodu. Spróbuj ponownie.',
  game_active: 'Najpierw rozlicz lub anuluj bieżącą konkurencję.',
  game_paused: 'Konkurencja jest wstrzymana.',
  invalid_phase: 'Ta operacja jest niedostępna w bieżącym etapie.',
  invalid_vote: 'Wybierz drużynę czerwoną, niebieską lub zieloną.',
  already_voted: 'Twój głos w tej rundzie został już zapisany.',
  not_eligible: 'Ta sesja nie ma prawa głosować w tej konkurencji.',
  missing_votes: 'Brakuje głosów. Poczekaj lub podaj powód zamknięcia rundy.',
  config_locked: 'Konfiguracja została zablokowana przy rozpoczęciu rozgrywki.',
  invalid_config: 'Sprawdź liczbę rund, czas obu faz i sposób ujawniania.',
  dict_choose_tester: 'Wybierz uczestnika, który ma testować rolę lub pozycję Lidera.',
  dict_invalid_tester: 'Wybierz aktywnego uczestnika tego turnieju, który nie jest botem.',
  dict_role_unavailable: 'Zwykły Faszysta występuje od 14 aktywnych uczestników.',
  dict_invalid_position: 'Wybierz pozycję mieszczącą się w aktualnym składzie konkurencji.',
  invalid_timer: 'Przekroczono limit timera lub operacja jest niedostępna.',
  too_few_players: 'Do konkurencji potrzeba co najmniej 10 aktywnych uczestników.',
  module_unavailable: 'Ta konkurencja nie jest jeszcze dostępna.',
  module_completed: 'Ta konkurencja została już rozliczona w tym turnieju.',
  invalid_reason: 'Wpisz powód o długości do 160 znaków.',
  test_only: 'Ta operacja jest dostępna tylko w turnieju testowym.',
  test_archived: 'Ten turniej testowy został zarchiwizowany. Wybierz inny pokój.',
  bot_identity: 'Bot ma własny automatyczny profil i nie otrzymuje kodu dostępu.',
  bot_missing: 'Nie znaleziono bota w tym turnieju.',
  bot_scenario_count: 'Suma głosów w rozkładzie musi odpowiadać liczbie aktywnych botów.',
  bot_scenario_locked: 'Rozkład botów można zmienić przed otwarciem głosowania.',
  bot_job_failed: 'Serwer nie zapisał automatycznych głosów. Sprawdź stan rundy i spróbuj ponownie.',
  automation_unavailable: 'Automatyzacja serwera jest niedostępna. Sprawdź zadanie GAME25 w Supabase Cron.',
  invalid_prices: 'Podaj obie ceny od 0,00 do 5,00 zł, z krokiem 0,10 zł.',
  invalid_change: 'Wybierz posiadany produkt i owoc, którego jeszcze nie sprzedajesz.',
  invalid_secret: 'Wybierz rynek, który chcesz objąć SEKRETEM.',
  invalid_target: 'Ta osoba jest niedostępna dla tej decyzji.',
  nomination_rejected: 'Nominacja odrzucona. Dodano 60 sekund na wybór innego Zastępcy.',
  invalid_reward: 'Wybierz uprawnionego uczestnika albo świadomie zrezygnuj z nagrody.',
  ability_used: 'Zdolność na tę konkurencję została już wykorzystana.',
  invalid_move: 'Wybierz kartę i kierunek ruchu.',
  already_moved: 'Ruch w tej rundzie jest już zatwierdzony.',
  card_used: 'Ta karta została już wykorzystana.',
  missing_moves: 'Brakuje wymaganych ruchów. Poczekaj na decyzje lub anuluj konkurencję z uzasadnieniem.',
  missing_decisions: 'Gra czeka na wszystkie wymagane decyzje.',
  already_decided: 'Decyzja w tej fazie jest już zatwierdzona.',
  invalid_choice: 'Wybierz jedną z dostępnych decyzji.',
  cleanup_changed: 'Lista pokoi do usunięcia się zmieniła. Pobierz podgląd ponownie.',
}

export class LobbyError extends Error {
  constructor(readonly code: string) {
    super(messages[code] ?? messages.server)
  }
}

export function isTransientLobbyError(error: LobbyError | null) {
  return error?.code === 'offline' || error?.code === 'connection' || error?.code === 'server' || error?.code === 'rate_limited'
}

export function asLobbyError(error: unknown): LobbyError {
  return error instanceof LobbyError ? error : new LobbyError('server')
}

const clients = new Map<Role, LobbyClient>()

export function lobbyClient(role: Role): LobbyClient | null {
  const existing = clients.get(role)
  if (existing) return existing

  const url: string | undefined = import.meta.env.VITE_SUPABASE_URL
  const key: string | undefined = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY
  if (!url || !key?.startsWith('sb_publishable_') || key === 'sb_publishable_example') return null
  try {
    const endpoint = new URL(url)
    if (endpoint.protocol !== 'https:' && endpoint.protocol !== 'http:') return null
    const client = createClient<Database>(url, key, {
      auth: { storageKey: `game25-${endpoint.host}-${role}`, persistSession: true, detectSessionInUrl: false },
    })
    clients.set(role, client)
    return client
  } catch {
    return null
  }
}

export async function lobbyRpc<K extends keyof Procedures>(
  client: LobbyClient, name: K, args: Procedures[K]['Args'], signal?: AbortSignal,
): Promise<Exclude<Procedures[K]['Returns'], RpcError>> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) throw new LobbyError('offline')

  const timeout = AbortSignal.timeout(10_000)
  const { data, error, status } = await client.rpc(name, args).abortSignal(signal ? AbortSignal.any([signal, timeout]) : timeout)
  if (error) {
    if (status === 429) throw new LobbyError('rate_limited')
    if (error.code === 'PGRST202' || error.code === '42883') throw new LobbyError('setup_required')
    if (error.code === '42501') throw new LobbyError('forbidden')
    if (error.code === 'PGRST301' || error.code === 'PGRST303') throw new LobbyError('connection')
    if (error.code === 'P0001' && ['game_active', 'bot_identity', 'bot_scenario_count', 'bot_job_failed'].includes(error.message)) {
      throw new LobbyError(error.message)
    }
    throw new LobbyError(error.code ? 'server' : 'connection')
  }
  const payload: unknown = data
  if (payload && typeof payload === 'object' && 'error' in payload) throw new LobbyError(String(payload.error))
  if (payload === null) throw new LobbyError('server')
  return payload as Exclude<Procedures[K]['Returns'], RpcError>
}

function authFailure(error: { code?: string; status?: number }, fallback: string): LobbyError {
  if (error.code === 'anonymous_provider_disabled') return new LobbyError('anonymous_disabled')
  if (error.code === 'captcha_failed') return new LobbyError('captcha')
  if (error.status === 429) return new LobbyError('rate_limited')
  if (!error.status || error.status >= 500) return new LobbyError('connection')
  return new LobbyError(fallback)
}

export async function signInAdmin(client: LobbyClient, email: string, password: string, captchaToken?: string) {
  const { error } = await client.auth.signInWithPassword({ email, password, options: { captchaToken } })
  if (error) throw authFailure(error, 'login')
  return true
}

export async function ensureAnonymous(client: LobbyClient, captchaToken?: string) {
  const current = await client.auth.getSession()
  if (current.error && current.error.status !== 400) throw authFailure(current.error, 'forbidden')
  if (current.data.session) {
    if (!current.data.session.user.is_anonymous) throw new LobbyError('forbidden')
    return current.data.session.user.id
  }
  const { data, error } = await client.auth.signInAnonymously({ options: { captchaToken } })
  if (error) throw authFailure(error, 'forbidden')
  if (!data.user) throw new LobbyError('server')
  return data.user.id
}
