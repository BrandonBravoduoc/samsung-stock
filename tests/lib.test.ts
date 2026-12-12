import test from 'node:test';
import assert from 'node:assert/strict';
import * as SS from '../src/shared/lib.js';
import type { Product } from '../src/shared/types.js';

const prod = (p: Partial<Product>): Product => ({ id: '', short_code: '', name: '', model: '', upc: null, inches: null, technology: '', price: 0,
  low_stock_threshold: 2, needs_review: false, review_note: '', active: true, stock: 0, created_at: '', updated_at: '', ...p });

test('CLP formato local', () => {
  assert.equal(SS.formatCLP(1299990).replace(/\s/g, ' '), '$1.299.990');
  assert.equal(SS.parseCLP('$ 1.299.990'), 1299990);
  assert.equal(SS.parseCLP(''), 0);
});

test('Metas: % = ventas / meta x 100, pendiente y superávit', () => {
  const g = SS.goalProgress(2500000, 10000000);
  assert.equal(g.pct, 25); assert.equal(g.remaining, 7500000); assert.equal(g.reached, false);
  const h = SS.goalProgress(12000000, 10000000);
  assert.equal(h.pct, 120); assert.equal(h.remaining, 0); assert.equal(h.surplus, 2000000); assert.equal(h.reached, true);
  assert.equal(SS.goalProgress(500, 0).pct, 0); // sin meta no divide por cero
});

test('Fechas Chile: cambio de día usa America/Santiago, no UTC', () => {
  // 2026-12-08 02:30 UTC = 2026-12-07 23:30 en Chile (verano, UTC-3)
  assert.equal(SS.todayChile(new Date('2026-12-08T02:30:00Z')), '2026-12-07');
  // 2026-12-08 03:30 UTC = 2026-12-08 00:30 en Chile
  assert.equal(SS.todayChile(new Date('2026-12-08T03:30:00Z')), '2026-12-08');
  // invierno (UTC-4): 2026-07-01 03:30 UTC = 2026-06-30 23:30 Chile
  assert.equal(SS.todayChile(new Date('2026-07-01T03:30:00Z')), '2026-06-30');
});

test('Rangos de periodo', () => {
  assert.deepEqual(SS.monthRange('2026-02-10'), { from: '2026-02-01', to: '2026-02-28', days: 28 });
  assert.equal(SS.monthRange('2028-02-10').days, 29);
  assert.deepEqual(SS.weekRange('2026-12-07'), { from: '2026-12-07', to: '2026-12-13' }); // lunes
  assert.deepEqual(SS.weekRange('2026-12-13'), { from: '2026-12-07', to: '2026-12-13' }); // domingo
  assert.deepEqual(SS.periodRange('anio', '2026-12-07'), { from: '2026-01-01', to: '2026-12-31' });
  assert.equal(SS.addDays('2026-12-31', 1), '2027-01-01');
});

test('Código de barras: dígito verificador GS1', () => {
  assert.equal(SS.checkDigit('03600029145'), 2);          // UPC-A 036000291452
  assert.ok(SS.validCheckDigit('036000291452'));
  assert.ok(SS.validCheckDigit('4006381333931'));          // EAN-13
  assert.ok(SS.validCheckDigit('96385074'));               // EAN-8
  assert.ok(!SS.validCheckDigit('036000291453'));
});

test('Código de barras: codificación exacta EAN-13 / UPC-A / EAN-8 / ITF-14', () => {
  const e = SS.barcodeBits('4006381333931')!;
  assert.equal(e.type, 'EAN-13'); assert.equal(e.bits.length, 95);
  assert.ok(e.bits.startsWith('101') && e.bits.endsWith('101') && e.bits.slice(45, 50) === '01010');
  const u = SS.barcodeBits('036000291452')!;
  assert.equal(u.type, 'UPC-A'); assert.equal(u.bits.length, 95);
  // UPC-A 036000291452 == EAN-13 0036000291452
  assert.equal(u.bits, SS.barcodeBits('0036000291452')?.bits);
  // Valor conocido de Wikipedia para UPC-A 036000291452: guardas y primer dígito (0 = 0001101)
  assert.equal(u.bits.slice(0, 3 + 7), '101' + '0001101');
  assert.equal(SS.barcodeBits('96385074')?.bits.length, 67);
  assert.equal(SS.barcodeBits('12345678901231')?.type, 'ITF-14');
  assert.equal(SS.barcodeBits('12345'), null);
  assert.equal(SS.barcodeSVG('12345'), '');
  assert.ok(SS.barcodeSVG('036000291452').includes('036000291452'));
});

