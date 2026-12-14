/**
 * RAIS AGENCIES — High-Impact Product Visual Media Mapper
 * Maps SKUs and product titles directly to local product packaging pack-shots
 * stored in `/assets/products/` for instant visual recognition by kitchen operators and counter staff.
 */

// Direct SKU mapping to public asset images (Harmonized with Rayachoty Depot Catalog)
const SKU_IMAGE_MAP = {
  // Packaging Boxes & Disposables
  'RAIS-BOX-01': 'boxes_display_pizza_burger.jpg',
  'RAIS-BOX-02': 'burger_box_printed.jpg',
  'RAIS-BOX-03': 'pizza_boxes_assortment.jpg',
  'RAIS-BOX-04': 'burger_box_printed.jpg',
  'RAIS-BOX-05': 'burger_boxes.jpg',
  'RAIS-BOX-06': 'kfc_bucket.jpg',
  'RAIS-BKT-01': 'kfc_bucket.jpg',
  'RAIS-BOX-07': 'tissue_papers_pack.jpg',
  'RAIS-BOX-08': 'butter_paper_pack.jpg',
  'RAIS-PKG-01': 'butter_paper_pack.jpg',
  'RAIS-PKG-02': 'mayo_portion_cups.jpg',
  'RAIS-PAC-01': 'butter_paper_pack.jpg',
  'RAIS-PAC-08': 'butter_paper_pack.jpg',
  'RAIS-PAC-BUT': 'butter_paper_pack.jpg',
  'RAIS-BUT-01': 'butter_paper_pack.jpg',

  // Breading, Spices & Marinades
  'RAIS-BRD-01': 'vkl_extra_hs_marinade.jpg',
  'RAIS-BRD-02': 'vkl_crispy_cajun_breading.jpg',
  'RAIS-BRD-03': 'vkl_peri_peri_sprinkler.jpg',
  'RAIS-BRD-04': 'big_bell_oregano.jpg',

  // Tortillas & Chicken
  'RAIS-CHK-01': 'fresh2go_tortilla_8_5.jpg',
  'RAIS-CHK-02': 'fresh2go_tortilla_8_5.jpg',
  'RAIS-CHK-03': 'chicken_fingers.jpg',
  'RAIS-CHK-04': 'triken_chicken_momos.jpg',
  'RAIS-CHK-05': 'itc_crunchy_chicken_nuggets.jpg',
  'RAIS-CHK-06': 'chicken_patty.jpg',

  // Dairy & Cheese
  'RAIS-CHS-01': 'milky_mist_mozzarella_2kg.jpg',
  'RAIS-CHS-02': 'milky_mist_mozzarella_1kg.jpg',
  'RAIS-CHS-03': 'milky_mist_cheese_slices.jpg',
  'RAIS-CHS-04': 'paneer_diced_cubes.jpg',

  // French Fries & Veg Snacks
  'RAIS-VEG-01': 'amul_french_fries_9mm.jpg',
  'RAIS-VEG-02': 'amul_french_fries_6mm.jpg',
  'RAIS-VEG-03': 'veg_momos.jpg',
  'RAIS-VEG-04': 'chill_fill_veg_patty.jpg',
  'RAIS-VEG-05': 'itc_spicy_paneer_patty.jpg',
  'RAIS-VEG-06': 'paneer_diced_cubes.jpg',
  'RAIS-VEG-07': 'cheesy_triangle.jpg',
  'RAIS-VEG-08': 'sweet_corn_pack.jpg',
  'RAIS-VEG-09': 'paneer_diced_cubes.jpg',

  // Sauces & Mayonnaise
  'RAIS-SAU-01': 'delmonte_ketchup_1_1kg.jpg',
  'RAIS-SAU-02': 'foodrite_tomato_ketchup_pouch.jpg',
  'RAIS-SAU-03': 'ketchup_sachets.jpg',
  'RAIS-SAU-04': 'delmonte_tandoori_mayo.jpg',
  'RAIS-SAU-05': 'delmonte_creamy_cheese.jpg',
  'RAIS-SAU-06': 'delmonte_pizza_pasta_sauce.jpg',
  'RAIS-SAU-07': 'ketchup_sachets.jpg',
  'RAIS-SAU-08': 'mealtime_veg_mayo.jpg',
  'RAIS-SAU-09': 'foodrite_mayo_sachets.jpg',

  // Spices
  'RAIS-SPC-01': 'chilly_powder.jpg',
  'RAIS-SPC-02': 'chilly_powder.jpg',
  'RAIS-SPC-03': 'turmeric_powder.jpg',
  'RAIS-SPC-04': 'coriander_powder.jpg',

  // Mojitos & Beverages
  'RAIS-MOJ-01': 'manama_strawberry_mojito.jpg',
  'RAIS-MOJ-02': 'manama_syrups_trio.jpg'
};

