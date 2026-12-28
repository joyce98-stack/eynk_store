import json
import re
from datetime import date
import secrets
from uuid import uuid4

from django.contrib.auth import authenticate, get_user_model
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.core.files.base import ContentFile
from django.core.validators import validate_email
from django.db import transaction
from django.db.models import Count, Sum
from django.http import Http404
from django.utils import timezone
from django.core import signing
from django.core.mail import send_mail
from PIL import Image, ImageOps, UnidentifiedImageError
from rest_framework import status
from rest_framework.authtoken.models import Token
from rest_framework.decorators import api_view, authentication_classes, permission_classes, parser_classes
from rest_framework.authentication import TokenAuthentication
from rest_framework.parsers import MultiPartParser, FormParser, JSONParser
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response

from .models import (AuditLog, Category, Customer, DeliveryZone, Notification, Order, OrderEvent,
                     OrderItem, Payment, PriceHistory, Product, ProductImage, StoreSettings, UserProfile)

User = get_user_model()
STATUSES = ['Received', 'Confirmed', 'Packed', 'Out for delivery', 'Delivered']


def fail(message, code=status.HTTP_400_BAD_REQUEST):
    return Response({'error': message}, status=code)


def role(user):
    if user.is_superuser:
        return 'owner'
    try:
        if hasattr(user, 'store_profile') and user.store_profile.active:
            return user.store_profile.role
    except UserProfile.DoesNotExist:
        pass
    return 'client'


def allowed(user, *roles):
    current_role = role(user)
    return current_role in roles or (current_role == 'manager' and 'staff' in roles)


def product_data(product):
    primary = product.photos.order_by('sort_order', 'id').first()
    image = primary.image.url if primary else product.image
    return {'id': product.id, 'slug': product.slug, 'name': product.name, 'serial': product.serial or '',
            'category': product.category, 'categoryId': product.category_ref_id, 'price': product.price,
            'salePrice': product.sale_price, 'effectivePrice': product.sale_price or product.price,
            'stock': product.stock, 'image': image, 'description': product.description,
            'active': product.is_active, 'photos': [p.image.url for p in product.photos.order_by('sort_order', 'id')]}


def order_data(order, include_events=False):
    result = {'id': order.id, 'name': order.name, 'email': order.email, 'phone': order.phone,
              'address': order.location, 'area': order.area, 'landmark': order.landmark,
              'deliveryDate': order.delivery_date.isoformat(), 'preferredTime': order.preferred_time,
              'notes': order.notes, 'items': order.items, 'total': order.total,
              'deliveryFee': order.delivery_fee, 'status': order.status,
              'createdAt': order.created_at.isoformat(), 'riderId': order.rider_id,
              'lines': [{'productId': item.product_id, 'name': item.product_name or item.product.name,
                         'quantity': item.quantity, 'unitPrice': item.unit_price,
                         'lineTotal': item.quantity * item.unit_price} for item in order.order_items.all()]}
    if include_events:
        result['timeline'] = [{'status': event.status, 'note': event.note,
                              'at': event.created_at.isoformat()} for event in order.events.order_by('created_at')]
    return result


def audit(request, action, kind, target, details=None):
    AuditLog.objects.create(actor=request.user if request.user.is_authenticated else None,
                            action=action, target_type=kind, target_id=str(target), details=details or {})


def save_uploaded_image(upload):
    if upload.size > 12 * 1024 * 1024:
        raise ValueError('Product photos must be 12 MB or smaller.')
    try:
        upload.seek(0)
        image = Image.open(upload)
        image_format = image.format
        if image_format not in ('JPEG', 'PNG', 'WEBP'):
            raise ValueError('Use a JPG, PNG, or WebP photo.')
        image.verify()
        upload.seek(0)
        image = ImageOps.exif_transpose(Image.open(upload))
        image.thumbnail((1600, 1600))
        if image_format == 'JPEG':
            image = image.convert('RGB')
        from io import BytesIO
        buffer = BytesIO()
        image.save(buffer, format=image_format, quality=84, optimize=True)
        extension = {'JPEG': 'jpg', 'PNG': 'png', 'WEBP': 'webp'}[image_format]
        return ContentFile(buffer.getvalue(), name=f'{uuid4().hex}.{extension}')
    except (UnidentifiedImageError, OSError) as exc:
        raise ValueError('The uploaded file is not a valid product image.') from exc


def image_hash(image):
    image = ImageOps.fit(image.convert('L'), (9, 8))
    pixels = list(image.getdata())
    return [pixels[row * 9 + col] > pixels[row * 9 + col + 1] for row in range(8) for col in range(8)]


@api_view(['POST'])
@authentication_classes([TokenAuthentication])
@permission_classes([IsAuthenticated])
@parser_classes([MultiPartParser, FormParser, JSONParser])
def product_lookup(request):
    if not allowed(request.user, 'owner', 'staff'):
        return fail('Store staff access required.', 403)
    serial = str(request.data.get('serial') or '').strip()
    if serial:
        product = Product.objects.filter(serial__iexact=serial, is_active=True).prefetch_related('photos').first()
        return Response(product_data(product)) if product else fail('No product has that serial number.', 404)
    upload = request.FILES.get('photo')
    if not upload:
        return fail('Enter a serial number or upload a product photo.')
    try:
        upload.seek(0)
        target = image_hash(Image.open(upload))
        best = None
        for product in Product.objects.filter(is_active=True).prefetch_related('photos'):
            for photo in product.photos.all():
                photo.image.open('rb')
                distance = sum(a != b for a, b in zip(target, image_hash(Image.open(photo.image))))
                photo.image.close()
                if best is None or distance < best[0]:
                    best = (distance, product)
        if best and best[0] <= 18:
            return Response(product_data(best[1]))
        return fail('No close product photo match found. Try a clearer image or search by serial.', 404)
    except (UnidentifiedImageError, OSError, ValueError):
        return fail('Choose a valid JPG, PNG, or WebP product photo.')


