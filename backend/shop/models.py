from django.conf import settings
from django.db import models
from django.utils import timezone
from django.utils.text import slugify


class Category(models.Model):
    name = models.CharField(max_length=100, unique=True)
    slug = models.SlugField(max_length=120, unique=True)
    description = models.TextField(blank=True)
    is_active = models.BooleanField(default=True)
    sort_order = models.PositiveIntegerField(default=0)

    def __str__(self):
        return self.name

class Product(models.Model):
    category_ref = models.ForeignKey(Category, related_name='products', null=True, blank=True, on_delete=models.SET_NULL)
    name = models.CharField(max_length=200)
    slug = models.SlugField(max_length=220, unique=True, blank=True)
    serial = models.CharField(max_length=80, unique=True, null=True, blank=True)
    category = models.CharField(max_length=80)
    price = models.PositiveIntegerField()
    stock = models.PositiveIntegerField(default=0)
    image = models.CharField(max_length=1000, blank=True, default='')
    video_url = models.URLField(max_length=1000, blank=True)
    badge = models.CharField(max_length=100, blank=True)
    description = models.TextField(blank=True)
    sale_price = models.PositiveIntegerField(null=True, blank=True)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(default=timezone.now, editable=False)
    updated_at = models.DateTimeField(auto_now=True)

    def save(self, *args, **kwargs):
        if not self.slug:
            base = slugify(self.name) or 'product'
            self.slug = base
            index = 2
            while Product.objects.filter(slug=self.slug).exclude(pk=self.pk).exists():
                self.slug = f'{base}-{index}'
                index += 1
        super().save(*args, **kwargs)

class Customer(models.Model):
    name = models.CharField(max_length=200)
    email = models.EmailField(unique=True)
    phone = models.CharField(max_length=40)
    password_hash = models.CharField(max_length=256, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    user = models.OneToOneField(settings.AUTH_USER_MODEL, null=True, blank=True, related_name='customer_profile', on_delete=models.SET_NULL)


class UserProfile(models.Model):
    ROLE_CHOICES = [('owner', 'Owner'), ('manager', 'Manager'), ('staff', 'Staff'), ('rider', 'Rider')]
    user = models.OneToOneField(settings.AUTH_USER_MODEL, related_name='store_profile', on_delete=models.CASCADE)
    role = models.CharField(max_length=20, choices=ROLE_CHOICES, default='staff')
    phone = models.CharField(max_length=40, blank=True)
    must_change_password = models.BooleanField(default=False)
    active = models.BooleanField(default=True)


class ProductImage(models.Model):
    product = models.ForeignKey(Product, related_name='photos', on_delete=models.CASCADE)
    image = models.ImageField(upload_to='products/%Y/%m/')
    alt_text = models.CharField(max_length=200, blank=True)
    sort_order = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)


class PriceHistory(models.Model):
    product = models.ForeignKey(Product, related_name='price_history', on_delete=models.CASCADE)
    old_price = models.PositiveIntegerField()
    new_price = models.PositiveIntegerField()
    old_sale_price = models.PositiveIntegerField(null=True, blank=True)
    new_sale_price = models.PositiveIntegerField(null=True, blank=True)
    changed_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL)
    reason = models.CharField(max_length=240, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)


class DeliveryZone(models.Model):
    name = models.CharField(max_length=100, unique=True)
    fee = models.PositiveIntegerField(default=0)
    is_active = models.BooleanField(default=True)
    sort_order = models.PositiveIntegerField(default=0)

    def __str__(self):
        return self.name


class StoreSettings(models.Model):
    store_name = models.CharField(max_length=200, default='Eynb Store')
    phone = models.CharField(max_length=40, blank=True)
    till_number = models.CharField(max_length=40, blank=True)
    opening_hours = models.CharField(max_length=240, blank=True)
    minimum_order = models.PositiveIntegerField(default=0)
    free_delivery_limit = models.PositiveIntegerField(null=True, blank=True)

    @classmethod
    def current(cls):
        instance, _ = cls.objects.get_or_create(pk=1)
        return instance

class Order(models.Model):
    customer = models.ForeignKey(settings.AUTH_USER_MODEL, related_name='store_orders', null=True, blank=True, on_delete=models.SET_NULL)
    id = models.CharField(max_length=32, primary_key=True)
    name = models.CharField(max_length=200)
    email = models.EmailField()
    phone = models.CharField(max_length=40)
    location = models.CharField(max_length=500)
    area = models.CharField(max_length=120, blank=True)
    landmark = models.CharField(max_length=240, blank=True)
    delivery_date = models.DateField()
    preferred_time = models.CharField(max_length=80, blank=True)
    notes = models.TextField(blank=True)
    items = models.TextField()
    total = models.PositiveIntegerField()
    status = models.CharField(max_length=30, default='Received')
    delivery_fee = models.PositiveIntegerField(default=0)
    rider = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, related_name='assigned_deliveries', on_delete=models.SET_NULL)
    cancel_reason = models.CharField(max_length=240, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

class OrderItem(models.Model):
    order = models.ForeignKey(Order, related_name='order_items', on_delete=models.CASCADE)
    product = models.ForeignKey(Product, on_delete=models.PROTECT)
    quantity = models.PositiveIntegerField()
    unit_price = models.PositiveIntegerField()
    product_name = models.CharField(max_length=200, blank=True)


class OrderEvent(models.Model):
    order = models.ForeignKey(Order, related_name='events', on_delete=models.CASCADE)
    status = models.CharField(max_length=30)
    note = models.TextField(blank=True)
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL)
    created_at = models.DateTimeField(auto_now_add=True)


class Payment(models.Model):
    METHOD_CHOICES = [('cod', 'Pay on delivery'), ('till', 'Till'), ('mpesa', 'M-Pesa')]
    STATUS_CHOICES = [('pending', 'Pending'), ('paid', 'Paid'), ('failed', 'Failed'), ('refunded', 'Refunded')]
    order = models.ForeignKey(Order, related_name='payments', on_delete=models.CASCADE)
    method = models.CharField(max_length=20, choices=METHOD_CHOICES, default='cod')
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='pending')
    amount = models.PositiveIntegerField()
    transaction_id = models.CharField(max_length=120, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)


class Notification(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, related_name='store_notifications', on_delete=models.CASCADE)
    title = models.CharField(max_length=200)
    message = models.TextField()
    order = models.ForeignKey(Order, null=True, blank=True, on_delete=models.CASCADE)
    is_read = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)


class AuditLog(models.Model):
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL)
    action = models.CharField(max_length=100)
    target_type = models.CharField(max_length=80)
    target_id = models.CharField(max_length=80)
    details = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
