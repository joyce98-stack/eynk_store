import base64
import json
import re
import io
from datetime import date
from pathlib import Path
from uuid import uuid4

from django.core.validators import validate_email
from django.db import DatabaseError, connection, transaction
from django.db import IntegrityError
from django.http import FileResponse, JsonResponse
from django.utils import timezone
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_http_methods
from django.conf import settings
from django.contrib.auth.hashers import check_password, make_password
from django.core import signing

from .models import Customer, Order, OrderItem, Product


def product_image_hash(content):
    from PIL import Image, ImageOps
    image = Image.open(io.BytesIO(content)).convert('L')
    image = ImageOps.fit(image, (9, 8))
    pixels = list(image.getdata())
    return [pixels[row * 9 + col] > pixels[row * 9 + col + 1] for row in range(8) for col in range(8)]


def body(request):
    return json.loads(request.body or '{}')


def product_json(product):
    return {'id': product.id, 'name': product.name, 'category': product.category, 'price': product.price,
            'serial': product.serial or '',
            'stock': product.stock, 'image': product.image, 'videoUrl': product.video_url or None,
            'badge': product.badge or None, 'description': product.description}


def order_json(order):
    return {'id': order.id, 'name': order.name, 'email': order.email, 'phone': order.phone,
            'location': order.location, 'deliveryDate': order.delivery_date.isoformat(), 'notes': order.notes,
            'items': order.items, 'total': order.total, 'status': order.status,
            'date': timezone.localtime(order.created_at).strftime('%b %d, %Y, %I:%M %p') if order.created_at else ''}


def error(message, status=400):
    return JsonResponse({'error': message}, status=status)


def admin_denied(request):
    configured_key = __import__('os').environ.get('ADMIN_API_KEY', '')
    if not configured_key or request.headers.get('X-Admin-Key', '') != configured_key:
        return error('Admin access required.', 403)
    return None


@require_http_methods(['POST'])
def admin_verify(request):
    denied = admin_denied(request)
    return denied or JsonResponse({'ok': True})


@require_http_methods(['GET'])
def api_root(request):
    return JsonResponse({
        'service': 'Eynb Store API',
        'status': 'running',
        'health': '/api/health',
        'frontend': 'http://localhost:5173/frontend/index.html',
    })


@require_http_methods(['GET'])
def health(request):
    try:
        connection.ensure_connection()
    except DatabaseError:
        return JsonResponse({'ok': False, 'database': 'disconnected'}, status=503)
    return JsonResponse({'ok': True, 'database': 'connected', 'engine': connection.vendor})


@csrf_exempt
@require_http_methods(['GET', 'POST'])
def products(request):
    if request.method == 'GET':
        return JsonResponse([product_json(item) for item in Product.objects.all()], safe=False)
    denied = admin_denied(request)
    if denied:
        return denied
    try:
        data = body(request)
        name, price, stock = str(data.get('name', '')).strip(), int(data.get('price', 0)), int(data.get('stock', -1))
        if not name or price < 1 or stock < 0:
            return error('Name, positive price, and non-negative stock are required.')
        serial = str(data.get('serial') or '').strip() or None
        item = Product.objects.create(name=name, serial=serial, category=str(data.get('category', 'Equipment')),
            price=price, stock=stock, image=str(data.get('image') or 'photo-1578643463396-0997cb5328c1'),
            video_url=str(data.get('videoUrl') or ''), badge=str(data.get('badge') or ''), description=str(data.get('description') or ''))
        return JsonResponse(product_json(item), status=201)
    except IntegrityError:
        return error('That serial number is already assigned to another product.')
    except (ValueError, TypeError, json.JSONDecodeError):
        return error('Invalid product details.')


@csrf_exempt
@require_http_methods(['PATCH'])
def product_detail(request, product_id):
    denied = admin_denied(request)
    if denied:
        return denied
    try:
        item = Product.objects.get(pk=product_id)
        data = body(request)
        name, price, stock = str(data.get('name', '')).strip(), int(data.get('price', 0)), int(data.get('stock', -1))
        if not name or price < 1 or stock < 0:
            return error('Name, positive price, and non-negative whole-number stock are required.')
        item.name, item.category = name, str(data.get('category') or item.category)
        item.serial = str(data.get('serial') or '').strip() or None
        item.price, item.stock = price, stock
        item.image, item.video_url = str(data.get('image') or item.image), str(data.get('videoUrl') or '')
        item.description, item.badge = str(data.get('description') or ''), str(data.get('badge') or '')
        item.save()
        return JsonResponse(product_json(item))
    except Product.DoesNotExist:
        return error('Product not found.', 404)
    except (ValueError, TypeError, json.JSONDecodeError):
        return error('Invalid product details.')
    except IntegrityError:
        return error('That serial number is already assigned to another product.')


