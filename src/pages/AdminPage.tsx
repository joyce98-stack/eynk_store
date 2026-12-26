import DashboardPage from './DashboardPage'
import type { Product, Order } from '../types'
type Props = { setMode: (mode: 'store'|'admin'|'distributor') => void; products: Product[]; orders: Order[]; setProductModal: (open: boolean) => void; statusNext: (id: string) => void; showToast: (message: string) => void; setVideoProduct: (product: Product) => void; onEditProduct: (product: Product | null) => void }
export default function AdminPage(props: Props) { return <DashboardPage mode="admin" {...props} /> }