// Keyword matcher rules for dynamic recommendations and products
const KEYWORD_RULES = [
  { pattern: /BUTTER\s*PAPER|GREASEPROOF|WRAPPING\s*PAPER/i, file: 'butter_paper_pack.jpg', te: 'రాయచోటి డిపోలో తాజా బట్టర్ పేపర్ స్టాక్ సిద్ధంగా ఉంది' },
  { pattern: /TISSUE/i, file: 'tissue_papers_pack.jpg', te: 'టిష్యూ పేపర్స్ డిపోలో సిద్ధంగా ఉన్నాయి' },
  { pattern: /NUTRILITE|TABLE\s*BUTTER/i, file: 'nutrilite_butter.jpg', te: 'న్యూట్రిలైట్ బట్టర్ డిపో స్టాక్' },
  { pattern: /PORTION\s*CUP|DIP\s*CUP/i, file: 'mayo_portion_cups.jpg', te: 'మాయో మరియు డిప్ కప్పులు డిపోలో ఉన్నాయి' },
  { pattern: /PERI\s*PERI/i, file: 'vkl_peri_peri_sprinkler.jpg', te: 'ఫ్రెంచ్ ఫ్రైస్ పై పెరి పెరి బెస్ట్ కాంబినేషన్' },
  { pattern: /OREGANO/i, file: 'big_bell_oregano.jpg', te: 'పిజ్జా కోసం ఒరేగానో తాజా స్టాక్' },
  { pattern: /PIZZA\s*BOX/i, file: 'boxes_display_pizza_burger.jpg', te: 'పిజ్జా బాక్సులు డిపోలో సిద్ధంగా ఉన్నాయి' },
  { pattern: /BURGER\s*BOX/i, file: 'burger_box_printed.jpg', te: 'ప్రింటెడ్ బర్గర్ బాక్సులు డిపో స్టాక్' },
  { pattern: /TANDOORI\s*MAYO/i, file: 'delmonte_tandoori_mayo.jpg', te: 'డెల్మోంటే తందూరి మాయో సాస్' },
  { pattern: /MAYO|MAYONNAISE/i, file: 'delmonte_tandoori_mayo.jpg', te: 'రుచికరమైన మాయోనైస్ డిపో స్టాక్' },
  { pattern: /KETCHUP|SAUCE\s*SACHET/i, file: 'delmonte_ketchup_1_1kg.jpg', te: 'డెల్మోంటే కెచప్ బాటిల్స్ & పౌచ్‌లు' },
  { pattern: /MOZZARELLA|MOZEROLLA|CHEESE/i, file: 'milky_mist_mozzarella_2kg.jpg', te: 'మిల్కీ మిస్ట్ మొజారెల్లా చీజ్' },
  { pattern: /FRIES|FRENCH\s*FRIES/i, file: 'amul_french_fries_6mm.jpg', te: 'అముల్ ఫ్రెంచ్ ఫ్రైస్ క్రిస్పీ స్టాక్' },
  { pattern: /TORTILLA|WRAP/i, file: 'fresh2go_tortilla_8_5.jpg', te: 'ఫ్రెష్2గో టోర్టిల్లా ర్యాప్స్' },
  { pattern: /MOMO/i, file: 'triken_chicken_momos.jpg', te: 'చికెన్ & వెజ్ మోమోస్ తాజా బ్యాచ్' },
  { pattern: /NUGGET/i, file: 'itc_crunchy_chicken_nuggets.jpg', te: 'ఐటీసీ చికెన్ నగ్గెట్స్' },
  { pattern: /BREADING|CAJUN/i, file: 'vkl_crispy_cajun_breading.jpg', te: 'వికెఎల్ క్రిస్పీ బ్రెడ్డింగ్ మిక్స్' },
  { pattern: /MARINADE|MARINDE/i, file: 'vkl_extra_hs_marinade.jpg', te: 'హాట్ & స్పైసీ చికెన్ మెరినేడ్' },
  { pattern: /SWEET\s*CORN/i, file: 'sweet_corn_pack.jpg', te: 'స్వీట్ కార్న్ ప్యాకెట్లు' },
  { pattern: /BUN/i, file: 'burger_buns.jpg', te: 'సాఫ్ట్ బర్గర్ బన్స్' },
  { pattern: /PIZZA\s*BASE/i, file: 'pizza_base.jpg', te: 'పిజ్జా బేస్‌లు డిపోలో ఉన్నాయి' },
  { pattern: /MOJITO|SYRUP/i, file: 'manama_strawberry_mojito.jpg', te: 'మనమ మొజితో సిరప్‌లు' },
  { pattern: /BOX/i, file: 'boxes_display_pizza_burger.jpg', te: 'పార్సిల్ బాక్సులు డిపోలో సిద్ధం' }
];

