from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('shop', '0002_product_serial')]

    operations = [
        migrations.AddField(
            model_name='customer',
            name='password_hash',
            field=models.CharField(blank=True, max_length=256),
        ),
    ]
