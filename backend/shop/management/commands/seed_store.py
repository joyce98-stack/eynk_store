from datetime import timedelta

from django.contrib.auth.models import User
from django.core.management.base import BaseCommand
from django.db import transaction
from django.utils import timezone

from shop.models import (
    Category, Customer, DeliveryZone, Notification, Order, OrderEvent,
    OrderItem, Payment, PriceHistory, Product, StoreSettings, UserProfile,
)


class Command(BaseCommand):
    help = "Seed complete demo store data into the Django database"

    @transaction.atomic
    def handle(self, *args, **options):
        settings = StoreSettings.current()
        settings.store_name = "EYNK Store"
        settings.phone = "0712 345 678"
        settings.till_number = "5123456"
        settings.opening_hours = "Mon-Sat, 8:30am-6:00pm"
        settings.minimum_order = 500
        settings.free_delivery_limit = 15000
        settings.save()

        def account(username, email, password, name, role=None, superuser=False):
            user, _ = User.objects.get_or_create(username=username, defaults={"email": email, "first_name": name.split()[0], "last_name": " ".join(name.split()[1:])})
            user.email = email
            user.set_password(password)
            user.is_staff = superuser or role in ("owner", "staff")
            user.is_superuser = superuser
            user.save()
            if role:
                UserProfile.objects.update_or_create(user=user, defaults={"role": role, "phone": "254700000000", "active": True})
            return user

        owner = account("owner", "owner@eynk.co.ke", "Owner@123", "Joyce Heta", "owner", True)
        staff = account("staff", "staff@eynk.co.ke", "Staff@123", "Brian Otieno", "staff")
        rider1 = account("rider", "rider@eynk.co.ke", "Rider@123", "Kevin Mwangi", "rider")
        rider2 = account("rider2", "musa@eynk.co.ke", "Rider@123", "Musa Ali", "rider")

        customers = {}
        for username, email, password, name, phone in (
            ("amina", "amina@example.com", "Customer@123", "Amina Yusuf", "254701234567"),
            ("grace", "grace@example.com", "Customer@123", "Grace Njeri", "254711987654"),
            ("miriam", "miriam@example.com", "Customer@123", "Miriam Wanjiku", "254722345678"),
            ("peter", "peter@example.com", "Customer@123", "Peter Otieno", "254733456789"),
        ):
            user = account(username, email, password, name)
            customer, _ = Customer.objects.update_or_create(email=email, defaults={"name": name, "phone": phone, "user": user})
            customers[username] = (user, customer)

        categories = {
            "Kitchen electronics": ("kitchen-electronics", "Kettles, blenders, mixers and kitchen appliances."),
            "Cookware": ("cookware", "Pots, pans and everyday cooking equipment."),
            "Kitchenware": ("kitchenware", "Bowls, bakeware and serving essentials."),
            "Kitchen accessories": ("kitchen-accessories", "Utensils, tools and accessories."),
            "Storage": ("storage", "Containers and airtight storage products."),
            "Bakeware": ("bakeware", "Cake tins, trays and decorating tools."),
        }
        category_objects = {}
        for index, (name, (slug, description)) in enumerate(categories.items(), 1):
            category_objects[name], _ = Category.objects.update_or_create(slug=slug, defaults={"name": name, "description": description, "is_active": True, "sort_order": index})

        zones_data = (
            ("Store pickup - Ngong Road", 0, 0),
            ("Nairobi CBD & Upperhill", 200, 1),
            ("Kilimani, Kileleshwa & Lavington", 250, 2),
            ("Westlands, Parklands & Gigiri", 300, 3),
            ("Karen, Rongai & Ngong", 400, 4),
            ("Upcountry courier", 650, 5),
        )
        zones = {}
        for name, fee, sort_order in zones_data:
            zone, _ = DeliveryZone.objects.update_or_create(name=name, defaults={"fee": fee, "is_active": True, "sort_order": sort_order})
            zones[name] = zone

        products_data = (
            ("EYNK-0101", "1.7L Electric Kettle", "Kitchen electronics", 3200, None, 24, True, "Cordless 1.7-litre kettle with lift-off base."),
            ("EYNK-0102", "Stainless Steel Cookware Set", "Cookware", 12800, 11500, 16, True, "Graduated stainless steel pots with lids."),
            ("EYNK-0103", "Countertop Blender with Jar", "Kitchen electronics", 6500, 5900, 12, True, "Jug blender for smoothies, soups and sauces."),
            ("EYNK-0104", "Chef Knife Set with Board", "Kitchen accessories", 8900, None, 10, True, "Knives for chopping, carving and paring."),
            ("EYNK-0105", "Heritage 6L Stand Mixer", "Kitchen electronics", 48500, 44900, 8, True, "6-litre tilt-head stand mixer with bowl and tools."),
            ("EYNK-0106", "White Ceramic Dinner Set", "Kitchenware", 6800, None, 14, True, "Plain white plates and bowls for everyday use."),
            ("EYNK-0107", "Two-Slice Toaster", "Kitchen electronics", 4500, None, 18, True, "Two-slice toaster with browning control."),
            ("EYNK-0108", "Airtight Storage Jar Set", "Storage", 3600, 3100, 20, True, "Clear airtight jars for flour, rice and spices."),
            ("EYNK-0109", "Countertop Microwave", "Kitchen electronics", 14500, 13200, 7, False, "Compact microwave with simple controls."),
            ("EYNK-0110", "Non-Stick Frying Pan", "Cookware", 2400, None, 25, False, "Everyday non-stick frying pan."),
            ("EYNK-0111", "Digital Kitchen Scale", "Kitchen electronics", 3800, 3400, 15, False, "Digital scale with tare function."),
            ("EYNK-0112", "Whisk and Spatula Trio", "Kitchen accessories", 2200, None, 30, False, "Whisk, angled spatula and silicone spatula."),
            ("EYNK-0113", "Round Cake Tin Set", "Bakeware", 3200, 2850, 26, False, "Three cake tins in 6, 8 and 10 inch sizes."),
            ("EYNK-0114", "12-Cup Muffin Tray", "Bakeware", 1850, None, 3, False, "Non-stick 12-cup muffin tray."),
            ("EYNK-0115", "Beechwood Rolling Pin", "Bakeware", 1650, None, 18, False, "Beechwood rolling pin for pastry and chapati."),
            ("EYNK-0116", "Springform Pan 9in", "Bakeware", 2900, None, 10, False, "Nine-inch springform pan with removable base."),
            ("EYNK-0117", "Piping and Nozzle Set", "Bakeware", 2450, None, 12, False, "Stainless nozzles with reusable piping bags."),
            ("EYNK-0118", "Silicone Baking Mats Set", "Bakeware", 1950, None, 22, False, "Set of reusable non-stick silicone mats."),
        )

        product_objects = {}
        for code, name, category_name, price, sale_price, stock, featured, description in products_data:
            slug = name.lower().replace("&", "and").replace(".", "").replace("'", "")
            slug = "-".join(slug.replace("/", " ").split())
            category = category_objects[category_name]
            product, created = Product.objects.update_or_create(slug=slug, defaults={
                "serial": code,
                "name": name,
                "category_ref": category,
                "category": category_name,
                "price": price,
                "sale_price": sale_price,
                "stock": stock,
                "image": f"/images/{slug}.jpg",
                "description": description,
                "is_active": True,
            })
            product_objects[name] = product
            if not PriceHistory.objects.filter(product=product).exists():
                PriceHistory.objects.create(product=product, old_price=0, new_price=price, old_sale_price=None,
                                            new_sale_price=sale_price, changed_by=owner,
                                            reason="Opening shelf price")

        now = timezone.now()
        def create_order(order_id, customer_user, customer_name, email, phone, address, zone,
                         lines, status, payment_status, rider=None, days_ago=0):
            existing = Order.objects.filter(pk=order_id).first()
            if existing:
                return existing
            total = sum(product_objects[name].sale_price or product_objects[name].price for name, quantity in lines)
            delivery_fee = zones[zone].fee
            order = Order.objects.create(
                id=order_id,
                customer=customer_user,
                name=customer_name,
                email=email,
                phone=phone,
                location=address,
                area=zone,
                landmark="Call on arrival",
                delivery_date=(now - timedelta(days=days_ago)).date() + timedelta(days=1),
                preferred_time="10:00 - 13:00",
                notes="Please call before arrival.",
                items=", ".join(f"{name} x {quantity}" for name, quantity in lines),
                total=total,
                delivery_fee=delivery_fee,
                status=status,
                rider=rider,
                created_at=now - timedelta(days=days_ago),
            )
            for name, quantity in lines:
                product = product_objects[name]
                unit = product.sale_price or product.price
                OrderItem.objects.create(order=order, product=product, quantity=quantity,
                                         unit_price=unit, product_name=name)
            method = "till" if payment_status in ("paid", "pending") else "mpesa"
            Payment.objects.get_or_create(order=order, defaults={
                "method": method,
                "status": payment_status,
                "amount": total if payment_status == "paid" else 0,
                "transaction_id": f"REF-{order_id}" if payment_status == "paid" else "",
            })
            OrderEvent.objects.create(order=order, status=status, note="Seeded store order",
                                      actor=staff if status != "Received" else None)
            if rider:
                Notification.objects.create(user=rider, title=f"Delivery assigned: {order_id}",
                                            message=f"{customer_name} - {zone}", order=order)
            return order

        amina_user = customers["amina"][0]
        grace_user = customers["grace"][0]
        miriam_user = customers["miriam"][0]
        peter_user = customers["peter"][0]

        create_order("EYB-2841", miriam_user, "Miriam Wanjiku", "miriam@example.com", "254722345678",
                     "Kilimani, Nairobi", "Kilimani, Kileleshwa & Lavington",
                     (("Heritage 6L Stand Mixer", 1), ("Piping and Nozzle Set", 2)),
                     "Confirmed", "paid", rider1, 0)
        create_order("EYB-2838", peter_user, "Peter Otieno", "peter@example.com", "254733456789",
                     "Westlands, Nairobi", "Westlands, Parklands & Gigiri",
                     (("White Ceramic Dinner Set", 1),), "Out for delivery", "paid", rider1, 0)
        create_order("EYB-2835", customers["amina"][0], "Amina Yusuf", "amina@example.com", "254701234567",
                     "Nyali, Mombasa", "Upcountry courier",
                     (("Round Cake Tin Set", 2), ("Whisk and Spatula Trio", 1)),
                     "Delivered", "paid", rider2, 1)
        create_order("EYB-2829", grace_user, "Grace Njeri", "grace@example.com", "254711987654",
                     "Nakuru Town", "Upcountry courier",
                     (("Digital Kitchen Scale", 1),), "Packed", "pending", None, 1)

        for user, customer in customers.values():
            Notification.objects.get_or_create(user=user, title="Welcome to EYNK Store",
                                               defaults={"message": "Your account is ready. View products and track your orders here.", "order": None})

        self.stdout.write(self.style.SUCCESS(
            "Seeded Django store data: 18 products, 6 zones, 4 customers, 2 riders, 1 staff, 1 owner, 4 orders, payments, deliveries and notifications."
        ))
