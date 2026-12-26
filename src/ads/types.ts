export interface InterstitialAdResult {
  readonly shown: boolean;
  readonly reason?: string;
}

export interface RewardedAdResult {
  readonly rewarded: boolean;
  readonly ecpmEstimate?: number;
  readonly reason?: string;
}

export interface AdProvider {
  readonly name: string;
  init(): Promise<void>;
  isRewardedReady(): boolean;
  showInterstitial(placement: string): Promise<InterstitialAdResult>;
  showRewarded(placement: string): Promise<RewardedAdResult>;
}

export interface AdAudioController {
  isEnabled(): boolean;
  setEnabled(enabled: boolean): void;
}

export type AdTransitionMoment = 'match_over' | 'tournament_elimination' | 'lobby';

export interface AdUiStateSnapshot {
  readonly isHandActive: boolean;
  readonly moment: AdTransitionMoment | 'active_hand' | 'other';
}

/**
 * Recompensas locales puramente temporales o de flujo PvE offline.
 */
export type ClientOnlyRewardScope = 'local_pve_second_chance' | 'local_cosmetic_preview_1h';

/**
 * Recompensas con valor competitivo, monetario u online.
 * PROHIBIDO acreditar desde el cliente o localStorage.
 * Deben validarse exclusivamente server-side mediante SSV (Server-Side Verification).
 */
export type ServerVerifiedRewardScope =
  | 'online_currency'
  | 'online_ranking'
  | 'online_tournament';

export type AdRewardScope = ClientOnlyRewardScope | ServerVerifiedRewardScope;

/**
 * Contrato documentado para verificación server-side (SSV) en Supabase:
 *
 * 1. El proveedor de anuncios (AdMob SSV / AppLovin MAX / H5 SSV) llama a un
 *    webhook firmado en la Edge Function `AD_REWARD_SSV_ENDPOINT` con:
 *    `transaction_id`, `user_id` (`custom_data`), `ad_unit_id`, `reward_type`, `signature`.
 * 2. La Edge Function verifica la firma criptográfica con las claves públicas del proveedor,
 *    comprueba idempotencia por `transaction_id` y registra el grant en una tabla privada.
 * 3. El cliente reclama el beneficio invocando la RPC `AD_REWARD_SSV_RPC` autenticada
 *    (`auth.uid()`), que aplica el saldo/ranking de forma atómica bajo `SECURITY DEFINER`.
 */
export const AD_REWARD_SSV_ENDPOINT = '/functions/v1/ad-reward-ssv';
export const AD_REWARD_SSV_RPC = 'public.truco_claim_verified_ad_reward';

const CLIENT_ONLY_SCOPES = new Set<string>([
  'local_pve_second_chance',
  'local_cosmetic_preview_1h',
]);

export function assertClientOnlyRewardScope(
  scope: AdRewardScope,
): asserts scope is ClientOnlyRewardScope {
  if (!CLIENT_ONLY_SCOPES.has(scope)) {
    throw new Error(
      `Reward scope "${scope}" requiere verificación server-side (SSV via ${AD_REWARD_SSV_ENDPOINT} / ${AD_REWARD_SSV_RPC}). Prohibido acreditar desde el cliente.`,
    );
  }
}

export const AD_PLACEMENT_INTERSTITIAL_MATCH_OVER = 'match_over_quick_pve';
export const AD_PLACEMENT_REWARDED_SECOND_CHANCE = 'tournament_r1_second_chance';
export const AD_PLACEMENT_REWARDED_COSMETIC = 'lobby_cosmetic_preview_1h';
