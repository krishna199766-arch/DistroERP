/** Screen layout for every master: list columns, form tabs and fields. The API config validates; this one draws. */
import { schemeText, SchemeRule } from '@calc/pricing';

export type UiType = 'text' | 'number' | 'decimal' | 'check' | 'date' | 'select' | 'lookup' | 'password' | 'slabs';

export interface UiField {
  name: string;
  label: string;
  type: UiType;
  required?: boolean;
  options?: { value: string; label: string }[];
  /** For type 'lookup': master entity whose /lookup feeds the drop-down. */
  lookup?: string;
  placeholder?: string;
  hint?: string;
  /** Spans both form columns. */
  wide?: boolean;
}

export interface UiColumn {
  key: string;
  label: string;
  align?: 'right';
  /** Dotted path for related values, e.g. "taxCode.name". */
  path?: string;
  /** Text worked out from the whole row (e.g. "Buy 10 get 1 free"). */
  format?: (row: Record<string, any>) => string;
}

export interface Screen {
  title: string;
  menuKey: string;
  list: UiColumn[];
  tabs: { label: string; fields: UiField[] }[];
  defaults: Record<string, unknown>;
}

const opt = (...v: string[]) => v.map((x) => ({ value: x, label: x.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase()) }));

export const STATES = [
  ['01', 'Jammu & Kashmir'], ['02', 'Himachal Pradesh'], ['03', 'Punjab'], ['04', 'Chandigarh'], ['05', 'Uttarakhand'],
  ['06', 'Haryana'], ['07', 'Delhi'], ['08', 'Rajasthan'], ['09', 'Uttar Pradesh'], ['10', 'Bihar'], ['11', 'Sikkim'],
  ['12', 'Arunachal Pradesh'], ['13', 'Nagaland'], ['14', 'Manipur'], ['15', 'Mizoram'], ['16', 'Tripura'],
  ['17', 'Meghalaya'], ['18', 'Assam'], ['19', 'West Bengal'], ['20', 'Jharkhand'], ['21', 'Odisha'],
  ['22', 'Chhattisgarh'], ['23', 'Madhya Pradesh'], ['24', 'Gujarat'], ['26', 'Dadra & Nagar Haveli and Daman & Diu'],
  ['27', 'Maharashtra'], ['29', 'Karnataka'], ['30', 'Goa'], ['31', 'Lakshadweep'], ['32', 'Kerala'],
  ['33', 'Tamil Nadu'], ['34', 'Puducherry'], ['35', 'Andaman & Nicobar'], ['36', 'Telangana'],
  ['37', 'Andhra Pradesh'], ['38', 'Ladakh'],
].map(([value, name]) => ({ value, label: `${value} - ${name}` }));