test('Código corto NO se confunde con UPC', () => {
  const ps = [
    prod({ id: 'a', short_code: '8014423', name: 'TV A', model: 'QN55', upc: '036000291452', inches: 55, technology: 'QLED', stock: 1 }),
    prod({ id: 'b', short_code: '8014424', name: 'TV B', model: 'QN65', upc: '4006381333931', inches: 65, technology: 'OLED', stock: 0 }),
  ];
  assert.equal(SS.searchProducts(ps, '8014423')[0]?.id, 'a');
  assert.equal(SS.matchScan(ps, '036000291452')?.id, 'a');
  assert.equal(SS.matchScan(ps, '0036000291452')?.id, 'a');   // lector entrega EAN-13 con cero
  assert.equal(SS.matchScan(ps, '8014424')?.id, 'b');
  assert.equal(SS.matchScan(ps, '999'), null);
  assert.equal(SS.searchProducts(ps, 'qn65')[0]?.id, 'b');
});

test('Agrupar por pulgadas: orden y categorías nuevas automáticas', () => {
  const ps = [
    { model: 'B', name: 'x', inches: 65 }, { model: 'A', name: 'x', inches: 65 },
    { model: 'C', name: 'x', inches: 32 }, { model: 'D', name: 'x', inches: 58 }, { model: 'Z', name: 'x', inches: null },
  ];
  const g = SS.groupByInches(ps);
  assert.deepEqual(g.map((x) => x.inches), [32, 58, 65, 0]);
  assert.deepEqual(g.find((x) => x.inches === 65)?.items.map((p) => p.model), ['A', 'B']);
});

test('Estado de stock', () => {
  assert.equal(SS.stockStatus(0, 2), 'sin'); assert.equal(SS.stockStatus(-3, 2), 'sin');
  assert.equal(SS.stockStatus(2, 2), 'bajo'); assert.equal(SS.stockStatus(3, 2), 'ok');
  assert.equal(SS.computeStock({ inicial: 10, entradas: 5, salidas: 2, ventas: 6 }), 7);
});

test('Estadísticas mensuales', () => {
  const days = [{ day: '2020-03-02', ops: 2, units: 2, total: 1000000 }, { day: '2020-03-05', ops: 1, units: 1, total: 3000000 }];
  const s = SS.monthStats(days, 8000000, '2020-03-15');
  assert.equal(s.total, 4000000); assert.equal(s.units, 3); assert.equal(s.pct, 50); assert.equal(s.remaining, 4000000);
  assert.equal(s.avgPerCalendarDay, 4000000 / 31); assert.equal(s.avgPerSellingDay, 2000000);
  assert.equal(s.best[0]?.day, '2020-03-05');
});

test('CSV: exportar con separador ; y comillas, e importar sin inventar datos', () => {
  const csv = SS.toCSV<{ a: string; b: string }>([{ a: 'x;y', b: 'say "hi"' }], [{ key: 'a', label: 'A' }, { key: 'b', label: 'B' }]);
  assert.ok(csv.startsWith('﻿A;B')); assert.ok(csv.includes('"x;y";"say ""hi"""'));
  const imp = SS.parseCatalogCSV('codigo_corto;nombre;modelo;upc;pulgadas;tecnologia;precio;stock_inicial\r\n' +
    '1001;TV Uno;M1;036000291452;55;QLED;$ 799.990;3\r\n' +
    '1002;;;;;;;\r\n' +
    '1001;Repetido;M;;;;;\r\n' +
    ';sin codigo;;;;;;\r\n' +
    '1003;TV Tres;M3;123;65;OLED;1499990;');
  assert.equal(imp.items.length, 3);
  assert.equal(imp.items[0]?.needs_review, false); assert.equal(imp.items[0]?.price, 799990); assert.equal(imp.items[0]?.initial_stock, 3);
  assert.equal(imp.items[1]?.needs_review, true); assert.equal(imp.items[1]?.upc, null); assert.equal(imp.items[1]?.inches, null);
  assert.equal(imp.items[2]?.upc, null); assert.match(imp.items[2]?.review_note ?? '', /UPC/);
  assert.equal(imp.errors.length, 2);
  assert.ok(SS.parseCatalogCSV('a;b\r\n1;2').errors[0]?.includes('codigo_corto'));
});

test('HTML escapado', () => assert.equal(SS.esc('<img onerror="x">'), '&lt;img onerror=&quot;x&quot;&gt;'));
