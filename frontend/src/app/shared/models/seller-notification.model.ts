export enum NotificationType {
  NewOrder = 1,
  OrderReceived = 2,
  OrderPreparing = 3,
  OrderReady = 4,
  OrderOnDelivery = 5,
  OrderDelivered = 6,
  OrderCancelled = 7,
  SubscriptionDueSoon = 8,
  SubscriptionOverdue = 9,
  StoreBlockedBySubscription = 10,
  PrintAgentOffline = 11,
}

/**
 * Tabela de origem do item na central unificada: os pedidos vêm de `Notification`
 * e a cobrança/comunicados vêm da caixa de entrada do lojista.
 */
export enum SellerNotificationSource {
  Order = 1,
  Billing = 2,
  Announcement = 3,
}

export interface SellerNotification {
  id: string;
  /** Pedido de origem; nulo para avisos de cobrança e comunicados. */
  orderId?: string | null;
  source?: SellerNotificationSource;
  /** Tipo transacional; nulo para itens da caixa de entrada. */
  type?: NotificationType | null;
  title: string;
  message: string;
  /** Destino opcional ao abrir o item (por exemplo, `/app/mensalidade`). */
  linkUrl?: string | null;
  isRead: boolean;
  createdAtUtc: string;
}

export interface SellerNotificationsResponse {
  unreadCount: number;
  items: SellerNotification[];
}

/** Espelha `SellerInboxItemKind` no backend. */
export enum SellerInboxItemKind {
  Billing = 1,
  Announcement = 2,
}

/**
 * Payload do evento SignalR `ReceiveSellerInboxItem`. Diferente do evento de pedido, ele
 * identifica a origem pelo `kind` — não carrega `source` nem `type`.
 */
export interface SellerInboxItemEvent {
  id: string;
  kind: SellerInboxItemKind;
  channel: number;
  title: string;
  message: string;
  linkUrl?: string | null;
  isRead: boolean;
  createdAtUtc: string;
}
