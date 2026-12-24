import type { Logger } from '@shopstream/common';
import { Category, slugify } from './models/category';
import { Product } from './models/product';

/** Demo catalogue: 4 categories, 24 products. Only runs when the catalogue is empty. */
const DATA: Record<string, [name: string, priceCents: number, stock: number, description: string][]> = {
  Electronics: [
    ['Wireless Earbuds', 4999, 40, 'Bluetooth 5.3 earbuds with 24-hour battery case.'],
    ['USB-C Charger 65W', 3499, 60, 'Fast charger for laptops and phones.'],
    ['Mechanical Keyboard', 8999, 15, 'Hot-swappable switches, RGB backlight.'],
    ['4K Webcam', 6999, 8, 'Auto-focus webcam with dual microphones.'],
    ['Portable SSD 1TB', 10999, 12, 'Pocket-size SSD, 1000 MB/s.'],
    ['Smart Plug (2-pack)', 2499, 3, 'Control lamps from your phone.'],
  ],
  Home: [
    ['Ceramic Coffee Mug', 1299, 100, 'Stoneware mug, 350 ml, dishwasher safe.'],
    ['Linen Throw Blanket', 4599, 20, 'Soft washed linen, 130 x 170 cm.'],
    ['Desk Lamp', 3999, 25, 'Dimmable LED lamp with warm and cool light.'],
    ['Plant Pot Set', 2899, 30, 'Three matte pots with drainage trays.'],
    ['Scented Candle', 1599, 0, 'Cedar and vanilla, 40-hour burn.'],
    ['Wall Clock', 3299, 10, 'Silent quartz movement, 30 cm.'],
  ],
  Books: [
    ['Designing Data-Intensive Apps', 3999, 18, 'Classic on databases, streams and distributed systems.'],
    ['Clean Code', 3499, 22, 'Practical advice for readable software.'],
    ['The Pragmatic Programmer', 3799, 14, 'Tips for a better developer career.'],
    ['Refactoring', 4299, 9, 'Improving the design of existing code.'],
    ['You Don\'t Know JS', 2999, 30, 'Deep dive into JavaScript.'],
    ['Microservices Patterns', 4499, 6, 'Sagas, event sourcing and more.'],
  ],
  Sports: [
    ['Yoga Mat', 2999, 35, 'Non-slip 6 mm mat with carry strap.'],
    ['Running Socks (3-pack)', 1499, 80, 'Breathable cushioned socks.'],
    ['Water Bottle 1L', 1999, 50, 'Insulated stainless steel bottle.'],
    ['Resistance Bands', 2199, 40, 'Five bands from light to extra heavy.'],
    ['Jump Rope', 999, 2, 'Adjustable speed rope with ball bearings.'],
    ['Foam Roller', 2499, 16, 'Firm roller for muscle recovery.'],
  ],
};

export async function seedCatalog(logger: Logger) {
  if (await Product.exists({})) return;
  for (const [name, products] of Object.entries(DATA)) {
    const cat = await Category.findOneAndUpdate({ slug: slugify(name) }, { $setOnInsert: { name, slug: slugify(name) } }, { upsert: true, new: true });
    await Product.insertMany(products.map(([pName, priceCents, stock, description]) => ({ name: pName, priceCents, stock, description, categoryId: cat._id })));
  }
  logger.info('Seeded demo catalogue');
}