@api_view(['POST'])
@permission_classes([AllowAny])
def register(request):
    email = str(request.data.get('email', '')).strip().lower()
    name = str(request.data.get('name', '')).strip()
    phone = str(request.data.get('phone', '')).strip()
    password = str(request.data.get('password', ''))
    if not email or not name or len(password) < 8:
        return fail('Name, email, and a password of at least 8 characters are required.')
    try:
        validate_email(email)
        validate_password(password)
    except ValidationError as exc:
        return fail(' '.join(exc.messages))
    if User.objects.filter(email__iexact=email).exists():
        return fail('An account with that email already exists.', status.HTTP_409_CONFLICT)
    user = User.objects.create_user(username=email, email=email, password=password, first_name=name)
    Customer.objects.update_or_create(email=email, defaults={'name': name, 'phone': phone, 'user': user})
    token, _ = Token.objects.get_or_create(user=user)
    return Response({'token': token.key, 'role': 'client', 'name': name, 'email': email, 'phone': phone}, status=201)


@api_view(['POST'])
@permission_classes([AllowAny])
def login(request):
    email = str(request.data.get('email', '')).strip().lower()
    password = str(request.data.get('password', ''))
    user = authenticate(request, username=email, password=password)
    if not user:
        # Upgrade accounts created by the previous simple storefront login.
        customer = Customer.objects.filter(email__iexact=email).first()
        from django.contrib.auth.hashers import check_password
        if customer and customer.password_hash and check_password(password, customer.password_hash):
            user = User.objects.create_user(username=email, email=email, password=password, first_name=customer.name)
            customer.user = user
            customer.save(update_fields=['user'])
    if not user or not user.is_active:
        return fail('Email or password is incorrect.', status.HTTP_401_UNAUTHORIZED)
    token, _ = Token.objects.get_or_create(user=user)
    profile = getattr(user, 'store_profile', None)
    customer = getattr(user, 'customer_profile', None)
    return Response({'token': token.key, 'role': role(user), 'mustChangePassword': bool(profile and profile.must_change_password),
                     'name': customer.name if customer else (user.first_name or user.email), 'email': user.email,
                     'phone': customer.phone if customer else (profile.phone if profile else '')})


@api_view(['GET', 'PATCH'])
@authentication_classes([TokenAuthentication])
@permission_classes([AllowAny])
def account_me(request):
    if not request.user.is_authenticated:
        if request.method == 'PATCH':
            return fail('Sign in to update your account.', 401)
        return Response({'user': None})
    customer = getattr(request.user, 'customer_profile', None)
    profile = getattr(request.user, 'store_profile', None)
    if request.method == 'PATCH':
        password = str(request.data.get('password', ''))
        if password:
            try:
                validate_password(password, request.user)
            except ValidationError as exc:
                return fail(' '.join(exc.messages))
            request.user.set_password(password)
            request.user.save(update_fields=['password'])
            if profile:
                profile.must_change_password = False
                profile.save(update_fields=['must_change_password'])
            Token.objects.filter(user=request.user).delete()
            token = Token.objects.create(user=request.user)
            return Response({'token': token.key, 'message': 'Password updated.'})
        if customer:
            customer.name = str(request.data.get('name', customer.name)).strip()
            customer.phone = str(request.data.get('phone', customer.phone)).strip()
            customer.save(update_fields=['name', 'phone', 'updated_at'])
        return Response({'message': 'Account updated.'})
    user_data = {'id': request.user.id, 'name': customer.name if customer else request.user.first_name,
                 'email': request.user.email, 'phone': customer.phone if customer else (profile.phone if profile else ''),
                 'role': role(request.user), 'mustChangePassword': bool(profile and profile.must_change_password)}
    return Response({'user': user_data})


@api_view(['POST'])
@authentication_classes([TokenAuthentication])
@permission_classes([IsAuthenticated])
def logout(request):
    Token.objects.filter(user=request.user).delete()
    return Response({'message': 'Signed out.'})


@api_view(['POST'])
@permission_classes([AllowAny])
def password_forgot(request):
    email = str(request.data.get('email', '')).strip().lower()
    user = User.objects.filter(email__iexact=email, is_active=True).first()
    if user:
        token = signing.dumps(user.pk, salt='eynb-password-reset')
        reset_url = f"{__import__('os').environ.get('FRONTEND_URL', 'http://localhost:5173').rstrip('/')}/frontend/password-reset.html?token={token}"
        send_mail('Reset your Eynb Store password', f'Use this link within one hour: {reset_url}', None, [user.email], fail_silently=True)
        if __import__('os').environ.get('DJANGO_DEBUG', '1') == '1':
            return Response({'message': 'If that account exists, a reset link was sent.', 'developmentResetUrl': reset_url})
    return Response({'message': 'If that account exists, a reset link was sent.'})


