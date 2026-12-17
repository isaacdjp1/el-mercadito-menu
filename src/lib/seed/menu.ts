// The published El Mercadito menu (elmercaditoleamington.ca/menu, read
// 2026-12-15), in English and Spanish, with published prices in CAD cents.
// Nothing here is invented: options come from the menu's own text
// ("bacon or sausage", "Oat milk +$0.50", "Hot or iced, same price"…).
// Photos: as of 2026-12-15 the reference site has no usable dish photographs
// (its <img> photo paths return 404 and its CSS dish images are plain
// gradient placeholders), so products start without photos. Upload real
// photos in Admin → Menu & products; the menu shows them full-width.
import type { ModifierKind, Station } from "../types";


export interface SeedGroup {
  key: string;
  name_en: string;
  name_es: string;
  kind: ModifierKind;
  min_select: number;
  max_select: number;
  options: { en: string; es: string; delta?: number; default?: boolean }[];
  /** Ticket line when an optional group is left empty ("No protein"). */
  none_en?: string;
  none_es?: string;
}

export const seedGroups: SeedGroup[] = [
  {
    key: "temperature",
    name_en: "Temperature",
    name_es: "Temperatura",
    kind: "temperature",
    min_select: 1,
    max_select: 1,
    options: [
      { en: "Hot", es: "Caliente", default: true },
      { en: "Iced", es: "Frío" },
    ],
  },
  {
    key: "milk",
    name_en: "Milk",
    name_es: "Leche",
    kind: "milk",
    min_select: 1,
    max_select: 1,
    // Owner request 2026-12-16 (pre-launch): Regular Milk at no charge; every
    // other milk +$0.50 (the Boss can change these prices).
    options: [
      { en: "Regular Milk", es: "Leche regular", default: true },
      { en: "3.25% Milk", es: "Leche entera 3.25%", delta: 50 },
      { en: "Oat Milk", es: "Leche de avena", delta: 50 },
      { en: "Almond Milk", es: "Leche de almendra", delta: 50 },
      { en: "Soy Milk", es: "Leche de soya", delta: 50 },
    ],
  },
  {
    // Owner request 2026-12-16: optional flavours for espresso drinks, one at most.
    key: "coffee-flavour",
    name_en: "Coffee flavour",
    name_es: "Sabor del café",
    kind: "choice",
    min_select: 0,
    max_select: 1,
    options: [
      { en: "Hazelnut", es: "Avellana" },
      { en: "Vanilla", es: "Vainilla" },
      { en: "Caramel", es: "Caramelo" },
      { en: "Pistachio", es: "Pistacho" },
      { en: "Banana", es: "Banano" },
      { en: "Sugar-Free Caramel", es: "Caramelo sin azúcar" },
      { en: "Salted Caramel", es: "Caramelo salado" },
    ],
  },
  {
    key: "matcha-flavour",
    name_en: "Flavour",
    name_es: "Sabor",
    kind: "choice",
    min_select: 1,
    max_select: 1,
    options: [
      { en: "Strawberry", es: "Fresa" },
      { en: "Vanilla", es: "Vainilla" },
      { en: "Banana", es: "Banano" },
      { en: "Mango", es: "Mango" },
    ],
  },
  {
    key: "frappe-flavour",
    name_en: "Flavour",
    name_es: "Sabor",
    kind: "choice",
    min_select: 1,
    max_select: 1,
    options: [
      { en: "Caramel", es: "Caramelo" },
      { en: "Vanilla", es: "Vainilla" },
      { en: "Mocha", es: "Mocha" },
    ],
  },
  {
    key: "lemonade-flavour",
    name_en: "Flavour",
    name_es: "Sabor",
    kind: "choice",
    min_select: 1,
    max_select: 1,
    options: [
      { en: "Strawberry", es: "Fresa" },
      { en: "Blueberry", es: "Arándano" },
      { en: "Watermelon", es: "Sandía" },
    ],
  },
  {
    key: "tea",
    name_en: "Tea",
    name_es: "Té",
    kind: "choice",
    min_select: 1,
    max_select: 1,
    options: [
      { en: "Green", es: "Verde" },
      { en: "Chamomile", es: "Manzanilla" },
      { en: "Hibiscus", es: "Jamaica" },
      { en: "Chai", es: "Chai" },
      { en: "Earl Grey", es: "Earl Grey" },
      { en: "Mint", es: "Menta" },
    ],
  },
  // Breakfast choices requested by the owner (2026-12-18). Prices start at
  // $0.00; the Boss sets any surcharge in Admin → Menu & products.
  // Protein is optional (owner request 2026-12-19): nothing is added unless
  // chosen, and the ticket then says "No protein" / "Sin proteína".
  {
    key: "meat",
    name_en: "Protein",
    name_es: "Proteína",
    kind: "choice",
    min_select: 0,
    max_select: 1,
    none_en: "No protein",
    none_es: "Sin proteína",
    options: [
      { en: "Bacon", es: "Tocino" },
      { en: "Sausage", es: "Salchicha" },
      { en: "Both (bacon & sausage)", es: "Ambos (tocino y salchicha)" },
    ],
  },
  // Potatoes or yogurt: a substitution, never both (owner request 2026-12-19).
  {
    key: "side",
    name_en: "Side",
    name_es: "Acompañante",
    kind: "choice",
    min_select: 1,
    max_select: 1,
    options: [
      { en: "Potatoes (home fries)", es: "Papas caseras", default: true },
      { en: "Yogurt instead of potatoes", es: "Yogur en lugar de papas" },
    ],
  },
  {
    key: "coffee",
    name_en: "Coffee",
    name_es: "Café",
    kind: "choice",
    min_select: 1,
    max_select: 1,
    options: [
      { en: "Regular (caffeinated)", es: "Café regular (con cafeína)", default: true },
      { en: "Decaf (decaffeinated)", es: "Descafeinado" },
    ],
  },
  {
    key: "eggs",
    name_en: "Eggs",
    name_es: "Huevos",
    kind: "choice",
    min_select: 1,
    max_select: 1,
    options: [
      { en: "Over Easy", es: "Volteados (yema líquida)" },
      { en: "Medium", es: "Término medio (yema semilíquida)" },
      { en: "Well Done", es: "Bien cocidos" },
      { en: "Scrambled", es: "Revueltos" },
      { en: "Poached", es: "Escalfados" },
    ],
  },
  {
    key: "bread",
    name_en: "Bread",
    name_es: "Pan",
    kind: "choice",
    min_select: 1,
    max_select: 1,
    options: [
      { en: "Multigrain Bread", es: "Pan multigrano" },
      { en: "White Bread", es: "Pan blanco" },
    ],
  },
  {
    key: "beans",
    name_en: "Beans",
    name_es: "Frijoles",
    kind: "choice",
    min_select: 1,
    max_select: 1,
    options: [
      { en: "Pinto beans", es: "Frijoles pintos" },
      { en: "Black beans", es: "Frijoles negros" },
    ],
  },
  {
    key: "spread",
    name_en: "Mayo or mustard",
    name_es: "Mayonesa o mostaza",
    kind: "choice",
    min_select: 1,
    max_select: 1,
    options: [
      { en: "Mayo", es: "Mayonesa" },
      { en: "Mustard", es: "Mostaza" },
    ],
  },
];

