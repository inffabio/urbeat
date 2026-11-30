import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { FulfillmentType } from '../../../shared/enums/fulfillment-type.enum';
import { PaymentMethod } from '../../../shared/enums/payment-method.enum';
import { buildOrderTicketLines, buildTestTicketLines, ticketRoles } from '../order-ticket.builder';
import { PrintableOrder, PrintableOrderItem, PrintingConfig } from '../seller-printing.models';
import { encodeTicketLines } from './escpos-encoder';

/**
 * Parity contract between the dashboard renderer and the C# renderer the Android print agent
 * downloads from the API: both read `escpos-golden.json` and both must reproduce the same bytes.
 * The dashboard prints from the browser/Bluetooth; the agent prints from the server payload; a
 * difference here is a ticket that looks different depending on who printed it.
 *
 * Regenerate the hex after an intentional layout change with
 * `WRITE_GOLDEN=1 npx jest --no-coverage src/app/features/seller-printing/escpos/escpos-golden.spec.ts`
 * and update the C# expectations in the same commit.
 */

interface GoldenConfig {
  storeName: string;
  printerName: string;
  paperWidth: '58mm' | '80mm';
  copies: number;
  autoCut: boolean;
  printKitchenCopy: boolean;
  printCounterCopy: boolean;
  printCustomerReceipt: boolean;
  printLogo: boolean;
  highlightOrderNumber: boolean;
  printPhoneNumber: boolean;
  printAddress: boolean;
  printOrderNotes: boolean;
  printDeliveryDriver: boolean;
  printItemOptions: boolean;
  itemPriceLayout: 'auto' | 'two-lines';
  footerText: string;
}

interface GoldenItem {
  name: string;
  quantity: number;
  unitPrice: number;
  variationName?: string;
  weightGrams?: number;
  optionNames?: string[];
  notes?: string;
}

interface GoldenOrder {
  code: string;
  customerName?: string;
  customerPhoneNumber?: string;
  deliveryDriverName?: string;
  fulfillmentType?: number;
  paymentMethod?: number;
  itemsSummary?: string;
  items?: GoldenItem[];
  total: number;
  createdAtUtc: string;
  addressSummary?: string;
  notes?: string;
}

interface GoldenCase {
  name: string;
  config: GoldenConfig;
  order: GoldenOrder;
  targetLabel: string;
  now: string;
  orderHex?: string;
  testHex?: string;
}

interface GoldenFile {
  description: string;
  cases: GoldenCase[];
}

const goldenPath = join(__dirname, 'escpos-golden.json');
const golden: GoldenFile = JSON.parse(readFileSync(goldenPath, 'utf8')) as GoldenFile;

function configOf(source: GoldenConfig): PrintingConfig {
  return {
    presetId: '',
    printerName: source.printerName,
    storeName: source.storeName,
    connectionType: 'wifi',
    paperWidth: source.paperWidth,
    copies: source.copies,
    autoCut: source.autoCut,
    autoPrint: false,
    printKitchenCopy: source.printKitchenCopy,
    printCounterCopy: source.printCounterCopy,
    printCustomerReceipt: source.printCustomerReceipt,
    printLogo: source.printLogo,
    highlightOrderNumber: source.highlightOrderNumber,
    footerText: source.footerText,
    savedMacAddress: '',
    wifiIpAddress: '192.168.0.42',
    wifiPort: 9100,
    printPhoneNumber: source.printPhoneNumber,
    printAddress: source.printAddress,
    printOrderNotes: source.printOrderNotes,
    printDeliveryDriver: source.printDeliveryDriver,
    printItemOptions: source.printItemOptions,
    itemPriceLayout: source.itemPriceLayout,
    adapterId: 'wifi-escpos',
    logoUrl: ''
  };
}

function itemOf(source: GoldenItem): PrintableOrderItem {
  const item: PrintableOrderItem = {
    name: source.name,
    quantity: source.quantity,
    unitPrice: source.unitPrice
  };
  if (source.variationName !== undefined) item.variationName = source.variationName;
  if (source.weightGrams !== undefined) item.weightGrams = source.weightGrams;
  if (source.optionNames !== undefined) item.optionNames = source.optionNames;
  if (source.notes !== undefined) item.notes = source.notes;
  return item;
}

function orderOf(source: GoldenOrder): PrintableOrder {
  const order: PrintableOrder = {
    code: source.code,
    total: source.total,
    createdAtUtc: source.createdAtUtc,
    items: (source.items ?? []).map(itemOf)
  };
  if (source.customerName !== undefined) order.customerName = source.customerName;
  if (source.customerPhoneNumber !== undefined) order.customerPhoneNumber = source.customerPhoneNumber;
  if (source.deliveryDriverName !== undefined) order.deliveryDriverName = source.deliveryDriverName;
  if (source.fulfillmentType !== undefined) order.fulfillmentType = source.fulfillmentType as FulfillmentType;
  if (source.paymentMethod !== undefined) order.paymentMethod = source.paymentMethod as PaymentMethod;
  if (source.itemsSummary !== undefined) order.itemsSummary = source.itemsSummary;
  if (source.addressSummary !== undefined) order.addressSummary = source.addressSummary;
  if (source.notes !== undefined) order.notes = source.notes;
  return order;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Mirrors `EscPosAdapterBase.printOrder`: copies outer, roles inner, one stream per ticket. */
function orderPayload(goldenCase: GoldenCase, config: PrintingConfig, order: PrintableOrder): string {
  let hex = '';
  for (let copy = 0; copy < config.copies; copy++) {
    for (const role of ticketRoles(config)) {
      hex += toHex(encodeTicketLines(buildOrderTicketLines(order, config, role, copy), config.autoCut));
    }
  }
  return hex;
}

/** Mirrors `EscPosAdapterBase.printTestPage`, with the render time pinned to the fixture. */
function testPayload(goldenCase: GoldenCase, config: PrintingConfig): string {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(goldenCase.now));
  try {
    let hex = '';
    for (let copy = 0; copy < config.copies; copy++) {
      const lines = buildTestTicketLines(config, copy, goldenCase.targetLabel);
      hex += toHex(encodeTicketLines(lines, config.autoCut));
    }
    return hex;
  } finally {
    jest.useRealTimers();
  }
}

const computed = golden.cases.map((goldenCase) => {
  const config = configOf(goldenCase.config);
  return {
    goldenCase,
    orderHex: orderPayload(goldenCase, config, orderOf(goldenCase.order)),
    testHex: testPayload(goldenCase, config)
  };
});

if (process.env['WRITE_GOLDEN'] === '1') {
  for (const { goldenCase, orderHex, testHex } of computed) {
    goldenCase.orderHex = orderHex;
    goldenCase.testHex = testHex;
  }
  writeFileSync(goldenPath, `${JSON.stringify(golden, null, 2)}\n`, 'utf8');
}

describe('escpos golden fixtures', () => {
  it('loaded every case of the shared fixture', () => {
    expect(golden.cases.length).toBeGreaterThanOrEqual(4);
  });

  for (const { goldenCase, orderHex, testHex } of computed) {
    describe(goldenCase.name, () => {
      it('prints the order exactly like the server-side renderer', () => {
        expect(goldenCase.orderHex).toBe(orderHex);
      });

      it('prints the test page exactly like the server-side renderer', () => {
        expect(goldenCase.testHex).toBe(testHex);
      });
    });
  }
});