/**
 * Resolves the relative image path for a product or suggestion.
 */
export function getProductImageFilename(sku, name = '') {
  const cleanSku = (sku || '').trim().toUpperCase();
  const rawName = (name || '').trim();

  // 1. Check strong name keywords first to guarantee accurate image mapping
  if (/BUCKET|KFC/i.test(rawName)) {
    return 'fried_chicken_buckets_trio.jpg';
  }
  if (/TANDOORI\s*MAYO/i.test(rawName)) {
    return 'delmonte_tandoori_mayo.jpg';
  }
  if (/EGGLESS\s*MAYO|CLASSIC\s*MAYO/i.test(rawName)) {
    return 'delmonte_eggless_mayo_1kg.jpg';
  }
  if (/MAYO.*SACHET/i.test(rawName)) {
    return 'foodrite_mayo_sachets.jpg';
  }
  if (/MAYO|MAYONNAISE/i.test(rawName)) {
    return /FOODRITE|MEALTIME/i.test(rawName) ? 'mealtime_veg_mayo.jpg' : 'delmonte_tandoori_mayo.jpg';
  }
  if (/CREAMY\s*CHEESE/i.test(rawName)) {
    return 'delmonte_creamy_cheese.jpg';
  }
  if (/BARBEQUE|BBQ/i.test(rawName)) {
    return 'delmonte_barbeque_sauce.jpg';
  }
  if (/PIZZA\s*PASTA\s*SAUCE/i.test(rawName)) {
    return 'delmonte_pizza_pasta_sauce.jpg';
  }
  if (/KETCHUP.*SACHET|SACHET.*KETCHUP/i.test(rawName)) {
    return 'ketchup_sachets.jpg';
  }
  if (/KETCHUP/i.test(rawName)) {
    return /FOODRITE/i.test(rawName) ? 'foodrite_tomato_ketchup.jpg' : 'delmonte_ketchup_1_1kg.jpg';
  }
  if (/BUTTER\s*PAPER|GREASEPROOF|WRAPPING\s*PAPER/i.test(rawName) || /BUTTER\s*PAPER|GREASEPROOF|WRAPPING\s*PAPER/i.test(cleanSku)) {
    return 'butter_paper_pack.jpg';
  }
  if (/TISSUE/i.test(rawName) || /TISSUE/i.test(cleanSku)) {
    return 'tissue_papers_pack.jpg';
  }
  if (/NUTRILITE/i.test(rawName)) {
    return 'nutrilite_butter.jpg';
  }
  if (/TORTILLA|WRAP/i.test(rawName)) {
    return /8(\.5)?/i.test(rawName) ? 'fresh2go_tortilla_8_5.jpg' : 'fresh2go_tortilla_10.jpg';
  }
  if (/MARINADE|MARINDE/i.test(rawName)) {
    return 'vkl_extra_hs_marinade.jpg';
  }
  if (/BREADING|CAJUN/i.test(rawName)) {
    return 'vkl_crispy_cajun_breading.jpg';
  }
  if (/PERI\s*PERI/i.test(rawName)) {
    return 'vkl_peri_peri_sprinkler.jpg';
  }
  if (/OREGANO/i.test(rawName)) {
    return 'big_bell_oregano.jpg';
  }
  if (/NUGGET/i.test(rawName)) {
    return 'itc_crunchy_chicken_nuggets.jpg';
  }
  if (/MOMO/i.test(rawName)) {
    return /VEG/i.test(rawName) ? 'veg_momos.jpg' : 'triken_chicken_momos.jpg';
  }
  if (/BURGER\s*BOX/i.test(rawName)) {
    return 'burger_box_printed.jpg';
  }
  if (/PIZZA\s*BOX/i.test(rawName)) {
    return 'pizza_boxes_assortment.jpg';
  }
  if (/MOZZARELLA|MOZEROLLA/i.test(rawName)) {
    return /1\s*KG/i.test(rawName) ? 'milky_mist_mozzarella_1kg.jpg' : 'milky_mist_mozzarella_2kg.jpg';
  }
  if (/FRIES|FRENCH\s*FRIES/i.test(rawName)) {
    return /9\s*MM/i.test(rawName) ? 'amul_french_fries_9mm.jpg' : 'amul_french_fries_6mm.jpg';
  }

  // 2. Direct SKU mapping with verified depot catalog
  if (cleanSku && SKU_IMAGE_MAP[cleanSku]) {
    return SKU_IMAGE_MAP[cleanSku];
  }

  // 3. Keyword rules
  const text = `${cleanSku} ${rawName}`.trim();
  for (const rule of KEYWORD_RULES) {
    if (rule.pattern.test(text)) {
      return rule.file;
    }
  }

  // Graceful fallback to general packaging boxes display
  return 'boxes_display_pizza_burger.jpg';
}

