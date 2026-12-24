/**
 * RAIS AGENCIES — High-Impact Product Visual Media Mapper
 * Maps SKUs and product titles directly to local product packaging pack-shots
 * stored in `/assets/products/` for instant visual recognition by kitchen operators and counter staff.
 */

// Direct SKU mapping to public asset images (Harmonized with Rayachoty Depot Catalog)
const SKU_IMAGE_MAP = {
  // Packaging Boxes & Disposables
  'RAIS-BOX-01': 'boxes_display_pizza_burger.jpg',
  'RAIS-BOX-02': 'chicken_box_4_5x8.jpg',
  'RAIS-BOX-03': 'pizza_boxes_assortment.jpg',
  'RAIS-BOX-04': 'burger_box_printed.jpg',
  'RAIS-BOX-05': 'burger_boxes.jpg',
  'RAIS-BOX-06': 'fried_chicken_buckets_trio.jpg',
  'RAIS-BKT-01': 'fried_chicken_buckets_trio.jpg',
  'RAIS-PAC-KFCB': 'fried_chicken_buckets_trio.jpg',
  'RAIS-PAC-BUKE': 'fried_chicken_buckets_trio.jpg',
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
  'RAIS-CHK-03': 'itc_chicken_popcorn_pack_highres.jpg',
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
  'RAIS-VEG-02': 'hup_hup_french_fries.jpg',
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
  'RAIS-MOJ-01': 'mojito_lime_mint.jpg',
  'RAIS-MOJ-02': 'mojito_blue_curacao.jpg',
  'RAIS-MOJ-STRA': 'manama_strawberry_mojito.jpg',

  // Vegetables, Sauces, Bakery & Whip Topping
  'RAIS-VEG-BABY': 'baby_corn_pack.jpg',
  'RAIS-VEG-BUTT-MUSH': 'button_mushroom_pack.jpg',
  'RAIS-SAU-DELM': 'gourmet_sauces.jpg',
  'RAIS-VEG-MEXI': 'fresh2go_tortilla_8_5.jpg',
  'RAIS-VEG-SAND': 'burger_buns.jpg',
  'RAIS-BRE-TROP': 'milky_mist_fresh_cream.jpg',
  'RAIS-VEG-JALA': 'habit_jalapenos_tin.jpg'
};