export interface SeedProduct {
  en: string;
  es: string;
  desc_en?: string;
  desc_es?: string;
  price: number; // cents
  popular?: boolean;
  image?: string;
  groups?: string[];
  archived?: boolean;
}

export interface SeedCategory {
  slug: string;
  en: string;
  es: string;
  sub_en: string;
  sub_es: string;
  station: Station;
  products: SeedProduct[];
}

// Customer order: Temperature → Flavour → Milk → Coffee (regular/decaf).
const coffeeMilk = ["temperature", "coffee-flavour", "milk", "coffee"];

export const seedMenu: SeedCategory[] = [
  {
    slug: "brunch",
    en: "Brunch",
    es: "Brunch",
    sub_en: "Served all day, until we close",
    sub_es: "Todo el día, hasta que cerramos",
    station: "KITCHEN",
    products: [
      {
        en: "The Canuck",
        es: "The Canuck",
        desc_en:
          "Two eggs cooked to your liking, served with sourdough toast, home fries and your choice of bacon or sausage.",
        desc_es:
          "Dos huevos como los quieras, con pan tostado de masa madre, papas caseras y tocino o salchicha, a elegir.",
        price: 1250,
        groups: ["meat", "eggs", "bread", "side"],
      },
      {
        en: "Colombian",
        es: "Colombiano",
        desc_en:
          "Two arepas (corn dough stuffed with cheese), chorizo, and two eggs cooked perico-style (sautéed with onions and tomatoes).",
        desc_es:
          "Dos arepas rellenas de queso, chorizo y dos huevos pericos (revueltos con cebolla y tomate).",
        price: 1400,
        popular: true,
      },
      {
        en: "Smashed Avocado",
        es: "Tostada de aguacate",
        desc_en:
          "Smashed avocado and two eggs on sourdough with tomato, goat cheese, balsamic and sprouts.",
        desc_es:
          "Aguacate machacado y dos huevos sobre pan de masa madre, con tomate, queso de cabra, balsámico y germinados.",
        price: 1650,
        popular: true,
        groups: ["eggs", "bread"],
      },
      {
        en: "Huevos Rancheros",
        es: "Huevos Rancheros",
        desc_en:
          "Two eggs cooked ranchero-style, served with lightly fried corn tortillas and your choice of pinto or black beans.",
        desc_es:
          "Dos huevos a la ranchera, con tortillas de maíz ligeramente fritas y frijoles pintos o negros, a elegir.",
        price: 1400,
        popular: true,
        groups: ["beans"],
      },
      {
        en: "French Omelette",
        es: "Omelette francés",
        desc_en:
          "A creamy, classic omelette filled with turkey and mozzarella, served with home fries and sourdough.",
        desc_es:
          "Omelette clásico y cremoso relleno de pavo y mozzarella, con papas caseras y pan de masa madre.",
        price: 1400,
        groups: ["bread", "side"],
      },
      {
        en: "Shakshouka",
        es: "Shakshouka",
        desc_en:
          "Two poached eggs in a rich tomato and bell pepper sauce, seasoned with warm spices. Served with toast.",
        desc_es:
          "Dos huevos escalfados en una salsa espesa de tomate y pimiento, con especias cálidas. Con pan tostado.",
        price: 1650,
        groups: ["bread"],
      },
      {
        en: "French Toast",
        es: "Pan francés",
        desc_en:
          "Thick slices of toast, lightly fried to golden perfection. Dusted with powdered sugar and drizzled with maple syrup.",
        desc_es:
          "Rebanadas gruesas doradas en la sartén, con azúcar glas y miel de maple.",
        price: 900,
      },
      {
        en: "Pancakes",
        es: "Hotcakes",
        desc_en:
          "Three fluffy, golden pancakes served with fresh berries, whipped cream and maple syrup.",
        desc_es:
          "Tres pancakes esponjosos y dorados, con frutos rojos frescos, crema batida y miel de maple.",
        price: 900,
      },
    ],
  },
  {
    slug: "lunch",
    en: "Lunch",
    es: "Almuerzo",
    sub_en: "Sandwiches on sourdough, plus the plates",
    sub_es: "Sándwiches en pan de masa madre, y los platos",
    station: "KITCHEN",
    products: [
      {
        en: "BLT Sandwich",
        es: "Sándwich BLT",
        desc_en:
          "Crispy bacon, fresh lettuce, and juicy tomato served on toasted sourdough with creamy mayo.",
        desc_es:
          "Tocino crujiente, lechuga fresca y tomate jugoso en pan de masa madre tostado, con mayonesa.",
        price: 1200,
        groups: ["bread"],
      },
      {
        en: "Deli Sandwich",
        es: "Sándwich Deli",
        desc_en:
          "Oven-roasted turkey and smoked ham layered with crisp lettuce, juicy tomato, cheese and your choice of mayo or mustard on fresh sourdough.",
        desc_es:
          "Pavo al horno y jamón ahumado con lechuga, tomate, queso y mayonesa o mostaza, a elegir, en pan de masa madre.",
        price: 1200,
        groups: ["spread", "bread"],
      },
      {
        en: "Grilled Chicken Sandwich",
        es: "Sándwich de Pollo a la Parrilla",
        desc_en:
          "Marinated grilled chicken breast served on a toasted bun with crisp lettuce, fresh tomato, and mayo.",
        desc_es:
          "Pechuga marinada a la parrilla en pan tostado, con lechuga, tomate fresco y mayonesa.",
        price: 1200,
      },
      {
        en: "Veggie Sandwich",
        es: "Sándwich Vegetariano",
        desc_en:
          "For our vegans. Grilled peppers, onions, mushrooms, fresh tomato and avocado on sourdough bread.",
        desc_es:
          "Para los veganos de la casa. Pimiento, cebolla y champiñón a la parrilla, con tomate y aguacate en pan de masa madre.",
        price: 1200,
        groups: ["bread"],
      },
      {
        en: "Monte Cristo Sandwich",
        es: "Sándwich Monte Cristo",
        desc_en:
          "Layers of ham, turkey, and melted Swiss cheese dipped in a light egg batter and fried to golden perfection.",
        desc_es:
          "Capas de jamón, pavo y queso suizo fundido, pasadas por huevo y doradas en la sartén.",
        price: 1200,
        groups: ["bread"],
      },
      {
        en: "Steak Sandwich",
        es: "Sándwich de Bistec",
        desc_en:
          "Melty mozzarella, juicy steak strips, peppers, onions, and mushrooms on a ciabatta bun.",
        desc_es:
          "Mozzarella fundida, tiras de bistec, pimiento, cebolla y champiñón en pan ciabatta.",
        price: 2300,
      },
      {
        en: "Chicken Noodle Soup",
        es: "Sopa de Pollo con Fideos",
        desc_en:
          "A comforting bowl of homemade soup with tender chicken, hearty egg noodles, and fresh vegetables.",
        desc_es:
          "Un plato reconfortante de sopa casera con pollo tierno, fideos al huevo y verduras frescas.",
        price: 700,
      },
      {
        en: "Carne Asada",
        es: "Carne Asada",
        desc_en:
          "Tender, marinated grilled steak served with Mexican rice, seasoned beans and a fresh side salad.",
        desc_es:
          "Bistec marinado a la parrilla con arroz mexicano, frijoles sazonados y ensalada fresca.",
        price: 1800,
        popular: true,
      },
      {
        en: "Pechuga Asada",
        es: "Pechuga Asada",
        desc_en:
          "Juicy, marinated grilled chicken served with Mexican rice, seasoned beans and a side salad.",
        desc_es:
          "Pollo marinado a la parrilla con arroz mexicano, frijoles sazonados y ensalada.",
        price: 1700,
      },
      {
        en: "Burrito Bowl",
        es: "Burrito Bowl",
        // Removed from the active menu (owner request, 2026-12-16). Kept as an
        // archived product so it can be restored from Admin.
        archived: true,
        desc_en:
          "Steak and chicken, sautéed peppers and onions, beans, crisp lettuce, zesty pico de gallo, and fresh cilantro on rice.",
        desc_es:
          "Bistec y pollo, pimiento y cebolla salteados, frijoles, lechuga, pico de gallo y cilantro fresco sobre arroz.",
        price: 2000,
      },
    ],
  },
  {
    slug: "coffee",
    en: "Coffee",
    es: "Café",
    sub_en: "Hot or iced, same price. Milk other than regular +$0.50",
    sub_es: "Caliente o frío, mismo precio. Leche distinta a la regular +$0.50",
    station: "BARISTA",
    products: [
      { en: "Espresso", es: "Espresso", price: 300, groups: ["temperature", "coffee"] },
      {
        en: "Canadiano",
        es: "Canadiano",
        desc_en: "Their Americano, renamed. Reviews call it the best in years.",
        desc_es:
          "Su americano, con otro nombre. Las reseñas dicen que es el mejor en años.",
        price: 375,
        popular: true,
        groups: ["temperature", "coffee"],
      },
      { en: "Cappuccino", es: "Cappuccino", price: 500, groups: coffeeMilk },
      { en: "Latte", es: "Latte", price: 500, popular: true, groups: coffeeMilk },
      { en: "Flat White", es: "Flat White", price: 550, groups: coffeeMilk },
      { en: "Macchiato", es: "Macchiato", price: 325, groups: coffeeMilk },
      { en: "Cortado", es: "Cortado", price: 400, groups: coffeeMilk },
      { en: "Mocha", es: "Mocha", price: 550, groups: coffeeMilk },
      {
        en: "Matcha",
        es: "Matcha",
        desc_en: "Strawberry, vanilla, banana or mango.",
        desc_es: "De fresa, vainilla, banano o mango.",
        price: 650,
        groups: ["temperature", "matcha-flavour", "milk"],
      },
      {
        en: "Frappe",
        es: "Frappe",
        desc_en: "Caramel, vanilla or mocha.",
        desc_es: "De caramelo, vainilla o mocha.",
        price: 500,
        groups: ["frappe-flavour", "milk", "coffee"],
      },
    ],
  },
  {
    slug: "no-coffee",
    en: "No Coffee",
    es: "Sin Café",
    sub_en: "For whoever is not drinking it",
    sub_es: "Para quien no lo toma",
    station: "BARISTA",
    products: [
      { en: "Chai Latte", es: "Chai Latte", price: 450, groups: ["milk"] },
      { en: "London Fog", es: "London Fog", price: 450, groups: ["milk"] },
      { en: "Hot Chocolate", es: "Chocolate Caliente", price: 450, groups: ["milk"] },
      {
        en: "Organic Lemonade",
        es: "Limonada Orgánica",
        desc_en: "Strawberry, blueberry or watermelon.",
        desc_es: "De fresa, arándano o sandía.",
        price: 500,
        groups: ["lemonade-flavour"],
      },
      {
        en: "Tea",
        es: "Té",
        desc_en: "Green, chamomile, hibiscus, chai, earl grey or mint.",
        desc_es: "Verde, manzanilla, jamaica, chai, earl grey o menta.",
        price: 375,
        groups: ["tea"],
      },
    ],
  },
  {
    slug: "smoothies",
    en: "Smoothies",
    es: "Batidos",
    sub_en: "Real fruit, blended to order",
    sub_es: "Fruta real, licuada al momento",
    station: "BARISTA",
    products: [
      { en: "Mango", es: "Mango", price: 700 },
      { en: "Blueberry", es: "Arándano", price: 700 },
      { en: "Strawberry", es: "Fresa", price: 700 },
      { en: "Mixed Berry", es: "Frutos Rojos", price: 700 },
      {
        en: "Mangonada",
        es: "Mangonada",
        desc_en: "Mango with chamoy and chilli. The one to try.",
        desc_es: "Mango con chamoy y chile. La que hay que probar.",
        price: 800,
        popular: true,
      },
    ],
  },
];

/** Initial extras & add-ons (owner configuration, editable in Admin → Extras). */
export const seedExtras = [
  {
    en: "Arepas",
    es: "Arepas",
    desc_en: "1 order = 2 arepas",
    desc_es: "1 orden = 2 arepas",
    quantity_included: 2,
    unit_en: "arepas",
    unit_es: "arepas",
    price: 1000,
    station: "KITCHEN" as Station,
    categories: ["brunch", "lunch"],
    products: [] as string[],
  },
  {
    en: "Tortillas",
    es: "Tortillas",
    desc_en: "1 order = 3 tortillas",
    desc_es: "1 orden = 3 tortillas",
    quantity_included: 3,
    unit_en: "tortillas",
    unit_es: "tortillas",
    price: 300,
    station: "KITCHEN" as Station,
    categories: [] as string[],
    products: ["Huevos Rancheros", "Carne Asada", "Pechuga Asada"],
  },
];
