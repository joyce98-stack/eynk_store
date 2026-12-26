from django.contrib import admin

from .models import (
    AuditLog,
    Category,
    Customer,
    DeliveryZone,
    Notification,
    Order,
    OrderEvent,
    OrderItem,
    Payment,
    PriceHistory,
    Product,
    ProductImage,
    StoreSettings,
    UserProfile,
)

admin.site.register(Category)
admin.site.register(Product)
admin.site.register(Customer)
admin.site.register(UserProfile)
admin.site.register(ProductImage)
admin.site.register(PriceHistory)
admin.site.register(DeliveryZone)
admin.site.register(StoreSettings)
admin.site.register(Order)
admin.site.register(OrderItem)
admin.site.register(OrderEvent)
admin.site.register(Payment)
admin.site.register(Notification)
admin.site.register(AuditLog)