// Keyword matcher rules for dynamic recommendations and products
const KEYWORD_RULES = [
  { pattern: /ALOO\s*TIKKI|TIKKI/i, file: 'chill_fill_aloo_tikki_1_5kg.jpg', te: 'చిల్ ఫిల్ ఆలూ టిక్కీ డిపోలో సిద్ధం' },
  { pattern: /POTATO.*SHOTZ|CHEESE\s*SHOTZ/i, file: 'chill_fill_potato_cheese_shotz_1kg.jpg', te: 'పొటాటో చీజ్ షాట్జ్ డిపో స్టాక్' },
  { pattern: /BUCKET|BUKET|KFC/i, file: 'fried_chicken_buckets_trio.jpg', te: 'ఫ్రైడ్ చికెన్ బకెట్లు డిపోలో సిద్ధం' },
  { pattern: /BUTTER\s*PAPER|GREASEPROOF|WRAPPING\s*PAPER/i, file: 'butter_paper_pack.jpg', te: 'రాయచోటి డిపోలో తాజా బట్టర్ పేపర్ స్టాక్ సిద్ధంగా ఉంది' },
  { pattern: /TISSUE/i, file: 'tissue_papers_pack.jpg', te: 'టిష్యూ పేపర్స్ డిపోలో సిద్ధంగా ఉన్నాయి' },
  { pattern: /NUTRILITE|TABLE\s*BUTTER/i, file: 'nutrilite_butter.jpg', te: 'న్యూట్రిలైట్ బట్టర్ డిపో స్టాక్' },
  { pattern: /FRESH\s*CREAM/i, file: 'milky_mist_fresh_cream.jpg', te: 'మిల్కీ మిస్ట్ ఫ్రెష్ క్రీమ్ డిపో స్టాక్' },
  { pattern: /HABIT.*JALAPENO|JALAPENO.*HABIT/i, file: 'habit_jalapenos_tin.jpg', te: 'హాబిట్ స్లైస్డ్ జలపెనోస్ డిపోలో ఉన్నాయి' },
  { pattern: /JALAPENO/i, file: 'pickled_sliced_jalapenos.jpg', te: 'స్లైస్డ్ జలపెనోస్ డిపోలో ఉన్నాయి' },
  { pattern: /PORTION\s*CUP|DIP\s*CUP|35\s*M/i, file: 'mayo_portion_cups.jpg', te: 'మాయో మరియు డిప్ కప్పులు డిపోలో ఉన్నాయి' },
  { pattern: /PERI\s*PERI/i, file: 'vkl_peri_peri_sprinkler.jpg', te: 'ఫ్రెంచ్ ఫ్రైస్ పై పెరి పెరి బెస్ట్ కాంబినేషన్' },
  { pattern: /OREGANO/i, file: 'big_bell_oregano.jpg', te: 'పిజ్జా కోసం ఒరేగానో తాజా స్టాక్' },
  { pattern: /CHILLI\s*FLAKES|CHILI\s*FLAKES/i, file: 'chilli_flakes.jpg', te: 'పిజ్జా చిల్లీ ఫ్లేక్స్ తాజా స్టాక్' },
  { pattern: /CHICKEN\s*BOX/i, file: 'chicken_box_4_5x8.jpg', te: 'చికెన్ స్నాక్ బాక్సులు డిపోలో ఉన్నాయి' },
  { pattern: /PIZZA\s*BOX/i, file: 'pizza_boxes_assortment.jpg', te: 'పిజ్జా బాక్సులు డిపోలో సిద్ధంగా ఉన్నాయి' },
  { pattern: /BURGER\s*BOX/i, file: 'burger_box_printed.jpg', te: 'ప్రింటెడ్ బర్గర్ బాక్సులు డిపో స్టాక్' },
  { pattern: /TANDOORI\s*MAYO/i, file: 'delmonte_tandoori_mayo.jpg', te: 'డెల్మోంటే తందూరి మాయో సాస్' },
  { pattern: /EGGLESS\s*MAYO|CLASSIC\s*MAYO/i, file: 'delmonte_eggless_mayo_1kg.jpg', te: 'డెల్మోంటే క్లాసిక్ మాయోనైస్' },
  { pattern: /MAYO|MAYONNAISE|MAYONIES/i, file: 'delmonte_tandoori_mayo.jpg', te: 'రుచికరమైన మాయోనైస్ డిపో స్టాక్' },
  { pattern: /BARBEQUE|BARBIQUE|BBQ/i, file: 'delmonte_barbeque_sauce.jpg', te: 'డెల్మోంటే బార్బెక్యూ సాస్' },
  { pattern: /PIZZA\s*PASTA\s*SAUCE/i, file: 'delmonte_pizza_pasta_sauce.jpg', te: 'డెల్మోంటే పిజ్జా పాస్తా సాస్' },
  { pattern: /CHOCOLATE/i, file: 'foodrite_chocolate_dressing.jpg', te: 'ఫుడ్‌రైట్ చాక్లెట్ డ్రెస్సింగ్' },
  { pattern: /SCHEZWAN|SCHEZEWAN|SZECHUAN/i, file: 'gourmet_sauces.jpg', te: 'షెజ్వాన్ సాస్' },
  { pattern: /CULINARY|SOYA|CHILLI\s*SAU|GREEN\s*CHILLI/i, file: 'culinary_sauce_5kg.jpg', te: 'కిచెన్ క్యూలినరీ సాస్ క్యాన్లు' },
  { pattern: /VINEGAR|VENIGER/i, file: 'cooking_vinegar.jpg', te: 'కుకింగ్ వెనిగర్ బాటిల్' },
  { pattern: /PANKO|BREAD\s*CRUMB/i, file: 'chefs_art_panko_breadcrumbs.jpg', te: 'క్రిస్పీ పాంకో బ్రెడ్ క్రంబ్స్' },
  { pattern: /KETCHUP|KECHUP|TOMATO\s*SAUCE/i, file: 'delmonte_ketchup_1_1kg.jpg', te: 'డెల్మోంటే కెచప్ బాటిల్స్ & పౌచ్‌లు' },
  { pattern: /CHEESE\s*SLICE/i, file: 'milky_mist_cheese_slices.jpg', te: 'మిల్కీ మిస్ట్ చీజ్ స్లైసెస్' },
  { pattern: /GODREJ.*PANEER|YUMMIEZ.*PANEER/i, file: 'godrej_paneer_patty.jpg', te: 'గోద్రెజ్ పనీర్ ప్యాటీ డిపోలో సిద్ధం' },
  { pattern: /PANEER\s*PATTY/i, file: 'itc_spicy_paneer_patty.jpg', te: 'ఐటీసీ పనీర్ ప్యాటీ' },
  { pattern: /PANEER/i, file: 'paneer_diced_cubes.jpg', te: 'మిల్కీ మిస్ట్ మలై పనీర్' },
  { pattern: /MOZZARELLA|MOZEROLLA|CHEESE/i, file: 'milky_mist_mozzarella_2kg.jpg', te: 'మిల్కీ మిస్ట్ మొజారెల్లా చీజ్' },
  { pattern: /SMILES|MCCAIN/i, file: 'mccain_smiles.jpg', te: 'మెక్కెయిన్ స్మైల్స్ డిపో స్టాక్' },
  { pattern: /HUP\s*HUP/i, file: 'hup_hup_french_fries.jpg', te: 'హప్ హప్ ఫ్రెంచ్ ఫ్రైస్ 6MM స్టాక్' },
  { pattern: /FRIES|FRENCH\s*FRIES/i, file: 'amul_french_fries_6mm.jpg', te: 'అముల్ ఫ్రెంచ్ ఫ్రైస్ క్రిస్పీ స్టాక్' },
  { pattern: /TORTILLA|TOTRILLA|WRAP/i, file: 'fresh2go_tortilla_8_5.jpg', te: 'ఫ్రెష్2గో టోర్టిల్లా ర్యాప్స్' },
  { pattern: /MOMO/i, file: 'triken_chicken_momos.jpg', te: 'చికెన్ & వెజ్ మోమోస్ తాజా బ్యాచ్' },
  { pattern: /POPCORN/i, file: 'itc_chicken_popcorn_pack_highres.jpg', te: 'చికెన్ పాప్‌కార్న్ డిపోలో సిద్ధం' },
  { pattern: /NUGGET/i, file: 'itc_crunchy_chicken_nuggets.jpg', te: 'ఐటీసీ చికెన్ నగ్గెట్స్' },
  { pattern: /FINGER/i, file: 'chicken_fingers.jpg', te: 'క్రిస్పీ చికెన్ ఫింగర్స్' },
  { pattern: /VEG.*PATTY/i, file: 'chill_fill_veg_patty.jpg', te: 'క్రిస్పీ వెజ్ బర్గర్ ప్యాటీ' },
  { pattern: /PATTY/i, file: 'chicken_patty.jpg', te: 'చికెన్ బర్గర్ ప్యాటీ' },
  { pattern: /SPRING\s*ROLL/i, file: 'spring_rolls.jpg', te: 'క్రిస్పీ స్ప్రింగ్ రోల్స్' },
  { pattern: /VEGGIE\s*BITE|CRISPY\s*VEGGIE|HYFUN/i, file: 'hyfun_crispy_veggie_bites.jpg', te: 'క్రిస్పీ వెజ్జీ బైట్స్ డిపో స్టాక్' },
  { pattern: /VEGGIE\s*BALL/i, file: 'veggie_balls.jpg', te: 'వెజ్జీ బాల్స్ డిపో స్టాక్' },
  { pattern: /CHEESY.*TRIANGLE|CORN\s*TRIANGLE/i, file: 'cheesy_triangle.jpg', te: 'చీజీ కార్న్ ట్రయాంగిల్స్' },
  { pattern: /BREADING|CAJUN/i, file: 'vkl_crispy_cajun_breading.jpg', te: 'వికెఎల్ క్రిస్పీ బ్రెడ్డింగ్ మిక్స్' },
  { pattern: /MARINADE|MARINDE/i, file: 'vkl_extra_hs_marinade.jpg', te: 'హాట్ & స్పైసీ చికెన్ మెరినేడ్' },
  { pattern: /BABY\s*CORN/i, file: 'baby_corn_pack.jpg', te: 'బేబీ కార్న్ ప్యాకెట్లు' },
  { pattern: /BUTTON\s*MUSHROOM|MUSHROOM/i, file: 'button_mushroom_pack.jpg', te: 'బటన్ మష్రూమ్ ప్యాకెట్లు' },
  { pattern: /SWEET\s*CORN/i, file: 'sweet_corn_pack.jpg', te: 'స్వీట్ కార్న్ ప్యాకెట్లు' },
  { pattern: /SANDWICH\s*BREAD|\bBREAD\b|BUN/i, file: 'burger_buns.jpg', te: 'సాఫ్ట్ బర్గర్ బన్స్ & బ్రెడ్' },
  { pattern: /WHIP\s*TOPPING|TROPOLITE|ECOTROP/i, file: 'milky_mist_fresh_cream.jpg', te: 'విప్ క్రీమ్ టాపింగ్' },
  { pattern: /PIZZA\s*BASE/i, file: 'pizza_base.jpg', te: 'పిజ్జా బేస్‌లు డిపోలో ఉన్నాయి' },
  { pattern: /BLUECUR|BLUE\s*CURA/i, file: 'mojito_blue_curacao.jpg', te: 'బ్లూ క్యురాకో మొజితో సిరప్' },
  { pattern: /LIME.*MINT/i, file: 'mojito_lime_mint.jpg', te: 'లైమ్ & మింట్ మొజితో సిరప్' },
  { pattern: /BLACKCURRANT/i, file: 'foodrite_blackcurrant_crush.jpg', te: 'బ్లాక్ కరెంట్ ఫ్రూట్ క్రష్' },
  { pattern: /BLUEBERRY/i, file: 'foodrite_blueberry_crush.jpg', te: 'బ్లూబెర్రీ ఫ్రూట్ క్రష్' },
  { pattern: /BUTTERSCOTCH/i, file: 'foodrite_butterscotch_crush.jpg', te: 'బటర్‌స్కాచ్ ఫ్రూట్ క్రష్' },
  { pattern: /MOJITO|MOJI|SYRUP/i, file: 'manama_strawberry_mojito.jpg', te: 'మనమ మొజితో సిరప్‌లు' },
  { pattern: /CHILLY|CHILLI/i, file: 'chilly_powder.jpg', te: 'రాయచోటి స్పైస్ పౌడర్ స్టాక్' },
  { pattern: /TURMERIC/i, file: 'turmeric_powder.jpg', te: 'పసుపు పొడి డిపో స్టాక్' },
  { pattern: /CORIANDER/i, file: 'coriander_powder.jpg', te: 'ధనియాల పొడి డిపో స్టాక్' },
  { pattern: /BOX/i, file: 'boxes_display_pizza_burger.jpg', te: 'పార్సిల్ బాక్సులు డిపోలో సిద్ధం' }
];

