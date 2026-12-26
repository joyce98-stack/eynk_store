import { useMemo } from 'react'
import type { Product } from '../types'
import { Icon } from '../components/Icon'
import { money, photo } from '../lib/store'

const categories = ['All items', 'Kitchenware', 'Accessories', 'Equipment', 'Kitchen Electronics']
type Props = { products: Product[]; category: string; setCategory: (value: string) => void; query: string; setQuery: (value: string) => void; showToast: (message: string) => void; setVideoProduct: (product: Product) => void; addToCart: (product: Product) => void }
export default function ProductsPage({ products, category, setCategory, query, setQuery, showToast, setVideoProduct, addToCart }: Props) {
  const filtered = useMemo(() => products.filter(p => (category === 'All items' || p.category === category) && p.name.toLowerCase().includes(query.toLowerCase())), [products, category, query])
  return (
        <section className="collection-section" id="collection"><div className="section-top"><div><div className="eyebrow">GOOD THINGS FOR YOUR KITCHEN</div><h2>Make every day <em>in the kitchen.</em></h2><p className="section-intro">Shop kitchenware, useful accessories, equipment and electronics for your home.</p></div><a className="text-link desktop-link" href="#collection" onClick={() => setCategory('All items')}>See all the good stuff <Icon name="arrowRight" size={16}/></a></div>
          <div className="shop-controls"><div className="category-pills">{categories.map(c => <button key={c} className={category === c ? 'category-pill selected' : 'category-pill'} onClick={() => setCategory(c)}>{c}</button>)}</div><label className="search-box"><Icon name="search" size={17}/><input placeholder="Find your next favourite…" value={query} onChange={e => setQuery(e.target.value)}/><span>⌕</span></label></div>
          <div className="product-grid">{filtered.map(product => <article className="product-card" key={product.id}><div className="product-image-wrap"><img src={photo(product.image, 760)} alt={product.name} loading="lazy"/>{product.badge && <span className="product-badge">{product.badge}</span>}<button className="heart-button" title="Save item" onClick={() => showToast('Saved for your next visit ♡')}><Icon name="heart" size={17}/></button>{product.videoUrl && <button className="video-chip" onClick={() => setVideoProduct(product)}><Icon name="play" size={13}/> See it in action</button>}<button className="quick-add" onClick={() => addToCart(product)} aria-label={`Add ${product.name} to bag`} disabled={product.stock === 0}><Icon name="plus" size={20}/></button></div><div className="product-meta"><div><span className="product-category">{product.category}</span><h3>{product.name}</h3></div><span className="product-price">{money(product.price)}</span></div><div className="stock-line"><span className={product.stock < 7 ? 'stock-dot low' : 'stock-dot'}/>{product.stock > 0 ? `${product.stock} in stock` : 'Out of stock'}<span className="stock-help">Ready to ship</span></div></article>)}</div>
          {filtered.length === 0 && <div className="empty-state"><span>☁</span><h3>No products found just yet.</h3><p>Try another search or browse all of our kitchen goods.</p><button className="text-link" onClick={() => {setQuery(''); setCategory('All items')}}>See all items <Icon name="arrowRight" size={15}/></button></div>}
          <div className="collection-bottom"><span>✳</span> Good things for every kind of kitchen <span>✳</span><button className="text-link" onClick={() => setCategory('All items')}>Shop the whole collection <Icon name="arrowRight" size={15}/></button></div>
        </section>
  )
}
