import { useEffect, useState } from 'react'
import '../frontend/css/style.css'
import HomePage from './pages/HomePage'
import ProductsPage from './pages/ProductsPage'
import AdminPage from './pages/AdminPage'
import DistributorPage from './pages/DistributorPage'
import { Icon } from './components/Icon'
import type { Order, Product } from './types'
import { money, photo } from './lib/store'

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000/api'
const adminHeaders = () => ({ 'X-Admin-Key': sessionStorage.getItem('eynk-admin-key') || '' })
type Mode = 'store' | 'admin' | 'distributor'

type Page = 'landingpage' | 'home' | 'products' | 'admin' | 'distributor'
export default function App({ initialPage }: { initialPage?: Page } = {}) {
  const activePage = initialPage || (document.body.dataset.page as Page | undefined) || 'home'
  const [products, setProducts] = useState<Product[]>([])
  const [orders, setOrders] = useState<Order[]>([])
  const [mode, setMode] = useState<Mode>(activePage === 'admin' ? 'admin' : activePage === 'distributor' ? 'distributor' : 'store')
  const [category, setCategory] = useState(() => new URLSearchParams(window.location.search).get('category') || 'All items')
  const [query, setQuery] = useState('')
  const [cartItems, setCartItems] = useState<Record<number, number>>(() => {
    try { return JSON.parse(localStorage.getItem('eynk-cart') || '{}') as Record<number, number> }
    catch { return {} }
  })
  const cartCount = Object.values(cartItems).reduce((count, quantity) => count + quantity, 0)
  const [cartOpen, setCartOpen] = useState(false)
  const [toast, setToast] = useState('')
  const [productModal, setProductModal] = useState(false)
  const [productName, setProductName] = useState('')
  const [productPrice, setProductPrice] = useState('')
  const [productStock, setProductStock] = useState('')
  const [productDescription, setProductDescription] = useState('')
  const [productCategory, setProductCategory] = useState('Equipment')
  const [productPhotoUrl, setProductPhotoUrl] = useState('')
  const [productVideoUrl, setProductVideoUrl] = useState('')
  const [editingProduct, setEditingProduct] = useState<Product | null>(null)
  const [mediaUploading, setMediaUploading] = useState<'photo' | 'video' | null>(null)
  const [videoProduct, setVideoProduct] = useState<Product | null>(null)
  const [orderModal, setOrderModal] = useState(false)
  const [orderStep, setOrderStep] = useState<0 | 1 | 2>(0)
  const [selectedQuantities, setSelectedQuantities] = useState<Record<number, number>>({})
  const [customerDetails, setCustomerDetails] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('eynk-customer-profile') || '{}') as { name?: string; email?: string; phone?: string }
      return { name: saved.name || '', email: saved.email || '', phone: saved.phone || '', location: '', deliveryDate: '', notes: '' }
    } catch { return { name: '', email: '', phone: '', location: '', deliveryDate: '', notes: '' } }
  })
  const [submittedOrder, setSubmittedOrder] = useState<Order | null>(null)

  const showToast = (message: string) => {
    setToast(message)
    window.setTimeout(() => setToast(''), 2800)
  }

  useEffect(() => { localStorage.setItem('eynk-cart', JSON.stringify(cartItems)) }, [cartItems])

  const addToCart = (product: Product) => {
    setCartItems(current => {
      const quantity = current[product.id] || 0
      if (quantity >= product.stock) return current
      return { ...current, [product.id]: quantity + 1 }
    })
    if ((cartItems[product.id] || 0) < product.stock) showToast(`${product.name} added to your bag`)
    else showToast(`${product.name} is at the available stock limit`)
  }

  useEffect(() => {
    Promise.all([fetch(`${API_URL}/products`), activePage === 'admin' ? fetch(`${API_URL}/orders`, { headers: adminHeaders() }) : Promise.resolve(null)]).then(async ([productResponse, orderResponse]) => {
      if (!productResponse.ok || (orderResponse && !orderResponse.ok)) throw new Error('API unavailable')
      const productData = await productResponse.json()
      setProducts(productData)
      if (orderResponse) setOrders(await orderResponse.json())
    }).catch(() => showToast('Could not load store data. Start Django with npm run server.'))
  }, [])

  const addProduct = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const product = { name: productName, category: productCategory, price: Number(productPrice), stock: Number(productStock), image: productPhotoUrl || 'photo-1578643463396-0997cb5328c1', videoUrl: productVideoUrl || undefined, description: productDescription }
    try {
      const response = await fetch(editingProduct ? `${API_URL}/products/${editingProduct.id}` : `${API_URL}/products`, { method: editingProduct ? 'PATCH' : 'POST', headers: { ...adminHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify(product) })
      if (!response.ok) throw new Error('Could not save product changes')
      const savedProduct = await response.json()
      setProducts(prev => editingProduct ? prev.map(item => item.id === savedProduct.id ? savedProduct : item) : [savedProduct, ...prev])
      setProductModal(false)
      setProductName(''); setProductPrice(''); setProductStock(''); setProductDescription('')
      setProductCategory('Equipment'); setProductPhotoUrl(''); setProductVideoUrl(''); setEditingProduct(null)
      showToast(editingProduct ? 'Product details updated' : 'Product published to the store')
    } catch (error) { showToast(error instanceof Error ? error.message : 'Could not save product. Is the backend running?') }
  }

  const prepareProductForm = (product: Product | null) => {
    setEditingProduct(product)
    setProductName(product?.name || '')
    setProductPrice(product ? String(product.price) : '')
    setProductStock(product ? String(product.stock) : '')
    setProductDescription(product?.description || '')
    setProductCategory(product?.category || 'Equipment')
    setProductPhotoUrl(product?.image || '')
    setProductVideoUrl(product?.videoUrl || '')
    setProductModal(true)
  }

  const uploadMedia = async (file: File, kind: 'photo' | 'video') => {
    const validTypes = kind === 'photo' ? ['image/jpeg', 'image/png', 'image/webp'] : ['video/mp4', 'video/webm', 'video/quicktime']
    const sizeLimit = kind === 'photo' ? 12 * 1024 * 1024 : 50 * 1024 * 1024
    if (!validTypes.includes(file.type)) { showToast(kind === 'photo' ? 'Choose a JPEG, PNG, or WebP photo.' : 'Choose an MP4, WebM, or MOV video.'); return }
    if (file.size > sizeLimit) { showToast(kind === 'photo' ? 'Photos must be smaller than 12 MB.' : 'Videos must be smaller than 50 MB.'); return }
    setMediaUploading(kind)
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Could not read this file.'))
        reader.onerror = () => reject(new Error('Could not read this file.'))
        reader.readAsDataURL(file)
      })
      const response = await fetch(`${API_URL}/uploads`, { method: 'POST', headers: { ...adminHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify({ dataUrl }) })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Could not upload this file.')
      if (kind === 'photo') setProductPhotoUrl(result.url)
      else setProductVideoUrl(result.url)
      showToast(`${kind === 'photo' ? 'Photo' : 'Video'} uploaded successfully`)
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Upload failed. Check that the backend is running.')
    } finally { setMediaUploading(null) }
  }

  const updateOrder = async (id: string) => {
    const order = orders.find(item => item.id === id)
    if (!order) return
    const status = order.status === 'Preparing' ? 'In transit' : 'Delivered'
    try {
      const response = await fetch(`${API_URL}/orders/${encodeURIComponent(id)}`, { method: 'PATCH', headers: { ...adminHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) })
      if (!response.ok) throw new Error('Could not update')
      setOrders(prev => prev.map(item => item.id === id ? { ...item, status } : item))
    } catch { showToast('Could not update order. Is the backend running?') }
  }

  const requestedTotal = products.reduce((total, product) => total + product.price * (selectedQuantities[product.id] || 0), 0)
  const requestedCount = Object.values(selectedQuantities).reduce((total, quantity) => total + quantity, 0)
  const submitOrder = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const items = Object.entries(selectedQuantities).filter(([, quantity]) => quantity > 0).map(([productId, quantity]) => ({ productId: Number(productId), quantity }))
    if (items.length === 0) { showToast('Choose at least one product for your order.'); setOrderStep(0); return }
    try {
      const response = await fetch(`${API_URL}/orders`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...customerDetails, items }) })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Could not submit order')
      setSubmittedOrder(result)
      setOrders(prev => [result, ...prev])
      setProducts(prev => prev.map(product => {
        const ordered = items.find(item => item.productId === product.id)
        return ordered ? { ...product, stock: product.stock - ordered.quantity } : product
      }))
      setCartItems({})
      setOrderStep(2)
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not submit the order. Please try again.')
    }
  }
  const closeOrderModal = () => {
    setOrderModal(false)
    setOrderStep(0)
    setSelectedQuantities({})
    setCustomerDetails({ name: '', email: '', phone: '', location: '', deliveryDate: '', notes: '' })
    setSubmittedOrder(null)
  }

  const dashboardProps = { setMode, products, orders, setProductModal, statusNext: updateOrder, showToast, setVideoProduct, onEditProduct: prepareProductForm }

  return <div className="app-shell">
    <div className="announcement"><span>GOOD THINGS FOR EVERY KITCHEN</span><span className="announcement-right">Free delivery on orders over KES 10,000 <span>✳</span></span></div>
    {mode === 'store' ? <>
      <header className="site-header">
        <a className="brand" href="#home"><span className="brand-mark">e<span>✳</span></span><span className="brand-name">eynk<span>store</span><small>GOOD THINGS FOR YOUR KITCHEN</small></span></a>
      <nav className="main-nav"><a className="nav-link" href="/frontend/home.html">Home</a><a className="nav-link" href="/frontend/products.html">Products</a><a className="nav-link" href="/frontend/products.html" onClick={() => setCategory('Kitchenware')}>Kitchenware</a><a className="nav-link" href="/frontend/products.html" onClick={() => setCategory('Kitchen Electronics')}>Kitchen Electronics</a></nav>
        <div className="header-actions"><a className="icon-button account-access" title="Your customer details" href="/frontend/auth.html"><Icon name="users" size={19}/><span>Account</span></a><button className="icon-button delivery-order-trigger" title="Order products and arrange delivery" aria-label="Order products and arrange delivery" onClick={() => { setOrderModal(true); setOrderStep(0) }}><Icon name="truck" size={19}/></button><button className="cart-button" onClick={() => setCartOpen(true)}><Icon name="bag" size={19}/><span>Bag</span><i>{cartCount}</i></button></div>
      </header>
      <main>{activePage !== 'products' && <HomePage setCategory={setCategory} showToast={showToast}/ >}{activePage !== 'landingpage' && <ProductsPage products={products} category={category} setCategory={setCategory} query={query} setQuery={setQuery} showToast={showToast} setVideoProduct={setVideoProduct} addToCart={addToCart}/>}</main>
      <footer className="site-footer"><div className="footer-brand"><a className="brand" href="#home"><span className="brand-mark">e<span>✳</span></span><span className="brand-name">eynb<span>store</span><small>GOOD THINGS FOR YOUR KITCHEN</small></span></a><p>Kitchenware, accessories, equipment and electronics for your home.</p></div><div className="footer-col"><b>COME ON IN</b><a href="#collection">Shop all</a><a href="#collection">Kitchenware</a><a href="#collection">Kitchen Electronics</a></div><div className="footer-col"><b>HERE TO HELP</b><a href="#collection">Delivery & returns</a><a href="#collection">FAQs</a><a href="#collection">Get in touch</a></div><div className="footer-note"><span>MADE WITH A LITTLE</span><b>♡</b><span>IN NAIROBI, KENYA</span><small>© 2025 Eynb Store</small></div></footer>
    </> : mode === 'admin' ? <AdminPage {...dashboardProps}/> : <DistributorPage {...dashboardProps}/>}

    {productModal && <div className="overlay centered" onClick={() => setProductModal(false)}><div className="modal-card" onClick={event => event.stopPropagation()}><div className="modal-head"><div><span className="eyebrow">THE SHOP FLOOR</span><h2>{editingProduct ? 'Edit product details' : 'Add something lovely'}</h2></div><button className="icon-button" onClick={() => setProductModal(false)} aria-label="Close"><Icon name="close"/></button></div><form className="product-form" onSubmit={addProduct}>
      <label>Product name<input className="form-control" required value={productName} onChange={event => setProductName(event.target.value)} placeholder="e.g. Golden Whisk Set"/></label>
      <div className="form-row"><label>Price (KES)<input className="form-control" required type="number" min="1" value={productPrice} onChange={event => setProductPrice(event.target.value)} placeholder="1,500"/></label><label>Available stock<input className="form-control" required type="number" min="0" value={productStock} onChange={event => setProductStock(event.target.value)} placeholder="12"/></label></div>
      <label>Category<select className="form-select" value={productCategory} onChange={event => setProductCategory(event.target.value)}><option>Kitchenware</option><option>Accessories</option><option>Equipment</option><option>Kitchen Electronics</option></select></label>
      <label>About this product<textarea className="form-control" value={productDescription} onChange={event => setProductDescription(event.target.value)} placeholder="Details, materials, size and care instructions" rows={3}/></label>
      <label className="media-upload-field"><span>Product photo <small>JPEG, PNG, or WebP · up to 12 MB</small></span><input className="form-control" type="file" accept="image/jpeg,image/png,image/webp" disabled={mediaUploading !== null} onChange={event => event.target.files?.[0] && uploadMedia(event.target.files[0], 'photo')}/></label>
      {productPhotoUrl && <div className="media-preview"><img src={productPhotoUrl} alt="Uploaded product preview"/><span>Photo ready to publish</span><button type="button" className="text-link" onClick={() => setProductPhotoUrl('')}>Remove</button></div>}
      <label className="media-upload-field"><span>Product video <small>MP4, WebM, or MOV · up to 50 MB</small></span><input className="form-control" type="file" accept="video/mp4,video/webm,video/quicktime" disabled={mediaUploading !== null} onChange={event => event.target.files?.[0] && uploadMedia(event.target.files[0], 'video')}/></label>
      {mediaUploading && <p className="uploading-note">Uploading your {mediaUploading}…</p>}{productVideoUrl && <p className="uploading-note upload-complete">Video ready to publish <button type="button" className="text-link" onClick={() => setProductVideoUrl('')}>Remove</button></p>}
      <button className="button button-dark form-submit" type="submit" disabled={mediaUploading !== null}>{mediaUploading ? 'Please wait for upload…' : editingProduct ? 'Save product changes' : 'Publish to store'} <Icon name="arrowRight" size={17}/></button>
    </form></div></div>}
    {orderModal && <div className="overlay centered order-overlay" onClick={closeOrderModal}><div className="modal-card order-modal" onClick={event => event.stopPropagation()}>
      <div className="modal-head"><div><span className="eyebrow">YOUR ORDER · {orderStep === 0 ? '01 / 02' : orderStep === 1 ? '02 / 02' : 'COMPLETE'}</span><h2>{orderStep === 2 ? 'Order received!' : orderStep === 0 ? 'What can we bring you?' : 'Where should we deliver?'}</h2></div><button className="icon-button" onClick={closeOrderModal} aria-label="Close order form"><Icon name="close"/></button></div>
      {orderStep === 2 && submittedOrder ? <div className="order-success"><div className="order-success-mark"><Icon name="check" size={28}/></div><h3>Thank you, {submittedOrder.name.split(' ')[0]}!</h3><p>Your order <b>{submittedOrder.id}</b> is with our team. We’ll contact you at {submittedOrder.phone} to confirm delivery.</p><div className="order-success-summary"><span>Items</span><b>{submittedOrder.items}</b><span>Needed by</span><b>{submittedOrder.deliveryDate}</b><span>Deliver to</span><b>{submittedOrder.location}</b><span>Order total</span><b>{money(submittedOrder.total)}</b></div><button className="button button-dark form-submit" onClick={closeOrderModal}>Back to the store</button></div> : orderStep === 0 ? <div className="order-step-content"><p className="order-step-hint">Choose what you need and how many. Stock availability is shown for every item.</p><div className="order-product-list">{products.map(product => <div className="order-product-row" key={product.id}><img src={photo(product.image, 120)} alt=""/><div className="order-product-copy"><b>{product.name}</b><small>{money(product.price)} · {product.stock} available</small></div><input aria-label={`Quantity of ${product.name}`} className="form-control order-quantity" type="number" min="0" max={product.stock} value={selectedQuantities[product.id] || ''} placeholder="0" disabled={product.stock === 0} onChange={event => setSelectedQuantities(prev => ({ ...prev, [product.id]: Math.min(product.stock, Math.max(0, Number(event.target.value))) }))}/></div>)}</div><label className="order-date-label">When do you need these items?<input className="form-control" type="date" required min={new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)} value={customerDetails.deliveryDate} onChange={event => setCustomerDetails(prev => ({ ...prev, deliveryDate: event.target.value }))}/></label><div className="order-step-footer"><span>{requestedCount} item{requestedCount === 1 ? '' : 's'} · <b>{money(requestedTotal)}</b></span><button className="button button-dark" disabled={requestedCount === 0 || !customerDetails.deliveryDate} onClick={() => setOrderStep(1)}>Continue to your details <Icon name="arrowRight" size={16}/></button></div></div> : <form className="product-form order-customer-form" onSubmit={submitOrder}><p className="order-step-hint">We’ll use these details to confirm your order and get it to the right place.</p><label>Full name<input className="form-control" required autoComplete="name" value={customerDetails.name} onChange={event => setCustomerDetails(prev => ({ ...prev, name: event.target.value }))} placeholder="Your name"/></label><div className="form-row"><label>Email address<input className="form-control" type="email" required autoComplete="email" value={customerDetails.email} onChange={event => setCustomerDetails(prev => ({ ...prev, email: event.target.value }))} placeholder="you@example.com"/></label><label>Phone number<input className="form-control" type="tel" required autoComplete="tel" value={customerDetails.phone} onChange={event => setCustomerDetails(prev => ({ ...prev, phone: event.target.value }))} placeholder="+254 7xx xxx xxx"/></label></div><label>Delivery location<input className="form-control" required autoComplete="street-address" value={customerDetails.location} onChange={event => setCustomerDetails(prev => ({ ...prev, location: event.target.value }))} placeholder="Estate, street, town or nearest landmark"/></label><label>Delivery notes <span className="optional-label">(optional)</span><textarea className="form-control" rows={2} value={customerDetails.notes} onChange={event => setCustomerDetails(prev => ({ ...prev, notes: event.target.value }))} placeholder="Any directions to help our rider find you?"/></label><div className="order-review-total"><span>{requestedCount} items · needed by {customerDetails.deliveryDate}</span><b>{money(requestedTotal)}</b></div><div className="order-step-footer"><button className="text-link" type="button" onClick={() => setOrderStep(0)}>← Back to products</button><button className="button button-dark" type="submit">Place your order <Icon name="arrowRight" size={16}/></button></div></form>}
    </div></div>}
    {cartOpen && <div className="overlay" onClick={() => setCartOpen(false)}><div className="side-drawer" onClick={event => event.stopPropagation()}><div className="drawer-head"><div><span className="eyebrow">YOUR LITTLE GOODIES</span><h2>Your bag <span>({cartCount})</span></h2></div><button className="icon-button" onClick={() => setCartOpen(false)} aria-label="Close"><Icon name="close"/></button></div>{cartCount === 0 ? <div className="cart-empty"><div>♡</div><h3>It’s looking a little empty.</h3><p>Find something useful for your kitchen.</p><button className="button button-dark" onClick={() => { setCartOpen(false); document.getElementById('collection')?.scrollIntoView({ behavior: 'smooth' }) }}>Find your first favourite</button></div> : <><div className="cart-lines">{products.filter(product => cartItems[product.id]).map(product => <div className="cart-line" key={product.id}><img src={photo(product.image, 180)} alt=""/><div className="cart-line-copy"><b>{product.name}</b><small>{money(product.price)} each</small><div className="cart-quantity"><button aria-label={`Remove one ${product.name}`} onClick={() => setCartItems(current => { const quantity = current[product.id] || 0; if (quantity <= 1) { const next = { ...current }; delete next[product.id]; return next } return { ...current, [product.id]: quantity - 1 } })}>−</button><span>{cartItems[product.id]}</span><button aria-label={`Add one ${product.name}`} disabled={cartItems[product.id] >= product.stock} onClick={() => setCartItems(current => ({ ...current, [product.id]: Math.min(product.stock, (current[product.id] || 0) + 1) }))}>+</button></div></div><strong>{money(product.price * cartItems[product.id])}</strong></div>)}</div><div className="cart-total"><span>Subtotal</span><b>{money(products.reduce((total, product) => total + product.price * (cartItems[product.id] || 0), 0))}</b></div><button className="button button-dark checkout-button" onClick={() => { setSelectedQuantities(cartItems); setCartOpen(false); setOrderModal(true); setOrderStep(0) }}>Continue to checkout <Icon name="arrowRight" size={17}/></button></>}</div></div>}
    {videoProduct?.videoUrl && <div className="overlay centered" onClick={() => setVideoProduct(null)}><div className="uploaded-video-modal" onClick={event => event.stopPropagation()}><button className="icon-button uploaded-video-close" onClick={() => setVideoProduct(null)} aria-label="Close video"><Icon name="close"/></button><video controls autoPlay src={videoProduct.videoUrl}><track kind="captions"/></video><div><span className="eyebrow">PRODUCT VIDEO</span><h3>{videoProduct.name}</h3></div></div></div>}
    {toast && <div className="toast"><Icon name="check" size={18}/>{toast}</div>}
  </div>
}
,