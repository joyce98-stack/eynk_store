from django.contrib import admin
from django.urls import path
from django.conf import settings
from django.conf.urls.static import static
from shop import views
from shop import api

urlpatterns = [
    path('admin/', admin.site.urls),
    path('', views.api_root),
    path('api/accounts/register/', api.register),
    path('api/accounts/login/', api.login),
    path('api/accounts/me/', api.account_me),
    path('api/accounts/logout/', api.logout),
    path('api/accounts/change-password/', api.account_me),
    path('api/accounts/forgot/', api.password_forgot),
    path('api/accounts/reset/', api.password_reset),
    path('api/categories/', api.categories),
    path('api/products/', api.product_list),
    path('api/products/lookup/', api.product_lookup),
    path('api/products/quick/', api.quick_add),
    path('api/products/<slug:slug>/', api.product_detail),
    path('api/staff/products/', api.staff_products),
    path('api/staff/products/<int:product_id>/', api.staff_product_detail),
    path('api/staff/categories/', api.staff_categories),
    path('api/staff/customers/', api.staff_customers),
    path('api/pricing/history/', api.pricing_history),
    path('api/pricing/bulk/', api.bulk_pricing),
    path('api/orders/', api.customer_orders),
    path('api/orders/<str:order_id>/', api.customer_order_detail),
    path('api/orders/<str:order_id>/cancel/', api.cancel_order),
    path('api/staff/orders/', api.staff_orders),
    path('api/staff/orders/<str:order_id>/status/', api.staff_order_status),
    path('api/staff/orders/<str:order_id>/assign/', api.assign_rider),
    path('api/rider/deliveries/', api.rider_deliveries),
    path('api/staff/users/', api.create_staff_user),
    path('api/staff/users/<int:user_id>/reset-password/', api.reset_staff_password),
    path('api/staff/zones/', api.delivery_zones),
    path('api/zones/', api.public_zones),
    path('api/delivery-zones/', api.public_zones),
    path('api/cart/validate/', api.cart_validate),
    path('api/checkout/quote/', api.checkout_quote),
    path('api/settings/public/', api.public_settings),
    path('api/staff/settings/', api.store_settings),
    path('api/notifications/', api.notifications),
    path('api/reports/', api.reports),
    path('api/health', views.health),
    path('api/products', views.products),
    path('api/products/<int:product_id>', views.product_detail),
    path('uploads/<str:filename>', views.uploaded_file),
]

if settings.DEBUG:
    urlpatterns += static(settings.MEDIA_URL, document_root=settings.MEDIA_ROOT)
