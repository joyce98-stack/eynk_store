from collections import Counter

from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError
from django.core.validators import validate_email
from django.core.exceptions import ValidationError

from shop.models import Customer


class Command(BaseCommand):
    help = 'Check stored account and customer email addresses for invalid or duplicate values.'

    def handle(self, *args, **options):
        User = get_user_model()
        addresses = [user.email.strip().lower() for user in User.objects.exclude(email='')]
        addresses += [customer.email.strip().lower() for customer in Customer.objects.all()]
        counts = Counter(addresses)
        invalid = []
        for address in sorted(set(addresses)):
            try:
                validate_email(address)
            except ValidationError:
                invalid.append(address)
        duplicate = sorted(address for address, count in counts.items() if count > 2)
        if invalid:
            self.stderr.write('Invalid addresses: ' + ', '.join(invalid))
        if duplicate:
            self.stderr.write('Duplicate account/profile addresses: ' + ', '.join(duplicate))
        if invalid or duplicate:
            raise CommandError('Email check found issues.')
        self.stdout.write(self.style.SUCCESS(f'Checked {len(addresses)} account and customer email records.'))