@api_view(['POST'])
@permission_classes([AllowAny])
def password_reset(request):
    token = str(request.data.get('token', ''))
    password = str(request.data.get('password', ''))
    try:
        user_id = signing.loads(token, salt='eynb-password-reset', max_age=3600)
        user = User.objects.get(pk=user_id, is_active=True)
        validate_password(password, user)
    except (signing.BadSignature, signing.SignatureExpired, User.DoesNotExist, ValidationError) as exc:
        return fail('This reset link is invalid or expired, or the password does not meet requirements.')
    user.set_password(password)
    user.save(update_fields=['password'])
    Token.objects.filter(user=user).delete()
    Token.objects.create(user=user)
    return Response({'message': 'Password reset. Sign in with your new password.'})


@api_view(['GET'])
@permission_classes([AllowAny])
def categories(request):
    return Response([{'id': item.id, 'name': item.name, 'slug': item.slug, 'description': item.description}
                     for item in Category.objects.filter(is_active=True).order_by('sort_order', 'name')])


@api_view(['GET'])
@permission_classes([AllowAny])
def product_list(request):
    qs = Product.objects.filter(is_active=True).prefetch_related('photos')
    query = request.query_params.get('q', '').strip()
    if query:
        qs = qs.filter(name__icontains=query) | qs.filter(description__icontains=query)
    category = request.query_params.get('category')
    if category:
        qs = qs.filter(category_ref__slug=category) if not category.isdigit() else qs.filter(category_ref_id=category)
    try:
        if request.query_params.get('min'):
            qs = qs.filter(price__gte=int(request.query_params['min']))
        if request.query_params.get('max'):
            qs = qs.filter(price__lte=int(request.query_params['max']))
    except ValueError:
        return fail('Price filters must be whole numbers.')
    sort = request.query_params.get('sort', 'newest')
    order = {'price-asc': 'price', 'price-desc': '-price', 'name': 'name', 'newest': '-created_at'}.get(sort)
    if not order:
        return fail('Unknown product sort order.')
    return Response([product_data(product) for product in qs.order_by(order)])


@api_view(['GET'])
@permission_classes([AllowAny])
def product_detail(request, slug):
    products = Product.objects.filter(is_active=True).prefetch_related('photos')
    product = products.filter(pk=slug).first() if slug.isdigit() else products.filter(slug=slug).first()
    return Response(product_data(product)) if product else fail('Product not found.', 404)


@api_view(['GET', 'POST'])
@authentication_classes([TokenAuthentication])
@permission_classes([IsAuthenticated])
@parser_classes([MultiPartParser, FormParser, JSONParser])
def staff_products(request):
    if not allowed(request.user, 'owner', 'staff'):
        return fail('Store staff access required.', 403)
    if request.method == 'GET':
        return Response([product_data(p) for p in Product.objects.all().prefetch_related('photos').order_by('-updated_at')])
    data = request.data
    try:
        name = str(data.get('name', '')).strip()
        price, stock = int(data.get('price', 0)), int(data.get('stock', 0) or 0)
        if not name or price < 1 or stock < 0:
            return fail('Enter a product name, positive price, and valid stock.')
        sale_value = int(data['salePrice']) if data.get('salePrice') else None
        if sale_value is not None and not 0 < sale_value < price:
            return fail('Sale price must be lower than the regular price.')
        category_name = str(data.get('category', 'Equipment'))
        category_ref = Category.objects.filter(name__iexact=category_name).first()
        product = Product.objects.create(name=name, category=category_name, category_ref=category_ref,
            price=price, stock=stock, serial=str(data.get('serial') or '').strip() or None,
            description=str(data.get('description') or ''), sale_price=sale_value)
        if data.get('photo'):
            ProductImage.objects.create(product=product, image=save_uploaded_image(data['photo']), alt_text=name)
        PriceHistory.objects.create(product=product, old_price=price, new_price=price,
                                    new_sale_price=product.sale_price, changed_by=request.user, reason='Initial price')
        audit(request, 'product_created', 'product', product.id, {'name': name, 'price': price})
        return Response(product_data(product), status=201)
    except (ValueError, TypeError) as exc:
        return fail(str(exc) or 'Invalid product data.')


@api_view(['PATCH', 'DELETE'])
@authentication_classes([TokenAuthentication])
@permission_classes([IsAuthenticated])
@parser_classes([MultiPartParser, FormParser, JSONParser])
def staff_product_detail(request, product_id):
    if not allowed(request.user, 'owner', 'staff'):
        return fail('Store staff access required.', 403)
    product = Product.objects.filter(pk=product_id).first()
    if not product:
        return fail('Product not found.', 404)
    if request.method == 'DELETE':
        product.is_active = False
        product.save(update_fields=['is_active', 'updated_at'])
        audit(request, 'product_hidden', 'product', product.id)
        return Response({'ok': True})
    data = request.data
    if role(request.user) != 'owner' and ('price' in data or 'salePrice' in data):
        return fail('Only the owner can change product prices.', 403)
    old_price, old_sale = product.price, product.sale_price
    for field in ('name', 'category', 'description', 'serial'):
        if field in data:
            setattr(product, field, data[field])
    try:
        if 'price' in data:
            product.price = int(data['price'])
        if 'salePrice' in data:
            product.sale_price = int(data['salePrice']) if data['salePrice'] else None
        if 'stock' in data:
            product.stock = int(data['stock'])
        if 'active' in data:
            product.is_active = str(data['active']).lower() in ('true', '1', 'yes')
        if product.price < 1 or product.stock < 0:
            return fail('Price must be positive and stock cannot be negative.')
        if product.sale_price is not None and not 0 < product.sale_price < product.price:
            return fail('Sale price must be lower than the regular price.')
        product.save()
        if old_price != product.price or old_sale != product.sale_price:
            PriceHistory.objects.create(product=product, old_price=old_price, new_price=product.price,
                old_sale_price=old_sale, new_sale_price=product.sale_price, changed_by=request.user)
            audit(request, 'price_changed', 'product', product.id,
                  {'old': old_price, 'new': product.price, 'oldSale': old_sale, 'newSale': product.sale_price})
        if data.get('photo'):
            ProductImage.objects.create(product=product, image=save_uploaded_image(data['photo']), alt_text=product.name)
        return Response(product_data(product))
    except (ValueError, TypeError) as exc:
        return fail(str(exc) or 'Invalid product data.')


