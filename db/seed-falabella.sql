-- =====================================================================
-- SAMSUNG STOCK - Catálogo Samsung (TV y audio) tomado de falabella.com
-- Precios revisados el 12/12/2026. Solo productos vendidos por Falabella o por
-- la tienda oficial Samsung dentro de Falabella (52 modelos).
--
-- Cómo usarlo: Neon > SQL Editor > pega todo > Run (después de db/schema.sql).
-- Se puede ejecutar de nuevo: si el código ya existe, solo actualiza nombre,
-- modelo, precios, oferta y enlace. NO toca el stock, el UPC ni la alerta de stock.
-- El stock parte en 0: cárgalo en Inventario > Mover stock > Stock inicial.
-- =====================================================================
insert into products (short_code, name, model, inches, technology, price, cmr_price, normal_price,
                      offer_until, falabella_url, seller, category, needs_review, review_note, prices_checked_at)
select v.short_code, v.name, v.model, v.inches, v.technology, v.price, v.cmr_price, v.normal_price,
       v.offer_until::date, v.falabella_url, v.seller, v.category, v.needs_review, v.review_note, date '2026-12-12'
from (values
  ('17437929', '43" Neo QLED Mini Led 4K QN90F Vision AI Smart TV (2025)', 'QN43QN90FAGXZS', 43, 'Neo QLED', 869990, null, 999990, '2026-12-15', 'https://www.falabella.com/falabella-cl/product/17437929', 'Falabella', 'tv', false, ''),
  ('80579297', '32" HD H5000F Smart TV (2025)', 'UN32H5000FGXZS', 32, 'HD', 169990, null, 219990, '2026-12-15', 'https://www.falabella.com/falabella-cl/product/80579297', 'Falabella', 'tv', false, ''),
  ('80598124', 'B-Series Soundbar HW-B400F 2.0 (2025)', 'HW-B400FZS', null, 'Soundbar', 84990, null, 89990, '2026-12-14', 'https://www.falabella.com/falabella-cl/product/80598124', 'Falabella', 'audio', false, ''),
  ('80598126', 'B-Series Soundbar HW-B650F 3.1 Subwoofer (2025)', 'HW-B650F', null, 'Soundbar', 129990, null, 239990, '2026-12-14', 'https://www.falabella.com/falabella-cl/product/80598126', 'Falabella', 'audio', true, 'Falabella no publica el código de modelo completo'),
  ('80746918', 'Soundbar Q-Series HW-QS700F 3.1.2 Subwoofer (2025)', 'HW-QS700FZS', null, 'Soundbar', 249990, 239990, 499990, '2026-12-14', 'https://www.falabella.com/falabella-cl/product/80746918', 'Falabella', 'audio', false, ''),
  ('80758957', '55" Mini LED M70H 4K Vision AI Smart TV (2026)', 'UN55M70HAGXZS', 55, 'Mini LED', 369990, null, 629990, '2026-12-15', 'https://www.falabella.com/falabella-cl/product/80758957', 'Falabella', 'tv', false, ''),
  ('80758960', '50" Crystal UHD U8000H 4K Vision AI Smart TV (2026)', 'UN50U8000HGXZS', 50, 'Crystal UHD', 279990, null, 409990, '2026-12-15', 'https://www.falabella.com/falabella-cl/product/80758960', 'Falabella', 'tv', false, ''),
  ('80758963', '55" OLED S85H 4K Vision AI Smart TV (2026) + Control por Voz', 'QN55S85HAEXZS', 55, 'OLED', 869990, 849990, 1599990, '2026-12-15', 'https://www.falabella.com/falabella-cl/product/80758963', 'Falabella', 'tv', false, ''),
  ('80758965', '65" OLED S85H 4K Vision AI Smart TV (2026) + Control por Voz', 'QN65S85HAEXZS', 65, 'OLED', 979990, null, 1899990, '2026-12-15', 'https://www.falabella.com/falabella-cl/product/80758965', 'Falabella', 'tv', false, ''),
  ('80758966', '65" Crystal UHD U8000H 4K Vision AI Smart TV (2026)', 'UN65U8000HGXZS', 65, 'Crystal UHD', 549990, null, 649990, '2026-12-15', 'https://www.falabella.com/falabella-cl/product/80758966', 'Falabella', 'tv', false, ''),
  ('80767573', '43" Crystal UHD U8000H 4K Vision AI Smart TV (2026)', 'UN43U8000HGXZS', 43, 'Crystal UHD', 249990, 239990, 399990, '2026-12-15', 'https://www.falabella.com/falabella-cl/product/80767573', 'Falabella', 'tv', false, ''),
  ('80768183', '65" Micro RGB R95H 4K Vision AI Smart TV (2026) + Control por Voz', 'MRN65R95HAGXZS', 65, 'Micro RGB', 2159990, null, 3399990, '2026-12-15', 'https://www.falabella.com/falabella-cl/product/80768183', 'Falabella', 'tv', false, ''),
  ('80768184', '85" Micro RGB R95H 4K Vision AI Smart TV (2026) + Control por Voz', 'MRN85R95HAGXZS', 85, 'Micro RGB', 3999990, null, 6099990, '2026-12-15', 'https://www.falabella.com/falabella-cl/product/80768184', 'Falabella', 'tv', false, ''),
  ('80768186', '43" Mini LED M70H 4K Vision AI Smart TV (2026)', 'UN43M70HAGXZS', 43, 'Mini LED', 289990, null, 469990, '2026-12-15', 'https://www.falabella.com/falabella-cl/product/80768186', 'Falabella', 'tv', false, ''),
  ('80768190', '55" Neo QLED QN70H 4K Vision AI Smart TV (2026) + Control por Voz', 'QN55QN70HAGXZS', 55, 'Neo QLED', 499990, null, 819990, '2026-12-15', 'https://www.falabella.com/falabella-cl/product/80768190', 'Falabella', 'tv', false, ''),
  ('80768192', '75" The Frame Pro LS03HW 4K Vision AI Smart TV (2026) + Control por Voz', 'QN75LS03HWGXZS', 75, 'The Frame Pro', 1659990, null, 2299990, '2026-12-15', 'https://www.falabella.com/falabella-cl/product/80768192', 'Falabella', 'tv', false, ''),
  ('80768194', '55" Mini LED M80H 4K Vision AI Smart TV (2026) + Control por Voz', 'UN55M80HAGXZS', 55, 'Mini LED', 469990, null, 709990, '2026-12-15', 'https://www.falabella.com/falabella-cl/product/80768194', 'Falabella', 'tv', false, ''),
  ('80768198', '55" Crystal UHD U8200H 4K Vision AI Smart TV (2026)', 'UN55U8200HGXZS', 55, 'Crystal UHD', 299990, null, 539990, '2026-12-15', 'https://www.falabella.com/falabella-cl/product/80768198', 'Falabella', 'tv', false, ''),
  ('80768199', '75" Mini LED M80H 4K Vision AI Smart TV (2026) + Control por Voz', 'UN75M80HAGXZS', 75, 'Mini LED', 819990, 809990, 1199990, '2026-12-15', 'https://www.falabella.com/falabella-cl/product/80768199', 'Falabella', 'tv', false, ''),
  ('80768200', '85" Crystal UHD U8000H 4K Vision AI Smart TV (2026)', 'UN85U8000HGXZS', 85, 'Crystal UHD', 919990, null, 1199990, '2026-12-15', 'https://www.falabella.com/falabella-cl/product/80768200', 'Falabella', 'tv', false, ''),
  ('80799598', '65" Neo QLED QN75H 4K Vision AI Smart TV (2026) + Control por Voz', 'QN65QN75HAGXZS', 65, 'Neo QLED', 739990, null, 1299990, '2026-12-15', 'https://www.falabella.com/falabella-cl/product/80799598', 'Falabella', 'tv', false, ''),
  ('80799599', '65" Micro RGB R85H 4K Vision AI Smart TV (2026) + Control por Voz', 'MRN65R85HAGXZS', 65, 'Micro RGB', 1219990, null, 2299990, '2026-12-15', 'https://www.falabella.com/falabella-cl/product/80799599', 'Falabella', 'tv', false, ''),
  ('80799603', '83" OLED S85H 4K Vision AI Smart TV (2026) + Control por Voz', 'QN83S85HAEXZS', 83, 'OLED', 2999990, null, 4599990, '2026-12-15', 'https://www.falabella.com/falabella-cl/product/80799603', 'Falabella', 'tv', false, ''),
  ('80799604', '70" Crystal UHD U8000H 4K Vision AI Smart TV (2026)', 'UN70U8000HGXZS', 70, 'Crystal UHD', 599990, null, 774990, '2026-12-15', 'https://www.falabella.com/falabella-cl/product/80799604', 'Falabella', 'tv', false, ''),
  ('80799606', '43" The Frame LS03H 4K Vision AI Smart TV (2026) + Control por Voz', 'QN43LS03HEGXZS', 43, 'The Frame', 719990, null, 963990, '2026-12-15', 'https://www.falabella.com/falabella-cl/product/80799606', 'Falabella', 'tv', false, ''),
  ('80799608', '50" Mini LED M75H 4K Vision AI Smart TV (2026) + Control por Voz', 'UN50M75HAGXZS', 50, 'Mini LED', 319990, null, 571990, '2026-12-15', 'https://www.falabella.com/falabella-cl/product/80799608', 'Falabella', 'tv', false, ''),
  ('80811101', 'Music Studio 5 LS51H Parlante inalámbrico Wi Fi-Bluetooth (2026)', 'HW-LS51H/ZS', null, 'Parlante', 239990, null, 299990, '2026-12-14', 'https://www.falabella.com/falabella-cl/product/80811101', 'Falabella', 'audio', false, ''),
  ('80811102', 'Music Studio 7 LS70H Parlante inalámbrico Wi Fi-Bluetooth (2026)', 'HW-LS70HZS', null, 'Parlante', 369990, null, 499990, '2026-12-14', 'https://www.falabella.com/falabella-cl/product/80811102', 'Falabella', 'audio', false, ''),
  ('80811104', 'Q-Series Soundbar HW-Q600H 3.1.2 Subwoofer (2026)', 'HW-Q600H/ZS', null, 'Soundbar', 199990, 189990, 329990, '2026-12-14', 'https://www.falabella.com/falabella-cl/product/80811104', 'Falabella', 'audio', false, ''),
  ('80811106', 'Q-Series Soundbar HW-Q930H 9.1.4 Subwoofer y Parlantes traseros (2026)', 'HW-Q930H/ZS', null, 'Parlante', 629990, null, 949990, '2026-12-14', 'https://www.falabella.com/falabella-cl/product/80811106', 'Falabella', 'audio', false, ''),
  ('80811107', 'Q-Series Soundbar HW-Q990H 11.1.4 Subwoofer y Parlantes traseros (2026)', 'HW-Q990H/ZS', null, 'Parlante', 889990, 859990, 1349990, '2026-12-14', 'https://www.falabella.com/falabella-cl/product/80811107', 'Falabella', 'audio', false, ''),
  ('80854273', '98" Crystal UHD U9500H 4K Vision AI Smart TV (2026)', 'U9500H', 98, 'Crystal UHD', 1929990, null, 2189990, '2026-12-15', 'https://www.falabella.com/falabella-cl/product/80854273', 'Falabella', 'tv', true, 'Falabella no publica el código de modelo completo'),
  ('129901520', 'Music Frame HW-LS60D Frame Design Wireless Speaker', 'HW-LS60DZS', null, 'Parlante', 199990, 189990, 349990, '2026-12-30', 'https://www.falabella.com/falabella-cl/product/129901520', 'Samsung', 'audio', false, ''),
  ('143593514', '100" Neo QLED 4K QN80F Vision AI Smart TV (2025)', 'QN100QN80FGXZS', 100, 'Neo QLED', 2199990, null, 4999990, '2026-12-31', 'https://www.falabella.com/falabella-cl/product/143593514', 'Samsung', 'tv', false, ''),
  ('153969021', '100" Mini LED M90H 4K Vision AI Smart TV (2026)', 'UN100M90HGXZS', 100, 'Mini LED', 1899990, null, 2799990, '2026-12-31', 'https://www.falabella.com/falabella-cl/product/153969021', 'Samsung', 'tv', false, ''),
  ('153969047', '43" Mini LED M75H 4K Vision AI Smart TV (2026)', 'UN43M75HAGXZS', 43, 'Mini LED', 299990, 289990, 528990, '2026-12-13', 'https://www.falabella.com/falabella-cl/product/153969047', 'Samsung', 'tv', false, ''),
  ('153969051', '50" Mini LED M70H 4K Vision AI Smart TV (2026)', 'UN50M70HAGXZS', 50, 'Mini LED', 329990, null, 521990, '2026-12-31', 'https://www.falabella.com/falabella-cl/product/153969051', 'Samsung', 'tv', false, ''),
  ('153969057', '85" Micro RGB R85H 4K Vision AI Smart TV (2026)', 'MRN85R85HAGXZS', 85, 'Micro RGB', 1999990, null, 4499990, '2026-12-31', 'https://www.falabella.com/falabella-cl/product/153969057', 'Samsung', 'tv', false, ''),
  ('153969067', '55" Neo QLED QN75H 4K Vision AI Smart TV (2026) + Control por Voz', 'QN55QN75HAGXZS', 55, 'Neo QLED', 479990, null, 949990, '2026-12-31', 'https://www.falabella.com/falabella-cl/product/153969067', 'Samsung', 'tv', false, ''),
  ('153969085', '65" Neo QLED QN70H 4K Vision AI Smart TV (2026) + Control por Voz', 'QN65QN70HAGXZS', 65, 'Neo QLED', 719990, 699990, 999990, '2026-12-13', 'https://www.falabella.com/falabella-cl/product/153969085', 'Samsung', 'tv', false, ''),
  ('153969117', '85" Crystal UHD U8500H 4K Vision AI Smart TV (2026) + Control por Voz', 'UN85U8500HGXZS', 85, 'Crystal UHD', 899990, null, 1299991, '2026-12-31', 'https://www.falabella.com/falabella-cl/product/153969117', 'Samsung', 'tv', false, ''),
  ('153969123', '85" Mini LED M70H 4K Vision AI Smart TV (2026)', 'UN85M70HAGXZS', 85, 'Mini LED', 949990, null, 1499990, '2026-12-31', 'https://www.falabella.com/falabella-cl/product/153969123', 'Samsung', 'tv', false, ''),
  ('153969149', '50" Crystal UHD U8500H 4K Vision AI Smart TV (2026) + Control por Voz', 'UN50U8500HGXZS', 50, 'Crystal UHD', 299990, 289990, 462990, '2026-12-13', 'https://www.falabella.com/falabella-cl/product/153969149', 'Samsung', 'tv', false, ''),
  ('153969163', '65" Crystal UHD U8500H 4K Vision AI Smart TV (2026) + Control por Voz', 'UN65U8500HGXZS', 65, 'Crystal UHD', 459990, 449990, 700990, '2026-12-13', 'https://www.falabella.com/falabella-cl/product/153969163', 'Samsung', 'tv', false, ''),
  ('153969169', '65" Mini LED M75H 4K Vision AI Smart TV (2026)', 'UN65M75HAGXZS', 65, 'Mini LED', 549990, 529990, 900989, '2026-12-13', 'https://www.falabella.com/falabella-cl/product/153969169', 'Samsung', 'tv', false, ''),
  ('153969181', '50" Neo QLED QN70H 4K Vision AI Smart TV (2026) + Control por Voz', 'QN50QN70HAGXZS', 50, 'Neo QLED', 429990, null, 684990, '2026-12-31', 'https://www.falabella.com/falabella-cl/product/153969181', 'Samsung', 'tv', false, ''),
  ('153969193', '55" Micro RGB R85H 4K Vision AI Smart TV (2026)', 'MRN55R85HAGXZS', 55, 'Micro RGB', 1099990, null, 1799990, '2026-12-31', 'https://www.falabella.com/falabella-cl/product/153969193', 'Samsung', 'tv', false, ''),
  ('153969199', '65" Mini LED M80H 4K Vision AI Smart TV (2026) + Control por Voz', 'UN65M80HAGXZS', 65, 'Mini LED', 599990, 579990, 928990, '2026-12-13', 'https://www.falabella.com/falabella-cl/product/153969199', 'Samsung', 'tv', false, ''),
  ('153969200', '43" Neo QLED QN70H 4K Vision AI Smart TV (2026) + Control por Voz', 'QN43QN70HAGXZS', 43, 'Neo QLED', 399990, null, 588991, '2026-12-31', 'https://www.falabella.com/falabella-cl/product/153969200', 'Samsung', 'tv', false, ''),
  ('154275102', '85" Mini LED M80H 4K Vision AI Smart TV (2026) + Control por Voz', 'UN85M80HAGXZS', 85, 'Mini LED', 1199990, null, 1799990, '2026-12-31', 'https://www.falabella.com/falabella-cl/product/154275102', 'Samsung', 'tv', false, ''),
  ('154936313', 'Q-Series Soundbar HW-Q800H 5.1.2 Subwoofer (2026)', 'HW-Q800HZS', null, 'Soundbar', 329990, 319990, 549989, '2026-12-30', 'https://www.falabella.com/falabella-cl/product/154936313', 'Samsung', 'audio', false, ''),
  ('155219772', '70" Crystal UHD U8500H 4K Vision AI Smart TV (2026) + Control por Voz', 'UN70U8500HGXZS', 70, 'Crystal UHD', 609990, 599990, 849990, '2026-12-13', 'https://www.falabella.com/falabella-cl/product/155219772', 'Samsung', 'tv', false, '')
) as v(short_code, name, model, inches, technology, price, cmr_price, normal_price,
       offer_until, falabella_url, seller, category, needs_review, review_note)
on conflict (lower(btrim(short_code))) where active do update set
  name = excluded.name,
  model = excluded.model,
  inches = excluded.inches,
  technology = excluded.technology,
  category = excluded.category,
  price = excluded.price,
  cmr_price = excluded.cmr_price,
  normal_price = excluded.normal_price,
  offer_until = excluded.offer_until,
  falabella_url = excluded.falabella_url,
  seller = excluded.seller,
  prices_checked_at = excluded.prices_checked_at;
