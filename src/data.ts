import type { Order, Product } from './types'

export const initialProducts: Product[] = [
  { id: 1, name: 'Artisan Stand Mixer', category: 'Equipment', price: 24500, stock: 8, image: 'photo-1578643463396-0997cb5328c1', badge: 'Bestseller', description: 'Powerful 6-speed mixer with a 5L stainless steel bowl. Built for bread dough, buttercream and everything in between.' },
  { id: 2, name: 'Precision Piping Set', category: 'Accessories', price: 1850, stock: 24, image: 'photo-1513364776144-60967b0f800f', description: '12 stainless steel tips and reusable piping bags for beautifully finished cakes.' },
  { id: 3, name: 'Ceramic Mixing Bowls', category: 'Kitchenware', price: 3200, stock: 15, image: 'photo-1556911220-bff31c812dba', badge: 'Popular', description: 'A set of three glazed ceramic bowls, made for mixing, serving and looking lovely on your counter.' },
  { id: 4, name: 'Digital Kitchen Scale', category: 'Kitchen Electronics', price: 2900, stock: 12, image: 'photo-1556910103-1c02745aae4d', description: 'Get your measurements just right with accurate gram and ounce settings.' },
  { id: 5, name: 'Fluted Tart Tin Set', category: 'Kitchenware', price: 1450, stock: 31, image: 'photo-1464195244916-405fa0a82545', description: 'Three non-stick loose-base tart tins for crisp pastry and effortless release.' },
  { id: 6, name: 'Silicone Spatula Trio', category: 'Accessories', price: 950, stock: 42, image: 'photo-1556911220-e15b29be8c8f', badge: 'Great value', description: 'Flexible, heat-resistant spatulas that make sure every last bit makes it into the bowl.' },
  { id: 7, name: 'Layer Cake Turntable', category: 'Accessories', price: 2800, stock: 7, image: 'photo-1578985545062-69928b1d9587', description: 'Smooth, steady rotation makes icing and decorating layer cakes feel effortless.' },
  { id: 8, name: 'Baker’s Essentials Box', category: 'Kitchenware', price: 4800, stock: 5, image: 'photo-1509440159596-0249088772ff', badge: 'Only a few left', description: 'A thoughtful starter set with measuring tools, a whisk, scraper and everyday baking essentials.' },
]

export const initialOrders: Order[] = [
  { id: 'EYB-2841', name: 'Miriam Wanjiku', date: 'Today, 9:42 am', items: 'Stand Mixer × 1, Piping Set × 2', total: 28200, status: 'Preparing', location: 'Kilimani, Nairobi' },
  { id: 'EYB-2838', name: 'Peter Otieno', date: 'Today, 8:15 am', items: 'Ceramic Bowls × 1', total: 3200, status: 'In transit', location: 'Westlands, Nairobi' },
  { id: 'EYB-2835', name: 'Aisha Hassan', date: 'Yesterday', items: 'Tart Tins × 2, Spatula Trio × 1', total: 3850, status: 'Delivered', location: 'Nyali, Mombasa' },
  { id: 'EYB-2829', name: 'Daniel Kamau', date: 'Yesterday', items: 'Digital Scale × 1', total: 2900, status: 'Preparing', location: 'Nakuru Town' },
]