@api_view(['POST'])
@authentication_classes([TokenAuthentication])
@permission_classes([IsAuthenticated])
def quick_add(request):
    if not allowed(request.user, 'owner', 'staff'):
        return fail('Store staff access required.', 403)
    photo = request.FILES.get('photo')
    if not photo:
        return fail('Take or choose a product photo.')
    try:
        image = save_uploaded_image(photo)
        category_id = request.data.get('category')
        category = Category.objects.filter(pk=category_id, is_active=True).first() if category_id else None
        price, stock = int(request.data.get('price') or 0), int(request.data.get('stock') or 0)
        if price < 1 or stock < 0:
            return fail('Enter a positive price and non-negative stock.')
        product = Product.objects.create(name=str(request.data.get('name') or 'New product').strip(),
            category=category.name if category else 'New', category_ref=category,
            price=price, stock=stock)
        ProductImage.objects.create(product=product, image=image, alt_text=product.name)
        PriceHistory.objects.create(product=product, old_price=product.price, new_price=product.price,
                                    changed_by=request.user, reason='Quick add')
        audit(request, 'quick_product_created', 'product', product.id)
        return Response(product_data(product), status=201)
    except (ValueError, TypeError) as exc:
        return fail(str(exc) or 'Invalid quick-add details.')


@api_view(['GET'])
@authentication_classes([TokenAuthentication])
@permission_classes([IsAuthenticated])
def pricing_history(request):
    if not allowed(request.user, 'owner', 'staff'):
        return fail('Store staff access required.', 403)
    qs = PriceHistory.objects.select_related('product', 'changed_by').order_by('-created_at')
    return Response([{'productId': item.product_id, 'product': item.product.name, 'oldPrice': item.old_price,
                      'newPrice': item.new_price, 'oldSalePrice': item.old_sale_price,
                      'newSalePrice': item.new_sale_price, 'changedBy': item.changed_by.email if item.changed_by else '',
                      'reason': item.reason, 'createdAt': item.created_at.isoformat()} for item in qs[:500]])


@api_view(['POST'])
@authentication_classes([TokenAuthentication])
@permission_classes([IsAuthenticated])
def bulk_pricing(request):
    if not allowed(request.user, 'owner'):
        return fail('Only the owner can make bulk price changes.', 403)
    data = request.data
    category = data.get('category')
    mode, amount = data.get('mode'), data.get('amount')
    if mode not in ('percent', 'fixed'):
        return fail('Choose a percentage or fixed amount change.')
    try:
        amount = float(amount)
        limit = 100 if mode == 'percent' else 100000
        if amount == 0 or abs(amount) > limit:
            return fail(f'Use a non-zero change no greater than {limit}.')
    except (TypeError, ValueError):
        return fail('Enter a valid price adjustment.')
    products = Product.objects.filter(is_active=True)
    if category:
        products = products.filter(category=category)
    changed = 0
    with transaction.atomic():
        for product in products.select_for_update():
            old = product.price
            new = round(old * (1 + amount / 100)) if mode == 'percent' else old + round(amount)
            if new < 1:
                continue
            product.price = new
            product.save(update_fields=['price', 'updated_at'])
            PriceHistory.objects.create(product=product, old_price=old, new_price=new, changed_by=request.user,
                                        reason=f'Bulk {mode} adjustment {amount}')
            changed += 1
    audit(request, 'bulk_price_change', 'category', category or 'all', {'mode': mode, 'amount': amount, 'count': changed})
    return Response({'updated': changed})