/**
 * Resolves the relative image path for a product or suggestion.
 */
export function getProductImageFilename(sku, name = '') {
  const cleanSku = (sku || '').trim().toUpperCase();
  const rawName = (name || '').trim();

  // 1. Check strong name keywords first to guarantee accurate image mapping
  if (/ALOO\s*TIKKI|TIKKI/i.test(rawName)) {
    return 'chill_fill_aloo_tikki_1_5kg.jpg';
  }
  if (/POTATO.*SHOTZ|CHEESE\s*SHOTZ/i.test(rawName)) {
    return 'chill_fill_potato_cheese_shotz_1kg.jpg';
  }
  if (/BUCKET|BUKET|KFC/i.test(rawName)) {
    return 'fried_chicken_buckets_trio.jpg';
  }
  if (/TANDOORI\s*MAYO/i.test(rawName)) {
    return 'delmonte_tandoori_mayo.jpg';
  }
  if (/EGGLESS\s*MAYO|CLASSIC\s*MAYO/i.test(rawName)) {
    return 'delmonte_eggless_mayo_1kg.jpg';
  }
  if (/MAYO.*SACHET|MAYONIES.*SACHET/i.test(rawName)) {
    return 'foodrite_mayo_sachets.jpg';
  }
  if (/MAYO.*CUP|35\s*M/i.test(rawName)) {
    return 'mayo_portion_cups.jpg';
  }
  if (/MAYO|MAYONNAISE|MAYONIES/i.test(rawName)) {
    return /FOODRITE|MEALTIME/i.test(rawName) ? 'mealtime_veg_mayo.jpg' : 'delmonte_tandoori_mayo.jpg';
  }
  if (/CREAMY\s*CHEESE/i.test(rawName)) {
    return 'delmonte_creamy_cheese.jpg';
  }
  if (/BARBEQUE|BARBIQUE|BBQ/i.test(rawName)) {
    return 'delmonte_barbeque_sauce.jpg';
  }
  if (/PIZZA\s*PASTA\s*SAUCE/i.test(rawName)) {
    return 'delmonte_pizza_pasta_sauce.jpg';
  }
  if (/CHOCOLATE.*DRESSING|CHOCOLATE.*SYRUP/i.test(rawName)) {
    return 'foodrite_chocolate_dressing.jpg';
  }
  if (/CULINARY|SOYA|GREEN\s*CHILLI/i.test(rawName)) {
    return 'culinary_sauce_5kg.jpg';
  }
  if (/VINEGAR|VENIGER/i.test(rawName)) {
    return 'cooking_vinegar.jpg';
  }
  if (/PANKO|BREAD\s*CRUMB/i.test(rawName)) {
    return 'chefs_art_panko_breadcrumbs.jpg';
  }
  if (/MAYANK/i.test(rawName)) {
    return 'mayank_gold_ketchup_9g.jpg';
  }
  if (/(KETCHUP|KECHUP).*SACHET|SACHET.*(KETCHUP|KECHUP)|8\s*GRAM|9\s*GRAM/i.test(rawName) && /KETCHUP|KECHUP/i.test(rawName)) {
    return 'ketchup_sachets.jpg';
  }
  if (/KETCHUP|KECHUP|TOMATO\s*SAUCE/i.test(rawName)) {
    return /FOODRITE|FDR/i.test(rawName) ? 'foodrite_tomato_ketchup.jpg' : 'delmonte_ketchup_1_1kg.jpg';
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
  if (/FRESH\s*CREAM/i.test(rawName)) {
    return 'milky_mist_fresh_cream.jpg';
  }
  if (/JALAPENO/i.test(rawName)) {
    return /HABIT/i.test(rawName) ? 'habit_jalapenos_tin.jpg' : 'pickled_sliced_jalapenos.jpg';
  }
  if (/TORTILLA|TOTRILLA|WRAP/i.test(rawName)) {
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
  if (/CHILLI\s*FLAKES|CHILI\s*FLAKES/i.test(rawName)) {
    return 'chilli_flakes.jpg';
  }
  if (/BLUECUR|BLUE\s*CURA/i.test(rawName)) {
    return 'mojito_blue_curacao.jpg';
  }
  if (/LIME.*MINT/i.test(rawName)) {
    return 'mojito_lime_mint.jpg';
  }
  if (/BLACKCURRANT/i.test(rawName)) {
    return 'foodrite_blackcurrant_crush.jpg';
  }
  if (/BLUEBERRY/i.test(rawName)) {
    return 'foodrite_blueberry_crush.jpg';
  }
  if (/BUTTERSCOTCH/i.test(rawName)) {
    return 'foodrite_butterscotch_crush.jpg';
  }
  if (/STRAWBERRY.*MOJ|MOJI/i.test(rawName)) {
    return 'manama_strawberry_mojito.jpg';
  }
  if (/SMILES|MCCAIN/i.test(rawName)) {
    return 'mccain_smiles.jpg';
  }
  if (/POPCORN/i.test(rawName)) {
    return 'itc_chicken_popcorn_pack_highres.jpg';
  }
  if (/NUGGET/i.test(rawName)) {
    return /PANEER/i.test(rawName) ? 'paneer_diced_cubes.jpg' : 'itc_crunchy_chicken_nuggets.jpg';
  }
  if (/FINGER/i.test(rawName)) {
    return 'chicken_fingers.jpg';
  }
  if (/VEG.*PATTY/i.test(rawName)) {
    return 'chill_fill_veg_patty.jpg';
  }
  if (/GODREJ.*PANEER|YUMMIEZ.*PANEER/i.test(rawName)) {
    return 'godrej_paneer_patty.jpg';
  }
  if (/PANEER\s*PATTY/i.test(rawName)) {
    return 'itc_spicy_paneer_patty.jpg';
  }
  if (/CHICKEN\s*PATTY|BURGER\s*PATTY/i.test(rawName)) {
    return 'chicken_patty.jpg';
  }
  if (/PANEER/i.test(rawName)) {
    return 'paneer_diced_cubes.jpg';
  }
  if (/SPRING\s*ROLL/i.test(rawName)) {
    return 'spring_rolls.jpg';
  }
  if (/VEGGIE\s*BITE|CRISPY\s*VEGGIE|HYFUN/i.test(rawName)) {
    return 'hyfun_crispy_veggie_bites.jpg';
  }
  if (/VEGGIE\s*BALL/i.test(rawName)) {
    return 'veggie_balls.jpg';
  }
  if (/CHEESY.*TRIANGLE|CORN\s*TRIANGLE/i.test(rawName)) {
    return 'cheesy_triangle.jpg';
  }
  if (/MOMO/i.test(rawName)) {
    return /VEG/i.test(rawName) ? 'veg_momos.jpg' : 'triken_chicken_momos.jpg';
  }
  if (/CHICKEN\s*BOX/i.test(rawName)) {
    return 'chicken_box_4_5x8.jpg';
  }
  if (/BURGER\s*BOX/i.test(rawName)) {
    return 'burger_box_printed.jpg';
  }
  if (/PIZZA\s*BOX/i.test(rawName)) {
    return 'pizza_boxes_assortment.jpg';
  }
  if (/PIZZA\s*BASE/i.test(rawName)) {
    return 'pizza_base.jpg';
  }
  if (/BURGER\s*BUN/i.test(rawName)) {
    return 'burger_buns.jpg';
  }
  if (/CHEESE\s*SLICE/i.test(rawName)) {
    return 'milky_mist_cheese_slices.jpg';
  }
  if (/MOZZARELLA|MOZEROLLA/i.test(rawName)) {
    return /1\s*KG/i.test(rawName) ? 'milky_mist_mozzarella_1kg.jpg' : 'milky_mist_mozzarella_2kg.jpg';
  }
  if (/HUP\s*HUP/i.test(rawName)) {
    return 'hup_hup_french_fries.jpg';
  }
  if (/FRIES|FRENCH\s*FRIES/i.test(rawName)) {
    return /9\s*MM/i.test(rawName) ? 'amul_french_fries_9mm.jpg' : 'amul_french_fries_6mm.jpg';
  }
  if (/CHILLY\s*POWDER|CHILLI\s*POWDER/i.test(rawName)) {
    return 'chilly_powder.jpg';
  }
  if (/TURMERIC/i.test(rawName)) {
    return 'turmeric_powder.jpg';
  }
  if (/CORIANDER/i.test(rawName)) {
    return 'coriander_powder.jpg';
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

  // Graceful fallback to general food/sauce image (boxes_display_pizza_burger.jpg is reserved for actual boxes)
  return 'gourmet_sauces.jpg';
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
