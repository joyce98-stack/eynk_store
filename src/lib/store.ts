export const money = (value: number) => `KES ${value.toLocaleString('en-KE')}`
export const photo = (id: string, width = 720) => id.startsWith('http') ? id : `https://images.unsplash.com/${id}?auto=format&fit=crop&w=${width}&q=82`
