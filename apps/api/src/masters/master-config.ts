/**
 * One entry per master screen. The generic MastersService uses this to list, search, validate,
 * create, update and delete records, so adding a master is mostly adding a config here.
 */
export type FieldType = 'string' | 'int' | 'decimal' | 'bool' | 'date' | 'json';

export interface FieldDef {
  type: FieldType;
  required?: boolean;
  /** Upper-case the value (codes, GSTIN, PAN). */
  upper?: boolean;
  /** Validate with a regex; message shown when it fails. */
  pattern?: RegExp;
  patternMessage?: string;
}

export interface MasterConfig {
  /** Prisma delegate name, e.g. "product". */
  model: string;
  /** Menu key used for permission checks. */
  menuKey: string;
  /** Human name used in messages. */
  label: string;
  /** Rows belong to a company (companyId filter + stamp). */
  companyScoped: boolean;
  /** Fixed filter applied to every query and stamped on create (e.g. party type). */
  fixed?: Record<string, string>;
  fields: Record<string, FieldDef>;
  searchFields: string[];
  orderBy: Record<string, 'asc' | 'desc'>;
  include?: Record<string, unknown>;
  /** Field shown in look-up drop-downs. */
  lookupLabel: string;
  /** If set and `code` is blank on create, generate PREFIX00001 style codes. */
  autoCodePrefix?: string;
  /** Fields never returned to the client. */
  hidden?: string[];
  /** Rules across fields, run on the record as it will be saved; returns error messages. */
  check?: (row: Record<string, unknown>) => string[];
}

const num = (v: unknown) => (v == null || v === '' ? 0 : Number(v));
const time = (v: unknown) => (v ? new Date(v as string).getTime() : null);

const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const PAN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

const partyFields: Record<string, FieldDef> = {
  code: { type: 'string', upper: true },
  name: { type: 'string', required: true },
  groupId: { type: 'int' },
  billType: { type: 'string' },
  contactPerson: { type: 'string' },
  address1: { type: 'string' },
  address2: { type: 'string' },
  city: { type: 'string' },
  district: { type: 'string' },
  pincode: { type: 'string', pattern: /^[1-9][0-9]{5}$/, patternMessage: 'PIN code must be 6 digits' },
  phone: { type: 'string' },
  mobile: { type: 'string', pattern: /^[6-9][0-9]{9}$/, patternMessage: 'Mobile must be a 10-digit Indian number' },
  email: { type: 'string', pattern: /^[^@\s]+@[^@\s]+\.[^@\s]+$/, patternMessage: 'E-mail address looks wrong' },
  gstin: { type: 'string', upper: true, pattern: GSTIN, patternMessage: 'GSTIN must be 15 characters, e.g. 33ABCDE1234F1Z5' },
  gstRegType: { type: 'string' },
  stateCode: { type: 'string' },
  pan: { type: 'string', upper: true, pattern: PAN, patternMessage: 'PAN must look like ABCDE1234F' },
  dlNo1: { type: 'string', upper: true },
  dlNo2: { type: 'string', upper: true },
  dlExpiry: { type: 'date' },
  fssai: { type: 'string' },
  creditLimit: { type: 'decimal' },
  creditDays: { type: 'int' },
  maxDueBills: { type: 'int' },
  interestPct: { type: 'decimal' },
  cashDiscPct: { type: 'decimal' },
  openingBalance: { type: 'decimal' },
  openingDrCr: { type: 'string' },
  repId: { type: 'int' },
  areaId: { type: 'int' },
  priceLevelId: { type: 'int' },
  allowReturns: { type: 'bool' },
  allowBilling: { type: 'bool' },
  smsConsent: { type: 'bool' },
  isActive: { type: 'bool' },
};

const partyInclude = {
  rep: { select: { id: true, name: true } },
  area: { select: { id: true, name: true } },
  group: { select: { id: true, name: true } },
};

