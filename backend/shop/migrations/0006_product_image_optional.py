from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('shop', '0005_kitchen_categories')]

    operations = [
        migrations.AlterField(
            model_name='product',
            name='image',
            field=models.CharField(blank=True, default='', max_length=1000),
        ),
    ]