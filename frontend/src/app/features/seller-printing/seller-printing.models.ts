import { FulfillmentType } from '../../shared/enums/fulfillment-type.enum';
import { OrderStatus } from '../../shared/enums/order-status.enum';
import { PaymentMethod } from '../../shared/enums/payment-method.enum';

export type PrinterConnectionType = 'android-bluetooth' | 'browser-print' | 'mock' | 'wifi' | 'local-agent';
export type PrinterPaperWidth = '58mm' | '80mm';

/**
 * Who prints an accepted order. Unlike the connection type (a property of the device showing the
 * dashboard), this is a store-level routing decision: the backend fixes the channel on the job the
 * moment the order is accepted.
 */
export type PrintDeliveryMode = 'browser' | 'server-agent';

/** Pairing state of the Android device that claims accepted orders for this store. */
export interface PrintAgentStatus {
  paired: boolean;
  deviceName: string | null;
  platform: string | null;
  appVersion: string | null;
  lastSeenAtUtc: string | null;
  isOnline: boolean;
}

/** Short-lived, single-use code the seller types into the Android app to pair it. */
export interface PrintAgentPairingCode {
  code: string;
  expiresAtUtc: string;
}

/**
 * A ticket the paired phone could not print. The device never retries these by itself, so the seller
 * is the one who fixes the printer and asks for a reprint.
 */
export interface PrintAgentAttentionJob {
  cursor: number;
  orderId: string;
  orderCode: string;
  /** `failed` means the printer certainly did not print; `ambiguous` means nobody knows. */
  status: 'failed' | 'ambiguous';
  attemptCount: number;
  lastError: string | null;
  acceptedAtUtc: string;
  updatedAtUtc: string | null;
}

export interface PrintAgentAttentionJobsResponse {
  items: PrintAgentAttentionJob[];
}

/** Cursor of the pending job queued by a reprint request. */
export interface PrintAgentReprintResponse {
  cursor: number;
}

/**
 * Every transport has exactly one adapter. Kept next to the transport type so the page and the
 * service cannot drift apart: a transport added here must also be registered in
 * `PrinterAdapterRegistry`, and a transport missing here prints nothing.
 */
export function adapterIdForConnection(connectionType: PrinterConnectionType): string {
  switch (connectionType) {
    case 'local-agent': return 'local-agent';
    case 'wifi': return 'wifi-escpos';
    case 'browser-print': return 'browser-print';
    case 'mock': return 'mock';
    default: return 'escpos-bluetooth';
  }
}

/** `auto` splits the item price line only when it does not fit the paper. */
export type PrinterItemPriceLayout = 'auto' | 'two-lines';

export interface LocalAgentStatus {
  available: boolean;
  mode: 'local-agent';
  printers: string[];
  message: string;
}

export interface PrinterPresetResponse {
  id: string;
  name: string;
  manufacturer: string;
  connectionType: string;
  paperWidth: string;
  commandSet: string;
  adapterId: string;
  description: string;
  isActive: boolean;
}

export interface PrinterPreset {
  id: string;
  name: string;
  manufacturer: string;
  connectionType: PrinterConnectionType;
  paperWidth: PrinterPaperWidth;
  commandSet: 'esc-pos' | 'browser';
  description: string;
}