/**
 * Returns full URL to the product image asset.
 */
export function getProductImageUrl(productOrSku, maybeName = '') {
  let sku = '';
  let name = '';

  if (typeof productOrSku === 'object' && productOrSku !== null) {
    sku = productOrSku.sku || '';
    name = productOrSku.name || productOrSku.item_description || productOrSku.product_name || '';
  } else if (typeof productOrSku === 'string') {
    sku = productOrSku;
    name = maybeName || '';
  }

  const filename = getProductImageFilename(sku, name);
  return `/assets/products/${filename}`;
}

/**
 * Returns a short Telugu companion phrase for visual marketing banners.
 */
export function getTeluguCompanionPhrase(name = '') {
  for (const rule of KEYWORD_RULES) {
    if (rule.pattern.test(name)) {
      return rule.te;
    }
  }
  return 'రాయచోటి డిపోలో తాజా స్టాక్ సిద్ధంగా ఉంది';
}

/**
 * Preloads an image into an HTMLImageElement with a strict timeout.
 * Guaranteed never to throw; resolves to null on error or timeout.
 */
export function preloadImage(url, timeoutMs = 4000) {
  if (typeof window === 'undefined' || !url) {
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    let resolved = false;
    const img = new Image();

    // Only set crossOrigin for external remote URLs; same-origin relative assets (/assets/...) must NOT have crossOrigin set
    if (typeof url === 'string' && (url.startsWith('http://') || url.startsWith('https://'))) {
      try {
        const parsed = new URL(url);
        if (typeof window !== 'undefined' && parsed.origin !== window.location.origin) {
          img.crossOrigin = 'anonymous';
        }
      } catch (e) {
        // Safe fallback for parsing errors
      }
    }

    const timer = setTimeout(() => {
      if (!resolved) {
        resolved = true;
        resolve(null);
      }
    }, timeoutMs);

    img.onload = () => {
      if (!resolved) {
        resolved = true;
        clearTimeout(timer);
        resolve(img);
      }
    };

    img.onerror = () => {
      if (!resolved) {
        resolved = true;
        clearTimeout(timer);
        resolve(null);
      }
    };

    img.src = url;
  });
}