export const MASTERS: Record<string, MasterConfig> = {
  taxCodes: {
    model: 'taxCode',
    menuKey: 'master.tax',
    label: 'Tax code',
    companyScoped: true,
    fields: {
      code: { type: 'string', required: true, upper: true },
      name: { type: 'string', required: true },
      igst: { type: 'decimal' },
      cgst: { type: 'decimal' },
      sgst: { type: 'decimal' },
      cess: { type: 'decimal' },
      isExempt: { type: 'bool' },
      isActive: { type: 'bool' },
    },
    searchFields: ['code', 'name'],
    orderBy: { igst: 'asc' },
    lookupLabel: 'name',
  },
  manufacturers: {
    model: 'manufacturer',
    menuKey: 'master.manufacturer',
    label: 'Manufacturer',
    companyScoped: true,
    autoCodePrefix: 'M',
    fields: {
      code: { type: 'string', upper: true },
      name: { type: 'string', required: true },
      shortName: { type: 'string' },
      retailMarginPct: { type: 'decimal' },
      wholesaleMarginPct: { type: 'decimal' },
      creditDays: { type: 'int' },
      allowBilling: { type: 'bool' },
      isActive: { type: 'bool' },
    },
    searchFields: ['code', 'name'],
    orderBy: { name: 'asc' },
    lookupLabel: 'name',
  },
  productCategories: {
    model: 'productCategory',
    menuKey: 'master.productCategory',
    label: 'Product category',
    companyScoped: true,
    fields: { name: { type: 'string', required: true }, isActive: { type: 'bool' } },
    searchFields: ['name'],
    orderBy: { name: 'asc' },
    lookupLabel: 'name',
  },
  products: {
    model: 'product',
    menuKey: 'master.product',
    label: 'Product',
    companyScoped: true,
    autoCodePrefix: 'P',
    fields: {
      code: { type: 'string', upper: true },
      name: { type: 'string', required: true },
      altName: { type: 'string' },
      manufacturerId: { type: 'int' },
      categoryId: { type: 'int' },
      hsnCode: { type: 'string', pattern: /^[0-9]{4,8}$/, patternMessage: 'HSN code must be 4 to 8 digits' },
      taxCodeId: { type: 'int', required: true },
      taxInclusive: { type: 'bool' },
      uom: { type: 'string', upper: true },
      packSize: { type: 'decimal' },
      unitsPerCase: { type: 'int' },
      sellMultiples: { type: 'int' },
      mrp: { type: 'decimal' },
      saleRate: { type: 'decimal' },
      ptr: { type: 'decimal' },
      pts: { type: 'decimal' },
      costRate: { type: 'decimal' },
      allowSale: { type: 'bool' },
      allowPurchase: { type: 'bool' },
      allowReturn: { type: 'bool' },
      allowDiscount: { type: 'bool' },
      allowOnline: { type: 'bool' },
      maxDiscountPct: { type: 'decimal' },
      minMarginPct: { type: 'decimal' },
      reorderLevel: { type: 'decimal' },
      minStock: { type: 'decimal' },
      maxStock: { type: 'decimal' },
      shelfLifeDays: { type: 'int' },
      minShelfLifeDays: { type: 'int' },
      scheduleH: { type: 'bool' },
      rackNo: { type: 'string', upper: true },
      barcode: { type: 'string' },
      isActive: { type: 'bool' },
    },
    searchFields: ['code', 'name', 'barcode', 'hsnCode'],
    orderBy: { name: 'asc' },
    include: {
      manufacturer: { select: { id: true, name: true } },
      category: { select: { id: true, name: true } },
      taxCode: { select: { id: true, name: true } },
    },
    lookupLabel: 'name',
  },
  customers: {
    model: 'party',
    menuKey: 'master.customer',
    label: 'Customer',
    companyScoped: true,
    fixed: { type: 'CUSTOMER' },
    autoCodePrefix: 'C',
    fields: partyFields,
    searchFields: ['code', 'name', 'mobile', 'phone', 'gstin', 'city'],
    orderBy: { name: 'asc' },
    include: partyInclude,
    lookupLabel: 'name',
  },
  suppliers: {
    model: 'party',
    menuKey: 'master.supplier',
    label: 'Supplier',
    companyScoped: true,
    fixed: { type: 'SUPPLIER' },
    autoCodePrefix: 'S',
    fields: partyFields,
    searchFields: ['code', 'name', 'mobile', 'phone', 'gstin', 'city'],
    orderBy: { name: 'asc' },
    include: partyInclude,
    lookupLabel: 'name',
  },
  banks: {
    model: 'party',
    menuKey: 'master.bank',
    label: 'Bank account',
    companyScoped: true,
    fixed: { type: 'BANK' },
    autoCodePrefix: 'B',
    fields: {
      code: { type: 'string', upper: true },
      name: { type: 'string', required: true },
      groupId: { type: 'int' },
      address1: { type: 'string' }, // branch
      contactPerson: { type: 'string' }, // account number (masked in lists)
      dlNo1: { type: 'string', upper: true, pattern: /^[A-Z]{4}0[A-Z0-9]{6}$/, patternMessage: 'IFSC must look like SBIN0001234' }, // IFSC
      openingBalance: { type: 'decimal' },
      openingDrCr: { type: 'string' },
      isActive: { type: 'bool' },
    },
    searchFields: ['code', 'name'],
    orderBy: { name: 'asc' },
    include: { group: { select: { id: true, name: true } } },
    lookupLabel: 'name',
  },
  ledgers: {
    model: 'party',
    menuKey: 'master.ledger',
    label: 'Ledger account',
    companyScoped: true,
    fixed: { type: 'GENERAL' },
    autoCodePrefix: 'L',
    fields: {
      code: { type: 'string', upper: true },
      name: { type: 'string', required: true },
      groupId: { type: 'int', required: true },
      openingBalance: { type: 'decimal' },
      openingDrCr: { type: 'string' },
      isActive: { type: 'bool' },
    },
    searchFields: ['code', 'name'],
    orderBy: { name: 'asc' },
    include: { group: { select: { id: true, name: true } } },
    lookupLabel: 'name',
  },
  schemes: {
    model: 'scheme',
    menuKey: 'master.scheme',
    label: 'Scheme',
    companyScoped: true,
    autoCodePrefix: 'SCH',
    fields: {
      code: { type: 'string', upper: true },
      name: { type: 'string', required: true },
      type: { type: 'string', required: true },
      buyQty: { type: 'decimal' },
      freeQty: { type: 'decimal' },
      minQty: { type: 'decimal' },
      discPct: { type: 'decimal' },
      slabs: { type: 'json' },
      productId: { type: 'int' },
      categoryId: { type: 'int' },
      manufacturerId: { type: 'int' },
      areaId: { type: 'int' },
      customerId: { type: 'int' },
      validFrom: { type: 'date', required: true },
      validTo: { type: 'date', required: true },
      isActive: { type: 'bool' },
      remarks: { type: 'string' },
    },
    searchFields: ['code', 'name', 'product.name', 'manufacturer.name', 'customer.name'],
    orderBy: { validTo: 'desc' },
    include: {
      product: { select: { id: true, name: true } },
      category: { select: { id: true, name: true } },
      manufacturer: { select: { id: true, name: true } },
      area: { select: { id: true, name: true } },
      customer: { select: { id: true, name: true } },
    },
    lookupLabel: 'name',
    check(r) {
      const e: string[] = [];
      if (r.type !== 'FREE_QTY' && r.type !== 'DISCOUNT') e.push('Choose the scheme type: free quantity or discount.');
      const slabs = Array.isArray(r.slabs) ? (r.slabs as Record<string, unknown>[]) : [];
      if (r.slabs != null && !Array.isArray(r.slabs) && typeof r.slabs !== 'object') e.push('Slabs must be a list of rows.');
      if (slabs.length) {
        // Slabs replace the single buy/free or discount values: each needs a minimum and what it gives.
        const mins = slabs.map((x) => num(x.minQty));
        slabs.forEach((x, i) => {
          const at = `Slab ${i + 1}`;
          if (!(num(x.minQty) > 0)) e.push(`${at}: minimum quantity must be more than 0.`);
          if (r.type === 'FREE_QTY' && !(num(x.freeQty) > 0)) e.push(`${at}: enter the free quantity.`);
          if (r.type === 'DISCOUNT' && !(num(x.discPct) > 0 && num(x.discPct) <= 100)) e.push(`${at}: discount % must be more than 0 and at most 100.`);
        });
        if (new Set(mins).size !== mins.length) e.push('Two slabs have the same minimum quantity.');
      } else {
        if (r.type === 'FREE_QTY' && !(num(r.buyQty) > 0 && num(r.freeQty) > 0)) e.push('Enter both "buy" and "free" quantities, e.g. buy 10 get 1 (or add slabs).');
        if (r.type === 'DISCOUNT' && !(num(r.discPct) > 0 && num(r.discPct) <= 100)) e.push('Discount % must be more than 0 and at most 100 (or add slabs).');
      }
      const from = time(r.validFrom);
      const to = time(r.validTo);
      if (from != null && to != null && to < from) e.push('"Valid to" is before "Valid from".');
      if ([r.productId, r.categoryId, r.manufacturerId].filter(Boolean).length > 1) e.push('Apply the scheme to one product, one category or one manufacturer (or leave all three blank for every product).');
      if (r.areaId && r.customerId) e.push('Apply the scheme to one area or one customer, not both (leave both blank for all customers).');
      return e;
    },
  },
  priceLevels: {
    model: 'priceLevel',
    menuKey: 'master.priceLevel',
    label: 'Price level',
    companyScoped: true,
    fields: {
      code: { type: 'string', required: true, upper: true },
      name: { type: 'string', required: true },
      discPct: { type: 'decimal' },
      isActive: { type: 'bool' },
    },
    searchFields: ['code', 'name'],
    orderBy: { name: 'asc' },
    include: { _count: { select: { customers: true, rates: true } } },
    lookupLabel: 'name',
    check(r) {
      return num(r.discPct) > 100 ? ['Discount % cannot be more than 100.'] : [];
    },
  },
  customerRates: {
    model: 'customerRate',
    menuKey: 'master.customerRate',
    label: 'Special rate',
    companyScoped: true,
    fields: {
      customerId: { type: 'int', required: true },
      productId: { type: 'int', required: true },
      rate: { type: 'decimal' },
      discPct: { type: 'decimal' },
      validFrom: { type: 'date' },
      validTo: { type: 'date' },
      isActive: { type: 'bool' },
      remarks: { type: 'string' },
    },
    searchFields: ['customer.name', 'product.name', 'product.code', 'remarks'],
    orderBy: { id: 'desc' },
    include: { customer: { select: { id: true, name: true } }, product: { select: { id: true, name: true, saleRate: true, mrp: true } } },
    lookupLabel: 'remarks',
    check(r) {
      const e: string[] = [];
      if (!(num(r.rate) > 0) && !(num(r.discPct) > 0)) e.push('Enter a special rate, a discount %, or both.');
      if (num(r.discPct) > 100) e.push('Discount % cannot be more than 100.');
      const from = time(r.validFrom);
      const to = time(r.validTo);
      if (from != null && to != null && to < from) e.push('"Valid to" is before "Valid from".');
      return e;
    },
  },
  loyaltyGifts: {
    model: 'loyaltyGift',
    menuKey: 'master.loyalty',
    label: 'Loyalty gift',
    companyScoped: true,
    autoCodePrefix: 'G',
    fields: {
      code: { type: 'string', upper: true },
      name: { type: 'string', required: true },
      points: { type: 'int', required: true },
      isActive: { type: 'bool' },
    },
    searchFields: ['code', 'name'],
    orderBy: { points: 'asc' },
    lookupLabel: 'name',
    check(r) {
      return num(r.points) > 0 ? [] : ['Points must be more than 0.'];
    },
  },
  godowns: {
    model: 'godown',
    menuKey: 'master.godown',
    label: 'Godown',
    companyScoped: true,
    // isDefault is set up once (stock with no godown belongs to it) and is not editable here.
    fields: {
      code: { type: 'string', required: true, upper: true },
      name: { type: 'string', required: true },
      kind: { type: 'string', required: true },
      isSaleable: { type: 'bool' },
      isActive: { type: 'bool' },
      address: { type: 'string' },
    },
    searchFields: ['code', 'name', 'address'],
    orderBy: { name: 'asc' },
    lookupLabel: 'name',
    check(r) {
      const e: string[] = [];
      if (!['NORMAL', 'DAMAGE'].includes(String(r.kind))) e.push('Kind must be Normal or Damage.');
      if (r.kind === 'DAMAGE' && r.isSaleable !== false) e.push('A damage godown cannot be saleable.');
      if (r.isDefault && (r.isActive === false || r.isSaleable === false || r.kind === 'DAMAGE')) e.push('The default godown must stay active, saleable and of kind Normal.');
      return e;
    },
  },
  areas: {
    model: 'area',
    menuKey: 'master.area',
    label: 'Area / beat',
    companyScoped: true,
    fields: {
      name: { type: 'string', required: true },
      type: { type: 'string', required: true },
      city: { type: 'string' },
      isActive: { type: 'bool' },
    },
    searchFields: ['name', 'city'],
    orderBy: { name: 'asc' },
    lookupLabel: 'name',
  },
  reps: {
    model: 'rep',
    menuKey: 'master.rep',
    label: 'Sales rep',
    companyScoped: true,
    autoCodePrefix: 'R',
    fields: {
      code: { type: 'string', upper: true },
      name: { type: 'string', required: true },
      mobile: { type: 'string', pattern: /^[6-9][0-9]{9}$/, patternMessage: 'Mobile must be a 10-digit Indian number' },
      email: { type: 'string' },
      monthlyTarget: { type: 'decimal' },
      commissionPct: { type: 'decimal' },
      isActive: { type: 'bool' },
    },
    searchFields: ['code', 'name', 'mobile'],
    orderBy: { name: 'asc' },
    lookupLabel: 'name',
  },
  accountGroups: {
    model: 'accountGroup',
    menuKey: 'master.accountGroup',
    label: 'Account group',
    companyScoped: true,
    fields: {
      name: { type: 'string', required: true },
      parentId: { type: 'int' },
      nature: { type: 'string', required: true },
      sequence: { type: 'int' },
    },
    searchFields: ['name'],
    orderBy: { sequence: 'asc' },
    include: { parent: { select: { id: true, name: true } } },
    lookupLabel: 'name',
  },
  users: {
    model: 'user',
    menuKey: 'security.users',
    label: 'User',
    companyScoped: false,
    fields: {
      username: { type: 'string', required: true },
      fullName: { type: 'string', required: true },
      email: { type: 'string' },
      mobile: { type: 'string' },
      roleId: { type: 'int', required: true },
      isActive: { type: 'bool' },
    },
    searchFields: ['username', 'fullName'],
    orderBy: { username: 'asc' },
    include: { role: { select: { id: true, name: true } } },
    lookupLabel: 'fullName',
    hidden: ['passwordHash'],
  },
  roles: {
    model: 'role',
    menuKey: 'security.roles',
    label: 'Role',
    companyScoped: false,
    fields: { name: { type: 'string', required: true }, description: { type: 'string' } },
    searchFields: ['name'],
    orderBy: { name: 'asc' },
    lookupLabel: 'name',
  },
};