export interface PrintingConfig {
  presetId: string;
  printerName: string;
  /** Store name printed in the header when `printLogo` is on; falls back to `printerName`. */
  storeName: string;
  connectionType: PrinterConnectionType;
  paperWidth: PrinterPaperWidth;
  copies: number;
  autoCut: boolean;
  autoPrint: boolean;
  printKitchenCopy: boolean;
  printCounterCopy: boolean;
  printCustomerReceipt: boolean;
  printLogo: boolean;
  highlightOrderNumber: boolean;
  footerText: string;
  /** Bluetooth MAC of the paired printer. Wi-Fi printers use `wifiIpAddress` instead. */
  savedMacAddress: string;
  /** IPv4 of the ESC/POS printer on the store LAN; empty when the connection is not Wi-Fi. */
  wifiIpAddress: string;
  wifiPort: number;
  /**
   * Store-level delivery channel of accepted orders. `browser` keeps the dashboard queue; the paired
   * Android device owns the queue when this is `server-agent`.
   */
  deliveryMode: PrintDeliveryMode;
  /** Receipt content toggles — every one defaults to on so the ticket keeps today's content. */
  printPhoneNumber: boolean;
  printAddress: boolean;
  printOrderNotes: boolean;
  printDeliveryDriver: boolean;
  /** Item options/additionals; the per-item note is always printed. */
  printItemOptions: boolean;
  /** How the item price line is laid out on the paper. */
  itemPriceLayout: PrinterItemPriceLayout;
  /**
   * True once the seller picked the transport on this device instead of inheriting it from the
   * printer preset. Device memory only: it decides whether the local choice beats the store row and
   * whether the choice is worth saving to the server. Never sent to the API.
   */
  connectionTypeExplicit?: boolean;
  adapterId: string;
  logoUrl: string;
}

export interface PrintableOrderItem {
  name: string;
  quantity: number;
  unitPrice: number;
  /** Product identity for size/fixed_weight/legacy modes: "Grande", "500 g". */
  variationName?: string;
  /** Only for variable_weight products; the price is already included in `unitPrice`. */
  weightGrams?: number;
  /** Modifier names already normalized by the item mapper; option prices are not transported. */
  optionNames?: string[];
  /** Per-item note, independent from the order-level `PrintableOrder.notes`. */
  notes?: string;
}

export interface PrintableOrder {
  orderId?: string;
  /** Stable idempotency key shared by dashboard and local print agent. */
  operationKey?: string;
  code: string;
  customerName?: string;
  customerPhoneNumber?: string;
  /** Motoboy assigned to the order; printed when present. */
  deliveryDriverName?: string;
  fulfillmentType?: FulfillmentType;
  paymentMethod?: PaymentMethod;
  status?: OrderStatus;
  itemsSummary?: string;
  items?: PrintableOrderItem[];
  subtotal?: number;
  deliveryFee?: number;
  total: number;
  createdAtUtc: string;
  addressSummary?: string;
  notes?: string;
}

export interface PrintResult {
  ok: boolean;
  mode: PrinterConnectionType;
  message: string;
  printedAtUtc: string;
  /** False when retrying could duplicate physical output (agent ambiguous state). */
  retryable?: boolean;
  /** True when the agent crashed around the spooler call and physical output is unknown. */
  uncertain?: boolean;
}

/** Payload pushed by the backend only for the Received -> Preparing acceptance transition. */
export interface OrderAcceptedForPrintingEvent {
  orderId: string;
  storeId?: string;
  orderCode?: string;
  sequence?: number;
  acceptedAtUtc?: string;
}

export interface PendingPrintJob {
  cursor: number;
  orderId: string;
  storeId: string;
  orderCode: string;
  acceptanceSequence: number;
  acceptedAtUtc: string;
  status: 'pending' | 'ambiguous' | 'completed';
  attemptCount: number;
  lastError?: string | null;
}

export interface PendingPrintJobsResponse {
  items: PendingPrintJob[];
  nextCursor: number;
  hasMore: boolean;
}

export interface RecordPrintJobResultRequest {
  success: boolean;
  ambiguous?: boolean;
  operationKey: string;
  message?: string | null;
}

export type AutomaticPrintStatus = 'queued' | 'printing' | 'retrying' | 'printed' | 'failed';

export interface AutomaticPrintJob {
  key: string;
  orderId: string;
  orderCode: string;
  acceptanceSequence: number;
  acceptedAtUtc: string;
  printerName: string;
  profileId: string;
  attempt: number;
  maxAttempts: number;
  status: AutomaticPrintStatus;
  message: string;
  nextRetryAtUtc?: string;
  updatedAtUtc: string;
}
