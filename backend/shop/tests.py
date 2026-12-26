from datetime import date, timedelta
from io import BytesIO
from tempfile import TemporaryDirectory

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from django.urls import reverse
from rest_framework.authtoken.models import Token
from rest_framework.test import APITestCase
from PIL import Image

from .models import Category, Customer, DeliveryZone, Order, OrderEvent, PriceHistory, Product, ProductImage, StoreSettings, UserProfile

User = get_user_model()


@override_settings(PASSWORD_HASHERS=['django.contrib.auth.hashers.MD5PasswordHasher'])
class StoreApiTests(APITestCase):
    def setUp(self):
        self.category, _ = Category.objects.get_or_create(name='Bakeware', defaults={'slug': 'bakeware'})
        self.product = Product.objects.create(name='Special test whisk', category='Bakeware', category_ref=self.category,
                                              price=1200, stock=10, image='photo-demo')
        self.zone = DeliveryZone.objects.create(name='Westlands', fee=250)
        self.customer = User.objects.create_user(username='baker@example.com', email='baker@example.com', password='A-good-password-23')
        Customer.objects.create(user=self.customer, name='A Baker', email=self.customer.email, phone='0712345678')
        self.customer_token = Token.objects.create(user=self.customer)
        self.staff = User.objects.create_user(username='staff@example.com', email='staff@example.com', password='A-good-password-23')
        UserProfile.objects.create(user=self.staff, role='staff')
        self.staff_token = Token.objects.create(user=self.staff)
        StoreSettings.current()

    def test_public_catalogue_filters_and_sort(self):
        response = self.client.get('/api/products/?q=special%20test%20whisk&sort=price-asc')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data[0]['name'], 'Special test whisk')
        self.assertEqual(response.data[0]['effectivePrice'], 1200)

    def test_public_catalogue_returns_uploaded_product_image_url(self):
        image_buffer = BytesIO()
        Image.new('RGB', (2, 2), 'red').save(image_buffer, format='PNG')
        uploaded_image = SimpleUploadedFile('whisk.png', image_buffer.getvalue(), content_type='image/png')
        with TemporaryDirectory() as media_root, override_settings(MEDIA_ROOT=media_root):
            ProductImage.objects.create(product=self.product, image=uploaded_image)
            response = self.client.get('/api/products/')

        self.assertEqual(response.status_code, 200)
        result = next(product for product in response.data if product['id'] == self.product.id)
        self.assertTrue(result['image'].startswith('/uploads/products/'))
        self.assertEqual(result['photos'], [result['image']])

    def test_product_detail_by_id_returns_all_uploaded_photos(self):
        image_buffer = BytesIO()
        Image.new('RGB', (2, 2), 'red').save(image_buffer, format='PNG')
        image_bytes = image_buffer.getvalue()
        with TemporaryDirectory() as media_root, override_settings(MEDIA_ROOT=media_root):
            for sort_order in (0, 1):
                photo = SimpleUploadedFile(f'whisk-{sort_order}.png', image_bytes, content_type='image/png')
                ProductImage.objects.create(product=self.product, image=photo, sort_order=sort_order)
            response = self.client.get(f'/api/products/{self.product.id}/')

        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.data['photos']), 2)
        self.assertTrue(all(path.startswith('/uploads/products/') for path in response.data['photos']))

    def test_register_and_login_issue_drf_token(self):
        response = self.client.post('/api/accounts/register/', {
            'name': 'New Baker', 'email': 'new@example.com', 'phone': '0700000000', 'password': 'A-good-password-24',
        }, format='json')
        self.assertEqual(response.status_code, 201)
        self.assertTrue(Token.objects.filter(key=response.data['token']).exists())
        login = self.client.post('/api/accounts/login/', {'email': 'new@example.com', 'password': 'A-good-password-24'}, format='json')
        self.assertEqual(login.status_code, 200)
        self.assertEqual(login.data['role'], 'client')

    def test_checkout_uses_server_price_and_tracks_events(self):
        self.client.credentials(HTTP_AUTHORIZATION=f'Token {self.customer_token.key}')
        response = self.client.post('/api/orders/', {
            'name': 'A Baker', 'phone': '0712345678', 'address': '14 Example Road', 'area': self.zone.name,
            'landmark': 'Near the market', 'deliveryDate': (date.today() + timedelta(days=1)).isoformat(),
            'items': [{'productId': self.product.id, 'quantity': 2, 'unitPrice': 1}],
        }, format='json')
        self.assertEqual(response.status_code, 201, response.data)
        order = Order.objects.get(pk=response.data['id'])
        self.assertEqual(order.total, 2650)
        self.assertEqual(order.order_items.get().unit_price, 1200)
        self.assertEqual(order.events.get().status, 'Received')

    def test_stock_moves_on_confirmation_and_returns_on_cancellation(self):
        self.client.credentials(HTTP_AUTHORIZATION=f'Token {self.customer_token.key}')
        placed = self.client.post('/api/orders/', {
            'name': 'A Baker', 'phone': '0712345678', 'address': '14 Example Road', 'area': self.zone.name,
            'deliveryDate': (date.today() + timedelta(days=1)).isoformat(),
            'items': [{'productId': self.product.id, 'quantity': 3}],
        }, format='json')
        order_id = placed.data['id']
        self.product.refresh_from_db()
        self.assertEqual(self.product.stock, 10)

        self.client.credentials(HTTP_AUTHORIZATION=f'Token {self.staff_token.key}')
        confirmed = self.client.patch(f'/api/staff/orders/{order_id}/status/', {'status': 'Confirmed'}, format='json')
        self.assertEqual(confirmed.status_code, 200, confirmed.data)
        self.product.refresh_from_db()
        self.assertEqual(self.product.stock, 7)

        self.client.credentials(HTTP_AUTHORIZATION=f'Token {self.customer_token.key}')
        cancelled = self.client.post(f'/api/orders/{order_id}/cancel/', {}, format='json')
        self.assertEqual(cancelled.status_code, 200, cancelled.data)
        self.product.refresh_from_db()
        self.assertEqual(self.product.stock, 10)
        self.assertTrue(OrderEvent.objects.filter(order_id=order_id, status='Cancelled').exists())

    def test_customer_cannot_read_staff_orders(self):
        self.client.credentials(HTTP_AUTHORIZATION=f'Token {self.customer_token.key}')
        response = self.client.get('/api/staff/orders/')
        self.assertEqual(response.status_code, 403)

    def test_manager_has_staff_access_but_not_owner_access(self):
        manager = User.objects.create_user(username='manager@example.com', email='manager@example.com', password='A-good-password-23')
        UserProfile.objects.create(user=manager, role='manager')
        token = Token.objects.create(user=manager)
        self.client.credentials(HTTP_AUTHORIZATION=f'Token {token.key}')

        self.assertEqual(self.client.get('/api/staff/zones/').status_code, 200)
        self.assertEqual(self.client.post('/api/staff/zones/', {'name': 'New zone', 'fee': 500}, format='json').status_code, 403)

    def test_staff_cannot_update_product_price(self):
        self.client.credentials(HTTP_AUTHORIZATION=f'Token {self.staff_token.key}')
        response = self.client.patch(f'/api/staff/products/{self.product.id}/', {'price': 1500}, format='json')
        self.assertEqual(response.status_code, 403, response.data)
        self.product.refresh_from_db()
        self.assertEqual(self.product.price, 1200)
        self.assertFalse(PriceHistory.objects.filter(product=self.product).exists())