const partyTabs = (kind: 'customer' | 'supplier'): Screen['tabs'] => [
  {
    label: 'General',
    fields: [
      { name: 'code', label: 'Code', type: 'text', placeholder: 'Auto if blank' },
      { name: 'name', label: 'Name', type: 'text', required: true },
      { name: 'billType', label: 'Bill type', type: 'select', options: opt('CREDIT', 'CASH') },
      { name: 'contactPerson', label: 'Contact person', type: 'text' },
      { name: 'address1', label: 'Address line 1', type: 'text', wide: true },
      { name: 'address2', label: 'Address line 2', type: 'text', wide: true },
      { name: 'city', label: 'City / town', type: 'text' },
      { name: 'district', label: 'District', type: 'text' },
      { name: 'pincode', label: 'PIN code', type: 'text' },
      { name: 'phone', label: 'Phone', type: 'text' },
      { name: 'mobile', label: 'Mobile (for SMS)', type: 'text' },
      { name: 'email', label: 'E-mail', type: 'text' },
      { name: 'isActive', label: 'Active', type: 'check' },
    ],
  },
  {
    label: 'GST & licences',
    fields: [
      { name: 'gstRegType', label: 'GST registration', type: 'select', required: true, options: opt('REGULAR', 'COMPOSITION', 'UNREGISTERED', 'CONSUMER') },
      { name: 'gstin', label: 'GSTIN', type: 'text', placeholder: '33ABCDE1234F1Z5' },
      { name: 'stateCode', label: 'State (place of supply)', type: 'select', options: STATES },
      { name: 'pan', label: 'PAN', type: 'text' },
      { name: 'dlNo1', label: 'Drug licence no. 1', type: 'text' },
      { name: 'dlNo2', label: 'Drug licence no. 2', type: 'text' },
      { name: 'dlExpiry', label: 'Licence expiry', type: 'date' },
      { name: 'fssai', label: 'FSSAI no.', type: 'text' },
    ],
  },
  {
    label: kind === 'customer' ? 'Credit & sales' : 'Credit',
    fields: [
      { name: 'groupId', label: 'Account group', type: 'lookup', lookup: 'accountGroups' },
      { name: 'openingBalance', label: 'Opening balance', type: 'decimal' },
      { name: 'openingDrCr', label: 'Dr / Cr', type: 'select', options: [{ value: 'DR', label: 'Dr (they owe us)' }, { value: 'CR', label: 'Cr (we owe them)' }] },
      { name: 'creditLimit', label: 'Credit limit', type: 'decimal' },
      { name: 'creditDays', label: 'Credit days', type: 'number' },
      ...(kind === 'customer'
        ? ([
            { name: 'maxDueBills', label: 'Max unpaid bills', type: 'number', hint: '0 = no limit' },
            { name: 'interestPct', label: 'Interest on overdue %', type: 'decimal' },
            { name: 'cashDiscPct', label: 'Cash discount %', type: 'decimal' },
            { name: 'repId', label: 'Sales rep', type: 'lookup', lookup: 'reps' },
            { name: 'areaId', label: 'Area / beat', type: 'lookup', lookup: 'areas' },
            ...(kind === 'customer' ? [{ name: 'priceLevelId', label: 'Price level', type: 'lookup' as const, lookup: 'priceLevels', hint: 'Retail / wholesale / stockist: sets this customer’s normal rates' }] : []),
            { name: 'allowBilling', label: 'Allow billing', type: 'check' },
            { name: 'allowReturns', label: 'Allow returns', type: 'check' },
            { name: 'smsConsent', label: 'Agreed to receive SMS', type: 'check' },
          ] as UiField[])
        : []),
    ],
  },
];

const partyList: UiColumn[] = [
  { key: 'code', label: 'Code' },
  { key: 'name', label: 'Name' },
  { key: 'city', label: 'City' },
  { key: 'mobile', label: 'Mobile' },
];

