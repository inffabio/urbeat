/**
 * Contratos do comunicado de plataforma ("Enviar Comunicado / Suporte").
 *
 * Atenção: o WebApi não registra conversor global de enums, então `channel` e `audience`
 * trafegam como NÚMERO — ao contrário de `SubscriptionBillingSettings.defaultChannel`, que
 * carrega `JsonStringEnumConverter` no DTO e viaja como nome. Um envio com string aqui
 * resulta em 400.
 */
export enum AnnouncementChannel {
  InApp = 1,
  Email = 2,
  Both = 3,
}

export enum AnnouncementAudience {
  AllSellers = 1,
  SpecificSeller = 2,
}

export const ANNOUNCEMENT_CHANNEL_OPTIONS: ReadonlyArray<{
  value: AnnouncementChannel;
  label: string;
  hint: string;
}> = [
  { value: AnnouncementChannel.InApp, label: 'Sininho', hint: 'Só aparece na central de notificações.' },
  { value: AnnouncementChannel.Email, label: 'E-mail', hint: 'Enviado para o e-mail cadastrado.' },
  { value: AnnouncementChannel.Both, label: 'Sininho e e-mail', hint: 'Melhor alcance.' },
];

export const ANNOUNCEMENT_AUDIENCE_OPTIONS: ReadonlyArray<{
  value: AnnouncementAudience;
  label: string;
}> = [
  { value: AnnouncementAudience.AllSellers, label: 'Todos os lojistas' },
  { value: AnnouncementAudience.SpecificSeller, label: 'Um lojista específico' },
];

export interface CreatePlatformAnnouncementRequest {
  title: string;
  message: string;
  channel: AnnouncementChannel;
  audience: AnnouncementAudience;
  targetSellerUserId?: string | null;
}

export interface PlatformAnnouncement {
  id: string;
  title: string;
  message: string;
  channel: AnnouncementChannel;
  audience: AnnouncementAudience;
  targetSellerUserId?: string | null;
  createdByUserId?: string | null;
  recipientCount: number;
  createdAtUtc: string;
}