@api_view(['GET', 'POST'])
@authentication_classes([TokenAuthentication])
@permission_classes([IsAuthenticated])
def customer_orders(request):
    if request.method == 'GET':
        qs = Order.objects.filter(customer=request.user).prefetch_related('order_items', 'events').order_by('-created_at')
        return Response([order_data(order, True) for order in qs])
    data = request.data
    items = data.get('items')
    profile = getattr(request.user, 'customer_profile', None)
    name = str(data.get('name') or (profile.name if profile else request.user.first_name)).strip()
    phone = str(data.get('phone') or (profile.phone if profile else '')).strip()
    address = str(data.get('address') or data.get('deliveryAddress') or '').strip()
    zone_id = data.get('zoneId')
    area = str(data.get('area') or '').strip()
    if not name or not phone or not address or (not zone_id and not area) or not isinstance(items, list) or not items:
        return fail('Name, phone, address, delivery area, and at least one item are required.')
    try:
        delivery_date = date.fromisoformat(str(data.get('deliveryDate') or data.get('preferredDate') or date.today().isoformat()))
        with transaction.atomic():
            requested, total, summaries = [], 0, []
            for entry in items:
                product = Product.objects.select_for_update().filter(pk=int(entry.get('productId')), is_active=True).first()
                quantity = int(entry.get('quantity', 0))
                if not product or quantity < 1 or quantity > product.stock:
                    return fail('A product is unavailable or the requested quantity exceeds stock.')
                unit_price = product.sale_price or product.price
                requested.append((product, quantity, unit_price))
                total += unit_price * quantity
                summaries.append(f'{product.name} × {quantity}')
            zone = None
            if zone_id:
                zone = DeliveryZone.objects.filter(pk=int(zone_id), is_active=True).first()
            if not zone and area:
                zone = DeliveryZone.objects.filter(name__iexact=area, is_active=True).first()
            if not zone:
                return fail('Choose a valid delivery area.')
            area = zone.name
            config = StoreSettings.current()
            fee = zone.fee
            if config.free_delivery_limit and total >= config.free_delivery_limit:
                fee = 0
            if total < config.minimum_order:
                return fail(f'The minimum order is KES {config.minimum_order}.')
            payment_method = str(data.get('paymentMethod') or 'cod')
            if payment_method not in ('cod', 'till', 'mpesa'):
                return fail('Choose a supported payment method.')
            order = Order.objects.create(id=f'EYB-{uuid4().hex[:8].upper()}', customer=request.user,
                name=name, email=request.user.email, phone=phone, location=address, area=area,
                landmark=str(data.get('landmark') or '').strip(), delivery_date=delivery_date,
                preferred_time=str(data.get('preferredTime') or ''), notes=str(data.get('notes') or '').strip(),
                items=', '.join(summaries), total=total + fee, delivery_fee=fee, status='Received')
            for product, quantity, unit_price in requested:
                OrderItem.objects.create(order=order, product=product, quantity=quantity,
                                         unit_price=unit_price, product_name=product.name)
                product.stock -= quantity
                product.save(update_fields=['stock', 'updated_at'])
            OrderEvent.objects.create(order=order, status='Received', note='Order submitted by customer.')
            Payment.objects.create(order=order, method=payment_method, amount=order.total)
            for staff_user in User.objects.filter(store_profile__role__in=['owner', 'manager', 'staff'], store_profile__active=True):
                Notification.objects.create(user=staff_user, title=f'New order: {order.id}',
                                            message=f'{name} placed an order for KES {order.total}.', order=order)
            return Response({'order': order_data(order, True), 'stk': None}, status=201)
    except (ValueError, TypeError):
        return fail('Enter a valid delivery date and product quantities.')


@api_view(['GET'])
@authentication_classes([TokenAuthentication])
@permission_classes([IsAuthenticated])
def customer_order_detail(request, order_id):
    order = Order.objects.filter(id=order_id, customer=request.user).prefetch_related('order_items', 'events').first()
    return Response(order_data(order, True)) if order else fail('Order not found.', 404)


@api_view(['POST'])
@authentication_classes([TokenAuthentication])
@permission_classes([IsAuthenticated])
def cancel_order(request, order_id):
    order = Order.objects.filter(id=order_id, customer=request.user).first()
    if not order:
        return fail('Order not found.', 404)
    if order.status not in ('Received', 'Confirmed'):
        return fail('An order can only be cancelled before it is packed.', 409)
    with transaction.atomic():
        if order.events.filter(status='Confirmed').exists():
            for item in order.order_items.select_related('product'):
                product = Product.objects.select_for_update().get(pk=item.product_id)
                product.stock += item.quantity
                product.save(update_fields=['stock', 'updated_at'])
        order.status = 'Cancelled'
        order.cancel_reason = str(request.data.get('reason') or '')[:240]
        order.save(update_fields=['status', 'cancel_reason'])
        OrderEvent.objects.create(order=order, status='Cancelled', note=order.cancel_reason)
        audit(request, 'order_cancelled', 'order', order.id, {'reason': order.cancel_reason})
    return Response(order_data(order, True))


@api_view(['GET', 'PATCH'])
@authentication_classes([TokenAuthentication])
@permission_classes([IsAuthenticated])
def staff_orders(request):
    if not allowed(request.user, 'owner', 'staff'):
        return fail('Store staff access required.', 403)
    if request.method == 'GET':
        qs = Order.objects.all().prefetch_related('order_items', 'events').order_by('-created_at')
        if request.query_params.get('status'):
            qs = qs.filter(status=request.query_params['status'])
        if request.query_params.get('area'):
            qs = qs.filter(area__iexact=request.query_params['area'])
        if request.query_params.get('from'):
            qs = qs.filter(created_at__date__gte=request.query_params['from'])
        if request.query_params.get('to'):
            qs = qs.filter(created_at__date__lte=request.query_params['to'])
        return Response([order_data(order, True) for order in qs])
    if not allowed(request.user, 'owner', 'staff'):
        return fail('Store staff access required.', 403)
    return fail('Use the order status endpoint.')


