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

class ProductImageInline(admin.TabularInline):
    model = ProductImage
    extra = 1


@admin.register(Product)
class ProductAdmin(admin.ModelAdmin):
    inlines = [ProductImageInline]


admin.site.register(Category)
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
