export type Product = { id: number; name: string; category: string; price: number; stock: number; image: string; videoUrl?: string; badge?: string; description: string }
export type Order = { id: string; name: string; date: string; items: string; total: number; status: string; location: string; email?: string; phone?: string; deliveryDate?: string; notes?: string }