@csrf_exempt
@require_http_methods(['GET', 'POST'])
def customers(request):
    if request.method == 'GET':
        email = request.GET.get('email', '').strip().lower()
        if not email:
            return error('Email is required.')
        try:
            customer = Customer.objects.get(email=email)
            return JsonResponse({'name': customer.name, 'email': customer.email, 'phone': customer.phone})
        except Customer.DoesNotExist:
            return error('Customer not found.', 404)
    try:
        data = body(request)
        name, email, phone = str(data.get('name', '')).strip(), str(data.get('email', '')).strip().lower(), str(data.get('phone', '')).strip()
        if not name or not email or not phone:
            return error('Name, email, and phone number are required.')
        validate_email(email)
        customer, _ = Customer.objects.update_or_create(email=email, defaults={'name': name, 'phone': phone})
        return JsonResponse({'name': customer.name, 'email': customer.email, 'phone': customer.phone}, status=201)
    except (ValueError, TypeError, json.JSONDecodeError):
        return error('Enter valid customer details.')
    except Exception as exc:
        from django.core.exceptions import ValidationError
        if isinstance(exc, ValidationError):
            return error('Enter a valid email address.')
        raise


@csrf_exempt
@require_http_methods(['POST'])
def client_auth(request):
    try:
        data = body(request)
        action = data.get('action')
        email = str(data.get('email') or '').strip().lower()
        password = str(data.get('password') or '')
        if not email or not password:
            return error('Email and password are required.')
        validate_email(email)
        if action == 'register':
            name = str(data.get('name') or '').strip()
            phone = str(data.get('phone') or '').strip()
            if not name or not phone or len(password) < 8:
                return error('Enter your name and phone number, and use a password with at least 8 characters.')
            customer, created = Customer.objects.get_or_create(email=email, defaults={
                'name': name, 'phone': phone, 'password_hash': make_password(password),
            })
            if not created:
                if customer.password_hash:
                    return error('An account already exists for this email. Sign in instead.', 409)
                customer.name, customer.phone = name, phone
                customer.password_hash = make_password(password)
                customer.save(update_fields=['name', 'phone', 'password_hash', 'updated_at'])
        elif action == 'login':
            customer = Customer.objects.filter(email=email).first()
            if not customer or not customer.password_hash or not check_password(password, customer.password_hash):
                return error('Email or password is incorrect.', 401)
        else:
            return error('Choose sign in or create account.')
        token = signing.TimestampSigner(salt='eynb-client-session').sign(customer.email)
        return JsonResponse({'token': token, 'name': customer.name, 'email': customer.email, 'phone': customer.phone})
    except (ValueError, TypeError, json.JSONDecodeError):
        return error('Enter a valid email address and account details.')
    except Exception as exc:
        from django.core.exceptions import ValidationError
        if isinstance(exc, ValidationError):
            return error('Enter a valid email address.')
        raise


@csrf_exempt
@require_http_methods(['GET', 'POST'])
def orders(request):
    if request.method == 'GET':
        denied = admin_denied(request)
        if denied:
            return denied
        return JsonResponse([order_json(item) for item in Order.objects.order_by('-created_at')], safe=False)
    try:
        data = body(request)
        name, email = str(data.get('name', '')).strip(), str(data.get('email', '')).strip().lower()
        phone, location = str(data.get('phone', '')).strip(), str(data.get('location', '')).strip()
        delivery_date = date.fromisoformat(str(data.get('deliveryDate', '')))
        items = data.get('items')
        if not name or not email or not phone or not location or not isinstance(items, list) or not items:
            return error('Customer details, delivery date, location, and at least one item are required.')
        validate_email(email)
        with transaction.atomic():
            requested = []
            for entry in items:
                product = Product.objects.select_for_update().filter(pk=int(entry.get('productId', 0))).first()
                quantity = int(entry.get('quantity', 0))
                if not product or quantity < 1 or quantity > product.stock:
                    return error('A selected item is unavailable or the quantity exceeds current stock.')
                requested.append((product, quantity))
            summary = ', '.join(f'{product.name} × {quantity}' for product, quantity in requested)
            total = sum(product.price * quantity for product, quantity in requested)
            order = Order.objects.create(id=f'EYB-{uuid4().hex[:8].upper()}', name=name, email=email, phone=phone,
                location=location, delivery_date=delivery_date, notes=str(data.get('notes') or '').strip(),
                items=summary, total=total)
            Customer.objects.update_or_create(email=email, defaults={'name': name, 'phone': phone})
            for product, quantity in requested:
                product.stock -= quantity
                product.save(update_fields=['stock'])
                OrderItem.objects.create(order=order, product=product, quantity=quantity, unit_price=product.price)
        return JsonResponse(order_json(order), status=201)
    except (ValueError, TypeError, json.JSONDecodeError):
        return error('Enter valid customer, delivery, and item details.')
    except Exception as exc:
        from django.core.exceptions import ValidationError
        if isinstance(exc, ValidationError):
            return error('Enter a valid email address.')
        raise