@api_view(['PATCH'])
@authentication_classes([TokenAuthentication])
@permission_classes([IsAuthenticated])
def staff_order_status(request, order_id):
    if not allowed(request.user, 'owner', 'staff'):
        return fail('Store staff access required.', 403)
    order = Order.objects.filter(id=order_id).first()
    new_status = str(request.data.get('status', ''))
    workflow = ['Received', 'Confirmed', 'Packed', 'Out for delivery', 'Delivered']
    if not order or new_status not in workflow + ['Cancelled']:
        return fail('Order or status is invalid.', 404 if not order else 400)
    if order.status in ('Delivered', 'Cancelled'):
        return fail('This order is already closed.', 409)
    if new_status != 'Cancelled':
        current_index = workflow.index(order.status) if order.status in workflow else -1
        if current_index < 0 or current_index >= len(workflow) - 1 or workflow[current_index + 1] != new_status:
            return fail('Move the order to the next status in its timeline.', 409)
    if new_status == 'Cancelled' and order.status not in ('Received', 'Confirmed'):
        return fail('Orders cannot be cancelled after packing.', 409)
    with transaction.atomic():
        confirmed_before = order.events.filter(status='Confirmed').exists()
        if new_status == 'Confirmed' and not confirmed_before:
            for item in order.order_items.select_related('product'):
                product = Product.objects.select_for_update().get(pk=item.product_id)
                if product.stock < item.quantity:
                    return fail(f'Not enough stock remains for {item.product_name or product.name}.', 409)
            for item in order.order_items.select_related('product'):
                product = Product.objects.select_for_update().get(pk=item.product_id)
                product.stock -= item.quantity
                product.save(update_fields=['stock', 'updated_at'])
        if new_status == 'Cancelled':
            if confirmed_before:
                for item in order.order_items.select_related('product'):
                    product = Product.objects.select_for_update().get(pk=item.product_id)
                    product.stock += item.quantity
                    product.save(update_fields=['stock', 'updated_at'])
        order.status = new_status
        order.save(update_fields=['status'])
        OrderEvent.objects.create(order=order, status=new_status, note=str(request.data.get('note') or ''), actor=request.user)
        audit(request, 'order_status_changed', 'order', order.id, {'status': new_status})
        if order.customer_id:
            Notification.objects.create(user=order.customer, title=f'Order {order.id}: {new_status}',
                                        message=f'Your order status is now {new_status}.', order=order)
    return Response(order_data(order, True))


@api_view(['POST'])
@authentication_classes([TokenAuthentication])
@permission_classes([IsAuthenticated])
def assign_rider(request, order_id):
    if not allowed(request.user, 'owner', 'staff'):
        return fail('Store staff access required.', 403)
    order = Order.objects.filter(pk=order_id).first()
    rider = User.objects.filter(pk=request.data.get('riderId')).first()
    if not order or not rider or role(rider) != 'rider':
        return fail('Choose a valid order and rider.')
    order.rider = rider
    order.save(update_fields=['rider'])
    audit(request, 'rider_assigned', 'order', order.id, {'riderId': rider.id})
    Notification.objects.create(user=rider, title=f'Delivery assigned: {order.id}', message=order.location, order=order)
    return Response(order_data(order, True))


@api_view(['GET', 'PATCH'])
@authentication_classes([TokenAuthentication])
@permission_classes([IsAuthenticated])
def rider_deliveries(request):
    if role(request.user) != 'rider':
        return fail('Rider access required.', 403)
    if request.method == 'GET':
        qs = Order.objects.filter(rider=request.user).exclude(status__in=['Delivered', 'Cancelled'])
        return Response([order_data(order, True) for order in qs])
    order = Order.objects.filter(pk=request.data.get('orderId'), rider=request.user).first()
    next_status = request.data.get('status')
    if not order or next_status not in ('Out for delivery', 'Delivered'):
        return fail('Delivery or status is invalid.')
    if (next_status == 'Out for delivery' and order.status != 'Packed') or (next_status == 'Delivered' and order.status != 'Out for delivery'):
        return fail('Move the delivery through its next status in order.', 409)
    order.status = next_status
    order.save(update_fields=['status'])
    OrderEvent.objects.create(order=order, status=next_status, actor=request.user)
    audit(request, 'rider_status_changed', 'order', order.id, {'status': next_status})
    if order.customer_id:
        Notification.objects.create(user=order.customer, title=f'Order {order.id}: {next_status}',
                                    message=f'Your delivery is now {next_status}.', order=order)
    return Response(order_data(order, True))


@api_view(['POST'])
@authentication_classes([TokenAuthentication])
@permission_classes([IsAuthenticated])
def create_staff_user(request):
    if request.method == 'GET':
        if not allowed(request.user, 'owner', 'staff'):
            return fail('Store staff access required.', 403)
        return Response([{'id': user.id, 'email': user.email, 'role': role(user), 'active': getattr(user.store_profile, 'active', True)}
                         for user in User.objects.filter(store_profile__isnull=False).select_related('store_profile').order_by('email')])
    if not allowed(request.user, 'owner'):
        return fail('Only the owner can create staff accounts.', 403)
    email = str(request.data.get('email', '')).strip().lower()
    password = str(request.data.get('temporaryPassword', ''))
    role_name = request.data.get('role')
    if role_name not in ('manager', 'staff', 'rider') or not email or len(password) < 8:
        return fail('Enter a valid email, manager, staff or rider role, and temporary password.')
    if User.objects.filter(email__iexact=email).exists():
        return fail('An account with that email already exists.', 409)
    user = User.objects.create_user(username=email, email=email, password=password)
    UserProfile.objects.create(user=user, role=role_name, phone=str(request.data.get('phone') or ''), must_change_password=True)
    Token.objects.get_or_create(user=user)
    audit(request, 'staff_created', 'user', user.id, {'role': role_name})
    return Response({'id': user.id, 'email': user.email, 'role': role_name, 'mustChangePassword': True}, status=201)


