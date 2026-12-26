from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('shop', '0006_product_image_optional')]

    operations = [
        migrations.AlterField(
            model_name='userprofile',
            name='role',
            field=models.CharField(
                choices=[('owner', 'Owner'), ('manager', 'Manager'), ('staff', 'Staff'), ('rider', 'Rider')],
                default='staff',
                max_length=20,
            ),
        ),
    ]