@csrf_exempt
@require_http_methods(['PATCH'])
def order_detail(request, order_id):
    denied = admin_denied(request)
    if denied:
        return denied
    try:
        data = body(request)
        status = data.get('status')
        if status not in ['Preparing', 'In transit', 'Delivered']:
            return error('Invalid delivery status.')
        order = Order.objects.get(pk=order_id)
        order.status = status
        order.save(update_fields=['status'])
        return JsonResponse(order_json(order))
    except Order.DoesNotExist:
        return error('Order not found.', 404)
    except (json.JSONDecodeError, TypeError):
        return error('Invalid request body.')


@csrf_exempt
@require_http_methods(['POST'])
def upload(request):
    denied = admin_denied(request)
    if denied:
        return denied
    try:
        data_url = body(request).get('dataUrl', '')
        match = re.fullmatch(r'data:(image/(?:jpeg|png|webp)|video/(?:mp4|webm|quicktime));base64,([A-Za-z0-9+/=]+)', data_url)
        if not match:
            return error('Choose a JPEG, PNG, WebP, MP4, WebM, or MOV file.')
        media_type, encoded = match.groups()
        content = base64.b64decode(encoded, validate=True)
        limit = 50 * 1024 * 1024 if media_type.startswith('video/') else 12 * 1024 * 1024
        if not content or len(content) > limit:
            return error('File is empty or exceeds its size limit.', 413)
        extension = {'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov'}[media_type]
        filename = f'{uuid4()}.{extension}'
        target = Path(settings.MEDIA_ROOT) / filename
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content)
        public_url = __import__('os').environ.get('PUBLIC_API_URL', 'http://localhost:4000').rstrip('/')
        return JsonResponse({'url': f'{public_url}/uploads/{filename}', 'mediaType': media_type}, status=201)
    except (ValueError, TypeError, json.JSONDecodeError):
        return error('Invalid upload data.')


@csrf_exempt
@require_http_methods(['POST'])
def product_lookup(request):
    denied = admin_denied(request)
    if denied:
        return denied
    try:
        data = body(request)
        serial = str(data.get('serial') or '').strip()
        if serial:
            product = Product.objects.filter(serial__iexact=serial).first()
            return JsonResponse(product_json(product)) if product else error('No product has that serial number.', 404)
        data_url = data.get('dataUrl', '')
        match = re.fullmatch(r'data:image/(?:jpeg|png|webp);base64,([A-Za-z0-9+/=]+)', data_url)
        if not match:
            return error('Enter a serial number or upload a JPEG, PNG, or WebP product image.')
        content = base64.b64decode(match.group(1), validate=True)
        if not content or len(content) > 12 * 1024 * 1024:
            return error('Image is empty or larger than 12 MB.', 413)
        target_hash = product_image_hash(content)
        best = None
        for product in Product.objects.exclude(image=''):
            image_name = product.image.rsplit('/', 1)[-1]
            if not re.fullmatch(r'[a-f0-9-]+\.(jpg|png|webp)', image_name):
                continue
            path = Path(settings.MEDIA_ROOT) / image_name
            if not path.is_file():
                continue
            try:
                distance = sum(a != b for a, b in zip(target_hash, product_image_hash(path.read_bytes())))
            except Exception:
                continue
            if best is None or distance < best[0]:
                best = (distance, product)
        if best and best[0] <= 18:
            return JsonResponse(product_json(best[1]))
        return error('No close image match found. Try a clearer photo or enter the product serial.', 404)
    except (ValueError, TypeError, json.JSONDecodeError):
        return error('Could not read that product image.')


@require_http_methods(['GET'])
def uploaded_file(request, filename):
    if not re.fullmatch(r'[a-f0-9-]+\.(jpg|png|webp|mp4|webm|mov)', filename):
        return error('File not found.', 404)
    file_path = Path(settings.MEDIA_ROOT) / filename
    if not file_path.is_file():
        return error('File not found.', 404)
    return FileResponse(file_path.open('rb'), content_type={'.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime'}[file_path.suffix])