@api_view(['POST'])
@authentication_classes([TokenAuthentication])
@permission_classes([IsAuthenticated])
def reset_staff_password(request, user_id):
    if not allowed(request.user, 'owner'):
        return fail('Only the owner can reset staff passwords.', 403)
    user = User.objects.filter(pk=user_id, store_profile__isnull=False).first()
    if not user:
        return fail('Staff account not found.', 404)
    temporary = secrets.token_urlsafe(12)
    user.set_password(temporary)
    user.save(update_fields=['password'])
    profile = user.store_profile
    profile.must_change_password = True
    profile.save(update_fields=['must_change_password'])
    Token.objects.filter(user=user).delete()
    Token.objects.create(user=user)
    audit(request, 'staff_password_reset', 'user', user.id)
    return Response({'temporaryPassword': temporary, 'mustChangePassword': True})


@api_view(['GET', 'POST'])
@authentication_classes([TokenAuthentication])
@permission_classes([IsAuthenticated])
def delivery_zones(request):
    if not allowed(request.user, 'owner', 'staff'):
        return fail('Store staff access required.', 403)
    if request.method == 'GET':
        return Response([{'id': zone.id, 'name': zone.name, 'fee': zone.fee, 'active': zone.is_active}
                         for zone in DeliveryZone.objects.order_by('sort_order', 'name')])
    if role(request.user) != 'owner':
        return fail('Only the owner can edit delivery zones.', 403)
    name, fee = str(request.data.get('name', '')).strip(), request.data.get('fee', 0)
    if not name:
        return fail('Zone name is required.')
    zone, _ = DeliveryZone.objects.update_or_create(name=name, defaults={'fee': fee, 'is_active': True})
    audit(request, 'delivery_zone_saved', 'zone', zone.id, {'name': name, 'fee': fee})
    return Response({'id': zone.id, 'name': zone.name, 'fee': zone.fee}, status=201)


@api_view(['GET'])
@permission_classes([AllowAny])
def public_zones(request):
    zones = [{'id': zone.id, 'name': zone.name, 'fee': zone.fee,
              'eta': '', 'freeAbove': StoreSettings.current().free_delivery_limit}
             for zone in DeliveryZone.objects.filter(is_active=True).order_by('sort_order', 'name')]
    return Response({'zones': zones})


@api_view(['GET'])
@permission_classes([AllowAny])
def public_settings(request):
    config = StoreSettings.current()
    return Response({'storeName': config.store_name, 'phone': config.phone, 'tillNumber': config.till_number,
                     'openingHours': config.opening_hours, 'minimumOrder': config.minimum_order,
                     'freeDeliveryLimit': config.free_delivery_limit,
                     'freeDeliveryAbove': config.free_delivery_limit,
                     'depositPercent': 0, 'mpesaReady': False})


@api_view(['GET'])
@permission_classes([AllowAny])
def staff_categories(request):
    if not allowed(request.user, 'owner', 'staff'):
        return fail('Store staff access required.', 403)
    if request.method == 'GET':
        return Response([{'id': item.id, 'name': item.name, 'slug': item.slug, 'description': item.description}
                         for item in Category.objects.order_by('sort_order', 'name')])
    if role(request.user) != 'owner':
        return fail('Only the owner can change categories.', 403)
    name = str(request.data.get('name', '')).strip()
    if not name:
        return fail('Category name is required.')
    from django.utils.text import slugify
    slug = slugify(name)
    if Category.objects.filter(slug=slug).exists():
        return fail('That category already exists.', 409)
    category = Category.objects.create(name=name, slug=slug, description=str(request.data.get('description') or ''))
    audit(request, 'category_created', 'category', category.id, {'name': name})
    return Response({'id': category.id, 'name': category.name, 'slug': category.slug}, status=201)


@api_view(['GET'])
@authentication_classes([TokenAuthentication])
@permission_classes([IsAuthenticated])
def staff_customers(request):
    if not allowed(request.user, 'owner', 'staff'):
        return fail('Store staff access required.', 403)
    qs = Customer.objects.order_by('name')
    return Response([{'name': customer.name, 'email': customer.email, 'phone': customer.phone,
                      'orders': customer.user.store_orders.count() if customer.user_id else 0}
                     for customer in qs])


@api_view(['GET', 'PATCH'])
@authentication_classes([TokenAuthentication])
@permission_classes([IsAuthenticated])
def store_settings(request):
    if not allowed(request.user, 'owner', 'staff'):
        return fail('Store staff access required.', 403)
    config = StoreSettings.current()
    if request.method == 'PATCH':
        if role(request.user) != 'owner':
            return fail('Only the owner can change store settings.', 403)
        for field in ('store_name', 'phone', 'till_number', 'opening_hours', 'minimum_order', 'free_delivery_limit'):
            wire = {'store_name': 'storeName', 'till_number': 'tillNumber', 'opening_hours': 'openingHours',
                    'minimum_order': 'minimumOrder', 'free_delivery_limit': 'freeDeliveryLimit'}.get(field, field)
            if wire in request.data:
                setattr(config, field, request.data[wire] or None if field == 'free_delivery_limit' else request.data[wire])
        config.save()
        audit(request, 'store_settings_changed', 'settings', config.pk)
    return Response({'storeName': config.store_name, 'phone': config.phone, 'tillNumber': config.till_number,
                     'openingHours': config.opening_hours, 'minimumOrder': config.minimum_order,
                     'freeDeliveryLimit': config.free_delivery_limit})


@api_view(['GET'])
@authentication_classes([TokenAuthentication])
@permission_classes([IsAuthenticated])
def notifications(request):
    qs = Notification.objects.filter(user=request.user).order_by('-created_at')
    return Response([{'id': item.id, 'title': item.title, 'message': item.message, 'orderId': item.order_id,
                      'read': item.is_read, 'createdAt': item.created_at.isoformat()} for item in qs[:200]])


