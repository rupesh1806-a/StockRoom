// Turn any Excel cell into trimmed text
export function text(v: unknown): string {
    if (v == null) return '';
    if (v instanceof Date) return v.toISOString();
    if (typeof v === 'object') {
        const o = v as { text?: string; richText?: { text: string }[]; result?: unknown };
        if (o.richText) return o.richText.map((r) => r.text).join('').trim();
        if (o.text !== undefined) return String(o.text).trim();
        if (o.result !== undefined) return text(o.result);
    }
    return String(v).trim();
}

// The file has no item code, so we make one from the name
// "Salbutamol 2mg Tab 15S" -> "SALBUTAMOL2MGTAB15S"
export function makeItemCode(name: string): string {
    return name.toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 40);
}

// SCH column: H, h, SCH-H -> yes; blank -> no; Y -> unknown, treat as H to be safe
export function parseSchedule(raw: unknown): { scheduleH: boolean; note?: string } {
    const v = text(raw).toUpperCase().replace(/\s+/g, '');
    if (v === '') return { scheduleH: false };
    if (v === 'H' || v === 'SCH-H' || v === 'SCHH') return { scheduleH: true };
    if (v === 'Y') return { scheduleH: true, note: "schedule 'Y' treated as Schedule H until client confirms" };
    return { scheduleH: true, note: `unknown schedule '${text(raw)}' treated as Schedule H` };
}

// PK column: "STRIP OF 30", "1x15", "10S", "BOTTLE" -> pack name + units per pack
const PACK_KINDS = ['STRIP', 'BOX', 'BOTTLE', 'TUBE', 'VIAL', 'SACHET', 'AMPOULE', 'JAR'];

export function parsePack(raw: unknown): { packName: string; unitsPerPack: number; note?: string } {
    const v = text(raw).toUpperCase();
    if (v === '') return { packName: 'Unit', unitsPerPack: 1, note: 'pack missing, set to 1 unit' };

    let units = 1;
    const times = v.match(/(\d+)\s*[X*]\s*(\d+)/); // "1x15" -> 1 * 15
    const single = v.match(/\d+/);                  // "STRIP OF 30", "10S" -> 30, 10
    if (times) units = Number(times[1]) * Number(times[2]);
    else if (single) units = Number(single[0]);

    const kind = PACK_KINDS.find((k) => v.includes(k));
    const word = kind ? kind[0] + kind.slice(1).toLowerCase() : units > 1 ? 'Strip' : 'Unit';
    const packName = units > 1 ? `${word} of ${units}` : word;

    const known = kind || times || /^\d+S$/.test(v);
    return known ? { packName, unitsPerPack: units } : { packName, unitsPerPack: units, note: `pack '${text(raw)}' guessed as ${packName}` };
}

// EXP column: "30-09-2028", "Dec-2026", "06/27" -> a date
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const endOfMonth = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)); // m: 0-11

export function parseExpiry(raw: unknown): { expiry: Date | null; note?: string } {
    if (raw instanceof Date) return { expiry: raw };
    const v = text(raw);

    let m = v.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/); // 30-09-2028
    if (m) return { expiry: new Date(Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1]))) };

    m = v.match(/^([A-Za-z]{3})[-\s](\d{2}|\d{4})$/); // Dec-2026
    if (m && MONTHS.includes(m[1].toUpperCase())) {
        const year = m[2].length === 2 ? 2000 + Number(m[2]) : Number(m[2]);
        return { expiry: endOfMonth(year, MONTHS.indexOf(m[1].toUpperCase())) };
    }

    m = v.match(/^(\d{1,2})\/(\d{2})$/); // 06/27
    if (m) return { expiry: endOfMonth(2000 + Number(m[2]), Number(m[1]) - 1) };

    return { expiry: null, note: `expiry '${v}' not understood` };
}

// QTY columns: negative -> 0, decimal -> rounded down (client question pending)
export function parseQty(raw: unknown, column: string): { qty: number; note?: string } {
    const v = text(raw);
    if (v === '') return { qty: 0 };
    const n = Number(v);
    if (Number.isNaN(n)) return { qty: 0, note: `${column} '${v}' is not a number, set to 0` };
    if (n < 0) return { qty: 0, note: `${column} negative (${n}) set to 0` };
    if (!Number.isInteger(n)) return { qty: Math.floor(n), note: `${column} decimal (${n}) rounded down to ${Math.floor(n)}` };
    return { qty: n };
}

// COST column: blank, 0 or text -> number or null
export function parseCost(raw: unknown): { cost: number | null; note?: string } {
    const v = text(raw);
    if (v === '') return { cost: null, note: 'cost missing' };
    const n = Number(v);
    if (Number.isNaN(n)) return { cost: null, note: `cost '${v}' is not a number` };
    if (n === 0) return { cost: null, note: 'cost is 0' };
    return { cost: n };
}

// SUPP column: 24 spellings -> 7 real suppliers
export function normalizeSupplier(raw: unknown): { supplier: string; note?: string } {
    const original = text(raw);
    const key = original.toUpperCase().replace(/[^A-Z]/g, '');
    if (key === '') return { supplier: '', note: 'supplier missing' };
    if (key.includes('BALAJI')) return { supplier: 'Balaji Surgicals' };
    if (key.includes('NASHIK')) return { supplier: 'Nashik Pharma Distributors' };
    if (key.includes('PANCHAVATI')) return { supplier: 'Panchavati Drug House' };
    if (key.includes('TRIMURTI')) return { supplier: 'Trimurti Medico' };
    if (key.includes('SHREESAI') || key.includes('SAIMED')) return { supplier: 'Shree Sai Medical Agencies' };
    if (key.startsWith('SS')) return { supplier: 'S.S. Medical Agencies' };
    if (key.startsWith('OM')) return { supplier: 'Om Distributors' };
    return { supplier: original, note: `supplier '${original}' not recognised` };
}

// The file has no batch number for opening stock, so we make one from the expiry date
// 30-09-2028 -> "OPEN-2028-09-30"
export function openingBatchNumber(expiry: Date): string {
    return `OPEN-${expiry.toISOString().slice(0, 10)}`;
}

// QTY columns are in packs (e.g. 18.5 strips). BRD rule 1: keep the smallest unit.
// 18.5 strips of 10 -> 185 tablets. Negative or not a number -> 0.
export function qtyToUnits(raw: unknown, unitsPerPack: number, column: string): { units: number; note?: string } {
    const v = text(raw);
    if (v === '') return { units: 0 };
    const n = Number(v);
    if (Number.isNaN(n)) return { units: 0, note: `${column} '${v}' is not a number, set to 0` };
    if (n < 0) return { units: 0, note: `${column} negative (${n}) set to 0` };
    const units = Math.round(n * unitsPerPack);
    if (!Number.isInteger(n)) return { units, note: `${column} ${n} packs = ${units} units` };
    return { units };
}