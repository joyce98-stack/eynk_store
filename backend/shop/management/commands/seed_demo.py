import os

from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand

from shop.models import Category, DeliveryZone, StoreSettings, UserProfile


class Command(BaseCommand):
    help = 'Create starter categories, delivery zones, store settings, and an optional owner account.'

    def handle(self, *args, **options):
        for index, name in enumerate(('Kitchenware', 'Accessories', 'Equipment', 'Kitchen Electronics')):
            Category.objects.get_or_create(name=name, defaults={'slug': name.lower(), 'sort_order': index})
        for index, (name, fee) in enumerate((('Nairobi CBD', 0), ('Westlands', 300), ('Karen', 500), ('Kilimani', 250))):
            DeliveryZone.objects.get_or_create(name=name, defaults={'fee': fee, 'sort_order': index})
        StoreSettings.current()
        email = os.environ.get('STORE_OWNER_EMAIL', '').strip().lower()
        password = os.environ.get('STORE_OWNER_PASSWORD', '')
        if email and password:
            User = get_user_model()
            user, created = User.objects.get_or_create(username=email, defaults={'email': email, 'is_staff': True, 'is_superuser': True})
            if created:
                user.set_password(password)
                user.save(update_fields=['password'])
            UserProfile.objects.update_or_create(user=user, defaults={'role': 'owner', 'active': True})
        self.stdout.write(self.style.SUCCESS('Demo shop data is ready.'))