export const SCREENS: Record<string, Screen> = {
  products: {
    title: 'Product',
    menuKey: 'master.product',
    list: [
      { key: 'code', label: 'Code' },
      { key: 'name', label: 'Name' },
      { key: 'mrp', label: 'MRP', align: 'right' },
      { key: 'tax', label: 'GST', path: 'taxCode.name' },
    ],
    defaults: { uom: 'NOS', packSize: 1, allowSale: true, allowPurchase: true, allowReturn: true, allowDiscount: true, allowOnline: true, isActive: true },
    tabs: [
      {
        label: 'General',
        fields: [
          { name: 'code', label: 'Code', type: 'text', placeholder: 'Auto if blank' },
          { name: 'name', label: 'Name', type: 'text', required: true },
          { name: 'altName', label: 'Alternate name', type: 'text' },
          { name: 'manufacturerId', label: 'Manufacturer / brand', type: 'lookup', lookup: 'manufacturers' },
          { name: 'categoryId', label: 'Category', type: 'lookup', lookup: 'productCategories' },
          { name: 'barcode', label: 'Barcode / EAN', type: 'text' },
          { name: 'allowSale', label: 'Allow sale', type: 'check' },
          { name: 'allowPurchase', label: 'Allow purchase', type: 'check' },
          { name: 'allowReturn', label: 'Allow sales return', type: 'check' },
          { name: 'isActive', label: 'Active', type: 'check' },
        ],
      },
      {
        label: 'GST',
        fields: [
          { name: 'hsnCode', label: 'HSN code', type: 'text' },
          { name: 'taxCodeId', label: 'GST rate', type: 'lookup', lookup: 'taxCodes', required: true },
          { name: 'taxInclusive', label: 'Rates include tax', type: 'check' },
        ],
      },
      {
        label: 'Packing & rates',
        fields: [
          { name: 'uom', label: 'Unit (UOM)', type: 'select', options: opt('NOS', 'PCS', 'BOX', 'KGS', 'GMS', 'LTR', 'MLT', 'PAC', 'BTL', 'STRIP') },
          { name: 'packSize', label: 'Pack size', type: 'decimal' },
          { name: 'unitsPerCase', label: 'Units per case', type: 'number' },
          { name: 'sellMultiples', label: 'Sell only in multiples of', type: 'number', hint: '0 = any quantity' },
          { name: 'mrp', label: 'MRP', type: 'decimal' },
          { name: 'saleRate', label: 'Sale rate', type: 'decimal' },
          { name: 'ptr', label: 'PTR (price to retailer)', type: 'decimal' },
          { name: 'pts', label: 'PTS (price to stockist)', type: 'decimal' },
          { name: 'costRate', label: 'Cost rate', type: 'decimal' },
        ],
      },
      {
        label: 'Controls',
        fields: [
          { name: 'allowDiscount', label: 'Allow discount in billing', type: 'check' },
          { name: 'allowOnline', label: 'Allow online order (customer web ordering)', type: 'check' },
          { name: 'maxDiscountPct', label: 'Max discount %', type: 'decimal' },
          { name: 'minMarginPct', label: 'Min margin %', type: 'decimal' },
          { name: 'reorderLevel', label: 'Reorder level', type: 'decimal' },
          { name: 'minStock', label: 'Min stock', type: 'decimal' },
          { name: 'maxStock', label: 'Max stock', type: 'decimal' },
          { name: 'scheduleH', label: 'Schedule H item', type: 'check' },
        ],
      },
      {
        label: 'Details',
        fields: [
          { name: 'shelfLifeDays', label: 'Shelf life (days)', type: 'number' },
          { name: 'minShelfLifeDays', label: 'Min shelf life on receipt (days)', type: 'number' },
          { name: 'rackNo', label: 'Rack no.', type: 'text' },
        ],
      },
    ],
  },
  customers: {
    title: 'Customer',
    menuKey: 'master.customer',
    list: partyList,
    defaults: { billType: 'CREDIT', gstRegType: 'UNREGISTERED', stateCode: '33', openingDrCr: 'DR', allowBilling: true, allowReturns: true, isActive: true },
    tabs: partyTabs('customer'),
  },
  suppliers: {
    title: 'Supplier',
    menuKey: 'master.supplier',
    list: partyList,
    defaults: { billType: 'CREDIT', gstRegType: 'REGULAR', stateCode: '33', openingDrCr: 'CR', isActive: true },
    tabs: partyTabs('supplier'),
  },
  banks: {
    title: 'Bank account',
    menuKey: 'master.bank',
    list: [
      { key: 'code', label: 'Code' },
      { key: 'name', label: 'Name' },
      { key: 'address1', label: 'Branch' },
    ],
    defaults: { openingDrCr: 'DR', isActive: true },
    tabs: [
      {
        label: 'General',
        fields: [
          { name: 'code', label: 'Code', type: 'text', placeholder: 'Auto if blank' },
          { name: 'name', label: 'Account name', type: 'text', required: true, placeholder: 'e.g. HDFC current a/c' },
          { name: 'address1', label: 'Branch', type: 'text' },
          { name: 'contactPerson', label: 'Account number', type: 'text' },
          { name: 'dlNo1', label: 'IFSC', type: 'text', placeholder: 'SBIN0001234' },
          { name: 'groupId', label: 'Account group', type: 'lookup', lookup: 'accountGroups' },
          { name: 'openingBalance', label: 'Opening balance', type: 'decimal' },
          { name: 'openingDrCr', label: 'Dr / Cr', type: 'select', options: [{ value: 'DR', label: 'Dr (money in bank)' }, { value: 'CR', label: 'Cr (overdraft)' }] },
          { name: 'isActive', label: 'Active', type: 'check' },
        ],
      },
    ],
  },
  ledgers: {
    title: 'Ledger account',
    menuKey: 'master.ledger',
    list: [
      { key: 'code', label: 'Code' },
      { key: 'name', label: 'Name' },
      { key: 'group', label: 'Group', path: 'group.name' },
    ],
    defaults: { openingDrCr: 'DR', isActive: true },
    tabs: [
      {
        label: 'General',
        fields: [
          { name: 'code', label: 'Code', type: 'text', placeholder: 'Auto if blank' },
          { name: 'name', label: 'Account name', type: 'text', required: true, placeholder: 'e.g. Rent, Salary, Furniture' },
          { name: 'groupId', label: 'Account group', type: 'lookup', lookup: 'accountGroups', required: true },
          { name: 'openingBalance', label: 'Opening balance', type: 'decimal' },
          { name: 'openingDrCr', label: 'Dr / Cr', type: 'select', options: [{ value: 'DR', label: 'Dr (asset / expense)' }, { value: 'CR', label: 'Cr (liability / income)' }] },
          { name: 'isActive', label: 'Active', type: 'check' },
        ],
      },
    ],
  },
  schemes: {
    title: 'Scheme / offer',
    menuKey: 'master.scheme',
    list: [
      { key: 'code', label: 'Code' },
      { key: 'name', label: 'Name' },
      { key: 'offer', label: 'Offer', format: (r) => schemeText(r as SchemeRule) },
      { key: 'on', label: 'On', format: (r) => r.product?.name ?? r.category?.name ?? r.manufacturer?.name ?? 'All products' },
      { key: 'for', label: 'For', format: (r) => r.customer?.name ?? (r.area ? `Area ${r.area.name}` : 'All customers') },
      { key: 'validTo', label: 'Valid to' },
      { key: 'isActive', label: 'Active' },
    ],
    defaults: { type: 'FREE_QTY', isActive: true, validFrom: new Date().toISOString().slice(0, 10) },
    tabs: [
      {
        label: 'Offer',
        fields: [
          { name: 'code', label: 'Code', type: 'text', placeholder: 'Auto if blank' },
          { name: 'name', label: 'Scheme name', type: 'text', required: true, placeholder: 'e.g. Summer 10+1 on cups' },
          {
            name: 'type', label: 'Type', type: 'select', required: true,
            options: [{ value: 'FREE_QTY', label: 'Free quantity (buy X get Y free)' }, { value: 'DISCOUNT', label: 'Discount % (from a minimum quantity)' }],
          },
          { name: 'buyQty', label: 'Buy (units)', type: 'decimal', hint: 'Free quantity: for every this many billed…' },
          { name: 'freeQty', label: 'Get free (units)', type: 'decimal', hint: '…this many go free. 10 + 1 on 25 units gives 2 free.' },
          { name: 'discPct', label: 'Discount %', type: 'decimal', hint: 'Discount schemes only' },
          { name: 'minQty', label: 'Minimum quantity', type: 'decimal', hint: 'Discount schemes: from this quantity on a bill line (blank = any)' },
          { name: 'slabs', label: 'Slabs (optional)', type: 'slabs', wide: true, hint: 'e.g. from 10 get 1, from 25 get 3. The highest slab reached applies (free per multiple of it). Slabs replace the single values above.' },
          { name: 'validFrom', label: 'Valid from', type: 'date', required: true },
          { name: 'validTo', label: 'Valid to', type: 'date', required: true },
          { name: 'isActive', label: 'Active', type: 'check' },
        ],
      },
      {
        label: 'Applies to',
        fields: [
          { name: 'productId', label: 'Product', type: 'lookup', lookup: 'products', hint: 'Pick one product, one category or one manufacturer; leave all blank for every product' },
          { name: 'categoryId', label: 'Category', type: 'lookup', lookup: 'productCategories' },
          { name: 'manufacturerId', label: 'Manufacturer / brand', type: 'lookup', lookup: 'manufacturers' },
          { name: 'customerId', label: 'Only this customer', type: 'lookup', lookup: 'customers', hint: 'Leave customer and area blank for all customers' },
          { name: 'areaId', label: 'Only customers in area', type: 'lookup', lookup: 'areas' },
          { name: 'remarks', label: 'Remarks', type: 'text', wide: true, placeholder: 'e.g. manufacturer circular no.' },
        ],
      },
    ],
  },
  priceLevels: {
    title: 'Price level',
    menuKey: 'master.priceLevel',
    list: [
      { key: 'code', label: 'Code' },
      { key: 'name', label: 'Name' },
      { key: 'discPct', label: '% off standard', align: 'right' },
      { key: 'customers', label: 'Customers', align: 'right', path: '_count.customers' },
      { key: 'rates', label: 'List rates', align: 'right', path: '_count.rates' },
    ],
    defaults: { isActive: true },
    tabs: [
      {
        label: 'Level',
        fields: [
          { name: 'code', label: 'Code', type: 'text', required: true, placeholder: 'e.g. WHOLESALE' },
          { name: 'name', label: 'Name', type: 'text', required: true },
          { name: 'discPct', label: '% off the standard rate', type: 'decimal', hint: 'Used for products without a rate on this level’s price list (Master → Price lists)' },
          { name: 'isActive', label: 'Active', type: 'check' },
        ],
      },
    ],
  },
  customerRates: {
    title: 'Customer special rate',
    menuKey: 'master.customerRate',
    list: [
      { key: 'customer', label: 'Customer', path: 'customer.name' },
      { key: 'product', label: 'Product', path: 'product.name' },
      { key: 'normal', label: 'Normal rate', align: 'right', path: 'product.saleRate' },
      { key: 'rate', label: 'Special rate', align: 'right', format: (r) => (Number(r.rate) > 0 ? String(r.rate) : '—') },
      { key: 'discPct', label: 'Disc %', align: 'right', format: (r) => (Number(r.discPct) > 0 ? String(r.discPct) : '—') },
      { key: 'validTo', label: 'Valid to', format: (r) => (r.validTo ? new Date(r.validTo).toLocaleDateString('en-IN', { timeZone: 'UTC' }) : 'No end') },
      { key: 'isActive', label: 'Active' },
    ],
    defaults: { isActive: true },
    tabs: [
      {
        label: 'Rate',
        fields: [
          { name: 'customerId', label: 'Customer', type: 'lookup', lookup: 'customers', required: true },
          { name: 'productId', label: 'Product', type: 'lookup', lookup: 'products', required: true },
          { name: 'rate', label: 'Special rate (before GST)', type: 'decimal', hint: 'Replaces the normal rate on this customer’s bills; blank keeps the normal rate' },
          { name: 'discPct', label: 'Standing discount %', type: 'decimal', hint: 'Given on every bill to this customer for this product' },
          { name: 'validFrom', label: 'Valid from', type: 'date', hint: 'Blank = from now' },
          { name: 'validTo', label: 'Valid to', type: 'date', hint: 'Blank = no end date' },
          { name: 'isActive', label: 'Active', type: 'check' },
          { name: 'remarks', label: 'Remarks', type: 'text', wide: true, placeholder: 'e.g. agreed on annual contract' },
        ],
      },
    ],
  },
  manufacturers: {
    title: 'Manufacturer / brand',
    menuKey: 'master.manufacturer',
    list: [
      { key: 'code', label: 'Code' },
      { key: 'name', label: 'Name' },
    ],
    defaults: { allowBilling: true, isActive: true },
    tabs: [
      {
        label: 'General',
        fields: [
          { name: 'code', label: 'Code', type: 'text', placeholder: 'Auto if blank' },
          { name: 'name', label: 'Name', type: 'text', required: true },
          { name: 'shortName', label: 'Short name', type: 'text' },
          { name: 'retailMarginPct', label: 'Retail margin %', type: 'decimal' },
          { name: 'wholesaleMarginPct', label: 'Wholesale margin %', type: 'decimal' },
          { name: 'creditDays', label: 'Credit days', type: 'number' },
          { name: 'allowBilling', label: 'Allow billing', type: 'check' },
          { name: 'isActive', label: 'Active', type: 'check' },
        ],
      },
    ],
  },
  productCategories: {
    title: 'Product category',
    menuKey: 'master.productCategory',
    list: [{ key: 'name', label: 'Name' }],
    defaults: { isActive: true },
    tabs: [
      {
        label: 'General',
        fields: [
          { name: 'name', label: 'Name', type: 'text', required: true },
          { name: 'isActive', label: 'Active', type: 'check' },
        ],
      },
    ],
  },
  taxCodes: {
    title: 'Tax code (GST)',
    menuKey: 'master.tax',
    list: [
      { key: 'code', label: 'Code' },
      { key: 'name', label: 'Name' },
      { key: 'igst', label: 'IGST %', align: 'right' },
      { key: 'cess', label: 'Cess %', align: 'right' },
    ],
    defaults: { isActive: true },
    tabs: [
      {
        label: 'General',
        fields: [
          { name: 'code', label: 'Code', type: 'text', required: true },
          { name: 'name', label: 'Name', type: 'text', required: true },
          { name: 'igst', label: 'IGST % (inter-state)', type: 'decimal' },
          { name: 'cgst', label: 'CGST %', type: 'decimal', hint: 'Normally half of IGST' },
          { name: 'sgst', label: 'SGST %', type: 'decimal', hint: 'Normally half of IGST' },
          { name: 'cess', label: 'Cess %', type: 'decimal' },
          { name: 'isExempt', label: 'Exempt', type: 'check' },
          { name: 'isActive', label: 'Active', type: 'check' },
        ],
      },
    ],
  },
  loyaltyGifts: {
    title: 'Loyalty gift',
    menuKey: 'master.loyalty',
    list: [
      { key: 'code', label: 'Code' },
      { key: 'name', label: 'Gift' },
      { key: 'points', label: 'Points', align: 'right' },
    ],
    defaults: { isActive: true },
    tabs: [
      {
        label: 'General',
        fields: [
          { name: 'code', label: 'Code', type: 'text', placeholder: 'auto' },
          { name: 'name', label: 'Gift', type: 'text', required: true },
          { name: 'points', label: 'Points needed', type: 'number', required: true },
          { name: 'isActive', label: 'Active', type: 'check' },
        ],
      },
    ],
  },
  godowns: {
    title: 'Godown',
    menuKey: 'master.godown',
    list: [
      { key: 'code', label: 'Code' },
      { key: 'name', label: 'Name' },
      { key: 'kind', label: 'Kind', format: (r) => (r.kind === 'DAMAGE' ? 'Expiry & damage' : 'Normal') },
      { key: 'isSaleable', label: 'Saleable', format: (r) => (r.isSaleable ? 'Yes' : 'No') },
      { key: 'isDefault', label: 'Default', format: (r) => (r.isDefault ? 'Main (default)' : '') },
      { key: 'address', label: 'Address' },
    ],
    defaults: { kind: 'NORMAL', isSaleable: true, isActive: true },
    tabs: [
      {
        label: 'General',
        fields: [
          { name: 'code', label: 'Code', type: 'text', required: true },
          { name: 'name', label: 'Name', type: 'text', required: true },
          {
            name: 'kind', label: 'Kind', type: 'select', required: true,
            options: [{ value: 'NORMAL', label: 'Normal (saleable stock)' }, { value: 'DAMAGE', label: 'Expiry & damage (not saleable)' }],
            hint: 'Expired and damaged goods are kept in a damage godown: never billed and not counted in stock value.',
          },
          { name: 'isSaleable', label: 'Saleable (bills can be made from it)', type: 'check' },
          { name: 'address', label: 'Address', type: 'text', wide: true },
          { name: 'isActive', label: 'Active', type: 'check' },
        ],
      },
    ],
  },
  areas: {
    title: 'Area / beat',
    menuKey: 'master.area',
    list: [
      { key: 'name', label: 'Name' },
      { key: 'type', label: 'Type' },
      { key: 'city', label: 'City' },
    ],
    defaults: { type: 'AREA', isActive: true },
    tabs: [
      {
        label: 'General',
        fields: [
          { name: 'name', label: 'Name', type: 'text', required: true },
          { name: 'type', label: 'Type', type: 'select', required: true, options: opt('AREA', 'MARKET', 'SALES_BEAT', 'DELIVERY_BEAT') },
          { name: 'city', label: 'City', type: 'text' },
          { name: 'isActive', label: 'Active', type: 'check' },
        ],
      },
    ],
  },
  reps: {
    title: 'Sales rep',
    menuKey: 'master.rep',
    list: [
      { key: 'code', label: 'Code' },
      { key: 'name', label: 'Name' },
      { key: 'mobile', label: 'Mobile' },
    ],
    defaults: { isActive: true },
    tabs: [
      {
        label: 'General',
        fields: [
          { name: 'code', label: 'Code', type: 'text', placeholder: 'Auto if blank' },
          { name: 'name', label: 'Name', type: 'text', required: true },
          { name: 'mobile', label: 'Mobile', type: 'text' },
          { name: 'email', label: 'E-mail', type: 'text' },
          { name: 'monthlyTarget', label: 'Monthly target', type: 'decimal' },
          { name: 'commissionPct', label: 'Commission %', type: 'decimal' },
          { name: 'isActive', label: 'Active', type: 'check' },
        ],
      },
    ],
  },
  accountGroups: {
    title: 'Account group',
    menuKey: 'master.accountGroup',
    list: [
      { key: 'name', label: 'Name' },
      { key: 'parent', label: 'Under', path: 'parent.name' },
      { key: 'nature', label: 'Nature' },
    ],
    defaults: { nature: 'ASSET' },
    tabs: [
      {
        label: 'General',
        fields: [
          { name: 'name', label: 'Name', type: 'text', required: true },
          { name: 'parentId', label: 'Under group', type: 'lookup', lookup: 'accountGroups' },
          { name: 'nature', label: 'Nature', type: 'select', required: true, options: opt('ASSET', 'LIABILITY', 'INCOME', 'EXPENSE') },
          { name: 'sequence', label: 'Display order', type: 'number' },
        ],
      },
    ],
  },
  users: {
    title: 'User',
    menuKey: 'security.users',
    list: [
      { key: 'username', label: 'Username' },
      { key: 'fullName', label: 'Name' },
      { key: 'role', label: 'Role', path: 'role.name' },
    ],
    defaults: { isActive: true },
    tabs: [
      {
        label: 'General',
        fields: [
          { name: 'username', label: 'Username', type: 'text', required: true },
          { name: 'fullName', label: 'Full name', type: 'text', required: true },
          { name: 'roleId', label: 'Role', type: 'lookup', lookup: 'roles', required: true },
          { name: 'password', label: 'Password', type: 'password', hint: 'At least 8 characters. Leave blank to keep the current one.' },
          { name: 'email', label: 'E-mail', type: 'text' },
          { name: 'mobile', label: 'Mobile', type: 'text' },
          { name: 'isActive', label: 'Active', type: 'check' },
        ],
      },
    ],
  },
};
