from django.db import migrations, models


def assign_initial_serials(apps, schema_editor):
    Product = apps.get_model('shop', 'Product')
    for product in Product.objects.filter(serial__isnull=True).iterator():
        product.serial = f'EYB-{product.pk:05d}'
        product.save(update_fields=['serial'])


class Migration(migrations.Migration):
    dependencies = [('shop', '0001_initial')]

    operations = [
        migrations.AddField(
            model_name='product',
            name='serial',
            field=models.CharField(blank=True, max_length=80, null=True, unique=True),
        ),
        migrations.RunPython(assign_initial_serials, migrations.RunPython.noop),
    ]