@api_view(['GET'])
@authentication_classes([TokenAuthentication])
@permission_classes([IsAuthenticated])
def reports(request):
    if not allowed(request.user, 'owner', 'staff'):
        return fail('Store access required.', 403)
    from django.db.models.functions import TruncDay, TruncMonth, TruncWeek
    delivered = Order.objects.filter(status='Delivered')
    def sales_by(period):
        return list(delivered.annotate(period=period('created_at')).values('period').annotate(total=Sum('total'), orders=Count('id')).order_by('period'))
    return Response({'sales': delivered.aggregate(total=Sum('total'))['total'] or 0,
                     'dailySales': sales_by(TruncDay), 'weeklySales': sales_by(TruncWeek), 'monthlySales': sales_by(TruncMonth),
                     'ordersByStatus': list(Order.objects.values('status').annotate(count=Count('id')).order_by('status')),
                     'topProducts': list(OrderItem.objects.values('product_name').annotate(units=Sum('quantity')).order_by('-units')[:10]),
                     'lowStock': [product_data(p) for p in Product.objects.filter(is_active=True, stock__lt=8).order_by('stock')[:20]]})


@api_view(['POST'])
@permission_classes([AllowAny])
def cart_validate(request):
    items = request.data.get('items')
    if not isinstance(items, list):
        return fail('Items must be a list.')

    config = StoreSettings.current()
    lines = []
    warnings = []
    for entry in items:
        try:
            product_id = int(entry.get('productId'))
            quantity = int(entry.get('quantity'))
        except (AttributeError, TypeError, ValueError):
            warnings.append('An invalid cart item was removed.')
            continue
        product = Product.objects.filter(pk=product_id, is_active=True).prefetch_related('photos').first()
        if not product:
            warnings.append('A product in your cart is no longer available and was removed.')
            continue
        quantity = max(1, quantity)
        if quantity > product.stock:
            quantity = product.stock
            warnings.append(f'{product.name} was adjusted to the available stock.')
        if quantity < 1:
            warnings.append(f'{product.name} is out of stock and was removed.')
            continue
        regular_price = product.price
        unit_price = product.sale_price or regular_price
        primary = product.photos.order_by('sort_order', 'id').first()
        image = primary.image.url if primary else product.image
        lines.append({
            'productId': product.id,
            'name': product.name,
            'image': image,
            'quantity': quantity,
            'unitPrice': unit_price,
            'regularPrice': regular_price,
            'lineTotal': unit_price * quantity,
            'availableStock': product.stock,
        })

    subtotal = sum(line['lineTotal'] for line in lines)
    return Response({
        'lines': lines,
        'itemsSubtotal': subtotal,
        'minimumOrder': config.minimum_order,
        'minimumOrderMet': subtotal >= config.minimum_order,
        'warnings': warnings,
    })


@api_view(['POST'])
@permission_classes([AllowAny])
def checkout_quote(request):
    items = request.data.get('items')
    zone_id = request.data.get('zoneId')
    if not isinstance(items, list):
        return fail('Items must be a list.')

    lines = []
    warnings = []
    for entry in items:
        try:
            product_id = int(entry.get('productId'))
            quantity = int(entry.get('quantity'))
        except (AttributeError, TypeError, ValueError):
            warnings.append('An invalid cart item was removed.')
            continue
        product = Product.objects.filter(pk=product_id, is_active=True).prefetch_related('photos').first()
        if not product:
            warnings.append('A product in your cart is no longer available and was removed.')
            continue
        quantity = max(0, quantity)
        if quantity > product.stock:
            quantity = product.stock
            warnings.append(f'{product.name} was adjusted to the available stock.')
        if quantity < 1:
            warnings.append(f'{product.name} is out of stock and was removed.')
            continue
        regular_price = product.price
        unit_price = product.sale_price or regular_price
        primary = product.photos.order_by('sort_order', 'id').first()
        image = primary.image.url if primary else product.image
        lines.append({
            'productId': product.id,
            'name': product.name,
            'image': image,
            'quantity': quantity,
            'unitPrice': unit_price,
            'regularPrice': regular_price,
            'lineTotal': unit_price * quantity,
            'availableStock': product.stock,
        })

    config = StoreSettings.current()
    subtotal = sum(line['lineTotal'] for line in lines)
    zone = None
    delivery_fee = 0
    if zone_id:
        try:
            zone = DeliveryZone.objects.filter(pk=int(zone_id), is_active=True).first()
        except (TypeError, ValueError):
            zone = None
    if zone:
        delivery_fee = zone.fee
        if config.free_delivery_limit and subtotal >= config.free_delivery_limit:
            delivery_fee = 0
        zone_data = {
            'id': zone.id,
            'name': zone.name,
            'fee': zone.fee,
            'eta': '',
            'freeAbove': config.free_delivery_limit,
        }
    else:
        zone_data = None

    free_delivery_applied = bool(zone_data and delivery_fee == 0 and config.free_delivery_limit and subtotal >= config.free_delivery_limit)
    total = subtotal + delivery_fee
    return Response({
        'lines': lines,
        'itemsSubtotal': subtotal,
        'deliveryFee': delivery_fee,
        'total': total,
        'depositPercent': 0,
        'depositAmount': 0,
        'minimumOrder': config.minimum_order,
        'minimumOrderMet': subtotal >= config.minimum_order,
        'warnings': warnings,
        'zone': zone_data,
        'freeDeliveryApplied': free_delivery_applied,
    })
